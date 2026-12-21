/* Kairo multi-timeframe engine (mtf). Pure functions of price bars: no DOM, no network, no clock unless `now` is omitted.
   Runs unchanged in the page, in the Telegram job and in the backtest replay, so what is tested is what is shown.

   Bars: [t, o, h, l, c] with t = bar open in UTC seconds, oldest first; the LAST bar of every frame is the bar in progress
   and is never used for structure. Everything on a timeframe is computed from that timeframe's own closed bars.

   Four paper horizons, each with its own context / setup / trigger timeframe (definitions: Research_Reports/KAIRO_MTF_SPEC.md):
     scalp     context M15, setup M5,  trigger M1
     intraday  context H1,  setup M15, trigger M5
     swing     context D1,  setup H4,  trigger H1
     position  context D1,  setup D1,  trigger H4 with a longer directional filter
   A setup's entry, stop, targets and invalidation come only from its own three timeframes, fixed at the trigger bar.
   Nothing here places or sizes a trade; KRisk decides whether a setup may be taken at all. */
"use strict";
const KEngine = (() => {
  const VERSION = "mtf-1.3.0";
  const math = typeof module !== "undefined" && module.exports ? require("./kairo-core.js") : Kairo;
  const TF_SEC = {M1:60, M5:300, M15:900, H1:3600, H4:14400, D1:86400};
  const TF_SAY = {D1:"daily", H4:"four hour", H1:"one hour", M15:"fifteen minute", M5:"five minute", M1:"one minute"};
  const TF_TAG = {D1:"D1", H4:"4H", H1:"1H", M15:"15m", M5:"5m", M1:"1m"};
  const TFS = ["D1", "H4", "H1", "M15", "M5", "M1"];
  const STATUS = {SCAN:"SCANNING MARKET", SETUP:"WAITING FOR SETUP", CONFIRM:"WAITING FOR CONFIRMATION", ENTRY:"ENTRY CONFIRMED", MISSED:"ENTRY MISSED",
    INVALID:"SETUP INVALIDATED", MANAGE:"MANAGE POSITION", EXIT:"EXIT CONDITION MET", NONE:"NO TRADE"};
  /* Paper research revision. The champion-1 historical verdicts do not validate this policy. */
  const CFG = Object.freeze({
    id:"adaptive-paper-3",
    k:{D1:3, H4:3, H1:3, M15:2, M5:2, M1:2},                     // swing pivot: highest/lowest of k bars either side, usable k bars later
    win:{D1:285, H4:300, H1:300, M15:300, M5:300, M1:300},       // closed bars read per timeframe
    minBars:60, atrN:14,
    disp:1.0,                                                    // displacement candle: body of at least 1 ATR
    zoneMin:0.3, zoneMax:1.5, zoneAge:60, zoneVisits:2,          // supply/demand zone thickness (ATR), life (setup bars), usable visits
    reclaim:5, sweepWait:10,                                     // sweep: back through the level within 5 trigger bars, trigger within 10 more
    rangeN:20, rangeER:0.25, rangeW:4.0, rangeMaxAge:120, rangeVisits:3, rangeEdge:0.2,
    breakBuf:0.1, breakLook:12, retestTol:0.15, failTol:0.5,     // breakout close beyond the box by 0.1 ATR; retest within 15% of box height; back to mid-box = failed
    stopBuf:0.1, minStopATR:0.25,                                // stop sits at least 0.1 ATR beyond structure and at least 0.25 ATR from entry
    fresh:3, chase:0.35, linger:10, // invalidation display window, maximum chase, missed display window
    minRR:1.0, minStopSpread:3.0, // always respect the first obstacle
    levelTol:0.3, erTrend:0.35, erRange:0.20,
    horizons:{
      scalp:   {ctx:"M15", set:"M5",  trg:"M1", timeStop:45,  hold:[5, 30],     staleSec:150,  say:"scalp"},
      intraday:{ctx:"H1",  set:"M15", trg:"M5", timeStop:60,  hold:[30, 300],   staleSec:480,  say:"intraday"},
      swing:   {ctx:"D1",  set:"H4",  trg:"H1", timeStop:120, hold:[360, 7200], staleSec:2700, say:"swing"},
      position:{ctx:"D1",  set:"D1", trg:"H4", timeStop:120, hold:[7200,28800], staleSec:2700, say:"position"},
    },
  });
  const fmt = (x, dg) => Number(x).toLocaleString("en-US", {minimumFractionDigits:dg, maximumFractionDigits:dg, useGrouping:dg <= 2});
  const r2 = v => Math.round(v * 100) / 100;

  function atr(b, n) { const out = new Array(b.length).fill(NaN), tr = new Array(b.length); let s = 0;
    for (let i = 0; i < b.length; i++) { tr[i] = i ? Math.max(b[i][2] - b[i][3], Math.abs(b[i][2] - b[i-1][4]), Math.abs(b[i][3] - b[i-1][4])) : b[i][2] - b[i][3];
      s += tr[i]; if (i >= n) s -= tr[i-n]; if (i >= n - 1) out[i] = s / n; }
    return out; }
  /* swing pivots, ordered by the bar on which they become known (i + k) */
  function pivots(b, k) { const out = [], n = b.length;
    for (let i = k; i < n - k; i++) { let mx = -Infinity, mn = Infinity; for (let j = i - k; j <= i + k; j++) { if (b[j][2] > mx) mx = b[j][2]; if (b[j][3] < mn) mn = b[j][3]; }
      if (b[i][2] === mx) out.push({i, c:i + k, p:b[i][2], kind:"H", t:b[i][0]}); if (b[i][3] === mn) out.push({i, c:i + k, p:b[i][3], kind:"L", t:b[i][0]}); }
    return out.sort((p, q) => p.c - q.c || p.i - q.i); }
  const firstAtOrAfter = (bars, t) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m][0] < t) lo = m + 1; else hi = m; } return lo; };

  // Compact inner structure. Only a close beyond an already confirmed pivot can flip the bias.
  function inner(b,k) {
    const pv=pivots(b,Math.max(1,Math.floor(k/2)));
    let high=null, low=null, trend=null, lastBreak=null, j=0;
    for (let i=0;i<b.length;i++) {
      while(j<pv.length && pv[j].c<=i) { const p=pv[j++]; if(p.kind==="H") high=p; else low=p; }
      const up=high && b[i][4]>high.p, down=low && b[i][4]<low.p;
      if(!up && !down) continue;
      const next=up?"bull":"bear";
      lastBreak={t:b[i][0],kind:trend && trend!==next?"CHoCH":"BOS",level:(up?high:low).p,dir:up?"up":"down"};
      trend=next; if(up) high=null; else low=null;
    }
    return {trend,lastBreak,high:high?.p??null,low:low?.p??null};
  }
  function candle(b,i,w,disp) {
    if(i<0) return null;
    const [,o,h,l,c]=b[i], p=b[i-1], body=Math.abs(c-o), span=h-l;
    const rejection=span>0 && Math.min(o,c)-l>=Math.max(2*body,span/2) && c>=h-span/3?"bull":
      span>0 && h-Math.max(o,c)>=Math.max(2*body,span/2) && c<=l+span/3?"bear":null;
    const engulfing=p && c>o && p[4]<p[1] && o<=p[4] && c>=p[1]?"bull":
      p && c<o && p[4]>p[1] && o>=p[4] && c<=p[1]?"bear":null;
    return {rejection,engulfing,displacement:w>0 && body>=disp*w?(c>o?"bull":"bear"):null};
  }
  function indicators(b,w,tf,volumeKind) {
    if(b.length<50) return null;
    const c=b.map(x=>x[4]), fast=math.ema(c,20), slow=math.ema(c,50), i=c.length-1;
    const delta=fast[i]-slow[i], prev=fast[i-1]-slow[i-1], slope20=fast[i]-fast[i-5], slope50=slow[i]-slow[i-5];
    const alignment=delta>0 && slope20>0?"bull":delta<0 && slope20<0?"bear":"mixed";
    const cross=delta>0 && prev<=0?"bull":delta<0 && prev>=0?"bear":null;
    const touch=b[i][3]<=fast[i] && b[i][2]>=fast[i];
    const pullback=touch && ((alignment==="bull" && c[i]>fast[i]) || (alignment==="bear" && c[i]<fast[i]));
    // Session VWAP approximation requires complete UTC-day traded-volume bars, never tick counts.
    let vwap=null,volume=null;
    if(volumeKind==="traded" && tf!=="D1") {
      const start=Math.floor(b[i][0]/86400)*86400, rows=b.filter(x=>x[0]>=start);
      if(rows.every((x,j)=>x[0]===start+j*TF_SEC[tf] && Number.isFinite(x[5]) && x[5]>=0)) {
        volume=rows.reduce((sum,x)=>sum+x[5],0);
        if(volume>0) vwap=rows.reduce((sum,x)=>sum+(x[2]+x[3]+x[4])/3*x[5],0)/volume;
      }
    }
    return {ema20:fast[i],ema50:slow[i],slope20,slope50,alignment,cross,pullback,
      momentumATR:w>0?r2((c[i]-c[i-5])/w):null,rsi14:r2(math.rsi(c)),adx14:r2(math.adx(b)),vwap,volume};
  }
  function locationContext(b, levels, breaks, swings, width) {
    if(!b.length) return null;
    const c=b.at(-1)[4], win=b.slice(-50), hi=Math.max(...win.map(x=>x[2])),lo=Math.min(...win.map(x=>x[3])),mid=(hi+lo)/2;
    const near=dir=>levels.filter(x=>x.n>=2 && (x.p-c)*dir>0).sort((a,b)=>dir*(a.p-b.p))[0]?.p??null;
    const equal=kind=>{
      const pairs=swings.filter(x=>x.kind===kind && x.takenI==null).slice(-8);
      return pairs.findLast(x=>pairs.some(y=>x.i>y.i && Math.abs(x.p-y.p)<=width))?.p??null;
    };
    // Descriptive origin proxy only, no assumption about institutional orders.
    const br=breaks.at(-1); let origin=null;
    if(br?.disp) for(let i=br.i-1;i>=br.swingI;i--){
      const [t,o,h,l,close]=b[i],up=br.dir==="up";
      if(up?close<o:close>o){
        if(!b.slice(br.i+1).some(x=>up?x[4]<l:x[4]>h)) origin={t,lo:l,hi:h,dir:br.dir};
        break;
      }
    }
    return {mid,zone:hi===lo || c===mid?"mid":c>mid?"premium":"discount",support:near(-1),resistance:near(1),
      equalHigh:equal("H"),equalLow:equal("L"),displacementOrigin:origin};
  }

  /* ---- one timeframe: a single causal pass over its closed bars ----
     At bar t only bars 0..t are used and a pivot is used only from the bar that confirms it, so nothing here repaints. */
  // A band is knowable only after two distinct confirmed pivots. Derive role
  // changes from later closes, never from a wick or the breakout bar itself.
  function bands(b,swings,atr,cfg=CFG) {
    const width=cfg.levelTol*atr;
    if(!(width>0)) return [];
    const groups=[];
    for(const p of swings.slice(-30).sort((x,y)=>x.p-y.p)) {
      const g=groups.at(-1);
      if(!g || p.p-g[0].p>width) groups.push([p]);
      else g.push(p);
    }
    const out=[];
    for(const g of groups){
      const piv=g.sort((x,y)=>x.c-y.c).filter((x,i,a)=>!i || a[i-1].i!==x.i);
      if(piv.length<2) continue;
      const prices=piv.slice(0,2).map(x=>x.p), min=Math.min(...prices),max=Math.max(...prices);
      const p=(min+max)/2,lo=p-width/2,hi=p+width/2;
      const start=piv[1].c;
      let role=piv[0].kind==="L"?"support":"resistance",flip=null,retest=null,failed=null;
      // Classify the interactions with this snapshot's band only after
      // the second confirmed touch. Past decisions use their own prefix.
      for(let i=start;i<b.length;i++){
        const [t,,h,l,c]=b[i], up=role==="resistance";
        if(up?c>hi+cfg.breakBuf*atr:c<lo-cfg.breakBuf*atr) {
          failed=flip && !retest ? flip : null;
          role=up?"support":"resistance"; flip=t; retest=null;
        } else if(flip && !retest && l<=hi && h>=lo && (up?c<lo:c>hi)) retest=t;
      }
      const band={lo,hi,p,n:piv.length,knownT:b[start][0],lastT:piv.at(-1).t,role,flip,retest,failed};
      // Overlapping bands convey one obstacle. Retain the stronger, newer one.
      const prev=out.at(-1);
      if(!prev || prev.hi<lo) out.push(band);
      else if(prev.n<band.n || (prev.n===band.n && prev.lastT<band.lastT)) out[out.length-1]=band;
    }
    return out;
  }
  function scan(b, tf, cfg, volumeKind) { cfg = cfg || CFG;
    const n = b.length, k = cfg.k[tf] || 2, a = atr(b, cfg.atrN), pv = pivots(b, k);
    const swings = [], breaks = [], breakAt = {}, sweeps = [], zones = [], fvgs = [], boxes = [], liqH = [], liqL = [];
    let pi = 0, sh = null, sl = null, bias = null, lastH = null, lastL = null, box = null;
    for (let t = 0; t < n; t++) { const [, o, h, l, c] = b[t], w = Number.isFinite(a[t]) ? a[t] : h - l;
      while (pi < pv.length && pv[pi].c <= t) { const p = pv[pi++];
        if (p.kind === "H") { p.label = lastH ? (p.p > lastH.p ? "HH" : p.p < lastH.p ? "LH" : "EH") : "H"; sh = lastH = p; liqH.push(p); if (liqH.length > 8) liqH.shift(); }
        else { p.label = lastL ? (p.p > lastL.p ? "HL" : p.p < lastL.p ? "LL" : "EL") : "L"; sl = lastL = p; liqL.push(p); if (liqL.length > 8) liqL.shift(); }
        p.takenI = null; swings.push(p); }
      /* resting liquidity: the first bar to trade through an untaken swing either sweeps it (closes back inside) or breaks it */
      for (let j = liqH.length - 1; j >= 0; j--) if (h > liqH[j].p) { const L = liqH[j]; liqH.splice(j, 1); L.takenI = t; if (c < L.p) sweeps.push({i:t, t:b[t][0], side:"high", level:L.p, extreme:h, pivotI:L.i, pivotT:L.t}); }
      for (let j = liqL.length - 1; j >= 0; j--) if (l < liqL[j].p) { const L = liqL[j]; liqL.splice(j, 1); L.takenI = t; if (c > L.p) sweeps.push({i:t, t:b[t][0], side:"low", level:L.p, extreme:l, pivotI:L.i, pivotT:L.t}); }
      /* zones: a later close through the far edge breaks a zone; count separate visits */
      for (const z of zones) { if (z.broken || t <= z.breakI) continue;
        if (z.kind === "demand") { if (c < z.lo) { z.broken = true; z.brokenI = t; } else if (l <= z.hi) { if (!z.inside) { z.taps++; z.inside = true; if (z.firstTapI == null) z.firstTapI = t; } } else z.inside = false; }
        else { if (c > z.hi) { z.broken = true; z.brokenI = t; } else if (h >= z.lo) { if (!z.inside) { z.taps++; z.inside = true; if (z.firstTapI == null) z.firstTapI = t; } } else z.inside = false; } }
      /* break of structure (with the trend) or change of character (against it): a close beyond the last confirmed swing */
      if (sh && c > sh.p) { let j = sh.i; for (let i = sh.i; i <= t; i++) if (b[i][3] < b[j][3]) j = i; const x = b[j];
        const br = {i:t, t:b[t][0], dir:"up", kind:bias === "bear" ? "CHoCH" : "BOS", level:sh.p, swingI:sh.i, swingT:sh.t, disp:c - o >= cfg.disp * w};
        breaks.push(br); breakAt[t] = br; bias = "bull";
        zones.push({kind:"demand", lo:x[3], hi:Math.min(Math.max(Math.max(x[1], x[4]), x[3] + cfg.zoneMin * w), x[3] + cfg.zoneMax * w), i:j, t:x[0], breakI:t, breakT:b[t][0], breakKind:br.kind, broken:false, brokenI:null, taps:0, inside:false, firstTapI:null}); sh = null; }
      else if (sl && c < sl.p) { let j = sl.i; for (let i = sl.i; i <= t; i++) if (b[i][2] > b[j][2]) j = i; const x = b[j];
        const br = {i:t, t:b[t][0], dir:"down", kind:bias === "bull" ? "CHoCH" : "BOS", level:sl.p, swingI:sl.i, swingT:sl.t, disp:o - c >= cfg.disp * w};
        breaks.push(br); breakAt[t] = br; bias = "bear";
        zones.push({kind:"supply", lo:Math.max(Math.min(Math.min(x[1], x[4]), x[2] - cfg.zoneMin * w), x[2] - cfg.zoneMax * w), hi:x[2], i:j, t:x[0], breakI:t, breakT:b[t][0], breakKind:br.kind, broken:false, brokenI:null, taps:0, inside:false, firstTapI:null}); sl = null; }
      /* imbalance (fair value gap): a displacement candle that leaves a gap between its neighbours */
      if (t >= 2 && Number.isFinite(a[t-1])) { const m = b[t-1];
        if (l > b[t-2][2] && m[4] - m[1] >= cfg.disp * a[t-1]) fvgs.push({i:t, t:b[t][0], dir:"up", lo:b[t-2][2], hi:l, filledI:null});
        if (h < b[t-2][3] && m[1] - m[4] >= cfg.disp * a[t-1]) fvgs.push({i:t, t:b[t][0], dir:"down", lo:h, hi:b[t-2][3], filledI:null}); }
      for (const f of fvgs) if (f.filledI == null && t > f.i && (f.dir === "up" ? l <= f.lo : h >= f.hi)) f.filledI = t;
      /* consolidation box: 20 bars that went nowhere (low efficiency) inside a tight band; it ends on a close outside */
      if (box && box.endI == null) {
        if (c > box.hi + cfg.breakBuf * w) { box.endI = t; box.out = "up"; box.disp = c - o >= cfg.disp * w; }
        else if (c < box.lo - cfg.breakBuf * w) { box.endI = t; box.out = "down"; box.disp = o - c >= cfg.disp * w; }
        else if (t - box.knownI > cfg.rangeMaxAge) { box.endI = t; box.out = "expired"; } }
      if ((!box || box.endI != null) && t >= cfg.rangeN - 1 && Number.isFinite(a[t]) && !(box && box.endI === t && box.out !== "expired")) { let hi = -Infinity, lo = Infinity, path = 0; const s = t - cfg.rangeN + 1;
        for (let i = s; i <= t; i++) { if (b[i][2] > hi) hi = b[i][2]; if (b[i][3] < lo) lo = b[i][3]; if (i > s) path += Math.abs(b[i][4] - b[i-1][4]); }
        if (path > 0 && Math.abs(c - b[s][4]) / path < cfg.rangeER && hi - lo <= cfg.rangeW * a[t]) { box = {startI:s, startT:b[s][0], knownI:t, knownT:b[t][0], hi, lo, endI:null, out:null, disp:false}; boxes.push(box); } } }
    const last = n - 1, wLast = n && Number.isFinite(a[last]) ? a[last] : NaN, levels = bands(b,swings,wLast,cfg);
    let er = NaN; if (n > cfg.rangeN) { let path = 0; for (let i = n - cfg.rangeN + 1; i < n; i++) path += Math.abs(b[i][4] - b[i-1][4]); er = path > 0 ? Math.abs(b[last][4] - b[n - cfg.rangeN][4]) / path : 0; }
    const av = a.filter(Number.isFinite), atrPct = av.length > 50 ? Math.round(100 * (av.filter(v => v < wLast).length + 0.5*av.filter(v => v === wLast).length) / av.length) : null;
    return {tf, n, bars:b, atr:a, atrLast:wLast, lastT:n ? b[last][0] : null, trend:bias, swings, breaks, breakAt, sweeps, zones, fvgs, boxes, box:boxes.length ? boxes[boxes.length - 1] : null,
      levels:levels.filter(x => x.n >= 2), liqH, liqL, flipUp:sh ? sh.p : null, flipDown:sl ? sl.p : null,
      structure:{external:{trend:bias,lastBreak:breaks.at(-1)??null},internal:inner(b,k)},
      location:locationContext(b,levels,breaks,swings,cfg.levelTol*wLast), indicators:indicators(b,wLast,tf,volumeKind),
      candle:candle(b,last,wLast,cfg.disp),
      regime:{er:Number.isFinite(er) ? r2(er) : null, trend:!Number.isFinite(er) ? null : er >= cfg.erTrend ? "trend" : er <= cfg.erRange ? "range" : "mixed", atrPct, vol:atrPct == null ? null : atrPct >= 75 ? "volatile" : atrPct <= 25 ? "quiet" : "normal"}}; }

  /* every structure event of one timeframe with the bar on which it became known (for the event study) */
  function events(S) { const out = [], add = (i, type, dir, level) => out.push({i, t:S.bars[i][0], type, dir, level});
    for (const x of S.breaks) add(x.i, x.kind === "BOS" ? "bos" : "choch", x.dir === "up" ? 1 : -1, x.level);
    for (const x of S.sweeps) add(x.i, "sweep", x.side === "low" ? 1 : -1, x.level);
    for (const x of S.fvgs) add(x.i, "fvg", x.dir === "up" ? 1 : -1, x.dir === "up" ? x.hi : x.lo);
    for (const z of S.zones) if (z.firstTapI != null) add(z.firstTapI, "zone_tap", z.kind === "demand" ? 1 : -1, z.kind === "demand" ? z.hi : z.lo);
    for (const x of S.boxes) if (x.out === "up" || x.out === "down") add(x.endI, "range_break", x.out === "up" ? 1 : -1, x.out === "up" ? x.hi : x.lo);
    return out.sort((p, q) => p.i - q.i); }

  /* ---- setup candidates on one horizon. dir = +1 buy, -1 sell. S = setup timeframe read, T = trigger timeframe read.
     Each walks the trigger bars forward from the moment its location became known, so it is causal by construction. ---- */
  const brk = (T, u, dir) => { const x = T.breakAt[u]; return x && x.dir === (dir > 0 ? "up" : "down") ? x : null; };
  const lowOf = (dir, bar) => dir > 0 ? bar[3] : bar[2];                                  // the extreme on the losing side
  const worse = (dir, x, y) => dir > 0 ? Math.min(x, y) : Math.max(x, y);

  function candPullback(S, T, dir, cfg, out) { if (S.trend !== (dir > 0 ? "bull" : "bear")) return;
    for (const z of S.zones) { if (z.broken || z.kind !== (dir > 0 ? "demand" : "supply") || S.n - 1 - z.breakI > cfg.zoneAge) continue;
      const u0 = firstAtOrAfter(T.bars, S.bars[z.breakI][0] + TF_SEC[S.tf]), edge = dir > 0 ? z.hi : z.lo, far = dir > 0 ? z.lo : z.hi, hgt = z.hi - z.lo;
      let state = "armed", tapI = -1, ext = NaN, trig = null, visits = 0, left = true, deadI = -1;
      for (let u = u0; u < T.n; u++) { const bar = T.bars[u], touch = dir > 0 ? bar[3] <= edge : bar[2] >= edge;
        if (dir > 0 ? bar[4] < far : bar[4] > far) { deadI = u; break; }                    // a trigger-timeframe close through the zone
        if (touch) { if (left) { left = false; if (++visits > cfg.zoneVisits) { deadI = u; break; } state = "tapped"; tapI = u; ext = lowOf(dir, bar); trig = null; } }
        else if (dir > 0 ? bar[3] > edge + hgt : bar[2] < edge - hgt) left = true;          // left the zone by one zone height: the next touch is a new visit
        if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const x = brk(T, u, dir); if (x) { trig = {i:u, br:x}; state = "triggered"; } } }
      out.push({type:"pullback", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext, trig, zone:z, edge, far, key:"z" + z.t, structure:() => worse(dir, far, ext),
        where:`${TF_SAY[S.tf]} ${z.kind} zone`, lo:z.lo, hi:z.hi}); } }

  function candSweep(S, T, dir, cfg, out, extra) { const lv = [];
    for (const s of S.swings.slice(-14)) { if (s.kind !== (dir > 0 ? "L" : "H")) continue;
      if (s.takenI != null && S.bars[s.takenI][0] + TF_SEC[S.tf] <= T.bars[0][0]) continue;                       // taken before the trigger window began
      if (s.takenI == null && !(dir > 0 ? S.liqL : S.liqH).includes(s)) continue;                                // dropped from the list long ago
      lv.push({p:s.p, from:S.bars[s.c][0] + TF_SEC[S.tf], name:`${TF_SAY[S.tf]} swing ${dir > 0 ? "low" : "high"}`, key:"s" + s.t}); }
    for (const e of extra || []) if (e.dir === dir) lv.push(e);
    for (const L of lv) { let u = firstAtOrAfter(T.bars, L.from); if (u >= T.n) continue;
      while (u < T.n && !(dir > 0 ? T.bars[u][3] < L.p : T.bars[u][2] > L.p)) u++; if (u >= T.n) continue;            // u = the first bar to trade through the level
      let r = -1, ext = lowOf(dir, T.bars[u]); for (let v = u; v < T.n && v <= u + cfg.reclaim; v++) { ext = worse(dir, ext, lowOf(dir, T.bars[v])); if (dir > 0 ? T.bars[v][4] > L.p : T.bars[v][4] < L.p) { r = v; break; } }
      if (r < 0) { if (T.n - 1 - u < cfg.reclaim) out.push({type:"sweep", dir, state:"tapped", deadI:-1, tapI:u, ext, trig:null, level:L, key:L.key, structure:() => ext, where:L.name, lo:L.p, hi:L.p, waiting:"reclaim"}); continue; }
      let trig = null; for (let v = r+1; v < T.n && v <= r + cfg.sweepWait; v++) { const x = brk(T, v, dir); if (x) { trig = {i:v, br:x}; break; } ext = worse(dir, ext, lowOf(dir, T.bars[v])); }
      if (trig) { for (let v = r; v <= trig.i; v++) ext = worse(dir, ext, lowOf(dir, T.bars[v])); }
      else if (T.n - 1 - r > cfg.sweepWait) continue;                                                              // swept and reclaimed, but no trigger came in time
      const e = ext; out.push({type:"sweep", dir, state:trig ? "triggered" : "tapped", deadI:-1, tapI:u, reclaimI:r, ext:e, trig, level:L, key:L.key, structure:() => e, where:L.name, lo:L.p, hi:L.p}); } }

  function candBreakout(S, T, dir, cfg, out) {
    for (const x of S.boxes) { if (x.out !== (dir > 0 ? "up" : "down") || S.n - 1 - x.endI > cfg.breakLook) continue;
      const hgt = x.hi - x.lo, level = dir > 0 ? x.hi : x.lo, u0 = firstAtOrAfter(T.bars, S.bars[x.endI][0] + TF_SEC[S.tf]);
      let state = "armed", tapI = -1, ext = NaN, trig = null, deadI = -1;
      for (let u = u0; u < T.n; u++) { const bar = T.bars[u];
        if (dir > 0 ? bar[4] < level - cfg.failTol * hgt : bar[4] > level + cfg.failTol * hgt) { deadI = u; break; }   // closed back to the middle of the box: failed breakout
        if (state === "armed" && (dir > 0 ? bar[3] <= level + cfg.retestTol * hgt : bar[2] >= level - cfg.retestTol * hgt)) { state = "tapped"; tapI = u; ext = lowOf(dir, bar); }
        if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const y = brk(T, u, dir); if (y) { trig = {i:u, br:y}; state = "triggered"; break; } } }
      const e = ext; out.push({type:"breakout", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext:e, trig, box:x, key:"b" + x.startT, structure:() => worse(dir, level, e),
        where:`broken ${TF_SAY[S.tf]} range`, lo:level - (dir > 0 ? 0 : cfg.retestTol * hgt), hi:level + (dir > 0 ? cfg.retestTol * hgt : 0), measured:level + dir * hgt}); } }

  function candRange(S, T, dir, cfg, out) { const x = S.box; if (!x || x.endI != null || S.regime.trend === "trend") return;
    const hgt = x.hi - x.lo, near = dir > 0 ? x.lo : x.hi, edge = near + dir * cfg.rangeEdge * hgt, u0 = firstAtOrAfter(T.bars, S.bars[x.knownI][0] + TF_SEC[S.tf]);
    let state = "armed", tapI = -1, ext = NaN, trig = null, visits = 0, left = true, deadI = -1;
    for (let u = u0; u < T.n; u++) { const bar = T.bars[u], touch = dir > 0 ? bar[3] <= edge : bar[2] >= edge;
      if (dir > 0 ? bar[4] < near - cfg.failTol * hgt : bar[4] > near + cfg.failTol * hgt) { deadI = u; break; }
      if (touch) { if (left) { left = false; if (++visits > cfg.rangeVisits) { deadI = u; break; } state = "tapped"; tapI = u; ext = lowOf(dir, bar); trig = null; } }
      else if (dir > 0 ? bar[3] > near + 2 * cfg.rangeEdge * hgt : bar[2] < near - 2 * cfg.rangeEdge * hgt) left = true;
      if (state === "tapped") { ext = worse(dir, ext, lowOf(dir, bar)); const y = brk(T, u, dir); if (y) { trig = {i:u, br:y}; state = "triggered"; } } }
    const e = ext; out.push({type:"range", dir, state:deadI >= 0 ? "dead" : state, deadI, tapI, ext:e, trig, box:x, key:"r" + x.startT, structure:() => worse(dir, near, e),
      where:`${dir > 0 ? "bottom" : "top"} of the ${TF_SAY[S.tf]} range`, lo:dir > 0 ? x.lo : edge, hi:dir > 0 ? edge : x.hi, mid:(x.hi + x.lo) / 2, farEdge:(dir > 0 ? x.hi : x.lo) - dir * 0.1 * hgt}); }

  const PREC = {sweep:0, pullback:1, breakout:2, range:3};

  /* ---- one horizon ---- */
  // Deterministic paper eligibility. Signals are alternatives, never votes or probabilities.
  function policy(c, S, C, h1, hz, close) {
    const want=c.dir>0?"bull":"bear", trend=S.regime.trend, ema=S.indicators;
    const shift=c.trig?.br.kind==="CHoCH", strong=c.trig?.br.disp;
    const reversal=c.type==="sweep" && shift;
    const regime=reversal?"reversal":c.type==="sweep"?"liquidity":c.type==="breakout"?"breakout":trend;
    const blocks=[], reject=(code,text)=>blocks.push({code,text});
    if(!ema || !(S.atrLast>0) || !trend) reject("DATA","insufficient trend or volatility history");
    if(S.regime.vol==="volatile") reject("VOLATILITY","high volatility has no validated exception");
    if(C.trend && C.trend!==want) reject("COUNTERTREND","the context trend opposes this unvalidated setup");
    if(hz==="scalp" && h1?.trend && h1.trend!==want) reject("BIAS","hourly structure opposes the scalp");
    if(hz==="position" && (!ema || ema.alignment!==want || c.dir*ema.slope50<=0 || S.trend!==want))
      reject("POSITION","daily trend and long average do not support a position");
    if(c.type==="pullback" && (trend!=="trend" || S.trend!==want || ema?.alignment!==want || C.trend!==want))
      reject("TREND","a pullback needs aligned setup structure, EMA direction and context");
    if(c.type==="range" && (trend!=="range" || !(close>c.box.lo && close<c.box.hi)))
      reject("RANGE","the boundary reversal did not hold inside a ranging market");
    if(c.type==="breakout" && (!c.box.disp || c.dir*(close-(c.dir>0?c.box.hi:c.box.lo))<=0))
      reject("BREAKOUT","a displacement break must hold outside the range after the retest");
    if(c.type==="sweep" && c.trig && ((trend==="mixed" && !shift) || (shift && !strong) || (S.trend && S.trend!==want && !shift)))
      reject("SHIFT","this sweep requires a confirmed change of character with displacement");
    return {regime,strategy:reversal?"sweep reversal":c.type,blocks};
  }
  function decision(o,risk) {
    if(o.status===STATUS.INVALID) return "INVALIDATED";
    if(o.blocks?.length) return "NO TRADE";
    if(o.status===STATUS.ENTRY) return risk?.ok && risk.lots>0?"READY":risk===undefined?"WAIT":"NO TRADE";
    return [STATUS.SETUP,STATUS.CONFIRM].includes(o.status)?"WAIT":"NO TRADE";
  }

  function staleFrame(sym,z,now,grace) {
    const sec=TF_SEC[z.tf], end=z.lastT+sec, t=new Date(end*1000);
    // Only discount an observed Friday boundary on reopening. The actual quote
    // and the lower bars still have to be fresh. No holiday guesses.
    const weekend=/^(?:GBPUSD|EURUSD|XAUUSD|USDJPY|AUDUSD|NZDUSD|USDCAD|USDCHF)$/.test(sym)
      && t.getUTCDay()===5 && [21,22].includes(t.getUTCHours()) && !t.getUTCMinutes() && !t.getUTCSeconds()
      && now-end>=172800;
    return now-end-(weekend?172800:0)>sec+grace;
  }
  function matchBars(large,small,dg) {
    const [t,o,h,l,c]=large.bars.at(-1), sec=TF_SEC[small.tf], end=t+TF_SEC[large.tf];
    const cutoff=small.lastT+sec;
    if(cutoff<end || cutoff>=end+TF_SEC[large.tf]) return false;
    const start=firstAtOrAfter(small.bars,t), bars=small.bars.slice(start,start+(end-t)/sec);
    if(bars.length!==(end-t)/sec || bars.some((b,i)=>b[0]!==t+i*sec)) return false;
    const actual=[bars[0][1], Math.max(...bars.map(b=>b[2])), Math.min(...bars.map(b=>b[3])), bars.at(-1)[4]];
    return [o,h,l,c].every((x,i)=>Math.abs(x-actual[i])<=0.5*10**-dg);
  }
  function localConflict(c,S,T,dg) {
    const against=c.dir>0?"bear":"bull", ext=S.structure.external.lastBreak, internal=S.structure.internal;
    const br=[internal.lastBreak,ext].find(b=>b && b.dir===(c.dir>0?"down":"up") && c.dir*(S.bars.at(-1)[4]-b.level)<0);
    if(br && internal.trend===against && (S.trend===against || c.dir*S.indicators?.momentumATR<0) &&
       T.trend===against && T.structure.internal.trend===against)
      return {code:"LOCAL",text:S.tf+(br===ext?" external ":" internal ")+br.kind+" "+br.dir+" through "+fmt(br.level,dg)+" holds with "+T.tf+" "+against+" structure"};
    return null;
  }
  function opportunity(hz, R, ctx) { const {cfg, sym, dg, px, now, spread, frames, asOf, news} = ctx, H = cfg.horizons[hz], f = v => fmt(v, dg);
    const C = R[H.ctx], S = R[H.set], T = R[H.trg], D = R.D1, base = {horizon:hz, tfs:{context:H.ctx, setup:H.set, trigger:H.trg}, status:STATUS.NONE, id:null, setup:null, plan:null, next:null, blocks:[], steps:[], others:[]};
    const short=hz==="scalp" || hz==="intraday";
    const required=[...new Set([H.ctx,H.set,H.trg,...(short?["D1","H4","H1"]:[])])];
    const miss = required.filter(tf => !R[tf]); if (miss.length) { base.blocks.push({code:"DATA", text:`not enough ${miss.map(t => TF_SAY[t]).join(" and ")} bars for the ${H.say} read`}); return base; }
    const live = frames[H.trg], age = now - live[live.length - 1][0] - TF_SEC[H.trg];
    const stale = required.find(tf => staleFrame(sym,R[tf],now,H.staleSec));
    if (stale || (ctx.feedT != null && (!Number.isFinite(ctx.feedT) || ctx.feedT > now || now-ctx.feedT > H.staleSec))) {
      base.blocks.push({code:"STALE", text:(stale || "quote") + " data is too old or has an invalid timestamp"}); return base;
    }
    if (ctx.invalid) { base.blocks.push({code:"DATA",text:ctx.invalid}); return base; }
    base.dataAgeSec = Math.max(0, Math.round(now - (ctx.feedT ?? live.at(-1)[0]))); base.trend = {daily:D ? D.trend : null, context:C.trend, setup:S.trend, trigger:T.trend};
    base.regime = S.regime;
    base.backdrop = {D1:D?.trend??null,H4:R.H4?.trend??null,H1:R.H1?.trend??null};
    base.session = session(now);
    const event=(news || []).find(n=>n && typeof n.cur==="string" && /^[A-Z]{3}$/.test(n.cur) && sym.includes(n.cur) && Number.isFinite(n.t) && Math.abs(n.t-now)<=1800);
    if (event) {
      base.blocks.push({code:"NEWS",text:"high-impact "+event.cur+" release within 30 minutes"});
      base.event={t:event.t,cur:event.cur,name:event.name};return base;
    }
    if(short && (!matchBars(S,T,dg) || !matchBars(C,S,dg))) {
      base.blocks.push({code:"SYNC",text:[C.tf,S.tf,T.tf].join("/")+" closed intervals or OHLC disagree"});return base;
    }
    base.steps = [
      {name:required.join("/")+" data and time checks",done:true},
      {name:S.tf+" strategy and location",done:false},
      {name:"Price reaches the area",done:false},
      {name:T.tf+" structural confirmation",done:false},
      {name:"Nearest target covers estimated costs and minimum R",done:false},
      {name:"Fresh entry, portfolio checks and paper record",done:false}];
    if (age > H.staleSec) { base.blocks.push({code:"STALE", text:`the last ${TF_SAY[H.trg]} bar is ${Math.round((now - live[live.length - 1][0]) / 60)} minutes old, so the market is closed or the data is late`}); return base; }
    const cs = []; const extra = [];
    if (D && D.n && short) { const y = D.bars[D.n - 1], from = y[0] + TF_SEC.D1; extra.push({dir:1, p:y[3], from, name:"yesterday's low", key:"pdl" + y[0]}, {dir:-1, p:y[2], from, name:"yesterday's high", key:"pdh" + y[0]}); }
    for (const dir of [1, -1]) { candSweep(S, T, dir, cfg, cs, extra); candPullback(S, T, dir, cfg, cs); candBreakout(S, T, dir, cfg, cs); candRange(S, T, dir, cfg, cs); }
    const lastI = T.n - 1;
    base.alternatives=[];
    const reject=(c,b)=>{
      const side=c.dir>0?"buy":"sell";
      if(!base.alternatives.some(x=>x.type===c.type && x.side===side && x.code===b.code))
        base.alternatives.push({type:c.type,side,code:b.code,reason:b.text});
    };
    for(let i=cs.length-1;i>=0;i--){
      const c=cs[i];
      if(c.state==="dead") continue;
      const local=short && localConflict(c,S,T,dg);
      const lost=c.type==="sweep" && !c.waiting && T.bars.slice(c.reclaimI+1,c.trig?c.trig.i+1:T.n).some(b=>c.dir*(b[4]-c.level.p)<=0);
      const fail=lost?{code:"RECLAIM",text:T.tf+" lost the reclaimed swing at "+f(c.level.p)}:null;
      if(c.state==="triggered"){
        c.setup=finalise(c,hz,R,ctx);
        if(!c.setup) {reject(c,{code:"TARGET",text:"missing confirmation history or structural target"});cs.splice(i,1);continue;}
        if(c.setup.live && (local || fail)){
          c.setup.blocks.unshift(local || fail);
          c.setup.status=STATUS.NONE;
        }
        if(c.setup.live) for(const b of c.setup.blocks) reject(c,b);
      } else {
        const {blocks,regime}=policy(c,S,C,R.H1,hz,T.bars.at(-1)[4]); c.marketRegime=regime;
        if(fail) blocks.unshift(fail);
        if(local) blocks.unshift(local);
        if(blocks.length){ for(const b of blocks) reject(c,b);cs.splice(i,1); }
      }
    }
    base.alternatives.sort((a,b)=>Number(b.code==="LOCAL")-Number(a.code==="LOCAL"));
    for(const [type,text] of Object.entries({range:"no active range boundary",breakout:"no recent range break and viable retest",pullback:"no intact trend zone",sweep:"no recent swing sweep with a viable reclaim"})){
      if(!cs.some(c=>c.type===type) && !base.alternatives.some(x=>x.type===type))
        base.alternatives.push({type,code:"ABSENT",reason:text});
    }
    const rank = c => c.state === "triggered" ? (c.setup.status===STATUS.ENTRY ? 6 : c.setup.live ? 3.5 : lastI - c.trig.i <= cfg.linger ? 3 : 0) : c.state === "tapped" ? 4 : c.state === "dead" ? (c.tapI >= 0 && lastI - c.deadI <= cfg.fresh ? 2 : 0) : c.state === "armed" ? 1 : 0;
    const when = c => c.state === "triggered" ? c.trig.i : c.state === "tapped" ? c.tapI : c.state === "dead" ? c.deadI : -Math.abs(px - (c.dir > 0 ? c.hi : c.lo));
    const ordered = cs.filter(c => rank(c) > 0).sort((p, q) => rank(q) - rank(p) || when(q) - when(p) || PREC[p.type] - PREC[q.type]);
    const pick = ordered[0];
    if(pick?.setup?.status===STATUS.ENTRY && ordered.some(c=>c.dir!==pick.dir && c.setup?.status===STATUS.ENTRY)){
      base.blocks.push({code:"CONFLICT",text:"simultaneous opposing entries"});return base;
    }
    if (!pick && base.alternatives[0]?.code!=="ABSENT") {
      const a=base.alternatives[0]; base.blocks.push({code:a.code,text:a.reason});base.steps[1].name=a.reason;return base;
    }
    if (!pick) { base.status = STATUS.SCAN; base.next = `a ${TF_SAY[H.set]} zone, range or swept level to work from`; return base; }
    // Keep all qualifying alternatives until the account and current quote are known.
    // No identity, step or boundary is borrowed from a different candidate.
    const active=ordered.filter(c=>c.setup?.status===STATUS.ENTRY || ["armed","tapped"].includes(c.state));
    const describe=pick=>detail(pick,{...base,steps:base.steps.map(x=>({...x})),blocks:[]});
    const best=describe(pick);
    if(active.length>1 || (active.length && !active.includes(pick))) best.choices=active.map(describe);
    best.others=ordered.slice(1,6).map(c=>({type:c.type,side:c.dir>0?"buy":"sell",state:c.state,where:c.where,status:c.setup?.status}));
    return best;

    function detail(pick,base) {
      base.strategy=pick.setup?.strategy || pick.type;
      base.marketRegime=pick.setup?.marketRegime || pick.marketRegime || S.regime.trend;
      const side = pick.dir > 0 ? "buy" : "sell", tfT = TF_SAY[H.trg];
      base.id = `${sym}|${hz}|${pick.type}|${side}|${pick.state === "triggered" ? T.bars[pick.trig.i][0] : pick.key}`;
      base.steps[1].done = true; base.steps[2].done = pick.tapI >= 0 || pick.state === "triggered"; base.steps[3].done = pick.state === "triggered";
      const flip = pick.dir > 0 ? T.flipUp : T.flipDown, area = pick.lo === pick.hi ? f(pick.lo) : `${f(pick.lo)} to ${f(pick.hi)}`;
      base.steps[1].name=S.tf+" "+pick.type+" at "+area;
      base.steps[2].name=T.tf+" contact with "+area;
      base.steps[3].name=T.tf+(pick.waiting?" reclaim then structural close":pick.trig?" "+pick.trig.br.kind+" at "+f(pick.trig.br.level):flip!=null?" close "+(pick.dir>0?"above ":"below ")+f(flip):" new swing and break");
      if (pick.state === "dead") { base.status = STATUS.INVALID; base.next = "a new place to trade from"; base.plan = `The ${side} idea at the ${pick.where} (${area}) failed: a ${tfT} candle closed through it.`; return base; }
      const boundary=pick.type==="breakout"?(pick.box.lo+pick.box.hi)/2:pick.type==="range"?(pick.dir>0?pick.box.lo:pick.box.hi):pick.dir>0?pick.lo:pick.hi;
      base.cancel=pick.waiting?"No reclaim within "+cfg.reclaim+" "+T.tf+" bars after the breach":T.tf+" close "+(pick.dir>0?"below ":"above ")+f(boundary);
      if (pick.state === "armed") { base.status = STATUS.SETUP; base.candidate = {type:pick.type, side, where:pick.where, lo:pick.lo, hi:pick.hi};
        base.next = `price to reach ${area}`; base.plan = `If price comes to the ${pick.where} at ${area} and a ${tfT} candle then closes ${pick.dir > 0 ? "above" : "below"} its last swing, that is a ${H.say} ${side}.`; return base; }
      if (pick.state === "tapped") { base.status = STATUS.CONFIRM; base.candidate = {type:pick.type, side, where:pick.where, lo:pick.lo, hi:pick.hi, trigger:flip};
        base.next = pick.waiting === "reclaim" ? `a ${tfT} close back ${pick.dir > 0 ? "above" : "below"} ${f(pick.lo)}` : flip != null ? `a ${tfT} close ${pick.dir > 0 ? "above" : "below"} ${f(flip)}` : `a new ${tfT} swing, then a close beyond it`;
        base.plan = `Price is at the ${pick.where} (${area}). I need ${base.next} before it is a ${side}.`; return base; }
      delete base.cancel;
      const s = pick.setup; base.setup = s; base.status = s.status; base.blocks = s.blocks;
      base.steps[4].name="First obstacle "+f(s.t1Chart)+" must clear costs and minimum R";
      base.next = s.status === STATUS.ENTRY ? `enter no worse than ${f(s.entryMax)}` : s.status === STATUS.MISSED ? "the next setup; this one has gone" : s.status === STATUS.INVALID ? "a new place to trade from" : "nothing: this one is blocked";
      return base; }

  }

  // Compare an immutable snapshot of alternatives before reserving any exposure.
  // Structural support is specific to the setup. R is measured to the FIRST obstacle.
  function select(read, assess, history, {research=false, only=null}={}) {
    const reject=(risk,code,text)=>({...risk,ok:false,lots:null,lossUsd:null,lossPct:null,
      blocks:[...risk?.blocks||[],{code,text}]});
    function review(o){
      const s=o.setup, entry=s && o.status===STATUS.ENTRY && s.status===STATUS.ENTRY && !o.blocks.length;
      let risk=s?assess(s):null;
      const prior=entry && history ? history(s) : null;
      if(prior?.supported===false) risk=reject(risk,"HISTORY","matched prior paper results were consistently unfavorable");
      const rr=risk?.plan?.rr?.[0], cost=risk?.plan?.cost?.totalRoundTripCost/risk?.plan?.risk;
      const valid=entry && read.spreadKnown===true && Number.isFinite(rr) && rr>=CFG.minRR && Number.isFinite(cost) && cost>=0;
      if(entry && risk?.ok && (risk.blocks?.length || !Number.isFinite(risk.lots) || risk.lots<=0))
        risk=reject(risk,"GATE","inconsistent risk approval");
      if(entry && !valid && risk && !risk.blocks?.length) risk=reject(risk,"NET_RR","verified cost and first-target reward required");
      const eligible=valid && !risk?.blocks?.length && (research || (risk?.ok && risk.lots>0));
      const watch=[STATUS.CONFIRM,STATUS.SETUP].includes(o.status) && !o.blocks.length;
      const stage=eligible ? 5 : watch ? (o.status===STATUS.CONFIRM?4:3) : entry?2 : o.id?1:0;
      const side=s?.side || o.candidate?.side, want=side==="buy"?"bull":"bear";
      const fit=s?.type==="range"?s.marketRegime==="range":s?.type==="sweep" && s.triggerKind==="CHoCH"?
        !!s.strongTrigger:s?.withSetup ?? o.trend?.setup===want;
      const confirmed=!!s?.strongTrigger;
      const align=s?.withContext ?? o.trend?.context===want;
      const metrics={horizon:o.horizon, strategy:o.strategy, regime:o.marketRegime, side,
        status:o.status, trigger:s?.triggerKind, level:s?.triggerLevel, displaced:confirmed, fit, align,
        netR:Number.isFinite(rr)?r2(rr):null,costR:Number.isFinite(cost)?r2(cost):null,prior,
        reason:o.blocks[0]?.text || risk?.blocks?.[0]?.text || (watch?o.next:null)};
      // Only prior, matched, sufficiently supported history can break an evidence tie.
      const key=[stage,Number(fit),Number(confirmed),Number(align),prior?.supported===true?prior.lowerR:0,
        valid?rr:0,valid?-cost:0];
      return {o,risk,metrics,eligible,key};
    }
    const compare=(a,b)=>{
      for(let i=0;i<a.key.length;i++) if(a.key[i]!==b.key[i]) return b.key[i]-a.key[i];
      return String(a.o.id||a.o.horizon).localeCompare(String(b.o.id||b.o.horizon));
    };
    const reasons=["confirmation and eligibility","regime and local structure","trigger displacement",
      "context alignment","matched forward evidence","net R to first obstacle","lower cost per R"];
    function explain(a,b) {
      const i=a.key.findIndex((x,i)=>x!==b.key[i]);
      return "Preferred "+a.o.horizon+" "+(a.o.strategy||"watch")+" on "+(reasons[i]||"an equivalent-evidence tie");
    }
    const groups=[];
    for(const [hz,base] of Object.entries(read.horizons)){
      if(only && hz!==only) continue;
      // Preserve the unmodified alternatives if a settings change rechecks this read.
      const all=(base.choices?.map(c=>({...c,steps:c.steps?.map(x=>({...x}))})) || [base]).map(review).sort(compare);
      const best=all[0];
      best.o.choices=base.choices;
      best.o.preference=null;
      best.rest=all.slice(1).map(x=>({...x.metrics,reason:x.metrics.reason || explain(best,x)}));
      groups.push(best);
    }
    groups.sort(compare);
    if(!groups.length) return null;
    const lead=groups[0];
    // Do not resolve an equally confirmed directional disagreement by payout alone.
    const conflict=lead.eligible && groups.some(x=>x.eligible && x.o.setup.dir!==lead.o.setup.dir &&
      x.key.slice(0,4).every((v,i)=>v===lead.key[i]));
    for(const x of groups){
      const o=x.o;
      if(x.eligible && (conflict || x!==lead)){
        const reason=conflict?"equally supported opposing horizons":explain(lead,x);
        x.metrics.reason=reason;
        x.risk=reject(x.risk,conflict?"CONFLICT":"ALTERNATIVE",reason);
      }
      o.comparison=x.metrics; o.runners=x.rest;
      if(x===lead && x.eligible && !conflict) {
        const next=groups[1];
        o.preference=next?.eligible?explain(lead,next):research?"Eligible for unsized study":"Only eligible horizon";
      }
      o.risk=x.risk;
      o.decision=decision(o,research && !x.risk?.blocks?.length?undefined:x.risk);
      read.horizons[o.horizon]=o;
    }
    read.auto=lead.o.horizon;
    return lead.eligible && !conflict ? lead.o : null;
  }

  // Chart bid coordinates. Signals pass frozen scans, the manual tool passes current scans.
  function obstacles(scans,dir,entry) {
    const out=[];
    const push=(p,name)=>{if(Number.isFinite(p) && dir*(p-entry)>0) out.push({p,name});};
    for (const X of new Set(scans)) { if (!X) continue; const tag = TF_SAY[X.tf];
      for (const s of (dir > 0 ? X.liqH : X.liqL)) push(s.p, `${tag} swing ${dir > 0 ? "high" : "low"}`);
      const obstacle=(z,name)=>{
        if(entry>=z.lo && entry<=z.hi) out.push({inside:true,lo:z.lo,hi:z.hi,name:tag+" "+name});
        else push(dir>0?z.lo:z.hi,tag+" "+name);
      };
      for(const z of X.zones) if(!z.broken && z.kind===(dir>0?"supply":"demand")) obstacle(z,z.kind+" zone");
      for(const l of X.levels) if(l.role===(dir>0?"resistance":"support")) obstacle(l,l.role+" with "+l.n+" touches"); }
    return out;
  }
  /* entry, stop, targets and status of a triggered candidate. Levels use only bars up to the trigger bar, so they never drift. */
  function finalise(c, hz, R, ctx) { const {cfg, dg, px, spread, asOf, sym} = ctx, H = cfg.horizons[hz], T = R[H.trg], dir = c.dir, f = v => fmt(v, dg), side = dir > 0 ? "buy" : "sell";
    const tb = T.bars[c.trig.i], cut = tb[0] + TF_SEC[H.trg], Sx = asOf(H.set, cut), Cx = asOf(H.ctx, cut), Dx = asOf("D1", cut);
    const H1 = hz==="scalp" || hz==="intraday" ? asOf("H1",cut) : null;
    const H4 = hz==="scalp" || hz==="intraday" ? asOf("H4",cut) : null;
    if(!Sx || !Cx || !Dx || ((hz==="scalp" || hz==="intraday") && (!H1 || !H4))) return null;
    const entry = tb[4], wS = Sx.atrLast, structure = c.structure(), rawStopChart = structure - dir * cfg.stopBuf * wS, rawRiskChart = dir * (entry - rawStopChart);
    const minDist = Number.isFinite(wS) && wS > 0 ? (cfg.minStopATR || 0) * wS : 0;
    const stopChart = rawRiskChart > 0 && minDist > 0 && rawRiskChart < minDist ? entry - dir * minDist : rawStopChart;
    const riskChart = dir * (entry - stopChart), Rm = riskChart + spread;
    const stop = dir > 0 ? stopChart : stopChart + spread;                                  // a sell is stopped on the ask, so its order sits one spread higher
    const selected=policy(c,Sx,Cx,H1,hz,entry);
    const blocks = selected.blocks, forIt = [], against = [], invalidIf = [];
    if(!ctx.spreadKnown) blocks.push({code:"SPREAD",text:"no execution spread available"});
    if(sym!=="BTCUSD" && new Date(cut*1000).getUTCHours()===21 && (hz==="scalp" || hz==="intraday"))
      blocks.push({code:"ROLLOVER",text:"short-duration FX and metal setups paused during the modeled rollover hour"});
    /* targets: the nearest things in the way, on the setup timeframe first, then the context timeframe */
    const lv = []; const push = (p, name) => { if (Number.isFinite(p) && dir * (p - entry) > 0) lv.push({p, name}); };
    for (const z of obstacles([Sx,Cx],dir,entry)) {
      if (z.inside) blocks.push({code:"OBSTACLE",text:"entry is inside "+z.name+" "+f(z.lo)+" to "+f(z.hi)});
      else push(z.p,z.name);
    }
    if (c.type === "range") { push(c.mid, "middle of the range"); push(c.farEdge, "far side of the range"); }
    lv.sort((p, q) => dir * (p.p - q.p));
    const t1=lv[0];
    if (!t1) return null; // No structural destination, no priced setup.
    const far = lv.find(x => dir * (x.p - t1.p) >= 10**-dg), t2 = far || t1;
    const rr1 = (dir * (t1.p - entry) - spread) / Rm, rr2 = (dir * (t2.p - entry) - spread) / Rm;
    if (spread > 0 && riskChart < cfg.minStopSpread * spread) blocks.push({code:"SPREAD", text:`the stop is only ${r2(riskChart / spread)} spreads wide; under ${cfg.minStopSpread} the cost eats the trade`});
    if (!(riskChart > 0)) blocks.push({code:"STOP", text:"the trigger closed beyond its own stop"});
    if (rr1 < cfg.minRR) blocks.push({code:"RR", text:`the first obstacle (${t1.name} at ${f(t1.p)}) is only ${r2(Math.max(rr1, 0))} times the risk away after spread alone`});
    /* what happened since the trigger */
    let hitStop = false, hitT1 = false; for (let u = c.trig.i + 1; u < T.n && !hitStop && !hitT1; u++) { const b = T.bars[u]; if (dir > 0 ? b[3] <= stopChart : b[2] >= stopChart) hitStop = true; else if (dir > 0 ? b[2] >= t1.p : b[3] <= t1.p) hitT1 = true; }
    if (!hitStop && !hitT1) { if (dir > 0 ? px <= stopChart : px >= stopChart) hitStop = true; else if (dir > 0 ? px >= t1.p : px <= t1.p) hitT1 = true; }
    const ageBars = T.n - 1 - c.trig.i, moved = Rm > 0 ? dir * (px - entry) / Rm : 0, entryMax = entry + dir * cfg.chase * Rm;
    const status = hitStop ? STATUS.INVALID : hitT1 || ageBars > 0 || ctx.now >= cut + TF_SEC[H.trg] || moved > cfg.chase ? STATUS.MISSED : blocks.length ? STATUS.NONE : STATUS.ENTRY;
    const live = status === STATUS.ENTRY || (status === STATUS.NONE && !hitStop && !hitT1 && ageBars === 0 && moved <= cfg.chase);
    const want = dir > 0 ? "bull" : "bear", withContext = Cx.trend === want, withSetup = Sx.trend === want, withDaily = Dx ? Dx.trend === want : null, word = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    forIt.push(`${TF_SAY[H.trg]} candle closed ${dir > 0 ? "above" : "below"} ${f(c.trig.br.level)} (${c.trig.br.kind === "CHoCH" ? "change of character" : "break of structure"})`);
    forIt.push(c.type === "sweep" ? `price ran through ${c.level.name} at ${f(c.level.p)} and came straight back` : c.type === "pullback" ? `price came back to the ${c.where} ${f(c.lo)} to ${f(c.hi)} and held` : c.type === "breakout" ? `the range broke ${dir > 0 ? "up" : "down"} and the retest of ${f(dir > 0 ? c.box.hi : c.box.lo)} held` : `price turned at the ${c.where}`);
    if (withContext) forIt.push(`the ${TF_SAY[H.ctx]} trend is ${word(Cx.trend)}, the same way`); else against.push(`the ${TF_SAY[H.ctx]} trend is ${word(Cx.trend)}, so this is a countertrend ${side}`);
    if(H4?.trend) (H4.trend===want?forIt:against).push("four hour structure is "+word(H4.trend));
    if(hz==="scalp" && H1?.trend) (H1.trend===want?forIt:against).push("hourly structure is "+word(H1.trend));
    if(c.type==="pullback" && Sx.indicators?.alignment===want) forIt.push("setup EMA 20 and 50 align with the move");
    if (H.ctx !== "D1" && withDaily != null) (withDaily ? forIt : against).push(`the daily trend is ${word(Dx.trend)}`);
    if (c.trig.br.disp) forIt.push("the confirming candle was a strong one"); if (spread > 0 && Rm > 0) (spread / Rm > 0.15 ? against : forIt).push(`the spread is ${Math.round(100 * spread / Rm)} percent of the risk`);
    if (Sx.regime.vol === "volatile") against.push(`${TF_SAY[H.set]} volatility is high`);
    invalidIf.push(`price ${dir > 0 ? "falls to" : "rises to"} ${f(stop)}`, `not at the first target within ${H.timeStop} ${TF_SAY[H.trg]} candles`);
    return {symbol:sym,strategy:selected.strategy,marketRegime:selected.regime,type:c.type, side, dir, horizon:hz, status, live, blocks, id:`${sym}|${hz}|${c.type}|${side}|${tb[0]}`,
      contextTf:H.ctx, setupTf:H.set, triggerTf:H.trg, withContext, withSetup, withDaily, trendFollowing:withContext, where:c.where, zone:{lo:c.lo, hi:c.hi},
      confirmedT:cut, triggerBarT:tb[0], ageBars, ageSec:Math.max(0, Math.round(ctx.now - cut)),
      entry, entryMax, stop, stopChart, t1:dir > 0 ? t1.p : t1.p + spread, t1Chart:t1.p, t1Name:t1.name, t2:dir > 0 ? t2.p : t2.p + spread, t2Chart:t2.p, t2Name:t2.name, singleTarget:!far, fallbackTarget:false,
      risk:Rm, riskChart, spread, spreadR:Rm > 0 ? r2(spread / Rm) : null, rr1:r2(rr1), rr2:r2(rr2), moved:r2(moved),
      timeStopBars:H.timeStop, expiresT:cut + H.timeStop * TF_SEC[H.trg], holdMin:H.hold, session:session(cut),
      regime:{setup:Sx.regime, context:Cx.regime}, strongTrigger:!!c.trig.br.disp, triggerKind:c.trig.br.kind, triggerLevel:c.trig.br.level,
      evidenceKey:`${hz}|${c.type}|${withContext ? "with" : "counter"}`, reasonsFor:forIt, against, invalidIf}; }

  const session = t => { const h = new Date(t * 1000).getUTCHours(); return h < 7 ? "Asia" : h < 12 ? "London" : h < 16 ? "Overlap" : h < 21 ? "New York" : "Late"; };

  /* ---- the whole read ---- */
  function read(sym, frames, opts) { opts = opts || {}; const cfg = opts.config || CFG, cache = opts.cache || null, R = {};
    const now = Number.isFinite(opts.now) ? opts.now : Math.floor(Date.now() / 1000);
    const closedTo = (tf, cut = now) => { const fr = frames[tf]; if (!fr || fr.length < 2) return null;
      // Live providers include one forming bar. Replay supplies a closed-only prefix.
      let j = fr.length - (opts.closedOnly ? 1 : 2);
      if (cut != null) { const sec = TF_SEC[tf]; while (j >= 0 && fr[j][0] + sec > cut) j--; } if (j + 1 < cfg.minBars) return null;
      const from = Math.max(0, j + 1 - cfg.win[tf]), key = sym + "|" + tf + "|" + fr[j][0] + "|" + (j + 1 - from) + "|" + cfg.id + "|" + (opts.volumeKind || "");
      const hit = cache?.get(key);
      // Corrections can arrive with the same timestamps. Compare all closed bars on a cache hit.
      if (hit && hit.bars.every((b,i) => b.length === fr[from+i].length && b.every((x,k) => x === fr[from+i][k]))) return hit;
      const bars = fr.slice(from, j + 1);
      const out = scan(cache ? bars.map(b => b.slice()) : bars, tf, cfg, opts.volumeKind); if (cache) { cache.set(key, out); if (cache.size > 400) cache.delete(cache.keys().next().value); } return out; };
    for (const tf of TFS) R[tf] = closedTo(tf);
    const low = ["M1", "M5", "M15", "H1", "H4", "D1"].find(tf => frames[tf] && frames[tf].length), lf = low ? frames[low] : null;
    const px = Number.isFinite(opts.bid) ? opts.bid : lf ? lf[lf.length - 1][4] : NaN, dg = opts.digits == null ? 5 : opts.digits;
    const spread = Number.isFinite(opts.spread) ? Math.max(0, opts.spread) : Number.isFinite(opts.ask) && Number.isFinite(opts.bid) ? Math.max(0, opts.ask - opts.bid) : Math.max(0, opts.typicalSpread || 0);
    const invalid = !(Number.isFinite(px) && px > 0) || (opts.bid != null && !Number.isFinite(opts.bid)) ||
      (opts.ask != null && (!Number.isFinite(opts.ask) || !(opts.ask >= opts.bid))) ||
      (opts.spread != null && (!Number.isFinite(opts.spread) || opts.spread < 0)) ||
      TFS.some(tf => frames[tf]?.at(-1)?.[0] > now) ? "inconsistent quote or future bar" : null;
    const spreadKnown=Number.isFinite(opts.spread) || (Number.isFinite(opts.ask) && Number.isFinite(opts.bid));
    const ctx = {cfg, sym, dg, px, now, spread, frames, spreadKnown, invalid, feedT:opts.feedT, news:opts.news || [], asOf:(tf, cut) => closedTo(tf, cut)};
    const horizons = {}; for (const hz in cfg.horizons) {
      const o=horizons[hz]=opportunity(hz,R,ctx);
      o.decision=decision(o);
    }
    const score = o => ({[STATUS.ENTRY]:5, [STATUS.CONFIRM]:4, [STATUS.SETUP]:3, [STATUS.NONE]:o.setup ? 2 : 0, [STATUS.MISSED]:1, [STATUS.INVALID]:1, [STATUS.SCAN]:0}[o.status] || 0);
    const auto = Object.keys(horizons).reduce((best, hz) => score(horizons[hz]) > score(horizons[best]) ? hz : best);
    const D = R.D1, lastBreak = D && D.breaks.length ? D.breaks[D.breaks.length - 1] : null;
    return {version:VERSION, config:cfg.id, symbol:sym, digits:dg, price:px, spread, spreadKnown, now, tf:R, horizons, auto,
      daily:{trend:D ? D.trend : null, level:lastBreak ? lastBreak.level : null, since:lastBreak ? lastBreak.t : null, kind:lastBreak ? lastBreak.kind : null}}; }

  /* ---- what to draw on one timeframe tab: only that timeframe's own structure ---- */
  function overlay(read, tf) { const S = read.tf[tf]; if (!S) return {swings:[], breaks:[], sweeps:[], zones:[], levels:[], box:null, notes:[]};
    const box = S.box && (S.box.endI == null || S.n - 1 - S.box.endI <= 12) ? {t0:S.box.startT, t1:S.box.endI == null ? null : S.bars[S.box.endI][0], hi:S.box.hi, lo:S.box.lo, out:S.box.out} : null;
    return {swings:S.swings.slice(-8).map(s => ({t:s.t, price:s.p, kind:s.kind, label:s.label})),
      breaks:S.breaks.slice(-3).map(x => ({t:x.t, from:x.swingT, price:x.level, dir:x.dir, kind:x.kind})),
      sweeps:S.sweeps.slice(-2).filter(x => S.n - 1 - x.i <= 40).map(x => ({t:x.t, price:x.level, extreme:x.extreme, side:x.side})),
      zones:S.zones.filter(z => !z.broken).slice(-2).map(z => ({lo:z.lo, hi:z.hi, kind:z.kind, time:z.t, label:`${TF_SAY[tf]} ${z.kind}`, taps:z.taps})),
      levels:S.levels.slice().sort((p, q) => Math.abs(p.p - read.price) - Math.abs(q.p - read.price)).slice(0, 4).map(l => ({price:l.p, touches:l.n, lo:l.lo, hi:l.hi, role:l.role, flip:l.flip, retest:l.retest})), box,
      notes:[`${TF_SAY[tf]} trend: ${S.trend === "bull" ? "up" : S.trend === "bear" ? "down" : "unclear"}`, S.regime.trend ? `moving in a ${S.regime.trend === "trend" ? "trend" : S.regime.trend === "range" ? "range" : "mixed way"}, volatility ${S.regime.vol || "unknown"}` : ""].filter(Boolean)}; }

  /* ---- plain spoken sentences for one horizon ---- */
  function say(read, hz, name) { const o = read.horizons[hz], dg = read.digits, f = v => fmt(v, dg), nm = name || read.symbol, H = CFG.horizons[hz], lines = [], w = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    lines.push(`On the daily, ${nm} is ${read.daily.trend ? "trending " + w(read.daily.trend) : "without a clear trend"}${read.daily.level != null ? ` since the break at ${f(read.daily.level)}` : ""}.`);
    if (o.trend) lines.push(`For the ${H.say} read I use the ${TF_SAY[H.ctx]}, which is ${w(o.trend.context)}, the ${TF_SAY[H.set]}, which is ${w(o.trend.setup)}, and the ${TF_SAY[H.trg]} for the entry.`);
    const s = o.setup;
    if (o.shown===STATUS.MANAGE) return lines.concat("An existing paper position is being tracked.");
    if (o.status===STATUS.ENTRY && o.decision!=="READY") {
      lines.push(o.decision==="WAIT"?"Paper risk checks are pending.":"No trade. The paper risk gate did not clear this setup.");
      return lines;
    }
    if (o.status === STATUS.SCAN) lines.push(`Nothing to work from on the ${H.say} yet. I am scanning for ${o.next}.`);
    else if (o.status === STATUS.SETUP || o.status === STATUS.CONFIRM || (o.status === STATUS.INVALID && !s)) lines.push(o.plan);
    else if (o.blocks.length && !s) lines.push(`No ${H.say} read: ${o.blocks[0].text}.`);
    else if (s) { lines.push(`${s.status === STATUS.ENTRY ? (o.decision==="READY"?"Paper entry confirmed":"Pattern confirmed, entry not approved") : s.status === STATUS.MISSED ? "Entry missed" : s.status === STATUS.INVALID ? "Setup invalidated" : "No trade"}: a ${H.say} ${s.side}${s.trendFollowing ? " with the " + TF_SAY[H.ctx] + " structure" : ", against the " + TF_SAY[H.ctx] + " trend"}, from the ${s.where}.`);
      lines.push(`Signal close ${f(s.entry)}, stop loss ${f(s.stop)}, first target ${f(s.t1)}, which is ${s.rr1} times the risk after the spread, second target ${s.singleTarget?"unavailable":f(s.t2)}.`);
      if (s.status === STATUS.ENTRY && o.decision!=="READY") lines.push(o.risk?.blocks?.[0]?.text || "Paper approval missing.");
      else if (s.status === STATUS.ENTRY) lines.push(`Review bid limit ${f(s.entryMax)}. A fresh quote and risk approval are still required.`);
      else if (s.status === STATUS.MISSED) lines.push("Price has already moved on or too much time has passed, so I do not chase it.");
      else if (s.status === STATUS.INVALID) lines.push("Price reached the stop level, so that idea is finished.");
      else lines.push(`I block it because ${s.blocks.map(b => b.text).join(", and ")}.`);
      if (s.against.length && s.status === STATUS.ENTRY) lines.push(`Against it: ${s.against.slice(0, 2).join("; ")}.`); }
    return lines.filter(Boolean); }

  return {VERSION, CFG, STATUS, policy, decision, select, staleFrame, matchBars, bands, obstacles, localConflict, TF_SEC, TF_SAY, TF_TAG, TFS, read, scan, events, overlay, say, atr, pivots, session, fmt};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KEngine;
