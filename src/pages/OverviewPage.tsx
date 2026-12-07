import {
  Activity,
  AlertOctagon,
  ArrowRight,
  Award,
  Brain,
  CheckCircle2,
  Clock,
  FlaskConical,
  History,
  Network,
  Play,
  PlugZap,
  Server,
  Ticket as TicketIcon,
  Wrench,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AiDiagnosticsPanel, resolveEffectiveAiDiagnostics } from '../components/AiDiagnosticsPanel';
import { useOperatingMode } from '../context/OperatingModeContext';
import type { NavNavigateOptions, NavTab } from '../types/nav';
import type {
  AiDiagnosticsReport,
  AuditLogRecord,
  DashboardSummary,
  HealthCheckReport,
  ITTicket,
  Incident,
} from '../types/nexus';
import {
  environmentModeLabel,
  formatRelativeTime,
  priorityTextClass,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
  statusLabel,
  statusTextClass,
  ticketStatusLabel,
  ticketStatusTextClass,
  workflowStatusTextClass,
} from '../utils/format';

export type { NavTab };

interface OverviewPageProps {
  summary: DashboardSummary | null;
  health: HealthCheckReport | null;
  auditLogs: AuditLogRecord[];
  incidents: Incident[];
  tickets: ITTicket[];
  loading: boolean;
  onNavigate: (tab: NavTab, incidentId?: string, options?: NavNavigateOptions) => void;
  onLaunchMissionMode: (incidentId: string) => void;
  onAiDiagnosticsUpdated?: (aiDiagnostics: AiDiagnosticsReport, gemini: HealthCheckReport['gemini']) => void;
  onToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: '#F43F5E',
  HIGH: '#F59E0B',
  MEDIUM: '#06B6D4',
  LOW: '#64748B',
};

