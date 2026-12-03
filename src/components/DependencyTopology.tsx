import { ArrowRight, Database, Globe, Server, ShieldAlert, User, Cpu } from 'lucide-react';
import { useState } from 'react';
import type { InvestigationReport } from '../types/nexus';

interface DependencyTopologyProps {
  report: InvestigationReport;
  affectedService: string;
}

type NodeName = 'User' | 'Application' | 'API' | 'Database' | 'Infrastructure';

const NODES: {
  name: NodeName;
  role: string;
  icon: typeof User;
}[] = [
  { name: 'User', role: 'Client / Ingress Edge', icon: Globe },
  { name: 'Application', role: 'Web & Worker Tier', icon: Cpu },
  { name: 'API', role: 'Service & Gateway', icon: Server },
  { name: 'Database', role: 'Primary / Replica Store', icon: Database },
  { name: 'Infrastructure', role: 'Compute / Network Host', icon: ShieldAlert },
];

export function DependencyTopology({ report, affectedService }: DependencyTopologyProps) {
  const [selectedNode, setSelectedNode] = useState<NodeName>('Application');

  const statusMeta = (status: InvestigationReport['componentProofStatus'][NodeName]) => {
    switch (status) {
      case 'VERIFIED_IMPACTED':
        return {
          label: 'Evidence Implicates',
          border: 'border-rose-500/60 bg-rose-500/10',
          text: 'text-rose-300',
        };
      case 'SUSPECTED_UNVERIFIED':
        return {
          label: 'Suspected (Unproven)',
          border: 'border-amber-500/50 bg-amber-500/10',
          text: 'text-amber-300',
        };
      case 'NO_EVIDENCE':
        return {
          label: 'No Diagnostic Proof',
          border: 'border-slate-700/80 bg-[#0B1222]',
          text: 'text-slate-400',
        };
    }
  };

  const selectedStatus = report?.componentProofStatus?.[selectedNode] || 'NO_EVIDENCE';
  const matchingHypotheses = (report?.hypotheses || []).filter((h) =>
    Array.isArray(h.affectedComponents) && h.affectedComponents.includes(selectedNode)
  );

  return (
    <div className="rounded-xl border border-slate-800 bg-[#101A2E] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Interactive Service Dependency Map</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Target service: <span className="font-mono text-slate-200">{affectedService}</span> · Components are marked
            only where supplied diagnostic evidence provides proof.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-400">
          <span className="text-rose-300">Red: Implicated by evidence</span>
          <span className="text-amber-300">Amber: Suspected</span>
          <span className="text-slate-400">Slate: No proof</span>
        </div>
      </div>

      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2 overflow-x-auto pb-1">
        {NODES.map((node, index) => {
          const Icon = node.icon;
          const proof = report?.componentProofStatus?.[node.name] || 'NO_EVIDENCE';
          const meta = statusMeta(proof);
          const isSelected = selectedNode === node.name;
          return (
            <div key={node.name} className="flex items-center gap-2 flex-1 min-w-[140px]">
              <button
                type="button"
                onClick={() => setSelectedNode(node.name)}
                className={`w-full text-left rounded-lg border p-3 transition-colors ${meta.border} ${
                  isSelected ? 'ring-2 ring-cyan-400/70' : 'hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{node.name}</span>
                  <Icon className={`w-4 h-4 shrink-0 ${meta.text}`} />
                </div>
                <p className="text-[11px] text-slate-400 mt-1 truncate">{node.role}</p>
                <p className={`text-[11px] font-medium mt-2 ${meta.text}`}>{meta.label}</p>
              </button>
              {index < NODES.length - 1 && (
                <ArrowRight className="w-4 h-4 text-slate-600 shrink-0 hidden md:block" aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-slate-800 bg-[#0B1222] p-4 text-xs space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-200">{selectedNode} Layer Inspection</span>
          <span className={`font-medium ${statusMeta(selectedStatus).text}`}>{statusMeta(selectedStatus).label}</span>
        </div>
        {selectedStatus === 'NO_EVIDENCE' ? (
          <p className="text-slate-400">
            Supplied diagnostic evidence does not prove failure or degradation at the {selectedNode} layer. Collect
            layer-specific telemetry before assuming impact.
          </p>
        ) : matchingHypotheses.length > 0 ? (
          <div className="space-y-1.5">
            {matchingHypotheses.map((h) => (
              <p key={h.id} className="text-slate-300">
                <span className="font-mono text-cyan-400">{h.id}</span>: {h.title} — {h.confidenceRationale}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-slate-300">
            Flagged as {selectedStatus === 'VERIFIED_IMPACTED' ? 'impacted' : 'suspected'} in the overall report,
            though isolated component metrics remain limited.
          </p>
        )}
      </div>
    </div>
  );
}
