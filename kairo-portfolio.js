/* Kairo Read-Only Portfolio Monitor (Track 14).
   Strictly read-only: NEVER places, modifies, or closes live trades.
   NEVER writes account details or credentials to GitHub or any public branch.
   Supports:
     1) private_endpoint   — HTTPS GET to a private authenticated endpoint (e.g. future desktop KairoFeed -> Cloudflare Worker / private repo)
     2) metaapi_readonly   — optional MetaApi read-only Investor password REST endpoints (/account-information, /positions only)
     3) manual_snapshot    — local JustMarkets USC/USD snapshot saved strictly in browser localStorage ($0/mo, available immediately)
     4) paper_journal      — automatic fallback to KJournal paper positions & KRisk settings ($0/mo) */
"use strict";
const KPortfolio = (() => {
  const CFG_KEY = "kairo_portfolio_cfg";
  const SNAP_KEY = "kairo_portfolio_snap";
  const STALE_MS = 15 * 60 * 1000;
  const fin = Number.isFinite;
  const r2 = v => Math.round(v * 100) / 100;
  const normSym = s => String(s || "").toUpperCase().replace(/[^A-Z].*$/, "");
  const isCentCurrency = (cur, sym) => String(cur || "").toUpperCase() === "USC" || /\.c$/i.test(String(sym || ""));

  const ls = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; } };
  function getConfig() {
    const s = ls();
    try { return Object.assign({ mode: "paper_journal", endpointUrl: "", endpointToken: "", metaApiToken: "", metaApiAccountId: "", metaApiRegion: "london" }, s ? JSON.parse(s.getItem(CFG_KEY) || "{}") : {}); }
    catch (e) { return { mode: "paper_journal", endpointUrl: "", endpointToken: "", metaApiToken: "", metaApiAccountId: "", metaApiRegion: "london" }; }
  }
  function saveConfig(patch) {
    const next = Object.assign({}, getConfig(), patch || {});
    const s = ls();
    try { if (s) s.setItem(CFG_KEY, JSON.stringify(next)); } catch (e) {}
    return next;
  }

  function resolveRisk() {
    if (typeof KRisk !== "undefined") return KRisk;
    if (typeof require === "function") { try { return require("./kairo-risk.js"); } catch (e) {} }
    return null;
  }

  /* Normalize MetaApi, Private Endpoint, Manual Snapshot, or Paper Journal into one read-only schema. */
  function normalize(raw, opts) {
    const o = opts || {};
    const src = raw && typeof raw === "object" ? raw : {};
    const nowMs = fin(o.nowMs) ? o.nowMs : Date.now();
    const acctRaw = src.account || src.accountInformation || src;
    const posRaw = Array.isArray(src.positions) ? src.positions : [];
    const histRaw = Array.isArray(src.history) ? src.history : [];
    const rawCur = String(acctRaw.currency || acctRaw.accountCurrency || (acctRaw.accountType === "cent" ? "USC" : "USD")).toUpperCase();
    const anyCentPos = posRaw.some(p => isCentCurrency(rawCur, p && p.symbol));
    const isCent = rawCur === "USC" || acctRaw.isCent === true || acctRaw.accountType === "cent" || anyCentPos;
    const centDiv = isCent ? 100 : 1;

    const bal = fin(Number(acctRaw.balance)) ? Number(acctRaw.balance) : 0;
    const eq = fin(Number(acctRaw.equity)) ? Number(acctRaw.equity) : bal;
    const margin = fin(Number(acctRaw.margin)) ? Number(acctRaw.margin) : 0;
    const freeMargin = fin(Number(acctRaw.freeMargin)) ? Number(acctRaw.freeMargin) : (eq - margin);
    const lev = fin(Number(acctRaw.leverage)) ? Number(acctRaw.leverage) : null;
    const floating = fin(Number(acctRaw.floatingPnl)) ? Number(acctRaw.floatingPnl) : (eq - bal);
    const marginLevel = fin(Number(acctRaw.marginLevel)) ? Number(acctRaw.marginLevel) : (margin > 0 ? r2(eq / margin * 100) : null);

    const riskLib = resolveRisk();
    const positions = posRaw.map((p, idx) => {
      const symRaw = String(p.symbol || "");
      const sym = normSym(symRaw);
      const tStr = String(p.type || p.side || "buy").toLowerCase();
      const side = tStr.includes("sell") || tStr === "short" || p.dir < 0 ? "sell" : "buy";
      const dir = side === "buy" ? 1 : -1;
      const entry = fin(Number(p.openPrice)) ? Number(p.openPrice) : (fin(Number(p.entry)) ? Number(p.entry) : null);
      const sl = fin(Number(p.stopLoss)) && Number(p.stopLoss) > 0 ? Number(p.stopLoss) : (fin(Number(p.sl)) && Number(p.sl) > 0 ? Number(p.sl) : null);
      const tp = fin(Number(p.takeProfit)) && Number(p.takeProfit) > 0 ? Number(p.takeProfit) : (fin(Number(p.tp)) && Number(p.tp) > 0 ? Number(p.tp) : null);
      const curPx = fin(Number(p.currentPrice)) ? Number(p.currentPrice) : entry;
      const vol = fin(Number(p.volume)) ? Number(p.volume) : (fin(Number(p.lots)) ? Number(p.lots) : 0);
      const profit = fin(Number(p.profit)) ? Number(p.profit) : 0;
      const swap = fin(Number(p.swap)) ? Number(p.swap) : 0;
      let riskUsd = fin(Number(p.riskUsd)) ? Number(p.riskUsd) : null;
      if (riskUsd == null && entry != null && sl != null && vol > 0 && riskLib && riskLib.usdPer) {
        const k = riskLib.usdPer(sym, entry);
        if (k != null) {
          const steps = vol / 0.01;
          riskUsd = r2(Math.abs(entry - sl) * k * steps * (isCent ? 0.01 : 1));
        }
      }
      return {
        id: String(p.id || p.ticket || `${sym}-${idx}`),
        symbol: sym,
        brokerSymbol: symRaw || sym,
        side, dir, volume: vol, entry, sl, tp,
        currentPrice: curPx, profit: r2(profit), profitUsd: r2(profit / centDiv),
        swap: r2(swap), riskUsd,
      };
    });

    const history = histRaw.slice(-30).map(h => {
      const pr = fin(Number(h.profit)) ? Number(h.profit) : 0;
      return {
        symbol: normSym(h.symbol),
        side: String(h.side || h.type || "").toLowerCase().includes("sell") ? "sell" : "buy",
        volume: fin(Number(h.volume)) ? Number(h.volume) : 0,
        profit: r2(pr),
        profitUsd: r2(pr / centDiv),
        closeTimeUtc: h.closeTimeUtc || h.time || null,
      };
    });

    // Exposure aggregation
    const netCurrencies = {};
    let totalRiskUsd = 0;
    for (const p of positions) {
      if (fin(p.riskUsd) && p.riskUsd > 0) totalRiskUsd += p.riskUsd;
      if (riskLib && riskLib.currencies) {
        for (const c of riskLib.currencies(p.symbol, p.dir)) {
          netCurrencies[c.cur] = (netCurrencies[c.cur] || 0) + c.sign;
        }
      }
    }
    const equityUsd = r2(eq / centDiv);
    const totalRiskPct = equityUsd > 0 ? r2(totalRiskUsd / equityUsd * 100) : null;

    const updatedAtMs = fin(Number(src.updatedAtMs)) ? Number(src.updatedAtMs) : nowMs;
    const source = o.source || src.source || "paper_journal";
    const stale = source !== "paper_journal" && source !== "manual_snapshot" && (nowMs - updatedAtMs > STALE_MS);

    // Risk warnings
    const warnings = [];
    for (const p of positions) {
      if (p.sl == null) warnings.push({ code: "NO_STOP_LOSS", symbol: p.symbol, text: `${p.brokerSymbol} ${p.side.toUpperCase()} has no stop loss set` });
    }
    if (totalRiskPct != null && totalRiskPct > 2) {
      warnings.push({ code: "PORTFOLIO_RISK_HIGH", text: `Open portfolio risk is ${totalRiskPct}% of equity (above 2% ceiling)` });
    }
    for (const [cur, net] of Object.entries(netCurrencies)) {
      if (Math.abs(net) >= 2) warnings.push({ code: "CONCENTRATED_EXPOSURE", cur, text: `Concentrated ${cur} exposure (${net > 0 ? "+" : ""}${net} directional legs)` });
    }
    if (marginLevel != null && marginLevel < 200) {
      warnings.push({ code: "LOW_MARGIN_LEVEL", text: `Margin level is ${marginLevel}% (below 200% safety threshold)` });
    }
    if (stale) warnings.push({ code: "STALE_PORTFOLIO", text: `Account snapshot is stale (${Math.round((nowMs - updatedAtMs) / 60000)}m old)` });

    return {
      source,
      readOnly: true,
      liveExecutionDisabled: true,
      updatedAtMs,
      stale,
      account: {
        currency: isCent ? "USC" : rawCur,
        isCent,
        balance: r2(bal),
        equity: r2(eq),
        balanceUsd: r2(bal / centDiv),
        equityUsd,
        margin: r2(margin),
        freeMargin: r2(freeMargin),
        marginLevel,
        floatingPnl: r2(floating),
        floatingPnlUsd: r2(floating / centDiv),
        leverage: lev,
      },
      positions,
      history,
      exposure: {
        netCurrencies,
        totalRiskUsd: r2(totalRiskUsd),
        totalRiskPct,
        openCount: positions.length,
      },
      warnings,
    };
  }

  function saveManualSnapshot(snap) {
    const norm = normalize(snap, { source: "manual_snapshot", nowMs: Date.now() });
    const s = ls();
    try { if (s) s.setItem(SNAP_KEY, JSON.stringify(norm)); } catch (e) {}
    return norm;
  }

  async function syncPrivateEndpoint(cfg) {
    const c = cfg || getConfig();
    if (!c.endpointUrl || !/^https:\/\//i.test(c.endpointUrl)) throw new Error("Private endpoint must use HTTPS");
    const headers = { accept: "application/json" };
    if (c.endpointToken) headers.authorization = `Bearer ${c.endpointToken}`;
    const r = await fetch(c.endpointUrl, { method: "GET", headers, cache: "no-store" });
    if (!r.ok) throw new Error(`Private endpoint HTTP ${r.status}`);
    const j = await r.json();
    const norm = normalize(j, { source: "private_endpoint", nowMs: Date.now() });
    const s = ls();
    try { if (s) s.setItem(SNAP_KEY, JSON.stringify(norm)); } catch (e) {}
    return norm;
  }

  /* Read-only MetaApi sync (NEVER calls /trade). Investor password token stays in browser localStorage only. */
  async function syncMetaApi(cfg) {
    const c = cfg || getConfig();
    if (!c.metaApiToken || !c.metaApiAccountId) throw new Error("MetaApi token and account ID are required");
    const base = `https://mt-client-api-v1.${c.metaApiRegion || "london"}.agiliumtrade.ai/users/current/accounts/${encodeURIComponent(c.metaApiAccountId)}`;
    const headers = { "auth-token": c.metaApiToken, accept: "application/json" };
    const [aRes, pRes] = await Promise.all([
      fetch(`${base}/account-information`, { method: "GET", headers, cache: "no-store" }),
      fetch(`${base}/positions`, { method: "GET", headers, cache: "no-store" }),
    ]);
    if (!aRes.ok || !pRes.ok) throw new Error(`MetaApi HTTP ${aRes.status}/${pRes.status}`);
    const [account, positions] = await Promise.all([aRes.json(), pRes.json()]);
    const norm = normalize({ account, positions }, { source: "metaapi_readonly", nowMs: Date.now() });
    const s = ls();
    try { if (s) s.setItem(SNAP_KEY, JSON.stringify(norm)); } catch (e) {}
    return norm;
  }

  function getLatest() {
    const s = ls();
    const cfg = getConfig();
    if (cfg.mode !== "paper_journal" && s) {
      try {
        const cached = JSON.parse(s.getItem(SNAP_KEY) || "null");
        if (cached && cached.account) return cached;
      } catch (e) {}
    }
    // Automatic paper fallback ($0/mo, zero private account exposure)
    const riskLib = resolveRisk();
    const rs = riskLib ? riskLib.settings() : null;
    const j = typeof KJournal !== "undefined" ? KJournal.create() : null;
    const st = j ? j.state(Math.floor(Date.now() / 1000), rs ? rs.balanceUsd : null) : null;
    const bal = rs && rs.balanceUsd != null ? (rs.accountType === "cent" ? rs.balanceUsd * 100 : rs.balanceUsd) : 0;
    const pnl = st && fin(st.paperPnlUsd) ? (rs && rs.accountType === "cent" ? st.paperPnlUsd * 100 : st.paperPnlUsd) : 0;
    const positions = st && Array.isArray(st.open) ? st.open.map(p => ({ id: p.id, symbol: p.symbol, side: p.side, dir: p.dir, volume: 0.01, entry: null, sl: null, tp: null, profit: 0, riskUsd: p.lossUsd })) : [];
    const entries = j ? j.list().filter(e => e.outcome).slice(-20).map(e => ({ symbol: e.symbol, side: e.side, volume: e.lots || 0.01, profit: e.outcome.usd || 0, closeTimeUtc: e.outcome.exitT ? new Date(e.outcome.exitT * 1000).toISOString().slice(0, 16).replace("T", " ") : null })) : [];
    return normalize({
      account: { currency: rs && rs.accountType === "cent" ? "USC" : "USD", isCent: !!(rs && rs.accountType === "cent"), balance: bal, equity: bal + pnl, floatingPnl: pnl },
      positions,
      history: entries,
      source: "paper_journal",
    }, { source: "paper_journal", nowMs: Date.now() });
  }

  function forSymbol(sym) {
    const target = normSym(sym);
    const snap = getLatest();
    return (snap.positions || []).filter(p => normSym(p.symbol) === target);
  }

  function checkAlerts(snap) {
    const s = snap || getLatest();
    return (s.warnings || []).map(w => w.text);
  }

  return { CFG_KEY, SNAP_KEY, STALE_MS, normSym, getConfig, saveConfig, normalize, saveManualSnapshot, syncPrivateEndpoint, syncMetaApi, getLatest, forSymbol, checkAlerts };
})();
if (typeof module !== "undefined" && module.exports) module.exports = KPortfolio;
