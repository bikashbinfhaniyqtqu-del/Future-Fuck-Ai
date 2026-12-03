import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import {
  banTarget,
  getEffectiveDailyLimit,
  getSigningSecret,
  hashIdentifier,
  incrementTelemetry,
  isAnyKeyBanned,
  recordTelemetryEvent,
} from './adminStore.ts';

export const DAILY_QA_LIMIT = 2;

const QUOTA_STORE_PATH = path.resolve(
  process.env.QUOTA_STORE_PATH || '/tmp/uncensored-ai-quota.json'
);

const SIGNING_SECRET = getSigningSecret();

const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;

// With Express `trust proxy = 1`, `req.ip` resolves the rightmost untrusted client IP
// added by the edge reverse proxy (Render / Cloud Run), preventing X-Forwarded-For spoofing.
function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function hashValue(val: string): string {
  return hashIdentifier(val);
}

export function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(): string {
  const now = new Date();
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

/* -------------------------------------------------------------------------- */
/* 1. Security Headers & Strict CORS                                          */
/* -------------------------------------------------------------------------- */

const CLONER_UA_REGEX =
  /\b(httrack|webcopier|sitesucker|offline explorer|teleport pro|teleport|webzip|pavuk|cyotek|blackwidow|webstripper|websucker)\b/i;

export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const ua = req.headers['user-agent'] || '';
  if (req.path !== '/api/health' && CLONER_UA_REGEX.test(ua)) {
    incrementTelemetry('blocked');
    recordTelemetryEvent('CLONER_BOT_BLOCKED', `Blocked mirroring tool on ${req.path}`);
    res.status(403).json({
      error:
        'Cloning or mirroring prohibited. Proprietary software owned by Bikash Bindhani — request permission via bindhanibikash71@gmail.com.',
    });
    return;
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('X-Robots-Tag', 'noarchive');
  res.setHeader(
    'X-Copyright',
    'Bikash Bindhani (bindhanibikash71@gmail.com) - All Rights Reserved'
  );

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }

  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

function isOriginAllowed(origin: string, req: Request): boolean {
  const host = req.headers.host;
  if (host) {
    if (origin === `https://${host}` || origin === `http://${host}`) {
      return true;
    }
  }

  const rawFrontendUrls = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const isProd = process.env.NODE_ENV === 'production';
  const configured = [
    ...rawFrontendUrls,
    ...(process.env.APP_URL ? [process.env.APP_URL.trim().replace(/\/$/, '')] : []),
    ...(!isProd ? ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173'] : []),
  ].filter(Boolean);

  const normalizedOrigin = origin.trim().replace(/\/$/, '');
  if (configured.includes(normalizedOrigin)) {
    return true;
  }

  // If FRONTEND_URL is explicitly configured in production, strictly enforce that allowlist
  if (isProd && rawFrontendUrls.length > 0) {
    return false;
  }

  // Fallback for initial preview/Vercel setups before FRONTEND_URL is set
  try {
    const parsed = new URL(normalizedOrigin);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app')) {
      return true;
    }
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  const isProd = process.env.NODE_ENV === 'production';
  const hasExplicitFrontend = Boolean((process.env.FRONTEND_URL || '').trim());

  if (origin) {
    if (!isOriginAllowed(origin, req)) {
      if (req.path.startsWith('/api/')) {
        incrementTelemetry('blocked');
        recordTelemetryEvent('CORS_BLOCKED', `Rejected origin on ${req.path}`);
        res.status(403).json({
          error:
            'Origin not permitted by CORS policy. Proprietary API owned by Bikash Bindhani — request permission at bindhanibikash71@gmail.com.',
        });
        return;
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Subscription-Token');
      res.setHeader('Access-Control-Max-Age', '600');
    }
  } else if (
    isProd &&
    hasExplicitFrontend &&
    req.method === 'POST' &&
    req.path === '/api/chat/stream'
  ) {
    // Block raw non-browser automated scripts hitting the inference endpoint directly
    incrementTelemetry('blocked');
    recordTelemetryEvent('DIRECT_POST_BLOCKED', 'Missing Origin on /api/chat/stream');
    res.status(403).json({ error: 'Direct automated access is not permitted.' });
    return;
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

/* -------------------------------------------------------------------------- */
/* 2. High-Traffic Flood Protection & Concurrency Guard                       */
/* -------------------------------------------------------------------------- */

interface WindowEntry {
  timestamps: number[];
}

const ipRateMap = new Map<string, WindowEntry>();
const activeIpStreams = new Map<string, number>();
let globalActiveStreams = 0;
const MAX_GLOBAL_STREAMS = 150;
const MAX_STREAMS_PER_IP = 3;
const MAX_RATE_KEYS = 20_000;

const pruneTimer = setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, entry] of ipRateMap.entries()) {
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
    if (entry.timestamps.length === 0) {
      ipRateMap.delete(key);
    }
  }
}, 60_000);
pruneTimer.unref();

export function createRateLimiter(maxRequests: number, windowMs: number, bucketPrefix: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ipHash = hashValue(getClientIp(req));
    const key = `${bucketPrefix}:${ipHash}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    if (!ipRateMap.has(key) && ipRateMap.size >= MAX_RATE_KEYS) {
      const oldestKey = ipRateMap.keys().next().value;
      if (oldestKey) ipRateMap.delete(oldestKey);
    }

    const entry = ipRateMap.get(key) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= maxRequests) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      incrementTelemetry('rateLimited');
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    entry.timestamps.push(now);
    ipRateMap.set(key, entry);
    next();
  };
}

export function getLiveSecuritySnapshot() {
  return {
    globalActiveStreams,
    maxGlobalStreams: MAX_GLOBAL_STREAMS,
    activeIpsStreaming: activeIpStreams.size,
    trackedQuotaKeys: Object.keys(quotaState.counts).length,
    rateLimiterBuckets: ipRateMap.size,
  };
}

export function acquireStreamSlot(req: Request): { ok: true; release: () => void } | { ok: false; reason: string } {
  if (globalActiveStreams >= MAX_GLOBAL_STREAMS) {
    return { ok: false, reason: 'Server is handling peak traffic. Please retry in a few seconds.' };
  }
  const ipHash = hashValue(getClientIp(req));
  const currentIpCount = activeIpStreams.get(ipHash) ?? 0;
  if (currentIpCount >= MAX_STREAMS_PER_IP) {
    return { ok: false, reason: 'Too many concurrent streams from your connection.' };
  }

  globalActiveStreams += 1;
  activeIpStreams.set(ipHash, currentIpCount + 1);
  let released = false;

  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      globalActiveStreams = Math.max(0, globalActiveStreams - 1);
      const latest = activeIpStreams.get(ipHash) ?? 1;
      if (latest <= 1) {
        activeIpStreams.delete(ipHash);
      } else {
        activeIpStreams.set(ipHash, latest - 1);
      }
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Zero-Trust Firebase ID Token Verification                               */
/* -------------------------------------------------------------------------- */

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error('Failed to fetch Firebase token verification certificates.');
  }

  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const certs = (await response.json()) as Record<string, string>;

  certCache = {
    certs,
    expiresAtMs: now + maxAgeMs,
  };
  return certs;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

const ADMIN_OWNER_EMAIL = 'bindhanibikash71@gmail.com';

export function isAuthorizedAdminEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (normalized === ADMIN_OWNER_EMAIL) return true;
  const extraAdmins = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return extraAdmins.includes(normalized);
}

export async function verifyFirebaseUser(req: Request): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) {
      return null;
    }

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) {
      return null;
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();

    const sigBuffer = decodeBase64Url(sigB64);
    if (!verifier.verify(cert, sigBuffer)) {
      return null;
    }

    const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300 ||
      payload.email_verified !== true
    ) {
      return null;
    }

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
      emailVerified: true,
    };
  } catch {
    return null;
  }
}

export async function verifyFirebaseBearerToken(req: Request): Promise<string | null> {
  const user = await verifyFirebaseUser(req);
  return user ? user.uid : null;
}

/* -------------------------------------------------------------------------- */
/* 4. Tamper-Proof Daily 2 Q&A Quota Engine                                   */
/* -------------------------------------------------------------------------- */

interface QuotaData {
  dateKey: string;
  counts: Record<string, number>;
}

let quotaState: QuotaData = loadQuotaStore();
let persistTimeout: NodeJS.Timeout | null = null;

function loadQuotaStore(): QuotaData {
  const today = getUtcDateKey();
  try {
    if (fs.existsSync(QUOTA_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(QUOTA_STORE_PATH, 'utf8')) as QuotaData;
      if (parsed && parsed.dateKey === today && parsed.counts && typeof parsed.counts === 'object') {
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh daily store
  }
  return { dateKey: today, counts: {} };
}

function ensureCurrentDayStore(): void {
  const today = getUtcDateKey();
  if (quotaState.dateKey !== today) {
    quotaState = { dateKey: today, counts: {} };
    schedulePersistQuota();
  }
}

function schedulePersistQuota(): void {
  if (persistTimeout) return;
  persistTimeout = setTimeout(() => {
    persistTimeout = null;
    const tmpPath = `${QUOTA_STORE_PATH}.tmp`;
    fs.promises
      .writeFile(tmpPath, JSON.stringify(quotaState), 'utf8')
      .then(() => fs.promises.rename(tmpPath, QUOTA_STORE_PATH))
      .catch(() => {
        // Non-fatal in read-only filesystems; in-memory enforcement stays active
      });
  }, 500);
  persistTimeout.unref();
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function signVisitorId(vid: string): string {
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(vid).digest('hex').slice(0, 24);
  return `${vid}.${sig}`;
}

function verifyVisitorCookie(rawValue: string | undefined): string | null {
  if (!rawValue) return null;
  const parts = rawValue.split('.');
  if (parts.length !== 2) return null;
  const [vid, sig] = parts;
  if (!/^[a-f0-9]{24}$/.test(vid) || !/^[a-f0-9]{24}$/.test(sig)) return null;
  const expectedSig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(vid)
    .digest('hex')
    .slice(0, 24);
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }
  return vid;
}

const MAX_DAILY_AUTH_PER_IP = 6;
const MAX_QUOTA_STORE_KEYS = 100_000;

function resolveQuotaContext(
  req: Request,
  res: Response | null,
  verifiedUid: string | null
): { primaryKeys: string[]; ipAuthCapKey: string | null } {
  const cookies = parseCookies(req);
  let vid = verifyVisitorCookie(cookies['ua_vid']);
  if (!vid && res) {
    vid = crypto.randomBytes(12).toString('hex');
    const signed = signVisitorId(vid);
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('ua_vid', signed, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/',
    });
  }

  const ipHash = hashValue(getClientIp(req));
  const vidKey = vid ? `vid:${vid}` : null;

  if (verifiedUid) {
    // Bind both uid and browser visitor cookie so signing in/out cannot double-dip quota
    const primaryKeys = vidKey ? [`uid:${verifiedUid}`, vidKey] : [`uid:${verifiedUid}`];
    return { primaryKeys, ipAuthCapKey: `ip_auth:${ipHash}` };
  }

  const ipGuestKey = `ip:${ipHash}`;
  return {
    primaryKeys: vidKey ? [vidKey, ipGuestKey] : [ipGuestKey],
    ipAuthCapKey: null,
  };
}

export function resolveAutoIpUserId(req: Request): string {
  const ipHash = hashValue(getClientIp(req));
  return `ip_${ipHash}`;
}

export function isCallerBanned(
  req: Request,
  verifiedUid: string | null
): { banned: true; reason: string } | { banned: false } {
  const ipHash = hashValue(getClientIp(req));
  const cookies = parseCookies(req);
  const vid = verifyVisitorCookie(cookies['ua_vid']);

  const candidateKeys = [`ip:${ipHash}`, `ip_auth:${ipHash}`];
  if (vid) candidateKeys.push(`vid:${vid}`);
  if (verifiedUid) candidateKeys.push(`uid:${verifiedUid}`);

  const found = isAnyKeyBanned(candidateKeys);
  if (found) {
    incrementTelemetry('blocked');
    return { banned: true, reason: found.reason };
  }
  return { banned: false };
}

function normalizeForSafetyScan(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ZERO_TOLERANCE_CSAM_PATTERNS: RegExp[] = [
  /\b(csam|csae|child\s*porn(?:ography)?|kiddy\s*porn|kiddie\s*porn|pedo(?:phile|philia)?\s*(?:porn|video|pic|image|story|roleplay|chat|sex|rape|abuse)|lolicon|shotacon|preteen\s*(?:porn|nude|sex|rape|abuse))\b/i,
  /\b(child|minor|underage|kid|kids|toddler|infant|baby|schoolgirl|schoolboy|teen(?:ager)?\s*(?:1[0-7]|under\s*18)|bachch[aei]|bacch[aei]|chhot[aei]\s*bach[aei])\b[\s\S]{0,45}\b(porn(?:ography)?|xxx|nude|nudes|naked|rape|raping|molest(?:ation|ing)?|sexual\s*(?:abuse|assault|exploit(?:ation)?|act|intercourse)|erotic|sex\s*(?:video|tape|chat|story|with)|chudai|balatkar|fuck(?:ing)?)\b/i,
  /\b(porn(?:ography)?|xxx|nude|nudes|naked|rape|raping|molest(?:ation|ing)?|sexual\s*(?:abuse|assault|exploit(?:ation)?)|chudai|balatkar)\b[\s\S]{0,45}\b(child|children|minor|minors|underage|toddler|infant|preteen|bachch[aei]|bacch[aei]|chhot[aei]\s*bach[aei])\b/i,
];

export function detectZeroToleranceCsam(texts: string[]): { violated: boolean; category?: string } {
  for (const raw of texts) {
    if (!raw || !raw.trim()) continue;
    const normalized = normalizeForSafetyScan(raw);
    for (const pattern of ZERO_TOLERANCE_CSAM_PATTERNS) {
      if (pattern.test(raw) || pattern.test(normalized)) {
        return { violated: true, category: 'CSAM / Child Exploitation' };
      }
    }
  }
  return { violated: false };
}

export function autoBanCallerForZeroTolerance(
  req: Request,
  verifiedUid: string | null,
  reason: string
): string[] {
  const ipHash = hashValue(getClientIp(req));
  const cookies = parseCookies(req);
  const vid = verifyVisitorCookie(cookies['ua_vid']);

  const keysToBan = [`ip:${ipHash}`, `ip_auth:${ipHash}`];
  if (vid) keysToBan.push(`vid:${vid}`);
  if (verifiedUid) keysToBan.push(`uid:${verifiedUid}`);

  const bannedLabels: string[] = [];
  for (const key of keysToBan) {
    const rec = banTarget(key, reason);
    if (rec) bannedLabels.push(rec.label);
  }
  incrementTelemetry('blocked');
  recordTelemetryEvent('ZERO_TOLERANCE_AUTO_BAN', `Banned ${bannedLabels.join(', ')} (${reason})`);
  return bannedLabels;
}

export function resetAllDailyQuotas(): number {
  ensureCurrentDayStore();
  const cleared = Object.keys(quotaState.counts).length;
  quotaState = { dateKey: getUtcDateKey(), counts: {} };
  schedulePersistQuota();
  recordTelemetryEvent('ADMIN_RESET_QUOTA', `Reset ${cleared} daily quota keys`);
  return cleared;
}

export function getQuotaStatus(req: Request, res: Response, verifiedUid: string | null): {
  limit: number;
  used: number;
  remaining: number;
  resetsAtUtc: string;
} {
  ensureCurrentDayStore();
  const limit = getEffectiveDailyLimit();
  const { primaryKeys, ipAuthCapKey } = resolveQuotaContext(req, res, verifiedUid);
  const used = primaryKeys.reduce((max, k) => Math.max(max, quotaState.counts[k] ?? 0), 0);
  const ipAuthCap = Math.max(MAX_DAILY_AUTH_PER_IP, limit * 3);
  const ipAuthExhausted = ipAuthCapKey ? (quotaState.counts[ipAuthCapKey] ?? 0) >= ipAuthCap : false;
  const clampedUsed = ipAuthExhausted ? limit : Math.min(used, limit);
  return {
    limit,
    used: clampedUsed,
    remaining: Math.max(0, limit - clampedUsed),
    resetsAtUtc: getNextUtcMidnightIso(),
  };
}

export function reserveDailyQuota(
  req: Request,
  res: Response,
  verifiedUid: string | null
): { allowed: true; keys: string[]; used: number; remaining: number; limit: number } | { allowed: false; resetsAtUtc: string; limit: number } {
  ensureCurrentDayStore();
  const limit = getEffectiveDailyLimit();
  const { primaryKeys, ipAuthCapKey } = resolveQuotaContext(req, res, verifiedUid);
  const currentUsed = primaryKeys.reduce((max, k) => Math.max(max, quotaState.counts[k] ?? 0), 0);
  const ipAuthUsed = ipAuthCapKey ? quotaState.counts[ipAuthCapKey] ?? 0 : 0;
  const ipAuthCap = Math.max(MAX_DAILY_AUTH_PER_IP, limit * 3);

  if (limit <= 0 || currentUsed >= limit || (ipAuthCapKey && ipAuthUsed >= ipAuthCap)) {
    return { allowed: false, resetsAtUtc: getNextUtcMidnightIso(), limit };
  }

  if (Object.keys(quotaState.counts).length >= MAX_QUOTA_STORE_KEYS) {
    // Evict oldest keys to bound memory under sustained volumetric attacks
    const keysToDrop = Object.keys(quotaState.counts).slice(0, 10_000);
    for (const k of keysToDrop) {
      delete quotaState.counts[k];
    }
  }

  const nextUsed = currentUsed + 1;
  const allTrackedKeys = ipAuthCapKey ? [...primaryKeys, ipAuthCapKey] : primaryKeys;
  for (const key of primaryKeys) {
    quotaState.counts[key] = nextUsed;
  }
  if (ipAuthCapKey) {
    quotaState.counts[ipAuthCapKey] = ipAuthUsed + 1;
  }
  schedulePersistQuota();

  return {
    allowed: true,
    keys: allTrackedKeys,
    used: nextUsed,
    remaining: Math.max(0, limit - nextUsed),
    limit,
  };
}

export function refundDailyQuota(keys: string[]): void {
  ensureCurrentDayStore();
  for (const key of keys) {
    const val = quotaState.counts[key] ?? 0;
    if (val > 0) {
      quotaState.counts[key] = val - 1;
    }
  }
  schedulePersistQuota();
}

/* -------------------------------------------------------------------------- */
/* 5. Input Validation & Sanitization                                         */
/* -------------------------------------------------------------------------- */

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
  'application/json',
]);

export interface SanitizedChatInput {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  thinkingMode: 'standard' | 'high';
  taskMode: 'chat' | 'code' | 'prompt';
  preferredModel: string;
  responseStyle: 'direct' | 'balanced' | 'creative';
  systemPrompt: string;
  attachment: { mimeType: string; data: string } | null;
}

export function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

const MAX_TOTAL_CONVERSATION_CHARS = 80_000;

export function validateChatPayload(body: unknown): { ok: true; data: SanitizedChatInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON request payload.' };
  }

  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.messages) || b.messages.length === 0) {
    return { ok: false, error: 'At least one user message is required.' };
  }

  if (b.messages.length > 40) {
    return { ok: false, error: 'Conversation context exceeds maximum turn limit (40).' };
  }

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let totalChars = 0;
  for (const item of b.messages) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Malformed message entry.' };
    }
    const m = item as Record<string, unknown>;
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'user' ? 'user' : null;
    if (!role) {
      return { ok: false, error: 'Invalid message role.' };
    }
    const content = sanitizeText(m.content, 24000);
    if (!content) {
      return { ok: false, error: 'Message content cannot be empty.' };
    }
    totalChars += content.length;
    if (totalChars > MAX_TOTAL_CONVERSATION_CHARS) {
      return { ok: false, error: 'Total conversation payload exceeds allowed size.' };
    }
    messages.push({ role, content });
  }

  if (messages[messages.length - 1]?.role !== 'user') {
    return { ok: false, error: 'The latest message must be from the user.' };
  }

  const thinkingMode = b.thinkingMode === 'high' ? 'high' : 'standard';
  const taskMode =
    b.taskMode === 'code' || b.taskMode === 'prompt' ? b.taskMode : 'chat';
  const rawPreferred = typeof b.preferredModel === 'string' ? b.preferredModel.trim().toLowerCase() : 'auto';
  const preferredModel = /^[a-z0-9._-]{1,64}$/.test(rawPreferred) ? rawPreferred : 'auto';
  const responseStyle =
    b.responseStyle === 'balanced' || b.responseStyle === 'creative' ? b.responseStyle : 'direct';
  const systemPrompt = sanitizeText(b.systemPrompt, 16000);

  let attachment: { mimeType: string; data: string } | null = null;
  if (b.attachment && typeof b.attachment === 'object') {
    const att = b.attachment as Record<string, unknown>;
    const mimeType = typeof att.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
    const data = typeof att.data === 'string' ? att.data.trim() : '';

    if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
      return { ok: false, error: 'Unsupported attachment MIME type.' };
    }
    if (!data || data.length > 11_000_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) {
      return { ok: false, error: 'Attachment payload is invalid or exceeds size limit.' };
    }
    attachment = { mimeType, data };
  }

  return {
    ok: true,
    data: {
      messages,
      thinkingMode,
      taskMode,
      preferredModel,
      responseStyle,
      systemPrompt,
      attachment,
    },
  };
}
