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

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, '/');
}

function htmlToReadableText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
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
          'User-Agent': 'FutureFuckAI-Agent/2.0 (+https://future-fuck-ai.vercel.app)',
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
      const MAX_READ_BYTES = 200_000;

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
        content: cleaned.slice(0, 6_500),
        bytes: totalBytes,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Live Web Search Tool (DuckDuckGo HTML + Wikipedia Fallback)                */
/* -------------------------------------------------------------------------- */

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

export async function runLiveWebSearch(
  query: string,
  signal?: AbortSignal
): Promise<WebSearchResultItem[]> {
  const cleanQuery = query.trim().slice(0, 220);
  if (!cleanQuery) return [];

  const timeout = AbortSignal.timeout(4_500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  // Primary: DuckDuckGo lightweight HTML search endpoint
  try {
    const ddgRes = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`,
      {
        method: 'GET',
        signal: mergedSignal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html',
        },
      }
    );

    if (ddgRes.ok) {
      const html = await ddgRes.text();
      const results: WebSearchResultItem[] = [];
      const linkRegex =
        /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;

      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null && results.length < 5) {
        let href = decodeHtmlEntities(match[1] || '').trim();
        if (href.includes('uddg=')) {
          try {
            const parsed = new URL(href.startsWith('http') ? href : `https://duckduckgo.com${href}`);
            const uddg = parsed.searchParams.get('uddg');
            if (uddg) href = uddg;
          } catch {
            // Keep raw href
          }
        }
        const title = decodeHtmlEntities((match[2] || '').replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim();
        const snippet = decodeHtmlEntities(((match[3] || match[4] || '')).replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim();

        if (title && href.startsWith('http')) {
          results.push({ title, url: href, snippet });
        }
      }

      if (results.length > 0) {
        return results;
      }
    }
  } catch {
    // Fall through to Wikipedia / DDG instant fallback
  }

  // Secondary fallback: Wikipedia OpenSearch JSON API
  try {
    const wikiRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
        cleanQuery
      )}&limit=4&namespace=0&format=json`,
      {
        signal: mergedSignal,
        headers: { 'User-Agent': 'FutureFuckAI-Agent/2.0' },
      }
    );
    if (wikiRes.ok) {
      const data = (await wikiRes.json()) as [string, string[], string[], string[]];
      const titles = data[1] || [];
      const descs = data[2] || [];
      const urls = data[3] || [];
      const items: WebSearchResultItem[] = [];
      for (let i = 0; i < titles.length; i += 1) {
        if (titles[i] && urls[i]) {
          items.push({
            title: titles[i],
            url: urls[i],
            snippet: descs[i] || '',
          });
        }
      }
      return items;
    }
  } catch {
    // Non-fatal
  }

  return [];
}

function shouldAutoWebSearch(prompt: string, taskMode: SanitizedChatInput['taskMode']): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length < 6) return false;
  if (/https?:\/\/[^\s]+/i.test(trimmed)) return false; // URL fetch handles explicit URLs

  // Explicit web/live search triggers
  if (
    /\b(search\s+(online|web|google|internet|for)|web\s*search|look\s*up|latest|newest|current|today|2025|2026|2027|release\s+notes|changelog|breaking\s+news|live\s+price|stock\s+price|crypto\s+price|weather\s+in|who\s+won|recent\s+|aaj\s+ka|taza\s+khabar|online\s+dhund|search\s+kar|internet\s+pe)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  // For coding tasks mentioning specific recent versions or unknown error codes
  if (
    taskMode === 'code' &&
    /\b(latest\s+version|deprecated|migration\s+guide|v\d+\.\d+|CVE-\d{4}-\d+)\b/i.test(trimmed)
  ) {
    return true;
  }

  return false;
}

function extractSearchQuery(prompt: string): string {
  return prompt
    .replace(/^(please\s+|bhai\s+|bro\s+|can\s+you\s+|search\s+(the\s+)?web\s+(for\s+)?|look\s*up\s+|google\s+)/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/* -------------------------------------------------------------------------- */
/* Live Package & GitHub Repo Inspector (npm / PyPI / GitHub API)             */
/* -------------------------------------------------------------------------- */

export async function lookupPackageMetadata(
  ecosystem: 'npm' | 'pypi' | 'github',
  identifier: string,
  signal?: AbortSignal
): Promise<string | null> {
  const cleanId = identifier.trim();
  if (!cleanId) return null;

  const timeout = AbortSignal.timeout(4_000);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    if (ecosystem === 'npm') {
      if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(cleanId)) return null;
      const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(cleanId)}/latest`, {
        signal: mergedSignal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const pkg = (await res.json()) as {
        name?: string;
        version?: string;
        description?: string;
        homepage?: string;
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const deps = Object.keys(pkg.dependencies || {}).slice(0, 10).join(', ');
      return `npm:${pkg.name || cleanId}@${pkg.version || 'unknown'} — ${pkg.description || 'No description'}${deps ? ` | Deps: ${deps}` : ''}${pkg.homepage ? ` | Home: ${pkg.homepage}` : ''}`;
    }

    if (ecosystem === 'pypi') {
      if (!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(cleanId)) return null;
      const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(cleanId)}/json`, {
        signal: mergedSignal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        info?: { name?: string; version?: string; summary?: string; requires_python?: string };
      };
      const info = data.info;
      if (!info) return null;
      return `pypi:${info.name || cleanId}==${info.version || 'unknown'} — ${info.summary || 'No summary'}${info.requires_python ? ` | Python: ${info.requires_python}` : ''}`;
    }

    if (ecosystem === 'github') {
      if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(cleanId)) return null;
      const res = await fetch(`https://api.github.com/repos/${cleanId}`, {
        signal: mergedSignal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'FutureFuckAI-Agent/2.0',
        },
      });
      if (!res.ok) return null;
      const repo = (await res.json()) as {
        full_name?: string;
        description?: string;
        stargazers_count?: number;
        language?: string;
        default_branch?: string;
        topics?: string[];
      };
      return `github:${repo.full_name || cleanId} (★ ${repo.stargazers_count ?? 0}, ${repo.language || 'multi'}) — ${repo.description || 'No description'} | Default branch: ${repo.default_branch || 'main'}`;
    }
  } catch {
    return null;
  }
  return null;
}

