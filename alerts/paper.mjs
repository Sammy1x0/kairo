// Unsized forward observations. No broker account, order routing or network calls.
import Engine from "../kairo-engine.js";
import Risk from "../kairo-risk.js";
import Journal from "../kairo-journal.js";

function openJournal(record) {
  return Journal.create({get:()=>record.data, set:(_,data)=>{record.data=data}});
}

export function observe(read,raw,news,calendarFresh,seen) {
  if(!calendarFresh || !read.spreadKnown || !Number.isFinite(raw.bid) || !(raw.ask>=raw.bid)) return null;
  const {symbol,now,config,version}=read;
  const pick=Engine.select(read,s=>{
    const risk=Risk.evaluate(s,{symbol,now,spread:raw.ask-raw.bid,spreadKnown:true,
      price:raw.bid,dataAgeSec:now-raw.feedT,forming:raw.frames[s.triggerTf]?.at(-1),
      news,newsFresh:calendarFresh,settings:{},journal:{ids:seen}});
    // The server has no account balance. Only an unfilled research observation is possible.
    if(risk.blocks.length===1 && risk.blocks[0].code==="NO_BALANCE")
      return {ok:false,blocks:[],netRR:risk.netRR,plan:risk.plan};
    return risk;
  },null,{research:true});
  if(!pick) return null;
  const record={config,symbol};
  const e=openJournal(record).record(pick.setup,pick.risk,{symbol,now,config,version});
  if(!e || e.taken) throw Error("Invalid unsized observation");
  return {record,entry:e};
}

export function advance(record,frames,now) {
  const journal=openJournal(record), [e]=journal.list();
  const sec=Engine.TF_SEC[e.triggerTf], bars=frames?.[e.triggerTf] || [];
  const censor=reason=>({id:e.id,symbol:e.symbol,horizon:e.horizon,config:e.config,censored:reason});
  if(record.config!==Engine.CFG.id) return censor("rules changed");
  // Wait for a complete candle. Do not infer the sequence inside a missing interval.
  const pending=[];
  let gap=false, expected=e.lastBarT+sec;
  for(const b of bars) {
    if(b[0]<=e.lastBarT || b[0]+sec>now) continue;
    if(!Number.isSafeInteger(b[0]) || b[0]!==expected) {gap=true;break;}
    pending.push(b);
    expected+=sec;
  }
  if(pending.length){
    const [next]=journal.update(e.symbol,{now},{[e.triggerTf]:pending});
    if(next?.outcome) return next;
  }
  if(gap) return censor("missing interval");
  if(now>e.expiresT+2*86400) return censor("history unavailable");
  return null;
}
