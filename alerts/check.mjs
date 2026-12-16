// Kairo alerts: runs the same checklist as the app on a schedule and messages Telegram when a market advances.
// Secrets come from the environment (never printed): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TWELVE_KEY (forex only),
// GH_TOKEN (optional, read-only: fetches the feed files without the few minutes of delay of the public mirror).
// Two reads run side by side: the old 7-step checklist (kairo-core.js) and, when the broker feed is fresh, the
// multi-timeframe engine (kairo-engine.js, KEngine). Both are paper only. Nothing here can place a trade.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = vm.createContext({});
/* in the published repo the JS files sit one folder up; in the working copy they are in ../static */
const srcOf = name => [path.join(here, "..", name), path.join(here, "..", "static", name)].find(p => fs.existsSync(p)) || path.join(here, "..", name);
vm.runInContext(fs.readFileSync(srcOf("kairo-core.js"), "utf8") + ";globalThis.Kairo = Kairo;", ctx);
const Kairo = ctx.Kairo;
const optional = (file, name) => { try { vm.runInContext(fs.readFileSync(srcOf(file), "utf8") + `;globalThis.${name} = ${name};`, ctx); return ctx[name] || null; } catch (e) { console.log(`${file}: not loaded (${e.message.slice(0, 80)})`); return null; } };
const KEngine = optional("kairo-engine.js", "KEngine"), KRisk = optional("kairo-risk.js", "KRisk"), KNews = optional("kairo-news.js", "KNews");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", CHAT = process.env.TELEGRAM_CHAT_ID || "", TD = process.env.TWELVE_KEY || "";
const SYMBOLS = (process.env.SYMBOLS || "XAUUSD,BTCUSD,EURUSD,GBPUSD").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const GH = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
const STATE = process.env.KAIRO_STATE || path.join(here, "state.json");
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
state.bars ||= {}; state.seen ||= {}; state.open ||= {}; state.tally ||= {w:0, l:0, R:0};
/* No setup rule has passed validation (Research_Reports/KAIRO_MTF_RESULTS.md, STRATEGY_VERDICTS.md), so setup messages go out only when
   the repository variable PAPER_ALERTS is "1", for a demo forward test. Paper outcomes are tracked quietly either way. A rule that one day
   passes gets its messages back through a code change that cites its results file, not through a setting. */
const PAPER = process.env.PAPER_ALERTS === "1";
const FAILED = "This rule failed its backtest: none of the nine horizon and market combinations tested on EURUSD, GBPUSD and gold passed, and eight of the nine lost money out of sample after costs (Research_Reports/KAIRO_MTF_RESULTS.md). You get this message only because paper alerts are switched on, for a demo forward test.";
state.kseen ||= []; state.kopen ||= {}; state.ktally ||= {};           // multi-timeframe engine: setup ids already announced, paper trades being followed, paper record per horizon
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
async function post(url, body) {   // up to 3 tries, so a brief network or Telegram hiccup does not lose an alert
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, {method:"POST", headers:{"content-type":"application/json"}, body});
          if (r.ok || i >= 2 || (r.status < 500 && r.status !== 429)) return r; }
    catch (e) { if (i >= 2) throw e; }
    await new Promise(z => setTimeout(z, 5000 * (i + 1))); } }
async function send(text) { console.log("---\n" + text);
  if (!TOKEN || !CHAT) { console.log("(Telegram secrets not set: printed only)"); return; }
  const r = await post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, JSON.stringify({chat_id:CHAT, text, disable_web_page_preview:true}));
  if (!r.ok) console.log("telegram send failed: HTTP " + r.status); }

/* the broker's own candles, published by the laptop while MT5 is open; used first when fresh */
async function feed(name) {
  if (GH) { try { const r = await fetch("https://api.github.com/repos/Sammy1x0/kairo/contents/" + name + "?ref=feed", {headers:{accept:"application/vnd.github.raw+json", authorization:"Bearer " + GH, "user-agent":"kairo-alerts"}}); if (r.ok) return await r.json(); } catch (e) {} }
  return await (await fetch("https://raw.githubusercontent.com/Sammy1x0/kairo/feed/" + name)).json(); }
