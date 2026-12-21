import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {computeCostPrice, summarizeTrades, walkForwardFolds, runReplay} from "../backtest/replay.mjs";
const require=createRequire(import.meta.url), R=require("../kairo-risk.js"), J=require("../kairo-journal.js");
const s={id:"EURUSD|buy|1000",symbol:"EURUSD",horizon:"intraday",status:"ENTRY CONFIRMED",
  confirmedT:1000,expiresT:5000,type:"pullback",marketRegime:"trend",triggerTf:"M5",dir:1,side:"buy",
  entry:1.1,stop:1.098,stopChart:1.098,t1:1.104,t1Chart:1.104,t2:1.108,t2Chart:1.108,
  spread:.0001,risk:.0021,riskChart:.002};
const st={symbol:s.symbol,now:1000,spreadKnown:true,dataAgeSec:0,settings:{balanceUsd:1000,maxOpen:2}};
const gate=(state={},setup={})=>R.evaluate({...s,...setup},{...st,...state});

test("paper execution pays two slips, one spread and one round trip commission",()=>{
  const g=gate();
  assert.ok(g.ok);
  assert.deepEqual(g.plan.cost,computeCostPrice("EURUSD",1.1,.0001,1000));
  assert.ok(Math.abs(g.plan.risk-.00222)<1e-10);
  assert.deepEqual([g.lots,g.lossUsd,g.netRR[0]],[.04,8.88,1.7]);
  assert.equal(R.contract("EURUSD.m").pip,.0001);
  assert.equal(R.contract("USDJPY").pip,.01);
  assert.equal(R.contract("BTCUSD").unitsPerLot,1);
  assert.equal(R.contract("USDXXX"),null);
  const plan=R.economics({...s,entry:150,stopChart:149,t1Chart:152,t2Chart:154},"USDJPY",.01);
  assert.ok(Math.abs(plan.lossPerStep-(1.015*1000/149+.07))<1e-9);
});

test("risk reserves open losses and respects remaining daily and drawdown headroom",()=>{
  for(const journal of [{todayLossUsd:28},{open:[{symbol:"GBPUSD",dir:-1,lossUsd:19}]},{peakBalanceUsd:1249}]){
    assert.equal(gate({journal}).ok,false);
  }
  assert.equal(gate({settings:{balanceUsd:20}}).lots,null);
  assert.equal(gate({journal:{todayLossUsd:25}}).lots,.02);
  for(const state of [{price:1.1015},{newsFresh:false},{journal:null},{spreadKnown:false},{dataAgeSec:-1},
    {now:5000},{spread:-1},{forming:[1000,1.1,1.11,1.099,1.1]}]) assert.equal(gate(state).ok,false);
  for(const delta of [{dir:0},{ageBars:1},{symbol:"USDJPY"},{t1Chart:1.099},{t2Chart:1.102},{stop:1.11}])
    assert.equal(gate({},delta).ok,false);
});

test("paper outcomes retain rejection, costs and gap losses, never backfill",()=>{
  const j=J.create(), blocked={...s,id:"EURUSD|missed"};
  j.record(blocked,gate({spreadKnown:false}));
  assert.equal(j.record(blocked,gate()).taken,false);
  j.record(s,gate(),{balanceUsd:1000});
  j.update("EURUSD",{now:1600},{M5:[[1000,1.1,1.105,1.099,1.104],[1300,1.098,1.1,1.095,1.097]]});
  const result=j.list()[1].outcome;
  assert.equal(result.reason,"breakeven");
  assert.ok(Math.abs(result.r-.351)<.002);
  assert.equal(Object.values(j.breakdown(["symbol","marketRegime"]))[0].n,1);
  assert.equal(j.state(1600,1000).ids.length,2);
  const o={id:s.id,horizon:s.horizon,decision:"NO TRADE",blocks:[{code:"NEWS"}]};
  for (const t of [1,2]) j.observe("EURUSD",o,t,"x");
  j.observe("EURUSD",{...o,decision:"INVALIDATED"},3,"x");
  assert.equal(j.decisions().length,2);
  assert.match(j.exportText(),/INVALIDATED/);
});

test("metrics, empty sample and walk-forward boundaries",()=>{
  const stats=summarizeTrades([2,-1,-1,1].map(r=>({r,mae:1,mfe:1})));
  assert.deepEqual([stats.avgWinR,stats.avgLossR,stats.maxDrawdownR,stats.winRate,stats.profitFactor,stats.avgR],[1.5,-1,2,50,1.5,.25]);
  assert.equal(summarizeTrades([]).avgR,null);
  const frames={M5:Array.from({length:100},(_,i)=>[i*300,1,2,.5,1])};
  const opts={symbol:"EURUSD",frames};
  const f=walkForwardFolds(opts,2);
  assert.equal(f[0].endTime+1,f[1].startTime);
  assert.equal(f[1].endTime,frames.M5[80][0]);
  frames.M5[40][0]=0;
  assert.throws(()=>runReplay(opts),/Invalid history/);
});

