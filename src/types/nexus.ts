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
  | 'SIMULATED_HEALTH_CHECK'
  | 'SIMULATED_AVAILABILITY_VERIFY'
  | 'SIMULATED_MONITOR_ONLY';

export type ApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'MORE_EVIDENCE_REQUESTED'
  | 'EXPIRED';

export type ExecutionOutcome = 'SUCCESS' | 'FAILED' | 'PARTIAL_SUCCESS';

export type VerificationOutcome = 'VERIFIED' | 'FAILED' | 'INCONCLUSIVE';

export type SimulationEnvironmentMode = 'NORMAL' | 'INCIDENT' | 'RECOVERED';

export type ServiceHealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';

export type AuditEventType =
  | 'INCIDENT_CREATED'
  | 'INCIDENT_UPDATED'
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
  | 'ENVIRONMENT_MODE_CHANGED'
  | 'DEMO_DATA_RESET';

export interface SyntheticTelemetrySnapshot {
  healthStatus?: ServiceHealthStatus;
  httpCode?: number | null;
  cpuPercent?: number | null;
  memoryPercent?: number | null;
  latencyStatus?: string;
  poolState?: string;
  paymentConnectivity?: string;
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
  verificationCriteria?: string[];
  requiresHumanApproval?: boolean;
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
  passed: boolean;
  outcome?: VerificationOutcome;
  summary: string;
  verifiedAt: string;
}

export interface ExecutionRecord {
  id: string;
  incidentId: string;
  recoveryPlanId: string;
  approvalId: string;
  actionType: RecoveryActionType;
  simulated: true;
  status: ExecutionOutcome;
  startedAt: string;
  completedAt: string;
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
  metrics: {
    cpuPercent: number;
    memoryPercent: number;
    latencyMs: number;
    httpCode: number;
    poolUsage: string;
    paymentConnectivity: string;
    note: string;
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

export interface DemoScenario {
  code: string;
  name: string;
  incidentId: string;
  severity: IncidentSeverity;
  service: string;
  businessImpact: string;
  technicalDescription: string;
  syntheticLogs: string[];
  syntheticTelemetry: SyntheticTelemetrySnapshot;
  expectedInvestigationGoals: string[];
  permittedRecoveryActions: RecoveryActionType[];
  verificationCriteria: string;
}

export interface SimulationStreamEvent {
  id: string;
  timestamp: string;
  service: string;
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  message: string;
  incidentId?: string;
}

export interface EnterpriseSnapshot {
  simulatedBanner: string;
  companyName: 'NEXUS MART';
  industry: string;
  environment: string;
  infrastructure: string;
  operationalPurpose: string;
  environmentMode: SimulationEnvironmentMode;
  services: VirtualService[];
  topology: ServiceDependencyEdge[];
  scenarios: DemoScenario[];
  eventStream: SimulationStreamEvent[];
}

export interface CopilotResponse {
  incidentId: string;
  question: string;
  answer: string;
  groundedFacts: string[];
  missingEvidenceNote: string | null;
  aiGenerated: boolean;
  engineLabel: 'GEMINI AI' | 'RULE-BASED FALLBACK';
  modelName: string;
  answeredAt: string;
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
  storageMode: 'CLOUDFLARE_D1' | 'DEMO_ADAPTER';
  geminiConfigured: boolean;
  enterprise?: EnterpriseSnapshot;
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
    status: 'CONFIGURED' | 'NOT_CONFIGURED' | 'ERROR';
    model: string;
    detail: string;
  };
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
}
