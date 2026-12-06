import {
  BookmarkCheck,
  CheckCircle2,
  Cloud,
  LogIn,
  Pin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useOperatingMode } from '../context/OperatingModeContext';
import { formatFirebaseAuthError } from '../firebase/authError';
import { BLUEPRINT_CONSTRAINTS } from '../firebase/blueprintConstraints';
import { useFirebase } from '../firebase/FirebaseProvider';
import type { WatchlistPriority } from '../firebase/workspaceService';
import type { ToastMessage } from './Toast';

interface CloudWatchlistDrawerProps {
  open: boolean;
  activeIncidentId: string | null;
  onClose: () => void;
  onSelectIncident: (incidentId: string) => void;
  onToast: (type: ToastMessage['type'], title: string, detail?: string) => void;
}

const QBITE_SERVICE_IDS = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'auth-service',
  'order-api',
  'menu-api',
  'notification-service',
  'firebase-database',
  'background-worker',
];

export function CloudWatchlistDrawer({
  open,
  activeIncidentId,
  onClose,
  onSelectIncident,
  onToast,
}: CloudWatchlistDrawerProps) {
  const { isDemoMode, setMode } = useOperatingMode();
  const {
    user,
    authBusy,
    workspace,
    watchlist,
    syncError,
    metadata,
    signInWithGoogle,
    togglePinnedService,
    addWatchlistNote,
    resolveNote,
    deleteNote,
  } = useFirebase();

  const [incidentId, setIncidentId] = useState(activeIncidentId || '');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [priority, setPriority] = useState<WatchlistPriority>('HIGH');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && activeIncidentId) {
      setIncidentId(activeIncidentId);
    }
  }, [open, activeIncidentId]);

  if (!open) return null;

  if (syncError) {
    throw syncError;
  }

  const handleGoogleSignIn = async () => {
    try {
      const signedUser = await signInWithGoogle();
      if (signedUser) {
        onToast('success', 'Signed in with Google', signedUser.email || signedUser.displayName || undefined);
      }
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      onToast('error', formatted.title, formatted.message);
    }
  };

  const handleSubmitNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !note.trim()) return;
    setSubmitting(true);
    try {
      await addWatchlistNote({
        incidentId: incidentId.trim() || activeIncidentId || 'NEXUS-GENERAL',
        title,
        note,
        priority,
      });
      setTitle('');
      setNote('');
      onToast('success', 'Saved to Firestore Watchlist');
    } catch (err) {
      onToast('error', 'Failed to save watchlist note', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/65" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-md bg-[#0B1220] border-l border-slate-800 flex flex-col h-full shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Cloud className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">Cloud Operator Watchlist</h2>
              <p className="text-[11px] font-mono text-slate-400 truncate">
                {metadata.projectId} · Firestore Sync
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Cloud Watchlist"
            className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {isDemoMode ? (
            <div className="rounded-xl border border-amber-500/30 bg-[#070B14] p-5 space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-amber-200">Cloud Sync Disabled in DEMO MODE</h3>
                <p className="text-slate-400 leading-relaxed">
                  DEMO MODE runs 100% locally in your browser sandbox and blocks all real Firebase authentication or
                  Cloud Firestore writes to protect <span className="font-mono text-slate-300">{metadata.projectId}</span>.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium"
                >
                  Continue Offline Demo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('LIVE');
                    onToast('info', 'Switched to LIVE MODE', 'Cloud Firestore Watchlist unlocked for LIVE MODE.');
                  }}
                  className="w-full px-4 py-2 rounded-lg border border-slate-700 hover:border-emerald-500/50 text-slate-300 hover:text-emerald-200 font-medium"
                >
                  Switch to LIVE MODE to Connect Firebase
                </button>
              </div>
            </div>
          ) : !user ? (
            <div className="rounded-xl border border-slate-800 bg-[#070B14] p-5 space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">Sign in for Persistent Cloud Sync</h3>
                <p className="text-slate-400 leading-relaxed">
                  Sign in with your Google account to sync your operator workspace, pinned QBite services, and
                  incident handoff notes across sessions in Cloud Firestore.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Pinned Services */}
              <div className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <Pin className="w-3.5 h-3.5 text-cyan-400" />
                    Pinned QBite Services
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {workspace?.pinnedServices.length ?? 0}/{BLUEPRINT_CONSTRAINTS.workspace.maxPinnedServices}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QBITE_SERVICE_IDS.map((svc) => {
                    const pinned = workspace?.pinnedServices.includes(svc) ?? false;
                    return (
                      <button
                        key={svc}
                        type="button"
                        onClick={() => void togglePinnedService(svc)}
                        className={`px-2.5 py-1 rounded border font-mono text-[11px] transition-colors ${
                          pinned
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-[#0B1220] text-slate-400 hover:border-slate-600'
                        }`}
                      >
                        {svc}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Add Watchlist Note */}
              <form onSubmit={(e) => void handleSubmitNote(e)} className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <BookmarkCheck className="w-3.5 h-3.5 text-violet-400" />
                    New Watchlist Note
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">Firestore</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Incident ID</label>
                    <input
                      type="text"
                      value={incidentId}
                      maxLength={BLUEPRINT_CONSTRAINTS.watchlistNote.incidentId.maxLength}
                      onChange={(e) => setIncidentId(e.target.value)}
                      className="w-full rounded border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Priority</label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as WatchlistPriority)}
                      className="w-full rounded border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-cyan-500"
                    >
                      <option value="LOW">LOW</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="HIGH">HIGH</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={title}
                    maxLength={BLUEPRINT_CONSTRAINTS.watchlistNote.title.maxLength}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Monitor kitchen queue backlog"
                    className="w-full rounded border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Handoff Note</label>
                  <textarea
                    required
                    rows={3}
                    value={note}
                    maxLength={BLUEPRINT_CONSTRAINTS.watchlistNote.note.maxLength}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Evidence summary, verification steps, or shift handoff..."
                    className="w-full rounded border border-slate-800 bg-[#0B1220] px-2.5 py-1.5 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Saving...' : 'Save Cloud Note'}</span>
                </button>
              </form>

              {/* Saved Notes */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Saved Watchlist Notes ({watchlist.length})</span>
                </div>

                {watchlist.length === 0 ? (
                  <p className="rounded-lg border border-slate-800 bg-[#070B14] p-4 text-slate-400">
                    No cloud watchlist notes saved yet.
                  </p>
                ) : (
                  watchlist.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-800 bg-[#070B14] p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectIncident(item.incidentId);
                            onClose();
                          }}
                          className="text-left group"
                        >
                          <span className="font-mono text-[11px] text-cyan-400 group-hover:underline">
                            {item.incidentId}
                          </span>
                          <p className="font-semibold text-white mt-0.5">{item.title}</p>
                        </button>
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                            item.status === 'RESOLVED'
                              ? 'border-emerald-500/40 text-emerald-300'
                              : 'border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>

                      <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">{item.note}</p>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[11px]">
                        <span className="font-mono text-slate-400">Priority: {item.priority}</span>
                        <div className="flex items-center gap-2">
                          {item.status === 'OPEN' && (
                            <button
                              type="button"
                              onClick={() => void resolveNote(item.id)}
                              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Resolve</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void deleteNote(item.id)}
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400"
                            aria-label="Delete watchlist note"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
