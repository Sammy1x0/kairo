# Kairo Continuation Handoff

Updated: 2026-12-21 (Africa/Lagos)

## Original objectives

Continue the Kairo intelligence upgrade without rebuilding working components. Preserve Antigravity's fixes, repair data/chart regressions, improve deterministic market structure, indicators, adaptive regime/strategy selection, multi-timeframe decisions, risk controls, KJournal/backtesting, Gemini tool calling and usage efficiency. Kairo must prefer `NO TRADE` when evidence or data is insufficient, never invent market facts, and must not enable automated live trading or incur unapproved costs.

## Standing requirements for every continuation

- Resume from this handoff, git status -sb, git log -5 --oneline and the relevant diffs. Preserve verified Astra, Claude and Antigravity work. Reuse tests and evidence, avoid repeated audits, unnecessary agents, research, rewrites and Gemini calls. Batch targeted checks before full regression. Never trade away accuracy, testing or capital protection to conserve usage.
- On each instrument evaluate applicable strategies together and all four horizons independently. Compare actual confirmation, internal/external structure, regime fit, local obstacles, net R after costs, matched historical expectancy and execution feasibility. Choose the best supported eligible paper opportunity or wait. Never force direction, tiny stops, distant targets or approval from scarce samples. Explain alternatives, missing evidence, source, freshness and invalidation. Preserve chart studies, monitor, feeds and forward validation.
- At every meaningful milestone record files, decisions and rationale, evidence, open tasks, blockers and exact continuation commands here. Commit and push only tested changes on the authorized continuation branch. Verify remote HEAD equals the commit and local tree. Checkpoint early if resources run low. Keep incomplete work isolated, record any push failure and preserve a patch. No history rewrites, secrets, unapproved spend, live automation or production deployment.

## Continuation index

- [AGENTS.md](AGENTS.md) governs safety, scope, usage, delivery, test and synchronization requirements. [BUILD_STATUS.md](BUILD_STATUS.md) is the short current status. [METHODS.md](METHODS.md) records objective definitions, sources, limitations and study design. CHECKPOINT.md is historical.
- Verified predecessor 06cc932f689043aaeea2e66e50e56fad2fb4698f on codex/kairo-intelligence. The exact latest checkpoint is the containing commit. Use git log -1 --format=%H -- KAIRO_HANDOFF.md and verify against the remote branch. A file cannot embed its own final commit SHA.
- Keep the existing MT5 feed and infrastructure independent from optional manual execution estimates. Do not change credentials, account settings, connection or laptop configuration. Verify symbol-specific units, cent versus standard lots, quote side, conversion, costs and margin. Never infer suitability from market validity.
- Persist intended techniques and acceptance criteria before substantive changes. Update both continuity files, test, commit, push, then compare remote SHA and tree at each milestone. Conserve usage permanently. Preserve dedicated mobile pages and separate settings categories. Keep research isolated until meaningful out-of-sample evidence and approval exist.

## Recovered repository state

- Authoritative checkout: `/workspace/scratch/kairo-full`
- Working branch: `codex/kairo-intelligence` tracking the same name on origin. Main stays unchanged.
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

Initial handoff 8b6980a7 recovered, no interrupted edits. Current SHA is always `git log -1 --format="%H %s"` because each implementation commit includes this file.

### Feed and replay checkpoint (parent 8b6980a7)

- `kairo-data.js` validates HTTP, price envelopes, symbol rows, OHLC, bar ordering, timestamps and bid/ask before caching. Concurrent reads deduplicate. Charts retain forming candles, desk uses closed candles. The news risk window includes recent releases.
- `kairo-engine.js` rejects stale setup/context/quote data, crossed quotes and future bars. Cache compares candle content so same-time revisions refresh. `backtest/replay.mjs` supplies closed-only input and actual trigger close, fixing one-bar lag. The no-lookahead test now compares independent linear and binary paths.
- `index.html` clears an obsolete decision on refresh failure. `tests/feed.test.mjs` covers the changes, `tests/track1.test.mjs` tracks the corrected closed-desk argument.
- Passed 8/8 via `node --test tests/feed.test.mjs tests/track3.test.mjs`. No live calls. No new performance claim. Recheck historical results after the timing fix.

### Constraints for every continuation

