import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  FlaskConical,
  GitBranch,
  Pause,
  Play,
  PlugZap,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ToastMessage } from '../components/Toast';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type {
  ApprovalRecord,
  EnterpriseSnapshot,
  ExecutionRecord,
  IncidentAnalysisData,
  IncidentDetailBundle,
  InvestigationRecord,
  RecoveryPlan,
  RunbookRecommendation,
  SimulatedOrderFlowStep,
  SimulationStreamEvent,
} from '../types/nexus';
import {
  approvalStatusLabel,
  formatPreciseTimestamp,
  logSeveritySurfaceClass,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
  statusLabel,
  ticketStatusLabel,
  ticketStatusTextClass,
  verificationOutcomeTextClass,
  workflowStatusTextClass,
} from '../utils/format';

interface MissionModeViewProps {
  initialIncidentId: string;
  operatorName: string;
  enterprise: EnterpriseSnapshot | null;
  onExit: () => void;
  onRefreshShell: () => Promise<void>;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

const MISSION_STEPS = [
  '1. QBite Context',
  '2. 9 Services',
  '3. Inject Fault',
  '4. Degraded State',
  '5. Telemetry/Logs',
  '6. AI Investigation',
  '7. Root-Cause',
  '8. Correlations',
  '9. Recovery Plan',
  '10. Human Approval',
  '11. Execution',
  '12. Before/After',
  '13. Audit Trail',
  '14. Readiness',
];

const ALL_WALKTHROUGH_IDS = [
  'INC-QB001',
  'INC-QB002',
  'INC-QB003',
  'INC-QB004',
  'INC-QB005',
  'INC-QB006',
  'INC-QB007',
  'INC-QB008',
  'INC-1001',
  'INC-1002',
  'INC-1003',
  'INC-1004',
  'INC-1005',
];

export function MissionModeView({
  initialIncidentId,
  operatorName,
  enterprise,
  onExit,
  onRefreshShell,
  onToast,
}: MissionModeViewProps) {
  const { isDemoMode, setMode } = useOperatingMode();
  const defaultId = initialIncidentId || 'INC-QB001';
  const [scenarioId, setScenarioId] = useState(defaultId);
  const [stepIndex, setStepIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [bundle, setBundle] = useState<IncidentDetailBundle | null>(null);
  const [analysisData, setAnalysisData] = useState<IncidentAnalysisData | null>(null);
  const [recommendation, setRecommendation] = useState<RunbookRecommendation | null>(null);
  const [orderFlowSteps, setOrderFlowSteps] = useState<SimulatedOrderFlowStep[]>([]);
  const [incidentStreamLogs, setIncidentStreamLogs] = useState<SimulationStreamEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isQBiteScenario = scenarioId.startsWith('INC-QB');
  const isCustomLiveScenario = !ALL_WALKTHROUGH_IDS.includes(scenarioId);

  const loadBundle = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [data, analysis, recRes, streamRes] = await Promise.all([
        nexusApi.getIncidentDetail(scenarioId),
        nexusApi.getAnalysis(scenarioId).catch(() => null),
        nexusApi.recommendRunbook(scenarioId).catch(() => null),
        nexusApi.listEventLogs({ incidentId: scenarioId, limit: 40 }).catch(() => ({ logs: [] as SimulationStreamEvent[] })),
      ]);
      setBundle(data);
      setAnalysisData(analysis);
      setRecommendation(recRes?.recommendation ?? null);
      setIncidentStreamLogs(streamRes.logs);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err instanceof Error
            ? err.message
            : 'Scenario record unavailable.'
          : isDemoMode
            ? 'Scenario record not found in Demo Sandbox yet.'
            : 'Scenario record not found in Firestore yet.';
      setBundle(null);
      setAnalysisData(null);
      setRecommendation(null);
      setIncidentStreamLogs([]);
      setLoadError(msg);
      onToast('error', 'Mission Mode failed to load scenario', msg);
    } finally {
      setLoading(false);
    }
  }, [scenarioId, isDemoMode, onToast]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  const latestInv: InvestigationRecord | null = bundle?.investigations?.[0] ?? null;
  const observedEvidence = latestInv?.report?.observedEvidence ?? [];
  const missingInformation = latestInv?.report?.missingInformation ?? [];
  const hypotheses = latestInv?.report?.hypotheses ?? [];
  const latestPlan: RecoveryPlan | null = bundle?.recoveryPlans?.[0] ?? null;
  const latestApproval: ApprovalRecord | null = latestPlan
    ? bundle?.approvals?.find((a) => a.recoveryPlanId === latestPlan.id) ?? null
    : null;
  const latestExecution: ExecutionRecord | null = latestPlan
    ? bundle?.executions?.find((e) => e.recoveryPlanId === latestPlan.id) ?? null
    : null;

