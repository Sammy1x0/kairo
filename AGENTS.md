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

## Track 17 Permanent Requirements (2026-12-23)
- **Canonical 20-instrument registry (`kairo-intel.js`):** Single source of truth for 9 JustMarkets MT5 broker symbols + 11 external FX crosses. Do not hide closed/stale instruments; label source & freshness explicitly.
- **Autonomous cached intelligence:** Markets reads `KIntel` cache directly with zero Gemini/Claude/TTS calls. Disclose honestly that browser monitoring pauses when iOS locks/closes the tab (24/7 broker push lives on MetaQuotes VPS `KairoFeed`; Sunday scans on GitHub Actions).
- **TF interval integrity:** Validate actual candle bar intervals with `KChart.validateTfInterval()` — never relabel M5 data as H4.
- **Single-owner audio & barge-in:** Route mic through zero-gain `GainNode`, keep 45ms PCM jitter lead-in, queue background news silently during active voice sessions, and cancel pending playback + chart timers on `kairo:barge-in`.
- **Clean Home:** `#v3ChatThread` stays hidden on Home; conversation history is accessible only inside Settings → Security & Privacy.
- **Functional Settings:** All 11 iOS Settings subpages persist real state via `kairo_prefs`, `KRisk`, `KPortfolio`, `KData`, `KBrain`, and `KGoogle`. Never describe `localStorage` as encrypted hardware storage.

## Track 18 Permanent Requirements (2026-12-24)
- **Zero Markets→Discover redirects:** All 20 canonical instruments stay inside Markets when selected from `#v3SymDrawer`, `#board`, Discover, or Portfolio. Never silently leave old candles visible under a new instrument name.
- **Verified async voice tools:** `execToolCall()` awaits `window.KV3.chartAction()` before replying to Gemini Live. Never verbally confirm opening a chart that failed.
- **Weekly pick revalidation:** `KWeekly.revalidatePick()` must run when displaying saved weekly picks; never leave a pick `READY TO EXECUTE` into imminent high-impact news (≤90m), opposing LTF momentum, stale snapshots (>4h), or breached stops.
- **24/7 autonomous monitoring:** `scanner/continuous_intel.mjs` + `.github/workflows/continuous-intel.yml` run independently on GitHub Actions every 15m Mon–Fri (4h weekends) updating `data/intel-snapshot.json`. GitHub Pages remains strictly the frontend layer.
- **Account survival risk gate:** `KRisk.evaluate()` blocks `MIN_LOT` overflow (`"No suitable trade for your current account size."`), `AVERAGING_LOSER`, and `MARGIN_LOW` (<150%). Live order execution remains disabled (`paper only`).
