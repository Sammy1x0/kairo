import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));

export const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

export const DEFAULT_COSTS = {
  spread: { EURUSD: 0.00008, GBPUSD: 0.00010, XAUUSD: 0.26, USDJPY: 0.012, AUDUSD: 0.00012, NZDUSD: 0.00016, USDCAD: 0.00016, USDCHF: 0.00014, BTCUSD: 30 },
  slippageFracOfSpread: 0.25, // adverse slippage per fill (entry + exit)
  commissionUsdPerLot: 7.0,   // round-turn commission per 1.00 standard lot
  rolloverSpreadMult: 1.8,    // wider spread during 21:00-22:00 UTC rollover
};

/**
 * Strictly causal frame slicer: returns only bars whose close time (t + TF_SEC[tf]) <= asOfSec.
 * Guarantees zero look-ahead from forming or future bars across all timeframes.
 */
export function sliceCausalFrames(frames, asOfSec, maxBars = 320) {
  const out = {};
  for (const tf of Object.keys(frames || {})) {
    const sec = TF_SEC[tf];
    const src = frames[tf];
    if (!sec || !Array.isArray(src)) continue;
    // Binary search for last bar with b[0] + sec <= asOfSec
    let lo = 0, hi = src.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (src[mid][0] + sec <= asOfSec) lo = mid + 1;
      else hi = mid;
    }
    const start = Math.max(0, lo - maxBars);
    out[tf] = src.slice(start, lo);
  }
  return out;
}

export function isRolloverUtc(tSec) {
  const hr = Math.floor((tSec % 86400) / 3600);
  return hr === 21;
}

export function computeCostPrice(sym, entryPrice, spreadBase, asOfSec, costs = DEFAULT_COSTS) {
  const mult = isRolloverUtc(asOfSec) ? (costs.rolloverSpreadMult || 1) : 1;
  const spread = spreadBase * mult;
  const slip = spread * (costs.slippageFracOfSpread || 0); // per side; total 2 * slip on round-trip
  const usdPer1Lot = (KRisk.usdPer(sym, entryPrice) || 1000) * 100; // usdPer() is per 0.01 lot
  const commPrice = usdPer1Lot > 0 ? (costs.commissionUsdPerLot || 0) / usdPer1Lot : 0;
  return { spread, slipPerSide: slip, commPrice, totalRoundTripCost: spread + 2 * slip + commPrice };
}

function summarizeGroup(arr) {
  const r2 = (v) => Math.round(v * 100) / 100;
  if (!arr.length) return { n: 0, wins: 0, winRate: 0, avgR: 0, totalR: 0, maxDrawdownR: 0, avgCostR: 0 };
  let wins = 0, tot = 0, eq = 0, peak = 0, maxDd = 0, costSum = 0;
  for (const t of arr) {
    tot += t.r;
    if (t.r > 0) wins++;
    eq += t.r;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDd) maxDd = peak - eq;
    costSum += t.costR || 0;
  }
  return {
    n: arr.length,
    wins,
    winRate: r2((wins / arr.length) * 100),
    avgR: r2(tot / arr.length),
    totalR: r2(tot),
    maxDrawdownR: r2(maxDd),
    avgCostR: r2(costSum / arr.length),
  };
}

