/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Activity,
  BarChart3,
  Bell,
  Brain,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  GitBranch,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Play,
  Search,
  Settings,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EntryScreen } from './components/EntryScreen';
import { MissionModeView } from './components/MissionModeView';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { InfrastructureMapPage } from './pages/InfrastructureMapPage';
import { InvestigationPage } from './pages/InvestigationPage';
import { LiveOperationsPage } from './pages/LiveOperationsPage';
import { LogsPage } from './pages/LogsPage';
import { OverviewPage } from './pages/OverviewPage';
import { RecoveryCenterPage } from './pages/RecoveryCenterPage';
import { RootCausePage } from './pages/RootCausePage';
import { ScenarioLabPage } from './pages/ScenarioLabPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { nexusApi } from './services/api';
import type { NavTab } from './types/nav';
import type {
  AuditLogRecord,
  DashboardSummary,
  EnterpriseSnapshot,
  HealthCheckReport,
  Incident,
} from './types/nexus';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'live', label: 'Live Operations', icon: Activity },
  { id: 'incidents', label: 'Incident Explorer', icon: ShieldAlert },
  { id: 'scenarios', label: 'Scenario Lab', icon: FlaskConical },
  { id: 'investigation', label: 'AI Investigation', icon: Brain },
  { id: 'root-cause', label: 'Root-Cause Intelligence', icon: GitBranch },
  { id: 'recovery', label: 'Recovery Orchestrator', icon: Wrench },
  { id: 'approvals', label: 'Approval Center', icon: CheckSquare },
  { id: 'topology', label: 'Infrastructure Map', icon: Network },
  { id: 'audit', label: 'Audit & Timeline', icon: History },
  { id: 'analytics', label: 'Intelligence Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const EXTRA_TITLES: Partial<Record<NavTab, string>> = {
  logs: 'Log Intelligence',
  health: 'System Diagnostics',
};

const DEMO_OPERATORS = [
  'Alex Rivera (Demo SRE Lead)',
  'Priya Nair (Demo Incident Commander)',
  'Jordan Vance (Demo Platform Engineer)',
];

