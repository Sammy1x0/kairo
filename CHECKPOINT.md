# Kairo Progress Checkpoint

Updated: 2026-12-22

## Status
- **Tracks 1–4**: Preserved and verified (`16/16` baseline tests passing).
- **Track 5 (Verified — `5/5` tests in `tests/track5.test.mjs`, `21/21` total)**:
  - `kairo-engine.js`: `resolveEvidence` + `assessEvidence` (OOS/holdout expectancy, sample size `n>=30`/`15`, max drawdown `<=8R`, cost inclusion), `confirmationStatus`, `comparison.actionable`, lower-vs-higher timeframe conflict reporting, contradiction blocks (`CONTRADICTION`), `opts.closedOnly` zero-lag replay mode.
  - `kairo-knowledge.js` & `kairo-data.js`: `KB.evidenceMap` / `KB.importEvidence` wired into `KData.engine()` (`opts.evidence`); causal `M15 -> M30` aggregation (`deriveM30`).
  - `kairo-risk.js`, `kairo-journal.js`, `alerts/check.mjs`: `position` staleness (`21600s`) and `M30` (`1800s`) parity.
  - `index.html`: `#comp` comparison card (`preferredReason`, `conflicts`, confirmation/actionability badge, clickable `rankedHorizons`), per-card `Confirmation`, `Empirical standing`, `Competing on <horizon>`, dynamic `#tabM30`, zero DOM XSS sinks, live execution disabled.
  - `backtest/replay.mjs`, `backtest/mt5_workflow.mjs`, `backtest/export_mt5_history.py`: `position` & `momentum` causal replay, strategy/evidence breakdowns, `avgCostR`, MT5 CSV/JSON import + audit + walk-forward validator.
- **Track 6 (Verified — `5/5` tests in `tests/track6.test.mjs`, `26/26` total)**:
  - `kairo-engine.js`: per-horizon `maxStopATR` (`scalp:2.0`, `intraday:2.5`, `swing:3.0`, `position:3.5`) with `WIDE_STOP` block + `stopSetATR`, candidate deduplication before `others`, strictly causal optional tick-volume diagnostics (`barVolumeDiag`, `scan().volume`, `regime.volState`, `setup.triggerVolume`), and cross-horizon conflict/context reporting in `KEngine.say()` for non-auto horizons.
  - `index.html`: chart line label parity (`BLOCKED`/`INVALID`/`MISSED` instead of `ENTRY`), journal `reg.trend` fix, `M30` voice/text command patterns, zero DOM XSS sinks.
  - `kairo-brain.js`: 4-horizon `SYSTEM` prompt (`position` + `M30`) and Track 5/6 fields (`confirmation_status`, `competing_candidates`, `empirical_standing`, `stop_setup_atr`) in `context()`.
  - Real MT5 validation (`GBPUSD`, `EURUSD`, `XAUUSD`): `causalNoLookahead: true` on all 12 `(symbol, horizon)` pairs; all rolling-window pairs kept at `untested` / `inconclusive`.
- **Track 7 (Verified — `4/4` tests in `tests/track7.test.mjs`, `30/30` total)**:
  - `backtest/public_history.mjs`: autonomous free Binance public OHLCV + volume walk-forward validator (`BTCUSDT`, `PAXGUSDT`, `EURUSDT`, tagged `external_binance_spot` / `brokerSpecific: false`). Validated 106 trades, `causalNoLookahead: true` on all 12/12 pairs; all cells stayed `inconclusive`/`untested`.
  - `kairo-engine.js`: `KEngine.reassess(prevRead, nextRead)` detecting daily flips, status changes, side flips, block changes, preferred horizon shifts, and conflict changes.
  - `kairo-knowledge.js` & `kairo-brain.js`: 7-TF/4-horizon `KB.RULES` update, `KB.standingLabel()` (technical-vs-empirical distinction), `KB.teach()` grounded owner lessons (`teach me`, `bullish vs bearish`).
  - `index.html`: live reassessment wired into `watchTick()` and rendered safely via `textContent` in `#comp` (`.creass`), zero DOM XSS sinks.
