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

export interface StoredPaymentRequest {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
  screenshotData: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason: string;
  reviewedBy: string;
  submittedAtMs: number;
  reviewedAtMs?: number;
  activatedAtMs?: number;
  expiresAtMs?: number;
}

export interface StoredPaymentHistoryItem {
  id: string;
  requestId: string;
  userId: string;
  userEmail: string;
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
  status: 'APPROVED' | 'REJECTED';
  remarks: string;
  reviewedBy: string;
  createdAtMs: number;
}

export interface StoredAdminLogItem {
  id: string;
  action: string;
  actorEmail: string;
  targetId: string;
  detail: string;
  createdAtMs: number;
}

export interface ServerSubscriptionRecord {
  userId: string;
  userEmail?: string;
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

export interface StoredPaymentSettings {
  id: 'global';
  upiId: string;
  merchantName: string;
  qrImageData: string;
  instructions: string;
  paymentsEnabled: boolean;
  updatedBy: string;
  updatedAtMs: number;
}

export interface KnownVisitorRecord {
  userId: string;
  label: string;
  email?: string;
  lastSeenMs: number;
}

interface PaymentStoreState {
  processedRequests: Record<string, ProcessedPaymentRecord>;
  usedUtrs: Record<string, string>;
  subscriptions: Record<string, ServerSubscriptionRecord>;
  revokedBeforeMs: Record<string, number>;
  paymentRequests: Record<string, StoredPaymentRequest>;
  paymentHistory: StoredPaymentHistoryItem[];
  adminLogs: StoredAdminLogItem[];
  paymentSettings: StoredPaymentSettings;
  knownVisitors: Record<string, KnownVisitorRecord>;
}

const ENV_UPI_ID = (process.env.DEFAULT_UPI_ID || '').trim().slice(0, 120);
const ENV_MERCHANT_NAME = (process.env.DEFAULT_MERCHANT_NAME || 'Future Fuck AI').trim().slice(0, 120);
const ENV_QR_IMAGE_DATA = (process.env.DEFAULT_UPI_QR_IMAGE || '').trim().slice(0, 500_000);
const ENV_PAYMENTS_ENABLED =
  process.env.DEFAULT_UPI_PAYMENTS_ENABLED === 'false' ? false : true;

const DEFAULT_PAYMENT_SETTINGS: StoredPaymentSettings = {
  id: 'global',
  upiId: ENV_UPI_ID,
  merchantName: ENV_MERCHANT_NAME || 'Future Fuck AI',
  qrImageData: ENV_QR_IMAGE_DATA,
  instructions:
    '1. Scan QR or copy UPI ID and pay the exact plan amount.\n2. Enter your 12-digit UTR number after payment.\n3. Wait for manual verification (usually 1-5 mins).',
  paymentsEnabled: ENV_PAYMENTS_ENABLED,
  updatedBy: '',
  updatedAtMs: 0,
};

let hadLocalPaymentStoreOnBoot = false;
let storeState: PaymentStoreState = loadPaymentStore();
let persistTimer: NodeJS.Timeout | null = null;
let paymentVaultDirtyHook: (() => void) | null = null;

function normalizePaymentStoreState(raw: Partial<PaymentStoreState>): PaymentStoreState {
  const rawSettings: Partial<StoredPaymentSettings> =
    raw.paymentSettings && typeof raw.paymentSettings === 'object' ? raw.paymentSettings : {};
  return {
    processedRequests:
      raw.processedRequests && typeof raw.processedRequests === 'object'
        ? raw.processedRequests
        : {},
    usedUtrs: raw.usedUtrs && typeof raw.usedUtrs === 'object' ? raw.usedUtrs : {},
    subscriptions:
      raw.subscriptions && typeof raw.subscriptions === 'object' ? raw.subscriptions : {},
    revokedBeforeMs:
      raw.revokedBeforeMs && typeof raw.revokedBeforeMs === 'object'
        ? raw.revokedBeforeMs
        : {},
    paymentRequests:
      raw.paymentRequests && typeof raw.paymentRequests === 'object'
        ? raw.paymentRequests
        : {},
    paymentHistory: Array.isArray(raw.paymentHistory) ? raw.paymentHistory : [],
    adminLogs: Array.isArray(raw.adminLogs) ? raw.adminLogs : [],
    paymentSettings: {
      ...DEFAULT_PAYMENT_SETTINGS,
      ...rawSettings,
      id: 'global',
      upiId: (typeof rawSettings.upiId === 'string' ? rawSettings.upiId : '') || ENV_UPI_ID,
      merchantName:
        (typeof rawSettings.merchantName === 'string' && rawSettings.merchantName) ||
        ENV_MERCHANT_NAME ||
        'Future Fuck AI',
      qrImageData:
        (typeof rawSettings.qrImageData === 'string' ? rawSettings.qrImageData : '') ||
        ENV_QR_IMAGE_DATA,
    },
    knownVisitors:
      raw.knownVisitors && typeof raw.knownVisitors === 'object' ? raw.knownVisitors : {},
  };
}

function loadPaymentStore(): PaymentStoreState {
  try {
    if (fs.existsSync(PAYMENT_STORE_PATH)) {
      hadLocalPaymentStoreOnBoot = true;
      const raw = JSON.parse(fs.readFileSync(PAYMENT_STORE_PATH, 'utf8')) as Partial<PaymentStoreState>;
      return normalizePaymentStoreState(raw);
    }
  } catch {
    // Fallback to clean store
  }
  return {
    processedRequests: {},
    usedUtrs: {},
    subscriptions: {},
    revokedBeforeMs: {},
    paymentRequests: {},
    paymentHistory: [],
    adminLogs: [],
    paymentSettings: { ...DEFAULT_PAYMENT_SETTINGS },
    knownVisitors: {},
  };
}

function schedulePersistStore(notifyCloud = true): void {
  if (notifyCloud && paymentVaultDirtyHook) {
    paymentVaultDirtyHook();
  }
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

export function registerPaymentVaultDirtyHook(fn: () => void): void {
  paymentVaultDirtyHook = fn;
}

export function hasLocalPaymentStoreOnBoot(): boolean {
  return hadLocalPaymentStoreOnBoot;
}

export function exportPaymentStoreForVault(): PaymentStoreState {
  // Keep screenshots on PENDING requests only (up to 8 newest) so cloud backup stays compact & fast
  let pendingScreenshotsKept = 0;
  const compactRequests: Record<string, StoredPaymentRequest> = {};
  const sortedReqs = Object.values(storeState.paymentRequests)
    .sort((a, b) => b.submittedAtMs - a.submittedAtMs)
    .slice(0, 120);

  for (const r of sortedReqs) {
    let keepShot = '';
    if (r.status === 'PENDING' && r.screenshotData && pendingScreenshotsKept < 8) {
      keepShot = r.screenshotData;
      pendingScreenshotsKept += 1;
    }
    compactRequests[r.id] = {
      ...r,
      screenshotData: keepShot,
    };
  }

  return {
    processedRequests: storeState.processedRequests,
    usedUtrs: storeState.usedUtrs,
    subscriptions: storeState.subscriptions,
    revokedBeforeMs: storeState.revokedBeforeMs,
    paymentRequests: compactRequests,
    paymentHistory: storeState.paymentHistory.slice(0, 120),
    adminLogs: storeState.adminLogs.slice(0, 120),
    paymentSettings: storeState.paymentSettings,
    knownVisitors: storeState.knownVisitors,
  };
}

export function hydratePaymentStoreFromVault(raw: Partial<PaymentStoreState>): void {
  if (!raw || typeof raw !== 'object') return;
  const normalized = normalizePaymentStoreState(raw);
  // Preserve any visitor activity captured during startup before vault hydration finished
  normalized.knownVisitors = {
    ...normalized.knownVisitors,
    ...storeState.knownVisitors,
  };
  storeState = normalized;
  schedulePersistStore(false);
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
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function formatIpLabel(userId: string): string {
  if (userId.startsWith('ip_')) {
    return `Auto-IP (${userId.slice(3, 11).toUpperCase()})`;
  }
  return `Session (${userId.slice(0, 8)})`;
}

export interface SubmitAutoIpPaymentInput {
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
  screenshotData?: string;
  payerLabel?: string;
  userEmail?: string;
}

export function submitAutoIpPaymentRequest(
  callerUserId: string,
  input: SubmitAutoIpPaymentInput
): { ok: true; request: StoredPaymentRequest } | { ok: false; status: number; error: string } {
  if (!VALID_ID_RE.test(callerUserId)) {
    return { ok: false, status: 400, error: 'Invalid visitor session.' };
  }

  const planId = typeof input.planId === 'string' ? input.planId.trim() : '';
  const planName = typeof input.planName === 'string' ? input.planName.trim().slice(0, 60) : '';
  const utr = normalizeUtr(typeof input.utr === 'string' ? input.utr : '');
  const amount = Math.floor(Number(input.amount));
  const durationMinutes = Math.floor(Number(input.durationMinutes));
  const screenshotData =
    typeof input.screenshotData === 'string' &&
    input.screenshotData.startsWith('data:image/') &&
    input.screenshotData.length <= 450_000
      ? input.screenshotData
      : '';
  const cleanEmail =
    typeof input.userEmail === 'string' && input.userEmail.trim()
      ? input.userEmail.trim().slice(0, 120)
      : '';
  const payerLabel =
    typeof input.payerLabel === 'string' && input.payerLabel.trim()
      ? input.payerLabel.trim().slice(0, 80)
      : cleanEmail || formatIpLabel(callerUserId);

  if (!VALID_ID_RE.test(planId) || !planName) {
    return { ok: false, status: 400, error: 'Please select a valid premium plan.' };
  }
  if (!VALID_UTR_RE.test(utr)) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid UTR / UPI Reference Number (6-40 letters/digits).',
    };
  }
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000) {
    return { ok: false, status: 400, error: 'Invalid plan payment amount.' };
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 525_600) {
    return { ok: false, status: 400, error: 'Invalid plan duration.' };
  }

