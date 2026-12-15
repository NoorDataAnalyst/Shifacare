import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { formatFullDate } from '../config/clinic.ts';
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

export class SupabaseDatabaseAdapter implements DatabaseAdapter {
  readonly mode = 'supabase' as const;
  private adminClient: SupabaseClient;
  private anonClient: SupabaseClient;

  constructor(url: string, serviceKey: string, publishableKey: string) {
    this.adminClient = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    this.anonClient = createClient(url, publishableKey || serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  async authenticateUser(email: string, password: string): Promise<{ user: Profile; token: string } | null> {
    const { data, error } = await this.anonClient.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error || !data.user || !data.session) {
      return null;
    }
    const profile = await this.getProfileById(data.user.id);
    if (!profile) return null;
    return { user: profile, token: data.session.access_token };
  }

  async verifyToken(token: string): Promise<Profile | null> {
    if (!token) return null;
    const { data, error } = await this.adminClient.auth.getUser(token);
    if (error || !data.user) return null;
    return this.getProfileById(data.user.id);
  }

  async getProfileById(id: string): Promise<Profile | null> {
    const { data, error } = await this.adminClient
      .from('profiles')
      .select('id, email, full_name, role, phone, created_at')
      .eq('id', id)
      .single();
    if (error || !data) return null;
    return {
      id: data.id,
      email: data.email,
      fullName: data.full_name,
      role: data.role,
      phone: data.phone,
      createdAt: data.created_at,
    };
  }

  async listPatients(): Promise<Profile[]> {
    const { data, error } = await this.adminClient
      .from('profiles')
      .select('id, email, full_name, role, phone, created_at')
      .eq('role', 'PATIENT')
      .order('full_name', { ascending: true });
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_LIST_PATIENTS');
    return data.map((r) => ({
      id: r.id,
      email: r.email,
      fullName: r.full_name,
      role: r.role,
      phone: r.phone,
      createdAt: r.created_at,
    }));
  }

  async listDoctors(): Promise<Doctor[]> {
    const { data, error } = await this.adminClient
      .from('doctors')
      .select('*')
      .order('name', { ascending: true });
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_LIST_DOCTORS');
    return data.map((r) => ({
      id: r.id,
      profileId: r.profile_id,
      slug: r.slug,
      name: r.name,
      email: r.email,
      specialty: r.specialty,
      workingDays: r.working_days,
      startHour: r.start_hour,
      endHour: r.end_hour,
      slotMinutes: r.slot_minutes,
      bio: r.bio || '',
      avatarUrl: r.avatar_url || '',
    }));
  }

  async getDoctorById(id: string): Promise<Doctor | null> {
    const { data, error } = await this.adminClient
      .from('doctors')
      .select('*')
      .eq('id', id)
      .single();
    if (error || !data) return null;
    return {
      id: data.id,
      profileId: data.profile_id,
      slug: data.slug,
      name: data.name,
      email: data.email,
      specialty: data.specialty,
      workingDays: data.working_days,
      startHour: data.start_hour,
      endHour: data.end_hour,
      slotMinutes: data.slot_minutes,
      bio: data.bio || '',
      avatarUrl: data.avatar_url || '',
    };
  }

  private mapAppointment(r: Record<string, unknown>): AppointmentView {
    const patient = r.patient as { full_name: string; email: string } | null;
    const doctor = r.doctor as { name: string; specialty: string; avatar_url: string } | null;
    const dateStr = String(r.appointment_date).slice(0, 10);
    return {
      id: String(r.id),
      patientId: String(r.patient_id),
      patientName: patient?.full_name || 'Patient',
      patientEmail: patient?.email || '',
      doctorId: String(r.doctor_id),
      doctorName: doctor?.name || 'Doctor',
      specialty: doctor?.specialty || '',
      doctorAvatarUrl: doctor?.avatar_url || '',
      appointmentDate: dateStr,
      appointmentDateFormatted: formatFullDate(dateStr),
      appointmentTime: String(r.appointment_time),
      status: r.status as AppointmentView['status'],
      notes: r.notes ? String(r.notes) : null,
      bookedAt: String(r.booked_at),
      updatedAt: String(r.updated_at),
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
    let query = this.adminClient
      .from('appointments')
      .select(`
        *,
        patient:profiles!appointments_patient_id_fkey(full_name, email),
        doctor:doctors!appointments_doctor_id_fkey(name, specialty, avatar_url, profile_id)
      `)
      .order('appointment_date', { ascending: true })
      .order('appointment_time', { ascending: true });

    if (user.role === 'PATIENT') {
      query = query.eq('patient_id', user.id);
    } else if (user.role === 'DOCTOR') {
      const { data: doc } = await this.adminClient
        .from('doctors')
        .select('id')
        .eq('profile_id', user.id)
        .single();
      if (!doc) return [];
      query = query.eq('doctor_id', doc.id);
    }

    if (filters?.status && filters.status !== 'ALL') {
      query = query.eq('status', filters.status);
    }
    if (filters?.doctorId && filters.doctorId !== 'ALL') {
      query = query.eq('doctor_id', filters.doctorId);
    }
    if (filters?.patientId && filters.patientId !== 'ALL' && user.role === 'RECEPTION') {
      query = query.eq('patient_id', filters.patientId);
    }
    if (filters?.date) {
      query = query.eq('appointment_date', filters.date);
    }

    const { data, error } = await query;
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_LIST_APPOINTMENTS');

    let mapped = data.map((row) => this.mapAppointment(row as Record<string, unknown>));
    if (filters?.search) {
      const q = filters.search.trim().toLowerCase();
      mapped = mapped.filter(
        (a) =>
          a.patientName.toLowerCase().includes(q) ||
          a.doctorName.toLowerCase().includes(q) ||
          a.specialty.toLowerCase().includes(q)
      );
    }
    return mapped;
  }

  async getAppointmentById(id: string): Promise<AppointmentView | null> {
    const { data, error } = await this.adminClient
      .from('appointments')
      .select(`
        *,
        patient:profiles!appointments_patient_id_fkey(full_name, email),
        doctor:doctors!appointments_doctor_id_fkey(name, specialty, avatar_url)
      `)
      .eq('id', id)
      .single();
    if (error || !data) return null;
    return this.mapAppointment(data as Record<string, unknown>);
  }

  async getBookedTimesForDoctorDate(
    doctorId: string,
    date: string,
    excludeAppointmentId?: string
  ): Promise<string[]> {
    let query = this.adminClient
      .from('appointments')
      .select('appointment_time')
      .eq('doctor_id', doctorId)
      .eq('appointment_date', date)
      .eq('status', 'BOOKED')
      .order('appointment_time', { ascending: true });
    if (excludeAppointmentId) {
      query = query.neq('id', excludeAppointmentId);
    }
    const { data, error } = await query;
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_CHECK_SLOTS');
    return data.map((r) => r.appointment_time);
  }

  async bookAppointmentTx(params: {
    patientId: string;
    doctorId: string;
    appointmentDate: string;
    appointmentTime: string;
    notes?: string;
    performedBy: string;
  }): Promise<AppointmentView> {
    const { data, error } = await this.adminClient.rpc('book_appointment_tx', {
      p_patient_id: params.patientId,
      p_doctor_id: params.doctorId,
      p_appointment_date: params.appointmentDate,
      p_appointment_time: params.appointmentTime,
      p_notes: params.notes ?? null,
      p_performed_by: params.performedBy,
    });
    if (error) {
      if (error.message.includes('SLOT_ALREADY_BOOKED') || error.code === '23505') {
        throw new Error('SLOT_ALREADY_BOOKED');
      }
      throw new Error(error.message);
    }
    const created = await this.getAppointmentById(data.id);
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
    const { data, error } = await this.adminClient.rpc('reschedule_appointment_tx', {
      p_appointment_id: params.appointmentId,
      p_actor_id: params.actorId,
      p_new_doctor_id: params.newDoctorId,
      p_new_date: params.newDate,
      p_new_time: params.newTime,
    });
    if (error) {
      if (error.message.includes('SLOT_ALREADY_BOOKED') || error.code === '23505') {
        throw new Error('SLOT_ALREADY_BOOKED');
      }
      throw new Error(error.message);
    }
    const updated = await this.getAppointmentById(data.id);
    if (!updated) throw new Error('RESCHEDULE_FAILED');
    return updated;
  }

  async cancelAppointmentTx(params: {
    appointmentId: string;
    actorId: string;
    reason?: string;
  }): Promise<AppointmentView> {
    const { data, error } = await this.adminClient.rpc('cancel_appointment_tx', {
      p_appointment_id: params.appointmentId,
      p_actor_id: params.actorId,
      p_reason: params.reason || 'Cancelled by patient',
    });
    if (error) throw new Error(error.message);
    const updated = await this.getAppointmentById(data.id);
    if (!updated) throw new Error('CANCEL_FAILED');
    return updated;
  }

  async listChangeLogs(user: Profile, patientIdFilter?: string): Promise<ChangeLogView[]> {
    let query = this.adminClient
      .from('appointment_change_logs')
      .select(`
        *,
        patient:profiles!appointment_change_logs_patient_id_fkey(full_name),
        actor:profiles!appointment_change_logs_performed_by_fkey(full_name)
      `)
      .order('created_at', { ascending: false })
      .limit(100);

    if (user.role === 'PATIENT') {
      query = query.eq('patient_id', user.id);
    } else if (user.role === 'DOCTOR') {
      query = query.eq('performed_by', user.id);
    } else if (patientIdFilter && patientIdFilter !== 'ALL') {
      query = query.eq('patient_id', patientIdFilter);
    }

    const { data, error } = await query;
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_LIST_LOGS');

    return data.map((r) => ({
      id: r.id,
      appointmentId: r.appointment_id,
      patientId: r.patient_id,
      patientName: (r.patient as { full_name: string } | null)?.full_name || 'Patient',
      performedBy: r.performed_by,
      performedByName: (r.actor as { full_name: string } | null)?.full_name || 'User',
      action: r.action,
      previousData: r.previous_data,
      newData: r.new_data,
      summary: r.summary,
      createdAt: r.created_at,
    }));
  }

  async getOrCreateActiveChatSession(patientId: string): Promise<ChatSession> {
    const { data } = await this.adminClient
      .from('chat_sessions')
      .select('*')
      .eq('patient_id', patientId)
      .order('updated_at', { ascending: false })
      .limit(1);

    if (data && data.length > 0) {
      const s = data[0];
      return {
        id: s.id,
        patientId: s.patient_id,
        title: s.title,
        pendingAction: s.pending_action as PendingConfirmationProposal | null,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      };
    }

    const { data: created, error } = await this.adminClient
      .from('chat_sessions')
      .insert({ patient_id: patientId, title: 'ShifaCare Assistant', pending_action: null })
      .select('*')
      .single();
    if (error || !created) throw new Error(error?.message || 'FAILED_TO_CREATE_SESSION');

    return {
      id: created.id,
      patientId: created.patient_id,
      title: created.title,
      pendingAction: null,
      createdAt: created.created_at,
      updatedAt: created.updated_at,
    };
  }

  async updateChatSessionPendingAction(
    sessionId: string,
    pendingAction: PendingConfirmationProposal | null
  ): Promise<void> {
    const { error } = await this.adminClient
      .from('chat_sessions')
      .update({ pending_action: pendingAction, updated_at: new Date().toISOString() })
      .eq('id', sessionId);
    if (error) throw new Error(error.message);
  }

  async listChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]> {
    const { data, error } = await this.adminClient
      .from('chat_messages')
      .select('*')
      .eq('session_id', sessionId)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: true });
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_LIST_MESSAGES');

