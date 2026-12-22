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
const KJournal = require(path.join(ROOT, "kairo-journal.js"));
const KNews = require(path.join(ROOT, "kairo-news.js"));
const KB = require(path.join(ROOT, "kairo-knowledge.js"));
const KData = require(path.join(ROOT, "kairo-data.js"));
const Kairo = require(path.join(ROOT, "kairo-core.js"));
global.KIntermarket = KIntermarket;
global.KEngine = KEngine;
global.KRisk = KRisk;
global.KJournal = KJournal;
global.KNews = KNews;
global.KB = KB;
global.Kairo = Kairo;
const { KBrain } = require(path.join(ROOT, "kairo-brain.js"));

function makeSeries(startPrice, driftPerBar, n, tfSec, t0) {
  const out = [];
  let p = startPrice;
  for (let i = 0; i < n; i++) {
    const o = p;
    const wave = Math.sin(i * 0.45) * (startPrice * 0.0008);
    const c = o + driftPerBar + wave * 0.25;
    const hi = Math.max(o, c) + startPrice * 0.0009;
    const lo = Math.min(o, c) - startPrice * 0.0009;
    out.push([t0 + i * tfSec, +o.toFixed(5), +hi.toFixed(5), +lo.toFixed(5), +c.toFixed(5)]);
    p = c;
  }
  return out;
}

function makeMultiSymbolFrames(nowSec) {
  const h1Start = Math.floor(nowSec / 3600) * 3600 - 160 * 3600;
  const d1Start = Math.floor(nowSec / 86400) * 86400 - 80 * 86400;
  const h4Start = Math.floor(nowSec / 14400) * 14400 - 120 * 14400;
  const m15Start = Math.floor(nowSec / 900) * 900 - 200 * 900;
  const mk = (p, dH1, dD1) => ({
    D1: makeSeries(p, dD1, 80, 86400, d1Start),
    H4: makeSeries(p, dH1 * 2, 120, 14400, h4Start),
    H1: makeSeries(p, dH1, 160, 3600, h1Start),
    M15: makeSeries(p, dH1 * 0.35, 200, 900, m15Start),
  });
  return {
    EURUSD: mk(1.08, -0.00035, -0.0012),
    GBPUSD: mk(1.26, -0.00032, -0.0010),
    AUDUSD: mk(0.66, -0.00022, -0.0007),
    NZDUSD: mk(0.60, -0.00018, -0.0006),
    USDJPY: mk(152.0, 0.08, 0.25),
    USDCHF: mk(0.88, 0.00028, 0.0009),
    USDCAD: mk(1.38, 0.00030, 0.0010),
    XAUUSD: mk(2650, -0.8, -3.0),
  };
}

test("Track 11 (1): KIntermarket currency strength, synthetic DXY, correlation matrix & zero-lookahead", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const feedPath = "/tmp/feed_mt5.json";
  let symbolFrames = null;
  let asOfSec = nowSec;
  if (fs.existsSync(feedPath)) {
    const raw = JSON.parse(fs.readFileSync(feedPath, "utf8"));
    symbolFrames = {};
    for (const [s, v] of Object.entries(raw.symbols || {})) symbolFrames[s] = v.frames;
    const h1 = symbolFrames.EURUSD && symbolFrames.EURUSD.H1;
    if (h1 && h1.length > 20) asOfSec = h1[h1.length - 10][0] + 3600;
  } else {
    symbolFrames = makeMultiSymbolFrames(nowSec);
    asOfSec = symbolFrames.EURUSD.H1[140][0] + 3600;
  }

  const im1 = KIntermarket.analyze(symbolFrames, { asOfSec });
  assert.ok(im1.strength && im1.strength.strongest && im1.strength.weakest);
  assert.ok(im1.strength.pairsUsed.length >= 6);
  assert.equal(im1.dxy.synthetic, true);
  assert.ok(["bull", "bear", "neutral"].includes(im1.dxy.trend));
  assert.ok(im1.correlations && im1.correlations.pairs.length >= 6);
  const rEuChf = KIntermarket.pairCorrelation(im1.correlations, "EURUSD", "USDCHF");
  assert.ok(rEuChf == null || (rEuChf >= -1 && rEuChf <= 1));

  // Mutate future bars strictly after asOfSec and verify causal invariance
  const mutated = JSON.parse(JSON.stringify(symbolFrames));
  for (const fr of Object.values(mutated)) {
    for (const [tf, bars] of Object.entries(fr)) {
      const tfSec = KEngine.TF_SEC[tf] || 3600;
      for (const b of bars) {
        if (b[0] + tfSec > asOfSec) { b[2] *= 1.5; b[3] *= 0.5; b[4] *= 1.3; }
      }
    }
  }
  const im2 = KIntermarket.analyze(mutated, { asOfSec });
  assert.deepEqual(im1.strength.currencies, im2.strength.currencies);
  assert.equal(im1.dxy.slope, im2.dxy.slope);
  assert.deepEqual(im1.correlations.matrix, im2.correlations.matrix);
});

