/* Kairo paper journal. Logs every confirmed setup once and settles it on paper from the trigger-timeframe bars.
   Paper only: nothing here places a trade. Outcomes are in R (1 R = the setup's own risk, spread included).

   KJournal.create(storage) -> {record, update, list, state, stats, exportText, clear}
     storage = {get(key), set(key, val)} holding strings; default = localStorage key "kairo_journal" (memory in Node).
     record(setup, risk, meta)   once per setup id. setup = KEngine setup with status ENTRY CONFIRMED, risk = KRisk.evaluate result,
                                 meta = {symbol, now, engine, config, balanceUsd}. Returns the entry, or null if nothing was recorded.
     update(symbol, read, bars)  walks closed trigger-timeframe bars after the entry: stop first if one bar touches both,
                                 then first target, then the time stop at expiresT. bars = [[t,o,h,l,c],...] of one timeframe
                                 (the timeframe is read from the bar spacing) or {M1:[...], M5:[...], H1:[...]}; if omitted, read.tf is used.
     state(now, balanceUsd)      the journal part of the KRisk state.
     stats()                     {"horizon|type|with": {n, wins, avgR, ci, note}}; an interval only from 30 settled trades up. */
"use strict";
const KJournal = (() => {
  const riskMath=typeof module!=="undefined" && module.exports ? require("./kairo-risk.js") : KRisk;
  const KEY = "kairo_journal", CAP = 500, MIN_N = 30;
  const TF_SEC = {M1:60, M5:300, M15:900, H1:3600, H4:14400, D1:86400};
  const ST = {ENTRY:"ENTRY CONFIRMED", MANAGE:"MANAGE POSITION", EXIT:"EXIT CONDITION MET"};
  const fin = Number.isFinite, r3 = v => Math.round(v * 1000) / 1000, r2 = v => Math.round(v * 100) / 100;
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z].*$/, "");
  const day = (t, off = 0) => Math.floor((t + off) / 86400);

  function defaultStorage() { let ls = null; try { ls = typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { ls = null; }
    if (ls) return {get:k => ls.getItem(k), set:(k,v) => ls.setItem(k,v)};
    if (typeof window!=="undefined") throw Error("Browser storage is unavailable");
    const mem = {}; return {get:k => (k in mem ? mem[k] : null), set:(k, v) => { mem[k] = v; }}; }

  /* deterministic bootstrap of the mean (fixed seed, so the same journal always shows the same interval) */
  function bootstrap(xs, B) { let a = 0x9e3779b9 ^ xs.length; const rnd = () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const n = xs.length, means = new Array(B); for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < n; i++) s += xs[Math.floor(rnd() * n)]; means[b] = s / n; }
    means.sort((p, q) => p - q); return [means[Math.floor(0.025 * (B - 1))], means[Math.ceil(0.975 * (B - 1))]]; }

  // Per-trade returns, in exit order. No annualisation or promotion from small samples.
  function performance(rs) {
    const n=rs.length, wins=rs.filter(x=>x>0), losses=rs.filter(x=>x<0);
    const sum=xs=>xs.reduce((a,b)=>a+b,0), total=sum(rs),mean=total/n;
    let equity=0,peak=0,dd=0;
    for(const x of rs){equity+=x;peak=Math.max(peak,equity);dd=Math.max(dd,peak-equity)}
    const sd=n>1?Math.sqrt(sum(rs.map(x=>(x-mean)**2))/(n-1)):0;
    return {n,wins:wins.length,winRate:n?r2(100*wins.length/n):null,totalR:r3(total),avgR:n?r3(mean):null,
      avgWinR:wins.length?r3(sum(wins)/wins.length):null,avgLossR:losses.length?r3(sum(losses)/losses.length):null,
      profitFactor:losses.length?r3(sum(wins)/-sum(losses)):null,maxDrawdownR:r3(dd),
      meanOverSd:sd?r3(mean/sd):null,sufficientForReview:n>=MIN_N};
  }
  // Frozen at the trigger. Exclude all positions that could have settled later,
  // rejected/unsized observations and earlier implementations of a strategy.
  function prior(entries,s,config) {
    const rows=entries.filter(e=>e.config===config && config && e.symbol===s.symbol &&
      e.horizon===s.horizon && e.strategy===s.strategy && e.side===s.side &&
      e.marketRegime===s.marketRegime && e.session===s.session && e.taken===true &&
      e.plan?.cost && fin(e.outcome?.r) && fin(e.outcome.exitT) && e.id!==s.id &&
      e.confirmedT<=e.recordedT && e.recordedT<e.outcome.exitT && e.outcome.exitT<s.confirmedT)
      .sort((a,b)=>a.outcome.exitT-b.outcome.exitT);
    const xs=rows.map(e=>e.outcome.r), {n,avgR}=performance(xs);
    if(n<MIN_N) return {n,avgR,supported:null};
    const [lo,hi]=bootstrap(xs,1000);
    return {n,avgR,lowerR:r3(lo),upperR:r3(hi),supported:lo>0?true:hi<0?false:null};
  }
  function create(storage) { const S = storage || defaultStorage();
    const snapshots=new WeakMap();
    const load = () => {
      const raw=S.get(KEY);
      const d=raw==null?{v:1,entries:[],pnlUsd:0,peakUsd:null,balanceUsd:null}:JSON.parse(raw);
      if(!d || !Array.isArray(d.entries) || !fin(d.pnlUsd) ||
         (d.peakUsd!=null && !fin(d.peakUsd)) || (d.balanceUsd!=null && !fin(d.balanceUsd)) ||
         (d.decisions!=null && !Array.isArray(d.decisions)) ||
         (d.revision!=null && !Number.isSafeInteger(d.revision)) ||
         d.entries.some(e=>!e || typeof e.id!=="string" || typeof e.taken!=="boolean" ||
           (e.outcome && !fin(e.outcome.r)))) throw Error("Invalid paper journal");
      snapshots.set(d,raw);
      return d;
    };
    const persist = (d,exposure=true) => {
      // Do not trim recent realized losses out of the daily budget under heavy logging.
      const latest=d.entries.reduce((t,e)=>Math.max(t,e.outcome?.exitT||0),0);
      while(d.entries.length>CAP){
        const i=d.entries.findIndex(e=>e.outcome && (!e.taken || e.outcome.exitT<latest-86400));
        if(i<0) break;
        d.entries.splice(i,1);
      }
      if(exposure) d.revision=(d.revision||0)+1;
      if(S.get(KEY)!==snapshots.get(d)) throw Error("Paper journal changed during update");
      const encoded=JSON.stringify(d);
      S.set(KEY,encoded);
      if(S.get(KEY)!==encoded) throw Error("Paper journal write failed");
      snapshots.set(d,encoded);
    };
    const mark = (d, bal) => { if (fin(bal) && bal > 0) d.balanceUsd = bal; if (fin(d.balanceUsd)) { const eq = d.balanceUsd + d.pnlUsd; if (!fin(d.peakUsd) || eq > d.peakUsd) d.peakUsd = eq; } };

    function record(setup, risk, meta) { meta = meta || {}; risk = risk || {};
      if (!setup || !setup.id || setup.status !== ST.ENTRY || !fin(setup.entry) || !fin(setup.stop) || !fin(setup.risk) || !(setup.risk > 0)) return null;
      const d = load(), now = fin(meta.now) ? meta.now : setup.confirmedT, taken = risk.ok === true, old = d.entries.find(e => e.id === setup.id);
      if(taken && meta.revision!=null && meta.revision!==(d.revision||0))
        throw Error("Exposure changed after sizing");
      if (old) return old; // Never retroactively fill a rejected signal.
      const plan=risk.plan || null;
      const dir = setup.dir > 0 || setup.side === "buy" ? 1 : -1, tf = setup.triggerTf, sec = TF_SEC[tf] || 60;
      const stopChart = fin(setup.stopChart) ? setup.stopChart : dir > 0 ? setup.stop : setup.stop - (setup.spread || 0), t1Chart = fin(setup.t1Chart) ? setup.t1Chart : dir > 0 ? setup.t1 : setup.t1 - (setup.spread || 0);
      const t2Chart = !setup.singleTarget && fin(setup.t2) ? (setup.t2Chart ?? (dir > 0 ? setup.t2 : setup.t2 - (setup.spread || 0))) : null;
      const firstFraction=taken && plan && t2Chart!=null ? riskMath.firstFraction(risk.lots) : t2Chart==null?1:.5;
      const feat = meta.features || {};
      const e = {id:setup.id, symbol:norm(meta.symbol || setup.id.split("|")[0]), horizon:setup.horizon, type:setup.type, side:dir > 0 ? "buy" : "sell", dir, trend:setup.withContext ? "with" : "counter",
        key:`${setup.horizon}|${setup.type}|${setup.withContext ? "with" : "counter"}`, engine:meta.engine || meta.version || null, config:meta.config || null,
        recordedT:now, confirmedT:setup.confirmedT, expiresT:setup.expiresT, triggerTf:tf, entry:plan?.entry ?? setup.entry, signalEntry:setup.entry, plan, firstFraction, stop:setup.stop, stopChart, t1:setup.t1, t1Chart, t2:t2Chart==null ? null : setup.t2, t2Chart,
        strategy:setup.strategy || setup.type, marketRegime:setup.marketRegime || null,
        signals:setup.reasonsFor || [], conflicts:setup.against || [], invalidIf:setup.invalidIf || [],
        entryDriftR:plan?r3(dir*(plan.entry-setup.entry)/plan.risk):null,
        risk:plan?.risk ?? setup.risk, spread:fin(setup.spread) ? setup.spread : 0, rr1:risk.netRR?.[0] ?? (fin(setup.rr1) ? setup.rr1 : null), session:setup.session || null,
        features:{er:fin(feat.er) ? r3(feat.er) : null, atrPct:fin(feat.atrPct) ? r2(feat.atrPct) : null, spreadR:setup.risk > 0 ? r3((fin(setup.spread) ? setup.spread : 0) / setup.risk) : null,
          strongTrigger:!!(feat.strongTrigger || setup.strongTrigger), newsLean:feat.newsLean || null, regime:feat.regime || setup.regime || null},
        taken, lots:taken ? risk.lots : null, lossUsd:taken ? risk.lossUsd : null, lossAtMinLotUsd:fin(risk.lossAtMinLotUsd) ? risk.lossAtMinLotUsd : null, blocks:(risk.blocks || []).map(b => b.code),
        paper:true, status:ST.ENTRY, history:[{status:ST.ENTRY, t:fin(setup.confirmedT) ? setup.confirmedT : now}], lastBarT:fin(setup.confirmedT) ? setup.confirmedT - sec : null, barsHeld:0, mae:0, mfe:0, t1Hit:null, outcome:null};
      d.entries.push(e); mark(d, meta.balanceUsd); persist(d); return e; }

    function observe(sym,o,now,config) {
      if(!o || !fin(now)) return;
      const d=load(), events=d.decisions ||= [], symbol=norm(sym);
      const codes=[...o.blocks || [],...o.risk?.blocks || []].map(b=>b.code);
      const event={symbol,horizon:o.horizon,id:o.id,decision:o.decision,strategy:o.strategy || null,
        regime:o.marketRegime || null,session:o.session || null,codes,config,
        alternatives:(o.runners||[]).map(a=>[a.strategy,a.side,a.reason]).slice(0,6)};
      const last=events.findLast(x=>x.symbol===symbol && x.horizon===o.horizon);
      if(last && JSON.stringify({...last,t:undefined})===JSON.stringify(event)) return;
      events.push({...event,t:now});
      if(events.length>CAP) events.splice(0,events.length-CAP);
      persist(d,false);
    }

    const result=(e,p)=>e.plan?riskMath.unitPnl(e.plan,p)/e.plan.lossPerStep:(e.dir*(p-e.entry)-e.spread)/e.risk;
    // Price excursion in risk units. With OHLC alone the path inside the exit
    // candle is unknown. Report bounds from prices known to precede settlement.
    function excursion(e,high,low) {
      const adv=e.dir>0 ? e.entry-low : high-e.entry, fav=e.dir>0 ? high-e.entry : e.entry-low;
      e.mae=r3(Math.max(e.mae || 0,adv/e.risk));
      e.mfe=r3(Math.max(e.mfe || 0,fav/e.risk));
    }
    function settle(d, e, reason, price, t) {
      if(e.plan) excursion(e,price,price);
      let r = !e.plan && reason === "stop" && !e.t1Hit && (e.dir > 0 ? price >= e.stopChart : price <= e.stopChart) ? -1 : result(e,price);
      if (e.t1Hit) { const w=e.firstFraction??.5; r = w * result(e,e.t1Chart) + (1-w) * r; }
      const usd = e.taken && fin(e.lossUsd) ? r2(r * e.lossUsd) : null;
      e.outcome = {reason, r:r3(r), r1:e.t1Hit ? e.t1Hit.r : r3(r), mae:r3(e.mae || 0), mfe:r3(e.mfe || 0), exitT:t, exitPrice:price, usd};
      e.status = ST.EXIT; e.history.push({status:ST.EXIT, t, reason}); if (usd != null) { d.pnlUsd = r2(d.pnlUsd + usd); mark(d); } }

    function closedBars(tf, read, bars) { const sec = TF_SEC[tf], now = read && fin(read.now) ? read.now : null; let src = null, raw = true;
      if (Array.isArray(bars)) { let gap = Infinity; for (let i = Math.max(1, bars.length - 50); i < bars.length; i++) gap = Math.min(gap, bars[i][0] - bars[i-1][0]); if (gap === sec || (bars.length === 1 && gap === Infinity)) src = bars; }   // a single bar has no spacing: taken as the trigger timeframe
      else if (bars && Array.isArray(bars[tf])) src = bars[tf];
      else if (!bars && read && read.tf && read.tf[tf] && Array.isArray(read.tf[tf].bars)) { src = read.tf[tf].bars; raw = false; }             // the engine keeps closed bars only
      if (!src || !src.length) return [];
      if (now != null) return src.filter(b => b[0] + sec <= now);
      return raw ? src.slice(0, -1) : src; }                                                                                              // without a clock the last raw bar may still be forming

    function update(symbol, read, bars) { const d = load(), sym = norm(symbol), changed = [], cache = {};
      for (const e of d.entries) { if (e.outcome || e.symbol !== sym || !TF_SEC[e.triggerTf] || !fin(e.confirmedT)) continue;
        const sec = TF_SEC[e.triggerTf], bs = cache[e.triggerTf] || (cache[e.triggerTf] = closedBars(e.triggerTf, read, bars)); let touched = false;
        const t2Chart = fin(e.t2Chart) ? e.t2Chart : fin(e.t2) ? (e.dir > 0 ? e.t2 : e.t2 - e.spread) : null;
        const hasT2 = fin(t2Chart) && e.dir * (t2Chart - e.t1Chart) > 0;
        for (const b of bs) { let [t, o, h, l, c] = b; if (t < e.confirmedT || t <= e.lastBarT) continue; touched = true;
          const before=e.plan?.observed;
          if(before?.t===t) {
            o=e.entry;
            if(h<=before.high) h=Math.max(o,c);
            if(l>=before.low) l=Math.min(o,c);
          }
          if (fin(e.expiresT) && t >= e.expiresT) { settle(d, e, "time", o, t); break; }                                                  // data gap past the time stop: out at the first price seen
          if(e.plan) e.excursionMode="observed lower bound";
          else excursion(e,h,l); // legacy journal convention
          if (!e.t1Hit) {
            if (e.dir > 0 ? o <= e.stopChart : o >= e.stopChart) { settle(d, e, "stop", o, t); break; }                                   // opened beyond the stop: filled at the open, worse than 1 R
            if (e.dir > 0 ? l <= e.stopChart : h >= e.stopChart) { settle(d, e, "stop", e.stopChart, t + sec); break; }                   // stop first when one bar touches both
            if (e.dir > 0 ? h >= e.t1Chart : l <= e.t1Chart) {
              if (!hasT2 || e.firstFraction===1) { settle(d, e, "target", e.t1Chart, t + sec); break; }
              e.t1Hit = {t:t + sec, price:e.t1Chart, r:r3(result(e,e.t1Chart))};
              e.history.push({status:ST.MANAGE, t:t + sec, reason:"t1"});
              if (e.dir > 0 ? h >= t2Chart : l <= t2Chart) { settle(d, e, "target2", t2Chart, t + sec); break; }
            }
          } else {
            const be = e.dir > 0 ? e.entry + e.spread : e.entry - e.spread;
            if (e.dir > 0 ? o <= be : o >= be) { settle(d, e, "breakeven", o, t); break; }
            if (e.dir > 0 ? l <= be : h >= be) { settle(d, e, "breakeven", be, t + sec); break; }
            if (e.dir > 0 ? h >= t2Chart : l <= t2Chart) { settle(d, e, "target2", t2Chart, t + sec); break; }
          }
          if(e.plan) excursion(e,h,l);
          if (fin(e.expiresT) && t + sec >= e.expiresT) { settle(d, e, "time", c, t + sec); break; }
          e.lastBarT = t; e.barsHeld++; if (e.status === ST.ENTRY) { e.status = ST.MANAGE; e.history.push({status:ST.MANAGE, t:t + sec}); } }
        if (touched) changed.push(e); }
      if (changed.length) persist(d); return changed; }

    const list = () => load().entries;

    function state(now, balanceUsd, opts) { const d = load();
      if (fin(balanceUsd) && balanceUsd > 0) {
        const {balanceUsd:bal,peakUsd}=d;
        mark(d,balanceUsd);
        if(bal!==d.balanceUsd || peakUsd!==d.peakUsd) persist(d);
      }
      const off = opts && fin(opts.dayOffsetSec) ? opts.dayOffsetSec : 0;
      const taken = d.entries.filter(e => e.taken), done = taken.filter(e => e.outcome); let today = 0, lastLossT = null;
      for (const e of done) { if (fin(now) && fin(e.outcome.usd) && day(e.outcome.exitT, off) === day(now, off)) today += e.outcome.usd; if (e.outcome.r < 0 && (lastLossT == null || e.outcome.exitT > lastLossT)) lastLossT = e.outcome.exitT; }
      if(taken.some(e=>e.outcome ? !fin(e.outcome.usd) || !fin(e.outcome.exitT) :
         !fin(e.lossUsd) || e.lossUsd<=0 || !e.symbol || ![1,-1].includes(e.dir)))
        throw Error("Incomplete exposure history");
      return {revision:d.revision||0,todayLossUsd:r2(Math.max(0, -today)), peakBalanceUsd:fin(d.peakUsd) ? d.peakUsd : null, equityUsd:fin(d.balanceUsd) ? r2(d.balanceUsd + d.pnlUsd) : null, paperPnlUsd:d.pnlUsd, lastLossT,
        open:taken.filter(e => !e.outcome).map(e => ({symbol:e.symbol, side:e.side, dir:e.dir, lossUsd:e.lossUsd, id:e.id})), ids:d.entries.map(e => e.id)}; }

    function stats(opts) { const out = {}, by = {}; for (const e of list()) { if (!e.outcome || (!e.taken && opts?.takenOnly!==false)) continue; (by[e.key] || (by[e.key] = [])).push(e.outcome.r); }
      for (const key of Object.keys(by).sort()) { const xs = by[key], n = xs.length, [horizon, type, trend] = key.split("|"), avg = xs.reduce((s, v) => s + v, 0) / n, ci = n >= MIN_N ? bootstrap(xs, 2000).map(r2) : null;
        out[key] = {key, horizon, type, trend, n, wins:xs.filter(v => v > 0).length, avgR:r2(avg), ci, ciMethod:ci ? "bootstrap" : null, note:ci ? `average ${r2(avg)} R, likely between ${ci[0]} and ${ci[1]} R` : "too few to say"}; }
      return out; }

    function breakdown(field, opts) { const out = {}, by = {};
      for (const e of list()) { if (!e.outcome || (!e.taken && opts?.takenOnly!==false)) continue;
        const val = [field].flat().map(k=>e[k] ?? e.features?.[k] ?? "unknown").join("|");
        (by[val] || (by[val] = [])).push(e); }
      for (const k of Object.keys(by).sort()) {
        const es=by[k].sort((a,b)=>a.outcome.exitT-b.outcome.exitT);
        const avg=key=>r3(es.reduce((s,e)=>s+(e.outcome[key]||0),0)/es.length);
        out[k]={key:k,...performance(es.map(e=>e.outcome.r)),avgMae:avg("mae"),avgMfe:avg("mfe")};
      }
      return out; }

    function compareBacktest(evidenceMap) { const out = {}, by = {};
      for (const e of list()) { if (!e.outcome || !e.taken) continue; const k = `${e.horizon}|${e.symbol}`; (by[k] || (by[k] = [])).push(e.outcome.r); }
      for (const k of Object.keys(by).sort()) { const xs = by[k], n = xs.length, avg = xs.reduce((s, v) => s + v, 0) / n;
        const ev = evidenceMap && evidenceMap[k]; if (!ev || !fin(ev.avgR) || list().some(e=>e.taken && e.horizon+"|"+e.symbol===k && (e.config??null)!==(ev.config??null))) continue;
        const sd = n > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - avg) * (v - avg), 0) / (n - 1)) : 0, se = n > 1 ? sd / Math.sqrt(n) : Infinity;
        const delta = r2(avg - ev.avgR), status = n < MIN_N ? "insufficient" : Math.abs(delta) <= 2 * se ? "aligned" : delta < 0 ? "worse" : "better";
        out[k] = {cell:k, liveN:n, liveAvgR:r2(avg), btAvgR:ev.avgR, deltaR:delta, se:fin(se) ? r2(se) : null, status}; }
      return out; }

    function exportText() { const es = list(), iso = t => fin(t) ? new Date(t * 1000).toISOString().replace(".000Z", "Z") : "", lines = ["Kairo paper journal (paper only, no real trades)", `entries: ${es.length}`, "",
        ["id", "engine", "config", "recorded", "side", "type", "trend", "entry", "stop", "target1", "taken", "lots", "status", "exit", "reason", "R", "mae", "mfe", "blocks", "strategy", "marketRegime", "session", "roundTripCost", "entryDriftR", "signals", "conflicts"].join("\t")];
      for (const e of es) lines.push([e.id, e.engine || "", e.config || "", iso(e.recordedT), e.side, e.type, e.trend, e.entry, e.stop, e.t1, e.taken ? "yes" : "no", e.lots == null ? "" : e.lots, e.status,
        e.outcome ? iso(e.outcome.exitT) : "", e.outcome ? e.outcome.reason : "", e.outcome ? e.outcome.r : "", e.outcome ? e.outcome.mae : "", e.outcome ? e.outcome.mfe : "", (e.blocks || []).join(","),e.strategy,e.marketRegime,e.session,e.plan?.cost.totalRoundTripCost,e.entryDriftR,e.signals?.join(" / "),e.conflicts?.join(" / ")].join("\t"));
      const st = stats(); lines.push("", "by horizon|type|trend"); for (const k in st) lines.push(`${k}\tn=${st[k].n}\twins=${st[k].wins}\taverage R=${st[k].avgR}\t${st[k].note}`);
      lines.push("", "Decision transitions (JSON lines)", ...(load().decisions || []).map(e=>JSON.stringify(e)));
      return lines.join("\n"); }

    const clear = () => {
      const d=load();
      Object.assign(d,{entries:[],decisions:[],pnlUsd:0,peakUsd:null,balanceUsd:null});
      persist(d);
    };
    return {record, observe, decisions:()=>load().decisions||[], update, list, state, stats, breakdown, compareBacktest, exportText, clear}; }

  return {KEY, CAP, MIN_N, STATUS:ST, create, bootstrap, performance, prior};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KJournal;