Keep paper-only. Preserve deterministic facts and separate interpretation, avoid invented volume, forecasts and confidence. Keep existing UI, charts, alerts and watchlists. Evaluate HH/HL/LH/LL, BOS/CHoCH, supply/demand, gaps, liquidity, failures, candles, EMA20/50, volatility and momentum on closed bars. Only report VWAP with verified volume. Match strategy to trend, boundary, confirmed breakout, sweep or reversal. Abstain under uncertainty, cost, volatility, spread or news risk. Use D1/H4 context, H1 bias, M15 setup, M5 confirmation and optional M1 precision. Keep local stops, structural targets, net RR, risk budgets, holding windows and invalidation explicit. Cover swing and position independently. Log decisions, rejections and excursion/outcome data. Split replay chronologically with costs and report sample, expectancy, drawdown, risk-adjusted returns and limitations. Never auto-promote, loosen live controls, pay for services or expose keys. Let Gemini explain only validated evidence and preserve tool signatures. Use compact bounded requests, no polling.

### Adaptive decision checkpoint (parent f34f3f04 verified on GitHub)

- `kairo-core.js` reuses EMA, Wilder RSI/ADX with neutral flat RSI. `kairo-data.js` identifies traded Binance volume. `kairo-engine.js` adds confirmed internal/external structure, equal levels, candle context, displacement origins (proxy), 50-bar premium/discount, EMA alignment/slope/cross/touch, momentum, ATR rank, and complete-day-only UTC VWAP. Unknown volume stays unavailable.
- Adaptive paper rules require specific setup/trigger evidence for trend pullbacks, inside-range turns, displaced breakout retests and sweep shifts. Block volatility extremes, conflicts, rollover, nearby high-impact news and unsupported countertrend entries. D1/H4/H1 inform short reads, local levels set risk. Added separate D1/H4 position horizon and `kairo-risk.js` freshness limit. No live strategy promotion.
- `index.html`, `kairo-knowledge.js` present four horizons, indicators and gated READY/WAIT/NO TRADE/INVALIDATED decisions. Board reviews are unsized. Corrected journal regime and labeled earlier evidence. `backtest/replay.mjs` now retains alignment counts for zero trades (an initial test caught this missing shape).
- Passed 12/12 via `node --test tests/intelligence.test.mjs tests/feed.test.mjs tests/track3.test.mjs` plus inline script parse. No evidence of profitability.

### Capital and replay checkpoint (parent 915aab8e verified on GitHub)

- `kairo-risk.js` shares economic calculations with `kairo-journal.js` and `backtest/replay.mjs`. USD-based FX converts P&L at the exit. Bid-chart model charges spread once, adverse 0.25 spread per side and $7 per lot round trip. These are paper assumptions. Unknown contracts, stale/missing spread, expired or late signals, target/stop errors, missing calendar or journal in the UI, and sub-1R net first targets on engine plans block sizing. Open risk reserves portfolio (2%), daily and drawdown capacity. No live risk changes.
- `kairo-data.js`, `index.html`, `kairo-engine.js` pass fresh calendar, current quote and observed bar into risk checks, show net RR and avoid synthetic target multiples. Journal preserves first decision, records transitions, context, entry drift, costs, signals, invalidations and gap losses. Default performance excludes rejections. Use `J.breakdown(["config","symbol","horizon","strategy","marketRegime","session"])`. Per-trade mean/SD is descriptive only.
- Replay reuses settlement, enters only on trigger close, reports rejected/censored counts, supports timestamped calendar availability and expanding history in `walkForwardFolds` before 20% holdout. Unsized simulations exclude portfolio effects. Broker contract ticks, time-varying fees, margin, swap and intrabar path remain unverified. A forming bar may include earlier extremes in excursion metrics.
- 22/22 passed via `node --test tests/{capital,track1,track3,intelligence,feed}.test.mjs`. New `tests/capital.test.mjs` includes tiny balances, USDJPY, no backfills, net exits, capped losses, chronological folds.

### Grounded analysis checkpoint (parent ee4599c4 verified on GitHub)

- `kairo-brain.js` uses compact selected-horizon facts, scoped history, deterministic answers to signal requests, strict signed numbers and verified news only. Gemini uses Flash Lite by default and Flash for complex comparisons. Discovery filters generateContent names when checking a key or replacing a missing model. No upgrade to Pro. Cap four requests, one retry, two tool rounds, six read-only calls. No retry on quota/auth errors. Retain full signed turns, parallel response IDs and tool schemas. Bound text cache to 12 entries / 15 seconds, coalesce identical requests and clear on key changes.
- `index.html` checks the model list. `kairo-news.js` excludes invalid releases and duplicate/conflicting votes. `kairo-journal.js` allows like-for-like legacy comparisons, never mixed configurations.
- 10/10 passed via `node --test tests/{track2,grounding}.test.mjs` with mocks only. Enabled models and tool support for a real key are unverified. No paid inference or live news requests. Numeric membership cannot establish semantic truth. AI remains explanatory only.

