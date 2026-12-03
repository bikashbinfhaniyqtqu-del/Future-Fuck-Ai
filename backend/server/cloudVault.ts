import fs from 'node:fs';
import path from 'node:path';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import {
  getAdminConfig,
  hasLocalAdminStoreOnBoot,
  hydrateAdminConfigFromVault,
  registerAdminVaultDirtyHook,
  type AdminRuntimeConfig,
} from './adminStore.ts';
import {
  exportPaymentStoreForVault,
  hasLocalPaymentStoreOnBoot,
  hydratePaymentStoreFromVault,
  registerPaymentVaultDirtyHook,
  updateStoredPaymentSettings,
} from './paymentStore.ts';

const VAULT_FILENAME = 'ffai-cloud-vault.json';
const VAULT_CAPTION = '#FFAI_CLOUD_VAULT v1 (Auto-Backup: QR, UPI, System Prompt & VIPs)';
const VAULT_META_PATH = path.resolve(
  process.env.VAULT_META_PATH || '/tmp/future-fuck-ai-vault-meta.json'
);

interface VaultPayload {
  v: 1;
  savedAtMs: number;
  adminConfig: AdminRuntimeConfig;
  paymentStore: ReturnType<typeof exportPaymentStoreForVault>;
}

interface VaultMeta {
  chatId: string;
  messageId: number;
  savedAtMs: number;
}

export interface CloudVaultStatusSnapshot {
  enabled: boolean;
  hydrated: boolean;
  restoredSource: string;
  vaultChatId: string;
  vaultMessageId: number | null;
  lastSyncedAtMs: number;
  lastError: string;
}

let vaultHydrated = false;
let restoredSource = 'none';
let lastSyncedAtMs = 0;
let lastSyncError = '';
let vaultMeta: VaultMeta | null = loadVaultMeta();
let syncDebounceTimer: NodeJS.Timeout | null = null;
let syncInFlight: Promise<boolean> | null = null;
let syncQueuedAgain = false;
let restorePromise: Promise<void> | null = null;

function stripQuotes(val: string | undefined): string {
  return (val || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

function getBotToken(): string {
  return stripQuotes(process.env.TELEGRAM_BOT_TOKEN);
}

function getAdminChatIds(): string[] {
  const raw = stripQuotes(process.env.TELEGRAM_ADMIN_IDS);
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d{4,20}$/.test(s));
}

function loadVaultMeta(): VaultMeta | null {
  try {
    if (fs.existsSync(VAULT_META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(VAULT_META_PATH, 'utf8')) as Partial<VaultMeta>;
      if (
        typeof parsed.chatId === 'string' &&
        parsed.chatId &&
        typeof parsed.messageId === 'number' &&
        parsed.messageId > 0
      ) {
        return {
          chatId: parsed.chatId,
          messageId: parsed.messageId,
          savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0,
        };
      }
    }
  } catch {
    // Ignore invalid cache
  }
  return null;
}

function saveVaultMeta(meta: VaultMeta | null): void {
  vaultMeta = meta;
  if (!meta) {
    fs.promises.unlink(VAULT_META_PATH).catch(() => {});
    return;
  }
  fs.promises.writeFile(VAULT_META_PATH, JSON.stringify(meta), 'utf8').catch(() => {});
}

async function telegramJson(
  token: string,
  method: string,
  body: Record<string, unknown>,
  timeoutMs = 8000
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return (await res.json()) as { ok: boolean; result?: unknown; description?: string };
  } catch (err) {
    return { ok: false, description: err instanceof Error ? err.message : 'Network error' };
  }
}

async function fetchPinnedVaultFromChat(
  token: string,
  chatId: string
): Promise<{ messageId: number; payload: VaultPayload } | null> {
  const chatRes = await telegramJson(token, 'getChat', { chat_id: chatId }, 6000);
  if (!chatRes.ok || !chatRes.result || typeof chatRes.result !== 'object') {
    return null;
  }

  const pinned = (chatRes.result as {
    pinned_message?: {
      message_id?: number;
      caption?: string;
      document?: { file_id?: string; file_name?: string };
    };
  }).pinned_message;

  if (!pinned || !pinned.message_id || !pinned.document?.file_id) {
    return null;
  }

  const isVaultDoc =
    pinned.document.file_name === VAULT_FILENAME ||
    (typeof pinned.caption === 'string' && pinned.caption.includes('#FFAI_CLOUD_VAULT'));
  if (!isVaultDoc) {
    return null;
  }

  const fileRes = await telegramJson(token, 'getFile', { file_id: pinned.document.file_id }, 6000);
  const filePath =
    fileRes.ok && fileRes.result && typeof fileRes.result === 'object'
      ? String((fileRes.result as { file_path?: string }).file_path || '')
      : '';
  if (!filePath) return null;

  try {
    const rawRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!rawRes.ok) return null;
    const parsed = JSON.parse(await rawRes.text()) as Partial<VaultPayload>;
    if (!parsed || parsed.v !== 1 || !parsed.adminConfig || !parsed.paymentStore) {
      return null;
    }
    return {
      messageId: pinned.message_id,
      payload: {
        v: 1,
        savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0,
        adminConfig: parsed.adminConfig,
        paymentStore: parsed.paymentStore,
      },
    };
  } catch {
    return null;
  }
}

