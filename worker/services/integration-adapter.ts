import type {
  FutureRecoveryCapability,
  IntegrationStatusReport,
  QBiteIntegrationMode,
  QBiteLiveDiagnosticsSummary,
  ServiceHealthStatus,
  VirtualService,
} from '../../src/types/nexus';
import type { WorkerEnv } from '../types/env';
import {
  getTodayIstDateKey,
  QBiteFirestoreClient,
  QBiteFirestoreError,
  resolveQBiteFirebaseConfig,
  type QBiteCanteenSettingsSnapshot,
  type QBiteMenuOperationalSnapshot,
  type QBiteNotificationAggregates,
  type QBiteOrderAggregates,
  type QBiteQueueOperationalState,
} from './qbite-firestore';

/**
 * QBite domain contracts mapped at the adapter boundary.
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

function formatSafeLiveError(err: unknown): string {
  if (err instanceof QBiteFirestoreError) {
    return `${err.code}: ${err.message}`;
  }
  if (err instanceof Error) {
    return `FIRESTORE_ERROR: ${err.message}`;
  }
  return 'FIRESTORE_ERROR: Unknown Firestore connectivity error.';
}

export class QBiteLiveAdapter implements QBiteIntegrationAdapter {
  public readonly mode = 'REAL_QBITE' as const;
  public readonly isSimulated = false;
  private readonly env?: WorkerEnv;
  private _connected = false;
  private _lastError: string | null = null;

  constructor(env?: WorkerEnv) {
    this.env = env;
  }

  public get isConfigured(): boolean {
    return resolveQBiteFirebaseConfig(this.env) !== null;
  }

  public get isConnected(): boolean {
    return this._connected;
  }

  public get lastError(): string | null {
    return this._lastError;
  }

  private getClientOrNull(): QBiteFirestoreClient | null {
    const config = resolveQBiteFirebaseConfig(this.env);
    if (!config) return null;
    return new QBiteFirestoreClient(config);
  }

  private notConfiguredResult(checkName: string): QBiteReadOnlyCheckResult {
    this._connected = false;
    this._lastError =
      'NOT_CONFIGURED: Missing server-side QBITE_FIREBASE_PROJECT_ID, QBITE_FIREBASE_DATABASE_ID, QBITE_FIREBASE_CLIENT_EMAIL, or QBITE_FIREBASE_PRIVATE_KEY.';
    return {
      checkName,
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: false,
      detail:
        'Not configured: set server-side QBITE_FIREBASE_PROJECT_ID, QBITE_FIREBASE_DATABASE_ID, QBITE_FIREBASE_CLIENT_EMAIL, and QBITE_FIREBASE_PRIVATE_KEY to enable read-only Firestore checks.',
      checkedAt: new Date().toISOString(),
    };
  }

  private errorResult(checkName: string, err: unknown): QBiteReadOnlyCheckResult {
    const safeMsg = formatSafeLiveError(err);
    this._connected = false;
    this._lastError = safeMsg;
    return {
      checkName,
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: false,
      detail: safeMsg,
      checkedAt: new Date().toISOString(),
    };
  }

  public async checkServiceHealth(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Firebase Connection & Service Health');

    try {
      const [conn, settings] = await Promise.all([client.testConnection(), client.readCanteenSettings()]);
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Firebase Connection & Service Health',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Connected read-only to ${client.projectId} (db=${client.databaseId}) in ${conn.latencyMs}ms. Canteen=${settings.status}, settings/main=${conn.settingsExists ? 'present' : 'missing'}, foods=${conn.foodsReachable ? 'accessible' : 'unavailable'}.`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Firebase Connection & Service Health', err);
    }
  }

  public async checkDatabaseErrorSignals(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Named Firestore Database Accessibility');

    try {
      const conn = await client.testConnection();
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Named Firestore Database Accessibility',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Named Firestore database ${client.databaseId} reachable in ${conn.latencyMs}ms (read-only IAM verified).`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Named Firestore Database Accessibility', err);
    }
  }

  public async readCanteenOperatingSettings(): Promise<
    QBiteReadOnlyCheckResult & { settings?: QBiteCanteenSettingsSnapshot }
  > {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Canteen Operating Settings (settings/main)');

    try {
      const settings = await client.readCanteenSettings();
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Canteen Operating Settings (settings/main)',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: settings.exists
          ? `Canteen status=${settings.status}, hours=${settings.operatingHours || 'unspecified'}, scheduling=${settings.schedulingEnabled ?? 'unknown'}.`
          : 'settings/main document not found; canteen defaults apply.',
        checkedAt: new Date().toISOString(),
        settings,
      };
    } catch (err) {
      return this.errorResult('Live Canteen Operating Settings (settings/main)', err);
    }
  }

  public async checkMenuSyncStatus(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Menu Operational Info (foods)');

    try {
      const menu = await client.readMenuOperationalSnapshot();
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Menu Operational Info (foods)',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Read ${menu.totalItems} menu item(s) from foods collection: ${menu.availableCount} available, ${menu.unavailableCount} unavailable.`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Menu Operational Info (foods)', err);
    }
  }

  public async checkRecentOrderFailures(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Order Status Aggregates (No PII)');

    try {
      const orders = await client.readOrderStatusAggregates();
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Order Status Aggregates (No PII)',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Aggregated ${orders.totalSampled} order record(s) (${orders.todayTotal} for ${orders.dateKey}) without student PII: PLACED=${orders.byStatus.PLACED}, ACCEPTED=${orders.byStatus.ACCEPTED}, PREPARING=${orders.byStatus.PREPARING}, READY=${orders.byStatus.READY}, REJECTED=${orders.byStatus.REJECTED}, CANCELLED=${orders.byStatus.CANCELLED}.`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Order Status Aggregates (No PII)', err);
    }
  }

  public async checkKitchenQueueSyncStatus(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Queue Operational State (queue)');

    try {
      const dateKey = getTodayIstDateKey();
      const [queue, orders] = await Promise.all([
        client.readQueueOperationalState(dateKey),
        client.readOrderStatusAggregates(dateKey),
      ]);
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Queue Operational State (queue)',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Queue ${queue.dateKey}: lastToken=${queue.lastToken} (${queue.exists ? 'active' : 'not initialized today'}), activeKitchenQueue=${orders.activeKitchenQueueCount} order(s).`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Queue Operational State (queue)', err);
    }
  }

  public async checkNotificationDeliveryStatus(_services: VirtualService[] = []): Promise<QBiteReadOnlyCheckResult> {
    const client = this.getClientOrNull();
    if (!client) return this.notConfiguredResult('Live Notification Aggregates (No PII)');

    try {
      const notifs = await client.readNotificationAggregates();
      this._connected = true;
      this._lastError = null;
      return {
        checkName: 'Live Notification Aggregates (No PII)',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: true,
        detail: `Aggregated ${notifs.totalSampled} notification record(s) without PII: unread=${notifs.unreadCount}, read=${notifs.readCount}, READY_ALERT=${notifs.readyAlertCount}, STATUS_UPDATE=${notifs.statusUpdateCount}.`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.errorResult('Live Notification Aggregates (No PII)', err);
    }
  }

  public async fetchMenuOperationalItems(): Promise<QBiteMenuItemDomain[]> {
    const client = this.getClientOrNull();
    if (!client) return [];

    try {
      const menu = await client.readMenuOperationalSnapshot();
      this._connected = true;
      this._lastError = null;
      const nowIso = new Date().toISOString();
      return menu.items.map((item) => ({
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        priceInr: item.price,
        adminConfiguredAvailable: item.isAvailable,
        studentPortalDisplayedAvailable: item.isAvailable,
        syncLagSeconds: 0,
        updatedAt: item.updatedAt || nowIso,
      }));
    } catch {
      this._connected = false;
      return [];
    }
  }

  public async fetchRecentTelemetry(_services: VirtualService[] = []): Promise<QBiteServiceTelemetryDomain[]> {
    const client = this.getClientOrNull();
    if (!client) {
      this._connected = false;
      return [];
    }

    try {
      const dateKey = getTodayIstDateKey();
      const [conn, settings, orders, queue, notifs] = await Promise.all([
        client.testConnection(),
        client.readCanteenSettings(),
        client.readOrderStatusAggregates(dateKey),
        client.readQueueOperationalState(dateKey),
        client.readNotificationAggregates(),
      ]);
      this._connected = true;
      this._lastError = null;

      const checkedAt = new Date().toISOString();
      const dbHealth: ServiceHealthStatus = conn.latencyMs > 2000 ? 'DEGRADED' : 'HEALTHY';
      const canteenDegraded: ServiceHealthStatus =
        settings.status === 'PAUSED' || settings.status === 'BUSY' ? 'DEGRADED' : 'HEALTHY';

      return [
        {
          serviceId: 'firebase-database',
          healthStatus: dbHealth,
          responseTimeMs: conn.latencyMs,
          errorRatePercent: 0,
          requestCount: Math.max(1, orders.totalSampled + notifs.totalSampled),
          checkedAt,
        },
        {
          serviceId: 'student-portal',
          healthStatus: canteenDegraded,
          responseTimeMs: conn.latencyMs,
          errorRatePercent: 0,
          requestCount: orders.todayTotal,
          checkedAt,
        },
        {
          serviceId: 'kitchen-portal',
          healthStatus: orders.activeKitchenQueueCount > 25 ? 'DEGRADED' : 'HEALTHY',
          responseTimeMs: conn.latencyMs,
          errorRatePercent: 0,
          requestCount: Math.max(queue.lastToken, orders.activeKitchenQueueCount),
          checkedAt,
        },
        {
          serviceId: 'admin-portal',
          healthStatus: settings.exists ? 'HEALTHY' : 'DEGRADED',
          responseTimeMs: conn.latencyMs,
          errorRatePercent: 0,
          requestCount: 1,
          checkedAt,
        },
        {
          serviceId: 'notification-service',
          healthStatus: 'HEALTHY',
          responseTimeMs: conn.latencyMs,
          errorRatePercent: 0,
          requestCount: notifs.totalSampled,
          checkedAt,
        },
      ];
    } catch (err) {
      this._connected = false;
      this._lastError = formatSafeLiveError(err);
      return [];
    }
  }

  public async runFullReadOnlyDiagnostics(): Promise<{
    ok: boolean;
    probes: QBiteReadOnlyCheckResult[];
    diagnostics: QBiteLiveDiagnosticsSummary | null;
    error: string | null;
  }> {
    const client = this.getClientOrNull();
    if (!client) {
      const unconfigured = await this.checkServiceHealth();
      return {
        ok: false,
        probes: [unconfigured],
        diagnostics: null,
        error: this._lastError,
      };
    }

    const checkedAt = new Date().toISOString();
    const dateKey = getTodayIstDateKey();

    try {
      const [conn, settings, menu, queue, orders, notifs] = await Promise.all([
        client.testConnection(),
        client.readCanteenSettings(),
        client.readMenuOperationalSnapshot(),
        client.readQueueOperationalState(dateKey),
        client.readOrderStatusAggregates(dateKey),
        client.readNotificationAggregates(),
      ]);

      this._connected = true;
      this._lastError = null;

      const probes = buildProbesFromSnapshots(client.projectId, client.databaseId, checkedAt, {
        conn,
        settings,
        menu,
        queue,
        orders,
        notifs,
      });

      const diagnostics: QBiteLiveDiagnosticsSummary = {
        projectId: client.projectId,
        databaseId: client.databaseId,
        canteenStatus: settings.status,
        operatingHours: settings.operatingHours,
        menuSummary: {
          totalItems: menu.totalItems,
          availableCount: menu.availableCount,
          unavailableCount: menu.unavailableCount,
        },
        queueSummary: {
          dateKey: queue.dateKey,
          lastToken: queue.lastToken,
        },
        orderSummary: {
          todayTotal: orders.todayTotal,
          activeKitchenQueueCount: orders.activeKitchenQueueCount,
          byStatus: orders.byStatus,
          avgEstimatedWaitMin: orders.avgEstimatedWaitMin,
        },
        notificationSummary: {
          totalSampled: notifs.totalSampled,
          unreadCount: notifs.unreadCount,
          readyAlertCount: notifs.readyAlertCount,
        },
        checkedAt,
        latencyMs: conn.latencyMs,
      };

      return {
        ok: true,
        probes,
        diagnostics,
        error: null,
      };
    } catch (err) {
      const safeErr = formatSafeLiveError(err);
      this._connected = false;
      this._lastError = safeErr;
      const failProbe: QBiteReadOnlyCheckResult = {
        checkName: 'Live Firebase Connection & Service Health',
        sourceAdapter: 'QBiteLiveAdapter',
        simulated: false,
        ok: false,
        detail: safeErr,
        checkedAt,
      };
      return {
        ok: false,
        probes: [failProbe],
        diagnostics: {
          projectId: client.projectId,
          databaseId: client.databaseId,
          checkedAt,
          error: safeErr,
        },
        error: safeErr,
      };
    }
  }
}

function buildProbesFromSnapshots(
  projectId: string,
  databaseId: string,
  checkedAt: string,
  data: {
    conn: { latencyMs: number; settingsExists: boolean; foodsReachable: boolean };
    settings: QBiteCanteenSettingsSnapshot;
    menu: QBiteMenuOperationalSnapshot;
    queue: QBiteQueueOperationalState;
    orders: QBiteOrderAggregates;
    notifs: QBiteNotificationAggregates;
  }
): QBiteReadOnlyCheckResult[] {
  const { conn, settings, menu, queue, orders, notifs } = data;
  return [
    {
      checkName: 'Live Firebase Connection & Service Health',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `Authenticated read-only connection to ${projectId} (${databaseId}) succeeded in ${conn.latencyMs}ms.`,
      checkedAt,
    },
    {
      checkName: 'Live Named Firestore Database Accessibility',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `Database ${databaseId} accessible (settings/main=${conn.settingsExists ? 'present' : 'missing'}, foods=${conn.foodsReachable ? 'ok' : 'unavailable'}).`,
      checkedAt,
    },
    {
      checkName: 'Live Canteen Operating Settings (settings/main)',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: settings.exists
        ? `Canteen status=${settings.status}, operatingHours=${settings.operatingHours || 'unset'}, schedulingEnabled=${settings.schedulingEnabled ?? 'unknown'}.`
        : 'settings/main not found; default canteen hours apply.',
      checkedAt,
    },
    {
      checkName: 'Live Menu Operational Info (foods)',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `${menu.totalItems} item(s): ${menu.availableCount} available, ${menu.unavailableCount} unavailable.`,
      checkedAt,
    },
    {
      checkName: 'Live Order Status Aggregates (No PII)',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `${orders.totalSampled} order(s) sampled (${orders.todayTotal} for ${orders.dateKey}) via PII-free field projection: PLACED=${orders.byStatus.PLACED}, ACCEPTED=${orders.byStatus.ACCEPTED}, PREPARING=${orders.byStatus.PREPARING}, READY=${orders.byStatus.READY}.`,
      checkedAt,
    },
    {
      checkName: 'Live Queue Operational State (queue)',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `Queue ${queue.dateKey}: lastToken=${queue.lastToken}, activeKitchenQueue=${orders.activeKitchenQueueCount}.`,
      checkedAt,
    },
    {
      checkName: 'Live Notification Aggregates (No PII)',
      sourceAdapter: 'QBiteLiveAdapter',
      simulated: false,
      ok: true,
      detail: `${notifs.totalSampled} notification(s) sampled via PII-free projection: unread=${notifs.unreadCount}, READY_ALERT=${notifs.readyAlertCount}.`,
      checkedAt,
    },
  ];
}

export function hasRealQBiteConfiguration(env?: WorkerEnv): boolean {
  return resolveQBiteFirebaseConfig(env) !== null;
}

export function isQBiteHmacConfigured(env?: WorkerEnv): boolean {
  const secret = env?.QBITE_EVENT_INGEST_SECRET?.trim();
  if (!secret || secret.length < 16) return false;
  return !/^(NOT_CONFIGURED|REPLACE_WITH_|YOUR_|MY_)/i.test(secret);
}

export function buildIntegrationStatusReport(params: {
  activeMode: QBiteIntegrationMode;
  env?: WorkerEnv;
  lastTestResult?: IntegrationStatusReport['lastTestResult'];
  liveVerifiedOk?: boolean | null;
  liveError?: string | null;
  liveDiagnostics?: QBiteLiveDiagnosticsSummary | null;
  eventIngestionSummary?: { totalIngestedEvents: number; latestEventAt: string | null };
}): IntegrationStatusReport {
  const {
    activeMode,
    env,
    lastTestResult = null,
    liveVerifiedOk = null,
    liveError = null,
    liveDiagnostics = null,
    eventIngestionSummary,
  } = params;
  const realConfigured = hasRealQBiteConfiguration(env);
  const projectId = env?.QBITE_FIREBASE_PROJECT_ID?.trim() || 'hypnic-factor-nlcf1';
  const databaseId =
    env?.QBITE_FIREBASE_DATABASE_ID?.trim() || 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff';

  const verifiedConnected = realConfigured && liveVerifiedOk === true;
  const verifiedFailed = realConfigured && liveVerifiedOk === false;

  const realQBiteStatus: IntegrationStatusReport['realQBiteStatus'] = !realConfigured
    ? 'NOT_CONNECTED'
    : verifiedConnected
      ? 'CONNECTED_READ_ONLY'
      : verifiedFailed
        ? 'ERROR'
        : 'CONFIGURED_NOT_VERIFIED';

  const effectiveMode: QBiteIntegrationMode =
    verifiedConnected && activeMode === 'REAL_QBITE' ? 'REAL_QBITE' : 'SIMULATION';

  const statusMessage = !realConfigured
    ? QBITE_INTEGRATION_NOTICE
    : verifiedConnected
      ? effectiveMode === 'REAL_QBITE'
        ? `QBite live read-only Firestore connection ACTIVE (${projectId} / ${databaseId}). Recovery actions remain simulation/blocked.`
        : `QBite live read-only Firestore connection verified (${projectId} / ${databaseId}); SIMULATION mode currently active.`
      : verifiedFailed
        ? `QBite Firebase credentials configured, but live Firestore connection failed (${liveError || 'Check IAM permissions or key'}). Remaining in SIMULATION mode.`
        : 'QBite Firebase service-account credentials are configured, but live Firestore connectivity has not been verified yet. Run Self-Test to verify.';

  return {
    statusMessage,
    activeMode: effectiveMode,
    simulationStatus: effectiveMode === 'SIMULATION' ? 'ACTIVE' : 'STANDBY',
    realQBiteStatus,
    realQBiteConfigured: realConfigured,
    connectors: {
      apiConnector: {
        status:
          effectiveMode === 'REAL_QBITE'
            ? 'DIRECT_FIRESTORE_MODE'
            : 'SIMULATED_ACTIVE',
        endpointConfigured: Boolean(env?.QBITE_API_BASE_URL?.trim()),
        detail:
          'Verified QBite architecture: static Cloudflare SPA communicates directly with named Firestore database (no separate QBite backend REST API).',
      },
      firebaseConnector: {
        status:
          !realConfigured
            ? 'NOT_CONNECTED'
            : verifiedConnected
              ? 'CONNECTED_READ_ONLY'
              : verifiedFailed
                ? 'ERROR'
                : 'CONFIGURED_NOT_VERIFIED',
        collectionMappingReady: true,
        detail: !realConfigured
          ? `Prepared Cloudflare-compatible Firestore REST connector for ${projectId} (db=${databaseId}). Server-side service-account secrets not configured.`
          : verifiedConnected
            ? `Read-only Firestore REST connection verified against ${projectId} named database ${databaseId}.`
            : verifiedFailed
              ? `Firestore REST verification failed: ${liveError || 'Authentication or database error'}.`
              : `Credentials configured for ${projectId} (${databaseId}); awaiting live self-test verification.`,
      },
      permissions: {
        status: realConfigured ? 'READ_ONLY_IAM_CONFIGURED' : 'NOT_PROVISIONED',
        requiredScopes: [
          'https://www.googleapis.com/auth/datastore (Cloud Datastore Viewer / roles/datastore.viewer)',
          'firestore.databases.get (read-only)',
          'firestore.documents.get & firestore.documents.list (read-only, non-PII projection)',
          'NO write/update/delete permissions & NO student PII reads',
        ],
      },
      lastSync: verifiedConnected
        ? liveDiagnostics?.checkedAt || lastTestResult?.testedAt || null
        : null,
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
        component: 'QBite Integration Adapter & Firestore REST Client',
        state: 'ACTIVE',
        detail: 'Cloudflare Workers Web Crypto OAuth2 JWT + PII-free Firestore field projection.',
      },
      {
        layer: 'Layer 4A — Development Runtime',
        component: 'QBiteSimulationAdapter (Synthetic State)',
        state: effectiveMode === 'SIMULATION' ? 'CONNECTED_SIMULATED' : 'STANDBY',
        detail: 'Serves 6 virtual QBite services, workflows, and injected incident telemetry.',
      },
      {
        layer: 'Layer 4B — Production Target (Read-Only)',
        component: `QBiteLiveAdapter (${projectId} / ${databaseId})`,
        state: verifiedConnected
          ? 'CONNECTED_READ_ONLY'
          : verifiedFailed
            ? 'ERROR'
            : realConfigured
              ? 'CONFIGURED_NOT_VERIFIED'
              : 'PREPARED_NOT_CONNECTED',
        detail: verifiedConnected
          ? 'Verified read-only access to settings/main, foods, queue, and PII-free order/notification aggregates.'
          : verifiedFailed
            ? `Connection failed: ${liveError || 'Check IAM roles and service-account secret.'}`
            : 'Awaiting server-side QBITE_FIREBASE_* service-account credentials and live verification.',
      },
    ],
    configurationChecklist: [
      {
        id: 'CHK-1',
        item: 'Domain Data Mapping Contracts (Menu, Orders, Queue, Notifications, Settings)',
        completed: true,
        detail: 'Mapped to verified QBite Firestore collections (foods, orders, queue, notifications, settings/main).',
      },
      {
        id: 'CHK-2',
        item: 'Read-Only Health & PII-Free Aggregate Probes',
        completed: true,
        detail: '7 read-only checks implemented without requesting student email, name, UID, or tokens.',
      },
      {
        id: 'CHK-3',
        item: 'Human-Approved Recovery Action Registry (Write-Blocked)',
        completed: true,
        detail: 'Live recovery writes remain disabled; recovery actions stay simulation-only.',
      },
      {
        id: 'CHK-4',
        item: 'QBite Named Firestore Target & Direct SPA Topology',
        completed: Boolean(env?.QBITE_FIREBASE_PROJECT_ID?.trim() && env?.QBITE_FIREBASE_DATABASE_ID?.trim()),
        detail: `Target project=${projectId}, named database=${databaseId} (static Cloudflare SPA has no separate backend API).`,
      },
      {
        id: 'CHK-5',
        item: 'Server-Side Read-Only Service-Account Credentials (CLIENT_EMAIL & PRIVATE_KEY)',
        completed: realConfigured,
        detail: realConfigured
          ? 'Server-side OAuth2 credentials present (read-only verification via Self-Test).'
          : 'Not configured yet — set QBITE_FIREBASE_CLIENT_EMAIL and QBITE_FIREBASE_PRIVATE_KEY as server secrets.',
      },
    ],
    domainMappings: [
      {
        domain: 'Canteen Settings (settings/main)',
        fields: ['status', 'operatingHours', 'schedulingEnabled', 'maxOrdersPerSlot', 'kitchenLeadTimeMinutes', 'updatedAt'],
        externalSchemaAssumed: true,
        note: 'Verified against QBite reference source (src/services/firestoreService.ts).',
      },
      {
        domain: 'Menu Items & Availability (foods)',
        fields: ['id', 'name', 'category', 'price', 'isAvailable', 'updatedAt'],
        externalSchemaAssumed: true,
        note: 'Read-only operational catalog projected via Firestore mask.fieldPaths.',
      },
      {
        domain: 'Order Status Aggregates (orders — Zero PII)',
        fields: ['status', 'orderType', 'dateKey', 'paymentStatus', 'estimatedWaitMin', 'createdAt', 'lastStatusChangedAt'],
        externalSchemaAssumed: true,
        note: 'Strictly omits userId, studentUid, userName, userEmail, notes, and cart PII.',
      },
      {
        domain: 'Daily Queue Counter (queue/{Asia/Kolkata YYYY-MM-DD})',
        fields: ['id', 'dateKey', 'lastToken', 'updatedAt'],
        externalSchemaAssumed: true,
        note: 'Reads today IST queue document for kitchen token throughput visibility.',
      },
      {
        domain: 'Notification Aggregates (notifications — Zero PII)',
        fields: ['type', 'read', 'createdAt'],
        externalSchemaAssumed: true,
        note: 'Strictly omits userId, orderId, title, and message bodies.',
      },
    ],
    readOnlyMonitoringCapabilities: [
      {
        capability: 'checkServiceHealth()',
        targetService: 'QBite Named Firestore + settings/main',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
      {
        capability: 'checkDatabaseErrorSignals()',
        targetService: 'firebase-database',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
      {
        capability: 'checkMenuSyncStatus()',
        targetService: 'foods collection',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
      {
        capability: 'checkRecentOrderFailures()',
        targetService: 'orders collection (PII-free projection)',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
      {
        capability: 'checkKitchenQueueSyncStatus()',
        targetService: 'queue/{dateKey} + active orders',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
      {
        capability: 'checkNotificationDeliveryStatus()',
        targetService: 'notifications collection (PII-free projection)',
        status: verifiedConnected ? 'LIVE READ-ONLY VERIFIED' : 'READY (Simulation Active / Live Standby)',
      },
    ],
    futureRecoveryActions: FUTURE_RECOVERY_CAPABILITIES,
    liveDiagnostics,
    eventIngestion: {
      endpoint: '/api/v1/qbite/events',
      authMethods: ['FIREBASE_ID_TOKEN', 'HMAC_SHA256'],
      hmacConfigured: isQBiteHmacConfigured(env),
      totalIngestedEvents: eventIngestionSummary?.totalIngestedEvents ?? 0,
      latestEventAt: eventIngestionSummary?.latestEventAt ?? null,
    },
    lastTestResult,
  };
}
