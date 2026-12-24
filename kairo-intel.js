/* Kairo Autonomous Market Intelligence Engine (Track 17):
   - Single canonical 20-instrument registry (9 JustMarkets MT5 broker symbols + 11 external FX crosses).
   - Decoupled continuous deterministic pipeline:
     Feed -> indicators -> structure -> strategies -> risk -> cached intelligence -> Markets & Kairo AI.
   - Never invokes Gemini, Claude, or speech synthesis.
   - Honest 24/7 disclosure: MetaQuotes VPS KairoFeed pushes broker data 24/7 and GitHub Actions runs
     Sunday weekly scans; browser-based monitoring pauses automatically when iOS locks/closes the tab.
   - Zero innerHTML sinks. Paper only; live order execution disabled. */
"use strict";
const KIntel = (() => {
  const REGISTRY = Object.freeze([
    // 9 JustMarkets MT5 Broker Symbols (direct multi-TF feed)
    { symbol: "XAUUSD", name: "Gold", category: "Metals", source: "broker_mt5", broker: true, digits: 2, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["xauusd", "gold", "xau"] },
    { symbol: "BTCUSD", name: "Bitcoin", category: "Crypto", source: "broker_mt5", broker: true, digits: 2, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["btcusd", "bitcoin", "btc"] },
    { symbol: "EURUSD", name: "Euro Dollar", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["eurusd", "euro dollar", "eur usd", "euro", "eur/usd"] },
    { symbol: "GBPUSD", name: "Pound Dollar", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["gbpusd", "pound dollar", "gbp usd", "pound", "cable", "gbp/usd"] },
    { symbol: "USDJPY", name: "Dollar Yen", category: "Majors", source: "broker_mt5", broker: true, digits: 3, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["usdjpy", "dollar yen", "usd jpy", "usd/jpy"] },
    { symbol: "AUDUSD", name: "Aussie Dollar", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["audusd", "aussie dollar", "aud usd", "aussie", "aud/usd"] },
    { symbol: "NZDUSD", name: "Kiwi Dollar", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["nzdusd", "kiwi dollar", "nzd usd", "kiwi", "nzd/usd"] },
    { symbol: "USDCAD", name: "Dollar CAD", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["usdcad", "dollar cad", "usd cad", "loonie", "usd/cad"] },
    { symbol: "USDCHF", name: "Dollar Swiss", category: "Majors", source: "broker_mt5", broker: true, digits: 5, tradableHint: "JustMarkets MT5", supportedTfs: ["D1", "H4", "H1", "M30", "M15", "M5", "M1"], aliases: ["usdchf", "dollar swiss", "usd chf", "swissie", "franc", "usd/chf"] },
    // 11 External Reference FX Crosses (D1/H4/H1 weekly/reference data; verify on broker before execution)
    { symbol: "EURGBP", name: "Euro Pound", category: "FX Crosses", source: "external_ref", broker: false, digits: 5, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["eurgbp", "euro pound", "eur/gbp"] },
    { symbol: "EURJPY", name: "Euro Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["eurjpy", "euro yen", "eur/jpy"] },
    { symbol: "GBPJPY", name: "Pound Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["gbpjpy", "pound yen", "gbp/jpy"] },
    { symbol: "AUDJPY", name: "Aussie Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["audjpy", "aussie yen", "aud/jpy"] },
    { symbol: "EURAUD", name: "Euro Aussie", category: "FX Crosses", source: "external_ref", broker: false, digits: 5, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["euraud", "euro aussie", "eur/aud"] },
    { symbol: "GBPAUD", name: "Pound Aussie", category: "FX Crosses", source: "external_ref", broker: false, digits: 5, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["gbpaud", "pound aussie", "gbp/aud"] },
    { symbol: "EURCHF", name: "Euro Swiss", category: "FX Crosses", source: "external_ref", broker: false, digits: 5, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["eurchf", "euro swiss", "eur/chf"] },
    { symbol: "CADJPY", name: "CAD Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["cadjpy", "cad yen", "cad/jpy"] },
    { symbol: "CHFJPY", name: "Swiss Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["chfjpy", "swiss yen", "chf/jpy"] },
    { symbol: "AUDCAD", name: "Aussie CAD", category: "FX Crosses", source: "external_ref", broker: false, digits: 5, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["audcad", "aussie cad", "aud/cad"] },
    { symbol: "NZDJPY", name: "Kiwi Yen", category: "FX Crosses", source: "external_ref", broker: false, digits: 3, tradableHint: "External reference — verify on broker", supportedTfs: ["D1", "H4", "H1"], aliases: ["nzdjpy", "kiwi yen", "nzd/jpy"] },
  ]);

  const BY_SYM = Object.create(null);
  const CATEGORIES = ["All", "Majors", "Metals", "Crypto", "FX Crosses"];
  const cache = Object.create(null);
  const listeners = new Set();
  let timer = null, lastRunMs = null, intervalMs = 60000, refreshing = false;

  for (const m of REGISTRY) {
    BY_SYM[m.symbol] = m;
    cache[m.symbol] = {
      symbol: m.symbol,
      name: m.name,
      category: m.category,
      source: m.source,
      broker: m.broker,
      digits: m.digits,
      tradableHint: m.tradableHint,
      supportedTfs: m.supportedTfs,
      incompleteData: !m.broker,
      price: null,
      bid: null,
      ask: null,
      spread: null,
      freshness: "unavailable",
      ageMin: null,
      mtf: null,
      frames: null,
      horizon: null,
      status: null,
      side: null,
      stepsDone: 0,
      stepsTotal: 6,
      readiness: "NO DATA",
      news: [],
      updatedAtMs: null,
      lastCandleT: null,
      readObj: null,
      weeklyItem: null,
    };
  }

  const getMeta = sym => BY_SYM[String(sym || "").toUpperCase()] || null;
  const get = sym => cache[String(sym || "").toUpperCase()] || null;

  function resolveAlias(text) {
    const lower = String(text || "").toLowerCase();
    for (const m of REGISTRY) {
      if (m.aliases.some(a => new RegExp("\\b" + a.replace("/", "\\/") + "\\b", "i").test(lower))) return m.symbol;
    }
    return null;
  }

  function freshnessOf(ageMin, marketClosed) {
    if (marketClosed) return "closed";
    if (!Number.isFinite(ageMin)) return "unavailable";
    if (ageMin <= 5) return "fresh";
    if (ageMin <= 20) return "delayed";
    return "stale";
  }

  function emit(reason, sym) {
    for (const fn of listeners) {
      try { fn({ reason, symbol: sym || null, status: getStatus() }); } catch (e) {}
    }
  }

  function ingestRead(sym, readObj) {
    const key = String(sym || "").toUpperCase();
    const entry = cache[key];
    if (!entry || !readObj) return null;
    const mtf = readObj.mtf || null;
    const hz = mtf ? mtf.auto : null;
    const ho = mtf && hz && mtf.horizons ? mtf.horizons[hz] : null;
    const steps = ho && Array.isArray(ho.steps) ? ho.steps : [];
    const done = steps.filter(s => s && s.done).length;
    const total = steps.length || 6;
    const side = ho ? (ho.setup ? ho.setup.side : ho.candidate ? ho.candidate.side : null) : null;
    const frames = readObj.candles || readObj.frames || null;
    const m15 = frames && frames.M15;
    const lastCandleT = Array.isArray(m15) && m15.length ? m15[m15.length - 1][0] : entry.lastCandleT;
    const ageMin = Number.isFinite(readObj.data_age_min) ? readObj.data_age_min : (lastCandleT ? Math.max(0, Math.round((Date.now() / 1000 - lastCandleT) / 60)) : null);
    const closed = Boolean(readObj.marketClosed || (lastCandleT && Date.now() / 1000 - lastCandleT > 2700));
    entry.price = Number.isFinite(readObj.price) ? readObj.price : entry.price;
    entry.bid = Number.isFinite(readObj.bid) ? readObj.bid : entry.price;
    entry.ask = Number.isFinite(readObj.ask) ? readObj.ask : entry.ask;
    entry.spread = Number.isFinite(readObj.spread) ? readObj.spread : entry.spread;
    entry.broker = readObj.broker != null ? !!readObj.broker : entry.broker;
    entry.source = entry.broker ? "broker_mt5" : "external_ref";
    entry.incompleteData = !entry.broker || !(frames && frames.M15 && frames.M5);
    entry.ageMin = ageMin;
    entry.freshness = freshnessOf(ageMin, closed);
    entry.mtf = mtf;
    entry.frames = frames;
    entry.horizon = hz;
    entry.status = ho ? (ho.shown || ho.status) : null;
    entry.side = side;
    entry.stepsDone = done;
    entry.stepsTotal = total;
    entry.readiness = ho ? (ho.executionState || ho.status || "NO TRADE") : "NO READ";
    entry.lastCandleT = lastCandleT;
    entry.updatedAtMs = Date.now();
    entry.readObj = readObj;
    if (Array.isArray(readObj.news)) entry.news = readObj.news;
    emit("read", key);
    return entry;
  }

  function ingestBoardRows(rows) {
    if (!Array.isArray(rows)) return 0;
    let count = 0;
    for (const r of rows) {
      if (!r || !r.symbol || !cache[r.symbol]) continue;
      const entry = cache[r.symbol];
      const m15 = r.frames && r.frames.M15;
      const lastT = Array.isArray(m15) && m15.length ? m15[m15.length - 1][0] : null;
      // Incremental skip if same closed bar and price unchanged
      if (lastT && entry.lastCandleT === lastT && entry.price === r.price && entry.mtf) continue;
      const ho = r.mtf && r.horizon && r.mtf.horizons ? r.mtf.horizons[r.horizon] : null;
      const steps = ho && Array.isArray(ho.steps) ? ho.steps : [];
      entry.price = Number.isFinite(r.price) ? r.price : entry.price;
      entry.bid = Number.isFinite(r.price) ? r.price : entry.bid;
      entry.digits = r.digits != null ? r.digits : entry.digits;
      entry.mtf = r.mtf || entry.mtf;
      entry.frames = r.frames || entry.frames;
      entry.horizon = r.horizon || entry.horizon;
      entry.status = r.status || entry.status;
      entry.side = r.side || null;
      entry.stepsDone = steps.filter(s => s && s.done).length;
      entry.stepsTotal = steps.length || 6;
      entry.readiness = ho ? (ho.executionState || ho.status || "SCANNING") : "SCANNING";
      entry.ageMin = Number.isFinite(r.ageMin) ? r.ageMin : (lastT ? Math.max(0, Math.round((Date.now() / 1000 - lastT) / 60)) : null);
      entry.freshness = freshnessOf(entry.ageMin, Boolean(r.marketClosed));
      entry.lastCandleT = lastT;
      entry.updatedAtMs = Date.now();
      entry.incompleteData = !(r.frames && r.frames.M15 && r.frames.M5);
      count++;
    }
    if (count > 0) { lastRunMs = Date.now(); emit("board", null); }
    return count;
  }

  function ingestWeekly(rep) {
    if (!rep || typeof rep !== "object") return 0;
    const all = [...(rep.topPicks || []), ...(rep.watchlist || [])];
    let count = 0;
    const ageMin = rep.generatedAtMs ? Math.max(0, Math.round((Date.now() - rep.generatedAtMs) / 60000)) : null;
    for (const item of all) {
      if (!item || !item.symbol || !cache[item.symbol]) continue;
      const entry = cache[item.symbol];
      entry.weeklyItem = item;
      if (entry.source === "external_ref") {
        entry.horizon = item.strategy || "swing";
        entry.side = item.side || null;
        entry.readiness = item.stage || "WEEKLY REF";
        entry.status = item.stage || "SCANNING";
        entry.ageMin = ageMin;
        entry.freshness = ageMin != null && ageMin > 1440 ? "stale" : "delayed";
        entry.incompleteData = true;
        entry.updatedAtMs = Date.now();
        count++;
      }
    }
    if (count > 0) emit("weekly", null);
    return count;
  }

  function list(opts) {
    const o = opts || {};
    const cat = o.category && o.category !== "All" ? o.category : null;
    const q = String(o.query || "").trim().toLowerCase();
    const favSet = Array.isArray(o.favorites) ? new Set(o.favorites) : null;
    return REGISTRY
      .map(m => cache[m.symbol])
      .filter(e => {
        if (o.onlyFavorites && favSet && !favSet.has(e.symbol)) return false;
        if (cat && e.category !== cat) return false;
        if (q && !e.symbol.toLowerCase().includes(q) && !e.name.toLowerCase().includes(q) && !e.category.toLowerCase().includes(q)) return false;
        return true;
      });
  }

  function ingestSnapshot(snap) {
    if (!snap || typeof snap !== "object" || !snap.symbols) return 0;
    let count = 0;
    for (const [sym, s] of Object.entries(snap.symbols)) {
      const entry = cache[sym];
      if (!entry || !s) continue;
      // Do not overwrite fresher live browser readObj with older snapshot
      if (entry.readObj && entry.updatedAtMs && s.updatedAtMs && entry.updatedAtMs > s.updatedAtMs) continue;
      if (Number.isFinite(s.price)) entry.price = s.price;
      if (Number.isFinite(s.spread)) entry.spread = s.spread;
      if (Number.isFinite(s.ageMin)) entry.ageMin = s.ageMin;
      if (s.freshness) entry.freshness = s.freshness;
      if (s.horizon && !entry.horizon) entry.horizon = s.horizon;
      if (s.status && !entry.status) entry.status = s.status;
      if (s.readiness && entry.readiness === "NO DATA") entry.readiness = s.readiness;
      if (s.side && !entry.side) entry.side = s.side;
      if (Number.isFinite(s.stepsDone) && !entry.mtf) entry.stepsDone = s.stepsDone;
      if (Number.isFinite(s.stepsTotal) && !entry.mtf) entry.stepsTotal = s.stepsTotal;
      if (!entry.updatedAtMs && s.updatedAtMs) entry.updatedAtMs = s.updatedAtMs;
      count++;
    }
    if (count > 0) { lastRunMs = Math.max(lastRunMs || 0, snap.generatedAtMs || 0); emit("snapshot", null); }
    return count;
  }

  async function refreshAll(opts) {
    if (refreshing) return getStatus();
    refreshing = true;
    try {
      if (typeof fetch === "function") {
        try {
          const sr = await fetch("data/intel-snapshot.json?t=" + Date.now(), { cache: "no-store" });
          if (sr.ok) ingestSnapshot(await sr.json());
        } catch (e) {}
      }
      if (typeof KData !== "undefined" && typeof KData.board === "function") {
        const rows = await KData.board();
        ingestBoardRows(rows);
      }
      if (typeof fetch === "function" && (!opts || opts.includeWeekly !== false)) {
        try {
          const r = await fetch("data/weekly-scan.json?t=" + Date.now(), { cache: "no-store" });
          if (r.ok) ingestWeekly(await r.json());
        } catch (e) {}
      }
      lastRunMs = Date.now();
      emit("refresh", null);
    } finally {
      refreshing = false;
    }
    return getStatus();
  }

  function start(ms) {
    stop();
    intervalMs = Math.max(15000, Number(ms) || 60000);
    refreshAll();
    if (typeof setInterval === "function") {
      timer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        refreshAll({ includeWeekly: false });
      }, intervalMs);
    }
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getStatus() {
    const all = Object.values(cache);
    const brokerCount = all.filter(x => x.broker).length;
    const extCount = all.length - brokerCount;
    const analyzedCount = all.filter(x => x.mtf || x.weeklyItem || x.updatedAtMs).length;
    const freshCount = all.filter(x => x.freshness === "fresh").length;
    return {
      total: all.length,
      brokerCount,
      extCount,
      analyzedCount,
      freshCount,
      lastRunMs,
      intervalMs,
      running: !!timer,
      refreshing,
      disclosure: "Broker data pushes 24/7 via MetaQuotes VPS KairoFeed; continuous 15m scans & Sunday swing scans run via GitHub Actions. Browser polling pauses when the phone is locked or the tab is closed.",
    };
  }

  return {
    REGISTRY, CATEGORIES,
    getMeta, get, list, resolveAlias,
    ingestRead, ingestBoardRows, ingestWeekly, ingestSnapshot,
    refreshAll, start, stop, subscribe, getStatus,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KIntel;
