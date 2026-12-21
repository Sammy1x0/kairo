import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const E=createRequire(import.meta.url)("../kairo-engine.js");
const b=Array.from({length:70},(_,i)=>[i*60,100+i,102+i,99+i,101+i,2]);

test("closed trend, momentum and conditional volume use observed bars",()=>{
  const a=E.scan(b,"M1",undefined,"traded"), i=a.indicators;
  assert.equal(i.alignment,"bull");
  assert.ok(i.ema20>i.ema50 && i.slope50>0);
  assert.equal(i.rsi14,100); assert.equal(i.adx14,100);
  assert.equal(i.volume,140); assert.ok(Math.abs(i.vwap-(134.5+2/3))<1e-8);
  assert.equal(E.scan(b,"M1").indicators.vwap,null);
  assert.equal(E.scan(b.slice(1),"M1",undefined,"traded").indicators.vwap,null);
  assert.equal(a.location.zone,"premium"); assert.equal(a.regime.atrPct,50);
  assert.equal(E.scan(b.map(([t])=>[t,100,101,99,100]),"M1").indicators.rsi14,50);
  assert.equal(a.structure.external.trend,a.trend);
  assert.ok("trend" in a.structure.internal);
});

test("strategy prerequisites are specific to each regime",()=>{
  const S={regime:{trend:"trend",vol:"normal"},indicators:{alignment:"bull",slope50:1},atrLast:1,trend:"bull"};
  const evaluate=(type,close=101,kind="BOS",disp=true,hz="intraday",ctx=S)=>
    E.policy({dir:1,type,trig:{br:{kind,disp}},box:{lo:90,hi:100,disp}},S,ctx,S,hz,close).blocks.map(b=>b.code);
  assert.deepEqual(evaluate("pullback"),[]);
  assert.deepEqual(evaluate("range",99),["RANGE"]);
  assert.deepEqual(evaluate("breakout",99),["BREAKOUT"]);
  assert.deepEqual(evaluate("breakout",102,"BOS",false),["BREAKOUT"]);
  assert.deepEqual(evaluate("breakout"),[]);
  assert.deepEqual(evaluate("pullback",101,"BOS",true,"scalp",{trend:"bear"}),["COUNTERTREND","TREND"]);
  S.regime.trend="range"; S.indicators.alignment="mixed";
  assert.deepEqual(evaluate("range",98),[]);
  assert.deepEqual(evaluate("pullback"),["TREND"]);
  assert.deepEqual(evaluate("range",98,"BOS",true,"position"),["POSITION"]);
  S.regime.trend="mixed";
  assert.deepEqual(evaluate("sweep"),["SHIFT"]);
  assert.deepEqual(evaluate("sweep",100,"CHoCH",false),["SHIFT"]);
  assert.deepEqual(evaluate("sweep",100,"CHoCH"),[]);
  S.regime.vol="volatile";
  assert.deepEqual(evaluate("sweep",100,"CHoCH"),["VOLATILITY"]);
});

test("four independent horizons respect news before and after release",()=>{
  const now=1800000000, frames=Object.fromEntries(Object.entries(E.TF_SEC).map(([tf,sec])=>
    [tf,b.map((row,i)=>[now-(b.length-i)*sec,...row.slice(1)])]));
  for(const delta of [-1800,1800]){
    const r=E.read("GBPUSD",frames,{closedOnly:true,now,bid:170,news:[{cur:"USD",t:now+delta}]});
    assert.deepEqual(Object.values(r.horizons).map(o=>o.tfs.trigger),["M1","M5","H1","H4"]);
    for(const o of Object.values(r.horizons)){
      assert.equal(o.blocks[0].code,"NEWS");assert.equal(o.decision,"NO TRADE");
    }
  }
});

test("only a sized, accepted paper entry becomes ready",()=>{
  const entry={status:E.STATUS.ENTRY};
  assert.equal(E.decision(entry),"WAIT");
  assert.equal(E.decision(entry,{ok:false,lots:1}),"NO TRADE");
  assert.equal(E.decision({...entry,blocks:[{code:"NEWS"}]},{ok:true,lots:1}),"NO TRADE");
  assert.equal(E.decision(entry,{ok:true,lots:.01}),"READY");
  assert.equal(E.decision({status:E.STATUS.INVALID}),"INVALIDATED");
});

test("FX Friday close ages in trading time only after reopening",()=>{
  const end=Date.parse("2026-12-18T22:00:00Z")/1000,z={tf:"D1",lastT:end-86400};
  assert.ok(!E.staleFrame("USDCAD",z,end+60*3600,150));
  assert.ok(E.staleFrame("BTCUSD",z,end+60*3600,150));
  assert.ok(E.staleFrame("USDCAD",z,end+73*3600,150));
  assert.ok(E.staleFrame("USDCAD",{...z,lastT:z.lastT-86400},end+60*3600,150));
});

test("closed intervals must reconcile by timestamp and OHLC",()=>{
  const higher={tf:"M5",bars:[[0,100,106,99,105]]};
  const lower={tf:"M1",bars:b.slice(0,7),lastT:360};
  assert.ok(E.matchBars(higher,lower,2));
  assert.ok(!E.matchBars(higher,{...lower,bars:lower.bars.filter(x=>x[0]!==120)},2));
  assert.ok(!E.matchBars({...higher,bars:[[0,100,107,99,105]]},lower,2));
  assert.ok(!E.matchBars(higher,{...lower,lastT:540},2));
});

test("one noisy trigger cannot veto a higher-timeframe read, a held break can",()=>{
  const br={dir:"down",kind:"BOS",level:101};
  const S={tf:"M5",trend:"bear",structure:{internal:{trend:"bear",lastBreak:br},external:{lastBreak:br}},bars:[[0,101,102,99,100]]};
  const T={tf:"M1",trend:"bull",structure:{internal:{trend:"bear"}}};
  assert.equal(E.localConflict({dir:1},S,T,2),null);
  T.trend="bear";
  assert.equal(E.localConflict({dir:1},S,T,2).code,"LOCAL");
  assert.equal(E.localConflict({dir:-1},S,T,2),null);
  S.bars[0][4]=102;
  assert.equal(E.localConflict({dir:1},S,T,2),null);
});

test("ATR band requires two pivots, a close through it and a separate retest",()=>{
  const piv=[{i:0,c:1,t:1,p:100,kind:"H"},{i:2,c:3,t:3,p:100.1,kind:"H"}];
  const bars=[1,2,3,4].map(t=>[t,99,101,98,99]);
  assert.deepEqual(E.bands(bars,piv.slice(0,1),1),[]);
  assert.equal(E.bands(bars,piv,1)[0].flip,null);
  bars.push([5,99,102,99,101]);
  assert.equal(E.bands(bars,piv,1)[0].retest,null);
  bars.push([6,101,102,100.1,101.5]);
  const [x]=E.bands(bars,piv,1);
  assert.ok(Math.abs(x.hi-x.lo-.3)<1e-8);
  assert.deepEqual([x.role,x.n,x.flip,x.retest],["support",2,5,6]);
  bars.splice(5,1,[6,101,102,98,99]);
  assert.equal(E.bands(bars,piv,1)[0].failed,5);
});
