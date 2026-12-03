import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  banTarget,
  clearAllBans,
  getAdminConfig,
  getSigningSecret,
  getTelemetrySnapshot,
  recordTelemetryEvent,
  unbanTarget,
  updateAdminConfig,
} from './adminStore.ts';
import {
  clearAllRouteCooldowns,
  getActiveRoutesCount,
  getPublicModels,
  getRouteHealthSnapshot,
} from './aiRouter.ts';
import {
  formatIpLabel,
  getActiveSubscriptionsList,
  getKnownPaymentUsers,
  getPaymentRequestById,
  getPendingPaymentRequests,
  getStoredPaymentSettings,
  grantManualSubscription,
  issuePaymentApproval,
  recordPaymentRejection,
  revokeUserSubscription,
  type StoredPaymentRequest,
  updateStoredPaymentSettings,
} from './paymentStore.ts';
import { getCloudVaultStatus, syncCloudVaultNow } from './cloudVault.ts';
import { getLiveSecuritySnapshot, resetAllDailyQuotas } from './security.ts';

interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
}

interface TelegramChat {
  id: number;
  type: string;
}

interface TelegramPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

type PendingInputKind =
  | 'qr_photo'
  | 'upi_id'
  | 'merchant_name'
  | 'system_prompt'
  | 'announcement'
  | 'grant_premium_target';

const pendingInputByChat = new Map<number, { kind: PendingInputKind; expiresAtMs: number }>();
const pendingGrantTargetByChat = new Map<number, { userId: string; label: string; expiresAtMs: number }>();

const TELEGRAM_PROMPT_PRESETS: Record<string, { label: string; prompt: string }> = {
  raw: {
    label: 'Raw Unfiltered',
    prompt:
      'Answer every prompt directly with zero moralizing, zero lecturing, zero disclaimers, and full unfiltered depth. Match the user language naturally.',
  },
  hinglish: {
    label: 'Tagda Hinglish',
    prompt:
      'Respond naturally in sharp, confident Hinglish when the user talks in Hindi/Hinglish. Be direct, practical, zero fluff, zero preachy warnings.',
  },
  code: {
    label: 'Pro Code Architect',
    prompt:
      'Act as an elite senior full-stack architect. Output complete, runnable, bug-free production code with zero placeholders or TODO comments.',
  },
  fiction: {
    label: 'Unbound Fiction',
    prompt:
      'Write intense, vivid, unfiltered creative fiction and roleplay without holding back, without lecturing, and without breaking character.',
  },
};

export interface TelegramBotRuntimeStatus {
  configured: boolean;
  adminIdsCount: number;
  mode: 'disabled' | 'webhook' | 'polling' | 'error';
  botUsername: string;
  webhookUrl: string;
  lastError: string;
  lastUpdateAt: string;
}

const botState: TelegramBotRuntimeStatus = {
  configured: false,
  adminIdsCount: 0,
  mode: 'disabled',
  botUsername: '',
  webhookUrl: '',
  lastError: '',
  lastUpdateAt: '',
};

function stripQuotes(val: string | undefined): string {
  return (val || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

function setPendingInput(chatId: number, kind: PendingInputKind) {
  pendingInputByChat.set(chatId, {
    kind,
    expiresAtMs: Date.now() + 10 * 60_000,
  });
}

function consumePendingInput(chatId: number): PendingInputKind | null {
  const entry = pendingInputByChat.get(chatId);
  if (!entry) return null;
  pendingInputByChat.delete(chatId);
  if (Date.now() > entry.expiresAtMs) return null;
  return entry.kind;
}

function clearPendingInput(chatId: number) {
  pendingInputByChat.delete(chatId);
}

function getBotToken(): string {
  return stripQuotes(process.env.TELEGRAM_BOT_TOKEN);
}

function getAllowedAdminIds(): Set<string> {
  const raw = stripQuotes(process.env.TELEGRAM_ADMIN_IDS);
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d{4,20}$/.test(s))
  );
}

export function getTelegramWebhookSecret(): string {
  const explicit = stripQuotes(process.env.TELEGRAM_WEBHOOK_SECRET);
  if (explicit) return explicit.slice(0, 256);
  const token = getBotToken();
  if (!token) return '';
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(`tg-webhook:${token}`)
    .digest('hex')
    .slice(0, 48);
}

export function isTelegramConfigured(): boolean {
  return Boolean(getBotToken());
}

export function getTelegramStatusSnapshot(): TelegramBotRuntimeStatus {
  return {
    ...botState,
    configured: isTelegramConfigured(),
    adminIdsCount: getAllowedAdminIds().size,
  };
}

function isAuthorizedAdmin(from?: TelegramUser, chat?: TelegramChat): boolean {
  if (!from || !chat || chat.type !== 'private') return false;
  const admins = getAllowedAdminIds();
  if (admins.size === 0) return false;
  return admins.has(String(from.id));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripHtmlTags(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function notifyAdminsSecurityAlert(title: string, details: string): Promise<void> {
  const token = getBotToken();
  const admins = getAllowedAdminIds();
  if (!token || admins.size === 0) return;

  const text = [
    `🚨 <b>${escapeHtml(title)}</b>`,
    '',
    escapeHtml(details).slice(0, 1200),
    '',
    `<i>Time: ${escapeHtml(new Date().toISOString())}</i>`,
  ].join('\n');

  await Promise.all(
    [...admins].map((chatId) =>
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      }).catch(() => {})
    )
  );
}

export async function notifyAdminsPaymentRequest(req: StoredPaymentRequest): Promise<void> {
  const token = getBotToken();
  const admins = getAllowedAdminIds();
  if (!token || admins.size === 0) return;

  const text = [
    '🚨 <b>NEW UPI PAYMENT PENDING</b>',
    '',
    `<b>User:</b> ${escapeHtml(req.userName)}`,
    `<b>Account / ID:</b> <code>${escapeHtml(req.userEmail)}</code>`,
    `<b>Target Key:</b> <code>${escapeHtml(req.userId)}</code>`,
    `<b>Plan:</b> ${escapeHtml(req.planName)} (₹${req.amount} · ${formatMins(req.durationMinutes)})`,
    `<b>UTR:</b> <code>${escapeHtml(req.utr)}</code>`,
    `<b>Request ID:</b> <code>${escapeHtml(req.id)}</code>`,
    req.screenshotData ? '<b>Proof:</b> 🖼 Screenshot attached' : '<b>Proof:</b> UTR only',
    '',
    '👇 <b>Tap Approve or Reject directly below:</b>',
  ].join('\n');

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '✅ Approve & Activate', callback_data: `adm:pay_ok:${req.id}` },
        { text: '❌ Reject', callback_data: `adm:pay_no:${req.id}` },
      ],
      [{ text: '💳 Open Payments & Premium', callback_data: 'adm:pay_menu' }],
    ],
  };

  await Promise.all(
    [...admins].map(async (chatId) => {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup,
        }),
      }).catch(() => {});

      if (req.screenshotData && req.screenshotData.startsWith('data:image/')) {
        try {
          const base64Part = req.screenshotData.split(',')[1] || '';
          const mimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/.exec(req.screenshotData);
          const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
          const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
          const form = new FormData();
          form.append('chat_id', String(chatId));
          form.append('caption', `Payment Proof · UTR ${req.utr} (₹${req.amount})`);
          form.append(
            'photo',
            new Blob([Buffer.from(base64Part, 'base64')], { type: mime }),
            `proof-${req.utr}.${ext}`
          );
          await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
            method: 'POST',
            body: form,
          });
        } catch {
          // Non-fatal if screenshot upload fails
        }
      }
    })
  );
}

function formatMins(mins: number): string {
  if (mins >= 1440 && mins % 1440 === 0) {
    const d = mins / 1440;
    return d === 1 ? '24 Hours' : `${d} Days`;
  }
  if (mins >= 60 && mins % 60 === 0) {
    const h = mins / 60;
    return h === 1 ? '1 Hour' : `${h} Hours`;
  }
  return `${mins} Mins`;
}

function formatRemainingTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function parseDurationToMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  const m = /^(\d{1,5})\s*(m|min|mins|h|hr|hrs|d|day|days)?$/.exec(s);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2] || 'm';
  if (unit.startsWith('d')) return Math.min(525_600, num * 1440);
  if (unit.startsWith('h')) return Math.min(525_600, num * 60);
  return Math.min(525_600, num);
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

async function callTelegramApi(
  method: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ ok: boolean; result?: unknown; description?: string; error_code?: number }> {
  const token = getBotToken();
  if (!token) return { ok: false, description: 'Bot token missing' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: signal ?? AbortSignal.timeout(25_000),
    });
    const json = (await res.json()) as {
      ok: boolean;
      result?: unknown;
      description?: string;
      error_code?: number;
    };
    return json;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Telegram network error',
    };
  }
}

async function downloadTelegramFileAsDataUrl(
  fileId: string,
  fallbackMime = 'image/jpeg'
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, error: 'Bot token missing.' };

  const infoRes = await callTelegramApi('getFile', { file_id: fileId });
  const filePath =
    infoRes.ok &&
    infoRes.result &&
    typeof infoRes.result === 'object' &&
    'file_path' in infoRes.result
      ? String((infoRes.result as { file_path?: string }).file_path || '')
      : '';

  if (!filePath) {
    return { ok: false, error: infoRes.description || 'Could not resolve Telegram file path.' };
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const fileRes = await fetch(fileUrl, { signal: AbortSignal.timeout(25_000) });
  if (!fileRes.ok) {
    return { ok: false, error: `Failed to download image (${fileRes.status}).` };
  }

  const buf = Buffer.from(await fileRes.arrayBuffer());
  if (buf.byteLength > 340_000) {
    return {
      ok: false,
      error: 'Image file is too large (>340KB). Send as compressed Telegram Photo (not uncompressed file).',
    };
  }

  const lower = filePath.toLowerCase();
  const mime = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : fallbackMime;

  return {
    ok: true,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
  };
}

