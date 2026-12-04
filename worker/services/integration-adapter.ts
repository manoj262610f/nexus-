import type {
  FutureRecoveryCapability,
  IntegrationStatusReport,
  QBiteIntegrationMode,
  ServiceHealthStatus,
  VirtualService,
} from '../../src/types/nexus';
import type { WorkerEnv } from '../types/env';

/**
 * Future QBite domain contracts — typed interfaces prepared without assuming
 * real external Firebase collection paths or database schemas ahead of final wiring.
 */
export interface QBiteStudentUserDomain {
  studentId: string;
  campusEmailMasked: string;
  authState: 'SIGNED_IN' | 'SESSION_EXPIRED' | 'UNAUTHENTICATED';
  lastLoginAt: string;
}

export interface QBiteMenuItemDomain {
  itemId: string;
  itemName: string;
  category: string;
  priceInr: number;
  adminConfiguredAvailable: boolean;
  studentPortalDisplayedAvailable: boolean;
  syncLagSeconds: number;
  updatedAt: string;
}

export interface QBiteOrderDomain {
  orderId: string;
  studentId: string;
  itemCount: number;
  totalAmountInr: number;
  databasePersisted: boolean;
  kitchenQueueVisible: boolean;
  status: 'PENDING' | 'ACCEPTED' | 'PREPARING' | 'READY' | 'REJECTED' | 'FAILED_WRITE';
  createdAt: string;
  updatedAt: string;
}

export interface QBiteKitchenEventDomain {
  eventId: string;
  orderId: string;
  action: 'INCOMING_RECEIVED' | 'ACCEPTED' | 'PREPARING' | 'READY' | 'REJECTED' | 'SYNC_MISSED';
  kitchenStation: string;
  occurredAt: string;
}

export interface QBiteNotificationEventDomain {
  notificationId: string;
  orderId: string;
  recipientStudentId: string;
  channel: 'IN_APP' | 'PUSH' | 'SMS_GATEWAY';
  triggerStatus: 'CONFIRMED' | 'READY';
  deliveryState: 'DELIVERED' | 'DROPPED' | 'DELAYED';
  errorMessage?: string;
  timestamp: string;
}

export interface QBiteServiceTelemetryDomain {
  serviceId: string;
  healthStatus: ServiceHealthStatus;
  responseTimeMs: number;
  errorRatePercent: number;
  requestCount: number;
  checkedAt: string;
}

export interface QBiteReadOnlyCheckResult {
  checkName: string;
  sourceAdapter: 'QBiteSimulationAdapter' | 'QBiteLiveAdapter';
  simulated: boolean;
  ok: boolean;
  detail: string;
  checkedAt: string;
}

