export type UserRole = 'PATIENT' | 'RECEPTION' | 'DOCTOR';
export type AppointmentStatus = 'BOOKED' | 'CANCELLED' | 'COMPLETED';
export type ChangeAction = 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'DEMO_RESET';

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  phone: string | null;
  createdAt: string;
}

export interface Doctor {
  id: string;
  profileId: string | null;
  slug: string;
  name: string;
  email: string;
  specialty: string;
  workingDays: number[];
  startHour: string;
  endHour: string;
  slotMinutes: number;
  bio: string;
  avatarUrl: string;
}

export interface AppointmentView {
  id: string;
  patientId: string;
  patientName: string;
  patientEmail: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  doctorAvatarUrl: string;
  appointmentDate: string; // YYYY-MM-DD
  appointmentDateFormatted: string;
  appointmentTime: string; // HH:MM
  status: AppointmentStatus;
  notes: string | null;
  bookedAt: string;
  updatedAt: string;
}

export interface ChangeLogView {
  id: string;
  appointmentId: string | null;
  patientId: string;
  patientName: string;
  performedBy: string;
  performedByName: string;
  action: ChangeAction;
  previousData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  summary: string;
  createdAt: string;
}

export interface PendingConfirmationProposal {
  proposalId: string;
  operation: 'BOOK' | 'RESCHEDULE' | 'CANCEL';
  createdAt: string;
  availabilityVerified: boolean;
  availabilityMessage: string;
  currentAppointment?: {
    id: string;
    doctorId: string;
    doctorName: string;
    specialty: string;
    appointmentDate: string;
    appointmentDateFormatted: string;
    appointmentTime: string;
  };
  proposedAppointment?: {
    doctorId: string;
    doctorName: string;
    specialty: string;
    appointmentDate: string;
    appointmentDateFormatted: string;
    appointmentTime: string;
    notes?: string;
  };
}

export interface SlotSuggestion {
  doctorId: string;
  doctorName: string;
  specialty: string;
  appointmentDate: string;
  appointmentDateFormatted: string;
  appointmentTime: string;
}

export interface ChatMessageMetadata {
  intent?: string;
  language?: string;
  isEmergency?: boolean;
  isPrivacyRefusal?: boolean;
  proposal?: PendingConfirmationProposal | null;
  proposalResolved?: 'CONFIRMED' | 'CANCELLED' | null;
  alternatives?: SlotSuggestion[];
  availableSlots?: {
    doctorName: string;
    specialty: string;
    date: string;
    dateFormatted: string;
    slots: string[];
  }[];
  appointmentsSnapshot?: AppointmentView[];
}

export interface ChatSession {
  id: string;
  patientId: string;
  title: string;
  pendingAction: PendingConfirmationProposal | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  patientId: string;
  sender: 'USER' | 'ASSISTANT';
  content: string;
  metadata: ChatMessageMetadata | null;
  createdAt: string;
}

export interface AvailabilityResult {
  doctor: Doctor;
  date: string;
  dateFormatted: string;
  isClinicOpen: boolean;
  isDoctorWorking: boolean;
  reasonIfClosed: string | null;
  allSlots: string[];
  bookedSlots: string[];
  availableSlots: string[];
}

export interface DatabaseAdapter {
  readonly mode: 'supabase' | 'sqlite';
  authenticateUser(email: string, password: string): Promise<{ user: Profile; token: string } | null>;
  verifyToken(token: string): Promise<Profile | null>;
  getProfileById(id: string): Promise<Profile | null>;
  listPatients(): Promise<Profile[]>;
  listDoctors(): Promise<Doctor[]>;
  getDoctorById(id: string): Promise<Doctor | null>;
  listAppointmentsForUser(user: Profile, filters?: {
    status?: string;
    doctorId?: string;
    patientId?: string;
    date?: string;
    search?: string;
  }): Promise<AppointmentView[]>;
  getAppointmentById(id: string): Promise<AppointmentView | null>;
  getBookedTimesForDoctorDate(doctorId: string, date: string, excludeAppointmentId?: string): Promise<string[]>;
  bookAppointmentTx(params: {
    patientId: string;
    doctorId: string;
    appointmentDate: string;
    appointmentTime: string;
    notes?: string;
    performedBy: string;
  }): Promise<AppointmentView>;
  rescheduleAppointmentTx(params: {
    appointmentId: string;
    actorId: string;
    newDoctorId: string;
    newDate: string;
    newTime: string;
  }): Promise<AppointmentView>;
  cancelAppointmentTx(params: {
    appointmentId: string;
    actorId: string;
    reason?: string;
  }): Promise<AppointmentView>;
  listChangeLogs(user: Profile, patientIdFilter?: string): Promise<ChangeLogView[]>;
  getOrCreateActiveChatSession(patientId: string): Promise<ChatSession>;
  updateChatSessionPendingAction(sessionId: string, pendingAction: PendingConfirmationProposal | null): Promise<void>;
  listChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]>;
  addChatMessage(params: {
    sessionId: string;
    patientId: string;
    sender: 'USER' | 'ASSISTANT';
    content: string;
    metadata?: ChatMessageMetadata | null;
  }): Promise<ChatMessage>;
  markProposalMessageResolved(sessionId: string, proposalId: string, resolution: 'CONFIRMED' | 'CANCELLED'): Promise<void>;
  resetDemoDataTx(actorId: string): Promise<void>;
}
