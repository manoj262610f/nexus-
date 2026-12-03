import { ArrowRight, Play, ShieldCheck, Terminal, Building2 } from 'lucide-react';
import { useState } from 'react';

interface EntryScreenProps {
  storageMode: 'CLOUDFLARE_D1' | 'DEMO_ADAPTER';
  geminiConfigured: boolean;
  onEnter: (operatorName: string, startMissionMode: boolean) => void;
}

export function EntryScreen({ storageMode, geminiConfigured, onEnter }: EntryScreenProps) {
  const [operatorName, setOperatorName] = useState('Alex Rivera (Demo SRE Lead)');

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-center px-6 py-12">
      <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-cyan-400 tracking-wide">
            <ShieldCheck className="w-4 h-4" />
            <span>NEXUS MART Synthetic Enterprise Simulation</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{storageMode === 'CLOUDFLARE_D1' ? 'D1 Persistence' : 'Demo Preview Mode'}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
            NEXUS AI
            <span className="block text-lg sm:text-2xl font-medium text-slate-300 mt-2">
              Autonomous Enterprise Operations Intelligence
            </span>
          </h1>

          <p className="text-xs font-mono tracking-widest uppercase text-cyan-400">
            Detect · Understand · Decide · Recover · Verify
          </p>

          <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl">
            Interactive incident intelligence simulation for the fictional online retailer{' '}
            <span className="text-slate-200 font-medium">NEXUS MART</span>. Inspect diagnostic logs, evaluate
            evidence-grounded hypotheses, review risk-gated recovery plans, and verify outcomes across 6 virtual
            services and 5 interactive scenarios.
          </p>

          <div className="rounded-lg border border-slate-800 bg-[#0B1220] p-4 flex items-start gap-3">
            <Building2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-medium text-white">Simulated Enterprise Disclosure</p>
              <p className="text-slate-400">
                All infrastructure nodes, diagnostic logs, telemetry metrics, and recovery executions belong exclusively
                to the simulated NEXUS MART demo environment and do not connect to external live production systems.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
            <div>
              <p className="text-xs font-medium text-slate-400">Evidence Discipline</p>
              <p className="text-sm text-slate-200 mt-1">Separates observed log facts from AI hypotheses</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Human Approval Gate</p>
              <p className="text-sm text-slate-200 mt-1">Plan hash validation &amp; operator sign-off required</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Independent Verify</p>
              <p className="text-sm text-slate-200 mt-1">Post-execution checks validate health transition</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-white">Intelligence Command Centre</h2>
              <p className="text-xs text-slate-400 mt-1">
                Select a demo operator identity to enter Command Center or launch guided hackathon Mission Mode.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="operator-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Demo Operator Identity
                </label>
                <input
                  id="operator-name"
                  type="text"
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                  placeholder="Enter operator name"
                />
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Workspace</span>
                  <span className="font-mono text-cyan-400">NEXUS MART (SIMULATED)</span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Persistence Adapter</span>
                  <span className="font-mono text-slate-200">
                    {storageMode === 'CLOUDFLARE_D1' ? 'Cloudflare D1' : 'Demo Snapshot Adapter'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Gemini Investigation</span>
                  <span className={`font-mono ${geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {geminiConfigured ? 'Configured (Server)' : 'Demo Analyzer Ready'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={() => onEnter(operatorName.trim() || 'Alex Rivera (Demo SRE Lead)', false)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
              >
                <Terminal className="w-4 h-4" />
                <span>Enter Command Center</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onEnter(operatorName.trim() || 'Alex Rivera (Demo SRE Lead)', true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-sm font-medium text-cyan-300 transition-colors"
              >
                <Play className="w-4 h-4" />
                <span>Launch Mission Mode (10-Step Demo)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
