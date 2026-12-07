export type IncidentCategory =
  | 'APPLICATION'
  | 'DATABASE'
  | 'NETWORK'
  | 'SERVER'
  | 'SECURITY'
  | 'CLOUD'
  | 'STORAGE'
  | 'OTHER';

export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type IncidentStatus =
  | 'OPEN'
  | 'INVESTIGATING'
  | 'AWAITING_APPROVAL'
  | 'RESOLVING'
  | 'RESOLVED'
  | 'CLOSED'
  | 'FAILED';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type RecoveryActionType =
  | 'SIMULATED_RESTART'
  | 'SIMULATED_WORKLOAD_THROTTLE'
  | 'SIMULATED_CACHE_CLEAR'
  | 'SIMULATED_CONNECTION_RETRY'
  | 'SIMULATED_KITCHEN_RESYNC'
  | 'SIMULATED_MENU_SYNC_REFRESH'
  | 'SIMULATED_NOTIFICATION_RETRY'
  | 'SIMULATED_LATENCY_MITIGATION'
  | 'SIMULATED_HEALTH_CHECK'
  | 'SIMULATED_AVAILABILITY_VERIFY'
  | 'SIMULATED_MONITOR_ONLY';

export type ApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'MORE_EVIDENCE_REQUESTED'
  | 'EXPIRED';

export type ExecutionOutcome = 'SUCCESS' | 'FAILED' | 'PARTIAL_SUCCESS' | 'CANCELLED' | 'ROLLED_BACK';

export type VerificationOutcome = 'VERIFIED' | 'FAILED' | 'INCONCLUSIVE';

export type SimulationEnvironmentMode = 'NORMAL' | 'INCIDENT' | 'RECOVERED';

export type ServiceHealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';

export type QBiteIntegrationMode = 'SIMULATION' | 'REAL_QBITE';

export type AuditEventType =
  | 'INCIDENT_CREATED'
  | 'INCIDENT_UPDATED'
  | 'INCIDENT_DELETED'
  | 'INCIDENT_STATUS_CHANGED'
  | 'NOTE_ADDED'
  | 'LOGS_SUBMITTED'
  | 'INVESTIGATION_STARTED'
  | 'INVESTIGATION_COMPLETED'
  | 'INVESTIGATION_FAILED'
  | 'ROOT_CAUSE_GENERATED'
  | 'RECOVERY_PLAN_CREATED'
  | 'APPROVAL_REQUESTED'
  | 'APPROVAL_GRANTED'
  | 'APPROVAL_REJECTED'
  | 'MORE_EVIDENCE_REQUESTED'
  | 'EXECUTION_BLOCKED'
  | 'RECOVERY_SIMULATION_EXECUTED'
  | 'VERIFICATION_COMPLETED'
  | 'SCENARIO_RESET'
  | 'QBITE_INCIDENT_INJECTED'
  | 'QBITE_SCENARIO_RESET'
  | 'INTEGRATION_MODE_CHANGED'
  | 'INTEGRATION_SELF_TEST'
  | 'ENVIRONMENT_MODE_CHANGED'
  | 'DEMO_DATA_RESET'
  | 'TICKET_CREATED'
  | 'TICKET_UPDATED'
  | 'TICKET_ESCALATED'
  | 'TICKET_REOPENED'
  | 'AI_TRIAGE_COMPLETED'
  | 'RUNBOOK_RECOMMENDED'
  | 'RUNBOOK_CREATED'
  | 'RUNBOOK_UPDATED'
  | 'RUNBOOK_DELETED'
  | 'RUNBOOK_EXECUTION_CANCELLED'
  | 'RUNBOOK_ROLLED_BACK'
  | 'ALERT_IMPORTED'
  | 'LIVE_DEMO_TRIGGERED'
  | 'SIMULATED_FAULT_INJECTED'
  | 'QBITE_EVENT_INGESTED';

