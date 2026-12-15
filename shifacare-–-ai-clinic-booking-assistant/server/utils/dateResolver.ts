import { formatFullDate, getClinicClock, getIsoWeekday } from '../config/clinic.ts';

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

const WEEKDAY_MAP: Record<string, number> = {
  monday: 1,
  mon: 1,
  peer: 1,
  somwar: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  mangal: 2,
  wednesday: 3,
  wed: 3,
  budh: 3,
  thursday: 4,
  thu: 4,
  thurs: 4,
  jumeraat: 4,
  jumerat: 4,
  friday: 5,
  fri: 5,
  jumma: 5,
  juma: 5,
  saturday: 6,
  sat: 6,
  hafta: 6,
  sunday: 7,
  sun: 7,
  itwar: 7,
};

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Resolves natural-language English & Roman Urdu date expressions strictly
 * anchored to CLINIC_TODAY (default 2026-12-15, Tuesday).
 */
export function resolveClinicDate(rawInput: string | null | undefined, clinicToday?: string): string | null {
  if (!rawInput) return null;
  const today = clinicToday || getClinicClock().today;
  const text = rawInput.trim().toLowerCase();
  if (!text) return null;

  // 1. Exact ISO date YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return isoMatch[1];
  }

  // 2. Relative terms (English & Roman Urdu)
  // Check "day after tomorrow" / "parson" BEFORE "tomorrow" / "kal"
  if (/\b(day after tomorrow|parson|parso)\b/.test(text)) {
    return addDaysIso(today, 2);
  }
  if (/\b(tomorrow|kal)\b/.test(text)) {
    return addDaysIso(today, 1);
  }
  if (/\b(today|aaj|aj)\b/.test(text)) {
    return today;
  }

  // 3. Explicit day + month (e.g. "18 December", "December 18", "18 Dec 2026")
  const dayMonthMatch = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/
  );
  if (dayMonthMatch) {
    const day = Number(dayMonthMatch[1]);
    const month = MONTH_MAP[dayMonthMatch[2]];
    const year = dayMonthMatch[3] ? Number(dayMonthMatch[3]) : Number(today.slice(0, 4));
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const monthDayMatch = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b/
  );
  if (monthDayMatch) {
    const month = MONTH_MAP[monthDayMatch[1]];
    const day = Number(monthDayMatch[2]);
    const year = monthDayMatch[3] ? Number(monthDayMatch[3]) : Number(today.slice(0, 4));
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // 4. Weekday names (with optional "next" / "aglay" / "this")
  const nextPrefix = /\b(next|aglay|agle|agla)\s+([a-z]+)\b/.exec(text);
  const todayIsoDow = getIsoWeekday(today); // Tuesday = 2

  if (nextPrefix && WEEKDAY_MAP[nextPrefix[2]]) {
    const targetDow = WEEKDAY_MAP[nextPrefix[2]];
    let delta = targetDow - todayIsoDow;
    if (delta <= 0) {
      delta += 7;
    } else if (delta < 7 && targetDow >= todayIsoDow) {
      // Wait: for "next Monday" on Tuesday 15 Dec -> Mon 21 Dec (+6 days).
      // For "next Tuesday" on Tuesday 15 Dec -> Tue 22 Dec (+7 days).
      // Notice delta for Mon (1) from Tue (2) is -1 + 7 = 6 -> 2026-12-21!
      // Notice delta for Tue (2) from Tue (2) is 0 + 7 = 7 -> 2026-12-22!
      // What if someone says "next Friday" on Tuesday 15 Dec? Usually Friday 18 Dec (+3) or 25 Dec;
      // keeping delta > 0 gives the upcoming occurrence, and delta <= 0 adds 7.
    }
    return addDaysIso(today, delta);
  }

  for (const [token, targetDow] of Object.entries(WEEKDAY_MAP)) {
    const regex = new RegExp(`\\b${token}\\b`);
    if (regex.test(text)) {
      let delta = targetDow - todayIsoDow;
      if (delta < 0) delta += 7;
      // If today is Tuesday and user says "Tuesday" without "today", keep today unless "next tuesday" was handled above
      return addDaysIso(today, delta);
    }
  }

  return null;
}

/**
 * Normalizes times like "4", "4pm", "4:00 PM", "16:00", "11 baje", "11:30" into "HH:MM" 24-hour.
 * Uses optional doctor working window to disambiguate bare hours like "4" -> "16:00" for Dentist (15:00-18:00).
 */
export function normalizeClinicTime(
  rawTime: string | null | undefined,
  doctorHours?: { startHour: string; endHour: string }
): string | null {
  if (!rawTime) return null;
  const cleaned = rawTime.trim().toLowerCase();
  if (!cleaned) return null;

  // Match HH:MM with optional am/pm
  const fullMatch = cleaned.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/);
  if (fullMatch) {
    let hour = Number(fullMatch[1]);
    const min = Number(fullMatch[2]);
    const meridiem = fullMatch[3];
    if (min < 0 || min > 59 || hour > 23) return null;
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (!meridiem && doctorHours && hour >= 1 && hour <= 12) {
      hour = disambiguateHourWithSchedule(hour, doctorHours);
    }
    return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  // Match bare hour like "4", "4pm", "4 baje", "11 baje"
  const hourMatch = cleaned.match(/\b(\d{1,2})\s*(am|pm|baje|bj)?\b/);
  if (hourMatch) {
    let hour = Number(hourMatch[1]);
    const suffix = hourMatch[2];
    if (hour > 23) return null;
    if (suffix === 'pm' && hour < 12) hour += 12;
    else if (suffix === 'am' && hour === 12) hour = 0;
    else if (hour >= 1 && hour <= 12) {
      if (doctorHours) {
        hour = disambiguateHourWithSchedule(hour, doctorHours);
      } else if (hour >= 1 && hour <= 6) {
        // Clinic hours span 10:00 to 18:00; 1..6 without AM/PM in clinic context means PM (13:00..18:00)
        hour += 12;
      }
    }
    return `${String(hour).padStart(2, '0')}:00`;
  }

  return null;
}

function disambiguateHourWithSchedule(
  hour12: number,
  doctorHours: { startHour: string; endHour: string }
): number {
  const startH = Number(doctorHours.startHour.split(':')[0]);
  const endH = Number(doctorHours.endHour.split(':')[0]);
  if (hour12 >= startH && hour12 < endH) return hour12;
  if (hour12 + 12 >= startH && hour12 + 12 < endH) return hour12 + 12;
  if (hour12 >= 1 && hour12 <= 6 && endH >= 13) return hour12 + 12;
  return hour12;
}

export function formatTimeDisplay(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${hhmm} (${h12}:${mStr} ${suffix})`;
}

export function formatReadableDate(isoDate: string): string {
  return formatFullDate(isoDate);
}
