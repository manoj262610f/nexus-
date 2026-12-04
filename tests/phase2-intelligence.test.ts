import assert from 'node:assert/strict';
import test from 'node:test';
import { handleApiRequest } from '../worker/router';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import type { WorkerEnv } from '../worker/types/env';

function makeRequest(path: string, method = 'GET', body?: unknown): Request {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function callApi(
  storage: DemoStorageAdapter,
  path: string,
  method = 'GET',
  body?: unknown,
  env: WorkerEnv = {}
) {
  const res = await handleApiRequest(makeRequest(path, method, body), storage, env, 'Phase2 Test Runner');
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }
  return { status: res.status, headers: res.headers, text, json };
}

test('NEXUS AI Phase 2 Enterprise Intelligence Enhancement Suite', async (t) => {
  const storage = new DemoStorageAdapter();
  await storage.ensureInitialized();

  await t.test('1. Intelligent AI Triage returns escalation level, rationale, and troubleshooting checklist', async () => {
    const injectRes = await callApi(storage, '/api/v1/qbite/inject/INC-QB001', 'POST', {
      actor: 'Phase2 Tester',
    });
    assert.equal(injectRes.status, 200);

    const triageRes = await callApi(storage, '/api/v1/incidents/INC-QB001/triage', 'POST', {
      actor: 'Phase2 Tester',
      useDemoFallback: true,
    });
    assert.equal(triageRes.status, 200);

    const triage = triageRes.json.triage as {
      escalationLevel: string;
      escalationReason: string;
      troubleshootingSteps: string[];
      priority: string;
      severity: string;
    };

    assert.ok(['L1_MONITOR', 'L2_SRE_ONCALL', 'L3_SERVICE_OWNER'].includes(triage.escalationLevel));
    assert.ok(typeof triage.escalationReason === 'string' && triage.escalationReason.length > 10);
    assert.ok(Array.isArray(triage.troubleshootingSteps) && triage.troubleshootingSteps.length >= 3);
    assert.ok(['P1', 'P2', 'P3', 'P4'].includes(triage.priority));
  });

  await t.test('2. Multi-Domain Copilot grounds answers in Tickets, Runbooks, and Live QBite Service Health', async () => {
    const invRes = await callApi(storage, '/api/v1/incidents/INC-QB001/investigate', 'POST', {
      actor: 'Phase2 Tester',
      useDemoFallback: true,
    });
    assert.equal(invRes.status, 200);

    const ticketQuery = await callApi(storage, '/api/v1/incidents/INC-QB001/copilot', 'POST', {
      question: 'What is the linked IT ticket status and SLA priority?',
      useRuleFallback: true,
    });
    assert.equal(ticketQuery.status, 200);
    const ticketResp = (ticketQuery.json.data as {
      response: {
        answer: string;
        evidenceReferences: string[];
        contextDomainsUsed: string[];
      };
    }).response;
    assert.match(ticketResp.answer, /ticket|priority|sla|status/i);
    assert.ok(ticketResp.contextDomainsUsed.includes('Tickets'));
    assert.ok(ticketResp.contextDomainsUsed.includes('Runbooks'));
    assert.ok(ticketResp.contextDomainsUsed.includes('Services'));
    assert.ok(Array.isArray(ticketResp.evidenceReferences) && ticketResp.evidenceReferences.length >= 2);

    const runbookQuery = await callApi(storage, '/api/v1/incidents/INC-QB001/copilot', 'POST', {
      question: 'Which runbook is recommended and are preconditions satisfied?',
      useRuleFallback: true,
    });
    assert.equal(runbookQuery.status, 200);
    const rbResp = (runbookQuery.json.data as { response: { answer: string; contextDomainsUsed: string[] } }).response;
    assert.match(rbResp.answer, /runbook|RB-|precondition/i);
    assert.ok(rbResp.contextDomainsUsed.includes('Runbooks'));

    const healthQuery = await callApi(storage, '/api/v1/incidents/INC-QB001/copilot', 'POST', {
      question: 'What is the current live service latency and error rate health snapshot?',
      useRuleFallback: true,
    });
    assert.equal(healthQuery.status, 200);
    const healthResp = (healthQuery.json.data as { response: { answer: string; contextDomainsUsed: string[] } }).response;
    assert.match(healthResp.answer, /latency|ms|error rate|firebase-database|service/i);
    assert.ok(healthResp.contextDomainsUsed.includes('Services'));
  });

  await t.test('3. Root-Cause Analysis returns chronological timeline, symptom-cause links, and lifecycle summary', async () => {
    const analysisRes = await callApi(storage, '/api/v1/incidents/INC-QB001/analysis');
    assert.equal(analysisRes.status, 200);
    assert.equal(analysisRes.json.success, true);

    const data = analysisRes.json.data as {
      timeline: { id: string; timestamp: string; stage: string; category: string }[];
      symptomCauseLinks: {
        symptom: string;
        source: string;
        linkedCause: string;
        classification: string;
        confidence: string;
      }[];
      lifecycleSummary: {
        currentStage: string;
        completedStages: string[];
        latestTriage: unknown;
        linkedTicket: unknown;
      };
    };

    assert.ok(Array.isArray(data.timeline) && data.timeline.length >= 3);
    for (let i = 1; i < data.timeline.length; i++) {
      assert.ok(
        new Date(data.timeline[i - 1].timestamp).getTime() <= new Date(data.timeline[i].timestamp).getTime(),
        'Timeline events should be ordered chronologically'
      );
    }

    assert.ok(Array.isArray(data.symptomCauseLinks) && data.symptomCauseLinks.length >= 2);
    assert.ok(data.symptomCauseLinks.some((l) => l.classification === 'CONFIRMED_EVIDENCE'));
    assert.ok(data.symptomCauseLinks.some((l) => l.classification === 'AI_HYPOTHESIS'));

    assert.ok(data.lifecycleSummary);
    assert.ok(data.lifecycleSummary.latestTriage);
    assert.ok(data.lifecycleSummary.linkedTicket);
    assert.ok(data.lifecycleSummary.completedStages.includes('DETECT'));
    assert.ok(data.lifecycleSummary.completedStages.includes('TRIAGE'));
    assert.ok(data.lifecycleSummary.completedStages.includes('INVESTIGATE'));
  });

  await t.test('4. Correlated Multi-Fault Simulator creates incident, 2 correlated logs, ticket, and supports multi-hypothesis RCA', async () => {
    const dbFaultRes = await callApi(storage, '/api/v1/simulation/fault', 'POST', {
      faultType: 'DB_CONNECTIVITY',
      targetService: 'firebase-database',
      actor: 'Phase2 Simulator',
    });
    assert.equal(dbFaultRes.status, 201);
    assert.equal(dbFaultRes.json.ok, true);

    const dbIncident = dbFaultRes.json.incident as { id: string; affectedService: string; status: string };
    const dbLogs = dbFaultRes.json.logs as { id: string; incidentId: string; sourceName: string }[];
    const dbTicket = dbFaultRes.json.ticket as { id: string; incidentId: string };
    const dbEnterprise = dbFaultRes.json.enterprise as {
      realQBiteConnected: boolean;
      environmentMode: string;
    };

    assert.ok(dbIncident.id);
    assert.equal(dbIncident.affectedService, 'firebase-database');
    assert.equal(dbIncident.status, 'OPEN');
    assert.equal(dbLogs.length, 2);
    assert.equal(dbTicket.incidentId, dbIncident.id);
    assert.equal(dbEnterprise.realQBiteConnected, false);
    assert.equal(dbEnterprise.environmentMode, 'INCIDENT');

    const invDbRes = await callApi(storage, `/api/v1/incidents/${dbIncident.id}/investigate`, 'POST', {
      actor: 'Phase2 Tester',
      useDemoFallback: true,
    });
    assert.equal(invDbRes.status, 200);
    const invData = invDbRes.json.data as {
      report: { hypotheses: { id: string; confidenceRationale: string }[]; symptomCauseLinks?: unknown[] };
    };
    assert.ok(invData.report.hypotheses.length >= 2);
    assert.ok(invData.report.hypotheses[0].confidenceRationale.length > 5);

    const latencyFaultRes = await callApi(storage, '/api/v1/simulation/fault', 'POST', {
      faultType: 'LATENCY_SPIKE',
      targetService: 'student-portal',
      actor: 'Phase2 Simulator',
    });
    assert.equal(latencyFaultRes.status, 201);
    const latLogs = latencyFaultRes.json.logs as unknown[];
    const latEnterprise = latencyFaultRes.json.enterprise as { realQBiteConnected: boolean };
    assert.equal(latLogs.length, 2);
    assert.equal(latEnterprise.realQBiteConnected, false);

    const invalidFaultRes = await callApi(storage, '/api/v1/simulation/fault', 'POST', {
      faultType: 'INVALID_FAULT',
      targetService: 'student-portal',
    });
    assert.equal(invalidFaultRes.status, 400);
  });
});
