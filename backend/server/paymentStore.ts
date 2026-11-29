import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getSigningSecret, recordTelemetryEvent } from './adminStore.ts';

const PAYMENT_STORE_PATH = path.resolve(
  process.env.PAYMENT_STORE_PATH || '/tmp/future-fuck-ai-payments.json'
);

export interface DefaultPlanSeed {
  id: string;
  name: string;
  priceInr: number;
  durationMinutes: number;
  description: string;
  sortOrder: number;
  active: boolean;
}

export const DEFAULT_PREMIUM_PLANS: DefaultPlanSeed[] = [
  {
    id: 'plan_mini',
    name: 'Mini',
    priceInr: 20,
    durationMinutes: 20,
    description: 'Quick 20-minute unlimited Q&A burst for fast coding & research.',
    sortOrder: 1,
    active: true,
  },
  {
    id: 'plan_basic',
    name: 'Basic',
    priceInr: 49,
    durationMinutes: 60,
    description: '1 full hour of unrestricted model routing & deep reasoning.',
    sortOrder: 2,
    active: true,
  },
  {
    id: 'plan_standard',
    name: 'Standard',
    priceInr: 99,
    durationMinutes: 180,
    description: '3 hours of priority uncensored intelligence & code synthesis.',
    sortOrder: 3,
    active: true,
  },
  {
    id: 'plan_pro',
    name: 'Pro',
    priceInr: 199,
    durationMinutes: 1440,
    description: '24-hour full-day unlimited access across every AI route.',
    sortOrder: 4,
    active: true,
  },
  {
    id: 'plan_weekly',
    name: 'Weekly',
    priceInr: 299,
    durationMinutes: 10080,
    description: '7 consecutive days of uninterrupted unlimited premium access.',
    sortOrder: 5,
    active: true,
  },
];

export interface ServerSubscriptionRecord {
  userId: string;
  planId: string;
  planName: string;
  requestId: string;
  activatedAtMs: number;
  expiresAtMs: number;
  approvedBy: string;
  entitlementToken: string;
}

export interface ProcessedPaymentRecord {
  requestId: string;
  userId: string;
  utr: string;
  amount: number;
  status: 'APPROVED' | 'REJECTED';
  reviewedBy: string;
  reviewedAtMs: number;
  reason?: string;
}

interface PaymentStoreState {
  processedRequests: Record<string, ProcessedPaymentRecord>;
  usedUtrs: Record<string, string>;
  subscriptions: Record<string, ServerSubscriptionRecord>;
}

let storeState: PaymentStoreState = loadPaymentStore();
let persistTimer: NodeJS.Timeout | null = null;

function loadPaymentStore(): PaymentStoreState {
  try {
    if (fs.existsSync(PAYMENT_STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(PAYMENT_STORE_PATH, 'utf8')) as Partial<PaymentStoreState>;
      return {
        processedRequests:
          raw.processedRequests && typeof raw.processedRequests === 'object'
            ? raw.processedRequests
            : {},
        usedUtrs: raw.usedUtrs && typeof raw.usedUtrs === 'object' ? raw.usedUtrs : {},
        subscriptions:
          raw.subscriptions && typeof raw.subscriptions === 'object' ? raw.subscriptions : {},
      };
    }
  } catch {
    // Fallback to clean store
  }
  return {
    processedRequests: {},
    usedUtrs: {},
    subscriptions: {},
  };
}

function schedulePersistStore(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const tmpPath = `${PAYMENT_STORE_PATH}.tmp`;
    fs.promises
      .writeFile(tmpPath, JSON.stringify(storeState, null, 2), 'utf8')
      .then(() => fs.promises.rename(tmpPath, PAYMENT_STORE_PATH))
      .catch(() => {
        // Non-fatal on ephemeral filesystems
      });
  }, 250);
  persistTimer.unref();
}

export interface EntitlementClaims {
  v: 1;
  uid: string;
  pid: string;
  pname: string;
  rid: string;
  iatMs: number;
  expMs: number;
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signSubscriptionEntitlement(claims: EntitlementClaims): string {
  const payload = encodeBase64Url(JSON.stringify(claims));
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`sub_v1:${payload}`)
    .digest('hex');
  return `${payload}.${sig}`;
}

