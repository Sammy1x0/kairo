import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const KEngine = require("../kairo-engine.js");
const KRisk = require("../kairo-risk.js");
const ROOT = path.resolve(import.meta.dirname, "..");

const NOW = 1797880000;

function baseSetup(over = {}) {
  return {
    type: "pullback",
    side: "buy",
    dir: 1,
    horizon: "swing",
    status: KEngine.STATUS.ENTRY,
    entry: 0.86688,
    entryMax: 0.86799,
    stop: 0.86386,
    stopChart: 0.86386,
    t1: 0.87315,
    t1Chart: 0.87315,
    t2: 0.87942,
    t2Chart: 0.87942,
    risk: 0.00316,
    riskChart: 0.00302,
    spread: 0.00014,
    spreadR: 0.04,
    rr1: 1.94,
    rr2: 3.92,
    triggerLevel: 0.86670,
    confirmedT: NOW - 1800,
    expiresT: NOW + 120 * 3600,
    ageBars: 1,
    moved: 0.02,
    blocks: [],
    _hitStop: false,
    _hitT1: false,
    _trigI: 50,
    ...over,
  };
}

function healthyR(extra = {}) {
  return {
    D1:  { tf: "D1",  trend: "bull", atrLast: 0.0045, indicators: { adx: 35, plusDI: 26, minusDI: 10, diDir: "bull", priceVsEma20: "above" } },
    H4:  { tf: "H4",  trend: "bull", atrLast: 0.0020, zones: [], sweeps: [], indicators: { adx: 25, plusDI: 24, minusDI: 12, diDir: "bull", priceVsEma20: "above" } },
    H1:  { tf: "H1",  trend: "bull", atrLast: 0.0010, sweeps: [], indicators: { adx: 24, plusDI: 23, minusDI: 11, diDir: "bull", priceVsEma20: "above" } },
    M15: { tf: "M15", trend: "bull", atrLast: 0.0004, indicators: { adx: 20, plusDI: 20, minusDI: 14, diDir: "bull", priceVsEma20: "above" } },
    M5:  { tf: "M5",  trend: "bear", atrLast: 0.0002, indicators: { adx: 21, plusDI: 12, minusDI: 22, diDir: "bear", priceVsEma20: "below" } },
    ...extra,
  };
}

