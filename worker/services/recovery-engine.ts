import type {
  ApprovalRecord,
  ExecutionRecord,
  Incident,
  InvestigationRecord,
  RecoveryActionType,
  RecoveryPlan,
  RiskLevel,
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
      { order: 2, title: 'Drain Active Requests', detail: 'Safely drain in-flight simulated storefront connections.' },
      { order: 3, title: 'Execute Simulated Rolling Restart', detail: 'Recycle target simulated application workers in controlled sequence.' },
      { order: 4, title: 'Verify Health Endpoint', detail: 'Hand off to Independent Verification Engine for HTTP 200 check.' },
    ],
    rollbackRecommendation: 'Shift simulated traffic to standby revision if post-restart health probe fails.',
  },
  SIMULATED_WORKLOAD_THROTTLE: {
    actionName: 'Simulated Workload Throttling & Concurrency Cap',
    actionDescription:
      'Apply controlled simulated concurrency limits and batch throttling on the worker tier to relieve sustained >95% CPU pressure without terminating active jobs.',
    expectedResult: 'Simulated CPU utilization drops into healthy range (<70%) and billing latency normalizes.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: [
      'Confirm sustained high CPU (>95%) and nominal memory utilization (62%) in logs',
      'Capture batch queue depth snapshot before throttling',
    ],
    postChecks: [
      'Confirm simulated CPU utilization stabilizes below 70%',
      'Verify billing job processing latency returns to baseline',
    ],
    steps: [
      { order: 1, title: 'Snapshot CPU & Queue Metrics', detail: 'Record simulated 96% CPU utilization and delayed job backlog.' },
      { order: 2, title: 'Apply Simulated Concurrency Throttle', detail: 'Reduce simulated parallel batch workers from 16 to 6 threads.' },
      { order: 3, title: 'Re-Measure Worker Latency', detail: 'Confirm CPU pressure drops and billing jobs advance smoothly.' },
    ],
    rollbackRecommendation: 'Restore default worker thread count once backlog clears and process profiler is reviewed.',
  },
  SIMULATED_CACHE_CLEAR: {
    actionName: 'Simulated Cache Clearing & Memory Relief',
    actionDescription:
      'Safely flush stale in-memory application caches and transient worker buffers in the simulated runtime.',
    expectedResult: 'Simulated memory & CPU pressure normalize and cache hit ratio stabilizes.',
    riskLevel: 'LOW',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Verify origin datastore is healthy to handle temporary cache rebuild traffic'],
    postChecks: ['Confirm simulated CPU utilization drops below 70% and /healthz returns HTTP 200 OK'],
    steps: [
      { order: 1, title: 'Snapshot Cache & CPU Metrics', detail: 'Record simulated memory utilization and cache key saturation.' },
      { order: 2, title: 'Flush Transient Simulated Cache', detail: 'Evict stale cache entries in controlled simulated batches.' },
      { order: 3, title: 'Verify Worker Latency & Health', detail: 'Check simulated service response latency and HTTP 200 status.' },
    ],
    rollbackRecommendation: 'Warm critical cache keys from baseline snapshot if origin latency rises.',
  },
  SIMULATED_CONNECTION_RETRY: {
    actionName: 'Simulated Connection Pool Reset & Retry with Backoff',
    actionDescription:
      'Flush stale connection pool leases or initiate controlled simulated connection retries with exponential backoff to restore connectivity.',
    expectedResult: 'Simulated pool leases or upstream TLS handshake recover cleanly and service returns HTTP 200 OK.',
    riskLevel: 'MEDIUM',
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Confirm no maintenance lock or firewall change is blocking the target endpoint'],
    postChecks: ['Confirm simulated connection acquisition or TLS handshake succeeds cleanly'],
    steps: [
      { order: 1, title: 'Inspect Active Connection State', detail: 'Measure saturated pool leases or failed TLS handshake attempts.' },
      { order: 2, title: 'Drain Timed-Out Handles', detail: 'Close timed-out simulated socket handles safely.' },
      { order: 3, title: 'Execute Simulated Retry with Backoff', detail: 'Re-establish verified connections using exponential backoff.' },
      { order: 4, title: 'Verify Service Connectivity', detail: 'Pass control to Independent Verification Engine.' },
    ],
    rollbackRecommendation: 'Revert connection pool settings and escalate to network/database owner if retries fail.',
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

  if (incident.id === 'INC-1005' || /false[- ]positive/i.test(incident.title)) {
    orderedTypes = ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY', 'SIMULATED_HEALTH_CHECK'];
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

  // Merge any unique recommendations from Gemini/Demo report first while keeping scenario safety (never restart INC-1005)
  const reportTypes = recFromReport
    .map((r) => r.actionType)
    .filter((t) => !(incident.id === 'INC-1005' && t === 'SIMULATED_RESTART'));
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
}): Promise<RecoveryPlan> {
  const { incident, investigation, preferredActionType } = params;

  const ranked = getRankedRecoveryOptions(incident, investigation);
  const chosenType: RecoveryActionType = preferredActionType || ranked[0]?.actionType || 'SIMULATED_HEALTH_CHECK';

  const blueprint = ACTION_BLUEPRINTS[chosenType];
  const recommendedReason =
    ranked.find((r) => r.actionType === chosenType)?.suitabilityReason ||
    `Selected based on ${incident.category} incident profile (${incident.severity}) for ${incident.affectedService}.`;

  const id = `PLAN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();

  const planBase = {
    id,
    incidentId: incident.id,
    investigationId: investigation?.id ?? null,
    actionType: chosenType,
    actionName: blueprint.actionName,
    actionDescription: blueprint.actionDescription,
    expectedResult: blueprint.expectedResult,
    rationale: recommendedReason,
    riskLevel: blueprint.riskLevel,
    requiredPermissions: blueprint.requiredPermissions,
    preChecks: blueprint.preChecks,
    postChecks: blueprint.postChecks,
    steps: blueprint.steps,
    rollbackRecommendation: blueprint.rollbackRecommendation,
    approvalRequired: true,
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

  // Determine scenario-accurate Before State
  let beforeHttpCode = 500;
  let beforeState = `Simulated probe on ${incident.affectedService} returned HTTP 500 (${incident.severity} anomaly).`;
  let healthyAfterState = `Simulated health check on ${incident.affectedService} returned HTTP 200 OK (HEALTHY).`;

  if (incident.id === 'INC-1001' || incident.affectedService === 'checkout-web') {
    beforeHttpCode = 503;
    beforeState = `checkout-web: HTTP 503 · UNHEALTHY · Request timeouts observed`;
    healthyAfterState = `checkout-web: HTTP 200 · HEALTHY · Readiness checks passing (21ms)`;
  } else if (incident.id === 'INC-1002' || incident.affectedService === 'billing-worker-02') {
    beforeHttpCode = 200;
    beforeState = `billing-worker-02: CPU 96% · DEGRADED · Billing job latency elevated`;
    healthyAfterState = `billing-worker-02: CPU 42% · HEALTHY · Billing processing latency nominal`;
  } else if (incident.id === 'INC-1003' || incident.affectedService === 'orders-db') {
    beforeHttpCode = 503;
    beforeState = `orders-db: Connection pool EXHAUSTED (100/100 leases) · DEGRADED`;
    healthyAfterState = `orders-db: Connection pool 24/100 leases · HEALTHY · Queries passing`;
  } else if (incident.id === 'INC-1004' || incident.affectedService === 'payment-gateway-egress') {
    beforeHttpCode = 504;
    beforeState = `payment-gateway-egress: TLS handshake timeout to settlement-gw.internal · DEGRADED`;
    healthyAfterState = `payment-gateway-egress: TLS 1.3 handshake OK · HEALTHY · Payment routing nominal`;
  } else if (incident.id === 'INC-1005' || incident.affectedService === 'canary-monitor') {
    beforeHttpCode = 200;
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
      message: `[SIMULATED] Demo recovery environment initialized for ${incident.affectedService} (${beforeState}).`,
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
      message: `[SIMULATED] Simulated action executed; handing off to Independent Verification Engine.`,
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

  const execution: ExecutionRecord = {
    id: `EXE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    incidentId: incident.id,
    recoveryPlanId: plan.id,
    approvalId: approval.id,
    actionType: plan.actionType,
    simulated: true,
    status: outcome,
    startedAt,
    completedAt,
    executionLogs: logs,
    verification,
  };

  return {
    execution,
    nextIncidentStatus: verificationOutcome === 'VERIFIED' ? 'RESOLVED' : 'FAILED',
  };
}
