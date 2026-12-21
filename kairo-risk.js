/* Kairo risk gate. Separate from the engine: it can only BLOCK a setup or size it DOWN.
   It never widens a stop, never rounds a size up to the minimum lot and never raises size after losses.
   Nothing here places a trade; the result is a paper size and a list of plain-English reasons.

   KRisk.evaluate(setup, state) is pure: the same inputs always give the same answer.
     setup = a KEngine setup (horizons[hz].setup): id, side, dir, horizon, entry, stop, stopChart, risk, riskChart, spread, status
     state = {settings, symbol, now, spread, spreadKnown, dataAgeSec, news:[{cur,t,name}],
              journal:{todayLossUsd, peakBalanceUsd, lastLossT, open:[{symbol, side, lossUsd}], ids:[...], equityUsd?}}
     dataAgeSec = seconds since the price feed last updated (not the age of the bar in progress).
   Sizing mirrors Risk_Engine/risk.py: floor to the 0.01 step; below 0.01 the setup is REJECTED. */
"use strict";
const KRisk = (() => {
  const KEY = "kairo_risk";
  const defaults = Object.freeze({balanceUsd:null, riskPct:1, dailyLossPct:3, maxDrawdownPct:20, cooldownMin:30, maxOpen:1, kill:false, dayOffsetHrs:0});
  /* the ceilings of config/risk_policy.json (1% a trade, 2% open in total, 3% a day, 20% drawdown halt). Settings on the device can only
     tighten them; loosening a limit is a deliberate change to that file, recorded in RESEARCH_STATUS.md, not a field in the app. */
  const CAP = Object.freeze({riskPct:1, dailyLossPct:3, maxDrawdownPct:20, maxOpen:2});
  /* dollars per 1.0 of price move at 0.01 lot: the same table as LOT in kairo-core.js */
  const LOT = Object.freeze({XAUUSD:1, BTCUSD:.01, EURUSD:1000, GBPUSD:1000, AUDUSD:1000, NZDUSD:1000});
  const GROUPS = [["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "XAUUSD"], ["USDCHF", "USDCAD", "USDJPY"]];
  const STALE = Object.freeze({scalp:150, intraday:480, swing:2700, position:2700});   // seconds; the same limits as KEngine.CFG.horizons[*].staleSec
  const MIN_LOT = 0.01, NEWS_SEC = 1800, MIN_STOP_SPREADS = 3;
  const fin = Number.isFinite, r2 = v => Math.round(v * 100) / 100;
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z].*$/, "");                // EURUSD.m -> EURUSD
  /* USDJPY, USDCAD, USDCHF pay in the other currency, converted at the current price */
  const usdPer = (sym, px) => { const s = norm(sym); return LOT[s] || (["USDJPY","USDCAD","USDCHF"].includes(s) && fin(px) && px > 0 ? 1000 / px : null); };
  // Paper assumptions shared with replay. One spread, two adverse fills, one round-turn fee.
  const COSTS = Object.freeze({slippageFracOfSpread:.25,commissionUsdPerLot:7});
  function contract(sym, digits) {
    const s = norm(sym);
    if (!usdPer(s,1)) return null;
    const fx=!["XAUUSD","BTCUSD"].includes(s), jpy=s.endsWith("JPY");
    const dp=digits ?? (fx?(jpy?3:5):2);
    if (!Number.isInteger(dp) || dp<0 || dp>10) return null;
    return {unitsPerLot:fx?100000:s==="XAUUSD"?100:1,point:10**(-dp),pip:fx?(jpy ? .01 : .0001):null,
      minLot:MIN_LOT,lotStep:MIN_LOT}; // tick size must be verified separately with the broker
  }
  function executionCost(sym,px,spread,assumptions={}) {
    const k=usdPer(sym,px), {slippageFracOfSpread:frac,commissionUsdPerLot:fee}={...COSTS,...assumptions};
    if(!k || !(px>0) || ![px,spread,frac,fee].every(x=>fin(x)&&x>=0)) throw Error("Invalid instrument, price or execution cost");
    const slipPerSide=spread*frac,commPrice=fee/(100*k);
    return {spread,slipPerSide,commPrice,totalRoundTripCost:spread+2*slipPerSide+commPrice};
  }
  function economics(s,sym,spread,assumptions,entry=s.entry) {
    const dir=s.dir, stop=s.stopChart ?? (dir===1?s.stop:s.stop-spread);
    const targets=[s.t1Chart ?? (dir===1?s.t1:s.t1-spread),s.t2Chart ?? (dir===1?s.t2:s.t2-spread)];
    const cost=executionCost(sym,entry,spread,assumptions);
    const chart=dir*(entry-stop),risk=chart+cost.totalRoundTripCost;
    const baseUSD=norm(sym).startsWith("USD");
    const plan={entry,chart,stop,targets,risk,cost,dir,baseUSD};
    plan.lossPerStep=-unitPnl(plan,stop);
    plan.rr=targets.map(p=>unitPnl(plan,p)/plan.lossPerStep);
    return plan;
  }
  // Per 0.01 lot in USD for USD-base pairs, in price units for USD-quoted pairs.
  function unitPnl({entry,cost,dir,baseUSD},exit) {
    const gross=dir*(exit-entry)-cost.spread-2*cost.slipPerSide;
    if(!baseUSD) return gross-cost.commPrice;
    const conversion=exit+(dir<0?cost.spread:0);
    return 1000*(gross/conversion-cost.commPrice/entry);
  }
  // Quantities are modeled in 0.01 lots. Close the odd step at TP1 rather
  // than leave a fractional runner. Unsized research uses equal weights.
  function firstFraction(lots) {
    if(lots==null) return .5;
    const n=Math.round(lots/MIN_LOT);
    return n>0?Math.ceil(n/2)/n:1;
  }
  function orderRule(dir,order,entry,current,digits) {
    const quote=dir>0?"Ask":"Bid",toward=order==="limit"?-dir:dir;
    const text=order==="market"?"Reference "+quote+" at observation. Execution may differ.":
      quote+(toward>0?" ≥ ":" ≤ ")+entry.toFixed(digits??5)+" is a trigger only. A fill is never guaranteed.";
    return {text,toward,gap:toward*(entry-current)};
  }
  // Inputs are order prices. Convert into the bid coordinates used by
  // economics() exactly once. A pending threshold is never a simulated fill.
  function study({symbol,dir,bid,spread,order="market",entry,stop,t1,t2,lots,digits,broker,costs,budgetUsd}) {
    const spec=contract(symbol,digits),issues=[];
    const empty=reason=>({issues:[reason],executable:false,plan:null});
    if(!spec || ![1,-1].includes(dir) || ![bid,spread].every(fin) || !(bid>0 && spread>=0))
      return empty("A supported contract and observed bid and spread are required");
    if(!["market","stop","limit"].includes(order)) return empty("Unsupported order type");
    const buy=dir===1, side=buy?"buy":"sell", quote=buy?"Ask":"Bid",ask=bid+spread;
    const current=buy?ask:bid,exitSpread=buy?0:spread, pending=order!=="market";
    if(!pending) entry=current;
    const targets=t2==null?[t1]:[t1,t2];
    if(![entry,stop,...targets].every(x=>fin(x) && x>0) || entry<=(buy?spread:0) || Math.min(stop,...targets)<=exitSpread)
      return empty("Enter positive order prices for entry, stop and target");
    const {text:rule,gap,toward}=orderRule(dir,order,entry,current,digits),closeQuote=buy?bid:ask;
    if(pending && gap<spec.point*.5) issues.push(side+" "+order+" belongs "+(toward>0?"above ":"below ")+quote);
    if(dir*(entry-stop)<=0 || dir*(t1-entry)<=0 || (t2!=null && dir*(t2-t1)<=0))
      return empty("Stop and ordered targets must be on opposite sides of entry");
    if(!pending && dir*(closeQuote-stop)<=0) issues.push("Stop already crossed on the exit quote");
    const onGrid=(n,step)=>Number.isSafeInteger(Math.round(n/step)) && Math.abs(n/step-Math.round(n/step))<1e-6;
    if(lots!=null && (!(fin(lots) && lots>=MIN_LOT) || !onGrid(lots,MIN_LOT)))
      return empty("The paper model requires whole 0.01 lot steps");
    const base=entry-(buy?spread:0);
    const plan=economics({dir,entry:base,stopChart:stop-exitSpread,t1Chart:t1-exitSpread,t2Chart:(t2??t1)-exitSpread},symbol,spread,costs);
    if(![plan.lossPerStep,...plan.rr].every(fin) || !(plan.lossPerStep>0)) return empty("Invalid price or risk");
    const weights=t2==null?1:firstFraction(lots);
    const dollars=lots==null?null:plan.lossPerStep*(plan.baseUSD?1:usdPer(symbol,base))*Math.round(lots/MIN_LOT);
    const rr=plan.rr.slice(0,targets.length), blended=weights*rr[0]+(1-weights)*(rr[1]??0);
    if(plan.chart<MIN_STOP_SPREADS*spread) issues.push("Stop inside three spreads");
    if(rr[0]<1) issues.push("First target below 1 R net");
    if(dollars!=null && fin(budgetUsd) && dollars>budgetUsd+1e-9) issues.push("Over paper risk budget");
    const b=broker||{},positive=x=>fin(x)&&x>0;
    if(![entry,stop,...targets].every(x=>onGrid(x,b.tickSize??spec.point))) issues.push("Level off the price grid");
    if(b.unitsPerLot!=null && b.unitsPerLot!==spec.unitsPerLot) return empty("Contract size differs from the supported model");
    if(positive(b.tickSize) && (b.tickSize<spec.point-1e-12 || !onGrid(b.tickSize,spec.point))) issues.push("Incompatible tick size");
    if(fin(b.stopsPoints) && b.stopsPoints>=0) {
      const min=b.stopsPoints*spec.point, origin=pending?entry:closeQuote;
      if(Math.min(pending?gap:Infinity,dir*(origin-stop),dir*(t1-origin))+1e-12<min) issues.push("Broker minimum distance breached");
    }
    if(lots!=null){
      if(lots<b.minLot || lots>b.maxLot || (positive(b.lotStep) && !onGrid(lots,b.lotStep))) issues.push("Broker lot limits breached");
      if(t2!=null && weights<1 && [weights,1-weights].some(w=>lots*w+1e-10<b.minLot || (positive(b.lotStep) && !onGrid(lots*w,b.lotStep))))
        issues.push("Broker cannot split this volume");
    }
    if(Array.isArray(b.allowed) && !b.allowed.includes(side+" "+order)) issues.push("Order type restricted");
    const margin=lots!=null && positive(b.marginPerLotUsd)?lots*b.marginPerLotUsd:null;
    if(margin!=null && margin>b.freeMarginUsd) issues.push("Insufficient free margin");
    const complete=[b.tickSize,b.minLot,b.lotStep,b.maxLot,b.unitsPerLot,b.marginPerLotUsd].every(positive)
      && b.minLot<=b.maxLot && fin(b.freeMarginUsd) && b.freeMarginUsd>=0 && Number.isInteger(b.stopsPoints) && b.stopsPoints>=0 && lots!=null;
    if(!complete) issues.push("Broker terms or margin unverified");
    const costUsd=lots==null?null:plan.cost.totalRoundTripCost*usdPer(symbol,base)*Math.round(lots/MIN_LOT);
    return {executable:false,issues,plan,rule,side,order,entry,stop,targets,lots,rr,blended,firstFraction:weights,
      riskUsd:dollars,profitUsd:dollars==null?null:dollars*blended,costUsd,marginUsd:margin,spec};
  }
  const groupOf = sym => { const s = norm(sym); return GROUPS.find(g => g.includes(s)) || null; };
  /* Net currency exposure for a 6-letter pair AAABBB: base is +dir, quote is -dir */
  function currencies(sym, dir) { const s = norm(sym), d = dir > 0 ? 1 : dir < 0 ? -1 : 0; if (!d || s.length < 6) return [];
    return [{cur:s.slice(0, 3), sign:d}, {cur:s.slice(3, 6), sign:-d}]; }
  function exposureClash(sym, dir, open) { const s = norm(sym), list = Array.isArray(open) ? open : [];
    const same = list.find(p => norm(p.symbol) === s); if (same) return {symbol:s, cur:null, same:true};
    const mine = currencies(s, dir); if (!mine.length) return null;
    for (const p of list) { const ps = norm(p.symbol), pd = p.dir > 0 || p.side === "buy" ? 1 : p.dir < 0 || p.side === "sell" ? -1 : 0;
      if (!pd) { const g = groupOf(s); if (g && g.includes(ps)) return {symbol:ps, cur:null, same:false}; continue; }
      for (const b of currencies(ps, pd)) { const hit = mine.find(m => m.cur === b.cur && m.sign === b.sign); if (hit) return {symbol:ps, cur:hit.cur, same:false}; } }
    return null; }
  const money = v => (Math.round(v * 100) / 100).toFixed(2);

  function clean(o) { o = o || {}; const d = defaults, pos = (v, def) => fin(Number(v)) && v !== null && v !== "" && Number(v) > 0 ? Number(v) : def;
    const off = fin(Number(o.dayOffsetHrs)) && o.dayOffsetHrs !== null && o.dayOffsetHrs !== "" ? Math.max(-12, Math.min(14, Number(o.dayOffsetHrs))) : d.dayOffsetHrs;
    return {balanceUsd:pos(o.balanceUsd, null), riskPct:Math.min(CAP.riskPct, pos(o.riskPct, d.riskPct)), dailyLossPct:Math.min(CAP.dailyLossPct, pos(o.dailyLossPct, d.dailyLossPct)), maxDrawdownPct:Math.min(CAP.maxDrawdownPct, pos(o.maxDrawdownPct, d.maxDrawdownPct)),
      cooldownMin:fin(Number(o.cooldownMin)) && o.cooldownMin !== null && o.cooldownMin !== "" && Number(o.cooldownMin) >= 0 ? Number(o.cooldownMin) : d.cooldownMin,
      maxOpen:Math.min(CAP.maxOpen, Math.max(1, Math.floor(pos(o.maxOpen, d.maxOpen)))), kill:o.kill === true, dayOffsetHrs:off}; }
  const store = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; } };
  let writeFailed=false;
  function settings() {
    const s=store();
    try {
      const raw=s?.getItem(KEY);
      const out=clean(raw==null?defaults:JSON.parse(raw));
      if(writeFailed || (!s && typeof window!=="undefined")) return {...out,kill:true,storageError:true};
      return out;
    } catch { return {...defaults,kill:true,storageError:true}; }
  }
  function save(obj) {
    const out=clean({...settings(),...obj}), s=store(), encoded=JSON.stringify(out);
    try {
      if(!s && typeof window!=="undefined") throw Error();
      if(s){ s.setItem(KEY,encoded); if(s.getItem(KEY)!==encoded) throw Error(); }
      writeFailed=false;
      return out;
    } catch { writeFailed=true; return {...out,kill:true,storageError:true}; }
  }

  function evaluate(setup, state) { state = state || {}; const st = clean(Object.assign({}, defaults, state.settings || {})), j = state.journal || {}, blocks = [], notes = [];
    const out = {ok:false, blocks, notes, lots:null, lossUsd:null, lossPct:null, lossAtMinLotUsd:null, lossAtMinLotPct:null, usdPerUnit:null};
    const block = (code, text) => blocks.push({code, text});
    if (!setup) { block("NO_SETUP", "there is no confirmed setup to size"); return out; }
    const sym = norm(state.symbol || String(setup.id || "").split("|")[0]), now = fin(state.now) ? state.now : null, dir = setup.dir > 0 || setup.side === "buy" ? 1 : -1;
    if ((j.todayLossUsd!=null && (!fin(j.todayLossUsd) || j.todayLossUsd<0)) ||
        (j.peakBalanceUsd!=null && (!fin(j.peakBalanceUsd) || j.peakBalanceUsd<=0)) ||
        (j.open!=null && (!Array.isArray(j.open) || j.open.some(p=>!p || !p.symbol ||
          (p.lossUsd!=null && (!fin(p.lossUsd) || p.lossUsd<=0)))))) {
      block("JOURNAL","paper exposure records are inconsistent");
      return out;
    }
    if (state.journal===null) block("JOURNAL","paper exposure records are unavailable");
    if (state.newsFresh===false) block("CALENDAR","a current economic calendar is unavailable");
    if (!STALE[setup.horizon] || (setup.symbol && norm(setup.symbol)!==sym) ||
        ![1,-1].includes(setup.dir) || setup.side!==(setup.dir===1?"buy":"sell")) block("IDENTITY","instrument, horizon or direction is inconsistent");
    const triggerSec={scalp:60,intraday:300,swing:3600,position:14400}[setup.horizon];
    if (!fin(setup.confirmedT) || !fin(setup.expiresT) || now<setup.confirmedT || now>=setup.expiresT ||
        now>=setup.confirmedT+triggerSec || (setup.ageBars!=null && setup.ageBars!==0))
      block("TIMING","the entry is outside the confirmation window");
    if (st.kill) block("KILL", "the kill switch is on, so nothing is allowed until you turn it off");
    if (setup.status !== "ENTRY CONFIRMED" || !setup.id || setup.blocks?.length) block("STATUS", `the engine does not show a confirmed entry here (${String(setup.status).toLowerCase()})`);
    /* data */
    const limit = STALE[setup.horizon] || STALE.scalp;
    if (!fin(state.dataAgeSec) || state.dataAgeSec<0) block("STALE", "I cannot tell how old the price data is");
    else if (state.dataAgeSec > limit) block("STALE", `the price data is ${Math.round(state.dataAgeSec / 60)} minutes old; the ${setup.horizon || "scalp"} read allows ${Math.round(limit / 60 * 10) / 10}`);
    if (now == null) block("CLOCK", "the current time is missing, so the time limits cannot be checked");
    const priceOk = [setup.entry,setup.stop,state.price ?? setup.entry].every(x=>fin(x)&&x>0);
    if (!priceOk) block("PRICE", "the price, entry or stop is not a real number");
    const spread=state.spread ?? setup.spread;
    if (state.spreadKnown!==true || !fin(spread) || spread<0) block("SPREAD_UNKNOWN","a current verified spread is required");
    const entry=state.price ?? setup.entry;
    const k=priceOk ? usdPer(sym,setup.stop) : null; out.usdPerUnit=k;
    let dist=null;
    if (priceOk && k && fin(spread) && spread>=0) {
      const plan=economics(setup,sym,spread,state.costs,entry);
      const {chart,stop,targets:[p1,p2],cost,rr}=plan;
      out.plan=plan;
      if (!(chart>0 && fin(stop) && stop>0 && dir*(setup.entry-setup.stop)>0 && fin(plan.risk))) block("STOP","invalid structural stop");
      const observed=state.forming;
      // The live quote must belong to the first candle after confirmation.
      // Keep the extrema already seen so the journal can exclude pre-observation moves.
      if(state.price!=null || observed!=null){
        if(!Array.isArray(observed) || observed[0]!==setup.confirmedT ||
           !(now-state.dataAgeSec>=setup.confirmedT) || ![observed[2],observed[3]].every(fin) ||
           observed[3]>entry || observed[2]<entry)
          block("SYNC","the current bid and trigger candle are not synchronized");
        else if(dir===1 ? observed[3]<=stop || observed[2]>=p1 : observed[2]>=stop || observed[3]<=p1)
          block("MISSED","a boundary was reached before paper observation");
        else plan.observed={t:observed[0],high:observed[2],low:observed[3]};
      }
      if (fin(setup.entryMax) && dir*(entry-setup.entryMax)>0) block("CHASE","price is past the entry limit");
      if (chart < MIN_STOP_SPREADS*spread) block("SPREAD","stop distance is under three spreads");
      if (![p1,p2].every(x=>fin(x)&&x>0) || dir*(p2-p1)<0 || !(rr[0]>0)) block("TARGET","invalid or uneconomic targets");
      if (fin(setup.riskChart) && rr[0]<1) block("NET_RR","the first target leaves less than 1 R after estimated costs");
      // Translate the price loss at the adverse exit. The commission is already denominated in USD.
      dist=plan.baseUSD?plan.lossPerStep/k:plan.risk;
      out.netRR=rr.map(r2);
    }
    /* news */
    if (now != null) for (const n of state.news || []) { if (!n || !fin(n.t) || !n.cur || !sym.includes(String(n.cur).toUpperCase()) || Math.abs(n.t - now) > NEWS_SEC) continue;
      const m = Math.round(Math.abs(n.t - now) / 60); block("NEWS", `big ${n.cur} news ${n.t > now ? "in " + Math.max(1, m) + " minutes" : m + " minutes ago"}${n.name ? ": " + n.name : ""}`); break; }
    /* money */
    const open=Array.isArray(j.open)?j.open:[];
    if (priceOk && !k) block("SYMBOL", `I do not know what one lot of ${sym || "this symbol"} is worth in dollars, so I cannot size it`);
    if (k && dist > 0) out.lossAtMinLotUsd = r2(k * dist);
    const bal = st.balanceUsd, equity = fin(j.equityUsd) && bal != null ? Math.min(j.equityUsd, bal) : bal;
    if (bal == null) block("NO_BALANCE", out.lossAtMinLotUsd != null ? `no account balance entered, so I cannot size this; at 0.01 lot the stop would cost about ${money(out.lossAtMinLotUsd)} dollars` : "no account balance entered, so I cannot size this");
    else if (!(equity>0) || (j.equityUsd!=null && !fin(j.equityUsd))) block("EQUITY","positive paper equity is required");
    else { if (out.lossAtMinLotUsd != null) out.lossAtMinLotPct = r2(100 * out.lossAtMinLotUsd / equity);
      const dayLimit = equity * st.dailyLossPct / 100, lostToday = fin(j.todayLossUsd) ? Math.max(0, j.todayLossUsd) : 0;
      if (lostToday >= dayLimit) block("DAILY_LOSS", `today's paper loss is ${money(lostToday)} dollars, at the daily limit of ${money(dayLimit)}; stop for today`);
      if (fin(j.peakBalanceUsd) && j.peakBalanceUsd > 0) { const dd = 100 * (j.peakBalanceUsd - (j.equityUsd ?? equity)) / j.peakBalanceUsd;
        if (dd >= st.maxDrawdownPct) block("DRAWDOWN", `the account is ${r2(dd)} percent below its peak; the limit is ${st.maxDrawdownPct}`); }
      if (k && dist > 0) { const reserved=open.reduce((sum,p)=>sum+(fin(p.lossUsd)&&p.lossUsd>0?p.lossUsd:equity*.01),0);
        const ddRoom=(j.equityUsd ?? equity)-(j.peakBalanceUsd ?? equity)*(1-st.maxDrawdownPct/100);
        const budget = Math.max(0,Math.min(equity*st.riskPct/100,Math.min(equity*.02,dayLimit-lostToday,ddRoom)-reserved));
        out.reservedUsd=r2(reserved); out.budgetUsd=r2(budget);
        if(!fin(budget) || budget<=0) block("PORTFOLIO","open risk or cumulative losses exhaust the available budget");          // only ever smaller, never larger
        const steps = Math.floor(budget / (dist * k)), lots = Math.round(steps) / 100;
        if (!Number.isSafeInteger(steps) || lots < MIN_LOT) block("MIN_LOT", `the smallest lot, 0.01, would risk ${money(k * dist)} dollars; the limit for this trade is ${money(budget)}, and I never round a size up`);
        else { out.lots = lots; out.lossUsd = r2(steps * k * dist); out.lossPct = r2(100 * out.lossUsd / equity); } } }
    // Optional supplied broker terms can only tighten the paper gate.
    if(state.broker && out.lots && out.plan) {
      const model=study({symbol:sym,dir,bid:entry,spread,lots:out.lots,costs:state.costs,broker:state.broker,
        stop:out.plan.stop+(dir<0?spread:0),t1:out.plan.targets[0]+(dir<0?spread:0),
        t2:setup.singleTarget?null:out.plan.targets[1]+(dir<0?spread:0)});
      for(const issue of model.issues) block("BROKER",issue);
      out.marginUsd=model.marginUsd;
    }
    /* behaviour */
    if (now != null && fin(j.lastLossT) && st.cooldownMin > 0) { const left = st.cooldownMin * 60 - (now - j.lastLossT);
      if (left > 0) block("COOLDOWN", `the last paper trade lost; wait ${Math.max(1, Math.ceil(left / 60))} more minutes before the next one`); }
    const clash = exposureClash(sym, dir, open);
    if (clash) block("CORRELATED", clash.same ? `there is already an open paper position on ${sym}` : clash.cur ? `there is already an open paper position on ${clash.symbol} with the same ${clash.cur} direction as ${sym}` : `there is already an open paper position on ${clash.symbol}, which moves with ${sym}`);
    else if (open.length >= st.maxOpen) block("MAX_OPEN", `${open.length} paper position${open.length === 1 ? " is" : "s are"} already open; the limit is ${st.maxOpen}`);
    if (setup.id && Array.isArray(j.ids) && j.ids.includes(setup.id)) block("DUPLICATE", "this exact setup has already been taken");
    out.ok = !blocks.length; if (!out.ok) { out.lots = null; out.lossUsd = null; out.lossPct = null; }
    return out; }

  return {KEY, defaults, COSTS, NEWS_SEC, contract, orderRule, study, firstFraction, economics, executionCost, unitPnl, LOT, GROUPS, STALE, MIN_LOT, settings, save, evaluate, usdPer, groupOf, currencies, exposureClash, norm};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KRisk;
