import { BarChart3, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useOperatingMode } from '../context/OperatingModeContext';
import { demoProvider } from '../demo/demoProvider';
import { nexusApi, type AnalyticsResponse } from '../services/api';
import { severityTextClass, statusLabel, statusTextClass } from '../utils/format';

interface AnalyticsPageProps {
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function AnalyticsPage({ onToast }: AnalyticsPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const res = await nexusApi.getAnalytics(fromDate || undefined, toDate || undefined);
      setData(res);
    } catch (err) {
      onToast('error', 'Failed to load analytics', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, [fromDate, toDate, isDemoMode]);

  const csvUrl = `/api/v1/analytics/export.csv${
    fromDate || toDate
      ? `?${new URLSearchParams({
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
        }).toString()}`
      : ''
  }`;

  const handleDemoCsvExport = () => {
    try {
      const csv = demoProvider.exportAnalyticsCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'qbite-nexus-demo-incidents-report.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast('success', 'CSV Exported (Demo Sandbox)', 'Downloaded offline analytics dataset.');
    } catch (err) {
      onToast('error', 'Failed to export Demo CSV', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <BarChart3 className="w-3.5 h-3.5" />
            <span>
              {isDemoMode
                ? 'DEMO ANALYTICS · SIMULATED QBITE – SVCE SMART CAFE DATA ONLY'
                : 'LIVE ANALYTICS · CONNECTED WORKSPACE TELEMETRY'}
            </span>
          </div>
          <h2 className="text-lg font-semibold text-white mt-1">Intelligence Analytics &amp; Reporting</h2>
          <p className="text-xs text-slate-400">
            Computed directly from {isDemoMode ? 'simulated' : 'live'} incident, investigation, approval, and verification records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1.5">
            <label htmlFor="analytics-from" className="text-slate-400">
              From
            </label>
            <input
              id="analytics-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 text-slate-200"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="analytics-to" className="text-slate-400">
              To
            </label>
            <input
              id="analytics-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#070B14] px-2.5 py-1.5 text-slate-200"
            />
          </div>
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Clear
            </button>
          )}
          {isDemoMode ? (
            <button
              type="button"
              onClick={handleDemoCsvExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          ) : (
            <a
              href={csvUrl}
              download="qbite-nexus-incidents-report.csv"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </a>
          )}
        </div>
      </div>

      {loading || !data ? (
        <p className="text-xs text-slate-400">Calculating simulated operational metrics...</p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Incident Volume', value: data.totals.incidentVolume },
              { label: 'MTTA (Avg)', value: `${data.totals.mttaMinutes}m` },
              { label: 'MTTR (Avg)', value: `${data.totals.mttrMinutes}m` },
              { label: 'Simulated Success', value: data.totals.successfulRecoveries },
              { label: 'Simulated Failed', value: data.totals.failedRecoveries },
              { label: 'Approval Turnaround', value: `${data.totals.approvalTurnaroundMinutes}m` },
              { label: 'Pending Approvals', value: data.totals.pendingApprovals },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border border-slate-800 bg-[#0B1220] p-4">
                <p className="text-[11px] text-slate-400">{m.label}</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-white mt-1">{m.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5">
              <h3 className="text-sm font-semibold text-white mb-3">Severity Breakdown (Demo Data)</h3>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.severityBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
                    <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                    <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="count" name="Incidents" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5">
              <h3 className="text-sm font-semibold text-white mb-3">Category Breakdown (Demo Data)</h3>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.categoryBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
                    <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                    <Tooltip contentStyle={{ backgroundColor: '#070B14', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="count" name="Incidents" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Investigation, Approval, and Verification Outcome Summaries */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-white">Investigation Engines</h3>
              {(data.investigationBreakdown || []).length === 0 ? (
                <p className="text-slate-400">No investigations recorded.</p>
              ) : (
                (data.investigationBreakdown || []).map((row) => (
                  <div key={row.name} className="flex justify-between py-1.5 border-b border-slate-800/70 last:border-0">
                    <span className="font-mono text-slate-300">{row.name}</span>
                    <span className="font-mono tabular-nums text-cyan-400">{row.count}</span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-white">Approval Statistics</h3>
              {(data.approvalBreakdown || []).length === 0 ? (
                <p className="text-slate-400">No approval requests recorded.</p>
              ) : (
                (data.approvalBreakdown || []).map((row) => (
                  <div key={row.name} className="flex justify-between py-1.5 border-b border-slate-800/70 last:border-0">
                    <span className="font-mono text-slate-300">{row.name}</span>
                    <span className="font-mono tabular-nums text-amber-300">{row.count}</span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-white">Verification Results</h3>
              {(data.verificationBreakdown || []).length === 0 ? (
                <p className="text-slate-400">No simulated verifications recorded.</p>
              ) : (
                (data.verificationBreakdown || []).map((row) => (
                  <div key={row.name} className="flex justify-between py-1.5 border-b border-slate-800/70 last:border-0">
                    <span className="font-mono text-slate-300">{row.name}</span>
                    <span className="font-mono tabular-nums text-emerald-400">{row.count}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#0B1220] p-5">
              <h3 className="text-sm font-semibold text-white mb-3">Most Frequently Affected Services</h3>
              <div className="divide-y divide-slate-800/80 text-xs">
                {data.recurringServices.map((s) => (
                  <div key={s.service} className="py-2.5 flex items-center justify-between">
                    <span className="font-mono text-slate-200">{s.service}</span>
                    <span className="font-mono tabular-nums text-cyan-400">{s.count} incident(s)</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-[#0B1220] p-5 overflow-x-auto">
              <h3 className="text-sm font-semibold text-white mb-3">Simulated Incident Dataset</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-2 pr-3">ID</th>
                    <th className="py-2 pr-3">Service</th>
                    <th className="py-2 pr-3">Title</th>
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.incidents.map((inc) => (
                    <tr key={inc.id}>
                      <td className="py-2 pr-3 font-mono text-cyan-400 whitespace-nowrap">{inc.id}</td>
                      <td className="py-2 pr-3 font-mono text-slate-300 whitespace-nowrap">{inc.affectedService}</td>
                      <td className="py-2 pr-3 text-slate-200">{inc.title}</td>
                      <td className={`py-2 pr-3 font-medium ${severityTextClass(inc.severity)}`}>{inc.severity}</td>
                      <td className={`py-2 pr-3 font-medium ${statusTextClass(inc.status)}`}>{statusLabel(inc.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
