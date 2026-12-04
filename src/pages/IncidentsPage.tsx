import {
  ArrowUpDown,
  Brain,
  Edit3,
  FileText,
  GitBranch,
  MessageSquarePlus,
  Plus,
  Search,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type {
  Incident,
  IncidentCategory,
  IncidentDetailBundle,
  IncidentSeverity,
  IncidentStatus,
  ServiceHealthStatus,
  SimulationStreamEvent,
} from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  formatPreciseTimestamp,
  formatRelativeTime,
  formatTimestamp,
  logSeveritySurfaceClass,
  severityTextClass,
  statusLabel,
  statusTextClass,
} from '../utils/format';

interface IncidentsPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string | null) => void;
  severityFilter?: string;
  onSeverityFilterChange?: (severity: string) => void;
  categoryFilter?: string;
  onCategoryFilterChange?: (category: string) => void;
  statusFilter?: string;
  onStatusFilterChange?: (status: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const CATEGORIES: IncidentCategory[] = [
  'APPLICATION',
  'DATABASE',
  'NETWORK',
  'SERVER',
  'SECURITY',
  'CLOUD',
  'STORAGE',
  'OTHER',
];
const SEVERITIES: IncidentSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const STATUSES: IncidentStatus[] = [
  'OPEN',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'RESOLVING',
  'RESOLVED',
  'CLOSED',
  'FAILED',
];
const KNOWN_SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
  'checkout-web',
  'billing-worker-02',
  'orders-db',
  'payment-gateway-egress',
  'canary-monitor',
  'egress-nat-proxy',
];

