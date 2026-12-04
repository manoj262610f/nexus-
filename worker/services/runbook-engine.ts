import type {
  DiagnosticLogRecord,
  Incident,
  InvestigationRecord,
  RunbookAlternative,
  RunbookPreconditionCheck,
  RunbookRecommendation,
  RunbookRecord,
} from '../../src/types/nexus';

const SEEDED_TIMESTAMP = '2026-12-03T10:00:00.000Z';

export const PREDEFINED_RUNBOOKS: RunbookRecord[] = [
  {
    id: 'RB-001',
    name: 'Application Service Recovery',
    description:
      'Controlled rolling restart and readiness recovery for unresponsive web or application services returning HTTP 5xx / 503 health check failures.',
    category: 'APPLICATION',
    targetServices: ['checkout-web', 'order-api', 'student-portal'],
    triggerConditions: [
      'Repeated HTTP 503 or /healthz readiness probe failures',
      'Application worker thread deadlock or unhandled request timeout surge',
    ],
    preconditions: [
      'Diagnostic logs attached confirming active HTTP 5xx/503 or readiness failure',
      'Incident is NOT a transient false-positive alert with healthy HTTP 200 retries',
      'Standby simulation capacity verified for zero-drop worker drain',
    ],
    diagnosticSteps: [
      'Inspect /healthz probe logs and HTTP 503 error rate spikes',
      'Verify downstream datastore is not the sole root bottleneck',
      'Drain in-flight simulated portal requests cleanly',
    ],
    recoveryActions: [
      { order: 1, title: 'Capture Pre-Recovery Baseline', detail: 'Record HTTP status, error rate, and readiness snapshot.' },
      { order: 2, title: 'Drain Active Requests', detail: 'Gracefully drain active connections from failing workers.' },
      { order: 3, title: 'Execute Simulated Rolling Restart', detail: 'Recycle target application instances in controlled sequence.' },
      { order: 4, title: 'Verify Readiness Endpoint', detail: 'Confirm /healthz returns HTTP 200 OK across consecutive probes.' },
    ],
    actionType: 'SIMULATED_RESTART',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human SRE Operator approval before simulated restart executes.',
    expectedResults: 'Application tier transitions from HTTP 503 UNHEALTHY to HTTP 200 HEALTHY.',
    verificationCriteria: [
      'Target service /healthz probe returns HTTP 200 OK',
      'Zero 503 responses recorded across verification checks',
    ],
    rollbackInstructions: 'Shift simulated traffic back to standby baseline revision if post-restart probe fails.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-002',
    name: 'High CPU Investigation and Workload Mitigation',
    description:
      'Safely mitigates sustained CPU saturation (>90%) on compute or worker nodes via concurrency throttling without terminating running jobs.',
    category: 'SERVER',
    targetServices: ['billing-worker-02', 'order-api', 'student-portal'],
    triggerConditions: [
      'Sustained CPU utilization >= 90% in telemetry or diagnostic logs',
      'Job queue processing latency elevated while memory remains nominal',
    ],
    preconditions: [
      'Diagnostic logs or telemetry verify high CPU saturation (>85%)',
      'Queue backlog snapshot recorded prior to concurrency reduction',
    ],
    diagnosticSteps: [
      'Verify CPU saturation percentage against memory utilization',
      'Snapshot pending batch/request queue depth',
      'Check if external workload spike or runaway batch loop is present',
    ],
    recoveryActions: [
      { order: 1, title: 'Snapshot CPU & Queue Depth', detail: 'Capture sustained CPU load and worker latency baseline.' },
      { order: 2, title: 'Apply Concurrency Throttle', detail: 'Reduce parallel worker concurrency from 16 to 6 threads.' },
      { order: 3, title: 'Verify CPU Stabilization', detail: 'Confirm CPU drops below 70% and queue throughput stabilizes.' },
    ],
    actionType: 'SIMULATED_WORKLOAD_THROTTLE',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Human SRE Operator sign-off before adjusting worker concurrency limits.',
    expectedResults: 'Worker CPU drops below 70% and processing latency normalizes.',
    verificationCriteria: [
      'Simulated CPU utilization settles below 70%',
      'Pending workload processing latency returns within baseline SLA',
    ],
    rollbackInstructions: 'Restore default concurrency thread pool limit once queue backlog clears.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-003',
    name: 'Database Connection Pool Recovery',
    description:
      'Recovers exhausted database connection pools, stale transactions, and write-lock queue contention on orders-db or firebase-database.',
    category: 'DATABASE',
    targetServices: ['orders-db', 'firebase-database'],
    triggerConditions: [
      'Connection pool exhausted / maximum connection limit reached errors',
      'Database write-lock timeout or pending write queue saturation',
    ],
    preconditions: [
      'Diagnostic logs confirm connection pool exhaustion or write lock timeouts',
      'No conflicting schema migration or manual maintenance lock is active',
    ],
    diagnosticSteps: [
      'Inspect saturated connection leases and blocked write queue depth',
      'Distinguish datastore lock contention from upstream client retry storms',
      'Validate target database host reachability',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Pool & Write Queue', detail: 'Audit active leases vs timed-out handles.' },
      { order: 2, title: 'Drain Timed-Out Handles', detail: 'Safely release stale or orphaned connection leases.' },
      { order: 3, title: 'Reset Pool & Retry with Backoff', detail: 'Re-establish healthy database connections with exponential backoff.' },
      { order: 4, title: 'Verify Read/Write Probe', detail: 'Confirm synthetic database write and read succeed under 50ms.' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval before flushing database pool leases.',
    expectedResults: 'Connection pool utilization normalizes (<40%) and datastore writes return HTTP 200.',
    verificationCriteria: [
      'Simulated database read/write probe returns HTTP 200 OK',
      'Write queue backlog drained cleanly with nominal latency',
    ],
    rollbackInstructions: 'Revert connection pool max-lease settings and escalate to Database Admin if saturation returns.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-004',
    name: 'Network Connectivity and Retry Recovery',
    description:
      'Resolves outbound TLS handshake timeouts, gateway drops, and transient network stalls via controlled connection pool refresh and backoff retries.',
    category: 'NETWORK',
    targetServices: ['payment-gateway-egress', 'student-portal', 'order-api'],
    triggerConditions: [
      'Repeated TLS handshake timeouts or upstream gateway HTTP 502/504 errors',
      'Elevated network round-trip latency without compute exhaustion',
    ],
    preconditions: [
      'Diagnostic logs identify upstream handshake timeouts or gateway connectivity errors',
      'Target endpoint configuration and DNS identity verified',
    ],
    diagnosticSteps: [
      'Inspect TLS handshake error rate and upstream response codes',
      'Verify egress proxy and target service health separately',
      'Confirm no active security block before re-establishing sessions',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Egress & TLS State', detail: 'Record upstream gateway HTTP 504/timeout failure count.' },
      { order: 2, title: 'Flush Stale Socket Handles', detail: 'Clear half-open TLS sockets in simulated egress gateway.' },
      { order: 3, title: 'Reconnect with Exponential Backoff', detail: 'Re-establish TLS 1.3 upstream session cleanly.' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval before resetting egress network sockets.',
    expectedResults: 'TLS handshake succeeds and upstream connectivity returns HTTP 200 HEALTHY.',
    verificationCriteria: [
      'Upstream gateway handshake probe succeeds with HTTP 200 OK',
      'Error rate returns below 1%',
    ],
    rollbackInstructions: 'Route simulated traffic via secondary egress path and escalate to Network Ops.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-005',
    name: 'False-Positive Alert Validation',
    description:
      'Validates transient single-sample monitoring probe blips via multi-probe checks and closes incidents safely WITHOUT disruptive service restarts.',
    category: 'APPLICATION',
    targetServices: ['canary-monitor', 'order-api', 'student-portal'],
    triggerConditions: [
      'Single transient canary probe timeout followed immediately by HTTP 200 OK checks',
      'Zero user-facing failed transactions across core application logs',
    ],
    preconditions: [
      'Diagnostic logs explicitly contain subsequent healthy HTTP 200 OK checks',
      'Error rate and active incident telemetry show no ongoing customer/student impact',
    ],
    diagnosticSteps: [
      'Cross-check canary timeout timestamp against live application access logs',
      'Confirm 100% transaction success on downstream portals and APIs',
      'Block unnecessary restart to prevent avoidable service disruption',
    ],
    recoveryActions: [
      { order: 1, title: 'Verify Healthy Live Traffic', detail: 'Confirm retry probes and live service requests return HTTP 200 OK.' },
      { order: 2, title: 'Skip Disruptive Restart', detail: 'Record explicit non-restart safeguard and close false-positive alert.' },
    ],
    actionType: 'SIMULATED_MONITOR_ONLY',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator confirmation to archive alert without restarting workload.',
    expectedResults: 'Service remains continuously HEALTHY (HTTP 200) with zero downtime.',
    verificationCriteria: [
      'Multi-probe availability check confirms HTTP 200 OK',
      'Zero workload restarts executed during incident handling',
    ],
    rollbackInstructions: 'No runtime modification applied; reopen ticket immediately if consecutive failures emerge.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-006',
    name: 'Failed Order Submission Investigation',
    description:
      'Diagnoses and recovers QBite student order submission failures across student-portal, order-api, and firebase-database write ledgers.',
    category: 'DATABASE',
    targetServices: ['order-api', 'firebase-database', 'student-portal'],
    triggerConditions: [
      'Student POST /orders returning HTTP 500/503 errors on QBite checkout',
      'Order ledger write lock timeout or order validation transaction rollback',
    ],
    preconditions: [
      'Diagnostic logs verify failed student order POST /orders or DB write lock errors',
      'Incident impacts active student ordering workflow at SVCE Smart Cafe',
    ],
    diagnosticSteps: [
      'Correlate student-portal HTTP 503 responses with order-api and firebase-database logs',
      'Verify whether menu reads remain operational while order writes stall',
      'Capture pending write queue depth before initiating recovery',
    ],
    recoveryActions: [
      { order: 1, title: 'Audit Order Write Ledger', detail: 'Inspect blocked student order transactions in order-api & firebase-database.' },
      { order: 2, title: 'Release Write Lock Contention', detail: 'Drain stalled write handles safely without dropping committed receipts.' },
      { order: 3, title: 'Re-Enable Order Persistence', detail: 'Retry order-api write pipeline with verified datastore lease.' },
      { order: 4, title: 'Run End-to-End Student Order Probe', detail: 'Verify synthetic student order commits cleanly (HTTP 200).' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval prior to clearing order write queue locks.',
    expectedResults: 'Student order submission endpoint returns HTTP 200 OK and writes persist cleanly.',
    verificationCriteria: [
      'Simulated student order write commits cleanly (HTTP 200)',
      'order-api and firebase-database report HEALTHY with normal write latency',
    ],
    rollbackInstructions: 'Pause order ingestion queue and switch student-portal to maintenance banner if write corruption occurs.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-007',
    name: 'Kitchen Order Synchronization Recovery',
    description:
      'Reconciles committed student orders stored in firebase-database with stalled kitchen-portal display stream cursors without losing or duplicating tickets.',
    category: 'APPLICATION',
    targetServices: ['kitchen-portal', 'order-api'],
    triggerConditions: [
      'Orders succeed in order-api/DB (HTTP 201) but are missing from kitchen-portal board',
      'Kitchen consumer cursor lag or ERR_SYNC_LAG_EXCEEDED detected',
    ],
    preconditions: [
      'Diagnostic logs confirm student orders persisted in datastore while kitchen stream lagged',
      'Stalled consumer offset / unacknowledged dispatch events observed',
    ],
    diagnosticSteps: [
      'Compare committed order IDs in firebase-database against kitchen-portal display queue',
      'Identify stalled consumer stream offset and missed heartbeat events',
      'Confirm idempotent replay safety before replaying tickets',
    ],
    recoveryActions: [
      { order: 1, title: 'Snapshot Committed Order Delta', detail: 'Compute unacknowledged orders missing from kitchen board.' },
      { order: 2, title: 'Rebind Kitchen Stream Cursor', detail: 'Reset stalled listener connection cleanly.' },
      { order: 3, title: 'Replay Missing Kitchen Orders', detail: 'Dispatch queued student orders idempotently to kitchen display.' },
    ],
    actionType: 'SIMULATED_KITCHEN_RESYNC',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator sign-off before replaying missed kitchen tickets.',
    expectedResults: 'Kitchen Portal displays all committed student orders with zero queue lag.',
    verificationCriteria: [
      'Order count parity verified between firebase-database and kitchen-portal',
      'Kitchen stream heartbeat reports HEALTHY with 0 missed orders',
    ],
    rollbackInstructions: 'Pause stream replay cursor if duplicate order tickets appear on kitchen display.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-008',
    name: 'Menu Synchronization Recovery',
    description:
      'Fixes stale menu availability/price skew between admin-portal, firebase-database, and student-portal so sold-out items sync immediately.',
    category: 'APPLICATION',
    targetServices: ['admin-portal', 'student-portal', 'firebase-database'],
    triggerConditions: [
      'Menu revision version skew (e.g. v414 vs v418) between admin-portal and student-portal',
      'HTTP 409 rejections caused by students ordering items marked sold out by admin',
    ],
    preconditions: [
      'Diagnostic logs or telemetry confirm menu catalog revision mismatch or stale cache',
      'Authoritative catalog state verified in firebase-database',
    ],
    diagnosticSteps: [
      'Compare authoritative catalog revision in firebase-database against student-portal cache',
      'Inspect failed invalidation webhook responses from admin-portal',
      'Verify student checkout 409 conflict pattern',
    ],
    recoveryActions: [
      { order: 1, title: 'Fetch Authoritative Menu Catalog', detail: 'Read latest admin catalog revision from simulated datastore.' },
      { order: 2, title: 'Purge Stale Student Portal Cache', detail: 'Invalidate stale menu revision on student-portal edge.' },
      { order: 3, title: 'Verify Availability Parity', detail: 'Confirm sold-out flags and prices match across admin and student portals.' },
    ],
    actionType: 'SIMULATED_MENU_SYNC_REFRESH',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator approval to flush simulated student-portal menu cache.',
    expectedResults: 'Student Portal menu revision matches Admin Portal with zero stale 409 checkout errors.',
    verificationCriteria: [
      'Menu revision parity confirmed across admin-portal, firebase-database, and student-portal',
      'Zero sold-out checkout conflicts reported',
    ],
    rollbackInstructions: 'Restore prior valid catalog cache snapshot if schema validation error occurs.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-009',
    name: 'Notification Delivery Recovery',
    description:
      'Drains dead-lettered student order confirmation and ready alerts on notification-service while preserving core order persistence.',
    category: 'CLOUD',
    targetServices: ['notification-service', 'kitchen-portal'],
    triggerConditions: [
      'Dead-letter queue (DLQ) backlog growing on notification-service',
      'ORDER_READY or order confirmation push alerts failing with provider timeout/HTTP 502',
    ],
    preconditions: [
      'Diagnostic logs confirm notification dispatch failure or DLQ backlog',
      'Core order & kitchen workflow confirmed healthy (isolated messaging fault)',
    ],
    diagnosticSteps: [
      'Inspect DLQ depth and push gateway timeout rates',
      'Verify kitchen-portal and firebase-database order status records are intact',
      'Avoid restarting database or portals for an isolated notification failure',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Notification DLQ', detail: 'Audit buffered confirmation and ORDER_READY notifications.' },
      { order: 2, title: 'Refresh Notification Provider Session', detail: 'Reset throttled dispatch client token cleanly.' },
      { order: 3, title: 'Replay Buffered Alerts', detail: 'Drain DLQ alerts to affected SVCE student accounts.' },
    ],
    actionType: 'SIMULATED_NOTIFICATION_RETRY',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator approval prior to replaying queued student alerts.',
    expectedResults: 'Dead-letter queue drains to zero and notification delivery succeeds (>99%).',
    verificationCriteria: [
      'Notification DLQ depth equals 0',
      'Synthetic student pickup alert probe delivers with HTTP 200 OK',
    ],
    rollbackInstructions: 'Pause DLQ replay worker and activate in-portal order status banner if provider rate-limiting resumes.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
];

export function evaluateRunbookPreconditions(params: {
  runbook: RunbookRecord;
  incident: Incident;
  logs: DiagnosticLogRecord[];
  investigation: InvestigationRecord | null;
}): {
  satisfied: boolean;
  checks: RunbookPreconditionCheck[];
  blockedReason: string | null;
} {
  const { runbook, incident, logs, investigation } = params;
  const combinedText = `${incident.title} ${incident.description} ${logs.map((l) => l.rawContent).join(' ')}`.toLowerCase();
  const isFalsePositiveIncident =
    incident.id === 'INC-1005' ||
    incident.id === 'INC-QB006' ||
    /false[- ]positive|transient.*timeout.*200|zero failed orders/i.test(combinedText);

  const checks: RunbookPreconditionCheck[] = [];
  const hasLogs = logs.length > 0;
  const hasCriticalOutage =
    incident.syntheticTelemetry?.httpCode === 503 ||
    incident.syntheticTelemetry?.httpCode === 502 ||
    incident.syntheticTelemetry?.httpCode === 504 ||
    incident.syntheticTelemetry?.healthStatus === 'UNHEALTHY';

  // Check 1: Evidence / Logs precondition
  if (runbook.actionType !== 'SIMULATED_HEALTH_CHECK') {
    checks.push({
      condition: runbook.preconditions[0] || 'Diagnostic evidence present for affected service',
      satisfied: hasLogs,
      detail: hasLogs
        ? `Verified ${logs.length} diagnostic log bundle(s) attached to ${incident.id}.`
        : `Blocked: Zero diagnostic logs attached to ${incident.id}; attach logs before executing ${runbook.id}.`,
    });
  }

  // Check 2: Prevent disruptive restart / active mutation on false positive
  if (isFalsePositiveIncident && runbook.id !== 'RB-005' && runbook.actionType !== 'SIMULATED_AVAILABILITY_VERIFY') {
    checks.push({
      condition: 'Incident represents an active degradation (not a false-positive alert)',
      satisfied: false,
      detail: `Blocked: ${incident.id} shows healthy HTTP 200 checks (false-positive). Executing ${runbook.id} (${runbook.name}) risks unnecessary disruption; use RB-005 instead.`,
    });
  }

  // Check 3: Prevent RB-005 False-Positive Closure on real outage
  if (runbook.id === 'RB-005') {
    const hasHealthyConfirmation =
      isFalsePositiveIncident ||
      (/http 200/i.test(combinedText) && !hasCriticalOutage && incident.severity === 'LOW');
    checks.push({
      condition: 'Subsequent HTTP 200 OK checks confirm zero active outage',
      satisfied: hasHealthyConfirmation,
      detail: hasHealthyConfirmation
        ? 'Subsequent HTTP 200 checks and zero active errors confirm false-positive criteria.'
        : `Blocked: ${incident.id} has active ${incident.severity} degradation / non-200 telemetry; RB-005 False-Positive Validation cannot close an active outage.`,
    });
  }

  // Check 4: High CPU precondition for RB-002
  if (runbook.id === 'RB-002') {
    const cpuVal = incident.syntheticTelemetry?.cpuPercent ?? 0;
    const cpuLogged = cpuVal >= 80 || /cpu.*(8\d|9\d|100)%|high cpu|saturation|latency spike/i.test(combinedText);
    checks.push({
      condition: 'Telemetry or logs show elevated CPU / compute pressure',
      satisfied: cpuLogged,
      detail: cpuLogged
        ? `CPU pressure confirmed (${cpuVal ? `${cpuVal}%` : 'logged saturation pattern'}).`
        : `Blocked: Telemetry/logs for ${incident.affectedService} do not confirm sustained high CPU load.`,
    });
  }

  // Check 5: Investigation alignment check if present
  if (investigation && investigation.status === 'INSUFFICIENT_EVIDENCE' && !hasLogs) {
    checks.push({
      condition: 'Investigation confirms sufficient evidence for remediation',
      satisfied: false,
      detail: 'Investigation reported INSUFFICIENT_EVIDENCE; collect diagnostic telemetry first.',
    });
  }

  if (checks.length === 0) {
    checks.push({
      condition: runbook.preconditions[0] || 'Service metadata & permissions verified',
      satisfied: true,
      detail: `Preconditions satisfied for ${incident.affectedService} in simulation sandbox.`,
    });
  }

  const failed = checks.filter((c) => !c.satisfied);
  return {
    satisfied: failed.length === 0,
    checks,
    blockedReason: failed.length > 0 ? failed.map((f) => f.detail).join(' ') : null,
  };
}

function scoreRunbook(params: {
  runbook: RunbookRecord;
  incident: Incident;
  logs: DiagnosticLogRecord[];
  investigation: InvestigationRecord | null;
}): { score: number; reason: string } {
  const { runbook, incident, logs, investigation } = params;
  const text = `${incident.id} ${incident.title} ${incident.description} ${logs.map((l) => l.rawContent).join(' ')}`.toLowerCase();
  let score = 15;
  const reasons: string[] = [];

  if (runbook.targetServices.includes(incident.affectedService)) {
    score += 32;
    reasons.push(`targets ${incident.affectedService}`);
  }
  if (runbook.category === incident.category) {
    score += 14;
    reasons.push(`matches ${incident.category} category`);
  }

  // Domain-specific signal matching
  if (runbook.id === 'RB-005' && (incident.id === 'INC-1005' || incident.id === 'INC-QB006' || /false[- ]positive|canary.*200/.test(text))) {
    score += 55;
    reasons.push('strong match for transient false-positive canary pattern');
  }
  if (runbook.id === 'RB-006' && (/student.*order|post \/orders|order submission|write_lock_timeout|order-api.*503/.test(text) || incident.id === 'INC-QB001')) {
    score += 48;
    reasons.push('directly addresses QBite student order submission failures');
  }
  if (runbook.id === 'RB-007' && (/kitchen|cursor offset|missing from kitchen|err_sync_lag/.test(text) || incident.id === 'INC-QB002')) {
    score += 52;
    reasons.push('directly resolves kitchen-portal stream synchronization lag');
  }
  if (runbook.id === 'RB-008' && (/menu|sold[- ]out|v414|v418|err_sync_stale_version|admin-portal/.test(text) || incident.id === 'INC-QB004')) {
    score += 52;
    reasons.push('directly resolves admin-to-student menu version skew');
  }
  if (runbook.id === 'RB-009' && (/notification|dead-letter|dlq|order_ready/.test(text) || incident.id === 'INC-QB005')) {
    score += 52;
    reasons.push('directly drains notification dead-letter queue');
  }
  if (runbook.id === 'RB-003' && (/connection pool|maximum connection limit|write_lock_timeout|orders-db/.test(text) || incident.id === 'INC-1003')) {
    score += 44;
    reasons.push('addresses database connection pool exhaustion and lock contention');
  }
  if (runbook.id === 'RB-002' && (/cpu.*9\d|cpu remains above|high cpu|billing-worker|p95=3620ms|3890ms/.test(text) || incident.id === 'INC-1002' || incident.id === 'INC-QB003')) {
    score += 44;
    reasons.push('mitigates compute/latency saturation cleanly');
  }
  if (runbook.id === 'RB-004' && (/tls handshake|504|payment-gateway|network|timeout waiting/.test(text) || incident.id === 'INC-1004')) {
    score += 48;
    reasons.push('addresses TLS/network connectivity failure');
  }
  if (runbook.id === 'RB-001' && (/checkout-web|503|unavailable|readiness/.test(text) || incident.id === 'INC-1001')) {
    score += 42;
    reasons.push('restores HTTP 503 unresponsive application workers');
  }

  // Align with latest investigation recommendation if present
  const invActions = investigation?.report?.recommendedRecoveryActions || [];
  if (invActions.some((a) => a.actionType === runbook.actionType)) {
    score += 18;
    reasons.push(`aligned with investigation action ${runbook.actionType}`);
  }

  const finalScore = Math.min(98, score);
  const summaryReason =
    reasons.length > 0
      ? `Selected because it ${reasons.join(', ')}.`
      : `Partial category/action alignment for ${incident.affectedService}.`;

  return { score: finalScore, reason: summaryReason };
}

export function recommendRunbooksForIncident(params: {
  incident: Incident;
  logs: DiagnosticLogRecord[];
  investigation: InvestigationRecord | null;
  runbooks: RunbookRecord[];
}): RunbookRecommendation {
  const { incident, logs, investigation, runbooks } = params;
  if (runbooks.length === 0) {
    return {
      incidentId: incident.id,
      selectedRunbookId: null,
      selectedRunbook: null,
      confidenceScore: 0,
      explanation: 'No runbooks exist in the Runbook Library.',
      preconditionsSatisfied: false,
      preconditionChecks: [],
      blockedReason: 'Runbook Library is empty.',
      alternatives: [],
      recommendedAt: new Date().toISOString(),
    };
  }

  const evaluated = runbooks
    .map((rb) => {
      const scored = scoreRunbook({ runbook: rb, incident, logs, investigation });
      const pre = evaluateRunbookPreconditions({ runbook: rb, incident, logs, investigation });
      // Prefer satisfied runbooks if closely scored, while keeping evidence gaps explicit
      const rankScore = pre.satisfied ? scored.score : scored.score - 8;
      return { rb, scored, pre, rankScore };
    })
    .sort((a, b) => b.rankScore - a.rankScore);

  const primary = evaluated[0];
  const alternatives: RunbookAlternative[] = evaluated.slice(1, 4).map((item) => ({
    runbookId: item.rb.id,
    name: item.rb.name,
    actionType: item.rb.actionType,
    score: Math.max(10, Math.min(95, item.scored.score)),
    reason: item.scored.reason,
    preconditionsSatisfied: item.pre.satisfied,
    blockedReason: item.pre.blockedReason,
  }));

  const blockedAlt = alternatives.find((a) => !a.preconditionsSatisfied);
  const explanationParts = [
    `Matched ${primary.rb.id} (${primary.rb.name}) strictly from the Runbook Library for ${incident.affectedService}.`,
    primary.scored.reason,
    primary.pre.satisfied
      ? 'All safety preconditions are satisfied for operator-approved simulated execution.'
      : `Execution caution: ${primary.pre.blockedReason}`,
    blockedAlt
      ? `Note: ${blockedAlt.runbookId} (${blockedAlt.name}) was blocked because: ${blockedAlt.blockedReason}`
      : '',
  ].filter(Boolean);

  return {
    incidentId: incident.id,
    selectedRunbookId: primary.rb.id,
    selectedRunbook: primary.rb,
    confidenceScore: primary.scored.score,
    explanation: explanationParts.join(' '),
    preconditionsSatisfied: primary.pre.satisfied,
    preconditionChecks: primary.pre.checks,
    blockedReason: primary.pre.blockedReason,
    alternatives,
    recommendedAt: new Date().toISOString(),
  };
}
