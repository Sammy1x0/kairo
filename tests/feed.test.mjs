import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require = createRequire(import.meta.url);
globalThis.location = {hostname:"localhost",search:""};
const data = require("../kairo-data.js");
const engine = globalThis.KEngine = require("../kairo-engine.js");
const now = Math.floor(Date.now()/1000)-5;
function frames() {
  return Object.fromEntries(Object.entries(engine.TF_SEC).map(([tf,dt]) => [tf,
    Array.from({length:71}, (_,i) => [now-(70-i)*dt,100,102,98,100+Math.sin(i)])]));
}

test("OHLC, ordering, required coverage, quote and timestamp validation", () => {
  const f=frames(), raw={frames:f,feedT:now,bid:100,ask:101};
  delete f.M1;
  assert.equal(data.validateRaw(raw),raw);
  for (const bad of [[now,1,2,1,3],[now,2,2,1,NaN],[now,0,2,0,1],[now+1,2,2,1,1],f.M5.at(-2)]) {
    assert.throws(()=>data.validateRaw({...raw,frames:{...f,M5:[...f.M5.slice(0,-1),bad]}}),/M5/);
  }
  assert.throws(()=>data.validateRaw({...raw,ask:99}), /bid/);
  assert.throws(()=>data.validateRaw({...raw,frames:{...f,H1:[]}}), /H1/);
});

test("live and replay read the same closed candle, price corrections invalidate cached context", () => {
  const f=frames(), cache=new Map(), opts={now,cache,bid:100};
  const live=engine.read("BTCUSD",f,opts);
  const closed=Object.fromEntries(Object.entries(f).map(([tf,v])=>[tf,v.slice(0,-1)]));
  const historical=engine.read("BTCUSD",closed,{...opts,cache:null,closedOnly:true});
  for(const tf of engine.TFS) {
    assert.equal(live.tf[tf].lastT,now-engine.TF_SEC[tf]);
    assert.deepEqual(historical.tf[tf],live.tf[tf]);
  }
  f.M5.at(-2)[4]=101.5;
  assert.equal(engine.read("BTCUSD",f,opts).tf.M5.bars.at(-1)[4],101.5);
  assert.notEqual(live.tf.M5.bars.at(-1)[4],101.5);
  f.M5.at(-1)[4]=101.9;
  assert.equal(engine.read("BTCUSD",f,opts).tf.M5.bars.at(-1)[4],101.5);
});

test("stale quote, stale setup, future bar or crossed quote cannot authorize a setup", () => {
  const f=frames(), read=opts=>engine.read("EURUSD",f,{now,...opts}).horizons.intraday;
  assert.equal(read({feedT:now-481}).blocks[0].code,"STALE");
  assert.equal(read({ask:1,bid:2}).blocks[0].code,"DATA");
  f.M1.at(-1)[0]++;
  assert.equal(read({}).blocks[0].code,"DATA");
  f.M15=f.M15.slice(0,-3);
  assert.equal(read({}).blocks[0].code,"STALE");
});

test("concurrent reads share one request, preserve charts and exclude forming bars from desk", async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;delete globalThis.Kairo;});
  globalThis.Kairo={NAMES:{BTCUSD:"Bitcoin"},desk:(cl,px,dg)=>[cl.M5.at(-1)[0],px,dg]};
  let count=0;
  globalThis.fetch=async()=>{count++;return Response.json({t:now,frames:frames(),bid:100,ask:101});};
  const [r]=await Promise.all([data.read("BTCUSD"),data.read("BTCUSD")]);
  assert.equal(count,1);
  assert.deepEqual(r.desk,[now-300,100,2]);
  assert.equal(r.candles.M1.at(-1)[0],now);
  globalThis.fetch=async()=>Response.json({frames:frames()},{status:502});
  await assert.rejects(data.read("GBPUSD"),/HTTP 502/);
});
