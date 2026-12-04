import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Ticket,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { NavTab } from '../types/nav';
import type { ITTicket, TicketPriority, TicketStatus } from '../types/nexus';
import {
  formatTimestamp,
  priorityTextClass,
  severityTextClass,
  ticketStatusLabel,
  ticketStatusTextClass,
} from '../utils/format';

interface TicketsPageProps {
  operatorName: string;
  selectedIncidentId: string | null;
  selectedTicketId?: string | null;
  onSelectTicket?: (id: string | null) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const LIFECYCLE_STAGES: TicketStatus[] = [
  'NEW',
  'TRIAGED',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'RESOLVED',
];

const STATUS_FILTER_OPTIONS: ('ALL' | TicketStatus)[] = [
  'ALL',
  'NEW',
  'TRIAGED',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'RESOLVED',
  'FAILED',
  'REJECTED',
  'ESCALATED',
  'REOPENED',
];

export function TicketsPage({
  operatorName,
  selectedIncidentId,
  selectedTicketId: selectedTicketIdProp,
  onSelectTicket,
  onNavigate,
  onToast,
  onDataChanged,
}: TicketsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [tickets, setTickets] = useState<ITTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(selectedTicketIdProp ?? null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | TicketStatus>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | TicketPriority>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  const selectedTicketIdRef = useRef<string | null>(selectedTicketIdProp ?? null);
  selectedTicketIdRef.current = selectedTicketId;
  const lastAppliedIncidentIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (selectedTicketIdProp !== undefined) {
      setSelectedTicketId(selectedTicketIdProp);
    }
  }, [selectedTicketIdProp]);

  const handleSelectTicket = useCallback(
    (id: string | null) => {
      setSelectedTicketId(id);
      onSelectTicket?.(id);
    },
    [onSelectTicket]
  );

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.listTickets({
        status: statusFilter,
        priority: priorityFilter,
        search: search.trim() || undefined,
      });
      setTickets(res.tickets);

      const incidentChanged = Boolean(selectedIncidentId && selectedIncidentId !== lastAppliedIncidentIdRef.current);
      if (incidentChanged && selectedIncidentId) {
        const match = res.tickets.find((t) => t.incidentId === selectedIncidentId);
        if (match) {
          lastAppliedIncidentIdRef.current = selectedIncidentId;
          if (!selectedTicketIdProp || selectedTicketIdProp === match.id || res.tickets.every((t) => t.id !== selectedTicketIdProp)) {
            handleSelectTicket(match.id);
            return;
          }
        }
      }

