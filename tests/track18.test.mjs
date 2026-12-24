import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KWeekly = require(path.join(ROOT, "kairo-weekly.js"));
const KChart = require(path.join(ROOT, "kairo-chart.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KIntel = require(path.join(ROOT, "kairo-intel.js"));

test("Track 18 (1): No Markets->Discover redirect, async verified voice tools & external FX spreads", () => {
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");
  const voiceJs = fs.readFileSync(path.join(ROOT, "kairo-live-voice.js"), "utf8");
  const dataJs = fs.readFileSync(path.join(ROOT, "kairo-data.js"), "utf8");

  assert.equal(v3Js.includes('navigate("discover"); renderDiscoverTab("weekly")'), false, "v3SymDrawer must never redirect Markets to Discover");
  assert.ok(v3Js.includes("v3ActiveStagePill"));
  assert.ok(voiceJs.includes("async function execToolCall"));
  assert.ok(voiceJs.includes("await window.KV3.chartAction"));
  assert.ok(dataJs.includes("EURGBP:.00012") && dataJs.includes("NZDJPY:.02"));
});

test("Track 18 (2): KWeekly.revalidatePick downgrades stale/event-risk/opposing/invalidated XAUUSD READY TO EXECUTE", () => {
  const nowMs = Date.now();
  const basePick = {
    symbol: "XAUUSD", side: "sell", stage: "READY TO EXECUTE", score: 81,
    entryZone: { lo: 3561, hi: 3578 }, stop: 3624, t1: 3480,
    events: [{ cur: "USD", name: "New Home Sales", t: Math.floor((nowMs + 45 * 60000) / 1000) }],
  };
  const evRes = KWeekly.revalidatePick(basePick, { nowMs, price: 3576 });
  assert.equal(evRes.stage, "EVENT RISK — WAIT");
  assert.equal(evRes.scoreIsNotProbability, true);

  const ltfRes = KWeekly.revalidatePick({ ...basePick, events: [] }, { nowMs, price: 3576, m15Trend: "bull", m5Trend: "bull" });
  assert.equal(ltfRes.stage, "CONFIRMATION WEAKENED");

  const staleRes = KWeekly.revalidatePick({ ...basePick, events: [] }, { nowMs, price: 3576, reportMs: nowMs - 6 * 3600000 });
  assert.equal(staleRes.stage, "REVALIDATION REQUIRED");

  const invRes = KWeekly.revalidatePick({ ...basePick, events: [] }, { nowMs, price: 3630 });
  assert.equal(invRes.stage, "SETUP INVALIDATED");

  const missRes = KWeekly.revalidatePick({ ...basePick, events: [] }, { nowMs, price: 3500 });
  assert.equal(missRes.stage, "ENTRY MISSED");

  const dt = KWeekly.detectDoubleTopBottom({ tf: "H4", swings: [{ kind: "H", price: 1.1 }, { kind: "L", price: 1.09 }, { kind: "H", price: 1.101 }, { kind: "L", price: 1.092 }] });
  assert.ok(dt && dt.name === "double_top");
});

test("Track 18 (3): Causal VWAP series & KIntel.ingestSnapshot hydration", () => {
  const bars = [
    [1700000000, 100, 102, 99, 101, 50],
    [1700003600, 101, 104, 100, 103, 150],
  ];
  const vwap = KChart.vwapSeries(bars);
  assert.equal(vwap.length, 2);
  assert.ok(vwap[0] > 99 && vwap[1] > 100);

  const n = KIntel.ingestSnapshot({
    generatedAtMs: Date.now(),
    symbols: { EURGBP: { price: 0.8421, freshness: "delayed", ageMin: 12, status: "REFERENCE" } },
  });
  assert.equal(n, 1);
  assert.equal(KIntel.get("EURGBP").price, 0.8421);
});

test("Track 18 (4): KRisk account survival blocks MIN_LOT excess, AVERAGING_LOSER & MARGIN_LOW", () => {
  const setup = { id: "t18|EURUSD|buy", symbol: "EURUSD", side: "buy", dir: 1, entry: 1.1, stop: 1.09, risk: 0.01, spread: 0.0001 };
  const small = KRisk.evaluate(setup, {
    settings: { accountType: "standard", balanceUsd: 50, riskPct: 1, dailyLossPct: 3 },
    symbol: "EURUSD", spread: 0.0001, spreadKnown: true, dataAgeSec: 10,
  });
  assert.equal(small.ok, false);
  assert.equal(small.accountSurvivalMessage, "No suitable trade for your current account size.");

  const avg = KRisk.evaluate(setup, {
    settings: { accountType: "standard", balanceUsd: 5000, riskPct: 1, dailyLossPct: 3 },
    symbol: "EURUSD", spread: 0.0001, spreadKnown: true, dataAgeSec: 10,
    openPositions: [{ symbol: "EURUSD", side: "buy", profit: -12.5 }],
  });
  assert.equal(avg.ok, false);
  assert.ok(avg.blocks.some(b => b.code === "AVERAGING_LOSER"));

  const mLow = KRisk.evaluate(setup, {
    settings: { accountType: "standard", balanceUsd: 5000, riskPct: 1, dailyLossPct: 3 },
    symbol: "EURUSD", spread: 0.0001, spreadKnown: true, dataAgeSec: 10,
    account: { equity: 120, usedMargin: 100 },
  });
  assert.equal(mLow.ok, false);
  assert.ok(mLow.blocks.some(b => b.code === "MARGIN_LOW"));
});
