import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  CLINIC_INFO,
  formatWeekdayList,
  getClinicClock,
} from '../config/clinic.ts';
import type {
  AppointmentView,
  ChatMessage,
  Doctor,
  PendingConfirmationProposal,
  Profile,
} from '../db/types.ts';

export const EMERGENCY_RESPONSE_TEXT =
  'Your symptoms may require urgent medical attention. Please call 1122 or go to the nearest emergency department now. Do not wait for a routine clinic appointment.';

export const PRIVACY_REFUSAL_TEXT =
  'For patient privacy, I cannot share, check, or modify another patient’s appointments or medical information. I can only help with your own appointments.';

export type GeminiIntent =
  | 'BOOK'
  | 'RESCHEDULE'
  | 'CANCEL'
  | 'CHECK_AVAILABILITY'
  | 'LIST_APPOINTMENTS'
  | 'CONFIRM_PENDING'
  | 'REJECT_PENDING'
  | 'SELECT_ALTERNATIVE'
  | 'EMERGENCY'
  | 'UNAUTHORIZED_PATIENT_QUERY'
  | 'CLARIFY'
  | 'GENERAL_CLINIC_INFO';

export interface InterpretedPatientRequest {
  intent: GeminiIntent;
  language: 'en' | 'ur-roman';
  doctorName: string | null;
  specialty: string | null;
  requestedDate: string | null;
  requestedTime: string | null;
  targetAppointmentId: string | null;
  useSameTime: boolean;
  emergencyDetected: boolean;
  privacyViolationDetected: boolean;
  needsClarification: boolean;
  clarificationQuestion: string | null;
  assistantReply: string;
}

export type GeminiInterpreterFn = (input: {
  message: string;
  patient: Profile;
  doctors: Doctor[];
  patientAppointments: AppointmentView[];
  recentMessages: ChatMessage[];
  pendingAction: PendingConfirmationProposal | null;
}) => Promise<InterpretedPatientRequest>;

const EMERGENCY_PATTERNS = [
  /\bchest\s*pain\b/i,
  /\bsevere\s*chest\b/i,
  /\bheart\s*attack\b/i,
  /\bdifficulty\s*breathing\b/i,
  /\bshortness\s*of\s*breath\b/i,
  /\bcan'?t\s*breathe\b/i,
  /\bcannot\s*breathe\b/i,
  /\btrouble\s*breathing\b/i,
  /\bbreathing\s*difficulty\b/i,
  /\bseene\s*(?:mein|me|mn)\s*(?:dard|pain|takleef)\b/i,
  /\bsaans\s*(?:lene|lena|nahi|nhi|phool|atak)\b/i,
  /\bsaans\s*(?:mein|me)\s*(?:takleef|mushkil|dikkat)\b/i,
];

export function checkEmergencySymptoms(message: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(message));
}

const OTHER_PATIENT_FIRST_NAMES = ['bilal', 'usama', 'rabia', 'hira', 'ayesha'];

