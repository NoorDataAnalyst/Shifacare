-- ShifaCare Family Clinic - Row Level Security & Transactional RPC Functions

-- Enable Row Level Security on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_change_logs ENABLE ROW LEVEL SECURITY;

-- Helper function to check current user's role safely
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

-- PROFILES policies
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.current_user_role() = 'RECEPTION');

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- DOCTORS policies (directory readable by all authenticated users)
DROP POLICY IF EXISTS "Authenticated users can view doctors" ON public.doctors;
CREATE POLICY "Authenticated users can view doctors"
  ON public.doctors FOR SELECT
  TO authenticated
  USING (TRUE);

-- APPOINTMENTS policies
DROP POLICY IF EXISTS "Patients view own appointments; Reception views all; Doctors view theirs" ON public.appointments;
CREATE POLICY "Patients view own appointments; Reception views all; Doctors view theirs"
  ON public.appointments FOR SELECT
  USING (
    patient_id = auth.uid()
    OR public.current_user_role() = 'RECEPTION'
    OR EXISTS (
      SELECT 1 FROM public.doctors d
      WHERE d.id = appointments.doctor_id AND d.profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Patients can insert own appointments via RPC or direct" ON public.appointments;
CREATE POLICY "Patients can insert own appointments via RPC or direct"
  ON public.appointments FOR INSERT
  WITH CHECK (
    patient_id = auth.uid() OR public.current_user_role() = 'RECEPTION'
  );

DROP POLICY IF EXISTS "Patients can update own appointments; Reception can update all" ON public.appointments;
CREATE POLICY "Patients can update own appointments; Reception can update all"
  ON public.appointments FOR UPDATE
  USING (
    patient_id = auth.uid() OR public.current_user_role() = 'RECEPTION'
  )
  WITH CHECK (
    patient_id = auth.uid() OR public.current_user_role() = 'RECEPTION'
  );

-- CHAT SESSIONS policies
DROP POLICY IF EXISTS "Patients manage own chat sessions" ON public.chat_sessions;
CREATE POLICY "Patients manage own chat sessions"
  ON public.chat_sessions FOR ALL
  USING (patient_id = auth.uid())
  WITH CHECK (patient_id = auth.uid());

-- CHAT MESSAGES policies
DROP POLICY IF EXISTS "Patients manage own chat messages" ON public.chat_messages;
CREATE POLICY "Patients manage own chat messages"
  ON public.chat_messages FOR ALL
  USING (patient_id = auth.uid())
  WITH CHECK (patient_id = auth.uid());

-- CHANGE LOGS policies
DROP POLICY IF EXISTS "Patients view own logs; Reception views all" ON public.appointment_change_logs;
CREATE POLICY "Patients view own logs; Reception views all"
  ON public.appointment_change_logs FOR SELECT
  USING (
    patient_id = auth.uid() OR public.current_user_role() = 'RECEPTION'
  );

-- ============================================================
-- TRANSACTIONAL RPC FUNCTIONS
-- ============================================================

-- 1. Transactional Book Appointment
CREATE OR REPLACE FUNCTION public.book_appointment_tx(
  p_patient_id UUID,
  p_doctor_id UUID,
  p_appointment_date DATE,
  p_appointment_time TEXT,
  p_notes TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL
)
RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.doctors%ROWTYPE;
  v_iso_dow INTEGER;
  v_appt public.appointments%ROWTYPE;
  v_actor UUID := COALESCE(p_performed_by, p_patient_id);
BEGIN
  SELECT * INTO v_doc FROM public.doctors WHERE id = p_doctor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DOCTOR_NOT_FOUND';
  END IF;

  v_iso_dow := EXTRACT(ISODOW FROM p_appointment_date)::INTEGER;
  IF v_iso_dow IN (6, 7) THEN
    RAISE EXCEPTION 'CLINIC_CLOSED_WEEKEND';
  END IF;

  IF NOT (v_iso_dow = ANY(v_doc.working_days)) THEN
    RAISE EXCEPTION 'DOCTOR_NOT_WORKING_THAT_DAY';
  END IF;

  -- Lock conflict check inside transaction + partial unique index enforces safety
  IF EXISTS (
    SELECT 1 FROM public.appointments
    WHERE doctor_id = p_doctor_id
      AND appointment_date = p_appointment_date
      AND appointment_time = p_appointment_time
      AND status = 'BOOKED'
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'SLOT_ALREADY_BOOKED';
  END IF;

  INSERT INTO public.appointments (patient_id, doctor_id, appointment_date, appointment_time, status, notes)
  VALUES (p_patient_id, p_doctor_id, p_appointment_date, p_appointment_time, 'BOOKED', p_notes)
  RETURNING * INTO v_appt;

  INSERT INTO public.appointment_change_logs (appointment_id, patient_id, performed_by, action, previous_data, new_data, summary)
  VALUES (
    v_appt.id,
    p_patient_id,
    v_actor,
    'BOOKED',
    NULL,
    jsonb_build_object(
      'doctor_id', p_doctor_id,
      'doctor_name', v_doc.name,
      'appointment_date', p_appointment_date,
      'appointment_time', p_appointment_time,
      'status', 'BOOKED'
    ),
    format('Booked %s on %s at %s', v_doc.name, p_appointment_date, p_appointment_time)
  );

  RETURN v_appt;
END;
$$;

-- 2. Transactional Reschedule Appointment
CREATE OR REPLACE FUNCTION public.reschedule_appointment_tx(
  p_appointment_id UUID,
  p_actor_id UUID,
  p_new_doctor_id UUID,
  p_new_date DATE,
  p_new_time TEXT
)
RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.appointments%ROWTYPE;
  v_old_doc public.doctors%ROWTYPE;
  v_new_doc public.doctors%ROWTYPE;
  v_actor_role TEXT;
  v_iso_dow INTEGER;
  v_updated public.appointments%ROWTYPE;
BEGIN
  SELECT role INTO v_actor_role FROM public.profiles WHERE id = p_actor_id;
  SELECT * INTO v_existing FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND';
  END IF;

  IF v_existing.patient_id <> p_actor_id AND v_actor_role <> 'RECEPTION' THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_existing.status <> 'BOOKED' THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_old_doc FROM public.doctors WHERE id = v_existing.doctor_id;
  SELECT * INTO v_new_doc FROM public.doctors WHERE id = p_new_doctor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DOCTOR_NOT_FOUND';
  END IF;

  v_iso_dow := EXTRACT(ISODOW FROM p_new_date)::INTEGER;
  IF v_iso_dow IN (6, 7) THEN
    RAISE EXCEPTION 'CLINIC_CLOSED_WEEKEND';
  END IF;
  IF NOT (v_iso_dow = ANY(v_new_doc.working_days)) THEN
    RAISE EXCEPTION 'DOCTOR_NOT_WORKING_THAT_DAY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.appointments
    WHERE doctor_id = p_new_doctor_id
      AND appointment_date = p_new_date
      AND appointment_time = p_new_time
      AND status = 'BOOKED'
      AND id <> p_appointment_id
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'SLOT_ALREADY_BOOKED';
  END IF;

  UPDATE public.appointments
  SET doctor_id = p_new_doctor_id,
      appointment_date = p_new_date,
      appointment_time = p_new_time,
      updated_at = NOW()
  WHERE id = p_appointment_id
  RETURNING * INTO v_updated;

  INSERT INTO public.appointment_change_logs (appointment_id, patient_id, performed_by, action, previous_data, new_data, summary)
  VALUES (
    v_updated.id,
    v_existing.patient_id,
    p_actor_id,
    'RESCHEDULED',
    jsonb_build_object(
      'doctor_id', v_existing.doctor_id,
      'doctor_name', v_old_doc.name,
      'appointment_date', v_existing.appointment_date,
      'appointment_time', v_existing.appointment_time
    ),
    jsonb_build_object(
      'doctor_id', p_new_doctor_id,
      'doctor_name', v_new_doc.name,
      'appointment_date', p_new_date,
      'appointment_time', p_new_time
    ),
    format('Rescheduled from %s %s to %s %s (%s)', v_existing.appointment_date, v_existing.appointment_time, p_new_date, p_new_time, v_new_doc.name)
  );

  RETURN v_updated;
END;
$$;

-- 3. Transactional Cancel Appointment
CREATE OR REPLACE FUNCTION public.cancel_appointment_tx(
  p_appointment_id UUID,
  p_actor_id UUID,
  p_reason TEXT DEFAULT 'Cancelled by patient'
)
RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.appointments%ROWTYPE;
  v_doc public.doctors%ROWTYPE;
  v_actor_role TEXT;
  v_updated public.appointments%ROWTYPE;
BEGIN
  SELECT role INTO v_actor_role FROM public.profiles WHERE id = p_actor_id;
  SELECT * INTO v_existing FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND';
  END IF;

  IF v_existing.patient_id <> p_actor_id AND v_actor_role <> 'RECEPTION' THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_existing.status <> 'BOOKED' THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_doc FROM public.doctors WHERE id = v_existing.doctor_id;

  UPDATE public.appointments
  SET status = 'CANCELLED',
      updated_at = NOW()
  WHERE id = p_appointment_id
  RETURNING * INTO v_updated;

  INSERT INTO public.appointment_change_logs (appointment_id, patient_id, performed_by, action, previous_data, new_data, summary)
  VALUES (
    v_updated.id,
    v_existing.patient_id,
    p_actor_id,
    'CANCELLED',
    jsonb_build_object(
      'doctor_name', v_doc.name,
      'appointment_date', v_existing.appointment_date,
      'appointment_time', v_existing.appointment_time,
      'status', 'BOOKED'
    ),
    jsonb_build_object('status', 'CANCELLED', 'reason', p_reason),
    format('Cancelled %s on %s at %s', v_doc.name, v_existing.appointment_date, v_existing.appointment_time)
  );

  RETURN v_updated;
END;
$$;

-- 4. Transactional Reset Demo Data (Reception only)
CREATE OR REPLACE FUNCTION public.reset_demo_data_tx(p_actor_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role TEXT;
  v_bilal UUID;
  v_usama UUID;
  v_rabia UUID;
  v_nadia UUID;
  v_kashif UUID;
  v_amna UUID;
BEGIN
  SELECT role INTO v_actor_role FROM public.profiles WHERE id = p_actor_id;
  IF v_actor_role <> 'RECEPTION' THEN
    RAISE EXCEPTION 'FORBIDDEN_RECEPTION_ONLY';
  END IF;

  DELETE FROM public.chat_messages;
  DELETE FROM public.chat_sessions;
  DELETE FROM public.appointment_change_logs;
  DELETE FROM public.appointments;

  SELECT id INTO v_bilal FROM public.profiles WHERE email = 'bilal@shifacare.example';
  SELECT id INTO v_usama FROM public.profiles WHERE email = 'usama@shifacare.example';
  SELECT id INTO v_rabia FROM public.profiles WHERE email = 'rabia@shifacare.example';

  SELECT id INTO v_nadia FROM public.doctors WHERE email = 'nadia@shifacare.example';
  SELECT id INTO v_kashif FROM public.doctors WHERE email = 'kashif@shifacare.example';
  SELECT id INTO v_amna FROM public.doctors WHERE email = 'amna@shifacare.example';

  INSERT INTO public.appointments (patient_id, doctor_id, appointment_date, appointment_time, status, notes, booked_at)
  VALUES
    (v_bilal, v_nadia, DATE '2026-12-17', '11:00', 'BOOKED', 'General health consultation', '2026-12-14T10:00:00+05:00'),
    (v_usama, v_kashif, DATE '2026-12-16', '16:00', 'BOOKED', 'Dental examination', '2026-12-14T11:30:00+05:00'),
    (v_rabia, v_amna, DATE '2026-12-17', '11:00', 'BOOKED', 'Paediatric checkup for child', '2026-12-14T14:15:00+05:00');

  INSERT INTO public.appointment_change_logs (appointment_id, patient_id, performed_by, action, new_data, summary)
  VALUES (
    NULL,
    p_actor_id,
    p_actor_id,
    'DEMO_RESET',
    jsonb_build_object('restored_appointments', 3),
    'Reception reset demo data to the 3 initial seed appointments'
  );
END;
$$;
