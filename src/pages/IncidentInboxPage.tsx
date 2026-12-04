import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  FileWarning,
  Inbox,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Ticket,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { NavTab } from '../types/nav';
import type {
  ITTicket,
  Incident,
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
  TicketPriority,
} from '../types/nexus';
import {
  formatTimestamp,
  priorityTextClass,
  severityTextClass,
  statusLabel,
  ticketStatusLabel,
  ticketStatusTextClass,
} from '../utils/format';

interface IncidentInboxPageProps {
  operatorName: string;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

type InboxFilterTab = 'ALL' | 'ALERTS' | 'OPEN_TICKETS' | 'CRITICAL' | 'ASSIGNED' | 'RESOLVED';
type InboxSortBy = 'NEWEST' | 'SEVERITY' | 'STATUS';

const QBITE_TEAMS = [
  'Data & Persistence SRE',
  'Order Processing SRE',
  'Student Experience SRE',
  'Kitchen Ops Engineering',
  'Cafeteria Messaging SRE',
  'Cafeteria Admin Platform',
  'Campus Auth & Identity SRE',
  'Queue & Worker SRE',
];

const QBITE_SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
];

const ALERT_PRESETS: {
  id: string;
  label: string;
  title: string;
  description: string;
  affectedService: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  diagnosticLogs: string;
}[] = [
  {
    id: 'order-503',
    label: 'QBite Order API HTTP 503 Write Timeout',
    title: 'Synthetic Alert: order-api POST /api/orders HTTP 503 timeout burst',
    description: 'Student order submissions failing on checkout confirmation due to write queue contention.',
    affectedService: 'order-api',
    category: 'DATABASE',
    severity: 'CRITICAL',
    diagnosticLogs: [
      '2026-12-03T13:15:01Z ERROR [order-api] POST /api/orders returned HTTP 503 after 3000ms timeout',
      '2026-12-03T13:15:03Z CRITICAL [firebase-database] Simulated connection pool active=200/200 waiting=48',
      '2026-12-03T13:15:06Z ERROR [student-portal] Checkout order confirmation blocked for batch #QB-88',
    ].join('\n'),
  },
  {
    id: 'kitchen-desync',
    label: 'Kitchen Portal Order Sync Lag',
    title: 'Synthetic Alert: kitchen-portal real-time listener stalled 46s',
    description: 'Paid cafeteria orders not appearing on kitchen preparation display within SLA.',
    affectedService: 'kitchen-portal',
    category: 'APPLICATION',
    severity: 'HIGH',
    diagnosticLogs: [
      '2026-12-03T13:18:10Z ERROR [kitchen-portal] Snapshot cursor stalled at rev 94210; missed 7 orders',
      '2026-12-03T13:18:14Z WARN [order-api] Unacknowledged kitchen dispatch events exceeding 40s lag',
    ].join('\n'),
  },
  {
    id: 'menu-skew',
    label: 'Admin-to-Student Menu Version Skew',
    title: 'Synthetic Alert: admin-portal availability change not propagated to student-portal',
    description: 'Sold-out menu items remain orderable in student-portal cache.',
    affectedService: 'admin-portal',
    category: 'APPLICATION',
    severity: 'HIGH',
    diagnosticLogs: [
      '2026-12-03T13:20:00Z WARN [admin-portal] Menu update rev v422 committed; cache invalidation ACK missing',
      '2026-12-03T13:20:04Z ERROR [student-portal] Serving stale menu snapshot rev v419 (Sold-Out conflict)',
    ].join('\n'),
  },
  {
    id: 'notify-dlq',
    label: 'Notification Delivery Backlog Spike',
    title: 'Synthetic Alert: notification-service push queue dead-letter overflow',
    description: 'Order ready notifications delayed >5 minutes for campus students.',
    affectedService: 'notification-service',
    category: 'NETWORK',
    severity: 'MEDIUM',
    diagnosticLogs: [
      '2026-12-03T13:22:11Z ERROR [notification-service] Gateway HTTP 429 rate-limit burst; 34 msgs moved to DLQ',
    ].join('\n'),
  },
  {
    id: 'false-pos',
    label: 'False-Positive Canary Ping Glitch',
    title: 'Synthetic Alert: order-api single US-Edge canary timeout glitch',
    description: 'Single synthetic health ping timed out once while 99.98% of QBite orders stayed healthy.',
    affectedService: 'order-api',
    category: 'OTHER',
    severity: 'LOW',
    diagnosticLogs: [
      '2026-12-03T13:25:00Z WARN [canary-monitor] Single probe timeout 2100ms; subsequent 12 checks HTTP 200 (28ms)',
      '2026-12-03T13:25:05Z INFO [order-api] Error rate 0.02%; all student orders healthy',
    ].join('\n'),
  },
];

