import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Layers,
  Lock,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ToastMessage } from '../components/Toast';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { IntegrationStatusReport, QBiteIntegrationMode, QBiteOperationalEventRecord } from '../types/nexus';

interface QBiteIntegrationPageProps {
  operatorName: string;
  onRefreshShell: () => Promise<void>;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

export function QBiteIntegrationPage({ operatorName, onRefreshShell, onToast }: QBiteIntegrationPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [report, setReport] = useState<IntegrationStatusReport | null>(null);
  const [ingestedEvents, setIngestedEvents] = useState<QBiteOperationalEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [lastChecks, setLastChecks] = useState<{ checkName: string; ok: boolean; detail: string; simulated: boolean }[]>([]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.getIntegrationStatus();
      setReport(res.integration);
      if (!isDemoMode) {
        try {
          const evRes = await nexusApi.listQBiteEvents(20);
          setIngestedEvents(evRes.events || []);
        } catch {
          setIngestedEvents([]);
        }
      } else {
        setIngestedEvents([]);
      }
    } catch (err) {
      onToast('error', 'Failed to load QBite integration status', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, onToast]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleModeSwitch = async (mode: QBiteIntegrationMode) => {
    setSwitchingMode(true);
    try {
      const res = await nexusApi.setIntegrationMode(mode, operatorName);
      setReport(res.integration);
      onToast(
        res.switched ? 'success' : 'warning',
        res.switched ? `Active mode: ${res.activeMode}` : 'Live QBite Mode Blocked (Not Connected)',
        res.message
      );
      await onRefreshShell();
    } catch (err) {
      onToast('error', 'Failed to switch integration mode', err instanceof Error ? err.message : undefined);
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleRunTest = async () => {
    setTesting(true);
    try {
      const res = await nexusApi.testIntegration(operatorName);
      setReport(res.integration);
      const simCheck = Array.isArray(res.checks) ? res.checks.slice(0, 1) : [];
      const combined =
        Array.isArray(res.liveProbes) && res.liveProbes.length > 0
          ? [...simCheck, ...res.liveProbes]
          : res.checks || [];
      setLastChecks(
        combined as { checkName: string; ok: boolean; detail: string; simulated: boolean }[]
      );
      onToast('info', 'Integration Self-Test Completed', res.integration.lastTestResult?.summary);
    } catch (err) {
      onToast('error', 'Self-test failed', err instanceof Error ? err.message : undefined);
    } finally {
      setTesting(false);
    }
  };

  if (loading || !report) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-xs text-slate-400">
        Loading QBite Integration Readiness &amp; Connector Architecture...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Explicit Notice Banner */}
      <div
        className={`rounded-xl border p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
          report.realQBiteStatus === 'CONNECTED_READ_ONLY'
            ? 'border-emerald-500/40 bg-emerald-500/10'
            : report.realQBiteStatus === 'ERROR'
              ? 'border-rose-500/40 bg-rose-500/10'
              : 'border-amber-500/40 bg-amber-500/10'
        }`}
      >
        <div className="flex items-start gap-3">
          <PlugZap
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              report.realQBiteStatus === 'CONNECTED_READ_ONLY'
                ? 'text-emerald-400'
                : report.realQBiteStatus === 'ERROR'
                  ? 'text-rose-400'
                  : 'text-amber-400'
            }`}
          />
          <div className="space-y-1">
            <div
              className={`flex flex-wrap items-center gap-2 text-xs font-mono ${
                report.realQBiteStatus === 'CONNECTED_READ_ONLY'
                  ? 'text-emerald-300'
                  : report.realQBiteStatus === 'ERROR'
                    ? 'text-rose-300'
                    : 'text-amber-300'
              }`}
            >
              <span>QBITE INTEGRATION READINESS · LAYERED ADAPTER ARCHITECTURE</span>
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-white">{report.statusMessage}</h2>
            <p className="text-xs text-slate-200/80">
              {isDemoMode
                ? 'DEMO MODE active: external Firestore, Gemini AI, and live QBite connections are strictly isolated. Simulation runs locally.'
                : report.realQBiteStatus === 'CONNECTED_READ_ONLY'
                  ? 'Read-only Firestore telemetry access verified on named database. Live writes and automated recovery remain disabled.'
                  : 'Read-only Firestore connector awaits valid server-side service-account credentials. Live writes and order modifications remain disabled.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={testing}
          onClick={() => void handleRunTest()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
          <span>{testing ? 'Probing Adapters...' : 'Run Adapter Self-Test'}</span>
        </button>
      </div>

      {/* Mode Switcher: Simulation Mode vs Real QBite Mode */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Environment Adapter Mode</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Switch between synthetic simulation data and verified read-only live QBite Firestore connection (blocked until verified).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => void handleModeSwitch('SIMULATION')}
              className={`px-4 py-2 rounded-lg border text-xs font-mono transition-colors ${
                report.activeMode === 'SIMULATION'
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
                  : 'border-slate-700 bg-[#070B14] text-slate-300'
              }`}
            >
              SIMULATION MODE · {report.simulationStatus}
            </button>
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => void handleModeSwitch('REAL_QBITE')}
              className={`px-4 py-2 rounded-lg border text-xs font-mono transition-colors ${
                report.activeMode === 'REAL_QBITE'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200 font-semibold'
                  : 'border-slate-700 bg-[#070B14] hover:border-amber-500/40 text-slate-400'
              }`}
            >
              REAL QBITE MODE · {report.realQBiteStatus}
            </button>
          </div>
        </div>

        {/* Connector Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-800">
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">QBite Transport Mode</span>
            <p className="font-mono font-semibold text-cyan-400">{report.connectors.apiConnector.status}</p>
            <p className="text-slate-400 text-[11px]">{report.connectors.apiConnector.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Firebase Connector</span>
            <p
              className={`font-mono font-semibold ${
                report.connectors.firebaseConnector.status === 'CONNECTED_READ_ONLY'
                  ? 'text-emerald-400'
                  : report.connectors.firebaseConnector.status === 'ERROR'
                    ? 'text-rose-400'
                    : 'text-amber-400'
              }`}
            >
              {report.connectors.firebaseConnector.status}
            </p>
            <p className="text-slate-400 text-[11px]">{report.connectors.firebaseConnector.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Permissions &amp; Scopes</span>
            <p
              className={`font-mono font-semibold ${
                report.connectors.permissions.status === 'READ_ONLY_IAM_CONFIGURED'
                  ? 'text-emerald-400'
                  : 'text-amber-400'
              }`}
            >
              {report.connectors.permissions.status}
            </p>
            <p className="text-slate-400 text-[11px]">
              {report.connectors.permissions.requiredScopes.length} least-privilege read-only rules defined
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Real Sync Status</span>
            <p className="font-mono font-semibold text-slate-300">
              {report.connectors.lastSync || 'NO LIVE SYNC YET'}
            </p>
            <p className="text-slate-400 text-[11px]">Read-only telemetry strictly isolated from writes and student PII</p>
          </div>
        </div>

        {report.eventIngestion && (
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-cyan-400">
                QBITE OPERATIONAL TELEMETRY INGEST ({report.eventIngestion.endpoint})
              </span>
              <span className="font-mono text-slate-300">
                {report.eventIngestion.totalIngestedEvents} event(s) stored · HMAC{' '}
                {report.eventIngestion.hmacConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED'}
              </span>
            </div>
            {ingestedEvents.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                {isDemoMode
                  ? 'Switch to LIVE MODE and sign in as the authorized NEXUS operator to inspect persisted QBite telemetry events.'
                  : 'No live QBite operational telemetry events recorded yet. Authenticated admin/HMAC events appear here with student PII stripped.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-800/80 max-h-60 overflow-y-auto">
                {ingestedEvents.map((ev) => (
                  <div key={ev.ingestId} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-cyan-300 mr-2">{ev.eventType}</span>
                      <span className="font-mono text-slate-400 mr-2">[{ev.service}]</span>
                      <span className="text-slate-200">{ev.summary}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0">
                      {ev.severity} · {ev.authMethod}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {lastChecks.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2 text-xs">
            <p className="font-mono text-cyan-400">LATEST ADAPTER SELF-TEST PROBES</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {lastChecks.map((chk, idx) => (
                <div key={idx} className="flex items-start gap-2 rounded border border-slate-800/80 p-2.5">
                  {chk.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-medium text-white block">{chk.checkName}</span>
                    <span className="text-[11px] text-slate-400">{chk.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Layered Architecture + Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-white">Layered Integration Architecture</h3>
          </div>
          <div className="space-y-2.5 text-xs">
            {report.architectureLayers.map((layer) => (
              <div key={layer.layer} className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[11px] text-cyan-400">{layer.layer}</span>
                  <p className="font-semibold text-white">{layer.component}</p>
                  <p className="text-slate-400 mt-0.5">{layer.detail}</p>
                </div>
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    layer.state === 'ERROR'
                      ? 'text-rose-400'
                      : layer.state === 'PREPARED_NOT_CONNECTED' || layer.state === 'CONFIGURED_NOT_VERIFIED'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                  }`}
                >
                  {layer.state}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">Integration Readiness Checklist</h3>
          </div>
          <div className="space-y-2.5 text-xs">
            {report.configurationChecklist.map((chk) => (
              <div key={chk.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 flex items-start gap-2.5">
                {chk.completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-medium text-white">{chk.item}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{chk.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Typed Domain Mapping Contracts & Read-Only Probes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                {isDemoMode
                  ? 'QBite Simulated Domain Contracts (Offline Demo Schema)'
                  : 'Verified QBite Firestore Domain Contracts (Read-Only, Zero PII)'}
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-400">NAMED DATABASE PROJECTION</span>
          </div>
          <div className="space-y-2.5 text-xs">
            {report.domainMappings.map((dm) => (
              <div key={dm.domain} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{dm.domain}</span>
                  <span className="font-mono text-[11px] text-cyan-400">Typed Interface</span>
                </div>
                <p className="font-mono text-[11px] text-slate-300">{dm.fields.join(' · ')}</p>
                <p className="text-[11px] text-slate-400">{dm.note}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Read-Only Health Probes</h3>
          </div>
          <div className="space-y-2 text-xs">
            {report.readOnlyMonitoringCapabilities.map((cap) => (
              <div key={cap.capability} className="rounded-lg border border-slate-800 bg-[#070B14] p-3 flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-cyan-300 block">{cap.capability}</span>
                  <span className="text-[11px] text-slate-400">Target: {cap.targetService}</span>
                </div>
                <span className="font-mono text-[11px] text-emerald-400 shrink-0">READY</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Future Approval-Gated Recovery Registry */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Future Approval-Gated Recovery Action Registry</h3>
            <p className="text-xs text-slate-400">
              Every live action requires explicit human sign-off, scoped permissions, preconditions, verification, and rollback.
            </p>
          </div>
          <span className="text-[11px] font-mono text-amber-300">CURRENTLY SIMULATION ONLY</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {report.futureRecoveryActions.map((act) => (
            <div key={act.actionType} className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{act.actionName}</span>
                <span className="font-mono text-[11px] text-cyan-400">{act.targetService}</span>
              </div>
              <p className="text-[11px] font-mono text-slate-400">
                Permissions: {act.requiredPermissions.join(', ')}
              </p>
              <p className="text-[11px] text-slate-300">
                <span className="text-slate-400">Preconditions:</span> {act.preconditions.join('; ')}
              </p>
              <p className="text-[11px] text-emerald-300/90">
                <span className="text-slate-400">Verify:</span> {act.verificationMethod}
              </p>
              <p className="text-[11px] text-slate-400">
                <span className="text-slate-300">Rollback:</span> {act.rollbackStrategy}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
