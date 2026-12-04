import {
  BookOpen,
  CheckCircle2,
  Edit3,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { NavTab } from '../types/nav';
import type {
  IncidentCategory,
  RecoveryActionType,
  RiskLevel,
  RunbookRecord,
} from '../types/nexus';
import { formatTimestamp, severityTextClass } from '../utils/format';

interface RunbookLibraryPageProps {
  operatorName: string;
  selectedIncidentId?: string | null;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const ACTION_OPTIONS: RecoveryActionType[] = [
  'SIMULATED_RESTART',
  'SIMULATED_WORKLOAD_THROTTLE',
  'SIMULATED_CONNECTION_RETRY',
  'SIMULATED_CACHE_CLEAR',
  'SIMULATED_KITCHEN_RESYNC',
  'SIMULATED_MENU_SYNC_REFRESH',
  'SIMULATED_NOTIFICATION_RETRY',
  'SIMULATED_LATENCY_MITIGATION',
  'SIMULATED_HEALTH_CHECK',
  'SIMULATED_AVAILABILITY_VERIFY',
  'SIMULATED_MONITOR_ONLY',
];

export function RunbookLibraryPage({
  operatorName,
  selectedIncidentId,
  onNavigate,
  onToast,
}: RunbookLibraryPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [runbooks, setRunbooks] = useState<RunbookRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('RB-001');
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingExistingId, setEditingExistingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Editor form fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<IncidentCategory>('APPLICATION');
  const [actionType, setActionType] = useState<RecoveryActionType>('SIMULATED_RESTART');
  const [riskLevel, setRiskLevel] = useState<RiskLevel>('MEDIUM');
  const [targetServicesText, setTargetServicesText] = useState('order-api');
  const [triggersText, setTriggersText] = useState('');
  const [preconditionsText, setPreconditionsText] = useState('');
  const [diagnosticsText, setDiagnosticsText] = useState('');
  const [actionsText, setActionsText] = useState('');
  const [approvalPolicy, setApprovalPolicy] = useState('Requires Human Operator approval before execution.');
  const [expectedResults, setExpectedResults] = useState('');
  const [verificationText, setVerificationText] = useState('');
  const [rollbackInstructions, setRollbackInstructions] = useState('');

  const loadRunbooks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listRunbooks();
      setRunbooks(res.runbooks);
      setSelectedId((prev) =>
        res.runbooks.length > 0 && !res.runbooks.some((r) => r.id === prev)
          ? res.runbooks[0].id
          : prev
      );
    } catch (err) {
      onToast('error', 'Failed to load Runbook Library', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, onToast]);

  useEffect(() => {
    void loadRunbooks();
  }, [loadRunbooks]);

  const openCreateModal = () => {
    setEditingExistingId(null);
    setName('');
    setDescription('');
    setCategory('APPLICATION');
    setActionType('SIMULATED_HEALTH_CHECK');
    setRiskLevel('LOW');
    setTargetServicesText('order-api');
    setTriggersText('Service latency exceeds 1500ms\nHTTP 5xx rate above 3%');
    setPreconditionsText('Diagnostic logs attached to incident\nAffected service telemetry captured');
    setDiagnosticsText('Inspect recent error burst timestamps\nVerify upstream dependency health');
    setActionsText('Validate health endpoint: Run read-only health verification\nStabilize simulated queue: Apply controlled traffic drain');
    setApprovalPolicy('Requires Human Operator approval before simulated execution.');
    setExpectedResults('Service recovers to HTTP 200 HEALTHY with error rate < 1%.');
    setVerificationText('HTTP 200 health probe returns HEALTHY\nLatency < 300ms');
    setRollbackInstructions('Revert simulated throttle parameters and escalate to senior SRE.');
    setEditorOpen(true);
  };

  const openEditModal = (rb: RunbookRecord) => {
    setEditingExistingId(rb.id);
    setName(rb.name);
    setDescription(rb.description);
    setCategory(rb.category);
    setActionType(rb.actionType);
    setRiskLevel(rb.riskLevel);
    setTargetServicesText(rb.targetServices.join('\n'));
    setTriggersText(rb.triggerConditions.join('\n'));
    setPreconditionsText(rb.preconditions.join('\n'));
    setDiagnosticsText(rb.diagnosticSteps.join('\n'));
    setActionsText(rb.recoveryActions.map((s) => `${s.title}: ${s.detail}`).join('\n'));
    setApprovalPolicy(rb.approvalPolicy);
    setExpectedResults(rb.expectedResults);
    setVerificationText(rb.verificationCriteria.join('\n'));
    setRollbackInstructions(rb.rollbackInstructions);
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const toList = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
    const recoveryActions = toList(actionsText).map((line, i) => {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        return { order: i + 1, title: line.slice(0, colonIdx).trim(), detail: line.slice(colonIdx + 1).trim() };
      }
      return { order: i + 1, title: `Step ${i + 1}`, detail: line };
    });

    const payload: Partial<RunbookRecord> & { actor: string } = {
      name: name.trim(),
      description: description.trim(),
      category,
      actionType,
      riskLevel,
      targetServices: toList(targetServicesText),
      triggerConditions: toList(triggersText),
      preconditions: toList(preconditionsText),
      diagnosticSteps: toList(diagnosticsText),
      recoveryActions,
      approvalPolicy: approvalPolicy.trim(),
      expectedResults: expectedResults.trim(),
      verificationCriteria: toList(verificationText),
      rollbackInstructions: rollbackInstructions.trim(),
      actor: operatorName,
    };

    try {
      const res = editingExistingId
        ? await nexusApi.updateRunbook(editingExistingId, payload)
        : await nexusApi.createRunbook(payload);
      onToast(
        'success',
        editingExistingId ? `Updated Runbook ${res.runbook.id}` : `Created Runbook ${res.runbook.id}`,
        res.runbook.name
      );
      setSelectedId(res.runbook.id);
      setEditorOpen(false);
      await loadRunbooks();
    } catch (err) {
      onToast('error', 'Failed to save runbook', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const selected = runbooks.find((r) => r.id === selectedId) || runbooks[0] || null;

  const handleDeleteRunbook = async () => {
    if (!selected) return;
    setDeleting(true);
    try {
      await nexusApi.deleteRunbook(selected.id, operatorName);
      setDeleteConfirmOpen(false);
      onToast('success', `Deleted Runbook ${selected.id}`);
      await loadRunbooks();
    } catch (err) {
      onToast('error', 'Failed to delete runbook', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <BookOpen className="w-4 h-4" />
            <span>PREDEFINED &amp; CUSTOM RUNBOOK LIBRARY · RB-001 TO RB-009+</span>
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">
            Standardized Recovery Runbooks &amp; Governance Policies
          </h2>
          <p className="text-xs text-slate-400">
            AI Recommendations select strictly from verified library runbooks. Administrators can create or customize procedures below.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Runbook</span>
        </button>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left List */}
        <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#0B1220] p-3 space-y-1.5 max-h-[760px] overflow-y-auto">
          {loading ? (
            <p className="p-4 text-xs text-slate-400">Loading runbooks...</p>
          ) : (
            runbooks.map((rb) => {
              const active = rb.id === selected?.id;
              return (
                <button
                  key={rb.id}
                  type="button"
                  onClick={() => setSelectedId(rb.id)}
                  className={`w-full text-left rounded-lg border p-3 text-xs transition-colors ${
                    active
                      ? 'border-cyan-500/50 bg-cyan-500/10'
                      : 'border-slate-800/80 bg-[#070B14] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-cyan-400 font-semibold">{rb.id}</span>
                    <span className={severityTextClass(rb.riskLevel)}>Risk: {rb.riskLevel}</span>
                  </div>
                  <p className="text-white font-medium mt-1">{rb.name}</p>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1 font-mono">
                    <span>{rb.category}</span>
                    <span>{rb.isCustom ? 'CUSTOM' : 'STANDARD'}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail */}
        <div className="lg:col-span-8">
          {selected ? (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                    <span className="text-cyan-400 font-semibold">{selected.id}</span>
                    <span>·</span>
                    <span>{selected.category}</span>
                    <span>·</span>
                    <span className={severityTextClass(selected.riskLevel)}>Risk: {selected.riskLevel}</span>
                    <span>·</span>
                    <span>Updated {formatTimestamp(selected.updatedAt)}</span>
                  </div>
                  <h3 className="text-lg font-semibold text-white mt-1">{selected.name}</h3>
                  <p className="text-slate-300 mt-1 leading-relaxed">{selected.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(selected)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Edit Runbook</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', selectedIncidentId || undefined)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Match in Investigation</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
                  <span className="font-semibold text-amber-300 block">Trigger Conditions</span>
                  <ul className="list-disc pl-4 text-slate-300 space-y-1">
                    {selected.triggerConditions.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
                  <span className="font-semibold text-cyan-300 block">Mandatory Preconditions</span>
                  <ul className="list-disc pl-4 text-slate-300 space-y-1">
                    {selected.preconditions.map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
                  <span className="font-semibold text-slate-200 block">Diagnostic Steps</span>
                  <ol className="list-decimal pl-4 text-slate-300 space-y-1">
                    {selected.diagnosticSteps.map((d, i) => <li key={i}>{d}</li>)}
                  </ol>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
                  <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Verification Criteria</span>
                  </span>
                  <ul className="list-disc pl-4 text-slate-300 space-y-1">
                    {selected.verificationCriteria.map((v, i) => <li key={i}>{v}</li>)}
                  </ul>
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Simulated Recovery Actions ({selected.recoveryActions.length})</span>
                  <span className="font-mono text-[11px] text-cyan-400">{selected.actionType}</span>
                </div>
                <ol className="space-y-1.5 text-slate-300">
                  {selected.recoveryActions.map((s) => (
                    <li key={s.order}>
                      <span className="font-mono text-cyan-400">{s.order}.</span>{' '}
                      <span className="font-medium text-white">{s.title}:</span> {s.detail}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
                  <span className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Approval Policy</span>
                  </span>
                  <p className="text-slate-300">{selected.approvalPolicy}</p>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
                  <span className="font-semibold text-emerald-300 block">Expected Results</span>
                  <p className="text-slate-300">{selected.expectedResults}</p>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
                  <span className="font-semibold text-rose-300 flex items-center gap-1.5">
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rollback Instructions</span>
                  </span>
                  <p className="text-slate-300">{selected.rollbackInstructions}</p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Create / Edit Runbook Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-3xl rounded-xl border border-slate-700 bg-[#0B1220] p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                {editingExistingId ? `Edit Runbook ${editingExistingId}` : 'Create New Runbook'}
              </h3>
              <button type="button" onClick={() => setEditorOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Runbook Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Target Services (one per line)</label>
                <input
                  value={targetServicesText.replace(/\n/g, ', ')}
                  onChange={(e) => setTargetServicesText(e.target.value.split(',').map((s) => s.trim()).join('\n'))}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as IncidentCategory)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                >
                  {['APPLICATION', 'DATABASE', 'NETWORK', 'SERVER', 'SECURITY', 'CLOUD', 'STORAGE', 'OTHER'].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Simulated Action Type</label>
                  <select
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value as RecoveryActionType)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2 py-2 text-slate-100"
                  >
                    {ACTION_OPTIONS.map((a) => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Risk Level</label>
                  <select
                    value={riskLevel}
                    onChange={(e) => setRiskLevel(e.target.value as RiskLevel)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2 py-2 text-slate-100"
                  >
                    {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Description</label>
              <textarea
                required
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Trigger Conditions (one per line)</label>
                <textarea
                  rows={3}
                  value={triggersText}
                  onChange={(e) => setTriggersText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Preconditions (one per line)</label>
                <textarea
                  rows={3}
                  value={preconditionsText}
                  onChange={(e) => setPreconditionsText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Diagnostic Steps (one per line)</label>
                <textarea
                  rows={3}
                  value={diagnosticsText}
                  onChange={(e) => setDiagnosticsText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Recovery Actions (Title: Detail per line)</label>
                <textarea
                  rows={3}
                  value={actionsText}
                  onChange={(e) => setActionsText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Verification Criteria (one per line)</label>
                <textarea
                  rows={2}
                  value={verificationText}
                  onChange={(e) => setVerificationText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Approval Policy</label>
                <textarea
                  rows={2}
                  value={approvalPolicy}
                  onChange={(e) => setApprovalPolicy(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Expected Results</label>
                <input
                  value={expectedResults}
                  onChange={(e) => setExpectedResults(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Rollback Instructions</label>
                <input
                  value={rollbackInstructions}
                  onChange={(e) => setRollbackInstructions(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button type="button" onClick={() => setEditorOpen(false)} className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingExistingId ? 'Save Changes' : 'Create Runbook'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={deleteConfirmOpen}
        title={`Delete Runbook ${selected?.id || ''}?`}
        description={
          isDemoMode
            ? 'This removes this recovery runbook from your local Demo Sandbox and logs an audit entry.'
            : 'This permanently removes this recovery runbook from Cloud Firestore and logs an audit entry.'
        }
        confirmLabel="Delete Runbook"
        destructive
        busy={deleting}
        onConfirm={() => void handleDeleteRunbook()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
