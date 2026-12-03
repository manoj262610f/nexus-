import {
  Activity,
  AlertOctagon,
  ArrowRight,
  Brain,
  Clock,
  FlaskConical,
  History,
  Play,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AuditLogRecord, DashboardSummary, HealthCheckReport, Incident } from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  environmentModeLabel,
  formatRelativeTime,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
  statusLabel,
  statusTextClass,
} from '../utils/format';

export type { NavTab };

interface OverviewPageProps {
  summary: DashboardSummary | null;
  health: HealthCheckReport | null;
  auditLogs: AuditLogRecord[];
  incidents: Incident[];
  loading: boolean;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onLaunchMissionMode: (incidentId: string) => void;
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
  loading,
  onNavigate,
  onLaunchMissionMode,
}: OverviewPageProps) {
  if (loading || !summary) {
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

  const { metrics, charts, enterprise } = summary;
  const services = enterprise?.services || [];
  const walkthroughTarget =
    incidents.find((i) => i.id === 'INC-1001') || summary.recentIncidents[0] || null;

  const kpiCards = [
    { label: 'Total Incidents', value: metrics.totalIncidents, sub: 'Seeded & custom records', accent: 'text-white' },
    { label: 'Open Incidents', value: metrics.openIncidents, sub: 'Awaiting triage', accent: 'text-rose-400' },
    { label: 'Critical Active', value: metrics.criticalIncidents, sub: 'Immediate attention', accent: 'text-rose-400' },
    { label: 'Investigating', value: metrics.investigatingIncidents, sub: 'Active diagnostics', accent: 'text-cyan-400' },
    { label: 'Awaiting Approval', value: metrics.awaitingApprovalIncidents, sub: 'Human sign-off required', accent: 'text-amber-400' },
    { label: 'Resolved', value: metrics.resolvedIncidents, sub: 'Verified outcomes', accent: 'text-emerald-400' },
    { label: 'Avg Resolution Time', value: `${metrics.avgResolutionMinutes}m`, sub: 'From stored records', accent: 'text-slate-100' },
    { label: 'AI Investigation Rate', value: `${metrics.aiInvestigationSuccessRate}%`, sub: 'Completed reports', accent: 'text-cyan-400' },
  ];

  // Priority Actions Queue (actionable items only)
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
      label: `Run Guided Scenario · ${walkthroughTarget.id}`,
      detail: 'Launch Scenario Lab or Mission Mode to walk through the full recovery cycle.',
      actionLabel: 'Open Scenario Lab',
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
            <span>NEXUS MART COMMAND CENTER</span>
            <span aria-hidden="true">·</span>
            <span>SYNTHETIC DEMO SIMULATION</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">
              MODE: {enterprise ? environmentModeLabel(enterprise.environmentMode) : 'INCIDENT ACTIVE'}
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-semibold text-white">
            Detect. Understand. Decide. Recover. Verify.
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            Real-time operational overview across NEXUS MART&apos;s 6 simulated e-commerce services. Every insight,
            investigation stage, approval gate, and recovery verification is computed from shared application state.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {walkthroughTarget && (
            <button
              type="button"
              onClick={() => onLaunchMissionMode(walkthroughTarget.id)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Launch Mission Mode ({walkthroughTarget.id})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('scenarios')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 transition-colors whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5 text-cyan-400" />
            <span>Scenario Lab</span>
          </button>
        </div>
      </div>

      {/* E. Infrastructure Status Strip (6 Virtual Services) */}
      {services.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>NEXUS MART Infrastructure Status (Simulated)</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('topology')}
              className="text-xs text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
            >
              <span>Infrastructure Map</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
            {services.map((svc) => (
              <button
                key={svc.id}
                type="button"
                onClick={() =>
                  svc.activeIncidentIds[0]
                    ? onNavigate('investigation', svc.activeIncidentIds[0])
                    : onNavigate('topology')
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
                  <span>HTTP {svc.metrics.httpCode}</span>
                  <span>CPU {svc.metrics.cpuPercent}%</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 8 KPI Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpiCards.map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
            <p className="text-xs text-slate-400">{kpi.label}</p>
            <p className={`text-2xl font-semibold font-mono tabular-nums mt-1.5 ${kpi.accent}`}>{kpi.value}</p>
            <p className="text-[11px] text-slate-500 mt-1">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* C. Active Incident Radar + F. Priority Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Active Incident Radar</h3>
              <p className="text-xs text-slate-400">Live simulated incidents sorted by operational priority</p>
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
            {summary.recentIncidents.map((inc) => (
              <div key={inc.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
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
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', inc.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-cyan-500/50 text-xs text-slate-200 whitespace-nowrap"
                  >
                    Investigate
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* F. Priority Actions */}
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
            <span className="text-[11px] font-mono text-slate-500">DEMO TELEMETRY</span>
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
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-white">Severity Distribution</h3>
            <p className="text-xs text-slate-400">Stored incident severities across NEXUS MART</p>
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
                <div key={item.name} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-2 text-slate-300">
                    <span
                      className="w-2.5 h-2.5 rounded-sm inline-block"
                      style={{ backgroundColor: SEVERITY_COLORS[item.name] }}
                    />
                    {item.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-100">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* B. Operational Activity Lifecycle Timeline + D. AI Summary + Latest Recoveries */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* B. Operational Lifecycle Timeline */}
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Operational Activity Timeline</h3>
            </div>
            <button type="button" onClick={() => onNavigate('audit')} className="text-xs text-cyan-400">
              Full Log
            </button>
          </div>
          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {auditLogs.slice(0, 6).map((ev) => (
              <div key={ev.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-cyan-400">{ev.eventType}</span>
                  <span className="text-slate-500 tabular-nums">{formatRelativeTime(ev.createdAt)}</span>
                </div>
                <p className="text-slate-300 line-clamp-2">{ev.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* D. AI / Rule-Based Intelligence Summary */}
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Intelligence Reports</h3>
            </div>
            <button type="button" onClick={() => onNavigate('investigation')} className="text-xs text-cyan-400">
              Engine
            </button>
          </div>
          <div className="space-y-2.5">
            {summary.activeInvestigations.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => onNavigate('root-cause', inv.incidentId)}
                className="w-full text-left rounded-lg border border-slate-800 bg-[#070B14] p-3 hover:border-slate-700 transition-colors"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-cyan-400">{inv.incidentId}</span>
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

        {/* Latest Simulated Recoveries & System Health */}
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Latest Simulated Recoveries</h3>
            </div>
            <button type="button" onClick={() => onNavigate('recovery')} className="text-xs text-cyan-400">
              Orchestrator
            </button>
          </div>
          {summary.latestRecoveries.length === 0 ? (
            <p className="text-xs text-slate-400">No simulated executions recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {summary.latestRecoveries.map((exe) => (
                <div key={exe.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-slate-200">{exe.incidentId} · SIMULATED</span>
                    <span className={exe.status === 'SUCCESS' ? 'text-emerald-400' : 'text-rose-400'}>
                      {exe.verification.outcome || exe.status}
                    </span>
                  </div>
                  <p className="text-slate-400 mt-1 truncate">{exe.verification.summary}</p>
                </div>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              AI Status:{' '}
              <span className={summary.geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}>
                {summary.geminiConfigured ? 'Gemini Configured' : 'Demo Analyzer'}
              </span>
            </span>
            <button type="button" onClick={() => onNavigate('health')} className="text-cyan-400 hover:text-cyan-300">
              {health ? formatRelativeTime(health.checkedAt) : 'Diagnostics'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
