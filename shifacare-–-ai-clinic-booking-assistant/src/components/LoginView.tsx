import React, { useState } from 'react';
import { Calendar, Clock, Lock, Mail, MapPin, ShieldCheck, ArrowRight } from 'lucide-react';
import type { ClinicInfoResponse, UserProfile } from '../types.ts';
import { api } from '../lib/api.ts';
import { ClinicLogo } from './ClinicLogo.tsx';

interface LoginViewProps {
  clinicInfo: ClinicInfoResponse | null;
  onLoginSuccess: (user: UserProfile) => void;
}

const DEMO_USERS = [
  {
    name: 'Bilal Hassan',
    email: 'bilal@shifacare.example',
    role: 'Patient',
    note: 'Has Thu 17 Dec · 11:00 with Dr. Nadia',
  },
  {
    name: 'Usama Tariq',
    email: 'usama@shifacare.example',
    role: 'Patient',
    note: 'Has Wed 16 Dec · 16:00 with Dr. Kashif',
  },
  {
    name: 'Rabia Anwar',
    email: 'rabia@shifacare.example',
    role: 'Patient',
    note: 'Has Thu 17 Dec · 11:00 with Dr. Amna',
  },
  {
    name: 'Hira Siddiqui',
    email: 'hira@shifacare.example',
    role: 'Patient',
    note: 'No initial bookings',
  },
  {
    name: 'Ayesha Khan',
    email: 'reception@shifacare.example',
    role: 'Reception',
    note: 'Full clinic admin & reset access',
  },
  {
    name: 'Dr. Nadia Rehman',
    email: 'nadia@shifacare.example',
    role: 'Doctor',
    note: 'General Physician schedule',
  },
];

export function LoginView({ clinicInfo, onLoginSuccess }: LoginViewProps) {
  const [email, setEmail] = useState('bilal@shifacare.example');
  const [password, setPassword] = useState('Demo123!');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const user = await api.login(email, password);
      onLoginSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoSignIn = async (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('Demo123!');
    setError(null);
    setLoading(true);
    try {
      const user = await api.login(demoEmail, 'Demo123!');
      onLoginSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  const clock = clinicInfo?.clock;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar (3-zone contract) */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <ClinicLogo />
          <div className="hidden md:flex items-center gap-6 text-sm text-slate-600 whitespace-nowrap">
            <span>{clinicInfo?.clinic.location || 'Islamabad, Pakistan'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-800">
              {clock?.displayDateTime || 'Tuesday, 15 December 2026 · 09:00 (Asia/Karachi)'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-teal-700 whitespace-nowrap shrink-0">
            <ShieldCheck className="w-4 h-4" />
            <span>Verified Clinic Portal</span>
          </div>
        </div>
      </header>

      {/* Main Split Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Clinic Hero & Doctor Team */}
        <section className="lg:col-span-7 flex flex-col justify-between bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="relative h-64 sm:h-80 bg-slate-900 overflow-hidden">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/clinic_islamabad_hero_1797312860450.jpg"
                alt="ShifaCare Family Clinic reception lounge in Islamabad"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-teal-900 via-slate-900 to-sky-900" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent flex flex-col justify-end p-6 sm:p-8">
              <div className="flex items-center gap-2 text-xs text-teal-200 mb-2">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>ShifaCare Family Clinic · Islamabad, Pakistan</span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight max-w-xl [text-wrap:balance]">
                Intelligent Clinic Booking in English &amp; Roman Urdu
              </h1>
              <p className="mt-2 text-sm text-slate-200 max-w-xl leading-relaxed">
                Check real-time doctor schedules, book or reschedule 30-minute consultations, and confirm every change before it touches your chart.
              </p>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-sm text-slate-700">
                <Calendar className="w-4 h-4 text-teal-600 shrink-0" />
                <span className="font-medium">
                  {clock?.displayDate || 'Tuesday, 15 December 2026'}
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-sm text-slate-600 font-mono tabular-nums">
                <Clock className="w-4 h-4 text-sky-600 shrink-0" />
                <span>{clock?.demoTime || '09:00'} PKT · Mon–Fri Open</span>
              </div>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-4">
                Clinic Specialists &amp; Weekly Hours
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {(clinicInfo?.doctors || []).map((doc) => (
                  <div
                    key={doc.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col gap-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={doc.avatarUrl}
                        alt={doc.name}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-lg object-cover bg-slate-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {doc.name}
                        </p>
                        <p className="text-xs text-teal-700 truncate">{doc.specialty}</p>
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 font-mono tabular-nums pt-1 border-t border-slate-200/70">
                      {doc.startHour}–{doc.endHour} ·{' '}
                      {doc.workingDays.length === 5
                        ? 'Mon–Fri'
                        : doc.workingDays.includes(3)
                          ? 'Mon / Wed / Fri'
                          : 'Tue / Thu'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Right: Sign In Form & Demo Accounts */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              Sign in to ShifaCare
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Use your patient, reception, or doctor credentials below.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="bilal@shifacare.example"
                    className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* Quick Demo Account Selector */}
          <div className="mt-8 pt-6 border-t border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold text-slate-700">
                One-Click Demo Sign In
              </h3>
              <span className="text-xs text-slate-500 font-mono">
                Password: Demo123!
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DEMO_USERS.map((u) => (
                <button
                  key={u.email}
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoSignIn(u.email)}
                  className="text-left p-2.5 rounded-xl border border-slate-200 hover:border-teal-500 hover:bg-teal-50/40 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {u.name}
                    </span>
                    <span className="text-[11px] font-medium text-teal-700 shrink-0">
                      {u.role}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                    {u.note}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
