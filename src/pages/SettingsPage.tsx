import { Activity, Cloud, LogIn, LogOut, Play, PlugZap, RotateCcw, ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { AiDiagnosticsPanel, resolveEffectiveAiDiagnostics } from '../components/AiDiagnosticsPanel';
import { ConfirmModal } from '../components/ConfirmModal';
import { useOperatingMode } from '../context/OperatingModeContext';
import { formatFirebaseAuthError } from '../firebase/authError';
import { useFirebase } from '../firebase/FirebaseProvider';
import { nexusApi } from '../services/api';
import type { AiDiagnosticsReport, HealthCheckReport } from '../types/nexus';
import type { NavTab } from '../types/nav';

interface SettingsPageProps {
  operatorName: string;
  onChangeOperator: (name: string) => void;
  health: HealthCheckReport | null;
  onAiDiagnosticsUpdated?: (aiDiagnostics: AiDiagnosticsReport, gemini: HealthCheckReport['gemini']) => void;
  onNavigate: (tab: NavTab) => void;
  onLaunchMissionMode: (incidentId: string) => void;
  onDemoResetComplete: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const DEMO_OPERATORS = [
  'Alex Rivera (Demo SRE Lead)',
  'Priya Nair (Demo Incident Commander)',
  'Jordan Vance (Demo Platform Engineer)',
];

export function SettingsPage({
  operatorName,
  onChangeOperator,
  health,
  onAiDiagnosticsUpdated,
  onNavigate,
  onLaunchMissionMode,
  onDemoResetComplete,
  onToast,
}: SettingsPageProps) {
  const { isDemoMode, mode, setMode } = useOperatingMode();
  const aiDiag = resolveEffectiveAiDiagnostics(health, isDemoMode);
  const {
    user,
    diagnosticUser,
    authBusy,
    firestoreOnline,
    readinessReport,
    readinessBusy,
    metadata,
    watchlist,
    signInWithGoogle,
    signInForDiagnosticOnly,
    signOutUser,
    signOutDiagnosticUser,
    runReadOnlyDiagnostic,
  } = useFirebase();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [authErrorBanner, setAuthErrorBanner] = useState<{ title: string; message: string } | null>(null);

  const handleReset = async () => {
    setResetting(true);
    try {
      await nexusApi.resetDemoData(operatorName);
      setConfirmOpen(false);
      onToast(
        'success',
        'Demo Dataset Reset',
        'Restored all QBite – SVCE Smart Cafe (INC-QB001..INC-QB008) scenarios cleanly.'
      );
      onDemoResetComplete();
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  const handleScenarioReset = async (scenarioId: string) => {
    try {
      const res = scenarioId.startsWith('INC-QB')
        ? await nexusApi.resetQBiteScenario(scenarioId, operatorName)
        : await nexusApi.resetScenario(scenarioId, operatorName);
      onToast('success', `${scenarioId} Reset`, res.message);
      onDemoResetComplete();
    } catch (err) {
      onToast('error', 'Scenario reset failed', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Platform &amp; Simulation Configuration</h2>
            <p className="text-xs text-slate-400">
              QBite – SVCE Smart Cafe synthetic environment configuration, server diagnostics, and integration readiness.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('integration')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs text-amber-200"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>QBite Integration</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('health')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-cyan-300"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>System Diagnostics</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
            <span className="text-slate-400">Operating Mode</span>
            <p className={`font-mono text-sm font-semibold ${isDemoMode ? 'text-amber-300' : 'text-emerald-400'}`}>
              {mode} MODE
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMode('DEMO')}
                className={`px-2 py-1 rounded border font-mono text-[11px] ${
                  isDemoMode ? 'border-amber-500/60 bg-amber-500/15 text-amber-200' : 'border-slate-700 text-slate-400'
                }`}
              >
                DEMO
              </button>
              <button
                type="button"
                onClick={() => setMode('LIVE')}
                className={`px-2 py-1 rounded border font-mono text-[11px] ${
                  !isDemoMode ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 text-slate-400'
                }`}
              >
                LIVE
              </button>
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
            <span className="text-slate-400">Active Persistence Layer</span>
            <p className="font-mono text-sm text-cyan-400">{health?.database.engine || 'Demo Adapter'}</p>
            <p className="text-slate-400">{health?.database.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
            <span className="text-slate-400">AI Intelligence Engine</span>
            <p className="font-mono text-sm text-white">{aiDiag.modelConfigured}</p>
            <p className="text-slate-400">
              Status:{' '}
              <span
                className={
                  aiDiag.connectionState === 'CONNECTED'
                    ? 'text-emerald-400 font-semibold'
                    : aiDiag.connectionState === 'SIMULATED AI CONNECTED'
                      ? 'text-cyan-400 font-semibold'
                      : aiDiag.connectionState === 'ERROR'
                        ? 'text-rose-400 font-semibold'
                        : 'text-amber-400 font-semibold'
                }
              >
                {aiDiag.connectionState}
              </span>{' '}
              — {isDemoMode ? 'Local deterministic simulation.' : 'Keys stay strictly server-side.'}
            </p>
          </div>
        </div>
      </div>

      <AiDiagnosticsPanel
        health={health}
        onDiagnosticsUpdated={onAiDiagnosticsUpdated}
        onToast={onToast}
      />

      {/* Firebase Auth & Firestore Cloud Sync */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Cloud className="w-4 h-4 text-cyan-400" />
              <span>Firebase Authentication &amp; Firestore Sync</span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Project <span className="font-mono text-slate-300">{metadata.projectId}</span> · Database{' '}
              <span className="font-mono text-slate-300">{metadata.firestoreDatabaseId}</span>
            </p>
          </div>
          {!user ? (
            <button
              type="button"
              disabled={authBusy || isDemoMode}
              onClick={() => {
                setAuthErrorBanner(null);
                void signInWithGoogle()
                  .then((u) => {
                    if (u) {
                      onChangeOperator(u.displayName || u.email || operatorName);
                      onToast('success', 'Signed in with Google', u.email || undefined);
                    }
                  })
                  .catch((err) => {
                    const formatted = formatFirebaseAuthError(err);
                    setAuthErrorBanner({ title: formatted.title, message: formatted.message });
                    onToast('error', formatted.title, formatted.message);
                  });
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>
                {isDemoMode
                  ? 'Firebase Auth Disabled (Demo Mode)'
                  : authBusy
                    ? 'Connecting...'
                    : 'Sign in with Google'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => {
                setAuthErrorBanner(null);
                void signOutUser().then(() => onToast('info', 'Signed out of Google'));
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out ({user.email})</span>
            </button>
          )}
        </div>

        {authErrorBanner && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold text-rose-100">{authErrorBanner.title}</p>
              <p className="text-rose-200/90 leading-relaxed select-all">{authErrorBanner.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setAuthErrorBanner(null)}
              className="text-[11px] text-rose-200 hover:text-white underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Connection Status</span>
            <p
              className={`font-mono font-semibold ${
                isDemoMode
                  ? 'text-amber-300'
                  : firestoreOnline === true
                    ? 'text-emerald-400'
                    : firestoreOnline === false
                      ? 'text-rose-400'
                      : 'text-slate-400'
              }`}
            >
              {isDemoMode
                ? 'STANDBY (DEMO MODE)'
                : firestoreOnline === true
                  ? 'FIRESTORE ONLINE'
                  : firestoreOnline === false
                    ? 'OFFLINE / CHECK CONFIG'
                    : 'CHECKING...'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Auth State</span>
            <p className={`font-mono font-semibold ${user ? 'text-cyan-400' : 'text-amber-400'}`}>
              {user ? 'GOOGLE VERIFIED' : 'DEMO SESSION ONLY'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Synced Watchlist Notes</span>
            <p className="font-mono font-semibold text-white">{user ? `${watchlist.length} notes` : 'Sign in to sync'}</p>
          </div>
        </div>

        {/* Read-Only Pre-Live Firestore Diagnostic */}
        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-white">
                Read-Only Firestore Readiness Diagnostic (Zero Writes)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Tests authenticated client reachability on <span className="font-mono text-slate-300">{metadata.firestoreDatabaseId}</span> without modifying documents, seeding collections, or enabling LIVE MODE.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isDemoMode && !diagnosticUser && (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => {
                    setAuthErrorBanner(null);
                    void signInForDiagnosticOnly()
                      .then((u) => {
                        if (u) {
                          onToast('info', 'Diagnostic Auth Ready', `Signed in as ${u.email || u.uid} (DEMO MODE preserved).`);
                        }
                      })
                      .catch((err) => {
                        const formatted = formatFirebaseAuthError(err);
                        setAuthErrorBanner({ title: formatted.title, message: formatted.message });
                        onToast('error', formatted.title, formatted.message);
                      });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:border-cyan-500/60 text-xs text-slate-200 disabled:opacity-50"
                >
                  <LogIn className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{authBusy ? 'Connecting...' : 'Sign in (Diagnostic Only)'}</span>
                </button>
              )}
              {isDemoMode && diagnosticUser && (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => {
                    void signOutDiagnosticUser().then(() => onToast('info', 'Diagnostic session signed out'));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-xs text-slate-300 disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out ({diagnosticUser.email})</span>
                </button>
              )}
              <button
                type="button"
                disabled={readinessBusy}
                onClick={() => {
                  void runReadOnlyDiagnostic()
                    .then((rep) => {
                      const ok = rep.overallStatus === 'ok' || rep.overallStatus === 'missing-document';
                      onToast(
                        ok ? 'success' : 'warning',
                        `Firestore Readiness: ${rep.overallStatus.toUpperCase()}`,
                        rep.summary
                      );
                    })
                    .catch((err) =>
                      onToast('error', 'Read-only diagnostic error', err instanceof Error ? err.message : undefined)
                    );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 disabled:opacity-50"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>{readinessBusy ? 'Testing...' : 'Run Read-Only Diagnostic'}</span>
              </button>
            </div>
          </div>

          {readinessReport && (
            <div className="space-y-2.5 pt-2 border-t border-slate-800/80 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-slate-300">
                  Auth: {readinessReport.auth.signedIn ? `${readinessReport.auth.email || readinessReport.auth.uid} (verified=${String(readinessReport.auth.emailVerified)})` : 'Not signed in'}
                </span>
                <span
                  className={`font-mono font-semibold uppercase ${
                    readinessReport.overallStatus === 'ok' || readinessReport.overallStatus === 'missing-document'
                      ? 'text-emerald-400'
                      : readinessReport.overallStatus === 'unauthenticated'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                  }`}
                >
                  {readinessReport.overallStatus}
                </span>
              </div>
              <p className="text-slate-300">{readinessReport.summary}</p>
              {readinessReport.tokenClaims && (
                <p
                  className={`font-mono text-[11px] ${
                    readinessReport.tokenClaims.allMatch ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  ID Token Claims: iss={readinessReport.tokenClaims.issMatchesProject ? 'OK' : 'MISMATCH'} · aud=
                  {readinessReport.tokenClaims.audMatchesProject ? 'OK' : 'MISMATCH'} · adminEmail=
                  {readinessReport.tokenClaims.emailMatchesAdmin ? 'OK' : 'MISMATCH'} · email_verified=
                  {String(readinessReport.tokenClaims.emailVerified)}
                  {readinessReport.tokenClaims.mismatches.length > 0
                    ? ` (${readinessReport.tokenClaims.mismatches.join('; ')})`
                    : ''}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {readinessReport.probes.map((probe) => (
                  <div key={probe.id} className="rounded border border-slate-800 bg-[#0B1220] p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-200">
                        {probe.operation} {probe.path}
                      </span>
                      <span
                        className={`font-mono text-[10px] uppercase ${
                          probe.status === 'ok' || probe.status === 'missing-document'
                            ? 'text-emerald-400'
                            : probe.status === 'unauthenticated'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {probe.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">{probe.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Demo Operator Switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <UserCheck className="w-4 h-4 text-cyan-400" />
          <span>Demo Operator Identity</span>
        </div>
        <p className="text-xs text-slate-400">
          Used to attribute audit logs, incident notes, and approval signatures during demonstrations.
        </p>
        <div className="flex flex-wrap gap-2">
          {DEMO_OPERATORS.map((op) => (
            <button
              key={op}
              type="button"
              onClick={() => {
                onChangeOperator(op);
                onToast('info', 'Operator switched', op);
              }}
              className={`px-3 py-2 rounded-lg border text-xs transition-colors ${
                operatorName === op
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-[#070B14] text-slate-300 hover:border-slate-500'
              }`}
            >
              {op}
            </button>
          ))}
        </div>
      </div>

      {/* Independent Scenario & Full Reset Controls */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">QBite &amp; Benchmark Scenario Reset Controls</h3>
        <p className="text-xs text-slate-400">
          Restore any individual QBite or legacy benchmark scenario cleanly without affecting other incidents.
        </p>

        <div className="space-y-2">
          <p className="text-[11px] font-mono text-cyan-400">QBite – SVCE Smart Cafe (INC-QB001..INC-QB008)</p>
          <div className="flex flex-wrap gap-2">
            {['INC-QB001', 'INC-QB002', 'INC-QB003', 'INC-QB004', 'INC-QB005', 'INC-QB006', 'INC-QB007', 'INC-QB008'].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void handleScenarioReset(id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-emerald-500/50 text-xs font-mono text-slate-200"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset {id}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-mono text-slate-400">NEXUS MART Legacy Benchmarks (INC-1001..INC-1005)</p>
          <div className="flex flex-wrap gap-2">
            {['INC-1001', 'INC-1002', 'INC-1003', 'INC-1004', 'INC-1005'].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void handleScenarioReset(id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-amber-500/50 text-xs font-mono text-slate-200"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset {id}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => onLaunchMissionMode('INC-QB001')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white"
          >
            <Play className="w-4 h-4" />
            <span>Launch QBite Mission Mode</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset All Demo Data</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3 text-xs">
        <div className="flex items-center gap-2 text-emerald-400 font-semibold">
          <ShieldCheck className="w-4 h-4" />
          <span>Active Security &amp; Operational Safeguards</span>
        </div>
        <ul className="space-y-1.5 text-slate-300 list-disc pl-5">
          <li>NEXUS Firebase Auth &amp; Cloud Watchlist use an isolated database; live QBite production mutations remain disabled and simulated.</li>
          <li>Diagnostic logs are quarantined inside untrusted telemetry delimiters to mitigate prompt injection.</li>
          <li>Server-side authorization validates approval status, expiration, and SHA-256 plan hash integrity.</li>
          <li>Duplicate execution prevention blocks re-running an already executed recovery plan.</li>
        </ul>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Reset All Demo Data?"
        description="This will replace all current incidents, uploaded logs, investigations, approvals, and simulated executions with the baseline QBite – SVCE Smart Cafe and NEXUS benchmark scenarios."
        confirmLabel="Reset Demo Data"
        destructive
        busy={resetting}
        onConfirm={handleReset}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