async function fetchPublicFirestorePaymentFallback(): Promise<void> {
  const current = exportPaymentStoreForVault().paymentSettings;
  if (current.qrImageData && current.upiId) return;

  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey;
  if (!projectId || !apiKey) return;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(
      dbId
    )}/documents/paymentSettings/global?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) return;
    const docJson = (await res.json()) as {
      fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
    };
    const fields = docJson.fields;
    if (!fields) return;

    const upiId = fields.upiId?.stringValue || '';
    const merchantName = fields.merchantName?.stringValue || '';
    const qrImageData = fields.qrImageData?.stringValue || '';
    const instructions = fields.instructions?.stringValue || '';
    const paymentsEnabled =
      typeof fields.paymentsEnabled?.booleanValue === 'boolean'
        ? fields.paymentsEnabled.booleanValue
        : undefined;

    if (upiId || qrImageData) {
      updateStoredPaymentSettings('firestore-restore', {
        upiId: current.upiId ? undefined : upiId,
        merchantName: current.merchantName && current.merchantName !== 'Future Fuck AI' ? undefined : merchantName,
        qrImageData: current.qrImageData ? undefined : qrImageData,
        instructions: instructions || undefined,
        paymentsEnabled,
      });
      if (restoredSource === 'none') {
        restoredSource = 'firestore-payment-settings';
      }
    }
  } catch {
    // Non-fatal optional fallback
  }
}

function buildVaultJson(): string {
  const payload: VaultPayload = {
    v: 1,
    savedAtMs: Date.now(),
    adminConfig: getAdminConfig(),
    paymentStore: exportPaymentStoreForVault(),
  };
  return JSON.stringify(payload);
}

async function uploadOrUpdateVaultInternal(): Promise<boolean> {
  const token = getBotToken();
  const admins = getAdminChatIds();
  if (!token || admins.length === 0) return false;

  const targetChatId =
    vaultMeta?.chatId && admins.includes(vaultMeta.chatId) ? vaultMeta.chatId : admins[0];
  const jsonStr = buildVaultJson();
  const caption = `${VAULT_CAPTION}\nSynced: ${new Date().toISOString()}`;

  // 1. Try silent in-place update on existing pinned backup message
  if (vaultMeta?.messageId && vaultMeta.chatId === targetChatId) {
    try {
      const form = new FormData();
      form.append('chat_id', targetChatId);
      form.append('message_id', String(vaultMeta.messageId));
      form.append(
        'media',
        JSON.stringify({
          type: 'document',
          media: 'attach://vault',
          caption,
        })
      );
      form.append('vault', new Blob([jsonStr], { type: 'application/json' }), VAULT_FILENAME);

      const res = await fetch(`https://api.telegram.org/bot${token}/editMessageMedia`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json()) as { ok: boolean; description?: string };
      if (json.ok || (json.description && json.description.toLowerCase().includes('not modified'))) {
        lastSyncedAtMs = Date.now();
        lastSyncError = '';
        saveVaultMeta({
          chatId: targetChatId,
          messageId: vaultMeta.messageId,
          savedAtMs: lastSyncedAtMs,
        });
        return true;
      }
      // If message was deleted or uneditable, fall through to create a fresh pinned vault
      saveVaultMeta(null);
    } catch (err) {
      lastSyncError = err instanceof Error ? err.message : 'editMessageMedia failed';
    }
  }

  // 2. First-time creation (or recreate if old pinned backup was deleted)
  try {
    const form = new FormData();
    form.append('chat_id', targetChatId);
    form.append('caption', caption);
    form.append('disable_notification', 'true');
    form.append('document', new Blob([jsonStr], { type: 'application/json' }), VAULT_FILENAME);

    const sendRes = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const sendJson = (await sendRes.json()) as {
      ok: boolean;
      result?: { message_id?: number };
      description?: string;
    };
    if (!sendJson.ok || !sendJson.result?.message_id) {
      lastSyncError = sendJson.description || 'sendDocument failed';
      return false;
    }

    const msgId = sendJson.result.message_id;
    await telegramJson(token, 'pinChatMessage', {
      chat_id: targetChatId,
      message_id: msgId,
      disable_notification: true,
    });

    lastSyncedAtMs = Date.now();
    lastSyncError = '';
    saveVaultMeta({
      chatId: targetChatId,
      messageId: msgId,
      savedAtMs: lastSyncedAtMs,
    });
    return true;
  } catch (err) {
    lastSyncError = err instanceof Error ? err.message : 'sendDocument failed';
    return false;
  }
}

