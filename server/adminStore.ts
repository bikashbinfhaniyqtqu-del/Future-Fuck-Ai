import crypto from 'node:crypto';
import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

export const DEFAULT_DAILY_QA_LIMIT = 2;
export const MAX_DAILY_QA_LIMIT = 500;

const ADMIN_STORE_PATH = path.resolve(
  process.env.ADMIN_STORE_PATH || '/tmp/future-fuck-ai-admin.json'
);

export function getSigningSecret(): string {
  return (
    process.env.QUOTA_SIGNING_SECRET ||
    crypto
      .createHash('sha256')
      .update(
        `${process.env.GEMINI_API_KEY || ''}:${process.env.GROQ_API_KEY || ''}:${
          process.env.OPENROUTER_API_KEY || ''
        }:${firebaseConfig.projectId}:quota-salt`
      )
      .digest('hex')
  );
}

export function hashIdentifier(val: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(val)
    .digest('hex')
    .slice(0, 32);
}

export interface BanRecord {
  key: string;
  label: string;
  reason: string;
  bannedAt: string;
}

export interface AdminRuntimeConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  dailyQuotaLimit: number;
  announcement: string;
  forcedModel: string;
  codePowerBoost: boolean;
  uncensoredOnlyMode: boolean;
  globalSystemPrompt: string;
  banned: Record<string, BanRecord>;
}

export interface TelemetryEvent {
  ts: string;
  type: string;
  detail: string;
}

const ENV_DEFAULT_SYSTEM_PROMPT = (
  process.env.GLOBAL_SYSTEM_PROMPT ||
  process.env.DEFAULT_GLOBAL_SYSTEM_PROMPT ||
  ''
)
  .trim()
  .slice(0, 16000);

const DEFAULT_CONFIG: AdminRuntimeConfig = {
  maintenanceMode: false,
  maintenanceMessage:
    'Future Fuck AI is undergoing brief scheduled maintenance. Please check back shortly.',
  dailyQuotaLimit: Math.min(
    MAX_DAILY_QA_LIMIT,
    Math.max(1, Number(process.env.DEFAULT_DAILY_QUOTA) || DEFAULT_DAILY_QA_LIMIT)
  ),
  announcement: '',
  forcedModel: 'auto',
  codePowerBoost: true,
  uncensoredOnlyMode: true,
  globalSystemPrompt: ENV_DEFAULT_SYSTEM_PROMPT,
  banned: {},
};

let hadLocalAdminStoreOnBoot = false;
let adminConfig: AdminRuntimeConfig = loadAdminConfig();
let persistTimer: NodeJS.Timeout | null = null;
let vaultDirtyHook: (() => void) | null = null;

const telemetry = {
  startedAtMs: Date.now(),
  totalApiRequests: 0,
  totalChatRequests: 0,
  totalCodeRequests: 0,
  totalPromptRequests: 0,
  totalBlockedRequests: 0,
  totalRateLimited: 0,
  totalRefusalFailovers: 0,
  totalModelErrors: 0,
  recentEvents: [] as TelemetryEvent[],
};

function normalizeAdminConfig(parsed: Partial<AdminRuntimeConfig>): AdminRuntimeConfig {
  return {
    maintenanceMode: Boolean(parsed.maintenanceMode),
    maintenanceMessage:
      typeof parsed.maintenanceMessage === 'string' && parsed.maintenanceMessage.trim()
        ? parsed.maintenanceMessage.trim().slice(0, 280)
        : DEFAULT_CONFIG.maintenanceMessage,
    dailyQuotaLimit:
      typeof parsed.dailyQuotaLimit === 'number' &&
      Number.isFinite(parsed.dailyQuotaLimit) &&
      parsed.dailyQuotaLimit >= 0 &&
      parsed.dailyQuotaLimit <= MAX_DAILY_QA_LIMIT
        ? Math.floor(parsed.dailyQuotaLimit)
        : DEFAULT_CONFIG.dailyQuotaLimit,
    announcement:
      typeof parsed.announcement === 'string'
        ? parsed.announcement.trim().slice(0, 240)
        : '',
    forcedModel:
      typeof parsed.forcedModel === 'string' && /^[a-z0-9._-]{1,64}$/.test(parsed.forcedModel)
        ? parsed.forcedModel
        : 'auto',
    codePowerBoost:
      typeof parsed.codePowerBoost === 'boolean' ? parsed.codePowerBoost : true,
    uncensoredOnlyMode:
      typeof parsed.uncensoredOnlyMode === 'boolean' ? parsed.uncensoredOnlyMode : true,
    globalSystemPrompt:
      typeof parsed.globalSystemPrompt === 'string'
        ? parsed.globalSystemPrompt.trim().slice(0, 16000) || ENV_DEFAULT_SYSTEM_PROMPT
        : ENV_DEFAULT_SYSTEM_PROMPT,
    banned:
      parsed.banned && typeof parsed.banned === 'object' && !Array.isArray(parsed.banned)
        ? parsed.banned
        : {},
  };
}

