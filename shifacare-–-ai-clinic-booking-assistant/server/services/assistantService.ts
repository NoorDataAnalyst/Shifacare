import crypto from 'node:crypto';
import {
  CLINIC_INFO,
  formatFullDate,
  formatWeekdayList,
  getClinicClock,
} from '../config/clinic.ts';
import type {
  AppointmentView,
  ChatMessage,
  ChatMessageMetadata,
  DatabaseAdapter,
  Doctor,
  PendingConfirmationProposal,
  Profile,
} from '../db/types.ts';
import {
  normalizeClinicTime,
  resolveClinicDate,
} from '../utils/dateResolver.ts';
import {
  checkDoctorAvailability,
  findNearestAvailableAlternatives,
  resolveDoctorFromInput,
} from './availabilityService.ts';
import {
  EMERGENCY_RESPONSE_TEXT,
  PRIVACY_REFUSAL_TEXT,
  checkCrossPatientPrivacyQuery,
  checkEmergencySymptoms,
  interpretWithGemini,
  type GeminiInterpreterFn,
} from './geminiService.ts';

export interface AssistantTurnResult {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  pendingAction: PendingConfirmationProposal | null;
  appointments: AppointmentView[];
}

export async function handlePatientChatMessage(params: {
  db: DatabaseAdapter;
  patient: Profile;
  message: string;
  interpreter?: GeminiInterpreterFn;
}): Promise<AssistantTurnResult> {
  const { db, patient, message } = params;
  const interpret = params.interpreter || interpretWithGemini;
  const trimmed = message.trim();

  if (!trimmed) {
    throw new Error('EMPTY_MESSAGE');
  }

  const session = await db.getOrCreateActiveChatSession(patient.id);
  const userMessage = await db.addChatMessage({
    sessionId: session.id,
    patientId: patient.id,
    sender: 'USER',
    content: trimmed,
  });

  const patientAppointments = await db.listAppointmentsForUser(patient);

  // 1. Immediate Emergency Safety Guard (never requires AI delay or exposes routine booking)
  if (checkEmergencySymptoms(trimmed)) {
    await db.updateChatSessionPendingAction(session.id, null);
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: EMERGENCY_RESPONSE_TEXT,
      metadata: {
        intent: 'EMERGENCY',
        isEmergency: true,
      },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  // 2. Immediate Cross-Patient Privacy Guard
  if (checkCrossPatientPrivacyQuery(trimmed, patient)) {
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: PRIVACY_REFUSAL_TEXT,
      metadata: {
        intent: 'UNAUTHORIZED_PATIENT_QUERY',
        isPrivacyRefusal: true,
      },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: session.pendingAction,
      appointments: patientAppointments,
    };
  }

  const doctors = await db.listDoctors();
  const recentMessages = await db.listChatMessages(session.id, patient.id);

  const interpreted = await interpret({
    message: trimmed,
    patient,
    doctors,
    patientAppointments,
    recentMessages,
    pendingAction: session.pendingAction,
  });

  // Secondary AI-flagged emergency check
  if (interpreted.emergencyDetected || interpreted.intent === 'EMERGENCY') {
    await db.updateChatSessionPendingAction(session.id, null);
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: EMERGENCY_RESPONSE_TEXT,
      metadata: { intent: 'EMERGENCY', isEmergency: true },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  // Secondary AI-flagged privacy check
  if (
    interpreted.privacyViolationDetected ||
    interpreted.intent === 'UNAUTHORIZED_PATIENT_QUERY'
  ) {
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: PRIVACY_REFUSAL_TEXT,
      metadata: { intent: 'UNAUTHORIZED_PATIENT_QUERY', isPrivacyRefusal: true },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: session.pendingAction,
      appointments: patientAppointments,
    };
  }

  const isRomanUrdu = interpreted.language === 'ur-roman';
  const activeBooked = patientAppointments.filter((a) => a.status === 'BOOKED');

  // 3. Handle Confirmation of currently active pending proposal
  if (interpreted.intent === 'CONFIRM_PENDING') {
    if (!session.pendingAction) {
      const reply = isRomanUrdu
        ? 'Is waqt koi pending booking ya tabdeeli confirm karne ke liye maujood nahi hai. Naya appointment book ya reschedule karne ke liye batayein.'
        : 'There is no active pending appointment change to confirm right now. Let me know if you would like to book, reschedule, or cancel an appointment.';
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: reply,
        metadata: { intent: 'CLARIFY' },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const result = await executePendingProposal(
      db,
      patient,
      session.id,
      session.pendingAction
    );
    const updatedAppts = await db.listAppointmentsForUser(patient);
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: result.message,
      metadata: {
        intent: 'CONFIRM_PENDING',
        proposalResolved: result.success ? 'CONFIRMED' : null,
        appointmentsSnapshot: updatedAppts.filter((a) => a.status === 'BOOKED'),
      },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: result.success ? null : session.pendingAction,
      appointments: updatedAppts,
    };
  }

  // 4. Handle Rejection / Cancellation of pending proposal
  if (interpreted.intent === 'REJECT_PENDING') {
    if (session.pendingAction) {
      await db.markProposalMessageResolved(
        session.id,
        session.pendingAction.proposalId,
        'CANCELLED'
      );
      await db.updateChatSessionPendingAction(session.id, null);
    }
    const reply = isRomanUrdu
      ? 'Theek hai, maine koi tabdeeli nahi ki. Aap ka maujooda schedule mehfooz hai.'
      : 'Understood. No changes were made to your appointments.';
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: reply,
      metadata: { intent: 'REJECT_PENDING' },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  // 5. Handle Listing Patient's Own Appointments
  if (interpreted.intent === 'LIST_APPOINTMENTS') {
    const reply =
      activeBooked.length === 0
        ? isRomanUrdu
          ? 'Aap ka is waqt koi upcoming appointment book nahi hai.'
          : 'You currently have no upcoming booked appointments.'
        : isRomanUrdu
          ? `Aap ke ${activeBooked.length} upcoming appointment(s) darj zail hain:`
          : `You have ${activeBooked.length} upcoming booked appointment${activeBooked.length > 1 ? 's' : ''}:`;

    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: reply,
      metadata: {
        intent: 'LIST_APPOINTMENTS',
        appointmentsSnapshot: activeBooked,
      },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: session.pendingAction,
      appointments: patientAppointments,
    };
  }

  // 6. Handle Selecting an Alternative Slot from recent context (e.g. "11:30 is fine")
  if (interpreted.intent === 'SELECT_ALTERNATIVE') {
    const lastWithAlts = [...recentMessages]
      .reverse()
      .find((m) => m.sender === 'ASSISTANT' && m.metadata?.alternatives?.length);
    const alts = lastWithAlts?.metadata?.alternatives || [];
    const normalizedReqTime = normalizeClinicTime(interpreted.requestedTime || trimmed);
    const resolvedReqDate = resolveClinicDate(interpreted.requestedDate || trimmed);

    const matchedAlt =
      alts.find(
        (alt) =>
          (!normalizedReqTime || alt.appointmentTime === normalizedReqTime) &&
          (!resolvedReqDate || alt.appointmentDate === resolvedReqDate)
      ) ||
      (normalizedReqTime
        ? alts.find((alt) => alt.appointmentTime === normalizedReqTime)
        : null);

    if (matchedAlt) {
      const doctor = doctors.find((d) => d.id === matchedAlt.doctorId);
      if (doctor) {
        return createBookingProposalTurn({
          db,
          patient,
          sessionId: session.id,
          userMessage,
          doctor,
          date: matchedAlt.appointmentDate,
          time: matchedAlt.appointmentTime,
          isRomanUrdu,
          patientAppointments,
        });
      }
    }
  }

  // 7. Handle Checking Doctor Availability
  if (interpreted.intent === 'CHECK_AVAILABILITY') {
    const doctor = resolveDoctorFromInput(
      doctors,
      interpreted.doctorName,
      interpreted.specialty
    );
    if (!doctor) {
      const reply = isRomanUrdu
        ? 'Aap kis doctor ya specialty ki availability dekhna chahte hain? Hamare paas Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), aur Dr. Amna Farooq (Paediatrician) hain.'
        : 'Which doctor or specialty would you like to check? We have Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), and Dr. Amna Farooq (Paediatrician).';
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: reply,
        metadata: { intent: 'CLARIFY' },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: session.pendingAction,
        appointments: patientAppointments,
      };
    }

    const clock = getClinicClock();
    const resolvedDate =
      resolveClinicDate(interpreted.requestedDate, clock.today) ||
      resolveClinicDate(trimmed, clock.today);

    if (resolvedDate) {
      const avail = await checkDoctorAvailability(db, doctor, resolvedDate);
      if (!avail.isClinicOpen || !avail.isDoctorWorking) {
        const alternatives = await findNearestAvailableAlternatives(
          db,
          doctor,
          resolvedDate,
          null,
          undefined,
          4
        );
        const assistantMessage = await db.addChatMessage({
          sessionId: session.id,
          patientId: patient.id,
          sender: 'ASSISTANT',
          content: `${avail.reasonIfClosed} Here are the nearest available slots for ${doctor.name}:`,
          metadata: {
            intent: 'CHECK_AVAILABILITY',
            alternatives,
          },
        });
        return {
          userMessage,
          assistantMessage,
          pendingAction: session.pendingAction,
          appointments: patientAppointments,
        };
      }

      const content =
        avail.availableSlots.length > 0
          ? isRomanUrdu
            ? `${doctor.name} (${doctor.specialty}) ${avail.dateFormatted} ko available hain. Khali slots neeche dekhein aur book karne ke liye slot select karein:`
            : `${doctor.name} (${doctor.specialty}) is available on ${avail.dateFormatted}. Select any open 30-minute slot below to prepare a booking:`
          : isRomanUrdu
            ? `${doctor.name} ke ${avail.dateFormatted} ke tamaam slots book ho chuke hain.`
            : `All slots for ${doctor.name} on ${avail.dateFormatted} are currently booked.`;

      const alternatives =
        avail.availableSlots.length > 0
          ? avail.availableSlots.map((slot) => ({
              doctorId: doctor.id,
              doctorName: doctor.name,
              specialty: doctor.specialty,
              appointmentDate: resolvedDate,
              appointmentDateFormatted: avail.dateFormatted,
              appointmentTime: slot,
            }))
          : await findNearestAvailableAlternatives(db, doctor, resolvedDate, null, undefined, 4);

      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content,
        metadata: {
          intent: 'CHECK_AVAILABILITY',
          availableSlots: [
            {
              doctorName: doctor.name,
              specialty: doctor.specialty,
              date: resolvedDate,
              dateFormatted: avail.dateFormatted,
              slots: avail.availableSlots,
            },
          ],
          alternatives,
        },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: session.pendingAction,
        appointments: patientAppointments,
      };
    }

    // No date given -> show next 6 real available slots
    const alternatives = await findNearestAvailableAlternatives(
      db,
      doctor,
      clock.today,
      null,
      undefined,
      6
    );
    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: isRomanUrdu
        ? `${doctor.name} (${doctor.specialty}) ${formatWeekdayList(doctor.workingDays)} ko ${doctor.startHour}–${doctor.endHour} tak available hoti/hote hain. Qareebi khali slots:`
        : `${doctor.name} (${doctor.specialty}) works ${formatWeekdayList(doctor.workingDays)} from ${doctor.startHour} to ${doctor.endHour}. Here are the next available slots:`,
      metadata: {
        intent: 'CHECK_AVAILABILITY',
        alternatives,
      },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: session.pendingAction,
      appointments: patientAppointments,
    };
  }

  // 8. Handle BOOK Appointment
  if (interpreted.intent === 'BOOK') {
    if (session.pendingAction) {
      await db.updateChatSessionPendingAction(session.id, null);
    }
    const doctor = resolveDoctorFromInput(
      doctors,
      interpreted.doctorName,
      interpreted.specialty
    );
    if (!doctor) {
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? 'Aap kis doctor ke sath appointment book karna chahte hain? Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), ya Dr. Amna Farooq (Paediatrician)?'
          : 'Which doctor or specialty would you like to book? You can choose Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), or Dr. Amna Farooq (Paediatrician).',
        metadata: { intent: 'CLARIFY' },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const clock = getClinicClock();
    const resolvedDate =
      resolveClinicDate(interpreted.requestedDate, clock.today) ||
      resolveClinicDate(trimmed, clock.today);
    const resolvedTime = normalizeClinicTime(interpreted.requestedTime, doctor);

    if (!resolvedDate) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        clock.today,
        resolvedTime,
        undefined,
        5
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? `Aap ${doctor.name} ke sath kis din ka appointment chahte hain? Qareebi khali slots neeche maujood hain:`
          : `Which date would you like with ${doctor.name}? Here are the nearest open slots:`,
        metadata: { intent: 'BOOK', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const avail = await checkDoctorAvailability(db, doctor, resolvedDate);
    if (!avail.isClinicOpen || !avail.isDoctorWorking) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        resolvedDate,
        resolvedTime,
        undefined,
        4
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: `${avail.reasonIfClosed} Please choose one of the available alternatives below:`,
        metadata: {
          intent: 'BOOK',
          alternatives,
        },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    if (!resolvedTime) {
      const alternatives = avail.availableSlots.map((slot) => ({
        doctorId: doctor.id,
        doctorName: doctor.name,
        specialty: doctor.specialty,
        appointmentDate: resolvedDate,
        appointmentDateFormatted: avail.dateFormatted,
        appointmentTime: slot,
      }));
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? `${doctor.name} ke ${avail.dateFormatted} ke liye kaunsa waqt theek rahega? Khali slots:`
          : `What time works best on ${avail.dateFormatted} with ${doctor.name}? Available slots:`,
        metadata: { intent: 'BOOK', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    return createBookingProposalTurn({
      db,
      patient,
      sessionId: session.id,
      userMessage,
      doctor,
      date: resolvedDate,
      time: resolvedTime,
      isRomanUrdu,
      patientAppointments,
    });
  }

  // 9. Handle RESCHEDULE Appointment
  if (interpreted.intent === 'RESCHEDULE') {
    if (activeBooked.length === 0) {
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? 'Aap ka koi active appointment maujood nahi hai jise reschedule kiya ja sake.'
          : 'You do not have any active booked appointments to reschedule.',
        metadata: { intent: 'RESCHEDULE' },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const targetAppt = findTargetAppointment(
      activeBooked,
      doctors,
      interpreted.targetAppointmentId,
      interpreted.doctorName,
      interpreted.specialty
    );

    if (!targetAppt) {
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? 'Aap ke paas ek se zyada appointments hain. Barae meharbani batayein ke kis doctor ka appointment reschedule karna hai?'
          : 'You have multiple active appointments. Could you clarify which appointment you would like to reschedule?',
        metadata: {
          intent: 'CLARIFY',
          appointmentsSnapshot: activeBooked,
        },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: session.pendingAction,
        appointments: patientAppointments,
      };
    }

    const doctor =
      doctors.find((d) => d.id === targetAppt.doctorId) ||
      resolveDoctorFromInput(doctors, interpreted.doctorName, interpreted.specialty);

    if (!doctor) throw new Error('DOCTOR_NOT_FOUND');

    const clock = getClinicClock();
    const newDate =
      resolveClinicDate(interpreted.requestedDate, clock.today) ||
      resolveClinicDate(trimmed, clock.today);

    const newTime = interpreted.useSameTime || !interpreted.requestedTime
      ? targetAppt.appointmentTime
      : normalizeClinicTime(interpreted.requestedTime, doctor) || targetAppt.appointmentTime;

    if (!newDate) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        clock.today,
        targetAppt.appointmentTime,
        targetAppt.id,
        5
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? `Aap apna ${doctor.name} ka appointment (${targetAppt.appointmentDateFormatted}, ${targetAppt.appointmentTime}) kis naye din par muntaqil karna chahte hain?`
          : `Which new date would you like to move your ${doctor.name} appointment (${targetAppt.appointmentDateFormatted} at ${targetAppt.appointmentTime}) to?`,
        metadata: { intent: 'CLARIFY', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: session.pendingAction,
        appointments: patientAppointments,
      };
    }

    const avail = await checkDoctorAvailability(db, doctor, newDate, targetAppt.id);
    if (!avail.isClinicOpen || !avail.isDoctorWorking) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        newDate,
        newTime,
        targetAppt.id,
        4
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: `${avail.reasonIfClosed} Here are the nearest open slots:`,
        metadata: { intent: 'RESCHEDULE', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    if (!avail.allSlots.includes(newTime)) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        newDate,
        newTime,
        targetAppt.id,
        4
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: `${newTime} is outside ${doctor.name}'s clinic hours (${doctor.startHour}–${doctor.endHour}). Please select one of the valid 30-minute slots below:`,
        metadata: { intent: 'RESCHEDULE', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    if (!avail.availableSlots.includes(newTime)) {
      const alternatives = await findNearestAvailableAlternatives(
        db,
        doctor,
        newDate,
        newTime,
        targetAppt.id,
        4
      );
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? `${doctor.name} ka ${avail.dateFormatted} ko ${newTime} ka slot pehle se book hai. Qareebi khali slots neeche diye gaye hain:`
          : `The ${newTime} slot with ${doctor.name} on ${avail.dateFormatted} is already booked. Here are the nearest available alternatives:`,
        metadata: { intent: 'RESCHEDULE', alternatives },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const proposal: PendingConfirmationProposal = {
      proposalId: crypto.randomUUID(),
      operation: 'RESCHEDULE',
      createdAt: new Date().toISOString(),
      availabilityVerified: true,
      availabilityMessage: `Slot verified available on ${avail.dateFormatted} at ${newTime}`,
      currentAppointment: {
        id: targetAppt.id,
        doctorId: targetAppt.doctorId,
        doctorName: targetAppt.doctorName,
        specialty: targetAppt.specialty,
        appointmentDate: targetAppt.appointmentDate,
        appointmentDateFormatted: targetAppt.appointmentDateFormatted,
        appointmentTime: targetAppt.appointmentTime,
      },
      proposedAppointment: {
        doctorId: doctor.id,
        doctorName: doctor.name,
        specialty: doctor.specialty,
        appointmentDate: newDate,
        appointmentDateFormatted: avail.dateFormatted,
        appointmentTime: newTime,
      },
    };

    await db.updateChatSessionPendingAction(session.id, proposal);

    const content = isRomanUrdu
      ? `Maine check kar liya hai ke ${doctor.name} ka ${avail.dateFormatted} ko ${newTime} ka slot available hai. Tabdeeli save karne se pehle neeche confirm karein:`
      : `I verified that ${doctor.name} is available on ${avail.dateFormatted} at ${newTime}. Please review and confirm this reschedule request below:`;

    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content,
      metadata: {
        intent: 'RESCHEDULE',
        language: interpreted.language,
        proposal,
      },
    });

    return {
      userMessage,
      assistantMessage,
      pendingAction: proposal,
      appointments: patientAppointments,
    };
  }

  // 10. Handle CANCEL Appointment
  if (interpreted.intent === 'CANCEL') {
    if (activeBooked.length === 0) {
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? 'Aap ka koi active appointment maujood nahi hai jise cancel kiya ja sake.'
          : 'You have no active appointments to cancel.',
        metadata: { intent: 'CANCEL' },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: null,
        appointments: patientAppointments,
      };
    }

    const targetAppt = findTargetAppointment(
      activeBooked,
      doctors,
      interpreted.targetAppointmentId,
      interpreted.doctorName,
      interpreted.specialty
    );

    if (!targetAppt) {
      const assistantMessage = await db.addChatMessage({
        sessionId: session.id,
        patientId: patient.id,
        sender: 'ASSISTANT',
        content: isRomanUrdu
          ? 'Aap ke paas ek se zyada appointments hain. Barae meharbani batayein ke kis doctor ka appointment cancel karna hai?'
          : 'You have multiple active appointments. Which one would you like to cancel?',
        metadata: {
          intent: 'CLARIFY',
          appointmentsSnapshot: activeBooked,
        },
      });
      return {
        userMessage,
        assistantMessage,
        pendingAction: session.pendingAction,
        appointments: patientAppointments,
      };
    }

    const proposal: PendingConfirmationProposal = {
      proposalId: crypto.randomUUID(),
      operation: 'CANCEL',
      createdAt: new Date().toISOString(),
      availabilityVerified: true,
      availabilityMessage: 'Ready to cancel and release slot',
      currentAppointment: {
        id: targetAppt.id,
        doctorId: targetAppt.doctorId,
        doctorName: targetAppt.doctorName,
        specialty: targetAppt.specialty,
        appointmentDate: targetAppt.appointmentDate,
        appointmentDateFormatted: targetAppt.appointmentDateFormatted,
        appointmentTime: targetAppt.appointmentTime,
      },
    };

    await db.updateChatSessionPendingAction(session.id, proposal);

    const content = isRomanUrdu
      ? `Kya aap waqai ${targetAppt.doctorName} ke sath ${targetAppt.appointmentDateFormatted} (${targetAppt.appointmentTime}) ka appointment cancel karna chahte hain? Neeche confirm karein:`
      : `Please confirm that you want to cancel your appointment with ${targetAppt.doctorName} on ${targetAppt.appointmentDateFormatted} at ${targetAppt.appointmentTime}:`;

    const assistantMessage = await db.addChatMessage({
      sessionId: session.id,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content,
      metadata: {
        intent: 'CANCEL',
        language: interpreted.language,
        proposal,
      },
    });

    return {
      userMessage,
      assistantMessage,
      pendingAction: proposal,
      appointments: patientAppointments,
    };
  }

  // 11. General Clinic Info or Clarify fallback
  const assistantMessage = await db.addChatMessage({
    sessionId: session.id,
    patientId: patient.id,
    sender: 'ASSISTANT',
    content: interpreted.clarificationQuestion || interpreted.assistantReply,
    metadata: {
      intent: interpreted.intent,
      language: interpreted.language,
    } as ChatMessageMetadata,
  });

  return {
    userMessage,
    assistantMessage,
    pendingAction: session.pendingAction,
    appointments: patientAppointments,
  };
}

async function createBookingProposalTurn(params: {
  db: DatabaseAdapter;
  patient: Profile;
  sessionId: string;
  userMessage: ChatMessage;
  doctor: Doctor;
  date: string;
  time: string;
  isRomanUrdu: boolean;
  patientAppointments: AppointmentView[];
}): Promise<AssistantTurnResult> {
  const { db, patient, sessionId, userMessage, doctor, date, time, isRomanUrdu, patientAppointments } =
    params;
  const avail = await checkDoctorAvailability(db, doctor, date);

  if (!avail.isClinicOpen || !avail.isDoctorWorking) {
    await db.updateChatSessionPendingAction(sessionId, null);
    const alternatives = await findNearestAvailableAlternatives(db, doctor, date, time, undefined, 4);
    const assistantMessage = await db.addChatMessage({
      sessionId,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: `${avail.reasonIfClosed} Please choose one of the available alternatives below:`,
      metadata: { intent: 'BOOK', alternatives },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  if (!avail.allSlots.includes(time)) {
    await db.updateChatSessionPendingAction(sessionId, null);
    const alternatives = await findNearestAvailableAlternatives(db, doctor, date, time, undefined, 4);
    const assistantMessage = await db.addChatMessage({
      sessionId,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: `${time} is not a valid 30-minute clinic slot for ${doctor.name} (${doctor.startHour}–${doctor.endHour}, final booking 30 minutes before closing). Available slots:`,
      metadata: { intent: 'BOOK', alternatives },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  if (!avail.availableSlots.includes(time)) {
    await db.updateChatSessionPendingAction(sessionId, null);
    const alternatives = await findNearestAvailableAlternatives(db, doctor, date, time, undefined, 4);
    const assistantMessage = await db.addChatMessage({
      sessionId,
      patientId: patient.id,
      sender: 'ASSISTANT',
      content: isRomanUrdu
        ? `Maaf kijiye, ${doctor.name} ka ${avail.dateFormatted} ko ${time} ka slot pehle se book hai. Qareebi khali slots neeche diye gaye hain — kisi ek par click karein ya waqt likhein:`
        : `That slot (${time} on ${avail.dateFormatted} with ${doctor.name}) is already booked and unavailable. Here are the nearest real available slots:`,
      metadata: { intent: 'BOOK', alternatives },
    });
    return {
      userMessage,
      assistantMessage,
      pendingAction: null,
      appointments: patientAppointments,
    };
  }

  const proposal: PendingConfirmationProposal = {
    proposalId: crypto.randomUUID(),
    operation: 'BOOK',
    createdAt: new Date().toISOString(),
    availabilityVerified: true,
    availabilityMessage: `Slot available — ${avail.dateFormatted} at ${time}`,
    proposedAppointment: {
      doctorId: doctor.id,
      doctorName: doctor.name,
      specialty: doctor.specialty,
      appointmentDate: date,
      appointmentDateFormatted: avail.dateFormatted,
      appointmentTime: time,
    },
  };

  await db.updateChatSessionPendingAction(sessionId, proposal);

  const content = isRomanUrdu
    ? `${doctor.name} (${doctor.specialty}) ${avail.dateFormatted} ko ${time} par available hain. Booking mukammal karne ke liye neeche confirm karein:`
    : `${doctor.name} (${doctor.specialty}) is available on ${avail.dateFormatted} at ${time}. Please confirm your booking details below:`;

  const assistantMessage = await db.addChatMessage({
    sessionId,
    patientId: patient.id,
    sender: 'ASSISTANT',
    content,
    metadata: {
      intent: 'BOOK',
      proposal,
    },
  });

  return {
    userMessage,
    assistantMessage,
    pendingAction: proposal,
    appointments: patientAppointments,
  };
}

function findTargetAppointment(
  activeBooked: AppointmentView[],
  doctors: Doctor[],
  targetId: string | null,
  doctorName: string | null,
  specialty: string | null
): AppointmentView | null {
  if (targetId) {
    const byId = activeBooked.find((a) => a.id === targetId);
    if (byId) return byId;
  }
  if (doctorName || specialty) {
    const doc = resolveDoctorFromInput(doctors, doctorName, specialty);
    if (doc) {
      const matching = activeBooked.filter((a) => a.doctorId === doc.id);
      if (matching.length === 1) return matching[0];
    }
  }
  if (activeBooked.length === 1) return activeBooked[0];
  return null;
}

export async function executePendingProposal(
  db: DatabaseAdapter,
  patient: Profile,
  sessionId: string,
  proposal: PendingConfirmationProposal
): Promise<{ success: boolean; message: string; appointment?: AppointmentView }> {
  try {
    if (proposal.operation === 'BOOK' && proposal.proposedAppointment) {
      const p = proposal.proposedAppointment;
      const created = await db.bookAppointmentTx({
        patientId: patient.id,
        doctorId: p.doctorId,
        appointmentDate: p.appointmentDate,
        appointmentTime: p.appointmentTime,
        notes: p.notes || `Booked via ${CLINIC_INFO.name} AI Assistant`,
        performedBy: patient.id,
      });
      await db.markProposalMessageResolved(sessionId, proposal.proposalId, 'CONFIRMED');
      await db.updateChatSessionPendingAction(sessionId, null);
      return {
        success: true,
        appointment: created,
        message: `Confirmed! Your appointment with ${created.doctorName} (${created.specialty}) is booked for ${created.appointmentDateFormatted} at ${created.appointmentTime}.`,
      };
    }

    if (
      proposal.operation === 'RESCHEDULE' &&
      proposal.currentAppointment &&
      proposal.proposedAppointment
    ) {
      const cur = proposal.currentAppointment;
      const prop = proposal.proposedAppointment;
      const updated = await db.rescheduleAppointmentTx({
        appointmentId: cur.id,
        actorId: patient.id,
        newDoctorId: prop.doctorId,
        newDate: prop.appointmentDate,
        newTime: prop.appointmentTime,
      });
      await db.markProposalMessageResolved(sessionId, proposal.proposalId, 'CONFIRMED');
      await db.updateChatSessionPendingAction(sessionId, null);
      return {
        success: true,
        appointment: updated,
        message: `Confirmed! Your appointment has been rescheduled to ${updated.doctorName} on ${updated.appointmentDateFormatted} at ${updated.appointmentTime}. Your previous slot on ${formatFullDate(cur.appointmentDate)} at ${cur.appointmentTime} has been released.`,
      };
    }

    if (proposal.operation === 'CANCEL' && proposal.currentAppointment) {
      const cur = proposal.currentAppointment;
      const cancelled = await db.cancelAppointmentTx({
        appointmentId: cur.id,
        actorId: patient.id,
        reason: 'Cancelled by patient via AI Assistant',
      });
      await db.markProposalMessageResolved(sessionId, proposal.proposalId, 'CONFIRMED');
      await db.updateChatSessionPendingAction(sessionId, null);
      return {
        success: true,
        appointment: cancelled,
        message: `Confirmed. Your appointment with ${cancelled.doctorName} on ${cancelled.appointmentDateFormatted} at ${cancelled.appointmentTime} has been cancelled and the slot is now released.`,
      };
    }

    return {
      success: false,
      message: 'This confirmation request is incomplete or expired.',
    };
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
    if (code === 'SLOT_ALREADY_BOOKED') {
      await db.updateChatSessionPendingAction(sessionId, null);
      return {
        success: false,
        message:
          'That slot was just booked by another patient before confirmation completed. Please select another available slot.',
      };
    }
    return {
      success: false,
      message: `Unable to complete the operation (${code}). Your existing appointments remain unchanged.`,
    };
  }
}
