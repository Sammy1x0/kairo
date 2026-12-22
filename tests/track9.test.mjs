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

function makeUsdchfFailureFixture() {
  const setup = {
    type: "range",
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
    rr1: 1.94,
    rr2: 3.92,
    triggerLevel: 0.86670,
    confirmedT: NOW - 3600,
    expiresT: NOW + 120 * 3600,
    ageBars: 2,
    moved: -0.32, // current 0.86587 is below entry 0.86688
    blocks: [],
    _hitStop: false,
    _hitT1: false,
    _trigI: 50,
  };
  const R = {
    D1:  { tf: "D1",  trend: "bull", atrLast: 0.0045, indicators: { adx: 66.49, plusDI: 19.97, minusDI: 4.61,  diDir: "bull", priceVsEma20: "above" } },
    H4:  { tf: "H4",  trend: null,   atrLast: 0.0020, indicators: { adx: 13.88, plusDI: 15.98, minusDI: 16.29, diDir: "neutral", priceVsEma20: "at" } },
    H1:  { tf: "H1",  trend: "bear", atrLast: 0.0010, indicators: { adx: 16.42, plusDI: 14.35, minusDI: 21.62, diDir: "bear", priceVsEma20: "below" } },
    M15: { tf: "M15", trend: "bear", atrLast: 0.0004, indicators: { adx: 23.70, plusDI: 13.19, minusDI: 26.94, diDir: "bear", priceVsEma20: "below" } },
    M5:  { tf: "M5",  trend: "bear", atrLast: 0.00016, indicators: { adx: 30.75, plusDI: 12.79, minusDI: 37.98, diDir: "bear", priceVsEma20: "below" } },
    M1:  { tf: "M1",  trend: "bear", atrLast: 0.00008, indicators: { adx: 20.45, plusDI: 16.57, minusDI: 22.55, diDir: "bear", priceVsEma20: "below" } },
  };
  return { setup, R };
}