export function OverviewPage({
  summary,
  health,
  auditLogs,
  incidents,
  tickets,
  loading,
  onNavigate,
  onLaunchMissionMode,
  onAiDiagnosticsUpdated,
  onToast,
}: OverviewPageProps) {
  const { isDemoMode } = useOperatingMode();
  const aiDiag = resolveEffectiveAiDiagnostics(health, isDemoMode);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl border border-slate-800 bg-[#0B1220]" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="h-72 lg:col-span-2 rounded-xl border border-slate-800 bg-[#0B1220]" />
          <div className="h-72 rounded-xl border border-slate-800 bg-[#0B1220]" />
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="space-y-5">
        <AiDiagnosticsPanel
          health={health}
          onDiagnosticsUpdated={onAiDiagnosticsUpdated}
          onToast={onToast}
        />
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">Cloud Firestore Telemetry Pending Authentication</p>
            <p className="text-slate-400">
              AI provider health is monitored independently above. Sign in with your authorized operator Google account
              above to load live incident telemetry, or open System Health for full infrastructure diagnostics.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('health')}
            className="px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:border-cyan-500/40 text-cyan-300 font-medium shrink-0"
          >
            Open System Health
          </button>
        </div>
      </div>
    );
  }

  const { metrics, charts, enterprise } = summary;
  const isRealQBite = Boolean(enterprise?.realQBiteConnected);
  const services = enterprise?.services || [];
  const workflows = enterprise?.workflows || [];
  const healthyServicesCount = services.filter((s) => s.healthStatus === 'HEALTHY').length;
  const degradedServicesCount = services.length - healthyServicesCount;
  const openTicketsCount = tickets.filter((t) => t.status !== 'RESOLVED' && t.status !== 'REJECTED').length;

  const walkthroughTarget =
    incidents.find((i) => i.id === 'INC-QB001') ||
    incidents.find((i) => i.id === 'INC-1001') ||
    summary.recentIncidents[0] ||
    null;

  const kpiCards: {
    label: string;
    value: string | number;
    sub: string;
    accent: string;
    targetLabel: string;
    onClick: () => void;
  }[] = [
    {
      label: 'Total Incidents',
      value: metrics.totalIncidents,
      sub: 'QBite & benchmark records',
      accent: 'text-white',
      targetLabel: 'Incident Explorer →',
      onClick: () => onNavigate('incidents', undefined, { severityFilter: 'ALL' }),
    },
    {
      label: 'Open Incidents',
      value: metrics.openIncidents,
      sub: 'Awaiting triage & intake',
      accent: 'text-rose-400',
      targetLabel: 'Incident Inbox →',
      onClick: () => onNavigate('inbox'),
    },
    {
      label: 'Critical Active',
      value: metrics.criticalIncidents,
      sub: 'Immediate P1 attention',
      accent: 'text-rose-400',
      targetLabel: 'Critical Queue →',
      onClick: () => onNavigate('incidents', undefined, { severityFilter: 'CRITICAL' }),
    },
    {
      label: 'Investigating',
      value: metrics.investigatingIncidents,
      sub: 'Active 9-stage diagnostics',
      accent: 'text-cyan-400',
      targetLabel: 'AI Investigation →',
      onClick: () => onNavigate('investigation'),
    },
    {
      label: 'Pending Approvals',
      value: metrics.awaitingApprovalIncidents,
      sub: 'Human sign-off required',
      accent: 'text-amber-400',
      targetLabel: 'Approval Center →',
      onClick: () => onNavigate('approvals'),
    },
    {
      label: 'Resolved Outcomes',
      value: metrics.resolvedIncidents,
      sub: 'Verified recovery archive',
      accent: 'text-emerald-400',
      targetLabel: 'Incident History →',
      onClick: () => onNavigate('history'),
    },
    {
      label: 'Avg Resolution Time',
      value: `${metrics.avgResolutionMinutes}m`,
      sub: 'MTTR from stored records',
      accent: 'text-slate-100',
      targetLabel: 'Intelligence Analytics →',
      onClick: () => onNavigate('analytics'),
    },
    {
      label: 'AI Investigation Rate',
      value: `${metrics.aiInvestigationSuccessRate}%`,
      sub: 'Completed structured reports',
      accent: 'text-violet-400',
      targetLabel: 'Demo Scorecard →',
      onClick: () => onNavigate('scorecard'),
    },
  ];

  const priorityQueue: {
    id: string;
    label: string;
    detail: string;
    actionLabel: string;
    tab: NavTab;
    incidentId?: string;
    tone: 'critical' | 'warning' | 'info';
  }[] = [];

  for (const apr of summary.pendingApprovals) {
    priorityQueue.push({
      id: `apr-${apr.id}`,
      label: `Approve Recovery Plan · ${apr.incidentId}`,
      detail: `${apr.requestedAction} (${apr.riskLevel} risk)`,
      actionLabel: 'Review Approval',
      tab: 'approvals',
      incidentId: apr.incidentId,
      tone: 'warning',
    });
  }
  for (const inc of summary.criticalAlerts) {
    priorityQueue.push({
      id: `crit-${inc.id}`,
      label: `Investigate Critical Incident · ${inc.id}`,
      detail: `${inc.affectedService} — ${inc.title}`,
      actionLabel: 'Investigate',
      tab: 'investigation',
      incidentId: inc.id,
      tone: 'critical',
    });
  }
  if (priorityQueue.length === 0 && walkthroughTarget) {
    priorityQueue.push({
      id: 'lab-demo',
      label: `Inject QBite Scenario · ${walkthroughTarget.id}`,
      detail: 'Open Incident Injection Lab to inject a QBite outage or launch guided Mission Mode.',
      actionLabel: 'Open Injection Lab',
      tab: 'scenarios',
      tone: 'info',
    });
  }

  return (
    <div className="space-y-6">
      {/* A. Enterprise Health Overview Banner */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-cyan-400">
            <span>{enterprise?.companyName || 'QBite – SVCE Smart Cafe'} COMMAND CENTER</span>
            <span aria-hidden="true">·</span>
            <span className={isRealQBite && !isDemoMode ? 'text-emerald-300' : 'text-amber-300'}>
              {isDemoMode
                ? 'DEMO SANDBOX · LOCAL STORAGE'
                : isRealQBite
                  ? 'REAL QBITE CONNECTED (READ-ONLY TELEMETRY)'
                  : enterprise?.integrationMode === 'REAL_QBITE'
                    ? 'REAL QBITE MODE (VERIFY CONNECTION)'
                    : 'SIMULATION SANDBOX · FIRESTORE PERSISTENCE'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">
              STATE: {enterprise ? environmentModeLabel(enterprise.environmentMode) : 'INCIDENT ACTIVE'}
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-semibold text-white">
            Detect. Understand. Decide. Recover. Verify.
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            {isDemoMode
              ? 'Autonomous incident intelligence for QBite – SVCE Smart Cafe running completely offline across Student, Kitchen Staff, and Admin workflows inside your local Demo Sandbox.'
              : isRealQBite
                ? 'Autonomous incident intelligence for QBite – SVCE Smart Cafe across Student, Kitchen Staff, and Admin workflows. Live QBite telemetry and Cloud Firestore operational records are synchronized.'
                : 'Autonomous incident intelligence for QBite – SVCE Smart Cafe across Student, Kitchen Staff, and Admin workflows. Incident records persist in Cloud Firestore while recovery executions remain safely sandboxed.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {walkthroughTarget && (
            <button
              type="button"
              onClick={() => onLaunchMissionMode(walkthroughTarget.id)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Mission Mode ({walkthroughTarget.id})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('scenarios')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 transition-colors whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5 text-cyan-400" />
            <span>Incident Injection Lab</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('integration')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-xs text-amber-200 transition-colors whitespace-nowrap"
          >
            <PlugZap className="w-3.5 h-3.5 text-amber-400" />
            <span>QBite Integration</span>
          </button>
        </div>
      </div>

      {/* B. Infrastructure Status Strip (QBite Virtual Services) */}
      {services.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>
                QBite Virtual Infrastructure ({services.length} Services ·{' '}
                {isRealQBite ? 'Live Read-Only Mapped' : 'Sandbox Telemetry'})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('qbite-infra')}
                className="text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 font-mono tabular-nums"
              >
                <Server className="w-3.5 h-3.5" />
                <span>Healthy: {healthyServicesCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('topology')}
                className="text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 font-mono tabular-nums"
              >
                <Network className="w-3.5 h-3.5" />
                <span>Degraded: {degradedServicesCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('qbite-infra')}
                className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
              >
                <span>QBite Infrastructure</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('topology')}
                className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
              >
                <span>Dependency Map</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">
            {services.map((svc) => (
              <button
                key={svc.id}
                type="button"
                onClick={() =>
                  svc.activeIncidentIds[0]
                    ? onNavigate('investigation', svc.activeIncidentIds[0])
                    : onNavigate('qbite-infra')
                }
                className={`text-left rounded-lg border p-3 transition-colors hover:border-cyan-500/40 ${serviceHealthBorderClass(
                  svc.healthStatus
                )}`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-mono">
                  <span className="text-slate-200 truncate">{svc.name}</span>
                  <span className={serviceHealthTextClass(svc.healthStatus)}>{svc.healthStatus}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 mt-2">
                  <span>{svc.responseTimeMs}ms</span>
                  <span>Err {svc.errorRatePercent}%</span>
                </div>
              </button>
            ))}
          </div>

          {workflows.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
              {workflows.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => onNavigate('qbite-infra')}
                  className="text-left rounded-lg border border-slate-800 bg-[#070B14] hover:border-cyan-500/40 px-3 py-2 flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <span className="text-slate-400 block truncate">{wf.persona}</span>
                    <span className="text-slate-200 font-medium truncate block">{wf.name}</span>
                  </div>
                  <span className={`font-mono font-semibold shrink-0 ${workflowStatusTextClass(wf.status)}`}>
                    {wf.status}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 8 Interactive KPI Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpiCards.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={kpi.onClick}
            className="text-left rounded-xl border border-slate-800 bg-[#0B1220] hover:border-cyan-500/50 hover:bg-[#0D1628] p-4 transition-colors group"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-400 group-hover:text-slate-200 transition-colors">{kpi.label}</p>
              <span className="text-[10px] font-mono text-cyan-400/80 group-hover:text-cyan-300">
                {kpi.targetLabel}
              </span>
            </div>
            <p className={`text-2xl font-semibold font-mono tabular-nums mt-1.5 ${kpi.accent}`}>{kpi.value}</p>
            <p className="text-[11px] text-slate-500 mt-1">{kpi.sub}</p>
          </button>
        ))}
      </div>

      {/* Quick Navigation Strip: Healthy/Degraded Services, IT Tickets, Incident History, Demo Scorecard */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 text-xs">
        <button
          type="button"
          onClick={() => onNavigate('qbite-infra')}
          className="text-left rounded-xl border border-slate-800 bg-[#0B1220] hover:border-emerald-500/40 p-4 flex items-center justify-between gap-3 transition-colors"
        >
          <div>
            <span className="text-slate-400 block">Healthy QBite Services</span>
            <span className="font-mono text-lg font-semibold text-emerald-400 tabular-nums mt-0.5 block">
              {healthyServicesCount} / {services.length || 9}
            </span>
            <span className="text-[11px] text-slate-500">Inspect QBite Infrastructure</span>
          </div>
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('topology')}
          className="text-left rounded-xl border border-slate-800 bg-[#0B1220] hover:border-amber-500/40 p-4 flex items-center justify-between gap-3 transition-colors"
        >
          <div>
            <span className="text-slate-400 block">Degraded / Impacted Services</span>
            <span
              className={`font-mono text-lg font-semibold tabular-nums mt-0.5 block ${
                degradedServicesCount > 0 ? 'text-amber-400' : 'text-slate-300'
              }`}
            >
              {degradedServicesCount}
            </span>
            <span className="text-[11px] text-slate-500">Open Service Dependency Map</span>
          </div>
          <Network className="w-5 h-5 text-amber-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('tickets')}
          className="text-left rounded-xl border border-slate-800 bg-[#0B1220] hover:border-cyan-500/40 p-4 flex items-center justify-between gap-3 transition-colors"
        >
          <div>
            <span className="text-slate-400 block">Active IT Tickets</span>
            <span className="font-mono text-lg font-semibold text-cyan-400 tabular-nums mt-0.5 block">
              {openTicketsCount} / {tickets.length}
            </span>
            <span className="text-[11px] text-slate-500">Open IT Tickets Workspace</span>
          </div>
          <TicketIcon className="w-5 h-5 text-cyan-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('scorecard')}
          className="text-left rounded-xl border border-slate-800 bg-[#0B1220] hover:border-violet-500/40 p-4 flex items-center justify-between gap-3 transition-colors"
        >
          <div>
            <span className="text-slate-400 block">Demo Operations Scorecard</span>
            <span className="font-mono text-lg font-semibold text-violet-300 tabular-nums mt-0.5 block">
              {metrics.resolvedIncidents} Verified
            </span>
            <span className="text-[11px] text-slate-500">View Demo Scorecard &amp; Coverage</span>
          </div>
          <Award className="w-5 h-5 text-violet-400 shrink-0" />
        </button>
      </div>

      {/* C. Active Incident Radar + Priority Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Active Incident Radar</h3>
              <p className="text-xs text-slate-400">Active QBite &amp; benchmark incidents sorted by priority</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('incidents')}
              className="text-xs text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
            >
              <span>Incident Explorer</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-800/80">
            {summary.recentIncidents.length === 0 ? (
              <div className="py-8 text-center space-y-2 text-xs text-slate-400">
                <p>{isDemoMode ? 'No active incidents in Demo Store yet.' : 'No active incidents in Firestore yet.'}</p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('incidents')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    Create Incident
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('scenarios')}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
                  >
                    Open Injection Lab
                  </button>
                </div>
              </div>
            ) : (
              summary.recentIncidents.map((inc) => (
                <div key={inc.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('incidents', inc.id)}
                    className="min-w-0 text-left hover:opacity-90"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono text-cyan-400">{inc.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${severityTextClass(inc.severity)}`}>{inc.severity}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-300">{inc.affectedService}</span>
                      <span aria-hidden="true">·</span>
                      <span className={statusTextClass(inc.status)}>{statusLabel(inc.status)}</span>
                    </div>
                    <p className="text-sm font-medium text-slate-100 mt-0.5 truncate">{inc.title}</p>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('investigation', inc.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-violet-500/50 text-xs text-slate-200 whitespace-nowrap"
                    >
                      Investigate
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Priority Actions</h3>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-400">{priorityQueue.length} queued</span>
          </div>

          <div className="space-y-2.5">
            {priorityQueue.slice(0, 5).map((item) => (
              <div
                key={item.id}
                className={`rounded-lg border p-3 flex items-center justify-between gap-3 ${
                  item.tone === 'critical'
                    ? 'border-rose-500/30 bg-[#070B14]'
                    : item.tone === 'warning'
                      ? 'border-amber-500/30 bg-[#070B14]'
                      : 'border-cyan-500/30 bg-[#070B14]'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{item.label}</p>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(item.tab, item.incidentId)}
                  className="px-2.5 py-1.5 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-xs font-medium text-cyan-200 whitespace-nowrap shrink-0"
                >
                  {item.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Simulated Incident Volume Over Time</h3>
              <p className="text-xs text-slate-400">Daily total, critical, and resolved counts from stored records</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
            >
              ANALYTICS →
            </button>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.incidentsOverTime}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
                <Area type="monotone" dataKey="total" name="Total" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.18} />
                <Area type="monotone" dataKey="critical" name="Critical" stroke="#F43F5E" fill="#F43F5E" fillOpacity={0.15} />
                <Area type="monotone" dataKey="resolved" name="Resolved" stroke="#10B981" fill="#10B981" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Severity Distribution</h3>
              <p className="text-xs text-slate-400">Stored incident severities across QBite &amp; benchmarks</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
            >
              HISTORY →
            </button>
          </div>
          <div className="h-56 w-full flex items-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={charts.severityDistribution}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={76}
                  paddingAngle={3}
                >
                  {charts.severityDistribution.map((entry) => (
                    <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name] || '#64748B'} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-2 pr-2 shrink-0 text-xs">
              {charts.severityDistribution.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => onNavigate('incidents', undefined, { severityFilter: item.name })}
                  className="w-full flex items-center justify-between gap-4 hover:text-cyan-300 transition-colors"
                >
                  <span className="flex items-center gap-2 text-slate-300">
                    <span
                      className="w-2.5 h-2.5 rounded-sm inline-block"
                      style={{ backgroundColor: SEVERITY_COLORS[item.name] }}
                    />
                    {item.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-100">{item.value}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Service Availability & Recovery Performance + Category Filter Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Simulated Availability &amp; Error Rate Trend</h3>
              <p className="text-xs text-slate-400">
                Service availability % vs synthetic error rate across recent simulation windows
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
            >
              LIVE OPS →
            </button>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.systemHealthTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timestamp" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} domain={[0, 100]} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="availability"
                  name="Availability %"
                  stroke="#10B981"
                  fill="#10B981"
                  fillOpacity={0.18}
                />
                <Area
                  type="monotone"
                  dataKey="errorRate"
                  name="Error Rate %"
                  stroke="#F43F5E"
                  fill="#F43F5E"
                  fillOpacity={0.16}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Incidents by Category &amp; Resolution Trend</h3>
              <p className="text-xs text-slate-400">Click any category to open filtered Incident Explorer</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('incidents', undefined, { categoryFilter: 'ALL' })}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
            >
              ALL →
            </button>
          </div>
          <div className="h-32 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.resolutionTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
                <Bar dataKey="avgMinutes" name="Avg Resolution (m)" fill="#06B6D4" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            {charts.categoryDistribution.slice(0, 6).map((cat) => (
              <button
                key={cat.name}
                type="button"
                onClick={() => onNavigate('incidents', undefined, { categoryFilter: cat.name })}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070B14] hover:border-cyan-500/40 px-2.5 py-1.5 text-xs transition-colors"
              >
                <span className="font-mono text-slate-300 truncate">{cat.name}</span>
                <span className="font-mono tabular-nums text-cyan-300">{cat.value}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Operational Activity + AI Reports + Latest Recoveries + Recent Tickets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Operational Timeline</h3>
            </div>
            <button type="button" onClick={() => onNavigate('audit')} className="text-xs text-cyan-400 hover:text-cyan-300">
              Audit Log
            </button>
          </div>
          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {auditLogs.slice(0, 6).map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => (ev.incidentId ? onNavigate('audit', ev.incidentId) : onNavigate('audit'))}
                className="w-full text-left rounded-lg border border-slate-800 bg-[#070B14] hover:border-cyan-500/40 p-2.5 text-xs space-y-1 transition-colors"
              >
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-cyan-400 truncate">{ev.eventType}</span>
                  <span className="text-slate-500 tabular-nums shrink-0">{formatRelativeTime(ev.createdAt)}</span>
                </div>
                <p className="text-slate-300 line-clamp-2">{ev.description}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">Recent Investigations</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('investigation')}
              className="text-xs text-violet-400 hover:text-violet-300"
            >
              AI Investigation
            </button>
          </div>
          <div className="space-y-2.5">
            {summary.activeInvestigations.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => onNavigate('investigation', inv.incidentId)}
                className="w-full text-left rounded-lg border border-slate-800 bg-[#070B14] p-3 hover:border-violet-500/40 transition-colors"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-violet-300">{inv.incidentId}</span>
                  <span className={`font-mono text-[11px] ${inv.provider === 'GEMINI' ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {inv.provider === 'GEMINI' ? 'GEMINI AI' : 'DEMO ANALYZER'}
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-200 mt-1 truncate">
                  {inv.report?.primaryRootCause || 'Investigation summary'}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Latest Recoveries</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('recovery')}
              className="text-xs text-cyan-400 hover:text-cyan-300"
            >
              Runbook Execution
            </button>
          </div>
          {summary.latestRecoveries.length === 0 ? (
            <p className="text-xs text-slate-400">No simulated executions recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {summary.latestRecoveries.map((exe) => (
                <button
                  key={exe.id}
                  type="button"
                  onClick={() => onNavigate('recovery', exe.incidentId)}
                  className="w-full text-left rounded-lg border border-slate-800 bg-[#070B14] hover:border-emerald-500/40 p-3 text-xs transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-slate-200">{exe.incidentId} · SIMULATED</span>
                    <span className={exe.status === 'SUCCESS' ? 'text-emerald-400' : 'text-rose-400'}>
                      {exe.verification.outcome || exe.status}
                    </span>
                  </div>
                  <p className="text-slate-400 mt-1 truncate">{exe.verification.summary}</p>
                </button>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              AI Status:{' '}
              <span
                className={
                  aiDiag.connectionState === 'CONNECTED'
                    ? 'text-emerald-400'
                    : aiDiag.connectionState === 'SIMULATED AI CONNECTED'
                      ? 'text-cyan-400'
                      : aiDiag.connectionState === 'ERROR'
                        ? 'text-rose-400'
                        : 'text-amber-400'
                }
              >
                {aiDiag.connectionState}
              </span>
            </span>
            <button type="button" onClick={() => onNavigate('health')} className="text-cyan-400 hover:text-cyan-300">
              {health ? formatRelativeTime(health.checkedAt) : 'Diagnostics'}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TicketIcon className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Recent IT Tickets</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tickets')}
              className="text-xs text-cyan-400 hover:text-cyan-300"
            >
              IT Tickets
            </button>
          </div>
          {tickets.length === 0 ? (
            <p className="text-xs text-slate-400">No IT tickets created yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-64 overflow-y-auto">
              {tickets.slice(0, 5).map((tkt) => (
                <button
                  key={tkt.id}
                  type="button"
                  onClick={() => onNavigate('tickets', tkt.incidentId, { ticketId: tkt.id })}
                  className="w-full text-left rounded-lg border border-slate-800 bg-[#070B14] hover:border-cyan-500/40 p-2.5 text-xs space-y-1 transition-colors"
                >
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-cyan-400">
                      {tkt.id} · {tkt.incidentId}
                    </span>
                    <span className={priorityTextClass(tkt.priority)}>{tkt.priority}</span>
                  </div>
                  <p className="text-slate-200 truncate">{tkt.title}</p>
                  <span className={`font-mono text-[10px] ${ticketStatusTextClass(tkt.status)}`}>
                    {ticketStatusLabel(tkt.status)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <AiDiagnosticsPanel
        health={health}
        onDiagnosticsUpdated={onAiDiagnosticsUpdated}
        onToast={onToast}
        compact
      />
    </div>
  );
}
