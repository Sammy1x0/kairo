/* Kairo Chart Engine (V3): reusable, multi-instance interactive candlestick renderer with
   strictly causal FVG, Order Block, EMA20/50, Head & Shoulders, S/R, Zone, BOS/CHoCH, Sweep,
   and Trade Plan annotations — plus inline chat chart cards and structured intent parsing.
   Zero innerHTML sinks. Never fabricates price coordinates. */
"use strict";
const KChart = (() => {
  const fin = Number.isFinite;
  const DEFAULT_LAYERS = Object.freeze({
    sr: true, zones: true, swings: true, breaks: true, sweeps: true,
    fvg: false, ob: false, ema: true, patterns: true, tradePlan: true,
  });

  const SYM_ALIASES = Object.freeze({
    XAUUSD: ["xauusd", "gold", "xau"],
    BTCUSD: ["btcusd", "bitcoin", "btc"],
    EURUSD: ["eurusd", "euro", "eur/usd"],
    GBPUSD: ["gbpusd", "pound", "cable", "gbp/usd"],
    USDJPY: ["usdjpy", "yen", "usd/jpy"],
    AUDUSD: ["audusd", "aussie", "aud/usd"],
    NZDUSD: ["nzdusd", "kiwi", "nzd/usd"],
    USDCAD: ["usdcad", "loonie", "cad", "usd/cad"],
    USDCHF: ["usdchf", "swiss", "franc", "usd/chf"],
    EURGBP: ["eurgbp", "eur/gbp"],
    EURJPY: ["eurjpy", "eur/jpy"],
    GBPJPY: ["gbpjpy", "gbp/jpy"],
    AUDJPY: ["audjpy", "aud/jpy"],
    EURAUD: ["euraud", "eur/aud"],
    GBPAUD: ["gbpaud", "gbp/aud"],
    EURCHF: ["eurchf", "eur/chf"],
    CADJPY: ["cadjpy", "cad/jpy"],
    CHFJPY: ["chfjpy", "chf/jpy"],
    AUDCAD: ["audcad", "aud/cad"],
    NZDJPY: ["nzdjpy", "nzd/jpy"],
  });

  const ALL_TFS = ["D1", "H4", "H1", "M30", "M15", "M5", "M1"];
  const fmtPx = (v, dg) => fin(v) ? v.toFixed(dg == null ? 5 : dg) : "n/a";

  /* ---- Strictly causal annotation helpers (closed bars only) ---- */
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

  /* ---- Structured chart intent parser ---- */
  function parseIntent(text, currentSym) {
    const raw = String(text || "");
    const lower = raw.toLowerCase();
    let symbol = null;
    for (const [sym, aliases] of Object.entries(SYM_ALIASES)) {
      if (aliases.some(a => new RegExp("\\b" + a.replace("/", "\\/") + "\\b", "i").test(lower))) {
        symbol = sym;
        break;
      }
    }
    const tfMatches = [];
    const tfRules = [
      ["D1", /\b(d1|daily|1d)\b/i],
      ["H4", /\b(h4|4h|4-hour|4 hour)\b/i],
      ["H1", /\b(h1|1h|1-hour|1 hour|hourly)\b/i],
      ["M30", /\b(m30|30m|30-min|30 min)\b/i],
      ["M15", /\b(m15|15m|15-min|15 min)\b/i],
      ["M5", /\b(m5|5m|5-min|5 min)\b/i],
      ["M1", /\b(m1|1m|1-min|1 min)\b/i],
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
    const zoomBars = /zoom\s*in|close\s*up|recent/i.test(lower) ? 60 : null;
    const wantsChart = Boolean(
      symbol || tfMatches.length || compare ||
      /show|draw|plot|chart|where|analy[sz]e|explain|mark|highlight|zoom|support|resistance|breakout|head\s*(&|and)\s*shoulder|fvg|order\s*block|sweep|bos|choch/i.test(lower)
    );
    return {
      wantsChart,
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
    for (const t of availTfs.slice(0, 5)) {
      const b = mk("button", "icbtn" + (t === activeTf ? " on" : ""), t);
      b.type = "button";
      b.onclick = () => { activeTf = t; compareTf = null; title.textContent = `${sym} · ${activeTf}`; tfBtns.forEach(x => x.classList.toggle("on", x.textContent === t)); redraw(); };
      tfBtns.push(b);
      ctrl.append(b);
    }
    const zOut = mk("button", "icbtn", "−"); zOut.type = "button"; zOut.title = "Zoom out";
    const zIn = mk("button", "icbtn", "+"); zIn.type = "button"; zIn.title = "Zoom in";
    zOut.onclick = () => { zoomBars = Math.min(200, zoomBars + 30); redraw(); };
    zIn.onclick = () => { zoomBars = Math.max(30, zoomBars - 30); redraw(); };
    ctrl.append(zOut, zIn);

    const toggleDefs = [["ema", "EMA"], ["sr", "S/R"], ["zones", "Zones"], ["fvg", "FVG"], ["ob", "OB"], ["patterns", "Pat"], ["tradePlan", "Plan"]];
    for (const [key, label] of toggleDefs) {
      const b = mk("button", "icbtn" + (layers[key] ? " on" : ""), label);
      b.type = "button";
      b.onclick = () => { layers[key] = !layers[key]; b.classList.toggle("on", layers[key]); redraw(); };
      ctrl.append(b);
    }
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
    setTimeout(redraw, 30);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(redraw).observe(card);

    return { element: card, updateLayers: (next) => { Object.assign(layers, next || {}); redraw(); }, redraw };
  }

  return { DEFAULT_LAYERS, SYM_ALIASES, emaSeries, detectFVG, detectOrderBlocks, parseIntent, render, createInlineCard };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KChart;
