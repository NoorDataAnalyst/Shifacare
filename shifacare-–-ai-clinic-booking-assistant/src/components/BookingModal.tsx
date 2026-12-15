import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, X } from 'lucide-react';
import type {
  Appointment,
  Doctor,
  DoctorAvailability,
  SlotSuggestion,
} from '../types.ts';
import { api } from '../lib/api.ts';

interface BookingModalProps {
  mode: 'BOOK' | 'RESCHEDULE';
  doctors: Doctor[];
  clinicToday: string;
  existingAppointment?: Appointment | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function BookingModal({
  mode,
  doctors,
  clinicToday,
  existingAppointment,
  onClose,
  onSuccess,
}: BookingModalProps) {
  const [doctorId, setDoctorId] = useState(
    existingAppointment?.doctorId || doctors[0]?.id || ''
  );
  const [date, setDate] = useState(
    existingAppointment?.appointmentDate || clinicToday
  );
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [notes, setNotes] = useState(existingAppointment?.notes || '');
  const [availability, setAvailability] = useState<DoctorAvailability | null>(null);
  const [alternatives, setAlternatives] = useState<SlotSuggestion[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [step, setStep] = useState<'SELECT' | 'CONFIRM'>('SELECT');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!doctorId || !date) return;
    let active = true;
    setLoadingSlots(true);
    setError(null);
    setSelectedTime(null);
    api
      .getDoctorAvailability(
        doctorId,
        date,
        mode === 'RESCHEDULE' ? existingAppointment?.id : undefined
      )
      .then((res) => {
        if (!active) return;
        setAvailability(res.availability);
        setAlternatives(res.alternatives);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to check schedule');
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [doctorId, date, mode, existingAppointment?.id]);

  const selectedDoctor = doctors.find((d) => d.id === doctorId);

  const handleConfirmSubmit = async () => {
    if (!selectedTime || !doctorId) return;
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'RESCHEDULE' && existingAppointment) {
        const res = await api.rescheduleAppointment(existingAppointment.id, {
          doctorId,
          appointmentDate: date,
          appointmentTime: selectedTime,
        });
        onSuccess(
          `Rescheduled to ${res.appointment.doctorName} on ${res.appointment.appointmentDateFormatted} at ${res.appointment.appointmentTime}.`
        );
      } else {
        const res = await api.bookAppointment({
          doctorId,
          appointmentDate: date,
          appointmentTime: selectedTime,
          notes: notes.trim() || undefined,
        });
        onSuccess(
          `Booked ${res.appointment.doctorName} on ${res.appointment.appointmentDateFormatted} at ${res.appointment.appointmentTime}.`
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save appointment');
      setStep('SELECT');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-slate-900">
            {mode === 'RESCHEDULE' ? 'Reschedule Appointment' : 'Book New Appointment'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {step === 'SELECT' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Doctor
                  </label>
                  <select
                    value={doctorId}
                    onChange={(e) => setDoctorId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.specialty})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Appointment Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    min={clinicToday}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700">
                    Real Available 30-Minute Slots
                  </span>
                  {availability && (
                    <span className="text-xs text-slate-500">
                      {availability.dateFormatted}
                    </span>
                  )}
                </div>

                {loadingSlots ? (
                  <div className="py-6 text-center text-xs text-slate-500">
                    Checking live clinic schedule...
                  </div>
                ) : availability && (!availability.isClinicOpen || !availability.isDoctorWorking) ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                    <p className="text-xs text-amber-900">
                      {availability.reasonIfClosed}
                    </p>
                    {alternatives.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-amber-900">
                          Nearest open alternatives:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {alternatives.map((alt, i) => (
                            <button
                              key={`${alt.appointmentDate}-${alt.appointmentTime}-${i}`}
                              type="button"
                              onClick={() => {
                                setDate(alt.appointmentDate);
                                setTimeout(() => setSelectedTime(alt.appointmentTime), 150);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-xs text-slate-800 hover:border-teal-500 cursor-pointer"
                            >
                              {alt.appointmentDateFormatted.split(',')[0]} {alt.appointmentDate.slice(5)} ·{' '}
                              <span className="font-mono tabular-nums">{alt.appointmentTime}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : availability && availability.allSlots.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {availability.allSlots.map((slot) => {
                      const isBooked = availability.bookedSlots.includes(slot);
                      const isSelected = selectedTime === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={isBooked}
                          onClick={() => setSelectedTime(slot)}
                          className={`py-2 px-3 rounded-xl border text-xs font-mono tabular-nums transition-colors ${
                            isBooked
                              ? 'bg-slate-100 border-slate-200 text-slate-400 line-through cursor-not-allowed'
                              : isSelected
                                ? 'bg-teal-600 border-teal-600 text-white font-semibold cursor-pointer'
                                : 'bg-white border-slate-300 text-slate-800 hover:border-teal-500 cursor-pointer'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {mode === 'BOOK' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Visit Reason (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Routine checkup, child fever, dental cleaning"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedTime}
                  onClick={() => setStep('CONFIRM')}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  Review &amp; Confirm
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {mode === 'RESCHEDULE' && existingAppointment && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <p className="font-medium text-slate-500">Current appointment</p>
                  <p className="font-semibold text-slate-900">
                    {existingAppointment.doctorName} · {existingAppointment.specialty}
                  </p>
                  <p className="font-mono tabular-nums text-slate-700">
                    {existingAppointment.appointmentDateFormatted} at{' '}
                    {existingAppointment.appointmentTime}
                  </p>
                </div>
              )}

              <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-teal-800 font-semibold">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    {mode === 'RESCHEDULE'
                      ? 'Proposed new appointment'
                      : 'Proposed appointment'}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  {selectedDoctor?.name} · {selectedDoctor?.specialty}
                </p>
                <p className="font-mono tabular-nums text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-700" />
                  <span>
                    {availability?.dateFormatted} at {selectedTime}
                  </span>
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep('SELECT')}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmSubmit}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? 'Saving...'
                      : mode === 'RESCHEDULE'
                        ? 'Confirm Change'
                        : 'Confirm Booking'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