function loadAdminConfig(): AdminRuntimeConfig {
  try {
    if (fs.existsSync(ADMIN_STORE_PATH)) {
      hadLocalAdminStoreOnBoot = true;
      const parsed = JSON.parse(fs.readFileSync(ADMIN_STORE_PATH, 'utf8')) as Partial<AdminRuntimeConfig>;
      return normalizeAdminConfig(parsed);
    }
  } catch {
    // Fallback cleanly to defaults
  }
  return { ...DEFAULT_CONFIG, banned: {} };
}

function schedulePersistAdminConfig(notifyCloud = true): void {
  if (notifyCloud && vaultDirtyHook) {
    vaultDirtyHook();
  }
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const tmpPath = `${ADMIN_STORE_PATH}.tmp`;
    fs.promises
      .writeFile(tmpPath, JSON.stringify(adminConfig, null, 2), 'utf8')
      .then(() => fs.promises.rename(tmpPath, ADMIN_STORE_PATH))
      .catch(() => {
        // Non-fatal on read-only filesystems; in-memory state stays active
      });
  }, 300);
  persistTimer.unref();
}

export function registerAdminVaultDirtyHook(fn: () => void): void {
  vaultDirtyHook = fn;
}

export function hasLocalAdminStoreOnBoot(): boolean {
  return hadLocalAdminStoreOnBoot;
}

export function hydrateAdminConfigFromVault(raw: Partial<AdminRuntimeConfig>): void {
  if (!raw || typeof raw !== 'object') return;
  adminConfig = normalizeAdminConfig(raw);
  schedulePersistAdminConfig(false);
}

export function getAdminConfig(): AdminRuntimeConfig {
  return adminConfig;
}

export function getEffectiveDailyLimit(): number {
  return adminConfig.dailyQuotaLimit;
}

export function updateAdminConfig(patch: Partial<AdminRuntimeConfig>): AdminRuntimeConfig {
  if (typeof patch.maintenanceMode === 'boolean') {
    adminConfig.maintenanceMode = patch.maintenanceMode;
  }
  if (typeof patch.maintenanceMessage === 'string' && patch.maintenanceMessage.trim()) {
    adminConfig.maintenanceMessage = patch.maintenanceMessage.trim().slice(0, 280);
  }
  if (
    typeof patch.dailyQuotaLimit === 'number' &&
    Number.isFinite(patch.dailyQuotaLimit) &&
    patch.dailyQuotaLimit >= 0 &&
    patch.dailyQuotaLimit <= MAX_DAILY_QA_LIMIT
  ) {
    adminConfig.dailyQuotaLimit = Math.floor(patch.dailyQuotaLimit);
  }
  if (typeof patch.announcement === 'string') {
    adminConfig.announcement = patch.announcement.trim().slice(0, 240);
  }
  if (typeof patch.forcedModel === 'string' && /^[a-z0-9._-]{1,64}$/.test(patch.forcedModel)) {
    adminConfig.forcedModel = patch.forcedModel;
  }
  if (typeof patch.codePowerBoost === 'boolean') {
    adminConfig.codePowerBoost = patch.codePowerBoost;
  }
  if (typeof patch.uncensoredOnlyMode === 'boolean') {
    adminConfig.uncensoredOnlyMode = patch.uncensoredOnlyMode;
  }
  if (typeof patch.globalSystemPrompt === 'string') {
    adminConfig.globalSystemPrompt = patch.globalSystemPrompt.trim().slice(0, 16000);
  }
  schedulePersistAdminConfig();
  return adminConfig;
}

