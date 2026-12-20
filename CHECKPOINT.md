# Kairo Progress Checkpoint

Updated: 2026-12-20

## Status
- **Track 1 (Verified — 6/6 tests in `tests/track1.test.mjs`)**:
  - `kairo-risk.js`: Net-currency exposure clash (`KRisk.currencies`, `KRisk.exposureClash`), equity-based daily loss limit, broker `dayOffsetHrs`.
  - `kairo-engine.js`: `CFG.minStopATR` (`0.25`) floor enforced in `finalise`.
  - `kairo-journal.js`: T2 50%/50% BE/T2 grading, open-trade preservation on `CAP` trim, `dayOffsetSec` support.
  - `index.html`, `kairo-data.js`, `.github/workflows/spike.yml`: CSP header, `kairo-news.js` reload, `feedT` clamp, zero DOM XSS sinks.
- **Track 2 (Verified — 4/4 tests in `tests/track2.test.mjs`)**:
  - `kairo-brain.js`: `KBrain.validateNumbers` & `safeFallback` now include numbers returned by Gemini `localTools` (`get_journal_stats`, `get_horizon_detail`, `get_news_read`) alongside `context(data)` and `KB` evidence; `KGoogle.text` supports multi-round `functionCall` -> `functionResponse`.
  - `kairo-journal.js`: MAE/MFE logging, feature snapshots, `breakdown(field)`, `compareBacktest(evidenceMap)`.
  - `alerts/check.mjs`: Unified forward tracking (`state.forward`) with MAE/MFE and T2/BE grading.
- **Track 3 (Verified — 4/4 tests in `tests/track3.test.mjs`)**:
  - `backtest/replay.mjs`: Causal `sliceCausalFrames` (no future/forming bars), `computeCostPrice` (rollover spread widening, two-sided slippage, standard-lot commission), accurate breakeven remainder cost accounting, `byHtfAlignment` (`withTrend` vs `counterTrend`), `walkForwardSplit` (60% IS / 20% OOS / 20% Holdout), `verifyNoLookahead` (`noFutureBar` + causal invariance).

## Validation Command
```bash
node --test tests/track1.test.mjs tests/track2.test.mjs tests/track3.test.mjs
```
(14/14 passing)

## Next / Optional
- Run `node backtest/replay.mjs --file <mt5.json> --symbol EURUSD --horizon intraday --wf` against live/exported MT5 bar data when ready to evaluate out-of-sample metrics.
