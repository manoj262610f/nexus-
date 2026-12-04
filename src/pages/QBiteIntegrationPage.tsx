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
import { nexusApi } from '../services/api';
import type { IntegrationStatusReport, QBiteIntegrationMode } from '../types/nexus';

interface QBiteIntegrationPageProps {
  operatorName: string;
  onRefreshShell: () => Promise<void>;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

export function QBiteIntegrationPage({ operatorName, onRefreshShell, onToast }: QBiteIntegrationPageProps) {
  const [report, setReport] = useState<IntegrationStatusReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [lastChecks, setLastChecks] = useState<{ checkName: string; ok: boolean; detail: string; simulated: boolean }[]>([]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.getIntegrationStatus();
      setReport(res.integration);
    } catch (err) {
      onToast('error', 'Failed to load QBite integration status', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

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
      setLastChecks(
        (res.checks || []) as { checkName: string; ok: boolean; detail: string; simulated: boolean }[]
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
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <PlugZap className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-amber-300">
              <span>QBITE INTEGRATION READINESS · LAYERED ADAPTER ARCHITECTURE</span>
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-white">{report.statusMessage}</h2>
            <p className="text-xs text-amber-100/80">
              Live external Firebase and QBite API credentials remain intentionally disconnected until final integration
              sign-off.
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
              Switch between synthetic simulation data and prepared live QBite connection (blocked until configured).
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
              SIMULATION MODE · ACTIVE
            </button>
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => void handleModeSwitch('REAL_QBITE')}
              className="px-4 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:border-amber-500/40 text-xs font-mono text-slate-400"
            >
              REAL QBITE MODE · NOT CONNECTED YET
            </button>
          </div>
        </div>

        {/* Connector Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-800">
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">QBite API Connector</span>
            <p className="font-mono font-semibold text-cyan-400">{report.connectors.apiConnector.status}</p>
            <p className="text-slate-400 text-[11px]">{report.connectors.apiConnector.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Firebase Connector</span>
            <p className="font-mono font-semibold text-amber-400">{report.connectors.firebaseConnector.status}</p>
            <p className="text-slate-400 text-[11px]">{report.connectors.firebaseConnector.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Permissions &amp; Scopes</span>
            <p className="font-mono font-semibold text-amber-400">{report.connectors.permissions.status}</p>
            <p className="text-slate-400 text-[11px]">
              {report.connectors.permissions.requiredScopes.length} least-privilege scopes defined
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
            <span className="text-slate-400">Real Sync Status</span>
            <p className="font-mono font-semibold text-slate-300">
              {report.connectors.lastSync || 'NO LIVE SYNC YET'}
            </p>
            <p className="text-slate-400 text-[11px]">Simulated data cleanly isolated from live production</p>
          </div>
        </div>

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
                    layer.state === 'PREPARED_NOT_CONNECTED' ? 'text-amber-400' : 'text-emerald-400'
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
              <h3 className="text-sm font-semibold text-white">Prepared Domain Contracts (Schema-Agnostic)</h3>
            </div>
            <span className="text-[11px] font-mono text-slate-400">NO EXTERNAL COLLECTION ASSUMED</span>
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