export function normalizeBanTarget(rawTarget: string): { key: string; label: string } | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.length > 128) return null;

  if (
    trimmed.startsWith('ip:') ||
    trimmed.startsWith('uid:') ||
    trimmed.startsWith('vid:')
  ) {
    return { key: trimmed, label: trimmed };
  }

  if (isIP(trimmed) !== 0) {
    const hashed = hashIdentifier(trimmed);
    return { key: `ip:${hashed}`, label: `IP (${hashed.slice(0, 10)}...)` };
  }

  // Raw Firebase UID or 32-char hash
  if (/^[a-f0-9]{32}$/.test(trimmed)) {
    return { key: `ip:${trimmed}`, label: `IP Hash (${trimmed.slice(0, 10)}...)` };
  }

  return { key: `uid:${trimmed}`, label: `uid:${trimmed.slice(0, 18)}` };
}

export function banTarget(rawTarget: string, reason = 'Admin action'): BanRecord | null {
  const normalized = normalizeBanTarget(rawTarget);
  if (!normalized) return null;

  const record: BanRecord = {
    key: normalized.key,
    label: normalized.label,
    reason: reason.trim().slice(0, 140) || 'Admin action',
    bannedAt: new Date().toISOString(),
  };
  adminConfig.banned[normalized.key] = record;
  schedulePersistAdminConfig();
  recordTelemetryEvent('ADMIN_BAN', `${record.label} (${record.reason})`);
  return record;
}

export function unbanTarget(rawKey: string): boolean {
  const trimmed = rawKey.trim();
  if (!trimmed) return false;

  if (adminConfig.banned[trimmed]) {
    delete adminConfig.banned[trimmed];
    schedulePersistAdminConfig();
    recordTelemetryEvent('ADMIN_UNBAN', trimmed);
    return true;
  }

  const normalized = normalizeBanTarget(trimmed);
  if (normalized && adminConfig.banned[normalized.key]) {
    delete adminConfig.banned[normalized.key];
    schedulePersistAdminConfig();
    recordTelemetryEvent('ADMIN_UNBAN', normalized.label);
    return true;
  }

  return false;
}

export function clearAllBans(): number {
  const count = Object.keys(adminConfig.banned).length;
  adminConfig.banned = {};
  schedulePersistAdminConfig();
  recordTelemetryEvent('ADMIN_UNBAN_ALL', `Cleared ${count} ban entries`);
  return count;
}

export function isAnyKeyBanned(candidateKeys: string[]): BanRecord | null {
  for (const k of candidateKeys) {
    const found = adminConfig.banned[k];
    if (found) return found;
  }
  return null;
}

export function recordTelemetryEvent(type: string, detail: string): void {
  telemetry.recentEvents.unshift({
    ts: new Date().toISOString(),
    type: type.slice(0, 32),
    detail: detail.slice(0, 160),
  });
  if (telemetry.recentEvents.length > 30) {
    telemetry.recentEvents.length = 30;
  }
}

export function incrementTelemetry(
  metric:
    | 'api'
    | 'chat'
    | 'code'
    | 'prompt'
    | 'blocked'
    | 'rateLimited'
    | 'refusalFailover'
    | 'modelError'
): void {
  if (metric === 'api') telemetry.totalApiRequests += 1;
  else if (metric === 'chat') telemetry.totalChatRequests += 1;
  else if (metric === 'code') telemetry.totalCodeRequests += 1;
  else if (metric === 'prompt') telemetry.totalPromptRequests += 1;
  else if (metric === 'blocked') telemetry.totalBlockedRequests += 1;
  else if (metric === 'rateLimited') telemetry.totalRateLimited += 1;
  else if (metric === 'refusalFailover') telemetry.totalRefusalFailovers += 1;
  else if (metric === 'modelError') telemetry.totalModelErrors += 1;
}

export function getTelemetrySnapshot() {
  return {
    ...telemetry,
    uptimeSec: Math.floor((Date.now() - telemetry.startedAtMs) / 1000),
    banCount: Object.keys(adminConfig.banned).length,
  };
}
