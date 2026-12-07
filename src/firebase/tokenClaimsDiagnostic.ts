export interface FirebaseIdTokenClaimDiagnostic {
  tokenPresent: boolean;
  decodable: boolean;
  expectedProjectId: string;
  expectedIssuer: string;
  expectedAdminEmail: string;
  iss: string | null;
  aud: string | null;
  email: string | null;
  emailVerified: boolean;
  exp: number | null;
  notExpired: boolean;
  issMatchesProject: boolean;
  audMatchesProject: boolean;
  emailMatchesAdmin: boolean;
  allMatch: boolean;
  mismatches: string[];
}

const DEFAULT_NEXUS_PROJECT_ID = 'hypnic-factor-nlcf1';
const DEFAULT_BOOTSTRAP_ADMIN_EMAIL = 'manojreddy8022@gmail.com';

function decodeJwtPayload(segment: string): Record<string, unknown> | null {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (segment.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function diagnoseFirebaseIdTokenClaims(
  token: string | null | undefined,
  opts: {
    expectedProjectId?: string;
    expectedAdminEmail?: string;
    nowSec?: number;
  } = {}
): FirebaseIdTokenClaimDiagnostic {
  const expectedProjectId = (opts.expectedProjectId || '').trim() || DEFAULT_NEXUS_PROJECT_ID;
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  const expectedAdminEmail =
    (opts.expectedAdminEmail || '').trim().toLowerCase() || DEFAULT_BOOTSTRAP_ADMIN_EMAIL;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);

  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed) {
    return {
      tokenPresent: false,
      decodable: false,
      expectedProjectId,
      expectedIssuer,
      expectedAdminEmail,
      iss: null,
      aud: null,
      email: null,
      emailVerified: false,
      exp: null,
      notExpired: false,
      issMatchesProject: false,
      audMatchesProject: false,
      emailMatchesAdmin: false,
      allMatch: false,
      mismatches: ['Firebase ID token is missing.'],
    };
  }

  const parts = trimmed.split('.');
  const claims = parts.length === 3 ? decodeJwtPayload(parts[1]) : null;
  if (!claims) {
    return {
      tokenPresent: true,
      decodable: false,
      expectedProjectId,
      expectedIssuer,
      expectedAdminEmail,
      iss: null,
      aud: null,
      email: null,
      emailVerified: false,
      exp: null,
      notExpired: false,
      issMatchesProject: false,
      audMatchesProject: false,
      emailMatchesAdmin: false,
      allMatch: false,
      mismatches: ['Firebase ID token payload could not be decoded as JWT claims.'],
    };
  }

  const iss = typeof claims.iss === 'string' ? claims.iss.trim() : null;
  const aud = typeof claims.aud === 'string' ? claims.aud.trim() : null;
  const email = typeof claims.email === 'string' && claims.email.trim() ? claims.email.trim().toLowerCase() : null;
  const firebaseObj =
    claims.firebase && typeof claims.firebase === 'object' && !Array.isArray(claims.firebase)
      ? (claims.firebase as { sign_in_provider?: unknown })
      : null;
  const emailVerified = claims.email_verified === true && firebaseObj?.sign_in_provider !== 'anonymous';
  const exp = typeof claims.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp : null;

  const issMatchesProject = iss === expectedIssuer;
  const audMatchesProject = aud === expectedProjectId;
  const emailMatchesAdmin = email === expectedAdminEmail;
  const notExpired = exp !== null && exp > nowSec - 30;

  const mismatches: string[] = [];
  if (!issMatchesProject) {
    mismatches.push(`iss (${iss || 'missing'}) does not match ${expectedIssuer}`);
  }
  if (!audMatchesProject) {
    mismatches.push(`aud (${aud || 'missing'}) does not match ${expectedProjectId}`);
  }
  if (!emailMatchesAdmin) {
    mismatches.push(`email (${email || 'missing'}) does not match administrator ${expectedAdminEmail}`);
  }
  if (!emailVerified) {
    mismatches.push('email_verified is not true');
  }
  if (!notExpired) {
    mismatches.push('token exp is missing or expired');
  }

  return {
    tokenPresent: true,
    decodable: true,
    expectedProjectId,
    expectedIssuer,
    expectedAdminEmail,
    iss,
    aud,
    email,
    emailVerified,
    exp,
    notExpired,
    issMatchesProject,
    audMatchesProject,
    emailMatchesAdmin,
    allMatch: issMatchesProject && audMatchesProject && emailMatchesAdmin && emailVerified && notExpired,
    mismatches,
  };
}
