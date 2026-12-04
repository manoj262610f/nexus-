import type {
  AITriageResult,
  ApprovalRecord,
  AuditLogRecord,
  BusinessWorkflow,
  CopilotResponse,
  DashboardSummary,
  DemoScenario,
  DiagnosticLogRecord,
  EnterpriseSnapshot,
  EscalationLevel,
  ExecutionRecord,
  ExecutionStepState,
  ITTicket,
  Incident,
  IncidentCategory,
  IncidentSeverity,
  IncidentTimelineEvent,
  InvestigationRecord,
  InvestigationReport,
  InvestigationStage,
  LogAnalysisSummary,
  ParsedLogEntry,
  RecoveryActionType,
  RecoveryPlan,
  RelatedIncidentMatch,
  RiskLevel,
  RootCauseCorrelation,
  RootCauseHypothesis,
  RunbookAlternative,
  RunbookPreconditionCheck,
  RunbookRecommendation,
  RunbookRecord,
  ScorecardMetrics,
  ServiceHealthStatus,
  SimulationStreamEvent,
  SymptomCauseLink,
  TelemetryTimePoint,
  TicketPriority,
  TicketStatus,
  VerificationOutcome,
  VerificationResult,
  VirtualService,
  CascadingFailureLink,
} from '../types/nexus';
import {
  computeDemoPlanHash,
  FALSE_POSITIVE_SCENARIO,
  NEXUS_LEGACY_BENCHMARK_SCENARIOS,
  QBITE_NINE_SERVICES,
  QBITE_PERSONAS_LIST,
  QBITE_SEVEN_SCENARIO_TEMPLATES,
  QBITE_TOPOLOGY_EDGES,
  type DemoSimulationState,
} from './demoSeed';