test("Track 11 (2): Anti-double-counting orthogonal evidence buckets & intermarket never auto-vetoes", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const frames = makeMultiSymbolFrames(nowSec);
  const im = KIntermarket.analyze(frames);
  assert.equal(im.dxy.trend, "bull"); // Strong USD basket in fixture

  const setup = {
    horizon: "swing",
    type: "pullback",
    side: "buy",
    dir: 1,
    triggerTf: "H1",
    triggerKind: "CHoCH",
    strongTrigger: true,
    withContext: true,
    withSetup: true,
    withDaily: true,
    rr1: 2.1,
    liveRR1: 2.0,
    spreadR: 0.06,
    spreadTrgATR: 0.12,
    moved: 0.05,
    triggerVolume: { value: 220, ratio: 1.4, state: "expanding" },
    empirical: { tier: "unvalidated", note: "unvalidated" },
  };
  const R = {
    H1: { indicators: { priceVsEma20: "above", emaSlope: "bull", diDir: "bull", adx: 28 } },
  };
  const ev = KEngine.evaluateEvidence(setup, R, { sym: "EURUSD", intermarket: im, newsRead: { side: "sell" } });
  assert.equal(ev.vetoApplied, false);
  assert.ok(ev.collapsedGroups.includes("momentumTrend"));
  assert.ok(ev.collapsedGroups.includes("intermarket"));
  assert.ok(ev.buckets.momentumTrend.collapsedIndicators.length >= 4);
  assert.ok(ev.buckets.intermarket.collapsedIndicators.includes("currency_strength"));
  assert.ok(ev.buckets.intermarket.collapsedIndicators.includes("dxy"));
  assert.ok(ev.disagreements.some((d) => d.includes("intermarket")));
  assert.ok(ev.disagreements.some((d) => d.includes("news")));
  assert.ok(ev.scoreDelta >= -25 && ev.scoreDelta <= 25);
});

test("Track 11 (3): Adaptive strategy weighting differs between scalp/range and position/momentum", () => {
  const scalpRange = KEngine.EVIDENCE_WEIGHTS.scalp.range;
  const posMom = KEngine.EVIDENCE_WEIGHTS.position.momentum;
  assert.ok(scalpRange.structure > posMom.structure);
  assert.ok(scalpRange.execution > posMom.execution);
  assert.ok(posMom.momentumTrend > scalpRange.momentumTrend);
  assert.ok(posMom.intermarket > scalpRange.intermarket);

  // Valid countertrend scalp with strong local structure & execution still yields positive composite score
  const ctScalp = {
    horizon: "scalp",
    type: "range",
    side: "buy",
    dir: 1,
    triggerTf: "M1",
    triggerKind: "CHoCH",
    strongTrigger: true,
    withContext: false,
    withSetup: false,
    withDaily: false,
    rr1: 2.2,
    liveRR1: 2.1,
    spreadR: 0.05,
    spreadTrgATR: 0.10,
    moved: 0.02,
  };
  const ev = KEngine.evaluateEvidence(ctScalp, { M1: { indicators: { priceVsEma20: "above", emaSlope: "bull", diDir: "bull", adx: 24 } } }, { sym: "EURUSD" });
  assert.equal(ev.vetoApplied, false);
  assert.ok(ev.composite > 0.25, `expected positive composite for strong countertrend scalp, got ${ev.composite}`);
});