- **Track 8 — Stable Release (Verified — `4/4` tests in `tests/track8.test.mjs`, `34/34` total)**:
  - `backtest/replay.mjs`: `triggerVolume` propagated onto completed trades; `deriveH4FromH1` added and volume summed in `deriveM30FromM15`.
  - `backtest/public_history.mjs`: Yahoo Finance provider (`GBPUSD=X`, `EURUSD=X`, `GC=F` with real volume, `brokerSpecific: false`), `/tmp/kairo_cache/` caching, `auditOk` + `maxDrawdownR` fixes, research-only `--scalp-diag` (`nearest` vs `beyond` identical). Validated 66 trades, `causalNoLookahead: 9/9`.
  - `index.html` & `kairo-brain.js`: explicit `Broker MT5` vs `External reference feed` + freshness display (`broker_feed`, `data_age_minutes`), zero DOM XSS sinks.
- **Track 9 — Real-Time Intelligence, Entry Revalidation & USC Cent Risk (Verified — `4/4` tests in `tests/track9.test.mjs`, `38/38` total)**:
  - `kairo-engine.js`: causal `EMA20`/`EMA50`, Wilder `ADX`/`+DI`/`-DI`, `momentum`, provisional `developing` candles, `EXEC_STATUS`, `maxSpreadTrgATR` (`SPREAD_VOL`), `KEngine.revalidateEntry()`, `bestExecutable` vs `bestDeveloping`.
  - `kairo-risk.js`: JustMarkets USC cent-account sizing (`accountType`, `accountCurrency`, `.c` suffix, `CENT_FACTOR`), optional `brokerSpec`, `requireVerifiedSpec` (`SPEC_MISSING`), and `executionState` gating.
  - `index.html`, `kairo-knowledge.js`, `kairo-brain.js`: Decision-first UI (`Decision now`, `Executable now` vs `Developing`, `Current MTF` ADX summary, `#r_acct` selector), revalidation explanations, zero DOM XSS sinks.
  - Verified exact USDCHF failure case returns `REVALIDATION REQUIRED` (never `READY TO EXECUTE`) and scalp/intraday hit `SPREAD_VOL`. Live execution disabled (`paper only`).
- **Track 10 — Adaptive Entry Intelligence & E2E Verification (Verified — `3/3` tests in `tests/track10.test.mjs`, `41/41` total)**:
  - `kairo-engine.js`: `ENTRY_CLASS` (all 9 classifications) + `assessAdaptiveEntry()` wired into every `revalidateEntry()` path; never chases price, strictly `conditional: true` revised entries.
  - `kairo-risk.js`: `balanceUsc`, `tickValueCurrency`, `centConversionApplied`, `specVerified`, and `SPEC_ESTIMATED` note (prevents double cent conversion).
  - `index.html`, `kairo-brain.js`, `kairo-knowledge.js`: Entry assessment, conditional revised entry, `(estimated spec)` tag, `adaptive_entry`/`spec_verified` in `KBrain.context()`, zero DOM XSS sinks.
  - Verified live Pages built at Track 9 (`c989477`) and full E2E pipeline (`KData -> KEngine -> KRisk -> KJournal -> KB -> KBrain`).
- **Real-world `USDCHF.c` Case Study (Verified — `42/42` total)**:
  - `kairo-engine.js`: added `ENTRY_CLASS.AWAITING_RECONFIRM` and `KEngine.compareEntryRevision()` (`preliminaryLtfOnly`, `prematureFillRisk`, `WORSE_UNCONFIRMED` verdict).
  - `kairo-risk.js`: fixed USC cent rounding drift by computing `lossAccount` / `lossPct` from unrounded `rawLossUsd`.
  - Added reproducible `USDCHF.c` screenshot-based regression test in `tests/track10.test.mjs`.
