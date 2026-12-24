/* Kairo risk gate. Separate from the engine: it can only BLOCK a setup or size it DOWN.
   It never widens a stop, never rounds a size up to the minimum lot and never raises size after losses.
   Nothing here places a trade; the result is a paper size and a list of plain-English reasons.

   KRisk.evaluate(setup, state) is pure: the same inputs always give the same answer.
     setup = a KEngine setup (horizons[hz].setup): id, side, dir, horizon, entry, stop, stopChart, risk, riskChart, spread, status
     state = {settings, symbol, now, spread, spreadKnown, dataAgeSec, news:[{cur,t,name}],
              journal:{todayLossUsd, peakBalanceUsd, lastLossT, open:[{symbol, side, lossUsd}], ids:[...], equityUsd?}}
     dataAgeSec = seconds since the price feed last updated (not the age of the bar in progress).
   Sizing mirrors Risk_Engine/risk.py: floor to the 0.01 step; below 0.01 the setup is REJECTED. */
"use strict";
const KRisk = (() => {
  const KEY = "kairo_risk";
  const defaults = Object.freeze({balanceUsd:null, riskPct:1, dailyLossPct:3, maxDrawdownPct:20, cooldownMin:30, maxOpen:1, kill:false, dayOffsetHrs:0, accountType:"standard", accountCurrency:"USD", allowCorrelatedScaling:false, maxPortfolioRiskPct:2, correlatedScaleFactor:0.5});
  /* the ceilings of config/risk_policy.json (1% a trade, 2% open in total, 3% a day, 20% drawdown halt). Settings on the device can only
     tighten them; loosening a limit is a deliberate change to that file, recorded in RESEARCH_STATUS.md, not a field in the app. */
  const CAP = Object.freeze({riskPct:1, dailyLossPct:3, maxDrawdownPct:20, maxOpen:2, maxPortfolioRiskPct:2});
  /* dollars per 1.0 of price move at 0.01 standard lot: the same table as LOT in kairo-core.js */
  const LOT = Object.freeze({XAUUSD:1, BTCUSD:.01, EURUSD:1000, GBPUSD:1000, AUDUSD:1000, NZDUSD:1000});
  const GROUPS = [["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "XAUUSD"], ["USDCHF", "USDCAD", "USDJPY"]];
  const STALE = Object.freeze({scalp:150, intraday:480, swing:2700, position:21600});   // seconds; the same limits as KEngine.CFG.horizons[*].staleSec
  const MIN_LOT = 0.01, CENT_FACTOR = 0.01, NEWS_SEC = 1800, MIN_STOP_SPREADS = 3, CORR_THRESH = 0.65;
  const fin = Number.isFinite, r2 = v => Math.round(v * 100) / 100;
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z].*$/, "");                // USDCHF.c, EURUSD.m -> USDCHF, EURUSD
  const isCentSuffix = s => /\.c$/i.test(String(s || "").trim());
  /* USDJPY, USDCAD, USDCHF pay in the other currency, converted at the current price;
     non-USD crosses (e.g. EURJPY, EURGBP) accept an optional quoteToUsd rate (USD per 1 unit of quote currency). */
  const usdPer = (sym, px, quoteToUsd) => { const s = norm(sym); return LOT[s] || (/^USD/.test(s) && px > 0 ? 1000 / px : (fin(quoteToUsd) && quoteToUsd > 0 ? 1000 * quoteToUsd : null)); };
  const groupOf = sym => { const s = norm(sym); return GROUPS.find(g => g.includes(s)) || null; };
  /* Net currency exposure for a 6-letter pair AAABBB: base is +dir, quote is -dir */
  function currencies(sym, dir) { const s = norm(sym), d = dir > 0 ? 1 : dir < 0 ? -1 : 0; if (!d || s.length < 6) return [];
    return [{cur:s.slice(0, 3), sign:d}, {cur:s.slice(3, 6), sign:-d}]; }
  function exposureClash(sym, dir, open) { const s = norm(sym), list = Array.isArray(open) ? open : [];
    const same = list.find(p => norm(p.symbol) === s); if (same) return {symbol:s, cur:null, same:true};
    const mine = currencies(s, dir); if (!mine.length) return null;
    for (const p of list) { const ps = norm(p.symbol), pd = p.dir > 0 || p.side === "buy" ? 1 : p.dir < 0 || p.side === "sell" ? -1 : 0;
      if (!pd) { const g = groupOf(s); if (g && g.includes(ps)) return {symbol:ps, cur:null, same:false}; continue; }
      for (const b of currencies(ps, pd)) { const hit = mine.find(m => m.cur === b.cur && m.sign === b.sign); if (hit) return {symbol:ps, cur:hit.cur, same:false}; } }
    return null; }
  function corrLookup(correlations, a, b) {
    if (!correlations || !correlations.matrix) return null;
    const m = correlations.matrix;
    return m[a] && fin(m[a][b]) ? m[a][b] : null;
  }
  /* Aggregate net currency exposure, total open risk, and correlated positions across open paper trades */
  function portfolioExposure(sym, dir, open, correlations, equityUsd) {
    const s = norm(sym), d = dir > 0 ? 1 : dir < 0 ? -1 : 0, list = Array.isArray(open) ? open : [];
    const netCurrencies = {};
    let openRiskUsd = 0, sameSymbol = false;
    const correlatedPositions = [];
    const mine = currencies(s, d);
    for (const p of list) {
      const ps = norm(p.symbol);
      const pd = p.dir > 0 || p.side === "buy" ? 1 : p.dir < 0 || p.side === "sell" ? -1 : 0;
      if (fin(p.lossUsd) && p.lossUsd > 0) openRiskUsd += p.lossUsd;
      for (const c of currencies(ps, pd)) netCurrencies[c.cur] = (netCurrencies[c.cur] || 0) + c.sign;
      if (ps === s) { sameSymbol = true; continue; }
      let hitCur = null;
      if (pd && mine.length) {
        for (const b of currencies(ps, pd)) {
          const hit = mine.find(m => m.cur === b.cur && m.sign === b.sign);
          if (hit) { hitCur = hit.cur; break; }
        }
      }
      const rVal = corrLookup(correlations, s, ps);
      const empCorr = rVal != null && Math.abs(rVal) >= CORR_THRESH && pd && (d * pd * rVal > 0);
      if (hitCur || empCorr || (!pd && groupOf(s) && groupOf(s).includes(ps))) {
        correlatedPositions.push({symbol:ps, cur:hitCur, r:rVal != null ? r2(rVal) : null, reason:hitCur ? `shared ${hitCur} exposure` : empCorr ? `correlated (r=${r2(rVal)})` : "same currency group"});
      }
    }
    const openRiskPct = fin(equityUsd) && equityUsd > 0 ? r2(100 * openRiskUsd / equityUsd) : null;
    return {netCurrencies, openRiskUsd:r2(openRiskUsd), openRiskPct, sameSymbol, correlatedPositions};
  }
  const money = v => (Math.round(v * 100) / 100).toFixed(2);

  function clean(o) { o = o || {}; const d = defaults, pos = (v, def) => fin(Number(v)) && v !== null && v !== "" && Number(v) > 0 ? Number(v) : def;
    const off = fin(Number(o.dayOffsetHrs)) && o.dayOffsetHrs !== null && o.dayOffsetHrs !== "" ? Math.max(-12, Math.min(14, Number(o.dayOffsetHrs))) : d.dayOffsetHrs;
    const acctType = o.accountType === "cent" ? "cent" : "standard";
    const acctCur = o.accountCurrency === "USC" || acctType === "cent" ? "USC" : "USD";
    const sf = pos(o.correlatedScaleFactor, d.correlatedScaleFactor);
    return {balanceUsd:pos(o.balanceUsd, null), riskPct:Math.min(CAP.riskPct, pos(o.riskPct, d.riskPct)), dailyLossPct:Math.min(CAP.dailyLossPct, pos(o.dailyLossPct, d.dailyLossPct)), maxDrawdownPct:Math.min(CAP.maxDrawdownPct, pos(o.maxDrawdownPct, d.maxDrawdownPct)),
      cooldownMin:fin(Number(o.cooldownMin)) && o.cooldownMin !== null && o.cooldownMin !== "" && Number(o.cooldownMin) >= 0 ? Number(o.cooldownMin) : d.cooldownMin,
      maxOpen:Math.min(CAP.maxOpen, Math.max(1, Math.floor(pos(o.maxOpen, d.maxOpen)))), kill:o.kill === true, dayOffsetHrs:off, accountType:acctType, accountCurrency:acctCur,
      allowCorrelatedScaling:o.allowCorrelatedScaling === true,
      maxPortfolioRiskPct:Math.min(CAP.maxPortfolioRiskPct, pos(o.maxPortfolioRiskPct, d.maxPortfolioRiskPct)),
      correlatedScaleFactor:Math.max(0.25, Math.min(1, sf))}; }
  const store = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; } };
  function settings() { const s = store(); let raw = null; try { raw = s ? JSON.parse(s.getItem(KEY) || "null") : null; } catch (e) { raw = null; } return clean(Object.assign({}, defaults, raw || {})); }
  function save(obj) { const out = clean(Object.assign({}, settings(), obj || {})), s = store(); try { if (s) s.setItem(KEY, JSON.stringify(out)); } catch (e) { /* storage full or blocked: the settings still apply to this call */ } return out; }

  function evaluate(setup, state) { state = state || {}; const st = clean(Object.assign({}, defaults, state.settings || {})), j = state.journal || {}, blocks = [], notes = [];
    const rawSym = state.symbol || String(setup && setup.id || "").split("|")[0];
    const spec = state.brokerSpec && typeof state.brokerSpec === "object" ? state.brokerSpec : null;
    const accountType = spec && spec.accountType ? spec.accountType : (state.settings && state.settings.accountType) ? st.accountType : (isCentSuffix(rawSym) ? "cent" : st.accountType);
    const accountCurrency = spec && spec.accountCurrency ? spec.accountCurrency : (accountType === "cent" ? "USC" : st.accountCurrency);
    const isCent = accountType === "cent" || accountCurrency === "USC";
    const specVerified = Boolean(spec && ((fin(spec.tickSize) && spec.tickSize > 0 && fin(spec.tickValue) && spec.tickValue > 0) || (fin(spec.contractSize) && spec.contractSize > 0)));
    const out = {ok:false, blocks, notes, lots:null, lossUsd:null, lossAccount:null, lossPct:null, lossAtMinLotUsd:null, lossAtMinLotPct:null, usdPerUnit:null, accountType, accountCurrency, contractSize:spec && fin(spec.contractSize) ? spec.contractSize : null, specVerified, centConversionApplied:false, executionState:"RISK BLOCKED"};
    const block = (code, text) => blocks.push({code, text});
    if (!setup) { block("NO_SETUP", "there is no confirmed setup to size"); return out; }
    const sym = norm(rawSym), now = fin(state.now) ? state.now : null, dir = setup.dir > 0 || setup.side === "buy" ? 1 : -1;
    if (st.kill) block("KILL", "the kill switch is on, so nothing is allowed until you turn it off");
    if (setup.executionState && setup.executionState !== "READY TO EXECUTE") block("STATUS", `execution readiness is ${String(setup.executionState).toLowerCase()}, not ready to execute`);
    else if (setup.status && setup.status !== "ENTRY CONFIRMED") block("STATUS", `the engine does not show a confirmed entry here (${String(setup.status).toLowerCase()})`);
    if (state.requireVerifiedSpec === true && !specVerified) block("SPEC_MISSING", "broker symbol specifications (contract size, tick value, volume step) are missing; unverified live sizing is blocked");
    if (!specVerified) notes.push({code:"SPEC_ESTIMATED", text:`using estimated ${accountType} contract specifications; verify against JustMarkets terminal before live use`});
    /* data */
    const limit = STALE[setup.horizon] || STALE.scalp;
    if (!fin(state.dataAgeSec)) block("STALE", "I cannot tell how old the price data is");
    else if (state.dataAgeSec > limit) block("STALE", `the price data is ${Math.round(state.dataAgeSec / 60)} minutes old; the ${setup.horizon || "scalp"} read allows ${Math.round(limit / 60 * 10) / 10}`);
    if (now == null) block("CLOCK", "the current time is missing, so the time limits cannot be checked");
    const priceOk = fin(setup.entry) && fin(setup.stop) && (!("price" in state) || fin(state.price));
    if (!priceOk) block("PRICE", "the price, entry or stop is not a real number");
    /* distance: the engine's risk already includes the spread; never use anything smaller than entry to stop */
    const raw = priceOk ? Math.abs(setup.entry - setup.stop) : NaN, dist = priceOk ? Math.max(raw, fin(setup.risk) ? setup.risk : 0) : NaN;
    if (priceOk && !(dist > 0 && dir * (setup.entry - setup.stop) > 0)) block("STOP", "the stop is not on the losing side of the entry");
    /* spread */
    const spread = fin(state.spread) && state.spread >= 0 ? state.spread : fin(setup.spread) ? setup.spread : NaN;
    if (!state.spreadKnown) notes.push({code:"SPREAD_UNKNOWN", text:"the live spread is not known, so the usual spread is assumed"});
    const chart = fin(setup.riskChart) ? setup.riskChart : fin(setup.stopChart) && fin(setup.entry) ? Math.abs(setup.entry - setup.stopChart) : raw;
    if (spread > 0 && fin(chart) && chart < MIN_STOP_SPREADS * spread) block("SPREAD", `the stop is only ${r2(chart / spread)} spreads away; under ${MIN_STOP_SPREADS} the cost eats the trade`);
    /* news */
    if (now != null) for (const n of state.news || []) { if (!n || !fin(n.t) || !n.cur || !sym.includes(String(n.cur).toUpperCase()) || Math.abs(n.t - now) > NEWS_SEC) continue;
      const m = Math.round(Math.abs(n.t - now) / 60); block("NEWS", `big ${n.cur} news ${n.t > now ? "in " + Math.max(1, m) + " minutes" : m + " minutes ago"}${n.name ? ": " + n.name : ""}`); break; }
    /* money: broker-aware sizing (supports JustMarkets USC cent accounts & prevents double conversion) */
    const minLot = spec && fin(spec.minLot) && spec.minLot > 0 ? spec.minLot : MIN_LOT;
    const step = spec && fin(spec.volumeStep) && spec.volumeStep > 0 ? spec.volumeStep : 0.01;
    const maxLot = spec && fin(spec.maxLot) && spec.maxLot > 0 ? spec.maxLot : Infinity;
    let k = null; // USD per 1.0 price move per 1 volume step
    if (priceOk) {
      if (spec && fin(spec.tickSize) && spec.tickSize > 0 && fin(spec.tickValue) && spec.tickValue > 0) {
        const valPerUnitLot = spec.tickValue / spec.tickSize;
        const tvCur = spec.tickValueCurrency || accountCurrency;
        const applyCentDiv = tvCur === "USC";
        out.centConversionApplied = applyCentDiv;
        const usdValPerUnitLot = applyCentDiv ? valPerUnitLot / 100 : valPerUnitLot;
        k = usdValPerUnitLot * step;
      } else {
        const baseK = usdPer(sym, setup.entry, state.quoteToUsd);
        if (baseK != null) {
          if (spec && fin(spec.contractSize) && spec.contractSize > 0) {
            const stdContract = sym === "XAUUSD" ? 100 : sym === "BTCUSD" ? 1 : 100000;
            k = baseK * (spec.contractSize / stdContract) * (step / 0.01);
          } else {
            out.centConversionApplied = isCent;
            k = baseK * (isCent ? CENT_FACTOR : 1) * (step / 0.01);
          }
        }
      }
    }
    out.usdPerUnit = k;
    if (priceOk && !k) block("SYMBOL", `I do not know what one lot of ${sym || "this symbol"} is worth in dollars, so I cannot size it`);
    const minSteps = Math.max(1, Math.round(minLot / step));
    if (k && dist > 0) out.lossAtMinLotUsd = r2(k * minSteps * dist);
    const balUsc = state.settings && fin(Number(state.settings.balanceUsc)) && Number(state.settings.balanceUsc) > 0 ? Number(state.settings.balanceUsc) : null;
    const bal = st.balanceUsd != null ? st.balanceUsd : (balUsc != null ? balUsc / 100 : null);
    const equity = fin(j.equityUsd) && bal != null ? Math.min(j.equityUsd, bal) : bal;
    if (bal == null) block("NO_BALANCE", out.lossAtMinLotUsd != null ? `no account balance entered, so I cannot size this; at ${minLot} lot the stop would cost about ${money(out.lossAtMinLotUsd)} USD` : "no account balance entered, so I cannot size this");
    const open = Array.isArray(j.open) ? j.open : [];
    const corrs = state.correlations || (state.intermarket && state.intermarket.correlations) || null;
    const exp = portfolioExposure(sym, dir, open, corrs, equity);
    out.portfolioExposure = exp;
    out.correlatedScaleFactor = 1;
    const clash = exposureClash(sym, dir, open);
    const maxPortfolioUsd = equity != null ? equity * st.maxPortfolioRiskPct / 100 : null;
    if (bal != null && maxPortfolioUsd != null && exp.openRiskUsd >= maxPortfolioUsd) {
      block("PORTFOLIO_RISK", `open paper risk is ${money(exp.openRiskUsd)} USD, already at the ${st.maxPortfolioRiskPct}% portfolio ceiling (${money(maxPortfolioUsd)} USD)`);
    }
    if (bal != null) {
      if (out.lossAtMinLotUsd != null) out.lossAtMinLotPct = r2(100 * out.lossAtMinLotUsd / equity);
      const dayLimit = equity * st.dailyLossPct / 100, lostToday = fin(j.todayLossUsd) ? Math.max(0, j.todayLossUsd) : 0;
      if (lostToday >= dayLimit) block("DAILY_LOSS", `today's paper loss is ${money(lostToday)} dollars, at the daily limit of ${money(dayLimit)}; stop for today`);
      if (fin(j.peakBalanceUsd) && j.peakBalanceUsd > 0) { const dd = 100 * (j.peakBalanceUsd - equity) / j.peakBalanceUsd;
        if (dd >= st.maxDrawdownPct) block("DRAWDOWN", `the account is ${r2(dd)} percent below its peak; the limit is ${st.maxDrawdownPct}`); }
      if (k && dist > 0) {
        let budget = Math.max(0, Math.min(equity * st.riskPct / 100, dayLimit - lostToday, Math.max(0, maxPortfolioUsd - exp.openRiskUsd)));
        if (st.allowCorrelatedScaling && !exp.sameSymbol && exp.correlatedPositions.length > 0) {
          const factor = Math.pow(st.correlatedScaleFactor, exp.correlatedPositions.length);
          out.correlatedScaleFactor = r2(factor);
          budget = budget * factor;
          const who = exp.correlatedPositions.map(c => `${c.symbol} (${c.reason})`).join(", ");
          notes.push({code:"CORRELATED_SCALED", text:`position size scaled to ${Math.round(factor * 100)}% due to correlated exposure with ${who}; portfolio risk stays within ${st.maxPortfolioRiskPct}%`});
        }
        let steps = Math.floor(Math.round(budget / (dist * k) * 1e9) / 1e9);
        if (Number.isFinite(maxLot)) steps = Math.min(steps, Math.floor(maxLot / step));
        const lots = Math.round(steps * step * 1e4) / 1e4;
        if (lots < minLot) {
          out.accountSurvivalMessage = "No suitable trade for your current account size.";
          block("MIN_LOT", `the smallest lot, ${minLot}, would risk ${money(k * minSteps * dist)} USD; the limit for this trade is ${money(budget)}, and I never round a size up. No suitable trade for your current account size.`);
        }
        else { const rawLossUsd = steps * k * dist; out.lots = lots; out.lossUsd = r2(rawLossUsd); out.lossAccount = isCent ? r2(rawLossUsd * 100) : out.lossUsd; out.lossPct = r2(100 * rawLossUsd / equity); } } }
    /* account survival: averaging into losing positions & margin deterioration */
    const liveOpen = Array.isArray(state.openPositions) ? state.openPositions : open;
    const avgLoser = liveOpen.find(p => p && norm(p.symbol) === sym && String(p.side || "").toLowerCase() === String(setup.side || "").toLowerCase() && fin(p.profit) && p.profit < 0);
    if (avgLoser) block("AVERAGING_LOSER", `averaging into a losing ${sym} ${setup.side} position (floating ${avgLoser.profit}) is blocked for capital preservation`);
    const acct = state.account || null;
    if (acct && fin(acct.usedMargin) && acct.usedMargin > 0 && fin(acct.equity)) {
      const mLvl = r2((acct.equity / acct.usedMargin) * 100);
      out.marginLevelPct = mLvl;
      if (mLvl < 150) block("MARGIN_LOW", `margin level is critically low (${mLvl}% < 150%) — liquidation risk`);
      else if (mLvl < 250) notes.push({code:"MARGIN_WARN", text:`margin level deteriorating (${mLvl}% < 250%) — reduce exposure`});
    } else if (acct && fin(acct.marginLevelPct)) {
      out.marginLevelPct = r2(acct.marginLevelPct);
      if (acct.marginLevelPct < 150) block("MARGIN_LOW", `margin level is critically low (${r2(acct.marginLevelPct)}% < 150%) — liquidation risk`);
      else if (acct.marginLevelPct < 250) notes.push({code:"MARGIN_WARN", text:`margin level deteriorating (${r2(acct.marginLevelPct)}% < 250%) — reduce exposure`});
    }
    /* behaviour */
    if (now != null && fin(j.lastLossT) && st.cooldownMin > 0) { const left = st.cooldownMin * 60 - (now - j.lastLossT);
      if (left > 0) block("COOLDOWN", `the last paper trade lost; wait ${Math.max(1, Math.ceil(left / 60))} more minutes before the next one`); }
    if (exp.sameSymbol) block("CORRELATED", `there is already an open paper position on ${sym}`);
    else if (clash && !st.allowCorrelatedScaling) block("CORRELATED", clash.cur ? `there is already an open paper position on ${clash.symbol} with the same ${clash.cur} direction as ${sym}` : `there is already an open paper position on ${clash.symbol}, which moves with ${sym}`);
    else if (!exp.sameSymbol && exp.correlatedPositions.length > 0 && !st.allowCorrelatedScaling) {
      const cp = exp.correlatedPositions[0];
      block("CORRELATED", `there is already an open paper position on ${cp.symbol} (${cp.reason})`);
    }
    if (open.length >= st.maxOpen) block("MAX_OPEN", `${open.length} paper position${open.length === 1 ? " is" : "s are"} already open; the limit is ${st.maxOpen}`);
    if (setup.id && Array.isArray(j.ids) && j.ids.includes(setup.id)) block("DUPLICATE", "this exact setup has already been taken");
    out.ok = !blocks.length;
    out.executionState = out.ok ? "READY TO EXECUTE" : "RISK BLOCKED";
    if (!out.ok) { out.lots = null; out.lossUsd = null; out.lossAccount = null; out.lossPct = null; }
    return out; }

  return {KEY, defaults, CAP, LOT, GROUPS, STALE, MIN_LOT, CENT_FACTOR, CORR_THRESH, settings, save, evaluate, usdPer, groupOf, currencies, exposureClash, portfolioExposure, norm, isCentSuffix};
})();
if (typeof module !== "undefined" && module.exports) module.exports = KRisk;