    return data.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      patientId: r.patient_id,
      sender: r.sender,
      content: r.content,
      metadata: r.metadata as ChatMessageMetadata | null,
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
    const { data, error } = await this.adminClient
      .from('chat_messages')
      .insert({
        session_id: params.sessionId,
        patient_id: params.patientId,
        sender: params.sender,
        content: params.content,
        metadata: params.metadata ?? null,
      })
      .select('*')
      .single();
    if (error || !data) throw new Error(error?.message || 'FAILED_TO_ADD_MESSAGE');

    await this.adminClient
      .from('chat_sessions')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', params.sessionId);

    return {
      id: data.id,
      sessionId: data.session_id,
      patientId: data.patient_id,
      sender: data.sender,
      content: data.content,
      metadata: data.metadata as ChatMessageMetadata | null,
      createdAt: data.created_at,
    };
  }

  async markProposalMessageResolved(
    sessionId: string,
    proposalId: string,
    resolution: 'CONFIRMED' | 'CANCELLED'
  ): Promise<void> {
    const { data } = await this.adminClient
      .from('chat_messages')
      .select('id, metadata')
      .eq('session_id', sessionId)
      .not('metadata', 'is', null);

    if (!data) return;
    for (const row of data) {
      const meta = row.metadata as ChatMessageMetadata | null;
      if (meta?.proposal?.proposalId === proposalId) {
        await this.adminClient
          .from('chat_messages')
          .update({ metadata: { ...meta, proposalResolved: resolution } })
          .eq('id', row.id);
      }
    }
  }

  async resetDemoDataTx(actorId: string): Promise<void> {
    const { error } = await this.adminClient.rpc('reset_demo_data_tx', {
      p_actor_id: actorId,
    });
    if (error) throw new Error(error.message);
  }
}