let BK = null, LV = null, FAST = null, FEED_T = 0; try { const j = await feed("mt5.json"); if (j && j.symbols) { let t = j.t;
    try { const l = await feed("live.json");     // newest bars of each timeframe, sent every minute by the VPS program
      if (l && l.symbols) LV = l;
      if (l && l.symbols && l.t >= j.t) { t = l.t; for (const s in l.symbols) { const d = j.symbols[s]; if (!d) continue; for (const tf in d.frames) { const out = d.frames[tf]; for (const b of l.symbols[s][tf] || []) { while (out.length && out[out.length - 1][0] >= b[0]) out.pop(); out.push(b); } } } } } catch (e) {}
    FEED_T = t; if (now() - t < 1500) BK = j.symbols; } } catch (e) {}
console.log(BK ? "broker feed: fresh" : "broker feed: not fresh, using the public feeds");
{ /* Feed watchdog. The VPS stamps the feed every minute, weekends included. If the stamp is over 2 hours old on a weekday,
     warn once on Telegram (VPS stopped or unpaid, GitHub token kairo-feed expired, or a sync removed the program); say so
     again when it is back. Weekends are skipped so a broker maintenance break does not raise a false alarm. A feed that
     cannot be read at all (GitHub outage) raises nothing. */
  const d = new Date(now() * 1000), wd = d.getUTCDay(), weekday = wd >= 1 && wd <= 5 && !(wd === 5 && d.getUTCHours() >= 21);
  const age = FEED_T ? now() - FEED_T : 0, at = new Date(FEED_T * 1000).toLocaleString("en-GB", {timeZone:"Africa/Lagos", weekday:"short", hour:"2-digit", minute:"2-digit"});
  if (FEED_T && age > 7200 && weekday && !state.feedDown) {
    state.feedDown = now();
    await send("Kairo here. Warning: the VPS feed has stopped. Its last update was " + at + " (Lagos time), " + Math.round(age / 3600) + " hours ago. " +
      "Until it is back I use public prices only, and your position notes and fast alerts are off. Check that the MetaTrader VPS is still paid and " +
      "started, and that the GitHub token kairo-feed has not expired. HANDOVER.md has the steps under \"If Telegram goes quiet\".");
  } else if (FEED_T && age < 1500 && state.feedDown) { delete state.feedDown; await send("Kairo here. The VPS feed is back and updating again."); }
  else if (state.feedDown) console.log("feed watchdog: still down, already warned"); }
/* the short timeframes (300 M5 and 300 M1 bars, bid and ask), sent on every new M5 bar. Absent or old: the scalp and intraday reads are skipped. */
if (BK && KEngine) { try { const j = await feed("fast.json"); if (j && j.symbols && now() - j.t < 900) FAST = j; } catch (e) {}
  console.log(FAST ? "fast feed (M5, M1): fresh" : "fast feed (M5, M1): absent or old, so no scalp or intraday read this run"); }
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
      if (r.setup && key !== prev.setup) console.log(`${sym}: full checklist setup, not sent (the old checklist is replaced by the multi-timeframe engine, whose calls go out when PAPER_ALERTS is on)`);
      state.seen[sym] = {done, setup:r.setup ? key : prev.setup};
    } else state.seen[sym] = {done, setup:r.marks.confirm ? r.marks.confirm.time : 0};
  } catch (e) { console.log(sym + ": error " + e.message); }
}

/* ---------- multi-timeframe engine (KEngine): paper alerts, broker feed only ---------- */
const TFSEC = {M1:60, M5:300, M15:900, H1:3600, H4:14400, D1:86400}, HZS = ["scalp", "intraday", "swing"];
const LOT = {XAUUSD:1, BTCUSD:.01, EURUSD:1000, GBPUSD:1000, AUDUSD:1000, NZDUSD:1000};                  // dollars per 1.0 of price at 0.01 lot (same table as kairo-core.js), used only if kairo-risk.js is missing
const usdPer = (sym, px) => LOT[sym] || (/^USD/.test(sym) && px > 0 ? 1000 / px : null);
const hhmm = t => new Date(t * 1000).toISOString().slice(11, 16) + " UTC", signed = v => (v > 0 ? "+" : "") + v;
/* Bars of one short timeframe: the fast file, then the newer tail from live.json. The tail is used only if it reaches back to the
   fast file's last bar (that bar was still forming when the file was written); otherwise a minute would be missing, so the older
   bars are kept as they are and the engine's own age limit decides whether they are too old to read. */
