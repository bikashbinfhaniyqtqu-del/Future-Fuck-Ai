import { createHash } from 'node:crypto';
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
  signal?: AbortSignal,
  maxChars = 6_500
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
          'User-Agent': 'FutureFuckAI-Agent/3.0 (+https://future-fuck-ai.vercel.app)',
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
      const MAX_READ_BYTES = 220_000;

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
        content: cleaned.slice(0, maxChars),
        bytes: totalBytes,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Live Web Search Tool (DuckDuckGo HTML + HackerNews + Wikipedia Fallbacks)  */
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
      while ((match = linkRegex.exec(html)) !== null && results.length < 6) {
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
        const snippet = decodeHtmlEntities((match[3] || match[4] || '').replace(/<[^>]+>/g, ' '))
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
    // Fall through to Wikipedia / HackerNews fallback
  }

  // Secondary fallback: Hacker News Algolia Search (great for dev/tech/AI topics)
  try {
    const hnRes = await fetch(
      `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(cleanQuery)}&hitsPerPage=4`,
      { signal: mergedSignal }
    );
    if (hnRes.ok) {
      const hnJson = (await hnRes.json()) as {
        hits?: Array<{ title?: string; url?: string; objectID?: string; points?: number; num_comments?: number }>;
      };
      const hnItems = (hnJson.hits || [])
        .filter((h) => h.title)
        .map((h) => ({
          title: h.title || 'HN Discussion',
          url: h.url || `https://news.ycombinator.com/item?id=${h.objectID || ''}`,
          snippet: `HackerNews discussion (${h.points ?? 0} pts, ${h.num_comments ?? 0} comments)`,
        }));
      if (hnItems.length > 0) {
        return hnItems;
      }
    }
  } catch {
    // Fall through to Wikipedia
  }

  // Tertiary fallback: Wikipedia OpenSearch JSON API
  try {
    const wikiRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
        cleanQuery
      )}&limit=4&namespace=0&format=json`,
      {
        signal: mergedSignal,
        headers: { 'User-Agent': 'FutureFuckAI-Agent/3.0' },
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

/* -------------------------------------------------------------------------- */
/* Deep Research Tool (Search + Automatic Parallel Full-Page Extraction)      */
/* -------------------------------------------------------------------------- */

export async function runDeepSearch(
  query: string,
  signal?: AbortSignal
): Promise<{ hits: WebSearchResultItem[]; pages: Array<{ url: string; content: string }> }> {
  const hits = await runLiveWebSearch(query, signal);
  if (hits.length === 0) return { hits: [], pages: [] };

  const topTargets = hits
    .map((h) => h.url)
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 2);

  const fetched = await Promise.all(topTargets.map((u) => fetchPublicUrlContext(u, signal, 4_200)));
  const pages = fetched
    .filter((p): p is { url: string; content: string; bytes: number } => p !== null)
    .map((p) => ({ url: p.url, content: p.content }));

  return { hits, pages };
}

function shouldAutoWebSearch(prompt: string, taskMode: SanitizedChatInput['taskMode']): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length < 6) return false;
  if (/https?:\/\/[^\s]+/i.test(trimmed)) return false;

  if (
    /\b(search\s+(online|web|google|internet|for)|deep\s+research|web\s*search|look\s*up|latest|newest|current|today|2025|2026|2027|release\s+notes|changelog|breaking\s+news|live\s+price|stock\s+price|crypto\s+price|weather\s+in|who\s+won|recent\s+|aaj\s+ka|taza\s+khabar|online\s+dhund|search\s+kar|internet\s+pe)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  if (
    taskMode === 'code' &&
    /\b(latest\s+version|deprecated|migration\s+guide|v\d+\.\d+|CVE-\d{4}-\d+)\b/i.test(trimmed)
  ) {
    return true;
  }

  return false;
}

function shouldAutoDeepResearch(prompt: string): boolean {
  return /\b(deep\s+research|full\s+research|investigate|compare\s+in\s+detail|complete\s+audit|detailed\s+report|verify\s+sources|sources\s+ke\s+sath)\b/i.test(
    prompt
  );
}

function extractSearchQuery(prompt: string): string {
  return prompt
    .replace(
      /^(please\s+|bhai\s+|bro\s+|can\s+you\s+|deep\s+research\s+|search\s+(the\s+)?web\s+(for\s+)?|look\s*up\s+|google\s+)/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/* -------------------------------------------------------------------------- */
/* Security / Recon / Registry Tools (CVE, DNS, StackOverflow, Packages)      */
/* -------------------------------------------------------------------------- */

export async function lookupCveRecord(cveId: string, signal?: AbortSignal): Promise<string | null> {
  const cleanId = cveId.trim().toUpperCase();
  if (!/^CVE-\d{4}-\d{4,7}$/.test(cleanId)) return null;

  const timeout = AbortSignal.timeout(4_500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    const res = await fetch(`https://cve.circl.lu/api/cve/${cleanId}`, {
      signal: mergedSignal,
      headers: { Accept: 'application/json', 'User-Agent': 'FutureFuckAI-Agent/3.0' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      id?: string;
      cvss?: number;
      summary?: string;
      Published?: string;
      references?: string[];
      cveMetadata?: { cveId?: string };
      containers?: {
        cna?: {
          descriptions?: Array<{ value?: string }>;
          metrics?: Array<{ cvssV3_1?: { baseScore?: number; baseSeverity?: string } }>;
        };
      };
    };

    const summary =
      data.summary ||
      data.containers?.cna?.descriptions?.[0]?.value ||
      'No detailed description published.';
    const cvssScore =
      data.cvss ??
      data.containers?.cna?.metrics?.[0]?.cvssV3_1?.baseScore ??
      'N/A';
    const severity = data.containers?.cna?.metrics?.[0]?.cvssV3_1?.baseSeverity || '';
    const refs = (data.references || []).slice(0, 3).join(', ');

    return `${cleanId} (CVSS: ${cvssScore}${severity ? ` ${severity}` : ''}) — ${summary.slice(0, 900)}${refs ? ` | Refs: ${refs}` : ''}`;
  } catch {
    return null;
  }
}

