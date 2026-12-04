import {
  AlertTriangle,
  Ban,
  BookOpen,
  CheckCircle2,
  FileCheck2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Ticket as TicketIcon,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi, type RankedRecoveryOptionDto } from '../services/api';
import type {
  ApprovalRecord,
  ExecutionRecord,
  Incident,
  IncidentLifecycleSummary,
  RecoveryActionType,
  RecoveryPlan,
  RunbookRecommendation,
} from '../types/nexus';
import type { NavTab } from '../types/nav';
import { formatTimestamp, severityTextClass, verificationOutcomeTextClass } from '../utils/format';

const LIFECYCLE_STAGES = [
  'DETECT',
  'TRIAGE',
  'INVESTIGATE',
  'PLAN',
  'APPROVAL',
  'EXECUTE',
  'VERIFY',
  'REPORT',
] as const;

interface RecoveryCenterPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const ACTION_OPTIONS: { value: RecoveryActionType; label: string }[] = [
  { value: 'SIMULATED_CONNECTION_RETRY', label: 'Simulated Connection Pool Reset & Retry' },
  { value: 'SIMULATED_KITCHEN_RESYNC', label: 'Simulated Kitchen Queue Resynchronization' },
  { value: 'SIMULATED_MENU_SYNC_REFRESH', label: 'Simulated Admin-to-Student Menu Cache Refresh' },
  { value: 'SIMULATED_NOTIFICATION_RETRY', label: 'Simulated Notification Worker Retry & DLQ Replay' },
  { value: 'SIMULATED_LATENCY_MITIGATION', label: 'Simulated API & Portal Latency Mitigation' },
  { value: 'SIMULATED_RESTART', label: 'Simulated Application Service Restart' },
  { value: 'SIMULATED_WORKLOAD_THROTTLE', label: 'Simulated Workload Throttling & Concurrency Cap' },
  { value: 'SIMULATED_CACHE_CLEAR', label: 'Simulated Cache Clearing' },
  { value: 'SIMULATED_MONITOR_ONLY', label: 'Simulated Observation & Safe Closure (No Restart)' },
  { value: 'SIMULATED_AVAILABILITY_VERIFY', label: 'Simulated Availability Verification' },
  { value: 'SIMULATED_HEALTH_CHECK', label: 'Simulated Service Health Check' },
];