### Frozen feed validation (parent 456f8eac verified on GitHub)

- Run `node backtest/snapshot.mjs 934cad1e` after fetching the feed branch. Validated the board, bid, history, ATR and overlay for nine symbols and six timeframes per symbol as of the archived feed timestamp. Price accuracy against a separate venue remains unknown.
- Ran EURUSD, GBPUSD and BTCUSD across all four horizons with fixed rules, modeled costs, 60/20/20 splits, three expanding-history folds and independent no-future checks at each 70% cut. 2,535 / 1,057 / 1,083 flat evaluations. Only one settled trade (EURUSD swing out-of-sample, -1R). One BTCUSD swing censored at the out-of-sample boundary. Zero settled holdout trades. The folds overlap the split sample and do not count as additional evidence. No archived event calendar. Insufficient evidence to select winners, adjust thresholds, promote or estimate profitability.
- `python3 tests/webkit_smoke.py 934cad1e` on a local GTK display with WebKitGTK 4.1, Python standard library and git. `tests/chart-smoke.js` drives the actual app offline. Passed 1366×850 and 390×844. Restored BTCUSD, rendered nine symbols, switched to GBPUSD, clicked four horizons and six timeframe buttons, verified colored chart pixels and canvas data, zero runtime errors or horizontal overflow. This tests WebKit viewport sizes, not iOS hardware, CDN 3D face or microphone access.

### Browser safeguards (parent 56b7b2ce verified on GitHub)

- `kairo-journal.js` validates stored records, verifies writes, retains recent realized losses, detects changed exposure revisions before paper fills and isolates non-exposure observations. Optimistic browser storage checks reduce cross-tab races without guaranteeing atomicity.
- `kairo-risk.js` rejects mismatched, timed-out or blocked setups and latches the kill switch after a failed settings write. `index.html` requires a verified journal save before READY. Browser clock, quote, trigger and calendar deadlines remove outdated permissions even with watch off. Failed refresh and cross-tab changes invalidate cached reads. `kairo-data.js` exposes calendar deadlines. `kairo-brain.js` answers execution requests with no usable read locally.
- Passed 19/19 via `node --test tests/{capital,grounding,feed}.test.mjs` including broken storage, revisions, timing and unavailable inputs. `tests/chart-smoke.js` validated expiry and preserved longer horizons on both WebKit sizes with simulated clock advancement.

### Local confirmation and monitoring (parent cd8ea7dc verified on GitHub)

- New brief adds the USDCAD watch investigation, multi-timeframe evidence, structural zones, six real progress checks, native adjustable long/short planning, broker constraints and realistic execution. Keep execution paper-only.
- Comparable case, exact incident timestamp unknown. At feed 926d52b7 (2026-12-21 10:20:45 UTC) main f11c5b40 watched a USDCAD sweep buy at 1.44147 awaiting a one-minute close above 1.44160. It had no confirmed entry. M15 bullish external structure coexisted with bearish internal CHoCH. M5 internal BOS through 1.44147 held with bearish M1. Prior continuation falsely blocked on Friday's D1 close after reopening.
- kairo-engine.js mtf-1.2.0 / adaptive-paper-2 recognizes the Friday close for supported FX/metals, checks adjacent short timeframe timestamps and OHLC, filters watches before ranking, rejects lost reclaims and corroborated opposing local breaks. First obstacle takes priority over R. ATR pivot bands describe flips, retests and failed breaks. No synthetic measured targets. index.html and kairo-data.js distinguish watches, paper risk and specific steps. Inspect each timeframe, invalidation, source and alternatives. kairo-brain.js passes selected facts to the compact context.
- Passed 19/19 via node --test tests/{intelligence,feed,grounding}.test.mjs. node backtest/snapshot.mjs 926d52b7 USDCAD verifies LOCAL and NO TRADE, nine markets / six frames, four causal cuts, zero settled USDCAD trades. WebKit smoke passed both sizes at 926d52b7. No profitability evidence.

### Order and volume semantics (parent 7ef69a7e verified on GitHub)

- kairo-risk.js study() converts market/limit/stop order prices to the existing bid-based economics, models both sides and returns cash risk, blended full-target reward, R, estimated costs, trigger semantics and margin. Strictly non-executable. Optional broker terms in evaluate() can only block a paper decision. Current feed supplies no authenticated account constraints. No automatic live permission.
- kairo-journal.js sizes exits in whole 0.01-lot steps when a plan is sized. TP1 closes a single step, odd step goes to TP1, unsized research retains a theoretical equal split. kairo-knowledge.js distinguishes second target and adjusted-stop exits.
- Passed 16/16 node --test tests/{capital,track3}.test.mjs including market symmetry, pending types, margin, broker restrictions, costs and odd/small volumes.