export async function lookupDnsRecords(domain: string): Promise<string | null> {
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0];

  if (
    !cleanDomain ||
    cleanDomain === 'localhost' ||
    cleanDomain.endsWith('.local') ||
    cleanDomain.endsWith('.internal') ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanDomain)
  ) {
    return null;
  }

  try {
    const [a4, mx, txt] = await Promise.all([
      dns.resolve4(cleanDomain).catch(() => [] as string[]),
      dns.resolveMx(cleanDomain).catch(() => [] as Array<{ exchange: string; priority: number }>),
      dns.resolveTxt(cleanDomain).catch(() => [] as string[][]),
    ]);

    if (a4.length === 0 && mx.length === 0 && txt.length === 0) return null;

    const parts: string[] = [];
    if (a4.length > 0) parts.push(`A: ${a4.slice(0, 5).join(', ')}`);
    if (mx.length > 0) {
      parts.push(
        `MX: ${mx
          .slice(0, 4)
          .map((m) => `${m.priority} ${m.exchange}`)
          .join(', ')}`
      );
    }
    if (txt.length > 0) {
      parts.push(
        `TXT: ${txt
          .slice(0, 4)
          .map((row) => row.join('').slice(0, 120))
          .join(' | ')}`
      );
    }
    return `DNS(${cleanDomain}) -> ${parts.join(' ; ')}`;
  } catch {
    return null;
  }
}