export interface SyntheticTelemetrySnapshot {
  healthStatus?: ServiceHealthStatus;
  httpCode?: number | null;
  cpuPercent?: number | null;
  memoryPercent?: number | null;
  responseTimeMs?: number | null;
  errorRatePercent?: number | null;
  requestCount?: number | null;
  latencyStatus?: string;
  poolState?: string;
  paymentConnectivity?: string;
  syncState?: string;
  note?: string;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  affectedApplication: string;
  affectedService: string;
  environment: string;
  source: string;
  reporter: string;
  isDemo: boolean;
  syntheticTelemetry?: SyntheticTelemetrySnapshot | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentNote {
  id: string;
  incidentId: string;
  author: string;
  content: string;
  createdAt: string;
}

export interface ParsedLogEntry {
  lineNumber: number;
  timestamp: string | null;
  level: 'ERROR' | 'WARNING' | 'INFO' | 'CRITICAL' | 'UNKNOWN';
  message: string;
  suspicious: boolean;
  suspiciousReason?: string;
}

export interface LogAnalysisSummary {
  totalLines: number;
  errorCount: number;
  warningCount: number;
  criticalCount: number;
  errorPatterns: { pattern: string; count: number; level: string }[];
  repeatedFailures: string[];
  timeCorrelations: string[];
  inferredDependencies: string[];
  missingDiagnostics: string[];
  promptInjectionDetected: boolean;
}

export interface DiagnosticLogRecord {
  id: string;
  incidentId: string;
  sourceName: string;
  rawContent: string;
  parsedEntries: ParsedLogEntry[];
  analysisSummary: LogAnalysisSummary;
  entryCount: number;
  errorCount: number;
  warningCount: number;
  submittedBy: string;
  createdAt: string;
}

export interface InvestigationStage {
  step: number;
  name: string;
  status: 'COMPLETED' | 'SKIPPED' | 'WARNING' | 'FAILED';
  detail: string;
  durationMs: number;
  inputs?: string[];
  output?: string;
  timestamp?: string;
  evidenceRefs?: string[];
}

export interface RootCauseHypothesis {
  id: string;
  title: string;
  explanation: string;
  confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT_EVIDENCE';
  confidencePercent: number | null;
  confidenceRationale: string;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  affectedComponents: ('User' | 'Application' | 'API' | 'Database' | 'Infrastructure')[];
  contributingFactors: string[];
  additionalEvidenceNeeded?: string[];
}

export interface SymptomCauseLink {
  symptom: string;
  source: string;
  linkedCause: string;
  classification: 'CONFIRMED_EVIDENCE' | 'AI_HYPOTHESIS';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface IncidentTimelineEvent {
  id: string;
  timestamp: string;
  stage: string;
  actor: string;
  title: string;
  detail: string;
  category: 'INCIDENT' | 'LOG' | 'TRIAGE' | 'INVESTIGATION' | 'RECOVERY' | 'APPROVAL' | 'VERIFICATION' | 'TICKET';
}

export interface IncidentLifecycleSummary {
  currentStage: 'DETECT' | 'TRIAGE' | 'INVESTIGATE' | 'PLAN' | 'APPROVAL' | 'EXECUTE' | 'VERIFY' | 'REPORT';
  completedStages: string[];
  latestExecution: ExecutionRecord | null;
  latestApproval: ApprovalRecord | null;
  linkedTicket: ITTicket | null;
  latestTriage: AITriageResult | null;
}

export type SimulatedFaultType = 'SERVICE_OUTAGE' | 'API_FAILURE' | 'DB_CONNECTIVITY' | 'LATENCY_SPIKE';

export interface SimulatedFaultResult {
  ok: boolean;
  faultType: SimulatedFaultType;
  targetService: string;
  correlatedService: string;
  incident: Incident;
  logs: DiagnosticLogRecord[];
  ticket: ITTicket;
  enterprise: EnterpriseSnapshot;
  message: string;
}

export interface SimulatedOrderFlowStep {
  step: string;
  service: string;
  status: 'OK' | 'FAILED';
  detail: string;
  httpCode?: number;
  latencyMs?: number;
}

export interface LiveDemoTriggerResult {
  incident: Incident;
  log: DiagnosticLogRecord;
  ticket: ITTicket;
  simulatedOrderFlow?: SimulatedOrderFlowStep[];
}

export interface InvestigationReport {
  incidentId: string;
  incidentSummary: string;
  evidenceSufficiency: 'SUFFICIENT' | 'PARTIAL' | 'INSUFFICIENT';
  observedEvidence: string[];
  evidenceReferences: string[];
  hypotheses: RootCauseHypothesis[];
  primaryRootCause: string;
  rootCauseExplanation: string;
  confidenceEstimate: string;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  missingInformation: string[];
  recommendedDiagnosticSteps: string[];
  recommendedRecoveryActions: {
    actionType: RecoveryActionType;
    actionName: string;
    reason: string;
    riskLevel: RiskLevel;
  }[];
  implicatedComponents: ('User' | 'Application' | 'API' | 'Database' | 'Infrastructure')[];
  componentProofStatus: Record<
    'User' | 'Application' | 'API' | 'Database' | 'Infrastructure',
    'VERIFIED_IMPACTED' | 'SUSPECTED_UNVERIFIED' | 'NO_EVIDENCE'
  >;
  symptomCauseLinks?: SymptomCauseLink[];
  businessImpact?: string;
  verificationCriteria?: string[];
  requiresHumanApproval?: boolean;
  chronologicalLogSequence?: ChronologicalLogStep[];
  firstAbnormalEvent?: ChronologicalLogStep | null;
  correlatedLogEvents?: SimulationStreamEvent[];
}

export interface InvestigationRecord {
  id: string;
  incidentId: string;
  provider: 'GEMINI' | 'DEMO_DETERMINISTIC';
  engineName: string;
  modelName: string;
  status: 'COMPLETED' | 'INSUFFICIENT_EVIDENCE' | 'ERROR';
  apiStatus: 'SUCCESS' | 'FAILED' | 'NOT_CONFIGURED' | 'DEMO_FALLBACK';
  apiStatusDetail: string;
  fallbackUsed: boolean;
  logsAnalyzedCount: number;
  logBundlesCount: number;
  evidenceCompleteness: 'SUFFICIENT' | 'PARTIAL' | 'INSUFFICIENT';
  stages: InvestigationStage[];
  report: InvestigationReport;
  createdAt: string;
}

export interface RecoveryPlan {
  id: string;
  incidentId: string;
  investigationId: string | null;
  actionType: RecoveryActionType;
  actionName: string;
  actionDescription: string;
  expectedResult: string;
  rationale: string;
  riskLevel: RiskLevel;
  requiredPermissions: string;
  preChecks: string[];
  postChecks: string[];
  steps: { order: number; title: string; detail: string }[];
  rollbackRecommendation: string;
  approvalRequired: boolean;
  planHash: string;
  runbookId?: string | null;
  runbookName?: string | null;
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'EXECUTED' | 'SUPERSEDED';
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: string;
  incidentId: string;
  recoveryPlanId: string;
  requestedAction: string;
  riskLevel: RiskLevel;
  planHashAtRequest: string;
  status: ApprovalStatus;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
}

export interface VerificationResult {
  beforeState: string;
  recoveryAction: string;
  afterState: string;
  beforeHttpCode: number | null;
  afterHttpCode: number | null;
  beforeResponseTimeMs?: number | null;
  afterResponseTimeMs?: number | null;
  beforeErrorRate?: number | null;
  afterErrorRate?: number | null;
  passed: boolean;
  outcome?: VerificationOutcome;
  summary: string;
  verifiedAt: string;
  beforeLogs?: SimulationStreamEvent[];
  afterLogs?: SimulationStreamEvent[];
}

export interface ExecutionStepState {
  order: number;
  title: string;
  detail: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'ROLLED_BACK';
  resultSummary: string;
  startedAt: string;
  completedAt: string;
}

export interface ExecutionRecord {
  id: string;
  incidentId: string;
  recoveryPlanId: string;
  approvalId: string;
  actionType: RecoveryActionType;
  runbookId?: string | null;
  simulated: true;
  status: ExecutionOutcome;
  cancelled?: boolean;
  rolledBack?: boolean;
  startedAt: string;
  completedAt: string;
  stepResults?: ExecutionStepState[];
  executionLogs: { timestamp: string; stage: string; message: string; level: 'INFO' | 'SUCCESS' | 'ERROR' }[];
  verification: VerificationResult;
}

export interface AuditLogRecord {
  id: string;
  incidentId: string | null;
  eventType: AuditEventType;
  actor: string;
  description: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SystemEventRecord {
  id: string;
  component: string;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  message: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface VirtualService {
  id: string;
  name: string;
  displayName: string;
  role: string;
  description: string;
  tier: 'Edge' | 'Application' | 'Worker' | 'Data' | 'Integration' | 'Monitoring' | 'Network';
  healthStatus: ServiceHealthStatus;
  responseTimeMs: number;
  errorRatePercent: number;
  requestCount: number;
  lastHealthCheck: string;
  dependencies: string[];
  affectedWorkflows: string[];
  associatedLogCount: number;
  isSimulated: boolean;
  metrics: {
    cpuPercent: number;
    memoryPercent: number;
    latencyMs: number;
    httpCode: number;
    poolUsage: string;
    paymentConnectivity: string;
    note: string;
    throughputRpm?: number;
    dbReadsPerSec?: number;
    dbWritesPerSec?: number;
    activeUsers?: number;
    activeOrders?: number;
    queueProcessingTimeMs?: number;
    availabilityPercent?: number;
    failedRequests?: number;
  };
  upstreamIds: string[];
  downstreamIds: string[];
  activeIncidentIds: string[];
}

export interface ServiceDependencyEdge {
  from: string;
  to: string;
  label: string;
  protocol: string;
}

export interface QBiteBusinessPersona {
  persona: 'Student' | 'Kitchen Staff' | 'Administrator';
  summary: string;
  workflows: string[];
}

export interface BusinessWorkflow {
  id: string;
  persona: 'Student' | 'Kitchen Staff' | 'Administrator';
  name: string;
  steps: string[];
  dependentServices: string[];
  status: 'OPERATIONAL' | 'DEGRADED' | 'DISRUPTED';
  impactSummary: string;
}

export interface DemoScenario {
  code: string;
  name: string;
  incidentId: string;
  enterpriseGroup: 'QBITE' | 'NEXUS_LEGACY';
  severity: IncidentSeverity;
  service: string;
  businessImpact: string;
  affectedWorkflows: string[];
  technicalDescription: string;
  syntheticLogs: string[];
  syntheticTelemetry: SyntheticTelemetrySnapshot;
  expectedTelemetryChanges: string[];
  expectedInvestigationGoals: string[];
  permittedRecoveryActions: RecoveryActionType[];
  verificationCriteria: string;
  injectionStatus?: 'INJECTED' | 'IDLE' | 'RECOVERED';
}

export type LogStreamSeverity = 'DEBUG' | 'INFO' | 'NOTICE' | 'WARNING' | 'ERROR' | 'CRITICAL';

export interface ChronologicalLogStep {
  timestamp: string;
  severity: LogStreamSeverity | string;
  service: string;
  category?: string;
  traceId?: string | null;
  message: string;
}

export interface SimulationStreamEvent {
  id: string;
  timestamp: string;
  service: string;
  severity: LogStreamSeverity;
  category?: string;
  incidentId?: string | null;
  traceId?: string | null;
  message: string;
  details?: Record<string, unknown>;
  source?: string;
}

export interface EnterpriseSnapshot {
  simulatedBanner: string;
  companyName: 'QBite – SVCE Smart Cafe' | 'NEXUS MART';
  industry: string;
  environment: string;
  infrastructure: string;
  operationalPurpose: string;
  businessDescription: string;
  environmentMode: SimulationEnvironmentMode;
  integrationMode: QBiteIntegrationMode;
  realQBiteConnected: boolean;
  businessPersonas: QBiteBusinessPersona[];
  workflows: BusinessWorkflow[];
  services: VirtualService[];
  topology: ServiceDependencyEdge[];
  scenarios: DemoScenario[];
  qbiteScenarios: DemoScenario[];
  legacyScenarios: DemoScenario[];
  eventStream: SimulationStreamEvent[];
  timeSeries?: TelemetryTimePoint[];
}

export interface CopilotResponse {
  incidentId: string;
  question: string;
  answer: string;
  groundedFacts: string[];
  evidenceReferences?: string[];
  contextDomainsUsed?: string[];
  missingEvidenceNote: string | null;
  aiGenerated: boolean;
  engineLabel: 'GEMINI AI' | 'RULE-BASED FALLBACK';
  modelName: string;
  answeredAt: string;
}

export interface RelatedIncidentMatch {
  incidentId: string;
  title: string;
  affectedService: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  relationshipType: 'CONNECTED_DEPENDENCY' | 'SIMILAR_ROOT_CAUSE' | 'SAME_SERVICE';
  correlationNote: string;
}

export interface CascadingFailureLink {
  fromService: string;
  toService: string;
  protocol: string;
  riskLevel: RiskLevel;
  impactedWorkflows: string[];
  detail: string;
}

export interface RootCauseCorrelation {
  incidentId: string;
  primaryService: string;
  connectedServices: string[];
  relatedIncidents: RelatedIncidentMatch[];
  cascadingRisks: CascadingFailureLink[];
  cautionNote: string;
}

export interface FutureRecoveryCapability {
  actionType: RecoveryActionType;
  actionName: string;
  targetService: string;
  requiredPermissions: string[];
  preconditions: string[];
  verificationMethod: string;
  rollbackStrategy: string;
  requiresHumanApproval: true;
  executionStatus: 'SIMULATION_ONLY' | 'PREPARED_DISABLED';
}

export interface QBiteLiveDiagnosticsSummary {
  projectId: string;
  databaseId: string;
  canteenStatus?: string;
  operatingHours?: string | null;
  menuSummary?: {
    totalItems: number;
    availableCount: number;
    unavailableCount: number;
  };
  queueSummary?: {
    dateKey: string;
    lastToken: number;
  };
  orderSummary?: {
    todayTotal: number;
    activeKitchenQueueCount: number;
    byStatus: Record<string, number>;
    avgEstimatedWaitMin: number | null;
  };
  notificationSummary?: {
    totalSampled: number;
    unreadCount: number;
    readyAlertCount: number;
  };
  checkedAt: string;
  latencyMs?: number;
  error?: string;
}

export interface IntegrationStatusReport {
  statusMessage: string;
  activeMode: QBiteIntegrationMode;
  simulationStatus: 'ACTIVE' | 'STANDBY';
  realQBiteStatus: 'NOT_CONNECTED' | 'CONFIGURED_NOT_VERIFIED' | 'CONNECTED_READ_ONLY' | 'ERROR';
  realQBiteConfigured: boolean;
  connectors: {
    apiConnector: {
      status: 'SIMULATED_ACTIVE' | 'NOT_CONNECTED' | 'DIRECT_FIRESTORE_MODE';
      endpointConfigured: boolean;
      detail: string;
    };
    firebaseConnector: {
      status: 'NOT_CONNECTED' | 'CONFIGURED_NOT_VERIFIED' | 'CONNECTED_READ_ONLY' | 'ERROR';
      collectionMappingReady: boolean;
      detail: string;
    };
    permissions: {
      status: 'NOT_PROVISIONED' | 'READ_ONLY_IAM_CONFIGURED';
      requiredScopes: string[];
    };
    lastSync: string | null;
  };
  architectureLayers: { layer: string; component: string; state: string; detail: string }[];
  configurationChecklist: { id: string; item: string; completed: boolean; detail: string }[];
  domainMappings: { domain: string; fields: string[]; externalSchemaAssumed: boolean; note: string }[];
  readOnlyMonitoringCapabilities: { capability: string; targetService: string; status: string }[];
  futureRecoveryActions: FutureRecoveryCapability[];
  liveDiagnostics?: QBiteLiveDiagnosticsSummary | null;
  eventIngestion?: {
    endpoint: '/api/v1/qbite/events';
    authMethods: ('FIREBASE_ID_TOKEN' | 'HMAC_SHA256')[];
    hmacConfigured: boolean;
    totalIngestedEvents: number;
    latestEventAt: string | null;
  };
  lastTestResult: {
    testedAt: string;
    simulationAdapterOk: boolean;
    liveAdapterConnected: boolean;
    summary: string;
  } | null;
}

export interface IncidentDetailBundle {
  incident: Incident;
  notes: IncidentNote[];
  logs: DiagnosticLogRecord[];
  investigations: InvestigationRecord[];
  recoveryPlans: RecoveryPlan[];
  approvals: ApprovalRecord[];
  executions: ExecutionRecord[];
  auditLogs: AuditLogRecord[];
  ticket?: ITTicket | null;
  latestTriage?: AITriageResult | null;
}

export interface DashboardSummary {
  metrics: {
    totalIncidents: number;
    openIncidents: number;
    criticalIncidents: number;
    investigatingIncidents: number;
    awaitingApprovalIncidents: number;
    resolvedIncidents: number;
    failedIncidents: number;
    avgResolutionMinutes: number;
    aiInvestigationSuccessRate: number;
  };
  charts: {
    incidentsOverTime: { date: string; total: number; resolved: number; critical: number }[];
    severityDistribution: { name: IncidentSeverity; value: number }[];
    categoryDistribution: { name: string; value: number }[];
    resolutionTrends: { label: string; avgMinutes: number; count: number }[];
    systemHealthTrends: { timestamp: string; availability: number; errorRate: number }[];
  };
  recentIncidents: Incident[];
  criticalAlerts: Incident[];
  activeInvestigations: (InvestigationRecord & { incidentTitle: string })[];
  pendingApprovals: (ApprovalRecord & { incidentTitle: string; severity: IncidentSeverity })[];
  latestRecoveries: (ExecutionRecord & { incidentTitle: string })[];
  storageMode: 'FIRESTORE' | 'DEMO_ADAPTER';
  geminiConfigured: boolean;
  enterprise?: EnterpriseSnapshot;
}

export type AiConnectionStatus =
  | 'CONNECTED'
  | 'SIMULATED AI CONNECTED'
  | 'NOT CONNECTED'
  | 'ERROR';

export interface AiDiagnosticsReport {
  provider: string;
  connectionState: AiConnectionStatus;
  status: 'CONNECTED' | 'SIMULATED_CONNECTED' | 'NOT_CONFIGURED' | 'ERROR';
  modelConfigured: string;
  apiKeyConfigured: boolean;
  lastSuccessfulHealthCheck: string | null;
  lastConnectionError: string | null;
  operatingMode: OperatingMode;
  checkedAt: string;
  endpointVerified: boolean;
  detail: string;
}

export interface HealthCheckReport {
  overallStatus: 'HEALTHY' | 'DEGRADED' | 'NOT_CONFIGURED';
  checkedAt: string;
  environment: string;
  workerRuntime: {
    status: 'HEALTHY' | 'PREVIEW_ADAPTER';
    runtime: string;
    detail: string;
  };
  api: {
    status: 'HEALTHY';
    version: string;
    basePath: string;
  };
  database: {
    status: 'HEALTHY' | 'DEMO_ADAPTER' | 'NOT_CONFIGURED' | 'ERROR';
    engine: string;
    detail: string;
  };
  gemini: {
    status: 'CONFIGURED' | 'SIMULATED_CONNECTED' | 'NOT_CONFIGURED' | 'ERROR';
    model: string;
    detail: string;
  };
  aiDiagnostics?: AiDiagnosticsReport;
  frontend: {
    status: 'HEALTHY';
    detail: string;
  };
  recentSystemEvents: SystemEventRecord[];
}

export interface ApiErrorPayload {
  code: string;
  message: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: ApiErrorPayload | null;
  requestId?: string;
}

export interface InvestigateIncidentData {
  investigation: InvestigationRecord;
  report: InvestigationReport;
  engine: 'Gemini' | 'Demo Analyzer';
  geminiConfigured: boolean;
  warning: string | null;
}

export interface IncidentAnalysisData {
  incident: Incident;
  latestInvestigation: InvestigationRecord | null;
  report: InvestigationReport | null;
  engine: 'Gemini' | 'Demo Analyzer' | null;
  investigations: InvestigationRecord[];
  logsCount: number;
  correlation?: RootCauseCorrelation;
  timeline?: IncidentTimelineEvent[];
  symptomCauseLinks?: SymptomCauseLink[];
  lifecycleSummary?: IncidentLifecycleSummary;
}

export type TicketPriority = 'P1' | 'P2' | 'P3' | 'P4';

export type TicketStatus =
  | 'NEW'
  | 'TRIAGED'
  | 'INVESTIGATING'
  | 'AWAITING_APPROVAL'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'RESOLVED'
  | 'FAILED'
  | 'REJECTED'
  | 'ESCALATED'
  | 'REOPENED';

export interface TicketActivityEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  fromStatus?: TicketStatus | null;
  toStatus?: TicketStatus | null;
  note: string;
}

export interface ITTicket {
  id: string;
  incidentId: string;
  title: string;
  description: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: TicketPriority;
  status: TicketStatus;
  assignedTeam: string;
  assignedOperator: string;
  affectedService: string;
  aiDiagnosis: string | null;
  selectedRunbookId: string | null;
  selectedRunbookName: string | null;
  approvalStatus: ApprovalStatus | 'NOT_REQUESTED';
  executionStatus: ExecutionOutcome | 'NOT_STARTED' | 'RUNNING';
  verificationResult: VerificationOutcome | 'PENDING' | null;
  resolutionNotes: string | null;
  createdAt: string;
  updatedAt: string;
  activityHistory: TicketActivityEntry[];
}

export interface RunbookStep {
  order: number;
  title: string;
  detail: string;
}

export interface RunbookRecord {
  id: string;
  name: string;
  description: string;
  category: IncidentCategory;
  targetServices: string[];
  triggerConditions: string[];
  preconditions: string[];
  diagnosticSteps: string[];
  recoveryActions: RunbookStep[];
  actionType: RecoveryActionType;
  riskLevel: RiskLevel;
  approvalPolicy: string;
  expectedResults: string;
  verificationCriteria: string[];
  rollbackInstructions: string;
  isCustom: boolean;
  updatedAt: string;
}

export interface RunbookPreconditionCheck {
  condition: string;
  satisfied: boolean;
  detail: string;
}

export interface RunbookAlternative {
  runbookId: string;
  name: string;
  actionType: RecoveryActionType;
  score: number;
  reason: string;
  preconditionsSatisfied: boolean;
  blockedReason: string | null;
}

export interface RunbookRecommendation {
  incidentId: string;
  selectedRunbookId: string | null;
  selectedRunbook: RunbookRecord | null;
  confidenceScore: number;
  explanation: string;
  preconditionsSatisfied: boolean;
  preconditionChecks: RunbookPreconditionCheck[];
  blockedReason: string | null;
  alternatives: RunbookAlternative[];
  recommendedAt: string;
}

export type EscalationLevel = 'L1_MONITOR' | 'L2_SRE_ONCALL' | 'L3_SERVICE_OWNER';

export interface AITriageResult {
  id: string;
  incidentId: string;
  detectedIssue: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: TicketPriority;
  affectedService: string;
  affectedServices?: string[];
  businessImpact: string;
  slaTarget?: string;
  slaUrgency?: 'BREACH_IMMINENT' | 'HIGH_URGENCY' | 'STANDARD' | 'LOW_PRIORITY';
  confidenceScore: number;
  evidenceSummary: string;
  recommendedNextAction: string;
  recommendedRunbookId: string | null;
  escalationLevel?: EscalationLevel;
  escalationReason?: string;
  troubleshootingSteps?: string[];
  provider: 'GEMINI' | 'DEMO_DETERMINISTIC';
  autoProcessed: boolean;
  createdAt: string;
}

export interface ScorecardMetrics {
  syntheticBanner: string;
  totalIncidentsReceived: number;
  automaticallyClassifiedIncidents: number;
  correctRunbookMatches: number;
  evaluatedRunbookCases: number;
  approvedRecoveries: number;
  successfulRecoveries: number;
  failedRecoveries: number;
  verifiedResolutions: number;
  avgSimulatedTriageMinutes: number;
  avgSimulatedResolutionMinutes: number;
  ticketsAwaitingAction: number;
  ticketsByStatus: { status: string; count: number }[];
  runbookCoverage: { runbookId: string; name: string; matchedCount: number }[];
}

export type QBiteOperationalEventType =
  | 'ORDER_WRITE_FAILURE'
  | 'ORDER_STATUS_STALL'
  | 'KITCHEN_QUEUE_LAG'
  | 'MENU_SYNC_MISMATCH'
  | 'NOTIFICATION_DELIVERY_FAILURE'
  | 'CANTEEN_SETTINGS_CHANGED'
  | 'CLIENT_RUNTIME_ERROR'
  | 'SERVICE_LATENCY_SPIKE';

export type QBiteOperationalServiceId =
  | 'student-portal'
  | 'kitchen-portal'
  | 'admin-portal'
  | 'order-api'
  | 'firebase-database'
  | 'notification-service';

export type QBiteEventAuthMethod = 'FIREBASE_ID_TOKEN' | 'HMAC_SHA256';

export interface QBiteOperationalEventRecord {
  ingestId: string;
  eventId: string;
  sourceId: string;
  authMethod: QBiteEventAuthMethod;
  eventType: QBiteOperationalEventType;
  service: QBiteOperationalServiceId;
  severity: IncidentSeverity;
  occurredAt: string;
  receivedAt: string;
  summary: string;
  metrics: Record<string, string | number | boolean>;
  simulated: false;
}

export type OperatingMode = 'DEMO' | 'LIVE';

export type DemoScenarioKey =
  | 'ORDER_WRITE_FAILURE'
  | 'ORDER_STATUS_STALL'
  | 'KITCHEN_QUEUE_LAG'
  | 'MENU_SYNC_MISMATCH'
  | 'NOTIFICATION_DELIVERY_FAILURE'
  | 'CLIENT_RUNTIME_ERROR'
  | 'SERVICE_LATENCY_SPIKE';

export interface TelemetryTimePoint {
  timestamp: string;
  label: string;
  healthScore: number;
  avgLatencyMs: number;
  errorRatePercent: number;
  throughputRpm: number;
  activeOrders: number;
  incidentCount: number;
}

export interface DemoSimulationStatus {
  mode: OperatingMode;
  running: boolean;
  tickCount: number;
  lastTickAt: string;
  activeScenarioName: string | null;
}
