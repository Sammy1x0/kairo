// Scheduled broker-feed observer. State contains unfilled research patterns only.
// Delivery stays opt-in for patterns. Feed-health notifications remain independent.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import KData from "../kairo-data.js";
import KEngine from "../kairo-engine.js";
import KJournal from "../kairo-journal.js";
import KNews from "../kairo-news.js";
import {observe,advance} from "./paper.mjs";
const here=path.dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", CHAT = process.env.TELEGRAM_CHAT_ID || "";
const SYMBOLS = (process.env.SYMBOLS || "XAUUSD,BTCUSD,EURUSD,GBPUSD").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const GH = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
const STATE = process.env.KAIRO_STATE || path.join(here, "state.json");
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
// Never merge previous, spread-only records into the new net-cost cohorts.
const book=state.paperV3 ||= {open:{},history:[],seen:[]};
const PAPER=process.env.PAPER_ALERTS==="1";
const now=()=>Math.floor(Date.now()/1000);
async function post(url, body) {   // up to 3 tries, so a brief network or Telegram hiccup does not lose an alert
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, {method:"POST", headers:{"content-type":"application/json"}, body});
          if (r.ok || i >= 2 || (r.status < 500 && r.status !== 429)) return r; }
    catch (e) { if (i >= 2) throw e; }
    await new Promise(z => setTimeout(z, 5000 * (i + 1))); } }
async function send(text) { console.log("---\n" + text);
  if (!TOKEN || !CHAT) { console.log("(Telegram secrets not set: printed only)"); return; }
  const r = await post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, JSON.stringify({chat_id:CHAT, text, disable_web_page_preview:true}));
  if (!r.ok) console.log("telegram send failed: HTTP " + r.status);
  return r.ok; }

/* the broker's own candles, published by the laptop while MT5 is open; used first when fresh */
async function feed(name) {
  if (GH) { try { const r = await fetch("https://api.github.com/repos/Sammy1x0/kairo/contents/" + name + "?ref=feed", {headers:{accept:"application/vnd.github.raw+json", authorization:"Bearer " + GH, "user-agent":"kairo-alerts"}}); if (r.ok) return await r.json(); } catch (e) {} }
  return await (await fetch("https://raw.githubusercontent.com/Sammy1x0/kairo/feed/" + name)).json(); }
async function load(name) {
  try { return KData.sanitize(name,await feed(name)); }
  catch { console.log(name+" unavailable");return null; }
}
const [BK,LV,FAST]=await Promise.all(["mt5.json","live.json","fast.json"].map(load));
const FEED_T=Math.max(BK?.t||0,LV?.t||0);
{ /* Feed watchdog. The VPS stamps the feed every minute, weekends included. If the stamp is over 2 hours old on a weekday,
     warn once on Telegram (VPS stopped or unpaid, GitHub token kairo-feed expired, or a sync removed the program); say so
     again when it is back. Weekends are skipped so a broker maintenance break does not raise a false alarm. A feed that
     cannot be read at all (GitHub outage) raises nothing. */
  const d = new Date(now() * 1000), wd = d.getUTCDay(), weekday = wd >= 1 && wd <= 5 && !(wd === 5 && d.getUTCHours() >= 21);
  const age = FEED_T ? now() - FEED_T : 0, at = new Date(FEED_T * 1000).toLocaleString("en-GB", {timeZone:"Africa/Lagos", weekday:"short", hour:"2-digit", minute:"2-digit"});
  if (FEED_T && age > 7200 && weekday && !state.feedDown) {
    state.feedDown = now();
    await send("Kairo here. Warning: the VPS feed has stopped. Its last update was " + at + " (Lagos time), " + Math.round(age / 3600) + " hours ago. " +
      "Until it is back broker observations are suspended. Check that the MetaTrader VPS is still paid and " +
      "started, and that the GitHub token kairo-feed has not expired. HANDOVER.md has the steps under \"If Telegram goes quiet\".");
  } else if (FEED_T && age < 1500 && state.feedDown) { delete state.feedDown; await send("Kairo here. The VPS feed is back and updating again."); }
  else if (state.feedDown) console.log("feed watchdog: still down, already warned"); }
const list=BK && !process.env.SYMBOLS ? Object.keys(BK.symbols) : SYMBOLS;
const outcomes=book.history, news=KData.events(LV), released=KData.released(LV);
for(const symbol of new Set([...list,...Object.keys(book.open)])){
  try {
    const raw=KData.snapshot(symbol,BK,LV,FAST);
    if(raw) KData.validateRaw(raw);
    const op=book.open[symbol];
    if(op){
      const done=advance(op,raw?.frames,now());
      if(!done) continue;
      outcomes.push(done);
      if(outcomes.length>KJournal.CAP) outcomes.shift();
      delete book.open[symbol];
      const result=done.censored?"ungraded ("+done.censored+")":
        done.outcome.reason+" at "+done.outcome.r+" R after modeled costs";
      const cohort=outcomes.filter(e=>e.outcome && e.config===done.config && e.symbol===symbol &&
        e.horizon===done.horizon && e.strategy===done.strategy && e.session===done.session &&
        e.marketRegime===done.marketRegime && e.side===done.side);
      const stats=KJournal.performance(cohort.map(e=>e.outcome.r));
      console.log(done.id+" "+result+" "+JSON.stringify(stats));
      if(PAPER && op.announced) await send(symbol+" "+done.horizon+" paper observation ended, "+result+
        ". Unsized simulation only. No order was placed.");
    }
    if(!raw || !list.includes(symbol)) continue;
    const t=now(), digits=KData.digits(symbol);
    const read=KEngine.read(symbol,raw.frames,{now:t,digits,news,feedT:raw.feedT,bid:raw.bid,ask:raw.ask});
    const result=observe(read,raw,news,KData.calendarFresh(LV),book.seen);
    console.log(symbol+" "+Object.values(read.horizons).map(o=>o.horizon+" "+(o.risk?.blocks?.[0]?.code || o.blocks[0]?.code || o.decision)).join(", "));
    if(!result) continue;
    const {record,entry:e}=result;
    book.seen.push(e.id);
    if(book.seen.length>400) book.seen.shift();
    book.open[symbol]=record;
    if(!PAPER) continue;
    const f=p=>KEngine.fmt(p,digits), nr=KNews.read(symbol,released,t);
    const context=nr?KNews.say(nr,symbol,t,e.side).join(" "):"";
    // This describes a past observation even when delivery is delayed.
    record.announced=await send([
      "Paper observation only. "+symbol+" "+e.horizon+" "+e.side+" / "+e.strategy+" / "+e.marketRegime,
      "Observed bid "+f(e.entry)+" at "+new Date(t*1000).toISOString()+". Stop "+f(e.stop)+
        ". TP1 "+f(e.t1)+" ("+e.rr1+" R net)"+(e.t2!=null?". TP2 "+f(e.t2):"")+".",
      e.signals.join(". "),e.conflicts.length?"Conflicts include "+e.conflicts.join(", "):"",
      "Invalid if "+e.invalidIf.join(" or ")+".",context,
      "Unvalidated "+read.config+". Unsized. Observed spread, modeled slippage and commission. No order, fill or permission to enter."
    ].filter(Boolean).join("\n"));
  } catch(e) { console.log(symbol+" observation skipped ("+e.name+")"); }
}
if(!state.started && BK && list.length){
  await send("Kairo market monitoring started for "+list.join(", ")+". Paper observations "+(PAPER?"enabled":"silent")+".");
  state.started=now();
}
fs.writeFileSync(STATE,JSON.stringify(state));
