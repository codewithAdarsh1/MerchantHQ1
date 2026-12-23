# MerchantHQ

MerchantHQ is an AI-powered commerce operations workspace built for retail stores, boutiques, restaurants, salons, electronics shops, pharmacies, and service businesses. It unifies customer sales conversations, inventory and combo bundles, multi-currency bookkeeping, AI campaign poster generation, official social publishing, delivery service-level enforcement, and business advisory into a single workspace.

---

## Product Walkthrough

<video src="./public/assets/aistudio/merchanthq-launch-reel__6__45b0e5eb.mp4" controls muted playsinline width="360">
  Your browser or Markdown viewer does not support inline video playback.
</video>

> [Watch the MerchantHQ Launch Reel (MP4)](./public/assets/aistudio/merchanthq-launch-reel__6__45b0e5eb.mp4)

---

## Multi-AI Support & Automatic `.env` Detection

MerchantHQ supports **OpenAI**, **Google Gemini**, **Groq**, and **OpenRouter** out of the box—with **zero manual switching required**:

- **Automatic Detection (`AI_PROVIDER=auto` by default)**: Put **any one** real API key in `.env` (for example, only `OPENAI_API_KEY="sk-..."`, only `GEMINI_API_KEY`, only `GROQ_API_KEY`, or only `OPENROUTER_API_KEY`) and MerchantHQ automatically detects and activates it across:
  - AI Business Advisor streaming chat & live store tool calling (`/chat`)
  - Customer & product image understanding + payment screenshot verification (Gemini, OpenAI, OpenRouter, or Groq when `GROQ_VISION_MODEL` is set)
  - WhatsApp order intent parsing, smart replies, and owner reply drafts
  - AI campaign ad copy & creative generation
  - Website URL scanner & catalog extraction
- **Placeholder Protection**: Default template strings like `MY_OPENAI_API_KEY` or `MY_GEMINI_API_KEY` are ignored automatically, so adding only your OpenAI key switches everything to OpenAI right away.
- **Automatic Multi-Key Failover**: If you configure multiple provider keys in `.env`, MerchantHQ uses the first available healthy provider (`gemini` → `openai` → `groq` → `openrouter`) and automatically fails over to the next configured provider if a key hits rate limits (`429`), quota, or transient outages.
- **Optional Priority Override & Custom Endpoints**:
  - Set `AI_PROVIDER=openai` (or `gemini`, `groq`, `openrouter`) if you have multiple keys and want one specific provider prioritized first.
  - Set `OPENAI_MODEL` (defaults to `gpt-4o-mini`) or `OPENAI_BASE_URL` to connect OpenAI-compatible gateways or local models (LiteLLM, Ollama, vLLM, Azure OpenAI proxies).
- **Inspect Active Provider**: Visit `GET /health` or `GET /api/v1/ai/status` while the server is running to see which provider and model were automatically detected.

---

## How to Download & Run Locally