### Native position studies (parent 2c1db644 verified on GitHub)

- kairo-position.js and index.html use the existing canvas and risk model. Engine plans and open paper positions draw automatic entry, SL, TP areas and R, with costs and cash estimates for sized plans. Long/short copies accept manual order, entry, stop, target, lots and optional broker inputs. No top-up of missing balances or inferred margin. No submission, decision override or journal writes from this tool.
- WebKit caught delayed spoken narration replacing a manually chosen interval. Manual chart controls now take priority. Extended tests/chart-smoke.js passed at 1366×850 and 390×844 (python3 tests/webkit_smoke.py 926d52b7 under GTK). Verified both actual shaded canvas regions, long/short quote sides, edits, pending threshold semantics, minimum size, invalid reset, unchanged decisions, all chart/navigation and expiry checks. Synthetic UI levels are test-only.

### Observation time and forward measurement (parent badb4c6e verified on GitHub)

- kairo-engine.js ends confirmation on the next trigger interval even if the next bar is delayed. index.html distinguishes the observed bid from the signal close. kairo-risk.js rejects a quote from outside the forming trigger candle or before confirmation.
- kairo-journal.js uses the observed bid and excludes extrema already present on entry, and excludes undated exit-bar extremes. Plan-based MAE/MFE are lower bounds. Kept legacy excursion semantics for older records. tests/capital.test.mjs added synchronization and path regressions.
- 25/25 passed with node --test tests/{capital,track2,intelligence}.test.mjs.

### Simultaneous selection (parent cfb292b1 verified on GitHub)

- kairo-engine.js mtf-1.3.0 / adaptive-paper-3 preserves qualified alternatives and their own six steps. select() checks each against one exposure snapshot. Rank by eligibility and confirmation, regime-specific structure, displacement, context, supported prior return, net R to TP1 and relative costs. Equally supported opposing entries abstain. Only one eligible paper winner per instrument, manual horizon selection remains inspectable. This ordering is a testable policy, no forecast or probability.
- kairo-journal.js prior() considers earlier settled, costed, taken paper records only. Match by revision, symbol, horizon, strategy, regime, direction and session. Below 30 or when the descriptive bootstrap interval overlaps zero the history is neutral. A negative upper bound vetoes, a positive lower bound only breaks evidence ties. No live parameter changes. Results may be serially dependent and selection-biased.
- index.html compares before recording, shows alternatives, net R, context, cost and reason. kairo-brain.js sends compact comparison facts. backtest/replay.mjs applies cost-aware strategy selection within each isolated horizon, without pretending to have account sizing or forward history.
- tests/selection.test.mjs covers six simultaneous candidates, account feasibility, reranking, opposing horizons, watches, sparse/mismatched/future records, negative evidence and unsized replay. node --test tests/{selection,intelligence,capital,grounding}.test.mjs 33/33. WebKit 1366×850 + 390×844 passed on 926d52b7 during integration. Repeat after final edits.

### Scheduled observer parity (parent 917d59dc verified on GitHub)

- kairo-data.js shares feed validation, snapshot composition and calendar parsing. alerts/check.mjs now uses those helpers, all four horizons and the comparison engine. alerts/paper.mjs reuses KRisk and KJournal for unsized observation, no account approval, inferred fill, READY, orders or delivery change. Config-separated paperV3 history retains 500 outcomes. Legacy spread-only state remains intact and ungraded. Missed intervals including weekend gaps censor the server observation.
- Removed duplicate server settlement which could replay pre-TP1 candles against an adjusted stop. Alert descriptions use observed bid, estimated net R and dated evidence. Scheduled alerts have no account-specific forward history or margin. Paper results remain separate from user balances.
- tests/paper.test.mjs includes fixture-only scheduled execution with no credentials, prior releases, cost and freshness vetoes, gaps and repeated bars. node --test tests/{paper,selection,feed}.test.mjs 13/13. Final message and cohort summary integration rechecked 4/4. Never run alerts/check.mjs against real Telegram to test.

### GBPUSD range signal and execution clarity (parent 703e67de verified on GitHub)

