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
import { nexusApi } from '../src/services/api';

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
    assert.equal(health.gemini.status, 'SIMULATED_CONNECTED');
    assert.equal(health.aiDiagnostics?.connectionState, 'SIMULATED AI CONNECTED');
    assert.equal(health.aiDiagnostics?.apiKeyConfigured, false);
    assert.equal(health.aiDiagnostics?.operatingMode, 'DEMO');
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

  await t.test('8. nexusApi makes ZERO network/Firestore fetch calls across Mission Mode, Runbook Library, and full recovery workflow in DEMO MODE', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetDemoData('Zero Fetch Guard');

    const fetchCalls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(String(input));
      throw new Error(`Unexpected external fetch call in DEMO MODE: ${String(input)}`);
    }) as typeof fetch;

    try {
      const [runbooksRes, scenariosRes, recoveryCenterRes, healthRes] = await Promise.all([
        nexusApi.listRunbooks(),
        nexusApi.listScenarios(),
        nexusApi.getRecoveryCenter(),
        nexusApi.getHealth(),
      ]);
      assert.ok(runbooksRes.runbooks.length >= 9);
      assert.ok(scenariosRes.scenarios.length >= 13);
      assert.ok(recoveryCenterRes.plans.length >= 0);
      assert.equal(healthRes.database.status, 'DEMO_ADAPTER');

      const allMissionScenarioIds = [
        'INC-QB001',
        'INC-QB002',
        'INC-QB003',
        'INC-QB004',
        'INC-QB005',
        'INC-QB006',
        'INC-QB007',
        'INC-QB008',
        'INC-1001',
        'INC-1002',
        'INC-1003',
        'INC-1004',
        'INC-1005',
      ];

      // Retry / scenario selector check across every Mission Mode scenario ID without 404
      for (const id of allMissionScenarioIds) {
        const [detail, analysis, rec] = await Promise.all([
          nexusApi.getIncidentDetail(id),
          nexusApi.getAnalysis(id),
          nexusApi.recommendRunbook(id),
        ]);
        assert.equal(detail.incident.id, id);
        assert.equal(analysis.incident.id, id);
        assert.ok(rec.recommendation.selectedRunbookId && rec.recommendation.selectedRunbookId.length > 0);
      }

      // Full Presentation Mode workflow via nexusApi
      const injected = await nexusApi.injectQBiteScenario('INC-QB001', 'Presenter');
      assert.equal(injected.ok, true);
      assert.equal(injected.incident?.status, 'OPEN');

      await nexusApi.runTriage('INC-QB001', 'Presenter');
      await nexusApi.investigateIncident('INC-QB001', 'Presenter');
      const plan = await nexusApi.createRecoveryPlan('INC-QB001', 'SIMULATED_CONNECTION_RETRY', 'Presenter', 'RB-006');
      await nexusApi.approveAction(plan.approval.id, 'Approved offline demo', 'Presenter');
      const execRes = await nexusApi.executeRecovery('INC-QB001', {
        recoveryPlanId: plan.recoveryPlan.id,
        approvalId: plan.approval.id,
        actor: 'Presenter',
      });
      assert.equal(execRes.incidentStatus, 'RESOLVED');

      const audits = await nexusApi.listAuditLogs({ incidentId: 'INC-QB001' });
      assert.ok(audits.auditLogs.length >= 5);
      assert.equal(fetchCalls.length, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('9. Presentation Mode Trigger Student Order Demo simulates 5-stage student order journey cleanly offline', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetAllQBite('Presenter');

    const demoResult = await nexusApi.triggerLiveDemo('Presenter');
    assert.equal(demoResult.incident.id, 'INC-QB001');
    assert.equal(demoResult.incident.status, 'OPEN');
    assert.ok(demoResult.ticket.id.length > 0);
    assert.ok(demoResult.log.id.length > 0);
    assert.ok(demoResult.simulatedOrderFlow);
    const flow = demoResult.simulatedOrderFlow;
    assert.equal(flow.length, 5);

    assert.equal(flow[0].step, 'Student Login');
    assert.equal(flow[0].status, 'OK');
    assert.equal(flow[1].step, 'Browse Menu');
    assert.equal(flow[1].status, 'OK');
    assert.equal(flow[2].step, 'Cart Checkout');
    assert.equal(flow[2].status, 'OK');
    assert.equal(flow[3].step, 'Order Submission (POST /orders)');
    assert.equal(flow[3].status, 'FAILED');
    assert.equal(flow[3].httpCode, 503);
    assert.equal(flow[4].step, 'Orders Ledger Persistence');
    assert.equal(flow[4].status, 'FAILED');

    const enterprise = (await nexusApi.getEnterprise()).enterprise;
    const orderApi = enterprise.services.find((s) => s.id === 'order-api');
    const firebaseDb = enterprise.services.find((s) => s.id === 'firebase-database');
    assert.equal(orderApi?.healthStatus, 'DEGRADED');
    assert.equal(firebaseDb?.healthStatus, 'UNHEALTHY');

    const audits = (await nexusApi.listAuditLogs({ incidentId: 'INC-QB001' })).auditLogs;
    assert.ok(audits.some((a) => a.eventType === 'LIVE_DEMO_TRIGGERED'));
  });

  await t.test('10. Legacy benchmark scenarios INC-1001..INC-1005 & RB-005 false-positive guard work in Mission Mode', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetDemoData('Mission Presenter');

    const resetCheckout = await nexusApi.resetScenario('INC-1002', 'Mission Presenter');
    assert.ok(resetCheckout.incident);
    assert.equal(resetCheckout.incident.id, 'INC-1002');
    assert.equal(resetCheckout.incident.status, 'OPEN');

    const fpRec = await nexusApi.recommendRunbook('INC-1005');
    assert.equal(fpRec.recommendation.selectedRunbookId, 'RB-005');
    assert.equal(fpRec.recommendation.preconditionsSatisfied, true);
    assert.ok(fpRec.recommendation.alternatives.some((alt) => !alt.preconditionsSatisfied));

    const fpInv = await nexusApi.investigateIncident('INC-1005', 'Mission Presenter');
    assert.equal(fpInv.investigation.stages.length, 9);
    assert.ok(fpInv.report.primaryRootCause.toLowerCase().includes('transient') || fpInv.report.primaryRootCause.length > 10);
  });

  await t.test('11. Unified DEMO triggerSimulatedFault, Audit 7-filter parity, date-bounded Analytics & CSV export', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetDemoData('Regression Tester');

    // EnterpriseSnapshot carries timeSeries without direct demoProvider import
    const entRes = await nexusApi.getEnterprise();
    assert.ok(Array.isArray(entRes.enterprise.timeSeries) && entRes.enterprise.timeSeries.length >= 1);

    // Unified fault injection returns real ticket + analyzed diagnostic logs
    const fault = await nexusApi.triggerSimulatedFault({
      faultType: 'API_FAILURE',
      targetService: 'menu-api',
      actor: 'Regression Tester',
      scenarioKey: 'MENU_SYNC_MISMATCH',
      severity: 'CRITICAL',
      description: 'Custom menu cache mismatch regression check.',
    });
    assert.equal(fault.ok, true);
    assert.equal(fault.incident.affectedService, 'menu-api');
    assert.equal(fault.incident.severity, 'CRITICAL');
    assert.ok(fault.logs.length >= 1);
    assert.ok(fault.ticket.id.startsWith('TCK-'));

    // Request more evidence to verify MORE_EVIDENCE breakdown + audit result filter
    await nexusApi.investigateIncident(fault.incident.id, 'Regression Tester');
    const planRes = await nexusApi.createRecoveryPlan(fault.incident.id, 'SIMULATED_MENU_SYNC_REFRESH', 'Regression Tester', 'RB-008');
    await nexusApi.requestMoreEvidence(planRes.approval.id, 'Attach menu cache revision diff', 'Lead Reviewer');

    const blockedAudits = await nexusApi.listAuditLogs({
      incidentId: fault.incident.id,
      severity: 'CRITICAL',
      service: 'menu-api',
    });
    assert.ok(blockedAudits.auditLogs.length >= 3);

    const noServiceAudits = await nexusApi.listAuditLogs({
      incidentId: fault.incident.id,
      service: 'non-existent-service',
    });
    assert.equal(noServiceAudits.auditLogs.length, 0);

    const approvedAudits = await nexusApi.listAuditLogs({ result: 'APPROVED' });
    assert.ok(approvedAudits.auditLogs.every((a) => a.eventType === 'APPROVAL_GRANTED' || String(a.metadata?.result || '').toUpperCase() === 'APPROVED'));

    const futureFrom = '2099-01-01';
    const emptyAuditWindow = await nexusApi.listAuditLogs({ from: futureFrom });
    assert.equal(emptyAuditWindow.auditLogs.length, 0);

    const analyticsFull = await nexusApi.getAnalytics();
    assert.ok(analyticsFull.totals.incidentVolume >= 1);
    assert.ok((analyticsFull.approvalBreakdown || []).some((b) => b.name === 'MORE_EVIDENCE' && b.count >= 1));
    assert.ok((analyticsFull.investigationBreakdown || []).some((b) => b.name === 'DEMO ANALYZER' && b.count >= 1));

    const analyticsFuture = await nexusApi.getAnalytics(futureFrom, '2099-12-31');
    assert.equal(analyticsFuture.totals.incidentVolume, 0);

    const csvFuture = await nexusApi.exportAnalyticsCsvContent(futureFrom, '2099-12-31');
    assert.equal(csvFuture.csv.trim().split('\n').length, 1);
  });

  await t.test('12. Centralized Demo Log Engine covers all 9 QBite services, enforces 500-entry cap, and emits distinct chronological traces', async () => {
    const { QBITE_LOG_SERVICES, DEMO_LOG_RETENTION_LIMIT } = await import('../src/demo/demoLogEngine');
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetDemoData('Log Engine Tester');

    // Run 9 simulation ticks so all 9 services are covered organically
    for (let i = 0; i < 9; i++) {
      demoProvider.tickSimulation();
    }

    const streamRes = await nexusApi.listEventLogs({ limit: 500 });
    assert.ok(streamRes.logs.length >= 15);
    const seenServices = new Set(streamRes.logs.map((l) => l.service));
    for (const svc of QBITE_LOG_SERVICES) {
      assert.ok(seenServices.has(svc), `Expected service ${svc} in initial/tick synthetic event stream`);
    }

    // Distinct IDs across all stored stream events
    const ids = new Set(streamRes.logs.map((l) => l.id));
    assert.equal(ids.size, streamRes.logs.length, 'Every synthetic log entry must have a unique ID');

    // Chronological ORDER_WRITE_FAILURE injection sequence
    await nexusApi.injectQBiteScenario('INC-QB001', 'Log Tester');
    const qb001Logs = (await nexusApi.listEventLogs({ incidentId: 'INC-QB001', limit: 100 })).logs;
    assert.ok(qb001Logs.length >= 7);
    const severities = new Set(qb001Logs.map((l) => l.severity));
    assert.ok(severities.has('INFO'));
    assert.ok(severities.has('WARNING'));
    assert.ok(severities.has('ERROR'));
    assert.ok(severities.has('CRITICAL'));
    assert.ok(qb001Logs.some((l) => l.traceId && l.traceId.startsWith('TRC-')));

    // Enforce 500-entry retention cap
    for (let i = 0; i < 520; i++) {
      demoProvider.tickSimulation();
    }
    const cappedRes = await nexusApi.listEventLogs({ limit: 600 });
    assert.ok(cappedRes.totalStored <= DEMO_LOG_RETENTION_LIMIT);
    assert.equal(cappedRes.totalStored, DEMO_LOG_RETENTION_LIMIT);
  });

  await t.test('13. Lifecycle stream logs, investigation chronological linkage, clear-logs honesty, and JSON/CSV exports', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.resetAllQBite('Lifecycle Tester');
    await nexusApi.injectQBiteScenario('INC-QB001', 'Lifecycle Tester');

    await nexusApi.runTriage('INC-QB001', 'Lifecycle Tester');
    const inv = await nexusApi.investigateIncident('INC-QB001', 'Lifecycle Tester');
    assert.ok((inv.report.chronologicalLogSequence?.length ?? 0) >= 5);
    assert.ok(inv.report.firstAbnormalEvent);
    assert.ok(['WARNING', 'ERROR', 'CRITICAL'].includes(inv.report.firstAbnormalEvent!.severity));

    // Reject path logs approval block and MUST NOT emit restored INFO logs
    const rejectedPlan = await nexusApi.createRecoveryPlan('INC-QB001', 'SIMULATED_CONNECTION_RETRY', 'Lifecycle Tester', 'RB-006');
    await nexusApi.rejectAction(rejectedPlan.approval.id, 'Testing rejection trace', 'Lead Reviewer');
    const afterRejectLogs = (await nexusApi.listEventLogs({ incidentId: 'INC-QB001', limit: 100 })).logs;
    assert.ok(afterRejectLogs.some((l) => l.category === 'APPROVAL_GATE' && l.severity === 'WARNING'));
    assert.ok(!afterRejectLogs.some((l) => l.category === 'VERIFICATION' && l.message.toLowerCase().includes('passed')));

    // Approve + execute VERIFIED path emits recovery + verification restored INFO logs and before/after logs
    const verifiedPlan = await nexusApi.createRecoveryPlan('INC-QB001', 'SIMULATED_CONNECTION_RETRY', 'Lifecycle Tester', 'RB-006');
    await nexusApi.approveAction(verifiedPlan.approval.id, 'Approved pool drain', 'Lead Reviewer');
    const execRes = await nexusApi.executeRecovery('INC-QB001', {
      recoveryPlanId: verifiedPlan.recoveryPlan.id,
      approvalId: verifiedPlan.approval.id,
      actor: 'Lifecycle Tester',
    });
    assert.equal(execRes.execution.verification.passed, true);
    assert.ok((execRes.execution.verification.beforeLogs?.length ?? 0) >= 1);
    assert.ok((execRes.execution.verification.afterLogs?.length ?? 0) >= 1);

    const postRecoveryLogs = (await nexusApi.listEventLogs({ incidentId: 'INC-QB001', limit: 100 })).logs;
    assert.ok(postRecoveryLogs.some((l) => l.category === 'RECOVERY_EXECUTION' && l.severity === 'INFO'));
    assert.ok(postRecoveryLogs.some((l) => l.category === 'VERIFICATION' && l.severity === 'INFO'));

    // JSON & CSV export helpers
    const jsonExport = await nexusApi.exportDemoEventLogs('json', { incidentId: 'INC-QB001' });
    const parsedJson = JSON.parse(jsonExport.content) as Array<{ incidentId?: string }>;
    assert.ok(Array.isArray(parsedJson) && parsedJson.length >= 5);
    assert.ok(parsedJson.every((row) => row.incidentId === 'INC-QB001'));

    const csvExport = await nexusApi.exportDemoEventLogs('csv', { incidentId: 'INC-QB001' });
    assert.ok(csvExport.content.startsWith('id,timestamp,severity,service,category,incidentId,traceId,source,message'));

    // Clearing logs + empty diagnostic logs drops investigation evidence sufficiency honestly
    await nexusApi.clearDemoEventLogs('Lifecycle Tester');
    const afterClear = await nexusApi.listEventLogs({ limit: 500 });
    assert.equal(afterClear.totalStored, 0);

    const custom = await nexusApi.createIncident({
      title: 'Empty Logs Investigation Honesty Check',
      description: 'Incident created with zero attached or stream logs.',
      category: 'APPLICATION',
      severity: 'MEDIUM',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: 'menu-api',
      environment: 'qbite-demo-sandbox',
      source: 'Test Harness',
      reporter: 'Lifecycle Tester',
    });
    await nexusApi.clearDemoEventLogs('Lifecycle Tester');
    const emptyInv = await nexusApi.investigateIncident(custom.incident.id, 'Lifecycle Tester');
    assert.equal(emptyInv.report.evidenceSufficiency, 'INSUFFICIENT');
    assert.equal(emptyInv.report.chronologicalLogSequence?.length ?? 0, 0);
  });

  await t.test('14. Strict LIVE MODE Isolation blocks synthetic demo log clearing and synthetic generation', async () => {
    setGlobalOperatingMode('DEMO');
    await nexusApi.injectQBiteScenario('INC-QB001', 'Isolation Prep');

    // Switch to LIVE MODE and stub fetch to return an empty Firestore diagnostic logs array
    setGlobalOperatingMode('LIVE');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ logs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const liveLogs = await nexusApi.listEventLogs({ limit: 50 });
      assert.equal(liveLogs.liveModeIsolated, true);
      assert.equal(liveLogs.logs.length, 0);

      await assert.rejects(
        () => nexusApi.clearDemoEventLogs('Live Operator'),
        (err: unknown) => err instanceof ApiError && err.status === 403 && err.code === 'LIVE_MODE_PROTECTED'
      );
    } finally {
      globalThis.fetch = originalFetch;
      setGlobalOperatingMode('DEMO');
    }
  });
});
