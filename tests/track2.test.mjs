import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KJournal = require(path.join(ROOT, "kairo-journal.js"));
const KB = require(path.join(ROOT, "kairo-knowledge.js"));
globalThis.KB = KB;
globalThis.KJournal = KJournal;
const { KBrain, KGoogle } = require(path.join(ROOT, "kairo-brain.js"));

function sampleData() {
  return {
    symbol: "EURUSD",
    name: "Euro Dollar",
    hz: "intraday",
    as_of_utc: "2026-12-20 12:00:00",
    source: "test",
    mtf: {
      version: "mtf-1.0.0",
      config: "champion-1",
      price: 1.1012,
      spread: 0.00008,
      auto: "intraday",
      daily: { trend: "bull", level: 1.095, kind: "BOS" },
      tf: { H1: { trend: "bull" }, M15: { trend: "bull" }, M5: { trend: "bull" } },
      horizons: {
        intraday: {
          tfs: "H1/M15/M5",
          status: "ENTRY CONFIRMED",
          shown: "ENTRY CONFIRMED",
          next: "enter no worse than 1.1015",
          blocks: [],
          steps: [],
          setup: {
            id: "EURUSD|intraday|buy|1",
            side: "buy",
            type: "pullback",
            trendFollowing: true,
            where: "15m demand zone",
            entry: 1.1012,
            entryMax: 1.1015,
            stop: 1.0992,
            t1: 1.1032,
            t1Name: "1H high",
            t2: 1.1052,
            t2Name: "daily level",
            rr1: 0.96,
            rr2: 1.96,
            holdMin: [30, 300],
            timeStopBars: 60,
            triggerTf: "M5",
            reasonsFor: ["with trend"],
            against: [],
            invalidIf: [],
          },
        },
      },
    },
  };
}

test("KBrain.validateNumbers accepts grounded prices and rejects invented prices", () => {
  const data = sampleData();
  const okRes = KBrain.validateNumbers("Entry is 1.1012, stop is 1.0992, target is 1.1032.", data);
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.ungrounded, []);

  const badRes = KBrain.validateNumbers("You should target 1.1250 with a stop at 1.0800.", data);
  assert.equal(badRes.ok, false);
  assert.deepEqual(badRes.ungrounded, ["1.1250", "1.0800"]);
});

test("KGoogle.text executes Gemini functionCall -> functionResponse roundtrip", async () => {
  const origFetch = globalThis.fetch;
  const origLS = globalThis.localStorage;
  const store = { kairo_google_key: "test-key" };
  globalThis.localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };

  let calls = 0;
  globalThis.fetch = async (_url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    if (calls === 1) {
      assert.ok(Array.isArray(body.tools) && body.tools[0].functionDeclarations);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ functionCall: { name: "get_journal_stats", args: {} } }] } }],
        }),
      };
    }
    const lastTurn = body.contents[body.contents.length - 1];
    assert.equal(lastTurn.parts[0].functionResponse.name, "get_journal_stats");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "The paper journal has 0 settled trades." }] } }],
      }),
    };
  };

  try {
    const out = await KGoogle.text("system", [{ role: "user", parts: [{ text: "how is the journal?" }] }], {
      tools: {
        decls: [{ name: "get_journal_stats", description: "stats", parameters: { type: "OBJECT", properties: {} } }],
        exec: () => ({ count: 0 }),
      },
    });
    assert.equal(calls, 2);
    assert.equal(out, "The paper journal has 0 settled trades.");
  } finally {
    globalThis.fetch = origFetch;
    globalThis.localStorage = origLS;
  }
});

test("KJournal logs MAE/MFE, features, breakdown, and compareBacktest", () => {
  const j = KJournal.create();
  const setup = {
    id: "EURUSD|intraday|buy|99",
    horizon: "intraday",
    type: "pullback",
    side: "buy",
    dir: 1,
    withContext: true,
    triggerTf: "M5",
    confirmedT: 1700000000,
    expiresT: 1700018000,
    entry: 1.1000,
    stop: 1.0980,
    stopChart: 1.0980,
    t1: 1.1020,
    t1Chart: 1.1020,
    risk: 0.0020,
    spread: 0.0001,
    session: "london",
    status: "ENTRY CONFIRMED",
  };
  const e = j.record(setup, { ok: true, lots: 0.05, lossUsd: 10 }, {
    symbol: "EURUSD",
    now: 1700000000,
    features: { er: 0.42, atrPct: 65, regime: "trend", newsLean: "buy" },
  });
  assert.equal(e.features.regime, "trend");
  assert.equal(e.features.spreadR, 0.05);

  // Bar 1 dips to 1.0990 (0.5R adverse) and peaks at 1.1010 (0.5R favorable)
  // Bar 2 hits T1 1.1020 (1.0R favorable)
  j.update("EURUSD", { now: 1700000900 }, {
    M5: [
      [1700000000, 1.1000, 1.1010, 1.0990, 1.1005],
      [1700000300, 1.1005, 1.1022, 1.1002, 1.1020],
    ],
  });
  const done = j.list()[0];
  assert.equal(done.outcome.mae, 0.5);
  assert.equal(done.outcome.mfe, 1.1);
  const bd = j.breakdown("regime");
  assert.equal(bd.trend.n, 1);
  assert.equal(bd.trend.avgMae, 0.5);
  const cmp = j.compareBacktest({ "intraday|EURUSD": { avgR: -0.27 } });
  assert.equal(cmp["intraday|EURUSD"].liveN, 1);
  assert.equal(cmp["intraday|EURUSD"].status, "insufficient");
});

test("KBrain.ask accepts numbers returned by Gemini functionCall tools", async () => {
  const origFetch = globalThis.fetch;
  const origLS = globalThis.localStorage;
  const store = {
    kairo_google_key: "test-key",
    kairo_journal: JSON.stringify({
      v: 1,
      entries: [{ id: "t1", key: "intraday|pullback|with", taken: true, outcome: { r: 0.73, exitT: 1700001000, usd: 7.3, mae: 0.2, mfe: 1.1 } }],
      pnlUsd: 7.3,
      peakUsd: 1007.3,
      balanceUsd: 1000,
    }),
  };
  globalThis.localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  KBrain.reset();

  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ functionCall: { name: "get_journal_stats", args: {} } }] } }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "Your paper journal shows an average of 0.73 R." }] } }],
      }),
    };
  };

  try {
    const out = await KBrain.ask("What are my journal stats?", sampleData());
    assert.ok(Array.isArray(out));
    assert.match(out.join(" "), /0\.73/);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.localStorage = origLS;
    KBrain.reset();
  }
});

