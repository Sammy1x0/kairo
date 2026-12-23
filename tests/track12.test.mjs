import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KIntermarket = require(path.join(ROOT, "kairo-intermarket.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KWeekly = require(path.join(ROOT, "kairo-weekly.js"));
globalThis.KIntermarket = KIntermarket;
globalThis.KEngine = KEngine;
globalThis.KRisk = KRisk;
globalThis.KWeekly = KWeekly;

function makeBars(n, startPx, drift, tfSec, t0) {
  const out = [];
  let p = startPx;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o + drift + Math.sin(i * 0.5) * (startPx * 0.0012);
    const h = Math.max(o, c) + startPx * 0.0015;
    const l = Math.min(o, c) - startPx * 0.0015;
    out.push([t0 + i * tfSec, +o.toFixed(5), +h.toFixed(5), +l.toFixed(5), +c.toFixed(5)]);
    p = c;
  }
  return out;
}

test("Track 12 (1): Causal Head & Shoulders, Inverse H&S, and Engulfing pattern detectors", () => {
  const hsScan = {
    tf: "H4",
    atrLast: 0.0020,
    bars: [[1, 1.100, 1.101, 1.098, 1.0985]],
    swings: [
      { kind: "H", i: 10, p: 1.1050 },
      { kind: "L", i: 15, p: 1.1000 },
      { kind: "H", i: 20, p: 1.1095 },
      { kind: "L", i: 25, p: 1.1002 },
      { kind: "H", i: 30, p: 1.1054 },
    ],
  };
  const hs = KWeekly.detectHeadAndShoulders(hsScan);
  assert.ok(hs);
  assert.equal(hs.name, "head_and_shoulders");
  assert.equal(hs.side, "sell");
  assert.equal(hs.state, "neckline_broken");

  const ihsScan = {
    tf: "D1",
    atrLast: 0.0030,
    bars: [[1, 0.865, 0.868, 0.864, 0.8675]],
    swings: [
      { kind: "L", i: 10, p: 0.8600 },
      { kind: "H", i: 15, p: 0.8660 },
      { kind: "L", i: 20, p: 0.8540 },
      { kind: "H", i: 25, p: 0.8662 },
      { kind: "L", i: 30, p: 0.8595 },
    ],
  };
  const ihs = KWeekly.detectHeadAndShoulders(ihsScan);
  assert.ok(ihs);
  assert.equal(ihs.name, "inverse_head_and_shoulders");
  assert.equal(ihs.side, "buy");
  assert.equal(ihs.state, "neckline_broken");

  const bullEng = KWeekly.detectEngulfing([
    [100, 1.1020, 1.1025, 1.1005, 1.1008],
    [200, 1.1005, 1.1030, 1.1003, 1.1026],
  ], 0.0020);
  assert.ok(bullEng);
  assert.equal(bullEng.name, "bullish_engulfing");
  assert.equal(bullEng.side, "buy");
});

test("Track 12 (2): Freshness, mixed-provider rejection, and Africa/Lagos Sunday schedule", () => {
  const wedSec = Math.floor(Date.parse("2026-12-23T14:00:00Z") / 1000);
  const sunSec = Math.floor(Date.parse("2026-12-27T19:30:00Z") / 1000); // Sunday 20:30 WAT
  const friCloseSec = Math.floor(Date.parse("2026-12-25T20:00:00Z") / 1000);

  const mkFrames = (lastH1) => ({
    D1: makeBars(60, 1.1, 0.0005, 86400, lastH1 - 60 * 86400),
    H4: makeBars(60, 1.1, 0.0002, 14400, lastH1 - 60 * 14400),
    H1: makeBars(80, 1.1, 0.0001, 3600, lastH1 - 79 * 3600),
  });

  // Mixed provider always rejected
  const mixed = KWeekly.validateFrames("EURUSD", mkFrames(wedSec - 3600), { mixedProviders: true }, wedSec);
  assert.equal(mixed.ok, false);
  assert.ok(mixed.reason.includes("mixed"));

  // Weekday stale H1 (>6h) rejected
  const stale = KWeekly.validateFrames("EURUSD", mkFrames(wedSec - 12 * 3600), {}, wedSec);
  assert.equal(stale.ok, false);
  assert.ok(stale.reason.includes("stale"));

  // Weekend closure accepts Friday's closing bars on Sunday 20:30 WAT
  const wknd = KWeekly.validateFrames("EURUSD", mkFrames(friCloseSec), {}, sunSec);
  assert.equal(wknd.ok, true);

  // Incomplete bars rejected
  const inc = KWeekly.validateFrames("EURUSD", { D1: [], H4: [], H1: [] }, {}, wedSec);
  assert.equal(inc.ok, false);

  // Africa/Lagos schedule: next Sunday 19:00 UTC = 20:00 WAT
  const nextSun = KWeekly.nextSundayScanLagos(Date.parse("2026-12-23T14:00:00Z"));
  assert.equal(new Date(nextSun).toISOString(), "2026-12-27T19:00:00.000Z");
  assert.ok(KWeekly.formatLagosTime(nextSun).includes("20:00 WAT"));
  assert.equal(KWeekly.isSundayAutoDue(Date.parse("2026-12-26T10:00:00Z"), Date.parse("2026-12-27T19:30:00Z")), true);
  assert.equal(KWeekly.isSundayAutoDue(Date.parse("2026-12-27T19:05:00Z"), Date.parse("2026-12-27T19:30:00Z")), false);
  assert.equal(KWeekly.isSundayAutoDue(null, Date.parse("2026-12-23T14:00:00Z")), false);
});

test("Track 12 (3): Broker vs external separation, verification flag, and explicit WAIT when none qualify", () => {
  const nowMs = Date.parse("2026-12-23T14:00:00Z");
  const nowSec = Math.floor(nowMs / 1000);
  const flatFrames = {
    D1: makeBars(60, 1.0, 0, 86400, nowSec - 60 * 86400),
    H4: makeBars(60, 1.0, 0, 14400, nowSec - 60 * 14400),
    H1: makeBars(80, 1.0, 0, 3600, nowSec - 80 * 3600),
  };
  const rep = KWeekly.scanUniverse([
    { symbol: "EURUSD", frames: flatFrames, brokerSpecific: true, provider: "justmarkets_mt5", closedOnly: true },
    { symbol: "EURUSD", frames: flatFrames, brokerSpecific: false, provider: "external_yahoo_finance", closedOnly: true },
    { symbol: "EURGBP", frames: flatFrames, brokerSpecific: false, provider: "external_yahoo_finance", closedOnly: true },
  ], { nowMs });

  // Deduplication prioritizes JustMarkets broker entry over external for EURUSD
  assert.equal(rep.summary.scanned, 2);
  assert.equal(rep.summary.brokerCount, 1);
  assert.equal(rep.summary.externalCount, 1);
  assert.ok(rep.topPicks.length <= 3);
  if (rep.topPicks.length === 0) assert.ok(rep.recommendation.startsWith("WAIT"));
  for (const p of [...rep.topPicks, ...rep.watchlist]) {
    if (!p.brokerSpecific) assert.equal(p.requiresBrokerVerification, true);
  }
});

test("Track 12 (4): KRisk.usdPer supports cross-pair quoteToUsd conversion without breaking defaults", () => {
  // Standard USD majors unchanged
  assert.equal(KRisk.usdPer("EURUSD", 1.08), 1000);
  assert.equal(KRisk.usdPer("USDJPY", 150), 1000 / 150);
  // Non-USD cross returns null without quoteToUsd, valid value with quoteToUsd
  assert.equal(KRisk.usdPer("EURJPY", 162), null);
  assert.ok(Math.abs(KRisk.usdPer("EURJPY", 162, 1 / 150) - (1000 / 150)) < 1e-6);
  assert.ok(Math.abs(KRisk.usdPer("EURGBP", 0.84, 1.27) - 1270) < 1e-6);
});

test("Track 12 (5): Weekly Scanner UI, workflow schedule, saved scan artifact & zero XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="navWeekly"'));
  assert.ok(html.includes('id="weeklyPage"'));
  assert.ok(html.includes('id="wScanBtn"'));
  assert.ok(html.includes('src="kairo-weekly.js"'));
  assert.equal(/\.innerHTML\s*=/.test(html), false, "index.html must contain zero innerHTML sinks");

  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/sunday-swings.yml"), "utf8");
  assert.ok(wf.includes('cron: "0 19 * * 0"'));
  assert.ok(wf.includes("workflow_dispatch"));
  assert.ok(wf.includes("node scanner/sunday_swings.mjs"));

  const scanPath = path.join(ROOT, "data/weekly-scan.json");
  assert.ok(fs.existsSync(scanPath), "data/weekly-scan.json should exist from initial manual scan");
  const scan = JSON.parse(fs.readFileSync(scanPath, "utf8"));
  assert.equal(scan.paperOnly, true);
  assert.equal(scan.summary.brokerCount, 9);
  assert.ok(scan.topPicks.length <= 3);
});
