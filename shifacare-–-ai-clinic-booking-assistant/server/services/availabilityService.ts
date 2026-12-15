import {
  formatFullDate,
  formatWeekdayList,
  generateDoctorSlots,
  getClinicClock,
  getIsoWeekday,
} from '../config/clinic.ts';
import type {
  AvailabilityResult,
  DatabaseAdapter,
  Doctor,
  SlotSuggestion,
} from '../db/types.ts';
import { addDaysIso } from '../utils/dateResolver.ts';

export function resolveDoctorFromInput(
  doctors: Doctor[],
  doctorName?: string | null,
  specialty?: string | null
): Doctor | null {
  const nameLower = (doctorName || '').trim().toLowerCase();
  const specLower = (specialty || '').trim().toLowerCase();

  if (nameLower) {
    const byName = doctors.find((d) => {
      const dLower = d.name.toLowerCase();
      return (
        dLower === nameLower ||
        dLower.includes(nameLower) ||
        nameLower.includes(dLower.replace('dr. ', ''))
      );
    });
    if (byName) return byName;
  }

  if (specLower) {
    const normalizedSpec = specLower
      .replace('pediatrician', 'paediatrician')
      .replace('pediatrics', 'paediatrician')
      .replace('paediatrics', 'paediatrician')
      .replace('dental', 'dentist')
      .replace('gp', 'general physician')
      .replace('physician', 'general physician')
      .replace('general doctor', 'general physician');

    const bySpec = doctors.find(
      (d) =>
        d.specialty.toLowerCase() === normalizedSpec ||
        d.specialty.toLowerCase().includes(normalizedSpec) ||
        normalizedSpec.includes(d.specialty.toLowerCase())
    );
    if (bySpec) return bySpec;
  }

  return null;
}

export async function checkDoctorAvailability(
  db: DatabaseAdapter,
  doctor: Doctor,
  isoDate: string,
  excludeAppointmentId?: string
): Promise<AvailabilityResult> {
  const dow = getIsoWeekday(isoDate);
  const dateFormatted = formatFullDate(isoDate);

  if (dow === 6 || dow === 7) {
    return {
      doctor,
      date: isoDate,
      dateFormatted,
      isClinicOpen: false,
      isDoctorWorking: false,
      reasonIfClosed: `ShifaCare Family Clinic is closed on Saturday and Sunday (${dateFormatted}).`,
      allSlots: [],
      bookedSlots: [],
      availableSlots: [],
    };
  }

  if (!doctor.workingDays.includes(dow)) {
    return {
      doctor,
      date: isoDate,
      dateFormatted,
      isClinicOpen: true,
      isDoctorWorking: false,
      reasonIfClosed: `${doctor.name} (${doctor.specialty}) does not work on ${dateFormatted.split(',')[0]}s. ${doctor.name} is available ${formatWeekdayList(doctor.workingDays)} from ${doctor.startHour} to ${doctor.endHour}.`,
      allSlots: [],
      bookedSlots: [],
      availableSlots: [],
    };
  }

  const allSlots = generateDoctorSlots(doctor);
  const bookedSlots = await db.getBookedTimesForDoctorDate(
    doctor.id,
    isoDate,
    excludeAppointmentId
  );
  const availableSlots = allSlots.filter((slot) => !bookedSlots.includes(slot));

  return {
    doctor,
    date: isoDate,
    dateFormatted,
    isClinicOpen: true,
    isDoctorWorking: true,
    reasonIfClosed: null,
    allSlots,
    bookedSlots,
    availableSlots,
  };
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export async function findNearestAvailableAlternatives(
  db: DatabaseAdapter,
  doctor: Doctor,
  anchorDate: string,
  preferredTime?: string | null,
  excludeAppointmentId?: string,
  limit = 6
): Promise<SlotSuggestion[]> {
  const clinicToday = getClinicClock().today;
  const startDate = anchorDate < clinicToday ? clinicToday : anchorDate;
  const suggestions: SlotSuggestion[] = [];
  const preferredMinutes = preferredTime ? timeToMinutes(preferredTime) : null;

  for (let offset = 0; offset <= 10 && suggestions.length < limit; offset++) {
    const candidateDate = addDaysIso(startDate, offset);
    const avail = await checkDoctorAvailability(
      db,
      doctor,
      candidateDate,
      excludeAppointmentId
    );
    if (!avail.isClinicOpen || !avail.isDoctorWorking || avail.availableSlots.length === 0) {
      continue;
    }

    const sortedSlots = [...avail.availableSlots];
    if (preferredMinutes !== null) {
      sortedSlots.sort(
        (a, b) =>
          Math.abs(timeToMinutes(a) - preferredMinutes) -
          Math.abs(timeToMinutes(b) - preferredMinutes)
      );
    }

    for (const slot of sortedSlots) {
      if (suggestions.length >= limit) break;
      suggestions.push({
        doctorId: doctor.id,
        doctorName: doctor.name,
        specialty: doctor.specialty,
        appointmentDate: candidateDate,
        appointmentDateFormatted: formatFullDate(candidateDate),
        appointmentTime: slot,
      });
    }
  }

  return suggestions;
}
