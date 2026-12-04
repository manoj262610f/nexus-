import type {
  AITriageResult,
  ApprovalRecord,
  ExecutionRecord,
  Incident,
  IncidentSeverity,
  InvestigationRecord,
  LogStreamSeverity,
  RecoveryPlan,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
} from '../types/nexus';

export const DEMO_LOG_RETENTION_LIMIT = 500;

export const QBITE_LOG_SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
] as const;

export const DEMO_LOG_CATEGORIES = [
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
] as const;

let logSeqCounter = 0;
let lastAllocatedMs = 0;

function nextDistinctMs(preferredMs?: number): number {
  const base = preferredMs ?? Date.now();
  const next = base > lastAllocatedMs ? base : lastAllocatedMs + 125;
  lastAllocatedMs = next;
  return next;
}

export function makeLogEventId(): string {
  logSeqCounter += 1;
  return `LOGE-${Date.now().toString(36).toUpperCase()}-${logSeqCounter.toString(36).toUpperCase().padStart(3, '0')}`;
}

export function makeTraceId(tag = 'QB'): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `TRC-${tag}-${rand}`;
}

export interface DemoLogInput {
  service: string;
  severity: LogStreamSeverity;
  category: string;
  message: string;
  incidentId?: string | null;
  traceId?: string | null;
  details?: Record<string, unknown>;
  source?: string;
  timestamp?: string;
}

export function appendDemoLogSequence(
  existing: SimulationStreamEvent[],
  inputs: DemoLogInput[],
  baseTimestampMs?: number,
  maxRetention = DEMO_LOG_RETENTION_LIMIT
): SimulationStreamEvent[] {
  if (inputs.length === 0) return existing;

  const built: SimulationStreamEvent[] = [];
  for (let i = 0; i < inputs.length; i += 1) {
    const item = inputs[i];
    let tsIso = item.timestamp;
    if (!tsIso) {
      const targetMs = baseTimestampMs !== undefined ? baseTimestampMs + i * 180 : undefined;
      tsIso = new Date(nextDistinctMs(targetMs)).toISOString();
    } else {
      const parsed = new Date(tsIso).getTime();
      if (!Number.isNaN(parsed)) {
        tsIso = new Date(nextDistinctMs(parsed)).toISOString();
      }
    }

    built.push({
      id: makeLogEventId(),
      timestamp: tsIso,
      service: item.service,
      severity: item.severity,
      category: item.category,
      incidentId: item.incidentId ?? null,
      traceId: item.traceId ?? null,
      message: item.message,
      details: item.details ?? {},
      source: item.source ?? 'QBite Demo Simulation Engine',
    });
  }

  // Sort combined stream newest-first while preserving monotonic causality
  const combined = [...built.reverse(), ...existing];
  combined.sort((a, b) => {
    const cmp = b.timestamp.localeCompare(a.timestamp);
    return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
  });
  return combined.slice(0, maxRetention);
}

export function formatStreamEventsAsRawLogText(events: SimulationStreamEvent[]): string {
  return [...events]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .map((ev) => `${ev.timestamp} ${ev.severity} [${ev.service}] ${ev.message}${ev.traceId ? ` (trace=${ev.traceId})` : ''}`)
    .join('\n');
}

export interface ScenarioLogBuildParams {
  scenarioKey: string;
  incidentId: string;
  targetService: string;
  correlatedService?: string;
  severity: IncidentSeverity;
  actor: string;
  description?: string;
  httpCode?: number;
  responseTimeMs?: number;
  errorRatePercent?: number;
}

