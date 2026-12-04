import type {
  AITriageResult,
  ApprovalRecord,
  ExecutionRecord,
  ITTicket,
  Incident,
  RecoveryPlan,
  RunbookRecord,
  TicketActivityEntry,
  TicketStatus,
} from '../../src/types/nexus';
import { severityToPriority } from './triage-engine';

export function ticketIdForIncident(incidentId: string): string {
  const numMatch = incidentId.match(/^INC-(\d+)$/);
  if (numMatch) return `TKT-${numMatch[1]}`;
  const qbMatch = incidentId.match(/^INC-(QB\d+)$/);
  if (qbMatch) return `TKT-${qbMatch[1]}`;
  return `TKT-${incidentId.replace(/^INC-?/i, '')}`;
}

export function defaultAssignedTeam(service: string): string {
  const svc = service.toLowerCase();
  if (svc === 'firebase-database' || svc === 'orders-db') return 'QBite Data & Ledger Ops (Simulated)';
  if (svc === 'order-api' || svc === 'student-portal') return 'QBite Order Platform Team (Simulated)';
  if (svc === 'kitchen-portal') return 'QBite Kitchen Systems Ops (Simulated)';
  if (svc === 'admin-portal') return 'QBite Catalog & Sync Ops (Simulated)';
  if (svc === 'notification-service') return 'QBite Messaging Ops (Simulated)';
  return 'SRE Platform Operations (Simulated)';
}

export function buildActivity(params: {
  actor: string;
  action: string;
  fromStatus?: TicketStatus | null;
  toStatus?: TicketStatus | null;
  note: string;
  timestamp?: string;
}): TicketActivityEntry {
  return {
    id: `ACT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    timestamp: params.timestamp || new Date().toISOString(),
    actor: params.actor,
    action: params.action,
    fromStatus: params.fromStatus ?? null,
    toStatus: params.toStatus ?? null,
    note: params.note,
  };
}

export function createTicketForIncident(params: {
  incident: Incident;
  actor?: string;
  triage?: AITriageResult | null;
  runbook?: RunbookRecord | null;
  plan?: RecoveryPlan | null;
  approval?: ApprovalRecord | null;
  execution?: ExecutionRecord | null;
  aiDiagnosis?: string | null;
}): ITTicket {
  const { incident, actor = 'NEXUS Ticket Automator', triage, runbook, plan, approval, execution, aiDiagnosis } = params;
  const createdAt = incident.createdAt;
  const updatedAt = incident.updatedAt;

  let status: TicketStatus = 'NEW';
  let approvalStatus: ITTicket['approvalStatus'] = 'NOT_REQUESTED';
  let executionStatus: ITTicket['executionStatus'] = 'NOT_STARTED';
  let verificationResult: ITTicket['verificationResult'] = null;
  let resolutionNotes: string | null = null;

  if (execution) {
    executionStatus = execution.status;
    verificationResult = execution.verification.outcome || (execution.verification.passed ? 'VERIFIED' : 'FAILED');
    if (execution.verification.passed) {
      status = 'RESOLVED';
      resolutionNotes = generateResolutionNotes({
        incident,
        aiDiagnosis: aiDiagnosis || triage?.detectedIssue || incident.description,
        runbookName: plan?.runbookName || runbook?.name || plan?.actionName || 'Simulated Recovery Action',
        execution,
      });
    } else if (execution.status === 'CANCELLED') {
      status = 'INVESTIGATING';
    } else if (execution.status === 'ROLLED_BACK') {
      status = 'ESCALATED';
    } else {
      status = 'FAILED';
    }
  } else if (approval) {
    approvalStatus = approval.status;
    if (approval.status === 'PENDING') status = 'AWAITING_APPROVAL';
    else if (approval.status === 'APPROVED') status = 'AWAITING_APPROVAL';
    else if (approval.status === 'REJECTED') status = 'REJECTED';
    else status = 'INVESTIGATING';
  } else if (incident.status === 'RESOLVED' || incident.status === 'CLOSED') {
    status = 'RESOLVED';
    verificationResult = 'VERIFIED';
    executionStatus = 'SUCCESS';
    approvalStatus = 'APPROVED';
    resolutionNotes = `[SIMULATED] Issue resolved and verified nominal on ${incident.affectedService}. What happened: ${incident.title}. Action taken: Approved recovery procedure completed in simulation sandbox. Verification proof: Target service telemetry returned HTTP 200 HEALTHY.`;
  } else if (incident.status === 'AWAITING_APPROVAL') {
    status = 'AWAITING_APPROVAL';
    approvalStatus = 'PENDING';
  } else if (incident.status === 'INVESTIGATING' || aiDiagnosis) {
    status = 'INVESTIGATING';
  } else if (triage) {
    status = 'TRIAGED';
  }

  const history: TicketActivityEntry[] = [
    buildActivity({
      actor,
      action: 'TICKET_CREATED',
      fromStatus: null,
      toStatus: 'NEW',
      note: `Auto-created ticket for ${incident.id} affecting ${incident.affectedService}.`,
      timestamp: createdAt,
    }),
  ];

  if (status !== 'NEW') {
    history.push(
      buildActivity({
        actor: 'NEXUS Workflow Engine',
        action: 'STATUS_SYNCED',
        fromStatus: 'NEW',
        toStatus: status,
        note: `Synchronized baseline lifecycle state (${status}) for ${incident.id}.`,
        timestamp: updatedAt,
      })
    );
  }

  return {
    id: ticketIdForIncident(incident.id),
    incidentId: incident.id,
    title: incident.title.slice(0, 240),
    description: incident.description.slice(0, 4000),
    category: triage?.category || incident.category,
    severity: triage?.severity || incident.severity,
    priority: triage?.priority || severityToPriority(incident.severity),
    status,
    assignedTeam: defaultAssignedTeam(incident.affectedService).slice(0, 120),
    assignedOperator: 'Alex Rivera (Demo SRE Lead)',
    affectedService: incident.affectedService.slice(0, 160),
    aiDiagnosis: (aiDiagnosis || triage?.detectedIssue || null)?.slice(0, 2000) ?? null,
    selectedRunbookId: plan?.runbookId || runbook?.id || triage?.recommendedRunbookId || null,
    selectedRunbookName: (plan?.runbookName || runbook?.name || null)?.slice(0, 180) ?? null,
    approvalStatus,
    executionStatus,
    verificationResult: verificationResult ? String(verificationResult).slice(0, 1000) as ITTicket['verificationResult'] : null,
    resolutionNotes: resolutionNotes ? resolutionNotes.slice(0, 2000) : null,
    createdAt,
    updatedAt,
    activityHistory: history,
  };
}

export function generateResolutionNotes(params: {
  incident: Incident;
  aiDiagnosis: string;
  runbookName: string;
  execution: ExecutionRecord;
}): string {
  const { incident, aiDiagnosis, runbookName, execution } = params;
  return [
    `What happened: ${incident.title} (${aiDiagnosis}).`,
    `Action taken: Executed ${runbookName} (${execution.actionType}) inside simulated sandbox under approval ${execution.approvalId}.`,
    `Verification proof: ${execution.verification.beforeState} -> ${execution.verification.afterState} (${execution.verification.summary}).`,
  ]
    .join(' ')
    .slice(0, 2000);
}