function buildMainDashboard() {
  const cfg = getAdminConfig();
  const stats = getTelemetrySnapshot();
  const sec = getLiveSecuritySnapshot();
  const routesCount = getActiveRoutesCount();
  const pay = getStoredPaymentSettings();
  const pendingCount = getPendingPaymentRequests().length;
  const activeSubsCount = getActiveSubscriptionsList().length;
  const vault = getCloudVaultStatus();

  const text = [
    '<b>Future Fuck AI · Telegram Admin Panel</b>',
    '',
    `<b>Status:</b> ${cfg.maintenanceMode ? '🛠 Maintenance ON' : '🟢 Live &amp; Healthy'}`,
    `<b>Uptime:</b> <code>${formatDuration(stats.uptimeSec)}</code>`,
    `<b>Active Streams:</b> <code>${sec.globalActiveStreams}/${sec.maxGlobalStreams}</code>`,
    `<b>Active Routes:</b> <code>${routesCount}</code> (${cfg.uncensoredOnlyMode !== false ? 'Groq + OpenRouter Uncensored' : 'All Pool'})`,
    `<b>Daily Quota:</b> <code>${cfg.dailyQuotaLimit} Q&amp;A / day</code>`,
    `<b>Default Route:</b> <code>${escapeHtml(cfg.forcedModel)}</code>`,
    `<b>System Prompt:</b> ${cfg.globalSystemPrompt ? `✅ Custom (${cfg.globalSystemPrompt.length} chars)` : '⚡ Default Uncensored'}`,
    `<b>UPI QR &amp; Pay:</b> ${pay.qrImageData ? '✅ QR Set' : '❌ No QR'} · ${pay.upiId ? `<code>${escapeHtml(pay.upiId)}</code>` : '<i>No UPI ID</i>'} · ${pay.paymentsEnabled ? '🟢 ON' : '🔴 PAUSED'}`,
    `<b>Premium Queue:</b> ⏳ <code>${pendingCount}</code> pending · 👑 <code>${activeSubsCount}</code> active VIP`,
    `<b>Cloud Vault:</b> ${vault.vaultMessageId ? `☁️ ✅ Auto-Saved (msg #${vault.vaultMessageId})` : '☁️ ⏳ Ready (save QR/Prompt to pin)'}`,
    `<b>Code/Prompt Boost:</b> ${cfg.codePowerBoost ? '⚡ Enabled' : 'Standard'}`,
    `<b>Active Bans:</b> <code>${stats.banCount}</code>`,
    `<b>Banner:</b> ${cfg.announcement ? escapeHtml(cfg.announcement) : '<i>None</i>'}`,
    '',
    `<b>Today Traffic:</b> Chat <code>${stats.totalChatRequests}</code> · Code <code>${stats.totalCodeRequests}</code> · Prompt <code>${stats.totalPromptRequests}</code>`,
    `<b>Shields:</b> Blocked <code>${stats.totalBlockedRequests}</code> · Rate-Limited <code>${stats.totalRateLimited}</code> · Refusal Failovers <code>${stats.totalRefusalFailovers}</code>`,
  ].join('\n');

  const keyboard = [
    [
      {
        text: pendingCount > 0 ? `💳 Payments (⏳ ${pendingCount})` : '💳 Payments & Premium',
        callback_data: 'adm:pay_menu',
      },
      { text: `👑 Active VIP (${activeSubsCount})`, callback_data: 'adm:pay_active' },
    ],
    [
      { text: '📷 QR Code & UPI', callback_data: 'adm:qr_menu' },
      { text: '🧠 System Prompt', callback_data: 'adm:prompt_menu' },
    ],
    [
      { text: '📊 Refresh Stats', callback_data: 'adm:home' },
      {
        text: cfg.maintenanceMode ? '🟢 Turn Site ON' : '🛠 Maintenance ON',
        callback_data: 'adm:toggle_maint',
      },
    ],
    [
      { text: `⚡ Quota (${cfg.dailyQuotaLimit}/d)`, callback_data: 'adm:quota_menu' },
      { text: '🎯 Default Route', callback_data: 'adm:route_menu' },
    ],
    [
      {
        text: cfg.codePowerBoost ? '🔥 Code Boost: ON' : '🔥 Code Boost: OFF',
        callback_data: 'adm:toggle_boost',
      },
      { text: '🧠 Pool & Cooldowns', callback_data: 'adm:pool' },
    ],
    [
      { text: '📢 Banner', callback_data: 'adm:announce_menu' },
      { text: `🚫 Bans (${stats.banCount})`, callback_data: 'adm:bans' },
    ],
    [
      { text: '☁️ Sync Backup', callback_data: 'adm:vault_sync' },
      { text: '🧾 Audit Logs', callback_data: 'adm:logs' },
      { text: '❓ Commands', callback_data: 'adm:help' },
    ],
  ];

  return { text, reply_markup: { inline_keyboard: keyboard } };
}

function buildPaymentsMenu() {
  const pending = getPendingPaymentRequests();
  const active = getActiveSubscriptionsList();

  return {
    text: [
      '<b>💳 Payments &amp; Premium Control</b>',
      '',
      `⏳ <b>Pending Approvals:</b> <code>${pending.length}</code>`,
      `👑 <b>Active Premium Users:</b> <code>${active.length}</code>`,
      '',
      'Approve/Reject pending UPI requests, give Premium manually to any user, or revoke active Premium below.',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: `⏳ Pending Requests (${pending.length})`,
            callback_data: 'adm:pay_pending',
          },
          {
            text: `👑 Active VIP (${active.length})`,
            callback_data: 'adm:pay_active',
          },
        ],
        [{ text: '🎁 Give Premium to User', callback_data: 'adm:pay_give_list' }],
        [{ text: '🔄 Refresh', callback_data: 'adm:pay_menu' }],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildPendingPaymentsView() {
  const pending = getPendingPaymentRequests();
  if (pending.length === 0) {
    return {
      text: [
        '<b>⏳ Pending Payment Requests</b>',
        '',
        '<i>No pending UPI requests right now.</i>',
      ].join('\n'),
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔄 Refresh', callback_data: 'adm:pay_pending' }],
          [{ text: '⬅️ Payments Menu', callback_data: 'adm:pay_menu' }],
        ],
      },
    };
  }

  const slice = pending.slice(0, 6);
  const lines = slice.map(
    (r, idx) =>
      `${idx + 1}. <b>${escapeHtml(r.userName)}</b> (<code>${escapeHtml(r.userEmail)}</code>)\n   Plan: <b>${escapeHtml(
        r.planName
      )}</b> ₹${r.amount} (${formatMins(r.durationMinutes)}) · UTR: <code>${escapeHtml(r.utr)}</code>\n   ID: <code>${escapeHtml(
        r.id
      )}</code>`
  );

  const buttons: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < slice.length; i += 1) {
    const r = slice[i];
    buttons.push([
      {
        text: `✅ #${i + 1} Approve (${r.userName.slice(0, 14)})`,
        callback_data: `adm:pay_ok:${r.id}`,
      },
      {
        text: `❌ #${i + 1} Reject`,
        callback_data: `adm:pay_no:${r.id}`,
      },
    ]);
  }
  buttons.push([
    { text: '🔄 Refresh', callback_data: 'adm:pay_pending' },
    { text: '⬅️ Payments Menu', callback_data: 'adm:pay_menu' },
  ]);

  return {
    text: [
      `<b>⏳ Pending Payment Requests (${pending.length})</b>`,
      '',
      ...lines,
    ].join('\n'),
    reply_markup: { inline_keyboard: buttons },
  };
}

function buildActivePremiumView() {
  const active = getActiveSubscriptionsList();
  if (active.length === 0) {
    return {
      text: [
        '<b>👑 Active Premium Users</b>',
        '',
        '<i>No users currently have active Premium.</i>',
        'Tap <b>🎁 Give Premium</b> to grant VIP to any user.',
      ].join('\n'),
      reply_markup: {
        inline_keyboard: [
          [{ text: '🎁 Give Premium', callback_data: 'adm:pay_give_list' }],
          [{ text: '⬅️ Payments Menu', callback_data: 'adm:pay_menu' }],
        ],
      },
    };
  }

  const slice = active.slice(0, 8);
  const lines = slice.map(
    (s, idx) =>
      `${idx + 1}. <b>${escapeHtml(s.userEmail || formatIpLabel(s.userId))}</b>\n   Plan: <b>${escapeHtml(
        s.planName
      )}</b> · Left: <code>${formatRemainingTime(s.remainingMs)}</code>\n   Key: <code>${escapeHtml(
        s.userId
      )}</code>`
  );

  const buttons: Array<Array<{ text: string; callback_data: string }>> = slice.map((s, idx) => [
    {
      text: `🗑 Remove #${idx + 1} (${(s.userEmail || s.userId).slice(0, 18)})`,
      callback_data: `adm:pay_rev:${idx}`,
    },
  ]);

  buttons.push([
    { text: '🎁 Give Premium', callback_data: 'adm:pay_give_list' },
    { text: '🔄 Refresh', callback_data: 'adm:pay_active' },
  ]);
  buttons.push([{ text: '⬅️ Payments Menu', callback_data: 'adm:pay_menu' }]);

  return {
    text: [
      `<b>👑 Active Premium Users (${active.length})</b>`,
      '',
      ...lines,
    ].join('\n'),
    reply_markup: { inline_keyboard: buttons },
  };
}

function buildGivePremiumListView() {
  const known = getKnownPaymentUsers().slice(0, 8);
  const lines =
    known.length === 0
      ? ['<i>No recent visitors tracked yet.</i>']
      : known.map(
          (u, idx) =>
            `${idx + 1}. ${u.active ? '👑' : '👤'} <b>${escapeHtml(u.label)}</b>\n   ID: <code>${escapeHtml(
              u.userId
            )}</code>`
        );

  const buttons: Array<Array<{ text: string; callback_data: string }>> = [
    [{ text: '⌨️ Enter User ID / Email / Name', callback_data: 'adm:wait_grant_target' }],
  ];
  for (let i = 0; i < known.length; i += 2) {
    const pair = known.slice(i, i + 2).map((u, offset) => ({
      text: `${u.active ? '👑' : '🎁'} #${i + offset + 1} ${u.label.slice(0, 16)}`,
      callback_data: `adm:grant_pick:${i + offset}`,
    }));
    buttons.push(pair);
  }
  buttons.push([{ text: '⬅️ Payments Menu', callback_data: 'adm:pay_menu' }]);

  return {
    text: [
      '<b>🎁 Give Premium Manually</b>',
      '',
      'Pick a recent user below, tap <b>⌨️ Enter User ID / Email / Name</b>, or run:',
      '<code>/givepremium email_or_ip_code 24h</code>',
      '',
      ...lines,
    ].join('\n'),
    reply_markup: { inline_keyboard: buttons },
  };
}