export function buildScenarioFaultLogInputs(params: ScenarioLogBuildParams): {
  traceId: string;
  inputs: DemoLogInput[];
} {
  const traceId = makeTraceId(params.incidentId.replace(/[^A-Z0-9]/gi, '').slice(-4) || 'FLT');
  const key = params.scenarioKey.toUpperCase();
  const incId = params.incidentId;
  const svc = params.targetService;
  const peer = params.correlatedService || 'order-api';
  const httpCode = params.httpCode ?? (params.severity === 'CRITICAL' ? 503 : 500);
  const latency = params.responseTimeMs ?? (params.severity === 'CRITICAL' ? 3200 : 1650);
  const errRate = params.errorRatePercent ?? (params.severity === 'CRITICAL' ? 28.4 : 11.5);

  if (key.includes('ORDER_WRITE_FAILURE') || key === 'DB_CONNECTIVITY') {
    return {
      traceId,
      inputs: [
        {
          service: 'auth-service',
          severity: 'DEBUG',
          category: 'AUTHENTICATION',
          incidentId: incId,
          traceId,
          message: 'Student session token S-2041 validated for cafeteria checkout.',
          details: { httpCode: 200, latencyMs: 24, studentId: 'S-2041' },
          source: 'auth-service-gateway',
        },
        {
          service: 'student-portal',
          severity: 'INFO',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: 'Student submitted lunch checkout cart (2 items, ₹195).',
          details: { action: 'CHECKOUT_SUBMIT', items: 2 },
          source: 'student-portal-edge',
        },
        {
          service: svc === 'firebase-database' ? 'order-api' : svc,
          severity: 'INFO',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: 'Incoming POST /api/orders submission received; starting database write transaction.',
          details: { route: 'POST /api/orders', targetDb: svc },
          source: 'order-api-controller',
        },
        {
          service: svc,
          severity: 'WARNING',
          category: 'DATABASE',
          incidentId: incId,
          traceId,
          message: `Database commit latency exceeded threshold (${latency}ms, pending write queue = 48).`,
          details: { latencyMs: latency, pendingWrites: 48, thresholdMs: 1200 },
          source: 'firebase-db-write-monitor',
        },
        {
          service: svc,
          severity: 'CRITICAL',
          category: 'DATABASE',
          incidentId: incId,
          traceId,
          message: 'Order write operation failed: WRITE_LOCK_TIMEOUT blocked write queue.',
          details: { errorCode: 'WRITE_LOCK_TIMEOUT', httpCode, errorRatePercent: errRate },
          source: 'firebase-db-engine',
        },
        {
          service: peer === svc ? 'order-api' : peer,
          severity: 'ERROR',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: `Order transaction rolled back after datastore timeout; returned HTTP ${httpCode} to student-portal.`,
          details: { httpCode, latencyMs: latency, rollback: true },
          source: 'order-api-tx-manager',
        },
        {
          service: 'student-portal',
          severity: 'ERROR',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: `Checkout failed with HTTP ${httpCode} Service Unavailable; order could not be placed.`,
          details: { httpCode, affectedWorkflow: 'Student: Place order & view live status' },
          source: 'student-portal-checkout',
        },
        {
          service: 'notification-service',
          severity: 'NOTICE',
          category: 'NOTIFICATION',
          incidentId: incId,
          traceId,
          message: 'Skipped order confirmation dispatch because order persistence rolled back.',
          details: { skippedReason: 'ORDER_COMMIT_FAILED' },
          source: 'notification-dispatcher',
        },
        {
          service: 'background-worker',
          severity: 'WARNING',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident detector raised ${incId} (${params.severity}) from fault scenario ${key} triggered by ${params.actor}.`,
          details: { scenarioKey: key, actor: params.actor, errorRatePercent: errRate },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  if (key.includes('KITCHEN_QUEUE_LAG') || key === 'API_FAILURE') {
    return {
      traceId,
      inputs: [
        {
          service: 'order-api',
          severity: 'INFO',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: 'Student order ORD-4093 saved cleanly in orders ledger (HTTP 201).',
          details: { orderId: 'ORD-4093', httpCode: 201 },
          source: 'order-api-controller',
        },
        {
          service: 'firebase-database',
          severity: 'DEBUG',
          category: 'DATABASE',
          incidentId: incId,
          traceId,
          message: 'Published order change event for offset #4093 to kitchen snapshot feed.',
          details: { offset: 4093 },
          source: 'firebase-db-stream',
        },
        {
          service: svc,
          severity: 'WARNING',
          category: 'KITCHEN_SYNC',
          incidentId: incId,
          traceId,
          message: `Kitchen display subscription heartbeat lag exceeded ${latency}ms.`,
          details: { latencyMs: latency, lastCursorOffset: 4092 },
          source: 'kitchen-portal-sync',
        },
        {
          service: svc,
          severity: 'ERROR',
          category: 'KITCHEN_SYNC',
          incidentId: incId,
          traceId,
          message: 'Order synchronization delayed: kitchen-portal missed 14 committed orders after offset #4092.',
          details: { missedOrders: 14, httpCode, errorRatePercent: errRate },
          source: 'kitchen-portal-listener',
        },
        {
          service: 'background-worker',
          severity: 'WARNING',
          category: 'WORKER_QUEUE',
          incidentId: incId,
          traceId,
          message: 'Kitchen queue replay consumer awaiting cursor reset; dispatch backlog building.',
          details: { backlogCount: 14 },
          source: 'background-worker-stream',
        },
        {
          service: 'notification-service',
          severity: 'WARNING',
          category: 'NOTIFICATION',
          incidentId: incId,
          traceId,
          message: 'Order-ready notification schedule delayed while kitchen board awaits synced tickets.',
          details: { delayedTickets: 14 },
          source: 'notification-scheduler',
        },
        {
          service: 'order-api',
          severity: 'NOTICE',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident ${incId} (${params.severity}) created for ${key} affecting ${svc} & ${peer}.`,
          details: { scenarioKey: key, actor: params.actor },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  if (key.includes('MENU_SYNC_MISMATCH')) {
    return {
      traceId,
      inputs: [
        {
          service: 'admin-portal',
          severity: 'INFO',
          category: 'MENU_SYNC',
          incidentId: incId,
          traceId,
          message: 'Cafeteria administrator marked "Paneer Wrap" SOLD OUT (catalog revision v418).',
          details: { revision: 'v418', item: 'Paneer Wrap', available: false },
          source: 'admin-portal-catalog',
        },
        {
          service: 'firebase-database',
          severity: 'DEBUG',
          category: 'DATABASE',
          incidentId: incId,
          traceId,
          message: 'Catalog document updated atomically to revision v418.',
          details: { revision: 'v418' },
          source: 'firebase-db-catalog',
        },
        {
          service: 'menu-api',
          severity: 'ERROR',
          category: 'MENU_SYNC',
          incidentId: incId,
          traceId,
          message: 'Cache invalidation webhook timed out with ERR_SYNC_STALE_VERSION.',
          details: { expectedRev: 'v418', cachedRev: 'v414', errorCode: 'ERR_SYNC_STALE_VERSION' },
          source: 'menu-api-cache-sync',
        },
        {
          service: 'student-portal',
          severity: 'WARNING',
          category: 'MENU_SYNC',
          incidentId: incId,
          traceId,
          message: 'Student menu browser still rendering stale catalog v414 (sold-out item selectable).',
          details: { renderedRev: 'v414' },
          source: 'student-portal-catalog',
        },
        {
          service: 'order-api',
          severity: 'ERROR',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: 'Rejected 6 checkout attempts with HTTP 409 Conflict (item already sold out in v418).',
          details: { httpCode: 409, conflictCount: 6 },
          source: 'order-api-validator',
        },
        {
          service: svc,
          severity: 'NOTICE',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident ${incId} (${params.severity}) created: menu catalog revision skew (v414 vs v418).`,
          details: { scenarioKey: key, actor: params.actor },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  if (key.includes('NOTIFICATION_DELIVERY_FAILURE')) {
    return {
      traceId,
      inputs: [
        {
          service: 'kitchen-portal',
          severity: 'INFO',
          category: 'KITCHEN_SYNC',
          incidentId: incId,
          traceId,
          message: 'Kitchen staff marked order ORD-4108 READY_FOR_PICKUP at Counter 2.',
          details: { orderId: 'ORD-4108', counter: 2 },
          source: 'kitchen-portal-prep',
        },
        {
          service: svc,
          severity: 'WARNING',
          category: 'NOTIFICATION',
          incidentId: incId,
          traceId,
          message: `Push notification dispatch latency spiked to ${latency}ms; retrying delivery batch.`,
          details: { latencyMs: latency, retryAttempt: 2 },
          source: 'notification-service-push',
        },
        {
          service: svc,
          severity: 'ERROR',
          category: 'NOTIFICATION',
          incidentId: incId,
          traceId,
          message: 'Order-ready notifications failed upstream gateway ACK and spilled into dead-letter queue (DLQ=18).',
          details: { dlqDepth: 18, httpCode, errorRatePercent: errRate },
          source: 'notification-service-dlq',
        },
        {
          service: 'student-portal',
          severity: 'WARNING',
          category: 'TRAFFIC',
          incidentId: incId,
          traceId,
          message: 'Student devices polling pickup status fallback due to missed push notifications.',
          details: { missedAlerts: 18 },
          source: 'student-portal-tracker',
        },
        {
          service: svc,
          severity: 'NOTICE',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident ${incId} (${params.severity}) created for ${key} (actor: ${params.actor}).`,
          details: { scenarioKey: key, dlqDepth: 18 },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  if (key.includes('ORDER_STATUS_STALL')) {
    return {
      traceId,
      inputs: [
        {
          service: 'kitchen-portal',
          severity: 'INFO',
          category: 'KITCHEN_SYNC',
          incidentId: incId,
          traceId,
          message: 'Kitchen marked batch ORD-4115..ORD-4129 PREPARING.',
          details: { batchCount: 15 },
          source: 'kitchen-portal-prep',
        },
        {
          service: svc,
          severity: 'WARNING',
          category: 'WORKER_QUEUE',
          incidentId: incId,
          traceId,
          message: `Status propagation consumer loop congested (CPU 91%, queue delay ${latency}ms).`,
          details: { cpuPercent: 91, queueDelayMs: latency },
          source: 'background-worker-metrics',
        },
        {
          service: svc,
          severity: 'CRITICAL',
          category: 'WORKER_QUEUE',
          incidentId: incId,
          traceId,
          message: 'Order status queue stalled with ERR_QUEUE_CONGESTED; consumer lag at 214 messages.',
          details: { consumerLag: 214, errorCode: 'ERR_QUEUE_CONGESTED', errorRatePercent: errRate },
          source: 'background-worker-consumer',
        },
        {
          service: 'student-portal',
          severity: 'ERROR',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: 'Student order tracker displaying stale PLACED state for >11 minutes despite active prep.',
          details: { staleMinutes: 11 },
          source: 'student-portal-tracker',
        },
        {
          service: svc,
          severity: 'NOTICE',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident ${incId} (${params.severity}) created for worker queue stall.`,
          details: { scenarioKey: key, actor: params.actor },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  if (key.includes('CLIENT_RUNTIME_ERROR') || key === 'SERVICE_OUTAGE') {
    return {
      traceId,
      inputs: [
        {
          service: 'auth-service',
          severity: 'INFO',
          category: 'AUTHENTICATION',
          incidentId: incId,
          traceId,
          message: 'Campus student session authenticated successfully (HTTP 200).',
          details: { httpCode: 200 },
          source: 'auth-service-sso',
        },
        {
          service: 'menu-api',
          severity: 'DEBUG',
          category: 'MENU_SYNC',
          incidentId: incId,
          traceId,
          message: 'Delivered combo modifier payload to frontend bundle.',
          details: { payloadVersion: 'v418' },
          source: 'menu-api-gateway',
        },
        {
          service: svc,
          severity: 'CRITICAL',
          category: 'ORDER_PROCESSING',
          incidentId: incId,
          traceId,
          message: `Uncaught TypeError during cart hydration crashed checkout screen (HTTP ${httpCode}).`,
          details: { errorType: 'TypeError', errorRatePercent: errRate, httpCode },
          source: 'student-portal-error-boundary',
        },
        {
          service: peer,
          severity: 'ERROR',
          category: 'TRAFFIC',
          incidentId: incId,
          traceId,
          message: 'Checkout telemetry beacon detected aborted pre-submission flows (24 client crashes/min).',
          details: { crashesPerMin: 24 },
          source: 'order-api-telemetry',
        },
        {
          service: svc,
          severity: 'NOTICE',
          category: 'INCIDENT_DETECTION',
          incidentId: incId,
          traceId,
          message: `Incident ${incId} (${params.severity}) created for ${key} on ${svc}.`,
          details: { scenarioKey: key, actor: params.actor },
          source: 'Fault Injection Lab',
        },
      ],
    };
  }

  // SERVICE_LATENCY_SPIKE or general custom fault
  return {
    traceId,
    inputs: [
      {
        service: 'student-portal',
        severity: 'INFO',
        category: 'TRAFFIC',
        incidentId: incId,
        traceId,
        message: `Peak lunch request wave routed toward ${svc}.`,
        details: { targetService: svc, scenarioKey: key },
        source: 'student-portal-edge',
      },
      {
        service: svc,
        severity: 'WARNING',
        category: 'TRAFFIC',
        incidentId: incId,
        traceId,
        message: `${svc} p95 latency degraded to ${latency}ms (threshold 450ms).`,
        details: { responseTimeMs: latency, thresholdMs: 450 },
        source: `${svc}-profiler`,
      },
      {
        service: svc,
        severity: params.severity === 'CRITICAL' ? 'CRITICAL' : 'ERROR',
        category: svc.includes('db') ? 'DATABASE' : svc.includes('menu') ? 'MENU_SYNC' : 'TRAFFIC',
        incidentId: incId,
        traceId,
        message:
          params.description?.trim() ||
          `${svc} returned degraded HTTP ${httpCode} responses (${errRate}% error rate at ${latency}ms).`,
        details: { httpCode, responseTimeMs: latency, errorRatePercent: errRate },
        source: `${svc}-monitor`,
      },
      {
        service: peer,
        severity: 'WARNING',
        category: 'INCIDENT_DETECTION',
        incidentId: incId,
        traceId,
        message: `Correlated upstream latency observed on ${peer} waiting for ${svc}.`,
        details: { upstream: peer, downstream: svc },
        source: `${peer}-circuit-breaker`,
      },
      {
        service: svc,
        severity: 'NOTICE',
        category: 'FAULT_INJECTION',
        incidentId: incId,
        traceId,
        message: `Fault injection recorded: ${incId} (${params.severity}) on ${svc} by ${params.actor}.`,
        details: { scenarioKey: key, actor: params.actor },
        source: 'Fault Injection Lab',
      },
    ],
  };
}

export function createInitialDemoLogStream(
  incidents: Incident[],
  nowIso: string
): SimulationStreamEvent[] {
  const baseMs = new Date(nowIso).getTime() - 28 * 60 * 1000;
  let stream: SimulationStreamEvent[] = [];

  // Baseline healthy startup traffic across all 9 QBite services
  const baselineInputs: DemoLogInput[] = [
    {
      service: 'firebase-database',
      severity: 'INFO',
      category: 'DATABASE',
      traceId: 'TRC-BOOT-001',
      message: 'Simulated datastore ledger pool initialized cleanly (0 active locks).',
      details: { connections: 18, maxPool: 64 },
      source: 'firebase-db-engine',
    },
    {
      service: 'auth-service',
      severity: 'INFO',
      category: 'AUTHENTICATION',
      traceId: 'TRC-BOOT-002',
      message: 'Student & kitchen staff SSO token cache warmed locally.',
      details: { activeSessions: 312 },
      source: 'auth-service-sso',
    },
    {
      service: 'menu-api',
      severity: 'INFO',
      category: 'MENU_SYNC',
      traceId: 'TRC-BOOT-003',
      message: 'Loaded SVCE Smart Cafe catalog revision v418 across edge cache.',
      details: { itemCount: 24, revision: 'v418' },
      source: 'menu-api-catalog',
    },
    {
      service: 'admin-portal',
      severity: 'DEBUG',
      category: 'MENU_SYNC',
      traceId: 'TRC-BOOT-004',
      message: 'Cafeteria admin session verified daily menu pricing parity.',
      details: { revision: 'v418' },
      source: 'admin-portal',
    },
    {
      service: 'student-portal',
      severity: 'INFO',
      category: 'TRAFFIC',
      traceId: 'TRC-BOOT-005',
      message: 'Student session authenticated successfully and rendered menu board.',
      details: { activeUsers: 486, latencyMs: 52 },
      source: 'student-portal-edge',
    },
    {
      service: 'order-api',
      severity: 'INFO',
      category: 'ORDER_PROCESSING',
      traceId: 'TRC-BOOT-006',
      message: 'Order submission pipeline listening cleanly (POST /api/orders).',
      details: { throughputRpm: 188, latencyMs: 68 },
      source: 'order-api-controller',
    },
    {
      service: 'kitchen-portal',
      severity: 'INFO',
      category: 'KITCHEN_SYNC',
      traceId: 'TRC-BOOT-007',
      message: 'Kitchen display queue synchronized with orders stream.',
      details: { activeTickets: 19 },
      source: 'kitchen-portal-sync',
    },
    {
      service: 'notification-service',
      severity: 'DEBUG',
      category: 'NOTIFICATION',
      traceId: 'TRC-BOOT-008',
      message: 'Order-ready notification worker connected cleanly to push queue.',
      details: { dlqDepth: 0 },
      source: 'notification-dispatcher',
    },
    {
      service: 'background-worker',
      severity: 'NOTICE',
      category: 'WORKER_QUEUE',
      traceId: 'TRC-BOOT-009',
      message: 'Background order-status and verification worker heartbeat nominal.',
      details: { workerThreads: 8, queueDepth: 4 },
      source: 'background-worker',
    },
  ];

  stream = appendDemoLogSequence(stream, baselineInputs, baseMs);

  // Add realistic chronological incident trails for seeded baseline incidents
  const qb004 = incidents.find((i) => i.id === 'INC-QB004');
  if (qb004) {
    const res = buildScenarioFaultLogInputs({
      scenarioKey: 'MENU_SYNC_MISMATCH',
      incidentId: qb004.id,
      targetService: qb004.affectedService,
      correlatedService: 'menu-api',
      severity: qb004.severity,
      actor: 'QBite Demo Telemetry Engine',
      httpCode: 409,
      responseTimeMs: 420,
      errorRatePercent: 8.4,
    });
    stream = appendDemoLogSequence(stream, res.inputs, baseMs + 5 * 60 * 1000);
  }

  const qb002 = incidents.find((i) => i.id === 'INC-QB002');
  if (qb002) {
    const res = buildScenarioFaultLogInputs({
      scenarioKey: 'KITCHEN_QUEUE_LAG',
      incidentId: qb002.id,
      targetService: qb002.affectedService,
      correlatedService: 'order-api',
      severity: qb002.severity,
      actor: 'QBite Demo Telemetry Engine',
      httpCode: 504,
      responseTimeMs: 1840,
      errorRatePercent: 14.2,
    });
    stream = appendDemoLogSequence(stream, res.inputs, baseMs + 11 * 60 * 1000);
  }

  const qb001 = incidents.find((i) => i.id === 'INC-QB001');
  if (qb001) {
    const res = buildScenarioFaultLogInputs({
      scenarioKey: 'ORDER_WRITE_FAILURE',
      incidentId: qb001.id,
      targetService: qb001.affectedService,
      correlatedService: 'order-api',
      severity: qb001.severity,
      actor: 'QBite Demo Telemetry Engine',
      httpCode: 503,
      responseTimeMs: 3420,
      errorRatePercent: 34.8,
    });
    stream = appendDemoLogSequence(stream, res.inputs, baseMs + 19 * 60 * 1000);
  }

  return stream;
}

export function buildSimulationTickLogInputs(params: {
  tickCount: number;
  environmentMode: SimulationEnvironmentMode;
  activeIncidentByService: Map<string, Incident>;
  degradedServices: {
    id: string;
    httpCode: number;
    responseTimeMs: number;
    errorRatePercent: number;
    healthStatus: string;
  }[];
}): DemoLogInput[] {
  const { tickCount, environmentMode, activeIncidentByService, degradedServices } = params;
  const inputs: DemoLogInput[] = [];
  const traceId = makeTraceId('TCK');

  // Rotate evenly across all 9 services so every service generates realistic continuous telemetry logs
  const primarySvc = QBITE_LOG_SERVICES[tickCount % QBITE_LOG_SERVICES.length];
  const primaryInc = activeIncidentByService.get(primarySvc);
  const degradedPrimary = degradedServices.find((d) => d.id === primarySvc);

  if (degradedPrimary && primaryInc) {
    inputs.push({
      service: primarySvc,
      severity: degradedPrimary.healthStatus === 'UNHEALTHY' ? 'ERROR' : 'WARNING',
      category: primarySvc === 'firebase-database' ? 'DATABASE' : primarySvc === 'kitchen-portal' ? 'KITCHEN_SYNC' : 'TRAFFIC',
      incidentId: primaryInc.id,
      traceId,
      message: `${primarySvc} continuing ${degradedPrimary.healthStatus} telemetry: HTTP ${degradedPrimary.httpCode}, ${degradedPrimary.responseTimeMs}ms, ${degradedPrimary.errorRatePercent}% err.`,
      details: {
        tick: tickCount,
        httpCode: degradedPrimary.httpCode,
        responseTimeMs: degradedPrimary.responseTimeMs,
        errorRatePercent: degradedPrimary.errorRatePercent,
      },
      source: `${primarySvc}-telemetry-agent`,
    });
  } else {
    const healthyMessages: Record<(typeof QBITE_LOG_SERVICES)[number], { sev: LogStreamSeverity; cat: string; msg: string }> = {
      'student-portal': {
        sev: 'INFO',
        cat: 'TRAFFIC',
        msg: 'Student portal served menu browse and order status poll (HTTP 200, 48ms).',
      },
      'kitchen-portal': {
        sev: 'INFO',
        cat: 'KITCHEN_SYNC',
        msg: 'Kitchen preparation queue synced cleanly with real-time stream cursor.',
      },
      'admin-portal': {
        sev: 'DEBUG',
        cat: 'MENU_SYNC',
        msg: 'Admin inventory availability heartbeat checked (catalog v418 synchronized).',
      },
      'auth-service': {
        sev: 'INFO',
        cat: 'AUTHENTICATION',
        msg: 'Student session authenticated successfully via campus SSO cache.',
      },
      'order-api': {
        sev: 'INFO',
        cat: 'ORDER_PROCESSING',
        msg: 'Incoming order submission batch committed within nominal latency SLA.',
      },
      'menu-api': {
        sev: 'DEBUG',
        cat: 'MENU_SYNC',
        msg: 'Menu API catalog cache hit ratio 98.4% (0 stale revision alerts).',
      },
      'notification-service': {
        sev: 'INFO',
        cat: 'NOTIFICATION',
        msg: 'Order-ready push alerts delivered cleanly (0 items in dead-letter queue).',
      },
      'firebase-database': {
        sev: 'NOTICE',
        cat: 'DATABASE',
        msg: 'Simulated ledger write/read transaction checkpoint completed cleanly.',
      },
      'background-worker': {
        sev: 'DEBUG',
        cat: 'WORKER_QUEUE',
        msg: 'Background order status worker processed queue cleanly (lag < 25ms).',
      },
    };
    const template = healthyMessages[primarySvc];
    inputs.push({
      service: primarySvc,
      severity: template.sev,
      category: template.cat,
      traceId,
      message: template.msg,
      details: { tick: tickCount, environmentMode, status: 'HEALTHY' },
      source: `${primarySvc}-telemetry-agent`,
    });
  }

  // If an incident is active on another service, periodically emit a symptom beat for that service too
  if (degradedServices.length > 0 && environmentMode === 'INCIDENT') {
    const deg = degradedServices[tickCount % degradedServices.length];
    if (deg.id !== primarySvc) {
      const inc = activeIncidentByService.get(deg.id);
      inputs.push({
        service: deg.id,
        severity: deg.healthStatus === 'UNHEALTHY' ? 'CRITICAL' : 'WARNING',
        category: deg.id === 'firebase-database' ? 'DATABASE' : deg.id === 'background-worker' ? 'WORKER_QUEUE' : 'INCIDENT_DETECTION',
        incidentId: inc?.id ?? null,
        traceId,
        message: `${deg.id} elevated error probe (${deg.errorRatePercent}% err · ${deg.responseTimeMs}ms · HTTP ${deg.httpCode}).`,
        details: { tick: tickCount, httpCode: deg.httpCode, responseTimeMs: deg.responseTimeMs },
        source: `${deg.id}-probe`,
      });
    }
  }

  return inputs;
}

export function buildTriageLogInputs(triage: AITriageResult, actor: string): DemoLogInput[] {
  const traceId = makeTraceId('TRI');
  return [
    {
      service: triage.affectedService,
      severity: 'NOTICE',
      category: 'AI_TRIAGE',
      incidentId: triage.incidentId,
      traceId,
      message: `AI Triage completed for ${triage.incidentId}: classified ${triage.severity} (${triage.priority}), matched runbook ${triage.recommendedRunbookId || 'none'}.`,
      details: {
        triageId: triage.id,
        priority: triage.priority,
        confidenceScore: triage.confidenceScore,
        recommendedRunbookId: triage.recommendedRunbookId,
        actor,
      },
      source: 'NEXUS Triage Engine',
    },
  ];
}

export function buildInvestigationLogInputs(inv: InvestigationRecord, actor: string): DemoLogInput[] {
  const traceId = makeTraceId('INV');
  const firstAbn = inv.report.firstAbnormalEvent;
  return [
    {
      service: 'ai-investigator',
      severity: 'INFO',
      category: 'AI_INVESTIGATION',
      incidentId: inv.incidentId,
      traceId,
      message: `Analyzed ${inv.logsAnalyzedCount} log entries across ${inv.logBundlesCount} bundle(s) for ${inv.incidentId}.`,
      details: { investigationId: inv.id, actor, evidenceSufficiency: inv.report.evidenceSufficiency },
      source: 'NEXUS Investigation Engine',
    },
    {
      service: firstAbn?.service || 'ai-investigator',
      severity: inv.report.evidenceSufficiency === 'INSUFFICIENT' ? 'WARNING' : 'NOTICE',
      category: 'AI_INVESTIGATION',
      incidentId: inv.incidentId,
      traceId,
      message: `Root cause hypothesis ranked (${inv.report.confidenceEstimate}): ${inv.report.primaryRootCause}.`,
      details: {
        investigationId: inv.id,
        firstAbnormalEvent: firstAbn ? `${firstAbn.service}: ${firstAbn.message}` : null,
        hypothesesCount: inv.report.hypotheses.length,
      },
      source: 'NEXUS Investigation Engine',
    },
  ];
}

export function buildRecoveryPlanLogInputs(plan: RecoveryPlan, approval: ApprovalRecord, actor: string): DemoLogInput[] {
  const traceId = makeTraceId('PLN');
  return [
    {
      service: 'recovery-orchestrator',
      severity: 'INFO',
      category: 'APPROVAL_GATE',
      incidentId: plan.incidentId,
      traceId,
      message: `Generated simulated recovery plan ${plan.id} (${plan.actionName}); queued human approval ${approval.id}.`,
      details: { planId: plan.id, approvalId: approval.id, riskLevel: plan.riskLevel, actor },
      source: 'NEXUS Recovery Orchestrator',
    },
  ];
}

export function buildApprovalDecisionLogInputs(
  approval: ApprovalRecord,
  decision: 'APPROVED' | 'REJECTED' | 'MORE_EVIDENCE_REQUESTED',
  actor: string
): DemoLogInput[] {
  const traceId = makeTraceId('APR');
  if (decision === 'APPROVED') {
    return [
      {
        service: 'approval-center',
        severity: 'NOTICE',
        category: 'APPROVAL_GATE',
        incidentId: approval.incidentId,
        traceId,
        message: `Operator ${actor} approved recovery plan (${approval.id}: ${approval.requestedAction}).`,
        details: { approvalId: approval.id, decisionNote: approval.decisionNote },
        source: 'Approval Center',
      },
    ];
  }
  if (decision === 'REJECTED') {
    return [
      {
        service: 'approval-center',
        severity: 'WARNING',
        category: 'APPROVAL_GATE',
        incidentId: approval.incidentId,
        traceId,
        message: `Operator ${actor} REJECTED recovery request ${approval.id}; execution blocked without recovery changes.`,
        details: { approvalId: approval.id, decisionNote: approval.decisionNote, blocked: true },
        source: 'Approval Center',
      },
    ];
  }
  return [
    {
      service: 'approval-center',
      severity: 'NOTICE',
      category: 'APPROVAL_GATE',
      incidentId: approval.incidentId,
      traceId,
      message: `Operator ${actor} requested additional diagnostic evidence for ${approval.incidentId} (${approval.id}).`,
      details: { approvalId: approval.id, decisionNote: approval.decisionNote },
      source: 'Approval Center',
    },
  ];
}

export function buildExecutionLogInputs(params: {
  incident: Incident;
  plan: RecoveryPlan;
  execution: ExecutionRecord;
  restoredPeers: string[];
  actor: string;
}): DemoLogInput[] {
  const { incident, plan, execution, restoredPeers, actor } = params;
  const traceId = makeTraceId('EXE');
  const inputs: DemoLogInput[] = [
    {
      service: 'runbook-engine',
      severity: 'INFO',
      category: 'RECOVERY_EXECUTION',
      incidentId: incident.id,
      traceId,
      message: `Started simulated recovery execution ${execution.id} (${plan.actionName}) authorized by ${actor}.`,
      details: { executionId: execution.id, planId: plan.id, runbookId: plan.runbookId },
      source: 'Simulated Execution Engine',
    },
  ];

  for (const step of execution.stepResults || []) {
    inputs.push({
      service: incident.affectedService,
      severity: step.status === 'FAILED' ? 'ERROR' : 'DEBUG',
      category: 'RECOVERY_EXECUTION',
      incidentId: incident.id,
      traceId,
      message: `Step ${step.order} (${step.title}): ${step.resultSummary}`,
      details: { stepOrder: step.order, status: step.status },
      source: 'Simulated Execution Engine',
    });
  }

  if (execution.verification.passed) {
    inputs.push({
      service: incident.affectedService,
      severity: 'INFO',
      category: 'VERIFICATION',
      incidentId: incident.id,
      traceId,
      message: `Simulated ${incident.affectedService} operation restored cleanly (HTTP ${execution.verification.afterHttpCode}, ${execution.verification.afterResponseTimeMs}ms, ${execution.verification.afterErrorRate}% err).`,
      details: {
        beforeState: execution.verification.beforeState,
        afterState: execution.verification.afterState,
      },
      source: 'Independent Verification Engine',
    });
    for (const peer of restoredPeers.filter((p) => p !== incident.affectedService)) {
      inputs.push({
        service: peer,
        severity: 'INFO',
        category: 'VERIFICATION',
        incidentId: incident.id,
        traceId,
        message: `${peer} downstream workflow recovered after ${incident.affectedService} remediation.`,
        details: { correlatedService: peer, outcome: 'VERIFIED' },
        source: 'Independent Verification Engine',
      });
    }
    inputs.push({
      service: 'verification-engine',
      severity: 'NOTICE',
      category: 'VERIFICATION',
      incidentId: incident.id,
      traceId,
      message: `VERIFIED: ${incident.id} marked RESOLVED cleanly after passing independent post-checks.`,
      details: { executionId: execution.id, outcome: 'VERIFIED' },
      source: 'Independent Verification Engine',
    });
  } else {
    inputs.push({
      service: incident.affectedService,
      severity: 'ERROR',
      category: 'VERIFICATION',
      incidentId: incident.id,
      traceId,
      message: `VERIFICATION FAILED: ${incident.affectedService} remained degraded (${execution.verification.afterState}).`,
      details: {
        executionId: execution.id,
        beforeState: execution.verification.beforeState,
        afterState: execution.verification.afterState,
        outcome: 'FAILED',
      },
      source: 'Independent Verification Engine',
    });
    inputs.push({
      service: 'verification-engine',
      severity: 'CRITICAL',
      category: 'VERIFICATION',
      incidentId: incident.id,
      traceId,
      message: `Incident ${incident.id} remained FAILED after verification probe; human escalation recommended.`,
      details: { executionId: execution.id, outcome: 'FAILED' },
      source: 'Independent Verification Engine',
    });
  }

  return inputs;
}

export interface DemoLogFilterParams {
  severity?: string;
  service?: string;
  incidentId?: string;
  category?: string;
  search?: string;
  from?: string;
  to?: string;
  quickPreset?: 'ALL' | 'CRITICAL_ONLY' | 'ERRORS_AND_WARNINGS';
  limit?: number;
}

export function filterDemoEventLogs(
  logs: SimulationStreamEvent[],
  params?: DemoLogFilterParams
): SimulationStreamEvent[] {
  if (!params) return logs;
  const sev = params.severity?.trim().toUpperCase();
  const svc = params.service?.trim().toLowerCase();
  const inc = params.incidentId?.trim().toLowerCase();
  const cat = params.category?.trim().toUpperCase();
  const q = params.search?.trim().toLowerCase();
  const from = params.from?.trim();
  const to = params.to?.trim();
  const preset = params.quickPreset || 'ALL';

  const filtered = logs.filter((ev) => {
    if (preset === 'CRITICAL_ONLY' && ev.severity !== 'CRITICAL') return false;
    if (
      preset === 'ERRORS_AND_WARNINGS' &&
      ev.severity !== 'CRITICAL' &&
      ev.severity !== 'ERROR' &&
      ev.severity !== 'WARNING'
    ) {
      return false;
    }
    if (sev && sev !== 'ALL' && ev.severity !== sev) return false;
    if (svc && svc !== 'all' && ev.service.toLowerCase() !== svc) return false;
    if (inc && inc !== 'all' && !(ev.incidentId || '').toLowerCase().includes(inc)) return false;
    if (cat && cat !== 'ALL' && (ev.category || '').toUpperCase() !== cat) return false;
    if (from) {
      const evDayOrTs = from.length <= 10 ? ev.timestamp.slice(0, 10) : ev.timestamp;
      if (evDayOrTs < from) return false;
    }
    if (to) {
      const evDayOrTs = to.length <= 10 ? ev.timestamp.slice(0, 10) : ev.timestamp;
      if (evDayOrTs > to) return false;
    }
    if (q) {
      const hay = `${ev.id} ${ev.service} ${ev.severity} ${ev.category || ''} ${ev.incidentId || ''} ${ev.traceId || ''} ${ev.message} ${JSON.stringify(ev.details || {})} ${ev.source || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (typeof params.limit === 'number' && params.limit > 0) {
    return filtered.slice(0, params.limit);
  }
  return filtered;
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function exportDemoEventLogsCsv(logs: SimulationStreamEvent[]): string {
  const headers = [
    'id',
    'timestamp',
    'severity',
    'service',
    'category',
    'incidentId',
    'traceId',
    'source',
    'message',
    'details',
  ];
  const rows = logs.map((ev) =>
    [
      ev.id,
      ev.timestamp,
      ev.severity,
      ev.service,
      ev.category || '',
      ev.incidentId || '',
      ev.traceId || '',
      ev.source || '',
      ev.message,
      JSON.stringify(ev.details || {}),
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headers.join(','), ...rows].join('\n');
}
