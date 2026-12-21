// Offline only. Use a pinned feed commit for reproducibility, never the system clock.
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import {TF_SEC,verifyNoLookahead,walkForwardSplit,walkForwardFolds} from "./replay.mjs";
const require=createRequire(import.meta.url);
const ref=execFileSync("git",["rev-parse","--verify","--end-of-options",(process.argv[2]||"origin/feed")+"^{commit}"],{encoding:"utf8"}).trim();
const fixtures={};
for(const name of ["mt5.json","fast.json","live.json"])
  fixtures[name]=execFileSync("git",["show",ref+":"+name],{encoding:"utf8",maxBuffer:8*1024*1024});
const live=JSON.parse(fixtures["live.json"]);
Date.now=()=>live.t*1000;
globalThis.location={hostname:"localhost",search:"?feed=1"};
globalThis.fetch=async url=>{
  const name=new URL(url).pathname.split("/").at(-1);
  assert.ok(Object.hasOwn(fixtures,name),"unexpected provider");
  return new Response(fixtures[name]);
};
globalThis.Kairo=require("../kairo-core.js");
globalThis.KEngine=require("../kairo-engine.js");
globalThis.KNews=require("../kairo-news.js");
const D=require("../kairo-data.js");
const symbols=Object.keys(live.symbols);
const rows=await D.board();
assert.ok(symbols.length>1);
assert.deepEqual(rows.map(r=>r.symbol).sort(),[...symbols].sort());
const sample={};
for(const symbol of symbols){
  const d=await D.read(symbol);
  assert.equal(d.feedT,live.t);
  assert.equal(d.price,live.symbols[symbol].bid);
  assert.ok(d.mtf,d.engineError);
  if(ref.startsWith("926d52b7") && symbol==="USDCAD"){
    const {tf,horizons:{scalp}}=d.mtf;
    assert.equal(tf.M15.trend,"bull");
    assert.equal(tf.M15.structure.internal.trend,"bear");
    assert.equal(tf.M5.structure.internal.lastBreak.level,1.44147);
    assert.equal(tf.M1.trend,"bear");
    assert.equal(scalp.blocks[0].code,"LOCAL");
    assert.equal(scalp.decision,"NO TRADE");
    assert.ok(scalp.alternatives.some(a=>a.type==="sweep" && a.side==="buy" && a.code==="LOCAL"));
    assert.ok(!scalp.candidate);
    console.log(JSON.stringify({symbol,bid:d.price,decision:scalp.decision,reason:scalp.blocks[0].text}));
  }
  // One historical M5 close, observed as it happened and after two and three further closes.
  const age=({"9c16e001":0,"380eab8e":2,"8912d0db":3})[ref.slice(0,8)];
  if(symbol==="GBPUSD" && age!=null) {
    const o=d.mtf.horizons.intraday, s=o.setup;
    assert.equal(s.side,"buy");
    assert.equal(s.type,"range");
    assert.equal(s.triggerLevel,1.27762);
    assert.equal(s.entry,1.27773);
    assert.equal(s.confirmedT,1797878100);
    assert.equal(s.ageBars,age);
    assert.equal(o.decision,"NO TRADE");
    assert.ok(o.blocks.some(b=>b.code==="OBSTACLE" && b.text.includes("1.27767 to 1.27791")));
    assert.ok(o.blocks.some(b=>b.code==="RR" && b.text.includes("1.27801")));
    assert.equal(Number(s.t1Chart.toFixed(5)),1.27801);
    console.log(JSON.stringify({symbol,age,decision:o.decision,blocks:o.blocks.map(b=>b.code)}));
  }
  sample[symbol]={};
  for(const [tf,seconds] of Object.entries(TF_SEC)){
    assert.ok(d.candles[tf]?.length>50,symbol+" "+tf);
    assert.ok(Number.isFinite(d.mtf.tf[tf]?.atrLast),symbol+" "+tf+" ATR");
    assert.ok(Array.isArray(KEngine.overlay(d.mtf,tf).swings));
    // Exclude the final (forming) row even when the venue is closed.
    sample[symbol][tf]=d.frames[tf].slice(0,-1).filter(b=>b[0]+seconds<=live.t);
  }
}
console.log(JSON.stringify({ref,at:live.t,symbols:symbols.length,framesPerSymbol:Object.keys(TF_SEC).length,
  splitOrder:["inSample","outOfSample","holdout"],config:KEngine.CFG.id,
  limitations:"Frozen broker snapshot, modeled execution costs, no archived event calendar or portfolio simulation"}));
if(process.argv[3]!=="--verify-only") for(const symbol of process.argv.length>3?process.argv.slice(3):["EURUSD","GBPUSD","BTCUSD"]){
  const frames=sample[symbol];
  for(const [horizon,H] of Object.entries(KEngine.CFG.horizons)){
    const bars=frames[H.trg], opts={frames,symbol,horizon};
    assert.ok(verifyNoLookahead(symbol,frames,bars[Math.floor(.7*bars.length)][0],horizon).ok);
    const {inSample,outOfSample,holdout,trades}=walkForwardSplit(opts);
    const windows=[inSample,outOfSample,holdout], folds=walkForwardFolds(opts);
    const cuts=[-Infinity,bars[Math.floor(bars.length*.6)][0],bars[Math.floor(bars.length*.8)][0],Infinity];
    const achievedR=[trades.inSample,trades.outOfSample,trades.holdout].map((ts,i)=>{
      const lo=cuts[i],hi=cuts[i+1];
      assert.equal(ts.length,windows[i].n);
      for(const t of ts) {
        assert.ok(t.entryT>lo && t.exitT>=t.entryT && t.exitT<=hi,"split leakage");
        assert.ok(Number.isFinite(t.r) && t.costTotal>0,"missing R or modeled costs");
      }
      return ts.map(t=>t.r);
    });
    const totals={};
    for(const w of windows) for(const [code,n] of Object.entries(w.audit.rejected))
      totals[code]=(totals[code]||0)+n;
    console.log(JSON.stringify({symbol,horizon,bars:bars.length,evaluated:windows.map(w=>w.audit.evaluated),
      settled:windows.map(w=>w.n),avgR:windows.map(w=>w.avgR),censored:windows.map(w=>w.audit.censored),
      missingIntervals:windows.map(w=>w.audit.missingIntervals),foldN:folds.map(w=>w.n),foldAvgR:folds.map(w=>w.avgR),
      blocks:totals,achievedR,performance:windows.map(({audit,...metrics})=>metrics)}));
  }
}
