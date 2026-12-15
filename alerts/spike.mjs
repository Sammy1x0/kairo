// Telegram message for a sudden move reported by the MT5 feed program (GitHub repository_dispatch "spike").
// A heads-up only: it says what price did, never what to do.
const NAMES = {XAUUSD:"Gold", BTCUSD:"Bitcoin", EURUSD:"EURUSD", GBPUSD:"GBPUSD", USDJPY:"USDJPY", AUDUSD:"AUDUSD", NZDUSD:"NZDUSD", USDCAD:"USDCAD", USDCHF:"USDCHF"};
let p; try { p = JSON.parse(process.env.PAYLOAD || "{}"); } catch (e) { p = {}; }
const sym = String(p.symbol || ""), from = Number(p.from), to = Number(p.to), atr = Number(p.atr), secs = Number(p.secs), dg = Math.min(5, Math.max(0, Number(p.digits) || 0));
if (!NAMES[sym] || ![from, to, atr].every(v => Number.isFinite(v) && v > 0)) { console.log("ignored: bad payload"); process.exit(0); }
const mv = to - from, dollars = sym === "XAUUSD" || sym === "BTCUSD", pip = /JPY/.test(sym) ? .01 : .0001;
const size = dollars ? "$" + Math.abs(mv).toFixed(sym === "BTCUSD" ? 0 : 2) : Math.round(Math.abs(mv) / pip) + " pips";
const mins = Number.isFinite(secs) && secs >= 0 ? Math.max(1, Math.round(secs / 60)) : null;
const text = `${p.test ? "TEST of the sudden-move alert (the numbers are from this morning). " : ""}Kairo here. ${NAMES[sym]} just ${mv < 0 ? "dropped" : "jumped"} ${size}${mins ? " in about " + mins + " minute" + (mins > 1 ? "s" : "") : ""} (${from.toFixed(dg)} to ${to.toFixed(dg)}).\n\n` +
  `That is ${(Math.abs(mv) / atr).toFixed(1)} times a normal 15-minute candle. Moves this sudden are usually news.\n\nThis is a heads-up, not a trade call. Right after a spike the spread is wide and price often snaps back.`;
console.log(text);
const tok = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
if (process.env.DRY || !tok || !chat) process.exit(0);
const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({chat_id:chat, text})});
console.log("telegram:", r.status); if (!r.ok) process.exit(1);
