import { Check, HelpCircle, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { ApprovalRecord, ApprovalStatus, IncidentSeverity, RecoveryPlan } from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  approvalStatusLabel,
  approvalStatusTextClass,
  formatTimestamp,
  severityTextClass,
} from '../utils/format';

interface ApprovalsPageProps {
  operatorName: string;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

type EnrichedApproval = ApprovalRecord & {
  incidentTitle: string;
  severity: IncidentSeverity;
  plan: RecoveryPlan | null;
};

export function ApprovalsPage({ operatorName, onNavigate, onToast, onDataChanged }: ApprovalsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [approvals, setApprovals] = useState<EnrichedApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | ApprovalStatus>('ALL');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [confirmApproveTarget, setConfirmApproveTarget] = useState<EnrichedApproval | null>(null);

  const loadApprovals = async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listApprovals();
      setApprovals(res.approvals);
    } catch (err) {
      onToast('error', 'Failed to load approvals', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadApprovals();
  }, [isDemoMode]);

  const handleDecision = async (
    approval: EnrichedApproval,
    decision: 'approve' | 'reject' | 'request-evidence'
  ) => {
    setProcessingId(approval.id);
    const note = notesById[approval.id]?.trim() || '';
    try {
      if (decision === 'approve') {
        await nexusApi.approveAction(
          approval.id,
          note || 'Approved via Approval Center confirmation modal.',
          operatorName
        );
        onToast('success', `Approved ${approval.id}`, 'Ready for simulated execution in Runbook Execution.');
      } else if (decision === 'reject') {
        await nexusApi.rejectAction(approval.id, note || 'Rejected by demo operator.', operatorName);
        onToast('warning', `Rejected ${approval.id}`, 'Simulated execution remains blocked.');
      } else {
        await nexusApi.requestMoreEvidence(
          approval.id,
          note || 'Requested additional diagnostic telemetry before approving remediation.',
          operatorName
        );
        onToast(
          'info',
          `More Evidence Requested (${approval.id})`,
          'Incident returned to Investigating; execution remains blocked.'
        );
      }
      setConfirmApproveTarget(null);
      await loadApprovals();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Approval decision failed', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingId(null);
    }
  };

