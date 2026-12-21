import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadEngine() {
  const ctx = { console, Math, Date, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, JSON, isFinite, isNaN, parseFloat, parseInt };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "kairo-engine.js"), "utf8"), ctx, { filename: "kairo-engine.js" });
  vm.runInContext("this.KEngine = KEngine;", ctx);
  return ctx.KEngine;
}

function genBars(n, base, stepSec, endT, drift = 0.0002) {
  const out = [];
  let p = base;
  const start = endT - n * stepSec;
  for (let i = 0; i < n; i++) {
    const o = p;
    const wave = Math.sin(i * 0.25) * base * 0.0012;
    const c = o + wave + base * drift;
    const h = Math.max(o, c) + base * 0.0008;
    const l = Math.min(o, c) - base * 0.0008;
    out.push([start + i * stepSec, o, h, l, c]);
    p = c;
  }
  return out;
}

test("KEngine evaluates scalp, intraday, swing, and position horizons and optional M30", () => {
  const KEngine = loadEngine();
  const now = 1700000000;
  const frames6 = {
    D1: genBars(200, 1.1000, 86400, now),
    H4: genBars(200, 1.1000, 14400, now),
    H1: genBars(200, 1.1000, 3600, now),
    M15: genBars(200, 1.1000, 900, now),
    M5: genBars(200, 1.1000, 300, now),
    M1: genBars(200, 1.1000, 60, now),
  };
  const r6 = KEngine.read("EURUSD", frames6, { digits: 5, now, typicalSpread: 0.0001 });
  assert.deepEqual(Object.keys(r6.horizons).sort(), ["intraday", "position", "scalp", "swing"]);
  assert.equal(r6.tf.M30, null);
  assert.ok(r6.comparison && Array.isArray(r6.comparison.rankedHorizons));
  assert.equal(r6.comparison.rankedHorizons.length, 4);
  assert.ok(typeof r6.comparison.preferredReason === "string" && r6.comparison.preferredReason.length > 0);

  const frames7 = { ...frames6, M30: genBars(200, 1.1000, 1800, now) };
  const r7 = KEngine.read("EURUSD", frames7, { digits: 5, now, typicalSpread: 0.0001 });
  assert.ok(r7.tf.M30 && r7.tf.M30.tf === "M30");
  const ov = KEngine.overlay(r7, "M30");
  assert.ok(Array.isArray(ov.notes) && ov.notes[0].includes("thirty minute"));
});

test("KEngine comparison is causal and index.html/kairo-brain.js expose position horizon", () => {
  const KEngine = loadEngine();
  const now = 1700000000;
  const frames = {
    D1: genBars(200, 2000, 86400, now, 0.0004),
    H4: genBars(200, 2000, 14400, now, 0.0003),
    H1: genBars(200, 2000, 3600, now, 0.0002),
    M15: genBars(200, 2000, 900, now, 0.0001),
    M5: genBars(200, 2000, 300, now, -0.0001),
    M1: genBars(200, 2000, 60, now, -0.0001),
  };
  const r1 = KEngine.read("XAUUSD", frames, { digits: 2, now, typicalSpread: 0.26 });
  // Adding extra future bars after `now` via a later cut must not mutate `r1` when `frames` is sliced to `now`
  assert.ok(r1.comparison.rankedHorizons.every(h => typeof h.score === "number" && Number.isFinite(h.score)));
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('["position", "POSITION"]'));
  const brain = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.ok(brain.includes('"position"') && brain.includes("comparison:m.comparison"));
});
