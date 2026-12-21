import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));

const KJournal = require(path.join(ROOT, "kairo-journal.js"));
export const TF_SEC = { M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };

export const DEFAULT_COSTS = {
  spread: { EURUSD: 0.00008, GBPUSD: 0.00010, XAUUSD: 0.26, USDJPY: 0.012, AUDUSD: 0.00012, NZDUSD: 0.00016, USDCAD: 0.00016, USDCHF: 0.00014, BTCUSD: 30 },
  ...KRisk.COSTS,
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
  return KRisk.executionCost(sym,entryPrice,spread,costs);
}

export function summarizeTrades(trades) {
  const stats=rows=>KJournal.performance(rows.map(t=>t.r));
  const summary=stats(trades), byCondition={};
  const cells=new Map();
  for (const t of trades) {
    const key=[t.symbol,t.horizon,t.strategy,t.regime,t.side,t.session].join("|");
    if(!cells.has(key)) cells.set(key,[]);
    cells.get(key).push(t);
  }
  for(const [key,rows] of cells) byCondition[key]=stats(rows);
  const mean=field=>trades.length?trades.reduce((s,t)=>s+t[field],0)/trades.length:null;
  return {...summary,avgMae:mean("mae"),avgMfe:mean("mfe"),byCondition,
    byHtfAlignment:{withTrend:stats(trades.filter(t=>t.trendFollowing)),counterTrend:stats(trades.filter(t=>!t.trendFollowing))}};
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

  const baseSpread = costs.spread[symbol];
  if (!Number.isFinite(baseSpread) || baseSpread<0) throw Error("Missing spread for "+symbol);
  for(const [tf,rows] of Object.entries(frames)) {
    if(!TF_SEC[tf]) continue;
    if(!Array.isArray(rows) || rows.some((r,i)=>!Array.isArray(r) || r.length<5 || !Number.isFinite(r[0]) ||
       (i && r[0]<=rows[i-1][0]) || !r.slice(1,5).every(p=>Number.isFinite(p)&&p>0) ||
       Math.min(r[1],r[4])<r[3] || Math.max(r[1],r[4])>r[2])) throw Error("Invalid history "+tf);
  }
  const cache=new Map(), decisions={}, rejected={};
  let evaluated=0,missingIntervals=0;
  const seenIds = new Set();
  const trades = [];
  let openTrade = null;

  for (let i = 0; i < trgBars.length; i++) {
    const bar = trgBars[i];
    const [t, o, h, l, c] = bar;
    const closeT = t + trgSec;
    if (closeT < startTime) continue;
    if (closeT > endTime) break;

    // Match the scheduled observer. A missing interval has an unknown path,
    // including weekends. A gap in price on contiguous bars is still graded.
    if(openTrade && t!==trgBars[i-1][0]+trgSec) {
      missingIntervals++;
      openTrade=null;
    }
    // Grade through the paper journal to keep gaps, partial exits, MAE/MFE and costs identical.
    if(openTrade) {
      const [e]=openTrade.journal.update(symbol,{now:closeT},{[trgTf]:[bar]});
      if(e?.outcome) {
        const x=e.outcome;
        trades.push({id:e.id,symbol,horizon,type:e.type,side:e.side,strategy:e.strategy,regime:e.marketRegime,
          session:e.session,trendFollowing:e.trend==="with",htfTrend:openTrade.trend,
          entryT:e.confirmedT,exitT:x.exitT,entry:e.entry,exitPrice:x.exitPrice,reason:x.reason,r:x.r,
          mae:x.mae,mfe:x.mfe,costTotal:e.plan.cost.totalRoundTripCost});
        openTrade=null;
      }
    }

    // 2. If flat, run causal KEngine.read at closeT
    if (!openTrade) {
      const causalFrames = sliceCausalFrames(frames, closeT);
      if (!causalFrames[H.ctx]?.length || !causalFrames[H.set]?.length || causalFrames[trgTf].length < KEngine.CFG.minBars) {
        continue;
      }
      // Use future calendar times only when their publication time is known.
      const causalNews = news.filter(n=>Number.isFinite(n.t) && (Number.isFinite(n.knownT)?n.knownT:n.t)<=closeT)
        .map(({t,cur})=>({t,cur}));
      const costInfo = computeCostPrice(symbol, c, baseSpread, closeT, costs);
      const read = KEngine.read(symbol, causalFrames, {
        now: closeT, closedOnly: true, bid: c, cache,
        spread: costInfo.spread,
        news: causalNews,
        digits: symbol === "XAUUSD" || symbol === "BTCUSD" ? 2 : symbol.endsWith("JPY") ? 3 : 5,
      });
      // Isolate the requested horizon but rerank its viable strategies at the modeled cost.
      KEngine.select(read,s=>({plan:KRisk.economics(s,symbol,costInfo.spread,costs),blocks:[]}),
        null,{research:true,only:horizon});
      const hzRead = read.horizons[horizon];
      const s = hzRead && hzRead.setup;
      evaluated++;
      decisions[hzRead.status]=(decisions[hzRead.status]||0)+1;
      for (const block of hzRead.blocks) rejected[block.code]=(rejected[block.code]||0)+1;
      if (!s || s.confirmedT!==closeT || hzRead.status!==KEngine.STATUS.ENTRY || seenIds.has(s.id)) continue;
      seenIds.add(s.id);
      const plan=KRisk.economics(s,symbol,costInfo.spread,costs);
      if(!(plan.rr[0]>=KEngine.CFG.minRR)) {rejected.NET_RR=(rejected.NET_RR||0)+1;continue}
      // Isolated, unsized strategy simulation. Never write to a user's journal.
      let stored=null;
      const journal=KJournal.create({get:()=>stored,set:(_,v)=>{stored=v}});
      const storedSetup=journal.record({...s,singleTarget:s.singleTarget || !gradeT2},{plan},{symbol,now:closeT});
      if(!storedSetup) throw Error("Could not record replay setup");
      openTrade={journal,trend:hzRead.trend};
    }
  }

  const atBoundary=openTrade?1:0;
  const audit={evaluated,decisions,rejected,censored:missingIntervals+atBoundary,missingIntervals,atBoundary,calendarProvided:news.length>0};
  return { symbol, horizon, triggerTf: trgTf, trades, summary: {...summarizeTrades(trades),audit} };
}

