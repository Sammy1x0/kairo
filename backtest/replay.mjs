import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));

export const TF_SEC = { M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };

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

function summarizeTrades(trades) {
  const n = trades.length;
  if (!n) {
    const empty = {n:0,wins:0,avgR:null,totalR:0};
    return {...empty,winRate:null,profitFactor:null,maxDrawdownR:0,sharpeR:null,avgMae:null,avgMfe:null,
      byHtfAlignment:{withTrend:{...empty},counterTrend:{...empty}}};
  }
  let wins = 0, totalR = 0, grossWin = 0, grossLoss = 0, eq = 0, peak = 0, maxDd = 0, maeSum = 0, mfeSum = 0;
  for (const t of trades) {
    const r = t.r;
    totalR += r;
    if (r > 0) { wins++; grossWin += r; } else if (r < 0) grossLoss += Math.abs(r);
    eq += r;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDd) maxDd = peak - eq;
    maeSum += t.mae || 0;
    mfeSum += t.mfe || 0;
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
    byHtfAlignment: {
      withTrend: sub(trades.filter((t) => t.trendFollowing === true)),
      counterTrend: sub(trades.filter((t) => t.trendFollowing === false)),
    },
  };
}

/**
 * Causal bar-by-bar replay of KEngine setups on M1/M5/M15 trigger bars with higher-timeframe context.
 */
export function runReplay({
  symbol,
  frames,
  horizon = "intraday",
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
        trades.push({
          id: tr.id,
          symbol,
          horizon,
          type: tr.type,
          side: tr.side,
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
          costTotal: tr.costRPrice,
        });
        openTrade = null;
      }
    }

    // 2. If flat, run causal KEngine.read at closeT
    if (!openTrade) {
      const causalFrames = sliceCausalFrames(frames, closeT);
      if (!causalFrames[H.ctx]?.length || !causalFrames[H.set]?.length || causalFrames[trgTf].length < KEngine.CFG.minBars) {
        continue;
      }
      const causalNews = news.filter((n) => n.t <= closeT);
      const costInfo = computeCostPrice(symbol, c, baseSpread, closeT, costs);
      const read = KEngine.read(symbol, causalFrames, {
        now: closeT, closedOnly: true, bid: c,
        spread: costInfo.spread,
        news: causalNews,
        digits: symbol === "XAUUSD" || symbol === "BTCUSD" ? 2 : symbol.endsWith("JPY") ? 3 : 5,
      });
      const hzRead = read.horizons[horizon];
      const s = hzRead && hzRead.setup;
      if (s && hzRead.status === KEngine.STATUS.ENTRY && s.status === KEngine.STATUS.ENTRY && !seenIds.has(s.id)) {
        seenIds.add(s.id);
        const entryWithSlip = s.entry + s.dir * costInfo.slipPerSide;
        const t2Chart = Number.isFinite(s.t2) ? (s.dir > 0 ? s.t2 : s.t2 - s.spread) : null;
        const hasT2 = gradeT2 && Number.isFinite(t2Chart) && s.dir * (t2Chart - s.t1Chart) > 0;
        openTrade = {
          id: s.id,
          type: s.type,
          side: s.side,
          dir: s.dir,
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
        };
      }
    }
  }

  return { symbol, horizon, triggerTf: trgTf, trades, summary: summarizeTrades(trades) };
}

/**
 * Splits trigger bars into In-Sample (60%), Out-of-Sample (20%), and Holdout (20%) by timestamp
 * and runs causal replay across each window.
 */
export function walkForwardSplit(opts) {
  const { frames, horizon = "intraday" } = opts;
  const H = KEngine.CFG.horizons[horizon];
  const trgBars = frames[H.trg] || [];
  if (trgBars.length < 100) throw new Error("Need at least 100 trigger bars for IS/OOS/Holdout split");
  const idxIS = Math.floor(trgBars.length * 0.6);
  const idxOOS = Math.floor(trgBars.length * 0.8);
  const tIS = trgBars[idxIS][0];
  const tOOS = trgBars[idxOOS][0];

  const isRes = runReplay({ ...opts, endTime: tIS });
  const oosRes = runReplay({ ...opts, startTime: tIS + 1, endTime: tOOS });
  const holdRes = runReplay({ ...opts, startTime: tOOS + 1 });

  return {
    inSample: isRes.summary,
    outOfSample: oosRes.summary,
    holdout: holdRes.summary,
    trades: { inSample: isRes.trades, outOfSample: oosRes.trades, holdout: holdRes.trades },
  };
}

/**
 * Look-ahead bias safeguard: verifies that KEngine.read() at timestamp `asOfSec` produces
 * identical setup IDs and levels whether future bars after `asOfSec` exist in `frames` or not.
 */
export function verifyNoLookahead(symbol, frames, asOfSec, horizon = "intraday") {
  // Independent linear reference path, unlike the binary-search slicer under test.
  const prefixFrames = Object.fromEntries(Object.entries(frames).filter(([tf]) => TF_SEC[tf])
    .map(([tf, bars]) => [tf, bars.filter(b => b[0] + TF_SEC[tf] <= asOfSec).slice(-320)]));
  const fullPlusFuture = {};
  for (const tf of Object.keys(frames)) fullPlusFuture[tf] = frames[tf];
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
    ok: noFutureBar && JSON.stringify(prefixFrames) === JSON.stringify(slicedFuture) &&
      JSON.stringify(r1.horizons[horizon]) === JSON.stringify(r2.horizons[horizon]),
    noFutureBar,
    prefixId: s1 ? s1.id : null,
    futureId: s2 ? s2.id : null,
  };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.length === 0) {
    console.log("Usage: node backtest/replay.mjs --file <mt5.json> [--symbol EURUSD] [--horizon scalp|intraday|swing] [--wf]");
    process.exit(0);
  }
  const getArg = (flag, def) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
  const file = getArg("--file", "");
  const sym = getArg("--symbol", "EURUSD").toUpperCase();
  const hz = getArg("--horizon", "intraday");
  const wf = args.includes("--wf");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const frames = raw.symbols ? raw.symbols[sym]?.frames : raw.frames || raw;
  if (!frames) { console.error(`No frames found for ${sym}`); process.exit(1); }
  const out = wf ? walkForwardSplit({ symbol: sym, frames, horizon: hz }) : runReplay({ symbol: sym, frames, horizon: hz });
  console.log(JSON.stringify(wf ? { inSample: out.inSample, outOfSample: out.outOfSample, holdout: out.holdout } : out.summary, null, 2));
}
