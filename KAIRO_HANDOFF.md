# Kairo Master Intelligence Upgrade — Handoff

Updated: 2026-12-23T15:35:00Z

## Track 15 — Kairo Premium Product Transformation (`63/63` tests passing, `ZERO_INNERHTML_FINAL_OK`)
- **Design System**: Exact tokens applied in `index.html` (`--bg:#080B14`, `--surface:#111827`, `--a:#60DFFF`, `--b:#9278FF`, `--ink:#F5F7FC`, `--dim:#9CAAC0`, `--up:#34D399`, `--dn:#FB647C`, `--gold:#F5C76B`), 100% zoom responsiveness, floating translucent 5-destination `#bottomNav` (`Kairo`, `Markets`, `Discover`, `Intel`, `Portfolio`) with SVG icons + safe-area insets.
- **Strict Workspace Isolation**: `#corebox` (animated `#face` + `#core`) moved **exclusively inside `#page-home`** (completely absent from `Markets` and other pages) and `#core` particle loop pauses when off Home for mobile battery efficiency. Legacy global `<footer>` hidden while preserving DOM IDs.
- **Real-Time Continuous Voice Engine (`kairo-live-voice.js` — `KLiveVoice`)**:
  - Primary: Gemini Live API `v1beta` `BidiGenerateContent` WebSocket (`models/gemini-live-1`, fallback `models/gemini-4-live`), reusing existing `KGoogle.key()` from browser `localStorage`.
  - Streams 16 kHz PCM16 mono mic audio (`echoCancellation`, `noiseSuppression`, `autoGainControl`), plays 24 kHz PCM16 streaming audio synchronized to `#face`/`#core` and reactive `#v3Wave` waveform, supports local RMS VAD barge-in interruption, live tool calling (`render_chart`, `get_horizon_detail`, `analyze_portfolio`, `get_intermarket_context`, `get_news_read`), measured `lastLatencyMs`, exponential reconnect, and full cleanup on `endSession()`.
  - Fallback: continuous hands-free Web Speech loop (`mode: "fallback_speech"`) when no Google AI key is set or WS cannot connect.
  - States: `idle`, `listening`, `thinking`, `analyzing`, `speaking`, `reconnecting`, `muted`, `error`.
- **Upgraded Workspaces (`kairo-v3.js` + `index.html`)**:
  - **Kairo Home**: Default route; centered atmospheric `#corebox` face stage + `#v3Wave`, tactile `#v3VoiceBtn`, `Mute`, `End`, `Keyboard` toggle, and inline interactive `KChart` chat cards.
  - **Portfolio**: Apple Wallet hero equity card, `Hide`/`Show` balance privacy toggle, `USD`/`USC`/`NGN` display toggle, honest equity curve notice (never fabricated), open positions, exposure, warnings, and local read-only connection controls.
  - **Settings**: All **11 native iOS-style subpages** with distinct colored icons & chevrons (`AI Providers & Models`, `API Connections`, `Voice & Live Conversations`, `Kairo Appearance`, `Market Data & Broker`, `Portfolio Connection`, `Trading & Risk`, `Scanner & Notifications`, `Display & Accessibility`, `Security & Privacy`, `Diagnostics & Updates`).
- **iPhone `390×844` Visual Verification & Fixes**:
  - Verified **zero horizontal overflow** across all 6 workspaces (`#home`, `#markets`, `#discover`, `#intelligence`, `#portfolio`, `#settings`), `#corebox` hidden on `#markets`, Portfolio `Hide`/`Show` & `USD`/`USC`/`NGN` toggles working, and Settings 11-row + subpage back-navigation working.
  - Fixed all 4 defects surfaced by the visual audit: (1) replaced undefined `var(--cyan)` with `var(--a)` so active tabs have crisp contrast; (2) kept `#head` / `⌕ Pairs` selector visible on `#markets` before a market loads; (3) added dark/gradient styling for `button.go`, `.v3icard select`, and `.v3icard input` (removed unstyled white native controls); (4) reset `window.scrollTo(0, 0)` on `navigate()`, shortened mobile input placeholder, and added `130px` bottom nav clearance.
- **Unverified in Headless Sandbox (honest note)**: Real hardware microphone capture, live Gemini Live WebSocket audio round-trip with the user's private Google AI key, and live `/api/*` backend on `localhost` (production GitHub Pages uses live `feed` branch + Binance/Twelve Data).

## Track 14 — Secure, Read-Only MT5 Portfolio Monitoring & Integration (`60/60` tests passing, `ZERO_INNERHTML_TRACK14_OK`)
- **Investigation Findings**:
  1. **Extending `KairoFeed` on MetaQuotes VPS `6881624` without desktop access**: **Blocked** — MetaQuotes Virtual Hosting provides no SSH/RDP/web compiler; editing & migrating `.mq5` requires MT5 desktop/MetaEditor. Account/position data must **never** be published to the public `feed` branch.
  2. **MetaApi (`metaapi.cloud`) read-only Investor password**: Technically compatible with JustMarkets Cent (`USC`) accounts and Investor passwords, **but NOT free for continuous 24/7 monitoring** (usage/account billing ~\$10–\$15/mo after limited trial credits).
  3. **Zero-Cost Continuous Architecture Built Now**: Private local-only adapter (`kairo-portfolio.js`) supporting 4 strictly read-only modes (`readOnly: true`, `liveExecutionDisabled: true`, zero credentials or private balances ever pushed to GitHub):
     - `private_endpoint` (ready for future desktop `KairoFeed` -> private HTTPS Worker / private GitHub repo at \$0/mo)
     - `metaapi_readonly` (optional user-supplied Investor token + accountId in browser `localStorage`, read-only REST GET `/account-information` + `/positions` only — never calls `/trade`)
     - `manual_snapshot` (local JustMarkets `USC`/`USD` snapshot & open positions saved strictly in `localStorage` at \$0/mo)
     - `paper_journal` (automatic fallback to `KJournal` + `KRisk` at \$0/mo)
- **Implementation**:
  - **`kairo-portfolio.js` (`KPortfolio`)**: `normalize()` (USC cent ÷ 100 without double conversion, net currency exposure, total open risk %, risk warnings `NO_STOP_LOSS`, `PORTFOLIO_RISK_HIGH`, `CONCENTRATED_EXPOSURE`, `LOW_MARGIN_LEVEL`, `STALE_PORTFOLIO`), `syncPrivateEndpoint()`, `syncMetaApi()`, `saveManualSnapshot()`, `getLatest()`, `forSymbol()` (matches `.c` suffix), `checkAlerts()`.
  - **`kairo-brain.js`**: exposes `portfolio` summary in `KBrain.context()` and returns `KPortfolio.getLatest()` from `analyze_portfolio`.
  - **`index.html`**: CSP allows `https://*.agiliumtrade.ai`, loads `kairo-portfolio.js` (and refreshes it in `#reload`), draws read-only `POS ENTRY` / `POS SL` / `POS TP` overlay lines on charts via `oppFor()`.
  - **`kairo-v3.js`**: upgraded `renderPortfolio()` with full balance/equity/floating P&L/margin, net currency exposure chips, risk warning banner, open positions with **Chart** link, and local read-only connection / manual snapshot controls.
