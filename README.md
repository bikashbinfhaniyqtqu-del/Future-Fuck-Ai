<div align="center">
  <img src="public/banner.svg" alt="Future Fuck AI Banner" width="100%" />

  <br /><br />

  <img src="https://img.shields.io/badge/Lead%20Developer-Bikash%20Bindhani-1989CE?style=for-the-badge" alt="Lead Developer Bikash Bindhani" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-Proprietary%20%7C%20All%20Rights%20Reserved-0A0A0B?style=for-the-badge" alt="Proprietary All Rights Reserved" />
  </a>
  <a href="mailto:bindhanibikash71@gmail.com?subject=Future%20Fuck%20AI%20-%20Cloning%20%26%20License%20Permission%20Request">
    <img src="https://img.shields.io/badge/Permission-bindhanibikash71%40gmail.com-1989CE?style=for-the-badge" alt="Request Permission via Email" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-0A0A0B?style=for-the-badge&logo=node.js&logoColor=60A5FA" alt="Node 22+" />
  <img src="https://img.shields.io/badge/React-19-0A0A0B?style=for-the-badge&logo=react&logoColor=60A5FA" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-0A0A0B?style=for-the-badge&logo=typescript&logoColor=60A5FA" alt="TypeScript" />

  <br /><br />

  <p align="center">
    <strong>Zero-fluff, proprietary, unfiltered AI workspace with multi-model auto-routing, Refusal-Shield failover, deep reasoning traces, public share links, and production-grade anti-clone &amp; abuse protection.</strong>
  </p>
  <p align="center">
    <sub>Architected &amp; Owned by <strong>Bikash Bindhani</strong> · Permission required to clone: <a href="mailto:bindhanibikash71@gmail.com">bindhanibikash71@gmail.com</a></sub>
  </p>
</div>

---

> **Strict No-Cloning Policy:** This software, UI, and architecture are proprietary property of **Bikash Bindhani**. Cloning, forking, mirroring, scraping, or redeploying without **prior written permission** is strictly prohibited. To request authorization, email **[`bindhanibikash71@gmail.com`](mailto:bindhanibikash71@gmail.com)**.

---

## Highlights

| Capability | Description |
| :--- | :--- |
| **Refusal-Shield Auto-Router** | Automatically balances requests across the Future Fuck model pool (`Future Fuck 1.0 Uncensored`, `Future Fuck Code`, `Future Fuck Reasoner`, `Future Fuck Apex`, `Future Fuck Flash`). Detects coding and prompt-engineering intent on demand and fails over silently before flushing refusals. |
| **Zero Provider Leakage** | Upstream inference providers and internal model IDs never appear in client bundles, DOM, or public API responses—everything runs under unified Future Fuck branding. |
| **Deep Reasoning Studio** | Toggle between **Auto Free** and **Deep Thinking** modes with collapsible thought traces, unfiltered focus presets (**Raw Unfiltered**, **Red-Team**, **Systems**, **First-Principles**, **Unbound Prose**), and code blocks with line wrapping and file saving. |
| **Telegram Bot Admin Panel** | Manage live server stats, maintenance mode, daily Q&A quotas, site announcement banners, global route overrides, cooldown resets, and user/IP bans directly from a private Telegram DM (`/admin`). |
| **Anti-Clone & Domain Lock** | Enforces strict domain allowlisting (`VITE_ALLOWED_HOSTS`), CORS origin locks (`FRONTEND_URL`), anti-mirroring User-Agent blocking, zero source-map emission, and non-cacheable headers. |
| **High-Traffic & Abuse Hardening** | Sliding-window IP rate limiters, per-IP & global concurrent SSE caps, RS256 token verification, HMAC-bound daily quota cookies, and 15-second SSE keepalive heartbeats. |

---

## Architecture

```text
  ┌───────────────────────────┐         HTTPS + SSE         ┌──────────────────────────────────┐
  │   Frontend SPA            │ ──────────────────────────► │   Backend API (Node 22)          │
  │   React 19 · Domain Lock  │                             │   Express · Trust Proxy · CORS   │
  └─────────────┬─────────────┘                             └────────────────┬─────────────────┘
                │                                                            │
                │ Auth + Persistent Workspace Sync                           ▼
                │ (Threads, Prompts, /sharedThreads)        ┌──────────────────────────────────┐
                ▼                                           │   Security & Anti-Clone Guard    │
  ┌───────────────────────────┐                             │   • RS256 Bearer Verification    │
  │   Cloud Data Store        │                             │   • HMAC Cookie + IP Quota (2/d) │
  │   Hardened Security Rules │                             │   • Origin Lock & Bot Blocker    │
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

## Authorized Environment Variables

Only authorized deployments approved by **Bikash Bindhani** (`bindhanibikash71@gmail.com`) may configure and operate these runtime variables:

| Variable | Scope | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `OPENROUTER_API_KEY` | Backend | Recommended | Powers unfiltered & deep reasoning model routes |
| `GROQ_API_KEY` | Backend | Recommended | Powers ultra-fast Future Fuck Flash, Logic & Instant routes |
| `GEMINI_API_KEY` | Backend | Optional | Continuity & multimodal image-attachment fallback route |
| `QUOTA_SIGNING_SECRET` | Backend | Production | Random 64-char secret for HMAC-signing guest visitor cookies |
| `FRONTEND_URL` | Backend | Production | Exact authorized frontend origin allowlist for strict CORS enforcement |
| `VITE_API_BASE_URL` | Frontend | Production | Private backend API endpoint URL |
| `VITE_ALLOWED_HOSTS` | Frontend | Production | Comma-separated authorized hostnames (blocks unauthorized UI clones) |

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

## Owner & Lead Developer

<div align="center">
  <h3>Bikash Bindhani</h3>
  <p>Lead Architect, Creator &amp; Exclusive Owner of <strong>Future Fuck AI</strong></p>
  <p>Permission &amp; Licensing Inquiries: <a href="mailto:bindhanibikash71@gmail.com"><strong>bindhanibikash71@gmail.com</strong></a></p>
</div>

---

## License & Cloning Policy

**All Rights Reserved — Proprietary Software.** See [LICENSE](LICENSE).

No cloning, forking, mirroring, or redistribution is permitted without prior written permission from **[`bindhanibikash71@gmail.com`](mailto:bindhanibikash71@gmail.com)**.