  const filtered = approvals.filter((a) => (filter === 'ALL' ? true : a.status === filter));

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-amber-400 font-medium">
            <ShieldAlert className="w-4 h-4" />
            <span>APPROVAL CENTER · HUMAN-IN-THE-LOOP AUTHORIZATION · {operatorName}</span>
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">Recovery Approval Queue</h2>
          <p className="text-xs text-slate-400">
            Approve, reject, or request additional evidence. Approvals are bound to the plan SHA-256 hash and confirmed via summary modal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-slate-800 bg-[#070B14] text-xs shrink-0">
          {(
            [
              { id: 'ALL', label: 'All' },
              { id: 'PENDING', label: 'Pending' },
              { id: 'APPROVED', label: 'Approved' },
              { id: 'MORE_EVIDENCE_REQUESTED', label: 'More Evidence' },
              { id: 'REJECTED', label: 'Rejected' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                filter === tab.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400">Loading approval queue...</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-xs text-slate-400">
          No approval requests in the {filter} view.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((apr) => (
            <div key={apr.id} className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-cyan-400">{apr.id}</span>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => onNavigate('incidents', apr.incidentId)}
                      className="font-mono text-slate-200 hover:text-cyan-300 underline-offset-2 hover:underline"
                    >
                      {apr.incidentId}
                    </button>
                    <span>·</span>
                    <span className={severityTextClass(apr.riskLevel)}>Risk: {apr.riskLevel}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">Requested {formatTimestamp(apr.requestedAt)}</span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{apr.requestedAction}</h3>
                  <p className="text-xs text-slate-400">Incident: {apr.incidentTitle}</p>
                </div>

                <span className={`text-xs font-mono font-semibold self-start ${approvalStatusTextClass(apr.status)}`}>
                  {approvalStatusLabel(apr.status).toUpperCase()}
                </span>
              </div>

              {apr.plan && (
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap justify-between gap-2 text-slate-400">
                    <span>
                      Plan: <span className="font-mono text-slate-200">{apr.plan.id}</span>
                    </span>
                    <span>
                      Integrity Hash: <span className="font-mono text-slate-300">{apr.planHashAtRequest.slice(0, 16)}…</span>
                    </span>
                  </div>
                  <p className="text-slate-300">{apr.plan.actionDescription}</p>
                  <p className="text-slate-400">
                    <span className="text-slate-300 font-medium">Rationale:</span> {apr.plan.rationale}
                  </p>
                  <p className="text-cyan-300">Expected Result: {apr.plan.expectedResult}</p>
                  {apr.plan.postChecks.length > 0 && (
                    <p className="text-emerald-300/90">
                      Required Verification: {apr.plan.postChecks.join(' · ')}
                    </p>
                  )}
                </div>
              )}

              {apr.status === 'PENDING' ? (
                <div className="flex flex-col lg:flex-row gap-3 pt-1">
                  <input
                    type="text"
                    value={notesById[apr.id] || ''}
                    onChange={(e) => setNotesById({ ...notesById, [apr.id]: e.target.value })}
                    placeholder="Decision rationale or missing evidence request note..."
                    className="flex-1 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-100 placeholder-slate-500"
                  />
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDecision(apr, 'request-evidence')}
                      disabled={processingId === apr.id}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 disabled:opacity-50"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Request More Evidence</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecision(apr, 'reject')}
                      disabled={processingId === apr.id}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmApproveTarget(apr)}
                      disabled={processingId === apr.id}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 border-t border-slate-800/80 pt-3">
                  <div>
                    <span>
                      Decided by: <span className="text-slate-200">{apr.decidedBy || '—'}</span>
                    </span>
                    {apr.decisionNote && <span className="ml-3">· Note: &ldquo;{apr.decisionNote}&rdquo;</span>}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono tabular-nums">{formatTimestamp(apr.decidedAt)}</span>
                    {apr.status === 'APPROVED' && (
                      <button
                        type="button"
                        onClick={() => onNavigate('recovery', apr.incidentId)}
                        className="text-cyan-400 hover:text-cyan-300 font-medium"
                      >
                        Open Runbook Execution →
                      </button>
                    )}
                    {apr.status === 'MORE_EVIDENCE_REQUESTED' && (
                      <button
                        type="button"
                        onClick={() => onNavigate('investigation', apr.incidentId)}
                        className="text-cyan-400 hover:text-cyan-300 font-medium"
                      >
                        Attach Evidence &amp; Re-Investigate →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Summary Modal before Approve */}
      {confirmApproveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-[#0B1220] p-6 shadow-2xl space-y-4 text-xs">
            <div>
              <span className="font-mono text-emerald-400">APPROVAL CONFIRMATION SUMMARY</span>
              <h3 className="text-base font-semibold text-white mt-1">
                Authorize Simulated Recovery Action?
              </h3>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-400">Incident</span>
                <span className="font-mono text-cyan-300">{confirmApproveTarget.incidentId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Pending Action</span>
                <span className="font-medium text-white">{confirmApproveTarget.requestedAction}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Risk Level</span>
                <span className={`font-mono ${severityTextClass(confirmApproveTarget.riskLevel)}`}>
                  {confirmApproveTarget.riskLevel}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-800">
                <span className="text-slate-400 block mb-0.5">Supporting Rationale</span>
                <p className="text-slate-200">{confirmApproveTarget.plan?.rationale || 'Operator review'}</p>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Expected Outcome</span>
                <p className="text-cyan-300">{confirmApproveTarget.plan?.expectedResult || 'Health restored'}</p>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Required Verification</span>
                <p className="text-emerald-300">
                  {confirmApproveTarget.plan?.postChecks.join(' · ') || 'Independent post-recovery probe'}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmApproveTarget(null)}
                disabled={processingId === confirmApproveTarget.id}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDecision(confirmApproveTarget, 'approve')}
                disabled={processingId === confirmApproveTarget.id}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{processingId === confirmApproveTarget.id ? 'Authorizing...' : 'Confirm & Authorize'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
