import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  TF_SEC,
  extractSymbolFrames,
  deriveM30FromM15,
  runReplay,
  walkForwardSplit,
  verifyNoLookahead,
} from "./replay.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const KEngine = require(path.join(ROOT, "kairo-engine.js"));

/* Minimum bars recommended for statistically meaningful (n >= 30 OOS, n >= 15 holdout) walk-forward validation */
export const RECOMMENDED_BARS = {
  D1: 750,    // ~3 years daily context/position setup
  H4: 4500,   // ~3 years 4H swing setup / position trigger
  H1: 12000,  // ~2 years 1H intraday context / swing trigger
  M30: 12000, // ~1 year 30m intermediate structure
  M15: 24000, // ~1 year 15m intraday setup / scalp context
  M5: 50000,  // ~8 months 5m intraday trigger / scalp setup
  M1: 60000,  // ~2 months 1m scalp trigger
};

/**
 * Parses standard MT5 History Center CSV/TSV export lines:
 * Supports `<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>` or `YYYY.MM.DD,HH:MM,O,H,L,C` or `ISO,O,H,L,C`.
 */
export function parseMt5Csv(text) {
  const lines = String(text || "").trim().split(/\r?\n/);
  const bars = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^[<A-Za-z#]/.test(line)) continue;
    const cols = line.split(/[\t,;]+/).map((s) => s.trim());
    if (cols.length < 5) continue;
    let dtStr, oIdx;
    if (/^\d{4}[.\-/]\d{2}[.\-/]\d{2}$/.test(cols[0]) && /^\d{2}:\d{2}/.test(cols[1]) && cols.length >= 6) {
      dtStr = cols[0].replace(/\./g, "-") + "T" + (cols[1].length === 5 ? cols[1] + ":00" : cols[1]) + "Z";
      oIdx = 2;
    } else {
      dtStr = cols[0].replace(/\./g, "-").replace(" ", "T") + (cols[0].includes("Z") ? "" : "Z");
      oIdx = 1;
    }
    const t = /^\d{9,11}$/.test(cols[0]) ? Number(cols[0]) : Math.floor(Date.parse(dtStr) / 1000);
    const o = Number(cols[oIdx]), h = Number(cols[oIdx + 1]), l = Number(cols[oIdx + 2]), c = Number(cols[oIdx + 3]);
    if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    bars.push([t, o, h, l, c]);
  }
  bars.sort((a, b) => a[0] - b[0]);
  // Deduplicate identical timestamps keeping last
  const dedup = [];
  for (const b of bars) {
    if (dedup.length && dedup[dedup.length - 1][0] === b[0]) dedup[dedup.length - 1] = b;
    else dedup.push(b);
  }
  return dedup;
}

/**
 * Validates OHLC integrity, monotonic timestamps, timeframe spacing, and reports coverage gaps vs recommended walk-forward depth.
 */
export function auditFrames(symbol, frames) {
  const tfReport = {};
  const gaps = [];
  for (const tf of ["D1", "H4", "H1", "M30", "M15", "M5", "M1"]) {
    const arr = frames?.[tf];
    if (!Array.isArray(arr) || !arr.length) {
      tfReport[tf] = { count: 0, ok: false, firstUtc: null, lastUtc: null, recommended: RECOMMENDED_BARS[tf] };
      gaps.push(`${symbol} ${tf}: missing (need >= ${RECOMMENDED_BARS[tf]} bars for full walk-forward significance)`);
      continue;
    }
    let badOhlc = 0, nonMonotonic = 0;
    for (let i = 0; i < arr.length; i++) {
      const [t, o, h, l, c] = arr[i];
      if (!(Number.isFinite(t) && h >= Math.max(o, c) - 1e-9 && l <= Math.min(o, c) + 1e-9 && h >= l)) badOhlc++;
      if (i > 0 && arr[i][0] <= arr[i - 1][0]) nonMonotonic++;
    }
    const firstUtc = new Date(arr[0][0] * 1000).toISOString().slice(0, 16) + "Z";
    const lastUtc = new Date(arr[arr.length - 1][0] * 1000).toISOString().slice(0, 16) + "Z";
    const sufficientForReplay = arr.length >= 100;
    const sufficientForFullWf = arr.length >= RECOMMENDED_BARS[tf];
    tfReport[tf] = {
      count: arr.length,
      ok: badOhlc === 0 && nonMonotonic === 0,
      badOhlc,
      nonMonotonic,
      firstUtc,
      lastUtc,
      recommended: RECOMMENDED_BARS[tf],
      sufficientForReplay,
      sufficientForFullWf,
    };
    if (!sufficientForFullWf) {
      gaps.push(`${symbol} ${tf}: ${arr.length} bars (${firstUtc} -> ${lastUtc}); recommend >= ${RECOMMENDED_BARS[tf]} bars for OOS n>=30 & holdout n>=15`);
    }
  }
  return { symbol, timeframes: tfReport, datasetGaps: gaps };
}

/**
 * Imports a CSV directory (`<SYMBOL>_<TF>.csv`) into a Kairo MT5 JSON bundle.
 */
