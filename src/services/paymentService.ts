import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { apiFetch } from '../lib/api';
import {
  AdminLogItem,
  clampText,
  createSafeId,
  PaymentHistoryItem,
  PaymentRequest,
  PaymentSettings,
  PremiumPlan,
  UserSubscription,
} from '../types/ai';

export const ADMIN_OWNER_EMAIL = 'bindhanibikash71@gmail.com';

export const DEFAULT_PREMIUM_PLANS: Array<Omit<PremiumPlan, 'updatedAtMs'>> = [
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

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export function isAdminEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.trim().toLowerCase() === ADMIN_OWNER_EMAIL);
}

export function normalizeUtrInput(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function formatDurationLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 Minutes';
  if (minutes < 60) {
    return `${minutes} ${minutes === 1 ? 'Minute' : 'Minutes'}`;
  }
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `${days} ${days === 1 ? 'Day' : 'Days'}`;
  }
  if (minutes % 60 === 0) {
    const hrs = minutes / 60;
    return `${hrs} ${hrs === 1 ? 'Hour' : 'Hours'}`;
  }
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hrs}h ${mins}m`;
}

export function formatCountdown(remainingMs: number): string {
  const safeMs = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
  }
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 760,
  maxChars = 380_000
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please upload a valid PNG, JPEG, or WebP image.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  if (rawDataUrl.length <= maxChars && file.type === 'image/png' && file.size < 250_000) {
    return rawDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode image file.'));
    image.src = rawDataUrl;
  });

  let width = img.naturalWidth || maxDimension;
  let height = img.naturalHeight || maxDimension;
  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(64, Math.round(width * ratio));
    height = Math.max(64, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas compression unavailable in this browser.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.85;
  let output = canvas.toDataURL('image/webp', quality);
  if (!output.startsWith('data:image/webp')) {
    output = canvas.toDataURL('image/jpeg', quality);
  }

  while (output.length > maxChars && quality > 0.35) {
    quality -= 0.12;
    output = canvas.toDataURL('image/jpeg', quality);
  }

  if (output.length > maxChars) {
    throw new Error('Image is still too large after compression. Choose a smaller screenshot or QR.');
  }
  return output;
}

export async function fetchTrustedServerNowMs(): Promise<number> {
  try {
    const res = await apiFetch('/api/server-time');
    if (res.ok) {
      const data = (await res.json()) as { serverNowMs?: number };
      if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
        return data.serverNowMs;
      }
    }
  } catch {
    // Fallback cleanly if offline
  }
  return Date.now();
}

/* -------------------------------------------------------------------------- */
/* Subscriptions & Queries                                                    */
/* -------------------------------------------------------------------------- */

export function subscribePaymentSettings(
  onData: (settings: PaymentSettings | null) => void,
  onError?: (err: Error) => void
): () => void {
  const ref = doc(db, 'paymentSettings', 'global');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        id: 'global',
        upiId: String(d.upiId || ''),
        merchantName: String(d.merchantName || ''),
        qrImageData: String(d.qrImageData || ''),
        instructions: String(d.instructions || ''),
        paymentsEnabled: Boolean(d.paymentsEnabled),
        updatedBy: String(d.updatedBy || ''),
        updatedAtMs: toMillis(d.updatedAt),
      });
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function fetchBackendPaymentSettings(): Promise<PaymentSettings | null> {
  try {
    const res = await apiFetch('/api/payment-settings');
    if (!res.ok) return null;
    const data = (await res.json()) as { settings?: PaymentSettings };
    if (!data.settings) return null;
    return data.settings;
  } catch {
    return null;
  }
}

export function mergePaymentSettings(
  firestoreSettings: PaymentSettings | null,
  backendSettings: PaymentSettings | null
): PaymentSettings | null {
  if (!firestoreSettings && !backendSettings) return null;
  if (!firestoreSettings) return backendSettings;
  if (!backendSettings) return firestoreSettings;

  const backendNewer = (backendSettings.updatedAtMs || 0) > (firestoreSettings.updatedAtMs || 0);
  const primary = backendNewer ? backendSettings : firestoreSettings;
  const secondary = backendNewer ? firestoreSettings : backendSettings;

  return {
    id: 'global',
    upiId: primary.upiId || secondary.upiId || '',
    merchantName: primary.merchantName || secondary.merchantName || '',
    qrImageData: primary.qrImageData || secondary.qrImageData || '',
    instructions: primary.instructions || secondary.instructions || '',
    paymentsEnabled: primary.updatedAtMs > 0 ? primary.paymentsEnabled : secondary.paymentsEnabled,
    updatedBy: primary.updatedBy || secondary.updatedBy || '',
    updatedAtMs: Math.max(primary.updatedAtMs || 0, secondary.updatedAtMs || 0),
  };
}

export function subscribePremiumPlans(
  includeInactive: boolean,
  onData: (plans: PremiumPlan[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colRef = collection(db, 'premiumPlans');
  const q = includeInactive
    ? query(colRef, orderBy('sortOrder', 'asc'))
    : query(colRef, where('active', '==', true), orderBy('sortOrder', 'asc'));

  return onSnapshot(
    q,
    (snap) => {
      const items: PremiumPlan[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          name: String(d.name || ''),
          priceInr: Number(d.priceInr || 0),
          durationMinutes: Number(d.durationMinutes || 0),
          description: String(d.description || ''),
          sortOrder: Number(d.sortOrder || 0),
          active: Boolean(d.active),
          updatedAtMs: toMillis(d.updatedAt),
        };
      });
      items.sort((a, b) => a.sortOrder - b.sortOrder);
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeUserSubscription(
  userId: string,
  onData: (sub: UserSubscription | null) => void,
  onError?: (err: Error) => void
): () => void {
  const ref = doc(db, 'subscriptions', userId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        userId: String(d.userId || userId),
        userEmail: String(d.userEmail || ''),
        planId: String(d.planId || ''),
        planName: String(d.planName || ''),
        status: d.status === 'ACTIVE' ? 'ACTIVE' : 'EXPIRED',
        requestId: String(d.requestId || ''),
        activatedAtMs: Number(d.activatedAtMs || toMillis(d.activatedAt)),
        expiresAtMs: Number(d.expiresAtMs || toMillis(d.expiresAt)),
        approvedBy: String(d.approvedBy || ''),
        entitlementToken: String(d.entitlementToken || ''),
        updatedAtMs: toMillis(d.updatedAt),
      });
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeUserPaymentRequests(
  userId: string,
  onData: (items: PaymentRequest[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(
    collection(db, 'paymentRequests'),
    where('userId', '==', userId),
    orderBy('submittedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(mapPaymentRequests(snap.docs));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeAllPaymentRequests(
  onData: (items: PaymentRequest[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, 'paymentRequests'), orderBy('submittedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(mapPaymentRequests(snap.docs));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

function mapPaymentRequests(docs: Array<{ id: string; data: () => Record<string, unknown> }>): PaymentRequest[] {
  return docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      userId: String(d.userId || ''),
      userEmail: String(d.userEmail || ''),
      userName: String(d.userName || ''),
      planId: String(d.planId || ''),
      planName: String(d.planName || ''),
      amount: Number(d.amount || 0),
      durationMinutes: Number(d.durationMinutes || 0),
      utr: String(d.utr || ''),
      screenshotData: String(d.screenshotData || ''),
      status:
        d.status === 'APPROVED' ? 'APPROVED' : d.status === 'REJECTED' ? 'REJECTED' : 'PENDING',
      rejectionReason: String(d.rejectionReason || ''),
      reviewedBy: String(d.reviewedBy || ''),
      submittedAtMs: toMillis(d.submittedAt),
      reviewedAtMs: d.reviewedAt ? toMillis(d.reviewedAt) : undefined,
      activatedAtMs: typeof d.activatedAtMs === 'number' ? d.activatedAtMs : undefined,
      expiresAtMs: typeof d.expiresAtMs === 'number' ? d.expiresAtMs : undefined,
    };
  });
}

export function subscribePaymentHistory(
  userId: string | null,
  onData: (items: PaymentHistoryItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const col = collection(db, 'paymentHistory');
  const q = userId
    ? query(col, where('userId', '==', userId), orderBy('createdAt', 'desc'))
    : query(col, orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const items: PaymentHistoryItem[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          requestId: String(d.requestId || ''),
          userId: String(d.userId || ''),
          userEmail: String(d.userEmail || ''),
          planId: String(d.planId || ''),
          planName: String(d.planName || ''),
          amount: Number(d.amount || 0),
          durationMinutes: Number(d.durationMinutes || 0),
          utr: String(d.utr || ''),
          status: d.status === 'APPROVED' ? 'APPROVED' : 'REJECTED',
          remarks: String(d.remarks || ''),
          reviewedBy: String(d.reviewedBy || ''),
          createdAtMs: toMillis(d.createdAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeAdminLogs(
  onData: (items: AdminLogItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, 'adminLogs'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const items: AdminLogItem[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          action: String(d.action || ''),
          actorEmail: String(d.actorEmail || ''),
          targetId: String(d.targetId || ''),
          detail: String(d.detail || ''),
          createdAtMs: toMillis(d.createdAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

/* -------------------------------------------------------------------------- */
/* User Payment Submission & Expiration                                       */
/* -------------------------------------------------------------------------- */

export async function submitManualPaymentRequest(params: {
  userId: string;
  userEmail: string;
  userName: string;
  plan: PremiumPlan;
  utr: string;
  screenshotData: string;
}): Promise<string> {
  const normalizedUtr = normalizeUtrInput(params.utr);
  if (normalizedUtr.length < 6 || normalizedUtr.length > 40) {
    throw new Error('UTR / Transaction Reference must be 6 to 40 letters/digits.');
  }
  if (params.screenshotData.length > 450_000) {
    throw new Error('Payment screenshot exceeds allowed size limit.');
  }

  const utrRef = doc(db, 'utrRegistry', normalizedUtr);
  try {
    const existingUtr = await getDoc(utrRef);
    if (existingUtr.exists()) {
      throw new Error('This UTR / Transaction Reference has already been submitted.');
    }
  } catch (err) {
    // Permission error when existing UTR belongs to another user also proves duplicate UTR!
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('already been submitted')) throw err;
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      throw new Error('This UTR / Transaction Reference is already registered.');
    }
  }

  const requestId = createSafeId('pay');
  const reqRef = doc(db, 'paymentRequests', requestId);
  const batch = writeBatch(db);

  batch.set(reqRef, {
    id: requestId,
    userId: params.userId,
    userEmail: clampText(params.userEmail, 254),
    userName: clampText(params.userName || 'User', 120),
    planId: params.plan.id,
    planName: clampText(params.plan.name, 60),
    amount: Math.floor(params.plan.priceInr),
    durationMinutes: Math.floor(params.plan.durationMinutes),
    utr: normalizedUtr,
    screenshotData: params.screenshotData,
    status: 'PENDING',
    rejectionReason: '',
    reviewedBy: '',
    submittedAt: serverTimestamp(),
  });

  batch.set(utrRef, {
    utr: normalizedUtr,
    requestId,
    userId: params.userId,
    amount: Math.floor(params.plan.priceInr),
    status: 'PENDING',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `paymentRequests/${requestId}`);
  }

  // Non-blocking backend Telegram notification
  void apiFetch('/api/payments/notify-submission', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId,
      planName: params.plan.name,
      amount: params.plan.priceInr,
      utr: normalizedUtr,
    }),
  }).catch(() => {});

  return requestId;
}

export async function markSubscriptionExpiredIfDue(userId: string): Promise<void> {
  const ref = doc(db, 'subscriptions', userId);
  try {
    await updateDoc(ref, {
      status: 'EXPIRED',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Server rule strictly enforces request.time >= existing().expiresAt
  }
}

/* -------------------------------------------------------------------------- */
/* Admin Payment Settings, Plans & Approval Actions                           */
/* -------------------------------------------------------------------------- */

export async function savePaymentSettings(
  adminEmail: string,
  settings: {
    upiId: string;
    merchantName: string;
    qrImageData: string;
    instructions: string;
    paymentsEnabled: boolean;
  }
): Promise<void> {
  const ref = doc(db, 'paymentSettings', 'global');
  const logId = createSafeId('log');
  const logRef = doc(db, 'adminLogs', logId);
  const batch = writeBatch(db);

  batch.set(ref, {
    id: 'global',
    upiId: clampText(settings.upiId, 120),
    merchantName: clampText(settings.merchantName, 120),
    qrImageData: settings.qrImageData.slice(0, 500_000),
    instructions: clampText(settings.instructions, 2000),
    paymentsEnabled: Boolean(settings.paymentsEnabled),
    updatedBy: clampText(adminEmail, 254),
    updatedAt: serverTimestamp(),
  });

  batch.set(logRef, {
    id: logId,
    action: 'UPDATE_PAYMENT_SETTINGS',
    actorEmail: clampText(adminEmail, 254),
    targetId: 'global',
    detail: clampText(
      `Manual payments ${settings.paymentsEnabled ? 'ENABLED' : 'DISABLED'} | UPI: ${settings.upiId || 'unset'}`,
      500
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'paymentSettings/global');
  }

  // Also mirror payment settings to backend store so Telegram Bot stays in sync
  void apiFetch('/api/admin/payment-settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      upiId: clampText(settings.upiId, 120),
      merchantName: clampText(settings.merchantName, 120),
      qrImageData: settings.qrImageData.slice(0, 500_000),
      instructions: clampText(settings.instructions, 2000),
      paymentsEnabled: Boolean(settings.paymentsEnabled),
    }),
  }).catch(() => {});
}

export async function savePremiumPlan(
  adminEmail: string,
  plan: {
    id: string;
    name: string;
    priceInr: number;
    durationMinutes: number;
    description: string;
    sortOrder: number;
    active: boolean;
  }
): Promise<void> {
  const planId = plan.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || createSafeId('plan');
  const ref = doc(db, 'premiumPlans', planId);
  const logId = createSafeId('log');
  const logRef = doc(db, 'adminLogs', logId);
  const batch = writeBatch(db);

  const cleanPrice = Math.max(1, Math.min(100_000, Math.floor(plan.priceInr)));
  const cleanDuration = Math.max(1, Math.min(525_600, Math.floor(plan.durationMinutes)));

  batch.set(ref, {
    id: planId,
    name: clampText(plan.name, 60),
    priceInr: cleanPrice,
    durationMinutes: cleanDuration,
    description: clampText(plan.description, 240),
    sortOrder: Math.max(0, Math.min(1000, Math.floor(plan.sortOrder))),
    active: Boolean(plan.active),
    updatedAt: serverTimestamp(),
  });

  batch.set(logRef, {
    id: logId,
    action: 'SAVE_PREMIUM_PLAN',
    actorEmail: clampText(adminEmail, 254),
    targetId: planId,
    detail: clampText(
      `${plan.name}: ₹${cleanPrice} for ${formatDurationLabel(cleanDuration)} (${plan.active ? 'Active' : 'Inactive'})`,
      500
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `premiumPlans/${planId}`);
  }
}

export async function deletePremiumPlan(adminEmail: string, planId: string, planName: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'premiumPlans', planId));
    const logId = createSafeId('log');
    await setDoc(doc(db, 'adminLogs', logId), {
      id: logId,
      action: 'DELETE_PREMIUM_PLAN',
      actorEmail: clampText(adminEmail, 254),
      targetId: planId,
      detail: clampText(`Deleted plan ${planName}`, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `premiumPlans/${planId}`);
  }
}

export async function seedDefaultPremiumPlans(adminEmail: string): Promise<void> {
  const batch = writeBatch(db);
  for (const plan of DEFAULT_PREMIUM_PLANS) {
    batch.set(doc(db, 'premiumPlans', plan.id), {
      ...plan,
      updatedAt: serverTimestamp(),
    });
  }
  const logId = createSafeId('log');
  batch.set(doc(db, 'adminLogs', logId), {
    id: logId,
    action: 'SEED_DEFAULT_PLANS',
    actorEmail: clampText(adminEmail, 254),
    targetId: 'default_plans',
    detail: 'Seeded Mini, Basic, Standard, Pro, and Weekly premium plans.',
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'premiumPlans');
  }
}

export async function approvePaymentRequestAtomic(
  adminEmail: string,
  reqItem: PaymentRequest
): Promise<{ activatedAtMs: number; expiresAtMs: number; entitlementToken: string }> {
  const res = await apiFetch('/api/payments/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: reqItem.id,
      userId: reqItem.userId,
      userEmail: reqItem.userEmail,
      planId: reqItem.planId,
      planName: reqItem.planName,
      amount: reqItem.amount,
      durationMinutes: reqItem.durationMinutes,
      utr: reqItem.utr,
    }),
  });

  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    activatedAtMs?: number;
    expiresAtMs?: number;
    entitlementToken?: string;
    approvedBy?: string;
  };

  if (!res.ok || !payload.ok || !payload.activatedAtMs || !payload.expiresAtMs || !payload.entitlementToken) {
    throw new Error(payload.error || 'Server rejected payment approval.');
  }

  const isAutoIp = reqItem.userId.startsWith('ip_');
  const batch = writeBatch(db);
  const subRef = doc(db, 'subscriptions', reqItem.userId);
  const historyRef = doc(db, 'paymentHistory', reqItem.id);
  const logId = createSafeId('log');
  const logRef = doc(db, 'adminLogs', logId);

  if (!isAutoIp) {
    const reqRef = doc(db, 'paymentRequests', reqItem.id);
    const utrRef = doc(db, 'utrRegistry', reqItem.utr);
    batch.update(reqRef, {
      status: 'APPROVED',
      rejectionReason: '',
      reviewedBy: clampText(payload.approvedBy || adminEmail, 254),
      reviewedAt: serverTimestamp(),
      activatedAtMs: payload.activatedAtMs,
      expiresAtMs: payload.expiresAtMs,
    });
    batch.update(utrRef, {
      status: 'APPROVED',
    });
  }

  batch.set(subRef, {
    userId: reqItem.userId,
    userEmail: clampText(reqItem.userEmail, 254),
    planId: reqItem.planId,
    planName: clampText(reqItem.planName, 60),
    status: 'ACTIVE',
    requestId: reqItem.id,
    activatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(payload.expiresAtMs),
    activatedAtMs: payload.activatedAtMs,
    expiresAtMs: payload.expiresAtMs,
    approvedBy: clampText(payload.approvedBy || adminEmail, 254),
    entitlementToken: payload.entitlementToken,
    updatedAt: serverTimestamp(),
  });

  batch.set(historyRef, {
    id: reqItem.id,
    requestId: reqItem.id,
    userId: reqItem.userId,
    userEmail: clampText(reqItem.userEmail, 254),
    planId: reqItem.planId,
    planName: clampText(reqItem.planName, 60),
    amount: Math.floor(reqItem.amount),
    durationMinutes: Math.floor(reqItem.durationMinutes),
    utr: reqItem.utr,
    status: 'APPROVED',
    remarks: 'Manually verified and activated.',
    reviewedBy: clampText(payload.approvedBy || adminEmail, 254),
    createdAt: serverTimestamp(),
  });

  batch.set(logRef, {
    id: logId,
    action: 'APPROVE_PAYMENT',
    actorEmail: clampText(adminEmail, 254),
    targetId: reqItem.id,
    detail: clampText(
      `Approved ₹${reqItem.amount} (${reqItem.planName}) for ${reqItem.userEmail} | UTR: ${reqItem.utr}`,
      500
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `paymentRequests/${reqItem.id}`);
  }

  return {
    activatedAtMs: payload.activatedAtMs,
    expiresAtMs: payload.expiresAtMs,
    entitlementToken: payload.entitlementToken,
  };
}

export async function rejectPaymentRequestAtomic(
  adminEmail: string,
  reqItem: PaymentRequest,
  remarks: string
): Promise<void> {
  const cleanRemarks = clampText(remarks, 300);
  if (!cleanRemarks) {
    throw new Error('Please enter rejection remarks before rejecting.');
  }

  const res = await apiFetch('/api/payments/reject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: reqItem.id,
      userId: reqItem.userId,
      utr: reqItem.utr,
      amount: reqItem.amount,
      reason: cleanRemarks,
    }),
  });

  const payload = (await res.json()) as { ok?: boolean; error?: string; reviewedBy?: string };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || 'Server rejected payment rejection.');
  }

  const isAutoIp = reqItem.userId.startsWith('ip_');
  const batch = writeBatch(db);
  const historyRef = doc(db, 'paymentHistory', reqItem.id);
  const logId = createSafeId('log');
  const logRef = doc(db, 'adminLogs', logId);

  if (!isAutoIp) {
    const reqRef = doc(db, 'paymentRequests', reqItem.id);
    const utrRef = doc(db, 'utrRegistry', reqItem.utr);
    batch.update(reqRef, {
      status: 'REJECTED',
      rejectionReason: cleanRemarks,
      reviewedBy: clampText(payload.reviewedBy || adminEmail, 254),
      reviewedAt: serverTimestamp(),
    });
    batch.update(utrRef, {
      status: 'REJECTED',
    });
  }

  batch.set(historyRef, {
    id: reqItem.id,
    requestId: reqItem.id,
    userId: reqItem.userId,
    userEmail: clampText(reqItem.userEmail, 254),
    planId: reqItem.planId,
    planName: clampText(reqItem.planName, 60),
    amount: Math.floor(reqItem.amount),
    durationMinutes: Math.floor(reqItem.durationMinutes),
    utr: reqItem.utr,
    status: 'REJECTED',
    remarks: cleanRemarks,
    reviewedBy: clampText(payload.reviewedBy || adminEmail, 254),
    createdAt: serverTimestamp(),
  });

  batch.set(logRef, {
    id: logId,
    action: 'REJECT_PAYMENT',
    actorEmail: clampText(adminEmail, 254),
    targetId: reqItem.id,
    detail: clampText(
      `Rejected ₹${reqItem.amount} (${reqItem.planName}) for ${reqItem.userEmail} | UTR: ${reqItem.utr} | Reason: ${cleanRemarks}`,
      500
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `paymentRequests/${reqItem.id}`);
  }
}

export function subscribeAllSubscriptions(
  onData: (items: UserSubscription[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, 'subscriptions'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const items: UserSubscription[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          userId: String(d.userId || docSnap.id),
          userEmail: String(d.userEmail || ''),
          planId: String(d.planId || ''),
          planName: String(d.planName || ''),
          status: d.status === 'ACTIVE' ? 'ACTIVE' : 'EXPIRED',
          requestId: String(d.requestId || ''),
          activatedAtMs: Number(d.activatedAtMs || toMillis(d.activatedAt)),
          expiresAtMs: Number(d.expiresAtMs || toMillis(d.expiresAt)),
          approvedBy: String(d.approvedBy || ''),
          entitlementToken: String(d.entitlementToken || ''),
          updatedAtMs: toMillis(d.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export interface AdminRuntimeStateResponse {
  config: {
    maintenanceMode: boolean;
    maintenanceMessage: string;
    dailyQuotaLimit: number;
    announcement: string;
    forcedModel: string;
    codePowerBoost: boolean;
    uncensoredOnlyMode: boolean;
    globalSystemPrompt: string;
    banned: Record<string, { key: string; label: string; reason: string; bannedAt: string }>;
  };
  telemetry: {
    uptimeSec: number;
    totalApiRequests: number;
    totalChatRequests: number;
    totalCodeRequests: number;
    totalPromptRequests: number;
    totalBlockedRequests: number;
    totalRateLimited: number;
    totalRefusalFailovers: number;
    totalModelErrors: number;
    banCount: number;
  };
  routes: Array<{
    publicId: string;
    displayName: string;
    tier: string;
    configured: boolean;
    coolingSec: number;
  }>;
  providers: {
    openrouter: boolean;
    groq: boolean;
    gemini: boolean;
  };
  telegram?: {
    configured: boolean;
    adminIdsCount: number;
    mode: 'disabled' | 'webhook' | 'polling' | 'error';
    botUsername: string;
    webhookUrl: string;
    lastError: string;
    lastUpdateAt: string;
  };
  serverNowMs: number;
}

export async function fetchAdminRuntimeState(): Promise<AdminRuntimeStateResponse> {
  const res = await apiFetch('/api/admin/state');
  const data = (await res.json()) as AdminRuntimeStateResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load server controls.');
  }
  return data;
}

export async function reconnectTelegramBot(): Promise<{
  ok: boolean;
  telegram: NonNullable<AdminRuntimeStateResponse['telegram']>;
}> {
  const res = await apiFetch('/api/admin/telegram/reconnect', { method: 'POST' });
  const data = (await res.json()) as {
    ok?: boolean;
    telegram?: AdminRuntimeStateResponse['telegram'];
    error?: string;
  };
  if (!res.ok || !data.telegram) {
    throw new Error(data.error || 'Failed to reconnect Telegram bot.');
  }
  return { ok: Boolean(data.ok), telegram: data.telegram };
}

export async function updateAdminRuntimeConfig(patch: {
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  dailyQuotaLimit?: number;
  announcement?: string;
  forcedModel?: string;
  codePowerBoost?: boolean;
  uncensoredOnlyMode?: boolean;
  globalSystemPrompt?: string;
}): Promise<AdminRuntimeStateResponse['config']> {
  const res = await apiFetch('/api/admin/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    config?: AdminRuntimeStateResponse['config'];
    error?: string;
  };
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'Failed to update server configuration.');
  }
  return data.config;
}

export async function clearModelRouteCooldowns(): Promise<{
  cleared: number;
  routes: AdminRuntimeStateResponse['routes'];
}> {
  const res = await apiFetch('/api/admin/clear-cooldowns', { method: 'POST' });
  const data = (await res.json()) as {
    ok?: boolean;
    cleared?: number;
    routes?: AdminRuntimeStateResponse['routes'];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to clear route cooldowns.');
  }
  return {
    cleared: data.cleared ?? 0,
    routes: data.routes ?? [],
  };
}

export interface AutoIpPaymentStatusResponse {
  visitorId: string;
  visitorLabel: string;
  serverNowMs: number;
  subscription: {
    serverNowMs: number;
    active: boolean;
    status: 'ACTIVE' | 'EXPIRED' | 'NONE';
    planId?: string;
    planName?: string;
    activatedAtMs?: number;
    expiresAtMs?: number;
    remainingMs: number;
    entitlementToken?: string;
  };
  requests: PaymentRequest[];
  history: PaymentHistoryItem[];
}

export async function fetchAutoIpPaymentStatus(): Promise<AutoIpPaymentStatusResponse> {
  const res = await apiFetch('/api/payments/my-status');
  const data = (await res.json()) as AutoIpPaymentStatusResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load payment status.');
  }
  return data;
}

export async function submitAutoIpPayment(input: {
  plan: PremiumPlan;
  utr: string;
  screenshotData: string;
  payerLabel?: string;
}): Promise<PaymentRequest> {
  const cleanUtr = normalizeUtrInput(input.utr);
  if (cleanUtr.length < 6 || cleanUtr.length > 40) {
    throw new Error('UTR / Transaction Reference must be 6–40 letters or numbers.');
  }

  const res = await apiFetch('/api/payments/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      planId: input.plan.id,
      planName: input.plan.name,
      amount: input.plan.priceInr,
      durationMinutes: input.plan.durationMinutes,
      utr: cleanUtr,
      screenshotData: input.screenshotData,
      payerLabel: input.payerLabel || '',
    }),
  });
  const rawText = await res.text();
  let data: {
    ok?: boolean;
    request?: PaymentRequest;
    error?: string;
  } = {};
  try {
    data = JSON.parse(rawText) as typeof data;
  } catch {
    throw new Error(
      res.ok
        ? 'Unexpected server response while submitting payment.'
        : `Server unavailable (${res.status}). Please retry in a few seconds.`
    );
  }
  if (!res.ok || !data.ok || !data.request) {
    throw new Error(data.error || `Payment submission failed (${res.status}).`);
  }
  return data.request;
}

export interface AdminBackendPaymentsResponse {
  serverNowMs: number;
  requests: PaymentRequest[];
  subscriptions: UserSubscription[];
  history: PaymentHistoryItem[];
  logs: AdminLogItem[];
}

export async function fetchAdminBackendPayments(): Promise<AdminBackendPaymentsResponse> {
  const res = await apiFetch('/api/admin/payments');
  const data = (await res.json()) as AdminBackendPaymentsResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load server payment queue.');
  }
  return data;
}


