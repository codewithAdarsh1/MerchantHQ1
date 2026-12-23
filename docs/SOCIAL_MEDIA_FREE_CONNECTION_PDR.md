# MerchantHQ Product Design & Requirements (PDR)
## Zero-Cost ($0/Month) Social Media Connection & Publishing Architecture

**Document Status:** Proposed Architecture & Implementation Plan  
**Target Codebase:** MerchantHQ (`server.ts`, `server/store.ts`, `src/pages/Campaigns.tsx`, `src/pages/Settings.tsx`, `src/pages/Automations.tsx`, `src/components/ConnectedToolsPopup.tsx`)  
**Goal:** Enable SMB merchants to connect social media accounts, auto-publish AI-generated campaign posters/captions, and capture inbound customer inquiries **at $0/month in third-party SaaS/API middleware fees**.

---

## 1. Executive Summary & Core Principle

Commercial social-media aggregators (Ayrshare, Buffer, Hootsuite, Sprout Social, Zapier) charge $29–$299+/month per workspace or per connected profile. To keep MerchantHQ free or ultra-low-cost for small merchants, social connectivity should follow a **Three-Tier Zero-Cost Strategy**:

1. **Tier 1 — Zero-Setup Browser & Deep-Link Sharing ($0, Zero App Review, Works Today):**  
   Uses W3C **Web Share API (`navigator.share` with image `File`)**, client-side SVG-to-PNG rasterization, and official platform Share Intents (`wa.me`, Facebook Sharer, X/Twitter Intent, LinkedIn Share Offsite).
2. **Tier 2 — Direct Free Official APIs ($0, No Middleware Fees):**  
   Direct merchant OAuth 2.0 / Bot integrations inside `server.ts` using **free developer tiers** from **Meta Graph API (Facebook Pages + Instagram Business/Creator + Threads)**, **Telegram Bot API**, **LinkedIn Share API**, **YouTube Data API v3**, and **Bluesky / Mastodon**.
3. **Tier 3 — Self-Hosted / Free-Window Messaging ($0 Messaging Fees):**  
   Retain MerchantHQ's existing **Evolution API** QR integration for WhatsApp (`wa.me` + Baileys-based instance) alongside **Instagram DM & Facebook Messenger** webhooks (free under Meta's 24-hour customer-initiated service reply window).

---

## 2. Channel-by-Channel Free Connection Matrix

| Platform | Recommended Free Method | Monthly API Cost | Capabilities Supported | Requirements / Catch |
| :--- | :--- | :--- | :--- | :--- |
| **WhatsApp** | **Evolution API** (already integrated) + `wa.me` intent | **$0** (self-hosted) | Send posters, captions, eSewa/Khalti QRs, AI order intake | Meta Cloud API is free only for 24h customer-initiated service replies; Evolution API avoids per-template fees |
| **Telegram** | **Telegram Bot API** (`@BotFather`) | **$0** (unlimited) | Auto-publish PNG posters + captions to Channels/Groups, take orders via DM | **Fastest API to ship:** Zero app review, instant bot token, works locally & in production |
| **Facebook Pages** | **Meta Graph API** (`pages_manage_posts`, `pages_read_engagement`) | **$0** | Publish poster image + caption, schedule posts, read page comments/Messenger | Requires free Meta Developer App + App Review (`pages_manage_posts`) for non-admin merchants |
| **Instagram** | **Meta Instagram Graph API** (`instagram_content_publish`, `instagram_basic`) | **$0** | Publish feed images/carousels/Reels + captions, reply to DMs/comments | Account must be converted to a **free Business or Creator** account and linked to a Facebook Page; **must receive JPEG/PNG over public HTTPS** (SVG rejected) |
| **Threads** | **Meta Threads API** (`threads_basic`, `threads_content_publish`) | **$0** | Publish text + image posts + replies | Free Meta Developer app; requires HTTPS public image URL |
| **LinkedIn** | **LinkedIn OAuth2 + Share on LinkedIn** (`w_member_social`) | **$0** | Publish image + commentary to personal profile (or Company Page with Community Management product) | `Share on LinkedIn` product self-approves immediately in LinkedIn Developer Portal |
| **YouTube / Shorts** | **YouTube Data API v3** (`youtube.upload`) | **$0** (10,000 units/day) | Upload promo short clips + titles/descriptions | Daily quota allows ~6 video uploads/day/app free; quota increase application is free |
| **Bluesky / Mastodon** | **AT Protocol / ActivityPub** | **$0** | Publish posters + captions, read mentions | Bluesky App Passwords or OAuth; zero review barriers |
| **X (Twitter)** | **Web Intent (`twitter.com/intent/tweet`)** + optional **BYO User Key** | **$0** | Pre-filled compose link ($0 unlimited) | Official X Free API tier caps app-wide writes (~500/mo total across all users) and blocks media reads; Basic tier is $200/mo — **do not rely on shared app quota** |

