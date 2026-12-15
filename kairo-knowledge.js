/* What Kairo knows: every rule this project has tested (with its result) and plain definitions of the usual
   trading ideas. Answers are looked up, not invented. Source: Research_Reports/STRATEGY_VERDICTS.md (to 2026-12-14).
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
    {n:"Kairo 7-step checklist", fam:"structure", k:["checklist", "seven step", "7 step", "your method", "your rule", "top down", "your strategy"], r:"rejected", say:"My own seven step checklist was tested on fifteen minute data. Gold plus 0.12 R on 57 trades, which is not distinguishable from zero, euro dollar minus 0.03 and pound dollar minus 0.28. All three lost in the 2026 holdout. So what I tell you is a chart read, not a signal."},
  ];
  const CONCEPTS = [
    [["break of structure", "bos", "structure break"], "A break of structure is a candle closing beyond the last confirmed swing high or low. I use it to set the bias on each timeframe."],
    [["change of character", "choch"], "A change of character is the first break of structure against the prevailing trend."],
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
  const tested = RULES.length, passed = RULES.filter(r => r.r === "validated").length;
  function answer(raw, data) { const t = " " + raw.toLowerCase().replace(/[?!.,]/g, " ") + " ";
    if (/should i (take|enter|buy|sell|trade)|take (this|the|that) trade|can i (buy|sell|enter)|is it (safe|good) to (buy|sell)/.test(t))
      return ["My answer comes from the tests, not from the chart. No rule has passed validation, so the answer is no trade.", data ? "What you see on " + data.name + " is a chart read for paper trading. " + data.speech[data.speech.length - 1] : "Ask me to analyse a market and I will show you what I see, as a paper call."];
    if (/what works|anything work|which (rule|strategy|method|one)|best (strategy|rule|method|setup)|worthy|worth (using|trading)|profitable|what do you trust|what should i use/.test(t))
      return [`I hold ${tested} families of rules that were tested on real broker data after costs. None passed.`, "The nearest leads are these. News surprise direction, which beat its placebo but only breaks even after costs. Carry, which works before the broker's swap markup and not after. And discretionary chart calls, which are still being graded.", "So I use everything as context and I trust nothing as a signal yet. What would change that is new information, like positioning or real volume, or a larger account so costs stop dominating."];
    if (/what (have|did) (you|we) test|everything.*test|list.*(rules|strateg|tests)|how many (rules|strateg|tests)|what do you know/.test(t))
      return [`I know ${tested} tested rule families and ${CONCEPTS.length} core ideas.`, "Tested: " + RULES.map(r => r.n).join(", ") + ".", "Ask me about any of them, for example: did RSI work on gold?"];
    if (/why (no|not|is there no|are you not)|why.*no trade/.test(t) && data) { const n = data.steps.find(s => !s.done);
      return [n ? `On ${data.name} I am still waiting for this step: ${n.name}.` : data.speech[data.speech.length - 2] || "Every step is done.", "And even a complete checklist is only a paper call, because the checklist itself failed its backtest."]; }
    if (/what else|full read|other read|everything you see|the desk|more detail|context/.test(t) && data)
      return [`Here is the rest of what I see on ${data.name}: ` + data.desk.map(d => d.say).join(", ") + ".", "None of those readings comes from a rule that passed testing, so they are context only."];
    if (/how much.*risk|risk per trade|how much should i/.test(t)) return ["Risk a small fixed fraction of the account on each trade, around one percent, and size the position from the stop distance.", "If the smallest lot the broker allows already risks more than that, the honest size is zero. Every rule I tested hit that wall on a small account."];
    const rule = RULES.map(r => [r, r.k.filter(w => t.includes(w)).length]).filter(x => x[1]).sort((a, b) => b[1] - a[1])[0];
    const con = CONCEPTS.find(c => has(t, c[0]));
    if (rule && (/work|test|good|profit|edge|result|reliable|use|trade|about|did|does/.test(t) || !con)) return [rule[0].say, "Verdict: " + rule[0].r + "."];
    if (con) return rule ? [con[1], rule[0].say] : [con[1]];
    return null; }
  /* Plain answers about the checklist, built from the chart read itself. Works with no AI at all. */
  function status(raw, d) { if (!d || !d.structure) return null; const t = " " + raw.toLowerCase().replace(/[?!.,']/g, " ") + " ";
    const asks = /(trend|bias|4 ?h(r|our)?|four hour|1 ?h(r|our)?|one hour|daily|step|checklist).*(agree|not|why|when|flip|change|turn|need|still|stuck|yet)|(agree|why|when|flip|change|need|still|stuck).*(trend|bias|4 ?h|four hour|1 ?h|one hour|daily|step|checklist)|why (no|not|isn t there a) trade|waiting for|what s missing|what is missing|what do you need|were you watching|was it watching|are you watching|still watching/.test(t);
    if (!asks) return null; return summary(d); }
  function summary(d) { const W = {D1:"daily", H4:"four hour", H1:"one hour"}, f = v => Kairo.fmt(v, d.digits), want = d.side === "buy" ? "bull" : d.side === "sell" ? "bear" : null, out = [];
    if (!want) return ["The daily chart has no clear trend on " + d.name + ", so I have no direction to look for and the checklist cannot start."];
    if (d.counter) { out.push("The daily on " + d.name + " is " + d.structure.D1.bias + "ish, but the four hour and one hour are both " + want + "ish, so I am reading the short-term " + d.side + ", against the daily."); }
    else out.push("The daily on " + d.name + " is " + want + "ish, so I am looking for a " + d.side + ".");
    for (const tf of d.counter ? [] : ["H4", "H1"]) { const s = d.structure[tf], lvl = want === "bull" ? s.flip_up : s.flip_down;
      if (s.bias === want) out.push("The " + W[tf] + " agrees.");
      else out.push("The " + W[tf] + " is still " + (s.bias || "unclear") + (s.bos ? ", after breaking structure at " + f(s.bos.level) : "") + ". " + (lvl != null ? "It turns " + want + "ish when a " + W[tf] + " candle closes " + (want === "bull" ? "above " : "below ") + f(lvl) + "." : "It needs a fresh swing and then a close beyond it before it can turn.")); }
    const nxt = d.steps.find(s => !s.done), n = d.steps.filter(s => s.done).length, off = ["H4", "H1"].some(tf => d.structure[tf].bias !== want);
    if (d.stale) out.push("The setup already completed and ran, so I am not chasing it.");
    else if (nxt) out.push(n + " of " + d.steps.length + " steps are done, so it is no trade yet. The next thing I need is: " + nxt.name.toLowerCase() + "." + (off ? " A trend only turns when price closes beyond a swing point, and that can take many hours or even days." : ""));
    else out.push("All the steps are done.");
    out.push("I checked at " + new Date(d.as_of_utc.replace(" ", "T") + "Z").toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:false}) + " your time" + (d.every ? ", and while watching " + (d.broker ? "I get your broker's chart about every " + (d.every > 200 ? "five minutes" : "minute") : "I check every " + (d.every > 60 ? "two minutes" : "fifteen seconds")) : "") + ". Price is " + f(d.price) + "."); return out; }
  return {answer, status, summary, RULES, CONCEPTS};
})();