function summarizeTrades(trades) {
  const n = trades.length;
  const emptySub = { n: 0, wins: 0, avgR: 0, totalR: 0 };
  if (!n) {
    return {
      n: 0, wins: 0, winRate: 0, totalR: 0, avgR: 0, profitFactor: 0, maxDrawdownR: 0, sharpeR: 0,
      avgMae: 0, avgMfe: 0, avgCostR: 0,
      byHtfAlignment: { withTrend: emptySub, counterTrend: emptySub },
      byStrategy: {},
      byEvidenceKey: {},
    };
  }
  let wins = 0, totalR = 0, grossWin = 0, grossLoss = 0, eq = 0, peak = 0, maxDd = 0, maeSum = 0, mfeSum = 0, costRSum = 0;
  const stratBuckets = {}, keyBuckets = {};
  for (const t of trades) {
    const r = t.r;
    totalR += r;
    if (r > 0) { wins++; grossWin += r; } else if (r < 0) grossLoss += Math.abs(r);
    eq += r;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDd) maxDd = peak - eq;
    maeSum += t.mae || 0;
    mfeSum += t.mfe || 0;
    costRSum += t.costR || 0;
    (stratBuckets[t.type] || (stratBuckets[t.type] = [])).push(t);
    if (t.evidenceKey) (keyBuckets[t.evidenceKey] || (keyBuckets[t.evidenceKey] = [])).push(t);
  }
  const avgR = totalR / n;
  const variance = n > 1 ? trades.reduce((s, t) => s + (t.r - avgR) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  const sharpeR = sd > 0 ? (avgR / sd) * Math.sqrt(n) : 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  const sub = (arr) => {
    if (!arr.length) return { n: 0, wins: 0, avgR: 0, totalR: 0 };
    const tot = arr.reduce((s, t) => s + t.r, 0);
    return { n: arr.length, wins: arr.filter((t) => t.r > 0).length, avgR: r2(tot / arr.length), totalR: r2(tot) };
  };
  const byStrategy = {};
  for (const k of Object.keys(stratBuckets).sort()) byStrategy[k] = summarizeGroup(stratBuckets[k]);
  const byEvidenceKey = {};
  for (const k of Object.keys(keyBuckets).sort()) byEvidenceKey[k] = summarizeGroup(keyBuckets[k]);
  return {
    n,
    wins,
    winRate: r2((wins / n) * 100),
    totalR: r2(totalR),
    avgR: r2(avgR),
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : grossWin > 0 ? Infinity : 0,
    maxDrawdownR: r2(maxDd),
    sharpeR: r2(sharpeR),
    avgMae: r2(maeSum / n),
    avgMfe: r2(mfeSum / n),
    avgCostR: r2(costRSum / n),
    byHtfAlignment: {
      withTrend: sub(trades.filter((t) => t.trendFollowing === true)),
      counterTrend: sub(trades.filter((t) => t.trendFollowing === false)),
    },
    byStrategy,
    byEvidenceKey,
  };
}

/**
 * Causal bar-by-bar replay of KEngine setups across scalp (M1), intraday (M5), swing (H1), and position (H4).
 */
