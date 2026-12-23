#!/usr/bin/env node
/* Independent Weekly Swing Scanner (Phase A).
   - Reads JustMarkets MT5 feed branch (mt5.json + live.json) strictly READ-ONLY for the 9 broker symbols.
   - Expands coverage with 11 FX crosses via Twelve Data (if TWELVE_KEY is set, paced 8.2s/req) or
     Yahoo Finance public endpoint (server-side only, 6h disk cache, 250ms pacing).
   - Never mixes providers for a symbol, never modifies feed branch/KairoFeed/VPS, never places trades. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { deriveH4FromH1, deriveM30FromM15 } from "../backtest/replay.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..");
const KIntermarket = require(path.join(ROOT, "kairo-intermarket.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KWeekly = require(path.join(ROOT, "kairo-weekly.js"));
globalThis.KIntermarket = KIntermarket;
globalThis.KEngine = KEngine;
globalThis.KRisk = KRisk;
globalThis.KWeekly = KWeekly;

const REPO = process.env.GITHUB_REPOSITORY || "Sammy1x0/kairo";
const GH_TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
const TWELVE_KEY = process.env.TWELVE_KEY || "";
const CACHE_DIR = "/tmp/kairo_weekly_cache";
const CACHE_TTL_MS = 6 * 3600 * 1000;
const OUT_PATH = process.env.WEEKLY_OUT || path.join(ROOT, "data", "weekly-scan.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

function readCache(key) {
  try {
    const p = path.join(CACHE_DIR, `${key}.json`);
    if (!fs.existsSync(p)) return null;
    const st = fs.statSync(p);
    if (Date.now() - st.mtimeMs > CACHE_TTL_MS) return null;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) { return null; }
}
function writeCache(key, data) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(data));
  } catch (e) {}
}

async function fetchJson(url, headers = {}, timeoutMs = 15000) {
  const c = new AbortController();
  const tm = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(tm); }
}

async function fetchFeedReadOnly(name) {
  if (GH_TOKEN) {
    try {
      return await fetchJson(`https://api.github.com/repos/${REPO}/contents/${name}?ref=feed`, {
        accept: "application/vnd.github.raw+json",
        authorization: `Bearer ${GH_TOKEN}`,
        "user-agent": "kairo-weekly-scanner",
      });
    } catch (e) {}
  }
  return await fetchJson(`https://raw.githubusercontent.com/${REPO}/feed/${name}?t=${nowSec()}`);
}

function mergeTail(full, tail) {
  if (!Array.isArray(full) || !full.length) return full;
  if (!Array.isArray(tail) || !tail.length || tail[0][0] > full[full.length - 1][0]) return full;
  const out = full.slice();
  for (const b of tail) {
    while (out.length && out[out.length - 1][0] >= b[0]) out.pop();
    out.push(b);
  }
  return out;
}

async function loadBrokerItems() {
  const items = [];
  let news = [];
  try {
    const mt5 = await fetchFeedReadOnly("mt5.json");
    if (!mt5 || !mt5.symbols) return { items, news, feedTime: null };
    let lv = null;
    try { lv = await fetchFeedReadOnly("live.json"); } catch (e) {}
    if (lv && Array.isArray(lv.news)) {
      news = lv.news.filter((n) => Array.isArray(n) && n[0] >= nowSec() - 1800).map((n) => ({ t: n[0], cur: String(n[1]), name: String(n[2]) }));
    }
    const feedTime = lv && lv.t >= mt5.t ? lv.t : mt5.t;
    for (const sym of KWeekly.BROKER_SYMBOLS) {
      const d = mt5.symbols[sym];
      if (!d || !d.frames) continue;
      const l = lv && lv.t >= mt5.t && lv.symbols ? lv.symbols[sym] : null;
      const frames = {};
      for (const tf of ["D1", "H4", "H1", "M15"]) {
        if (Array.isArray(d.frames[tf])) frames[tf] = l && Array.isArray(l[tf]) ? mergeTail(d.frames[tf], l[tf]) : d.frames[tf];
      }
      if (!frames.M30 && Array.isArray(frames.M15) && frames.M15.length >= 120) frames.M30 = deriveM30FromM15(frames.M15);
      items.push({
        symbol: sym,
        frames,
        bid: l && Number.isFinite(l.bid) ? l.bid : (Number.isFinite(d.bid) ? d.bid : null),
        ask: l && Number.isFinite(l.ask) ? l.ask : null,
        brokerSpecific: true,
        provider: "justmarkets_mt5",
        closedOnly: false,
      });
    }
    return { items, news, feedTime };
  } catch (e) {
    console.warn("Broker feed unavailable:", e.message);
    return { items, news, feedTime: null };
  }
}

function normalizeYahoo(json, tfSec) {
  const res = json && json.chart && json.chart.result && json.chart.result[0];
  if (!res || !Array.isArray(res.timestamp) || !res.indicators || !res.indicators.quote || !res.indicators.quote[0]) return [];
  const ts = res.timestamp, q = res.indicators.quote[0];
  const cutoff = nowSec();
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i], o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    if (o <= 0 || h < l) continue;
    if (t + tfSec > cutoff) continue; // strictly closed bars
    out.push([t, o, h, l, c]);
  }
  // Ensure strictly monotonic timestamps
  const dedup = new Map(out.map((b) => [b[0], b]));
  return [...dedup.values()].sort((a, b) => a[0] - b[0]);
}

async function fetchYahooPair(sym) {
  const ck = `yahoo_${sym}`;
  const hit = readCache(ck);
  if (hit && hit.D1 && hit.H1) return hit;
  const ticker = `${sym}=X`;
  const headers = { "User-Agent": "Mozilla/5.0" };
  const d1Json = await fetchJson(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`, headers);
  await sleep(180);
  const h1Json = await fetchJson(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=60d&interval=1h`, headers);
  const D1 = normalizeYahoo(d1Json, 86400);
  const H1 = normalizeYahoo(h1Json, 3600);
  const H4 = deriveH4FromH1(H1);
  const res = { D1, H4, H1 };
  if (D1.length >= 55 && H1.length >= 70) writeCache(ck, res);
  return res;
}

let lastTwelveMs = 0;
async function fetchTwelvePair(sym) {
  const ck = `twelve_${sym}`;
  const hit = readCache(ck);
  if (hit && hit.D1 && hit.H1) return hit;
  const pair = `${sym.slice(0, 3)}/${sym.slice(3)}`;
  const req = async (interval, outputsize) => {
    const wait = 8200 - (Date.now() - lastTwelveMs);
    if (wait > 0) await sleep(wait);
    lastTwelveMs = Date.now();
    const d = await fetchJson(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair)}&interval=${interval}&outputsize=${outputsize}&timezone=UTC&order=asc&apikey=${encodeURIComponent(TWELVE_KEY)}`);
    if (!d || d.status === "error" || !Array.isArray(d.values)) throw new Error(d && d.message ? d.message : "Twelve Data error");
    return d.values.map((v) => [Date.parse(v.datetime.replace(" ", "T") + (v.datetime.length > 10 ? "Z" : "T00:00:00Z")) / 1000, +v.open, +v.high, +v.low, +v.close]);
  };
  const D1 = await req("1day", 200);
  const H4 = await req("4h", 250);
  const H1 = await req("1h", 400);
  const res = { D1, H4, H1 };
  writeCache(ck, res);
  return res;
}

async function main() {
  const broker = await loadBrokerItems();
  const brokerSet = new Set(broker.items.map((x) => x.symbol));
  const items = [...broker.items];
  const extErrors = [];

  for (const sym of KWeekly.EXTERNAL_SYMBOLS) {
    if (brokerSet.has(sym)) continue; // never mix or override broker symbols
    try {
      const frames = TWELVE_KEY ? await fetchTwelvePair(sym) : await fetchYahooPair(sym);
      items.push({
        symbol: sym,
        frames,
        bid: null,
        ask: null,
        brokerSpecific: false,
        provider: TWELVE_KEY ? "external_twelvedata" : "external_yahoo_finance",
        closedOnly: true,
      });
      await sleep(TWELVE_KEY ? 50 : 250);
    } catch (e) {
      extErrors.push({ symbol: sym, reason: e.message });
    }
  }

  const report = KWeekly.scanUniverse(items, {
    nowMs: Date.now(),
    news: broker.news,
  });
  report.externalErrors = extErrors;
  report.brokerFeedTimeUtc = broker.feedTime ? new Date(broker.feedTime * 1000).toISOString().slice(0, 19).replace("T", " ") + " UTC" : null;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));

  console.log(`Weekly Scan Complete (${report.generatedAtLagos})`);
  console.log(`Summary: scanned=${report.summary.scanned} (broker=${report.summary.brokerCount}, external=${report.summary.externalCount}), qualified=${report.summary.qualifiedCount}, rejected=${report.summary.rejectedCount}`);
  console.log(`Recommendation: ${report.recommendation}`);
  for (const p of report.topPicks) {
    console.log(`  # ${p.symbol} ${p.side.toUpperCase()} [${p.strategy}] score=${p.score} rr1=${p.rr1} stage="${p.stage}" source=${p.brokerSpecific ? "JustMarkets MT5" : "EXTERNAL (verify)"}`);
  }
  if (extErrors.length) console.log(`External fetch warnings: ${extErrors.length} (${extErrors.map((x) => x.symbol).join(", ")})`);

  if (process.env.SEND_TELEGRAM === "1" && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    const lines = [
      `Kairo Weekly Swing Scan (${report.generatedAtLagos})`,
      report.recommendation,
      ...report.topPicks.map((p) => `• ${p.symbol} ${p.side.toUpperCase()} (${p.strategy}, ${p.rr1}R, ${p.brokerSpecific ? "JustMarkets MT5" : "External — verify"})`),
      "Paper only. Automated execution is disabled.",
    ];
    await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: lines.join("\n"), disable_web_page_preview: true }),
    });
  }
}

main().catch((e) => { console.error("Weekly scanner failed:", e); process.exit(1); });
