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
    check(!faults.length,"runtime errors");
    document.title="RESULT"+JSON.stringify({w:innerWidth,scroll:document.documentElement.scrollWidth,chart:[cv.width,cv.height],symbols:symbols.length,modes,samples,faults});
  }catch(e){document.title="ERROR"+JSON.stringify([String(e),e.stack?.slice(0,400),faults])}
},1600);
