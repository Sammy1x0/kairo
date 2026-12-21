#!/usr/bin/env node
/* Autonomous public historical OHLCV fetcher & causal walk-forward validator.
   Supports:
     - Yahoo Finance (--provider yahoo, default): actual GBPUSD=X, EURUSD=X, and GC=F (COMEX Gold Futures proxy with real volume)
     - Binance public spot (--provider binance): BTCUSDT, PAXGUSDT, EURUSDT
   All external data is strictly tagged brokerSpecific: false so it is NEVER mixed with or allowed
   to overwrite broker-specific MT5 KB.EVIDENCE. Includes local disk caching under /tmp/kairo_cache/. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { auditFrames } from "./mt5_workflow.mjs";
import { runReplay, walkForwardSplit, verifyNoLookahead, deriveM30FromM15, deriveH4FromH1 } from "./replay.mjs";

const require = createRequire(import.meta.url);
const KEngine = require("../kairo-engine.js");
const CACHE_DIR = "/tmp/kairo_cache";

export const YAHOO_SYMBOLS = {
  GBPUSD: {
    symbol: "GBPUSD",
    ticker: "GBPUSD=X",
    proxyFor: "GBPUSD",
    source: "external_yahoo_finance",
    brokerSpecific: false,
    digits: 5,
    pip: 0.0001,
    spread: 0.00018,
    slippagePips: 0.4,
    commissionPerLot: 7,
    note: "External Yahoo Finance GBPUSD=X spot reference (no broker volume; conservative 1.8 pip spread + $7/lot).",
  },
  EURUSD: {
    symbol: "EURUSD",
    ticker: "EURUSD=X",
    proxyFor: "EURUSD",
    source: "external_yahoo_finance",
    brokerSpecific: false,
    digits: 5,
    pip: 0.0001,
    spread: 0.00015,
    slippagePips: 0.4,
    commissionPerLot: 7,
    note: "External Yahoo Finance EURUSD=X spot reference (no broker volume; conservative 1.5 pip spread + $7/lot).",
  },
  XAUUSD: {
    symbol: "XAUUSD",
    ticker: "GC=F",
    proxyFor: "XAUUSD",
    source: "external_yahoo_finance",
    brokerSpecific: false,
    digits: 2,
    pip: 0.01,
    spread: 0.35,
    slippagePips: 3.0,
    commissionPerLot: 7,
    note: "External Yahoo Finance GC=F COMEX Gold Futures proxy with real volume (conservative $0.35 spread + $7/lot).",
  },
};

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

const BINANCE_TF = {
  D1:  { interval: "1d",  sec: 86400, defaultBars: 1000 },
  H4:  { interval: "4h",  sec: 14400, defaultBars: 2000 },
  H1:  { interval: "1h",  sec: 3600,  defaultBars: 2000 },
  M15: { interval: "15m", sec: 900,   defaultBars: 2000 },
  M5:  { interval: "5m",  sec: 300,   defaultBars: 1500 },
  M1:  { interval: "1m",  sec: 60,    defaultBars: 1200 },
};

const YAHOO_TF = {
  D1:  { interval: "1d",  range: "5y",  sec: 86400 },
  H1:  { interval: "1h",  range: "2y",  sec: 3600 },
  M15: { interval: "15m", range: "60d", sec: 900 },
  M5:  { interval: "5m",  range: "60d", sec: 300 },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => Math.round(v * 100) / 100;

function readCache(key, noCache) {
  if (noCache) return null;
  try {
    const p = path.join(CACHE_DIR, `${key}.json`);
    if (fs.existsSync(p) && Date.now() - fs.statSync(p).mtimeMs < 6 * 3600 * 1000) {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    }
  } catch (e) {}
  return null;
}

function writeCache(key, data, noCache) {
  if (noCache) return;
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(data));
  } catch (e) {}
}

export function normalizeBinanceKline(k) {
  return [Math.floor(Number(k[0]) / 1000), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4]), Number(k[5])];
}

export function normalizeYahooChart(json, sec, nowSec = Math.floor(Date.now() / 1000)) {
  const res = json?.chart?.result?.[0];
  const ts = res?.timestamp || [];
  const q = res?.indicators?.quote?.[0] || {};
  const opens = q.open || [], highs = q.high || [], lows = q.low || [], closes = q.close || [], vols = q.volume || [];
  const byT = new Map();
  for (let i = 0; i < ts.length; i++) {
    const t = Number(ts[i]), o = opens[i], h = highs[i], l = lows[i], c = closes[i], v = vols[i];
    if (!Number.isFinite(t) || t + sec > nowSec) continue; // drop forming bar
    if (![o, h, l, c].every(x => typeof x === "number" && Number.isFinite(x) && x > 0)) continue;
    const row = typeof v === "number" && Number.isFinite(v) && v > 0 ? [t, o, h, l, c, v] : [t, o, h, l, c];
    byT.set(t, row);
  }
  return [...byT.values()].sort((a, b) => a[0] - b[0]);
}

export async function fetchYahooChart(ticker, tf, opts = {}) {
  const spec = YAHOO_TF[tf];
  if (!spec) throw new Error(`Unsupported Yahoo timeframe: ${tf}`);
  const cacheKey = `yahoo_${ticker.replace(/[^A-Za-z0-9]/g, "_")}_${spec.interval}_${spec.range}`;
  const cached = readCache(cacheKey, opts.noCache);
  if (cached) return cached;

  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${spec.range}&interval=${spec.interval}`;
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const res = await fetchFn(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Yahoo ${ticker} ${tf} HTTP ${res.status}`);
  const json = await res.json();
  const bars = normalizeYahooChart(json, spec.sec, opts.nowSec);
  writeCache(cacheKey, bars, opts.noCache);
  if ((opts.delayMs ?? 150) > 0) await sleep(opts.delayMs ?? 150);
  return bars;
}

export async function fetchKlines(symbol, tf, targetBars, opts = {}) {
  const spec = BINANCE_TF[tf];
  if (!spec) throw new Error(`Unsupported Binance timeframe: ${tf}`);
  const maxBars = targetBars || spec.defaultBars;
  const cacheKey = `binance_${symbol}_${spec.interval}_${maxBars}`;
  if (!opts.fetchFn) {
    const cached = readCache(cacheKey, opts.noCache);
    if (cached) return cached;
  }

  const limit = 1000;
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

  const byT = new Map();
  for (const ch of chunks) {
    for (const k of ch) {
      const bar = normalizeBinanceKline(k);
      if (Number.isFinite(bar[0]) && bar.slice(1, 5).every(Number.isFinite)) byT.set(bar[0], bar);
    }
  }
  const bars = [...byT.values()].sort((a, b) => a[0] - b[0]);
  if (!opts.fetchFn) writeCache(cacheKey, bars, opts.noCache);
  return bars;
}

function maxDrawdownOf(trades) {
  let eq = 0, peak = 0, maxDD = 0;
  for (const t of trades) {
    eq += t.r || 0;
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDD) maxDD = dd;
  }
  return r2(maxDD);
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
    out[k] = { n: arr.length, wins, avgR: r2(totalR / arr.length) };
  }
  return out;
}

function summarizeAudit(audit) {
  const tfs = audit?.timeframes || {};
  let ok = true;
  const summary = {};
  for (const [tf, info] of Object.entries(tfs)) {
    const bad = (info.badOhlc || 0) + (info.nonMonotonic || 0) + (info.duplicates || 0);
    if (bad > 0) ok = false;
    summary[tf] = { count: info.count, badOhlc: info.badOhlc || 0, nonMonotonic: info.nonMonotonic || 0, from: info.from, to: info.to };
  }
  return { ok, summary };
}

export async function runPublicValidation(symbols, opts = {}) {
  const provider = opts.provider || (symbols.every(s => YAHOO_SYMBOLS[s]) ? "yahoo" : "binance");
  const results = {};

  for (const sym of symbols) {
    const meta = provider === "yahoo" ? YAHOO_SYMBOLS[sym] : EXTERNAL_SYMBOLS[sym];
    if (!meta) throw new Error(`Unknown ${provider} symbol: ${sym}`);
    const frames = {};
    const barCounts = {};

    if (provider === "yahoo") {
      const cap = { D1: 1000, H1: 2500, M15: 1800, M5: 2000 };
      for (const tf of Object.keys(YAHOO_TF)) {
        const all = await fetchYahooChart(meta.ticker, tf, opts);
        frames[tf] = all.length > cap[tf] ? all.slice(-cap[tf]) : all;
        barCounts[tf] = frames[tf].length;
      }
      if (frames.H1?.length >= 8) {
        frames.H4 = deriveH4FromH1(frames.H1);
        barCounts.H4 = frames.H4.length;
      }
      if (frames.M15?.length >= 4) {
        frames.M30 = deriveM30FromM15(frames.M15);
        barCounts.M30 = frames.M30.length;
      }
    } else {
      for (const tf of Object.keys(BINANCE_TF)) {
        frames[tf] = await fetchKlines(sym, tf, opts.bars?.[tf] || BINANCE_TF[tf].defaultBars, opts);
        barCounts[tf] = frames[tf].length;
      }
      if (frames.M15?.length >= 4) {
        frames.M30 = deriveM30FromM15(frames.M15);
        barCounts.M30 = frames.M30.length;
      }
    }

    const audit = auditFrames(sym, frames);
    const { ok: auditOk, summary: auditSummary } = summarizeAudit(audit);
    const evalHorizons = provider === "yahoo" ? ["intraday", "swing", "position"] : ["scalp", "intraday", "swing", "position"];
    const horizons = {};

    for (const hz of evalHorizons) {
      const H = KEngine.CFG.horizons[hz];
      const trgBars = frames[H.trg] || [];
      if (trgBars.length < 100) continue;
      const asOfSec = trgBars[Math.floor(trgBars.length * 0.7)][0] + KEngine.TF_SEC[H.trg];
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
        v.avgR = r2(v.totalR / v.n);
        v.totalR = r2(v.totalR);
      }

      let researchDiag = null;
      if (opts.scalpDiag && (hz === "intraday" || hz === "scalp")) {
        const beyondCfg = { ...KEngine.CFG, targetMode: "beyond" };
        const bRes = runReplay({ ...replayOpts, config: beyondCfg });
        researchDiag = {
          note: "Research-only comparison; production CFG unchanged.",
          nearest: { n: allTrades.length, avgR: allTrades.length ? r2(totalR / allTrades.length) : 0, avgCostR: allTrades.length ? r2(costR / allTrades.length) : 0 },
          beyond: { n: bRes.summary.n, avgR: bRes.summary.avgR, avgCostR: bRes.summary.avgCostR },
        };
      }

      horizons[hz] = {
        causalNoLookahead: nla.ok,
        triggerBars: trgBars.length,
        fullWindow: {
          n: allTrades.length,
          wins,
          winRate: allTrades.length ? Math.round((wins / allTrades.length) * 1000) / 10 : 0,
          avgR: allTrades.length ? r2(totalR / allTrades.length) : 0,
          totalR: r2(totalR),
          maxDrawdownR: maxDrawdownOf(allTrades),
          avgCostR: allTrades.length ? r2(costR / allTrades.length) : 0,
          byStrategy,
          byVolumeState: summarizeVolumeStates(allTrades),
        },
        walkForward: {
          inSample: { n: wf.inSample.n, avgR: wf.inSample.avgR },
          outOfSample: { n: oos.n, avgR: oos.avgR, maxDrawdownR: oos.maxDrawdownR, avgCostR: oos.avgCostR, byStrategy: oos.byStrategy },
          holdout: { n: hold.n, avgR: hold.avgR, maxDrawdownR: hold.maxDrawdownR, avgCostR: hold.avgCostR },
          empiricalStanding: wf.assessment,
        },
        researchDiag,
      };
    }

    results[sym] = { meta, barCounts, auditOk, auditSummary, horizons };
  }

  return {
    generatedAt: new Date().toISOString(),
    provider,
    source: provider === "yahoo" ? "external_yahoo_finance" : "external_binance_spot",
    brokerSpecific: false,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const provIdx = args.indexOf("--provider");
  const symIdx = args.indexOf("--symbols");
  const outIdx = args.indexOf("--out");
  const provider = provIdx >= 0 && args[provIdx + 1] ? args[provIdx + 1].toLowerCase() : "yahoo";
  const defaultSyms = provider === "yahoo" ? Object.keys(YAHOO_SYMBOLS) : Object.keys(EXTERNAL_SYMBOLS);
  const symbols = symIdx >= 0 && args[symIdx + 1] ? args[symIdx + 1].split(",").map(s => s.trim().toUpperCase()) : defaultSyms;
  const outPath = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : null;
  const report = await runPublicValidation(symbols, {
    provider,
    noCache: args.includes("--no-cache"),
    scalpDiag: args.includes("--scalp-diag"),
  });
  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`Wrote validation report to ${outPath}`);
  }
  for (const [sym, info] of Object.entries(report.results)) {
    console.log(`=== ${sym} (source: ${info.meta.source}, auditOk: ${info.auditOk}) ===`);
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
        ...(h.researchDiag ? { diag: h.researchDiag } : {}),
      });
    }
  }
}
