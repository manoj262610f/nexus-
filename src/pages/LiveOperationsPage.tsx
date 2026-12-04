import { Activity, AlertTriangle, CheckCircle2, Pause, Play, RefreshCw, Server, Terminal, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type {
  EnterpriseSnapshot,
  Incident,
  SimulatedFaultResult,
  SimulatedFaultType,
  SimulationEnvironmentMode,
  TelemetryTimePoint,
} from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  environmentModeLabel,
  formatPreciseTimestamp,
  logSeveritySurfaceClass,
  serviceHealthBorderClass,
  serviceHealthTextClass,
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
  { id: 'NORMAL', title: 'NORMAL', detail: 'All 9 QBite virtual services operating within nominal simulated baseline.' },
  { id: 'INCIDENT', title: 'INCIDENT', detail: 'Active synthetic outage & degradation states reflected from incidents.' },
  { id: 'RECOVERED', title: 'RECOVERED', detail: 'Simulated post-remediation healthy state across QBite – SVCE Smart Cafe.' },
];

export function LiveOperationsPage({
  enterprise,
  operatorName,
  onRefresh,
  onNavigate,
  onToast,
}: LiveOperationsPageProps) {
  const { isDemoMode, simulationRunning, toggleSimulationRunning } = useOperatingMode();
  const [switching, setSwitching] = useState(false);
  const [faultType, setFaultType] = useState<SimulatedFaultType>('LATENCY_SPIKE');
  const [targetService, setTargetService] = useState<string>('order-api');
  const [injectingFault, setInjectingFault] = useState(false);
  const [lastFault, setLastFault] = useState<SimulatedFaultResult | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [streamFilter, setStreamFilter] = useState<'ALL' | 'ERRORS_WARN' | 'CRITICAL'>('ALL');

  useEffect(() => {
    nexusApi
      .listIncidents()
      .then((res) => setIncidents(res.incidents))
      .catch(() => setIncidents([]));
  }, [enterprise, isDemoMode]);

  const timeSeries: TelemetryTimePoint[] = useMemo(() => {
    if (!enterprise) return [];
    if (enterprise.timeSeries && enterprise.timeSeries.length > 0) {
      return enterprise.timeSeries;
    }
    const services = enterprise.services;
    const total = services.length || 1;
    const unhealthy = services.filter((s) => s.healthStatus === 'UNHEALTHY').length;
    const degraded = services.filter((s) => s.healthStatus === 'DEGRADED').length;
    const score = Math.max(0, Math.round(100 - ((unhealthy * 18 + degraded * 9) / total) * 10));
    const avgLatency = Math.round(services.reduce((acc, s) => acc + s.responseTimeMs, 0) / total);
    const errRate = Number((services.reduce((acc, s) => acc + s.errorRatePercent, 0) / total).toFixed(2));
    return [
      {
        timestamp: new Date().toISOString(),
        label: 'Now',
        healthScore: score,
        avgLatencyMs: avgLatency,
        errorRatePercent: errRate,
        throughputRpm: services.reduce((acc, s) => acc + (s.metrics.throughputRpm ?? 0), 0),
        activeOrders: services[0]?.metrics.activeOrders ?? 0,
        incidentCount: incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').length,
      },
    ];
  }, [enterprise, incidents]);

  if (!enterprise) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-sm text-slate-400">
        Loading QBite – SVCE Smart Cafe live operations telemetry...
      </div>
    );
  }

  const totalServices = enterprise.services.length;
  const healthyServices = enterprise.services.filter((s) => s.healthStatus === 'HEALTHY').length;
  const degradedServices = enterprise.services.filter((s) => s.healthStatus === 'DEGRADED').length;
  const criticalServices = enterprise.services.filter((s) => s.healthStatus === 'UNHEALTHY').length;
  const overallHealthScore =
    totalServices > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              enterprise.services.reduce(
                (acc, s) => acc + (s.metrics.availabilityPercent ?? (s.healthStatus === 'HEALTHY' ? 99.9 : s.healthStatus === 'DEGRADED' ? 92 : 68)),
                0
              ) / totalServices
            )
          )
        )
      : 100;
  const avgLatencyMs =
    totalServices > 0
      ? Math.round(enterprise.services.reduce((acc, s) => acc + s.responseTimeMs, 0) / totalServices)
      : 0;
  const avgErrorRate =
    totalServices > 0
      ? Number((enterprise.services.reduce((acc, s) => acc + s.errorRatePercent, 0) / totalServices).toFixed(2))
      : 0;
  const totalThroughputRpm = enterprise.services.reduce(
    (acc, s) => acc + (s.metrics.throughputRpm ?? Math.round(s.requestCount / 10)),
    0
  );
  const totalDbReads = enterprise.services.reduce((acc, s) => acc + (s.metrics.dbReadsPerSec ?? 0), 0);
  const totalDbWrites = enterprise.services.reduce((acc, s) => acc + (s.metrics.dbWritesPerSec ?? 0), 0);
  const activeOrders = Math.max(...enterprise.services.map((s) => s.metrics.activeOrders ?? 0), 0);
  const openIncidentsCount = incidents.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').length;

  const serviceChartData = enterprise.services.map((s) => ({
    name: s.id.replace('-service', '').replace('-portal', '').replace('firebase-', ''),
    availability: s.metrics.availabilityPercent ?? (s.healthStatus === 'HEALTHY' ? 99.9 : s.healthStatus === 'DEGRADED' ? 93 : 65),
    cpu: s.metrics.cpuPercent,
    errorRate: s.errorRatePercent,
    latency: s.responseTimeMs,
  }));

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

  const handleQuickFault = async () => {
    setInjectingFault(true);
    try {
      const res = await nexusApi.triggerSimulatedFault({
        faultType,
        targetService,
        actor: operatorName,
      });
      setLastFault(res);
      await onRefresh();
      onToast('warning', `Simulated ${faultType} Active`, res.message);
    } catch (err) {
      onToast('error', 'Fault injection failed', err instanceof Error ? err.message : undefined);
    } finally {
      setInjectingFault(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Environment Switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Activity className="w-3.5 h-3.5" />
            <span>{enterprise.companyName.toUpperCase()} LIVE OPERATIONS · {isDemoMode ? 'SIMULATED TELEMETRY' : 'LIVE TELEMETRY'}</span>
          </div>
          <h2 className="text-lg font-semibold text-white">
            {isDemoMode ? 'Simulated Enterprise Health & Telemetry Stream' : 'Live Enterprise Health & Telemetry Stream'}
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

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3 text-xs">
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Health Score</span>
          <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${overallHealthScore >= 90 ? 'text-emerald-400' : overallHealthScore >= 75 ? 'text-amber-300' : 'text-rose-400'}`}>
            {overallHealthScore}%
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">QBite Services</span>
          <span className="text-xl font-bold font-mono tabular-nums text-white mt-1 block">
            {totalServices} <span className="text-xs font-normal text-emerald-400">({healthyServices} ok)</span>
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Degraded / Crit</span>
          <span className="text-xl font-bold font-mono tabular-nums mt-1 block">
            <span className={degradedServices > 0 ? 'text-amber-300' : 'text-slate-400'}>{degradedServices}</span>
            <span className="text-slate-600 mx-1">/</span>
            <span className={criticalServices > 0 ? 'text-rose-400' : 'text-slate-400'}>{criticalServices}</span>
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Open Incidents</span>
          <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${openIncidentsCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {openIncidentsCount}
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Avg Latency</span>
          <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${avgLatencyMs > 600 ? 'text-amber-300' : 'text-cyan-300'}`}>
            {avgLatencyMs}ms
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Avg Error Rate</span>
          <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${avgErrorRate > 3 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {avgErrorRate}%
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Throughput</span>
          <span className="text-xl font-bold font-mono tabular-nums text-white mt-1 block">
            {totalThroughputRpm}<span className="text-[11px] font-normal text-slate-400"> rpm</span>
          </span>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-3.5">
          <span className="text-slate-400 block">Orders · DB R/W</span>
          <span className="text-sm font-bold font-mono tabular-nums text-cyan-300 mt-1.5 block">
            {activeOrders} ord · {totalDbReads}/{totalDbWrites}
          </span>
        </div>
      </div>

      {/* 6 Dynamic Live Telemetry Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">1. Health Score Over Time (%)</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={10} domain={[0, 100]} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Area type="monotone" dataKey="healthScore" name="Health %" stroke="#10B981" fill="#10B981" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">2. API Latency Over Time (ms)</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Line type="monotone" dataKey="avgLatencyMs" name="Latency ms" stroke="#06B6D4" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">3. Error Rate Over Time (%)</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Area type="monotone" dataKey="errorRatePercent" name="Error %" stroke="#F43F5E" fill="#F43F5E" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">4. Incident Frequency &amp; Active Orders</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={10} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="incidentCount" name="Open Incidents" fill="#F59E0B" radius={[3, 3, 0, 0]} />
                <Bar dataKey="activeOrders" name="Active Orders" fill="#3B82F6" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">5. Service Availability by Service (%)</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={serviceChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="name" stroke="#64748B" fontSize={9} />
                <YAxis stroke="#64748B" fontSize={10} domain={[0, 100]} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="availability" name="Availability %" fill="#10B981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
          <h3 className="text-xs font-semibold text-white mb-2">6. Service CPU % &amp; Error Rate Comparison</h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={serviceChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="name" stroke="#64748B" fontSize={9} />
                <YAxis stroke="#64748B" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 11 }} />
                <Bar dataKey="cpu" name="CPU %" fill="#8B5CF6" radius={[3, 3, 0, 0]} />
                <Bar dataKey="errorRate" name="Error %" fill="#F43F5E" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Quick Correlated Fault Simulator */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
        <div>
          <span className="font-mono text-amber-300 block">LIVE TELEMETRY FAULT INJECTION (SIMULATED)</span>
          <span className="text-slate-400">
            Inject a synthetic failure into any of the {totalServices} QBite virtual services and inspect live charts &amp; ticket intake.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Live fault type"
            value={faultType}
            onChange={(e) => setFaultType(e.target.value as SimulatedFaultType)}
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
          >
            <option value="SERVICE_OUTAGE">Service Outage</option>
            <option value="API_FAILURE">API Failure</option>
            <option value="DB_CONNECTIVITY">DB Connectivity</option>
            <option value="LATENCY_SPIKE">Latency Spike</option>
          </select>
          <select
            aria-label="Target live service"
            value={targetService}
            onChange={(e) => setTargetService(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 font-mono text-slate-100"
          >
            {enterprise.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={injectingFault}
            onClick={() => void handleQuickFault()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{injectingFault ? 'Injecting...' : 'Inject Fault'}</span>
          </button>
          {lastFault && (
            <button
              type="button"
              onClick={() => onNavigate('investigation', lastFault.incident.id)}
              className="px-3 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-200 font-mono"
            >
              Investigate {lastFault.incident.id} →
            </button>
          )}
        </div>
      </div>

      {/* 9 Virtual Services Matrix */}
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
                <span className="text-[11px] text-slate-500 block">Response</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    svc.responseTimeMs >= 1000 ? 'text-rose-400' : svc.responseTimeMs >= 350 ? 'text-amber-400' : 'text-slate-200'
                  }`}
                >
                  {svc.responseTimeMs}ms
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Error Rate</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    svc.errorRatePercent > 5 ? 'text-rose-400' : svc.errorRatePercent > 1 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {svc.errorRatePercent}%
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Requests</span>
                <span className="font-mono tabular-nums text-slate-200">{svc.requestCount.toLocaleString()}</span>
              </div>
              <div className="col-span-2">
                <span className="text-[11px] text-slate-500 block">Queue / Sync State</span>
                <span className="font-mono text-[11px] text-slate-300 truncate block">
                  {svc.metrics.poolUsage || svc.metrics.paymentConnectivity}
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Scenario-Derived Synthetic Telemetry Stream</h3>
            <span className="text-[11px] font-mono text-slate-400">
              ({enterprise.eventStream.length} events)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1 p-0.5 rounded-lg border border-slate-800 bg-[#070B14]">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'ERRORS_WARN', label: 'Errors & Warn' },
                  { id: 'CRITICAL', label: 'Critical' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStreamFilter(chip.id)}
                  className={`px-2 py-1 rounded text-[11px] transition-colors ${
                    streamFilter === chip.id
                      ? chip.id === 'CRITICAL'
                        ? 'bg-rose-600/30 text-rose-200'
                        : 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            {isDemoMode && (
              <button
                type="button"
                onClick={toggleSimulationRunning}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
                  simulationRunning
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                }`}
              >
                {simulationRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{simulationRunning ? 'Live' : 'Paused'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
            >
              Log Explorer →
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800/70 max-h-96 overflow-y-auto font-mono text-xs">
          {(() => {
            const visibleStream = enterprise.eventStream.filter((ev) => {
              if (streamFilter === 'CRITICAL') return ev.severity === 'CRITICAL';
              if (streamFilter === 'ERRORS_WARN') {
                return ev.severity === 'CRITICAL' || ev.severity === 'ERROR' || ev.severity === 'WARNING';
              }
              return true;
            });
            if (visibleStream.length === 0) {
              return (
                <div className="px-4 py-6 text-center font-sans text-xs text-slate-400">
                  No telemetry events match the selected severity filter.
                </div>
              );
            }
            return visibleStream.map((ev) => (
              <div key={ev.id} className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-800/30">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-slate-500 shrink-0 tabular-nums">{formatPreciseTimestamp(ev.timestamp)}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${logSeveritySurfaceClass(
                      ev.severity
                    )}`}
                  >
                    {ev.severity}
                  </span>
                  <span className="text-cyan-400 shrink-0">{ev.service}</span>
                  {ev.category && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-slate-400 shrink-0">
                      {ev.category}
                    </span>
                  )}
                  <span className="font-sans text-slate-200 truncate">{ev.message}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  {ev.traceId && <span className="text-[10px] text-slate-500">{ev.traceId}</span>}
                  {ev.incidentId && (
                    <button
                      type="button"
                      onClick={() => onNavigate('investigation', ev.incidentId!)}
                      className="text-[11px] text-cyan-400 hover:text-cyan-300"
                    >
                      Open {ev.incidentId} →
                    </button>
                  )}
                </div>
              </div>
            ));
          })()}
        </div>
      </div>
    </div>
  );
}
