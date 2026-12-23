import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KIntel = require(path.join(ROOT, "kairo-intel.js"));
const KChart = require(path.join(ROOT, "kairo-chart.js"));
const KLiveVoice = require(path.join(ROOT, "kairo-live-voice.js"));

test("Track 17 (1): KIntel canonical 20-instrument registry, alias lookup, filtering & weekly ingestion", () => {
  assert.equal(KIntel.REGISTRY.length, 20);
  const broker = KIntel.REGISTRY.filter(m => m.broker);
  const ext = KIntel.REGISTRY.filter(m => !m.broker);
  assert.equal(broker.length, 9);
  assert.equal(ext.length, 11);

  assert.equal(KIntel.resolveAlias("what is going on with gold"), "XAUUSD");
  assert.equal(KIntel.resolveAlias("show me pound dollar"), "GBPUSD");
  assert.equal(KIntel.resolveAlias("dollar swiss H4"), "USDCHF");

  assert.equal(KIntel.list({ category: "Majors" }).length, 7);
  assert.equal(KIntel.list({ category: "FX Crosses" }).length, 11);
  assert.equal(KIntel.list({ query: "xau" }).length, 1);

  KIntel.ingestWeekly({
    generatedAtMs: Date.now() - 60000,
    topPicks: [{ symbol: "CADJPY", side: "buy", strategy: "swing", stage: "WATCH", score: 78 }],
    watchlist: [],
  });
  const cj = KIntel.get("CADJPY");
  assert.equal(cj.source, "external_ref");
  assert.equal(cj.incompleteData, true);
  assert.equal(cj.side, "buy");

  const st = KIntel.getStatus();
  assert.equal(st.total, 20);
  assert.ok(st.disclosure.includes("MetaQuotes VPS"));
});

test("Track 17 (2): KChart.validateTfInterval catches M5 mislabeled as H4 and parses trendline/clearDrawings", () => {
  const m5Bars = Array.from({ length: 20 }, (_, i) => [1700000000 + i * 300, 100, 101, 99, 100.5, 10]);
  const bad = KChart.validateTfInterval(m5Bars, "H4");
  assert.equal(bad.ok, false);
  assert.equal(bad.detectedTf, "M5");

  const h4Bars = Array.from({ length: 20 }, (_, i) => [1700000000 + i * 14400, 100, 101, 99, 100.5, 10]);
  const good = KChart.validateTfInterval(h4Bars, "H4");
  assert.equal(good.ok, true);
  assert.equal(good.detectedTf, "H4");

  const tl = KChart.parseIntent("Draw that trendline", "XAUUSD");
  assert.equal(tl.layers.trendline, true);
  assert.equal(tl.wantsChart, true);

  const clr = KChart.parseIntent("Remove those drawings", "XAUUSD");
  assert.equal(clr.clearDrawings, true);
});

test("Track 17 (3): KLiveVoice audioGen single-owner bargeIn, news queue & configurable prefs", () => {
  assert.ok(KLiveVoice.STATES.includes("interrupted"));
  const g0 = KLiveVoice.getAudioGen();
  const g1 = KLiveVoice.bargeIn();
  assert.ok(g1 > g0);

  KLiveVoice.configure({ newsMode: "queue", speechRate: 1.15, bargeIn: true });
  assert.equal(KLiveVoice.getPrefs().speechRate, 1.15);
  assert.equal(KLiveVoice.queueNews("USD CPI in 10 minutes"), true);
  assert.equal(KLiveVoice.getQueuedNews().length, 1);
  const drained = KLiveVoice.drainNews();
  assert.equal(drained.length, 1);
  assert.equal(KLiveVoice.getQueuedNews().length, 0);

  KLiveVoice.endSession();
});

test("Track 17 (4): Clean Home (#v3ChatThread hidden), silent GainNode, functional prefs & zero XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const intelJs = fs.readFileSync(path.join(ROOT, "kairo-intel.js"), "utf8");
  const voiceJs = fs.readFileSync(path.join(ROOT, "kairo-live-voice.js"), "utf8");
  const chartJs = fs.readFileSync(path.join(ROOT, "kairo-chart.js"), "utf8");
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");

  assert.ok(html.includes('src="kairo-intel.js"'));
  assert.ok(html.includes('id="boardFilterBar"'));
  assert.ok(html.includes('id="v3ChatThread" hidden'));
  assert.ok(voiceJs.includes("silentGain.gain.value = 0"));
  assert.ok(v3Js.includes("kairo_prefs"));
  assert.ok(v3Js.includes("savePrefs"));
  assert.ok(v3Js.includes("applyPrefs"));
  assert.ok(v3Js.includes("Test Broker Feed"));
  assert.ok(v3Js.includes("Test Mic"));
  assert.ok(v3Js.includes("Test Speaker"));

  for (const [name, src] of [["index.html", html], ["kairo-intel.js", intelJs], ["kairo-live-voice.js", voiceJs], ["kairo-chart.js", chartJs], ["kairo-v3.js", v3Js]]) {
    assert.equal(/\.innerHTML\s*=/.test(src), false, `${name} must have zero innerHTML sinks`);
  }
});
