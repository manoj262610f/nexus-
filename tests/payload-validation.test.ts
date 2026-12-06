import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureTicketSynced, handleCreateTicket, handleDeleteRunbook, handleRunTriage, handleSaveRunbook } from '../worker/handlers/ps21';
import { handleInvestigate } from '../worker/handlers/api';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import { GeminiInvestigationError } from '../worker/services/gemini';
import { runAITriage } from '../worker/services/triage-engine';
import type { Incident, RunbookRecord } from '../src/types/nexus';
import type { WorkerEnv } from '../worker/types/env';

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'INC-PAY-100',
    title: 'Database write queue timeout on order-api',
    description: 'Student checkout failed with HTTP 503 during peak lunch load.',
    category: 'DATABASE',
    severity: 'CRITICAL',
    status: 'OPEN',
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: 'order-api',
    environment: 'qbite-simulation',
    source: 'Test Harness',
    reporter: 'test-operator',
    isDemo: true,
    syntheticTelemetry: null,
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z',
    ...overrides,
  };
}

function makeRunbooks(): RunbookRecord[] {
  return [
    {
      id: 'RB-001',
      name: 'DB Connection Pool Reset',
      description: 'Reset connection pool leases in simulation sandbox.',
      category: 'DATABASE',
      targetServices: ['order-api', 'firebase-database'],
      triggerConditions: ['Write lock timeout'],
      preconditions: ['Diagnostic logs attached'],
      diagnosticSteps: ['Inspect pool leases'],
      recoveryActions: [{ order: 1, title: 'Drain leases', detail: 'Drain timed-out pool leases' }],
      actionType: 'SIMULATED_CONNECTION_RETRY',
      riskLevel: 'MEDIUM',
      approvalPolicy: 'Requires Human Operator approval.',
      expectedResults: 'HTTP 200 HEALTHY',
      verificationCriteria: ['HTTP 200 OK'],
      rollbackInstructions: 'Revert pool config.',
      isCustom: false,
      updatedAt: '2026-12-06T00:00:00.000Z',
    },
  ];
}