test("unreadable journals and unverified writes cannot authorize an entry",()=>{
  let raw="{bad";
  const j=J.create({get:()=>raw,set:(_,value)=>{raw=value}});
  assert.throws(()=>j.state(1000,1000));
  assert.equal(raw,"{bad");
  raw=JSON.stringify({pnlUsd:0,entries:[{id:"broken",taken:true}]});
  assert.throws(()=>j.state(1000,1000),/Incomplete/);
  const blocked=J.create({get:()=>null,set:()=>{}});
  assert.throws(()=>blocked.record(s,gate()),/write failed/);
  assert.equal(gate({journal:null}).ok,false);
  assert.equal(gate({journal:{open:[{symbol:"EURUSD",lossUsd:-12}]}}).ok,false);
});

test("a second tab must re-size after exposure changes but not after observations",()=>{
  let raw=null;
  const store={get:()=>raw,set:(_,v)=>{raw=v}};
  const a=J.create(store),b=J.create(store);
  const {revision}=a.state(1000,1000);
  b.observe(s.symbol,{horizon:s.horizon,decision:"WAIT"},1000,"test");
  assert.ok(a.record(s,gate(),{revision}).taken);
  assert.throws(()=>b.record({...s,id:"other"},gate(),{revision}),/Exposure/);
  assert.equal(b.state(1000,1000).open.length,1);
});

test("failed risk preferences latch the kill switch until a verified save",()=>{
  const old=globalThis.localStorage;
  try{
    globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
    assert.ok(R.save({kill:false}).storageError);
    assert.ok(R.settings().kill);
    let raw=null;
    globalThis.localStorage={getItem:()=>raw,setItem:(_,v)=>{raw=v}};
    assert.ok(R.settings().kill);
    assert.equal(R.save({kill:false}).kill,false);
    assert.equal(R.settings().kill,false);
  }finally{if(old)globalThis.localStorage=old;else delete globalThis.localStorage;R.save({kill:false})}
});

test("only an unblocked matching setup in its first trigger interval can enter",()=>{
  assert.equal(gate({now:1299}).ok,true);
  for(const now of [999,1300,5000])assert.ok(gate({now}).blocks.some(b=>b.code==="TIMING"));
  for(const delta of [{status:null},{blocks:[{code:"DATA"}]},{symbol:"USDJPY"},{dir:-1},{ageBars:1}])
    assert.equal(gate({},delta).ok,false);
});

const broker={tickSize:.00001,minLot:.01,lotStep:.01,maxLot:10,unitsPerLot:100000,
  stopsPoints:10,freeMarginUsd:80,marginPerLotUsd:1000};
const study={symbol:"EURUSD.m",dir:1,bid:1.1,spread:.0001,stop:1.098,t1:1.104,t2:1.108,lots:.04,broker};
test("order prices round trip to the same economics as a paper decision",()=>{
  const a=R.study(study);
  assert.deepEqual(a.issues,[]);
  assert.equal(a.executable,false);
  assert.equal(a.entry,1.1001);
  assert.ok(Math.abs(a.riskUsd-8.88)<1e-9);
  assert.ok(Math.abs(a.costUsd-.88)<1e-9);
  assert.ok(Math.abs(a.profitUsd-23.12)<1e-9);
  assert.equal(a.marginUsd,40);
  assert.deepEqual(a.plan,gate().plan);
  const b=R.study({...study,dir:-1,stop:1.1021,t1:1.0961,t2:1.0921});
  assert.equal(b.entry,1.1);
  assert.ok(Math.abs(b.riskUsd-a.riskUsd)<1e-9);
  assert.ok(Math.abs(b.profitUsd-a.profitUsd)<1e-9);
  assert.ok(!R.study({...study,t1:1.095}).plan);
  assert.ok(!R.study({...study,spread:null}).plan);
  assert.equal(R.study({...study,lots:null}).profitUsd,null);
});
test("four pending types distinguish bid and ask and never imply a fill",()=>{
  for(const [dir,order,entry] of [[1,"limit",1.099],[1,"stop",1.101],[-1,"limit",1.101],[-1,"stop",1.099]]){
    const p={...study,order,dir,entry,t2:null,stop:entry-dir*.002,t1:entry+dir*.004};
    const a=R.study(p);
    assert.deepEqual(a.issues,[]);
    assert.match(a.rule,dir>0?/Ask/:/Bid/);
    assert.equal(a.executable,false);
    assert.ok(R.study({...p,order:order==="stop"?"limit":"stop"}).issues.some(x=>x.includes("belongs")));
  }
  assert.match(R.study({...study,order:"limit",entry:1.1001}).issues[0],/below Ask/);
});
test("supplied broker terms can veto but never increase a size",()=>{
  assert.equal(gate({broker}).lots,.04);
  for(const delta of [{freeMarginUsd:35},{stopsPoints:250},{tickSize:.003},{unitsPerLot:1000},
    {lotStep:.03},{maxLot:.02},{minLot:.03},{allowed:["sell market"]},{marginPerLotUsd:null}]) {
    const g=gate({broker:{...broker,...delta}});
    assert.equal(g.lots,null);
    assert.ok(g.blocks.some(b=>b.code==="BROKER"),JSON.stringify(delta));
  }
  assert.ok(R.study({...study,budgetUsd:5}).issues.some(x=>x.includes("budget")));
});
test("TP1 closes the minimum lot and odd volumes split by whole steps",()=>{
  for(const [balance,lot,weight,reason] of [[300,.01,1,"target"],[750,.03,2/3,"target2"]]){
    const g=gate({settings:{balanceUsd:balance}}),j=J.create();
    assert.equal(g.lots,lot);
    const e=j.record(s,g,{balanceUsd:balance});
    assert.equal(e.firstFraction,weight);
    j.update("EURUSD",{now:1600},{M5:[[1000,1.1,1.105,1.099,1.104],[1300,1.104,1.109,1.103,1.108]]});
    const out=j.list()[0].outcome,a=R.study({...study,lots:lot});
    assert.equal(out.reason,reason);
    assert.ok(Math.abs(out.usd-a.profitUsd)<.01);
  }
});

