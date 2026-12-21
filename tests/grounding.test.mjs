import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
globalThis.KB=require("../kairo-knowledge.js");
const {KGoogle:G,KBrain:B}=require("../kairo-brain.js");
const News=require("../kairo-news.js");
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status});
const answer=(...parts)=>json({candidates:[{content:{role:"model",parts}}]});
const call=(id,horizon="swing")=>({functionCall:{id,name:"detail",args:{horizon}}});
const tools={decls:[{name:"detail",parameters:{required:["horizon"],properties:{horizon:{type:"STRING",enum:["swing","position"]}}}}]};
test("parallel and sequential tools preserve signatures and IDs and reuse local results",async()=>{
  G.setKey("fixture");
  let count=0, reads=0;
  const first=[{text:"internal",thought:true,thoughtSignature:"opaque"},{...call("a"),thoughtSignature:"s1"},call("b")];
  const second=[{...call("c","position"),thoughtSignature:"s2"}];
  globalThis.fetch=async(url,opts)=>{
    assert.match(url,/flash-latest:generateContent/);
    const {contents:c}=JSON.parse(opts.body);
    if(++count===1) return answer(...first);
    assert.deepEqual(c[1].parts,first);
    assert.deepEqual(c[2].parts.map(p=>p.functionResponse.id),["a","b"]);
    if(count===2) return answer(...second);
    assert.deepEqual(c[3].parts,second);
    assert.equal(c[4].parts[0].functionResponse.id,"c");
    return answer({thought:true,text:"private"},{text:"ok"});
  };
  assert.equal(await G.text("s","q",{complex:true,tools:{...tools,exec:async()=>++reads}}),"ok");
  assert.equal(reads,2);
  assert.equal(count,3);
});
test("invalid arguments, repeated IDs and undeclared tools stop the whole batch",async()=>{
  G.setKey("fixture");
  let exec=0;
  for(const bad of [call("b","unknown"),call("a"),{functionCall:{name:"other"}}]){
    globalThis.fetch=async()=>answer(call("a"),bad);
    await assert.rejects(G.text("s","q",{tools:{...tools,exec:()=>exec++}}),/Invalid/);
  }
  assert.equal(exec,0);
});
test("routine calls coalesce, learn supported methods, and reset when keys change",async()=>{
  G.setKey("fixture");
  const routes=[];
  globalThis.fetch=async url=>{
    routes.push(url);
    if(routes.length===1) return json({},404);
    if(url.includes("?pageSize")) return json({models:[
      {name:"models/gemini-9-flash-lite",supportedGenerationMethods:["embedContent"]},
      {name:"models/gemini-2.5-flash-lite",supportedGenerationMethods:["generateContent"]}]});
    return answer({text:"ok"});
  };
  const read=()=>G.text("s","explain");
  assert.deepEqual(await Promise.all([read(),read()]),["ok","ok"]);
  await read();
  assert.equal(routes.length,3);
  assert.match(routes[0],/flash-lite-latest/);
  assert.match(routes[2],/2.5-flash-lite/);
  G.setKey("different");
  await read();
  assert.equal(routes.length,4);
});
test("quota and authentication errors do not retry or reflect secret values",async()=>{
  G.setKey("fixture");
  let count=0;
  for(const status of [401,403,429]){
    globalThis.fetch=async()=>{count++;return json({error:"fixture"},status)};
    await assert.rejects(G.text("s","q"),e=>e.status===status && !JSON.stringify(e).includes("fixture"));
  }
  assert.equal(count,3);
});
test("numeric checks preserve sign, precision and reject unsupported percentages",()=>{
  for(const x of ["1.25001","1.25","2026","93%"]) assert.equal(B.validateNumbers(x,null,[-1.25]).ok,false);
  assert.equal(B.validateNumbers("−1.25",null,[-1.25]).ok,true);
});
test("news excludes missing, future, duplicate and conflicting releases",()=>{
  const event={cur:"USD",t:1800,id:"1",actual:2,forecast:1,name:"fixture"};
  const read=(...events)=>News.read("EURUSD",events,1900);
  assert.equal(read(event,event).events.length,1);
  assert.equal(read(event,{...event,actual:1},event),null);
  assert.equal(read({...event,t:1901}),null);
  for(const actual of [null," ",true,Infinity]) assert.equal(read({...event,actual}),null);
  assert.equal(News.read("EURUSD",[event],NaN),null);
});

test("execution questions without a verified read fail closed before model routing",async()=>{
  for(const q of ["buy or sell","next trade","my journal and entry"])
    assert.match((await B.ask(q,{symbol:"EURUSD"}))[0],/No verified market read/);
});
