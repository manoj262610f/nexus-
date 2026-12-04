import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FlaskConical,
  Network,
  Play,
  Server,
  Users,
} from 'lucide-react';
import type { EnterpriseSnapshot } from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  formatRelativeTime,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  workflowStatusTextClass,
} from '../utils/format';

interface QBiteInfrastructurePageProps {
  enterprise: EnterpriseSnapshot | null;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
}

export function QBiteInfrastructurePage({ enterprise, onNavigate }: QBiteInfrastructurePageProps) {
  if (!enterprise) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-sm text-slate-400">
        Loading QBite – SVCE Smart Cafe virtual infrastructure...
      </div>
    );
  }

  const healthyCount = enterprise.services.filter((s) => s.healthStatus === 'HEALTHY').length;
  const degradedCount = enterprise.services.length - healthyCount;
  const isRealQBite = Boolean(enterprise.realQBiteConnected);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-cyan-400">
            <Server className="w-3.5 h-3.5" />
            <span>{enterprise.companyName} · VIRTUAL INFRASTRUCTURE</span>
            <span aria-hidden="true">·</span>
            <span className={isRealQBite ? 'text-emerald-300' : 'text-amber-300'}>
              {isRealQBite
                ? 'REAL QBITE CONNECTED (READ-ONLY)'
                : enterprise.integrationMode === 'REAL_QBITE'
                  ? 'REAL QBITE MODE (VERIFY READ-ONLY CONNECTION)'
                  : 'SANDBOX SIMULATION (QBITE PRODUCTION ISOLATED)'}
            </span>
          </div>
          <h2 className="text-lg font-semibold text-white">
            QBite Smart Cafe Services, Personas &amp; Business Workflows
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">{enterprise.businessDescription}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('scenarios')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Incident Injection Lab</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('topology')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200"
          >
            <Network className="w-3.5 h-3.5 text-cyan-400" />
            <span>Dependency Map</span>
          </button>
        </div>
      </div>

      {/* Quick Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <span className="text-slate-400 block">Virtual Services</span>
          <span className="text-2xl font-semibold font-mono tabular-nums text-white mt-1 block">
            {enterprise.services.length}
          </span>
          <span className="text-[11px] text-slate-500">Interconnected QBite tiers</span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <span className="text-slate-400 block">Healthy / Impacted</span>
          <span className="text-2xl font-semibold font-mono tabular-nums mt-1 block">
            <span className="text-emerald-400">{healthyCount}</span>
            <span className="text-slate-600 mx-1">/</span>
            <span className={degradedCount > 0 ? 'text-rose-400' : 'text-slate-400'}>{degradedCount}</span>
          </span>
          <span className="text-[11px] text-slate-500">Live simulated state</span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <span className="text-slate-400 block">Business Personas</span>
          <span className="text-2xl font-semibold font-mono tabular-nums text-cyan-400 mt-1 block">
            {enterprise.businessPersonas.length}
          </span>
          <span className="text-[11px] text-slate-500">Student · Kitchen · Admin</span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <span className="text-slate-400 block">Integration Source</span>
          <span
            className={`text-sm font-semibold font-mono mt-2 block ${
              isRealQBite ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {isRealQBite ? 'LIVE READ-ONLY' : 'SANDBOX MODE'}
          </span>
          <span className="text-[11px] text-slate-500">
            {isRealQBite ? 'QBite telemetry + Firestore sync' : 'QBite production read-only'}
          </span>
        </div>
      </div>

      {/* 3 QBite Business Personas & Live Workflow Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">QBite Business Users</h3>
          </div>
          <div className="space-y-3">
            {enterprise.businessPersonas.map((p) => (
              <div key={p.persona} className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cyan-300">{p.persona}</span>
                  <span className="font-mono text-[11px] text-slate-500">{p.workflows.length} flows</span>
                </div>
                <p className="text-slate-300">{p.summary}</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {p.workflows.map((step) => (
                    <span key={step} className="text-[11px] font-mono text-slate-400 bg-[#0B1220] border border-slate-800 px-2 py-0.5 rounded">
                      {step}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Business Workflow Impact Monitor</h3>
            </div>
            <span className="text-[11px] font-mono text-slate-400">REAL-TIME IMPACT MAPPING</span>
          </div>
          <div className="space-y-3">
            {enterprise.workflows.map((wf) => (
              <div key={wf.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] text-cyan-400 mr-2">{wf.persona.toUpperCase()}</span>
                    <span className="text-sm font-semibold text-white">{wf.name}</span>
                  </div>
                  <span className={`font-mono font-semibold ${workflowStatusTextClass(wf.status)}`}>
                    {wf.status}
                  </span>
                </div>
                <p className="text-slate-300">{wf.impactSummary}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400 border-t border-slate-800/70">
                  <span>Steps: {wf.steps.join(' → ')}</span>
                  <span className="font-mono text-slate-300">Services: {wf.dependentServices.join(', ')}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* QBite Virtual Services Detailed Cards */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            {enterprise.services.length} Interconnected QBite Virtual Services (
            {isRealQBite ? 'Live Mapped Telemetry' : 'Sandbox Telemetry'})
          </h3>
          <span className={`text-[11px] font-mono ${isRealQBite ? 'text-emerald-300' : 'text-amber-300'}`}>
            {isRealQBite ? 'MODE: READ-ONLY LIVE PROBE' : 'MODE: SANDBOX TELEMETRY'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {enterprise.services.map((svc) => (
            <div key={svc.id} className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${serviceHealthBorderClass(svc.healthStatus)}`}>
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                      <span>{svc.tier.toUpperCase()}</span>
                      <span>·</span>
                      <span className={isRealQBite ? 'text-emerald-300' : 'text-amber-300'}>
                        {isRealQBite ? 'READ-ONLY LIVE' : 'SIMULATED'}
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-white mt-0.5">
                      {svc.displayName}{' '}
                      <span className="font-mono text-xs text-cyan-400">({svc.name})</span>
                    </h4>
                  </div>
                  <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${serviceHealthTextClass(svc.healthStatus)}`}>
                    {svc.healthStatus === 'HEALTHY' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    {svc.healthStatus}
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">{svc.description}</p>

                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-500 block">CPU %</span>
                    <span className={`font-mono tabular-nums font-semibold ${svc.metrics.cpuPercent > 80 ? 'text-rose-400' : 'text-slate-100'}`}>
                      {svc.metrics.cpuPercent}%
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Memory %</span>
                    <span className={`font-mono tabular-nums font-semibold ${svc.metrics.memoryPercent > 80 ? 'text-amber-400' : 'text-slate-100'}`}>
                      {svc.metrics.memoryPercent}%
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">API Latency</span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        svc.responseTimeMs > 1000 ? 'text-rose-400' : svc.responseTimeMs > 400 ? 'text-amber-400' : 'text-slate-100'
                      }`}
                    >
                      {svc.responseTimeMs}ms
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Throughput</span>
                    <span className="font-mono tabular-nums text-cyan-300">{svc.metrics.throughputRpm ?? Math.round(svc.requestCount / 10)} rpm</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Error Rate</span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        svc.errorRatePercent > 5 ? 'text-rose-400' : svc.errorRatePercent > 1 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {svc.errorRatePercent}%
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">DB Reads/s</span>
                    <span className="font-mono tabular-nums text-slate-200">{svc.metrics.dbReadsPerSec ?? 0}/s</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">DB Writes/s</span>
                    <span className="font-mono tabular-nums text-slate-200">{svc.metrics.dbWritesPerSec ?? 0}/s</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Active Users</span>
                    <span className="font-mono tabular-nums text-slate-200">{svc.metrics.activeUsers ?? 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Active Orders</span>
                    <span className="font-mono tabular-nums text-slate-200">{svc.metrics.activeOrders ?? 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Queue Time</span>
                    <span className="font-mono tabular-nums text-slate-200">{svc.metrics.queueProcessingTimeMs ?? 20}ms</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Availability</span>
                    <span className={`font-mono tabular-nums font-semibold ${(svc.metrics.availabilityPercent ?? 99.9) < 95 ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {svc.metrics.availabilityPercent ?? 99.9}%
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Failed Reqs</span>
                    <span className={`font-mono tabular-nums font-semibold ${(svc.metrics.failedRequests ?? 0) > 10 ? 'text-rose-400' : 'text-slate-300'}`}>
                      {svc.metrics.failedRequests ?? 0}
                    </span>
                  </div>
                </div>

                <div className="space-y-1 text-[11px] text-slate-400">
                  <p>
                    <span className="text-slate-300 font-medium">Dependencies:</span>{' '}
                    <span className="font-mono">{svc.dependencies.length > 0 ? svc.dependencies.join(', ') : 'Root / Storage Tier'}</span>
                  </p>
                  <p>
                    <span className="text-slate-300 font-medium">Workflows:</span> {svc.affectedWorkflows.join(', ')}
                  </p>
                  <p className="flex items-center gap-1 text-slate-500">
                    <Clock className="w-3 h-3" />
                    <span>Last check: {formatRelativeTime(svc.lastHealthCheck)}</span>
                    <span>·</span>
                    <span>HTTP {svc.metrics.httpCode}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-xs">
                {svc.activeIncidentIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', svc.activeIncidentIds[0])}
                    className="inline-flex items-center gap-1.5 text-rose-300 hover:text-rose-200 font-medium"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Investigate {svc.activeIncidentIds[0]}</span>
                  </button>
                ) : (
                  <span className="text-emerald-400/90 font-mono text-[11px]">No active incident</span>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('topology')}
                  className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300"
                >
                  <span>Inspect Map</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
