/* Kairo analysis in the browser. A line-for-line port of Assistant/analysis.py (closed bars only), plus the "desk":
   extra standard readings, each tagged with how the matching rule did in this project's tests. Bars: [t, o, h, l, c]. */
"use strict";
const Kairo = (() => {
  const NAMES = {XAUUSD:"gold", BTCUSD:"bitcoin", EURUSD:"euro dollar", GBPUSD:"pound dollar", USDJPY:"dollar yen", AUDUSD:"aussie dollar", NZDUSD:"kiwi dollar", USDCAD:"dollar cad", USDCHF:"dollar swiss"};
  const TFW = {D1:"daily", H4:"four hour", H1:"one hour", M15:"fifteen minute"}, K = {D1:3, H4:3, H1:3, M15:2}, FRESH = 4;
  const fmt = (x, dg) => Number(x).toLocaleString("en-US", {minimumFractionDigits:dg, maximumFractionDigits:dg, useGrouping:dg <= 2});

  function atr(b, n = 14) { const out = new Array(b.length).fill(NaN); let s = 0; const tr = [];
    for (let i = 0; i < b.length; i++) { tr.push(i ? Math.max(b[i][2] - b[i][3], Math.abs(b[i][2] - b[i-1][4]), Math.abs(b[i][3] - b[i-1][4])) : b[i][2] - b[i][3]); s += tr[i]; if (i >= n) s -= tr[i-n]; if (i >= n - 1) out[i] = s / n; } return out; }
  function pivots(b, k) { const out = [], n = b.length;
    for (let i = k; i < n - k; i++) { let mx = -Infinity, mn = Infinity; for (let j = i - k; j <= i + k; j++) { if (b[j][2] > mx) mx = b[j][2]; if (b[j][3] < mn) mn = b[j][3]; }
      if (b[i][2] === mx) out.push([i, i + k, b[i][2], "H"]); if (b[i][3] === mn) out.push([i, i + k, b[i][3], "L"]); }
    return out.sort((p, q) => p[1] - q[1] || p[0] - q[0]); }
  function structure(b, k = 3) { const a = atr(b), pv = pivots(b, k); let pi = 0, sh = null, sl = null, bias = null, bos = null, zone = null, lastH = null, lastL = null;
    for (let t = 0; t < b.length; t++) { const [, o, h, l, c] = b[t];
      while (pi < pv.length && pv[pi][1] <= t) { const p = pv[pi++]; if (p[3] === "H") sh = lastH = [p[0], p[2]]; else sl = lastL = [p[0], p[2]]; }
      const w = Number.isFinite(a[t]) ? a[t] : h - l;
      if (sh && c > sh[1]) { let j = sh[0]; for (let i = sh[0]; i <= t; i++) if (b[i][3] < b[j][3]) j = i; const x = b[j];
        bias = "bull"; bos = {i:t, level:sh[1]}; zone = {lo:x[3], hi:Math.min(Math.max(Math.max(x[1], x[4]), x[3] + .3 * w), x[3] + 1.5 * w), i:j, kind:"demand"}; sh = null; }
      else if (sl && c < sl[1]) { let j = sl[0]; for (let i = sl[0]; i <= t; i++) if (b[i][2] > b[j][2]) j = i; const x = b[j];
        bias = "bear"; bos = {i:t, level:sl[1]}; zone = {lo:Math.max(Math.min(Math.min(x[1], x[4]), x[2] - .3 * w), x[2] - 1.5 * w), hi:x[2], i:j, kind:"supply"}; sl = null; }
      if (zone && ((zone.kind === "demand" && c < zone.lo) || (zone.kind === "supply" && c > zone.hi))) zone = {...zone, broken:true}; }
    return {bias, bos, zone, swing_high:lastH, swing_low:lastL, flip_up:sh ? sh[1] : null, flip_down:sl ? sl[1] : null}; }
  function ema(v, span) { const al = 2 / (span + 1), out = [v[0]]; for (let i = 1; i < v.length; i++) out.push(al * v[i] + (1 - al) * out[i-1]); return out; }
  function m15Context(b) { const c = b.map(x => x[4]), e9 = ema(c, 9), e21 = ema(c, 21), d = c.map((_, i) => e9[i] - e21[i]), n = d.length; let since = 0;
    for (let i = n - 1; i > 0; i--) { if ((d[i] > 0) !== (d[n-1] > 0)) break; since++; }
    const last = b.slice(-32), hi = Math.max(...last.map(x => x[2])), lo = Math.min(...last.map(x => x[3])); let rej = null;
    for (const x of b.slice(-3)) { const body = Math.abs(x[4] - x[1]), rng = x[2] - x[3]; if (rng <= 0) continue; const up = x[2] - Math.max(x[1], x[4]), dn = Math.min(x[1], x[4]) - x[3];
      if (up >= 2 * body && up >= .6 * rng && x[2] >= hi - .15 * (hi - lo)) rej = "top"; if (dn >= 2 * body && dn >= .6 * rng && x[3] <= lo + .15 * (hi - lo)) rej = "bottom"; }
    return {range_hi:hi, range_lo:lo, cross:d[n-1] > 0 ? "bullish" : "bearish", cross_bars:since, rejection:rej}; }
  function checklist(side, st, m15, h1Time) { const want = side === "buy" ? "bull" : "bear", z = st.H1.zone, s = side === "buy" ? 1 : -1;
    const steps = ["D1", "H4", "H1"].map(tf => ({name:TFW[tf] + " trend agrees", done:st[tf].bias === want})), marks = {}; let tap = null, push = null, hl = null, conf = null;
    if (z && !z.broken && st.H1.bias === want) { const aAll = atr(m15), i0 = m15.findIndex(x => x[0] > h1Time), m = i0 < 0 ? [] : m15.slice(i0), a = i0 < 0 ? [] : aAll.slice(i0), edge = side === "buy" ? z.hi : z.lo;
      for (let i = 0; i < m.length; i++) if (side === "buy" ? m[i][3] <= edge : m[i][2] >= edge) tap = i;
      if (tap !== null) for (let i = tap; i < m.length; i++) if (a[i] > 0 && s * (m[i][4] - m[i][1]) >= a[i]) { push = i; break; }
      if (push !== null) { let base = side === "buy" ? Infinity : -Infinity; for (let i = Math.max(tap - 5, 0); i <= push; i++) base = side === "buy" ? Math.min(base, m[i][3]) : Math.max(base, m[i][2]);
        for (const p of pivots(m.slice(push), K.M15)) if (p[3] === (side === "buy" ? "L" : "H") && s * (p[2] - base) > 0 && p[0] > 0) { hl = push + p[1]; break; } }
      if (hl !== null) { const lvl = side === "buy" ? m[push][2] : m[push][3]; for (let i = hl; i < m.length; i++) if (s * (m[i][4] - lvl) > 0) { conf = i; break; } }
      for (const [k, v] of [["tap", tap], ["push", push], ["higher_low", hl], ["confirm", conf]]) if (v !== null) marks[k] = {time:m[v][0], price:m[v][4], age_bars:m.length - 1 - v}; }
    steps.push({name:`price returns to the one hour ${side === "buy" ? "demand" : "supply"} zone`, done:tap !== null}, {name:`strong fifteen minute push ${side === "buy" ? "up" : "down"} from the zone`, done:push !== null},
      {name:`fifteen minute ${side === "buy" ? "higher low" : "lower high"}`, done:hl !== null}, {name:"fifteen minute close beyond that push", done:conf !== null});
    return [steps, marks]; }

  /* ---- the desk: other standard readings, with their tested record ---- */
  function rsi(c, n = 14) { let g = 0, l = 0; for (let i = 1; i <= n; i++) { const d = c[i] - c[i-1]; d > 0 ? g += d : l -= d; } g /= n; l /= n;
    for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i-1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; } return l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l); }
  function adx(b, n = 14) { let trS = 0, pS = 0, mS = 0, adxV = NaN, dxSum = 0, cnt = 0;
    for (let i = 1; i < b.length; i++) { const up = b[i][2] - b[i-1][2], dn = b[i-1][3] - b[i][3], tr = Math.max(b[i][2] - b[i][3], Math.abs(b[i][2] - b[i-1][4]), Math.abs(b[i][3] - b[i-1][4])), p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
      if (i <= n) { trS += tr; pS += p; mS += m; if (i < n) continue; } else { trS = trS - trS / n + tr; pS = pS - pS / n + p; mS = mS - mS / n + m; }
      const pd = 100 * pS / trS, md = 100 * mS / trS, dx = pd + md ? 100 * Math.abs(pd - md) / (pd + md) : 0; cnt++;
      if (cnt <= n) { dxSum += dx; if (cnt === n) adxV = dxSum / n; } else adxV = (adxV * (n - 1) + dx) / n; } return adxV; }
  function desk(cl, px, dg) { const out = [], f = v => fmt(v, dg), d = cl.D1, h1 = cl.H1, c1 = h1.map(x => x[4]);
    const n = Math.min(200, d.length), sma = d.slice(-n).reduce((s, x) => s + x[4], 0) / n, ax = adx(cl.H4);
    out.push({k:"Trend", v:(px > sma ? "Above" : "Below") + ` the ${n}-day average`, say:`price is ${px > sma ? "above" : "below"} its ${n} day average`, tone:px > sma ? "up" : "dn", ev:"Trend-following rules: rejected in every test."});
    if (Number.isFinite(ax)) out.push({k:"Trend strength", v:`ADX ${ax.toFixed(0)} · ${ax >= 25 ? "trending" : ax >= 18 ? "weak trend" : "ranging"}`, say:`the four hour trend strength is ${ax >= 25 ? "strong" : ax >= 18 ? "weak" : "flat"}`, ev:"ADX as a regime filter: did not improve any rule."});
    if (c1.length > 20) { const r = rsi(c1); out.push({k:"Momentum", v:`RSI ${r.toFixed(0)} · ${r >= 70 ? "overbought" : r <= 30 ? "oversold" : "neutral"}`, say:`one hour momentum is ${r >= 70 ? "overbought" : r <= 30 ? "oversold" : "neutral"}`, tone:r >= 70 ? "dn" : r <= 30 ? "up" : "", ev:"RSI reversion: rejected on gold, EURUSD and GBPUSD."});
      const w = c1.slice(-20), mid = w.reduce((s, v) => s + v, 0) / 20, sd = Math.sqrt(w.reduce((s, v) => s + (v - mid) ** 2, 0) / 19), zb = sd ? (px - mid) / sd : 0;
      out.push({k:"Stretch", v:`${zb >= 0 ? "+" : ""}${zb.toFixed(1)} bands from the 20-hour mean`, say:Math.abs(zb) >= 2 ? `price is stretched ${zb > 0 ? "above" : "below"} its bands` : "price is inside its bands", ev:"Bollinger reversion: rejected."}); }
    const a = atr(h1).filter(Number.isFinite); if (a.length > 50) { const cur = a[a.length - 1], w = a.slice(-500), pct = Math.round(100 * w.filter(v => v <= cur).length / w.length);
      out.push({k:"Volatility", v:`Higher than ${pct}% of recent hours`, say:`volatility is ${pct >= 75 ? "high" : pct <= 25 ? "low" : "normal"}`, ev:"A context reading, not a signal."}); }
    const y = d[d.length - 1]; if (y) out.push({k:"Yesterday", v:`${f(y[3])} – ${f(y[2])}`, say:`yesterday's range was ${f(y[3])} to ${f(y[2])}`, ev:"Fading sweeps of prior-day levels: rejected, no better than a placebo."});
    const hr = new Date().getUTCHours(), ses = hr < 7 ? "Asia" : hr < 12 ? "London" : hr < 16 ? "London / New York overlap" : hr < 21 ? "New York" : "Late New York (thin)";
    out.push({k:"Session", v:ses, say:`we are in the ${ses.toLowerCase().replace(" (thin)", "")} session`, ev:"Session and time-of-day rules: rejected."});
    return out; }

  const LOT = {XAUUSD:1, BTCUSD:.01, EURUSD:1000, GBPUSD:1000, AUDUSD:1000, NZDUSD:1000};   // dollars per 1.0 of price move at 0.01 lot (contract sizes read from the broker)
  const usdPer = (sym, px) => LOT[sym] || (/^USD/.test(sym) && px ? 1000 / px : null);      // USDJPY, USDCAD, USDCHF pay in the other currency, converted at the current price
  const money = v => (v < 0 ? "minus " : "plus ") + Math.abs(v).toFixed(2) + " dollars";
  function analyse(sym, frames, dg, bid) { const closed = {}; for (const tf in frames) closed[tf] = frames[tf].slice(0, -1);
    const st = {}; for (const tf of ["D1", "H4", "H1"]) st[tf] = structure(closed[tf], K[tf]);
    const ctx = m15Context(closed.M15), m = frames.M15, px = bid || m[m.length - 1][4], f = v => fmt(v, dg), name = NAMES[sym] || sym, say = [], ann = {};
    for (const tf in frames) ann[tf] = {zones:[], lines:[], notes:[]};
    for (const tf of ["D1", "H4", "H1"]) { const s = st[tf], b = closed[tf]; if (s.bos) ann[tf].lines.push({price:s.bos.level, label:"break of structure", time:b[s.bos.i][0]});
      if (s.zone && !s.zone.broken) ann[tf].zones.push({lo:s.zone.lo, hi:s.zone.hi, kind:s.zone.kind, time:b[s.zone.i][0], label:`${TFW[tf]} ${s.zone.kind}`});
      ann[tf].notes.push(`${TFW[tf]} bias: ${s.bias || "unclear"}`); }
    const d = st.D1;
    if (d.bias) { say.push(`On the daily, ${name} is ${d.bias}ish after breaking structure at ${f(d.bos.level)}.`); if (d.zone && !d.zone.broken) say.push(`The daily ${d.zone.kind} zone sits at ${f(d.zone.lo)} to ${f(d.zone.hi)}.`); }
    else say.push(`On the daily, ${name} has no clear structure yet.`);
    const b4 = st.H4.bias, b1 = st.H1.bias;
    say.push(b4 && b4 === b1 ? `The four hour and one hour are both ${b4}ish.` : `The four hour is ${b4 ? b4 + "ish" : "unclear"} and the one hour is ${b1 ? b1 + "ish" : "unclear"}.`);
    const counter = !!(b4 && b4 === b1 && d.bias && b4 !== d.bias), side = {bull:"buy", bear:"sell"}[counter ? b4 : d.bias] || null, z1 = st.H1.zone, live = z1 && !z1.broken;
    if (counter) say.push(`So the short-term trend is against the daily. I will read the short-term ${side}, and say clearly that it goes against the daily, which is the riskier side.`);
    if (live) say.push(`The working area is the one hour ${z1.kind} zone from ${f(z1.lo)} to ${f(z1.hi)}, and price is ${z1.lo <= px && px <= z1.hi ? "inside it" : px > z1.hi ? "above it" : "below it"} at ${f(px)}.`);
    else say.push(`There is no fresh one hour zone to work from. Price is at ${f(px)}.`);
    say.push(`On the fifteen minute, ${name} is between ${f(ctx.range_lo)} and ${f(ctx.range_hi)} with a ${ctx.cross} moving average cross` + (ctx.rejection ? ` and a rejection candle at the ${ctx.rejection}.` : "."));
    ann.M15.lines.push({price:ctx.range_hi, label:"range high"}, {price:ctx.range_lo, label:"range low"});
    if (live) ann.M15.zones.push({lo:z1.lo, hi:z1.hi, kind:z1.kind, time:null, label:"what I wait for"});
    const out = {symbol:sym, name, price:px, digits:dg, side, counter, structure:st, m15:ctx, verdict:"NO TRADE", setup:null, untested:true, desk:desk(closed, px, dg)}; let steps = [], marks = {};
    if (!side) say.push("With no daily direction there is nothing to check. No trade.");
    else { const h1c = closed.H1, h1Time = st.H1.bos ? h1c[st.H1.bos.i][0] : h1c[h1c.length - 1][0]; [steps, marks] = checklist(side, st, closed.M15, h1Time); if (counter) steps[0] = {name:"Short-term trend is clear (against the daily)", done:true};
      const want = side === "buy" ? "bull" : "bear", planLine = () => { if (!live || st.H1.bias !== want) return "The timeframes do not line up yet, so there is no area to plan around.";
        const aa = atr(h1c), stop = side === "buy" ? z1.lo - .1 * aa[aa.length - 1] : z1.hi + .1 * aa[aa.length - 1]; out.plan = {side, lo:z1.lo, hi:z1.hi, stop};
        const sw0 = side === "buy" ? st.H1.swing_high : st.H1.swing_low, far = sw0 && (side === "buy" ? sw0[1] > z1.hi : sw0[1] < z1.lo) ? sw0[1] : null; out.plan.long_target = far;
        return `My plan: if price ${px > z1.hi || px < z1.lo ? "comes back to" : "holds in"} ${f(z1.lo)} to ${f(z1.hi)} and turns ${side === "buy" ? "up" : "down"} from there, that is where a ${side} would set up, with the stop just ${side === "buy" ? "below" : "above"} ${f(stop)}. The short target would be the same distance as the stop` + (far != null ? `, and the long target the one hour swing ${side === "buy" ? "high" : "low"} near ${f(far)}.` : ", and the long target twice that."); };
      const done = steps.filter(s => s.done).length, nxt = steps.find(s => !s.done), stale = done === steps.length && (marks.confirm?.age_bars || 0) > FRESH;
      if (stale) { out.stale = true; const cd = new Date(marks.confirm.time * 1000), t = typeof window !== "undefined" ? cd.toTimeString().slice(0, 5) + " your time" : cd.toISOString().slice(11, 16) + " UTC";
        // what that setup did since: entry at the confirmation price, stop beyond the 1-hour zone as it stands now, stop counted first if one candle touches both
        const a1 = atr(h1c), atr1 = a1[a1.length - 1], s = side === "buy" ? 1 : -1, e = marks.confirm.price, stop = side === "buy" ? z1.lo - .1 * atr1 : z1.hi + .1 * atr1, risk = (e - stop) * s, k = usdPer(sym, px);
        if (Number.isFinite(e) && risk > 0) { const t1 = e + s * risk, t2 = e + s * 2 * risk; let r1 = null, r2 = null;
          for (const b of m) { if (b[0] <= marks.confirm.time) continue; const hitS = s > 0 ? b[3] <= stop : b[2] >= stop, hit1 = s > 0 ? b[2] >= t1 : b[3] <= t1, hit2 = s > 0 ? b[2] >= t2 : b[3] <= t2;
            if (hitS) { if (r1 == null) r1 = -1; if (r2 == null) r2 = -1; break; } if (hit1 && r1 == null) r1 = 1; if (hit2 && r2 == null) { r2 = 2; break; } }
          const live = (px - e) * s / risk, R = v => Math.round(v * 100) / 100, usd = v => k ? R(v * risk * k) : null;
          out.ran = {side, entry:e, stop, t1, target:t2, short:{open:r1 == null, r:R(r1 == null ? live : r1), usd:usd(r1 == null ? live : r1)}, long:{open:r2 == null, r:R(r2 == null ? live : r2), usd:usd(r2 == null ? live : r2)}};
          const w = (o, nm, lvl) => o.open ? `The ${nm} target ${f(lvl)} has not been reached; that trade would still be open at ${o.usd != null ? money(o.usd) : o.r + " R"}.` : o.r > 0 ? `The ${nm} target ${f(lvl)} was hit${o.usd != null ? ": " + money(o.usd) : ""}.` : `It hit the stop ${f(stop)} before the ${nm} target${o.usd != null ? ": " + money(o.usd) : ""}.`;
          say.push(`All seven steps completed at ${t}, ${marks.confirm.age_bars} bars ago, a ${side} from ${f(e)}. Here is what it did at 0.01 lot.`, ...(out.ran.short.r === -1 && out.ran.long.r === -1 ? [`It hit the stop ${f(stop)} first${out.ran.long.usd != null ? ": " + money(out.ran.long.usd) : ""}.`] : [w(out.ran.short, "short", t1), w(out.ran.long, "long", t2)]), "That is a paper result. I do not chase a move that already ran.", planLine()); }
        else say.push(`All seven steps completed at ${t}, ${marks.confirm.age_bars} bars ago, and price has already moved, so I do not chase it.`, planLine()); }
      else if (done === steps.length) { const a1 = atr(h1c), atr1 = a1[a1.length - 1], s = side === "buy" ? 1 : -1, stop = side === "buy" ? z1.lo - .1 * atr1 : z1.hi + .1 * atr1, sw = side === "buy" ? st.H1.swing_high : st.H1.swing_low;
        const e = marks.confirm && Number.isFinite(marks.confirm.price) && (stop - marks.confirm.price) * s < 0 ? marks.confirm.price : px, risk = Math.abs(e - stop);   // levels are fixed at the confirmation candle, so they do not drift while the setup is live
        const tgt = sw && Math.abs(sw[1] - e) >= 1.5 * risk && (sw[1] - e) * s > 0 ? sw[1] : e + s * 2 * risk;
        const t1 = e + s * risk, usd = usdPer(sym, px) ? Math.round(risk * usdPer(sym, px) * 100) / 100 : null, ran = risk ? (px - e) * s / risk : 0;
        out.setup = {side, entry:e, stop, t1, target:tgt, rr:risk ? Math.round(Math.abs(tgt - e) / risk * 100) / 100 : null, risk_usd:usd, ran:Math.round(ran * 100) / 100}; out.verdict = side.toUpperCase() + (counter ? " SETUP against the daily (untested)" : " SETUP (untested checklist)");
        const where = ran >= 1 ? `Price is at ${f(px)} and has already reached the short target, so the short trade is gone.` : ran >= .4 ? `Price is at ${f(px)}, already ${Math.round(ran * 100)} percent of the way to the short target, so entering now is a worse deal than the entry level.` : ran <= -.4 ? `Price is at ${f(px)}, back toward the stop, which is a better entry than the level but closer to being wrong.` : `Price is at ${f(px)}, still close to the entry.`;
        say.push(`All seven steps are done. That is a ${side} setup: entry ${f(e)}, stop loss ${f(stop)}.`, where, `Short target ${f(t1)}, the same distance as the stop. Long target ${f(tgt)}, about ${out.setup.rr} times the risk.`, ...(usd != null ? [`At the smallest lot, 0.01, that stop is about ${usd.toFixed(2)} dollars.`] : []), (counter ? "It goes against the daily trend, and trading the short-term direction without the daily did not make money when I tested it on past years. Paper trade only." : "This call is live and has not played out yet. The rule behind it did not make money when I tested it on past years, so take it as a paper trade and let the scorecard show how the live ones go.")); }
      else say.push(`${done} of ${steps.length} steps are done. Next I need: ${nxt.name}.`, planLine()); }
    return Object.assign(out, {steps, marks, speech:say, annotations:ann}); }
  return {analyse, structure, checklist, atr, desk, fmt, NAMES, ema, rsi, adx};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Kairo;