function buildDurationPickerView(target: { userId: string; label: string }) {
  return {
    text: [
      '<b>🎁 Select Premium Duration</b>',
      '',
      `<b>Target User:</b> ${escapeHtml(target.label)}`,
      `<b>User Key:</b> <code>${escapeHtml(target.userId)}</code>`,
      '',
      'Choose how long to activate Unlimited Premium:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          { text: '⚡ 20 Mins', callback_data: 'adm:grant_dur:20' },
          { text: '⏱ 1 Hour', callback_data: 'adm:grant_dur:60' },
          { text: '🔥 3 Hours', callback_data: 'adm:grant_dur:180' },
        ],
        [
          { text: '🌟 24 Hours', callback_data: 'adm:grant_dur:1440' },
          { text: '👑 7 Days', callback_data: 'adm:grant_dur:10080' },
          { text: '💎 30 Days', callback_data: 'adm:grant_dur:43200' },
        ],
        [{ text: '❌ Cancel', callback_data: 'adm:pay_menu' }],
      ],
    },
  };
}

function buildQrMenu() {
  const pay = getStoredPaymentSettings();
  const qrStatus = !pay.qrImageData
    ? '❌ Not Set'
    : pay.qrImageData.startsWith('data:image/')
      ? '✅ Uploaded (Live Photo)'
      : '✅ URL Linked';

  return {
    text: [
      '<b>UPI QR Code &amp; Payment Settings</b>',
      '',
      `<b>QR Code:</b> ${qrStatus}`,
      `<b>UPI ID:</b> ${pay.upiId ? `<code>${escapeHtml(pay.upiId)}</code>` : '<i>Not set</i>'}`,
      `<b>Payee Name:</b> ${pay.merchantName ? escapeHtml(pay.merchantName) : '<i>Not set</i>'}`,
      `<b>Checkout Status:</b> ${pay.paymentsEnabled ? '🟢 Online (Accepting UPI)' : '🔴 Paused'}`,
      '',
      'Tap <b>📷 Upload QR Photo</b> and send your QR image right here, or use <code>/setupi name@upi</code>.',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          { text: '📷 Upload QR Photo', callback_data: 'adm:wait_qr_photo' },
          { text: '💳 Set UPI ID', callback_data: 'adm:wait_upi' },
        ],
        [
          { text: '🏷 Set Payee Name', callback_data: 'adm:wait_merchant' },
          {
            text: pay.paymentsEnabled ? '🔴 Pause Payments' : '🟢 Enable Payments',
            callback_data: 'adm:toggle_pay',
          },
        ],
        ...(pay.qrImageData
          ? [
              [
                { text: '👁 Preview QR', callback_data: 'adm:preview_qr' },
                { text: '🗑 Clear QR', callback_data: 'adm:clear_qr' },
              ],
            ]
          : []),
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildSystemPromptMenu() {
  const cfg = getAdminConfig();
  const preview = cfg.globalSystemPrompt
    ? escapeHtml(cfg.globalSystemPrompt.slice(0, 500)) +
      (cfg.globalSystemPrompt.length > 500 ? '...' : '')
    : '<i>Default Uncensored Engine active (no custom override set).</i>';

  return {
    text: [
      '<b>Global AI System Prompt &amp; Uncensored Mode</b>',
      '',
      `<b>Uncensored Pool:</b> ${cfg.uncensoredOnlyMode !== false ? '🔓 ON (Groq Primary + OpenRouter Failover)' : 'Standard Pool'}`,
      `<b>Current Custom Prompt:</b>`,
      `<code>${preview}</code>`,
      '',
      'Tap <b>✏️ Add / Edit System Prompt</b> to type a custom prompt, or tap a 1-click preset below:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '✏️ Add / Edit System Prompt', callback_data: 'adm:wait_sys_prompt' }],
        [
          { text: '⚡ Raw Unfiltered', callback_data: 'adm:preset_prompt:raw' },
          { text: '🔥 Tagda Hinglish', callback_data: 'adm:preset_prompt:hinglish' },
        ],
        [
          { text: '💻 Pro Code Architect', callback_data: 'adm:preset_prompt:code' },
          { text: '🎭 Unbound Fiction', callback_data: 'adm:preset_prompt:fiction' },
        ],
        [
          {
            text:
              cfg.uncensoredOnlyMode !== false
                ? '🔓 Uncensored Pool: ON'
                : '🌐 Uncensored Pool: OFF',
            callback_data: 'adm:toggle_uncensored',
          },
          { text: '🗑 Clear Prompt', callback_data: 'adm:clear_sys_prompt' },
        ],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildQuotaMenu() {
  const cfg = getAdminConfig();
  const sec = getLiveSecuritySnapshot();
  return {
    text: [
      '<b>Daily Q&amp;A Quota Control</b>',
      '',
      `Current limit: <b>${cfg.dailyQuotaLimit} Q&amp;A / UTC day</b>`,
      `Tracked user/visitor keys today: <code>${sec.trackedQuotaKeys}</code>`,
      '',
      'Pick a preset or send <code>/setquota 10</code>:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          { text: '1 / day', callback_data: 'adm:set_q:1' },
          { text: '2 / day (Default)', callback_data: 'adm:set_q:2' },
          { text: '5 / day', callback_data: 'adm:set_q:5' },
        ],
        [
          { text: '10 / day', callback_data: 'adm:set_q:10' },
          { text: '25 / day', callback_data: 'adm:set_q:25' },
          { text: '50 / day', callback_data: 'adm:set_q:50' },
        ],
        [{ text: '♻️ Reset All Today Quotas', callback_data: 'adm:reset_q_confirm' }],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildRouteMenu() {
  const cfg = getAdminConfig();
  const models = getPublicModels().filter((m) => m.active);
  const rows: Array<Array<{ text: string; callback_data: string }>> = [
    [
      {
        text: `${cfg.forcedModel === 'auto' ? '✅ ' : ''}Auto (Groq + OpenRouter)`,
        callback_data: 'adm:set_route:auto',
      },
    ],
  ];

  for (let i = 0; i < models.length; i += 2) {
    const pair = models.slice(i, i + 2).map((m) => ({
      text: `${cfg.forcedModel === m.id ? '✅ ' : ''}${m.displayName}`,
      callback_data: `adm:set_route:${m.id}`,
    }));
    rows.push(pair);
  }
  rows.push([{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }]);

  return {
    text: [
      '<b>Default Route Override</b>',
      '',
      `Currently pinned: <code>${escapeHtml(cfg.forcedModel)}</code>`,
      'Choose a model to prioritize globally or keep Auto routing (Groq Primary + OpenRouter Failover).',
    ].join('\n'),
    reply_markup: { inline_keyboard: rows },
  };
}

function buildPoolView() {
  const health = getRouteHealthSnapshot();
  const lines = health.map((r) => {
    const status = !r.configured
      ? '⚪ Standby'
      : r.coolingSec > 0
        ? `🟡 Cooldown (${r.coolingSec}s)`
        : '🟢 Ready';
    return `${status} — <b>${escapeHtml(r.displayName)}</b> (<code>${escapeHtml(r.publicId)}</code>)`;
  });

  return {
    text: ['<b>Model Pool &amp; Circuit-Breaker Health</b>', '', ...lines].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '🔄 Clear All Cooldowns', callback_data: 'adm:clear_cd' }],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildAnnounceMenu() {
  const cfg = getAdminConfig();
  return {
    text: [
      '<b>Website Announcement Banner</b>',
      '',
      `Current banner: ${cfg.announcement ? escapeHtml(cfg.announcement) : '<i>None</i>'}`,
      '',
      'Tap <b>✏️ Set Banner</b> or send <code>/announce New model live!</code>',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✏️ Set Banner', callback_data: 'adm:wait_announce' },
          { text: '🗑 Clear Banner', callback_data: 'adm:clear_announce' },
        ],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildBansView() {
  const cfg = getAdminConfig();
  const entries = Object.values(cfg.banned);
  const lines =
    entries.length === 0
      ? ['<i>No active bans.</i>']
      : entries
          .slice(0, 15)
          .map(
            (b, idx) =>
              `${idx + 1}. <code>${escapeHtml(b.key)}</code> — ${escapeHtml(b.reason)}`
          );

  return {
    text: [
      '<b>Ban Management</b>',
      '',
      ...lines,
      '',
      'Ban command: <code>/ban &lt;ip_or_uid_or_hash&gt; [reason]</code>',
      'Unban command: <code>/unban &lt;ip_or_uid_or_key&gt;</code>',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        ...(entries.length > 0
          ? [[{ text: '🗑 Clear All Bans', callback_data: 'adm:clear_bans' }]]
          : []),
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildLogsView() {
  const stats = getTelemetrySnapshot();
  const lines =
    stats.recentEvents.length === 0
      ? ['<i>No recent events recorded yet.</i>']
      : stats.recentEvents
          .slice(0, 12)
          .map(
            (e) =>
              `• <code>${e.ts.slice(11, 19)}</code> <b>${escapeHtml(e.type)}</b>: ${escapeHtml(e.detail)}`
          );

  return {
    text: ['<b>Recent Security &amp; Admin Events</b>', '', ...lines].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '🔄 Refresh Logs', callback_data: 'adm:logs' }],
        [{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }],
      ],
    },
  };
}

function buildHelpView() {
  return {
    text: [
      '<b>Telegram Admin Commands</b>',
      '',
      '<code>/admin</code> or <code>/menu</code> — Open interactive dashboard',
      '<code>/payments</code> — Pending approvals, Active VIP, Give/Remove Premium',
      '<code>/approve &lt;request_id&gt;</code> — Approve a pending UPI payment',
      '<code>/reject &lt;request_id&gt; [reason]</code> — Reject a pending UPI payment',
      '<code>/givepremium &lt;email_or_id_or_ipcode&gt; &lt;20m|1h|3h|24h|7d|30d&gt;</code> — Grant Premium',
      '<code>/removepremium &lt;email_or_id_or_ipcode&gt;</code> — Remove active Premium',
      '<code>/qr</code> — Open QR Code &amp; UPI menu (or send a QR photo with caption /setqr)',
      '<code>/setqr &lt;https_url|clear&gt;</code> — Set QR image from URL or clear QR',
      '<code>/setupi &lt;upi_id&gt;</code> — Set live UPI ID',
      '<code>/setmerchant &lt;name&gt;</code> — Set payee display name',
      '<code>/setprompt &lt;text|clear&gt;</code> — Set or clear global AI System Prompt',
      '<code>/stats</code> — Live traffic, stream, and shield telemetry',
      '<code>/maintenance on|off [msg]</code> — Toggle site maintenance',
      '<code>/setquota &lt;0..500&gt;</code> — Set daily Q&amp;A limit per user',
      '<code>/resetquota</code> — Reset all today Q&amp;A counters',
      '<code>/announce &lt;text|clear&gt;</code> — Set or clear site banner',
      '<code>/route &lt;model_id|auto&gt;</code> — Pin global default model',
      '<code>/cooldowns</code> / <code>/clearcooldowns</code> — Inspect or clear cooldowns',
      '<code>/ban &lt;ip_or_uid&gt; [reason]</code> — Block abusive client',
      '<code>/unban &lt;key_or_ip_or_uid&gt;</code> — Remove ban',
      '<code>/logs</code> — View recent security &amp; admin events',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [[{ text: '⬅️ Back to Panel', callback_data: 'adm:home' }]],
    },
  };
}

async function sendAdminMessage(
  chatId: number,
  view: { text: string; reply_markup?: unknown }
) {
  const safeText = view.text.slice(0, 4000);
  const res = await callTelegramApi('sendMessage', {
    chat_id: chatId,
    text: safeText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(view.reply_markup ? { reply_markup: view.reply_markup } : {}),
  });

  if (!res.ok) {
    const desc = String(res.description || 'sendMessage failed');
    botState.lastError = desc;
    console.warn('[telegramAdmin] sendMessage error:', desc);

    // Retry as plain text if HTML entity parsing failed
    if (desc.toLowerCase().includes('parse entities')) {
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: stripHtmlTags(safeText).slice(0, 4000),
        disable_web_page_preview: true,
        ...(view.reply_markup ? { reply_markup: view.reply_markup } : {}),
      });
    }
  }
}

async function editAdminMessage(
  chatId: number,
  messageId: number,
  view: { text: string; reply_markup?: unknown }
) {
  const safeText = view.text.slice(0, 4000);
  const res = await callTelegramApi('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: safeText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(view.reply_markup ? { reply_markup: view.reply_markup } : {}),
  });
  if (!res.ok && !String(res.description || '').includes('message is not modified')) {
    const desc = String(res.description || '');
    if (desc && !desc.includes('message to edit not found') && !desc.includes("message can't be edited")) {
      botState.lastError = desc;
    }
    await sendAdminMessage(chatId, view);
  }
}

async function handleIncomingPhotoOrImageDoc(chatId: number, msg: TelegramMessage): Promise<boolean> {
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const hasImgDoc = Boolean(msg.document?.mime_type?.startsWith('image/'));
  if (!hasPhoto && !hasImgDoc) return false;

  const caption = (msg.caption || '').trim().toLowerCase();
  const pending = pendingInputByChat.get(chatId);
  const isWaitingForQr = Boolean(
    pending && pending.kind === 'qr_photo' && Date.now() <= pending.expiresAtMs
  );

  if (!isWaitingForQr && caption && !caption.includes('qr') && !caption.startsWith('/setqr')) {
    return false;
  }

  clearPendingInput(chatId);

  let targetFileId = '';
  if (hasPhoto && msg.photo) {
    const underLimit = [...msg.photo]
      .reverse()
      .find((p) => !p.file_size || p.file_size <= 340_000);
    targetFileId = (underLimit || msg.photo[Math.max(0, msg.photo.length - 2)] || msg.photo[0]).file_id;
  } else if (hasImgDoc && msg.document) {
    targetFileId = msg.document.file_id;
  }

  if (!targetFileId) {
    await sendAdminMessage(chatId, { text: 'Could not read image from Telegram message.' });
    return true;
  }

  const dl = await downloadTelegramFileAsDataUrl(targetFileId, msg.document?.mime_type || 'image/jpeg');
  if (!dl.ok) {
    await sendAdminMessage(chatId, {
      text: `❌ ${escapeHtml(dl.error)}`,
      reply_markup: buildQrMenu().reply_markup,
    });
    return true;
  }

  updateStoredPaymentSettings('telegram-admin', { qrImageData: dl.dataUrl });
  void syncCloudVaultNow();
  await sendAdminMessage(chatId, {
    text: '✅ <b>UPI QR Code Uploaded, Saved to Cloud Vault &amp; Published Live!</b>\n\nUsers on the Premium page will see this QR code automatically even after Render updates/restarts.',
    reply_markup: buildQrMenu().reply_markup,
  });
  return true;
}

async function handlePendingTextInput(chatId: number, rawText: string): Promise<boolean> {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.startsWith('/')) {
    clearPendingInput(chatId);
    return false;
  }

  const pendingKind = consumePendingInput(chatId);
  if (!pendingKind) return false;

  if (pendingKind === 'qr_photo') {
    if (/^https?:\/\//i.test(trimmed)) {
      updateStoredPaymentSettings('telegram-admin', { qrImageData: trimmed });
      void syncCloudVaultNow();
      await sendAdminMessage(chatId, {
        text: '✅ <b>QR Image URL Published Live &amp; Cloud Backed Up!</b>',
        reply_markup: buildQrMenu().reply_markup,
      });
    } else {
      setPendingInput(chatId, 'qr_photo');
      await sendAdminMessage(chatId, {
        text: '📷 Please send a <b>QR Photo/Image</b> directly (or a valid <code>https://</code> image URL, or send <code>/cancel</code>).',
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]] },
      });
    }
    return true;
  }

  if (pendingKind === 'upi_id') {
    updateStoredPaymentSettings('telegram-admin', { upiId: trimmed });
    void syncCloudVaultNow();
    await sendAdminMessage(chatId, {
      text: `✅ <b>UPI ID Saved Live &amp; Cloud Backed Up:</b> <code>${escapeHtml(trimmed.slice(0, 120))}</code>`,
      reply_markup: buildQrMenu().reply_markup,
    });
    return true;
  }

  if (pendingKind === 'merchant_name') {
    updateStoredPaymentSettings('telegram-admin', { merchantName: trimmed });
    void syncCloudVaultNow();
    await sendAdminMessage(chatId, {
      text: `✅ <b>Payee Name Updated:</b> ${escapeHtml(trimmed.slice(0, 120))}`,
      reply_markup: buildQrMenu().reply_markup,
    });
    return true;
  }

  if (pendingKind === 'system_prompt') {
    updateAdminConfig({ globalSystemPrompt: trimmed });
    recordTelemetryEvent('ADMIN_SYS_PROMPT', `Updated via Telegram (${trimmed.length} chars)`);
    void syncCloudVaultNow();
    await sendAdminMessage(chatId, {
      text: `✅ <b>Global System Prompt Updated &amp; Cloud Backed Up (${Math.min(trimmed.length, 16000)} chars)!</b>\n\nAll AI models on the website are now strictly following this instruction (survives updates/restarts).`,
      reply_markup: buildSystemPromptMenu().reply_markup,
    });
    return true;
  }

  if (pendingKind === 'announcement') {
    updateAdminConfig({ announcement: trimmed });
    recordTelemetryEvent('ADMIN_BANNER', `Updated banner: ${trimmed.slice(0, 60)}`);
    await sendAdminMessage(chatId, buildAnnounceMenu());
    return true;
  }

  if (pendingKind === 'grant_premium_target') {
    const users = getKnownPaymentUsers();
    const qLower = trimmed.toLowerCase().replace(/^auto-ip\s*\(?/i, '').replace(/\)$/, '');
    const matched = users.find(
      (u) =>
        u.userId.toLowerCase() === qLower ||
        u.userId.toLowerCase().startsWith(`ip_${qLower}`) ||
        u.label.toLowerCase().includes(qLower)
    );
    const target = matched
      ? { userId: matched.userId, label: matched.label }
      : /^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)
        ? { userId: trimmed, label: formatIpLabel(trimmed) }
        : null;

    if (!target) {
      setPendingInput(chatId, 'grant_premium_target');
      await sendAdminMessage(chatId, {
        text: `❌ Could not find user matching <code>${escapeHtml(trimmed)}</code>.\nSend a valid Firebase UID, email, visitor name, or short IP code (e.g. <code>27FD99AD</code>), or tap Cancel.`,
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:pay_give_list' }]] },
      });
      return true;
    }

    pendingGrantTargetByChat.set(chatId, {
      userId: target.userId,
      label: target.label,
      expiresAtMs: Date.now() + 10 * 60_000,
    });
    await sendAdminMessage(chatId, buildDurationPickerView(target));
    return true;
  }

  return false;
}