test('NEXUS AI Pre-Live Payload Clamping & Schema Validation Suite', async (t) => {
  await t.test('1. runAITriage clamps oversized Gemini outputs, handles non-string types, and ensures integer confidenceScore', async () => {
    const incident = makeIncident({ affectedService: 'svc-'.repeat(70) });
    const runbooks = makeRunbooks();

    const { triage, engine } = await runAITriage({
      incident,
      logs: [], // 0 logs -> cappedConfidence must still be an integer in [20..50]
      runbooks,
      apiKey: 'fake-key-for-mock',
      generateContentFn: async () => ({
        text: JSON.stringify({
          detectedIssue: 'X'.repeat(900),
          category: 'INVALID_CAT',
          severity: 'INVALID_SEV',
          businessImpact: 'Y'.repeat(1800),
          confidenceScore: 42.75, // float with 0 logs!
          evidenceSummary: 'Z'.repeat(3500),
          recommendedNextAction: 'N'.repeat(900),
          recommendedRunbookId: '../../evil',
          escalationLevel: 'UNKNOWN_TIER',
          escalationReason: 'R'.repeat(1600),
          troubleshootingSteps: ['Step '.repeat(120), 12345, null, 'Step 2', 'Step 3', 'Step 4', 'Step 5', 'Step 6'],
        }),
      }),
    });

    assert.equal(engine, 'Gemini');
    assert.ok(triage.detectedIssue.length <= 500);
    assert.ok(triage.affectedService.length <= 160);
    assert.ok(triage.businessImpact.length <= 1000);
    assert.ok(triage.evidenceSummary.length <= 2000);
    assert.ok(triage.recommendedNextAction.length <= 500);
    assert.ok((triage.escalationReason || '').length <= 1000);
    assert.equal(Number.isInteger(triage.confidenceScore), true);
    assert.ok(triage.confidenceScore >= 20 && triage.confidenceScore <= 50);
    assert.equal(triage.recommendedRunbookId, 'RB-001');
    assert.equal(triage.category, incident.category);
    assert.equal(triage.severity, incident.severity);
    assert.ok((triage.troubleshootingSteps || []).length <= 5);
    for (const step of triage.troubleshootingSteps || []) {
      assert.equal(typeof step, 'string');
      assert.ok(step.length <= 300);
    }

    // Non-numeric / NaN confidenceScore string & non-string field types fallback safely
    const { triage: fallbackTriage } = await runAITriage({
      incident,
      logs: [],
      runbooks,
      apiKey: 'fake-key-for-mock',
      generateContentFn: async () => ({
        text: JSON.stringify({
          detectedIssue: { nested: 'bad' },
          businessImpact: ['array', 'bad'],
          confidenceScore: 'NaN-high',
          evidenceSummary: null,
          recommendedNextAction: 999,
          recommendedRunbookId: 'RB-001',
          escalationReason: false,
          troubleshootingSteps: [],
        }),
      }),
    });
    assert.equal(Number.isInteger(fallbackTriage.confidenceScore), true);
    assert.equal(fallbackTriage.confidenceScore, 46);
    assert.equal(fallbackTriage.detectedIssue, incident.title.slice(0, 500));
    assert.ok(fallbackTriage.evidenceSummary.length > 0 && fallbackTriage.evidenceSummary.length <= 2000);

    // Malformed JSON or top-level JSON array rejected cleanly
    await assert.rejects(
      () =>
        runAITriage({
          incident,
          logs: [],
          runbooks,
          apiKey: 'fake-key-for-mock',
          generateContentFn: async () => ({ text: '{bad-json' }),
        }),
      /malformed JSON/i
    );
    await assert.rejects(
      () =>
        runAITriage({
          incident,
          logs: [],
          runbooks,
          apiKey: 'fake-key-for-mock',
          generateContentFn: async () => ({ text: '[1, 2, 3]' }),
        }),
      /expected object/i
    );
  });

  await t.test('2. handleCreateTicket clamps diagnosticLogs to <= 120000 chars before analysis & storage', async () => {
    const storage = new DemoStorageAdapter();
    await storage.ensureInitialized();

    const oversizedLogs = `2026-12-06T00:00:00Z ERROR [order-api] ${'A'.repeat(130_000)}`;
    const req = new Request('https://nexus.local/api/v1/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Large diagnostic log payload test',
        description: 'Testing 120,000-character rawContent clamping in handleCreateTicket.',
        affectedService: 'order-api',
        category: 'APPLICATION',
        severity: 'HIGH',
        diagnosticLogs: oversizedLogs,
      }),
    });

    const res = await handleCreateTicket(storage, req);
    assert.equal(res.status, 201);
    const json = (await res.json()) as { incident: Incident };
    const logs = await storage.listLogs(json.incident.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].rawContent.length, 120_000);
  });

  await t.test('3. handleSaveRunbook & handleDeleteRunbook strictly validate ^[a-zA-Z0-9_-]{1,64}$ runbook IDs', async () => {
    const storage = new DemoStorageAdapter();
    await storage.ensureInitialized();

    const badIds = ['../escape', 'rb with spaces', 'rb@invalid', 'rb.dot', 'R'.repeat(65)];
    for (const badId of badIds) {
      const createRes = await handleSaveRunbook(
        storage,
        new Request('https://nexus.local/api/v1/runbooks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: badId,
            name: 'Invalid ID Runbook',
            description: 'Should fail ID regex validation.',
          }),
        })
      );
      assert.equal(createRes.status, 400, `Expected 400 for body.id=${badId}`);
      const errJson = (await createRes.json()) as { error: { code: string } };
      assert.equal(errJson.error.code, 'INVALID_RUNBOOK_ID');

      const patchRes = await handleSaveRunbook(
        storage,
        new Request('https://nexus.local/api/v1/runbooks/bad', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Invalid Path ID Runbook',
            description: 'Should fail existingId regex validation.',
          }),
        }),
        badId
      );
      assert.equal(patchRes.status, 400, `Expected 400 for existingId=${badId}`);

      const delRes = await handleDeleteRunbook(
        storage,
        badId,
        new Request('https://nexus.local/api/v1/runbooks/bad', { method: 'DELETE' })
      );
      assert.equal(delRes.status, 400, `Expected 400 on delete for id=${badId}`);
    }

    // Valid custom runbook ID passes cleanly
    const goodRes = await handleSaveRunbook(
      storage,
      new Request('https://nexus.local/api/v1/runbooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'RB-CUSTOM_01',
          name: 'Valid Custom Runbook',
          description: 'Valid custom operational recovery procedure.',
          category: 'APPLICATION',
          actionType: 'SIMULATED_HEALTH_CHECK',
          riskLevel: 'LOW',
        }),
      })
    );
    assert.equal(goodRes.status, 201);
  });

  await t.test('4. ensureTicketSynced & handleInvestigate error paths clamp audit/ticket/systemEvent fields to Firestore limits', async () => {
    const storage = new DemoStorageAdapter();
    await storage.ensureInitialized();

    const incident = makeIncident({ id: 'INC-CLAMP-01' });
    await storage.createIncident(incident);

    const synced = await ensureTicketSynced(storage, incident, {
      actor: 'A'.repeat(250),
      action: 'E'.repeat(120),
      note: 'N'.repeat(2500),
      patch: {
        aiDiagnosis: 'D'.repeat(2600),
        selectedRunbookName: 'R'.repeat(300),
        assignedTeam: 'T'.repeat(200),
        assignedOperator: 'O'.repeat(200),
        verificationResult: 'VERIFIED' as never,
        resolutionNotes: 'S'.repeat(2600),
      },
    });
    assert.ok((synced.aiDiagnosis || '').length <= 2000);
    assert.ok((synced.selectedRunbookName || '').length <= 180);
    assert.ok(synced.assignedTeam.length <= 120);
    assert.ok(synced.assignedOperator.length <= 120);
    assert.ok((synced.resolutionNotes || '').length <= 2000);
    const lastAct = synced.activityHistory[synced.activityHistory.length - 1];
    assert.ok(lastAct.actor.length <= 120);
    assert.ok(lastAct.note.length <= 2000);

    // Trigger Gemini investigation error with missing/invalid key to verify system event & audit log clamping
    const env: WorkerEnv = {
      GEMINI_API_KEY: undefined,
      ENVIRONMENT: 'test',
    };
    const longActor = 'L'.repeat(220);
    const failRes = await handleInvestigate(
      storage,
      env,
      'INC-CLAMP-01',
      new Request('https://nexus.local/api/v1/incidents/INC-CLAMP-01/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: longActor, useDemoFallback: false }),
      })
    );
    assert.equal(failRes.status, 503);

    const sysEvents = await storage.listSystemEvents(10);
    for (const evt of sysEvents) {
      assert.ok(evt.component.length <= 120);
      assert.ok(evt.message.length <= 2000);
    }
    const audits = await storage.listAuditLogs('INC-CLAMP-01');
    for (const aud of audits) {
      assert.ok(aud.actor.length <= 120);
      assert.ok(aud.description.length <= 2000);
      assert.ok(aud.eventType.length <= 80);
    }
  });

  await t.test('5. runAITriage retries transient errors across gemini-4-hydrogen -> gemini-3.1-flash-lite and handleRunTriage preserves Gemini error codes', async () => {
    const storage = new DemoStorageAdapter();
    await storage.ensureInitialized();
    const runbooks = await storage.listRunbooks();
    const incident = makeIncident({ id: 'INC-TRI-FALLBACK' });
    await storage.createIncident(incident);

    const attemptedModels: string[] = [];
    const { triage, engine } = await runAITriage({
      incident,
      logs: [],
      runbooks,
      apiKey: 'fake-key-for-mock',
      modelName: 'gemini-4-hydrogen',
      generateContentFn: async ({ model }) => {
        attemptedModels.push(model);
        if (model === 'gemini-4-hydrogen') {
          throw new Error('503 Service Unavailable: overloaded');
        }
        return {
          text: `\`\`\`json\n${JSON.stringify({
            detectedIssue: 'Recovered via secondary Gemini model',
            category: 'DATABASE',
            severity: 'CRITICAL',
            businessImpact: 'Student orders impacted.',
            confidenceScore: 44,
            evidenceSummary: 'Logs absent; confidence capped.',
            recommendedNextAction: 'Collect database logs.',
            recommendedRunbookId: runbooks[0].id,
            escalationLevel: 'L3_SERVICE_OWNER',
            escalationReason: 'Core service affected.',
            troubleshootingSteps: ['Inspect order-api readiness'],
          })}\n\`\`\``,
        };
      },
    });

    assert.equal(engine, 'Gemini');
    assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
    assert.equal(triage.detectedIssue, 'Recovered via secondary Gemini model');

    const failRes = await handleRunTriage(
      storage,
      { GEMINI_API_KEY: undefined, ENVIRONMENT: 'test' },
      'INC-TRI-FALLBACK',
      new Request('https://nexus.local/api/v1/incidents/INC-TRI-FALLBACK/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: 'test-operator', useDemoFallback: false }),
      })
    );
    assert.equal(failRes.status, 503);
    const failJson = (await failRes.json()) as { error?: { code?: string } };
    assert.equal(failJson.error?.code, 'GEMINI_NOT_CONFIGURED');

    await assert.rejects(
      () =>
        runAITriage({
          incident,
          logs: [],
          runbooks,
          apiKey: undefined,
        }),
      (err: unknown) => err instanceof GeminiInvestigationError && err.code === 'GEMINI_NOT_CONFIGURED'
    );
  });
});
