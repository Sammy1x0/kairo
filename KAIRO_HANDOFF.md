# Kairo Master Intelligence Upgrade — Handoff

Updated: 2026-12-21T12:09:00Z

## Current Implementation State
- **Synced with `origin/main`** (resumed cleanly from `425061b`).
- **Verified Tracks 1–4** (preserved intact):
  - Risk gate (`kairo-risk.js`), engine safety (`CFG.minStopATR`), paper journal (`kairo-journal.js`), grounded AI tools/number validation (`kairo-brain.js`), causal replay (`backtest/replay.mjs`), `position` horizon, `M30` timeframe, `candMomentum`, and `AGENTS.md`.
- **Track 5 Completed in This Session**:
  1. **Empirical Walk-Forward Evidence Gating & `KData.engine()` Wiring**:
     - Added `KEngine.resolveEvidence` and `KEngine.assessEvidence` (`kairo-engine.js`) evaluating out-of-sample expectancy (`oosAvgR`), holdout expectancy (`holdAvgR`), sample size (`oosN >= 30`, `holdN >= 15`), max drawdown (`maxDrawdownR <= 8R`), and transaction costs (`costsIncluded !== false`, `avgCostR`) into categorical tiers (`validated`, `inconclusive`, `rejected`, `untested`) — never uncalibrated win probabilities.
     - Added `KB.evidenceMap`, `KB.importEvidence`, and `KB.clearImportedEvidence` (`kairo-knowledge.js`) and wired `opts.evidence` directly into `KData.engine()` (`kairo-data.js`).
     - Added causal `M15 -> M30` aggregation (`deriveM30` in `kairo-data.js` and `deriveM30FromM15` in `backtest/replay.mjs`) so `M30` structure and overlays work live even when feeds omit native `M30`.
  2. **Strategy/Horizon Comparison & Signal Safeguards**:
     - Added explicit `confirmationStatus`, `actionable`, and contradiction blocks (`CONTRADICTION` when fighting active dual-timeframe `ctx` + `set` trends without strong trigger displacement, or when opposing `buy` and `sell` triggers confirm simultaneously on the same horizon).
     - Distinguished lower-timeframe (`scalp`/`intraday`) vs higher-timeframe (`swing`/`position` and `D1`) directional conflicts in `compareHorizons`.
     - Fixed `KRisk.STALE.position` (`21600s` parity with `KEngine.CFG.horizons.position.staleSec`), `KJournal.TF_SEC.M30`, and `alerts/check.mjs` (`M30` + `position`).
     - Verified weak, stale, contradictory, and unconfirmed setups never become actionable (`STATUS.ENTRY` / `comparison.actionable === true`) even when ranked #1.
  3. **Position & Momentum Causal Replay + MT5 Historical Workflow**:
     - Added `opts.closedOnly` in `KEngine.read` so causal bar-close replay in `backtest/replay.mjs` evaluates each closed bar with zero lag and zero lookahead (verified against `±15%` synthetic future shock bars in `verifyNoLookahead`).
     - Added `strategy` filtering, `byStrategy`, `byEvidenceKey`, `avgCostR`, and `buildWalkForwardEvidence` (`--export-evidence`, `--merge-fast`, `--horizon all`) in `backtest/replay.mjs`.
     - Added read-only MT5 multi-year exporter (`backtest/export_mt5_history.py`) and CSV/JSON import + walk-forward validator (`backtest/mt5_workflow.mjs`).
  4. **UI Comparison, Conflicts & Ranked Opportunities (`index.html`)**:
     - Added `#comp` (`renderComparison`) displaying actionability/confirmation badge, `preferredReason`, `conflicts`, and clickable `rankedHorizons` rows (`#1..#4`), plus per-card `Confirmation`, `Empirical standing`, `Competing on <horizon>`, and dynamic `30m` chart tab (`#tabM30`) with zero DOM XSS sinks (`innerHTML` unused).
     - Live order execution remains disabled (`paper only`).

