import test from "node:test";
import assert from "node:assert/strict";
import { sliceCausalFrames, computeCostPrice, runReplay, walkForwardSplit, verifyNoLookahead, TF_SEC } from "../backtest/replay.mjs";

function genBars(tfSec, count, startT = 1700000000, startPx = 1.1000) {
  const out = [];
  let px = startPx;
  for (let i = 0; i < count; i++) {
    const t = startT + i * tfSec;
    const wave = Math.sin(i * 0.35) * 0.0008 + ((i % 7) - 3) * 0.0001;
    const o = px;
    const c = +(o + wave).toFixed(5);
    const h = +(Math.max(o, c) + 0.0003).toFixed(5);
    const l = +(Math.min(o, c) - 0.0003).toFixed(5);
    out.push([t, o, h, l, c]);
    px = c;
  }
  return out;
}

function makeFrames() {
  const endT = 1700000000 + 400 * 300;
  return {
    D1: genBars(TF_SEC.D1, 120, endT - 120 * TF_SEC.D1),
    H4: genBars(TF_SEC.H4, 150, endT - 150 * TF_SEC.H4),
    H1: genBars(TF_SEC.H1, 200, endT - 200 * TF_SEC.H1),
    M15: genBars(TF_SEC.M15, 250, endT - 250 * TF_SEC.M15),
    M5: genBars(TF_SEC.M5, 300, endT - 300 * TF_SEC.M5),
    M1: genBars(TF_SEC.M1, 300, endT - 300 * TF_SEC.M1),
  };
}

test("sliceCausalFrames strictly excludes forming and future bars", () => {
  const frames = makeFrames();
  const asOf = frames.M5[150][0] + TF_SEC.M5; // bar 150 just closed; bar 151 is forming/future
  const sliced = sliceCausalFrames(frames, asOf);
  assert.equal(sliced.M5[sliced.M5.length - 1][0], frames.M5[150][0]);
  for (const tf of Object.keys(sliced)) {
    for (const b of sliced[tf]) {
      assert.ok(b[0] + TF_SEC[tf] <= asOf, `${tf} bar ${b[0]} leaks past ${asOf}`);
    }
  }
});

test("computeCostPrice models rollover spread widening, slippage, and commission", () => {
  const normal = computeCostPrice("EURUSD", 1.1, 0.00008, 1700049600); // 12:00 UTC
  const rollover = computeCostPrice("EURUSD", 1.1, 0.00008, 1700082000); // 21:00 UTC
  assert.ok(rollover.spread > normal.spread);
  assert.ok(normal.slipPerSide > 0);
  assert.ok(normal.commPrice > 0);
  assert.ok(normal.totalRoundTripCost > normal.spread);
});

test("verifyNoLookahead confirms causal invariance", () => {
  const frames = makeFrames();
  const asOf = frames.M5[200][0] + TF_SEC.M5;
  const check = verifyNoLookahead("EURUSD", frames, asOf, "intraday");
  assert.equal(check.ok, true);
  assert.equal(check.noFutureBar, true);
});

test("runReplay and walkForwardSplit execute cleanly on M5 intraday and M1 scalp", () => {
  const frames = makeFrames();
  const res = runReplay({ symbol: "EURUSD", frames, horizon: "intraday" });
  assert.equal(res.triggerTf, "M5");
  assert.ok(typeof res.summary.n === "number");
  assert.ok("withTrend" in res.summary.byHtfAlignment && "counterTrend" in res.summary.byHtfAlignment);

  const scalpRes = runReplay({ symbol: "EURUSD", frames, horizon: "scalp" });
  assert.equal(scalpRes.triggerTf, "M1");
  assert.ok(typeof scalpRes.summary.n === "number");

  const wf = walkForwardSplit({ symbol: "EURUSD", frames, horizon: "intraday" });
  assert.ok("inSample" in wf && "outOfSample" in wf && "holdout" in wf);
});

