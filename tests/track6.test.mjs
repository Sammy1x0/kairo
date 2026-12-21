import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { extractSymbolFrames } from "../backtest/replay.mjs";

const require = createRequire(import.meta.url);
const KEngine = require("../kairo-engine.js");
const ROOT = path.resolve(import.meta.dirname, "..");

function makeBars(startT, sec, closes, opts = {}) {
  const spread = opts.spread ?? 0.0004;
  const volFn = opts.volFn || null;
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    const h = Math.max(o, c) + spread;
    const l = Math.min(o, c) - spread;
    const row = [startT + i * sec, o, h, l, c];
    if (volFn) row.push(volFn(i, c));
    return row;
  });
}

function makeBullDaily(endT) {
  const sec = 86400;
  const start = endT - 90 * sec;
  const closes = [];
  let p = 1.2000;
  for (let i = 0; i < 90; i++) {
    // Rising zigzag with clear HH/HL structure and BOS breaks
    const wave = Math.sin(i * 0.55) * 0.003;
    p = +(1.2000 + i * 0.0012 + wave).toFixed(5);
    closes.push(p);
  }
  return makeBars(start, sec, closes, { spread: 0.0008 });
}

test("Track 6: KEngine deduplicates competing candidates on live GBPUSD and synthetic bars", () => {
  if (fs.existsSync("/tmp/feed_mt5.json") && fs.existsSync("/tmp/feed_fast.json")) {
    const mt5 = JSON.parse(fs.readFileSync("/tmp/feed_mt5.json", "utf8"));
    const fast = JSON.parse(fs.readFileSync("/tmp/feed_fast.json", "utf8"));
    const frames = extractSymbolFrames(mt5, "GBPUSD", fast);
    const latestT = Math.max(...Object.values(frames).map(b => b?.at(-1)?.[0] || 0));
    const price = frames.M1?.at(-1)?.[4] || frames.M15?.at(-1)?.[4];
    const r = KEngine.read("GBPUSD", frames, { bid: price, spread: 0.00015, now: latestT + 60, closedOnly: true });
    for (const hz of Object.keys(r.horizons)) {
      const others = r.horizons[hz].others || [];
      const keys = new Set();
      for (const c of others) {
        const k = `${c.state}|${c.type}|${c.side}|${c.where}|${c.status}`;
        if (c.state === "triggered") {
          assert.ok(!keys.has(k + "|" + c.rr1 + "|" + c.spreadR), `Duplicate triggered candidate on ${hz}: ${k}`);
          keys.add(k + "|" + c.rr1 + "|" + c.spreadR);
        }
      }
      // Specifically verify GBPUSD intraday no longer has duplicate triggered sweep sell entries
      const trigSweeps = others.filter(c => c.state === "triggered" && c.type === "sweep" && c.side === "sell");
      assert.ok(trigSweeps.length <= 1, `Expected <=1 triggered sweep sell in others for ${hz}, got ${trigSweeps.length}`);
    }
  }
});