- **Tests (`tests/track14.test.mjs`)**: `4/4` new tests passing; full suite **`60/60` passing, 0 failed**. Zero `innerHTML` sinks.

## Track 13 — Kairo V3: Complete UI & Interactive AI Workspace (`56/56` tests passing, `ZERO_INNERHTML_V3_OK`)
- **Figma Note**: `https://www.figma.com/design/vAArx4Omxybh2u66gQQhmw/Untitled?node-id=0-1` required authentication (login wall in remote browser mode — cannot be read without sign-in). Implemented the complete 6-workspace V3 architecture from the specification using Kairo's dark glassmorphism financial AI design system; ready to fine-tune styling if V3 screenshots or a public export are shared later.
- **Preserved 100%**: Existing APIs, credentials, `localStorage` keys, JustMarkets MT5 VPS / `KairoFeed` / `feed` branch (untouched), `KEngine`, `KRisk`, `KBrain`, `KJournal`, `KNews`, `KIntermarket`, `KWeekly`, Sunday 20:00 WAT workflow, and live execution disabled (`paper only`).
- **`kairo-chart.js` (`KChart`)**:
  - Strictly causal `emaSeries()`, `detectFVG()` (3-candle unmitigated gaps), and `detectOrderBlocks()` (last opposing candle before `BOS`/`CHoCH`).
  - Multi-instance Canvas renderer `KChart.render()` supporting S/R, zones, HH/HL/LH/LL, BOS/CHoCH, sweeps, FVG, OB, EMA20/50, Head & Shoulders neckline, and Entry/SL/TP plan.
  - `KChart.createInlineCard()`: interactive inline candlestick chart cards inside AI conversations with TF switching, zoom (`−`/`+`), layer toggles, optional dual-TF comparison (`H4` vs `M15`), and **Open in Markets**.
  - `KChart.parseIntent()`: deterministic parser for all 20 instruments + aliases, timeframes, dual-TF compare, zoom, and requested layers.
- **`kairo-brain.js`**: added `render_chart` and `analyze_portfolio` local tools to `localTools()`.
- **`kairo-v3.js` (`KV3`) + `index.html`**:
  - **6 independent routed workspaces**: `#page-home` (Kairo AI multimodal chat + live inline `KChart` cards + face states), `main` (Markets with searchable 20-instrument drawer `#v3SymDrawer` & fullscreen chart `#fsBtn`), `#weeklyPage` (Discover 5-tab hub: Sunday Briefing, Market Radar, Weekly Opps, Developing, Watchlist), `#page-intelligence` (sessions, strength bars, DXY, economic calendar), `#page-portfolio` (honest read-only MT5 privacy notice + paper portfolio dashboard), `#page-settings` (iPhone-style navigable subpages preserving existing controls).
  - Responsive desktop nav + persistent mobile `#bottomNav`. Zero `innerHTML` sinks across `index.html`, `kairo-chart.js`, and `kairo-v3.js`.
- **Tests (`tests/track13.test.mjs`)**: `4/4` new tests passing; full suite **`56/56` passing, 0 failed**.

## Track 12 — Phase A Completed: Independent Weekly Swing Scanner (`52/52` tests passing, `ZERO_INNERHTML_OK`)
Strictly preserved JustMarkets MT5 VPS connection, `KairoFeed` EA, `feed` branch (read-only), endpoints, chart functionality, and Tracks 1–11. **Phase B not started.** Automated live execution remains **disabled (`paper only`)**.
- **`kairo-weekly.js` (`KWeekly`)**:
  - Watchlists: 9 `BROKER_SYMBOLS` (JustMarkets MT5 priority) + 11 `EXTERNAL_SYMBOLS` FX crosses (`EURGBP`, `EURJPY`, `GBPJPY`, `AUDJPY`, `EURAUD`, `GBPAUD`, `EURCHF`, `CADJPY`, `CHFJPY`, `AUDCAD`, `NZDJPY`).
  - Data integrity: `validateFrames()` enforces monotonic timestamps, minimum closed bars (`D1:55, H4:55, H1:70`), rejects `mixedProviders: true`, and handles weekend FX closure (Fri 21:00 UTC → Sun 22:00 UTC).
  - Causal pattern detectors: `detectHeadAndShoulders()` (H&S + Inverse H&S on closed swings) and `detectEngulfing()` (closed-candle engulfing on `H4`/`H1`), combined with `KEngine.read()` (`D1`/`H4`/`H1`/`M15`, EMA/ADX/ATR, S/R, zones, sweeps, pullbacks, breakouts), `KIntermarket`, and upcoming `news`.
  - Selection & ranking: top 2–3 qualified setups (`rr1 >= 1.5`, orthogonal score `>= 30`, data reliability bonus for `JustMarkets MT5`), or explicit `WAIT — NO QUALIFIED WEEKLY SWING` if none qualify. External picks set `brokerSpecific: false` & `requiresBrokerVerification: true`.
  - `Africa/Lagos` (WAT) scheduling: `nextSundayScanLagos()`, `formatLagosTime()`, `isSundayAutoDue()` (Sunday 20:00 WAT / 19:00 UTC; never restricts manual scans).
- **`kairo-risk.js`**: extended `usdPer(sym, px, quoteToUsd)` for cross-pair paper sizing (100% backward compatible when omitted).
- **`scanner/sunday_swings.mjs` + `.github/workflows/sunday-swings.yml`**:
  - Strictly read-only on `feed/mt5.json` & `feed/live.json`. Uses paced Twelve Data (`TWELVE_KEY`, 8.2s/req + 6h cache) or Yahoo Finance server-side fallback (250ms pacing + 6h cache) for the 11 external crosses. Never mixes providers per symbol.
  - Scheduled `cron: "0 19 * * 0"` (Sunday 20:00 WAT) + `workflow_dispatch` manual trigger anytime; writes only `data/weekly-scan.json` on `main`.
- **Dedicated Weekly Scanner Page (`index.html`)**:
  - Header switcher `Chart` | `Weekly Scanner` (`#navChart`, `#navWeekly`), `#weeklyPage` with **Scan Now** button (works anytime), `Africa/Lagos` timestamps, recommendation banner, top 2–3 cards (`JustMarkets MT5` vs `External — Verify` badge), watchlist, and rejected-symbols audit. Zero `innerHTML` sinks.
