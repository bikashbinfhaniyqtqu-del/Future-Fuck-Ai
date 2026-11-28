<div align="center">
  <img src="public/banner.svg" alt="Future Fuck AI Banner" width="100%" />

  <br /><br />

  <img src="https://img.shields.io/badge/Lead%20Developer-Bikash%20Bindhani-1989CE?style=for-the-badge" alt="Lead Developer Bikash Bindhani" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-0A0A0B?style=for-the-badge" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-0A0A0B?style=for-the-badge&logo=node.js&logoColor=60A5FA" alt="Node 22+" />
  <img src="https://img.shields.io/badge/React-19-0A0A0B?style=for-the-badge&logo=react&logoColor=60A5FA" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-0A0A0B?style=for-the-badge&logo=typescript&logoColor=60A5FA" alt="TypeScript" />

  <br /><br />

  <p align="center">
    <strong>Zero-fluff, open-source, unfiltered AI workspace with multi-model auto-routing, Refusal-Shield failover, deep reasoning traces, public share links, and production-grade abuse protection.</strong>
  </p>
  <p align="center">
    <sub>Architected &amp; Engineered by <strong>Bikash Bindhani</strong></sub>
  </p>
</div>

---

## Highlights

| Capability | Description |
| :--- | :--- |
| **Refusal-Shield Auto-Router** | Automatically balances requests across the Future Fuck open-weight model pool (`Future Fuck 1.0 Uncensored`, `Future Fuck Code`, `Future Fuck Reasoner`, `Future Fuck Apex`, `Future Fuck Flash`). Detects coding and prompt-engineering intent on demand and fails over silently before flushing refusals. |
| **Zero Provider Leakage** | Upstream inference providers and internal model IDs never appear in client bundles, DOM, or public API responses—everything runs under unified Future Fuck branding. |
| **Deep Reasoning Studio** | Toggle between **Auto Free** and **Deep Thinking** modes with collapsible thought traces, unfiltered focus presets (**Raw Unfiltered**, **Red-Team**, **Systems**, **First-Principles**, **Unbound Prose**), and code blocks with line wrapping and file saving. |
| **Telegram Bot Admin Panel** | Manage live server stats, maintenance mode, daily Q&A quotas, site announcement banners, global route overrides, cooldown resets, and user/IP bans directly from a private Telegram DM (`/admin`). |
| **Public View-Only Share Links** | One-click **Share** button publishes an immutable read-only snapshot with high-entropy capability URLs (`/?share=...`) and instant link revocation. |
| **High-Traffic & Abuse Hardening** | Sliding-window IP rate limiters, per-IP & global concurrent SSE caps, strict CORS origin allowlisting, RS256 token verification, HMAC-bound daily quota cookies, and 15-second SSE keepalive heartbeats. |

---

## Architecture

```text
  ┌───────────────────────────┐         HTTPS + SSE         ┌──────────────────────────────────┐
  │   Frontend SPA            │ ──────────────────────────► │   Backend API (Node 22)          │
  │   React 19 · Tailwind v4  │                             │   Express · Trust Proxy · CORS   │
  └─────────────┬─────────────┘                             └────────────────┬─────────────────┘
                │                                                            │
                │ Auth + Persistent Workspace Sync                           ▼
                │ (Threads, Prompts, /sharedThreads)        ┌──────────────────────────────────┐
                ▼                                           │   Security & Quota Middleware    │
  ┌───────────────────────────┐                             │   • RS256 Bearer Verification    │
  │   Cloud Data Store        │                             │   • HMAC Cookie + IP Quota (2/d) │
  │   Hardened Security Rules │                             │   • Flood & SSE Concurrency Cap  │
  └───────────────────────────┘                             └────────────────┬─────────────────┘
                                                                             │
                                                                             ▼
                                                            ┌──────────────────────────────────┐
                                                            │   Uncensored Auto-Router         │
                                                            │   • Refusal-Shield Buffer        │
                                                            │   • Circuit-Breaker Cooldowns    │
                                                            │   • Multi-Model Failover Pool    │
                                                            └──────────────────────────────────┘
```

---

## Quick Start (Local Development)

### 1. Prerequisites
- **Node.js `>= 22.12.0`** (uses Node 22 native TypeScript type-stripping in production)
- **Cloud project config** initialized in `firebase-applet-config.json`

### 2. Install & Run

```bash
git clone <your-repo-url>
cd future-fuck-ai
npm install
cp .env.example .env
npm run dev
```

Open **`http://localhost:3000`** in your browser.

---

## Environment Variables

Configure these secrets in `.env` locally or in your private production host dashboards:

| Variable | Scope | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `OPENROUTER_API_KEY` | Backend | Recommended | Powers free unfiltered & deep reasoning open-source models |
| `GROQ_API_KEY` | Backend | Recommended | Powers ultra-fast Future Fuck Flash, Logic & Instant routes |
| `GEMINI_API_KEY` | Backend | Optional | Continuity & multimodal image-attachment fallback route |
| `QUOTA_SIGNING_SECRET` | Backend | Production | Random 64-char secret for HMAC-signing guest visitor cookies |
| `FRONTEND_URL` | Backend | Production | Exact frontend origin allowlist for strict CORS enforcement |
| `VITE_API_BASE_URL` | Frontend | Production | Private backend API endpoint URL |

---

## Security & Verification

```bash
# Type-check & production Vite bundle
npm run lint
npm run build

# Validate hardened security rules
npx eslint firestore.rules
```

---

## Author & Maintainer

<div align="center">
  <h3>Bikash Bindhani</h3>
  <p>Lead Architect &amp; Creator of <strong>Future Fuck AI</strong></p>
</div>

---

## License

Released under the **[MIT License](LICENSE)** — open-source, self-hostable, and community-extensible.

