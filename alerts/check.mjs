// Kairo alerts: runs the same checklist as the app on a schedule and messages Telegram when a market advances.
// Secrets come from the environment (never printed): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TWELVE_KEY (forex only).
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(here, "..", "kairo-core.js"), "utf8") + ";globalThis.Kairo = Kairo;", ctx);
const Kairo = ctx.Kairo;

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", CHAT = process.env.TELEGRAM_CHAT_ID || "", TD = process.env.TWELVE_KEY || "";
const SYMBOLS = (process.env.SYMBOLS || "XAUUSD,BTCUSD,EURUSD,GBPUSD").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const STATE = path.join(here, "state.json");
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
state.bars ||= {}; state.seen ||= {}; state.open ||= {}; state.tally ||= {w:0, l:0, R:0};
const BIN = {XAUUSD:"PAXGUSDT", BTCUSD:"BTCUSDT"}, BI = {D1:["1d", 400], H4:["4h", 400], H1:["1h", 500], M15:["15m", 700]};
const TI = {D1:["1day", 300, 6 * 3600], H4:["4h", 400, 3600], H1:["1h", 500, 0], M15:["15min", 700, 0]};
const digits = s => s === "XAUUSD" || s === "BTCUSD" ? 2 : s.endsWith("JPY") ? 3 : 5;
const label = s => s === "XAUUSD" && !TD_GOLD ? "Gold (token feed)" : ({XAUUSD:"Gold", BTCUSD:"Bitcoin"}[s] || s);
let TD_GOLD = false, lastTd = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

async function binance(sym) { const fr = {};
  for (const [tf, [iv, n]] of Object.entries(BI)) { const d = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${BIN[sym]}&interval=${iv}&limit=${n}`)).json();
    if (!Array.isArray(d)) throw new Error("binance: " + JSON.stringify(d).slice(0, 120)); fr[tf] = d.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]); }
  return fr; }
async function twelve(sym) { const fr = {}, s = sym.slice(0, 3) + "/" + sym.slice(3);
  for (const [tf, [iv, n, ttl]] of Object.entries(TI)) { const ck = sym + tf, hit = state.bars[ck];
    if (hit && ttl && now() - hit.t < ttl) { fr[tf] = hit.v; continue; }
    const wait = 8000 - (Date.now() - lastTd); if (wait > 0) await sleep(wait); lastTd = Date.now();       // free plan: 8 requests a minute
    const d = await (await fetch(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(s)}&interval=${iv}&outputsize=${n}&timezone=UTC&order=asc&apikey=${encodeURIComponent(TD)}`)).json();
    if (d.status === "error" || !d.values) { if (hit) { fr[tf] = hit.v; continue; } throw new Error("twelvedata " + (d.code || "") + ": " + String(d.message || "").slice(0, 100)); }
    fr[tf] = d.values.map(v => [Date.parse(v.datetime.replace(" ", "T") + (v.datetime.length > 10 ? "Z" : "T00:00:00Z")) / 1000, +v.open, +v.high, +v.low, +v.close]);
    if (ttl) state.bars[ck] = {t:now(), v:fr[tf]}; }
  return fr; }
async function send(text) { console.log("---\n" + text);
  if (!TOKEN || !CHAT) { console.log("(Telegram secrets not set: printed only)"); return; }
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({chat_id:CHAT, text, disable_web_page_preview:true})});
  if (!r.ok) console.log("telegram send failed: HTTP " + r.status); }

/* the broker's own candles, published by the laptop while MT5 is open; used first when fresh */
let BK = null; try { const j = await (await fetch("https://raw.githubusercontent.com/Sammy1x0/kairo/feed/mt5.json")).json(); if (j && j.symbols) { let t = j.t;
    try { const l = await (await fetch("https://raw.githubusercontent.com/Sammy1x0/kairo/feed/live.json")).json();     // newest bars of each timeframe, sent every minute by the VPS program
      if (l && l.symbols && l.t >= j.t) { t = l.t; for (const s in l.symbols) { const d = j.symbols[s]; if (!d) continue; for (const tf in d.frames) { const out = d.frames[tf]; for (const b of l.symbols[s][tf] || []) { while (out.length && out[out.length - 1][0] >= b[0]) out.pop(); out.push(b); } } } } } catch (e) {}
    if (now() - t < 1500) BK = j.symbols; } } catch (e) {}
