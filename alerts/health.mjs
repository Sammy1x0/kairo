// Kairo daily health check (GitHub Actions in Sammy1x0/kairo, kairo-health.yml). Read only: it changes nothing.
// Telegram only when something is wrong, plus a short "all fine" on Mondays so you know the check itself is alive.
// Checks: the VPS feed is updating, the alert jobs are not failing, the app site is up, days left on the VPS.
// Local dry run (prints, sends nothing): GH_TOKEN=$(gh auth token) DRY=1 node alerts/health.mjs
import fs from "node:fs";
import path from "node:path";

const REPO = process.env.GITHUB_REPOSITORY || "Sammy1x0/kairo", GH = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", CHAT = process.env.TELEGRAM_CHAT_ID || "";
const VPS_END = process.env.VPS_END || "2027-08-03";   // MetaQuotes VPS 6881624: 12 months from 2026-08-03, auto-renewal off
const SITE = process.env.SITE_URL || "https://sammy1x0.github.io/kairo/";
const STATE = process.env.HEALTH_STATE || "alerts/.health/state.json", FORCE = process.env.FORCE === "1", DRY = !!process.env.DRY;
const nowS = () => Math.floor(Date.now() / 1000), d = new Date(nowS() * 1000), day = d.toISOString().slice(0, 10);
const weekday = d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && !(d.getUTCDay() === 5 && d.getUTCHours() >= 21);
const lagos = t => new Date(t * 1000).toLocaleString("en-GB", {timeZone:"Africa/Lagos", weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"});
let state = {}; try { state = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch (e) {}

async function post(url, body) {   // up to 3 tries, so a brief network or Telegram hiccup does not lose the message
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, {method:"POST", headers:{"content-type":"application/json"}, body});
          if (r.ok || i >= 2 || (r.status < 500 && r.status !== 429)) return r; }
    catch (e) { if (i >= 2) throw e; }
    await new Promise(z => setTimeout(z, 5000 * (i + 1))); } }
async function send(text) { console.log("---\n" + text); if (DRY || !TOKEN || !CHAT) { console.log("(not sent: dry run or no Telegram secrets)"); return; }
  const r = await post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, JSON.stringify({chat_id:CHAT, text, disable_web_page_preview:true}));
  console.log("telegram:", r.status); if (!r.ok) process.exitCode = 1; }
async function api(p) { const r = await fetch("https://api.github.com/repos/" + REPO + p, {headers:{accept:"application/vnd.github+json", "user-agent":"kairo-health", ...(GH ? {authorization:"Bearer " + GH} : {})}});
  if (!r.ok) throw new Error("GitHub " + p.split("?")[0] + ": HTTP " + r.status); return r.json(); }

const problems = [], facts = [], add = (kind, text) => problems.push({kind, text});
const ago = a => a < 3600 ? Math.max(1, Math.round(a / 60)) + (Math.round(a / 60) <= 1 ? " minute" : " minutes") : Math.round(a / 3600) + (Math.round(a / 3600) === 1 ? " hour" : " hours");

/* 1. the VPS feed: KairoFeed stamps live.json every minute, weekends included */
let feedT = 0;
for (const f of ["live.json", "mt5.json"]) {
  try { const r = await fetch(`https://raw.githubusercontent.com/${REPO}/feed/${f}?t=${nowS()}`); if (r.ok) { const j = await r.json(); if (Number.isFinite(j.t)) feedT = Math.max(feedT, j.t); } } catch (e) {} }
if (!feedT) add("feedread", "I could not read the VPS feed at all. If this repeats, check GitHub, the feed branch and the kairo-feed token.");
else { const age = nowS() - feedT;
  facts.push("feed updated " + ago(age) + " ago");
  if (age > 7200 && weekday) add("feed", "The VPS feed has stopped: last update " + lagos(feedT) + " (Lagos), " + ago(age) + " ago. Check that the MetaTrader VPS is paid and started, and that the GitHub token kairo-feed still works.");
  else if (age > 7200) facts.push("(weekend: the feed may pause)"); }