export function RecoveryCenterPage({
  operatorName,
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
  onToast,
  onDataChanged,
}: RecoveryCenterPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [plans, setPlans] = useState<RecoveryPlan[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [rankedByIncident, setRankedByIncident] = useState<Record<string, RankedRecoveryOptionDto[]>>({});
  const [loading, setLoading] = useState(true);

  const [newActionType, setNewActionType] = useState<RecoveryActionType>('SIMULATED_CONNECTION_RETRY');
  const [generating, setGenerating] = useState(false);
  const [executingPlanId, setExecutingPlanId] = useState<string | null>(null);
  const [executionStepHint, setExecutionStepHint] = useState<string>('');
  const [liveStepProgress, setLiveStepProgress] = useState<
    Record<string, Record<number, 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED'>>
  >({});
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [lifecycleSummary, setLifecycleSummary] = useState<IncidentLifecycleSummary | null>(null);
  const [runbookRec, setRunbookRec] = useState<RunbookRecommendation | null>(null);

  const targetIncidentId = selectedIncidentId || incidents[0]?.id || '';

  const loadCenter = async () => {
    setLoading(true);
    try {
      const res = await nexusApi.getRecoveryCenter();
      setPlans(res.plans);
      setApprovals(res.approvals);
      setExecutions(res.executions);
      setIncidents(res.incidents);
      setRankedByIncident(res.rankedOptionsByIncident || {});
      if (!selectedIncidentId && res.incidents[0]) {
        onSelectIncident(res.incidents[0].id);
      }
    } catch (err) {
      onToast('error', 'Failed to load Recovery Orchestrator', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCenter();
  }, [isDemoMode]);

  useEffect(() => {
    const ranked = rankedByIncident[targetIncidentId];
    if (ranked && ranked[0]) {
      setNewActionType(ranked[0].actionType);
    }
  }, [targetIncidentId, rankedByIncident]);

  useEffect(() => {
    if (!targetIncidentId) {
      setLifecycleSummary(null);
      setRunbookRec(null);
      return;
    }
    let active = true;
    Promise.all([
      nexusApi.getAnalysis(targetIncidentId).catch(() => null),
      nexusApi.recommendRunbook(targetIncidentId).catch(() => null),
    ]).then(([analysisRes, recRes]) => {
      if (!active) return;
      setLifecycleSummary(analysisRes?.lifecycleSummary ?? null);
      setRunbookRec(recRes?.recommendation ?? null);
    });
    return () => {
      active = false;
    };
  }, [targetIncidentId, plans, approvals, executions]);

  const handleGeneratePlan = async (overrideAction?: RecoveryActionType) => {
    if (!targetIncidentId) return;
    setGenerating(true);
    try {
      const res = await nexusApi.createRecoveryPlan(targetIncidentId, overrideAction || newActionType, operatorName);
      onToast(
        'success',
        `Plan ${res.recoveryPlan.id} Generated`,
        `Approval request ${res.approval.id} queued for human sign-off.`
      );
      await loadCenter();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to generate plan', err instanceof Error ? err.message : undefined);
    } finally {
      setGenerating(false);
    }
  };

  const handleExecute = async (plan: RecoveryPlan, approval: ApprovalRecord | undefined) => {
    setExecutingPlanId(plan.id);
    setExecutionStepHint('Validating approval & SHA-256 hash...');
    try {
      if (approval?.status === 'APPROVED' && plan.steps.length > 0) {
        const initProgress: Record<number, 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED'> = {};
        for (const step of plan.steps) initProgress[step.order] = 'PENDING';
        setLiveStepProgress((prev) => ({ ...prev, [plan.id]: initProgress }));

        for (let idx = 0; idx < plan.steps.length; idx++) {
          const step = plan.steps[idx];
          setExecutionStepHint(`Step ${step.order}/${plan.steps.length}: ${step.title}`);
          setLiveStepProgress((prev) => ({
            ...prev,
            [plan.id]: { ...(prev[plan.id] || {}), [step.order]: 'RUNNING' },
          }));
          await new Promise((r) => setTimeout(r, 200));
          const isFailedStep = simulateFailure && idx === plan.steps.length - 1;
          setLiveStepProgress((prev) => ({
            ...prev,
            [plan.id]: { ...(prev[plan.id] || {}), [step.order]: isFailedStep ? 'FAILED' : 'COMPLETED' },
          }));
        }
      } else {
        await new Promise((r) => setTimeout(r, 150));
      }

      setExecutionStepHint('Finalizing independent verification...');
      const res = await nexusApi.executeRecovery(plan.incidentId, {
        recoveryPlanId: plan.id,
        approvalId: approval?.id || '',
        actor: operatorName,
        simulateVerificationFailure: simulateFailure,
      });
      onToast(
        res.execution.verification.passed ? 'success' : 'warning',
        `Verification ${res.execution.verification.outcome || res.execution.status}`,
        res.execution.verification.summary
      );
      await loadCenter();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Execution Blocked by Guardrail', err instanceof Error ? err.message : undefined);
      await loadCenter();
    } finally {
      setExecutingPlanId(null);
      setExecutionStepHint('');
      setLiveStepProgress((prev) => {
        const next = { ...prev };
        delete next[plan.id];
        return next;
      });
    }
  };

  const handleCancelExecution = async (executionId: string) => {
    setExecutingPlanId(executionId);
    try {
      await nexusApi.cancelExecution(executionId, operatorName);
      onToast('warning', `Cancelled Execution ${executionId}`, 'Returned incident & ticket to INVESTIGATING.');
      await loadCenter();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Cancel failed', err instanceof Error ? err.message : undefined);
    } finally {
      setExecutingPlanId(null);
    }
  };

  const handleRollbackExecution = async (executionId: string) => {
    setExecutingPlanId(executionId);
    try {
      await nexusApi.rollbackExecution(executionId, operatorName);
      onToast('warning', `Rolled Back ${executionId}`, 'Rollback steps applied and ticket escalated.');
      await loadCenter();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Rollback failed', err instanceof Error ? err.message : undefined);
    } finally {
      setExecutingPlanId(null);
    }
  };

  const handleRetryPlan = async (planId: string) => {
    setExecutingPlanId(planId);
    try {
      const res = await nexusApi.retryRecoveryPlan(planId, operatorName);
      onToast(
        'info',
        `Queued Retry Plan ${res.recoveryPlan.id}`,
        `Fresh approval ${res.approval.id} created for operator sign-off.`
      );
      await loadCenter();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Retry failed', err instanceof Error ? err.message : undefined);
    } finally {
      setExecutingPlanId(null);
    }
  };

  const incidentMap = new Map(incidents.map((i) => [i.id, i]));
  const rankedOptions = rankedByIncident[targetIncidentId] || [];

  return (
    <div className="space-y-6">
      {/* Orchestrator Header */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
              <ShieldCheck className="w-4 h-4" />
              <span>RUNBOOK EXECUTION CENTER · APPROVAL-GATED SIMULATION ENGINE</span>
            </div>
            <h2 className="text-lg font-semibold text-white mt-1">
              Runbook Execution, Step Telemetry &amp; Before/After Verification
            </h2>
            <p className="text-xs text-slate-400">
              Executes library runbook steps under mandatory human approval with step-level progress, rollback, retry, and verification.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={simulateFailure}
              onChange={(e) => setSimulateFailure(e.target.checked)}
              className="rounded border-slate-600 bg-[#070B14]"
            />
            <span>Simulate verification failure (test FAILED path)</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-800/80 text-xs items-end">
          <div className="md:col-span-4">
            <label className="block text-slate-400 mb-1">Target Incident</label>
            <select
              value={targetIncidentId}
              onChange={(e) => onSelectIncident(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} [{inc.affectedService}] — {inc.title.slice(0, 38)}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-5">
            <label className="block text-slate-400 mb-1">Selected Recovery Action</label>
            <select
              value={newActionType}
              onChange={(e) => setNewActionType(e.target.value as RecoveryActionType)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <button
              type="button"
              onClick={() => void handleGeneratePlan()}
              disabled={generating || !targetIncidentId}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{generating ? 'Creating Plan...' : 'Queue Plan for Approval'}</span>
            </button>
          </div>
        </div>

        {/* Lifecycle Progress Strip + Precondition Banner */}
        {targetIncidentId && lifecycleSummary && (
          <div className="pt-3 border-t border-slate-800/80 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-slate-400">
                LIFECYCLE STAGE ({targetIncidentId}): <span className="text-cyan-300">{lifecycleSummary.currentStage}</span>
              </span>
              {runbookRec && (
                <span className={runbookRec.preconditionsSatisfied ? 'font-mono text-emerald-400' : 'font-mono text-amber-300'}>
                  {runbookRec.preconditionsSatisfied
                    ? `Preconditions Satisfied (${runbookRec.selectedRunbookId || 'Runbook Ready'})`
                    : runbookRec.blockedReason || 'Diagnostic logs required before execution'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 font-mono text-[10px]">
              {LIFECYCLE_STAGES.map((stg) => {
                const done = lifecycleSummary.completedStages.includes(stg);
                const current = lifecycleSummary.currentStage === stg;
                return (
                  <div
                    key={stg}
                    className={`rounded border px-2 py-1 text-center ${
                      done
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : current
                          ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-200'
                          : 'border-slate-800 bg-[#070B14] text-slate-500'
                    }`}
                  >
                    {stg}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Ranked Recovery Recommendations */}
      {rankedOptions.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">
                Ranked Recovery Options for {targetIncidentId}
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-400">PRECONDITIONS · RISKS · ROLLBACK</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {rankedOptions.map((opt) => (
              <div
                key={opt.actionType}
                className={`rounded-lg border p-4 flex flex-col justify-between gap-3 text-xs ${
                  opt.rank === 1 ? 'border-cyan-500/40 bg-[#070B14]' : 'border-slate-800 bg-[#070B14]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-cyan-400">Rank #{opt.rank}</span>
                    <span className={`font-mono ${severityTextClass(opt.riskLevel)}`}>Risk: {opt.riskLevel}</span>
                  </div>
                  <h4 className="text-sm font-semibold text-white">{opt.actionName}</h4>
                  <p className="text-slate-300">{opt.suitabilityReason}</p>
                  <p className="text-emerald-300/90 text-[11px]">Expected: {opt.expectedOutcome}</p>
                  <div className="pt-1 border-t border-slate-800 text-[11px] text-slate-400 space-y-1">
                    {opt.preconditions?.[0] && (
                      <p>
                        <span className="text-slate-300">Precondition:</span> {opt.preconditions[0]}
                      </p>
                    )}
                    <p>
                      <span className="text-slate-300">Verify:</span> {opt.verificationCriteria[0]}
                    </p>
                    <p>
                      <span className="text-slate-300">Rollback:</span> {opt.rollbackRecommendation}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGeneratePlan(opt.actionType)}
                  className="w-full py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 font-medium disabled:opacity-50"
                >
                  Select Rank #{opt.rank} Plan
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recovery Plans, Guardrails & Before/After Verification */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white">Recovery Plans &amp; Simulated Execution Engine</h3>
        {loading ? (
          <p className="text-xs text-slate-400">Loading recovery plans...</p>
        ) : plans.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-center text-xs text-slate-400">
            No recovery plans queued yet. Select a ranked option above to generate a plan.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {plans.map((plan) => {
              const inc = incidentMap.get(plan.incidentId);
              const approval = approvals.find((a) => a.recoveryPlanId === plan.id);
              const execution = executions.find((e) => e.recoveryPlanId === plan.id);
              const isApproved = approval?.status === 'APPROVED';

              return (
                <div key={plan.id} className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono text-cyan-400">{plan.id}</span>
                        <span>·</span>
                        <span className="font-mono text-slate-200">{plan.incidentId}</span>
                        {plan.runbookId && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-mono text-violet-300">
                              <BookOpen className="w-3 h-3" />
                              {plan.runbookId}
                            </span>
                          </>
                        )}
                        <span>·</span>
                        <span className={severityTextClass(plan.riskLevel)}>Risk: {plan.riskLevel}</span>
                        <span>·</span>
                        <span className="font-mono text-slate-300">SIMULATED ONLY</span>
                      </div>
                      <h4 className="text-base font-semibold text-white">
                        {plan.runbookName ? `${plan.actionName} (${plan.runbookName})` : plan.actionName}
                      </h4>
                      {inc && <p className="text-xs text-slate-400">{inc.title}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-mono px-2.5 py-1 rounded border ${
                          execution
                            ? execution.status === 'SUCCESS'
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                            : isApproved
                              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                              : approval?.status === 'REJECTED'
                                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        {execution ? `EXECUTION: ${execution.status}` : `APPROVAL: ${approval?.status || 'NONE'}`}
                      </span>

                      {!isApproved && !execution && (
                        <button
                          type="button"
                          onClick={() => onNavigate('approvals', plan.incidentId)}
                          className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-200"
                        >
                          Open Approval Center
                        </button>
                      )}

                      {!execution && (
                        <button
                          type="button"
                          onClick={() => void handleExecute(plan, approval)}
                          disabled={executingPlanId === plan.id}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            isApproved
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-300'
                          }`}
                        >
                          {isApproved ? <Play className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5 text-amber-400" />}
                          <span>
                            {executingPlanId === plan.id
                              ? executionStepHint || 'Simulating...'
                              : isApproved
                                ? 'Execute Simulated Runbook'
                                : 'Test Approval Guardrail'}
                          </span>
                        </button>
                      )}

                      {execution && execution.status !== 'CANCELLED' && execution.status !== 'ROLLED_BACK' && (
                        <>
                          <button
                            type="button"
                            disabled={executingPlanId === execution.id}
                            onClick={() => void handleCancelExecution(execution.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-300"
                          >
                            <Ban className="w-3.5 h-3.5 text-amber-400" />
                            <span>Cancel</span>
                          </button>
                          <button
                            type="button"
                            disabled={executingPlanId === execution.id}
                            onClick={() => void handleRollbackExecution(execution.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-200"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Rollback</span>
                          </button>
                        </>
                      )}

                      {execution && execution.status !== 'SUCCESS' && (
                        <button
                          type="button"
                          disabled={executingPlanId === plan.id}
                          onClick={() => void handleRetryPlan(plan.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs text-cyan-200"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Safe Retry</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2">
                      <p className="font-semibold text-slate-200">Rationale &amp; Expected Outcome</p>
                      <p className="text-slate-300">{plan.rationale}</p>
                      <p className="text-cyan-300">Expected: {plan.expectedResult}</p>
                      <p className="text-slate-400">
                        Permissions: <span className="font-mono">{plan.requiredPermissions}</span>
                      </p>
                      <p className="text-slate-400">Rollback: {plan.rollbackRecommendation}</p>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2">
                      <p className="font-semibold text-slate-200">
                        Execution Steps ({plan.steps.length})
                        {executingPlanId === plan.id && liveStepProgress[plan.id] && (
                          <span className="ml-2 font-mono text-[11px] text-cyan-400">· LIVE EXECUTION</span>
                        )}
                      </p>
                      <ol className="space-y-1.5 text-slate-300">
                        {plan.steps.map((s) => {
                          const liveState = liveStepProgress[plan.id]?.[s.order];
                          return (
                            <li key={s.order} className="flex items-start justify-between gap-2">
                              <div>
                                <span className="font-mono text-cyan-400">{s.order}.</span>{' '}
                                <span className="font-medium text-slate-200">{s.title}:</span> {s.detail}
                              </div>
                              {liveState && (
                                <span
                                  className={`font-mono text-[10px] shrink-0 px-1.5 py-0.5 rounded border ${
                                    liveState === 'COMPLETED'
                                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                      : liveState === 'RUNNING'
                                        ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                                        : liveState === 'FAILED'
                                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                                          : 'border-slate-700 bg-slate-900 text-slate-400'
                                  }`}
                                >
                                  {liveState}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2">
                      <p className="font-semibold text-slate-200">Pre-Checks &amp; Verification Criteria</p>
                      <div>
                        <span className="text-slate-400">Preconditions:</span>
                        <ul className="list-disc pl-4 text-slate-300 mt-0.5 space-y-0.5">
                          {plan.preChecks.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <span className="text-slate-400">Verification Criteria:</span>
                        <ul className="list-disc pl-4 text-slate-300 mt-0.5 space-y-0.5">
                          {plan.postChecks.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Independent Verification & Before/After Telemetry Comparison */}
                  {execution && (
                    <div className="rounded-lg border border-slate-700/80 bg-[#070B14] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          {execution.verification.outcome === 'INCONCLUSIVE' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-400" />
                          ) : execution.verification.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-400" />
                          )}
                          <span
                            className={verificationOutcomeTextClass(
                              execution.verification.outcome,
                              execution.verification.passed
                            )}
                          >
                            Independent Verification:{' '}
                            {execution.verification.outcome || (execution.verification.passed ? 'VERIFIED' : 'FAILED')} ·{' '}
                            {execution.id}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-slate-400">
                          Verified {formatTimestamp(execution.verification.verifiedAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="rounded border border-slate-800 bg-[#0B1220] p-3">
                          <span className="text-slate-400 block mb-1">Before Recovery State</span>
                          <p className="text-rose-300">{execution.verification.beforeState}</p>
                        </div>
                        <div className="rounded border border-slate-800 bg-[#0B1220] p-3">
                          <span className="text-slate-400 block mb-1">Simulated Action Executed</span>
                          <p className="text-cyan-300">{execution.verification.recoveryAction}</p>
                        </div>
                        <div className="rounded border border-slate-800 bg-[#0B1220] p-3">
                          <span className="text-slate-400 block mb-1">After Recovery State</span>
                          <p className={verificationOutcomeTextClass(execution.verification.outcome, execution.verification.passed)}>
                            {execution.verification.afterState}
                          </p>
                        </div>
                      </div>

                      {/* Granular Runbook Step Results */}
                      {execution.stepResults && execution.stepResults.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-medium text-slate-400 block">
                            Runbook Execution Steps ({execution.stepResults.length})
                          </span>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                            {execution.stepResults.map((st) => (
                              <div key={st.order} className="rounded border border-slate-800 bg-[#0B1220] p-2.5 space-y-1">
                                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                                  <span className="text-cyan-400">Step {st.order}: {st.title}</span>
                                  <span
                                    className={
                                      st.status === 'COMPLETED'
                                        ? 'text-emerald-400'
                                        : st.status === 'FAILED' || st.status === 'ROLLED_BACK'
                                          ? 'text-rose-400'
                                          : 'text-amber-300'
                                    }
                                  >
                                    {st.status}
                                  </span>
                                </div>
                                <p className="text-slate-300 text-[11px]">{st.resultSummary}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Before vs After Telemetry Comparison Bar */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded border border-slate-800 bg-[#0B1220] p-3 text-xs font-mono tabular-nums">
                        <div>
                          <span className="font-sans text-[11px] text-slate-400 block">HTTP Status (Before → After)</span>
                          <span className="text-slate-200">
                            HTTP {execution.verification.beforeHttpCode ?? '—'} →{' '}
                            <span className={execution.verification.passed ? 'text-emerald-400' : 'text-rose-400'}>
                              HTTP {execution.verification.afterHttpCode ?? '—'}
                            </span>
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-[11px] text-slate-400 block">Response Time (Before → After)</span>
                          <span className="text-slate-200">
                            {execution.verification.beforeResponseTimeMs ?? '—'}ms →{' '}
                            <span className={execution.verification.passed ? 'text-emerald-400' : 'text-amber-300'}>
                              {execution.verification.afterResponseTimeMs ?? '—'}ms
                            </span>
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-[11px] text-slate-400 block">Error Rate (Before → After)</span>
                          <span className="text-slate-200">
                            {execution.verification.beforeErrorRate ?? '—'}% →{' '}
                            <span className={execution.verification.passed ? 'text-emerald-400' : 'text-rose-400'}>
                              {execution.verification.afterErrorRate ?? '—'}%
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <p className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                          <Terminal className="w-3.5 h-3.5" />
                          <span>Simulated Execution Console</span>
                        </p>
                        <div className="font-mono text-[11px] space-y-1 text-slate-300 bg-[#0B1220] rounded border border-slate-800 p-3">
                          {execution.executionLogs.map((l, idx) => (
                            <div key={idx} className="flex gap-2">
                              <span className="text-slate-500 shrink-0 tabular-nums">
                                {new Date(l.timestamp).toLocaleTimeString()}
                              </span>
                              <span
                                className={
                                  l.level === 'SUCCESS'
                                    ? 'text-emerald-400'
                                    : l.level === 'ERROR'
                                      ? 'text-rose-400'
                                      : 'text-cyan-400'
                                }
                              >
                                [{l.stage}]
                              </span>
                              <span className="break-words">{l.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Post-Recovery Verification & Closure Report */}
                      <div className="rounded border border-slate-800 bg-[#0B1220] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 font-semibold text-white">
                            <FileCheck2 className="w-3.5 h-3.5 text-cyan-400" />
                            <span>Post-Recovery Closure Report · {plan.incidentId}</span>
                          </div>
                          <p className="text-slate-400">
                            Approval {approval?.id || '—'} ({approval?.decidedBy || 'Reviewer'}) → Runbook{' '}
                            {plan.runbookId || plan.actionType} → Verification{' '}
                            {execution.verification.passed ? 'PASSED' : 'FAILED'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onNavigate('root-cause', plan.incidentId)}
                            className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
                          >
                            RCA Timeline
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('tickets', plan.incidentId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-200"
                          >
                            <TicketIcon className="w-3 h-3" />
                            <span>View Ticket</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
