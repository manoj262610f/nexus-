import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { auth, firebaseMetadata, googleProvider, testConnection } from './config';
import {
  createWatchlistNote,
  ensureDefaultWorkspace,
  removeWatchlistNote,
  resolveWatchlistNote,
  subscribeWatchlist,
  subscribeWorkspace,
  syncOperatorProfile,
  updateWorkspacePinnedServices,
  type CloudUserProfile,
  type CloudWatchlistNote,
  type CloudWorkspace,
  type WatchlistPriority,
} from './workspaceService';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  firestoreOnline: boolean | null;
  profile: CloudUserProfile | null;
  workspace: CloudWorkspace | null;
  watchlist: CloudWatchlistNote[];
  syncError: Error | null;
  metadata: typeof firebaseMetadata;
  clearSyncError: () => void;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  togglePinnedService: (serviceId: string) => Promise<void>;
  addWatchlistNote: (input: {
    incidentId: string;
    title: string;
    note: string;
    priority: WatchlistPriority;
  }) => Promise<void>;
  resolveNote: (noteId: string) => Promise<void>;
  deleteNote: (noteId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [firestoreOnline, setFirestoreOnline] = useState<boolean | null>(null);
  const [profile, setProfile] = useState<CloudUserProfile | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<CloudWorkspace | null>(null);
  const [watchlist, setWatchlist] = useState<CloudWatchlistNote[]>([]);
  const [syncError, setSyncError] = useState<Error | null>(null);

  useEffect(() => {
    void testConnection().then((ok) => setFirestoreOnline(ok));
  }, []);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setWorkspaceId(null);
        setWorkspace(null);
        setWatchlist([]);
        setSyncError(null);
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      return;
    }

    let cancelled = false;
    setSyncError(null);

    const bootstrap = async () => {
      try {
        const syncedProfile = await syncOperatorProfile(user);
        const wsId = await ensureDefaultWorkspace(user);
        if (!cancelled) {
          setProfile(syncedProfile);
          setWorkspaceId(wsId);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !workspaceId) {
      return;
    }

    const unsubWorkspace = subscribeWorkspace(
      workspaceId,
      (ws) => setWorkspace(ws),
      (err) => setSyncError(err)
    );

    const unsubWatchlist = subscribeWatchlist(
      workspaceId,
      user.uid,
      (items) => setWatchlist(items),
      (err) => setSyncError(err)
    );

    return () => {
      unsubWorkspace();
      unsubWatchlist();
    };
  }, [authReady, user, workspaceId]);

  const clearSyncError = useCallback(() => {
    setSyncError(null);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setSyncError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const togglePinnedService = useCallback(
    async (serviceId: string) => {
      if (!workspace) return;
      const exists = workspace.pinnedServices.includes(serviceId);
      const next = exists
        ? workspace.pinnedServices.filter((s) => s !== serviceId)
        : [...workspace.pinnedServices, serviceId];
      await updateWorkspacePinnedServices(workspace, next);
    },
    [workspace]
  );

  const addWatchlistNote = useCallback(
    async (input: { incidentId: string; title: string; note: string; priority: WatchlistPriority }) => {
      if (!user || !workspaceId) return;
      await createWatchlistNote({
        workspaceId,
        ownerUid: user.uid,
        incidentId: input.incidentId,
        title: input.title,
        note: input.note,
        priority: input.priority,
      });
    },
    [user, workspaceId]
  );

  const resolveNote = useCallback(
    async (noteId: string) => {
      if (!workspaceId) return;
      await resolveWatchlistNote(workspaceId, noteId);
    },
    [workspaceId]
  );

  const deleteNote = useCallback(
    async (noteId: string) => {
      if (!workspaceId) return;
      await removeWatchlistNote(workspaceId, noteId);
    },
    [workspaceId]
  );

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      authReady,
      authBusy,
      firestoreOnline,
      profile,
      workspace,
      watchlist,
      syncError,
      metadata: firebaseMetadata,
      clearSyncError,
      signInWithGoogle,
      signOutUser,
      togglePinnedService,
      addWatchlistNote,
      resolveNote,
      deleteNote,
    }),
    [
      user,
      authReady,
      authBusy,
      firestoreOnline,
      profile,
      workspace,
      watchlist,
      syncError,
      clearSyncError,
      signInWithGoogle,
      signOutUser,
      togglePinnedService,
      addWatchlistNote,
      resolveNote,
      deleteNote,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
