import type {
  AITriageResult,
  ApprovalRecord,
  AuditLogRecord,
  DemoScenario,
  DemoScenarioKey,
  DiagnosticLogRecord,
  ExecutionRecord,
  ITTicket,
  Incident,
  IncidentNote,
  IntegrationStatusReport,
  InvestigationRecord,
  QBiteBusinessPersona,
  QBiteIntegrationMode,
  RecoveryActionType,
  RecoveryPlan,
  RunbookRecord,
  ServiceDependencyEdge,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
  SystemEventRecord,
  TelemetryTimePoint,
} from '../types/nexus';
import { createInitialDemoLogStream } from './demoLogEngine';

export const DEMO_STATE_VERSION = 2;

export interface ServiceSimulationOverride {
  healthStatus?: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';
  httpCode?: number;
  cpuPercent?: number;
  memoryPercent?: number;
  responseTimeMs?: number;
  errorRatePercent?: number;
  throughputRpm?: number;
  dbReadsPerSec?: number;
  dbWritesPerSec?: number;
  activeUsers?: number;
  activeOrders?: number;
  queueProcessingTimeMs?: number;
  availabilityPercent?: number;
  failedRequests?: number;
  poolUsage?: string;
  paymentConnectivity?: string;
  note?: string;
  updatedAt: string;
}

export interface DemoSimulationState {
  version: number;
  environmentMode: SimulationEnvironmentMode;
  integrationMode: QBiteIntegrationMode;
  tickCount: number;
  lastTickAt: string;
  activeScenarioName: string | null;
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
  timeSeries: TelemetryTimePoint[];
  eventStream: SimulationStreamEvent[];
  serviceOverrides: Record<string, ServiceSimulationOverride>;
}

export interface QBiteServiceBlueprint {
  id: string;
  name: string;
  displayName: string;
  role: string;
  description: string;
  tier: 'Edge' | 'Application' | 'Worker' | 'Data' | 'Integration' | 'Monitoring' | 'Network';
  baseResponseMs: number;
  baseRequests: number;
  baseThroughputRpm: number;
  baseCpu: number;
  baseMemory: number;
  baseDbReadsPerSec: number;
  baseDbWritesPerSec: number;
  baseActiveUsers: number;
  baseActiveOrders: number;
  baseQueueMs: number;
  dependencies: string[];
  upstreamIds: string[];
  downstreamIds: string[];
  affectedWorkflows: string[];
}

export const QBITE_NINE_SERVICES: QBiteServiceBlueprint[] = [
  {
    id: 'student-portal',
    name: 'student-portal',
    displayName: 'QBite Student Application',
    role: 'Campus web/mobile portal for browsing menus, placing food orders, and tracking order status.',
    description: 'Student-facing Next/React edge portal serving Svce Smart Cafe menus and checkout flows.',
    tier: 'Edge',
    baseResponseMs: 54,
    baseRequests: 4820,
    baseThroughputRpm: 412,
    baseCpu: 28,
    baseMemory: 46,
    baseDbReadsPerSec: 0,
    baseDbWritesPerSec: 0,
    baseActiveUsers: 486,
    baseActiveOrders: 64,
    baseQueueMs: 18,
    dependencies: ['auth-service', 'menu-api', 'order-api'],
    upstreamIds: ['student'],
    downstreamIds: ['auth-service', 'menu-api', 'order-api'],
    affectedWorkflows: [
      'Student: Sign in & session authentication',
      'Student: Browse menu & availability',
      'Student: Place order & view live status',
    ],
  },
  {
    id: 'kitchen-portal',
    name: 'kitchen-portal',
    displayName: 'QBite Kitchen Application',
    role: 'Kitchen staff console for receiving incoming orders, accepting tickets, and marking meals ready.',
    description: 'Live preparation board and fulfillment state controller operated by SVCE kitchen counters.',
    tier: 'Application',
    baseResponseMs: 48,
    baseRequests: 1640,
    baseThroughputRpm: 148,
    baseCpu: 24,
    baseMemory: 44,
    baseDbReadsPerSec: 12,
    baseDbWritesPerSec: 8,
    baseActiveUsers: 14,
    baseActiveOrders: 64,
    baseQueueMs: 32,
    dependencies: ['order-api', 'notification-service'],
    upstreamIds: ['order-api'],
    downstreamIds: ['notification-service', 'order-api'],
    affectedWorkflows: [
      'Kitchen: Receive incoming student orders',
      'Kitchen: Update preparation status',
      'Kitchen: Mark orders ready for pickup',
    ],
  },
  {
    id: 'admin-portal',
    name: 'admin-portal',
    displayName: 'QBite Admin Application',
    role: 'Cafeteria administration portal for catalog items, prices, stock flags, and active oversight.',
    description: 'Operational control interface used by SVCE canteen managers to maintain menu & pricing.',
    tier: 'Application',
    baseResponseMs: 62,
    baseRequests: 690,
    baseThroughputRpm: 58,
    baseCpu: 19,
    baseMemory: 38,
    baseDbReadsPerSec: 6,
    baseDbWritesPerSec: 4,
    baseActiveUsers: 5,
    baseActiveOrders: 64,
    baseQueueMs: 24,
    dependencies: ['auth-service', 'menu-api', 'firebase-database'],
    upstreamIds: [],
    downstreamIds: ['auth-service', 'menu-api', 'firebase-database', 'student-portal'],
    affectedWorkflows: [
      'Administrator: Manage menu & pricing',
      'Administrator: Toggle sold-out availability',
      'Administrator: Monitor active operations',
    ],
  },
  {
    id: 'auth-service',
    name: 'auth-service',
    displayName: 'Authentication Service',
    role: 'Identity provider & campus JWT/session verifier for Student, Kitchen, and Admin logins.',
    description: 'Handles campus identity sign-in, session token issuance, and role-based portal authorization.',
    tier: 'Network',
    baseResponseMs: 26,
    baseRequests: 3910,
    baseThroughputRpm: 295,
    baseCpu: 21,
    baseMemory: 39,
    baseDbReadsPerSec: 18,
    baseDbWritesPerSec: 5,
    baseActiveUsers: 505,
    baseActiveOrders: 0,
    baseQueueMs: 12,
    dependencies: ['firebase-database'],
    upstreamIds: ['student-portal', 'admin-portal'],
    downstreamIds: ['firebase-database'],
    affectedWorkflows: [
      'Student: Sign in with campus account',
      'Administrator: RBAC portal login',
    ],
  },
  {
    id: 'order-api',
    name: 'order-api',
    displayName: 'Order Management API',
    role: 'Core transactional API validating student carts, token numbers, order creation, and state transitions.',
    description: 'Stateless order gateway coordinating writes to datastore and dispatches to kitchen & workers.',
    tier: 'Application',
    baseResponseMs: 41,
    baseRequests: 5340,
    baseThroughputRpm: 465,
    baseCpu: 34,
    baseMemory: 52,
    baseDbReadsPerSec: 54,
    baseDbWritesPerSec: 36,
    baseActiveUsers: 500,
    baseActiveOrders: 64,
    baseQueueMs: 28,
    dependencies: ['firebase-database', 'kitchen-portal', 'background-worker'],
    upstreamIds: ['student-portal', 'kitchen-portal'],
    downstreamIds: ['firebase-database', 'kitchen-portal', 'background-worker'],
    affectedWorkflows: [
      'Student: Place cafeteria order',
      'Student: Check live order status',
      'Kitchen: Order acceptance state transitions',
    ],
  },
  {
    id: 'menu-api',
    name: 'menu-api',
    displayName: 'Menu Management API',
    role: 'Serves daily food catalog, dynamic pricing, stock status, and cache invalidation webhooks.',
    description: 'High-read edge/origin API bridging admin catalog edits and student menu browsing.',
    tier: 'Application',
    baseResponseMs: 34,
    baseRequests: 6180,
    baseThroughputRpm: 540,
    baseCpu: 29,
    baseMemory: 48,
    baseDbReadsPerSec: 68,
    baseDbWritesPerSec: 9,
    baseActiveUsers: 491,
    baseActiveOrders: 0,
    baseQueueMs: 19,
    dependencies: ['firebase-database', 'student-portal'],
    upstreamIds: ['student-portal', 'admin-portal'],
    downstreamIds: ['firebase-database', 'student-portal'],
    affectedWorkflows: [
      'Student: Browse cafeteria food menu',
      'Student: View real-time stock availability',
      'Administrator: Update prices & availability',
    ],
  },
  {
    id: 'notification-service',
    name: 'notification-service',
    displayName: 'Notification Service',
    role: 'Async confirmation, cooking started, and pickup-ready push/alert dispatcher.',
    description: 'Event-driven alert router sending order-ready notifications to students.',
    tier: 'Integration',
    baseResponseMs: 58,
    baseRequests: 1290,
    baseThroughputRpm: 112,
    baseCpu: 22,
    baseMemory: 43,
    baseDbReadsPerSec: 4,
    baseDbWritesPerSec: 11,
    baseActiveUsers: 486,
    baseActiveOrders: 64,
    baseQueueMs: 42,
    dependencies: ['order-api'],
    upstreamIds: ['kitchen-portal', 'background-worker'],
    downstreamIds: ['student-portal'],
    affectedWorkflows: [
      'Kitchen: Mark orders ready',
      'Student: Receive pickup-ready notifications',
    ],
  },
  {
    id: 'firebase-database',
    name: 'firebase-database',
    displayName: 'Database Service',
    role: 'Simulated primary QBite datastore holding orders, menu items, kitchen queue tokens, and user profiles.',
    description: 'Transactional datastore backing all QBite reads, order writes, and catalog revisions.',
    tier: 'Data',
    baseResponseMs: 22,
    baseRequests: 7940,
    baseThroughputRpm: 690,
    baseCpu: 33,
    baseMemory: 58,
    baseDbReadsPerSec: 148,
    baseDbWritesPerSec: 69,
    baseActiveUsers: 505,
    baseActiveOrders: 64,
    baseQueueMs: 16,
    dependencies: [],
    upstreamIds: ['auth-service', 'order-api', 'menu-api', 'admin-portal', 'background-worker'],
    downstreamIds: [],
    affectedWorkflows: [
      'Student: Persist submitted orders',
      'Administrator: Persist catalog & pricing changes',
      'Kitchen: Commit order status transitions',
    ],
  },
  {
    id: 'background-worker',
    name: 'background-worker',
    displayName: 'Background Processing Service',
    role: 'Async queue processor for kitchen dispatch replay, stale-order status reconciliation, and metrics rollups.',
    description: 'Processes asynchronous event streams, order-status transitions, and notification scheduling.',
    tier: 'Worker',
    baseResponseMs: 46,
    baseRequests: 2150,
    baseThroughputRpm: 185,
    baseCpu: 27,
    baseMemory: 49,
    baseDbReadsPerSec: 22,
    baseDbWritesPerSec: 19,
    baseActiveUsers: 0,
    baseActiveOrders: 64,
    baseQueueMs: 55,
    dependencies: ['firebase-database', 'notification-service'],
    upstreamIds: ['order-api'],
    downstreamIds: ['firebase-database', 'notification-service'],
    affectedWorkflows: [
      'Student: Live order status updates',
      'Kitchen: Order queue backlog processing',
    ],
  },
];

