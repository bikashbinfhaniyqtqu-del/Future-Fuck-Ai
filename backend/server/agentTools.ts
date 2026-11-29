import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import type { SanitizedChatInput } from './security.ts';

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (!normalized) return true;

  // Strip IPv4-mapped IPv6 prefix
  const v4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (isIP(v4) === 4) {
    const parts = v4.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  // IPv6 private / loopback / link-local / multicast
  if (
    normalized === '::' ||
    normalized === '::1' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80') ||
    normalized.startsWith('ff')
  ) {
    return true;
  }

  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;

    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }

    if (isIP(host) !== 0) {
      return isPrivateOrReservedIp(host) ? null : parsed;
    }

    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isPrivateOrReservedIp(r.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function htmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchPublicUrlContext(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ url: string; content: string; bytes: number } | null> {
  let currentUrl = rawUrl;

  for (let hops = 0; hops < 3; hops += 1) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    if (!safeUrl) return null;

    const timeout = AbortSignal.timeout(5_000);
    const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: mergedSignal,
        headers: {
          'User-Agent': 'FutureFuckAI-Agent/1.0 (+https://futurefuck.ai)',
          Accept: 'text/plain, text/markdown, application/json, text/html;q=0.8',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return null;
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!res.ok || !res.body) return null;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('json') &&
        !contentType.includes('xml') &&
        !contentType.includes('javascript') &&
        !contentType.includes('typescript')
      ) {
        return null;
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      const MAX_READ_BYTES = 180_000;

      while (totalBytes < MAX_READ_BYTES) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        totalBytes += value.byteLength;
      }
      void reader.cancel().catch(() => {});

      const rawText = Buffer.concat(chunks).toString('utf8');
      const cleaned = contentType.includes('html') ? htmlToReadableText(rawText) : rawText.trim();
      if (!cleaned) return null;

      return {
        url: safeUrl.toString(),
        content: cleaned.slice(0, 6_000),
        bytes: totalBytes,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Safe Deterministic Precision Math Evaluator (No eval / Function)           */
/* -------------------------------------------------------------------------- */

function evaluateSafeArithmetic(expr: string): number | null {
  const tokens = expr.replace(/\s+/g, '').match(/(\d+(?:\.\d+)?|\*\*|[+\-*/()%^])/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '') || tokens.length > 64) {
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('div0');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('mod0');
        val %= rhs;
      }
    }
    return val;
  };

  const parsePower = (): number => {
    const base = parseFactor();
    if (peek() === '^' || peek() === '**') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseFactor = (): number => {
    const tok = peek();
    if (tok === '+' || tok === '-') {
      consume();
      const v = parseFactor();
      return tok === '-' ? -v : v;
    }
    if (tok === '(') {
      consume();
      const v = parseExpr();
      if (consume() !== ')') throw new Error('paren');
      return v;
    }
    if (tok && /^\d+(?:\.\d+)?$/.test(tok)) {
      consume();
      return Number(tok);
    }
    throw new Error('token');
  };

  try {
    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
  } catch {
    return null;
  }
}

function extractMathQueryResult(prompt: string): { expression: string; result: string } | null {
  const match = prompt.match(
    /(?:calculate|compute|evaluate|solve|what\s+is)\s+([0-9+\-*/%^().\s]{3,60})(?:\?|$|\s)/i
  );
  if (!match) return null;
  const expr = match[1].trim();
  if (!/[+\-*/%^]/.test(expr)) return null;
  const val = evaluateSafeArithmetic(expr);
  if (val === null) return null;
  return { expression: expr, result: Number.isInteger(val) ? String(val) : val.toPrecision(12).replace(/\.?0+$/, '') };
}

/* -------------------------------------------------------------------------- */
/* Agentic Pre-Execution Orchestrator                                         */
/* -------------------------------------------------------------------------- */

export interface AgenticContextResult {
  isComplexTask: boolean;
  toolContextBlock: string;
}

export async function runAgenticPreExecution(
  input: SanitizedChatInput,
  onThought?: (text: string) => void,
  signal?: AbortSignal
): Promise<AgenticContextResult> {
  const latestUserMsg = [...input.messages].reverse().find((m) => m.role === 'user')?.content || '';
  const isComplexTask =
    input.thinkingMode === 'high' ||
    input.taskMode === 'code' ||
    input.taskMode === 'prompt' ||
    latestUserMsg.length > 220;

  const toolSections: string[] = [];

  if (isComplexTask) {
    onThought?.(
      `▸ [Agent Planner] Mode: ${input.taskMode.toUpperCase()} · Decomposing requirements, security boundaries & edge cases.\n`
    );
  }

  // Autonomous Tool 1: Safe URL Context Grounding (web_fetch)
  const rawUrls = latestUserMsg.match(/https?:\/\/[^\s<>)"'`]+/gi) || [];
  const uniqueUrls = [...new Set(rawUrls)].slice(0, 2);
  if (uniqueUrls.length > 0) {
    onThought?.(`▸ [Agent Tool: web_fetch] Inspecting ${uniqueUrls.length} live URL(s)...\n`);
    const fetched = await Promise.all(uniqueUrls.map((u) => fetchPublicUrlContext(u, signal)));
    for (const item of fetched) {
      if (item) {
        onThought?.(
          `▸ [Agent Tool: web_fetch] Grounded ${(item.bytes / 1024).toFixed(1)} KB from ${item.url}\n`
        );
        toolSections.push(
          `[Agent Tool Output — web_fetch (${item.url})]:\n\`\`\`text\n${item.content}\n\`\`\``
        );
      } else {
        onThought?.(`▸ [Agent Tool: web_fetch] Skipped unreachable or restricted target.\n`);
      }
    }
  }

  // Autonomous Tool 2: Deterministic Precision Math Verification
  const mathCheck = extractMathQueryResult(latestUserMsg);
  if (mathCheck) {
    onThought?.(
      `▸ [Agent Tool: precision_compute] Verified ${mathCheck.expression} = ${mathCheck.result}\n`
    );
    toolSections.push(
      `[Agent Tool Output — precision_compute]: Verified exact result for "${mathCheck.expression}" is ${mathCheck.result}.`
    );
  }

  return {
    isComplexTask,
    toolContextBlock: toolSections.join('\n\n'),
  };
}
