import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AITriageResult,
  DiagnosticLogRecord,
  EscalationLevel,
  Incident,
  IncidentCategory,
  IncidentSeverity,
  RunbookRecord,
  TicketPriority,
} from '../../src/types/nexus';
import { recommendRunbooksForIncident } from './runbook-engine';

export function severityToPriority(severity: IncidentSeverity): TicketPriority {
  if (severity === 'CRITICAL') return 'P1';
  if (severity === 'HIGH') return 'P2';
  if (severity === 'MEDIUM') return 'P3';
  return 'P4';
}

export function inferBusinessImpact(incident: Incident): string {
  const svc = incident.affectedService.toLowerCase();
  if (svc === 'firebase-database' || svc === 'order-api') {
    return 'Students cannot place or track cafeteria orders during active SVCE Smart Cafe hours; order throughput directly impacted.';
  }
  if (svc === 'kitchen-portal') {
    return 'Kitchen staff cannot see incoming student orders on the preparation board, delaying meal fulfillment and pickup.';
  }
  if (svc === 'student-portal') {
    return 'Students experience degraded menu loading or stale availability while browsing QBite cafeteria items.';
  }
  if (svc === 'admin-portal') {
    return 'Menu availability and price updates fail to sync cleanly, causing sold-out checkout conflicts for students.';
  }
  if (svc === 'notification-service') {
    return 'Students miss order confirmation and ready-for-pickup alerts, increasing counter queue congestion.';
  }
  return `${incident.severity} impact on ${incident.affectedService} within ${incident.affectedApplication}.`;
}

export function inferEscalationDecision(params: {
  severity: IncidentSeverity;
  category: IncidentCategory;
  affectedService: string;
  selectedRunbookId: string | null;
  confidenceScore: number;
  hasLogs: boolean;
}): { escalationLevel: EscalationLevel; escalationReason: string } {
  const { severity, category, affectedService, selectedRunbookId, confidenceScore, hasLogs } = params;
  if (selectedRunbookId === 'RB-005' || severity === 'LOW') {
    return {
      escalationLevel: 'L1_MONITOR',
      escalationReason: `Low-severity or transient anomaly (${selectedRunbookId || severity}) on ${affectedService}; monitor verification checks before escalating.`,
    };
  }
  if (severity === 'CRITICAL' || ['firebase-database', 'order-api'].includes(affectedService) || category === 'DATABASE') {
    return {
      escalationLevel: 'L3_SERVICE_OWNER',
      escalationReason: `${severity} ${category} impact on core service ${affectedService} requires L3 service-owner oversight and gated recovery approval.`,
    };
  }
  if (!hasLogs || confidenceScore < 65) {
    return {
      escalationLevel: 'L2_SRE_ONCALL',
      escalationReason: `Diagnostic confidence (${confidenceScore}%) requires L2 SRE on-call log verification prior to executing intrusive remediation.`,
    };
  }
  return {
    escalationLevel: 'L2_SRE_ONCALL',
    escalationReason: `${severity} ${category} issue on ${affectedService} aligns with L2 SRE on-call runbook verification and approval workflow.`,
  };
}

export function buildTroubleshootingSteps(params: {
  incident: Incident;
  category: IncidentCategory;
  logs: DiagnosticLogRecord[];
  selectedRunbook: RunbookRecord | null;
}): string[] {
  const { incident, category, logs, selectedRunbook } = params;
  const steps: string[] = [];
  if (logs.length === 0) {
    steps.push(`Attach recent application and error logs from ${incident.affectedService} before authorizing recovery.`);
  } else {
    const errorTotal = logs.reduce((sum, l) => sum + l.errorCount, 0);
    steps.push(`Inspect ${errorTotal} error line(s) across ${logs.length} attached log bundle(s) for ${incident.affectedService}.`);
  }
  if (selectedRunbook?.diagnosticSteps?.length) {
    steps.push(...selectedRunbook.diagnosticSteps.slice(0, 2));
  } else {
    steps.push(`Verify /healthz readiness and latency metrics for ${incident.affectedService} (${category}).`);
  }
  steps.push(`Check upstream/downstream QBite dependencies connected to ${incident.affectedService} before requesting approval.`);
  return Array.from(new Set(steps)).slice(0, 4);
}

