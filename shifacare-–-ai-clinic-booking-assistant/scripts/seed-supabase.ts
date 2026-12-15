import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { DEMO_ACCOUNTS, DEMO_DOCTORS, INITIAL_SEED_APPOINTMENTS } from '../server/config/clinic.ts';

const DEMO_PASSWORD = 'Demo123!';

async function seedSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !serviceKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY in environment.');
    process.exit(1);
  }

  const supabase = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  console.log('Seeding ShifaCare Family Clinic demo accounts into Supabase...');

  const { data: existingUsersData, error: listErr } = await supabase.auth.admin.listUsers({
    perPage: 200,
  });
  if (listErr) throw listErr;

  const emailToUserId = new Map<string, string>();
  for (const u of existingUsersData.users) {
    if (u.email) emailToUserId.set(u.email.toLowerCase(), u.id);
  }

  for (const account of DEMO_ACCOUNTS) {
    const email = account.email.toLowerCase();
    let userId = emailToUserId.get(email);

    if (!userId) {
      const { data: created, error: createErr } = await supabase.auth.admin.createUser({
        email,
        password: DEMO_PASSWORD,
        email_confirm: true,
        user_metadata: {
          full_name: account.fullName,
          role: account.role,
        },
      });
      if (createErr || !created.user) {
        throw new Error(`Failed creating auth user ${email}: ${createErr?.message}`);
      }
      userId = created.user.id;
      emailToUserId.set(email, userId);
      console.log(`  Created auth user: ${email} (${account.role})`);
    } else {
      await supabase.auth.admin.updateUserById(userId, {
        password: DEMO_PASSWORD,
        email_confirm: true,
        user_metadata: {
          full_name: account.fullName,
          role: account.role,
        },
      });
      console.log(`  Updated auth user: ${email} (${account.role})`);
    }

    const { error: profileErr } = await supabase.from('profiles').upsert(
      {
        id: userId,
        email,
        full_name: account.fullName,
        role: account.role,
        phone: account.phone,
      },
      { onConflict: 'email' }
    );
    if (profileErr) throw profileErr;
  }

  console.log('Seeding doctors...');
  const emailToDoctorId = new Map<string, string>();
  for (const doc of DEMO_DOCTORS) {
    const profileId = emailToUserId.get(doc.email.toLowerCase()) || null;
    const { data: upsertedDoc, error: docErr } = await supabase
      .from('doctors')
      .upsert(
        {
          id: doc.id,
          profile_id: profileId,
          slug: doc.slug,
          name: doc.name,
          email: doc.email.toLowerCase(),
          specialty: doc.specialty,
          working_days: doc.workingDays,
          start_hour: doc.startHour,
          end_hour: doc.endHour,
          slot_minutes: doc.slotMinutes,
          bio: doc.bio,
          avatar_url: doc.avatarUrl,
        },
        { onConflict: 'email' }
      )
      .select('id, email')
      .single();
    if (docErr || !upsertedDoc) throw docErr;
    emailToDoctorId.set(upsertedDoc.email.toLowerCase(), upsertedDoc.id);
  }

  console.log('Resetting appointments and seeding exact 3 initial appointments...');
  await supabase.from('chat_messages').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('chat_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('appointment_change_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('appointments').delete().neq('id', '00000000-0000-0000-0000-000000000000');

  for (const seed of INITIAL_SEED_APPOINTMENTS) {
    const patientId = emailToUserId.get(seed.patientEmail.toLowerCase());
    const doctorId = emailToDoctorId.get(seed.doctorEmail.toLowerCase());
    if (!patientId || !doctorId) {
      throw new Error(`Missing patient or doctor ID for seed appointment ${seed.id}`);
    }
    const { error: apptErr } = await supabase.from('appointments').insert({
      id: seed.id,
      patient_id: patientId,
      doctor_id: doctorId,
      appointment_date: seed.appointmentDate,
      appointment_time: seed.appointmentTime,
      status: seed.status,
      notes: seed.notes,
      booked_at: seed.bookedAt,
    });
    if (apptErr) throw apptErr;
  }

  console.log('Supabase seed complete: 8 demo accounts, 3 doctors, and 3 exact initial BOOKED appointments.');
}

seedSupabase().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
