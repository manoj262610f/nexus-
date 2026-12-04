import { Lock, RotateCcw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ToastMessage } from '../components/Toast';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { AuditLogRecord, Incident } from '../types/nexus';
import { formatTimestamp } from '../utils/format';

interface AuditLogsPageProps {
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const SERVICES = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
  'checkout-web',
  'billing-worker-02',
  'orders-db',
  'payment-gateway-egress',
  'canary-monitor',
  'egress-nat-proxy',
];

const ACTION_TYPES = [
  'INCIDENT_CREATED',
  'INCIDENT_STATUS_CHANGED',
  'LOGS_SUBMITTED',
  'AI_TRIAGE_COMPLETED',
  'TICKET_CREATED',
  'TICKET_UPDATED',
  'ALERT_IMPORTED',
  'INVESTIGATION_STARTED',
  'INVESTIGATION_COMPLETED',
  'INVESTIGATION_FAILED',
  'ROOT_CAUSE_GENERATED',
  'RECOVERY_PLAN_CREATED',
  'APPROVAL_REQUESTED',
  'APPROVAL_GRANTED',
  'APPROVAL_REJECTED',
  'MORE_EVIDENCE_REQUESTED',
  'EXECUTION_BLOCKED',
  'RECOVERY_SIMULATION_EXECUTED',
  'VERIFICATION_COMPLETED',
  'RUNBOOK_EXECUTION_CANCELLED',
  'RUNBOOK_ROLLED_BACK',
  'QBITE_INCIDENT_INJECTED',
  'QBITE_SCENARIO_RESET',
  'DEMO_DATA_RESET',
  'INTEGRATION_MODE_CHANGED',
  'INTEGRATION_SELF_TEST',
  'SCENARIO_RESET',
  'ENVIRONMENT_MODE_CHANGED',
];

export function AuditLogsPage({ onToast }: AuditLogsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [incidentFilter, setIncidentFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [actionTypeFilter, setActionTypeFilter] = useState('ALL');
  const [resultFilter, setResultFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    nexusApi
      .listIncidents()
      .then((res) => setIncidents(res.incidents))
      .catch(() => {});
  }, [isDemoMode]);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listAuditLogs({
        incidentId: incidentFilter || undefined,
        severity: severityFilter,
        service: serviceFilter,
        actionType: actionTypeFilter,
        result: resultFilter,
        from: fromDate || undefined,
        to: toDate || undefined,
      });
      setLogs(res.auditLogs);
    } catch (err) {
      onToast('error', 'Failed to load audit logs', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [incidentFilter, severityFilter, serviceFilter, actionTypeFilter, resultFilter, fromDate, toDate, isDemoMode, onToast]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const filtered = logs.filter((l) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      l.id.toLowerCase().includes(q) ||
      (l.incidentId || '').toLowerCase().includes(q) ||
      l.actor.toLowerCase().includes(q) ||
      l.description.toLowerCase().includes(q) ||
      l.eventType.toLowerCase().includes(q)
    );
  });

  const resetFilters = () => {
    setSearch('');
    setIncidentFilter('');
    setSeverityFilter('ALL');
    setServiceFilter('ALL');
    setActionTypeFilter('ALL');
    setResultFilter('ALL');
    setFromDate('');
    setToDate('');
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium font-mono">
              <Lock className="w-3.5 h-3.5" />
              <span>APPEND-ONLY AUDIT &amp; LIFECYCLE TIMELINE</span>
            </div>
            <h2 className="text-lg font-semibold text-white mt-1">Incident &amp; Security Audit History</h2>
            <p className="text-xs text-slate-400">
              Immutable trail of incident lifecycle transitions, AI investigations, human approvals, blocked guardrails,
              simulated executions, and independent verifications.
            </p>
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-300 self-start"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        </div>

        {/* Multi-Faceted Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs pt-2 border-t border-slate-800/80">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor, event, description..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] pl-8 pr-3 py-2 text-slate-100"
            />
          </div>

          <select
            value={incidentFilter}
            onChange={(e) => setIncidentFilter(e.target.value)}
            aria-label="Filter by incident"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          >
            <option value="">All Incidents</option>
            {incidents.map((inc) => (
              <option key={inc.id} value={inc.id}>
                {inc.id} — {inc.affectedService}
              </option>
            ))}
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="Filter by severity"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          >
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>

          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            aria-label="Filter by service"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          >
            <option value="ALL">All Services</option>
            {SERVICES.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>

          <select
            value={actionTypeFilter}
            onChange={(e) => setActionTypeFilter(e.target.value)}
            aria-label="Filter by action type"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          >
            <option value="ALL">All Action Types</option>
            {ACTION_TYPES.map((et) => (
              <option key={et} value={et}>
                {et}
              </option>
            ))}
          </select>

          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value)}
            aria-label="Filter by outcome"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          >
            <option value="ALL">All Outcomes</option>
            <option value="VERIFIED">VERIFIED</option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="BLOCKED">BLOCKED</option>
            <option value="FAILED">FAILED</option>
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          />

          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-200"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0B1220] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#070B14] text-[11px] text-slate-400">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Event ID</th>
                <th className="py-3 px-4">Incident</th>
                <th className="py-3 px-4">Action Type</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Loading audit records...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                filtered.map((aud) => (
                  <tr key={aud.id} className="hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {formatTimestamp(aud.createdAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">{aud.id}</td>
                    <td className="py-3 px-4 font-mono text-cyan-400 whitespace-nowrap">{aud.incidentId || 'SYSTEM'}</td>
                    <td className="py-3 px-4 font-mono whitespace-nowrap">
                      <span
                        className={
                          aud.eventType === 'EXECUTION_BLOCKED' ||
                          aud.eventType === 'APPROVAL_REJECTED' ||
                          aud.eventType === 'INVESTIGATION_FAILED'
                            ? 'text-rose-400'
                            : aud.eventType === 'APPROVAL_GRANTED' || aud.eventType === 'VERIFICATION_COMPLETED'
                              ? 'text-emerald-400'
                              : aud.eventType === 'MORE_EVIDENCE_REQUESTED'
                                ? 'text-cyan-400'
                                : 'text-slate-200'
                        }
                      >
                        {aud.eventType}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-300 whitespace-nowrap">{aud.actor}</td>
                    <td className="py-3 px-4 text-slate-200">{aud.description}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
