import type {
  Appointment,
  ChangeLog,
  ChatMessage,
  ClinicInfoResponse,
  Doctor,
  DoctorAvailability,
  PendingProposal,
  ReceptionOverviewStats,
  SlotSuggestion,
  UserProfile,
} from '../types.ts';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'ShifaCare');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      alternatives?: SlotSuggestion[];
    };
    err.status = res.status;
    err.alternatives = data.alternatives;
    throw err;
  }
  return data as T;
}

export const api = {
  getClinicInfo: () => apiRequest<ClinicInfoResponse>('/api/clinic/info'),

  login: async (email: string, password: string) => {
    const data = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    inMemoryToken = data.token;
    return data.user;
  },

  logout: async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    inMemoryToken = null;
  },

  me: () => apiRequest<{ user: UserProfile }>('/api/auth/me'),

  getDoctorAvailability: (doctorId: string, date: string, excludeAppointmentId?: string) => {
    const params = new URLSearchParams({ date });
    if (excludeAppointmentId) params.set('excludeAppointmentId', excludeAppointmentId);
    return apiRequest<{ availability: DoctorAvailability; alternatives: SlotSuggestion[] }>(
      `/api/doctors/${encodeURIComponent(doctorId)}/availability?${params.toString()}`
    );
  },

  getAppointments: (filters?: {
    status?: string;
    doctorId?: string;
    patientId?: string;
    date?: string;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.doctorId) params.set('doctorId', filters.doctorId);
    if (filters?.patientId) params.set('patientId', filters.patientId);
    if (filters?.date) params.set('date', filters.date);
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    return apiRequest<{ appointments: Appointment[] }>(
      `/api/appointments${qs ? `?${qs}` : ''}`
    );
  },

  bookAppointment: (payload: {
    doctorId: string;
    appointmentDate: string;
    appointmentTime: string;
    notes?: string;
  }) =>
    apiRequest<{ appointment: Appointment }>('/api/appointments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rescheduleAppointment: (
    appointmentId: string,
    payload: { doctorId?: string; appointmentDate: string; appointmentTime: string }
  ) =>
    apiRequest<{ appointment: Appointment }>(
      `/api/appointments/${encodeURIComponent(appointmentId)}/reschedule`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  cancelAppointment: (appointmentId: string, reason?: string) =>
    apiRequest<{ appointment: Appointment }>(
      `/api/appointments/${encodeURIComponent(appointmentId)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  getChangeLogs: (patientId?: string) => {
    const qs = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    return apiRequest<{ logs: ChangeLog[] }>(`/api/change-logs${qs}`);
  },

  getChatSession: () =>
    apiRequest<{
      session: { id: string; pendingAction: PendingProposal | null };
      messages: ChatMessage[];
    }>('/api/chat/session'),

  sendChatMessage: (message: string) =>
    apiRequest<{
      userMessage: ChatMessage;
      assistantMessage: ChatMessage;
      pendingAction: PendingProposal | null;
      appointments: Appointment[];
    }>('/api/chat/message', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  confirmProposal: (proposalId: string) =>
    apiRequest<{
      success: boolean;
      appointment?: Appointment;
      assistantMessage: ChatMessage;
      appointments: Appointment[];
      pendingAction: PendingProposal | null;
    }>(`/api/chat/proposals/${encodeURIComponent(proposalId)}/confirm`, {
      method: 'POST',
    }),

  cancelProposal: (proposalId: string) =>
    apiRequest<{
      ok: boolean;
      assistantMessage: ChatMessage;
      appointments: Appointment[];
      pendingAction: PendingProposal | null;
    }>(`/api/chat/proposals/${encodeURIComponent(proposalId)}/cancel`, {
      method: 'POST',
    }),

  selectSlotForConfirmation: (slot: SlotSuggestion) =>
    apiRequest<{
      assistantMessage: ChatMessage;
      pendingAction: PendingProposal;
    }>('/api/chat/proposals/select-slot', {
      method: 'POST',
      body: JSON.stringify({
        doctorId: slot.doctorId,
        appointmentDate: slot.appointmentDate,
        appointmentTime: slot.appointmentTime,
      }),
    }),

  getReceptionOverview: () =>
    apiRequest<{
      stats: ReceptionOverviewStats;
      appointments: Appointment[];
      patients: UserProfile[];
      doctors: Doctor[];
      changeLogs: ChangeLog[];
      clock: ClinicInfoResponse['clock'];
    }>('/api/reception/overview'),

  resetDemoData: () =>
    apiRequest<{
      ok: boolean;
      message: string;
      appointments: Appointment[];
      changeLogs: ChangeLog[];
    }>('/api/reception/reset-demo', {
      method: 'POST',
    }),
};