export interface QBiteIntegrationAdapter {
  readonly mode: QBiteIntegrationMode;
  readonly isSimulated: boolean;
  readonly isConnected: boolean;
  checkServiceHealth(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
  fetchRecentTelemetry(services: VirtualService[]): Promise<QBiteServiceTelemetryDomain[]>;
  checkRecentOrderFailures(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
  checkDatabaseErrorSignals(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
  checkMenuSyncStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
  checkKitchenQueueSyncStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
  checkNotificationDeliveryStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult>;
}

export const QBITE_INTEGRATION_NOTICE =
  'QBite live integration is prepared but not connected. The current environment is using synthetic demonstration data.';

export const FUTURE_RECOVERY_CAPABILITIES: FutureRecoveryCapability[] = [
  {
    actionType: 'SIMULATED_CONNECTION_RETRY',
    actionName: 'Database Write Pool & Connection Retry',
    targetService: 'firebase-database',
    requiredPermissions: ['qbite.ops.db.read_health', 'qbite.ops.connection.reset'],
    preconditions: ['Verified write error correlation on order-api -> firebase-database', 'Active incident open'],
    verificationMethod: 'Synthetic/canary student order write probe succeeds with HTTP 200',
    rollbackStrategy: 'Restore prior pool timeout parameters and escalate to database administrator',
    requiresHumanApproval: true,
    executionStatus: 'SIMULATION_ONLY',
  },
  {
    actionType: 'SIMULATED_KITCHEN_RESYNC',
    actionName: 'Kitchen Order Queue Resynchronization',
    targetService: 'kitchen-portal',
    requiredPermissions: ['qbite.ops.kitchen.sync_replay'],
    preconditions: ['Confirmed committed orders missing from kitchen queue view'],
    verificationMethod: 'Order count parity verified between order persistence and kitchen-portal stream',
    rollbackStrategy: 'Pause replay cursor and revert queue consumer offset safely',
    requiresHumanApproval: true,
    executionStatus: 'SIMULATION_ONLY',
  },
  {
    actionType: 'SIMULATED_MENU_SYNC_REFRESH',
    actionName: 'Admin-to-Student Menu Cache Invalidation & Refresh',
    targetService: 'admin-portal',
    requiredPermissions: ['qbite.ops.menu.cache_invalidate'],
    preconditions: ['Admin item availability differs from student-portal menu projection'],
    verificationMethod: 'Menu version hash matches across admin-portal, firebase-database, and student-portal',
    rollbackStrategy: 'Rehydrate last known consistent menu snapshot',
    requiresHumanApproval: true,
    executionStatus: 'SIMULATION_ONLY',
  },
  {
    actionType: 'SIMULATED_LATENCY_MITIGATION',
    actionName: 'Student Portal & Order API Latency Mitigation',
    targetService: 'student-portal',
    requiredPermissions: ['qbite.ops.api.throttle_adjust'],
    preconditions: ['Observed response time > 1500ms without DB outage'],
    verificationMethod: 'Menu fetch p95 latency returns below 250ms with HTTP 200',
    rollbackStrategy: 'Restore prior concurrency and cache TTL configuration',
    requiresHumanApproval: true,
    executionStatus: 'SIMULATION_ONLY',
  },
  {
    actionType: 'SIMULATED_NOTIFICATION_RETRY',
    actionName: 'Notification Worker Retry & Dead-Letter Replay',
    targetService: 'notification-service',
    requiredPermissions: ['qbite.ops.notifications.replay'],
    preconditions: ['Kitchen ready events succeeded while notification queue delivery dropped'],
    verificationMethod: 'Order confirmation & ready notification delivery rate >= 99%',
    rollbackStrategy: 'Halt replay batch and switch to fallback notification channel',
    requiresHumanApproval: true,
    executionStatus: 'SIMULATION_ONLY',
  },
];

export class QBiteSimulationAdapter implements QBiteIntegrationAdapter {
  public readonly mode = 'SIMULATION' as const;
  public readonly isSimulated = true;
  public readonly isConnected = true;

  public async checkServiceHealth(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const degraded = services.filter((s) => s.healthStatus !== 'HEALTHY').map((s) => s.id);
    return {
      checkName: 'Service Health Check',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: degraded.length === 0,
      detail:
        degraded.length === 0
          ? `[SIMULATED] All ${services.length} QBite virtual services report HEALTHY.`
          : `[SIMULATED] ${degraded.length} QBite service(s) degraded/unhealthy: ${degraded.join(', ')}.`,
      checkedAt: new Date().toISOString(),
    };
  }

  public async fetchRecentTelemetry(services: VirtualService[]): Promise<QBiteServiceTelemetryDomain[]> {
    return services.map((s) => ({
      serviceId: s.id,
      healthStatus: s.healthStatus,
      responseTimeMs: s.responseTimeMs,
      errorRatePercent: s.errorRatePercent,
      requestCount: s.requestCount,
      checkedAt: s.lastHealthCheck,
    }));
  }

  public async checkRecentOrderFailures(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const orderApi = services.find((s) => s.id === 'order-api');
    const failed = Boolean(orderApi && orderApi.errorRatePercent > 2);
    return {
      checkName: 'Recent Student Order Submission Check',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: !failed,
      detail: failed
        ? `[SIMULATED] order-api showing ${orderApi?.errorRatePercent}% error rate (${orderApi?.metrics.note}).`
        : '[SIMULATED] Student order submission pipeline nominal.',
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkDatabaseErrorSignals(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const db = services.find((s) => s.id === 'firebase-database');
    const bad = Boolean(db && db.healthStatus !== 'HEALTHY');
    return {
      checkName: 'Database Read/Write Error Signals',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: !bad,
      detail: bad
        ? `[SIMULATED] firebase-database health=${db?.healthStatus} (${db?.metrics.note}).`
        : '[SIMULATED] firebase-database synthetic read/write operations nominal.',
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkMenuSyncStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const admin = services.find((s) => s.id === 'admin-portal');
    const outOfSync = Boolean(admin && admin.healthStatus !== 'HEALTHY');
    return {
      checkName: 'Admin -> Student Menu Sync Check',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: !outOfSync,
      detail: outOfSync
        ? `[SIMULATED] Menu synchronization lag detected between admin-portal and student-portal.`
        : '[SIMULATED] Menu availability synchronized across admin-portal and student-portal.',
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkKitchenQueueSyncStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const kitchen = services.find((s) => s.id === 'kitchen-portal');
    const delayed = Boolean(kitchen && kitchen.healthStatus !== 'HEALTHY');
    return {
      checkName: 'Order API -> Kitchen Portal Queue Sync',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: !delayed,
      detail: delayed
        ? `[SIMULATED] kitchen-portal experiencing order sync lag (${kitchen?.metrics.note}).`
        : '[SIMULATED] Incoming student orders synchronized to kitchen-portal.',
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkNotificationDeliveryStatus(services: VirtualService[]): Promise<QBiteReadOnlyCheckResult> {
    const notif = services.find((s) => s.id === 'notification-service');
    const failing = Boolean(notif && notif.healthStatus !== 'HEALTHY');
    return {
      checkName: 'Order Notification Delivery Check',
      sourceAdapter: 'QBiteSimulationAdapter',
      simulated: true,
      ok: !failing,
      detail: failing
        ? `[SIMULATED] notification-service reporting delivery failures (${notif?.errorRatePercent}% error rate).`
        : '[SIMULATED] Student order confirmation & ready notifications nominal.',
      checkedAt: new Date().toISOString(),
    };
  }
}

export class QBiteLiveAdapter implements QBiteIntegrationAdapter {
  public readonly mode = 'REAL_QBITE' as const;
  public readonly isSimulated = false;
  public readonly isConnected = false;

  private notConnected(checkName: string): QBiteReadOnlyCheckResult {
    return {
      checkName,
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: false,
      detail: 'Not connected yet: real QBite API and Firebase credentials are intentionally disconnected in this phase.',
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkServiceHealth(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Service Health Check');
  }
  public async fetchRecentTelemetry(): Promise<QBiteServiceTelemetryDomain[]> {
    return [];
  }
  public async checkRecentOrderFailures(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Order Failures Check');
  }
  public async checkDatabaseErrorSignals(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Database Error Signals');
  }
  public async checkMenuSyncStatus(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Menu Sync Check');
  }
  public async checkKitchenQueueSyncStatus(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Kitchen Queue Check');
  }
  public async checkNotificationDeliveryStatus(): Promise<QBiteReadOnlyCheckResult> {
    return this.notConnected('Live Notification Delivery Check');
  }
}

export function hasRealQBiteConfiguration(env?: WorkerEnv): boolean {
  const apiBase = env?.QBITE_API_BASE_URL?.trim();
  const firebaseProject = env?.QBITE_FIREBASE_PROJECT_ID?.trim();
  return Boolean(apiBase && firebaseProject && apiBase !== 'NOT_CONFIGURED' && firebaseProject !== 'NOT_CONFIGURED');
}

export function buildIntegrationStatusReport(params: {
  activeMode: QBiteIntegrationMode;
  env?: WorkerEnv;
  lastTestResult?: IntegrationStatusReport['lastTestResult'];
}): IntegrationStatusReport {
  const { activeMode, env, lastTestResult = null } = params;
  const realConfigured = hasRealQBiteConfiguration(env);

  return {
    statusMessage: QBITE_INTEGRATION_NOTICE,
    activeMode: realConfigured ? activeMode : 'SIMULATION',
    simulationStatus: 'ACTIVE',
    realQBiteStatus: 'NOT_CONNECTED',
    realQBiteConfigured: realConfigured,
    connectors: {
      apiConnector: {
        status: activeMode === 'SIMULATION' ? 'SIMULATED_ACTIVE' : 'NOT_CONNECTED',
        endpointConfigured: Boolean(env?.QBITE_API_BASE_URL?.trim()),
        detail:
          'Prepared QBite Operations API connector interface. Currently routed to QBiteSimulationAdapter (no external HTTP calls).',
      },
      firebaseConnector: {
        status: 'NOT_CONNECTED',
        collectionMappingReady: true,
        detail:
          'Prepared Firebase abstraction layer without hardcoded external collection names. Real Firebase remains disconnected.',
      },
      permissions: {
        status: 'NOT_PROVISIONED',
        requiredScopes: [
          'qbite.ops.telemetry.read',
          'qbite.ops.orders.read_failures',
          'qbite.ops.kitchen.sync_replay (approval-gated)',
          'qbite.ops.menu.cache_invalidate (approval-gated)',
        ],
      },
      lastSync: null,
    },
    architectureLayers: [
      {
        layer: 'Layer 1 — Intelligence Engine',
        component: 'NEXUS AI Investigation & Root-Cause Engine',
        state: 'ACTIVE',
        detail: '9-stage diagnostic pipeline, Gemini AI + Deterministic Demo Analyzer.',
      },
      {
        layer: 'Layer 2 — Control Plane',
        component: 'NEXUS Enterprise Operations API',
        state: 'ACTIVE',
        detail: 'Approval-gated recovery orchestrator, audit timeline, and evidence checks.',
      },
      {
        layer: 'Layer 3 — Abstraction Boundary',
        component: 'QBite Integration Adapter Interface',
        state: 'ACTIVE',
        detail: 'Decouples NEXUS AI from concrete transport & database collection schemas.',
      },
      {
        layer: 'Layer 4A — Development Runtime',
        component: 'QBiteSimulationAdapter (Synthetic State)',
        state: 'CONNECTED_SIMULATED',
        detail: 'Serves 6 virtual QBite services, workflows, and injected incident telemetry.',
      },
      {
        layer: 'Layer 4B — Production Target',
        component: 'QBiteLiveAdapter (Real QBite & Firebase)',
        state: 'PREPARED_NOT_CONNECTED',
        detail: 'Intentionally disconnected until final production integration stage.',
      },
    ],
    configurationChecklist: [
      {
        id: 'CHK-1',
        item: 'Domain Data Mapping Contracts (Student, Menu, Order, Kitchen, Notification)',
        completed: true,
        detail: 'Strongly typed adapter interfaces defined in integration-adapter.ts.',
      },
      {
        id: 'CHK-2',
        item: 'Read-Only Health & Failure Monitoring Probes',
        completed: true,
        detail: '6 read-only verification interfaces defined for Simulation and Live adapters.',
      },
      {
        id: 'CHK-3',
        item: 'Human-Approved Recovery Action Registry',
        completed: true,
        detail: 'Permissions, preconditions, verification criteria, and rollbacks registered.',
      },
      {
        id: 'CHK-4',
        item: 'Secure QBite API Endpoint & Service Token (QBITE_API_BASE_URL)',
        completed: Boolean(env?.QBITE_API_BASE_URL?.trim()),
        detail: 'Not connected yet — deferred to final integration phase.',
      },
      {
        id: 'CHK-5',
        item: 'Firebase Service Credentials & Collection Mapping Verification',
        completed: Boolean(env?.QBITE_FIREBASE_PROJECT_ID?.trim()),
        detail: 'Not connected yet — zero external Firebase credentials loaded.',
      },
    ],
    domainMappings: [
      {
        domain: 'Users (Students / Kitchen / Admin)',
        fields: ['studentId', 'campusEmailMasked', 'authState', 'lastLoginAt'],
        externalSchemaAssumed: false,
        note: 'Mapped at adapter boundary without assuming external collection names.',
      },
      {
        domain: 'Menu Items & Availability',
        fields: ['itemId', 'itemName', 'priceInr', 'adminConfiguredAvailable', 'studentPortalDisplayedAvailable', 'syncLagSeconds'],
        externalSchemaAssumed: false,
        note: 'Tracks availability divergence between admin-portal and student-portal.',
      },
      {
        domain: 'Student Orders & Write Health',
        fields: ['orderId', 'studentId', 'databasePersisted', 'kitchenQueueVisible', 'status'],
        externalSchemaAssumed: false,
        note: 'Separates persistence success from kitchen queue propagation.',
      },
      {
        domain: 'Kitchen Events & Order Status Changes',
        fields: ['eventId', 'orderId', 'action', 'kitchenStation', 'occurredAt'],
        externalSchemaAssumed: false,
        note: 'Captures acceptance, preparation, and ready transition latencies.',
      },
      {
        domain: 'Notifications & Delivery Outcomes',
        fields: ['notificationId', 'orderId', 'triggerStatus', 'deliveryState', 'errorMessage'],
        externalSchemaAssumed: false,
        note: 'Tracks delivery drops separately from kitchen completion events.',
      },
    ],
    readOnlyMonitoringCapabilities: [
      { capability: 'checkServiceHealth()', targetService: 'All 6 QBite Services', status: 'READY (Simulation Active / Live Stub)' },
      { capability: 'checkRecentOrderFailures()', targetService: 'order-api', status: 'READY (Simulation Active / Live Stub)' },
      { capability: 'checkDatabaseErrorSignals()', targetService: 'firebase-database', status: 'READY (Simulation Active / Live Stub)' },
      { capability: 'checkMenuSyncStatus()', targetService: 'admin-portal -> student-portal', status: 'READY (Simulation Active / Live Stub)' },
      { capability: 'checkKitchenQueueSyncStatus()', targetService: 'order-api -> kitchen-portal', status: 'READY (Simulation Active / Live Stub)' },
      { capability: 'checkNotificationDeliveryStatus()', targetService: 'notification-service', status: 'READY (Simulation Active / Live Stub)' },
    ],
    futureRecoveryActions: FUTURE_RECOVERY_CAPABILITIES,
    lastTestResult,
  };
}
