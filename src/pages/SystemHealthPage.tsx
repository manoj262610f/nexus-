import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { AiDiagnosticsPanel, resolveEffectiveAiDiagnostics } from '../components/AiDiagnosticsPanel';
import { useOperatingMode } from '../context/OperatingModeContext';
import type { AiDiagnosticsReport, HealthCheckReport } from '../types/nexus';
import { formatTimestamp } from '../utils/format';

interface SystemHealthPageProps {
  health: HealthCheckReport | null;
  loading: boolean;
  onRefresh: () => void;
  onAiDiagnosticsUpdated?: (aiDiagnostics: AiDiagnosticsReport, gemini: HealthCheckReport['gemini']) => void;
  onToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function SystemHealthPage({
  health,
  loading,
  onRefresh,
  onAiDiagnosticsUpdated,
  onToast,
}: SystemHealthPageProps) {
  const { isDemoMode } = useOperatingMode();
  const aiDiag = resolveEffectiveAiDiagnostics(health, isDemoMode);

  const statusDisplay = (status: string) => {
    if (status === 'HEALTHY' || status === 'CONFIGURED' || status === 'CONNECTED' || status === 'SIMULATED_CONNECTED') {
      return { text: 'text-emerald-400', border: 'border-emerald-500/30', icon: CheckCircle2 };
    }
    if (status === 'NOT_CONFIGURED' || status === 'DEMO_ADAPTER' || status === 'PREVIEW_ADAPTER') {
      return { text: 'text-amber-400', border: 'border-amber-500/30', icon: AlertTriangle };
    }
    return { text: 'text-rose-400', border: 'border-rose-500/30', icon: AlertTriangle };
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#101A2E] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-white">System Health &amp; Connectivity Diagnostics</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Independent verification of AI provider connectivity, API routes, Cloud Firestore database adapter, and Worker runtime.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#0B1222] hover:bg-slate-800 text-xs font-medium text-slate-200 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Run Full Health Check</span>
        </button>
      </div>

      <AiDiagnosticsPanel
        health={health}
        onDiagnosticsUpdated={onAiDiagnosticsUpdated}
        onToast={onToast}
      />

      {health && (
        <>
          {health.database.status === 'NOT_CONFIGURED' &&
            health.database.detail.includes('Authentication required') && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-xs text-cyan-100">
                <span className="font-semibold block">Starter-Tier Firebase ID Token Authentication Ready</span>
                <span className="text-cyan-200/85">
                  Unauthenticated server probes do not use a privileged service account on AI Studio Starter Tier. Sign in
                  with your authorized Google operator account in LIVE MODE or run Settings → Read-Only Diagnostic to
                  verify live Cloud Firestore connectivity.
                </span>
              </div>
            )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              {
                name: 'Backend API (/api/v1)',
                status: health.api.status,
                meta: `Version ${health.api.version}`,
                detail: `Base path ${health.api.basePath} responding normally.`,
              },
              {
                name: 'Database Connectivity',
                status: health.database.status,
                meta: health.database.engine,
                detail: health.database.detail,
              },
              {
                name: 'AI Intelligence Engine',
                status: aiDiag.connectionState,
                meta: `${aiDiag.provider} · ${aiDiag.modelConfigured}`,
                detail: aiDiag.detail,
              },
              {
                name: 'Runtime Environment',
                status: health.workerRuntime.status,
                meta: health.workerRuntime.runtime,
                detail: health.workerRuntime.detail,
              },
              {
                name: 'Frontend Application',
                status: health.frontend.status,
                meta: 'React + Vite SPA',
                detail: health.frontend.detail,
              },
              {
                name: 'Last Health Check',
                status: health.overallStatus,
                meta: health.environment,
                detail: `Verified at ${formatTimestamp(health.checkedAt)}`,
              },
            ].map((item) => {
              const s = statusDisplay(
                item.status === 'SIMULATED AI CONNECTED'
                  ? 'SIMULATED_CONNECTED'
                  : item.status === 'NOT CONNECTED'
                    ? 'NOT_CONFIGURED'
                    : item.status
              );
              const Icon = s.icon;
              return (
                <div key={item.name} className={`rounded-xl border ${s.border} bg-[#101A2E] p-5 space-y-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{item.name}</span>
                    <span className={`inline-flex items-center gap-1 text-xs font-mono font-medium ${s.text}`}>
                      <Icon className="w-3.5 h-3.5" />
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-slate-400">{item.meta}</p>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.detail}</p>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Recent System Events</h3>
            </div>
            {health.recentSystemEvents.length === 0 ? (
              <p className="text-xs text-slate-400">No system events recorded.</p>
            ) : (
              <div className="divide-y divide-slate-800/80 text-xs">
                {health.recentSystemEvents.map((evt) => (
                  <div key={evt.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-cyan-400">{evt.component}</span>
                      <span className="mx-2 text-slate-600">·</span>
                      <span className={evt.severity === 'ERROR' ? 'text-rose-400' : 'text-slate-300'}>
                        {evt.message}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {formatTimestamp(evt.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
