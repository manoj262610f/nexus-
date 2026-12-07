import type {
  AITriageResult,
  ApprovalRecord,
  AuditLogRecord,
  BusinessWorkflow,
  DemoScenario,
  DiagnosticLogRecord,
  EnterpriseSnapshot,
  ExecutionRecord,
  ITTicket,
  Incident,
  IncidentNote,
  IntegrationStatusReport,
  InvestigationRecord,
  QBiteBusinessPersona,
  QBiteIntegrationMode,
  QBiteOperationalEventRecord,
  RecoveryPlan,
  RunbookRecord,
  ServiceDependencyEdge,
  ServiceHealthStatus,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
  SystemEventRecord,
  VirtualService,
} from '../../src/types/nexus';
import { analyzeDiagnosticLogs } from './log-analyzer';
import { PREDEFINED_RUNBOOKS } from './runbook-engine';
import { createTicketForIncident } from './ticket-engine';
import { deterministicTriage } from './triage-engine';
import type { QBiteServiceTelemetryDomain, QBiteMenuItemDomain } from './integration-adapter';

export const SEED_VERSION = 4;

export interface SeedBundle {
  seedVersion: number;
  environmentMode: SimulationEnvironmentMode;
  integrationMode: QBiteIntegrationMode;
  lastIntegrationTest: IntegrationStatusReport['lastTestResult'];
  incidents: Incident[];
  notes: IncidentNote[];
  logs: DiagnosticLogRecord[];
  investigations: InvestigationRecord[];
  recoveryPlans: RecoveryPlan[];
  approvals: ApprovalRecord[];
  executions: ExecutionRecord[];
  auditLogs: AuditLogRecord[];
  systemEvents: SystemEventRecord[];
  runbooks: RunbookRecord[];
  triageResults: AITriageResult[];
  tickets: ITTicket[];
  qbiteEvents?: QBiteOperationalEventRecord[];
}

export const QBITE_TOPOLOGY: ServiceDependencyEdge[] = [
  { from: 'student', to: 'student-portal', label: 'Campus Web & Mobile Traffic', protocol: 'HTTPS / Auth Session' },
  { from: 'student-portal', to: 'order-api', label: 'Menu Fetch & Order Submission', protocol: 'REST JSON / HTTPS' },
  { from: 'order-api', to: 'firebase-database', label: 'Simulated Order & User Persistence', protocol: 'Simulated DB Write/Read' },
  { from: 'order-api', to: 'kitchen-portal', label: 'Incoming Order Dispatch Stream', protocol: 'Event Stream / Queue' },
  { from: 'kitchen-portal', to: 'notification-service', label: 'Order Accepted & Ready Alerts', protocol: 'Async Webhook / Queue' },
  { from: 'admin-portal', to: 'firebase-database', label: 'Menu, Pricing & Stock Updates', protocol: 'Simulated DB Write' },
  { from: 'admin-portal', to: 'student-portal', label: 'Menu Synchronization & Cache Invalidation', protocol: 'Cache Sync / PubSub' },
];

export const NEXUS_MART_TOPOLOGY: ServiceDependencyEdge[] = [
  { from: 'customer', to: 'checkout-web', label: 'HTTPS Storefront Traffic', protocol: 'HTTPS / TLS 1.3' },
  { from: 'checkout-web', to: 'billing-worker-02', label: 'Async Billing & Invoice Queue', protocol: 'gRPC / Queue' },
  { from: 'billing-worker-02', to: 'orders-db', label: 'Order & Ledger Persistence', protocol: 'PostgreSQL / TCP 5432' },
  { from: 'checkout-web', to: 'payment-gateway-egress', label: 'Settlement Authorization', protocol: 'HTTPS / mTLS' },
  { from: 'payment-gateway-egress', to: 'egress-nat-proxy', label: 'Outbound Egress Routing', protocol: 'NAT / TLS 1.3' },
  { from: 'canary-monitor', to: 'checkout-web', label: 'Synthetic /healthz Probes', protocol: 'HTTP Probe' },
];

export const QBITE_PERSONAS: QBiteBusinessPersona[] = [
  {
    persona: 'Student',
    summary: 'Campus diners using student-portal on web/mobile during peak cafeteria breaks.',
    workflows: [
      'Sign in with campus account',
      'Browse daily cafeteria food menu',
      'View real-time item availability',
      'Place cafeteria food order',
      'Check live order status',
      'View personal order history',
    ],
  },
  {
    persona: 'Kitchen Staff',
    summary: 'SVCE Smart Cafe kitchen operators managing preparation queues and order readiness.',
    workflows: [
      'Receive incoming student orders',
      'Accept or reject incoming orders',
      'Update order preparation status',
      'Mark orders ready for pickup',
    ],
  },
  {
    persona: 'Administrator',
    summary: 'Cafeteria managers overseeing catalog pricing, stock availability, and operations.',
    workflows: [
      'Manage menu catalog items',
      'Update menu item prices',
      'Change item availability (in-stock / sold out)',
      'Manage active cafeteria orders',
      'Monitor overall cafeteria operations',
    ],
  },
];

