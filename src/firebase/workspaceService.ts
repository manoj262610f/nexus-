import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { BLUEPRINT_CONSTRAINTS, sanitizeBoundedText, sanitizeId } from './blueprintConstraints';
import { db } from './config';
import { handleFirestoreError, OperationType } from './errorHandler';

export interface CloudUserProfile {
  uid: string;
  displayName: string;
  role: 'operator' | 'admin';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CloudWorkspace {
  id: string;
  ownerUid: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  pinnedServices: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type WatchlistPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface CloudWatchlistNote {
  id: string;
  workspaceId: string;
  ownerUid: string;
  incidentId: string;
  title: string;
  note: string;
  priority: WatchlistPriority;
  status: 'OPEN' | 'RESOLVED';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function getDefaultWorkspaceId(uid: string): string {
  return sanitizeId(`op-${uid}`, BLUEPRINT_CONSTRAINTS.workspace.id.maxLength, 'op');
}

export async function syncOperatorProfile(user: User): Promise<CloudUserProfile> {
  const profilePath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;
  const displayName = sanitizeBoundedText(
    user.displayName || user.email?.split('@')[0] || 'NEXUS Operator',
    BLUEPRINT_CONSTRAINTS.userProfile.displayName.maxLength,
    'NEXUS Operator'
  );

  let profileData: CloudUserProfile | null = null;
  try {
    const profileRef = doc(db, 'users', user.uid);
    const snap = await getDoc(profileRef);
    if (!snap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        displayName,
        role: 'operator',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      profileData = { uid: user.uid, displayName, role: 'operator' };
    } else {
      const existing = snap.data() as CloudUserProfile;
      if (existing.displayName !== displayName) {
        await updateDoc(profileRef, {
          displayName,
          updatedAt: serverTimestamp(),
        });
      }
      profileData = { ...existing, displayName };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  if (user.email) {
    const email = sanitizeBoundedText(user.email, BLUEPRINT_CONSTRAINTS.userPrivate.email.maxLength);
    try {
      const privateRef = doc(db, 'users', user.uid, 'private', 'info');
      const privateSnap = await getDoc(privateRef);
      if (!privateSnap.exists()) {
        await setDoc(privateRef, {
          uid: user.uid,
          email,
          updatedAt: serverTimestamp(),
        });
      } else if (privateSnap.data()?.email !== email) {
        await updateDoc(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }

      if (email.toLowerCase() === 'manojreddy8022@gmail.com') {
        const adminRef = doc(db, 'admins', user.uid);
        const adminSnap = await getDoc(adminRef);
        if (!adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: user.uid,
            email,
            grantedAt: serverTimestamp(),
          });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }

  return profileData;
}

export async function ensureDefaultWorkspace(user: User): Promise<string> {
  const workspaceId = getDefaultWorkspaceId(user.uid);
  const path = `workspaces/${workspaceId}`;
  const workspaceName = sanitizeBoundedText(
    `${user.displayName || 'Operator'} QBite Console`,
    BLUEPRINT_CONSTRAINTS.workspace.name.maxLength,
    'Operator QBite Console'
  );

  try {
    const ref = doc(db, 'workspaces', workspaceId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: workspaceId,
        ownerUid: user.uid,
        name: workspaceName,
        status: 'ACTIVE',
        pinnedServices: ['qbite-orders', 'qbite-kitchen-queue'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return workspaceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeWorkspace(
  workspaceId: string,
  onData: (workspace: CloudWorkspace | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${workspaceId}`;
  return onSnapshot(
    doc(db, 'workspaces', workspaceId),
    (snapshot) => {
      onData(snapshot.exists() ? (snapshot.data() as CloudWorkspace) : null);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeWatchlist(
  workspaceId: string,
  ownerUid: string,
  onData: (items: CloudWatchlistNote[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${workspaceId}/watchlist`;
  const q = query(collection(db, 'workspaces', workspaceId, 'watchlist'), where('ownerUid', '==', ownerUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const notes = snapshot.docs.map((d) => d.data() as CloudWatchlistNote);
      notes.sort((a, b) => {
        const aSec = a.updatedAt?.seconds ?? 0;
        const bSec = b.updatedAt?.seconds ?? 0;
        return bSec - aSec;
      });
      onData(notes);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function updateWorkspacePinnedServices(
  workspace: CloudWorkspace,
  nextServices: string[]
): Promise<void> {
  const path = `workspaces/${workspace.id}`;
  const sanitizedServices = Array.from(
    new Set(
      nextServices
        .map((svc) => sanitizeBoundedText(svc, 64))
        .filter(Boolean)
    )
  ).slice(0, BLUEPRINT_CONSTRAINTS.workspace.maxPinnedServices);

  try {
    await updateDoc(doc(db, 'workspaces', workspace.id), {
      name: sanitizeBoundedText(workspace.name, BLUEPRINT_CONSTRAINTS.workspace.name.maxLength, 'Operator Console'),
      pinnedServices: sanitizedServices,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createWatchlistNote(input: {
  workspaceId: string;
  ownerUid: string;
  incidentId: string;
  title: string;
  note: string;
  priority: WatchlistPriority;
}): Promise<string> {
  const noteId = sanitizeId(`note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, 64, 'note');
  const incidentId = sanitizeId(
    input.incidentId || 'NEXUS-GENERAL',
    BLUEPRINT_CONSTRAINTS.watchlistNote.incidentId.maxLength,
    'NEXUS-GENERAL'
  );
  const title = sanitizeBoundedText(
    input.title,
    BLUEPRINT_CONSTRAINTS.watchlistNote.title.maxLength,
    `Triage check on ${incidentId}`
  );
  const note = sanitizeBoundedText(
    input.note,
    BLUEPRINT_CONSTRAINTS.watchlistNote.note.maxLength,
    'Investigating QBite operational telemetry.'
  );
  const priority: WatchlistPriority = BLUEPRINT_CONSTRAINTS.watchlistNote.priorities.includes(input.priority)
    ? input.priority
    : 'MEDIUM';

  const path = `workspaces/${input.workspaceId}/watchlist/${noteId}`;
  try {
    await setDoc(doc(db, 'workspaces', input.workspaceId, 'watchlist', noteId), {
      id: noteId,
      workspaceId: input.workspaceId,
      ownerUid: input.ownerUid,
      incidentId,
      title,
      note,
      priority,
      status: 'OPEN',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resolveWatchlistNote(workspaceId: string, noteId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/watchlist/${noteId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'watchlist', noteId), {
      status: 'RESOLVED',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeWatchlistNote(workspaceId: string, noteId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/watchlist/${noteId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'watchlist', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
