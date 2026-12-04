import {
  Activity,
  Archive,
  Award,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  CheckSquare,
  FileText,
  FlaskConical,
  GitBranch,
  History,
  Inbox,
  LayoutDashboard,
  Network,
  PlugZap,
  Server,
  Settings,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Ticket,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { NavTab } from '../types/nav';

export type NavSectionId =
  | 'operations-overview'
  | 'lab-triage'
  | 'ai-intelligence'
  | 'recovery-governance'
  | 'insights-integration';

export interface NavItemConfig {
  id: NavTab;
  label: string;
  path: string;
  sectionId: NavSectionId | 'auxiliary';
  sectionLabel: string;
  icon: LucideIcon;
  available: boolean;
  description: string;
  keywords: string[];
  aliases?: string[];
  isAiSurface?: boolean;
}

export interface NavSectionConfig {
  id: NavSectionId;
  label: string;
  items: NavItemConfig[];
}

export const NAVIGATION_SECTIONS: NavSectionConfig[] = [
  {
    id: 'operations-overview',
    label: 'OPERATIONS OVERVIEW',
    items: [
      {
        id: 'overview',
        label: 'Command Center',
        path: '/',
        aliases: ['/overview', '/command-center'],
        sectionId: 'operations-overview',
        sectionLabel: 'Operations Overview',
        icon: LayoutDashboard,
        available: true,
        description: 'Executive enterprise health, active incident radar, and KPI command navigation.',
        keywords: ['dashboard', 'home', 'kpi', 'summary', 'command'],
      },
      {
        id: 'live',
        label: 'Live Operations',
        path: '/live-operations',
        aliases: ['/live'],
        sectionId: 'operations-overview',
        sectionLabel: 'Operations Overview',
        icon: Activity,
        available: true,
        description: 'Synthetic live telemetry matrix and environment state simulator.',
        keywords: ['telemetry', 'stream', 'normal', 'incident', 'recovered'],
      },
      {
        id: 'qbite-infra',
        label: 'QBite Infrastructure',
        path: '/qbite-infrastructure',
        aliases: ['/qbite-infra', '/infrastructure'],
        sectionId: 'operations-overview',
        sectionLabel: 'Operations Overview',
        icon: Server,
        available: true,
        description: 'QBite virtual services, Student/Kitchen/Admin personas, and workflows.',
        keywords: ['qbite', 'services', 'workflows', 'healthy', 'cafe'],
      },
      {
        id: 'topology',
        label: 'Service Dependency Map',
        path: '/service-dependency-map',
        aliases: ['/topology', '/dependency-map'],
        sectionId: 'operations-overview',
        sectionLabel: 'Operations Overview',
        icon: Network,
        available: true,
        description: 'Interactive call graph and cascading failure blast-radius map.',
        keywords: ['graph', 'map', 'degraded', 'dependencies', 'topology'],
      },
    ],
  },
  {
    id: 'lab-triage',
    label: 'LAB & TRIAGE',
    items: [
      {
        id: 'inbox',
        label: 'Incident Inbox',
        path: '/incident-inbox',
        aliases: ['/inbox'],
        sectionId: 'lab-triage',
        sectionLabel: 'Lab & Triage',
        icon: Inbox,
        available: true,
        description: 'Centralized incoming incidents, synthetic alerts, and ticket intake.',
        keywords: ['alerts', 'queue', 'intake', 'triage', 'create ticket'],
      },
      {
        id: 'triage',
        label: 'AI Triage Center',
        path: '/ai-triage-center',
        aliases: ['/triage', '/ai-triage'],
        sectionId: 'lab-triage',
        sectionLabel: 'Lab & Triage',
        icon: Sparkles,
        available: true,
        isAiSurface: true,
        description: 'Automated issue classification, SLA priority scoring, and business impact.',
        keywords: ['classify', 'priority', 'confidence', 'auto-triage'],
      },
      {
        id: 'scenarios',
        label: 'Incident Injection Lab',
        path: '/incident-injection-lab',
        aliases: ['/scenarios', '/injection-lab'],
        sectionId: 'lab-triage',
        sectionLabel: 'Lab & Triage',
        icon: FlaskConical,
        available: true,
        description: 'Inject synthetic QBite outages and run benchmark failure scenarios.',
        keywords: ['fault', 'inject', 'lab', 'simulate', 'reset'],
      },
      {
        id: 'incidents',
        label: 'Incident Explorer',
        path: '/incident-explorer',
        aliases: ['/incidents'],
        sectionId: 'lab-triage',
        sectionLabel: 'Lab & Triage',
        icon: ShieldAlert,
        available: true,
        description: 'Search, filter, create custom incidents, and inspect full incident bundles.',
        keywords: ['explorer', 'critical', 'filter', 'builder', 'notes'],
      },
    ],
  },
  {
    id: 'ai-intelligence',
    label: 'AI INTELLIGENCE',
    items: [
      {
        id: 'investigation',
        label: 'AI Investigation',
        path: '/ai-investigation',
        aliases: ['/investigation'],
        sectionId: 'ai-intelligence',
        sectionLabel: 'AI Intelligence',
        icon: Brain,
        available: true,
        isAiSurface: true,
        description: '9-stage evidence-grounded investigation, facts vs gaps, and runbook matching.',
        keywords: ['9-stage', 'gemini', 'evidence', 'diagnostics', 'hypotheses'],
      },
      {
        id: 'root-cause',
        label: 'Root-Cause Intelligence',
        path: '/root-cause-intelligence',
        aliases: ['/root-cause'],
        sectionId: 'ai-intelligence',
        sectionLabel: 'AI Intelligence',
        icon: GitBranch,
        available: true,
        isAiSurface: true,
        description: 'Causal reasoning chain, ranked hypotheses, and cascading risk analysis.',
        keywords: ['rca', 'causal', 'hypotheses', 'correlation'],
      },
      {
        id: 'copilot',
        label: 'NEXUS AI Copilot',
        path: '/copilot',
        aliases: ['/ai-copilot'],
        sectionId: 'ai-intelligence',
        sectionLabel: 'AI Intelligence',
        icon: Bot,
        available: true,
        isAiSurface: true,
        description: 'Evidence-grounded read-only operations advisor for active incidents.',
        keywords: ['assistant', 'advisor', 'qa', 'copilot'],
      },
    ],
  },
  {
    id: 'recovery-governance',
    label: 'RECOVERY & GOVERNANCE',
    items: [
      {
        id: 'runbooks',
        label: 'Runbook Library',
        path: '/runbook-library',
        aliases: ['/runbooks'],
        sectionId: 'recovery-governance',
        sectionLabel: 'Recovery & Governance',
        icon: BookOpen,
        available: true,
        description: 'Standardized RB-001 to RB-009+ recovery playbooks and admin editor.',
        keywords: ['playbooks', 'rb-001', 'procedures', 'preconditions'],
      },
      {
        id: 'recovery',
        label: 'Runbook Execution',
        path: '/runbook-execution',
        aliases: ['/recovery', '/recovery-center'],
        sectionId: 'recovery-governance',
        sectionLabel: 'Recovery & Governance',
        icon: Wrench,
        available: true,
        description: 'Approval-gated recovery plans, simulated step execution, and verification.',
        keywords: ['execute', 'remediation', 'rollback', 'retry', 'verification'],
      },
      {
        id: 'approvals',
        label: 'Approval Center',
        path: '/approval-center',
        aliases: ['/approvals'],
        sectionId: 'recovery-governance',
        sectionLabel: 'Recovery & Governance',
        icon: CheckSquare,
        available: true,
        description: 'Human-in-the-loop sign-off queue with SHA-256 plan integrity verification.',
        keywords: ['approve', 'reject', 'evidence', 'sign-off', 'guardrail'],
      },
      {
        id: 'tickets',
        label: 'IT Tickets',
        path: '/it-tickets',
        aliases: ['/tickets'],
        sectionId: 'recovery-governance',
        sectionLabel: 'Recovery & Governance',
        icon: Ticket,
        available: true,
        description: 'Operational IT service tickets with verification-gated closure.',
        keywords: ['service desk', 'sla', 'escalate', 'reopen', 'ticket'],
      },
      {
        id: 'audit',
        label: 'Audit & Timeline',
        path: '/audit-timeline',
        aliases: ['/audit', '/audit-logs'],
        sectionId: 'recovery-governance',
        sectionLabel: 'Recovery & Governance',
        icon: History,
        available: true,
        description: 'Immutable append-only lifecycle audit log and event filters.',
        keywords: ['timeline', 'compliance', 'events', 'immutable'],
      },
    ],
  },
  {
    id: 'insights-integration',
    label: 'INSIGHTS & INTEGRATION',
    items: [
      {
        id: 'scorecard',
        label: 'Demo Scorecard',
        path: '/demo-scorecard',
        aliases: ['/scorecard'],
        sectionId: 'insights-integration',
        sectionLabel: 'Insights & Integration',
        icon: Award,
        available: true,
        description: 'PS 2.1 autonomous operations metrics and runbook coverage distribution.',
        keywords: ['kpi', 'metrics', 'scorecard', 'coverage'],
      },
      {
        id: 'analytics',
        label: 'Intelligence Analytics',
        path: '/intelligence-analytics',
        aliases: ['/analytics'],
        sectionId: 'insights-integration',
        sectionLabel: 'Insights & Integration',
        icon: BarChart3,
        available: true,
        description: 'MTTA, MTTR, severity trends, approval turnaround, and CSV export.',
        keywords: ['charts', 'mttr', 'mtta', 'csv', 'export'],
      },
      {
        id: 'history',
        label: 'Incident History',
        path: '/incident-history',
        aliases: ['/history'],
        sectionId: 'insights-integration',
        sectionLabel: 'Insights & Integration',
        icon: Archive,
        available: true,
        description: 'Historical QBite and legacy benchmark resolution knowledge archive.',
        keywords: ['archive', 'resolved', 'past incidents', 'knowledge'],
      },
      {
        id: 'integration',
        label: 'QBite Integration',
        path: '/qbite-integration',
        aliases: ['/integration'],
        sectionId: 'insights-integration',
        sectionLabel: 'Insights & Integration',
        icon: PlugZap,
        available: true,
        description: 'Layered QBite connector readiness, permissions, and adapter self-test.',
        keywords: ['connector', 'firebase', 'api', 'readiness', 'adapter'],
      },
      {
        id: 'settings',
        label: 'Simulation Settings',
        path: '/simulation-settings',
        aliases: ['/settings'],
        sectionId: 'insights-integration',
        sectionLabel: 'Insights & Integration',
        icon: Settings,
        available: true,
        description: 'Operator identity switcher, scenario resets, and safeguard configuration.',
        keywords: ['preferences', 'reset', 'operator', 'simulation', 'config'],
      },
    ],
  },
];

export const AUXILIARY_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'logs',
    label: 'Log Intelligence',
    path: '/logs',
    sectionId: 'auxiliary',
    sectionLabel: 'Diagnostics',
    icon: FileText,
    available: true,
    description: 'Raw diagnostic log intake, prompt-injection neutralization, and pattern extraction.',
    keywords: ['logs', 'upload', 'raw', 'patterns'],
  },
  {
    id: 'health',
    label: 'System Diagnostics',
    path: '/system-health',
    aliases: ['/health'],
    sectionId: 'auxiliary',
    sectionLabel: 'Diagnostics',
    icon: Stethoscope,
    available: true,
    description: 'Live API, persistence adapter, Gemini server key, and runtime health probes.',
    keywords: ['health', 'diagnostics', 'gemini', 'api', 'database'],
  },
];

