#!/usr/bin/env node
/* Kairo 24/7 Autonomous Market Intelligence Runner (Track 18):
   Runs continuously on GitHub Actions (independent of phone/browser) across all 20 canonical instruments:
   - 9 JustMarkets MT5 broker symbols from Sammy1x0/kairo `feed` branch (mt5.json / live.json / fast.json).
   - 11 external FX crosses from Yahoo Finance public chart API (strictly tagged external_ref).
   Writes `data/intel-snapshot.json` with health metrics, latency, freshness, MTF summaries & revalidated setups.
   Zero external npm dependencies. Paper only; never executes trades or fabricates prices. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const Kairo = require(path.join(ROOT, "kairo-core.js"));
const KIntermarket = require(path.join(ROOT, "kairo-intermarket.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KWeekly = require(path.join(ROOT, "kairo-weekly.js"));
const KIntel = require(path.join(ROOT, "kairo-intel.js"));

globalThis.Kairo = Kairo;
globalThis.KIntermarket = KIntermarket;
globalThis.KEngine = KEngine;
globalThis.KRisk = KRisk;
globalThis.KWeekly = KWeekly;

const RAW = "https://raw.githubusercontent.com/Sammy1x0/kairo/feed/";
const YAHOO_MAP = {
  EURGBP: "EURGBP=X", EURJPY: "EURJPY=X", GBPJPY: "GBPJPY=X", AUDJPY: "AUDJPY=X",
  EURAUD: "EURAUD=X", GBPAUD: "GBPAUD=X", EURCHF: "EURCHF=X", CADJPY: "CADJPY=X",
  CHFJPY: "CHFJPY=X", AUDCAD: "AUDCAD=X", NZDJPY: "NZDJPY=X",
};

async function fetchJson(url, timeoutMs = 15000) {
  const c = new AbortController();
  const tm = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { "User-Agent": "Kairo-Intel/1.0" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(tm);
  }
}

async function fetchYahoo(sym, interval, range) {
  const ticker = YAHOO_MAP[sym];
  if (!ticker) return [];
  const j = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`, 12000);
  const res = j && j.chart && j.chart.result && j.chart.result[0];
  if (!res || !Array.isArray(res.timestamp) || !res.indicators || !res.indicators.quote || !res.indicators.quote[0]) return [];
  const q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if ([o, h, l, c].every(Number.isFinite)) out.push([res.timestamp[i], o, h, l, c, q.volume && Number.isFinite(q.volume[i]) ? q.volume[i] : 0]);
  }
  return out;
}

function deriveH4(h1) {
  const out = [];
  for (const b of h1 || []) {
    const t4 = Math.floor(b[0] / 14400) * 14400;
    const last = out.length ? out[out.length - 1] : null;
    if (last && last[0] === t4) { if (b[2] > last[2]) last[2] = b[2]; if (b[3] < last[3]) last[3] = b[3]; last[4] = b[4]; last[5] = (last[5] || 0) + (b[5] || 0); }
    else out.push([t4, b[1], b[2], b[3], b[4], b[5] || 0]);
  }
  return out;
}

async function main() {
  const t0 = Date.now();
  const nowMs = Date.now();
  const errors = [];
  const symbols = {};
  let brokerOk = false, externalOk = false;
  let news = [];

  try {
    const [mt5, live] = await Promise.all([
      fetchJson(`${RAW}mt5.json?t=${t0}`).catch(e => { errors.push(`mt5.json: ${e.message}`); return null; }),
      fetchJson(`${RAW}live.json?t=${t0}`).catch(e => { errors.push(`live.json: ${e.message}`); return null; }),
    ]);
    if (live && Array.isArray(live.news)) {
      news = live.news.filter(n => Array.isArray(n) && n.length >= 3).map(n => ({ t: n[0], cur: String(n[1]), name: String(n[2]) }));
    }
    if (mt5 && mt5.symbols) {
      brokerOk = true;
      for (const sym of KWeekly.BROKER_SYMBOLS) {
        const d = mt5.symbols[sym];
        if (!d || !d.frames) continue;
        const frames = d.frames;
        const bid = Number.isFinite(d.bid) ? d.bid : null;
        const lv = live && live.symbols && live.symbols[sym];
        const px = lv && Number.isFinite(lv.bid) ? lv.bid : bid;
        const spread = lv && Number.isFinite(lv.ask) && Number.isFinite(lv.bid) ? Math.max(0, lv.ask - lv.bid) : (KWeekly.TYPICAL_SPREAD[sym] || 0);
        const m15 = frames.M15;
        const lastT = Array.isArray(m15) && m15.length ? m15[m15.length - 1][0] : null;
        const ageMin = lastT ? Math.max(0, Math.round((nowMs / 1000 - lastT) / 60)) : null;
        const closed = Boolean(lastT && nowMs / 1000 - lastT > 2700);
        const mtf = KEngine.read(sym, frames, { bid: px, spread, news });
        const hz = mtf ? mtf.auto : null;
        const ho = mtf && hz && mtf.horizons ? mtf.horizons[hz] : null;
        const steps = ho && Array.isArray(ho.steps) ? ho.steps : [];
        const side = ho ? (ho.setup ? ho.setup.side : ho.candidate ? ho.candidate.side : null) : null;
        symbols[sym] = {
          symbol: sym, source: "broker_mt5", broker: true, price: px, spread, ageMin, marketClosed: closed,
          freshness: closed ? "closed" : (ageMin != null && ageMin <= 5 ? "fresh" : ageMin != null && ageMin <= 20 ? "delayed" : "stale"),
          horizon: hz, status: ho ? (ho.shown || ho.status) : null, readiness: ho ? (ho.executionState || ho.status) : "NO READ",
          side, stepsDone: steps.filter(s => s && s.done).length, stepsTotal: steps.length || 6,
          dailyTrend: mtf && mtf.daily ? mtf.daily.trend : null, lastCandleT: lastT, updatedAtMs: nowMs,
        };
      }
    }
  } catch (e) {
    errors.push(`broker: ${e.message}`);
  }

  // External reference FX crosses (bounded concurrency, no secrets)
  let extHits = 0;
  for (const sym of KWeekly.EXTERNAL_SYMBOLS) {
    try {
      const [d1, h1] = await Promise.all([fetchYahoo(sym, "1d", "1y"), fetchYahoo(sym, "60m", "2mo")]);
      if (d1.length >= 30 && h1.length >= 40) {
        const h4 = deriveH4(h1);
        const lastT = h1[h1.length - 1][0];
        const ageMin = Math.max(0, Math.round((nowMs / 1000 - lastT) / 60));
        const closed = nowMs / 1000 - lastT > 3600 * 6;
        symbols[sym] = {
          symbol: sym, source: "external_ref", broker: false, price: h1[h1.length - 1][4],
          spread: KWeekly.TYPICAL_SPREAD[sym] || 0, ageMin, marketClosed: closed,
          freshness: closed ? "closed" : ageMin <= 120 ? "delayed" : "stale",
          horizon: "swing", status: "REFERENCE", readiness: "EXTERNAL — VERIFY",
          side: null, stepsDone: 0, stepsTotal: 6, lastCandleT: lastT, updatedAtMs: nowMs,
          bars: { D1: d1.length, H4: h4.length, H1: h1.length },
        };
        extHits++;
      }
    } catch (e) {
      errors.push(`${sym}: ${e.message}`);
    }
  }
  externalOk = extHits > 0;

  const snap = {
    version: "intel-1.0",
    backend: "github_actions_24_7",
    paperOnly: true,
    generatedAtUtc: new Date(nowMs).toISOString().slice(0, 19).replace("T", " ") + " UTC",
    generatedAtMs: nowMs,
    latencyMs: Date.now() - t0,
    health: {
      brokerOk,
      externalOk,
      totalSymbols: KIntel.REGISTRY.length,
      analyzedCount: Object.keys(symbols).length,
      errors: errors.slice(0, 10),
    },
    symbols,
  };

  if (process.argv.includes("--dry-run")) {
    console.log(JSON.stringify({ ok: true, dryRun: true, health: snap.health, latencyMs: snap.latencyMs }));
    return;
  }
  const outPath = path.join(ROOT, "data", "intel-snapshot.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(snap, null, 2));
  console.log(`Wrote ${outPath} (${snap.health.analyzedCount}/${snap.health.totalSymbols} symbols, ${snap.latencyMs}ms)`);
}

main().catch(e => { console.error(e); process.exit(1); });
