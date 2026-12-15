/* Price sources. On the PC (localhost) bars come from MetaTrader 5 through the local read-only server.
   Anywhere else: forex from Twelve Data (the user's own free key, kept in this browser only), bitcoin and a
   gold stand-in (PAXG, a gold-backed token) from Binance's public market-data API (no key). */
"use strict";
const KData = (() => {
  const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && !location.search.includes("feed=1"), KEY = "kairo_feed_key", cache = {}, quotes = {}; let goldPaid = null;
  const BIN = {XAUUSD:"PAXGUSDT", BTCUSD:"BTCUSDT"}, BI = {D1:["1d", 400], H4:["4h", 400], H1:["1h", 500], M15:["15m", 700]}, TI = {D1:["1day", 300], H4:["4h", 400], H1:["1h", 500], M15:["15min", 700]};
  const digits = s => s === "XAUUSD" || s === "BTCUSD" ? 2 : s.endsWith("JPY") ? 3 : 5;
  const key = () => { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } };
  const setKey = v => { try { v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY); } catch (e) {} };
  const symbols = () => LOCAL ? Object.keys(Kairo.NAMES) : Object.keys(Kairo.NAMES);
  const needsKey = s => !LOCAL && !BIN[s];
  async function j(url) { const c = new AbortController(), tm = setTimeout(() => c.abort(), 15000); let r; try { r = await fetch(url, {signal:c.signal}); } catch (e) { throw new Error("the price feed did not answer in time"); } finally { clearTimeout(tm); } const d = await r.json().catch(() => null); if (!d) throw new Error("the price feed sent nothing readable"); return d; }
  async function binance(sym) { const fr = {};
    await Promise.all(Object.entries(BI).map(async ([tf, [iv, n]]) => { const d = await j(`https://data-api.binance.vision/api/v3/klines?symbol=${BIN[sym]}&interval=${iv}&limit=${n}`);
      if (!Array.isArray(d)) throw new Error(d.msg || "the price feed refused the request"); fr[tf] = d.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]); }));
    return {frames:fr, bid:null, source:sym === "XAUUSD" ? "Binance PAXG (gold token, a stand-in for spot gold; can sit a few dollars away from your broker)" : "Binance BTC/USDT"}; }
  const TTL = {D1:3600e3, H4:1800e3, H1:600e3, M15:100e3}, tfc = {};
  async function twelve(sym) { const k = key(); if (!k) { const e = new Error("I need your price feed key for forex. Open Settings to add it."); e.needKey = true; throw e; }
    const fr = {}, s = sym.slice(0, 3) + "/" + sym.slice(3);
    for (const [tf, [iv, n]] of Object.entries(TI)) { const ck = sym + tf, hit = tfc[ck]; if (hit && Date.now() - hit.t < TTL[tf]) { fr[tf] = hit.v; continue; }
      const d = await j(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(s)}&interval=${iv}&outputsize=${n}&timezone=UTC&order=asc&apikey=${encodeURIComponent(k)}`);
      if ((d.status === "error" || !d.values) && hit && d.code === 429) { fr[tf] = hit.v; continue; }   // limit hit: keep the bars we already have
      if (d.status === "error" || !d.values) { const e = new Error(d.code === 429 ? "the free price feed is at its per-minute limit, so try again shortly" : d.code === 401 ? "the price feed key was not accepted. Open Settings to check it" : (d.message || "the price feed refused the request").split(".")[0]); e.needKey = d.code === 401; throw e; }
      fr[tf] = d.values.map(v => [Date.parse(v.datetime.replace(" ", "T") + (v.datetime.length > 10 ? "Z" : "T00:00:00Z")) / 1000, +v.open, +v.high, +v.low, +v.close]); tfc[ck] = {t:Date.now(), v:fr[tf]}; }
    return {frames:fr, bid:null, source:"Twelve Data (not your broker's feed; prices can differ slightly)"}; }
  async function local(sym) { const d = await j("/api/candles?symbol=" + sym); if (d.error) throw new Error(d.error); return {frames:d.frames, bid:d.bid, source:"MetaTrader 5 on this PC"}; }
  /* The laptop publishes the broker's own candles every few minutes while MT5 is open. When that file is fresh it is used first, so the phone reads the same chart as MT5. */
  const GH = "https://api.github.com/repos/Sammy1x0/kairo/contents/", RAW = "https://raw.githubusercontent.com/Sammy1x0/kairo/feed/"; let bk = null, bkT = 0, lv = null, lvT = 0;
  async function feedFile(name, viaApi) { const c = new AbortController(), tm = setTimeout(() => c.abort(), 12000);
    try { let r = viaApi ? await fetch(GH + name + "?ref=feed", {headers:{accept:"application/vnd.github.raw+json"}, signal:c.signal, cache:"no-store"}).catch(() => null) : null;
      if (!r || !r.ok) r = await fetch(RAW + name, {signal:c.signal}); return r.ok ? await r.json() : null; } catch (e) { return null; } finally { clearTimeout(tm); } }
  /* newest bars from the minute file replace or extend the tail of the full chart */
  const merge = (full, tail) => { if (!tail || !tail.length) return full; const out = full.slice(); for (const b of tail) { while (out.length && out[out.length - 1][0] >= b[0]) out.pop(); out.push(b); } return out; };
  async function broker(sym) { const now = Date.now(), slot = Math.floor((now / 1000 - 25) / 900);   // all bars: once per 15-minute candle (and on start); the small live file: about once a minute
    if (!bk || slot !== bkT) { const j = await feedFile("mt5.json", true); if (j && j.symbols && (!bk || j.t >= bk.t)) bk = j; if (j) bkT = slot; }
    if (now - lvT > 55000) { lvT = now; const j = await feedFile("live.json", true); if (j && j.symbols && (!lv || j.t >= lv.t)) lv = j; }
    const d = bk && bk.symbols[sym]; if (!d) return null; const l = lv && lv.t >= bk.t && lv.symbols[sym], t = l ? lv.t : bk.t; if (now / 1000 - t > 1500) return null;
    const frames = {}; for (const tf in d.frames) frames[tf] = l ? merge(d.frames[tf], l[tf]) : d.frames[tf];
    return {frames, bid:l ? l.bid : d.bid, broker:true, live:!!l, source:"Your broker's MT5 chart, updated " + new Date(t * 1000).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:false}) + " your time"}; }
  async function read(sym) { const hit = cache[sym]; const fast = LOCAL || (BIN[sym] && !(sym === "XAUUSD" && goldPaid)); let raw = hit && Date.now() - hit.t < (hit.raw.broker ? 20000 : fast ? 12000 : 110000) ? hit.raw : null;
    if (!raw && !LOCAL) { raw = await broker(sym); if (raw) cache[sym] = {t:Date.now(), raw}; }   // MT5 and Binance have no tight limit; the free forex feed does
    if (!raw) { if (LOCAL) raw = await local(sym);
      else if (sym === "XAUUSD" && key() && goldPaid !== false) { try { raw = await twelve(sym); raw.source = "Twelve Data spot gold"; goldPaid = true; } catch (e) { goldPaid = false; raw = await binance(sym); } }   // spot gold needs a paid feed plan; otherwise the token stand-in
      else raw = await (BIN[sym] ? binance(sym) : twelve(sym)); cache[sym] = {t:Date.now(), raw}; }
    const dg = digits(sym), r = Kairo.analyse(sym, raw.frames, dg, raw.bid), show = {D1:160, H4:160, H1:160, M15:192}, m = raw.frames.M15, d = raw.frames.D1;
    r.candles = {}; for (const tf in raw.frames) r.candles[tf] = raw.frames[tf].slice(-show[tf]);
    r.as_of_utc = new Date().toISOString().slice(0, 19).replace("T", " "); r.every = raw.broker ? (raw.live ? 60 : 300) : fast ? 15 : 120; r.broker = !!raw.broker; r.source = raw.source; r.data_age_min = Math.round((Date.now() / 1000 - m[m.length - 1][0]) / 60);
    if (r.data_age_min > 45) { r.verdict = "NO TRADE"; r.setup = null; r.speech.push("The last price bar is old, so the market is closed or the data is stale. No trade."); }
    if (d.length > 1) quotes[sym] = {symbol:sym, price:r.price, chg:Math.round((r.price / d[d.length - 2][4] - 1) * 10000) / 100, digits:dg};
    return r; }
  /* fast charts (M5, M1): fetched only when opened, for viewing. The checklist does not use them. */
  const XI = {M5:["5m", "5min"], M1:["1m", "1min"]}, xc = {};
  async function extra(sym, tf) { const ck = sym + tf, hit = xc[ck]; if (hit && Date.now() - hit.t < (LOCAL ? 20000 : 55000)) return hit.v; let v;
    if (LOCAL) { const d = await j("/api/extra?symbol=" + sym + "&tf=" + tf); if (d.error) throw new Error(d.error); v = d.bars; }
    else if (BIN[sym] && !(sym === "XAUUSD" && goldPaid)) { const d = await j(`https://data-api.binance.vision/api/v3/klines?symbol=${BIN[sym]}&interval=${XI[tf][0]}&limit=200`); if (!Array.isArray(d)) throw new Error("the price feed refused the request"); v = d.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]); }
    else { const d = await j(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(sym.slice(0, 3) + "/" + sym.slice(3))}&interval=${XI[tf][1]}&outputsize=200&timezone=UTC&order=asc&apikey=${encodeURIComponent(key())}`);
      if (d.status === "error" || !d.values) { if (hit) return hit.v; throw new Error(d.code === 429 ? "the free price feed is at its per-minute limit, so try again shortly" : "the price feed refused the request"); }
      v = d.values.map(x => [Date.parse(x.datetime.replace(" ", "T") + "Z") / 1000, +x.open, +x.high, +x.low, +x.close]); }
    xc[ck] = {t:Date.now(), v}; return v; }
  async function tape() { if (LOCAL) return j("/api/ticker");
    try { const d = await j('https://data-api.binance.vision/api/v3/ticker/24hr?symbols=%5B%22PAXGUSDT%22,%22BTCUSDT%22%5D');
      for (const x of d) { const s = x.symbol === "PAXGUSDT" ? "XAUUSD" : "BTCUSD"; quotes[s] = {symbol:s, price:+x.lastPrice, chg:+(+x.priceChangePercent).toFixed(2), digits:2}; } } catch (e) {}
    return Object.values(quotes); }
  /* one light checklist result per market, for the all-markets board. Uses the broker feed (one file for every market); on the PC it asks MT5, at most once a minute per market. */
  const lc = {};
  async function board() { const out = [];
    for (const sym of Object.keys(Kairo.NAMES)) { try { let raw;
        if (LOCAL) { const h = lc[sym]; if (h && Date.now() - h.t < 60000) raw = h.raw; else { raw = await local(sym); lc[sym] = {t:Date.now(), raw}; } } else raw = await broker(sym);
        if (!raw) continue; const m = raw.frames.M15; if (Date.now() / 1000 - m[m.length - 1][0] > 2700) continue;   // market closed
        const dg = digits(sym), r = Kairo.analyse(sym, raw.frames, dg, raw.bid);
        const cl = m.slice(-15, -1), ar = cl.reduce((a, b) => a + b[2] - b[3], 0) / (cl.length || 1), mv = r.price - m[m.length - 1][1];
        out.push({spike:ar > 0 ? mv / ar : 0, move:mv, bar:m[m.length - 1][0], symbol:sym, name:r.name, digits:dg, price:r.price, side:r.side, counter:r.counter, done:r.steps.filter(s => s.done).length, n:r.steps.length, setup:r.setup, stale:!!r.stale, ran:r.ran || null}); } catch (e) {} }
    return out; }
  /* high-importance news in the next 24 hours, from the broker feed: [{t, cur, name}] soonest first */
  const news = () => (lv && Array.isArray(lv.news) ? lv.news : []).filter(n => Array.isArray(n) && n[0] * 1000 > Date.now() - 60000).map(n => ({t:n[0], cur:String(n[1]), name:String(n[2])})).sort((a, b) => a.t - b.t);
  return {LOCAL, read, extra, tape, key, setKey, needsKey, digits, symbols, board, news};
})();
