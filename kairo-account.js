/* Read-only, ticket-denominated estimate. No storage, network, AI or KJournal access. */
"use strict";
const KAccount=(()=>{
  const R=typeof module!=="undefined"?require("./kairo-risk.js"):KRisk;
  const pos=x=>Number.isFinite(x)&&x>0, nonneg=x=>Number.isFinite(x)&&x>=0;
  const grid=(v,step)=>Number.isSafeInteger(Math.round(v/step)) && Math.abs(v/step-Math.round(v/step))<1e-6;
  const MAX_AGE=60;
  function assess(a) {
    const issues=[], block=text=>({issues:[text],executable:false,fits:false,lots:null});
    if(!a || !["USD","USC","NGN"].includes(a.currency) || !["standard","cent"].includes(a.unit))
      return block("Choose account currency and ticket lot type separately.");
    const rate=a.currency==="USD"?1:a.currency==="USC"?100:a.ngnPerUsd;
    if(!pos(rate)) return block("Provide a current NGN per USD conversion.");
    if(![a.balance,a.equity,a.riskPct,a.free,a.leverage].every(pos) || a.leverage<1 || a.riskPct>1 ||
       ![a.openRisk,a.dayLoss].every(nonneg))
      return block("Check balance, equity, margin, leverage and loss reserves. Risk must be above zero and at most 1%.");
    const capital=Math.min(a.balance,a.equity);
    const budget=Math.min(capital*a.riskPct/100,capital*.02-a.openRisk,capital*.03-a.dayLoss-a.openRisk);
    if(!(budget>0)) return block("No risk budget remains after open and daily loss reserves.");
    const {symbol,units,tick,minLot,step,maxLot,minGap,fee,slip,order,dir,bid,ask,stop,t1,t2}=a;
    if(typeof symbol!=="string" || !/^[A-Z]{6}$/.test(symbol) || !R.contract(symbol) || a.instrument!==symbol ||
       a.verified!==true || ![units,tick,minLot,step,maxLot].every(pos) || ![minGap,fee,slip].every(nonneg) ||
       minLot>maxLot || !grid(minLot,step) || !grid(maxLot,step))
      return block("Verify the exact symbol, linear contract, lot limits, distance, fees, slippage and permitted order in MT5.");
    if(![1,-1].includes(dir)||!["limit","stop","market"].includes(order)) return block("Unsupported order.");
    if(![a.now,a.asOf].every(pos) || a.now<a.asOf || a.now-a.asOf>MAX_AGE || !pos(bid) || !pos(ask) || ask<bid)
      return block("Refresh the execution account Bid and Ask. Quotes expire after 60 seconds.");
    const buy=dir>0, pending=order!=="market", current=buy?ask:bid, spread=ask-bid;
    const entry=pending?a.entry:current, targets=t2==null?[t1]:[t1,t2];
    if(![bid,ask,entry,stop,...targets].every(p=>pos(p)&&grid(p,tick))) return block("Enter positive prices on the verified tick grid.");
    const rule=R.orderRule(dir,order,entry,current,8);
    if(pending && (rule.gap<tick/2 || rule.gap+tick*1e-7<minGap)) return block("Wrong pending side or minimum distance breached. "+rule.text);
    const base=pending?entry:(buy?bid:ask);
    if(dir*(base-stop)<=0 || dir*(t1-entry)<=0 || (t2!=null && dir*(t2-t1)<=0) ||
       Math.min(dir*(base-stop),dir*(t1-base))+tick*1e-7<minGap)
      return block("Check stop, ordered targets and minimum broker distances.");
    // Market entry uses the actual side. Pending entry is already the order price.
    // Reserve adverse slippage on each fill and avoid charging a second spread.
    const distance=dir*(entry-stop), slipPrice=2*slip*tick;
    if(distance-spread+tick*1e-7<3*spread) issues.push("Stop room after spread is under three spreads.");
    const baseUsd=symbol.startsWith("USD"), fx=!["BTCUSD","XAUUSD"].includes(symbol);
    const cash=(priceChange,exit)=>priceChange*units*rate/(baseUsd?exit:1);
    const loss=cash(distance+slipPrice,stop)+fee;
    const profit=targets.map(x=>cash(dir*(x-entry)-slipPrice,x)-fee);
    const rr=profit.map(x=>x/loss);
    if(!(rr[0]>=1)) issues.push("First target below 1 R after costs.");
    // The simple formula is opt-in only, never inferred from the account name.
    const margin=a.marginMode==="forex" && fx ? units*(baseUsd?1:Math.max(entry,ask))*rate/a.leverage :
      a.marginMode==="specified"?a.marginPerLot:null;
    if(!pos(margin) || !pos(loss) || !rr.every(Number.isFinite)) return block("Verify margin per ticket lot or the simple FX margin formula.");
    const maxSteps=Math.floor(Math.min(budget/loss,a.free/margin,maxLot)/step+1e-9);
    if(!Number.isSafeInteger(maxSteps)) return block("Check volume scale.");
    const capacity=Number((maxSteps*step).toPrecision(13));
    if(minLot*loss>budget+1e-9) issues.push("Minimum volume exceeds risk budget.");
    if(minLot*margin>a.free+1e-9) issues.push("Insufficient free margin for minimum volume.");
    const amount=a.lots??capacity;
    if(!pos(amount) || !grid(amount,step) || amount<minLot || amount>maxLot) issues.push("Volume outside broker limits or step.");
    else {
      if(amount*loss>budget+1e-9) issues.push("Combined size exceeds risk budget.");
      if(amount*margin>a.free+1e-9) issues.push("Combined size exceeds free margin.");
    }
    const modeled=pos(amount) && grid(amount,step) && amount>=minLot && amount<=maxLot ? amount:null;
    if(modeled!=null && ![modeled*loss,modeled*loss/rate,modeled*margin,modeled*units,
      modeled*(cash(spread+slipPrice,stop)+fee),...profit.map(p=>p*modeled)].every(Number.isFinite))
      return block("Check contract and account units.");
    const fits=!issues.length && modeled!=null;
    return {executable:false,fits,issues,lots:fits?amount:null,modeled,entry,rule:rule.text,rr,budget,
      currency:a.currency,unit:a.unit,minRisk:loss*minLot,loss:modeled?amount*loss:null,
      lossUsd:modeled?amount*loss/rate:null,margin:modeled?amount*margin:null,
      profits:modeled?profit.map(p=>p*amount):[],units:modeled?units*amount:null,
      costs:modeled?amount*(cash(spread+slipPrice,stop)+fee):null};
  }
  return {assess,MAX_AGE};
})();
if(typeof module!=="undefined" && module.exports)module.exports=KAccount;
