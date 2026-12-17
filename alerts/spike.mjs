// Telegram message for a sudden move reported by the MT5 feed program (GitHub repository_dispatch "spike").
// A heads-up only: it says what price did, never what to do.
const NAMES = {XAUUSD:"Gold", BTCUSD:"Bitcoin", EURUSD:"EURUSD", GBPUSD:"GBPUSD", USDJPY:"USDJPY", AUDUSD:"AUDUSD", NZDUSD:"NZDUSD", USDCAD:"USDCAD", USDCHF:"USDCHF"};
import { readFileSync } from "node:fs";
// The payload is read from the event file, not passed through the workflow env, so it is not printed in the public run log.
let p; try { p = process.env.PAYLOAD ? JSON.parse(process.env.PAYLOAD) : (JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).client_payload || {}); } catch (e) { p = {}; }
const QUIET = process.env.EVENT === "note" && !process.env.DRY;   // position notes are private: never print them in the run log
async function post(url, body) {   // up to 3 tries, so a brief network or Telegram hiccup does not lose an alert
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, {method:"POST", headers:{"content-type":"application/json"}, body});
          if (r.ok || i >= 2 || (r.status < 500 && r.status !== 429)) return r; }
    catch (e) { if (i >= 2) throw e; }
    await new Promise(z => setTimeout(z, 5000 * (i + 1))); } }
async function send(text) { if (!QUIET) console.log(text); const tok = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID; if (process.env.DRY || !tok || !chat) return;
  const r = await post(`https://api.telegram.org/bot${tok}/sendMessage`, JSON.stringify({chat_id:chat, text})); console.log("telegram:", r.status); if (!r.ok) process.exit(1); }
if (process.env.EVENT === "note") {   // plain status note from the laptop position watcher (read-only)
  const t = String(p.text || "").replace(/[^\w .,:;%/()+\-₦$\n']/g, "").slice(0, 1600); if (t) await send("Kairo here. " + t); process.exit(0); }
if (process.env.EVENT === "news") {   // heads-up before scheduled high-importance news
  const cur = String(p.symbol || ""), when = Number(p.bar), name = String(p.name || "").replace(/[^\w %/().;:,'&+-]/g, "").slice(0, 200);
  if (!/^(USD|EUR|GBP|JPY|AUD|NZD|CAD|CHF)$/.test(cur) || !Number.isFinite(when) || !name) { console.log("ignored: bad payload"); process.exit(0); }
  const mins = Math.max(1, Math.round((when * 1000 - Date.now()) / 60000)), hit = Object.keys(NAMES).filter(s => s.includes(cur) || (cur === "USD" && (s === "XAUUSD" || s === "BTCUSD"))).map(s => NAMES[s]);
  const at = new Date(when * 1000).toLocaleTimeString("en-GB", {timeZone:"Africa/Lagos", hour:"2-digit", minute:"2-digit"});
  await send(`${p.test ? "TEST of the news heads-up. " : ""}Kairo here. Big ${cur} news in about ${mins} minute${mins > 1 ? "s" : ""}, at ${at} your time: ${name}.\n\nMarkets it can move: ${hit.join(", ")}.\n\nExpect a sudden move and a wide spread around the release. This is a warning, not a trade call.`);
  process.exit(0); }
const sym = String(p.symbol || ""), from = Number(p.from), to = Number(p.to), atr = Number(p.atr), secs = Number(p.secs), dg = Math.min(5, Math.max(0, Number(p.digits) || 0));
if (!NAMES[sym] || ![from, to, atr].every(v => Number.isFinite(v) && v > 0)) { console.log("ignored: bad payload"); process.exit(0); }
const mv = to - from, dollars = sym === "XAUUSD" || sym === "BTCUSD", pip = /JPY/.test(sym) ? .01 : .0001;
/* Most moves go to Kairo, not to the phone: the same event starts the Kairo alerts check, which re-reads every market and sends a setup call
   only if one confirms. Telegram gets the move itself only when it is very large (MOVE_ALERT_X times a normal 15-minute candle, default 2.5;
   on 15-16 December 2026, 2 of 73 moves reached 2x and 1 reached 2.5x). */
const LIMIT = Number(process.env.MOVE_ALERT_X) > 0 ? Number(process.env.MOVE_ALERT_X) : 2.5, times = Math.abs(mv) / atr;
if (!p.test && times < LIMIT) { console.log(`${sym}: move of ${times.toFixed(1)} times a normal candle, below ${LIMIT}: left to Kairo's check, no message`); process.exit(0); }
const size = dollars ? "$" + Math.abs(mv).toFixed(sym === "BTCUSD" ? 0 : 2) : Math.round(Math.abs(mv) / pip) + " pips";
const mins = Number.isFinite(secs) && secs >= 0 ? Math.max(1, Math.round(secs / 60)) : null;
const text = `${p.test ? "TEST of the sudden-move alert (the numbers are from this morning). " : ""}Kairo here. ${NAMES[sym]} just ${mv < 0 ? "dropped" : "jumped"} ${size}${mins ? " in about " + mins + " minute" + (mins > 1 ? "s" : "") : ""} (${from.toFixed(dg)} to ${to.toFixed(dg)}).\n\n` +
  `That is ${times.toFixed(1)} times a normal 15-minute candle, a rare size.\n\nThis is a heads-up, not a trade call. I am re-reading the markets now and will only message again if a setup confirms. Right after a move like this the spread is usually wide.`;
await send(text);
