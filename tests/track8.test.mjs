import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { deriveH4FromH1, deriveM30FromM15 } from "../backtest/replay.mjs";
import { YAHOO_SYMBOLS, normalizeYahooChart } from "../backtest/public_history.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

test("Track 8: deriveH4FromH1 and deriveM30FromM15 aggregate OHLC and sum volume causally", () => {
  const base = 1700006400; // aligned to 4h boundary (multiple of 14400)
  const h1 = Array.from({ length: 8 }, (_, i) => [base + i * 3600, 10 + i, 12 + i, 9 + i, 11 + i, 100]);
  const h4 = deriveH4FromH1(h1);
  assert.equal(h4.length, 2);
  assert.deepEqual(h4[0], [base, 10, 15, 9, 14, 400]);
  assert.deepEqual(h4[1], [base + 14400, 14, 19, 13, 18, 400]);

  const m15 = Array.from({ length: 4 }, (_, i) => [base + i * 900, 1.1 + i * 0.001, 1.105 + i * 0.001, 1.099, 1.102, 50]);
  const m30 = deriveM30FromM15(m15);
  assert.equal(m30.length, 2);
  assert.equal(m30[0][5], 100);
  assert.equal(m30[1][5], 100);
});

test("Track 8: replay.mjs propagates triggerVolume onto completed trades", () => {
  const src = fs.readFileSync(path.join(ROOT, "backtest/replay.mjs"), "utf8");
  assert.match(src, /triggerVolume:\s*s\.triggerVolume \|\| null/);
  assert.match(src, /triggerVolume:\s*tr\.triggerVolume \|\| null/);
});

test("Track 8: YAHOO_SYMBOLS tags external FX/Gold data strictly as non-broker and normalizes closed bars", () => {
  for (const sym of ["GBPUSD", "EURUSD", "XAUUSD"]) {
    assert.equal(YAHOO_SYMBOLS[sym].source, "external_yahoo_finance");
    assert.equal(YAHOO_SYMBOLS[sym].brokerSpecific, false);
  }
  const fakeYahoo = {
    chart: {
      result: [{
        timestamp: [1700000000, 1700003600, 1700007200],
        indicators: {
          quote: [{
            open:   [1.27, null, 1.28],
            high:   [1.275, null, 1.285],
            low:    [1.268, null, 1.278],
            close:  [1.274, null, 1.284],
            volume: [120, 0, 150],
          }],
        },
      }],
    },
  };
  // nowSec = 1700007200 => bar at 1700007200 (+3600 > nowSec) is forming and must be dropped; null bar dropped too
  const bars = normalizeYahooChart(fakeYahoo, 3600, 1700007200);
  assert.deepEqual(bars, [[1700000000, 1.27, 1.275, 1.268, 1.274, 120]]);
});

test("Track 8: index.html and kairo-brain.js distinguish Broker MT5 vs External reference feed and freshness", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /d\.broker \? "Broker MT5" : "External reference feed"/);
  assert.match(html, /stale for fast horizons/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  const brain = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.match(brain, /broker_feed:!!d\.broker/);
  assert.match(brain, /data_age_minutes:/);

  const ctx = { localStorage: { getItem: () => "", setItem() {}, removeItem() {} }, console, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "kairo-engine.js"), "utf8") + "\n" +
    fs.readFileSync(path.join(ROOT, "kairo-knowledge.js"), "utf8") + "\n" +
    brain + "\nthis.KEngine=KEngine;this.KB=KB;this.KBrain=KBrain;",
    ctx
  );
  assert.equal(typeof ctx.KEngine.reassess, "function");
  assert.equal(typeof ctx.KB.teach, "function");
});
