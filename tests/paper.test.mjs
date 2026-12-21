import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {observe,advance} from "../alerts/paper.mjs";
import D from "../kairo-data.js";
import E from "../kairo-engine.js";
const symbol="EURUSD", t=1800000000, cfg=E.CFG.id;
function fixture() {
  const setup={symbol,id:"e",horizon:"scalp",triggerTf:"M1",side:"buy",dir:1,entry:1.1000,
    status:E.STATUS.ENTRY,confirmedT:t,expiresT:t+600,stop:1.098,stopChart:1.098,
    t1Chart:1.104,t2Chart:1.108,t1:1.104,t2:1.108,spread:.0001,riskChart:.002,risk:.0021,
    type:"breakout",strategy:"breakout",session:"Overlap",marketRegime:"breakout",blocks:[]};
  return [{now:t+15,symbol,spreadKnown:true,config:cfg,horizons:{scalp:{horizon:"scalp",status:E.STATUS.ENTRY,
    setup,blocks:[]}}},{feedT:t+10,bid:1.1001,ask:1.1002,frames:{M1:[[t,1.1,1.1002,1.0999,1.1001]]}}];
}
test("unsized forward observations require calendar, quote, timing and cost permission",()=>{
  const [read,raw]=fixture();
  const go=(r=raw,news=[],fresh=true,ids=[])=>observe(read,r,news,fresh,ids);
  assert.equal(go(raw,[],false),null);
  assert.equal(go(raw,[{t:t-15,cur:"USD"}]),null);
  assert.equal(go({...raw,ask:null}),null);
  assert.equal(go({...raw,feedT:t-1}),null);
  assert.equal(go(raw,[],true,["e"]),null);
  assert.equal(go({...raw,ask:1.101}),null);
  const {entry:e}=go();
  assert.equal(e.taken,false);
  assert.equal(e.entry,raw.bid);
  assert.equal(e.lots,null);
  assert.ok(e.rr1>1 && e.rr1<1.6);
  assert.equal(read.horizons.scalp.decision,"WAIT");
  read.now=t+60;
  assert.equal(go(),null);
});
test("closed bars are consumed once, including across serialized TP1 and a gap stop",()=>{
  const {record}=observe(...fixture(),[],true,[]);
  const M1=[[t,1.1,1.105,1.099,1.104]];
  assert.equal(advance(record,{M1},t+59),null);
  assert.equal(advance(record,{M1},t+60),null);
  const restored=JSON.parse(JSON.stringify(record));
  assert.equal(advance(restored,{M1},t+65),null);
  M1.push([t+60,1.097,1.098,1.096,1.097]);
  const e=advance(restored,{M1},t+120);
  assert.equal(e.outcome.reason,"breakeven");
  assert.ok(e.outcome.r<.1);
  assert.equal(e.outcome.usd,null);
  assert.match(advance(record,{M1:[[t+120,1.11,1.11,1.10,1.11]]},t+180).censored,/missing/);
});
test("a past release is still in the risk window and future calendars are rejected",()=>{
  const now=Math.floor(Date.now()/1000), lv={t:now,news:[],released:[[now-300,"USD","n",2,1,"Release"]]};
  assert.equal(D.calendarFresh(lv),true);
  assert.equal(D.events(lv)[0].cur,"USD");
  assert.equal(D.calendarFresh({...lv,t:now+300}),false);
  assert.equal(D.sanitize("live.json",{...lv,t:now+100,symbols:{}}),null);
});
test("scheduled entry point runs with fixture-only fetch and retains legacy state",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"kairo-offline-"));
  try {
    const state=join(tmp,"state.json");
    writeFileSync(state,JSON.stringify({started:1,kopen:{old:{quiet:true}}}));
    const code=[
      "const now=Math.floor(Date.now()/1000);const bar=[[now-60,1,2,1,2]];",
      "const frames={M15:bar,H1:bar,H4:bar,D1:bar};",
      "globalThis.fetch=async url=>{if(!url.startsWith('https://raw.githubusercontent.com/'))process.exit(2);",
      "return Response.json({t:now,symbols:{EURUSD:{bid:2,ask:2.01,frames}},news:[]})};",
      "await import('./alerts/check.mjs');"
    ].join("\n");
    const r=spawnSync(process.execPath,["--input-type=module","-e",code],
      {env:{KAIRO_STATE:state,SYMBOLS:symbol},encoding:"utf8",timeout:5000});
    assert.equal(r.status,0,r.stderr);
    assert.match(r.stdout,/EURUSD scalp DATA.*position DATA/);
    const saved=JSON.parse(readFileSync(state));
    assert.equal(saved.kopen.old.quiet,true);
    assert.deepEqual(saved.paperV3.open,{});
  } finally {rmSync(tmp,{recursive:true,force:true});}
});