export const SIDEBAR_NAV_ITEMS: NavItemConfig[] = NAVIGATION_SECTIONS.flatMap((section) => section.items);
export const ALL_NAV_ITEMS: NavItemConfig[] = [...SIDEBAR_NAV_ITEMS, ...AUXILIARY_NAV_ITEMS];

export function normalizeRoutePath(pathname: string): string {
  const withoutQuery = pathname.split('?')[0].split('#')[0].trim();
  if (!withoutQuery || withoutQuery === '/') return '/';
  const clean = withoutQuery.replace(/\/+$/, '');
  return clean.startsWith('/') ? clean.toLowerCase() : `/${clean.toLowerCase()}`;
}

export function getNavItemById(id: NavTab): NavItemConfig {
  return ALL_NAV_ITEMS.find((item) => item.id === id) || ALL_NAV_ITEMS[0];
}

export function getPathForTab(id: NavTab): string {
  return getNavItemById(id).path;
}

export type RouteResolution =
  | { matched: true; item: NavItemConfig; canonicalRedirect: boolean }
  | { matched: false; pathname: string };

export function resolveRouteFromPath(pathname: string): RouteResolution {
  const normalized = normalizeRoutePath(pathname);
  for (const item of ALL_NAV_ITEMS) {
    if (item.path === normalized) {
      return { matched: true, item, canonicalRedirect: false };
    }
    if (item.aliases?.includes(normalized)) {
      return { matched: true, item, canonicalRedirect: true };
    }
  }
  return { matched: false, pathname: normalized };
}
