# Portfolio Dashboard — Mobile-First Frontend for Portfolio Performance

A fast, privacy-first web frontend and installable Progressive Web App (PWA) for **[Portfolio Performance](https://github.com/portfolio-performance/portfolio)** files. Open your `.xml` or binary `.portfolio` file directly in the browser or sync it via Dropbox — all portfolio parsing, valuation, and analytics run **100 % locally on your device**.

---

## Privacy & Security Architecture

- **Zero backend storage:** There is no server-side database, user account system, or file upload. Your `.xml` / `.portfolio` file is parsed in memory in your browser and cached only in your device's local **IndexedDB**.
- **Read-only on your source file:** Live quote updates and ETF look-through refreshes are stored as local IndexedDB overlays and never modify your original file or Dropbox copy.
- **Privacy-preserving live endpoints:** When you optionally trigger **Live Quote Updates**, **Live ETF Look-Through**, or **Fundamentals & Analyst Consensus**, only **public security identifiers** (ISIN, ticker symbol, company name, or CoinGecko ID) are queried — never share counts, balances, transactions, or personal data.
- **Built-in Privacy Mode:** One-tap toggle in the header masks all monetary amounts across every dashboard and modal.

---

## Features

### Native Portfolio Performance Support
- **Binary `.portfolio` files:** Unencrypted ZIP-wrapped or raw `PPPBV1` Protobuf files (`client.proto`).
- **XML `.xml` files:** Plain or ZIP-compressed XML, supporting both legacy **XStream relative XPath references** and newer **ID-based XML** (`File → Save As → XML with id attributes`), with full `<crossEntry>` deduplication (`buysell`, `account-transfer`, `portfolio-transfer`).
- **Automatic ISIN / WKN deduplication:** Cleanly merges duplicate security entries across depots while preserving alias search.
- **Desktop Parity:** Matches Portfolio Performance's exact TTWROR (`ClientIndex.java`), XIRR (IZF), FIFO cost basis, realized/unrealized gains, and drawdown calculations.

### Sync & Offline PWA
- **Local import** via file picker (`.xml` or `.portfolio`).
- **100 % client-side Dropbox OAuth2 PKCE** with folder browser and 1-tap refresh.
- **Installable PWA** (`vite-plugin-pwa`) for Android, iOS, and desktop with offline caching via IndexedDB and automatic background update + reload (`skipWaiting` / `clientsClaim` / `controllerchange`).

### Live Market Data & ETF Look-Through
- **Multi-Year Live Quote Update (`Kurse` button):** Fills all missing daily closing bars from your file's last date up to today — not just the latest spot price:
  - **ING-DiBa EUR historical charts** (`/api/quotes`) for German stocks, US stocks traded in EUR, and ETFs (up to `5y` / `max`).
  - **Yahoo Finance v8 chart API** (`/api/quotes`) fallback across all currencies and multi-year ranges (`5d` to `max`).
  - **extraETF historical chart API** (direct browser CORS) for multi-year daily EUR ETF histories.
  - **Tradegate BSX** (direct browser CORS) for live EUR spot quotes & weekend-safe trading-day mapping.
  - **CoinGecko** (direct browser CORS) using `COINGECKOCOINID` properties for up to 365 days of daily EUR crypto history + spot prices.
  - Includes currency/overlap plausibility guards and a 1-tap **Dateikurse** reset back to your file's original quotes.
- **Live ETF Look-Through (`Analyse → Durchleuchtung`):**
  - Fetches fresh Top-10 constituents, regions, currencies, sectors, and TER from extraETF with local IndexedDB caching.
  - **Automatic Physical-Twin Resolution for Swap ETFs:** Synthetic swap ETFs (e.g., Amundi/Lyxor reporting `TRS MSCI ACWI NR USD` or `TRS NASDAQ 100 NR USD`) are automatically resolved via their physical-replication UCITS twin ETF so true underlying equities (Nvidia, Apple, Microsoft, TSMC, Broadcom, Eli Lilly, etc.) and real currency exposures appear cleanly alongside direct stock holdings.

### Dashboards & Institutional-Grade Analytics
- **Übersicht (Overview):** Total wealth, securities vs. cash split, TTWROR (cumulative & p.a.), XIRR/IZF, day change, interactive wealth vs. invested-capital chart across `1M / 3M / 6M / YTD / 1J / 3J / 5J / Max`.
- **Holdings:** Searchable & sortable open/closed positions with FIFO average price, unrealized/realized gains, **XIRR inkl. & exkl. Dividenden (p.a.)**, **active sort-metric highlight** directly on each row, 1-tap deep link to **Investment-Research & Steuer-Check**, and a **Security Detail Modal** showing historical price chart, Buy/Sell markers plotted at actual execution prices, FIFO average line, and transaction log.
- **Research (`Mein Depot` & `Watchlist`):**
  - **6-Pillar Institutional Scoring Model (0–100):** Evaluates both your **existing portfolio holdings** (stocks, ETFs, crypto) and **Portfolio Performance watchlists** across **Valuation (25 %)**, **Quality & Moat (20 %)**, **Technicals & Entry Timing (20 %)**, **Growth (15 %)**, **Wall Street Consensus & Earnings Radar (10 %)**, and **Risk & Portfolio Fit (10 %)** — using weekly log-return correlation and direct + indirect ETF overlap.
  - **Direct Browser Fundamentals & Consensus:** Multi-tier TradingView Scanner (CORS `text/plain`, supporting primary tickers, European/German regional exchange suffixes like `.TG`/`.DE`/`.MU`, and diacritic-folded company search) + extraETF CORS for ETFs + `/api/fundamentals` fallback.
  - **Continuous Red → Yellow → Green Gradient Engine:** All 24 fundamental, technical, analyst, and portfolio-fit metrics are colored along a calibrated dark-mode HSL gradient based on financial direction (lower-is-better, higher-is-better, or sweet-spot).
  - **CIO Portfolio Summary & German Tax-Aware Sell/Trim Engine:** Capital-weighted depot score, harmonic portfolio P/E, weighted ROIC & revenue growth, capital-weighted 12M analyst upside (€ & %), portfolio-level earnings exposure (≤ 14 days), single-stock concentration alerts (`≥ 8 %`), **German tax & loss-pot optimization (§ 20 Abs. 6 EStG / § 23 EStG)** with reinvestment hurdle, `Aktien-Topf` vs. `Sonstiger Topf` matching, tax-free trim amounts, and concrete pair-trade suggestions.
- **ETF-Vergleich (Benchmarking):** Compare your portfolio against any ETF/security in your file using TTWROR and cashflow-matched **What-If XIRR**, plus Beta, Correlation, and Up/Down Capture.
- **Analyse (Deep Analytics & Pro Audit):**
  - **Risiko:** Sharpe, Sortino, Calmar, Max Drawdown & duration, Underwater Drawdown chart, Monthly Returns Heatmap, Rolling 1Y/3Y/5Y returns, and **Euler Risk Parity** + VaR/CVaR.
  - **Cash & Real:** Securities-only vs. total portfolio cash drag, capital velocity, German deferred tax & Destatis CPI real-return estimate.
  - **Attribution:** Gain/loss contributors, concentration (HHI & effective positions), weekly log-return correlation matrix, Closed-Position Post-Mortem.
  - **Durchleuchtung:** True asset class, region, currency, sector, and single-stock overlap exposure across ETFs + direct stocks + manual overrides.
  - **Sleeves & TER:** ETF vs. Single Stocks vs. Crypto sleeves, Stock-Picking Scorecard (unweighted & capital-weighted Alpha), hidden ETF TER drag, redundant index detector, idle cash / APY audit.
  - **Steuer-Cockpit (DE):** § 23 EStG 365-day FIFO crypto tax-free countdown, YTD Sparer-Pauschbetrag utilization, Tax-Loss Harvesting by Aktien-/Sonstiger-Topf, and January Vorabpauschale estimate per depot (2026 BMF Basiszins `3.20 %`).
  - **Prognose & FI:** Geometric Brownian Motion Monte Carlo wealth projection & net-of-tax Financial Independence (SWR) calculator.
- **Allokation & Rebalancing:** Taxonomy breakdowns and interactive target-weight rebalancing calculator.
- **Dividenden:** Yearly/monthly dividend & interest income charts and top payers (with Yield on Cost).
- **Eigene Dashboards:** Extensible widget registry to compose and persist custom dashboard layouts.
- **Full Info-Tooltip Coverage (`InfoTip`):** Every calculated metric across all dashboards includes an interactive `i` explanation modal with definitions, formulas, and benchmarks.

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5, Vite 6, Tailwind CSS v4, Recharts 2.15, Lucide Icons
- **Parsing & Storage:** `protobufjs` (static reflection root), `fflate` (ZIP decompression), custom zero-dependency XStream XML parser, native IndexedDB
- **PWA & Edge APIs:** `vite-plugin-pwa` (Workbox), Cloudflare Pages Functions (`/api/quotes`, `/api/etf-info`)
- **Testing:** Vitest 3

---

## Project Structure

```text
├── functions/api/
│   ├── etf-info.ts            # Cloudflare Pages Function: ETF look-through + swap twin resolver
│   ├── fundamentals.ts        # Cloudflare Pages Function: TradingView + Yahoo + extraETF fallback
│   └── quotes.ts              # Cloudflare Pages Function: ING-DiBa + Yahoo historical quotes
├── proto/
│   └── client.proto           # Official Portfolio Performance Protobuf schema
├── public/
│   ├── _headers               # Cloudflare Pages security & PWA cache headers
│   └── icon-*.png / icon.svg  # PWA app icons
├── src/
│   ├── parser/
│   │   ├── portfolioParser.ts # Format auto-detection, ZIP unwrap, Protobuf decode, deduplication
│   │   ├── xmlParser.ts       # Fast zero-dep XStream XML parser (XPath + ID references)
│   │   └── clientProto.ts     # Static protobufjs schema definition
│   ├── domain/
│   │   ├── engine.ts          # Snapshot orchestrator
│   │   ├── holdings.ts        # FIFO lots, per-holding XIRR, account balances
│   │   ├── performance.ts     # Daily valuation, TTWROR, XIRR, drawdown
│   │   ├── analytics.ts       # Risk metrics, cash drag, attribution, correlation, Monte Carlo
│   │   ├── proAudit.ts        # Sleeves, alpha scorecard, TER audit, DE tax cockpit, risk parity
│   │   ├── lookthrough.ts     # ETF & stock look-through engine + offline fallback catalog
│   │   ├── etfDataMapper.ts   # extraETF mapper, company canonicalization, swap physical twins
│   │   ├── watchlistAdvisor.ts  # 6-pillar technical, fundamental & portfolio-fit research engine
│   │   ├── portfolioAdvisor.ts  # Tax-aware holdings CIO summary, loss-pot matching & pair trades
│   │   ├── fundamentalsClient.ts# Direct browser TradingView/extraETF CORS client + proxy fallback
│   │   ├── fundamentalsMapper.ts# Regional ticker mapping, diacritic folding & row scoring
│   │   ├── metricColor.ts       # Continuous red -> yellow -> green HSL metric gradient engine
│   │   ├── quoteUpdater.ts    # Multi-tier live & historical quote updater
│   │   └── quoteMapper.ts     # ING-DiBa, Yahoo Finance, extraETF & Tradegate mappers
│   ├── storage/
│   │   ├── db.ts              # IndexedDB persistence (cached portfolio, prefs, overlays)
│   │   └── dropbox.ts         # 100% client-side Dropbox OAuth2 PKCE integration
│   ├── dashboards/            # All dashboard views & custom widget registry
│   └── components/            # Shared UI primitives, formatters, modals, info tooltips
├── Dockerfile & nginx.conf    # Optional container deployment (e.g. Koyeb / self-hosted)
└── vite.config.ts             # Vite + PWA config + local dev mirrors for /api/*
```

---

## Quick Start (Local Development)

**Prerequisites:** Node.js `>= 20` and npm.

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Configure Dropbox App Key
cp .env.example .env

# 3. Start development server (includes local /api/quotes and /api/etf-info middleware)
npm run dev
```

Open `http://localhost:5173` in your browser and select any unencrypted `.xml` or `.portfolio` file.

> **Tip for local dev:** Placing a `.portfolio` or `.xml` file in the workspace root enables a 1-click dev loader inside the Import modal. All `*.portfolio`, `*.xml`, and `.env*` files are excluded via `.gitignore` and `.dockerignore`.

### Scripts

```bash
npm run dev        # Start Vite dev server (--host for LAN mobile testing)
npm test           # Run Vitest unit & integration test suite
npm run test:watch # Run tests in watch mode
npm run build      # Type-check (tsc -b) and build production PWA bundle into dist/
npm run preview    # Preview production build locally
```

---

## Optional: Dropbox Sync Setup

To sync your `.xml` or `.portfolio` file directly from Dropbox (100 % client-side OAuth2 PKCE, no client secret required):

1. Create an app in the [Dropbox App Console](https://www.dropbox.com/developers/apps) (*Scoped access → Full Dropbox* or *App folder*).
2. Under **Permissions**, enable:
   - `files.metadata.read`
   - `files.content.read`
3. Under **Settings → OAuth 2 → Redirect URIs**, add your local and deployed URLs (e.g., `http://localhost:5173/` and `https://<your-app>.pages.dev/`).
4. Copy the **App key** and either:
   - Set `VITE_DROPBOX_APP_KEY=<your-app-key>` in `.env` (or your hosting provider's build environment variables), **or**
   - Paste the App Key directly in the app's **Dropbox** import dialog.

---

## Deployment

### Option 1: Cloudflare Pages (Recommended — Free Tier)

Cloudflare Pages hosts the static PWA **and** automatically deploys the serverless endpoints in `functions/api/` (`/api/quotes`, `/api/etf-info`, and `/api/fundamentals`).

1. Push this repository to GitHub (keep `.portfolio` / `.xml` files out of Git — they are already in `.gitignore`).
2. In the **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, select your repository:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Environment variables (optional):** `VITE_DROPBOX_APP_KEY`
3. Every push to `main` automatically deploys the updated PWA and edge functions.

### Option 2: Docker (Koyeb / Self-Hosted)

A multi-stage `Dockerfile` + `nginx.conf` is included for static container hosting:

```bash
docker build -t portfolio-dashboard .
docker run -p 8080:8080 portfolio-dashboard
```

*(Note: Direct browser CORS endpoints — extraETF, Tradegate BSX, CoinGecko — work in any static deployment; the `/api/quotes` ING-DiBa/Yahoo proxy requires Cloudflare Pages Functions or a compatible serverless runtime.)*

---

## Installing as a Mobile App (PWA)

- **Android (Chrome):** Open your deployed HTTPS URL → tap `⋮` → **Add to Home screen / Install app**.
- **iOS (Safari):** Open your deployed HTTPS URL → tap **Share** → **Add to Home Screen**.

When a new version is deployed, the PWA updates and reloads automatically on the next visit/focus (`skipWaiting` + `clientsClaim` + `controllerchange`).

---

## Disclaimer

This project is an independent, unofficial frontend for files created by [Portfolio Performance](https://www.portfolio-performance.info/). Tax estimates (e.g., German Vorabpauschale, Sparer-Pauschbetrag, § 23 EStG crypto holding periods) and market analytics are provided for informational purposes only and do not constitute financial or tax advice.