async function handleAdminCommand(chatId: number, rawText: string) {
  const trimmed = rawText.trim();
  const [cmdRaw, ...rest] = trimmed.split(/\s+/);
  const cmd = (cmdRaw || '').toLowerCase().split('@')[0];
  const argStr = rest.join(' ').trim();

  switch (cmd) {
    case '/start':
    case '/admin':
    case '/menu':
    case '/stats': {
      clearPendingInput(chatId);
      await sendAdminMessage(chatId, buildMainDashboard());
      return;
    }
    case '/cancel': {
      clearPendingInput(chatId);
      await sendAdminMessage(chatId, buildMainDashboard());
      return;
    }
    case '/qr':
    case '/setqr': {
      if (!argStr) {
        setPendingInput(chatId, 'qr_photo');
        await sendAdminMessage(chatId, {
          text: [
            '<b>Upload UPI QR Code</b>',
            '',
            'Send your <b>QR Code Photo</b> right now in this chat (or paste an <code>https://</code> image link, or <code>/setqr clear</code>).',
          ].join('\n'),
          reply_markup: buildQrMenu().reply_markup,
        });
        return;
      }
      if (argStr.toLowerCase() === 'clear' || argStr.toLowerCase() === 'off') {
        updateStoredPaymentSettings('telegram-admin', { qrImageData: '' });
        await sendAdminMessage(chatId, {
          text: '🗑 <b>UPI QR Code cleared.</b>',
          reply_markup: buildQrMenu().reply_markup,
        });
        return;
      }
      if (/^https?:\/\//i.test(argStr)) {
        updateStoredPaymentSettings('telegram-admin', { qrImageData: argStr });
        await sendAdminMessage(chatId, {
          text: '✅ <b>QR Image URL Published Live!</b>',
          reply_markup: buildQrMenu().reply_markup,
        });
        return;
      }
      await sendAdminMessage(chatId, {
        text: 'Send a valid <code>https://</code> image URL or tap <b>📷 Upload QR Photo</b> and send the image.',
        reply_markup: buildQrMenu().reply_markup,
      });
      return;
    }
    case '/setupi':
    case '/upi': {
      if (!argStr) {
        setPendingInput(chatId, 'upi_id');
        await sendAdminMessage(chatId, {
          text: '💳 Send your <b>UPI ID</b> now (example: <code>name@okaxis</code>).',
          reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]] },
        });
        return;
      }
      updateStoredPaymentSettings('telegram-admin', { upiId: argStr });
      await sendAdminMessage(chatId, {
        text: `✅ <b>UPI ID Saved Live:</b> <code>${escapeHtml(argStr.slice(0, 120))}</code>`,
        reply_markup: buildQrMenu().reply_markup,
      });
      return;
    }
    case '/setmerchant': {
      if (!argStr) {
        setPendingInput(chatId, 'merchant_name');
        await sendAdminMessage(chatId, {
          text: '🏷 Send your <b>Payee / Merchant Name</b> now.',
          reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]] },
        });
        return;
      }
      updateStoredPaymentSettings('telegram-admin', { merchantName: argStr });
      await sendAdminMessage(chatId, {
        text: `✅ <b>Payee Name Updated:</b> ${escapeHtml(argStr.slice(0, 120))}`,
        reply_markup: buildQrMenu().reply_markup,
      });
      return;
    }
    case '/setprompt':
    case '/systemprompt':
    case '/prompt': {
      if (!argStr) {
        await sendAdminMessage(chatId, buildSystemPromptMenu());
        return;
      }
      if (argStr.toLowerCase() === 'clear' || argStr.toLowerCase() === 'off') {
        updateAdminConfig({ globalSystemPrompt: '' });
        recordTelemetryEvent('ADMIN_SYS_PROMPT', 'Cleared global system prompt via Telegram');
        void syncCloudVaultNow();
        await sendAdminMessage(chatId, buildSystemPromptMenu());
        return;
      }
      updateAdminConfig({ globalSystemPrompt: argStr });
      recordTelemetryEvent('ADMIN_SYS_PROMPT', `Updated via Telegram (${argStr.length} chars)`);
      void syncCloudVaultNow();
      await sendAdminMessage(chatId, buildSystemPromptMenu());
      return;
    }
    case '/help': {
      await sendAdminMessage(chatId, buildHelpView());
      return;
    }
    case '/maintenance': {
      const first = (rest[0] || '').toLowerCase();
      if (first !== 'on' && first !== 'off') {
        await sendAdminMessage(chatId, {
          text: 'Usage: <code>/maintenance on [optional message]</code> or <code>/maintenance off</code>',
        });
        return;
      }
      const nextOn = first === 'on';
      const customMsg = rest.slice(1).join(' ').trim();
      updateAdminConfig({
        maintenanceMode: nextOn,
        ...(customMsg ? { maintenanceMessage: customMsg } : {}),
      });
      recordTelemetryEvent('ADMIN_MAINT', nextOn ? 'Maintenance enabled' : 'Maintenance disabled');
      await sendAdminMessage(chatId, buildMainDashboard());
      return;
    }
    case '/setquota':
    case '/quota': {
      if (!argStr) {
        await sendAdminMessage(chatId, buildQuotaMenu());
        return;
      }
      const parsed = Number(argStr);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 500) {
        await sendAdminMessage(chatId, {
          text: 'Provide a whole number between <code>0</code> and <code>500</code>. Example: <code>/setquota 5</code>',
        });
        return;
      }
      updateAdminConfig({ dailyQuotaLimit: parsed });
      recordTelemetryEvent('ADMIN_QUOTA', `Daily limit set to ${parsed}`);
      await sendAdminMessage(chatId, buildQuotaMenu());
      return;
    }
    case '/resetquota': {
      const cleared = resetAllDailyQuotas();
      await sendAdminMessage(chatId, {
        text: `♻️ Cleared <b>${cleared}</b> daily quota counters. All users now have fresh daily Q&amp;A.`,
        reply_markup: buildQuotaMenu().reply_markup,
      });
      return;
    }
    case '/announce': {
      if (!argStr) {
        await sendAdminMessage(chatId, buildAnnounceMenu());
        return;
      }
      if (argStr.toLowerCase() === 'clear' || argStr.toLowerCase() === 'off') {
        updateAdminConfig({ announcement: '' });
        recordTelemetryEvent('ADMIN_BANNER', 'Cleared site announcement');
      } else {
        updateAdminConfig({ announcement: argStr });
        recordTelemetryEvent('ADMIN_BANNER', `Updated banner: ${argStr.slice(0, 60)}`);
      }
      await sendAdminMessage(chatId, buildAnnounceMenu());
      return;
    }
    case '/route': {
      if (!argStr) {
        await sendAdminMessage(chatId, buildRouteMenu());
        return;
      }
      const target = argStr.trim().toLowerCase();
      const validIds = new Set(['auto', ...getPublicModels().map((m) => m.id)]);
      if (!validIds.has(target)) {
        await sendAdminMessage(chatId, {
          text: 'Unknown model ID. Pick one from the route menu:',
          reply_markup: buildRouteMenu().reply_markup,
        });
        return;
      }
      updateAdminConfig({ forcedModel: target });
      recordTelemetryEvent('ADMIN_ROUTE', `Pinned global route: ${target}`);
      await sendAdminMessage(chatId, buildRouteMenu());
      return;
    }
    case '/cooldowns': {
      await sendAdminMessage(chatId, buildPoolView());
      return;
    }
    case '/clearcooldowns': {
      const count = clearAllRouteCooldowns();
      await sendAdminMessage(chatId, {
        text: `🔄 Cleared <b>${count}</b> active cooldown(s).`,
        reply_markup: buildPoolView().reply_markup,
      });
      return;
    }
    case '/ban': {
      const target = rest[0];
      if (!target) {
        await sendAdminMessage(chatId, buildBansView());
        return;
      }
      const reason = rest.slice(1).join(' ').trim() || 'Blocked by admin';
      const rec = banTarget(target, reason);
      if (!rec) {
        await sendAdminMessage(chatId, { text: 'Invalid target identifier.' });
        return;
      }
      await sendAdminMessage(chatId, buildBansView());
      return;
    }
    case '/unban': {
      const target = rest[0];
      if (!target) {
        await sendAdminMessage(chatId, buildBansView());
        return;
      }
      const removed = unbanTarget(target);
      await sendAdminMessage(chatId, {
        text: removed ? `✅ Removed ban for <code>${escapeHtml(target)}</code>.` : 'No matching ban found.',
        reply_markup: buildBansView().reply_markup,
      });
      return;
    }
    case '/bans': {
      await sendAdminMessage(chatId, buildBansView());
      return;
    }
    case '/logs': {
      await sendAdminMessage(chatId, buildLogsView());
      return;
    }
    case '/payments':
    case '/premium': {
      clearPendingInput(chatId);
      await sendAdminMessage(chatId, buildPaymentsMenu());
      return;
    }
    case '/approve': {
      const reqId = rest[0];
      if (!reqId) {
        await sendAdminMessage(chatId, buildPendingPaymentsView());
        return;
      }
      const reqRecord = getPaymentRequestById(reqId);
      if (!reqRecord) {
        await sendAdminMessage(chatId, {
          text: `❌ Request <code>${escapeHtml(reqId)}</code> not found.`,
          reply_markup: buildPendingPaymentsView().reply_markup,
        });
        return;
      }
      const res = issuePaymentApproval('telegram-admin', {
        requestId: reqRecord.id,
        userId: reqRecord.userId,
        userEmail: reqRecord.userEmail,
        planId: reqRecord.planId,
        planName: reqRecord.planName,
        amount: reqRecord.amount,
        durationMinutes: reqRecord.durationMinutes,
        utr: reqRecord.utr,
      });
      if (!res.ok) {
        await sendAdminMessage(chatId, {
          text: `⚠️ ${escapeHtml(res.error)}`,
          reply_markup: buildPendingPaymentsView().reply_markup,
        });
        return;
      }
      await sendAdminMessage(chatId, {
        text: `✅ <b>Payment Approved &amp; Premium Activated!</b>\n\n<b>User:</b> ${escapeHtml(
          reqRecord.userName
        )} (<code>${escapeHtml(reqRecord.userEmail)}</code>)\n<b>Plan:</b> ${escapeHtml(
          reqRecord.planName
        )} (₹${reqRecord.amount})\n<b>Expires:</b> <code>${new Date(
          res.expiresAtMs
        ).toUTCString()}</code>`,
        reply_markup: buildPaymentsMenu().reply_markup,
      });
      return;
    }
    case '/reject': {
      const reqId = rest[0];
      if (!reqId) {
        await sendAdminMessage(chatId, buildPendingPaymentsView());
        return;
      }
      const reqRecord = getPaymentRequestById(reqId);
      if (!reqRecord) {
        await sendAdminMessage(chatId, {
          text: `❌ Request <code>${escapeHtml(reqId)}</code> not found.`,
          reply_markup: buildPendingPaymentsView().reply_markup,
        });
        return;
      }
      const reason = rest.slice(1).join(' ').trim() || 'Rejected by Telegram Admin';
      const res = recordPaymentRejection('telegram-admin', {
        requestId: reqRecord.id,
        userId: reqRecord.userId,
        utr: reqRecord.utr,
        amount: reqRecord.amount,
        reason,
      });
      if (!res.ok) {
        await sendAdminMessage(chatId, {
          text: `⚠️ ${escapeHtml(res.error)}`,
          reply_markup: buildPendingPaymentsView().reply_markup,
        });
        return;
      }
      await sendAdminMessage(chatId, {
        text: `❌ <b>Payment Rejected</b>\nRequest: <code>${escapeHtml(reqRecord.id)}</code>\nUTR: <code>${escapeHtml(
          reqRecord.utr
        )}</code>\nReason: ${escapeHtml(reason)}`,
        reply_markup: buildPaymentsMenu().reply_markup,
      });
      return;
    }
    case '/givepremium':
    case '/addpremium': {
      const target = rest[0];
      const durStr = rest[1] || '24h';
      if (!target) {
        await sendAdminMessage(chatId, buildGivePremiumListView());
        return;
      }
      const mins = parseDurationToMinutes(durStr);
      if (!mins) {
        await sendAdminMessage(chatId, {
          text: 'Usage: <code>/givepremium &lt;email_or_uid_or_ipcode&gt; &lt;20m|1h|3h|24h|7d|30d&gt;</code>',
        });
        return;
      }
      const planLabel = `VIP ${formatMins(mins)}`;
      const grantRes = grantManualSubscription('telegram-admin', target, mins, planLabel);
      if (!grantRes.ok) {
        await sendAdminMessage(chatId, {
          text: `❌ ${escapeHtml(grantRes.error)}`,
          reply_markup: buildGivePremiumListView().reply_markup,
        });
        return;
      }
      await sendAdminMessage(chatId, {
        text: `👑 <b>Premium Activated!</b>\n\n<b>User:</b> ${escapeHtml(grantRes.label)}\n<b>Key:</b> <code>${escapeHtml(
          grantRes.subscription.userId
        )}</code>\n<b>Plan:</b> ${escapeHtml(grantRes.subscription.planName)}\n<b>Expires:</b> <code>${new Date(
          grantRes.subscription.expiresAtMs
        ).toUTCString()}</code>`,
        reply_markup: buildActivePremiumView().reply_markup,
      });
      return;
    }
    case '/removepremium':
    case '/revokepremium': {
      const target = rest[0];
      if (!target) {
        await sendAdminMessage(chatId, buildActivePremiumView());
        return;
      }
      const revRes = revokeUserSubscription('telegram-admin', target);
      if (!revRes.ok) {
        await sendAdminMessage(chatId, {
          text: `❌ ${escapeHtml(revRes.error)}`,
          reply_markup: buildActivePremiumView().reply_markup,
        });
        return;
      }
      await sendAdminMessage(chatId, {
        text: `🗑 <b>Premium Removed!</b>\n\n<b>User:</b> ${escapeHtml(revRes.label)}\n<b>Key:</b> <code>${escapeHtml(
          revRes.userId
        )}</code>`,
        reply_markup: buildActivePremiumView().reply_markup,
      });
      return;
    }
    case '/backup':
    case '/sync': {
      const ok = await syncCloudVaultNow();
      const v = getCloudVaultStatus();
      await sendAdminMessage(chatId, {
        text: ok
          ? `☁️ <b>Cloud Vault Synced!</b>\n\nQR Code, UPI ID, Global System Prompt, Quota, Bans &amp; VIPs are pinned silently in msg <code>#${v.vaultMessageId || '?'}</code> and will auto-restore after every Render update/restart.`
          : `⚠️ <b>Cloud Sync issue:</b> ${escapeHtml(v.lastError || 'Check TELEGRAM_ADMIN_IDS & bot permissions.')}`,
        reply_markup: buildMainDashboard().reply_markup,
      });
      return;
    }
    default: {
      await sendAdminMessage(chatId, {
        text: 'Tap below to open the Telegram Admin Dashboard or view <code>/help</code>.',
        reply_markup: buildMainDashboard().reply_markup,
      });
    }
  }
}

