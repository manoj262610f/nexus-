import {
  collection,
  doc,
  onSnapshot,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './config';
import type {
  AuditEventType,
  AuditLogRecord,
  ITTicket,
  Incident,
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
} from '../types/nexus';

const VALID_CATEGORIES = new Set<string>([
  'APPLICATION',
  'DATABASE',
  'NETWORK',
  'SERVER',
  'SECURITY',
  'CLOUD',
  'STORAGE',
  'OTHER',
]);
const VALID_SEVERITIES = new Set<string>(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const VALID_STATUSES = new Set<string>([
  'OPEN',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'RESOLVING',
  'RESOLVED',
  'CLOSED',
  'FAILED',
]);

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toIsoTimestamp(val: unknown, fallback?: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (val && typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      // ignore
    }
  }
  if (typeof val === 'string' && val.trim()) {
    return val.trim();
  }
  return fallback || new Date().toISOString();
}

function mapIncidentSnapshot(docId: string, data: Record<string, unknown>): Incident {
  const id = nonEmptyString(data.id) || docId;
  const title =
    nonEmptyString(data.title) ||
    nonEmptyString(data.name) ||
    nonEmptyString(data.subject) ||
    `Incident ${docId}`;
  const description =
    nonEmptyString(data.description) ||
    nonEmptyString(data.summary) ||
    nonEmptyString(data.message) ||
    nonEmptyString(data.details) ||
    title;
  const rawCat = String(data.category || '').trim().toUpperCase();
  const category = (VALID_CATEGORIES.has(rawCat) ? rawCat : 'APPLICATION') as IncidentCategory;
  const rawSev = String(data.severity || '').trim().toUpperCase();
  const severity = (VALID_SEVERITIES.has(rawSev) ? rawSev : 'MEDIUM') as IncidentSeverity;
  const rawStatus = String(data.status || '').trim().toUpperCase();
  const status = (VALID_STATUSES.has(rawStatus) ? rawStatus : 'OPEN') as IncidentStatus;

  const createdAt = toIsoTimestamp(data.createdAt ?? data.serverUpdatedAt);
  const updatedAt = toIsoTimestamp(data.updatedAt ?? data.serverUpdatedAt, createdAt);

  return {
    id,
    title,
    description,
    category,
    severity,
    status,
    affectedApplication:
      nonEmptyString(data.affectedApplication) || nonEmptyString(data.application) || 'QBite – SVCE Smart Cafe',
    affectedService: nonEmptyString(data.affectedService) || nonEmptyString(data.service) || 'order-api',
    environment: nonEmptyString(data.environment) || 'production',
    source: nonEmptyString(data.source) || 'Cloud Firestore',
    reporter: nonEmptyString(data.reporter) || nonEmptyString(data.author) || 'System / Firestore Console',
    isDemo: Boolean(data.isDemo),
    syntheticTelemetry:
      data.syntheticTelemetry && typeof data.syntheticTelemetry === 'object'
        ? (data.syntheticTelemetry as Incident['syntheticTelemetry'])
        : null,
    acknowledgedAt: nonEmptyString(data.acknowledgedAt),
    resolvedAt: nonEmptyString(data.resolvedAt),
    createdAt,
    updatedAt,
  };
}

function mapTicketSnapshot(docId: string, data: Record<string, unknown>): ITTicket {
  const createdAt = toIsoTimestamp(data.createdAt ?? data.serverUpdatedAt);
  const updatedAt = toIsoTimestamp(data.updatedAt ?? data.serverUpdatedAt, createdAt);
  return {
    id: nonEmptyString(data.id) || docId,
    incidentId: nonEmptyString(data.incidentId) || '',
    title: nonEmptyString(data.title) || `Ticket ${docId}`,
    description: nonEmptyString(data.description) || '',
    category: (nonEmptyString(data.category) || 'APPLICATION') as IncidentCategory,
    severity: (nonEmptyString(data.severity) || 'MEDIUM') as IncidentSeverity,
    priority: (nonEmptyString(data.priority) || 'P3') as ITTicket['priority'],
    status: (nonEmptyString(data.status) || 'NEW') as ITTicket['status'],
    assignedTeam: nonEmptyString(data.assignedTeam) || 'Operations Triage',
    assignedOperator: nonEmptyString(data.assignedOperator) || 'Unassigned',
    affectedService: nonEmptyString(data.affectedService) || 'order-api',
    aiDiagnosis: nonEmptyString(data.aiDiagnosis),
    selectedRunbookId: nonEmptyString(data.selectedRunbookId),
    selectedRunbookName: nonEmptyString(data.selectedRunbookName),
    approvalStatus: (nonEmptyString(data.approvalStatus) || 'NOT_REQUESTED') as ITTicket['approvalStatus'],
    executionStatus: (nonEmptyString(data.executionStatus) || 'NOT_STARTED') as ITTicket['executionStatus'],
    verificationResult: (nonEmptyString(data.verificationResult) || null) as ITTicket['verificationResult'],
    resolutionNotes: nonEmptyString(data.resolutionNotes),
    createdAt,
    updatedAt,
    activityHistory: Array.isArray(data.activityHistory)
      ? (data.activityHistory as ITTicket['activityHistory'])
      : [],
  };
}

function mapAuditSnapshot(docId: string, data: Record<string, unknown>): AuditLogRecord {
  return {
    id: nonEmptyString(data.id) || docId,
    incidentId: nonEmptyString(data.incidentId),
    eventType: (nonEmptyString(data.eventType) || 'INCIDENT_UPDATED') as AuditEventType,
    actor: nonEmptyString(data.actor) || 'System',
    description: nonEmptyString(data.description) || '',
    metadata: data.metadata && typeof data.metadata === 'object' ? (data.metadata as Record<string, unknown>) : {},
    createdAt: toIsoTimestamp(data.createdAt ?? data.serverUpdatedAt),
  };
}

export interface NexusRealtimeCallbacks {
  onIncidents?: (incidents: Incident[]) => void;
  onTickets?: (tickets: ITTicket[]) => void;
  onAuditLogs?: (auditLogs: AuditLogRecord[]) => void;
  onAnyChange?: () => void;
  onError?: (err: Error) => void;
}

export function subscribeNexusRealtime(callbacks: NexusRealtimeCallbacks): Unsubscribe {
  let disposed = false;
  const unsubs: Unsubscribe[] = [];
  const initializedFlags = new Set<string>();

  const notifyChangeIfReady = (key: string) => {
    if (disposed) return;
    if (!initializedFlags.has(key)) {
      initializedFlags.add(key);
      return;
    }
    callbacks.onAnyChange?.();
  };

  const handleSubError = (err: unknown) => {
    if (disposed) return;
    const normalized = err instanceof Error ? err : new Error(String(err));
    callbacks.onError?.(normalized);
  };

  unsubs.push(
    onSnapshot(
      collection(db, 'nexus_incidents'),
      (snap) => {
        if (disposed) return;
        const list = snap.docs
          .map((d) => mapIncidentSnapshot(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onIncidents?.(list);
        notifyChangeIfReady('nexus_incidents');
      },
      handleSubError
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'nexus_tickets'),
      (snap) => {
        if (disposed) return;
        const list = snap.docs
          .map((d) => mapTicketSnapshot(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onTickets?.(list);
        notifyChangeIfReady('nexus_tickets');
      },
      handleSubError
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'nexus_audit_logs'),
      (snap) => {
        if (disposed) return;
        const list = snap.docs
          .map((d) => mapAuditSnapshot(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onAuditLogs?.(list);
        notifyChangeIfReady('nexus_audit_logs');
      },
      handleSubError
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'nexus_approvals'),
      () => {
        notifyChangeIfReady('nexus_approvals');
      },
      handleSubError
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'nexus_runbooks'),
      () => {
        notifyChangeIfReady('nexus_runbooks');
      },
      handleSubError
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'nexus_state', 'default'),
      () => {
        notifyChangeIfReady('nexus_state');
      },
      handleSubError
    )
  );

  return () => {
    disposed = true;
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // Ignore listener teardown errors
      }
    }
  };
}