export function runReplay({
  symbol,
  frames,
  horizon = "intraday",
  strategy = null,
  evidence = null,
  costs = DEFAULT_COSTS,
  news = [],
  gradeT2 = true,
  startTime = -Infinity,
  endTime = Infinity,
}) {
  const H = KEngine.CFG.horizons[horizon];
  if (!H) throw new Error(`Unknown horizon: ${horizon}`);
  const trgTf = H.trg;
  const trgSec = TF_SEC[trgTf];
  const trgBars = frames[trgTf];
  if (!Array.isArray(trgBars) || trgBars.length < 60) {
    throw new Error(`Insufficient ${trgTf} bars for ${symbol} (${trgBars ? trgBars.length : 0})`);
  }

  const baseSpread = costs.spread[symbol] ?? 0.0001;
  const seenIds = new Set();
  const trades = [];
  let openTrade = null;

  for (let i = 0; i < trgBars.length; i++) {
    const bar = trgBars[i];
    const [t, o, h, l, c] = bar;
    const closeT = t + trgSec;
    if (closeT < startTime) continue;
    if (closeT > endTime) break;

    // 1. Update open trade on this closed trigger bar
    if (openTrade && t >= openTrade.confirmedT) {
      const tr = openTrade;
      const adv = tr.dir > 0 ? (tr.entry - l) / tr.risk : (h - tr.entry) / tr.risk;
      const fav = tr.dir > 0 ? (h - tr.entry) / tr.risk : (tr.entry - l) / tr.risk;
      tr.mae = Math.max(tr.mae, adv);
      tr.mfe = Math.max(tr.mfe, fav);

      let exitReason = null, exitPrice = null;
      if (tr.expiresT && t >= tr.expiresT) {
        exitReason = "time";
        exitPrice = o - tr.dir * tr.slipPerSide;
      } else if (!tr.t1Hit) {
        if (tr.dir > 0 ? o <= tr.stopChart : o >= tr.stopChart) {
          exitReason = "stop_gap";
          exitPrice = o - tr.dir * tr.slipPerSide;
        } else if (tr.dir > 0 ? l <= tr.stopChart : h >= tr.stopChart) {
          exitReason = "stop";
          exitPrice = tr.stopChart - tr.dir * tr.slipPerSide;
        } else if (tr.dir > 0 ? h >= tr.t1Chart : l <= tr.t1Chart) {
          if (!tr.hasT2) {
            exitReason = "target1";
            exitPrice = tr.t1Chart;
          } else {
            tr.t1Hit = { price: tr.t1Chart, r: (tr.dir * (tr.t1Chart - tr.entry) - tr.costRPrice) / tr.risk };
            if (tr.dir > 0 ? h >= tr.t2Chart : l <= tr.t2Chart) {
              exitReason = "target2";
              exitPrice = tr.t2Chart;
            }
          }
        }
      } else {
        const be = tr.dir > 0 ? tr.entry + tr.spread : tr.entry - tr.spread;
        if (tr.dir > 0 ? o <= be : o >= be) {
          exitReason = "breakeven";
          exitPrice = o - tr.dir * tr.slipPerSide;
        } else if (tr.dir > 0 ? l <= be : h >= be) {
          exitReason = "breakeven";
          exitPrice = be;
        } else if (tr.dir > 0 ? h >= tr.t2Chart : l <= tr.t2Chart) {
          exitReason = "target2";
          exitPrice = tr.t2Chart;
        }
      }

      if (!exitReason && tr.expiresT && closeT >= tr.expiresT) {
        exitReason = "time";
        exitPrice = c - tr.dir * tr.slipPerSide;
      }

      if (exitReason) {
        let r = (tr.dir * (exitPrice - tr.entry) - tr.costRPrice) / tr.risk;
        if (tr.t1Hit && exitReason !== "target1") {
          r = 0.5 * tr.t1Hit.r + 0.5 * r;
        }
        const roundTripCost = tr.costRPrice + 2 * tr.slipPerSide;
        trades.push({
          id: tr.id,
          symbol,
          horizon,
          type: tr.type,
          side: tr.side,
          evidenceKey: tr.evidenceKey,
          trendFollowing: tr.trendFollowing,
          htfTrend: tr.htfTrend,
          entryT: tr.confirmedT,
          exitT: closeT,
          entry: tr.entry,
          exitPrice,
          reason: exitReason,
          r: Math.round(r * 1000) / 1000,
          mae: Math.round(tr.mae * 1000) / 1000,
          mfe: Math.round(tr.mfe * 1000) / 1000,
          costTotal: roundTripCost,
          costR: tr.risk > 0 ? Math.round((roundTripCost / tr.risk) * 1000) / 1000 : 0,
          triggerVolume: tr.triggerVolume || null,
        });
        openTrade = null;
      }
    }

    // 2. If flat, run causal KEngine.read at closeT using closed bars only
    if (!openTrade) {
      const causalFrames = sliceCausalFrames(frames, closeT);
      if (
        (causalFrames[H.ctx]?.length || 0) < KEngine.CFG.minBars ||
        (causalFrames[H.set]?.length || 0) < KEngine.CFG.minBars ||
        (causalFrames[trgTf]?.length || 0) < KEngine.CFG.minBars
      ) {
        continue;
      }
      const causalNews = news.filter((n) => n.t <= closeT);
      const costInfo = computeCostPrice(symbol, c, baseSpread, closeT, costs);
      const read = KEngine.read(symbol, causalFrames, {
        now: closeT,
        bid: c,
        spread: costInfo.spread,
        news: causalNews,
        evidence,
        closedOnly: true,
        digits: symbol === "XAUUSD" || symbol === "BTCUSD" ? 2 : symbol.endsWith("JPY") ? 3 : 5,
      });
      const hzRead = read.horizons[horizon];
      const s = hzRead && hzRead.setup;
      if (
        s &&
        (!strategy || s.type === strategy) &&
        hzRead.status === KEngine.STATUS.ENTRY &&
        s.status === KEngine.STATUS.ENTRY &&
        !seenIds.has(s.id)
      ) {
        seenIds.add(s.id);
        const entryWithSlip = s.entry + s.dir * costInfo.slipPerSide;
        const t2Chart = Number.isFinite(s.t2) ? (s.dir > 0 ? s.t2 : s.t2 - s.spread) : null;
        const hasT2 = gradeT2 && Number.isFinite(t2Chart) && s.dir * (t2Chart - s.t1Chart) > 0;
        openTrade = {
          id: s.id,
          type: s.type,
          side: s.side,
          dir: s.dir,
          evidenceKey: s.evidenceKey,
          trendFollowing: Boolean(s.trendFollowing),
          htfTrend: hzRead.trend || null,
          confirmedT: s.confirmedT,
          expiresT: s.expiresT,
          entry: entryWithSlip,
          stopChart: s.stopChart,
          t1Chart: s.t1Chart,
          t2Chart,
          hasT2,
          risk: s.risk,
          spread: costInfo.spread,
          slipPerSide: costInfo.slipPerSide,
          costRPrice: costInfo.spread + costInfo.commPrice,
          mae: 0,
          mfe: 0,
          t1Hit: null,
          triggerVolume: s.triggerVolume || null,
        };
      }
    }
  }

  return { symbol, horizon, strategy, triggerTf: trgTf, trades, summary: summarizeTrades(trades) };
}

