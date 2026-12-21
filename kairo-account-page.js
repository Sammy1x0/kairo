/* Private scenario. No account data is persisted or copied into the paper engine. */
const KAccountPage=(()=>{
  function create(snapshot){
    const $=id=>document.getElementById(id), dlg=$("accountPage"), out=$("accountResult");
    const input={}, panels=[], names=["Balance","Contract","Order"];
    let pin, timer, stamp, selected;
    const now=()=>Math.floor(Date.now()/1000);
    function field(parent,id,title,options){
      const label=document.createElement("label"), x=input[id]=document.createElement(options?"select":"input");
      label.textContent=title;
      if(options) for(const [v,s] of options) x.add(new Option(s,v));
      else { x.type="number"; x.step="any"; x.inputMode="decimal"; x.autocomplete="off"; }
      x.id="ac_"+id; label.append(x); parent.append(label);
    }
    const sets=[
      [["currency","Account currency",[["USC","USC · US cents"],["USD","USD · US dollars"],["NGN","NGN · naira"]]],
       ["ngnPerUsd","NGN per USD"],["balance","Balance"],["equity","Equity"],["free","Free margin"],
       ["riskPct","Risk % · max 1"],["openRisk","Open + pending risk"],["dayLoss","Loss today"],["leverage","Leverage · 1 to"]],
      [["unit","Ticket size",[["cent","Cent lots"],["standard","Standard lots"]]],
       ["units","Underlying units / lot"],["tick","Price tick"],["minLot","Minimum lots"],["step","Lot increment"],
       ["maxLot","Maximum lots"],["minGap","Min. distance in price"],["fee","Round-trip fees / lot"],["slip","Slip ticks per fill"],
       ["marginMode","Margin rule",[["specified","Broker amount"],["forex","Simple FX only"]]],["marginPerLot","Margin / lot"]],
      [["dir","Direction",[[1,"Buy"],[-1,"Sell"]]],["order","Type",[["market","Market"],["limit","Limit"],["stop","Stop"]]],
       ["entry","Pending price"],["stop","Stop loss"],["t1","Target 1"],["t2","Target 2 · optional"],["lots","Total lots · optional"],
       ["bid","Execution Bid"],["ask","Execution Ask"]]
    ];
    const help=[
      "Use your account display units for every cash field. Enter zero for no open risk or losses. These details stay in this tab until cleared or reloaded.",
      "Check MT5 Specification for this symbol and account. Use the economic units in ONE ticket lot. Never infer them from USC. Enter round-trip fees and margin in account units. Use broker margin if leverage is tiered or variable.",
      "Use current quotes from the execution account. Enter TP in exit prices. Blank volume estimates a ceiling. Include all tickets for this idea once and reserve other exposures under Balance."
    ];
    for(const [i,fields] of sets.entries()){
      const panel=document.createElement("section"), note=document.createElement("p"), grid=document.createElement("div");
      note.className="note";note.textContent=help[i];grid.className="accountGrid";
      for(const args of fields)field(grid,...args);
      panel.append(note,grid);panels.push(panel);$("accountFields").append(panel);
      const btn=document.createElement("button");btn.className="ghost";btn.textContent=names[i];btn.onclick=()=>show(i);
      $("accountNav").append(btn);
    }
    const value=k=>input[k].tagName==="SELECT"?input[k].value:input[k].value===""?null:input[k].valueAsNumber;
    const verified=$("accountVerified");
    const clearQuote=()=>{stamp=null; verified.checked=false; input.bid.value=input.ask.value="";};
    function show(i) {
      selected=i;
      panels.forEach((p,j)=>{p.hidden=i!==j;$("accountNav").children[j].setAttribute("aria-pressed",String(i===j));});
      $("accountNext").hidden=i===2;
      $("accountTerms").hidden=i!==2;
      $("accountNext").textContent="Next · "+names[i+1];
      dlg.scrollTop=0;
    }
    function refresh(){
      input.ngnPerUsd.parentElement.hidden=value("currency")!=="NGN";
      input.marginPerLot.parentElement.hidden=value("marginMode")!=="specified";
      input.entry.parentElement.hidden=value("order")==="market";
      const cur=value("currency"), money=x=>x.toFixed(cur==="USC"?3:2)+" "+cur;
      $("accountUnit").textContent="Cash in "+cur+" · "+value("unit")+" lots · independent estimate";
      out.className="";
      if(stamp!=null && (now()<stamp || now()-stamp>KAccount.MAX_AGE)){
        clearQuote();out.textContent="Quote expired. Re-enter both prices and verify terms.";return;
      }
      if(!verified.checked){out.textContent="Unverified · complete all three sections and confirm broker terms.";return;}
      const a=Object.fromEntries(Object.keys(input).map(k=>[k,value(k)]));
      const live=snapshot();
      if(live?.symbol!==pin.symbol || live?.hz!==pin.hz || live?.id!==pin.id || live?.decision!==pin.decision){
        out.textContent="Market read changed. Close and reopen this study.";return;
      }
      const v=KAccount.assess({...a,dir:Number(a.dir),now:now(),asOf:stamp,symbol:live.symbol,instrument:pin.symbol,verified:true});
      const lines=[v.fits?"Fits entered limits only · no approval":"Blocked estimate",...v.issues];
      if(v.budget!=null) lines.push("Budget "+money(v.budget)+" · minimum risk "+money(v.minRisk));
      if(v.modeled!=null){
        lines.push((a.lots==null?"Modeled ceiling ":"Combined ")+v.modeled+" "+v.unit+" lots · "+Number(v.units.toPrecision(9))+" units",
          "Stop risk "+money(v.loss)+(cur!=="USD"?" · "+v.lossUsd.toFixed(3)+" USD":""),
          "Margin "+money(v.margin)+" · costs included "+money(v.costs),
          ...v.profits.map((p,i)=>"Full exit at TP"+(i+1)+" · "+money(p)+" · "+v.rr[i].toFixed(2)+" R"));
      }
      if(v.rule)lines.push(v.rule);
      out.textContent=lines.join("\n");
    }
    function reset(){
      for(const x of Object.values(input)) if(x.tagName==="INPUT")x.value="";else x.selectedIndex=0;
      clearQuote();
    }
    dlg.oninput=e=>{
      if(e.target!==verified){
        verified.checked=false;
        if([input.bid,input.ask].includes(e.target) && stamp==null)stamp=now();
        if([input.currency,input.unit].includes(e.target)){
          for(const [k,x] of Object.entries(input))if(x.tagName==="INPUT" && !["stop","entry","t1","t2"].includes(k))x.value="";
          input.marginMode.selectedIndex=0; clearQuote();
        }
      }
      refresh();
    };
    $("accountNext").onclick=()=>show(selected+1);
    $("accountClose").onclick=()=>dlg.close();
    $("accountClear").onclick=()=>{reset();show(0);refresh()};
    dlg.onclose=()=>{clearInterval(timer);clearQuote();out.textContent="";};
    return ()=>{
      const v=snapshot();if(!v)return;
      if(pin?.symbol!==v.symbol)reset();
      pin=v;clearQuote();
      input.dir.value=v.dir||1;input.order.value=v.order||"market";
      for(const k of ["entry","stop","t1","t2"])input[k].value=Number.isFinite(v[k])?v[k].toFixed(v.digits):"";
      input.lots.value="";
      $("accountMarket").textContent=v.symbol+" · "+v.hz+" · "+v.decision+" at open. "+(v.manual?"Manual chart levels.":"Frozen reference levels.")+" This study never overrides Kairo or sends orders.";
      show(0);refresh();dlg.showModal();
      timer=setInterval(()=>{if(verified.checked)refresh()},1000);
    };
  }
  return {create};
})();
