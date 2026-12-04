import { AlertTriangle, Brain, FileUp, Search, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { DiagnosticLogRecord, Incident } from '../types/nexus';
import { formatTimestamp } from '../utils/format';
import type { NavTab } from '../types/nav';

interface LogsPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const SAMPLE_DIAGNOSTIC_LOG = `${new Date(Date.now() - 180000).toISOString()} WARNING: CPU utilization above threshold (91.4%) on worker-04
${new Date(Date.now() - 140000).toISOString()} ERROR: Database connection timeout after 5000ms (pool primary)
${new Date(Date.now() - 110000).toISOString()} ERROR: Application health check failed on /healthz
${new Date(Date.now() - 90000).toISOString()} ERROR: HTTP 503 Service Unavailable returned to ingress
${new Date(Date.now() - 60000).toISOString()} ERROR: Connection refused on downstream cache 10.12.4.9:6379`;

export function LogsPage({
  operatorName,
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
  onToast,
}: LogsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [logs, setLogs] = useState<DiagnosticLogRecord[]>([]);
  const [activeLogId, setActiveLogId] = useState<string | null>(null);
  const [rawContent, setRawContent] = useState('');
  const [sourceName, setSourceName] = useState('diagnostic-capture.log');
  const [submitting, setSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR_ONLY' | 'SUSPICIOUS'>('ALL');
  const [showRawView, setShowRawView] = useState(false);

  const targetIncidentId = selectedIncidentId || incidents[0]?.id || '';

  const loadData = async () => {
    try {
      const [incRes, logRes] = await Promise.all([
        nexusApi.listIncidents(),
        nexusApi.listLogs(selectedIncidentId || undefined),
      ]);
      setIncidents(incRes.incidents);
      setLogs(logRes.logs);
      if (logRes.logs.length > 0 && !logRes.logs.some((l) => l.id === activeLogId)) {
        setActiveLogId(logRes.logs[0].id);
      } else if (logRes.logs.length === 0) {
        setActiveLogId(null);
      }
    } catch (err) {
      onToast('error', 'Failed to load logs', err instanceof Error ? err.message : undefined);
    }
  };

  useEffect(() => {
    void loadData();
  }, [selectedIncidentId, isDemoMode]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(log|txt|json|csv|out)$/i.test(file.name)) {
      onToast('error', 'Unsupported file format', 'Upload .log, .txt, .json, .csv, or .out text files only.');
      return;
    }
    if (file.size > 100_000) {
      onToast('error', 'File exceeds 100KB limit', 'Please trim the diagnostic capture to under 100KB.');
      return;
    }
    const text = await file.text();
    setSourceName(file.name);
    setRawContent(text);
    onToast('info', `Loaded ${file.name} (${text.split(/\r?\n/).length} lines)`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetIncidentId) {
      onToast('warning', 'Select an incident first');
      return;
    }
    if (!rawContent.trim()) {
      onToast('warning', 'Log content is empty');
      return;
    }
    setSubmitting(true);
    try {
      const res = await nexusApi.submitLogs(targetIncidentId, rawContent, sourceName, operatorName);
      onToast('success', `Attached ${res.log.entryCount} log lines to ${targetIncidentId}`);
      setRawContent('');
      await loadData();
      setActiveLogId(res.log.id);
    } catch (err) {
      onToast('error', 'Failed to submit logs', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const activeLog = logs.find((l) => l.id === activeLogId) || logs[0] || null;
  const filteredEntries = (activeLog?.parsedEntries || []).filter((entry) => {
    if (levelFilter === 'ERROR_ONLY' && entry.level !== 'ERROR' && entry.level !== 'CRITICAL') return false;
    if (levelFilter === 'SUSPICIOUS' && !entry.suspicious) return false;
    if (searchQuery && !entry.message.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-5">
      {/* Top Intake Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleSubmit} className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Submit Diagnostic Logs</h2>
              <p className="text-xs text-slate-400">
                Original log text is preserved verbatim and treated strictly as untrusted telemetry data.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setRawContent(SAMPLE_DIAGNOSTIC_LOG);
                setSourceName('sample-outage-capture.log');
              }}
              className="text-xs text-cyan-400 hover:text-cyan-300"
            >
              Insert sample error log
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-300 mb-1">Associate with Incident</label>
              <select
                value={targetIncidentId}
                onChange={(e) => onSelectIncident(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B1222] px-3 py-2 text-slate-100"
              >
                {incidents.map((inc) => (
                  <option key={inc.id} value={inc.id}>
                    {inc.id} — {inc.title.slice(0, 48)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Source Filename</label>
              <input
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B1222] px-3 py-2 text-slate-100 font-mono"
              />
            </div>
          </div>

          <textarea
            rows={5}
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            placeholder="Paste raw log lines (e.g. ERROR: Database connection timeout...)"
            className="w-full rounded-lg border border-slate-700 bg-[#0B1222] p-3 font-mono text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-700 bg-[#0B1222] hover:bg-slate-800/70 text-xs text-slate-300 cursor-pointer">
              <FileUp className="w-3.5 h-3.5 text-cyan-400" />
              <span>Upload .log / .txt</span>
              <input type="file" accept=".log,.txt,.json,.csv,.out" onChange={handleFileUpload} className="hidden" />
            </label>

            <div className="flex items-center gap-2">
              {targetIncidentId && (
                <button
                  type="button"
                  onClick={() => onNavigate('investigation', targetIncidentId)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-xs text-slate-200"
                >
                  <Brain className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Investigate {targetIncidentId}</span>
                </button>
              )}
              <button
                type="submit"
                disabled={submitting || !rawContent.trim()}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
              >
                {submitting ? 'Analyzing...' : 'Submit & Analyze Logs'}
              </button>
            </div>
          </div>
        </form>

        {/* Stored Log Bundles Selector */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Submitted Log Bundles</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">{logs.length} bundle(s)</span>
          </div>
          {logs.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No diagnostic logs submitted for this filter.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {logs.map((log) => (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => setActiveLogId(log.id)}
                  className={`w-full text-left rounded-lg border p-3 text-xs transition-colors ${
                    activeLog?.id === log.id
                      ? 'border-cyan-500/60 bg-cyan-500/10'
                      : 'border-slate-800 bg-[#0B1222] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-cyan-300">
                      {log.incidentId} · {log.sourceName}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">{log.entryCount} lines</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-400 mt-1">
                    <span className="text-rose-400">{log.errorCount} errors</span>
                    <span>·</span>
                    <span className="text-amber-400">{log.warningCount} warnings</span>
                    <span>·</span>
                    <span>{formatTimestamp(log.createdAt)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Analysis & Parsed Entries */}
      {activeLog && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Log Explorer · <span className="font-mono text-cyan-400">{activeLog.sourceName}</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Original raw logs preserved separately from automated pattern extraction.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRawView((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1222] text-xs text-slate-300 hover:text-white"
                >
                  {showRawView ? 'Parsed Table View' : 'View Verbatim Raw Log'}
                </button>
              </div>
            </div>

            {activeLog.analysisSummary.promptInjectionDetected && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <div>
                  <span className="font-semibold">Prompt-Injection Guardrail Triggered:</span> Instruction-like text
                  inside this log was flagged and neutralized as untrusted telemetry data.
                </div>
              </div>
            )}

            {showRawView ? (
              <pre className="rounded-lg border border-slate-800 bg-[#080D1A] p-4 font-mono text-xs text-slate-200 overflow-x-auto whitespace-pre-wrap">
                {activeLog.rawContent}
              </pre>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter log messages..."
                      className="w-full rounded-lg border border-slate-700 bg-[#0B1222] pl-8 pr-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-[#0B1222] rounded-lg border border-slate-800 text-xs">
                    {(['ALL', 'ERROR_ONLY', 'SUSPICIOUS'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setLevelFilter(mode)}
                        className={`px-2.5 py-1 rounded transition-colors ${
                          levelFilter === mode ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {mode === 'ALL' ? 'All Lines' : mode === 'ERROR_ONLY' ? 'Errors Only' : 'Suspicious'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0B1222] border-b border-slate-800 text-[11px] text-slate-400">
                        <th className="py-2 px-3 w-12">#</th>
                        <th className="py-2 px-3">Timestamp</th>
                        <th className="py-2 px-3">Severity</th>
                        <th className="py-2 px-3">Message &amp; Event Detection</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono">
                      {filteredEntries.map((entry) => (
                        <tr
                          key={entry.lineNumber}
                          className={entry.suspicious ? 'bg-rose-500/5' : 'hover:bg-slate-800/30'}
                        >
                          <td className="py-2 px-3 text-slate-500 tabular-nums">{entry.lineNumber}</td>
                          <td className="py-2 px-3 text-slate-400 tabular-nums whitespace-nowrap">
                            {entry.timestamp || '—'}
                          </td>
                          <td
                            className={`py-2 px-3 font-semibold whitespace-nowrap ${
                              entry.level === 'CRITICAL' || entry.level === 'ERROR'
                                ? 'text-rose-400'
                                : entry.level === 'WARNING'
                                  ? 'text-amber-400'
                                  : 'text-slate-300'
                            }`}
                          >
                            {entry.level}
                          </td>
                          <td className="py-2 px-3 text-slate-200 break-words">
                            <div>{entry.message}</div>
                            {entry.suspiciousReason && (
                              <div className="font-sans text-[11px] text-amber-300 mt-0.5 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                {entry.suspiciousReason}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Deterministic Pattern & Missing Evidence Summary */}
          <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-4 text-xs">
            <h3 className="text-sm font-semibold text-white">Pattern &amp; Correlation Summary</h3>

            <div>
              <h4 className="font-medium text-slate-300 mb-1.5">Error Patterns</h4>
              {activeLog.analysisSummary.errorPatterns.length === 0 ? (
                <p className="text-slate-500">No recurring error patterns identified.</p>
              ) : (
                <ul className="space-y-1.5">
                  {activeLog.analysisSummary.errorPatterns.map((p, idx) => (
                    <li key={idx} className="rounded bg-[#0B1222] border border-slate-800 p-2">
                      <div className="flex justify-between text-rose-300 font-mono">
                        <span>{p.level}</span>
                        <span className="tabular-nums">{p.count}x</span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-300 mt-1 break-all">{p.pattern}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h4 className="font-medium text-slate-300 mb-1">Time Correlations</h4>
              <ul className="space-y-1 text-slate-400 list-disc pl-4">
                {activeLog.analysisSummary.timeCorrelations.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="font-medium text-slate-300 mb-1">Inferred Dependencies</h4>
              {activeLog.analysisSummary.inferredDependencies.length === 0 ? (
                <p className="text-slate-500">None inferred from supplied lines.</p>
              ) : (
                <p className="text-cyan-300">{activeLog.analysisSummary.inferredDependencies.join(' · ')}</p>
              )}
            </div>

            <div>
              <h4 className="font-medium text-amber-300 mb-1">Missing Diagnostic Evidence</h4>
              {activeLog.analysisSummary.missingDiagnostics.length === 0 ? (
                <p className="text-slate-400">Primary diagnostic fields present.</p>
              ) : (
                <ul className="space-y-1 text-slate-300 list-disc pl-4">
                  {activeLog.analysisSummary.missingDiagnostics.map((m, idx) => (
                    <li key={idx}>{m}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