export function IncidentInboxPage({ operatorName, onNavigate, onToast, onDataChanged }: IncidentInboxPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [tickets, setTickets] = useState<ITTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<InboxFilterTab>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | IncidentStatus>('ALL');
  const [sortBy, setSortBy] = useState<InboxSortBy>('NEWEST');
  const [search, setSearch] = useState('');

  const [createTicketOpen, setCreateTicketOpen] = useState(false);
  const [importAlertOpen, setImportAlertOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{ incident: Incident; ticket: ITTicket | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create Ticket state
  const [tTitle, setTTitle] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tService, setTService] = useState('order-api');
  const [tCategory, setTCategory] = useState<IncidentCategory>('APPLICATION');
  const [tSeverity, setTSeverity] = useState<IncidentSeverity>('HIGH');
  const [tPriority, setTPriority] = useState<TicketPriority>('P2');
  const [tTeam, setTTeam] = useState('Order Processing SRE');
  const [tLogs, setTLogs] = useState('');

  // Import Alert state
  const [presetId, setPresetId] = useState(ALERT_PRESETS[0].id);
  const [alertTitle, setAlertTitle] = useState(ALERT_PRESETS[0].title);
  const [alertDesc, setAlertDesc] = useState(ALERT_PRESETS[0].description);
  const [alertService, setAlertService] = useState(ALERT_PRESETS[0].affectedService);
  const [alertCategory, setAlertCategory] = useState<IncidentCategory>(ALERT_PRESETS[0].category);
  const [alertSeverity, setAlertSeverity] = useState<IncidentSeverity>(ALERT_PRESETS[0].severity);
  const [alertLogs, setAlertLogs] = useState(ALERT_PRESETS[0].diagnosticLogs);
  const [alertAutoTriage, setAlertAutoTriage] = useState(true);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    try {
      const [incRes, tktRes] = await Promise.all([nexusApi.listIncidents(), nexusApi.listTickets()]);
      setIncidents(incRes.incidents);
      setTickets(tktRes.tickets);
    } catch (err) {
      onToast('error', 'Failed to load Incident Inbox', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, onToast]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const ticketByIncident = useMemo(() => new Map(tickets.map((t) => [t.incidentId, t])), [tickets]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sevWeight: Record<IncidentSeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    const filtered = incidents
      .map((inc) => ({ incident: inc, ticket: ticketByIncident.get(inc.id) ?? null }))
      .filter(({ incident, ticket }) => {
        if (statusFilter !== 'ALL' && incident.status !== statusFilter) return false;
        if (q) {
          const hit =
            incident.id.toLowerCase().includes(q) ||
            incident.title.toLowerCase().includes(q) ||
            incident.affectedService.toLowerCase().includes(q) ||
            (ticket?.id.toLowerCase().includes(q) ?? false);
          if (!hit) return false;
        }
        switch (activeFilter) {
          case 'ALERTS':
            return (
              incident.source.toLowerCase().includes('alert') ||
              incident.source.toLowerCase().includes('monitor') ||
              incident.source.toLowerCase().includes('lab') ||
              incident.source.toLowerCase().includes('simulator')
            );
          case 'OPEN_TICKETS':
            return ticket ? ticket.status !== 'RESOLVED' && ticket.status !== 'REJECTED' : incident.status !== 'RESOLVED';
          case 'CRITICAL':
            return incident.severity === 'CRITICAL' || ticket?.priority === 'P1';
          case 'ASSIGNED':
            return Boolean(ticket?.assignedOperator);
          case 'RESOLVED':
            return incident.status === 'RESOLVED' || ticket?.status === 'RESOLVED';
          default:
            return true;
        }
      });

    return filtered.sort((a, b) => {
      if (sortBy === 'SEVERITY') return sevWeight[b.incident.severity] - sevWeight[a.incident.severity];
      if (sortBy === 'STATUS') return a.incident.status.localeCompare(b.incident.status);
      return b.incident.createdAt.localeCompare(a.incident.createdAt);
    });
  }, [incidents, ticketByIncident, activeFilter, statusFilter, sortBy, search]);

  const counts = useMemo(() => {
    return {
      ALL: incidents.length,
      ALERTS: incidents.filter(
        (i) =>
          i.source.toLowerCase().includes('alert') ||
          i.source.toLowerCase().includes('monitor') ||
          i.source.toLowerCase().includes('lab') ||
          i.source.toLowerCase().includes('simulator')
      ).length,
      OPEN_TICKETS: incidents.filter((i) => {
        const t = ticketByIncident.get(i.id);
        return t ? t.status !== 'RESOLVED' && t.status !== 'REJECTED' : i.status !== 'RESOLVED';
      }).length,
      CRITICAL: incidents.filter((i) => i.severity === 'CRITICAL' || ticketByIncident.get(i.id)?.priority === 'P1').length,
      ASSIGNED: tickets.filter((t) => Boolean(t.assignedOperator)).length,
      RESOLVED: incidents.filter((i) => i.status === 'RESOLVED' || ticketByIncident.get(i.id)?.status === 'RESOLVED').length,
    };
  }, [incidents, tickets, ticketByIncident]);

  const handleSelectPreset = (id: string) => {
    setPresetId(id);
    const found = ALERT_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setAlertTitle(found.title);
    setAlertDesc(found.description);
    setAlertService(found.affectedService);
    setAlertCategory(found.category);
    setAlertSeverity(found.severity);
    setAlertLogs(found.diagnosticLogs);
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('CREATE_TICKET');
    try {
      const res = await nexusApi.createTicket({
        title: tTitle.trim(),
        description: tDesc.trim(),
        affectedService: tService,
        category: tCategory,
        severity: tSeverity,
        priority: tPriority,
        assignedTeam: tTeam,
        assignedOperator: operatorName,
        diagnosticLogs: tLogs.trim() || undefined,
        actor: operatorName,
      });
      onToast('success', `Ticket ${res.ticket.id} Created`, `Linked incident ${res.incident.id} added to Inbox.`);
      setTTitle('');
      setTDesc('');
      setTLogs('');
      setCreateTicketOpen(false);
      await loadInbox();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Could not create ticket', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleImportAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('IMPORT_ALERT');
    try {
      const res = await nexusApi.importSyntheticAlert({
        title: alertTitle.trim(),
        description: alertDesc.trim(),
        affectedService: alertService,
        category: alertCategory,
        severity: alertSeverity,
        diagnosticLogs: alertLogs.trim(),
        autoTriage: alertAutoTriage,
        actor: operatorName,
      });
      onToast(
        'success',
        `Alert Imported -> ${res.incident.id}`,
        `Ticket ${res.ticket.id}${res.triage ? ` auto-triaged (${res.triage.priority})` : ' created (NEW)'}.`
      );
      setImportAlertOpen(false);
      await loadInbox();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to import synthetic alert', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleTriggerTriage = async (incidentId: string, useDemo = true) => {
    setBusyId(`TRIAGE-${incidentId}`);
    try {
      const res = await nexusApi.runTriage(incidentId, operatorName, useDemo);
      onToast(
        'success',
        `AI Triage Complete (${incidentId})`,
        `${res.triage.category} / ${res.triage.priority} · Matched ${res.triage.recommendedRunbookId || 'Review Needed'}`
      );
      await loadInbox();
      onDataChanged();
    } catch (err) {
      onToast('error', 'AI Triage Failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateIncidentStatus = async (incidentId: string, nextStatus: IncidentStatus) => {
    setBusyId(`INC-${incidentId}`);
    try {
      const { incident: updated } = await nexusApi.updateIncident(incidentId, {
        status: nextStatus,
        actor: operatorName,
      });
      onToast('info', `Updated ${incidentId} -> ${nextStatus}`);
      setDetailTarget((prev) => (prev && prev.incident.id === incidentId ? { ...prev, incident: updated } : prev));
      await loadInbox();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to update incident status', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateTicketInline = async (
    ticket: ITTicket,
    patch: { priority?: TicketPriority; assignedOperator?: string; assignedTeam?: string }
  ) => {
    setBusyId(`PATCH-${ticket.id}`);
    try {
      await nexusApi.updateTicket(ticket.id, { ...patch, actor: operatorName });
      onToast('info', `Updated ${ticket.id}`);
      await loadInbox();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to update ticket', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const filterButtons: { id: InboxFilterTab; label: string; count: number }[] = [
    { id: 'ALL', label: 'Incoming Queue', count: counts.ALL },
    { id: 'ALERTS', label: 'Monitoring Alerts', count: counts.ALERTS },
    { id: 'OPEN_TICKETS', label: 'Open Tickets', count: counts.OPEN_TICKETS },
    { id: 'CRITICAL', label: 'Critical / P1', count: counts.CRITICAL },
    { id: 'ASSIGNED', label: 'Assigned', count: counts.ASSIGNED },
    { id: 'RESOLVED', label: 'Resolved', count: counts.RESOLVED },
  ];

  return (
    <div className="space-y-5">
      {/* Header & Primary Actions */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Inbox className="w-4 h-4" />
            <span>CENTRALIZED INCIDENT INBOX · SYNTHETIC MONITORING &amp; SERVICE DESK</span>
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">
            Incoming Incidents, Alerts &amp; Ticket Intake
          </h2>
          <p className="text-xs text-slate-400">
            Intake new tickets, import synthetic QBite monitoring alerts, assign teams, reprioritize SLAs, and trigger AI triage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadInbox()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportAlertOpen((v) => !v);
              setCreateTicketOpen(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-200 whitespace-nowrap"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Import Synthetic Alert</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateTicketOpen((v) => !v);
              setImportAlertOpen(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Ticket</span>
          </button>
        </div>
      </div>

      {/* Create Ticket Form Drawer */}
      {createTicketOpen && (
        <form onSubmit={handleCreateTicket} className="rounded-xl border border-cyan-500/30 bg-[#0B1220] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Ticket className="w-4 h-4 text-cyan-400" />
              <span>Create New IT Operations Ticket</span>
            </h3>
            <button type="button" onClick={() => setCreateTicketOpen(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-slate-400 mb-1">Ticket Title</label>
              <input
                required
                minLength={3}
                value={tTitle}
                onChange={(e) => setTTitle(e.target.value)}
                placeholder="e.g. Student checkout button stalls on order confirmation"
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Affected QBite Service</label>
              <select
                value={tService}
                onChange={(e) => setTService(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {QBITE_SERVICES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Category</label>
              <select
                value={tCategory}
                onChange={(e) => setTCategory(e.target.value as IncidentCategory)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {['APPLICATION', 'DATABASE', 'NETWORK', 'SERVER', 'SECURITY', 'CLOUD', 'STORAGE', 'OTHER'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Severity / Priority</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={tSeverity}
                  onChange={(e) => setTSeverity(e.target.value as IncidentSeverity)}
                  className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-2 text-slate-100"
                >
                  {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <select
                  value={tPriority}
                  onChange={(e) => setTPriority(e.target.value as TicketPriority)}
                  className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-2 text-slate-100"
                >
                  {['P1', 'P2', 'P3', 'P4'].map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Assigned Team</label>
              <select
                value={tTeam}
                onChange={(e) => setTTeam(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {QBITE_TEAMS.map((tm) => (
                  <option key={tm} value={tm}>{tm}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Description &amp; Business Impact</label>
            <textarea
              required
              minLength={5}
              rows={2}
              value={tDesc}
              onChange={(e) => setTDesc(e.target.value)}
              placeholder="Describe observed symptoms, impacted student/kitchen workflow, and error code..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Optional Diagnostic Log Lines</label>
            <textarea
              rows={2}
              value={tLogs}
              onChange={(e) => setTLogs(e.target.value)}
              placeholder="2026-12-03T13:30:00Z ERROR [order-api] Write timeout acquiring connection"
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 font-mono text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateTicketOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === 'CREATE_TICKET'}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
            >
              {busyId === 'CREATE_TICKET' ? 'Creating...' : 'Submit Ticket & Incident'}
            </button>
          </div>
        </form>
      )}

      {/* Import Synthetic Alert Drawer */}
      {importAlertOpen && (
        <form onSubmit={handleImportAlert} className="rounded-xl border border-amber-500/30 bg-[#0B1220] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Import Synthetic Monitoring Alert (Simulated Feed)</span>
            </h3>
            <button type="button" onClick={() => setImportAlertOpen(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Alert Preset</label>
              <select
                value={presetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {ALERT_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Target Service</label>
              <select
                value={alertService}
                onChange={(e) => setAlertService(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {QBITE_SERVICES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Severity</label>
              <select
                value={alertSeverity}
                onChange={(e) => setAlertSeverity(e.target.value as IncidentSeverity)}
                className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
              >
                {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Alert Title</label>
            <input
              required
              value={alertTitle}
              onChange={(e) => setAlertTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Synthetic Alert Payload / Logs</label>
            <textarea
              rows={3}
              value={alertLogs}
              onChange={(e) => setAlertLogs(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 font-mono text-slate-100"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={alertAutoTriage}
                onChange={(e) => setAlertAutoTriage(e.target.checked)}
                className="rounded border-slate-600 bg-[#070B14]"
              />
              <span>Automatically run AI Triage &amp; classify ticket on arrival</span>
            </label>
            <button
              type="submit"
              disabled={busyId === 'IMPORT_ALERT'}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-50"
            >
              {busyId === 'IMPORT_ALERT' ? 'Importing...' : 'Ingest Synthetic Alert'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs + Status Filter + Sort + Search */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterButtons.map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-[#0B1220] text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="ml-1.5 font-mono tabular-nums text-[11px] opacity-80">{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Filter by incident status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | IncidentStatus)}
            className="rounded-lg border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 text-slate-200"
          >
            <option value="ALL">Status: All</option>
            <option value="OPEN">OPEN</option>
            <option value="INVESTIGATING">INVESTIGATING</option>
            <option value="AWAITING_APPROVAL">AWAITING_APPROVAL</option>
            <option value="RESOLVED">RESOLVED</option>
            <option value="FAILED">FAILED</option>
          </select>
          <select
            aria-label="Sort inbox items"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as InboxSortBy)}
            className="rounded-lg border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 text-slate-200"
          >
            <option value="NEWEST">Sort: Newest</option>
            <option value="SEVERITY">Sort: Severity</option>
            <option value="STATUS">Sort: Status</option>
          </select>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by ID, service, ticket..."
              className="w-full rounded-lg border border-slate-800 bg-[#0B1220] pl-9 pr-3 py-1.5 text-xs text-slate-100 placeholder-slate-500"
            />
          </div>
        </div>
      </div>

      {/* Inbox Queue Table */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading centralized inbox...</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">No inbox items match the selected filter.</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-mono uppercase text-slate-400">
                <th className="py-3 px-4">Incident / Ticket</th>
                <th className="py-3 px-4">Title &amp; Source</th>
                <th className="py-3 px-4">Service</th>
                <th className="py-3 px-4">Priority</th>
                <th className="py-3 px-4">Ticket State</th>
                <th className="py-3 px-4">Assignee / Team</th>
                <th className="py-3 px-4 text-right">Operator Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {rows.map(({ incident, ticket }) => (
                <tr key={incident.id} className="hover:bg-slate-800/30">
                  <td className="py-3 px-4 font-mono whitespace-nowrap">
                    <div className="text-cyan-400 font-medium">{incident.id}</div>
                    {ticket && <div className="text-[11px] text-slate-400">{ticket.id}</div>}
                  </td>
                  <td className="py-3 px-4 max-w-xs">
                    <button
                      type="button"
                      onClick={() => setDetailTarget({ incident, ticket })}
                      className="text-left font-medium text-white hover:text-cyan-300 line-clamp-1"
                    >
                      {incident.title}
                    </button>
                    <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
                      <span>{incident.source}</span>
                      <span>·</span>
                      <span className={severityTextClass(incident.severity)}>{incident.severity}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">{incident.affectedService}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {ticket ? (
                      <select
                        value={ticket.priority}
                        disabled={busyId === `PATCH-${ticket.id}`}
                        onChange={(e) => void handleUpdateTicketInline(ticket, { priority: e.target.value as TicketPriority })}
                        className={`rounded border border-slate-700 bg-[#070B14] px-2 py-1 font-mono text-xs ${priorityTextClass(ticket.priority)}`}
                      >
                        {['P1', 'P2', 'P3', 'P4'].map((p) => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-mono text-slate-500">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {ticket ? (
                      <span className={`font-mono text-[11px] font-medium ${ticketStatusTextClass(ticket.status)}`}>
                        {ticketStatusLabel(ticket.status)}
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-400">{statusLabel(incident.status)}</span>
                    )}
                    {ticket?.selectedRunbookId && (
                      <div className="font-mono text-[10px] text-violet-300 mt-0.5">{ticket.selectedRunbookId}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {ticket ? (
                      <div className="space-y-1">
                        <div className="text-slate-200 truncate max-w-[160px]">{ticket.assignedOperator}</div>
                        <select
                          value={ticket.assignedTeam}
                          disabled={busyId === `PATCH-${ticket.id}`}
                          onChange={(e) => void handleUpdateTicketInline(ticket, { assignedTeam: e.target.value })}
                          className="rounded border border-slate-800 bg-[#070B14] px-1.5 py-0.5 text-[11px] text-slate-400 max-w-[160px]"
                        >
                          {[ticket.assignedTeam, ...QBITE_TEAMS.filter((tm) => tm !== ticket.assignedTeam)].map((tm) => (
                            <option key={tm} value={tm}>{tm}</option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <span className="text-slate-500">Unassigned</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailTarget({ incident, ticket })}
                        className="px-2.5 py-1.5 rounded border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
                      >
                        Details &amp; History
                      </button>
                      {ticket && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateTicketInline(ticket, { assignedOperator: operatorName })}
                          title="Assign to current operator"
                          className="p-1.5 rounded border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-300"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === `TRIAGE-${incident.id}`}
                        onClick={() => void handleTriggerTriage(incident.id, true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-violet-600/20 border border-violet-500/40 hover:bg-violet-600/30 text-violet-200 disabled:opacity-50"
                      >
                        <Brain className="w-3.5 h-3.5" />
                        <span>{busyId === `TRIAGE-${incident.id}` ? 'Triaging...' : 'AI Triage'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('investigation', incident.id)}
                        className="px-2.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium"
                      >
                        Investigate
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Incident & Ticket History Drawer Modal */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-700 bg-[#0B1220] p-6 space-y-4 max-h-[85vh] overflow-y-auto text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 font-mono text-cyan-400">
                  <span>{detailTarget.incident.id}</span>
                  {detailTarget.ticket && (
                    <>
                      <span>·</span>
                      <span>{detailTarget.ticket.id}</span>
                    </>
                  )}
                </div>
                <h3 className="text-base font-semibold text-white mt-1">{detailTarget.incident.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-slate-300 leading-relaxed">{detailTarget.incident.description}</p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-3">
              <div>
                <span className="text-slate-500 block">Service</span>
                <span className="font-mono text-white">{detailTarget.incident.affectedService}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Severity</span>
                <span className={`font-semibold ${severityTextClass(detailTarget.incident.severity)}`}>
                  {detailTarget.incident.severity}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Incident Status</span>
                <select
                  aria-label="Update incident status"
                  value={detailTarget.incident.status}
                  disabled={busyId === `INC-${detailTarget.incident.id}`}
                  onChange={(e) => void handleUpdateIncidentStatus(detailTarget.incident.id, e.target.value as IncidentStatus)}
                  className="mt-0.5 rounded border border-slate-700 bg-[#0B1220] px-2 py-0.5 font-mono text-[11px] text-slate-200"
                >
                  {(['OPEN', 'INVESTIGATING', 'AWAITING_APPROVAL', 'RESOLVED', 'FAILED'] as const).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className="text-slate-500 block">Runbook &amp; SLA</span>
                <span className="font-mono text-violet-300 block">
                  {detailTarget.ticket?.selectedRunbookId || 'Unmatched'} ·{' '}
                  {detailTarget.incident.severity === 'CRITICAL'
                    ? '15m SLA'
                    : detailTarget.incident.severity === 'HIGH'
                      ? '30m SLA'
                      : '2h SLA'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
              <div>
                <span className="text-amber-300 font-semibold">Business Impact: </span>
                <span className="text-slate-300">
                  {detailTarget.incident.affectedService === 'firebase-database' || detailTarget.incident.affectedService === 'order-api'
                    ? 'Direct impact on student cafeteria order placement & live status updates at SVCE Smart Cafe.'
                    : `Operational disruption impacting QBite ${detailTarget.incident.affectedService} workflows.`}
                </span>
              </div>
              <div>
                <span className="text-cyan-300 font-semibold">Recommended Next Action: </span>
                <span className="text-slate-200">
                  {detailTarget.ticket?.selectedRunbookName
                    ? `Run AI Investigation and queue approved recovery plan via ${detailTarget.ticket.selectedRunbookName}.`
                    : 'Execute AI Triage & 9-Stage Investigation to verify root cause and match an approved recovery runbook.'}
                </span>
              </div>
            </div>

            {detailTarget.ticket && (
              <div className="space-y-2">
                <h4 className="font-semibold text-white">Ticket &amp; Incident History ({detailTarget.ticket.activityHistory.length})</h4>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800 max-h-56 overflow-y-auto">
                  {detailTarget.ticket.activityHistory.map((act) => (
                    <div key={act.id} className="p-3 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-cyan-400">
                          <span>{act.action}</span>
                          {act.toStatus && <span className="text-slate-400">→ {act.toStatus}</span>}
                        </div>
                        <p className="text-slate-200 mt-0.5">{act.note}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{act.actor}</p>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {formatTimestamp(act.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const id = detailTarget.incident.id;
                  setDetailTarget(null);
                  onNavigate('tickets', id);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
              >
                Open in IT Tickets
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = detailTarget.incident.id;
                  setDetailTarget(null);
                  onNavigate('investigation', id);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Open Investigation</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
