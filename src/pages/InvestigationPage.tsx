import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  FilePlus2,
  FileWarning,
  GitBranch,
  Play,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopilotPanel } from '../components/CopilotPanel';
import { DependencyTopology } from '../components/DependencyTopology';
import { nexusApi } from '../services/api';
import type { Incident, InvestigationRecord, RecoveryActionType } from '../types/nexus';
import type { NavTab } from '../types/nav';
import { formatTimestamp, severityTextClass } from '../utils/format';

interface InvestigationPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const PROGRESS_LABELS = [
  '1. Incident Understanding — Reading metadata & service impact',
  '2. Diagnostic Collection — Gathering attached log bundles',
  '3. Service & Environment Mapping — Resolving NEXUS MART topology',
  '4. Evidence Gap Analysis — Checking missing telemetry & dumps',
  '5. Evidence Evaluation — Correlating errors & timing patterns',
  '6. Root-Cause Hypothesis Generation — Formulating ranked causes',
  '7. Hypothesis Ranking — Scoring evidence & confidence',
  '8. Recovery Recommendations — Selecting safe simulated options',
  '9. Structured Investigation Report — Finalizing audit artifact',
];

export function InvestigationPage({
  operatorName,
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
  onToast,
  onDataChanged,
}: InvestigationPageProps) {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [activeIncident, setActiveIncident] = useState<Incident | null>(null);
  const [investigations, setInvestigations] = useState<InvestigationRecord[]>([]);
  const [latestInvestigation, setLatestInvestigation] = useState<InvestigationRecord | null>(null);
  const [logsCount, setLogsCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [investigating, setInvestigating] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [investigationError, setInvestigationError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'report' | 'root-cause'>('report');
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [logUploadOpen, setLogUploadOpen] = useState(false);
  const [quickLogs, setQuickLogs] = useState('');
  const [uploadingLogs, setUploadingLogs] = useState(false);

  const targetId = (selectedIncidentId || incidents[0]?.id || '').trim();

  useEffect(() => {
    nexusApi
      .listIncidents()
      .then((res) => {
        setIncidents(res.incidents);
        if (!selectedIncidentId && res.incidents[0]) {
          onSelectIncident(res.incidents[0].id);
        }
      })
      .catch((err) => onToast('error', 'Failed to load incidents', err instanceof Error ? err.message : undefined));
  }, []);

  const loadAnalysis = async (id: string, preserveAlerts = false) => {
    const cleanId = id.trim();
    if (!cleanId) return;
    setLoading(true);
    if (!preserveAlerts) {
      setWarningMessage(null);
      setInvestigationError(null);
      setLatestInvestigation(null);
      setInvestigations([]);
    }
    try {
      const res = await nexusApi.getAnalysis(cleanId);
      setActiveIncident(res.incident);
      setInvestigations(res.investigations);
      setLatestInvestigation(res.latestInvestigation);
      setLogsCount(res.logsCount);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load analysis.';
      if (!preserveAlerts) setInvestigationError(msg);
      onToast('error', 'Failed to load analysis', msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (targetId) {
      void loadAnalysis(targetId, false);
    }
  }, [targetId]);

  const handleInvestigate = async (useDemoFallback = false) => {
    if (investigating) return;
    if (!targetId || !/^[A-Za-z0-9_-]{3,40}$/.test(targetId)) {
      const validationMsg = 'Please select a valid incident before starting an investigation.';
      setInvestigationError(validationMsg);
      onToast('error', 'Invalid Incident Selection', validationMsg);
      return;
    }

    setInvestigating(true);
    setStageIndex(0);
    setWarningMessage(null);
    setInvestigationError(null);

    const timer = setInterval(() => {
      setStageIndex((prev) => (prev < PROGRESS_LABELS.length - 1 ? prev + 1 : prev));
    }, 280);

    try {
      const res = await nexusApi.investigateIncident(targetId, operatorName, useDemoFallback);
      const validRecord = res?.investigation;
      if (!validRecord || !validRecord.report || typeof validRecord.report.primaryRootCause !== 'string') {
        throw new Error('Server returned an incomplete investigation report.');
      }

      setLatestInvestigation(validRecord);
      setInvestigations((prev) => [validRecord, ...prev.filter((item) => item.id !== validRecord.id)]);
      if (res.warning) {
        setWarningMessage(res.warning);
      } else if (validRecord.provider === 'DEMO_DETERMINISTIC') {
        setWarningMessage(
          validRecord.apiStatusDetail ||
            'Report generated separately by the Deterministic Demo Analyzer rather than Gemini.'
        );
      }

      onToast(
        validRecord.provider === 'GEMINI' ? 'success' : 'warning',
        validRecord.provider === 'GEMINI'
          ? `Gemini Investigation Complete (${targetId})`
          : `Demo Analyzer Complete (${targetId})`,
        res.warning || `Primary hypothesis: ${validRecord.report.primaryRootCause}`
      );

      await loadAnalysis(targetId, true);
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upstream investigation request failed.';
      setInvestigationError(msg);
      onToast(
        'error',
        useDemoFallback ? 'Demo Analyzer Error' : 'Gemini Upstream Investigation Error',
        msg
      );
    } finally {
      clearInterval(timer);
      setInvestigating(false);
    }
  };

  const handleGeneratePlan = async (actionType?: RecoveryActionType) => {
    if (!targetId) return;
    setCreatingPlan(true);
    try {
      const res = await nexusApi.createRecoveryPlan(targetId, actionType, operatorName);
      onToast(
        'success',
        `Recovery Plan ${res.recoveryPlan.id} Created`,
        `Approval request ${res.approval.id} queued for human sign-off.`
      );
      onDataChanged();
      onNavigate('recovery', targetId);
    } catch (err) {
      onToast('error', 'Could not create recovery plan', err instanceof Error ? err.message : undefined);
    } finally {
      setCreatingPlan(false);
    }
  };

  const handleAttachQuickLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetId || !quickLogs.trim()) return;
    setUploadingLogs(true);
    try {
      await nexusApi.submitLogs(targetId, quickLogs, 'operator-quick-attach.log', operatorName);
      setQuickLogs('');
      setLogUploadOpen(false);
      onToast('success', `Diagnostic logs attached to ${targetId}`, 'Re-run investigation to analyze new telemetry.');
      await loadAnalysis(targetId, true);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to attach logs', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingLogs(false);
    }
  };

  const report = latestInvestigation?.report ?? null;

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="min-w-[260px] flex-1 max-w-md">
            <label className="block text-[11px] text-slate-400 mb-1">NEXUS Intelligence Engine · Target Incident</label>
            <select
              value={targetId}
              onChange={(e) => onSelectIncident(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-100"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} [{inc.severity}] — {inc.title}
                </option>
              ))}
            </select>
          </div>

          {activeIncident && (
            <div className="text-xs text-slate-400 pt-4">
              <span>Service: </span>
              <span className="font-mono text-slate-200">{activeIncident.affectedService}</span>
              <span className="mx-2">·</span>
              <span>Log Bundles: </span>
              <span className={`font-mono ${logsCount === 0 ? 'text-amber-400' : 'text-cyan-400'}`}>{logsCount}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLogUploadOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>Attach Logs</span>
          </button>

          <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-800 bg-[#070B14] text-xs">
            <button
              type="button"
              onClick={() => setSubTab('report')}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                subTab === 'report' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              9-Stage Report
            </button>
            <button
              type="button"
              onClick={() => setSubTab('root-cause')}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                subTab === 'root-cause' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Topology &amp; Causal Map
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleInvestigate(false)}
            disabled={investigating || !targetId}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{investigating ? 'Investigating...' : 'Run Gemini Investigation'}</span>
          </button>
        </div>
      </div>

      {/* Inline Quick Log Attachment */}
      {logUploadOpen && (
        <form onSubmit={handleAttachQuickLogs} className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">Attach Diagnostic Logs to {targetId}</span>
            <button type="button" onClick={() => setLogUploadOpen(false)} className="text-slate-400 hover:text-white">
              Close
            </button>
          </div>
          <textarea
            rows={4}
            value={quickLogs}
            onChange={(e) => setQuickLogs(e.target.value)}
            placeholder="Paste log lines (e.g. 2026-12-03T10:35:00Z ERROR Health check returned HTTP 503)..."
            className="w-full rounded-lg border border-slate-700 bg-[#070B14] p-3 font-mono text-slate-100 placeholder-slate-500"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={uploadingLogs || !quickLogs.trim()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
            >
              {uploadingLogs ? 'Uploading...' : 'Attach & Analyze Logs'}
            </button>
          </div>
        </form>
      )}

      {/* Explicit Upstream Error Display with Retry or Separate Demo Analyzer */}
      {investigationError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Gemini investigation unavailable — Demo Analyzer can be run separately.
              </p>
              <p className="text-rose-200/85 mt-1 break-words">{investigationError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={investigating}
              onClick={() => void handleInvestigate(false)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
            >
              Retry Gemini
            </button>
            <button
              type="button"
              disabled={investigating}
              onClick={() => void handleInvestigate(true)}
              className="px-3 py-1.5 rounded-lg border border-slate-600 bg-[#070B14] hover:bg-slate-800 text-slate-200 disabled:opacity-50"
            >
              Run Demo Analyzer
            </button>
          </div>
        </div>
      )}

      {/* Warning if Demo Analyzer selected separately */}
      {(warningMessage || latestInvestigation?.provider === 'DEMO_DETERMINISTIC') && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">DETERMINISTIC DEMO ANALYZER (Separate Non-Gemini Engine)</p>
            <p className="text-amber-200/80 mt-0.5">
              {warningMessage ||
                'This report was generated by the deterministic Demo Analyzer rather than live Gemini AI.'}
            </p>
          </div>
        </div>
      )}

      {/* Saved Investigation History Selector */}
      {investigations.length > 1 && !investigating && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-400">
            Saved investigation runs for <span className="font-mono text-slate-200">{targetId}</span> ({investigations.length})
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {investigations.slice(0, 5).map((item) => {
              const active = latestInvestigation?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setLatestInvestigation(item);
                    setWarningMessage(
                      item.provider === 'DEMO_DETERMINISTIC'
                        ? item.apiStatusDetail || 'Loaded Demo Analyzer record.'
                        : null
                    );
                  }}
                  className={`px-2.5 py-1 rounded-md border font-mono transition-colors ${
                    active
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-[#070B14] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.id} · {item.provider === 'GEMINI' ? 'Gemini' : 'Demo'}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Honest Investigation Progress */}
      {investigating && (
        <div className="rounded-xl border border-cyan-500/30 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-300">
            <Brain className="w-4 h-4" />
            <span>Running 9-Stage Evidence-Grounded Investigation...</span>
          </div>
          <div className="space-y-1.5 pt-1">
            {PROGRESS_LABELS.map((label, idx) => (
              <div
                key={label}
                className={`text-xs flex items-center gap-2 ${
                  idx < stageIndex
                    ? 'text-emerald-400'
                    : idx === stageIndex
                      ? 'text-cyan-300 font-medium'
                      : 'text-slate-600'
                }`}
              >
                <span className="font-mono w-4">{idx < stageIndex ? '✓' : idx === stageIndex ? '›' : '·'}</span>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!investigating && !loading && !report && !investigationError && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center space-y-3">
          <Brain className="w-8 h-8 text-cyan-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">No Investigation Run Yet for {targetId}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Run Gemini AI or the separate Deterministic Demo Analyzer to inspect incident metadata and logs across all
            9 structured stages.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={investigating || !targetId}
              onClick={() => void handleInvestigate(false)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Gemini Investigation</span>
            </button>
            <button
              type="button"
              disabled={investigating || !targetId}
              onClick={() => void handleInvestigate(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <span>Run Demo Analyzer</span>
            </button>
          </div>
        </div>
      )}

      {/* Populated Report */}
      {!investigating && report && latestInvestigation && activeIncident && (
        <>
          {subTab === 'report' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left 7 cols */}
              <div className="lg:col-span-7 space-y-5">
                <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono text-cyan-400">{latestInvestigation.id}</span>
                        <span>·</span>
                        <span className={latestInvestigation.provider === 'GEMINI' ? 'text-emerald-400 font-mono' : 'text-amber-300 font-mono'}>
                          {latestInvestigation.provider === 'GEMINI'
                            ? `GEMINI AI (${latestInvestigation.modelName})`
                            : 'DEMO ANALYZER'}
                        </span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{formatTimestamp(latestInvestigation.createdAt)}</span>
                      </div>
                      <h3 className="text-base font-semibold text-white mt-1">Structured Investigation Report</h3>
                    </div>
                    <span
                      className={`text-xs font-mono font-medium px-2.5 py-1 rounded border ${
                        report.evidenceSufficiency === 'SUFFICIENT'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : report.evidenceSufficiency === 'PARTIAL'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                            : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      EVIDENCE: {report.evidenceSufficiency}
                    </span>
                  </div>

                  <p className="text-sm text-slate-200 leading-relaxed">{report.incidentSummary}</p>

                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-300">Primary Root-Cause Hypothesis</span>
                      <span className="text-xs font-mono text-slate-300">{report.confidenceEstimate}</span>
                    </div>
                    <p className="text-sm font-medium text-white">{report.primaryRootCause}</p>
                    <p className="text-xs text-slate-300 leading-relaxed">{report.rootCauseExplanation}</p>
                  </div>
                </div>

                {/* Observed Facts vs Missing Info */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-2.5 text-xs">
                    <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Observed Facts</span>
                    </h4>
                    {(report.observedEvidence ?? []).length === 0 ? (
                      <p className="text-slate-400">No log-level facts observed.</p>
                    ) : (
                      <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                        {(report.observedEvidence ?? []).map((item, idx) => (
                          <li key={idx} className="break-words">{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-2.5 text-xs">
                    <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                      <FileWarning className="w-4 h-4 text-amber-400" />
                      <span>Missing Evidence &amp; Contradictions</span>
                    </h4>
                    <div className="space-y-3">
                      <div>
                        <p className="text-amber-300 font-medium mb-1">Missing Information</p>
                        {(report.missingInformation ?? []).length === 0 ? (
                          <p className="text-slate-400">None flagged.</p>
                        ) : (
                          <ul className="space-y-1 text-slate-300 list-disc pl-4">
                            {(report.missingInformation ?? []).map((m, idx) => (
                              <li key={idx}>{m}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <p className="text-slate-300 font-medium mb-1">Contradicting Evidence</p>
                        {(report.contradictingEvidence ?? []).length === 0 ? (
                          <p className="text-slate-500">None observed in supplied logs.</p>
                        ) : (
                          <ul className="space-y-1 text-slate-300 list-disc pl-4">
                            {(report.contradictingEvidence ?? []).map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Recommended Next Steps */}
                <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-white">Recommended Diagnostics &amp; Recovery</h4>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('root-cause', targetId)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200"
                      >
                        <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Root-Cause Map</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGeneratePlan()}
                        disabled={creatingPlan}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>{creatingPlan ? 'Generating...' : 'Generate Recovery Plan'}</span>
                      </button>
                    </div>
                  </div>

                  {(report.recommendedDiagnosticSteps ?? []).length > 0 && (
                    <div className="text-xs">
                      <p className="text-slate-400 font-medium mb-1.5">Recommended Diagnostic Steps</p>
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {(report.recommendedDiagnosticSteps ?? []).map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {(report.recommendedRecoveryActions ?? []).map((act, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{act.actionName}</span>
                            <span className={`font-mono ${severityTextClass(act.riskLevel)}`}>Risk: {act.riskLevel}</span>
                          </div>
                          <p className="text-slate-400 mt-1">{act.reason}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleGeneratePlan(act.actionType)}
                          disabled={creatingPlan}
                          className="px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-300 whitespace-nowrap shrink-0"
                        >
                          Create Plan
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right 5 cols: Detailed 9-Stage Investigation Pipeline */}
              <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">9-Stage Investigation Pipeline</h4>
                  <span className="text-[11px] font-mono text-slate-400">INPUTS / OUTPUT / REFS</span>
                </div>
                <div className="space-y-3">
                  {(latestInvestigation.stages || []).map((st) => (
                    <div key={st.step} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">
                          {st.step}. {st.name}
                        </span>
                        <span
                          className={`font-mono text-[11px] shrink-0 ${
                            st.status === 'COMPLETED' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {st.status}
                        </span>
                      </div>
                      <p className="text-slate-400">{st.detail}</p>
                      {(st.inputs?.length || st.output) && (
                        <div className="pt-1.5 border-t border-slate-800/80 grid grid-cols-1 gap-1 text-[11px]">
                          {st.inputs && st.inputs.length > 0 && (
                            <p className="text-slate-400">
                              <span className="text-slate-500">Inputs:</span> {st.inputs.join(', ')}
                            </p>
                          )}
                          {st.output && (
                            <p className="text-cyan-300/90">
                              <span className="text-slate-500">Output:</span> {st.output}
                            </p>
                          )}
                          {st.evidenceRefs && st.evidenceRefs.length > 0 && (
                            <p className="font-mono text-slate-500">
                              Refs: {st.evidenceRefs.join(', ')}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <DependencyTopology report={report} affectedService={activeIncident.affectedService} />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigate('root-cause', targetId)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Open Full Root-Cause Intelligence Map</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* NEXUS Copilot Panel (Grounded Q&A) */}
      {targetId && <CopilotPanel incidentId={targetId} hasReport={Boolean(report)} />}
    </div>
  );
}
