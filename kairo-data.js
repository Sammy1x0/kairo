/* Price sources for six timeframes (D1, H4, H1, M15, M5, M1). The multi-timeframe read (KEngine) is computed here from
   those bars; the old checklist (Kairo.analyse) is still computed, but only for the "Other reads" list.
   On the PC (localhost) bars come from MetaTrader 5 through the local read-only server.
   Anywhere else: forex from Twelve Data (the user's own free key, kept in this browser only), bitcoin and a
   gold stand-in (PAXG, a gold-backed token) from Binance's public market-data API (no key). */
"use strict";
const KData = (() => {
  const LOCAL = typeof location!=="undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && !location.search.includes("feed=1"), KEY = "kairo_feed_key", cache = {}, quotes = {}; let goldPaid = null;
  const BIN = {XAUUSD:"PAXGUSDT", BTCUSD:"BTCUSDT"}, BI = {D1:["1d", 400], H4:["4h", 400], H1:["1h", 500], M15:["15m", 700], M5:["5m", 320], M1:["1m", 320]}, TI = {D1:["1day", 300], H4:["4h", 400], H1:["1h", 500], M15:["15min", 700], M5:["5min", 320], M1:["1min", 320]};
  /* TYPICAL spread in price units, used only when the feed gives no ask price (Binance, Twelve Data). EURUSD, GBPUSD and XAUUSD are the
     broker's own typical values (config/broker_specs.json, synced from MT5 2026-12-10). The rest are assumed round figures, not measured. */
  const TYPICAL = {EURUSD:.00008, GBPUSD:.0001, XAUUSD:.26, USDJPY:.012, AUDUSD:.00012, NZDUSD:.00016, USDCAD:.00016, USDCHF:.00014, BTCUSD:30}, MEASURED = ["EURUSD", "GBPUSD", "XAUUSD"];
  const FAST = ["M5", "M1"], sec = () => Math.floor(Date.now() / 1000);
  const digits = s => s === "XAUUSD" || s === "BTCUSD" ? 2 : s.endsWith("JPY") ? 3 : 5;
  const key = () => { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } };
  const setKey = v => { try { v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY); } catch (e) {} };
  const symbols = () => Object.keys(Kairo.NAMES);
  const needsKey = s => !LOCAL && !BIN[s];
  // Payloads contain UTC seconds and real OHLC prices. Reject a bad series as a unit.
  function validateFrames(frames, required = [], asOf = sec()) {
    if (!frames || typeof frames !== "object" || Array.isArray(frames)) throw Error("missing price frames");
    for (const tf of required) if (!frames[tf]?.length) throw Error("missing " + tf + " candles");
    for (const [tf, bars] of Object.entries(frames)) {
      if (!Object.hasOwn(BI, tf) || !Array.isArray(bars)) throw Error("unsupported price frame");
      let prev = -1;
      for (const b of bars) {
        if (!Array.isArray(b) || b.length < 5 || !Number.isSafeInteger(b[0]) || b[0] <= prev || b[0] > asOf ||
            ![b[1], b[2], b[3], b[4]].every(x => Number.isFinite(x) && x > 0) ||
            b[2] < Math.max(b[1], b[4]) || b[3] > Math.min(b[1], b[4])) throw Error("invalid " + tf + " candle or timestamp");
        prev = b[0];
      }
    }
    return frames;
  }
  function validateRaw(raw) {
    if (!Number.isFinite(raw?.feedT) || raw.feedT <= 0 || raw.feedT > sec()) throw Error("invalid quote timestamp");
    if ((raw.bid != null && !(Number.isFinite(raw.bid) && raw.bid > 0)) ||
        (raw.ask != null && (!Number.isFinite(raw.ask) || raw.bid == null || raw.ask < raw.bid))) throw Error("invalid bid or ask");
    validateFrames(raw.frames, ["D1","H4","H1","M15"], raw.feedT);
    return raw;
  }
  async function j(url) { const c = new AbortController(), tm = setTimeout(() => c.abort(), 15000); let r; try { r = await fetch(url, {signal:c.signal}); } catch (e) { throw new Error("the price feed did not answer in time"); } finally { clearTimeout(tm); } const d = await r.json().catch(() => null);
    if (!r.ok && !(d?.status === "error" && d.code === r.status)) throw Error("price feed HTTP " + r.status);
    if (!d) throw new Error("the price feed sent nothing readable"); return d; }
  async function binance(sym) { const fr = {};
    await Promise.all(Object.entries(BI).map(async ([tf, [iv, n]]) => { const d = await j(`https://data-api.binance.vision/api/v3/klines?symbol=${BIN[sym]}&interval=${iv}&limit=${n}`);
      if (!Array.isArray(d)) throw new Error(d.msg || "the price feed refused the request"); fr[tf] = d.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4], +k[5]]); }));
    return {frames:fr, bid:null, feedT:sec(), volumeKind:"traded", source:sym === "XAUUSD" ? "Binance PAXG (gold token, a stand-in for spot gold; can sit a few dollars away from your broker)" : "Binance BTC/USDT"}; }
  const TTL = {D1:3600e3, H4:1800e3, H1:600e3, M15:100e3, M5:100e3, M1:50e3}, tfc = {};
  async function twelve(sym) { const k = key(); if (!k) { const e = new Error("I need your price feed key for forex. Open Settings to add it."); e.needKey = true; throw e; }
    const fr = {}, s = sym.slice(0, 3) + "/" + sym.slice(3);
    for (const [tf, [iv, n]] of Object.entries(TI)) { const ck = sym + tf, hit = tfc[ck]; if (hit && Date.now() - hit.t < TTL[tf]) { fr[tf] = hit.v; continue; }
      const d = await j(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(s)}&interval=${iv}&outputsize=${n}&timezone=UTC&order=asc&apikey=${encodeURIComponent(k)}`);
      if ((d.status === "error" || !d.values) && hit && d.code === 429) { fr[tf] = hit.v; continue; }   // limit hit: keep the bars we already have
      if ((d.status === "error" || !d.values) && FAST.includes(tf) && d.code !== 401) continue;           // no fast bars from this plan right now: that horizon reports a data block
      if (d.status === "error" || !d.values) { const e = new Error(d.code === 429 ? "the free price feed is at its per-minute limit, so try again shortly" : d.code === 401 ? "the price feed key was not accepted. Open Settings to check it" : (d.message || "the price feed refused the request").split(".")[0]); e.needKey = d.code === 401; throw e; }
      fr[tf] = d.values.map(v => [Date.parse(v.datetime.replace(" ", "T") + (v.datetime.length > 10 ? "Z" : "T00:00:00Z")) / 1000, +v.open, +v.high, +v.low, +v.close]); validateFrames({[tf]:fr[tf]}, [tf]); tfc[ck] = {t:Date.now(), v:fr[tf]}; }
    return {frames:fr, bid:null, feedT:sec(), source:"Twelve Data (not your broker's feed; prices can differ slightly)"}; }
  async function local(sym) { const d = await j("/api/candles?fast=1&symbol=" + sym); if (d.error) throw new Error(d.error); return {frames:d.frames, bid:d.bid, ask:d.ask, feedT:d.t || sec(), source:"MetaTrader 5 on this PC"}; }
  /* The laptop publishes the broker's own candles every few minutes while MT5 is open. When that file is fresh it is used first, so the phone reads the same chart as MT5. */
  const GH = "https://api.github.com/repos/Sammy1x0/kairo/contents/", RAW = "https://raw.githubusercontent.com/Sammy1x0/kairo/feed/"; let bk = null, bkT = 0, lv = null, lvT = 0, fa = null, faT = 0, faAt = 0, lvOk = 0; const tails = {};
  async function feedFile(name, viaApi) { const c = new AbortController(), tm = setTimeout(() => c.abort(), 12000);
    try { let r = viaApi ? await fetch(GH + name + "?ref=feed", {headers:{accept:"application/vnd.github.raw+json"}, signal:c.signal, cache:"no-store"}).catch(() => null) : null;
      if (!r || !r.ok) r = await fetch(RAW + name, {signal:c.signal}); const feed = r.ok ? await r.json() : null;
      return sanitize(name,feed); } catch (e) { return null; } finally { clearTimeout(tm); } }
  function sanitize(name,feed) {
      if (!feed?.symbols || !Number.isFinite(feed.t) || feed.t > sec() || feed.t <= 0) return null;
      // Quarantine one corrupt symbol without dropping its neighbours or poisoning minute tails.
      for (const [sym, row] of Object.entries(feed.symbols)) {
        try {
          if (!row || (row.symbol && row.symbol !== sym)) throw Error("wrong instrument");
          const frames = name === "mt5.json" ? row.frames : Object.fromEntries(Object.entries(row).filter(([k]) => Object.hasOwn(BI,k)));
          validateFrames(frames, name === "mt5.json" ? ["D1","H4","H1","M15"] : [], feed.t);
          if (row.bid != null && !(Number.isFinite(row.bid) && row.bid > 0)) throw Error("bad bid");
          if (row.ask != null && (!Number.isFinite(row.ask) || row.bid == null || row.ask < row.bid)) throw Error("bad ask");
        } catch { delete feed.symbols[sym]; }
      }
      return feed;
  }
  /* newest bars from the minute file replace or extend the tail of the full chart */
  const merge = (full, tail) => { if (!tail || !tail.length || !full.length || tail[0][0] > full[full.length - 1][0]) return full; const out = full.slice();   /* a tail that starts after the full file's last (forming) bar would leave a hole: keep the full file */ for (const b of tail) { while (out.length && out[out.length - 1][0] >= b[0]) out.pop(); out.push(b); } return out; };
  /* fast bars: fast.json holds 300 bars and is fetched once per five-minute candle; live.json brings the last 3 bars every minute. The minute tails are
     kept and laid over the big file. Bars older than the big file's last (still forming) bar come from the big file, newer ones from the tails. */
  const keepTail = (sym, tf, tail) => { if (!Array.isArray(tail) || !tail.length) return; const k = sym + tf, old = tails[k] && tails[k].length && tail[0][0] <= tails[k][tails[k].length - 1][0] ? tails[k] : [], m = new Map(old.map(b => [b[0], b]));   /* a minute file that does not reach back to the kept tail (a missed file) starts the tail afresh */ for (const b of tail) m.set(b[0], b); tails[k] = [...m.values()].sort((p, q) => p[0] - q[0]).slice(-90); };
  const overlay = (full, tail) => { if (!tail || !tail.length || !full.length || tail[0][0] > full[full.length - 1][0]) return full; const cut = full[full.length - 1][0], m = new Map(full.map(b => [b[0], b])); for (const b of tail) if (b[0] >= cut) m.set(b[0], b); return [...m.values()].sort((p, q) => p[0] - q[0]); };
  async function broker(sym) { const now = Date.now(), slot = Math.floor((now / 1000 - 25) / 900);   // all bars: once per 15-minute candle (and on start); the small live file: about once a minute
    const gap = lvOk && now - lvOk > 170000, fslot = Math.floor((now / 1000 - 20) / 300), jobs = [];              // gap: minute files were missed (the tab slept), so the tails have a hole: take the big fast file again
    if (!bk || slot !== bkT) jobs.push(feedFile("mt5.json", true).then(j => { if (j && j.symbols && (!bk || j.t >= bk.t)) bk = j; if (j) bkT = slot; }));
    if (now - lvT > 55000) { lvT = now; jobs.push(feedFile("live.json", true).then(j => { if (j && j.symbols && (!lv || j.t >= lv.t)) { lv = j; lvOk = now; for (const s in j.symbols) for (const tf of FAST) keepTail(s, tf, j.symbols[s][tf]); } })); }
    if (fslot !== faT || (gap && now - faAt > 60000)) { faT = fslot; faAt = now; jobs.push(feedFile("fast.json", true).then(j => { if (j && j.symbols && (!fa || j.t >= fa.t)) fa = j; })); }   // older feed programs do not publish it: then the scalp and intraday reads report missing data
    await Promise.all(jobs);
    return snapshot(sym,bk,lv,fa,tails);
  }
  // Same merge rules in the browser and the scheduled observer, even on feed lag.
  function snapshot(sym,bk,lv,fa,tails) {
    const now=Date.now();
    const d = bk && bk.symbols[sym]; if (!d) return null; const l = lv && lv.t >= bk.t && lv.symbols[sym]?.bid != null && lv.symbols[sym], t = l ? lv.t : bk.t; if (now / 1000 - t > 1500) return null;
    const frames = {}; for (const tf in d.frames) if (!FAST.includes(tf)) frames[tf] = l ? merge(d.frames[tf], l[tf]) : d.frames[tf];
    const f = fa && fa.symbols[sym]; if (f) for (const tf of FAST) if (Array.isArray(f[tf]) && f[tf].length) frames[tf] = overlay(f[tf], lv && lv.t>=fa.t ? (tails?.[sym+tf] || lv.symbols[sym]?.[tf]) : null);
    const q = f && fa.t > t && Number.isFinite(f.ask) && Number.isFinite(f.bid) ? f : l || d;      // bid and ask must come from the same file
    return {frames, bid:q.bid, ask:q.ask ?? null, feedT:q === f ? fa.t : t, broker:true, live:!!l, source:"Your broker's MT5 chart, updated " + new Date((q===f?fa.t:t) * 1000).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:false}) + " your time"}; }
  const pending = new Map();
  function read(sym) {
    if (!pending.has(sym)) pending.set(sym, load(sym).finally(() => pending.delete(sym)));
    return pending.get(sym);
  }
  async function load(sym) { const hit = cache[sym]; const fast = LOCAL || (BIN[sym] && !(sym === "XAUUSD" && goldPaid)); let raw = hit && Date.now() - hit.t < (hit.raw.broker ? 20000 : fast ? 12000 : 110000) ? hit.raw : null;
    if (!raw && !LOCAL) { raw = await broker(sym); if (raw) cache[sym] = {t:Date.now(), raw:validateRaw(raw)}; }   // MT5 and Binance have no tight limit; the free forex feed does
    if (!raw) { if (LOCAL) raw = await local(sym);
      else if (sym === "XAUUSD" && key() && goldPaid !== false) { try { raw = await twelve(sym); raw.source = "Twelve Data spot gold"; goldPaid = true; } catch (e) { goldPaid = false; raw = await binance(sym); } }   // spot gold needs a paid feed plan; otherwise the token stand-in
      else raw = await (BIN[sym] ? binance(sym) : twelve(sym)); cache[sym] = {t:Date.now(), raw:validateRaw(raw)}; }
    const dg = digits(sym), show = {D1:160, H4:160, H1:160, M15:192, M5:192, M1:192}, m = raw.frames.M15, d = raw.frames.D1;
    const lastPx = raw.bid != null ? raw.bid : m[m.length - 1][4];
    const closed = Object.fromEntries(Object.entries(raw.frames).map(([tf,b]) => [tf,b.slice(0,-1)]));
    const r = {symbol:sym, name:Kairo.NAMES[sym] || sym, digits:dg, price:lastPx, desk:Kairo.desk(closed, lastPx, dg), speech:[]};
    r.candles = {}; for (const tf in raw.frames) r.candles[tf] = raw.frames[tf].slice(-show[tf]);
    const barEnd = raw.frames.M1 && raw.frames.M1.length ? raw.frames.M1[raw.frames.M1.length - 1][0] + 60 : m[m.length - 1][0] + 900;
    r.frames = raw.frames; r.feedT = raw.broker ? (raw.feedT || sec()) : Math.min(raw.feedT || sec(), barEnd); Object.assign(r, engine(sym, raw)); try { r.move = moveOf(raw); } catch (e) { r.move = null; }
    try { r.newsRead = typeof KNews !== "undefined" ? KNews.read(sym, released(), sec()) : null; } catch (e) { r.newsRead = null; }   // context only: no status changes
    r.as_of_utc = new Date().toISOString().slice(0, 19).replace("T", " "); r.every = raw.broker ? (raw.live ? 60 : 300) : fast ? 15 : 120; r.broker = !!raw.broker; r.source = raw.source; r.data_age_min = Math.round((Date.now() / 1000 - m[m.length - 1][0]) / 60);
    if (r.engineError || r.data_age_min > 45) { r.verdict = "NO TRADE"; r.setup = null; r.speech.push(r.engineError || "The last price bar is old, so the market is closed or the data is stale. No trade."); }
    if (d.length > 1) quotes[sym] = {symbol:sym, price:r.price, chg:Math.round((r.price / d[d.length - 2][4] - 1) * 10000) / 100, digits:dg};
    return r; }
  /* the multi-timeframe read. The spread is ask minus bid when the feed has both; otherwise the TYPICAL table above, and the page says so. */
  const ecache = {};
  function engine(sym, raw) { const known = Number.isFinite(raw.bid) && Number.isFinite(raw.ask) && raw.ask >= raw.bid, typ = TYPICAL[sym] || 0;
    const spreadNote = known ? "live spread from the feed" : typ ? "typical spread" + (MEASURED.includes(sym) ? " (the broker's usual figure, not live)" : " (an assumed figure, not live)") : "spread unknown";
    if (typeof KEngine === "undefined") return {mtf:null, spreadNote, engineError:"Analysis unavailable. No trade."};
    const opts = {volumeKind:raw.volumeKind, digits:digits(sym), feedT:raw.feedT, news:events(), cache:ecache[sym] || (ecache[sym] = new Map())}; if (Number.isFinite(raw.bid)) opts.bid = raw.bid; if (known) opts.spread = raw.ask - raw.bid; else opts.typicalSpread = typ;
    let mtf = null; try { mtf = KEngine.read(sym, raw.frames, opts); } catch (e) { return {mtf:null, spreadNote, engineError:"Analysis failed. No trade."}; }
    return {mtf, spreadNote}; }
  /* fast charts (M5, M1) for viewing only, when the main source has no such bars (an older broker feed). The read does not use these. */
  const XI = {M5:["5m", "5min"], M1:["1m", "1min"]}, xc = {};
  async function extra(sym, tf) { const ck = sym + tf, hit = xc[ck]; if (hit && Date.now() - hit.t < (LOCAL ? 20000 : 55000)) return hit.v; let v;
    if (LOCAL) { const d = await j("/api/extra?symbol=" + sym + "&tf=" + tf); if (d.error) throw new Error(d.error); v = d.bars; }
    else if (BIN[sym] && !(sym === "XAUUSD" && goldPaid)) { const d = await j(`https://data-api.binance.vision/api/v3/klines?symbol=${BIN[sym]}&interval=${XI[tf][0]}&limit=200`); if (!Array.isArray(d)) throw new Error("the price feed refused the request"); v = d.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]); }
    else { const d = await j(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(sym.slice(0, 3) + "/" + sym.slice(3))}&interval=${XI[tf][1]}&outputsize=200&timezone=UTC&order=asc&apikey=${encodeURIComponent(key())}`);
      if (d.status === "error" || !d.values) { if (hit) return hit.v; throw new Error(d.code === 429 ? "the free price feed is at its per-minute limit, so try again shortly" : "the price feed refused the request"); }
      v = d.values.map(x => [Date.parse(x.datetime.replace(" ", "T") + "Z") / 1000, +x.open, +x.high, +x.low, +x.close]); }
    validateFrames({[tf]:v}, [tf]); xc[ck] = {t:Date.now(), v}; return v; }
  async function tape() { if (LOCAL) return j("/api/ticker");
    try { const d = await j('https://data-api.binance.vision/api/v3/ticker/24hr?symbols=%5B%22PAXGUSDT%22,%22BTCUSDT%22%5D');
      for (const x of d) { const s = x.symbol === "PAXGUSDT" ? "XAUUSD" : "BTCUSD"; quotes[s] = {symbol:s, price:+x.lastPrice, chg:+(+x.priceChangePercent).toFixed(2), digits:2}; } } catch (e) {}
    return Object.values(quotes); }
  /* one multi-timeframe read per market (its best horizon), for the all-markets board. Uses the broker feed (one file for every market); on the PC it asks MT5, at most once a minute per market. */
  const lc = {};
  /* how far price has come inside the current 15-minute candle, in normal candle ranges (mean range of the last 14 closed candles): the feed's sudden-move measure */
  const moveOf = raw => { const m = raw.frames.M15, last = m[m.length - 1], px = Number.isFinite(raw.bid) ? raw.bid : last[4], cl = m.slice(-15, -1), ar = cl.reduce((a, b) => a + b[2] - b[3], 0) / (cl.length || 1), mv = px - last[1];
    return {x:ar > 0 ? mv / ar : 0, move:mv, from:last[1], to:px, bar:last[0]}; };
  async function board() { const out = [];
    for (const sym of Object.keys(Kairo.NAMES)) { try { let raw;
        if (LOCAL) { const h = lc[sym]; if (h && Date.now() - h.t < 60000) raw = h.raw; else { raw = validateRaw(await local(sym)); lc[sym] = {t:Date.now(), raw}; } } else raw = await broker(sym);
        if (!raw) continue; const m = raw.frames.M15; if (Date.now() / 1000 - m[m.length - 1][0] > 2700) continue;   // market closed
        const dg = digits(sym), mtf = engine(sym, raw).mtf, px = Number.isFinite(raw.bid) ? raw.bid : m[m.length - 1][4], o = mtf ? mtf.horizons[mtf.auto] : null, side = o?.decision==="WAIT" ? (o.setup ? o.setup.side : o.candidate ? o.candidate.side : null) : null;
        const mo = moveOf(raw);
        out.push({spike:mo.x, move:mo.move, bar:mo.bar, symbol:sym, name:Kairo.NAMES[sym], digits:dg, price:px, horizon:mtf ? mtf.auto : null, status:o ? o.status : null, id:o ? o.id : null, side, mtf, frames:raw.frames, feedT:raw.feedT || sec()}); } catch (e) {} }
    return out; }
  /* high-importance releases of the last nine hours with actual and forecast, from the broker feed (KNews reads them) */
  const released = (src=lv) => (Array.isArray(src?.released) ? src.released : []).filter(n => Array.isArray(n) && n.length >= 6).map(n => ({t:n[0], cur:String(n[1]), id:String(n[2]), actual:n[3], forecast:n[4], name:String(n[5])}));
  /* high-importance news in the next 24 hours, from the broker feed: [{t, cur, name}] soonest first */
  const news = () => (lv && Array.isArray(lv.news) ? lv.news : []).filter(n => Array.isArray(n) && n[0] * 1000 > Date.now() - 60000).map(n => ({t:n[0], cur:String(n[1]), name:String(n[2])})).sort((a, b) => a.t - b.t);
  // Upcoming display stays separate from the risk window after a release.
  const calendarFresh = (src=lv) => !!src && sec()>=src.t && sec()-src.t<=300 && Array.isArray(src.news) &&
    src.news.every(n=>Array.isArray(n) && Number.isFinite(n[0]) && /^[A-Z]{3}$/.test(n[1]));
  // Expire a cached permission even if no watch or network request follows.
  const calendarDeadline = (sym, windowSec) => Math.min(calendarFresh()?lv.t+301:sec(),
    ...news().filter(n=>sym.includes(n.cur)).map(n=>n.t-windowSec));
  const events = (src=lv) => [...(Array.isArray(src?.news) ? src.news : []).filter(Array.isArray)
    .map(([t,cur,name]) => ({t,cur,name})), ...released(src)].filter(n => Number.isFinite(n.t) &&
    typeof n.cur === "string" && /^[A-Z]{3}$/.test(n.cur) && Math.abs(n.t - sec()) <= 1800);
  return {LOCAL, sanitize, snapshot, events, calendarFresh, calendarDeadline, validateFrames, validateRaw, read, extra, tape, key, setKey, needsKey, digits, symbols, board, news, released, TYPICAL};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KData;