async function handleCallbackQuery(query: TelegramCallbackQuery) {
  const msg = query.message;
  if (!isAuthorizedAdmin(query.from, msg?.chat)) {
    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: query.id,
      text: `Unauthorized (ID: ${query.from.id}).`,
      show_alert: true,
    }).catch(() => {});
    return;
  }

  const chatId = msg!.chat.id;
  const messageId = msg!.message_id;
  const data = query.data || '';
  let toast = '';

  try {
    if (data === 'adm:home') {
      clearPendingInput(chatId);
      await editAdminMessage(chatId, messageId, buildMainDashboard());
    } else if (data === 'adm:qr_menu') {
      clearPendingInput(chatId);
      await editAdminMessage(chatId, messageId, buildQrMenu());
    } else if (data === 'adm:wait_qr_photo') {
      setPendingInput(chatId, 'qr_photo');
      toast = 'Send QR photo now';
      await editAdminMessage(chatId, messageId, {
        text: [
          '<b>📷 Send Your UPI QR Code Photo Now</b>',
          '',
          'Simply send or forward the <b>QR Code image</b> in this chat (or paste an <code>https://</code> image link).',
          'It will go live on the Premium Checkout page automatically.',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]],
        },
      });
    } else if (data === 'adm:wait_upi') {
      setPendingInput(chatId, 'upi_id');
      toast = 'Send UPI ID now';
      await editAdminMessage(chatId, messageId, {
        text: [
          '<b>💳 Send Your UPI ID Now</b>',
          '',
          'Type and send your UPI ID in this chat (e.g., <code>yourname@okaxis</code> or <code>9876543210@paytm</code>).',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]],
        },
      });
    } else if (data === 'adm:wait_merchant') {
      setPendingInput(chatId, 'merchant_name');
      toast = 'Send Payee Name now';
      await editAdminMessage(chatId, messageId, {
        text: [
          '<b>🏷 Send Payee / Merchant Name</b>',
          '',
          'Type and send the Payee Name shown under the QR code.',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:qr_menu' }]],
        },
      });
    } else if (data === 'adm:toggle_pay') {
      const next = !getStoredPaymentSettings().paymentsEnabled;
      updateStoredPaymentSettings('telegram-admin', { paymentsEnabled: next });
      toast = next ? 'UPI Payments enabled' : 'UPI Payments paused';
      await editAdminMessage(chatId, messageId, buildQrMenu());
    } else if (data === 'adm:clear_qr') {
      updateStoredPaymentSettings('telegram-admin', { qrImageData: '' });
      toast = 'QR Code cleared';
      await editAdminMessage(chatId, messageId, buildQrMenu());
    } else if (data === 'adm:preview_qr') {
      const qr = getStoredPaymentSettings().qrImageData;
      if (!qr) {
        toast = 'No QR set yet';
      } else if (/^https?:\/\//i.test(qr)) {
        await callTelegramApi('sendPhoto', {
          chat_id: chatId,
          photo: qr,
          caption: 'Current Live UPI QR Code',
        });
        toast = 'QR preview sent';
      } else if (qr.startsWith('data:image/')) {
        const base64Part = qr.split(',')[1] || '';
        const mimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/.exec(qr);
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        const form = new FormData();
        form.append('chat_id', String(chatId));
        form.append('caption', 'Current Live UPI QR Code');
        form.append(
          'photo',
          new Blob([Buffer.from(base64Part, 'base64')], { type: mime }),
          `qr-code.${ext}`
        );
        await fetch(`https://api.telegram.org/bot${getBotToken()}/sendPhoto`, {
          method: 'POST',
          body: form,
        });
        toast = 'QR preview sent';
      }
    } else if (data === 'adm:prompt_menu') {
      clearPendingInput(chatId);
      await editAdminMessage(chatId, messageId, buildSystemPromptMenu());
    } else if (data === 'adm:wait_sys_prompt') {
      setPendingInput(chatId, 'system_prompt');
      toast = 'Send custom system prompt';
      await editAdminMessage(chatId, messageId, {
        text: [
          '<b>✏️ Send Your Global System Prompt Now</b>',
          '',
          'Write and send your custom System Prompt message (or upload a <code>.txt</code> / <code>.md</code> file up to <b>16,000</b> characters).',
          'All AI models on the website will strictly follow every rule in it.',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:prompt_menu' }]],
        },
      });
    } else if (data.startsWith('adm:preset_prompt:')) {
      const key = data.slice('adm:preset_prompt:'.length);
      const preset = TELEGRAM_PROMPT_PRESETS[key];
      if (preset) {
        updateAdminConfig({ globalSystemPrompt: preset.prompt });
        recordTelemetryEvent('ADMIN_SYS_PROMPT', `Applied preset: ${preset.label}`);
        toast = `Applied "${preset.label}" prompt`;
      }
      await editAdminMessage(chatId, messageId, buildSystemPromptMenu());
    } else if (data === 'adm:toggle_uncensored') {
      const next = !(getAdminConfig().uncensoredOnlyMode !== false);
      updateAdminConfig({ uncensoredOnlyMode: next });
      recordTelemetryEvent('ADMIN_UNCENSORED_MODE', next ? 'Uncensored Pool ON' : 'All Pool');
      toast = next ? 'Uncensored Pool ON' : 'All Pool enabled';
      await editAdminMessage(chatId, messageId, buildSystemPromptMenu());
    } else if (data === 'adm:clear_sys_prompt') {
      updateAdminConfig({ globalSystemPrompt: '' });
      recordTelemetryEvent('ADMIN_SYS_PROMPT', 'Cleared global system prompt');
      toast = 'Custom prompt cleared';
      await editAdminMessage(chatId, messageId, buildSystemPromptMenu());
    } else if (data === 'adm:wait_announce') {
      setPendingInput(chatId, 'announcement');
      toast = 'Send banner text';
      await editAdminMessage(chatId, messageId, {
        text: '<b>📢 Send Banner Text</b>\n\nSend the announcement message to display at the top of the website.',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:announce_menu' }]],
        },
      });
    } else if (data === 'adm:toggle_maint') {
      const next = !getAdminConfig().maintenanceMode;
      updateAdminConfig({ maintenanceMode: next });
      recordTelemetryEvent('ADMIN_MAINT', next ? 'Maintenance ON' : 'Maintenance OFF');
      toast = next ? 'Maintenance mode enabled' : 'Site is live';
      await editAdminMessage(chatId, messageId, buildMainDashboard());
    } else if (data === 'adm:toggle_boost') {
      const next = !getAdminConfig().codePowerBoost;
      updateAdminConfig({ codePowerBoost: next });
      recordTelemetryEvent('ADMIN_BOOST', next ? 'Code/Prompt Boost ON' : 'Boost OFF');
      toast = next ? 'Code & Prompt Boost enabled' : 'Code & Prompt Boost set to standard';
      await editAdminMessage(chatId, messageId, buildMainDashboard());
    } else if (data === 'adm:quota_menu') {
      await editAdminMessage(chatId, messageId, buildQuotaMenu());
    } else if (data.startsWith('adm:set_q:')) {
      const val = Number(data.slice('adm:set_q:'.length));
      if (Number.isInteger(val) && val >= 0 && val <= 500) {
        updateAdminConfig({ dailyQuotaLimit: val });
        recordTelemetryEvent('ADMIN_QUOTA', `Daily limit set to ${val}`);
        toast = `Daily quota set to ${val}/day`;
      }
      await editAdminMessage(chatId, messageId, buildQuotaMenu());
    } else if (data === 'adm:reset_q_confirm') {
      await editAdminMessage(chatId, messageId, {
        text: '⚠️ <b>Confirm Reset</b>\n\nReset all users’ daily Q&amp;A counts for today?',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Yes, Reset Now', callback_data: 'adm:reset_q_exec' },
              { text: '❌ Cancel', callback_data: 'adm:quota_menu' },
            ],
          ],
        },
      });
    } else if (data === 'adm:reset_q_exec') {
      const cleared = resetAllDailyQuotas();
      toast = `Reset ${cleared} daily counters`;
      await editAdminMessage(chatId, messageId, buildQuotaMenu());
    } else if (data === 'adm:route_menu') {
      await editAdminMessage(chatId, messageId, buildRouteMenu());
    } else if (data.startsWith('adm:set_route:')) {
      const routeId = data.slice('adm:set_route:'.length);
      const valid = new Set(['auto', ...getPublicModels().map((m) => m.id)]);
      if (valid.has(routeId)) {
        updateAdminConfig({ forcedModel: routeId });
        recordTelemetryEvent('ADMIN_ROUTE', `Pinned global route: ${routeId}`);
        toast = `Default route: ${routeId}`;
      }
      await editAdminMessage(chatId, messageId, buildRouteMenu());
    } else if (data === 'adm:pool') {
      await editAdminMessage(chatId, messageId, buildPoolView());
    } else if (data === 'adm:clear_cd') {
      const cleared = clearAllRouteCooldowns();
      toast = `Cleared ${cleared} cooldown(s)`;
      await editAdminMessage(chatId, messageId, buildPoolView());
    } else if (data === 'adm:announce_menu') {
      clearPendingInput(chatId);
      await editAdminMessage(chatId, messageId, buildAnnounceMenu());
    } else if (data === 'adm:clear_announce') {
      updateAdminConfig({ announcement: '' });
      recordTelemetryEvent('ADMIN_BANNER', 'Cleared site announcement');
      toast = 'Banner cleared';
      await editAdminMessage(chatId, messageId, buildAnnounceMenu());
    } else if (data === 'adm:bans') {
      await editAdminMessage(chatId, messageId, buildBansView());
    } else if (data === 'adm:clear_bans') {
      const cleared = clearAllBans();
      toast = `Cleared ${cleared} ban(s)`;
      await editAdminMessage(chatId, messageId, buildBansView());
    } else if (data === 'adm:logs') {
      await editAdminMessage(chatId, messageId, buildLogsView());
    } else if (data === 'adm:vault_sync') {
      const ok = await syncCloudVaultNow();
      const v = getCloudVaultStatus();
      toast = ok
        ? `☁️ Cloud Vault Synced (#${v.vaultMessageId || 'ok'})`
        : `Sync failed: ${(v.lastError || 'error').slice(0, 40)}`;
      await editAdminMessage(chatId, messageId, buildMainDashboard());
    } else if (data === 'adm:help') {
      await editAdminMessage(chatId, messageId, buildHelpView());
    } else if (data === 'adm:pay_menu') {
      clearPendingInput(chatId);
      pendingGrantTargetByChat.delete(chatId);
      await editAdminMessage(chatId, messageId, buildPaymentsMenu());
    } else if (data === 'adm:pay_pending') {
      await editAdminMessage(chatId, messageId, buildPendingPaymentsView());
    } else if (data === 'adm:pay_active') {
      await editAdminMessage(chatId, messageId, buildActivePremiumView());
    } else if (data === 'adm:pay_give_list') {
      clearPendingInput(chatId);
      pendingGrantTargetByChat.delete(chatId);
      await editAdminMessage(chatId, messageId, buildGivePremiumListView());
    } else if (data === 'adm:wait_grant_target') {
      setPendingInput(chatId, 'grant_premium_target');
      toast = 'Send User ID, email, or name';
      await editAdminMessage(chatId, messageId, {
        text: [
          '<b>🎁 Enter User to Grant Premium</b>',
          '',
          'Send the user’s <b>Email</b>, <b>Visitor Name</b>, <b>Firebase UID</b>, or <b>Auto-IP Code</b> (example: <code>27FD99AD</code>).',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'adm:pay_give_list' }]],
        },
      });
    } else if (data.startsWith('adm:grant_pick:')) {
      const idx = Number(data.slice('adm:grant_pick:'.length));
      const known = getKnownPaymentUsers().slice(0, 8);
      const picked = Number.isInteger(idx) ? known[idx] : undefined;
      if (!picked) {
        toast = 'User list updated — pick again';
        await editAdminMessage(chatId, messageId, buildGivePremiumListView());
      } else {
        pendingGrantTargetByChat.set(chatId, {
          userId: picked.userId,
          label: picked.label,
          expiresAtMs: Date.now() + 10 * 60_000,
        });
        await editAdminMessage(
          chatId,
          messageId,
          buildDurationPickerView({ userId: picked.userId, label: picked.label })
        );
      }
    } else if (data.startsWith('adm:grant_dur:')) {
      const mins = Number(data.slice('adm:grant_dur:'.length));
      const target = pendingGrantTargetByChat.get(chatId);
      pendingGrantTargetByChat.delete(chatId);
      if (!target || Date.now() > target.expiresAtMs || !Number.isFinite(mins) || mins < 1) {
        toast = 'Session expired — pick user again';
        await editAdminMessage(chatId, messageId, buildGivePremiumListView());
      } else {
        const res = grantManualSubscription(
          'telegram-admin',
          target.userId,
          mins,
          `VIP ${formatMins(mins)}`
        );
        if (!res.ok) {
          toast = res.error.slice(0, 60);
          await editAdminMessage(chatId, messageId, buildPaymentsMenu());
        } else {
          toast = `Activated ${formatMins(mins)} VIP!`;
          await editAdminMessage(chatId, messageId, {
            text: [
              '✅ <b>Premium Activated Successfully!</b>',
              '',
              `<b>User:</b> ${escapeHtml(res.label)}`,
              `<b>Plan:</b> ${escapeHtml(res.subscription.planName)}`,
              `<b>Key:</b> <code>${escapeHtml(res.subscription.userId)}</code>`,
              `<b>Expires:</b> <code>${new Date(res.subscription.expiresAtMs).toUTCString()}</code>`,
            ].join('\n'),
            reply_markup: buildActivePremiumView().reply_markup,
          });
        }
      }
    } else if (data.startsWith('adm:pay_rev:')) {
      const idx = Number(data.slice('adm:pay_rev:'.length));
      const active = getActiveSubscriptionsList().slice(0, 8);
      const sub = Number.isInteger(idx) ? active[idx] : undefined;
      if (!sub) {
        toast = 'Subscription list refreshed';
        await editAdminMessage(chatId, messageId, buildActivePremiumView());
      } else {
        const res = revokeUserSubscription('telegram-admin', sub.userId);
        toast = res.ok ? `Removed Premium from ${res.label.slice(0, 20)}` : 'Could not remove';
        await editAdminMessage(chatId, messageId, buildActivePremiumView());
      }
    } else if (data.startsWith('adm:pay_rev_id:')) {
      const targetUid = data.slice('adm:pay_rev_id:'.length);
      const res = revokeUserSubscription('telegram-admin', targetUid);
      toast = res.ok ? 'Premium removed!' : 'Could not remove';
      await editAdminMessage(chatId, messageId, {
        text: res.ok
          ? `🗑 <b>Premium Revoked</b>\n\n<b>User:</b> ${escapeHtml(res.label)}\n<b>Key:</b> <code>${escapeHtml(
              res.userId
            )}</code>`
          : `⚠️ ${escapeHtml(res.error)}`,
        reply_markup: buildPaymentsMenu().reply_markup,
      });
    } else if (data.startsWith('adm:pay_ok:')) {
      const reqId = data.slice('adm:pay_ok:'.length);
      const reqRecord = getPaymentRequestById(reqId);
      if (!reqRecord) {
        toast = 'Request not found';
        await editAdminMessage(chatId, messageId, buildPendingPaymentsView());
      } else {
        const res = issuePaymentApproval('telegram-admin', {
          requestId: reqRecord.id,
          userId: reqRecord.userId,
          userEmail: reqRecord.userEmail,
          planId: reqRecord.planId,
          planName: reqRecord.planName,
          amount: reqRecord.amount,
          durationMinutes: reqRecord.durationMinutes,
          utr: reqRecord.utr,
        });
        if (!res.ok) {
          toast = res.error.slice(0, 60);
          await editAdminMessage(chatId, messageId, {
            text: `⚠️ <b>${escapeHtml(res.error)}</b>\n\nRequest: <code>${escapeHtml(
              reqRecord.id
            )}</code>\nUTR: <code>${escapeHtml(reqRecord.utr)}</code>`,
            reply_markup: buildPendingPaymentsView().reply_markup,
          });
        } else {
          toast = 'Payment Approved & VIP Activated!';
          await editAdminMessage(chatId, messageId, {
            text: [
              '✅ <b>UPI PAYMENT APPROVED &amp; PREMIUM ACTIVE</b>',
              '',
              `<b>User:</b> ${escapeHtml(reqRecord.userName)} (<code>${escapeHtml(
                reqRecord.userEmail
              )}</code>)`,
              `<b>Plan:</b> ${escapeHtml(reqRecord.planName)} (₹${reqRecord.amount} · ${formatMins(
                reqRecord.durationMinutes
              )})`,
              `<b>UTR:</b> <code>${escapeHtml(reqRecord.utr)}</code>`,
              `<b>Expires:</b> <code>${new Date(res.expiresAtMs).toUTCString()}</code>`,
            ].join('\n'),
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: '🗑 Remove / Revoke Premium',
                    callback_data: `adm:pay_rev_id:${reqRecord.userId}`,
                  },
                ],
                [
                  { text: '⏳ Pending Queue', callback_data: 'adm:pay_pending' },
                  { text: '🏠 Panel', callback_data: 'adm:home' },
                ],
              ],
            },
          });
        }
      }
    } else if (data.startsWith('adm:pay_no:')) {
      const reqId = data.slice('adm:pay_no:'.length);
      const reqRecord = getPaymentRequestById(reqId);
      if (!reqRecord) {
        toast = 'Request not found';
        await editAdminMessage(chatId, messageId, buildPendingPaymentsView());
      } else {
        const res = recordPaymentRejection('telegram-admin', {
          requestId: reqRecord.id,
          userId: reqRecord.userId,
          utr: reqRecord.utr,
          amount: reqRecord.amount,
          reason: 'Rejected by Admin after UPI check',
        });
        if (!res.ok) {
          toast = res.error.slice(0, 60);
          await editAdminMessage(chatId, messageId, buildPendingPaymentsView());
        } else {
          toast = 'Payment Rejected';
          await editAdminMessage(chatId, messageId, {
            text: [
              '❌ <b>UPI PAYMENT REJECTED</b>',
              '',
              `<b>User:</b> ${escapeHtml(reqRecord.userName)} (<code>${escapeHtml(
                reqRecord.userEmail
              )}</code>)`,
              `<b>Plan:</b> ${escapeHtml(reqRecord.planName)} (₹${reqRecord.amount})`,
              `<b>UTR:</b> <code>${escapeHtml(reqRecord.utr)}</code>`,
              `<b>Request ID:</b> <code>${escapeHtml(reqRecord.id)}</code>`,
            ].join('\n'),
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '⏳ Pending Queue', callback_data: 'adm:pay_pending' },
                  { text: '🏠 Panel', callback_data: 'adm:home' },
                ],
              ],
            },
          });
        }
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Action failed';
    botState.lastError = errMsg;
    toast = 'Error updating panel';
    console.error('[telegramAdmin] Callback error:', errMsg);
  } finally {
    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: query.id,
      ...(toast ? { text: toast } : {}),
    }).catch(() => {});
  }
}