  if (storeState.usedUtrs[utr]) {
    return {
      ok: false,
      status: 409,
      error: `UTR "${utr}" has already been submitted. Duplicate UTR submissions are blocked.`,
    };
  }

  const nowMs = Date.now();
  const requestId = `req_${nowMs.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const reqRecord: StoredPaymentRequest = {
    id: requestId,
    userId: callerUserId,
    userEmail: cleanEmail || formatIpLabel(callerUserId),
    userName: payerLabel,
    planId,
    planName,
    amount,
    durationMinutes,
    utr,
    screenshotData,
    status: 'PENDING',
    rejectionReason: '',
    reviewedBy: '',
    submittedAtMs: nowMs,
  };

  storeState.usedUtrs[utr] = requestId;
  storeState.paymentRequests[requestId] = reqRecord;

  // Keep memory bounded if huge traffic arrives
  const reqIds = Object.keys(storeState.paymentRequests);
  if (reqIds.length > 2000) {
    const oldest = reqIds
      .map((id) => storeState.paymentRequests[id])
      .sort((a, b) => a.submittedAtMs - b.submittedAtMs)
      .slice(0, 200);
    for (const old of oldest) {
      if (old.status !== 'PENDING') {
        delete storeState.paymentRequests[old.id];
      }
    }
  }

  schedulePersistStore();
  recordTelemetryEvent(
    'PAYMENT_SUBMITTED',
    `${payerLabel} submitted ₹${amount} (${planName}) UTR=${utr}`
  );

  return { ok: true, request: reqRecord };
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

  const userEmailLabel =
    typeof input.userEmail === 'string' && input.userEmail.trim()
      ? input.userEmail.trim().slice(0, 120)
      : formatIpLabel(userId);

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
    userEmail: userEmailLabel,
    planId,
    planName,
    requestId,
    activatedAtMs,
    expiresAtMs,
    approvedBy: adminEmail,
    entitlementToken,
  };

  if (storeState.paymentRequests[requestId]) {
    storeState.paymentRequests[requestId] = {
      ...storeState.paymentRequests[requestId],
      status: 'APPROVED',
      reviewedBy: adminEmail,
      reviewedAtMs: serverNowMs,
      activatedAtMs,
      expiresAtMs,
    };
  }

  storeState.paymentHistory.unshift({
    id: requestId,
    requestId,
    userId,
    userEmail: userEmailLabel,
    planId,
    planName,
    amount,
    durationMinutes,
    utr,
    status: 'APPROVED',
    remarks: 'Approved after manual UPI verification',
    reviewedBy: adminEmail,
    createdAtMs: serverNowMs,
  });
  if (storeState.paymentHistory.length > 500) {
    storeState.paymentHistory.length = 500;
  }

  storeState.adminLogs.unshift({
    id: `log_${serverNowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action: 'APPROVE_PAYMENT',
    actorEmail: adminEmail,
    targetId: requestId,
    detail: `Approved ₹${amount} (${planName}) for ${userEmailLabel} | UTR: ${utr}`,
    createdAtMs: serverNowMs,
  });
  if (storeState.adminLogs.length > 500) {
    storeState.adminLogs.length = 500;
  }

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
  const storedReq = storeState.paymentRequests[requestId];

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

  if (storedReq) {
    storeState.paymentRequests[requestId] = {
      ...storedReq,
      status: 'REJECTED',
      rejectionReason: reason,
      reviewedBy: adminEmail,
      reviewedAtMs: serverNowMs,
    };
  }

  storeState.paymentHistory.unshift({
    id: requestId,
    requestId,
    userId,
    userEmail: storedReq?.userEmail || formatIpLabel(userId),
    planId: storedReq?.planId || 'unknown',
    planName: storedReq?.planName || 'Plan',
    amount,
    durationMinutes: storedReq?.durationMinutes || 0,
    utr: utr || 'N/A',
    status: 'REJECTED',
    remarks: reason,
    reviewedBy: adminEmail,
    createdAtMs: serverNowMs,
  });
  if (storeState.paymentHistory.length > 500) {
    storeState.paymentHistory.length = 500;
  }

  storeState.adminLogs.unshift({
    id: `log_${serverNowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action: 'REJECT_PAYMENT',
    actorEmail: adminEmail,
    targetId: requestId,
    detail: `Rejected ₹${amount} UTR=${utr || 'n/a'} | Reason: ${reason}`,
    createdAtMs: serverNowMs,
  });
  if (storeState.adminLogs.length > 500) {
    storeState.adminLogs.length = 500;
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
  entitlementToken?: string;
}

export function checkActiveSubscription(
  callerUserId: string | null,
  entitlementToken?: string | null
): SubscriptionVerificationResult {
  const serverNowMs = Date.now();
  if (!callerUserId) {
    return { serverNowMs, active: false, status: 'NONE', remainingMs: 0 };
  }

  const revokedCutoff = storeState.revokedBeforeMs[callerUserId] || 0;
  const stored = storeState.subscriptions[callerUserId] || null;
  const claims = verifySubscriptionEntitlement(entitlementToken);
  const validClaims =
    claims && claims.uid === callerUserId && claims.iatMs > revokedCutoff ? claims : null;

  let bestPlanId: string | undefined;
  let bestPlanName: string | undefined;
  let bestActivatedAtMs: number | undefined;
  let bestExpiresAtMs: number | undefined;
  let bestToken: string | undefined;

  if (stored && validClaims) {
    if (stored.expiresAtMs >= validClaims.expMs) {
      bestPlanId = stored.planId;
      bestPlanName = stored.planName;
      bestActivatedAtMs = stored.activatedAtMs;
      bestExpiresAtMs = stored.expiresAtMs;
      bestToken = stored.entitlementToken;
    } else {
      bestPlanId = validClaims.pid;
      bestPlanName = validClaims.pname;
      bestActivatedAtMs = validClaims.iatMs;
      bestExpiresAtMs = validClaims.expMs;
      bestToken = entitlementToken?.trim() || undefined;
    }
  } else if (stored) {
    bestPlanId = stored.planId;
    bestPlanName = stored.planName;
    bestActivatedAtMs = stored.activatedAtMs;
    bestExpiresAtMs = stored.expiresAtMs;
    bestToken = stored.entitlementToken;
  } else if (validClaims) {
    bestPlanId = validClaims.pid;
    bestPlanName = validClaims.pname;
    bestActivatedAtMs = validClaims.iatMs;
    bestExpiresAtMs = validClaims.expMs;
    bestToken = entitlementToken?.trim() || undefined;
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
    entitlementToken: bestToken,
  };
}

export function getVisitorPaymentSnapshot(
  callerUserId: string,
  entitlementToken?: string | null
) {
  const subscription = checkActiveSubscription(callerUserId, entitlementToken);
  const requests = Object.values(storeState.paymentRequests)
    .filter((r) => r.userId === callerUserId)
    .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
  const history = storeState.paymentHistory
    .filter((h) => h.userId === callerUserId)
    .slice(0, 50);

  return {
    visitorId: callerUserId,
    visitorLabel: formatIpLabel(callerUserId),
    serverNowMs: subscription.serverNowMs,
    subscription,
    requests,
    history,
  };
}

export function getAdminPaymentsSnapshot() {
  const serverNowMs = Date.now();
  const requests = Object.values(storeState.paymentRequests).sort(
    (a, b) => b.submittedAtMs - a.submittedAtMs
  );
  const subscriptions = Object.values(storeState.subscriptions)
    .map((s) => ({
      ...s,
      userEmail: s.userEmail || formatIpLabel(s.userId),
      status: (s.expiresAtMs > serverNowMs ? 'ACTIVE' : 'EXPIRED') as 'ACTIVE' | 'EXPIRED',
      updatedAtMs: s.activatedAtMs,
    }))
    .sort((a, b) => b.activatedAtMs - a.activatedAtMs);

  return {
    serverNowMs,
    requests,
    subscriptions,
    history: storeState.paymentHistory,
    logs: storeState.adminLogs,
  };
}

export function getStoredPaymentSettings(): StoredPaymentSettings {
  return storeState.paymentSettings;
}

export function updateStoredPaymentSettings(
  actor: string,
  patch: Partial<Omit<StoredPaymentSettings, 'id' | 'updatedBy' | 'updatedAtMs'>>
): StoredPaymentSettings {
  const prev = storeState.paymentSettings;
  const nowMs = Date.now();
  const next: StoredPaymentSettings = {
    id: 'global',
    upiId:
      typeof patch.upiId === 'string' ? patch.upiId.trim().slice(0, 120) : prev.upiId,
    merchantName:
      typeof patch.merchantName === 'string'
        ? patch.merchantName.trim().slice(0, 120)
        : prev.merchantName,
    qrImageData:
      typeof patch.qrImageData === 'string'
        ? patch.qrImageData.trim().slice(0, 500_000)
        : prev.qrImageData,
    instructions:
      typeof patch.instructions === 'string'
        ? patch.instructions.trim().slice(0, 2000)
        : prev.instructions,
    paymentsEnabled:
      typeof patch.paymentsEnabled === 'boolean' ? patch.paymentsEnabled : prev.paymentsEnabled,
    updatedBy: actor.trim().slice(0, 254) || 'admin',
    updatedAtMs: nowMs,
  };
  storeState.paymentSettings = next;

  storeState.adminLogs.unshift({
    id: `log_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action: 'UPDATE_PAYMENT_SETTINGS',
    actorEmail: next.updatedBy,
    targetId: 'global',
    detail: `Payments ${next.paymentsEnabled ? 'ON' : 'OFF'} | UPI: ${next.upiId || 'unset'} | QR: ${
      next.qrImageData ? 'SET' : 'EMPTY'
    }`,
    createdAtMs: nowMs,
  });
  if (storeState.adminLogs.length > 500) {
    storeState.adminLogs.length = 500;
  }

  schedulePersistStore();
  recordTelemetryEvent(
    'PAYMENT_SETTINGS',
    `${next.updatedBy} updated QR/UPI (QR=${next.qrImageData ? 'set' : 'empty'}, UPI=${next.upiId || 'unset'})`
  );
  return next;
}

