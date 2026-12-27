/* Kairo V3 Workspace Controller: 6 independent navigable workspaces with persistent mobile bottom nav,
   responsive desktop nav, inline interactive KChart cards in AI chat, searchable 20-pair Markets drawer,
   5-tab Discover hub, Intelligence & News, honest read-only Paper Portfolio, and iPhone-style Settings.
   Zero innerHTML sinks. Preserves all existing Kairo engines, APIs, localStorage keys, and VPS feed. */
"use strict";
const KV3 = (() => {
  const WATCH_KEY = "kairo_watchlist";
  const CHAT_KEY = "kairo_v3_chat";
  const ROUTES = ["home", "markets", "discover", "intelligence", "portfolio", "settings"];
  const CATEGORIES = {
    Majors: ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD"],
    "Metals & Crypto": ["XAUUSD", "BTCUSD"],
    "FX Crosses (External)": ["EURGBP", "EURJPY", "GBPJPY", "AUDJPY", "EURAUD", "GBPAUD", "EURCHF", "CADJPY", "CHFJPY", "AUDCAD", "NZDJPY"],
  };
  let activeRoute = "home", activeChartCard = null, discoverTab = "sunday", settingsSub = null;
  let lastWeekly = null, lastIm = null, chatLog = [];

  const $ = id => document.getElementById(id);
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const fmt = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : "n/a";
  const getWatchlist = () => { try { const a = JSON.parse(localStorage.getItem(WATCH_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  const saveWatchlist = list => { try { localStorage.setItem(WATCH_KEY, JSON.stringify([...new Set(list)])); } catch (e) {} };
  const toggleWatch = sym => { const l = getWatchlist(); const i = l.indexOf(sym); if (i >= 0) l.splice(i, 1); else l.push(sym); saveWatchlist(l); return l.includes(sym); };

  function loadChat() { try { const a = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]"); if (Array.isArray(a)) chatLog = a.slice(-40); } catch (e) {} }
  function saveChat() { try { localStorage.setItem(CHAT_KEY, JSON.stringify(chatLog.slice(-40))); } catch (e) {} }

  function setFaceState(st) {
    const el = $("state");
    const box = $("corebox");
    if (box) box.dataset.v3state = st;
    if (!el) return;
    if (st === "error") { el.textContent = "error"; el.style.color = "#ff5d73"; }
    else if (st === "analyzing") { el.textContent = "analyzing"; el.style.color = "#5ee7ff"; }
    else if (typeof setState === "function" && ["sleeping", "listening", "thinking", "speaking"].includes(st)) setState(st);
  }

  function navigate(route) {
    const r = ROUTES.includes(route) ? route : "home";
    activeRoute = r;
    try { if (location.hash !== "#" + r) history.replaceState(null, "", "#" + r); } catch (e) {}
    const mainEl = document.querySelector("main");
    const weeklyEl = $("weeklyPage");
    const v3Pages = {
      home: $("page-home"),
      markets: mainEl,
      discover: weeklyEl,
      intelligence: $("page-intelligence"),
      portfolio: $("page-portfolio"),
      settings: $("page-settings"),
    };
    for (const [k, node] of Object.entries(v3Pages)) {
      if (!node) continue;
      node.hidden = k !== r;
    }
    document.querySelectorAll("[data-route]").forEach(b => b.classList.toggle("on", b.dataset.route === r));
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") { try { window.scrollTo(0, 0); } catch (e) {} }
    if (r === "discover") {
      if (weeklyEl && !weeklyEl.dataset.loaded) {
        weeklyEl.dataset.loaded = "1";
        loadWeeklyData();
      } else {
        renderDiscoverTab(discoverTab);
      }
    }
    if (r === "intelligence") renderIntelligence();
    if (r === "portfolio") renderPortfolio();
    if (r === "settings") renderSettingsHome();
    if (r === "markets") {
      if (typeof draw === "function") setTimeout(() => { try { draw(); } catch (e) {} }, 30);
      if (typeof boardTick === "function") setTimeout(() => { try { boardTick(false); } catch (e) {} }, 60);
    }
    if (r === "home" && activeChartCard) setTimeout(() => { try { activeChartCard.redraw(); } catch (e) {} }, 40);
  }

  /* ---- Home: Kairo AI face-centered workspace + single active progressive chart stage ---- */
  let demoTimers = [], activeChartSym = null;
  function clearDemoTimers() { for (const id of demoTimers) clearTimeout(id); demoTimers = []; }
  function closeActiveChart() {
    clearDemoTimers();
    activeChartCard = null;
    activeChartSym = null;
    const slot = $("v3ActiveChart");
    if (slot) { slot.textContent = ""; slot.hidden = true; }
  }

  function runProgressiveDemo(card, stagePill, targetLayers) {
    clearDemoTimers();
    if (!card || typeof card.setLayers !== "function") return;
    const steps = [
      [0, "Step 1/4 · Candles & EMA structure", { ema: true, sr: false, zones: false, swings: false, breaks: false, sweeps: false, patterns: false, fvg: false, ob: false, tradePlan: false }],
      [650, "Step 2/4 · Support, resistance & zones", { ema: true, sr: !!targetLayers.sr, zones: !!targetLayers.zones, swings: false, breaks: false, sweeps: false, patterns: false, fvg: !!targetLayers.fvg, ob: !!targetLayers.ob, tradePlan: false }],
      [1350, "Step 3/4 · Structure breaks & liquidity sweeps", { ema: true, sr: !!targetLayers.sr, zones: !!targetLayers.zones, swings: !!targetLayers.swings, breaks: !!targetLayers.breaks, sweeps: !!targetLayers.sweeps, patterns: !!targetLayers.patterns, fvg: !!targetLayers.fvg, ob: !!targetLayers.ob, tradePlan: false }],
      [2050, "Step 4/4 · Trade plan & invalidation", { ...targetLayers }],
    ];
    for (const [delay, label, lyr] of steps) {
      demoTimers.push(setTimeout(() => {
        if (activeChartCard !== card) return;
        card.setLayers(lyr);
        if (stagePill) stagePill.textContent = label;
      }, delay));
    }
  }

  async function mountActiveChart(sym, opts) {
    const o = opts || {};
    const slot = $("v3ActiveChart");
    if (!slot || typeof KData === "undefined" || typeof KChart === "undefined") return null;
    // Prefer autonomous KIntel cache first (instant, zero redundant fetch/LLM)
    const cached = typeof KIntel !== "undefined" ? KIntel.get(sym) : null;
    let readObj = (cached && cached.readObj) ? cached.readObj : ((typeof data !== "undefined" && data && data.symbol === sym) ? data : null);
    let lastErr = null;
    if (!readObj && typeof KData !== "undefined" && typeof KData.read === "function") {
      try {
        readObj = await KData.read(sym);
        if (readObj && typeof KIntel !== "undefined") KIntel.ingestRead(sym, readObj);
      } catch (e) { readObj = null; lastErr = e && e.message ? e.message : "Data unavailable"; }
    }
    if (!readObj) return { ok: false, error: lastErr || `No chart data available for ${sym} right now.` };
    const mtf = readObj.mtf;
    const hz = mtf ? mtf.auto : "swing";
    const ho = mtf && mtf.horizons[hz];
    const sum = ho ? `${hz.toUpperCase()} · ${ho.executionState || ho.status}${ho.setup ? " · " + ho.setup.side.toUpperCase() + " " + ho.setup.rr1 + "R" : ""}` : "Live read";
    const targetLayers = { ...KChart.DEFAULT_LAYERS, ...(o.layers || {}) };
    const tfCode = o.tf || (mtf ? KEngine.CFG.horizons[mtf.auto]?.set : "H1") || "H1";
    const card = KChart.createInlineCard({
      read: readObj,
      symbol: sym,
      tf: tfCode,
      compareTf: o.compareTf || null,
      layers: o.progressive ? { ema: true, sr: false, zones: false, swings: false, breaks: false, sweeps: false, patterns: false, fvg: false, ob: false, tradePlan: false, trendline: false } : targetLayers,
      zoomBars: o.zoomBars || 90,
      broker: !!readObj.broker,
      summary: sum,
      onOpen: (s, t) => {
        navigate("markets");
        if (typeof selectInstrumentCached === "function") selectInstrumentCached(s).then(() => { if (typeof setTf === "function") setTf(t); });
        else if (typeof analyse === "function") analyse(s).then(() => { if (typeof setTf === "function") setTf(t); });
      },
    });
    slot.textContent = "";
    const bar = mk("div", "ichead");
    const pill = mk("span", "v3stagepill", o.progressive ? "Step 1/4 · Candles & EMA structure" : `${sym} · ${tfCode}`);
    pill.id = "v3ActiveStagePill";
    const closeB = mk("button", "ghost", "Close");
    closeB.type = "button";
    closeB.onclick = closeActiveChart;
    bar.append(pill, closeB);
    slot.append(bar, card.element);
    slot.hidden = false;
    activeChartCard = card;
    activeChartSym = sym;
    if (o.progressive) runProgressiveDemo(card, pill, targetLayers);
    return { ok: true, symbol: sym, card, readObj, tfCode };
  }

  async function chartAction(cmd) {
    const c = cmd || {};
    const act = String(c.action || "open").toLowerCase();
    if (act === "close" || act === "clear") { closeActiveChart(); return { ok: true, closed: true }; }
    if (act === "clear_drawings" && activeChartCard) {
      if (typeof activeChartCard.clearDrawings === "function") activeChartCard.clearDrawings();
      return { ok: true, cleared: true, symbol: activeChartSym };
    }
    if (act === "reset" && activeChartCard) {
      if (typeof activeChartCard.setZoom === "function") activeChartCard.setZoom(90);
      if (typeof activeChartCard.setLayers === "function" && typeof KChart !== "undefined") activeChartCard.setLayers({ ...KChart.DEFAULT_LAYERS });
      return { ok: true, reset: true, symbol: activeChartSym };
    }
    if (act === "set_tf" && activeChartCard && c.tf && typeof activeChartCard.setTf === "function") {
      activeChartCard.setTf(c.tf);
      const pill = $("v3ActiveStagePill");
      if (pill && activeChartSym) pill.textContent = `${activeChartSym} · ${c.tf}`;
      return { ok: true, tf: c.tf, tfCode: c.tf, symbol: activeChartSym };
    }
    if (act === "zoom" && activeChartCard && c.zoomBars && typeof activeChartCard.setZoom === "function") {
      activeChartCard.setZoom(c.zoomBars);
      return { ok: true, zoomBars: c.zoomBars, symbol: activeChartSym };
    }
    if (act === "layers" && activeChartCard && c.layers) {
      activeChartCard.updateLayers(c.layers);
      return { ok: true, updated: true, symbol: activeChartSym };
    }
    const sym = c.symbol || activeChartSym || ((typeof data !== "undefined" && data && data.symbol) ? data.symbol : "XAUUSD");
    return mountActiveChart(sym, { tf: c.tf, compareTf: c.compareTf, zoomBars: c.zoomBars, layers: c.layers, progressive: act === "open" && !c.focus });
  }

  function appendMsg(role, text) {
    const thread = $("v3ChatThread");
    if (!thread) return;
    const bubble = mk("div", "v3msg " + (role === "user" ? "user" : "ai"));
    if (text) bubble.append(mk("p", "", text));
    thread.append(bubble);
    thread.scrollTop = thread.scrollHeight;
  }

  function showLiveCaption(text) {
    if (typeof caption === "function") caption(text);
  }

  async function sendHomePrompt(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return;
    appendMsg("user", text);
    chatLog.push({ role: "user", text, t: Date.now() });
    saveChat();
    setFaceState("analyzing");

    const curSym = activeChartSym || ((typeof data !== "undefined" && data && data.symbol) ? data.symbol : null);
    const intent = typeof KChart !== "undefined" ? KChart.parseIntent(text, curSym) : { wantsChart: false };

    try {
      // 1. Clean conversation lifecycle: close chart when finished, keep voice session available
      if (intent.wantsClose) {
        closeActiveChart();
        const bye = "You're welcome. I've closed the chart and cleared the workspace.";
        appendMsg("ai", bye); showLiveCaption(bye);
        chatLog.push({ role: "ai", text: bye, t: Date.now() });
        saveChat();
        setFaceState("speaking");
        setTimeout(() => setFaceState("sleeping"), 1200);
        return;
      }

      // 2. Ask brief clarification for genuinely ambiguous instrument references
      if (intent.ambiguous) {
        const ask = `Which pair did you mean — ${(intent.candidates || []).join(", ")}?`;
        appendMsg("ai", ask); showLiveCaption(ask);
        chatLog.push({ role: "ai", text: ask, t: Date.now() });
        saveChat();
        setFaceState("speaking");
        setTimeout(() => setFaceState("sleeping"), 1200);
        return;
      }

      // 3. Remove/clear drawings command on active chart
      if (intent.clearDrawings && activeChartCard) {
        clearDemoTimers();
        if (typeof activeChartCard.clearDrawings === "function") activeChartCard.clearDrawings();
        const msg = `Cleared drawings on ${activeChartSym}.`;
        appendMsg("ai", msg); showLiveCaption(msg);
        chatLog.push({ role: "ai", text: msg, t: Date.now() });
        saveChat();
        setFaceState("speaking");
        setTimeout(() => setFaceState("sleeping"), 900);
        return;
      }

      let replyText = "";
      // 4. In-place follow-up chart update (zoom / layer / focus / TF change / trendline) on active symbol
      const sameActive = activeChartCard && intent.symbol === activeChartSym && !intent.compare && !/analy[sz]e|going on|happening/i.test(text);
      if (sameActive && (intent.zoomBars || intent.focus || intent.tf)) {
        clearDemoTimers();
        if (intent.tf && typeof activeChartCard.setTf === "function") activeChartCard.setTf(intent.tf);
        if (intent.zoomBars && typeof activeChartCard.setZoom === "function") activeChartCard.setZoom(intent.zoomBars);
        if (intent.layers) activeChartCard.updateLayers(intent.layers);
        const st = activeChartCard.getState ? activeChartCard.getState() : { tf: intent.tf || "H1" };
        const pill = $("v3ActiveStagePill");
        if (pill && activeChartSym) pill.textContent = `${activeChartSym} · ${st.tf}`;
        replyText = `Updated ${activeChartSym} to ${st.tf}${intent.focus ? " highlighting " + intent.focus : ""}${intent.zoomBars ? " (zoomed to " + intent.zoomBars + " bars)" : ""}.`;
      } else if (intent.wantsChart && intent.symbol && typeof KData !== "undefined") {
        // 5. Automatically open single active chart (dynamic: direct focus for targeted queries, progressive for overview)
        const isOverview = /going on|happening|analy[sz]e|overview/i.test(text) && !intent.focus && !intent.compare;
        const mounted = await mountActiveChart(intent.symbol, {
          tf: intent.tf,
          compareTf: intent.compareTf,
          zoomBars: intent.zoomBars,
          layers: intent.layers,
          progressive: isOverview,
        });
        if (mounted && mounted.readObj) {
          const mtf = mounted.readObj.mtf;
          const d = mtf && mtf.daily ? mtf.daily.trend : null;
          replyText = `${intent.symbol} ${mounted.tfCode} (${mounted.readObj.broker ? "JustMarkets MT5" : "External reference"}): ` +
            ((mtf && mtf.comparison && mtf.comparison.preferredReason)
              ? mtf.comparison.preferredReason
              : `Daily structure is ${d || "mixed"}. Showing live levels and confirmation context.`);
          if (mtf && mtf.comparison && mtf.comparison.conflicts && mtf.comparison.conflicts.length) {
            replyText += ` Conflict: ${mtf.comparison.conflicts[0]}.`;
          }
        }
      }

      if (!replyText && /portfolio|balance|exposure|positions|my account/i.test(text)) {
        const rs = typeof KRisk !== "undefined" ? KRisk.settings() : null;
        const j = typeof KJournal !== "undefined" ? KJournal.create() : null;
        const st = j ? j.state(Math.floor(Date.now() / 1000), rs ? rs.balanceUsd : null) : null;
        replyText = st
          ? `Paper portfolio (read-only; live MT5 account stays private): Balance ${rs && rs.balanceUsd != null ? "$" + fmt(rs.balanceUsd) : "not set"}, open paper positions: ${st.open.length}, realized paper P&L: $${fmt(st.paperPnlUsd)}.`
          : "Paper portfolio unavailable right now.";
      }

      if (typeof KBrain !== "undefined" && KBrain.on() && typeof data !== "undefined" && data) {
        try {
          setFaceState("thinking");
          const lines = await KBrain.ask(text, data);
          if (Array.isArray(lines) && lines.length) replyText = lines.join(" ");
        } catch (e) {
          if (!replyText) replyText = `AI brain note: ${e.message}.`;
        }
      }
      if (!replyText) {
        replyText = typeof KB !== "undefined" && typeof data !== "undefined" && data
          ? ((KB.answer(text, data) || KB.summary(data) || []).join(" ") || "Try asking: What's going on with gold?, Compare H4 and M15 on EURUSD, or Okay, thank you to clear.")
          : "Ask me about any market — e.g. \"What's going on with gold?\", \"Show GBPUSD on 4-hour\", or \"Okay, thank you\" to close the chart. Paper only.";
      }
      appendMsg("ai", replyText);
      showLiveCaption(replyText);
      chatLog.push({ role: "ai", text: replyText, t: Date.now() });
      saveChat();
      setFaceState("speaking");
      setTimeout(() => setFaceState("sleeping"), 1400);
    } catch (e) {
      setFaceState("error");
      appendMsg("ai", "Connection error: " + e.message);
      setTimeout(() => setFaceState("sleeping"), 2000);
    }
  }

  function startWaveLoop() {
    const cv = $("v3Wave");
    if (!cv || !cv.getContext) return;
    const drawWave = () => {
      if (typeof KLiveVoice === "undefined" || !KLiveVoice.isActive()) {
        const ctx0 = cv.getContext("2d");
        if (ctx0) ctx0.clearRect(0, 0, cv.width, cv.height);
        return;
      }
      const r = cv.getBoundingClientRect();
      const w = Math.max(120, Math.round(r.width || 300)), h = Math.max(30, Math.round(r.height || 44));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const c = cv.getContext("2d");
      c.clearRect(0, 0, w, h);
      const lvl = Math.max(0.08, KLiveVoice.getLevel());
      const t = performance.now() / 160;
      const bars = 28, gap = w / bars;
      for (let i = 0; i < bars; i++) {
        const env = Math.sin((i / (bars - 1)) * Math.PI);
        const amp = Math.max(3, (0.35 + 0.65 * Math.abs(Math.sin(t + i * 0.45))) * lvl * env * h * 0.9);
        const x = i * gap + gap * 0.25, y = (h - amp) / 2;
        c.fillStyle = KLiveVoice.getState() === "speaking" ? "#9278FF" : "#60DFFF";
        c.fillRect(x, y, Math.max(2, gap * 0.5), amp);
      }
      requestAnimationFrame(drawWave);
    };
    requestAnimationFrame(drawWave);
  }

  function initHome() {
    loadChat();
    const thread = $("v3ChatThread");
    if (thread && !thread.children.length) {
      if (chatLog.length) {
        for (const m of chatLog.slice(-10)) appendMsg(m.role, m.text);
      } else {
        appendMsg("ai", "I am Kairo. Tap the voice button for a continuous live conversation, or ask naturally about any market to open its interactive chart.");
      }
    }
    const form = $("v3HomeForm"), inp = $("v3HomeInput");
    if (form && inp) {
      form.onsubmit = ev => { ev.preventDefault(); const v = inp.value; inp.value = ""; sendHomePrompt(v); };
    }
    const kbBtn = $("v3KbToggle");
    if (kbBtn && form && inp) {
      kbBtn.onclick = () => { form.hidden = !form.hidden; if (!form.hidden) inp.focus(); };
    }
    const vBtn = $("v3VoiceBtn"), mBtn = $("v3MuteBtn"), eBtn = $("v3EndBtn"), metaEl = $("v3VoiceMeta");
    const syncVoiceUi = (st, info) => {
      const act = typeof KLiveVoice !== "undefined" && KLiveVoice.isActive();
      if (vBtn) vBtn.classList.toggle("active", act);
      if (mBtn) { mBtn.hidden = !act; mBtn.style.opacity = info && info.muted ? "0.5" : "1"; }
      if (eBtn) eBtn.hidden = !act;
      if (metaEl) {
        const lat = info && info.lastLatencyMs != null ? ` · ${info.lastLatencyMs}ms` : "";
        const mTag = info && info.mode === "fallback_speech" ? " (fallback STT)" : info && info.mode === "gemini_live" ? " (Live Audio)" : "";
        metaEl.textContent = `${st}${mTag}${lat}`;
      }
      setFaceState(st === "idle" ? "sleeping" : st === "muted" || st === "reconnecting" ? "thinking" : st);
    };
    if (vBtn && typeof KLiveVoice !== "undefined") {
      vBtn.onclick = async () => {
        if (KLiveVoice.isActive()) { KLiveVoice.endSession(); syncVoiceUi("idle", {}); return; }
        const res = await KLiveVoice.startSession({
          onState: syncVoiceUi,
          onTranscript: (role, txt) => { if (txt) appendMsg(role, txt); },
          onTurn: async (transcript) => { await sendHomePrompt(transcript); },
        });
        if (res && res.active) startWaveLoop();
      };
      if (mBtn) mBtn.onclick = () => { const m = KLiveVoice.toggleMute(); syncVoiceUi(m ? "muted" : "listening", { muted: m, mode: KLiveVoice.getMode() }); };
      if (eBtn) eBtn.onclick = () => { KLiveVoice.endSession(); syncVoiceUi("idle", {}); };
    }
    document.querySelectorAll("[data-v3prompt]").forEach(b => { b.onclick = () => sendHomePrompt(b.dataset.v3prompt); });
    window.addEventListener("kairo:render-chart", ev => {
      const d = ev.detail || {};
      if (d.symbol) chartAction({ action: "open", symbol: d.symbol, tf: d.tf, compareTf: d.compareTf });
    });
    window.addEventListener("kairo:chart-action", ev => {
      chartAction(ev.detail || {});
    });
    window.addEventListener("kairo:barge-in", () => {
      clearDemoTimers();
    });
  }

  /* ---- Markets: searchable 20-instrument picker + full-screen chart ---- */
  function initMarketsEnhancements() {
    const pickerBtn = $("v3SymSearch"), drawer = $("v3SymDrawer"), filterInp = $("v3SymFilter"), listEl = $("v3SymList");
    if (pickerBtn && drawer && filterInp && listEl) {
      const renderList = q => {
        listEl.textContent = "";
        const needle = String(q || "").trim().toLowerCase();
        for (const [cat, syms] of Object.entries(CATEGORIES)) {
          const hits = syms.filter(s => !needle || s.toLowerCase().includes(needle) || cat.toLowerCase().includes(needle));
          if (!hits.length) continue;
          listEl.append(mk("div", "v3cat", cat));
          for (const s of hits) {
            const row = mk("button", "v3symrow");
            row.type = "button";
            const isExt = cat.includes("External");
            row.append(mk("b", "", s), mk("span", "wbadge " + (isExt ? "ext" : "broker"), isExt ? "External" : "MT5"));
            row.onclick = () => {
              drawer.hidden = true;
              if (typeof selectInstrumentCached === "function") selectInstrumentCached(s);
              else if (typeof analyse === "function") analyse(s);
            };
            listEl.append(row);
          }
        }
      };
      pickerBtn.onclick = () => { drawer.hidden = !drawer.hidden; if (!drawer.hidden) { renderList(""); filterInp.value = ""; filterInp.focus(); } };
      filterInp.oninput = () => renderList(filterInp.value);
    }
    const fsBtn = $("fsBtn"), stage = $("stage");
    if (fsBtn && stage) {
      fsBtn.onclick = () => {
        const on = stage.classList.toggle("v3fs");
        fsBtn.textContent = on ? "Exit Fullscreen" : "Fullscreen";
        if (typeof draw === "function") setTimeout(() => { try { draw(); } catch (e) {} }, 60);
      };
    }
  }

  /* ---- Discover: 5-tab opportunity scanner ---- */
  async function loadWeeklyData() {
    try {
      const r = await fetch("data/weekly-scan.json?t=" + Date.now(), { cache: "no-store" });
      if (r.ok) lastWeekly = await r.json();
    } catch (e) {}
    renderDiscoverTab(discoverTab);
  }

  function renderDiscoverTab(tab) {
    discoverTab = tab;
    document.querySelectorAll("[data-dtab]").forEach(b => b.classList.toggle("on", b.dataset.dtab === tab));
    const box = $("v3DiscoverBody");
    if (!box) return;
    box.textContent = "";
    const wl = getWatchlist();
    if (tab === "watchlist") {
      if (!wl.length) { box.append(mk("p", "v3empty", "No symbols saved yet. Tap ★ Watch on any instrument in Radar or Weekly tabs.")); return; }
      for (const s of wl) {
        const row = mk("div", "v3row");
        row.append(mk("b", "", s));
        const actions = mk("div", "v3acts");
        const openB = mk("button", "ghost", "Open Chart"); openB.type = "button";
        openB.onclick = () => { navigate("markets"); if (typeof selectInstrumentCached === "function") selectInstrumentCached(s); else if (typeof analyse === "function") analyse(s); };
        const rmB = mk("button", "ghost", "Remove"); rmB.type = "button";
        rmB.onclick = () => { toggleWatch(s); renderDiscoverTab("watchlist"); };
        actions.append(openB, rmB); row.append(actions); box.append(row);
      }
      return;
    }
    const rep = lastWeekly;
    if (!rep) { box.append(mk("p", "v3empty", "Loading scanner results… Tap Scan Now to run a live scan.")); return; }
    let list = [];
    if (tab === "sunday") list = rep.topPicks || [];
    else if (tab === "weekly") list = [...(rep.topPicks || []), ...(rep.watchlist || [])];
    else if (tab === "developing") list = (rep.watchlist || []).filter(x => x.stage && /WAIT|AWAITING|POTENTIAL|REVALIDATION/i.test(x.stage));
    else if (tab === "radar") list = [...(rep.topPicks || []), ...(rep.watchlist || [])];
    if (!list.length) { box.append(mk("p", "v3empty", rep.recommendation || "WAIT — no setups qualify right now.")); return; }
    for (const rawP of list) {
      const ci = typeof KIntel !== "undefined" ? KIntel.get(rawP.symbol) : null;
      const p = (typeof KWeekly !== "undefined" && typeof KWeekly.revalidatePick === "function")
        ? KWeekly.revalidatePick(rawP, { nowMs: Date.now(), price: ci ? ci.price : null, m15Trend: ci && ci.mtf && ci.mtf.tf && ci.mtf.tf.M15 ? ci.mtf.tf.M15.trend : null, m5Trend: ci && ci.mtf && ci.mtf.tf && ci.mtf.tf.M5 ? ci.mtf.tf.M5.trend : null, reportMs: rep.generatedAtMs || null })
        : rawP;
      const card = mk("div", "v3rowcard");
      const top = mk("div", "v3rh");
      top.append(mk("b", "", `${p.symbol} · ${(p.side || "neutral").toUpperCase()} · ${p.strategy || "swing"}`));
      top.append(mk("span", "wbadge " + (p.brokerSpecific ? "broker" : "ext"), p.brokerSpecific ? "JustMarkets MT5" : "External — Verify"));
      card.append(top);
      card.append(mk("small", "", `Stage: ${p.stage} · Score: ${p.score} (not win prob.)${p.rr1 != null ? " · " + p.rr1 + "R" : ""}`));
      if (p.downgradeReason) card.append(mk("small", "", `Revalidation: ${p.downgradeReason}`));
      const acts = mk("div", "v3acts");
      const oBtn = mk("button", "ghost", "Open Analysis"); oBtn.type = "button";
      oBtn.onclick = () => { navigate("markets"); if (typeof selectInstrumentCached === "function") selectInstrumentCached(p.symbol); else if (typeof analyse === "function") analyse(p.symbol); };
      const wBtn = mk("button", "ghost", wl.includes(p.symbol) ? "★ Watching" : "☆ Watch"); wBtn.type = "button";
      wBtn.onclick = () => { toggleWatch(p.symbol); renderDiscoverTab(tab); };
      acts.append(oBtn, wBtn); card.append(acts);
      box.append(card);
    }
  }

  function initDiscover() {
    document.querySelectorAll("[data-dtab]").forEach(b => { b.onclick = () => renderDiscoverTab(b.dataset.dtab); });
  }

  /* ---- Intelligence & News ---- */
  function renderIntelligence() {
    const box = $("v3IntelBody");
    if (!box) return;
    box.textContent = "";
    const nowUtc = new Date();
    const hr = nowUtc.getUTCHours();
    const isWknd = typeof KWeekly !== "undefined" && typeof KWeekly.isWeekendFxClosure === "function" && KWeekly.isWeekendFxClosure(nowUtc.getTime());
    const sess = isWknd ? "FX Markets Closed (Weekend · Crypto 24/7)" : (hr < 7 ? "Asia" : hr < 12 ? "London" : hr < 16 ? "London / New York Overlap" : hr < 21 ? "New York" : "Late / Rollover");
    const sCard = mk("div", "v3icard");
    sCard.append(mk("h3", "", "Active Market Session"), mk("p", "", `${sess} · ${nowUtc.toISOString().slice(11, 16)} UTC (${typeof KWeekly !== "undefined" ? KWeekly.formatLagosTime(Date.now()) : ""})`));
    box.append(sCard);

    // Currency strength & DXY from cached live data or weekly scan
    const im = (typeof data !== "undefined" && data && data.mtf && data.mtf.intermarket) || (lastWeekly && lastWeekly.intermarket) || lastIm;
    const imCard = mk("div", "v3icard");
    imCard.append(mk("h3", "", "Currency Strength & DXY"));
    if (im && im.dxy && im.dxy.summary) imCard.append(mk("p", "", im.dxy.summary));
    if (im && Array.isArray(im.ranked) && im.ranked.length) {
      for (const c of im.ranked) {
        const line = mk("div", "v3barline");
        line.append(mk("b", "", c.cur));
        const track = mk("div", "v3bartrack");
        const fill = mk("div", "v3barfill " + (c.score >= 0 ? "up" : "dn"));
        fill.style.width = Math.min(100, Math.max(8, Math.abs(c.score) * 45)) + "%";
        track.append(fill); line.append(track, mk("small", "", (c.score >= 0 ? "+" : "") + c.score));
        imCard.append(line);
      }
    } else if (im && im.strongest) {
      imCard.append(mk("p", "", `Strongest: ${im.strongest} · Weakest: ${im.weakest || "n/a"}`));
    } else {
      imCard.append(mk("p", "", "Load a market in Markets or run a Weekly Scan to compute live strength."));
    }
    box.append(imCard);

    // Economic Calendar & News
    const nCard = mk("div", "v3icard");
    nCard.append(mk("h3", "", "Economic Calendar & High-Impact Events"));
    const newsList = (typeof KData !== "undefined" && KData.news) ? KData.news() : [];
    const relList = (typeof KData !== "undefined" && KData.released) ? KData.released() : [];
    if (!newsList.length && !relList.length) {
      nCard.append(mk("p", "", "No high-impact events loaded from broker feed yet. Events update automatically when feed/live.json refreshes."));
    } else {
      for (const n of newsList.slice(0, 8)) {
        nCard.append(mk("div", "v3nrow", `Upcoming · ${n.cur} · ${n.name} (${new Date(n.t * 1000).toISOString().slice(11, 16)} UTC)`));
      }
      for (const r of relList.slice(0, 5)) {
        nCard.append(mk("div", "v3nrow", `Released · ${r.cur} · ${r.name} (actual ${r.actual ?? "n/a"} vs forecast ${r.forecast ?? "n/a"})`));
      }
    }
    box.append(nCard);
  }

  /* ---- Portfolio (secure read-only MT5 adapter + local manual snapshot + paper journal) ---- */
  function renderPortfolio() {
    const box = $("v3PortfolioBody");
    if (!box) return;
    box.textContent = "";
    const snap = typeof KPortfolio !== "undefined" ? KPortfolio.getLatest() : null;
    if (!snap) { box.append(mk("p", "v3empty", "Portfolio module unavailable.")); return; }
    const cfg = KPortfolio.getConfig();
    const srcLabel = { paper_journal: "Paper Journal ($0/mo, on-device)", manual_snapshot: "Manual JustMarkets Snapshot (local only)", private_endpoint: "Private Authenticated Endpoint (read-only)", metaapi_readonly: "MetaApi Read-Only Investor" }[snap.source] || snap.source;

    const note = mk("div", "v3warnbox");
    note.append(mk("b", "", `Source: ${srcLabel} · Read-Only (Live Execution Disabled)`));
    note.append(mk("p", "", "Private account balances and credentials stay strictly in this browser's localStorage and are never sent to GitHub or the public feed branch."));
    box.append(note);

    // Risk warnings / alerts
    if (snap.warnings && snap.warnings.length) {
      const wc = mk("div", "v3warnbox");
      wc.append(mk("b", "", `Risk Warnings (${snap.warnings.length})`));
      for (const w of snap.warnings) wc.append(mk("div", "v3nrow", `• ${w.text}`));
      box.append(wc);
    }

    const hideBal = (() => { try { return localStorage.getItem("kairo_hide_bal") === "1"; } catch (e) { return false; } })();
    const dispCur = (() => { try { return localStorage.getItem("kairo_disp_cur") || "USD"; } catch (e) { return "USD"; } })();
    const ngnRate = 1600; // display-only approximate reference rate, clearly marked
    const a = snap.account;
    const eqDisplay = hideBal ? "••••••"
      : dispCur === "USC" ? `${(a.equityUsd * 100).toFixed(2)} USC`
      : dispCur === "NGN" ? `₦${Math.round(a.equityUsd * ngnRate).toLocaleString()} (approx)`
      : `$${fmt(a.equityUsd)}`;
    const wallet = mk("div", "v3wallet");
    const wTop = mk("div", "v3rh");
    wTop.append(mk("small", "", `Read-Only · ${srcLabel}`), mk("span", "wbadge broker", a.isCent ? "USC Cent" : a.currency));
    const wActs = mk("div", "v3acts");
    const eyeBtn = mk("button", "ghost", hideBal ? "Show" : "Hide"); eyeBtn.type = "button";
    eyeBtn.onclick = () => { try { localStorage.setItem("kairo_hide_bal", hideBal ? "0" : "1"); } catch (e) {} renderPortfolio(); };
    const curBtn = mk("button", "ghost", dispCur); curBtn.type = "button";
    curBtn.onclick = () => { const next = dispCur === "USD" ? "USC" : dispCur === "USC" ? "NGN" : "USD"; try { localStorage.setItem("kairo_disp_cur", next); } catch (e) {} renderPortfolio(); };
    wActs.append(eyeBtn, curBtn);
    wallet.append(wTop, mk("div", "wval", eqDisplay), mk("small", "", `Floating P&L: ${hideBal ? "•••" : (a.isCent ? a.floatingPnl.toFixed(2) + " USC ($" + fmt(a.floatingPnlUsd) + ")" : "$" + fmt(a.floatingPnl))} · Live execution disabled`), wActs);
    box.append(wallet);

    // Risk warnings / alerts
    if (snap.warnings && snap.warnings.length) {
      const wc = mk("div", "v3warnbox");
      wc.append(mk("b", "", `Risk Warnings (${snap.warnings.length})`));
      for (const w of snap.warnings) wc.append(mk("div", "v3nrow", `• ${w.text}`));
      box.append(wc);
    }

    const balTxt = hideBal ? "••••" : (a.isCent ? `${a.balance.toFixed(2)} USC ($${fmt(a.balanceUsd)})` : `$${fmt(a.balance)}`);
    const eqTxt = hideBal ? "••••" : (a.isCent ? `${a.equity.toFixed(2)} USC ($${fmt(a.equityUsd)})` : `$${fmt(a.equity)}`);
    const stats = [
      ["Account Currency", a.isCent ? "USC (JustMarkets Cent)" : a.currency],
      ["Balance", balTxt],
      ["Equity", eqTxt],
      ["Margin / Free", `${hideBal ? "••" : fmt(a.margin)} / ${hideBal ? "••" : fmt(a.freeMargin)} ${a.currency}`],
      ["Open Positions / Risk", `${snap.exposure.openCount} · ${snap.exposure.totalRiskPct != null ? snap.exposure.totalRiskPct + "%" : "n/a"} ($${fmt(snap.exposure.totalRiskUsd)})`],
      ["Equity Curve", "Shown when real history exists (never fabricated)"],
    ];
    const grid = mk("div", "v3pgrid");
    for (const [k, v] of stats) {
      const c = mk("div", "v3scard");
      c.append(mk("small", "", k), mk("b", "", v));
      grid.append(c);
    }
    box.append(grid);

    const curEntries = Object.entries(snap.exposure.netCurrencies || {});
    if (curEntries.length) {
      const ec = mk("div", "v3icard");
      ec.append(mk("h3", "", "Aggregate Currency Exposure"));
      const row = mk("div", "v3chips");
      for (const [cur, net] of curEntries) row.append(mk("span", "wbadge " + (Math.abs(net) >= 2 ? "ext" : "broker"), `${cur}: ${net > 0 ? "+" : ""}${net}`));
      ec.append(row); box.append(ec);
    }

    const askBtn = mk("button", "go", "Ask Kairo to analyze my portfolio");
    askBtn.type = "button";
    askBtn.onclick = () => { navigate("home"); sendHomePrompt("Analyze my portfolio, exposure, and risk warnings."); };
    box.append(askBtn);

    if (snap.positions && snap.positions.length) {
      const oc = mk("div", "v3icard");
      oc.append(mk("h3", "", "Open Positions (Read-Only)"));
      for (const p of snap.positions) {
        const line = mk("div", "v3row");
        const info = `${p.brokerSymbol || p.symbol} · ${p.side.toUpperCase()} ${p.volume} · Entry ${p.entry ?? "n/a"} · SL ${p.sl ?? "NONE"} · TP ${p.tp ?? "n/a"} · P&L ${hideBal ? "•••" : p.profit + " " + a.currency}`;
        line.append(mk("small", "", info));
        const ob = mk("button", "ghost", "Chart"); ob.type = "button";
        ob.onclick = () => { navigate("markets"); if (typeof selectInstrumentCached === "function") selectInstrumentCached(p.symbol); else if (typeof analyse === "function") analyse(p.symbol); };
        line.append(ob); oc.append(line);
      }
      box.append(oc);
    }

    const cc = mk("details", "v3icard");
    cc.append(mk("summary", "", "Read-Only Account Connection & Manual Snapshot"));
    const modeSel = mk("select", "");
    [["paper_journal", "Paper Journal ($0/mo)"], ["manual_snapshot", "Manual JustMarkets Snapshot ($0/mo, local)"], ["private_endpoint", "Private HTTPS Endpoint (read-only)"], ["metaapi_readonly", "MetaApi Read-Only Investor (paid after trial)"]].forEach(([val, lab]) => {
      const op = mk("option", "", lab); op.value = val; modeSel.append(op);
    });
    modeSel.value = cfg.mode;
    const statusP = mk("small", "", "Credentials and snapshots are stored only in this browser.");
    const saveMode = mk("button", "ghost", "Save Source"); saveMode.type = "button";
    saveMode.onclick = () => { KPortfolio.saveConfig({ mode: modeSel.value }); renderPortfolio(); };
    cc.append(modeSel, saveMode, statusP);

    if (cfg.mode === "manual_snapshot") {
      const balIn = mk("input", ""); balIn.placeholder = `Balance (${a.currency})`; balIn.type = "number"; balIn.step = "any"; balIn.value = a.balance || "";
      const curIn = mk("select", ""); [["USC", "USC (Cent)"], ["USD", "USD (Standard)"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; curIn.append(o); }); curIn.value = a.currency;
      const saveM = mk("button", "go", "Save Local Snapshot"); saveM.type = "button";
      saveM.onclick = () => {
        const b = parseFloat(balIn.value) || 0;
        KPortfolio.saveManualSnapshot({ account: { currency: curIn.value, balance: b, equity: b }, positions: snap.positions || [] });
        renderPortfolio();
      };
      cc.append(balIn, curIn, saveM);
    }
    box.append(cc);
  }

  /* ---- Native iOS-style Settings Hub (11 Dedicated Subpages) ---- */
  const SETTINGS_GROUPS = [
    ["ai", "AI Providers & Models", "Claude / Google keys & active model", "#9278FF", "AI"],
    ["apis", "API Connections", "Twelve Data & external reference feeds", "#60DFFF", "AP"],
    ["voice", "Voice & Live Conversations", "Gemini Live native audio & fallback speech", "#34D399", "VO"],
    ["appearance", "Kairo Appearance", "Face animation, lighting & reactive waveform", "#F5C76B", "KA"],
    ["data", "Market Data & Broker", "JustMarkets MT5 feed branch & freshness", "#60DFFF", "MT"],
    ["portfolio", "Portfolio Connection", "Read-only private endpoint, MetaApi or manual", "#34D399", "PF"],
    ["risk", "Trading & Risk", "USD / JustMarkets USC, 1%/2% limits & kill switch", "#FB647C", "RK"],
    ["scanner", "Scanner & Notifications", "Sunday 20:00 WAT auto-scan & watchlist", "#F5C76B", "SC"],
    ["display", "Display & Accessibility", "100% zoom layout, reduced motion & contrast", "#9278FF", "DA"],
    ["privacy", "Security & Privacy", "Local-only keys & paper-only execution lock", "#34D399", "SP"],
    ["diagnostics", "Diagnostics & Updates", "Engine version, reload app & connection health", "#9CAAC0", "DX"],
  ];

  function renderSettingsHome() {
    settingsSub = null;
    const box = $("v3SettingsBody");
    if (!box) return;
    box.textContent = "";
    const list = mk("div", "v3slist");
    for (const [id, title, sub, col, code] of SETTINGS_GROUPS) {
      const row = mk("button", "v3srow");
      row.type = "button";
      const left = mk("div", ""); left.style.display = "flex"; left.style.alignItems = "center";
      const ico = mk("span", "v3sicon", code); ico.style.background = col;
      const txt = mk("div", "");
      txt.append(mk("b", "", title), mk("small", "", sub));
      left.append(ico, txt);
      row.append(left, mk("span", "v3chev", "›"));
      row.onclick = () => renderSettingsSub(id, title);
      list.append(row);
    }
    box.append(list);
  }

  function renderSettingsSub(id, title) {
    settingsSub = id;
    const box = $("v3SettingsBody");
    if (!box) return;
    box.textContent = "";
    const back = mk("button", "ghost", "← Settings");
    back.type = "button";
    back.onclick = renderSettingsHome;
    box.append(back, mk("h3", "v3stitle", title));

    if (id === "ai") {
      const card = mk("div", "v3icard");
      card.append(mk("p", "", "Your existing Google AI and Anthropic Claude keys and model choices are preserved locally in this browser."));
      const statusRow = mk("div", "v3chips");
      const gOk = typeof KGoogle !== "undefined" && !!KGoogle.key();
      const cOk = typeof KBrain !== "undefined" && !!KBrain.key();
      statusRow.append(
        mk("span", "wbadge " + (gOk ? "broker" : "ext"), `Google AI: ${gOk ? "Connected" : "Not set"}`),
        mk("span", "wbadge " + (cOk ? "broker" : "ext"), `Claude: ${cOk ? "Connected" : "Not set"}`)
      );
      card.append(statusRow);
      if (typeof KBrain !== "undefined" && KBrain.MODELS) {
        const mLabel = mk("small", "", "Claude model");
        const mSel = mk("select", "");
        for (const m in KBrain.MODELS) { const o = mk("option", "", KBrain.MODELS[m]); o.value = m; mSel.append(o); }
        mSel.value = KBrain.model();
        mSel.onchange = () => { KBrain.setModel(mSel.value); KBrain.reset(); msg.textContent = `Model saved: ${KBrain.MODELS[mSel.value] || mSel.value}`; };
        card.append(mLabel, mSel);
      }
      const pSel = mk("select", "");
      [["google", "Google AI (Kairo brain & Gemini Live)"], ["claude", "Anthropic Claude (optional brain)"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; pSel.append(o); });
      const kIn = mk("input", ""); kIn.type = "password"; kIn.placeholder = "Paste API key to save/update"; kIn.autocomplete = "off";
      const msg = mk("small", "", "");
      const row = mk("div", "v3chips");
      const saveB = mk("button", "go", "Save Key"); saveB.type = "button";
      saveB.onclick = () => {
        const v = kIn.value.trim();
        if (!v) { msg.textContent = "Paste a key first."; return; }
        if (pSel.value === "google" && typeof KGoogle !== "undefined") KGoogle.setKey(v);
        else if (typeof KBrain !== "undefined") KBrain.setKey(v);
        if (typeof KBrain !== "undefined") KBrain.reset();
        kIn.value = "";
        renderSettingsSub(id, title);
      };
      const clrB = mk("button", "ghost", "Clear Selected"); clrB.type = "button";
      clrB.onclick = () => {
        if (pSel.value === "google" && typeof KGoogle !== "undefined") KGoogle.setKey("");
        else if (typeof KBrain !== "undefined") KBrain.setKey("");
        if (typeof KBrain !== "undefined") KBrain.reset();
        renderSettingsSub(id, title);
      };
      row.append(saveB, clrB);
      card.append(pSel, kIn, row, msg);
      box.append(card);
    } else if (id === "apis") {
      const card = mk("div", "v3icard");
      card.append(mk("p", "", "Keys stay strictly in browser localStorage with zero reconnection required."));
      const gOk = typeof KGoogle !== "undefined" && !!KGoogle.key();
      const cOk = typeof KBrain !== "undefined" && !!KBrain.key();
      const tOk = typeof KData !== "undefined" && !!KData.key();
      const statusRow = mk("div", "v3chips");
      statusRow.append(
        mk("span", "wbadge " + (gOk ? "broker" : "ext"), `Google AI: ${gOk ? "Connected" : "Not set"}`),
        mk("span", "wbadge " + (cOk ? "broker" : "ext"), `Claude: ${cOk ? "Connected" : "Not set"}`),
        mk("span", "wbadge " + (tOk ? "broker" : "ext"), `Twelve Data: ${tOk ? "Connected" : "Optional"}`)
      );
      card.append(statusRow);
      const sSel = mk("select", "");
      [["twelve", "Twelve Data (external FX fallback)"], ["google", "Google AI"], ["claude", "Anthropic Claude"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; sSel.append(o); });
      const kIn = mk("input", ""); kIn.type = "password"; kIn.placeholder = "Paste API key to save/update"; kIn.autocomplete = "off";
      const msg = mk("small", "", "");
      const row = mk("div", "v3chips");
      const saveB = mk("button", "go", "Save Key"); saveB.type = "button";
      saveB.onclick = () => {
        const v = kIn.value.trim();
        if (!v) { msg.textContent = "Paste a key first."; return; }
        if (sSel.value === "twelve" && typeof KData !== "undefined") KData.setKey(v);
        else if (sSel.value === "google" && typeof KGoogle !== "undefined") KGoogle.setKey(v);
        else if (typeof KBrain !== "undefined") KBrain.setKey(v);
        if (typeof KBrain !== "undefined") KBrain.reset();
        renderSettingsSub(id, title);
      };
      const clrB = mk("button", "ghost", "Clear Selected"); clrB.type = "button";
      clrB.onclick = () => {
        if (sSel.value === "twelve" && typeof KData !== "undefined") KData.setKey("");
        else if (sSel.value === "google" && typeof KGoogle !== "undefined") KGoogle.setKey("");
        else if (typeof KBrain !== "undefined") KBrain.setKey("");
        if (typeof KBrain !== "undefined") KBrain.reset();
        renderSettingsSub(id, title);
      };
      row.append(saveB, clrB);
      card.append(sSel, kIn, row, msg);
      box.append(card);
    } else if (id === "voice") {
      const p = loadPrefs();
      const card = mk("div", "v3icard");
      card.append(mk("p", "", "Continuous bidirectional voice uses Gemini Live API (with your Google AI key) or automatic continuous Web Speech fallback."));
      const st = typeof KLiveVoice !== "undefined" ? `${KLiveVoice.getState()} (${KLiveVoice.getMode() === "gemini_live" ? "Live Audio" : KLiveVoice.getMode() === "fallback_speech" ? "Fallback STT" : "Idle"})` : "unavailable";
      card.append(mk("small", "", `Status: ${st}`));
      const lmSel = mk("select", "");
      [["models/gemini-live-1", "gemini-live-1 (default GA)"], ["models/gemini-4-live", "gemini-4-live (alt GA)"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; lmSel.append(o); });
      lmSel.value = p.liveModel; lmSel.onchange = () => savePrefs({ liveModel: lmSel.value });
      const nmSel = mk("select", "");
      [["queue", "Queue news silently during voice"], ["off", "Disable voice news alerts"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; nmSel.append(o); });
      nmSel.value = p.newsMode; nmSel.onchange = () => savePrefs({ newsMode: nmSel.value });
      const spSel = mk("select", "");
      [["0.9", "0.9×"], ["1", "1.0× (normal)"], ["1.15", "1.15×"], ["1.3", "1.3×"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; spSel.append(o); });
      spSel.value = String(p.speechRate); spSel.onchange = () => savePrefs({ speechRate: parseFloat(spSel.value) || 1 });
      const mkChk = (label, key) => {
        const w = mk("label", "v3check"); const c = mk("input", ""); c.type = "checkbox"; c.checked = p[key] !== false;
        c.onchange = () => savePrefs({ [key]: c.checked }); w.append(c, mk("small", "", " " + label)); return w;
      };
      const diagOut = mk("small", "", "");
      const testMicB = mk("button", "ghost", "Test Mic"); testMicB.type = "button";
      testMicB.onclick = async () => { const r = typeof KLiveVoice !== "undefined" ? await KLiveVoice.testMic() : { ok: false, error: "Unavailable" }; diagOut.textContent = r.ok ? r.message : "Mic: " + r.error; };
      const testSpkB = mk("button", "ghost", "Test Speaker"); testSpkB.type = "button";
      testSpkB.onclick = async () => { const r = typeof KLiveVoice !== "undefined" ? await KLiveVoice.testSpeaker() : { ok: false, error: "Unavailable" }; diagOut.textContent = r.ok ? r.message : "Speaker: " + r.error; };
      const goBtn = mk("button", "go", "Start Live Voice on Home"); goBtn.type = "button";
      goBtn.onclick = () => { navigate("home"); const vb = $("v3VoiceBtn"); if (vb) vb.click(); };
      const row = mk("div", "v3chips"); row.append(testMicB, testSpkB, goBtn);
      card.append(mk("small", "", "Gemini Live model"), lmSel, mk("small", "", "News interruption"), nmSel, mk("small", "", "Speech speed"), spSel, mkChk("Barge-in interruption", "bargeIn"), mkChk("Echo cancellation", "echoCancellation"), mkChk("Noise suppression", "noiseSuppression"), row, diagOut);
      box.append(card);
    } else if (id === "data") {
      const card = mk("div", "v3icard");
      const st = typeof KIntel !== "undefined" ? KIntel.getStatus() : { total: 20, brokerCount: 9, extCount: 11, analyzedCount: 0, freshCount: 0 };
      card.append(mk("p", "", `Canonical registry: ${st.total} instruments (${st.brokerCount} JustMarkets MT5 + ${st.extCount} external FX crosses). Analyzed: ${st.analyzedCount} · Fresh: ${st.freshCount}.`));
      const testOut = mk("small", "", st.disclosure || "");
      const testB = mk("button", "go", "Test Broker Feed"); testB.type = "button";
      testB.onclick = async () => {
        testOut.textContent = "Testing feed…";
        const t0 = Date.now();
        try {
          const r = await fetch("https://raw.githubusercontent.com/Sammy1x0/kairo/feed/live.json?t=" + t0, { cache: "no-store" });
          testOut.textContent = r.ok ? `Broker feed OK (${Date.now() - t0}ms)` : `Feed HTTP ${r.status}`;
        } catch (e) { testOut.textContent = "Feed test failed: " + e.message; }
      };
      const refreshB = mk("button", "ghost", "Refresh All 20"); refreshB.type = "button";
      refreshB.onclick = async () => { if (typeof KIntel !== "undefined") { await KIntel.refreshAll(); renderSettingsSub(id, title); } };
      const row = mk("div", "v3chips"); row.append(testB, refreshB);
      card.append(row, testOut);
      box.append(card);
    } else if (id === "risk") {
      const card = mk("div", "v3icard");
      if (typeof KRisk === "undefined") {
        card.append(mk("p", "", "Risk engine did not load. Reload the app to try again."));
        box.append(card);
      } else {
        const rs = KRisk.settings();
        const acctSel = mk("select", "");
        [["standard", "Standard (USD)"], ["cent", "JustMarkets Cent (USC)"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; acctSel.append(o); });
        acctSel.value = rs.accountType === "cent" ? "cent" : "standard";
        const balIn = mk("input", ""); balIn.type = "number"; balIn.step = "any"; balIn.placeholder = "Account balance (USD)"; balIn.value = rs.balanceUsd == null ? "" : rs.balanceUsd;
        const pctIn = mk("input", ""); pctIn.type = "number"; pctIn.step = "any"; pctIn.placeholder = "Risk per trade % (max 1)"; pctIn.value = rs.riskPct;
        const dayIn = mk("input", ""); dayIn.type = "number"; dayIn.step = "any"; dayIn.placeholder = "Daily loss limit % (max 3)"; dayIn.value = rs.dailyLossPct;
        const scaleWrap = mk("label", "v3check");
        const scaleIn = mk("input", ""); scaleIn.type = "checkbox"; scaleIn.checked = rs.allowCorrelatedScaling === true;
        scaleWrap.append(scaleIn, mk("small", "", " Scale down correlated trades instead of blocking"));
        const msg = mk("small", "", "Paper-only risk gate. Blocks or reduces size; never rounds up.");
        const saveB = mk("button", "go", "Save Risk Settings"); saveB.type = "button";
        saveB.onclick = () => {
          const num = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : null; };
          const acct = acctSel.value === "cent" ? "cent" : "standard";
          KRisk.save({ accountType: acct, accountCurrency: acct === "cent" ? "USC" : "USD", balanceUsd: num(balIn.value), riskPct: num(pctIn.value), dailyLossPct: num(dayIn.value), allowCorrelatedScaling: scaleIn.checked === true });
          if (typeof regate === "function") regate();
          msg.textContent = `Saved (${acct === "cent" ? "JustMarkets USC" : "Standard USD"}).`;
        };
        const killB = mk("button", "ghost", rs.kill ? "Kill Switch: ON · Tap to disable" : "Kill Switch: Off"); killB.type = "button";
        killB.onclick = () => {
          const next = !KRisk.settings().kill;
          KRisk.save({ kill: next });
          if (typeof regate === "function") regate();
          killB.textContent = next ? "Kill Switch: ON · Tap to disable" : "Kill Switch: Off";
        };
        const row = mk("div", "v3chips"); row.append(saveB, killB);
        card.append(mk("small", "", "Account type"), acctSel, mk("small", "", "Balance (USD)"), balIn, mk("small", "", "Risk per trade % (max 1)"), pctIn, mk("small", "", "Daily loss limit % (max 3)"), dayIn, scaleWrap, row, msg);
        box.append(card);
      }
    } else if (id === "portfolio") {
      const c = mk("div", "v3icard");
      const cfg = typeof KPortfolio !== "undefined" ? KPortfolio.getConfig() : { mode: "paper_journal" };
      const modeSel = mk("select", "");
      [["paper_journal", "Paper Journal ($0/mo)"], ["manual_snapshot", "Manual JustMarkets Snapshot ($0/mo, local)"], ["private_endpoint", "Private HTTPS Read-Only Endpoint"], ["metaapi_readonly", "MetaApi Read-Only Investor"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; modeSel.append(o); });
      modeSel.value = cfg.mode || "paper_journal";
      const out = mk("small", "", "Read-only only. Live order execution is disabled.");
      const saveB = mk("button", "go", "Save Source"); saveB.type = "button";
      saveB.onclick = () => { if (typeof KPortfolio !== "undefined") KPortfolio.saveConfig({ mode: modeSel.value }); out.textContent = `Saved source: ${modeSel.value}`; };
      const openB = mk("button", "ghost", "Open Portfolio"); openB.type = "button"; openB.onclick = () => navigate("portfolio");
      const row = mk("div", "v3chips"); row.append(saveB, openB);
      c.append(mk("small", "", "Portfolio data source"), modeSel, row, out); box.append(c);
    } else if (id === "scanner") {
      const p = loadPrefs();
      const c = mk("div", "v3icard");
      const st = typeof KIntel !== "undefined" ? KIntel.getStatus() : { analyzedCount: 0, total: 20, lastRunMs: null };
      const lastTxt = st.lastRunMs ? new Date(st.lastRunMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "pending";
      c.append(mk("p", "", `KIntel monitoring: ${st.analyzedCount}/${st.total} instruments · Last run: ${lastTxt}. Sunday 20:00 WAT weekly scan runs on GitHub Actions; browser polling pauses when phone is locked/closed.`));
      const ivSel = mk("select", "");
      [["30", "Every 30 seconds"], ["60", "Every 60 seconds (default)"], ["120", "Every 2 minutes"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; ivSel.append(o); });
      ivSel.value = String(p.scanIntervalSec);
      ivSel.onchange = () => { const s = Number(ivSel.value) || 60; savePrefs({ scanIntervalSec: s }); if (typeof KIntel !== "undefined") KIntel.start(s * 1000); };
      const mkChk = (label, key) => {
        const w = mk("label", "v3check"); const chk = mk("input", ""); chk.type = "checkbox"; chk.checked = p[key] !== false;
        chk.onchange = () => savePrefs({ [key]: chk.checked }); w.append(chk, mk("small", "", " " + label)); return w;
      };
      const b = mk("button", "go", "Open Discover Scanner"); b.type = "button"; b.onclick = () => navigate("discover");
      c.append(mk("small", "", "Browser refresh interval"), ivSel, mkChk("Setup confirmation alerts", "setupAlerts"), mkChk("High-impact news alerts", "newsAlerts"), mkChk("Sunday 20:00 WAT briefing", "sundayAuto"), b);
      box.append(c);
    } else if (id === "appearance") {
      const p = loadPrefs();
      const c = mk("div", "v3icard");
      const mkChk = (label, key) => {
        const w = mk("label", "v3check"); const chk = mk("input", ""); chk.type = "checkbox"; chk.checked = p[key] !== false;
        chk.onchange = () => savePrefs({ [key]: chk.checked }); w.append(chk, mk("small", "", " " + label)); return w;
      };
      const animSel = mk("select", "");
      [["full", "Full animation"], ["reduced", "Reduced"], ["off", "Static"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; animSel.append(o); });
      animSel.value = p.animIntensity; animSel.onchange = () => savePrefs({ animIntensity: animSel.value });
      c.append(mkChk("Show animated face on Home", "faceEnabled"), mk("small", "", "Animation intensity"), animSel, mkChk("Reactive voice waveform", "waveform"), mkChk("Battery-saving mode", "batterySaver"), mkChk("Reduced motion", "reducedMotion"));
      box.append(c);
    } else if (id === "display") {
      const p = loadPrefs();
      const c = mk("div", "v3icard");
      const txSel = mk("select", "");
      [["compact", "Compact"], ["normal", "Normal (100%)"], ["large", "Large"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; txSel.append(o); });
      txSel.value = p.textSize; txSel.onchange = () => savePrefs({ textSize: txSel.value });
      const chSel = mk("select", "");
      [["compact", "Compact (260px)"], ["standard", "Standard (320px)"], ["tall", "Tall (420px)"]].forEach(([v, l]) => { const o = mk("option", "", l); o.value = v; chSel.append(o); });
      chSel.value = p.chartHeight; chSel.onchange = () => savePrefs({ chartHeight: chSel.value });
      const hcW = mk("label", "v3check"); const hc = mk("input", ""); hc.type = "checkbox"; hc.checked = !!p.highContrast;
      hc.onchange = () => savePrefs({ highContrast: hc.checked }); hcW.append(hc, mk("small", "", " High contrast mode"));
      c.append(mk("small", "", "Text size"), txSel, mk("small", "", "Chart height"), chSel, hcW);
      box.append(c);
    } else if (id === "privacy") {
      const c = mk("div", "v3icard");
      c.append(mk("p", "", "Execution lock: PAPER ONLY (automated live order execution is disabled). Browser localStorage is device-local — not encrypted hardware storage. Keys and private snapshots are never sent to GitHub."));
      const msg = mk("small", "", `Stored chat items: ${chatLog.length}`);
      const clrChat = mk("button", "ghost", "Clear Conversation History"); clrChat.type = "button";
      clrChat.onclick = () => { chatLog = []; saveChat(); const th = $("v3ChatThread"); if (th) th.textContent = ""; msg.textContent = "Conversation history cleared."; };
      const clrSnap = mk("button", "ghost", "Clear Portfolio Snapshot"); clrSnap.type = "button";
      clrSnap.onclick = () => { try { localStorage.removeItem("kairo_portfolio_snapshot"); } catch (e) {} msg.textContent = "Local portfolio snapshot cleared."; };
      const row = mk("div", "v3chips"); row.append(clrChat, clrSnap);
      c.append(row, msg);
      if (chatLog.length) {
        const det = mk("details", ""); det.append(mk("summary", "", `View Conversation History (${chatLog.length})`));
        for (const m of chatLog.slice(-15).reverse()) det.append(mk("div", "v3nrow", `${m.role === "user" ? "You" : "Kairo"}: ${m.text}`));
        c.append(det);
      }
      box.append(c);
    } else if (id === "diagnostics") {
      const c = mk("div", "v3icard");
      const ks = typeof KIntel !== "undefined" ? KIntel.getStatus() : null;
      const lines = [
        `Engine: ${typeof KEngine !== "undefined" ? KEngine.VERSION : "n/a"}`,
        `KIntel: ${ks ? `${ks.analyzedCount}/${ks.total} cached (${ks.freshCount} fresh)` : "n/a"}`,
        `Live Voice: ${typeof KLiveVoice !== "undefined" ? KLiveVoice.getState() + " / " + KLiveVoice.getMode() : "n/a"}`,
        `Watchlist: ${getWatchlist().length} favorites`,
        `Origin: ${typeof location !== "undefined" ? location.origin + location.pathname : "n/a"}`,
      ];
      lines.forEach(l => c.append(mk("div", "v3nrow", l)));
      const rBtn = mk("button", "go", "Reload Latest Version"); rBtn.type = "button";
      rBtn.onclick = () => { const el = $("reload"); if (el && typeof el.onclick === "function") el.onclick(); else location.reload(); };
      c.append(rBtn); box.append(c);
    }
  }

  const PREFS_KEY = "kairo_prefs";
  const DEFAULT_PREFS = Object.freeze({
    faceEnabled: true, animIntensity: "full", waveform: true, batterySaver: false, reducedMotion: false,
    textSize: "normal", chartHeight: "standard", highContrast: false,
    liveModel: "models/gemini-live-1", bargeIn: true, echoCancellation: true, noiseSuppression: true, speechRate: 1.0, newsMode: "queue",
    scanIntervalSec: 60, setupAlerts: true, newsAlerts: true, sundayAuto: true,
  });
  function loadPrefs() {
    try { return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) || "{}")) }; } catch (e) { return { ...DEFAULT_PREFS }; }
  }
  function applyPrefs(p) {
    const prefs = p || loadPrefs();
    if (typeof KLiveVoice !== "undefined" && KLiveVoice.configure) {
      KLiveVoice.configure({ liveModel: prefs.liveModel, bargeIn: prefs.bargeIn, echoCancellation: prefs.echoCancellation, noiseSuppression: prefs.noiseSuppression, speechRate: prefs.speechRate, newsMode: prefs.newsMode });
    }
    if (typeof document !== "undefined") {
      const box = $("corebox"); if (box) box.style.display = prefs.faceEnabled === false ? "none" : "";
      const cw = $("cwrap"); if (cw) cw.style.minHeight = prefs.chartHeight === "compact" ? "260px" : prefs.chartHeight === "tall" ? "420px" : "320px";
      document.documentElement.style.fontSize = prefs.textSize === "compact" ? "14px" : prefs.textSize === "large" ? "17px" : "";
      document.documentElement.classList.toggle("v3-hc", !!prefs.highContrast);
      document.documentElement.classList.toggle("v3-rm", !!(prefs.reducedMotion || prefs.batterySaver || prefs.animIntensity === "off"));
    }
  }
  function savePrefs(patch) {
    const next = { ...loadPrefs(), ...(patch || {}) };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch (e) {}
    applyPrefs(next);
    return next;
  }

  function init() {
    applyPrefs();
    document.querySelectorAll("[data-route]").forEach(b => { b.onclick = () => navigate(b.dataset.route); });
    initHome();
    initMarketsEnhancements();
    initDiscover();
    const initial = (typeof location !== "undefined" && location.hash) ? location.hash.slice(1) : "home";
    navigate(ROUTES.includes(initial) ? initial : "home");
  }

  return { init, navigate, getRoute: () => activeRoute, sendHomePrompt, chartAction, closeActiveChart, setFaceState, renderIntelligence, renderPortfolio, renderDiscoverTab, renderSettingsHome, getWatchlist, toggleWatch, loadPrefs, savePrefs, applyPrefs, SETTINGS_GROUPS, CATEGORIES, ROUTES };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KV3;