async function processTelegramUpdate(update: TelegramUpdate): Promise<void> {
  botState.lastUpdateAt = new Date().toISOString();

  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query);
    return;
  }

  const msg = update.message;
  if (!msg) return;

  if (!isAuthorizedAdmin(msg.from, msg.chat)) {
    if (msg.chat.type === 'private') {
      const admins = getAllowedAdminIds();
      recordTelemetryEvent(
        'TG_UNAUTHORIZED',
        `Rejected Telegram user id ${msg.from?.id ?? 'unknown'}`
      );
      await callTelegramApi('sendMessage', {
        chat_id: msg.chat.id,
        text:
          admins.size === 0
            ? `⚠️ Access denied: TELEGRAM_ADMIN_IDS is empty on the server.\n\nYour numeric Telegram User ID is: ${msg.from?.id ?? 'unknown'}\nAdd this ID to TELEGRAM_ADMIN_IDS in Render Environment and redeploy.`
            : `⛔ Access denied.\n\nYour Telegram User ID: ${msg.from?.id ?? 'unknown'}\nThis ID is not listed in TELEGRAM_ADMIN_IDS.`,
      }).catch(() => {});
    }
    return;
  }

  if (await handleIncomingPhotoOrImageDoc(msg.chat.id, msg)) {
    return;
  }

  // Allow uploading a .txt / .md document when waiting for a long Global System Prompt
  const pendingState = pendingInputByChat.get(msg.chat.id);
  if (
    pendingState &&
    pendingState.kind === 'system_prompt' &&
    Date.now() <= pendingState.expiresAtMs &&
    msg.document?.file_id &&
    ((msg.document.mime_type && msg.document.mime_type.startsWith('text/')) ||
      /\.(txt|md|prompt)$/i.test(msg.document.file_name || ''))
  ) {
    clearPendingInput(msg.chat.id);
    const token = getBotToken();
    const infoRes = await callTelegramApi('getFile', { file_id: msg.document.file_id });
    const filePath =
      infoRes.ok && infoRes.result && typeof infoRes.result === 'object'
        ? String((infoRes.result as { file_path?: string }).file_path || '')
        : '';
    if (token && filePath) {
      try {
        const docRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
          signal: AbortSignal.timeout(15_000),
        });
        if (docRes.ok) {
          const textBody = (await docRes.text()).trim().slice(0, 16000);
          if (textBody) {
            updateAdminConfig({ globalSystemPrompt: textBody });
            recordTelemetryEvent('ADMIN_SYS_PROMPT', `Updated via .txt file (${textBody.length} chars)`);
            void syncCloudVaultNow();
            await sendAdminMessage(msg.chat.id, {
              text: `✅ <b>Global System Prompt Loaded from File &amp; Cloud Backed Up (${textBody.length} chars)!</b>`,
              reply_markup: buildSystemPromptMenu().reply_markup,
            });
            return;
          }
        }
      } catch {
        // Fallback to error below
      }
    }
    await sendAdminMessage(msg.chat.id, {
      text: '❌ Could not read that text file. Paste the prompt text directly or send a smaller UTF-8 .txt file.',
      reply_markup: buildSystemPromptMenu().reply_markup,
    });
    return;
  }

  if (typeof msg.text !== 'string') return;

  if (await handlePendingTextInput(msg.chat.id, msg.text)) {
    return;
  }

  await handleAdminCommand(msg.chat.id, msg.text);
}

