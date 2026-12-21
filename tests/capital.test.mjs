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