test("Track 10: adaptive entry intelligence covers all 9 ENTRY_CLASS outcomes without chasing price", () => {
  const C = KEngine.ENTRY_CLASS;
  const R = healthyR();
  const baseCtx = { px: 0.86695, ask: 0.86709, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 };

  // 1. ORIGINAL_VALID
  const rvOrig = KEngine.revalidateEntry(baseSetup(), R, baseCtx);
  assert.equal(rvOrig.adaptiveEntry.classification, C.ORIGINAL_VALID);
  assert.equal(rvOrig.adaptiveEntry.action, "KEEP_ORIGINAL");

  // 2. NORMAL_PULLBACK
  const rvPb = KEngine.revalidateEntry(baseSetup({ moved: -0.10 }), R, { ...baseCtx, px: 0.86670, ask: 0.86684 });
  assert.equal(rvPb.adaptiveEntry.classification, C.NORMAL_PULLBACK);
  assert.equal(rvPb.adaptiveEntry.action, "KEEP_ORIGINAL");

  // 3. BREAKOUT_RETEST
  const rvBo = KEngine.revalidateEntry(baseSetup({ type: "breakout" }), R, baseCtx);
  assert.equal(rvBo.adaptiveEntry.classification, C.BREAKOUT_RETEST);
  assert.equal(rvBo.adaptiveEntry.action, "KEEP_ORIGINAL");

  // 4. SWEEP_RECOVERY
  const RWithSweep = healthyR({ H1: { ...R.H1, sweeps: [{ side: "low", level: 0.8660 }] } });
  const rvSw = KEngine.revalidateEntry(baseSetup({ type: "sweep" }), RWithSweep, baseCtx);
  assert.equal(rvSw.adaptiveEntry.classification, C.SWEEP_RECOVERY);
  assert.equal(rvSw.adaptiveEntry.action, "KEEP_ORIGINAL");

  // 5. FAILED_BREAKOUT
  const RBear = healthyR({ H1: { ...R.H1, trend: "bear", indicators: { adx: 24, plusDI: 12, minusDI: 24, diDir: "bear", priceVsEma20: "below" } } });
  const rvFbo = KEngine.revalidateEntry(baseSetup({ type: "breakout", moved: -0.30 }), RBear, { ...baseCtx, px: 0.86580, ask: 0.86594 });
  assert.equal(rvFbo.adaptiveEntry.classification, C.FAILED_BREAKOUT);
  assert.equal(rvFbo.adaptiveEntry.action, "AWAIT_CONFIRMATION");

  // 6. BETTER_DEVELOPING with conditional revised entry at a fresh unbroken demand zone
  const RZone = healthyR({
    H4: { ...R.H4, zones: [{ kind: "demand", lo: 0.86520, hi: 0.86590, broken: false }] },
    H1: RBear.H1,
  });
  const rvBetter = KEngine.revalidateEntry(baseSetup({ type: "pullback", moved: -0.30 }), RZone, { ...baseCtx, px: 0.86595, ask: 0.86609 });
  assert.equal(rvBetter.adaptiveEntry.classification, C.BETTER_DEVELOPING);
  assert.equal(rvBetter.adaptiveEntry.action, "REVISE_CONDITIONAL");
  assert.equal(rvBetter.adaptiveEntry.revised.conditional, true);
  assert.ok(rvBetter.adaptiveEntry.revised.netRR1 > rvBetter.liveRR1);

  // 7. PRICE_CHASING (never auto-moves entry to chase price)
  const rvChase = KEngine.revalidateEntry(baseSetup({ moved: 0.55, ageBars: 1 }), R, { ...baseCtx, px: 0.86860, ask: 0.86874 });
  assert.equal(rvChase.adaptiveEntry.classification, C.PRICE_CHASING);
  assert.equal(rvChase.adaptiveEntry.action, "CANCEL");

  // 8. ENTRY_MISSED (expired bar count)
  const rvMiss = KEngine.revalidateEntry(baseSetup({ moved: 0.10, ageBars: 8 }), R, baseCtx);
  assert.equal(rvMiss.adaptiveEntry.classification, C.ENTRY_MISSED);
  assert.equal(rvMiss.adaptiveEntry.action, "CANCEL");

  // 9. SETUP_INVALIDATED
  const rvInv = KEngine.revalidateEntry(baseSetup({ _hitStop: true }), R, { ...baseCtx, px: 0.86350, ask: 0.86364 });
  assert.equal(rvInv.adaptiveEntry.classification, C.SETUP_INVALIDATED);
  assert.equal(rvInv.adaptiveEntry.action, "CANCEL");
});

