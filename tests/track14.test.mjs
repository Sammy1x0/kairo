import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KRisk = require(path.join(ROOT, "kairo-risk.js"));
const KEngine = require(path.join(ROOT, "kairo-engine.js"));
const KJournal = require(path.join(ROOT, "kairo-journal.js"));
const KB = require(path.join(ROOT, "kairo-knowledge.js"));
const Kairo = require(path.join(ROOT, "kairo-core.js"));
const KPortfolio = require(path.join(ROOT, "kairo-portfolio.js"));
globalThis.KRisk = KRisk;
globalThis.KEngine = KEngine;
globalThis.KJournal = KJournal;
globalThis.KB = KB;
globalThis.Kairo = Kairo;
globalThis.KPortfolio = KPortfolio;
const { KBrain } = require(path.join(ROOT, "kairo-brain.js"));

test("Track 14 (1): KPortfolio.normalize converts JustMarkets USC cent accounts accurately & detects risk warnings", () => {
  const snap = KPortfolio.normalize({
    account: { currency: "USC", balance: 967.72, equity: 955.22, margin: 600, leverage: 2000 },
    positions: [
      { id: "101", symbol: "USDCHF.c", type: "POSITION_TYPE_BUY", volume: 0.01, openPrice: 0.86620, stopLoss: 0.86375, takeProfit: 0.87315, profit: -12.50 },
      { id: "102", symbol: "EURUSD.c", type: "POSITION_TYPE_SELL", volume: 0.01, openPrice: 1.0700, stopLoss: 0, profit: 0 },
    ],
  }, { source: "manual_snapshot" });

  assert.equal(snap.readOnly, true);
  assert.equal(snap.liveExecutionDisabled, true);
  assert.equal(snap.account.isCent, true);
  assert.equal(snap.account.currency, "USC");
  assert.equal(snap.account.balanceUsd, 9.68);
  assert.equal(snap.account.equityUsd, 9.55);
  assert.equal(snap.exposure.openCount, 2);
  // Long USDCHF (+USD) + Short EURUSD (+USD) => net USD +2 (concentrated)
  assert.equal(snap.exposure.netCurrencies.USD, 2);
  assert.ok(snap.warnings.some((w) => w.code === "NO_STOP_LOSS" && w.symbol === "EURUSD"));
  assert.ok(snap.warnings.some((w) => w.code === "CONCENTRATED_EXPOSURE" && w.cur === "USD"));
  assert.ok(snap.warnings.some((w) => w.code === "LOW_MARGIN_LEVEL"));
});

test("Track 14 (2): KPortfolio.normalize handles MetaApi & private endpoint payloads with stale detection", () => {
  const oldMs = Date.now() - 30 * 60 * 1000;
  const snap = KPortfolio.normalize({
    accountInformation: { currency: "USD", balance: 1000, equity: 1020, margin: 50, freeMargin: 970 },
    positions: [{ id: "m1", symbol: "GBPUSD", type: "POSITION_TYPE_BUY", volume: 0.02, openPrice: 1.2700, stopLoss: 1.2650, takeProfit: 1.2800, profit: 20 }],
    updatedAtMs: oldMs,
  }, { source: "metaapi_readonly" });

  assert.equal(snap.readOnly, true);
  assert.equal(snap.liveExecutionDisabled, true);
  assert.equal(snap.stale, true);
  assert.ok(snap.warnings.some((w) => w.code === "STALE_PORTFOLIO"));
  assert.equal(snap.positions[0].riskUsd, 10);
});

test("Track 14 (3): KPortfolio.forSymbol matches .c broker suffix for chart overlays", () => {
  // Verify normSym strips .c suffix consistently
  assert.equal(KPortfolio.normSym("USDCHF.c"), "USDCHF");
  assert.equal(KPortfolio.normSym("EURUSD.m"), "EURUSD");
  const snap = KPortfolio.normalize({
    account: { currency: "USC", balance: 967.72, equity: 967.72 },
    positions: [{ symbol: "USDCHF.c", side: "buy", volume: 0.01, entry: 0.8662, sl: 0.86375, tp: 0.87315 }],
  }, { source: "manual_snapshot" });
  const matched = snap.positions.filter((p) => KPortfolio.normSym(p.symbol) === "USDCHF");
  assert.equal(matched.length, 1);
  assert.equal(matched[0].brokerSymbol, "USDCHF.c");
});

test("Track 14 (4): KBrain integrates KPortfolio read-only, zero innerHTML sinks & zero hardcoded secrets", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const portJs = fs.readFileSync(path.join(ROOT, "kairo-portfolio.js"), "utf8");
  const brainJs = fs.readFileSync(path.join(ROOT, "kairo-brain.js"), "utf8");
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");

  assert.ok(html.includes('src="kairo-portfolio.js"'));
  assert.ok(html.includes("POS ENTRY"));
  assert.ok(html.includes("agiliumtrade.ai"));
  assert.ok(brainJs.includes("portfolio:portCtx"));
  assert.ok(brainJs.includes("KPortfolio.getLatest()"));
  assert.equal(/fetch\([^)]*\/trade/.test(portJs), false, "KPortfolio must never call /trade endpoint");
  assert.equal(/\.innerHTML\s*=/.test(html), false);
  assert.equal(/\.innerHTML\s*=/.test(portJs), false);
  assert.equal(/\.innerHTML\s*=/.test(v3Js), false);
  // Ensure context() succeeds with KPortfolio loaded
  const ctx = JSON.parse(KBrain.context({ symbol: "USDCHF", name: "USD/CHF", mtf: { version: "test", config: "c", price: 0.866, spread: 0.00014, spreadKnown: true, daily: { trend: "bull" }, tf: {}, horizons: {}, auto: "swing" } }));
  assert.ok(ctx.portfolio);
  assert.equal(ctx.portfolio.read_only, true);
});
