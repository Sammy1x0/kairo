import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KChart = require(path.join(ROOT, "kairo-chart.js"));

function makeBars(n, start = 100) {
  const bars = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p;
    const delta = Math.sin(i * 0.35) * 0.8 + (i % 5 === 0 ? 0.5 : -0.15);
    const c = o + delta;
    const h = Math.max(o, c) + 0.4;
    const l = Math.min(o, c) - 0.35;
    bars.push([1700000000 + i * 3600, o, h, l, c, 100 + i]);
    p = c;
  }
  return bars;
}

test("Track 16 (1): Causal ATR, RSI, ADX/+DI/-DI, ADR & sliceWindow helpers", () => {
  const bars = makeBars(80, 2000);
  const atr = KChart.atrSeries(bars, 14);
  const rsi = KChart.rsiSeries(bars, 14);
  const adx = KChart.adxSeries(bars, 14);
  const adr = KChart.adrValue(bars, 14);

  assert.equal(atr.length, bars.length);
  assert.ok(atr[atr.length - 1] > 0);
  assert.ok(rsi[rsi.length - 1] >= 0 && rsi[rsi.length - 1] <= 100);
  assert.ok(adx.adx[adx.adx.length - 1] >= 0 && adx.plusDI[adx.plusDI.length - 1] >= 0 && adx.minusDI[adx.minusDI.length - 1] >= 0);
  assert.ok(adr > 0);

  // Causal check: appending future bars never mutates earlier indicator values
  const longer = [...bars, [1700000000 + 80 * 3600, 2010, 2050, 1980, 2040, 500]];
  assert.equal(KChart.atrSeries(longer, 14)[50], atr[50]);
  assert.equal(KChart.rsiSeries(longer, 14)[50], rsi[50]);

  const w = KChart.sliceWindow(bars, 30, 10);
  assert.equal(w.window.length, 30);
  assert.equal(w.end, 70);
  assert.equal(w.start, 40);
});

test("Track 16 (2): Natural conversational NLU handles spoken aliases, wantsClose, ambiguous & focus", () => {
  const g = KChart.parseIntent("Hey Kairo, what's going on with gold?", null);
  assert.equal(g.wantsChart, true);
  assert.equal(g.symbol, "XAUUSD");

  const p = KChart.parseIntent("Show me pound dollar on the four-hour chart", null);
  assert.equal(p.symbol, "GBPUSD");
  assert.equal(p.tf, "H4");

  const s = KChart.parseIntent("Analyze dollar swiss", null);
  assert.equal(s.symbol, "USDCHF");

  const z = KChart.parseIntent("Zoom in on that rejection", "XAUUSD");
  assert.equal(z.focus, "rejection");
  assert.equal(z.zoomBars, 60);

  const c = KChart.parseIntent("Okay, thank you", "XAUUSD");
  assert.equal(c.wantsClose, true);
  assert.equal(c.wantsChart, false);

  const amb = KChart.parseIntent("What's happening with the dollar?", null);
  assert.equal(amb.ambiguous, true);
  assert.equal(amb.wantsChart, false);
  assert.ok(amb.candidates.length >= 2);
});

test("Track 16 (3): Exact Markets vertical order, silent Markets, single active Home chart & control_chart tool", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");
  const voiceJs = fs.readFileSync(path.join(ROOT, "kairo-live-voice.js"), "utf8");

  const iHead = html.indexOf('id="head"');
  const iCwrap = html.indexOf('id="cwrap"');
  const iBoard = html.indexOf('id="board"');
  const iChecks = html.indexOf('id="mktChecksSection"');
  const iAnalysis = html.indexOf('id="mktAnalysisSection"');
  assert.ok(iHead > 0 && iHead < iCwrap && iCwrap < iBoard && iBoard < iChecks && iChecks < iAnalysis, "Markets vertical hierarchy must match exact Track 16 order");

  assert.ok(html.includes('id="indBar"'));
  assert.ok(html.includes('id="chartZoomBar"'));
  assert.ok(html.includes('id="indReadout"'));
  assert.ok(html.includes('id="v3ActiveChart"'));
  assert.ok(html.includes("isMarketsSilent"));

  assert.ok(v3Js.includes("runProgressiveDemo"));
  assert.ok(v3Js.includes("closeActiveChart"));
  assert.ok(v3Js.includes("chartAction"));
  assert.ok(voiceJs.includes('"control_chart"'));
  assert.ok(voiceJs.includes("kairo:chart-action"));

  assert.equal(/\.innerHTML\s*=/.test(html), false);
  assert.equal(/\.innerHTML\s*=/.test(v3Js), false);
  assert.equal(/\.innerHTML\s*=/.test(voiceJs), false);
});