export const QBITE_SCENARIOS: DemoScenario[] = [
  {
    code: 'QBITE-01',
    name: 'Student Order Submission Failure',
    incidentId: 'INC-QB001',
    enterpriseGroup: 'QBITE',
    severity: 'CRITICAL',
    service: 'firebase-database',
    businessImpact: 'Students cannot submit cafeteria orders at SVCE Smart Cafe during peak lunch service.',
    affectedWorkflows: ['Student: Place Order', 'Kitchen: Receive Incoming Orders'],
    technicalDescription:
      'Simulated database write failure on firebase-database rejects order persistence calls from order-api with write timeout / permission-lock errors.',
    syntheticLogs: [
      '2026-12-03T11:15:01Z ERROR [order-api] POST /orders rejected for student S-2041: upstream write error',
      '2026-12-03T11:15:03Z CRITICAL [firebase-database] Simulated write commit failed: WRITE_LOCK_TIMEOUT on orders ledger',
      '2026-12-03T11:15:06Z ERROR [order-api] Transaction rollback: HTTP 503 returned to student-portal checkout',
      '2026-12-03T11:15:09Z WARN [student-portal] Order placement retry failed after 3 attempts (503 Service Unavailable)',
      '2026-12-03T11:15:12Z ERROR [firebase-database] Write connection queue saturated (48 pending writes)',
    ],
    syntheticTelemetry: {
      healthStatus: 'UNHEALTHY',
      httpCode: 503,
      cpuPercent: 79,
      memoryPercent: 72,
      responseTimeMs: 3420,
      errorRatePercent: 42.5,
      requestCount: 1480,
      latencyStatus: 'critical write stall',
      poolState: 'WRITE QUEUE BLOCKED (48 pending)',
      note: 'Synthetic QBite telemetry (real Firebase not connected)',
    },
    expectedTelemetryChanges: [
      'firebase-database transitions to UNHEALTHY (HTTP 503, ~3420ms latency, 42.5% error rate)',
      'order-api and student-portal reflect degraded checkout workflow availability',
    ],
    expectedInvestigationGoals: [
      'Identify database write timeout failures separating persistence failure from student portal UI',
      'Correlate order-api HTTP 503 responses to firebase-database write queue saturation',
      'Flag missing write-lock contention profiler trace and recent rule/quota changelog',
    ],
    permittedRecoveryActions: ['SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Simulated student order write probe persists cleanly (HTTP 200) and firebase-database returns HEALTHY.',
  },
  {
    code: 'QBITE-02',
    name: 'Kitchen Order Synchronization Failure',
    incidentId: 'INC-QB002',
    enterpriseGroup: 'QBITE',
    severity: 'HIGH',
    service: 'kitchen-portal',
    businessImpact: 'Student orders succeed and save to database, but never appear on the Kitchen Portal display.',
    affectedWorkflows: ['Kitchen: Receive Incoming Orders', 'Student: Check Order Status'],
    technicalDescription:
      'order-api persists student orders to firebase-database, but kitchen-portal listener stalls due to stale consumer cursor / queue desynchronization.',
    syntheticLogs: [
      '2026-12-03T11:25:01Z INFO [order-api] Order QB-8841 persisted successfully to simulated datastore (HTTP 201)',
      '2026-12-03T11:25:04Z WARN [order-api] Dispatch event to kitchen-portal unacknowledged after 3000ms',
      '2026-12-03T11:25:08Z ERROR [kitchen-portal] Incoming order stream stalled at cursor offset #4092; 14 committed orders missing from kitchen board',
      '2026-12-03T11:25:12Z ERROR [kitchen-portal] Queue subscription heartbeat failed (ERR_SYNC_LAG_EXCEEDED)',
      '2026-12-03T11:25:15Z WARN [student-portal] Student orders remain stuck in PENDING state awaiting kitchen acceptance',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 200,
      cpuPercent: 46,
      memoryPercent: 61,
      responseTimeMs: 1850,
      errorRatePercent: 18.4,
      requestCount: 920,
      latencyStatus: 'sync stream stalled',
      syncState: 'KITCHEN_CURSOR_DESYNC (14 queued)',
      note: 'Synthetic QBite telemetry (real QBite not connected)',
    },
    expectedTelemetryChanges: [
      'kitchen-portal transitions to DEGRADED with 18.4% sync error rate and elevated queue delay',
      'Kitchen staff cannot see newly placed student orders despite DB write success',
    ],
    expectedInvestigationGoals: [
      'Distinguish intact order-api persistence (HTTP 201) from kitchen-portal stream consumer failure',
      'Flag missing consumer-offset replay metrics and WebSocket/listener reconnect logs',
      'Recommend SIMULATED_KITCHEN_RESYNC rather than wiping database state',
    ],
    permittedRecoveryActions: ['SIMULATED_KITCHEN_RESYNC', 'SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Kitchen queue consumer parity verified (0 missing orders) and stream heartbeat HEALTHY.',
  },
  {
    code: 'QBITE-03',
    name: 'Student Portal Performance Degradation',
    incidentId: 'INC-QB003',
    enterpriseGroup: 'QBITE',
    severity: 'MEDIUM',
    service: 'student-portal',
    businessImpact: 'Students experience slow cafeteria menu loading (>3.8s) and sluggish checkout navigation.',
    affectedWorkflows: ['Student: Browse Menu', 'Student: View Availability'],
    technicalDescription:
      'Artificial API response latency on menu fetch endpoints degrades student-portal loading speed without hard 5xx outages.',
    syntheticLogs: [
      '2026-12-03T11:40:02Z WARN [student-portal] Menu page hydration exceeded SLA threshold: 3890ms (target <300ms)',
      '2026-12-03T11:40:06Z WARN [order-api] GET /menu latency spike detected: p95=3620ms under concurrent lunch rush',
      '2026-12-03T11:40:10Z INFO [firebase-database] Menu catalog read capacity nominal (CPU 34%, latency 28ms)',
      '2026-12-03T11:40:14Z WARN [student-portal] Cache miss burst forcing synchronous menu payload assembly per request',
      '2026-12-03T11:40:18Z INFO [student-portal] HTTP requests completing with status 200 but severe latency',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 200,
      cpuPercent: 71,
      memoryPercent: 68,
      responseTimeMs: 3890,
      errorRatePercent: 4.2,
      requestCount: 2340,
      latencyStatus: 'high p95 latency (3890ms)',
      note: 'Synthetic QBite telemetry (real QBite not connected)',
    },
    expectedTelemetryChanges: [
      'student-portal responseTimeMs rises to ~3890ms and healthState becomes DEGRADED',
      'firebase-database remains healthy, isolating issue to API/edge caching & latency',
    ],
    expectedInvestigationGoals: [
      'Identify latency degradation on student-portal/order-api while firebase-database read latency stays 28ms',
      'Avoid blaming database outage without evidence; highlight cache miss & API serialization delay',
      'Flag missing APM flamegraphs and CDN edge cache hit ratios',
    ],
    permittedRecoveryActions: ['SIMULATED_LATENCY_MITIGATION', 'SIMULATED_CACHE_CLEAR', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Simulated menu load latency drops below 250ms with student-portal HEALTHY.',
  },
  {
    code: 'QBITE-04',
    name: 'Menu Synchronization Failure',
    incidentId: 'INC-QB004',
    enterpriseGroup: 'QBITE',
    severity: 'HIGH',
    service: 'admin-portal',
    businessImpact: 'Students order sold-out cafeteria items because student-portal displays stale menu availability.',
    affectedWorkflows: ['Administrator: Change Availability', 'Student: View Availability', 'Student: Place Order'],
    technicalDescription:
      'Administrator marks Paneer Wrap sold out in admin-portal, database updates, but student-portal edge cache fails to invalidate.',
    syntheticLogs: [
      '2026-12-03T12:05:01Z INFO [admin-portal] Admin user M. Nair updated item "Paneer Wrap" availability=false',
      '2026-12-03T12:05:03Z INFO [firebase-database] Menu item catalog revision bumped to v418 (availability=false)',
      '2026-12-03T12:05:05Z ERROR [admin-portal] Cache invalidation webhook to student-portal failed (ERR_SYNC_STALE_VERSION)',
      '2026-12-03T12:05:09Z WARN [student-portal] Serving cached menu revision v414: "Paneer Wrap" still shown as AVAILABLE',
      '2026-12-03T12:05:14Z ERROR [order-api] Rejected 6 student orders referencing sold-out menu revision v414',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 409,
      cpuPercent: 39,
      memoryPercent: 52,
      responseTimeMs: 640,
      errorRatePercent: 14.8,
      requestCount: 780,
      latencyStatus: 'sync mismatch',
      syncState: 'MENU_VERSION_SKEW (v414 vs v418)',
      note: 'Synthetic QBite telemetry (real QBite not connected)',
    },
    expectedTelemetryChanges: [
      'admin-portal -> student-portal sync edge marks DEGRADED with revision skew error',
      'Student order rejections climb due to stale sold-out availability',
    ],
    expectedInvestigationGoals: [
      'Trace divergence between admin-portal/firebase-database (v418) and student-portal cache (v414)',
      'Recommend SIMULATED_MENU_SYNC_REFRESH / cache invalidation with revision parity check',
      'Flag missing pub-sub delivery acknowledgment trace on admin-portal invalidation hook',
    ],
    permittedRecoveryActions: ['SIMULATED_MENU_SYNC_REFRESH', 'SIMULATED_CACHE_CLEAR', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'student-portal menu version matches admin-portal & firebase-database (v418) with zero mismatch.',
  },
  {
    code: 'QBITE-05',
    name: 'Notification Delivery Failure',
    incidentId: 'INC-QB005',
    enterpriseGroup: 'QBITE',
    severity: 'MEDIUM',
    service: 'notification-service',
    businessImpact: 'Students do not receive order confirmation or order-ready alerts, causing pickup counter crowding.',
    affectedWorkflows: ['Kitchen: Mark Ready', 'Student: Check Order Status'],
    technicalDescription:
      'kitchen-portal successfully updates order state to READY, but notification-service fails to dispatch confirmation and pickup alerts.',
    syntheticLogs: [
      '2026-12-03T12:20:01Z INFO [kitchen-portal] Order QB-8852 marked READY by kitchen station K2',
      '2026-12-03T12:20:03Z ERROR [notification-service] Dispatch failed for event ORDER_READY (QB-8852): provider token throttle / timeout',
      '2026-12-03T12:20:07Z ERROR [notification-service] Dead-letter queue depth increased to 31 undelivered student notifications',
      '2026-12-03T12:20:11Z WARN [notification-service] Order confirmation push delivery success rate dropped to 54%',
      '2026-12-03T12:20:15Z INFO [firebase-database] Core order status persisted accurately as READY',
    ],
    syntheticTelemetry: {
      healthStatus: 'DEGRADED',
      httpCode: 502,
      cpuPercent: 51,
      memoryPercent: 59,
      responseTimeMs: 2150,
      errorRatePercent: 46.0,
      requestCount: 640,
      latencyStatus: 'delivery timeouts',
      syncState: 'DLQ_BACKLOG (31 messages)',
      note: 'Synthetic QBite telemetry (real QBite not connected)',
    },
    expectedTelemetryChanges: [
      'notification-service transitions to DEGRADED with 46% delivery error rate and DLQ backlog',
      'kitchen-portal and firebase-database remain healthy, proving isolated notification layer fault',
    ],
    expectedInvestigationGoals: [
      'Verify core order/kitchen pipeline stayed healthy while notification-service failed on dispatch',
      'Recommend SIMULATED_NOTIFICATION_RETRY to drain DLQ without restarting database or portals',
      'Flag missing external push-gateway provider response headers',
    ],
    permittedRecoveryActions: ['SIMULATED_NOTIFICATION_RETRY', 'SIMULATED_CONNECTION_RETRY', 'SIMULATED_HEALTH_CHECK'],
    verificationCriteria: 'Dead-letter queue drained and synthetic student notification probe delivers with HTTP 200.',
  },
  {
    code: 'QBITE-06',
    name: 'False-Positive Monitoring Alert',
    incidentId: 'INC-QB006',
    enterpriseGroup: 'QBITE',
    severity: 'LOW',
    service: 'order-api',
    businessImpact: 'A brief canary probe timeout could unnecessarily trigger a disruptive restart during active lunch hours.',
    affectedWorkflows: ['Administrator: Monitor Operations'],
    technicalDescription:
      'Synthetic canary probe on order-api experienced a single 1s timeout while immediate retry checks returned HTTP 200 OK with zero student impact.',
    syntheticLogs: [
      '2026-12-03T12:35:01Z WARN [canary-probe] Synthetic /healthz probe on order-api timed out once (1002ms)',
      '2026-12-03T12:35:03Z INFO [order-api] Retry health check returned HTTP 200 OK (latency 24ms)',
      '2026-12-03T12:35:05Z INFO [student-portal] Student checkout and menu requests succeeding at 100% rate',
      '2026-12-03T12:35:09Z INFO [order-api] Zero failed orders or DB write errors recorded across QBite services',
    ],
    syntheticTelemetry: {
      healthStatus: 'HEALTHY',
      httpCode: 200,
      cpuPercent: 27,
      memoryPercent: 43,
      responseTimeMs: 24,
      errorRatePercent: 0.1,
      requestCount: 1920,
      latencyStatus: 'nominal (24ms)',
      note: 'Synthetic QBite telemetry (false-positive verification)',
    },
    expectedTelemetryChanges: [
      'All QBite services remain HEALTHY (HTTP 200 OK)',
      'Recovery orchestrator recommends safe observation without service restart',
    ],
    expectedInvestigationGoals: [
      'Identify single transient probe warning vs consecutive HTTP 200 OK checks',
      'Classify as false-positive monitoring alert without active outage',
      'Avoid disruptive restart; recommend SIMULATED_MONITOR_ONLY or SIMULATED_AVAILABILITY_VERIFY',
    ],
    permittedRecoveryActions: ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY'],
    verificationCriteria: 'order-api confirmed HEALTHY (HTTP 200 OK) with zero service restart.',
  },
];

export const NEXUS_MART_SCENARIOS: DemoScenario[] = [
  {
    code: 'SCENARIO A',
    name: 'Checkout Outage',
    incidentId: 'INC-1001',
    enterpriseGroup: 'NEXUS_LEGACY',
    severity: 'CRITICAL',
    service: 'checkout-web',
    businessImpact: 'Customers cannot complete purchases on the NEXUS MART storefront.',
    affectedWorkflows: ['Legacy E-Commerce Storefront Checkout'],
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
    expectedTelemetryChanges: ['checkout-web HTTP 503 UNHEALTHY'],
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
    enterpriseGroup: 'NEXUS_LEGACY',
    severity: 'HIGH',
    service: 'billing-worker-02',
    businessImpact: 'Billing processing and invoice queue reconciliation become delayed.',
    affectedWorkflows: ['Legacy Billing Batch Processing'],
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
    expectedTelemetryChanges: ['billing-worker-02 CPU 96% DEGRADED'],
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
    enterpriseGroup: 'NEXUS_LEGACY',
    severity: 'CRITICAL',
    service: 'orders-db',
    businessImpact: 'Customer orders cannot be processed reliably across NEXUS MART.',
    affectedWorkflows: ['Legacy Order Persistence'],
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
    expectedTelemetryChanges: ['orders-db pool EXHAUSTED (100/100)'],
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
    enterpriseGroup: 'NEXUS_LEGACY',
    severity: 'MEDIUM',
    service: 'payment-gateway-egress',
    businessImpact: 'Customer payment authorization requests are delayed or fail.',
    affectedWorkflows: ['Legacy Payment Settlement'],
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
    expectedTelemetryChanges: ['payment-gateway-egress TLS handshake timeout HTTP 504'],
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
    enterpriseGroup: 'NEXUS_LEGACY',
    severity: 'LOW',
    service: 'canary-monitor',
    businessImpact: 'A temporary monitoring blip may unnecessarily consume engineering time or trigger disruptive restarts.',
    affectedWorkflows: ['Legacy Canary Probe Health'],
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
    expectedTelemetryChanges: ['canary-monitor HEALTHY HTTP 200'],
    expectedInvestigationGoals: [
      'Identify the single temporary probe timeout and subsequent HTTP 200 checks',
      'Conclude transient probe false positive rather than active outage',
      'Avoid unnecessary application restarts; recommend monitoring and appropriate closure',
    ],
    permittedRecoveryActions: ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY'],
    verificationCriteria: 'Service confirmed HEALTHY (HTTP 200) with zero unnecessary service restart.',
  },
];

export const ALL_SCENARIOS: DemoScenario[] = [...QBITE_SCENARIOS, ...NEXUS_MART_SCENARIOS];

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
  scenarioId: string,
  options?: { forceOpenInjected?: boolean }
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
  const s = ALL_SCENARIOS.find((item) => item.incidentId === scenarioId);
  if (!s) return null;

  const isQBite = s.enterpriseGroup === 'QBITE';
  const categoryMap: Record<string, Incident['category']> = {
    'INC-QB001': 'DATABASE',
    'INC-QB002': 'APPLICATION',
    'INC-QB003': 'NETWORK',
    'INC-QB004': 'APPLICATION',
    'INC-QB005': 'CLOUD',
    'INC-QB006': 'APPLICATION',
    'INC-1001': 'APPLICATION',
    'INC-1002': 'SERVER',
    'INC-1003': 'DATABASE',
    'INC-1004': 'NETWORK',
    'INC-1005': 'APPLICATION',
  };

  const initialStatusMap: Record<string, Incident['status']> = {
    'INC-QB001': 'OPEN',
    'INC-QB002': 'INVESTIGATING',
    'INC-QB003': 'RESOLVED',
    'INC-QB004': 'AWAITING_APPROVAL',
    'INC-QB005': 'RESOLVED',
    'INC-QB006': 'RESOLVED',
    'INC-1001': 'RESOLVED',
    'INC-1002': 'RESOLVED',
    'INC-1003': 'AWAITING_APPROVAL',
    'INC-1004': 'RESOLVED',
    'INC-1005': 'RESOLVED',
  };

  const createdOffsets: Record<string, number> = {
    'INC-QB001': 0.8,
    'INC-QB002': 1.9,
    'INC-QB003': 18,
    'INC-QB004': 3.2,
    'INC-QB005': 28,
    'INC-QB006': 36,
    'INC-1001': 52,
    'INC-1002': 60,
    'INC-1003': 72,
    'INC-1004': 84,
    'INC-1005': 96,
  };

  const titleMap: Record<string, string> = {
    'INC-QB001': 'Student order submission failure on firebase-database & order-api',
    'INC-QB002': 'Kitchen order synchronization failure: saved orders missing in kitchen-portal',
    'INC-QB003': 'Student portal performance degradation during lunch menu loading',
    'INC-QB004': 'Menu synchronization failure between admin-portal and student-portal',
    'INC-QB005': 'Order confirmation & ready notification delivery failure',
    'INC-QB006': 'False-positive canary health-check timeout alert on order-api',
    'INC-1001': 'Checkout outage: checkout-web returning HTTP 503 to customers',
    'INC-1002': 'Sustained high CPU (96%) causing billing delays on billing-worker-02',
    'INC-1003': 'Database connection pool exhaustion on orders-db',
    'INC-1004': 'TLS handshake timeout reaching payment-gateway-egress',
    'INC-1005': 'False-positive transient probe alert from canary-monitor',
  };

  const offset = options?.forceOpenInjected ? 0.05 : (createdOffsets[scenarioId] ?? 2);
  const status: Incident['status'] = options?.forceOpenInjected ? 'OPEN' : (initialStatusMap[scenarioId] ?? 'OPEN');
  const rawText = s.syntheticLogs.join('\n');
  const analyzed = analyzeDiagnosticLogs(rawText);

  const incident: Incident = {
    id: s.incidentId,
    title: titleMap[scenarioId] || s.name,
    description: `[${isQBite ? 'QBite Synthetic Scenario' : 'NEXUS MART Benchmark Scenario'}] ${s.technicalDescription} Business impact: ${s.businessImpact}`,
    category: categoryMap[scenarioId] || 'APPLICATION',
    severity: s.severity,
    status,
    affectedApplication: isQBite ? 'QBite – SVCE Smart Cafe' : 'NEXUS MART E-Commerce Platform',
    affectedService: s.service,
    environment: isQBite ? 'qbite-simulation' : 'demo-staging',
    source: `${s.code} Synthetic Monitor`,
    reporter: isQBite ? 'QBite Simulation Telemetry' : 'NEXUS MART Demo Telemetry',
    isDemo: true,
    syntheticTelemetry: s.syntheticTelemetry,
    acknowledgedAt: status === 'OPEN' ? null : hoursAgo(Math.max(0.02, offset - 0.1)),
    resolvedAt: status === 'RESOLVED' ? hoursAgo(Math.max(0.01, offset - 0.4)) : null,
    createdAt: hoursAgo(offset),
    updatedAt: hoursAgo(Math.max(0.01, offset - 0.2)),
  };

  const log: DiagnosticLogRecord = {
    id: `LOG-${s.incidentId}`,
    incidentId: s.incidentId,
    sourceName: `${s.service}-synthetic.log`,
    rawContent: rawText,
    parsedEntries: analyzed.parsedEntries,
    analysisSummary: analyzed.analysisSummary,
    entryCount: analyzed.parsedEntries.length,
    errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
    warningCount: analyzed.analysisSummary.warningCount,
    submittedBy: isQBite ? 'QBite Synthetic Telemetry' : 'NEXUS MART Synthetic Telemetry',
    createdAt: hoursAgo(offset),
  };

  if (options?.forceOpenInjected) {
    return {
      incident,
      log,
      auditLogs: [
        {
          id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          incidentId: s.incidentId,
          eventType: 'QBITE_INCIDENT_INJECTED',
          actor: 'QBite Incident Injection Lab',
          description: `Injected synthetic scenario ${s.incidentId} (${s.name}) affecting ${s.service}.`,
          metadata: { scenarioId: s.incidentId, service: s.service, workflows: s.affectedWorkflows },
          createdAt: new Date().toISOString(),
        },
      ],
    };
  }

  // Seed rich baseline workflow artifacts for key showcase scenarios
  if (scenarioId === 'INC-QB004') {
    const ts = hoursAgo(2.8);
    const invQB4: InvestigationRecord = {
      id: 'INV-DEMO-QB004',
      incidentId: 'INC-QB004',
      provider: 'DEMO_DETERMINISTIC',
      engineName: 'DETERMINISTIC DEMO ANALYZER',
      modelName: 'none (seeded-demo-record)',
      status: 'COMPLETED',
      apiStatus: 'DEMO_FALLBACK',
      apiStatusDetail: 'Seeded baseline investigation for QBite INC-QB004. Run live Gemini AI anytime.',
      fallbackUsed: true,
      logsAnalyzedCount: 5,
      logBundlesCount: 1,
      evidenceCompleteness: 'PARTIAL',
      createdAt: ts,
      stages: [
        { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed QBite menu availability synchronization divergence.', durationMs: 36, inputs: ['Incident metadata'], output: 'HIGH severity menu sync failure', timestamp: ts, evidenceRefs: ['INC-QB004'] },
        { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Ingested 5 synthetic log lines across admin-portal, firebase-database, and student-portal.', durationMs: 32, inputs: ['Log bundle'], output: '2 ERROR, 1 WARN, 2 INFO', timestamp: ts, evidenceRefs: [log.id] },
        { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Mapped admin-portal -> student-portal sync edge & admin-portal -> firebase-database.', durationMs: 24, inputs: ['QBite topology'], output: 'admin-portal -> student-portal', timestamp: ts, evidenceRefs: ['admin-portal', 'student-portal'] },
        { step: 4, name: 'Evidence Gap Analysis', status: 'WARNING', detail: 'Missing edge cache TTL header and webhook delivery retry trace.', durationMs: 22, inputs: ['Log summary'], output: '1 evidence gap noted', timestamp: ts, evidenceRefs: [log.id] },
        { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Verified DB updated to v418 while student-portal serves cached v414.', durationMs: 48, inputs: ['Parsed log lines'], output: 'Version skew v414 vs v418', timestamp: ts, evidenceRefs: [log.id] },
        { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Generated 2 hypotheses covering failed cache invalidation and stale edge TTL.', durationMs: 44, inputs: ['Observed facts'], output: '2 hypotheses generated', timestamp: ts, evidenceRefs: [log.id] },
        { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Ranked admin-portal cache invalidation webhook failure at 86% HIGH confidence.', durationMs: 20, inputs: ['Hypotheses'], output: 'Menu Cache Invalidation Failure', timestamp: ts, evidenceRefs: [log.id] },
        { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Recommended simulated menu synchronization refresh & cache purge.', durationMs: 28, inputs: ['Ranked hypotheses'], output: 'SIMULATED_MENU_SYNC_REFRESH', timestamp: ts, evidenceRefs: ['INC-QB004'] },
        { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Compiled QBite INC-QB004 report for Approval Center.', durationMs: 18, inputs: ['Stage outputs'], output: 'INV-DEMO-QB004 finalized', timestamp: ts, evidenceRefs: ['INC-QB004'] },
      ],
      report: {
        incidentId: 'INC-QB004',
        incidentSummary: 'QBite admin-portal updated "Paneer Wrap" to sold out (v418), but invalidation webhook failed and student-portal continues serving stale revision v414.',
        evidenceSufficiency: 'PARTIAL',
        observedEvidence: s.syntheticLogs,
        evidenceReferences: [`${log.id} (admin-portal-synthetic.log, 5 lines)`, 'Incident INC-QB004 synthetic telemetry'],
        hypotheses: [
          {
            id: 'HYP-QB004-1',
            title: 'Admin-to-Student Cache Invalidation Webhook Failure (Version Skew v414 vs v418)',
            explanation: 'admin-portal persisted v418 to firebase-database, but the invalidation call to student-portal failed (ERR_SYNC_STALE_VERSION).',
            confidenceLabel: 'HIGH',
            confidencePercent: 86,
            confidenceRationale: 'Directly observed across sequential admin-portal info, firebase-database v418 commit, and student-portal v414 cache logs.',
            supportingEvidence: ['firebase-database bumped to v418', 'ERR_SYNC_STALE_VERSION on invalidation webhook', 'student-portal serving v414'],
            contradictingEvidence: [],
            affectedComponents: ['Application', 'API'],
            contributingFactors: ['Failed cache invalidation hook', 'Long stale-while-revalidate menu cache TTL'],
            additionalEvidenceNeeded: ['Webhook retry trace and HTTP response from student-portal invalidation handler'],
          },
          {
            id: 'HYP-QB004-2',
            title: 'Student Portal Client Poll Backoff Delay',
            explanation: 'Client browser sessions may cache menu JSON locally beyond admin stock changes.',
            confidenceLabel: 'LOW',
            confidencePercent: 34,
            confidenceRationale: 'Possible secondary contributor, though server-side ERR_SYNC_STALE_VERSION already explains the stale projection.',
            supportingEvidence: ['Student orders rejected against v414'],
            contradictingEvidence: ['Primary error originates at admin-portal -> student-portal webhook'],
            affectedComponents: ['User', 'Application'],
            contributingFactors: ['Client polling interval'],
            additionalEvidenceNeeded: ['Browser Cache-Control response headers'],
          },
        ],
        primaryRootCause: 'Admin-to-Student Cache Invalidation Webhook Failure (Version Skew v414 vs v418)',
        rootCauseExplanation: 'Database persistence succeeded cleanly, isolating the fault to the admin-portal -> student-portal menu synchronization path.',
        confidenceEstimate: '86% (High engineering estimate — explicit version skew logged)',
        supportingEvidence: ['Menu revision bumped to v418 in DB', 'ERR_SYNC_STALE_VERSION on invalidation hook', 'student-portal serving v414'],
        contradictingEvidence: [],
        missingInformation: ['Exact HTTP response code returned by student-portal invalidation endpoint'],
        recommendedDiagnosticSteps: ['Verify revision parity between firebase-database and student-portal menu cache'],
        recommendedRecoveryActions: [
          {
            actionType: 'SIMULATED_MENU_SYNC_REFRESH',
            actionName: 'Simulated Menu Synchronization & Cache Refresh',
            reason: 'Forces immediate v418 parity between admin-portal, firebase-database, and student-portal.',
            riskLevel: 'LOW',
          },
        ],
        implicatedComponents: ['Application', 'API'],
        componentProofStatus: {
          User: 'SUSPECTED_UNVERIFIED',
          Application: 'VERIFIED_IMPACTED',
          API: 'VERIFIED_IMPACTED',
          Database: 'NO_EVIDENCE',
          Infrastructure: 'NO_EVIDENCE',
        },
        businessImpact: s.businessImpact,
        verificationCriteria: [s.verificationCriteria],
        requiresHumanApproval: true,
      },
    };

    const planQB4Base = {
      id: 'PLAN-DEMO-QB004',
      incidentId: 'INC-QB004',
      investigationId: invQB4.id,
      actionType: 'SIMULATED_MENU_SYNC_REFRESH' as const,
      actionName: 'Simulated Menu Synchronization & Cache Refresh',
      actionDescription: 'Invalidate stale v414 menu cache on student-portal and resync active catalog revision v418 from firebase-database.',
      expectedResult: 'student-portal and admin-portal display matching availability (0 stale rejections).',
      rationale: 'Logs confirm database holds v418 while student-portal serves stale v414 due to failed invalidation.',
      riskLevel: 'LOW' as const,
      requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
      preChecks: ['Verify firebase-database catalog revision v418 is intact'],
      postChecks: ['Confirm student-portal menu hash matches v418', 'Verify zero HTTP 409 sold-out conflicts'],
      steps: [
        { order: 1, title: 'Verify Authoritative Catalog', detail: 'Read v418 availability state from simulated firebase-database.' },
        { order: 2, title: 'Invalidate Stale Menu Cache', detail: 'Purge stale v414 snapshot inside simulated student-portal edge cache.' },
        { order: 3, title: 'Confirm Availability Parity', detail: 'Verify "Paneer Wrap" reports unavailable on student-portal.' },
      ],
      rollbackRecommendation: 'Restore previous catalog snapshot if malformed item schema is detected.',
      approvalRequired: true,
      status: 'PENDING_APPROVAL' as const,
      createdAt: hoursAgo(2.2),
      updatedAt: hoursAgo(2.2),
    };
    const planHash = await computePlanHash(planQB4Base);
    const planQB4: RecoveryPlan = { ...planQB4Base, planHash };
    const aprQB4: ApprovalRecord = {
      id: 'APR-DEMO-QB004',
      incidentId: 'INC-QB004',
      recoveryPlanId: planQB4.id,
      requestedAction: planQB4.actionName,
      riskLevel: planQB4.riskLevel,
      planHashAtRequest: planHash,
      status: 'PENDING',
      requestedBy: 'NEXUS RECOVERY ORCHESTRATOR',
      requestedAt: hoursAgo(2.1),
      expiresAt: hoursFromNow(24),
      decidedBy: null,
      decisionNote: null,
      decidedAt: null,
    };

    return {
      incident,
      log,
      investigation: invQB4,
      recoveryPlan: planQB4,
      approval: aprQB4,
      auditLogs: [
        {
          id: 'AUD-DEMO-QB004-01',
          incidentId: 'INC-QB004',
          eventType: 'INCIDENT_CREATED',
          actor: 'QBite Simulation Telemetry',
          description: 'Injected baseline QBite Scenario QBITE-04 (INC-QB004 Menu Synchronization Failure).',
          metadata: { severity: 'HIGH', service: 'admin-portal', demo: true },
          createdAt: hoursAgo(3.2),
        },
        {
          id: 'AUD-DEMO-QB004-02',
          incidentId: 'INC-QB004',
          eventType: 'APPROVAL_REQUESTED',
          actor: 'NEXUS RECOVERY ORCHESTRATOR',
          description: 'Queued Simulated Menu Synchronization & Cache Refresh for human approval.',
          metadata: { approvalId: aprQB4.id, recoveryPlanId: planQB4.id },
          createdAt: hoursAgo(2.1),
        },
      ],
    };
  }

  if (scenarioId === 'INC-QB006') {
    const ts = hoursAgo(35.5);
    const invQB6: InvestigationRecord = {
      id: 'INV-DEMO-QB006',
      incidentId: 'INC-QB006',
      provider: 'DEMO_DETERMINISTIC',
      engineName: 'DETERMINISTIC DEMO ANALYZER',
      modelName: 'none (seeded-demo-record)',
      status: 'COMPLETED',
      apiStatus: 'DEMO_FALLBACK',
      apiStatusDetail: 'Seeded baseline investigation for INC-QB006 confirming false-positive alert.',
      fallbackUsed: true,
      logsAnalyzedCount: 4,
      logBundlesCount: 1,
      evidenceCompleteness: 'SUFFICIENT',
      createdAt: ts,
      stages: [
        { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed low-severity canary probe timeout on order-api.', durationMs: 28, inputs: ['Incident metadata'], output: 'LOW canary probe blip', timestamp: ts, evidenceRefs: ['INC-QB006'] },
        { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Collected 4 synthetic log lines across canary-probe, order-api, and student-portal.', durationMs: 24, inputs: ['Log bundle'], output: '1 WARN, 3 INFO HTTP 200 OK', timestamp: ts, evidenceRefs: [log.id] },
        { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Verified student-portal -> order-api -> firebase-database healthy path.', durationMs: 18, inputs: ['QBite topology'], output: 'All connected workflows nominal', timestamp: ts, evidenceRefs: ['order-api'] },
        { step: 4, name: 'Evidence Gap Analysis', status: 'COMPLETED', detail: 'Immediate HTTP 200 OK retry and 0 failed orders provide sufficient proof.', durationMs: 19, inputs: ['Log summary'], output: 'No gaps blocking closure', timestamp: ts, evidenceRefs: [log.id] },
        { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Confirmed transient probe timeout with zero real student error rate.', durationMs: 30, inputs: ['Parsed log lines'], output: 'Evidence completeness: SUFFICIENT', timestamp: ts, evidenceRefs: [log.id] },
        { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Classified as transient monitoring false positive.', durationMs: 25, inputs: ['Observed facts'], output: '1 primary hypothesis', timestamp: ts, evidenceRefs: [log.id] },
        { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Transient false positive ranked at 92% HIGH confidence.', durationMs: 16, inputs: ['Hypotheses'], output: 'No active QBite outage', timestamp: ts, evidenceRefs: [log.id] },
        { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Recommended monitoring-only closure; avoided unnecessary restart.', durationMs: 20, inputs: ['Ranked hypothesis'], output: 'SIMULATED_MONITOR_ONLY', timestamp: ts, evidenceRefs: ['INC-QB006'] },
        { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Report finalized.', durationMs: 15, inputs: ['All stages'], output: 'INV-DEMO-QB006 finalized', timestamp: ts, evidenceRefs: ['INC-QB006'] },
      ],
      report: {
        incidentId: 'INC-QB006',
        incidentSummary: 'order-api recorded a single transient canary timeout followed immediately by HTTP 200 OK and 100% student checkout success.',
        evidenceSufficiency: 'SUFFICIENT',
        observedEvidence: s.syntheticLogs,
        evidenceReferences: [`${log.id} (order-api-synthetic.log, 4 lines)`, 'Incident INC-QB006 synthetic telemetry'],
        hypotheses: [
          {
            id: 'HYP-QB006-1',
            title: 'Transient Canary Health-Check Timeout (False-Positive Alert)',
            explanation: 'Single 1002ms probe timeout cleared within 2 seconds; order-api and student-portal processed 100% of orders normally.',
            confidenceLabel: 'HIGH',
            confidencePercent: 92,
            confidenceRationale: 'Consecutive HTTP 200 OK responses and zero student order errors.',
            supportingEvidence: ['Retry health check returned HTTP 200 OK', 'Student checkout succeeding at 100% rate'],
            contradictingEvidence: ['Single WARN probe timeout at 12:35:01Z'],
            affectedComponents: ['API'],
            contributingFactors: ['Sensitive 1000ms single-sample canary threshold'],
            additionalEvidenceNeeded: [],
          },
        ],
        primaryRootCause: 'Transient Canary Health-Check Timeout (False-Positive Alert)',
        rootCauseExplanation: 'QBite application and order workflows are healthy; restarting order-api during peak lunch hours would create avoidable downtime.',
        confidenceEstimate: '92% (High engineering estimate — corroborated by HTTP 200 OK and zero errors)',
        supportingEvidence: ['Retry health check HTTP 200 OK', 'Zero failed student orders'],
        contradictingEvidence: ['One transient probe timeout warning'],
        missingInformation: [],
        recommendedDiagnosticSteps: ['Tune canary retry hysteresis and close without restart'],
        recommendedRecoveryActions: [
          {
            actionType: 'SIMULATED_MONITOR_ONLY',
            actionName: 'Simulated Observation & Safe Closure (No Restart)',
            reason: 'Confirms healthy order-api HTTP 200 without disrupting active lunch orders.',
            riskLevel: 'LOW',
          },
        ],
        implicatedComponents: ['API'],
        componentProofStatus: {
          User: 'NO_EVIDENCE',
          Application: 'NO_EVIDENCE',
          API: 'VERIFIED_IMPACTED',
          Database: 'NO_EVIDENCE',
          Infrastructure: 'NO_EVIDENCE',
        },
        businessImpact: s.businessImpact,
        verificationCriteria: [s.verificationCriteria],
        requiresHumanApproval: true,
      },
    };
    const planQB6Base = {
      id: 'PLAN-DEMO-QB006',
      incidentId: 'INC-QB006',
      investigationId: invQB6.id,
      actionType: 'SIMULATED_MONITOR_ONLY' as const,
      actionName: 'Simulated Observation & Safe Closure (No Restart)',
      actionDescription: 'Monitor QBite order-api canary probes and close alert without restarting active student order APIs.',
      expectedResult: 'order-api remains HEALTHY (HTTP 200 OK) with zero service interruption.',
      rationale: 'Evidence proves a transient false-positive alert.',
      riskLevel: 'LOW' as const,
      requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
      preChecks: ['Verify zero active order failures'],
      postChecks: ['Confirm order-api HTTP 200 OK'],
      steps: [
        { order: 1, title: 'Confirm Healthy Order Traffic', detail: 'Verify student-portal and order-api show 0 errors.' },
        { order: 2, title: 'Close Without Restart', detail: 'Skip restart and archive alert cleanly.' },
      ],
      rollbackRecommendation: 'No runtime change made.',
      approvalRequired: true,
      status: 'EXECUTED' as const,
      createdAt: hoursAgo(35.4),
      updatedAt: hoursAgo(35.2),
    };
    const planHash = await computePlanHash(planQB6Base);
    const planQB6: RecoveryPlan = { ...planQB6Base, planHash };
    const aprQB6: ApprovalRecord = {
      id: 'APR-DEMO-QB006',
      incidentId: 'INC-QB006',
      recoveryPlanId: planQB6.id,
      requestedAction: planQB6.actionName,
      riskLevel: 'LOW',
      planHashAtRequest: planHash,
      status: 'APPROVED',
      requestedBy: 'NEXUS RECOVERY ORCHESTRATOR',
      requestedAt: hoursAgo(35.35),
      expiresAt: hoursFromNow(12),
      decidedBy: 'Alex Rivera (Demo SRE Lead)',
      decisionNote: 'Verified false-positive canary alert; approved no-restart closure.',
      decidedAt: hoursAgo(35.3),
    };
    const exeQB6: ExecutionRecord = {
      id: 'EXE-DEMO-QB006',
      incidentId: 'INC-QB006',
      recoveryPlanId: planQB6.id,
      approvalId: aprQB6.id,
      actionType: 'SIMULATED_MONITOR_ONLY',
      runbookId: null,
      simulated: true,
      status: 'SUCCESS',
      cancelled: false,
      rolledBack: false,
      startedAt: hoursAgo(35.25),
      completedAt: hoursAgo(35.2),
      stepResults: [],
      executionLogs: [
        { timestamp: hoursAgo(35.25), stage: 'APPROVAL_VALIDATED', message: '[SIMULATED] Validated approval APR-DEMO-QB006.', level: 'INFO' },
        { timestamp: hoursAgo(35.2), stage: 'VERIFICATION_VERIFIED', message: '[SIMULATED] order-api HTTP 200 OK (24ms) confirmed without restart.', level: 'SUCCESS' },
      ],
      verification: {
        beforeState: 'order-api: Single transient probe timeout followed by HTTP 200 OK',
        recoveryAction: 'Simulated Observation & Safe Closure (No Restart) (SIMULATED)',
        afterState: 'order-api: HTTP 200 · HEALTHY · Confirmed stable (24ms)',
        beforeHttpCode: 200,
        afterHttpCode: 200,
        beforeResponseTimeMs: 24,
        afterResponseTimeMs: 24,
        beforeErrorRate: 0.1,
        afterErrorRate: 0.1,
        passed: true,
        outcome: 'VERIFIED',
        summary: 'SIMULATED RECOVERY VERIFIED: order-api confirmed healthy without unnecessary restart.',
        verifiedAt: hoursAgo(35.2),
      },
    };
    return {
      incident,
      log,
      investigation: invQB6,
      recoveryPlan: planQB6,
      approval: aprQB6,
      execution: exeQB6,
      auditLogs: [
        {
          id: 'AUD-DEMO-QB006-01',
          incidentId: 'INC-QB006',
          eventType: 'VERIFICATION_COMPLETED',
          actor: 'NEXUS VERIFICATION ENGINE',
          description: 'Verified false-positive alert INC-QB006 cleanly closed without restarting order-api.',
          metadata: { executionId: exeQB6.id, outcome: 'VERIFIED' },
          createdAt: hoursAgo(35.2),
        },
      ],
    };
  }

  // Keep existing INC-1003 & INC-1005 seeded plans/investigations for full backward compatibility
  if (scenarioId === 'INC-1003') {
    const ts = hoursAgo(71.5);
    const inv1003: InvestigationRecord = {
      id: 'INV-DEMO-1003',
      incidentId: 'INC-1003',
      provider: 'DEMO_DETERMINISTIC',
      engineName: 'DETERMINISTIC DEMO ANALYZER',
      modelName: 'none (seeded-demo-record)',
      status: 'COMPLETED',
      apiStatus: 'DEMO_FALLBACK',
      apiStatusDetail: 'Seeded baseline investigation for INC-1003.',
      fallbackUsed: true,
      logsAnalyzedCount: 5,
      logBundlesCount: 1,
      evidenceCompleteness: 'PARTIAL',
      createdAt: ts,
      stages: [
        { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed database connection pool exhaustion incident on orders-db.', durationMs: 42, inputs: ['Incident metadata'], output: 'CRITICAL DATABASE outage', timestamp: ts, evidenceRefs: ['INC-1003'] },
        { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Collected 5 synthetic log lines.', durationMs: 38, inputs: ['Log bundle'], output: '4 ERROR, 1 WARNING', timestamp: ts, evidenceRefs: [log.id] },
        { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Mapped orders-db downstream of billing-worker-02.', durationMs: 25, inputs: ['Topology'], output: 'billing-worker-02 -> orders-db', timestamp: ts, evidenceRefs: ['orders-db'] },
        { step: 4, name: 'Evidence Gap Analysis', status: 'WARNING', detail: 'Missing active pg_stat_activity list.', durationMs: 31, inputs: ['Log summary'], output: '2 gaps flagged', timestamp: ts, evidenceRefs: [log.id] },
        { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Correlated pool exhausted errors.', durationMs: 65, inputs: ['Logs'], output: 'PARTIAL', timestamp: ts, evidenceRefs: [log.id] },
        { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Generated 2 hypotheses.', durationMs: 54, inputs: ['Facts'], output: '2 hypotheses', timestamp: ts, evidenceRefs: [log.id] },
        { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Primary: Connection Pool Exhaustion (84%).', durationMs: 29, inputs: ['Hypotheses'], output: 'Pool Exhaustion', timestamp: ts, evidenceRefs: [log.id] },
        { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Recommended connection-pool recovery.', durationMs: 33, inputs: ['Ranked hypotheses'], output: 'SIMULATED_CONNECTION_RETRY', timestamp: ts, evidenceRefs: ['INC-1003'] },
        { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Report finalized.', durationMs: 21, inputs: ['All stage outputs'], output: 'INV-DEMO-1003 finalized', timestamp: ts, evidenceRefs: ['INC-1003'] },
      ],
      report: {
        incidentId: 'INC-1003',
        incidentSummary: 'NEXUS MART orders-db exhausted its connection pool, causing order query delays and retry limit failures.',
        evidenceSufficiency: 'PARTIAL',
        observedEvidence: s.syntheticLogs,
        evidenceReferences: [`${log.id} (orders-db-pool.log, 5 lines)`, 'Incident INC-1003 synthetic telemetry'],
        hypotheses: [
          {
            id: 'HYP-1003-1',
            title: 'Connection Pool Exhaustion from Unreleased Leases or Concurrency Spike',
            explanation: 'Active connections reached the configured pool ceiling, blocking subsequent order queries.',
            confidenceLabel: 'HIGH',
            confidencePercent: 84,
            confidenceRationale: 'Directly supported by pool exhausted and retry limit exceeded logs.',
            supportingEvidence: ['Connection pool exhausted', 'Maximum connection limit reached'],
            contradictingEvidence: [],
            affectedComponents: ['API', 'Database'],
            contributingFactors: ['Potential unclosed connection leases', 'Concurrent order burst'],
            additionalEvidenceNeeded: ['Active session snapshot (pg_stat_activity)'],
          },
        ],
        primaryRootCause: 'Connection Pool Exhaustion from Unreleased Leases or Concurrency Spike',
        rootCauseExplanation: 'Logs record pool exhaustion and maximum connection limits on orders-db.',
        confidenceEstimate: '84% (High engineering estimate)',
        supportingEvidence: ['Connection pool exhausted', 'Maximum connection limit reached'],
        contradictingEvidence: ['No active query list supplied'],
        missingInformation: ['Active database connection breakdown (pg_stat_activity)'],
        recommendedDiagnosticSteps: ['Inspect active vs idle-in-transaction connections on orders-db'],
        recommendedRecoveryActions: [
          {
            actionType: 'SIMULATED_CONNECTION_RETRY',
            actionName: 'Simulated Connection-Pool Recovery & Retry',
            reason: 'Drains stale leases and restores available pool connections.',
            riskLevel: 'MEDIUM',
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
        verificationCriteria: ['Simulated orders-db pool leases drop below 50%'],
        requiresHumanApproval: true,
      },
    };
    const plan1003Base = {
      id: 'PLAN-DEMO-1003',
      incidentId: 'INC-1003',
      investigationId: inv1003.id,
      actionType: 'SIMULATED_CONNECTION_RETRY' as const,
      actionName: 'Simulated Connection-Pool Recovery & Retry',
      actionDescription: 'Drain stale leases in simulated orders-db connection pool.',
      expectedResult: 'Simulated orders-db pool usage recovers below 40% and returns HTTP 200 OK.',
      rationale: 'Synthetic logs show connection pool exhaustion.',
      riskLevel: 'MEDIUM' as const,
      requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
      preChecks: ['Verify no schema migration lock active'],
      postChecks: ['Confirm simulated orders-db returns HTTP 200 OK'],
      steps: [
        { order: 1, title: 'Inspect Pool Leases', detail: 'Check active vs stale leases on simulated orders-db pool.' },
        { order: 2, title: 'Execute Simulated Pool Recovery', detail: 'Re-initialize baseline pool connections.' },
      ],
      rollbackRecommendation: 'Revert pool size parameters if error rate rises.',
      approvalRequired: true,
      status: 'PENDING_APPROVAL' as const,
      createdAt: hoursAgo(70.5),
      updatedAt: hoursAgo(70.5),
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
      requestedAt: hoursAgo(70.4),
      expiresAt: hoursFromNow(24),
      decidedBy: null,
      decisionNote: null,
      decidedAt: null,
    };

    return {
      incident,
      log,
      investigation: inv1003,
      recoveryPlan: plan1003,
      approval: apr1003,
      auditLogs: [
        {
          id: 'AUD-DEMO-1003-01',
          incidentId: 'INC-1003',
          eventType: 'INCIDENT_CREATED',
          actor: 'NEXUS MART Synthetic Monitor',
          description: 'Benchmark Scenario INC-1003 initialized on orders-db.',
          metadata: { severity: 'CRITICAL', service: 'orders-db', demo: true },
          createdAt: hoursAgo(72),
        },
      ],
    };
  }

  return {
    incident,
    log,
    auditLogs: [
      {
        id: `AUD-DEMO-${s.incidentId}`,
        incidentId: s.incidentId,
        eventType: 'INCIDENT_CREATED',
        actor: isQBite ? 'QBite Simulation Telemetry' : 'NEXUS MART Synthetic Monitor',
        description: `Initialized ${s.code} (${s.incidentId}: ${s.name}) on ${s.service}.`,
        metadata: { severity: s.severity, service: s.service, demo: true },
        createdAt: hoursAgo(offset),
      },
    ],
  };
}

export async function createDemoSeedBundle(): Promise<SeedBundle> {
  const scenarioIds = ALL_SCENARIOS.map((s) => s.incidentId);
  const built = (await Promise.all(scenarioIds.map((id) => buildScenarioBaselineData(id)))).filter(
    (x): x is NonNullable<typeof x> => x !== null
  );

  const runbooks: RunbookRecord[] = PREDEFINED_RUNBOOKS.map((r) => ({ ...r }));
  const triageResults: AITriageResult[] = [];
  const tickets: ITTicket[] = [];

  for (const b of built) {
    let triage: AITriageResult | null = null;
    if (b.incident.status !== 'OPEN') {
      triage = deterministicTriage({
        incident: b.incident,
        logs: [b.log],
        runbooks,
        autoProcessed: true,
      });
      triage.createdAt = b.incident.acknowledgedAt || b.incident.createdAt;
      triageResults.push(triage);
    }
    const matchedRunbook = triage?.recommendedRunbookId
      ? runbooks.find((r) => r.id === triage?.recommendedRunbookId) || null
      : null;

    tickets.push(
      createTicketForIncident({
        incident: b.incident,
        actor: 'NEXUS Ticket Automator',
        triage,
        runbook: matchedRunbook,
        plan: b.recoveryPlan || null,
        approval: b.approval || null,
        execution: b.execution || null,
        aiDiagnosis: b.investigation?.report?.primaryRootCause || triage?.detectedIssue || null,
      })
    );
  }

  return {
    seedVersion: SEED_VERSION,
    environmentMode: 'INCIDENT',
    integrationMode: 'SIMULATION',
    lastIntegrationTest: null,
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
        component: 'QBite Simulation Runtime',
        severity: 'INFO',
        message: 'Initialized QBite – SVCE Smart Cafe virtual infrastructure (6 services, 9 runbooks RB-001..RB-009, 11 seeded IT tickets).',
        details: { seedVersion: SEED_VERSION, scenarios: scenarioIds, liveConnected: false },
        createdAt: hoursAgo(0.5),
      },
    ],
    runbooks,
    triageResults,
    tickets,
    qbiteEvents: [],
  };
}

interface QBiteServiceSpec {
  id: string;
  name: string;
  displayName: string;
  role: string;
  description: string;
  tier: VirtualService['tier'];
  upstreamIds: string[];
  downstreamIds: string[];
  dependencies: string[];
  affectedWorkflows: string[];
  baseResponseMs: number;
  baseRequests: number;
}

const QBITE_SERVICE_META: QBiteServiceSpec[] = [
  {
    id: 'student-portal',
    name: 'student-portal',
    displayName: 'Student Portal',
    role: 'Student sign-in, menu browsing & order placement UI',
    description: 'Web and mobile cafeteria portal allowing SVCE students to sign in, browse menu items, inspect availability, place orders, and view order history.',
    tier: 'Edge',
    upstreamIds: ['student', 'admin-portal'],
    downstreamIds: ['order-api'],
    dependencies: ['order-api', 'admin-portal (Menu Sync)'],
    affectedWorkflows: ['Student: Sign In', 'Student: Browse Menu', 'Student: View Availability', 'Student: Place Order', 'Student: Order History'],
    baseResponseMs: 42,
    baseRequests: 4820,
  },
  {
    id: 'order-api',
    name: 'order-api',
    displayName: 'Order API',
    role: 'Order validation, processing & kitchen workflow dispatch',
    description: 'Core QBite application API validating student cart payloads, persisting orders, and emitting order dispatch events to the kitchen workflow.',
    tier: 'API' as unknown as VirtualService['tier'],
    upstreamIds: ['student-portal'],
    downstreamIds: ['firebase-database', 'kitchen-portal'],
    dependencies: ['firebase-database', 'kitchen-portal'],
    affectedWorkflows: ['Student: Place Order', 'Student: Check Order Status', 'Kitchen: Receive Incoming Orders'],
    baseResponseMs: 36,
    baseRequests: 3940,
  },
  {
    id: 'kitchen-portal',
    name: 'kitchen-portal',
    displayName: 'Kitchen Portal',
    role: 'Kitchen order queue & preparation status board',
    description: 'Cafeteria kitchen display console receiving incoming orders, accepting or rejecting tickets, updating prep state, and marking orders ready.',
    tier: 'Worker',
    upstreamIds: ['order-api'],
    downstreamIds: ['notification-service'],
    dependencies: ['order-api', 'notification-service'],
    affectedWorkflows: ['Kitchen: Receive Incoming Orders', 'Kitchen: Accept/Reject', 'Kitchen: Update Prep', 'Kitchen: Mark Ready'],
    baseResponseMs: 48,
    baseRequests: 1680,
  },
  {
    id: 'firebase-database',
    name: 'firebase-database',
    displayName: 'Firebase Database (Simulated)',
    role: 'Simulated users, orders, menu & cafeteria datastore',
    description: 'Simulated persistence layer modeling QBite student profiles, cafeteria menu catalog, stock availability, and order records (not real Firebase).',
    tier: 'Data',
    upstreamIds: ['order-api', 'admin-portal'],
    downstreamIds: [],
    dependencies: [],
    affectedWorkflows: ['Student: Place Order', 'Student: Order History', 'Administrator: Manage Menu & Orders'],
    baseResponseMs: 24,
    baseRequests: 6150,
  },
  {
    id: 'notification-service',
    name: 'notification-service',
    displayName: 'Notification Service (Simulated)',
    role: 'Simulated order confirmation & pickup ready notifications',
    description: 'Event-driven notification dispatcher emitting simulated order confirmation and order-ready alerts to SVCE students.',
    tier: 'Integration',
    upstreamIds: ['kitchen-portal'],
    downstreamIds: [],
    dependencies: ['kitchen-portal'],
    affectedWorkflows: ['Student: Order Confirmations & Ready Alerts', 'Kitchen: Mark Ready'],
    baseResponseMs: 55,
    baseRequests: 1420,
  },
  {
    id: 'admin-portal',
    name: 'admin-portal',
    displayName: 'Admin Portal',
    role: 'Menu administration, pricing, stock & cafeteria ops',
    description: 'Cafeteria management portal enabling administrators to update menu items, change prices, mark items sold out, and monitor operations.',
    tier: 'Application',
    upstreamIds: [],
    downstreamIds: ['firebase-database', 'student-portal'],
    dependencies: ['firebase-database', 'student-portal'],
    affectedWorkflows: ['Administrator: Manage Menu', 'Administrator: Update Prices', 'Administrator: Change Availability', 'Administrator: Monitor Ops'],
    baseResponseMs: 39,
    baseRequests: 690,
  },
];

// Normalize tier to existing VirtualService['tier'] union safely
QBITE_SERVICE_META[1].tier = 'Application';

export function computeEnterpriseSnapshot(params: {
  environmentMode: SimulationEnvironmentMode;
  integrationMode?: QBiteIntegrationMode;
  realQBiteConnected?: boolean;
  incidents: Incident[];
  executions: ExecutionRecord[];
  auditLogs: AuditLogRecord[];
  logs?: DiagnosticLogRecord[];
  liveTelemetry?: QBiteServiceTelemetryDomain[];
  liveMenuSnapshot?: QBiteMenuItemDomain[];
}): EnterpriseSnapshot {
  const {
    environmentMode,
    integrationMode = 'SIMULATION',
    realQBiteConnected = false,
    incidents,
    executions,
    logs = [],
    liveTelemetry = [],
  } = params;
  const nowIso = new Date().toISOString();

  const activeQB001 = incidents.some((i) => i.id === 'INC-QB001' && i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const activeQB002 = incidents.some((i) => i.id === 'INC-QB002' && i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const activeQB003 = incidents.some((i) => i.id === 'INC-QB003' && i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const activeQB004 = incidents.some((i) => i.id === 'INC-QB004' && i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  const activeQB005 = incidents.some((i) => i.id === 'INC-QB005' && i.status !== 'RESOLVED' && i.status !== 'CLOSED');

  const services: VirtualService[] = QBITE_SERVICE_META.map((meta) => {
    const matchingIncidents = incidents.filter((inc) => inc.affectedService === meta.id);
    const activeIncidents = matchingIncidents.filter((inc) => inc.status !== 'RESOLVED' && inc.status !== 'CLOSED');
    const activeIncidentIds = activeIncidents.map((i) => i.id);
    const associatedLogCount = logs.filter((l) => matchingIncidents.some((m) => m.id === l.incidentId)).length;

    const realTel = realQBiteConnected && Array.isArray(liveTelemetry)
      ? liveTelemetry.find((t) => t.serviceId === meta.id)
      : null;

    let healthStatus: ServiceHealthStatus = 'HEALTHY';
    let cpuPercent = 22;
    let memoryPercent = 41;
    let responseTimeMs = meta.baseResponseMs;
    let errorRatePercent = 0.12;
    let requestCount = meta.baseRequests;
    let httpCode = 200;
    let poolUsage = '16 / 100 connections (Simulated)';
    let paymentConnectivity = 'SIMULATED SYNC OK';
    let note = 'Simulated nominal QBite service state.';
    let isSimulated = true;

    if (realTel) {
      healthStatus = realTel.healthStatus;
      responseTimeMs = realTel.responseTimeMs;
      errorRatePercent = realTel.errorRatePercent;
      requestCount = realTel.requestCount;
      httpCode = healthStatus === 'UNHEALTHY' ? 503 : healthStatus === 'DEGRADED' ? 500 : 200;
      poolUsage = 'Read-only Firestore REST connection (ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff)';
      paymentConnectivity = 'LIVE FIRESTORE READ-ONLY SYNC OK';
      note = `Live read-only QBite Firestore telemetry verified at ${realTel.checkedAt}.`;
      isSimulated = false;
    } else if (environmentMode === 'NORMAL' || environmentMode === 'RECOVERED') {
      healthStatus = 'HEALTHY';
      note =
        environmentMode === 'RECOVERED'
          ? 'Simulated post-recovery healthy state verified.'
          : 'Simulated normal QBite operating baseline.';
    } else if (activeIncidents.length > 0) {
      const top = activeIncidents[0];
      const tel = top.syntheticTelemetry;
      healthStatus =
        tel?.healthStatus ||
        (top.severity === 'CRITICAL' ? 'UNHEALTHY' : top.severity === 'HIGH' || top.severity === 'MEDIUM' ? 'DEGRADED' : 'HEALTHY');
      httpCode = tel?.httpCode ?? (healthStatus === 'UNHEALTHY' ? 503 : healthStatus === 'DEGRADED' ? 500 : 200);
      cpuPercent = tel?.cpuPercent ?? (healthStatus === 'UNHEALTHY' ? 84 : 61);
      memoryPercent = tel?.memoryPercent ?? 58;
      responseTimeMs = tel?.responseTimeMs ?? (healthStatus === 'UNHEALTHY' ? 3100 : 1240);
      errorRatePercent = tel?.errorRatePercent ?? (healthStatus === 'UNHEALTHY' ? 38.5 : 12.4);
      requestCount = tel?.requestCount ?? meta.baseRequests;
      if (tel?.poolState) poolUsage = tel.poolState;
      if (tel?.syncState) paymentConnectivity = tel.syncState;
      note = `Impacted by ${top.id}: ${tel?.note || top.title} (synthetic).`;
    } else {
      // Check cascading dependency impact from active QBite incidents
      if (meta.id === 'order-api' && activeQB001) {
        healthStatus = 'DEGRADED';
        httpCode = 503;
        responseTimeMs = 2850;
        errorRatePercent = 31.4;
        note = 'Cascading impact from INC-QB001: firebase-database rejecting student order writes.';
      } else if (meta.id === 'student-portal' && activeQB001) {
        healthStatus = 'DEGRADED';
        httpCode = 503;
        responseTimeMs = 1920;
        errorRatePercent = 19.2;
        note = 'Student checkout submissions failing due to downstream INC-QB001.';
      } else if (meta.id === 'student-portal' && activeQB004) {
        healthStatus = 'DEGRADED';
        httpCode = 200;
        responseTimeMs = 110;
        errorRatePercent = 8.4;
        paymentConnectivity = 'MENU_REVISION_STALE (v414)';
        note = 'Displaying stale sold-out items due to INC-QB004 menu sync lag.';
      } else if (meta.id === 'order-api' && activeQB003) {
        healthStatus = 'DEGRADED';
        httpCode = 200;
        responseTimeMs = 3620;
        errorRatePercent = 2.8;
        note = 'Elevated API latency contributing to INC-QB003 menu load slowdown.';
      } else if (matchingIncidents.some((i) => i.status === 'RESOLVED')) {
        const latestExe = executions.find((e) => matchingIncidents.some((m) => m.id === e.incidentId));
        healthStatus = 'HEALTHY';
        httpCode = latestExe?.verification?.afterHttpCode ?? 200;
        responseTimeMs = latestExe?.verification?.afterResponseTimeMs ?? meta.baseResponseMs;
        errorRatePercent = latestExe?.verification?.afterErrorRate ?? 0.1;
        note = latestExe
          ? `Verified healthy after ${latestExe.actionType} (${latestExe.id}).`
          : 'Associated QBite scenario resolved and verified healthy.';
      }
    }

    return {
      id: meta.id,
      name: meta.name,
      displayName: meta.displayName,
      role: meta.role,
      description: meta.description,
      tier: meta.tier,
      healthStatus,
      responseTimeMs,
      errorRatePercent,
      requestCount,
      lastHealthCheck: nowIso,
      dependencies: meta.dependencies,
      affectedWorkflows: meta.affectedWorkflows,
      associatedLogCount,
      isSimulated,
      metrics: {
        cpuPercent,
        memoryPercent,
        latencyMs: responseTimeMs,
        httpCode,
        poolUsage,
        paymentConnectivity,
        note,
      },
      upstreamIds: meta.upstreamIds,
      downstreamIds: meta.downstreamIds,
      activeIncidentIds,
    };
  });

  const workflows: BusinessWorkflow[] = [
    {
      id: 'WF-STU-MENU',
      persona: 'Student',
      name: 'Sign in, browse menu & check item availability',
      steps: ['Sign in', 'Browse food menu', 'View item availability'],
      dependentServices: ['student-portal', 'admin-portal', 'firebase-database'],
      status: environmentMode !== 'INCIDENT' ? 'OPERATIONAL' : activeQB003 || activeQB004 ? 'DEGRADED' : 'OPERATIONAL',
      impactSummary:
        environmentMode !== 'INCIDENT'
          ? 'Menu catalog & availability accurate across SVCE Smart Cafe.'
          : activeQB004
            ? 'Students see stale sold-out items due to menu sync failure (INC-QB004).'
            : activeQB003
              ? 'Menu loading slowed to >3.8s due to student-portal/order-api latency (INC-QB003).'
              : 'Menu browsing & availability nominal.',
    },
    {
      id: 'WF-STU-ORDER',
      persona: 'Student',
      name: 'Place order, check status & view order history',
      steps: ['Place an order', 'Check order status', 'View order history'],
      dependentServices: ['student-portal', 'order-api', 'firebase-database', 'notification-service'],
      status:
        environmentMode !== 'INCIDENT'
          ? 'OPERATIONAL'
          : activeQB001
            ? 'DISRUPTED'
            : activeQB002 || activeQB004 || activeQB005
              ? 'DEGRADED'
              : 'OPERATIONAL',
      impactSummary:
        environmentMode !== 'INCIDENT'
          ? 'Students can place orders and track live status smoothly.'
          : activeQB001
            ? 'DISRUPTED: Database write failures block new student order submissions (INC-QB001).'
            : activeQB002
              ? 'Orders save cleanly but stall awaiting kitchen acceptance (INC-QB002).'
              : activeQB005
                ? 'Order confirmations/ready alerts delayed (INC-QB005).'
                : 'Order workflows nominal.',
    },
    {
      id: 'WF-KIT-PREP',
      persona: 'Kitchen Staff',
      name: 'Receive incoming orders, prepare & mark ready',
      steps: ['Receive incoming orders', 'Accept or reject orders', 'Update preparation status', 'Mark orders ready'],
      dependentServices: ['order-api', 'kitchen-portal', 'notification-service'],
      status:
        environmentMode !== 'INCIDENT'
          ? 'OPERATIONAL'
          : activeQB002
            ? 'DISRUPTED'
            : activeQB001 || activeQB005
              ? 'DEGRADED'
              : 'OPERATIONAL',
      impactSummary:
        environmentMode !== 'INCIDENT'
          ? 'Kitchen queue synchronized and pickup notifications firing.'
          : activeQB002
            ? 'DISRUPTED: Committed student orders missing from kitchen portal display (INC-QB002).'
            : activeQB005
              ? 'Kitchen marks orders ready, but student pickup notifications fail (INC-QB005).'
              : activeQB001
                ? 'Incoming order volume dropped due to upstream order-api write failures.'
                : 'Kitchen workflows nominal.',
    },
    {
      id: 'WF-ADM-OPS',
      persona: 'Administrator',
      name: 'Manage menu, prices, availability & monitor operations',
      steps: ['Manage menu items', 'Update prices', 'Change availability', 'Manage orders', 'Monitor cafeteria operations'],
      dependentServices: ['admin-portal', 'firebase-database', 'student-portal'],
      status:
        environmentMode !== 'INCIDENT'
          ? 'OPERATIONAL'
          : activeQB001 || activeQB004
            ? 'DEGRADED'
            : 'OPERATIONAL',
      impactSummary:
        environmentMode !== 'INCIDENT'
          ? 'Admin catalog edits propagate cleanly to all student & kitchen screens.'
          : activeQB004
            ? 'DEGRADED: Admin stock changes fail to synchronize to student-portal (INC-QB004).'
            : activeQB001
              ? 'Database write pressure impacting order management console.'
              : 'Admin operations nominal.',
    },
  ];

  const withStatus = (list: DemoScenario[]): DemoScenario[] =>
    list.map((sc) => {
      const matched = incidents.find((i) => i.id === sc.incidentId);
      const injectionStatus: DemoScenario['injectionStatus'] =
        !matched || matched.status === 'RESOLVED' || matched.status === 'CLOSED'
          ? matched?.resolvedAt
            ? 'RECOVERED'
            : 'IDLE'
          : 'INJECTED';
      return { ...sc, injectionStatus };
    });

  const qbiteScenarios = withStatus(QBITE_SCENARIOS);
  const legacyScenarios = withStatus(NEXUS_MART_SCENARIOS);

  const eventStream: SimulationStreamEvent[] = [
    {
      id: 'QB-EVT-01',
      timestamp: '11:15:03Z',
      service: 'firebase-database',
      severity: environmentMode === 'INCIDENT' && activeQB001 ? 'CRITICAL' : 'INFO',
      message:
        environmentMode === 'INCIDENT' && activeQB001
          ? '[SIMULATED] Write commit failed on student orders ledger — order-api returning HTTP 503'
          : '[SIMULATED] firebase-database synthetic read/write latency nominal (24ms)',
      incidentId: 'INC-QB001',
    },
    {
      id: 'QB-EVT-02',
      timestamp: '11:25:08Z',
      service: 'kitchen-portal',
      severity: environmentMode === 'INCIDENT' && activeQB002 ? 'ERROR' : 'INFO',
      message:
        environmentMode === 'INCIDENT' && activeQB002
          ? '[SIMULATED] Kitchen order stream stalled — 14 committed orders missing from kitchen display'
          : '[SIMULATED] Kitchen order dispatch stream synchronized (0 lag)',
      incidentId: 'INC-QB002',
    },
    {
      id: 'QB-EVT-03',
      timestamp: '11:40:02Z',
      service: 'student-portal',
      severity: environmentMode === 'INCIDENT' && activeQB003 ? 'WARNING' : 'INFO',
      message:
        environmentMode === 'INCIDENT' && activeQB003
          ? '[SIMULATED] Menu loading latency elevated to 3890ms during peak lunch traffic'
          : '[SIMULATED] student-portal menu load p95 nominal (42ms)',
      incidentId: 'INC-QB003',
    },
    {
      id: 'QB-EVT-04',
      timestamp: '12:05:05Z',
      service: 'admin-portal',
      severity: environmentMode === 'INCIDENT' && activeQB004 ? 'ERROR' : 'INFO',
      message:
        environmentMode === 'INCIDENT' && activeQB004
          ? '[SIMULATED] Menu cache invalidation webhook failed (v414 vs v418 skew)'
          : '[SIMULATED] Admin-to-student menu synchronization current (v418)',
      incidentId: 'INC-QB004',
    },
    {
      id: 'QB-EVT-05',
      timestamp: '12:20:03Z',
      service: 'notification-service',
      severity: environmentMode === 'INCIDENT' && activeQB005 ? 'ERROR' : 'INFO',
      message:
        environmentMode === 'INCIDENT' && activeQB005
          ? '[SIMULATED] Order-ready notification delivery failing (31 queued in DLQ)'
          : '[SIMULATED] Order confirmation & pickup alerts delivering normally',
      incidentId: 'INC-QB005',
    },
    {
      id: 'QB-EVT-06',
      timestamp: '12:35:03Z',
      service: 'order-api',
      severity: 'INFO',
      message: '[SIMULATED] Canary retry returned HTTP 200 OK — false-positive alert safely verified without restart',
      incidentId: 'INC-QB006',
    },
  ];

  return {
    simulatedBanner: realQBiteConnected
      ? 'REAL QBITE MODE ACTIVE — Connected read-only to production named Firestore database (ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff) on project hypnic-factor-nlcf1. Zero writes / zero PII.'
      : 'SIMULATION MODE ACTIVE — QBite – SVCE Smart Cafe virtual infrastructure & telemetry are synthetic (Real QBite / Firebase not connected yet)',
    companyName: 'QBite – SVCE Smart Cafe',
    industry: 'Campus Smart Cafeteria & Food Operations',
    environment: 'QBite Simulation Sandbox (svce-smart-cafe-sim)',
    infrastructure: '6 Interconnected QBite Virtual Services (Synthetic Telemetry)',
    operationalPurpose:
      'DETECT. UNDERSTAND. DECIDE. RECOVER. VERIFY. — Autonomous enterprise IT operations intelligence protecting student ordering, kitchen preparation, and cafeteria administration.',
    businessDescription:
      'QBite – SVCE Smart Cafe is a smart campus cafeteria platform enabling students to browse menus and place food orders, kitchen staff to prepare and mark orders ready, and administrators to manage menus, pricing, and availability.',
    environmentMode,
    integrationMode: realQBiteConnected ? integrationMode : 'SIMULATION',
    realQBiteConnected,
    businessPersonas: QBITE_PERSONAS,
    workflows,
    services,
    topology: QBITE_TOPOLOGY,
    scenarios: [...qbiteScenarios, ...legacyScenarios],
    qbiteScenarios,
    legacyScenarios,
    eventStream,
  };
}
