import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  CLINIC_INFO,
  formatFullDate,
  getClinicClock,
} from './config/clinic.ts';
import { getDb } from './db/index.ts';
import type {
  DatabaseAdapter,
  PendingConfirmationProposal,
  Profile,
} from './db/types.ts';
import {
  executePendingProposal,
  handlePatientChatMessage,
} from './services/assistantService.ts';
import {
  checkDoctorAvailability,
  findNearestAvailableAlternatives,
} from './services/availabilityService.ts';
import type { GeminiInterpreterFn } from './services/geminiService.ts';

const SESSION_COOKIE_NAME = 'shifacare_session';

interface AuthenticatedRequest extends Request {
  user?: Profile;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    }
  }
  return result;
}

function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return req.secure;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${7 * 24 * 60 * 60}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createApp(options?: {
  db?: DatabaseAdapter;
  interpreter?: GeminiInterpreterFn;
}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const resolveDb = () => options?.db || getDb();

  // CSRF Origin / custom-header check for cookie-authenticated mutations
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return next();
    }
    if (req.headers.authorization?.startsWith('Bearer ')) {
      return next();
    }
    if (req.headers['x-requested-with'] === 'ShifaCare') {
      return next();
    }
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost === host) {
          return next();
        }
      } catch {
        // fall through
      }
    }
    return res.status(403).json({ error: 'Invalid request origin' });
  });

  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const token = extractToken(req);
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const user = await resolveDb().verifyToken(token);
      if (!user) {
        return res.status(401).json({ error: 'Invalid or expired session' });
      }
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Authentication check failed' });
    }
  };

  const requireRole =
    (...roles: Profile['role'][]) =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Insufficient permissions' });
      }
      return next();
    };

  // Health & Public Clinic Info (no PII)
  app.get('/api/health', (_req, res) => {
    const db = resolveDb();
    res.json({
      ok: true,
      databaseMode: db.mode,
      clinicClock: getClinicClock(),
    });
  });

  app.get('/api/clinic/info', async (_req, res) => {
    try {
      const db = resolveDb();
      const doctors = await db.listDoctors();
      res.json({
        clinic: CLINIC_INFO,
        clock: getClinicClock(),
        databaseMode: db.mode,
        doctors,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load clinic info',
      });
    }
  });

  // Authentication Routes
  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  app.post('/api/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email and password are required' });
    }
    try {
      const db = resolveDb();
      const auth = await db.authenticateUser(parsed.data.email, parsed.data.password);
      if (!auth) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }
      setSessionCookie(req, res, auth.token);
      return res.json({
        user: auth.user,
        token: auth.token,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Login failed',
      });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // Doctor Availability
  app.get('/api/doctors/:id/availability', requireAuth, async (req, res) => {
    try {
      const db = resolveDb();
      const doctorId = String(req.params.id);
      const date = String(req.query.date || getClinicClock().today);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD)' });
      }
      const doctor = await db.getDoctorById(doctorId);
      if (!doctor) {
        return res.status(404).json({ error: 'Doctor not found' });
      }
      const excludeId =
        typeof req.query.excludeAppointmentId === 'string'
          ? req.query.excludeAppointmentId
          : undefined;
      const availability = await checkDoctorAvailability(db, doctor, date, excludeId);
      const alternatives =
        availability.availableSlots.length === 0
          ? await findNearestAvailableAlternatives(db, doctor, date, null, excludeId, 4)
          : [];
      return res.json({ availability, alternatives });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch availability',
      });
    }
  });

  // Appointments (Scoped by Authenticated Role)
  app.get('/api/appointments', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = resolveDb();
      const appointments = await db.listAppointmentsForUser(req.user!, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        doctorId: typeof req.query.doctorId === 'string' ? req.query.doctorId : undefined,
        patientId: typeof req.query.patientId === 'string' ? req.query.patientId : undefined,
        date: typeof req.query.date === 'string' ? req.query.date : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      return res.json({ appointments });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list appointments',
      });
    }
  });

  const bookSchema = z.object({
    doctorId: z.string().min(1),
    appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    appointmentTime: z.string().regex(/^\d{2}:\d{2}$/),
    notes: z.string().max(300).optional(),
    patientId: z.string().optional(),
  });

  app.post(
    '/api/appointments',
    requireAuth,
    requireRole('PATIENT', 'RECEPTION'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = bookSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid booking fields' });
      }
      const db = resolveDb();
      const user = req.user!;
      // Enforce session identity for patients; only reception may specify patientId
      const targetPatientId =
        user.role === 'RECEPTION' && parsed.data.patientId
          ? parsed.data.patientId
          : user.id;

      try {
        const doctor = await db.getDoctorById(parsed.data.doctorId);
        if (!doctor) {
          return res.status(404).json({ error: 'Doctor not found' });
        }
        const avail = await checkDoctorAvailability(db, doctor, parsed.data.appointmentDate);
        if (!avail.isClinicOpen || !avail.isDoctorWorking) {
          const alternatives = await findNearestAvailableAlternatives(
            db,
            doctor,
            parsed.data.appointmentDate,
            parsed.data.appointmentTime,
            undefined,
            4
          );
          return res.status(409).json({
            error: avail.reasonIfClosed,
            alternatives,
          });
        }
        if (!avail.allSlots.includes(parsed.data.appointmentTime)) {
          return res.status(400).json({
            error: `Invalid slot time. ${doctor.name} accepts 30-minute appointments between ${doctor.startHour} and ${doctor.endHour}.`,
            validSlots: avail.allSlots,
          });
        }
        if (!avail.availableSlots.includes(parsed.data.appointmentTime)) {
          const alternatives = await findNearestAvailableAlternatives(
            db,
            doctor,
            parsed.data.appointmentDate,
            parsed.data.appointmentTime,
            undefined,
            4
          );
          return res.status(409).json({
            error: 'Selected slot is already booked',
            alternatives,
          });
        }

        const appointment = await db.bookAppointmentTx({
          patientId: targetPatientId,
          doctorId: parsed.data.doctorId,
          appointmentDate: parsed.data.appointmentDate,
          appointmentTime: parsed.data.appointmentTime,
          notes: parsed.data.notes,
          performedBy: user.id,
        });
        return res.status(201).json({ appointment });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Booking failed';
        if (msg === 'SLOT_ALREADY_BOOKED') {
          const doctor = await db.getDoctorById(parsed.data.doctorId);
          const alternatives = doctor
            ? await findNearestAvailableAlternatives(
                db,
                doctor,
                parsed.data.appointmentDate,
                parsed.data.appointmentTime,
                undefined,
                4
              )
            : [];
          return res.status(409).json({
            error: 'Slot was just booked by another patient',
            alternatives,
          });
        }
        return res.status(400).json({ error: msg });
      }
    }
  );

  const rescheduleSchema = z.object({
    doctorId: z.string().min(1).optional(),
    appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    appointmentTime: z.string().regex(/^\d{2}:\d{2}$/),
  });

  app.patch(
    '/api/appointments/:id/reschedule',
    requireAuth,
    requireRole('PATIENT', 'RECEPTION'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = rescheduleSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Valid date and time are required' });
      }
      const db = resolveDb();
      const user = req.user!;
      const apptId = String(req.params.id);

      try {
        const existing = await db.getAppointmentById(apptId);
        if (!existing) {
          return res.status(404).json({ error: 'Appointment not found' });
        }
        if (existing.patientId !== user.id && user.role !== 'RECEPTION') {
          return res.status(403).json({ error: 'Cannot reschedule another patient appointment' });
        }

        const targetDoctorId = parsed.data.doctorId || existing.doctorId;
        const doctor = await db.getDoctorById(targetDoctorId);
        if (!doctor) {
          return res.status(404).json({ error: 'Doctor not found' });
        }

        const avail = await checkDoctorAvailability(
          db,
          doctor,
          parsed.data.appointmentDate,
          existing.id
        );
        if (!avail.isClinicOpen || !avail.isDoctorWorking) {
          const alternatives = await findNearestAvailableAlternatives(
            db,
            doctor,
            parsed.data.appointmentDate,
            parsed.data.appointmentTime,
            existing.id,
            4
          );
          return res.status(409).json({ error: avail.reasonIfClosed, alternatives });
        }
        if (!avail.allSlots.includes(parsed.data.appointmentTime)) {
          return res.status(400).json({
            error: `Invalid slot time for ${doctor.name} (${doctor.startHour}–${doctor.endHour})`,
          });
        }
        if (!avail.availableSlots.includes(parsed.data.appointmentTime)) {
          const alternatives = await findNearestAvailableAlternatives(
            db,
            doctor,
            parsed.data.appointmentDate,
            parsed.data.appointmentTime,
            existing.id,
            4
          );
          return res.status(409).json({
            error: 'Requested slot is already booked',
            alternatives,
          });
        }

        const appointment = await db.rescheduleAppointmentTx({
          appointmentId: apptId,
          actorId: user.id,
          newDoctorId: targetDoctorId,
          newDate: parsed.data.appointmentDate,
          newTime: parsed.data.appointmentTime,
        });
        return res.json({ appointment });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Reschedule failed';
        if (msg === 'FORBIDDEN') return res.status(403).json({ error: 'Forbidden' });
        if (msg === 'SLOT_ALREADY_BOOKED') {
          return res.status(409).json({ error: 'Slot is already booked' });
        }
        return res.status(400).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/appointments/:id/cancel',
    requireAuth,
    requireRole('PATIENT', 'RECEPTION'),
    async (req: AuthenticatedRequest, res) => {
      const db = resolveDb();
      const user = req.user!;
      const apptId = String(req.params.id);
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : undefined;

      try {
        const existing = await db.getAppointmentById(apptId);
        if (!existing) {
          return res.status(404).json({ error: 'Appointment not found' });
        }
        if (existing.patientId !== user.id && user.role !== 'RECEPTION') {
          return res.status(403).json({ error: 'Cannot cancel another patient appointment' });
        }
        const appointment = await db.cancelAppointmentTx({
          appointmentId: apptId,
          actorId: user.id,
          reason,
        });
        return res.json({ appointment });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cancel failed';
        return res.status(400).json({ error: msg });
      }
    }
  );

  // Change Logs
  app.get('/api/change-logs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = resolveDb();
      const logs = await db.listChangeLogs(
        req.user!,
        typeof req.query.patientId === 'string' ? req.query.patientId : undefined
      );
      return res.json({ logs });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch history',
      });
    }
  });

  // Patient AI Assistant Routes
  app.get(
    '/api/chat/session',
    requireAuth,
    requireRole('PATIENT'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = resolveDb();
        const session = await db.getOrCreateActiveChatSession(req.user!.id);
        const messages = await db.listChatMessages(session.id, req.user!.id);
        return res.json({ session, messages });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to load chat session',
        });
      }
    }
  );

  const chatMsgSchema = z.object({
    message: z.string().min(1).max(1000),
  });

  app.post(
    '/api/chat/message',
    requireAuth,
    requireRole('PATIENT'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = chatMsgSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Please enter a message' });
      }
      try {
        const db = resolveDb();
        const result = await handlePatientChatMessage({
          db,
          patient: req.user!,
          message: parsed.data.message,
          interpreter: options?.interpreter,
        });
        return res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI assistant error';
        if (msg === 'GEMINI_API_KEY_MISSING') {
          return res.status(503).json({
            error:
              'Gemini API key is not configured on the server. Please add GEMINI_API_KEY in Settings > Secrets.',
          });
        }
        return res.status(502).json({
          error: `AI Assistant could not process your request: ${msg}`,
        });
      }
    }
  );

  // Explicit Confirm Button for Pending Proposal
  app.post(
    '/api/chat/proposals/:proposalId/confirm',
    requireAuth,
    requireRole('PATIENT'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = resolveDb();
        const patient = req.user!;
        const proposalId = String(req.params.proposalId);
        const session = await db.getOrCreateActiveChatSession(patient.id);

        if (!session.pendingAction || session.pendingAction.proposalId !== proposalId) {
          return res.status(409).json({
            error: 'This confirmation card is no longer active or has already been processed.',
          });
        }

        const result = await executePendingProposal(
          db,
          patient,
          session.id,
          session.pendingAction
        );
        const appointments = await db.listAppointmentsForUser(patient);
        const assistantMessage = await db.addChatMessage({
          sessionId: session.id,
          patientId: patient.id,
          sender: 'ASSISTANT',
          content: result.message,
          metadata: {
            intent: 'CONFIRM_PENDING',
            proposalResolved: result.success ? 'CONFIRMED' : null,
            appointmentsSnapshot: appointments.filter((a) => a.status === 'BOOKED'),
          },
        });

        return res.json({
          success: result.success,
          appointment: result.appointment,
          assistantMessage,
          appointments,
          pendingAction: result.success ? null : session.pendingAction,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Confirmation failed',
        });
      }
    }
  );

  // Explicit Cancel Button for Pending Proposal
  app.post(
    '/api/chat/proposals/:proposalId/cancel',
    requireAuth,
    requireRole('PATIENT'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = resolveDb();
        const patient = req.user!;
        const proposalId = String(req.params.proposalId);
        const session = await db.getOrCreateActiveChatSession(patient.id);

        if (session.pendingAction && session.pendingAction.proposalId === proposalId) {
          await db.markProposalMessageResolved(session.id, proposalId, 'CANCELLED');
          await db.updateChatSessionPendingAction(session.id, null);
        }

        const assistantMessage = await db.addChatMessage({
          sessionId: session.id,
          patientId: patient.id,
          sender: 'ASSISTANT',
          content: 'Cancelled that request. No changes were made to your appointments.',
          metadata: { intent: 'REJECT_PENDING' },
        });
        const appointments = await db.listAppointmentsForUser(patient);
        return res.json({
          ok: true,
          assistantMessage,
          appointments,
          pendingAction: null,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to cancel proposal',
        });
      }
    }
  );

  // Select an alternative slot chip from chat -> creates a new Confirmation Card (never auto-books!)
  const selectAltSchema = z.object({
    doctorId: z.string().min(1),
    appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    appointmentTime: z.string().regex(/^\d{2}:\d{2}$/),
  });

  app.post(
    '/api/chat/proposals/select-slot',
    requireAuth,
    requireRole('PATIENT'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = selectAltSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid slot selection' });
      }
      try {
        const db = resolveDb();
        const patient = req.user!;
        const doctor = await db.getDoctorById(parsed.data.doctorId);
        if (!doctor) {
          return res.status(404).json({ error: 'Doctor not found' });
        }

        const avail = await checkDoctorAvailability(db, doctor, parsed.data.appointmentDate);
        if (!avail.availableSlots.includes(parsed.data.appointmentTime)) {
          return res.status(409).json({
            error: 'That slot is no longer available. Please pick another time.',
          });
        }

        const session = await db.getOrCreateActiveChatSession(patient.id);
        const dateFormatted = formatFullDate(parsed.data.appointmentDate);

        const proposal: PendingConfirmationProposal = {
          proposalId: crypto.randomUUID(),
          operation: 'BOOK',
          createdAt: new Date().toISOString(),
          availabilityVerified: true,
          availabilityMessage: `Slot available — ${dateFormatted} at ${parsed.data.appointmentTime}`,
          proposedAppointment: {
            doctorId: doctor.id,
            doctorName: doctor.name,
            specialty: doctor.specialty,
            appointmentDate: parsed.data.appointmentDate,
            appointmentDateFormatted: dateFormatted,
            appointmentTime: parsed.data.appointmentTime,
          },
        };

        await db.updateChatSessionPendingAction(session.id, proposal);
        const assistantMessage = await db.addChatMessage({
          sessionId: session.id,
          patientId: patient.id,
          sender: 'ASSISTANT',
          content: `Great choice. I checked ${doctor.name} on ${dateFormatted} at ${parsed.data.appointmentTime} and the slot is open. Please confirm below to finalize your booking:`,
          metadata: {
            intent: 'BOOK',
            proposal,
          },
        });

        return res.json({
          assistantMessage,
          pendingAction: proposal,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to prepare confirmation',
        });
      }
    }
  );

  // Reception Admin Routes
  app.get(
    '/api/reception/overview',
    requireAuth,
    requireRole('RECEPTION'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = resolveDb();
        const clock = getClinicClock();
        const [appointments, patients, doctors, changeLogs] = await Promise.all([
          db.listAppointmentsForUser(req.user!),
          db.listPatients(),
          db.listDoctors(),
          db.listChangeLogs(req.user!),
        ]);

        const stats = {
          totalAppointments: appointments.length,
          todayAppointments: appointments.filter(
            (a) => a.appointmentDate === clock.today && a.status === 'BOOKED'
          ).length,
          upcomingAppointments: appointments.filter(
            (a) => a.appointmentDate >= clock.today && a.status === 'BOOKED'
          ).length,
          cancelledAppointments: appointments.filter((a) => a.status === 'CANCELLED').length,
          registeredPatients: patients.length,
        };

        return res.json({
          stats,
          appointments,
          patients,
          doctors,
          changeLogs,
          clock,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to load reception overview',
        });
      }
    }
  );

  app.post(
    '/api/reception/reset-demo',
    requireAuth,
    requireRole('RECEPTION'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = resolveDb();
        await db.resetDemoDataTx(req.user!.id);
        const appointments = await db.listAppointmentsForUser(req.user!);
        const changeLogs = await db.listChangeLogs(req.user!);
        return res.json({
          ok: true,
          message: 'Demo data restored to the 3 initial booked appointments.',
          appointments,
          changeLogs,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Demo reset failed',
        });
      }
    }
  );

  return app;
}
