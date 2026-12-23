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
    if (r === "discover" && typeof $("navWeekly")?.onclick === "function" && !weeklyEl?.dataset.loaded) {
      weeklyEl.dataset.loaded = "1";
      loadWeeklyData();
    }
    if (r === "intelligence") renderIntelligence();
    if (r === "portfolio") renderPortfolio();
    if (r === "settings") renderSettingsHome();
    if (r === "markets" && typeof draw === "function") setTimeout(() => { try { draw(); } catch (e) {} }, 30);
    if (r === "home" && activeChartCard) setTimeout(() => { try { activeChartCard.redraw(); } catch (e) {} }, 40);
  }

  /* ---- Home: Kairo AI multimodal workspace + inline interactive charts ---- */
  function appendMsg(role, text, chartNode) {
    const thread = $("v3ChatThread");
    if (!thread) return;
    const bubble = mk("div", "v3msg " + (role === "user" ? "user" : "ai"));
    if (text) bubble.append(mk("p", "", text));
    if (chartNode) bubble.append(chartNode);
    thread.append(bubble);
    thread.scrollTop = thread.scrollHeight;
  }

  async function sendHomePrompt(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return;
    appendMsg("user", text);
    chatLog.push({ role: "user", text, t: Date.now() });
    saveChat();
    setFaceState("analyzing");

    const curSym = (typeof data !== "undefined" && data && data.symbol) ? data.symbol : "EURUSD";
    const intent = typeof KChart !== "undefined" ? KChart.parseIntent(text, curSym) : { wantsChart: false };

    // Handle follow-up layer updates directly on the active inline chart
    if (activeChartCard && /add|show|toggle|highlight|mark|zoom/i.test(text) && !/analy[sz]e|compare/i.test(text) && intent.symbol === curSym) {
      activeChartCard.updateLayers(intent.layers);
    }

    let chartCard = null;
    let replyText = "";
    try {
      if (intent.wantsChart && intent.symbol && typeof KData !== "undefined") {
        let readObj = (typeof data !== "undefined" && data && data.symbol === intent.symbol) ? data : null;
        if (!readObj && KWeekly && KWeekly.BROKER_SYMBOLS.includes(intent.symbol)) {
          try { readObj = await KData.read(intent.symbol); } catch (e) { readObj = null; }
        }
        if (readObj && typeof KChart !== "undefined") {
          const mtf = readObj.mtf;
          const hz = mtf ? mtf.auto : "swing";
          const o = mtf && mtf.horizons[hz];
          const sum = o ? `${hz.toUpperCase()} · ${o.executionState || o.status}${o.setup ? " · " + o.setup.side.toUpperCase() + " " + o.setup.rr1 + "R" : ""}` : "Live read";
          chartCard = KChart.createInlineCard({
            read: readObj,
            symbol: intent.symbol,
            tf: intent.tf || (readObj.mtf ? KEngine.CFG.horizons[readObj.mtf.auto]?.set : "H1") || "H1",
            compareTf: intent.compareTf,
            layers: intent.layers,
            zoomBars: intent.zoomBars || 90,
            broker: !!readObj.broker,
            summary: sum,
            onOpen: (sym, tCode) => {
              navigate("markets");
              if (typeof analyse === "function") analyse(sym).then(() => { if (typeof setTf === "function") setTf(tCode); });
            },
          });
          activeChartCard = chartCard;
          replyText = (mtf && mtf.comparison && mtf.comparison.preferredReason)
            ? `${intent.symbol} (${readObj.broker ? "JustMarkets MT5" : "External reference"}): ${mtf.comparison.preferredReason}`
            : `Loaded ${intent.symbol} interactive chart with requested annotations.`;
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
      // If an AI brain key is configured, also enrich with grounded KBrain response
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
          ? ((KB.answer(text, data) || KB.summary(data) || []).join(" ") || "Try asking: Analyze XAUUSD, Compare H4 and M15 on EURUSD, or Show support and resistance on GBPUSD.")
          : "Ask me to analyze any market (e.g., \"Analyze XAUUSD\", \"Compare H4 and M15 on USDCHF\", or \"Check my portfolio\"). Paper only.";
      }
      appendMsg("ai", replyText, chartCard ? chartCard.element : null);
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

  function initHome() {
    loadChat();
    const thread = $("v3ChatThread");
    if (thread && !thread.children.length) {
      if (chatLog.length) {
        for (const m of chatLog.slice(-10)) appendMsg(m.role, m.text);
      } else {
        appendMsg("ai", "I am Kairo. Ask me to analyze any market, draw support and resistance, check breakouts or Head & Shoulders, compare timeframes, or review your paper portfolio.");
      }
    }
    const form = $("v3HomeForm"), inp = $("v3HomeInput");
    if (form && inp) {
      form.onsubmit = ev => { ev.preventDefault(); const v = inp.value; inp.value = ""; sendHomePrompt(v); };
    }
    document.querySelectorAll("[data-v3prompt]").forEach(b => { b.onclick = () => sendHomePrompt(b.dataset.v3prompt); });
    window.addEventListener("kairo:render-chart", ev => {
      const d = ev.detail || {};
      if (d.symbol) sendHomePrompt(`Show ${d.symbol} ${d.tf || "H1"}${d.compareTf ? " vs " + d.compareTf : ""}`);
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
              if (!isExt && typeof analyse === "function") analyse(s);
              else { navigate("discover"); renderDiscoverTab("weekly"); }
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
        openB.onclick = () => { navigate("markets"); if (typeof analyse === "function" && KWeekly.BROKER_SYMBOLS.includes(s)) analyse(s); };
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
    for (const p of list) {
      const card = mk("div", "v3rowcard");
      const top = mk("div", "v3rh");
      top.append(mk("b", "", `${p.symbol} · ${(p.side || "neutral").toUpperCase()} · ${p.strategy || "swing"}`));
      top.append(mk("span", "wbadge " + (p.brokerSpecific ? "broker" : "ext"), p.brokerSpecific ? "JustMarkets MT5" : "External — Verify"));
      card.append(top);
      card.append(mk("small", "", `Stage: ${p.stage} · Score: ${p.score}${p.rr1 != null ? " · " + p.rr1 + "R" : ""}`));
      const acts = mk("div", "v3acts");
      const oBtn = mk("button", "ghost", "Open Analysis"); oBtn.type = "button";
      oBtn.onclick = () => { navigate("markets"); if (typeof analyse === "function" && p.brokerSpecific) analyse(p.symbol); };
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
    const sess = hr < 7 ? "Asia" : hr < 12 ? "London" : hr < 16 ? "London / New York Overlap" : hr < 21 ? "New York" : "Late / Rollover";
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

    const a = snap.account;
    const balTxt = a.isCent ? `${a.balance.toFixed(2)} USC ($${fmt(a.balanceUsd)})` : `$${fmt(a.balance)}`;
    const eqTxt = a.isCent ? `${a.equity.toFixed(2)} USC ($${fmt(a.equityUsd)})` : `$${fmt(a.equity)}`;
    const pnlTxt = a.isCent ? `${a.floatingPnl.toFixed(2)} USC ($${fmt(a.floatingPnlUsd)})` : `$${fmt(a.floatingPnl)}`;
    const stats = [
      ["Account Currency", a.isCent ? "USC (JustMarkets Cent)" : a.currency],
      ["Balance", balTxt],
      ["Equity", eqTxt],
      ["Floating P&L", pnlTxt],
      ["Margin / Free Margin", `${fmt(a.margin)} / ${fmt(a.freeMargin)} ${a.currency}`],
      ["Open Positions / Risk", `${snap.exposure.openCount} · ${snap.exposure.totalRiskPct != null ? snap.exposure.totalRiskPct + "%" : "n/a"} ($${fmt(snap.exposure.totalRiskUsd)})`],
    ];
    const grid = mk("div", "v3pgrid");
    for (const [k, v] of stats) {
      const c = mk("div", "v3scard");
      c.append(mk("small", "", k), mk("b", "", v));
      grid.append(c);
    }
    box.append(grid);

    // Net currency exposure pills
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
        const info = `${p.brokerSymbol || p.symbol} · ${p.side.toUpperCase()} ${p.volume} · Entry ${p.entry ?? "n/a"} · SL ${p.sl ?? "NONE"} · TP ${p.tp ?? "n/a"} · P&L ${p.profit} ${a.currency}`;
        line.append(mk("small", "", info));
        const ob = mk("button", "ghost", "Chart"); ob.type = "button";
        ob.onclick = () => { navigate("markets"); if (typeof analyse === "function" && KWeekly.BROKER_SYMBOLS.includes(p.symbol)) analyse(p.symbol); };
        line.append(ob); oc.append(line);
      }
      box.append(oc);
    }

    // Read-only connection / manual snapshot controls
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

  /* ---- iPhone-style Settings Hub ---- */
  const SETTINGS_GROUPS = [
    ["ai", "AI Providers & Models", "Claude / Google keys & active model"],
    ["data", "Market Data & Broker", "JustMarkets MT5 feed & Twelve Data"],
    ["voice", "Kairo Voice & Face", "Voice selection, mute & animations"],
    ["risk", "Risk & Account", "Standard USD / JustMarkets USC, limits, kill switch"],
    ["scanner", "Scanner & Alerts", "Sunday 20:00 WAT schedule & watchlist"],
    ["privacy", "Security, Privacy & Diagnostics", "Local-only keys, paper-only lock, tests"],
  ];

  function renderSettingsHome() {
    settingsSub = null;
    const box = $("v3SettingsBody");
    if (!box) return;
    box.textContent = "";
    const list = mk("div", "v3slist");
    for (const [id, title, sub] of SETTINGS_GROUPS) {
      const row = mk("button", "v3srow");
      row.type = "button";
      const txt = mk("div", "");
      txt.append(mk("b", "", title), mk("small", "", sub));
      row.append(txt, mk("span", "v3chev", "›"));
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

    const openLegacy = () => { const fb = $("feedbox"); if (fb && typeof openFeed === "function") openFeed(); };
    if (id === "ai" || id === "data" || id === "voice" || id === "risk") {
      const card = mk("div", "v3icard");
      const desc = {
        ai: "Your existing Claude and Google AI API keys and model choices are preserved locally in this browser.",
        data: "JustMarkets MT5 feed branch (read-only) is prioritized for all 9 broker symbols. Twelve Data key is preserved for external FX fallback.",
        voice: "Manage voice style, mute state, and Kairo's animated face slot.",
        risk: "Standard USD or JustMarkets Cent (USC) sizing, 1% per-trade / 2% portfolio cap, correlated scaling toggle, and kill switch.",
      }[id];
      card.append(mk("p", "", desc));
      const btn = mk("button", "go", "Open Existing Controls");
      btn.type = "button"; btn.onclick = openLegacy;
      card.append(btn);
      box.append(card);
    } else if (id === "scanner") {
      const c = mk("div", "v3icard");
      c.append(mk("p", "", "Automatic Sunday scan: 20:00 Africa/Lagos (19:00 UTC) via independent GitHub Actions workflow. Manual Scan Now is always enabled."));
      const b = mk("button", "go", "Open Discover Scanner"); b.type = "button"; b.onclick = () => navigate("discover");
      c.append(b); box.append(c);
    } else if (id === "privacy") {
      const c = mk("div", "v3icard");
      c.append(mk("p", "", "Execution lock: PAPER ONLY (automated live order execution is disabled). API keys stay strictly in browser localStorage and are never sent to GitHub."));
      c.append(mk("p", "", `Engine version: ${typeof KEngine !== "undefined" ? KEngine.VERSION : "n/a"} · Watchlist items: ${getWatchlist().length}`));
      box.append(c);
    }
  }

  function init() {
    document.querySelectorAll("[data-route]").forEach(b => { b.onclick = () => navigate(b.dataset.route); });
    initHome();
    initMarketsEnhancements();
    initDiscover();
    const initial = (typeof location !== "undefined" && location.hash) ? location.hash.slice(1) : "markets";
    navigate(ROUTES.includes(initial) ? initial : "markets");
  }

  return { init, navigate, sendHomePrompt, setFaceState, renderIntelligence, renderPortfolio, renderDiscoverTab, getWatchlist, toggleWatch, CATEGORIES, ROUTES };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KV3;
