import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const E=require("../kairo-engine.js"), J=require("../kairo-journal.js"), R=require("../kairo-risk.js");
const now=1800000000, symbol="EURUSD";
function opportunity(horizon,type="pullback",dir=1,delta=.004) {
  const id=[symbol,horizon,type,dir,now].join("|"), side=dir>0?"buy":"sell";
  const marketRegime=type==="range"?"range":"trend";
  const entry=1.10,stop=entry-dir*.002,t1=entry+dir*delta;
  const setup={symbol,id,horizon,type,strategy:type,dir,side,marketRegime,status:E.STATUS.ENTRY,blocks:[],
    withContext:true,withSetup:true,strongTrigger:true,triggerKind:"BOS",triggerLevel:entry,
    session:"London",triggerTf:E.CFG.horizons[horizon].trg,confirmedT:now,expiresT:now+6000,
    entry,stop,stopChart:stop,t1,t1Chart:t1,t2:t1,t2Chart:t1,singleTarget:true,
    risk:.0021,riskChart:.002,spread:.0001};
  return {id,horizon,setup,status:setup.status,blocks:[],strategy:type,marketRegime};
}
const assess=s=>R.evaluate(s,{symbol,now,spreadKnown:true,dataAgeSec:0,settings:{balanceUsd:1000},journal:{}});
const read=(...rows)=>({spreadKnown:true,horizons:Object.fromEntries(rows.map(o=>[o.horizon,o]))});
test("compare all horizons and eligible strategies on one account snapshot before selecting one",()=>{
  const rows=Object.keys(E.CFG.horizons).map(h=>opportunity(h));
  const weak=opportunity("intraday","pullback",1,.010);
  weak.setup.strongTrigger=false;
  const winner=opportunity("intraday","breakout",1,.006);
  const blocked=opportunity("intraday","sweep",1,.012);
  rows[1].choices=[weak,blocked,winner];
  const seen=[], m=read(...rows);
  const selected=E.select(m,s=>{
    seen.push(s.id);
    return s.id===blocked.id?{...assess(s),ok:false,lots:null,blocks:[{code:"BROKER",text:"Insufficient margin"}]}:assess(s);
  });
  assert.equal(seen.length,6);
  assert.equal(m.auto,"intraday");
  assert.equal(selected.id,winner.id);
  assert.equal(selected.decision,"READY");
  assert.equal(Object.values(m.horizons).filter(o=>o.risk.ok).length,1);
  assert.match(selected.runners.find(x=>x.strategy==="sweep").reason,/margin/);
  assert.match(selected.runners.find(x=>x.strategy==="pullback").reason,/displacement/);
  assert.equal(m.horizons.scalp.risk.lots,null);
  const rechecked=E.select(m,assess);
  assert.equal(rechecked.id,blocked.id);
  assert.equal(m.horizons.intraday.runners.length,2);
});
test("opposition with comparable confirmation abstains despite payout difference",()=>{
  const m=read(opportunity("position"),opportunity("scalp","breakout",-1,.012));
  assert.equal(E.select(m,assess),null);
  for(const o of Object.values(m.horizons)){
    assert.equal(o.decision,"NO TRADE");
    assert.equal(o.risk.blocks.at(-1).code,"CONFLICT");
  }
});
test("an unconfirmed watch cannot reserve funds and outranks a blocked entry",()=>{
  const x=opportunity("swing","range",1,.00215);
  const w={horizon:"scalp",id:"watch",strategy:"sweep",status:E.STATUS.CONFIRM,blocks:[],
    candidate:{side:"sell"},next:"M1 close below swing"};
  const m=read(x,w);
  assert.equal(E.select(m,assess),null);
  assert.equal(m.auto,"scalp");
  assert.equal(w.decision,"WAIT");
  assert.equal(x.decision,"NO TRADE");
});
test("only matched, settled prior paper evidence may influence an otherwise valid choice",()=>{
  const a=opportunity("intraday"), b=opportunity("position","pullback",1,.006), s=a.setup;
  const config=E.CFG.id;
  const row={...s,id:"earlier",taken:true,plan:assess(s).plan,config,confirmedT:now-200,
    recordedT:now-190,outcome:{r:1,exitT:now-90}};
  const rows=[{config:"other"},{session:"Asia"},{marketRegime:"range"},{strategy:"range"},{symbol:"GBPUSD"},
    {side:"sell"},{taken:false},{outcome:{r:1,exitT:now}},{outcome:{r:-1,exitT:now+2}}].map(x=>({...row,...x}));
  const prior=x=>J.prior(rows,x,config);
  assert.equal(prior(s).n,0);
  for(let i=0;i<J.MIN_N;i++)rows.push({...row,id:"trade"+i,confirmedT:now-1000-i*300,recordedT:now-990-i*300,
    outcome:{r:i%3===0?.5:1,exitT:now-950-i*300}});
  assert.equal(J.prior(rows.slice(0,-1),s,config).supported,null);
  assert.equal(prior(s).supported,true);
  assert.equal(E.select(read(b,a),assess,prior).id,a.id);
  for(const e of rows)if(e.outcome)e.outcome.r=-1;
  assert.equal(E.select(read(a),assess,prior),null);
  assert.equal(a.risk.blocks[0].code,"HISTORY");
});
test("cost-only replay selects per horizon without fabricating lots or READY",()=>{
  const o=opportunity("swing"), bad=opportunity("swing","breakout",1,.00215);
  bad.choices=[{...bad},o];
  const m=read(bad);
  const selected=E.select(m,s=>({plan:R.economics(s,symbol,s.spread)}),null,{only:"swing",research:true});
  assert.equal(selected.id,o.id);
  assert.equal(selected.decision,"WAIT");
  assert.equal(selected.risk.lots,undefined);
});
