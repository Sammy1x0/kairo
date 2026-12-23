import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KChart = require(path.join(ROOT, "kairo-chart.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KJournal = require(path.join(ROOT, "kairo-journal.js"));
const KB = require(path.join(ROOT, "kairo-knowledge.js"));
const Kairo = require(path.join(ROOT, "kairo-core.js"));
globalThis.KEngine = KEngine;
globalThis.KRisk = KRisk;
globalThis.KJournal = KJournal;
globalThis.KB = KB;
globalThis.Kairo = Kairo;
const { KBrain, KGoogle } = require(path.join(ROOT, "kairo-brain.js"));

test("Track 13 (1): KChart causal FVG, Order Block, and EMA20/50 detectors", () => {
  // Bullish FVG: bar[0].high (1.1010) < bar[2].low (1.1030)
  const bars = [
    [100, 1.1000, 1.1010, 1.0995, 1.1005],
    [200, 1.1005, 1.1040, 1.1004, 1.1038],
    [300, 1.1038, 1.1050, 1.1030, 1.1045],
    [400, 1.1045, 1.1060, 1.1035, 1.1055],
  ];
  const fvgs = KChart.detectFVG(bars);
  assert.equal(fvgs.length, 1);
  assert.equal(fvgs[0].kind, "bull");
  assert.equal(fvgs[0].lo, 1.1010);
  assert.equal(fvgs[0].hi, 1.1030);
  assert.equal(fvgs[0].t, 200);

  // Mitigated FVG is removed when a later closed candle drops back through lo
  const mitigatedBars = [...bars, [500, 1.1055, 1.1056, 1.1005, 1.1012]];
  assert.equal(KChart.detectFVG(mitigatedBars).length, 0);

  // Order block: last bearish candle before upward BOS break
  const obBars = [
    [100, 1.1020, 1.1025, 1.1000, 1.1005],
    [200, 1.1005, 1.1040, 1.1004, 1.1035],
    [300, 1.1035, 1.1065, 1.1030, 1.1060],
  ];
  const obs = KChart.detectOrderBlocks(obBars, [{ t: 300, dir: "up", kind: "BOS" }]);
  assert.equal(obs.length, 1);
  assert.equal(obs[0].kind, "demand");
  assert.equal(obs[0].t, 100);

  const emas = KChart.emaSeries(obBars, 2);
  assert.equal(emas.length, 3);
  assert.ok(Number.isFinite(emas[2]));
});

test("Track 13 (2): KChart.parseIntent detects instruments, dual-TF compare & annotation layers", () => {
  const i1 = KChart.parseIntent("Analyze XAUUSD and show support and resistance", "EURUSD");
  assert.equal(i1.wantsChart, true);
  assert.equal(i1.symbol, "XAUUSD");
  assert.equal(i1.layers.sr, true);

  const i2 = KChart.parseIntent("Compare H4 and M15 structures on USDCHF", "EURUSD");
  assert.equal(i2.symbol, "USDCHF");
  assert.equal(i2.tf, "H4");
  assert.equal(i2.compareTf, "M15");
  assert.equal(i2.compare, true);

  const i3 = KChart.parseIntent("Show FVG and order blocks on gold zoom in", "EURUSD");
  assert.equal(i3.symbol, "XAUUSD");
  assert.equal(i3.layers.fvg, true);
  assert.equal(i3.layers.ob, true);
  assert.equal(i3.zoomBars, 60);

  const i4 = KChart.parseIntent("Show me the head and shoulders on CADJPY", "EURUSD");
  assert.equal(i4.symbol, "CADJPY");
  assert.equal(i4.layers.patterns, true);
});

test("Track 13 (3): KBrain exposes render_chart & analyze_portfolio tools while keeping responses grounded", () => {
  const src = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.ok(src.includes('name:"render_chart"'));
  assert.ok(src.includes('name:"analyze_portfolio"'));
  assert.ok(src.includes("kairo:render-chart"));
  assert.equal(typeof KBrain.validateNumbers, "function");
  assert.equal(typeof KGoogle.text, "function");
});

test("Track 13 (4): Kairo V3 shell has all 6 workspaces, mobile bottom nav, Kairo face slot, iOS settings & zero XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const chartJs = fs.readFileSync(path.join(ROOT, "kairo-chart.js"), "utf8");
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");

  for (const id of [
    "page-home", "v3ChatThread", "v3HomeForm", "v3SymSearch", "v3SymDrawer",
    "fsBtn", "weeklyPage", "page-intelligence", "page-portfolio", "page-settings",
    "bottomNav", "navChart", "navWeekly", "corebox", "face", "core",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.ok(html.includes('src="kairo-chart.js"'));
  assert.ok(html.includes('src="kairo-v3.js"'));
  assert.equal(/\.innerHTML\s*=/.test(html), false, "index.html must have zero innerHTML sinks");
  assert.equal(/\.innerHTML\s*=/.test(chartJs), false, "kairo-chart.js must have zero innerHTML sinks");
  assert.equal(/\.innerHTML\s*=/.test(v3Js), false, "kairo-v3.js must have zero innerHTML sinks");
});
