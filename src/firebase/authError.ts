export interface FormattedFirebaseAuthError {
  code: string;
  title: string;
  message: string;
  isUnauthorizedDomain: boolean;
  hostname?: string;
}

export function extractFirebaseErrorCode(err: unknown): string {
  if (
    err &&
    typeof err === 'object' &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code.toLowerCase();
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match =
    msg.match(/\((auth\/[a-z0-9-]+)\)/i) || msg.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : '';
}

export function isUnauthorizedDomainError(err: unknown): boolean {
  return extractFirebaseErrorCode(err) === 'auth/unauthorized-domain';
}

export function formatFirebaseAuthError(
  err: unknown,
  currentHostname?: string
): FormattedFirebaseAuthError {
  const code = extractFirebaseErrorCode(err);
  const resolvedHost =
    currentHostname ??
    (typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : '');

  if (code === 'auth/unauthorized-domain') {
    const hostLabel = resolvedHost || 'the current browser hostname';
    return {
      code,
      isUnauthorizedDomain: true,
      hostname: resolvedHost || undefined,
      title: 'Domain Not Authorized in Firebase Auth',
      message: `Firebase rejected Google Sign-In from "${hostLabel}" (auth/unauthorized-domain). Add "${hostLabel}" under Firebase Console → Authentication → Settings → Authorized domains. No automatic retry was triggered; DEMO MODE remains fully functional offline.`,
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      isUnauthorizedDomain: false,
      title: 'Sign-In Popup Blocked',
      message:
        'Your browser blocked the Google Sign-In popup window. Allow popups for this site and click Sign in again.',
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      isUnauthorizedDomain: false,
      title: 'Sign-In Cancelled',
      message: 'The Google Sign-In popup was closed before completing authentication.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      isUnauthorizedDomain: false,
      title: 'Auth Network Error',
      message:
        'Could not reach Firebase Authentication servers. Verify network connectivity or continue using DEMO MODE.',
    };
  }

  const fallback = err instanceof Error ? err.message : 'Google sign-in failed.';
  return {
    code,
    isUnauthorizedDomain: false,
    title: 'Google Sign-In Failed',
    message: fallback,
  };
}
