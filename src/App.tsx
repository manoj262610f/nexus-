/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Bell,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FlaskConical,
  LogIn,
  LogOut,
  Menu,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Search,
  Ticket as TicketIcon,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveEffectiveAiDiagnostics } from './components/AiDiagnosticsPanel';
import { CloudWatchlistDrawer } from './components/CloudWatchlistDrawer';
import { EntryScreen } from './components/EntryScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MissionModeView } from './components/MissionModeView';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { useOperatingMode } from './context/OperatingModeContext';
import { demoStore } from './demo/demoStore';
import { formatFirebaseAuthError } from './firebase/authError';
import { useFirebase } from './firebase/FirebaseProvider';
import { subscribeNexusRealtime } from './firebase/nexusRealtimeService';
import {
  ALL_NAV_ITEMS,
  NAVIGATION_SECTIONS,
  getNavItemById,
  getPathForTab,
  resolveRouteFromPath,
  type NavSectionId,
} from './config/navigation';
import { AITriagePage } from './pages/AITriagePage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { CopilotPage } from './pages/CopilotPage';
import { DemoScorecardPage } from './pages/DemoScorecardPage';
import { IncidentHistoryPage } from './pages/IncidentHistoryPage';
import { IncidentInboxPage } from './pages/IncidentInboxPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { InfrastructureMapPage } from './pages/InfrastructureMapPage';
import { InvestigationPage } from './pages/InvestigationPage';
import { LiveOperationsPage } from './pages/LiveOperationsPage';
import { LogsPage } from './pages/LogsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';
import { QBiteInfrastructurePage } from './pages/QBiteInfrastructurePage';
import { QBiteIntegrationPage } from './pages/QBiteIntegrationPage';
import { RecoveryCenterPage } from './pages/RecoveryCenterPage';
import { RootCausePage } from './pages/RootCausePage';
import { RunbookLibraryPage } from './pages/RunbookLibraryPage';
import { ScenarioLabPage } from './pages/ScenarioLabPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { TicketsPage } from './pages/TicketsPage';
import { nexusApi } from './services/api';
import {
  buildUnauthenticatedLiveIssue,
  classifyLiveConnectionIssue,
  type LiveConnectionIssue,
} from './services/apiTransport';
import type { NavNavigateOptions, NavTab } from './types/nav';
import type {
  AiDiagnosticsReport,
  AuditLogRecord,
  DashboardSummary,
  EnterpriseSnapshot,
  HealthCheckReport,
  ITTicket,
  Incident,
} from './types/nexus';

const DEMO_OPERATORS = [
  'Alex Rivera (Demo SRE Lead)',
  'Priya Nair (Demo Incident Commander)',
  'Jordan Vance (Demo Platform Engineer)',
];

const SESSION_ENTERED_KEY = 'nexus_session_entered';
const SESSION_OPERATOR_KEY = 'nexus_session_operator';

function readInitialRouteState(): {
  tab: NavTab;
  unknownPath: string | null;
  autoEnter: boolean;
} {
  if (typeof window === 'undefined') {
    return { tab: 'overview', unknownPath: null, autoEnter: false };
  }
  const pathname = window.location.pathname || '/';
  const resolved = resolveRouteFromPath(pathname);
  const storedEntered = (() => {
    try {
      return window.sessionStorage.getItem(SESSION_ENTERED_KEY) === 'true';
    } catch {
      return false;
    }
  })();

  if (resolved.matched) {
    if (resolved.canonicalRedirect) {
      window.history.replaceState({ tab: resolved.item.id }, '', resolved.item.path);
    }
    return {
      tab: resolved.item.id,
      unknownPath: null,
      autoEnter: storedEntered || resolved.item.path !== '/',
    };
  }

  return {
    tab: 'overview',
    unknownPath: resolved.pathname,
    autoEnter: true,
  };
}

