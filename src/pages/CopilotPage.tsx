import { AlertTriangle, Bot, Brain, Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopilotPanel } from '../components/CopilotPanel';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { Incident, IncidentAnalysisData } from '../types/nexus';
import type { NavTab } from '../types/nav';
import { severityTextClass, statusLabel, statusTextClass } from '../utils/format';

interface CopilotPageProps {
  incidents: Incident[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onNavigate: (tab: NavTab, incidentId?: string) => void;
}

export function CopilotPage({
  incidents,
  selectedIncidentId,
  onSelectIncident,
  onNavigate,
}: CopilotPageProps) {
  const { isDemoMode } = useOperatingMode();
  const targetId = selectedIncidentId || incidents[0]?.id || '';
  const [analysis, setAnalysis] = useState<IncidentAnalysisData | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  useEffect(() => {
    if (!targetId) {
      setAnalysis(null);
      setAnalysisError(null);
      return;
    }
    let active = true;
    setAnalysisError(null);
    nexusApi
      .getAnalysis(targetId)
      .then((res) => {
        if (!active) return;
        setAnalysis(res);
      })
      .catch((err) => {
        if (!active) return;
        setAnalysis(null);
        setAnalysisError(
          err instanceof Error ? err.message : `Failed to load diagnostic context for ${targetId}.`
        );
      });
    return () => {
      active = false;
    };
  }, [targetId, isDemoMode]);

  const activeIncident = analysis?.incident || incidents.find((i) => i.id === targetId) || null;
  const hasReport = Boolean(analysis?.latestInvestigation?.report);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-violet-400">
            <Bot className="w-4 h-4" />
            <span>NEXUS AI COPILOT · READ-ONLY OPERATIONS ADVISOR</span>
          </div>
          <h2 className="text-lg font-semibold text-white">Evidence-Grounded Incident Copilot</h2>
          <p className="text-xs text-slate-400">
            Query diagnostic facts, missing evidence, QBite workflow impact, and recovery rationale without triggering live actions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            value={targetId}
            disabled={incidents.length === 0}
            onChange={(e) => onSelectIncident(e.target.value)}
            aria-label="Select Copilot Incident Context"
            className="rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-slate-100 disabled:opacity-50"
          >
            {incidents.length === 0 ? (
              <option value="">{isDemoMode ? 'No active incidents in Demo Store' : 'No active incidents in Firestore'}</option>
            ) : (
              incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} [{inc.affectedService}] — {inc.title.slice(0, 44)}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            disabled={!targetId}
            onClick={() => targetId && onNavigate('investigation', targetId)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-200 disabled:opacity-50"
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Open Full Investigation</span>
          </button>
        </div>
      </div>

      {activeIncident && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="text-slate-500 block">Selected Incident</span>
            <span className="font-mono text-cyan-400 font-semibold">{activeIncident.id}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Affected Service</span>
            <span className="font-mono text-white">{activeIncident.affectedService}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Severity / Status</span>
            <span className={severityTextClass(activeIncident.severity)}>{activeIncident.severity}</span>
            <span className="text-slate-600 mx-1">·</span>
            <span className={statusTextClass(activeIncident.status)}>{statusLabel(activeIncident.status)}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Grounding Source</span>
            <span className="inline-flex items-center gap-1 text-emerald-400 font-mono">
              <Shield className="w-3 h-3" />
              {hasReport ? '9-Stage Report + Logs' : 'Metadata + Logs Only'}
            </span>
          </div>
        </div>
      )}

      {analysisError && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Incident Evidence Context Unavailable</p>
            <p className="text-amber-200/85 mt-0.5">{analysisError}</p>
          </div>
        </div>
      )}

      {!targetId ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-10 text-center space-y-3">
          <Bot className="w-8 h-8 text-violet-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">No Incident Selected for Copilot Grounding</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Create an incident in Incident Explorer or inject a QBite scenario in the Injection Lab to start querying evidence.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('incidents')}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
            >
              Open Incident Explorer
            </button>
            <button
              type="button"
              onClick={() => onNavigate('scenarios')}
              className="px-4 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-xs text-slate-200"
            >
              Open Injection Lab
            </button>
          </div>
        </div>
      ) : (
        <CopilotPanel incidentId={targetId} hasReport={hasReport} />
      )}
    </div>
  );
}
