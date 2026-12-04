import {
  ArrowRight,
  Bell,
  Clock,
  Database,
  Globe,
  Play,
  Server,
  Shield,
  User,
  Utensils,
} from 'lucide-react';
import { useState } from 'react';
import type { EnterpriseSnapshot, Incident } from '../types/nexus';
import type { NavTab } from '../types/nav';
import {
  formatRelativeTime,
  serviceHealthBorderClass,
  serviceHealthTextClass,
  severityTextClass,
  statusLabel,
} from '../utils/format';

interface InfrastructureMapPageProps {
  enterprise: EnterpriseSnapshot | null;
  incidents: Incident[];
  onNavigate: (tab: NavTab, incidentId?: string) => void;
}

const SERVICE_ICONS: Record<string, typeof Server> = {
  'student-portal': Globe,
  'order-api': Server,
  'kitchen-portal': Utensils,
  'firebase-database': Database,
  'notification-service': Bell,
  'admin-portal': Shield,
};

export function InfrastructureMapPage({ enterprise, incidents, onNavigate }: InfrastructureMapPageProps) {
  const [selectedServiceId, setSelectedServiceId] = useState<string>('order-api');

  if (!enterprise) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-sm text-slate-400">
        Loading QBite infrastructure dependency map...
      </div>
    );
  }

  const serviceMap = new Map(enterprise.services.map((s) => [s.id, s]));
  const selectedService = serviceMap.get(selectedServiceId) || enterprise.services[0];
  const linkedIncidents = incidents.filter((inc) => inc.affectedService === selectedService?.id);

  const renderNodeCard = (serviceId: string) => {
    const svc = serviceMap.get(serviceId);
    if (!svc) return null;
    const Icon = SERVICE_ICONS[serviceId] || Server;
    const isSelected = selectedService?.id === serviceId;
    return (
      <button
        key={svc.id}
        type="button"
        onClick={() => setSelectedServiceId(svc.id)}
        className={`w-full text-left rounded-xl border p-4 transition-colors ${serviceHealthBorderClass(
          svc.healthStatus
        )} ${isSelected ? 'ring-2 ring-cyan-400/70' : 'hover:border-slate-600'}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-white font-semibold truncate">
            <Icon className={`w-3.5 h-3.5 shrink-0 ${serviceHealthTextClass(svc.healthStatus)}`} />
            {svc.name}
          </span>
          <span className={`text-[11px] font-mono font-semibold shrink-0 ${serviceHealthTextClass(svc.healthStatus)}`}>
            {svc.healthStatus}
          </span>
        </div>
        <p className="text-[11px] text-slate-400 mt-1 truncate">{svc.role}</p>
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300 mt-2.5 pt-2 border-t border-slate-800/80">
          <span>{svc.responseTimeMs}ms</span>
          <span>Err {svc.errorRatePercent}%</span>
          <span>HTTP {svc.metrics.httpCode}</span>
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-mono text-cyan-400">
            QBITE – SVCE SMART CAFE · INTERACTIVE SERVICE DEPENDENCY MAP (SIMULATED)
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">QBite End-to-End Service Dependency Graph</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Visualizes Student, Kitchen, and Admin call paths across all 6 QBite services and updates dynamically when incidents occur.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
          <span className="text-emerald-400">HEALTHY</span>
          <span className="text-amber-400">DEGRADED</span>
          <span className="text-rose-400">UNHEALTHY</span>
        </div>
      </div>

      {/* Visual QBite Dependency Flow */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Column 1: Student & Admin Portals */}
          <div className="lg:col-span-3 space-y-3">
            <div className="rounded-xl border border-slate-800 bg-[#070B14] p-4">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-200">
                <User className="w-3.5 h-3.5 text-cyan-400" />
                <span>Student (Campus Ordering)</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">Sign in → Browse Menu → Place Order → Track Status</p>
            </div>
            {renderNodeCard('student-portal')}
            {renderNodeCard('admin-portal')}
          </div>

          <div className="hidden lg:flex lg:col-span-1 justify-center">
            <ArrowRight className="w-5 h-5 text-slate-600" aria-hidden="true" />
          </div>

          {/* Column 2: Order API */}
          <div className="lg:col-span-3 space-y-3">
            {renderNodeCard('order-api')}
            <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-[11px] text-slate-400">
              <span className="font-mono text-cyan-400 block">Menu Sync &amp; Auth Paths</span>
              <span>admin-portal → firebase-database &amp; admin-portal → student-portal cache projection</span>
            </div>
          </div>

          <div className="hidden lg:flex lg:col-span-1 justify-center">
            <ArrowRight className="w-5 h-5 text-slate-600" aria-hidden="true" />
          </div>

          {/* Column 3: Firebase DB + Kitchen -> Notification */}
          <div className="lg:col-span-4 space-y-3">
            {renderNodeCard('firebase-database')}
            <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1">{renderNodeCard('kitchen-portal')}</div>
              <ArrowRight className="w-4 h-4 text-slate-600 shrink-0 hidden sm:block lg:hidden xl:block" aria-hidden="true" />
              <div className="flex-1">{renderNodeCard('notification-service')}</div>
            </div>
          </div>
        </div>

        {/* Dependency Edge Legend */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-4 border-t border-slate-800 text-[11px]">
          {enterprise.topology.map((edge) => (
            <div
              key={`${edge.from}-${edge.to}`}
              className="rounded-lg border border-slate-800 bg-[#070B14] px-3 py-2 flex items-center justify-between gap-2"
            >
              <span className="font-mono text-slate-200 truncate">
                {edge.from} → {edge.to}
              </span>
              <span className="text-slate-400 shrink-0">{edge.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Selected Service Inspector */}
      {selectedService && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-mono text-cyan-400">
                  NODE INSPECTOR · {selectedService.tier.toUpperCase()} · SIMULATED
                </div>
                <h3 className="text-base font-semibold text-white mt-0.5">
                  {selectedService.displayName}{' '}
                  <span className="font-mono text-xs text-slate-400">({selectedService.name})</span>
                </h3>
              </div>
              <span className={`text-xs font-mono font-semibold ${serviceHealthTextClass(selectedService.healthStatus)}`}>
                {selectedService.healthStatus}
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">{selectedService.description}</p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-500 block">Response Time</span>
                <span className="font-mono tabular-nums text-white font-semibold mt-0.5 block">
                  {selectedService.responseTimeMs}ms
                </span>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-500 block">Error Rate</span>
                <span className="font-mono tabular-nums text-white font-semibold mt-0.5 block">
                  {selectedService.errorRatePercent}%
                </span>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-500 block">Request Count</span>
                <span className="font-mono tabular-nums text-white font-semibold mt-0.5 block">
                  {selectedService.requestCount.toLocaleString()}
                </span>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-500 block">HTTP / Logs</span>
                <span className="font-mono tabular-nums text-white font-semibold mt-0.5 block">
                  {selectedService.metrics.httpCode} · {selectedService.associatedLogCount}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-400 block mb-1">Upstream &amp; Downstream Dependencies</span>
                <p className="font-mono text-slate-200">
                  Upstream: {selectedService.upstreamIds.join(', ') || 'None'}
                </p>
                <p className="font-mono text-slate-300 mt-1">
                  Downstream: {selectedService.downstreamIds.join(', ') || 'Leaf Tier'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                <span className="text-[11px] text-slate-400 block mb-1">Affected Business Workflows</span>
                <p className="text-slate-200">{selectedService.affectedWorkflows.join(', ')}</p>
                <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  Last check: {formatRelativeTime(selectedService.lastHealthCheck)}
                </p>
              </div>
            </div>

            <div className="text-xs text-slate-400 rounded-lg border border-slate-800 bg-[#070B14] p-3">
              <span className="text-slate-300 font-medium">Status Detail:</span> {selectedService.metrics.note}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Linked Incidents ({linkedIncidents.length})</h3>
              <button
                type="button"
                onClick={() => onNavigate('scenarios')}
                className="text-xs text-cyan-400 hover:text-cyan-300"
              >
                Injection Lab
              </button>
            </div>

            {linkedIncidents.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">
                No incidents linked directly to {selectedService.name}. Select another node or inject an outage in the Incident Injection Lab.
              </p>
            ) : (
              <div className="space-y-3">
                {linkedIncidents.map((inc) => (
                  <div key={inc.id} className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-cyan-400 font-semibold">{inc.id}</span>
                      <span className={severityTextClass(inc.severity)}>
                        {inc.severity} · {statusLabel(inc.status)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-200">{inc.title}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onNavigate('investigation', inc.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-[11px] font-medium text-cyan-200"
                      >
                        <Play className="w-3 h-3" />
                        <span>Investigate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('root-cause', inc.id)}
                        className="px-2.5 py-1.5 rounded border border-slate-700 hover:border-slate-500 text-[11px] text-slate-300"
                      >
                        Root-Cause Map
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('logs', inc.id)}
                        className="px-2.5 py-1.5 rounded border border-slate-700 hover:border-slate-500 text-[11px] text-slate-300"
                      >
                        Inspect Logs
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
