#!/usr/bin/env node
/* Autonomous public historical OHLCV fetcher & causal walk-forward validator.
   Uses free, unauthenticated Binance public spot REST klines (https://api.binance.com/api/v3/klines)
   so research and walk-forward validation can run without a Windows PC, MT5 terminal, or paid VPS.
   External spot data is ALWAYS tagged source: "external_binance_spot", brokerSpecific: false
   to keep it strictly separated from broker-specific MT5 feeds.
   Note: Stooq returned a PoW bot check (not bypassed) and Yahoo Finance returned HTTP 429. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { auditFrames } from "./mt5_workflow.mjs";
import { runReplay, walkForwardSplit, verifyNoLookahead, deriveM30FromM15 } from "./replay.mjs";

const require = createRequire(import.meta.url);
const KEngine = require("../kairo-engine.js");

export const EXTERNAL_SYMBOLS = {
  BTCUSDT: {
    symbol: "BTCUSDT",
    proxyFor: "BTCUSD",
    source: "external_binance_spot",
    brokerSpecific: false,
    digits: 2,
    pip: 1.0,
    spread: 5.0,
    slippagePips: 0.5,
    commissionPerLot: 0,
    note: "Spot BTC/USDT with conservative $5.00 spread + 0.5 slippage proxy (no MT5 commission/swap).",
  },
  PAXGUSDT: {
    symbol: "PAXGUSDT",
    proxyFor: "XAUUSD",
    source: "external_binance_spot",
    brokerSpecific: false,
    digits: 2,
    pip: 0.01,
    spread: 0.50,
    slippagePips: 5.0,
    commissionPerLot: 0,
    note: "Tokenized gold PAXG/USDT proxy for XAUUSD; wider conservative $0.50 spread than MT5 ECN.",
  },
  EURUSDT: {
    symbol: "EURUSDT",
    proxyFor: "EURUSD",
    source: "external_binance_spot",
    brokerSpecific: false,
    digits: 5,
    pip: 0.0001,
    spread: 0.00025,
    slippagePips: 0.5,
    commissionPerLot: 0,
    note: "Spot EUR/USDT proxy for EURUSD; conservative 2.5 pip spread, excludes FX swap/rollover markup.",
  },
};

const TF_MAP = {
  D1:  { interval: "1d",  sec: 86400, defaultBars: 1000 },
  H4:  { interval: "4h",  sec: 14400, defaultBars: 2000 },
  H1:  { interval: "1h",  sec: 3600,  defaultBars: 2000 },
  M15: { interval: "15m", sec: 900,   defaultBars: 2000 },
  M5:  { interval: "5m",  sec: 300,   defaultBars: 1500 },
  M1:  { interval: "1m",  sec: 60,    defaultBars: 1200 },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function normalizeBinanceKline(k) {
  // Binance kline: [openTimeMs, o, h, l, c, vol, closeTimeMs, ...]
  return [
    Math.floor(Number(k[0]) / 1000),
    Number(k[1]),
    Number(k[2]),
    Number(k[3]),
    Number(k[4]),
    Number(k[5]),
  ];
}

export async function fetchKlines(symbol, tf, targetBars, opts = {}) {
  const spec = TF_MAP[tf];
  if (!spec) throw new Error(`Unsupported timeframe: ${tf}`);
  const limit = 1000;
  const maxBars = targetBars || spec.defaultBars;
  const nowMs = opts.nowMs ?? Date.now();
  const delayMs = opts.delayMs ?? 120;
  const fetchFn = opts.fetchFn || globalThis.fetch;

  let endTime = nowMs;
  const chunks = [];
  let fetched = 0;

  while (fetched < maxBars) {
    const reqLimit = Math.min(limit, maxBars - fetched);
    const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${spec.interval}&limit=${reqLimit}&endTime=${endTime}`;
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`Binance ${symbol} ${tf} HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || !data.length) break;

    const closed = data.filter(k => Number(k[6]) <= nowMs);
    if (!closed.length) break;
    chunks.push(closed);
    fetched += closed.length;

    const oldestOpenMs = Number(data[0][0]);
    if (data.length < reqLimit || oldestOpenMs >= endTime) break;
    endTime = oldestOpenMs - 1;
    if (delayMs > 0) await sleep(delayMs);
  }

  // Deduplicate by open timestamp and sort ascending
  const byT = new Map();
  for (const ch of chunks) {
    for (const k of ch) {
      const bar = normalizeBinanceKline(k);
      if (Number.isFinite(bar[0]) && bar.slice(1, 5).every(Number.isFinite)) byT.set(bar[0], bar);
    }
  }
  return [...byT.values()].sort((a, b) => a[0] - b[0]);
}

function summarizeVolumeStates(trades) {
  const buckets = { expanding: [], normal: [], thin: [], unknown: [] };
  for (const tr of trades || []) {
    const st = tr.triggerVolume && tr.triggerVolume.state ? tr.triggerVolume.state : "unknown";
    (buckets[st] || buckets.unknown).push(tr);
  }
  const out = {};
  for (const [k, arr] of Object.entries(buckets)) {
    if (!arr.length) { out[k] = { n: 0, wins: 0, avgR: 0 }; continue; }
    const wins = arr.filter(x => x.r > 0).length;
    const totalR = arr.reduce((s, x) => s + (x.r || 0), 0);
    out[k] = { n: arr.length, wins, avgR: Math.round((totalR / arr.length) * 100) / 100 };
  }
  return out;
}

export async function runPublicValidation(symbols, opts = {}) {
  const results = {};
  for (const sym of symbols) {
    const meta = EXTERNAL_SYMBOLS[sym];
    if (!meta) throw new Error(`Unknown external symbol: ${sym}`);
    const frames = {};
    const barCounts = {};
    for (const tf of Object.keys(TF_MAP)) {
      const target = opts.bars?.[tf] || TF_MAP[tf].defaultBars;
      frames[tf] = await fetchKlines(sym, tf, target, opts);
      barCounts[tf] = frames[tf].length;
    }
    if (frames.M15 && frames.M15.length >= 2) {
      frames.M30 = deriveM30FromM15(frames.M15);
      barCounts.M30 = frames.M30.length;
    }
    const audit = auditFrames(frames);
    const horizons = {};
    for (const hz of ["scalp", "intraday", "swing", "position"]) {
      const H = KEngine.CFG.horizons[hz];
      const trgBars = frames[H.trg] || [];
      const asOfSec = trgBars.length > 80 ? trgBars[Math.floor(trgBars.length * 0.7)][0] + KEngine.TF_SEC[H.trg] : (trgBars.at(-1)?.[0] || 0);
      const replayOpts = {
        symbol: sym,
        frames,
        horizon: hz,
        digits: meta.digits,
        pip: meta.pip,
        spread: meta.spread,
        slippagePips: meta.slippagePips,
        commissionPerLot: meta.commissionPerLot,
        rolloverMult: 1.0,
        closedOnly: true,
      };
      const nla = verifyNoLookahead(sym, frames, asOfSec, hz);
      const wf = walkForwardSplit(replayOpts);
      const allTrades = [...(wf.trades?.inSample || []), ...(wf.trades?.outOfSample || []), ...(wf.trades?.holdout || [])];
      const oos = wf.outOfSample || { n: 0, avgR: 0, maxDrawdownR: 0, avgCostR: 0 };
      const hold = wf.holdout || { n: 0, avgR: 0 };
      const wins = allTrades.filter(t => t.r > 0).length;
      const totalR = allTrades.reduce((a, t) => a + (t.r || 0), 0);
      const costR = allTrades.reduce((a, t) => a + (t.costR || 0), 0);
      const byStrategy = {};
      for (const tr of allTrades) {
        const k = tr.type || "unknown";
        if (!byStrategy[k]) byStrategy[k] = { n: 0, wins: 0, totalR: 0 };
        byStrategy[k].n++;
        if (tr.r > 0) byStrategy[k].wins++;
        byStrategy[k].totalR += tr.r || 0;
      }
      for (const v of Object.values(byStrategy)) {
        v.avgR = Math.round((v.totalR / v.n) * 100) / 100;
        v.totalR = Math.round(v.totalR * 100) / 100;
      }
      const empirical = wf.assessment || KEngine.assessEvidence({
        oosN: oos.n,
        oosAvgR: oos.avgR,
        holdN: hold.n,
        holdAvgR: hold.avgR,
        maxDrawdownR: oos.maxDrawdownR,
        avgCostR: oos.avgCostR,
        costsIncluded: true,
        verdict: oos.n >= 30 ? (oos.avgR > 0.05 ? "VALIDATED" : oos.avgR <= -0.05 ? "REJECTED" : "INCONCLUSIVE") : "INCONCLUSIVE",
      });
      horizons[hz] = {
        causalNoLookahead: nla.ok,
        triggerBars: trgBars.length,
        fullWindow: {
          n: allTrades.length,
          wins,
          winRate: allTrades.length ? Math.round((wins / allTrades.length) * 1000) / 10 : 0,
          avgR: allTrades.length ? Math.round((totalR / allTrades.length) * 100) / 100 : 0,
          totalR: Math.round(totalR * 100) / 100,
          avgCostR: allTrades.length ? Math.round((costR / allTrades.length) * 100) / 100 : 0,
          byStrategy,
          byVolumeState: summarizeVolumeStates(allTrades),
        },
        walkForward: {
          inSample: wf.inSample.n !== undefined ? { n: wf.inSample.n, avgR: wf.inSample.avgR } : null,
          outOfSample: { n: oos.n, avgR: oos.avgR, maxDrawdownR: oos.maxDrawdownR, avgCostR: oos.avgCostR, byStrategy: oos.byStrategy },
          holdout: { n: hold.n, avgR: hold.avgR, maxDrawdownR: hold.maxDrawdownR, avgCostR: hold.avgCostR },
          empiricalStanding: empirical,
        },
      };
    }
    results[sym] = {
      meta,
      barCounts,
      auditOk: audit.ok,
      auditSummary: Object.fromEntries(Object.entries(audit.timeframes || {}).map(([k, v]) => [k, { count: v.count, badOhlc: v.badOhlc, nonMonotonic: v.nonMonotonic, from: v.from, to: v.to }])),
      horizons,
    };
  }
  return {
    generatedAt: new Date().toISOString(),
    source: "external_binance_spot",
    brokerSpecific: false,
    skippedSources: [
      { source: "stooq.com", reason: "PoW bot verification gate (not bypassed)" },
      { source: "query1.finance.yahoo.com", reason: "HTTP 429 rate limited" },
    ],
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const symIdx = args.indexOf("--symbols");
  const outIdx = args.indexOf("--out");
  const symbols = symIdx >= 0 && args[symIdx + 1] ? args[symIdx + 1].split(",").map(s => s.trim().toUpperCase()) : Object.keys(EXTERNAL_SYMBOLS);
  const outPath = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : null;
  const report = await runPublicValidation(symbols);
  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`Wrote external validation report to ${outPath}`);
  }
  for (const [sym, info] of Object.entries(report.results)) {
    console.log(`=== ${sym} (proxyFor: ${info.meta.proxyFor}, source: ${info.meta.source}, auditOk: ${info.auditOk}) ===`);
    console.log("  bars:", info.barCounts);
    for (const [hz, h] of Object.entries(info.horizons)) {
      console.log(`  ${hz}:`, {
        nla: h.causalNoLookahead,
        n: h.fullWindow.n,
        avgR: h.fullWindow.avgR,
        maxDD: h.fullWindow.maxDrawdownR,
        costR: h.fullWindow.avgCostR,
        oosN: h.walkForward.outOfSample.n,
        oosAvgR: h.walkForward.outOfSample.avgR,
        holdN: h.walkForward.holdout.n,
        holdAvgR: h.walkForward.holdout.avgR,
        tier: h.walkForward.empiricalStanding.tier,
        strats: Object.fromEntries(Object.entries(h.fullWindow.byStrategy || {}).map(([k, v]) => [k, `${v.n}:${v.avgR}R`])),
        vol: Object.fromEntries(Object.entries(h.fullWindow.byVolumeState || {}).filter(([, v]) => v.n > 0).map(([k, v]) => [k, `${v.n}:${v.avgR}R`])),
      });
    }
  }
}