/**
 * Builds KEngine-compatible empirical walk-forward records from OOS and Holdout summaries.
 */
export function buildWalkForwardEvidence(symbol, horizon, wfResult) {
  const sym = String(symbol || "").toUpperCase();
  const oos = wfResult.outOfSample;
  const hold = wfResult.holdout;
  const out = {};
  const hzRec = {
    oosN: oos.n,
    oosAvgR: oos.avgR,
    oosMaxDrawdownR: oos.maxDrawdownR,
    holdN: hold.n,
    holdAvgR: hold.avgR,
    avgCostR: oos.avgCostR,
    costsIncluded: true,
  };
  hzRec.verdict = KEngine.assessEvidence(hzRec).tier.toUpperCase();
  out[`${horizon}|${sym}`] = hzRec;

  const keys = new Set([
    ...Object.keys(oos.byEvidenceKey || {}),
    ...Object.keys(hold.byEvidenceKey || {}),
  ]);
  for (const k of keys) {
    const oSub = oos.byEvidenceKey?.[k] || { n: 0, avgR: 0, maxDrawdownR: 0, avgCostR: 0 };
    const hSub = hold.byEvidenceKey?.[k] || { n: 0, avgR: 0 };
    const rec = {
      oosN: oSub.n,
      oosAvgR: oSub.avgR,
      oosMaxDrawdownR: oSub.maxDrawdownR,
      holdN: hSub.n,
      holdAvgR: hSub.avgR,
      avgCostR: oSub.avgCostR,
      costsIncluded: true,
    };
    rec.verdict = KEngine.assessEvidence(rec).tier.toUpperCase();
    out[`${k}|${sym}`] = rec;
  }
  return out;
}

/**
 * Splits trigger bars into In-Sample (60%), Out-of-Sample (20%), and Holdout (20%) by timestamp
 * and runs causal replay across each window.
 */