- **Track 11 — Intermarket, Currency Strength, DXY, Orthogonal Evidence & Portfolio Exposure (Verified — `5/5` tests in `tests/track11.test.mjs`, `47/47` total)**:
  - `kairo-intermarket.js`: strictly causal `currencyStrength`, synthetic/direct `dxyAnalysis`, `correlationMatrix`, `pairStrengthAlignment`, `dxyAlignment`, `analyze`.
  - `kairo-engine.js`: `EVIDENCE_WEIGHTS`, 6-bucket orthogonal `evaluateEvidence()` (collapses trend/momentum indicators and currency strength/DXY; intermarket/news strictly supporting-only, never vetoes), `conditionalEntry`/`missingConfirmation`, `KEngine.read()` accepts `opts.intermarket`/`opts.newsRead`/`opts.journalStats`.
  - `kairo-risk.js`: `portfolioExposure()`, `allowCorrelatedScaling` (default `false` preserving Track 1 Test #1), `maxPortfolioRiskPct: 2`, `correlatedScaleFactor: 0.5`, `CORRELATED_SCALED` note, `PORTFOLIO_RISK` hard ceiling.
  - `kairo-data.js`, `kairo-brain.js`, `index.html`: full 5-component collaboration, `get_intermarket_context` tool, exported `KBrain.context()`, `#r_scale` toggle, XSS-safe (`ZERO_INNERHTML_OK`) intermarket/evidence/scaling UI.
  - Causal MT5 snapshot validation (9 symbols): `EURUSD/GBPUSD r=0.788`, `EURUSD/USDCHF r=-0.791`, synthetic DXY `bull +2.47%`; swing H1 24-bar replay `n=9, avgR=-0.123R, maxDdR=4R, wins=4, losses=5` (sample too small for statistical edge or hard veto). Paper-only execution preserved.
- **Track 12 — Phase A Independent Weekly Swing Scanner (Verified — `5/5` tests in `tests/track12.test.mjs`, `52/52` total)**:
  - `kairo-weekly.js`, `scanner/sunday_swings.mjs`, `.github/workflows/sunday-swings.yml`, `data/weekly-scan.json`, `kairo-risk.js` (`quoteToUsd`), `index.html` (`#navWeekly`, `#weeklyPage`, `#wScanBtn`, zero `innerHTML`).
  - Strictly read-only on `feed` branch; JustMarkets MT5 priority for 9 symbols + 11 external FX crosses tagged `requiresBrokerVerification: true`.
  - Manual scan today (`Wed, 23 Dec 2026, 15:01 WAT`): 20 scanned (9 broker, 11 external), 0 rejected, top 3 paper picks (`XAUUSD SELL`, `USDCHF BUY`, `CADJPY BUY [ext]`). Sunday 20:00 `Africa/Lagos` auto-schedule active; live execution disabled.
- **Track 13 — Kairo V3 Complete UI & Interactive AI Workspace (Verified — `4/4` tests in `tests/track13.test.mjs`, `56/56` total)**:
  - `kairo-chart.js` (`KChart`: causal `emaSeries`, `detectFVG`, `detectOrderBlocks`, `parseIntent`, multi-instance `render`, interactive inline chat cards + dual-TF compare), `kairo-brain.js` (`render_chart` + `analyze_portfolio` tools), `kairo-v3.js` (`KV3`), and `index.html` (6 routed workspaces, persistent mobile `#bottomNav`, searchable 20-pair drawer, fullscreen chart, 5-tab Discover hub, Intelligence/News, honest read-only Paper Portfolio, iPhone-style Settings).
  - Figma required login in remote browser; V3 built with Kairo dark glassmorphism palette and ready for screenshot-based fine-tuning. Zero `innerHTML` sinks across `index.html`, `kairo-chart.js`, `kairo-v3.js`. Paper-only execution preserved.
- **Track 14 — Secure Read-Only MT5 Portfolio Monitoring & Integration (Verified — `4/4` tests in `tests/track14.test.mjs`, `60/60` total)**:
  - VPS `KairoFeed` extension without desktop access confirmed blocked (no SSH/RDP/web compiler); MetaApi supports JustMarkets `USC` read-only Investor password but is paid after trial for 24/7 use.
  - Built `kairo-portfolio.js` (`private_endpoint`, `metaapi_readonly`, `manual_snapshot`, `paper_journal`), strictly read-only (`readOnly: true`, never calls `/trade`, zero credentials/account data in GitHub). Integrated into `KBrain.context()`, chart `POS ENTRY`/`POS SL`/`POS TP` overlays, and V3 Portfolio workspace. Zero `innerHTML` sinks.
- **Track 15 — Kairo Premium Product Transformation (Verified — `3/3` tests in `tests/track15.test.mjs`, `63/63` total)**:
  - `kairo-live-voice.js` (`KLiveVoice`: Gemini Live API `v1beta` `BidiGenerateContent` WebSocket, `gemini-live-1` / `gemini-4-live`, 16kHz PCM16 mic + 24kHz playback, VAD barge-in, tool calls, latency measurement, reconnect, cleanup + continuous Web Speech fallback).
  - Exact design tokens (`#080B14`, `#111827`, `#60DFFF`, `#9278FF`, `#F5F7FC`, `#9CAAC0`, `#34D399`, `#FB647C`, `#F5C76B`), strict `#corebox` isolation to `#page-home`, floating translucent `#bottomNav`, Apple Wallet Portfolio hero (`Hide`/`Show`, `USD`/`USC`/`NGN`), 11 native iOS Settings subpages, zero `innerHTML` sinks.
  - Replaced legacy `openFeed()` modal calls inside `kairo-v3.js` Settings subpages (`ai`, `apis`, `voice`, `data`, `risk`) with direct inline controls bound to existing `KGoogle`, `KBrain`, `KData`, `KRisk`, and `KVoice` storage keys (zero key loss, zero `innerHTML` sinks, `<dialog id="feedbox">` preserved untouched for legacy DOM compatibility).
  - Visually verified at `390×844` iPhone viewport (0 horizontal overflow) and fixed `var(--cyan)`, `#v3SymSearch` visibility, dark `button.go`/`select` styling, scroll reset, placeholder clip, and bottom padding. Hardware mic / live Gemini Live audio round-trip require user's device + key.

## Validation Command
```bash
node --test tests/*.test.mjs
```
(`63/63` passing, `ZERO_INNERHTML_FINAL_OK`)

## Details & Next Steps
See `KAIRO_HANDOFF.md` and `AGENTS.md`.

## Track 16 — Stage 1 Checkpoint (Markets Hierarchy, Selector, Safe Areas & Silence)
- Baseline: Track 15 (`21eadd7`, Pages `built`, 63/63 tests).
- Exact vertical Markets hierarchy implemented in `index.html`:
  1. Prominent `#v3SymSearch` selector (symbol + name + `MT5`/`EXT` source pill) + `#sprice`/`#schg` + TF `#tabs` + `#indBar`.
  2. `#cwrap` interactive chart + `#chartZoomBar` (`−`, `+`, `Reset`) + `#indReadout`.
  3. `#board` Market Watch grid directly beneath chart (auto-loaded via `boardTick(false)` on Markets entry).
  4. `#mktChecksSection` (hidden until symbol selected: `#prog`, `#steps`, `#daily`).
  5. `#mktAnalysisSection` (hidden until symbol selected: `#verdict`, `#comp`, `#bias`, single active strategy in `#cards`, `#desk`, `#src`).
- Fixed iPhone safe-area header padding and 40×40 high-contrast `.v3headergear` Settings button.
- Silenced Markets completely (`isMarketsSilent()` guards `speak`, `speakDevice`, `sayAll`, `setMode`, `analyse`).
- Added `runId` stale-clearing protection in `analyse()`.
- Added `#v3ActiveChart` single-stage slot inside `#page-home` (wired in Stage 3–4).
- Next: Stage 2 (causal ATR/RSI/ADX/ADR/Volume + zoom/pan/pinch/crosshair controls in `kairo-chart.js` and `index.html`).

## Track 16 — Stage 2 Checkpoint (Causal Indicators, Oscillator Panel, Zoom/Pan/Pinch & NLU)
- Added strictly causal `atrSeries`, `rsiSeries`, `adxSeries` (`adx`/`plusDI`/`minusDI`), `adrValue`, and `sliceWindow` in `kairo-chart.js` (zero look-ahead).
- Upgraded `KChart.parseIntent` with natural spoken aliases (`pound dollar`, `dollar swiss`, `euro dollar`, `dollar yen`, etc.), `wantsClose`, `ambiguous`, and `focus`.
- Added `#indBar` toggles (`EMA 20/50`, `ATR`, `ADX`, `ADR`, `RSI`, `Vol`, `S/R`, `Zones`, `BOS/Sweep`), `#indReadout` live strip, lower oscillator sub-panel (`RSI` + `ADX/+DI/-DI`), `#chartZoomBar` (`−`, `+`, `Reset`), wheel zoom, touch pinch-to-zoom, drag-to-pan, and crosshair inspection to main `#chart` in `index.html`.
- Exposed `setTf`, `setZoom`, `setLayers`, `getState` on `KChart.createInlineCard()`.
- Next: Stage 3–4 (single active `#v3ActiveChart` workspace on Home, progressive visual explanation, clean close lifecycle on `"thank you"`, and `control_chart` Gemini Live voice tool).

## Track 16 — Stage 3–4 Checkpoint (Complete — `66/66` tests, ZERO `.innerHTML =`)
- Added `control_chart` tool in `kairo-live-voice.js` (`kairo:chart-action`).
- Added single active `#v3ActiveChart` stage, `runProgressiveDemo` (4-step reveal), `chartAction()`, `closeActiveChart()`, ambiguous clarification, and `getRoute()` in `kairo-v3.js`.
- Added `tests/track16.test.mjs` (3/3 passing; full suite **66/66 passing**).
- Next: verify GitHub Pages build & run one final live `390×844` iPhone verification pass.
- **Mobile CSS order fix:** Overrode legacy `@media (max-width:1040px)` `#stage { order: 2; }` and `#corebox { order: 1; }` with `order: 0 !important` (and `main > aside { order: 1 !important; }`) plus tightened 2-column `#board` `X/6` badges and `#tabs` button padding for clean `390×844` iPhone fit.

## Track 17 — Stage 1 Checkpoint (Canonical 20-Instrument Registry & Autonomous `KIntel` Engine)
- Created `kairo-intel.js` (`KIntel`): canonical 20-instrument registry (9 JustMarkets MT5 + 11 external FX crosses), incremental cached market intelligence store, category/query/favorite filtering, honest 24/7 VPS vs browser-suspension disclosure, zero AI/TTS calls.
- Updated `kairo-data.js` `board()` to retain closed/stale broker markets with `marketClosed`/`stale`/`ageMin` instead of silently hiding them.
- Wired `kairo-intel.js` into `index.html`: `#boardFilterBar` (search + `All`/`★`/`Majors`/`Metals`/`Crypto`/`FX Crosses`), all 20 instruments rendered in `#board`, instant cached selection via `selectInstrumentCached()` (zero AI, zero voice), and automatic `KIntel.start(60000)` on boot.
- Next: Stage 2 (chart TF/interval validation, heading sync, causal trendline/clear drawings, unified NLU).

## Track 17 — Stage 2 Checkpoint (TF/Interval Validation, Heading Sync, Trendline & Dynamic Chart Control)
- Added `KChart.TF_SEC`, `KChart.validateTfInterval(bars, expectedTf)` (catches M5/M15 mislabeled as H4/H1), causal `trendline` layer, `clearDrawings()`, and full `availTfs` display (removed `.slice(0,5)`) in `kairo-chart.js`.
- Fixed `createInlineCard()` `setTf()` to keep chart heading, active TF button, and actual candle data strictly synchronized.
- Upgraded `KChart.parseIntent()` with `clearDrawings` and `trendline` detection and `switch`/`what about` routing.
- Wired `KIntel` cache-first lookup, `clear_drawings`, dynamic focus vs overview progressive actions, and live caption sync in `kairo-v3.js`.
- Next: Stage 3 (audio cracking fix, single-owner audio controller, genuine barge-in, news interruption queue, and clean Home workspace hiding `#v3ChatThread`).

## Track 17 — Stage 3 Checkpoint (Audio Cracking Fix, Single-Owner Barge-In, News Queue & Clean Home)
- Fixed mic feedback/cracking in `kairo-live-voice.js` with a zero-gain `GainNode` (`silentGain.gain.value = 0`) between `procNode` and `inCtx.destination`.
- Added 45ms jitter-buffer lead-in in `schedulePcm24k()` to eliminate PCM underrun cracking.
- Added single-owner `audioGen` lock, `interrupted` state, `bargeIn()`, `speakFallback()`, `queueNews()`/`drainNews()`/`getQueuedNews()`, `configure()`, `testMic()`, `testSpeaker()`, and duplicate-WS cleanup in `kairo-live-voice.js`.
- Guarded `sayAll()` in `index.html` to queue background speech silently during active `KLiveVoice` sessions.
- Hid `#v3ChatThread` on `#page-home` so old transcripts never accumulate beneath Kairo's face/chart; wired `kairo:barge-in` to cancel pending demo timers in `kairo-v3.js`.
- Next: Stage 4 (complete functional controls across all 11 iOS Settings subpages + persistent `kairo_prefs` + `tests/track17.test.mjs`).

## Track 17 — Stage 4 Checkpoint (Complete — `70/70` tests, ZERO `.innerHTML =`)
- Completed all 11 functional iOS Settings subpages with persistent `kairo_prefs` (`loadPrefs`/`savePrefs`/`applyPrefs`), broker feed test, mic/speaker diagnostics, conversation history viewer/clear in `privacy`, and `tests/track17.test.mjs` (`4/4` passing; full suite **70/70 passing**).
- Next: verify GitHub Pages build & run ONE live `390×844` iPhone verification pass.

## Track 18 — Stage 1 Checkpoint (Fix Markets→Discover Redirect, 20-Symbol Charting & Verified Voice Tool Calls)
- Eliminated the `navigate("discover")` redirect from `v3SymDrawer` and removed `BROKER_SYMBOLS` gates in Discover/Watchlist/Portfolio buttons (`kairo-v3.js`).
- Added `TYPICAL` spreads for all 11 external FX crosses (`kairo-data.js`).
- Cleared previous chart canvas (`data = null; draw();`) on symbol switches lacking cached candles (`index.html`), keeping external crosses inside Markets with actionable Twelve Data guidance.
- Made `execToolCall()` async in `kairo-live-voice.js` and awaited `window.KV3.chartAction()` before replying to Gemini Live — Kairo can no longer verbally confirm a failed chart switch.
- Synced `#v3ActiveStagePill` on in-place `set_tf` changes (`kairo-v3.js`).
- Next: Stage 2 (fix XAUUSD score-81 `READY TO EXECUTE` root cause, `KWeekly.revalidatePick()`, causal `detectDoubleTopBottom()`, and causal `KChart.vwapSeries()`).

## Track 18 — Stage 2 Checkpoint (XAUUSD Score-81 Root Cause Fix, Revalidation, Double Top/Bottom & VWAP)
- Root cause of XAUUSD `READY TO EXECUTE` (score 81): `data/weekly-scan.json` had 3 imminent high-impact USD events (`New Home Sales` in 59m, `EIA Crude` in 89m) plus stale snapshot age (>18h) with no downgrade gate or live revalidation.
- Added downgrade gates in `kairo-weekly.js` (`EVENT RISK — WAIT` within 90m, `CONFIRMATION WEAKENED` when M15/M5 opposes, `RISK BLOCKED` when risk gate blocks), exported `KWeekly.revalidatePick()` (checks stop breach, entry missed >35%, news ≤90m, LTF opposition, age >4h) and causal `KWeekly.detectDoubleTopBottom()`.
- Wired `KWeekly.revalidatePick()` directly into Discover (`kairo-v3.js` `renderDiscoverTab`).
- Added causal UTC-daily-reset `KChart.vwapSeries()` in `kairo-chart.js`.
- Next: Stage 3 (genuine 24/7 autonomous monitoring workflow `continuous_intel.mjs` + `continuous-intel.yml` + `KIntel.ingestSnapshot()`).

## Track 18 — Stage 3 Checkpoint (24/7 Autonomous Backend Monitoring Pipeline)
- Created `scanner/continuous_intel.mjs` (zero npm deps): fetched **20/20 live instruments** (9 JustMarkets MT5 + 11 Yahoo external FX crosses) with `brokerOk: true`, `externalOk: true`, `errors: []`, `latencyMs: 3341` on dry-run.
- Created `.github/workflows/continuous-intel.yml` (`*/15 * * * 1-5` weekdays, `0 */4 * * 0,6` weekends, `workflow_dispatch`).
- Added `KIntel.ingestSnapshot()` and snapshot hydration inside `KIntel.refreshAll()`.
- Next: Stage 4 (account survival & risk intelligence in `kairo-risk.js`: `MIN_LOT_EXCEEDS_RISK` message, `AVERAGING_LOSER`, `MARGIN_LOW`/`MARGIN_WARN`).

## Track 18 — Stage 4 Checkpoint (Complete — `74/74` tests, ZERO `.innerHTML =`)
- Added `accountSurvivalMessage` (`MIN_LOT`), `AVERAGING_LOSER`, and `MARGIN_LOW`/`MARGIN_WARN` to `kairo-risk.js` (fixed `ctx` → `state` parameter name).
- Added `tests/track18.test.mjs` (`4/4` passing; full suite **74/74 passing**).
- Next: confirm GitHub Pages build & run ONE live `390×844` iPhone verification pass.

## Full Audit & Polish Checkpoint (2026-12-27)
- Fixed weekend/delayed broker chart fallback (`kairo-data.js` `staleFeed`), cleared stale canvas on `analyse(sym)` (`index.html`), wired `KWeekly.revalidatePick()` into `renderWeekly()`, refreshed Discover on revisit (`kairo-v3.js`), and added `kairo-intel.js` to reload list.
- Verified `74/74` tests passing, inline script & JS syntax OK, zero `.innerHTML =` sinks, and `20/20` live 24/7 snapshot health.
- **Live QA polish (2026-12-27):** Cleared stale `#desk`/`#bias`/`#src`/`#prog` on external cross & `analyse(sym)` switches (`index.html`), added weekend FX closure label in Intelligence (`kairo-v3.js`), rounded stop/price decimals in `KWeekly.revalidatePick()` (`kairo-weekly.js`), and aligned inline `.v3check` checkboxes + mobile `#tabs` spacing (`index.html`). Verified live across all 6 workspaces (`390×844`, `0` JS runtime errors, `0` horizontal overflow).