export function IncidentsPage({
  operatorName,
  selectedIncidentId,
  onSelectIncident,
  severityFilter: severityFilterProp,
  onSeverityFilterChange,
  categoryFilter: categoryFilterProp,
  onCategoryFilterChange,
  statusFilter: statusFilterProp,
  onStatusFilterChange,
  onNavigate,
  onToast,
  onDataChanged,
}: IncidentsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState(severityFilterProp ?? 'ALL');
  const [categoryFilter, setCategoryFilter] = useState(categoryFilterProp ?? 'ALL');
  const [statusFilter, setStatusFilter] = useState(statusFilterProp ?? 'ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'createdAt' | 'severity' | 'status' | 'id'>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (severityFilterProp !== undefined) {
      setSeverityFilter(severityFilterProp);
    }
  }, [severityFilterProp]);

  useEffect(() => {
    if (categoryFilterProp !== undefined) {
      setCategoryFilter(categoryFilterProp);
    }
  }, [categoryFilterProp]);

  useEffect(() => {
    if (statusFilterProp !== undefined) {
      setStatusFilter(statusFilterProp);
    }
  }, [statusFilterProp]);

  const handleSeverityFilterUpdate = (nextSeverity: string) => {
    setSeverityFilter(nextSeverity);
    onSeverityFilterChange?.(nextSeverity);
  };

  const handleCategoryFilterUpdate = (nextCategory: string) => {
    setCategoryFilter(nextCategory);
    onCategoryFilterChange?.(nextCategory);
  };

  const handleStatusFilterUpdate = (nextStatus: string) => {
    setStatusFilter(nextStatus);
    onStatusFilterChange?.(nextStatus);
  };

  const [bundle, setBundle] = useState<IncidentDetailBundle | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [incidentStreamLogs, setIncidentStreamLogs] = useState<SimulationStreamEvent[]>([]);
  const [explorerLogs, setExplorerLogs] = useState<SimulationStreamEvent[]>([]);
  const [logSeverityFilter, setLogSeverityFilter] = useState<string>('ALL');
  const [logServiceFilter, setLogServiceFilter] = useState<string>('ALL');
  const [logSearch, setLogSearch] = useState<string>('');

  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [customServiceMode, setCustomServiceMode] = useState(false);

  const [formState, setFormState] = useState({
    title: '',
    description: '',
    category: 'APPLICATION' as IncidentCategory,
    severity: 'HIGH' as IncidentSeverity,
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: 'order-api',
    environment: 'qbite-simulation',
    source: 'Custom Incident Builder',
    diagnosticLogs: '',
    logSourceName: 'custom-incident-capture.log',
    telemetryHealth: '' as '' | ServiceHealthStatus,
    telemetryHttpCode: '',
    telemetryCpu: '',
    telemetryMemory: '',
  });

  const loadIncidents = async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listIncidents({
        search,
        severity: severityFilter,
        category: categoryFilter,
        status: statusFilter,
        service: serviceFilter,
        sortBy,
        sortDir,
      });
      setIncidents(res.incidents);
    } catch (err) {
      onToast('error', 'Failed to load incidents', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  const loadExplorerLogs = async () => {
    try {
      const res = await nexusApi.listEventLogs({
        severity: logSeverityFilter,
        service: logServiceFilter,
        search: logSearch.trim() || undefined,
        limit: 80,
      });
      setExplorerLogs(res.logs);
    } catch {
      setExplorerLogs([]);
    }
  };

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    try {
      const [res, streamRes] = await Promise.all([
        nexusApi.getIncidentDetail(id),
        nexusApi.listEventLogs({ incidentId: id, limit: 12 }).catch(() => ({ logs: [] as SimulationStreamEvent[] })),
      ]);
      setBundle(res);
      setIncidentStreamLogs(streamRes.logs);
    } catch (err) {
      onToast('error', 'Failed to load incident details', err instanceof Error ? err.message : undefined);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    void loadIncidents();
  }, [search, severityFilter, categoryFilter, statusFilter, serviceFilter, sortBy, sortDir, isDemoMode]);

  useEffect(() => {
    void loadExplorerLogs();
  }, [logSeverityFilter, logServiceFilter, logSearch, isDemoMode]);

  useEffect(() => {
    if (selectedIncidentId) {
      void loadDetail(selectedIncidentId);
    } else {
      setBundle(null);
      setIncidentStreamLogs([]);
    }
  }, [selectedIncidentId, isDemoMode]);

  const handleLogFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFormState((prev) => ({
          ...prev,
          diagnosticLogs: reader.result as string,
          logSourceName: file.name,
        }));
      }
    };
    reader.readAsText(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const telemetry: Record<string, unknown> = {};
      if (formState.telemetryHealth) telemetry.healthStatus = formState.telemetryHealth;
      if (formState.telemetryHttpCode) telemetry.httpCode = Number(formState.telemetryHttpCode);
      if (formState.telemetryCpu) telemetry.cpuPercent = Number(formState.telemetryCpu);
      if (formState.telemetryMemory) telemetry.memoryPercent = Number(formState.telemetryMemory);

      const res = await nexusApi.createIncident({
        title: formState.title,
        description: formState.description,
        category: formState.category,
        severity: formState.severity,
        affectedApplication: formState.affectedApplication,
        affectedService: formState.affectedService,
        environment: formState.environment,
        source: formState.source,
        reporter: operatorName,
        diagnosticLogs: formState.diagnosticLogs,
        logSourceName: formState.logSourceName,
        syntheticTelemetry: Object.keys(telemetry).length > 0 ? (telemetry as Incident['syntheticTelemetry']) : null,
      });

      onToast(
        'success',
        `Custom Incident ${res.incident.id} Created`,
        res.log ? `Attached ${res.log.entryCount} diagnostic log line(s).` : res.incident.title
      );
      setCreateOpen(false);
      setFormState({
        title: '',
        description: '',
        category: 'APPLICATION',
        severity: 'HIGH',
        affectedApplication: 'QBite – SVCE Smart Cafe',
        affectedService: 'order-api',
        environment: 'qbite-simulation',
        source: 'Custom Incident Builder',
        diagnosticLogs: '',
        logSourceName: 'custom-incident-capture.log',
        telemetryHealth: '',
        telemetryHttpCode: '',
        telemetryCpu: '',
        telemetryMemory: '',
      });
      await loadIncidents();
      onSelectIncident(res.incident.id);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Could not create incident', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = () => {
    if (!bundle) return;
    const inc = bundle.incident;
    setCustomServiceMode(!KNOWN_SERVICES.includes(inc.affectedService));
    setFormState((prev) => ({
      ...prev,
      title: inc.title,
      description: inc.description,
      category: inc.category,
      severity: inc.severity,
      affectedApplication: inc.affectedApplication,
      affectedService: inc.affectedService,
      environment: inc.environment,
      source: inc.source,
    }));
    setEditOpen(true);
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setSubmitting(true);
    try {
      await nexusApi.updateIncident(bundle.incident.id, {
        title: formState.title,
        description: formState.description,
        category: formState.category,
        severity: formState.severity,
        affectedApplication: formState.affectedApplication,
        affectedService: formState.affectedService,
        environment: formState.environment,
        actor: operatorName,
      });
      onToast('success', `Updated ${bundle.incident.id}`);
      setEditOpen(false);
      await Promise.all([loadIncidents(), loadDetail(bundle.incident.id)]);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Update failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (status: IncidentStatus) => {
    if (!bundle) return;
    try {
      await nexusApi.updateIncident(bundle.incident.id, { status, actor: operatorName });
      onToast('info', `${bundle.incident.id} marked ${statusLabel(status)}`);
      await Promise.all([loadIncidents(), loadDetail(bundle.incident.id)]);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to update status', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteIncident = async () => {
    if (!bundle) return;
    const targetId = bundle.incident.id;
    setDeleting(true);
    try {
      await nexusApi.deleteIncident(targetId, operatorName);
      setDeleteConfirmOpen(false);
      setBundle(null);
      onSelectIncident(null);
      onToast('success', `Deleted incident ${targetId}`);
      await loadIncidents();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to delete incident', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle || !noteInput.trim()) return;
    try {
      await nexusApi.addNote(bundle.incident.id, noteInput.trim(), operatorName);
      setNoteInput('');
      onToast('success', 'Investigation note recorded');
      await loadDetail(bundle.incident.id);
    } catch (err) {
      onToast('error', 'Failed to add note', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, title, service..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] pl-9 pr-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <select
            value={severityFilter}
            onChange={(e) => handleSeverityFilterUpdate(e.target.value)}
            aria-label="Filter by severity"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="ALL">All Severities</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => handleCategoryFilterUpdate(e.target.value)}
            aria-label="Filter by category"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="ALL">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            aria-label="Filter by service"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="ALL">All Services</option>
            {KNOWN_SERVICES.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => handleStatusFilterUpdate(e.target.value)}
            aria-label="Filter by status"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="ALL">All Statuses</option>
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {statusLabel(st)}
              </option>
            ))}
          </select>

          {(search ||
            severityFilter !== 'ALL' ||
            categoryFilter !== 'ALL' ||
            serviceFilter !== 'ALL' ||
            statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                handleSeverityFilterUpdate('ALL');
                handleCategoryFilterUpdate('ALL');
                setServiceFilter('ALL');
                handleStatusFilterUpdate('ALL');
              }}
              className="px-2.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-cyan-300"
            >
              Clear Filters
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setCustomServiceMode(false);
            setCreateOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Custom Incident Builder</span>
        </button>
      </div>

      {/* Main Split: Table + Detail */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className={`${bundle ? 'xl:col-span-7' : 'xl:col-span-12'} rounded-xl border border-slate-800 bg-[#0B1220] overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#070B14] text-[11px] font-medium text-slate-400">
                  <th className="py-3 px-4">
                    <button type="button" onClick={() => toggleSort('id')} className="inline-flex items-center gap-1 hover:text-slate-200">
                      ID <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Incident</th>
                  <th className="py-3 px-4">
                    <button type="button" onClick={() => toggleSort('severity')} className="inline-flex items-center gap-1 hover:text-slate-200">
                      Severity <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button type="button" onClick={() => toggleSort('status')} className="inline-flex items-center gap-1 hover:text-slate-200">
                      Status <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Service</th>
                  <th className="py-3 px-4 text-right">
                    <button type="button" onClick={() => toggleSort('createdAt')} className="inline-flex items-center gap-1 hover:text-slate-200">
                      Created <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      Loading incidents...
                    </td>
                  </tr>
                ) : incidents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No incidents match the current search or filter criteria.
                    </td>
                  </tr>
                ) : (
                  incidents.map((inc) => {
                    const isSelected = selectedIncidentId === inc.id;
                    return (
                      <tr
                        key={inc.id}
                        onClick={() => onSelectIncident(inc.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono tabular-nums text-cyan-300 whitespace-nowrap">{inc.id}</td>
                        <td className="py-3 px-4 max-w-xs">
                          <p className="font-medium text-slate-100 truncate">{inc.title}</p>
                          <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                            {inc.category} · {inc.environment} {inc.isDemo ? '· Simulated' : '· Custom'}
                          </p>
                        </td>
                        <td className={`py-3 px-4 font-medium whitespace-nowrap ${severityTextClass(inc.severity)}`}>
                          {inc.severity}
                        </td>
                        <td className={`py-3 px-4 font-medium whitespace-nowrap ${statusTextClass(inc.status)}`}>
                          {statusLabel(inc.status)}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">{inc.affectedService}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                          {formatRelativeTime(inc.createdAt)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Incident Detail Drawer */}
        {selectedIncidentId && (
          <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-5">
            {detailLoading || !bundle ? (
              <p className="text-xs text-slate-400 py-6">Loading incident bundle...</p>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono text-cyan-400">{bundle.incident.id}</span>
                      <span>·</span>
                      <span className={severityTextClass(bundle.incident.severity)}>{bundle.incident.severity}</span>
                      <span>·</span>
                      <span>{bundle.incident.category}</span>
                      <span>·</span>
                      <span className="text-slate-500">{bundle.incident.isDemo ? 'Simulated' : 'Custom'}</span>
                    </div>
                    <h2 className="text-base font-semibold text-white mt-1">{bundle.incident.title}</h2>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={openEditModal}
                      className="p-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800"
                      title="Edit incident"
                      aria-label="Edit incident"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmOpen(true)}
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-300 hover:text-rose-200 hover:bg-rose-500/15"
                      title="Delete incident"
                      aria-label="Delete incident"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectIncident(null)}
                      className="p-1.5 rounded-lg border border-slate-700 text-slate-400 hover:text-white hover:bg-slate-800"
                      aria-label="Close incident details"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{bundle.incident.description}</p>

                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs">
                  <div>
                    <span className="text-slate-500 block">Application</span>
                    <span className="text-slate-200">{bundle.incident.affectedApplication}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Service</span>
                    <span className="font-mono text-slate-200">{bundle.incident.affectedService}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Environment</span>
                    <span className="font-mono text-slate-200">{bundle.incident.environment}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Status</span>
                    <select
                      value={bundle.incident.status}
                      onChange={(e) => void handleStatusChange(e.target.value as IncidentStatus)}
                      className="mt-0.5 bg-[#0B1220] border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
                    >
                      {STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {statusLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {bundle.incident.syntheticTelemetry && (
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 grid grid-cols-4 gap-2 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-500 block">Health</span>
                      <span className="font-mono text-slate-200">
                        {bundle.incident.syntheticTelemetry.healthStatus || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">HTTP</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {bundle.incident.syntheticTelemetry.httpCode ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">CPU</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {bundle.incident.syntheticTelemetry.cpuPercent !== undefined
                          ? `${bundle.incident.syntheticTelemetry.cpuPercent}%`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Memory</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {bundle.incident.syntheticTelemetry.memoryPercent !== undefined
                          ? `${bundle.incident.syntheticTelemetry.memoryPercent}%`
                          : '—'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Workflow Shortcuts */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', bundle.incident.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                  >
                    <Brain className="w-3.5 h-3.5" />
                    <span>Investigate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('root-cause', bundle.incident.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
                  >
                    <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Root-Cause Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('logs', bundle.incident.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Logs ({bundle.logs.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('recovery', bundle.incident.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Recovery ({bundle.recoveryPlans.length})</span>
                  </button>
                </div>

                {/* Diagnostic Evidence & Incident Event Stream */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-200">
                      Incident Event Stream ({incidentStreamLogs.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => onNavigate('logs', bundle.incident.id)}
                      className="text-cyan-400 hover:underline text-[11px]"
                    >
                      Open in Log Explorer
                    </button>
                  </div>
                  {incidentStreamLogs.length > 0 && (
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800/70 max-h-44 overflow-y-auto font-mono text-[11px]">
                      {incidentStreamLogs.slice(0, 8).map((ev) => (
                        <div key={ev.id} className="px-2.5 py-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${logSeveritySurfaceClass(
                                ev.severity
                              )}`}
                            >
                              {ev.severity}
                            </span>
                            <span className="text-cyan-300">{ev.service}</span>
                            <span className="text-slate-500 tabular-nums ml-auto">
                              {formatPreciseTimestamp(ev.timestamp)}
                            </span>
                          </div>
                          <p className="font-sans text-slate-200">{ev.message}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <h4 className="text-xs font-semibold text-slate-200 pt-1">Attached Diagnostic Evidence</h4>
                  {bundle.logs.length === 0 ? (
                    <p className="text-xs text-slate-400">No logs attached yet. Submit logs via Log Intelligence.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {bundle.logs.map((log) => (
                        <div key={log.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5 text-xs flex items-center justify-between">
                          <div>
                            <p className="font-mono text-slate-200">{log.sourceName}</p>
                            <p className="text-[11px] text-slate-400">
                              {log.entryCount} lines · {log.errorCount} errors · {log.warningCount} warnings
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onNavigate('logs', bundle.incident.id)}
                            className="text-cyan-400 hover:underline text-[11px]"
                          >
                            Inspect
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Investigation Notes */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-slate-200">Investigation Notes</h4>
                  {bundle.notes.length > 0 && (
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {bundle.notes.map((n) => (
                        <div key={n.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5 text-xs">
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span>{n.author}</span>
                            <span className="font-mono tabular-nums">{formatTimestamp(n.createdAt)}</span>
                          </div>
                          <p className="text-slate-200 mt-1">{n.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <form onSubmit={handleAddNote} className="flex gap-2">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Add operator investigation note..."
                      className="flex-1 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                    <button
                      type="submit"
                      disabled={!noteInput.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 disabled:opacity-40"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </form>
                </div>

                {/* Incident Timeline */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-200">Incident Audit Timeline</h4>
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {bundle.auditLogs.map((aud) => (
                      <div key={aud.id} className="text-xs border-b border-slate-800/70 pb-2 last:border-0">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span className="font-mono text-cyan-400">{aud.eventType}</span>
                          <span className="font-mono tabular-nums">{formatTimestamp(aud.createdAt)}</span>
                        </div>
                        <p className="text-slate-300 mt-0.5">{aud.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Integrated Event Stream Logs Filter Panel inside Incident Explorer */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
              <Terminal className="w-3.5 h-3.5" />
              <span>INCIDENT EXPLORER · CORRELATED EVENT LOGS</span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Filter correlated service logs by severity (including CRITICAL) and click any incident-linked entry to open its detail drawer.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Filter incident explorer logs by severity"
              value={logSeverityFilter}
              onChange={(e) => setLogSeverityFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 text-slate-100"
            >
              <option value="ALL">All Log Severities</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="ERROR">ERROR</option>
              <option value="WARNING">WARNING</option>
              <option value="NOTICE">NOTICE</option>
              <option value="INFO">INFO</option>
              <option value="DEBUG">DEBUG</option>
            </select>
            <select
              aria-label="Filter incident explorer logs by service"
              value={logServiceFilter}
              onChange={(e) => setLogServiceFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100"
            >
              <option value="ALL">All Services</option>
              {KNOWN_SERVICES.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search event message or ID..."
              className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 text-slate-100 placeholder-slate-500"
            />
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-cyan-300"
            >
              Full Log Explorer →
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800/70 max-h-72 overflow-y-auto font-mono text-xs">
          {explorerLogs.length === 0 ? (
            <div className="p-6 text-center font-sans text-xs text-slate-400">
              No event logs match the selected filter.
            </div>
          ) : (
            explorerLogs.map((ev) => (
              <div
                key={ev.id}
                onClick={() => ev.incidentId && onSelectIncident(ev.incidentId)}
                className={`px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                  ev.incidentId ? 'cursor-pointer hover:bg-slate-800/40' : 'opacity-80'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-slate-500 tabular-nums shrink-0">{formatPreciseTimestamp(ev.timestamp)}</span>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${logSeveritySurfaceClass(ev.severity)}`}>
                    {ev.severity}
                  </span>
                  <span className="text-cyan-300 shrink-0">{ev.service}</span>
                  <span className="font-sans text-slate-200 truncate">{ev.message}</span>
                </div>
                {ev.incidentId ? (
                  <span className="text-[11px] text-cyan-400 shrink-0 self-end sm:self-center">
                    Open {ev.incidentId} →
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500 shrink-0 self-end sm:self-center">Baseline telemetry</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Custom Incident Builder / Edit Modal */}
      {(createOpen || editOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl rounded-xl border border-slate-700 bg-[#0B1220] p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <span className="text-[11px] font-mono text-cyan-400">
                  {createOpen ? 'QBITE · CUSTOM INCIDENT BUILDER' : `EDIT ${bundle?.incident.id}`}
                </span>
                <h3 className="text-base font-semibold text-white">
                  {createOpen ? 'Create Custom Synthetic Incident & Logs' : 'Update Incident Metadata'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditOpen(false);
                }}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={createOpen ? handleCreate : handleEdit} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Incident Title</label>
                <input
                  required
                  value={formState.title}
                  onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                  placeholder="e.g. Payment gateway circuit breaker opening on checkout-web"
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Description</label>
                <textarea
                  required
                  rows={2}
                  value={formState.description}
                  onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                  placeholder="Describe observed impact, symptoms, and affected customer flows..."
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-300 mb-1">Category</label>
                  <select
                    value={formState.category}
                    onChange={(e) => setFormState({ ...formState, category: e.target.value as IncidentCategory })}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Severity</label>
                  <select
                    value={formState.severity}
                    onChange={(e) => setFormState({ ...formState, severity: e.target.value as IncidentSeverity })}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                  >
                    {SEVERITIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Environment</label>
                  <input
                    value={formState.environment}
                    onChange={(e) => setFormState({ ...formState, environment: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 mb-1">Affected Application</label>
                  <input
                    required
                    value={formState.affectedApplication}
                    onChange={(e) => setFormState({ ...formState, affectedApplication: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-300">Affected Service</label>
                    <button
                      type="button"
                      onClick={() => setCustomServiceMode((v) => !v)}
                      className="text-[11px] text-cyan-400 hover:underline"
                    >
                      {customServiceMode ? 'Select Virtual Service' : 'Enter Custom Name'}
                    </button>
                  </div>
                  {customServiceMode ? (
                    <input
                      required
                      value={formState.affectedService}
                      onChange={(e) => setFormState({ ...formState, affectedService: e.target.value })}
                      placeholder="e.g. cart-cache-redis"
                      className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                    />
                  ) : (
                    <select
                      value={formState.affectedService}
                      onChange={(e) => setFormState({ ...formState, affectedService: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
                    >
                      {KNOWN_SERVICES.map((svc) => (
                        <option key={svc} value={svc}>
                          {svc}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {createOpen && (
                <>
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-semibold text-slate-200">
                        Diagnostic Logs (Optional — Analyzed Automatically)
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-cyan-400 cursor-pointer hover:underline">
                        <Upload className="w-3 h-3" />
                        <span>Load .log / .txt</span>
                        <input type="file" accept=".log,.txt" onChange={handleLogFileUpload} className="hidden" />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      value={formState.diagnosticLogs}
                      onChange={(e) => setFormState({ ...formState, diagnosticLogs: e.target.value })}
                      placeholder="2026-12-03T15:00:01Z ERROR Upstream HTTP 503&#10;2026-12-03T15:00:04Z WARN Retry backoff engaged"
                      className="w-full rounded-lg border border-slate-700 bg-[#0B1220] p-2.5 font-mono text-[11px] text-slate-100 placeholder-slate-500"
                    />
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2.5">
                    <p className="font-semibold text-slate-200">Optional Synthetic Telemetry Snapshot</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Health Status</label>
                        <select
                          value={formState.telemetryHealth}
                          onChange={(e) =>
                            setFormState({ ...formState, telemetryHealth: e.target.value as '' | ServiceHealthStatus })
                          }
                          className="w-full rounded border border-slate-700 bg-[#0B1220] px-2 py-1.5 text-slate-100"
                        >
                          <option value="">Auto</option>
                          <option value="HEALTHY">HEALTHY</option>
                          <option value="DEGRADED">DEGRADED</option>
                          <option value="UNHEALTHY">UNHEALTHY</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">HTTP Code</label>
                        <input
                          type="number"
                          min={100}
                          max={599}
                          value={formState.telemetryHttpCode}
                          onChange={(e) => setFormState({ ...formState, telemetryHttpCode: e.target.value })}
                          placeholder="503"
                          className="w-full rounded border border-slate-700 bg-[#0B1220] px-2 py-1.5 font-mono text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">CPU %</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={formState.telemetryCpu}
                          onChange={(e) => setFormState({ ...formState, telemetryCpu: e.target.value })}
                          placeholder="85"
                          className="w-full rounded border border-slate-700 bg-[#0B1220] px-2 py-1.5 font-mono text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Memory %</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={formState.telemetryMemory}
                          onChange={(e) => setFormState({ ...formState, telemetryMemory: e.target.value })}
                          placeholder="64"
                          className="w-full rounded border border-slate-700 bg-[#0B1220] px-2 py-1.5 font-mono text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    setEditOpen(false);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : createOpen ? 'Create Custom Incident' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={deleteConfirmOpen}
        title={`Delete Incident ${bundle?.incident.id || ''}?`}
        description={
          isDemoMode
            ? 'This removes this incident and its linked notes, logs, investigations, plans, approvals, executions, triage records, and tickets from your local Demo Sandbox.'
            : 'This permanently deletes this incident and its linked notes, diagnostic logs, investigations, recovery plans, approvals, executions, triage records, and tickets from Cloud Firestore.'
        }
        confirmLabel="Delete Incident"
        destructive
        busy={deleting}
        onConfirm={() => void handleDeleteIncident()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