export function getPaymentRequestById(requestId: string): StoredPaymentRequest | null {
  return storeState.paymentRequests[requestId.trim()] || null;
}

export function getPendingPaymentRequests(): StoredPaymentRequest[] {
  return Object.values(storeState.paymentRequests)
    .filter((r) => r.status === 'PENDING')
    .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
}

export function getActiveSubscriptionsList(): Array<ServerSubscriptionRecord & { remainingMs: number }> {
  const nowMs = Date.now();
  return Object.values(storeState.subscriptions)
    .filter((s) => s.expiresAtMs > nowMs)
    .map((s) => ({
      ...s,
      userEmail: s.userEmail || formatIpLabel(s.userId),
      remainingMs: s.expiresAtMs - nowMs,
    }))
    .sort((a, b) => b.expiresAtMs - a.expiresAtMs);
}

export function trackKnownVisitor(userId: string, email?: string | null, displayName?: string | null): void {
  if (!userId || !VALID_ID_RE.test(userId)) return;
  const nowMs = Date.now();
  const cleanEmail = email?.trim().slice(0, 120) || undefined;
  const cleanName = displayName?.trim().slice(0, 80) || '';
  const prev = storeState.knownVisitors[userId];
  const label = cleanEmail
    ? cleanName
      ? `${cleanName} (${cleanEmail})`
      : cleanEmail
    : prev?.label || formatIpLabel(userId);

  storeState.knownVisitors[userId] = {
    userId,
    label,
    email: cleanEmail || prev?.email,
    lastSeenMs: nowMs,
  };

  const keys = Object.keys(storeState.knownVisitors);
  if (keys.length > 300) {
    const sorted = keys
      .map((k) => storeState.knownVisitors[k])
      .sort((a, b) => b.lastSeenMs - a.lastSeenMs)
      .slice(0, 200);
    storeState.knownVisitors = Object.fromEntries(sorted.map((v) => [v.userId, v]));
  }
  schedulePersistStore();
}

