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
