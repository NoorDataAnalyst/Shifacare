import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Clock,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  User,
  X,
} from 'lucide-react';
import type {
  Appointment,
  ChangeLog,
  ChatMessage,
  ClinicInfoResponse,
  PendingProposal,
  UserProfile,
} from '../types.ts';
import { api } from '../lib/api.ts';
import { ClinicLogo } from './ClinicLogo.tsx';
import { AiChatPanel } from './AiChatPanel.tsx';
import { BookingModal } from './BookingModal.tsx';

type PatientTab = 'dashboard' | 'assistant' | 'appointments' | 'history' | 'profile';

interface PatientWorkspaceProps {
  user: UserProfile;
  clinicInfo: ClinicInfoResponse;
  onLogout: () => void;
  onNotification: (type: 'success' | 'error', text: string) => void;
}

export function PatientWorkspace({
  user,
  clinicInfo,
  onLogout,
  onNotification,
}: PatientWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<PatientTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [changeLogs, setChangeLogs] = useState<ChangeLog[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingProposal | null>(null);
  const [loading, setLoading] = useState(true);

  const [bookingModal, setBookingModal] = useState<{
    mode: 'BOOK' | 'RESCHEDULE';
    appointment?: Appointment | null;
  } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [apptsRes, logsRes, chatRes] = await Promise.all([
        api.getAppointments(),
        api.getChangeLogs(),
        api.getChatSession(),
      ]);
      setAppointments(apptsRes.appointments);
      setChangeLogs(logsRes.logs);
      setMessages(chatRes.messages);
      setPendingAction(chatRes.session.pendingAction);
    } catch (err) {
      onNotification('error', err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, [onNotification]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleConfirmCancelAppointment = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      await api.cancelAppointment(cancelTarget.id, 'Cancelled by patient from dashboard');
      onNotification(
        'success',
        `Cancelled ${cancelTarget.doctorName} on ${cancelTarget.appointmentDateFormatted}.`
      );
      setCancelTarget(null);
      await loadAll();
    } catch (err) {
      onNotification('error', err instanceof Error ? err.message : 'Cancellation failed');
    } finally {
      setCancelling(false);
    }
  };

  const upcomingBooked = appointments.filter((a) => a.status === 'BOOKED');
  const pastOrCancelled = appointments.filter((a) => a.status !== 'BOOKED');

  const navItems: { id: PatientTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'assistant', label: 'AI Assistant', icon: MessageSquare },
    { id: 'appointments', label: 'My Appointments', icon: Calendar },
    { id: 'history', label: 'Appointment History', icon: History },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const renderAppointmentCard = (appt: Appointment) => (
    <div
      key={appt.id}
      className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <img
          src={appt.doctorAvatarUrl}
          alt={appt.doctorName}
          referrerPolicy="no-referrer"
          className="w-12 h-12 rounded-xl object-cover bg-slate-100 shrink-0"
        />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-slate-900">{appt.doctorName}</span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-teal-700 font-medium text-xs">{appt.specialty}</span>
          </div>
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
            <span>{appt.appointmentDateFormatted}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {appt.appointmentTime}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-medium ${
                appt.status === 'BOOKED'
                  ? 'text-emerald-700'
                  : appt.status === 'CANCELLED'
                    ? 'text-red-700'
                    : 'text-slate-600'
              }`}
            >
              {appt.status}
            </span>
          </div>
          {appt.notes && (
            <p className="text-xs text-slate-500 truncate">{appt.notes}</p>
          )}
        </div>
      </div>

      {appt.status === 'BOOKED' && (
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setBookingModal({ mode: 'RESCHEDULE', appointment: appt })}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap cursor-pointer"
          >
            Reschedule
          </button>
          <button
            type="button"
            onClick={() => setCancelTarget(appt)}
            className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-medium text-red-700 whitespace-nowrap cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 flex-col bg-white border-r border-slate-200 shrink-0">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <ClinicLogo />
        </div>
        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-full bg-white h-full flex flex-col z-10 border-r border-slate-200">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <ClinicLogo />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium ${
                      active ? 'bg-teal-50 text-teal-800' : 'text-slate-600'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={onLogout}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate">
                Welcome, {user.fullName}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {clinicInfo.clock.displayDateTime}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setBookingModal({ mode: 'BOOK' })}
            className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Book Appointment</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-xs text-slate-500">Upcoming Appointments</p>
                  <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {upcomingBooked.length}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-xs text-slate-500">Clinic Date</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">
                    {clinicInfo.clock.displayDate}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <p className="text-xs text-slate-500">Available Specialists</p>
                  <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {clinicInfo.doctors.length}
                  </p>
                </div>
              </div>

              {/* Main 2-Column Split: AI Assistant + My Appointments */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                <div className="xl:col-span-7">
                  <AiChatPanel
                    compact
                    patientName={user.fullName}
                    messages={messages}
                    pendingAction={pendingAction}
                    onMessagesChange={setMessages}
                    onPendingActionChange={setPendingAction}
                    onAppointmentsUpdated={(updated) => {
                      setAppointments(updated);
                      api.getChangeLogs().then((r) => setChangeLogs(r.logs)).catch(() => {});
                    }}
                    onNotification={onNotification}
                  />
                </div>

                <div className="xl:col-span-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      My Appointments
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('appointments')}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      View all
                    </button>
                  </div>

                  {loading ? (
                    <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-500">
                      Loading your appointments...
                    </div>
                  ) : upcomingBooked.length === 0 ? (
                    <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
                      <p className="text-sm font-medium text-slate-900">
                        No upcoming appointments booked
                      </p>
                      <p className="text-xs text-slate-500">
                        Ask the AI Assistant in English or Roman Urdu, or book directly using the button below.
                      </p>
                      <button
                        type="button"
                        onClick={() => setBookingModal({ mode: 'BOOK' })}
                        className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Book First Appointment
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {upcomingBooked.map(renderAppointmentCard)}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'assistant' && (
            <AiChatPanel
              patientName={user.fullName}
              messages={messages}
              pendingAction={pendingAction}
              onMessagesChange={setMessages}
              onPendingActionChange={setPendingAction}
              onAppointmentsUpdated={(updated) => {
                setAppointments(updated);
                api.getChangeLogs().then((r) => setChangeLogs(r.logs)).catch(() => {});
              }}
              onNotification={onNotification}
            />
          )}

          {activeTab === 'appointments' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  My Active Appointments
                </h2>
                <button
                  type="button"
                  onClick={() => setBookingModal({ mode: 'BOOK' })}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  New Booking
                </button>
              </div>
              {upcomingBooked.length === 0 ? (
                <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-900">
                    No active appointments
                  </p>
                  <p className="text-xs text-slate-500">
                    Use the AI Assistant or click New Booking to schedule a clinic visit.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">{upcomingBooked.map(renderAppointmentCard)}</div>
              )}
            </div>
          )}

          {activeTab === 'history' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 mb-3">
                  Past &amp; Cancelled Appointments
                </h2>
                {pastOrCancelled.length === 0 ? (
                  <div className="p-6 bg-white border border-slate-200 rounded-2xl text-xs text-slate-500">
                    No cancelled or completed appointments on record.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pastOrCancelled.map(renderAppointmentCard)}
                  </div>
                )}
              </div>

              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 mb-3">
                  Appointment Change History
                </h2>
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  {changeLogs.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">
                      No changes recorded yet.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-200">
                      {changeLogs.map((log) => (
                        <li
                          key={log.id}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <span className="font-semibold text-slate-900">
                              {log.action}
                            </span>
                            <p className="text-slate-700">{log.summary}</p>
                          </div>
                          <span className="font-mono tabular-nums text-slate-500 shrink-0">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'profile' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Patient Profile
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Full Name</p>
                    <p className="font-semibold text-slate-900">{user.fullName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Email</p>
                    <p className="font-mono text-slate-900">{user.email}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Phone</p>
                    <p className="font-mono text-slate-900">{user.phone || 'Not provided'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Clinic Location</p>
                    <p className="text-slate-900">{clinicInfo.clinic.address}</p>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 mb-3">
                  ShifaCare Family Clinic Doctors
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {clinicInfo.doctors.map((doc) => (
                    <div
                      key={doc.id}
                      className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={doc.avatarUrl}
                          alt={doc.name}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-xl object-cover shrink-0"
                        />
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{doc.name}</p>
                          <p className="text-xs text-teal-700">{doc.specialty}</p>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{doc.bio}</p>
                      <p className="text-xs font-mono tabular-nums text-slate-700 pt-2 border-t border-slate-100 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-teal-600" />
                        <span>
                          {doc.startHour}–{doc.endHour} · 30 min slots
                        </span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Book / Reschedule Modal */}
      {bookingModal && (
        <BookingModal
          mode={bookingModal.mode}
          doctors={clinicInfo.doctors}
          clinicToday={clinicInfo.clock.today}
          existingAppointment={bookingModal.appointment}
          onClose={() => setBookingModal(null)}
          onSuccess={(msg) => {
            onNotification('success', msg);
            loadAll();
          }}
        />
      )}

      {/* Explicit Cancel Confirmation Dialog */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Confirm Appointment Cancellation
            </h3>
            <p className="text-sm text-slate-600">
              Are you sure you want to cancel your appointment with{' '}
              <span className="font-semibold text-slate-900">
                {cancelTarget.doctorName}
              </span>{' '}
              on{' '}
              <span className="font-semibold text-slate-900">
                {cancelTarget.appointmentDateFormatted} at {cancelTarget.appointmentTime}
              </span>
              ? This will immediately release the slot for other patients.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Keep Appointment
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleConfirmCancelAppointment}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