---

## 3. Critical Technical Blocker in Current Codebase & Fix

### Problem: SVG Posters Cannot Be Published Directly via Social APIs
Currently in `server.ts` (`/api/v1/posters/generate` & `GET /api/v1/posters/:posterId/image`), AI-generated campaign posters store `svg_markup` and serve `Content-Type: image/svg+xml`.
- **Instagram Graph API**, **Facebook Graph API**, **LinkedIn Assets API**, and **Telegram `sendPhoto`** only accept raster images (**JPEG or PNG**) and reject `image/svg+xml`.
- Furthermore, Instagram's `/media` container endpoint requires a **publicly reachable `https://` URL** (localhost URLs fail because Meta's servers fetch the image directly).

### Solution Architecture
1. **Server-Side Raster Endpoint (`GET /api/v1/posters/:posterId/image.png`)**:
   - Install a zero-cost pure-native or WASM SVG-to-PNG renderer such as `@resvg/resvg-js` (runs in-process in Node.js with zero external API cost).
   - For seeded static assets (`/src/assets/images/*.jpg`), serve/redirect to the `.jpg` file directly.
   - For generated SVG posters (`poster.svg_markup`), render a crisp `1200x1500` (4:5 Instagram/Facebook portrait ratio) PNG buffer, cache it in `/data/poster-cache/<posterId>.png` (or in memory/object storage), and serve it with `Content-Type: image/png` and `Cache-Control: public, max-age=86400`.
2. **Public HTTPS Origin Resolution**:
   - Reuse the origin resolution pattern (`resolveRequestOrigin(req)` / `APP_URL` when deployed on Cloud Run or custom HTTPS domain).
   - When running on `http://localhost:3000` in local dev, warn merchants clearly in the UI that direct Instagram/Facebook image fetch requires a public HTTPS tunnel (e.g., Cloud Run `APP_URL`, Cloudflare Tunnel `cloudflared` free tier, or ngrok free tier), while **Telegram Bot (`multipart/form-data` binary upload)** and **Browser Share/Download** work even from localhost!

---

## 4. Proposed Architecture & Data Model

### 4.1 Store Schema Additions (`server/store.ts`)

Add three tenant-scoped maps/collections to `merchanthq-store.json` (and PostgreSQL/Firestore if migrated later):

```ts
export type SocialPlatform =
  | "facebook_page"
  | "instagram"
  | "telegram"
  | "linkedin"
  | "threads"
  | "youtube"
  | "bluesky";

export interface SocialAccountRecord {
  id: string;
  tenant_id: string;
  platform: SocialPlatform;
  account_name: string;         // e.g. "Sita Organics" or "@sitaorganics"
  external_account_id: string;  // Meta Page ID, IG Business Account ID, Telegram Chat ID, LinkedIn URN
  avatar_url?: string | null;
  // Stored encrypted at rest using AES-256-GCM (TOKEN_ENCRYPTION_KEY env var)
  encrypted_access_token: string;
  encrypted_refresh_token?: string | null;
  token_expires_at?: string | null;
  scopes: string[];
  status: "connected" | "expired" | "error";
  last_error?: string | null;
  connected_at: string;
  updated_at: string;
}

export interface SocialPostJobRecord {
  id: string;
  tenant_id: string;
  poster_id: string;
  social_account_id: string;
  platform: SocialPlatform;
  caption: string;
  image_png_url: string;
  scheduled_for: string | null; // null = publish immediately
  status: "queued" | "publishing" | "published" | "failed";
  external_post_id?: string | null;
  external_permalink?: string | null;
  error_message?: string | null;
  created_at: string;
  published_at?: string | null;
}
```

