# Kairo Master Intelligence Upgrade — Handoff

Updated: 2026-12-21T20:11:00Z

## Current Implementation State
- **Synced with `origin/main`** (resumed cleanly from `5ff2669`).
- **Verified Tracks 1–5** (preserved intact):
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

- **Track 7 Completed in This Session (Autonomous, Zero PC/VPS Dependency)**:
  1. **Autonomous Public Historical Data Validator (`backtest/public_history.mjs`)**:
     - Fetches genuine, closed OHLCV + volume bars from Binance public REST API (`https://api.binance.com/api/v3/klines`) for `BTCUSDT` (`BTCUSD` proxy), `PAXGUSDT` (`XAUUSD` proxy), and `EURUSDT` (`EURUSD` proxy).
     - Strictly tagged `source: "external_binance_spot"`, `brokerSpecific: false` so external proxy data is **never** mixed with or allowed to overwrite broker-specific MT5 `KB.EVIDENCE`.
     - Skipped `stooq.com` (PoW bot verification gate, not bypassed) and `query1.finance.yahoo.com` (HTTP 429).
  2. **Causal Market Reassessment (`KEngine.reassess` + `index.html`)**:
     - Added pure deterministic `KEngine.reassess(prevRead, nextRead)` detecting `daily_trend` flips, `status_change`, `side_flip`, `block_change`, `preferred_horizon` shifts, and `conflict_change`.
     - Wired into `watchTick()` in `index.html`: displays `reassessment.headline` inside `#comp` (`.creass`, `textContent` only) and queues deduplicated spoken alerts for daily trend flips and new pending confirmations.
  3. **Owner Learning & Technical-vs-Empirical Distinction (`kairo-knowledge.js`, `kairo-brain.js`)**:
     - Updated `KB.RULES` multi-timeframe engine entry to accurately state **7 timeframes (including M30) and 4 horizons (including position)**.
     - Added `KB.standingLabel()` separating `"technically supported on this chart, but empirically unvalidated (paper only)"` from `"rejected in broker walk-forward testing"` and `"statistically validated out of sample"` so incomplete historical validation never disables normal market analysis.
     - Added `KB.teach(d, hz)` and wired learning/comparison prompts (`teach me`, `bullish vs bearish`, `both sides`, `walk me through`, etc.) in `KB.answer()` to explain structure, exact daily flip level, invalidation/stop logic, market regime, competing scenarios, and empirical standing.
     - Updated `KBrain` `SYSTEM` prompt to mirror both rules.
  4. **Safety**: Live order execution remains disabled (`paper only`). No paid infrastructure or credentials added.

## Autonomous External Public-Data Validation (`external_binance_spot`, `brokerSpecific: false`)
Ran `node backtest/public_history.mjs --symbols BTCUSDT,PAXGUSDT,EURUSDT --out /tmp/public_validation.json` (`D1: 1000`, `H4/H1/M15: 2000`, `M30 (derived): 1000`, `M5: 1500`, `M1: 1200`; **106 total replayed trades**):
- **Causal no-lookahead check**: `causalNoLookahead: true` on **12/12** `(symbol, horizon)` pairs.
- **Results (distinct from broker MT5 feeds; conservative spot spreads applied)**:
  - `BTCUSDT` (`BTCUSD` proxy, `n=42`): `scalp` `n=12, avgR=-0.16R` (`oos n=3, -0.16R`, `hold n=4, -0.76R`); `intraday` `n=5, avgR=+0.12R` (`oos n=2, +1.04R`); `swing` `n=11, avgR=-0.35R` (`breakout 3:+0.59R`, `range 6:-0.61R`); `position` `n=14, avgR=-0.11R` (`breakout 2:+1.06R`, `range 9:-0.34R`). All `inconclusive`.
  - `PAXGUSDT` (`XAUUSD` proxy, `n=33`): `scalp` `n=4, avgR=-0.49R`; `intraday` `n=10, avgR=+0.48R` (`oos n=2, +0.47R`, `hold n=3, +0.51R`); `swing` `n=11, avgR=-0.32R`; `position` `n=8, avgR=+0.76R` (`breakout 2:+2.67R`). All `inconclusive`/`untested`.
  - `EURUSDT` (`EURUSD` proxy, `n=31`): `scalp` `n=5, avgR=-0.86R, avgCostR=0.43R`; `intraday` `n=7, avgR=+0.20R, avgCostR=0.29R`; `swing` `n=13, avgR=-0.43R, avgCostR=0.08R`; `position` `n=6, avgR=+0.44R, avgCostR=0.02R`. All `inconclusive`.
- **Key Findings**:
  - Short-duration cost drag on `EURUSDT` was **0.43R/trade on scalp** vs **0.02R/trade on position** (~21x difference).
  - External samples remain below the statistical gate (`OOS n < 30` per cell), so production parameters and broker MT5 `KB.EVIDENCE` were **not** altered.
  - Note: `backtest/replay.mjs` trade records do not yet propagate `setup.triggerVolume`, so `byVolumeState` reported `unknown` (flagged for Track 8).

