import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Eye,
  History,
  LogOut,
  RotateCcw,
  Search,
  Table2,
  X,
} from 'lucide-react';
import type {
  Appointment,
  ChangeLog,
  ClinicInfoResponse,
  Doctor,
  ReceptionOverviewStats,
  UserProfile,
} from '../types.ts';
import { api } from '../lib/api.ts';
import { ClinicLogo } from './ClinicLogo.tsx';
import { BookingModal } from './BookingModal.tsx';

interface ReceptionWorkspaceProps {
  user: UserProfile;
  clinicInfo: ClinicInfoResponse;
  onLogout: () => void;
  onNotification: (type: 'success' | 'error', text: string) => void;
}

export function ReceptionWorkspace({
  user,
  clinicInfo,
  onLogout,
  onNotification,
}: ReceptionWorkspaceProps) {
  const [stats, setStats] = useState<ReceptionOverviewStats | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<UserProfile[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>(clinicInfo.doctors);
  const [changeLogs, setChangeLogs] = useState<ChangeLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeView, setActiveView] = useState<'appointments' | 'history'>('appointments');
  const [search, setSearch] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('ALL');
  const [patientFilter, setPatientFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');

  const [detailAppointment, setDetailAppointment] = useState<Appointment | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getReceptionOverview();
      setStats(data.stats);
      setAppointments(data.appointments);
      setPatients(data.patients);
      setDoctors(data.doctors);
      setChangeLogs(data.changeLogs);
    } catch (err) {
      onNotification('error', err instanceof Error ? err.message : 'Failed to load reception data');
    } finally {
      setLoading(false);
    }
  }, [onNotification]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const filteredAppointments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return appointments.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (doctorFilter !== 'ALL' && a.doctorId !== doctorFilter) return false;
      if (patientFilter !== 'ALL' && a.patientId !== patientFilter) return false;
      if (dateFilter && a.appointmentDate !== dateFilter) return false;
      if (
        q &&
        !a.patientName.toLowerCase().includes(q) &&
        !a.doctorName.toLowerCase().includes(q) &&
        !a.specialty.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [appointments, search, doctorFilter, patientFilter, statusFilter, dateFilter]);

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      const res = await api.resetDemoData();
      onNotification('success', res.message);
      setResetDialogOpen(false);
      await loadOverview();
    } catch (err) {
      onNotification('error', err instanceof Error ? err.message : 'Demo reset failed');
    } finally {
      setResetting(false);
    }
  };

  const handleCancelFromReception = async (appt: Appointment) => {
    try {
      await api.cancelAppointment(appt.id, 'Cancelled by reception staff');
      onNotification('success', `Cancelled ${appt.patientName}'s appointment.`);
      setDetailAppointment(null);
      await loadOverview();
    } catch (err) {
      onNotification('error', err instanceof Error ? err.message : 'Failed to cancel');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0">
            <ClinicLogo />
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 truncate">
              <span className="font-semibold text-slate-900">Reception Administration</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{clinicInfo.clock.displayDateTime}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setResetDialogOpen(true)}
              className="px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Demo Data</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
              Clinic Operations Overview
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Signed in as {user.fullName} · Live synchronized clinic appointments
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl self-start">
            <button
              type="button"
              onClick={() => setActiveView('appointments')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeView === 'appointments'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>All Appointments</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('history')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeView === 'history'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Change History ({changeLogs.length})</span>
            </button>
          </div>
        </div>

        {/* 5 Overview KPI Cards */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs text-slate-500">Total Appointments</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats?.totalAppointments ?? 0}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs text-slate-500">Today&apos;s Appointments</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats?.todayAppointments ?? 0}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs text-slate-500">Upcoming Appointments</p>
            <p className="mt-1 font-display text-2xl font-bold text-teal-700 tabular-nums">
              {stats?.upcomingAppointments ?? 0}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs text-slate-500">Cancelled Appointments</p>
            <p className="mt-1 font-display text-2xl font-bold text-red-700 tabular-nums">
              {stats?.cancelledAppointments ?? 0}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 col-span-2 sm:col-span-1">
            <p className="text-xs text-slate-500">Registered Patients</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats?.registeredPatients ?? 0}
            </p>
          </div>
        </section>

        {activeView === 'appointments' ? (
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {/* Filters */}
            <div className="p-4 sm:p-5 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search patient or doctor..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <select
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                aria-label="Filter by doctor"
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="ALL">All Doctors</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                value={patientFilter}
                onChange={(e) => setPatientFilter(e.target.value)}
                aria-label="Filter by patient"
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="ALL">All Patients</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="ALL">All Statuses</option>
                <option value="BOOKED">Booked</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Filter by date"
                  className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                {(dateFilter || search || doctorFilter !== 'ALL' || patientFilter !== 'ALL' || statusFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setDoctorFilter('ALL');
                      setPatientFilter('ALL');
                      setStatusFilter('ALL');
                      setDateFilter('');
                    }}
                    className="px-2.5 py-2 text-xs text-slate-600 hover:text-slate-900 underline shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Patient</th>
                    <th className="py-3 px-4">Doctor</th>
                    <th className="py-3 px-4">Specialty</th>
                    <th className="py-3 px-4">Appointment Date</th>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Booked On</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Loading appointments...
                      </td>
                    </tr>
                  ) : filteredAppointments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No appointments match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredAppointments.map((appt) => (
                      <tr key={appt.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {appt.patientName}
                        </td>
                        <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                          {appt.doctorName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {appt.specialty}
                        </td>
                        <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                          {appt.appointmentDateFormatted}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {appt.appointmentTime}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              appt.status === 'BOOKED'
                                ? 'text-emerald-700'
                                : appt.status === 'CANCELLED'
                                  ? 'text-red-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {appt.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {new Date(appt.bookedAt).toLocaleDateString('en-GB')}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailAppointment(appt)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Details</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Clinic Appointment Change History
              </h2>
            </div>
            {changeLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No appointment modifications logged yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-200">
                {changeLogs.map((log) => (
                  <li
                    key={log.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{log.action}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-teal-700 font-medium">{log.patientName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500">By {log.performedByName}</span>
                      </div>
                      <p className="text-slate-700">{log.summary}</p>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      {/* Appointment Detail Modal */}
      {detailAppointment && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Appointment Details
              </h3>
              <button
                type="button"
                onClick={() => setDetailAppointment(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Patient</span>
                <span className="font-semibold text-slate-900">
                  {detailAppointment.patientName} ({detailAppointment.patientEmail})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Doctor</span>
                <span className="font-semibold text-slate-900">
                  {detailAppointment.doctorName} · {detailAppointment.specialty}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Date &amp; Time</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {detailAppointment.appointmentDateFormatted} at {detailAppointment.appointmentTime}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Status</span>
                <span className="font-semibold text-slate-900">{detailAppointment.status}</span>
              </div>
              {detailAppointment.notes && (
                <div className="pt-2 border-t border-slate-100">
                  <span className="text-slate-500 block mb-0.5">Notes</span>
                  <p className="text-slate-800">{detailAppointment.notes}</p>
                </div>
              )}
            </div>

            {detailAppointment.status === 'BOOKED' && (
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    const target = detailAppointment;
                    setDetailAppointment(null);
                    setRescheduleTarget(target);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Reschedule
                </button>
                <button
                  type="button"
                  onClick={() => handleCancelFromReception(detailAppointment)}
                  className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Cancel Appointment
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reschedule Modal for Reception */}
      {rescheduleTarget && (
        <BookingModal
          mode="RESCHEDULE"
          doctors={doctors}
          clinicToday={clinicInfo.clock.today}
          existingAppointment={rescheduleTarget}
          onClose={() => setRescheduleTarget(null)}
          onSuccess={(msg) => {
            onNotification('success', msg);
            loadOverview();
          }}
        />
      )}

      {/* Reset Demo Data Confirmation Dialog */}
      {resetDialogOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Reset Demo Data?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              This will remove all test bookings, chat sessions, chat messages, and change history, and restore the exact 3 initial booked appointments for Bilal Hassan, Usama Tariq, and Rabia Anwar. Demo accounts and doctors will be preserved.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetDialogOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetDemo}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                {resetting ? 'Resetting...' : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