test("Track 11 (4): KRisk portfolioExposure & correlated sizing scaling vs hard 2% ceiling", () => {
  const baseSetup = {
    id: "EURUSD|intraday|buy|1000",
    symbol: "EURUSD",
    horizon: "intraday",
    type: "pullback",
    side: "buy",
    dir: 1,
    entry: 1.1000,
    stop: 1.0980,
    stopChart: 1.0980,
    risk: 0.0020,
    spread: 0.0001,
    status: "ENTRY CONFIRMED",
  };
  const corrs = { matrix: { EURUSD: { GBPUSD: 0.85, USDCHF: -0.9 }, GBPUSD: { EURUSD: 0.85 }, USDCHF: { EURUSD: -0.9 } } };
  const baseState = {
    symbol: "EURUSD",
    now: 1700000010,
    spread: 0.0001,
    spreadKnown: true,
    dataAgeSec: 10,
    news: [],
    correlations: corrs,
  };

  // Default allowCorrelatedScaling: false => preserves Track 1 CORRELATED block
  const blocked = KRisk.evaluate(baseSetup, {
    ...baseState,
    settings: { balanceUsd: 10000, riskPct: 1, maxOpen: 2 },
    journal: { open: [{ symbol: "GBPUSD", side: "buy", dir: 1, lossUsd: 80 }] },
  });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blocks.some((b) => b.code === "CORRELATED"));

  // allowCorrelatedScaling: true => scales down to 50% instead of rejecting
  const scaled = KRisk.evaluate(baseSetup, {
    ...baseState,
    settings: { balanceUsd: 10000, riskPct: 1, maxOpen: 2, allowCorrelatedScaling: true, correlatedScaleFactor: 0.5 },
    journal: { open: [{ symbol: "GBPUSD", side: "buy", dir: 1, lossUsd: 80 }] },
  });
  assert.equal(scaled.ok, true);
  assert.equal(scaled.correlatedScaleFactor, 0.5);
  assert.ok(scaled.notes.some((n) => n.code === "CORRELATED_SCALED"));
  assert.ok(scaled.lossUsd <= 50.01);
  assert.equal(scaled.portfolioExposure.openRiskUsd, 80);
  assert.equal(scaled.portfolioExposure.netCurrencies.USD, -1);

  // Portfolio ceiling 2%: open risk already $200 on $10,000 => PORTFOLIO_RISK hard block
  const capped = KRisk.evaluate(baseSetup, {
    ...baseState,
    settings: { balanceUsd: 10000, riskPct: 1, maxOpen: 2, allowCorrelatedScaling: true },
    journal: { open: [{ symbol: "GBPUSD", side: "buy", dir: 1, lossUsd: 200 }] },
  });
  assert.equal(capped.ok, false);
  assert.ok(capped.blocks.some((b) => b.code === "PORTFOLIO_RISK"));

  // Same-symbol duplicate is still hard-blocked even with allowCorrelatedScaling: true
  const dup = KRisk.evaluate(baseSetup, {
    ...baseState,
    settings: { balanceUsd: 10000, riskPct: 1, maxOpen: 2, allowCorrelatedScaling: true },
    journal: { open: [{ symbol: "EURUSD", side: "buy", dir: 1, lossUsd: 50 }] },
  });
  assert.equal(dup.ok, false);
  assert.ok(dup.blocks.some((b) => b.code === "CORRELATED"));
});

test("Track 11 (5): Full 5-component collaboration E2E (KIntermarket + KEngine + KRisk + KNews + KJournal + KBrain)", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const frames = makeMultiSymbolFrames(nowSec);
  const im = KIntermarket.analyze(frames);
  const j = KJournal.create({ get: () => null, set: () => {} });
  const jStats = j.stats();
  const nr = KNews.read("EURUSD", [], nowSec);

  const eng = KData.engine("EURUSD", { frames: frames.EURUSD, bid: frames.EURUSD.M15.at(-1)[4], ask: frames.EURUSD.M15.at(-1)[4] + 0.0001 }, {
    intermarket: im,
    newsRead: nr,
    journalStats: jStats,
  });
  assert.ok(eng.mtf);
  assert.ok(eng.mtf.intermarket);
  assert.equal(eng.mtf.intermarket.dxy.trend, im.dxy.trend);

  const ctx = JSON.parse(KBrain.context({
    symbol: "EURUSD",
    name: "Euro / US Dollar",
    spreadNote: eng.spreadNote,
    broker: true,
    data_age_min: 1,
    as_of_utc: new Date(nowSec * 1000).toISOString().slice(0, 19).replace("T", " "),
    source: "Test broker feed",
    newsRead: nr,
    mtf: eng.mtf,
    hz: eng.mtf.auto,
  }));
  assert.ok(ctx.intermarket);
  assert.equal(ctx.intermarket.dxy.trend, im.dxy.trend);
  const v = KBrain.validateNumbers(`Synthetic DXY slope is ${im.dxy.slope} percent.`, {
    symbol: "EURUSD", name: "Euro / US Dollar", mtf: eng.mtf, hz: eng.mtf.auto,
  });
  assert.equal(v.ok, true, `unexpected ungrounded numbers: ${v.ungrounded.join(", ")}`);
});
