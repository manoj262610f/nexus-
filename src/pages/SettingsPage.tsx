import { Activity, Play, PlugZap, RotateCcw, ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastMessage } from '../components/Toast';
import { nexusApi } from '../services/api';
import type { HealthCheckReport } from '../types/nexus';
import type { NavTab } from '../types/nav';

interface SettingsPageProps {
  operatorName: string;
  onChangeOperator: (name: string) => void;
  health: HealthCheckReport | null;
  onNavigate: (tab: NavTab) => void;
  onLaunchMissionMode: (incidentId: string) => void;
  onDemoResetComplete: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const DEMO_OPERATORS = [
  'Alex Rivera (Demo SRE Lead)',
  'Priya Nair (Demo Incident Commander)',
  'Jordan Vance (Demo Platform Engineer)',
];

export function SettingsPage({
  operatorName,
  onChangeOperator,
  health,
  onNavigate,
  onLaunchMissionMode,
  onDemoResetComplete,
  onToast,
}: SettingsPageProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleReset = async () => {
    setResetting(true);
    try {
      await nexusApi.resetDemoData(operatorName);
      setConfirmOpen(false);
      onToast(
        'success',
        'Demo Dataset Reset',
        'Restored all QBite – SVCE Smart Cafe (INC-QB001..INC-QB006) and legacy benchmark scenarios.'
      );
      onDemoResetComplete();
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  const handleScenarioReset = async (scenarioId: string) => {
    try {
      const res = scenarioId.startsWith('INC-QB')
        ? await nexusApi.resetQBiteScenario(scenarioId, operatorName)
        : await nexusApi.resetScenario(scenarioId, operatorName);
      onToast('success', `${scenarioId} Reset`, res.message);
      onDemoResetComplete();
    } catch (err) {
      onToast('error', 'Scenario reset failed', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Platform &amp; Simulation Configuration</h2>
            <p className="text-xs text-slate-400">
              QBite – SVCE Smart Cafe synthetic environment configuration, server diagnostics, and integration readiness.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('integration')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs text-amber-200"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>QBite Integration</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('health')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-cyan-300"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>System Diagnostics</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
            <span className="text-slate-400">Active Persistence Layer</span>
            <p className="font-mono text-sm text-cyan-400">{health?.database.engine || 'Demo Adapter'}</p>
            <p className="text-slate-400">{health?.database.detail}</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#070B14] p-4 space-y-1.5">
            <span className="text-slate-400">Server-Side AI Engine</span>
            <p className="font-mono text-sm text-white">{health?.gemini.model || 'gemini-4-hydrogen'}</p>
            <p className="text-slate-400">
              Status:{' '}
              <span className={health?.gemini.status === 'CONFIGURED' ? 'text-emerald-400' : 'text-amber-400'}>
                {health?.gemini.status || 'CHECKING'}
              </span>{' '}
              — Key stays strictly server-side.
            </p>
          </div>
        </div>
      </div>

      {/* Demo Operator Switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <UserCheck className="w-4 h-4 text-cyan-400" />
          <span>Demo Operator Identity</span>
        </div>
        <p className="text-xs text-slate-400">
          Used to attribute audit logs, incident notes, and approval signatures during demonstrations.
        </p>
        <div className="flex flex-wrap gap-2">
          {DEMO_OPERATORS.map((op) => (
            <button
              key={op}
              type="button"
              onClick={() => {
                onChangeOperator(op);
                onToast('info', 'Operator switched', op);
              }}
              className={`px-3 py-2 rounded-lg border text-xs transition-colors ${
                operatorName === op
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-[#070B14] text-slate-300 hover:border-slate-500'
              }`}
            >
              {op}
            </button>
          ))}
        </div>
      </div>

      {/* Independent Scenario & Full Reset Controls */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">QBite &amp; Benchmark Scenario Reset Controls</h3>
        <p className="text-xs text-slate-400">
          Restore any individual QBite or legacy benchmark scenario cleanly without affecting other incidents.
        </p>

        <div className="space-y-2">
          <p className="text-[11px] font-mono text-cyan-400">QBite – SVCE Smart Cafe (INC-QB001..INC-QB006)</p>
          <div className="flex flex-wrap gap-2">
            {['INC-QB001', 'INC-QB002', 'INC-QB003', 'INC-QB004', 'INC-QB005', 'INC-QB006'].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void handleScenarioReset(id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-emerald-500/50 text-xs font-mono text-slate-200"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset {id}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-mono text-slate-400">NEXUS MART Legacy Benchmarks (INC-1001..INC-1005)</p>
          <div className="flex flex-wrap gap-2">
            {['INC-1001', 'INC-1002', 'INC-1003', 'INC-1004', 'INC-1005'].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void handleScenarioReset(id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-amber-500/50 text-xs font-mono text-slate-200"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset {id}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => onLaunchMissionMode('INC-QB001')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white"
          >
            <Play className="w-4 h-4" />
            <span>Launch QBite Mission Mode</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset All Demo Data</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-3 text-xs">
        <div className="flex items-center gap-2 text-emerald-400 font-semibold">
          <ShieldCheck className="w-4 h-4" />
          <span>Active Security &amp; Operational Safeguards</span>
        </div>
        <ul className="space-y-1.5 text-slate-300 list-disc pl-5">
          <li>Real QBite and Firebase integrations remain disconnected; all actions execute strictly in simulation.</li>
          <li>Diagnostic logs are quarantined inside untrusted telemetry delimiters to mitigate prompt injection.</li>
          <li>Server-side authorization validates approval status, expiration, and SHA-256 plan hash integrity.</li>
          <li>Duplicate execution prevention blocks re-running an already executed recovery plan.</li>
        </ul>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Reset All Demo Data?"
        description="This will replace all current incidents, uploaded logs, investigations, approvals, and simulated executions with the baseline QBite – SVCE Smart Cafe and NEXUS benchmark scenarios."
        confirmLabel="Reset Demo Data"
        destructive
        busy={resetting}
        onConfirm={handleReset}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
