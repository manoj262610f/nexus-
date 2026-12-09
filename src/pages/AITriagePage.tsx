import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  LogIn,
  Play,
  ShieldAlert,
  Sparkles,
  Ticket as TicketIcon,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { formatFirebaseAuthError } from '../firebase/authError';
import { useFirebase } from '../firebase/FirebaseProvider';
import { nexusApi } from '../services/api';
import type { NavTab } from '../types/nav';
import type { AITriageResult, EscalationLevel, Incident, RunbookRecord } from '../types/nexus';
import { formatTimestamp, priorityTextClass, severityTextClass } from '../utils/format';

function escalationDisplay(level?: EscalationLevel): { label: string; colorClass: string } {
  if (level === 'L3_SERVICE_OWNER') return { label: 'L3 — Service Owner Escalation', colorClass: 'text-rose-400' };
  if (level === 'L1_MONITOR') return { label: 'L1 — Monitor & Observe', colorClass: 'text-emerald-400' };
  return { label: 'L2 — SRE On-Call Verification', colorClass: 'text-amber-300' };
}

interface AITriagePageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

export function AITriagePage({
  operatorName,
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
  onToast,
  onDataChanged,
}: AITriagePageProps) {
  const { isDemoMode } = useOperatingMode();
  const { user, authReady, authBusy, signInWithGoogle } = useFirebase();
  const [triageResults, setTriageResults] = useState<AITriageResult[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [runbooks, setRunbooks] = useState<RunbookRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});

  const liveAuthBlocked = !isDemoMode && authReady && !user;
  const targetIncidentId = selectedIncidentId || incidents[0]?.id || '';

  const loadTriageData = useCallback(async () => {
    if (!isDemoMode && !authReady) {
      return;
    }
    if (!isDemoMode && !user) {
      setTriageResults([]);
      setIncidents([]);
      setRunbooks([]);
      setErrorMsg(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await nexusApi.listTriage();
      setTriageResults(res.triageResults);
      setIncidents(res.incidents);
      setRunbooks(res.runbooks);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load AI Triage Center.';
      setErrorMsg(msg);
      onToast('error', 'Failed to load AI Triage Center', msg);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, authReady, user, onToast]);

  useEffect(() => {
    void loadTriageData();
  }, [loadTriageData, isDemoMode, authReady, user?.uid, user?.emailVerified]);

  useEffect(() => {
    if (!selectedIncidentId && incidents[0]) {
      onSelectIncident(incidents[0].id);
    }
  }, [selectedIncidentId, incidents, onSelectIncident]);

  const handleLiveSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      onToast('error', formatted.title, formatted.message);
    }
  };

  const handleRunTriage = async (useDemoFallback: boolean) => {
    if (!targetIncidentId || running) return;
    if (!isDemoMode && !user) {
      onToast('warning', 'Sign in required', 'Sign in with an authorized Google operator account to run LIVE MODE triage.');
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await nexusApi.runTriage(targetIncidentId, operatorName, useDemoFallback);
      onToast(
        res.engine === 'Gemini' ? 'success' : 'info',
        `AI Triage Completed (${res.engine})`,
        `${res.triage.category} · ${res.triage.priority} · ${res.triage.confidenceScore}% confidence`
      );
      await loadTriageData();
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Triage failed.';
      setErrorMsg(msg);
      onToast('error', useDemoFallback ? 'Demo Triage Failed' : 'Gemini Triage Unavailable', msg);
    } finally {
      setRunning(false);
    }
  };

  const handleAutoProcess = async () => {
    if (!isDemoMode && !user) {
      onToast('warning', 'Sign in required', 'Sign in with an authorized Google operator account to auto-triage LIVE MODE incidents.');
      return;
    }
    setAutoRunning(true);
    setErrorMsg(null);
    try {
      const res = await nexusApi.autoProcessTriage(operatorName);
      onToast(
        res.processedCount > 0 ? 'success' : 'info',
        res.processedCount > 0
          ? `Auto-Triaged ${res.processedCount} Open Incident(s)`
          : 'No Untriaged Open Incidents Pending',
        res.processedCount > 0
          ? res.processed.map((p) => `${p.incidentId} -> ${p.ticketId}`).join(', ')
          : 'All current open incidents already have triage classifications.'
      );
      await loadTriageData();
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto-triage batch failed.';
      setErrorMsg(msg);
      onToast('error', 'Auto-triage batch failed', msg);
    } finally {
      setAutoRunning(false);
    }
  };

  const activeTriage = triageResults.find((t) => t.incidentId === targetIncidentId) || triageResults[0] || null;
  const matchedRunbook = activeTriage?.recommendedRunbookId
    ? runbooks.find((r) => r.id === activeTriage.recommendedRunbookId) || null
    : null;

  return (
    <div className="space-y-5">
      {/* Header Control Card */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-violet-400">
              <Brain className="w-4 h-4" />
              <span>AI TRIAGE CENTER · AUTOMATED CLASSIFICATION &amp; IMPACT SCORING</span>
            </div>
            <h2 className="text-lg font-semibold text-white mt-1">
              AI-Powered Incident Triage &amp; Priority Assignment
            </h2>
            <p className="text-xs text-slate-400">
              Classifies incoming incidents by category, severity, SLA priority, business impact, evidence summary, and next action.
            </p>
          </div>

          <button
            type="button"
            disabled={autoRunning || liveAuthBlocked}
            onClick={() => void handleAutoProcess()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 whitespace-nowrap disabled:opacity-50 shrink-0"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{autoRunning ? 'Auto-Processing...' : 'Auto-Triage New Open Incidents'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-800/80 items-end text-xs">
          <div className="md:col-span-6">
            <label className="block text-slate-400 mb-1">Target Incident for Triage</label>
            <select
              value={targetIncidentId}
              disabled={liveAuthBlocked}
              onChange={(e) => {
                setErrorMsg(null);
                onSelectIncident(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100 disabled:opacity-50"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} [{inc.severity}] — {inc.title}
                </option>
              ))}
            </select>
          </div>

          <div className={isDemoMode ? 'md:col-span-6' : 'md:col-span-3'}>
            {isDemoMode ? (
              <button
                type="button"
                disabled={running || !targetIncidentId}
                onClick={() => void handleRunTriage(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{running ? 'Running Simulated Triage...' : 'Run Demo Triage (Simulated)'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={running || !targetIncidentId || liveAuthBlocked}
                onClick={() => void handleRunTriage(false)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-medium disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{running ? 'Running...' : 'Run Gemini Triage'}</span>
              </button>
            )}
          </div>

          {!isDemoMode && (
            <div className="md:col-span-3">
              <button
                type="button"
                disabled={running || !targetIncidentId || liveAuthBlocked}
                onClick={() => void handleRunTriage(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200 font-medium disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>Run Demo Triage</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Explicit Sign-In Gate in LIVE MODE */}
      {liveAuthBlocked && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Google Sign-In Required for LIVE MODE AI Triage</p>
              <p className="text-amber-200/85 mt-0.5">
                Sign in with an authorized Google administrator account to read Cloud Firestore runbooks and run Gemini AI Triage. Switch to DEMO MODE to test locally without credentials.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void handleLiveSignIn()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
          </button>
        </div>
      )}

      {/* Explicit Error Banner with Demo Triage Option */}
      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Gemini Triage Unavailable</p>
              <p className="text-rose-200/85 mt-0.5">{errorMsg}</p>
            </div>
          </div>
          {targetIncidentId && !liveAuthBlocked && (
            <button
              type="button"
              onClick={() => void handleRunTriage(true)}
              className="px-3 py-1.5 rounded-lg border border-slate-600 bg-[#070B14] hover:bg-slate-800 text-slate-200 whitespace-nowrap shrink-0"
            >
              Run Demo Triage
            </button>
          )}
        </div>
      )}

      {/* Active Triage Card */}
      {loading ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-center text-xs text-slate-400">
          Loading AI triage records...
        </div>
      ) : activeTriage ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
                  <span className="text-cyan-400">{activeTriage.id}</span>
                  <span>·</span>
                  <span>{activeTriage.incidentId}</span>
                  <span>·</span>
                  <span className={activeTriage.provider === 'GEMINI' ? 'text-emerald-400' : 'text-amber-300'}>
                    {activeTriage.provider === 'GEMINI' ? 'GEMINI AI' : 'DETERMINISTIC DEMO ANALYZER'}
                  </span>
                  {activeTriage.autoProcessed && (
                    <>
                      <span>·</span>
                      <span className="text-cyan-300">AUTO-PROCESSED</span>
                    </>
                  )}
                </div>
                <h3 className="text-base font-semibold text-white mt-1">{activeTriage.detectedIssue}</h3>
              </div>

              <div className="text-right">
                <span className="text-[11px] text-slate-400 block">Confidence Score</span>
                <span className="font-mono text-lg font-bold tabular-nums text-emerald-400">
                  {activeTriage.confidenceScore}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs">
              <div>
                <span className="text-slate-500 block">Incident Category</span>
                <span className="font-mono text-white font-medium">{activeTriage.category}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Severity</span>
                <span className={`font-semibold ${severityTextClass(activeTriage.severity)}`}>
                  {activeTriage.severity}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Ticket Priority</span>
                <span className={`font-mono font-bold ${priorityTextClass(activeTriage.priority)}`}>
                  {activeTriage.priority}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Primary Service</span>
                <span className="font-mono text-cyan-300">{activeTriage.affectedService}</span>
              </div>
              {(activeTriage.slaTarget || activeTriage.slaUrgency) && (
                <>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">SLA Target</span>
                    <span className="font-mono text-slate-200">{activeTriage.slaTarget || 'Standard SLA'}</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">SLA Urgency</span>
                    <span className="font-mono text-amber-300">{activeTriage.slaUrgency || 'HIGH_URGENCY'}</span>
                  </div>
                </>
              )}
              {activeTriage.affectedServices && activeTriage.affectedServices.length > 0 && (
                <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-800/70">
                  <span className="text-slate-500 block mb-1">Impacted &amp; Upstream QBite Services</span>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                    {activeTriage.affectedServices.map((svc) => (
                      <span key={svc} className="px-2 py-0.5 rounded border border-slate-700 bg-[#0B1220] text-cyan-300">
                        {svc}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1">
                <span className="text-amber-300 font-semibold block">QBite Business Impact</span>
                <p className="text-slate-200 leading-relaxed">{activeTriage.businessImpact}</p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1">
                <span className="text-cyan-300 font-semibold block">Evidence Summary</span>
                <p className="text-slate-300 leading-relaxed">{activeTriage.evidenceSummary}</p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-300 font-semibold flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    <span>Recommended Escalation Tier</span>
                  </span>
                  <span className={`font-mono font-semibold ${escalationDisplay(activeTriage.escalationLevel).colorClass}`}>
                    {escalationDisplay(activeTriage.escalationLevel).label}
                  </span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  {activeTriage.escalationReason || 'Escalate through L2 SRE workflow before executing simulation recovery.'}
                </p>
              </div>

              {activeTriage.troubleshootingSteps && activeTriage.troubleshootingSteps.length > 0 && (
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                  <span className="text-slate-200 font-semibold block">
                    Actionable Troubleshooting Checklist ({activeTriage.troubleshootingSteps.length})
                  </span>
                  <div className="space-y-1.5">
                    {activeTriage.troubleshootingSteps.map((step, idx) => {
                      const stepKey = `${activeTriage.id}-${idx}`;
                      const checked = Boolean(checkedSteps[stepKey]);
                      return (
                        <label
                          key={stepKey}
                          className="flex items-start gap-2.5 cursor-pointer text-slate-300 hover:text-white"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCheckedSteps((prev) => ({ ...prev, [stepKey]: e.target.checked }))
                            }
                            className="mt-0.5 rounded border-slate-600 bg-[#0B1220]"
                          />
                          <span className={checked ? 'line-through text-slate-500' : ''}>{step}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <span className="text-emerald-400 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Recommended Next Action</span>
                  </span>
                  <p className="text-slate-200">{activeTriage.recommendedNextAction}</p>
                  {matchedRunbook && (
                    <p className="font-mono text-[11px] text-violet-300">
                      Matched Library Runbook: {matchedRunbook.id} — {matchedRunbook.name}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('tickets', activeTriage.incidentId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-slate-200"
                  >
                    <TicketIcon className="w-3.5 h-3.5 text-cyan-400" />
                    <span>IT Ticket</span>
                  </button>
                  {matchedRunbook && (
                    <button
                      type="button"
                      onClick={() => onNavigate('runbooks')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-slate-200"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-violet-400" />
                      <span>View Runbook</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', activeTriage.incidentId)}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    Continue Investigation
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Recent Triage Classifications */}
          <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Recent Triage Evaluations ({triageResults.length})</h3>
            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {triageResults.map((tri) => {
                const selected = tri.id === activeTriage.id;
                return (
                  <button
                    key={tri.id}
                    type="button"
                    onClick={() => onSelectIncident(tri.incidentId)}
                    className={`w-full text-left rounded-lg border p-3 text-xs transition-colors ${
                      selected
                        ? 'border-violet-500/50 bg-violet-500/10'
                        : 'border-slate-800 bg-[#070B14] hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-cyan-400">{tri.incidentId}</span>
                      <span className={priorityTextClass(tri.priority)}>{tri.priority} · {tri.confidenceScore}%</span>
                    </div>
                    <p className="text-slate-200 font-medium mt-1 line-clamp-2">{tri.detectedIssue}</p>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1.5 font-mono">
                      <span>{tri.affectedService}</span>
                      <span>{formatTimestamp(tri.createdAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-xs text-slate-400">
          Select an incident above and run AI Triage to generate classification, business impact, and runbook matching.
        </div>
      )}
    </div>
  );
}
