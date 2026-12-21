import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  TF_SEC,
  runReplay,
  walkForwardSplit,
  verifyNoLookahead,
  deriveM30FromM15,
} from "../backtest/replay.mjs";
import { parseMt5Csv, auditFrames } from "../backtest/mt5_workflow.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadBrowserModules() {
  const ctx = {
    console, Math, Date, Map, Set, Array, Object, Number, String, Boolean,
    RegExp, Error, JSON, isFinite, isNaN, parseFloat, parseInt, Promise,
    setTimeout, clearTimeout, AbortController,
  };
  vm.createContext(ctx);
  for (const f of ["kairo-core.js", "kairo-engine.js", "kairo-risk.js", "kairo-journal.js", "kairo-news.js", "kairo-knowledge.js", "kairo-data.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  vm.runInContext("this.Kairo = Kairo; this.KEngine = KEngine; this.KRisk = KRisk; this.KJournal = KJournal; this.KB = KB; this.KData = KData;", ctx);
  return ctx;
}

function genBars(tfSec, count, endT, startPx = 1.2500, drift = 0.00015) {
  const out = [];
  let px = startPx;
  const startT = endT - count * tfSec;
  for (let i = 0; i < count; i++) {
    const t = startT + i * tfSec;
    const wave = Math.sin(i * 0.28) * startPx * 0.001 + ((i % 5) - 2) * startPx * 0.00015;
    const o = px;
    const c = +(o + wave + startPx * drift).toFixed(5);
    const h = +(Math.max(o, c) + startPx * 0.0005).toFixed(5);
    const l = +(Math.min(o, c) - startPx * 0.0005).toFixed(5);
    out.push([t, o, h, l, c]);
    px = c;
  }
  return out;
}

test("KEngine.assessEvidence gates empirical standing on sample size, OOS/holdout expectancy, drawdown, and costs", () => {
  const { KEngine } = loadBrowserModules();

  // Small sample positive OOS -> inconclusive, zero boost
  const smallSample = KEngine.assessEvidence({ oosN: 12, oosAvgR: 1.4, holdN: 6, holdAvgR: 1.1, maxDrawdownR: 1.2, costsIncluded: true });
  assert.equal(smallSample.tier, "inconclusive");
  assert.equal(smallSample.scoreAdj, 0);

  // Positive OOS that collapses in holdout -> rejected, negative penalty
  const failedHoldout = KEngine.assessEvidence({ oosN: 45, oosAvgR: 0.32, holdN: 24, holdAvgR: -0.18, maxDrawdownR: 4.1, costsIncluded: true });
  assert.equal(failedHoldout.tier, "rejected");
  assert.ok(failedHoldout.scoreAdj < 0);

  // Excessive drawdown or excluded costs -> not validated, zero positive boost
  const highDd = KEngine.assessEvidence({ oosN: 50, oosAvgR: 0.22, holdN: 20, holdAvgR: 0.15, maxDrawdownR: 9.5, costsIncluded: true });
  assert.equal(highDd.tier, "inconclusive");
  assert.equal(highDd.scoreAdj, 0);

  const noCosts = KEngine.assessEvidence({ oosN: 50, oosAvgR: 0.4, holdN: 20, holdAvgR: 0.3, maxDrawdownR: 3.0, costsIncluded: false });
  assert.equal(noCosts.tier, "inconclusive");
  assert.equal(noCosts.scoreAdj, 0);

  // Genuine validated OOS + holdout after costs with bounded drawdown -> validated, positive boost
  const valid = KEngine.assessEvidence({ oosN: 60, oosAvgR: 0.28, holdN: 25, holdAvgR: 0.21, maxDrawdownR: 4.2, avgCostR: 0.08, costsIncluded: true });
  assert.equal(valid.tier, "validated");
  assert.ok(valid.scoreAdj > 0 && valid.scoreAdj <= 25);
});

test("KData.engine wires KB walk-forward evidence via opts.evidence and derives M30 causally", () => {
  const { KData, KB } = loadBrowserModules();
  const now = 1700000000;
  const frames = {
    D1: genBars(TF_SEC.D1, 200, now, 1.26, -0.0002),
    H4: genBars(TF_SEC.H4, 220, now, 1.26, -0.00015),
    H1: genBars(TF_SEC.H1, 240, now, 1.26, -0.0001),
    M15: genBars(TF_SEC.M15, 260, now, 1.26, 0.0001),
    M5: genBars(TF_SEC.M5, 240, now, 1.26, 0.0001),
    M1: genBars(TF_SEC.M1, 240, now, 1.26, 0.0001),
  };
  const evMap = KData.evidenceFor("GBPUSD");
  assert.ok(evMap["intraday|GBPUSD"] && evMap["swing|GBPUSD"]);

  KB.importEvidence({ "position|GBPUSD": { oosN: 42, oosAvgR: -0.14, holdN: 18, holdAvgR: -0.09, maxDrawdownR: 6.1, costsIncluded: true, verdict: "REJECTED" } });
  const merged = KData.evidenceFor("GBPUSD");
  assert.equal(merged["position|GBPUSD"].verdict, "REJECTED");

  const { mtf } = KData.engine("GBPUSD", { frames, bid: 1.2605, ask: 1.2606 });
  assert.ok(mtf && mtf.tf.M30 && mtf.tf.M30.n >= 60, "M30 should be derived and scanned");
  assert.equal(mtf.comparison.rankedHorizons.length, 4);
  KB.clearImportedEvidence();
});

test("Weak, stale, unconfirmed, and contradictory setups never become actionable signals even if ranked #1", () => {
  const { KEngine, KRisk } = loadBrowserModules();
  const now = 1700000000;
  // Stale data across all horizons (bars ended 10 hours ago -> even position 6h staleSec blocks)
  const staleEnd = now - 10 * 3600;
  const staleFrames = {
    D1: genBars(TF_SEC.D1, 180, staleEnd, 1.08),
    H4: genBars(TF_SEC.H4, 180, staleEnd, 1.08),
    H1: genBars(TF_SEC.H1, 180, staleEnd, 1.08),
    M15: genBars(TF_SEC.M15, 180, staleEnd, 1.08),
    M5: genBars(TF_SEC.M5, 180, staleEnd, 1.08),
    M1: genBars(TF_SEC.M1, 180, staleEnd, 1.08),
  };
  const staleRead = KEngine.read("EURUSD", staleFrames, { now, typicalSpread: 0.00008 });
  assert.equal(staleRead.comparison.actionable, false);
  for (const hz of ["scalp", "intraday", "swing", "position"]) {
    assert.notEqual(staleRead.horizons[hz].status, KEngine.STATUS.ENTRY);
    assert.equal(staleRead.horizons[hz].confirmationStatus, "blocked");
  }

  // KRisk position staleness parity: 1 hour old feed is OK for position (limit 21600s) but blocked at 7 hours
  const posSetup = {
    id: "EURUSD|position|pullback|buy|1700000000",
    horizon: "position",
    side: "buy",
    dir: 1,
    status: "ENTRY CONFIRMED",
    entry: 1.0850,
    stop: 1.0750,
    stopChart: 1.0750,
    risk: 0.01008,
    riskChart: 0.0100,
    spread: 0.00008,
  };
  const okPos = KRisk.evaluate(posSetup, { settings: { balanceUsd: 5000, riskPct: 1 }, symbol: "EURUSD", now, spread: 0.00008, spreadKnown: true, dataAgeSec: 3600, journal: {} });
  assert.equal(okPos.ok, true);
  const stalePos = KRisk.evaluate(posSetup, { settings: { balanceUsd: 5000, riskPct: 1 }, symbol: "EURUSD", now, spread: 0.00008, spreadKnown: true, dataAgeSec: 25000, journal: {} });
  assert.equal(stalePos.ok, false);
  assert.ok(stalePos.blocks.some((b) => b.code === "STALE"));

  // Unconfirmed setup passed to KRisk is always blocked
  const unconfirmed = KRisk.evaluate({ ...posSetup, status: "WAITING FOR CONFIRMATION" }, { settings: { balanceUsd: 5000, riskPct: 1 }, symbol: "EURUSD", now, spread: 0.00008, spreadKnown: true, dataAgeSec: 30, journal: {} });
  assert.equal(unconfirmed.ok, false);
  assert.ok(unconfirmed.blocks.some((b) => b.code === "STATUS"));

  // Extreme spread (weak cost-to-risk) blocks any triggered candidate across all horizons
  const freshFrames = {
    D1: genBars(TF_SEC.D1, 180, now, 1.08, 0.0003),
    H4: genBars(TF_SEC.H4, 180, now, 1.08, 0.0003),
    H1: genBars(TF_SEC.H1, 180, now, 1.08, -0.0003),
    M15: genBars(TF_SEC.M15, 180, now, 1.08, -0.0003),
    M5: genBars(TF_SEC.M5, 180, now, 1.08, 0.0002),
    M1: genBars(TF_SEC.M1, 180, now, 1.08, 0.0002),
  };
  const hugeSpreadRead = KEngine.read("EURUSD", freshFrames, { now, spread: 0.0500 });
  assert.equal(hugeSpreadRead.comparison.actionable, false);
});

test("Position and momentum replay, walk-forward evidence export, and MT5 CSV/audit workflow execute causally", () => {
  const endT = 1700000000;
  const m15 = genBars(TF_SEC.M15, 260, endT, 1.2500, 0.0002);
  const frames = {
    D1: genBars(TF_SEC.D1, 220, endT, 1.2500, 0.0003),
    H4: genBars(TF_SEC.H4, 240, endT, 1.2500, 0.00025),
    H1: genBars(TF_SEC.H1, 240, endT, 1.2500, 0.0002),
    M30: deriveM30FromM15(m15),
    M15: m15,
    M5: genBars(TF_SEC.M5, 220, endT, 1.2500, 0.00015),
    M1: genBars(TF_SEC.M1, 220, endT, 1.2500, 0.0001),
  };

  const posReplay = runReplay({ symbol: "GBPUSD", frames, horizon: "position" });
  assert.equal(posReplay.triggerTf, "H4");
  assert.ok("byStrategy" in posReplay.summary && "avgCostR" in posReplay.summary);

  const momReplay = runReplay({ symbol: "GBPUSD", frames, horizon: "swing", strategy: "momentum" });
  assert.equal(momReplay.strategy, "momentum");
  assert.ok(momReplay.trades.every((t) => t.type === "momentum"));

  const posWf = walkForwardSplit({ symbol: "GBPUSD", frames, horizon: "position" });
  assert.ok(posWf.evidence["position|GBPUSD"]);
  assert.ok(["untested", "inconclusive", "rejected", "validated"].includes(posWf.assessment.tier));

  const asOf = frames.H4[150][0] + TF_SEC.H4;
  const lookahead = verifyNoLookahead("GBPUSD", frames, asOf, "position");
  assert.equal(lookahead.ok, true);

  // MT5 CSV parser + frame auditor
  const csv = [
    "<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>",
    "2026.12.18\t10:00:00\t1.25000\t1.25120\t1.24950\t1.25080\t412",
    "2026.12.18\t11:00:00\t1.25080\t1.25200\t1.25010\t1.25150\t389",
  ].join("\n");
  const parsed = parseMt5Csv(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0][1], 1.25);
  const audit = auditFrames("GBPUSD", frames);
  assert.equal(audit.timeframes.H4.ok, true);
  assert.ok(audit.datasetGaps.length > 0, "Should report exact recommended bar gaps for small sample windows");
});

test("UI exposes comparison, conflicts, confirmation status, ranked opportunities, and keeps zero DOM XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="comp"'));
  assert.ok(html.includes("function renderComparison("));
  assert.ok(html.includes("cmp.preferredReason") && html.includes("cmp.conflicts") && html.includes("cmp.rankedHorizons"));
  assert.ok(html.includes('id="tabM30"'));
  assert.ok(html.includes("live order execution is disabled"));
  assert.equal(/\.innerHTML\s*=|\.outerHTML\s*=|document\.write\s*\(/.test(html), false, "Must have zero DOM XSS sinks");
});
