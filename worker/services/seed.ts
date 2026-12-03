import type {
  ApprovalRecord,
  AuditLogRecord,
  DemoScenario,
  DiagnosticLogRecord,
  EnterpriseSnapshot,
  ExecutionRecord,
  Incident,
  IncidentNote,
  InvestigationRecord,
  RecoveryPlan,
  ServiceDependencyEdge,
  ServiceHealthStatus,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
  SystemEventRecord,
  VirtualService,
} from '../../src/types/nexus';
import { analyzeDiagnosticLogs } from './log-analyzer';

export const SEED_VERSION = 2;

export interface SeedBundle {
  seedVersion: number;
  environmentMode: SimulationEnvironmentMode;
  incidents: Incident[];
  notes: IncidentNote[];
  logs: DiagnosticLogRecord[];
  investigations: InvestigationRecord[];
  recoveryPlans: RecoveryPlan[];
  approvals: ApprovalRecord[];
  executions: ExecutionRecord[];
  auditLogs: AuditLogRecord[];
  systemEvents: SystemEventRecord[];
}

export const NEXUS_MART_TOPOLOGY: ServiceDependencyEdge[] = [
  { from: 'customer', to: 'checkout-web', label: 'HTTPS Storefront Traffic', protocol: 'HTTPS / TLS 1.3' },
  { from: 'checkout-web', to: 'billing-worker-02', label: 'Async Billing & Invoice Queue', protocol: 'gRPC / Queue' },
  { from: 'billing-worker-02', to: 'orders-db', label: 'Order & Ledger Persistence', protocol: 'PostgreSQL / TCP 5432' },
  { from: 'checkout-web', to: 'payment-gateway-egress', label: 'Settlement Authorization', protocol: 'HTTPS / mTLS' },
  { from: 'payment-gateway-egress', to: 'egress-nat-proxy', label: 'Outbound Egress Routing', protocol: 'NAT / TLS 1.3' },
  { from: 'canary-monitor', to: 'checkout-web', label: 'Synthetic /healthz Probes', protocol: 'HTTP Probe' },
];