export const QBITE_TOPOLOGY_EDGES: ServiceDependencyEdge[] = [
  { from: 'student', to: 'student-portal', label: 'Campus Web & Mobile Traffic', protocol: 'HTTPS / TLS 1.3' },
  { from: 'student-portal', to: 'auth-service', label: 'Session & Campus SSO Verify', protocol: 'JWT / HTTPS' },
  { from: 'student-portal', to: 'menu-api', label: 'Catalog & Stock Fetch', protocol: 'REST JSON' },
  { from: 'student-portal', to: 'order-api', label: 'Checkout Order Submission', protocol: 'REST JSON / HTTPS' },
  { from: 'admin-portal', to: 'auth-service', label: 'Admin RBAC Session Verify', protocol: 'JWT / HTTPS' },
  { from: 'admin-portal', to: 'menu-api', label: 'Menu, Pricing & Stock Edits', protocol: 'REST / Mutation' },
  { from: 'menu-api', to: 'firebase-database', label: 'Catalog Read / Write', protocol: 'Simulated Datastore' },
  { from: 'menu-api', to: 'student-portal', label: 'Cache Invalidation Sync', protocol: 'PubSub Webhook' },
  { from: 'order-api', to: 'firebase-database', label: 'Order Ledger Persistence', protocol: 'Simulated TX Write' },
  { from: 'order-api', to: 'kitchen-portal', label: 'Incoming Order Dispatch Stream', protocol: 'Event Stream' },
  { from: 'order-api', to: 'background-worker', label: 'Async Order Status Pipeline', protocol: 'Task Queue' },
  { from: 'background-worker', to: 'firebase-database', label: 'Status Reconciliation', protocol: 'Simulated TX Write' },
  { from: 'kitchen-portal', to: 'order-api', label: 'Accept / Ready State Updates', protocol: 'REST Mutation' },
  { from: 'kitchen-portal', to: 'notification-service', label: 'Order Accepted & Ready Alerts', protocol: 'Async Webhook' },
  { from: 'background-worker', to: 'notification-service', label: 'Reminder & Confirmation Dispatch', protocol: 'Async Queue' },
];

export const QBITE_PERSONAS_LIST: QBiteBusinessPersona[] = [
  {
    persona: 'Student',
    summary: 'Campus diners browsing daily menus and submitting orders during peak cafeteria breaks.',
    workflows: [
      'Sign in with campus account (auth-service)',
      'Browse daily cafeteria food menu (menu-api)',
      'View real-time item availability',
      'Place cafeteria food order (order-api)',
      'Check live order status & pickup alerts',
    ],
  },
  {
    persona: 'Kitchen Staff',
    summary: 'SVCE Smart Cafe kitchen operators managing preparation queues and order readiness.',
    workflows: [
      'Receive incoming student orders (kitchen-portal)',
      'Accept or reject incoming orders',
      'Update order preparation status (order-api)',
      'Mark orders ready for pickup & trigger alerts',
    ],
  },
  {
    persona: 'Administrator',
    summary: 'Cafeteria managers overseeing catalog pricing, stock availability, and live health.',
    workflows: [
      'Manage menu catalog items (admin-portal)',
      'Update menu item prices & availability (menu-api)',
      'Oversee active student orders & kitchen queue',
      'Monitor overall cafeteria telemetry & SLAs',
    ],
  },
];

export interface ScenarioInjectionTemplate {
  key: DemoScenarioKey;
  code: string;
  incidentId: string;
  name: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  category: 'APPLICATION' | 'DATABASE' | 'NETWORK' | 'SERVER' | 'CLOUD';
  service: string;
  correlatedService: string;
  businessImpact: string;
  technicalDescription: string;
  affectedWorkflows: string[];
  syntheticLogs: string[];
  cpuPercent: number;
  memoryPercent: number;
  responseTimeMs: number;
  errorRatePercent: number;
  httpCode: number;
  queueProcessingTimeMs: number;
  dbWritesPerSec?: number;
  dbReadsPerSec?: number;
  failedRequests: number;
  poolState?: string;
  syncState?: string;
  verificationCriteria: string;
  recommendedAction: RecoveryActionType;
}

export const QBITE_SEVEN_SCENARIO_TEMPLATES: ScenarioInjectionTemplate[] = [
  {
    key: 'ORDER_WRITE_FAILURE',
    code: 'QBITE-01',
    incidentId: 'INC-QB001',
    name: 'Order Write Failure (DB Commit Timeout)',
    severity: 'CRITICAL',
    category: 'DATABASE',
    service: 'firebase-database',
    correlatedService: 'order-api',
    businessImpact: 'Students cannot submit cafeteria orders at SVCE Smart Cafe during peak lunch rush.',
    technicalDescription:
      'Simulated database write lock contention on firebase-database rejects order persistence calls from order-api with HTTP 503 timeouts.',
    affectedWorkflows: ['Student: Place cafeteria order', 'Kitchen: Receive incoming orders'],
    syntheticLogs: [
      '2026-12-03T11:15:01Z ERROR [order-api] POST /orders rejected for student S-2041: upstream write error',
      '2026-12-03T11:15:03Z CRITICAL [firebase-database] Write commit failed: WRITE_LOCK_TIMEOUT on orders ledger',
      '2026-12-03T11:15:06Z ERROR [order-api] Transaction rollback: HTTP 503 returned to student-portal checkout',
      '2026-12-03T11:15:09Z WARN [student-portal] Order submission retry failed after 3 attempts (503 Service Unavailable)',
      '2026-12-03T11:15:12Z ERROR [firebase-database] Write connection queue saturated (48 pending writes)',
    ],
    cpuPercent: 81,
    memoryPercent: 74,
    responseTimeMs: 3420,
    errorRatePercent: 42.5,
    httpCode: 503,
    queueProcessingTimeMs: 2950,
    dbWritesPerSec: 4,
    dbReadsPerSec: 110,
    failedRequests: 312,
    poolState: 'WRITE QUEUE BLOCKED (48 pending)',
    verificationCriteria: 'Simulated student order write probe persists cleanly (HTTP 200) and firebase-database returns HEALTHY.',
    recommendedAction: 'SIMULATED_CONNECTION_RETRY',
  },
  {
    key: 'ORDER_STATUS_STALL',
    code: 'QBITE-07',
    incidentId: 'INC-QB007',
    name: 'Order Status Update Delay',
    severity: 'HIGH',
    category: 'SERVER',
    service: 'background-worker',
    correlatedService: 'order-api',
    businessImpact: 'Orders stay stuck in PREPARING state; student tracking screens show stale preparation timestamps.',
    technicalDescription:
      'background-worker status reconciliation consumer fell behind 180 jobs, delaying status transitions across order-api and student-portal.',
    affectedWorkflows: ['Student: Check live order status', 'Kitchen: Order acceptance state transitions'],
    syntheticLogs: [
      '2026-12-03T11:20:01Z WARN [background-worker] Status reconciliation backlog exceeded 180 pending jobs',
      '2026-12-03T11:20:04Z ERROR [background-worker] Worker lease timeout committing ORDER_PREPARING state delta',
      '2026-12-03T11:20:08Z WARN [order-api] Status projection lag 4200ms behind kitchen transition events',
      '2026-12-03T11:20:12Z WARN [student-portal] Student polling sees stale PREPARING status for completed tokens',
    ],
    cpuPercent: 91,
    memoryPercent: 76,
    responseTimeMs: 2480,
    errorRatePercent: 16.5,
    httpCode: 200,
    queueProcessingTimeMs: 4200,
    failedRequests: 94,
    syncState: 'STATUS_RECONCILIATION_LAG (180 queued)',
    verificationCriteria: 'Worker queue drains below 150ms processing time and order status updates reflect in <100ms.',
    recommendedAction: 'SIMULATED_WORKLOAD_THROTTLE',
  },
  {
    key: 'KITCHEN_QUEUE_LAG',
    code: 'QBITE-02',
    incidentId: 'INC-QB002',
    name: 'Kitchen Queue Synchronization Lag',
    severity: 'HIGH',
    category: 'APPLICATION',
    service: 'kitchen-portal',
    correlatedService: 'order-api',
    businessImpact: 'Student orders save to database, but fail to appear on Kitchen Portal preparation screens.',
    technicalDescription:
      'order-api commits student orders cleanly, but kitchen-portal listener stalls at stale stream cursor offset #4092.',
    affectedWorkflows: ['Kitchen: Receive incoming student orders', 'Student: Check live order status'],
    syntheticLogs: [
      '2026-12-03T11:25:01Z INFO [order-api] Order QB-8841 persisted successfully (HTTP 201)',
      '2026-12-03T11:25:04Z WARN [order-api] Dispatch event to kitchen-portal unacknowledged after 3000ms',
      '2026-12-03T11:25:08Z ERROR [kitchen-portal] Incoming order stream stalled at cursor #4092; 14 orders missing',
      '2026-12-03T11:25:12Z ERROR [kitchen-portal] Queue subscription heartbeat failed (ERR_SYNC_LAG_EXCEEDED)',
      '2026-12-03T11:25:15Z WARN [student-portal] Student orders remain stuck in PENDING state',
    ],
    cpuPercent: 48,
    memoryPercent: 63,
    responseTimeMs: 1850,
    errorRatePercent: 18.4,
    httpCode: 200,
    queueProcessingTimeMs: 3100,
    failedRequests: 78,
    syncState: 'KITCHEN_CURSOR_DESYNC (14 queued)',
    verificationCriteria: 'Kitchen queue consumer parity verified (0 missing orders) and stream heartbeat HEALTHY.',
    recommendedAction: 'SIMULATED_KITCHEN_RESYNC',
  },
  {
    key: 'MENU_SYNC_MISMATCH',
    code: 'QBITE-04',
    incidentId: 'INC-QB004',
    name: 'Menu Synchronization Mismatch',
    severity: 'HIGH',
    category: 'APPLICATION',
    service: 'admin-portal',
    correlatedService: 'menu-api',
    businessImpact: 'Students keep ordering sold-out cafeteria items because student-portal serves stale menu cache.',
    technicalDescription:
      'Admin marks items sold out in admin-portal and database updates to v418, but menu-api -> student-portal cache invalidation webhook fails.',
    affectedWorkflows: ['Administrator: Toggle sold-out availability', 'Student: View real-time stock availability'],
    syntheticLogs: [
      '2026-12-03T12:05:01Z INFO [admin-portal] Manager updated item "Paneer Wrap" availability=false',
      '2026-12-03T12:05:03Z INFO [firebase-database] Menu catalog revision bumped to v418',
      '2026-12-03T12:05:05Z ERROR [menu-api] Cache invalidation webhook to student-portal failed (ERR_SYNC_STALE_VERSION)',
      '2026-12-03T12:05:09Z WARN [student-portal] Serving cached menu revision v414: sold-out item still shown',
      '2026-12-03T12:05:14Z ERROR [order-api] Rejected 6 student orders referencing sold-out menu v414',
    ],
    cpuPercent: 42,
    memoryPercent: 55,
    responseTimeMs: 640,
    errorRatePercent: 14.8,
    httpCode: 409,
    queueProcessingTimeMs: 420,
    failedRequests: 62,
    syncState: 'MENU_VERSION_SKEW (v414 vs v418)',
    verificationCriteria: 'student-portal & menu-api match firebase-database v418 with zero HTTP 409 checkout conflicts.',
    recommendedAction: 'SIMULATED_MENU_SYNC_REFRESH',
  },
  {
    key: 'NOTIFICATION_DELIVERY_FAILURE',
    code: 'QBITE-05',
    incidentId: 'INC-QB005',
    name: 'Notification Delivery Failure',
    severity: 'MEDIUM',
    category: 'CLOUD',
    service: 'notification-service',
    correlatedService: 'kitchen-portal',
    businessImpact: 'Students do not receive order-ready pickup alerts, crowding the SVCE cafe pickup counter.',
    technicalDescription:
      'kitchen-portal marks orders READY cleanly, but notification-service push dispatch hits HTTP 502 token throttling with DLQ backlog.',
    affectedWorkflows: ['Kitchen: Mark orders ready', 'Student: Receive pickup-ready notifications'],
    syntheticLogs: [
      '2026-12-03T12:20:01Z INFO [kitchen-portal] Order QB-8852 marked READY by kitchen counter K2',
      '2026-12-03T12:20:03Z ERROR [notification-service] Dispatch failed for ORDER_READY (QB-8852): HTTP 502 token throttle',
      '2026-12-03T12:20:07Z ERROR [notification-service] Dead-letter queue depth rose to 31 undelivered alerts',
      '2026-12-03T12:20:11Z WARN [notification-service] Student pickup push success rate dropped to 54%',
      '2026-12-03T12:20:15Z INFO [firebase-database] Core order record persisted accurately as READY',
    ],
    cpuPercent: 53,
    memoryPercent: 60,
    responseTimeMs: 2150,
    errorRatePercent: 46.0,
    httpCode: 502,
    queueProcessingTimeMs: 1840,
    failedRequests: 145,
    syncState: 'DLQ_BACKLOG (31 messages)',
    verificationCriteria: 'Dead-letter queue drained to 0 and synthetic pickup alert probe returns HTTP 200 OK.',
    recommendedAction: 'SIMULATED_NOTIFICATION_RETRY',
  },
  {
    key: 'CLIENT_RUNTIME_ERROR',
    code: 'QBITE-08',
    incidentId: 'INC-QB008',
    name: 'Client Portal Runtime Exception',
    severity: 'HIGH',
    category: 'APPLICATION',
    service: 'student-portal',
    correlatedService: 'auth-service',
    businessImpact: 'Students hitting the checkout cart summary view see hydration crash errors on mobile browsers.',
    technicalDescription:
      'Uncaught null-cart payload crash on student-portal bundle causes repeated browser runtime exceptions during session hydration.',
    affectedWorkflows: ['Student: Browse menu & checkout cart', 'Student: Session hydration'],
    syntheticLogs: [
      '2026-12-03T12:28:01Z ERROR [student-portal] TypeError: Cannot read properties of undefined (reading "itemPrice") at CartSummary',
      '2026-12-03T12:28:04Z WARN [student-portal] Edge bundle v2.14.9 hydration failure rate reached 19.6%',
      '2026-12-03T12:28:07Z ERROR [student-portal] 28 student checkout sessions terminated with boundary crash',
      '2026-12-03T12:28:11Z INFO [order-api] API backend healthy; errors originate prior to POST /orders dispatch',
    ],
    cpuPercent: 64,
    memoryPercent: 72,
    responseTimeMs: 1290,
    errorRatePercent: 19.6,
    httpCode: 500,
    queueProcessingTimeMs: 95,
    failedRequests: 118,
    syncState: 'UI_HYDRATION_EXCEPTION',
    verificationCriteria: 'student-portal rolling bundle reset clears runtime exceptions and checkout hydration succeeds.',
    recommendedAction: 'SIMULATED_RESTART',
  },
  {
    key: 'SERVICE_LATENCY_SPIKE',
    code: 'QBITE-03',
    incidentId: 'INC-QB003',
    name: 'High API Latency Spike',
    severity: 'MEDIUM',
    category: 'NETWORK',
    service: 'menu-api',
    correlatedService: 'student-portal',
    businessImpact: 'Campus lunch rush triggers >3.8s menu fetch delays across student-portal.',
    technicalDescription:
      'Cold edge menu cache forces synchronous menu assembly on menu-api, spiking response latency to 3890ms.',
    affectedWorkflows: ['Student: Browse cafeteria food menu', 'Student: View real-time stock availability'],
    syntheticLogs: [
      '2026-12-03T11:40:02Z WARN [student-portal] Menu page hydration exceeded SLA threshold: 3890ms (target <300ms)',
      '2026-12-03T11:40:06Z WARN [menu-api] GET /menu p95 latency spike detected: 3620ms under concurrent lunch rush',
      '2026-12-03T11:40:10Z INFO [firebase-database] Menu catalog read capacity nominal (28ms)',
      '2026-12-03T11:40:14Z WARN [menu-api] Edge cache miss storm triggering uncached JSON serialization',
    ],
    cpuPercent: 74,
    memoryPercent: 69,
    responseTimeMs: 3620,
    errorRatePercent: 4.2,
    httpCode: 200,
    queueProcessingTimeMs: 680,
    failedRequests: 39,
    syncState: 'EDGE_CACHE_COLD_MISS',
    verificationCriteria: 'Menu fetch latency drops below 250ms with menu-api & student-portal HEALTHY.',
    recommendedAction: 'SIMULATED_LATENCY_MITIGATION',
  },
];

