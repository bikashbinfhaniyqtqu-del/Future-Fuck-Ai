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

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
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

function getBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getAllowedAdminIds(): Set<string> {
  const raw = (process.env.TELEGRAM_ADMIN_IDS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d{4,20}$/.test(s))
  );
}

export function getTelegramWebhookSecret(): string {
  const explicit = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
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
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, description: 'Bot token missing' };

  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  return (await res.json()) as { ok: boolean; result?: unknown; description?: string };
}

function buildMainDashboard() {
  const cfg = getAdminConfig();
  const stats = getTelemetrySnapshot();
  const sec = getLiveSecuritySnapshot();
  const routesCount = getActiveRoutesCount();

  const text = [
    '<b>Future Fuck AI · Admin Panel</b>',
    '',
    `<b>Status:</b> ${cfg.maintenanceMode ? '🛠 Maintenance ON' : '🟢 Live &amp; Healthy'}`,
    `<b>Uptime:</b> <code>${formatDuration(stats.uptimeSec)}</code>`,
    `<b>Active Streams:</b> <code>${sec.globalActiveStreams}/${sec.maxGlobalStreams}</code>`,
    `<b>Active Routes:</b> <code>${routesCount}</code>`,
    `<b>Daily Quota:</b> <code>${cfg.dailyQuotaLimit} Q&amp;A / day</code>`,
    `<b>Default Route:</b> <code>${escapeHtml(cfg.forcedModel)}</code>`,
    `<b>Code/Prompt Boost:</b> ${cfg.codePowerBoost ? '⚡ Enabled' : 'Standard'}`,
    `<b>Active Bans:</b> <code>${stats.banCount}</code>`,
    `<b>Banner:</b> ${cfg.announcement ? escapeHtml(cfg.announcement) : '<i>None</i>'}`,
    '',
    `<b>Today Traffic:</b> Chat <code>${stats.totalChatRequests}</code> · Code <code>${stats.totalCodeRequests}</code> · Prompt <code>${stats.totalPromptRequests}</code>`,
    `<b>Shields:</b> Blocked <code>${stats.totalBlockedRequests}</code> · Rate-Limited <code>${stats.totalRateLimited}</code> · Refusal Failovers <code>${stats.totalRefusalFailovers}</code>`,
  ].join('\n');

  const keyboard = [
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
      { text: '🧾 Audit Logs', callback_data: 'adm:logs' },
      { text: '❓ Commands', callback_data: 'adm:help' },
    ],
  ];

  return { text, reply_markup: { inline_keyboard: keyboard } };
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
        text: `${cfg.forcedModel === 'auto' ? '✅ ' : ''}Auto Uncensored Router`,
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
      'Choose a model to prioritize globally or keep Auto Uncensored routing active.',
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
      'To set a live banner on the site, send:',
      '<code>/announce New Code Architect v2 live!</code>',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '🗑 Clear Banner', callback_data: 'adm:clear_announce' }],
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
  await callTelegramApi('sendMessage', {
    chat_id: chatId,
    text: view.text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(view.reply_markup ? { reply_markup: view.reply_markup } : {}),
  });
}

async function editAdminMessage(
  chatId: number,
  messageId: number,
  view: { text: string; reply_markup?: unknown }
) {
  const res = await callTelegramApi('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: view.text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(view.reply_markup ? { reply_markup: view.reply_markup } : {}),
  });
  if (!res.ok && !String(res.description || '').includes('message is not modified')) {
    await sendAdminMessage(chatId, view);
  }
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
      await sendAdminMessage(chatId, buildMainDashboard());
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
    default: {
      await sendAdminMessage(chatId, {
        text: 'Unknown command. Tap below or send <code>/help</code>.',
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
      text: 'Unauthorized.',
      show_alert: true,
    }).catch(() => {});
    return;
  }

  const chatId = msg!.chat.id;
  const messageId = msg!.message_id;
  const data = query.data || '';
  let toast = '';

  if (data === 'adm:home') {
    await editAdminMessage(chatId, messageId, buildMainDashboard());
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
  } else if (data === 'adm:help') {
    await editAdminMessage(chatId, messageId, buildHelpView());
  }

  await callTelegramApi('answerCallbackQuery', {
    callback_query_id: query.id,
    ...(toast ? { text: toast } : {}),
  }).catch(() => {});
}

async function processTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query);
    return;
  }

  const msg = update.message;
  if (!msg || typeof msg.text !== 'string') return;

  if (!isAuthorizedAdmin(msg.from, msg.chat)) {
    if (msg.chat.type === 'private') {
      recordTelemetryEvent(
        'TG_UNAUTHORIZED',
        `Rejected Telegram user id ${msg.from?.id ?? 'unknown'}`
      );
      await callTelegramApi('sendMessage', {
        chat_id: msg.chat.id,
        text: 'Access denied. Your Telegram user ID is not listed in TELEGRAM_ADMIN_IDS.',
      }).catch(() => {});
    }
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
    console.error('Telegram webhook processing error:', err);
  });
}

let pollingController: AbortController | null = null;

export async function startTelegramAdminBot(): Promise<void> {
  const token = getBotToken();
  if (!token) {
    return;
  }

  const admins = getAllowedAdminIds();
  if (admins.size === 0) {
    console.warn(
      'Telegram Admin Bot: TELEGRAM_BOT_TOKEN is set but TELEGRAM_ADMIN_IDS is empty; all bot commands will be denied.'
    );
  }

  // Register clean slash command menu in Telegram client
  void callTelegramApi('setMyCommands', {
    commands: [
      { command: 'admin', description: 'Open live admin control panel' },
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

  const forcedMode = (process.env.TELEGRAM_MODE || '').trim().toLowerCase();
  const externalBase = (
    process.env.TELEGRAM_WEBHOOK_URL ||
    (process.env.NODE_ENV === 'production' ? process.env.RENDER_EXTERNAL_URL || '' : '')
  )
    .trim()
    .replace(/\/$/, '');

  if (externalBase && forcedMode !== 'polling') {
    const webhookUrl = `${externalBase}/api/telegram/webhook`;
    try {
      const res = await callTelegramApi('setWebhook', {
        url: webhookUrl,
        secret_token: getTelegramWebhookSecret(),
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: false,
      });
      if (res.ok) {
        console.log('Telegram Admin Bot active in Webhook mode.');
        return;
      }
      console.warn('Telegram setWebhook failed, falling back to polling:', res.description);
    } catch (err) {
      console.warn('Telegram setWebhook error, falling back to polling:', err);
    }
  }

  // Long-polling mode (development or single-instance Render without external webhook URL)
  try {
    await callTelegramApi('deleteWebhook', { drop_pending_updates: false });
  } catch {
    // Non-fatal
  }

  pollingController = new AbortController();
  const signal = pollingController.signal;
  console.log('Telegram Admin Bot active in Long-Polling mode.');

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
        };

        if (!data.ok) {
          throw new Error(data.description || `HTTP ${res.status}`);
        }

        backoffMs = 2000;
        const updates = Array.isArray(data.result) ? data.result : [];
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          await processTelegramUpdate(u).catch((err) => {
            console.error('Telegram update error:', err);
          });
        }
      } catch (err) {
        if (signal.aborted) break;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('AbortError')) {
          console.warn(`Telegram polling retry in ${backoffMs}ms:`, msg);
        }
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(30_000, backoffMs * 2);
      }
    }
  })();
}

export function stopTelegramAdminBot(): void {
  if (pollingController) {
    pollingController.abort();
    pollingController = null;
  }
}
