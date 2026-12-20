import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KJournal = require(path.join(ROOT, "kairo-journal.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));

function makeSetup(overrides = {}) {
  return {
    id: "EURUSD|intraday|buy|1000",
    symbol: "EURUSD",
    horizon: "intraday",
    type: "pullback",
    side: "buy",
    dir: 1,
    withContext: true,
    triggerTf: "M5",
    confirmedT: 1700000000,
    expiresT: 1700018000,
    entry: 1.1000,
    stop: 1.0980,
    stopChart: 1.0980,
    t1: 1.1020,
    t1Chart: 1.1020,
    t2: 1.1040,
    risk: 0.0020,
    spread: 0.0001,
    rr1: 0.95,
    status: "ENTRY CONFIRMED",
    ...overrides,
  };
}

test("KRisk net-currency exposure blocks same-USD and allows offsetting-USD", () => {
  const baseState = {
    settings: { balanceUsd: 1000, riskPct: 1, maxOpen: 2 },
    symbol: "EURUSD",
    now: 1700000010,
    spread: 0.0001,
    spreadKnown: true,
    dataAgeSec: 10,
    news: [],
  };

  // Long EURUSD (-USD) vs open Short USDCHF (-USD) => CORRELATED block
  const resSame = KRisk.evaluate(makeSetup(), {
    ...baseState,
    journal: { open: [{ symbol: "USDCHF", side: "sell", dir: -1 }] },
  });
  assert.equal(resSame.ok, false);
  assert.ok(resSame.blocks.some((b) => b.code === "CORRELATED" && b.text.includes("USD")));

  // Long XAUUSD (-USD) vs open Long EURUSD (-USD) => CORRELATED block
  const resGold = KRisk.evaluate(
    makeSetup({ id: "XAUUSD|intraday|buy|1000", entry: 2000, stop: 1995, stopChart: 1995, risk: 5, spread: 0.25 }),
    {
      ...baseState,
      symbol: "XAUUSD",
      spread: 0.25,
      journal: { open: [{ symbol: "EURUSD", side: "buy", dir: 1 }] },
    }
  );
  assert.equal(resGold.ok, false);
  assert.ok(resGold.blocks.some((b) => b.code === "CORRELATED" && b.text.includes("USD")));

  // Long EURUSD (-USD) vs open Short GBPUSD (+USD) => offsetting USD, allowed when maxOpen=2
  const resOffset = KRisk.evaluate(makeSetup(), {
    ...baseState,
    journal: { open: [{ symbol: "GBPUSD", side: "sell", dir: -1 }] },
  });
  assert.equal(resOffset.ok, true);
});

test("KRisk daily loss limit uses equity, not initial balance", () => {
  const res = KRisk.evaluate(makeSetup(), {
    settings: { balanceUsd: 1000, riskPct: 1, dailyLossPct: 3 },
    symbol: "EURUSD",
    now: 1700000010,
    spread: 0.0001,
    spreadKnown: true,
    dataAgeSec: 10,
    news: [],
    journal: { equityUsd: 800, todayLossUsd: 25 },
  });
  assert.equal(res.ok, false);
  assert.ok(res.blocks.some((b) => b.code === "DAILY_LOSS"));
});

test("KEngine enforces minStopATR floor in CFG", () => {
  assert.equal(KEngine.CFG.minStopATR, 0.25);
});

test("KJournal grades T2 with 50% T1 + 50% BE/T2 and preserves open trades on CAP trim", () => {
  const j = KJournal.create();
  const s = makeSetup({
    id: "EURUSD|intraday|buy|2000",
    confirmedT: 1700000000,
    expiresT: 1700018000,
    entry: 1.1000,
    stop: 1.0980,
    stopChart: 1.0980,
    t1: 1.1020,
    t1Chart: 1.1020,
    t2: 1.1040,
    risk: 0.0020,
    spread: 0,
  });
  j.record(s, { ok: true, lots: 0.05, lossUsd: 10 }, { symbol: "EURUSD", now: 1700000000, balanceUsd: 1000 });
  // Bar 1 hits T1 (1.1020) but not T2 (1.1040)
  j.update("EURUSD", { now: 1700000600 }, { M5: [[1700000000, 1.1000, 1.1025, 1.0995, 1.1015]] });
  let entry = j.list()[0];
  assert.ok(entry.t1Hit);
  assert.equal(entry.outcome, null);

  // Bar 2 hits T2 (1.1040) => blended R = 0.5 * 1 + 0.5 * 2 = 1.5
  j.update("EURUSD", { now: 1700000900 }, { M5: [[1700000300, 1.1015, 1.1045, 1.1010, 1.1040]] });
  entry = j.list()[0];
  assert.equal(entry.outcome.reason, "target2");
  assert.equal(entry.outcome.r, 1.5);
  assert.equal(entry.outcome.r1, 1);

  // Test CAP trim preserves open entries
  const j2 = KJournal.create();
  for (let i = 0; i < KJournal.CAP + 2; i++) {
    j2.record(makeSetup({ id: `EURUSD|intraday|buy|${i}`, confirmedT: 1700000000 + i }), { ok: true, lots: 0.01, lossUsd: 10 }, { symbol: "EURUSD", now: 1700000000 + i });
  }
  assert.equal(j2.list().length, KJournal.CAP + 2);
});

test("KJournal state supports broker dayOffsetSec", () => {
  const j = KJournal.create();
  // Confirmed at 22:00 UTC, settled at 23:30 UTC (1700004600 % 86400 == 84600? Let's use exact epoch)
  const dayStart = 1700006400; // 2023-11-15 00:00:00 UTC
  const tTrade = dayStart - 1800; // 23:30 UTC on Nov 14
  const s = makeSetup({ id: "EURUSD|intraday|buy|tz", confirmedT: tTrade - 300, expiresT: tTrade + 3600, spread: 0 });
  j.record(s, { ok: true, lots: 0.05, lossUsd: 10 }, { symbol: "EURUSD", now: tTrade - 300, balanceUsd: 1000 });
  j.update("EURUSD", { now: tTrade + 600 }, { M5: [[tTrade - 300, 1.1000, 1.1001, 1.0970, 1.0975]] });
  // In UTC (offset 0), at dayStart + 600 (Nov 15 00:10 UTC), Nov 14 loss is NOT today
  assert.equal(j.state(dayStart + 600, 1000, { dayOffsetSec: 0 }).todayLossUsd, 0);
  // In UTC+2 (offset 7200), 23:30 UTC Nov 14 is 01:30 Nov 15, and 00:10 UTC Nov 15 is 02:10 Nov 15 => SAME broker day!
  assert.equal(j.state(dayStart + 600, 1000, { dayOffsetSec: 7200 }).todayLossUsd, 10);
});

test("index.html has CSP and kairo-news.js reload; spike.yml handles missing bar", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
  assert.ok(html.includes("'unsafe-eval'"), "CSP must allow unsafe-eval for 3D face KTX2Loader worker");
  assert.ok(html.includes("'wasm-unsafe-eval'"), "CSP must allow wasm-unsafe-eval for 3D face decoders");
  assert.ok(html.includes('"kairo-news.js"'));
  const dataJs = fs.readFileSync(path.join(ROOT, "kairo-data.js"), "utf8");
  assert.ok(dataJs.includes("Kairo.desk(raw.frames, lastPx, dg)"), "Kairo.desk must receive (frames, lastPx, dg)");
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/spike.yml"), "utf8");
  assert.ok(yml.includes("github.run_id"));
});
