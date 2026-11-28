import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import {
  acquireStreamSlot,
  corsMiddleware,
  createRateLimiter,
  getQuotaStatus,
  isCallerBanned,
  refundDailyQuota,
  reserveDailyQuota,
  securityHeadersMiddleware,
  validateChatPayload,
  verifyFirebaseBearerToken,
} from './server/security.ts';
import { getAdminConfig, incrementTelemetry } from './server/adminStore.ts';
import {
  handleTelegramWebhookRequest,
  startTelegramAdminBot,
  stopTelegramAdminBot,
} from './server/telegramAdmin.ts';
import {
  getActiveRoutesCount,
  getPublicModels,
  streamWithAutoRouting,
} from './server/aiRouter.ts';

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
    res.json({ ok: true, uptimeSec: Math.floor(process.uptime()) });
  });

  app.post('/api/telegram/webhook', telegramWebhookLimiter, (req: Request, res: Response) => {
    void handleTelegramWebhookRequest(req, res);
  });

  app.get('/api/quota', generalApiLimiter, async (req: Request, res: Response) => {
    incrementTelemetry('api');
    const verifiedUid = await verifyFirebaseBearerToken(req);
    const status = getQuotaStatus(req, res, verifiedUid);
    const adminCfg = getAdminConfig();
    res.json({
      ...status,
      authenticated: Boolean(verifiedUid),
      activeRoutesCount: getActiveRoutesCount(),
      maintenance: adminCfg.maintenanceMode,
      maintenanceMessage: adminCfg.maintenanceMode ? adminCfg.maintenanceMessage : '',
      announcement: adminCfg.announcement,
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

    const verifiedUid = await verifyFirebaseBearerToken(req);
    const banStatus = isCallerBanned(req, verifiedUid);
    if (banStatus.banned) {
      res.status(403).json({
        error: 'Access suspended by site administrator.',
        code: 'ACCESS_SUSPENDED',
      });
      return;
    }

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

    const slot = acquireStreamSlot(req);
    if (!slot.ok) {
      refundDailyQuota(quota.keys);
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
            remainingQuota: quota.remaining,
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
        refundDailyQuota(quota.keys);
        sendEvent({
          type: 'error',
          status: result.status,
          message: result.message,
        });
      } else {
        sendEvent({
          type: 'done',
          model: result.model,
          remainingQuota: quota.remaining,
        });
      }
    } catch {
      refundDailyQuota(quota.keys);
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
      app.use(express.static(distPath, { maxAge: '7d' }));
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