### Prerequisites
- **Node.js 20+** and **npm 10+** (`node -v` to verify)
- An API key for **at least one** supported AI provider (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`)

### Step 1: Get the project
Clone the repository (or download and extract the project ZIP, then open a terminal inside the project folder):
```bash
git clone <your-repo-url>
cd merchanthq
```

### Step 2: Install dependencies
```bash
npm install
```

### Step 3: Create your local `.env` file
Copy `.env.example` to `.env`:
```bash
# macOS / Linux / Git Bash
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

Open `.env` and add **at least one** AI provider key—for example, if using OpenAI:
```env
OPENAI_API_KEY="sk-your-real-openai-key"
APP_URL="http://localhost:3000"
PORT="3000"
```
*(Or set `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`—no code changes or manual UI switches needed.)*

### Step 4: Start the local app
```bash
npm run dev
```
Open **`http://localhost:3000`** in your browser. Both the React frontend and Express API backend run together on port `3000`.

> Workspace data, uploaded media, and local WhatsApp sessions are stored cleanly on disk under `data/`. You can register a new merchant account on the landing page or sign in with the seeded demo account shown in the UI.

### Step 5: Production build, typecheck & automated tests
```bash
# TypeScript typecheck
npm run lint

# Build production client bundle into dist/
npm run build

# Run the compiled app in production mode (serves dist/ + API on port 3000)
npm start

# Run all server & shared library test suites
npx tsx --test server/*.test.ts src/lib/*.test.ts
```

---

## Environment Variables Reference

**AI & Core Server** (configure at least one AI key):
- `OPENAI_API_KEY` — OpenAI key (automatically enables OpenAI across chat, tools, vision, WhatsApp AI, campaigns, and website scan)
- `OPENAI_MODEL` — Optional model override (default: `gpt-4o-mini`)
- `OPENAI_BASE_URL` — Optional custom OpenAI-compatible base URL (default: `https://api.openai.com/v1`)
- `GEMINI_API_KEY` — Google Gemini API key
- `GROQ_API_KEY` — Groq API key (optional `GROQ_MODEL`, `GROQ_VISION_MODEL`)
- `OPENROUTER_API_KEY` — OpenRouter API key (optional `OPENROUTER_MODEL`)
- `AI_PROVIDER` — `auto` (default), `openai`, `gemini`, `groq`, or `openrouter`
- `PORT` — Server port (default: `3000`)
- `APP_URL` — Base URL for local/deployed links & OAuth callbacks (default: `http://localhost:3000`)
- `JWT_SECRET` — Secret used to sign auth tokens (set a strong random string in production)

**Optional Channel Connectors** (only needed if you enable those integrations):
- **Meta (Facebook Page / Instagram / WhatsApp Cloud)**: `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`
- **LinkedIn Publishing**: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
- **Google Sheets Sync**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- **Evolution API (external WhatsApp server)**: `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_WEBHOOK_SECRET`
- **Email Alerts**: `RESEND_API_KEY`
- **Token Encryption**: `TOKEN_ENCRYPTION_KEY`

---

## Core Capabilities

### 1. Universal Business Onboarding & Website AI Context
- **Multi-Step Guided Setup Modal**: First-time merchants configure business category, location, currency (`USD`, `EUR`, `GBP`, `INR`, `NPR`, `AED`, `AUD`, `CAD`, `SGD`), website URL, social/WhatsApp channels, operating hours, delivery/return rules, and AI reply tone—with a **Setup Later** option that can be resumed anytime.
- **Website AI Brand & Catalog Scanner**: Paste your storefront URL in **Guided Setup**, **Store Settings → Connections**, or **Store Settings → Store & Profile**. MerchantHQ safely fetches public pages (with SSRF protections) and extracts your business summary, brand tone, products/services, operating hours, and policies using your active AI provider.
- **Flexible Catalog Initialization**: Start from a blank workspace, import offerings detected from your website, or seed a category-tailored starter kit scaled to your chosen currency.

### 2. WhatsApp Sales Desk, Saved Location Memory & Service Levels
- **Real-Time Order Conversations**: AI handles customer inquiries, pack-size validation, decimal quantities, stock checks, personalized loyalty or owner-configured discounts, and delivery confirmation before syncing invoices to the ledger.
- **One-Time Customer Location Memory**: Once a customer shares their delivery address on WhatsApp or the Storefront, MerchantHQ saves it to their customer address book so repeat orders auto-fill their saved address and answer `"is my location saved?"` queries accurately without asking twice.
- **Configurable Service Levels**: Merchants can configure delivery coverage (local neighborhood, city-wide, regional corridor, or nationwide) and upgrade coverage zones anytime from **Store Settings** or **WhatsApp Orders**; the AI automatically validates customer areas against active service zones.
- **Flexible WhatsApp Modes**: Connect via built-in Baileys WhatsApp QR, `wa.me` Store Link & Click-to-Chat QR, official Meta WhatsApp Cloud API, or external Evolution API.
- **QR Payments & Screenshot Verification**: Supports Cash on Delivery (COD) and merchant payment QRs (eSewa / Khalti) with AI screenshot verification inside the chat thread.

### 3. Marketing Studio & Official Social Publishing
- **AI Ad Poster Studio**: Generate product posters with optional product photo uploads and copy tailored to your store, currency, and brand tone.
- **Free Official Social Channels**: Connect and schedule or publish posts directly via official APIs (Facebook Page, Instagram Business, LinkedIn, and Telegram Bot API) or share directly via WhatsApp, without paid third-party schedulers.
- See [`docs/SOCIAL_MEDIA_FREE_CONNECTION_PDR.md`](./docs/SOCIAL_MEDIA_FREE_CONNECTION_PDR.md) for architecture and setup details.

### 4. Multi-Currency Orders, Bookkeeping & P&L
- **Dynamic Currency Everywhere**: Every metric, invoice, ledger row, discount simulator, CSV export, WhatsApp reply, and AI insight adapts live to the merchant's selected `BusinessProfile.currency`.
- **Built-in P&L & Exports**: Track settled revenue, pending collections, categorized operating expenses, estimated VAT, net profit, and downloadable CSV statements (`/api/v1/accounting/export.csv`).

### 5. Inventory, Combos & Growth Intelligence
- **SKU & Stock Management**: Track unit pricing, stock quantities, pack sizes, demand misses, and optional multi-item combo bundles that never block individual SKU sales.
- **Actionable Insights & AI Business Advisor**: Streaming AI advisor chat (`/chat`) with business memory, dashboard charts, and actionable restock, clearance, marketing, and payment follow-up recommendations.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Radix UI, Lucide React, Recharts
- **Backend**: Node.js 20+, Express 4, TypeScript (`tsx`)
- **AI & Rendering**: Multi-provider AI routing (`@google/genai` for Gemini + native OpenAI / Groq / OpenRouter Chat Completions, tool calling, vision & SSE streaming), `@resvg/resvg-js` (SVG-to-PNG poster rasterization)
- **Persistence**: Atomic JSON disk storage (`server/store.ts`)
- **Testing**: Node built-in test runner (`node:test`) executed with `tsx`

---

## Project Structure

```text
├── docs/
│   └── SOCIAL_MEDIA_FREE_CONNECTION_PDR.md   # Architecture & setup for free official social/WhatsApp APIs
├── server/
│   ├── accounting.ts                         # P&L calculation and multi-currency CSV export
│   ├── ai-providers.ts                       # Auto-detection, failover & OpenAI/Groq/OpenRouter clients
│   ├── auth.ts                               # Password hashing & JWT token utilities
│   ├── business-intelligence.ts              # SKU scorecards, growth insights & recommendations
│   ├── business-templates.ts                 # Category starter templates & currency price scaling
│   ├── commerce-engine.ts                    # Universal catalog parsing & order validation
│   ├── evolution.ts                          # Evolution API WhatsApp connector helpers
│   ├── gemini.ts                             # Unified AI orchestrator (Gemini + OpenAI-compatible routing)
│   ├── payment-qr.ts                         # Merchant QR handling
│   ├── poster-builder.ts                     # SVG ad poster generation & PNG conversion
│   ├── service-level.ts                      # Delivery coverage zones & saved customer location helpers
│   ├── social.ts & social-runner.ts          # Official social channel OAuth, publishing & scheduler
│   ├── store.ts                              # Tenant workspace store & atomic disk persistence
│   ├── types.ts                              # Shared backend domain types
│   ├── website-analyzer.ts                   # SSRF-safe website scraper & multi-AI brand extractor
│   └── whatsapp-orders.ts                    # WhatsApp order flow & deterministic fallback replies
├── src/
│   ├── components/                           # Sidebar, setup wizard, settings cards, WhatsApp stream, UI kit
│   ├── hooks/                                # React hooks (posters, toast, mobile)
│   ├── lib/                                  # API client, currency formatters, chart/recommendation helpers
│   └── pages/                                # Landing, Dashboard, Chat, WhatsAppOrders, Payments, Inventory, Campaigns, Automations, Settings, Storefront
├── server.ts                                 # Express API & Vite dev/static entrypoint
├── .env.example                              # Environment variable template
└── package.json
```

---

## Workspace Routes

| Route | View |
| --- | --- |
| `/` | Public editorial landing page & auth modal |
| `/store/:slug` | Public customer storefront with saved delivery location & coverage info |
| `/dashboard` | Business overview, revenue charts & priority actions |
| `/chat` | AI Business Advisor chat with saved store memory |
| `/whatsapp-orders` | Real-time WhatsApp customer order desk |
| `/chat/payments` | Orders ledger, Bookkeeping & P&L, and WhatsApp payment QR settings |
| `/inventory` | Product catalog & combo bundles |
| `/campaigns` | AI Poster Studio & official social publishing |
| `/automations` | Workflow rules & channel connector status |
| `/chat/settings` | Store Profile, Website AI, Service Levels, Discounts & Offers, and Connections |
