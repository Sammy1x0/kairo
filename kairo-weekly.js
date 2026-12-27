/* Kairo Weekly Swing Scanner (Phase A): independent, strictly causal multi-pair swing scanner.
   Prioritizes JustMarkets MT5 broker data for the 9 existing instruments and expands coverage with
   clearly labeled external reference FX crosses (never silently mixing providers for one symbol).
   Paper only: never places live trades, never modifies KairoFeed/VPS/feed branch. */
"use strict";
const KWeekly = (() => {
  const BROKER_SYMBOLS = Object.freeze(["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD", "XAUUSD", "BTCUSD"]);
  const EXTERNAL_SYMBOLS = Object.freeze(["EURGBP", "EURJPY", "GBPJPY", "AUDJPY", "EURAUD", "GBPAUD", "EURCHF", "CADJPY", "CHFJPY", "AUDCAD", "NZDJPY"]);
  const TYPICAL_SPREAD = Object.freeze({
    EURUSD:0.00008, GBPUSD:0.00010, XAUUSD:0.26, USDJPY:0.012, AUDUSD:0.00012,
    NZDUSD:0.00016, USDCAD:0.00016, USDCHF:0.00014, BTCUSD:30,
    EURGBP:0.00016, EURJPY:0.018, GBPJPY:0.025, AUDJPY:0.020, EURAUD:0.00028,
    GBPAUD:0.00032, EURCHF:0.00018, CADJPY:0.022, CHFJPY:0.024, AUDCAD:0.00024, NZDJPY:0.026,
  });
  const MIN_BARS = Object.freeze({D1:55, H4:55, H1:70});
  const TF_SEC = Object.freeze({M1:60, M5:300, M15:900, M30:1800, H1:3600, H4:14400, D1:86400});
  const MIN_RR = 1.5;
  const fin = Number.isFinite;
  const r2 = v => Math.round(v * 100) / 100;
  const r3 = v => Math.round(v * 1000) / 1000;
  const digitsOf = s => s === "XAUUSD" || s === "BTCUSD" ? 2 : /JPY$/.test(s) ? 3 : 5;
  const fmt = (v, dg) => fin(v) ? v.toFixed(dg == null ? 5 : dg) : "n/a";

  /* ---- Africa/Lagos (WAT, UTC+1, no DST) scheduling helpers ---- */
  function formatLagosTime(ms) {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone:"Africa/Lagos", weekday:"short", year:"numeric", month:"short", day:"numeric",
        hour:"2-digit", minute:"2-digit", hour12:false,
      }).format(new Date(ms)) + " WAT";
    } catch (e) {
      return new Date(ms + 3600e3).toISOString().slice(0, 16).replace("T", " ") + " WAT";
    }
  }

  /* Next Sunday 20:00 Africa/Lagos (19:00 UTC) as UTC ms timestamp. */
  function nextSundayScanLagos(nowMs) {
    const t = fin(nowMs) ? nowMs : Date.now();
    const d = new Date(t);
    const utcDay = d.getUTCDay(); // 0 = Sunday
    const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((7 - utcDay) % 7), 19, 0, 0, 0);
    return target > t ? target : target + 7 * 86400e3;
  }

  /* True only when it is currently Sunday >= 20:00 WAT (19:00 UTC) and lastScanMs is older than 6h. */
  function isSundayAutoDue(lastScanMs, nowMs) {
    const t = fin(nowMs) ? nowMs : Date.now();
    const d = new Date(t);
    if (d.getUTCDay() !== 0 || d.getUTCHours() < 19) return false;
    return !fin(lastScanMs) || (t - lastScanMs) > 6 * 3600e3;
  }

  function isWeekendFxClosure(nowSec) {
    const d = new Date(nowSec * 1000);
    const wd = d.getUTCDay(), hr = d.getUTCHours();
    return (wd === 5 && hr >= 21) || wd === 6 || (wd === 0 && hr < 22);
  }

  /* ---- Data validation & single-provider integrity ---- */
  function isMonotonic(bars) {
    for (let i = 1; i < bars.length; i++) {
      if (!bars[i] || !bars[i - 1] || !fin(bars[i][0]) || bars[i][0] <= bars[i - 1][0]) return false;
    }
    return true;
  }

  function validateFrames(sym, frames, meta, nowSec) {
    const m = meta || {};
    const now = fin(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
    if (m.mixedProviders === true) return {ok:false, reason:"mixed providers rejected for " + sym};
    if (!frames || typeof frames !== "object") return {ok:false, reason:"missing frames"};
    for (const tf of ["D1", "H4", "H1"]) {
      const b = frames[tf];
      if (!Array.isArray(b) || b.length < MIN_BARS[tf]) return {ok:false, reason:`incomplete ${tf} bars (${Array.isArray(b) ? b.length : 0}/${MIN_BARS[tf]})`};
      if (!isMonotonic(b)) return {ok:false, reason:`non-monotonic ${tf} timestamps`};
    }
    const h1 = frames.H1;
    const lastH1T = h1[h1.length - 1][0];
    const ageSec = Math.max(0, now - lastH1T);
    const isCrypto = sym === "BTCUSD";
    const maxAgeSec = (!isCrypto && isWeekendFxClosure(now)) ? 75 * 3600 : (isCrypto ? 4 * 3600 : 6 * 3600);
    if (ageSec > maxAgeSec) return {ok:false, reason:`stale H1 data (${Math.round(ageSec / 3600)}h old; limit ${Math.round(maxAgeSec / 3600)}h)`};
    return {ok:true, ageHours:r2(ageSec / 3600), lastH1T};
  }

  /* ---- Causal pattern detectors (closed bars only) ---- */
  function detectHeadAndShoulders(scanRes) {
    if (!scanRes || !Array.isArray(scanRes.swings) || scanRes.swings.length < 5) return null;
    const sw = scanRes.swings.slice(-10);
    const atr = fin(scanRes.atrLast) && scanRes.atrLast > 0 ? scanRes.atrLast : null;
    if (!atr || !Array.isArray(scanRes.bars) || !scanRes.bars.length) return null;
    const lastClose = scanRes.bars[scanRes.bars.length - 1][4];
    const highs = sw.filter(s => s.kind === "H");
    const lows = sw.filter(s => s.kind === "L");

    // Bearish Head & Shoulders: 3 consecutive highs L-shoulder < Head > R-shoulder
    if (highs.length >= 3 && lows.length >= 2) {
      const [ls, hd, rs] = highs.slice(-3);
      const between1 = lows.find(l => l.i > ls.i && l.i < hd.i);
      const between2 = lows.find(l => l.i > hd.i && l.i < rs.i);
      if (between1 && between2 && hd.p > ls.p + 0.25 * atr && hd.p > rs.p + 0.25 * atr && Math.abs(ls.p - rs.p) <= 1.5 * atr) {
        const neckline = (between1.p + between2.p) / 2;
        const broken = lastClose < neckline;
        return {
          name:"head_and_shoulders", label:"Head & Shoulders", side:"sell", dir:-1,
          neckline:neckline, head:hd.p, leftShoulder:ls.p, rightShoulder:rs.p,
          state:broken ? "neckline_broken" : "forming_neckline", tf:scanRes.tf,
        };
      }
    }
    // Bullish Inverse Head & Shoulders: 3 consecutive lows L-shoulder > Head < R-shoulder
    if (lows.length >= 3 && highs.length >= 2) {
      const [ls, hd, rs] = lows.slice(-3);
      const between1 = highs.find(h => h.i > ls.i && h.i < hd.i);
      const between2 = highs.find(h => h.i > hd.i && h.i < rs.i);
      if (between1 && between2 && hd.p < ls.p - 0.25 * atr && hd.p < rs.p - 0.25 * atr && Math.abs(ls.p - rs.p) <= 1.5 * atr) {
        const neckline = (between1.p + between2.p) / 2;
        const broken = lastClose > neckline;
        return {
          name:"inverse_head_and_shoulders", label:"Inverse Head & Shoulders", side:"buy", dir:1,
          neckline:neckline, head:hd.p, leftShoulder:ls.p, rightShoulder:rs.p,
          state:broken ? "neckline_broken" : "forming_neckline", tf:scanRes.tf,
        };
      }
    }
    return null;
  }

  function detectEngulfing(closedBars, atr) {
    if (!Array.isArray(closedBars) || closedBars.length < 2 || !fin(atr) || atr <= 0) return null;
    const prev = closedBars[closedBars.length - 2];
    const curr = closedBars[closedBars.length - 1];
    const pOpen = prev[1], pClose = prev[4], cOpen = curr[1], cClose = curr[4];
    const pBody = Math.abs(pClose - pOpen), cBody = Math.abs(cClose - cOpen);
    if (cBody < 0.5 * atr || cBody <= pBody) return null;
    if (pClose < pOpen && cClose > cOpen && cOpen <= pClose && cClose >= pOpen) {
      return {name:"bullish_engulfing", label:"Bullish Engulfing", side:"buy", dir:1, t:curr[0], bodyATR:r2(cBody / atr)};
    }
    if (pClose > pOpen && cClose < cOpen && cOpen >= pClose && cClose <= pOpen) {
      return {name:"bearish_engulfing", label:"Bearish Engulfing", side:"sell", dir:-1, t:curr[0], bodyATR:r2(cBody / atr)};
    }
    return null;
  }

  /* Derive USD value of 1 unit of quote currency from scanned USD majors (for cross-pair paper sizing). */
  function buildQuoteRates(items) {
    const px = {};
    for (const it of items || []) {
      const h1 = it && it.frames && it.frames.H1;
      if (it && it.symbol && Array.isArray(h1) && h1.length) px[it.symbol] = h1[h1.length - 1][4];
    }
    const rates = {USD:1};
    for (const q of ["EUR", "GBP", "AUD", "NZD"]) if (fin(px[q + "USD"]) && px[q + "USD"] > 0) rates[q] = px[q + "USD"];
    for (const q of ["JPY", "CHF", "CAD"]) if (fin(px["USD" + q]) && px["USD" + q] > 0) rates[q] = 1 / px["USD" + q];
    return rates;
  }

  function resolveLibs() {
    const eng = typeof KEngine !== "undefined" ? KEngine : (typeof require === "function" ? require("./kairo-engine.js") : null);
    const im = typeof KIntermarket !== "undefined" ? KIntermarket : (typeof require === "function" ? require("./kairo-intermarket.js") : null);
    const rk = typeof KRisk !== "undefined" ? KRisk : (typeof require === "function" ? require("./kairo-risk.js") : null);
    return {KEngine:eng, KIntermarket:im, KRisk:rk};
  }

  function upcomingEvents(sym, news, nowSec) {
    const out = [];
    for (const n of Array.isArray(news) ? news : []) {
      if (!n || !fin(n.t) || !n.cur) continue;
      if (sym.includes(String(n.cur).toUpperCase()) && n.t >= nowSec - 1800 && n.t <= nowSec + 7 * 86400) {
        out.push({cur:String(n.cur).toUpperCase(), name:String(n.name || "High-impact event"), t:n.t, inHours:r2((n.t - nowSec) / 3600)});
      }
    }
    return out.slice(0, 4);
  }

  function evaluateInstrument(item, ctx) {
    const {KEngine, KRisk} = resolveLibs();
    const sym = item.symbol, frames = item.frames, dg = digitsOf(sym);
    const nowSec = fin(ctx.nowSec) ? ctx.nowSec : Math.floor(Date.now() / 1000);
    const isBroker = item.brokerSpecific === true;
    const provider = item.provider || (isBroker ? "justmarkets_mt5" : "external_reference");
    const check = validateFrames(sym, frames, item, nowSec);
    if (!check.ok) {
      return {symbol:sym, rejected:true, reason:check.reason, brokerSpecific:isBroker, provider};
    }
    const h1 = frames.H1, lastPx = fin(item.bid) ? item.bid : h1[h1.length - 1][4];
    const spreadKnown = fin(item.bid) && fin(item.ask) && item.ask >= item.bid;
    const spread = spreadKnown ? (item.ask - item.bid) : (TYPICAL_SPREAD[sym] || 0);
    const readOpts = {
      digits:dg, now:nowSec, closedOnly:item.closedOnly === true,
      bid:lastPx, news:ctx.news || [], intermarket:ctx.intermarket || null,
    };
    if (spreadKnown) readOpts.spread = spread; else readOpts.typicalSpread = spread;
    const r = KEngine.read(sym, frames, readOpts);
    const D = r.tf.D1, H4 = r.tf.H4, H1 = r.tf.H1;
    const dInd = D && D.indicators, h4Ind = H4 && H4.indicators, h1Ind = H1 && H1.indicators;

    const patterns = [];
    const hsD1 = detectHeadAndShoulders(D); if (hsD1) patterns.push(hsD1);
    const hsH4 = detectHeadAndShoulders(H4); if (hsH4) patterns.push(hsH4);
    const engH4 = H4 ? detectEngulfing(H4.bars, H4.atrLast) : null; if (engH4) patterns.push({...engH4, tf:"H4"});
    const engH1 = H1 ? detectEngulfing(H1.bars, H1.atrLast) : null; if (engH1) patterns.push({...engH1, tf:"H1"});

    const sw = r.horizons.swing, pos = r.horizons.position;
    const bestHz = (sw && sw.setup && sw.setup.status !== "NO TRADE" && sw.setup.status !== "SETUP INVALIDATED") ? sw
      : (pos && pos.setup && pos.setup.status !== "NO TRADE" && pos.setup.status !== "SETUP INVALIDATED") ? pos
      : sw;
    const s = bestHz && bestHz.setup;
    const events = upcomingEvents(sym, ctx.news, nowSec);

    // Derive directional swing opportunity from KEngine setup OR causal pattern/structure confluence
    let side = s ? s.side : bestHz && bestHz.candidate ? bestHz.candidate.side : null;
    let strategy = s ? s.type : bestHz && bestHz.candidate ? bestHz.candidate.type : null;
    let entryZone = null, stop = null, t1 = null, t2 = null, rr1 = null, confirmReq = null, invalidIf = null;
    let stage = bestHz ? bestHz.executionState : "NO TRADE";
    const h4Atr = H4 && fin(H4.atrLast) && H4.atrLast > 0 ? H4.atrLast : (D && fin(D.atrLast) ? D.atrLast * 0.4 : null);

    if (s) {
      side = s.side; strategy = s.type;
      entryZone = {lo:Math.min(s.entry, s.entryMax), hi:Math.max(s.entry, s.entryMax)};
      stop = s.stop; t1 = s.t1; t2 = s.t2; rr1 = fin(s.liveRR1) ? s.liveRR1 : s.rr1;
      confirmReq = bestHz.missingConfirmation || (bestHz.executionState === "READY TO EXECUTE" ? "H1 trigger confirmed — verify live spread before entry" : bestHz.next);
      invalidIf = s.invalidIf && s.invalidIf.length ? s.invalidIf[0] : `price breaches ${fmt(s.stop, dg)}`;
    } else if (patterns.some(p => p.name.includes("head_and_shoulders")) && h4Atr) {
      const hs = patterns.find(p => p.name.includes("head_and_shoulders"));
      side = hs.side; strategy = hs.name;
      const dir = hs.dir;
      entryZone = {lo:r2((hs.neckline - 0.15 * h4Atr) * Math.pow(10, dg)) / Math.pow(10, dg), hi:r2((hs.neckline + 0.15 * h4Atr) * Math.pow(10, dg)) / Math.pow(10, dg)};
      const rawRisk = Math.max(1.2 * h4Atr, Math.abs(hs.rightShoulder - hs.neckline) * 0.65);
      stop = hs.neckline - dir * rawRisk;
      t1 = hs.neckline + dir * Math.abs(hs.head - hs.neckline);
      t2 = hs.neckline + dir * Math.abs(hs.head - hs.neckline) * 1.618;
      rr1 = (dir * (t1 - hs.neckline) - spread) / (rawRisk + spread);
      stage = hs.state === "neckline_broken" ? "AWAITING CONFIRMATION" : "POTENTIAL SETUP";
      confirmReq = hs.state === "neckline_broken"
        ? `H4/H1 retest & rejection at neckline ${fmt(hs.neckline, dg)}`
        : `H4 candle close ${dir > 0 ? "above" : "below"} neckline ${fmt(hs.neckline, dg)}`;
      invalidIf = `H4 close back past ${fmt(stop, dg)}`;
    } else if (bestHz && bestHz.candidate) {
      side = bestHz.candidate.side; strategy = bestHz.candidate.type;
      entryZone = {lo:bestHz.candidate.lo, hi:bestHz.candidate.hi};
      confirmReq = bestHz.next || "H1 structure break close in setup direction";
      stage = bestHz.executionState || "POTENTIAL SETUP";
    }

    // Evidence scoring (orthogonal, no double-counting)
    const dir = side === "buy" ? 1 : side === "sell" ? -1 : 0;
    const reasons = [], risks = [];
    let score = 0;

    if (stage === "READY TO EXECUTE") { score += 32; reasons.push("active H1 swing trigger confirmed"); }
    else if (stage === "CONFIRMED — AWAITING ENTRY") { score += 22; reasons.push("setup confirmed, awaiting entry zone"); }
    else if (stage === "AWAITING CONFIRMATION") { score += 16; reasons.push("price at key area awaiting confirmation"); }
    else if (stage === "POTENTIAL SETUP") { score += 10; }
    else if (stage === "REVALIDATION REQUIRED" || stage === "CONFIRMATION WEAKENED") { score += 6; risks.push("historical confirmation needs revalidation"); }

    // Single collapsed trend/momentum score (D1 + H4 + EMA20/50 + ADX/DI)
    const tmSignals = [];
    if (dir && D && D.trend) tmSignals.push(D.trend === (dir > 0 ? "bull" : "bear") ? 1 : -0.7);
    if (dir && H4 && H4.trend) tmSignals.push(H4.trend === (dir > 0 ? "bull" : "bear") ? 0.9 : -0.5);
    if (dir && dInd && dInd.emaSlope) tmSignals.push(dInd.emaSlope === (dir > 0 ? "bull" : "bear") ? 0.7 : -0.5);
    if (dir && h4Ind && h4Ind.diDir && fin(h4Ind.adx)) {
      const w = h4Ind.adx >= 25 ? 1 : h4Ind.adx >= 18 ? 0.6 : 0.25;
      tmSignals.push(h4Ind.diDir === (dir > 0 ? "bull" : "bear") ? w : -w);
    }
    const tmBucket = tmSignals.length ? tmSignals.reduce((a, b) => a + b, 0) / tmSignals.length : 0;
    score += Math.round(tmBucket * 22);
    if (tmBucket > 0.35) reasons.push("D1/H4 trend, EMA & ADX/DI aligned");
    else if (tmBucket < -0.25) risks.push("countertrend against D1/H4 momentum");

    // Pattern confluences
    const alignedPatterns = patterns.filter(p => !dir || p.dir === dir);
    if (alignedPatterns.length) {
      score += Math.min(18, alignedPatterns.length * 9);
      reasons.push(`pattern: ${alignedPatterns.map(p => p.label + " (" + p.tf + ")").join(", ")}`);
    }

    // Risk-to-reward & spread cost
    if (fin(rr1)) {
      if (rr1 >= 2.2) { score += 18; reasons.push(`favorable net R:R (${r2(rr1)}R)`); }
      else if (rr1 >= MIN_RR) { score += 12; reasons.push(`acceptable net R:R (${r2(rr1)}R)`); }
      else { score -= 12; risks.push(`weak net R:R (${r2(rr1)}R < ${MIN_RR}R)`); }
    }

    // Data reliability bonus (JustMarkets broker feed always outranks external reference)
    if (isBroker) { score += 12; reasons.push("JustMarkets MT5 broker feed"); }
    else { score -= 6; risks.push("external reference feed (non-broker) — verify on JustMarkets"); }

    // Intermarket context (supporting only, never a veto)
    if (s && s.evidenceProfile && s.evidenceProfile.buckets && s.evidenceProfile.buckets.intermarket) {
      const imSc = s.evidenceProfile.buckets.intermarket.score || 0;
      score += Math.round(Math.max(-1, Math.min(1, imSc)) * 8);
      if (imSc > 0.25) reasons.push("intermarket/DXY context supportive");
      else if (imSc < -0.25) risks.push("intermarket/DXY context opposes (supporting note)");
    }

    if (events.length) risks.push(`${events.length} upcoming high-impact event(s) for ${events.map(e => e.cur).filter((v, i, a) => a.indexOf(v) === i).join("/")}`);

    // Qualification gate: must have clear direction, entry zone, structural stop, R:R >= 1.5, and non-dead stage
    const qualified = Boolean(
      side && entryZone && fin(stop) && fin(t1) && fin(rr1) && rr1 >= MIN_RR &&
      ["READY TO EXECUTE", "CONFIRMED — AWAITING ENTRY", "AWAITING CONFIRMATION", "POTENTIAL SETUP"].includes(stage) &&
      score >= 30
    );

    // Paper risk estimate (never live execution)
    let riskEstimate = null;
    if (KRisk && ctx.riskSettings && fin(stop) && entryZone && side) {
      const midEntry = (entryZone.lo + entryZone.hi) / 2;
      const quoteCur = sym.length >= 6 && sym !== "BTCUSD" && sym !== "XAUUSD" ? sym.slice(3, 6) : "USD";
      const quoteToUsd = ctx.quoteRates && fin(ctx.quoteRates[quoteCur]) ? ctx.quoteRates[quoteCur] : undefined;
      const fakeSetup = {
        id:`weekly|${sym}|${side}`, symbol:sym, horizon:"swing", side, dir:dir || 1,
        entry:midEntry, stop, risk:Math.abs(midEntry - stop) + spread, spread,
        status:"ENTRY CONFIRMED", executionState:"READY TO EXECUTE",
      };
      const gr = KRisk.evaluate(fakeSetup, {
        settings:ctx.riskSettings, symbol:sym, now:nowSec, spread, spreadKnown,
        dataAgeSec:Math.round((check.ageHours || 0) * 3600), news:[], quoteToUsd,
      });
      riskEstimate = {
        paperOnly:true, ok:gr.ok, lots:gr.lots, lossUsd:gr.lossUsd, lossAccount:gr.lossAccount,
        accountCurrency:gr.accountCurrency, specVerified:gr.specVerified,
        blocks:(gr.blocks || []).map(b => b.code),
      };
    }

    // Track 18: never leave a pick READY TO EXECUTE into imminent high-impact news, opposing LTF momentum, or blocked risk
    const originalStage = stage;
    let downgradeReason = null;
    if (stage === "READY TO EXECUTE") {
      const imminent = events.find(e => fin(e.inHours) && e.inHours >= 0 && e.inHours <= 1.5);
      const m15t = mtf && mtf.tf && mtf.tf.M15 ? mtf.tf.M15.trend : null;
      const m5t = mtf && mtf.tf && mtf.tf.M5 ? mtf.tf.M5.trend : null;
      const oppWord = side === "buy" ? "bear" : side === "sell" ? "bull" : null;
      if (imminent) {
        stage = "EVENT RISK — WAIT";
        downgradeReason = `high-impact ${imminent.cur} news (${imminent.name}) in ${Math.round(imminent.inHours * 60)}m`;
        risks.push(downgradeReason);
      } else if (oppWord && m15t === oppWord && m5t === oppWord) {
        stage = "CONFIRMATION WEAKENED";
        downgradeReason = `M15/M5 momentum currently opposes ${side.toUpperCase()} swing thesis`;
        risks.push(downgradeReason);
      } else if (riskEstimate && !riskEstimate.ok) {
        stage = "RISK BLOCKED";
        downgradeReason = `risk gate blocked (${(riskEstimate.blocks || []).join(", ")})`;
        risks.push(downgradeReason);
      }
    }

    return {
      symbol:sym, digits:dg, rejected:false, qualified, score:r2(score), scoreIsNotProbability:true,
      originalStage, downgradeReason,
      brokerSpecific:isBroker, provider, requiresBrokerVerification:!isBroker,
      verificationNote:isBroker
        ? "JustMarkets MT5 broker data (paper only — confirm live spread before placing any order)."
        : "External reference data — verify symbol availability, live bid/ask price, spread, and JustMarkets contract specs before execution.",
      dataAgeHours:check.ageHours, spreadKnown, spread:spread,
      price:lastPx, side, strategy:strategy || "swing_structure", stage,
      entryZone, stop, t1, t2, rr1:fin(rr1) ? r2(rr1) : null,
      holdingPeriod:"2 to 7 days (weekly swing)",
      confirmationRequired:confirmReq || "H1 close confirming swing direction",
      invalidation:invalidIf || "break beyond swing structural level",
      indicators:{
        D1:{trend:D ? D.trend : null, emaSlope:dInd ? dInd.emaSlope : null, adx:dInd ? dInd.adx : null, atr:D && fin(D.atrLast) ? +D.atrLast.toFixed(dg) : null},
        H4:{trend:H4 ? H4.trend : null, emaSlope:h4Ind ? h4Ind.emaSlope : null, adx:h4Ind ? h4Ind.adx : null, atr:H4 && fin(H4.atrLast) ? +H4.atrLast.toFixed(dg) : null},
        H1:{trend:H1 ? H1.trend : null, emaSlope:h1Ind ? h1Ind.emaSlope : null, adx:h1Ind ? h1Ind.adx : null, atr:H1 && fin(H1.atrLast) ? +H1.atrLast.toFixed(dg) : null},
      },
      patterns:patterns.map(p => ({label:p.label, side:p.side, tf:p.tf, state:p.state || "closed_candle"})),
      events, reasons, risks, riskEstimate,
      paperOnly:true,
    };
  }

  function scanUniverse(items, opts) {
    const o = opts || {};
    const {KIntermarket} = resolveLibs();
    const nowMs = fin(o.nowMs) ? o.nowMs : Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    // Strict single-provider separation per symbol; prioritize brokerSpecific entries
    const dedup = new Map();
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || !it.symbol) continue;
      const prev = dedup.get(it.symbol);
      if (!prev || (!prev.brokerSpecific && it.brokerSpecific)) dedup.set(it.symbol, it);
    }
    const list = [...dedup.values()];
    const framePool = {};
    for (const it of list) if (it.frames) framePool[it.symbol] = it.frames;
    const intermarket = KIntermarket ? KIntermarket.analyze(framePool, {asOfSec:nowSec}) : null;
    const quoteRates = buildQuoteRates(list);
    const ctx = {nowSec, intermarket, news:o.news || [], riskSettings:o.riskSettings || null, quoteRates};

    const evaluated = list.map(it => evaluateInstrument(it, ctx));
    const rejected = evaluated.filter(x => x.rejected);
    const valid = evaluated.filter(x => !x.rejected);
    const qualified = valid.filter(x => x.qualified).sort((a, b) => b.score - a.score || (b.brokerSpecific ? 1 : 0) - (a.brokerSpecific ? 1 : 0));
    const topPicks = qualified.slice(0, 3);
    const watchlist = valid.filter(x => !x.qualified && x.side).sort((a, b) => b.score - a.score).slice(0, 5);

    const brokerCount = list.filter(x => x.brokerSpecific).length;
    const externalCount = list.length - brokerCount;
    const recommendation = topPicks.length
      ? `TOP ${topPicks.length} QUALIFIED WEEKLY SWING${topPicks.length === 1 ? "" : "S"} (PAPER ONLY)`
      : "WAIT — NO QUALIFIED WEEKLY SWING";

    return {
      version:"weekly-1.0",
      paperOnly:true,
      generatedAtUtc:new Date(nowMs).toISOString().slice(0, 19).replace("T", " ") + " UTC",
      generatedAtLagos:formatLagosTime(nowMs),
      generatedAtMs:nowMs,
      nextSundayLagos:formatLagosTime(nextSundayScanLagos(nowMs)),
      recommendation,
      topPicks,
      watchlist,
      rejected:rejected.map(r => ({symbol:r.symbol, provider:r.provider, reason:r.reason})),
      summary:{scanned:list.length, brokerCount, externalCount, qualifiedCount:qualified.length, rejectedCount:rejected.length},
      intermarket:intermarket ? {
        dxy:intermarket.dxy,
        strongest:intermarket.strength ? intermarket.strength.strongest : null,
        weakest:intermarket.strength ? intermarket.strength.weakest : null,
      } : null,
    };
  }

  /* Causal double top / double bottom detector from confirmed swing pivots. */
  function detectDoubleTopBottom(tfState, tolRatio = 0.003) {
    if (!tfState || !Array.isArray(tfState.swings) || tfState.swings.length < 4) return null;
    const highs = tfState.swings.filter(s => s.kind === "H").slice(-2);
    const lows = tfState.swings.filter(s => s.kind === "L").slice(-2);
    if (highs.length === 2) {
      const a = highs[0].price, b = highs[1].price, mid = (a + b) / 2;
      if (mid > 0 && Math.abs(a - b) / mid <= tolRatio) {
        return { name: "double_top", label: "Double Top", side: "sell", dir: -1, tf: tfState.tf || "H4", level: mid, state: "forming" };
      }
    }
    if (lows.length === 2) {
      const a = lows[0].price, b = lows[1].price, mid = (a + b) / 2;
      if (mid > 0 && Math.abs(a - b) / mid <= tolRatio) {
        return { name: "double_bottom", label: "Double Bottom", side: "buy", dir: 1, tf: tfState.tf || "H4", level: mid, state: "forming" };
      }
    }
    return null;
  }

  /* Continuously revalidate a saved weekly pick against current time, live price, LTF momentum, and upcoming events. */
  function revalidatePick(pick, liveCtx) {
    if (!pick || typeof pick !== "object") return pick;
    const ctx = liveCtx || {};
    const nowMs = fin(ctx.nowMs) ? ctx.nowMs : Date.now();
    const originalStage = pick.originalStage || pick.stage || "POTENTIAL SETUP";
    let stage = pick.stage || "POTENTIAL SETUP";
    let downgradeReason = pick.downgradeReason || null;
    const price = fin(ctx.price) ? ctx.price : null;
    const dir = pick.side === "buy" ? 1 : pick.side === "sell" ? -1 : 0;

    if (price != null && fin(pick.stop) && dir) {
      const dg = fin(pick.digits) ? pick.digits : (pick.symbol === "XAUUSD" || pick.symbol === "BTCUSD" ? 2 : /JPY$/.test(String(pick.symbol || "")) ? 3 : 5);
      if ((dir > 0 && price <= pick.stop) || (dir < 0 && price >= pick.stop)) {
        stage = "SETUP INVALIDATED";
        downgradeReason = `live price (${fmt(price, dg)}) breached stop (${fmt(pick.stop, dg)})`;
      } else if (pick.entryZone && fin(pick.t1) && ["READY TO EXECUTE", "CONFIRMED — AWAITING ENTRY"].includes(stage)) {
        const ezEdge = dir > 0 ? pick.entryZone.hi : pick.entryZone.lo;
        const dist = dir * (pick.t1 - ezEdge);
        const moved = dir * (price - ezEdge);
        if (dist > 0 && moved > dist * 0.35) {
          stage = "ENTRY MISSED";
          downgradeReason = `price moved >35% from entry zone toward TP1 without fill`;
        }
      }
    }

    if (stage === "READY TO EXECUTE") {
      const oppWord = pick.side === "buy" ? "bear" : pick.side === "sell" ? "bull" : null;
      const imminent = Array.isArray(pick.events) && pick.events.find(e => fin(e.t) && (e.t * 1000 - nowMs) > -300000 && (e.t * 1000 - nowMs) <= 90 * 60000);
      if (imminent) {
        stage = "EVENT RISK — WAIT";
        downgradeReason = `high-impact ${imminent.cur} news (${imminent.name}) within 90m`;
      } else if (oppWord && ctx.m15Trend === oppWord && ctx.m5Trend === oppWord) {
        stage = "CONFIRMATION WEAKENED";
        downgradeReason = `live M15/M5 momentum opposes ${pick.side.toUpperCase()} setup`;
      } else if (fin(ctx.reportMs) && (nowMs - ctx.reportMs) > 4 * 3600000) {
        stage = "REVALIDATION REQUIRED";
        downgradeReason = `scan snapshot is ${Math.round((nowMs - ctx.reportMs) / 3600000)}h old — refresh required`;
      }
    }

    return Object.assign({}, pick, {
      originalStage, stage, downgradeReason,
      revalidatedAtMs: nowMs,
      scoreIsNotProbability: true,
    });
  }

  return {
    BROKER_SYMBOLS, EXTERNAL_SYMBOLS, TYPICAL_SPREAD, MIN_BARS, MIN_RR,
    formatLagosTime, nextSundayScanLagos, isSundayAutoDue, isWeekendFxClosure,
    validateFrames, detectHeadAndShoulders, detectDoubleTopBottom, detectEngulfing,
    buildQuoteRates, evaluateInstrument, revalidatePick, scanUniverse,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KWeekly;