export function getKnownPaymentUsers(): Array<{
  userId: string;
  label: string;
  active: boolean;
  expiresAtMs?: number;
}> {
  const nowMs = Date.now();
  const map = new Map<string, { userId: string; label: string; active: boolean; expiresAtMs?: number }>();

  for (const sub of Object.values(storeState.subscriptions)) {
    const active = sub.expiresAtMs > nowMs;
    map.set(sub.userId, {
      userId: sub.userId,
      label: sub.userEmail || formatIpLabel(sub.userId),
      active,
      expiresAtMs: sub.expiresAtMs,
    });
  }

  for (const req of Object.values(storeState.paymentRequests).sort((a, b) => b.submittedAtMs - a.submittedAtMs)) {
    if (!map.has(req.userId)) {
      map.set(req.userId, {
        userId: req.userId,
        label: req.userName && req.userName !== req.userEmail ? `${req.userName} (${req.userEmail})` : req.userEmail,
        active: false,
      });
    }
  }

  for (const v of Object.values(storeState.knownVisitors).sort((a, b) => b.lastSeenMs - a.lastSeenMs)) {
    if (!map.has(v.userId)) {
      map.set(v.userId, {
        userId: v.userId,
        label: v.label,
        active: false,
      });
    }
  }

  return [...map.values()].slice(0, 20);
}

