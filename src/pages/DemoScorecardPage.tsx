import { Award, CheckCircle2, Info, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { ScorecardMetrics } from '../types/nexus';

interface DemoScorecardPageProps {
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function DemoScorecardPage({ onToast }: DemoScorecardPageProps) {
  const { isDemoMode } = useOperatingMode();
  const [scorecard, setScorecard] = useState<ScorecardMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  const loadScorecard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await nexusApi.getScorecard();
      setScorecard(res.scorecard);
    } catch (err) {
      onToast('error', 'Failed to load Demo Scorecard', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, onToast]);

  useEffect(() => {
    void loadScorecard();
  }, [loadScorecard]);

  if (loading || !scorecard) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center text-xs text-slate-400">
        Calculating PS 2.1 demonstration scorecard metrics...
      </div>
    );
  }

  const metricCards: { label: string; value: string | number; sub: string; accent: string }[] = [
    {
      label: 'Total Incidents Received',
      value: scorecard.totalIncidentsReceived,
      sub: 'Seeded + imported synthetic alerts & tickets',
      accent: 'text-white',
    },
    {
      label: 'Auto-Classified Incidents',
      value: scorecard.automaticallyClassifiedIncidents,
      sub: 'Processed by AI Triage Center',
      accent: 'text-cyan-400',
    },
    {
      label: 'Correct Runbook Matches',
      value: `${scorecard.correctRunbookMatches} / ${scorecard.evaluatedRunbookCases}`,
      sub: `Matched against predefined ${isDemoMode ? 'RB-001..RB-010' : 'RB-001..RB-009'} library`,
      accent: 'text-violet-400',
    },
    {
      label: 'Approved Recoveries',
      value: scorecard.approvedRecoveries,
      sub: 'Human-approved remediation plans',
      accent: 'text-cyan-300',
    },
    {
      label: 'Successful Recoveries',
      value: scorecard.successfulRecoveries,
      sub: 'Simulated executions completed cleanly',
      accent: 'text-emerald-400',
    },
    {
      label: 'Failed / Blocked Recoveries',
      value: scorecard.failedRecoveries,
      sub: 'Verification failures caught before closure',
      accent: 'text-rose-400',
    },
    {
      label: 'Verified Resolutions',
      value: scorecard.verifiedResolutions,
      sub: 'Passed independent before/after checks',
      accent: 'text-emerald-400',
    },
    {
      label: 'Avg Simulated Triage Time',
      value: `${scorecard.avgSimulatedTriageMinutes} min`,
      sub: 'Synthetic intake to classification delta',
      accent: 'text-cyan-300',
    },
    {
      label: 'Avg Simulated Resolution Time',
      value: `${scorecard.avgSimulatedResolutionMinutes} min`,
      sub: 'Synthetic intake to verified recovery',
      accent: 'text-slate-200',
    },
    {
      label: 'Tickets Awaiting Action',
      value: scorecard.ticketsAwaitingAction,
      sub: 'Open / Investigating / Awaiting Approval',
      accent: 'text-amber-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-200">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">SYNTHETIC / DEMONSTRATION SCORECARD</p>
            <p className="text-amber-200/85 mt-0.5">{scorecard.syntheticBanner}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadScorecard()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-[#0B1220] hover:bg-slate-800 text-amber-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Recalculate</span>
        </button>
      </div>

      {/* Header */}
      <div className="flex items-center gap-2.5">
        <Award className="w-5 h-5 text-cyan-400" />
        <h2 className="text-lg font-semibold text-white">PS 2.1 Autonomous Operations Scorecard</h2>
      </div>

      {/* 10 Scorecard KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {metricCards.map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 space-y-1">
            <span className="text-xs text-slate-400 block">{card.label}</span>
            <span className={`text-2xl font-bold font-mono tabular-nums block ${card.accent}`}>{card.value}</span>
            <span className="text-[11px] text-slate-500 block">{card.sub}</span>
          </div>
        ))}
      </div>

      {/* Charts & Coverage Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Ticket Lifecycle Distribution</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={scorecard.ticketsByStatus} margin={{ top: 8, right: 12, left: 0, bottom: 24 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="status"
                  tick={{ fill: '#94A3B8', fontSize: 10 }}
                  angle={-20}
                  textAnchor="end"
                  interval={0}
                />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B1220',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="count" fill="#22D3EE" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Runbook Library Match Coverage</span>
          </h3>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-mono text-slate-400">
                  <th className="py-2 pr-3">Runbook ID</th>
                  <th className="py-2 pr-3">Runbook Name</th>
                  <th className="py-2 text-right">Matched Tickets</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {scorecard.runbookCoverage.map((row) => (
                  <tr key={row.runbookId}>
                    <td className="py-2 pr-3 font-mono text-cyan-400">{row.runbookId}</td>
                    <td className="py-2 pr-3 text-slate-200">{row.name}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-white">{row.matchedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
