import { Brain, CheckCircle2, GitBranch, History, Search } from 'lucide-react';
import { useState } from 'react';
import type { Incident } from '../types/nexus';
import type { NavTab } from '../types/nav';
import { formatTimestamp, severityTextClass, statusLabel, statusTextClass } from '../utils/format';

interface IncidentHistoryPageProps {
  incidents: Incident[];
  onNavigate: (tab: NavTab, incidentId?: string) => void;
}

export function IncidentHistoryPage({ incidents, onNavigate }: IncidentHistoryPageProps) {
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'ALL' | 'QBITE' | 'LEGACY' | 'RESOLVED'>('ALL');

  const filtered = incidents.filter((inc) => {
    if (scope === 'QBITE' && !inc.id.startsWith('INC-QB')) return false;
    if (scope === 'LEGACY' && !inc.id.startsWith('INC-100')) return false;
    if (scope === 'RESOLVED' && inc.status !== 'RESOLVED' && inc.status !== 'CLOSED') return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      inc.id.toLowerCase().includes(q) ||
      inc.title.toLowerCase().includes(q) ||
      inc.affectedService.toLowerCase().includes(q) ||
      inc.affectedApplication.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <History className="w-3.5 h-3.5" />
            <span>INCIDENT HISTORY &amp; KNOWLEDGE ARCHIVE</span>
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">Historical Incidents &amp; Resolution Archive</h2>
          <p className="text-xs text-slate-400">
            Search past QBite and legacy benchmark incidents, inspect verified resolutions, and correlate recurring service patterns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, service, title..."
              className="w-full rounded-lg border border-slate-700 bg-[#070B14] pl-8 pr-3 py-2 text-slate-100"
            />
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-800 bg-[#070B14]">
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'QBITE', label: 'QBite' },
                { id: 'LEGACY', label: 'Legacy' },
                { id: 'RESOLVED', label: 'Resolved' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setScope(btn.id)}
                className={`px-2.5 py-1 rounded ${
                  scope === btn.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0B1220] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#070B14] text-[11px] text-slate-400">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Enterprise / App</th>
                <th className="py-3 px-4">Service</th>
                <th className="py-3 px-4">Incident Title</th>
                <th className="py-3 px-4">Severity</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Updated</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No incident history records match the active filter.
                  </td>
                </tr>
              ) : (
                filtered.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-cyan-400 whitespace-nowrap">{inc.id}</td>
                    <td className="py-3 px-4 text-slate-300 whitespace-nowrap">{inc.affectedApplication}</td>
                    <td className="py-3 px-4 font-mono text-slate-200 whitespace-nowrap">{inc.affectedService}</td>
                    <td className="py-3 px-4 text-slate-100 max-w-xs truncate">{inc.title}</td>
                    <td className={`py-3 px-4 font-medium whitespace-nowrap ${severityTextClass(inc.severity)}`}>
                      {inc.severity}
                    </td>
                    <td className={`py-3 px-4 font-medium whitespace-nowrap ${statusTextClass(inc.status)}`}>
                      <span className="inline-flex items-center gap-1">
                        {(inc.status === 'RESOLVED' || inc.status === 'CLOSED') && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        {statusLabel(inc.status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {formatTimestamp(inc.updatedAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('investigation', inc.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-[#070B14] hover:border-cyan-500/40 text-slate-200"
                      >
                        <Brain className="w-3 h-3 text-violet-400" />
                        <span>Report</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('root-cause', inc.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-[#070B14] hover:border-cyan-500/40 text-slate-200"
                      >
                        <GitBranch className="w-3 h-3 text-cyan-400" />
                        <span>Root Cause</span>
                      </button>
                    </td>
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