export function resolveTargetUserKey(rawQuery: string): { userId: string; label: string } | null {
  const q = rawQuery.trim();
  if (!q) return null;

  if (storeState.subscriptions[q]) {
    const sub = storeState.subscriptions[q];
    return { userId: sub.userId, label: sub.userEmail || formatIpLabel(sub.userId) };
  }

  if (storeState.knownVisitors[q]) {
    const v = storeState.knownVisitors[q];
    return { userId: v.userId, label: v.label };
  }

  const lower = q.toLowerCase().replace(/^auto-ip\s*\(?/i, '').replace(/\)$/, '');

  for (const sub of Object.values(storeState.subscriptions)) {
    if (
      sub.userId.toLowerCase() === lower ||
      sub.userId.toLowerCase().startsWith(`ip_${lower}`) ||
      (sub.userEmail && sub.userEmail.toLowerCase().includes(lower))
    ) {
      return { userId: sub.userId, label: sub.userEmail || formatIpLabel(sub.userId) };
    }
  }

  const sortedReqs = Object.values(storeState.paymentRequests).sort(
    (a, b) => b.submittedAtMs - a.submittedAtMs
  );
  for (const req of sortedReqs) {
    if (
      req.userId.toLowerCase() === lower ||
      req.userId.toLowerCase().startsWith(`ip_${lower}`) ||
      req.userEmail.toLowerCase().includes(lower) ||
      req.userName.toLowerCase().includes(lower)
    ) {
      return {
        userId: req.userId,
        label: req.userName && req.userName !== req.userEmail ? `${req.userName} (${req.userEmail})` : req.userEmail,
      };
    }
  }

  for (const v of Object.values(storeState.knownVisitors).sort((a, b) => b.lastSeenMs - a.lastSeenMs)) {
    if (
      v.userId.toLowerCase() === lower ||
      v.userId.toLowerCase().startsWith(`ip_${lower}`) ||
      (v.email && v.email.toLowerCase().includes(lower)) ||
      v.label.toLowerCase().includes(lower)
    ) {
      return { userId: v.userId, label: v.label };
    }
  }

  // If caller passed a valid Firebase UID or full ip_<hash>, allow direct manual grant even before first request
  if (VALID_ID_RE.test(q)) {
    return { userId: q, label: formatIpLabel(q) };
  }

  return null;
}

