import type {
  ApprovalRecord,
  ExecutionRecord,
  ExecutionStepState,
  Incident,
  InvestigationRecord,
  RecoveryActionType,
  RecoveryPlan,
  RiskLevel,
  RunbookRecord,
  VerificationOutcome,
  VerificationResult,
} from '../../src/types/nexus';
import { computePlanHash } from './seed';

interface ActionBlueprint {
  actionName: string;
  actionDescription: string;
  expectedResult: string;
  riskLevel: RiskLevel;
  requiredPermissions: string;
  preChecks: string[];
  postChecks: string[];
  steps: { order: number; title: string; detail: string }[];
  rollbackRecommendation: string;
}

const ACTION_BLUEPRINTS: Record<RecoveryActionType, ActionBlueprint> = {
  SIMULATED_RESTART: {
    actionName: 'Simulated Application Service Restart',
    actionDescription:
      'Perform a controlled simulated rolling restart of the affected application instances to clear unresponsive handlers and restore /healthz readiness.',
    expectedResult: 'Simulated health probe transitions from HTTP 503 UNHEALTHY to HTTP 200 HEALTHY.',
    riskLevel: 'MEDIUM',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: [
      'Confirm diagnostic logs confirm service unavailability or readiness failure',
      'Verify standby capacity is available in simulated cluster',
    ],
    postChecks: [
      'Verify simulated /healthz endpoint returns HTTP 200 OK',
      'Confirm zero 503 responses over 3 consecutive simulated health checks',
    ],
    steps: [
      { order: 1, title: 'Capture Pre-Recovery Baseline', detail: 'Record current simulated HTTP 503 health status and active error signatures.' },
      { order: 2, title: 'Drain Active Requests', detail: 'Safely drain in-flight simulated portal connections.' },
      { order: 3, title: 'Execute Simulated Rolling Restart', detail: 'Recycle target simulated application workers in controlled sequence.' },
      { order: 4, title: 'Verify Health Endpoint', detail: 'Hand off to Independent Verification Engine for HTTP 200 check.' },
    ],
    rollbackRecommendation: 'Shift simulated traffic to standby revision if post-restart health probe fails.',
  },
  SIMULATED_WORKLOAD_THROTTLE: {
    actionName: 'Simulated Workload Throttling & Concurrency Cap',
    actionDescription:
      'Apply controlled simulated concurrency limits and batch throttling on the worker tier to relieve sustained >95% CPU pressure without terminating active jobs.',
    expectedResult: 'Simulated CPU utilization drops into healthy range (<70%) and processing latency normalizes.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: [
      'Confirm sustained high CPU (>95%) and nominal memory utilization in logs',
      'Capture job queue depth snapshot before throttling',
    ],
    postChecks: [
      'Confirm simulated CPU utilization stabilizes below 70%',
      'Verify job processing latency returns to baseline',
    ],
    steps: [
      { order: 1, title: 'Snapshot CPU & Queue Metrics', detail: 'Record simulated 96% CPU utilization and delayed job backlog.' },
      { order: 2, title: 'Apply Simulated Concurrency Throttle', detail: 'Reduce simulated parallel batch workers from 16 to 6 threads.' },
      { order: 3, title: 'Re-Measure Worker Latency', detail: 'Confirm CPU pressure drops and queued jobs advance smoothly.' },
    ],
    rollbackRecommendation: 'Restore default worker thread count once backlog clears and process profiler is reviewed.',
  },
  SIMULATED_CACHE_CLEAR: {
    actionName: 'Simulated Cache Clearing & Memory Relief',
    actionDescription:
      'Safely flush stale in-memory application caches and transient edge buffers in the simulated runtime.',
    expectedResult: 'Simulated cache consistency & response latency normalize cleanly.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Verify origin datastore is healthy to handle temporary cache rebuild traffic'],
    postChecks: ['Confirm simulated response latency stabilizes and /healthz returns HTTP 200 OK'],
    steps: [
      { order: 1, title: 'Snapshot Cache Metrics', detail: 'Record simulated cache hit ratio and memory utilization.' },
      { order: 2, title: 'Flush Transient Simulated Cache', detail: 'Evict stale cache entries in controlled simulated batches.' },
      { order: 3, title: 'Verify Latency & Health', detail: 'Check simulated service response latency and HTTP 200 status.' },
    ],
    rollbackRecommendation: 'Warm critical cache keys from baseline snapshot if origin latency rises.',
  },
  SIMULATED_CONNECTION_RETRY: {
    actionName: 'Simulated Connection Pool Reset & Write Queue Recovery',
    actionDescription:
      'Flush stale connection pool leases or write-queue locks and initiate controlled simulated connection retries with exponential backoff.',
    expectedResult: 'Simulated database writes or upstream handshakes recover cleanly and service returns HTTP 200 OK.',
    riskLevel: 'MEDIUM',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Confirm no maintenance lock or firewall change is blocking the target endpoint'],
    postChecks: ['Confirm simulated read/write or connection acquisition succeeds with HTTP 200'],
    steps: [
      { order: 1, title: 'Inspect Active Connection & Queue State', detail: 'Measure saturated pool leases or write lock queue backlog.' },
      { order: 2, title: 'Drain Timed-Out Handles', detail: 'Close timed-out simulated client handles safely.' },
      { order: 3, title: 'Execute Simulated Retry with Backoff', detail: 'Re-establish verified connections using exponential backoff.' },
      { order: 4, title: 'Verify Service Connectivity', detail: 'Pass control to Independent Verification Engine.' },
    ],
    rollbackRecommendation: 'Revert connection pool settings and escalate to database/network owner if retries fail.',
  },
  SIMULATED_KITCHEN_RESYNC: {
    actionName: 'Simulated Kitchen Order Queue Resynchronization',
    actionDescription:
      'Reconcile committed student orders in simulated firebase-database against the kitchen-portal stream consumer and replay unacknowledged tickets safely.',
    expectedResult: 'All committed student orders appear in kitchen-portal with zero queue cursor lag.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Confirm orders are durably persisted in simulated firebase-database', 'Snapshot stalled kitchen cursor offset (#4092)'],
    postChecks: ['Confirm order count parity between firebase-database and kitchen-portal', 'Verify kitchen stream heartbeat HEALTHY'],
    steps: [
      { order: 1, title: 'Snapshot Committed Orders', detail: 'Fetch uncommitted kitchen queue delta from simulated firebase-database.' },
      { order: 2, title: 'Reset Consumer Stream Cursor', detail: 'Rebind simulated kitchen-portal stream listener cleanly.' },
      { order: 3, title: 'Replay Missing Kitchen Tickets', detail: 'Synchronize 14 queued student orders into kitchen display without duplicates.' },
    ],
    rollbackRecommendation: 'Pause stream replay cursor if duplicate ticket IDs are observed.',
  },
  SIMULATED_MENU_SYNC_REFRESH: {
    actionName: 'Simulated Menu Synchronization & Cache Refresh',
    actionDescription:
      'Re-emit admin-portal availability events and purge stale menu revision cache on student-portal so sold-out items sync immediately.',
    expectedResult: 'student-portal menu version matches admin-portal & firebase-database with zero sold-out checkout errors.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Verify authoritative catalog revision in simulated firebase-database'],
    postChecks: ['Confirm student-portal menu hash matches authoritative admin catalog', 'Verify zero HTTP 409 rejections'],
    steps: [
      { order: 1, title: 'Verify Authoritative Menu Snapshot', detail: 'Read current catalog availability flags from simulated firebase-database.' },
      { order: 2, title: 'Invalidate Stale Student Portal Cache', detail: 'Evict stale v414 menu cache inside simulated student-portal edge.' },
      { order: 3, title: 'Confirm Availability Parity', detail: 'Verify sold-out items display accurately across portals.' },
    ],
    rollbackRecommendation: 'Rehydrate prior valid menu snapshot if schema validation fails.',
  },
  SIMULATED_NOTIFICATION_RETRY: {
    actionName: 'Simulated Notification Retry & Dead-Letter Replay',
    actionDescription:
      'Refresh simulated push gateway session and replay dead-lettered student order confirmation and ready notifications.',
    expectedResult: 'Dead-letter notification backlog drains to zero and delivery rate returns above 99%.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Confirm core order & kitchen status records remain intact in firebase-database'],
    postChecks: ['Confirm DLQ depth = 0', 'Verify synthetic notification probe delivers with HTTP 200'],
    steps: [
      { order: 1, title: 'Inspect Dead-Letter Queue', detail: 'Snapshot 31 undelivered student notification events.' },
      { order: 2, title: 'Refresh Gateway Token & Rate Window', detail: 'Reset simulated push dispatch client cleanly.' },
      { order: 3, title: 'Replay Queued Notifications', detail: 'Deliver buffered confirmation and order-ready alerts cleanly.' },
    ],
    rollbackRecommendation: 'Pause replay worker and switch to in-app banner fallback if provider throttle recurs.',
  },
  SIMULATED_LATENCY_MITIGATION: {
    actionName: 'Simulated API Latency Mitigation & Cache Warmup',
    actionDescription:
      'Pre-warm student-portal menu catalog cache and enable async payload compression/throttling on order-api GET /menu.',
    expectedResult: 'Simulated menu load p95 latency drops from ~3890ms into healthy <250ms range.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Verify firebase-database read health is nominal before cache warmup'],
    postChecks: ['Confirm student-portal p95 response time drops below 250ms with HTTP 200 OK'],
    steps: [
      { order: 1, title: 'Capture Baseline p95 Latency', detail: 'Record 3890ms student-portal menu hydration latency.' },
      { order: 2, title: 'Warm Edge Menu Cache', detail: 'Populate pre-serialized campus cafeteria menu into simulated edge cache.' },
      { order: 3, title: 'Verify End-to-End Load Speed', detail: 'Confirm GET /menu latency drops under 250ms.' },
    ],
    rollbackRecommendation: 'Bypass edge cache and revert rate settings if stale data appears.',
  },
  SIMULATED_HEALTH_CHECK: {
    actionName: 'Simulated Service Health Check',
    actionDescription:
      'Run a non-destructive simulated diagnostic health probe across application, API, and dependency endpoints.',
    expectedResult: 'Baseline simulated HTTP health status and latency telemetry recorded.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
    preChecks: ['Confirm target service identifier and environment metadata'],
    postChecks: ['Record simulated HTTP status code and response latency'],
    steps: [
      { order: 1, title: 'Probe Readiness Endpoint', detail: 'Query simulated /healthz endpoint on target service.' },
      { order: 2, title: 'Evaluate Probe Outcome', detail: 'Compare probe result against expected HTTP 200 baseline.' },
    ],
    rollbackRecommendation: 'Read-only simulated probe; no rollback required.',
  },
  SIMULATED_AVAILABILITY_VERIFY: {
    actionName: 'Simulated Multi-Probe Availability Verification',
    actionDescription:
      'Execute multi-probe simulated availability checks to confirm whether an alert is a transient false positive.',
    expectedResult: 'Simulated probes verify HTTP 200 OK without altering service state.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
    preChecks: ['Confirm origin ingress telemetry is present'],
    postChecks: ['All simulated availability probes return HTTP 200 OK'],
    steps: [
      { order: 1, title: 'Verify Origin Health', detail: 'Run simulated /healthz check on origin service.' },
      { order: 2, title: 'Cross-Check Canary Probes', detail: 'Confirm zero active error spike across probes.' },
    ],
    rollbackRecommendation: 'No runtime state modified; escalate incident if any probe returns non-200.',
  },
  SIMULATED_MONITOR_ONLY: {
    actionName: 'Simulated Observation & Safe Closure (No Restart)',
    actionDescription:
      'Continue passive monitoring of canary probes and close the false-positive incident cleanly without performing an unnecessary service restart.',
    expectedResult: 'Service remains HEALTHY (HTTP 200 OK) with zero service disruption.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
    preChecks: ['Confirm subsequent health checks returned HTTP 200 OK with zero application errors'],
    postChecks: ['Verify service remains HEALTHY without restart'],
    steps: [
      { order: 1, title: 'Confirm Subsequent HTTP 200 Checks', detail: 'Validate retry and application health checks succeeded.' },
      { order: 2, title: 'Preserve Running Workload', detail: 'Explicitly skip disruptive restart and mark incident for safe verification.' },
    ],
    rollbackRecommendation: 'No stateful action taken; reopen incident if future canary checks fail.',
  },
};

