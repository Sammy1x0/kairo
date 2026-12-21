import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { EXTERNAL_SYMBOLS, normalizeBinanceKline, fetchKlines } from "../backtest/public_history.mjs";

const require = createRequire(import.meta.url);
const KEngine = require("../kairo-engine.js");
const ROOT = path.resolve(import.meta.dirname, "..");

function makeRead(overrides = {}) {
  return {
    symbol: "GBPUSD",
    digits: 5,
    price: 1.27500,
    spread: 0.00015,
    auto: "intraday",
    daily: { trend: "bear", level: 1.29000, kind: "BOS" },
    tf: {
      D1: { trend: "bear", flipUp: 1.29500, flipDown: null, regime: { trend: "trend", vol: "normal", volState: null } },
      M15: { trend: "bear", flipUp: 1.27800, flipDown: null, regime: { trend: "trend", vol: "normal", volState: "expanding" } },
    },
    comparison: {
      preferredHorizon: "intraday",
      actionable: false,
      preferredReason: "intraday ranks highest",
      conflicts: ["intraday buy runs against the daily down trend"],
    },
    horizons: {
      scalp: { status: KEngine.STATUS.SCAN, setup: null, candidate: null, others: [], blocks: [], next: "a zone" },
      intraday: {
        status: KEngine.STATUS.SETUP,
        setup: null,
        candidate: { type: "pullback", side: "sell", where: "fifteen minute supply zone" },
        others: [{ type: "range", side: "buy", state: "armed", confirmationStatus: "potential_setup" }],
        blocks: [],
        next: "price to reach 1.27700",
      },
      swing: { status: KEngine.STATUS.SCAN, setup: null, candidate: null, others: [], blocks: [], next: "a zone" },
      position: { status: KEngine.STATUS.SCAN, setup: null, candidate: null, others: [], blocks: [], next: "a zone" },
    },
    ...overrides,
  };
}

test("Track 7: KEngine.reassess detects daily flips, status transitions, side flips, and ignores identical reads", () => {
  const r1 = makeRead();
  assert.deepEqual(KEngine.reassess(r1, r1), { changed: false, changes: [], headline: null });
  assert.deepEqual(KEngine.reassess(null, r1), { changed: false, changes: [], headline: null });

  const r2 = makeRead({
    auto: "scalp",
    daily: { trend: "bull", level: 1.29500, kind: "CHoCH" },
    comparison: { preferredHorizon: "scalp", actionable: true, preferredReason: "scalp confirmed", conflicts: [] },
    horizons: {
      ...r1.horizons,
      intraday: {
        ...r1.horizons.intraday,
        status: KEngine.STATUS.CONFIRM,
        candidate: { type: "pullback", side: "buy", where: "fifteen minute demand zone" },
      },
      scalp: {
        status: KEngine.STATUS.ENTRY,
        setup: { side: "buy", type: "sweep", blocks: [] },
        candidate: null,
        others: [],
        blocks: [],
        next: "enter",
      },
    },
  });
  const res = KEngine.reassess(r1, r2);
  assert.equal(res.changed, true);
  assert.ok(res.changes.some(c => c.kind === "daily_trend" && c.from === "bear" && c.to === "bull"));
  assert.ok(res.changes.some(c => c.kind === "status_change" && c.horizon === "intraday" && c.to === KEngine.STATUS.CONFIRM));
  assert.ok(res.changes.some(c => c.kind === "side_flip" && c.horizon === "intraday" && c.from === "sell" && c.to === "buy"));
  assert.ok(res.changes.some(c => c.kind === "status_change" && c.horizon === "scalp" && c.to === KEngine.STATUS.ENTRY));
  assert.ok(res.changes.some(c => c.kind === "preferred_horizon" && c.to === "scalp"));
  assert.ok(res.changes.some(c => c.kind === "conflict_change"));
  // ENTRY CONFIRMED has highest priority in headline
  assert.match(res.headline, /scalp moved from scanning market to entry confirmed/i);
});

test("Track 7: KB.teach and KB.standingLabel deliver grounded lessons and separate technical vs empirical standing", () => {
  const ctx = { localStorage: { getItem: () => "", setItem() {}, removeItem() {} }, console, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "kairo-engine.js"), "utf8") + "\n" +
    fs.readFileSync(path.join(ROOT, "kairo-knowledge.js"), "utf8") + "\n" +
    "this.KB=KB;this.KEngine=KEngine;",
    ctx
  );
  const d = { symbol: "GBPUSD", name: "pound dollar", hz: "intraday", mtf: makeRead() };
  const lesson = ctx.KB.teach(d);
  assert.ok(lesson.length >= 4);
  const joined = lesson.join(" ");
  assert.match(joined, /flips if a daily candle closes above 1\.29500/);
  assert.match(joined, /Competing scenario:/);
  assert.match(joined, /empirically unvalidated/i);

  const ans = ctx.KB.answer("teach me bullish vs bearish", d);
  assert.ok(Array.isArray(ans) && ans.length >= 4);
  assert.match(ans.join(" "), /Lesson on pound dollar/);

  const mtfRule = ctx.KB.RULES.find(r => /multi-timeframe engine/i.test(r.n));
  assert.match(mtfRule.say, /seven timeframes/i);
  assert.match(mtfRule.say, /position/i);
  assert.equal(ctx.KB.standingLabel({ setup: { empirical: { tier: "validated" } } }), "statistically validated out of sample");
  assert.match(ctx.KB.standingLabel({ setup: { empirical: { tier: "rejected" } } }), /rejected in broker walk-forward testing/i);
});

test("Track 7: public_history tags external data distinctly and normalizes closed klines with volume column 5", async () => {
  for (const sym of ["BTCUSDT", "PAXGUSDT", "EURUSDT"]) {
    assert.equal(EXTERNAL_SYMBOLS[sym].source, "external_binance_spot");
    assert.equal(EXTERNAL_SYMBOLS[sym].brokerSpecific, false);
  }
  const sample = [1700000000000, "100.5", "105.0", "99.0", "104.0", "250.5", 1700003599999];
  assert.deepEqual(normalizeBinanceKline(sample), [1700000000, 100.5, 105.0, 99.0, 104.0, 250.5]);

  const fakeFetch = async () => ({
    ok: true,
    json: async () => [
      [1700000000000, "10", "12", "9", "11", "100", 1700003599999],
      [1700003600000, "11", "13", "10", "12", "120", 9999999999999], // forming bar must be dropped
    ],
  });
  const bars = await fetchKlines("BTCUSDT", "H1", 2, { nowMs: 1700007200000, delayMs: 0, fetchFn: fakeFetch });
  assert.equal(bars.length, 1);
  assert.equal(bars[0][5], 100);
});

test("Track 7: index.html and kairo-brain.js wire reassessment and teaching safely without innerHTML", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /KEngine\.reassess\(prev\.mtf, r\.mtf\)/);
  assert.match(html, /el\("div", "creass", data\.reassessment\.headline\)/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  const brain = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.match(brain, /technically supported \(empirically unvalidated\)/i);
  assert.match(brain, /bullish versus bearish/i);
});
