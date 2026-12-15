export interface ClinicClockConfig {
  today: string; // YYYY-MM-DD
  timezone: string;
  demoTime: string; // HH:MM
  displayDate: string;
  displayDateTime: string;
}

export interface DoctorSeedConfig {
  id: string;
  slug: string;
  name: string;
  email: string;
  specialty: string;
  workingDays: number[]; // ISO weekday: 1=Mon ... 5=Fri
  startHour: string;
  endHour: string;
  slotMinutes: number;
  bio: string;
  avatarUrl: string;
}

export interface DemoAccountSeed {
  id: string;
  email: string;
  fullName: string;
  role: 'PATIENT' | 'RECEPTION' | 'DOCTOR';
  phone: string;
}

export const CLINIC_INFO = {
  name: 'ShifaCare Family Clinic',
  location: 'Islamabad, Pakistan',
  address: 'Plot 14, Sector F-7 Markaz, Islamabad',
  emergencyNumber: '1122',
  slotDurationMinutes: 30,
};

export function getClinicClock(): ClinicClockConfig {
  const today = process.env.CLINIC_TODAY || '2026-12-15';
  const timezone = process.env.CLINIC_TIMEZONE || 'Asia/Karachi';
  const demoTime = process.env.CLINIC_DEMO_TIME || '09:00';
  const displayDate = formatFullDate(today);
  return {
    today,
    timezone,
    demoTime,
    displayDate,
    displayDateTime: `${displayDate} · ${demoTime} (${timezone})`,
  };
}

export function formatFullDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function getIsoWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon ... 6=Sat
  return day === 0 ? 7 : day;
}

export function formatWeekdayList(workingDays: number[]): string {
  const names: Record<number, string> = {
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
    7: 'Sunday',
  };
  if (
    workingDays.length === 5 &&
    workingDays.every((d, idx) => d === idx + 1)
  ) {
    return 'Monday to Friday';
  }
  return workingDays.map((d) => names[d]).join(', ');
}

export function generateDoctorSlots(doctor: Pick<DoctorSeedConfig, 'startHour' | 'endHour' | 'slotMinutes'>): string[] {
  const [startH, startM] = doctor.startHour.split(':').map(Number);
  const [endH, endM] = doctor.endHour.split(':').map(Number);
  const startTotal = startH * 60 + startM;
  const endTotal = endH * 60 + endM;
  const slots: string[] = [];
  for (let t = startTotal; t + doctor.slotMinutes <= endTotal; t += doctor.slotMinutes) {
    const h = String(Math.floor(t / 60)).padStart(2, '0');
    const m = String(t % 60).padStart(2, '0');
    slots.push(`${h}:${m}`);
  }
  return slots;
}

export const DEMO_DOCTORS: DoctorSeedConfig[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    slug: 'dr-nadia-rehman',
    name: 'Dr. Nadia Rehman',
    email: 'nadia@shifacare.example',
    specialty: 'General Physician',
    workingDays: [1, 2, 3, 4, 5],
    startHour: '10:00',
    endHour: '13:00',
    slotMinutes: 30,
    bio: 'Senior family physician specializing in primary care, preventive health, and chronic condition management.',
    avatarUrl: '/src/assets/images/doctor_nadia_rehman_1797312860847.jpg',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    slug: 'dr-kashif-mir',
    name: 'Dr. Kashif Mir',
    email: 'kashif@shifacare.example',
    specialty: 'Dentist',
    workingDays: [1, 3, 5],
    startHour: '15:00',
    endHour: '18:00',
    slotMinutes: 30,
    bio: 'Dental surgeon providing restorative care, preventive oral checkups, and gentle family dentistry.',
    avatarUrl: '/src/assets/images/doctor_kashif_mir_1797312862499.jpg',
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    slug: 'dr-amna-farooq',
    name: 'Dr. Amna Farooq',
    email: 'amna@shifacare.example',
    specialty: 'Paediatrician',
    workingDays: [2, 4],
    startHour: '11:00',
    endHour: '14:00',
    slotMinutes: 30,
    bio: 'Child health specialist supporting infant development, immunizations, and paediatric acute care.',
    avatarUrl: '/src/assets/images/doctor_amna_farooq_1797312861547.jpg',
  },
];

export const DEMO_ACCOUNTS: DemoAccountSeed[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'reception@shifacare.example',
    fullName: 'Ayesha Khan (Reception)',
    role: 'RECEPTION',
    phone: '+92 51 2651000',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'bilal@shifacare.example',
    fullName: 'Bilal Hassan',
    role: 'PATIENT',
    phone: '+92 300 5550101',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'usama@shifacare.example',
    fullName: 'Usama Tariq',
    role: 'PATIENT',
    phone: '+92 300 5550102',
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'rabia@shifacare.example',
    fullName: 'Rabia Anwar',
    role: 'PATIENT',
    phone: '+92 300 5550103',
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'hira@shifacare.example',
    fullName: 'Hira Siddiqui',
    role: 'PATIENT',
    phone: '+92 300 5550104',
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    email: 'nadia@shifacare.example',
    fullName: 'Dr. Nadia Rehman',
    role: 'DOCTOR',
    phone: '+92 51 2651011',
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    email: 'kashif@shifacare.example',
    fullName: 'Dr. Kashif Mir',
    role: 'DOCTOR',
    phone: '+92 51 2651012',
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    email: 'amna@shifacare.example',
    fullName: 'Dr. Amna Farooq',
    role: 'DOCTOR',
    phone: '+92 51 2651013',
  },
];

export const INITIAL_SEED_APPOINTMENTS = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    patientEmail: 'bilal@shifacare.example',
    doctorEmail: 'nadia@shifacare.example',
    appointmentDate: '2026-12-17',
    appointmentTime: '11:00',
    status: 'BOOKED' as const,
    notes: 'General health consultation',
    bookedAt: '2026-12-14T10:00:00+05:00',
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    patientEmail: 'usama@shifacare.example',
    doctorEmail: 'kashif@shifacare.example',
    appointmentDate: '2026-12-16',
    appointmentTime: '16:00',
    status: 'BOOKED' as const,
    notes: 'Dental examination',
    bookedAt: '2026-12-14T11:30:00+05:00',
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    patientEmail: 'rabia@shifacare.example',
    doctorEmail: 'amna@shifacare.example',
    appointmentDate: '2026-12-17',
    appointmentTime: '11:00',
    status: 'BOOKED' as const,
    notes: 'Paediatric checkup for child',
    bookedAt: '2026-12-14T14:15:00+05:00',
  },
];