test("Track 10: JustMarkets USC cent-account sizing prevents double conversion and labels estimated specs", () => {
  const ready = {
    id: "USDCHF.c|swing|range|buy|1",
    side: "buy",
    dir: 1,
    horizon: "swing",
    status: "ENTRY CONFIRMED",
    executionState: "READY TO EXECUTE",
    entry: 0.86688,
    stop: 0.86386,
    stopChart: 0.86386,
    risk: 0.00316,
    riskChart: 0.00302,
    spread: 0.00014,
  };
  const common = { symbol: "USDCHF.c", now: NOW, spread: 0.00014, spreadKnown: true, dataAgeSec: 60 };

  // Reference: verified contractSize 1,000 units (1 cent lot) with balanceUsd: 100
  const ref = KRisk.evaluate(ready, {
    ...common,
    settings: { balanceUsd: 100, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
    brokerSpec: { contractSize: 1000, minLot: 0.01, maxLot: 100, volumeStep: 0.01, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(ref.ok, true);
  assert.equal(ref.specVerified, true);

  // Tick value quoted in USC: 1.15356 USC per 0.00001 tick on 1,000 units = 1.15356 / 100 USD = 0.0115356 USD
  const tvUsc = KRisk.evaluate(ready, {
    ...common,
    settings: { balanceUsc: 10000, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
    brokerSpec: { tickSize: 0.00001, tickValue: 1.15356, tickValueCurrency: "USC", minLot: 0.01, maxLot: 100, volumeStep: 0.01, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(tvUsc.ok, true);
  assert.equal(tvUsc.centConversionApplied, true);
  assert.equal(tvUsc.lots, ref.lots); // balanceUsc: 10000 === balanceUsd: 100; ZERO double conversion!

  // Tick value quoted directly in USD: must NOT divide by 100 again!
  const tvUsd = KRisk.evaluate(ready, {
    ...common,
    settings: { balanceUsd: 100, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
    brokerSpec: { tickSize: 0.00001, tickValue: 0.0115356, tickValueCurrency: "USD", minLot: 0.01, maxLot: 100, volumeStep: 0.01, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(tvUsd.ok, true);
  assert.equal(tvUsd.centConversionApplied, false);
  assert.equal(tvUsd.lots, ref.lots);

  // Missing brokerSpec -> specVerified: false + SPEC_ESTIMATED note
  const est = KRisk.evaluate(ready, {
    ...common,
    settings: { balanceUsd: 100, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(est.specVerified, false);
  assert.ok(est.notes.some(n => n.code === "SPEC_ESTIMATED"));
});

test("Track 10 E2E flow: KData -> KEngine -> KRisk -> KJournal -> KB -> KBrain parity and zero XSS sinks", () => {
  const liveNow = Math.floor(Date.now() / 1000);
  const mkBars = (n, sec, startPx) => {
    const startT = liveNow - n * sec;
    return Array.from({ length: n }, (_, i) => {
      const c = +(startPx + Math.sin(i * 0.35) * 0.0012 + i * 0.00003).toFixed(5);
      const o = i === 0 ? startPx : +(startPx + Math.sin((i - 1) * 0.35) * 0.0012 + (i - 1) * 0.00003).toFixed(5);
      return [startT + i * sec, o, Math.max(o, c) + 0.0003, Math.min(o, c) - 0.0003, c];
    });
  };
  const frames = {
    D1: mkBars(90, 86400, 0.8500),
    H4: mkBars(90, 14400, 0.8600),
    H1: mkBars(90, 3600, 0.8650),
    M15: mkBars(130, 900, 0.8660),
    M5: mkBars(90, 300, 0.8660),
    M1: mkBars(90, 60, 0.8660),
  };

  const ctx = { localStorage: { getItem: () => "", setItem() {}, removeItem() {} }, console, Math, Date, JSON };
  vm.createContext(ctx);
  for (const f of ["kairo-core.js", "kairo-engine.js", "kairo-risk.js", "kairo-journal.js", "kairo-knowledge.js", "kairo-data.js", "kairo-brain.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx);
  }
  vm.runInContext("this.KData=KData;this.KEngine=KEngine;this.KRisk=KRisk;this.KJournal=KJournal;this.KB=KB;this.KBrain=KBrain;", ctx);

  const eng = ctx.KData.engine("USDCHF.c", { frames, bid: 0.86587, ask: 0.86601 });
  assert.ok(eng.mtf);
  assert.equal(eng.mtf.developing.H1.provisional, true);
  assert.ok(eng.mtf.tf.H1.indicators);

  const d = { symbol: "USDCHF.c", name: "dollar swiss", digits: 5, as_of_utc: "2026-12-22 06:20:00", source: "External test", spreadNote: eng.spreadNote, broker: false, data_age_min: 1, mtf: eng.mtf, desk: [] };
  const spoken = ctx.KB.read(d, "swing");
  assert.ok(Array.isArray(spoken) && spoken.length >= 2);
  const v = ctx.KBrain.validateNumbers(spoken.join(" "), d);
  assert.equal(v.ok, true, `Ungrounded numbers in spoken output: ${v.ungrounded.join(", ")}`);

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /Entry assessment/);
  assert.match(html, /Conditional revised entry/);
  assert.match(html, /\(estimated spec\)/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);
});

test("Real-world USDCHF.c case study (screenshot observations, not live bars): compares 0.86584 vs 0.86620, flags premature limit fill & M1-only recovery", () => {
  const spread = 0.00014; // 1.4 pips reference spread
  const R = {
    D1:  { tf: "D1",  trend: "bull", atrLast: 0.00646, indicators: { ema20Slope: "rising", priceVsEma20: "above", adx: 66.49, plusDI: 19.97, minusDI: 4.61, diDir: "bull", diStrength: "strong" } },
    H4:  { tf: "H4",  trend: "bull", atrLast: 0.00182, zones: [{ kind: "demand", lo: 0.86450, hi: 0.86500, broken: false }], sweeps: [], indicators: { ema20Slope: "flat", priceVsEma20: "at", adx: 12.16, plusDI: 13.85, minusDI: 14.12, diDir: "neutral", diStrength: "weak" } },
    H1:  { tf: "H1",  trend: "bear", atrLast: 0.00100, sweeps: [], indicators: { ema20Slope: "falling", priceVsEma20: "below", adx: 16.93, plusDI: 12.44, minusDI: 18.74, diDir: "bear", diStrength: "weak" } },
    M15: { tf: "M15", trend: null,   atrLast: 0.00040, indicators: { ema20Slope: "flat", priceVsEma20: "at", adx: 17.74, plusDI: 19.20, minusDI: 17.44, diDir: "bull", diStrength: "weak" } },
    M1:  { tf: "M1",  trend: "bull", atrLast: 0.00008, indicators: { ema20Slope: "rising", priceVsEma20: "above", adx: 25.04, plusDI: 24.43, minusDI: 10.62, diDir: "bull", diStrength: "strong" } },
  };
  const origSetup = baseSetup({
    id: "USDCHF.c|swing|pullback|buy|orig",
    entry: 0.86584,
    stop: 0.86375,
    stopChart: 0.86375,
    t1: 0.87315,
    t1Chart: 0.87315,
    riskChart: 0.00209,
    risk: 0.00223,
    spread,
    triggerLevel: 0.86670,
    moved: 0,
  });
  const cmp = KEngine.compareEntryRevision(origSetup, 0.86620, R, {
    px: 0.86635,
    ask: 0.86635 + spread,
    spread,
    now: NOW,
    dataAgeSec: 30,
    dg: 5,
    orderType: "limit",
  });
  assert.equal(cmp.verdict, "WORSE_UNCONFIRMED");
  assert.equal(cmp.priceWorse, true);
  assert.equal(cmp.structuralBacking, false);
  assert.equal(cmp.preliminaryLtfOnly, true);
  assert.equal(cmp.prematureFillRisk, true);
  assert.ok(cmp.revNetRR1 < cmp.origNetRR1);
  assert.equal(cmp.stopSetupATR, 1.35); // 24.5 / 18.2 H4 ATR (NOT D1 ATR)
  assert.equal(cmp.revisedRevalidation.executionState, KEngine.EXEC_STATUS.REVALIDATE);
  assert.equal(cmp.revisedRevalidation.adaptiveEntry.classification, KEngine.ENTRY_CLASS.AWAITING_RECONFIRM);

  // Separate M1 scalp check: 1.4 pip spread vs 0.8 pip M1 ATR = 175% -> SPREAD_VOL blocked
  const scalpRv = KEngine.revalidateEntry(
    baseSetup({ horizon: "scalp", entry: 0.86620, stop: 0.86590, stopChart: 0.86590, t1: 0.86680, t1Chart: 0.86680, risk: 0.00044, riskChart: 0.00030, triggerLevel: 0.86610, moved: 0 }),
    R,
    { px: 0.86635, ask: 0.86635 + spread, spread, now: NOW, dataAgeSec: 15, dg: 5 }
  );
  assert.equal(scalpRv.ready, false);
  assert.ok(scalpRv.blocks.some(b => b.code === "SPREAD_VOL"));

  // USC cent account sizing on 967.72 USC ($9.6772) at 1% max risk
  const riskRes = KRisk.evaluate(
    { ...origSetup, entry: 0.86620, riskChart: 0.00245, risk: 0.00259, executionState: "READY TO EXECUTE" },
    {
      symbol: "USDCHF.c",
      now: NOW,
      spread,
      spreadKnown: false,
      dataAgeSec: 30,
      settings: { balanceUsc: 967.72, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
    }
  );
  assert.equal(riskRes.ok, true);
  assert.equal(riskRes.accountCurrency, "USC");
  assert.equal(riskRes.specVerified, false);
  assert.ok(riskRes.notes.some(n => n.code === "SPEC_ESTIMATED"));
  assert.equal(riskRes.lots, 0.03);
  assert.ok(riskRes.lossAccount >= 8.9 && riskRes.lossAccount <= 9.1); // ~8.97 USC (0.93% of 967.72 USC)
  assert.equal(riskRes.lossAtMinLotUsd, 0.03);
});