export function verifySubscriptionEntitlement(token: string | undefined | null): EntitlementClaims | null {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0) return null;

  const payload = trimmed.slice(0, dotIdx);
  const sig = trimmed.slice(dotIdx + 1);
  if (!/^[a-f0-9]{64}$/.test(sig)) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`sub_v1:${payload}`)
    .digest('hex');

  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const parsed = JSON.parse(decodeBase64Url(payload)) as EntitlementClaims;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.pid !== 'string' ||
      typeof parsed.pname !== 'string' ||
      typeof parsed.rid !== 'string' ||
      typeof parsed.iatMs !== 'number' ||
      typeof parsed.expMs !== 'number' ||
      parsed.expMs <= parsed.iatMs
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_UTR_RE = /^[a-zA-Z0-9_-]{6,40}$/;

export function normalizeUtr(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export interface ApprovalInput {
  requestId: string;
  userId: string;
  userEmail: string;
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
}

export function issuePaymentApproval(
  adminEmail: string,
  input: ApprovalInput
):
  | {
      ok: true;
      activatedAtMs: number;
      expiresAtMs: number;
      entitlementToken: string;
      approvedBy: string;
      serverNowMs: number;
    }
  | { ok: false; status: number; error: string } {
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const planId = typeof input.planId === 'string' ? input.planId.trim() : '';
  const planName = typeof input.planName === 'string' ? input.planName.trim().slice(0, 60) : '';
  const utr = normalizeUtr(typeof input.utr === 'string' ? input.utr : '');
  const amount = Number(input.amount);
  const durationMinutes = Number(input.durationMinutes);

  if (!VALID_ID_RE.test(requestId) || !VALID_ID_RE.test(userId) || !VALID_ID_RE.test(planId)) {
    return { ok: false, status: 400, error: 'Invalid request, user, or plan identifier.' };
  }
  if (!planName) {
    return { ok: false, status: 400, error: 'Plan name is required.' };
  }
  if (!VALID_UTR_RE.test(utr)) {
    return { ok: false, status: 400, error: 'Invalid UTR format (must be 6-40 alphanumeric chars).' };
  }
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000) {
    return { ok: false, status: 400, error: 'Invalid payment amount.' };
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 525_600) {
    return { ok: false, status: 400, error: 'Invalid plan duration.' };
  }

  const existingReq = storeState.processedRequests[requestId];
  if (existingReq) {
    return {
      ok: false,
      status: 409,
      error: `Payment request already ${existingReq.status} by ${existingReq.reviewedBy}.`,
    };
  }

  const existingUtrReqId = storeState.usedUtrs[utr];
  if (existingUtrReqId && existingUtrReqId !== requestId) {
    return {
      ok: false,
      status: 409,
      error: `Duplicate UTR detected (${utr}). Already linked to request ${existingUtrReqId}.`,
    };
  }

  const serverNowMs = Date.now();
  const currentSub = storeState.subscriptions[userId];
  // If user already holds unexpired active time, extend cleanly from current expiration or start now
  const baseStartMs =
    currentSub && currentSub.expiresAtMs > serverNowMs ? currentSub.expiresAtMs : serverNowMs;
  const activatedAtMs = serverNowMs;
  const expiresAtMs = baseStartMs + durationMinutes * 60_000;

  const claims: EntitlementClaims = {
    v: 1,
    uid: userId,
    pid: planId,
    pname: planName,
    rid: requestId,
    iatMs: activatedAtMs,
    expMs: expiresAtMs,
  };
  const entitlementToken = signSubscriptionEntitlement(claims);

  storeState.processedRequests[requestId] = {
    requestId,
    userId,
    utr,
    amount,
    status: 'APPROVED',
    reviewedBy: adminEmail,
    reviewedAtMs: serverNowMs,
  };
  storeState.usedUtrs[utr] = requestId;
  storeState.subscriptions[userId] = {
    userId,
    planId,
    planName,
    requestId,
    activatedAtMs,
    expiresAtMs,
    approvedBy: adminEmail,
    entitlementToken,
  };
  schedulePersistStore();

  recordTelemetryEvent(
    'PAYMENT_APPROVED',
    `${adminEmail} approved ₹${amount} (${planName}) UTR=${utr} for ${userId.slice(0, 10)}`
  );

  return {
    ok: true,
    activatedAtMs,
    expiresAtMs,
    entitlementToken,
    approvedBy: adminEmail,
    serverNowMs,
  };
}