- **Immediate Manual Scan Today (`Wed, 23 Dec 2026, 15:01 WAT` → `data/weekly-scan.json`)**:
  - Scanned `20` instruments (`9` JustMarkets MT5, `11` external), `0` rejected, `0` external errors.
  - Top 3 (paper only): `XAUUSD SELL` (`breakout`, `score=81`, `2.01R`, `READY TO EXECUTE`, **JustMarkets MT5**); `USDCHF BUY` (`inverse_head_and_shoulders`, `score=57`, `4.02R`, `AWAITING CONFIRMATION`, **JustMarkets MT5**); `CADJPY BUY` (`inverse_head_and_shoulders`, `score=41`, `2.26R`, `POTENTIAL SETUP`, **External — Verify**).
- **Tests (`tests/track12.test.mjs`)**: `5/5` new tests passing; full suite **`52/52` passing, 0 failed**.

## Read-Only Audit: JustMarkets MT5 VPS Bridge, Instrument Limits & Sunday Swings Feasibility

Strictly read-only inspection (no code, workflow, credential, endpoint, or VPS modifications made).

### 1. Actual Instrument Count (9, Not 6) & Where "6" Originates
- The live `feed` branch (`mt5.json`, `fast.json`, `live.json`, `src: "vps"`, updated `2026-12-23T13:30–13:43Z`) and app registries carry **9 instruments**: `GBPUSD`, `EURUSD`, `XAUUSD`, `BTCUSD`, `USDJPY`, `AUDUSD`, `NZDUSD`, `USDCAD`, `USDCHF`.
- Where **"6"** appears:
  - **6 directly published timeframes** (`D1`, `H4`, `H1`, `M15`, `M5`, `M1`); `M30` is derived causally from `M15` in `KData.deriveM30()`.
  - **6 hardcoded entries in `KRisk.LOT`** (`XAUUSD`, `BTCUSD`, `EURUSD`, `GBPUSD`, `AUDUSD`, `NZDUSD`), with `USDJPY`/`USDCAD`/`USDCHF` computed dynamically via `/^USD/ -> 1000 / px` (non-USD crosses are currently unpriced without `brokerSpec`).

### 2. Why Kairo Is Fixed to Those 9 Symbols (Dual Origin)
1. **MT5 VPS Bridge (`KairoFeed` EA on MetaQuotes VPS `6881624`, prepaid to `2027-08-03`, auto-renewal off):**
   - EA source code is **not** stored in this repository. It publishes the 9 symbols one-way to `Sammy1x0/kairo` `feed` branch:
     - `mt5.json`: **892,916 bytes (~893 KB)** every 15m (`D1:285, H4:516, H1:690, M15:690` per symbol; `bid` only).
     - `fast.json`: **245,907 bytes (~246 KB)** every 5m (`M5:300, M1:300` per symbol; `bid` + `ask`).
     - `live.json`: **10,650 bytes (~10.6 KB)** every 1m (`D1:3, H4:3, H1:3, M15:3, M5:3, M1:8` + `news` + `released`; `bid` + `ask`).
   - Changing the EA's symbol list requires MT5 desktop/MetaEditor re-migration (unavailable while the owner has no laptop/Windows PC).
2. **Application Code Hardcoded 9-Symbol Registries:**
   - `kairo-core.js` (`NAMES`), `index.html` (`SYMS`), `kairo-data.js` (`TYPICAL`), `kairo-risk.js` (`LOT`/`GROUPS`), `kairo-intermarket.js` (`PAIRS`), `kairo-news.js` (`TABLE`), `alerts/spike.mjs` (`NAMES`).
   - `alerts/check.mjs` already dynamically merges `Object.keys(BK)` from the broker feed when `SYMBOLS` env var is unset.
3. **GitHub API Single-File Size Ceiling:**
   - `mt5.json` is already **893 KB** (~99 KB/symbol). Adding just 2+ symbols to the single `mt5.json` file would exceed GitHub Contents API's **1 MB raw payload limit** and break `KData.feedFile("mt5.json", true)`.

### 3. Can the Existing MT5 Connection Fetch More Symbols & `M1..D1` Without Opening Charts?
- **Technically yes (MQL5 capability):** From a single chart, MQL5's `SymbolSelect(sym, true)`, `CopyRates(sym, PERIOD_*, ...)`, and `SymbolInfoTick()` can read any broker-supported symbol across `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, and `D1` without opening individual charts — `KairoFeed` already does this for the 9 symbols.
- **Operationally blocked today:** Without MT5 desktop access, `KairoFeed` cannot be edited/re-migrated to the VPS; and any expansion must split extra symbols into a separate `feed` file (e.g., `mt5_extra.json`) to stay under GitHub's 1 MB Contents API limit.

### 4. Independent Sunday Swings Scanner Feasibility
- **Yes — zero interference.** `KairoFeed` is a one-way publisher to the `feed` branch.
- An independent Sunday Swings scanner (separate script + Sunday UTC GitHub Actions workflow or read-only app tab) can read `feed/mt5.json` read-only for the 9 JustMarkets symbols and pull clearly labeled external reference data only for additional symbols outside the 9, without touching the VPS, `KairoFeed`, the `feed` branch, `kairo-alerts.yml`, or `spike.yml`.

### 5. External API Capabilities, Restrictions & Costs
| Provider | Cost | Auth / CORS | Coverage | Limits & Caveats |
|---|---|---|---|---|
| **Twelve Data** (`api.twelvedata.com`, wired in `kairo-data.js` & `alerts/check.mjs`) | \$0 free tier (paid Grow ~\$29/mo+) | API key (`TWELVE_KEY`), CORS OK | FX majors & crosses (`1min..1day`) | Free tier: **8 credits/min, 800 credits/day**; spot Gold (`XAU/USD`) requires a paid plan. Sufficient at \$0 for a paced Sunday Swings scan (e.g., 20 symbols × 3 TFs = 60 credits, ~7.5 min). |
| **Binance Public** (`data-api.binance.vision`, wired in `kairo-data.js` & `alerts/check.mjs`) | \$0 | No key, CORS OK | Crypto (`BTCUSDT`) & `PAXGUSDT` token proxy (`1m..1d`, volume) | High limits; no traditional FX crosses or spot FX spreads. |
| **Yahoo Finance** (`query2.finance.yahoo.com`, verified in `backtest/public_history.mjs`) | \$0 | No key, **no browser CORS** (server-side only) | FX crosses, `DX-Y.NYB`, metals (`GC=F`, `SI=F`), indices | Unofficial endpoint, no live bid/ask spread, minor FX bar quirks; must always be tagged `external_reference (non-broker)`. |

### 6. Safest Proposed Implementation (Awaiting Approval — Nothing Implemented Yet)
- **Phase A (zero cost, no VPS/PC access required):**
  1. Add an independent Sunday Swings scanner (`scanner/sunday_swings.mjs` + `.github/workflows/sunday-swings.yml`, read-only permissions for `feed` branch).
  2. Use JustMarkets `feed/mt5.json` first for the 9 broker symbols (never replacing broker data with external data).
  3. For additional crosses outside the 9, use paced Twelve Data free tier (with optional server-side Yahoo fallback) strictly tagged `External reference (non-broker)`.
  4. Add cross-pair quote conversion support in `KRisk.usdPer()` only for paper sizing (live execution remains disabled).