- Replayed the public feed at 9c16e001 (18:35 UTC trigger), 380eab8e and 8912d0db. Main f11c5b40 carried a confirmed intraday range pattern after two and three more M5 closes. Branch already said NO TRADE from the trigger. The M5 bid close 1.27773 above 1.27762 was inside M15 resistance 1.27767–1.27791. H1 resistance near 1.27801 left too little room. A pattern alone never grants risk approval.
- kairo-engine.js shares directional obstacles with kairo-position.js for manual levels using current bid coordinates. Historical signals retain frozen levels. index.html shows the blocker, trigger time, age and timeframe-specific structure. Manual studies show both quotes and treat size as total across exits. They cannot see or place orders. No strategy retuning.
- tests/capital.test.mjs covers split exposure and spread counting. Targeted capital, selection and intelligence passed 27/27. backtest/snapshot.mjs pins this case and USDCAD. Passed for r in 9c16e001 380eab8e 8912d0db 926d52b7 with node backtest/snapshot.mjs "$r" --verify-only. tests/chart-smoke.js via python3 tests/webkit_smoke.py 380eab8e passed 1366×850 and 390×844 on authenticated local GTK display, nine symbols, six frames, four horizons, both studies and the rejection. Chromium binary unavailable. No live broker assessment.

### Isolated replay and full regression (parent f9f9b84b verified on GitHub)

- backtest/replay.mjs splits cohort statistics by side as well as instrument, horizon, strategy, regime and session. Censor missing trigger intervals separately from unresolved window ends, consistent with scheduled observation. Price gaps between contiguous bars still settle at adverse opens. Missing intervals include weekends until a venue-specific schedule is verified.
- backtest/snapshot.mjs emits split order, config, realized R, costs checks, cohort metrics, folds and censoring. It asserts timestamps stay in their own split. tests/capital.test.mjs verifies gap vs price jump, unresolved split and opposing directions. Focused capital, track3 and paper passed 24/24. node --test tests/*.test.mjs passed 58/58. python3 tests/webkit_smoke.py 926d52b7 passed 1366×850 and 390×844, no runtime faults.
- Reproduce with git fetch origin feed then node backtest/snapshot.mjs a5e13c0b USDCAD EURUSD GBPUSD BTCUSD USDJPY AUDUSD NZDUSD USDCHF XAUUSD. Run in two batches here. All 36 symbol/horizon checks passed independent prefix comparisons. Fixed adaptive-paper-3 rules, assumed spreads, 1.8× modeled rollover, quarter-spread slip per fill and USD 7/lot round trip. No dated event calendar, account or actual fills. 7,598 / 3,249 / 3,244 evaluations across 60/20/20 windows. Only one simulated opening, USDJPY position holdout, censored for missing interval. Zero settled including all three folds. Expectancy, drawdown, profit factor and win rate unavailable. Do not infer a live edge or loosen filters.

### Continuity and scope (verified parent 82016372)

- Recovered clean 82016372 including the GBPUSD case, pinned replay and 58 passing tests. AGENTS.md and BUILD_STATUS.md did not exist. Added both, indexed METHODS.md research, acceptance tests and decisions. No application, account or deployment changes.
- Checks — Verified GitHub head against local history, documentation targets and staged whitespace. Retain prior test results unchanged.

### Separate manual account scenarios from market analysis (verified parent 06cc932f)

- kairo-account.js validates currency, explicit contract and lot type, price and volume grids, costs, reserve limits, execution side, quote age and margin. kairo-risk.js shares order rules. No account scenario can approve a trade.
- index.html and kairo-account-page.js add Chart → Position → Check my account, with private Balance, Contract and Order pages. No access to the broker, AI, paper balance, persistent storage or feed settings. See METHODS.md for assumptions, limits and manual broker verification.
- tests/account.test.mjs and tests/chart-smoke.js exercise denomination, split exposure, order feasibility, margin and page isolation. Account-specific results are unverified without direct user confirmation of the effective economic units and terms.
- Checks — node --test tests/{account,capital}.test.mjs passed 20/20. WebKit with 380eab8e at 1366 and 390 px passed, 9 symbols, six charts, both sides, synthetic USC estimate and currency reset, no recorded faults. No live account access.

## Outstanding work in priority order

1. Add an independent M30 view, regime explanations and dedicated mobile navigation with isolated settings, retaining all feed and risk gates.
2. Measure strategy rejection counts, gap coverage and losing streaks. Test frozen hypotheses against pinned archives. Longer synchronized tick and calendar history, verified broker terms, live Gemini and delivery remain unavailable or unverified.

## Checkpoint policy

After each meaningful milestone, update this file, run focused tests, commit with a descriptive message, push to the authorized branch without force-pushing, and verify with `git ls-remote origin refs/heads/<branch>`. If shell push is unavailable, use the authenticated GitHub connector to create the exact safe checkpoint and record the resulting remote SHA.
