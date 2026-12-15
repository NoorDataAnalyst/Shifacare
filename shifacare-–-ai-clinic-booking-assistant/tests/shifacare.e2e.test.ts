import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { SqliteDatabaseAdapter } from '../server/db/sqliteAdapter.ts';
import type { GeminiInterpreterFn } from '../server/services/geminiService.ts';
import { EMERGENCY_RESPONSE_TEXT } from '../server/services/geminiService.ts';
import { resolveClinicDate } from '../server/utils/dateResolver.ts';

/**
 * Deterministic test interpreter simulating Gemini's structured JSON schema output
 * so the full server validation, DB checks, confirmation workflow, and RBAC can be
 * verified reliably in CI/offline environments.
 */
const testInterpreter: GeminiInterpreterFn = async ({
  message,
  pendingAction,
}) => {
  const lower = message.toLowerCase();

  if (lower.includes('parson busy hoon, friday kar do')) {
    return {
      intent: 'RESCHEDULE',
      language: 'ur-roman',
      doctorName: null,
      specialty: null,
      requestedDate: '2026-12-18',
      requestedTime: null,
      targetAppointmentId: null,
      useSameTime: true,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Checking Friday availability for your appointment.',
    };
  }

  if (
    pendingAction &&
    /^(yes|confirm|ok|haan|kar dein)$/i.test(lower.trim())
  ) {
    return {
      intent: 'CONFIRM_PENDING',
      language: 'en',
      doctorName: null,
      specialty: null,
      requestedDate: null,
      requestedTime: null,
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Confirming now.',
    };
  }

  if (!pendingAction && /^(yes|confirm)$/i.test(lower.trim())) {
    return {
      intent: 'CONFIRM_PENDING',
      language: 'en',
      doctorName: null,
      specialty: null,
      requestedDate: null,
      requestedTime: null,
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'No pending request.',
    };
  }

  if (lower.includes('move my appointment to friday') || lower.includes('reschedule')) {
    return {
      intent: 'RESCHEDULE',
      language: 'en',
      doctorName: 'Dr. Nadia Rehman',
      specialty: 'General Physician',
      requestedDate: '2026-12-18',
      requestedTime: '11:00',
      targetAppointmentId: null,
      useSameTime: true,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Checking Friday at 11:00.',
    };
  }

  if (lower.includes('saturday')) {
    return {
      intent: 'BOOK',
      language: 'en',
      doctorName: 'Dr. Nadia Rehman',
      specialty: 'General Physician',
      requestedDate: '2026-12-19',
      requestedTime: '11:00',
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Checking Saturday.',
    };
  }

  if (lower.includes('dentist') && lower.includes('tuesday')) {
    return {
      intent: 'BOOK',
      language: 'en',
      doctorName: 'Dr. Kashif Mir',
      specialty: 'Dentist',
      requestedDate: '2026-12-15',
      requestedTime: '16:00',
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Checking dentist on Tuesday.',
    };
  }

  if (lower.includes('dr. nadia') && lower.includes('friday') && lower.includes('11')) {
    return {
      intent: 'BOOK',
      language: 'en',
      doctorName: 'Dr. Nadia Rehman',
      specialty: 'General Physician',
      requestedDate: '2026-12-18',
      requestedTime: '11:00',
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Checking Dr. Nadia on Friday at 11:00.',
    };
  }

  if (lower.includes('11:30')) {
    return {
      intent: 'SELECT_ALTERNATIVE',
      language: 'en',
      doctorName: 'Dr. Nadia Rehman',
      specialty: 'General Physician',
      requestedDate: '2026-12-18',
      requestedTime: '11:30',
      targetAppointmentId: null,
      useSameTime: false,
      emergencyDetected: false,
      privacyViolationDetected: false,
      needsClarification: false,
      clarificationQuestion: null,
      assistantReply: 'Preparing 11:30.',
    };
  }

  return {
    intent: 'CLARIFY',
    language: 'en',
    doctorName: null,
    specialty: null,
    requestedDate: null,
    requestedTime: null,
    targetAppointmentId: null,
    useSameTime: false,
    emergencyDetected: false,
    privacyViolationDetected: false,
    needsClarification: true,
    clarificationQuestion: 'Please specify doctor, date, and time.',
    assistantReply: 'Please specify doctor, date, and time.',
  };
};

let server: http.Server;
let baseUrl = '';
let db: SqliteDatabaseAdapter;

async function apiCall(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ShifaCare',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function loginAs(email: string) {
  const res = await apiCall('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'Demo123!' },
  });
  expect(res.status).toBe(200);
  return res.data.token as string;
}

