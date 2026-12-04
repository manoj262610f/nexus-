import {
  AlertTriangle,
  Brain,
  Check,
  Copy,
  Download,
  FileUp,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type {
  DiagnosticLogRecord,
  Incident,
  LogStreamSeverity,
  SimulationStreamEvent,
} from '../types/nexus';
import {
  formatPreciseTimestamp,
  formatTimestamp,
  logSeveritySurfaceClass,
} from '../utils/format';
import type { NavTab } from '../types/nav';

interface LogsPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const STREAM_SEVERITIES: LogStreamSeverity[] = ['DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL'];
const STREAM_SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
  'ai-triage',
  'ai-investigator',
  'recovery-orchestrator',
  'approval-center',
  'runbook-engine',
  'verification-engine',
];
const STREAM_CATEGORIES = [
  'TRAFFIC',
  'AUTHENTICATION',
  'ORDER_PROCESSING',
  'MENU_SYNC',
  'KITCHEN_SYNC',
  'NOTIFICATION',
  'DATABASE',
  'WORKER_QUEUE',
  'FAULT_INJECTION',
  'INCIDENT_DETECTION',
  'AI_TRIAGE',
  'AI_INVESTIGATION',
  'APPROVAL_GATE',
  'RECOVERY_EXECUTION',
  'VERIFICATION',
  'SYSTEM',
];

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
  const { isDemoMode, simulationRunning, toggleSimulationRunning } = useOperatingMode();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [logs, setLogs] = useState<DiagnosticLogRecord[]>([]);
  const [activeLogId, setActiveLogId] = useState<string | null>(null);
  const [rawContent, setRawContent] = useState('');
  const [sourceName, setSourceName] = useState('diagnostic-capture.log');
  const [submitting, setSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR_ONLY' | 'SUSPICIOUS'>('ALL');
  const [showRawView, setShowRawView] = useState(false);

  // Centralized Event Stream Log Explorer state
  const [streamEvents, setStreamEvents] = useState<SimulationStreamEvent[]>([]);
  const [totalStoredEvents, setTotalStoredEvents] = useState(0);
  const [liveModeIsolated, setLiveModeIsolated] = useState(false);
  const [streamLoading, setStreamLoading] = useState(false);
  const [streamSearch, setStreamSearch] = useState('');
  const [streamSeverity, setStreamSeverity] = useState('ALL');
  const [streamService, setStreamService] = useState('ALL');
  const [streamCategory, setStreamCategory] = useState('ALL');
  const [streamIncidentId, setStreamIncidentId] = useState('');
  const [streamFrom, setStreamFrom] = useState('');
  const [streamTo, setStreamTo] = useState('');
  const [quickPreset, setQuickPreset] = useState<'ALL' | 'CRITICAL_ONLY' | 'ERRORS_AND_WARNINGS'>('ALL');
  const [selectedEvent, setSelectedEvent] = useState<SimulationStreamEvent | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const targetIncidentId = selectedIncidentId || incidents[0]?.id || '';

  const loadBundles = useCallback(async () => {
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
  }, [selectedIncidentId, activeLogId, onToast]);

  const loadEventStream = useCallback(
    async (silent = false) => {
      if (!silent) setStreamLoading(true);
      try {
        const res = await nexusApi.listEventLogs({
          severity: streamSeverity,
          service: streamService,
          category: streamCategory,
          incidentId: streamIncidentId.trim() || undefined,
          search: streamSearch.trim() || undefined,
          from: streamFrom ? new Date(streamFrom).toISOString() : undefined,
          to: streamTo ? new Date(streamTo).toISOString() : undefined,
          quickPreset,
          limit: 500,
        });
        setStreamEvents(res.logs);
        setTotalStoredEvents(res.totalStored);
        setLiveModeIsolated(Boolean(res.liveModeIsolated));
        if (selectedEvent && !res.logs.some((item) => item.id === selectedEvent.id)) {
          setSelectedEvent(null);
        }
      } catch (err) {
        if (!silent) {
          onToast('error', 'Failed to load event stream logs', err instanceof Error ? err.message : undefined);
        }
      } finally {
        if (!silent) setStreamLoading(false);
      }
    },
    [
      streamSeverity,
      streamService,
      streamCategory,
      streamIncidentId,
      streamSearch,
      streamFrom,
      streamTo,
      quickPreset,
      selectedEvent,
      onToast,
    ]
  );

  useEffect(() => {
    void loadBundles();
  }, [selectedIncidentId, isDemoMode]);

  useEffect(() => {
    void loadEventStream(false);
  }, [loadEventStream, isDemoMode]);

  useEffect(() => {
    if (!isDemoMode || !simulationRunning) return;
    const timer = window.setInterval(() => {
      void loadEventStream(true);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [isDemoMode, simulationRunning, loadEventStream]);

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
      await Promise.all([loadBundles(), loadEventStream(true)]);
      setActiveLogId(res.log.id);
    } catch (err) {
      onToast('error', 'Failed to submit logs', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    try {
      const res = await nexusApi.exportDemoEventLogs(format, {
        severity: streamSeverity,
        service: streamService,
        category: streamCategory,
        incidentId: streamIncidentId.trim() || undefined,
        search: streamSearch.trim() || undefined,
        from: streamFrom ? new Date(streamFrom).toISOString() : undefined,
        to: streamTo ? new Date(streamTo).toISOString() : undefined,
        quickPreset,
      });
      const mimeType =
        format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8';
      const blob = new Blob([res.content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast('success', `Exported ${streamEvents.length} logs (${format.toUpperCase()})`, res.filename);
    } catch (err) {
      onToast('error', 'Export failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleClearDemoLogs = async () => {
    setClearingLogs(true);
    try {
      await nexusApi.clearDemoEventLogs(operatorName);
      setClearConfirmOpen(false);
      setSelectedEvent(null);
      await loadEventStream(false);
      onToast('info', 'Synthetic demo event logs cleared', 'New events will populate as simulation ticks or faults run.');
    } catch (err) {
      onToast('error', 'Could not clear logs', err instanceof Error ? err.message : undefined);
    } finally {
      setClearingLogs(false);
    }
  };

  const handleCopyEvent = async (ev: SimulationStreamEvent) => {
    const payload = JSON.stringify(ev, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(ev.id);
      onToast('success', `Copied log ${ev.id} to clipboard`);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onToast('warning', 'Clipboard copy unavailable in this browser context');
    }
  };

  const resetStreamFilters = () => {
    setStreamSearch('');
    setStreamSeverity('ALL');
    setStreamService('ALL');
    setStreamCategory('ALL');
    setStreamIncidentId('');
    setStreamFrom('');
    setStreamTo('');
    setQuickPreset('ALL');
  };

  const activeLog = logs.find((l) => l.id === activeLogId) || logs[0] || null;
  const filteredEntries = (activeLog?.parsedEntries || []).filter((entry) => {
    if (levelFilter === 'ERROR_ONLY' && entry.level !== 'ERROR' && entry.level !== 'CRITICAL') return false;
    if (levelFilter === 'SUSPICIOUS' && !entry.suspicious) return false;
    if (searchQuery && !entry.message.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Centralized Synthetic & Live Event Log Explorer */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
              <Terminal className="w-3.5 h-3.5" />
              <span>
                {isDemoMode
                  ? 'CENTRALIZED SYNTHETIC DEMO LOG ENGINE · RETENTION LIMIT 500'
                  : 'LIVE DIAGNOSTIC LOG STREAM (SYNTHETIC GENERATOR ISOLATED)'}
              </span>
            </div>
            <h2 className="text-base font-semibold text-white mt-0.5">
              Real-Time Event Stream &amp; Log Explorer
            </h2>
            <p className="text-xs text-slate-400">
              Showing <span className="font-mono text-slate-200">{streamEvents.length}</span> of{' '}
              <span className="font-mono text-slate-200">{totalStoredEvents}</span> stored event entries
              {isDemoMode ? ' across all 9 QBite services and lifecycle engines.' : ' from real diagnostic log bundles.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isDemoMode && (
              <button
                type="button"
                onClick={toggleSimulationRunning}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono ${
                  simulationRunning
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                }`}
              >
                {simulationRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{simulationRunning ? 'Pause Stream' : 'Resume Stream'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadEventStream(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${streamLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExport('json')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Export CSV</span>
            </button>
            {isDemoMode && (
              <button
                type="button"
                onClick={() => setClearConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Demo Logs</span>
              </button>
            )}
          </div>
        </div>

        {liveModeIsolated && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              LIVE MODE ISOLATION ACTIVE: Synthetic demo log injection and log clearing are disabled so live production telemetry remains isolated.
            </span>
          </div>
        )}

        {/* Quick Presets + Search */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-800 bg-[#070B14]">
            {(
              [
                { id: 'ALL', label: 'All Events' },
                { id: 'CRITICAL_ONLY', label: 'Critical Only' },
                { id: 'ERRORS_AND_WARNINGS', label: 'Errors & Warnings' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setQuickPreset(preset.id)}
                className={`px-2.5 py-1 rounded transition-colors ${
                  quickPreset === preset.id
                    ? preset.id === 'CRITICAL_ONLY'
                      ? 'bg-rose-600/30 text-rose-200 border border-rose-500/40'
                      : 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={streamSearch}
              onChange={(e) => setStreamSearch(e.target.value)}
              placeholder="Search message, traceId, service, incidentId, or JSON details..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] pl-8 pr-3 py-2 text-xs text-slate-100 placeholder-slate-500"
            />
          </div>

          <button
            type="button"
            onClick={resetStreamFilters}
            className="px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-300"
          >
            Reset Filters
          </button>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Severity</label>
            <select
              aria-label="Filter stream by severity"
              value={streamSeverity}
              onChange={(e) => setStreamSeverity(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 text-slate-100"
            >
              <option value="ALL">All Severities</option>
              {STREAM_SEVERITIES.map((sev) => (
                <option key={sev} value={sev}>
                  {sev}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Service</label>
            <select
              aria-label="Filter stream by service"
              value={streamService}
              onChange={(e) => setStreamService(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            >
              <option value="ALL">All Services</option>
              {STREAM_SERVICES.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Event Category</label>
            <select
              aria-label="Filter stream by category"
              value={streamCategory}
              onChange={(e) => setStreamCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            >
              <option value="ALL">All Categories</option>
              {STREAM_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Incident ID</label>
            <select
              aria-label="Filter stream by incident ID"
              value={streamIncidentId}
              onChange={(e) => setStreamIncidentId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            >
              <option value="">All Incidents &amp; Baseline</option>
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} ({inc.affectedService})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">From Time</label>
            <input
              type="datetime-local"
              aria-label="Filter stream from timestamp"
              value={streamFrom}
              onChange={(e) => setStreamFrom(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">To Time</label>
            <input
              type="datetime-local"
              aria-label="Filter stream to timestamp"
              value={streamTo}
              onChange={(e) => setStreamTo(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            />
          </div>
        </div>

        {/* Stream Table + Details Panel Split */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className={`${selectedEvent ? 'xl:col-span-7' : 'xl:col-span-12'} rounded-lg border border-slate-800 bg-[#070B14] overflow-hidden`}>
            {streamEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                <p>No event logs match the active filters or logs have been cleared.</p>
                <p className="text-[11px] text-slate-500">
                  Inject a fault from Scenario Lab / Live Operations or let the live simulation tick to stream new events.
                </p>
              </div>
            ) : (
              <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-800/70 font-mono text-xs">
                {streamEvents.map((ev) => {
                  const active = selectedEvent?.id === ev.id;
                  return (
                    <div
                      key={ev.id}
                      onClick={() => setSelectedEvent(ev)}
                      className={`px-3.5 py-2.5 cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        active ? 'bg-cyan-500/10' : 'hover:bg-slate-800/35'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-slate-500 shrink-0 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${logSeveritySurfaceClass(ev.severity)}`}>
                          {ev.severity}
                        </span>
                        <span className="text-cyan-300 shrink-0">{ev.service}</span>
                        {ev.category && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-slate-400 shrink-0">
                            {ev.category}
                          </span>
                        )}
                        <span className="font-sans text-slate-200 truncate">{ev.message}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        {ev.traceId && <span className="text-[10px] text-slate-500">{ev.traceId}</span>}
                        {ev.incidentId && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate('incidents', ev.incidentId!);
                            }}
                            className="text-[11px] text-cyan-400 hover:underline"
                          >
                            {ev.incidentId}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {selectedEvent && (
            <div className="xl:col-span-5 rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${logSeveritySurfaceClass(selectedEvent.severity)}`}>
                      {selectedEvent.severity}
                    </span>
                    <span className="text-cyan-400">{selectedEvent.id}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-white mt-1.5">{selectedEvent.message}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="p-1 text-slate-400 hover:text-white"
                  aria-label="Close log details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-800 bg-[#0B1220] p-3">
                <div>
                  <span className="text-[11px] text-slate-500 block">Timestamp</span>
                  <span className="font-mono text-slate-200 tabular-nums">{selectedEvent.timestamp}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Service</span>
                  <span className="font-mono text-cyan-300">{selectedEvent.service}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Event Category</span>
                  <span className="font-mono text-slate-200">{selectedEvent.category || 'SYSTEM'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Trace ID</span>
                  <span className="font-mono text-slate-200">{selectedEvent.traceId || '—'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Event Source</span>
                  <span className="font-mono text-slate-300">{selectedEvent.source || 'simulation-engine'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Incident ID</span>
                  <span className="font-mono text-cyan-300">{selectedEvent.incidentId || 'None'}</span>
                </div>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 font-medium block mb-1">Diagnostic Details</span>
                <pre className="rounded-lg border border-slate-800 bg-[#0B1220] p-3 font-mono text-[11px] text-slate-200 overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(selectedEvent.details || {}, null, 2)}
                </pre>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCopyEvent(selectedEvent)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-slate-200"
                >
                  {copiedId === selectedEvent.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                  )}
                  <span>{copiedId === selectedEvent.id ? 'Copied' : 'Copy Log Details'}</span>
                </button>
                {selectedEvent.incidentId && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('incidents', selectedEvent.incidentId!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                    >
                      <span>Open Associated Incident</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('investigation', selectedEvent.incidentId!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-300"
                    >
                      <Brain className="w-3.5 h-3.5" />
                      <span>Investigate</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Top Intake Panel (Diagnostic Log Bundles) */}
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
                  Bundle Explorer · <span className="font-mono text-cyan-400">{activeLog.sourceName}</span>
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

      <ConfirmModal
        open={clearConfirmOpen}
        title="Clear Synthetic Demo Event Logs?"
        description="This clears the synthetic demo event log stream in your local Demo Sandbox. Incident records, runbooks, and audit entries are preserved, and future simulation ticks or fault injections will emit fresh logs."
        confirmLabel="Clear Demo Logs"
        destructive
        busy={clearingLogs}
        onConfirm={() => void handleClearDemoLogs()}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
