/* Local chart annotation only. No order submission, storage or engine mutations. */
const KPosition = (() => {
  "use strict";
  const $=id=>document.getElementById(id), val=id=>$(id).value===""?null:$(id).valueAsNumber;
  const brokerFields={unitsPerLot:"Units / lot",tickSize:"Tick size",stopsPoints:"Min. points",minLot:"Min. lots",
    maxLot:"Max. lots",lotStep:"Lot step",freeMarginUsd:"Free USD",marginPerLotUsd:"Margin USD / lot"};
  function create(draw) {
    const buttons=["signalView","longView","shortView"],fields=Object.keys(brokerFields);
    let d,hz,tf,manual=0,overlay=null;
    for(const key of fields){
      const label=document.createElement("label"), input=document.createElement("input");
      label.textContent=brokerFields[key]; input.type="number"; input.step="any"; input.min="0";
      input.id="term_"+key; input.inputMode="decimal"; label.append(input); $("brokerFields").append(label);
    }
    const source=()=>{
      const o=d.mtf.horizons[hz],p=o.paper;
      return p?.taken && !p.outcome?p:o.setup;
    };
    const number=x=>Number.isFinite(x)?x.toFixed(d.digits):"";
    function select(dir) {
      manual=dir;
      if(dir){
        const s=source(), copy=s?.dir===dir?s:null;
        $("orderKind").value="market";
        $("levelStop").value=number(copy?.stop);
        $("levelT1").value=number(copy?.t1);
        $("levelT2").value=copy?.singleTarget?"":number(copy?.t2);
        $("levelSize").value=copy?.lots??(copy?d.mtf.horizons[hz].risk?.lots:null)??"";
      }
      update(); draw();
    }
    function update(){
      overlay=null;
      const m=d?.mtf,o=m?.horizons[hz];
      $("planner").hidden=!o || !!d.viewOnly?.[tf];
      if($("planner").hidden) return;
      const s=source(),p=s?.taken?s:null, live=p?.plan || o.risk?.plan;
      const state=p?"Open paper position":o.decision;
      $("manualLevels").hidden=!manual;
      for(const [i,id] of buttons.entries()) $(id).setAttribute("aria-pressed",String([0,1,-1][i]===manual));
      $("positionStats").textContent="";
      $("terms").textContent="";
      $("summary").textContent=manual?(manual>0?"Long":"Short")+" study · no order":state+" · paper only";
      if(!manual && !s) {
        $("positionStats").textContent=[o.plan,o.cancel,o.blocks[0]?.text,"Choose Long or Short to test your own prices. This cannot change the engine decision."].filter(Boolean).join("\n");
        return;
      }
      if(!m.spreadKnown && !p?.plan) {
        $("terms").textContent="No observed bid/ask spread. Pricing unavailable.";return;
      }
      const dir=manual||s.dir, spread=manual?m.spread:(live?.cost.spread??s.spread);
      const bid=manual?m.price:(live?.entry??s.entry);
      const order=manual?$("orderKind").value:"market";
      if(manual){
        $("levelEntry").disabled=order==="market";
        if(order==="market") $("levelEntry").value=number(bid+(dir>0?spread:0));
      }
      const input=manual?{
        entry:val("levelEntry"),stop:val("levelStop"),t1:val("levelT1"),t2:val("levelT2"),
        lots:val("levelSize"),broker:Object.fromEntries(fields.map(k=>[k,val("term_"+k)]))
      }:{stop:s.stop,t1:s.t1,t2:s.singleTarget?null:s.t2,lots:p?.lots??o.risk?.lots};
      const v=KRisk.study({symbol:d.symbol,dir,digits:d.digits,order,bid,spread,...input,budgetUsd:o.risk?.budgetUsd});
      const notes=[...v.issues];
      if(manual) notes.push("Independent paper study. Levels are order prices. Changes never edit a signal, submit an order or alter a recorded stop.");
      if(!v.plan){ $("terms").textContent=notes.join(" · ");return; }
      const r=n=>n.toFixed(2)+"R", cash=x=>"$"+x.toFixed(2);
      const split=v.targets.length===2, activeSecond=split && v.firstFraction<1;
      const message=[v.side.toUpperCase()+" "+order+" · "+(dir>0?"Ask":"Bid")+" "+number(v.entry)+" · SL "+number(v.stop)+
        " · TP1 "+number(v.targets[0])+" ("+r(v.rr[0])+")"+(split?" · TP2 "+number(v.targets[1])+" ("+r(v.rr[1])+")":"")];
      const summary=[manual?(dir>0?"Long study":"Short study"):state+" · "+v.side,r(v.blended)+" net"];
      if(v.riskUsd!=null){
        summary.push(v.lots+" lots","risk "+cash(v.riskUsd),"reward "+cash(v.profitUsd));
        message.push("Estimated round trip "+cash(v.costUsd)+(v.marginUsd!=null?" · margin "+cash(v.marginUsd):"")+
          (activeSecond?" · "+Math.round(v.firstFraction*100)+"% at TP1, remainder at TP2":split?" · full exit at TP1, TP2 reference only":" · full exit at TP1"));
      } else message.push("Cash amounts require a valid paper size. No size assigned.");
      $("summary").textContent=summary.join(" · ");
      message.push("Spread "+number(spread)+" + ¼ spread slippage per side + $7 per lot round trip · "+v.spec.unitsPerLot+" units/lot");
      if(manual) {
        message.push("Observed Bid "+number(bid)+" · Ask "+number(bid+spread)+". "+v.rule+" Stop and targets use "+(dir>0?"Bid":"Ask")+".");
        const st=KRisk.settings();
        if(st.balanceUsd==null) notes.push("Paper balance unavailable");
        else if(v.riskUsd>st.balanceUsd*st.riskPct/100) notes.push("Exceeds configured risk per trade");
        message.push("Combine all tickets with the same entry and stop. Kairo cannot see MT5 orders.");
        if(activeSecond && v.lots!=null) message.push("TP1 "+(v.lots*v.firstFraction).toFixed(2)+" lots · TP2 "+
          (v.lots*(1-v.firstFraction)).toFixed(2)+" lots. Separate tickets can fill independently.");
        const path=KEngine.obstacles([m.tf[o.tfs.setup],m.tf[o.tfs.context]],dir,v.plan.entry);
        const inside=path.find(x=>x.inside);
        const first=path.filter(x=>!x.inside && dir*(x.p-v.plan.targets[0])<0).sort((a,b)=>dir*(a.p-b.p))[0];
        if(inside) notes.push("Entry inside "+inside.name+" "+number(inside.lo)+"–"+number(inside.hi));
        if(first) notes.push("Before TP1 · "+first.name+" at "+number(first.p));
        notes.push("Engine "+o.decision+" · no confirmation or portfolio approval for manual levels");
      } else {
        message.push([s.strategy||s.type, ...(s.invalidIf||[])].join(" · "));
        if(!Object.values(o.tfs).includes(tf)) notes.push("Select "+o.tfs.setup+" to see the position");
        if(p?.t1Hit) notes.push("TP1 reached. Original risk shown. Remaining stop adjusted to entry before fees.");
        else if(!p) notes.push(...o.blocks.map(x=>x.text),...(o.risk?.blocks||[]).map(x=>x.text));
      }
      $("positionStats").textContent=message.join("\n");
      $("terms").textContent=notes.join(" · ");
      const position={entry:v.entry,stop:v.stop,targets:activeSecond?v.targets:[v.targets[0]]};
      if(!manual && p?.t1Hit) position.stop=v.entry;
      const lines=[{price:position.entry,label:dir>0?"LONG ASK":"SHORT BID",col:"#5ee7ff"},
        {price:position.stop,label:!manual && p?.t1Hit?"ADJ SL":"SL",col:"#ff5d73"},
        ...v.targets.map((price,i)=>({price,label:i?(activeSecond?"TP2":"REF"):"TP1",col:"#3ddc97"}))];
      overlay={position,lines,dim:!manual && !p && o.decision!=="READY"};
    }
    buttons.forEach((id,i)=>$(id).onclick=()=>select([0,1,-1][i]));
    $("manualLevels").oninput=()=>{update();draw()};
    return {
      sync(data,h,t){
        if(d?.symbol!==data?.symbol || hz!==h || !data?.mtf){
          manual=0; for(const k of fields) $("term_"+k).value="";
        }
        d=data;hz=h;tf=t;update();
      },
      current(data,h){return data===d && hz===h?{manual,overlay}:null}
    };
  }
  return {create};
})();