console.log(BK ? "broker feed: fresh" : "broker feed: not fresh, using the public feeds");
const first = !state.started, lines = [];
const LIST = BK && !process.env.SYMBOLS ? [...new Set([...SYMBOLS, ...Object.keys(BK)])] : SYMBOLS;   // every market the broker feed carries
for (const sym of LIST) {
  try {
    const bk = BK && BK[sym] && BK[sym].frames;
    if (!bk && !BIN[sym] && !TD) { console.log(sym + ": skipped (no TWELVE_KEY)"); continue; }
    const fr = bk || (BIN[sym] ? await binance(sym) : await twelve(sym)), dg = digits(sym), f = v => Kairo.fmt(v, dg);
    const m = fr.M15, age = (now() - m[m.length - 1][0]) / 60;
    if (age > 45) { console.log(sym + ": market closed or stale (" + Math.round(age) + " min)"); continue; }
    const op = state.open[sym];
    if (op) { const nmo = ({XAUUSD:"Gold", BTCUSD:"Bitcoin"}[sym] || sym), risk = Math.abs(op.entry - op.stop); let out = null;
      for (const b of m) { if (b[0] <= op.t) continue; const hitS = op.side === "buy" ? b[3] <= op.stop : b[2] >= op.stop, hitT = op.side === "buy" ? b[2] >= op.target : b[3] <= op.target;
        if (hitS) { out = ["stop", -1]; break; }                                   // if one candle touches both, count the stop
        if (op.t1 != null && !op.t1hit && (op.side === "buy" ? b[2] >= op.t1 : b[3] <= op.t1)) { op.t1hit = true; await send(`Kairo here. The ${nmo} ${op.side} from ${f(op.entry)} reached the short target at ${f(op.t1)}. A short trade would be closed here at +1R on paper. I am still following it to the long target at ${f(op.target)}.`); }
        if (hitT) { out = ["target", Math.abs(op.target - op.entry) / risk]; break; } }
      const last = m[m.length - 1][4];
      if (!out && now() - op.t > 3 * 86400) out = ["time", (op.side === "buy" ? last - op.entry : op.entry - last) / risk];
      if (out) { const R = Math.round(out[1] * 100) / 100, T = state.tally; T.R = Math.round((T.R + R) * 100) / 100; R > 0 ? T.w++ : T.l++; delete state.open[sym];
        const what = out[0] === "target" ? `hit the target at ${f(op.target)}. That is +${R}R on paper.` : out[0] === "stop" ? `was stopped out at ${f(op.stop)}${op.t1hit ? " after it had reached the short target" : ""}. For the long trade that is -1R on paper.` : `ran out of time after three days, closed at ${f(last)} for ${R > 0 ? "+" : ""}${R}R on paper.`;
        await send(`Kairo here. The ${nmo} ${op.side} from ${f(op.entry)} ${what}\n\nScorecard so far: ${T.w} won, ${T.l} lost, ${T.R > 0 ? "+" : ""}${T.R}R in total.\n\nThese are paper results. Nothing was traded.`); } }
    const r = Kairo.analyse(sym, fr, dg, null), done = r.steps.filter(s => s.done).length, n = r.steps.length || 7, prev = state.seen[sym] || {done:0, setup:0};
    const nxt = r.steps.find(s => !s.done), z = r.plan, nm = ({XAUUSD:"Gold", BTCUSD:"Bitcoin"}[sym] || sym), ctr = r.counter ? "\n\nHeads up: this one goes against the daily trend. It is the short-term read, the riskier side, and it did not make money when tested on past years." : "", goldNote = ctr + (bk ? "\n\n(Read from your broker's chart.)" : "") + (sym !== "XAUUSD" || bk ? "" : "\n\nNote: my gold price comes from the gold token, so confirm the levels on your MT5 chart.");
    console.log(`${sym}: ${done}/${n} ${r.verdict}${r.stale ? " (stale)" : ""}`);
    const o = r.ran && r.ran.long, um = o && (o.usd != null ? (o.usd < 0 ? "-$" : "+$") + Math.abs(o.usd).toFixed(2) + " at 0.01 lot" : o.r + "R");
    lines.push(r.stale ? `${nm}: the last ${r.side || ""} setup already played out${o ? (o.open ? ", still open at " : o.r > 0 ? ", long target hit, " : ", stopped out, ") + um : ""}. Waiting for a fresh one.` : done >= 4 ? `${nm}: close. ${done} of ${n} steps in for a ${r.side}.` : `${nm}: nothing yet${r.side ? ", leaning " + r.side : ""}.`);
    if (!first) {
      const key = r.marks.confirm ? r.marks.confirm.time : 0;
      if (r.setup && key !== prev.setup) {
        await send(`Kairo here. ${nm} just gave me a full ${r.setup.side} setup, all 7 steps, at ${f(r.price)}.\n\nThe plan: ${r.setup.side} around ${f(r.setup.entry)}, stop loss ${f(r.setup.stop)}.\nShort target: ${f(r.setup.t1)} (same distance as the stop).\nLong target: ${f(r.setup.target)} (about ${r.setup.rr}x the risk).${r.setup.risk_usd != null ? "\nAt 0.01 lot the stop is about $" + r.setup.risk_usd.toFixed(2) + "." : ""}\n\nWhat to do: open ${sym} on MT5 and check price is still near that entry. If it has already run away, leave it, we don't chase. This call is live and has not played out yet, but the rule behind it did not make money on past years of data, so take this one on demo or paper. I'll follow it and message you when it hits the short target, the long target or the stop.${goldNote}`);
        if (!state.open[sym]) state.open[sym] = {side:r.setup.side, entry:r.setup.entry, stop:r.setup.stop, t1:r.setup.t1, target:r.setup.target, t:key}; }
      else if (!r.setup && !r.stale && done > prev.done && done >= 4 && r.steps.slice(0, 3).every(s => s.done))   // only when all three trends agree
        await send(`Kairo here. ${nm} is getting interesting at ${f(r.price)}.\n\n${r.counter ? "Four hour and one hour both point " + (r.side === "buy" ? "up" : "down") + ", against the daily" : "Daily, four hour and one hour all point " + (r.side === "buy" ? "up" : "down")}, and ${done} of ${n} steps are in for a ${r.side}. What I still need: ${nxt ? nxt.name : "the last step"}.\n\nWhat to do: ` + (z ? `open the chart and keep an eye on ${f(z.lo)} to ${f(z.hi)}. Don't enter yet. If price turns ${r.side === "buy" ? "up" : "down"} from there, the stop would sit just ${z.side === "buy" ? "below" : "above"} ${f(z.stop)}.` : `nothing yet, just know it's close.`) + ` I'll message you the moment it completes.${goldNote}`);
      state.seen[sym] = {done, setup:r.setup ? key : prev.setup};
    } else state.seen[sym] = {done, setup:r.marks.confirm ? r.marks.confirm.time : 0};
  } catch (e) { console.log(sym + ": error " + e.message); }
}
if (first && lines.length) { await send("Kairo here. I'm watching your markets every 15 minutes now.\n\n" + lines.join("\n") + "\n\nNothing for you to do right now. I'll message you when one of them is worth opening the chart for."); if (TOKEN && CHAT) state.started = now(); }   // stay in "first run" until a message can really be sent
fs.writeFileSync(STATE, JSON.stringify(state));
