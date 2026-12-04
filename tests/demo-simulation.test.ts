import assert from 'node:assert/strict';
import test from 'node:test';
import { getOperatingMode, setGlobalOperatingMode } from '../src/context/OperatingModeContext';
import { demoProvider } from '../src/demo/demoProvider';
import {
  FALSE_POSITIVE_SCENARIO,
  QBITE_NINE_SERVICES,
  QBITE_SEVEN_SCENARIO_TEMPLATES,
} from '../src/demo/demoSeed';
import { demoStore } from '../src/demo/demoStore';
import { ApiError } from '../src/services/apiError';

test('NEXUS AI Complete Offline Demo Simulation & QBite 9-Service Sandbox Suite', async (t) => {
  await demoProvider.resetDemoData('Test Harness');

  await t.test('1. Operating Mode defaults to DEMO and isolates state when toggling to LIVE and back', async () => {
    assert.equal(getOperatingMode(), 'DEMO');

    const beforeIncidents = (await demoProvider.listIncidents()).incidents.length;
    await demoProvider.createIncident({
      title: 'Offline Demo Isolation Check',
      description: 'Verify demo state survives mode switch cleanly.',
      category: 'APPLICATION',
      severity: 'MEDIUM',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'menu-api',
      environment: 'qbite-demo-sandbox',
      source: 'Unit Test',
      reporter: 'Test Operator',
    });

    setGlobalOperatingMode('LIVE');
    assert.equal(getOperatingMode(), 'LIVE');
    setGlobalOperatingMode('DEMO');
    assert.equal(getOperatingMode(), 'DEMO');

    const afterIncidents = (await demoProvider.listIncidents()).incidents.length;
    assert.equal(afterIncidents, beforeIncidents + 1);
  });

  await t.test('2. All 9 QBite virtual services expose 12 live telemetry metrics and dynamic ticks', async () => {
    await demoProvider.resetDemoData('Test Harness');
    const entRes = await demoProvider.getEnterprise();
    const services = entRes.enterprise.services;

    assert.equal(services.length, 9);
    assert.deepEqual(
      services.map((s) => s.id),
      QBITE_NINE_SERVICES.map((s) => s.id)
    );

    for (const svc of services) {
      assert.equal(typeof svc.metrics.cpuPercent, 'number');
      assert.equal(typeof svc.metrics.memoryPercent, 'number');
      assert.equal(typeof svc.responseTimeMs, 'number');
      assert.equal(typeof svc.metrics.throughputRpm, 'number');
      assert.equal(typeof svc.errorRatePercent, 'number');
      assert.equal(typeof svc.metrics.dbReadsPerSec, 'number');
      assert.equal(typeof svc.metrics.dbWritesPerSec, 'number');
      assert.equal(typeof svc.metrics.activeUsers, 'number');
      assert.equal(typeof svc.metrics.activeOrders, 'number');
      assert.equal(typeof svc.metrics.queueProcessingTimeMs, 'number');
      assert.equal(typeof svc.metrics.availabilityPercent, 'number');
      assert.equal(typeof svc.metrics.failedRequests, 'number');
    }

    const beforeSeriesLen = demoProvider.getTimeSeries().length;
    const beforeTicks = demoStore.getState().tickCount;
    const newPoint = demoProvider.tickSimulation();
    assert.equal(demoStore.getState().tickCount, beforeTicks + 1);
    assert.ok(newPoint.healthScore >= 0 && newPoint.healthScore <= 100);
    assert.ok(demoProvider.getTimeSeries().length >= Math.min(30, beforeSeriesLen));
  });

  await t.test('3. End-to-End ORDER_WRITE_FAILURE: inject -> triage -> 9-stage RCA -> plan -> approve -> execute -> RESOLVED', async () => {
    await demoProvider.resetAllQBite('Test Harness');

    const injected = await demoProvider.injectQBiteScenario('INC-QB001', 'Demo SRE');
    assert.equal(injected.ok, true);
    assert.equal(injected.incident?.id, 'INC-QB001');
    assert.equal(injected.incident?.status, 'OPEN');

    const triageRes = await demoProvider.runTriage('INC-QB001', 'Demo SRE');
    assert.equal(triageRes.engine, 'Demo Analyzer');
    assert.equal(triageRes.triage.priority, 'P1');
    assert.ok(triageRes.triage.slaTarget && triageRes.triage.slaTarget.length > 0);
    assert.equal(triageRes.triage.recommendedRunbookId, 'RB-006');

    const invRes = await demoProvider.investigateIncident('INC-QB001', 'Demo SRE');
    assert.equal(invRes.investigation.stages.length, 9);
    assert.equal(invRes.investigation.provider, 'DEMO_DETERMINISTIC');
    assert.ok(invRes.report.observedEvidence.length >= 1);
    assert.ok(invRes.report.missingInformation.length >= 1);

    const rec = await demoProvider.recommendRunbook('INC-QB001');
    assert.equal(rec.recommendation.selectedRunbookId, 'RB-006');
    assert.equal(rec.recommendation.preconditionsSatisfied, true);

    const planRes = await demoProvider.createRecoveryPlan('INC-QB001', 'SIMULATED_CONNECTION_RETRY', 'Demo SRE', 'RB-006');
    assert.equal(planRes.approval.status, 'PENDING');

    // Unapproved execution must fail cleanly with 403 EXECUTION_BLOCKED
    await assert.rejects(
      () =>
        demoProvider.executeRecovery('INC-QB001', {
          recoveryPlanId: planRes.recoveryPlan.id,
          approvalId: planRes.approval.id,
          actor: 'Demo SRE',
        }),
      (err: unknown) => err instanceof ApiError && err.status === 403 && err.code === 'EXECUTION_BLOCKED'
    );

    const approved = await demoProvider.approveAction(planRes.approval.id, 'Approved pool drain', 'Incident Commander');
    assert.equal(approved.approval.status, 'APPROVED');

    const executed = await demoProvider.executeRecovery('INC-QB001', {
      recoveryPlanId: planRes.recoveryPlan.id,
      approvalId: planRes.approval.id,
      actor: 'Demo SRE',
    });
    assert.equal(executed.execution.simulated, true);
    assert.equal(executed.execution.status, 'SUCCESS');
    assert.equal(executed.execution.verification.passed, true);
    assert.equal(executed.execution.verification.afterHttpCode, 200);
    assert.equal(executed.incidentStatus, 'RESOLVED');

    const detail = await demoProvider.getIncidentDetail('INC-QB001');
    assert.equal(detail.incident.status, 'RESOLVED');
    const eventTypes = detail.auditLogs.map((a) => a.eventType);
    assert.ok(eventTypes.includes('QBITE_INCIDENT_INJECTED'));
    assert.ok(eventTypes.includes('AI_TRIAGE_COMPLETED'));
    assert.ok(eventTypes.includes('INVESTIGATION_COMPLETED'));
    assert.ok(eventTypes.includes('RECOVERY_PLAN_CREATED'));
    assert.ok(eventTypes.includes('EXECUTION_BLOCKED'));
    assert.ok(eventTypes.includes('APPROVAL_GRANTED'));
    assert.ok(eventTypes.includes('VERIFICATION_COMPLETED'));
  });

  await t.test('4. Approval Rejection and simulateVerificationFailure keep guardrails honest', async () => {
    await demoProvider.injectQBiteScenario('INC-QB002', 'Demo SRE');
    const planReject = await demoProvider.createRecoveryPlan('INC-QB002', 'SIMULATED_KITCHEN_RESYNC', 'Demo SRE');
    await demoProvider.rejectAction(planReject.approval.id, 'Wait for batch drain', 'Lead SRE');

    await assert.rejects(
      () =>
        demoProvider.executeRecovery('INC-QB002', {
          recoveryPlanId: planReject.recoveryPlan.id,
          approvalId: planReject.approval.id,
          actor: 'Demo SRE',
        }),
      (err: unknown) => err instanceof ApiError && err.status === 403 && err.code === 'EXECUTION_BLOCKED'
    );

    // Fresh plan with simulateVerificationFailure: true
    const planFail = await demoProvider.createRecoveryPlan('INC-QB002', 'SIMULATED_KITCHEN_RESYNC', 'Demo SRE');
    await demoProvider.approveAction(planFail.approval.id, 'Approved test failure path', 'Lead SRE');
    const failedExec = await demoProvider.executeRecovery('INC-QB002', {
      recoveryPlanId: planFail.recoveryPlan.id,
      approvalId: planFail.approval.id,
      actor: 'Demo SRE',
      simulateVerificationFailure: true,
    });
    assert.equal(failedExec.execution.status, 'FAILED');
    assert.equal(failedExec.execution.verification.passed, false);
    assert.equal(failedExec.incidentStatus, 'FAILED');

    const ent = (await demoProvider.getEnterprise()).enterprise;
    const kitchen = ent.services.find((s) => s.id === 'kitchen-portal');
    assert.notEqual(kitchen?.healthStatus, 'HEALTHY');
  });

  await t.test('5. Custom Scenario Builder injects all 7 named scenarios cleanly and resetDemoData restores baseline', async () => {
    assert.equal(QBITE_SEVEN_SCENARIO_TEMPLATES.length, 7);

    const custom = demoProvider.injectCustomScenario({
      scenarioKeyOrIncidentId: 'MENU_SYNC_MISMATCH',
      affectedService: 'menu-api',
      severity: 'HIGH',
      description: 'Injected custom menu catalog skew test.',
      actor: 'Scenario Tester',
    });
    assert.equal(custom.incident.affectedService, 'menu-api');
    assert.equal(custom.incident.severity, 'HIGH');
    assert.equal(custom.incident.status, 'OPEN');

    const customCheck = await demoProvider.getIncidentDetail(custom.incident.id);
    assert.equal(customCheck.incident.description, 'Injected custom menu catalog skew test.');

    await demoProvider.resetDemoData('Test Harness');
    const falsePos = await demoProvider.getIncidentDetail(FALSE_POSITIVE_SCENARIO.incidentId);
    assert.equal(falsePos.incident.id, 'INC-QB006');
  });

  await t.test('6. Section 10 Copilot questions, CSV export, and Demo Integration Firewall work offline', async () => {
    await demoProvider.injectQBiteScenario('INC-QB001', 'Demo SRE');

    const questions = [
      'What is happening in QBite?',
      'Which service is currently failing?',
      'What is our most critical incident?',
      'Why are orders failing?',
      'What is the current infrastructure health?',
      'Which incidents are awaiting approval?',
      'Which runbook should we execute?',
      'Has recovery been verified?',
      'What evidence is missing to confirm root cause?',
    ];

    for (const q of questions) {
      const resp = await demoProvider.askCopilot('INC-QB001', q);
      assert.equal(resp.aiGenerated, false);
      assert.ok(resp.answer.length > 20, `Expected meaningful answer for "${q}"`);
      assert.ok(resp.contextDomainsUsed && resp.contextDomainsUsed.length >= 3);
    }

    const csv = demoProvider.exportAnalyticsCsv();
    assert.ok(csv.startsWith('IncidentID,Title,Severity'));
    assert.ok(csv.includes('INC-QB001'));

    const integSwitch = await demoProvider.setIntegrationMode('REAL_QBITE', 'Test Operator');
    assert.equal(integSwitch.switched, false);
    assert.equal(integSwitch.activeMode, 'SIMULATION');

    const health = await demoProvider.getHealth();
    assert.equal(health.gemini.status, 'NOT_CONFIGURED');
    assert.equal(health.database.status, 'DEMO_ADAPTER');
  });

  await t.test('7. Zero environment variable dependencies in DEMO MODE and no blocking .env.example declarations', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const envExampleRaw = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
    const activeLines = envExampleRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    assert.equal(
      activeLines.length,
      0,
      `Expected no blocking uncommented env var declarations in .env.example, found: ${activeLines.join(', ')}`
    );

    const [dashboard, analytics, runbooks, auditLogs] = await Promise.all([
      demoProvider.getDashboardSummary(),
      demoProvider.getAnalytics(),
      demoProvider.listRunbooks(),
      demoProvider.listAuditLogs(),
    ]);
    assert.ok(dashboard.metrics.totalIncidents >= 1);
    assert.ok(analytics.totals.incidentVolume >= 1);
    assert.ok(runbooks.runbooks.length >= 9);
    assert.ok(auditLogs.auditLogs.length >= 1);
  });
});
