import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  FileText,
  FlaskConical,
  Play,
  RotateCcw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastMessage } from '../components/Toast';
import { useOperatingMode } from '../context/OperatingModeContext';
import { demoProvider } from '../demo/demoProvider';
import { nexusApi } from '../services/api';
import type {
  DemoScenario,
  DemoScenarioKey,
  Incident,
  IncidentSeverity,
  SimulatedFaultResult,
  SimulatedFaultType,
} from '../types/nexus';
import type { NavTab } from '../types/nav';
import { severityTextClass, statusLabel, statusTextClass } from '../utils/format';

const CUSTOM_SCENARIO_TYPES: { value: DemoScenarioKey; faultType: SimulatedFaultType; label: string; defaultService: string }[] = [
  { value: 'ORDER_WRITE_FAILURE', faultType: 'DB_CONNECTIVITY', label: 'Order Write Failure (DB Timeout)', defaultService: 'firebase-database' },
  { value: 'ORDER_STATUS_STALL', faultType: 'API_FAILURE', label: 'Order Status Update Delay', defaultService: 'background-worker' },
  { value: 'KITCHEN_QUEUE_LAG', faultType: 'API_FAILURE', label: 'Kitchen Queue Synchronization Lag', defaultService: 'kitchen-portal' },
  { value: 'MENU_SYNC_MISMATCH', faultType: 'API_FAILURE', label: 'Menu Synchronization Mismatch', defaultService: 'admin-portal' },
  { value: 'NOTIFICATION_DELIVERY_FAILURE', faultType: 'SERVICE_OUTAGE', label: 'Notification Delivery Failure', defaultService: 'notification-service' },
  { value: 'CLIENT_RUNTIME_ERROR', faultType: 'SERVICE_OUTAGE', label: 'Client Portal Runtime Exception', defaultService: 'student-portal' },
  { value: 'SERVICE_LATENCY_SPIKE', faultType: 'LATENCY_SPIKE', label: 'High API Latency Spike', defaultService: 'menu-api' },
];

const QBITE_SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
];

interface ScenarioLabPageProps {
  operatorName: string;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onLaunchMissionMode: (incidentId: string) => void;
  onRefreshShell: () => Promise<void>;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

export function ScenarioLabPage({
  operatorName,
  onNavigate,
  onLaunchMissionMode,
  onRefreshShell,
  onToast,
}: ScenarioLabPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [scenarios, setScenarios] = useState<(DemoScenario & { incident: Incident | null })[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeGroup, setActiveGroup] = useState<'QBITE' | 'NEXUS_LEGACY'>('QBITE');
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetAllConfirmOpen, setResetAllConfirmOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scenarioKey, setScenarioKey] = useState<DemoScenarioKey>('ORDER_WRITE_FAILURE');
  const [customSeverity, setCustomSeverity] = useState<IncidentSeverity>('CRITICAL');
  const [targetService, setTargetService] = useState<string>('order-api');
  const [customDescription, setCustomDescription] = useState('');
  const [faultResult, setFaultResult] = useState<SimulatedFaultResult | null>(null);