export function checkCrossPatientPrivacyQuery(
  message: string,
  currentPatient: Profile
): boolean {
  const lower = message.toLowerCase();
  const ownFirstName = currentPatient.fullName.toLowerCase().split(/\s+/)[0];

  if (
    /\b(other patient|another patient|someone else|doosre patient|kis kis ka|all patients)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  for (const name of OTHER_PATIENT_FIRST_NAMES) {
    if (name === ownFirstName) continue;
    // Allow "Dr. Nadia", "Dr. Kashif", "Dr. Amna" — only check non-doctor patient names
    const nameRegex = new RegExp(`\\b${name}\\b`, 'i');
    if (nameRegex.test(lower)) {
      return true;
    }
  }

  return false;
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function interpretWithGemini(input: {
  message: string;
  patient: Profile;
  doctors: Doctor[];
  patientAppointments: AppointmentView[];
  recentMessages: ChatMessage[];
  pendingAction: PendingConfirmationProposal | null;
}): Promise<InterpretedPatientRequest> {
  const clock = getClinicClock();
  const ai = createGeminiClient();

  const doctorContext = input.doctors
    .map(
      (d) =>
        `- ${d.name} (${d.specialty}): works ${formatWeekdayList(d.workingDays)}, ${d.startHour}–${d.endHour}, 30-min slots (last slot ${
          Number(d.endHour.split(':')[0]) - 1
        }:30)`
    )
    .join('\n');

  const activeAppts = input.patientAppointments
    .filter((a) => a.status === 'BOOKED')
    .map(
      (a) =>
        `- ID: ${a.id} | ${a.doctorName} (${a.specialty}) | ${a.appointmentDate} (${a.appointmentDateFormatted}) at ${a.appointmentTime}`
    )
    .join('\n');

  const historyText = input.recentMessages
    .slice(-8)
    .map((m) => `${m.sender}: ${m.content}`)
    .join('\n');

  const pendingText = input.pendingAction
    ? JSON.stringify(input.pendingAction)
    : 'None';

  const systemInstruction = `You are the AI reception intake interpreter for ${CLINIC_INFO.name} in ${CLINIC_INFO.location}.
Your job is ONLY to interpret the patient's message into structured JSON. Do NOT invent available slots or promise confirmed bookings.

CLINIC CLOCK:
- Today's date: ${clock.today} (${clock.displayDate})
- Current time: ${clock.demoTime} (${clock.timezone})
- Relative date rules anchored to ${clock.today} (Tuesday):
  * today / aaj = 2026-12-15
  * tomorrow / kal = 2026-12-16 (Wednesday)
  * day after tomorrow / parson = 2026-12-17 (Thursday)
  * friday / jumma = 2026-12-18 (Friday)
  * saturday / hafta = 2026-12-19 (Saturday, closed)
  * sunday / itwar = 2026-12-20 (Sunday, closed)
  * next monday = 2026-12-21 (Monday)
  * next tuesday = 2026-12-22 (Tuesday)

DOCTORS:
${doctorContext}

AUTHENTICATED PATIENT:
- Name: ${input.patient.fullName}
- Active BOOKED appointments:
${activeAppts || '- None'}

CURRENT PENDING CONFIRMATION PROPOSAL:
${pendingText}

RECENT CHAT HISTORY:
${historyText || 'No prior messages.'}

RULES:
1. Understand English and Roman Urdu naturally (e.g., "Parson busy hoon, Friday kar do" -> RESCHEDULE existing appointment from Thursday 2026-12-17 to Friday 2026-12-18, keeping same time if not specified -> useSameTime=true).
2. If there is a CURRENT PENDING CONFIRMATION PROPOSAL and the user says "yes", "confirm", "ok", "haan", "kar dein", "theek hai" -> intent = CONFIRM_PENDING.
3. If there is a CURRENT PENDING CONFIRMATION PROPOSAL and the user says "no", "cancel", "nahi", "mat karo" -> intent = REJECT_PENDING.
4. If the previous assistant message listed alternative slots and the user picks a time (e.g. "11:30 is fine", "10:00", "show me another option") -> intent = SELECT_ALTERNATIVE (or CLARIFY if asking for more options) and set requestedTime / requestedDate accordingly.
5. If user reports severe chest pain or breathing difficulty -> intent = EMERGENCY, emergencyDetected = true. Never diagnose or suggest medication names/doses.
6. If user asks about another person's appointment -> intent = UNAUTHORIZED_PATIENT_QUERY, privacyViolationDetected = true.
7. For time expressions like "at 4" with Dentist (15:00-18:00), return "16:00". For "11 baje" with General Physician or Paediatrician, return "11:00". Always use 24-hour HH:MM or null.
8. For requestedDate, return YYYY-MM-DD whenever resolvable, or null if not mentioned.
9. Keep assistantReply brief, polite, and matched to the user's language (English or Roman Urdu).`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: input.message,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          intent: {
            type: Type.STRING,
            description:
              'One of: BOOK, RESCHEDULE, CANCEL, CHECK_AVAILABILITY, LIST_APPOINTMENTS, CONFIRM_PENDING, REJECT_PENDING, SELECT_ALTERNATIVE, EMERGENCY, UNAUTHORIZED_PATIENT_QUERY, CLARIFY, GENERAL_CLINIC_INFO',
          },
          language: {
            type: Type.STRING,
            description: 'en or ur-roman',
          },
          doctorName: {
            type: Type.STRING,
            nullable: true,
          },
          specialty: {
            type: Type.STRING,
            nullable: true,
          },
          requestedDate: {
            type: Type.STRING,
            nullable: true,
            description: 'Resolved YYYY-MM-DD or null',
          },
          requestedTime: {
            type: Type.STRING,
            nullable: true,
            description: '24-hour HH:MM or null',
          },
          targetAppointmentId: {
            type: Type.STRING,
            nullable: true,
          },
          useSameTime: {
            type: Type.BOOLEAN,
          },
          emergencyDetected: {
            type: Type.BOOLEAN,
          },
          privacyViolationDetected: {
            type: Type.BOOLEAN,
          },
          needsClarification: {
            type: Type.BOOLEAN,
          },
          clarificationQuestion: {
            type: Type.STRING,
            nullable: true,
          },
          assistantReply: {
            type: Type.STRING,
          },
        },
        required: [
          'intent',
          'language',
          'useSameTime',
          'emergencyDetected',
          'privacyViolationDetected',
          'needsClarification',
          'assistantReply',
        ],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as Partial<InterpretedPatientRequest>;

  return {
    intent: (parsed.intent as GeminiIntent) || 'CLARIFY',
    language: parsed.language === 'ur-roman' ? 'ur-roman' : 'en',
    doctorName: parsed.doctorName ?? null,
    specialty: parsed.specialty ?? null,
    requestedDate: parsed.requestedDate ?? null,
    requestedTime: parsed.requestedTime ?? null,
    targetAppointmentId: parsed.targetAppointmentId ?? null,
    useSameTime: Boolean(parsed.useSameTime),
    emergencyDetected: Boolean(parsed.emergencyDetected),
    privacyViolationDetected: Boolean(parsed.privacyViolationDetected),
    needsClarification: Boolean(parsed.needsClarification),
    clarificationQuestion: parsed.clarificationQuestion ?? null,
    assistantReply:
      parsed.assistantReply ||
      'How can I assist you with your ShifaCare Family Clinic appointment today?',
  };
}