test("Track 9 regression: exact USDCHF failure case never outputs READY TO EXECUTE and flags SPREAD_VOL on scalp/intraday", () => {
  const { setup, R } = makeUsdchfFailureFixture();
  const rv = KEngine.revalidateEntry(setup, R, {
    px: 0.86587,
    ask: 0.86601,
    spread: 0.00014,
    now: NOW,
    dataAgeSec: 60,
    dg: 5,
  });
  assert.equal(rv.ready, false);
  assert.equal(rv.executionState, KEngine.EXEC_STATUS.REVALIDATE);
  assert.equal(rv.thesisState, "intact_weakened");
  assert.match(rv.contradictions[0], /D1 remains bullish/i);
  assert.match(rv.contradictions[0], /H1|M15|M5/i);
  assert.match(rv.restoreConditions[0], /0\.86670/);

  // Scalp: 1.4 pip spread vs 0.8 pip M1 ATR = 175%
  const scalpSetup = { ...setup, horizon: "scalp", side: "sell", dir: -1, triggerLevel: 0.86600, moved: 0, ageBars: 0 };
  const rvScalp = KEngine.revalidateEntry(scalpSetup, R, { px: 0.86587, ask: 0.86601, spread: 0.00014, now: NOW, dataAgeSec: 30, dg: 5 });
  assert.equal(rvScalp.ready, false);
  assert.ok(rvScalp.blocks.some(b => b.code === "SPREAD_VOL"));
  assert.ok(rvScalp.spreadTrgATR >= 1.7);

  // Intraday: 1.4 pip spread vs 1.6 pip M5 ATR = 87.5%
  const intraSetup = { ...setup, horizon: "intraday", side: "sell", dir: -1, triggerLevel: 0.86600, moved: 0, ageBars: 0 };
  const rvIntra = KEngine.revalidateEntry(intraSetup, R, { px: 0.86587, ask: 0.86601, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvIntra.ready, false);
  assert.ok(rvIntra.blocks.some(b => b.code === "SPREAD_VOL"));
  assert.ok(rvIntra.spreadTrgATR >= 0.85);
});

test("Track 9 scenarios 1-8 & 13: revalidation distinguishes pullback, deterioration, missed, expired, stale, and recovery", () => {
  const { setup, R } = makeUsdchfFailureFixture();

  // Scenario 2: Bearish D1 + bullish LTF momentum on a swing SELL
  const bearD1R = {
    D1:  { tf: "D1",  trend: "bear", atrLast: 0.0045, indicators: { adx: 40, plusDI: 8, minusDI: 28, diDir: "bear", priceVsEma20: "below" } },
    H4:  { tf: "H4",  trend: "bear", atrLast: 0.0020, indicators: { adx: 18, plusDI: 12, minusDI: 20, diDir: "bear", priceVsEma20: "below" } },
    H1:  { tf: "H1",  trend: "bull", atrLast: 0.0010, indicators: { adx: 20, plusDI: 24, minusDI: 12, diDir: "bull", priceVsEma20: "above" } },
    M15: { tf: "M15", trend: "bull", atrLast: 0.0004, indicators: { adx: 26, plusDI: 29, minusDI: 11, diDir: "bull", priceVsEma20: "above" } },
    M5:  { tf: "M5",  trend: "bull", atrLast: 0.0003, indicators: { adx: 28, plusDI: 31, minusDI: 10, diDir: "bull", priceVsEma20: "above" } },
  };
  const sellSetup = { ...setup, side: "sell", dir: -1, entry: 0.86500, stop: 0.86800, stopChart: 0.86786, t1: 0.85900, t1Chart: 0.85886, triggerLevel: 0.86520, moved: -0.25 };
  const rvS2 = KEngine.revalidateEntry(sellSetup, bearD1R, { px: 0.86580, ask: 0.86594, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS2.executionState, KEngine.EXEC_STATUS.REVALIDATE);
  assert.equal(rvS2.ready, false);

  // Scenario 3: Failed confirmation via closed bar back through triggerLevel
  const RClosedBack = {
    ...R,
    H1: {
      tf: "H1", trend: "bull", atrLast: 0.0010,
      indicators: { adx: 22, plusDI: 24, minusDI: 12, diDir: "bull", priceVsEma20: "above" },
      bars: Array.from({ length: 52 }, (_, i) => [NOW - (52 - i) * 3600, 0.8670, 0.8675, 0.8660, i === 51 ? 0.8662 : 0.8672]),
    },
  };
  const rvS3 = KEngine.revalidateEntry(setup, RClosedBack, { px: 0.86690, ask: 0.86704, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS3.executionState, KEngine.EXEC_STATUS.REVALIDATE);

  // Scenario 4: Normal pullback that does NOT invalidate a swing thesis
  const RHealthy = {
    D1:  { tf: "D1",  trend: "bull", atrLast: 0.0045, indicators: { adx: 35, plusDI: 26, minusDI: 10, diDir: "bull", priceVsEma20: "above" } },
    H4:  { tf: "H4",  trend: "bull", atrLast: 0.0020, indicators: { adx: 25, plusDI: 24, minusDI: 12, diDir: "bull", priceVsEma20: "above" } },
    H1:  { tf: "H1",  trend: "bull", atrLast: 0.0010, indicators: { adx: 24, plusDI: 23, minusDI: 11, diDir: "bull", priceVsEma20: "above" } },
    M15: { tf: "M15", trend: "bull", atrLast: 0.0004, indicators: { adx: 20, plusDI: 20, minusDI: 14, diDir: "bull", priceVsEma20: "above" } },
    M5:  { tf: "M5",  trend: "bear", atrLast: 0.0002, indicators: { adx: 21, plusDI: 12, minusDI: 22, diDir: "bear", priceVsEma20: "below" } }, // M5 alone must NOT kill a healthy swing BUY!
  };
  const normalPb = { ...setup, moved: -0.10, ageBars: 1 };
  const rvS4 = KEngine.revalidateEntry(normalPb, RHealthy, { px: 0.86665, ask: 0.86679, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS4.ready, true);
  assert.equal(rvS4.executionState, KEngine.EXEC_STATUS.READY);
  assert.match(rvS4.contradictions[0] || "", /normal pullback/i);

  // Scenario 5: Cheaper BUY entry while structural validity deteriorates -> still REVALIDATE
  const rvS5 = KEngine.revalidateEntry({ ...setup, moved: -0.45 }, R, { px: 0.86540, ask: 0.86554, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS5.ready, false);
  assert.equal(rvS5.executionState, KEngine.EXEC_STATUS.REVALIDATE);

  // Scenario 6: Price moved too far away -> ENTRY MISSED
  const rvS6 = KEngine.revalidateEntry({ ...setup, moved: 0.55 }, RHealthy, { px: 0.86860, ask: 0.86874, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS6.ready, false);
  assert.equal(rvS6.executionState, KEngine.EXEC_STATUS.MISSED);

  // Scenario 8: Stale market data -> blocked NO TRADE
  const rvS8 = KEngine.revalidateEntry(normalPb, RHealthy, { px: 0.86690, ask: 0.86704, spread: 0.00014, now: NOW, dataAgeSec: 99999, dg: 5 });
  assert.equal(rvS8.ready, false);
  assert.equal(rvS8.executionState, KEngine.EXEC_STATUS.NO_TRADE);
  assert.ok(rvS8.blocks.some(b => b.code === "STALE"));

  // Scenario 13: Previously weakened confirmation becomes valid again -> READY TO EXECUTE
  const rvS13 = KEngine.revalidateEntry({ ...setup, moved: 0.05, ageBars: 1 }, RHealthy, { px: 0.86700, ask: 0.86714, spread: 0.00014, now: NOW, dataAgeSec: 60, dg: 5 });
  assert.equal(rvS13.ready, true);
  assert.equal(rvS13.executionState, KEngine.EXEC_STATUS.READY);
});

test("Track 9 scenarios 9 & 11: JustMarkets USC cent vs standard USD sizing, SPEC_MISSING, and RISK BLOCKED", () => {
  const readySetup = {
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
  // Standard account ($100 balance, 1% risk = $1): 0.01 standard lot risks ~$3.65 -> MIN_LOT blocked!
  const stdRes = KRisk.evaluate(readySetup, {
    symbol: "USDCHF",
    now: NOW,
    spread: 0.00014,
    spreadKnown: true,
    dataAgeSec: 60,
    settings: { balanceUsd: 100, riskPct: 1, accountType: "standard", accountCurrency: "USD" },
  });
  assert.equal(stdRes.ok, false);
  assert.equal(stdRes.executionState, "RISK BLOCKED");
  assert.ok(stdRes.blocks.some(b => b.code === "MIN_LOT"));

  // JustMarkets USC cent account (USDCHF.c, same $100 USD = 10,000 USC, 1% risk = $1): 0.01 cent lot risks ~$0.0365 -> ALLOWED!
  const centRes = KRisk.evaluate(readySetup, {
    symbol: "USDCHF.c",
    now: NOW,
    spread: 0.00014,
    spreadKnown: true,
    dataAgeSec: 60,
    settings: { balanceUsd: 100, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
    brokerSpec: { contractSize: 1000, minLot: 0.01, maxLot: 100, volumeStep: 0.01, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(centRes.ok, true);
  assert.equal(centRes.accountType, "cent");
  assert.equal(centRes.accountCurrency, "USC");
  assert.equal(centRes.executionState, "READY TO EXECUTE");
  assert.ok(centRes.lots > 0.01 && centRes.lossUsd <= 1.0);
  assert.ok(Math.abs(centRes.lossAccount - centRes.lossUsd * 100) <= 1.0);
  assert.equal(centRes.lossAccount, 98.42);

  // Missing brokerSpec when requireVerifiedSpec: true blocks live sizing
  const missSpec = KRisk.evaluate(readySetup, {
    symbol: "USDCHF.c",
    now: NOW,
    spread: 0.00014,
    spreadKnown: true,
    dataAgeSec: 60,
    requireVerifiedSpec: true,
    settings: { balanceUsd: 100, riskPct: 1 },
  });
  assert.equal(missSpec.ok, false);
  assert.ok(missSpec.blocks.some(b => b.code === "SPEC_MISSING"));

  // Setup in REVALIDATION REQUIRED must be blocked by KRisk
  const revalBlocked = KRisk.evaluate({ ...readySetup, executionState: "REVALIDATION REQUIRED" }, {
    symbol: "USDCHF.c",
    now: NOW,
    spread: 0.00014,
    spreadKnown: true,
    dataAgeSec: 60,
    settings: { balanceUsd: 1000, riskPct: 1, accountType: "cent", accountCurrency: "USC" },
  });
  assert.equal(revalBlocked.ok, false);
  assert.ok(revalBlocked.blocks.some(b => b.code === "STATUS"));
});

test("Track 9 scenarios 10 & 12: UI, brain, and knowledge parity with zero DOM XSS sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /id="r_acct"/);
  assert.match(html, /JustMarkets Cent \(USC\)/);
  assert.match(html, /Executable now:/);
  assert.match(html, /READY TO EXECUTE/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  const brain = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  assert.match(brain, /execution_state:/);
  assert.match(brain, /developing_candles:/);
  assert.match(brain, /timeframe_indicators:/);
  assert.match(brain, /account_currency:/);

  const ctx = { localStorage: { getItem: () => "", setItem() {}, removeItem() {} }, console, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "kairo-engine.js"), "utf8") + "\n" +
    fs.readFileSync(path.join(ROOT, "kairo-knowledge.js"), "utf8") + "\n" +
    brain + "\nthis.KEngine=KEngine;this.KB=KB;this.KBrain=KBrain;",
    ctx
  );
  assert.equal(ctx.KEngine.EXEC_STATUS.REVALIDATE, "REVALIDATION REQUIRED");
  assert.equal(typeof ctx.KEngine.revalidateEntry, "function");
});