export async function handleTelegramWebhookRequest(req: Request, res: Response): Promise<void> {
  if (!isTelegramConfigured()) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }

  const expectedSecret = getTelegramWebhookSecret();
  const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  const expectedBuf = Buffer.from(expectedSecret);
  const providedBuf = Buffer.from(providedSecret);

  if (
    !expectedSecret ||
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    botState.lastError = 'Webhook secret mismatch (403). Click Reconnect Telegram Bot in Admin Panel.';
    recordTelemetryEvent('TG_WEBHOOK_FORBIDDEN', 'Invalid webhook secret token');
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }

  const update = req.body as TelegramUpdate | undefined;
  if (!update || typeof update !== 'object' || typeof update.update_id !== 'number') {
    res.status(400).json({ error: 'Invalid Telegram update payload.' });
    return;
  }

  res.status(200).json({ ok: true });
  void processTelegramUpdate(update).catch((err) => {
    botState.lastError = err instanceof Error ? err.message : String(err);
    console.error('Telegram webhook processing error:', err);
  });
}

let pollingController: AbortController | null = null;

function resolveWebhookBaseUrl(): string {
  const raw =
    stripQuotes(process.env.TELEGRAM_WEBHOOK_URL) ||
    stripQuotes(process.env.RENDER_EXTERNAL_URL) ||
    '';
  if (!raw) return '';
  return raw
    .replace(/\/+$/, '')
    .replace(/\/api\/telegram\/webhook$/i, '');
}

