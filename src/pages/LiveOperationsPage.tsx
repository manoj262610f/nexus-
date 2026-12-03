import { Activity, AlertTriangle, CheckCircle2, Play, RefreshCw, Server, Terminal } from 'lucide-react';
import { useState } from 'react';
import { nexusApi } from '../services/api';
import type { EnterpriseSnapshot, SimulationEnvironmentMode } from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  environmentModeLabel,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
} from '../utils/format';
import type { ToastMessage } from '../components/Toast';

interface LiveOperationsPageProps {
  enterprise: EnterpriseSnapshot | null;
  operatorName: string;
  onRefresh: () => Promise<void>;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

const MODES: { id: SimulationEnvironmentMode; title: string; detail: string }[] = [
  { id: 'NORMAL', title: 'NORMAL', detail: 'All 6 virtual services operating within nominal simulated baseline.' },
  { id: 'INCIDENT', title: 'INCIDENT', detail: 'Active synthetic outage & degradation states reflected from incidents.' },
  { id: 'RECOVERED', title: 'RECOVERED', detail: 'Simulated post-remediation healthy state across NEXUS MART.' },
];

export function LiveOperationsPage({
  enterprise,
  operatorName,
  onRefresh,
  onNavigate,
  onToast,
}: LiveOperationsPageProps) {
  const [switching, setSwitching] = useState(false);

  if (!enterprise) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-sm text-slate-400">
        Loading NEXUS MART live operations telemetry...
      </div>
    );
  }

  const handleModeSwitch = async (mode: SimulationEnvironmentMode) => {
    setSwitching(true);
    try {
      await nexusApi.setEnvironmentMode(mode, operatorName);
      await onRefresh();
      onToast('success', `Environment switched to ${environmentModeLabel(mode)}`);
    } catch (err) {
      onToast('error', 'Failed to switch simulation mode', err instanceof Error ? err.message : undefined);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Environment Switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Activity className="w-3.5 h-3.5" />
            <span>NEXUS MART LIVE OPERATIONS SIMULATOR · SYNTHETIC TELEMETRY</span>
          </div>
          <h2 className="text-lg font-semibold text-white">
            Simulated Enterprise Health &amp; Telemetry Stream
          </h2>
          <p className="text-xs text-slate-400 max-w-2xl">
            {enterprise.simulatedBanner} Current environment mode:{' '}
            <span className="font-mono text-slate-200">{environmentModeLabel(enterprise.environmentMode)}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {MODES.map((m) => {
            const active = enterprise.environmentMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={switching}
                onClick={() => handleModeSwitch(m.id)}
                title={m.detail}
                className={`px-3.5 py-2 rounded-lg border text-xs font-mono transition-colors ${
                  active
                    ? m.id === 'INCIDENT'
                      ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                      : m.id === 'RECOVERED'
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-700 bg-[#070B14] text-slate-300 hover:border-slate-500'
                }`}
              >
                {m.title}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-300"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* 6 Virtual Services Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {enterprise.services.map((svc) => (
          <div key={svc.id} className={`rounded-xl border p-5 space-y-4 ${serviceHealthBorderClass(svc.healthStatus)}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Server className="w-3.5 h-3.5 text-slate-400" />
                  <span>{svc.tier}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-300">{svc.name}</span>
                </div>
                <h3 className="text-sm font-semibold text-white mt-1">{svc.displayName}</h3>
              </div>
              <span
                className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${serviceHealthTextClass(
                  svc.healthStatus
                )}`}
              >
                {svc.healthStatus === 'HEALTHY' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {svc.healthStatus}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800/90 bg-[#070B14] p-3 text-xs">
              <div>
                <span className="text-[11px] text-slate-500 block">HTTP</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    svc.metrics.httpCode >= 500 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {svc.metrics.httpCode}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">CPU</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    svc.metrics.cpuPercent >= 90 ? 'text-rose-400' : svc.metrics.cpuPercent >= 75 ? 'text-amber-400' : 'text-slate-200'
                  }`}
                >
                  {svc.metrics.cpuPercent}%
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Memory</span>
                <span className="font-mono tabular-nums font-semibold text-slate-200">{svc.metrics.memoryPercent}%</span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Latency</span>
                <span className="font-mono tabular-nums text-slate-200">{svc.metrics.latencyMs}ms</span>
              </div>
              <div className="col-span-2">
                <span className="text-[11px] text-slate-500 block">DB Pool / Egress</span>
                <span className="font-mono text-[11px] text-slate-300 truncate block">
                  {svc.id === 'payment-gateway-egress' ? svc.metrics.paymentConnectivity : svc.metrics.poolUsage}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">{svc.metrics.note}</p>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-xs">
              {svc.activeIncidentIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate('investigation', svc.activeIncidentIds[0])}
                  className="inline-flex items-center gap-1.5 text-cyan-400 hover:text-cyan-300 font-medium"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Investigate {svc.activeIncidentIds[0]}</span>
                </button>
              ) : (
                <span className="text-slate-500">No active incident on node</span>
              )}
              <button
                type="button"
                onClick={() => onNavigate('topology')}
                className="text-slate-400 hover:text-white"
              >
                Topology
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Synthetic Stream Event Feed */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Scenario-Derived Synthetic Telemetry Stream</h3>
          </div>
          <span className="text-[11px] font-mono text-slate-400">SYNTHETIC DEMO LOG FEED</span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800/70 max-h-80 overflow-y-auto font-mono text-xs">
          {enterprise.eventStream.map((ev) => (
            <div key={ev.id} className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                <span className="text-slate-500 shrink-0 tabular-nums">{ev.timestamp}</span>
                <span
                  className={`shrink-0 font-semibold ${
                    ev.severity === 'CRITICAL' || ev.severity === 'ERROR'
                      ? severityTextClass('CRITICAL')
                      : ev.severity === 'WARNING'
                        ? severityTextClass('HIGH')
                        : 'text-emerald-400'
                  }`}
                >
                  {ev.severity}
                </span>
                <span className="text-cyan-400 shrink-0">{ev.service}</span>
                <span className="text-slate-200 truncate">{ev.message}</span>
              </div>
              {ev.incidentId && (
                <button
                  type="button"
                  onClick={() => onNavigate('investigation', ev.incidentId)}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 shrink-0 self-end sm:self-center"
                >
                  Open {ev.incidentId} →
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
