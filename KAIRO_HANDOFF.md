# Kairo Master Intelligence Upgrade — Handoff

Updated: 2026-12-21T11:41:00Z

## Current Implementation State
- **Synced with `origin/main`** (started from `f11c5b4` after PR #1 & PR #2).
- **Verified Tracks 1–3** (retained intact):
  - Risk gate (`kairo-risk.js`): net-currency exposure clash, equity-based daily loss limit, broker day offset.
  - Engine safety (`kairo-engine.js`): `CFG.minStopATR` (`0.25`) floor, causal structure/triggers.
  - Journal (`kairo-journal.js`): MAE/MFE, feature snapshots, `breakdown()`, `compareBacktest()`, T2/BE grading.
  - Brain (`kairo-brain.js`): grounded `localTools` + `validateNumbers`.
  - Replay (`backtest/replay.mjs`): causal `sliceCausalFrames`, realistic costs, `walkForwardSplit`, `verifyNoLookahead`.
- **Track 4 Completed in This Session**:
  - Added optional `M30` timeframe support (`TF_SEC`, `TF_SAY`, `TF_TAG`, `TFS`, `CFG.k`, `CFG.win`) in `kairo-engine.js`.
  - Added `position` horizon (`ctx: D1`, `set: D1`, `trg: H4`) across `kairo-engine.js`, `index.html`, and `kairo-brain.js`.
  - Added causal `candMomentum` strategy (displacement BOS in trend regime + shallow retest + continuation trigger) in `kairo-engine.js`.
  - Added multi-factor `scoreCandidate` and `compareHorizons` (confirmation quality, R:R, spread drag, chase distance, freshness, and optional empirical `evidence` expectancy) producing `comparison.preferredHorizon`, `comparison.preferredReason`, `comparison.conflicts`, and `comparison.rankedHorizons`, surfaced in `KEngine.say()` and `KBrain.context()`.
  - Persisted operating, validation, and handoff rules in `AGENTS.md`.

## Modified / Added Files
- `AGENTS.md` (new)
- `KAIRO_HANDOFF.md` (new)
- `kairo-engine.js`
- `kairo-brain.js`
- `index.html`
- `tests/track4.test.mjs` (new)

## Test Results
- `node --test tests/*.test.mjs`: **16/16 passing** (Track 1: 6, Track 2: 4, Track 3: 4, Track 4: 2).

## Unresolved Problems / Blockers
- Live order execution remains disabled (paper-only by design).
- Empirical out-of-sample walk-forward evaluation (`node backtest/replay.mjs --file <mt5.json> --symbol EURUSD --horizon intraday --wf`) has not yet been run against an exported historical MT5 JSON file in this VM.

## Exact Next Steps
1. Wire `KB` / `KJournal.compareBacktest` empirical expectancy map into `KData.engine()` (`opts.evidence`) once walk-forward backtest results are exported, so `scoreCandidate` uses live out-of-sample expectancy per `evidenceKey`.
2. Run `node backtest/replay.mjs` across `position` and `momentum` setups on exported MT5 data to establish empirical expectancy baselines before any live-execution consideration.
3. Add a UI surface in `index.html` displaying `comparison.conflicts` and `comparison.preferredReason` directly on the analysis card.