export interface RankedRecoveryOption {
  rank: number;
  actionType: RecoveryActionType;
  actionName: string;
  description: string;
  expectedOutcome: string;
  riskLevel: RiskLevel;
  suitabilityReason: string;
  preconditions: string[];
  verificationCriteria: string[];
  rollbackRecommendation: string;
}

export function getRankedRecoveryOptions(
  incident: Incident,
  investigation: InvestigationRecord | null
): RankedRecoveryOption[] {
  const recFromReport = investigation?.report?.recommendedRecoveryActions || [];
  let orderedTypes: RecoveryActionType[] = [];

  const isFalsePositive =
    incident.id === 'INC-1005' || incident.id === 'INC-QB006' || /false[- ]positive/i.test(incident.title);

  if (isFalsePositive) {
    orderedTypes = ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-QB001' || incident.affectedService === 'firebase-database') {
    orderedTypes = ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK', 'SIMULATED_WORKLOAD_THROTTLE'];
  } else if (incident.id === 'INC-QB002' || incident.affectedService === 'kitchen-portal') {
    orderedTypes = ['SIMULATED_KITCHEN_RESYNC', 'SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-QB003' || incident.affectedService === 'student-portal') {
    orderedTypes = ['SIMULATED_LATENCY_MITIGATION', 'SIMULATED_CACHE_CLEAR', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-QB004' || incident.affectedService === 'admin-portal') {
    orderedTypes = ['SIMULATED_MENU_SYNC_REFRESH', 'SIMULATED_CACHE_CLEAR', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-QB005' || incident.affectedService === 'notification-service') {
    orderedTypes = ['SIMULATED_NOTIFICATION_RETRY', 'SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-1002' || incident.category === 'SERVER') {
    orderedTypes = ['SIMULATED_WORKLOAD_THROTTLE', 'SIMULATED_HEALTH_CHECK', 'SIMULATED_RESTART'];
  } else if (incident.id === 'INC-1003' || incident.category === 'DATABASE') {
    orderedTypes = ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK', 'SIMULATED_WORKLOAD_THROTTLE'];
  } else if (incident.id === 'INC-1004' || incident.category === 'NETWORK') {
    orderedTypes = ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'];
  } else if (incident.id === 'INC-1001' || incident.category === 'APPLICATION') {
    orderedTypes = ['SIMULATED_RESTART', 'SIMULATED_HEALTH_CHECK', 'SIMULATED_CACHE_CLEAR'];
  } else {
    orderedTypes = ['SIMULATED_HEALTH_CHECK', 'SIMULATED_CONNECTION_RETRY', 'SIMULATED_RESTART'];
  }

  const reportTypes = recFromReport
    .map((r) => r.actionType)
    .filter((t) => !(isFalsePositive && t === 'SIMULATED_RESTART'));
  const combined = Array.from(new Set([...reportTypes, ...orderedTypes])).filter(
    (t) => Boolean(ACTION_BLUEPRINTS[t])
  );

  return combined.slice(0, 3).map((actionType, idx) => {
    const bp = ACTION_BLUEPRINTS[actionType];
    const fromReport = recFromReport.find((r) => r.actionType === actionType);
    return {
      rank: idx + 1,
      actionType,
      actionName: bp.actionName,
      description: bp.actionDescription,
      expectedOutcome: bp.expectedResult,
      riskLevel: bp.riskLevel,
      suitabilityReason:
        fromReport?.reason ||
        `Ranked #${idx + 1} for ${incident.affectedService} (${incident.category} / ${incident.severity}).`,
      preconditions: bp.preChecks,
      verificationCriteria: bp.postChecks,
      rollbackRecommendation: bp.rollbackRecommendation,
    };
  });
}

export async function generateRecoveryPlan(params: {
  incident: Incident;
  investigation: InvestigationRecord | null;
  preferredActionType?: RecoveryActionType;
  runbook?: RunbookRecord | null;
}): Promise<RecoveryPlan> {
  const { incident, investigation, preferredActionType, runbook } = params;

  const ranked = getRankedRecoveryOptions(incident, investigation);
  const chosenType: RecoveryActionType =
    runbook?.actionType || preferredActionType || ranked[0]?.actionType || 'SIMULATED_HEALTH_CHECK';

  const blueprint = ACTION_BLUEPRINTS[chosenType];
  const recommendedReason = runbook
    ? `Selected Runbook ${runbook.id} (${runbook.name}) from Runbook Library for ${incident.affectedService}.`
    : ranked.find((r) => r.actionType === chosenType)?.suitabilityReason ||
      `Selected based on ${incident.category} incident profile (${incident.severity}) for ${incident.affectedService}.`;

  const id = `PLAN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();

  const planBase = {
    id,
    incidentId: incident.id,
    investigationId: investigation?.id ?? null,
    actionType: chosenType,
    actionName: (runbook ? `${runbook.id}: ${runbook.name}` : blueprint.actionName).slice(0, 240),
    actionDescription: runbook?.description || blueprint.actionDescription,
    expectedResult: runbook?.expectedResults || blueprint.expectedResult,
    rationale: recommendedReason,
    riskLevel: runbook?.riskLevel || blueprint.riskLevel,
    requiredPermissions: blueprint.requiredPermissions,
    preChecks: runbook?.preconditions?.length ? runbook.preconditions : blueprint.preChecks,
    postChecks: runbook?.verificationCriteria?.length ? runbook.verificationCriteria : blueprint.postChecks,
    steps: runbook?.recoveryActions?.length ? runbook.recoveryActions : blueprint.steps,
    rollbackRecommendation: runbook?.rollbackInstructions || blueprint.rollbackRecommendation,
    approvalRequired: true,
    runbookId: runbook?.id ?? null,
    runbookName: runbook?.name ?? null,
    status: 'PENDING_APPROVAL' as const,
    createdAt: now,
    updatedAt: now,
  };

  const planHash = await computePlanHash(planBase);
  return {
    ...planBase,
    planHash,
  };
}

export async function validateExecutionAuthorization(params: {
  incidentId: string;
  plan: RecoveryPlan | null;
  approval: ApprovalRecord | null;
  existingExecutionsForPlan: ExecutionRecord[];
}): Promise<{ authorized: true } | { authorized: false; statusCode: number; reason: string }> {
  const { incidentId, plan, approval, existingExecutionsForPlan } = params;

  if (!plan) {
    return { authorized: false, statusCode: 404, reason: 'Recovery plan not found.' };
  }
  if (plan.incidentId !== incidentId) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Recovery plan does not belong to the specified incident.',
    };
  }
  if (!approval) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: no human approval record found for this recovery plan.',
    };
  }
  if (approval.recoveryPlanId !== plan.id || approval.incidentId !== incidentId) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: approval record belongs to a different recovery plan or incident.',
    };
  }
  if (approval.status === 'PENDING') {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: approval request is still PENDING human authorization.',
    };
  }
  if (approval.status === 'MORE_EVIDENCE_REQUESTED') {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: operator requested MORE EVIDENCE before authorizing this recovery plan.',
    };
  }
  if (approval.status === 'REJECTED') {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: approval request was REJECTED.',
    };
  }
  if (approval.status === 'EXPIRED' || new Date(approval.expiresAt).getTime() <= Date.now()) {
    return {
      authorized: false,
      statusCode: 403,
      reason: 'Execution blocked: approval authorization has EXPIRED.',
    };
  }
  const currentHash = await computePlanHash(plan);
  if (approval.planHashAtRequest !== currentHash || plan.planHash !== currentHash) {
    return {
      authorized: false,
      statusCode: 409,
      reason: 'Execution blocked: recovery plan integrity hash changed after approval was granted.',
    };
  }
  if (existingExecutionsForPlan.some((e) => e.approvalId === approval.id || e.recoveryPlanId === plan.id)) {
    return {
      authorized: false,
      statusCode: 409,
      reason: 'Execution blocked: duplicate execution prevented — this approved recovery plan has already been executed.',
    };
  }

  return { authorized: true };
}

export function executeSimulatedRecoveryAndVerify(params: {
  incident: Incident;
  plan: RecoveryPlan;
  approval: ApprovalRecord;
  hasDiagnosticLogs: boolean;
  simulateVerificationFailure?: boolean;
}): {
  execution: ExecutionRecord;
  nextIncidentStatus: Incident['status'];
} {
  const { incident, plan, approval, hasDiagnosticLogs, simulateVerificationFailure } = params;
  const startedAt = new Date().toISOString();
  const stepTime = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

  let beforeHttpCode = incident.syntheticTelemetry?.httpCode ?? 500;
  let beforeResponseTimeMs = incident.syntheticTelemetry?.responseTimeMs ?? 1200;
  let beforeErrorRate = incident.syntheticTelemetry?.errorRatePercent ?? 25.0;
  let afterResponseTimeMs = 38;
  let afterErrorRate = 0.1;

  let beforeState = `Simulated probe on ${incident.affectedService} returned HTTP ${beforeHttpCode} (${incident.severity} anomaly).`;
  let healthyAfterState = `Simulated health check on ${incident.affectedService} returned HTTP 200 OK (HEALTHY).`;

  if (incident.id === 'INC-QB001' || incident.affectedService === 'firebase-database') {
    beforeHttpCode = 503;
    beforeResponseTimeMs = 3420;
    beforeErrorRate = 42.5;
    afterResponseTimeMs = 24;
    afterErrorRate = 0.1;
    beforeState = `firebase-database: HTTP 503 · UNHEALTHY · 48 pending order writes stalled`;
    healthyAfterState = `firebase-database: HTTP 200 · HEALTHY · Student order write probe committed (24ms)`;
  } else if (incident.id === 'INC-QB002' || incident.affectedService === 'kitchen-portal') {
    beforeHttpCode = 200;
    beforeResponseTimeMs = 1850;
    beforeErrorRate = 18.4;
    afterResponseTimeMs = 46;
    afterErrorRate = 0.1;
    beforeState = `kitchen-portal: Stream stalled at cursor #4092 · 14 orders missing from kitchen display`;
    healthyAfterState = `kitchen-portal: Stream synchronized · 0 pending lag · Incoming student orders live (46ms)`;
  } else if (incident.id === 'INC-QB003' || incident.affectedService === 'student-portal') {
    beforeHttpCode = 200;
    beforeResponseTimeMs = 3890;
    beforeErrorRate = 4.2;
    afterResponseTimeMs = 42;
    afterErrorRate = 0.1;
    beforeState = `student-portal: Menu fetch p95 latency 3890ms · DEGRADED · Cold edge cache`;
    healthyAfterState = `student-portal: HTTP 200 · HEALTHY · Menu load p95 latency 42ms`;
  } else if (incident.id === 'INC-QB004' || incident.affectedService === 'admin-portal') {
    beforeHttpCode = 409;
    beforeResponseTimeMs = 640;
    beforeErrorRate = 14.8;
    afterResponseTimeMs = 39;
    afterErrorRate = 0.0;
    beforeState = `admin-portal <-> student-portal: Menu revision skew v414 vs v418 · Sold-out errors`;
    healthyAfterState = `admin-portal <-> student-portal: Menu catalog synchronized at v418 · 0 mismatch`;
  } else if (incident.id === 'INC-QB005' || incident.affectedService === 'notification-service') {
    beforeHttpCode = 502;
    beforeResponseTimeMs = 2150;
    beforeErrorRate = 46.0;
    afterResponseTimeMs = 52;
    afterErrorRate = 0.2;
    beforeState = `notification-service: HTTP 502 · 31 alerts stuck in DLQ · 46% failure rate`;
    healthyAfterState = `notification-service: HTTP 200 · HEALTHY · DLQ drained & ready alerts delivering (0.2% error)`;
  } else if (incident.id === 'INC-QB006') {
    beforeHttpCode = 200;
    beforeResponseTimeMs = 24;
    beforeErrorRate = 0.1;
    afterResponseTimeMs = 24;
    afterErrorRate = 0.1;
    beforeState = `order-api: Single transient canary timeout followed by HTTP 200 OK checks`;
    healthyAfterState = `order-api: HTTP 200 · HEALTHY · Confirmed stable without unnecessary restart`;
  } else if (incident.id === 'INC-1001' || incident.affectedService === 'checkout-web') {
    beforeHttpCode = 503;
    beforeResponseTimeMs = 3040;
    beforeErrorRate = 38.0;
    beforeState = `checkout-web: HTTP 503 · UNHEALTHY · Request timeouts observed`;
    healthyAfterState = `checkout-web: HTTP 200 · HEALTHY · Readiness checks passing (21ms)`;
  } else if (incident.id === 'INC-1002' || incident.affectedService === 'billing-worker-02') {
    beforeHttpCode = 200;
    beforeResponseTimeMs = 890;
    beforeErrorRate = 6.5;
    beforeState = `billing-worker-02: CPU 96% · DEGRADED · Billing job latency elevated`;
    healthyAfterState = `billing-worker-02: CPU 42% · HEALTHY · Billing processing latency nominal`;
  } else if (incident.id === 'INC-1003' || incident.affectedService === 'orders-db') {
    beforeHttpCode = 503;
    beforeResponseTimeMs = 4800;
    beforeErrorRate = 41.0;
    beforeState = `orders-db: Connection pool EXHAUSTED (100/100 leases) · DEGRADED`;
    healthyAfterState = `orders-db: Connection pool 24/100 leases · HEALTHY · Queries passing`;
  } else if (incident.id === 'INC-1004' || incident.affectedService === 'payment-gateway-egress') {
    beforeHttpCode = 504;
    beforeResponseTimeMs = 5000;
    beforeErrorRate = 29.0;
    beforeState = `payment-gateway-egress: TLS handshake timeout to settlement-gw.internal · DEGRADED`;
    healthyAfterState = `payment-gateway-egress: TLS 1.3 handshake OK · HEALTHY · Payment routing nominal`;
  } else if (incident.id === 'INC-1005' || incident.affectedService === 'canary-monitor') {
    beforeHttpCode = 200;
    beforeResponseTimeMs = 18;
    beforeErrorRate = 0.1;
    beforeState = `canary-monitor: Single transient timeout followed by HTTP 200 OK checks`;
    healthyAfterState = `canary-monitor: HTTP 200 · HEALTHY · Confirmed stable without unnecessary restart`;
  }

  const isPassiveCheckOnActiveOutage =
    plan.actionType === 'SIMULATED_HEALTH_CHECK' && incident.severity === 'CRITICAL';

  let verificationOutcome: VerificationOutcome = 'VERIFIED';
  if (simulateVerificationFailure || isPassiveCheckOnActiveOutage) {
    verificationOutcome = 'FAILED';
  } else if (!hasDiagnosticLogs) {
    verificationOutcome = 'INCONCLUSIVE';
  }

  const verificationPassed = verificationOutcome === 'VERIFIED';
  const afterHttpCode = verificationPassed ? 200 : beforeHttpCode;
  const finalAfterResponseTimeMs = verificationPassed ? afterResponseTimeMs : beforeResponseTimeMs;
  const finalAfterErrorRate = verificationPassed ? afterErrorRate : beforeErrorRate;

  const afterState =
    verificationOutcome === 'VERIFIED'
      ? healthyAfterState
      : verificationOutcome === 'INCONCLUSIVE'
        ? `INCONCLUSIVE: Zero diagnostic logs attached to confirm pre/post root-cause transition on ${incident.affectedService}.`
        : simulateVerificationFailure
          ? `${incident.affectedService}: Continued returning HTTP ${beforeHttpCode} UNHEALTHY (simulated verification failure).`
          : `${incident.affectedService}: Passive health check confirmed service remains degraded (HTTP ${beforeHttpCode}); active remediation required.`;

  const logs: ExecutionRecord['executionLogs'] = [
    {
      timestamp: startedAt,
      stage: 'PLAN_ACCEPTED',
      message: `[SIMULATED] Recovery plan ${plan.id} accepted (${plan.actionName}).`,
      level: 'INFO',
    },
    {
      timestamp: stepTime(100),
      stage: 'APPROVAL_VALIDATED',
      message: `[SIMULATED] Human approval ${approval.id} validated (decided by ${approval.decidedBy || 'Demo Operator'}) · plan hash ${plan.planHash.slice(0, 12)}.`,
      level: 'INFO',
    },
    {
      timestamp: stepTime(200),
      stage: 'ENV_INITIALIZED',
      message: `[SIMULATED] Simulation sandbox initialized for ${incident.affectedService} (${beforeState}).`,
      level: 'INFO',
    },
    ...plan.steps.map((s, idx) => ({
      timestamp: stepTime(320 + idx * 140),
      stage: `STEP_${s.order}`,
      message: `[SIMULATED] ${s.title}: ${s.detail}`,
      level: 'INFO' as const,
    })),
    {
      timestamp: stepTime(900),
      stage: 'AWAITING_VERIFICATION',
      message: `[SIMULATED] Simulated action executed strictly inside synthetic environment (real QBite unaffected); invoking Independent Verification Engine.`,
      level: 'INFO',
    },
    {
      timestamp: stepTime(1050),
      stage: `VERIFICATION_${verificationOutcome}`,
      message: `[SIMULATED] ${afterState}`,
      level: verificationPassed ? ('SUCCESS' as const) : ('ERROR' as const),
    },
  ];

  const completedAt = stepTime(1100);
  const outcome: ExecutionRecord['status'] =
    verificationOutcome === 'VERIFIED'
      ? 'SUCCESS'
      : verificationOutcome === 'INCONCLUSIVE' || isPassiveCheckOnActiveOutage
        ? 'PARTIAL_SUCCESS'
        : 'FAILED';

  const verification: VerificationResult = {
    beforeState,
    recoveryAction: `${plan.actionName} (SIMULATED)`,
    afterState,
    beforeHttpCode,
    afterHttpCode,
    beforeResponseTimeMs,
    afterResponseTimeMs: finalAfterResponseTimeMs,
    beforeErrorRate,
    afterErrorRate: finalAfterErrorRate,
    passed: verificationPassed,
    outcome: verificationOutcome,
    summary:
      verificationOutcome === 'VERIFIED'
        ? `SIMULATED RECOVERY VERIFIED: ${incident.affectedService} confirmed healthy (${afterState}).`
        : verificationOutcome === 'INCONCLUSIVE'
          ? `VERIFICATION INCONCLUSIVE: Insufficient pre-recovery log evidence to confirm root resolution on ${incident.affectedService}.`
          : `VERIFICATION FAILED: ${incident.affectedService} did not reach healthy state; further investigation required.`,
    verifiedAt: completedAt,
  };

  const stepResults: ExecutionStepState[] = plan.steps.map((s, idx) => {
    const isLast = idx === plan.steps.length - 1;
    const stepFailed = !verificationPassed && isLast;
    const stepStarted = stepTime(300 + idx * 140);
    const stepDone = stepTime(410 + idx * 140);
    return {
      order: s.order,
      title: s.title,
      detail: s.detail,
      status: stepFailed ? 'FAILED' : 'COMPLETED',
      resultSummary: stepFailed
        ? `Verification step failed: ${afterState}`
        : `Simulated step ${s.order} completed cleanly against ${incident.affectedService}.`,
      startedAt: stepStarted,
      completedAt: stepDone,
    };
  });

  const execution: ExecutionRecord = {
    id: `EXE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    incidentId: incident.id,
    recoveryPlanId: plan.id,
    approvalId: approval.id,
    actionType: plan.actionType,
    runbookId: plan.runbookId ?? null,
    simulated: true,
    status: outcome,
    startedAt,
    completedAt,
    stepResults,
    executionLogs: logs,
    verification,
  };

  return {
    execution,
    nextIncidentStatus: verificationOutcome === 'VERIFIED' ? 'RESOLVED' : 'FAILED',
  };
}