export function importCsvDirectory(dirPath, symbols = ["GBPUSD", "EURUSD", "XAUUSD"]) {
  const files = fs.readdirSync(dirPath);
  const out = { t: Math.floor(Date.now() / 1000), symbols: {} };
  for (const sym of symbols) {
    const frames = {};
    for (const tf of ["D1", "H4", "H1", "M30", "M15", "M5", "M1"]) {
      const re = new RegExp(`^${sym}[._-]?${tf}\\.(csv|tsv|txt)$`, "i");
      const hit = files.find((f) => re.test(f));
      if (hit) frames[tf] = parseMt5Csv(fs.readFileSync(path.join(dirPath, hit), "utf8"));
    }
    if (!frames.M30 && Array.isArray(frames.M15) && frames.M15.length >= 120) {
      frames.M30 = deriveM30FromM15(frames.M15);
    }
    if (Object.keys(frames).length) out.symbols[sym] = { frames };
  }
  return out;
}

/**
 * Evaluates all 4 horizons on genuine MT5 frames for each requested symbol, verifying causal invariance
 * and ensuring under-sampled windows are never promoted to validated empirical confidence.
 */
export function evaluateDataset(rawMt5, rawFast = null, symbols = ["GBPUSD", "EURUSD"]) {
  const results = {};
  const evidenceBundle = {};
  for (const sym of symbols) {
    const frames = extractSymbolFrames(rawMt5, sym, rawFast);
    if (!frames) {
      results[sym] = { error: `Symbol ${sym} not found in dataset` };
      continue;
    }
    const audit = auditFrames(sym, frames);
    const horizons = {};
    for (const hz of ["scalp", "intraday", "swing", "position"]) {
      const H = KEngine.CFG.horizons[hz];
      const trgBars = frames[H.trg] || [];
      if (trgBars.length < 100) {
        horizons[hz] = { skipped: true, reason: `Only ${trgBars.length} ${H.trg} bars (need >= 100)` };
        continue;
      }
      const midIdx = Math.floor(trgBars.length * 0.75);
      const asOf = trgBars[midIdx][0] + TF_SEC[H.trg];
      const causalCheck = verifyNoLookahead(sym, frames, asOf, hz);
      const full = runReplay({ symbol: sym, frames, horizon: hz });
      const wf = walkForwardSplit({ symbol: sym, frames, horizon: hz });
      // Only export walk-forward evidence to live engine when OOS sample size >= 30 (never overwrite large-sample baseline with tiny rolling window)
      const sampleAdequate = wf.outOfSample.n >= 30 && wf.holdout.n >= 15;
      if (sampleAdequate) Object.assign(evidenceBundle, wf.evidence);
      horizons[hz] = {
        causalNoLookahead: causalCheck.ok,
        fullWindow: full.summary,
        walkForward: {
          inSample: wf.inSample,
          outOfSample: wf.outOfSample,
          holdout: wf.holdout,
          empiricalStanding: wf.assessment,
          sampleAdequateForLiveOverride: sampleAdequate,
        },
      };
    }
    results[sym] = { audit, horizons };
  }
  return { results, evidenceBundle };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.length === 0) {
    console.log([
      "Kairo MT5 Data Export/Import & Walk-Forward Validation Workflow",
      "Usage:",
      "  node backtest/mt5_workflow.mjs --mt5 <mt5.json> [--fast <fast.json>] [--symbols GBPUSD,EURUSD] [--export-evidence <wf.json>]",
      "  node backtest/mt5_workflow.mjs --import-csv <dir> --out <merged_mt5.json> [--symbols GBPUSD,EURUSD,XAUUSD]",
    ].join("\n"));
    process.exit(0);
  }
  const getArg = (flag, def) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
  const syms = getArg("--symbols", "GBPUSD,EURUSD").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const csvDir = getArg("--import-csv", "");
  if (csvDir) {
    const outPath = getArg("--out", "mt5_imported.json");
    const bundle = importCsvDirectory(csvDir, syms);
    fs.writeFileSync(outPath, JSON.stringify(bundle) + "\n");
    console.log(`Imported CSV bars for [${Object.keys(bundle.symbols).join(", ")}] -> ${outPath}`);
    process.exit(0);
  }
  const mt5File = getArg("--mt5", "");
  const fastFile = getArg("--fast", "");
  const exportFile = getArg("--export-evidence", "");
  const rawMt5 = JSON.parse(fs.readFileSync(mt5File, "utf8"));
  const rawFast = fastFile ? JSON.parse(fs.readFileSync(fastFile, "utf8")) : null;
  const { results, evidenceBundle } = evaluateDataset(rawMt5, rawFast, syms);
  if (exportFile && Object.keys(evidenceBundle).length) {
    fs.writeFileSync(exportFile, JSON.stringify(evidenceBundle, null, 2) + "\n");
  }
  console.log(JSON.stringify({ evaluatedSymbols: syms, exportedEvidenceCount: Object.keys(evidenceBundle).length, results }, null, 2));
}
