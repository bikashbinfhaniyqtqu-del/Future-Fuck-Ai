import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import {
  acquireStreamSlot,
  autoBanCallerForZeroTolerance,
  corsMiddleware,
  createRateLimiter,
  detectZeroToleranceCsam,
  getQuotaStatus,
  isAuthorizedAdminEmail,
  isCallerBanned,
  refundDailyQuota,
  reserveDailyQuota,
  resolveAutoIpUserId,
  securityHeadersMiddleware,
  validateChatPayload,
  verifyFirebaseUser,
} from './server/security.ts';
import {
  getAdminConfig,
  getTelemetrySnapshot,
  incrementTelemetry,
  unbanTarget,
  updateAdminConfig,
} from './server/adminStore.ts';
import {
  checkActiveSubscription,
  getAdminPaymentsSnapshot,
  getStoredPaymentSettings,
  getVisitorPaymentSnapshot,
  issuePaymentApproval,
  recordPaymentRejection,
  submitAutoIpPaymentRequest,
  trackKnownVisitor,
  updateStoredPaymentSettings,
} from './server/paymentStore.ts';
import {
  getTelegramStatusSnapshot,
  handleTelegramWebhookRequest,
  notifyAdminsPaymentRequest,
  notifyAdminsSecurityAlert,
  reconnectTelegramAdminBot,
  startTelegramAdminBot,
  stopTelegramAdminBot,
} from './server/telegramAdmin.ts';
import {
  clearAllRouteCooldowns,
  getActiveRoutesCount,
  getProviderConfigSummary,
  getPublicModels,
  getRouteHealthSnapshot,
  streamWithAutoRouting,
} from './server/aiRouter.ts';
import { restoreFromCloudVault } from './server/cloudVault.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(securityHeadersMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '12mb' }));

  // Prevent malformed JSON bodies from exposing internal parser stack traces
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON payload.' });
      return;
    }
    next(err);
  });

  const generalApiLimiter = createRateLimiter(60, 60_000, 'api-general');
  const chatStreamLimiter = createRateLimiter(12, 60_000, 'api-chat');
  const telegramWebhookLimiter = createRateLimiter(120, 60_000, 'tg-webhook');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      uptimeSec: Math.floor(process.uptime()),
      providers: getProviderConfigSummary(),
    });
  });

  app.post('/api/telegram/webhook', telegramWebhookLimiter, (req: Request, res: Response) => {
    void handleTelegramWebhookRequest(req, res);
  });

  app.get('/api/server-time', generalApiLimiter, (_req: Request, res: Response) => {
    res.json({ serverNowMs: Date.now() });
  });

  app.get('/api/subscription/status', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    const callerKey = authUser?.uid || resolveAutoIpUserId(req);
    trackKnownVisitor(callerKey, authUser?.email);
    const tokenHeader = req.headers['x-subscription-token'];
    const subToken = typeof tokenHeader === 'string' ? tokenHeader : null;
    const verification = checkActiveSubscription(callerKey, subToken);
    res.json({
      ...verification,
      visitorId: callerKey,
      isAdmin: authUser ? isAuthorizedAdminEmail(authUser.email) : false,
    });
  });

  app.get('/api/payment-settings', generalApiLimiter, (_req: Request, res: Response) => {
    res.json({ settings: getStoredPaymentSettings(), serverNowMs: Date.now() });
  });

  app.post('/api/admin/payment-settings', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = updateStoredPaymentSettings(authUser.email || 'admin', {
      upiId: typeof b.upiId === 'string' ? b.upiId : undefined,
      merchantName: typeof b.merchantName === 'string' ? b.merchantName : undefined,
      qrImageData: typeof b.qrImageData === 'string' ? b.qrImageData : undefined,
      instructions: typeof b.instructions === 'string' ? b.instructions : undefined,
      paymentsEnabled: typeof b.paymentsEnabled === 'boolean' ? b.paymentsEnabled : undefined,
    });
    res.json({ ok: true, settings: updated });
  });

  app.get('/api/payments/my-status', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    const callerKey = authUser?.uid || resolveAutoIpUserId(req);
    trackKnownVisitor(callerKey, authUser?.email);
    const tokenHeader = req.headers['x-subscription-token'];
    const subToken = typeof tokenHeader === 'string' ? tokenHeader : null;
    res.json(getVisitorPaymentSnapshot(callerKey, subToken));
  });

  app.post('/api/payments/submit', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    const callerKey = authUser?.uid || resolveAutoIpUserId(req);
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const payerLabel = typeof b.payerLabel === 'string' ? b.payerLabel : '';
    trackKnownVisitor(callerKey, authUser?.email, payerLabel);
    const result = submitAutoIpPaymentRequest(callerKey, {
      planId: String(b.planId || ''),
      planName: String(b.planName || ''),
      amount: Number(b.amount),
      durationMinutes: Number(b.durationMinutes),
      utr: String(b.utr || ''),
      screenshotData: typeof b.screenshotData === 'string' ? b.screenshotData : '',
      payerLabel,
      userEmail: authUser?.email,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    void notifyAdminsPaymentRequest(result.request);
    res.json({ ok: true, request: result.request, serverNowMs: Date.now() });
  });

  app.get('/api/admin/payments', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json(getAdminPaymentsSnapshot());
  });

  app.post('/api/payments/notify-submission', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const planName = typeof b.planName === 'string' ? b.planName.trim().slice(0, 60) : 'Premium';
    const amount = Number(b.amount) || 0;
    const utr = typeof b.utr === 'string' ? b.utr.trim().slice(0, 40) : '';
    const requestId = typeof b.requestId === 'string' ? b.requestId.trim().slice(0, 64) : '';
    if (!utr || !requestId || amount < 1) {
      res.status(400).json({ error: 'Invalid payment notification payload.' });
      return;
    }
    void notifyAdminsSecurityAlert(
      'NEW UPI PAYMENT PENDING APPROVAL',
      `User: ${authUser.email}\nPlan: ${planName} (₹${amount})\nUTR: ${utr}\nRequest ID: ${requestId}\nUse Telegram Bot /payments to Approve or Reject.`
    );
    res.json({ ok: true, serverNowMs: Date.now() });
  });

  app.post('/api/payments/approve', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Only authorized administrators can approve payments.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = issuePaymentApproval(authUser.email, {
      requestId: String(b.requestId || ''),
      userId: String(b.userId || ''),
      userEmail: String(b.userEmail || ''),
      planId: String(b.planId || ''),
      planName: String(b.planName || ''),
      amount: Number(b.amount),
      durationMinutes: Number(b.durationMinutes),
      utr: String(b.utr || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    void notifyAdminsSecurityAlert(
      'UPI PAYMENT APPROVED',
      `Admin: ${authUser.email}\nPlan: ${String(b.planName || '')} (₹${Number(b.amount)})\nUTR: ${String(b.utr || '')}\nExpires: ${new Date(result.expiresAtMs).toUTCString()}`
    );
    res.json(result);
  });

  app.post('/api/payments/reject', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Only authorized administrators can reject payments.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = recordPaymentRejection(authUser.email, {
      requestId: String(b.requestId || ''),
      userId: String(b.userId || ''),
      utr: String(b.utr || ''),
      amount: Number(b.amount),
      reason: String(b.reason || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    void notifyAdminsSecurityAlert(
      'UPI PAYMENT REJECTED',
      `Admin: ${authUser.email}\nUTR: ${String(b.utr || '')}\nRemarks: ${String(b.reason || '')}`
    );
    res.json(result);
  });

  app.get('/api/admin/state', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({
      config: getAdminConfig(),
      telemetry: getTelemetrySnapshot(),
      routes: getRouteHealthSnapshot(),
      providers: getProviderConfigSummary(),
      telegram: getTelegramStatusSnapshot(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/admin/telegram/reconnect', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const telegram = await reconnectTelegramAdminBot();
    res.json({ ok: telegram.mode === 'webhook' || telegram.mode === 'polling', telegram });
  });

  app.post('/api/admin/config', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = updateAdminConfig({
      maintenanceMode: typeof b.maintenanceMode === 'boolean' ? b.maintenanceMode : undefined,
      maintenanceMessage:
        typeof b.maintenanceMessage === 'string' ? b.maintenanceMessage : undefined,
      dailyQuotaLimit:
        typeof b.dailyQuotaLimit === 'number' ? b.dailyQuotaLimit : undefined,
      announcement: typeof b.announcement === 'string' ? b.announcement : undefined,
      forcedModel: typeof b.forcedModel === 'string' ? b.forcedModel : undefined,
      codePowerBoost: typeof b.codePowerBoost === 'boolean' ? b.codePowerBoost : undefined,
      uncensoredOnlyMode:
        typeof b.uncensoredOnlyMode === 'boolean' ? b.uncensoredOnlyMode : undefined,
      globalSystemPrompt:
        typeof b.globalSystemPrompt === 'string' ? b.globalSystemPrompt : undefined,
    });
    res.json({ ok: true, config: updated });
  });

  app.post('/api/admin/clear-cooldowns', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const cleared = clearAllRouteCooldowns();
    res.json({ ok: true, cleared, routes: getRouteHealthSnapshot() });
  });

  app.post('/api/admin/unban', generalApiLimiter, async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!isAuthorizedAdminEmail(authUser.email)) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const key = typeof b.key === 'string' ? b.key : '';
    const removed = unbanTarget(key);
    res.json({ ok: removed, config: getAdminConfig() });
  });

  app.get('/api/quota', generalApiLimiter, async (req: Request, res: Response) => {
    incrementTelemetry('api');
    const authUser = await verifyFirebaseUser(req);
    const verifiedUid = authUser?.uid ?? null;
    const status = getQuotaStatus(req, res, verifiedUid);
    const banStatus = isCallerBanned(req, verifiedUid);
    const adminCfg = getAdminConfig();
    const tokenHeader = req.headers['x-subscription-token'];
    const subToken = typeof tokenHeader === 'string' ? tokenHeader : null;
    const effectiveSubUid = verifiedUid || resolveAutoIpUserId(req);
    trackKnownVisitor(effectiveSubUid, authUser?.email);
    const premium = checkActiveSubscription(effectiveSubUid, subToken);
    res.json({
      ...status,
      authenticated: Boolean(verifiedUid),
      isAdmin: authUser ? isAuthorizedAdminEmail(authUser.email) : false,
      premium,
      serverNowMs: premium.serverNowMs,
      activeRoutesCount: getActiveRoutesCount(),
      maintenance: adminCfg.maintenanceMode,
      maintenanceMessage: adminCfg.maintenanceMode ? adminCfg.maintenanceMessage : '',
      announcement: adminCfg.announcement,
      banned: banStatus.banned,
      banReason: banStatus.banned ? banStatus.reason : undefined,
    });
  });

  app.get('/api/models', generalApiLimiter, (_req: Request, res: Response) => {
    incrementTelemetry('api');
    res.json({
      models: getPublicModels(),
      activeRoutesCount: getActiveRoutesCount(),
    });
  });

  app.post('/api/chat/stream', chatStreamLimiter, async (req: Request, res: Response) => {
    incrementTelemetry('api');

    if (!req.is('application/json')) {
      res.status(415).json({ error: 'Content-Type must be application/json.' });
      return;
    }

    const adminCfg = getAdminConfig();
    if (adminCfg.maintenanceMode) {
      res.status(503).json({
        error: adminCfg.maintenanceMessage,
        code: 'MAINTENANCE_MODE',
      });
      return;
    }

    const validated = validateChatPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const authChatUser = await verifyFirebaseUser(req);
    const verifiedUid = authChatUser?.uid ?? null;
    const banStatus = isCallerBanned(req, verifiedUid);
    if (banStatus.banned) {
      res.status(403).json({
        error: banStatus.reason || 'Access permanently suspended by site administrator.',
        code: 'ACCESS_SUSPENDED',
      });
      return;
    }

    const scanTargets: string[] = [
      validated.data.systemPrompt,
      ...validated.data.messages.filter((m) => m.role === 'user').map((m) => m.content),
    ];
    if (
      validated.data.attachment &&
      (validated.data.attachment.mimeType === 'text/plain' ||
        validated.data.attachment.mimeType === 'application/json')
    ) {
      try {
        scanTargets.push(
          Buffer.from(validated.data.attachment.data, 'base64').toString('utf8').slice(0, 16_000)
        );
      } catch {
        // Ignore invalid text attachment
      }
    }

    const safetyCheck = detectZeroToleranceCsam(scanTargets);
    if (safetyCheck.violated) {
      const reason = 'Zero-Tolerance Violation: CSAM / Child Abuse / Child Exploitation';
      const bannedLabels = autoBanCallerForZeroTolerance(req, verifiedUid, reason);
      void notifyAdminsSecurityAlert(
        'ZERO-TOLERANCE AUTO-BAN TRIGGERED',
        `Caller automatically blocked for ${safetyCheck.category || 'Child Safety Violation'}.\nTargets: ${bannedLabels.join(', ') || 'IP/Session'}`
      );
      res.status(403).json({
        error:
          'Your access has been permanently blocked for violating our zero-tolerance child safety policy.',
        code: 'CSAM_ZERO_TOLERANCE_BAN',
      });
      return;
    }

    const tokenHeader = req.headers['x-subscription-token'];
    const subToken = typeof tokenHeader === 'string' ? tokenHeader : null;
    const effectiveSubUid = verifiedUid || resolveAutoIpUserId(req);
    trackKnownVisitor(effectiveSubUid, authChatUser?.email);
    const premiumCheck = checkActiveSubscription(effectiveSubUid, subToken);
    const hasActivePremium = premiumCheck.active;

    let quotaKeys: string[] = [];
    let quotaRemaining = 999999;

    if (!hasActivePremium) {
      const quota = reserveDailyQuota(req, res, verifiedUid);
      if (!quota.allowed) {
        res.status(429).json({
          error:
            quota.limit <= 0
              ? 'Daily generation is temporarily paused by administrator.'
              : `Daily limit of ${quota.limit} Q&A reached. Your quota resets at ${new Date(
                  quota.resetsAtUtc
                ).toUTCString()}.`,
          code: 'DAILY_QUOTA_EXCEEDED',
          resetsAtUtc: quota.resetsAtUtc,
        });
        return;
      }
      quotaKeys = quota.keys;
      quotaRemaining = quota.remaining;
    }

    const slot = acquireStreamSlot(req);
    if (!slot.ok) {
      if (quotaKeys.length > 0) refundDailyQuota(quotaKeys);
      res.status(503).json({ error: slot.reason });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    // Keep SSE connection alive across reverse proxies during deep reasoning
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);
    heartbeat.unref();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const result = await streamWithAutoRouting(validated.data, {
        signal: abortController.signal,
        onMeta: (meta) => {
          sendEvent({
            type: 'meta',
            model: meta.model,
            thinkingLevel: meta.thinkingLevel,
            remainingQuota: quotaRemaining,
            premiumActive: hasActivePremium,
          });
        },
        onThought: (text) => {
          sendEvent({ type: 'thought', text });
        },
        onText: (text) => {
          sendEvent({ type: 'text', text });
        },
      });

      if (!result.ok) {
        if (quotaKeys.length > 0) refundDailyQuota(quotaKeys);
        sendEvent({
          type: 'error',
          status: result.status,
          message: result.message,
        });
      } else {
        sendEvent({
          type: 'done',
          model: result.model,
          remainingQuota: quotaRemaining,
          premiumActive: hasActivePremium,
        });
      }
    } catch {
      if (quotaKeys.length > 0) refundDailyQuota(quotaKeys);
      sendEvent({
        type: 'error',
        status: 500,
        message: 'Unexpected error while routing your request. Please retry.',
      });
    } finally {
      clearInterval(heartbeat);
      slot.release();
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distPath, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distPath, { maxAge: '7d', dotfiles: 'ignore' }));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(indexHtml);
      });
    } else {
      app.get('/', (_req: Request, res: Response) => {
        res.json({ service: 'future-fuck-ai-api', status: 'running' });
      });
    }
  }

  // Final catch-all error handler (never expose internal stack traces)
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  await Promise.race([
    restoreFromCloudVault(),
    new Promise<void>((resolve) => setTimeout(resolve, 5000)),
  ]);

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Future Fuck AI server listening on http://0.0.0.0:${PORT}`);
    void startTelegramAdminBot();
  });

  // Reverse proxy keep-alive alignment for Render / Cloud Run
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, draining connections...`);
    stopTelegramAdminBot();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