## Genuine MT5 Data Validation Results (`GBPUSD` & `EURUSD`)
Validated against the live broker MT5 feed snapshot (`feed` branch `mt5.json` + `fast.json`, OHLC & monotonic audit `ok: true` across all 7 timeframes `D1, H4, H1, M30, M15, M5, M1`; `causalNoLookahead: true` on all horizons):
- **Available rolling MT5 feed depth**: `D1: 285` (`2025-11-19 -> 2026-12-20`), `H4: 516` (`2026-08-21 -> 2026-12-21`), `H1: 690` (`2026-11-10 -> 2026-12-21`), `M30 (derived): 345`, `M15: 690` (`2026-12-10 -> 2026-12-21`), `M5: 300` (`2026-12-18 -> 2026-12-21`), `M1: 300` (`2026-12-21 06:51 -> 11:50 UTC`).
- **Rolling-window replay results (net of spread, rollover, slippage, and \$7/lot commission)**:
  - `GBPUSD`: `swing` `n=5, avgR=+0.08R, maxDD=2.06R, cost=0.05R` (`breakout:3, range:2`); `position` `n=3, avgR=-0.46R, maxDD=2.03R, cost=0.02R` (`pullback:1, range:2`); `scalp` `n=1, avgR=-1.17R, cost=0.32R`; `intraday` `n=0`.
  - `EURUSD`: `swing` `n=4, avgR=+0.15R, maxDD=2.08R, cost=0.06R` (`breakout:1, momentum:1, range:2`); `position` `n=3, avgR=+0.24R, maxDD=0.50R, cost=0.02R` (`breakout:1, pullback:1, range:1`, WF OOS `n=2, avgR=+1.33R`); `scalp` `n=0`; `intraday` `n=0`.
- **Empirical Confidence Gate Decision**: Because the rolling live feed holds only `1–5` trades per horizon (`OOS n < 30`, `Holdout n < 15`), `mt5_workflow.mjs` and `KEngine.assessEvidence` kept every rolling-window result at `inconclusive` / `untested` (`scoreAdj: 0`, `sampleAdequateForLiveOverride: false`) and preserved the larger pre-registered `KB.EVIDENCE` walk-forward baseline (`n = 25..275` OOS trades, all `REJECTED` or `INCONCLUSIVE`).

## Required Multi-Year MT5 Dataset for Full Statistical Walk-Forward Significance
To achieve `OOS n >= 30` and `Holdout n >= 15` across all 4 horizons (especially `position` and `momentum`), export 3 years of broker history from an open MT5 terminal:
1. Run on the MT5 PC/VPS:
   ```bash
   python backtest/export_mt5_history.py --symbols GBPUSD,EURUSD,XAUUSD --years 3 --out mt5_history.json
   ```
   Minimum recommended bar counts (`RECOMMENDED_BARS` in `backtest/mt5_workflow.mjs`):
   `D1 >= 750`, `H4 >= 4,500`, `H1 >= 12,000`, `M30 >= 12,000`, `M15 >= 24,000`, `M5 >= 50,000`, `M1 >= 60,000` (or MT5 History Center CSVs `<SYMBOL>_<TF>.csv` imported via `node backtest/mt5_workflow.mjs --import-csv <dir> --out mt5_history.json`).
2. Validate and export empirical evidence:
   ```bash
   node backtest/mt5_workflow.mjs --mt5 mt5_history.json --symbols GBPUSD,EURUSD,XAUUSD --export-evidence wf_evidence.json
   ```

## Modified / Added Files
- `kairo-engine.js`
- `kairo-risk.js`
- `kairo-journal.js`
- `kairo-knowledge.js`
- `kairo-data.js`
- `alerts/check.mjs`
- `index.html`
- `backtest/replay.mjs`
- `backtest/mt5_workflow.mjs` (new)
- `backtest/export_mt5_history.py` (new)
- `tests/track5.test.mjs` (new)
- `CHECKPOINT.md`
- `KAIRO_HANDOFF.md`

## Test Results
- `node --test tests/*.test.mjs`: **21/21 passing** (Track 1: 6, Track 2: 4, Track 3: 4, Track 4: 2, Track 5: 5).

## Unresolved Problems / Blockers
- Live order execution remains disabled by requirement (`paper only`).
- Full 3-year MT5 historical export (`mt5_history.json` matching `RECOMMENDED_BARS` above) requires running `backtest/export_mt5_history.py` on the MT5 Windows PC/VPS (the GitHub `feed` branch only stores the rolling `285–690` bar live window).

## Exact Next Steps
1. Run `python backtest/export_mt5_history.py --symbols GBPUSD,EURUSD,XAUUSD --years 3 --out mt5_history.json` on the MT5 machine and evaluate with `node backtest/mt5_workflow.mjs --mt5 mt5_history.json --symbols GBPUSD,EURUSD,XAUUSD --export-evidence wf_evidence.json`.
2. Review strategy-granular (`horizon|type|with|SYMBOL`) OOS and holdout expectancy, drawdown, and transaction-cost drag on the 3-year export; update `KB.EVIDENCE` only from verified walk-forward output where `OOS n >= 30` and `Holdout n >= 15`.
3. Add tick-volume / session-liquidity regime diagnostics in `KEngine.scan` once multi-year MT5 tick-volume columns are included in the historical export.
