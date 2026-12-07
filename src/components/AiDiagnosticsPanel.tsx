import { AlertTriangle, Brain, CheckCircle2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { AiDiagnosticsReport, HealthCheckReport } from '../types/nexus';
import { formatTimestamp } from '../utils/format';

export function resolveEffectiveAiDiagnostics(
  health: HealthCheckReport | null,
  isDemoMode: boolean
): AiDiagnosticsReport {
  if (health?.aiDiagnostics) {
    if (isDemoMode && health.aiDiagnostics.operatingMode !== 'DEMO') {
      return {
        provider: 'NEXUS Local Demo Engine (Simulated)',
        connectionState: 'SIMULATED AI CONNECTED',
        status: 'SIMULATED_CONNECTED',
        modelConfigured: 'simulated-demo-analyzer',
        apiKeyConfigured: false,
        lastSuccessfulHealthCheck: health.checkedAt || null,
        lastConnectionError: null,
        operatingMode: 'DEMO',
        checkedAt: health.checkedAt || new Date().toISOString(),
        endpointVerified: true,
        detail:
          'SIMULATED AI CONNECTED — Local deterministic AI investigation, triage, RCA & Copilot engines active.',
      };
    }
    return health.aiDiagnostics;
  }

  if (isDemoMode) {
    return {
      provider: 'NEXUS Local Demo Engine (Simulated)',
      connectionState: 'SIMULATED AI CONNECTED',
      status: 'SIMULATED_CONNECTED',
      modelConfigured: 'simulated-demo-analyzer',
      apiKeyConfigured: false,
      lastSuccessfulHealthCheck: health?.checkedAt || null,
      lastConnectionError: null,
      operatingMode: 'DEMO',
      checkedAt: health?.checkedAt || new Date().toISOString(),
      endpointVerified: true,
      detail:
        'SIMULATED AI CONNECTED — Local deterministic AI investigation, triage, RCA & Copilot engines active.',
    };
  }

  const geminiStatus = health?.gemini?.status;
  if (geminiStatus === 'CONFIGURED') {
    return {
      provider: 'Google Gemini API',
      connectionState: 'CONNECTED',
      status: 'CONNECTED',
      modelConfigured: health?.gemini?.model || 'gemini-4-hydrogen',
      apiKeyConfigured: true,
      lastSuccessfulHealthCheck: health?.checkedAt || null,
      lastConnectionError: null,
      operatingMode: 'LIVE',
      checkedAt: health?.checkedAt || new Date().toISOString(),
      endpointVerified: true,
      detail: health?.gemini?.detail || 'Verified Google Gemini API connectivity.',
    };
  }

  if (geminiStatus === 'ERROR') {
    return {
      provider: 'Google Gemini API',
      connectionState: 'ERROR',
      status: 'ERROR',
      modelConfigured: health?.gemini?.model || 'gemini-4-hydrogen',
      apiKeyConfigured: true,
      lastSuccessfulHealthCheck: null,
      lastConnectionError: health?.gemini?.detail || 'Gemini provider health check failed.',
      operatingMode: 'LIVE',
      checkedAt: health?.checkedAt || new Date().toISOString(),
      endpointVerified: false,
      detail: health?.gemini?.detail || 'Gemini provider health check failed.',
    };
  }

  return {
    provider: 'Google Gemini API',
    connectionState: 'NOT CONNECTED',
    status: 'NOT_CONFIGURED',
    modelConfigured: health?.gemini?.model || 'gemini-4-hydrogen',
    apiKeyConfigured: false,
    lastSuccessfulHealthCheck: null,
    lastConnectionError: health?.gemini?.detail || 'GEMINI_API_KEY is not configured on the server.',
    operatingMode: 'LIVE',
    checkedAt: health?.checkedAt || new Date().toISOString(),
    endpointVerified: false,
    detail: health?.gemini?.detail || 'GEMINI_API_KEY is not configured on the server.',
  };
}

interface AiDiagnosticsPanelProps {
  health: HealthCheckReport | null;
  onDiagnosticsUpdated?: (aiDiagnostics: AiDiagnosticsReport, gemini: HealthCheckReport['gemini']) => void;
  onToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  compact?: boolean;
}

export function AiDiagnosticsPanel({
  health,
  onDiagnosticsUpdated,
  onToast,
  compact = false,
}: AiDiagnosticsPanelProps) {
  const { isDemoMode, mode } = useOperatingMode();
  const [probing, setProbing] = useState(false);

  const diag = resolveEffectiveAiDiagnostics(health, isDemoMode);

  const handleRunProbe = async () => {
    if (probing) return;
    setProbing(true);
    try {
      const res = await nexusApi.probeAiHealth();
      onDiagnosticsUpdated?.(res.aiDiagnostics, res.gemini);
      if (res.aiDiagnostics.connectionState === 'CONNECTED') {
        onToast?.('success', 'AI Provider Connected', res.aiDiagnostics.detail);
      } else if (res.aiDiagnostics.connectionState === 'SIMULATED AI CONNECTED') {
        onToast?.('info', 'Simulated AI Engine Verified', res.aiDiagnostics.detail);
      } else {
        onToast?.(
          'warning',
          `AI Provider ${res.aiDiagnostics.connectionState}`,
          res.aiDiagnostics.lastConnectionError || res.aiDiagnostics.detail
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to probe AI provider endpoint.';
      onToast?.('error', 'AI Health Probe Failed', msg);
    } finally {
      setProbing(false);
    }
  };

  const isHealthy = diag.connectionState === 'CONNECTED' || diag.connectionState === 'SIMULATED AI CONNECTED';
  const statusColor =
    diag.connectionState === 'CONNECTED'
      ? 'text-emerald-400'
      : diag.connectionState === 'SIMULATED AI CONNECTED'
        ? 'text-cyan-400'
        : diag.connectionState === 'ERROR'
          ? 'text-rose-400'
          : 'text-amber-400';

  const borderColor =
    diag.connectionState === 'CONNECTED'
      ? 'border-emerald-500/30'
      : diag.connectionState === 'SIMULATED AI CONNECTED'
        ? 'border-cyan-500/30'
        : diag.connectionState === 'ERROR'
          ? 'border-rose-500/30'
          : 'border-amber-500/30';

  return (
    <div className={`rounded-xl border ${borderColor} bg-[#0B1220] p-5 space-y-4`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-mono text-violet-400">
            <Brain className="w-4 h-4" />
            <span>AI INTELLIGENCE PROVIDER DIAGNOSTICS</span>
          </div>
          <h3 className="text-sm font-semibold text-white">
            AI Provider Connection &amp; Readiness Status
          </h3>
          {!compact && (
            <p className="text-xs text-slate-400">
              Evaluated independently of Cloud Firestore database connectivity. Server keys remain strictly confidential.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleRunProbe()}
          disabled={probing}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
          <span>{probing ? 'Verifying AI...' : isDemoMode ? 'Verify Local AI Engine' : 'Run Live AI Health Check'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">AI Provider</span>
          <span className="font-mono text-slate-100 font-medium block truncate" title={diag.provider}>
            {diag.provider}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">Provider Connection Status</span>
          <span className={`font-mono font-semibold inline-flex items-center gap-1.5 ${statusColor}`}>
            {isHealthy ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
            <span>{diag.connectionState}</span>
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">Model Configured</span>
          <span className="font-mono text-slate-100 block truncate" title={diag.modelConfigured}>
            {diag.modelConfigured}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">API Key Configured</span>
          <span className={`font-mono font-semibold ${diag.apiKeyConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
            {diag.apiKeyConfigured ? 'YES' : 'NO'}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">Demo / Live Operating Mode</span>
          <span className={`font-mono font-semibold ${mode === 'DEMO' ? 'text-cyan-400' : 'text-emerald-400'}`}>
            {diag.operatingMode} MODE
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1">
          <span className="text-slate-400 block">Last Successful Health Check</span>
          <span className="font-mono text-slate-200 tabular-nums block">
            {diag.lastSuccessfulHealthCheck ? formatTimestamp(diag.lastSuccessfulHealthCheck) : 'Never verified'}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-1 sm:col-span-2">
          <span className="text-slate-400 block">Last Connection Error</span>
          <span
            className={`font-mono block break-words ${diag.lastConnectionError ? 'text-rose-300' : 'text-slate-400'}`}
          >
            {diag.lastConnectionError || 'None'}
          </span>
        </div>
      </div>

      {!isDemoMode && diag.connectionState !== 'CONNECTED' && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
          {diag.apiKeyConfigured
            ? 'Live AI health check reported an upstream provider or model verification issue. Inspect Last Connection Error and retry once the Gemini key/model/network issue is resolved.'
            : 'Live Gemini AI requires GEMINI_API_KEY configured as a Cloudflare Worker secret (wrangler secret put GEMINI_API_KEY) and redeployed Worker, or server environment variable. Demo Mode runs local simulated AI without keys.'}
        </div>
      )}
    </div>
  );
}
