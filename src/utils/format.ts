import type {
  ApprovalStatus,
  IncidentSeverity,
  IncidentStatus,
  LogStreamSeverity,
  RecoveryActionType,
  RiskLevel,
  ServiceHealthStatus,
  SimulationEnvironmentMode,
  TicketPriority,
  TicketStatus,
  VerificationOutcome,
} from '../types/nexus';

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatPreciseTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function logSeverityTextClass(severity: LogStreamSeverity | string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'text-rose-400';
    case 'ERROR':
      return 'text-red-400';
    case 'WARNING':
      return 'text-amber-400';
    case 'NOTICE':
      return 'text-cyan-300';
    case 'INFO':
      return 'text-emerald-400';
    case 'DEBUG':
      return 'text-slate-400';
    default:
      return 'text-slate-300';
  }
}

export function logSeveritySurfaceClass(severity: LogStreamSeverity | string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    case 'ERROR':
      return 'bg-red-500/10 text-red-300 border-red-500/35';
    case 'WARNING':
      return 'bg-amber-500/10 text-amber-300 border-amber-500/35';
    case 'NOTICE':
      return 'bg-cyan-500/10 text-cyan-300 border-cyan-500/35';
    case 'INFO':
      return 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30';
    case 'DEBUG':
      return 'bg-slate-700/30 text-slate-300 border-slate-600/40';
    default:
      return 'bg-slate-500/10 text-slate-300 border-slate-500/30';
  }
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return `${Math.max(0, diffSec)}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function severityTextClass(severity: IncidentSeverity | RiskLevel): string {
  switch (severity) {
    case 'CRITICAL':
      return 'text-rose-400';
    case 'HIGH':
      return 'text-amber-400';
    case 'MEDIUM':
      return 'text-cyan-400';
    case 'LOW':
      return 'text-slate-400';
  }
}

export function severitySurfaceClass(severity: IncidentSeverity | RiskLevel): string {
  switch (severity) {
    case 'CRITICAL':
      return 'bg-rose-500/10 text-rose-300 border-rose-500/30';
    case 'HIGH':
      return 'bg-amber-500/10 text-amber-300 border-amber-500/30';
    case 'MEDIUM':
      return 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30';
    case 'LOW':
      return 'bg-slate-500/10 text-slate-300 border-slate-500/30';
  }
}

export function statusTextClass(status: IncidentStatus): string {
  switch (status) {
    case 'OPEN':
      return 'text-rose-400';
    case 'INVESTIGATING':
      return 'text-cyan-400';
    case 'AWAITING_APPROVAL':
      return 'text-amber-400';
    case 'RESOLVING':
      return 'text-blue-400';
    case 'RESOLVED':
    case 'CLOSED':
      return 'text-emerald-400';
    case 'FAILED':
      return 'text-red-400';
  }
}

export function statusLabel(status: IncidentStatus): string {
  switch (status) {
    case 'AWAITING_APPROVAL':
      return 'Awaiting Approval';
    case 'INVESTIGATING':
      return 'Investigating';
    case 'RESOLVING':
      return 'Resolving';
    case 'RESOLVED':
      return 'Resolved';
    case 'CLOSED':
      return 'Closed';
    case 'FAILED':
      return 'Failed';
    case 'OPEN':
      return 'Open';
  }
}

export function approvalStatusTextClass(status: ApprovalStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'text-emerald-400';
    case 'PENDING':
      return 'text-amber-400';
    case 'MORE_EVIDENCE_REQUESTED':
      return 'text-cyan-400';
    case 'REJECTED':
    case 'EXPIRED':
      return 'text-rose-400';
  }
}

export function approvalStatusLabel(status: ApprovalStatus): string {
  switch (status) {
    case 'MORE_EVIDENCE_REQUESTED':
      return 'More Evidence Requested';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'EXPIRED':
      return 'Expired';
    case 'PENDING':
      return 'Pending Approval';
  }
}

export function serviceHealthTextClass(health: ServiceHealthStatus): string {
  switch (health) {
    case 'HEALTHY':
      return 'text-emerald-400';
    case 'DEGRADED':
      return 'text-amber-400';
    case 'UNHEALTHY':
      return 'text-rose-400';
  }
}

export function serviceHealthBorderClass(health: ServiceHealthStatus): string {
  switch (health) {
    case 'HEALTHY':
      return 'border-emerald-500/30 bg-[#0B1220]';
    case 'DEGRADED':
      return 'border-amber-500/40 bg-[#0B1220]';
    case 'UNHEALTHY':
      return 'border-rose-500/50 bg-[#0B1220]';
  }
}

export function environmentModeLabel(mode: SimulationEnvironmentMode): string {
  switch (mode) {
    case 'NORMAL':
      return 'NORMAL BASELINE';
    case 'INCIDENT':
      return 'INCIDENT ACTIVE';
    case 'RECOVERED':
      return 'RECOVERED STATE';
  }
}

export function actionTypeLabel(actionType: RecoveryActionType): string {
  switch (actionType) {
    case 'SIMULATED_RESTART':
      return 'Simulated Service Restart';
    case 'SIMULATED_WORKLOAD_THROTTLE':
      return 'Simulated Workload Throttle';
    case 'SIMULATED_CACHE_CLEAR':
      return 'Simulated Cache Clear';
    case 'SIMULATED_CONNECTION_RETRY':
      return 'Simulated Connection Pool Recovery';
    case 'SIMULATED_KITCHEN_RESYNC':
      return 'Simulated Kitchen Queue Resync';
    case 'SIMULATED_MENU_SYNC_REFRESH':
      return 'Simulated Menu Sync Refresh';
    case 'SIMULATED_NOTIFICATION_RETRY':
      return 'Simulated Notification Replay';
    case 'SIMULATED_LATENCY_MITIGATION':
      return 'Simulated Latency Mitigation';
    case 'SIMULATED_HEALTH_CHECK':
      return 'Simulated Health Check';
    case 'SIMULATED_AVAILABILITY_VERIFY':
      return 'Simulated Availability Verify';
    case 'SIMULATED_MONITOR_ONLY':
      return 'Simulated Observation (No Restart)';
  }
}

export function workflowStatusTextClass(status: 'OPERATIONAL' | 'DEGRADED' | 'DISRUPTED'): string {
  switch (status) {
    case 'OPERATIONAL':
      return 'text-emerald-400';
    case 'DEGRADED':
      return 'text-amber-400';
    case 'DISRUPTED':
      return 'text-rose-400';
  }
}

export function verificationOutcomeTextClass(outcome: VerificationOutcome | undefined, passed: boolean): string {
  if (outcome === 'INCONCLUSIVE') return 'text-amber-400';
  return outcome === 'VERIFIED' || (!outcome && passed) ? 'text-emerald-400' : 'text-rose-400';
}

export function ticketStatusLabel(status: TicketStatus): string {
  return status.replace(/_/g, ' ');
}

export function ticketStatusTextClass(status: TicketStatus): string {
  switch (status) {
    case 'RESOLVED':
      return 'text-emerald-400';
    case 'FAILED':
    case 'REJECTED':
    case 'ESCALATED':
      return 'text-rose-400';
    case 'AWAITING_APPROVAL':
    case 'EXECUTING':
    case 'VERIFYING':
      return 'text-amber-400';
    case 'INVESTIGATING':
    case 'TRIAGED':
      return 'text-cyan-400';
    default:
      return 'text-slate-300';
  }
}

export function priorityTextClass(priority: TicketPriority): string {
  switch (priority) {
    case 'P1':
      return 'text-rose-400';
    case 'P2':
      return 'text-amber-400';
    case 'P3':
      return 'text-cyan-400';
    case 'P4':
      return 'text-slate-400';
  }
}