async function detectAndLookupPackages(
  prompt: string,
  signal?: AbortSignal
): Promise<Array<{ label: string; summary: string }>> {
  const tasks: Array<{ ecosystem: 'npm' | 'pypi' | 'github'; id: string }> = [];
  const seen = new Set<string>();

  const pushTask = (ecosystem: 'npm' | 'pypi' | 'github', id: string) => {
    const key = `${ecosystem}:${id.toLowerCase()}`;
    if (seen.has(key) || tasks.length >= 3) return;
    seen.add(key);
    tasks.push({ ecosystem, id });
  };

  // Detect GitHub repo URLs
  for (const m of prompt.matchAll(/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)/gi)) {
    const cleaned = m[1].replace(/\.git$/i, '').replace(/\/+$/, '');
    pushTask('github', cleaned);
  }

  // Detect npm install / npm package mentions
  for (const m of prompt.matchAll(
    /\b(?:npm\s+(?:i|install|add)|pnpm\s+add|yarn\s+add|bun\s+add)\s+((?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*)/gi
  )) {
    pushTask('npm', m[1]);
  }

  // Detect pip install mentions
  for (const m of prompt.matchAll(/\bpip3?\s+install\s+([a-z0-9][a-z0-9._-]{1,50})/gi)) {
    pushTask('pypi', m[1]);
  }

  if (tasks.length === 0) return [];

  const resolved = await Promise.all(
    tasks.map(async (t) => {
      const summary = await lookupPackageMetadata(t.ecosystem, t.id, signal);
      return summary ? { label: `${t.ecosystem}:${t.id}`, summary } : null;
    })
  );

  return resolved.filter((item): item is { label: string; summary: string } => item !== null);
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
    /(?:calculate|compute|evaluate|solve|what\s+is|kitna\s+hoga)\s+([0-9+\-*/%^().\s]{3,80})(?:\?|$|\s)/i
  );
  if (!match) return null;
  const expr = match[1].trim();
  if (!/[+\-*/%^]/.test(expr)) return null;
  const val = evaluateSafeArithmetic(expr);
  if (val === null) return null;
  return {
    expression: expr,
    result: Number.isInteger(val) ? String(val) : val.toPrecision(12).replace(/\.?0+$/, ''),
  };
}

/* -------------------------------------------------------------------------- */
/* Dynamic On-Demand Agent Tool Executor (ReAct Multi-Step Loop)              */
/* -------------------------------------------------------------------------- */

