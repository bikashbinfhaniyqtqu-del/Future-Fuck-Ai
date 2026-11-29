export const OWNER_NAME = 'Bikash Bindhani';
export const OWNER_EMAIL = 'bindhanibikash71@gmail.com';

const PREVIEW_HOST_SUFFIXES = ['.run.app', '.google.com'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseAllowedHosts(): string[] {
  const raw = (import.meta.env.VITE_ALLOWED_HOSTS as string | undefined) || '';
  return raw
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0])
    .filter(Boolean);
}

function isHostMatched(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host)) return true;
  if (host.endsWith('.run.app')) return true;

  if (allowlist.length === 0) {
    return true;
  }

  return allowlist.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function isAncestorAllowed(allowlist: string[]): boolean {
  if (typeof window === 'undefined') return true;
  try {
    if (window.top === window.self) return true;

    const ancestors = window.location.ancestorOrigins;
    if (ancestors && ancestors.length > 0) {
      const topOrigin = ancestors[ancestors.length - 1];
      const topHost = new URL(topOrigin).hostname.toLowerCase();
      if (LOCAL_HOSTS.has(topHost)) return true;
      if (PREVIEW_HOST_SUFFIXES.some((suffix) => topHost.endsWith(suffix))) return true;
      if (allowlist.some((allowed) => topHost === allowed || topHost.endsWith(`.${allowed}`))) {
        return true;
      }
      return false;
    }

    if (document.referrer) {
      const refHost = new URL(document.referrer).hostname.toLowerCase();
      if (LOCAL_HOSTS.has(refHost)) return true;
      if (PREVIEW_HOST_SUFFIXES.some((suffix) => refHost.endsWith(suffix))) return true;
      if (allowlist.some((allowed) => refHost === allowed || refHost.endsWith(`.${allowed}`))) {
        return true;
      }
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export interface CloneCheckResult {
  authorized: boolean;
  reason?: 'domain' | 'iframe';
}

export function verifyDeploymentOrigin(): CloneCheckResult {
  if (typeof window === 'undefined') {
    return { authorized: true };
  }

  const allowlist = parseAllowedHosts();
  if (!isHostMatched(window.location.hostname, allowlist)) {
    return { authorized: false, reason: 'domain' };
  }

  if (!isAncestorAllowed(allowlist)) {
    return { authorized: false, reason: 'iframe' };
  }

  return { authorized: true };
}

export function announceProprietaryOwnership(): void {
  if (typeof console === 'undefined') return;
  try {
    console.log(
      '%cFuture Fuck AI — Proprietary Software',
      'color: #60A5FA; font-size: 16px; font-weight: 700;'
    );
    console.log(
      `%cOwner: ${OWNER_NAME} | All Rights Reserved.\nCloning, copying, or rehosting without prior written permission is prohibited.\nPermission Email: ${OWNER_EMAIL}`,
      'color: #E6E6E6; font-size: 12px;'
    );
  } catch {
    // Ignore console restrictions
  }
}
