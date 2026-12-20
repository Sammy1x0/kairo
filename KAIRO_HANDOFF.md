# Kairo Continuation Handoff

Updated: 2026-12-21 (Africa/Lagos)

## Original objectives

Continue the Kairo intelligence upgrade without rebuilding working components. Preserve Antigravity's fixes, repair data/chart regressions, improve deterministic market structure, indicators, adaptive regime/strategy selection, multi-timeframe decisions, risk controls, KJournal/backtesting, Gemini tool calling and usage efficiency. Kairo must prefer `NO TRADE` when evidence or data is insufficient, never invent market facts, and must not enable automated live trading or incur unapproved costs.

## Recovered repository state

- Authoritative checkout: `/workspace/scratch/kairo-full`
- Branch: `main`, tracking `origin/main`
- HEAD at recovery: `f11c5b40` (`Merge pull request #2 ... csp-unsafe-eval-face`)
- Working tree: clean before this handoff
- An older clean checkout exists at `/workspace/scratch/a047115d04f0/kairo` at `b8f6d56e`. It is stale by one CSP merge and is intentionally not used for implementation.

## Antigravity improvements retained

- Chart/face CSP fixes, BTCUSD formatting fix, symbol tiles and market navigation.
- KRisk net-currency exposure, equity-based daily loss limit, broker day-offset handling and ATR stop floor.
- KJournal MAE/MFE, feature snapshots, T2/BE grading, CAP trim preservation and day offsets.
- KBrain numeric grounding, local tool evidence validation and multi-round Gemini function calls.
- Causal M1/M5/M15 replay, realistic spread/slippage/commission costs, breakeven remainder accounting, HTF alignment metrics, walk-forward splits and look-ahead checks.
- News reload and feed timestamp safeguards.

## Previously validated

`node --test tests/track1.test.mjs tests/track2.test.mjs tests/track3.test.mjs` passed 14/14 in the prior execution. Those tests cover risk, engine stop floors, journal, CSP/feed safeguards, Gemini numeric grounding/tool calls and causal replay/backtest protections.

Committed feed fixtures on `origin/feed` were previously checked for valid symbols, frames, sorted timestamps and OHLC consistency. Browser E2E was not completed because the installed Playwright Chromium wrapper points to a missing binary. Do not repeatedly retry that unavailable browser path.

## Current implementation status

This continuation has only recovered state and created this handoff so far. Remaining high-impact work is listed below. No API keys or credentials are stored here.

## Planned modified files

- `KAIRO_HANDOFF.md` — persistent progress, validation and continuation record.
- `kairo-data.js` — schema validation, safe normalization and actionable feed errors.
- `kairo-engine.js` — deterministic EMA/RSI/ADX/VWAP-aware context, candle confirmation, internal/external structure, premium/discount and adaptive decision metadata.
- `kairo-brain.js` — bounded retries, model capability discovery/cache and thought-signature/function-response preservation.
- `index.html` — journal feature-regime label correction only if required.
- `tests/track4.test.mjs` — targeted regression tests for the new intelligence and Gemini compatibility.

## Outstanding tasks in priority order

1. Harden feed/frame validation and expose stale/malformed data as a safe analysis block.
2. Add deterministic, non-duplicative market context and regime/strategy metadata to KEngine.
3. Fix journal regime feature capture and expose READY/WAIT/NO TRADE/INVALIDATED decision aliases.
4. Improve Gemini model routing, bounded retries and tool-call thought-signature preservation without extra paid calls.
5. Run targeted tests, then the existing regression suite and a causal replay/walk-forward smoke test with committed feed data.
6. Update this handoff, commit and push each meaningful milestone, then verify the remote SHA.

## Known bugs or blockers

- Browser visual E2E is blocked by the environment's missing Chromium binary, so desktop/mobile rendering remains statically validated only.
- `kairo-data.js` currently assumes broker frame shape and can silently turn malformed data into a generic engine-null result.
- `KEngine` does not yet expose all requested deterministic indicator/structure context.
- Journal feature capture uses a regime field that does not match the engine's current regime shape.
- Gemini model IDs are partly hard-coded and tool responses do not yet explicitly carry returned call IDs/signatures.
- Direct Git push is blocked by the environment: after bypassing its self-signed certificate, Git has no configured GitHub username/token. The authenticated GitHub connector was used to create the continuation branch and will be used for later checkpoints if shell push remains unavailable.

## Exact continuation commands

```bash
cd /workspace/scratch/kairo-full
node --test tests/track1.test.mjs tests/track2.test.mjs tests/track3.test.mjs
node --check kairo-data.js && node --check kairo-engine.js && node --check kairo-brain.js
# after implementation, run the focused track-4 test and the replay smoke test documented here
```

## Checkpoint policy

After each meaningful milestone, update this file, run focused tests, commit with a descriptive message, push to the authorized branch without force-pushing, and verify with `git ls-remote origin refs/heads/<branch>`. If shell push is unavailable, use the authenticated GitHub connector to create the exact safe checkpoint and record the resulting remote SHA.
