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

## Genuine MT5 Data Validation Results (`GBPUSD`, `EURUSD`, `XAUUSD`)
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
- **Implemented & unit/integration tested (`26/26` passing)**: Multi-horizon engine (`scalp`, `intraday`, `swing`, `position`), `M1..D1` including derived `M30`, 5 strategies (`pullback`, `breakout`, `sweep`, `range`, `momentum`), `maxStopATR` / `WIDE_STOP`, `minStopATR`, `SPREAD`, `RR`, `STALE`, `CONTRADICTION`, candidate deduplication, causal tick-volume diagnostics, cross-horizon conflict reporting & `say()` parity, chart label parity (`BLOCKED`/`INVALID`/`MISSED`), brain context grounding, paper journal & risk gate, and causal replay / MT5 import workflow.
- **Unvalidated (requires multi-year broker data)**: Statistical profitability/expectancy across all strategies and horizons (`OOS n >= 30`, `Holdout n >= 15`), and tick-volume regime thresholds (current live feed omits tick volume).

## Required Multi-Year MT5 Dataset for Full Statistical Walk-Forward Significance
Run on the MT5 Windows PC/VPS:
```bash
python backtest/export_mt5_history.py --symbols GBPUSD,EURUSD,XAUUSD --years 3 --out mt5_history.json
node backtest/mt5_workflow.mjs --mt5 mt5_history.json --symbols GBPUSD,EURUSD,XAUUSD --export-evidence wf_evidence.json
```
Minimum recommended bars (`RECOMMENDED_BARS`): `D1 >= 750`, `H4 >= 4,500`, `H1 >= 12,000`, `M30 >= 12,000`, `M15 >= 24,000`, `M5 >= 50,000`, `M1 >= 60,000`.

## Modified / Added Files (Track 6)
- `kairo-engine.js`
- `index.html`
- `kairo-brain.js`
- `tests/track6.test.mjs` (new)
- `CHECKPOINT.md`
- `KAIRO_HANDOFF.md`

## Test Results
- `node --test tests/*.test.mjs`: **26/26 passing** (Track 1: 6, Track 2: 4, Track 3: 4, Track 4: 2, Track 5: 5, Track 6: 5).

## Unresolved Problems / Blockers
- Live order execution remains disabled by requirement (`paper only`).
- Multi-year MT5 historical export (`mt5_history.json`) must be generated on the user's MT5 PC/VPS; the GitHub `feed` branch only stores the rolling `285–690` bar window.

## Exact Next Steps
1. Export 3 years of MT5 broker history (including tick volume) on the MT5 machine using `backtest/export_mt5_history.py`, then run `node backtest/mt5_workflow.mjs --mt5 mt5_history.json --symbols GBPUSD,EURUSD,XAUUSD --export-evidence wf_evidence.json`.
2. Review strategy-granular (`horizon|type|with|SYMBOL`) OOS and holdout expectancy, drawdown, and transaction-cost drag on the 3-year export; only update `KB.EVIDENCE` where `OOS n >= 30` and `Holdout n >= 15`.
3. Evaluate whether `targetMode: "beyond"` or revised obstacle filtering improves scalp/intraday expectancy on the 3-year export without overfitting.
