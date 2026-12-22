/* What Kairo knows: every rule this project has tested (with its result) and plain definitions of the usual
   trading ideas, plus plain spoken answers built from the multi-timeframe read on screen (KEngine: six timeframes,
   three horizons). Answers are looked up, not invented. Source: Research_Reports/STRATEGY_VERDICTS.md (to 2026-12-14).
   R = result in units of the amount risked per trade, after costs, out of sample. */
"use strict";
const KB = (() => {
  const RULES = [
    {n:"Moving average cross", fam:"trend", k:["moving average", "ma cross", "ema cross", "golden cross"], r:"rejected", say:"Moving average crosses lost on pound dollar and euro dollar, about minus 0.11 R a trade on the one hour and minus 0.22 on the fifteen minute."},
    {n:"Donchian breakout", fam:"trend", k:["donchian", "breakout", "channel"], r:"rejected", say:"Channel breakouts lost on both forex pairs, about minus 0.1 R a trade, and on gold even with a trend-strength filter, minus 0.165 R."},
    {n:"Daily momentum and trend portfolios", fam:"trend", k:["momentum", "trend following", "trend portfolio", "12 month", "50/200", "200"], r:"rejected", say:"Daily trend and momentum portfolios on the major pairs were negative after the broker's costs, and worse in the holdout year."},
    {n:"RSI reversion", fam:"mean reversion", k:["rsi", "overbought", "oversold"], r:"rejected", say:"Fading RSI extremes lost: minus 0.195 R a trade on gold and around zero to minus 0.09 on the forex pairs."},
    {n:"Bollinger reversion", fam:"mean reversion", k:["bollinger", "bands", "mean reversion"], r:"rejected", say:"Fading Bollinger band touches lost: minus 0.09 R a trade on gold over more than a thousand trades, and negative on both forex pairs."},
    {n:"VWAP reversion", fam:"mean reversion", k:["vwap"], r:"rejected", say:"Fading stretches away from the daily VWAP lost minus 0.169 R a trade on gold. The broker only gives tick counts, so true VWAP cannot be tested here."},
    {n:"Asian range breakout", fam:"session", k:["asian", "asia range", "session breakout", "london breakout"], r:"rejected", say:"Trading the break of the Asian range came out around zero, between minus 0.03 and plus 0.03 R a trade. Not an edge."},
    {n:"Asian sweep reversal (Judas swing)", fam:"smart money", k:["judas", "sweep reversal", "asian sweep"], r:"rejected", say:"The Judas swing, fading a sweep of the Asian range, lost between minus 0.11 and minus 0.27 R a trade."},
    {n:"Liquidity sweep fade", fam:"smart money", k:["liquidity", "sweep", "stop hunt", "round number", "prior day"], r:"rejected", say:"Fading sweeps of round numbers, swing points and the prior day's high or low lost about minus 0.1 R a trade and was no better than a placebo."},
    {n:"Fair value gap retest", fam:"smart money", k:["fvg", "fair value gap", "imbalance"], r:"rejected", say:"Fair value gap entries were the worst thing tested: minus 0.26 to minus 0.49 R a trade on a plain retest, and still negative when taken only after a break of structure."},
    {n:"Time-of-day drift", fam:"session", k:["time of day", "hour", "drift", "session"], r:"rejected", say:"Buying or selling at a fixed hour came out at roughly zero on gold, euro dollar and pound dollar."},
    {n:"News surprise direction", fam:"news", k:["news", "nfp", "cpi", "surprise", "calendar", "data release"], r:"rejected, but a lead", say:"Trading the direction of a news surprise is the nearest thing to a lead. Real release times beat fake ones on gold, euro dollar and pound dollar, but with a one hour entry it was about break-even after costs and negative in every holdout. A faster entry has not been tested."},
    {n:"Gold follows the dollar (EURUSD lead)", fam:"intermarket", k:["intermarket", "dollar", "dxy", "correlation", "eurusd lead"], r:"rejected", say:"Using euro dollar as a lead for gold added nothing over gold's own recent return."},
    {n:"Carry", fam:"carry", k:["carry", "swap", "interest rate"], r:"rejected at this broker", say:"Carry on the major pairs was positive in theory, but the broker's swap markup removed it. Positive before costs, negative after."},
    {n:"Index long-only", fam:"indices", k:["index", "indices", "nasdaq", "us30", "s&p", "stocks"], r:"not a signal", say:"Simply holding stock indices long was positive, but that is buy and hold, not a trading signal, and the data only starts in late 2023. Trend rules on indices were rejected."},
    {n:"Macro and machine-learning filters", fam:"model", k:["machine learning", "model", "ai model", "macro filter", "blackout"], r:"rejected", say:"Rate filters, a news blackout filter and a machine learning model on top of the rules did not beat simple baselines."},
    {n:"Gold Hunter rule", fam:"gold", k:["hunter"], r:"rejected", say:"The reconstructed gold Hunter rule was negative in the holdout in all eight versions. Its alerts are for watching only."},
    {n:"Kairo 7-step checklist", fam:"structure", k:["checklist", "seven step", "7 step", "your method", "your rule", "top down", "your strategy"], r:"rejected", say:"My old seven step checklist was tested on fifteen minute data. Gold plus 0.12 R on 57 trades, which is not distinguishable from zero, euro dollar minus 0.03 and pound dollar minus 0.28. All three lost in the 2026 holdout. I no longer read the chart with it."},
    {n:"Kairo multi-timeframe engine", fam:"structure", k:["multi timeframe", "multi-timeframe", "engine", "horizon", "scalp", "intraday", "swing", "position", "four reads", "three reads", "new method", "how do you read"], r:"rejected", say:"I read seven timeframes, from the daily down to the one minute (including thirty minute structure where available), as four separate reads: a scalp from the fifteen, five and one minute, an intraday from the one hour, fifteen and five minute, a swing from the daily, four hour and one hour, and a position read from the daily and four hour. Each takes its entry, stop and targets from its own timeframes only. Its pre-registered backtest on gold, euro dollar and pound dollar did not pass on any of the nine tested scalp, intraday and swing combinations: six were rejected and three had too few trades to judge, and position remains unvalidated. So every opportunity is paper only."},
  ];
  const CONCEPTS = [
    [["break of structure", "bos", "structure break"], "A break of structure is a candle closing beyond the last confirmed swing high or low, in the direction of the trend. I use it to set the trend on each of my six timeframes, from the daily to the one minute."],
    [["change of character", "choch"], "A change of character is a close beyond the last swing against the prevailing trend. It flips that timeframe's trend."],
    [["supply zone", "demand zone", "supply and demand", "order block", "zone"], "A demand zone is the candle a strong rally started from, a supply zone the candle a strong drop started from. Traders watch for price to return there. As a tested rule it showed no edge here."],
    [["pin bar", "rejection candle", "wick"], "A pin bar is a candle with a long wick and a small body, showing price was pushed back from a level."],
    [["atr", "average true range", "volatility"], "ATR is the average range of recent candles. I use it to size stops and judge whether a move is large for the market."],
    [["adx"], "ADX measures how strong a trend is, whatever its direction. Above about 25 is usually called trending."],
    [["spread"], "The spread is the gap between the buy and sell price. You pay it on every trade, and on a small account it is a large part of the cost."],
    [["swap", "overnight fee", "rollover"], "Swap is the fee or credit for holding a position overnight. At this broker it is marked up, which is what killed the carry trade."],
    [["r multiple", "what is r", "risk reward", "risk to reward"], "R is the amount you risk on a trade. Plus 2 R means you made twice what you risked. I quote results in R so they are comparable across markets."],
    [["lot", "lot size", "position size", "minimum lot"], "Position size should come from your risk: the money you accept losing divided by the stop distance. If the broker's smallest lot already risks more than your limit, the right size is zero, not the minimum."],
    [["leverage", "margin"], "Leverage lets a small deposit control a large position. It does not change the odds of a trade, only how fast the account moves, in both directions."],
    [["martingale", "averaging down", "double down"], "Martingale means increasing size after a loss. It hides losses until one run wipes out the account. I will never suggest it."],
    [["walk forward", "out of sample", "backtest", "holdout", "overfit"], "A backtest only counts if the rule is chosen on one stretch of data and judged on a later stretch it never saw. Every rule here is tested that way, with costs, and with one final holdout period used once."],
    [["drawdown"], "Drawdown is the fall from an account's peak to its next low. It tells you what a strategy feels like on its worst run."],
    [["win rate"], "Win rate alone says little. A rule that wins 40 percent of the time can make money, and one that wins 80 percent can lose, depending on the size of wins against losses."],
    [["pip", "point"], "A pip is the standard small unit of price movement, 0.0001 on most pairs and 0.01 on yen pairs."],
    [["smart money", "ict", "smc"], "Smart money concepts cover order blocks, liquidity sweeps and fair value gaps. The parts that can be written as exact rules were tested here and rejected. The rest depends on the reader's eye and cannot be tested."],
    [["fibonacci", "fib"], "Fibonacci retracements have no objective definition I could test, so this project has no evidence for or against them."],
    [["stop loss", "stop"], "A stop loss is the price where you accept the idea was wrong. It should sit where the setup is invalid, and the position is sized from it."],
    [["session", "london", "new york", "asia"], "The trading day has three main sessions: Asia, London and New York. Movement is usually largest when London and New York overlap."],
  ];
  const has = (t, words) => words.some(w => t.includes(w));
  const tested = RULES.filter(r => !r.pending).length, passed = RULES.filter(r => r.r === "validated").length;
  /* Measured record of each horizon on each tested market, keyed "horizon|SYMBOL": the pre-registered walk-forward test
     (Research_Reports/KAIRO_MTF_RESULTS.md, 2026-12-16), out of sample and after costs, and the holdout used once. Written by
     scripts/kairo_evidence.py from the results files; never typed in by hand. Markets not listed were not tested. */
  /* EVIDENCE:BEGIN (generated by scripts/kairo_evidence.py) */
  const EVIDENCE = {"intraday|EURUSD":{"n":72,"avgR":-0.269,"p":0.047,"holdN":35,"holdR":-0.316,"verdict":"INCONCLUSIVE"},"intraday|GBPUSD":{"n":111,"avgR":-0.209,"p":0.055,"holdN":48,"holdR":-0.048,"verdict":"REJECTED"},"intraday|XAUUSD":{"n":190,"avgR":-0.051,"p":0.528,"holdN":40,"holdR":0.023,"verdict":"REJECTED"},"scalp|EURUSD":{"n":36,"avgR":-0.247,"p":0.107,"holdN":30,"holdR":-0.245,"verdict":"INCONCLUSIVE"},"scalp|GBPUSD":{"n":25,"avgR":-0.077,"p":0.704,"holdN":23,"holdR":-0.023,"verdict":"INCONCLUSIVE"},"scalp|XAUUSD":{"n":190,"avgR":-0.033,"p":0.677,"holdN":129,"holdR":-0.062,"verdict":"REJECTED"},"swing|EURUSD":{"n":275,"avgR":-0.04,"p":0.53,"holdN":43,"holdR":0.248,"verdict":"REJECTED"},"swing|GBPUSD":{"n":268,"avgR":-0.071,"p":0.27,"holdN":26,"holdR":-0.129,"verdict":"REJECTED"},"swing|XAUUSD":{"n":198,"avgR":0.003,"p":0.975,"holdN":26,"holdR":0.262,"verdict":"REJECTED"}};
  /* EVIDENCE:END */
  const WF_KEY = "kairo_wf_evidence"; let memWf = null;
  const loadImported = () => {
    if (memWf) return memWf;
    try { const raw = typeof localStorage !== "undefined" ? localStorage.getItem(WF_KEY) : null; return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  };
  function importEvidence(obj) {
    if (!obj || typeof obj !== "object") return false;
    const clean = {};
    for (const [k, v] of Object.entries(obj)) if (v && typeof v === "object") clean[k] = {...v};
    memWf = Object.assign({}, loadImported() || {}, clean);
    try { if (typeof localStorage !== "undefined") localStorage.setItem(WF_KEY, JSON.stringify(memWf)); } catch (e) {}
    return true;
  }
  function clearImportedEvidence() { memWf = null; try { if (typeof localStorage !== "undefined") localStorage.removeItem(WF_KEY); } catch (e) {} }
  function evidenceMap(sym) {
    const s = String(sym || "").toUpperCase().replace(/\..*$/, ""), extra = loadImported() || {}, all = Object.assign({}, EVIDENCE, extra), out = {};
    for (const [k, v] of Object.entries(all)) {
      if (!s || k.endsWith("|" + s) || !/\|[A-Z0-9]{5,10}$/.test(k)) out[k] = v;
    }
    return out;
  }
  const evidence = (key, sym) => {
    const parts = String(key || "").split("|"), hz = parts[0], s = String(sym || "").toUpperCase().replace(/\..*$/, ""), map = evidenceMap(s);
    const e = (key && s && map[key + "|" + s]) || (key && map[key]) || map[hz + "|" + s];
    if (!e) return hz && s ? `the ${hz} read has no walk-forward backtest record on ${s} yet` : null;
    const n = Number.isFinite(e.oosN) ? e.oosN : e.n, avgR = Number.isFinite(e.oosAvgR) ? e.oosAvgR : e.avgR;
    const hN = Number.isFinite(e.holdN) ? e.holdN : null, hR = Number.isFinite(e.holdAvgR) ? e.holdAvgR : e.holdR;
    const dd = Number.isFinite(e.oosMaxDrawdownR) ? e.oosMaxDrawdownR : Number.isFinite(e.maxDrawdownR) ? e.maxDrawdownR : null;
    const verd = String(e.verdict || "INCONCLUSIVE").toUpperCase();
    return `in walk-forward testing the ${hz} read on ${s} averaged ${avgR >= 0 ? "plus" : "minus"} ${Math.abs(avgR)} R a trade after costs over ${n} out-of-sample trades` +
      (hN != null && Number.isFinite(hR) ? `, and ${hR >= 0 ? "plus" : "minus"} ${Math.abs(hR)} R over ${hN} trades in the final holdout` : "") +
      (dd != null ? ` (max drawdown ${dd} R)` : "") +
      `. Verdict: ${verd === "INCONCLUSIVE" ? "insufficient sample or negative — unvalidated" : verd.toLowerCase()}`;
  };
  /* the horizon on screen, with what the page attached to it: risk (the KRisk result), paper (a journal entry), shown (status after the journal) */
  const cur = d => { const m = d && d.mtf; if (!m) return null; const hz = d.hz && m.horizons[d.hz] ? d.hz : m.auto; return {hz, o:m.horizons[hz], H:KEngine.CFG.horizons[hz]}; };
  const dollars = v => (Math.round(v * 100) / 100).toFixed(2) + " dollars";
  function gateSay(o) { const g = o && o.risk; if (!g || !o.setup) return null;
    if (g.ok) return `The risk gate allows ${g.lots} lots on paper. At the stop that loses about ${dollars(g.lossUsd)}` + (g.lossAtMinLotUsd != null && g.lots !== 0.01 ? `, or ${dollars(g.lossAtMinLotUsd)} at 0.01 lot.` : ".");
    const b = g.blocks.filter(x => x.code !== "STATUS"); if (!b.length) return null;
    return "The risk gate blocks it: " + b.slice(0, 3).map(x => x.text).join("; ") + "." + (g.lossAtMinLotUsd != null && !b.some(x => x.code === "NO_BALANCE" || x.code === "MIN_LOT") ? ` At 0.01 lot the stop would cost about ${dollars(g.lossAtMinLotUsd)}.` : ""); }
  function paperSay(o, dg) { const p = o && o.paper; if (!p) return null; const f = v => KEngine.fmt(v, dg), what = p.taken ? "paper trade" : "setup I logged, which the risk gate did not allow,";
    if (!p.outcome) return `The ${what} is open on paper: a ${p.side} from ${f(p.entry)}, stop ${f(p.stop)}, target ${f(p.t1)}.`;
    return `The ${what} is finished on paper: ${p.outcome.reason === "target" ? "it reached the target" : p.outcome.reason === "stop" ? "it hit the stop" : "it ran out of time"}, ${p.outcome.r >= 0 ? "plus" : "minus"} ${Math.abs(p.outcome.r)} R.`; }
  /* the full spoken read of one horizon: KEngine's own sentences, then the journal, the risk gate and the paper-only reminder */
  /* the news read in plain words (KNews), with whether a setup's side goes with it; context only */
  const newsSay = (d, side) => { try { return typeof KNews !== "undefined" && d && d.newsRead ? KNews.say(d.newsRead, d.symbol, Math.floor(Date.now() / 1000), side || null) : []; } catch (e) { return []; } };
  const sideOf = o => o.setup ? o.setup.side : o.candidate ? o.candidate.side : null;
  function standingLabel(o, sym) {
    const emp = o && o.setup && o.setup.empirical ? o.setup.empirical : null;
    if (emp && emp.tier === "validated") return "statistically validated out of sample";
    if (emp && emp.tier === "rejected") return "technically structured on this chart, but rejected in broker walk-forward testing (paper only)";
    const ev = sym && o && o.setup ? evidence(o.setup.evidenceKey, sym) : null;
    if (ev && /Verdict:\s*rejected/i.test(ev)) return "technically structured on this chart, but rejected in broker walk-forward testing (paper only)";
    return "technically supported on this chart, but empirically unvalidated (paper only)";
  }
  function teach(d, hz) {
    const m = d && d.mtf; if (!m) return ["I need a loaded market chart before I can walk you through a lesson."];
    const target = hz && m.horizons[hz] ? hz : (cur(d) ? cur(d).hz : m.auto);
    const o = m.horizons[target], H = KEngine.CFG.horizons[target], s = o.setup, f = v => KEngine.fmt(v, m.digits);
    const w = x => x === "bull" ? "up" : x === "bear" ? "down" : "unclear", out = [];
    const D = m.tf && m.tf.D1, dFlip = D && D.trend === "bull" ? D.flipDown : D && D.trend === "bear" ? D.flipUp : null;
    out.push(`Lesson on ${d.name} (${H.say} read): the daily trend is ${w(m.daily.trend)}` + (dFlip != null ? `, and it flips if a daily candle closes ${m.daily.trend === "bull" ? "below" : "above"} ${f(dFlip)}.` : "."));
    if (s) {
      out.push(`Structure: this is a ${s.type} ${s.side} from the ${s.where} (${s.trendFollowing ? "with" : "against"} the ${KEngine.TF_SAY[H.ctx]} trend). Entry ${f(s.entry)}, stop ${f(s.stop)}` + (s.stopSetATR != null ? ` (${s.stopSetATR} setup ATRs)` : "") + `, first target ${f(s.t1)} (${s.rr1} R after spread).`);
      out.push(`Why that stop matters: if price reaches ${f(s.stop)}, the setup idea is invalidated. Never widen a stop to avoid taking a loss.`);
    } else if (o.candidate) {
      out.push(`Setup status: ${o.status.toLowerCase()}. Price is watching a ${o.candidate.type} ${o.candidate.side} at the ${o.candidate.where}` + (o.next ? `, waiting for ${o.next}.` : "."));
    } else {
      out.push(`Setup status: ${o.status.toLowerCase()}. Patience matters — with no clear level, doing nothing protects capital.`);
    }
    const reg = m.tf && m.tf[H.set] && m.tf[H.set].regime;
    if (reg) out.push(`Market regime on ${KEngine.TF_SAY[H.set]}: ${reg.trend || "unknown"} with ${reg.vol || "unknown"} volatility` + (reg.volState ? ` and ${reg.volState} volume.` : "."));
    const oppAlt = (o.others || []).find(x => (s ? x.side !== s.side : o.candidate ? x.side !== o.candidate.side : false));
    if (oppAlt) out.push(`Competing scenario: a ${oppAlt.type} ${oppAlt.side} (${(oppAlt.confirmationStatus || oppAlt.state).replace(/_/g, " ")}) is also on the chart, which is why confirmation matters before acting.`);
    if (m.comparison && m.comparison.conflicts && m.comparison.conflicts.length) out.push(`Cross-horizon conflict: ${m.comparison.conflicts[0]}.`);
    out.push(`Evidence check: this read is ${standingLabel(o, m.symbol)}.`);
    return out;
  }
  function read(d, hz) { const m = d && d.mtf; if (!m) return ["I could not compute the multi-timeframe read for " + (d ? d.name : "this market") + "."]; hz = m.horizons[hz] ? hz : cur(d).hz; const o = m.horizons[hz], out = KEngine.say(m, hz, d.name);
    if (o.executionState && (o.executionState === "REVALIDATION REQUIRED" || o.executionState === "CONFIRMATION WEAKENED") && o.setup && o.setup.revalidation) {
      out.push(`Execution readiness: ${o.executionState.toLowerCase()}.`);
      if (o.setup.revalidation.contradictions.length) out.push(`Contradiction: ${o.setup.revalidation.contradictions[0]}.`);
      if (o.setup.revalidation.restoreConditions.length) out.push(`To restore readiness: ${o.setup.revalidation.restoreConditions[0]}.`);
    }
    if (o.setup && o.setup.adaptiveEntry && o.setup.adaptiveEntry.action !== "KEEP_ORIGINAL") {
      out.push(`Entry assessment: ${o.setup.adaptiveEntry.reason}.`);
    }
    if (o.setup) { const ev = evidence(o.setup.evidenceKey, m.symbol); out.splice(Math.min(2, out.length), 0, "Before the levels, the record: " + (ev || standingLabel(o, m.symbol)) + ". So this is paper only, not a trade."); }   // the record comes before any entry line
    out.push(...newsSay(d, sideOf(o)));
    const p = paperSay(o, m.digits); if (p) out.push(p); const g = o.executionState === "READY TO EXECUTE" || o.status === KEngine.STATUS.ENTRY ? gateSay(o) : null; if (g) out.push(g);
    if (o.setup) out.push("I do not place trades.");
    return out; }
  function answer(raw, data) { const t = " " + raw.toLowerCase().replace(/[?!.,]/g, " ") + " ";
    if (/teach me|help me learn|explain (this|the) (chart|setup|read|decision)|walk me through|bullish vs bearish|buy vs sell|both sides|what would change your mind|how did you decide/.test(t) && data && data.mtf) return teach(data);
    if (/should i (take|enter|buy|sell|trade)|take (this|the|that) trade|can i (buy|sell|enter)|is it (safe|good) to (buy|sell)/.test(t))
      return ["My answer comes from the tests, not from the chart. No rule has passed validation, so the answer is no trade.", data && cur(data) ? "What you see on " + data.name + " is a chart read for paper trading. On the " + cur(data).H.say + " read the status is " + (cur(data).o.shown || cur(data).o.status).toLowerCase() + "." : "Ask me to analyse a market and I will show you what I see, as a paper call."];
    if (/what works|anything work|which (rule|strategy|method|one)|best (strategy|rule|method|setup)|worthy|worth (using|trading)|profitable|what do you trust|what should i use/.test(t))
      return [`I hold ${tested} families of rules that were tested on real broker data after costs. None passed.`, "The nearest leads are these. News surprise direction, which beat its placebo but only breaks even after costs. Carry, which works before the broker's swap markup and not after. And discretionary chart calls, which are still being graded.", "So I use everything as context and I trust nothing as a signal yet. What would change that is new information, like positioning or real volume, or a larger account so costs stop dominating."];
    if (/what (have|did) (you|we) test|everything.*test|list.*(rules|strateg|tests)|how many (rules|strateg|tests)|what do you know/.test(t))
      return [`I know ${tested} tested rule families and ${CONCEPTS.length} core ideas.`, "Tested: " + RULES.map(r => r.n).join(", ") + ".", "Ask me about any of them, for example: did RSI work on gold?"];
    if (/why (no|not|is there no|are you not)|why.*no trade/.test(t) && cur(data)) { const {o, H} = cur(data), b = o.blocks && o.blocks[0];
      return [b ? `On the ${H.say} read of ${data.name}: ${b.text}.` : o.next ? `On the ${H.say} read of ${data.name} the status is ${(o.shown || o.status).toLowerCase()}. I am waiting for ${o.next}.` : `On the ${H.say} read of ${data.name} the status is ${(o.shown || o.status).toLowerCase()}.`, "And even a confirmed entry is only a paper call, because this way of reading the chart did not pass its backtest."]; }
    if (/what else|full read|other read|everything you see|the desk|more detail|context/.test(t) && data)
      return [`Here is the rest of what I see on ${data.name}: ` + data.desk.map(d => d.say).join(", ") + ".", "None of those readings comes from a rule that passed testing, so they are context only."];
    if (/how much.*risk|risk per trade|how much should i/.test(t)) return ["Risk a small fixed fraction of the account on each trade, around one percent, and size the position from the stop distance.", "If the smallest lot the broker allows already risks more than that, the honest size is zero. Every rule I tested hit that wall on a small account."];
    const rule = RULES.map(r => [r, r.k.filter(w => t.includes(w)).length]).filter(x => x[1]).sort((a, b) => b[1] - a[1])[0];
    const con = CONCEPTS.find(c => has(t, c[0]));
    if (rule && (/work|test|good|profit|edge|result|reliable|use|trade|about|did|does/.test(t) || !con)) return [rule[0].say, "Verdict: " + rule[0].r + "."];
    if (con) return rule ? [con[1], rule[0].say] : [con[1]];
    return null; }
  /* Plain answers about the read on screen, built from the read itself. Works with no AI at all. */
  function status(raw, d) { if (!d || !d.mtf) return null; const t = " " + raw.toLowerCase().replace(/[?!.,']/g, " ") + " ";
    const asks = /(trend|bias|4 ?h(r|our)?|four hour|1 ?h(r|our)?|one hour|30 ?m|thirty minute|daily|minute|step|checklist|scalp|intraday|swing|position|setup|entry|status|conflict|prefer).*(agree|not|why|when|flip|change|turn|need|still|stuck|yet)|(agree|why|when|flip|change|need|still|stuck).*(trend|bias|4 ?h|four hour|1 ?h|one hour|30 ?m|thirty minute|daily|minute|step|checklist|scalp|intraday|swing|position|setup|entry|status|conflict|prefer)|why (no|not|isn t there a) trade|waiting for|what s missing|what is missing|what do you need|were you watching|was it watching|are you watching|still watching/.test(t);
    if (!asks) return null; return summary(d); }
  function summary(d) { const c = cur(d); if (!c) return null; const m = d.mtf, {hz, o, H} = c, f = v => KEngine.fmt(v, m.digits), w = x => x === "bull" ? "up" : x === "bear" ? "down" : "unclear", out = [];
    out.push(`On the ${H.say} read of ${d.name} the status is ${(o.shown || o.status).toLowerCase()}.`);
    if (m.comparison && m.comparison.preferredReason) out.push(m.comparison.preferredReason);
    if (m.comparison && m.comparison.conflicts && m.comparison.conflicts.length) out.push("Conflicts: " + m.comparison.conflicts.join("; ") + ".");
    if (o.blocks && o.blocks.length && !o.setup) out.push(o.blocks[0].text.charAt(0).toUpperCase() + o.blocks[0].text.slice(1) + ".");
    for (const tf of [H.ctx, H.set, H.trg]) { const S = m.tf[tf]; if (!S) continue; const nm = KEngine.TF_SAY[tf], to = S.trend === "bull" ? S.flipDown : S.trend === "bear" ? S.flipUp : null;
      out.push(`The ${nm} trend is ${w(S.trend)}.` + (to != null ? ` It turns ${S.trend === "bull" ? "down" : "up"} when a ${nm} candle closes ${S.trend === "bull" ? "below" : "above"} ${f(to)}.` : S.trend ? " It needs a fresh swing, then a close beyond it, before it can turn." : "")); }
    if (o.plan && !o.setup) out.push(o.plan); if (o.paper) out.push(paperSay(o, m.digits));
    if (o.setup) { const ev = evidence(o.setup.evidenceKey, m.symbol); out.push("Before the levels, the record: " + (ev || standingLabel(o, m.symbol)) + ". So this is paper only, not a trade.", ...KEngine.say(m, hz, d.name).slice(2)); }
    else if (o.next) out.push("What I am waiting for: " + o.next + ".");
    out.push(...newsSay(d, sideOf(o)));
    const g = o.status === KEngine.STATUS.ENTRY ? gateSay(o) : null; if (g) out.push(g);
    out.push("I checked at " + new Date(d.as_of_utc.replace(" ", "T") + "Z").toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:false}) + " your time" + (d.every ? ", and while watching " + (d.broker ? "I get your broker's chart about every " + (d.every > 200 ? "five minutes" : "minute") : "I check every " + (d.every > 60 ? "two minutes" : "fifteen seconds")) : "") + ". Price is " + f(m.price) + "."); return out.filter(Boolean); }
  return {answer, status, summary, read, teach, standingLabel, gateSay, paperSay, newsSay, evidence, evidenceMap, importEvidence, clearImportedEvidence, EVIDENCE, WF_KEY, cur, RULES, CONCEPTS};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KB;