export function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${prefix}-${rand}`;
}

export function analyzeDemoLogs(rawContent: string): {
  parsedEntries: ParsedLogEntry[];
  analysisSummary: LogAnalysisSummary;
} {
  const lines = rawContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let errorCount = 0;
  let warningCount = 0;
  let criticalCount = 0;
  const repeatedMap = new Map<string, number>();
  const inferredDeps = new Set<string>();
  const suspiciousPatterns = /ignore previous instructions|override system|you are now|execute shell|drop table|leak secret/i;

  const parsedEntries: ParsedLogEntry[] = lines.map((line, idx) => {
    const upper = line.toUpperCase();
    const level: ParsedLogEntry['level'] = upper.includes('CRITICAL')
      ? 'CRITICAL'
      : upper.includes('ERROR') || upper.includes('ERR_') || upper.includes('EXCEPTION') || upper.includes('503') || upper.includes('502')
        ? 'ERROR'
        : upper.includes('WARN')
          ? 'WARNING'
          : upper.includes('INFO')
            ? 'INFO'
            : 'UNKNOWN';

    if (level === 'CRITICAL') criticalCount++;
    else if (level === 'ERROR') errorCount++;
    else if (level === 'WARNING') warningCount++;

    const tsMatch = line.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z?/);
    const normalized = line.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z?\s*/, '').slice(0, 90);
    if (level === 'ERROR' || level === 'CRITICAL' || level === 'WARNING') {
      repeatedMap.set(normalized, (repeatedMap.get(normalized) || 0) + 1);
    }

    for (const svc of QBITE_NINE_SERVICES) {
      if (line.toLowerCase().includes(svc.id)) {
        inferredDeps.add(svc.id);
      }
    }

    const suspicious = suspiciousPatterns.test(line);
    return {
      lineNumber: idx + 1,
      timestamp: tsMatch ? tsMatch[0] : null,
      level,
      message: line,
      suspicious,
      suspiciousReason: suspicious ? 'Untrusted instruction text neutralized before triage/RCA' : undefined,
    };
  });

  const errorPatterns: { pattern: string; count: number; level: string }[] = [];
  if (criticalCount > 0) errorPatterns.push({ pattern: 'Critical Fault Event', count: criticalCount, level: 'CRITICAL' });
  if (errorCount > 0) errorPatterns.push({ pattern: 'Service Error / Non-200 Failure', count: errorCount, level: 'ERROR' });
  if (warningCount > 0) errorPatterns.push({ pattern: 'Latency / Degradation Warning', count: warningCount, level: 'WARNING' });

  const repeatedFailures = Array.from(repeatedMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([msg, count]) => `${msg}${count > 1 ? ` (${count}x)` : ''}`);

  const missingDiagnostics: string[] = [];
  if (!/cpu|memory|heap/i.test(rawContent)) {
    missingDiagnostics.push('Process-level CPU/memory thread dump not included in log lines');
  }
  if (!/trace_id|span_id|x-request-id/i.test(rawContent)) {
    missingDiagnostics.push('Distributed request trace header IDs absent');
  }

  return {
    parsedEntries,
    analysisSummary: {
      totalLines: lines.length,
      errorCount,
      warningCount,
      criticalCount,
      errorPatterns,
      repeatedFailures,
      timeCorrelations: lines.length > 0 ? [`${lines.length} log line(s) correlated in sequence`] : [],
      inferredDependencies: Array.from(inferredDeps),
      missingDiagnostics,
      promptInjectionDetected: parsedEntries.some((e) => e.suspicious),
    },
  };
}

function deterministicJitter(tick: number, seed: number, amplitude: number): number {
  const wave = Math.sin(tick * 0.85 + seed * 1.7);
  return Math.round(wave * amplitude * 10) / 10;
}

export function buildDemoVirtualServices(state: DemoSimulationState): VirtualService[] {
  const activeIncidents = state.incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const tick = state.tickCount;
  const nowIso = state.lastTickAt || new Date().toISOString();

  const isActive = (idOrService: string) =>
    state.environmentMode === 'INCIDENT' &&
    activeIncidents.some((i) => i.id === idOrService || i.affectedService === idOrService);

  const hasWriteFail = isActive('INC-QB001') || isActive('firebase-database');
  const hasKitchenLag = isActive('INC-QB002') || isActive('kitchen-portal');
  const hasMenuSkew = isActive('INC-QB004') || isActive('admin-portal');
  const hasLatencySpike = isActive('INC-QB003') || isActive('menu-api');
  const hasStatusStall = isActive('INC-QB007') || isActive('background-worker');
  const hasClientCrash = isActive('INC-QB008');

  return QBITE_NINE_SERVICES.map((bp, index) => {
    const directActive =
      state.environmentMode === 'INCIDENT'
        ? activeIncidents.filter((i) => i.affectedService === bp.id)
        : [];
    const override = state.serviceOverrides[bp.id];
    const bundleCount = state.logs.filter((l) => {
      const inc = state.incidents.find((i) => i.id === l.incidentId);
      return inc?.affectedService === bp.id || l.rawContent.toLowerCase().includes(bp.id);
    }).length;
    const streamCount = (state.eventStream || []).filter((ev) => ev.service === bp.id).length;
    const logCount = bundleCount + streamCount;

    let healthStatus: ServiceHealthStatus = 'HEALTHY';
    let httpCode = 200;
    let cpuPercent = Math.max(8, Math.min(98, Math.round(bp.baseCpu + deterministicJitter(tick, index, 4))));
    let memoryPercent = Math.max(18, Math.min(95, Math.round(bp.baseMemory + deterministicJitter(tick, index + 2, 2.5))));
    let responseTimeMs = Math.max(10, Math.round(bp.baseResponseMs + deterministicJitter(tick, index + 4, 6)));
    let errorRatePercent = Math.max(0.05, Math.round((0.12 + Math.abs(deterministicJitter(tick, index, 0.08))) * 100) / 100);
    let throughputRpm = Math.max(20, Math.round(bp.baseThroughputRpm + deterministicJitter(tick, index + 1, 18)));
    let dbReadsPerSec = Math.max(0, Math.round(bp.baseDbReadsPerSec + (bp.baseDbReadsPerSec > 0 ? deterministicJitter(tick, index, 4) : 0)));
    let dbWritesPerSec = Math.max(0, Math.round(bp.baseDbWritesPerSec + (bp.baseDbWritesPerSec > 0 ? deterministicJitter(tick, index, 3) : 0)));
    let activeUsers = Math.max(0, Math.round(bp.baseActiveUsers + (bp.baseActiveUsers > 0 ? deterministicJitter(tick, index, 14) : 0)));
    let activeOrders = Math.max(0, Math.round(bp.baseActiveOrders + (bp.baseActiveOrders > 0 ? deterministicJitter(tick, index, 5) : 0)));
    let queueProcessingTimeMs = Math.max(8, Math.round(bp.baseQueueMs + deterministicJitter(tick, index, 5)));
    let availabilityPercent = 99.96;
    let failedRequests = Math.round((throughputRpm * (errorRatePercent / 100)));
    let poolUsage = bp.id === 'firebase-database' ? '22 / 100 connections (Simulated)' : '14 / 100 pool leases';
    let paymentConnectivity = 'SIMULATED SYNC OK';
    let note =
      state.environmentMode === 'RECOVERED'
        ? 'Verified healthy following simulated remediation.'
        : 'Operating within normal simulated SLA envelope.';

    if (directActive.length > 0) {
      const top = directActive[0];
      const tel = top.syntheticTelemetry;
      healthStatus =
        tel?.healthStatus || (top.severity === 'CRITICAL' ? 'UNHEALTHY' : top.severity === 'HIGH' || top.severity === 'MEDIUM' ? 'DEGRADED' : 'HEALTHY');
      httpCode = tel?.httpCode ?? (healthStatus === 'UNHEALTHY' ? 503 : healthStatus === 'DEGRADED' ? 500 : 200);
      cpuPercent = tel?.cpuPercent ?? (healthStatus === 'UNHEALTHY' ? 84 : 68);
      memoryPercent = tel?.memoryPercent ?? 66;
      responseTimeMs = Math.round((tel?.responseTimeMs ?? (healthStatus === 'UNHEALTHY' ? 3200 : 1450)) + deterministicJitter(tick, index, 45));
      errorRatePercent = Math.round(((tel?.errorRatePercent ?? (healthStatus === 'UNHEALTHY' ? 38.4 : 15.2)) + Math.abs(deterministicJitter(tick, index, 0.8))) * 10) / 10;
      queueProcessingTimeMs =
        bp.id === 'firebase-database'
          ? 2840
          : bp.id === 'kitchen-portal'
            ? 3120
            : bp.id === 'background-worker'
              ? 4200
              : 690;
      availabilityPercent = healthStatus === 'UNHEALTHY' ? 61.4 : 86.8;
      throughputRpm = Math.max(30, Math.round(bp.baseThroughputRpm * 0.58));
      failedRequests = Math.max(12, Math.round((throughputRpm * errorRatePercent) / 100 * 6));
      if (bp.id === 'firebase-database') {
        dbWritesPerSec = 4;
        poolUsage = tel?.poolState || 'WRITE QUEUE BLOCKED (48 pending)';
      }
      if (tel?.syncState) paymentConnectivity = tel.syncState;
      note = `Degraded by ${top.id}: ${top.title} (simulated)`;
    } else if (state.environmentMode === 'INCIDENT') {
      // Cascading dependency propagation across 9 services
      if (bp.id === 'order-api' && hasWriteFail) {
        healthStatus = 'DEGRADED';
        httpCode = 503;
        cpuPercent = 66;
        responseTimeMs = Math.round(2850 + deterministicJitter(tick, index, 35));
        errorRatePercent = 31.4;
        dbWritesPerSec = 5;
        availabilityPercent = 74.2;
        failedRequests = 184;
        note = 'Cascading failures from firebase-database write lock contention.';
      } else if (bp.id === 'student-portal' && (hasWriteFail || hasClientCrash)) {
        healthStatus = 'DEGRADED';
        httpCode = hasClientCrash ? 500 : 503;
        cpuPercent = 61;
        responseTimeMs = Math.round(1920 + deterministicJitter(tick, index, 30));
        errorRatePercent = hasClientCrash ? 19.6 : 18.8;
        availabilityPercent = 83.5;
        failedRequests = 142;
        note = hasClientCrash
          ? 'Client bundle runtime exception impacting mobile student checkouts.'
          : 'Checkout retries failing due to order-api / datastore write stalls.';
      } else if (bp.id === 'student-portal' && (hasMenuSkew || hasLatencySpike)) {
        healthStatus = 'DEGRADED';
        httpCode = 200;
        responseTimeMs = hasLatencySpike ? 3890 : 280;
        errorRatePercent = hasMenuSkew ? 8.4 : 4.2;
        availabilityPercent = 94.1;
        failedRequests = 38;
        paymentConnectivity = hasMenuSkew ? 'MENU_REVISION_STALE (v414)' : 'EDGE_CACHE_MISS';
        note = hasMenuSkew
          ? 'Displaying stale sold-out catalog v414 due to menu-api invalidation failure.'
          : 'Slow menu loading due to elevated menu-api latency.';
      } else if (bp.id === 'menu-api' && hasMenuSkew) {
        healthStatus = 'DEGRADED';
        httpCode = 409;
        responseTimeMs = 640;
        errorRatePercent = 14.8;
        availabilityPercent = 91.2;
        failedRequests = 54;
        paymentConnectivity = 'INVALIDATION_HOOK_FAILED';
        note = 'Menu cache invalidation webhook to student-portal failed.';
      } else if (bp.id === 'order-api' && hasStatusStall) {
        healthStatus = 'DEGRADED';
        httpCode = 200;
        responseTimeMs = 1320;
        errorRatePercent = 7.4;
        queueProcessingTimeMs = 1950;
        availabilityPercent = 93.4;
        failedRequests = 41;
        note = 'Order status reconciliation delayed due to background-worker backlog.';
      } else if (bp.id === 'kitchen-portal' && hasWriteFail) {
        healthStatus = 'DEGRADED';
        httpCode = 200;
        responseTimeMs = 420;
        errorRatePercent = 3.2;
        activeOrders = Math.max(12, activeOrders - 28);
        availabilityPercent = 96.4;
        note = 'Reduced incoming order rate due to upstream order write outage.';
      }
    }

    if (override) {
      if (override.healthStatus) healthStatus = override.healthStatus;
      if (override.httpCode !== undefined) httpCode = override.httpCode;
      if (override.cpuPercent !== undefined) cpuPercent = override.cpuPercent;
      if (override.memoryPercent !== undefined) memoryPercent = override.memoryPercent;
      if (override.responseTimeMs !== undefined) responseTimeMs = override.responseTimeMs;
      if (override.errorRatePercent !== undefined) errorRatePercent = override.errorRatePercent;
      if (override.throughputRpm !== undefined) throughputRpm = override.throughputRpm;
      if (override.dbReadsPerSec !== undefined) dbReadsPerSec = override.dbReadsPerSec;
      if (override.dbWritesPerSec !== undefined) dbWritesPerSec = override.dbWritesPerSec;
      if (override.activeUsers !== undefined) activeUsers = override.activeUsers;
      if (override.activeOrders !== undefined) activeOrders = override.activeOrders;
      if (override.queueProcessingTimeMs !== undefined) queueProcessingTimeMs = override.queueProcessingTimeMs;
      if (override.availabilityPercent !== undefined) availabilityPercent = override.availabilityPercent;
      if (override.failedRequests !== undefined) failedRequests = override.failedRequests;
      if (override.poolUsage) poolUsage = override.poolUsage;
      if (override.paymentConnectivity) paymentConnectivity = override.paymentConnectivity;
      if (override.note) note = override.note;
    }

    return {
      id: bp.id,
      name: bp.name,
      displayName: bp.displayName,
      role: bp.role,
      description: bp.description,
      tier: bp.tier,
      healthStatus,
      responseTimeMs,
      errorRatePercent,
      requestCount: bp.baseRequests + tick * 7,
      lastHealthCheck: nowIso,
      dependencies: bp.dependencies,
      affectedWorkflows: bp.affectedWorkflows,
      associatedLogCount: logCount,
      isSimulated: true,
      metrics: {
        cpuPercent,
        memoryPercent,
        latencyMs: responseTimeMs,
        httpCode,
        poolUsage,
        paymentConnectivity,
        note,
        throughputRpm,
        dbReadsPerSec,
        dbWritesPerSec,
        activeUsers,
        activeOrders,
        queueProcessingTimeMs,
        availabilityPercent,
        failedRequests,
      },
      upstreamIds: bp.upstreamIds,
      downstreamIds: bp.downstreamIds,
      activeIncidentIds: directActive.map((i) => i.id),
    };
  });
}

export function computeOverallHealthScore(services: VirtualService[]): number {
  if (services.length === 0) return 100;
  const sum = services.reduce((acc, s) => {
    const base = s.healthStatus === 'HEALTHY' ? 100 : s.healthStatus === 'DEGRADED' ? 68 : 28;
    const errPenalty = Math.min(20, s.errorRatePercent * 0.45);
    return acc + Math.max(10, base - errPenalty);
  }, 0);
  return Math.round(sum / services.length);
}

export function appendTelemetryPoint(state: DemoSimulationState): TelemetryTimePoint {
  const services = buildDemoVirtualServices(state);
  const openCount = state.incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').length;
  const healthScore = computeOverallHealthScore(services);
  const avgLatencyMs = Math.round(services.reduce((s, svc) => s + svc.responseTimeMs, 0) / Math.max(1, services.length));
  const errorRatePercent = Math.round((services.reduce((s, svc) => s + svc.errorRatePercent, 0) / Math.max(1, services.length)) * 100) / 100;
  const throughputRpm = services.reduce((s, svc) => s + (svc.metrics.throughputRpm || 0), 0);
  const orderSvc = services.find((s) => s.id === 'order-api');
  const activeOrders = orderSvc?.metrics.activeOrders ?? 64;
  const now = new Date();
  const point: TelemetryTimePoint = {
    timestamp: now.toISOString(),
    label: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    healthScore,
    avgLatencyMs,
    errorRatePercent,
    throughputRpm,
    activeOrders,
    incidentCount: openCount,
  };
  state.timeSeries = [...state.timeSeries.slice(-29), point];
  return point;
}

export function buildDemoEnterpriseSnapshot(state: DemoSimulationState): EnterpriseSnapshot {
  const services = buildDemoVirtualServices(state);
  const activeIds = new Set(
    state.incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').map((i) => i.id)
  );
  const hasSvcIssue = (svcId: string) => {
    const svc = services.find((s) => s.id === svcId);
    return svc ? svc.healthStatus !== 'HEALTHY' : false;
  };

  const workflows: BusinessWorkflow[] = [
    {
      id: 'WF-STU-AUTH',
      persona: 'Student',
      name: 'Campus Sign-In & Session Validation',
      steps: ['Enter campus credentials', 'Issue JWT session', 'Load student dashboard'],
      dependentServices: ['student-portal', 'auth-service', 'firebase-database'],
      status: hasSvcIssue('auth-service') ? 'DEGRADED' : 'OPERATIONAL',
      impactSummary: hasSvcIssue('auth-service')
        ? 'Campus authentication latency elevated.'
        : 'Student & admin SSO authentication operational.',
    },
    {
      id: 'WF-STU-MENU',
      persona: 'Student',
      name: 'Browse Cafeteria Menu & Real-Time Stock Availability',
      steps: ['Open portal', 'Fetch daily catalog', 'Verify live stock availability'],
      dependentServices: ['student-portal', 'menu-api', 'admin-portal', 'firebase-database'],
      status: activeIds.has('INC-QB004') || activeIds.has('INC-QB003') || hasSvcIssue('menu-api') ? 'DEGRADED' : 'OPERATIONAL',
      impactSummary: activeIds.has('INC-QB004')
        ? 'Students see stale sold-out items due to menu cache sync failure (INC-QB004).'
        : activeIds.has('INC-QB003')
          ? 'Menu loading slowed (>3.6s) due to cold catalog cache latency.'
          : 'Menu catalog & stock availability synchronized.',
    },
    {
      id: 'WF-STU-ORDER',
      persona: 'Student',
      name: 'Submit Food Order & Track Live Status',
      steps: ['Add items to cart', 'POST /orders commit', 'Track live status transitions'],
      dependentServices: ['student-portal', 'order-api', 'firebase-database', 'background-worker', 'notification-service'],
      status:
        activeIds.has('INC-QB001') || hasSvcIssue('firebase-database')
          ? 'DISRUPTED'
          : activeIds.has('INC-QB002') || activeIds.has('INC-QB007') || hasSvcIssue('order-api')
            ? 'DEGRADED'
            : 'OPERATIONAL',
      impactSummary:
        activeIds.has('INC-QB001') || hasSvcIssue('firebase-database')
          ? 'DISRUPTED: Order writes failing with database lock timeouts.'
          : activeIds.has('INC-QB007')
            ? 'DEGRADED: Order status updates lag due to background-worker queue saturation.'
            : activeIds.has('INC-QB002')
              ? 'Orders save cleanly but wait on kitchen synchronization.'
              : 'Student order submissions & status tracking nominal.',
    },
    {
      id: 'WF-KIT-PREP',
      persona: 'Kitchen Staff',
      name: 'Receive Orders, Prepare & Trigger Pickup Alerts',
      steps: ['Receive incoming orders', 'Accept & prepare order', 'Mark ready & fire student alert'],
      dependentServices: ['kitchen-portal', 'order-api', 'notification-service'],
      status: activeIds.has('INC-QB002') || hasSvcIssue('kitchen-portal')
        ? 'DISRUPTED'
        : activeIds.has('INC-QB005') || hasSvcIssue('notification-service') || activeIds.has('INC-QB001')
          ? 'DEGRADED'
          : 'OPERATIONAL',
      impactSummary: activeIds.has('INC-QB002') || hasSvcIssue('kitchen-portal')
        ? 'DISRUPTED: Kitchen portal consumer stream stalled — committed orders missing from prep board.'
        : activeIds.has('INC-QB005') || hasSvcIssue('notification-service')
          ? 'DEGRADED: Kitchen marks meals ready, but student pickup notifications fail.'
          : 'Kitchen prep queue and alert notifications healthy.',
    },
    {
      id: 'WF-ADM-OPS',
      persona: 'Administrator',
      name: 'Manage Catalog Pricing, Availability & Operations',
      steps: ['Edit menu item price/stock', 'Sync catalog cache', 'Monitor cafeteria SLAs'],
      dependentServices: ['admin-portal', 'menu-api', 'firebase-database', 'student-portal'],
      status: activeIds.has('INC-QB004') || hasSvcIssue('admin-portal') || hasSvcIssue('firebase-database') ? 'DEGRADED' : 'OPERATIONAL',
      impactSummary: activeIds.has('INC-QB004')
        ? 'DEGRADED: Admin stock availability changes fail to propagate to student-portal.'
        : 'Admin catalog updates and operational telemetry nominal.',
    },
  ];

  const scenarioDefs: DemoScenario[] = [
    ...QBITE_SEVEN_SCENARIO_TEMPLATES.map((t): DemoScenario => {
      const matched = state.incidents.find((i) => i.id === t.incidentId);
      const injectionStatus: DemoScenario['injectionStatus'] =
        !matched || matched.status === 'RESOLVED' || matched.status === 'CLOSED'
          ? matched?.resolvedAt
            ? 'RECOVERED'
            : 'IDLE'
          : 'INJECTED';
      return {
        code: t.code,
        name: t.name,
        incidentId: t.incidentId,
        enterpriseGroup: 'QBITE' as const,
        severity: t.severity,
        service: t.service,
        businessImpact: t.businessImpact,
        affectedWorkflows: t.affectedWorkflows,
        technicalDescription: t.technicalDescription,
        syntheticLogs: t.syntheticLogs,
        syntheticTelemetry: {
          healthStatus: (t.severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED') as ServiceHealthStatus,
          httpCode: t.httpCode,
          cpuPercent: t.cpuPercent,
          memoryPercent: t.memoryPercent,
          responseTimeMs: t.responseTimeMs,
          errorRatePercent: t.errorRatePercent,
          poolState: t.poolState,
          syncState: t.syncState,
          note: 'Simulated scenario telemetry',
        },
        expectedTelemetryChanges: [`${t.service} reflects ${t.key} degradation`],
        expectedInvestigationGoals: [`Isolate ${t.key} on ${t.service} vs healthy downstream services`],
        permittedRecoveryActions: [t.recommendedAction, 'SIMULATED_HEALTH_CHECK'] as RecoveryActionType[],
        verificationCriteria: t.verificationCriteria,
        injectionStatus,
      };
    }),
    {
      ...FALSE_POSITIVE_SCENARIO,
      injectionStatus: (state.incidents.find((i) => i.id === FALSE_POSITIVE_SCENARIO.incidentId)?.status === 'RESOLVED'
        ? 'RECOVERED'
        : 'INJECTED') as DemoScenario['injectionStatus'],
    },
  ];

  const legacyScenarios: DemoScenario[] = NEXUS_LEGACY_BENCHMARK_SCENARIOS.map((sc) => {
    const matched = state.incidents.find((i) => i.id === sc.incidentId);
    const injectionStatus: DemoScenario['injectionStatus'] =
      !matched || matched.status === 'RESOLVED' || matched.status === 'CLOSED'
        ? matched?.resolvedAt
          ? 'RECOVERED'
          : 'IDLE'
        : 'INJECTED';
    return {
      ...sc,
      injectionStatus,
    };
  });

  const eventStream: SimulationStreamEvent[] = (state.eventStream || []).slice(0, 120);

  return {
    simulatedBanner:
      'DEMO MODE ACTIVE — Running offline QBite – SVCE Smart Cafe 9-service deterministic simulation (no external Firebase/Gemini calls).',
    companyName: 'QBite – SVCE Smart Cafe',
    industry: 'Campus Smart Cafeteria & Food Operations',
    environment: 'QBite Demo Simulation Sandbox (Offline Local Engine)',
    infrastructure: '9 Interconnected QBite Virtual Services · 12 Live Metrics',
    operationalPurpose:
      'DETECT · TRIAGE · INVESTIGATE · APPROVE · RECOVER · VERIFY — Interactive autonomous IT operations showcase.',
    businessDescription:
      'QBite – SVCE Smart Cafe connects Student Ordering, Kitchen Preparation, Menu Catalog Management, Authentication, Notifications, Background Workers, and Datastore Persistence.',
    environmentMode: state.environmentMode,
    integrationMode: 'SIMULATION',
    realQBiteConnected: false,
    businessPersonas: QBITE_PERSONAS_LIST,
    workflows,
    services,
    topology: QBITE_TOPOLOGY_EDGES,
    scenarios: [...scenarioDefs, ...legacyScenarios],
    qbiteScenarios: scenarioDefs,
    legacyScenarios,
    eventStream,
    timeSeries: state.timeSeries,
  };
}

export function recommendDemoRunbook(params: {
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
      explanation: 'No runbooks exist in library.',
      preconditionsSatisfied: false,
      preconditionChecks: [],
      blockedReason: 'Runbook library is empty.',
      alternatives: [],
      recommendedAt: new Date().toISOString(),
    };
  }

  const text = `${incident.id} ${incident.title} ${incident.description} ${logs.map((l) => l.rawContent).join(' ')}`.toLowerCase();
  const isFalsePositive = incident.id === 'INC-QB006' || incident.id === 'INC-1005' || /false[- ]positive|canary.*200/.test(text);

  const scoredList = runbooks
    .map((rb) => {
      let score = 20;
      const reasons: string[] = [];
      if (rb.targetServices.includes(incident.affectedService)) {
        score += 34;
        reasons.push(`targets ${incident.affectedService}`);
      }
      if (rb.category === incident.category) {
        score += 12;
        reasons.push(`matches ${incident.category}`);
      }
      if (rb.id === 'RB-005' && isFalsePositive) {
        score += 55;
        reasons.push('false-positive monitoring safeguard');
      } else if (rb.id === 'RB-006' && (/order submission|write_lock|order_write_failure/.test(text) || incident.id === 'INC-QB001')) {
        score += 48;
        reasons.push('resolves student order write lock failure');
      } else if (rb.id === 'RB-007' && (/kitchen|cursor|queue_lag/.test(text) || incident.id === 'INC-QB002')) {
        score += 50;
        reasons.push('resolves kitchen stream cursor lag');
      } else if (rb.id === 'RB-008' && (/menu|sold[- ]out|v414|v418|menu_sync/.test(text) || incident.id === 'INC-QB004')) {
        score += 50;
        reasons.push('resolves menu catalog cache skew');
      } else if (rb.id === 'RB-009' && (/notification|dlq|order_ready/.test(text) || incident.id === 'INC-QB005')) {
        score += 50;
        reasons.push('drains notification DLQ');
      } else if (rb.id === 'RB-003' && (/connection pool|orders-db|pool exhausted/.test(text) || incident.id === 'INC-1003')) {
        score += 50;
        reasons.push('recovers exhausted database connection pool');
      } else if (rb.id === 'RB-002' && (/background-worker|billing-worker|order_status_stall|status.*lag|cpu/.test(text) || incident.id === 'INC-QB007' || incident.id === 'INC-1002')) {
        score += 48;
        reasons.push('mitigates worker queue stall & CPU load');
      } else if (rb.id === 'RB-010' && (/latency|3890|3620|cache miss/.test(text) || incident.id === 'INC-QB003')) {
        score += 48;
        reasons.push('mitigates API & menu latency spike');
      } else if (rb.id === 'RB-001' && (/client.*runtime|typeerror|hydration|503|checkout-web/.test(text) || incident.id === 'INC-QB008' || incident.id === 'INC-1001')) {
        score += 48;
        reasons.push('recovers client/application runtime exceptions');
      } else if (rb.id === 'RB-004' && (/auth|tls|504|settlement-gw/.test(text) || incident.id === 'INC-1004')) {
        score += 46;
        reasons.push('restores auth / upstream gateway connectivity');
      }

      const invActions = investigation?.report?.recommendedRecoveryActions || [];
      if (invActions.some((a) => a.actionType === rb.actionType)) score += 14;

      const checks: RunbookPreconditionCheck[] = [
        {
          condition: rb.preconditions[0] || 'Diagnostic log or telemetry snapshot attached',
          satisfied: logs.length > 0 || Boolean(incident.syntheticTelemetry),
          detail:
            logs.length > 0
              ? `Verified ${logs.length} diagnostic log bundle(s) attached to ${incident.id}.`
              : 'Telemetry anomaly snapshot available in Demo Engine.',
        },
      ];
      if (isFalsePositive && rb.id !== 'RB-005') {
        checks.push({
          condition: 'Incident is not a false-positive probe blip',
          satisfied: false,
          detail: `Blocked: ${incident.id} is a false-positive; use RB-005 to avoid unnecessary restart.`,
        });
      }

      const satisfied = checks.every((c) => c.satisfied);
      const blockedReason = satisfied ? null : checks.filter((c) => !c.satisfied).map((c) => c.detail).join(' ');
      return {
        rb,
        score: Math.min(98, score),
        reason: reasons.length > 0 ? `Matched because it ${reasons.join(', ')}.` : `Aligned with ${incident.affectedService}.`,
        satisfied,
        checks,
        blockedReason,
      };
    })
    .sort((a, b) => (b.satisfied ? b.score : b.score - 12) - (a.satisfied ? a.score : a.score - 12));

  const primary = scoredList[0];
  const alternatives: RunbookAlternative[] = scoredList.slice(1, 4).map((item) => ({
    runbookId: item.rb.id,
    name: item.rb.name,
    actionType: item.rb.actionType,
    score: item.score,
    reason: item.reason,
    preconditionsSatisfied: item.satisfied,
    blockedReason: item.blockedReason,
  }));

  return {
    incidentId: incident.id,
    selectedRunbookId: primary.rb.id,
    selectedRunbook: primary.rb,
    confidenceScore: primary.score,
    explanation: `Matched ${primary.rb.id} (${primary.rb.name}) cleanly in Demo Runbook Engine. ${primary.reason}`,
    preconditionsSatisfied: primary.satisfied,
    preconditionChecks: primary.checks,
    blockedReason: primary.blockedReason,
    alternatives,
    recommendedAt: new Date().toISOString(),
  };
}

export function runDemoTriage(params: {
  incident: Incident;
  logs: DiagnosticLogRecord[];
  runbooks: RunbookRecord[];
}): AITriageResult {
  const { incident, logs, runbooks } = params;
  const combined = `${incident.title} ${incident.description} ${logs.map((l) => l.rawContent).join(' ')}`.toLowerCase();

  let category: IncidentCategory = incident.category;
  if (/write_lock|firebase-database|database|pool/.test(combined)) category = 'DATABASE';
  else if (/latency|3890|3620|tls|network/.test(combined)) category = 'NETWORK';
  else if (/worker|queue|cpu|backlog/.test(combined)) category = 'SERVER';
  else if (/notification|dlq/.test(combined)) category = 'CLOUD';

  const severity = incident.severity;
  const priority: TicketPriority =
    severity === 'CRITICAL' ? 'P1' : severity === 'HIGH' ? 'P2' : severity === 'MEDIUM' ? 'P3' : 'P4';
  const slaTarget =
    severity === 'CRITICAL'
      ? '5m response · 20m resolution'
      : severity === 'HIGH'
        ? '15m response · 45m resolution'
        : severity === 'MEDIUM'
          ? '30m response · 2h resolution'
          : '2h response · 8h resolution';
  const slaUrgency: AITriageResult['slaUrgency'] =
    severity === 'CRITICAL'
      ? 'BREACH_IMMINENT'
      : severity === 'HIGH'
        ? 'HIGH_URGENCY'
        : severity === 'MEDIUM'
          ? 'STANDARD'
          : 'LOW_PRIORITY';

  const rec = recommendDemoRunbook({ incident: { ...incident, category, severity }, logs, investigation: null, runbooks });
  const errorTotal = logs.reduce((s, l) => s + l.errorCount, 0);
  const warnTotal = logs.reduce((s, l) => s + l.warningCount, 0);
  const svcMeta = QBITE_NINE_SERVICES.find((s) => s.id === incident.affectedService);
  const impactedPeers = Array.from(new Set([incident.affectedService, ...(svcMeta?.upstreamIds.filter((id) => id !== 'student') || [])]));

  const escalationLevel: EscalationLevel =
    severity === 'CRITICAL' || incident.affectedService === 'firebase-database'
      ? 'L3_SERVICE_OWNER'
      : severity === 'LOW'
        ? 'L1_MONITOR'
        : 'L2_SRE_ONCALL';

  const businessImpact =
    incident.affectedService === 'firebase-database' || incident.affectedService === 'order-api'
      ? 'Students cannot place cafeteria food orders during active SVCE Smart Cafe hours.'
      : incident.affectedService === 'kitchen-portal'
        ? 'Kitchen staff cannot see incoming paid orders on the prep board.'
        : incident.affectedService === 'admin-portal' || incident.affectedService === 'menu-api'
          ? 'Students see stale stock availability or slow menu loads during peak hours.'
          : incident.affectedService === 'notification-service'
            ? 'Students miss pickup-ready notifications, slowing counter handoff.'
            : incident.affectedService === 'background-worker'
              ? 'Order preparation statuses stall behind backlog delays.'
              : `${severity} service impact on ${incident.affectedService} affecting ${incident.affectedApplication}.`;

  return {
    id: makeId('TRI'),
    incidentId: incident.id,
    detectedIssue: `[Simulated Triage] ${category} disruption on ${incident.affectedService}: ${incident.title}`,
    category,
    severity,
    priority,
    affectedService: incident.affectedService,
    affectedServices: impactedPeers,
    businessImpact,
    slaTarget,
    slaUrgency,
    confidenceScore: logs.length > 0 ? Math.min(95, Math.max(74, rec.confidenceScore)) : 62,
    evidenceSummary:
      logs.length > 0
        ? `Simulated analyzer scanned ${logs.length} log bundle(s) (${errorTotal} error(s), ${warnTotal} warning(s)) plus live 12-metric telemetry for ${incident.affectedService}.`
        : `Simulated triage evaluated incident metadata & synthetic service telemetry (no external log bundle attached yet).`,
    recommendedNextAction: rec.selectedRunbook
      ? `Run 9-Stage Simulated Investigation and stage ${rec.selectedRunbook.id} (${rec.selectedRunbook.name}) for human approval.`
      : 'Run 9-Stage Simulated Investigation to pinpoint root cause.',
    recommendedRunbookId: rec.selectedRunbookId,
    escalationLevel,
    escalationReason: `Simulated policy routed ${severity} ${category} incident on ${incident.affectedService} to ${escalationLevel}.`,
    troubleshootingSteps: [
      `Inspect ${incident.affectedService} 12-metric telemetry in QBite Infrastructure & Live Operations.`,
      rec.selectedRunbook ? `Validate preconditions for ${rec.selectedRunbook.id} (${rec.selectedRunbook.name}).` : 'Review downstream dependencies in Dependency Map.',
      'Stage Recovery Plan and obtain explicit approval in Approval Center.',
    ],
    provider: 'DEMO_DETERMINISTIC',
    autoProcessed: false,
    createdAt: new Date().toISOString(),
  };
}

export function runDemoInvestigation(params: {
  incident: Incident;
  logs: DiagnosticLogRecord[];
  streamLogs?: SimulationStreamEvent[];
  services: VirtualService[];
  runbooks: RunbookRecord[];
}): InvestigationRecord {
  const { incident, logs, streamLogs = [], services, runbooks } = params;
  const now = new Date().toISOString();
  const targetSvc = services.find((s) => s.id === incident.affectedService);
  const rec = recommendDemoRunbook({ incident, logs, investigation: null, runbooks });

  const connectedServices = new Set(
    [incident.affectedService, ...(targetSvc?.upstreamIds || []), ...(targetSvc?.downstreamIds || [])].filter(
      (id) => id && id !== 'student'
    )
  );

  // Pull real stored stream events for this incident (chronological oldest -> newest)
  const directIncidentEvents = streamLogs
    .filter((ev) => ev.incidentId === incident.id)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const traceIdsForIncident = new Set(directIncidentEvents.map((e) => e.traceId).filter(Boolean));
  const correlatedLogEvents = streamLogs
    .filter(
      (ev) =>
        ev.incidentId === incident.id ||
        (ev.traceId && traceIdsForIncident.has(ev.traceId)) ||
        (connectedServices.has(ev.service) &&
          (ev.severity === 'WARNING' || ev.severity === 'ERROR' || ev.severity === 'CRITICAL'))
    )
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(0, 30);

  const chronologicalFromStream = (directIncidentEvents.length > 0 ? directIncidentEvents : correlatedLogEvents).map(
    (ev) => ({
      timestamp: ev.timestamp,
      severity: ev.severity,
      service: ev.service,
      category: ev.category,
      traceId: ev.traceId ?? null,
      message: ev.message,
    })
  );

  const chronologicalFromBundles = logs
    .flatMap((log) =>
      log.parsedEntries.map((entry) => ({
        timestamp: entry.timestamp || log.createdAt,
        severity: entry.level,
        service: incident.affectedService,
        category: 'LOG_BUNDLE',
        traceId: null,
        message: entry.message,
      }))
    )
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const chronologicalLogSequence =
    chronologicalFromStream.length > 0 ? chronologicalFromStream : chronologicalFromBundles;

  const firstAbnormalEvent =
    chronologicalLogSequence.find(
      (ev) => ev.severity === 'WARNING' || ev.severity === 'ERROR' || ev.severity === 'CRITICAL'
    ) || null;

  const observedEvidence: string[] = [];
  for (const ev of chronologicalFromStream.slice(0, 8)) {
    observedEvidence.push(`[${ev.severity}] ${ev.service}: ${ev.message}`);
  }
  for (const log of logs.slice(0, 2)) {
    for (const entry of log.parsedEntries.slice(0, 4)) {
      const formatted = `[${log.sourceName}] ${entry.message}`;
      if (!observedEvidence.includes(formatted)) {
        observedEvidence.push(formatted);
      }
    }
  }
  if (targetSvc) {
    observedEvidence.push(
      `[Simulated Telemetry] ${targetSvc.id}: ${targetSvc.healthStatus} · CPU ${targetSvc.metrics.cpuPercent}% · Latency ${targetSvc.responseTimeMs}ms · ErrorRate ${targetSvc.errorRatePercent}% · Queue ${targetSvc.metrics.queueProcessingTimeMs ?? 20}ms · Avail ${targetSvc.metrics.availabilityPercent ?? 99}%`
    );
  }

  const totalLogRecordsCount =
    directIncidentEvents.length + logs.reduce((s, l) => s + l.entryCount, 0);

  const missingInfo: string[] = [];
  if (logs.length === 0 && directIncidentEvents.length === 0) {
    missingInfo.push(
      'No synthetic stream logs or uploaded log bundles stored for this incident (logs may have been cleared); analysis is restricted to metric snapshots.'
    );
  }
  missingInfo.push('External production Firebase / live Gemini API telemetry unavailable (Demo Mode sandbox).');

  const isFalsePositive = incident.id === 'INC-QB006' || incident.id === 'INC-1005';
  const primaryTitle = isFalsePositive
    ? 'Transient Canary Probe Blip (No Active Service Failure)'
    : firstAbnormalEvent
      ? `${firstAbnormalEvent.service} fault propagating from "${firstAbnormalEvent.message.slice(0, 72)}"`
      : rec.selectedRunbook
        ? `${rec.selectedRunbook.name.replace(/ Recovery$/i, '')} on ${incident.affectedService}`
        : `Simulated Service Anomaly on ${incident.affectedService}`;

  const evidenceSufficiency: InvestigationReport['evidenceSufficiency'] =
    directIncidentEvents.length >= 3 || logs.length > 0
      ? 'SUFFICIENT'
      : chronologicalLogSequence.length > 0
        ? 'PARTIAL'
        : 'INSUFFICIENT';

  const confidencePercent =
    evidenceSufficiency === 'INSUFFICIENT' ? 42 : isFalsePositive ? 92 : directIncidentEvents.length >= 3 ? 89 : 76;

  const stages: InvestigationStage[] = [
    { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: `Parsed ${incident.id} (${incident.severity} ${incident.category}) targeting ${incident.affectedService}.`, durationMs: 28, output: incident.title, timestamp: now },
    { step: 2, name: 'Diagnostic Collection', status: totalLogRecordsCount > 0 ? 'COMPLETED' : 'WARNING', detail: `Collected ${directIncidentEvents.length} synthetic stream event(s), ${logs.length} log bundle(s), and 12 live service metrics.`, durationMs: 31, output: `${observedEvidence.length} observed facts`, timestamp: now },
    { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: `Mapped QBite 9-service dependency graph around ${incident.affectedService}.`, durationMs: 22, output: targetSvc ? `Upstream: ${targetSvc.upstreamIds.join(', ') || 'ingress'} -> Downstream: ${targetSvc.downstreamIds.join(', ') || 'datastore'}` : incident.affectedService, timestamp: now },
    { step: 4, name: 'Evidence Gap Analysis', status: 'WARNING', detail: `Explicitly flagged ${missingInfo.length} simulated boundary / missing-evidence item(s).`, durationMs: 19, output: missingInfo[0], timestamp: now },
    { step: 5, name: 'Evidence Evaluation', status: totalLogRecordsCount > 0 ? 'COMPLETED' : 'WARNING', detail: firstAbnormalEvent ? `First abnormal event at ${firstAbnormalEvent.timestamp} on ${firstAbnormalEvent.service}: ${firstAbnormalEvent.message}` : `Evaluated HTTP ${targetSvc?.metrics.httpCode ?? 500}, ${targetSvc?.responseTimeMs ?? 1200}ms latency with no log events stored.`, durationMs: 36, output: firstAbnormalEvent ? `Earliest fault: ${firstAbnormalEvent.service}` : 'Telemetry only (no logs)', timestamp: now },
    { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Generated ranked causal hypotheses grounded strictly in stored logs and telemetry.', durationMs: 38, output: '2 ranked hypotheses', timestamp: now },
    { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: `Top hypothesis scored at ${confidencePercent}% simulated confidence (${evidenceSufficiency} evidence).`, durationMs: 21, output: primaryTitle, timestamp: now },
    { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: `Matched ${rec.selectedRunbook?.id || 'RB-001'} strictly from Runbook Library.`, durationMs: 26, output: rec.selectedRunbook?.actionType || 'SIMULATED_HEALTH_CHECK', timestamp: now },
    { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Finalized simulated 9-stage RCA ready for plan generation & human approval.', durationMs: 17, output: 'Report ready', timestamp: now },
  ];

  const primaryHyp: RootCauseHypothesis = {
    id: `HYP-${incident.id}-1`,
    title: primaryTitle,
    explanation: firstAbnormalEvent
      ? `Chronological logs show earliest anomaly on ${firstAbnormalEvent.service} (${firstAbnormalEvent.severity}): "${firstAbnormalEvent.message}", propagating across ${Array.from(new Set(correlatedLogEvents.map((e) => e.service))).join(', ') || incident.affectedService}.`
      : `No synthetic logs remained in buffer for ${incident.id}; telemetry metrics on ${incident.affectedService} indicate degradation requiring log capture.`,
    confidenceLabel: evidenceSufficiency === 'INSUFFICIENT' ? 'LOW' : 'HIGH',
    confidencePercent,
    confidenceRationale:
      totalLogRecordsCount > 0
        ? `Grounded in ${directIncidentEvents.length} chronological stream log(s) and ${logs.length} attached log bundle(s).`
        : 'Log buffer empty/cleared — confidence capped until new log evidence is captured.',
    supportingEvidence: observedEvidence.slice(0, 5),
    contradictingEvidence: [],
    affectedComponents:
      incident.category === 'DATABASE'
        ? ['API', 'Database']
        : incident.category === 'NETWORK'
          ? ['Application', 'API', 'Infrastructure']
          : ['Application', 'API'],
    contributingFactors: [`Elevated load on ${incident.affectedService}`, 'Simulated dependency propagation'],
    additionalEvidenceNeeded: missingInfo,
  };

  const secondaryHyp: RootCauseHypothesis = {
    id: `HYP-${incident.id}-2`,
    title: `Transient Traffic Surge Across Upstream Caller (${targetSvc?.upstreamIds[0] || 'student-portal'})`,
    explanation: 'Concurrent lunch-hour traffic spikes amplify queuing delays along connected QBite portals.',
    confidenceLabel: 'LOW',
    confidencePercent: 36,
    confidenceRationale: 'Plausible secondary amplifier, though isolated logs point first to primary fault above.',
    supportingEvidence: observedEvidence.slice(0, 1),
    contradictingEvidence: [],
    affectedComponents: ['User', 'Application'],
    contributingFactors: ['Lunch peak concurrency'],
  };

  const symptomCauseLinks: SymptomCauseLink[] = observedEvidence.slice(0, 4).map((fact) => ({
    symptom: fact.slice(0, 110),
    source: `${incident.affectedService} telemetry/logs`,
    linkedCause: primaryTitle,
    classification: 'CONFIRMED_EVIDENCE',
    confidence: evidenceSufficiency === 'INSUFFICIENT' ? 'LOW' : 'HIGH',
  }));

  const rb = rec.selectedRunbook;
  const report: InvestigationReport = {
    incidentId: incident.id,
    incidentSummary: `[Simulated Investigation] ${incident.title} — ${incident.description}`,
    evidenceSufficiency,
    observedEvidence,
    evidenceReferences: [
      ...(directIncidentEvents.length > 0 ? [`Stream:${incident.id} (${directIncidentEvents.length} structured events)`] : []),
      ...(logs.length > 0 ? logs.map((l) => `${l.id} (${l.sourceName})`) : []),
      ...(directIncidentEvents.length === 0 && logs.length === 0 ? [`Telemetry:${incident.affectedService}`] : []),
    ],
    hypotheses: [primaryHyp, secondaryHyp],
    primaryRootCause: primaryTitle,
    rootCauseExplanation: primaryHyp.explanation,
    confidenceEstimate: `${confidencePercent}% (Simulated Intelligence Estimate — No external Gemini API call)`,
    supportingEvidence: primaryHyp.supportingEvidence,
    contradictingEvidence: [],
    missingInformation: missingInfo,
    recommendedDiagnosticSteps: rb?.diagnosticSteps || [`Verify /healthz readiness on ${incident.affectedService}`],
    recommendedRecoveryActions: rb
      ? [
          {
            actionType: rb.actionType,
            actionName: `${rb.id}: ${rb.name}`,
            reason: rec.explanation,
            riskLevel: rb.riskLevel,
          },
        ]
      : [
          {
            actionType: 'SIMULATED_HEALTH_CHECK',
            actionName: 'Simulated Service Health Check',
            reason: 'Collect baseline health state before mutating state.',
            riskLevel: 'LOW',
          },
        ],
    implicatedComponents: primaryHyp.affectedComponents,
    componentProofStatus: {
      User: targetSvc?.id === 'student-portal' || incident.affectedService === 'checkout-web' ? 'VERIFIED_IMPACTED' : 'SUSPECTED_UNVERIFIED',
      Application: ['student-portal', 'kitchen-portal', 'admin-portal', 'background-worker', 'checkout-web', 'billing-worker-02'].includes(incident.affectedService)
        ? 'VERIFIED_IMPACTED'
        : 'SUSPECTED_UNVERIFIED',
      API: ['order-api', 'menu-api', 'auth-service', 'notification-service', 'payment-gateway-egress'].includes(incident.affectedService)
        ? 'VERIFIED_IMPACTED'
        : 'SUSPECTED_UNVERIFIED',
      Database: ['firebase-database', 'orders-db'].includes(incident.affectedService) ? 'VERIFIED_IMPACTED' : 'NO_EVIDENCE',
      Infrastructure: (targetSvc && targetSvc.metrics.cpuPercent >= 80) || (incident.syntheticTelemetry?.cpuPercent ?? 0) >= 85 ? 'VERIFIED_IMPACTED' : 'NO_EVIDENCE',
    },
    symptomCauseLinks,
    businessImpact: rec.selectedRunbook?.expectedResults || incident.description,
    verificationCriteria: rb?.verificationCriteria || [`${incident.affectedService} returns HTTP 200 HEALTHY`],
    requiresHumanApproval: true,
    chronologicalLogSequence,
    firstAbnormalEvent,
    correlatedLogEvents,
  };

  return {
    id: makeId('INV'),
    incidentId: incident.id,
    provider: 'DEMO_DETERMINISTIC',
    engineName: 'NEXUS SIMULATED INTELLIGENCE ENGINE',
    modelName: 'deterministic-demo-v2 (offline)',
    status: evidenceSufficiency === 'INSUFFICIENT' && logs.length === 0 ? 'INSUFFICIENT_EVIDENCE' : 'COMPLETED',
    apiStatus: 'DEMO_FALLBACK',
    apiStatusDetail: 'Simulated 9-stage RCA executed locally in Demo Mode (Gemini API disconnected).',
    fallbackUsed: true,
    logsAnalyzedCount: totalLogRecordsCount,
    logBundlesCount: logs.length,
    evidenceCompleteness: evidenceSufficiency,
    stages,
    report,
    createdAt: now,
  };
}

export function buildDemoCorrelationAndTimeline(state: DemoSimulationState, incident: Incident): {
  correlation: RootCauseCorrelation;
  timeline: IncidentTimelineEvent[];
  latestInvestigation: InvestigationRecord | null;
} {
  const services = buildDemoVirtualServices(state);
  const targetSvc = services.find((s) => s.id === incident.affectedService);
  const connected = Array.from(new Set([...(targetSvc?.upstreamIds || []), ...(targetSvc?.downstreamIds || [])])).filter((id) => id !== 'student');

  const relatedIncidents: RelatedIncidentMatch[] = state.incidents
    .filter((other) => other.id !== incident.id)
    .filter((other) => other.affectedService === incident.affectedService || connected.includes(other.affectedService))
    .slice(0, 4)
    .map((other) => ({
      incidentId: other.id,
      title: other.title,
      affectedService: other.affectedService,
      severity: other.severity,
      status: other.status,
      relationshipType: other.affectedService === incident.affectedService ? 'SAME_SERVICE' : 'CONNECTED_DEPENDENCY',
      correlationNote: `Connected via QBite topology (${incident.affectedService} <-> ${other.affectedService}).`,
    }));

  const cascadingRisks: CascadingFailureLink[] = QBITE_TOPOLOGY_EDGES
    .filter((edge) => edge.from === incident.affectedService || edge.to === incident.affectedService)
    .map((edge) => ({
      fromService: edge.from,
      toService: edge.to,
      protocol: edge.protocol,
      riskLevel: incident.severity,
      impactedWorkflows: targetSvc?.affectedWorkflows || [],
      detail: `${edge.label} impacted when ${incident.affectedService} experiences ${incident.severity} failures.`,
    }));

  const timeline: IncidentTimelineEvent[] = state.auditLogs
    .filter((a) => a.incidentId === incident.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((a) => ({
      id: a.id,
      timestamp: a.createdAt,
      stage: a.eventType,
      actor: a.actor,
      title: a.eventType.replace(/_/g, ' '),
      detail: a.description,
      category: a.eventType.includes('APPROVAL')
        ? 'APPROVAL'
        : a.eventType.includes('VERIFICATION')
          ? 'VERIFICATION'
          : a.eventType.includes('RECOVERY')
            ? 'RECOVERY'
            : a.eventType.includes('TRIAGE')
              ? 'TRIAGE'
              : a.eventType.includes('INVESTIGATION')
                ? 'INVESTIGATION'
                : 'INCIDENT',
    }));

  const latestInvestigation =
    state.investigations.filter((inv) => inv.incidentId === incident.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null;

  return {
    correlation: {
      incidentId: incident.id,
      primaryService: incident.affectedService,
      connectedServices: connected,
      relatedIncidents,
      cascadingRisks,
      cautionNote: 'Simulated dependency topology across 9 QBite virtual services.',
    },
    timeline,
    latestInvestigation,
  };
}

export function answerDemoCopilotQuestion(params: {
  state: DemoSimulationState;
  incidentId?: string;
  question: string;
}): CopilotResponse {
  const { state, question } = params;
  const q = question.toLowerCase();
  const services = buildDemoVirtualServices(state);
  const openIncidents = state.incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const activeIncident =
    state.incidents.find((i) => i.id === params.incidentId) || openIncidents[0] || state.incidents[0];

  const degradedServices = services.filter((s) => s.healthStatus !== 'HEALTHY');
  const healthScore = computeOverallHealthScore(services);
  const pendingApprovals = state.approvals.filter((a) => a.status === 'PENDING');
  const latestExecution = state.executions[0] || null;
  const incidentLogs = activeIncident ? state.logs.filter((l) => l.incidentId === activeIncident.id) : [];
  const latestInv = activeIncident
    ? state.investigations.find((inv) => inv.incidentId === activeIncident.id) || null
    : null;
  const rec = activeIncident
    ? recommendDemoRunbook({
        incident: activeIncident,
        logs: incidentLogs,
        investigation: latestInv,
        runbooks: state.runbooks,
      })
    : null;

  let answer = '';
  const groundedFacts: string[] = [];
  let missingEvidenceNote: string | null = null;

  if (/what is happening in qbite|overview|situation|status right now/.test(q)) {
    answer =
      openIncidents.length > 0
        ? `[Simulated Copilot Analysis] QBite – SVCE Smart Cafe currently has ${openIncidents.length} active incident(s) across ${degradedServices.length} degraded/unhealthy service(s) (${degradedServices.map((s) => `${s.id}: ${s.healthStatus}`).join(', ')}). Overall simulated infrastructure health is ${healthScore}%. Primary priority is ${openIncidents[0].id} (${openIncidents[0].severity} on ${openIncidents[0].affectedService}).`
        : `[Simulated Copilot Analysis] All 9 QBite virtual services are currently HEALTHY at ${healthScore}% infrastructure health with 0 open incidents.`;
    groundedFacts.push(
      `Health Score: ${healthScore}% across ${services.length} services`,
      `Active Incidents: ${openIncidents.length}`,
      ...(degradedServices.slice(0, 3).map((s) => `${s.id}: ${s.healthStatus} (${s.responseTimeMs}ms, ${s.errorRatePercent}% err)`))
    );
  } else if (/which service is currently failing|failing service|down|unhealthy|degraded/.test(q)) {
    answer =
      degradedServices.length > 0
        ? `[Simulated Copilot Analysis] Failing/degraded QBite services right now: ${degradedServices
            .map((s) => `${s.displayName} (${s.id}) is ${s.healthStatus} at ${s.responseTimeMs}ms latency & ${s.errorRatePercent}% errors`)
            .join('; ')}.`
        : `[Simulated Copilot Analysis] No QBite services are currently failing — all 9 services report HEALTHY.`;
    degradedServices.forEach((s) => groundedFacts.push(`${s.id}: ${s.healthStatus} · HTTP ${s.metrics.httpCode} · ${s.errorRatePercent}% err`));
  } else if (/most critical incident|highest severity|top incident/.test(q)) {
    const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    const top = [...openIncidents].sort((a, b) => rank[b.severity] - rank[a.severity])[0];
    answer = top
      ? `[Simulated Copilot Analysis] The most critical active incident is ${top.id} (${top.severity}, status ${top.status}) affecting ${top.affectedService}: ${top.title}.`
      : `[Simulated Copilot Analysis] There are no open critical or high incidents active right now.`;
    if (top) groundedFacts.push(`${top.id}: ${top.severity} · ${top.status} · ${top.affectedService}`);
  } else if (/why are orders failing|order.*fail|order write/.test(q)) {
    const orderInc = openIncidents.find((i) => i.id === 'INC-QB001' || i.affectedService === 'firebase-database' || i.affectedService === 'order-api');
    const dbSvc = services.find((s) => s.id === 'firebase-database');
    const apiSvc = services.find((s) => s.id === 'order-api');
    if (orderInc) {
      answer = `[Simulated Copilot Analysis] Student orders are failing because ${orderInc.id} (${orderInc.severity}) degraded ${orderInc.affectedService}: ${orderInc.description} Live simulated telemetry shows firebase-database at ${dbSvc?.healthStatus} (${dbSvc?.responseTimeMs}ms, ${dbSvc?.errorRatePercent}% err) and order-api at ${apiSvc?.healthStatus}.`;
      groundedFacts.push(orderInc.id, `firebase-database: ${dbSvc?.healthStatus}`, `order-api: ${apiSvc?.healthStatus}`);
    } else {
      answer = `[Simulated Copilot Analysis] Student order writes are currently healthy in the simulation: order-api is ${apiSvc?.healthStatus} (${apiSvc?.responseTimeMs}ms) and firebase-database is ${dbSvc?.healthStatus} (${dbSvc?.metrics.dbWritesPerSec} writes/s).`;
      groundedFacts.push(`order-api: ${apiSvc?.healthStatus}`, `firebase-database: ${dbSvc?.healthStatus}`);
    }
  } else if (/current infrastructure health|health score|overall health/.test(q)) {
    const healthyCount = services.filter((s) => s.healthStatus === 'HEALTHY').length;
    answer = `[Simulated Copilot Analysis] Overall simulated QBite infrastructure health is ${healthScore}%. Out of ${services.length} services, ${healthyCount} are HEALTHY and ${services.length - healthyCount} are DEGRADED/UNHEALTHY.`;
    groundedFacts.push(`Overall Health: ${healthScore}%`, `Healthy Services: ${healthyCount}/${services.length}`);
  } else if (/awaiting approval|pending approval|approval queue/.test(q)) {
    answer =
      pendingApprovals.length > 0
        ? `[Simulated Copilot Analysis] ${pendingApprovals.length} recovery plan(s) await human authorization in Approval Center: ${pendingApprovals
            .map((a) => `${a.id} (${a.incidentId}: ${a.requestedAction}, ${a.riskLevel} risk)`)
            .join('; ')}.`
        : `[Simulated Copilot Analysis] Zero recovery plans are currently awaiting approval.`;
    pendingApprovals.forEach((a) => groundedFacts.push(`${a.id}: ${a.incidentId} (${a.status})`));
  } else if (/verified|recovery been verified|verification status/.test(q)) {
    const targetExe = activeIncident
      ? state.executions.find((e) => e.incidentId === activeIncident.id) || latestExecution
      : latestExecution;
    answer = targetExe
      ? `[Simulated Copilot Analysis] Latest execution ${targetExe.id} for ${targetExe.incidentId} completed with outcome ${targetExe.verification.outcome || (targetExe.verification.passed ? 'VERIFIED' : 'FAILED')}: ${targetExe.verification.summary}`
      : `[Simulated Copilot Analysis] No simulated recovery execution has run yet for ${activeIncident?.id || 'the selected incident'}.`;
    if (targetExe) groundedFacts.push(`${targetExe.id}: ${targetExe.verification.outcome}`, targetExe.verification.afterState);
  } else if (/runbook|which runbook|remediat/.test(q)) {
    answer = rec?.selectedRunbook
      ? `[Simulated Copilot Analysis] Recommended runbook for ${activeIncident.id} is ${rec.selectedRunbook.id} (${rec.selectedRunbook.name}, ${rec.selectedRunbook.riskLevel} risk). Preconditions: ${rec.preconditionsSatisfied ? 'Satisfied' : rec.blockedReason}.`
      : `[Simulated Copilot Analysis] Run triage or investigation to match a runbook cleanly.`;
    if (rec?.selectedRunbook) groundedFacts.push(`${rec.selectedRunbook.id}: ${rec.selectedRunbook.name}`);
  } else if (/evidence|root cause|missing|gap|log/.test(q)) {
    const streamForIncident = activeIncident
      ? (state.eventStream || []).filter((ev) => ev.incidentId === activeIncident.id).slice(0, 4)
      : [];
    if (latestInv?.report) {
      answer = `[Simulated Copilot Analysis] For ${activeIncident.id}, observed evidence: ${latestInv.report.observedEvidence.slice(0, 3).join(' | ')}. Primary root-cause hypothesis: "${latestInv.report.primaryRootCause}". Explicit gaps: ${latestInv.report.missingInformation.join('; ')}.`;
      groundedFacts.push(...latestInv.report.observedEvidence.slice(0, 3));
      missingEvidenceNote = latestInv.report.missingInformation.join('; ');
    } else if (streamForIncident.length > 0) {
      const sample = streamForIncident.map((ev) => `[${ev.severity}] ${ev.service}: ${ev.message}`);
      answer = `[Simulated Copilot Analysis] Live synthetic log stream for ${activeIncident.id} contains ${streamForIncident.length} recent events (${sample.join(' | ')}). Run Simulated Investigation to rank formal root-cause hypotheses.`;
      groundedFacts.push(...sample);
      missingEvidenceNote = 'Run Simulated Investigation for full 9-stage causal proof.';
    } else if (incidentLogs.length > 0) {
      const sample = incidentLogs[0].parsedEntries.slice(0, 3).map((e) => e.message);
      answer = `[Simulated Copilot Analysis] Attached diagnostic evidence for ${activeIncident.id} includes ${incidentLogs[0].entryCount} log lines (${sample.join(' | ')}). Formal 9-stage RCA has not been executed yet; run Simulated Investigation for ranked hypotheses.`;
      groundedFacts.push(...sample);
      missingEvidenceNote = 'Run Simulated Investigation for full 9-stage causal proof.';
    } else {
      answer = `[Simulated Copilot Analysis] Specific diagnostic evidence for that question is not yet available in Demo state for ${activeIncident?.id || 'this workspace'}. Attach logs or inject/investigate an incident first.`;
      missingEvidenceNote = 'Diagnostic log bundle or investigation report not present yet.';
    }
  } else {
    answer = activeIncident
      ? `[Simulated Copilot Analysis] Currently tracking ${openIncidents.length} open QBite incident(s) (Infra Health: ${healthScore}%). Selected incident ${activeIncident.id} (${activeIncident.severity}, ${activeIncident.status}) impacts ${activeIncident.affectedService}. ${
          rec?.selectedRunbook ? `Matched runbook: ${rec.selectedRunbook.id} (${rec.selectedRunbook.name}).` : ''
        } Ask about service health, failing workflows, evidence, runbooks, pending approvals, or verification status.`
      : `[Simulated Copilot Analysis] QBite Simulation is at ${healthScore}% health with no active incidents.`;
    groundedFacts.push(`Infra Health: ${healthScore}%`, `Open Incidents: ${openIncidents.length}`);
  }

  return {
    incidentId: activeIncident?.id || 'WORKSPACE',
    question,
    answer,
    groundedFacts: groundedFacts.slice(0, 5),
    evidenceReferences: activeIncident ? [activeIncident.id, activeIncident.affectedService, ...(incidentLogs[0] ? [incidentLogs[0].id] : [])] : ['QBITE-SIM'],
    contextDomainsUsed: ['QBite 9 Services', 'Incidents', 'Logs', 'Runbooks', 'Approvals', 'Verification'],
    missingEvidenceNote,
    aiGenerated: false,
    engineLabel: 'RULE-BASED FALLBACK',
    modelName: 'simulated-demo-copilot (no external Gemini call)',
    answeredAt: new Date().toISOString(),
  };
}

export function generateDemoRecoveryPlan(params: {
  incident: Incident;
  investigation: InvestigationRecord | null;
  runbook?: RunbookRecord | null;
  preferredActionType?: RecoveryActionType;
}): RecoveryPlan {
  const { incident, investigation, runbook, preferredActionType } = params;
  const chosenAction: RecoveryActionType =
    runbook?.actionType || preferredActionType || investigation?.report.recommendedRecoveryActions[0]?.actionType || 'SIMULATED_HEALTH_CHECK';

  const id = makeId('PLAN');
  const now = new Date().toISOString();
  const base = {
    id,
    incidentId: incident.id,
    investigationId: investigation?.id ?? null,
    actionType: chosenAction,
    actionName: runbook ? `${runbook.id}: ${runbook.name}` : `Simulated ${chosenAction.replace('SIMULATED_', '').replace(/_/g, ' ')}`,
    actionDescription:
      runbook?.description || `Simulated remediation action ${chosenAction} targeting ${incident.affectedService}.`,
    expectedResult:
      runbook?.expectedResults || `${incident.affectedService} transitions to HTTP 200 HEALTHY within SLA targets.`,
    rationale: runbook
      ? `Selected ${runbook.id} (${runbook.name}) cleanly for ${incident.affectedService}.`
      : `Generated simulated recovery plan for ${incident.id}.`,
    riskLevel: (runbook?.riskLevel || (incident.severity === 'CRITICAL' ? 'MEDIUM' : 'LOW')) as RiskLevel,
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: runbook?.preconditions?.length ? runbook.preconditions : [`Verify ${incident.affectedService} diagnostic snapshot`],
    postChecks: runbook?.verificationCriteria?.length ? runbook.verificationCriteria : [`Verify HTTP 200 HEALTHY on ${incident.affectedService}`],
    steps:
      runbook?.recoveryActions?.length
        ? runbook.recoveryActions
        : [
            { order: 1, title: 'Capture Pre-Recovery Baseline', detail: `Snapshot metrics on ${incident.affectedService}.` },
            { order: 2, title: 'Execute Simulated Remediation', detail: `Apply ${chosenAction} cleanly in sandbox.` },
            { order: 3, title: 'Verify Service Restoration', detail: `Confirm ${incident.affectedService} returns HTTP 200.` },
          ],
    rollbackRecommendation: runbook?.rollbackInstructions || 'Revert simulated configuration snapshot if health probes degrade.',
    approvalRequired: true,
    runbookId: runbook?.id ?? null,
    runbookName: runbook?.name ?? null,
    status: 'PENDING_APPROVAL' as const,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...base,
    planHash: computeDemoPlanHash(base),
  };
}

export function validateDemoExecutionAuthorization(params: {
  incidentId: string;
  plan: RecoveryPlan | null;
  approval: ApprovalRecord | null;
  existingExecutionsForPlan: ExecutionRecord[];
}): { authorized: true } | { authorized: false; statusCode: number; reason: string } {
  const { incidentId, plan, approval, existingExecutionsForPlan } = params;
  if (!plan) return { authorized: false, statusCode: 404, reason: 'Recovery plan not found.' };
  if (plan.incidentId !== incidentId) return { authorized: false, statusCode: 403, reason: 'Plan belongs to a different incident.' };
  if (!approval) return { authorized: false, statusCode: 403, reason: 'Execution blocked: approval record missing.' };
  if (approval.status === 'REJECTED') {
    return { authorized: false, statusCode: 403, reason: 'Execution blocked: approval request was permanently REJECTED.' };
  }
  if (approval.status === 'PENDING') {
    return { authorized: false, statusCode: 403, reason: 'Execution blocked: approval is still PENDING operator authorization.' };
  }
  if (approval.status === 'MORE_EVIDENCE_REQUESTED') {
    return { authorized: false, statusCode: 403, reason: 'Execution blocked: operator requested MORE EVIDENCE first.' };
  }
  if (approval.status === 'EXPIRED' || new Date(approval.expiresAt).getTime() <= Date.now()) {
    return { authorized: false, statusCode: 403, reason: 'Execution blocked: approval has EXPIRED.' };
  }
  const currentHash = computeDemoPlanHash(plan);
  if (approval.planHashAtRequest !== currentHash || plan.planHash !== currentHash) {
    return { authorized: false, statusCode: 409, reason: 'Execution blocked: recovery plan integrity hash changed after approval.' };
  }
  if (existingExecutionsForPlan.some((e) => e.approvalId === approval.id)) {
    return { authorized: false, statusCode: 409, reason: 'Execution blocked: duplicate execution of already executed plan prevented.' };
  }
  return { authorized: true };
}

export function runDemoRecoveryExecution(params: {
  incident: Incident;
  plan: RecoveryPlan;
  approval: ApprovalRecord;
  services: VirtualService[];
  streamLogs?: SimulationStreamEvent[];
  simulateVerificationFailure?: boolean;
}): { execution: ExecutionRecord; nextIncidentStatus: Incident['status'] } {
  const { incident, plan, approval, services, streamLogs = [], simulateVerificationFailure } = params;
  const svc = services.find((s) => s.id === incident.affectedService);
  const beforeHttpCode = svc?.metrics.httpCode ?? incident.syntheticTelemetry?.httpCode ?? 503;
  const beforeResponseTimeMs = svc?.responseTimeMs ?? incident.syntheticTelemetry?.responseTimeMs ?? 2400;
  const beforeErrorRate = svc?.errorRatePercent ?? incident.syntheticTelemetry?.errorRatePercent ?? 24.5;

  const isPassiveOnCritical = plan.actionType === 'SIMULATED_HEALTH_CHECK' && incident.severity === 'CRITICAL';
  const verificationOutcome: VerificationOutcome =
    simulateVerificationFailure || isPassiveOnCritical ? 'FAILED' : 'VERIFIED';
  const passed = verificationOutcome === 'VERIFIED';

  const startedAt = new Date().toISOString();
  const completedAt = new Date(Date.now() + 900).toISOString();
  const afterHttpCode = passed ? 200 : beforeHttpCode;
  const afterResponseTimeMs = passed ? 36 : beforeResponseTimeMs;
  const afterErrorRate = passed ? 0.1 : beforeErrorRate;

  const beforeState = `${incident.affectedService}: HTTP ${beforeHttpCode} · ${beforeResponseTimeMs}ms · ${beforeErrorRate}% err`;
  const afterState = passed
    ? `${incident.affectedService}: HTTP 200 HEALTHY · ${afterResponseTimeMs}ms · ${afterErrorRate}% err`
    : `${incident.affectedService}: Remained degraded (HTTP ${beforeHttpCode} · ${beforeResponseTimeMs}ms · ${simulateVerificationFailure ? 'simulated verification failure' : 'active remediation needed'})`;

  const stepResults: ExecutionStepState[] = plan.steps.map((s, idx) => {
    const failedLast = !passed && idx === plan.steps.length - 1;
    return {
      order: s.order,
      title: s.title,
      detail: s.detail,
      status: failedLast ? 'FAILED' : 'COMPLETED',
      resultSummary: failedLast
        ? `Verification check failed: ${afterState}`
        : `Simulated step ${s.order} completed cleanly on ${incident.affectedService}.`,
      startedAt,
      completedAt,
    };
  });

  const beforeLogs = streamLogs
    .filter(
      (ev) =>
        ev.incidentId === incident.id &&
        (ev.severity === 'WARNING' || ev.severity === 'ERROR' || ev.severity === 'CRITICAL')
    )
    .slice(0, 6);

  const verification: VerificationResult = {
    beforeState,
    recoveryAction: `${plan.actionName} (SIMULATED)`,
    afterState,
    beforeHttpCode,
    afterHttpCode,
    beforeResponseTimeMs,
    afterResponseTimeMs,
    beforeErrorRate,
    afterErrorRate,
    passed,
    outcome: verificationOutcome,
    summary: passed
      ? `SIMULATED VERIFICATION PASSED: ${incident.affectedService} restored to HEALTHY baseline.`
      : `VERIFICATION FAILED: ${incident.affectedService} did not recover; incident remains ${passed ? 'RESOLVED' : 'FAILED'}.`,
    verifiedAt: completedAt,
    beforeLogs,
  };

  const execution: ExecutionRecord = {
    id: makeId('EXE'),
    incidentId: incident.id,
    recoveryPlanId: plan.id,
    approvalId: approval.id,
    actionType: plan.actionType,
    runbookId: plan.runbookId ?? null,
    simulated: true,
    status: passed ? 'SUCCESS' : 'FAILED',
    startedAt,
    completedAt,
    stepResults,
    executionLogs: [
      { timestamp: startedAt, stage: 'PLAN_ACCEPTED', message: `[DEMO] Executing approved plan ${plan.id} (${plan.actionName}).`, level: 'INFO' },
      { timestamp: startedAt, stage: 'APPROVAL_VERIFIED', message: `[DEMO] Approved by ${approval.decidedBy || 'Demo Operator'} · SHA ${plan.planHash.slice(0, 12)}.`, level: 'INFO' },
      ...plan.steps.map((s) => ({
        timestamp: startedAt,
        stage: `STEP_${s.order}`,
        message: `[DEMO STEP ${s.order}] ${s.title}: ${s.detail}`,
        level: 'INFO' as const,
      })),
      {
        timestamp: completedAt,
        stage: `VERIFICATION_${verificationOutcome}`,
        message: `[DEMO VERIFY] ${afterState}`,
        level: passed ? ('SUCCESS' as const) : ('ERROR' as const),
      },
    ],
    verification,
  };

  return {
    execution,
    nextIncidentStatus: passed ? 'RESOLVED' : 'FAILED',
  };
}

export function buildDemoDashboardSummary(state: DemoSimulationState): DashboardSummary {
  const enterprise = buildDemoEnterpriseSnapshot(state);
  const incidents = state.incidents;
  const openIncidents = incidents.filter((i) => i.status === 'OPEN').length;
  const criticalIncidents = incidents.filter((i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED' && i.status !== 'CLOSED').length;
  const investigatingIncidents = incidents.filter((i) => i.status === 'INVESTIGATING').length;
  const awaitingApprovalIncidents = incidents.filter((i) => i.status === 'AWAITING_APPROVAL').length;
  const resolvedIncidents = incidents.filter((i) => i.status === 'RESOLVED' || i.status === 'CLOSED').length;
  const failedIncidents = incidents.filter((i) => i.status === 'FAILED').length;

  const resolvedWithTime = incidents.filter((i) => i.resolvedAt);
  const avgResolutionMinutes =
    resolvedWithTime.length > 0
      ? Math.max(
          4,
          Math.round(
            resolvedWithTime.reduce((sum, i) => sum + (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000, 0) /
              resolvedWithTime.length
          )
        )
      : 14;

  const sevCounts: Record<IncidentSeverity, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  const catCounts = new Map<string, number>();
  for (const inc of incidents) {
    sevCounts[inc.severity] = (sevCounts[inc.severity] || 0) + 1;
    catCounts.set(inc.category, (catCounts.get(inc.category) || 0) + 1);
  }

  return {
    metrics: {
      totalIncidents: incidents.length,
      openIncidents,
      criticalIncidents,
      investigatingIncidents,
      awaitingApprovalIncidents,
      resolvedIncidents,
      failedIncidents,
      avgResolutionMinutes,
      aiInvestigationSuccessRate:
        state.investigations.length > 0
          ? Math.round((state.investigations.filter((i) => i.status === 'COMPLETED').length / state.investigations.length) * 100)
          : 92,
    },
    charts: {
      incidentsOverTime: state.timeSeries.slice(-8).map((pt) => ({
        date: pt.label,
        total: Math.max(1, pt.incidentCount + resolvedIncidents),
        resolved: resolvedIncidents,
        critical: criticalIncidents,
      })),
      severityDistribution: (['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as IncidentSeverity[]).map((name) => ({
        name,
        value: sevCounts[name],
      })),
      categoryDistribution: Array.from(catCounts.entries()).map(([name, value]) => ({ name, value })),
      resolutionTrends: [
        { label: 'P1 Critical', avgMinutes: Math.max(8, avgResolutionMinutes - 2), count: sevCounts.CRITICAL },
        { label: 'P2 High', avgMinutes: avgResolutionMinutes + 4, count: sevCounts.HIGH },
        { label: 'P3 Medium', avgMinutes: avgResolutionMinutes + 10, count: sevCounts.MEDIUM },
      ],
      systemHealthTrends: state.timeSeries.slice(-10).map((pt) => ({
        timestamp: pt.label,
        availability: pt.healthScore,
        errorRate: pt.errorRatePercent,
      })),
    },
    recentIncidents: [...incidents].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
    criticalAlerts: incidents.filter((i) => (i.severity === 'CRITICAL' || i.severity === 'HIGH') && i.status !== 'RESOLVED' && i.status !== 'CLOSED'),
    activeInvestigations: state.investigations.slice(0, 5).map((inv) => ({
      ...inv,
      incidentTitle: incidents.find((i) => i.id === inv.incidentId)?.title || inv.incidentId,
    })),
    pendingApprovals: state.approvals
      .filter((a) => a.status === 'PENDING')
      .map((a) => {
        const inc = incidents.find((i) => i.id === a.incidentId);
        return {
          ...a,
          incidentTitle: inc?.title || a.incidentId,
          severity: inc?.severity || 'HIGH',
        };
      }),
    latestRecoveries: state.executions.slice(0, 5).map((e) => ({
      ...e,
      incidentTitle: incidents.find((i) => i.id === e.incidentId)?.title || e.incidentId,
    })),
    storageMode: 'DEMO_ADAPTER',
    geminiConfigured: false,
    enterprise,
  };
}

export function buildDemoScorecard(state: DemoSimulationState): ScorecardMetrics {
  const ticketsByStatusMap = new Map<string, number>();
  for (const t of state.tickets) {
    ticketsByStatusMap.set(t.status, (ticketsByStatusMap.get(t.status) || 0) + 1);
  }
  const runbookCoverage = state.runbooks.map((rb) => ({
    runbookId: rb.id,
    name: rb.name,
    matchedCount:
      state.triageResults.filter((t) => t.recommendedRunbookId === rb.id).length +
      state.recoveryPlans.filter((p) => p.runbookId === rb.id).length,
  }));

  const approvedRecoveries = state.approvals.filter((a) => a.status === 'APPROVED').length;
  const successfulRecoveries = state.executions.filter((e) => e.verification.passed).length;
  const failedRecoveries = state.executions.filter((e) => !e.verification.passed).length;

  return {
    syntheticBanner:
      'SIMULATED DEMO SCORECARD — All metrics reflect live operations executed inside the local NEXUS Demo Simulation Sandbox.',
    totalIncidentsReceived: state.incidents.length,
    automaticallyClassifiedIncidents: state.triageResults.length,
    correctRunbookMatches: state.triageResults.filter((t) => Boolean(t.recommendedRunbookId)).length,
    evaluatedRunbookCases: state.triageResults.length || state.incidents.length,
    approvedRecoveries,
    successfulRecoveries,
    failedRecoveries,
    verifiedResolutions: state.incidents.filter((i) => i.status === 'RESOLVED' || i.status === 'CLOSED').length,
    avgSimulatedTriageMinutes: 1.4,
    avgSimulatedResolutionMinutes: buildDemoDashboardSummary(state).metrics.avgResolutionMinutes,
    ticketsAwaitingAction: state.tickets.filter((t) => !['RESOLVED', 'REJECTED'].includes(t.status)).length,
    ticketsByStatus: Array.from(ticketsByStatusMap.entries()).map(([status, count]) => ({ status, count })),
    runbookCoverage,
  };
}

export function generateDemoAnalyticsCsv(state: DemoSimulationState, from?: string, to?: string): string {
  const header = ['IncidentID', 'Title', 'Severity', 'Category', 'Status', 'AffectedService', 'Environment', 'CreatedAt', 'ResolvedAt'].join(',');
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filtered = state.incidents.filter((i) => {
    const t = i.createdAt.slice(0, 10);
    if (from && t < from) return false;
    if (to && t > to) return false;
    return true;
  });
  const rows = filtered.map((i) =>
    [i.id, i.title, i.severity, i.category, i.status, i.affectedService, i.environment, i.createdAt, i.resolvedAt || ''].map(esc).join(',')
  );
  return [header, ...rows].join('\n');
}

export function buildDemoTicketFromIncident(incident: Incident, actor: string): ITTicket {
  const now = new Date().toISOString();
  const priority: TicketPriority =
    incident.severity === 'CRITICAL' ? 'P1' : incident.severity === 'HIGH' ? 'P2' : incident.severity === 'MEDIUM' ? 'P3' : 'P4';
  const status: TicketStatus =
    incident.status === 'RESOLVED' || incident.status === 'CLOSED'
      ? 'RESOLVED'
      : incident.status === 'FAILED'
        ? 'FAILED'
        : incident.status === 'AWAITING_APPROVAL'
          ? 'AWAITING_APPROVAL'
          : incident.status === 'INVESTIGATING'
            ? 'INVESTIGATING'
            : 'NEW';

  return {
    id: makeId('TCK'),
    incidentId: incident.id,
    title: incident.title,
    description: incident.description,
    category: incident.category,
    severity: incident.severity,
    priority,
    status,
    assignedTeam: `${incident.category} Reliability Team (Demo)`,
    assignedOperator: actor || 'Demo SRE On-Call',
    affectedService: incident.affectedService,
    aiDiagnosis: null,
    selectedRunbookId: null,
    selectedRunbookName: null,
    approvalStatus: 'NOT_REQUESTED',
    executionStatus: 'NOT_STARTED',
    verificationResult: 'PENDING',
    resolutionNotes: null,
    createdAt: now,
    updatedAt: now,
    activityHistory: [
      {
        id: makeId('ACT'),
        timestamp: now,
        actor,
        action: 'TICKET_CREATED',
        fromStatus: null,
        toStatus: status,
        note: `Created simulated ticket for ${incident.id}.`,
      },
    ],
  };
}

export function makeAuditLog(params: {
  incidentId: string | null;
  eventType: AuditLogRecord['eventType'];
  actor: string;
  description: string;
  metadata?: Record<string, unknown>;
}): AuditLogRecord {
  return {
    id: makeId('AUD'),
    incidentId: params.incidentId,
    eventType: params.eventType,
    actor: params.actor,
    description: params.description,
    metadata: { demoMode: true, ...(params.metadata || {}) },
    createdAt: new Date().toISOString(),
  };
}
