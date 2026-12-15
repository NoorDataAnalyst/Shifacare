import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  Appointment,
  ChatMessage,
  PendingProposal,
  SlotSuggestion,
} from '../types.ts';
import { api } from '../lib/api.ts';

interface AiChatPanelProps {
  patientName: string;
  messages: ChatMessage[];
  pendingAction: PendingProposal | null;
  onMessagesChange: (messages: ChatMessage[]) => void;
  onPendingActionChange: (proposal: PendingProposal | null) => void;
  onAppointmentsUpdated: (appointments: Appointment[]) => void;
  onNotification: (type: 'success' | 'error', text: string) => void;
  compact?: boolean;
}

const SUGGESTED_PROMPTS = [
  'Book me an appointment with the dentist on Wednesday at 4.',
  'Parson busy hoon, Friday kar do.',
  'Is Dr. Nadia available tomorrow?',
  'Show me the available slots for the paediatrician.',
  'What appointments do I have?',
  'Mera appointment cancel kar dein.',
];

export function AiChatPanel({
  patientName,
  messages,
  pendingAction,
  onMessagesChange,
  onPendingActionChange,
  onAppointmentsUpdated,
  onNotification,
  compact = false,
}: AiChatPanelProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || sending) return;
    setErrorBanner(null);
    setSending(true);
    setInput('');

    try {
      const res = await api.sendChatMessage(trimmed);
      onMessagesChange([...messages, res.userMessage, res.assistantMessage]);
      onPendingActionChange(res.pendingAction);
      onAppointmentsUpdated(res.appointments);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI assistant';
      setErrorBanner(msg);
      onNotification('error', msg);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmProposal = async (proposalId: string) => {
    if (confirmingId) return;
    setConfirmingId(proposalId);
    setErrorBanner(null);
    try {
      const res = await api.confirmProposal(proposalId);
      const updatedMsgs = messages.map((m) =>
        m.metadata?.proposal?.proposalId === proposalId
          ? {
              ...m,
              metadata: {
                ...m.metadata,
                proposalResolved: res.success ? ('CONFIRMED' as const) : null,
              },
            }
          : m
      );
      onMessagesChange([...updatedMsgs, res.assistantMessage]);
      onPendingActionChange(res.pendingAction);
      onAppointmentsUpdated(res.appointments);
      onNotification(
        res.success ? 'success' : 'error',
        res.success ? 'Appointment change confirmed and saved.' : res.assistantMessage.content
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Confirmation failed';
      setErrorBanner(msg);
      onNotification('error', msg);
    } finally {
      setConfirmingId(null);
    }
  };

  const handleCancelProposal = async (proposalId: string) => {
    if (confirmingId) return;
    setConfirmingId(proposalId);
    setErrorBanner(null);
    try {
      const res = await api.cancelProposal(proposalId);
      const updatedMsgs = messages.map((m) =>
        m.metadata?.proposal?.proposalId === proposalId
          ? {
              ...m,
              metadata: {
                ...m.metadata,
                proposalResolved: 'CANCELLED' as const,
              },
            }
          : m
      );
      onMessagesChange([...updatedMsgs, res.assistantMessage]);
      onPendingActionChange(null);
      onAppointmentsUpdated(res.appointments);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cancel proposal';
      setErrorBanner(msg);
    } finally {
      setConfirmingId(null);
    }
  };

  const handleSelectSlot = async (slot: SlotSuggestion) => {
    if (sending) return;
    setSending(true);
    setErrorBanner(null);
    try {
      const res = await api.selectSlotForConfirmation(slot);
      onMessagesChange([...messages, res.assistantMessage]);
      onPendingActionChange(res.pendingAction);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Slot is no longer available';
      setErrorBanner(msg);
      onNotification('error', msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={`bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden ${
        compact ? 'h-[560px]' : 'h-[calc(100vh-11rem)] min-h-[540px]'
      }`}
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-slate-900 truncate">
              ShifaCare AI Reception Assistant
            </h2>
            <p className="text-xs text-slate-500 truncate">
              English &amp; Roman Urdu · Checks live clinic schedule · Confirms before saving
            </p>
          </div>
        </div>
        {pendingAction && (
          <span className="text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
            Awaiting Confirmation
          </span>
        )}
      </div>

      {/* Messages Viewport */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 bg-slate-50/60">
        {messages.length === 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <p className="text-sm font-medium text-slate-900">
              Assalam-o-Alaikum {patientName.split(' ')[0]}, how can I help with your clinic visit today?
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Ask in English or Roman Urdu to check doctor availability, book a 30-minute consultation, reschedule an existing visit, or review your schedule. Nothing is changed until you confirm.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendMessage(prompt)}
                  className="text-left text-xs px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 text-slate-700 transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.sender === 'USER';
          const meta = msg.metadata;
          const proposal = meta?.proposal;
          const isProposalActive =
            proposal &&
            pendingAction?.proposalId === proposal.proposalId &&
            !meta?.proposalResolved;

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  isUser
                    ? 'bg-teal-600 text-white rounded-br-sm'
                    : meta?.isEmergency
                      ? 'bg-red-50 border border-red-300 text-red-950 rounded-bl-sm'
                      : meta?.isPrivacyRefusal
                        ? 'bg-amber-50 border border-amber-300 text-amber-950 rounded-bl-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                }`}
              >
                {meta?.isEmergency && (
                  <div className="flex items-center gap-2 font-semibold text-red-800 mb-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Urgent Medical Attention Required</span>
                  </div>
                )}

                {meta?.isPrivacyRefusal && (
                  <div className="flex items-center gap-2 font-semibold text-amber-900 mb-1.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Patient Privacy Protection</span>
                  </div>
                )}

                <p className="whitespace-pre-wrap">{msg.content}</p>

                {/* Appointments Snapshot List inside Assistant Message */}
                {meta?.appointmentsSnapshot && meta.appointmentsSnapshot.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {meta.appointmentsSnapshot.map((appt) => (
                      <div
                        key={appt.id}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 flex flex-col gap-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {appt.doctorName}
                          </span>
                          <span className="text-teal-700 font-medium">{appt.status}</span>
                        </div>
                        <div className="text-slate-600">
                          {appt.specialty} · {appt.appointmentDateFormatted} ·{' '}
                          <span className="font-mono tabular-nums font-medium">
                            {appt.appointmentTime}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Alternative / Available Slot Selection Buttons */}
                {meta?.alternatives && meta.alternatives.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-100">
                    <p className="text-xs font-medium text-slate-600 mb-2">
                      Available verified slots (click to select):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {meta.alternatives.map((slot, idx) => (
                        <button
                          key={`${slot.doctorId}-${slot.appointmentDate}-${slot.appointmentTime}-${idx}`}
                          type="button"
                          disabled={sending}
                          onClick={() => handleSelectSlot(slot)}
                          className="px-3 py-1.5 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-900 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {slot.appointmentDateFormatted.split(',')[0]} {slot.appointmentDate.slice(5)} ·{' '}
                          <span className="font-mono tabular-nums">{slot.appointmentTime}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Mandatory Confirmation Card */}
                {proposal && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-slate-900">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                      <div className="flex items-center gap-2">
                        <CalendarCheck className="w-4 h-4 text-teal-700 shrink-0" />
                        <span className="text-xs font-semibold text-slate-900">
                          {proposal.operation === 'BOOK'
                            ? 'Confirm New Appointment'
                            : proposal.operation === 'RESCHEDULE'
                              ? 'Confirm Appointment Reschedule'
                              : 'Confirm Appointment Cancellation'}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-teal-700">
                        {meta?.proposalResolved === 'CONFIRMED'
                          ? 'Confirmed'
                          : meta?.proposalResolved === 'CANCELLED'
                            ? 'Cancelled'
                            : 'Slot Verified'}
                      </span>
                    </div>

                    {proposal.currentAppointment && (
                      <div className="text-xs space-y-1">
                        <p className="font-medium text-slate-500">Current appointment</p>
                        <p className="font-semibold text-slate-900">
                          {proposal.currentAppointment.doctorName} ·{' '}
                          {proposal.currentAppointment.specialty}
                        </p>
                        <p className="text-slate-700 font-mono tabular-nums">
                          {proposal.currentAppointment.appointmentDateFormatted} at{' '}
                          {proposal.currentAppointment.appointmentTime}
                        </p>
                      </div>
                    )}

                    {proposal.proposedAppointment && (
                      <div className="text-xs space-y-1 pt-1">
                        <p className="font-medium text-teal-700">
                          {proposal.operation === 'RESCHEDULE'
                            ? 'Proposed new appointment'
                            : 'Proposed appointment'}
                        </p>
                        <p className="font-semibold text-slate-900">
                          {proposal.proposedAppointment.doctorName} ·{' '}
                          {proposal.proposedAppointment.specialty}
                        </p>
                        <p className="text-slate-800 font-mono tabular-nums">
                          {proposal.proposedAppointment.appointmentDateFormatted} at{' '}
                          {proposal.proposedAppointment.appointmentTime}
                        </p>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-700">
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>{proposal.availabilityMessage}</span>
                    </div>

                    {isProposalActive ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={confirmingId === proposal.proposalId}
                          onClick={() => handleConfirmProposal(proposal.proposalId)}
                          className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {confirmingId === proposal.proposalId
                              ? 'Saving...'
                              : proposal.operation === 'RESCHEDULE'
                                ? 'Confirm Change'
                                : proposal.operation === 'CANCEL'
                                  ? 'Confirm Cancellation'
                                  : 'Confirm Booking'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={confirmingId === proposal.proposalId}
                          onClick={() => handleCancelProposal(proposal.proposalId)}
                          className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] font-medium text-slate-500 pt-1">
                        {meta?.proposalResolved === 'CONFIRMED'
                          ? 'Saved to database.'
                          : meta?.proposalResolved === 'CANCELLED'
                            ? 'Request cancelled by patient.'
                            : 'Superseded by a newer request.'}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <span className="mt-1 px-1 text-[11px] text-slate-400 font-mono tabular-nums">
                {new Date(msg.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          );
        })}

        {sending && (
          <div className="flex items-start">
            <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-4 py-3 text-sm text-slate-600 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
              <span>Checking live doctor schedules...</span>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Error Banner */}
      {errorBanner && (
        <div className="px-5 py-2.5 bg-red-50 border-t border-red-200 text-xs text-red-800 flex items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-red-700 underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Quick Prompts Strip + Input */}
      <div className="bg-white border-t border-slate-200 p-4 space-y-2.5">
        {messages.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {SUGGESTED_PROMPTS.slice(0, 4).map((p) => (
              <button
                key={p}
                type="button"
                disabled={sending}
                onClick={() => sendMessage(p)}
                className="text-[11px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 text-slate-700 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {p}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={sending}
            placeholder="Ask in English or Roman Urdu (e.g. 'Parson busy hoon, Friday kar do')..."
            className="flex-1 px-4 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
