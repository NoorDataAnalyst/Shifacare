import React, { useEffect, useState } from 'react';
import { Calendar, Clock, LogOut } from 'lucide-react';
import type { Appointment, ClinicInfoResponse, UserProfile } from '../types.ts';
import { api } from '../lib/api.ts';
import { ClinicLogo } from './ClinicLogo.tsx';

interface DoctorWorkspaceProps {
  user: UserProfile;
  clinicInfo: ClinicInfoResponse;
  onLogout: () => void;
  onNotification: (type: 'success' | 'error', text: string) => void;
}

export function DoctorWorkspace({
  user,
  clinicInfo,
  onLogout,
  onNotification,
}: DoctorWorkspaceProps) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);

  const doctorProfile = clinicInfo.doctors.find(
    (d) => d.email.toLowerCase() === user.email.toLowerCase()
  );

  useEffect(() => {
    api
      .getAppointments()
      .then((res) => setAppointments(res.appointments))
      .catch((err) =>
        onNotification('error', err instanceof Error ? err.message : 'Failed to load schedule')
      )
      .finally(() => setLoading(false));
  }, [onNotification]);

  const activeBookings = appointments.filter((a) => a.status === 'BOOKED');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <ClinicLogo />
            <span className="hidden sm:inline text-xs text-slate-600 font-mono tabular-nums">
              {clinicInfo.clock.displayDateTime}
            </span>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {doctorProfile && (
              <img
                src={doctorProfile.avatarUrl}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-xl object-cover shrink-0"
              />
            )}
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                {user.fullName}
              </h1>
              <p className="text-sm text-teal-700">
                {doctorProfile?.specialty || 'Specialist'} · Clinic Schedule
              </p>
            </div>
          </div>

          {doctorProfile && (
            <div className="text-xs text-slate-600 font-mono tabular-nums flex items-center gap-2">
              <Clock className="w-4 h-4 text-teal-600" />
              <span>
                {doctorProfile.startHour}–{doctorProfile.endHour} · 30 min slots
              </span>
            </div>
          )}
        </div>

        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-teal-600" />
              <span>My Patient Appointments ({activeBookings.length})</span>
            </h2>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Loading your schedule...
            </div>
          ) : activeBookings.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              You have no active appointments scheduled.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {activeBookings.map((appt) => (
                <div
                  key={appt.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {appt.patientName}
                    </p>
                    <p className="text-slate-500">
                      {appt.notes || 'Standard clinic consultation'}
                    </p>
                  </div>
                  <div className="font-mono tabular-nums text-slate-800">
                    {appt.appointmentDateFormatted} ·{' '}
                    <span className="font-semibold text-teal-700">
                      {appt.appointmentTime}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