export function walkForwardSplit(opts) {
  const { symbol = "EURUSD", frames, horizon = "intraday" } = opts;
  const H = KEngine.CFG.horizons[horizon];
  if (!H) throw new Error(`Unknown horizon: ${horizon}`);
  const trgBars = frames[H.trg] || [];
  if (trgBars.length < 100) throw new Error("Need at least 100 trigger bars for IS/OOS/Holdout split");
  const idxIS = Math.floor(trgBars.length * 0.6);
  const idxOOS = Math.floor(trgBars.length * 0.8);
  const tIS = trgBars[idxIS][0];
  const tOOS = trgBars[idxOOS][0];

  const isRes = runReplay({ ...opts, endTime: tIS });
  const oosRes = runReplay({ ...opts, startTime: tIS + 1, endTime: tOOS });
  const holdRes = runReplay({ ...opts, startTime: tOOS + 1 });

  const res = {
    inSample: isRes.summary,
    outOfSample: oosRes.summary,
    holdout: holdRes.summary,
    trades: { inSample: isRes.trades, outOfSample: oosRes.trades, holdout: holdRes.trades },
  };
  res.evidence = buildWalkForwardEvidence(symbol, horizon, res);
  res.assessment = KEngine.assessEvidence(res.evidence[`${horizon}|${String(symbol).toUpperCase()}`]);
  return res;
}

/**
 * Look-ahead bias safeguard: verifies that KEngine.read() at timestamp `asOfSec` produces
 * identical setup IDs, levels, and comparison results even when extreme future shock bars are appended after `asOfSec`.
 */
export function verifyNoLookahead(symbol, frames, asOfSec, horizon = "intraday") {
  const prefixFrames = sliceCausalFrames(frames, asOfSec);
  const fullPlusFuture = {};
  for (const tf of Object.keys(frames)) {
    const arr = (frames[tf] || []).slice();
    const sec = TF_SEC[tf];
    if (sec && arr.length) {
      const lastPx = arr[arr.length - 1][4];
      arr.push([asOfSec + sec, lastPx, lastPx * 1.15, lastPx * 0.85, lastPx * 1.12]);
      arr.push([asOfSec + 2 * sec, lastPx * 1.12, lastPx * 1.25, lastPx * 0.75, lastPx * 0.80]);
    }
    fullPlusFuture[tf] = arr;
  }
  const slicedFuture = sliceCausalFrames(fullPlusFuture, asOfSec);

  let noFutureBar = true;
  for (const tf of Object.keys(slicedFuture)) {
    const sec = TF_SEC[tf];
    for (const b of slicedFuture[tf]) {
      if (b[0] + sec > asOfSec) { noFutureBar = false; break; }
    }
  }

  const r1 = KEngine.read(symbol, prefixFrames, { now: asOfSec, closedOnly: true });
  const r2 = KEngine.read(symbol, slicedFuture, { now: asOfSec, closedOnly: true });
  const s1 = r1.horizons[horizon].setup;
  const s2 = r2.horizons[horizon].setup;
  return {
    ok:
      noFutureBar &&
      r1.horizons[horizon].status === r2.horizons[horizon].status &&
      (s1 ? s1.id : null) === (s2 ? s2.id : null) &&
      (s1 ? s1.entry : null) === (s2 ? s2.entry : null) &&
      r1.comparison.preferredHorizon === r2.comparison.preferredHorizon,
    noFutureBar,
    prefixId: s1 ? s1.id : null,
    futureId: s2 ? s2.id : null,
  };
}

export function deriveM30FromM15(m15) {
  if (!Array.isArray(m15) || m15.length < 4) return [];
  const out = [];
  for (const b of m15) {
    const t30 = Math.floor(b[0] / 1800) * 1800, last = out.length ? out[out.length - 1] : null;
    const hasVol = b.length > 5 && Number.isFinite(b[5]) && b[5] >= 0;
    if (last && last[0] === t30) {
      if (b[2] > last[2]) last[2] = b[2];
      if (b[3] < last[3]) last[3] = b[3];
      last[4] = b[4];
      if (hasVol) last[5] = (last.length > 5 ? last[5] : 0) + b[5];
    } else {
      out.push(hasVol ? [t30, b[1], b[2], b[3], b[4], b[5]] : [t30, b[1], b[2], b[3], b[4]]);
    }
  }
  return out;
}