export function recordPaymentRejection(
  adminEmail: string,
  input: { requestId: string; userId: string; utr: string; amount: number; reason: string }
):
  | { ok: true; reviewedAtMs: number; reviewedBy: string }
  | { ok: false; status: number; error: string } {
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const utr = normalizeUtr(typeof input.utr === 'string' ? input.utr : '');
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 300) : '';
  const amount = Number(input.amount) || 0;

  if (!VALID_ID_RE.test(requestId) || !VALID_ID_RE.test(userId)) {
    return { ok: false, status: 400, error: 'Invalid request or user ID.' };
  }
  if (!reason) {
    return { ok: false, status: 400, error: 'Rejection remarks are required.' };
  }

  const existingReq = storeState.processedRequests[requestId];
  if (existingReq) {
    return {
      ok: false,
      status: 409,
      error: `Payment request already ${existingReq.status} by ${existingReq.reviewedBy}.`,
    };
  }

  const serverNowMs = Date.now();
  storeState.processedRequests[requestId] = {
    requestId,
    userId,
    utr,
    amount,
    status: 'REJECTED',
    reviewedBy: adminEmail,
    reviewedAtMs: serverNowMs,
    reason,
  };
  if (utr && VALID_UTR_RE.test(utr)) {
    storeState.usedUtrs[utr] = requestId;
  }
  schedulePersistStore();

  recordTelemetryEvent(
    'PAYMENT_REJECTED',
    `${adminEmail} rejected UTR=${utr || 'n/a'} (${reason.slice(0, 60)})`
  );

  return { ok: true, reviewedAtMs: serverNowMs, reviewedBy: adminEmail };
}

export interface SubscriptionVerificationResult {
  serverNowMs: number;
  active: boolean;
  status: 'ACTIVE' | 'EXPIRED' | 'NONE';
  planId?: string;
  planName?: string;
  activatedAtMs?: number;
  expiresAtMs?: number;
  remainingMs: number;
}

export function checkActiveSubscription(
  verifiedUid: string | null,
  entitlementToken?: string | null
): SubscriptionVerificationResult {
  const serverNowMs = Date.now();
  if (!verifiedUid) {
    return { serverNowMs, active: false, status: 'NONE', remainingMs: 0 };
  }

  const stored = storeState.subscriptions[verifiedUid] || null;
  const claims = verifySubscriptionEntitlement(entitlementToken);
  const validClaims = claims && claims.uid === verifiedUid ? claims : null;

  let bestPlanId: string | undefined;
  let bestPlanName: string | undefined;
  let bestActivatedAtMs: number | undefined;
  let bestExpiresAtMs: number | undefined;

  if (stored && validClaims) {
    if (stored.expiresAtMs >= validClaims.expMs) {
      bestPlanId = stored.planId;
      bestPlanName = stored.planName;
      bestActivatedAtMs = stored.activatedAtMs;
      bestExpiresAtMs = stored.expiresAtMs;
    } else {
      bestPlanId = validClaims.pid;
      bestPlanName = validClaims.pname;
      bestActivatedAtMs = validClaims.iatMs;
      bestExpiresAtMs = validClaims.expMs;
    }
  } else if (stored) {
    bestPlanId = stored.planId;
    bestPlanName = stored.planName;
    bestActivatedAtMs = stored.activatedAtMs;
    bestExpiresAtMs = stored.expiresAtMs;
  } else if (validClaims) {
    bestPlanId = validClaims.pid;
    bestPlanName = validClaims.pname;
    bestActivatedAtMs = validClaims.iatMs;
    bestExpiresAtMs = validClaims.expMs;
  }

  if (!bestExpiresAtMs || !bestActivatedAtMs) {
    return { serverNowMs, active: false, status: 'NONE', remainingMs: 0 };
  }

  const remainingMs = Math.max(0, bestExpiresAtMs - serverNowMs);
  if (remainingMs <= 0) {
    return {
      serverNowMs,
      active: false,
      status: 'EXPIRED',
      planId: bestPlanId,
      planName: bestPlanName,
      activatedAtMs: bestActivatedAtMs,
      expiresAtMs: bestExpiresAtMs,
      remainingMs: 0,
    };
  }

  return {
    serverNowMs,
    active: true,
    status: 'ACTIVE',
    planId: bestPlanId,
    planName: bestPlanName,
    activatedAtMs: bestActivatedAtMs,
    expiresAtMs: bestExpiresAtMs,
    remainingMs,
  };
}
