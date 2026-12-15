# ShifaCare – AI Clinic Booking Assistant

An AI-powered clinic appointment booking, rescheduling, and administration platform built for **ShifaCare Family Clinic, Islamabad**. Patients interact in natural **English** or **Roman Urdu** via a Gemini-powered conversational assistant that verifies real database slot availability, prevents double bookings, enforces patient privacy, and displays an explicit confirmation card before saving any change.

---

## Problem Statement

Urban family clinics in Pakistan frequently rely on manual phone calls and paper registers for scheduling, leading to double bookings, missed schedule constraints (doctor-specific days and lunch/closing buffers), language barriers between English and Roman Urdu speakers, and heavy administrative overhead for reception staff.

## Proposed Solution

**ShifaCare** pairs a Gemini structured-intent interpreter with deterministic server-side schedule validation and transactional database locking:

1. Patients communicate naturally in English or Roman Urdu (e.g., *"Book me an appointment with the dentist on Wednesday at 4"* or *"Parson busy hoon, Friday kar do"*).
2. The backend interprets intent via Gemini (`gemini-4-hydrogen`) and validates doctor schedules, clinic operating days, and live database availability.
3. No booking, reschedule, or cancellation is ever persisted without explicit patient confirmation via an interactive confirmation card.
4. Reception staff monitor all clinic activity, inspect full audit trails, filter appointments, and reset demo data with one click.

---

## Key Features

- **Bilingual Conversational AI (English & Roman Urdu)**: Understands relative dates (`today`, `kal`, `parson`, `Friday`, `next Monday`), times (`4`, `11 baje`, `16:00`), and follow-ups (`Yes`, `11:30 is fine`).
- **Mandatory Confirmation Workflow**: Every booking, reschedule, or cancellation presents a verified confirmation card showing current vs. proposed details before executing any database transaction.
- **Database-Level Double-Booking Protection**: Partial unique index (`WHERE status = 'BOOKED'`) combined with transactional conflict checks guarantees two patients cannot book the same doctor slot concurrently.
- **Emergency Safety Guard**: Detects urgent chest pain or breathing difficulty and immediately directs the patient to call `1122` or visit the nearest emergency department without diagnosing or prescribing.
- **Strict Role-Based Access & Patient Privacy**: Server-verified sessions (`HttpOnly` cookie + `Bearer` token), Supabase Row Level Security (RLS), and cross-patient query refusal.
- **Patient, Reception & Doctor Dashboards**: Dedicated interfaces for patients (AI Assistant, My Appointments, History, Profile), receptionists (KPI overview, multi-filter table, change logs, Reset Demo Data), and doctors (personal schedule).

---

## Clinic Schedule & Demo Clock

- **Clinic**: ShifaCare Family Clinic, Sector F-7 Markaz, Islamabad, Pakistan
- **Configured Clinic Date**: `Tuesday, 15 December 2026` (`CLINIC_TODAY=2026-12-15`)
- **Configured Time**: `09:00 Asia/Karachi` (`CLINIC_TIMEZONE=Asia/Karachi`)
- **Appointment Duration**: `30 minutes` (last booking starts 30 minutes before closing)
- **Closed Days**: Saturday & Sunday

| Doctor | Specialty | Working Days | Hours | Last Slot |
| --- | --- | --- | --- | --- |
| Dr. Nadia Rehman | General Physician | Monday – Friday | 10:00 – 13:00 | 12:30 |
| Dr. Kashif Mir | Dentist | Monday, Wednesday, Friday | 15:00 – 18:00 | 17:30 |
| Dr. Amna Farooq | Paediatrician | Tuesday, Thursday | 11:00 – 14:00 | 13:30 |

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite
- **Backend**: Node.js 22, Express, Zod validation
- **AI**: Google Gemini API (`@google/genai`, `gemini-4-hydrogen` with structured JSON `responseSchema`)
- **Database & Auth**:
  - **Production / Connected**: Supabase PostgreSQL + Supabase Auth + Row Level Security + PL/pgSQL Transactional RPCs (`supabase/migrations/`)
  - **Local Preview Fallback**: Relational SQLite (`node:sqlite`) with identical schema, foreign keys, partial unique index, and `scrypt` password hashing when Supabase credentials are not yet configured
- **Testing**: Vitest end-to-end integration test suite
- **Deployment**: Vercel (`vercel.json` + `api/index.ts`) and GitHub-ready

---

## Database Schema

Migrations live in `supabase/migrations/`:

- `001_initial_schema.sql`:
  - `profiles` (linked to `auth.users`, stores role `PATIENT | RECEPTION | DOCTOR`)
  - `doctors` (schedules, working days array, hours, slot duration)
  - `appointments` (with partial unique index `idx_appointments_unique_active_slot` on `(doctor_id, appointment_date, appointment_time) WHERE status = 'BOOKED'`)
  - `chat_sessions` (stores active `pending_action` JSONB proposal)
  - `chat_messages` (persistent English / Roman Urdu conversation history + metadata)
  - `appointment_change_logs` (immutable audit trail for `BOOKED`, `RESCHEDULED`, `CANCELLED`, `DEMO_RESET`)
- `002_rls_and_functions.sql`:
  - Row Level Security policies for all tables
  - `book_appointment_tx`, `reschedule_appointment_tx`, `cancel_appointment_tx`, and `reset_demo_data_tx` transactional RPCs

---

## Demo Account Credentials

**Password for all accounts:** `Demo123!`

| Role | Name | Email | Initial Appointments |
| --- | --- | --- | --- |
| Reception | Ayesha Khan | `reception@shifacare.example` | Admin access (all patients) |
| Patient | Bilal Hassan | `bilal@shifacare.example` | Dr. Nadia Rehman · Thu, 17 Dec 2026 · 11:00 |
| Patient | Usama Tariq | `usama@shifacare.example` | Dr. Kashif Mir · Wed, 16 Dec 2026 · 16:00 |
| Patient | Rabia Anwar | `rabia@shifacare.example` | Dr. Amna Farooq · Thu, 17 Dec 2026 · 11:00 (for child) |
| Patient | Hira Siddiqui | `hira@shifacare.example` | None (0 initial bookings) |
| Doctor | Dr. Nadia Rehman | `nadia@shifacare.example` | Views Dr. Nadia schedule |
| Doctor | Dr. Kashif Mir | `kashif@shifacare.example` | Views Dr. Kashif schedule |
| Doctor | Dr. Amna Farooq | `amna@shifacare.example` | Views Dr. Amna schedule |

---

## Installation & Local Development

```bash
# 1. Install dependencies
npm install

# 2. Copy environment variables
cp .env.example .env.local

# 3. Add your GEMINI_API_KEY (and optional Supabase credentials) to .env.local
# 4. Run full-stack development server on port 3000
npm run dev
```

---

## Environment Variables

See `.env.example`:

```env
GEMINI_API_KEY=
APP_URL=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_URL=
SUPABASE_SECRET_KEY=
CLINIC_TODAY=2026-12-15
CLINIC_TIMEZONE=Asia/Karachi
CLINIC_DEMO_TIME=09:00
```

> **Note:** `GEMINI_API_KEY` and `SUPABASE_SECRET_KEY` are strictly server-side environment variables and are never exposed to client browser bundles.

---

## Supabase Setup & Migration Instructions

1. Create a free project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** in your Supabase Dashboard and execute:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_and_functions.sql`
3. Copy your Project URL, Publishable (anon) Key, and Secret (service_role) Key into `.env.local` (or Vercel / AI Studio Secrets):
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY`
   - `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY`
4. Run the secure server-side seed script to create all 8 demo Auth accounts, doctors, and the exact 3 initial appointments:

```bash
npm run seed:supabase
```

When `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are configured, the backend automatically switches from the local SQLite relational engine to Supabase PostgreSQL + Supabase Auth + RLS.

---

## Running Tests & Verification

```bash
# Typecheck
npm run lint

# Run automated end-to-end suite (Tests 1–9 + date resolver + double-booking & RBAC)
npm test

# Production build
npm run build
```

---

## GitHub & Vercel Deployment

### GitHub
```bash
git init
git add .
git commit -m "Initial commit: ShifaCare AI Clinic Booking Assistant"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

### Vercel
1. Import the GitHub repository in Vercel.
2. Vercel automatically detects `vercel.json` (`npm run build`, output `dist`, API rewrite to `api/index.ts`).
3. Add environment variables in Vercel Project Settings (`GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `CLINIC_TODAY=2026-12-15`, `CLINIC_TIMEZONE=Asia/Karachi`).
4. Deploy!

---

## Known Limitations

- In environments where `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are not yet set, the app uses a local relational SQLite database (`.data/shifacare.db`) so all clinic features remain testable immediately; connect Supabase for cloud persistence across serverless Vercel instances.
- When `GEMINI_API_KEY` is absent in the server environment, the AI assistant returns a clear configuration error instead of fabricating responses.
