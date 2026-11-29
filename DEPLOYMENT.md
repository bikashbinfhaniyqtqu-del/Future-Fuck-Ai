# Production Deployment Guide — Uncensored AI

This application is architected for a split production deployment:
- **Backend API (Node 22 + Express)**: Hosted on **Render** (`render.yaml`)
- **Frontend SPA (React + Vite)**: Hosted on **Vercel** (`vercel.json`)
- **Auth & Persistence**: **Firebase Authentication (Google Sign-In)** + **Cloud Firestore**

---

## 1. Deploy Backend on Render (Free Tier)

1. Push this repository to a **Private** GitHub/GitLab repo.
2. In the **Render Dashboard**, click **New + -> Web Service** (or **Blueprint** using `render.yaml`).
3. Configure the service:
   - **Root Directory**: `backend`
   - **Runtime**: `Node` (Node 22.20.0 is pinned via `backend/.nvmrc` and `render.yaml`)
   - **Instance Type**: `Free`
   - **Build Command**: `npm install --omit=dev`
   - **Start Command**: `npm start` (executes `node server.ts`)
   - **Health Check Path**: `/api/health`
4. Add the following **Environment Variables** in Render:
   - `NODE_ENV` = `production`
   - `GROQ_API_KEY` = your Groq API key
   - `OPENROUTER_API_KEY` = your OpenRouter API key
   - `GEMINI_API_KEY` = optional multimodal/continuity fallback key
   - `QUOTA_SIGNING_SECRET` = any random 64-character secret string (auto-generated if using `render.yaml`)
   - `TELEGRAM_BOT_TOKEN` = your bot token from `@BotFather` (optional, enables Telegram Admin Panel)
   - `TELEGRAM_ADMIN_IDS` = your numeric Telegram User ID from `@userinfobot` (comma-separated for multiple admins)
   - `TELEGRAM_WEBHOOK_SECRET` = random secret string (auto-generated if using `render.yaml`)
   - `FRONTEND_URL` = leave blank until Vercel is deployed, then set to your exact Vercel domain (e.g. `https://uncensored-ai.vercel.app`)
5. Deploy and copy your live Render service URL (e.g. `https://uncensored-ai-backend.onrender.com`).

> **Telegram Admin Panel**: Render automatically provides `RENDER_EXTERNAL_URL` in production, so once `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ADMIN_IDS` are set, your bot automatically registers `/api/telegram/webhook` with secret-token verification. Send `/admin` to your bot in a private DM to manage live stats, maintenance mode, daily Q&A limits, announcement banners, global model overrides, cooldowns, and bans.

---

## 2. Deploy Frontend on Vercel

1. In the **Vercel Dashboard**, click **Add New -> Project** and import the same repository.
2. Vercel will automatically pick up `vercel.json`:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add the following **Environment Variables** in Vercel:
   - `VITE_API_BASE_URL` = your Render backend URL without a trailing slash (e.g. `https://uncensored-ai-backend.onrender.com`)
   - `VITE_ALLOWED_HOSTS` = your exact Vercel hostname (e.g. `uncensored-ai.vercel.app`) to block unauthorized UI clones on third-party domains
4. Click **Deploy** and copy your live Vercel URL (e.g. `https://uncensored-ai.vercel.app`).

---

## 3. Lock Down Backend CORS on Render

Once your Vercel URL is live:
1. Go back to **Render -> Environment**.
2. Set `FRONTEND_URL` to your exact Vercel domain (comma-separated if you also attach a custom domain):
   ```
   https://uncensored-ai.vercel.app,https://yourdomain.com
   ```
3. Save & redeploy Render. Once `FRONTEND_URL` is set in production, all other third-party origins are rejected with `403`.

---

## 4. Enable Google Sign-In on Your Vercel Domain (Firebase)

1. Open the [Firebase Console](https://console.firebase.google.com/) and select project **`isometric-garage-58gvj`**.
2. Go to **Authentication -> Settings -> Authorized domains**.
3. Click **Add domain** and add your Vercel hostname (e.g. `uncensored-ai.vercel.app` and any custom domain).
4. Review `firestore.rules` before sharing broadly and re-deploy rules whenever modified:
   ```bash
   npx eslint firestore.rules
   ```

---

## 5. Production Verification Checklist

Run these checks after deploying both services:

```bash
# 1. Backend Health Check
curl -i https://your-backend.onrender.com/api/health

# 2. Quota & Active Route Count (should return limit: 2, remaining: 2)
curl -i https://your-backend.onrender.com/api/quota

# 3. Verify CORS allows your Vercel origin and blocks unauthorized origins
curl -i -X OPTIONS https://your-backend.onrender.com/api/chat/stream \
  -H "Origin: https://your-app.vercel.app" \
  -H "Access-Control-Request-Method: POST"
```