### 4.2 Security & Token Lifecycle Requirements
- **Encryption at Rest:** Never store plaintext OAuth tokens or Telegram bot tokens in `data/merchanthq-store.json`. Encrypt with Node's built-in `crypto.createCipheriv("aes-256-gcm", key, iv)` using `process.env.TOKEN_ENCRYPTION_KEY`.
- **OAuth CSRF `state` Parameter:** Generate a signed/random one-time `state` bound to `tenant.id` with a 10-minute TTL in memory before redirecting to Meta/LinkedIn/Google OAuth endpoints.
- **Dynamic Redirect URI:** Resolve OAuth callback URLs via `resolveRequestOrigin(req)` (ignoring `.env.example` placeholder `"MY_APP_URL"`) so AI Studio Cloud Run URLs and local dev work identically.
- **Webhook Verification:**
  - Meta (`GET/POST /api/v1/webhooks/meta`): Verify `hub.verify_token` on `GET` handshake and `X-Hub-Signature-256` HMAC-SHA256 using `META_APP_SECRET` on every `POST`.
  - Telegram (`POST /api/v1/webhooks/telegram/:tenantId`): Verify `X-Telegram-Bot-Api-Secret-Token` header.

---

## 5. Free Integration Flows by Platform

### 5.1 Phase 1: Zero-Review Instant Free Channels (Can Ship Immediately)
1. **Enhanced Free Share + Web Share API (`src/pages/Campaigns.tsx`)**:
   - Detect `navigator.canShare && navigator.canShare({ files: [pngFile] })`. On Android/iOS/macOS/Windows browsers supporting file sharing, clicking **Share** passes the rasterized PNG poster + caption directly into Instagram, WhatsApp, TikTok, Facebook, or X apps at **$0 cost and zero API setup**.
   - Keep `https://wa.me/?text=...`, Facebook Sharer, LinkedIn Offsite, and X Intent links for desktop fallback.
2. **Telegram Channel & Bot Connector (`$0`, No App Review)**:
   - Merchant creates a bot in `@BotFather` (30 seconds, free) and adds the bot as Admin to their store's Telegram Channel/Group.
   - Merchant pastes Bot Token + Channel `@handle` (or verifies via one-click `/start` code) in **Settings → Connections**.
   - MerchantHQ posts binary PNG buffer + caption directly via `POST https://api.telegram.org/bot<TOKEN>/sendPhoto` (works even from `localhost` without public HTTPS!).
   - Inbound customer DMs to the Telegram bot route through MerchantHQ's existing `commerce-engine.ts` order & inventory engine, matching WhatsApp behavior.

### 5.2 Phase 2: Meta Graph API (Facebook Pages + Instagram Business + Threads) (`$0`)
1. **One OAuth Flow Covers Facebook Pages + Instagram**:
   - Scope list: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `instagram_basic`, `instagram_content_publish`.
   - Callback exchanges short-lived user token → **60-day long-lived token** via `oauth/access_token?grant_type=fb_exchange_token`, then fetches `/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,profile_picture_url}` (Page tokens derived from a long-lived user token do not expire unless revoked).
2. **Publishing Flow**:
   - **Facebook Page:** `POST https://graph.facebook.com/v22.0/{page_id}/photos` with `url={public_png_url}` & `message={caption}`.
   - **Instagram Business:**
     1. Create media container: `POST https://graph.facebook.com/v22.0/{ig_user_id}/media` (`image_url={public_png_url}`, `caption={caption}`).
     2. Publish container: `POST https://graph.facebook.com/v22.0/{ig_user_id}/media_publish` (`creation_id={container_id}`).
3. **Cost:** `$0`. Meta only charges for outbound **WhatsApp** template messages outside the 24h window — Facebook & Instagram organic publishing and comment/DM replies are free.

### 5.3 Phase 2B: LinkedIn Share API (`$0`)
- Create a free LinkedIn Developer App and enable the self-approved **"Share on LinkedIn"** + **"Sign In with LinkedIn using OpenID Connect"** products.
- Scopes: `openid profile w_member_social`.
- Two-step upload:
  1. `POST https://api.linkedin.com/rest/images?action=initializeUpload` → upload PNG binary to returned `uploadUrl`.
  2. `POST https://api.linkedin.com/rest/posts` referencing the `urn:li:image:...` asset and `commentary`.