function shortBars(sym, tf) { const base = FAST && FAST.symbols[sym] && FAST.symbols[sym][tf]; if (!Array.isArray(base) || base.length < 2) return null;
  const out = base.slice(), tail = LV && LV.t >= FAST.t && LV.symbols[sym] && LV.symbols[sym][tf];
  if (Array.isArray(tail) && tail.length && tail[0][0] <= out[out.length - 1][0]) for (const b of tail) { while (out.length && out[out.length - 1][0] >= b[0]) out.pop(); out.push(b); }
  return out; }
function quote(sym) { const l = LV && LV.symbols[sym], q = FAST && FAST.symbols[sym], src = l && Number.isFinite(l.bid) && Number.isFinite(l.ask) && (!q || !FAST || LV.t >= FAST.t) ? l : q;
  return src && Number.isFinite(src.bid) && Number.isFinite(src.ask) && src.ask >= src.bid ? {bid:src.bid, ask:src.ask, t:src === l ? LV.t : FAST.t} : null; }
function tallyLine(hz) { const T = state.ktally[hz]; return T ? `Paper record of the ${hz} read so far: ${T.w} won, ${T.l} lost, ${signed(T.R)}R in total.` : ""; }

/* follow a paper trade the way the pre-registered test exits it: stop first if one candle touches both, else the first target, else the time stop */
async function followPaper(id, frames) { const op = state.kopen[id], bars = frames && frames[op.trg], nm = ({XAUUSD:"Gold", BTCUSD:"Bitcoin"}[op.sym] || op.sym), f = v => KEngine.fmt(v, op.dg);
  if (!bars || !bars.length || bars[0][0] > op.t) {                       // this run cannot see every candle since the entry
    if (now() - op.expiresT > 2 * 86400) { delete state.kopen[id]; if (!op.quiet) await send(`Kairo here. I lost track of the ${nm} ${op.hz} ${op.side} from ${f(op.entry)}: the ${op.trg} candles since its entry are no longer in the feed, so I cannot say how it ended. It is not counted in the paper record.`); }
    return; }
  let out = null;
  for (const b of bars) { if (b[0] < op.t) continue;
    if (b[0] >= op.expiresT) { out = ["time", (op.dir * (b[1] - op.entry) - op.spread) / op.risk, b[1]]; break; }
    if (op.dir > 0 ? b[3] <= op.stopChart : b[2] >= op.stopChart) { out = ["stop", -1]; break; }
    if (op.dir > 0 ? b[2] >= op.t1Chart : b[3] <= op.t1Chart) { out = ["target", op.rr1]; break; } }
  if (!out) return;
  const R = Math.round(out[1] * 100) / 100, T = state.ktally[op.hz] ||= {w:0, l:0, R:0}; T.R = Math.round((T.R + R) * 100) / 100; R > 0 ? T.w++ : T.l++; delete state.kopen[id];
  const what = out[0] === "target" ? `reached its first target at ${f(op.t1)}. That is ${signed(R)}R on paper after the spread.` : out[0] === "stop" ? `was stopped out at ${f(op.stop)}. That is -1R on paper.` : `ran out of time (${op.timeStop} ${op.trg} candles) and is closed at ${f(out[2])} for ${signed(R)}R on paper.`;
  console.log(`${id}: paper ${out[0]} ${signed(R)}R`); if (op.quiet) return;
  await send(`Kairo here. The ${nm} ${op.hz} ${op.side} from ${f(op.entry)} ${what}\n\n${tallyLine(op.hz)}\n\nPaper results from a rule that failed its backtest, counted from the price I messaged, not from a real fill. Nothing was traded.`); }

