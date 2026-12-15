/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import type { ClinicInfoResponse, UserProfile } from './types.ts';
import { api, setAuthToken } from './lib/api.ts';
import { LoginView } from './components/LoginView.tsx';
import { PatientWorkspace } from './components/PatientWorkspace.tsx';
import { ReceptionWorkspace } from './components/ReceptionWorkspace.tsx';
import { DoctorWorkspace } from './components/DoctorWorkspace.tsx';

export default function App() {
  const [clinicInfo, setClinicInfo] = useState<ClinicInfoResponse | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [toast, setToast] = useState<{
    id: number;
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const showNotification = useCallback((type: 'success' | 'error', text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 5000);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getClinicInfo().catch(() => null),
      api.me().catch(() => null),
    ])
      .then(([info, meRes]) => {
        if (!active) return;
        if (info) setClinicInfo(info);
        if (meRes?.user) setUser(meRes.user);
      })
      .finally(() => {
        if (active) setInitializing(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // clear local state even if request fails
    }
    setAuthToken(null);
    setUser(null);
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 rounded-full border-2 border-teal-600 border-t-transparent animate-spin mx-auto" />
          <p className="text-xs text-slate-600">Loading ShifaCare Family Clinic...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {toast && (
        <div className="fixed bottom-5 right-5 z-[60] max-w-sm w-full px-4 sm:px-0">
          <div
            role="status"
            className={`p-3.5 rounded-xl border shadow-lg flex items-start gap-2.5 text-xs ${
              toast.type === 'success'
                ? 'bg-white border-emerald-300 text-emerald-950'
                : 'bg-white border-red-300 text-red-950'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {!user || !clinicInfo ? (
        <LoginView
          clinicInfo={clinicInfo}
          onLoginSuccess={(loggedInUser) => {
            setUser(loggedInUser);
            api.getClinicInfo().then(setClinicInfo).catch(() => {});
          }}
        />
      ) : user.role === 'RECEPTION' ? (
        <ReceptionWorkspace
          user={user}
          clinicInfo={clinicInfo}
          onLogout={handleLogout}
          onNotification={showNotification}
        />
      ) : user.role === 'DOCTOR' ? (
        <DoctorWorkspace
          user={user}
          clinicInfo={clinicInfo}
          onLogout={handleLogout}
          onNotification={showNotification}
        />
      ) : (
        <PatientWorkspace
          user={user}
          clinicInfo={clinicInfo}
          onLogout={handleLogout}
          onNotification={showNotification}
        />
      )}
    </>
  );
}