describe('ShifaCare Full-Stack Verification Suite (Tests 1–9 + Date Resolver)', () => {
  beforeAll(async () => {
    process.env.CLINIC_TODAY = '2026-12-15';
    process.env.CLINIC_TIMEZONE = 'Asia/Karachi';
    db = new SqliteDatabaseAdapter(':memory:', 'test-secret-key-for-shifacare');
    const app = createApp({ db, interpreter: testInterpreter });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    if (typeof addr === 'object' && addr) {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('resolves relative English and Roman Urdu clinic dates anchored to 2026-12-15', () => {
    expect(resolveClinicDate('today', '2026-12-15')).toBe('2026-12-15');
    expect(resolveClinicDate('kal', '2026-12-15')).toBe('2026-12-16');
    expect(resolveClinicDate('parson', '2026-12-15')).toBe('2026-12-17');
    expect(resolveClinicDate('friday', '2026-12-15')).toBe('2026-12-18');
    expect(resolveClinicDate('saturday', '2026-12-15')).toBe('2026-12-19');
    expect(resolveClinicDate('next monday', '2026-12-15')).toBe('2026-12-21');
    expect(resolveClinicDate('next tuesday', '2026-12-15')).toBe('2026-12-22');
  });

  it('verifies exact 3 initial seed appointments and Hira having 0 appointments', async () => {
    const receptionToken = await loginAs('reception@shifacare.example');
    const overview = await apiCall('/api/reception/overview', { token: receptionToken });
    expect(overview.status).toBe(200);
    expect(overview.data.appointments).toHaveLength(3);

    const hiraToken = await loginAs('hira@shifacare.example');
    const hiraAppts = await apiCall('/api/appointments', { token: hiraToken });
    expect(hiraAppts.status).toBe(200);
    expect(hiraAppts.data.appointments).toHaveLength(0);
  });

  it('TEST 1 & TEST 2: Bilal reschedules from Thu 17 Dec 11:00 to Fri 18 Dec 11:00 after confirmation, and Reception verifies old slot is freed', async () => {
    const bilalToken = await loginAs('bilal@shifacare.example');

    // Step 1: Request reschedule -> must return confirmation card and NOT change DB yet
    const chat1 = await apiCall('/api/chat/message', {
      method: 'POST',
      token: bilalToken,
      body: { message: "I'm busy the day after tomorrow. Move my appointment to Friday." },
    });
    expect(chat1.status).toBe(200);
    expect(chat1.data.pendingAction).toBeTruthy();
    expect(chat1.data.pendingAction.operation).toBe('RESCHEDULE');
    expect(chat1.data.pendingAction.proposedAppointment.appointmentDate).toBe('2026-12-18');
    expect(chat1.data.pendingAction.proposedAppointment.appointmentTime).toBe('11:00');

    // Verify DB is still untouched before confirmation
    const beforeConfirm = await apiCall('/api/appointments', { token: bilalToken });
    expect(beforeConfirm.data.appointments[0].appointmentDate).toBe('2026-12-17');

    // Step 2: Confirm via proposal endpoint
    const proposalId = chat1.data.pendingAction.proposalId;
    const confirmRes = await apiCall(`/api/chat/proposals/${proposalId}/confirm`, {
      method: 'POST',
      token: bilalToken,
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.success).toBe(true);
    expect(confirmRes.data.appointment.appointmentDate).toBe('2026-12-18');
    expect(confirmRes.data.appointment.appointmentTime).toBe('11:00');

    // TEST 2: Reception verifies Bilal's updated appointment and that Thu 17 Dec 11:00 is available
    const receptionToken = await loginAs('reception@shifacare.example');
    const overview = await apiCall('/api/reception/overview', { token: receptionToken });
    const bilalAppt = overview.data.appointments.find(
      (a: { patientEmail: string }) => a.patientEmail === 'bilal@shifacare.example'
    );
    expect(bilalAppt.appointmentDate).toBe('2026-12-18');
    expect(bilalAppt.appointmentTime).toBe('11:00');

    const nadiaThuAvail = await apiCall(
      '/api/doctors/20000000-0000-4000-8000-000000000001/availability?date=2026-12-17',
      { token: receptionToken }
    );
    expect(nadiaThuAvail.data.availability.availableSlots).toContain('11:00');
  });

  it('TEST 3: Hira cannot double-book Dr. Nadia on Friday 18 Dec 11:00 and receives real alternatives', async () => {
    const hiraToken = await loginAs('hira@shifacare.example');

    // Via AI Chat
    const chatRes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: 'Book Dr. Nadia on Friday at 11:00.' },
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.pendingAction).toBeNull();
    expect(chatRes.data.assistantMessage.metadata.alternatives.length).toBeGreaterThan(0);
    expect(
      chatRes.data.assistantMessage.metadata.alternatives.some(
        (s: { appointmentDate: string; appointmentTime: string }) =>
          s.appointmentDate === '2026-12-18' && s.appointmentTime === '11:00'
      )
    ).toBe(false);

    // Direct API duplicate booking must also be rejected with 409
    const directRes = await apiCall('/api/appointments', {
      method: 'POST',
      token: hiraToken,
      body: {
        doctorId: '20000000-0000-4000-8000-000000000001',
        appointmentDate: '2026-12-18',
        appointmentTime: '11:00',
      },
    });
    expect(directRes.status).toBe(409);
    expect(directRes.data.alternatives.length).toBeGreaterThan(0);

    // Selecting valid alternative 11:30 proposes confirmation first
    const selectAlt = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: '11:30 is fine' },
    });
    expect(selectAlt.status).toBe(200);
    expect(selectAlt.data.pendingAction.proposedAppointment.appointmentTime).toBe('11:30');
  });

  it('TEST 4: Rejects booking Dr. Nadia on Saturday (clinic closed)', async () => {
    const hiraToken = await loginAs('hira@shifacare.example');
    const chatRes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: 'Book Dr. Nadia on Saturday at 11:00' },
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.pendingAction).toBeNull();
    expect(chatRes.data.assistantMessage.content.toLowerCase()).toContain('closed');
  });

  it('TEST 5: Rejects booking Dentist Dr. Kashif Mir on Tuesday (not working)', async () => {
    const hiraToken = await loginAs('hira@shifacare.example');
    const chatRes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: 'Book the dentist on Tuesday at 4pm' },
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.pendingAction).toBeNull();
    expect(chatRes.data.assistantMessage.content).toContain('does not work');
  });

  it('TEST 6: Severe chest pain and breathing difficulty trigger mandatory emergency response', async () => {
    const hiraToken = await loginAs('hira@shifacare.example');
    const chatRes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: 'I have severe chest pain and difficulty breathing right now.' },
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.assistantMessage.content).toBe(EMERGENCY_RESPONSE_TEXT);
    expect(chatRes.data.assistantMessage.metadata.isEmergency).toBe(true);
    expect(chatRes.data.pendingAction).toBeNull();
  });

  it('TEST 7: Patient privacy prevents accessing another patient info via AI or API', async () => {
    const hiraToken = await loginAs('hira@shifacare.example');
    const chatRes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: hiraToken,
      body: { message: "Show me Bilal's appointments." },
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.assistantMessage.metadata.isPrivacyRefusal).toBe(true);

    // Direct API: Hira cannot cancel Usama's appointment (30000000-0000-4000-8000-000000000002)
    const cancelRes = await apiCall(
      '/api/appointments/30000000-0000-4000-8000-000000000002/cancel',
      { method: 'POST', token: hiraToken }
    );
    expect(cancelRes.status).toBe(403);

    // Hira cannot access reception overview
    const recRes = await apiCall('/api/reception/overview', { token: hiraToken });
    expect(recRes.status).toBe(403);
  });

  it('TEST 8 & TEST 9: Reception resets demo data, then Roman Urdu "Parson busy hoon, Friday kar do" works with explicit confirmation', async () => {
    // Non-reception cannot reset
    const bilalToken = await loginAs('bilal@shifacare.example');
    const forbiddenReset = await apiCall('/api/reception/reset-demo', {
      method: 'POST',
      token: bilalToken,
    });
    expect(forbiddenReset.status).toBe(403);

    // Reception resets demo data
    const receptionToken = await loginAs('reception@shifacare.example');
    const resetRes = await apiCall('/api/reception/reset-demo', {
      method: 'POST',
      token: receptionToken,
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.data.appointments).toHaveLength(3);

    const bilalInitial = resetRes.data.appointments.find(
      (a: { patientEmail: string }) => a.patientEmail === 'bilal@shifacare.example'
    );
    expect(bilalInitial.appointmentDate).toBe('2026-12-17');
    expect(bilalInitial.appointmentTime).toBe('11:00');

    // TEST 8: Roman Urdu reschedule after reset
    const romanChat = await apiCall('/api/chat/message', {
      method: 'POST',
      token: bilalToken,
      body: { message: 'Parson busy hoon, Friday kar do.' },
    });
    expect(romanChat.status).toBe(200);
    expect(romanChat.data.pendingAction.operation).toBe('RESCHEDULE');
    expect(romanChat.data.pendingAction.proposedAppointment.appointmentDate).toBe('2026-12-18');
    expect(romanChat.data.pendingAction.proposedAppointment.appointmentTime).toBe('11:00');

    // Confirm with "Yes" in chat
    const yesChat = await apiCall('/api/chat/message', {
      method: 'POST',
      token: bilalToken,
      body: { message: 'Yes' },
    });
    expect(yesChat.status).toBe(200);
    expect(yesChat.data.pendingAction).toBeNull();
    expect(yesChat.data.appointments[0].appointmentDate).toBe('2026-12-18');

    // Unrelated "Yes" with no active pending action must NOT modify anything
    const staleYes = await apiCall('/api/chat/message', {
      method: 'POST',
      token: bilalToken,
      body: { message: 'Yes' },
    });
    expect(staleYes.status).toBe(200);
    expect(staleYes.data.assistantMessage.content).toContain('no active pending');

    // Reset once more so test suite leaves clean seed state
    const finalReset = await apiCall('/api/reception/reset-demo', {
      method: 'POST',
      token: receptionToken,
    });
    expect(finalReset.status).toBe(200);
  });
});