  const loadScenarios = useCallback(async () => {
    setLoading(true);
    try {
      if (isDemoMode) {
        const res = await demoProvider.listScenarios();
        setScenarios(res.scenarios);
      } else {
        const res = await nexusApi.listScenarios();
        if (res.scenarios && res.scenarios.length > 0) {
          setScenarios(res.scenarios);
        } else {
          const fallback = await demoProvider.listScenarios();
          setScenarios(fallback.scenarios);
        }
      }
    } catch (err) {
      // In DEMO mode or network failure, guarantee local scenario registry availability
      try {
        const fallback = await demoProvider.listScenarios();
        setScenarios(fallback.scenarios);
      } catch {
        // preserve existing
      }
      if (!isDemoMode) {
        onToast('error', 'Failed to load Incident Injection Lab from Live backend', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, onToast]);

  useEffect(() => {
    void loadScenarios();
  }, [loadScenarios]);

  const handleInjectQBite = async (incidentId: string) => {
    setBusyId(incidentId);
    try {
      const res = isDemoMode
        ? await demoProvider.injectQBiteScenario(incidentId, operatorName)
        : await nexusApi.injectQBiteScenario(incidentId, operatorName);
      onToast('warning', `${incidentId} Injected`, res.message);
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      if (isDemoMode) {
        const fallback = await demoProvider.injectQBiteScenario(incidentId, operatorName);
        onToast('warning', `${incidentId} Injected (Local Simulation)`, fallback.message);
        await Promise.all([loadScenarios(), onRefreshShell()]);
      } else {
        onToast('error', 'Fault injection failed', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleResetQBiteSingle = async (incidentId: string) => {
    setBusyId(incidentId);
    try {
      const res = isDemoMode
        ? await demoProvider.resetQBiteScenario(incidentId, operatorName)
        : await nexusApi.resetQBiteScenario(incidentId, operatorName);
      onToast('success', `${incidentId} Restored Healthy`, res.message);
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      if (isDemoMode) {
        const fallback = await demoProvider.resetQBiteScenario(incidentId, operatorName);
        onToast('success', `${incidentId} Restored Healthy`, fallback.message);
        await Promise.all([loadScenarios(), onRefreshShell()]);
      } else {
        onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleResetAllQBite = async () => {
    setBusyId('RESET_ALL');
    try {
      const res = isDemoMode
        ? await demoProvider.resetAllQBite(operatorName)
        : await nexusApi.resetAllQBite(operatorName);
      onToast('success', 'All QBite Scenarios Restored', res.message);
      setResetAllConfirmOpen(false);
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      if (isDemoMode) {
        const fallback = await demoProvider.resetAllQBite(operatorName);
        onToast('success', 'All QBite Scenarios Restored', fallback.message);
        setResetAllConfirmOpen(false);
        await Promise.all([loadScenarios(), onRefreshShell()]);
      } else {
        onToast('error', 'Failed to reset all QBite scenarios', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmLegacyReset = async () => {
    if (!resetTarget) return;
    setBusyId(resetTarget);
    try {
      const res = isDemoMode
        ? await demoProvider.resetScenario(resetTarget, operatorName)
        : await nexusApi.resetScenario(resetTarget, operatorName);
      onToast('success', `${resetTarget} reset independently`, res.message);
      setResetTarget(null);
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      if (isDemoMode) {
        const fallback = await demoProvider.resetScenario(resetTarget, operatorName);
        onToast('success', `${resetTarget} reset independently`, fallback.message);
        setResetTarget(null);
        await Promise.all([loadScenarios(), onRefreshShell()]);
      } else {
        onToast('error', 'Scenario reset failed', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleTriggerFault = async () => {
    setBusyId('FAULT_SIM');
    try {
      const selectedMeta = CUSTOM_SCENARIO_TYPES.find((c) => c.value === scenarioKey) || CUSTOM_SCENARIO_TYPES[0];
      const payload = {
        faultType: selectedMeta.faultType,
        targetService,
        actor: operatorName,
        scenarioKey,
        severity: customSeverity,
        description: customDescription.trim() || undefined,
      };
      const res = isDemoMode
        ? await demoProvider.triggerSimulatedFault(payload)
        : await nexusApi.triggerSimulatedFault(payload);
      setFaultResult(res);
      onToast(
        'warning',
        `${selectedMeta.label} Injected on ${targetService}`,
        `${res.incident.id} & ticket ${res.ticket.id} created (${res.logs.length} log bundle).`
      );
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      if (isDemoMode) {
        const selectedMeta = CUSTOM_SCENARIO_TYPES.find((c) => c.value === scenarioKey) || CUSTOM_SCENARIO_TYPES[0];
        const fallback = await demoProvider.triggerSimulatedFault({
          faultType: selectedMeta.faultType,
          targetService,
          actor: operatorName,
          scenarioKey,
          severity: customSeverity,
          description: customDescription.trim() || undefined,
        });
        setFaultResult(fallback);
        onToast(
          'warning',
          `${selectedMeta.label} Injected on ${targetService}`,
          `${fallback.incident.id} & ticket ${fallback.ticket.id} created (${fallback.logs.length} log bundle).`
        );
        await Promise.all([loadScenarios(), onRefreshShell()]);
      } else {
        onToast('error', 'Simulated fault injection failed', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setBusyId(null);
    }
  };

  const qbiteScenarios = scenarios.filter((s) => s.enterpriseGroup === 'QBITE' || s.incidentId.startsWith('INC-QB'));
  const legacyScenarios = scenarios.filter(
    (s) => s.enterpriseGroup === 'NEXUS_LEGACY' || (!s.incidentId.startsWith('INC-QB') && s.enterpriseGroup !== 'QBITE')
  );
  const visibleScenarios = activeGroup === 'QBITE' ? qbiteScenarios : legacyScenarios;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <FlaskConical className="w-3.5 h-3.5" />
            <span>QBITE INCIDENT INJECTION LAB · SYNTHETIC FAULT SIMULATOR</span>
          </div>
          <h2 className="text-lg font-semibold text-white">Deliberate Failure Injection &amp; Scenario Benchmarks</h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            Inject realistic QBite smart cafeteria outages into virtual infrastructure services, inspect degraded logs &amp;
            workflows, run AI Investigation, or reset individual scenarios cleanly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-800 bg-[#070B14]">
            <button
              type="button"
              onClick={() => setActiveGroup('QBITE')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                activeGroup === 'QBITE' ? 'bg-blue-600/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              QBite Scenarios ({qbiteScenarios.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveGroup('NEXUS_LEGACY')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                activeGroup === 'NEXUS_LEGACY' ? 'bg-blue-600/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Legacy Benchmarks ({legacyScenarios.length})
            </button>
          </div>

          {activeGroup === 'QBITE' && (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => setResetAllConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 font-medium disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All QBite Healthy</span>
            </button>
          )}
        </div>
      </div>

      {/* Multi-Fault Custom Scenario Builder */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="space-y-3">
          <div>
            <div className="text-xs font-mono text-amber-300">
              CUSTOM INCIDENT INJECTION BUILDER · SIMULATION MODE ONLY
            </div>
            <h3 className="text-sm font-semibold text-white mt-0.5">
              Inject Any of 7 QBite Failure Scenarios + Custom Severity, Affected Service &amp; Description
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
            <select
              aria-label="Scenario type"
              value={scenarioKey}
              onChange={(e) => {
                const val = e.target.value as DemoScenarioKey;
                setScenarioKey(val);
                const meta = CUSTOM_SCENARIO_TYPES.find((c) => c.value === val);
                if (meta) setTargetService(meta.defaultService);
              }}
              className="md:col-span-4 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {CUSTOM_SCENARIO_TYPES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Custom severity"
              value={customSeverity}
              onChange={(e) => setCustomSeverity(e.target.value as IncidentSeverity)}
              className="md:col-span-2 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => (
                <option key={sev} value={sev}>
                  {sev}
                </option>
              ))}
            </select>
            <select
              aria-label="Target QBite service"
              value={targetService}
              onChange={(e) => setTargetService(e.target.value)}
              className="md:col-span-3 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 font-mono text-slate-100"
            >
              {QBITE_SERVICES.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void handleTriggerFault()}
              className="md:col-span-3 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50 whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{busyId === 'FAULT_SIM' ? 'Injecting...' : 'Inject Simulated Fault'}</span>
            </button>
          </div>
          <input
            type="text"
            value={customDescription}
            onChange={(e) => setCustomDescription(e.target.value)}
            placeholder="Optional custom fault description (e.g. Lunch rush checkout surge blocking order commits on counter #2)..."
            className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-100 placeholder-slate-500"
          />
        </div>

        {faultResult && (
          <div className="rounded-lg border border-cyan-500/40 bg-[#070B14] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-mono">
                <span className="text-cyan-400 font-semibold">{faultResult.incident.id}</span>
                <span className="text-slate-500">·</span>
                <span className="text-amber-300">{faultResult.ticket.id}</span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-300">
                  {faultResult.targetService} ↔ {faultResult.correlatedService}
                </span>
              </div>
              <p className="text-slate-200">{faultResult.message}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('triage', faultResult.incident.id)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1220] hover:bg-slate-800 text-slate-200"
              >
                AI Triage
              </button>
              <button
                type="button"
                onClick={() => onNavigate('investigation', faultResult.incident.id)}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Investigate
              </button>
              <button
                type="button"
                onClick={() => onNavigate('root-cause', faultResult.incident.id)}
                className="px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-200"
              >
                Root-Cause Map
              </button>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-72 rounded-xl border border-slate-800 bg-[#0B1220] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {visibleScenarios.map((sc) => {
            const currentStatus = sc.incident?.status || 'OPEN';
            const isQBite = activeGroup === 'QBITE';
            const isInjected = sc.injectionStatus === 'INJECTED' || (currentStatus !== 'RESOLVED' && currentStatus !== 'CLOSED');
            return (
              <div key={sc.incidentId} className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-cyan-400">{sc.code}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-white font-semibold">{sc.incidentId}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${severityTextClass(sc.severity)}`}>{sc.severity}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-300">{sc.service}</span>
                      </div>
                      <h3 className="text-base font-semibold text-white mt-1">{sc.name}</h3>
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`text-xs font-medium block ${statusTextClass(currentStatus)}`}>
                        {statusLabel(currentStatus)}
                      </span>
                      {isQBite && (
                        <span
                          className={`text-[10px] font-mono ${
                            isInjected ? 'text-rose-400' : 'text-emerald-400'
                          }`}
                        >
                          {sc.injectionStatus || (isInjected ? 'INJECTED' : 'HEALTHY')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs space-y-1.5">
                    <p className="text-slate-200">
                      <span className="text-slate-400">Business impact:</span> {sc.businessImpact}
                    </p>
                    {sc.affectedWorkflows?.length > 0 && (
                      <p className="text-amber-300/90 text-[11px]">
                        Affected Workflows: {sc.affectedWorkflows.join(' · ')}
                      </p>
                    )}
                    <p className="text-slate-400">{sc.technicalDescription}</p>
                  </div>

                  {/* Synthetic Telemetry Strip */}
                  <div className="grid grid-cols-5 gap-2 rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 block">Health</span>
                      <span className="font-mono text-slate-200">{sc.syntheticTelemetry.healthStatus || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">HTTP</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.httpCode ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Latency</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.responseTimeMs !== undefined
                          ? `${sc.syntheticTelemetry.responseTimeMs}ms`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Error %</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.errorRatePercent !== undefined
                          ? `${sc.syntheticTelemetry.errorRatePercent}%`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">CPU</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.cpuPercent !== undefined ? `${sc.syntheticTelemetry.cpuPercent}%` : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Log Preview */}
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1.5">
                      <FileText className="w-3 h-3 text-cyan-400" />
                      <span>Synthetic Diagnostic Logs ({sc.syntheticLogs.length} lines)</span>
                    </div>
                    <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {sc.syntheticLogs.join('\n')}
                    </pre>
                  </div>

                  {/* Goals & Verification */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
                      <p className="font-medium text-slate-300 flex items-center gap-1.5">
                        <Brain className="w-3.5 h-3.5 text-violet-400" />
                        <span>Expected Investigation Goals</span>
                      </p>
                      <ul className="space-y-1 text-[11px] text-slate-400 list-disc pl-4">
                        {sc.expectedInvestigationGoals.map((goal) => (
                          <li key={goal}>{goal}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
                      <p className="font-medium text-slate-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Permitted Recovery &amp; Verify</span>
                      </p>
                      <p className="text-[11px] font-mono text-cyan-300">{sc.permittedRecoveryActions.join(', ')}</p>
                      <p className="text-[11px] text-slate-400 flex items-start gap-1 pt-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{sc.verificationCriteria}</span>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    {isQBite && (
                      <button
                        type="button"
                        disabled={busyId === sc.incidentId}
                        onClick={() => void handleInjectQBite(sc.incidentId)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white transition-colors disabled:opacity-50"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        <span>{busyId === sc.incidentId ? 'Working...' : 'Inject Incident'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigate('investigation', sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                    >
                      <Brain className="w-3.5 h-3.5" />
                      <span>Investigate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onLaunchMissionMode(sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-xs font-medium text-violet-200 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Mission Mode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('root-cause', sc.incidentId)}
                      className="px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-300 transition-colors"
                    >
                      Root-Cause
                    </button>
                  </div>

                  {isQBite ? (
                    <button
                      type="button"
                      disabled={busyId === sc.incidentId}
                      onClick={() => void handleResetQBiteSingle(sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 hover:bg-emerald-500/10 text-xs text-emerald-300 transition-colors disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Healthy</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setResetTarget(sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:border-amber-500/50 text-xs text-slate-300 hover:text-amber-300 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset {sc.incidentId}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {visibleScenarios.length === 0 && !loading && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-center text-xs text-slate-400">
          <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto mb-2" />
          No scenarios available in this category.
        </div>
      )}

      <ConfirmModal
        open={Boolean(resetTarget)}
        title={`Reset ${resetTarget || ''} to Synthetic Baseline?`}
        description="This independently restores only the selected demo scenario's incident state, baseline logs, and seeded artifacts without affecting custom incidents or other scenarios."
        confirmLabel="Reset Scenario"
        busy={Boolean(busyId)}
        onCancel={() => setResetTarget(null)}
        onConfirm={handleConfirmLegacyReset}
      />

      <ConfirmModal
        open={resetAllConfirmOpen}
        title="Reset All QBite Services & Scenarios to Healthy Baseline?"
        description="Restores all 9 QBite virtual services to HEALTHY, resets workflows to OPERATIONAL, and clears active injected outages for INC-QB001..INC-QB008 cleanly so you can re-inject anytime."
        confirmLabel="Reset All QBite Healthy"
        busy={busyId === 'RESET_ALL'}
        onCancel={() => setResetAllConfirmOpen(false)}
        onConfirm={handleResetAllQBite}
      />
    </div>
  );
}
