setTimeout(async()=>{
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const check=(cond,label)=>{if(!cond)throw Error(label)};
  try{
    voiceOn=false;
    check(data?.symbol==="BTCUSD","restore");
    const symbols=[...document.querySelectorAll("#board button")];
    check(symbols.length===9 && $("sym").options.length>=9,"board "+symbols.length);
    check(data.mtf && data.broker,"broker data missing");
    const target=symbols.find(b=>b.querySelector("b").textContent==="GBPUSD");
    target.click(); await wait(600);
    check(data.symbol==="GBPUSD" && data.mtf,"selection");
    const modes=[];
    for(const h of ["scalp","intraday","swing","position"]){
      const b=document.querySelector('#bias button[title="'+h+' read"]');
      check(b,h+" missing"); b.click(); await wait(80);
      check(hzNow()===h,h);modes.push(data.mtf.horizons[h].decision);
      if(h==="intraday" && data.feedT===1797878805){
        const view=card(h), text=view.textContent;
        check(view.querySelector(".gate.no")?.textContent.includes("1.27767") &&
          text.includes("NO TRADE") && text.includes("18:35 UTC") && text.includes("D1 down") &&
          !text.includes("with the trend") && !text.includes("Worst review bid"),"blocked GBPUSD entry");
      }
    }
    const samples={};
    for(const t of ["M1","M5","M15","H1","H4","D1"]){
      document.querySelector('#tabs button[data-tf="'+t+'"]').click();
      await wait(300);
      const pixels=c.getImageData(0,0,cv.width,cv.height).data;
      let n=0;
      for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]>90 && Math.abs(pixels[i]-pixels[i+1])>30)n++;
      check(tf===t && n>20 && geo?.k?.length>50,t+" candles "+n);
      samples[t]=n;
    }
    check(innerWidth>=document.documentElement.scrollWidth, "horizontal overflow");
    const m=data.mtf, before=Date.now();
    const original=JSON.stringify(m.horizons), quote=m.price, set=(id,v)=>{
      $(id).value=String(v);$(id).dispatchEvent(new Event("input",{bubbles:true}));
    };
    $("planner").open=true;
    const delayed=pickTab(hzNow());
    document.querySelector('#tabs button[data-tf="M5"]').click();
    delayed("On the daily,");
    await wait(1050);
    check(tf==="M5","narration overrode manual navigation");
    const colorCount=(a,b)=>{
      const y0=Math.round(geo.y(a)), y1=Math.round(geo.y(b));
      const px=c.getImageData(Math.ceil(geo.W*.55),Math.min(y0,y1),Math.floor(geo.W*.4),Math.max(1,Math.abs(y0-y1))).data;
      let red=0, green=0;
      for(let i=0;i<px.length;i+=4){
        if(px[i]>px[i+1]+34) red++;
        if(px[i+1]>px[i]+34) green++;
      }
      return {red,green};
    };
    for(const dir of [1,-1]){
      $(dir===1?"longView":"shortView").click();
      set("levelSize",.04);set("levelStop",(quote-dir*.002).toFixed(5));
      set("levelT1",(quote+dir*.004).toFixed(5));set("levelT2",(quote+dir*.006).toFixed(5));
      await wait(120);
      const a=oppFor("M5")?.position;
      check(a && a.targets.length===2 && dir*(a.entry-a.stop)>0,"position "+dir);
      check(Math.abs(a.entry-quote-(dir>0?m.spread:0))<1e-9,"entry quote "+dir);
      const risk=colorCount(a.entry,a.stop),reward=colorCount(a.entry,a.targets[1]);
      check(risk.red>risk.green && reward.green>reward.red,"position shading "+JSON.stringify({dir,risk,reward,prog,h:geo.H,dp:devicePixelRatio,a,range:[geo.lo,geo.hi]}));
      const summary=$("summary").textContent;
      check(summary.includes("0.04 lots") && summary.includes("risk $"),"cash risk");
      set("levelSize",.01);
      check(oppFor("M5").position.targets.length===1 && summary!==$("summary").textContent,"whole lot TP1");
      set("orderKind","limit");
      check($("terms").textContent.includes("belongs"),"pending side");
      set("levelEntry",(quote-dir*.0005).toFixed(5));
      check($("positionStats").textContent.includes("never guaranteed"),"pending threshold");
      set("levelSize",.02);
      const split=$("positionStats").textContent;
      check(split.includes("TP1 0.01 lots · TP2 0.01 lots") && split.includes("Observed Bid"),"combined exposure");
      set("levelStop",quote+dir*.003);
      check(oppFor("M5")===null,"invalid level clears study");
    }
    const settingsBefore=localStorage.getItem(KRisk.KEY);
    $("accountOpen").click();
    check($("accountPage").open && !$("ac_balance").value,"private estimate");
    for(const [name,v] of Object.entries({balance:10000,equity:10000,free:8000,riskPct:1,dayLoss:0,openRisk:0,
      leverage:100,units:1000,minLot:.01,maxLot:1000,step:.01,tick:.00001,fee:0,minGap:0,slip:0,marginMode:"forex",
      bid:1.24990,ask:1.25,stop:1.249,t1:1.252,t2:"",dir:1,order:"market"}))set("ac_"+name,v);
    $("accountNext").click();$("accountNext").click();$("accountVerified").click();
    check($("accountResult").textContent.includes("100.000 USC") && $("accountResult").textContent.includes("1.000 USD"),"cent estimate "+$("accountResult").textContent);
    check($("accountPage").scrollWidth<=$("accountPage").clientWidth,"account overflow");
    set("ac_currency","NGN");
    check(!$("ac_balance").value && !$("accountVerified").checked,"conversion reset");
    $("accountClose").click();
    check(localStorage.getItem(KRisk.KEY)===settingsBefore,"paper settings changed");
    check(JSON.stringify(m.horizons)===original,"study mutated a decision");
    check(document.documentElement.scrollWidth<=innerWidth,"planner horizontal overflow");
    $("signalView").click();$("planner").open=false;
    check(!planner.current(data,hzNow()).manual,"engine restore");
    data.feedT=Math.floor(before/1000);
    for(const hz of ["scalp","swing"])m.horizons[hz].decision="WAIT";
    Date.now=()=>before+151000;
    refreshExpiry();
    check(m.horizons.scalp.decision==="NO TRADE" && m.horizons.scalp.blocks[0].code==="STALE","expired scalp");
    check(m.horizons.swing.decision==="WAIT","preserved longer horizon");
    Date.now=()=>before+2701000;
    refreshExpiry();
    check(m.horizons.swing.decision==="NO TRADE" && !m.horizons.swing.setup,"expired swing");
    check(!faults.length,"runtime errors");
    document.title="RESULT"+JSON.stringify({w:innerWidth,scroll:document.documentElement.scrollWidth,positions:["long","short"],chart:[cv.width,cv.height],symbols:symbols.length,modes,samples,faults});
  }catch(e){document.title="ERROR"+JSON.stringify([String(e),e.stack?.slice(0,400),faults])}
},1600);