      const currentSelected = selectedTicketIdRef.current;
      if (currentSelected && res.tickets.some((t) => t.id === currentSelected)) {
        return;
      }
      if (selectedIncidentId) {
        const match = res.tickets.find((t) => t.incidentId === selectedIncidentId);
        if (match) {
          lastAppliedIncidentIdRef.current = selectedIncidentId;
          handleSelectTicket(match.id);
          return;
        }
      }
      if (res.tickets[0]) {
        handleSelectTicket(res.tickets[0].id);
      }
    } catch (err) {
      onToast('error', 'Failed to load IT Tickets', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, priorityFilter, search, selectedIncidentId, selectedTicketIdProp, isDemoMode, handleSelectTicket, onToast]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const activeTicket = tickets.find((t) => t.id === selectedTicketId) || tickets[0] || null;

  const handleTicketAction = async (
    ticketId: string,
    payload: {
      priority?: TicketPriority;
      assignedTeam?: string;
      action?: 'ESCALATE' | 'REOPEN';
      note?: string;
    }
  ) => {
    setUpdating(true);
    try {
      const res = await nexusApi.updateTicket(ticketId, { ...payload, actor: operatorName });
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      onToast('success', `Ticket ${res.ticket.id} Updated`, `Current status: ${ticketStatusLabel(res.ticket.status)}`);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Ticket Update Blocked', err instanceof Error ? err.message : undefined);
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
              <Ticket className="w-4 h-4" />
              <span>IT TICKET MANAGEMENT &amp; AUTOMATIC LIFECYCLE UPDATES · PS 2.1</span>
            </div>
            <h2 className="text-lg font-semibold text-white mt-1">
              Operational IT Service Tickets
            </h2>
            <p className="text-xs text-slate-400">
              Tickets automatically advance through triage, investigation, approval, execution, and verification. Resolution requires verified recovery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadTickets()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Tickets</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs pt-2 border-t border-slate-800/80">
          <div className="sm:col-span-6 relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticket ID, incident ID, title, service, team..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] pl-9 pr-3 py-2 text-slate-100"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TicketStatus)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {STATUS_FILTER_OPTIONS.map((s) => (
                <option key={s} value={s}>Status: {s === 'ALL' ? 'All States' : ticketStatusLabel(s)}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | TicketPriority)}
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100"
            >
              {['ALL', 'P1', 'P2', 'P3', 'P4'].map((p) => (
                <option key={p} value={p}>Priority: {p === 'ALL' ? 'All Priorities' : p}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1220] p-3 space-y-2 max-h-[760px] overflow-y-auto">
          {loading ? (
            <p className="p-4 text-xs text-slate-400">Loading IT tickets...</p>
          ) : tickets.length === 0 ? (
            <p className="p-4 text-xs text-slate-400">No tickets match the current filter.</p>
          ) : (
            tickets.map((tkt) => {
              const selected = tkt.id === activeTicket?.id;
              return (
                <button
                  key={tkt.id}
                  type="button"
                  onClick={() => handleSelectTicket(tkt.id)}
                  className={`w-full text-left rounded-lg border p-3.5 text-xs transition-colors ${
                    selected
                      ? 'border-cyan-500/50 bg-cyan-500/10'
                      : 'border-slate-800 bg-[#070B14] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-cyan-400 font-semibold">{tkt.id} · {tkt.incidentId}</span>
                    <span className={priorityTextClass(tkt.priority)}>{tkt.priority}</span>
                  </div>
                  <p className="text-white font-medium mt-1 line-clamp-1">{tkt.title}</p>
                  <div className="flex items-center justify-between mt-1.5 text-[11px]">
                    <span className="font-mono text-slate-400">{tkt.affectedService}</span>
                    <span className={`font-mono font-semibold ${ticketStatusTextClass(tkt.status)}`}>
                      {ticketStatusLabel(tkt.status)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-7">
          {activeTicket ? (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className="text-cyan-400 font-semibold">{activeTicket.id}</span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-300">Incident {activeTicket.incidentId}</span>
                    <span className="text-slate-500">·</span>
                    <span className={priorityTextClass(activeTicket.priority)}>{activeTicket.priority}</span>
                    <span className="text-slate-500">·</span>
                    <span className={`font-semibold ${ticketStatusTextClass(activeTicket.status)}`}>
                      {ticketStatusLabel(activeTicket.status)}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-white mt-1">{activeTicket.title}</h3>
                  <p className="text-slate-300 mt-1">{activeTicket.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeTicket.status !== 'ESCALATED' && activeTicket.status !== 'RESOLVED' && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => void handleTicketAction(activeTicket.id, { action: 'ESCALATE' })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 disabled:opacity-50"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Escalate</span>
                    </button>
                  )}
                  {(activeTicket.status === 'RESOLVED' ||
                    activeTicket.status === 'FAILED' ||
                    activeTicket.status === 'REJECTED' ||
                    activeTicket.status === 'ESCALATED') && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => void handleTicketAction(activeTicket.id, { action: 'REOPEN' })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reopen</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation', activeTicket.incidentId)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    <span>Open Incident</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Lifecycle Stage Strip */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-mono text-slate-400 uppercase">Ticket Lifecycle Progression</span>
                <div className="grid grid-cols-7 gap-1">
                  {LIFECYCLE_STAGES.map((stage) => {
                    const currentIdx = LIFECYCLE_STAGES.indexOf(activeTicket.status);
                    const stageIdx = LIFECYCLE_STAGES.indexOf(stage);
                    const reached = currentIdx >= stageIdx;
                    const active = activeTicket.status === stage;
                    return (
                      <div
                        key={stage}
                        className={`px-1.5 py-1.5 rounded border text-center font-mono text-[9px] truncate ${
                          active
                            ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
                            : reached
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-slate-800 bg-[#070B14] text-slate-600'
                        }`}
                      >
                        {stage.replace(/_/g, ' ')}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Mandatory PS 2.1 Ticket Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-4">
                <div>
                  <span className="text-slate-500 block">Category / Severity</span>
                  <span className="text-slate-200 font-mono">{activeTicket.category}</span>
                  <span className="mx-1 text-slate-600">·</span>
                  <span className={severityTextClass(activeTicket.severity)}>{activeTicket.severity}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Affected Service</span>
                  <span className="font-mono text-cyan-300">{activeTicket.affectedService}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Assigned Team</span>
                  <span className="text-slate-200">{activeTicket.assignedTeam}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Approval Status</span>
                  <span className="font-mono text-slate-200">{activeTicket.approvalStatus}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Execution Status</span>
                  <span className="font-mono text-slate-200">{activeTicket.executionStatus}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Verification Result</span>
                  <span
                    className={`font-mono font-semibold ${
                      activeTicket.verificationResult === 'VERIFIED'
                        ? 'text-emerald-400'
                        : activeTicket.verificationResult === 'FAILED'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {activeTicket.verificationResult || 'PENDING'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Selected Runbook</span>
                  <span className="font-mono text-violet-300">
                    {activeTicket.selectedRunbookId ? `${activeTicket.selectedRunbookId} (${activeTicket.selectedRunbookName})` : 'None matched yet'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Created Timestamp</span>
                  <span className="font-mono tabular-nums text-slate-300">{formatTimestamp(activeTicket.createdAt)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Last Updated</span>
                  <span className="font-mono tabular-nums text-slate-300">{formatTimestamp(activeTicket.updatedAt)}</span>
                </div>
              </div>

              {/* AI Diagnosis & Resolution Notes */}
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5">
                  <span className="text-violet-300 font-semibold block mb-1">AI Diagnosis</span>
                  <p className="text-slate-200">{activeTicket.aiDiagnosis || 'Pending AI triage or investigation.'}</p>
                </div>

                {activeTicket.resolutionNotes ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                    <span className="text-emerald-400 font-semibold flex items-center gap-1.5 mb-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Verified Resolution Notes</span>
                    </span>
                    <p className="text-slate-200">{activeTicket.resolutionNotes}</p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-center gap-2 text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Ticket cannot close as RESOLVED until independent verification passes.</span>
                  </div>
                )}
              </div>

              {/* Activity History */}
              <div className="space-y-2">
                <h4 className="font-semibold text-white">Activity History ({activeTicket.activityHistory.length})</h4>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] divide-y divide-slate-800 max-h-60 overflow-y-auto">
                  {activeTicket.activityHistory.map((item) => (
                    <div key={item.id} className="p-3 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-cyan-400">
                          <span>{item.action}</span>
                          {item.toStatus && <span className="text-slate-400">→ {item.toStatus}</span>}
                        </div>
                        <p className="text-slate-200 mt-0.5">{item.note}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{item.actor}</p>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {formatTimestamp(item.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-xs text-slate-400">
              Select a ticket from the queue to inspect lifecycle state, verification status, and audit trail.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
