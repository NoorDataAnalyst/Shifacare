import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEMO_ACCOUNTS,
  DEMO_DOCTORS,
  INITIAL_SEED_APPOINTMENTS,
  formatFullDate,
  getIsoWeekday,
} from '../config/clinic.ts';
import type {
  AppointmentView,
  ChangeLogView,
  ChatMessage,
  ChatMessageMetadata,
  ChatSession,
  DatabaseAdapter,
  Doctor,
  PendingConfirmationProposal,
  Profile,
} from './types.ts';

const DEMO_PASSWORD = 'Demo123!';

function hashPassword(password: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  readonly mode = 'sqlite' as const;
  private db: DatabaseSync;
  private sessionSecret: string;

  constructor(dbFilePath?: string, sessionSecret?: string) {
    const resolvedPath =
      dbFilePath ||
      path.resolve(process.cwd(), '.data', 'shifacare.db');
    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }
    this.db = new DatabaseSync(resolvedPath);
    this.sessionSecret =
      sessionSecret ||
      process.env.SESSION_SECRET ||
      this.getOrCreateLocalSecret();
    this.initializeSchema();
    this.ensureSeeded();
  }

  private getOrCreateLocalSecret(): string {
    // Ephemeral fallback when SESSION_SECRET is unset; persistent within process
    if (!process.env.__SHIFACARE_EPHEMERAL_SECRET) {
      process.env.__SHIFACARE_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
    }
    return process.env.__SHIFACARE_EPHEMERAL_SECRET;
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('PATIENT', 'RECEPTION', 'DOCTOR')),
        phone TEXT,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS doctors (
        id TEXT PRIMARY KEY,
        profile_id TEXT UNIQUE REFERENCES profiles(id) ON DELETE SET NULL,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        specialty TEXT NOT NULL,
        working_days TEXT NOT NULL,
        start_hour TEXT NOT NULL,
        end_hour TEXT NOT NULL,
        slot_minutes INTEGER NOT NULL DEFAULT 30,
        bio TEXT NOT NULL,
        avatar_url TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS appointments (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
        appointment_date TEXT NOT NULL,
        appointment_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'CANCELLED', 'COMPLETED')),
        notes TEXT,
        booked_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_unique_active_slot
        ON appointments (doctor_id, appointment_date, appointment_time)
        WHERE status = 'BOOKED';

      CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id, appointment_date);
      CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date ON appointments(doctor_id, appointment_date);

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        pending_action TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK (sender IN ('USER', 'ASSISTANT')),
        content TEXT NOT NULL,
        metadata TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS appointment_change_logs (
        id TEXT PRIMARY KEY,
        appointment_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        performed_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK (action IN ('BOOKED', 'RESCHEDULED', 'CANCELLED', 'DEMO_RESET')),
        previous_data TEXT,
        new_data TEXT,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private ensureSeeded(): void {
    const profileCount = (this.db.prepare('SELECT COUNT(*) as c FROM profiles').get() as { c: number }).c;
    const nowIso = new Date().toISOString();

    if (profileCount === 0) {
      const insertProfile = this.db.prepare(`
        INSERT INTO profiles (id, email, full_name, role, phone, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const acc of DEMO_ACCOUNTS) {
        insertProfile.run(
          acc.id,
          acc.email.toLowerCase(),
          acc.fullName,
          acc.role,
          acc.phone,
          hashPassword(DEMO_PASSWORD),
          nowIso
        );
      }
    }

    const doctorCount = (this.db.prepare('SELECT COUNT(*) as c FROM doctors').get() as { c: number }).c;
    if (doctorCount === 0) {
      const insertDoctor = this.db.prepare(`
        INSERT INTO doctors (id, profile_id, slug, name, email, specialty, working_days, start_hour, end_hour, slot_minutes, bio, avatar_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const doc of DEMO_DOCTORS) {
        const profile = this.db
          .prepare('SELECT id FROM profiles WHERE email = ?')
          .get(doc.email.toLowerCase()) as { id: string } | undefined;
        insertDoctor.run(
          doc.id,
          profile?.id ?? null,
          doc.slug,
          doc.name,
          doc.email.toLowerCase(),
          doc.specialty,
          JSON.stringify(doc.workingDays),
          doc.startHour,
          doc.endHour,
          doc.slotMinutes,
          doc.bio,
          doc.avatarUrl
        );
      }
    }

    const apptCount = (this.db.prepare('SELECT COUNT(*) as c FROM appointments').get() as { c: number }).c;
    const logCount = (this.db.prepare('SELECT COUNT(*) as c FROM appointment_change_logs').get() as { c: number }).c;
    if (apptCount === 0 && logCount === 0) {
      this.insertInitialSeedAppointments();
    }
  }

  private insertInitialSeedAppointments(): void {
    const insertAppt = this.db.prepare(`
      INSERT INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, status, notes, booked_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const seed of INITIAL_SEED_APPOINTMENTS) {
      const patient = this.db
        .prepare('SELECT id FROM profiles WHERE email = ?')
        .get(seed.patientEmail.toLowerCase()) as { id: string };
      const doctor = this.db
        .prepare('SELECT id FROM doctors WHERE email = ?')
        .get(seed.doctorEmail.toLowerCase()) as { id: string };
      insertAppt.run(
        seed.id,
        patient.id,
        doctor.id,
        seed.appointmentDate,
        seed.appointmentTime,
        seed.status,
        seed.notes,
        seed.bookedAt,
        seed.bookedAt
      );
    }
  }

  private signToken(user: Profile): string {
    const payload = Buffer.from(
      JSON.stringify({
        sub: user.id,
        role: user.role,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      })
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  async authenticateUser(email: string, password: string): Promise<{ user: Profile; token: string } | null> {
    const row = this.db
      .prepare('SELECT id, email, full_name, role, phone, password_hash, created_at FROM profiles WHERE lower(email) = lower(?)')
      .get(email.trim()) as
      | {
          id: string;
          email: string;
          full_name: string;
          role: Profile['role'];
          phone: string | null;
          password_hash: string;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      return null;
    }

    const user: Profile = {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      phone: row.phone,
      createdAt: row.created_at,
    };

    return { user, token: this.signToken(user) };
  }

  async verifyToken(token: string): Promise<Profile | null> {
    if (!token || !token.includes('.')) return null;
    const [payload, sig] = token.split('.');
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub: string;
        exp: number;
      };
      if (!parsed.sub || Date.now() > parsed.exp) return null;
      return this.getProfileById(parsed.sub);
    } catch {
      return null;
    }
  }

  async getProfileById(id: string): Promise<Profile | null> {
    const row = this.db
      .prepare('SELECT id, email, full_name, role, phone, created_at FROM profiles WHERE id = ?')
      .get(id) as
      | {
          id: string;
          email: string;
          full_name: string;
          role: Profile['role'];
          phone: string | null;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      phone: row.phone,
      createdAt: row.created_at,
    };
  }

  async listPatients(): Promise<Profile[]> {
    const rows = this.db
      .prepare("SELECT id, email, full_name, role, phone, created_at FROM profiles WHERE role = 'PATIENT' ORDER BY full_name ASC")
      .all() as Array<{
      id: string;
      email: string;
      full_name: string;
      role: Profile['role'];
      phone: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      fullName: r.full_name,
      role: r.role,
      phone: r.phone,
      createdAt: r.created_at,
    }));
  }

  async listDoctors(): Promise<Doctor[]> {
    const rows = this.db
      .prepare('SELECT * FROM doctors ORDER BY name ASC')
      .all() as Array<{
      id: string;
      profile_id: string | null;
      slug: string;
      name: string;
      email: string;
      specialty: string;
      working_days: string;
      start_hour: string;
      end_hour: string;
      slot_minutes: number;
      bio: string;
      avatar_url: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      profileId: r.profile_id,
      slug: r.slug,
      name: r.name,
      email: r.email,
      specialty: r.specialty,
      workingDays: JSON.parse(r.working_days) as number[],
      startHour: r.start_hour,
      endHour: r.end_hour,
      slotMinutes: r.slot_minutes,
      bio: r.bio,
      avatarUrl: r.avatar_url,
    }));
  }

  async getDoctorById(id: string): Promise<Doctor | null> {
    const row = this.db
      .prepare('SELECT * FROM doctors WHERE id = ?')
      .get(id) as
      | {
          id: string;
          profile_id: string | null;
          slug: string;
          name: string;
          email: string;
          specialty: string;
          working_days: string;
          start_hour: string;
          end_hour: string;
          slot_minutes: number;
          bio: string;
          avatar_url: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      profileId: row.profile_id,
      slug: row.slug,
      name: row.name,
      email: row.email,
      specialty: row.specialty,
      workingDays: JSON.parse(row.working_days) as number[],
      startHour: row.start_hour,
      endHour: row.end_hour,
      slotMinutes: row.slot_minutes,
      bio: row.bio,
      avatarUrl: row.avatar_url,
    };
  }

  private mapAppointmentRow(r: {
    id: string;
    patient_id: string;
    patient_name: string;
    patient_email: string;
    doctor_id: string;
    doctor_name: string;
    specialty: string;
    avatar_url: string;
    appointment_date: string;
    appointment_time: string;
    status: AppointmentView['status'];
    notes: string | null;
    booked_at: string;
    updated_at: string;
  }): AppointmentView {
    return {
      id: r.id,
      patientId: r.patient_id,
      patientName: r.patient_name,
      patientEmail: r.patient_email,
      doctorId: r.doctor_id,
      doctorName: r.doctor_name,
      specialty: r.specialty,
      doctorAvatarUrl: r.avatar_url,
      appointmentDate: r.appointment_date,
      appointmentDateFormatted: formatFullDate(r.appointment_date),
      appointmentTime: r.appointment_time,
      status: r.status,
      notes: r.notes,
      bookedAt: r.booked_at,
      updatedAt: r.updated_at,
    };
  }

  async listAppointmentsForUser(
    user: Profile,
    filters?: {
      status?: string;
      doctorId?: string;
      patientId?: string;
      date?: string;
      search?: string;
    }
  ): Promise<AppointmentView[]> {
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (user.role === 'PATIENT') {
      conditions.push('a.patient_id = ?');
      params.push(user.id);
    } else if (user.role === 'DOCTOR') {
      conditions.push('d.profile_id = ?');
      params.push(user.id);
    }

    if (filters?.status && filters.status !== 'ALL') {
      conditions.push('a.status = ?');
      params.push(filters.status);
    }
    if (filters?.doctorId && filters.doctorId !== 'ALL') {
      conditions.push('a.doctor_id = ?');
      params.push(filters.doctorId);
    }
    if (filters?.patientId && filters.patientId !== 'ALL' && user.role === 'RECEPTION') {
      conditions.push('a.patient_id = ?');
      params.push(filters.patientId);
    }
    if (filters?.date) {
      conditions.push('a.appointment_date = ?');
      params.push(filters.date);
    }
    if (filters?.search) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push('(lower(p.full_name) LIKE ? OR lower(d.name) LIKE ? OR lower(d.specialty) LIKE ?)');
      params.push(q, q, q);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT a.*, p.full_name AS patient_name, p.email AS patient_email,
               d.name AS doctor_name, d.specialty, d.avatar_url
        FROM appointments a
        JOIN profiles p ON p.id = a.patient_id
        JOIN doctors d ON d.id = a.doctor_id
        ${whereSql}
        ORDER BY a.appointment_date ASC, a.appointment_time ASC
      `)
      .all(...params) as Array<{
      id: string;
      patient_id: string;
      patient_name: string;
      patient_email: string;
      doctor_id: string;
      doctor_name: string;
      specialty: string;
      avatar_url: string;
      appointment_date: string;
      appointment_time: string;
      status: AppointmentView['status'];
      notes: string | null;
      booked_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => this.mapAppointmentRow(r));
  }

  async getAppointmentById(id: string): Promise<AppointmentView | null> {
    const row = this.db
      .prepare(`
        SELECT a.*, p.full_name AS patient_name, p.email AS patient_email,
               d.name AS doctor_name, d.specialty, d.avatar_url
        FROM appointments a
        JOIN profiles p ON p.id = a.patient_id
        JOIN doctors d ON d.id = a.doctor_id
        WHERE a.id = ?
      `)
      .get(id) as
      | {
          id: string;
          patient_id: string;
          patient_name: string;
          patient_email: string;
          doctor_id: string;
          doctor_name: string;
          specialty: string;
          avatar_url: string;
          appointment_date: string;
          appointment_time: string;
          status: AppointmentView['status'];
          notes: string | null;
          booked_at: string;
          updated_at: string;
        }
      | undefined;

    return row ? this.mapAppointmentRow(row) : null;
  }

  async getBookedTimesForDoctorDate(
    doctorId: string,
    date: string,
    excludeAppointmentId?: string
  ): Promise<string[]> {
    const sql = excludeAppointmentId
      ? "SELECT appointment_time FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND status = 'BOOKED' AND id <> ? ORDER BY appointment_time ASC"
      : "SELECT appointment_time FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND status = 'BOOKED' ORDER BY appointment_time ASC";
    const rows = (excludeAppointmentId
      ? this.db.prepare(sql).all(doctorId, date, excludeAppointmentId)
      : this.db.prepare(sql).all(doctorId, date)) as Array<{ appointment_time: string }>;
    return rows.map((r) => r.appointment_time);
  }

  async bookAppointmentTx(params: {
    patientId: string;
    doctorId: string;
    appointmentDate: string;
    appointmentTime: string;
    notes?: string;
    performedBy: string;
  }): Promise<AppointmentView> {
    const doctor = await this.getDoctorById(params.doctorId);
    if (!doctor) throw new Error('DOCTOR_NOT_FOUND');

    const dow = getIsoWeekday(params.appointmentDate);
    if (dow === 6 || dow === 7) throw new Error('CLINIC_CLOSED_WEEKEND');
    if (!doctor.workingDays.includes(dow)) throw new Error('DOCTOR_NOT_WORKING_THAT_DAY');

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const conflict = this.db
        .prepare(
          "SELECT id FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status = 'BOOKED'"
        )
        .get(params.doctorId, params.appointmentDate, params.appointmentTime);
      if (conflict) {
        throw new Error('SLOT_ALREADY_BOOKED');
      }

      this.db
        .prepare(
          `INSERT INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, status, notes, booked_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?)`
        )
        .run(
          id,
          params.patientId,
          params.doctorId,
          params.appointmentDate,
          params.appointmentTime,
          params.notes ?? null,
          nowIso,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO appointment_change_logs (id, appointment_id, patient_id, performed_by, action, previous_data, new_data, summary, created_at)
           VALUES (?, ?, ?, ?, 'BOOKED', NULL, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          id,
          params.patientId,
          params.performedBy,
          JSON.stringify({
            doctorId: params.doctorId,
            doctorName: doctor.name,
            appointmentDate: params.appointmentDate,
            appointmentTime: params.appointmentTime,
            status: 'BOOKED',
          }),
          `Booked ${doctor.name} on ${formatFullDate(params.appointmentDate)} at ${params.appointmentTime}`,
          nowIso
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        throw new Error('SLOT_ALREADY_BOOKED');
      }
      throw err;
    }

    const created = await this.getAppointmentById(id);
    if (!created) throw new Error('BOOKING_FAILED');
    return created;
  }

  async rescheduleAppointmentTx(params: {
    appointmentId: string;
    actorId: string;
    newDoctorId: string;
    newDate: string;
    newTime: string;
  }): Promise<AppointmentView> {
    const actor = await this.getProfileById(params.actorId);
    if (!actor) throw new Error('UNAUTHORIZED');

    const newDoctor = await this.getDoctorById(params.newDoctorId);
    if (!newDoctor) throw new Error('DOCTOR_NOT_FOUND');

    const dow = getIsoWeekday(params.newDate);
    if (dow === 6 || dow === 7) throw new Error('CLINIC_CLOSED_WEEKEND');
    if (!newDoctor.workingDays.includes(dow)) throw new Error('DOCTOR_NOT_WORKING_THAT_DAY');

    const nowIso = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare(
          `SELECT a.*, d.name AS doctor_name
           FROM appointments a
           JOIN doctors d ON d.id = a.doctor_id
           WHERE a.id = ?`
        )
        .get(params.appointmentId) as
        | {
            id: string;
            patient_id: string;
            doctor_id: string;
            doctor_name: string;
            appointment_date: string;
            appointment_time: string;
            status: string;
          }
        | undefined;

      if (!existing) throw new Error('APPOINTMENT_NOT_FOUND');
      if (existing.patient_id !== actor.id && actor.role !== 'RECEPTION') {
        throw new Error('FORBIDDEN');
      }
      if (existing.status !== 'BOOKED') {
        throw new Error('APPOINTMENT_NOT_ACTIVE');
      }

      const conflict = this.db
        .prepare(
          "SELECT id FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status = 'BOOKED' AND id <> ?"
        )
        .get(params.newDoctorId, params.newDate, params.newTime, params.appointmentId);
      if (conflict) {
        throw new Error('SLOT_ALREADY_BOOKED');
      }

      this.db
        .prepare(
          `UPDATE appointments
           SET doctor_id = ?, appointment_date = ?, appointment_time = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(params.newDoctorId, params.newDate, params.newTime, nowIso, params.appointmentId);

      this.db
        .prepare(
          `INSERT INTO appointment_change_logs (id, appointment_id, patient_id, performed_by, action, previous_data, new_data, summary, created_at)
           VALUES (?, ?, ?, ?, 'RESCHEDULED', ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          params.appointmentId,
          existing.patient_id,
          actor.id,
          JSON.stringify({
            doctorId: existing.doctor_id,
            doctorName: existing.doctor_name,
            appointmentDate: existing.appointment_date,
            appointmentTime: existing.appointment_time,
          }),
          JSON.stringify({
            doctorId: params.newDoctorId,
            doctorName: newDoctor.name,
            appointmentDate: params.newDate,
            appointmentTime: params.newTime,
          }),
          `Rescheduled from ${formatFullDate(existing.appointment_date)} ${existing.appointment_time} (${existing.doctor_name}) to ${formatFullDate(params.newDate)} ${params.newTime} (${newDoctor.name})`,
          nowIso
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        throw new Error('SLOT_ALREADY_BOOKED');
      }
      throw err;
    }

    const updated = await this.getAppointmentById(params.appointmentId);
    if (!updated) throw new Error('RESCHEDULE_FAILED');
    return updated;
  }

  async cancelAppointmentTx(params: {
    appointmentId: string;
    actorId: string;
    reason?: string;
  }): Promise<AppointmentView> {
    const actor = await this.getProfileById(params.actorId);
    if (!actor) throw new Error('UNAUTHORIZED');
    const nowIso = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare(
          `SELECT a.*, d.name AS doctor_name
           FROM appointments a
           JOIN doctors d ON d.id = a.doctor_id
           WHERE a.id = ?`
        )
        .get(params.appointmentId) as
        | {
            id: string;
            patient_id: string;
            doctor_id: string;
            doctor_name: string;
            appointment_date: string;
            appointment_time: string;
            status: string;
          }
        | undefined;

      if (!existing) throw new Error('APPOINTMENT_NOT_FOUND');
      if (existing.patient_id !== actor.id && actor.role !== 'RECEPTION') {
        throw new Error('FORBIDDEN');
      }
      if (existing.status !== 'BOOKED') {
        throw new Error('APPOINTMENT_NOT_ACTIVE');
      }

      this.db
        .prepare("UPDATE appointments SET status = 'CANCELLED', updated_at = ? WHERE id = ?")
        .run(nowIso, params.appointmentId);

      this.db
        .prepare(
          `INSERT INTO appointment_change_logs (id, appointment_id, patient_id, performed_by, action, previous_data, new_data, summary, created_at)
           VALUES (?, ?, ?, ?, 'CANCELLED', ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          params.appointmentId,
          existing.patient_id,
          actor.id,
          JSON.stringify({
            doctorName: existing.doctor_name,
            appointmentDate: existing.appointment_date,
            appointmentTime: existing.appointment_time,
            status: 'BOOKED',
          }),
          JSON.stringify({
            status: 'CANCELLED',
            reason: params.reason || 'Cancelled by patient',
          }),
          `Cancelled ${existing.doctor_name} on ${formatFullDate(existing.appointment_date)} at ${existing.appointment_time}`,
          nowIso
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const updated = await this.getAppointmentById(params.appointmentId);
    if (!updated) throw new Error('CANCEL_FAILED');
    return updated;
  }

  async listChangeLogs(user: Profile, patientIdFilter?: string): Promise<ChangeLogView[]> {
    const conditions: string[] = [];
    const params: string[] = [];

    if (user.role === 'PATIENT') {
      conditions.push('l.patient_id = ?');
      params.push(user.id);
    } else if (user.role === 'DOCTOR') {
      conditions.push('l.performed_by = ?');
      params.push(user.id);
    } else if (patientIdFilter && patientIdFilter !== 'ALL') {
      conditions.push('l.patient_id = ?');
      params.push(patientIdFilter);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT l.*, p.full_name AS patient_name, actor.full_name AS performed_by_name
        FROM appointment_change_logs l
        JOIN profiles p ON p.id = l.patient_id
        JOIN profiles actor ON actor.id = l.performed_by
        ${whereSql}
        ORDER BY l.created_at DESC
        LIMIT 100
      `)
      .all(...params) as Array<{
      id: string;
      appointment_id: string | null;
      patient_id: string;
      patient_name: string;
      performed_by: string;
      performed_by_name: string;
      action: ChangeLogView['action'];
      previous_data: string | null;
      new_data: string | null;
      summary: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      appointmentId: r.appointment_id,
      patientId: r.patient_id,
      patientName: r.patient_name,
      performedBy: r.performed_by,
      performedByName: r.performed_by_name,
      action: r.action,
      previousData: r.previous_data ? (JSON.parse(r.previous_data) as Record<string, unknown>) : null,
      newData: r.new_data ? (JSON.parse(r.new_data) as Record<string, unknown>) : null,
      summary: r.summary,
      createdAt: r.created_at,
    }));
  }

  async getOrCreateActiveChatSession(patientId: string): Promise<ChatSession> {
    const existing = this.db
      .prepare('SELECT * FROM chat_sessions WHERE patient_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(patientId) as
      | {
          id: string;
          patient_id: string;
          title: string;
          pending_action: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (existing) {
      return {
        id: existing.id,
        patientId: existing.patient_id,
        title: existing.title,
        pendingAction: existing.pending_action
          ? (JSON.parse(existing.pending_action) as PendingConfirmationProposal)
          : null,
        createdAt: existing.created_at,
        updatedAt: existing.updated_at,
      };
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO chat_sessions (id, patient_id, title, pending_action, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)'
      )
      .run(id, patientId, 'ShifaCare Assistant', nowIso, nowIso);

    return {
      id,
      patientId,
      title: 'ShifaCare Assistant',
      pendingAction: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async updateChatSessionPendingAction(
    sessionId: string,
    pendingAction: PendingConfirmationProposal | null
  ): Promise<void> {
    this.db
      .prepare('UPDATE chat_sessions SET pending_action = ?, updated_at = ? WHERE id = ?')
      .run(pendingAction ? JSON.stringify(pendingAction) : null, new Date().toISOString(), sessionId);
  }

  async listChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]> {
    const rows = this.db
      .prepare(
        'SELECT * FROM chat_messages WHERE session_id = ? AND patient_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(sessionId, patientId) as Array<{
      id: string;
      session_id: string;
      patient_id: string;
      sender: 'USER' | 'ASSISTANT';
      content: string;
      metadata: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      patientId: r.patient_id,
      sender: r.sender,
      content: r.content,
      metadata: r.metadata ? (JSON.parse(r.metadata) as ChatMessageMetadata) : null,
      createdAt: r.created_at,
    }));
  }

  async addChatMessage(params: {
    sessionId: string;
    patientId: string;
    sender: 'USER' | 'ASSISTANT';
    content: string;
    metadata?: ChatMessageMetadata | null;
  }): Promise<ChatMessage> {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, session_id, patient_id, sender, content, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.sessionId,
        params.patientId,
        params.sender,
        params.content,
        params.metadata ? JSON.stringify(params.metadata) : null,
        nowIso
      );

    this.db
      .prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?')
      .run(nowIso, params.sessionId);

    return {
      id,
      sessionId: params.sessionId,
      patientId: params.patientId,
      sender: params.sender,
      content: params.content,
      metadata: params.metadata ?? null,
      createdAt: nowIso,
    };
  }

  async markProposalMessageResolved(
    sessionId: string,
    proposalId: string,
    resolution: 'CONFIRMED' | 'CANCELLED'
  ): Promise<void> {
    const rows = this.db
      .prepare('SELECT id, metadata FROM chat_messages WHERE session_id = ? AND metadata IS NOT NULL')
      .all(sessionId) as Array<{ id: string; metadata: string }>;
    for (const row of rows) {
      const meta = JSON.parse(row.metadata) as ChatMessageMetadata;
      if (meta.proposal && meta.proposal.proposalId === proposalId) {
        meta.proposalResolved = resolution;
        this.db
          .prepare('UPDATE chat_messages SET metadata = ? WHERE id = ?')
          .run(JSON.stringify(meta), row.id);
      }
    }
  }

  async resetDemoDataTx(actorId: string): Promise<void> {
    const actor = await this.getProfileById(actorId);
    if (!actor || actor.role !== 'RECEPTION') {
      throw new Error('FORBIDDEN_RECEPTION_ONLY');
    }

    const nowIso = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('DELETE FROM chat_messages');
      this.db.exec('DELETE FROM chat_sessions');
      this.db.exec('DELETE FROM appointment_change_logs');
      this.db.exec('DELETE FROM appointments');

      this.insertInitialSeedAppointments();

      this.db
        .prepare(
          `INSERT INTO appointment_change_logs (id, appointment_id, patient_id, performed_by, action, previous_data, new_data, summary, created_at)
           VALUES (?, NULL, ?, ?, 'DEMO_RESET', NULL, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          actor.id,
          actor.id,
          JSON.stringify({ restoredAppointments: 3 }),
          'Reception reset demo data to the 3 initial seed appointments',
          nowIso
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
