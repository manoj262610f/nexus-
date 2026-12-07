import { ArrowRight, Building2, Cloud, Database, FlaskConical, LogIn, Play, Radio, ShieldCheck, Terminal, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { formatFirebaseAuthError } from '../firebase/authError';
import { useFirebase } from '../firebase/FirebaseProvider';

import { resolveEffectiveAiDiagnostics } from './AiDiagnosticsPanel';
import type { HealthCheckReport } from '../types/nexus';

interface EntryScreenProps {
  storageMode: 'FIRESTORE' | 'DEMO_ADAPTER';
  geminiConfigured: boolean;
  health?: HealthCheckReport | null;
  onEnter: (operatorName: string, startMissionMode: boolean) => void;
}

export function EntryScreen({ storageMode, geminiConfigured, health = null, onEnter }: EntryScreenProps) {
  const { user, authBusy, firestoreOnline, metadata, signInWithGoogle, signOutUser } = useFirebase();
  const { mode, setMode, isDemoMode } = useOperatingMode();
  const [operatorName, setOperatorName] = useState('Alex Rivera (Demo SRE Lead)');
  const [authError, setAuthError] = useState<string | null>(null);
  const aiDiag = resolveEffectiveAiDiagnostics(health, isDemoMode);
  const liveConnected = !isDemoMode && (aiDiag.connectionState === 'CONNECTED' || (geminiConfigured && aiDiag.status !== 'ERROR' && aiDiag.status !== 'NOT_CONFIGURED'));

  const effectiveOperator = user?.displayName || operatorName;

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const signedIn = await signInWithGoogle();
      if (signedIn?.displayName) {
        setOperatorName(signedIn.displayName);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err).message);
    }
  };

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-center px-6 py-12">
      <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-cyan-400 tracking-wide">
            <ShieldCheck className="w-4 h-4" />
            <span>QBite – SVCE Smart Cafe Operations Platform</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {isDemoMode ? 'DEMO MODE (Standalone Simulation)' : storageMode === 'FIRESTORE' ? 'LIVE MODE (Firestore)' : 'LIVE MODE'}
            </span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
            NEXUS AI
            <span className="block text-lg sm:text-2xl font-medium text-slate-300 mt-2">
              Autonomous Enterprise Operations Intelligence
            </span>
          </h1>

          <p className="text-xs font-mono tracking-widest uppercase text-cyan-400">
            Detect · Understand · Decide · Recover · Verify
          </p>

          <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl">
            Enterprise IT incident intelligence platform demonstrated on{' '}
            <span className="text-slate-200 font-medium">QBite – SVCE Smart Cafe</span>. Monitor 9 interconnected
            services, inject 7 realistic cafeteria outages, triage with simulated AI, enforce human approvals, and verify
            recovery end-to-end.
          </p>

          <div className="rounded-lg border border-amber-500/30 bg-[#0B1220] p-4 flex items-start gap-3">
            <Building2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-medium text-white">Mode Isolation &amp; Live Infrastructure Protection</p>
              <p className="text-slate-400">
                <strong className="text-cyan-300">Demo Mode</strong> runs 100% locally in a deterministic sandbox with zero
                external Firebase or Gemini calls. <strong className="text-emerald-300">Live Mode</strong> preserves real
                connectors for <span className="font-mono text-cyan-300">{metadata.firestoreDatabaseId}</span>, Gemini API,
                and QBite telemetry when external credentials are connected.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
            <div>
              <p className="text-xs font-medium text-slate-400">9-Service QBite Twins</p>
              <p className="text-sm text-slate-200 mt-1">12 live telemetry metrics + dependency cascade simulation</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Human Approval Gate</p>
              <p className="text-sm text-slate-200 mt-1">SHA-256 plan hash validation &amp; rejection enforcement</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Verified Recovery</p>
              <p className="text-sm text-slate-200 mt-1">Step-by-step execution &amp; before/after health proof</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 sm:p-8 space-y-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-mono text-violet-400 mb-1">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>PRIMARY ENTERPRISE · QBITE SVCE</span>
              </div>
              <h2 className="text-lg font-semibold text-white">Intelligence Command Centre</h2>
              <p className="text-xs text-slate-400 mt-1">
                Choose your operating mode and enter the 23-module operations workspace.
              </p>
            </div>

            {/* Mode Selector */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-300">Operating Mode</span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMode('DEMO')}
                  className={`text-left rounded-lg border p-3 transition-colors ${
                    mode === 'DEMO'
                      ? 'border-cyan-500 bg-cyan-500/10 text-white'
                      : 'border-slate-800 bg-[#070B14] text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <FlaskConical className="w-3.5 h-3.5 text-cyan-400" />
                    <span>DEMO MODE</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">Offline simulation · No keys required</p>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('LIVE')}
                  className={`text-left rounded-lg border p-3 transition-colors ${
                    mode === 'LIVE'
                      ? 'border-emerald-500 bg-emerald-500/10 text-white'
                      : 'border-slate-800 bg-[#070B14] text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    <span>LIVE MODE</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">Real Firebase · Gemini · QBite</p>
                </button>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="operator-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Operator Identity
                </label>
                <input
                  id="operator-name"
                  type="text"
                  value={effectiveOperator}
                  onChange={(e) => setOperatorName(e.target.value)}
                  disabled={Boolean(user) && !isDemoMode}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 disabled:opacity-75"
                  placeholder="Enter operator name"
                />
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Active Engine</span>
                  <span className={`font-mono ${isDemoMode ? 'text-cyan-400' : 'text-emerald-400'}`}>
                    {isDemoMode ? 'Deterministic Sandbox v2' : 'Live Integration Stack'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Datastore</span>
                  <span className="font-mono text-slate-200 flex items-center gap-1">
                    <Database className="w-3 h-3 text-slate-400" />
                    {isDemoMode
                      ? 'Local Demo Store (Isolated)'
                      : storageMode === 'FIRESTORE'
                        ? `Firestore (${metadata.firestoreDatabaseId})`
                        : 'Backend Unavailable'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">AI Intelligence</span>
                  <span
                    className={`font-mono ${
                      isDemoMode
                        ? 'text-cyan-400'
                        : liveConnected
                          ? 'text-emerald-400'
                          : aiDiag.connectionState === 'ERROR'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                    }`}
                  >
                    {isDemoMode
                      ? 'SIMULATED AI CONNECTED'
                      : liveConnected
                        ? 'CONNECTED (Gemini)'
                        : aiDiag.connectionState}
                  </span>
                </div>
                {!isDemoMode && (
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="text-slate-400">Firebase Auth</span>
                    <span className={`font-mono ${user ? 'text-emerald-400' : firestoreOnline === false ? 'text-rose-400' : 'text-amber-300'}`}>
                      {user ? user.email || 'Signed In' : 'Sign-in Required for Live'}
                    </span>
                  </div>
                )}
              </div>

              {authError && (
                <p className="text-xs text-rose-400 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2">
                  {authError}
                </p>
              )}
            </div>

            <div className="space-y-3 pt-1">
              {!isDemoMode && !user && (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-sm font-medium text-cyan-200 transition-colors disabled:opacity-50"
                >
                  <LogIn className="w-4 h-4 text-cyan-400" />
                  <span>{authBusy ? 'Connecting Google Account...' : 'Sign in with Google (Live Mode)'}</span>
                </button>
              )}

              {!isDemoMode && user && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs">
                  <span className="flex items-center gap-2 text-emerald-200 truncate">
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{user.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="text-slate-300 hover:text-white underline shrink-0 ml-2"
                  >
                    Sign out
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onEnter(effectiveOperator.trim() || 'Alex Rivera (Demo SRE Lead)', false)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
              >
                <Terminal className="w-4 h-4" />
                <span>{isDemoMode ? 'Enter Demo Command Center' : 'Enter Live Command Center'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onEnter(effectiveOperator.trim() || 'Alex Rivera (Demo SRE Lead)', true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-sm font-medium text-violet-200 transition-colors"
              >
                <Play className="w-4 h-4 text-violet-400" />
                <span>Launch Mission Mode</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