export function grantManualSubscription(
  adminActor: string,
  targetQuery: string,
  durationMinutes: number,
  planName = 'VIP Manual'
):
  | { ok: true; subscription: ServerSubscriptionRecord; label: string }
  | { ok: false; error: string } {
  const resolved = resolveTargetUserKey(targetQuery);
  if (!resolved) {
    return {
      ok: false,
      error: `Could not find or validate user "${targetQuery}". Pass a valid User ID, short IP code (e.g. 27FD99AD), or visitor name.`,
    };
  }
  const mins = Math.floor(Number(durationMinutes));
  if (!Number.isFinite(mins) || mins < 1 || mins > 525_600) {
    return { ok: false, error: 'Duration must be between 1 minute and 365 days (525600m).' };
  }

  const nowMs = Date.now();
  const current = storeState.subscriptions[resolved.userId];
  const baseStart = current && current.expiresAtMs > nowMs ? current.expiresAtMs : nowMs;
  const expiresAtMs = baseStart + mins * 60_000;
  const requestId = `manual_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanPlanName = planName.trim().slice(0, 60) || 'VIP Manual';

  const entitlementToken = signSubscriptionEntitlement({
    v: 1,
    uid: resolved.userId,
    pid: 'plan_manual',
    pname: cleanPlanName,
    rid: requestId,
    iatMs: nowMs,
    expMs: expiresAtMs,
  });

  const record: ServerSubscriptionRecord = {
    userId: resolved.userId,
    userEmail: resolved.label,
    planId: 'plan_manual',
    planName: cleanPlanName,
    requestId,
    activatedAtMs: nowMs,
    expiresAtMs,
    approvedBy: adminActor,
    entitlementToken,
  };

  storeState.subscriptions[resolved.userId] = record;
  storeState.adminLogs.unshift({
    id: `log_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action: 'GRANT_PREMIUM',
    actorEmail: adminActor,
    targetId: resolved.userId,
    detail: `Manually granted ${cleanPlanName} (${mins} mins) to ${resolved.label}`,
    createdAtMs: nowMs,
  });
  if (storeState.adminLogs.length > 500) storeState.adminLogs.length = 500;

  schedulePersistStore();
  recordTelemetryEvent(
    'PREMIUM_GRANTED',
    `${adminActor} granted ${cleanPlanName} (${mins}m) to ${resolved.label}`
  );

  return { ok: true, subscription: record, label: resolved.label };
}

export function revokeUserSubscription(
  adminActor: string,
  targetQuery: string
): { ok: true; userId: string; label: string } | { ok: false; error: string } {
  const resolved = resolveTargetUserKey(targetQuery);
  if (!resolved) {
    return { ok: false, error: `No user matched "${targetQuery}".` };
  }

  const existing = storeState.subscriptions[resolved.userId];
  const nowMs = Date.now();
  delete storeState.subscriptions[resolved.userId];
  storeState.revokedBeforeMs[resolved.userId] = nowMs;

  storeState.adminLogs.unshift({
    id: `log_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action: 'REVOKE_PREMIUM',
    actorEmail: adminActor,
    targetId: resolved.userId,
    detail: `Revoked Premium (${existing?.planName || 'Active Plan'}) from ${resolved.label}`,
    createdAtMs: nowMs,
  });
  if (storeState.adminLogs.length > 500) storeState.adminLogs.length = 500;

  schedulePersistStore();
  recordTelemetryEvent('PREMIUM_REVOKED', `${adminActor} revoked Premium from ${resolved.label}`);

  return { ok: true, userId: resolved.userId, label: resolved.label };
}