### 5.4 Phase 3: Unified Social Inbox & Free AI Order Automation
- Route **Instagram DMs**, **Messenger messages**, and **Telegram bot chats** into a shared channel adapter interface matching `whatsappThreadsByTenant` in `server/store.ts`.
- Reuse MerchantHQ's existing inventory lookup (`inventoryByTenant`), combo suggestions (`combosByTenant`), and eSewa/Khalti QR payment flow (`payment_qr` attachments) so merchants manage WhatsApp, Instagram, Facebook, and Telegram orders in **one Order Desk (`/chat/payments`)**.
- Zero-cost scheduler: An in-process `setInterval` worker (every 60s) inside `server.ts` executes due `SocialPostJobRecord` items where `scheduled_for <= now()` without paying for external cron/queue SaaS.

---

## 6. UI/UX Integration Map in Existing MerchantHQ Pages

| Surface | File | Changes Required |
| :--- | :--- | :--- |
| **Settings → Connections** | `src/pages/Settings.tsx` | Add a **Social Media Channels** card below WhatsApp & Google Sheets listing Instagram, Facebook Page, LinkedIn, and Telegram with `Connect`, `Connected (@handle)`, and `Disconnect` actions. |
| **Marketing Hub** | `src/pages/Campaigns.tsx` | Add **"Publish to Connected Channels"** & **"Schedule Post"** controls in each poster card alongside existing **Share** / **Download PNG** actions; surface post status badges (`Published`, `Scheduled`, `Failed`). |
| **Connected Tools Popover** | `src/components/ConnectedToolsPopup.tsx` | Summarize connected social channel count (e.g., `Social Channels · 2 connected`) and link directly to `/chat/settings?tab=connections`. |
| **Automations** | `src/pages/Automations.tsx` | Add toggleable automation templates: *"Auto-reply to Instagram/FB DM product questions using live Inventory"* and *"Auto-publish new combo deals to Telegram & Facebook"*. |

---

## 7. Zero-Cost Developer Setup Checklist (Before App Review)

1. **Meta Developer Portal (`developers.facebook.com` — Free):**
   - Create Business-type app → Add **Facebook Login for Business** & **Instagram**.
   - While in **Development Mode** (before App Review), test for **$0 with zero approval wait** using up to 5 Admin/Developer/Tester roles added to the app.
   - Record a short 2-minute screencast of MerchantHQ connecting a Page and publishing a poster to submit for free **Standard Access** (`pages_manage_posts`, `instagram_content_publish`) so any merchant can log in.
2. **LinkedIn Developer Portal (`linkedin.com/developers` — Free):**
   - Create app, link a Company Page, toggle **Share on LinkedIn** (instant approval, no review needed for `w_member_social`).
3. **Telegram (`@BotFather` — Free):**
   - Zero portal registration needed; each merchant can connect their own free bot token in under 60 seconds.
4. **Environment Variables (`.env.example`):**
   - `TOKEN_ENCRYPTION_KEY` (32-byte hex secret for encrypting OAuth/bot tokens)
   - `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`
   - `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
   - `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` (optional)

---

## 8. Implementation Roadmap

1. **Milestone 1 (Immediate — $0, 1–2 days):**
   - Add `GET /api/v1/posters/:posterId/image.png` using `@resvg/resvg-js`.
   - Upgrade `Campaigns.tsx` Share menu to use `navigator.share({ files })` when supported on mobile/desktop.
   - Ship **Telegram Bot & Channel** direct publishing + DM order intake (`$0`, zero app review).
2. **Milestone 2 (1 week):**
   - Implement encrypted `socialAccountsByTenant` & `socialPostJobsByTenant` in `server/store.ts`.
   - Implement Meta OAuth (`/api/v1/social/meta/auth-url`, `/callback`) + Facebook Page & Instagram Business publishing + LinkedIn OAuth/posting.
   - Add in-process 60-second scheduled post worker + UI controls in `Campaigns.tsx` & `Settings.tsx`.
3. **Milestone 3 (2 weeks):**
   - Add Meta Webhooks (`instagram_manage_messages`, `pages_messaging`) feeding into `commerce-engine.ts` so Instagram/Facebook DMs auto-quote inventory prices and generate eSewa/Khalti/COD orders directly in `/chat/payments`.