/**
 * Splits trigger bars into In-Sample (60%), Out-of-Sample (20%), and Holdout (20%) by timestamp
 * and runs causal replay across each window.
 */
// Optional expanding-window evaluations. Rules stay fixed. History warms each fold,
 // open outcomes are censored at its end, and the last 20% is never read for tuning.
export function walkForwardFolds(opts,count=3) {
  const tf=KEngine.CFG.horizons[opts.horizon || "intraday"].trg, bars=opts.frames[tf], n=bars.length;
  if(!Number.isInteger(count) || count<1 || count>10 || n<100) throw Error("Invalid fold count or history");
  const at=i=>bars[Math.floor(n*(.4+.4*i/count)+1e-8)][0];
  return Array.from({length:count},(_,i)=>{
    const startTime=at(i)+1,endTime=at(i+1);
    return {startTime,endTime,...runReplay({...opts,startTime,endTime}).summary};
  });
}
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
    console.log("Usage: node backtest/replay.mjs --file <mt5.json> [--symbol EURUSD] [--horizon scalp|intraday|swing|position] [--wf]");
    process.exit(0);
  }
  const getArg = (flag, def) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
  const file = getArg("--file", "");
  const sym = getArg("--symbol", "EURUSD").toUpperCase();
  const hz = getArg("--horizon", "intraday");
  const wf = args.includes("--wf");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  let frames = raw.symbols ? raw.symbols[sym]?.frames : raw.frames || raw;
  if (frames && raw.symbols && Number.isFinite(raw.t)) {
    frames=Object.fromEntries(Object.entries(frames).map(([tf,rows])=>[tf,rows.filter(b=>b[0]+TF_SEC[tf]<=raw.t)]));
  }
  if (!frames) { console.error(`No frames found for ${sym}`); process.exit(1); }
  const out = wf ? walkForwardSplit({ symbol: sym, frames, horizon: hz }) : runReplay({ symbol: sym, frames, horizon: hz });
  console.log(JSON.stringify(wf ? { inSample: out.inSample, outOfSample: out.outOfSample, holdout: out.holdout } : out.summary, null, 2));
}
