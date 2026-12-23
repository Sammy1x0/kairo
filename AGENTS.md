# Kairo Agent Operating Requirements

## Recovery and Continuity
- Read `KAIRO_HANDOFF.md`, `AGENTS.md`, `CHECKPOINT.md`, `git status`, and recent commits before making changes.
- Establish the exact implementation state and sync with `origin/main` non-destructively (`git fetch origin`).
- Preserve all verified improvements and unfinished local work; continue from the documented next step without rebuilding completed work.

## Core Intelligence Requirements
Kairo is an evidence-driven, multi-strategy trading intelligence system:
- Evaluate `scalp`, `intraday`, `swing`, and `position` horizons simultaneously.
- Analyse multiple timeframes independently and in combination (`M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1` where data is available).
- Distinguish higher-timeframe market direction from valid lower-timeframe opportunities.
- Identify trend pullbacks, breakout and retest setups, liquidity sweeps, reversals, range trading, and momentum continuation.
- Evaluate market structure, liquidity, support/resistance, volatility, momentum, volume where reliable, candle confirmation, and market regime.
- Compare competing strategies using confirmation quality, historical expectancy, execution feasibility, risk-to-reward, spread, slippage, and transaction costs.
- Produce timeframe-appropriate entries, stop losses, take profits, invalidation conditions, and position-sizing calculations.
- Explain conflicting evidence and why one opportunity is preferred over another.
- Recognize when no trade qualifies instead of forcing a buy or sell.
- Distinguish potential setups, pending confirmation, and confirmed opportunities.
- Never present uncalibrated confidence scores as probabilities of success.

## Validation and Capital Protection
- Keep all indicator, structure, and signal calculations strictly causal (no look-ahead bias, repainting, data leakage, or overfitting).
- Verify price feeds, timestamps, candle closure, spread handling, and order semantics.
- Use chronological out-of-sample testing and walk-forward validation (`backtest/replay.mjs`).
- Include realistic trading costs (spread, rollover widening, slippage, commission).
- Never fabricate market data, backtesting results, or profitability claims.
- Keep live order execution disabled unless explicitly authorized.
- Prioritize capital preservation and analytical reliability over signal frequency.

## Mandatory GitHub and Handoff Protocol
At every meaningful, tested checkpoint:
1. Update `KAIRO_HANDOFF.md` with completed work, technical decisions, reasoning, modified files, test results, unresolved problems, and exact next steps.
2. Commit meaningful changes with descriptive commit messages.
3. Push to GitHub and verify synchronization (`git status`, `git log -n 3 --oneline`).
4. Record any failed pushes or tests accurately.
5. Never expose credentials, API keys, or private trading account information.

## Usage Conservation
- Reuse existing architecture, code, research, tests, and documentation.
- Inspect only relevant files after establishing project state.
- Batch related changes and run targeted tests before broader regression checks.
- Avoid large refactors unless evidence demonstrates necessity.

## Track 16 Permanent Requirements (2026-12-23)
- **Markets exact vertical hierarchy:** selector/header (`#head` + `#indBar`) → chart & controls (`#cwrap` + `#chartZoomBar` + `#indReadout`) → Market Watch instrument grid (`#board`) → Confirmation checklist & technical readings (`#mktChecksSection`, hidden until selected) → Detailed strategy analysis (`#mktAnalysisSection`, active strategy only in `#cards`).
- **Markets stays strictly silent:** zero `KVoice` or `speechSynthesis` narration on Markets (`isMarketsSilent()`).
- **Kairo Home single active chart stage:** `#v3ActiveChart` directly beneath `#corebox`/`.v3voicebar`; progressive 4-step visual demo; completed charts never stack in `#v3ChatThread`; saying `"okay, thank you"` / `"close the chart"` closes `#v3ActiveChart` while keeping voice available.
- **Voice & chart tool integrity:** `control_chart` tool is read-only; never fabricate prices or claim Web Speech fallback is native Gemini Live audio.
- **Safe areas & Settings:** keep `env(safe-area-inset-top)` header clearance and all 11 inline modal-free iOS Settings subpages.
