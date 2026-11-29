import { auth } from '../firebase';

const RAW_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
export const API_BASE_URL = RAW_BASE.trim().replace(/\/$/, '');

export function buildApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalized}`;
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser) return {};
  try {
    const token = await currentUser.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const SUB_TOKEN_STORAGE_KEY = 'ff_sub_token';
let activeSubscriptionToken = (() => {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(SUB_TOKEN_STORAGE_KEY) || '' : '';
  } catch {
    return '';
  }
})();

export function setSubscriptionEntitlementToken(token: string | null | undefined): void {
  activeSubscriptionToken = token ? token.trim() : '';
  try {
    if (typeof window !== 'undefined') {
      if (activeSubscriptionToken) {
        window.localStorage.setItem(SUB_TOKEN_STORAGE_KEY, activeSubscriptionToken);
      } else {
        window.localStorage.removeItem(SUB_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const authHeaders = await getAuthHeaders();
  const mergedHeaders = new Headers(init.headers);
  for (const [key, value] of Object.entries(authHeaders)) {
    if (!mergedHeaders.has(key)) {
      mergedHeaders.set(key, value);
    }
  }
  if (activeSubscriptionToken && !mergedHeaders.has('X-Subscription-Token')) {
    mergedHeaders.set('X-Subscription-Token', activeSubscriptionToken);
  }

  return fetch(buildApiUrl(path), {
    ...init,
    headers: mergedHeaders,
    credentials: 'include',
  });
}