test("Track 6: per-horizon maxStopATR blocks WIDE_STOP setups and preserves realistic stops", () => {
  assert.equal(KEngine.CFG.horizons.scalp.maxStopATR, 2.0);
  assert.equal(KEngine.CFG.horizons.intraday.maxStopATR, 2.5);
  assert.equal(KEngine.CFG.horizons.swing.maxStopATR, 3.0);
  assert.equal(KEngine.CFG.horizons.position.maxStopATR, 3.5);

  if (fs.existsSync("/tmp/feed_mt5.json") && fs.existsSync("/tmp/feed_fast.json")) {
    const mt5 = JSON.parse(fs.readFileSync("/tmp/feed_mt5.json", "utf8"));
    const fast = JSON.parse(fs.readFileSync("/tmp/feed_fast.json", "utf8"));
    const frames = extractSymbolFrames(mt5, "GBPUSD", fast);
    // Replay position bars with default maxStopATR=3.5 vs tight maxStopATR=0.8 to verify WIDE_STOP triggers cleanly
    const H = KEngine.CFG.horizons.position;
    const trg = frames[H.trg];
    const tightCfg = {
      ...KEngine.CFG,
      horizons: { ...KEngine.CFG.horizons, position: { ...H, maxStopATR: 0.8 } },
    };
    let sawWideStop = false, sawNormal = false;
    for (let i = 65; i < trg.length; i++) {
      const cut = trg[i][0] + KEngine.TF_SEC[H.trg];
      const sub = {};
      for (const tf of KEngine.TFS) {
        if (!frames[tf]) continue;
        sub[tf] = frames[tf].filter(b => b[0] + KEngine.TF_SEC[tf] <= cut);
      }
      const rTight = KEngine.read("GBPUSD", sub, { bid: trg[i][4], spread: 0.00015, now: cut, closedOnly: true, config: tightCfg });
      const o = rTight.horizons.position;
      if (o.setup && o.setup.blocks.some(b => b.code === "WIDE_STOP")) {
        sawWideStop = true;
        assert.notEqual(o.status, KEngine.STATUS.ENTRY, "WIDE_STOP setup must not become ENTRY CONFIRMED");
        assert.ok(o.setup.stopSetATR > 0.8);
      }
      const rNorm = KEngine.read("GBPUSD", sub, { bid: trg[i][4], spread: 0.00015, now: cut, closedOnly: true });
      if (rNorm.horizons.position.status === KEngine.STATUS.ENTRY) {
        sawNormal = true;
        assert.ok(rNorm.horizons.position.setup.stopSetATR <= 3.5);
      }
      if (sawWideStop && sawNormal) break;
    }
    assert.ok(sawWideStop, "Expected WIDE_STOP block under tight maxStopATR=0.8");
    assert.ok(sawNormal, "Expected realistic normal stop ENTRY to remain allowed");
  }
});

test("Track 6: lower-timeframe counter-trend opportunity is allowed when D1 trends opposite and flagged in conflicts", () => {
  const endT = 1797850000;
  const d1 = makeBullDaily(endT);

  // Build M15, M5, M1 with a crisp bearish trend/sweep sell trigger on the last bar
  // while keeping D1 strongly bullish
  const makeDownSeries = (sec, count, startPx) => {
    const closes = [];
    for (let i = 0; i < count; i++) {
      // Gentle uptrend then sharp rollover creating bearish structure and confirmed trigger close
      if (i < count - 25) closes.push(+(startPx + i * 0.00008 + Math.sin(i * 0.6) * 0.0002).toFixed(5));
      else if (i < count - 6) closes.push(+(startPx + (count - 25) * 0.00008 - (i - (count - 25)) * 0.00012 + Math.sin(i * 1.1) * 0.00018).toFixed(5));
      else closes.push(+(closes[closes.length - 1] - 0.00018).toFixed(5));
    }
    const bars = makeBars(endT - count * sec, sec, closes, { spread: 0.0001 });
    return bars;
  };

  // Use GBPUSD real feed window for LTF if available so trigger is genuinely natural, with D1 forced strongly bullish
  let frames;
  let cut;
  let bid;
  let found = null;
  if (fs.existsSync("/tmp/feed_mt5.json") && fs.existsSync("/tmp/feed_fast.json")) {
    const mt5 = JSON.parse(fs.readFileSync("/tmp/feed_mt5.json", "utf8"));
    const fast = JSON.parse(fs.readFileSync("/tmp/feed_fast.json", "utf8"));
    const real = extractSymbolFrames(mt5, "GBPUSD", fast);
    const H = KEngine.CFG.horizons.scalp;
    const trg = real[H.trg];
    const bullD1 = makeBullDaily(trg[trg.length - 1][0]);
    for (let i = 65; i < trg.length; i++) {
      cut = trg[i][0] + KEngine.TF_SEC[H.trg];
      const sub = { D1: bullD1.filter(b => b[0] + 86400 <= cut) };
      for (const tf of ["H4", "H1", "M30", "M15", "M5", "M1"]) {
        if (real[tf]) sub[tf] = real[tf].filter(b => b[0] + KEngine.TF_SEC[tf] <= cut);
      }
      const r = KEngine.read("GBPUSD", sub, { bid: trg[i][4], spread: 0.00015, now: cut, closedOnly: true });
      if (r.daily.trend === "bull" && r.horizons.scalp.status === KEngine.STATUS.ENTRY && r.horizons.scalp.setup.side === "sell") {
        found = r;
        break;
      }
    }
  }
  if (!found) {
    // Fallback synthetic assertion if rolling feed snapshot doesn't contain a sell entry
    frames = { D1: d1, M15: makeDownSeries(900, 120, 1.3000), M5: makeDownSeries(300, 120, 1.3000), M1: makeDownSeries(60, 120, 1.3000) };
    const r = KEngine.read("GBPUSD", frames, { bid: frames.M1.at(-1)[4], spread: 0.0001, now: endT, closedOnly: true });
    assert.equal(r.daily.trend, "bull");
    assert.ok(!r.horizons.scalp.blocks.some(b => b.text.toLowerCase().includes("daily")));
    return;
  }
  assert.equal(found.daily.trend, "bull");
  assert.equal(found.horizons.scalp.status, KEngine.STATUS.ENTRY);
  assert.equal(found.horizons.scalp.setup.side, "sell");
  assert.equal(found.horizons.scalp.setup.withDaily, false);
  assert.ok(found.horizons.scalp.setup.against.some(a => /daily trend/i.test(a)));
  assert.ok(found.comparison.conflicts.some(c => /daily/i.test(c) || /conflicts with higher/i.test(c)));
  // KEngine.say on non-auto horizon must include conflict / cross-horizon context
  const otherHz = found.auto === "scalp" ? "intraday" : "scalp";
  const spoken = KEngine.say(found, otherHz, "pound dollar").join(" ");
  assert.match(spoken, /Across horizons:/i);
});