  const handleInjectScenario = async () => {
    setBusy(true);
    try {
      if (isQBiteScenario) {
        const res = await nexusApi.injectQBiteScenario(scenarioId, operatorName);
        onToast('warning', `Injected ${scenarioId}`, res.message);
      } else {
        await nexusApi.resetScenario(scenarioId, operatorName);
        onToast('warning', `Activated ${scenarioId}`);
      }
      await Promise.all([loadBundle(), onRefreshShell()]);
    } catch (err) {
      onToast('error', 'Failed to inject scenario', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleRunInvestigation = async (useDemoFallback: boolean) => {
    setBusy(true);
    try {
      await nexusApi.investigateIncident(scenarioId, operatorName, useDemoFallback);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Investigation completed for ${scenarioId}`);
    } catch (err) {
      onToast('error', 'Investigation unavailable', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerLiveDemo = async () => {
    setBusy(true);
    try {
      const res = await nexusApi.triggerLiveDemo(operatorName);
      setOrderFlowSteps(res.simulatedOrderFlow ?? []);
      setScenarioId(res.incident.id);
      setStepIndex(3);
      await nexusApi.runTriage(res.incident.id, operatorName, isDemoMode);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast(
        'success',
        isDemoMode ? `Student Order Demo Triggered (${res.incident.id})` : `Live Demo Triggered (${res.incident.id})`,
        `Ticket ${res.ticket.id} created & auto-triaged from simulated student order failure.`
      );
    } catch (err) {
      onToast('error', 'Student Order Demo trigger failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async () => {
    setBusy(true);
    try {
      const rb = recommendation?.preconditionsSatisfied ? recommendation.selectedRunbook : null;
      await nexusApi.createRecoveryPlan(scenarioId, rb?.actionType, operatorName, rb?.id);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast(
        'success',
        `Recovery plan queued for approval (${scenarioId})`,
        rb ? `Linked library runbook ${rb.id}` : undefined
      );
    } catch (err) {
      onToast('error', 'Could not create recovery plan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!latestApproval) return;
    setBusy(true);
    try {
      await nexusApi.approveAction(latestApproval.id, 'Authorized during QBite Mission Mode walkthrough.', operatorName);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Approved ${latestApproval.id}`);
    } catch (err) {
      onToast('error', 'Approval failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleExecute = async () => {
    if (!latestPlan || !latestApproval) return;
    setBusy(true);
    try {
      await nexusApi.executeRecovery(scenarioId, {
        recoveryPlanId: latestPlan.id,
        approvalId: latestApproval.id,
        actor: operatorName,
      });
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Simulated execution & verification finished for ${scenarioId}`);
    } catch (err) {
      onToast('error', 'Execution blocked by guardrail', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleRestartScenario = async () => {
    setBusy(true);
    try {
      if (isQBiteScenario) {
        await nexusApi.resetQBiteScenario(scenarioId, operatorName);
      } else {
        await nexusApi.resetScenario(scenarioId, operatorName);
      }
      setStepIndex(0);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Scenario ${scenarioId} restored cleanly`);
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col">
      {/* Mission Header */}
      <header className="border-b border-slate-800 bg-[#0B1220] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-violet-400 font-semibold">NEXUS MISSION MODE</span>
          <button
            type="button"
            onClick={() => setMode(isDemoMode ? 'LIVE' : 'DEMO')}
            title="Switch Operating Mode (DEMO Sandbox vs LIVE Stack)"
            className={`px-2.5 py-1 rounded border text-[11px] font-mono font-semibold transition-colors ${
              isDemoMode
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            {isDemoMode ? 'DEMO SANDBOX (OFFLINE)' : 'LIVE MODE'}
          </button>
          <span className="text-slate-600" aria-hidden="true">|</span>
          <select
            value={scenarioId}
            onChange={(e) => {
              setScenarioId(e.target.value);
              setStepIndex(0);
            }}
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-1.5 text-xs font-mono text-slate-100"
          >
            {isCustomLiveScenario && (
              <optgroup label="Active Incident">
                <option value={scenarioId}>
                  {scenarioId} ({isDemoMode ? 'Active Demo Incident' : 'Active / Firestore Incident'})
                </option>
              </optgroup>
            )}
            <optgroup label="QBite – SVCE Smart Cafe (Primary)">
              {['INC-QB001', 'INC-QB002', 'INC-QB003', 'INC-QB004', 'INC-QB005', 'INC-QB006', 'INC-QB007', 'INC-QB008'].map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </optgroup>
            <optgroup label="NEXUS MART Legacy Benchmarks">
              {['INC-1001', 'INC-1002', 'INC-1003', 'INC-1004', 'INC-1005'].map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </optgroup>
          </select>
          <span className="text-xs text-slate-400">
            Step {stepIndex + 1} / {MISSION_STEPS.length}
            {bundle?.ticket && (
              <>
                {' · '}Ticket{' '}
                <span className={`font-mono ${ticketStatusTextClass(bundle.ticket.status)}`}>
                  {bundle.ticket.id} ({ticketStatusLabel(bundle.ticket.status)})
                </span>
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTriggerLiveDemo()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Trigger Student Order Demo</span>
          </button>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
          >
            <Pause className="w-3.5 h-3.5" />
            <span>{paused ? 'Resume' : 'Pause'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRestartScenario()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-amber-500/40 text-slate-200 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isQBiteScenario ? 'Reset Healthy' : 'Restart Scenario'}</span>
          </button>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit Presentation Mode</span>
          </button>
        </div>
      </header>

      {/* Progress Strip */}
      <div className="border-b border-slate-800 bg-[#0B1220]/70 px-6 py-3 overflow-x-auto">
        <div className="max-w-7xl mx-auto grid grid-cols-7 lg:grid-cols-14 gap-1.5">
          {MISSION_STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => !paused && setStepIndex(idx)}
              className={`px-2 py-1.5 rounded text-[10px] font-mono text-left truncate border transition-colors ${
                idx === stepIndex
                  ? 'border-violet-500 bg-violet-500/15 text-violet-200 font-semibold'
                  : idx < stepIndex
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-800 bg-[#070B14] text-slate-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Stage Viewport */}
      <main className="flex-1 p-6 max-w-5xl w-full mx-auto flex flex-col justify-between gap-6">
        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-sm text-slate-400">
            Loading Mission Mode stage...
          </div>
        ) : !bundle ? (
          <div className="rounded-xl border border-amber-500/40 bg-[#0B1220] p-10 text-center space-y-4">
            <FlaskConical className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 className="text-lg font-semibold text-white">
              {isDemoMode
                ? `Scenario ${scenarioId} Is Not Yet Active in Demo Sandbox`
                : `Scenario ${scenarioId} Unavailable in Cloud Firestore (LIVE MODE)`}
            </h2>
            <p className="text-xs text-slate-400 max-w-lg mx-auto">
              {loadError ||
                (isDemoMode
                  ? `No simulated record found for ${scenarioId}. Inject this walkthrough scenario or trigger the Student Order Demo to begin.`
                  : `LIVE MODE could not reach Cloud Firestore for ${scenarioId}. Switch to Offline DEMO MODE to run the complete showcase without external credentials.`)}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs pt-1">
              {!isDemoMode && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMode('DEMO');
                    onToast('info', 'Switched to Offline DEMO MODE', 'Loading local QBite 9-service simulation sandbox.');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Switch to DEMO MODE (Offline)</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInjectScenario()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                <span>{isQBiteScenario ? `Inject ${scenarioId} Fault` : `Activate ${scenarioId} Baseline`}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTriggerLiveDemo()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Trigger Student Order Demo</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadBundle()}
                className="px-4 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200 disabled:opacity-50"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onExit}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
              >
                Exit Presentation Mode
              </button>
            </div>
          </div>
        ) : paused ? (
          <div className="rounded-xl border border-amber-500/40 bg-[#0B1220] p-10 text-center space-y-3">
            <Pause className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 className="text-lg font-semibold text-white">Presentation Paused</h2>
            <p className="text-xs text-slate-400">Click Resume to continue the guided QBite walkthrough.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 space-y-5">
            {stepIndex === 0 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 1 · QBITE ENTERPRISE CONTEXT</div>
                <h2 className="text-xl font-bold text-white">QBite – SVCE Smart Cafe</h2>
                <p className="text-sm text-slate-300">
                  {enterprise?.businessDescription ||
                    'QBite is a smart campus cafeteria platform connecting Students, Kitchen Staff, and Administrators across 9 virtual services.'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  {(enterprise?.businessPersonas || []).map((p) => (
                    <div key={p.persona} className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                      <span className="font-mono text-cyan-400 font-semibold">{p.persona}</span>
                      <p className="text-slate-300">{p.summary}</p>
                      <ul className="text-[11px] text-slate-400 list-disc pl-4 space-y-0.5">
                        {p.workflows.slice(0, 4).map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </>
            )}

            {stepIndex === 1 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 2 · QBITE VIRTUAL INFRASTRUCTURE (9 SERVICES)</div>
                <h2 className="text-xl font-bold text-white">Live Synthetic Telemetry &amp; Workflows</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(enterprise?.services || []).map((svc) => (
                    <div key={svc.id} className={`rounded-lg border p-3.5 text-xs ${serviceHealthBorderClass(svc.healthStatus)}`}>
                      <div className="flex justify-between font-mono">
                        <span className="text-white">{svc.name}</span>
                        <span className={serviceHealthTextClass(svc.healthStatus)}>{svc.healthStatus}</span>
                      </div>
                      <p className="text-slate-400 mt-1">{svc.role}</p>
                      <div className="mt-2 pt-2 border-t border-slate-800/80 flex justify-between font-mono tabular-nums text-[11px] text-slate-300">
                        <span>{svc.responseTimeMs}ms</span>
                        <span>Err {svc.errorRatePercent}%</span>
                        <span>{svc.requestCount} reqs</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {(enterprise?.workflows || []).map((wf) => (
                    <div key={wf.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-white">{wf.name}</span>
                        <span className="block text-[11px] text-slate-400">{wf.persona} · {wf.dependentServices.join(' → ')}</span>
                      </div>
                      <span className={`font-mono text-[11px] font-semibold ${workflowStatusTextClass(wf.status)}`}>
                        {wf.status}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {stepIndex === 2 && (
              <>
                <div className="text-xs font-mono text-rose-400">STAGE 3 · INCIDENT INJECTION LAB TRIGGER</div>
                <h2 className="text-xl font-bold text-white">Inject {scenarioId} into Virtual Infrastructure</h2>
                <p className="text-sm text-slate-300">
                  Trigger <span className="font-mono text-cyan-300">{scenarioId}</span> to simulate service failure,
                  update synthetic latency/error telemetry, disrupt affected QBite workflows, and generate diagnostic logs.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInjectScenario()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <FlaskConical className="w-4 h-4" />
                    <span>{busy ? 'Injecting...' : `Inject ${scenarioId} Fault`}</span>
                  </button>
                  <span className="text-xs font-mono text-slate-400">
                    Current Incident Status: <span className="text-cyan-300">{statusLabel(bundle.incident.status)}</span>
                  </span>
                </div>
              </>
            )}

            {stepIndex === 3 && (
              <>
                <div className="text-xs font-mono text-rose-400">STAGE 4 · SELECTED INCIDENT &amp; DEGRADED TELEMETRY</div>
                <h2 className="text-xl font-bold text-white">
                  {bundle.incident.id}: {bundle.incident.title}
                </h2>
                <p className="text-sm text-slate-300">{bundle.incident.description}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs rounded-lg border border-slate-800 bg-[#070B14] p-4">
                  <div>
                    <span className="text-slate-500 block">Severity</span>
                    <span className={`font-semibold ${severityTextClass(bundle.incident.severity)}`}>
                      {bundle.incident.severity}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Service</span>
                    <span className="font-mono text-white">{bundle.incident.affectedService}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Status</span>
                    <span className="text-cyan-300">{statusLabel(bundle.incident.status)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">HTTP / Latency</span>
                    <span className="font-mono tabular-nums text-rose-300">
                      HTTP {bundle.incident.syntheticTelemetry?.httpCode ?? '—'} ·{' '}
                      {bundle.incident.syntheticTelemetry?.responseTimeMs ?? '—'}ms
                    </span>
                  </div>
                </div>
                {orderFlowSteps.length > 0 && bundle.incident.id === 'INC-QB001' && (
                  <div className="rounded-lg border border-amber-500/30 bg-[#070B14] p-4 space-y-2.5 text-xs">
                    <div className="font-mono text-[11px] text-amber-300 font-semibold">
                      SIMULATED STUDENT ORDER JOURNEY TRACE (LOCAL DEMO ENGINE)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                      {orderFlowSteps.map((st, idx) => (
                        <div
                          key={st.step}
                          className={`rounded border p-2.5 space-y-1 ${
                            st.status === 'FAILED'
                              ? 'border-rose-500/40 bg-rose-500/10'
                              : 'border-emerald-500/30 bg-emerald-500/5'
                          }`}
                        >
                          <div className="flex items-center justify-between font-mono text-[10px]">
                            <span className="text-slate-400">STEP {idx + 1}</span>
                            <span className={st.status === 'FAILED' ? 'text-rose-400 font-semibold' : 'text-emerald-400'}>
                              {st.httpCode || st.status}
                            </span>
                          </div>
                          <div className="font-semibold text-white">{st.step}</div>
                          <div className="font-mono text-[10px] text-cyan-300">{st.service}</div>
                          <div className="text-[11px] text-slate-300">{st.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {stepIndex === 4 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 5 · DIAGNOSTIC EVIDENCE &amp; LOGS</div>
                <h2 className="text-xl font-bold text-white">
                  Live Incident Event Stream ({incidentStreamLogs.length}) &amp; Log Bundles ({bundle.logs.length})
                </h2>

                {incidentStreamLogs.length > 0 ? (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800/70 max-h-60 overflow-y-auto font-mono text-xs">
                    {incidentStreamLogs.map((ev) => (
                      <div key={ev.id} className="px-3.5 py-2 flex flex-wrap items-center gap-2">
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {formatPreciseTimestamp(ev.timestamp)}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${logSeveritySurfaceClass(ev.severity)}`}>
                          {ev.severity}
                        </span>
                        <span className="text-cyan-400 shrink-0">{ev.service}</span>
                        {ev.category && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-slate-400">
                            {ev.category}
                          </span>
                        )}
                        <span className="font-sans text-slate-200 flex-1 min-w-[180px]">{ev.message}</span>
                        {ev.traceId && <span className="text-[10px] text-slate-500">{ev.traceId}</span>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    No synthetic event stream entries recorded for {scenarioId} yet. Inject the fault in Stage 3 to generate a chronological trace.
                  </div>
                )}

                {bundle.logs.length === 0 ? (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs text-slate-400">
                    No raw diagnostic log bundles attached to this incident yet. Telemetry metrics remain available for analysis.
                  </div>
                ) : (
                  bundle.logs.map((log) => (
                    <div key={log.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2 text-xs">
                      <div className="flex justify-between font-mono text-cyan-400">
                        <span>{log.sourceName}</span>
                        <span>{log.entryCount} lines · {log.errorCount} errors</span>
                      </div>
                      <pre className="font-mono text-slate-200 whitespace-pre-wrap">{log.rawContent}</pre>
                    </div>
                  ))
                )}
              </>
            )}

            {stepIndex === 5 && (
              <>
                <div className="text-xs font-mono text-violet-400">STAGE 6 · NEXUS INTELLIGENCE ENGINE</div>
                <h2 className="text-xl font-bold text-white">Run 9-Stage Evidence-Grounded Investigation</h2>
                <p className="text-sm text-slate-300">
                  Run Gemini AI (or the separate Deterministic Demo Analyzer) to produce structured facts, missing
                  evidence flags, business impact, and ranked root-cause hypotheses.
                </p>
                <div className="flex flex-wrap gap-3">
                  {!isDemoMode && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRunInvestigation(false)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{busy ? 'Running...' : 'Run Gemini Investigation'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunInvestigation(true)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium disabled:opacity-50 ${
                      isDemoMode
                        ? 'bg-amber-600 hover:bg-amber-500 text-white'
                        : 'border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200'
                    }`}
                  >
                    <Brain className="w-3.5 h-3.5" />
                    <span>{isDemoMode ? (busy ? 'Running...' : 'Run Simulated Investigation') : 'Run Demo Analyzer'}</span>
                  </button>
                </div>
                {latestInv && (
                  <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-4 text-xs space-y-1.5">
                    <p className="font-mono text-emerald-400">
                      Investigation Complete · {latestInv.id} ({latestInv.engineName})
                    </p>
                    <p className="text-slate-200 font-semibold">
                      {latestInv.report?.primaryRootCause || 'Investigation completed'}
                    </p>
                    {latestInv.report?.firstAbnormalEvent && (
                      <p className="font-mono text-[11px] text-rose-300">
                        First Abnormal Event [{latestInv.report.firstAbnormalEvent.service}]:{' '}
                        {latestInv.report.firstAbnormalEvent.message}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 6 && (
              <>
                <div className="text-xs font-mono text-violet-400">STAGE 7 · ROOT-CAUSE HYPOTHESES &amp; EVIDENCE GAPS</div>
                <h2 className="text-xl font-bold text-white">Observed Facts vs Hypotheses vs Missing Evidence</h2>
                {!latestInv ? (
                  <p className="text-sm text-amber-300">Return to Stage 6 and run an investigation first.</p>
                ) : (
                  <div className="space-y-4 text-xs">
                    {latestInv.report?.firstAbnormalEvent && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 flex flex-wrap items-center gap-2">
                        <span className="font-mono text-rose-300 font-semibold">FIRST ABNORMAL LOG:</span>
                        <span className="font-mono text-cyan-300">{latestInv.report.firstAbnormalEvent.service}</span>
                        <span className="text-slate-100">{latestInv.report.firstAbnormalEvent.message}</span>
                        <span className="text-slate-400 font-mono ml-auto">
                          {formatPreciseTimestamp(latestInv.report.firstAbnormalEvent.timestamp)}
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                        <p className="font-semibold text-emerald-400">Observed Facts ({observedEvidence.length})</p>
                        <ul className="list-disc pl-4 space-y-1 text-slate-300">
                          {observedEvidence.map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                        <p className="font-semibold text-amber-400">Missing Evidence ({missingInformation.length})</p>
                        <ul className="list-disc pl-4 space-y-1 text-slate-300">
                          {missingInformation.map((m, i) => (
                            <li key={i}>{m}</li>
                          ))}
                          {missingInformation.length === 0 && <li>None flagged</li>}
                        </ul>
                      </div>
                    </div>
                    {hypotheses.length > 0 && (
                      <div className="rounded-lg border border-violet-500/30 bg-[#070B14] p-4 space-y-1.5">
                        <span className="font-mono text-violet-300">RANK #1 HYPOTHESIS</span>
                        <p className="text-sm font-semibold text-white">{hypotheses[0].title}</p>
                        <p className="text-slate-300">{hypotheses[0].explanation}</p>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 7 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 8 · RELATED INCIDENTS &amp; CASCADING RISKS</div>
                <h2 className="text-xl font-bold text-white">Dependency Blast Radius &amp; Correlation</h2>
                {analysisData?.correlation ? (
                  <div className="space-y-3 text-xs">
                    <p className="text-amber-300/90">{analysisData.correlation.cautionNote}</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                        <p className="font-semibold text-white flex items-center gap-1.5">
                          <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
                          <span>Potential Cascading Risks ({analysisData.correlation.cascadingRisks.length})</span>
                        </p>
                        {analysisData.correlation.cascadingRisks.map((c, idx) => (
                          <div key={idx} className="border-t border-slate-800 pt-2">
                            <span className="font-mono text-cyan-300">
                              {c.fromService} → {c.toService}
                            </span>
                            <p className="text-slate-400 mt-0.5">{c.detail}</p>
                          </div>
                        ))}
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                        <p className="font-semibold text-white">Related Historical Incidents ({analysisData.correlation.relatedIncidents.length})</p>
                        {analysisData.correlation.relatedIncidents.length === 0 ? (
                          <p className="text-slate-400">No overlapping historical incidents matched.</p>
                        ) : (
                          analysisData.correlation.relatedIncidents.map((r) => (
                            <div key={r.incidentId} className="border-t border-slate-800 pt-2">
                              <span className="font-mono text-cyan-300">{r.incidentId}</span> · {r.affectedService}
                              <p className="text-slate-400 mt-0.5">{r.correlationNote}</p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                    {(latestInv?.report?.correlatedLogEvents?.length || incidentStreamLogs.length > 0) && (
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                        <p className="font-semibold text-white">
                          Correlated Cross-Service Log Events
                        </p>
                        <div className="space-y-1.5 font-mono text-[11px] max-h-40 overflow-y-auto">
                          {(latestInv?.report?.correlatedLogEvents && latestInv.report.correlatedLogEvents.length > 0
                            ? latestInv.report.correlatedLogEvents
                            : incidentStreamLogs.slice(0, 6)
                          ).map((ev, idx) => (
                            <div key={idx} className="flex flex-wrap items-center gap-2 border-t border-slate-800/70 pt-1.5 first:border-0 first:pt-0">
                              <span className="text-slate-500 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] ${logSeveritySurfaceClass(ev.severity)}`}>
                                {ev.severity}
                              </span>
                              <span className="text-cyan-300">{ev.service}</span>
                              <span className="font-sans text-slate-300">{ev.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">Correlation telemetry loaded on investigation completion.</p>
                )}
              </>
            )}

            {stepIndex === 8 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 9 · RUNBOOK MATCH &amp; RECOVERY ORCHESTRATOR</div>
                <h2 className="text-xl font-bold text-white">Select Library Runbook &amp; Queue Recovery Plan</h2>
                {recommendation?.selectedRunbook && (
                  <div className="rounded-lg border border-violet-500/30 bg-[#070B14] p-4 text-xs space-y-1.5">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-violet-300 font-semibold">
                        Matched Runbook: {recommendation.selectedRunbook.id} — {recommendation.selectedRunbook.name}
                      </span>
                      <span className="text-emerald-400">{recommendation.confidenceScore}% match</span>
                    </div>
                    <p className="text-slate-300">{recommendation.explanation}</p>
                    {!recommendation.preconditionsSatisfied && recommendation.blockedReason && (
                      <p className="text-rose-300 font-medium">{recommendation.blockedReason}</p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCreatePlan()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{busy ? 'Generating...' : 'Generate Matched Runbook Plan'}</span>
                </button>
                {latestPlan && (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs space-y-2">
                    <p className="font-mono text-cyan-400">
                      {latestPlan.id} {latestPlan.runbookId ? `· ${latestPlan.runbookId}` : ''} · Risk: {latestPlan.riskLevel}
                    </p>
                    <p className="text-sm font-semibold text-white">{latestPlan.actionName}</p>
                    <p className="text-slate-300">{latestPlan.actionDescription}</p>
                    <p className="text-emerald-300">Expected: {latestPlan.expectedResult}</p>
                    <p className="text-slate-400">Rollback: {latestPlan.rollbackRecommendation}</p>
                  </div>
                )}
              </>
            )}

            {stepIndex === 9 && (
              <>
                <div className="text-xs font-mono text-amber-400">STAGE 10 · HUMAN APPROVAL GATE</div>
                <h2 className="text-xl font-bold text-white">Mandatory Human Sign-Off</h2>
                {!latestApproval ? (
                  <p className="text-sm text-amber-300">Generate a recovery plan in Stage 9 first.</p>
                ) : (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3 text-xs">
                    <div className="flex justify-between">
                      <span className="font-mono text-cyan-400">{latestApproval.id}</span>
                      <span className="font-mono text-amber-300">{approvalStatusLabel(latestApproval.status)}</span>
                    </div>
                    <p className="text-sm font-semibold text-white">{latestApproval.requestedAction}</p>
                    <p className="font-mono text-[11px] text-slate-400">
                      Plan Hash: {latestApproval.planHashAtRequest.slice(0, 24)}…
                    </p>
                    {latestApproval.status === 'PENDING' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprove()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve Recovery Plan</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 10 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 11 · SIMULATED EXECUTION ENGINE</div>
                <h2 className="text-xl font-bold text-white">Execute Approved Simulated Action</h2>
                {!latestPlan || !latestApproval ? (
                  <p className="text-sm text-amber-300">Complete Stages 9 and 10 first.</p>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-300">
                        Plan {latestPlan.id} · Gate {latestApproval.id}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          latestApproval.status === 'APPROVED'
                            ? 'text-emerald-400'
                            : latestApproval.status === 'REJECTED'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        Approval Status: {approvalStatusLabel(latestApproval.status)}
                      </span>
                    </div>
                    {!latestExecution && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleExecute()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{busy ? 'Simulating...' : 'Execute Simulated Recovery'}</span>
                      </button>
                    )}
                    {latestExecution && (
                      <div className="space-y-3">
                        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 font-mono text-xs space-y-1">
                          {latestExecution.executionLogs.map((l, idx) => (
                            <div key={idx} className="text-slate-300">
                              <span className="text-cyan-400">[{l.stage}]</span> {l.message}
                            </div>
                          ))}
                        </div>
                        {incidentStreamLogs.some((ev) => ev.category === 'RECOVERY_EXECUTION' || ev.category === 'VERIFICATION') && (
                          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1.5 font-mono text-[11px]">
                            <span className="text-emerald-400 block font-sans font-semibold text-xs">
                              Live Recovery &amp; Verification Stream Events
                            </span>
                            {incidentStreamLogs
                              .filter((ev) => ev.category === 'RECOVERY_EXECUTION' || ev.category === 'VERIFICATION')
                              .slice(0, 6)
                              .map((ev) => (
                                <div key={ev.id} className="flex flex-wrap items-center gap-2">
                                  <span className="text-slate-500 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                                  <span className={`px-1.5 py-0.5 rounded border text-[10px] ${logSeveritySurfaceClass(ev.severity)}`}>
                                    {ev.severity}
                                  </span>
                                  <span className="text-cyan-300">{ev.service}</span>
                                  <span className="font-sans text-slate-200">{ev.message}</span>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 11 && (
              <>
                <div className="text-xs font-mono text-emerald-400">STAGE 12 · INDEPENDENT VERIFICATION &amp; BEFORE/AFTER METRICS</div>
                <h2 className="text-xl font-bold text-white">Before vs After State Verification</h2>
                {!latestExecution ? (
                  <p className="text-sm text-amber-300">Execute the recovery plan in Stage 11 first.</p>
                ) : (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4">
                        <span className="text-slate-400 block mb-1">Before State</span>
                        <p className="text-rose-300">{latestExecution.verification.beforeState}</p>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4">
                        <span className="text-slate-400 block mb-1">Action</span>
                        <p className="text-cyan-300">{latestExecution.verification.recoveryAction}</p>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4">
                        <span className="text-slate-400 block mb-1">After State</span>
                        <p className={verificationOutcomeTextClass(latestExecution.verification.outcome, latestExecution.verification.passed)}>
                          {latestExecution.verification.afterState}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-4 font-mono tabular-nums">
                      <div>
                        <span className="text-slate-500 block font-sans">HTTP Code</span>
                        <span>{latestExecution.verification.beforeHttpCode ?? '—'} → {latestExecution.verification.afterHttpCode ?? '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block font-sans">Response Time</span>
                        <span>
                          {latestExecution.verification.beforeResponseTimeMs ?? '—'}ms →{' '}
                          <span className="text-emerald-400">{latestExecution.verification.afterResponseTimeMs ?? '—'}ms</span>
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block font-sans">Error Rate</span>
                        <span>
                          {latestExecution.verification.beforeErrorRate ?? '—'}% →{' '}
                          <span className="text-emerald-400">{latestExecution.verification.afterErrorRate ?? '—'}%</span>
                        </span>
                      </div>
                    </div>

                    {((latestExecution.verification.beforeLogs?.length ?? 0) > 0 ||
                      (latestExecution.verification.afterLogs?.length ?? 0) > 0) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-rose-500/30 bg-[#070B14] p-3.5 space-y-2">
                          <span className="font-mono text-[11px] text-rose-300 font-semibold block">
                            BEFORE RECOVERY FAULT LOGS
                          </span>
                          <div className="space-y-1.5 font-mono text-[11px]">
                            {(latestExecution.verification.beforeLogs ?? []).map((ev, i) => (
                              <div key={ev.id || i} className="flex flex-wrap items-center gap-1.5 text-rose-200/90 break-words">
                                <span className="text-slate-500 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                                <span className={`px-1 py-0.5 rounded border text-[9px] ${logSeveritySurfaceClass(ev.severity)}`}>
                                  {ev.severity}
                                </span>
                                <span className="text-cyan-300">{ev.service}</span>
                                <span className="font-sans">{ev.message}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-3.5 space-y-2">
                          <span className="font-mono text-[11px] text-emerald-300 font-semibold block">
                            AFTER RECOVERY VERIFICATION LOGS
                          </span>
                          <div className="space-y-1.5 font-mono text-[11px]">
                            {(latestExecution.verification.afterLogs ?? []).map((ev, i) => (
                              <div key={ev.id || i} className="flex flex-wrap items-center gap-1.5 text-emerald-200/90 break-words">
                                <span className="text-slate-500 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                                <span className={`px-1 py-0.5 rounded border text-[9px] ${logSeveritySurfaceClass(ev.severity)}`}>
                                  {ev.severity}
                                </span>
                                <span className="text-cyan-300">{ev.service}</span>
                                <span className="font-sans">{ev.message}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 12 && (
              <>
                <div className="text-xs font-mono text-cyan-400">STAGE 13 · APPEND-ONLY AUDIT TIMELINE</div>
                <h2 className="text-xl font-bold text-white">Complete Incident Lifecycle Audit Trail ({bundle.auditLogs.length})</h2>
                {bundle.auditLogs.length === 0 ? (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs text-slate-400">
                    No audit entries recorded for this incident yet.
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800 max-h-72 overflow-y-auto text-xs">
                    {bundle.auditLogs.map((aud) => (
                      <div key={aud.id} className="p-3 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-mono text-cyan-400">{aud.eventType}</span>
                          <p className="text-slate-200 mt-0.5">{aud.description}</p>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {stepIndex === 13 && (
              <>
                <div className="text-xs font-mono text-emerald-400">STAGE 14 · QBITE INTEGRATION READINESS</div>
                <h2 className="text-xl font-bold text-white">
                  {enterprise?.realQBiteConnected
                    ? 'Live QBite Read-Only + Event Ingestion Connected'
                    : 'Prepared Adapter Architecture (Sandbox Mode)'}
                </h2>
                <div
                  className={`rounded-lg border p-4 text-xs flex items-start gap-2.5 ${
                    enterprise?.realQBiteConnected
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  <PlugZap
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      enterprise?.realQBiteConnected ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  />
                  <span>
                    {enterprise?.realQBiteConnected && !isDemoMode
                      ? 'QBite read-only telemetry and authenticated event ingestion are active. NEXUS operations persist in Cloud Firestore without mutating QBite production data.'
                      : 'QBite live integration is currently in offline Demo Sandbox mode. Virtual services and recovery executions operate locally without external Firestore or QBite production writes.'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1">
                    <span className="font-mono text-cyan-400 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5" /> Simulation Adapter ({isDemoMode || enterprise?.integrationMode === 'SIMULATION' ? 'Active' : 'Standby'})
                    </span>
                    <p className="text-slate-300">
                      Serves the 9 virtual QBite services, Incident Injection Lab, and safe simulated execution state.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1">
                    <span className={`font-mono ${enterprise?.realQBiteConnected ? 'text-emerald-400' : 'text-slate-400'}`}>
                      Live QBite + Firebase Adapter ({enterprise?.realQBiteConnected ? 'Connected Read-Only' : 'Prepared'})
                    </span>
                    <p className="text-slate-400">
                      Typed domain contracts, read-only probes, and approval-gated action registry ready for final wiring.
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Navigation Footer */}
        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            disabled={stepIndex === 0 || paused}
            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-xs text-slate-200 disabled:opacity-40"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          {stepIndex < MISSION_STEPS.length - 1 ? (
            <button
              type="button"
              disabled={paused}
              onClick={() => setStepIndex((i) => Math.min(MISSION_STEPS.length - 1, i + 1))}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-40"
            >
              <span>Next Stage</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Finish &amp; Return to Command Center</span>
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