export async function syncCloudVaultNow(): Promise<boolean> {
  if (!vaultHydrated) return false;
  if (syncInFlight) {
    syncQueuedAgain = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    let ok = false;
    try {
      ok = await uploadOrUpdateVaultInternal();
    } finally {
      syncInFlight = null;
      if (syncQueuedAgain) {
        syncQueuedAgain = false;
        scheduleCloudVaultSync();
      }
    }
    return ok;
  })();

  return syncInFlight;
}

export function scheduleCloudVaultSync(): void {
  if (!vaultHydrated) return;
  const token = getBotToken();
  const admins = getAdminChatIds();
  if (!token || admins.length === 0) return;

  if (syncDebounceTimer) return;
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    void syncCloudVaultNow();
  }, 1500);
  syncDebounceTimer.unref();
}

export async function restoreFromCloudVault(): Promise<void> {
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    const token = getBotToken();
    const admins = getAdminChatIds();

    if (token && admins.length > 0) {
      try {
        let bestMatch: { chatId: string; messageId: number; payload: VaultPayload } | null = null;
        const results = await Promise.all(
          admins.map(async (chatId) => {
            const found = await fetchPinnedVaultFromChat(token, chatId);
            return found ? { chatId, ...found } : null;
          })
        );

        for (const item of results) {
          if (!item) continue;
          if (!bestMatch || item.payload.savedAtMs > bestMatch.payload.savedAtMs) {
            bestMatch = item;
          }
        }

        if (bestMatch) {
          saveVaultMeta({
            chatId: bestMatch.chatId,
            messageId: bestMatch.messageId,
            savedAtMs: bestMatch.payload.savedAtMs,
          });
          lastSyncedAtMs = bestMatch.payload.savedAtMs;

          const missingLocalStore =
            !hasLocalAdminStoreOnBoot() || !hasLocalPaymentStoreOnBoot();
          const currentCfg = getAdminConfig();
          const currentPay = exportPaymentStoreForVault().paymentSettings;
          const localMissingCriticalData =
            (!currentCfg.globalSystemPrompt &&
              Boolean(bestMatch.payload.adminConfig.globalSystemPrompt)) ||
            (!currentPay.qrImageData &&
              Boolean(bestMatch.payload.paymentStore.paymentSettings?.qrImageData));

          if (missingLocalStore || localMissingCriticalData) {
            hydrateAdminConfigFromVault(bestMatch.payload.adminConfig);
            hydratePaymentStoreFromVault(bestMatch.payload.paymentStore);
            restoredSource = `telegram-vault (${new Date(
              bestMatch.payload.savedAtMs || Date.now()
            ).toISOString()})`;
            console.log(
              `[CloudVault] Restored admin prompt, QR/UPI & VIP state from Telegram Cloud Vault (msg ${bestMatch.messageId}).`
            );
          } else {
            restoredSource = 'local-disk (vault verified)';
          }
        }
      } catch (err) {
        lastSyncError = err instanceof Error ? err.message : 'Vault restore failed';
      }
    }

    // Extra safety net: pull public paymentSettings/global from Firestore if QR/UPI still missing
    await fetchPublicFirestorePaymentFallback();

    vaultHydrated = true;
    registerAdminVaultDirtyHook(() => scheduleCloudVaultSync());
    registerPaymentVaultDirtyHook(() => scheduleCloudVaultSync());

    // If local/env already has QR or System Prompt but no Telegram vault message exists yet, create it silently
    const cfg = getAdminConfig();
    const pay = exportPaymentStoreForVault().paymentSettings;
    if (
      token &&
      admins.length > 0 &&
      !vaultMeta?.messageId &&
      (cfg.globalSystemPrompt || pay.qrImageData || pay.upiId || Object.keys(exportPaymentStoreForVault().subscriptions).length > 0)
    ) {
      scheduleCloudVaultSync();
    }
  })();

  return restorePromise;
}

export function getCloudVaultStatus(): CloudVaultStatusSnapshot {
  const token = getBotToken();
  const admins = getAdminChatIds();
  return {
    enabled: Boolean(token && admins.length > 0),
    hydrated: vaultHydrated,
    restoredSource,
    vaultChatId: vaultMeta?.chatId || admins[0] || '',
    vaultMessageId: vaultMeta?.messageId ?? null,
    lastSyncedAtMs,
    lastError: lastSyncError,
  };
}