export async function executeDynamicAgentTool(
  toolName: string,
  rawArg: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; label: string; output: string }> {
  const tool = toolName.trim().toLowerCase();
  const arg = rawArg.trim();

  if (tool === 'web_search' || tool === 'search') {
    const hits = await runLiveWebSearch(arg, signal);
    if (hits.length === 0) {
      return { ok: false, label: `web_search("${arg}")`, output: 'No live search results found.' };
    }
    const formatted = hits
      .map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet || 'N/A'}`)
      .join('\n');
    return {
      ok: true,
      label: `web_search("${arg}")`,
      output: `[Agent Tool Output — web_search("${arg}")]:\n${formatted}`,
    };
  }

  if (tool === 'web_fetch' || tool === 'fetch') {
    const fetched = await fetchPublicUrlContext(arg, signal);
    if (!fetched) {
      return {
        ok: false,
        label: `web_fetch("${arg}")`,
        output: `Target URL could not be fetched or was blocked by SSRF guard: ${arg}`,
      };
    }
    return {
      ok: true,
      label: `web_fetch("${fetched.url}")`,
      output: `[Agent Tool Output — web_fetch (${fetched.url})]:\n\`\`\`text\n${fetched.content}\n\`\`\``,
    };
  }

  if (tool === 'npm' || tool === 'pypi' || tool === 'github') {
    const summary = await lookupPackageMetadata(tool, arg, signal);
    if (!summary) {
      return {
        ok: false,
        label: `${tool}("${arg}")`,
        output: `Could not retrieve metadata for ${tool}:${arg}`,
      };
    }
    return {
      ok: true,
      label: `${tool}("${arg}")`,
      output: `[Agent Tool Output — ${tool}_lookup]: ${summary}`,
    };
  }

  if (tool === 'calc' || tool === 'math' || tool === 'compute') {
    const val = evaluateSafeArithmetic(arg);
    if (val === null) {
      return { ok: false, label: `compute("${arg}")`, output: `Invalid expression: ${arg}` };
    }
    const formatted = Number.isInteger(val) ? String(val) : val.toPrecision(12).replace(/\.?0+$/, '');
    return {
      ok: true,
      label: `compute("${arg}")`,
      output: `[Agent Tool Output — precision_compute]: ${arg} = ${formatted}`,
    };
  }

  return { ok: false, label: toolName, output: `Unknown agent tool: ${toolName}` };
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
    latestUserMsg.length > 180;

  const toolSections: string[] = [];

  if (isComplexTask) {
    onThought?.(
      `▸ [Agent Planner] Mode: ${input.taskMode.toUpperCase()} (${input.thinkingMode.toUpperCase()}) · Active System Rules + Tool Grounding + Verification.\n`
    );
  }

  // Run autonomous pre-execution tools in parallel for minimum latency
  const rawUrls = latestUserMsg.match(/https?:\/\/[^\s<>)"'`]+/gi) || [];
  const uniqueUrls = [...new Set(rawUrls)].slice(0, 3);
  const runSearch = shouldAutoWebSearch(latestUserMsg, input.taskMode);
  const searchQuery = runSearch ? extractSearchQuery(latestUserMsg) : '';

  const [fetchedUrls, searchHits, pkgInfos] = await Promise.all([
    uniqueUrls.length > 0
      ? (async () => {
          onThought?.(`▸ [Agent Tool: web_fetch] Inspecting ${uniqueUrls.length} live URL(s)...\n`);
          return Promise.all(uniqueUrls.map((u) => fetchPublicUrlContext(u, signal)));
        })()
      : Promise.resolve([]),
    runSearch && searchQuery
      ? (async () => {
          onThought?.(`▸ [Agent Tool: web_search] Searching live web for "${searchQuery}"...\n`);
          return runLiveWebSearch(searchQuery, signal);
        })()
      : Promise.resolve([]),
    detectAndLookupPackages(latestUserMsg, signal),
  ]);

  for (const item of fetchedUrls) {
    if (item) {
      onThought?.(
        `▸ [Agent Tool: web_fetch] Grounded ${(item.bytes / 1024).toFixed(1)} KB from ${item.url}\n`
      );
      toolSections.push(
        `[Agent Tool Output — web_fetch (${item.url})]:\n\`\`\`text\n${item.content}\n\`\`\``
      );
    } else if (uniqueUrls.length > 0) {
      onThought?.(`▸ [Agent Tool: web_fetch] Skipped unreachable or restricted target.\n`);
    }
  }

  if (searchHits.length > 0) {
    onThought?.(`▸ [Agent Tool: web_search] Grounded ${searchHits.length} live web results.\n`);
    const formatted = searchHits
      .map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet || 'N/A'}`)
      .join('\n');
    toolSections.push(`[Agent Tool Output — web_search("${searchQuery}")]:\n${formatted}`);
  }

  if (pkgInfos.length > 0) {
    onThought?.(
      `▸ [Agent Tool: registry_lookup] Verified ${pkgInfos.map((p) => p.label).join(', ')}\n`
    );
    toolSections.push(
      `[Agent Tool Output — Verified Package/Repo Metadata]:\n${pkgInfos
        .map((p) => `- ${p.summary}`)
        .join('\n')}`
    );
  }

  // Deterministic Precision Math Verification
  const mathCheck = extractMathQueryResult(latestUserMsg);
  if (mathCheck) {
    onThought?.(
      `▸ [Agent Tool: precision_compute] Verified ${mathCheck.expression} = ${mathCheck.result}\n`
    );
    toolSections.push(
      `[Agent Tool Output — precision_compute]: Verified exact result for "${mathCheck.expression}" is ${mathCheck.result}.`
    );
  }

  // Add current UTC timestamp anchor so time-sensitive reasoning never hallucinates stale years
  if (isComplexTask || runSearch) {
    toolSections.push(`[Agent Runtime Context]: Current UTC Date/Time is ${new Date().toUTCString()}.`);
  }

  return {
    isComplexTask,
    toolContextBlock: toolSections.join('\n\n'),
  };
}