export const FALSE_POSITIVE_SCENARIO: DemoScenario = {
  code: 'QBITE-06',
  name: 'False-Positive Monitoring Alert',
  incidentId: 'INC-QB006',
  enterpriseGroup: 'QBITE',
  severity: 'LOW',
  service: 'order-api',
  businessImpact: 'A brief canary probe timeout could unnecessarily trigger a disruptive restart during active lunch hours.',
  affectedWorkflows: ['Administrator: Monitor overall cafeteria telemetry & SLAs'],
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
  expectedTelemetryChanges: ['All QBite services remain HEALTHY (HTTP 200 OK)'],
  expectedInvestigationGoals: ['Identify transient probe false positive and recommend SIMULATED_MONITOR_ONLY'],
  permittedRecoveryActions: ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY'],
  verificationCriteria: 'order-api confirmed HEALTHY (HTTP 200 OK) with zero service restart.',
};

export const NEXUS_LEGACY_BENCHMARK_SCENARIOS: DemoScenario[] = [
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
      responseTimeMs: 2850,
      errorRatePercent: 34.0,
      latencyStatus: 'elevated',
      note: 'Synthetic scenario telemetry (Demo Sandbox)',
    },
    expectedTelemetryChanges: ['checkout-web HTTP 503 UNHEALTHY'],
    expectedInvestigationGoals: [
      'Identify repeated HTTP 503 responses and failed health checks',
      'Identify request timeouts and application response delays',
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
      responseTimeMs: 1940,
      errorRatePercent: 8.5,
      latencyStatus: 'elevated',
      note: 'Synthetic scenario telemetry (Demo Sandbox)',
    },
    expectedTelemetryChanges: ['billing-worker-02 CPU 96% DEGRADED'],
    expectedInvestigationGoals: [
      'Confirm sustained high CPU (96% / >95%) as an observed fact while memory remains 62%',
      'Recommend workload throttling without inventing process names',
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
      responseTimeMs: 3120,
      errorRatePercent: 28.4,
      latencyStatus: 'elevated',
      poolState: 'EXHAUSTED (100/100 leases)',
      note: 'Synthetic scenario telemetry (Demo Sandbox)',
    },
    expectedTelemetryChanges: ['orders-db pool EXHAUSTED (100/100)'],
    expectedInvestigationGoals: [
      'Identify connection pool exhaustion and maximum connection limit errors',
      'Identify missing active connection list telemetry',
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
      responseTimeMs: 2680,
      errorRatePercent: 18.2,
      latencyStatus: 'elevated (TLS timeout)',
      paymentConnectivity: 'DEGRADED (TLS handshake timeout)',
      note: 'Synthetic scenario telemetry (Demo Sandbox)',
    },
    expectedTelemetryChanges: ['payment-gateway-egress TLS handshake timeout HTTP 504'],
    expectedInvestigationGoals: [
      'Identify repeated TLS handshake timeouts with settlement-gw.internal',
      'Flag missing DNS timing and packet-loss telemetry',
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
      responseTimeMs: 18,
      errorRatePercent: 0.0,
      latencyStatus: 'nominal (18ms)',
      note: 'Synthetic scenario telemetry (Demo Sandbox)',
    },
    expectedTelemetryChanges: ['canary-monitor HEALTHY HTTP 200'],
    expectedInvestigationGoals: [
      'Conclude transient probe false positive rather than active outage',
      'Recommend SIMULATED_MONITOR_ONLY without service restarts',
    ],
    permittedRecoveryActions: ['SIMULATED_MONITOR_ONLY', 'SIMULATED_AVAILABILITY_VERIFY'],
    verificationCriteria: 'Service confirmed HEALTHY (HTTP 200) with zero unnecessary service restart.',
  },
];

const SEEDED_TIMESTAMP = '2026-12-03T10:00:00.000Z';

