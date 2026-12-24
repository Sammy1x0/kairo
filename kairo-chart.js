/* Kairo Chart Engine (V3): reusable, multi-instance interactive candlestick renderer with
   strictly causal FVG, Order Block, EMA20/50, Head & Shoulders, S/R, Zone, BOS/CHoCH, Sweep,
   and Trade Plan annotations — plus inline chat chart cards and structured intent parsing.
   Zero innerHTML sinks. Never fabricates price coordinates. */
"use strict";
const KChart = (() => {
  const fin = Number.isFinite;
  const DEFAULT_LAYERS = Object.freeze({
    sr: true, zones: true, swings: true, breaks: true, sweeps: true,
    fvg: false, ob: false, ema: true, patterns: true, tradePlan: true, trendline: false,
  });
  const TF_SEC = Object.freeze({ D1: 86400, H4: 14400, H1: 3600, M30: 1800, M15: 900, M5: 300, M1: 60 });
  function validateTfInterval(bars, expectedTf) {
    const exp = TF_SEC[expectedTf];
    if (!exp || !Array.isArray(bars) || bars.length < 3) return { ok: true, expectedTf, detectedTf: expectedTf || null, medianSec: null };
    const diffs = [];
    for (let i = 1; i < Math.min(bars.length, 40); i++) {
      const d = bars[i][0] - bars[i - 1][0];
      if (d > 0) diffs.push(d);
    }
    if (!diffs.length) return { ok: true, expectedTf, detectedTf: expectedTf, medianSec: null };
    diffs.sort((a, b) => a - b);
    const med = diffs[diffs.length >> 1];
    // Allow weekend/session gaps for D1/H4 but catch M5/M15 mislabeled as H4/H1
    const ok = med >= exp * 0.7 && med <= exp * 2.5;
    let detectedTf = expectedTf;
    if (!ok) {
      let best = Infinity;
      for (const [k, s] of Object.entries(TF_SEC)) {
        const diff = Math.abs(s - med);
        if (diff < best) { best = diff; detectedTf = k; }
      }
    }
    return { ok, expectedTf, detectedTf, medianSec: med };
  }

  const SYM_ALIASES = Object.freeze({
    XAUUSD: ["xauusd", "gold", "xau"],
    BTCUSD: ["btcusd", "bitcoin", "btc"],
    EURUSD: ["eurusd", "euro dollar", "eur usd", "euro", "eur/usd"],
    GBPUSD: ["gbpusd", "pound dollar", "gbp usd", "pound", "cable", "gbp/usd"],
    USDJPY: ["usdjpy", "dollar yen", "usd jpy", "usd/jpy"],
    AUDUSD: ["audusd", "aussie dollar", "aud usd", "aussie", "aud/usd"],
    NZDUSD: ["nzdusd", "kiwi dollar", "nzd usd", "kiwi", "nzd/usd"],
    USDCAD: ["usdcad", "dollar cad", "usd cad", "loonie", "usd/cad"],
    USDCHF: ["usdchf", "dollar swiss", "usd chf", "swissie", "franc", "usd/chf"],
    EURGBP: ["eurgbp", "euro pound", "eur/gbp"],
    EURJPY: ["eurjpy", "euro yen", "eur/jpy"],
    GBPJPY: ["gbpjpy", "pound yen", "gbp/jpy"],
    AUDJPY: ["audjpy", "aussie yen", "aud/jpy"],
    EURAUD: ["euraud", "euro aussie", "eur/aud"],
    GBPAUD: ["gbpaud", "pound aussie", "gbp/aud"],
    EURCHF: ["eurchf", "euro swiss", "eur/chf"],
    CADJPY: ["cadjpy", "cad yen", "cad/jpy"],
    CHFJPY: ["chfjpy", "swiss yen", "chf/jpy"],
    AUDCAD: ["audcad", "aussie cad", "aud/cad"],
    NZDJPY: ["nzdjpy", "kiwi yen", "nzd/jpy"],
  });

  const ALL_TFS = ["D1", "H4", "H1", "M30", "M15", "M5", "M1"];
  const fmtPx = (v, dg) => fin(v) ? v.toFixed(dg == null ? 5 : dg) : "n/a";

  /* ---- Strictly causal indicator & window helpers (closed bars only) ---- */
  function emaSeries(bars, period) {
    if (!Array.isArray(bars) || !bars.length || !(period > 0)) return [];
    const k = 2 / (period + 1);
    const out = new Array(bars.length).fill(null);
    let ema = bars[0][4];
    out[0] = fin(ema) ? ema : null;
    for (let i = 1; i < bars.length; i++) {
      const c = bars[i][4];
      if (!fin(c)) { out[i] = out[i - 1]; continue; }
      ema = ema == null ? c : c * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function atrSeries(bars, period = 14) {
    const out = Array.isArray(bars) ? new Array(bars.length).fill(null) : [];
    if (!Array.isArray(bars) || bars.length < 2) return out;
    let sum = 0, atr = null;
    for (let i = 1; i < bars.length; i++) {
      const h = bars[i][2], l = bars[i][3], pc = bars[i - 1][4];
      const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      if (!fin(tr)) { out[i] = atr; continue; }
      if (i <= period) { sum += tr; if (i === period) { atr = sum / period; out[i] = atr; } }
      else { atr = (atr * (period - 1) + tr) / period; out[i] = atr; }
    }
    return out;
  }

  function rsiSeries(bars, period = 14) {
    const out = Array.isArray(bars) ? new Array(bars.length).fill(null) : [];
    if (!Array.isArray(bars) || bars.length <= period) return out;
    let avgG = 0, avgL = 0;
    for (let i = 1; i <= period; i++) {
      const ch = bars[i][4] - bars[i - 1][4];
      if (ch > 0) avgG += ch; else avgL -= ch;
    }
    avgG /= period; avgL /= period;
    out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    for (let i = period + 1; i < bars.length; i++) {
      const ch = bars[i][4] - bars[i - 1][4];
      const g = ch > 0 ? ch : 0, l = ch < 0 ? -ch : 0;
      avgG = (avgG * (period - 1) + g) / period;
      avgL = (avgL * (period - 1) + l) / period;
      out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
    return out;
  }

  function adxSeries(bars, period = 14) {
    const len = Array.isArray(bars) ? bars.length : 0;
    const adx = new Array(len).fill(null), plusDI = new Array(len).fill(null), minusDI = new Array(len).fill(null);
    if (len <= period * 2) return { adx, plusDI, minusDI };
    const tr = new Array(len).fill(0), pdm = new Array(len).fill(0), mdm = new Array(len).fill(0);
    for (let i = 1; i < len; i++) {
      const h = bars[i][2], l = bars[i][3], ph = bars[i - 1][2], pl = bars[i - 1][3], pc = bars[i - 1][4];
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      const up = h - ph, dn = pl - l;
      pdm[i] = up > dn && up > 0 ? up : 0;
      mdm[i] = dn > up && dn > 0 ? dn : 0;
    }
    let sTr = 0, sP = 0, sM = 0;
    for (let i = 1; i <= period; i++) { sTr += tr[i]; sP += pdm[i]; sM += mdm[i]; }
    const dx = new Array(len).fill(null);
    for (let i = period; i < len; i++) {
      if (i > period) { sTr = sTr - sTr / period + tr[i]; sP = sP - sP / period + pdm[i]; sM = sM - sM / period + mdm[i]; }
      const pdi = sTr > 0 ? (100 * sP / sTr) : 0;
      const mdi = sTr > 0 ? (100 * sM / sTr) : 0;
      plusDI[i] = pdi; minusDI[i] = mdi;
      const sum = pdi + mdi;
      dx[i] = sum > 0 ? (100 * Math.abs(pdi - mdi) / sum) : 0;
    }
    let dxSum = 0, count = 0, val = null;
    for (let i = period; i < len; i++) {
      if (dx[i] == null) continue;
      if (val == null) { dxSum += dx[i]; count++; if (count === period) { val = dxSum / period; adx[i] = val; } }
      else { val = (val * (period - 1) + dx[i]) / period; adx[i] = val; }
    }
    return { adx, plusDI, minusDI };
  }

  function adrValue(dailyBars, period = 14) {
    if (!Array.isArray(dailyBars) || dailyBars.length < 2) return null;
    const slice = dailyBars.slice(-period);
    let sum = 0, n = 0;
    for (const b of slice) { if (fin(b[2]) && fin(b[3]) && b[2] >= b[3]) { sum += b[2] - b[3]; n++; } }
    return n > 0 ? sum / n : null;
  }

  function vwapSeries(bars) {
    const out = Array.isArray(bars) ? new Array(bars.length).fill(null) : [];
    if (!Array.isArray(bars) || !bars.length) return out;
    let curDay = -1, cumPV = 0, cumV = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const day = Math.floor(b[0] / 86400);
      if (day !== curDay) { curDay = day; cumPV = 0; cumV = 0; }
      const v = fin(b[5]) && b[5] > 0 ? b[5] : 0;
      if (v > 0) {
        const typ = (b[2] + b[3] + b[4]) / 3;
        cumPV += typ * v;
        cumV += v;
      }
      out[i] = cumV > 0 ? cumPV / cumV : null;
    }
    return out;
  }

  function sliceWindow(bars, viewCount, viewOffset) {
    if (!Array.isArray(bars) || !bars.length) return { window: [], start: 0, end: 0, count: 0, offset: 0 };
    const total = bars.length;
    const count = Math.max(Math.min(20, total), Math.min(total, Math.round(viewCount || total)));
    const maxOff = Math.max(0, total - count);
    const offset = Math.max(0, Math.min(maxOff, Math.round(viewOffset || 0)));
    const end = total - offset;
    const start = end - count;
    return { window: bars.slice(start, end), start, end, count, offset };
  }

  /* 3-candle Fair Value Gaps; marks mitigated when a later closed candle fills across the gap. */
  function detectFVG(bars, maxOut) {
    const out = [];
    if (!Array.isArray(bars) || bars.length < 4) return out;
    for (let i = 2; i < bars.length; i++) {
      const b0 = bars[i - 2], b2 = bars[i];
      if (!b0 || !b2) continue;
      if (b0[2] < b2[3]) {
        const lo = b0[2], hi = b2[3];
        let mitigated = false;
        for (let j = i + 1; j < bars.length; j++) if (bars[j][3] <= lo) { mitigated = true; break; }
        if (!mitigated) out.push({ kind: "bull", t: bars[i - 1][0], tEnd: bars[bars.length - 1][0], lo, hi, i: i - 1 });
      } else if (b0[3] > b2[2]) {
        const lo = b2[2], hi = b0[3];
        let mitigated = false;
        for (let j = i + 1; j < bars.length; j++) if (bars[j][2] >= hi) { mitigated = true; break; }
        if (!mitigated) out.push({ kind: "bear", t: bars[i - 1][0], tEnd: bars[bars.length - 1][0], lo, hi, i: i - 1 });
      }
    }
    return out.slice(-(maxOut || 6));
  }

  /* Order blocks: last opposing closed candle immediately preceding each BOS/CHoCH break. */
  function detectOrderBlocks(bars, breaks, maxOut) {
    const out = [];
    if (!Array.isArray(bars) || !Array.isArray(breaks) || !breaks.length) return out;
    for (const br of breaks.slice(-6)) {
      const bi = bars.findIndex(b => b[0] >= br.t);
      if (bi <= 1) continue;
      const wantBearCandle = br.dir === "up";
      for (let j = bi - 1; j >= Math.max(0, bi - 12); j--) {
        const b = bars[j];
        const isBear = b[4] < b[1], isBull = b[4] > b[1];
        if ((wantBearCandle && isBear) || (!wantBearCandle && isBull)) {
          out.push({ kind: wantBearCandle ? "demand" : "supply", t: b[0], lo: b[3], hi: b[2], dir: br.dir, breakKind: br.kind });
          break;
        }
      }
    }
    return out.slice(-(maxOut || 4));
  }

  /* ---- Structured chart intent parser (natural conversational NLU) ---- */
  function parseIntent(text, currentSym) {
    const raw = String(text || "");
    const lower = raw.toLowerCase().trim();
    const wantsClose = /\b(thank you|thanks|that'?s all|close (the )?chart|we'?re done|clear (the )?chart|done for now|never mind)\b/i.test(lower);
    let symbol = null;
    for (const [sym, aliases] of Object.entries(SYM_ALIASES)) {
      if (aliases.some(a => new RegExp("\\b" + a.replace("/", "\\/") + "\\b", "i").test(lower))) {
        symbol = sym;
        break;
      }
    }
    let ambiguous = false, candidates = [];
    if (!symbol && !wantsClose) {
      if (/\byen\b/i.test(lower) && !currentSym) { ambiguous = true; candidates = ["USDJPY", "EURJPY", "GBPJPY"]; }
      else if (/\bdollar\b/i.test(lower) && !currentSym) { ambiguous = true; candidates = ["EURUSD", "GBPUSD", "USDJPY", "USDCHF"]; }
    }
    const tfMatches = [];
    const tfRules = [
      ["D1", /\b(d1|daily|1d|one[- ]day)\b/i],
      ["H4", /\b(h4|4h|4[- ]hour|four[- ]hour)\b/i],
      ["H1", /\b(h1|1h|1[- ]hour|one[- ]hour|hourly)\b/i],
      ["M30", /\b(m30|30m|30[- ]min(ute)?|thirty[- ]min(ute)?)\b/i],
      ["M15", /\b(m15|15m|15[- ]min(ute)?|fifteen[- ]min(ute)?)\b/i],
      ["M5", /\b(m5|5m|5[- ]min(ute)?|five[- ]min(ute)?)\b/i],
      ["M1", /\b(m1|1m|1[- ]min(ute)?|one[- ]min(ute)?)\b/i],
    ];
    for (const [code, rx] of tfRules) {
      const m = lower.match(rx);
      if (m) tfMatches.push({ code, idx: m.index || 0 });
    }
    tfMatches.sort((a, b) => a.idx - b.idx);
    const compare = /compar|versus|\bvs\b/i.test(lower) && tfMatches.length >= 2;
    const layers = { ...DEFAULT_LAYERS };
    if (/support|resistance|\bs\/r\b|level/i.test(lower)) layers.sr = true;
    if (/supply|demand|zone/i.test(lower)) layers.zones = true;
    if (/fvg|fair value|imbalance/i.test(lower)) layers.fvg = true;
    if (/order\s*block|\bob\b/i.test(lower)) layers.ob = true;
    if (/head\s*(&|and)\s*shoulder|engulf|pattern|rejection/i.test(lower)) layers.patterns = true;
    if (/ema|moving average/i.test(lower)) layers.ema = true;
    if (/sweep|liquidit/i.test(lower)) layers.sweeps = true;
    if (/breakout|bos|choch|structure/i.test(lower)) { layers.breaks = true; layers.swings = true; }
    if (/entry|stop|target|\bsl\b|\btp\b|invalidation|plan/i.test(lower)) layers.tradePlan = true;
    if (/trend\s*line|diagonal/i.test(lower)) layers.trendline = true;
    const clearDrawings = /\b(remove|clear|hide|erase)\s+(those\s+|all\s+|the\s+)?(drawings?|lines?|annotations?|markings?|zones?)\b/i.test(lower);
    const focus = /resistance/i.test(lower) ? "resistance" : /support/i.test(lower) ? "support" : /rejection/i.test(lower) ? "rejection" : /sweep|liquidit/i.test(lower) ? "liquidity" : /breakout|bos|choch/i.test(lower) ? "breakout" : /invalidat/i.test(lower) ? "invalidation" : /trend\s*line/i.test(lower) ? "trendline" : null;
    const zoomBars = /zoom\s*in|close\s*up|recent|rejection/i.test(lower) ? 60 : /zoom\s*out|big picture/i.test(lower) ? 140 : null;
    const wantsChart = !wantsClose && !ambiguous && Boolean(
      symbol || tfMatches.length || compare || focus || clearDrawings ||
      /show|draw|plot|chart|where|analy[sz]e|explain|mark|highlight|zoom|switch|support|resistance|breakout|head\s*(&|and)\s*shoulder|fvg|order\s*block|sweep|bos|choch|going on|happening|what about/i.test(lower)
    );
    return {
      wantsChart,
      wantsClose,
      clearDrawings,
      ambiguous,
      candidates,
      focus,
      symbol: symbol || currentSym || null,
      tf: tfMatches.length ? tfMatches[0].code : null,
      compareTf: compare ? tfMatches[1].code : null,
      compare,
      layers,
      zoomBars,
    };
  }

  /* ---- Multi-instance Canvas Candlestick Renderer ---- */
  function render(cv, opts) {
    if (!cv || !cv.getContext) return null;
    const o = opts || {};
    const c = cv.getContext("2d");
    const r = cv.getBoundingClientRect();
    const cssW = r.width || cv.width || 400;
    const cssH = r.height || cv.height || 240;
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    if (cv.width !== Math.round(cssW * dpr) || cv.height !== Math.round(cssH * dpr)) {
      cv.width = Math.round(cssW * dpr);
      cv.height = Math.round(cssH * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssW, cssH);

    const raw = Array.isArray(o.candles) ? o.candles : [];
    if (!raw.length) return null;
    const k = o.zoomBars && o.zoomBars > 10 && o.zoomBars < raw.length ? raw.slice(-o.zoomBars) : raw;
    const layers = { ...DEFAULT_LAYERS, ...(o.layers || {}) };
    const ov = o.overlay || { swings: [], breaks: [], sweeps: [], zones: [], levels: [], box: null };
    const opp = o.opp || null;
    const dg = o.digits == null ? 5 : o.digits;
    const px = fin(o.price) ? o.price : k[k.length - 1][4];
    const padR = 68, padB = 20, padT = 14, W = Math.max(80, cssW - padR), H = Math.max(60, cssH - padB - padT);

    let lo = Math.min(...k.map(b => b[3])), hi = Math.max(...k.map(b => b[2]));
    const span0 = hi - lo || Math.abs(hi) * 0.001 || 1;
    const grow = v => { if (fin(v) && v > hi && v < hi + span0 * 0.7) hi = v; if (fin(v) && v < lo && v > lo - span0 * 0.7) lo = v; };
    if (layers.zones) (ov.zones || []).forEach(z => { grow(z.lo); grow(z.hi); });
    if (layers.tradePlan && opp) {
      (opp.lines || []).forEach(l => grow(l.price));
      if (opp.area) { grow(opp.area.lo); grow(opp.area.hi); }
    }
    const pad = (hi - lo) * 0.07 || span0 * 0.07;
    lo -= pad; hi += pad;
    const y = p => padT + (hi - p) / (hi - lo) * H;
    const step = W / k.length;
    const x = i => i * step + step / 2;
    const inY = p => p >= lo && p <= hi;
    const ix = t => {
      if (t == null || t < k[0][0]) return -1;
      let a = 0, b = k.length - 1;
      while (a < b) { const m = (a + b) >> 1; if (k[m][0] < t) a = m + 1; else b = m; }
      return a;
    };

    // Grid & price axis
    c.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    c.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const p = lo + (hi - lo) * g / 4, yy = y(p);
      c.strokeStyle = "rgba(255,255,255,.05)";
      c.beginPath(); c.moveTo(0, yy); c.lineTo(W, yy); c.stroke();
      c.fillStyle = "#6c788a";
      c.fillText(fmtPx(p, dg), W + 6, yy + 3);
    }
    // Time axis
    const nt = Math.max(2, Math.min(5, Math.floor(W / 120)));
    for (let g = 1; g < nt; g++) {
      const i = Math.floor(k.length * g / nt);
      const d = new Date(k[i][0] * 1000);
      c.fillStyle = "#6c788a";
      c.fillText(o.tf === "D1" ? d.toISOString().slice(5, 10) : d.toISOString().slice(5, 16).replace("T", " "), Math.max(2, x(i) - 24), cssH - 6);
    }

    // FVG overlay
    if (layers.fvg) {
      for (const f of detectFVG(k, 5)) {
        const i0 = ix(f.t); if (i0 < 0) continue;
        const xs = Math.max(0, x(i0) - step / 2), top = y(f.hi), hgt = Math.max(2, y(f.lo) - top);
        c.fillStyle = f.kind === "bull" ? "rgba(94,231,255,.12)" : "rgba(182,132,255,.12)";
        c.fillRect(xs, top, W - xs, hgt);
        c.strokeStyle = f.kind === "bull" ? "rgba(94,231,255,.45)" : "rgba(182,132,255,.45)";
        c.setLineDash([2, 3]); c.strokeRect(xs, top, W - xs, hgt); c.setLineDash([]);
        c.fillStyle = f.kind === "bull" ? "#5ee7ff" : "#c79dff";
        c.font = "600 9px system-ui, sans-serif";
        c.fillText("FVG", xs + 3, top + 9);
      }
    }

    // Order Blocks overlay
    if (layers.ob) {
      for (const ob of detectOrderBlocks(k, ov.breaks || [], 4)) {
        const i0 = ix(ob.t); if (i0 < 0) continue;
        const xs = Math.max(0, x(i0) - step / 2), top = y(ob.hi), hgt = Math.max(3, y(ob.lo) - top);
        c.fillStyle = ob.kind === "demand" ? "rgba(61,220,151,.14)" : "rgba(255,93,115,.14)";
        c.fillRect(xs, top, W - xs, hgt);
        c.strokeStyle = ob.kind === "demand" ? "rgba(61,220,151,.55)" : "rgba(255,93,115,.55)";
        c.strokeRect(xs, top, W - xs, hgt);
        c.fillStyle = ob.kind === "demand" ? "#3ddc97" : "#ff5d73";
        c.font = "600 9px system-ui, sans-serif";
        c.fillText("OB", xs + 3, top + 9);
      }
    }

    // Supply / Demand Zones
    if (layers.zones) {
      for (const z of (ov.zones || [])) {
        const xs = Math.max(0, x(Math.max(0, ix(z.time))) - step / 2);
        const rgb = z.kind === "demand" ? "61,220,151" : "255,93,115";
        const top = y(z.hi), hgt = Math.max(3, y(z.lo) - top);
        c.fillStyle = `rgba(${rgb},.16)`; c.fillRect(xs, top, W - xs, hgt);
        c.strokeStyle = `rgba(${rgb},.65)`;
        c.beginPath(); c.moveTo(xs, top); c.lineTo(W, top); c.moveTo(xs, top + hgt); c.lineTo(W, top + hgt); c.stroke();
      }
    }

    // Support / Resistance Levels
    if (layers.sr) {
      c.setLineDash([2, 4]);
      for (const l of (ov.levels || [])) {
        if (!inY(l.price)) continue;
        const yy = y(l.price);
        c.strokeStyle = "rgba(210,220,235,.38)";
        c.beginPath(); c.moveTo(0, yy); c.lineTo(W, yy); c.stroke();
      }
      c.setLineDash([]);
    }

    // Candles
    const bw = Math.max(1.2, step * 0.62);
    for (let i = 0; i < k.length; i++) {
      const [, oPx, hPx, lPx, cPx] = k[i];
      const up = cPx >= oPx;
      c.strokeStyle = c.fillStyle = up ? "#3ddc97" : "#ff5d73";
      c.beginPath(); c.moveTo(x(i), y(hPx)); c.lineTo(x(i), y(lPx)); c.stroke();
      c.fillRect(x(i) - bw / 2, y(Math.max(oPx, cPx)), bw, Math.max(1, Math.abs(y(oPx) - y(cPx))));
    }

    // Causal trendline (last two confirmed swing highs or lows)
    if (layers.trendline && Array.isArray(ov.swings) && ov.swings.length >= 2) {
      const highs = ov.swings.filter(s => s.kind === "H").slice(-2);
      const lows = ov.swings.filter(s => s.kind === "L").slice(-2);
      const drawTL = (pts, col) => {
        if (pts.length < 2) return;
        const i0 = ix(pts[0].t), i1 = ix(pts[1].t);
        if (i0 < 0 || i1 < 0 || i1 <= i0) return;
        const x0 = x(i0), y0 = y(pts[0].price), x1 = x(i1), y1 = y(pts[1].price);
        const slope = (y1 - y0) / (x1 - x0);
        c.strokeStyle = col; c.lineWidth = 1.6; c.setLineDash([5, 3]);
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(W, y0 + slope * (W - x0)); c.stroke();
        c.setLineDash([]); c.lineWidth = 1;
      };
      drawTL(highs, "rgba(251,100,124,.8)");
      drawTL(lows, "rgba(52,211,153,.8)");
    }

    // EMA20 & EMA50
    if (layers.ema && k.length >= 20) {
      const drawEma = (vals, col) => {
        c.strokeStyle = col; c.lineWidth = 1.25; c.beginPath();
        let started = false;
        for (let i = 0; i < vals.length; i++) {
          if (!fin(vals[i]) || !inY(vals[i])) continue;
          if (!started) { c.moveTo(x(i), y(vals[i])); started = true; } else c.lineTo(x(i), y(vals[i]));
        }
        c.stroke(); c.lineWidth = 1;
      };
      drawEma(emaSeries(k, 20), "rgba(94,231,255,.85)");
      if (k.length >= 50) drawEma(emaSeries(k, 50), "rgba(255,207,107,.8)");
    }

    // BOS / CHoCH breaks
    if (layers.breaks) {
      c.font = "600 9px system-ui, sans-serif";
      for (const b of (ov.breaks || [])) {
        const i1 = ix(b.t); if (i1 < 0 || !inY(b.price)) continue;
        const i0 = Math.max(0, ix(b.from)), col = b.dir === "up" ? "#3ddc97" : "#ff5d73", yy = y(b.price);
        c.strokeStyle = col; c.setLineDash([4, 3]);
        c.beginPath(); c.moveTo(x(i0), yy); c.lineTo(x(i1), yy); c.stroke(); c.setLineDash([]);
        c.fillStyle = col; c.fillText(b.kind, (x(i0) + x(i1)) / 2 - 12, b.dir === "up" ? yy - 4 : yy + 10);
      }
    }

    // Swings HH/HL/LH/LL
    if (layers.swings) {
      c.font = "600 9px system-ui, sans-serif";
      for (const s of (ov.swings || [])) {
        const i = ix(s.t); if (i < 0 || k[i][0] !== s.t) continue;
        const col = s.label === "HH" || s.label === "HL" ? "#3ddc97" : s.label === "LH" || s.label === "LL" ? "#ff5d73" : "#aab4c3";
        const yy = y(s.price);
        c.fillStyle = col;
        c.beginPath(); c.arc(x(i), yy, 2.5, 0, 7); c.fill();
        c.fillText(s.label, x(i) - 6, s.kind === "H" ? Math.max(padT + 8, yy - 6) : Math.min(padT + H - 2, yy + 11));
      }
    }

    // Liquidity sweeps
    if (layers.sweeps) {
      c.font = "600 9px system-ui, sans-serif";
      for (const s of (ov.sweeps || [])) {
        const i = ix(s.t); if (i < 0) continue;
        const yy = y(s.extreme);
        c.fillStyle = "#ffcf6b";
        c.fillText("SWEEP", Math.max(2, x(i) - 14), s.side === "high" ? Math.max(padT + 8, yy - 6) : Math.min(padT + H - 2, yy + 11));
      }
    }

    // Patterns (e.g. Head & Shoulders neckline)
    if (layers.patterns && Array.isArray(o.patterns)) {
      for (const p of o.patterns) {
        if (fin(p.neckline) && inY(p.neckline)) {
          const yy = y(p.neckline);
          c.strokeStyle = "#ffcf6b"; c.setLineDash([5, 4]);
          c.beginPath(); c.moveTo(0, yy); c.lineTo(W, yy); c.stroke(); c.setLineDash([]);
          c.fillStyle = "#ffcf6b"; c.font = "600 9px system-ui, sans-serif";
          c.fillText((p.label || "PATTERN").toUpperCase() + " NECK", 6, yy - 4);
        }
      }
    }

    // Trade plan (Entry / SL / TP)
    if (layers.tradePlan && opp) {
      for (const l of (opp.lines || [])) {
        if (!fin(l.price) || !inY(l.price)) continue;
        const yy = y(l.price);
        c.strokeStyle = l.col || "#5ee7ff";
        c.setLineDash(l.label === "ENTRY" || l.label === "PAPER ENTRY" ? [] : [5, 4]);
        c.beginPath(); c.moveTo(W * 0.45, yy); c.lineTo(W, yy); c.stroke(); c.setLineDash([]);
        c.fillStyle = l.col || "#5ee7ff"; c.font = "600 9px system-ui, sans-serif";
        c.fillText(`${l.label} ${fmtPx(l.price, dg)}`, W * 0.45 + 4, yy - 3);
      }
    }

    // Current price pill
    if (fin(px) && inY(px)) {
      const py = y(px);
      c.strokeStyle = "rgba(94,231,255,.45)"; c.setLineDash([2, 3]);
      c.beginPath(); c.moveTo(0, py); c.lineTo(W, py); c.stroke(); c.setLineDash([]);
      c.fillStyle = "#5ee7ff";
      c.beginPath(); c.roundRect(W + 2, py - 8, padR - 4, 16, 4); c.fill();
      c.fillStyle = "#041018"; c.font = "600 9.5px ui-monospace, monospace";
      c.fillText(fmtPx(px, dg), W + 5, py + 3);
    }

    return { k, x, y, step, W, H, padT, lo, hi, dg };
  }

  /* ---- Interactive inline chat chart card (DOM-only, zero innerHTML) ---- */
  function createInlineCard(opts) {
    const o = opts || {};
    const read = o.read;
    const sym = o.symbol || (read && read.symbol) || "EURUSD";
    const frames = (read && read.frames) || o.frames || {};
    const availTfs = ALL_TFS.filter(t => Array.isArray(frames[t]) && frames[t].length >= 10);
    let activeTf = o.tf && availTfs.includes(o.tf) ? o.tf : (availTfs.includes("H1") ? "H1" : availTfs[0] || "H1");
    let compareTf = o.compareTf && availTfs.includes(o.compareTf) && o.compareTf !== activeTf ? o.compareTf : null;
    let zoomBars = o.zoomBars || 90;
    const layers = { ...DEFAULT_LAYERS, ...(o.layers || {}) };

    const mk = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };

    const card = mk("div", "iccard");
    const head = mk("div", "ichead");
    const title = mk("b", "", `${sym} · ${compareTf ? activeTf + " vs " + compareTf : activeTf}`);
    const badge = mk("span", "icbadge " + (o.broker ? "broker" : "ext"), o.broker ? "JustMarkets MT5" : "Reference");
    head.append(title, badge);
    card.append(head);

    const ctrl = mk("div", "icctrl");
    const tfBtns = [];
    const syncTitleAndBtns = () => {
      const iv = validateTfInterval(frames[activeTf], activeTf);
      title.textContent = `${sym} · ${compareTf ? activeTf + " vs " + compareTf : activeTf}${iv.ok ? "" : " (actual " + iv.detectedTf + ")"}`;
      tfBtns.forEach(x => x.classList.toggle("on", x.textContent === activeTf));
    };
    for (const t of availTfs) {
      const b = mk("button", "icbtn" + (t === activeTf ? " on" : ""), t);
      b.type = "button";
      b.onclick = () => { activeTf = t; compareTf = null; syncTitleAndBtns(); redraw(); };
      tfBtns.push(b);
      ctrl.append(b);
    }
    const zOut = mk("button", "icbtn", "−"); zOut.type = "button"; zOut.title = "Zoom out";
    const zIn = mk("button", "icbtn", "+"); zIn.type = "button"; zIn.title = "Zoom in";
    zOut.onclick = () => { zoomBars = Math.min(200, zoomBars + 30); redraw(); };
    zIn.onclick = () => { zoomBars = Math.max(30, zoomBars - 30); redraw(); };
    ctrl.append(zOut, zIn);

    const toggleDefs = [["ema", "EMA"], ["sr", "S/R"], ["zones", "Zones"], ["trendline", "TL"], ["fvg", "FVG"], ["ob", "OB"], ["patterns", "Pat"], ["tradePlan", "Plan"]];
    const layerBtns = {};
    for (const [key, label] of toggleDefs) {
      const b = mk("button", "icbtn" + (layers[key] ? " on" : ""), label);
      b.type = "button";
      b.onclick = () => { layers[key] = !layers[key]; b.classList.toggle("on", layers[key]); redraw(); };
      layerBtns[key] = b;
      ctrl.append(b);
    }
    const syncLayerBtns = () => { for (const [k, btn] of Object.entries(layerBtns)) btn.classList.toggle("on", !!layers[k]); };
    card.append(ctrl);

    const grid = mk("div", compareTf ? "icgrid two" : "icgrid");
    const cv1 = mk("canvas", "iccv");
    const cv2 = compareTf ? mk("canvas", "iccv") : null;
    grid.append(cv1);
    if (cv2) grid.append(cv2);
    card.append(grid);

    const foot = mk("div", "icfoot");
    if (o.summary) foot.append(mk("span", "", o.summary));
    if (typeof o.onOpen === "function") {
      const openBtn = mk("button", "icopen", "Open in Markets");
      openBtn.type = "button";
      openBtn.onclick = () => o.onOpen(sym, activeTf);
      foot.append(openBtn);
    }
    card.append(foot);

    const drawOne = (canvas, tCode) => {
      const mtf = read && read.mtf;
      const ov = mtf && typeof KEngine !== "undefined" && mtf.tf[tCode] ? KEngine.overlay(mtf, tCode) : null;
      const patterns = [];
      if (mtf && mtf.tf[tCode] && typeof KWeekly !== "undefined") {
        const hs = KWeekly.detectHeadAndShoulders(mtf.tf[tCode]);
        if (hs) patterns.push(hs);
      }
      const hz = mtf ? mtf.auto : null;
      const ho = mtf && hz && mtf.horizons[hz];
      const s = ho && ho.setup;
      const opp = s ? { lines: [
        { price: s.entry, label: s.executionState === "READY TO EXECUTE" ? "ENTRY" : "WAIT", col: "#5ee7ff" },
        { price: s.stop, label: "SL", col: "#ff5d73" },
        { price: s.t1, label: "TP1", col: "#3ddc97" },
      ] } : null;
      render(canvas, {
        candles: frames[tCode] || [],
        tf: tCode,
        digits: (read && read.digits) || (sym === "XAUUSD" || sym === "BTCUSD" ? 2 : /JPY$/.test(sym) ? 3 : 5),
        price: (read && read.price) || null,
        overlay: ov,
        opp,
        patterns,
        layers,
        zoomBars,
      });
    };

    const redraw = () => {
      drawOne(cv1, activeTf);
      if (cv2 && compareTf) drawOne(cv2, compareTf);
    };
    syncTitleAndBtns();
    setTimeout(redraw, 30);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(redraw).observe(card);

    return {
      element: card,
      updateLayers: (next) => { Object.assign(layers, next || {}); syncLayerBtns(); redraw(); },
      setLayers: (next) => { Object.keys(layers).forEach(k => { layers[k] = Boolean(next && next[k]); }); syncLayerBtns(); redraw(); },
      clearDrawings: () => { Object.keys(layers).forEach(k => { layers[k] = false; }); syncLayerBtns(); redraw(); },
      setTf: (nextTf) => { if (nextTf && frames[nextTf]) { activeTf = nextTf; compareTf = null; syncTitleAndBtns(); redraw(); } },
      setZoom: (n) => { zoomBars = n; redraw(); },
      getState: () => ({ symbol: sym, tf: activeTf, compareTf, zoomBars, layers: { ...layers } }),
      redraw,
    };
  }

  return { DEFAULT_LAYERS, SYM_ALIASES, TF_SEC, validateTfInterval, emaSeries, atrSeries, rsiSeries, adxSeries, adrValue, vwapSeries, sliceWindow, detectFVG, detectOrderBlocks, parseIntent, render, createInlineCard };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KChart;