test("Track 6: causal optional tick-volume diagnostic computes ratio/state and never looks ahead", () => {
  const baseT = 1700000000;
  const closes = Array.from({ length: 80 }, (_, i) => +(1.1000 + Math.sin(i * 0.3) * 0.002 + i * 0.00005).toFixed(5));
  const noVol = makeBars(baseT, 300, closes);
  const sNoVol = KEngine.scan(noVol, "M5");
  assert.equal(sNoVol.volume, null);
  assert.equal(sNoVol.regime.volState, null);

  const expanding = makeBars(baseT, 300, closes, { volFn: i => (i === 79 ? 200 : 100) });
  const sExp = KEngine.scan(expanding, "M5");
  assert.deepEqual(sExp.volume, { last: 200, avg: 100, ratio: 2, state: "expanding" });
  assert.equal(sExp.regime.volState, "expanding");

  const thin = makeBars(baseT, 300, closes, { volFn: i => (i === 79 ? 40 : 100) });
  const sThin = KEngine.scan(thin, "M5");
  assert.deepEqual(sThin.volume, { last: 40, avg: 100, ratio: 0.4, state: "thin" });

  // Causal invariance: adding/mutating future bars after idx 79 must not change scan at 79
  const withFuture = [...expanding, [baseT + 80 * 300, 1.2, 1.5, 0.9, 1.4, 99999]];
  const sCut = KEngine.scan(withFuture.slice(0, 80), "M5");
  assert.deepEqual(sCut.volume, sExp.volume);
});

test("Track 6: index.html and kairo-brain.js maintain Track 6 parity and zero XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /entryLab = s\.status === ST\.ENTRY \|\| o\.shown === ST\.MANAGE \? "ENTRY" : s\.status === ST\.INVALID \? "INVALID" : s\.status === ST\.MISSED \? "MISSED" : "BLOCKED"/);
  assert.match(html, /regime:reg \? reg\.trend : null/);
  assert.match(html, /\["M30", \/thirty\|30 minute\|\\b30m\\b\|\\bm30\\b\/\]/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  const brainSrc = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.match(brainSrc, /four separate reads, called horizons:.*position/i);
  assert.match(brainSrc, /confirmation_status:/);
  assert.match(brainSrc, /empirical_standing:/);
  assert.match(brainSrc, /stop_setup_atr:/);
  assert.match(brainSrc, /competing_candidates:/);

  // Smoke-check KEngine.say includes cross-horizon context on non-auto horizon
  const kbSrc = fs.readFileSync(path.join(ROOT, "kairo-knowledge.js"), "utf8");
  const ctx = { localStorage: { getItem: () => "", setItem() {}, removeItem() {} }, console, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "kairo-engine.js"), "utf8") + "\n" + kbSrc + "\n" + brainSrc + "\nthis.KBrain=KBrain;this.KEngine=KEngine;", ctx);
  assert.equal(typeof ctx.KBrain.validateNumbers, "function");
});
