import test from "node:test";
import assert from "node:assert/strict";
import A from "../kairo-account.js";
const fixture={symbol:"GBPUSD",instrument:"GBPUSD",unit:"standard",currency:"USD",balance:1000,equity:1000,
  riskPct:1,free:500,leverage:100,openRisk:0,dayLoss:0,verified:true,units:100000,tick:.00001,
  minLot:.01,maxLot:10,step:.01,minGap:.00005,fee:0,slip:0,marginMode:"forex",
  dir:1,order:"market",bid:1.2499,ask:1.25,stop:1.249,t1:1.252,now:100,asOf:99};
const run=o=>A.assess({...fixture,...o}), near=(n,e)=>assert.ok(Math.abs(n-e)<1e-7,n+" != "+e);

test("denomination is independent of contract unit and leverage",()=>{
  for(const [currency,k] of [["USD",1],["NGN",1500],["USC",100]]){
    const wallet={currency,balance:1000*k,equity:1000*k,free:500*k,ngnPerUsd:1500};
    const s=run(wallet),c=run({...wallet,unit:"cent",units:1000,maxLot:1000});
    assert.equal(s.lots,.1); assert.equal(c.lots,10);
    for(const v of [c,s]){
      assert.equal(v.executable,false);
      near(v.loss,10*k);near(v.lossUsd,10);near(v.margin,125*k);
      near(v.units,10000);near(v.profits[0],20*k);near(v.costs,k);
    }
    assert.equal(run({...wallet,leverage:200}).lots,s.lots);
  }
});
test("missing or contradictory inputs never produce a size",()=>{
  for(const v of [{currency:"NGN"},{instrument:"EURUSD"},{verified:false},{units:null},{leverage:0},{tick:0},
    {fee:null},{slip:-1},{asOf:39},{asOf:101},{ask:1.2498},{lots:.011},{minGap:.002},{stop:1.24999},
    {riskPct:2},{free:1},{dayLoss:30},{openRisk:20},{equity:3},{t1:1.2505},{t2:1.251},{bid:1.249901}]){
    const a=run(v);assert.ok(!a.fits && !a.lots && a.issues.length,JSON.stringify(v));
  }
  assert.equal(run({openRisk:16}).lots,.04);
  assert.equal(run({free:130,equity:700}).lots,.07);
  const over=run({lots:.2}); near(over.loss,20);assert.equal(over.lots,null);
});
test("ticket price includes spread once and pending side is checked against execution quotes",()=>{
  for(const dir of [1,-1]) for(const order of ["limit","stop"]){
    const current=dir>0?fixture.ask:fixture.bid,entry=current+dir*(order==="limit"?-.001:.001);
    const v={order,dir,entry,stop:entry-dir*.001,t1:entry+dir*.002,lots:.05,slip:2,fee:7};
    const a=run(v);
    near(a.loss,5.55);near(a.costs,1.05);
    assert.match(a.rule,dir>0?/Ask/:/Bid/);assert.match(a.rule,/never guaranteed/);
    assert.equal(run({...v,order:order==="limit"?"stop":"limit"}).lots,null);
    assert.equal(run({...v,entry:current}).lots,null);
  }
});
test("USD base converts at the exit, non-FX margin must be supplied",()=>{
  const j=run({instrument:"USDJPY",symbol:"USDJPY",bid:149.99,ask:150,stop:149.8,t1:150.5,tick:.001,lots:.05});
  near(j.loss,1000/149.8);near(j.profits[0],2500/150.5);
  const x={instrument:"XAUUSD",symbol:"XAUUSD",bid:2000,ask:2000.2,stop:1995,t1:2011,units:100,tick:.01};
  assert.ok(!run(x).fits);
  assert.equal(run({...x,marginMode:"specified",marginPerLot:2100}).lots,.01);
});