## Genuine Broker MT5 Data Validation Results (`GBPUSD`, `EURUSD`, `XAUUSD`)
Validated via `node backtest/mt5_workflow.mjs --mt5 /tmp/feed_mt5.json --fast /tmp/feed_fast.json --symbols GBPUSD,EURUSD,XAUUSD`:
- **Causal no-lookahead check**: `causalNoLookahead: true` on **all 12** `(symbol, horizon)` pairs.
- **Rolling live feed window**: `D1: 285`, `H4: 516`, `H1: 690`, `M30 (derived): 345`, `M15: 690`, `M5: 300`, `M1: 300`.
- **Rolling-window replay results (net of spread, rollover, slippage, and \$7/lot commission)**:
  - `GBPUSD`: `scalp` `n=1, avgR=-1.17R, maxDD=1.17R, cost=0.32R` (`untested`); `intraday` `n=0` (`untested`); `swing` `n=5, avgR=+0.08R, maxDD=2.06R, cost=0.05R` (`breakout:3, range:2`, `inconclusive`); `position` `n=3, avgR=-0.46R, maxDD=2.03R, cost=0.02R` (`pullback:1, range:2`, `untested`).
  - `EURUSD`: `scalp` `n=0` (`untested`); `intraday` `n=0` (`untested`); `swing` `n=4, avgR=+0.15R, maxDD=2.08R, cost=0.06R` (`breakout:1, momentum:1, range:2`, `inconclusive`); `position` `n=3, avgR=+0.24R, maxDD=0.50R, cost=0.02R` (`breakout:1, pullback:1, range:1`, `inconclusive`).
  - `XAUUSD`: `scalp` `n=2, avgR=-0.39R, maxDD=0.82R, cost=0.09R` (`untested`); `intraday` `n=1, avgR=-0.62R, maxDD=0.62R, cost=0.04R` (`untested`); `swing` `n=5, avgR=+0.59R, maxDD=1.71R, cost=0.01R` (`breakout:1, range:3, sweep:1`, `inconclusive`); `position` `n=1, avgR=+2.79R, maxDD=0R, cost=0.01R` (`breakout:1`, `inconclusive`).
- **Empirical Confidence Gate Decision**: Every rolling-window pair returned `sampleAdequateForLiveOverride: false` (`untested` / `inconclusive`), preserving the larger pre-registered `KB.EVIDENCE` baseline (`OOS n=25..275`, all `REJECTED` or `INCONCLUSIVE`).
- **Live `GBPUSD` duplicate check**: `intraday.others` now contains unique candidates only (`range sell`, `sweep sell`, `range buy`, `pullback buy`).

## Implemented & Tested vs Unvalidated
- **Implemented & unit/integration tested (`30/30` passing)**: Multi-horizon engine (`scalp`, `intraday`, `swing`, `position`), `M1..D1` including derived `M30`, 5 strategies (`pullback`, `breakout`, `sweep`, `range`, `momentum`), `maxStopATR` / `WIDE_STOP`, `minStopATR`, `SPREAD`, `RR`, `STALE`, `CONTRADICTION`, candidate deduplication, causal tick-volume diagnostics, `KEngine.reassess` live monitoring, `KB.teach` / `KB.standingLabel`, cross-horizon conflict reporting & `say()` parity, chart label parity (`BLOCKED`/`INVALID`/`MISSED`), brain context grounding, paper journal & risk gate, causal MT5 workflow, and autonomous Binance public-data validator.
- **Unvalidated**: Statistical profitability/expectancy (`OOS n >= 30`, `Holdout n >= 15`) on longer datasets; volume-state expectancy breakdown (pending `triggerVolume` propagation in `backtest/replay.mjs`).

## Modified / Added Files (Track 7)
- `backtest/public_history.mjs` (new)
- `kairo-engine.js`
- `kairo-knowledge.js`
- `kairo-brain.js`
- `index.html`
- `tests/track7.test.mjs` (new)
- `CHECKPOINT.md`
- `KAIRO_HANDOFF.md`

## Test Results
- `node --test tests/*.test.mjs`: **30/30 passing** (Track 1: 6, Track 2: 4, Track 3: 4, Track 4: 2, Track 5: 5, Track 6: 5, Track 7: 4).

## Unresolved Problems / Blockers
- Live order execution remains disabled by requirement (`paper only`).
- Owner has no PC/VPS for manual MT5 exports; future research should rely on autonomous cloud/public-data pulls (`backtest/public_history.mjs`) and the live GitHub `feed` branch.
- `backtest/replay.mjs` does not yet copy `setup.triggerVolume` onto trade records, so `byVolumeState` in `public_history.mjs` currently buckets trades as `unknown`.

## Exact Next Steps (Track 8 — Autonomous)
1. Propagate `setup.triggerVolume` onto trade objects in `backtest/replay.mjs`, then re-run `backtest/public_history.mjs` with deeper `H4`/`H1`/`M15` windows (e.g. `4000–6000` bars per symbol individually) to hit `OOS n >= 30` and evaluate real volume-state expectancy (`expanding` vs `normal` vs `thin`).
2. Add a GitHub Actions scheduled research/snapshot note or keep accumulating rolling MT5 bars on `feed` so broker-specific history deepens automatically without a PC/VPS.
3. Evaluate `targetMode: "beyond"` vs `"nearest"` on external public data and compare cost drag (especially `scalp` vs `position`) without overfitting production parameters.