export function deriveH4FromH1(h1) {
  if (!Array.isArray(h1) || h1.length < 8) return [];
  const out = [];
  for (const b of h1) {
    const t4 = Math.floor(b[0] / 14400) * 14400, last = out.length ? out[out.length - 1] : null;
    const hasVol = b.length > 5 && Number.isFinite(b[5]) && b[5] >= 0;
    if (last && last[0] === t4) {
      if (b[2] > last[2]) last[2] = b[2];
      if (b[3] < last[3]) last[3] = b[3];
      last[4] = b[4];
      if (hasVol) last[5] = (last.length > 5 ? last[5] : 0) + b[5];
    } else {
      out.push(hasVol ? [t4, b[1], b[2], b[3], b[4], b[5]] : [t4, b[1], b[2], b[3], b[4]]);
    }
  }
  return out;
}

export function extractSymbolFrames(raw, sym, rawFast = null) {
  const base = raw.symbols ? raw.symbols[sym]?.frames : raw.frames || raw;
  if (!base) return null;
  const out = { ...base };
  const fSym = rawFast?.symbols?.[sym];
  if (fSym) {
    for (const tf of ["M1", "M5", "M15", "M30"]) {
      if (Array.isArray(fSym[tf]) && fSym[tf].length && (!out[tf] || fSym[tf].length > out[tf].length)) {
        out[tf] = fSym[tf];
      }
    }
  }
  if (!out.M30 && Array.isArray(out.M15) && out.M15.length >= 120) {
    out.M30 = deriveM30FromM15(out.M15);
  }
  return out;
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.length === 0) {
    console.log("Usage: node backtest/replay.mjs --file <mt5.json> [--merge-fast <fast.json>] [--symbol EURUSD] [--horizon scalp|intraday|swing|position|all] [--strategy pullback|sweep|breakout|momentum|range] [--wf] [--export-evidence <out.json>]");
    process.exit(0);
  }
  const getArg = (flag, def) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
  const file = getArg("--file", "");
  const fastFile = getArg("--merge-fast", "");
  const sym = getArg("--symbol", "EURUSD").toUpperCase();
  const hz = getArg("--horizon", "intraday");
  const strat = getArg("--strategy", null);
  const exportFile = getArg("--export-evidence", "");
  const wf = args.includes("--wf");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const rawFast = fastFile ? JSON.parse(fs.readFileSync(fastFile, "utf8")) : null;
  const frames = extractSymbolFrames(raw, sym, rawFast);
  if (!frames) { console.error(`No frames found for ${sym}`); process.exit(1); }
  const horizons = hz === "all" ? Object.keys(KEngine.CFG.horizons) : [hz];
  const report = {}, exportedEvidence = {};
  for (const h of horizons) {
    try {
      if (wf) {
        const out = walkForwardSplit({ symbol: sym, frames, horizon: h, strategy: strat });
        report[h] = { inSample: out.inSample, outOfSample: out.outOfSample, holdout: out.holdout, assessment: out.assessment };
        Object.assign(exportedEvidence, out.evidence);
      } else {
        const out = runReplay({ symbol: sym, frames, horizon: h, strategy: strat });
        report[h] = out.summary;
      }
    } catch (e) {
      report[h] = { error: e.message };
    }
  }
  if (exportFile && Object.keys(exportedEvidence).length) {
    let existing = {};
    if (fs.existsSync(exportFile)) { try { existing = JSON.parse(fs.readFileSync(exportFile, "utf8")); } catch (e) {} }
    fs.writeFileSync(exportFile, JSON.stringify({ ...existing, ...exportedEvidence }, null, 2) + "\n");
  }
  console.log(JSON.stringify(horizons.length === 1 ? report[horizons[0]] : report, null, 2));
}