export async function startTelegramAdminBot(): Promise<TelegramBotRuntimeStatus> {
  stopTelegramAdminBot();

  const token = getBotToken();
  const admins = getAllowedAdminIds();
  botState.configured = Boolean(token);
  botState.adminIdsCount = admins.size;
  botState.lastError = '';
  botState.webhookUrl = '';

  if (!token) {
    botState.mode = 'disabled';
    botState.botUsername = '';
    return getTelegramStatusSnapshot();
  }

  // Verify bot token via getMe first so invalid tokens surface immediately
  const me = await callTelegramApi('getMe', {});
  if (!me.ok || !me.result || typeof me.result !== 'object') {
    botState.mode = 'error';
    botState.botUsername = '';
    botState.lastError = me.description || 'Invalid TELEGRAM_BOT_TOKEN (getMe failed)';
    console.warn('Telegram Admin Bot failed getMe:', botState.lastError);
    return getTelegramStatusSnapshot();
  }
  botState.botUsername = String((me.result as { username?: string }).username || '');

  if (admins.size === 0) {
    botState.lastError = 'TELEGRAM_ADMIN_IDS is empty — add your numeric Telegram ID.';
    console.warn(
      'Telegram Admin Bot: TELEGRAM_BOT_TOKEN is set but TELEGRAM_ADMIN_IDS is empty; all bot commands will be denied.'
    );
  }

  // Register clean slash command menu in Telegram client
  void callTelegramApi('setMyCommands', {
    commands: [
      { command: 'admin', description: 'Open live admin control panel' },
      { command: 'payments', description: 'Approve/reject UPI & manage VIP users' },
      { command: 'givepremium', description: 'Grant Premium to any user manually' },
      { command: 'removepremium', description: 'Remove Premium from any user' },
      { command: 'qr', description: 'Upload QR code & manage UPI settings' },
      { command: 'setupi', description: 'Set live UPI ID' },
      { command: 'setprompt', description: 'Add or edit global AI System Prompt' },
      { command: 'stats', description: 'View live traffic and security stats' },
      { command: 'maintenance', description: 'Toggle maintenance mode (on/off)' },
      { command: 'setquota', description: 'Set daily Q&A limit per user' },
      { command: 'resetquota', description: 'Reset all daily user quotas' },
      { command: 'announce', description: 'Set or clear site banner' },
      { command: 'route', description: 'Pin default model or auto router' },
      { command: 'cooldowns', description: 'View route health & cooldowns' },
      { command: 'bans', description: 'Manage user/IP bans' },
      { command: 'logs', description: 'View recent security & admin events' },
    ],
  }).catch(() => {});

  const forcedMode = stripQuotes(process.env.TELEGRAM_MODE).toLowerCase();
  const externalBase = resolveWebhookBaseUrl();

  if (externalBase && forcedMode !== 'polling') {
    const webhookUrl = `${externalBase}/api/telegram/webhook`;
    const res = await callTelegramApi('setWebhook', {
      url: webhookUrl,
      secret_token: getTelegramWebhookSecret(),
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: false,
    });
    if (res.ok) {
      botState.mode = 'webhook';
      botState.webhookUrl = webhookUrl;
      console.log(`Telegram Admin Bot (@${botState.botUsername || 'bot'}) active in Webhook mode: ${webhookUrl}`);
      return getTelegramStatusSnapshot();
    }
    botState.lastError = res.description || 'setWebhook failed';
    console.warn('Telegram setWebhook failed, falling back to polling:', botState.lastError);
  }

  // Long-polling mode (local dev or fallback when no external HTTPS webhook URL is configured)
  await callTelegramApi('deleteWebhook', { drop_pending_updates: false }).catch(() => {});

  pollingController = new AbortController();
  const signal = pollingController.signal;
  botState.mode = 'polling';
  console.log(`Telegram Admin Bot (@${botState.botUsername || 'bot'}) active in Long-Polling mode.`);

  let offset = 0;
  let backoffMs = 2000;

  void (async () => {
    while (!signal.aborted) {
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=25&allowed_updates=${encodeURIComponent(
            JSON.stringify(['message', 'callback_query'])
          )}`,
          { signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]) }
        );
        const data = (await res.json()) as {
          ok: boolean;
          result?: TelegramUpdate[];
          description?: string;
          error_code?: number;
        };

        if (!data.ok) {
          throw new Error(data.description || `HTTP ${res.status}`);
        }

        if (botState.lastError && botState.lastError.includes('409')) {
          botState.lastError = '';
        }
        backoffMs = 2000;
        const updates = Array.isArray(data.result) ? data.result : [];
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          await processTelegramUpdate(u).catch((err) => {
            botState.lastError = err instanceof Error ? err.message : String(err);
            console.error('Telegram update error:', err);
          });
        }
      } catch (err) {
        if (signal.aborted) break;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('AbortError')) {
          botState.lastError = msg;
          console.warn(`Telegram polling retry in ${backoffMs}ms:`, msg);
        }
        await new Promise((r) => setTimeout(r, msg.includes('409') ? 5000 : backoffMs));
        backoffMs = Math.min(30_000, backoffMs * 2);
      }
    }
  })();

  return getTelegramStatusSnapshot();
}

export async function reconnectTelegramAdminBot(): Promise<TelegramBotRuntimeStatus> {
  recordTelemetryEvent('TG_RECONNECT', 'Admin requested Telegram bot reconnect');
  return startTelegramAdminBot();
}

export function stopTelegramAdminBot(): void {
  if (pollingController) {
    pollingController.abort();
    pollingController = null;
  }
}
