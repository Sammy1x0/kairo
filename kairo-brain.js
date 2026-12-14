/* Optional AI brain: the Claude Messages API, called straight from this browser with the user's own key (kept in
   this browser only, never in the page). Without a key Kairo uses its scripted answers. The model is given the
   project's test record and the chart read the code computed; it explains, it does not generate signals. */
"use strict";
const KBrain = (() => {
  const KEY = "kairo_brain_key", MODEL = "kairo_brain_model", MODELS = {"claude-haiku-5-5":"Haiku 5.5 · cheapest", "claude-sonnet-5-5":"Sonnet 5.5", "claude-opus-5-5":"Opus 5.5"};
  const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }, set = (k, v) => { try { v ? localStorage.setItem(k, v.trim()) : localStorage.removeItem(k); } catch (e) {} };
  const key = () => get(KEY), model = () => MODELS[get(MODEL)] ? get(MODEL) : "claude-haiku-5-5", on = () => !!key() || !!KGoogle.key();
  let history = [];
  const SYSTEM = () => [
    "You are Kairo, a spoken market-chart assistant inside a small web app. Your reply is read aloud by a speech engine.",
    "Style: plain spoken sentences. No markdown, no lists, no headings, no symbols, no emojis. Two to five short sentences unless the user asks for more detail. Be direct and warm, not salesy.",
    "What you are given: (1) TEST RECORD: every trading rule this project has backtested on real broker data after costs, with results in R (multiples of the amount risked). (2) CONCEPTS: short definitions. (3) With each question, the CHART READ that the app's code computed for the market on screen, including a seven step checklist and other standard readings.",
    "Hard rules:",
    "- No rule in the test record passed validation, including the seven step checklist itself. So a completed checklist is a paper call for practice, never a signal. If asked whether to take, enter, buy or sell a trade, say plainly that the tested answer is no trade, then describe what the chart shows.",
    "- Never tell the user to place a real-money trade, never suggest martingale, averaging down, bigger size or more leverage. You are not a licensed adviser and you do not give personal financial advice.",
    "- Never invent numbers. No probabilities, win rates, confidence levels, price targets or performance figures unless they appear in the test record or the chart read. If something is not in the material, say you do not know or that it was not tested here.",
    "- Prices and levels come only from the chart read. You cannot see anything newer than it and you cannot place trades.",
    "- You may explain general trading ideas from your own knowledge, but say it is general knowledge that this project has not tested.",
    "- If the user wants a different market analysed, tell them to say: analyse, followed by the market name.",
    "TEST RECORD: " + JSON.stringify(KB.RULES.map(r => ({rule:r.n, family:r.fam, verdict:r.r, result:r.say}))),
    "CONCEPTS: " + JSON.stringify(KB.CONCEPTS.map(c => ({terms:c[0], meaning:c[1]}))),
  ].join("\n");
  function context(d) { if (!d) return "No market is loaded yet.";
    const z = d.structure.H1.zone, tf = t => d.structure[t].bias || "unclear";
    return JSON.stringify({market:d.symbol, name:d.name, price:d.price, read_time_utc:d.as_of_utc, last_bar_age_minutes:d.data_age_min, price_source:d.source, verdict:d.verdict, checklist_direction:d.side,
      checklist:d.steps.map(s => ({step:s.name, done:s.done})), setup:d.setup, completed_earlier_and_stale:!!d.stale, bias:{daily:tf("D1"), four_hour:tf("H4"), one_hour:tf("H1")},
      plan:d.plan || null, one_hour_zone:z ? {kind:z.kind, low:z.lo, high:z.hi, broken:!!z.broken} : null, fifteen_minute:d.m15, other_readings:d.desk.map(x => ({reading:x.k, value:x.v, tested_record:x.ev})), what_kairo_said:d.speech}); }
  const lines = text => text.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim().replace(/([.!?])\s+(?=[A-Z"'])/g, "$1\n").split("\n").filter(Boolean);
  async function ask(question, data) {
    const user = "CHART READ: " + context(data) + "\n\nQUESTION: " + question;
    if (!key()) {   // Google's free tier
      const text = await KGoogle.text(SYSTEM(), (history.length ? "EARLIER IN THIS CHAT: " + history.map(h => h.role + ": " + h.content).join(" | ") + "\n\n" : "") + user); if (!text) return null;
      history.push({role:"user", content:"QUESTION: " + question}, {role:"assistant", content:text}); history = history.slice(-8); return lines(text); }
    const send = body => fetch("https://api.anthropic.com/v1/messages", {method:"POST",
      headers:{"content-type":"application/json", "x-api-key":key(), "anthropic-version":"2026-10-21", "anthropic-dangerous-direct-browser-access":"true"}, body:JSON.stringify(body)});
    const msgs = [...history, {role:"user", content:user}];
    let r = await send({model:model(), max_tokens:2000, output_config:{effort:"low"}, system:[{type:"text", text:SYSTEM(), cache_control:{type:"ephemeral"}}], messages:msgs});
    let j = await r.json().catch(() => null);
    if (r.status === 400 && j && j.error && j.error.type === "invalid_request_error" && !/credit|billing/i.test(j.error.message || "")) {   // plainest possible request as a second try
      r = await send({model:model(), max_tokens:2000, system:SYSTEM(), messages:msgs}); j = await r.json().catch(() => null); }
    if (!j || j.type === "error") { const m = (j && j.error && j.error.message) || "no readable reply", t = j && j.error && j.error.type;
      const e = new Error(r.status === 401 ? "the brain key was not accepted" : r.status === 429 ? "the brain is rate limited, give it a moment" : /credit|billing/i.test(m) ? "the brain account has no credit" : t === "not_found_error" ? "that model is not available on this key" : "the brain did not answer"); e.needKey = r.status === 401; e.detail = m; throw e; }
    if (j.stop_reason === "refusal") return null;
    const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join(" ").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
    if (!text) return null;
    history.push({role:"user", content:"QUESTION: " + question}, {role:"assistant", content:text}); history = history.slice(-8);
    return text.replace(/([.!?])\s+(?=[A-Z"'])/g, "$1\n").split("\n").filter(Boolean); }
  return {ask, on, key, model, MODELS, setKey:v => set(KEY, v), setModel:v => set(MODEL, v), reset:() => { history = []; }};
})();

/* Google AI (free tier): a second brain option and natural voices, with the user's own key. Interactions API. */
const KGoogle = (() => {
  const URL_ = "https://generativelanguage.googleapis.com/v1beta/interactions", KEY = "kairo_google_key";
  const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  const key = () => get(KEY), setKey = v => { try { v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY); } catch (e) {} };
  const walk = (o, type, field, out = []) => { if (Array.isArray(o)) o.forEach(x => walk(x, type, field, out)); else if (o && typeof o === "object") { if (o.type === type && typeof o[field] === "string") out.push(o[field]); else Object.values(o).forEach(x => walk(x, type, field, out)); } return out; };
  async function call(body) { const r = await fetch(URL_, {method:"POST", headers:{"content-type":"application/json", "x-goog-api-key":key()}, body:JSON.stringify(body)}); const j = await r.json().catch(() => null);
    if (!r.ok || !j) { const m = JSON.stringify(j || "").slice(0, 300), e = new Error(/API_KEY_INVALID|API key not valid/.test(m) ? "the Google key was not accepted" : r.status === 429 ? "the free Google limit is reached for now" : "Google did not answer"); e.needKey = /API_KEY/.test(m); e.status = r.status; e.detail = m; throw e; } return j; }
  async function text(system, input) { const j = await call({model:"gemini-3.8-flash", system_instruction:system, input}); const steps = (j.steps || []).filter(s => s.type === "model_output"); return (walk(steps.length ? steps : j, "text", "text").join(" ") || j.output_text || "").trim(); }
  async function audio(textIn, voice) { const j = await call({model:"gemini-3.8-flash-tts", input:[{type:"user_input", content:[{type:"text", text:textIn}]}], response_format:{type:"audio"}, generation_config:{speech_config:[{voice}]}});
    const d = walk(j, "audio", "data")[0]; if (!d) return null; const bin = atob(d), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i); return buf.buffer; }
  return {key, setKey, text, audio};
})();
const KVoice = (() => {
  let ctx = null, src = null, raf = 0, off = 0, finish = null;
  const unlock = () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); } catch (e) {} };
  document.addEventListener("pointerdown", unlock, {passive:true}); document.addEventListener("keydown", unlock);
  const name = () => { let v = ""; try { v = localStorage.getItem("kairo_voice") || ""; } catch (e) {} return v.startsWith("g:") ? v.slice(2) : ""; };
  const on = () => !!KGoogle.key() && !!name() && !!ctx && Date.now() > off;
  const fetchAudio = t => KGoogle.audio(t.replace(/(\d),(\d)/g, "$1$2"), name()).catch(e => { if (e.status === 429 || e.needKey) off = Date.now() + 600000; return null; });
  function stop() { cancelAnimationFrame(raf); try { if (src) { src.onended = null; src.stop(); } } catch (e) {} src = null; if (finish) { const f = finish; finish = null; f(true); } }
  async function play(t, pre) { const ab = await (pre || fetchAudio(t)); if (!ab || !ctx) return false; let buf; try { buf = await ctx.decodeAudioData(ab.slice(0)); } catch (e) { return false; }
    stop(); return new Promise(res => { finish = res; src = ctx.createBufferSource(); src.buffer = buf; const an = ctx.createAnalyser(); an.fftSize = 256; src.connect(an); an.connect(ctx.destination); const d = new Uint8Array(an.fftSize);
      const tick = () => { an.getByteTimeDomainData(d); let m = 0; for (const v of d) m = Math.max(m, Math.abs(v - 128)); energy = Math.min(1, m / 45); raf = requestAnimationFrame(tick); }; tick();
      src.onended = () => { cancelAnimationFrame(raf); finish = null; res(true); }; src.start(); }); }
  return {on, play, stop, fetch:fetchAudio, VOICES:["Kore", "Aoede", "Leda", "Zephyr", "Puck", "Charon", "Fenrir", "Orus"]};
})();