test("require the observed quote inside the exact current trigger candle",()=>{
  const obs={now:1040,price:1.1,forming:[1000,1.099,1.103,1.0985,1.1]};
  for(const x of [{forming:null},{forming:[700,1.1,1.1,1.1,1.1]}, {price:1.0984},{dataAgeSec:41}])
    assert.ok(gate({...obs,...x}).blocks.some(b=>b.code==="SYNC"));
  const risk=gate(obs), j=J.create();
  assert.ok(risk.ok);
  j.record(s,risk,{now:obs.now});
  const [e]=j.update("EURUSD",{now:1300},{M5:[[1000,1.099,1.103,1.0985,1.1005]]});
  assert.equal(e.mae,0);
  assert.equal(e.mfe,.225);
  const [done]=j.update("EURUSD",{now:1600},{M5:[[1300,1.1005,1.13,1.09,1.105]]});
  assert.equal(done.outcome.reason,"stop");
  assert.equal(done.outcome.mfe,.225); // no favorable post-exit extreme
  assert.equal(done.outcome.mae,.901);
  assert.equal(done.outcome.r,-1);
});

test("a split exit uses the full proposed size and does not count the spread twice",()=>{
  const plan={symbol:"GBPUSD",dir:1,bid:1.25,spread:.00011,order:"limit",entry:1.24900,
    stop:1.24785,t1:1.25100,t2:1.25300,digits:5};
  const one=R.study({...plan,lots:.01}),both=R.study({...plan,lots:.02});
  assert.equal(both.executable,false);
  assert.match(both.rule,/Ask ≤ 1[.]24900/);
  assert.equal(both.firstFraction,.5);
  assert.equal(both.riskUsd,2*one.riskUsd);
  // 11.5 pips + two quarter-spread slips at $0.20/pip + $0.14 commission.
  assert.ok(Math.abs(both.riskUsd-2.55)<1e-8);
});

test("replay censors unseen intervals and unresolved splits but grades a contiguous price gap",t=>{
  const engine=require("../kairo-engine.js");
  const bars=Array.from({length:125},(_,i)=>[i*300,1.1,1.1001,1.0999,1.1]);
  const eventT=bars[119][0];
  const setup={...s,confirmedT:eventT,expiresT:eventT+3600,triggerTf:"M5"};
  const frames={M5:bars,M15:[bars[0]],H1:[bars[0]]};
  // Supply a deterministic trigger. Use real costs, clock, journal and settlement.
  t.mock.method(engine,"read",()=>({horizons:{intraday:{setup,status:setup.status,blocks:[]}}}));
  t.mock.method(engine,"select",x=>x);
  const replay=options=>runReplay({symbol:"EURUSD",frames,...options});
  const censored=replay({endTime:eventT});
  assert.deepEqual([censored.summary.audit.atBoundary,censored.trades.length],[1,0]);
  bars[119]=[eventT,1.097,1.098,1.096,1.0975];
  const priced=replay();
  assert.equal(priced.trades.length,1);
  assert.ok(priced.trades[0].r < -1);
  bars.splice(119,1);
  const gap=replay();
  assert.deepEqual([gap.summary.audit.missingIntervals,gap.summary.audit.censored,gap.trades.length],[1,1,0]);
});

test("replay evidence keeps opposing sides separate for the same strategy and session",()=>{
  const fields={symbol:"GBPUSD",horizon:"intraday",strategy:"range",regime:"range",session:"London",mae:0,mfe:1};
  const metrics=summarizeTrades([{...fields,side:"buy",r:-1},{...fields,side:"sell",r:2}]);
  assert.deepEqual(Object.values(metrics.byCondition).map(x=>x.avgR),[-1,2]);
});