if (BK && KEngine) { const tNow = now(), news = LV && Array.isArray(LV.news) ? LV.news.filter(n => Array.isArray(n)).map(n => ({t:n[0], cur:n[1], name:n[2]})) : [], seenFrames = {};
  const released = LV && Array.isArray(LV.released) ? LV.released.filter(n => Array.isArray(n) && n.length >= 6).map(n => ({t:n[0], cur:String(n[1]), id:String(n[2]), actual:n[3], forecast:n[4], name:String(n[5])})) : [];   // releases with actual and forecast, for the news read
  for (const sym of LIST) { try { const d = BK[sym]; if (!d || !d.frames) continue;
      const dg = d.digits != null ? d.digits : digits(sym), f = v => KEngine.fmt(v, dg), nm = ({XAUUSD:"Gold", BTCUSD:"Bitcoin"}[sym] || sym), q = quote(sym);
      const m15 = d.frames.M15, lastQ = q ? q.bid : Number.isFinite(d.bid) ? d.bid : null, cl15 = m15.slice(-15, -1), ar15 = cl15.reduce((a, b) => a + b[2] - b[3], 0) / (cl15.length || 1);
      const moveX = ar15 > 0 && lastQ != null ? (lastQ - m15[m15.length - 1][1]) / ar15 : 0;   // the same measure as the feed's sudden-move check
      const frames = {D1:d.frames.D1, H4:d.frames.H4, H1:d.frames.H1, M15:d.frames.M15}; for (const tf of ["M5", "M1"]) { const b = shortBars(sym, tf); if (b) frames[tf] = b; }
      seenFrames[sym] = frames;
      const read = KEngine.read(sym, frames, Object.assign({digits:dg, now:tNow, news}, q ? {bid:q.bid, ask:q.ask} : Number.isFinite(d.bid) ? {bid:d.bid} : {}));
      console.log(`${sym} mtf: ` + HZS.map(hz => `${hz}=${read.horizons[hz].status}${read.horizons[hz].blocks[0] ? " [" + read.horizons[hz].blocks[0].code + "]" : ""}`).join(", ") + (read.spreadKnown ? "" : " (spread not in the feed)"));
      for (const hz of HZS) { const o = read.horizons[hz], s = o.setup;
        if (!s || o.status !== KEngine.STATUS.ENTRY || s.status !== KEngine.STATUS.ENTRY) continue;            // only what is still enterable right now; a missed entry is never announced late
        if (state.kseen.includes(s.id)) continue;
        const loud = PAPER;
        if (!read.spreadKnown) { console.log(`${sym} ${hz}: entry confirmed but the feed has no ask price, so the cost is unknown; not announced`); continue; }
        const H = KEngine.CFG.horizons[hz], say = KEngine.TF_SAY, rk = KRisk ? KRisk.evaluate(s, {settings:{}, symbol:sym, now:tNow, spread:read.spread, spreadKnown:true, dataAgeSec:q ? tNow - q.t : null, news, journal:{}}) : null;
        const k = usdPer(sym, s.entry), loss = rk && rk.lossAtMinLotUsd != null ? rk.lossAtMinLotUsd : k ? Math.round(k * s.risk * 100) / 100 : null;
        const left = Math.max(0, KEngine.CFG.fresh - s.ageBars), mins = Math.max(1, Math.round(s.ageSec / 60));
        const moveNote = Math.abs(moveX) >= 1.5 ? `\n\nThis came during a sudden move: the current 15-minute candle has ${moveX < 0 ? "dropped" : "risen"} ${Math.abs(moveX).toFixed(1)} times a normal candle's range. The spread is often wide right after a move like that; check it before anything else.` : "";
        let newsNote = ""; try { const nr = KNews ? KNews.read(sym, released, tNow) : null; if (nr) newsNote = "\n\nNews read: " + KNews.say(nr, sym, tNow, s.side).join(" "); } catch (e) { console.log(sym + ": news read error " + e.message); }   // context only
        const scalpNote = hz === "scalp" ? "\n\nAbout scalp alerts: I look at most once per five-minute candle and a scalp entry stays open for about three minutes, so I miss most of them and say nothing about those. This one was still open when I looked. By the time you read this it has probably gone: check the live price against the limit above first." : "";
        if (!loud) console.log(`${sym} ${hz}: entry confirmed (${s.side} ${s.entry}), followed on paper, not sent (rule not validated; PAPER_ALERTS is off)`);
        else await send(`Kairo here. ${nm}: ENTRY CONFIRMED on the ${hz} read, a ${s.side}${s.trendFollowing ? " with" : " against"} the ${say[H.ctx]} trend, from the ${s.where}. PAPER ONLY.\n\n` +
          `Horizon: ${hz} (${say[H.ctx]} for direction, ${say[H.set]} for the place, ${say[H.trg]} for the entry)\nSide: ${s.side}\nEntry: ${f(s.entry)}\nEnter no worse than: ${f(s.entryMax)}\nStop loss: ${f(s.stop)}\n` +
          `First target: ${f(s.t1)} (${s.t1Name}), ${s.rr1} times the risk after the spread\nSecond target: ${f(s.t2)} (${s.t2Name}), ${s.rr2} times the risk\n` +
          `Loss at 0.01 lot if the stop is hit: ${loss != null ? "about $" + loss.toFixed(2) : "not known for this market"}\n` +
          `Confirmed about ${mins} minute${mins === 1 ? "" : "s"} ago at ${hhmm(s.confirmedT)}. ${left > 0 ? `It stays enterable for about ${left} more ${say[H.trg]} candle${left === 1 ? "" : "s"}` : `This is the last ${say[H.trg]} candle it is enterable on`}, and only while price is no worse than ${f(s.entryMax)}. Past that, leave it.\n` +
          `It is finished if price ${s.dir > 0 ? "falls to" : "rises to"} the stop, or if the first target is not reached within ${s.timeStopBars} ${say[H.trg]} candles (${hhmm(s.expiresT)}).\n\n` +
          `For it: ${s.reasonsFor.join("; ")}.` + (s.against.length ? `\nAgainst it: ${s.against.join("; ")}.` : "") +
          `\n\n${FAILED} Demo or paper only. I never place trades.` + newsNote + moveNote + scalpNote +
          `\n\nI will follow it on paper and message you when it reaches the first target, the stop or the time limit.\n\n(Read from your broker's chart. Engine ${read.version}, ${read.config}.)`);
        state.kseen.push(s.id); if (state.kseen.length > 400) state.kseen.splice(0, state.kseen.length - 400);
        state.kopen[s.id] = {sym, hz, side:s.side, dir:s.dir, dg, trg:H.trg, entry:s.entry, stop:s.stop, stopChart:s.stopChart, t1:s.t1, t1Chart:s.t1Chart, rr1:s.rr1, risk:s.risk, spread:s.spread, t:s.confirmedT, expiresT:s.expiresT, timeStop:s.timeStopBars, quiet:!loud}; }
    } catch (e) { console.log(sym + " mtf: error " + e.message); } }
  for (const id of Object.keys(state.kopen)) { try { const op = state.kopen[id]; if (op.t >= tNow) continue; await followPaper(id, seenFrames[op.sym]); } catch (e) { console.log(id + ": follow error " + e.message); } } }
else if (KEngine && Object.keys(state.kopen).length) console.log("multi-timeframe read: broker feed not fresh, " + Object.keys(state.kopen).length + " paper trade(s) wait for the next run");

if (first && lines.length) { await send("Kairo here. I'm watching your markets now.\n\n" + lines.join("\n") + (PAPER ? "\n\nPaper alerts are on: I will message setups from rules that failed their backtest, for a demo forward test only." : "\n\nNo rule I use has passed its backtest, so I will not send setup calls. I keep a quiet paper record instead.")); if (TOKEN && CHAT) state.started = now(); }   // stay in "first run" until a message can really be sent
fs.writeFileSync(STATE, JSON.stringify(state));
