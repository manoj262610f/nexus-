import { Brain, CheckCircle2, FileText, FlaskConical, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastMessage } from '../components/Toast';
import { nexusApi } from '../services/api';
import type { DemoScenario, Incident } from '../types/nexus';
import type { NavTab } from '../types/nav';
import { severityTextClass, statusLabel, statusTextClass } from '../utils/format';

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
  const [scenarios, setScenarios] = useState<(DemoScenario & { incident: Incident | null })[]>([]);
  const [loading, setLoading] = useState(true);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const loadScenarios = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listScenarios();
      setScenarios(res.scenarios);
    } catch (err) {
      onToast('error', 'Failed to load scenarios', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadScenarios();
  }, [loadScenarios]);

  const handleConfirmReset = async () => {
    if (!resetTarget) return;
    setResetting(true);
    try {
      const res = await nexusApi.resetScenario(resetTarget, operatorName);
      onToast('success', `${resetTarget} reset independently`, res.message);
      setResetTarget(null);
      await Promise.all([loadScenarios(), onRefreshShell()]);
    } catch (err) {
      onToast('error', 'Scenario reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <FlaskConical className="w-3.5 h-3.5" />
            <span>NEXUS SCENARIO LAB · 5 INTERACTIVE SYNTHETIC INCIDENTS</span>
          </div>
          <h2 className="text-lg font-semibold text-white">Enterprise Incident Demonstration Scenarios</h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            Each scenario operates independently with synthetic logs, telemetry snapshots, investigation targets, and
            recovery verification criteria. Reset any scenario cleanly without overwriting unrelated custom incidents.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-72 rounded-xl border border-slate-800 bg-[#0B1220] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {scenarios.map((sc) => {
            const currentStatus = sc.incident?.status || 'OPEN';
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
                    <span className={`text-xs font-medium shrink-0 ${statusTextClass(currentStatus)}`}>
                      {statusLabel(currentStatus)}
                    </span>
                  </div>

                  <div className="text-xs space-y-1.5">
                    <p className="text-slate-200">
                      <span className="text-slate-400">Business impact:</span> {sc.businessImpact}
                    </p>
                    <p className="text-slate-400">{sc.technicalDescription}</p>
                  </div>

                  {/* Synthetic Telemetry Strip */}
                  <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-500 block">Health</span>
                      <span className="font-mono text-slate-200">{sc.syntheticTelemetry.healthStatus || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">HTTP</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.httpCode ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">CPU</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.cpuPercent !== undefined ? `${sc.syntheticTelemetry.cpuPercent}%` : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Memory</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {sc.syntheticTelemetry.memoryPercent !== undefined ? `${sc.syntheticTelemetry.memoryPercent}%` : '—'}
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
                        <Brain className="w-3.5 h-3.5 text-cyan-400" />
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
                    <button
                      type="button"
                      onClick={() => onLaunchMissionMode(sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Mission Mode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('investigation', sc.incidentId)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
                    >
                      <Brain className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Investigate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('root-cause', sc.incidentId)}
                      className="px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-300 transition-colors"
                    >
                      Root-Cause Map
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setResetTarget(sc.incidentId)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:border-amber-500/50 text-xs text-slate-300 hover:text-amber-300 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset {sc.incidentId}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={Boolean(resetTarget)}
        title={`Reset ${resetTarget || ''} to Synthetic Baseline?`}
        description="This independently restores only the selected demo scenario's incident state, baseline logs, and seeded artifacts without affecting custom incidents or other scenarios."
        confirmLabel="Reset Scenario"
        busy={resetting}
        onCancel={() => setResetTarget(null)}
        onConfirm={handleConfirmReset}
      />
    </div>
  );
}