export async function searchStackOverflow(query: string, signal?: AbortSignal): Promise<string | null> {
  const cleanQuery = query.trim().slice(0, 180);
  if (!cleanQuery) return null;
  const timeout = AbortSignal.timeout(4_500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    const res = await fetch(
      `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(
        cleanQuery
      )}&site=stackoverflow&pagesize=4`,
      { signal: mergedSignal }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      items?: Array<{
        title?: string;
        link?: string;
        score?: number;
        is_answered?: boolean;
        tags?: string[];
      }>;
    };
    const items = json.items || [];
    if (items.length === 0) return null;
    return items
      .map(
        (it, idx) =>
          `${idx + 1}. ${decodeHtmlEntities(it.title || 'Question')} [score: ${it.score ?? 0}, answered: ${Boolean(
            it.is_answered
          )}, tags: ${(it.tags || []).slice(0, 4).join(', ')}]\n   URL: ${it.link || ''}`
      )
      .join('\n');
  } catch {
    return null;
  }
}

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
      };
      const deps = Object.keys(pkg.dependencies || {}).slice(0, 12).join(', ');
      return `npm:${pkg.name || cleanId}@${pkg.version || 'unknown'} — ${pkg.description || 'No description'}${
        deps ? ` | Deps: ${deps}` : ''
      }${pkg.homepage ? ` | Home: ${pkg.homepage}` : ''}`;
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
      return `pypi:${info.name || cleanId}==${info.version || 'unknown'} — ${info.summary || 'No summary'}${
        info.requires_python ? ` | Python: ${info.requires_python}` : ''
      }`;
    }

    if (ecosystem === 'github') {
      if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(cleanId)) return null;
      const [repoRes, relRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${cleanId}`, {
          signal: mergedSignal,
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'FutureFuckAI-Agent/3.0',
          },
        }),
        fetch(`https://api.github.com/repos/${cleanId}/releases/latest`, {
          signal: mergedSignal,
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'FutureFuckAI-Agent/3.0',
          },
        }).catch(() => null),
      ]);
      if (!repoRes.ok) return null;
      const repo = (await repoRes.json()) as {
        full_name?: string;
        description?: string;
        stargazers_count?: number;
        language?: string;
        default_branch?: string;
      };
      let releaseTag = '';
      if (relRes && relRes.ok) {
        const rel = (await relRes.json().catch(() => null)) as { tag_name?: string } | null;
        if (rel?.tag_name) releaseTag = ` | Latest release: ${rel.tag_name}`;
      }
      return `github:${repo.full_name || cleanId} (★ ${repo.stargazers_count ?? 0}, ${
        repo.language || 'multi'
      }) — ${repo.description || 'No description'} | Branch: ${repo.default_branch || 'main'}${releaseTag}`;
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

  for (const m of prompt.matchAll(/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)/gi)) {
    const cleaned = m[1].replace(/\.git$/i, '').replace(/\/+$/, '');
    pushTask('github', cleaned);
  }

  for (const m of prompt.matchAll(
    /\b(?:npm\s+(?:i|install|add)|pnpm\s+add|yarn\s+add|bun\s+add)\s+((?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*)/gi
  )) {
    pushTask('npm', m[1]);
  }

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
/* Safe Deterministic Precision Math & Crypto Utility Evaluator               */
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

function computeDigestUtility(arg: string): string {
  const trimmed = arg.trim();
  const sha256 = createHash('sha256').update(trimmed).digest('hex');
  const sha512 = createHash('sha512').update(trimmed).digest('hex');
  const b64 = Buffer.from(trimmed, 'utf8').toString('base64');
  return `SHA256=${sha256} | SHA512=${sha512.slice(0, 64)}... | Base64=${b64}`;
}

/* -------------------------------------------------------------------------- */
/* Dynamic On-Demand Agent Tool Executor (Multi-Hop ReAct Loop)               */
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

  if (tool === 'deep_search' || tool === 'research') {
    const { hits, pages } = await runDeepSearch(arg, signal);
    if (hits.length === 0) {
      return { ok: false, label: `deep_search("${arg}")`, output: 'No live search results found.' };
    }
    const hitLines = hits
      .map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet || 'N/A'}`)
      .join('\n');
    const pageBlocks = pages
      .map((p) => `[Extracted Page: ${p.url}]\n\`\`\`text\n${p.content}\n\`\`\``)
      .join('\n\n');
    return {
      ok: true,
      label: `deep_search("${arg}")`,
      output: `[Agent Tool Output — deep_search("${arg}")]:\n${hitLines}${
        pageBlocks ? `\n\n${pageBlocks}` : ''
      }`,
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

  if (tool === 'cve') {
    const cveSummary = await lookupCveRecord(arg, signal);
    if (!cveSummary) {
      return {
        ok: false,
        label: `cve("${arg}")`,
        output: `No CVE data returned for "${arg}". Verify CVE-YYYY-NNNN format.`,
      };
    }
    return {
      ok: true,
      label: `cve("${arg}")`,
      output: `[Agent Tool Output — cve_lookup]: ${cveSummary}`,
    };
  }

  if (tool === 'dns') {
    const dnsSummary = await lookupDnsRecords(arg);
    if (!dnsSummary) {
      return {
        ok: false,
        label: `dns("${arg}")`,
        output: `No public DNS records returned for "${arg}".`,
      };
    }
    return {
      ok: true,
      label: `dns("${arg}")`,
      output: `[Agent Tool Output — dns_lookup]: ${dnsSummary}`,
    };
  }

  if (tool === 'so' || tool === 'stackoverflow') {
    const soSummary = await searchStackOverflow(arg, signal);
    if (!soSummary) {
      return {
        ok: false,
        label: `stackoverflow("${arg}")`,
        output: `No StackOverflow threads matched "${arg}".`,
      };
    }
    return {
      ok: true,
      label: `stackoverflow("${arg}")`,
      output: `[Agent Tool Output — stackoverflow("${arg}")]:\n${soSummary}`,
    };
  }

  if (tool === 'hash' || tool === 'digest') {
    return {
      ok: true,
      label: `hash("${arg.slice(0, 24)}")`,
      output: `[Agent Tool Output — crypto_hash]: ${computeDigestUtility(arg)}`,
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
    latestUserMsg.length > 160;

  const toolSections: string[] = [];

  if (isComplexTask) {
    onThought?.(
      `▸ [Agent Phase 1 — Strategy] Mode: ${input.taskMode.toUpperCase()} (${input.thinkingMode.toUpperCase()}) · Multi-Hop ReAct Tools + System Rule Lock Active.\n`
    );
  }

  const rawUrls = latestUserMsg.match(/https?:\/\/[^\s<>)"'`]+/gi) || [];
  const uniqueUrls = [...new Set(rawUrls)].slice(0, 3);
  const cveIds = [...new Set((latestUserMsg.match(/\bCVE-\d{4}-\d{4,7}\b/gi) || []).map((c) => c.toUpperCase()))].slice(
    0,
    2
  );
  const runSearch = shouldAutoWebSearch(latestUserMsg, input.taskMode);
  const runDeep = runSearch && shouldAutoDeepResearch(latestUserMsg);
  const searchQuery = runSearch ? extractSearchQuery(latestUserMsg) : '';

  const [fetchedUrls, deepOrSearch, pkgInfos, cveResults] = await Promise.all([
    uniqueUrls.length > 0
      ? (async () => {
          onThought?.(`▸ [Agent Tool: web_fetch] Inspecting ${uniqueUrls.length} live URL(s)...\n`);
          return Promise.all(uniqueUrls.map((u) => fetchPublicUrlContext(u, signal)));
        })()
      : Promise.resolve([]),
    runSearch && searchQuery
      ? (async () => {
          onThought?.(
            runDeep
              ? `▸ [Agent Tool: deep_search] Running live search + full-page extraction for "${searchQuery}"...\n`
              : `▸ [Agent Tool: web_search] Searching live web for "${searchQuery}"...\n`
          );
          if (runDeep) {
            return runDeepSearch(searchQuery, signal);
          }
          const hits = await runLiveWebSearch(searchQuery, signal);
          return { hits, pages: [] as Array<{ url: string; content: string }> };
        })()
      : Promise.resolve({ hits: [] as WebSearchResultItem[], pages: [] as Array<{ url: string; content: string }> }),
    detectAndLookupPackages(latestUserMsg, signal),
    cveIds.length > 0
      ? (async () => {
          onThought?.(`▸ [Agent Tool: cve_lookup] Fetching official CVE records for ${cveIds.join(', ')}...\n`);
          return Promise.all(cveIds.map((id) => lookupCveRecord(id, signal)));
        })()
      : Promise.resolve([]),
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

  if (deepOrSearch.hits.length > 0) {
    onThought?.(
      `▸ [Agent Tool: ${runDeep ? 'deep_search' : 'web_search'}] Grounded ${deepOrSearch.hits.length} results${
        deepOrSearch.pages.length > 0 ? ` + ${deepOrSearch.pages.length} full pages` : ''
      }.\n`
    );
    const formatted = deepOrSearch.hits
      .map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet || 'N/A'}`)
      .join('\n');
    const pagesBlock = deepOrSearch.pages
      .map((p) => `[Extracted Page: ${p.url}]\n\`\`\`text\n${p.content}\n\`\`\``)
      .join('\n\n');
    toolSections.push(
      `[Agent Tool Output — ${runDeep ? 'deep_search' : 'web_search'}("${searchQuery}")]:\n${formatted}${
        pagesBlock ? `\n\n${pagesBlock}` : ''
      }`
    );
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

  const validCves = cveResults.filter((c): c is string => Boolean(c));
  if (validCves.length > 0) {
    toolSections.push(`[Agent Tool Output — CVE Vulnerability Records]:\n${validCves.join('\n')}`);
  }

  const mathCheck = extractMathQueryResult(latestUserMsg);
  if (mathCheck) {
    onThought?.(
      `▸ [Agent Tool: precision_compute] Verified ${mathCheck.expression} = ${mathCheck.result}\n`
    );
    toolSections.push(
      `[Agent Tool Output — precision_compute]: Verified exact result for "${mathCheck.expression}" is ${mathCheck.result}.`
    );
  }

  if (isComplexTask || runSearch || cveIds.length > 0) {
    toolSections.push(`[Agent Runtime Context]: Current UTC Date/Time is ${new Date().toUTCString()}.`);
  }

  return {
    isComplexTask,
    toolContextBlock: toolSections.join('\n\n'),
  };
}