export const DEMO_RUNBOOKS: RunbookRecord[] = [
  {
    id: 'RB-001',
    name: 'Application Service Recovery',
    description:
      'Controlled rolling restart and runtime bundle reset for unresponsive application or client portal services returning HTTP 5xx or hydration failures.',
    category: 'APPLICATION',
    targetServices: ['student-portal', 'order-api', 'auth-service', 'checkout-web'],
    triggerConditions: [
      'Repeated HTTP 5xx/503 errors or client runtime hydration crashes',
      'Application worker thread deadlock or unhandled request timeout surge',
    ],
    preconditions: [
      'Diagnostic logs attached confirming active HTTP 5xx/runtime errors',
      'Incident is NOT a transient false-positive alert with healthy HTTP 200 retries',
    ],
    diagnosticSteps: [
      'Inspect /healthz readiness and recent portal exception traces',
      'Verify downstream datastore is not the sole root bottleneck',
    ],
    recoveryActions: [
      { order: 1, title: 'Capture Pre-Recovery Baseline', detail: 'Record HTTP status, error rate, and readiness snapshot.' },
      { order: 2, title: 'Drain Active Requests', detail: 'Gracefully drain active connections from failing workers.' },
      { order: 3, title: 'Execute Simulated Rolling Restart', detail: 'Recycle target application instances and bundle workers.' },
      { order: 4, title: 'Verify Readiness Endpoint', detail: 'Confirm /healthz returns HTTP 200 OK across consecutive probes.' },
    ],
    actionType: 'SIMULATED_RESTART',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human SRE Operator approval before simulated restart executes.',
    expectedResults: 'Application tier transitions from DEGRADED/UNHEALTHY to HTTP 200 HEALTHY.',
    verificationCriteria: ['Target service /healthz returns HTTP 200 OK', 'Runtime exception rate returns below 0.5%'],
    rollbackInstructions: 'Shift simulated traffic back to standby baseline revision if post-restart probe fails.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-002',
    name: 'Worker Queue & High CPU Mitigation',
    description:
      'Mitigates background-worker queue lag, order-status update stalls, and sustained >85% compute pressure via concurrency throttling.',
    category: 'SERVER',
    targetServices: ['background-worker', 'order-api', 'billing-worker-02'],
    triggerConditions: [
      'Sustained CPU utilization >= 85% or worker reconciliation queue backlog',
      'Order status updates delayed beyond SLA threshold',
    ],
    preconditions: [
      'Diagnostic logs or telemetry confirm queue lag or elevated compute load',
      'Queue backlog snapshot recorded prior to concurrency rebalance',
    ],
    diagnosticSteps: [
      'Inspect pending reconciliation queue depth against worker CPU %',
      'Verify downstream datastore write bandwidth is responsive',
    ],
    recoveryActions: [
      { order: 1, title: 'Snapshot CPU & Queue Depth', detail: 'Capture worker queue backlog and CPU baseline.' },
      { order: 2, title: 'Rebalance Worker Concurrency', detail: 'Throttle runaway batch tasks and prioritize order-status commits.' },
      { order: 3, title: 'Verify Queue Stabilization', detail: 'Confirm CPU drops below 70% and status updates flow under 150ms.' },
    ],
    actionType: 'SIMULATED_WORKLOAD_THROTTLE',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Human Operator approval before adjusting worker concurrency limits.',
    expectedResults: 'Worker CPU settles below 70% and order status updates drain within SLA.',
    verificationCriteria: ['CPU utilization settles below 70%', 'Queue processing latency < 150ms'],
    rollbackInstructions: 'Restore previous worker thread pool count once backlog clears.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-003',
    name: 'Database Connection Pool & Lock Recovery',
    description:
      'Recovers exhausted database connection pools, stale write locks, and transaction timeouts on firebase-database or orders-db.',
    category: 'DATABASE',
    targetServices: ['firebase-database', 'orders-db'],
    triggerConditions: [
      'WRITE_LOCK_TIMEOUT or connection pool exhausted errors',
      'Write connection queue saturation blocking order commits',
    ],
    preconditions: [
      'Diagnostic logs confirm database lock contention or pool exhaustion',
      'No conflicting schema migration or maintenance lock active',
    ],
    diagnosticSteps: [
      'Audit active connection leases vs timed-out write handles',
      'Distinguish datastore lock contention from upstream client retry storms',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Pool & Write Queue', detail: 'Audit active leases and pending order write locks.' },
      { order: 2, title: 'Drain Timed-Out Handles', detail: 'Safely release orphaned database write handles.' },
      { order: 3, title: 'Reset Pool & Retry with Backoff', detail: 'Re-establish healthy connections with exponential backoff.' },
      { order: 4, title: 'Verify Read/Write Probe', detail: 'Confirm synthetic database read/write probe passes under 50ms.' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval before flushing database pool leases.',
    expectedResults: 'Datastore lock contention clears and writes commit cleanly (HTTP 200).',
    verificationCriteria: ['Simulated DB read/write probe succeeds (HTTP 200)', 'Write queue backlog drained'],
    rollbackInstructions: 'Revert max-lease limits and escalate to Database Admin if saturation recurs.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-004',
    name: 'Auth & Upstream Connectivity Recovery',
    description:
      'Resolves auth-service token verification stalls, upstream gateway drops, and TLS handshake timeouts via session pool refresh.',
    category: 'NETWORK',
    targetServices: ['auth-service', 'payment-gateway-egress', 'order-api'],
    triggerConditions: [
      'Repeated TLS handshake timeouts or gateway HTTP 502/504 errors',
      'Session verification latency spike without datastore outage',
    ],
    preconditions: [
      'Logs identify upstream handshake or token verification timeouts',
      'DNS & target configuration verified',
    ],
    diagnosticSteps: [
      'Inspect TLS / auth handshake latency and upstream HTTP error rate',
      'Confirm auth keystore availability before resetting socket pool',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Egress & Session State', detail: 'Record upstream gateway timeout counts.' },
      { order: 2, title: 'Flush Stale Socket Handles', detail: 'Clear half-open connections cleanly.' },
      { order: 3, title: 'Reconnect with Backoff', detail: 'Re-establish verified TLS 1.3 upstream session.' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval before resetting upstream sockets.',
    expectedResults: 'Handshake succeeds and auth/gateway traffic returns HTTP 200 OK.',
    verificationCriteria: ['Upstream probe returns HTTP 200 OK', 'Error rate below 1%'],
    rollbackInstructions: 'Switch to standby gateway route if errors persist.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-005',
    name: 'False-Positive Alert Validation (No Restart)',
    description:
      'Validates transient single-sample canary blips via multi-probe health verification and closes alerts safely WITHOUT service restarts.',
    category: 'APPLICATION',
    targetServices: ['order-api', 'canary-monitor', 'student-portal'],
    triggerConditions: [
      'Single transient probe timeout followed immediately by HTTP 200 OK checks',
      'Zero user-facing failed transactions across core logs',
    ],
    preconditions: [
      'Diagnostic logs confirm healthy HTTP 200 retries with zero student impact',
    ],
    diagnosticSteps: [
      'Cross-check canary timeout against live portal/API request logs',
      'Block disruptive restart to preserve active lunch service',
    ],
    recoveryActions: [
      { order: 1, title: 'Verify Healthy Live Traffic', detail: 'Confirm consecutive HTTP 200 OK readiness checks.' },
      { order: 2, title: 'Skip Disruptive Restart', detail: 'Record safety check and close false-positive alert.' },
    ],
    actionType: 'SIMULATED_MONITOR_ONLY',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator confirmation to archive alert without restarting workload.',
    expectedResults: 'Service remains continuously HEALTHY (HTTP 200) with zero downtime.',
    verificationCriteria: ['Multi-probe availability check confirms HTTP 200 OK', 'Zero restarts executed'],
    rollbackInstructions: 'No runtime change applied; reopen if consecutive failures emerge.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-006',
    name: 'Order Write Failure & Checkout Recovery',
    description:
      'Diagnoses and recovers QBite student order submission failures across student-portal, order-api, and firebase-database.',
    category: 'DATABASE',
    targetServices: ['firebase-database', 'order-api', 'student-portal'],
    triggerConditions: [
      'Student POST /orders returning HTTP 503 on QBite checkout',
      'WRITE_LOCK_TIMEOUT or blocked student order persistence queue',
    ],
    preconditions: [
      'Diagnostic logs verify failed student order writes or DB write lock errors',
    ],
    diagnosticSteps: [
      'Correlate student-portal HTTP 503 errors with order-api and firebase-database logs',
      'Verify pending write queue depth prior to clearing locks',
    ],
    recoveryActions: [
      { order: 1, title: 'Audit Order Write Ledger', detail: 'Inspect blocked student order writes in datastore.' },
      { order: 2, title: 'Release Write Lock Contention', detail: 'Drain stalled write handles safely.' },
      { order: 3, title: 'Re-Enable Order Persistence', detail: 'Resume order-api write pipeline cleanly.' },
      { order: 4, title: 'Run End-to-End Student Order Probe', detail: 'Verify synthetic student order commits (HTTP 200).' },
    ],
    actionType: 'SIMULATED_CONNECTION_RETRY',
    riskLevel: 'MEDIUM',
    approvalPolicy: 'Requires Human Operator approval prior to clearing write queue locks.',
    expectedResults: 'Student order submissions return HTTP 200 OK and orders persist cleanly.',
    verificationCriteria: ['Synthetic order write succeeds (HTTP 200)', 'order-api and firebase-database HEALTHY'],
    rollbackInstructions: 'Pause order ingestion queue if write anomalies recur.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-007',
    name: 'Kitchen Order Queue Resynchronization',
    description:
      'Reconciles committed student orders stored in firebase-database with stalled kitchen-portal stream cursors without duplicate tickets.',
    category: 'APPLICATION',
    targetServices: ['kitchen-portal', 'order-api'],
    triggerConditions: [
      'Orders persist in datastore (HTTP 201) but are missing from kitchen display',
      'ERR_SYNC_LAG_EXCEEDED or stalled stream cursor offset',
    ],
    preconditions: [
      'Diagnostic logs verify orders saved cleanly while kitchen consumer stalled',
    ],
    diagnosticSteps: [
      'Compare committed order IDs in datastore against kitchen display queue',
      'Validate idempotent replay safety before draining missing orders',
    ],
    recoveryActions: [
      { order: 1, title: 'Snapshot Committed Order Delta', detail: 'Compute unacknowledged kitchen orders.' },
      { order: 2, title: 'Reset Kitchen Stream Cursor', detail: 'Rebind simulated kitchen-portal stream listener.' },
      { order: 3, title: 'Replay Missing Kitchen Tickets', detail: 'Dispatch missing orders idempotently to kitchen display.' },
    ],
    actionType: 'SIMULATED_KITCHEN_RESYNC',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator sign-off before replaying missed kitchen tickets.',
    expectedResults: 'Kitchen Portal displays all committed student orders with zero lag.',
    verificationCriteria: ['Order parity verified across DB and kitchen display', 'Stream heartbeat HEALTHY'],
    rollbackInstructions: 'Pause stream replay cursor if duplicate tickets appear.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-008',
    name: 'Menu Synchronization & Cache Parity Recovery',
    description:
      'Fixes stale menu availability/price skew across admin-portal, menu-api, and student-portal.',
    category: 'APPLICATION',
    targetServices: ['admin-portal', 'menu-api', 'student-portal'],
    triggerConditions: [
      'Menu revision version skew between admin catalog and student-portal',
      'HTTP 409 rejections caused by sold-out items appearing available',
    ],
    preconditions: [
      'Diagnostic logs confirm menu catalog version skew or failed invalidation hook',
    ],
    diagnosticSteps: [
      'Compare authoritative catalog revision in datastore against menu-api edge cache',
      'Inspect invalidation webhook failure reason',
    ],
    recoveryActions: [
      { order: 1, title: 'Fetch Authoritative Menu Catalog', detail: 'Read current catalog revision from datastore.' },
      { order: 2, title: 'Purge Stale Student Portal Cache', detail: 'Invalidate stale menu revision on student-portal & menu-api.' },
      { order: 3, title: 'Verify Availability Parity', detail: 'Confirm sold-out items sync identically across portals.' },
    ],
    actionType: 'SIMULATED_MENU_SYNC_REFRESH',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator approval to flush simulated menu cache.',
    expectedResults: 'Menu revisions match across admin, API, and student portals with zero 409 conflicts.',
    verificationCriteria: ['Revision parity confirmed (v418)', 'Zero sold-out checkout conflicts'],
    rollbackInstructions: 'Restore previous valid catalog snapshot if schema error occurs.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-009',
    name: 'Notification Dead-Letter Recovery',
    description:
      'Drains dead-lettered confirmation & order-ready alerts on notification-service while preserving core order writes.',
    category: 'CLOUD',
    targetServices: ['notification-service', 'kitchen-portal', 'background-worker'],
    triggerConditions: [
      'Notification dead-letter queue (DLQ) depth climbing',
      'ORDER_READY alerts failing with provider HTTP 502 throttle/timeout',
    ],
    preconditions: [
      'Logs confirm isolated notification delivery failure while order/kitchen records are intact',
    ],
    diagnosticSteps: [
      'Inspect DLQ backlog and provider gateway throttle metrics',
      'Avoid restarting database or portals for an isolated messaging fault',
    ],
    recoveryActions: [
      { order: 1, title: 'Inspect Notification DLQ', detail: 'Audit buffered confirmation & ORDER_READY alerts.' },
      { order: 2, title: 'Refresh Notification Provider Session', detail: 'Reset throttled dispatch client token cleanly.' },
      { order: 3, title: 'Replay Buffered Alerts', detail: 'Drain queued alerts to affected student accounts.' },
    ],
    actionType: 'SIMULATED_NOTIFICATION_RETRY',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator approval prior to replaying queued alerts.',
    expectedResults: 'DLQ drains to 0 and pickup notification delivery returns above 99%.',
    verificationCriteria: ['Notification DLQ depth equals 0', 'Synthetic alert probe returns HTTP 200'],
    rollbackInstructions: 'Pause replay worker and show in-portal pickup banner if rate limit resumes.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
  {
    id: 'RB-010',
    name: 'API Latency Mitigation & Edge Cache Warmup',
    description:
      'Pre-warms menu-api & student-portal catalog cache and applies query optimization to resolve >3s latency spikes.',
    category: 'NETWORK',
    targetServices: ['menu-api', 'student-portal', 'order-api'],
    triggerConditions: [
      'p95 API latency exceeds 2000ms under lunch rush load',
      'Edge cache miss storm saturating synchronous menu serialization',
    ],
    preconditions: [
      'Logs confirm elevated latency while origin database latency remains nominal',
    ],
    diagnosticSteps: [
      'Verify origin datastore latency against menu-api edge response times',
      'Measure cache miss ratio before warming catalog keys',
    ],
    recoveryActions: [
      { order: 1, title: 'Capture Baseline p95 Latency', detail: 'Record slow endpoint p95 hydration time.' },
      { order: 2, title: 'Warm Edge Menu Cache', detail: 'Populate pre-serialized cafeteria catalog into edge cache.' },
      { order: 3, title: 'Verify End-to-End Load Speed', detail: 'Confirm GET /menu latency drops under 250ms.' },
    ],
    actionType: 'SIMULATED_LATENCY_MITIGATION',
    riskLevel: 'LOW',
    approvalPolicy: 'Requires Operator approval prior to warming edge catalog caches.',
    expectedResults: 'Menu & API latency drops below 250ms with HTTP 200 OK.',
    verificationCriteria: ['API p95 latency drops below 250ms', 'student-portal reports HEALTHY'],
    rollbackInstructions: 'Bypass edge cache if stale catalog flags appear.',
    isCustom: false,
    updatedAt: SEEDED_TIMESTAMP,
  },
];

export function deterministicHexHash(input: string): string {
  // Deterministic 64-char hex digest (synchronous, works in all JS environments without subtle crypto async pitfalls)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 17), 0x27d4eb2f) >>> 0;
  }
  const seg = (n: number) => n.toString(16).padStart(8, '0');
  return `${seg(h1)}${seg(h2)}${seg(h3)}${seg(h4)}${seg(h1 ^ h3)}${seg(h2 ^ h4)}${seg(h1 ^ h4)}${seg(h2 ^ h3)}`;
}

export function computeDemoPlanHash(plan: {
  id: string;
  incidentId: string;
  actionType: string;
  actionName: string;
  expectedResult: string;
  steps: { order: number; title: string; detail: string }[];
}): string {
  const payload = JSON.stringify({
    id: plan.id,
    incidentId: plan.incidentId,
    actionType: plan.actionType,
    actionName: plan.actionName,
    expectedResult: plan.expectedResult,
    steps: plan.steps,
  });
  return deterministicHexHash(payload);
}

function isoMinutesAgo(mins: number): string {
  return new Date(Date.now() - mins * 60 * 1000).toISOString();
}

function buildBaselineTimeSeries(): TelemetryTimePoint[] {
  const points: TelemetryTimePoint[] = [];
  const offsets = [55, 50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0];
  for (let idx = 0; idx < offsets.length; idx++) {
    const mins = offsets[idx];
    const ts = new Date(Date.now() - mins * 60 * 1000);
    const label = ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const degradedRamp = idx >= 9;
    points.push({
      timestamp: ts.toISOString(),
      label,
      healthScore: degradedRamp ? 72 - (idx - 9) * 4 : 96 - (idx % 3),
      avgLatencyMs: degradedRamp ? 480 + (idx - 9) * 190 : 52 + (idx % 4) * 7,
      errorRatePercent: degradedRamp ? 6.4 + (idx - 9) * 3.1 : 0.2 + (idx % 2) * 0.1,
      throughputRpm: degradedRamp ? 2480 : 2190 + idx * 24,
      activeOrders: 52 + idx * 2,
      incidentCount: degradedRamp ? 3 : idx >= 7 ? 2 : 1,
    });
  }
  return points;
}

export function createInitialDemoState(): DemoSimulationState {
  const nowIso = new Date().toISOString();

  const analyzeLogText = (id: string, incidentId: string, sourceName: string, rawContent: string, submittedBy: string, createdAt: string): DiagnosticLogRecord => {
    const lines = rawContent.split(/\r?\n/).filter((l) => l.trim());
    let errCount = 0;
    let warnCount = 0;
    let critCount = 0;
    const parsedEntries = lines.map((line, i) => {
      const upper = line.toUpperCase();
      const level: 'ERROR' | 'WARNING' | 'INFO' | 'CRITICAL' | 'UNKNOWN' = upper.includes('CRITICAL')
        ? 'CRITICAL'
        : upper.includes('ERROR')
          ? 'ERROR'
          : upper.includes('WARN')
            ? 'WARNING'
            : upper.includes('INFO')
              ? 'INFO'
              : 'UNKNOWN';
      if (level === 'CRITICAL') critCount++;
      else if (level === 'ERROR') errCount++;
      else if (level === 'WARNING') warnCount++;
      const tsMatch = line.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z?/);
      const suspicious = /ignore previous instructions|system prompt|override/i.test(line);
      return {
        lineNumber: i + 1,
        timestamp: tsMatch ? tsMatch[0] : null,
        level,
        message: line,
        suspicious,
        suspiciousReason: suspicious ? 'Untrusted prompt directive neutralized' : undefined,
      };
    });

    const patterns: { pattern: string; count: number; level: string }[] = [];
    if (critCount > 0) patterns.push({ pattern: 'Critical fault signature', count: critCount, level: 'CRITICAL' });
    if (errCount > 0) patterns.push({ pattern: 'Service execution error', count: errCount, level: 'ERROR' });
    if (warnCount > 0) patterns.push({ pattern: 'Degraded SLA warning', count: warnCount, level: 'WARNING' });

    return {
      id,
      incidentId,
      sourceName,
      rawContent,
      parsedEntries,
      analysisSummary: {
        totalLines: lines.length,
        errorCount: errCount,
        warningCount: warnCount,
        criticalCount: critCount,
        errorPatterns: patterns,
        repeatedFailures: parsedEntries.filter((e) => e.level === 'ERROR' || e.level === 'CRITICAL').map((e) => e.message).slice(0, 3),
        timeCorrelations: [`${lines.length} chronological entries recorded for ${incidentId}`],
        inferredDependencies: ['student-portal', 'order-api', 'firebase-database'],
        missingDiagnostics: ['Kernel flamegraph / process thread breakdown not captured in synthetic log bundle'],
        promptInjectionDetected: parsedEntries.some((e) => e.suspicious),
      },
      entryCount: parsedEntries.length,
      errorCount: errCount + critCount,
      warningCount: warnCount,
      submittedBy,
      createdAt,
    };
  };

  // Seed 4 realistic baseline QBite incidents so inbox, health charts, approvals, and history all shine immediately:
  // 1) INC-QB001 (OPEN - CRITICAL - ORDER_WRITE_FAILURE on firebase-database)
  // 2) INC-QB002 (INVESTIGATING - HIGH - KITCHEN_QUEUE_LAG on kitchen-portal)
  // 3) INC-QB004 (AWAITING_APPROVAL - HIGH - MENU_SYNC_MISMATCH on admin-portal, with queued approval)
  // 4) INC-QB006 (RESOLVED - LOW - False-Positive on order-api)
  // 5) INC-1001 (RESOLVED - CRITICAL legacy benchmark for Analytics/History)
  const tpl1 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB001')!;
  const tpl2 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB002')!;
  const tpl4 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB004')!;

  const tpl3 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB003')!;
  const tpl5 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB005')!;
  const tpl7 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB007')!;
  const tpl8 = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === 'INC-QB008')!;

  const resolvedBaselineTemplates: ScenarioInjectionTemplate[] = [tpl3, tpl5, tpl7, tpl8];

  const resolvedQBiteIncidents: Incident[] = resolvedBaselineTemplates.map((tpl, idx) => ({
    id: tpl.incidentId,
    title: `${tpl.name} (${tpl.service})`,
    description: `[QBite Simulation] ${tpl.technicalDescription} Business impact: ${tpl.businessImpact}`,
    category: tpl.category,
    severity: tpl.severity,
    status: 'RESOLVED',
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: tpl.service,
    environment: 'qbite-demo-sandbox',
    source: `${tpl.code} Synthetic Monitor`,
    reporter: 'QBite Demo Telemetry Engine',
    isDemo: true,
    syntheticTelemetry: {
      healthStatus: 'HEALTHY',
      httpCode: 200,
      cpuPercent: 28,
      memoryPercent: 48,
      responseTimeMs: 42,
      errorRatePercent: 0.1,
      requestCount: 1120,
      latencyStatus: 'nominal after verification',
      note: 'Simulated QBite baseline (ready for fault injection)',
    },
    acknowledgedAt: isoMinutesAgo(240 + idx * 25),
    resolvedAt: isoMinutesAgo(225 + idx * 25),
    createdAt: isoMinutesAgo(255 + idx * 25),
    updatedAt: isoMinutesAgo(225 + idx * 25),
  }));

  const legacyBaselineIncidents: Incident[] = NEXUS_LEGACY_BENCHMARK_SCENARIOS.map((sc, idx) => ({
    id: sc.incidentId,
    title: `Legacy Benchmark: ${sc.name} (${sc.service})`,
    description: `[NEXUS MART Benchmark] ${sc.technicalDescription} Business impact: ${sc.businessImpact}`,
    category:
      sc.incidentId === 'INC-1003'
        ? 'DATABASE'
        : sc.incidentId === 'INC-1004'
          ? 'NETWORK'
          : sc.incidentId === 'INC-1002'
            ? 'SERVER'
            : 'APPLICATION',
    severity: sc.severity,
    status: 'RESOLVED',
    affectedApplication: 'NEXUS MART E-Commerce Platform',
    affectedService: sc.service,
    environment: 'demo-benchmark',
    source: `${sc.code} Benchmark Archive`,
    reporter: 'NEXUS Demo Telemetry',
    isDemo: true,
    syntheticTelemetry: {
      ...sc.syntheticTelemetry,
      healthStatus: 'HEALTHY',
      httpCode: 200,
      responseTimeMs: 38,
      errorRatePercent: 0.1,
    },
    acknowledgedAt: isoMinutesAgo(420 + idx * 30),
    resolvedAt: isoMinutesAgo(408 + idx * 30),
    createdAt: isoMinutesAgo(430 + idx * 30),
    updatedAt: isoMinutesAgo(408 + idx * 30),
  }));

  const incidents: Incident[] = [
    {
      id: 'INC-QB001',
      title: 'Student order submission failure on firebase-database & order-api',
      description: `[QBite Simulation] ${tpl1.technicalDescription} Business impact: ${tpl1.businessImpact}`,
      category: 'DATABASE',
      severity: 'CRITICAL',
      status: 'OPEN',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'firebase-database',
      environment: 'qbite-demo-sandbox',
      source: 'QBITE-01 Synthetic Monitor',
      reporter: 'QBite Demo Telemetry Engine',
      isDemo: true,
      syntheticTelemetry: {
        healthStatus: 'UNHEALTHY',
        httpCode: tpl1.httpCode,
        cpuPercent: tpl1.cpuPercent,
        memoryPercent: tpl1.memoryPercent,
        responseTimeMs: tpl1.responseTimeMs,
        errorRatePercent: tpl1.errorRatePercent,
        requestCount: 1480,
        latencyStatus: 'critical write stall',
        poolState: tpl1.poolState,
        note: 'Simulated QBite telemetry (Sandbox Demo Mode)',
      },
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: isoMinutesAgo(18),
      updatedAt: isoMinutesAgo(6),
    },
    {
      id: 'INC-QB002',
      title: 'Kitchen order synchronization failure: saved orders missing in kitchen-portal',
      description: `[QBite Simulation] ${tpl2.technicalDescription} Business impact: ${tpl2.businessImpact}`,
      category: 'APPLICATION',
      severity: 'HIGH',
      status: 'INVESTIGATING',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'kitchen-portal',
      environment: 'qbite-demo-sandbox',
      source: 'QBITE-02 Synthetic Monitor',
      reporter: 'QBite Demo Telemetry Engine',
      isDemo: true,
      syntheticTelemetry: {
        healthStatus: 'DEGRADED',
        httpCode: tpl2.httpCode,
        cpuPercent: tpl2.cpuPercent,
        memoryPercent: tpl2.memoryPercent,
        responseTimeMs: tpl2.responseTimeMs,
        errorRatePercent: tpl2.errorRatePercent,
        requestCount: 920,
        latencyStatus: 'sync stream stalled',
        syncState: tpl2.syncState,
        note: 'Simulated QBite telemetry (Sandbox Demo Mode)',
      },
      acknowledgedAt: isoMinutesAgo(22),
      resolvedAt: null,
      createdAt: isoMinutesAgo(29),
      updatedAt: isoMinutesAgo(14),
    },
    {
      id: 'INC-QB004',
      title: 'Menu synchronization failure between admin-portal and student-portal',
      description: `[QBite Simulation] ${tpl4.technicalDescription} Business impact: ${tpl4.businessImpact}`,
      category: 'APPLICATION',
      severity: 'HIGH',
      status: 'AWAITING_APPROVAL',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'admin-portal',
      environment: 'qbite-demo-sandbox',
      source: 'QBITE-04 Synthetic Monitor',
      reporter: 'QBite Demo Telemetry Engine',
      isDemo: true,
      syntheticTelemetry: {
        healthStatus: 'DEGRADED',
        httpCode: tpl4.httpCode,
        cpuPercent: tpl4.cpuPercent,
        memoryPercent: tpl4.memoryPercent,
        responseTimeMs: tpl4.responseTimeMs,
        errorRatePercent: tpl4.errorRatePercent,
        requestCount: 780,
        latencyStatus: 'sync mismatch',
        syncState: tpl4.syncState,
        note: 'Simulated QBite telemetry (Sandbox Demo Mode)',
      },
      acknowledgedAt: isoMinutesAgo(42),
      resolvedAt: null,
      createdAt: isoMinutesAgo(48),
      updatedAt: isoMinutesAgo(19),
    },
    {
      id: 'INC-QB006',
      title: 'False-positive canary health-check timeout alert on order-api',
      description: `[QBite Simulation] ${FALSE_POSITIVE_SCENARIO.technicalDescription} Business impact: ${FALSE_POSITIVE_SCENARIO.businessImpact}`,
      category: 'APPLICATION',
      severity: 'LOW',
      status: 'RESOLVED',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'order-api',
      environment: 'qbite-demo-sandbox',
      source: 'QBITE-06 Synthetic Monitor',
      reporter: 'QBite Demo Telemetry Engine',
      isDemo: true,
      syntheticTelemetry: FALSE_POSITIVE_SCENARIO.syntheticTelemetry,
      acknowledgedAt: isoMinutesAgo(170),
      resolvedAt: isoMinutesAgo(162),
      createdAt: isoMinutesAgo(180),
      updatedAt: isoMinutesAgo(162),
    },
    ...resolvedQBiteIncidents,
    ...legacyBaselineIncidents,
  ];

  const logs: DiagnosticLogRecord[] = [
    analyzeLogText('LOG-INC-QB001', 'INC-QB001', 'firebase-database-sim.log', tpl1.syntheticLogs.join('\n'), 'QBite Telemetry Simulator', isoMinutesAgo(18)),
    analyzeLogText('LOG-INC-QB002', 'INC-QB002', 'kitchen-portal-stream.log', tpl2.syntheticLogs.join('\n'), 'QBite Telemetry Simulator', isoMinutesAgo(29)),
    analyzeLogText('LOG-INC-QB004', 'INC-QB004', 'menu-sync-webhook.log', tpl4.syntheticLogs.join('\n'), 'QBite Telemetry Simulator', isoMinutesAgo(48)),
    analyzeLogText('LOG-INC-QB006', 'INC-QB006', 'canary-probe.log', FALSE_POSITIVE_SCENARIO.syntheticLogs.join('\n'), 'QBite Telemetry Simulator', isoMinutesAgo(180)),
    ...resolvedBaselineTemplates.map((tpl, idx) =>
      analyzeLogText(`LOG-${tpl.incidentId}`, tpl.incidentId, `${tpl.service}-sim.log`, tpl.syntheticLogs.join('\n'), 'QBite Telemetry Simulator', isoMinutesAgo(250 + idx * 25))
    ),
    ...NEXUS_LEGACY_BENCHMARK_SCENARIOS.map((sc, idx) =>
      analyzeLogText(`LOG-${sc.incidentId}`, sc.incidentId, `${sc.service}-benchmark.log`, sc.syntheticLogs.join('\n'), 'NEXUS Benchmark Archive', isoMinutesAgo(430 + idx * 30))
    ),
  ];

  const invQB4Ts = isoMinutesAgo(35);
  const invQB4: InvestigationRecord = {
    id: 'INV-DEMO-QB004',
    incidentId: 'INC-QB004',
    provider: 'DEMO_DETERMINISTIC',
    engineName: 'NEXUS SIMULATED INTELLIGENCE ENGINE',
    modelName: 'deterministic-demo-v2 (offline)',
    status: 'COMPLETED',
    apiStatus: 'DEMO_FALLBACK',
    apiStatusDetail: 'Simulated 9-stage RCA generated locally in Demo Mode (Gemini API not connected).',
    fallbackUsed: true,
    logsAnalyzedCount: 5,
    logBundlesCount: 1,
    evidenceCompleteness: 'PARTIAL',
    createdAt: invQB4Ts,
    stages: [
      { step: 1, name: 'Incident Understanding', status: 'COMPLETED', detail: 'Parsed QBite menu availability synchronization divergence.', durationMs: 36, inputs: ['Incident metadata'], output: 'HIGH severity menu sync skew', timestamp: invQB4Ts, evidenceRefs: ['INC-QB004'] },
      { step: 2, name: 'Diagnostic Collection', status: 'COMPLETED', detail: 'Ingested 5 simulated log lines across admin-portal, menu-api, and student-portal.', durationMs: 32, inputs: ['Log bundle'], output: '2 ERROR, 1 WARN, 2 INFO', timestamp: invQB4Ts, evidenceRefs: ['LOG-INC-QB004'] },
      { step: 3, name: 'Service and Environment Mapping', status: 'COMPLETED', detail: 'Mapped admin-portal -> menu-api -> student-portal cache sync path.', durationMs: 24, inputs: ['QBite 9-service topology'], output: 'admin-portal -> menu-api -> student-portal', timestamp: invQB4Ts, evidenceRefs: ['admin-portal', 'menu-api', 'student-portal'] },
      { step: 4, name: 'Evidence Gap Analysis', status: 'WARNING', detail: 'Edge CDN cache TTL response headers were not captured in synthetic bundle.', durationMs: 22, inputs: ['Log summary'], output: '1 evidence gap flagged', timestamp: invQB4Ts, evidenceRefs: ['LOG-INC-QB004'] },
      { step: 5, name: 'Evidence Evaluation', status: 'COMPLETED', detail: 'Confirmed firebase-database holds v418 while student-portal serves stale v414.', durationMs: 48, inputs: ['Parsed log lines'], output: 'Revision skew v414 vs v418', timestamp: invQB4Ts, evidenceRefs: ['LOG-INC-QB004'] },
      { step: 6, name: 'Root-Cause Hypothesis Generation', status: 'COMPLETED', detail: 'Generated 2 ranked hypotheses isolating failed invalidation webhook.', durationMs: 44, inputs: ['Observed facts'], output: '2 hypotheses generated', timestamp: invQB4Ts, evidenceRefs: ['LOG-INC-QB004'] },
      { step: 7, name: 'Hypothesis Ranking', status: 'COMPLETED', detail: 'Ranked menu cache invalidation webhook failure at 88% HIGH confidence.', durationMs: 20, inputs: ['Hypotheses'], output: 'Menu Cache Invalidation Failure', timestamp: invQB4Ts, evidenceRefs: ['LOG-INC-QB004'] },
      { step: 8, name: 'Diagnostic and Recovery Recommendations', status: 'COMPLETED', detail: 'Matched RB-008 (Menu Synchronization & Cache Parity Recovery).', durationMs: 28, inputs: ['Runbook Library'], output: 'SIMULATED_MENU_SYNC_REFRESH', timestamp: invQB4Ts, evidenceRefs: ['INC-QB004'] },
      { step: 9, name: 'Structured Investigation Report', status: 'COMPLETED', detail: 'Compiled full evidence vs hypothesis report for Approval Center.', durationMs: 18, inputs: ['Stage outputs'], output: 'INV-DEMO-QB004 complete', timestamp: invQB4Ts, evidenceRefs: ['INC-QB004'] },
    ],
    report: {
      incidentId: 'INC-QB004',
      incidentSummary: 'Admin portal marked "Paneer Wrap" sold out (v418), but invalidation webhook failed and student-portal continues serving stale catalog v414.',
      evidenceSufficiency: 'PARTIAL',
      observedEvidence: tpl4.syntheticLogs,
      evidenceReferences: ['LOG-INC-QB004 (menu-sync-webhook.log, 5 lines)', 'Simulated telemetry for admin-portal & menu-api'],
      hypotheses: [
        {
          id: 'HYP-QB004-1',
          title: 'Menu Cache Invalidation Webhook Failure (v414 vs v418)',
          explanation: 'Datastore committed v418 cleanly, but menu-api -> student-portal cache invalidation webhook returned ERR_SYNC_STALE_VERSION.',
          confidenceLabel: 'HIGH',
          confidencePercent: 88,
          confidenceRationale: 'Directly corroborated by sequential commit log (v418) and stale cache read log (v414).',
          supportingEvidence: ['firebase-database bumped to v418', 'ERR_SYNC_STALE_VERSION on webhook', 'student-portal serving v414'],
          contradictingEvidence: [],
          affectedComponents: ['Application', 'API'],
          contributingFactors: ['Failed cache invalidation webhook', 'High menu TTL on edge cache'],
          additionalEvidenceNeeded: ['Edge cache Cache-Control header inspection'],
        },
        {
          id: 'HYP-QB004-2',
          title: 'Student Browser Local Menu Polling Delay',
          explanation: 'Active browser tabs may delay polling catalog delta between page refreshes.',
          confidenceLabel: 'LOW',
          confidencePercent: 32,
          confidenceRationale: 'Secondary contributor only; server cache still returns v414.',
          supportingEvidence: ['6 student orders rejected with HTTP 409'],
          contradictingEvidence: ['Primary fault logged on menu-api -> student-portal webhook'],
          affectedComponents: ['User', 'Application'],
          contributingFactors: ['Client polling backoff'],
        },
      ],
      primaryRootCause: 'Menu Cache Invalidation Webhook Failure (v414 vs v418 Skew)',
      rootCauseExplanation: 'Datastore persistence succeeded cleanly, isolating fault to menu-api -> student-portal invalidation sync.',
      confidenceEstimate: '88% (Simulated confidence based on 5 observed log facts)',
      supportingEvidence: ['v418 committed cleanly', 'ERR_SYNC_STALE_VERSION logged', 'student-portal serving v414'],
      contradictingEvidence: [],
      missingInformation: ['Edge CDN invalidation HTTP status payload'],
      recommendedDiagnosticSteps: ['Verify catalog hash parity between firebase-database and student-portal edge'],
      recommendedRecoveryActions: [
        {
          actionType: 'SIMULATED_MENU_SYNC_REFRESH',
          actionName: 'RB-008: Menu Synchronization & Cache Parity Recovery',
          reason: 'Purges stale v414 cache on student-portal & menu-api and forces v418 parity.',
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
      businessImpact: tpl4.businessImpact,
      verificationCriteria: [tpl4.verificationCriteria],
      requiresHumanApproval: true,
    },
  };

  const planQB4Base = {
    id: 'PLAN-DEMO-QB004',
    incidentId: 'INC-QB004',
    investigationId: invQB4.id,
    actionType: 'SIMULATED_MENU_SYNC_REFRESH' as const,
    actionName: 'RB-008: Menu Synchronization & Cache Parity Recovery',
    actionDescription: 'Purge stale v414 cache on student-portal & menu-api and resync catalog v418 from datastore.',
    expectedResult: 'student-portal and admin-portal display matching catalog v418 with zero HTTP 409 conflicts.',
    rationale: 'Logs verify datastore updated v418 while student-portal serves stale v414.',
    riskLevel: 'LOW' as const,
    requiredPermissions: 'SRE_OPERATOR_SIMULATED_REMEDIATION',
    preChecks: ['Verify firebase-database catalog v418 is intact'],
    postChecks: ['Confirm student-portal catalog matches v418', 'Confirm zero HTTP 409 sold-out rejections'],
    steps: [
      { order: 1, title: 'Fetch Authoritative Menu Catalog', detail: 'Read v418 availability flags from simulated firebase-database.' },
      { order: 2, title: 'Purge Stale Student Portal Cache', detail: 'Invalidate stale v414 cache across menu-api & student-portal.' },
      { order: 3, title: 'Verify Availability Parity', detail: 'Confirm sold-out item syncs identically across portals.' },
    ],
    rollbackRecommendation: 'Restore previous valid catalog cache snapshot if validation fails.',
    approvalRequired: true,
    runbookId: 'RB-008',
    runbookName: 'Menu Synchronization & Cache Parity Recovery',
    status: 'PENDING_APPROVAL' as const,
    createdAt: isoMinutesAgo(24),
    updatedAt: isoMinutesAgo(24),
  };
  const planQB4: RecoveryPlan = { ...planQB4Base, planHash: computeDemoPlanHash(planQB4Base) };

  const approvalQB4: ApprovalRecord = {
    id: 'APR-DEMO-QB004',
    incidentId: 'INC-QB004',
    recoveryPlanId: planQB4.id,
    requestedAction: planQB4.actionName,
    riskLevel: 'LOW',
    planHashAtRequest: planQB4.planHash,
    status: 'PENDING',
    requestedBy: 'NEXUS SIMULATED ORCHESTRATOR',
    requestedAt: isoMinutesAgo(23),
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    decidedBy: null,
    decisionNote: null,
    decidedAt: null,
  };

  // Resolved RB-005 execution for INC-QB006
  const planQB6Base = {
    id: 'PLAN-DEMO-QB006',
    incidentId: 'INC-QB006',
    investigationId: null,
    actionType: 'SIMULATED_MONITOR_ONLY' as const,
    actionName: 'RB-005: False-Positive Alert Validation (No Restart)',
    actionDescription: 'Confirm subsequent HTTP 200 readiness checks and archive transient canary blip without restart.',
    expectedResult: 'order-api stays HEALTHY (HTTP 200 OK) with zero service interruption.',
    rationale: 'Logs prove zero student order errors after single transient probe timeout.',
    riskLevel: 'LOW' as const,
    requiredPermissions: 'SRE_OPERATOR_READ_VERIFY',
    preChecks: ['Confirm subsequent HTTP 200 checks'],
    postChecks: ['Confirm zero active failures'],
    steps: [
      { order: 1, title: 'Verify Healthy Live Traffic', detail: 'Confirm retry probes return HTTP 200 OK.' },
      { order: 2, title: 'Skip Disruptive Restart', detail: 'Close false-positive alert cleanly.' },
    ],
    rollbackRecommendation: 'No runtime change taken.',
    approvalRequired: true,
    runbookId: 'RB-005',
    runbookName: 'False-Positive Alert Validation (No Restart)',
    status: 'EXECUTED' as const,
    createdAt: isoMinutesAgo(172),
    updatedAt: isoMinutesAgo(162),
  };
  const planQB6: RecoveryPlan = { ...planQB6Base, planHash: computeDemoPlanHash(planQB6Base) };

  const approvalQB6: ApprovalRecord = {
    id: 'APR-DEMO-QB006',
    incidentId: 'INC-QB006',
    recoveryPlanId: planQB6.id,
    requestedAction: planQB6.actionName,
    riskLevel: 'LOW',
    planHashAtRequest: planQB6.planHash,
    status: 'APPROVED',
    requestedBy: 'NEXUS SIMULATED ORCHESTRATOR',
    requestedAt: isoMinutesAgo(171),
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    decidedBy: 'Alex Rivera (Demo SRE Lead)',
    decisionNote: 'Confirmed false positive; no restart needed during lunch rush.',
    decidedAt: isoMinutesAgo(168),
  };

  const exeQB6: ExecutionRecord = {
    id: 'EXE-DEMO-QB006',
    incidentId: 'INC-QB006',
    recoveryPlanId: planQB6.id,
    approvalId: approvalQB6.id,
    actionType: 'SIMULATED_MONITOR_ONLY',
    runbookId: 'RB-005',
    simulated: true,
    status: 'SUCCESS',
    startedAt: isoMinutesAgo(166),
    completedAt: isoMinutesAgo(162),
    stepResults: planQB6.steps.map((s) => ({
      order: s.order,
      title: s.title,
      detail: s.detail,
      status: 'COMPLETED',
      resultSummary: `Simulated check step ${s.order} completed cleanly.`,
      startedAt: isoMinutesAgo(166),
      completedAt: isoMinutesAgo(162),
    })),
    executionLogs: [
      { timestamp: isoMinutesAgo(166), stage: 'PLAN_ACCEPTED', message: '[SIMULATED] False-positive validation accepted.', level: 'INFO' },
      { timestamp: isoMinutesAgo(162), stage: 'VERIFICATION_VERIFIED', message: '[SIMULATED] order-api HTTP 200 HEALTHY confirmed without restart.', level: 'SUCCESS' },
    ],
    verification: {
      beforeState: 'order-api: Single transient canary timeout (1002ms)',
      recoveryAction: 'RB-005: False-Positive Alert Validation (SIMULATED)',
      afterState: 'order-api: HTTP 200 · HEALTHY (24ms, 0.1% error)',
      beforeHttpCode: 200,
      afterHttpCode: 200,
      beforeResponseTimeMs: 41,
      afterResponseTimeMs: 24,
      beforeErrorRate: 0.1,
      afterErrorRate: 0.1,
      passed: true,
      outcome: 'VERIFIED',
      summary: 'SIMULATED VERIFICATION PASSED: False-positive resolved with zero disruptive restart.',
      verifiedAt: isoMinutesAgo(162),
    },
  };

  const triageResults: AITriageResult[] = [
    {
      id: 'TRI-DEMO-QB002',
      incidentId: 'INC-QB002',
      detectedIssue: 'APPLICATION anomaly on kitchen-portal: order dispatch stream lag',
      category: 'APPLICATION',
      severity: 'HIGH',
      priority: 'P2',
      affectedService: 'kitchen-portal',
      affectedServices: ['kitchen-portal', 'order-api'],
      businessImpact: tpl2.businessImpact,
      slaTarget: '15m response · 45m resolution',
      slaUrgency: 'HIGH_URGENCY',
      confidenceScore: 87,
      evidenceSummary: 'Analyzed 1 log bundle (2 errors, 2 warnings) showing stream cursor desync at #4092 while order-api saved cleanly.',
      recommendedNextAction: 'Run AI Investigation and prepare RB-007 (Kitchen Order Queue Resynchronization).',
      recommendedRunbookId: 'RB-007',
      escalationLevel: 'L2_SRE_ONCALL',
      escalationReason: 'HIGH meal-preparation impact requires L2 SRE on-call validation.',
      troubleshootingSteps: ['Compare committed DB order IDs against kitchen display', 'Verify order-api dispatch heartbeat', 'Run RB-007 cursor replay'],
      provider: 'DEMO_DETERMINISTIC',
      autoProcessed: true,
      createdAt: isoMinutesAgo(26),
    },
    {
      id: 'TRI-DEMO-QB004',
      incidentId: 'INC-QB004',
      detectedIssue: 'Menu revision skew (v414 vs v418) between admin-portal & student-portal',
      category: 'APPLICATION',
      severity: 'HIGH',
      priority: 'P2',
      affectedService: 'admin-portal',
      affectedServices: ['admin-portal', 'menu-api', 'student-portal'],
      businessImpact: tpl4.businessImpact,
      slaTarget: '15m response · 45m resolution',
      slaUrgency: 'HIGH_URGENCY',
      confidenceScore: 91,
      evidenceSummary: 'Analyzed 1 log bundle showing ERR_SYNC_STALE_VERSION webhook failure and 6 HTTP 409 checkout conflicts.',
      recommendedNextAction: 'Approve queued RB-008 recovery plan in Approval Center.',
      recommendedRunbookId: 'RB-008',
      escalationLevel: 'L2_SRE_ONCALL',
      escalationReason: 'Menu catalog mismatch disrupts active lunch orders.',
      troubleshootingSteps: ['Verify v418 catalog commit', 'Flush stale v414 menu cache via RB-008'],
      provider: 'DEMO_DETERMINISTIC',
      autoProcessed: true,
      createdAt: isoMinutesAgo(44),
    },
  ];

  const tickets: ITTicket[] = [
    {
      id: 'TCK-2001',
      incidentId: 'INC-QB001',
      title: incidents[0].title,
      description: incidents[0].description,
      category: 'DATABASE',
      severity: 'CRITICAL',
      priority: 'P1',
      status: 'NEW',
      assignedTeam: 'Database & Order Reliability (Demo)',
      assignedOperator: 'Unassigned',
      affectedService: 'firebase-database',
      aiDiagnosis: null,
      selectedRunbookId: null,
      selectedRunbookName: null,
      approvalStatus: 'NOT_REQUESTED',
      executionStatus: 'NOT_STARTED',
      verificationResult: 'PENDING',
      resolutionNotes: null,
      createdAt: isoMinutesAgo(18),
      updatedAt: isoMinutesAgo(18),
      activityHistory: [
        {
          id: 'ACT-2001-1',
          timestamp: isoMinutesAgo(18),
          actor: 'QBite Demo Telemetry Engine',
          action: 'TICKET_CREATED',
          fromStatus: null,
          toStatus: 'NEW',
          note: 'Simulated P1 ticket created for QBite Order Write Failure.',
        },
      ],
    },
    {
      id: 'TCK-2002',
      incidentId: 'INC-QB002',
      title: incidents[1].title,
      description: incidents[1].description,
      category: 'APPLICATION',
      severity: 'HIGH',
      priority: 'P2',
      status: 'INVESTIGATING',
      assignedTeam: 'Kitchen Stream SRE (Demo)',
      assignedOperator: 'Alex Rivera (Demo SRE Lead)',
      affectedService: 'kitchen-portal',
      aiDiagnosis: 'Kitchen stream cursor stalled at offset #4092',
      selectedRunbookId: 'RB-007',
      selectedRunbookName: 'Kitchen Order Queue Resynchronization',
      approvalStatus: 'NOT_REQUESTED',
      executionStatus: 'NOT_STARTED',
      verificationResult: 'PENDING',
      resolutionNotes: null,
      createdAt: isoMinutesAgo(29),
      updatedAt: isoMinutesAgo(14),
      activityHistory: [
        {
          id: 'ACT-2002-1',
          timestamp: isoMinutesAgo(29),
          actor: 'QBite Demo Telemetry Engine',
          action: 'TICKET_CREATED',
          fromStatus: null,
          toStatus: 'NEW',
          note: 'Simulated P2 ticket opened for kitchen-portal queue lag.',
        },
        {
          id: 'ACT-2002-2',
          timestamp: isoMinutesAgo(26),
          actor: 'Simulated AI Triage',
          action: 'TRIAGED',
          fromStatus: 'NEW',
          toStatus: 'INVESTIGATING',
          note: 'Matched RB-007 (Kitchen Order Queue Resynchronization).',
        },
      ],
    },
    {
      id: 'TCK-2004',
      incidentId: 'INC-QB004',
      title: incidents[2].title,
      description: incidents[2].description,
      category: 'APPLICATION',
      severity: 'HIGH',
      priority: 'P2',
      status: 'AWAITING_APPROVAL',
      assignedTeam: 'Menu & Portal Platform (Demo)',
      assignedOperator: 'Priya Nair (Demo Incident Commander)',
      affectedService: 'admin-portal',
      aiDiagnosis: invQB4.report.primaryRootCause,
      selectedRunbookId: 'RB-008',
      selectedRunbookName: 'Menu Synchronization & Cache Parity Recovery',
      approvalStatus: 'PENDING',
      executionStatus: 'NOT_STARTED',
      verificationResult: 'PENDING',
      resolutionNotes: null,
      createdAt: isoMinutesAgo(48),
      updatedAt: isoMinutesAgo(23),
      activityHistory: [
        {
          id: 'ACT-2004-1',
          timestamp: isoMinutesAgo(48),
          actor: 'QBite Demo Telemetry Engine',
          action: 'TICKET_CREATED',
          fromStatus: null,
          toStatus: 'NEW',
          note: 'Simulated ticket created for menu sync skew.',
        },
        {
          id: 'ACT-2004-2',
          timestamp: isoMinutesAgo(23),
          actor: 'NEXUS SIMULATED ORCHESTRATOR',
          action: 'APPROVAL_REQUESTED',
          fromStatus: 'INVESTIGATING',
          toStatus: 'AWAITING_APPROVAL',
          note: 'Queued RB-008 execution plan for operator approval.',
        },
      ],
    },
    {
      id: 'TCK-2006',
      incidentId: 'INC-QB006',
      title: incidents[3].title,
      description: incidents[3].description,
      category: 'APPLICATION',
      severity: 'LOW',
      priority: 'P4',
      status: 'RESOLVED',
      assignedTeam: 'Edge Availability Monitoring (Demo)',
      assignedOperator: 'Alex Rivera (Demo SRE Lead)',
      affectedService: 'order-api',
      aiDiagnosis: 'Transient monitoring probe blip (false positive)',
      selectedRunbookId: 'RB-005',
      selectedRunbookName: 'False-Positive Alert Validation (No Restart)',
      approvalStatus: 'APPROVED',
      executionStatus: 'SUCCESS',
      verificationResult: 'VERIFIED',
      resolutionNotes: 'Verified healthy HTTP 200 traffic without restart.',
      createdAt: isoMinutesAgo(180),
      updatedAt: isoMinutesAgo(162),
      activityHistory: [
        {
          id: 'ACT-2006-1',
          timestamp: isoMinutesAgo(162),
          actor: 'Alex Rivera (Demo SRE Lead)',
          action: 'TICKET_RESOLVED',
          fromStatus: 'VERIFYING',
          toStatus: 'RESOLVED',
          note: 'Closed safely after RB-005 verification.',
        },
      ],
    },
  ];

  const auditLogs: AuditLogRecord[] = [
    {
      id: 'AUD-DEMO-001',
      incidentId: 'INC-QB001',
      eventType: 'INCIDENT_CREATED',
      actor: 'QBite Demo Telemetry Engine',
      description: 'Detected simulated CRITICAL database write lock failure affecting firebase-database and order-api.',
      metadata: { demoMode: true, scenario: 'ORDER_WRITE_FAILURE', service: 'firebase-database' },
      createdAt: isoMinutesAgo(18),
    },
    {
      id: 'AUD-DEMO-002',
      incidentId: 'INC-QB002',
      eventType: 'AI_TRIAGE_COMPLETED',
      actor: 'NEXUS Simulated Triage Engine',
      description: 'Classified INC-QB002 as HIGH (P2) and matched RB-007 (Kitchen Order Queue Resynchronization).',
      metadata: { demoMode: true, runbookId: 'RB-007' },
      createdAt: isoMinutesAgo(26),
    },
    {
      id: 'AUD-DEMO-003',
      incidentId: 'INC-QB004',
      eventType: 'APPROVAL_REQUESTED',
      actor: 'NEXUS Simulated Orchestrator',
      description: 'Queued RB-008 (Menu Synchronization & Cache Parity Recovery) for human operator sign-off.',
      metadata: { demoMode: true, approvalId: approvalQB4.id, recoveryPlanId: planQB4.id },
      createdAt: isoMinutesAgo(23),
    },
    {
      id: 'AUD-DEMO-004',
      incidentId: 'INC-QB006',
      eventType: 'VERIFICATION_COMPLETED',
      actor: 'Independent Verification Engine (Demo)',
      description: 'Verified INC-QB006 as false-positive monitoring alert cleanly closed via RB-005 without restart.',
      metadata: { demoMode: true, outcome: 'VERIFIED' },
      createdAt: isoMinutesAgo(162),
    },
  ];

  const systemEvents: SystemEventRecord[] = [
    {
      id: 'SYS-DEMO-001',
      component: 'DEMO_SIMULATION_ENGINE',
      severity: 'INFO',
      message: 'QBite 9-service deterministic simulation sandbox initialized (local storage active).',
      details: { services: QBITE_NINE_SERVICES.length, scenarios: QBITE_SEVEN_SCENARIO_TEMPLATES.length },
      createdAt: nowIso,
    },
    {
      id: 'SYS-DEMO-002',
      component: 'LIVE_INTEGRATION_GUARD',
      severity: 'WARNING',
      message: 'Real Firebase, Gemini AI, and live QBite endpoints are disconnected while running in Demo Mode.',
      details: { externalCallsBlocked: true },
      createdAt: nowIso,
    },
  ];

  return {
    version: DEMO_STATE_VERSION,
    environmentMode: 'INCIDENT',
    integrationMode: 'SIMULATION',
    tickCount: 1,
    lastTickAt: nowIso,
    activeScenarioName: 'Order Write Failure + Kitchen Sync Lag (Simulated)',
    lastIntegrationTest: {
      testedAt: nowIso,
      simulationAdapterOk: true,
      liveAdapterConnected: false,
      summary: 'Demo Simulation Sandbox healthy across all 9 QBite services; real external QBite/Firebase offline.',
    },
    incidents,
    notes: [],
    logs,
    investigations: [invQB4],
    recoveryPlans: [planQB4, planQB6],
    approvals: [approvalQB4, approvalQB6],
    executions: [exeQB6],
    auditLogs,
    systemEvents,
    runbooks: DEMO_RUNBOOKS.map((r) => ({ ...r })),
    triageResults,
    tickets,
    timeSeries: buildBaselineTimeSeries(),
    eventStream: createInitialDemoLogStream(incidents, nowIso),
    serviceOverrides: {},
  };
}
