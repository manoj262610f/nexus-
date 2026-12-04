import blueprint from '../../firebase-blueprint.json';

type EntityMap = typeof blueprint.entities;

function getStringLimits(
  entityName: keyof EntityMap,
  propName: string
): { maxLength: number; minLength: number; pattern?: RegExp } {
  const entity = blueprint.entities[entityName] as {
    properties: Record<string, { maxLength?: number; minLength?: number; pattern?: string }>;
  };
  const prop = entity.properties[propName] || {};
  return {
    maxLength: prop.maxLength ?? 255,
    minLength: prop.minLength ?? 1,
    pattern: prop.pattern ? new RegExp(prop.pattern) : undefined,
  };
}

export const BLUEPRINT_CONSTRAINTS = {
  userProfile: {
    uid: getStringLimits('UserPublicProfile', 'uid'),
    displayName: getStringLimits('UserPublicProfile', 'displayName'),
  },
  userPrivate: {
    email: getStringLimits('UserPrivateInfo', 'email'),
  },
  workspace: {
    id: getStringLimits('OperatorWorkspace', 'id'),
    name: getStringLimits('OperatorWorkspace', 'name'),
    maxPinnedServices: blueprint.entities.OperatorWorkspace.properties.pinnedServices.maxLength ?? 10,
  },
  watchlistNote: {
    id: getStringLimits('WatchlistNote', 'id'),
    incidentId: getStringLimits('WatchlistNote', 'incidentId'),
    title: getStringLimits('WatchlistNote', 'title'),
    note: getStringLimits('WatchlistNote', 'note'),
    priorities: blueprint.entities.WatchlistNote.properties.priority.enum as readonly string[],
  },
};

export function sanitizeId(raw: string, maxLength: number, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const base = cleaned || `${fallbackPrefix}-${Date.now()}`;
  return base.slice(0, maxLength);
}

export function sanitizeBoundedText(raw: string, maxLength: number, fallback = ''): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}
