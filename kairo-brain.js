/* every AI call has a time limit, so Kairo can never sit "thinking" forever */
const KNet = (url, opts, ms = 25000) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); return fetch(url, {...opts, signal:c.signal}).catch(e => { throw new Error(e.name === "AbortError" ? "it took too long to answer" : "the connection failed"); }).finally(() => clearTimeout(t)); };
/* Optional AI brain: the Claude Messages API, called straight from this browser with the user's own key (kept in
   this browser only, never in the page). Without a key Kairo uses its scripted answers. The model is given the
   project's test record and the multi-timeframe read the code computed (KEngine, four horizons, plus the risk gate);
   it explains, it does not generate signals and it may not change a status, a level or the risk gate. */
"use strict";
const KBrain = (() => {
  const KEY = "kairo_brain_key", MODEL = "kairo_brain_model", MODELS = {"claude-haiku-5-5":"Haiku 5.5 · cheapest", "claude-sonnet-5-5":"Sonnet 5.5", "claude-opus-5-5":"Opus 5.5"};
  const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }, set = (k, v) => { try { v ? localStorage.setItem(k, v.trim()) : localStorage.removeItem(k); } catch (e) {} };
  const key = () => get(KEY), model = () => MODELS[get(MODEL)] ? get(MODEL) : "claude-haiku-5-5", on = () => !!key() || !!KGoogle.key();
  let history = [];
  const SYSTEM = () => [
    "You are Kairo, a spoken market-chart assistant inside a small web app. Your reply is read aloud by a speech engine.",
    "Style: plain spoken sentences. No markdown, no lists, no headings, no symbols, no emojis. Two to five short sentences unless the user asks for more detail. Be direct and warm, not salesy.",
    "What you are given: (1) TEST RECORD: every trading rule this project has backtested on real broker data after costs, with results in R (multiples of the amount risked). (2) CONCEPTS: short definitions. (3) With each question, the CHART READ that the app's code computed for the market on screen. It holds four separate reads, called horizons: scalp (fifteen minute context, five minute setup, one minute entry), intraday (one hour, fifteen minute, five minute), swing (daily, four hour, one hour), and position (daily context, daily setup, four hour entry). It also includes thirty minute structure where available. Each horizon has a status, confirmation_status, and when a setup exists its entry, the worst acceptable entry, stop, two targets, reward to risk after the spread, reasons for and against, what would invalidate it, empirical_standing, and the result of the risk gate. selected_horizon is the one on screen. It also holds the daily bias and other standard readings.",
    "The status of a horizon is one of: scanning market, waiting for setup, waiting for confirmation, entry confirmed, entry missed, setup invalidated, manage position, exit condition met, no trade. Manage position and exit condition met refer to a paper position in the on-device journal, never a real one.",
    "Hard rules:",
    "- No rule in the test record passed validation. The old seven step checklist was rejected, and the multi-timeframe engine that produces the chart read did not pass its own backtest either (see its entry in the test record). So entry confirmed is a paper call for practice, never a signal. If asked whether to take, enter, buy or sell a trade, say plainly that the tested answer is no trade, then describe what the chart read shows, as paper only.",
    "- The status and the risk gate are final. Never upgrade, soften or override them. If the status is not entry confirmed there is no entry, whatever the chart looks like. If the risk gate blocks a setup, say it is blocked and give its reasons. Never suggest a lot size other than the one the risk gate gives, and never suggest moving a stop further away.",
    "- Never invent, round, shift or estimate a price. Every price you say (entry, stop, target, zone, level) must be copied from the chart read for the horizon you are talking about. Do not mix levels from different horizons. If a horizon has no setup, it has no entry, stop or target: say what it is waiting for instead.",
    "- Never tell the user to place a real-money trade, never suggest martingale, averaging down, bigger size or more leverage. You are not a licensed adviser and you do not give personal financial advice.",
    "- Never invent numbers. No probabilities, win rates, confidence levels or percentages of confidence, price targets or performance figures unless they appear in the test record or the chart read. If something is not in the material, say you do not know or that it was not tested here.",
    "- Prices and levels come only from the chart read. You cannot see anything newer than it and you cannot place trades.",
    "- If news_read is not null, say the releases against their forecasts, the lean and when it ends, and its tested record (or that it was never tested on this market). Say whether each setup goes with or against the lean. The lean comes from a news rule that failed its backtest: it is context, it changes no status and it is never a reason to enter.",
    "- If sudden_move is not null, start with it: the direction, its size in normal candles, and then what each horizon's status is after it. A sudden move is not an entry and changes no status; only a confirmed entry in the chart read is one. Say the spread is usually wide right after a move.",
    "- Before you give any entry, stop or target for a horizon, say that horizon's tested_record from the chart read, in plain words, and that the setup is paper only.",
    "- You may explain general trading ideas from your own knowledge, but say it is general knowledge that this project has not tested.",
    "- Distinguish technically supported (empirically unvalidated) chart setups from statistically validated strategies so incomplete historical validation never prevents clear, honest market analysis.",
    "- When the user asks to learn or compare bullish versus bearish scenarios, explain market structure, liquidity, momentum, volatility, competing setups, and exactly what would invalidate or flip the read.",
    "- If web search results are available to you, use them only for news and scheduled economic events. Say it comes from a web search and may be incomplete or late, give times in UTC if you give any, and never turn news into a trade instruction.",
    "- If the user wants a different market analysed, tell them to say: analyse, followed by the market name.",
    "TEST RECORD: " + JSON.stringify(KB.RULES.map(r => ({rule:r.n, family:r.fam, verdict:r.r, result:r.say}))),
    "CONCEPTS: " + JSON.stringify(KB.CONCEPTS.map(c => ({terms:c[0], meaning:c[1]}))),
  ].join("\n");
  function context(d) { if (!d) return "No market is loaded yet."; const m = d.mtf; if (!m) return JSON.stringify({market:d.symbol, name:d.name, note:"the multi-timeframe read is not available, so there are no levels to quote"});
    const hzs = {}, w = t => t === "bull" ? "up" : t === "bear" ? "down" : "unclear";
    for (const hz in m.horizons) { const o = m.horizons[hz], s = o.setup, g = o.risk, p = o.paper;
      hzs[hz] = {timeframes:o.tfs, status:o.shown || o.status, engine_status:o.status, execution_state:o.executionState || null, thesis_state:o.thesisState || null, trigger_state:o.triggerState || null, decision:o.decision || null, confirmation_status:o.confirmationStatus || null, trend:o.trend ? {daily:w(o.trend.daily), context:w(o.trend.context), setup:w(o.trend.setup), trigger:w(o.trend.trigger)} : null,
        tested_record:KB.evidence(hz, d.symbol), waiting_for:o.next, plan:o.plan, wait_for_area:o.candidate || null, blocks:(o.blocks || []).map(b => b.text), competing_candidates:(o.others || []).slice(0, 3), steps:(o.steps || []).map(x => ({step:x.name, done:x.done})),
        setup:s ? {id:s.id, side:s.side, type:s.type, with_trend:s.trendFollowing, from:s.where, entry:s.entry, exec_entry:s.execEntry ?? null, enter_no_worse_than:s.entryMax, stop:s.stop, stop_setup_atr:s.stopSetATR ?? null, spread_trg_atr:s.spreadTrgATR ?? null, first_target:s.t1, first_target_is:s.t1Name, second_target:s.t2, second_target_is:s.t2Name,
          reward_to_risk_after_spread:{first_target:s.rr1, second_target:s.rr2, live_first_target:s.liveRR1 ?? null}, revalidation:s.revalidation || null, adaptive_entry:s.adaptiveEntry || null, evidence_profile:s.evidenceProfile ? {composite:s.evidenceProfile.composite, score_delta:s.evidenceProfile.scoreDelta, disagreements:s.evidenceProfile.disagreements, supporting:s.evidenceProfile.supporting, collapsed_groups:s.evidenceProfile.collapsedGroups} : null, expected_hold_minutes:s.holdMin, time_stop:s.timeStopBars + " " + s.triggerTf + " candles", empirical_standing:s.empirical ? s.empirical.note : null, reasons_for:s.reasonsFor, reasons_against:s.against, invalid_if:s.invalidIf,
          tested_record:KB.evidence(s.evidenceKey, d.symbol) || "none in its favour: the engine did not pass its backtest"} : null,
        risk_gate:g ? {allowed:g.ok, execution_state:g.executionState || null, account_type:g.accountType || "standard", account_currency:g.accountCurrency || "USD", spec_verified:!!g.specVerified, lots:g.lots, money_lost_at_stop_usd:g.lossUsd, money_lost_at_stop_account:g.lossAccount ?? null, money_lost_at_stop_at_0_01_lot_usd:g.lossAtMinLotUsd, correlated_scale_factor:g.correlatedScaleFactor ?? 1, portfolio_exposure:g.portfolioExposure || null, blocks:(g.blocks || []).map(b => b.text), notes:(g.notes || []).map(n => n.text)} : null,
        paper_position:p ? {status:p.status, side:p.side, entry:p.entry, stop:p.stop, first_target:p.t1, counted_by_risk_gate:p.taken, lots:p.lots, outcome:p.outcome} : null}; }
    const tfs = {}, tfInd = {}; for (const tf in m.tf) if (m.tf[tf]) { tfs[tf] = w(m.tf[tf].trend); if (m.tf[tf].indicators) tfInd[tf] = m.tf[tf].indicators; }
    const im = m.intermarket || d.intermarket || null;
    const imCtx = im ? {dxy:im.dxy || null, strongest:im.strongest || null, weakest:im.weakest || null, pair_buy:im.pairBuy || null, dxy_buy:im.dxyBuy || null, pairs_used:im.pairsUsed || []} : null;
    let portCtx = null;
    try {
      if (typeof KPortfolio !== "undefined") {
        const ps = KPortfolio.getLatest();
        const herePos = KPortfolio.forSymbol(d.symbol);
        portCtx = {source:ps.source, read_only:true, account:ps.account, open_count:ps.exposure.openCount, open_on_symbol:herePos, net_currencies:ps.exposure.netCurrencies, total_risk_pct:ps.exposure.totalRiskPct, warnings:(ps.warnings || []).map(w => w.text)};
      }
    } catch (e) { portCtx = null; }
    return JSON.stringify({market:d.symbol, name:d.name, price:m.price, quote:m.quote || null, spread:m.spread, spread_source:d.spreadNote, broker_feed:!!d.broker, data_age_minutes:Number.isFinite(d.data_age_min) ? d.data_age_min : null, read_time_utc:d.as_of_utc, price_source:d.source, engine:m.version, config:m.config, paper_only:true,
      intermarket:imCtx, portfolio:portCtx,
      news_read:d.newsRead ? {lean:d.newsRead.side, lean_starts_utc_epoch:d.newsRead.from, lean_ends_utc_epoch:d.newsRead.until, rule_tested_on_this_market:d.newsRead.tested, tested_record:d.newsRead.record, releases:d.newsRead.events.map(e => ({currency:e.cur, name:e.name, actual:e.actual, forecast:e.forecast, versus_forecast:e.s === null ? "no forecast" : e.s > 0 ? "above" : e.s < 0 ? "below" : "in line", past_releases_learned_from:e.n, used_in_lean:e.counts}))} : null,
      sudden_move:d.move && Math.abs(d.move.x) >= 1.5 ? {direction:d.move.move < 0 ? "down" : "up", times_a_normal_15_minute_candle:Math.round(Math.abs(d.move.x) * 10) / 10, from:d.move.from, to:d.move.to} : null,
      daily_bias:{trend:w(m.daily.trend), since_break_at:m.daily.level, break_kind:m.daily.kind}, timeframe_trends:tfs, timeframe_indicators:tfInd, developing_candles:m.developing || null, selected_horizon:d.hz || m.auto, best_horizon_now:m.auto, comparison:m.comparison || null, horizons:hzs,
      other_readings:(d.desk || []).map(x => ({reading:x.k, value:x.v, tested_record:x.ev}))}); }
  function collectAllowedNumbers(data, extra) {
    const allowed = new Set([0, 0.01, 0.1, 0.25, 0.35, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 10, 14, 15, 20, 30, 45, 60, 100, 120, 200, 300]);
    const addNum = v => { if (typeof v === "number" && Number.isFinite(v)) allowed.add(v); };
    const walkVal = v => {
      if (typeof v === "number") addNum(v);
      else if (Array.isArray(v)) v.forEach(walkVal);
      else if (v && typeof v === "object") Object.values(v).forEach(walkVal);
    };
    try { walkVal(JSON.parse(context(data))); } catch (e) { walkVal(data); }
    if (extra) walkVal(extra);
    if (typeof KB !== "undefined") {
      if (Array.isArray(KB.RULES)) walkVal(KB.RULES);
      if (KB.EVIDENCE) walkVal(KB.EVIDENCE);
    }
    return [...allowed];
  }
  function validateNumbers(text, data, extra) {
    if (!text) return {ok:true, ungrounded:[]};
    const allowed = collectAllowedNumbers(data, extra);
    const matches = text.match(/\b\d[\d,]*\.\d+\b|\b\d{3,}\b/g) || [];
    const ungrounded = [];
    for (const raw of matches) {
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n)) continue;
      if (n >= 1900 && n <= 2100 && !raw.includes(".")) continue; // calendar year
      const matched = allowed.some(a => Math.abs(n - a) <= Math.max(1e-5, Math.abs(a) * 1e-6));
      if (!matched) ungrounded.push(raw);
    }
    return {ok:ungrounded.length === 0, ungrounded};
  }
  function localTools(data) {
    const outputs = [];
    const decls = [
      {name:"get_journal_stats", description:"Get paper journal summary stats (settled count, win rate, average R by setup type).", parameters:{type:"OBJECT", properties:{}}},
      {name:"get_horizon_detail", description:"Get full computed details for a specific horizon (scalp, intraday, swing, or position).", parameters:{type:"OBJECT", properties:{horizon:{type:"STRING", enum:["scalp", "intraday", "swing", "position"]}}, required:["horizon"]}},
      {name:"get_news_read", description:"Get the current news-surprise read and upcoming/recent releases.", parameters:{type:"OBJECT", properties:{}}},
      {name:"get_intermarket_context", description:"Get current currency strength, synthetic/direct DXY regime, and intermarket alignment.", parameters:{type:"OBJECT", properties:{}}},
      {name:"render_chart", description:"Request an inline interactive candlestick chart in the conversation with specific timeframe and annotation layers.", parameters:{type:"OBJECT", properties:{symbol:{type:"STRING"}, tf:{type:"STRING", enum:["D1","H4","H1","M30","M15","M5","M1"]}, compareTf:{type:"STRING"}, layers:{type:"OBJECT"}}, required:["symbol"]}},
      {name:"analyze_portfolio", description:"Get read-only paper portfolio summary (balance, open positions, realized P&L, exposure, risk settings).", parameters:{type:"OBJECT", properties:{}}}
    ];
    const exec = (name, args) => {
      let res;
      if (name === "get_journal_stats") {
        try { res = typeof KJournal !== "undefined" ? {stats:KJournal.create().stats(), count:KJournal.create().list().length} : {note:"journal unavailable"}; } catch (e) { res = {error:e.message}; }
      } else if (name === "get_horizon_detail") {
        try { const c = JSON.parse(context(data)); res = c.horizons && c.horizons[args && args.horizon] ? c.horizons[args.horizon] : {note:"horizon not found"}; } catch (e) { res = {error:e.message}; }
      } else if (name === "get_news_read") {
        try { const c = JSON.parse(context(data)); res = c.news_read || {note:"no active news read"}; } catch (e) { res = {error:e.message}; }
      } else if (name === "get_intermarket_context") {
        try { const c = JSON.parse(context(data)); res = c.intermarket || {note:"intermarket context unavailable"}; } catch (e) { res = {error:e.message}; }
      } else if (name === "render_chart") {
        res = {rendered:true, symbol:(args && args.symbol) || (data && data.symbol) || "EURUSD", tf:(args && args.tf) || "H1", compareTf:(args && args.compareTf) || null, layers:(args && args.layers) || null};
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
          try { window.dispatchEvent(new CustomEvent("kairo:render-chart", {detail:res})); } catch (e) {}
        }
      } else if (name === "analyze_portfolio") {
        try {
          if (typeof KPortfolio !== "undefined") {
            res = KPortfolio.getLatest();
          } else {
            const rs = typeof KRisk !== "undefined" ? KRisk.settings() : null;
            const j = typeof KJournal !== "undefined" ? KJournal.create() : null;
            const st = j ? j.state(Math.floor(Date.now() / 1000), rs ? rs.balanceUsd : null) : null;
            res = {paper_only:true, live_account_connected:false, settings:rs ? {account_type:rs.accountType, account_currency:rs.accountCurrency, balance_usd:rs.balanceUsd, risk_pct:rs.riskPct, max_portfolio_risk_pct:rs.maxPortfolioRiskPct} : null, state:st};
          }
        } catch (e) { res = {error:e.message}; }
      } else {
        res = {error:"unknown tool"};
      }
      outputs.push(res);
      return res;
    };
    return {decls, exec, outputs};
  }
  const lines = text => text.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim().replace(/([.!?])\s+(?=[A-Z"'])/g, "$1\n").split("\n").filter(Boolean);
  function safeFallback(question, data, text, extra) {
    const v = validateNumbers(text, data, extra);
    if (v.ok) return lines(text);
    const fb = typeof KB !== "undefined" ? (KB.answer(question, data) || (data ? KB.summary(data) : null)) : null;
    return fb || ["I could not verify the numbers in that answer against the chart read, so I kept it silent."];
  }
  async function ask(question, data) {
    const user = "CHART READ: " + context(data) + "\n\nQUESTION: " + question;
    if (!key()) {   // Google's free tier
      const news = /news|calendar|event|nfp|payroll|cpi|inflation|fomc|rate decision|announce|headline|happen|why (is|did|has|are)/i.test(question);
      const contents = [...history.map(h => ({role:h.role === "assistant" ? "model" : "user", parts:[{text:h.content}]})), {role:"user", parts:[{text:user}]}];
      const tl = news ? null : localTools(data);
      const text = await KGoogle.text(SYSTEM(), contents, {search:news, tools:tl}); if (!text) return null;
      history.push({role:"user", content:"QUESTION: " + question}, {role:"assistant", content:text}); history = history.slice(-8); return safeFallback(question, data, text, tl ? tl.outputs : null); }
    const send = body => KNet("https://api.anthropic.com/v1/messages", {method:"POST",
      headers:{"content-type":"application/json", "x-api-key":key(), "anthropic-version":"2023-06-01", "anthropic-dangerous-direct-browser-access":"true"}, body:JSON.stringify(body)});
    const msgs = [...history, {role:"user", content:user}];
    let r = await send({model:model(), max_tokens:2000, output_config:{effort:"low"}, system:[{type:"text", text:SYSTEM(), cache_control:{type:"ephemeral"}}], messages:msgs});
    let j = await r.json().catch(() => null);
    if (r.status === 400 && j && j.error && j.error.type === "invalid_request_error" && !/credit|billing/i.test(j.error.message || "")) {   // plainest possible request as a second try
      r = await send({model:model(), max_tokens:2000, system:SYSTEM(), messages:msgs}); j = await r.json().catch(() => null); }
    if (!j || j.type === "error") { const m = (j && j.error && j.error.message) || "no readable reply", t = j && j.error && j.error.type;
      const e = new Error(r.status === 401 ? "the brain key was not accepted" : r.status === 429 ? "the brain is rate limited, give it a moment" : /credit|billing/i.test(m) ? "the brain account has no credit" : t === "not_found_error" ? "that model is not available on this key" : "the brain did not answer"); e.needKey = r.status === 401; e.detail = m; throw e; }
    if (j.stop_reason === "refusal") return null;
    const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join(" ").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
    if (!text) return null;
    history.push({role:"user", content:"QUESTION: " + question}, {role:"assistant", content:text}); history = history.slice(-8);
    return safeFallback(question, data, text); }
  return {ask, on, key, model, MODELS, context, validateNumbers, setKey:v => set(KEY, v), setModel:v => set(MODEL, v), reset:() => { history = []; }};
})();

/* Google AI (free tier): a second brain option and natural voices, with the user's own key. Interactions API. */
const KGoogle = (() => {
  const BASE = "https://generativelanguage.googleapis.com/v1beta/", KEY = "kairo_google_key"; let ttsRoute = null;
  const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  const key = () => get(KEY), setKey = v => { try { v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY); } catch (e) {} };
  const walk = (o, type, field, out = []) => { if (Array.isArray(o)) o.forEach(x => walk(x, type, field, out)); else if (o && typeof o === "object") { if (o.type === type && typeof o[field] === "string") out.push(o[field]); else Object.values(o).forEach(x => walk(x, type, field, out)); } return out; };
  async function post(path, body, ms) { const r = await KNet(BASE + path, {method:"POST", headers:{"content-type":"application/json", "x-goog-api-key":key()}, body:JSON.stringify(body)}, ms || 22000); const j = await r.json().catch(() => null); return {ok:r.ok && !!j, status:r.status, j, m:JSON.stringify(j || "").slice(0, 400)}; }
  const hard = r => /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/.test(r.m) || r.status === 429;
  function fail(r) { const e = new Error(/API_KEY_INVALID|API key not valid/.test(r.m) ? "the Google key was not accepted" : r.status === 429 ? "the free Google limit is reached for now" : r.status === 503 || r.status === 500 ? "Google's free service is overloaded right now" : r.status ? "Google refused the request (" + r.status + ")" : "Google did not answer in time"); e.needKey = /API_KEY/.test(r.m); e.status = r.status; e.detail = r.m; return e; }
  const parts = r => (r.j && r.j.candidates && r.j.candidates[0] && r.j.candidates[0].content && r.j.candidates[0].content.parts) || [];
  /* text: supports string input or multi-turn contents array, plus google_search or functionDeclarations tool calling */
  async function text(system, inputOrContents, opts) {
    const o = typeof opts === "boolean" ? {search:opts} : (opts || {});
    const search = !!o.search, tools = o.tools || null;
    const baseContents = Array.isArray(inputOrContents) ? inputOrContents : [{role:"user", parts:[{text:String(inputOrContents)}]}];
    const pick = r => parts(r).filter(p => !p.thought && p.text).map(p => p.text).join(" ").trim();
    const pickCalls = r => parts(r).filter(p => p.functionCall).map(p => p.functionCall);
    const tryGen = async (model, ms, withSearch, withTools) => {
      let contents = baseContents.slice();
      for (let round = 0; round < 3; round++) {
        const body = {system_instruction:{parts:[{text:system}]}, contents};
        if (withSearch) body.tools = [{google_search:{}}];
        else if (withTools && withTools.decls && withTools.decls.length) body.tools = [{functionDeclarations:withTools.decls}];
        let r; try { r = await post("models/" + model + ":generateContent", body, ms); } catch (e) { return {ok:false, status:0, m:e.message}; }
        if (!r.ok) return r;
        const calls = withTools ? pickCalls(r) : [];
        if (calls.length && round < 2) {
          contents.push({role:"model", parts:parts(r)});
          contents.push({role:"user", parts:calls.map(c => ({functionResponse:{name:c.name, response:{result:withTools.exec(c.name, c.args || {})}}}))});
          continue;
        }
        return r;
      }
      return {ok:false, status:0, m:"tool loop exceeded"};
    };
    let last = null;
    for (const [model, ms, ws, wt] of [["gemini-flash-latest", search ? 14000 : 18000, search, tools], ["gemini-flash-latest", 14000, false, null], ["gemini-flash-lite-latest", 12000, false, null]]) {
      const r = await tryGen(model, ms, ws, wt); if (r.ok) { const t = pick(r); if (t) return t; } if (hard(r)) throw fail(r); last = r; if (r.status >= 500) await new Promise(z => setTimeout(z, 900)); }
    const flatInput = baseContents.map(c => c.role + ": " + (c.parts || []).map(p => p.text || "").join(" ")).join("\n");
    let r2; try { r2 = await post("interactions", {model:"gemini-3.8-flash", system_instruction:system, input:flatInput}, 14000); } catch (e) { r2 = {ok:false, status:0, m:e.message}; }
    if (!r2.ok) throw fail(r2.status ? r2 : last);
    const steps = (r2.j.steps || []).filter(x => x.type === "model_output"); return (walk(steps.length ? steps : r2.j, "text", "text").join(" ") || r2.j.output_text || "").trim(); }
  /* speech: try the known routes once, remember the one that works. Returns {bytes, mime} or null */
  const bytes = b64 => { const bin = atob(b64), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i); return buf; };
  const ROUTES = [["gc", "gemini-3.8-flash-tts"], ["gc", "gemini-2.5-flash-preview-tts"], ["ia", "gemini-3.8-flash-tts"]];
  async function tts(route, t, voice) {
    if (route[0] === "gc") { const r = await post("models/" + route[1] + ":generateContent", {contents:[{parts:[{text:t}]}], generationConfig:{responseModalities:["AUDIO"], speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}}, 30000);
      const p = r.ok && parts(r).find(x => x.inlineData && x.inlineData.data); return p ? {bytes:bytes(p.inlineData.data), mime:p.inlineData.mimeType || ""} : (hard(r) ? Promise.reject(fail(r)) : null); }
    const r = await post("interactions", {model:route[1], input:[{type:"user_input", content:[{type:"text", text:t}]}], response_format:{type:"audio"}, generation_config:{speech_config:[{voice}]}}, 30000);
    const d = r.ok && walk(r.j, "audio", "data")[0]; return d ? {bytes:bytes(d), mime:"audio/wav"} : (hard(r) ? Promise.reject(fail(r)) : null); }
  async function audio(t, voice) { if (ttsRoute) return tts(ttsRoute, t, voice);
    for (const route of ROUTES) { const a = await tts(route, t, voice); if (a) { ttsRoute = route; return a; } } const e = new Error("no Google voice route worked"); e.status = 429; throw e; }
  return {key, setKey, text, audio};
})();
const KVoice = (() => {
  let ctx = null, src = null, raf = 0, off = 0, finish = null, wd = 0, cues = []; const info = {ms:0, err:"", n:0};
  const resume = async () => { if (!ctx) return false; if (ctx.state !== "running") { try { await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 500))]); } catch (e) {} } return ctx.state === "running"; };
  const unlock = () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); } catch (e) {} };
  if (typeof document !== "undefined") { document.addEventListener("pointerdown", unlock, {passive:true}); document.addEventListener("keydown", unlock); }
  const name = () => { let v = ""; try { v = localStorage.getItem("kairo_voice") || ""; } catch (e) {} return v.startsWith("g:") ? v.slice(2) : ""; };
  const on = () => !!KGoogle.key() && !!name() && !!ctx && Date.now() > off;
  const fetchAudio = t => { const t0 = Date.now(); return KGoogle.audio(t.replace(/(\d),(\d)/g, "$1$2"), name()).then(a => { info.ms = Date.now() - t0; info.n++; info.err = a ? "" : "no audio came back"; return a; }, e => { info.err = e.message + (e.status ? " (" + e.status + ")" : ""); if (e.status === 429 || e.needKey) off = Date.now() + 600000; return null; }); };
  async function decode(a) { const u = a.bytes; if (u[0] === 82 && u[1] === 73 && u[2] === 70 && u[3] === 70) return ctx.decodeAudioData(u.buffer.slice(0));     // RIFF/WAV
    const rate = +((a.mime.match(/rate=(\d+)/) || [])[1] || 24000), n = u.length >> 1, buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0), dv = new DataView(u.buffer); for (let i = 0; i < n; i++) ch[i] = dv.getInt16(i * 2, true) / 32768; return buf; }   // raw 16-bit PCM
  function stop() { cancelAnimationFrame(raf); clearTimeout(wd); cues.forEach(clearTimeout); cues = []; window.gAudio = false; try { if (src) { src.onended = null; src.stop(); } } catch (e) {} src = null; if (finish) { const f = finish; finish = null; f(true); } }
  /* play one clip that covers several sentences; onLine(i) fires as each sentence starts (timed by its share of the text) */
  async function play(t, pre, lines, onLine) { const ab = await (pre || fetchAudio(t)); if (!ab || !ctx || !(await resume())) return false; let buf; try { buf = await decode(ab); } catch (e) { info.err = "could not decode the audio"; return false; }
    stop(); return new Promise(res => { finish = res; window.gAudio = true;
      if (lines && onLine) { const tot = lines.reduce((a, l) => a + l.length + 12, 0); let acc = 0; lines.forEach((l, i) => { cues.push(setTimeout(() => onLine(i), acc / tot * buf.duration * 1000)); acc += l.length + 12; }); } src = ctx.createBufferSource(); src.buffer = buf; const an = ctx.createAnalyser(); an.fftSize = 256; src.connect(an); an.connect(ctx.destination); const d = new Uint8Array(an.fftSize);
      const tick = () => { an.getByteTimeDomainData(d); let m = 0; for (const v of d) m = Math.max(m, Math.abs(v - 128)); energy = Math.min(1, m / 45); raf = requestAnimationFrame(tick); }; tick();
      src.onended = () => { cancelAnimationFrame(raf); clearTimeout(wd); window.gAudio = false; finish = null; res(true); }; src.start(); wd = setTimeout(stop, buf.duration * 1000 + 1500); }); }
  const status = () => !KGoogle.key() ? "Google voice: no Google key" : !name() ? "Device voice in use" : Date.now() < off ? "Google voice paused for 10 minutes: " + info.err : info.err ? "Google voice problem: " + info.err : info.n ? "Google voice OK · last clip took " + (info.ms / 1000).toFixed(1) + "s to prepare" : "Google voice selected · not used yet";
  return {on, play, stop, resume, status, fetch:fetchAudio, VOICES:["Kore", "Aoede", "Leda", "Zephyr", "Puck", "Charon", "Fenrir", "Orus"]};
})();
if (typeof module !== "undefined" && module.exports) module.exports = {KBrain, KGoogle, KNet};
