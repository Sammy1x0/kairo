/* Kairo Live Voice Engine (Track 15): genuine continuous, bidirectional voice conversations.
   Primary: Gemini Live API v1beta BidiGenerateContent WebSocket (models/gemini-live-1, fallback models/gemini-4-live)
     - Reuses existing KGoogle.key() from browser localStorage (no new paid provider, no secrets in repo).
     - Streams 16 kHz 16-bit little-endian mono PCM mic audio with echoCancellation + noiseSuppression + autoGainControl.
     - Plays streaming 24 kHz PCM16 audio responses with local RMS VAD, barge-in interruption, and measured latency.
     - Supports live function calling (render_chart, get_horizon_detail, analyze_portfolio, get_intermarket_context, get_news_read).
     - Full graceful reconnect and mic/AudioContext cleanup on endSession().
   Fallback: Continuous hands-free Web Speech loop when no Google AI key is set or WS cannot connect
     (clearly labeled mode:"fallback_speech"). Paper only; never executes live trades. */
"use strict";
const KLiveVoice = (() => {
  const WS_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
  const MODELS = Object.freeze(["models/gemini-live-1", "models/gemini-4-live"]);
  const STATES = Object.freeze(["idle", "listening", "thinking", "analyzing", "speaking", "interrupted", "reconnecting", "muted", "error"]);
  const INPUT_RATE = 16000;
  const OUTPUT_RATE = 24000;
  const VAD_BARGE_RMS = 0.045;

  let ws = null, micStream = null, inCtx = null, outCtx = null, srcNode = null, procNode = null, silentGain = null;
  let recFallback = null, active = false, muted = false, mode = "idle", state = "idle";
  let modelIdx = 0, reconnectTries = 0, reconnectTimer = null;
  let playCursor = 0, activeSources = [], rmsLevel = 0, turnEndTs = 0, lastLatencyMs = null;
  let audioGen = 0, newsQueue = [], voicePrefs = { bargeIn: true, noiseSuppression: true, echoCancellation: true, speechRate: 1.0, newsMode: "queue", liveModel: null };
  let callbacks = {};

  function setState(next, detail) {
    state = STATES.includes(next) ? next : "idle";
    if (typeof callbacks.onState === "function") {
      try { callbacks.onState(state, { mode, muted, lastLatencyMs, detail: detail || null }); } catch (e) {}
    }
  }

  /* ---- Pure PCM16 helpers (tested in Node) ---- */
  function floatToPcm16(floatArr) {
    const out = new Int16Array(floatArr.length);
    for (let i = 0; i < floatArr.length; i++) {
      const s = Math.max(-1, Math.min(1, floatArr[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  function downsampleFloat(input, fromRate, toRate) {
    if (!input || !input.length || fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const newLen = Math.round(input.length / ratio);
    const out = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0, n = 0;
      for (let j = start; j < end; j++) { sum += input[j]; n++; }
      out[i] = n > 0 ? sum / n : input[start] || 0;
    }
    return out;
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function encodePcm16Base64(floatArr, fromRate) {
    const ds = fromRate && fromRate !== INPUT_RATE ? downsampleFloat(floatArr, fromRate, INPUT_RATE) : floatArr;
    const pcm = floatToPcm16(ds);
    return bytesToBase64(new Uint8Array(pcm.buffer));
  }

  function decodePcm16ToFloat(b64) {
    const bytes = base64ToBytes(b64);
    const len = bytes.byteLength >> 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
  }

  function calcRms(floatArr) {
    if (!floatArr || !floatArr.length) return 0;
    let sum = 0;
    for (let i = 0; i < floatArr.length; i++) sum += floatArr[i] * floatArr[i];
    return Math.sqrt(sum / floatArr.length);
  }

  function stopPlayback() {
    for (const src of activeSources) { try { src.onended = null; src.stop(); } catch (e) {} }
    activeSources = [];
    if (outCtx) playCursor = outCtx.currentTime;
    if (typeof window !== "undefined") window.energy = 0;
  }

  function schedulePcm24k(b64) {
    if (!outCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      outCtx = new AC({ sampleRate: OUTPUT_RATE });
      playCursor = outCtx.currentTime;
    }
    if (outCtx.state === "suspended") outCtx.resume().catch(() => {});
    const floats = decodePcm16ToFloat(b64);
    if (!floats.length) return;
    const buf = outCtx.createBuffer(1, floats.length, OUTPUT_RATE);
    buf.getChannelData(0).set(floats);
    const src = outCtx.createBufferSource();
    src.buffer = buf;
    src.connect(outCtx.destination);
    const now = outCtx.currentTime;
    const startAt = playCursor < now + 0.015 ? now + 0.045 : playCursor;
    playCursor = startAt + buf.duration;
    activeSources.push(src);
    if (turnEndTs > 0) {
      lastLatencyMs = Math.round(performance.now() - turnEndTs);
      turnEndTs = 0;
    }
    rmsLevel = Math.min(1, calcRms(floats) * 3.5);
    if (typeof window !== "undefined") window.energy = rmsLevel;
    setState("speaking");
    src.onended = () => {
      activeSources = activeSources.filter(s => s !== src);
      if (!activeSources.length && active) {
        if (typeof window !== "undefined") window.energy = 0;
        setState(muted ? "muted" : "listening");
      }
    };
    src.start(startAt);
  }

  function liveTools() {
    return [{
      functionDeclarations: [
        { name: "render_chart", description: "Render an interactive candlestick chart in the Kairo single active chart stage.", parameters: { type: "OBJECT", properties: { symbol: { type: "STRING" }, tf: { type: "STRING" }, compareTf: { type: "STRING" } }, required: ["symbol"] } },
        { name: "control_chart", description: "Control the active read-only chart (open, close, set_tf, zoom, layers, compare, reset).", parameters: { type: "OBJECT", properties: { action: { type: "STRING" }, symbol: { type: "STRING" }, tf: { type: "STRING" }, compareTf: { type: "STRING" }, zoomBars: { type: "NUMBER" }, focus: { type: "STRING" } }, required: ["action"] } },
        { name: "get_horizon_detail", description: "Get Kairo engine details for a horizon.", parameters: { type: "OBJECT", properties: { horizon: { type: "STRING" } }, required: ["horizon"] } },
        { name: "analyze_portfolio", description: "Get read-only portfolio summary.", parameters: { type: "OBJECT", properties: {} } },
        { name: "get_intermarket_context", description: "Get currency strength and synthetic DXY.", parameters: { type: "OBJECT", properties: {} } },
        { name: "get_news_read", description: "Get economic news read.", parameters: { type: "OBJECT", properties: {} } },
      ],
    }];
  }

  async function execToolCall(call) {
    const name = call.name, args = call.args || {};
    if (name === "render_chart" || name === "control_chart") {
      if (typeof window !== "undefined" && typeof window.KV3 !== "undefined" && typeof window.KV3.chartAction === "function") {
        try {
          const res = await window.KV3.chartAction(name === "render_chart" ? { action: "open", ...args } : args);
          if (!res || res.ok === false || (name === "render_chart" && !res.card)) {
            return { rendered: false, ok: false, error: (res && res.error) || `Chart data unavailable for ${args.symbol || "requested symbol"}.` };
          }
          return { rendered: true, ok: true, symbol: res.symbol || args.symbol || null, tf: res.tfCode || res.tf || args.tf || null, compareTf: args.compareTf || null };
        } catch (e) {
          return { rendered: false, ok: false, error: e && e.message ? e.message : "Chart action failed." };
        }
      }
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(name === "render_chart" ? "kairo:render-chart" : "kairo:chart-action", { detail: args }));
      return { rendered: false, ok: false, error: "Chart controller unavailable." };
    }
    if (name === "analyze_portfolio") return typeof KPortfolio !== "undefined" ? KPortfolio.getLatest() : { paper_only: true };
    if (name === "get_intermarket_context") {
      const m = typeof data !== "undefined" && data && data.mtf;
      return m && m.intermarket ? m.intermarket : { note: "unavailable" };
    }
    if (name === "get_news_read") return typeof data !== "undefined" && data && data.newsRead ? data.newsRead : { note: "no active news lean" };
    if (name === "get_horizon_detail") {
      const m = typeof data !== "undefined" && data && data.mtf;
      return m && m.horizons && m.horizons[args.horizon] ? m.horizons[args.horizon] : { note: "not found" };
    }
    return { error: "unknown_tool" };
  }

  function sendSetup() {
    if (!ws || ws.readyState !== 1) return;
    const savedVoice = (() => { try { const v = localStorage.getItem("kairo_voice") || ""; return v.startsWith("g:") ? v.slice(2) : "Kore"; } catch (e) { return "Kore"; } })();
    const sysText = [
      "You are Kairo, a calm, sharp, real-time financial AI assistant inside a paper-only market workspace.",
      "Keep spoken replies natural, concise (2-4 sentences unless asked for detail), and strictly grounded in tool data.",
      "Never fabricate prices, win probabilities, or live account balances. Never place live trades.",
      "When asked to analyze a market, call render_chart or control_chart and explain structure, conflicting signals, and confirmation needs progressively.",
      "When the user says thank you, that is all, or asks to close the chart, call control_chart with action='close'.",
    ].join(" ");
    ws.send(JSON.stringify({
      setup: {
        model: MODELS[modelIdx] || MODELS[0],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: savedVoice } } },
        },
        systemInstruction: { parts: [{ text: sysText }] },
        tools: liveTools(),
      },
    }));
  }

  async function startMicCapture() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone API unavailable in this browser");
    }
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: voicePrefs.echoCancellation !== false,
        noiseSuppression: voicePrefs.noiseSuppression !== false,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    const AC = window.AudioContext || window.webkitAudioContext;
    inCtx = new AC();
    srcNode = inCtx.createMediaStreamSource(micStream);
    procNode = inCtx.createScriptProcessor(4096, 1, 1);
    silentGain = inCtx.createGain();
    silentGain.gain.value = 0;
    procNode.onaudioprocess = ev => {
      if (!active || muted) { rmsLevel = 0; return; }
      const ch = ev.inputBuffer.getChannelData(0);
      const rms = calcRms(ch);
      rmsLevel = Math.min(1, rms * 5);
      // Local barge-in: user speaks while Kairo is speaking
      if (voicePrefs.bargeIn !== false && activeSources.length && rms > VAD_BARGE_RMS) {
        bargeIn();
      }
      if (ws && ws.readyState === 1) {
        const b64 = encodePcm16Base64(ch, inCtx.sampleRate);
        ws.send(JSON.stringify({ realtimeInput: { mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: b64 }] } }));
        if (rms > 0.03) turnEndTs = performance.now();
      }
    };
    srcNode.connect(procNode);
    procNode.connect(silentGain);
    silentGain.connect(inCtx.destination);
  }

  function startFallbackSpeech() {
    const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) {
      setState("error", "No Google AI key and browser speech recognition is unavailable.");
      active = false;
      return;
    }
    mode = "fallback_speech";
    recFallback = new SR();
    recFallback.lang = "en-US";
    recFallback.interimResults = false;
    recFallback.continuous = false;
    recFallback.onstart = () => { if (active) setState(muted ? "muted" : "listening", "Fallback continuous speech mode (add Google AI key for Gemini Live native audio)."); };
    recFallback.onresult = async ev => {
      if (!active || muted) return;
      const transcript = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : "";
      if (!transcript) return;
      turnEndTs = performance.now();
      setState("thinking");
      if (typeof callbacks.onTranscript === "function") callbacks.onTranscript("user", transcript);
      try {
        if (typeof callbacks.onTurn === "function") await callbacks.onTurn(transcript);
      } finally {
        if (active && !muted) {
          setTimeout(() => { try { if (active && recFallback) recFallback.start(); } catch (e) {} }, 250);
        }
      }
    };
    recFallback.onerror = ev => {
      if (ev.error === "not-allowed") { setState("error", "Microphone permission denied."); endSession(); return; }
      if (active && !muted) setTimeout(() => { try { if (active && recFallback) recFallback.start(); } catch (e) {} }, 400);
    };
    recFallback.onend = () => {
      if (active && !muted && state === "listening") {
        setTimeout(() => { try { if (active && recFallback) recFallback.start(); } catch (e) {} }, 250);
      }
    };
    try { recFallback.start(); } catch (e) { setState("error", e.message); }
  }

  function connectGeminiLive(apiKey) {
    mode = "gemini_live";
    const url = `${WS_BASE}?key=${encodeURIComponent(apiKey)}`;
    ws = new WebSocket(url);
    ws.onopen = () => {
      reconnectTries = 0;
      sendSetup();
      setState(muted ? "muted" : "listening", `Gemini Live (${MODELS[modelIdx].replace("models/", "")})`);
    };
    ws.onmessage = async ev => {
      let msg = null;
      try {
        const raw = typeof ev.data === "string" ? ev.data : await ev.data.text();
        msg = JSON.parse(raw);
      } catch (e) { return; }
      if (!msg) return;
      if (msg.serverContent && msg.serverContent.interrupted) {
        stopPlayback();
        setState(muted ? "muted" : "listening");
      }
      if (msg.serverContent && msg.serverContent.modelTurn && Array.isArray(msg.serverContent.modelTurn.parts)) {
        for (const p of msg.serverContent.modelTurn.parts) {
          if (p.inlineData && p.inlineData.data && /pcm/i.test(p.inlineData.mimeType || "audio/pcm")) {
            schedulePcm24k(p.inlineData.data);
          }
          if (p.text && typeof callbacks.onTranscript === "function") callbacks.onTranscript("ai", p.text);
        }
      }
      if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
        setState("analyzing");
        const responses = await Promise.all(msg.toolCall.functionCalls.map(async fc => ({ id: fc.id, name: fc.name, response: { output: await execToolCall(fc) } })));
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
      }
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (!active) return;
      if (modelIdx < MODELS.length - 1 && reconnectTries === 0) {
        modelIdx++;
        setState("reconnecting", `Switching to ${MODELS[modelIdx].replace("models/", "")}`);
        connectGeminiLive(apiKey);
        return;
      }
      if (reconnectTries < 3) {
        reconnectTries++;
        const delay = Math.min(4000, 700 * Math.pow(2, reconnectTries - 1));
        setState("reconnecting", `Reconnecting (${reconnectTries}/3)…`);
        reconnectTimer = setTimeout(() => { if (active) connectGeminiLive(apiKey); }, delay);
      } else {
        cleanupStreams();
        startFallbackSpeech();
      }
    };
  }

  function bargeIn() {
    audioGen++;
    stopPlayback();
    if (typeof window !== "undefined") {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
      window.dispatchEvent(new CustomEvent("kairo:barge-in"));
    }
    setState("interrupted", "Listening to your new request");
    if (active && !muted) setTimeout(() => { if (active && !muted && state === "interrupted") setState("listening"); }, 120);
    return audioGen;
  }

  function queueNews(item) {
    if (!item || voicePrefs.newsMode === "off") return false;
    newsQueue.push({ text: String(item), t: Date.now() });
    if (newsQueue.length > 20) newsQueue = newsQueue.slice(-20);
    return true;
  }

  function drainNews() {
    const out = newsQueue.slice();
    newsQueue = [];
    return out;
  }

  function speakFallback(text) {
    return new Promise(res => {
      if (!text || typeof window === "undefined" || !window.speechSynthesis) return res(false);
      const myGen = ++audioGen;
      stopPlayback();
      try { window.speechSynthesis.cancel(); } catch (e) {}
      const u = new SpeechSynthesisUtterance(String(text));
      u.rate = Math.max(0.7, Math.min(1.5, Number(voicePrefs.speechRate) || 1.0));
      u.onstart = () => { if (myGen === audioGen) setState("speaking", "Fallback speech output"); };
      u.onend = u.onerror = () => {
        if (myGen === audioGen && active && !muted) setState("listening");
        res(myGen === audioGen);
      };
      window.speechSynthesis.speak(u);
    });
  }

  function configure(prefs) {
    if (!prefs || typeof prefs !== "object") return { ...voicePrefs };
    voicePrefs = { ...voicePrefs, ...prefs };
    if (voicePrefs.liveModel && MODELS.includes(voicePrefs.liveModel)) {
      modelIdx = MODELS.indexOf(voicePrefs.liveModel);
    }
    return { ...voicePrefs };
  }

  async function testMic() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return { ok: false, error: "Microphone API unavailable in this browser." };
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach(t => t.stop());
      return { ok: true, message: "Microphone access verified." };
    } catch (e) {
      return { ok: false, error: e.message || "Microphone permission denied." };
    }
  }

  async function testSpeaker() {
    if (typeof window === "undefined") return { ok: false, error: "Audio unavailable." };
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return { ok: false, error: "Web Audio API unavailable." };
      const ctx = new AC();
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = 523.25; g.gain.value = 0.08;
      osc.connect(g); g.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.16);
      setTimeout(() => { try { ctx.close(); } catch (e) {} }, 250);
      return { ok: true, message: "Test chime played." };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  function cleanupStreams() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    audioGen++;
    stopPlayback();
    if (typeof window !== "undefined") { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {} }
    if (silentGain) { try { silentGain.disconnect(); } catch (e) {} silentGain = null; }
    if (procNode) { try { procNode.disconnect(); } catch (e) {} procNode = null; }
    if (srcNode) { try { srcNode.disconnect(); } catch (e) {} srcNode = null; }
    if (micStream) { micStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); micStream = null; }
    if (inCtx) { try { inCtx.close(); } catch (e) {} inCtx = null; }
    if (outCtx) { try { outCtx.close(); } catch (e) {} outCtx = null; }
    if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
    if (recFallback) { try { recFallback.onend = null; recFallback.stop(); } catch (e) {} recFallback = null; }
  }

  async function startSession(opts) {
    callbacks = opts || {};
    if (active) return { active: true, mode };
    cleanupStreams();
    active = true; muted = false; reconnectTries = 0;
    modelIdx = voicePrefs.liveModel && MODELS.includes(voicePrefs.liveModel) ? MODELS.indexOf(voicePrefs.liveModel) : 0;
    const gKey = (typeof KGoogle !== "undefined" && KGoogle.key) ? KGoogle.key() : "";
    if (!gKey) {
      startFallbackSpeech();
      return { active: true, mode: "fallback_speech" };
    }
    try {
      await startMicCapture();
      connectGeminiLive(gKey);
      return { active: true, mode: "gemini_live" };
    } catch (e) {
      if (e && e.name === "NotAllowedError") {
        active = false;
        setState("error", "Microphone permission denied. Enable mic access to talk with Kairo.");
        return { active: false, error: e.message };
      }
      cleanupStreams();
      startFallbackSpeech();
      return { active: true, mode: "fallback_speech" };
    }
  }

  function toggleMute() {
    muted = !muted;
    if (muted) {
      stopPlayback();
      setState("muted");
    } else if (active) {
      setState("listening");
    }
    return muted;
  }

  function endSession() {
    active = false; muted = false; rmsLevel = 0; mode = "idle";
    cleanupStreams();
    setState("idle");
  }

  return {
    MODELS, STATES, INPUT_RATE, OUTPUT_RATE,
    floatToPcm16, downsampleFloat, encodePcm16Base64, decodePcm16ToFloat, calcRms,
    startSession, toggleMute, endSession, stopPlayback, bargeIn, speakFallback,
    queueNews, drainNews, getQueuedNews: () => newsQueue.slice(),
    configure, getPrefs: () => ({ ...voicePrefs }), testMic, testSpeaker,
    getState: () => state,
    getMode: () => mode,
    getLevel: () => rmsLevel,
    getLatencyMs: () => lastLatencyMs,
    getAudioGen: () => audioGen,
    isActive: () => active,
    isMuted: () => muted,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KLiveVoice;
