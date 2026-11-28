<div align="center">
  <img src="public/banner.svg" alt="Future Fuck AI Banner" width="100%" />

  <br /><br />

  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-1989CE?style=for-the-badge" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-0A0A0B?style=for-the-badge&logo=node.js&logoColor=60A5FA" alt="Node 22+" />
  <img src="https://img.shields.io/badge/React-19-0A0A0B?style=for-the-badge&logo=react&logoColor=60A5FA" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-0A0A0B?style=for-the-badge&logo=typescript&logoColor=60A5FA" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Deploy-Vercel%20%2B%20Render-1989CE?style=for-the-badge" alt="Vercel + Render Ready" />

  <p align="center">
    <strong>Zero-fluff, open-source, unfiltered AI workspace with multi-model auto-routing, Refusal-Shield failover, deep reasoning traces, public share links, and production-grade abuse protection.</strong>
  </p>
</div>

---

## Highlights

| Capability | Description |
| :--- | :--- |
| **Refusal-Shield Auto-Router** | Automatically balances requests across the Future Fuck open-weight model pool (`Future Fuck 1.0 Uncensored`, `Future Fuck Code`, `Future Fuck Reasoner`, `Future Fuck Apex`, `Future Fuck Flash`). Automatically detects coding or prompt-engineering intent on demand and fails over silently before flushing refusals. |
| **Zero Provider Leakage** | Upstream inference providers and model IDs never appear in client bundles, DOM, or public API responses—everything runs under unified Future Fuck branding. |
| **Deep Reasoning Studio** | Toggle between **Auto Free** and **Deep Thinking** modes with collapsible thought traces, unfiltered focus presets (**Raw Unfiltered**, **Red-Team**, **Systems**, **First-Principles**, **Unbound Prose**), and code blocks with line wrapping and file saving. |
| **Telegram Bot Admin Panel** | Manage live server stats, maintenance mode, daily Q&A quotas, site announcement banners, global route overrides, cooldown resets, and user/IP bans directly from a private Telegram DM (`/admin`). |
| **Public View-Only Share Links** | One-click **Share** button publishes an immutable read-only snapshot to Cloud Firestore (`/sharedThreads/{shareId}`) with high-entropy capability URLs (`/?share=...`) and instant link revocation. |
| **High-Traffic & Abuse Hardening** | Sliding-window IP rate limiters, per-IP & global concurrent SSE caps, strict CORS origin allowlisting, RS256 Firebase token verification, HMAC-bound daily quota cookies, and 15-second SSE keepalive heartbeats. |

---

## Architecture

```text
  ┌───────────────────────────┐         HTTPS + SSE         ┌──────────────────────────────────┐
  │   Vercel Frontend SPA     │ ──────────────────────────► │   Render Backend (Node 22)       │
  │   React 19 · Tailwind v4  │                             │   Express · Trust Proxy · CORS   │
  └─────────────┬─────────────┘                             └────────────────┬─────────────────┘
                │                                                            │
                │ Firebase Auth + Firestore                                  ▼
                │ (Threads, Prompts, /sharedThreads)        ┌──────────────────────────────────┐
                ▼                                           │   Security & Quota Middleware    │
  ┌───────────────────────────┐                             │   • RS256 Bearer Verification    │
  │   Cloud Firestore         │                             │   • HMAC Cookie + IP Quota (2/d) │
  │   Eight-Pillars Ruleset   │                             │   • Flood & SSE Concurrency Cap  │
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
- **Firebase project** configured in `firebase-applet-config.json`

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

Configure these secrets in `.env` locally or in your **Render** / **Vercel** dashboards:

| Variable | Where | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `OPENROUTER_API_KEY` | Backend (Render) | Recommended | Powers free unfiltered & deep reasoning open-source models |
| `GROQ_API_KEY` | Backend (Render) | Recommended | Powers ultra-fast Future Fuck Flash, Logic & Instant routes |
| `GEMINI_API_KEY` | Backend (Render) | Optional | Continuity & multimodal image-attachment fallback route |
| `QUOTA_SIGNING_SECRET` | Backend (Render) | Production | Random 64-char secret for HMAC-signing guest visitor cookies |
| `FRONTEND_URL` | Backend (Render) | Production | Exact Vercel origin allowlist for strict CORS enforcement |
| `VITE_API_BASE_URL` | Frontend (Vercel) | Production | Your live Render backend URL (e.g. `https://api.yourdomain.com`) |

---

## Production Split Deployment (Vercel + Render)

Pre-configured deployment manifests (`vercel.json`, `render.yaml`, `.nvmrc`) are included out of the box.

1. **Backend on Render**: Deploy using `render.yaml` (`npm ci --omit=dev` -> `npm start`, health check `/api/health`) and add your backend secrets.
2. **Frontend on Vercel**: Import the repo with `VITE_API_BASE_URL` set to your Render URL (`npm run build` -> `dist`).
3. **CORS & Auth Lock-Down**: Set `FRONTEND_URL` on Render to your live Vercel URL and add your Vercel hostname to **Firebase Console -> Authentication -> Settings -> Authorized domains**.

Full step-by-step instructions and `curl` verification commands are available in **[DEPLOYMENT.md](DEPLOYMENT.md)**.

---

## Security & Verification

```bash
# Type-check & production Vite bundle
npm run lint
npm run build

# Validate hardened Firestore security rules
npx eslint firestore.rules
```

---

## License

Released under the **[MIT License](LICENSE)** — open-source, self-hostable, and community-extensible.