export default function App() {
  const initialRoute = useMemo(() => readInitialRouteState(), []);
  const { user, authReady, metadata, watchlist, clearSyncError, signInWithGoogle, signOutUser } = useFirebase();
  const { mode, setMode, isDemoMode, simulationRunning, toggleSimulationRunning } = useOperatingMode();

  const [entered, setEntered] = useState<boolean>(initialRoute.autoEnter);
  const [operatorName, setOperatorName] = useState<string>(() => {
    if (typeof window === 'undefined') return DEMO_OPERATORS[0];
    try {
      return window.sessionStorage.getItem(SESSION_OPERATOR_KEY) || DEMO_OPERATORS[0];
    } catch {
      return DEMO_OPERATORS[0];
    }
  });
  const [missionModeOpen, setMissionModeOpen] = useState(false);
  const [watchlistOpen, setWatchlistOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>(initialRoute.tab);
  const [unknownRoutePath, setUnknownRoutePath] = useState<string | null>(initialRoute.unknownPath);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [explorerSeverityFilter, setExplorerSeverityFilter] = useState<string>('ALL');
  const [explorerCategoryFilter, setExplorerCategoryFilter] = useState<string>('ALL');
  const [explorerStatusFilter, setExplorerStatusFilter] = useState<string>('ALL');

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<NavSectionId, boolean>>({
    'operations-overview': false,
    'lab-triage': false,
    'ai-intelligence': false,
    'recovery-governance': false,
    'insights-integration': false,
  });
  const [navSearch, setNavSearch] = useState('');
  const [routeTransitioning, setRouteTransitioning] = useState(false);
  const transitionTimerRef = useRef<number | null>(null);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [health, setHealth] = useState<HealthCheckReport | null>(null);
  const [enterprise, setEnterprise] = useState<EnterpriseSnapshot | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [tickets, setTickets] = useState<ITTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [liveConnectionIssue, setLiveConnectionIssue] = useState<LiveConnectionIssue | null>(null);
  const [authBannerError, setAuthBannerError] = useState<string | null>(null);

  const [globalSearch, setGlobalSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Incident[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [operatorMenuOpen, setOperatorMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (type: ToastMessage['type'], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    []
  );

  const refreshShellData = useCallback(async () => {
    let latestHealth: HealthCheckReport | null = null;
    try {
      latestHealth = await nexusApi.getHealth();
      setHealth(latestHealth);
    } catch {
      // Health fetch error will be surfaced by main refresh below if needed
    }

    if (!isDemoMode && authReady && !user) {
      setSummary(null);
      setEnterprise(null);
      setAuditLogs([]);
      setIncidents([]);
      setTickets([]);
      setLiveConnectionIssue(buildUnauthenticatedLiveIssue(latestHealth));
      setLoading(false);
      return;
    }

    try {
      const [sumRes, entRes, auditRes, incRes, ticketRes] = await Promise.all([
        nexusApi.getDashboardSummary(),
        nexusApi.getEnterprise(),
        nexusApi.listAuditLogs(),
        nexusApi.listIncidents(),
        nexusApi.listTickets(),
      ]);
      setSummary(sumRes);
      setEnterprise(entRes.enterprise);
      setAuditLogs(auditRes.auditLogs);
      setIncidents(incRes.incidents);
      setTickets(ticketRes.tickets);
      setLiveConnectionIssue(null);
    } catch (err) {
      if (isDemoMode) {
        pushToast('error', 'Failed to refresh demo simulation state', err instanceof Error ? err.message : undefined);
      } else {
        const classified = classifyLiveConnectionIssue({
          err,
          health: latestHealth,
          userEmail: user?.email,
          emailVerified: user?.emailVerified,
        });
        if (classified) {
          setLiveConnectionIssue(classified);
        } else {
          pushToast('error', 'Failed to refresh live data', err instanceof Error ? err.message : undefined);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, authReady, user, pushToast]);

  useEffect(() => {
    if (isDemoMode) {
      setLiveConnectionIssue(null);
    }
    if (!isDemoMode && !authReady) return;
    setLoading(true);
    void refreshShellData();
  }, [isDemoMode, mode, authReady, user?.uid, user?.emailVerified, refreshShellData]);

  useEffect(() => {
    if (!isDemoMode || !entered || !simulationRunning) return;
    const timer = window.setInterval(() => {
      demoStore.stepTick();
      void refreshShellData();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [isDemoMode, entered, simulationRunning, refreshShellData]);

  useEffect(() => {
    if (incidents.length === 0) {
      if (selectedIncidentId !== null) {
        setSelectedIncidentId(null);
      }
      return;
    }
    if (!selectedIncidentId || !incidents.some((inc) => inc.id === selectedIncidentId)) {
      setSelectedIncidentId(incidents[0].id);
    }
  }, [incidents, selectedIncidentId]);

  useEffect(() => {
    if (isDemoMode || !entered || !authReady || !user || !user.emailVerified) {
      return;
    }
    let debounceTimer: number | null = null;
    const unsub = subscribeNexusRealtime({
      onIncidents: (liveIncidents) => setIncidents(liveIncidents),
      onTickets: (liveTickets) => setTickets(liveTickets),
      onAuditLogs: (liveAuditLogs) => setAuditLogs(liveAuditLogs),
      onAnyChange: () => {
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
        }
        debounceTimer = window.setTimeout(() => {
          void refreshShellData();
        }, 400);
      },
      onError: () => {
        // Non-admin or transient snapshot permission errors fall back cleanly to API polling/refresh
      },
    });
    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      unsub();
    };
  }, [isDemoMode, entered, authReady, user, refreshShellData]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_OPERATOR_KEY, operatorName);
    } catch {
      // Ignore restricted storage contexts
    }
  }, [operatorName]);

  useEffect(() => {
    if (user?.displayName) {
      setOperatorName(user.displayName);
    }
  }, [user?.displayName]);

  // Keep document.title synchronized with the active module or 404 route
  const activeNavItem = useMemo(() => getNavItemById(activeTab), [activeTab]);
  const activeNavTitle = unknownRoutePath ? 'Page Not Found' : activeNavItem.label;

  useEffect(() => {
    if (!entered) {
      document.title = 'NEXUS AI — Autonomous Enterprise Operations Intelligence';
      return;
    }
    document.title = `${activeNavTitle} — NEXUS AI`;
  }, [entered, activeNavTitle]);

  // Listen to browser Back / Forward navigation without resetting shared app data
  useEffect(() => {
    const onPopState = () => {
      const resolved = resolveRouteFromPath(window.location.pathname || '/');
      if (resolved.matched) {
        setUnknownRoutePath(null);
        setActiveTab(resolved.item.id);
      } else {
        setUnknownRoutePath(resolved.pathname);
      }
      setMobileMenuOpen(false);
      setNotificationsOpen(false);
      setOperatorMenuOpen(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const q = globalSearch.trim();
    if (!q || (!isDemoMode && !user)) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      nexusApi
        .listIncidents({ search: q })
        .then((res) => setSearchResults(res.incidents.slice(0, 5)))
        .catch(() => setSearchResults([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [globalSearch, isDemoMode, user]);

  const triggerTransitionFeedback = useCallback(() => {
    setRouteTransitioning(true);
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = window.setTimeout(() => {
      setRouteTransitioning(false);
    }, 160);
  }, []);

  const handleNavigate = useCallback(
    (tab: NavTab, incidentId?: string, options?: NavNavigateOptions) => {
      if (incidentId) {
        setSelectedIncidentId(incidentId);
        const matchingTicket = tickets.find((t) => t.incidentId === incidentId);
        if (matchingTicket && !options?.ticketId) {
          setSelectedTicketId(matchingTicket.id);
        }
      }
      if (options?.ticketId) {
        setSelectedTicketId(options.ticketId);
      }
      if (options?.severityFilter !== undefined) {
        setExplorerSeverityFilter(options.severityFilter);
      } else if (tab === 'incidents' && !incidentId) {
        setExplorerSeverityFilter('ALL');
      }
      if (options?.categoryFilter !== undefined) {
        setExplorerCategoryFilter(options.categoryFilter);
      } else if (tab === 'incidents' && !incidentId) {
        setExplorerCategoryFilter('ALL');
      }
      if (options?.statusFilter !== undefined) {
        setExplorerStatusFilter(options.statusFilter);
      } else if (tab === 'incidents' && !incidentId) {
        setExplorerStatusFilter('ALL');
      }

      const targetPath = getPathForTab(tab);
      if (window.location.pathname !== targetPath || unknownRoutePath !== null) {
        window.history.pushState({ tab }, '', targetPath);
      }
      setUnknownRoutePath(null);
      setActiveTab(tab);
      setMobileMenuOpen(false);
      setNotificationsOpen(false);
      setOperatorMenuOpen(false);
      triggerTransitionFeedback();
    },
    [tickets, unknownRoutePath, triggerTransitionFeedback]
  );

  const handleLaunchMissionMode = useCallback((incidentId?: string) => {
    if (incidentId) setSelectedIncidentId(incidentId);
    setMissionModeOpen(true);
    setMobileMenuOpen(false);
    setNotificationsOpen(false);
    setOperatorMenuOpen(false);
  }, []);

  const toggleSection = (sectionId: NavSectionId) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionId]: !prev[sectionId] }));
  };

  const filteredSections = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return NAVIGATION_SECTIONS;
    return NAVIGATION_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.keywords.some((kw) => kw.includes(q))
      ),
    })).filter((sec) => sec.items.length > 0);
  }, [navSearch]);

  const handleReturnToEntry = () => {
    try {
      window.sessionStorage.removeItem(SESSION_ENTERED_KEY);
    } catch {
      // Ignore storage failures
    }
    setEntered(false);
  };

  const handleAiDiagnosticsUpdated = useCallback(
    (aiDiagnostics: AiDiagnosticsReport, gemini: HealthCheckReport['gemini']) => {
      setHealth((prev) =>
        prev
          ? {
              ...prev,
              checkedAt: aiDiagnostics.checkedAt,
              gemini,
              aiDiagnostics,
            }
          : null
      );
    },
    []
  );

  const effectiveAiDiag = resolveEffectiveAiDiagnostics(health, isDemoMode);
  const geminiLiveConnected = !isDemoMode && effectiveAiDiag.connectionState === 'CONNECTED';

  if (!entered) {
    return (
      <>
        <EntryScreen
          storageMode={
            summary?.storageMode ||
            (health?.database.engine.toLowerCase().includes('firestore') ? 'FIRESTORE' : 'DEMO_ADAPTER')
          }
          geminiConfigured={geminiLiveConnected}
          health={health}
          onEnter={(name, startMissionMode) => {
            setOperatorName(name);
            try {
              window.sessionStorage.setItem(SESSION_ENTERED_KEY, 'true');
            } catch {
              // Ignore storage failures
            }
            setEntered(true);
            setMissionModeOpen(startMissionMode);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const pendingApprovalsCount = summary?.pendingApprovals.length || 0;
  const criticalCount = summary?.criticalAlerts.length || 0;
  const notificationCount = pendingApprovalsCount + criticalCount;

  const activeTicketContext = selectedTicketId
    ? tickets.find((t) => t.id === selectedTicketId) || null
    : selectedIncidentId
      ? tickets.find((t) => t.incidentId === selectedIncidentId) || null
      : null;

  const renderNavSections = (isMobile: boolean) => (
    <div className="space-y-3">
      {(!sidebarCollapsed || isMobile) && (
        <div className="px-1">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Jump to module..."
              aria-label="Filter navigation menu"
              className="w-full rounded-lg border border-slate-800 bg-[#070B14] pl-8 pr-7 py-1.5 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            {navSearch && (
              <button
                type="button"
                onClick={() => setNavSearch('')}
                aria-label="Clear navigation filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {filteredSections.length === 0 ? (
        <div className="px-3 py-4 text-[11px] text-slate-500">
          No modules match &ldquo;{navSearch}&rdquo;.
        </div>
      ) : (
        filteredSections.map((group) => {
          const isCollapsed = !navSearch.trim() && collapsedSections[group.id];
          return (
            <div key={group.id} className="space-y-1">
              {(!sidebarCollapsed || isMobile) && (
                <button
                  type="button"
                  onClick={() => toggleSection(group.id)}
                  className="w-full flex items-center justify-between px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-500 hover:text-slate-300 transition-colors"
                  aria-expanded={!isCollapsed}
                >
                  <span>{group.label}</span>
                  {isCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              )}

              {(!isCollapsed || (sidebarCollapsed && !isMobile)) &&
                group.items.map((item) => {
                  const Icon = item.icon;
                  const active = !unknownRoutePath && activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      title={sidebarCollapsed && !isMobile ? item.label : item.description}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center ${
                        sidebarCollapsed && !isMobile ? 'justify-center px-2' : 'justify-between px-3'
                      } py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? item.isAiSurface
                            ? 'bg-violet-600/15 text-violet-300 border border-violet-500/40'
                            : 'bg-blue-600/15 text-cyan-300 border border-cyan-500/40'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        {(!sidebarCollapsed || isMobile) && <span className="truncate">{item.label}</span>}
                      </span>
                    </button>
                  );
                })}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen border-r border-slate-800/90 bg-[#0B1220] shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        <div className="px-4 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => handleNavigate('overview')}
              className="min-w-0 text-left hover:opacity-90 transition-opacity"
            >
              <div className="text-base font-bold tracking-tight text-white">NEXUS AI</div>
              <p className="text-[11px] text-cyan-400 mt-0.5 truncate">QBite – SVCE Smart Cafe</p>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 rounded-lg border border-slate-800 bg-[#070B14] text-slate-400 hover:text-white hover:border-slate-700 shrink-0 mx-auto"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 px-2.5 py-3 overflow-y-auto" aria-label="Primary Navigation">
          {renderNavSections(false)}
        </nav>

        <div className="p-3 border-t border-slate-800/80 text-[11px] text-slate-400 space-y-2">
          {!sidebarCollapsed && (
            <>
              <div className="flex items-center justify-between px-1">
                <span>Operating Mode</span>
                <span className={`font-mono font-semibold ${isDemoMode ? 'text-cyan-400' : 'text-emerald-400'}`}>
                  {isDemoMode ? 'DEMO SANDBOX' : 'LIVE STACK'}
                </span>
              </div>
              <div className="flex items-center justify-between px-1">
                <span>{isDemoMode ? 'Datastore' : 'Firestore DB'}</span>
                <span className="font-mono text-cyan-400 truncate max-w-[110px]" title={metadata.firestoreDatabaseId}>
                  {isDemoMode ? 'Local Demo Store' : metadata.firestoreDatabaseId}
                </span>
              </div>
              <div className="flex items-center justify-between px-1">
                <span>QBite Telemetry</span>
                <span className={`font-mono ${!isDemoMode && enterprise?.realQBiteConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {isDemoMode
                    ? '9-Svc Simulation'
                    : enterprise?.realQBiteConnected
                      ? 'Read-Only Live'
                      : 'Not Connected'}
                </span>
              </div>
            </>
          )}
          <button
            type="button"
            onClick={handleReturnToEntry}
            title="Return to Simulation Entry"
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-slate-800 hover:bg-slate-800/60 text-slate-300 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Entry Screen</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[84vw] bg-[#0B1220] border-r border-slate-800 flex flex-col z-10">
            <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <span className="font-bold text-white block">NEXUS AI</span>
                <span className="text-[11px] text-cyan-400">QBite – SVCE Smart Cafe</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 overflow-y-auto" aria-label="Mobile Navigation">
              {renderNavSections(true)}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="relative h-16 border-b border-slate-800/90 bg-[#0B1220] px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0">
          {routeTransitioning && (
            <div
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-cyan-400 via-violet-500 to-blue-500 animate-pulse"
              aria-hidden="true"
            />
          )}

          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-800 text-slate-300"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-sm sm:text-base font-semibold text-white truncate">{activeNavTitle}</h1>
                <div
                  className="hidden sm:inline-flex items-center rounded-lg border border-slate-800 bg-[#070B14] p-0.5 text-[11px] font-mono shrink-0"
                  role="group"
                  aria-label="Operating Mode Switcher"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!isDemoMode) {
                        setMode('DEMO');
                        pushToast('info', 'Switched to DEMO MODE', 'Isolated QBite 9-service simulation active.');
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors whitespace-nowrap ${
                      isDemoMode ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <FlaskConical className="w-3 h-3 shrink-0" />
                    <span>DEMO<span className="hidden xl:inline"> MODE</span></span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isDemoMode) {
                        setMode('LIVE');
                        pushToast('info', 'Switched to LIVE MODE', 'Using real external integrations (if configured).');
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors whitespace-nowrap ${
                      !isDemoMode ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Radio className="w-3 h-3 shrink-0" />
                    <span>LIVE<span className="hidden xl:inline"> MODE</span></span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Global Search */}
          <div className="relative hidden md:block flex-1 min-w-0 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search incidents by ID, title, service..."
              className="w-full rounded-lg border border-slate-800 bg-[#070B14] pl-9 pr-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-lg border border-slate-700 bg-[#101A2E] shadow-2xl z-40 divide-y divide-slate-800">
                {searchResults.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => {
                      setGlobalSearch('');
                      setSearchResults([]);
                      handleNavigate('incidents', inc.id);
                    }}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-slate-800/70 flex items-center justify-between gap-2"
                  >
                    <span className="truncate text-slate-200">
                      <span className="font-mono text-cyan-400 mr-2">{inc.id}</span>
                      {inc.title}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">{inc.severity}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Controls: Mission Mode, Watchlist, AI Status, Notifications, Operator Menu */}
          <div className="flex items-center gap-2 xl:gap-2.5 text-xs shrink-0">
            <button
              type="button"
              onClick={() => handleLaunchMissionMode(selectedIncidentId || incidents[0]?.id || 'INC-QB001')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white whitespace-nowrap transition-colors"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Mission Mode</span>
              <span className="sm:hidden">Mission</span>
            </button>

            <button
              type="button"
              onClick={() => setWatchlistOpen(true)}
              title="Open Firebase Cloud Operator Watchlist"
              aria-label={user ? `Open Cloud Watchlist (${watchlist.length})` : 'Open Firebase Cloud Operator Watchlist'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono whitespace-nowrap transition-colors ${
                user
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:border-cyan-400'
                  : 'border-slate-800 bg-[#070B14] text-slate-300 hover:border-slate-700'
              }`}
            >
              {user ? (
                <Cloud className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              ) : (
                <BookmarkCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="hidden 2xl:inline">{user ? `Watchlist (${watchlist.length})` : 'Cloud Watchlist'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('health')}
              title={`AI Provider: ${effectiveAiDiag.provider} (${effectiveAiDiag.connectionState})`}
              className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono whitespace-nowrap transition-colors ${
                isDemoMode
                  ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400'
                  : effectiveAiDiag.connectionState === 'CONNECTED'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
                    : effectiveAiDiag.connectionState === 'ERROR'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:border-rose-400'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:border-amber-400'
              }`}
            >
              <span>
                {isDemoMode ? 'AI: SIMULATED AI CONNECTED' : `AI: ${effectiveAiDiag.connectionState}`}
              </span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setOperatorMenuOpen(false);
                }}
                className="relative p-2 rounded-lg border border-slate-800 bg-[#070B14] hover:bg-slate-800 text-slate-300"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {notificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded bg-rose-600 text-[10px] font-mono text-white flex items-center justify-center">
                    {notificationCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-700 bg-[#101A2E] p-4 shadow-2xl z-40 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Operational Notifications</span>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {notificationCount === 0 ? (
                    <p className="text-xs text-slate-400">No pending approvals or critical alerts.</p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {summary?.pendingApprovals.map((apr) => (
                        <button
                          key={apr.id}
                          type="button"
                          onClick={() => handleNavigate('approvals', apr.incidentId)}
                          className="w-full text-left rounded-lg border border-amber-500/30 bg-[#0B1220] p-2.5 text-xs hover:border-amber-400"
                        >
                          <span className="text-amber-300 font-medium block">Approval Needed · {apr.incidentId}</span>
                          <span className="text-slate-300 truncate block mt-0.5">{apr.requestedAction}</span>
                        </button>
                      ))}
                      {summary?.criticalAlerts.map((alert) => (
                        <button
                          key={alert.id}
                          type="button"
                          onClick={() => handleNavigate('investigation', alert.id)}
                          className="w-full text-left rounded-lg border border-rose-500/30 bg-[#0B1220] p-2.5 text-xs hover:border-rose-400"
                        >
                          <span className="text-rose-300 font-medium block">Critical Alert · {alert.id}</span>
                          <span className="text-slate-300 truncate block mt-0.5">{alert.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Operator Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen((v) => !v);
                  setNotificationsOpen(false);
                }}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-lg border border-slate-800 bg-[#070B14] hover:border-slate-700"
              >
                <div className="w-6 h-6 rounded-md bg-blue-600/25 border border-blue-500/40 flex items-center justify-center font-mono text-[10px] text-cyan-300 font-semibold">
                  {operatorName
                    .split(' ')
                    .slice(0, 2)
                    .map((p) => p[0])
                    .join('')
                    .toUpperCase()}
                </div>
                <span className="hidden lg:inline text-xs font-medium text-slate-200 max-w-[105px] 2xl:max-w-[130px] truncate">
                  {operatorName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              {operatorMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-700 bg-[#101A2E] p-2 shadow-2xl z-40 space-y-1">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400">Switch Demo Operator</div>
                  {DEMO_OPERATORS.map((op) => (
                    <button
                      key={op}
                      type="button"
                      onClick={() => {
                        setOperatorName(op);
                        setOperatorMenuOpen(false);
                        pushToast('info', 'Operator Updated', op);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs ${
                        operatorName === op ? 'bg-blue-600/20 text-cyan-300' : 'text-slate-200 hover:bg-slate-800/70'
                      }`}
                    >
                      {op}
                    </button>
                  ))}
                  <div className="border-t border-slate-800 pt-1 mt-1 space-y-1">
                    {!isDemoMode && (!user ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOperatorMenuOpen(false);
                          void signInWithGoogle()
                            .then((u) => {
                              if (u) {
                                setAuthBannerError(null);
                                pushToast('success', 'Signed in with Google', u.email || undefined);
                              }
                            })
                            .catch((err) => {
                              const formatted = formatFirebaseAuthError(err);
                              setAuthBannerError(formatted.message);
                              pushToast('error', formatted.title, formatted.message);
                            });
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-cyan-300 hover:bg-slate-800/70 flex items-center gap-2"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Sign in with Google</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setOperatorMenuOpen(false);
                          void signOutUser().then(() => pushToast('info', 'Signed out of Google'));
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-amber-300 hover:bg-slate-800/70 flex items-center gap-2"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign out ({user.email})</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setOperatorMenuOpen(false);
                        handleReturnToEntry();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800/70 flex items-center gap-2"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Return to Entry Screen</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Contextual Breadcrumb & Active Incident / Ticket Bar */}
        <div className="border-b border-slate-800/70 bg-[#080E1B] px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-slate-400 min-w-0">
            <button
              type="button"
              onClick={() => handleNavigate('overview')}
              className="hover:text-cyan-300 transition-colors"
            >
              NEXUS AI
            </button>
            <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
            <span className="text-slate-400 truncate">
              {unknownRoutePath ? 'Navigation' : activeNavItem.sectionLabel}
            </span>
            <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
            <span className="text-slate-100 font-medium truncate">{activeNavTitle}</span>
            {!unknownRoutePath && (
              <span className="hidden sm:inline font-mono text-slate-500 ml-2">{activeNavItem.path}</span>
            )}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIncidentId && (
              <button
                type="button"
                onClick={() => handleNavigate('investigation', selectedIncidentId)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-slate-800 bg-[#0B1220] hover:border-cyan-500/40 font-mono text-cyan-300 transition-colors"
                title="Jump to active incident in AI Investigation"
              >
                <span className="text-slate-400">Incident:</span>
                <span>{selectedIncidentId}</span>
              </button>
            )}
            {activeTicketContext && (
              <button
                type="button"
                onClick={() =>
                  handleNavigate('tickets', activeTicketContext.incidentId, { ticketId: activeTicketContext.id })
                }
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-slate-800 bg-[#0B1220] hover:border-cyan-500/40 font-mono text-slate-200 transition-colors"
                title="Jump to linked IT Ticket"
              >
                <TicketIcon className="w-3 h-3 text-cyan-400" />
                <span>{activeTicketContext.id}</span>
              </button>
            )}
          </div>
        </div>

        {/* Demo Simulation Control Strip */}
        {isDemoMode && (
          <div className="border-b border-cyan-500/20 bg-[#0A1426] px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-cyan-500/40 bg-cyan-500/10 font-mono text-[11px] font-semibold text-cyan-300">
                <FlaskConical className="w-3 h-3" />
                DEMO MODE · SIMULATED TELEMETRY
              </span>
              <span className="text-[11px] text-slate-300 hidden md:inline">
                Active Scenario:{' '}
                <strong className="text-white font-medium">
                  {demoStore.getState().activeScenarioName || enterprise?.environmentMode || 'QBite Simulation'}
                </strong>{' '}
                · Tick #{demoStore.getState().tickCount}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleSimulationRunning}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                  simulationRunning
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                }`}
              >
                {simulationRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{simulationRunning ? 'Pause Simulation' : 'Resume Simulation'}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const res = await nexusApi.injectQBiteScenario('INC-QB001', operatorName);
                  pushToast('warning', 'Injected Simulated Incident', res.message);
                  await refreshShellData();
                  if (res.incident) setSelectedIncidentId(res.incident.id);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-medium text-rose-200 transition-colors"
              >
                <Zap className="w-3 h-3" />
                <span>Inject Incident</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const res = await nexusApi.resetDemoData(operatorName);
                  pushToast('success', 'Demo Sandbox Reset', res.message);
                  setSelectedIncidentId(null);
                  setSelectedTicketId(null);
                  await refreshShellData();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700 bg-[#070B14] hover:border-slate-500 text-[11px] font-medium text-slate-200 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Demo Data</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {!isDemoMode && liveConnectionIssue && (
            <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="text-amber-200 space-y-0.5">
                <p className="font-semibold text-amber-100">{liveConnectionIssue.title}</p>
                <p className="text-amber-200/80">{liveConnectionIssue.message}</p>
                {authBannerError && (
                  <p className="text-rose-300 pt-1 select-all">{authBannerError}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void refreshShellData()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B14] hover:border-slate-500 text-slate-200 font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthBannerError(null);
                    setLiveConnectionIssue(null);
                    setMode('DEMO');
                    pushToast('info', 'Switched to DEMO MODE', 'Local QBite simulation restored cleanly.');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-medium"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  <span>Use Demo Mode</span>
                </button>
                {!user ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthBannerError(null);
                      void signInWithGoogle()
                        .then((u) => {
                          if (u) {
                            pushToast('success', 'Signed in with Google', u.email || undefined);
                          }
                        })
                        .catch((err) => {
                          const formatted = formatFirebaseAuthError(err);
                          setAuthBannerError(formatted.message);
                          pushToast('error', formatted.title, formatted.message);
                        });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign in with Google</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthBannerError(null);
                      void signOutUser().then(() => pushToast('info', 'Signed out of Google'));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 font-medium"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out ({user.email || 'Google'})</span>
                  </button>
                )}
              </div>
            </div>
          )}
          <ErrorBoundary
            resetKey={`${activeTab}:${unknownRoutePath || ''}:${watchlistOpen}`}
            onReturnHome={() => handleNavigate('overview')}
            onResetError={clearSyncError}
          >
            {unknownRoutePath ? (
              <NotFoundPage requestedPath={unknownRoutePath} onNavigate={(tab) => handleNavigate(tab)} />
            ) : (
              <>
                {activeTab === 'overview' && (
                  <OverviewPage
                    summary={summary}
                    health={health}
                    auditLogs={auditLogs}
                    incidents={incidents}
                    tickets={tickets}
                    loading={loading}
                    onNavigate={handleNavigate}
                    onLaunchMissionMode={(incidentId) => handleLaunchMissionMode(incidentId)}
                    onAiDiagnosticsUpdated={handleAiDiagnosticsUpdated}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'live' && (
                  <LiveOperationsPage
                    enterprise={enterprise}
                    operatorName={operatorName}
                    onRefresh={refreshShellData}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'qbite-infra' && (
                  <QBiteInfrastructurePage enterprise={enterprise} onNavigate={handleNavigate} />
                )}

                {activeTab === 'inbox' && (
                  <IncidentInboxPage
                    operatorName={operatorName}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'triage' && (
                  <AITriagePage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'incidents' && (
                  <IncidentsPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    severityFilter={explorerSeverityFilter}
                    onSeverityFilterChange={setExplorerSeverityFilter}
                    categoryFilter={explorerCategoryFilter}
                    onCategoryFilterChange={setExplorerCategoryFilter}
                    statusFilter={explorerStatusFilter}
                    onStatusFilterChange={setExplorerStatusFilter}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'scenarios' && (
                  <ScenarioLabPage
                    operatorName={operatorName}
                    onNavigate={handleNavigate}
                    onLaunchMissionMode={(incidentId) => handleLaunchMissionMode(incidentId)}
                    onRefreshShell={refreshShellData}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'investigation' && (
                  <InvestigationPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'root-cause' && (
                  <RootCausePage
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'copilot' && (
                  <CopilotPage
                    incidents={incidents}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                  />
                )}

                {activeTab === 'logs' && (
                  <LogsPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'runbooks' && (
                  <RunbookLibraryPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'recovery' && (
                  <RecoveryCenterPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={setSelectedIncidentId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'approvals' && (
                  <ApprovalsPage
                    operatorName={operatorName}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'tickets' && (
                  <TicketsPage
                    operatorName={operatorName}
                    selectedIncidentId={selectedIncidentId}
                    selectedTicketId={selectedTicketId}
                    onSelectTicket={setSelectedTicketId}
                    onNavigate={handleNavigate}
                    onToast={pushToast}
                    onDataChanged={refreshShellData}
                  />
                )}

                {activeTab === 'topology' && (
                  <InfrastructureMapPage
                    enterprise={enterprise}
                    incidents={incidents}
                    onNavigate={handleNavigate}
                  />
                )}

                {activeTab === 'audit' && <AuditLogsPage onToast={pushToast} />}

                {activeTab === 'scorecard' && <DemoScorecardPage onToast={pushToast} />}

                {activeTab === 'analytics' && <AnalyticsPage onToast={pushToast} />}

                {activeTab === 'history' && <IncidentHistoryPage incidents={incidents} onNavigate={handleNavigate} />}

                {activeTab === 'integration' && (
                  <QBiteIntegrationPage
                    operatorName={operatorName}
                    onRefreshShell={refreshShellData}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'health' && (
                  <SystemHealthPage
                    health={health}
                    loading={loading}
                    onRefresh={refreshShellData}
                    onAiDiagnosticsUpdated={handleAiDiagnosticsUpdated}
                    onToast={pushToast}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsPage
                    operatorName={operatorName}
                    onChangeOperator={setOperatorName}
                    health={health}
                    onAiDiagnosticsUpdated={handleAiDiagnosticsUpdated}
                    onNavigate={handleNavigate}
                    onLaunchMissionMode={(incidentId) => handleLaunchMissionMode(incidentId)}
                    onDemoResetComplete={() => {
                      setSelectedIncidentId(null);
                      setSelectedTicketId(null);
                      void refreshShellData();
                    }}
                    onToast={pushToast}
                  />
                )}
              </>
            )}
          </ErrorBoundary>
        </main>
      </div>

      {missionModeOpen && (
        <MissionModeView
          initialIncidentId={selectedIncidentId || incidents[0]?.id || 'INC-QB001'}
          operatorName={operatorName}
          enterprise={enterprise}
          onExit={() => setMissionModeOpen(false)}
          onRefreshShell={refreshShellData}
          onToast={pushToast}
        />
      )}

      <ErrorBoundary
        resetKey={`watchlist:${watchlistOpen}:${user?.uid || 'anon'}`}
        onReturnHome={() => setWatchlistOpen(false)}
        onResetError={clearSyncError}
      >
        <CloudWatchlistDrawer
          open={watchlistOpen}
          activeIncidentId={selectedIncidentId}
          onClose={() => setWatchlistOpen(false)}
          onSelectIncident={(incId) => handleNavigate('investigation', incId)}
          onToast={pushToast}
        />
      </ErrorBoundary>

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
