export type UserRole = 'PATIENT' | 'RECEPTION' | 'DOCTOR';
export type AppointmentStatus = 'BOOKED' | 'CANCELLED' | 'COMPLETED';
export type ChangeAction = 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'DEMO_RESET';

export interface UserProfile {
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

export interface ClinicClock {
  today: string;
  timezone: string;
  demoTime: string;
  displayDate: string;
  displayDateTime: string;
}

export interface ClinicInfoResponse {
  clinic: {
    name: string;
    location: string;
    address: string;
    emergencyNumber: string;
    slotDurationMinutes: number;
  };
  clock: ClinicClock;
  databaseMode: 'supabase' | 'sqlite';
  doctors: Doctor[];
}

export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  patientEmail: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  doctorAvatarUrl: string;
  appointmentDate: string;
  appointmentDateFormatted: string;
  appointmentTime: string;
  status: AppointmentStatus;
  notes: string | null;
  bookedAt: string;
  updatedAt: string;
}

export interface ChangeLog {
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

export interface PendingProposal {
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
  proposal?: PendingProposal | null;
  proposalResolved?: 'CONFIRMED' | 'CANCELLED' | null;
  alternatives?: SlotSuggestion[];
  availableSlots?: {
    doctorName: string;
    specialty: string;
    date: string;
    dateFormatted: string;
    slots: string[];
  }[];
  appointmentsSnapshot?: Appointment[];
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

export interface ReceptionOverviewStats {
  totalAppointments: number;
  todayAppointments: number;
  upcomingAppointments: number;
  cancelledAppointments: number;
  registeredPatients: number;
}

export interface DoctorAvailability {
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