- **Phase B (future, when MT5 desktop access is available):**
  - Split additional broker-supported symbols into a separate `feed` file (e.g., `mt5_crosses.json`) to stay safely under GitHub's 1 MB Contents API limit.

## Current Implementation State
- **Synced with `origin/main`** (resumed from `76a305e`, Track 11 checkpoint 1 at `8304502`).
- **Track 11 Completed — Intermarket, Currency Strength, DXY, Adaptive Orthogonal Evidence & Portfolio Exposure (`47/47` tests passing, `ZERO_INNERHTML_OK`)**:
  1. **Intermarket Module (`kairo-intermarket.js`)**:
     - Strictly causal `closedBars(bars, tfSec, opts)` excluding forming bars and bars after `asOfSec`.
     - `currencyStrength`: ATR-normalized short (`H1` 12-bar / `M15` fallback) and medium (`D1` 5-bar / `H4` fallback) returns across `EURUSD`, `GBPUSD`, `AUDUSD`, `NZDUSD`, `USDJPY`, `USDCHF`, `USDCAD`, `XAUUSD`.
     - `dxyAnalysis` (direct `DXY` when present, otherwise synthetic ICE-weighted index across available USD majors) + `dxyAlignment` & `pairStrengthAlignment`.
     - `correlationMatrix` (rolling Pearson, default 30 closed `H1` returns, `D1` fallback) + `pairCorrelation`.
  2. **Orthogonal Evidence Weighting (`kairo-engine.js`)**:
     - Added `EVIDENCE_WEIGHTS` per `(horizon, type)` and `evaluateEvidence(setup, R, ctx)` across 6 orthogonal buckets: `structure`, `momentumTrend` (collapses context/setup/daily trend + EMA20/50 + ADX/DI into ONE bucket), `execution`, `intermarket` (collapses currency strength + DXY into ONE bucket), `news`, `empirical`.
     - Intermarket and news are strictly **supporting evidence only (`vetoApplied: false`)** — never automatic vetoes. Bounded `scoreDelta` (`[-25, +25]`) folded into `scoreCandidate()`.
     - Added `conditionalEntry` and `missingConfirmation` on non-ready opportunities and `compareHorizons()` ranked items.
     - `KEngine.read()` accepts `opts.intermarket`, `opts.newsRead`, `opts.journalStats`.
  3. **Portfolio Exposure Awareness & Correlated Sizing (`kairo-risk.js`)**:
     - Added `portfolioExposure(sym, dir, open, correlations, equityUsd)` aggregating net currency exposure, open risk, same-symbol duplicate detection, and correlation matches (`|r| >= 0.65` or shared currency direction).
     - Added `allowCorrelatedScaling` (default `false`, preserving Track 1 Test #1), `maxPortfolioRiskPct: 2`, `correlatedScaleFactor: 0.5`. When enabled, scales down risk budget and emits `CORRELATED_SCALED` instead of hard-blocking; hard-blocks on same-symbol duplicates, `MAX_OPEN`, or `PORTFOLIO_RISK` (`2%` ceiling).
  4. **5-Component Collaboration (`kairo-data.js`, `kairo-brain.js`, `index.html`)**:
     - `KData.intermarketSnapshot()` feeds `intermarket`, `newsRead`, and `journalStats` into `KData.engine()` -> `KEngine.read()`.
     - `KBrain.context()` exposes `intermarket`, `evidence_profile`, and `portfolio_exposure`; added `get_intermarket_context` local tool and exported `context()`.
     - `index.html` loads `kairo-intermarket.js` (and includes it in `#reload`), adds `#r_scale` checkbox in Risk settings, passes `correlations` into `KRisk.evaluate()`, and renders intermarket/evidence/scaling summaries safely via `textContent` (zero `innerHTML` sinks).
  5. **Causal Validation on Real Broker `/tmp/feed_mt5.json` (9 symbols, honest metrics)**:
     - Synthetic DXY (5 pairs): `bull` (`slope +2.47%`, `strength 1.781`, `regime: mixed`, `shortTrend: bear`).
     - Currency strength: `AUD:1.267, NZD:1.043, EUR:0.571, CHF:0.236, JPY:0.115, CAD:0.064, USD:-0.269, GBP:-0.359, XAU:-0.786`.
     - Correlations (rolling H1): `EURUSD/GBPUSD r=+0.788`, `EURUSD/USDCHF r=-0.791`, `XAUUSD/EURUSD r=+0.354`.
     - Swing H1 replay (24-bar forward): `n=9, avgR=-0.123R, maxDdR=4.0R, wins=4, losses=5`; hypothetical hard veto dropped `0` trades. Sample is far below `n>=30`: no statistical edge claimed, and no hard intermarket veto added.
  6. **Safety**: Live order execution remains disabled (`paper only`). No fabricated confidence scores or profitability claims.
- **Verified Tracks 1–10 + USDCHF.c Case Study** (preserved intact, `42/42` existing + `5/5` Track 11 = `47/47` passing):
  - Risk gate (`kairo-risk.js`), engine safety (`CFG.minStopATR`), paper journal (`kairo-journal.js`), grounded AI tools/number validation (`kairo-brain.js`), causal replay (`backtest/replay.mjs`), `position` horizon, `M30` timeframe, `candMomentum`, empirical walk-forward gating (`resolveEvidence` / `assessEvidence`), `KData.engine()` `opts.evidence` wiring, comparison UI (`#comp`), MT5 CSV/JSON workflow (`backtest/mt5_workflow.mjs`, `backtest/export_mt5_history.py`), and `AGENTS.md`.
- **Track 6 Completed in This Session**:
  1. **GBPUSD Analytical Consistency & Realistic Short-Duration Stops (`kairo-engine.js`)**:
     - Added per-horizon `maxStopATR` ceilings in `CFG.horizons`: `scalp: 2.0`, `intraday: 2.5`, `swing: 3.0`, `position: 3.5` (setup-timeframe ATRs). Setups exceeding their horizon ceiling are blocked with `WIDE_STOP` (`status === NO TRADE`) and expose `stopSetATR`.
     - Diagnosed why rolling-feed `GBPUSD` `scalp`/`intraday` produced few entries: not a hidden HTF suppression bug — triggered setups were mostly blocked by `RR` (`0.02R–0.58R` to nearest obstacle after spread) and `SPREAD` (`1.19–2.94` spreads wide), which are legitimate capital-preservation rejections.
     - Verified lower-timeframe counter-trend opportunities are allowed when `D1` trends opposite (flagged in `setup.against` and `comparison.conflicts`, never auto-blocked solely by `D1`).
     - Deduplicated competing candidates in `opportunity()` before picking `base.others`: triggered candidates deduplicate by `(type, dir, trigBar)` and non-triggered candidates deduplicate by `(state, type, dir, bucketed lo/hi)` using `max(1e-5, setupATR * 0.15)`. Eliminated duplicate `GBPUSD` intraday `sweep sell` entries in `others`.
  2. **Strictly Causal Optional Tick-Volume Diagnostics (`kairo-engine.js`)**:
     - Added `barVolumeDiag(bars, idx)` reading optional index `5` (tick volume) against the prior 10–20 closed bars (no self-dilution, zero lookahead). Returns `null` when volume is absent/unreliable (never fabricated).
     - Exposes `scan().volume` (`{last, avg, ratio, state}`), `scan().regime.volState`, and `setup.triggerVolume` (adding context notes to `reasonsFor` when `ratio >= 1.5` or `against` when `ratio <= 0.6`).
  3. **Cross-Horizon `say()` Parity, Chart Labels & Brain/Journal Parity (`kairo-engine.js`, `index.html`, `kairo-brain.js`)**:
     - Updated `KEngine.say(read, hz, name)` so non-auto horizons also report their own conflict checks and `Across horizons: <preferredReason>`.
     - Fixed chart overlay `oppFor()` in `index.html`: blocked/invalidated/missed setups no longer draw a line labeled `"ENTRY"` — they now render `"BLOCKED"`, `"INVALID"`, or `"MISSED"` in amber.
     - Fixed journal feature logging in `index.html`: `reg.label` (undefined) -> `reg.trend`.
     - Added `M30` voice/text command patterns (`thirty|30m|m30`) and mentioned `position` in fallback help text.
     - Updated `kairo-brain.js` `SYSTEM` prompt to all four horizons (`scalp`, `intraday`, `swing`, `position` + `M30`) and added `confirmation_status`, `competing_candidates`, `empirical_standing`, and `stop_setup_atr` to `context()`.
  4. **Safety**: Live order execution remains disabled (`paper only`). No uncalibrated win probabilities are presented.

- **Track 8 Completed — Stable Release (`e01be20` → Track 8, No Track 9 Initiated)**:
  1. **`triggerVolume` Propagation & Causal `H4` Derivation (`backtest/replay.mjs`)**:
     - Propagated `s.triggerVolume || null` onto `openTrade` and completed trade objects in `runReplay()`.
     - Preserved optional column-5 volume in `deriveM30FromM15` and added exported causal `deriveH4FromH1(h1)`.
  2. **Actual FX/Gold Public Historical Validation (`backtest/public_history.mjs`)**:
     - Added Yahoo Finance provider (`--provider yahoo`) for actual `GBPUSD=X`, `EURUSD=X`, and `GC=F` (COMEX Gold Futures proxy with real volume), strictly tagged `source: "external_yahoo_finance"`, `brokerSpecific: false`.
     - Added local disk caching under `/tmp/kairo_cache/` (6h TTL, `--no-cache` override), fixed `auditOk` and `maxDrawdownR` reporting, and added research-only `--scalp-diag` (`targetMode: "nearest"` vs `"beyond"` without altering production `CFG`).
  3. **Broker-vs-External Price & Freshness Distinction (`index.html`, `kairo-brain.js`)**:
     - `#src` now explicitly labels `Broker MT5` vs `External reference feed` with bar age (`fresh`, `Xm old`, `· stale for fast horizons`).
     - `KBrain.context()` now exposes `broker_feed` and `data_age_minutes`.
  4. **Safety & Primary Mission**: Kairo remains operational as an interactive multi-timeframe analysis assistant and trading tutor (`KB.teach`, `KB.standingLabel`, `KEngine.reassess`). Live order execution remains disabled (`paper only`). No manual MT5 exports or paid infrastructure required.

## Autonomous External FX/Gold Validation (`external_yahoo_finance`, `brokerSpecific: false`)
Ran `node backtest/public_history.mjs --provider yahoo --symbols GBPUSD,EURUSD,XAUUSD --scalp-diag --out /tmp/yahoo_fx_gold_validation.json` (`D1: 1000`, `H1: 2500`, `H4 (derived): 644–675`, `M15: 1800`, `M30 (derived): 901`, `M5: 2000`; **66 total replayed trades**):
- **Causal no-lookahead check**: `causalNoLookahead: true` on **9/9** `(symbol, horizon)` pairs.
- **Results (distinct from broker MT5 feeds; conservative spreads + \$7/lot commission)**:
  - `GBPUSD` (`GBPUSD=X`, `auditOk: false` — minor external FX bar quirks, `n=16`): `intraday` `n=6, avgR=-0.04R, maxDD=2.20R, cost=0.26R` (`untested`); `swing` `n=8, avgR=-0.49R, maxDD=5.13R, cost=0.06R` (`untested`); `position` `n=2, avgR=-1.02R, maxDD=2.04R, cost=0.03R` (`inconclusive`).
  - `EURUSD` (`EURUSD=X`, `auditOk: false`, `n=23`): `intraday` `n=8, avgR=-0.55R, maxDD=4.46R, cost=0.30R` (`inconclusive`); `swing` `n=10, avgR=-0.38R, maxDD=3.78R, cost=0.07R` (`inconclusive`); `position` `n=5, avgR=+0.24R, maxDD=1.01R, cost=0.02R` (`inconclusive`).
  - `XAUUSD` (`GC=F`, `auditOk: true`, real COMEX volume, `n=27`): `intraday` `n=8, avgR=-0.55R, maxDD=4.40R, cost=0.04R` (`range 7:-0.71R`, `vol: expanding 2:-1.02R, normal 6:-0.39R`); `swing` `n=14, avgR=-0.17R, maxDD=6.22R, cost=0.01R` (`breakout 2:+1.23R, range 9:-0.40R`, `vol: expanding 3:+0.49R, normal 6:-0.70R, thin 4:+0.35R, unknown 1:-1.00R`); `position` `n=5, avgR=-0.63R, maxDD=3.15R, cost=0.00R` (`vol: expanding 2:-0.21R, normal 3:-0.91R`). All `inconclusive`.
- **Scalping / Intraday Negative Expectancy Diagnosis (no overfitting, production `CFG` unchanged)**:
  - **Cost drag dominates short-duration FX**: `0.26R–0.30R/trade` on Yahoo intraday (`0.43R/trade` on Binance `EURUSDT` scalp) vs `0.02R–0.03R/trade` on position (~10–21× higher).
  - **On gold (`GC=F`)**, cost drag was tiny (`0.04R`), but `range` trades lost `-0.71R` (n=7).
  - Research-only `targetMode: "nearest"` vs `"beyond"` yielded **identical** counts and expectancy on all three pairs, so no parameter change is justified.

## Earlier Validation Snapshots (Preserved)
- **Binance public spot (`external_binance_spot`, `brokerSpecific: false`, 106 trades, `causalNoLookahead: 12/12`)**:
  - `BTCUSDT` (`n=42`): `scalp` −0.16R, `intraday` +0.12R, `swing` −0.35R, `position` −0.11R.
  - `PAXGUSDT` (`XAUUSD` proxy, `n=33`): `scalp` −0.49R, `intraday` +0.48R, `swing` −0.32R, `position` +0.76R.
  - `EURUSDT` (`EURUSD` proxy, `n=31`): `scalp` −0.86R (`cost 0.43R`), `intraday` +0.20R (`cost 0.29R`), `swing` −0.43R (`cost 0.08R`), `position` +0.44R (`cost 0.02R`).
- **Broker MT5 rolling feed (`GBPUSD`, `EURUSD`, `XAUUSD`, `causalNoLookahead: 12/12`)**: all rolling windows remained `n=0–5` (`untested`/`inconclusive`); pre-registered `KB.EVIDENCE` baseline (`OOS n=25–275`, all `REJECTED`/`INCONCLUSIVE`) remains preserved.

- **Track 9 Completed — Current-Market-First Intelligence, Dynamic Entry Revalidation & USC Cent-Account Risk**:
  1. **Causal Per-Timeframe Indicators & Developing Candles (`kairo-engine.js`)**:
     - Added strictly causal `emaSeries`, `adxCalc` (Wilder `ADX`, `+DI`, `-DI`, `diDir`, `diStrength`), and `calcIndicators` (`ema20`, `ema50`, `ema20Slope`, `priceVsEma20`, `momentum`) on closed bars inside `scan()`.
     - Added provisional `developing` candle summary (never fed into `scan()`) and `quote: {bid, ask, spread, spreadKnown}` on `KEngine.read()`.
  2. **Separated Execution States & Dynamic Entry Revalidation (`kairo-engine.js`)**:
     - Added `EXEC_STATUS`: `POTENTIAL SETUP`, `AWAITING CONFIRMATION`, `CONFIRMED — AWAITING ENTRY`, `READY TO EXECUTE`, `CONFIRMATION WEAKENED`, `REVALIDATION REQUIRED`, `ENTRY MISSED`, `SETUP EXPIRED`, `SETUP INVALIDATED`, `RISK BLOCKED`, `NO TRADE`.
     - Added per-horizon `maxSpreadTrgATR` (`scalp: 0.50`, `intraday: 0.45`, `swing: 0.35`, `position: 0.30`) with `SPREAD_VOL` blocking.
     - Implemented `KEngine.revalidateEntry(setup, R, ctx)` checking freshness, stop/expiry/missed, live executable price net R:R (no spread double-counting), `SPREAD_VOL`, closed-back-through `triggerLevel`, and strategy-relative sub-TF contradiction (never letting M1 alone kill a swing). Weakened/failed historical confirmations return to `STATUS.CONFIRM` with explicit `contradictions`, `restoreConditions`, and `invalidateConditions`.
     - Updated `compareHorizons()` to separate `bestExecutable` from `bestDeveloping`.
  3. **JustMarkets MT5 USC Cent-Account & Broker-Aware Risk (`kairo-risk.js`, `index.html`)**:
     - Added `accountType` (`standard` | `cent`), `accountCurrency` (`USD` | `USC`), `.c` suffix detection (`USDCHF.c`), `CENT_FACTOR = 0.01`, optional `brokerSpec` (`contractSize`, `tickSize`, `tickValue`, `minLot`, `maxLot`, `volumeStep`), `requireVerifiedSpec` (`SPEC_MISSING` block), and `executionState !== "READY TO EXECUTE"` gating.
     - Added `#r_acct` selector (`Standard (USD)` / `JustMarkets Cent (USC)`) in `#feedbox`.
  4. **Decision-First UI, Brain & Knowledge Parity (`index.html`, `kairo-knowledge.js`, `kairo-brain.js`)**:
     - `#comp` now leads with `Decision now · multi-horizon`, `Executable now` vs `Developing`, compact `Current MTF` summary (`D1..M1` direction + `ADX`), reassessment headline, contradictions, and ranked horizons with `executionState` and `spr %ATR`.
     - Cards display `Execution readiness`, original confirmation level, `Revalidation`, `To restore readiness`, live R:R, spread % of trigger ATR, and account currency (`USC` cent vs `USD`).
     - `KB.read()` and `KBrain.context()` expose `execution_state`, `thesis_state`, `trigger_state`, `decision`, `revalidation`, `developing_candles`, `timeframe_indicators`, and `account_type`/`account_currency`.
  5. **Regression Verification (`tests/track9.test.mjs`)**: Verified exact USDCHF failure case (`D1` bull ADX 66.49, `H4` consolidation, `H1` weak bear, `M15`/`M5` strong bear, price `0.86587` below confirmation `0.86670`, spread `1.4` pips): swing BUY returns `REVALIDATION REQUIRED` (`thesisState: "intact_weakened"`, never `READY TO EXECUTE`); scalp/intraday hit `SPREAD_VOL` (175% / 87.5% of ATR). All 13 required regression scenarios pass.

- **Track 10 Completed — Adaptive Entry Intelligence, USC Double-Conversion Guard & E2E Flow Verification**:
  1. **Adaptive Entry Intelligence (`kairo-engine.js`)**:
     - Added `ENTRY_CLASS` covering all 9 outcomes: `ORIGINAL ENTRY VALID`, `BETTER ENTRY DEVELOPING`, `BREAKOUT AND RETEST`, `NORMAL PULLBACK`, `LIQUIDITY SWEEP AND RECOVERY`, `FAILED BREAKOUT`, `ENTRY MISSED`, `PRICE CHASING`, `SETUP INVALIDATED`.
     - Implemented pure deterministic `KEngine.assessAdaptiveEntry(setup, rv, R, ctx)` wired into every return path of `revalidateEntry()` and exposed as `setup.adaptiveEntry`. Never auto-moves an entry to chase price; proposes strictly `conditional: true` revised entries only at fresh unbroken structural zones with `netRR1 >= cfg.minRR` and `risk <= maxStopATR * setupATR`.
  2. **JustMarkets USC Cent-Account Verification (`kairo-risk.js`)**:
     - Added `settings.balanceUsc` (single division by 100), `brokerSpec.tickValueCurrency` (`"USC"` vs `"USD"` so USD tick values are never divided by 100 again), `centConversionApplied`, `specVerified`, and `SPEC_ESTIMATED` note when unverified specs are used.
  3. **UI, Brain & Knowledge Parity (`index.html`, `kairo-brain.js`, `kairo-knowledge.js`)**:
     - Cards display `Entry assessment`, `Conditional revised entry` (when available), and `(estimated spec)` on the risk gate line. Zero `innerHTML` sinks.
     - `KBrain.context()` exposes `adaptive_entry` and `spec_verified`; `KB.read()` announces non-`KEEP_ORIGINAL` entry assessments.
  4. **Track 9 Live Pages Verification**: Confirmed `https://sammy1x0.github.io/kairo/` built and serving Track 9 (`c989477`, `r_acct=1`, `revalidate=1`, `cent=3`).

- **Real-World `USDCHF.c` JustMarkets Standard Cent Case Study (Verified)**:
  - Screenshot observations evaluated (explicitly distinct from live feed bars): `967.72 USC` (`$9.6772`), Buy Limit revised `0.86584 → 0.86620`, SL `0.86375`, TP `0.87315`, `0.01` lot, D1 bull (`ADX 66.49`, ATR `64.6` pips), H4 bull/consolidating (`ADX 12.16`, ATR `18.2` pips, support `0.86450–0.86500`), H1 weak bear (`ADX 16.93`), M15 recovering (`ADX 17.74`), M1 bull (`ADX 25.04`, ATR `0.8` pips).
  - **Findings**: Revising `0.86584 → 0.86620` is `WORSE_UNCONFIRMED` (risk increases `20.9 → 24.5` pips, net R:R drops while `H1` remains bearish); `M1` recovery is preliminary only (`preliminaryLtfOnly: true`); stop is structurally well-sized for `H4` (`1.35× H4 ATR`, `0.38× D1 ATR`); resting Buy Limit carries `prematureFillRisk: true`; `M1` scalp is blocked by `SPREAD_VOL` (`175%` of M1 ATR at `1.4`-pip reference spread). Estimated cent risk at `0.01` lot is `~2.99 USC` (`0.31%`); max 1% sizing is `0.03` lot (`~8.97 USC`, `0.93%`).
  - **Two surgical fixes applied**:
    1. Added `ENTRY_CLASS.AWAITING_RECONFIRM` (so revalidation without a valid revised zone no longer mislabels as `BETTER ENTRY DEVELOPING`) and exported `KEngine.compareEntryRevision(originalSetup, revisedEntry, R, ctx)`.
    2. Computed `KRisk` `lossAccount` and `lossPct` from unrounded `rawLossUsd` (fixing cent rounding drift, e.g., `98.42 USC` vs `98 USC`).

## Modified / Added Files (Track 10 + Case Study)
- `kairo-engine.js`
- `kairo-risk.js`
- `index.html`
- `kairo-brain.js`
- `kairo-knowledge.js`
- `tests/track9.test.mjs`
- `tests/track10.test.mjs` (new)
- `CHECKPOINT.md`
- `KAIRO_HANDOFF.md`

## Test Results
- `node --test tests/*.test.mjs`: **42/42 passing** (Track 9 cent precision assertion updated from `98` to exact `98.42 USC`; Track 9+10: `8/8` passing).

## Known Limitations & Release Status
- Live order execution remains **disabled (`paper only`)**.
- Case-study indicator values came from user-reported screenshots, not live feed candles or live JustMarkets bid/ask quotes/symbol specs (`SPEC_ESTIMATED` tagged when live `brokerSpec` is absent).
- No strategy has passed full out-of-sample validation (`OOS n >= 30`, `Holdout n >= 15`, positive net expectancy).

## Continuation Reference
Review settled paper-journal trades in `KJournal` or supply live JustMarkets `brokerSpec` (`contractSize`, `tickSize`, `tickValue`, `tickValueCurrency`) to `KRisk.evaluate()`. Never alter production strategy parameters based on small samples.

## Track 15 Final Polish — Modal-Free Inline iOS Settings & Live Pages Verification (2026-12-23)
- Replaced the legacy `openLegacy` / `openFeed()` modal popup inside `kairo-v3.js` `renderSettingsSub()` for `ai`, `apis`, `voice`, `data`, and `risk` with direct inline controls built via `mk()` / `textContent` (zero `.innerHTML =` sinks).
- Preserved all existing `localStorage` keys (`KGoogle.setKey`, `KBrain.setKey`, `KBrain.setModel`, `KData.setKey`, `KRisk.settings()`/`KRisk.save()`, `kairo_voice`) and kept `<dialog id="feedbox">` DOM IDs intact in `index.html` for backward compatibility.
- Added assertion in `tests/track15.test.mjs` ensuring `kairo-v3.js` does not invoke `openFeed(`.
- Test suite: `node --test tests/*.test.mjs` → **63/63 passing**, `ZERO_INNERHTML_FINAL_OK`.
- Known honest limitation: physical microphone capture and live Gemini Live API WebSocket audio round-trip with the user's private Google AI key cannot be tested in this headless sandbox and require verification on the user's device.
- Live execution remains **disabled (`paper only`)**.

## Track 16 — Interactive AI, Markets Restructuring & Precision UX (2026-12-23)
- **Markets Restructuring (`index.html`, `kairo-v3.js`):**
  - Exact vertical order: `#head` (prominent `#v3SymSearch` with symbol + name + `MT5`/`EXT` pill, `#sprice`/`#schg`, TF `#tabs`, `#indBar`) → `#cwrap` (interactive candlestick chart + `#chartZoomBar` `−`/`+`/`Reset` + `#indReadout`) → `#board` Market Watch grid (auto-loaded silently via `boardTick(false)` on Markets entry) → `#mktChecksSection` (hidden until symbol selected) → `#mktAnalysisSection` (hidden until symbol selected, active strategy only in `#cards`).
  - Safe-area header padding fix (`env(safe-area-inset-top)`) + crisp 40×40 `.v3headergear`.
  - Markets completely silenced via `isMarketsSilent()` in `speak()`, `speakDevice()`, `sayAll()`, `setMode()`, and `analyse()`. Stale `runId` clearing protects rapid instrument switching.
- **Causal Indicators & Chart Interaction (`kairo-chart.js`, `index.html`):**
  - Added strictly causal `atrSeries`, `rsiSeries`, `adxSeries` (`adx`/`plusDI`/`minusDI`), `adrValue`, and `sliceWindow`.
  - Added `#indBar` toggles (`EMA 20/50`, `ATR`, `ADX`, `ADR`, `RSI`, `Vol`, `S/R`, `Zones`, `BOS/Sweep`), lower oscillator sub-panel (`RSI` + `ADX/+DI/-DI`), Volume histogram, `#indReadout` live strip, wheel zoom, touch pinch-to-zoom, drag-to-pan, and crosshair inspection.
- **Conversational AI & Single Active Chart (`kairo-chart.js`, `kairo-v3.js`, `kairo-live-voice.js`):**
  - Upgraded `KChart.parseIntent()` with spoken aliases (`pound dollar`, `dollar swiss`, `euro dollar`, `dollar yen`, etc.), `wantsClose`, `ambiguous`, and `focus`.
  - Added single active `#v3ActiveChart` stage on Home (replaces prior chart; zero chart stacking in `#v3ChatThread`), 4-step progressive visual demonstration (`runProgressiveDemo`), `chartAction()` (`open|close|set_tf|zoom|layers|compare|reset`), and clean close lifecycle (`"okay, thank you"` closes chart while keeping voice available).
  - Added read-only `control_chart` Gemini Live tool dispatching `kairo:chart-action`.
- **Tests:** `node --test tests/*.test.mjs` → **66/66 passing, 0 failed**, **`TRACK16_ALL_PASS_ZERO_XSS`**.
- **Honest Limitations:** Physical microphone capture and live Gemini Live API WebSocket audio round-trip with the user's private Google AI key cannot be tested in this headless sandbox and require verification on the user's device. Automated live order execution remains **disabled (`paper only`)**.
- **Live 390×844 Verification Fix:** Overrode legacy mobile `#stage { order: 2; }` and `#corebox { order: 1; }` with `order: 0 !important` (`main > aside { order: 1 !important; }`) and tightened `#board` `X/6` badges + `#tabs` button padding so both Markets and Home follow the exact vertical hierarchy with zero clipping.

## Track 17 — Autonomous Market Intelligence, Voice Reliability, Complete Settings & Mobile Experience (2026-12-23)
- **Stage 1 (`0260418`):** Created `kairo-intel.js` (`KIntel` canonical 20-instrument registry + incremental cache + honest 24/7 VPS vs browser-suspension disclosure). Updated `KData.board()` to keep closed/stale markets visible. Added `#boardFilterBar` (search + `All`/`★`/`Majors`/`Metals`/`Crypto`/`FX Crosses`), instant cached selection (`selectInstrumentCached()`), and `KIntel.start(60000)` on boot.
- **Stage 2 (`e67e931`):** Added `KChart.TF_SEC`, `KChart.validateTfInterval()` (catches M5/M15 mislabeled as H4/H1), causal `trendline` layer, `clearDrawings()`, all available TFs in `createInlineCard()`, strict TF heading/button sync, and `KIntel` cache-first dynamic chart actions in `kairo-v3.js`.
- **Stage 3 (`d611efc`):** Fixed mic feedback/cracking with zero-gain `GainNode` (`silentGain.gain.value = 0`), added 45ms PCM jitter buffer in `schedulePcm24k()`, single-owner `audioGen` lock, `interrupted` state, `bargeIn()` (`kairo:barge-in` cancels chart timers), `speakFallback()`, `queueNews()`/`drainNews()` (wired into `sayAll()` & `boardTick()`), `testMic()`, `testSpeaker()`, and hid `#v3ChatThread` on `#page-home`.
- **Stage 4:** Completed all 11 functional iOS Settings subpages with persistent `kairo_prefs` (`applyPrefs()`/`savePrefs()`), live broker feed test, mic/speaker diagnostics, conversation history viewer/clear inside Security & Privacy, honest `localStorage` security disclosure, and `tests/track17.test.mjs`.
- **Automated Verification:** `node --test tests/*.test.mjs` → **70/70 passing, 0 failed**, **`TRACK17_ALL_PASS_ZERO_XSS`**.
- **iPhone Chrome `ERR_CONNECTION_FAILED` Assessment:** GitHub Pages `https://sammy1x0.github.io/kairo/` is healthy (`status: "built"`, `https_enforced: true`, no service worker `sw.js` blocking cache, valid `manifest.webmanifest`). When Chrome on iPhone shows `ERR_CONNECTION_FAILED` while ChatGPT's in-app browser loads the same URL, the cause is typically Chrome's iOS network/DNS/VPN/Private Relay/TLS cache, Wi-Fi vs cellular routing, or a stale cached error in Chrome — not a GitHub Pages outage. Note that separate browser contexts (Chrome vs Safari vs in-app browser) have isolated `localStorage`, so API keys saved in one browser must be re-entered in another.
- **Honest Limitations:** Physical iPhone microphone, speaker output, barge-in echo cancellation, and live Gemini Live API audio round-trip with the user's private Google AI key cannot be tested in this headless sandbox and require physical-device verification. Automated live order execution remains **disabled (`paper only`)**.

## Track 18 — Complete System Reliability, Live Market Intelligence & 24/7 Autonomous Operations (2026-12-24)
- **Stage 1 (`67f4577`):** Fixed Markets→Discover redirect (`v3SymDrawer` and `BROKER_SYMBOLS` gates in Discover/Watchlist/Portfolio), added `TYPICAL` spreads for all 11 external FX crosses, cleared stale chart canvas on switch (`data = null; draw();`), made `execToolCall()` async awaiting `window.KV3.chartAction()`, and synced `#v3ActiveStagePill` on in-place TF switches.
- **Stage 2 (`8f62d10`):** Root cause of XAUUSD `READY TO EXECUTE` (score 81): `data/weekly-scan.json` had 3 imminent high-impact USD events (`New Home Sales` in 59m, `EIA Crude` in 89m) and >18h snapshot age with no downgrade gate. Added downgrade gates (`EVENT RISK — WAIT`, `CONFIRMATION WEAKENED`, `RISK BLOCKED`), `KWeekly.revalidatePick()`, causal `KWeekly.detectDoubleTopBottom()`, and causal `KChart.vwapSeries()`.
- **Stage 3 (`a0b66c8`):** Built `scanner/continuous_intel.mjs` + `.github/workflows/continuous-intel.yml` (`*/15 * * * 1-5`, `0 */4 * * 0,6`, `workflow_dispatch`), generated live `data/intel-snapshot.json` (**20/20 symbols**, `brokerOk: true`, `externalOk: true`, `errors: []`, `3391ms`), and wired `KIntel.ingestSnapshot()`.
- **Stage 4:** Upgraded `KRisk.evaluate()` with `accountSurvivalMessage` (`"No suitable trade for your current account size."` on `MIN_LOT`), `AVERAGING_LOSER`, and `MARGIN_LOW`/`MARGIN_WARN`. Added `tests/track18.test.mjs`.
- **Tests:** `node --test tests/*.test.mjs` → **74/74 passing, 0 failed**, **`TRACK18_ALL_PASS_ZERO_XSS`**.
- **Paper-only lock:** Automated live trade execution remains disabled; `KairoFeed`/VPS/`feed` branch untouched; zero credentials committed.

## Post-Track 18 Full Audit & Weekend/Reliability Polish (2026-12-27)
- **Weekend / delayed broker chart fix (`kairo-data.js`):** Removed the hard `return null` when `mt5.json` is >25m old (`staleFeed: true` instead) so all 9 JustMarkets MT5 charts remain viewable on weekends instead of failing with a missing Twelve Data key error, while `data_age_min > 45` still enforces `NO TRADE`. Guarded missing `M15` frames in `KData.read()`.
- **Zero stale canvas bleed (`index.html`):** Cleared `data = null; resetChartView();` and updated `#v3SymSrc` at the start of `analyse(sym)`.
- **Full weekly revalidation parity (`index.html`, `kairo-v3.js`):** Wired `KWeekly.revalidatePick()` into `renderWeekly()` as well as `renderDiscoverTab()`, refreshed Discover revalidation on every revisit, and added `kairo-intel.js` to the cache-busting reload list.
- **Live 24/7 health:** `data/intel-snapshot.json` verified live (`20/20` symbols, `brokerOk: true`, `externalOk: true`, `errors: []`).
