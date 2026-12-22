/* Kairo multi-timeframe engine (mtf). Pure functions of price bars: no DOM, no network, no clock unless `now` is omitted.
   Runs unchanged in the page, in the Telegram job and in the backtest replay, so what is tested is what is shown.

   Bars: [t, o, h, l, c] with t = bar open in UTC seconds, oldest first; the LAST bar of every frame is the bar in progress
   and is never used for structure. Everything on a timeframe is computed from that timeframe's own closed bars.

   Four horizons, each with its own context / setup / trigger timeframe (definitions: Research_Reports/KAIRO_MTF_SPEC.md):
     scalp     context M15, setup M5,  trigger M1
     intraday  context H1,  setup M15, trigger M5
     swing     context D1,  setup H4,  trigger H1
     position  context D1,  setup D1,  trigger H4
   A setup's entry, stop, targets and invalidation come only from its own three timeframes, fixed at the trigger bar.
   Nothing here places or sizes a trade; KRisk decides whether a setup may be taken at all. */
"use strict";
const KEngine = (() => {
  const VERSION = "mtf-1.0.0";
  const TF_SEC = {M1:60, M5:300, M15:900, M30:1800, H1:3600, H4:14400, D1:86400};
  const TF_SAY = {D1:"daily", H4:"four hour", H1:"one hour", M30:"thirty minute", M15:"fifteen minute", M5:"five minute", M1:"one minute"};
  const TF_TAG = {D1:"D1", H4:"4H", H1:"1H", M30:"30m", M15:"15m", M5:"5m", M1:"1m"};
  const TFS = ["D1", "H4", "H1", "M30", "M15", "M5", "M1"];
  const STATUS = {SCAN:"SCANNING MARKET", SETUP:"WAITING FOR SETUP", CONFIRM:"WAITING FOR CONFIRMATION", ENTRY:"ENTRY CONFIRMED", MISSED:"ENTRY MISSED",
    INVALID:"SETUP INVALIDATED", MANAGE:"MANAGE POSITION", EXIT:"EXIT CONDITION MET", NONE:"NO TRADE"};
  const EXEC_STATUS = Object.freeze({
    POTENTIAL:"POTENTIAL SETUP",
    AWAITING_CONFIRM:"AWAITING CONFIRMATION",
    CONFIRMED_WAIT:"CONFIRMED — AWAITING ENTRY",
    READY:"READY TO EXECUTE",
    WEAKENED:"CONFIRMATION WEAKENED",
    REVALIDATE:"REVALIDATION REQUIRED",
    MISSED:"ENTRY MISSED",
    EXPIRED:"SETUP EXPIRED",
    INVALID:"SETUP INVALIDATED",
    RISK_BLOCKED:"RISK BLOCKED",
    NO_TRADE:"NO TRADE",
  });
  const ENTRY_CLASS = Object.freeze({
    ORIGINAL_VALID:"ORIGINAL ENTRY VALID",
    BETTER_DEVELOPING:"BETTER ENTRY DEVELOPING",
    BREAKOUT_RETEST:"BREAKOUT AND RETEST",
    NORMAL_PULLBACK:"NORMAL PULLBACK",
    SWEEP_RECOVERY:"LIQUIDITY SWEEP AND RECOVERY",
    FAILED_BREAKOUT:"FAILED BREAKOUT",
    ENTRY_MISSED:"ENTRY MISSED",
    PRICE_CHASING:"PRICE CHASING",
    AWAITING_RECONFIRM:"AWAITING RECONFIRMATION",
    SETUP_INVALIDATED:"SETUP INVALIDATED",
  });
  /* The champion configuration. Every number was fixed before any backtest of this engine was run (pre-registration). */
  const CFG = Object.freeze({
    id:"champion-1",
    k:{D1:3, H4:3, H1:3, M30:2, M15:2, M5:2, M1:2},              // swing pivot: highest/lowest of k bars either side, usable k bars later
    win:{D1:285, H4:300, H1:300, M30:300, M15:300, M5:300, M1:300}, // closed bars read per timeframe
    minBars:60, atrN:14,
    disp:1.0,                                                    // displacement candle: body of at least 1 ATR
    zoneMin:0.3, zoneMax:1.5, zoneAge:60, zoneVisits:2,          // supply/demand zone thickness (ATR), life (setup bars), usable visits
    reclaim:5, sweepWait:10,                                     // sweep: back through the level within 5 trigger bars, trigger within 10 more
    rangeN:20, rangeER:0.25, rangeW:4.0, rangeMaxAge:120, rangeVisits:3, rangeEdge:0.2,
    breakBuf:0.1, breakLook:12, retestTol:0.15, failTol:0.5,     // breakout close beyond the box by 0.1 ATR; retest within 15% of box height; back to mid-box = failed
    momLook:10, momWait:16,                                      // momentum continuation: displacement BOS within 10 setup bars, continuation trigger within 16 trigger bars
    stopBuf:0.1, minStopATR:0.25,                                // stop sits at least 0.1 ATR beyond structure and at least 0.25 ATR from entry
    fresh:3, chase:0.35, linger:10,                              // enterable for 3 trigger bars and while price ran under 0.35 R
    minRR:1.0, fallbackRR:2.0, minStopSpread:3.0, targetMode:"nearest",                      // nearest: the first obstacle must leave 1 R of room or the setup is blocked; beyond: aim at the first obstacle that does
    levelTol:0.3, erTrend:0.35, erRange:0.20,
    horizons:{
      scalp:   {ctx:"M15", set:"M5",  trg:"M1", timeStop:45,  hold:[5, 30],       staleSec:150,   maxStopATR:2.0, maxSpreadTrgATR:0.50, say:"scalp"},
      intraday:{ctx:"H1",  set:"M15", trg:"M5", timeStop:60,  hold:[30, 300],     staleSec:480,   maxStopATR:2.5, maxSpreadTrgATR:0.45, say:"intraday"},
      swing:   {ctx:"D1",  set:"H4",  trg:"H1", timeStop:120, hold:[360, 7200],   staleSec:2700,  maxStopATR:3.0, maxSpreadTrgATR:0.35, say:"swing"},
      position:{ctx:"D1",  set:"D1",  trg:"H4", timeStop:48,  hold:[2880, 20160], staleSec:21600, maxStopATR:3.5, maxSpreadTrgATR:0.30, say:"position"},
    },
  });
  const fmt = (x, dg) => Number(x).toLocaleString("en-US", {minimumFractionDigits:dg, maximumFractionDigits:dg, useGrouping:dg <= 2});
  const r2 = v => Math.round(v * 100) / 100;

  function atr(b, n) { const out = new Array(b.length).fill(NaN), tr = new Array(b.length); let s = 0;
    for (let i = 0; i < b.length; i++) { tr[i] = i ? Math.max(b[i][2] - b[i][3], Math.abs(b[i][2] - b[i-1][4]), Math.abs(b[i][3] - b[i-1][4])) : b[i][2] - b[i][3];
      s += tr[i]; if (i >= n) s -= tr[i-n]; if (i >= n - 1) out[i] = s / n; }
    return out; }
  /* swing pivots, ordered by the bar on which they become known (i + k) */
  function pivots(b, k) { const out = [], n = b.length;
    for (let i = k; i < n - k; i++) { let mx = -Infinity, mn = Infinity; for (let j = i - k; j <= i + k; j++) { if (b[j][2] > mx) mx = b[j][2]; if (b[j][3] < mn) mn = b[j][3]; }
      if (b[i][2] === mx) out.push({i, c:i + k, p:b[i][2], kind:"H", t:b[i][0]}); if (b[i][3] === mn) out.push({i, c:i + k, p:b[i][3], kind:"L", t:b[i][0]}); }
    return out.sort((p, q) => p.c - q.c || p.i - q.i); }
  const firstAtOrAfter = (bars, t) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m][0] < t) lo = m + 1; else hi = m; } return lo; };

  /* ---- one timeframe: a single causal pass over its closed bars ----
     At bar t only bars 0..t are used and a pivot is used only from the bar that confirms it, so nothing here repaints. */
  function scan(b, tf, cfg) { cfg = cfg || CFG;
    const n = b.length, k = cfg.k[tf] || 2, a = atr(b, cfg.atrN), pv = pivots(b, k);
    const swings = [], breaks = [], breakAt = {}, sweeps = [], zones = [], fvgs = [], boxes = [], liqH = [], liqL = [];
    let pi = 0, sh = null, sl = null, bias = null, lastH = null, lastL = null, box = null;
    for (let t = 0; t < n; t++) { const [, o, h, l, c] = b[t], w = Number.isFinite(a[t]) ? a[t] : h - l;
      while (pi < pv.length && pv[pi].c <= t) { const p = pv[pi++];
        if (p.kind === "H") { p.label = lastH ? (p.p > lastH.p ? "HH" : p.p < lastH.p ? "LH" : "EH") : "H"; sh = lastH = p; liqH.push(p); if (liqH.length > 8) liqH.shift(); }
        else { p.label = lastL ? (p.p > lastL.p ? "HL" : p.p < lastL.p ? "LL" : "EL") : "L"; sl = lastL = p; liqL.push(p); if (liqL.length > 8) liqL.shift(); }
        p.takenI = null; swings.push(p); }
      /* resting liquidity: the first bar to trade through an untaken swing either sweeps it (closes back inside) or breaks it */
      for (let j = liqH.length - 1; j >= 0; j--) if (h > liqH[j].p) { const L = liqH[j]; liqH.splice(j, 1); L.takenI = t; if (c < L.p) sweeps.push({i:t, t:b[t][0], side:"high", level:L.p, extreme:h, pivotI:L.i, pivotT:L.t}); }
      for (let j = liqL.length - 1; j >= 0; j--) if (l < liqL[j].p) { const L = liqL[j]; liqL.splice(j, 1); L.takenI = t; if (c > L.p) sweeps.push({i:t, t:b[t][0], side:"low", level:L.p, extreme:l, pivotI:L.i, pivotT:L.t}); }
      /* zones: a later close through the far edge breaks a zone; count separate visits */
      for (const z of zones) { if (z.broken || t <= z.breakI) continue;
        if (z.kind === "demand") { if (c < z.lo) { z.broken = true; z.brokenI = t; } else if (l <= z.hi) { if (!z.inside) { z.taps++; z.inside = true; if (z.firstTapI == null) z.firstTapI = t; } } else z.inside = false; }
        else { if (c > z.hi) { z.broken = true; z.brokenI = t; } else if (h >= z.lo) { if (!z.inside) { z.taps++; z.inside = true; if (z.firstTapI == null) z.firstTapI = t; } } else z.inside = false; } }
      /* break of structure (with the trend) or change of character (against it): a close beyond the last confirmed swing */
      if (sh && c > sh.p) { let j = sh.i; for (let i = sh.i; i <= t; i++) if (b[i][3] < b[j][3]) j = i; const x = b[j];
        const br = {i:t, t:b[t][0], dir:"up", kind:bias === "bear" ? "CHoCH" : "BOS", level:sh.p, swingI:sh.i, swingT:sh.t, disp:c - o >= cfg.disp * w};
        breaks.push(br); breakAt[t] = br; bias = "bull";
        zones.push({kind:"demand", lo:x[3], hi:Math.min(Math.max(Math.max(x[1], x[4]), x[3] + cfg.zoneMin * w), x[3] + cfg.zoneMax * w), i:j, t:x[0], breakI:t, breakT:b[t][0], breakKind:br.kind, broken:false, brokenI:null, taps:0, inside:false, firstTapI:null}); sh = null; }
      else if (sl && c < sl.p) { let j = sl.i; for (let i = sl.i; i <= t; i++) if (b[i][2] > b[j][2]) j = i; const x = b[j];
        const br = {i:t, t:b[t][0], dir:"down", kind:bias === "bull" ? "CHoCH" : "BOS", level:sl.p, swingI:sl.i, swingT:sl.t, disp:o - c >= cfg.disp * w};
        breaks.push(br); breakAt[t] = br; bias = "bear";
        zones.push({kind:"supply", lo:Math.max(Math.min(Math.min(x[1], x[4]), x[2] - cfg.zoneMin * w), x[2] - cfg.zoneMax * w), hi:x[2], i:j, t:x[0], breakI:t, breakT:b[t][0], breakKind:br.kind, broken:false, brokenI:null, taps:0, inside:false, firstTapI:null}); sl = null; }
      /* imbalance (fair value gap): a displacement candle that leaves a gap between its neighbours */
      if (t >= 2 && Number.isFinite(a[t-1])) { const m = b[t-1];
        if (l > b[t-2][2] && m[4] - m[1] >= cfg.disp * a[t-1]) fvgs.push({i:t, t:b[t][0], dir:"up", lo:b[t-2][2], hi:l, filledI:null});
        if (h < b[t-2][3] && m[1] - m[4] >= cfg.disp * a[t-1]) fvgs.push({i:t, t:b[t][0], dir:"down", lo:h, hi:b[t-2][3], filledI:null}); }
      for (const f of fvgs) if (f.filledI == null && t > f.i && (f.dir === "up" ? l <= f.lo : h >= f.hi)) f.filledI = t;
      /* consolidation box: 20 bars that went nowhere (low efficiency) inside a tight band; it ends on a close outside */
      if (box && box.endI == null) {
        if (c > box.hi + cfg.breakBuf * w) { box.endI = t; box.out = "up"; box.disp = c - o >= cfg.disp * w; }
        else if (c < box.lo - cfg.breakBuf * w) { box.endI = t; box.out = "down"; box.disp = o - c >= cfg.disp * w; }
        else if (t - box.knownI > cfg.rangeMaxAge) { box.endI = t; box.out = "expired"; } }
      if ((!box || box.endI != null) && t >= cfg.rangeN - 1 && Number.isFinite(a[t]) && !(box && box.endI === t && box.out !== "expired")) { let hi = -Infinity, lo = Infinity, path = 0; const s = t - cfg.rangeN + 1;
        for (let i = s; i <= t; i++) { if (b[i][2] > hi) hi = b[i][2]; if (b[i][3] < lo) lo = b[i][3]; if (i > s) path += Math.abs(b[i][4] - b[i-1][4]); }
        if (path > 0 && Math.abs(c - b[s][4]) / path < cfg.rangeER && hi - lo <= cfg.rangeW * a[t]) { box = {startI:s, startT:b[s][0], knownI:t, knownT:b[t][0], hi, lo, endI:null, out:null, disp:false}; boxes.push(box); } } }
    const last = n - 1, wLast = n && Number.isFinite(a[last]) ? a[last] : NaN, levels = [];
    for (const s of swings.slice(-30)) { const hit = levels.find(x => Math.abs(x.p - s.p) <= cfg.levelTol * wLast); if (hit) { hit.p = (hit.p * hit.n + s.p) / (hit.n + 1); hit.n++; hit.lastT = s.t; } else levels.push({p:s.p, n:1, lastT:s.t}); }
    let er = NaN; if (n > cfg.rangeN) { let path = 0; for (let i = n - cfg.rangeN + 1; i < n; i++) path += Math.abs(b[i][4] - b[i-1][4]); er = path > 0 ? Math.abs(b[last][4] - b[n - cfg.rangeN][4]) / path : 0; }
    const av = a.filter(Number.isFinite), atrPct = av.length > 50 ? Math.round(100 * av.filter(v => v <= wLast).length / av.length) : null;
    const volume = barVolumeDiag(b, last);
    const indicators = calcIndicators(b, wLast);
    return {tf, n, bars:b, atr:a, atrLast:wLast, lastT:n ? b[last][0] : null, trend:bias, swings, breaks, breakAt, sweeps, zones, fvgs, boxes, box:boxes.length ? boxes[boxes.length - 1] : null,
      levels:levels.filter(x => x.n >= 2), liqH, liqL, flipUp:sh ? sh.p : null, flipDown:sl ? sl.p : null, volume, indicators,
      regime:{er:Number.isFinite(er) ? r2(er) : null, trend:!Number.isFinite(er) ? null : er >= cfg.erTrend ? "trend" : er <= cfg.erRange ? "range" : "mixed", atrPct, vol:atrPct == null ? null : atrPct >= 75 ? "volatile" : atrPct <= 25 ? "quiet" : "normal", volState:volume ? volume.state : null}}; }

  /* Strictly causal EMA series on bar close */
  function emaSeries(bars, period) {
    const n = bars.length, out = new Array(n).fill(NaN);
    if (n < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += bars[i][4];
    let prev = sum / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < n; i++) {
      prev = bars[i][4] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  /* Strictly causal Wilder ADX, +DI, -DI over closed bars */
  function adxCalc(bars, n = 14) {
    const len = bars.length;
    if (len < n * 2 + 1) return {adx:null, plusDI:null, minusDI:null, diDir:null, diStrength:null};
    const tr = new Array(len).fill(0), pdm = new Array(len).fill(0), mdm = new Array(len).fill(0);
    for (let i = 1; i < len; i++) {
      const up = bars[i][2] - bars[i - 1][2], dn = bars[i - 1][3] - bars[i][3];
      pdm[i] = up > dn && up > 0 ? up : 0;
      mdm[i] = dn > up && dn > 0 ? dn : 0;
      tr[i] = Math.max(bars[i][2] - bars[i][3], Math.abs(bars[i][2] - bars[i - 1][4]), Math.abs(bars[i][3] - bars[i - 1][4]));
    }
    let sTR = 0, sP = 0, sM = 0;
    for (let i = 1; i <= n; i++) { sTR += tr[i]; sP += pdm[i]; sM += mdm[i]; }
    const dxs = [];
    let pdi = sTR > 0 ? 100 * sP / sTR : 0, mdi = sTR > 0 ? 100 * sM / sTR : 0;
    dxs.push(pdi + mdi > 0 ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0);
    for (let i = n + 1; i < len; i++) {
      sTR = sTR - sTR / n + tr[i];
      sP = sP - sP / n + pdm[i];
      sM = sM - sM / n + mdm[i];
      pdi = sTR > 0 ? 100 * sP / sTR : 0;
      mdi = sTR > 0 ? 100 * sM / sTR : 0;
      dxs.push(pdi + mdi > 0 ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0);
    }
    if (dxs.length < n) return {adx:null, plusDI:r2(pdi), minusDI:r2(mdi), diDir:null, diStrength:null};
    let adx = 0;
    for (let i = 0; i < n; i++) adx += dxs[i];
    adx /= n;
    for (let i = n; i < dxs.length; i++) adx = (adx * (n - 1) + dxs[i]) / n;
    const diDir = pdi > mdi + 1 ? "bull" : mdi > pdi + 1 ? "bear" : "neutral";
    const diStrength = adx >= 25 ? "strong" : adx >= 18 ? "moderate" : "weak";
    return {adx:r2(adx), plusDI:r2(pdi), minusDI:r2(mdi), diDir, diStrength};
  }

  function calcIndicators(bars, atrLast) {
    const n = bars.length;
    if (!n) return {ema20:null, ema50:null, ema20Slope:null, priceVsEma20:null, adx:null, plusDI:null, minusDI:null, diDir:null, diStrength:null, momentum:null};
    const e20 = emaSeries(bars, 20), e50 = emaSeries(bars, 50), last = n - 1, c = bars[last][4];
    const ema20 = Number.isFinite(e20[last]) ? e20[last] : null;
    const ema50 = Number.isFinite(e50[last]) ? e50[last] : null;
    let ema20Slope = null, priceVsEma20 = null;
    if (ema20 != null && last >= 3 && Number.isFinite(e20[last - 3])) {
      const diff = ema20 - e20[last - 3], thr = Number.isFinite(atrLast) && atrLast > 0 ? 0.05 * atrLast : 0;
      ema20Slope = diff > thr ? "rising" : diff < -thr ? "falling" : "flat";
    }
    if (ema20 != null) {
      const tol = Number.isFinite(atrLast) && atrLast > 0 ? 0.03 * atrLast : 0;
      priceVsEma20 = c > ema20 + tol ? "above" : c < ema20 - tol ? "below" : "at";
    }
    const dx = adxCalc(bars, 14);
    let momDir = "neutral", pressure = "balanced", momState = "steady";
    if (dx.diDir === "bull" && ema20Slope !== "falling") momDir = "bull";
    else if (dx.diDir === "bear" && ema20Slope !== "rising") momDir = "bear";
    else if (ema20Slope === "rising" && priceVsEma20 === "above") momDir = "bull";
    else if (ema20Slope === "falling" && priceVsEma20 === "below") momDir = "bear";
    pressure = momDir === "bull" ? "buyers" : momDir === "bear" ? "sellers" : "balanced";
    if (n >= 5) {
      const recent = (Math.abs(bars[last][4] - bars[last][1]) + Math.abs(bars[last - 1][4] - bars[last - 1][1])) / 2;
      const prior = (Math.abs(bars[last - 2][4] - bars[last - 2][1]) + Math.abs(bars[last - 3][4] - bars[last - 3][1]) + Math.abs(bars[last - 4][4] - bars[last - 4][1])) / 3;
      if (prior > 0) momState = recent > prior * 1.25 ? "accelerating" : recent < prior * 0.75 ? "decelerating" : "steady";
    }
    return {ema20, ema50, ema20Slope, priceVsEma20, adx:dx.adx, plusDI:dx.plusDI, minusDI:dx.minusDI, diDir:dx.diDir, diStrength:dx.diStrength, momentum:{dir:momDir, state:momState, pressure}};
  }

  /* Strictly causal optional tick-volume diagnostic at closed bar idx using only prior closed bars (no self-dilution). */
  function barVolumeDiag(bars, idx) {
    if (!bars || idx < 0 || idx >= bars.length) return null;
    const cur = bars[idx];
    if (!cur || cur.length <= 5 || !Number.isFinite(cur[5]) || cur[5] <= 0) return null;
    const start = Math.max(0, idx - 20);
    let sum = 0, cnt = 0;
    for (let i = start; i < idx; i++) {
      const v = bars[i] && bars[i].length > 5 ? bars[i][5] : NaN;
      if (Number.isFinite(v) && v > 0) { sum += v; cnt++; }
    }
    if (cnt < 10) return null;
    const avg = sum / cnt, ratio = cur[5] / avg;
    const state = ratio >= 1.5 ? "expanding" : ratio <= 0.6 ? "thin" : "normal";
    return {last:cur[5], avg:r2(avg), ratio:r2(ratio), state};
  }

  /* every structure event of one timeframe with the bar on which it became known (for the event study) */
  function events(S) { const out = [], add = (i, type, dir, level) => out.push({i, t:S.bars[i][0], type, dir, level});
    for (const x of S.breaks) add(x.i, x.kind === "BOS" ? "bos" : "choch", x.dir === "up" ? 1 : -1, x.level);
    for (const x of S.sweeps) add(x.i, "sweep", x.side === "low" ? 1 : -1, x.level);
    for (const x of S.fvgs) add(x.i, "fvg", x.dir === "up" ? 1 : -1, x.dir === "up" ? x.hi : x.lo);
    for (const z of S.zones) if (z.firstTapI != null) add(z.firstTapI, "zone_tap", z.kind === "demand" ? 1 : -1, z.kind === "demand" ? z.hi : z.lo);
    for (const x of S.boxes) if (x.out === "up" || x.out === "down") add(x.endI, "range_break", x.out === "up" ? 1 : -1, x.out === "up" ? x.hi : x.lo);
    return out.sort((p, q) => p.i - q.i); }

  /* ---- setup candidates on one horizon. dir = +1 buy, -1 sell. S = setup timeframe read, T = trigger timeframe read.
     Each walks the trigger bars forward from the moment its location became known, so it is causal by construction. ---- */
  const brk = (T, u, dir) => { const x = T.breakAt[u]; return x && x.dir === (dir > 0 ? "up" : "down") ? x : null; };
  const lowOf = (dir, bar) => dir > 0 ? bar[3] : bar[2];                                  // the extreme on the losing side
  const worse = (dir, x, y) => dir > 0 ? Math.min(x, y) : Math.max(x, y);

  function candPullback(S, T, dir, cfg, out) { if (S.trend !== (dir > 0 ? "bull" : "bear")) return;
    for (const z of S.zones) { if (z.broken || z.kind !== (dir > 0 ? "demand" : "supply") || S.n - 1 - z.breakI > cfg.zoneAge) continue;
      const u0 = firstAtOrAfter(T.bars, S.bars[z.breakI][0] + TF_SEC[S.tf]), edge = dir > 0 ? z.hi : z.lo, far = dir > 0 ? z.lo : z.hi, hgt = z.hi - z.lo;
      let state = "armed", tapI = -1, ext = NaN, trig = null, visits = 0, left = true, deadI = -1;
      for (let u = u0; u < T.n; u++) { const bar = T.bars[u], touch = dir > 0 ? bar[3] <= edge : bar[2] >= edge;
        if (dir > 0 ? bar[4] < far : bar[4] > far) { deadI = u; break; }                    // a trigger-timeframe close through the zone
        if (touch) { if (left) { left = false; if (++visits > cfg.zoneVisits) { deadI = u; break; } state = "tapped"; tapI = u; ext = lowOf(dir, bar); trig = null; } }
        else if (dir > 0 ? bar[3] > edge + hgt : bar[2] < edge - hgt) left = true;          // left the zone by one zone height: the next touch is a new visit
        if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const x = brk(T, u, dir); if (x) { trig = {i:u, br:x}; state = "triggered"; } } }
      out.push({type:"pullback", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext, trig, zone:z, edge, far, key:"z" + z.t, structure:() => worse(dir, far, ext),
        where:`${TF_SAY[S.tf]} ${z.kind} zone`, lo:z.lo, hi:z.hi}); } }

  function candSweep(S, T, dir, cfg, out, extra) { const lv = [];
    for (const s of S.swings.slice(-14)) { if (s.kind !== (dir > 0 ? "L" : "H")) continue;
      if (s.takenI != null && S.bars[s.takenI][0] + TF_SEC[S.tf] <= T.bars[0][0]) continue;                       // taken before the trigger window began
      if (s.takenI == null && !(dir > 0 ? S.liqL : S.liqH).includes(s)) continue;                                // dropped from the list long ago
      lv.push({p:s.p, from:S.bars[s.c][0] + TF_SEC[S.tf], name:`${TF_SAY[S.tf]} swing ${dir > 0 ? "low" : "high"}`, key:"s" + s.t}); }
    for (const e of extra || []) if (e.dir === dir) lv.push(e);
    for (const L of lv) { let u = firstAtOrAfter(T.bars, L.from); if (u >= T.n) continue;
      while (u < T.n && !(dir > 0 ? T.bars[u][3] < L.p : T.bars[u][2] > L.p)) u++; if (u >= T.n) continue;            // u = the first bar to trade through the level
      let r = -1, ext = lowOf(dir, T.bars[u]); for (let v = u; v < T.n && v <= u + cfg.reclaim; v++) { ext = worse(dir, ext, lowOf(dir, T.bars[v])); if (dir > 0 ? T.bars[v][4] > L.p : T.bars[v][4] < L.p) { r = v; break; } }
      if (r < 0) { if (T.n - 1 - u < cfg.reclaim) out.push({type:"sweep", dir, state:"tapped", deadI:-1, tapI:u, ext, trig:null, level:L, key:L.key, structure:() => ext, where:L.name, lo:L.p, hi:L.p, waiting:"reclaim"}); continue; }
      let trig = null; for (let v = r; v < T.n && v <= r + cfg.sweepWait; v++) { const x = brk(T, v, dir); if (x) { trig = {i:v, br:x}; break; } ext = worse(dir, ext, lowOf(dir, T.bars[v])); }
      if (trig) { for (let v = r; v <= trig.i; v++) ext = worse(dir, ext, lowOf(dir, T.bars[v])); }
      else if (T.n - 1 - r > cfg.sweepWait) continue;                                                              // swept and reclaimed, but no trigger came in time
      const e = ext; out.push({type:"sweep", dir, state:trig ? "triggered" : "tapped", deadI:-1, tapI:u, ext:e, trig, level:L, key:L.key, structure:() => e, where:L.name, lo:L.p, hi:L.p}); } }

  function candBreakout(S, T, dir, cfg, out) {
    for (const x of S.boxes) { if (x.out !== (dir > 0 ? "up" : "down") || S.n - 1 - x.endI > cfg.breakLook) continue;
      const hgt = x.hi - x.lo, level = dir > 0 ? x.hi : x.lo, u0 = firstAtOrAfter(T.bars, S.bars[x.endI][0] + TF_SEC[S.tf]);
      let state = "armed", tapI = -1, ext = NaN, trig = null, deadI = -1;
      for (let u = u0; u < T.n; u++) { const bar = T.bars[u];
        if (dir > 0 ? bar[4] < level - cfg.failTol * hgt : bar[4] > level + cfg.failTol * hgt) { deadI = u; break; }   // closed back to the middle of the box: failed breakout
        if (state === "armed" && (dir > 0 ? bar[3] <= level + cfg.retestTol * hgt : bar[2] >= level - cfg.retestTol * hgt)) { state = "tapped"; tapI = u; ext = lowOf(dir, bar); }
        if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const y = brk(T, u, dir); if (y) { trig = {i:u, br:y}; state = "triggered"; break; } } }
      const e = ext; out.push({type:"breakout", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext:e, trig, box:x, key:"b" + x.startT, structure:() => worse(dir, level, e),
        where:`broken ${TF_SAY[S.tf]} range`, lo:level - (dir > 0 ? 0 : cfg.retestTol * hgt), hi:level + (dir > 0 ? cfg.retestTol * hgt : 0), measured:level + dir * hgt}); } }

  function candRange(S, T, dir, cfg, out) { const x = S.box; if (!x || x.endI != null || S.regime.trend === "trend") return;
    const hgt = x.hi - x.lo, near = dir > 0 ? x.lo : x.hi, edge = near + dir * cfg.rangeEdge * hgt, u0 = firstAtOrAfter(T.bars, S.bars[x.knownI][0] + TF_SEC[S.tf]);
    let state = "armed", tapI = -1, ext = NaN, trig = null, visits = 0, left = true, deadI = -1;
    for (let u = u0; u < T.n; u++) { const bar = T.bars[u], touch = dir > 0 ? bar[3] <= edge : bar[2] >= edge;
      if (dir > 0 ? bar[4] < near - cfg.failTol * hgt : bar[4] > near + cfg.failTol * hgt) { deadI = u; break; }
      if (touch) { if (left) { left = false; if (++visits > cfg.rangeVisits) { deadI = u; break; } state = "tapped"; tapI = u; ext = lowOf(dir, bar); trig = null; } }
      else if (dir > 0 ? bar[3] > near + 2 * cfg.rangeEdge * hgt : bar[2] < near - 2 * cfg.rangeEdge * hgt) left = true;
      if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const y = brk(T, u, dir); if (y) { trig = {i:u, br:y}; state = "triggered"; } } }
    const e = ext; out.push({type:"range", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext:e, trig, box:x, key:"r" + x.startT, structure:() => worse(dir, near, e),
      where:`${dir > 0 ? "bottom" : "top"} of the ${TF_SAY[S.tf]} range`, lo:dir > 0 ? x.lo : edge, hi:dir > 0 ? edge : x.hi, mid:(x.hi + x.lo) / 2, farEdge:(dir > 0 ? x.hi : x.lo) - dir * 0.1 * hgt}); }

  function candMomentum(S, T, dir, cfg, out) { if (S.regime.trend !== "trend" || S.trend !== (dir > 0 ? "bull" : "bear")) return;
    const wantDir = dir > 0 ? "up" : "down", br = S.breaks.slice(-2).filter(b => b.dir === wantDir && b.disp && S.n - 1 - b.i <= (cfg.momLook || 10)).pop();
    if (!br) return;
    const wS = S.atr[br.i] || S.atrLast; if (!Number.isFinite(wS) || wS <= 0) return;
    const lvl = br.level, tol = 0.4 * wS, far = lvl - dir * 0.6 * wS, u0 = firstAtOrAfter(T.bars, S.bars[br.i][0] + TF_SEC[S.tf]), wait = cfg.momWait || 16;
    let state = "armed", tapI = -1, ext = NaN, trig = null, deadI = -1;
    for (let u = u0; u < T.n && u <= u0 + wait; u++) { const bar = T.bars[u];
      if (dir > 0 ? bar[4] < far : bar[4] > far) { deadI = u; break; }
      if (state === "armed" && (dir > 0 ? bar[3] <= lvl + tol : bar[2] >= lvl - tol)) { state = "tapped"; tapI = u; ext = lowOf(dir, bar); }
      if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const x = brk(T, u, dir); if (x) { trig = {i:u, br:x}; state = "triggered"; break; } } }
    if (state === "armed" && T.n - 1 - u0 > wait) return;
    const e = Number.isFinite(ext) ? ext : far;
    out.push({type:"momentum", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext:e, trig, br, key:"m" + br.t, structure:() => worse(dir, far, e),
      where:`${TF_SAY[S.tf]} momentum continuation`, lo:Math.min(lvl, lvl + dir * tol), hi:Math.max(lvl, lvl + dir * tol)}); }

  const PREC = {sweep:0, pullback:1, breakout:2, momentum:3, range:4};
  const cleanSym = s => String(s || "").toUpperCase().replace(/[^A-Z0-9].*$/, "");

  function resolveEvidence(evidence, sym, hz, type, withContext) {
    if (!evidence || typeof evidence !== "object") return null;
    const cs = cleanSym(sym), al = withContext ? "with" : "counter";
    const keys = [
      cs && type ? `${hz}|${type}|${al}|${cs}` : null,
      type ? `${hz}|${type}|${al}` : null,
      cs && type ? `${hz}|${type}|${cs}` : null,
      cs ? `${hz}|${cs}` : null,
      hz,
    ];
    for (const k of keys) if (k && evidence[k] && typeof evidence[k] === "object") return {key:k, ...evidence[k]};
    return null;
  }

  /* Evaluate OOS expectancy, holdout expectancy, drawdown, sample size, and transaction costs into categorical empirical standing (never uncalibrated win %). */
  function assessEvidence(ev) {
    if (!ev || typeof ev !== "object") {
      return {tier:"untested", key:null, verdict:null, oosN:0, oosAvgR:null, holdN:null, holdAvgR:null, maxDrawdownR:null, avgCostR:null, scoreAdj:0, note:"untested out of sample"};
    }
    const oosN = Number.isFinite(ev.oosN) ? ev.oosN : Number.isFinite(ev.n) ? ev.n : 0;
    const oosAvgR = Number.isFinite(ev.oosAvgR) ? ev.oosAvgR : Number.isFinite(ev.avgR) ? ev.avgR : Number.isFinite(ev.exp) ? ev.exp : null;
    const holdN = Number.isFinite(ev.holdN) ? ev.holdN : null;
    const holdAvgR = Number.isFinite(ev.holdAvgR) ? ev.holdAvgR : Number.isFinite(ev.holdR) ? ev.holdR : null;
    const maxDrawdownR = Number.isFinite(ev.oosMaxDrawdownR) ? ev.oosMaxDrawdownR : Number.isFinite(ev.maxDrawdownR) ? ev.maxDrawdownR : null;
    const avgCostR = Number.isFinite(ev.avgCostR) ? ev.avgCostR : null;
    const verdict = typeof ev.verdict === "string" ? ev.verdict.toUpperCase() : null;
    const costsOk = ev.costsIncluded !== false;

    let tier = "inconclusive";
    if (oosN <= 0 || oosAvgR == null) tier = "untested";
    else if (
      verdict === "REJECTED" ||
      (oosN >= 30 && oosAvgR <= -0.05) ||
      (holdN != null && holdN >= 20 && holdAvgR != null && holdAvgR < -0.10) ||
      (maxDrawdownR != null && maxDrawdownR > 12 && oosAvgR <= 0)
    ) tier = "rejected";
    else if (
      costsOk &&
      verdict !== "INCONCLUSIVE" &&
      oosN >= 30 &&
      oosAvgR > 0.05 &&
      (holdN == null || (holdN >= 15 && holdAvgR != null && holdAvgR > 0)) &&
      (maxDrawdownR == null || maxDrawdownR <= 8)
    ) tier = "validated";

    let scoreAdj = 0;
    if (oosN >= 20 && oosAvgR != null) {
      const effR = holdN != null && holdN >= 15 && holdAvgR != null ? Math.min(oosAvgR, 0.6 * oosAvgR + 0.4 * holdAvgR) : oosAvgR;
      if (tier === "validated" && effR > 0) {
        const ddPen = maxDrawdownR != null && maxDrawdownR > 5 ? (maxDrawdownR - 5) * 2 : 0;
        scoreAdj = r2(Math.max(0, Math.min(25, effR * 40 - ddPen)));
      } else if (tier === "rejected" || effR < 0) {
        const rawPen = Math.min(0, effR) * 40 - (tier === "rejected" ? 6 : 0);
        scoreAdj = r2(Math.max(-25, rawPen));
      }
    }
    const parts = [];
    if (oosN > 0 && oosAvgR != null) parts.push(`OOS ${oosAvgR >= 0 ? "+" : ""}${r2(oosAvgR)}R (n=${oosN})`);
    if (holdN != null && holdN > 0 && holdAvgR != null) parts.push(`holdout ${holdAvgR >= 0 ? "+" : ""}${r2(holdAvgR)}R (n=${holdN})`);
    if (maxDrawdownR != null) parts.push(`DD ${r2(maxDrawdownR)}R`);
    if (avgCostR != null) parts.push(`cost ${r2(avgCostR)}R`);
    return {tier, key:ev.key || null, verdict, oosN, oosAvgR, holdN, holdAvgR, maxDrawdownR, avgCostR, scoreAdj, note:parts.length ? `${tier} · ${parts.join(", ")}` : tier};
  }

  const confirmStageOf = status => status === STATUS.ENTRY ? "confirmed" : status === STATUS.CONFIRM ? "pending_confirmation" : status === STATUS.SETUP ? "potential_setup" : status === STATUS.INVALID ? "invalidated" : status === STATUS.MISSED ? "missed" : "none";

  /* Adaptive strategy-specific weights across 6 orthogonal evidence buckets (never double-count correlated indicators).
     Intermarket and news are strictly supporting evidence, never automatic vetoes. */
  const EVIDENCE_WEIGHTS = Object.freeze({
    scalp: {
      pullback: {structure:0.32, momentumTrend:0.16, execution:0.34, intermarket:0.08, news:0.04, empirical:0.06},
      breakout: {structure:0.34, momentumTrend:0.16, execution:0.32, intermarket:0.08, news:0.04, empirical:0.06},
      momentum: {structure:0.30, momentumTrend:0.20, execution:0.32, intermarket:0.08, news:0.04, empirical:0.06},
      sweep:    {structure:0.36, momentumTrend:0.08, execution:0.36, intermarket:0.08, news:0.04, empirical:0.08},
      range:    {structure:0.36, momentumTrend:0.08, execution:0.36, intermarket:0.08, news:0.04, empirical:0.08},
    },
    intraday: {
      pullback: {structure:0.28, momentumTrend:0.22, execution:0.26, intermarket:0.12, news:0.04, empirical:0.08},
      breakout: {structure:0.28, momentumTrend:0.22, execution:0.24, intermarket:0.14, news:0.04, empirical:0.08},
      momentum: {structure:0.26, momentumTrend:0.24, execution:0.24, intermarket:0.14, news:0.04, empirical:0.08},
      sweep:    {structure:0.34, momentumTrend:0.12, execution:0.28, intermarket:0.12, news:0.04, empirical:0.10},
      range:    {structure:0.34, momentumTrend:0.12, execution:0.28, intermarket:0.12, news:0.04, empirical:0.10},
    },
    swing: {
      pullback: {structure:0.24, momentumTrend:0.26, execution:0.18, intermarket:0.18, news:0.04, empirical:0.10},
      breakout: {structure:0.24, momentumTrend:0.24, execution:0.18, intermarket:0.20, news:0.04, empirical:0.10},
      momentum: {structure:0.22, momentumTrend:0.28, execution:0.16, intermarket:0.20, news:0.04, empirical:0.10},
      sweep:    {structure:0.30, momentumTrend:0.16, execution:0.22, intermarket:0.16, news:0.04, empirical:0.12},
      range:    {structure:0.30, momentumTrend:0.14, execution:0.24, intermarket:0.16, news:0.04, empirical:0.12},
    },
    position: {
      pullback: {structure:0.20, momentumTrend:0.28, execution:0.14, intermarket:0.22, news:0.04, empirical:0.12},
      breakout: {structure:0.20, momentumTrend:0.26, execution:0.14, intermarket:0.24, news:0.04, empirical:0.12},
      momentum: {structure:0.18, momentumTrend:0.30, execution:0.14, intermarket:0.24, news:0.04, empirical:0.10},
      sweep:    {structure:0.26, momentumTrend:0.18, execution:0.20, intermarket:0.20, news:0.04, empirical:0.12},
      range:    {structure:0.26, momentumTrend:0.16, execution:0.20, intermarket:0.20, news:0.04, empirical:0.14},
    },
  });

  function resolveIntermarketLib() {
    if (typeof KIntermarket !== "undefined") return KIntermarket;
    if (typeof require === "function") { try { return require("./kairo-intermarket.js"); } catch (e) {} }
    return null;
  }

  /* Evaluate a setup across 6 orthogonal evidence buckets.
     Returns {weights, buckets, composite, scoreDelta, disagreements, supporting, vetoApplied:false, collapsedGroups}. */
  function evaluateEvidence(setup, R, ctx) {
    ctx = ctx || {};
    const clamp = v => Math.max(-1, Math.min(1, v));
    const hz = (setup && setup.horizon) || "swing";
    const type = (setup && setup.type) || "pullback";
    const weights = (EVIDENCE_WEIGHTS[hz] && EVIDENCE_WEIGHTS[hz][type]) || EVIDENCE_WEIGHTS.swing.pullback;
    const dir = setup && (setup.dir > 0 || setup.side === "buy") ? 1 : -1;
    const want = dir > 0 ? "bull" : "bear", opp = dir > 0 ? "bear" : "bull";
    const disagreements = [], supporting = [];

    // 1. Structure & price action bucket
    let structScore = 0.25;
    if (setup.triggerKind === "CHoCH" || setup.triggerKind === "BOS") structScore += 0.25;
    if (setup.strongTrigger) { structScore += 0.35; supporting.push("displacement trigger candle"); }
    if (setup.triggerVolume && setup.triggerVolume.state === "expanding") { structScore += 0.15; supporting.push("expanding trigger volume"); }
    else if (setup.triggerVolume && setup.triggerVolume.state === "thin") { structScore -= 0.15; disagreements.push("thin trigger volume"); }
    structScore = clamp(structScore);

    // 2. Momentum & trend bucket (collapses context/setup/daily trend + EMA20/50 + ADX/DI into ONE bucket)
    const collapsedIndicators = [];
    const subSignals = [];
    const pushSig = (label, v) => { collapsedIndicators.push(label); subSignals.push(v); };
    if (setup.withContext != null) pushSig("context_trend", setup.withContext ? 1 : -0.7);
    if (setup.withSetup != null) pushSig("setup_trend", setup.withSetup ? 0.8 : -0.5);
    if (setup.withDaily != null && hz !== "swing" && hz !== "position") pushSig("daily_trend", setup.withDaily ? 0.5 : -0.35);
    const T = R && setup.triggerTf && R[setup.triggerTf];
    if (T && T.indicators) {
      const ti = T.indicators;
      if (ti.priceVsEma20) pushSig("trigger_ema20", ti.priceVsEma20 === (dir > 0 ? "above" : "below") ? 0.7 : -0.5);
      if (ti.emaSlope) pushSig("trigger_ema_slope", ti.emaSlope === want ? 0.6 : ti.emaSlope === opp ? -0.5 : 0);
      if (ti.diDir && Number.isFinite(ti.adx)) {
        const str = ti.adx >= 25 ? 1 : ti.adx >= 18 ? 0.6 : 0.25;
        pushSig("trigger_adx_di", ti.diDir === want ? str : ti.diDir === opp ? -str : 0);
      }
    }
    const mtScore = subSignals.length ? clamp(subSignals.reduce((a, b) => a + b, 0) / subSignals.length) : 0;
    if (mtScore < -0.25) disagreements.push("trend/momentum indicators disagree (supporting evidence only, not a veto)");
    else if (mtScore > 0.35) supporting.push("trend/momentum bucket aligned");

    // 3. Execution feasibility & cost bucket
    let exScore = 0;
    const rr = Number.isFinite(setup.liveRR1) ? setup.liveRR1 : (Number.isFinite(setup.rr1) ? setup.rr1 : 1);
    exScore += Math.min(0.6, Math.max(-0.6, (rr - 1.2) * 0.45));
    if (Number.isFinite(setup.spreadR)) exScore += setup.spreadR <= 0.10 ? 0.25 : setup.spreadR >= 0.22 ? -0.4 : 0;
    if (Number.isFinite(setup.spreadTrgATR)) exScore += setup.spreadTrgATR <= 0.25 ? 0.15 : setup.spreadTrgATR >= 0.50 ? -0.35 : 0;
    if (Number.isFinite(setup.moved) && setup.moved > 0.2) exScore -= Math.min(0.35, (setup.moved - 0.2) * 0.8);
    exScore = clamp(exScore);

    // 4. Intermarket bucket (collapses currency strength + DXY into ONE bucket; supporting evidence ONLY)
    const im = ctx.intermarket || null;
    const imLib = im ? resolveIntermarketLib() : null;
    const collapsedIntermarket = [];
    let pairAlign = null, dxyAlign = null;
    const imVals = [];
    if (im && imLib && ctx.sym) {
      pairAlign = im.strength ? imLib.pairStrengthAlignment(ctx.sym, dir, im.strength) : null;
      if (pairAlign) {
        collapsedIntermarket.push("currency_strength");
        imVals.push(pairAlign.state === "aligned" ? Math.min(1, Math.abs(pairAlign.differential) / 1.5)
          : pairAlign.state === "opposing" ? -Math.min(1, Math.abs(pairAlign.differential) / 1.5) : 0);
      }
      dxyAlign = im.dxy ? imLib.dxyAlignment(ctx.sym, dir, im.dxy) : null;
      if (dxyAlign && dxyAlign.usdExposure !== 0) {
        collapsedIntermarket.push("dxy");
        imVals.push(dxyAlign.state === "aligned" ? 0.7 : dxyAlign.state === "opposing" ? -0.7 : 0);
      }
    }
    const imScore = imVals.length ? clamp(imVals.reduce((a, b) => a + b, 0) / imVals.length) : 0;
    if (imScore < -0.25) disagreements.push(`intermarket context opposes ${setup.side} (supporting evidence only)`);
    else if (imScore > 0.25) supporting.push(`intermarket context supports ${setup.side}`);

    // 5. News context bucket (KNews — supporting evidence only, never a veto)
    let newsScore = 0;
    const nr = ctx.newsRead || null;
    if (nr && nr.side) {
      if (nr.side === setup.side) { newsScore = 0.5; supporting.push("recent news lean aligns (context only)"); }
      else { newsScore = -0.5; disagreements.push("recent news lean opposes (context only)"); }
    }

    // 6. Empirical & paper-journal bucket (KB + KJournal — supporting evidence only)
    let empScore = 0;
    if (setup.empirical) {
      if (setup.empirical.tier === "validated") empScore = 0.8;
      else if (setup.empirical.tier === "preliminary") empScore = 0.3;
      else if (setup.empirical.tier === "rejected") empScore = -0.6;
    }
    const jStats = ctx.journalStats || null;
    const jKey = setup.evidenceKey || `${hz}|${type}|${setup.withContext ? "with" : "counter"}`;
    const jCell = jStats && jStats[jKey] ? jStats[jKey] : null;
    if (jCell && Number.isFinite(jCell.n) && jCell.n >= 30 && Number.isFinite(jCell.avgR)) {
      const jScore = clamp(jCell.avgR * 2);
      empScore = empScore !== 0 ? 0.6 * empScore + 0.4 * jScore : jScore;
    }
    empScore = clamp(empScore);

    const buckets = {
      structure: {score:r2(structScore), weight:weights.structure},
      momentumTrend: {score:r2(mtScore), weight:weights.momentumTrend, collapsedIndicators},
      execution: {score:r2(exScore), weight:weights.execution},
      intermarket: {score:r2(imScore), weight:weights.intermarket, collapsedIndicators:collapsedIntermarket, pairStrength:pairAlign, dxy:dxyAlign},
      news: {score:r2(newsScore), weight:weights.news},
      empirical: {score:r2(empScore), weight:weights.empirical, journalN:jCell ? jCell.n : 0},
    };
    const composite = r2(
      structScore * weights.structure +
      mtScore * weights.momentumTrend +
      exScore * weights.execution +
      imScore * weights.intermarket +
      newsScore * weights.news +
      empScore * weights.empirical
    );
    const scoreDelta = r2(Math.max(-25, Math.min(25, composite * 25)));
    return {
      weights,
      buckets,
      composite,
      scoreDelta,
      disagreements,
      supporting,
      vetoApplied: false,
      collapsedGroups: ["momentumTrend", "intermarket"],
    };
  }

  /* score a candidate by stage, confirmation quality, R:R, execution feasibility, cost drag, empirical OOS standing, and orthogonal evidence profile */
  function scoreCandidate(c, lastI, cfg, evidence, sym, hz) {
    const base = c.state === "triggered" ? (c.setup.live ? 500 : lastI - c.trig.i <= cfg.linger ? 150 : 0) : c.state === "tapped" ? 350 : c.state === "dead" ? (c.tapI >= 0 && lastI - c.deadI <= cfg.fresh ? 100 : 0) : c.state === "armed" ? 200 : 0;
    if (!base) return 0;
    if (c.state !== "triggered" || !c.setup) return base;
    const s = c.setup; let q = base;
    if (s.status === STATUS.NONE) q -= 220;
    if (s.status === STATUS.MISSED || s.status === STATUS.INVALID) q -= 320;
    if (s.strongTrigger) q += 25;
    if (s.withContext) q += 20;
    if (s.withDaily) q += 15;
    q += Math.min(30, Math.max(0, s.rr1 || 0) * 10) + Math.min(15, Math.max(0, (s.rr2 || 0) - (s.rr1 || 0)) * 5);
    q -= Math.min(30, (s.spreadR || 0) * 60);
    q -= Math.min(20, Math.max(0, s.moved || 0) * 40);
    q -= Math.min(15, (s.ageBars || 0) * 3);
    const emp = s.empirical || assessEvidence(resolveEvidence(evidence, sym, hz || s.horizon, s.type, s.withContext));
    q += emp.scoreAdj || 0;
    if (s.evidenceProfile && Number.isFinite(s.evidenceProfile.scoreDelta)) q += s.evidenceProfile.scoreDelta;
    return r2(q); }

  /* ---- one horizon ---- */
  function opportunity(hz, R, ctx) { const {cfg, sym, dg, px, now, spread, frames, asOf, news, evidence} = ctx, H = cfg.horizons[hz], f = v => fmt(v, dg);
    const C = R[H.ctx], S = R[H.set], T = R[H.trg], D = R.D1;
    const base = {horizon:hz, tfs:{context:H.ctx, setup:H.set, trigger:H.trg}, status:STATUS.NONE, executionState:EXEC_STATUS.NO_TRADE, thesisState:"none", triggerState:"none", decision:"NO TRADE", confirmationStatus:"none", id:null, setup:null, plan:null, next:null, blocks:[], steps:[], others:[], score:0};
    const miss = [H.ctx, H.set, H.trg].filter(tf => !R[tf]); if (miss.length) { base.blocks.push({code:"DATA", text:`not enough ${miss.map(t => TF_SAY[t]).join(" and ")} bars for the ${H.say} read`}); base.confirmationStatus = "blocked"; return base; }
    const live = frames[H.trg], age = now - live[live.length - 1][0] - TF_SEC[H.trg];
    base.dataAgeSec = Math.max(0, Math.round(now - live[live.length - 1][0])); base.trend = {daily:D ? D.trend : null, context:C.trend, setup:S.trend, trigger:T.trend};
    base.steps = [{name:`${TF_SAY[H.ctx]} trend is clear`, done:!!C.trend}, {name:"a place to trade from", done:false}, {name:"price reaches it", done:false}, {name:`${TF_SAY[H.trg]} close confirms the turn`, done:false}, {name:"costs and targets leave room", done:false}, {name:"still close enough to enter", done:false}];
    if (age > H.staleSec) { base.blocks.push({code:"STALE", text:`the last ${TF_SAY[H.trg]} bar is ${Math.round((now - live[live.length - 1][0]) / 60)} minutes old, so the market is closed or the data is late`}); base.confirmationStatus = "blocked"; base.executionState = EXEC_STATUS.NO_TRADE; return base; }
    const cs = []; const extra = [];
    if (D && D.n && hz !== "swing" && hz !== "position") { const y = D.bars[D.n - 1], from = y[0] + TF_SEC.D1; extra.push({dir:1, p:y[3], from, name:"yesterday's low", key:"pdl" + y[0]}, {dir:-1, p:y[2], from, name:"yesterday's high", key:"pdh" + y[0]}); }
    for (const dir of [1, -1]) { candSweep(S, T, dir, cfg, cs, extra); candPullback(S, T, dir, cfg, cs); candBreakout(S, T, dir, cfg, cs); candMomentum(S, T, dir, cfg, cs); candRange(S, T, dir, cfg, cs); }
    const lastI = T.n - 1;
    /* finalise every triggered candidate first, so a missed or invalidated one can step aside for a newer location */
    for (const c of cs) if (c.state === "triggered") c.setup = finalise(c, hz, R, ctx);
    /* simultaneous opposing unobstructed confirmed entries on the same horizon contradict each other: block both rather than forcing a coin-flip side */
    const liveBuys = cs.filter(c => c.state === "triggered" && c.dir > 0 && c.setup.status === STATUS.ENTRY);
    const liveSells = cs.filter(c => c.state === "triggered" && c.dir < 0 && c.setup.status === STATUS.ENTRY);
    if (liveBuys.length && liveSells.length) {
      for (const c of [...liveBuys, ...liveSells]) {
        c.setup.blocks.push({code:"CONTRADICTION", text:"opposing buy and sell triggers are active at the same time on this horizon"});
        c.setup.status = STATUS.NONE;
        c.setup.executionState = EXEC_STATUS.NO_TRADE;
        if (c.setup.revalidation) { c.setup.revalidation.ready = false; c.setup.revalidation.executionState = EXEC_STATUS.NO_TRADE; }
      }
    }
    for (const c of cs) c.score = scoreCandidate(c, lastI, cfg, evidence, sym, hz);
    const when = c => c.state === "triggered" ? c.trig.i : c.state === "tapped" ? c.tapI : c.state === "dead" ? c.deadI : -Math.abs(px - (c.dir > 0 ? c.hi : c.lo));
    const orderedRaw = cs.filter(c => c.score > 0).sort((p, q) => q.score - p.score || when(q) - when(p) || PREC[p.type] - PREC[q.type]);
    const tol = Math.max(1e-5, (S.atrLast || 0) * 0.15), seenC = new Set(), ordered = [];
    for (const c of orderedRaw) {
      const k = c.state === "triggered"
        ? `trig|${c.type}|${c.dir}|${c.trig.i}`
        : `${c.state}|${c.type}|${c.dir}|${Math.round(c.lo / tol)}|${Math.round(c.hi / tol)}`;
      if (seenC.has(k)) continue;
      seenC.add(k);
      ordered.push(c);
    }
    const pick = ordered[0]; base.score = pick ? pick.score : 0;
    base.others = ordered.slice(1, 6).map(c => ({type:c.type, side:c.dir > 0 ? "buy" : "sell", state:c.state, where:c.where, status:c.setup ? c.setup.status : null, executionState:c.setup ? c.setup.executionState : c.state === "tapped" ? EXEC_STATUS.AWAITING_CONFIRM : c.state === "armed" ? EXEC_STATUS.POTENTIAL : EXEC_STATUS.INVALID, confirmationStatus:c.setup ? (c.setup.blocks.length ? "blocked" : c.setup.executionState === EXEC_STATUS.REVALIDATE ? "revalidation_required" : c.setup.executionState === EXEC_STATUS.WEAKENED ? "confirmation_weakened" : confirmStageOf(c.setup.status)) : c.state === "tapped" ? "pending_confirmation" : c.state === "armed" ? "potential_setup" : "invalidated", score:c.score, rr1:c.setup ? c.setup.rr1 : null, spreadR:c.setup ? c.setup.spreadR : null}));
    if (!pick) { base.status = STATUS.SCAN; base.executionState = EXEC_STATUS.NO_TRADE; base.confirmationStatus = "none"; base.next = `a ${TF_SAY[H.set]} zone, range or swept level to work from`; return base; }
    const side = pick.dir > 0 ? "buy" : "sell", tfT = TF_SAY[H.trg];
    base.id = `${sym}|${hz}|${pick.type}|${side}|${pick.state === "triggered" ? T.bars[pick.trig.i][0] : pick.key}`;
    base.steps[1].done = true; base.steps[2].done = pick.tapI >= 0 || pick.state === "triggered"; base.steps[3].done = pick.state === "triggered";
    const flip = pick.dir > 0 ? T.flipUp : T.flipDown, area = pick.lo === pick.hi ? f(pick.lo) : `${f(pick.lo)} to ${f(pick.hi)}`;
    if (pick.state === "dead") { base.status = STATUS.INVALID; base.executionState = EXEC_STATUS.INVALID; base.thesisState = "invalidated"; base.triggerState = "invalidated"; base.decision = "NO TRADE"; base.confirmationStatus = "invalidated"; base.next = "a new place to trade from"; base.plan = `The ${side} idea at the ${pick.where} (${area}) failed: a ${tfT} candle closed through it.`; return base; }
    if (pick.state === "armed") { base.status = STATUS.SETUP; base.executionState = EXEC_STATUS.POTENTIAL; base.thesisState = "developing"; base.triggerState = "armed"; base.decision = "WAIT"; base.confirmationStatus = "potential_setup"; base.candidate = {type:pick.type, side, where:pick.where, lo:pick.lo, hi:pick.hi};
      base.next = `price to reach ${area}`; base.plan = `If price comes to the ${pick.where} at ${area} and a ${tfT} candle then closes ${pick.dir > 0 ? "above" : "below"} its last swing, that is a ${H.say} ${side}.`; return base; }
    if (pick.state === "tapped") { base.status = STATUS.CONFIRM; base.executionState = EXEC_STATUS.AWAITING_CONFIRM; base.thesisState = "valid"; base.triggerState = "pending"; base.decision = "WAIT"; base.confirmationStatus = "pending_confirmation"; base.candidate = {type:pick.type, side, where:pick.where, lo:pick.lo, hi:pick.hi, trigger:flip};
      base.next = pick.waiting === "reclaim" ? `a ${tfT} close back ${pick.dir > 0 ? "above" : "below"} ${f(pick.lo)}` : flip != null ? `a ${tfT} close ${pick.dir > 0 ? "above" : "below"} ${f(flip)}` : `a new ${tfT} swing, then a close beyond it`;
      base.plan = `Price is at the ${pick.where} (${area}). I need ${base.next} before it is a ${side}.`; return base; }
    const s = pick.setup; base.setup = s; base.status = s.status; base.blocks = s.blocks;
    base.executionState = s.executionState; base.thesisState = s.thesisState; base.triggerState = s.triggerState;
    base.decision = s.executionState === EXEC_STATUS.READY ? (s.side === "buy" ? "BUY" : "SELL") : (s.executionState === EXEC_STATUS.REVALIDATE || s.executionState === EXEC_STATUS.WEAKENED || s.executionState === EXEC_STATUS.CONFIRMED_WAIT ? "WAIT" : "NO TRADE");
    base.confirmationStatus = s.blocks.length ? "blocked" : s.executionState === EXEC_STATUS.REVALIDATE ? "revalidation_required" : s.executionState === EXEC_STATUS.WEAKENED ? "confirmation_weakened" : confirmStageOf(s.status);
    base.steps[4].done = !s.blocks.length; base.steps[5].done = s.executionState === EXEC_STATUS.READY || (s.status === STATUS.NONE && s.live);
    const nb = (news || []).find(n => sym.includes(n.cur) && Math.abs(n.t - now) <= 1800); if (nb) s.against.push(`big ${nb.cur} news ${nb.t > now ? "in " + Math.max(1, Math.round((nb.t - now) / 60)) + " minutes" : Math.round((now - nb.t) / 60) + " minutes ago"}: ${nb.name}`);
    base.next = s.executionState === EXEC_STATUS.READY ? `enter no worse than ${f(s.entryMax)}`
      : (s.executionState === EXEC_STATUS.REVALIDATE || s.executionState === EXEC_STATUS.WEAKENED) && s.revalidation && s.revalidation.restoreConditions.length ? s.revalidation.restoreConditions[0]
      : s.executionState === EXEC_STATUS.EXPIRED ? "a fresh setup; this one expired"
      : s.status === STATUS.MISSED ? "the next setup; this one has gone"
      : s.status === STATUS.INVALID ? "a new place to trade from"
      : "nothing: this one is blocked";
    if (s.executionState !== EXEC_STATUS.READY) {
      const rev = s.adaptiveEntry && s.adaptiveEntry.revised ? s.adaptiveEntry.revised : null;
      base.conditionalEntry = rev ? {entry:rev.entry, stop:rev.stop, t1:rev.t1, netRR1:rev.netRR1, source:rev.source} : null;
      base.missingConfirmation = (s.revalidation && s.revalidation.restoreConditions && s.revalidation.restoreConditions.length) ? s.revalidation.restoreConditions[0] : base.next;
    } else {
      base.conditionalEntry = null;
      base.missingConfirmation = null;
    }
    return base; }

  /* entry, stop, targets and status of a triggered candidate. Levels use only bars up to the trigger bar, so they never drift. */
  function finalise(c, hz, R, ctx) { const {cfg, dg, px, spread, asOf, sym, evidence} = ctx, H = cfg.horizons[hz], T = R[H.trg], dir = c.dir, f = v => fmt(v, dg), side = dir > 0 ? "buy" : "sell";
    const tb = T.bars[c.trig.i], cut = tb[0] + TF_SEC[H.trg], Sx = asOf(H.set, cut) || R[H.set], Cx = asOf(H.ctx, cut) || R[H.ctx], Dx = hz === "swing" || hz === "position" ? Cx : (asOf("D1", cut) || R.D1);
    const entry = tb[4], wS = Sx.atrLast, structure = c.structure(), rawStopChart = structure - dir * cfg.stopBuf * wS, rawRiskChart = dir * (entry - rawStopChart);
    const minDist = Number.isFinite(wS) && wS > 0 ? (cfg.minStopATR || 0) * wS : 0;
    const stopChart = rawRiskChart > 0 && minDist > 0 && rawRiskChart < minDist ? entry - dir * minDist : rawStopChart;
    const riskChart = dir * (entry - stopChart), Rm = riskChart + spread;
    const stop = dir > 0 ? stopChart : stopChart + spread;                                  // a sell is stopped on the ask, so its order sits one spread higher
    const blocks = [], forIt = [], against = [], invalidIf = [];
    /* targets: the nearest things in the way, on the setup timeframe first, then the context timeframe */
    const lv = []; const push = (p, name) => { if (Number.isFinite(p) && dir * (p - entry) > 0.25 * riskChart) lv.push({p, name}); };
    for (const X of [Sx, Cx]) { if (!X) continue; const tag = TF_SAY[X.tf];
      for (const s of (dir > 0 ? X.liqH : X.liqL)) push(s.p, `${tag} swing ${dir > 0 ? "high" : "low"}`);
      for (const z of X.zones) if (!z.broken && z.kind === (dir > 0 ? "supply" : "demand")) push(dir > 0 ? z.lo : z.hi, `${tag} ${z.kind} zone`);
      for (const l of X.levels) push(l.p, `${tag} level touched ${l.n} times`); }
    if (c.type === "range") { lv.length = 0; push(c.mid, "middle of the range"); push(c.farEdge, "far side of the range"); }
    if (c.type === "breakout") push(c.measured, "measured move of the range");
    lv.sort((p, q) => dir * (p.p - q.p));
    const roomy = x => (dir * (x.p - entry) - spread) / Rm >= cfg.minRR;
    let t1 = (cfg.targetMode === "beyond" ? lv.find(roomy) : lv[0]) || null, fallback = false;
    if (c.type === "range" && t1 && (dir * (t1.p - entry) - spread) / Rm < cfg.minRR && lv[1]) t1 = lv[1];
    if (!t1) { t1 = {p:entry + dir * (cfg.fallbackRR * Rm + spread), name:"no structure in the way: twice the risk"}; fallback = true; }
    const far = lv.find(x => dir * (x.p - t1.p) > 0.5 * Rm), t2 = far || {p:t1.p + (t1.p - entry), name:"twice the first target"};
    const rr1 = (dir * (t1.p - entry) - spread) / Rm, rr2 = (dir * (t2.p - entry) - spread) / Rm;
    const want = dir > 0 ? "bull" : "bear", opp = dir > 0 ? "bear" : "bull", withContext = Cx.trend === want, withSetup = Sx.trend === want, withDaily = Dx ? Dx.trend === want : null, word = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    if (spread > 0 && riskChart < cfg.minStopSpread * spread) blocks.push({code:"SPREAD", text:`the stop is only ${r2(riskChart / spread)} spreads wide; under ${cfg.minStopSpread} the cost eats the trade`});
    const stopSetATR = Number.isFinite(wS) && wS > 0 ? r2(riskChart / wS) : null;
    if (Number.isFinite(wS) && wS > 0 && Number.isFinite(H.maxStopATR) && riskChart > H.maxStopATR * wS) {
      blocks.push({code:"WIDE_STOP", text:`the stop is ${stopSetATR} ${TF_SAY[H.set]} ATRs wide, above the ${H.maxStopATR} ATR limit for a ${H.say} trade`});
    }
    if (!(riskChart > 0)) blocks.push({code:"STOP", text:"the trigger closed beyond its own stop"});
    if (rr1 < cfg.minRR) blocks.push({code:"RR", text:`the first obstacle (${t1.name} at ${f(t1.p)}) is only ${r2(Math.max(rr1, 0))} times the risk away after costs`});
    /* contradictory setup guard: fighting both an active setup-timeframe trend AND opposing context trend with a weak (non-displacement) trigger candle is blocked */
    if (Cx.trend === opp && Sx.trend === opp && Sx.regime.trend === "trend" && !c.trig.br.disp) {
      blocks.push({code:"CONTRADICTION", text:`both the ${TF_SAY[H.ctx]} and ${TF_SAY[H.set]} are actively trending ${word(Sx.trend)} and the trigger lacked strong displacement`});
    }
    /* what happened since the trigger */
    let hitStop = false, hitT1 = false; for (let u = c.trig.i + 1; u < T.n && !hitStop && !hitT1; u++) { const b = T.bars[u]; if (dir > 0 ? b[3] <= stopChart : b[2] >= stopChart) hitStop = true; else if (dir > 0 ? b[2] >= t1.p : b[3] <= t1.p) hitT1 = true; }
    if (!hitStop && !hitT1) { if (dir > 0 ? px <= stopChart : px >= stopChart) hitStop = true; else if (dir > 0 ? px >= t1.p : px <= t1.p) hitT1 = true; }
    const ageBars = T.n - 1 - c.trig.i, moved = Rm > 0 ? dir * (px - entry) / Rm : 0, entryMax = entry + dir * cfg.chase * Rm;
    const status = hitStop ? STATUS.INVALID : hitT1 || ageBars > cfg.fresh || moved > cfg.chase ? STATUS.MISSED : blocks.length ? STATUS.NONE : STATUS.ENTRY;
    const live = status === STATUS.ENTRY || (status === STATUS.NONE && !hitStop && !hitT1 && ageBars <= cfg.fresh && moved <= cfg.chase);
    forIt.push(`${TF_SAY[H.trg]} candle closed ${dir > 0 ? "above" : "below"} ${f(c.trig.br.level)} (${c.trig.br.kind === "CHoCH" ? "change of character" : "break of structure"})`);
    forIt.push(c.type === "sweep" ? `price ran through ${c.level.name} at ${f(c.level.p)} and came straight back` : c.type === "pullback" ? `price came back to the ${c.where} ${f(c.lo)} to ${f(c.hi)} and held` : c.type === "breakout" ? `the range broke ${dir > 0 ? "up" : "down"} and the retest of ${f(dir > 0 ? c.box.hi : c.box.lo)} held` : c.type === "momentum" ? `momentum continued beyond ${f(c.br.level)} in the ${TF_SAY[H.set]} trend` : `price turned at the ${c.where}`);
    if (withContext) forIt.push(`the ${TF_SAY[H.ctx]} trend is ${word(Cx.trend)}, the same way`); else against.push(`the ${TF_SAY[H.ctx]} trend is ${word(Cx.trend)}, so this is a countertrend ${side}`);
    if (hz !== "swing" && hz !== "position" && withDaily != null) (withDaily ? forIt : against).push(`the daily trend is ${word(Dx.trend)}`);
    if (c.trig.br.disp) forIt.push("the confirming candle was a strong one"); if (spread > 0 && Rm > 0) (spread / Rm > 0.15 ? against : forIt).push(`the spread is ${Math.round(100 * spread / Rm)} percent of the risk`);
    const trigVolDiag = barVolumeDiag(T.bars, c.trig.i);
    const triggerVolume = trigVolDiag ? {value:trigVolDiag.last, ratio:trigVolDiag.ratio, state:trigVolDiag.state} : null;
    if (triggerVolume && triggerVolume.state === "expanding") forIt.push(`trigger candle volume expanded (${triggerVolume.ratio}x average)`);
    if (triggerVolume && triggerVolume.state === "thin") against.push(`trigger candle volume was thin (${triggerVolume.ratio}x average)`);
    if (fallback) against.push("there is no nearby level to aim at, so the target is a plain multiple of the risk"); if (Sx.regime.vol === "volatile") against.push(`${TF_SAY[H.set]} volatility is high`);
    invalidIf.push(`price ${dir > 0 ? "falls to" : "rises to"} ${f(stop)}`, `not at the first target within ${H.timeStop} ${TF_SAY[H.trg]} candles`);
    const evidenceKey = `${hz}|${c.type}|${withContext ? "with" : "counter"}`;
    const empirical = assessEvidence(resolveEvidence(evidence, sym, hz, c.type, withContext));
    const setupObj = {type:c.type, side, dir, horizon:hz, status, live, blocks, id:`${sym}|${hz}|${c.type}|${side}|${tb[0]}`,
      contextTf:H.ctx, setupTf:H.set, triggerTf:H.trg, withContext, withSetup, withDaily, trendFollowing:withContext, where:c.where, zone:{lo:c.lo, hi:c.hi},
      confirmedT:cut, triggerBarT:tb[0], ageBars, ageSec:Math.max(0, Math.round(ctx.now - cut)),
      entry, entryMax, stop, stopChart, t1:dir > 0 ? t1.p : t1.p + spread, t1Chart:t1.p, t1Name:t1.name, t2:dir > 0 ? t2.p : t2.p + spread, t2Chart:t2.p, t2Name:t2.name, fallbackTarget:fallback,
      risk:Rm, riskChart, stopSetATR, spread, spreadR:Rm > 0 ? r2(spread / Rm) : null, rr1:r2(rr1), rr2:r2(rr2), moved:r2(moved),
      timeStopBars:H.timeStop, expiresT:cut + H.timeStop * TF_SEC[H.trg], holdMin:H.hold, session:session(cut),
      regime:{setup:Sx.regime, context:Cx.regime}, strongTrigger:!!c.trig.br.disp, triggerKind:c.trig.br.kind, triggerLevel:c.trig.br.level,
      triggerVolume, evidenceKey, empirical, reasonsFor:forIt, against, invalidIf, historicalConfirmed:true, _hitStop:hitStop, _hitT1:hitT1, _trigI:c.trig.i};
    const rv = revalidateEntry(setupObj, R, {cfg, px, ask:ctx.ask, spread, now:ctx.now, dataAgeSec:ctx.dataAgeSec, dg});
    setupObj.revalidation = rv;
    setupObj.adaptiveEntry = rv.adaptiveEntry || null;
    setupObj.executionState = rv.executionState;
    setupObj.thesisState = rv.thesisState;
    setupObj.triggerState = rv.triggerState;
    setupObj.spreadTrgATR = rv.spreadTrgATR;
    setupObj.liveRR1 = rv.liveRR1;
    setupObj.execEntry = rv.execEntry;
    setupObj.evidenceProfile = evaluateEvidence(setupObj, R, ctx);
    if (setupObj.evidenceProfile && setupObj.evidenceProfile.disagreements.length) {
      for (const dmsg of setupObj.evidenceProfile.disagreements) {
        if (dmsg.startsWith("intermarket") && !setupObj.against.includes(dmsg)) setupObj.against.push(dmsg);
      }
    }
    if (rv.blocks && rv.blocks.length) {
      for (const b of rv.blocks) if (!setupObj.blocks.some(x => x.code === b.code)) setupObj.blocks.push(b);
    }
    if (rv.executionState === EXEC_STATUS.REVALIDATE || rv.executionState === EXEC_STATUS.WEAKENED) {
      setupObj.status = STATUS.CONFIRM;
      setupObj.live = false;
      for (const ct of rv.contradictions) if (!setupObj.against.includes(ct)) setupObj.against.push(ct);
    } else if (rv.executionState === EXEC_STATUS.EXPIRED) {
      setupObj.status = STATUS.MISSED;
      setupObj.live = false;
    } else if (rv.executionState === EXEC_STATUS.NO_TRADE && setupObj.status === STATUS.ENTRY) {
      setupObj.status = STATUS.NONE;
      setupObj.live = false;
    }
    return setupObj; }

  /* Centralized dynamic entry revalidation: separates historical confirmation from current execution readiness. */
  function revalidateEntry(setup, R, ctx) {
    ctx = ctx || {};
    const cfg = ctx.cfg || CFG, hz = setup.horizon, H = cfg.horizons[hz] || CFG.horizons.swing;
    const dg = ctx.dg == null ? 5 : ctx.dg, f = v => fmt(v, dg);
    const dir = setup.dir > 0 || setup.side === "buy" ? 1 : -1, want = dir > 0 ? "bull" : "bear", opp = dir > 0 ? "bear" : "bull";
    const px = Number.isFinite(ctx.px) ? ctx.px : setup.entry;
    const spread = Number.isFinite(ctx.spread) ? Math.max(0, ctx.spread) : (Number.isFinite(setup.spread) ? setup.spread : 0);
    const ask = Number.isFinite(ctx.ask) ? ctx.ask : px + spread;
    const now = Number.isFinite(ctx.now) ? ctx.now : setup.confirmedT;
    const T = R && R[H.trg], S = R && R[H.set], C = R && R[H.ctx];
    const blocks = [], contradictions = [], restoreConditions = [], invalidateConditions = [];
    const spreadTrgATR = spread > 0 && T && Number.isFinite(T.atrLast) && T.atrLast > 0 ? r2(spread / T.atrLast) : null;
    if (spreadTrgATR != null && Number.isFinite(H.maxSpreadTrgATR) && spreadTrgATR > H.maxSpreadTrgATR) {
      blocks.push({code:"SPREAD_VOL", text:`spread is ${Math.round(spreadTrgATR * 100)}% of ${TF_SAY[H.trg]} ATR (limit ${Math.round(H.maxSpreadTrgATR * 100)}%); execution cost dominates movement`});
    }
    // Live executable price & net R:R (avoid double-counting spread: ask for BUY, bid for SELL)
    const execEntry = dir > 0 ? ask : px;
    const liveRisk = dir > 0 ? (execEntry - setup.stopChart) : (setup.stop - execEntry);
    const liveReward = dir > 0 ? (setup.t1Chart - execEntry) : (execEntry - setup.t1);
    const liveRR1 = liveRisk > 0 ? r2(liveReward / liveRisk) : 0;

    const wrap = obj => { obj.adaptiveEntry = assessAdaptiveEntry(setup, obj, R, {cfg, px, ask, spread, dg}); return obj; };
    if (Number.isFinite(ctx.dataAgeSec) && ctx.dataAgeSec > H.staleSec) {
      blocks.push({code:"STALE", text:`price data is ${Math.round(ctx.dataAgeSec / 60)} minutes old (limit ${Math.round(H.staleSec / 60)}m)`});
      return wrap({ready:false, executionState:EXEC_STATUS.NO_TRADE, thesisState:"unknown", triggerState:"stale", spreadTrgATR, liveRR1, execEntry, blocks, contradictions:["market data is stale"], restoreConditions:["wait for fresh market data"], invalidateConditions:[`price reaches stop at ${f(setup.stop)}`]});
    }
    if (setup._hitStop || (dir > 0 ? px <= setup.stopChart : px >= setup.stop)) {
      return wrap({ready:false, executionState:EXEC_STATUS.INVALID, thesisState:"invalidated", triggerState:"invalidated", spreadTrgATR, liveRR1, execEntry, blocks, contradictions:["stop level reached"], restoreConditions:["wait for a new setup"], invalidateConditions:[`stop at ${f(setup.stop)} breached`]});
    }
    if (Number.isFinite(setup.expiresT) && now > setup.expiresT) {
      return wrap({ready:false, executionState:EXEC_STATUS.EXPIRED, thesisState:"expired", triggerState:"expired", spreadTrgATR, liveRR1, execEntry, blocks, contradictions:["setup time window expired"], restoreConditions:["wait for a fresh setup"], invalidateConditions:[]});
    }
    if (setup._hitT1 || (setup.ageBars != null && setup.ageBars > cfg.fresh) || (setup.moved != null && setup.moved > cfg.chase)) {
      return wrap({ready:false, executionState:EXEC_STATUS.MISSED, thesisState:"valid", triggerState:"missed", spreadTrgATR, liveRR1, execEntry, blocks, contradictions:["entry window passed or price ran away"], restoreConditions:["wait for a fresh pullback or new setup"], invalidateConditions:[`price reaches stop at ${f(setup.stop)}`]});
    }

    // Check confirmation integrity against original trigger level and strategy-relevant sub-timeframes
    const trigLvl = Number.isFinite(setup.triggerLevel) ? setup.triggerLevel : setup.entry;
    const wT = T && Number.isFinite(T.atrLast) && T.atrLast > 0 ? T.atrLast : 0;
    let closedBackThrough = false;
    if (T && Array.isArray(T.bars) && Number.isInteger(setup._trigI)) {
      for (let u = setup._trigI + 1; u < T.bars.length; u++) {
        const b = T.bars[u];
        if (dir > 0 ? b[4] < trigLvl : b[4] > trigLvl) { closedBackThrough = true; break; }
      }
    }
    const priceBackThrough = dir * (trigLvl - px) > 0.15 * wT;
    const adversePullback = Number.isFinite(setup.moved) && setup.moved < -0.20;
    const tInd = T && T.indicators;
    const trgContra = !!(T && (T.trend === opp || (tInd && tInd.diDir === opp && tInd.priceVsEma20 === (dir > 0 ? "below" : "above"))));
    const subMap = {swing:["M15", "M5"], position:["H1", "M15"], intraday:["M1"], scalp:[]};
    const subTfs = subMap[hz] || [];
    const oppSubs = [];
    for (const stf of subTfs) {
      const X = R && R[stf];
      if (!X) continue;
      const xInd = X.indicators;
      if (X.trend === opp || (xInd && xInd.diDir === opp && Number.isFinite(xInd.adx) && xInd.adx >= 20)) oppSubs.push(stf);
    }

    invalidateConditions.push(`price reaches stop at ${f(setup.stop)}`);
    if (closedBackThrough || priceBackThrough || (adversePullback && (trgContra || oppSubs.length >= 2))) {
      const parts = [];
      if (C && C.trend === want) parts.push(`${TF_TAG[H.ctx]} remains ${want === "bull" ? "bullish" : "bearish"}`);
      const againstList = [];
      if (trgContra) againstList.push(`${TF_TAG[H.trg]} structure/momentum`);
      if (oppSubs.length) againstList.push(`${oppSubs.join("/")} momentum`);
      contradictions.push(`${parts.length ? parts.join(", ") + " but " : ""}${againstList.length ? againstList.join(" and ") + " turned against the " + setup.side : "price moved back past the original confirmation level " + f(trigLvl)}`);
      restoreConditions.push(`fresh ${TF_SAY[H.trg]} close back ${dir > 0 ? "above" : "below"} ${f(trigLvl)} with compatible momentum`);
      return wrap({ready:false, executionState:EXEC_STATUS.REVALIDATE, thesisState:C && C.trend === want ? "intact_weakened" : "weakened", triggerState:"failed_confirmation", spreadTrgATR, liveRR1, execEntry, blocks, contradictions, restoreConditions, invalidateConditions});
    }
    if (trgContra && setup.ageBars >= 1) {
      contradictions.push(`${TF_TAG[H.trg]} momentum/EMA positioning weakened after the original confirmation`);
      restoreConditions.push(`renewed ${TF_SAY[H.trg]} ${want === "bull" ? "bullish" : "bearish"} momentum above/below EMA20`);
      return wrap({ready:false, executionState:EXEC_STATUS.WEAKENED, thesisState:C && C.trend === want ? "intact_weakened" : "weakened", triggerState:"historical_weakened", spreadTrgATR, liveRR1, execEntry, blocks, contradictions, restoreConditions, invalidateConditions});
    }
    if (blocks.length || (setup.blocks && setup.blocks.length)) {
      return wrap({ready:false, executionState:EXEC_STATUS.NO_TRADE, thesisState:"valid", triggerState:"blocked", spreadTrgATR, liveRR1, execEntry, blocks, contradictions, restoreConditions:[], invalidateConditions});
    }
    if (liveRR1 < cfg.minRR) {
      blocks.push({code:"RR", text:`net reward-to-risk at current executable price (${f(execEntry)}) is only ${liveRR1}R`});
      return wrap({ready:false, executionState:EXEC_STATUS.NO_TRADE, thesisState:"valid", triggerState:"blocked", spreadTrgATR, liveRR1, execEntry, blocks, contradictions:["net R:R at executable price dropped below minimum"], restoreConditions:[`better entry improving net R:R above ${cfg.minRR}R`], invalidateConditions});
    }
    const note = setup.moved < -0.02 ? ["normal pullback within valid confirmation"] : [];
    const baseRv = {ready:true, executionState:EXEC_STATUS.READY, thesisState:"valid", triggerState:"active", spreadTrgATR, liveRR1, execEntry, blocks:[], contradictions:note, restoreConditions:[], invalidateConditions};
    baseRv.adaptiveEntry = assessAdaptiveEntry(setup, baseRv, R, {cfg, px, ask, spread, dg});
    return baseRv;
  }

  /* Adaptive entry intelligence: compares original entry against current structure and distinguishes
     all 9 entry classifications without automatically chasing price or shifting stale entries. */
  function assessAdaptiveEntry(setup, rv, R, ctx) {
    ctx = ctx || {};
    const cfg = ctx.cfg || CFG, hz = setup.horizon, H = cfg.horizons[hz] || CFG.horizons.swing;
    const dg = ctx.dg == null ? 5 : ctx.dg, f = v => fmt(v, dg);
    const dir = setup.dir > 0 || setup.side === "buy" ? 1 : -1;
    const px = Number.isFinite(ctx.px) ? ctx.px : setup.entry;
    const spread = Number.isFinite(ctx.spread) ? Math.max(0, ctx.spread) : (Number.isFinite(setup.spread) ? setup.spread : 0);
    const S = R && R[H.set], T = R && R[H.trg];
    const wS = S && Number.isFinite(S.atrLast) && S.atrLast > 0 ? S.atrLast : 0;
    const wantZone = dir > 0 ? "demand" : "supply";
    const original = {entry:setup.entry, execEntry:rv.execEntry, stop:setup.stop, t1:setup.t1, liveRR1:rv.liveRR1, spreadR:setup.spreadR ?? null, spreadTrgATR:rv.spreadTrgATR ?? null};

    const findZoneCandidate = (requireNear) => {
      if (!S || !Array.isArray(S.zones)) return null;
      const zones = S.zones.filter(z => z && !z.broken && z.kind === wantZone);
      for (let i = zones.length - 1; i >= 0; i--) {
        const z = zones[i];
        const edge = dir > 0 ? z.hi : z.lo;
        const between = dir > 0 ? (edge > setup.stopChart && edge <= px) : (edge < setup.stop && edge >= px);
        const near = !requireNear || (wS > 0 ? (dir > 0 ? px <= z.hi + 0.3 * wS && px >= z.lo : px >= z.lo - 0.3 * wS && px <= z.hi) : between);
        if (!between || !near) continue;
        const riskC = dir > 0 ? (edge - setup.stopChart) : (setup.stop - edge);
        const rewC = dir > 0 ? (setup.t1Chart - edge - spread) : (edge - setup.t1 - spread);
        if (!(riskC > 0) || (wS > 0 && Number.isFinite(H.maxStopATR) && riskC > H.maxStopATR * wS)) continue;
        const netRR1 = r2(rewC / (riskC + spread));
        if (netRR1 < cfg.minRR) continue;
        return {
          conditional:true,
          entry:edge,
          stop:setup.stop,
          t1:setup.t1,
          netRR1,
          spreadR:r2(spread / (riskC + spread)),
          source:`${TF_SAY[H.set]} ${wantZone} zone`,
          requiresConfirmation:`fresh ${TF_SAY[H.trg]} close ${dir > 0 ? "above" : "below"} swing after retest of ${f(edge)}`,
        };
      }
      return null;
    };

    if (rv.executionState === EXEC_STATUS.INVALID) {
      return {classification:ENTRY_CLASS.SETUP_INVALIDATED, action:"CANCEL", original, revised:null, reason:`stop at ${f(setup.stop)} breached; do not move entry or widen stop`};
    }
    if (setup.type === "breakout" && (rv.executionState === EXEC_STATUS.REVALIDATE || rv.triggerState === "failed_confirmation")) {
      const rev = findZoneCandidate(true);
      return {classification:ENTRY_CLASS.FAILED_BREAKOUT, action:"AWAIT_CONFIRMATION", original, revised:rev, reason:`breakout lost its trigger level ${f(setup.triggerLevel ?? setup.entry)}; await renewed confirmation before entering`};
    }
    if (rv.executionState === EXEC_STATUS.MISSED || rv.executionState === EXEC_STATUS.EXPIRED) {
      const chasing = !setup._hitT1 && rv.executionState === EXEC_STATUS.MISSED && Number.isFinite(setup.moved) && setup.moved > cfg.chase && (setup.ageBars == null || setup.ageBars <= cfg.fresh);
      const rev = findZoneCandidate(false);
      if (chasing) {
        return {classification:ENTRY_CLASS.PRICE_CHASING, action:rev ? "AWAIT_CONFIRMATION" : "CANCEL", original, revised:rev, reason:rev ? `price ran ${r2(setup.moved)}R past entry; do not chase — wait for a conditional pullback to ${f(rev.entry)} (${rev.netRR1}R)` : `price ran ${r2(setup.moved)}R past entry with no valid retest zone; do not chase`};
      }
      return {classification:ENTRY_CLASS.ENTRY_MISSED, action:rev ? "AWAIT_CONFIRMATION" : "CANCEL", original, revised:rev, reason:rev ? `original entry window expired; conditional re-entry only if price retests ${rev.source} at ${f(rev.entry)}` : `original entry window expired; wait for a new setup`};
    }
    if (rv.executionState === EXEC_STATUS.REVALIDATE || rv.executionState === EXEC_STATUS.WEAKENED) {
      const rev = findZoneCandidate(true);
      if (rev) {
        return {classification:ENTRY_CLASS.BETTER_DEVELOPING, action:"REVISE_CONDITIONAL", original, revised:rev, reason:`original entry requires revalidation; conditional entry developing at ${rev.source} (${f(rev.entry)}, ${rev.netRR1}R vs original ${rv.liveRR1}R)`};
      }
      return {classification:ENTRY_CLASS.AWAITING_RECONFIRM, action:"AWAIT_CONFIRMATION", original, revised:null, reason:`original confirmation weakened; keep entry paused until ${rv.restoreConditions[0] || "fresh trigger confirmation"}`};
    }
    if (rv.ready === true) {
      const hasSweep = setup.type === "sweep" && ((T && T.sweeps && T.sweeps.length > 0) || (S && S.sweeps && S.sweeps.length > 0));
      if (hasSweep) return {classification:ENTRY_CLASS.SWEEP_RECOVERY, action:"KEEP_ORIGINAL", original, revised:null, reason:`liquidity sweep recovered with active trigger confirmation; original entry remains valid`};
      if (setup.type === "breakout") return {classification:ENTRY_CLASS.BREAKOUT_RETEST, action:"KEEP_ORIGINAL", original, revised:null, reason:`breakout and retest confirmed with compatible momentum; original entry remains valid`};
      if (Number.isFinite(setup.moved) && setup.moved < -0.02) return {classification:ENTRY_CLASS.NORMAL_PULLBACK, action:"KEEP_ORIGINAL", original, revised:null, reason:`normal pullback within intact confirmation; original entry remains valid`};
      return {classification:ENTRY_CLASS.ORIGINAL_VALID, action:"KEEP_ORIGINAL", original, revised:null, reason:`current price, momentum, spread, and net R:R support the original entry`};
    }
    return {classification:ENTRY_CLASS.AWAITING_RECONFIRM, action:"AWAIT_CONFIRMATION", original, revised:null, reason:`entry blocked by current conditions; wait before acting`};
  }

  /* Compare a manually or adaptively revised entry against the original setup, checking structural backing,
     executable net R:R after spread, preliminary LTF-only recovery, and premature resting limit-order fill risk. */
  function compareEntryRevision(originalSetup, revisedEntry, R, ctx) {
    ctx = ctx || {};
    const cfg = ctx.cfg || CFG, hz = originalSetup.horizon, H = cfg.horizons[hz] || CFG.horizons.swing;
    const dg = ctx.dg == null ? 5 : ctx.dg, f = v => fmt(v, dg);
    const dir = originalSetup.dir > 0 || originalSetup.side === "buy" ? 1 : -1;
    const want = dir > 0 ? "bull" : "bear", opp = dir > 0 ? "bear" : "bull";
    const spread = Number.isFinite(ctx.spread) ? Math.max(0, ctx.spread) : (Number.isFinite(originalSetup.spread) ? originalSetup.spread : 0);
    const S = R && R[H.set], T = R && R[H.trg];
    const wS = S && Number.isFinite(S.atrLast) && S.atrLast > 0 ? S.atrLast : null;
    const origRiskC = dir * (originalSetup.entry - originalSetup.stopChart);
    const revRiskC = dir * (revisedEntry - originalSetup.stopChart);
    const origNetRR1 = origRiskC + spread > 0 ? r2((dir * (originalSetup.t1Chart - originalSetup.entry) - spread) / (origRiskC + spread)) : 0;
    const revNetRR1 = revRiskC + spread > 0 ? r2((dir * (originalSetup.t1Chart - revisedEntry) - spread) / (revRiskC + spread)) : 0;
    const revSetup = {...originalSetup, entry:revisedEntry, riskChart:revRiskC, risk:revRiskC + spread, rr1:revNetRR1};
    const rvOrig = revalidateEntry(originalSetup, R, ctx);
    const rvRev = revalidateEntry(revSetup, R, ctx);
    const stopSetupATR = wS ? r2(revRiskC / wS) : null;
    const wantZone = dir > 0 ? "demand" : "supply";
    const structuralBacking = Boolean(S && Array.isArray(S.zones) && S.zones.some(z => z && !z.broken && z.kind === wantZone && revisedEntry >= z.lo && revisedEntry <= z.hi));
    const priceWorse = dir * (revisedEntry - originalSetup.entry) > 0;
    const entryDelta = Math.round((revisedEntry - originalSetup.entry) * 1e5) / 1e5;
    const ltfBull = ["M15", "M5", "M1"].some(tf => { const X = R && R[tf]; return X && (X.trend === want || (X.indicators && X.indicators.diDir === want && X.indicators.adx >= 20)); });
    const trgOpposing = Boolean(T && (T.trend === opp || (T.indicators && T.indicators.diDir === opp)));
    const preliminaryLtfOnly = (hz === "swing" || hz === "position") && ltfBull && trgOpposing;
    const isLimit = ctx.orderType === "limit";
    const prematureFillRisk = isLimit && !rvRev.ready;
    const prematureFillWarning = prematureFillRisk
      ? `a resting ${originalSetup.side} limit at ${f(revisedEntry)} can execute before ${TF_SAY[H.trg]} confirmation returns, filling into ongoing opposing pressure`
      : null;

    let verdict = "IMPROVED_PENDING_CONFIRM";
    let summary = "";
    if (rvRev.executionState === EXEC_STATUS.INVALID || !(revRiskC > 0)) {
      verdict = "INVALID";
      summary = `revised entry ${f(revisedEntry)} is invalid relative to stop ${f(originalSetup.stop)}`;
    } else if (rvRev.ready && structuralBacking) {
      verdict = "BETTER_STRUCTURAL";
      summary = `revised entry ${f(revisedEntry)} sits inside an unbroken ${TF_SAY[H.set]} ${wantZone} zone with active ${TF_SAY[H.trg]} confirmation`;
    } else if (priceWorse && !rvRev.ready && !structuralBacking) {
      verdict = rvRev.adaptiveEntry && rvRev.adaptiveEntry.classification === ENTRY_CLASS.PRICE_CHASING ? "WORSE_CHASING" : "WORSE_UNCONFIRMED";
      summary = `revised entry ${f(revisedEntry)} pays a worse price than ${f(originalSetup.entry)} (net ${revNetRR1}R vs ${origNetRR1}R) without fresh ${TF_SAY[H.trg]} confirmation or ${TF_SAY[H.set]} zone backing`;
    } else {
      verdict = "IMPROVED_PENDING_CONFIRM";
      summary = `revised entry ${f(revisedEntry)} awaits ${TF_SAY[H.trg]} confirmation before execution`;
    }
    return {
      verdict,
      summary,
      entryDelta,
      priceWorse,
      structuralBacking,
      origNetRR1,
      revNetRR1,
      origRiskChart:Math.round(origRiskC * 1e5) / 1e5,
      revRiskChart:Math.round(revRiskC * 1e5) / 1e5,
      stopSetupATR,
      preliminaryLtfOnly,
      prematureFillRisk,
      prematureFillWarning,
      originalRevalidation:rvOrig,
      revisedRevalidation:rvRev,
    };
  }

  const session = t => { const h = new Date(t * 1000).getUTCHours(); return h < 7 ? "Asia" : h < 12 ? "London" : h < 16 ? "Overlap" : h < 21 ? "New York" : "Late"; };

  function compareHorizons(horizons, dailyTrend) {
    const hzList = Object.keys(horizons), LOWER = new Set(["scalp", "intraday"]), HIGHER = new Set(["swing", "position"]);
    const stageScore = o => ({[STATUS.ENTRY]:500, [STATUS.CONFIRM]:350, [STATUS.SETUP]:220, [STATUS.NONE]:o.setup ? 120 : 0, [STATUS.MISSED]:40, [STATUS.INVALID]:30, [STATUS.SCAN]:10}[o.status] || 0);
    const ranked = hzList.map(hz => {
      const o = horizons[hz], s = o.setup, side = s ? s.side : o.candidate ? o.candidate.side : null, type = s ? s.type : o.candidate ? o.candidate.type : null;
      const emp = s && s.empirical ? s.empirical : null;
      const execSt = o.executionState || EXEC_STATUS.NO_TRADE;
      const q = stageScore(o) + (o.score ? o.score * 0.1 : 0) + (s && s.withDaily ? 10 : 0) - (s && s.spreadR ? s.spreadR * 20 : 0);
      return {horizon:hz, status:o.status, executionState:execSt, decision:o.decision || "NO TRADE", confirmationStatus:o.confirmationStatus || confirmStageOf(o.status), actionable:execSt === EXEC_STATUS.READY && !!s && !s.blocks.length,
        side, type, score:r2(q), evidenceScore:s && s.evidenceProfile ? s.evidenceProfile.composite : null, conditionalEntry:o.conditionalEntry || null, missingConfirmation:o.missingConfirmation || null, rr1:s ? s.rr1 : null, liveRR1:s ? s.liveRR1 : null, spreadR:s ? s.spreadR : null, spreadTrgATR:s ? s.spreadTrgATR : null, withDaily:s ? s.withDaily : null, withContext:s ? s.withContext : null,
        strongTrigger:s ? s.strongTrigger : false, empiricalTier:emp ? emp.tier : null, empiricalNote:emp ? emp.note : null,
        blockCodes:(o.blocks || []).map(b => b.code)};
    }).sort((a, b) => b.score - a.score);
    const best = ranked[0], runner = ranked[1];
    const bestExecutable = ranked.find(x => x.executionState === EXEC_STATUS.READY && x.actionable) || null;
    const devStates = new Set([EXEC_STATUS.CONFIRMED_WAIT, EXEC_STATUS.AWAITING_CONFIRM, EXEC_STATUS.REVALIDATE, EXEC_STATUS.WEAKENED, EXEC_STATUS.POTENTIAL]);
    const bestDeveloping = ranked.find(x => devStates.has(x.executionState)) || null;
    const conflicts = [];
    const active = ranked.filter(x => x.side && stageScore(horizons[x.horizon]) >= 220);
    const buys = active.filter(x => x.side === "buy"), sells = active.filter(x => x.side === "sell");
    if (buys.length && sells.length) {
      const lowSide = active.filter(x => LOWER.has(x.horizon)), highSide = active.filter(x => HIGHER.has(x.horizon));
      if (lowSide.length && highSide.length && lowSide[0].side !== highSide[0].side) {
        conflicts.push(`lower-timeframe ${lowSide.map(x => x.horizon).join("/")} (${lowSide[0].side}) conflicts with higher-timeframe ${highSide.map(x => x.horizon).join("/")} (${highSide[0].side})`);
      } else {
        conflicts.push(`${buys.map(x => x.horizon).join("/")} lean buy while ${sells.map(x => x.horizon).join("/")} lean sell`);
      }
    }
    if (best.side && dailyTrend && ((best.side === "buy" && dailyTrend === "bear") || (best.side === "sell" && dailyTrend === "bull"))) {
      conflicts.push(`${best.horizon} ${best.side} runs against the daily ${dailyTrend === "bull" ? "up" : "down"} trend`);
    }
    const bestO = horizons[best.horizon], bestS = bestO && bestO.setup;
    if (bestS && bestS.revalidation && bestS.revalidation.contradictions && bestS.revalidation.contradictions.length && (best.executionState === EXEC_STATUS.REVALIDATE || best.executionState === EXEC_STATUS.WEAKENED)) {
      conflicts.push(bestS.revalidation.contradictions[0]);
    }
    if (bestO && bestO.others && bestO.others.length && best.side) {
      const oppAlt = bestO.others.find(x => x.side !== best.side && x.state !== "dead");
      if (oppAlt) conflicts.push(`on ${best.horizon}, ${best.type} ${best.side} competes with ${oppAlt.type} ${oppAlt.side}`);
    }
    const actionable = best.actionable;
    let preferredReason = "";
    const vsRunner = () => {
      if (!runner || !runner.side || stageScore(horizons[runner.horizon]) < 120) return "";
      const reasons = [];
      if (stageScore(horizons[best.horizon]) > stageScore(horizons[runner.horizon])) reasons.push(`further along (${best.executionState.toLowerCase()} vs ${runner.executionState.toLowerCase()})`);
      if (best.withDaily && !runner.withDaily) reasons.push("aligned with the daily trend");
      if (best.rr1 != null && runner.rr1 != null && best.rr1 > runner.rr1 + 0.15) reasons.push(`higher reward-to-risk (${best.rr1}R vs ${runner.rr1}R)`);
      if (best.spreadR != null && runner.spreadR != null && best.spreadR + 0.03 < runner.spreadR) reasons.push("lower spread drag");
      if (best.empiricalTier === "validated" && runner.empiricalTier !== "validated") reasons.push("stronger out-of-sample record");
      else if (best.empiricalTier !== "rejected" && runner.empiricalTier === "rejected") reasons.push(`${runner.horizon} was rejected in walk-forward testing`);
      return reasons.length ? ` over ${runner.horizon} (${reasons.join(", ")})` : ` over ${runner.horizon}`;
    };
    if (actionable) {
      preferredReason = `${best.horizon} (${best.type || "setup"} ${best.side}) is ready to execute on paper${vsRunner()}.`;
    } else if (best.executionState === EXEC_STATUS.REVALIDATE) {
      preferredReason = `${best.horizon} (${best.type || "setup"} ${best.side}) was previously confirmed, but requires revalidation — not ready to execute.`;
    } else if (best.executionState === EXEC_STATUS.WEAKENED) {
      preferredReason = `${best.horizon} (${best.type || "setup"} ${best.side}) has weakened confirmation — wait for renewed momentum.`;
    } else if (best.status === STATUS.CONFIRM) {
      preferredReason = `${best.horizon} (${best.type || "setup"} ${best.side}) ranks highest${vsRunner()}, but is still awaiting candle confirmation — not an actionable entry.`;
    } else if (best.status === STATUS.SETUP) {
      preferredReason = `${best.horizon} (${best.type || "setup"} ${best.side}) is a potential setup awaiting price reach${vsRunner()} — no entry is confirmed.`;
    } else if (best.status === STATUS.NONE && bestS && bestS.blocks.length) {
      preferredReason = `No trade qualifies: ${best.horizon} (${best.type || "setup"} ${best.side}) triggered but is blocked (${bestS.blocks.map(b => b.code.toLowerCase()).join(", ")}).`;
    } else {
      preferredReason = "No confirmed or pending setup qualifies across any horizon right now.";
    }
    return {preferredHorizon:best.horizon, actionable, bestExecutable, bestDeveloping, preferredReason, conflicts, rankedHorizons:ranked}; }

  /* ---- the whole read ---- */
  function read(sym, frames, opts) { opts = opts || {}; const cfg = opts.config || CFG, cache = opts.cache || null, closedOnly = opts.closedOnly === true, R = {}, developing = {};
    const closedTo = (tf, cut) => { const fr = frames[tf]; if (!fr || fr.length < (closedOnly ? 1 : 2)) return null; let j = closedOnly ? fr.length - 1 : fr.length - 2;
      if (cut != null) { const sec = TF_SEC[tf]; while (j >= 0 && fr[j][0] + sec > cut) j--; } if (j + 1 < cfg.minBars) return null;
      const from = Math.max(0, j + 1 - cfg.win[tf]), key = tf + "|" + fr[j][0] + "|" + (j + 1 - from) + "|" + cfg.id; if (cache && cache.has(key)) return cache.get(key);
      const out = scan(fr.slice(from, j + 1), tf, cfg); if (cache) { cache.set(key, out); if (cache.size > 400) cache.delete(cache.keys().next().value); } return out; };
    for (const tf of TFS) {
      R[tf] = closedTo(tf, null);
      if (!closedOnly && frames[tf] && frames[tf].length >= 2) {
        const dev = frames[tf][frames[tf].length - 1];
        const aLast = R[tf] && Number.isFinite(R[tf].atrLast) && R[tf].atrLast > 0 ? R[tf].atrLast : null;
        developing[tf] = {provisional:true, t:dev[0], o:dev[1], h:dev[2], l:dev[3], c:dev[4], dir:dev[4] > dev[1] ? "bull" : dev[4] < dev[1] ? "bear" : "doji", bodyATR:aLast ? r2(Math.abs(dev[4] - dev[1]) / aLast) : null};
      }
    }
    const low = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"].find(tf => frames[tf] && frames[tf].length), lf = low ? frames[low] : null;
    const px = Number.isFinite(opts.bid) ? opts.bid : lf ? lf[lf.length - 1][4] : NaN, now = Number.isFinite(opts.now) ? opts.now : Math.floor(Date.now() / 1000), dg = opts.digits == null ? 5 : opts.digits;
    const spread = Number.isFinite(opts.spread) ? Math.max(0, opts.spread) : Number.isFinite(opts.ask) && Number.isFinite(opts.bid) ? Math.max(0, opts.ask - opts.bid) : Math.max(0, opts.typicalSpread || 0);
    const ask = Number.isFinite(opts.ask) ? opts.ask : (Number.isFinite(px) && spread > 0 ? px + spread : null);
    const spreadKnown = Number.isFinite(opts.spread) || (Number.isFinite(opts.ask) && Number.isFinite(opts.bid));
    const dataAgeSec = Number.isFinite(opts.dataAgeSec) ? opts.dataAgeSec : undefined;
    const ctx = {cfg, sym, dg, px, ask, now, spread, dataAgeSec, frames, news:opts.news || [], newsRead:opts.newsRead || null, intermarket:opts.intermarket || null, journalStats:opts.journalStats || null, evidence:opts.evidence || null, asOf:(tf, cut) => closedTo(tf, cut)};
    const horizons = {}; for (const hz in cfg.horizons) horizons[hz] = opportunity(hz, R, ctx);
    const D = R.D1, lastBreak = D && D.breaks.length ? D.breaks[D.breaks.length - 1] : null;
    const comparison = compareHorizons(horizons, D ? D.trend : null), auto = comparison.preferredHorizon;
    const imLib = opts.intermarket ? resolveIntermarketLib() : null;
    const intermarket = opts.intermarket ? {
      dxy: opts.intermarket.dxy || null,
      strongest: opts.intermarket.strength ? opts.intermarket.strength.strongest : null,
      weakest: opts.intermarket.strength ? opts.intermarket.strength.weakest : null,
      ranked: opts.intermarket.strength && Array.isArray(opts.intermarket.strength.ranked) ? opts.intermarket.strength.ranked.slice(0, 8) : [],
      pairBuy: imLib && opts.intermarket.strength ? imLib.pairStrengthAlignment(sym, 1, opts.intermarket.strength) : null,
      dxyBuy: imLib && opts.intermarket.dxy ? imLib.dxyAlignment(sym, 1, opts.intermarket.dxy) : null,
      correlations: opts.intermarket.correlations || null,
      pairsUsed: opts.intermarket.pairsUsed || [],
    } : null;
    return {version:VERSION, config:cfg.id, symbol:sym, digits:dg, price:px, quote:{bid:px, ask, spread, spreadKnown}, spread, spreadKnown, now, tf:R, developing, horizons, auto, comparison, intermarket,
      daily:{trend:D ? D.trend : null, level:lastBreak ? lastBreak.level : null, since:lastBreak ? lastBreak.t : null, kind:lastBreak ? lastBreak.kind : null}}; }

  /* ---- what to draw on one timeframe tab: only that timeframe's own structure ---- */
  function overlay(read, tf) { const S = read.tf[tf]; if (!S) return {swings:[], breaks:[], sweeps:[], zones:[], levels:[], box:null, notes:[]};
    const box = S.box && (S.box.endI == null || S.n - 1 - S.box.endI <= 12) ? {t0:S.box.startT, t1:S.box.endI == null ? null : S.bars[S.box.endI][0], hi:S.box.hi, lo:S.box.lo, out:S.box.out} : null;
    return {swings:S.swings.slice(-8).map(s => ({t:s.t, price:s.p, kind:s.kind, label:s.label})),
      breaks:S.breaks.slice(-3).map(x => ({t:x.t, from:x.swingT, price:x.level, dir:x.dir, kind:x.kind})),
      sweeps:S.sweeps.slice(-2).filter(x => S.n - 1 - x.i <= 40).map(x => ({t:x.t, price:x.level, extreme:x.extreme, side:x.side})),
      zones:S.zones.filter(z => !z.broken).slice(-2).map(z => ({lo:z.lo, hi:z.hi, kind:z.kind, time:z.t, label:`${TF_SAY[tf]} ${z.kind}`, taps:z.taps})),
      levels:S.levels.slice().sort((p, q) => Math.abs(p.p - read.price) - Math.abs(q.p - read.price)).slice(0, 4).map(l => ({price:l.p, touches:l.n})), box,
      notes:[`${TF_SAY[tf]} trend: ${S.trend === "bull" ? "up" : S.trend === "bear" ? "down" : "unclear"}`, S.regime.trend ? `moving in a ${S.regime.trend === "trend" ? "trend" : S.regime.trend === "range" ? "range" : "mixed way"}, volatility ${S.regime.vol || "unknown"}` : ""].filter(Boolean)}; }

  /* ---- plain spoken sentences for one horizon ---- */
  function say(read, hz, name) { const o = read.horizons[hz], dg = read.digits, f = v => fmt(v, dg), nm = name || read.symbol, H = CFG.horizons[hz], lines = [], w = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    lines.push(`On the daily, ${nm} is ${read.daily.trend ? "trending " + w(read.daily.trend) : "without a clear trend"}${read.daily.level != null ? ` since the break at ${f(read.daily.level)}` : ""}.`);
    if (o.trend) lines.push(`For the ${H.say} read I use the ${TF_SAY[H.ctx]}, which is ${w(o.trend.context)}, the ${TF_SAY[H.set]}, which is ${w(o.trend.setup)}, and the ${TF_SAY[H.trg]} for the entry.`);
    const s = o.setup;
    if (o.status === STATUS.SCAN) lines.push(`Nothing to work from on the ${H.say} yet. I am scanning for ${o.next}.`);
    else if (o.status === STATUS.SETUP || o.status === STATUS.CONFIRM || (o.status === STATUS.INVALID && !s)) lines.push(o.plan);
    else if (o.blocks.length && !s) lines.push(`No ${H.say} read: ${o.blocks[0].text}.`);
    else if (s) { lines.push(`${s.status === STATUS.ENTRY ? "Entry confirmed" : s.status === STATUS.MISSED ? "Entry missed" : s.status === STATUS.INVALID ? "Setup invalidated" : "No trade"}: a ${H.say} ${s.side}${s.trendFollowing ? " with the trend" : ", against the " + TF_SAY[H.ctx] + " trend"}, from the ${s.where}.`);
      lines.push(`Entry ${f(s.entry)}, stop loss ${f(s.stop)}, first target ${f(s.t1)}, which is ${s.rr1} times the risk after the spread, second target ${f(s.t2)}.`);
      if (s.status === STATUS.ENTRY) lines.push(`It is good only up to ${f(s.entryMax)}. Past that, leave it.`);
      else if (s.status === STATUS.MISSED) lines.push("Price has already moved on or too much time has passed, so I do not chase it.");
      else if (s.status === STATUS.INVALID) lines.push("Price reached the stop level, so that idea is finished.");
      else lines.push(`I block it because ${s.blocks.map(b => b.text).join(", and ")}.`);
      if (s.against.length && s.status === STATUS.ENTRY) lines.push(`Against it: ${s.against.slice(0, 2).join("; ")}.`); }
    if (read.comparison) {
      if (hz === read.auto) {
        if (read.comparison.conflicts.length) lines.push(`Conflict check: ${read.comparison.conflicts[0]}.`);
        if (read.comparison.preferredReason && s && s.status === STATUS.ENTRY) lines.push(read.comparison.preferredReason);
      } else {
        const hzConflict = read.comparison.conflicts.find(c => c.includes(hz)) || (s && s.withDaily === false && read.daily.trend ? `${hz} ${s.side} runs against the daily ${w(read.daily.trend)} trend` : null);
        if (hzConflict) lines.push(`Conflict check: ${hzConflict}.`);
        if (read.comparison.preferredReason) lines.push(`Across horizons: ${read.comparison.preferredReason}`);
      }
    }
    return lines.filter(Boolean); }

  /* Compare two KEngine.read() snapshots to report meaningful market changes without mutating either read. */
  function reassess(prevRead, nextRead) {
    if (!prevRead || !nextRead || prevRead.symbol !== nextRead.symbol || !prevRead.horizons || !nextRead.horizons) {
      return {changed:false, changes:[], headline:null};
    }
    const w = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    const changes = [];
    if (nextRead.daily && prevRead.daily && prevRead.daily.trend !== nextRead.daily.trend && nextRead.daily.trend != null) {
      changes.push({kind:"daily_trend", horizon:null, from:prevRead.daily.trend, to:nextRead.daily.trend,
        summary:`daily bias shifted from ${w(prevRead.daily.trend)} to ${w(nextRead.daily.trend)}`});
    }
    const sideOf = o => o && o.setup ? o.setup.side : o && o.candidate ? o.candidate.side : null;
    const activeSt = s => s === STATUS.SETUP || s === STATUS.CONFIRM || s === STATUS.ENTRY;
    for (const hz of Object.keys(nextRead.horizons)) {
      const p = prevRead.horizons[hz], n = nextRead.horizons[hz];
      if (!p || !n) continue;
      if (p.status !== n.status) {
        changes.push({kind:"status_change", horizon:hz, from:p.status, to:n.status,
          summary:`${hz} moved from ${p.status.toLowerCase()} to ${n.status.toLowerCase()}`});
      }
      const pSide = sideOf(p), nSide = sideOf(n);
      if (pSide && nSide && pSide !== nSide && activeSt(p.status) && activeSt(n.status)) {
        changes.push({kind:"side_flip", horizon:hz, from:pSide, to:nSide,
          summary:`${hz} flipped bias from ${pSide} to ${nSide}`});
      }
      if (p.setup && n.setup) {
        const pb = (p.setup.blocks || []).map(b => b.code).sort().join(",");
        const nb = (n.setup.blocks || []).map(b => b.code).sort().join(",");
        if (pb !== nb) {
          changes.push({kind:"block_change", horizon:hz, from:pb || "none", to:nb || "none",
            summary:`${hz} blocks changed (${pb || "none"} to ${nb || "none"})`});
        }
      }
    }
    if (prevRead.auto !== nextRead.auto && nextRead.auto) {
      changes.push({kind:"preferred_horizon", horizon:nextRead.auto, from:prevRead.auto, to:nextRead.auto,
        summary:`top ranked horizon shifted from ${prevRead.auto} to ${nextRead.auto}`});
    }
    const pConf = (prevRead.comparison && prevRead.comparison.conflicts) || [];
    const nConf = (nextRead.comparison && nextRead.comparison.conflicts) || [];
    if (pConf.join("|") !== nConf.join("|")) {
      const summary = nConf.length ? `new cross-horizon conflict: ${nConf[0]}` : "previous cross-horizon conflicts cleared";
      changes.push({kind:"conflict_change", horizon:null, from:pConf.length, to:nConf.length, summary});
    }
    const prio = c => c.to === STATUS.ENTRY ? 0 : c.to === STATUS.INVALID ? 1 : c.kind === "daily_trend" ? 2 : c.kind === "side_flip" ? 3 : c.kind === "status_change" ? 4 : c.kind === "preferred_horizon" ? 5 : 6;
    const top = changes.slice().sort((a, b) => prio(a) - prio(b))[0] || null;
    return {changed:changes.length > 0, changes, headline:top ? `Reassessed: ${top.summary}.` : null};
  }

  return {VERSION, CFG, STATUS, EXEC_STATUS, ENTRY_CLASS, EVIDENCE_WEIGHTS, TF_SEC, TF_SAY, TF_TAG, TFS, read, scan, events, overlay, say, reassess, revalidateEntry, assessAdaptiveEntry, compareEntryRevision, evaluateEvidence, atr, pivots, session, fmt, assessEvidence, resolveEvidence};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KEngine;
