import { AlertTriangle, Bot, Send, Shield, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { nexusApi } from '../services/api';
import type { CopilotResponse } from '../types/nexus';

interface CopilotPanelProps {
  incidentId: string;
  hasReport: boolean;
}

const SUGGESTED_QUESTIONS = [
  'What is happening in QBite?',
  'Which service is currently failing?',
  'What is our most critical incident?',
  'Why are orders failing?',
  'What is the current infrastructure health?',
  'Which incidents are awaiting approval?',
  'Which runbook is recommended and are preconditions satisfied?',
  'Has recovery been verified?',
  'What evidence is missing to confirm root cause?',
];

export function CopilotPanel({ incidentId, hasReport }: CopilotPanelProps) {
  const { isDemoMode } = useOperatingMode();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyByIncident, setHistoryByIncident] = useState<Record<string, CopilotResponse[]>>({});

  useEffect(() => {
    setError(null);
  }, [incidentId, isDemoMode]);

  const history = historyByIncident[incidentId] || [];

  const submitQuestion = async (q: string, useRuleFallback = isDemoMode) => {
    const clean = q.trim();
    if (clean.length < 3 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await nexusApi.askCopilot(incidentId, clean, useRuleFallback);
      setHistoryByIncident((prev) => ({
        ...prev,
        [incidentId]: [response, ...(prev[incidentId] || [])],
      }));
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copilot request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Bot className="w-4 h-4" />
            <span>
              NEXUS COPILOT ·{' '}
              {isDemoMode ? 'SIMULATED DEMO COPILOT (OFFLINE ENGINE)' : 'MULTI-DOMAIN GROUNDED Q&A'}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Ask questions grounded across <span className="font-mono text-slate-200">{incidentId}</span> metadata, logs,{' '}
            {hasReport ? 'investigation report, ' : ''}QBite 9-service telemetry, runbooks, approvals, and linked IT ticket state.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
          <Shield className="w-3 h-3 text-amber-400" />
          Read-only · Cannot execute actions
        </span>
      </div>

      {/* Suggested Prompts */}
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((sq) => (
          <button
            key={sq}
            type="button"
            disabled={loading}
            onClick={() => {
              setQuestion(sq);
              void submitQuestion(sq, isDemoMode);
            }}
            className="text-left px-2.5 py-1.5 rounded-lg border border-slate-800 bg-[#070B14] hover:border-cyan-500/40 text-[11px] text-slate-300 hover:text-white transition-colors disabled:opacity-50"
          >
            {sq}
          </button>
        ))}
      </div>

      {/* Question Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question, isDemoMode);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={`Ask NEXUS Copilot about ${incidentId} (logs, services, runbooks, ticket)...`}
          className="flex-1 rounded-lg border border-slate-700 bg-[#070B14] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 3}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{loading ? 'Thinking...' : 'Ask'}</span>
        </button>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(question.trim().length >= 3 ? question : SUGGESTED_QUESTIONS[0], true)}
            className="px-2.5 py-1.5 rounded border border-slate-600 bg-[#070B14] hover:bg-slate-800 text-slate-200 text-[11px] whitespace-nowrap shrink-0"
          >
            Run Rule-Based Fallback
          </button>
        </div>
      )}

      {/* Grounded Answers */}
      {history.length > 0 && (
        <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
          {history.map((item, idx) => (
            <div key={`${item.answeredAt}-${idx}`} className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-cyan-300">Q: {item.question}</span>
                <span
                  className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                    item.aiGenerated ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  {item.engineLabel} · {item.modelName}
                </span>
              </div>
              <p className="text-slate-200 leading-relaxed">{item.answer}</p>
              {item.contextDomainsUsed && item.contextDomainsUsed.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono text-slate-400">
                  <span className="text-slate-300">Domains:</span>
                  <span>{item.contextDomainsUsed.join(' · ')}</span>
                </div>
              )}
              {item.evidenceReferences && item.evidenceReferences.length > 0 && (
                <div className="text-[11px] font-mono text-cyan-300/80">
                  <span className="text-slate-400">Refs: </span>
                  {item.evidenceReferences.join(', ')}
                </div>
              )}
              {item.groundedFacts.length > 0 && (
                <div className="pt-1 border-t border-slate-800/80 text-[11px] text-slate-400">
                  <span className="text-slate-300 font-medium">Grounded facts: </span>
                  {item.groundedFacts.join(' · ')}
                </div>
              )}
              {item.missingEvidenceNote && (
                <p className="text-[11px] text-amber-300/90">{item.missingEvidenceNote}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
