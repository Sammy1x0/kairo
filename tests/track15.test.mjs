import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const KLiveVoice = require(path.join(ROOT, "kairo-live-voice.js"));

test("Track 15 (1): KLiveVoice PCM16 encoding/decoding, downsampling, RMS VAD & Gemini Live models", () => {
  assert.ok(KLiveVoice.MODELS.includes("models/gemini-live-1"));
  assert.ok(KLiveVoice.MODELS.includes("models/gemini-4-live"));
  assert.equal(KLiveVoice.INPUT_RATE, 16000);
  assert.equal(KLiveVoice.OUTPUT_RATE, 24000);
  assert.ok(KLiveVoice.STATES.includes("reconnecting"));
  assert.ok(KLiveVoice.STATES.includes("muted"));

  const sample = new Float32Array(480);
  for (let i = 0; i < sample.length; i++) sample[i] = Math.sin(i * 0.2) * 0.5;
  const b64 = KLiveVoice.encodePcm16Base64(sample, 48000);
  assert.ok(typeof b64 === "string" && b64.length > 20);
  const decoded = KLiveVoice.decodePcm16ToFloat(b64);
  assert.equal(decoded.length, 160); // 48kHz -> 16kHz
  assert.ok(KLiveVoice.calcRms(sample) > 0.2);

  assert.equal(KLiveVoice.getState(), "idle");
  assert.equal(KLiveVoice.toggleMute(), true);
  assert.equal(KLiveVoice.getState(), "muted");
  KLiveVoice.endSession();
  assert.equal(KLiveVoice.getState(), "idle");
});

test("Track 15 (2): Strict workspace isolation, exact design tokens, WSS CSP & zero innerHTML sinks", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const voiceJs = fs.readFileSync(path.join(ROOT, "kairo-live-voice.js"), "utf8");
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");

  for (const tok of ["#080B14", "#111827", "#60DFFF", "#9278FF", "#F5F7FC", "#9CAAC0", "#34D399", "#FB647C", "#F5C76B"]) {
    assert.ok(html.includes(tok), `index.html missing design token ${tok}`);
  }
  assert.ok(html.includes("wss://generativelanguage.googleapis.com"));
  assert.ok(html.includes('src="kairo-live-voice.js"'));
  assert.ok(html.includes('id="v3VoiceBtn"'));
  assert.ok(html.includes('id="v3Wave"'));

  // Strict isolation: #corebox must be inside #page-home, NOT inside <main>
  const mainStart = html.indexOf("<main>");
  const mainEnd = html.indexOf("</main>");
  const homeStart = html.indexOf('id="page-home"');
  const coreIdx = html.indexOf('id="corebox"');
  assert.ok(mainStart > 0 && mainEnd > mainStart);
  assert.equal(html.slice(mainStart, mainEnd).includes('id="corebox"'), false, "#corebox must not exist inside <main> (Markets)");
  assert.ok(coreIdx > homeStart, "#corebox must live inside #page-home");

  assert.equal(/\.innerHTML\s*=/.test(html), false, "index.html must have zero innerHTML sinks");
  assert.equal(/\.innerHTML\s*=/.test(voiceJs), false, "kairo-live-voice.js must have zero innerHTML sinks");
  assert.equal(/\.innerHTML\s*=/.test(v3Js), false, "kairo-v3.js must have zero innerHTML sinks");
});

test("Track 15 (3): KV3 exposes all 11 iOS Settings subpages, Wallet privacy toggle & USC/USD/NGN display", () => {
  const v3Js = fs.readFileSync(path.join(ROOT, "kairo-v3.js"), "utf8");
  for (const id of ['"ai"', '"apis"', '"voice"', '"appearance"', '"data"', '"portfolio"', '"risk"', '"scanner"', '"display"', '"privacy"', '"diagnostics"']) {
    assert.ok(v3Js.includes(id), `SETTINGS_GROUPS missing ${id}`);
  }
  assert.ok(v3Js.includes("kairo_hide_bal"));
  assert.ok(v3Js.includes("kairo_disp_cur"));
  assert.ok(v3Js.includes("NGN"));
  assert.equal(v3Js.includes("openFeed("), false, "kairo-v3.js Settings must be inline and modal-free");
});