export default function App() {
  const [entered, setEntered] = useState(false);
  const [operatorName, setOperatorName] = useState('Alex Rivera (Demo SRE Lead)');
  const [missionModeOpen, setMissionModeOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>('INC-1001');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [health, setHealth] = useState<HealthCheckReport | null>(null);
  const [enterprise, setEnterprise] = useState<EnterpriseSnapshot | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);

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
    try {
      const [sumRes, healthRes, entRes, auditRes, incRes] = await Promise.all([
        nexusApi.getDashboardSummary(),
        nexusApi.getHealth(),
        nexusApi.getEnterprise(),
        nexusApi.listAuditLogs(),
        nexusApi.listIncidents(),
      ]);
      setSummary(sumRes);
      setHealth(healthRes);
      setEnterprise(entRes.enterprise);
      setAuditLogs(auditRes.auditLogs);
      setIncidents(incRes.incidents);
    } catch (err) {
      pushToast('error', 'Failed to refresh platform data', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void refreshShellData();
  }, [refreshShellData]);

  useEffect(() => {
    const q = globalSearch.trim();
    if (!q) {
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
  }, [globalSearch]);

  const handleNavigate = (tab: NavTab, incidentId?: string) => {
    if (incidentId) setSelectedIncidentId(incidentId);
    setActiveTab(tab);
    setMobileMenuOpen(false);
    setNotificationsOpen(false);
    setOperatorMenuOpen(false);
  };

  const handleLaunchMissionMode = (incidentId?: string) => {
    if (incidentId) setSelectedIncidentId(incidentId);
    setMissionModeOpen(true);
    setMobileMenuOpen(false);
    setNotificationsOpen(false);
    setOperatorMenuOpen(false);
  };

  if (!entered) {
    return (
      <>
        <EntryScreen
          storageMode={summary?.storageMode || 'DEMO_ADAPTER'}
          geminiConfigured={summary?.geminiConfigured || false}
          onEnter={(name, startMissionMode) => {
            setOperatorName(name);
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
  const geminiConfigured = health?.gemini.status === 'CONFIGURED' || Boolean(summary?.geminiConfigured);

  const activeNavTitle =
    NAV_ITEMS.find((i) => i.id === activeTab)?.label || EXTRA_TITLES[activeTab] || 'Command Center';

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col border-r border-slate-800/90 bg-[#0B1220] shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        <div className="px-4 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-white">NEXUS AI</div>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                NEXUS MART · Demo Simulation
              </p>
            </div>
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

        <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center ${
                  sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                } py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!sidebarCollapsed && item.id === 'approvals' && pendingApprovalsCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-amber-400">{pendingApprovalsCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 text-[11px] text-slate-400 space-y-2">
          {!sidebarCollapsed && (
            <div className="flex items-center justify-between px-1">
              <span>Adapter</span>
              <span className="font-mono text-cyan-400">
                {summary?.storageMode === 'CLOUDFLARE_D1' ? 'D1 Prod' : 'Demo Store'}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setEntered(false)}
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
          <aside className="relative w-64 max-w-[80vw] bg-[#0B1220] border-r border-slate-800 flex flex-col z-10">
            <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <span className="font-bold text-white block">NEXUS AI</span>
                <span className="text-[11px] text-slate-400">NEXUS MART · DEMO</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium ${
                      active ? 'bg-blue-600/15 text-cyan-300' : 'text-slate-300 hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'approvals' && pendingApprovalsCount > 0 && (
                      <span className="font-mono tabular-nums text-[11px] text-amber-400">{pendingApprovalsCount}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 border-b border-slate-800/90 bg-[#0B1220] px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0">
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
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono text-cyan-300 border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 rounded">
                  NEXUS MART · DEMO / SIMULATED
                </span>
              </div>
            </div>
          </div>

          {/* Global Search */}
          <div className="relative hidden md:block flex-1 max-w-sm">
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

          {/* Right Controls: Mission Mode, AI Status, Notifications, Operator Menu */}
          <div className="flex items-center gap-2.5 text-xs shrink-0">
            <button
              type="button"
              onClick={() => handleLaunchMissionMode(selectedIncidentId || 'INC-1001')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Launch Mission Mode</span>
              <span className="sm:hidden">Mission</span>
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('health')}
              title="View System Connectivity Diagnostics"
              className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono whitespace-nowrap transition-colors ${
                geminiConfigured
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:border-amber-400'
              }`}
            >
              <span>{geminiConfigured ? 'AI: Gemini Ready' : 'AI: Demo Analyzer'}</span>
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
                <span className="hidden sm:inline text-xs font-medium text-slate-200 max-w-[130px] truncate">
                  {operatorName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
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
                  <div className="border-t border-slate-800 pt-1 mt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOperatorMenuOpen(false);
                        setEntered(false);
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

        {/* Active Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewPage
              summary={summary}
              health={health}
              auditLogs={auditLogs}
              incidents={incidents}
              loading={loading}
              onNavigate={handleNavigate}
              onLaunchMissionMode={(incidentId) => handleLaunchMissionMode(incidentId)}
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

          {activeTab === 'incidents' && (
            <IncidentsPage
              operatorName={operatorName}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={setSelectedIncidentId}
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

          {activeTab === 'logs' && (
            <LogsPage
              operatorName={operatorName}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={setSelectedIncidentId}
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

          {activeTab === 'topology' && (
            <InfrastructureMapPage
              enterprise={enterprise}
              incidents={incidents}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'audit' && <AuditLogsPage onToast={pushToast} />}

          {activeTab === 'analytics' && <AnalyticsPage onToast={pushToast} />}

          {activeTab === 'health' && (
            <SystemHealthPage health={health} loading={loading} onRefresh={refreshShellData} />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              operatorName={operatorName}
              onChangeOperator={setOperatorName}
              health={health}
              onNavigate={handleNavigate}
              onLaunchMissionMode={(incidentId) => handleLaunchMissionMode(incidentId)}
              onDemoResetComplete={() => {
                setSelectedIncidentId('INC-1001');
                void refreshShellData();
              }}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      {missionModeOpen && (
        <MissionModeView
          initialIncidentId={selectedIncidentId || 'INC-1001'}
          operatorName={operatorName}
          enterprise={enterprise}
          onExit={() => setMissionModeOpen(false)}
          onRefreshShell={refreshShellData}
          onToast={pushToast}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
