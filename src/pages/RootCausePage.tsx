import {
  AlertTriangle,
  ArrowDown,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  GitBranch,
  Link2,
  Play,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DependencyTopology } from '../components/DependencyTopology';
import type { ToastMessage } from '../components/Toast';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type {
  DiagnosticLogRecord,
  Incident,
  IncidentTimelineEvent,
  InvestigationRecord,
  RootCauseCorrelation,
  SymptomCauseLink,
} from '../types/nexus';
import type { NavTab } from '../types/nav';
import { formatTimestamp, severityTextClass, statusLabel } from '../utils/format';

interface RootCausePageProps {
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

export function RootCausePage({
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
  onToast,
}: RootCausePageProps) {
  const { isDemoMode } = useOperatingMode();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [activeIncident, setActiveIncident] = useState<Incident | null>(null);
  const [latestInvestigation, setLatestInvestigation] = useState<InvestigationRecord | null>(null);
  const [correlation, setCorrelation] = useState<RootCauseCorrelation | null>(null);
  const [timeline, setTimeline] = useState<IncidentTimelineEvent[]>([]);
  const [symptomCauseLinks, setSymptomCauseLinks] = useState<SymptomCauseLink[]>([]);
  const [logs, setLogs] = useState<DiagnosticLogRecord[]>([]);
  const [selectedHypothesisId, setSelectedHypothesisId] = useState<string | null>(null);
  const [rawLogExpanded, setRawLogExpanded] = useState(false);
  const [loading, setLoading] = useState(true);

  const targetId = (selectedIncidentId || incidents[0]?.id || '').trim();

  useEffect(() => {
    nexusApi
      .listIncidents()
      .then((res) => {
        setIncidents(res.incidents);
        if (!selectedIncidentId && res.incidents[0]) {
          onSelectIncident(res.incidents[0].id);
        } else if (res.incidents.length === 0) {
          setLoading(false);
        }
      })
      .catch((err) => {
        setLoading(false);
        onToast('error', 'Failed to load incidents', err instanceof Error ? err.message : undefined);
      });
  }, [isDemoMode]);

  const loadData = useCallback(async (id: string) => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [analysisRes, logsRes] = await Promise.all([
        nexusApi.getAnalysis(id),
        nexusApi.listLogs(id),
      ]);
      setActiveIncident(analysisRes.incident);
      setLatestInvestigation(analysisRes.latestInvestigation);
      setCorrelation(analysisRes.correlation ?? null);
      setTimeline(analysisRes.timeline ?? []);
      setSymptomCauseLinks(analysisRes.symptomCauseLinks ?? analysisRes.report?.symptomCauseLinks ?? []);
      setLogs(logsRes.logs);
      setSelectedHypothesisId(analysisRes.latestInvestigation?.report?.hypotheses?.[0]?.id ?? null);
    } catch (err) {
      onToast('error', 'Failed to load root-cause data', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (targetId) {
      void loadData(targetId);
    } else {
      setActiveIncident(null);
      setLatestInvestigation(null);
      setLoading(false);
    }
  }, [targetId, isDemoMode, loadData]);

  const report = latestInvestigation?.report ?? null;
  const hypotheses = report?.hypotheses ?? [];
  const selectedHyp = hypotheses.find((h) => h.id === selectedHypothesisId) || hypotheses[0] || null;
  const observedEvidence = report?.observedEvidence ?? [];
  const missingInformation = report?.missingInformation ?? [];

  const allContributingFactors = Array.from(
    new Set(hypotheses.flatMap((h) => h.contributingFactors || []))
  );

  return (
    <div className="space-y-6">
      {/* Selector Header */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="min-w-[260px] flex-1 max-w-md">
            <label className="block text-[11px] text-slate-400 mb-1">Root-Cause Intelligence Target Incident</label>
            <select
              value={targetId}
              disabled={incidents.length === 0}
              onChange={(e) => onSelectIncident(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-100 disabled:opacity-50"
            >
              {incidents.length === 0 ? (
                <option value="">{isDemoMode ? 'No active incidents in Demo Store' : 'No active incidents in Firestore'}</option>
              ) : (
                incidents.map((inc) => (
                  <option key={inc.id} value={inc.id}>
                    {inc.id} [{inc.severity}] — {inc.title}
                  </option>
                ))
              )}
            </select>
          </div>

          {report && (
            <div className="text-xs pt-4 flex items-center gap-3">
              <span className="text-slate-400">
                Engine:{' '}
                <span className={latestInvestigation?.provider === 'GEMINI' ? 'text-emerald-400 font-mono' : 'text-amber-300 font-mono'}>
                  {latestInvestigation?.provider === 'GEMINI' ? 'GEMINI AI' : 'DEMO ANALYZER'}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-mono font-semibold ${
                  report.evidenceSufficiency === 'SUFFICIENT'
                    ? 'text-emerald-400'
                    : report.evidenceSufficiency === 'PARTIAL'
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                COVERAGE: {report.evidenceSufficiency}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!targetId}
            onClick={() => targetId && onNavigate('investigation', targetId)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-xs text-violet-200 disabled:opacity-50"
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Investigation Engine</span>
          </button>
          <button
            type="button"
            disabled={!targetId}
            onClick={() => targetId && onNavigate('recovery', targetId)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Runbook Execution</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-xs text-slate-400">
          Loading Root-Cause Intelligence Map...
        </div>
      ) : !targetId ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center space-y-3">
          <GitBranch className="w-8 h-8 text-violet-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">
            {isDemoMode ? 'No Incidents Available in Demo Store' : 'No Incidents Available in Firestore'}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Create an incident or inject a QBite scenario first, then run an AI Investigation to populate the causal graph.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('incidents')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            <span>Open Incident Explorer</span>
          </button>
        </div>
      ) : !report || !activeIncident ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center space-y-3">
          <GitBranch className="w-8 h-8 text-violet-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">No Investigation Data Available for {targetId}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Run an AI Investigation first to generate the causal tree, evidence-to-hypothesis graph, and cascading risk analysis.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('investigation', targetId)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Investigation for {targetId}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Evidence Coverage Indicator */}
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            <div className="lg:col-span-4 space-y-1">
              <div className="text-xs font-mono text-violet-400">EVIDENCE COVERAGE ASSESSMENT</div>
              <p className="text-lg font-semibold text-white">{report.evidenceSufficiency}</p>
              <p className="text-xs text-slate-400">{report.confidenceEstimate}</p>
            </div>
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-3">
                <span className="text-emerald-400 font-medium block mb-1">
                  Confirmed Direct Evidence ({observedEvidence.length} facts)
                </span>
                <p className="text-slate-300 line-clamp-2">
                  {observedEvidence[0] || 'No confirmed log-level facts recorded.'}
                </p>
              </div>
              <div className="rounded-lg border border-violet-500/30 bg-[#070B14] p-3">
                <span className="text-violet-300 font-medium block mb-1">
                  AI Hypotheses ({hypotheses.length}) · Gaps ({missingInformation.length})
                </span>
                <p className="text-slate-300 line-clamp-2">
                  {missingInformation.join('; ') || 'Primary and secondary hypotheses ranked below.'}
                </p>
              </div>
            </div>
          </div>

          {/* Symptom-to-Root-Cause Relationship Matrix */}
          {symptomCauseLinks.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Symptom-to-Root-Cause Relationship Mapping</h3>
                  <p className="text-xs text-slate-400">
                    Distinguishes confirmed log &amp; telemetry facts from AI-inferred causal hypotheses
                  </p>
                </div>
                <span className="text-[11px] font-mono text-cyan-400">{symptomCauseLinks.length} MAPPED LINKS</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#070B14] text-[11px] text-slate-400">
                      <th className="py-2.5 px-3">Observed Symptom</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Linked Root Cause</th>
                      <th className="py-2.5 px-3">Classification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {symptomCauseLinks.map((lnk, idx) => (
                      <tr key={idx} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 text-slate-200 max-w-xs">{lnk.symptom}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">{lnk.source}</td>
                        <td className="py-2.5 px-3 text-slate-200">{lnk.linkedCause}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                          <span
                            className={
                              lnk.classification === 'CONFIRMED_EVIDENCE' ? 'text-emerald-400' : 'text-violet-300'
                            }
                          >
                            {lnk.classification === 'CONFIRMED_EVIDENCE' ? 'CONFIRMED EVIDENCE' : 'AI HYPOTHESIS'} ({lnk.confidence})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Visual Causal Tree */}
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-violet-400" />
                <h3 className="text-sm font-semibold text-white">Causal Reasoning Chain</h3>
              </div>
              <span className="text-[11px] font-mono text-slate-400">EVIDENCE-TO-HYPOTHESIS TRACE</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch text-xs">
              <div className="rounded-lg border border-rose-500/40 bg-[#070B14] p-4 space-y-1.5">
                <span className="font-mono text-[11px] text-rose-400">1. INCIDENT TRIGGER</span>
                <p className="font-semibold text-white">
                  {activeIncident.id} · {activeIncident.affectedService}
                </p>
                <p className="text-slate-400">{activeIncident.title}</p>
              </div>

              <div className="rounded-lg border border-emerald-500/30 bg-[#070B14] p-4 space-y-1.5">
                <span className="font-mono text-[11px] text-emerald-400">2. OBSERVED LOG EVIDENCE</span>
                <ul className="space-y-1 text-slate-300 list-disc pl-4">
                  {observedEvidence.slice(0, 3).map((ev, i) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border border-amber-500/30 bg-[#070B14] p-4 space-y-1.5">
                <span className="font-mono text-[11px] text-amber-400">3. CONTRIBUTING FACTORS</span>
                <ul className="space-y-1 text-slate-300 list-disc pl-4">
                  {allContributingFactors.slice(0, 3).map((cf, i) => (
                    <li key={i}>{cf}</li>
                  ))}
                  {allContributingFactors.length === 0 && <li>Evaluated in hypothesis inspector below</li>}
                </ul>
              </div>
            </div>

            <div className="flex justify-center">
              <ArrowDown className="w-4 h-4 text-slate-600" aria-hidden="true" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch text-xs">
              <div className="rounded-lg border border-violet-500/40 bg-[#070B14] p-4 space-y-1.5">
                <span className="font-mono text-[11px] text-violet-400">4. PRIMARY ROOT-CAUSE HYPOTHESIS</span>
                <p className="font-semibold text-white">{report.primaryRootCause}</p>
                <p className="text-slate-400">{report.rootCauseExplanation}</p>
              </div>

              <div className="rounded-lg border border-slate-700 bg-[#070B14] p-4 space-y-1.5">
                <span className="font-mono text-[11px] text-slate-300">5. RECOMMENDED DIAGNOSTICS</span>
                <ul className="space-y-1 text-slate-300 list-disc pl-4">
                  {(report.recommendedDiagnosticSteps ?? []).slice(0, 3).map((st, i) => (
                    <li key={i}>{st}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border border-blue-500/40 bg-[#070B14] p-4 space-y-2">
                <span className="font-mono text-[11px] text-blue-400">6. RECOVERY OPTIONS (SIMULATED)</span>
                {(report.recommendedRecoveryActions ?? []).map((act, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-slate-200">
                    <span className="truncate">{act.actionName}</span>
                    <span className={`font-mono text-[11px] shrink-0 ${severityTextClass(act.riskLevel)}`}>
                      {act.riskLevel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Clickable Hypothesis Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Ranked Hypotheses ({hypotheses.length})</h3>
              <div className="space-y-2.5">
                {hypotheses.map((hyp, idx) => {
                  const active = selectedHyp?.id === hyp.id;
                  return (
                    <button
                      key={hyp.id}
                      type="button"
                      onClick={() => setSelectedHypothesisId(hyp.id)}
                      className={`w-full text-left rounded-lg border p-3.5 text-xs transition-colors ${
                        active
                          ? 'border-violet-500/60 bg-violet-500/10'
                          : 'border-slate-800 bg-[#070B14] hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-violet-400">#{idx + 1} · {hyp.id}</span>
                        <span className="font-mono text-slate-300">
                          {hyp.confidencePercent !== null ? `${hyp.confidencePercent}%` : hyp.confidenceLabel}
                        </span>
                      </div>
                      <p className="font-semibold text-white mt-1">{hyp.title}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4 text-xs">
              {selectedHyp && (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="font-mono text-violet-400">HYPOTHESIS INSPECTOR · {selectedHyp.id}</span>
                      <h3 className="text-base font-semibold text-white mt-0.5">{selectedHyp.title}</h3>
                    </div>
                    <span className="font-mono text-slate-200">
                      {selectedHyp.confidencePercent !== null
                        ? `${selectedHyp.confidencePercent}% (${selectedHyp.confidenceLabel})`
                        : selectedHyp.confidenceLabel}
                    </span>
                  </div>

                  <p className="text-slate-300 leading-relaxed">{selectedHyp.explanation}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
                      <p className="font-medium text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Supporting Evidence</span>
                      </p>
                      {(selectedHyp.supportingEvidence ?? []).length === 0 ? (
                        <p className="text-slate-500">None supplied</p>
                      ) : (
                        <ul className="list-disc pl-4 space-y-1 text-slate-300">
                          {(selectedHyp.supportingEvidence ?? []).map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
                      <p className="font-medium text-amber-400 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Contradicting / Missing Evidence</span>
                      </p>
                      {(selectedHyp.contradictingEvidence ?? []).length === 0 &&
                      (!selectedHyp.additionalEvidenceNeeded || selectedHyp.additionalEvidenceNeeded.length === 0) ? (
                        <p className="text-slate-500">None flagged</p>
                      ) : (
                        <ul className="list-disc pl-4 space-y-1 text-slate-300">
                          {(selectedHyp.contradictingEvidence ?? []).map((c, i) => (
                            <li key={`c-${i}`}>{c}</li>
                          ))}
                          {(selectedHyp.additionalEvidenceNeeded || []).map((a, i) => (
                            <li key={`a-${i}`} className="text-amber-300/90">
                              Needed: {a}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                    <span className="text-slate-400 font-medium block mb-1">Confidence Rationale</span>
                    <p className="text-slate-200">{selectedHyp.confidenceRationale}</p>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Related Historical Incidents & Potential Cascading Failures */}
          {correlation && (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Incident Correlations &amp; Potential Cascading Failures
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-amber-300">NO SHARED ROOT-CAUSE ASSUMED</span>
              </div>

              <p className="text-xs text-amber-200/90 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                {correlation.cautionNote}
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3">
                  <h4 className="font-semibold text-white">
                    Potential Cascading Risks ({correlation.cascadingRisks.length})
                  </h4>
                  {correlation.cascadingRisks.length === 0 ? (
                    <p className="text-slate-400">No downstream service propagation edges mapped for this node.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {correlation.cascadingRisks.map((risk, idx) => (
                        <div key={idx} className="rounded border border-slate-800 bg-[#0B1220] p-3 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-cyan-400">
                              {risk.fromService} → {risk.toService}
                            </span>
                            <span className={`font-mono ${severityTextClass(risk.riskLevel)}`}>
                              {risk.riskLevel}
                            </span>
                          </div>
                          <p className="text-slate-300">{risk.detail}</p>
                          <p className="text-[11px] text-slate-500">
                            Protocol: {risk.protocol} · Workflows: {risk.impactedWorkflows.join(', ')}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3">
                  <h4 className="font-semibold text-white">
                    Related Historical Incidents ({correlation.relatedIncidents.length})
                  </h4>
                  {correlation.relatedIncidents.length === 0 ? (
                    <p className="text-slate-400">No historical or connected dependency incidents matched.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {correlation.relatedIncidents.map((rel) => (
                        <button
                          key={rel.incidentId}
                          type="button"
                          onClick={() => onSelectIncident(rel.incidentId)}
                          className="w-full text-left rounded border border-slate-800 bg-[#0B1220] hover:border-cyan-500/40 p-3 space-y-1 transition-colors"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-cyan-400">
                              {rel.incidentId} · {rel.affectedService}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">
                              {rel.relationshipType} · {statusLabel(rel.status)}
                            </span>
                          </div>
                          <p className="font-medium text-white">{rel.title}</p>
                          <p className="text-[11px] text-slate-400">{rel.correlationNote}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <DependencyTopology report={report} affectedService={activeIncident.affectedService} />

          {/* Consolidated Chronological Incident Timeline */}
          {timeline.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Chronological Incident Lifecycle Timeline ({timeline.length})
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-slate-400">DETECT → TRIAGE → RCA → RECOVER → VERIFY</span>
              </div>
              <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
                {timeline.map((ev) => (
                  <div key={ev.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="text-cyan-400">{ev.stage}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-300">{ev.category}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400">{ev.actor}</span>
                      </div>
                      <p className="font-medium text-slate-100">{ev.title}</p>
                      <p className="text-slate-400">{ev.detail}</p>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                      {formatTimestamp(ev.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Expandable Raw Log Evidence Inspector */}
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
            <button
              type="button"
              onClick={() => setRawLogExpanded((v) => !v)}
              className="w-full flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-cyan-400" />
                <span className="text-sm font-semibold text-white">
                  Raw Diagnostic Log Evidence Inspector ({logs.length} bundle{logs.length === 1 ? '' : 's'})
                </span>
              </div>
              {rawLogExpanded ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {rawLogExpanded && (
              <div className="space-y-3 pt-2 border-t border-slate-800">
                {logs.length === 0 ? (
                  <p className="text-xs text-slate-400">No diagnostic log bundles attached to {targetId}.</p>
                ) : (
                  logs.map((bundle) => (
                    <div key={bundle.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-cyan-400">
                          {bundle.id} · {bundle.sourceName}
                        </span>
                        <span className="font-mono text-slate-400">
                          {bundle.entryCount} lines · {bundle.errorCount} errors · {bundle.warningCount} warnings
                        </span>
                      </div>
                      {bundle.analysisSummary.promptInjectionDetected && (
                        <div className="text-[11px] text-amber-300 flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Suspicious instruction-like lines quarantined inside untrusted data delimiters.</span>
                        </div>
                      )}
                      <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                        {bundle.rawContent}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