export function deterministicTriage(params: {
  incident: Incident;
  logs: DiagnosticLogRecord[];
  runbooks: RunbookRecord[];
  autoProcessed?: boolean;
}): AITriageResult {
  const { incident, logs, runbooks, autoProcessed = false } = params;
  const combined = `${incident.title} ${incident.description} ${logs.map((l) => l.rawContent).join(' ')}`.toLowerCase();

  let category: IncidentCategory = incident.category;
  if (/database|pool exhausted|write_lock|firebase-database|orders-db/.test(combined)) category = 'DATABASE';
  else if (/tls handshake|network|latency|504|timeout waiting/.test(combined)) category = 'NETWORK';
  else if (/cpu|96%|memory|worker/.test(combined)) category = 'SERVER';
  else if (/notification|dlq|webhook/.test(combined)) category = 'CLOUD';

  let severity: IncidentSeverity = incident.severity;
  if (/false[- ]positive|canary.*200/.test(combined) && severity === 'HIGH') {
    severity = 'LOW';
  }

  const recommendation = recommendRunbooksForIncident({
    incident: { ...incident, category, severity },
    logs,
    investigation: null,
    runbooks,
  });

  const errorTotal = logs.reduce((sum, l) => sum + l.errorCount, 0);
  const warnTotal = logs.reduce((sum, l) => sum + l.warningCount, 0);
  const hasLogs = logs.length > 0;

  const detectedIssue =
    recommendation.selectedRunbook?.id === 'RB-005'
      ? `Transient monitoring false positive on ${incident.affectedService} (subsequent HTTP 200 OK observed)`
      : `${category} anomaly on ${incident.affectedService}: ${incident.title}`;

  const confidenceScore = hasLogs ? Math.min(94, Math.max(68, recommendation.confidenceScore)) : 46;

  const evidenceSummary = hasLogs
    ? `Analyzed ${logs.length} log bundle(s) (${errorTotal} error(s), ${warnTotal} warning(s)) plus incident telemetry for ${incident.affectedService}.`
    : `No diagnostic log bundles attached yet; preliminary classification relies strictly on incident metadata and synthetic telemetry.`;

  const recommendedNextAction = recommendation.selectedRunbook
    ? recommendation.preconditionsSatisfied
      ? `Run full Root-Cause Investigation and prepare ${recommendation.selectedRunbook.id} (${recommendation.selectedRunbook.name}) for human approval.`
      : `Collect missing diagnostic logs first, then evaluate ${recommendation.selectedRunbook.id} (${recommendation.selectedRunbook.name}).`
    : 'Run AI Root-Cause Investigation to inspect service dependencies and collect diagnostic logs.';

  const escalation = inferEscalationDecision({
    severity,
    category,
    affectedService: incident.affectedService,
    selectedRunbookId: recommendation.selectedRunbookId,
    confidenceScore,
    hasLogs,
  });

  const troubleshootingSteps = buildTroubleshootingSteps({
    incident,
    category,
    logs,
    selectedRunbook: recommendation.selectedRunbook,
  });

  return {
    id: `TRI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    incidentId: incident.id,
    detectedIssue,
    category,
    severity,
    priority: severityToPriority(severity),
    affectedService: incident.affectedService,
    businessImpact: inferBusinessImpact({ ...incident, severity }),
    confidenceScore,
    evidenceSummary,
    recommendedNextAction,
    recommendedRunbookId: recommendation.selectedRunbookId,
    escalationLevel: escalation.escalationLevel,
    escalationReason: escalation.escalationReason,
    troubleshootingSteps,
    provider: 'DEMO_DETERMINISTIC',
    autoProcessed,
    createdAt: new Date().toISOString(),
  };
}

export async function runAITriage(params: {
  incident: Incident;
  logs: DiagnosticLogRecord[];
  runbooks: RunbookRecord[];
  apiKey?: string;
  modelName?: string;
  explicitDemoFallback?: boolean;
  allowAutoFallback?: boolean;
  autoProcessed?: boolean;
}): Promise<{ triage: AITriageResult; engine: 'Gemini' | 'Demo Analyzer' }> {
  const {
    incident,
    logs,
    runbooks,
    apiKey,
    modelName = 'gemini-4-hydrogen',
    explicitDemoFallback = false,
    allowAutoFallback = false,
    autoProcessed = false,
  } = params;

  const trimmedKey = apiKey?.trim() || '';
  const hasKey = Boolean(trimmedKey && trimmedKey !== 'MY_GEMINI_API_KEY');

  if (explicitDemoFallback || (!hasKey && allowAutoFallback)) {
    return {
      triage: deterministicTriage({ incident, logs, runbooks, autoProcessed }),
      engine: 'Demo Analyzer',
    };
  }

  if (!hasKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Use Explicit Demo Triage or configure GEMINI_API_KEY.');
  }

  const ai = new GoogleGenAI({
    apiKey: trimmedKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const allowedRunbookIds = runbooks.map((r) => `${r.id}: ${r.name} (${r.actionType})`).join('\n');
  const logText =
    logs.length > 0
      ? logs.map((l) => `[${l.sourceName}]\n${l.rawContent}`).join('\n---\n').slice(0, 8000)
      : 'NO DIAGNOSTIC LOGS ATTACHED YET.';

  const prompt = `Perform senior IT operations triage on this incident for ${incident.affectedApplication}.
Return strictly valid JSON matching the schema. NEVER invent a runbook ID outside the Runbook Library list below. If logs are absent, keep confidenceScore <= 50 and state the evidence gap in evidenceSummary.

Incident:
ID: ${incident.id}
Title: ${incident.title}
Service: ${incident.affectedService}
Category: ${incident.category}
Severity: ${incident.severity}
Description: ${incident.description}

Diagnostic Logs:
${logText}

Runbook Library (ONLY choose recommendedRunbookId from these IDs):
${allowedRunbookIds}`;

  const response = await ai.models.generateContent({
    model: modelName,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedIssue: { type: Type.STRING },
          category: { type: Type.STRING },
          severity: { type: Type.STRING },
          businessImpact: { type: Type.STRING },
          confidenceScore: { type: Type.NUMBER },
          evidenceSummary: { type: Type.STRING },
          recommendedNextAction: { type: Type.STRING },
          recommendedRunbookId: { type: Type.STRING },
          escalationLevel: { type: Type.STRING, enum: ['L1_MONITOR', 'L2_SRE_ONCALL', 'L3_SERVICE_OWNER'] },
          escalationReason: { type: Type.STRING },
          troubleshootingSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'detectedIssue',
          'category',
          'severity',
          'businessImpact',
          'confidenceScore',
          'evidenceSummary',
          'recommendedNextAction',
          'recommendedRunbookId',
          'escalationLevel',
          'escalationReason',
          'troubleshootingSteps',
        ],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
  const validCategories: IncidentCategory[] = ['APPLICATION', 'DATABASE', 'NETWORK', 'SERVER', 'SECURITY', 'CLOUD', 'STORAGE', 'OTHER'];
  const validSeverities: IncidentSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const validEscalations: EscalationLevel[] = ['L1_MONITOR', 'L2_SRE_ONCALL', 'L3_SERVICE_OWNER'];
  const cat = validCategories.includes(String(parsed.category).toUpperCase() as IncidentCategory)
    ? (String(parsed.category).toUpperCase() as IncidentCategory)
    : incident.category;
  const sev = validSeverities.includes(String(parsed.severity).toUpperCase() as IncidentSeverity)
    ? (String(parsed.severity).toUpperCase() as IncidentSeverity)
    : incident.severity;

  const candidateRb = String(parsed.recommendedRunbookId || '').trim();
  const matchedRunbook = runbooks.find((r) => r.id === candidateRb) || runbooks[0] || null;
  const matchedRb = matchedRunbook?.id || null;
  const rawConfidence = Number(parsed.confidenceScore ?? 75);
  const cappedConfidence = logs.length === 0 ? Math.min(50, Math.max(20, rawConfidence)) : Math.min(98, Math.max(30, Math.round(rawConfidence)));

  const fallbackEscalation = inferEscalationDecision({
    severity: sev,
    category: cat,
    affectedService: incident.affectedService,
    selectedRunbookId: matchedRb,
    confidenceScore: cappedConfidence,
    hasLogs: logs.length > 0,
  });
  const parsedEsc = String(parsed.escalationLevel || '').toUpperCase() as EscalationLevel;
  const escalationLevel = validEscalations.includes(parsedEsc) ? parsedEsc : fallbackEscalation.escalationLevel;
  const escalationReason =
    typeof parsed.escalationReason === 'string' && parsed.escalationReason.trim()
      ? parsed.escalationReason.trim()
      : fallbackEscalation.escalationReason;
  const troubleshootingSteps =
    Array.isArray(parsed.troubleshootingSteps) && parsed.troubleshootingSteps.length > 0
      ? parsed.troubleshootingSteps.map(String).slice(0, 5)
      : buildTroubleshootingSteps({ incident, category: cat, logs, selectedRunbook: matchedRunbook });

  const triage: AITriageResult = {
    id: `TRI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    incidentId: incident.id,
    detectedIssue: String(parsed.detectedIssue || incident.title),
    category: cat,
    severity: sev,
    priority: severityToPriority(sev),
    affectedService: incident.affectedService,
    businessImpact: String(parsed.businessImpact || inferBusinessImpact(incident)),
    confidenceScore: cappedConfidence,
    evidenceSummary: String(parsed.evidenceSummary || 'Analyzed incident telemetry and attached logs.'),
    recommendedNextAction: String(parsed.recommendedNextAction || 'Proceed to Investigation and Runbook verification.'),
    recommendedRunbookId: matchedRb,
    escalationLevel,
    escalationReason,
    troubleshootingSteps,
    provider: 'GEMINI',
    autoProcessed,
    createdAt: new Date().toISOString(),
  };

  return { triage, engine: 'Gemini' };
}