/* 2. the alert jobs over the last 24 hours */
try { const since = new Date((nowS() - 86400) * 1000).toISOString(); let total = 0, failed = 0, alertsRuns = 0;
  for (const wf of ["kairo-alerts.yml", "spike.yml"]) {
    const n = (await api(`/actions/workflows/${wf}/runs?created=>=${since}&per_page=1`)).total_count || 0; total += n; if (wf === "kairo-alerts.yml") alertsRuns = n;
    for (const st of ["failure", "timed_out", "startup_failure"]) failed += (await api(`/actions/workflows/${wf}/runs?created=>=${since}&status=${st}&per_page=1`)).total_count || 0; }
  facts.push(total + " alert runs in the last day, " + (failed ? failed + " failed" : "none failed"));
  if (failed >= 2) add("runs", failed + " of " + total + " alert runs failed in the last 24 hours. Open github.com/" + REPO + "/actions to see why (a failed position note or alert was not delivered).");
  if (!alertsRuns && weekday && feedT && nowS() - feedT < 7200) add("jobs", "The feed is updating but the Telegram check job has not run in 24 hours. KairoFeed's bar events may be failing (its kairo-feed token or the workflow).");
} catch (e) { add("history", "I could not read the alert job history (" + e.message + ")."); }

/* 3. the app site */
try { const r = await fetch(SITE + "?health=" + nowS()), t = r.ok ? await r.text() : "";
  if (!r.ok || !/Kairo/i.test(t)) add("site", "The Kairo app site is not loading (HTTP " + r.status + "): " + SITE); else facts.push("app site up"); }
catch (e) { add("site", "The Kairo app site could not be reached: " + SITE); }

/* 4. days left on the VPS rental */
const left = Math.floor((Date.parse(VPS_END + "T00:00:00Z") / 1000 - nowS()) / 86400);
if (Number.isFinite(left)) {
  if (left <= 0) add("vps", "The MetaTrader VPS rental was due to end on " + VPS_END + ". If it was not renewed, the feed and all alerts stop. Renew it in MT5 (Navigator, VPS) or on mql5.com.");
  else if (left <= 7 || (left <= 30 && state.vpsNag !== Math.floor(left / 7))) {
    add("vps", "The MetaTrader VPS rental ends in " + left + " days (" + VPS_END + "). Renew it in MT5 (Navigator, VPS) or on mql5.com, or the feed and all alerts stop.");
    state.vpsNag = Math.floor(left / 7); }
  facts.push("VPS paid for " + left + " more days"); }

/* message: problems once per day (same set), the weekly all-fine on Mondays, or everything when FORCE */
console.log("facts: " + facts.join("; ")); console.log("problems: " + (problems.length ? problems.map(q => q.text).join(" | ") : "none"));
const week = day.slice(0, 4) + "-" + Math.floor((Date.parse(day) / 86400000 + 3) / 7);
if (state.sentDay !== day) { state.sentDay = day; state.sentKinds = []; }
const fresh = FORCE ? problems : problems.filter(q => !state.sentKinds.includes(q.kind));   // each kind at most once a day
if (fresh.length) {
  await send("Kairo health check: " + (fresh.length === 1 ? "one thing needs a look." : fresh.length + " things need a look.") + "\n\n" + fresh.map(q => "• " + q.text).join("\n") + "\n\nAlso: " + facts.join("; ") + ".");
  if (!FORCE) state.sentKinds.push(...fresh.map(q => q.kind)); }
else if (!problems.length && (FORCE || (d.getUTCDay() === 1 && state.okWeek !== week))) {
  await send("Kairo weekly check: all fine. " + facts.map(f => f[0].toUpperCase() + f.slice(1)).join(". ") + ".");
  if (!FORCE) state.okWeek = week; }
fs.mkdirSync(path.dirname(STATE), {recursive:true}); fs.writeFileSync(STATE, JSON.stringify(state));
