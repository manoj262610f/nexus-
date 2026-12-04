import { Compass, Home, Inbox, ShieldAlert } from 'lucide-react';
import type { NavTab } from '../types/nav';

interface NotFoundPageProps {
  requestedPath: string;
  onNavigate: (tab: NavTab) => void;
}

export function NotFoundPage({ requestedPath, onNavigate }: NotFoundPageProps) {
  return (
    <div className="max-w-2xl mx-auto my-8 rounded-xl border border-slate-800 bg-[#0B1220] p-8 space-y-5 text-xs">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-lg border border-amber-500/40 bg-amber-500/10 flex items-center justify-center shrink-0">
          <Compass className="w-5 h-5 text-amber-400" />
        </div>
        <div className="space-y-1">
          <span className="font-mono text-amber-400 uppercase tracking-wider">HTTP 404 · UNKNOWN ROUTE</span>
          <h2 className="text-lg font-semibold text-white">Navigation Destination Not Found</h2>
          <p className="text-slate-400 leading-relaxed">
            No NEXUS AI operations module is registered at{' '}
            <code className="font-mono text-cyan-300 bg-[#070B14] px-1.5 py-0.5 rounded border border-slate-800">
              {requestedPath}
            </code>
            . Select a valid module from the sidebar or return to an active workspace below.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-800">
        <button
          type="button"
          onClick={() => onNavigate('overview')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors"
        >
          <Home className="w-3.5 h-3.5" />
          <span>Go to Command Center</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('inbox')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200 transition-colors"
        >
          <Inbox className="w-3.5 h-3.5 text-cyan-400" />
          <span>Incident Inbox</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('incidents')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200 transition-colors"
        >
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          <span>Incident Explorer</span>
        </button>
      </div>
    </div>
  );
}
