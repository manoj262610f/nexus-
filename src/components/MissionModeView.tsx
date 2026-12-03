import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ToastMessage } from '../components/Toast';
import { nexusApi } from '../services/api';
import type {
  EnterpriseSnapshot,
  IncidentDetailBundle,
  InvestigationRecord,
  RecoveryPlan,
  ApprovalRecord,
  ExecutionRecord,
} from '../types/nexus';
import {
  approvalStatusLabel,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
  statusLabel,
  verificationOutcomeTextClass,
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
  '1. Enterprise',
  '2. Incident',
  '3. Evidence',
  '4. Investigation',
  '5. Intelligence',
  '6. Recovery Plan',
  '7. Human Approval',
  '8. Execution',
  '9. Verification',
  '10. Audit',
];

export function MissionModeView({
  initialIncidentId,
  operatorName,
  enterprise,
  onExit,
  onRefreshShell,
  onToast,
}: MissionModeViewProps) {
  const [scenarioId, setScenarioId] = useState(initialIncidentId || 'INC-1001');
  const [stepIndex, setStepIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [bundle, setBundle] = useState<IncidentDetailBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadBundle = useCallback(async () => {
    setLoading(true);
    try {
      const data = await nexusApi.getIncidentDetail(scenarioId);
      setBundle(data);
    } catch (err) {
      onToast('error', 'Mission Mode failed to load scenario', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [scenarioId, onToast]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  const latestInv: InvestigationRecord | null = bundle?.investigations[0] ?? null;
  const latestPlan: RecoveryPlan | null = bundle?.recoveryPlans[0] ?? null;
  const latestApproval: ApprovalRecord | null = latestPlan
    ? bundle?.approvals.find((a) => a.recoveryPlanId === latestPlan.id) ?? null
    : null;
  const latestExecution: ExecutionRecord | null = latestPlan
    ? bundle?.executions.find((e) => e.recoveryPlanId === latestPlan.id) ?? null
    : null;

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

  const handleCreatePlan = async () => {
    setBusy(true);
    try {
      await nexusApi.createRecoveryPlan(scenarioId, undefined, operatorName);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Recovery plan queued for approval (${scenarioId})`);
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
      await nexusApi.approveAction(latestApproval.id, 'Authorized during Mission Mode walkthrough.', operatorName);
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
      await nexusApi.resetScenario(scenarioId, operatorName);
      setStepIndex(0);
      await Promise.all([loadBundle(), onRefreshShell()]);
      onToast('success', `Scenario ${scenarioId} reset to baseline`);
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
          <span className="font-mono text-xs text-cyan-400 font-semibold">NEXUS MISSION MODE</span>
          <span className="text-slate-600" aria-hidden="true">|</span>
          <select
            value={scenarioId}
            onChange={(e) => {
              setScenarioId(e.target.value);
              setStepIndex(0);
            }}
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-1.5 text-xs font-mono text-slate-100"
          >
            {['INC-1001', 'INC-1002', 'INC-1003', 'INC-1004', 'INC-1005'].map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-400">
            NEXUS MART Simulated Walkthrough · Step {stepIndex + 1} / {MISSION_STEPS.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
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
            <span>Restart Scenario</span>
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
        <div className="max-w-6xl mx-auto grid grid-cols-5 lg:grid-cols-10 gap-1.5">
          {MISSION_STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => !paused && setStepIndex(idx)}
              className={`px-2 py-1.5 rounded text-[11px] font-mono text-left truncate border transition-colors ${
                idx === stepIndex
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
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
        {loading || !bundle ? (
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-sm text-slate-400">
            Loading Mission Mode stage...
          </div>
        ) : paused ? (
          <div className="rounded-xl border border-amber-500/40 bg-[#0B1220] p-10 text-center space-y-3">
            <Pause className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 className="text-lg font-semibold text-white">Presentation Paused</h2>
            <p className="text-xs text-slate-400">Click Resume to continue the guided NEXUS MART walkthrough.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 space-y-5">
            {stepIndex === 0 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 1 · SIMULATED ENTERPRISE CONTEXT</div>
                <h2 className="text-xl font-bold text-white">NEXUS MART E-Commerce Simulation</h2>
                <p className="text-sm text-slate-300">
                  NEXUS MART is a fictional online retailer operating 6 simulated virtual services. All metrics, logs,
                  and remediation steps in this presentation are synthetic demo artifacts.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(enterprise?.services || []).map((svc) => (
                    <div key={svc.id} className={`rounded-lg border p-3.5 text-xs ${serviceHealthBorderClass(svc.healthStatus)}`}>
                      <div className="flex justify-between font-mono">
                        <span className="text-white">{svc.name}</span>
                        <span className={serviceHealthTextClass(svc.healthStatus)}>{svc.healthStatus}</span>
                      </div>
                      <p className="text-slate-400 mt-1">{svc.role}</p>
                    </div>
                  ))}
                </div>
              </>
            )}

            {stepIndex === 1 && (
              <>
                <div className="text-xs font-mono text-rose-400">SCREEN 2 · SELECTED INCIDENT</div>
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
                    <span className="text-slate-500 block">Environment</span>
                    <span className="font-mono text-slate-200">{bundle.incident.environment}</span>
                  </div>
                </div>
              </>
            )}

            {stepIndex === 2 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 3 · DIAGNOSTIC EVIDENCE</div>
                <h2 className="text-xl font-bold text-white">Attached Synthetic Diagnostic Logs ({bundle.logs.length})</h2>
                {bundle.logs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2 text-xs">
                    <div className="flex justify-between font-mono text-cyan-400">
                      <span>{log.sourceName}</span>
                      <span>{log.entryCount} lines · {log.errorCount} errors</span>
                    </div>
                    <pre className="font-mono text-slate-200 whitespace-pre-wrap">{log.rawContent}</pre>
                  </div>
                ))}
              </>
            )}

            {stepIndex === 3 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 4 · NEXUS INTELLIGENCE ENGINE</div>
                <h2 className="text-xl font-bold text-white">Run 9-Stage Evidence-Grounded Investigation</h2>
                <p className="text-sm text-slate-300">
                  Run Gemini AI (or the separate Deterministic Demo Analyzer) to generate structured facts, missing
                  evidence flags, and ranked hypotheses.
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunInvestigation(false)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{busy ? 'Running...' : 'Run Gemini Investigation'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunInvestigation(true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 disabled:opacity-50"
                  >
                    <Brain className="w-3.5 h-3.5 text-amber-400" />
                    <span>Run Demo Analyzer</span>
                  </button>
                </div>
                {latestInv && (
                  <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-4 text-xs space-y-1">
                    <p className="font-mono text-emerald-400">
                      Investigation Complete · {latestInv.id} ({latestInv.engineName})
                    </p>
                    <p className="text-slate-200 font-semibold">{latestInv.report.primaryRootCause}</p>
                  </div>
                )}
              </>
            )}

            {stepIndex === 4 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 5 · ROOT-CAUSE INTELLIGENCE</div>
                <h2 className="text-xl font-bold text-white">Observed Facts vs Hypotheses vs Missing Evidence</h2>
                {!latestInv ? (
                  <p className="text-sm text-amber-300">Return to Step 4 and run an investigation first.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                      <p className="font-semibold text-emerald-400">Observed Facts</p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-300">
                        {latestInv.report.observedEvidence.map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                      <p className="font-semibold text-amber-400">Missing Evidence</p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-300">
                        {latestInv.report.missingInformation.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                        {latestInv.report.missingInformation.length === 0 && <li>None flagged</li>}
                      </ul>
                    </div>
                  </div>
                )}
              </>
            )}

            {stepIndex === 5 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 6 · RECOVERY ORCHESTRATOR</div>
                <h2 className="text-xl font-bold text-white">Generate Safe Simulated Recovery Plan</h2>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCreatePlan()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{busy ? 'Generating...' : 'Generate Top-Ranked Recovery Plan'}</span>
                </button>
                {latestPlan && (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs space-y-2">
                    <p className="font-mono text-cyan-400">{latestPlan.id} · Risk: {latestPlan.riskLevel}</p>
                    <p className="text-sm font-semibold text-white">{latestPlan.actionName}</p>
                    <p className="text-slate-300">{latestPlan.actionDescription}</p>
                  </div>
                )}
              </>
            )}

            {stepIndex === 6 && (
              <>
                <div className="text-xs font-mono text-amber-400">SCREEN 7 · HUMAN APPROVAL GATE</div>
                <h2 className="text-xl font-bold text-white">Mandatory Human Sign-Off</h2>
                {!latestApproval ? (
                  <p className="text-sm text-amber-300">Generate a recovery plan in Step 6 first.</p>
                ) : (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3 text-xs">
                    <div className="flex justify-between">
                      <span className="font-mono text-cyan-400">{latestApproval.id}</span>
                      <span className="font-mono text-amber-300">{approvalStatusLabel(latestApproval.status)}</span>
                    </div>
                    <p className="text-sm font-semibold text-white">{latestApproval.requestedAction}</p>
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

            {stepIndex === 7 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 8 · SIMULATED EXECUTION ENGINE</div>
                <h2 className="text-xl font-bold text-white">Execute Approved Simulated Action</h2>
                {!latestPlan || !latestApproval ? (
                  <p className="text-sm text-amber-300">Complete Steps 6 and 7 first.</p>
                ) : (
                  <div className="space-y-3">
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
                      <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 font-mono text-xs space-y-1">
                        {latestExecution.executionLogs.map((l, idx) => (
                          <div key={idx} className="text-slate-300">
                            <span className="text-cyan-400">[{l.stage}]</span> {l.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {stepIndex === 8 && (
              <>
                <div className="text-xs font-mono text-emerald-400">SCREEN 9 · INDEPENDENT VERIFICATION ENGINE</div>
                <h2 className="text-xl font-bold text-white">Before vs After State Verification</h2>
                {!latestExecution ? (
                  <p className="text-sm text-amber-300">Execute the recovery plan in Step 8 first.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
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
                )}
              </>
            )}

            {stepIndex === 9 && (
              <>
                <div className="text-xs font-mono text-cyan-400">SCREEN 10 · APPEND-ONLY AUDIT TIMELINE</div>
                <h2 className="text-xl font-bold text-white">Complete Incident Lifecycle Audit Trail ({bundle.auditLogs.length})</h2>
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