export const NEXUS_MART_SCENARIOS: DemoScenario[] = [
  {
    code: 'SCENARIO A',
    name: 'Checkout Outage',
    incidentId: 'INC-1001',
    severity: 'CRITICAL',
    service: 'checkout-web',
    businessImpact: 'Customers cannot complete purchases on the NEXUS MART storefront.',
    technicalDescription:
      'Simulated e-commerce checkout application returning HTTP 503 with /healthz failures and request timeouts.',
    syntheticLogs: [
      '2026-12-03T10:30:01Z ERROR Checkout service unavailable',
      '2026-12-03T10:30:03Z ERROR Health check returned HTTP 503',
      '2026-12-03T10:30:05Z ERROR Request timeout',
      '2026-12-03T10:30:08Z WARN Application response delayed',
      '2026-12-03T10:30:12Z ERROR Checkout endpoint failed',
    ],
    syntheticTelemetry: {
      healthStatus: 'UNHEALTHY',
      httpCode: 503,
      cpuPercent: 92,
      memoryPercent: 78,
      latencyStatus: 'elevated',
      note: 'Synthetic scenario telemetry (not live production measurements)',
    },
    expectedInvestigationGoals: [
      'Identify repeated HTTP 503 responses and failed health checks',
      'Identify request timeouts and application response delays',
      'Evaluate possible application service unresponsiveness without overclaiming CPU 92% as proven cause',
      'Flag missing process-level CPU attribution, thread dumps, and deployment history',
    ],
    permittedRecoveryActions: ['SIMULATED_RESTART', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Simulated HTTP 200 OK and HEALTHY status on checkout-web /healthz endpoint.',
  },
  {
    code: 'SCENARIO B',
    name: 'High CPU Saturation',
    incidentId: 'INC-1002',
    severity: 'HIGH',
    service: 'billing-worker-02',
    businessImpact: 'Billing processing and invoice queue reconciliation become delayed.',
    technicalDescription:
      'Simulated billing worker sustaining CPU utilization at 96% (>95%) with elevated response latency and normal 62% memory.',
    syntheticLogs: [
      '2026-12-03T11:00:01Z WARN CPU utilization reached 96%',
      '2026-12-03T11:00:05Z WARN CPU remains above 95%',
      '2026-12-03T11:00:10Z ERROR Billing job processing delayed',
      '2026-12-03T11:00:15Z WARN Response latency increased',
      '2026-12-03T11:00:20Z INFO Memory utilization is 62%',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 200,
      cpuPercent: 96,
      memoryPercent: 62,
      latencyStatus: 'elevated',
      note: 'Synthetic scenario telemetry (not live production measurements)',
    },
    expectedInvestigationGoals: [
      'Confirm sustained high CPU (96% / >95%) as an observed fact while memory remains 62%',
      'Recommend workload and process-level inspection without inventing a process name',
      'Flag missing process-level CPU breakdown and thread/job profiler metrics',
    ],
    permittedRecoveryActions: ['SIMULATED_WORKLOAD_THROTTLE', 'SIMULATED_HEALTH_CHECK', 'SIMULATED_RESTART'],
    verificationCriteria: 'Simulated CPU drops below 70% into healthy range and billing processing latency normalizes.',
  },
  {
    code: 'SCENARIO C',
    name: 'Database Pool Exhaustion',
    incidentId: 'INC-1003',
    severity: 'CRITICAL',
    service: 'orders-db',
    businessImpact: 'Customer orders cannot be processed reliably across NEXUS MART.',
    technicalDescription:
      'Simulated order management database connection pool exhausted at maximum connection limit with retry failures.',
    syntheticLogs: [
      '2026-12-03T12:00:01Z ERROR Database connection timeout',
      '2026-12-03T12:00:05Z ERROR Connection pool exhausted',
      '2026-12-03T12:00:10Z ERROR Maximum connection limit reached',
      '2026-12-03T12:00:15Z WARN Order queries delayed',
      '2026-12-03T12:00:20Z ERROR Database connection retry limit exceeded',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 503,
      cpuPercent: 64,
      memoryPercent: 74,
      latencyStatus: 'elevated',
      poolState: 'EXHAUSTED (100/100 leases)',
      note: 'Synthetic scenario telemetry (not live production measurements)',
    },
    expectedInvestigationGoals: [
      'Identify connection pool exhaustion and maximum connection limit errors',
      'Evaluate potential connection leaks, request concurrency spikes, and pool sizing capacity',
      'Identify missing active connection list (pg_stat_activity) and slow query telemetry',
    ],
    permittedRecoveryActions: ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Simulated connection pool leases released and orders-db availability restored.',
  },
  {
    code: 'SCENARIO D',
    name: 'Payment Network Timeout',
    incidentId: 'INC-1004',
    severity: 'MEDIUM',
    service: 'payment-gateway-egress',
    businessImpact: 'Customer payment authorization requests are delayed or fail.',
    technicalDescription:
      'Simulated outbound payment gateway connection experiencing repeated TLS handshake timeouts with settlement-gw.internal.',
    syntheticLogs: [
      '2026-12-03T13:00:01Z ERROR Connection timeout waiting for TLS handshake with settlement-gw.internal',
      '2026-12-03T13:00:05Z ERROR Connection timeout waiting for TLS handshake with settlement-gw.internal',
      '2026-12-03T13:00:10Z WARN Payment request delayed',
      '2026-12-03T13:00:15Z ERROR Upstream connection attempt failed',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 504,
      cpuPercent: 31,
      memoryPercent: 44,
      latencyStatus: 'elevated (TLS timeout)',
      paymentConnectivity: 'DEGRADED (TLS handshake timeout)',
      note: 'Synthetic scenario telemetry (not live production measurements)',
    },
    expectedInvestigationGoals: [
      'Identify repeated TLS handshake timeouts with settlement-gw.internal and upstream failures',
      'Consider network path, egress-nat-proxy routing, and upstream gateway availability hypotheses',
      'Identify missing DNS resolution timing, packet-loss telemetry, and TCP traceroute captures',
    ],
    permittedRecoveryActions: ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Simulated TLS handshake and upstream payment gateway connection succeed.',
  },
  {
    code: 'SCENARIO E',
    name: 'False-Positive Monitoring Alert',
    incidentId: 'INC-1005',
    severity: 'LOW',
    service: 'canary-monitor',
    businessImpact: 'A temporary monitoring blip may unnecessarily consume engineering time or trigger disruptive restarts.',
    technicalDescription:
      'Simulated canary health check reported a single transient timeout followed immediately by healthy HTTP 200 responses.',
    syntheticLogs: [
      '2026-12-03T14:00:01Z WARN Canary probe returned temporary timeout',
      '2026-12-03T14:00:03Z INFO Retry health check returned HTTP 200',
      '2026-12-03T14:00:05Z INFO Application health check successful',
      '2026-12-03T14:00:10Z INFO No additional application errors observed',
    ],
    syntheticTelemetry: {
      healthStatus: 'HEALTHY',
      httpCode: 200,
      cpuPercent: 28,
      memoryPercent: 46,
      latencyStatus: 'nominal (18ms)',
      note: 'Synthetic scenario telemetry (not live production measurements)',
    },
    expectedInvestigationGoals: [
      'Identify the single temporary probe timeout and subsequent HTTP 200 checks',
      'Conclude transient probe false positive rather than active outage',
      'Avoid unnecessary application restarts; recommend monitoring and appropriate closure',
    ],
    permittedRecoveryActions: ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY'],
    verificationCriteria: 'Service confirmed HEALTHY (HTTP 200) with zero unnecessary service restart.',
  },
];

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computePlanHash(plan: {
  id: string;
  incidentId: string;
  actionType: string;
  actionName: string;
  expectedResult: string;
  steps: { order: number; title: string; detail: string }[];
}): Promise<string> {
  const payload = JSON.stringify({
    id: plan.id,
    incidentId: plan.incidentId,
    actionType: plan.actionType,
    actionName: plan.actionName,
    expectedResult: plan.expectedResult,
    steps: plan.steps,
  });
  return sha256Hex(payload);
}

export async function buildScenarioBaselineData(
  scenarioId: string
): Promise<{
  incident: Incident;
  log: DiagnosticLogRecord;
  note?: IncidentNote;
  investigation?: InvestigationRecord;
  recoveryPlan?: RecoveryPlan;
  approval?: ApprovalRecord;
  execution?: ExecutionRecord;
  auditLogs: AuditLogRecord[];
} | null> {
  const s = NEXUS_MART_SCENARIOS.find((item) => item.incidentId === scenarioId);
  if (!s) return null;

  const categoryMap: Record<string, Incident['category']> = {
    'INC-1001': 'APPLICATION',
    'INC-1002': 'SERVER',
    'INC-1003': 'DATABASE',
    'INC-1004': 'NETWORK',
    'INC-1005': 'APPLICATION',
  };

  const initialStatusMap: Record<string, Incident['status']> = {
    'INC-1001': 'OPEN',
    'INC-1002': 'INVESTIGATING',
    'INC-1003': 'AWAITING_APPROVAL',
    'INC-1004': 'OPEN',
    'INC-1005': 'RESOLVED',
  };

  const createdOffsets: Record<string, number> = {
    'INC-1001': 2.4,
    'INC-1002': 5.2,
    'INC-1003': 8.5,
    'INC-1004': 26,
    'INC-1005': 49,
  };

  const titleMap: Record<string, string> = {
    'INC-1001': 'Checkout outage: checkout-web returning HTTP 503 to customers',
    'INC-1002': 'Sustained high CPU (96%) causing billing delays on billing-worker-02',
    'INC-1003': 'Database connection pool exhaustion on orders-db',
    'INC-1004': 'TLS handshake timeout reaching payment-gateway-egress',
    'INC-1005': 'False-positive transient probe alert from canary-monitor',
  };

  const sourceFileMap: Record<string, string> = {
    'INC-1001': 'checkout-web-ingress.log',
    'INC-1002': 'billing-worker-02-sys.log',
    'INC-1003': 'orders-db-pool.log',
    'INC-1004': 'payment-gateway-egress.log',
    'INC-1005': 'canary-monitor-probe.log',
  };

  const offset = createdOffsets[scenarioId] ?? 2;
  const status = initialStatusMap[scenarioId] ?? 'OPEN';
  const rawText = s.syntheticLogs.join('\n');
  const analyzed = analyzeDiagnosticLogs(rawText);

  const incident: Incident = {
    id: s.incidentId,
    title: titleMap[scenarioId] || s.name,
    description: `[NEXUS MART Synthetic Scenario] ${s.technicalDescription} Business impact: ${s.businessImpact}`,
    category: categoryMap[scenarioId] || 'APPLICATION',
    severity: s.severity,
    status,
    affectedApplication: 'NEXUS MART E-Commerce Platform',
    affectedService: s.service,
    environment: 'demo-staging',
    source: `${s.code} Synthetic Monitor`,
    reporter: 'NEXUS MART Demo Telemetry',
    isDemo: true,
    syntheticTelemetry: s.syntheticTelemetry,
    acknowledgedAt: status === 'OPEN' ? null : hoursAgo(offset - 0.3),
    resolvedAt: status === 'RESOLVED' ? hoursAgo(offset - 0.8) : null,
    createdAt: hoursAgo(offset),
    updatedAt: hoursAgo(Math.max(0.5, offset - 0.5)),
  };

  const logIdx = Number(scenarioId.replace('INC-', '')) - 1000;
  const log: DiagnosticLogRecord = {
    id: `LOG-DEMO-${100 + logIdx}`,
    incidentId: s.incidentId,
    sourceName: sourceFileMap[scenarioId] || `${s.service}.log`,
    rawContent: rawText,
    parsedEntries: analyzed.parsedEntries,
    analysisSummary: analyzed.analysisSummary,
    entryCount: analyzed.parsedEntries.length,
    errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
    warningCount: analyzed.analysisSummary.warningCount,
    submittedBy: 'NEXUS MART Synthetic Telemetry',
    createdAt: hoursAgo(offset - 0.1),
  };

  if (scenarioId === 'INC-1001') {
    return {
      incident,
      log,
      auditLogs: [
        {
          id: 'AUD-DEMO-1001-01',
          incidentId: 'INC-1001',
          eventType: 'INCIDENT_CREATED',
          actor: 'NEXUS MART Synthetic Monitor',
          description: 'Synthetic Scenario A (INC-1001 Checkout Outage) initialized on checkout-web.',
          metadata: { severity: 'CRITICAL', service: 'checkout-web', demo: true },
          createdAt: hoursAgo(2.4),
        },
        {
          id: 'AUD-DEMO-1001-02',
          incidentId: 'INC-1001',
          eventType: 'LOGS_SUBMITTED',
          actor: 'NEXUS MART Synthetic Telemetry',
          description: 'Attached 5 synthetic log lines from checkout-web-ingress.log to INC-1001.',
          metadata: { logId: log.id, errorCount: log.errorCount },
          createdAt: hoursAgo(2.3),
        },
      ],
    };
  }

  if (scenarioId === 'INC-1002') {
    return {
      incident,
      log,
      note: {
        id: 'NOTE-DEMO-1',
        incidentId: 'INC-1002',
        author: 'Alex Rivera (Demo SRE Lead)',
        content: 'Observed sustained 96% CPU utilization while memory remained steady at 62%. Process-level metrics not yet captured.',
        createdAt: hoursAgo(4.6),
      },
      auditLogs: [
        {
          id: 'AUD-DEMO-1002-01',
          incidentId: 'INC-1002',
          eventType: 'INCIDENT_CREATED',
          actor: 'NEXUS MART Synthetic Monitor',
          description: 'Synthetic Scenario B (INC-1002 High CPU) initialized on billing-worker-02.',
          metadata: { severity: 'HIGH', service: 'billing-worker-02', demo: true },
          createdAt: hoursAgo(5.2),
        },
      ],
    };
  }

  if (scenarioId === 'INC-1003') {
    const ts = hoursAgo(8.1);
    const inv1003: InvestigationRecord = {
      id: 'INV-DEMO-1003',
      incidentId: 'INC-1003',
      provider: 'DEMO_DETERMINISTIC',
      engineName: 'DETERMINISTIC DEMO ANALYZER',
      modelName: 'none (seeded-demo-record)',
      status: 'COMPLETED',
      apiStatus: 'DEMO_FALLBACK',
      apiStatusDetail: 'Seeded baseline investigation for INC-1003. Run Gemini AI Investigation anytime for live analysis.',
      fallbackUsed: true,
      logsAnalyzedCount: 5,
      logBundlesCount: 1,
      evidenceCompleteness: 'PARTIAL',
      createdAt: ts,
      stages: [
        { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed database connection pool exhaustion incident on orders-db.', durationMs: 42, inputs: ['Incident metadata'], output: 'CRITICAL DATABASE outage impacting order processing', timestamp: ts, evidenceRefs: ['INC-1003'] },
        { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Collected 5 synthetic log lines from orders-db-pool.log.', durationMs: 38, inputs: ['Attached log bundles'], output: '4 ERROR lines, 1 WARNING line', timestamp: ts, evidenceRefs: [log.id] },
        { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Mapped orders-db downstream of billing-worker-02 in NEXUS MART demo-staging.', durationMs: 25, inputs: ['NEXUS MART topology'], output: 'billing-worker-02 -> orders-db', timestamp: ts, evidenceRefs: ['orders-db'] },
        { step: 4, name: 'Evidence Gap Analysis', status: 'WARNING', detail: 'Missing active pg_stat_activity query list and connection lease owner breakdown.', durationMs: 31, inputs: ['Log summary'], output: '2 missing diagnostic items flagged', timestamp: ts, evidenceRefs: [log.id] },
        { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Correlated connection timeout, pool exhausted, and max connection limit errors.', durationMs: 65, inputs: ['Parsed log lines'], output: 'Evidence completeness: PARTIAL', timestamp: ts, evidenceRefs: [log.id] },
        { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Generated 2 hypotheses covering connection leaks and concurrency/capacity limits.', durationMs: 54, inputs: ['Observed facts'], output: '2 hypotheses generated', timestamp: ts, evidenceRefs: [log.id] },
        { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Ranked connection pool exhaustion at MEDIUM/HIGH engineering confidence (84%).', durationMs: 29, inputs: ['Hypotheses'], output: 'Primary: Connection Pool Exhaustion', timestamp: ts, evidenceRefs: [log.id] },
        { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Recommended simulated connection-pool recovery after query inspection.', durationMs: 33, inputs: ['Ranked hypotheses'], output: 'SIMULATED_CONNECTION_RETRY recommended', timestamp: ts, evidenceRefs: ['INC-1003'] },
        { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Report compiled with explicit facts, hypotheses, and missing evidence.', durationMs: 21, inputs: ['All stage outputs'], output: 'INV-DEMO-1003 finalized', timestamp: ts, evidenceRefs: ['INC-1003'] },
      ],
      report: {
        incidentId: 'INC-1003',
        incidentSummary: 'NEXUS MART orders-db exhausted its connection pool, causing order query delays and retry limit failures.',
        evidenceSufficiency: 'PARTIAL',
        observedEvidence: [
          '12:00:01Z ERROR Database connection timeout',
          '12:00:05Z ERROR Connection pool exhausted',
          '12:00:10Z ERROR Maximum connection limit reached',
          '12:00:15Z WARN Order queries delayed',
          '12:00:20Z ERROR Database connection retry limit exceeded',
        ],
        evidenceReferences: [`${log.id} (orders-db-pool.log, 5 lines)`, 'Incident INC-1003 synthetic telemetry'],
        hypotheses: [
          {
            id: 'HYP-1003-1',
            title: 'Connection Pool Exhaustion from Unreleased Leases or Concurrency Spike',
            explanation: 'Active connections reached the configured pool ceiling, blocking subsequent order queries until retry limits tripped.',
            confidenceLabel: 'HIGH',
            confidencePercent: 84,
            confidenceRationale: 'Directly supported by sequential pool exhausted, maximum connection limit, and retry limit exceeded log lines.',
            supportingEvidence: [
              'Connection pool exhausted',
              'Maximum connection limit reached',
              'Database connection retry limit exceeded',
            ],
            contradictingEvidence: [],
            affectedComponents: ['API', 'Database'],
            contributingFactors: ['Potential unclosed connection leases', 'Concurrent order burst exceeding pool cap'],
            additionalEvidenceNeeded: ['Active session snapshot (pg_stat_activity)', 'Pool wait queue histogram'],
          },
          {
            id: 'HYP-1003-2',
            title: 'Long-Running Order Queries Holding Pool Connections',
            explanation: 'Slow or locked SQL statements may be delaying lease return to orders-db pool.',
            confidenceLabel: 'MEDIUM',
            confidencePercent: 52,
            confidenceRationale: 'Consistent with delayed order queries warning, though slow-query durations are missing.',
            supportingEvidence: ['Order queries delayed'],
            contradictingEvidence: ['No query execution plan or lock table output provided'],
            affectedComponents: ['Database'],
            contributingFactors: ['Missing SQL duration telemetry'],
            additionalEvidenceNeeded: ['Slow query logs and lock wait metrics'],
          },
        ],
        primaryRootCause: 'Connection Pool Exhaustion from Unreleased Leases or Concurrency Spike',
        rootCauseExplanation:
          'Logs explicitly record pool exhaustion and maximum connection limits on orders-db, though active session telemetry is required to distinguish a leak from pure concurrency.',
        confidenceEstimate: '84% (High engineering estimate — backed by explicit pool exhaustion logs; limited by missing active query data)',
        supportingEvidence: [
          'Database connection timeout at 12:00:01Z',
          'Connection pool exhausted at 12:00:05Z',
          'Maximum connection limit reached at 12:00:10Z',
        ],
        contradictingEvidence: ['No active query list supplied to confirm whether leak or traffic surge caused exhaustion'],
        missingInformation: [
          'Active database connection breakdown (pg_stat_activity)',
          'Query execution latency and lock-wait metrics',
        ],
        recommendedDiagnosticSteps: [
          'Inspect active vs idle-in-transaction connections on orders-db',
          'Check billing-worker-02 concurrency and recent deployment changes',
        ],
        recommendedRecoveryActions: [
          {
            actionType: 'SIMULATED_CONNECTION_RETRY',
            actionName: 'Simulated Connection-Pool Recovery & Retry',
            reason: 'Safely drains stale simulated leases and restores available pool connections.',
            riskLevel: 'MEDIUM',
          },
          {
            actionType: 'SIMULATED_HEALTH_CHECK',
            actionName: 'Simulated Database Health Check',
            reason: 'Captures baseline query responsiveness.',
            riskLevel: 'LOW',
          },
        ],
        implicatedComponents: ['API', 'Database'],
        componentProofStatus: {
          User: 'NO_EVIDENCE',
          Application: 'SUSPECTED_UNVERIFIED',
          API: 'VERIFIED_IMPACTED',
          Database: 'VERIFIED_IMPACTED',
          Infrastructure: 'NO_EVIDENCE',
        },
        verificationCriteria: [
          'Simulated orders-db pool active leases drop below 50%',
          'Simulated order query health check returns HTTP 200 OK',
        ],
        requiresHumanApproval: true,
      },
    };

    const plan1003Base = {
      id: 'PLAN-DEMO-1003',
      incidentId: 'INC-1003',
      investigationId: inv1003.id,
      actionType: 'SIMULATED_CONNECTION_RETRY' as const,
      actionName: 'Simulated Connection-Pool Recovery & Retry',
      actionDescription:
        'Drain stale leases in simulated orders-db connection pool and re-establish verified database connectivity.',
      expectedResult: 'Simulated orders-db pool usage recovers below 40% and health check returns HTTP 200 OK.',
      rationale:
        'Synthetic logs show connection pool exhaustion and maximum limit reached; simulated pool recovery restores capacity without host restart.',
      riskLevel: 'MEDIUM' as const,
      requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
      preChecks: [
        'Verify no simulated schema migration lock is active on orders-db',
        'Snapshot current pool saturation state (EXHAUSTED)',
      ],
      postChecks: [
        'Confirm simulated orders-db connection acquisition succeeds',
        'Verify simulated /healthz returns HTTP 200 OK',
      ],
      steps: [
        { order: 1, title: 'Inspect Pool Leases', detail: 'Check active vs stale leases on simulated orders-db pool.' },
        { order: 2, title: 'Drain Timed-Out Handles', detail: 'Close timed-out simulated client connections cleanly.' },
        { order: 3, title: 'Execute Simulated Pool Recovery', detail: 'Re-initialize baseline pool connections with backoff.' },
        { order: 4, title: 'Run Independent Health Check', detail: 'Verify simulated order query path returns HTTP 200 OK.' },
      ],
      rollbackRecommendation: 'Revert pool size parameters if simulated query error rate rises.',
      approvalRequired: true,
      status: 'PENDING_APPROVAL' as const,
      createdAt: hoursAgo(1.3),
      updatedAt: hoursAgo(1.3),
    };
    const plan1003Hash = await computePlanHash(plan1003Base);
    const plan1003: RecoveryPlan = { ...plan1003Base, planHash: plan1003Hash };

    const apr1003: ApprovalRecord = {
      id: 'APR-DEMO-1003',
      incidentId: 'INC-1003',
      recoveryPlanId: plan1003.id,
      requestedAction: plan1003.actionName,
      riskLevel: plan1003.riskLevel,
      planHashAtRequest: plan1003Hash,
      status: 'PENDING',
      requestedBy: 'NEXUS RECOVERY ORCHESTRATOR',
      requestedAt: hoursAgo(1.25),
      expiresAt: hoursFromNow(24),
      decidedBy: null,
      decisionNote: null,
      decidedAt: null,
    };

    return {
      incident,
      log,
      note: {
        id: 'NOTE-DEMO-2',
        incidentId: 'INC-1003',
        author: 'Alex Rivera (Demo SRE Lead)',
        content: 'Investigation completed; simulated connection-pool recovery plan queued in Approval Center.',
        createdAt: hoursAgo(1.2),
      },
      investigation: inv1003,
      recoveryPlan: plan1003,
      approval: apr1003,
      auditLogs: [
        {
          id: 'AUD-DEMO-1003-01',
          incidentId: 'INC-1003',
          eventType: 'INCIDENT_CREATED',
          actor: 'NEXUS MART Synthetic Monitor',
          description: 'Synthetic Scenario C (INC-1003 Database Pool Exhaustion) initialized on orders-db.',
          metadata: { severity: 'CRITICAL', service: 'orders-db', demo: true },
          createdAt: hoursAgo(8.5),
        },
        {
          id: 'AUD-DEMO-1003-02',
          incidentId: 'INC-1003',
          eventType: 'INVESTIGATION_COMPLETED',
          actor: 'DETERMINISTIC DEMO ANALYZER',
          description: 'Completed investigation identifying connection pool exhaustion on orders-db.',
          metadata: { investigationId: inv1003.id },
          createdAt: hoursAgo(8.1),
        },
        {
          id: 'AUD-DEMO-1003-03',
          incidentId: 'INC-1003',
          eventType: 'APPROVAL_REQUESTED',
          actor: 'NEXUS RECOVERY ORCHESTRATOR',
          description: 'Requested human approval for Simulated Connection-Pool Recovery & Retry.',
          metadata: { approvalId: apr1003.id, recoveryPlanId: plan1003.id },
          createdAt: hoursAgo(1.25),
        },
      ],
    };
  }

  if (scenarioId === 'INC-1004') {
    return {
      incident,
      log,
      auditLogs: [
        {
          id: 'AUD-DEMO-1004-01',
          incidentId: 'INC-1004',
          eventType: 'INCIDENT_CREATED',
          actor: 'NEXUS MART Synthetic Monitor',
          description: 'Synthetic Scenario D (INC-1004 Payment Network Timeout) initialized on payment-gateway-egress.',
          metadata: { severity: 'MEDIUM', service: 'payment-gateway-egress', demo: true },
          createdAt: hoursAgo(26),
        },
      ],
    };
  }

  // INC-1005
  const ts1005 = hoursAgo(48.6);
  const inv1005: InvestigationRecord = {
    id: 'INV-DEMO-1005',
    incidentId: 'INC-1005',
    provider: 'DEMO_DETERMINISTIC',
    engineName: 'DETERMINISTIC DEMO ANALYZER',
    modelName: 'none (seeded-demo-record)',
    status: 'COMPLETED',
    apiStatus: 'DEMO_FALLBACK',
    apiStatusDetail: 'Seeded baseline investigation for INC-1005 confirming transient false-positive alert.',
    fallbackUsed: true,
    logsAnalyzedCount: 4,
    logBundlesCount: 1,
    evidenceCompleteness: 'SUFFICIENT',
    createdAt: ts1005,
    stages: [
      { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed low-severity monitoring alert from canary-monitor.', durationMs: 30, inputs: ['Incident metadata'], output: 'LOW severity canary probe alert', timestamp: ts1005, evidenceRefs: ['INC-1005'] },
      { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Collected 4 synthetic lines from canary-monitor-probe.log.', durationMs: 28, inputs: ['Log bundle'], output: '1 WARN timeout, 3 INFO HTTP 200 OK', timestamp: ts1005, evidenceRefs: [log.id] },
      { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Mapped canary-monitor probing checkout-web in demo-staging.', durationMs: 22, inputs: ['NEXUS MART topology'], output: 'canary-monitor -> checkout-web', timestamp: ts1005, evidenceRefs: ['canary-monitor'] },
      { step: 4, name: 'Evidence Gap Analysis', status: 'COMPLETED', detail: 'Subsequent retry and application checks confirm healthy operation.', durationMs: 25, inputs: ['Log summary'], output: 'Sufficient evidence to rule out outage', timestamp: ts1005, evidenceRefs: [log.id] },
      { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Temporary timeout immediately followed by HTTP 200 and zero application errors.', durationMs: 44, inputs: ['Parsed log lines'], output: 'Evidence completeness: SUFFICIENT', timestamp: ts1005, evidenceRefs: [log.id] },
      { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Classified as transient probe false positive.', durationMs: 41, inputs: ['Observed facts'], output: '1 primary hypothesis generated', timestamp: ts1005, evidenceRefs: [log.id] },
      { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Transient false positive ranked at 91% HIGH confidence.', durationMs: 19, inputs: ['Hypotheses'], output: 'No service outage present', timestamp: ts1005, evidenceRefs: [log.id] },
      { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Recommended monitoring only — explicitly avoided unnecessary restart.', durationMs: 24, inputs: ['Ranked hypothesis'], output: 'SIMULATED_MONITOR_ONLY', timestamp: ts1005, evidenceRefs: ['INC-1005'] },
      { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Report finalized for safe closure.', durationMs: 17, inputs: ['All stages'], output: 'INV-DEMO-1005 finalized', timestamp: ts1005, evidenceRefs: ['INC-1005'] },
    ],
    report: {
      incidentId: 'INC-1005',
      incidentSummary: 'canary-monitor recorded a single temporary probe timeout followed immediately by HTTP 200 OK health checks and zero application errors.',
      evidenceSufficiency: 'SUFFICIENT',
      observedEvidence: [
        '14:00:01Z WARN Canary probe returned temporary timeout',
        '14:00:03Z INFO Retry health check returned HTTP 200',
        '14:00:05Z INFO Application health check successful',
        '14:00:10Z INFO No additional application errors observed',
      ],
      evidenceReferences: [`${log.id} (canary-monitor-probe.log, 4 lines)`, 'Incident INC-1005 synthetic telemetry'],
      hypotheses: [
        {
          id: 'HYP-1005-1',
          title: 'Transient Canary Probe Timeout (False-Positive Alert)',
          explanation: 'A brief single-probe timeout triggered an alert, but immediate retry checks returned HTTP 200 with zero application errors.',
          confidenceLabel: 'HIGH',
          confidencePercent: 91,
          confidenceRationale: 'Three consecutive healthy INFO checks immediately follow the single warning.',
          supportingEvidence: [
            'Retry health check returned HTTP 200',
            'Application health check successful',
            'No additional application errors observed',
          ],
          contradictingEvidence: ['Single temporary timeout at 14:00:01Z'],
          affectedComponents: ['Application'],
          contributingFactors: ['Single-sample probe alert threshold without retry debounce'],
          additionalEvidenceNeeded: [],
        },
      ],
      primaryRootCause: 'Transient Canary Probe Timeout (False-Positive Alert)',
      rootCauseExplanation: 'Subsequent retry and application health checks confirm HTTP 200 OK; performing a service restart would be unnecessary and disruptive.',
      confidenceEstimate: '91% (High engineering estimate — corroborated by consecutive HTTP 200 checks)',
      supportingEvidence: ['Retry health check returned HTTP 200', 'No additional application errors observed'],
      contradictingEvidence: ['One transient probe warning at 14:00:01Z'],
      missingInformation: [],
      recommendedDiagnosticSteps: ['Monitor probe hysteresis threshold and close incident cleanly without service restart'],
      recommendedRecoveryActions: [
        {
          actionType: 'SIMULATED_MONITOR_ONLY',
          actionName: 'Simulated Observation & Safe Incident Closure (No Restart)',
          reason: 'Confirms healthy HTTP 200 status and avoids unnecessary disruptive application restart.',
          riskLevel: 'LOW',
        },
      ],
      implicatedComponents: ['Application'],
      componentProofStatus: {
        User: 'NO_EVIDENCE',
        Application: 'VERIFIED_IMPACTED',
        API: 'NO_EVIDENCE',
        Database: 'NO_EVIDENCE',
        Infrastructure: 'NO_EVIDENCE',
      },
      verificationCriteria: ['canary-monitor & checkout-web remain HTTP 200 HEALTHY without restart'],
      requiresHumanApproval: true,
    },
  };

  const plan1005Base = {
    id: 'PLAN-DEMO-1005',
    incidentId: 'INC-1005',
    investigationId: inv1005.id,
    actionType: 'SIMULATED_MONITOR_ONLY' as const,
    actionName: 'Simulated Observation & Safe Incident Closure (No Restart)',
    actionDescription: 'Monitor canary-monitor probes and confirm healthy HTTP 200 baseline before closing alert without restarting checkout-web.',
    expectedResult: 'Service remains HEALTHY (HTTP 200 OK) with zero service disruption.',
    rationale: 'Evidence confirms a false-positive transient probe timeout; avoiding restart preserves availability.',
    riskLevel: 'LOW' as const,
    requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
    preChecks: ['Verify zero follow-up application errors'],
    postChecks: ['Confirm HTTP 200 OK across simulated canary checks'],
    steps: [
      { order: 1, title: 'Confirm Retry Checks', detail: 'Verify canary-monitor retry returned HTTP 200 OK.' },
      { order: 2, title: 'Close Without Restart', detail: 'Document false-positive classification and preserve running services.' },
    ],
    rollbackRecommendation: 'No runtime change performed; reopen incident if errors recur.',
    approvalRequired: true,
    status: 'EXECUTED' as const,
    createdAt: hoursAgo(48.5),
    updatedAt: hoursAgo(48.2),
  };
  const plan1005Hash = await computePlanHash(plan1005Base);
  const plan1005: RecoveryPlan = { ...plan1005Base, planHash: plan1005Hash };

  const apr1005: ApprovalRecord = {
    id: 'APR-DEMO-1005',
    incidentId: 'INC-1005',
    recoveryPlanId: plan1005.id,
    requestedAction: plan1005.actionName,
    riskLevel: plan1005.riskLevel,
    planHashAtRequest: plan1005Hash,
    status: 'APPROVED',
    requestedBy: 'NEXUS RECOVERY ORCHESTRATOR',
    requestedAt: hoursAgo(48.45),
    expiresAt: hoursAgo(24),
    decidedBy: 'Alex Rivera (Demo SRE Lead)',
    decisionNote: 'Confirmed false-positive monitoring alert; approved monitoring-only closure without restart.',
    decidedAt: hoursAgo(48.35),
  };

  const exe1005: ExecutionRecord = {
    id: 'EXE-DEMO-1005',
    incidentId: 'INC-1005',
    recoveryPlanId: plan1005.id,
    approvalId: 'APR-DEMO-1005',
    actionType: 'SIMULATED_MONITOR_ONLY',
    simulated: true,
    status: 'SUCCESS',
    startedAt: hoursAgo(48.3),
    completedAt: hoursAgo(48.2),
    executionLogs: [
      { timestamp: hoursAgo(48.3), stage: 'APPROVAL_VERIFIED', message: '[SIMULATED] Verified approval APR-DEMO-1005 for monitoring-only closure.', level: 'INFO' },
      { timestamp: hoursAgo(48.25), stage: 'OBSERVATION', message: '[SIMULATED] Confirmed no service restart required; canary-monitor probes stable.', level: 'INFO' },
      { timestamp: hoursAgo(48.2), stage: 'VERIFICATION', message: '[SIMULATED] Independent verification confirmed HTTP 200 OK (HEALTHY).', level: 'SUCCESS' },
    ],
    verification: {
      beforeState: 'canary-monitor reported single transient probe timeout followed by HTTP 200',
      recoveryAction: 'Simulated Observation & Safe Closure (No Restart)',
      afterState: 'Service remains HEALTHY (HTTP 200 OK) without unnecessary restart',
      beforeHttpCode: 200,
      afterHttpCode: 200,
      passed: true,
      outcome: 'VERIFIED',
      summary: 'SIMULATED RECOVERY VERIFIED: Service confirmed healthy without unnecessary restart.',
      verifiedAt: hoursAgo(48.2),
    },
  };

  return {
    incident,
    log,
    investigation: inv1005,
    recoveryPlan: plan1005,
    approval: apr1005,
    execution: exe1005,
    auditLogs: [
      {
        id: 'AUD-DEMO-1005-01',
        incidentId: 'INC-1005',
        eventType: 'INCIDENT_CREATED',
        actor: 'NEXUS MART Synthetic Monitor',
        description: 'Synthetic Scenario E (INC-1005 False-Positive Alert) initialized on canary-monitor.',
        metadata: { severity: 'LOW', service: 'canary-monitor', demo: true },
        createdAt: hoursAgo(49),
      },
      {
        id: 'AUD-DEMO-1005-02',
        incidentId: 'INC-1005',
        eventType: 'INVESTIGATION_COMPLETED',
        actor: 'DETERMINISTIC DEMO ANALYZER',
        description: 'Classified INC-1005 as transient false positive with zero restart needed.',
        metadata: { investigationId: inv1005.id },
        createdAt: hoursAgo(48.6),
      },
      {
        id: 'AUD-DEMO-1005-03',
        incidentId: 'INC-1005',
        eventType: 'APPROVAL_GRANTED',
        actor: 'Alex Rivera (Demo SRE Lead)',
        description: 'Approved monitoring-only verification plan PLAN-DEMO-1005.',
        metadata: { approvalId: 'APR-DEMO-1005' },
        createdAt: hoursAgo(48.35),
      },
      {
        id: 'AUD-DEMO-1005-04',
        incidentId: 'INC-1005',
        eventType: 'VERIFICATION_COMPLETED',
        actor: 'NEXUS VERIFICATION ENGINE',
        description: 'Independent check verified HEALTHY state without restart; INC-1005 marked RESOLVED.',
        metadata: { executionId: 'EXE-DEMO-1005', outcome: 'VERIFIED' },
        createdAt: hoursAgo(48.2),
      },
    ],
  };
}

export async function createDemoSeedBundle(): Promise<SeedBundle> {
  const scenarioIds = ['INC-1001', 'INC-1002', 'INC-1003', 'INC-1004', 'INC-1005'];
  const built = (await Promise.all(scenarioIds.map((id) => buildScenarioBaselineData(id)))).filter(
    (x): x is NonNullable<typeof x> => x !== null
  );

  return {
    seedVersion: SEED_VERSION,
    environmentMode: 'INCIDENT',
    incidents: built.map((b) => b.incident),
    notes: built.map((b) => b.note).filter((n): n is IncidentNote => Boolean(n)),
    logs: built.map((b) => b.log),
    investigations: built.map((b) => b.investigation).filter((i): i is InvestigationRecord => Boolean(i)),
    recoveryPlans: built.map((b) => b.recoveryPlan).filter((p): p is RecoveryPlan => Boolean(p)),
    approvals: built.map((b) => b.approval).filter((a): a is ApprovalRecord => Boolean(a)),
    executions: built.map((b) => b.execution).filter((e): e is ExecutionRecord => Boolean(e)),
    auditLogs: built.flatMap((b) => b.auditLogs),
    systemEvents: [
      {
        id: 'SYS-DEMO-01',
        component: 'NEXUS MART Simulation Runtime',
        severity: 'INFO',
        message: 'Initialized NEXUS MART synthetic enterprise environment with 6 virtual services and 5 demo scenarios.',
        details: { seedVersion: SEED_VERSION, scenarios: scenarioIds },
        createdAt: hoursAgo(1),
      },
    ],
  };
}

const SERVICE_META: Omit<VirtualService, 'healthStatus' | 'metrics' | 'activeIncidentIds'>[] = [
  {
    id: 'checkout-web',
    name: 'checkout-web',
    displayName: 'Checkout Web Application',
    role: 'E-commerce storefront & checkout portal',
    description: 'Customer-facing storefront tier handling cart confirmation, health probes, and payment routing.',
    tier: 'Application',
    upstreamIds: ['customer', 'canary-monitor'],
    downstreamIds: ['billing-worker-02', 'payment-gateway-egress'],
  },
  {
    id: 'billing-worker-02',
    name: 'billing-worker-02',
    displayName: 'Billing Worker Node 02',
    role: 'Billing and payment processing server',
    description: 'Asynchronous compute worker processing invoice aggregation and order billing batches.',
    tier: 'Worker',
    upstreamIds: ['checkout-web'],
    downstreamIds: ['orders-db'],
  },
  {
    id: 'orders-db',
    name: 'orders-db',
    displayName: 'Orders Management Database',
    role: 'Primary PostgreSQL order datastore & pool',
    description: 'Transactional order persistence service managing active lease pools and order state.',
    tier: 'Data',
    upstreamIds: ['billing-worker-02'],
    downstreamIds: [],
  },
  {
    id: 'payment-gateway-egress',
    name: 'payment-gateway-egress',
    displayName: 'Payment Gateway Egress',
    role: 'External settlement gateway connector',
    description: 'mTLS connector establishing outbound handshakes to settlement-gw.internal for payment confirmation.',
    tier: 'Integration',
    upstreamIds: ['checkout-web'],
    downstreamIds: ['egress-nat-proxy'],
  },
  {
    id: 'canary-monitor',
    name: 'canary-monitor',
    displayName: 'Canary Health Monitor',
    role: 'Application health monitoring service',
    description: 'Synthetic monitoring service executing periodic /healthz probes against checkout-web.',
    tier: 'Monitoring',
    upstreamIds: [],
    downstreamIds: ['checkout-web'],
  },
  {
    id: 'egress-nat-proxy',
    name: 'egress-nat-proxy',
    displayName: 'Egress NAT Proxy',
    role: 'Outbound network proxy',
    description: 'Managed outbound network gateway routing encrypted settlement traffic out of demo-staging.',
    tier: 'Network',
    upstreamIds: ['payment-gateway-egress'],
    downstreamIds: [],
  },
];

export function computeEnterpriseSnapshot(params: {
  environmentMode: SimulationEnvironmentMode;
  incidents: Incident[];
  executions: ExecutionRecord[];
  auditLogs: AuditLogRecord[];
}): EnterpriseSnapshot {
  const { environmentMode, incidents, executions } = params;

  const services: VirtualService[] = SERVICE_META.map((meta) => {
    const matchingIncidents = incidents.filter((inc) => inc.affectedService === meta.id);
    const activeIncidents = matchingIncidents.filter(
      (inc) => inc.status !== 'RESOLVED' && inc.status !== 'CLOSED'
    );
    const activeIncidentIds = activeIncidents.map((i) => i.id);

    let healthStatus: ServiceHealthStatus = 'HEALTHY';
    let cpuPercent = 24;
    let memoryPercent = 44;
    let latencyMs = 22;
    let httpCode = 200;
    let poolUsage = '18 / 100 leases (Nominal)';
    let paymentConnectivity = 'CONNECTED (TLS 1.3 OK)';
    let note = 'Simulated nominal baseline state.';

    if (environmentMode === 'NORMAL' || environmentMode === 'RECOVERED') {
      healthStatus = 'HEALTHY';
      note =
        environmentMode === 'RECOVERED'
          ? 'Simulated post-recovery healthy state.'
          : 'Simulated normal operating baseline.';
    } else if (activeIncidents.length > 0) {
      const top = activeIncidents[0];
      const tel = top.syntheticTelemetry;
      if (top.id === 'INC-1001' || (meta.id === 'checkout-web' && top.severity === 'CRITICAL')) {
        healthStatus = tel?.healthStatus || 'UNHEALTHY';
        httpCode = tel?.httpCode ?? 503;
        cpuPercent = tel?.cpuPercent ?? 92;
        memoryPercent = tel?.memoryPercent ?? 78;
        latencyMs = 3040;
        note = `Impacted by ${top.id}: HTTP ${httpCode} on /healthz (synthetic).`;
      } else if (top.id === 'INC-1002' || meta.id === 'billing-worker-02') {
        healthStatus = tel?.healthStatus || 'DEGRADED';
        httpCode = tel?.httpCode ?? 200;
        cpuPercent = tel?.cpuPercent ?? 96;
        memoryPercent = tel?.memoryPercent ?? 62;
        latencyMs = 890;
        note = `Impacted by ${top.id}: CPU ${cpuPercent}% sustained, memory ${memoryPercent}% (synthetic).`;
      } else if (top.id === 'INC-1003' || meta.id === 'orders-db') {
        healthStatus = tel?.healthStatus || 'DEGRADED';
        httpCode = tel?.httpCode ?? 503;
        cpuPercent = tel?.cpuPercent ?? 64;
        memoryPercent = tel?.memoryPercent ?? 74;
        latencyMs = 4800;
        poolUsage = tel?.poolState || 'EXHAUSTED (100 / 100 leases)';
        note = `Impacted by ${top.id}: Connection pool exhausted (synthetic).`;
      } else if (top.id === 'INC-1004' || meta.id === 'payment-gateway-egress') {
        healthStatus = tel?.healthStatus || 'DEGRADED';
        httpCode = tel?.httpCode ?? 504;
        cpuPercent = tel?.cpuPercent ?? 31;
        memoryPercent = tel?.memoryPercent ?? 44;
        latencyMs = 5000;
        paymentConnectivity = tel?.paymentConnectivity || 'DEGRADED (TLS handshake timeout)';
        note = `Impacted by ${top.id}: TLS timeout to settlement-gw.internal (synthetic).`;
      } else {
        healthStatus =
          tel?.healthStatus || (top.severity === 'CRITICAL' ? 'UNHEALTHY' : top.severity === 'HIGH' || top.severity === 'MEDIUM' ? 'DEGRADED' : 'HEALTHY');
        httpCode = tel?.httpCode ?? (healthStatus === 'UNHEALTHY' ? 503 : healthStatus === 'DEGRADED' ? 500 : 200);
        cpuPercent = tel?.cpuPercent ?? (healthStatus === 'HEALTHY' ? 28 : 76);
        memoryPercent = tel?.memoryPercent ?? 58;
        latencyMs = healthStatus === 'HEALTHY' ? 24 : 950;
        note = `Impacted by ${top.id} (${top.severity} ${top.status}).`;
      }
    } else if (matchingIncidents.some((i) => i.status === 'RESOLVED')) {
      const latestExe = executions.find((e) => matchingIncidents.some((m) => m.id === e.incidentId));
      healthStatus = 'HEALTHY';
      httpCode = latestExe?.verification?.afterHttpCode ?? 200;
      note = latestExe
        ? `Verified healthy after ${latestExe.actionType} (${latestExe.id}).`
        : 'Associated scenario resolved and healthy.';
    }

    // Propagate downstream warning to egress-nat-proxy if payment-gateway-egress has active incident in INCIDENT mode
    if (
      meta.id === 'egress-nat-proxy' &&
      environmentMode === 'INCIDENT' &&
      activeIncidents.length === 0 &&
      incidents.some((i) => i.id === 'INC-1004' && i.status !== 'RESOLVED' && i.status !== 'CLOSED')
    ) {
      paymentConnectivity = 'ELEVATED RETRIES (settlement-gw.internal)';
      latencyMs = 420;
      note = 'Upstream payment-gateway-egress experiencing TLS handshake timeouts.';
    }

    return {
      ...meta,
      healthStatus,
      metrics: {
        cpuPercent,
        memoryPercent,
        latencyMs,
        httpCode,
        poolUsage,
        paymentConnectivity,
        note,
      },
      activeIncidentIds,
    };
  });

  // Scenario-timestamped event stream (explicitly synthetic, never faking live external monitors)
  const scenarioStream: SimulationStreamEvent[] = [
    {
      id: 'SIM-EVT-01',
      timestamp: '10:30:01Z',
      service: 'checkout-web',
      severity: environmentMode === 'INCIDENT' ? 'CRITICAL' : 'INFO',
      message:
        environmentMode === 'INCIDENT'
          ? 'Checkout health check failed — HTTP 503 observed on /healthz'
          : 'Checkout health check nominal — HTTP 200 OK',
      incidentId: 'INC-1001',
    },
    {
      id: 'SIM-EVT-02',
      timestamp: '11:00:01Z',
      service: 'billing-worker-02',
      severity: environmentMode === 'INCIDENT' ? 'WARNING' : 'INFO',
      message:
        environmentMode === 'INCIDENT'
          ? 'CPU utilization reached 96% (>95% sustained); billing job processing delayed'
          : 'CPU utilization nominal (<35%); billing queue current',
      incidentId: 'INC-1002',
    },
    {
      id: 'SIM-EVT-03',
      timestamp: '12:00:05Z',
      service: 'orders-db',
      severity: environmentMode === 'INCIDENT' ? 'CRITICAL' : 'INFO',
      message:
        environmentMode === 'INCIDENT'
          ? 'Connection pool exhausted; maximum connection limit reached'
          : 'Connection pool healthy (18/100 active leases)',
      incidentId: 'INC-1003',
    },
    {
      id: 'SIM-EVT-04',
      timestamp: '13:00:01Z',
      service: 'payment-gateway-egress',
      severity: environmentMode === 'INCIDENT' ? 'ERROR' : 'INFO',
      message:
        environmentMode === 'INCIDENT'
          ? 'TLS handshake timeout reaching settlement-gw.internal'
          : 'Outbound mTLS handshake with settlement-gw.internal nominal',
      incidentId: 'INC-1004',
    },
    {
      id: 'SIM-EVT-05',
      timestamp: '14:00:03Z',
      service: 'canary-monitor',
      severity: 'INFO',
      message: 'Retry health check returned HTTP 200; transient probe blip cleared without restart',
      incidentId: 'INC-1005',
    },
  ];

  return {
    simulatedBanner: 'DEMO / SIMULATED ENTERPRISE ENVIRONMENT — ALL SERVICES, METRICS & ACTIONS ARE SYNTHETIC',
    companyName: 'NEXUS MART',
    industry: 'E-commerce',
    environment: 'Demo staging',
    infrastructure: 'Simulated cloud and application services',
    operationalPurpose:
      'Demonstrate how NEXUS AI investigates IT incidents, separates facts from hypotheses, requires human approval, and independently verifies simulated recovery.',
    environmentMode,
    services,
    topology: NEXUS_MART_TOPOLOGY,
    scenarios: NEXUS_MART_SCENARIOS,
    eventStream: scenarioStream,
  };
}
