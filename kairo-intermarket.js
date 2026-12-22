/* Kairo intermarket intelligence: strictly causal currency strength, synthetic/direct DXY analysis,
   and rolling pairwise correlation matrix across available broker/feed symbols.
   Pure module: never places trades, never uses lookahead data, and treats every result as
   supporting evidence (never an automatic veto). */
"use strict";
const KIntermarket = (() => {
  const TF_SEC = Object.freeze({M1:60, M5:300, M15:900, M30:1800, H1:3600, H4:14400, D1:86400});
  const PAIRS = Object.freeze(["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDJPY", "USDCHF", "USDCAD", "XAUUSD"]);
  /* ICE DXY basket weights (signed for log-return contribution: EUR/GBP negative, JPY/CAD/CHF positive) */
  const DXY_WEIGHTS = Object.freeze({EURUSD:-0.576, USDJPY:0.136, GBPUSD:-0.119, USDCAD:0.091, USDCHF:0.036});
  const fin = Number.isFinite;
  const r2 = v => Math.round(v * 100) / 100;
  const r3 = v => Math.round(v * 1000) / 1000;
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z].*$/, "");

  /* Strictly causal bar slicer: excludes the last forming bar unless closedOnly === true,
     and filters to bars closed at or before asOfSec when provided. */
  function closedBars(bars, tfSec, opts) {
    if (!Array.isArray(bars) || !bars.length) return [];
    const o = opts || {}, asOf = fin(o.asOfSec) ? o.asOfSec : null;
    const end = o.closedOnly === true ? bars.length : Math.max(0, bars.length - 1);
    if (end <= 0) return [];
    if (asOf == null) return bars.slice(0, end);
    const out = [];
    for (let i = 0; i < end; i++) {
      const b = bars[i];
      if (!b || !fin(b[0])) continue;
      if (b[0] + tfSec <= asOf) out.push(b);
    }
    return out;
  }

  function meanAtr(bars, period) {
    const p = period || 14;
    if (!Array.isArray(bars) || bars.length < 3) return null;
    const start = Math.max(1, bars.length - p);
    let sum = 0, n = 0;
    for (let i = start; i < bars.length; i++) {
      const h = bars[i][2], l = bars[i][3], pc = bars[i - 1][4];
      if (!fin(h) || !fin(l) || !fin(pc)) continue;
      sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      n++;
    }
    return n > 0 ? sum / n : null;
  }

  function atrNormReturn(bars, lookback) {
    if (!Array.isArray(bars) || bars.length < lookback + 2) return null;
    const last = bars[bars.length - 1][4];
    const prev = bars[bars.length - 1 - lookback][4];
    const a = meanAtr(bars, 14);
    if (!fin(last) || !fin(prev) || !fin(a) || a <= 0) return null;
    const raw = (last - prev) / a;
    // Soft-clamp extreme outlier moves so one spike doesn't dominate a whole currency basket
    return Math.max(-6, Math.min(6, raw));
  }

  function pickFrames(symbolFrames, rawSym) {
    if (!symbolFrames || typeof symbolFrames !== "object") return null;
    if (symbolFrames[rawSym]) return symbolFrames[rawSym];
    const target = norm(rawSym);
    for (const k of Object.keys(symbolFrames)) {
      if (norm(k) === target) return symbolFrames[k];
    }
    return null;
  }

  /* Extract base & quote currencies for covered 6-letter pairs (e.g. XAUUSD -> XAU, USD). */
  function legsOf(sym) {
    const s = norm(sym);
    if (!PAIRS.includes(s)) return null;
    return [s.slice(0, 3), s.slice(3, 6)];
  }

  /* USD exposure sign for a trade direction (+1 = long USD, -1 = short USD, 0 = none). */
  function usdExposureOf(sym, dir) {
    const s = norm(sym), d = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    if (!d || s.length < 6) return 0;
    if (s.slice(0, 3) === "USD") return d;
    if (s.slice(3, 6) === "USD") return -d;
    return 0;
  }

  function currencyStrength(symbolFrames, opts) {
    const o = opts || {};
    const buckets = {};
    const add = (cur, key, val) => {
      if (!buckets[cur]) buckets[cur] = {shortSum:0, shortN:0, medSum:0, medN:0, pairs:new Set()};
      if (key === "short") { buckets[cur].shortSum += val; buckets[cur].shortN++; }
      else { buckets[cur].medSum += val; buckets[cur].medN++; }
    };
    const pairsUsed = [];
    for (const pair of PAIRS) {
      const fr = pickFrames(symbolFrames, pair);
      if (!fr) continue;
      const legs = legsOf(pair);
      if (!legs) continue;
      const [base, quote] = legs;
      const sBarsH1 = closedBars(fr.H1, TF_SEC.H1, o);
      const sBarsM15 = closedBars(fr.M15, TF_SEC.M15, o);
      const sRet = sBarsH1.length >= 14 ? atrNormReturn(sBarsH1, 12)
        : sBarsM15.length >= 18 ? atrNormReturn(sBarsM15, 16) : null;

      const mBarsD1 = closedBars(fr.D1, TF_SEC.D1, o);
      const mBarsH4 = closedBars(fr.H4, TF_SEC.H4, o);
      const mRet = mBarsD1.length >= 7 ? atrNormReturn(mBarsD1, 5)
        : mBarsH4.length >= 14 ? atrNormReturn(mBarsH4, 12) : null;

      if (sRet == null && mRet == null) continue;
      pairsUsed.push(pair);
      if (!buckets[base]) buckets[base] = {shortSum:0, shortN:0, medSum:0, medN:0, pairs:new Set()};
      if (!buckets[quote]) buckets[quote] = {shortSum:0, shortN:0, medSum:0, medN:0, pairs:new Set()};
      buckets[base].pairs.add(pair);
      buckets[quote].pairs.add(pair);
      if (sRet != null) { add(base, "short", sRet); add(quote, "short", -sRet); }
      if (mRet != null) { add(base, "med", mRet); add(quote, "med", -mRet); }
    }
    const currencies = {};
    for (const cur of Object.keys(buckets)) {
      const b = buckets[cur];
      const shortVal = b.shortN > 0 ? b.shortSum / b.shortN : null;
      const medVal = b.medN > 0 ? b.medSum / b.medN : null;
      const comp = shortVal != null && medVal != null ? 0.45 * shortVal + 0.55 * medVal
        : shortVal != null ? shortVal : medVal != null ? medVal : 0;
      currencies[cur] = {
        short: shortVal != null ? r3(shortVal) : null,
        medium: medVal != null ? r3(medVal) : null,
        composite: r3(comp),
        pairs: b.pairs.size,
      };
    }
    const ranked = Object.entries(currencies)
      .map(([cur, v]) => ({cur, score:v.composite, short:v.short, medium:v.medium, pairs:v.pairs}))
      .sort((a, b) => b.score - a.score);
    return {
      currencies,
      ranked,
      strongest: ranked.length ? ranked[0].cur : null,
      weakest: ranked.length ? ranked[ranked.length - 1].cur : null,
      pairsUsed,
      asOfSec: fin(o.asOfSec) ? o.asOfSec : null,
    };
  }

  function pairStrengthAlignment(sym, dir, strength) {
    if (!strength || !strength.currencies) return null;
    const legs = legsOf(sym), d = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    if (!legs || !d) return null;
    const [baseCur, quoteCur] = legs;
    const bc = strength.currencies[baseCur], qc = strength.currencies[quoteCur];
    if (!bc || !qc) return null;
    const diff = r3(d * (bc.composite - qc.composite));
    const shortDiff = bc.short != null && qc.short != null ? r3(d * (bc.short - qc.short)) : null;
    const mediumDiff = bc.medium != null && qc.medium != null ? r3(d * (bc.medium - qc.medium)) : null;
    const state = diff >= 0.25 ? "aligned" : diff <= -0.25 ? "opposing" : "neutral";
    const summary = state === "aligned"
      ? `${baseCur}/${quoteCur} relative strength favors ${d > 0 ? "buy" : "sell"} (${diff >= 0 ? "+" : ""}${diff})`
      : state === "opposing"
      ? `${baseCur}/${quoteCur} relative strength opposes ${d > 0 ? "buy" : "sell"} (${diff})`
      : `${baseCur}/${quoteCur} relative strength is neutral (${diff >= 0 ? "+" : ""}${diff})`;
    return {baseCur, quoteCur, differential:diff, shortDiff, mediumDiff, state, summary};
  }

  /* Build timestamp-aligned close maps for a timeframe */
  function closeMap(bars) {
    const m = new Map();
    for (const b of bars) {
      if (b && fin(b[0]) && fin(b[4]) && b[4] > 0) m.set(b[0], b[4]);
    }
    return m;
  }

  /* Build synthetic DXY log-index series across available weighted USD majors */
  function syntheticSeries(symbolFrames, tf, tfSec, opts) {
    const available = [];
    let wSum = 0;
    for (const [pair, w] of Object.entries(DXY_WEIGHTS)) {
      const fr = pickFrames(symbolFrames, pair);
      if (!fr || !Array.isArray(fr[tf])) continue;
      const cb = closedBars(fr[tf], tfSec, opts);
      if (cb.length < 10) continue;
      available.push({pair, w, map:closeMap(cb)});
      wSum += Math.abs(w);
    }
    if (!available.length || wSum <= 0) return {series:[], pairsUsed:[]};
    // Common timestamps sorted chronologically
    const first = available[0].map;
    const ts = [];
    for (const t of first.keys()) {
      if (available.every(a => a.map.has(t))) ts.push(t);
    }
    ts.sort((a, b) => a - b);
    if (ts.length < 8) return {series:[], pairsUsed:available.map(a => a.pair)};
    const scale = 1 / wSum;
    const t0 = ts[0];
    const series = ts.map(t => {
      let logIdx = 0;
      for (const a of available) {
        logIdx += (a.w * scale) * Math.log(a.map.get(t) / a.map.get(t0));
      }
      return [t, 100 * Math.exp(logIdx)];
    });
    return {series, pairsUsed:available.map(a => a.pair)};
  }

  function seriesMetrics(values) {
    if (!Array.isArray(values) || values.length < 8) return null;
    const n = values.length;
    const k = Math.min(20, n - 1);
    const tail = values.slice(n - k - 1);
    const netMove = tail[tail.length - 1] - tail[0];
    let pathLen = 0;
    for (let i = 1; i < tail.length; i++) pathLen += Math.abs(tail[i] - tail[i - 1]);
    const er = pathLen > 0 ? Math.abs(netMove) / pathLen : 0; // Kaufman efficiency ratio
    const retPct = tail[0] > 0 ? (netMove / tail[0]) * 100 : 0;
    const absRets = [];
    for (let i = 1; i < tail.length; i++) absRets.push(tail[i - 1] > 0 ? Math.abs((tail[i] - tail[i - 1]) / tail[i - 1]) * 100 : 0);
    const avgBarPct = absRets.reduce((s, v) => s + v, 0) / (absRets.length || 1);
    const normSlope = avgBarPct > 0 ? retPct / (avgBarPct * Math.sqrt(k)) : 0;
    const trend = normSlope >= 0.45 ? "bull" : normSlope <= -0.45 ? "bear" : "neutral";
    const regime = er >= 0.45 ? "trend" : er <= 0.22 ? "range" : "mixed";
    return {slope:r3(retPct), strength:r3(Math.min(3, Math.abs(normSlope))), er:r3(er), trend, regime};
  }

  function dxyAnalysis(symbolFrames, opts) {
    const o = opts || {};
    const direct = pickFrames(symbolFrames, "DXY");
    if (direct && (Array.isArray(direct.H1) || Array.isArray(direct.D1))) {
      const mBars = closedBars(direct.D1, TF_SEC.D1, o);
      const sBars = closedBars(direct.H1, TF_SEC.H1, o);
      const med = seriesMetrics(mBars.map(b => b[4]));
      const sho = seriesMetrics(sBars.map(b => b[4]));
      const main = med || sho;
      if (main) {
        return {
          synthetic:false,
          pairsUsed:["DXY"],
          trend:main.trend,
          shortTrend:sho ? sho.trend : main.trend,
          slope:main.slope,
          strength:main.strength,
          regime:main.regime,
          summary:`Direct DXY is ${main.trend} (${main.regime}, slope ${main.slope >= 0 ? "+" : ""}${main.slope}%)`,
        };
      }
    }
    const medSyn = syntheticSeries(symbolFrames, "D1", TF_SEC.D1, o);
    const h4Syn = medSyn.series.length < 10 ? syntheticSeries(symbolFrames, "H4", TF_SEC.H4, o) : null;
    const shoSyn = syntheticSeries(symbolFrames, "H1", TF_SEC.H1, o);
    const med = seriesMetrics((h4Syn ? h4Syn.series : medSyn.series).map(x => x[1]));
    const sho = seriesMetrics(shoSyn.series.map(x => x[1]));
    const main = med || sho;
    const used = [...new Set([...(medSyn.pairsUsed || []), ...(h4Syn ? h4Syn.pairsUsed : []), ...(shoSyn.pairsUsed || [])])];
    if (!main) {
      return {synthetic:true, pairsUsed:used, trend:"neutral", shortTrend:"neutral", slope:0, strength:0, regime:"mixed", summary:"Insufficient USD pairs for DXY analysis"};
    }
    return {
      synthetic:true,
      pairsUsed:used,
      trend:main.trend,
      shortTrend:sho ? sho.trend : main.trend,
      slope:main.slope,
      strength:main.strength,
      regime:main.regime,
      summary:`Synthetic DXY (${used.length} pairs) is ${main.trend} (${main.regime}, slope ${main.slope >= 0 ? "+" : ""}${main.slope}%)`,
    };
  }

  function dxyAlignment(sym, dir, dxy) {
    if (!dxy || !dxy.trend) return null;
    const exp = usdExposureOf(sym, dir);
    if (!exp) return {usdExposure:0, state:"neutral", summary:`${norm(sym)} has no direct USD leg`};
    const dxyDir = dxy.trend === "bull" ? 1 : dxy.trend === "bear" ? -1 : 0;
    const prod = exp * dxyDir;
    const state = prod > 0 ? "aligned" : prod < 0 ? "opposing" : "neutral";
    const label = dxy.synthetic ? "synthetic DXY" : "DXY";
    const summary = state === "aligned"
      ? `${label} (${dxy.trend}) aligns with ${exp > 0 ? "long" : "short"} USD exposure`
      : state === "opposing"
      ? `${label} (${dxy.trend}) opposes ${exp > 0 ? "long" : "short"} USD exposure`
      : `${label} is neutral for ${norm(sym)}`;
    return {usdExposure:exp, state, summary};
  }

  function pearson(xs, ys) {
    const n = Math.min(xs.length, ys.length);
    if (n < 8) return null;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
    const mx = sx / n, my = sy / n;
    let num = 0, dx2 = 0, dy2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx, dy = ys[i] - my;
      num += dx * dy; dx2 += dx * dx; dy2 += dy * dy;
    }
    const den = Math.sqrt(dx2 * dy2);
    return den > 0 ? r3(num / den) : null;
  }

  function correlationMatrix(symbolFrames, opts) {
    const o = opts || {};
    const window = Number.isInteger(o.window) && o.window >= 10 ? o.window : 30;
    const tf = o.tf || "H1";
    const tfSec = TF_SEC[tf] || TF_SEC.H1;
    const maps = {};
    const syms = [];
    for (const k of Object.keys(symbolFrames || {})) {
      const s = norm(k);
      if (maps[s]) continue;
      const fr = symbolFrames[k];
      let bars = fr && Array.isArray(fr[tf]) ? closedBars(fr[tf], tfSec, o) : [];
      if (bars.length < 12 && tf === "H1" && fr && Array.isArray(fr.D1)) bars = closedBars(fr.D1, TF_SEC.D1, o);
      if (bars.length < 10) continue;
      maps[s] = closeMap(bars);
      syms.push(s);
    }
    syms.sort();
    const matrix = {};
    for (const a of syms) matrix[a] = {};
    for (let i = 0; i < syms.length; i++) {
      const a = syms[i];
      matrix[a][a] = 1;
      for (let j = i + 1; j < syms.length; j++) {
        const b = syms[j];
        const ts = [];
        for (const t of maps[a].keys()) if (maps[b].has(t)) ts.push(t);
        ts.sort((x, y) => x - y);
        const need = Math.min(ts.length, window + 1);
        const slice = ts.slice(ts.length - need);
        const rx = [], ry = [];
        for (let k = 1; k < slice.length; k++) {
          const p0a = maps[a].get(slice[k - 1]), p1a = maps[a].get(slice[k]);
          const p0b = maps[b].get(slice[k - 1]), p1b = maps[b].get(slice[k]);
          if (p0a > 0 && p0b > 0) {
            rx.push(Math.log(p1a / p0a));
            ry.push(Math.log(p1b / p0b));
          }
        }
        const c = pearson(rx, ry);
        matrix[a][b] = c;
        matrix[b][a] = c;
      }
    }
    return {tf, window, pairs:syms, matrix};
  }

  function pairCorrelation(corr, symA, symB) {
    if (!corr || !corr.matrix) return null;
    const a = norm(symA), b = norm(symB);
    if (a === b) return 1;
    return corr.matrix[a] && fin(corr.matrix[a][b]) ? corr.matrix[a][b] : null;
  }

  function analyze(symbolFrames, opts) {
    const o = opts || {};
    const strength = currencyStrength(symbolFrames, o);
    const dxy = dxyAnalysis(symbolFrames, o);
    const correlations = correlationMatrix(symbolFrames, o);
    return {
      strength,
      dxy,
      correlations,
      pairsUsed: strength.pairsUsed,
      asOfSec: fin(o.asOfSec) ? o.asOfSec : null,
    };
  }

  return {
    PAIRS, DXY_WEIGHTS, closedBars, currencyStrength, pairStrengthAlignment,
    dxyAnalysis, dxyAlignment, correlationMatrix, pairCorrelation, usdExposureOf, analyze, norm,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KIntermarket;
