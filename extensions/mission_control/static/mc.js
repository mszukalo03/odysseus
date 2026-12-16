// Mission Control: watch, steer and submit agent-loopd tasks.
//
// One ES module, two hosts:
//   - standalone: agent-loopd serves it at /ui/ (index.html calls mount(document.body))
//   - Odysseus:   the mission-control extension imports it through its same-origin proxy and calls
//                 mount(container, {apiBase: "/api/ext/mission-control", auth: "proxy"})
//
// It talks only to the API v1 (/api/v1/...). Standalone it sends the API key you enter in Settings
// (kept in this browser's localStorage); behind the Odysseus proxy the proxy adds the key server-side.

const ACTIVE = ["planned", "running", "checking", "reviewing"];
const WAITING = ["queued", "waiting"];
const TERMINAL = ["done", "pr", "escalated", "failed", "cancelled"];
const STAGES = ["queued", "planned", "running", "checking", "reviewing", "pr"];
const STATE_CLS = {
  queued: "q", waiting: "q", planned: "a", running: "a", checking: "a", reviewing: "a", paused: "p",
  done: "ok", pr: "ok", escalated: "needs", failed: "bad", cancelled: "off",
};
const STATE_WORD = { pr: "PR opened", escalated: "needs you" };
const KINDS = ["code-pr", "research", "brief", "homelab", "podcast", "orchestrate"];

const CSS = `
.mc { --bg:#172133; --panel:#1e293b; --panel2:#243146; --line:#334155; --line2:#2a3649;
  --text:#e2e8f0; --muted:#94a3b8; --faint:#64748b; --head:#f8fafc; --accent:#60a5fa;
  --ok:#34d399; --warn:#fbbf24; --bad:#f87171; --run:#a78bfa; --code:#0f172a; --needs:#fb923c;
  color-scheme:dark; background:var(--bg); color:var(--text);
  font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; min-height:100%; }
@media (prefers-color-scheme: light) { .mc:not(.mc-dark) {
  --bg:#f1f5f9; --panel:#fff; --panel2:#f8fafc; --line:#cbd5e1; --line2:#e2e8f0; --text:#1e293b;
  --muted:#475569; --faint:#94a3b8; --head:#0f172a; --accent:#2563eb; --ok:#059669; --warn:#b45309;
  --bad:#dc2626; --run:#7c3aed; --code:#f1f5f9; --needs:#c2410c; color-scheme:light; } }
.mc.mc-light { --bg:#f1f5f9; --panel:#fff; --panel2:#f8fafc; --line:#cbd5e1; --line2:#e2e8f0; --text:#1e293b;
  --muted:#475569; --faint:#94a3b8; --head:#0f172a; --accent:#2563eb; --ok:#059669; --warn:#b45309;
  --bad:#dc2626; --run:#7c3aed; --code:#f1f5f9; --needs:#c2410c; color-scheme:light; }
.mc * { box-sizing:border-box; }
.mc button, .mc input, .mc select, .mc textarea { font:inherit; color:inherit; }
.mc button { background:var(--panel2); border:1px solid var(--line); border-radius:6px; padding:.22rem .6rem; cursor:pointer; white-space:nowrap; }
.mc button:hover:not(:disabled) { border-color:var(--accent); }
.mc button:disabled { opacity:.45; cursor:default; }
.mc button.primary { color:var(--accent); border-color:var(--accent); }
.mc button.danger { color:var(--bad); }
.mc input, .mc select, .mc textarea { background:var(--panel); border:1px solid var(--line); border-radius:6px; padding:.25rem .45rem; }
.mc textarea { width:100%; min-height:5rem; font:12px/1.4 ui-monospace,Menlo,Consolas,monospace; }
.mc code, .mc pre { font:12px/1.4 ui-monospace,"SF Mono",Menlo,Consolas,monospace; }
.mc pre { background:var(--code); border:1px solid var(--line2); border-radius:6px; padding:.45rem .55rem; margin:0; overflow:auto; max-height:320px; white-space:pre-wrap; word-break:break-word; }
.mc a { color:var(--accent); }
.mc-top { display:flex; flex-wrap:wrap; align-items:center; gap:.4rem .8rem; padding:.5rem .8rem; border-bottom:1px solid var(--line); background:var(--panel); position:sticky; top:0; z-index:3; }
.mc-top h1 { font-size:.95rem; margin:0; color:var(--head); font-weight:650; }
.mc-tabs { display:flex; gap:.15rem; flex-wrap:wrap; }
.mc-tabs button { border:none; background:none; color:var(--muted); padding:.25rem .55rem; border-radius:6px; }
.mc-tabs button.on { background:rgba(96,165,250,.14); color:var(--accent); }
.mc-tabs .n { font-size:.7rem; margin-left:.25rem; padding:0 .35rem; border-radius:999px; background:var(--needs); color:#fff; }
.mc-sp { flex:1; }
.mc-conn { font-size:.75rem; color:var(--muted); display:flex; gap:.35rem; align-items:center; }
.mc-dot { width:.55rem; height:.55rem; border-radius:50%; display:inline-block; background:var(--faint); flex:none; }
.mc-dot.ok { background:var(--ok); } .mc-dot.bad { background:var(--bad); } .mc-dot.warn { background:var(--warn); } .mc-dot.a { background:var(--run); }
.mc-main { padding:.7rem .8rem 2rem; display:flex; flex-direction:column; gap:.7rem; max-width:1400px; margin:0 auto; }
.mc-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:.7rem; align-items:start; }
.mc-panel { background:var(--panel); border:1px solid var(--line); border-radius:9px; min-width:0; }
.mc-panel > h2 { display:flex; gap:.5rem; align-items:center; font-size:.72rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin:0; padding:.45rem .65rem; border-bottom:1px solid var(--line2); font-weight:600; }
.mc-panel > h2 .c { color:var(--head); }
.mc-body { padding:.5rem .65rem; }
.mc-empty { color:var(--muted); padding:.6rem .65rem; }
.mc-err { color:var(--bad); padding:.6rem .65rem; white-space:pre-wrap; }
.mc-kv { display:grid; grid-template-columns:8rem 1fr; gap:.2rem .6rem; }
.mc-kv .k { color:var(--muted); }
.mc-chip { display:inline-flex; align-items:center; gap:.3rem; border:1px solid var(--line); border-radius:999px; padding:0 .5rem; font-size:.75rem; white-space:nowrap; }
.mc-st { font-size:.72rem; font-weight:600; border-radius:4px; padding:0 .35rem; border:1px solid currentColor; white-space:nowrap; }
.mc-st.q { color:var(--muted); } .mc-st.a { color:var(--run); } .mc-st.p { color:var(--warn); } .mc-st.ok { color:var(--ok); }
.mc-st.needs { color:var(--needs); } .mc-st.bad { color:var(--bad); } .mc-st.off { color:var(--faint); }
.mc-pr { font-size:.68rem; color:var(--muted); border:1px solid var(--line); border-radius:4px; padding:0 .3rem; }
.mc-task { display:flex; gap:.5rem; align-items:flex-start; padding:.45rem .65rem; border-bottom:1px solid var(--line2); cursor:pointer; }
.mc-task:hover { background:var(--panel2); }
.mc-task:last-child { border-bottom:none; }
.mc-task .tt { flex:1; min-width:0; }
.mc-task .t1 { display:flex; gap:.4rem; align-items:center; flex-wrap:wrap; }
.mc-task .nm { font-weight:600; color:var(--head); }
.mc-task .gl { color:var(--muted); font-size:.8rem; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.mc-task .rt { color:var(--faint); font-size:.75rem; white-space:nowrap; }
.mc-task.child { padding-left:1.6rem; }
.mc-irow { display:flex; align-items:stretch; border-bottom:1px solid var(--line2); }
.mc-irow:last-of-type { border-bottom:none; }
.mc-irow .mc-imain { flex:1; min-width:0; } .mc-irow .mc-task { border-bottom:none; }
.mc-irow .mc-sel { display:flex; align-items:center; padding:0 0 0 .65rem; }
.mc-irow .mc-iact { display:flex; gap:.35rem; align-items:center; padding:.3rem .65rem .3rem 0; flex-wrap:wrap; justify-content:flex-end; }
.mc-irow .mc-iact input { width:11rem; max-width:40vw; }
.mc-seg { display:inline-flex; margin-left:auto; text-transform:none; letter-spacing:0; } .mc-seg button { border-radius:0; } .mc-seg button:first-child { border-radius:6px 0 0 6px; } .mc-seg button:last-child { border-radius:0 6px 6px 0; }
.mc-seg button.on, .mc-bar button.on { color:var(--accent); border-color:var(--accent); }
.mc-bar button b { color:var(--head); }
@media (max-width:640px) { .mc-irow { flex-wrap:wrap; } .mc-irow .mc-iact { width:100%; justify-content:flex-start; padding-left:.65rem; } }
.mc-bar { display:flex; flex-wrap:wrap; gap:.4rem; align-items:center; padding:.45rem .65rem; border-bottom:1px solid var(--line2); }
.mc-bar input[type=search] { flex:1 1 180px; }
.mc table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
.mc th { text-align:left; font-weight:600; font-size:.72rem; color:var(--muted); padding:.35rem .5rem; border-bottom:1px solid var(--line); white-space:nowrap; }
.mc td { padding:.3rem .5rem; border-bottom:1px solid var(--line2); vertical-align:top; }
.mc tbody tr { cursor:pointer; } .mc tbody tr:hover { background:var(--panel2); }
.mc .faint { color:var(--faint); } .mc .muted { color:var(--muted); }
.mc-steps { display:flex; gap:0; margin:.4rem 0 .2rem; overflow-x:auto; }
.mc-step { flex:1 1 0; min-width:4.6rem; text-align:center; font-size:.72rem; color:var(--faint); position:relative; padding-top:1.1rem; }
.mc-step::before { content:""; position:absolute; top:.35rem; left:50%; width:.7rem; height:.7rem; margin-left:-.35rem; border-radius:50%; border:2px solid var(--line); background:var(--panel); z-index:1; }
.mc-step::after { content:""; position:absolute; top:.68rem; left:-50%; right:50%; border-top:2px solid var(--line); }
.mc-step:first-child::after { display:none; }
.mc-step.done { color:var(--muted); } .mc-step.done::before { background:var(--ok); border-color:var(--ok); } .mc-step.done::after { border-color:var(--ok); }
.mc-step.cur { color:var(--head); font-weight:600; } .mc-step.cur::before { background:var(--run); border-color:var(--run); box-shadow:0 0 0 3px rgba(167,139,250,.25); }
.mc-step.stop::before { background:var(--needs); border-color:var(--needs); }
.mc-step.fail::before { background:var(--bad); border-color:var(--bad); }
.mc-step .d { display:block; color:var(--faint); font-weight:400; font-size:.68rem; }
.mc-ev { display:grid; grid-template-columns:auto auto 1fr; gap:.15rem .6rem; font-size:.8rem; }
.mc-ev .t { color:var(--faint); white-space:nowrap; }
.mc-ev .n { word-break:break-word; }
.mc-acts { display:flex; flex-wrap:wrap; gap:.35rem; align-items:center; }
.mc-modal-bg { position:fixed; inset:0; background:rgba(2,6,23,.72); z-index:40; display:flex; align-items:center; justify-content:center; padding:1rem; }
.mc-modal { background:var(--panel); border:1px solid var(--line); border-radius:10px; width:min(760px, 100%); max-height:90vh; overflow:auto; box-shadow:0 20px 50px rgba(0,0,0,.55); }
.mc-modal > header { display:flex; align-items:center; gap:.5rem; padding:.6rem .85rem; border-bottom:1px solid var(--line); position:sticky; top:0; background:var(--panel); z-index:2; }
.mc-modal > header h2 { margin:0; font-size:.95rem; color:var(--head); flex:1; }
.mc-src-list { max-height:170px; overflow:auto; border:1px solid var(--line); border-radius:6px; background:var(--code); padding:.3rem .45rem; display:flex; flex-direction:column; gap:.2rem; }
.mc-src-item { display:flex; gap:.45rem; align-items:center; font-size:.8rem; cursor:pointer; padding:.12rem .2rem; border-radius:4px; }
.mc-src-item:hover { background:var(--panel2); }
.mc-player { position:sticky; bottom:0; z-index:20; background:var(--panel); border-top:1px solid var(--line); padding:.55rem .85rem; display:flex; flex-wrap:wrap; gap:.5rem .8rem; align-items:center; box-shadow:0 -8px 24px rgba(0,0,0,.35); }
.mc-player audio { flex:1 1 260px; height:34px; }
.mc-speed { display:inline-flex; gap:.2rem; align-items:center; flex-wrap:wrap; }
.mc-speed button.on { border-color:var(--accent); color:var(--accent); background:rgba(96,165,250,.14); }
.mc-chap { display:flex; gap:.5rem; align-items:baseline; padding:.3rem .5rem; border-bottom:1px solid var(--line2); cursor:pointer; }
.mc-chap:hover { background:var(--panel2); }
.mc-turn { padding:.35rem .55rem; border-bottom:1px solid var(--line2); cursor:pointer; font-size:.82rem; }
.mc-turn:hover { background:var(--panel2); }
.mc-sec { margin:.8rem 0 .3rem; font-size:.7rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); font-weight:600; }
.mc-form { display:grid; grid-template-columns:8rem 1fr; gap:.45rem .6rem; align-items:center; max-width:640px; }
.mc-form .full { grid-column:1 / -1; }
.mc-hint { font-size:.75rem; color:var(--faint); }
.mc-meter { display:flex; gap:.6rem; flex-wrap:wrap; }
.mc-meter > div { background:var(--panel2); border:1px solid var(--line2); border-radius:7px; padding:.35rem .6rem; min-width:6rem; }
.mc-meter b { display:block; font-size:1.05rem; color:var(--head); font-variant-numeric:tabular-nums; }
.mc-meter span { font-size:.72rem; color:var(--muted); }
.mc-toast { position:fixed; bottom:14px; left:50%; transform:translateX(-50%); background:var(--head); color:var(--bg); padding:.35rem .8rem; border-radius:6px; font-size:.8rem; opacity:0; transition:opacity .2s; pointer-events:none; z-index:20; }
.mc-toast.show { opacity:.95; }
.mc-back { margin-bottom:.2rem; }
.mc-rv { display:grid; grid-template-columns:minmax(260px, 380px) 1fr; gap:.7rem; align-items:start; }
.mc-rv > * { min-width:0; }
.mc-actbar { position:sticky; top:2.6rem; z-index:2; background:var(--panel); border:1px solid var(--line); border-radius:9px; padding:.5rem .65rem; display:flex; flex-direction:column; gap:.4rem; }
.mc-actbar textarea { min-height:3.2rem; font:13px/1.4 ui-sans-serif,system-ui,sans-serif; }
.mc-why { border-left:3px solid var(--needs); padding:.15rem .55rem; margin:.3rem 0; }
.mc-why.bad { border-left-color:var(--bad); }
.mc-ask { border-left:3px solid var(--needs); padding:.4rem .65rem; margin:.35rem .65rem; }
.mc-ask.hl { background:var(--panel2); }
.mc-ask form { margin:.35rem 0 .6rem; }
.mc-ask textarea { width:100%; min-height:2.4rem; box-sizing:border-box; }
.mc-files { width:100%; font-size:.8rem; }
.mc-files td { padding:.2rem .35rem; border-bottom:1px solid var(--line2); cursor:default; }
.mc-files tr:hover { background:none; }
.mc-files .out { color:var(--needs); }
.mc-files .miss { color:var(--faint); }
.mc-add { color:var(--ok); } .mc-del { color:var(--bad); }
details.mc-df { border:1px solid var(--line2); border-radius:7px; margin:.35rem 0; background:var(--panel2); }
details.mc-df > summary { cursor:pointer; padding:.3rem .5rem; display:flex; gap:.5rem; align-items:center; font:12px ui-monospace,Menlo,Consolas,monospace; list-style:none; }
details.mc-df > summary::-webkit-details-marker { display:none; }
.mc-dl { margin:0; overflow:auto; max-height:560px; font:11.5px/1.45 ui-monospace,"SF Mono",Menlo,Consolas,monospace; border-top:1px solid var(--line2); background:var(--code); }
.mc-dl div { white-space:pre; padding:0 .5rem; min-width:max-content; }
.mc-dl .a { background:rgba(52,211,153,.13); } .mc-dl .r { background:rgba(248,113,113,.13); } .mc-dl .h { color:var(--accent); background:rgba(96,165,250,.08); }
.mc-note { padding:.35rem 0; border-bottom:1px solid var(--line2); }
.mc-note:last-child { border-bottom:none; }
.mc-sev { font-size:.68rem; font-weight:700; border-radius:4px; padding:0 .3rem; border:1px solid currentColor; margin-right:.3rem; }
.mc-sev.critical, .mc-sev.major { color:var(--bad); } .mc-sev.minor { color:var(--warn); } .mc-sev.nit, .mc-sev.info { color:var(--muted); }
.mc-ok { color:var(--ok); } .mc-no { color:var(--bad); }
@media (max-width: 900px) { .mc-rv { grid-template-columns:1fr; } .mc-actbar { position:static; } }
@media (max-width: 700px) {
  .mc-kv, .mc-form { grid-template-columns:1fr; } .mc-kv .k { margin-top:.3rem; }
  .mc .hide-sm { display:none; }
  .mc-main { padding:.5rem; }
}
`;

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function rel(ts) {
  if (!ts) return "—";
  const d = ts - Date.now() / 1000, a = Math.abs(d);
  const t = a < 90 ? `${Math.round(a)} s` : a < 5400 ? `${Math.round(a / 60)} min` : a < 172800 ? `${(a / 3600).toFixed(a < 36000 ? 1 : 0)} h` : `${Math.round(a / 86400)} d`;
  return d < 0 ? `${t} ago` : `in ${t}`;
}
function dur(s) {
  if (s == null || !isFinite(s)) return "";
  return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
}
const clock = ts => ts ? new Date(ts * 1000).toLocaleString("en-CA", { timeZone: "America/Toronto", hour12: false, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const stateChip = st => `<span class="mc-st ${STATE_CLS[st] || "q"}">${esc(STATE_WORD[st] || st)}</span>`;

/** A short label for a task: "wimelire r0024", "research", "brief". */
export function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = n => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}
export function clampSpeed(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.round(Math.max(0.5, Math.min(3.5, n)) * 100) / 100;
}
export function podcastAudioUrl(apiBase, taskId, key = "") {
  const base = `${apiBase || ""}/api/v1/podcasts/${encodeURIComponent(taskId)}/audio`;
  return key ? `${base}?api_key=${encodeURIComponent(key)}` : base;
}

export function taskLabel(t) {
  const inp = t.input || {};
  if (t.kind === "podcast") return `podcast: ${inp.title || `#${t.id}`}`;
  const repo = t.repo || inp.repo, todo = t.todo_id || inp.todo_id;
  let s = repo ? `${repo}${todo ? " " + todo : ""}` : t.kind === "homelab" ? `homelab ${inp.job || "triage"}${inp.agent ? " · " + inp.agent : ""}` : t.kind;
  if (inp.sub_total) s += ` · part ${(inp.sub_index ?? 0) + 1}/${inp.sub_total}`;
  return s;
}
/** What the task is for, in one line. */
export function taskGoal(t) {
  const inp = t.input || {};
  return inp.order?.goal || inp.goal || inp.prompt || inp.note || inp.topic || (inp.args ? inp.args.join(" ") : "") || "";
}
/** Stage timeline from events: [{stage, state: done|cur|stop|fail|todo, secs}] plus totals parsed from notes. */
export function stageInfo(task, events) {
  const reached = new Map();   // stage -> first time entered
  const spent = {};             // stage -> seconds spent, summed over every visit (rounds re-enter stages)
  let since = task.started ?? (events[0] && events[0].t);
  let tokensIn = 0, tokensOut = 0;
  for (const e of events) {
    if (!reached.has(e.to_state)) reached.set(e.to_state, e.t);
    if (since != null) spent[e.from_state] = (spent[e.from_state] || 0) + Math.max(0, e.t - since);
    since = e.t;
    const m = /tokens (\d+)\/(\d+)/.exec(e.note || "");
    if (m) { tokensIn += +m[1]; tokensOut += +m[2]; }
  }
  if (!TERMINAL.includes(task.state) && since != null && task.state !== "paused")
    spent[task.state] = (spent[task.state] || 0) + Math.max(0, Date.now() / 1000 - since);
  if (!reached.has("queued")) reached.set("queued", task.started || (events[0] && events[0].t));
  const end = task.state;
  const finalStage = end === "done" ? "pr" : end;
  const stages = STAGES.map(stage => {
    let st = "todo";
    if (reached.has(stage)) st = "done";
    if (stage === finalStage && !TERMINAL.includes(end)) st = "cur";
    if (stage === "pr" && (end === "pr" || end === "done")) st = "done";
    const secs = spent[stage] ?? null;
    return { stage, state: st, secs };
  });
  if (["escalated", "failed", "cancelled"].includes(end)) {
    const last = events.length ? events[events.length - 1].from_state : null;
    const i = STAGES.indexOf(last);
    if (i >= 0) stages[i].state = end === "failed" ? "fail" : "stop";
  }
  if (end === "paused" && task.paused_from) {
    const i = STAGES.indexOf(task.paused_from);
    if (i >= 0) stages[i].state = "cur";
  }
  return { stages, tokensIn, tokensOut };
}
/** A task the inbox dismissed (cancelled with a "dismissed by ..." note): the "Dismissed" view lists these. */
export function isDismissed(t) {
  return t.state === "cancelled" && String(t.note || "").startsWith("dismissed by ");
}
/** Ids of failed/escalated top-level tasks last touched more than `days` days before `now` (seconds). */
export function staleIds(tasks, days, now) {
  const cutoff = now - days * 86400;
  return tasks.filter(t => t.parent_id == null && ["failed", "escalated"].includes(t.state) && t.updated < cutoff).map(t => t.id);
}
/** The confirm text for a hard delete: what goes and, just as important, what stays. */
export function deleteWarning(label, plan) {
  const ids = plan?.task_ids || [];
  const more = ids.length > 1 ? ` and its ${ids.length - 1} part${ids.length > 2 ? "s" : ""}` : "";
  return `Permanently delete ${label}${more}?\n\n`
    + `Removed: the task${more ? "s" : ""}, events, stage/time/token records, results, questions and answers, the stored order`
    + (plan?.run_folder ? `, and the run folder ${plan.run_folder}` : "")
    + `.\n`
    + (plan?.run_folder_kept ? `Run folder kept: ${plan.run_folder_kept}.\n` : "")
    + `Not touched: the git branch, the open PR and anything on GitHub.\n\nThis cannot be undone. (Dismiss only hides it.)`;
}
/** Which actions make sense in this state. */
export function allowedActions(t) {
  if (TERMINAL.includes(t.state)) return [];
  if (t.state === "paused") return ["resume", "cancel"];
  return ["pause", "cancel"];
}
/** Open questions grouped by task, in the order they were asked: [{task_id, repo, todo_id, questions}]. */
export function questionGroups(qs) {
  const out = new Map();
  for (const q of qs || []) {
    if (!out.has(q.task_id)) out.set(q.task_id, { task_id: q.task_id, repo: q.repo, todo_id: q.todo_id, questions: [] });
    out.get(q.task_id).questions.push(q);
  }
  return [...out.values()];
}
/** The answer an answer form gives: Michael's own words win over a picked option. "" = nothing given. */
export function answerFrom(fields) {
  return String(fields.text || "").trim() || String(fields.pick || "").trim();
}
/** A review's gating score: its code_score. */
export function codeScore(r) {
  return Number((r && r.code_score) ?? 0);
}
const AU_STATE = { ok: ["ok", "ok"], warn: ["p", "warning"], bad: ["bad", "failing"], unknown: ["q", "no data"] };
const auChip = st => { const [c, w] = AU_STATE[st] || AU_STATE.unknown; return `<span class="mc-st ${c}">${w}</span>`; };
const auDot = st => `<span class="mc-dot ${{ ok: "ok", warn: "warn", bad: "bad" }[st] || ""}"></span>`;
/** Board items matching Mission Control's Automations filter {q, state: "" | needs | bad | warn | ok | quiet, host}. */
export function boardFilter(items, f = {}) {
  const q = (f.q || "").trim().toLowerCase();
  return (items || []).filter(i => {
    if (f.host && i.host !== f.host) return false;
    if (f.state === "needs" && !i.needs_you) return false;
    if (f.state === "quiet" && !["acked", "snoozed"].includes(i.attention)) return false;
    if (["bad", "warn", "ok"].includes(f.state) && i.state !== f.state) return false;
    return !q || [i.name, i.id, i.host, i.group, i.what, i.schedule_text, ...(i.reasons || []).map(r => r.text), i.annotation?.note].join(" ").toLowerCase().includes(q);
  });
}
/** Board items that need Michael (failing and not acknowledged or snoozed, or flagged), worst first. */
export function boardNeeds(board) {
  return (board?.items || []).filter(i => i.needs_you);
}
/** The first reason worth showing for a row: a problem before a warning before "no data". */
export function topReason(i) {
  const rs = i.reasons || [];
  return rs.find(r => r.level === "needs" || r.level === "bad") || rs.find(r => r.level === "warn") || rs.find(r => r.level === "unknown") || null;
}
/** The alerts an ntfy push carries in its link (`#alert?a=<base64url JSON>`, omega_notify.encode_alerts); null if `raw` isn't one. */
export function decodeAlerts(raw) {
  try {
    let b64 = String(raw).trim().replace(/-/g, "+").replace(/_/g, "/");
    b64 += "=".repeat((4 - (b64.length % 4)) % 4);
    const doc = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))));
    if (!doc || typeof doc !== "object" || doc.v !== 1 || !Array.isArray(doc.n)) return null;
    doc.n = doc.n.slice(0, 50).filter(a => a && typeof a === "object" && !Array.isArray(a));
    return doc;
  } catch { return null; }
}
/** Parse an SSE text buffer into complete events; returns [events, rest]. */
export function parseSSE(buf) {
  const out = [];
  const blocks = buf.split(/\r?\n\r?\n/);
  const rest = blocks.pop();
  for (const b of blocks) {
    const ev = { event: "message", data: "", id: null };
    for (const line of b.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const k = i < 0 ? line : line.slice(0, i), v = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (k === "event") ev.event = v; else if (k === "data") ev.data += (ev.data ? "\n" : "") + v; else if (k === "id") ev.id = v;
    }
    if (ev.data) out.push(ev);
  }
  return [out, rest];
}

/** Active external slot holds and unmanaged active calls reported by llm-gate (one entry per session). */
export function interactiveHolds(gate) {
  const backends = gate?.status?.backends || {};
  const out = [];
  for (const [backend, s] of Object.entries(backends)) {
    if (!s) continue;
    const seenSessions = new Set();
    if (Array.isArray(s.slot_holds)) {
      for (const h of s.slot_holds) {
        if (!h || !h.active) continue;
        if (h.session_key) seenSessions.add(h.session_key);
        out.push({ backend, ...h });
      }
    } else if (s.interactive_hold && s.interactive_hold.active) {
      if (s.interactive_hold.session_key) seenSessions.add(s.interactive_hold.session_key);
      out.push({ backend, ...s.interactive_hold });
    }
    if (Array.isArray(s.active)) {
      for (const a of s.active) {
        if (!a || a.task_id) continue;
        if (a.session_key && seenSessions.has(a.session_key)) continue;
        if (a.session_key) seenSessions.add(a.session_key);
        out.push({
          backend,
          active: true,
          unheld: true,
          slots: 1,
          session_key: a.session_key || null,
          caller: a.caller || "external",
          user: a.user || "",
          role: a.role || "",
          priority: a.priority || "user",
          prompts: 0,
          remaining_s: 0,
          generating: true,
        });
      }
    }
  }
  return out;
}
/** Format remaining hold seconds as "14m 59s" or "45s". */
export function formatHoldRemaining(secs) {
  const s = Math.max(0, Math.round(Number(secs) || 0));
  const m = Math.floor(s / 60), r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
}
/** Human label for an external Strata session / slot hold row. */
export function chatHoldLabel(hold) {
  const caller = String(hold?.caller || "").trim();
  const role = String(hold?.role || "").trim();
  if (caller === "odysseus") return "Odysseus chat";
  if (caller === "opencode") return role ? `OpenCode (${role})` : "OpenCode";
  if (caller === "agent-loop") return role ? `External (${role})` : "External session";
  if (caller === "deep-dive") return "Deep dive";
  if (caller === "rss-brief") return "RSS brief";
  if (caller === "manual-notes") return "Manual notes";
  if (role && hold?.priority && hold.priority !== "interactive") return `${caller || "external"} (${role})`;
  return `${caller || "interactive"} chat`;
}

export function mount(root, opts = {}) {
  const store = {
    get(k, d) { try { const v = localStorage.getItem("mc." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("mc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const proxied = opts.auth === "proxy";
  const cfg = { apiBase: (opts.apiBase ?? store.get("apiBase", "")).replace(/\/$/, ""), key: proxied ? "" : store.get("key", "") };
  const routed = opts.useHash !== false;   // Odysseus owns the URL path; we keep our own view in the hash
  let view = { tab: "overview", autoId: null, auFilter: store.get("auFilter", { q: "", state: "", host: "" }), task: null, review: null, podcastId: null, podModal: false, podSrcQ: "", dismissed: false, sel: new Set(), notes: {}, staleDays: 1, filter: store.get("filter", { q: "", state: "", kind: "" }) };
  let data = { board: null, boardError: null, tasks: [], workers: null, repos: {}, questions: [], podcasts: [], podSources: [], me: null, error: null, loadedAt: 0 };
  let podUploads = [];   // [{upload_id, filename, bytes}] staged inside the New Podcast modal
  let podSelectedSources = new Set();
  let podDetail = null;
  let player = { episode: null, speed: clampSpeed(store.get("podSpeed", 1.25)), lastSaved: 0 };
  let detail = null, stream = null, timer = null, active = false;
  let rv = null;   // review document for view.review
  let alertCtx = null;   // {payload, explanations, error} for the page an ntfy push opens (#alert?a=...)

  if (!document.getElementById("mc-style")) {
    const st = document.createElement("style"); st.id = "mc-style"; st.textContent = CSS; document.head.append(st);
  }
  const el = document.createElement("div");
  el.className = "mc";
  const viewHost = document.createElement("div");
  const playerHost = document.createElement("div");
  playerHost.className = "mc-player-host";
  el.append(viewHost, playerHost);
  root.append(el);
  if (opts.theme === "light") el.classList.add("mc-light"); else if (opts.theme === "dark") el.classList.add("mc-dark");

  // ---------------------------------------------------------------- API
  async function api(path, init = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, init.headers || {});
    if (cfg.key) headers.Authorization = "Bearer " + cfg.key;
    const r = await fetch(cfg.apiBase + path, Object.assign({}, init, { headers, cache: "no-store" }));
    let body = null;
    try { body = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw Object.assign(new Error((body && (body.detail || body.error)) || `HTTP ${r.status}`), { status: r.status });
    return body;
  }
  async function refresh() {
    try {
      const [tasks, workers] = await Promise.all([api("/api/v1/tasks?limit=200"), api("/api/v1/workers")]);
      data.tasks = tasks.tasks; data.workers = workers; data.error = null; data.loadedAt = Date.now() / 1000;
      data.questions = (await api("/api/v1/questions").catch(() => ({ questions: [] }))).questions || [];
      data.podcasts = (await api("/api/v1/podcasts?limit=50").catch(() => ({ episodes: [] }))).episodes || [];
      await loadBoard();
      if (!Object.keys(data.repos).length) api("/api/v1/repos").then(r => { data.repos = r.repos; if (view.tab === "submit") render(); }).catch(() => {});
    } catch (e) { data.error = e; }
    // don't wipe a form you're typing in (submit, settings); the next refresh catches up
    const f = document.activeElement;
    if (!(f && el.contains(f) && f.closest("form"))) render();
  }

  async function loadBoard(fresh) {
    try { data.board = await api("/api/v1/automations" + (fresh ? "?fresh=true" : "")); data.boardError = null; }
    catch (e) { data.boardError = e; }
  }
  async function annotate(id, body, okText) {
    try {
      await api(`/api/v1/automations/${encodeURIComponent(id)}/annotate`, { method: "POST", body: JSON.stringify(body) });
      if (okText) toast(okText);
    } catch (e) { toast(`${id}: ${e.message}`); }
    await loadBoard(true);
    render();
  }

  // ---------------------------------------------------------------- live log for an open task (SSE over fetch: EventSource can't send the key)
  function closeStream() { if (stream) { stream.abort(); stream = null; } }
  async function openStream(id) {
    closeStream();
    const ctl = new AbortController(); stream = ctl;
    try {
      const headers = cfg.key ? { Authorization: "Bearer " + cfg.key } : {};
      const r = await fetch(`${cfg.apiBase}/api/v1/tasks/${id}/stream`, { headers, signal: ctl.signal });
      if (!r.ok || !r.body) return;
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        let evs; [evs, buf] = parseSSE(buf + dec.decode(value, { stream: true }));
        for (const ev of evs) {
          if (!detail || detail.task.id !== id) continue;
          const d = JSON.parse(ev.data);
          if (ev.event === "transition" && !detail.events.some(x => x.id === d.id)) detail.events.push(d);
          if (ev.event === "state") { detail.task.state = d.state; detail.task.note = d.note; }
          if (view.task === id) renderDetail();
        }
      }
      if (detail && detail.task.id === id) loadDetail(id, true);   // terminal: pick up results/children
    } catch { /* aborted or network */ }
  }
  async function loadDetail(id, quiet) {
    try {
      const d = await api(`/api/v1/tasks/${id}`);
      detail = d;
      if (!quiet && !TERMINAL.includes(d.task.state)) openStream(id);
    } catch (e) { detail = { error: e, id }; }
    if (view.task === id) renderDetail();
  }

  // ---------------------------------------------------------------- navigation
  function go(tab, task, review, auto) {
    view.tab = tab; view.task = task ?? null; view.review = review ?? null; view.autoId = auto ?? null; alertCtx = null;
    const hash = review != null ? `review/${review}` : task != null ? `task/${task}` : auto != null ? `automation/${auto}` : tab;
    if (routed) { try { history.replaceState(null, "", "#" + hash); } catch { /* sandboxed */ } }
    if (task == null) { closeStream(); detail = null; }
    if (review == null) rv = null;
    render();
    if (task != null) loadDetail(task);
    if (review != null) loadReview(review);
    el.scrollIntoView?.({ block: "start" });
  }
  function fromHash() {
    const h = location.hash.slice(1);
    const m = /^task\/(\d+)/.exec(h), r = /^review\/(\d+)/.exec(h), a = /^ask\/(\d+)/.exec(h);
    const p = /^podcasts\/(\d+)/.exec(h);
    const al = /^alert\?a=(.+)$/.exec(h);
    const au = /^automation\/([\w.-]+)/.exec(h);
    if (al) showAlert(al[1]);
    else if (au) go("automations", null, null, au[1]);
    else if (a) { view.ask = +a[1]; go("inbox"); el.querySelector(`#mc-ask-${a[1]}`)?.scrollIntoView?.({ block: "start" }); }
    else if (r) go("inbox", null, +r[1]);
    else if (m) go("tasks", +m[1]);
    else if (p) { view.podcastId = +p[1]; go("podcasts"); loadPodcastDetail(+p[1]); }
    else if (["overview", "inbox", "tasks", "automations", "podcasts", "submit", "settings"].includes(h)) go(h);
  }
  async function showAlert(raw) {
    const payload = decodeAlerts(raw);
    view.tab = "inbox"; view.task = null; view.review = null; view.autoId = null; closeStream(); detail = null; rv = null;
    alertCtx = { payload, explanations: null, error: payload ? null : "This link doesn't carry a readable alert." };
    render();
    if (!payload) return;
    const ctx = alertCtx;
    try { ctx.explanations = (await api("/api/v1/alerts/explain", { method: "POST", body: JSON.stringify({ alerts: payload.n, host: payload.h || "" }) })).explanations; }
    catch (e) { ctx.error = e.status === 401 ? "Enter your API key (Settings) to see what this means and what to do." : `Couldn't load the explanation: ${e.message}`; }
    if (alertCtx === ctx) render();
  }
  function alertView() {
    const { payload, explanations, error } = alertCtx;
    const back = `<div class="mc-back"><button data-tab="inbox">← Needs you</button></div>`;
    if (!payload) return back + `<div class="mc-panel"><div class="mc-err">${esc(error)}</div></div>`;
    const when = payload.t ? new Date(payload.t * 1000).toLocaleString() : "";
    const cards = payload.n.map((a, i) => {
      const ex = explanations?.[i];
      const steps = (ex?.do || []).map(st => st.cmd ? `<pre>${esc(st.cmd)}</pre>` : `<p>${esc(st.text)}</p>`).join("");
      return `<div class="mc-panel" style="margin-bottom:.7rem"><h2>${esc(ex?.title || `${a.s || "alert"} on ${payload.h || "?"}`)}
          <span class="c" style="text-transform:none;letter-spacing:0;font-size:.8rem">priority ${esc(a.p ?? "?")} · ${esc(a.s || "")}</span></h2>
        <div class="mc-body"><pre>${esc(a.x || "")}</pre>
          ${ex?.means ? `<div class="mc-sec">What it means</div><p>${esc(ex.means)}</p>` : ""}
          ${steps ? `<div class="mc-sec">What to do</div>${steps}` : ""}
          ${ex?.now?.container ? `<div class="mc-hint">container ${esc(ex.now.container.name)} is ${esc(ex.now.container.state)} now</div>` : ""}
          ${ex?.now?.item ? alertItem(ex.now.item) : ""}
          ${!ex && !error ? `<div class="mc-hint">Looking up what this means…</div>` : ""}</div></div>`;
    }).join("");
    return back + `<div class="mc-hint" style="margin-bottom:.5rem">${esc(payload.h || "")} ${esc(when)}${payload.more ? ` · ${esc(payload.more)} more alert(s) didn't fit in the link` : ""}</div>`
      + cards + (error ? `<div class="mc-err" style="padding:0 0 .5rem">${esc(error)}</div>` : "");
  }
  function alertItem(it) {
    const fresh = data.board?.items?.find(x => x.id === it.id) || it;
    const quiet = ["acked", "snoozed"].includes(fresh.attention);
    return `<div class="mc-sec">Automation: <a href="#automation/${esc(it.id)}" data-au-open="${esc(it.id)}">${esc(it.name)}</a> ${auChip(fresh.state)}${quiet ? ` <span class="faint">${esc(fresh.attention)}</span>` : ""}</div>
      ${(it.reasons || []).map(r => `<div>${esc(r.text)}</div>`).join("")}
      <div class="mc-acts" style="margin-top:.4rem"><button data-au-ack="${esc(it.id)}" data-days="7">Acknowledge 7 d</button><button data-au-snooze="${esc(it.id)}" data-hours="24">Snooze 1 d</button></div>`;
  }
  async function loadReview(id) {
    try { rv = await api(`/api/v1/tasks/${id}/review`); }
    catch (e) { rv = { error: e }; }
    if (view.review === id) render();
  }

  // ---------------------------------------------------------------- render
  const WEEK = 7 * 86400;
  const asking = () => new Set((data.questions || []).map(q => q.task_id));
  const needsYou = () => data.tasks.filter(t => t.parent_id == null && (t.state === "escalated"
    || (t.state === "failed" && t.updated > Date.now() / 1000 - WEEK) || (t.state === "waiting" && asking().has(t.id))));
  function toast(text) {
    let t = el.querySelector(".mc-toast");
    if (!t) { t = document.createElement("div"); t.className = "mc-toast"; el.append(t); }
    t.textContent = text; t.classList.add("show");
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 1800);
  }
  function topbar() {
    const nb = boardNeeds(data.board).length, n = needsYou().length + nb;
    const w = data.workers, gate = w?.gate;
    const holds = interactiveHolds(gate);
    const conn = data.error ? `<span class="mc-dot bad"></span>${esc(data.error.status === 401 ? "API key needed" : "can't reach agent-loopd")}`
      : !data.loadedAt ? `<span class="mc-dot"></span>connecting…`
      : `<span class="mc-dot ${w.daemon.backoff_until > Date.now() / 1000 ? "warn" : "ok"}"></span>agent-loopd · ${w.daemon.active_workers.length}/${w.daemon.max_workers || "?"} busy`
        + (gate?.configured ? ` · <span class="mc-dot ${gate.healthy ? "ok" : "bad"}"></span>gate` : "")
        + (holds.length ? ` · <span class="mc-dot a"></span>${holds.length === 1 ? `slot held ${esc(formatHoldRemaining(holds[0].remaining_s))}` : `${holds.length} slots held`}` : "");
    const tab = (id, label, extra = "") => `<button data-tab="${id}" class="${view.tab === id && view.task == null ? "on" : ""}">${label}${extra}</button>`;
    return `<div class="mc-top"><h1>Mission Control</h1>
      <div class="mc-tabs">${tab("overview", "Overview")}${tab("inbox", "Needs you", n ? `<span class="n">${n}</span>` : "")}${tab("tasks", "Tasks")}${tab("automations", "Automations", nb ? `<span class="n">${nb}</span>` : "")}${tab("podcasts", "Podcasts")}${tab("submit", "Submit")}${proxied ? "" : tab("settings", "Settings")}</div>
      <span class="mc-sp"></span><button class="primary" data-pod-modal="open">+ New Podcast</button><span class="mc-conn">${conn}</span>
      <button data-act="refresh" title="Refresh now (also every 15 s)">↻</button></div>`;
  }
  function taskRow(t, child) {
    const goal = taskGoal(t);
    return `<div class="mc-task ${child ? "child" : ""}" data-task="${esc(t.id)}">
      <div class="tt"><div class="t1">${stateChip(t.state)}<span class="nm">${esc(taskLabel(t))}</span><span class="mc-pr">${esc(t.kind)}</span>${t.priority !== "user" ? `<span class="mc-pr">${esc(t.priority)}</span>` : ""}${t.owner ? `<span class="mc-pr">@${esc(t.owner)}</span>` : ""}<span class="faint">#${t.id}</span></div>
      ${goal ? `<div class="gl">${esc(goal)}</div>` : ""}${t.note && TERMINAL.includes(t.state) && t.state !== "done" ? `<div class="gl">${esc(t.note)}</div>` : ""}</div>
      <span class="rt" title="${esc(clock(t.updated))}">${rel(t.updated)}</span></div>`;
  }
  function list(tasks, empty) {
    return tasks.length ? tasks.map(t => taskRow(t)).join("") : `<div class="mc-empty">${empty}</div>`;
  }
  function holdRow(h) {
    const rem = formatHoldRemaining(h.remaining_s);
    const statusWord = h.generating ? (h.caller === "odysseus" ? "chatting" : "generating") : "slot held";
    const prompts = h.prompts ? `${h.prompts} prompt${h.prompts === 1 ? "" : "s"}` : "";
    const slots = h.slots || 1;
    const detail = h.unheld
      ? `Active on ${h.backend}${h.role ? ` · ${h.role}` : ""}`
      : h.generating
        ? `Generating reply · holding ${slots} slot (${rem} left, resets on each prompt)`
        : `Holding ${slots} slot to preserve context · ${rem} left (resets on each prompt)`;
    const relBtn = h.unheld
      ? ""
      : `<button data-release-hold="${esc(h.backend)}"${h.session_key ? ` data-release-session="${esc(h.session_key)}"` : ""} title="Release this held slot early so queued tasks can use it">Release slot</button>`;
    return `<div class="mc-task" style="cursor:default">
      <div class="tt"><div class="t1"><span class="mc-st a">${statusWord}</span><span class="nm">${esc(chatHoldLabel(h))}</span><span class="mc-pr">${esc(h.backend)}</span>${h.user ? `<span class="mc-pr">@${esc(h.user)}</span>` : ""}${prompts ? `<span class="faint">${esc(prompts)}</span>` : ""}</div>
      <div class="gl">${esc(detail)}</div></div>
      ${relBtn}</div>`;
  }
  function gatePanel() {
    const g = data.workers?.gate;
    if (!g) return "";
    if (!g.configured) return `<div class="mc-panel"><h2>llm-gate</h2><div class="mc-empty">Not configured for this daemon.</div></div>`;
    if (!g.healthy) return `<div class="mc-panel"><h2>llm-gate</h2><div class="mc-err">Unreachable: ${esc(g.error || "health check failed")}</div></div>`;
    const b = Object.entries(g.status?.backends || {});
    return `<div class="mc-panel"><h2>llm-gate <span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">every LLM call, by priority class</span></h2><div class="mc-body">${b.map(([name, s]) => {
      const q = s.queued_by_class || {}, cnt = c => Object.values(q[c] || {}).reduce((a, n) => a + (+n || 0), 0);
      const byUser = ["interactive", "user", "background"].flatMap(c => Object.entries(q[c] || {}).filter(([, n]) => +n > 0).map(([u, n]) => `${esc(u)}:${n} (${c})`));
      const holds = Array.isArray(s.slot_holds)
        ? s.slot_holds.filter(h => h && h.active)
        : (s.interactive_hold && s.interactive_hold.active ? [s.interactive_hold] : []);
      const heldSlots = s.held_slots ?? holds.length;
      const holdSummary = holds.length
        ? ` · ${heldSlots} slot${heldSlots === 1 ? "" : "s"} held (${holds.map(h => esc(`${chatHoldLabel(h)} ${formatHoldRemaining(h.remaining_s)}`)).join(", ")})`
        : "";
      return `<div style="margin-bottom:.5rem"><div style="display:flex;gap:.4rem;align-items:center;margin-bottom:.25rem;flex-wrap:wrap"><span class="mc-dot ${s.active_count || holds.length ? "a" : "ok"}"></span><b>${esc(name)}</b>
        <span class="faint">${s.active_count}/${s.max_concurrency} busy${holdSummary}${s.background_held ? " · background held" : ""}${!holds.length && s.interactive_cooldown_remaining_s > 0 ? ` · chat cooldown ${Math.round(s.interactive_cooldown_remaining_s)} s` : ""}</span>${holds.length ? `<button style="margin-left:auto" data-release-hold="${esc(name)}">${holds.length > 1 ? "Release all" : "Release"}</button>` : ""}</div>
        <div class="mc-meter"><div><b>${cnt("interactive")}</b><span>interactive waiting</span></div><div><b>${cnt("user")}</b><span>user waiting</span></div><div><b>${cnt("background")}</b><span>background waiting</span></div><div><b>${s.totals?.completed ?? 0}</b><span>done since start</span></div></div>
        ${byUser.length ? `<div class="mc-hint" style="margin-top:.25rem">queued by user: ${byUser.join(", ")}</div>` : ""}
        ${(s.active || []).length ? `<div class="mc-hint" style="margin-top:.3rem">now: ${(s.active || []).map(a => esc(`${a.user || a.caller || "?"}${a.task_id ? ` #${a.task_id}` : a.role ? `/${a.role}` : ""} (${a.priority || a.class || "?"})`)).join(", ")}</div>` : ""}</div>`;
    }).join("")}</div></div>`;
  }
  function boardPanel() {
    const b = data.board;
    if (!b) return data.boardError ? `<div class="mc-panel"><h2>Automations</h2><div class="mc-err">${esc(data.boardError.message)}</div></div>` : "";
    const c = b.counts || {};
    const stale = Object.entries(b.hosts || {}).filter(([, h]) => h.stale).map(([k]) => k);
    return `<div class="mc-panel"><h2>Automations <span class="c">${c.total ?? 0}</span><a class="faint" style="margin-left:auto;text-transform:none;letter-spacing:0" href="#automations" data-tab="automations">open</a></h2>
      <div class="mc-body"><div class="mc-meter"><div><b>${c.needs_you ?? 0}</b><span>need you</span></div><div><b>${c.failing ?? 0}</b><span>failing</span></div><div><b>${c.warn ?? 0}</b><span>warning</span></div><div><b>${c.ok ?? 0}</b><span>ok</span></div></div>
      ${stale.length ? `<div class="mc-hint" style="margin-top:.35rem">not reporting: ${esc(stale.join(", "))}</div>` : ""}
      ${b.stale ? `<div class="mc-hint">the board is unreachable: showing its last answer</div>` : ""}</div></div>`;
  }
  const PRIO_RANK = { interactive: 0, user: 1, background: 2 };
  function overview() {
    if (data.error && !data.loadedAt) return connectHelp();
    const ts = data.tasks;
    const running = ts.filter(t => ACTIVE.includes(t.state) && !(t.kind === "code-pr-sub" && t.parent_id != null));
    const waiting = ts.filter(t => WAITING.includes(t.state) && !(t.kind === "code-pr-sub" && t.parent_id != null))
      .sort((a, b) => (PRIO_RANK[a.priority] ?? 1) - (PRIO_RANK[b.priority] ?? 1) || (a.started - b.started) || (a.id - b.id));
    const paused = ts.filter(t => t.state === "paused");
    const qSummary = ["interactive", "user", "background"].map(c => {
      const grp = waiting.filter(t => t.priority === c);
      if (!grp.length) return "";
      const perU = {}; grp.forEach(t => { perU[t.owner || "?"] = (perU[t.owner || "?"] || 0) + 1; });
      return `${c}: ${Object.entries(perU).map(([u, n]) => `${esc(u)} (${n})`).join(", ")}`;
    }).filter(Boolean).join(" · ");
    const day = Date.now() / 1000 - 86400;
    const recent = ts.filter(t => TERMINAL.includes(t.state) && t.updated > day && t.parent_id == null).slice(0, 8);
    const d = data.workers?.daemon;
    const holds = interactiveHolds(data.workers?.gate);
    const runningBody = (holds.length || running.length)
      ? holds.map(h => holdRow(h)).join("") + running.map(t => taskRow(t)).join("")
      : `<div class="mc-empty">Nothing running.</div>`;
    const backoff = d && d.backoff_until > Date.now() / 1000;
    return `${backoff ? `<div class="mc-panel"><div class="mc-err">Strata looks down: agent-loopd is backing off until ${esc(clock(d.backoff_until))} (${d.backoff_failures} failures).</div></div>` : ""}
      <div class="mc-grid">
        <div class="mc-panel"><h2>Running <span class="c">${running.length + holds.length}</span></h2>${runningBody}</div>
        <div class="mc-panel"><h2>Queued <span class="c">${waiting.length}</span></h2>${qSummary ? `<div class="mc-hint" style="padding:.35rem .65rem 0">${qSummary}</div>` : ""}${list(waiting, "Queue is empty.")}</div>
        ${paused.length ? `<div class="mc-panel"><h2>Paused <span class="c">${paused.length}</span></h2>${list(paused, "")}</div>` : ""}
        <div class="mc-panel"><h2>Needs you <span class="c">${needsYou().length}</span></h2>${list(needsYou().slice(0, 6), "Nothing waiting on you.")}</div>
      </div>
      <div class="mc-grid">${boardPanel()}${gatePanel()}
        <div class="mc-panel"><h2>Finished, last 24 h</h2>${list(recent, "Nothing finished in the last day.")}</div>
        ${d && Object.keys(data.workers.locks || {}).length ? `<div class="mc-panel"><h2>Locks</h2><div class="mc-body mc-kv">${Object.entries(data.workers.locks).map(([k, v]) => `<span class="k">${esc(k)}</span><span>task #${esc(v.task_id ?? v)}</span>`).join("")}</div></div>` : ""}
      </div>`;
  }
  function askCards() {
    const groups = questionGroups(data.questions);
    if (!groups.length) return "";
    return `<div class="mc-panel" style="margin-bottom:.7rem"><h2>Questions <span class="c">${data.questions.length}</span><span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">the loop waits for your answer, then resumes where it asked</span></h2>
      ${groups.map(g => `<div class="mc-ask ${view.ask === g.task_id ? "hl" : ""}" id="mc-ask-${g.task_id}">
        <div><b>${esc(g.repo || "")} ${esc(g.todo_id || "")}</b> <a class="faint" href="#task/${esc(g.task_id)}" data-task="${esc(g.task_id)}">#${esc(g.task_id)}</a></div>
        ${g.questions.map(q => `<form data-form="answer" data-id="${g.task_id}" data-q="${esc(q.qid)}">
          <div><b>${esc(q.qid)}</b> <span class="faint">${esc(q.type)} · asked by ${esc(q.source || "the loop")}</span><div>${esc(q.text)}</div></div>
          ${(q.options || []).length ? `<div class="mc-acts">${q.options.map(o => `<label><input type="radio" name="pick" value="${esc(o)}"> ${esc(o)}</label>`).join("")}</div>` : ""}
          <textarea name="text" placeholder="${(q.options || []).length ? "or your own answer (wins over the pick)" : "your answer"}"></textarea>
          <div class="mc-acts"><button type="submit" class="primary">Answer ${esc(q.qid)}</button></div>
        </form>`).join("")}
      </div>`).join("")}
      <div class="mc-hint" style="padding:.4rem .65rem">An answered decision is added to the repo's CLAUDE.md (## Decisions) on the task's branch, so later todos see it.</div></div>`;
  }
  const dismissedTasks = () => data.tasks.filter(t => t.parent_id == null && isDismissed(t));
  function inboxRow(t, dismissedView) {
    const row = String(t.kind).startsWith("code-pr") ? taskRow(t).replace(`data-task="${esc(t.id)}"`, `data-review="${esc(t.id)}"`) : taskRow(t);
    const acts = dismissedView
      ? `<button data-restore="${esc(t.id)}" title="Back to Needs you">Restore</button><button class="danger" data-delete="${esc(t.id)}" title="Permanently delete this task and its run data">Delete…</button>`
      : `<input type="text" data-f="note:${esc(t.id)}" placeholder="note (optional)" maxlength="300" value="${esc(view.notes[t.id] || "")}"><button data-dismiss="${esc(t.id)}" title="Take it out of Needs you (Dismissed brings it back)">Dismiss</button>`;
    return `<div class="mc-irow">${dismissedView ? "" : `<label class="mc-sel"><input type="checkbox" data-sel="${esc(t.id)}" ${view.sel.has(t.id) ? "checked" : ""} aria-label="select #${esc(t.id)}"></label>`}<div class="mc-imain">${row}</div><div class="mc-iact">${acts}</div></div>`;
  }
  function boardInbox() {
    const needs = boardNeeds(data.board);
    if (!needs.length) return "";
    return `<div class="mc-panel" style="margin-bottom:.7rem"><h2>Automations <span class="c">${needs.length}</span><span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">failing and not acknowledged, or flagged by you</span></h2>
      ${needs.map(i => `<div class="mc-task" data-au-open="${esc(i.id)}"><div class="tt"><div class="t1">${auChip(i.state)}<span class="nm">${esc(i.name)}</span><span class="mc-pr">${esc(i.host)}</span></div>
        <div class="gl">${esc(topReason(i)?.text || (i.annotation?.flag ? "flagged by you" : ""))}</div></div><span class="rt">${i.last ? rel(i.last) : ""}</span></div>`).join("")}</div>`;
  }
  function inbox() {
    const items = needsYou().filter(t => !asking().has(t.id));
    const gone = dismissedTasks();
    view.sel = new Set([...view.sel].filter(id => items.some(t => t.id === id)));
    const toggle = `<span class="mc-seg"><button data-dview="0" class="${view.dismissed ? "" : "on"}">Needs you ${items.length}</button><button data-dview="1" class="${view.dismissed ? "on" : ""}">Dismissed ${gone.length}</button></span>`;
    if (view.dismissed) {
      return `<div class="mc-panel"><h2>Dismissed <span class="c">${gone.length}</span>${toggle}</h2>
        ${gone.length ? gone.map(t => inboxRow(t, true)).join("") : `<div class="mc-empty">Nothing dismissed.</div>`}
        <div class="mc-hint" style="padding:.4rem .65rem"><b>Restore</b> puts a task back in Needs you. <b>Delete…</b> erases it for good (rows and run folder; the git branch and PR stay).</div></div>`;
    }
    const n = view.sel.size, stale = staleIds(items, view.staleDays, Date.now() / 1000).length;
    const bulk = items.length ? `<div class="mc-bar">
        <label class="faint" style="display:inline-flex;gap:.3rem;align-items:center"><input type="checkbox" data-selall ${n && n === items.length ? "checked" : ""}> all</label>
        <button data-bulk="selected" ${n ? "" : "disabled"}>Dismiss selected${n ? ` (${n})` : ""}</button>
        <span class="faint">or select those untouched for</span><input type="text" inputmode="numeric" data-f="stale" value="${view.staleDays}" style="width:4.5rem"><span class="faint">days or more</span>
        <button data-bulk="stale" ${stale ? "" : "disabled"}>Select ${stale} old</button></div>` : "";
    return askCards() + boardInbox() + `<div class="mc-panel"><h2>Needs you <span class="c">${items.length}</span>${toggle}</h2>${bulk}
      ${items.length ? items.map(t => inboxRow(t, false)).join("") : `<div class="mc-empty">Nothing waiting on you.</div>`}
      <div class="mc-hint" style="padding:.4rem .65rem">Escalated runs and runs that failed this week. <b>Dismiss</b> clears an entry from here (reversible under Dismissed); open one to read the order, diff, checks and review, then Approve &amp; PR, Steer, Re-plan, Retry or Dismiss.</div></div>`;
  }
  function copyBtn(text) { return `<button data-au-copy="${esc(text)}" title="Copy">copy</button>`; }
  function automationsView() {
    if (view.autoId != null) return automationDetail();
    const b = data.board;
    if (!b) return data.boardError ? `<div class="mc-panel"><div class="mc-err">Automation board: ${esc(data.boardError.message)}</div></div>` : `<div class="mc-empty">Loading the board…</div>`;
    const c = b.counts || {}, f = view.auFilter;
    const tile = (st, n, label) => `<button data-au-filter="${st}" class="${f.state === st ? "on" : ""}"><b>${n ?? 0}</b> ${label}</button>`;
    const hosts = Object.entries(b.hosts || {});
    const rows = boardFilter(b.items, f);
    return `<div class="mc-panel"><div class="mc-bar">${tile("needs", c.needs_you, "need you")}${tile("bad", c.failing, "failing")}${tile("warn", c.warn, "warning")}${tile("ok", c.ok, "ok")}${tile("quiet", (c.acked || 0) + (c.snoozed || 0), "acknowledged/snoozed")}
        <span class="faint">${c.missed_24h ?? 0} missed runs in 24 h</span>${b.stale ? `<span class="mc-err">board unreachable: last answer shown</span>` : ""}</div>
      <div class="mc-bar"><input type="search" data-auf="q" placeholder="Filter: name, host, group, problem" value="${esc(f.q)}">
        <select data-auf="host"><option value="">every host</option>${hosts.map(([h]) => `<option ${f.host === h ? "selected" : ""}>${esc(h)}</option>`).join("")}</select>
        ${f.state || f.q || f.host ? `<button data-au-filter="">clear</button>` : ""}
        <span class="faint">${rows.length} of ${(b.items || []).length}</span>
        <span class="faint" style="margin-left:auto">${hosts.map(([h, i]) => `${auDot(i.stale ? "warn" : "ok")}${esc(h)}`).join(" ")}</span></div>
      ${rows.length ? rows.map(i => {
        const r = topReason(i);
        return `<div class="mc-task" data-au-open="${esc(i.id)}"><div class="tt"><div class="t1">${auChip(i.state)}<span class="nm">${esc(i.name)}</span><span class="mc-pr">${esc(i.host)}</span>${i.annotation?.star ? `<span title="starred">★</span>` : ""}${i.annotation?.flag ? `<span class="mc-pr">flagged</span>` : ""}${["acked", "snoozed"].includes(i.attention) ? `<span class="mc-pr">${esc(i.attention)}</span>` : ""}</div>
          <div class="gl">${esc(i.schedule_text || "")}${r ? ` · ${esc(r.text)}` : ""}</div></div><span class="rt" title="${esc(clock(i.last))}">${i.last ? rel(i.last) : "—"}</span></div>`;
      }).join("") : `<div class="mc-empty">${(b.items || []).length ? "Nothing matches." : "The board has no automations."}</div>`}</div>`;
  }
  function automationDetail() {
    const i = data.board?.items?.find(x => x.id === view.autoId);
    const back = `<div class="mc-back"><button data-tab="automations">← Automations</button></div>`;
    if (!i) return back + `<div class="mc-panel"><div class="mc-empty">${data.board ? `No automation "${esc(view.autoId)}".` : "Loading the board…"}</div></div>`;
    const a = i.annotation || {}, runs = i.history?.runs || [], changes = i.history?.changes || [];
    const quiet = ["acked", "snoozed"].includes(i.attention);
    const problem = (i.reasons || []).some(r => ["needs", "bad"].includes(r.level));
    return back + `<div class="mc-panel"><h2>${esc(i.name)} ${auChip(i.state)}${quiet ? ` <span class="faint">${esc(i.attention)}</span>` : ""}</h2><div class="mc-body">
      <div class="mc-kv"><span class="k">Host</span><span>${esc(i.host)}${i.host_stale ? ` <span class="faint">(not reporting)</span>` : ""}</span>
        <span class="k">Schedule</span><span>${esc(i.schedule_text || "—")}</span>
        <span class="k">Last run</span><span>${i.last ? `${esc(clock(i.last))} (${rel(i.last)})` : "—"} ${i.result ? esc(i.result) : ""}${i.duration != null ? ` · took ${dur(i.duration)}` : ""}</span>
        <span class="k">Next run</span><span>${i.next ? `${esc(clock(i.next))} (${rel(i.next)})` : "—"}</span>
        <span class="k">Group</span><span>${esc(i.group || "—")}</span></div>
      <p>${esc(i.what || "")}</p>
      <div class="mc-sec">Checks</div>
      ${(i.reasons || []).length ? i.reasons.map(r => `<div style="margin-bottom:.3rem">${esc(r.level)}: ${esc(r.text)}${r.action ? `<div class="mc-acts"><code>${esc(r.action)}</code>${copyBtn(r.action)}</div>` : ""}</div>`).join("") : `<div>all checks pass</div>`}
      ${problem || quiet ? `<div class="mc-acts" style="margin-top:.5rem"><span class="faint">Acknowledge</span>${[1, 7, 30].map(d => `<button data-au-ack="${esc(i.id)}" data-days="${d}">${d} d</button>`).join("")}${a.ack ? `<button data-au-ack="${esc(i.id)}" data-days="0">clear</button><span class="faint">until ${esc(clock(a.ack.until))}${a.ack.fp !== i.fp ? " (problem changed since)" : ""}</span>` : ""}</div>
        <div class="mc-acts"><span class="faint">Snooze</span>${[[4, "4 h"], [24, "1 d"], [72, "3 d"]].map(([h, l]) => `<button data-au-snooze="${esc(i.id)}" data-hours="${h}">${l}</button>`).join("")}${a.snooze_until ? `<button data-au-snooze="${esc(i.id)}" data-hours="0">clear</button><span class="faint">until ${esc(clock(a.snooze_until))}</span>` : ""}</div>
        <div class="mc-hint">Acknowledge hides it from Needs you until it expires or the problem changes; snooze hides it for a fixed time.</div>` : ""}
      <div class="mc-acts" style="margin-top:.5rem"><button data-au-flag="${esc(i.id)}" data-v="${a.flag ? 0 : 1}">${a.flag ? "Unflag" : "⚑ Flag: needs me"}</button><button data-au-star="${esc(i.id)}" data-v="${a.star ? 0 : 1}">${a.star ? "★ Unstar" : "☆ Star"}</button></div>
      <form data-form="au-note" data-id="${esc(i.id)}"><textarea name="note" placeholder="Note: what to do, what you tried, why it's flagged …">${esc(a.note || "")}</textarea>
        <div class="mc-acts"><button type="submit">Save note</button>${a.updated ? `<span class="faint">edited ${rel(a.updated)}</span>` : ""}</div></form>
      <div class="mc-sec">Run by hand</div>
      ${(i.manual || []).map(m => `<div class="mc-acts"><code>${esc(m)}</code>${copyBtn(m)}</div>`).join("") || `<div class="faint">—</div>`}
      ${i.logs ? `<div class="mc-sec">Logs</div><div class="mc-acts"><code>${esc(i.logs)}</code>${copyBtn(i.logs)}</div>` : ""}
      ${(i.log || []).length ? `<pre>${esc(i.log.join("\n"))}</pre>` : ""}
      ${runs.length ? `<div class="mc-sec">Recent runs</div>${runs.slice(0, 12).map(r => `<div class="faint">${esc(clock(r.t))} · ${rel(r.t)} · ${esc(r.result || "?")}${r.duration != null ? ` · ${dur(r.duration)}` : ""}</div>`).join("")}` : ""}
      ${changes.length ? `<div class="mc-sec">Status changes</div>${changes.slice(-8).reverse().map(c => `<div class="faint">${esc(clock(c.t))} · ${esc(c.from || "—")} → ${esc(c.to)}${c.text ? ` · ${esc(c.text)}` : ""}</div>`).join("")}` : ""}
      ${i.config ? `<div class="mc-sec">Config</div><div class="faint">${esc(i.config)}</div>` : ""}</div></div>`;
  }
  function tasksView() {
    const f = view.filter, q = f.q.trim().toLowerCase();
    const kinds = [...new Set(data.tasks.map(t => t.kind))].sort();
    let rows = data.tasks.filter(t => (!f.state || (f.state === "active" ? ACTIVE.includes(t.state) || WAITING.includes(t.state) : t.state === f.state))
      && (!f.kind || t.kind === f.kind)
      && (!q || [taskLabel(t), taskGoal(t), t.note, t.kind, t.state, "#" + t.id].join(" ").toLowerCase().includes(q)));
    const ids = new Set(rows.map(t => t.id));
    const top = rows.filter(t => t.parent_id == null || !ids.has(t.parent_id));
    const kids = id => rows.filter(t => t.parent_id === id);
    const tree = top.map(t => taskRow(t) + kids(t.id).map(c => taskRow(c, true)).join("")).join("");
    return `<div class="mc-panel"><div class="mc-bar">
        <input type="search" data-f="q" placeholder="Filter: repo, todo, goal, note, #id" value="${esc(f.q)}">
        <select data-f="state"><option value="">every state</option><option value="active" ${f.state === "active" ? "selected" : ""}>running or queued</option>
          ${["paused", "escalated", "failed", "pr", "done", "cancelled"].map(s => `<option ${f.state === s ? "selected" : ""} value="${s}">${esc(STATE_WORD[s] || s)}</option>`).join("")}</select>
        <select data-f="kind"><option value="">every kind</option>${kinds.map(k => `<option ${f.kind === k ? "selected" : ""}>${esc(k)}</option>`).join("")}</select>
        <span class="faint">${rows.length} of ${data.tasks.length}</span></div>
      ${tree || `<div class="mc-empty">Nothing matches.</div>`}</div>`;
  }
  function detailView() {
    if (!detail) return `<div class="mc-empty">Loading task #${view.task}…</div>`;
    if (detail.error) return `<div class="mc-panel"><div class="mc-err">Task #${view.task}: ${esc(detail.error.message)}</div></div>`;
    const t = detail.task, inp = t.input || {}, order = inp.order, tel = detail.telemetry;
    const { stages, tokensIn: evIn, tokensOut: evOut } = stageInfo(t, detail.events);
    const tokensIn = tel?.tokens?.prompt || evIn, tokensOut = tel?.tokens?.completion || evOut;
    const cacheRate = tel?.telemetry?.cache_hit_rate;
    const stageTel = Object.entries(tel?.stages || {});
    const acts = allowedActions(t);
    const total = (TERMINAL.includes(t.state) ? t.updated : Date.now() / 1000) - (t.started || t.updated);
    const prUrl = (detail.results || []).map(r => r.data?.pr_url).find(u => /^https:\/\//.test(u || "")) || (t.state === "pr" && /^https:\/\//.test(t.note || "") ? t.note : null);
    return `<div class="mc-back"><button data-tab="${view.tab === "inbox" ? "inbox" : "tasks"}">← back</button></div>
      <div class="mc-panel"><h2>${stateChip(t.state)} <span class="c" style="text-transform:none;letter-spacing:0;font-size:.9rem">${esc(taskLabel(t))}</span><span class="faint">#${t.id}</span></h2>
      <div class="mc-body">
        ${taskGoal(t) ? `<p style="margin:.1rem 0 .4rem;color:var(--head)">${esc(taskGoal(t))}</p>` : ""}
        ${t.note ? `<p style="margin:.2rem 0" class="${t.state === "escalated" ? "" : "muted"}">${t.state === "escalated" ? "⚑ " : ""}${esc(t.note)}</p>` : ""}
        ${prUrl ? `<p style="margin:.2rem 0"><a href="${esc(prUrl)}" target="_blank" rel="noopener">${esc(prUrl)}</a></p>` : ""}
        <div class="mc-steps">${stages.map(s => `<div class="mc-step ${s.state}">${esc(s.stage === "pr" ? "PR / done" : s.stage)}<span class="d">${s.secs != null ? dur(s.secs) : ""}</span></div>`).join("")}</div>
        <div class="mc-acts" style="margin:.4rem 0">
          ${acts.map(a => `<button data-action="${esc(a)}" data-id="${esc(t.id)}" class="${a === "cancel" ? "danger" : ""}">${a[0].toUpperCase() + a.slice(1)}</button>`).join("")}
          ${!TERMINAL.includes(t.state) ? `<label class="faint" style="display:inline-flex;align-items:center;gap:.3rem">priority <select data-prio="${esc(t.id)}">${["interactive", "user", "background"].map(p => `<option ${t.priority === p ? "selected" : ""}>${p}</option>`).join("")}</select></label>` : ""}
          ${["escalated", "failed"].includes(t.state) && String(t.kind).startsWith("code-pr") ? `<button class="primary" data-review="${t.id}">Review &amp; decide…</button>` : ""}
          ${["escalated", "failed"].includes(t.state) && t.parent_id == null && !t.worker_id ? `<button data-dismiss="${t.id}" title="Take it out of Needs you">Dismiss</button>` : ""}
          ${isDismissed(t) ? `<button data-restore="${t.id}">Restore</button>` : ""}
          ${TERMINAL.includes(t.state) && t.parent_id == null && !t.worker_id ? `<button class="danger" data-delete="${t.id}" title="Permanently delete this task and its run data (the git branch and PR stay)">Delete…</button>` : ""}
        </div>
        <div class="mc-kv">
          <span class="k">Kind</span><span>${esc(t.kind)} · priority ${esc(t.priority)} · owner ${esc(t.owner)}</span>
          <span class="k">Started</span><span>${esc(clock(t.started))} (${rel(t.started)})${total > 0 ? ` · ${TERMINAL.includes(t.state) ? "took" : "running"} ${dur(total)}` : ""}</span>
          <span class="k">Updated</span><span>${esc(clock(t.updated))} (${rel(t.updated)})</span>
          <span class="k">Rounds</span><span>${t.rounds ?? 0}${t.attempts ? ` · attempts ${t.attempts}` : ""}${tokensIn ? ` · tokens ${tokensIn.toLocaleString()} in / ${tokensOut.toLocaleString()} out` : ""}${cacheRate ? ` · cache ${Math.round(cacheRate * 100)}%` : ""}</span>
          ${t.worker_id ? `<span class="k">Worker</span><span>${esc(t.worker_id)}</span>` : ""}
          ${t.parent_id ? `<span class="k">Parent</span><span><a href="#task/${esc(t.parent_id)}" data-task="${esc(t.parent_id)}">#${esc(t.parent_id)}</a></span>` : ""}
          ${(t.depends_on || []).length ? `<span class="k">Waits for</span><span>${t.depends_on.map(d => `<a href="#task/${esc(d)}" data-task="${esc(d)}">#${esc(d)}</a>`).join(" ")}</span>` : ""}
          ${(t.resources || []).length ? `<span class="k">Locks</span><span>${t.resources.map(esc).join(", ")}</span>` : ""}
        </div>
        ${stageTel.length ? `<div class="mc-sec">Stage telemetry</div><table class="mc-files"><thead><tr><th>stage</th><th>time</th><th>calls</th><th>tokens (in / out)</th><th>cache hit</th><th>tools</th></tr></thead><tbody>${stageTel.map(([st, v]) => `<tr><td><code>${esc(st)}</code></td><td>${dur(v.seconds)}</td><td>${v.calls}</td><td>${(v.prompt_tokens || 0).toLocaleString()} / ${(v.completion_tokens || 0).toLocaleString()}</td><td>${v.prompt_tokens ? `${Math.round((v.cache_hit_rate || 0) * 100)}% (${(v.cache_read_tokens || 0).toLocaleString()})` : "—"}</td><td>${v.tool_calls || "—"}</td></tr>`).join("")}</tbody></table>` : ""}
        ${detail.children.length ? `<div class="mc-sec">Children (${detail.children.length})</div><div class="mc-panel">${detail.children.map(c => taskRow(c)).join("")}</div>` : ""}
        <div class="mc-sec">Events ${TERMINAL.includes(t.state) ? "" : `<span class="mc-dot a" title="live"></span>`}</div>
        ${detail.events.length ? `<div class="mc-ev">${detail.events.map(e => `<span class="t" title="${esc(clock(e.t))}">${esc(clock(e.t))}</span><span>${stateChip(e.to_state)}</span><span class="n">${esc(e.note || "")}${e.actor ? ` <span class="faint">(${esc(e.actor)})</span>` : ""}</span>`).join("")}</div>` : `<div class="faint">No events yet.</div>`}
        ${order ? `<div class="mc-sec">Order</div>
          ${(order.files || []).length ? `<div class="mc-kv">${order.files.map(f => `<span class="k"><code>${esc(f.change)}</code></span><span><code>${esc(f.path)}</code> <span class="muted">${esc(f.why || "")}</span></span>`).join("")}</div>` : ""}
          ${(order.steps || []).length ? `<ol style="margin:.4rem 0;padding-left:1.2rem">${order.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}` : ""}
        ${(detail.results || []).length ? `<div class="mc-sec">Results</div>${detail.results.map(r => `<div class="mc-hint">${esc(r.kind)} · ${esc(clock(r.created))}</div><pre>${esc(JSON.stringify(r.data, null, 2))}</pre>`).join("")}` : ""}
        <details style="margin-top:.6rem"><summary class="muted" style="cursor:pointer">Raw input</summary><pre>${esc(JSON.stringify(inp, null, 2))}</pre></details>
      </div></div>`;
  }
  function diffFiles(text) {
    const files = [];
    let cur = null;
    for (const line of (text || "").split("\n")) {
      if (line.startsWith("diff --git ")) { cur = { path: line.replace(/^diff --git a\/(.*) b\/.*$/, "$1"), lines: [] }; files.push(cur); continue; }
      if (cur && !/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename )/.test(line)) cur.lines.push(line);
    }
    return files;
  }
  function diffHtml(doc) {
    const files = diffFiles(doc.diff), stat = Object.fromEntries((doc.diffstat || []).map(f => [f.path, f]));
    if (!files.length) return `<div class="mc-empty">${doc.has_tree ? "No changes against " + esc(doc.base) + "." : "The branch clone is gone; no diff to show."}</div>`;
    const MAX = 1500;
    return files.map((f, i) => {
      const st = stat[f.path] || {};
      const body = f.lines.slice(0, MAX).map(l => `<div class="${l.startsWith("@@") ? "h" : l.startsWith("+") ? "a" : l.startsWith("-") ? "r" : ""}">${esc(l) || " "}</div>`).join("");
      return `<details class="mc-df" ${i < 6 && f.lines.length < 400 ? "open" : ""}><summary><span style="flex:1">${esc(f.path)}</span>
        <span class="mc-add">+${st.added ?? "?"}</span><span class="mc-del">−${st.removed ?? "?"}</span></summary>
        <div class="mc-dl">${body}${f.lines.length > MAX ? `<div class="h">… ${f.lines.length - MAX} more lines</div>` : ""}</div></details>`;
    }).join("") + (doc.diff_truncated ? `<div class="mc-hint">Diff cut at 400 kB; read the rest in the branch clone.</div>` : "");
  }
  function orderHtml(doc) {
    const o = doc.order;
    if (!o) return doc.needs_docs ? `<div class="mc-why"><b>The planner asked for docs before planning:</b> ${esc(doc.needs_docs.ask || "")}<br>${(doc.needs_docs.missing || []).map(esc).join(", ")}</div>` : `<div class="faint">No order yet.</div>`;
    const changed = new Set((doc.diffstat || []).map(f => f.path)), planned = new Set((o.files || []).map(f => f.path));
    const rows = (o.files || []).map(f => `<tr><td><code>${esc(f.change)}</code></td><td><code>${esc(f.path)}</code>${changed.has(f.path) ? "" : ` <span class="miss">(not touched)</span>`}<div class="muted">${esc(f.why || "")}</div></td></tr>`)
      .concat([...changed].filter(p => !planned.has(p)).map(p => `<tr><td class="out">extra</td><td class="out"><code>${esc(p)}</code> changed but not in the order</td></tr>`));
    return `<p style="margin:.1rem 0 .4rem;color:var(--head)">${esc(o.goal)}</p>
      ${doc.chain ? `<div class="mc-hint">Split todo: sub-order ${doc.chain.active + 1} of ${doc.chain.total}${doc.chain.active + 1 < doc.chain.total ? ` (approving starts sub-order ${doc.chain.active + 2})` : ""}</div>` : ""}
      <table class="mc-files">${rows.join("")}</table>
      ${o.risk ? `<div class="mc-hint" style="margin-top:.3rem">risk ${esc(o.risk.level)}${o.risk.why ? ": " + esc(o.risk.why) : ""} · max ${esc(o.max_diff_lines)} diff lines</div>` : ""}
      ${(o.steps || []).length ? `<details style="margin-top:.35rem"><summary class="muted" style="cursor:pointer">Steps (${o.steps.length})</summary><ol style="margin:.3rem 0;padding-left:1.2rem">${o.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol></details>` : ""}
      ${(o.acceptance || []).length ? `<details><summary class="muted" style="cursor:pointer">Acceptance (${o.acceptance.length})</summary><ul style="margin:.3rem 0;padding-left:1.2rem">${o.acceptance.map(x => `<li>${esc(typeof x === "string" ? x : JSON.stringify(x))}</li>`).join("")}</ul></details>` : ""}`;
  }
  function checkHtml(c) {
    if (!c) return `<div class="faint">CHECK hasn't run for this attempt.</div>`;
    return `${(c.escalate || []).map(x => `<div class="mc-why bad">${esc(x)}</div>`).join("")}
      ${(c.checks || []).map(x => `<div><span class="${x.ok ? "mc-ok" : "mc-no"}">${x.ok ? "✓" : "✖"}</span> <b>${esc(x.name)}</b> <span class="muted">${esc(x.detail || "")}</span></div>`).join("")}
      ${(c.warnings || []).map(x => `<div class="t-warn" style="color:var(--warn)">▲ ${esc(x)}</div>`).join("")}`;
  }
  function reviewHtml(r, audit) {
    if (!r) return `<div class="faint">No review for this attempt${audit ? "" : " (it stopped before REVIEW, or the reviewer's answer was unusable)"}.</div>`;
    const notes = (r.notes || []).map(n => `<div class="mc-note"><code>${esc(n.file)}${n.line ? ":" + esc(n.line) : ""}</code> ${esc(n.problem)}<div class="muted">→ ${esc(n.change)}</div></div>`).join("");
    const claims = (r.verified_claims || []).map(c => `<div class="mc-note"><span class="mc-sev ${esc(c.severity || "")}">${esc(c.severity || "")}</span><b>${esc(c.id)}</b> ${esc(c.status)} <span class="muted">${esc(c.reason || "")}</span></div>`).join("");
    const gaps = (r.coverage || []).filter(c => !c.delivered_by || c.delivered_by === "none");
    const defects = (audit?.defects || []).map(d => `<div class="mc-note"><span class="mc-sev ${esc(d.severity)}">${esc(d.severity)}</span><b>${esc(d.id)}</b> <code>${esc(d.file)}${d.line ? ":" + esc(d.line) : ""}</code> ${esc(d.claim)}</div>`).join("");
    const open = (r.open_items || []).map(x => `<li class="muted"><b>${esc(x.type)}</b> ${esc(x.text)}${x.at ? ` <code>${esc(x.at)}</code>` : ""}${x.checked ? ` <span class="mc-ok">✓ ${esc(x.checked)}</span>` : ""}${x.note ? ` <span class="faint">${esc(x.note)}</span>` : ""}</li>`).join("");
    return `<div><b style="color:var(--head)">${esc(r.verdict)}</b> · code score ${codeScore(r).toFixed(2)} · ${esc(r.reviewer || "")} · round ${esc(r.round ?? "")}</div>
      ${r.checks ? `<p class="muted" style="margin:.25rem 0">${esc(r.checks)}</p>` : ""}
      ${notes ? `<div class="mc-sec">Requested changes</div>${notes}` : ""}
      ${claims ? `<div class="mc-sec">Verified claims</div>${claims}` : ""}
      ${gaps.length ? `<div class="mc-sec">Todo parts not delivered</div>${gaps.map(g => `<div class="mc-note">${esc(g.part)}</div>`).join("")}` : ""}
      ${(r.not_checked || []).length ? `<div class="mc-sec">Not checked</div><ul style="margin:.2rem 0;padding-left:1.2rem">${r.not_checked.map(x => `<li class="muted">${esc(x)}</li>`).join("")}</ul>` : ""}
      ${open ? `<div class="mc-sec">Open items (not held against the code)</div><ul style="margin:.2rem 0;padding-left:1.2rem">${open}</ul>` : ""}
      ${defects ? `<details style="margin-top:.4rem"><summary class="muted" style="cursor:pointer">Pass 1 audit: ${audit.defects.length} defect claim(s)</summary>${defects}</details>` : ""}`;
  }
  const ACTION_INFO = {
    rereview: ["Re-review", "", "Review the branch as it stands again from the start of the review ladder (Qwen review, then DeepSeek as needed)."],
    approve: ["Approve & PR", "primary", "Accept this commit as it is: the loop opens the PR (or starts the next sub-order of a split todo)."],
    steer: ["Steer & re-run", "", "Your note goes to the coding agent ahead of the review notes; one more fix round, then review again."],
    replan: ["Re-plan", "", "Start over from the todo with your note; the current branch is kept as agent-loop-backup/…, then reset."],
    retry: ["Retry", "", "Run the failed stage again (REVIEW asks the reviewer afresh)."],
    dismiss: ["Dismiss", "danger", "Close it without a PR; the branch clone stays for reference."],
  };
  const actionInfo = a => ACTION_INFO[a] || [a, "", ""];
  function reviewView() {
    if (!rv) return `<div class="mc-empty">Loading review #${view.review}…</div>`;
    if (rv.error && !rv.task) return `<div class="mc-panel"><div class="mc-err">Review #${view.review}: ${esc(rv.error.message || rv.error)}</div></div>`;
    const t = rv.task;
    const why = t.note || "";
    return `<div class="mc-back"><button data-tab="inbox">← Needs you</button></div>
      <div class="mc-panel" style="margin-bottom:.7rem"><h2>${stateChip(t.state)} <span class="c" style="text-transform:none;letter-spacing:0;font-size:.9rem">${esc(taskLabel(t))}</span>
        <a class="faint" href="#task/${esc(t.id)}" data-task="${esc(t.id)}" style="text-transform:none;letter-spacing:0">#${esc(t.id)} details</a></h2>
        <div class="mc-body">
          ${why ? `<div class="mc-why ${t.state === "failed" ? "bad" : ""}">${esc(why)}</div>` : ""}
          ${rv.error ? `<div class="mc-err" style="padding:0">${esc(rv.error)}</div>` : ""}
          <div class="mc-hint">${rv.branch ? `branch <code>${esc(rv.branch)}</code> · ${(rv.commits || []).length} commit(s) on ${esc(rv.base)} · ` : ""}clone <code>${esc(rv.tree || "—")}</code></div>
        </div></div>
      <div class="mc-rv">
        <div style="display:flex;flex-direction:column;gap:.7rem">
          <form class="mc-actbar" data-form="review" data-id="${esc(t.id)}">
            ${rv.actions.length ? `<textarea name="note" placeholder="Note: what to change (required for Steer), why you approve/dismiss, or what the new plan should do"></textarea>
              <div class="mc-acts">${rv.actions.map(a => `<button type="submit" name="action" value="${esc(a)}" class="${esc(actionInfo(a)[1])}" title="${esc(actionInfo(a)[2])}">${esc(actionInfo(a)[0])}</button>`).join("")}</div>
              <div class="mc-hint">${rv.actions.map(a => `<b>${esc(actionInfo(a)[0])}</b>: ${esc(actionInfo(a)[2])}`).join("<br>")}</div>`
              : `<div class="muted">No actions: this run is ${esc(t.state)}${t.worker_id ? " and running" : ""}.</div>`}
          </form>
          <div class="mc-panel"><h2>Order</h2><div class="mc-body">${orderHtml(rv)}</div></div>
          <div class="mc-panel"><h2>Check</h2><div class="mc-body">${checkHtml(rv.check)}</div></div>
          <div class="mc-panel"><h2>Review</h2><div class="mc-body">${reviewHtml(rv.review, rv.audit)}</div></div>
          ${(rv.steers || []).length || rv.feedback ? `<div class="mc-panel"><h2>History</h2><div class="mc-body">
            ${(rv.steers || []).map(x => `<div class="mc-note"><b>${esc(x.kind)}</b> by ${esc(x.by)} · ${esc(clock(x.t))}<div>${esc(x.note || "(no note)")}</div>${x.backup ? `<div class="mc-hint">old attempt: <code>${esc(x.backup)}</code></div>` : ""}</div>`).join("")}
            ${rv.feedback ? `<div class="mc-sec">Feedback the agent gets next round</div><pre>${esc(rv.feedback)}</pre>` : ""}</div></div>` : ""}
          ${rv.todo_text ? `<div class="mc-panel"><h2>Todo</h2><div class="mc-body"><pre>${esc(rv.todo_text)}</pre></div></div>` : ""}
        </div>
        <div class="mc-panel"><h2>Diff <span class="c">${(rv.diffstat || []).length} file(s)</span><span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">${(rv.diffstat || []).reduce((a, f) => a + (f.added || 0), 0)} added, ${(rv.diffstat || []).reduce((a, f) => a + (f.removed || 0), 0)} removed</span></h2>
          <div class="mc-body">${(rv.commits || []).length ? `<div class="mc-hint">${rv.commits.map(esc).join("<br>")}</div>` : ""}${diffHtml(rv)}</div></div>
      </div>`;
  }

  function submitView() {
    const repos = Object.keys(data.repos);
    const kind = view.submitKind || "code-pr";
    return `<div class="mc-panel"><h2>Submit a task</h2><div class="mc-body"><form class="mc-form" data-form="submit">
      <label>Kind</label><select name="kind">${KINDS.map(k => `<option ${k === kind ? "selected" : ""}>${k}</option>`).join("")}</select>
      ${kind === "code-pr" ? `
        <label>Repo</label><select name="repo" required>${repos.length ? repos.map(r => `<option>${esc(r)}</option>`).join("") : `<option value="">loading…</option>`}</select>
        <label>Todo id</label><input name="todo_id" required placeholder="r0029, at0001 …" pattern="[A-Za-z]{1,4}\\d{2,6}">
        <span></span><span class="mc-hint">Runs plan → code → check → review on that todo; escalations land in Needs you, approvals open a PR.</span>`
      : kind === "research" ? `<span></span><span class="mc-hint">Runs the next queued deep dive (deep_dive.py on latitude). Optional note:</span>
        <label>Note</label><input name="note" placeholder="what this run is for">`
      : kind === "brief" ? `<span></span><span class="mc-hint">Runs the morning brief now (rss_brief.py on latitude).</span>`
      : kind === "homelab" ? `<span></span><span class="mc-hint">Weekly alert triage now (homelab triage on pc): verdicts, CHECK and a PR. Strata waits for the gate's slot; claude uses the cloud.</span>
        <label>Agent</label><select name="agent"><option>strata</option><option>claude</option></select>
        <label>PR</label><select name="pr"><option value="yes">open a PR, flag the board</option><option value="no">agent + CHECK only (--no-pr)</option></select>`
      : `<label class="full">Input (JSON)</label><textarea class="full" name="input">{\n  "goal": ""\n}</textarea>`}
      <label>Priority</label><select name="priority"><option>user</option><option>background</option><option>interactive</option></select>
      <span></span><span class="mc-acts"><button class="primary" type="submit">Submit</button></span>
    </form></div></div>`;
  }
  function connectHelp() {
    return `<div class="mc-panel"><h2>Connect</h2><div class="mc-body">
      ${data.error ? `<div class="mc-err" style="padding:0 0 .4rem">${esc(data.error.message)}</div>` : ""}
      ${proxied ? `<p>The Odysseus proxy couldn't reach agent-loopd. Check <code>AGENT_LOOP_URL</code> / <code>AGENT_LOOP_API_KEY</code> in Odysseus's env.</p>`
        : `<p>Enter the agent-loopd URL and your API key (mint one with <code>agent-loop keygen &lt;user&gt;</code> on pc).</p>${settingsForm()}`}
    </div></div>`;
  }
  function settingsForm() {
    return `<form class="mc-form" data-form="settings">
      <label>API URL</label><input name="apiBase" value="${esc(cfg.apiBase)}" placeholder="same origin (blank) or http://100.96.143.85:8095">
      <label>API key</label><input name="key" type="password" value="${esc(cfg.key)}" autocomplete="off">
      <span></span><span class="mc-hint">Stored only in this browser (localStorage).</span>
      <span></span><span class="mc-acts"><button class="primary" type="submit">Save &amp; connect</button></span></form>`;
  }
  async function loadPodcastSources() {
    try {
      const r = await api("/api/v1/podcasts/sources?limit=100");
      data.podSources = r.sources || [];
    } catch { data.podSources = []; }
    if (view.podModal) render();
  }
  async function loadPodcastDetail(id) {
    try {
      const r = await api(`/api/v1/podcasts/${id}`);
      podDetail = r.episode;
    } catch (e) { podDetail = { error: e.message, task_id: id }; }
    if (view.tab === "podcasts") render();
  }
  function savePlayerProgress(ep, pos, spd) {
    if (!ep || !ep.task_id) return;
    api(`/api/v1/podcasts/${ep.task_id}/progress`, { method: "POST", body: JSON.stringify({ position_s: pos, speed: spd }) }).catch(() => {});
  }
  function mountPlayer(ep, seekTo = null) {
    if (!ep || !ep.ready) return;
    const same = player.episode && player.episode.task_id === ep.task_id;
    player.episode = ep;
    if (!same) {
      const initSpeed = clampSpeed(ep.progress?.speed || player.speed);
      player.speed = initSpeed;
      store.set("podSpeed", initSpeed);
      const src = podcastAudioUrl(cfg.apiBase, ep.task_id, proxied ? "" : cfg.key);
      const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
      playerHost.innerHTML = `<div class="mc-player">
        <div style="min-width:160px;max-width:260px"><div style="font-weight:600;color:var(--head);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ep.title)}</div>
          <div class="faint" style="font-size:.75rem">${formatClock(ep.duration_s)} · ${(ep.chapters || []).length} chapters</div></div>
        <div class="mc-acts"><button data-pod-skip="-15">-15s</button><button data-pod-skip="30">+30s</button></div>
        <audio controls preload="metadata" src="${esc(src)}"></audio>
        <div class="mc-speed">
          <button data-pod-speed-step="-0.1" title="Slower">-0.1×</button>
          ${speeds.map(s => `<button data-pod-speed="${s}" class="${Math.abs(s - initSpeed) < 0.01 ? "on" : ""}">${s}×</button>`).join("")}
          <button data-pod-speed-step="0.1" title="Faster">+0.1×</button>
          <span class="mc-chip" data-pod-speed-label>${initSpeed}×</span>
        </div>
        <a href="${esc(src)}" download style="font-size:.78rem">Download</a>
        <button data-pod-close-player title="Close player">✕</button>
      </div>`;
      const audio = playerHost.querySelector("audio");
      const applySpeed = spd => {
        const next = clampSpeed(spd);
        player.speed = next;
        store.set("podSpeed", next);
        audio.playbackRate = next;
        audio.preservesPitch = true;
        audio.mozPreservesPitch = true;
        audio.webkitPreservesPitch = true;
        const lbl = playerHost.querySelector("[data-pod-speed-label]");
        if (lbl) lbl.textContent = `${next}×`;
        playerHost.querySelectorAll("[data-pod-speed]").forEach(b => b.classList.toggle("on", Math.abs(+b.dataset.podSpeed - next) < 0.01));
      };
      audio.addEventListener("loadedmetadata", () => {
        applySpeed(player.speed);
        const startPos = seekTo != null ? seekTo : Number(ep.progress?.position_s || 0);
        if (startPos > 0 && startPos < (audio.duration || Infinity) - 2) audio.currentTime = startPos;
      });
      audio.addEventListener("timeupdate", () => {
        const now = Date.now();
        if (now - player.lastSaved > 10000) { player.lastSaved = now; savePlayerProgress(ep, audio.currentTime, player.speed); }
      });
      audio.addEventListener("pause", () => savePlayerProgress(ep, audio.currentTime, player.speed));
      playerHost._applySpeed = applySpeed;
      audio.play?.().catch(() => {});
    } else if (seekTo != null) {
      const audio = playerHost.querySelector("audio");
      if (audio) { audio.currentTime = seekTo; audio.play?.().catch(() => {}); }
    }
  }
  function podcastModalView() {
    if (!view.podModal) return "";
    const q = (view.podSrcQ || "").trim().toLowerCase();
    const srcs = (data.podSources || []).filter(s => !q || s.title.toLowerCase().includes(q) || s.path.toLowerCase().includes(q) || s.group.toLowerCase().includes(q));
    return `<div class="mc-modal-bg" data-pod-modal="bg"><div class="mc-modal">
      <header><h2>New Research Podcast (20–60 min)</h2><button data-pod-modal="close">✕</button></header>
      <div class="mc-body"><form class="mc-form" data-form="podcast">
        <label>Title (optional)</label><input name="title" placeholder="Auto-generated from context if blank">
        <label>Target length</label><select name="duration_min">
          <option value="20">20 minutes (~3,000 words)</option>
          <option value="30" selected>30 minutes (~4,500 words)</option>
          <option value="45">45 minutes (~6,800 words)</option>
          <option value="60">60 minutes (~9,000 words)</option>
        </select>
        <label>Format</label><select name="format">
          <option value="two-host" selected>NotebookLM Two-Host Dialogue (Host A + Host B)</option>
          <option value="single">Single-Voice Executive Briefing</option>
        </select>
        <label>Angle</label><select name="angle">
          <option value="high-level" selected>High-Level Synthesis (big picture &amp; takeaways)</option>
          <option value="bull-bear">Investor Bull vs. Bear</option>
          <option value="technical">Technical Mechanism Deep Dive</option>
        </select>
        <label class="full">Vault research reports &amp; notes (${podSelectedSources.size} selected)</label>
        <input class="full" type="search" data-f="podSrcQ" value="${esc(view.podSrcQ)}" placeholder="Filter deep dives, company reports, projects…">
        <div class="full mc-src-list">${srcs.length ? srcs.slice(0, 60).map(s => `<label class="mc-src-item">
          <input type="checkbox" data-pod-src="${esc(s.path)}" ${podSelectedSources.has(s.path) ? "checked" : ""}>
          <span class="mc-pr">${esc(s.group)}</span><span>${esc(s.title)}</span><span class="faint" style="margin-left:auto">${s.words}w</span>
        </label>`).join("") : `<div class="faint">No vault reports loaded yet.</div>`}</div>
        <label>Upload files / audio</label><div><input type="file" data-pod-upload multiple accept=".md,.txt,.pdf,.html,.mp3,.wav,.m4a,.ogg">
          <div class="mc-hint">${podUploads.length ? podUploads.map(u => `📎 ${esc(u.filename)}`).join(" · ") : "Supports markdown, PDF, HTML, or audio (transcribed on Intel NPU)."}</div></div>
        <label class="full">Extra URLs (one per line)</label><textarea class="full" name="urls" style="min-height:2.8rem" placeholder="https://…"></textarea>
        <label class="full">Pasted notes / context</label><textarea class="full" name="raw_context" style="min-height:3.2rem" placeholder="Paste article text, company thesis, or meeting notes…"></textarea>
        <label class="full">Research guidelines (what searches should be done)</label>
        <textarea class="full" name="research_guidelines" style="min-height:3.8rem" placeholder="e.g. Search Q3 earnings backlog numbers, compare SMR licensing timeline vs competitors, check capex risks…"></textarea>
        <label>Research depth</label><select name="research_mode">
          <option value="targeted" selected>Targeted gap search (4 rounds via Odysseus)</option>
          <option value="deep">Deep research (8 rounds via Odysseus)</option>
          <option value="none">Context only (skip web search)</option>
        </select>
        <label>Recency</label><select name="recency"><option value="any">Any</option><option value="3m">Last 3 months</option><option value="1y" selected>Last 12 months</option><option value="3y">Last 3 years</option></select>
        <span></span><span class="mc-acts"><button type="button" data-pod-modal="close">Cancel</button><button class="primary" type="submit">Generate Podcast</button></span>
      </form></div></div></div>`;
  }
  function podcastsView() {
    const eps = data.podcasts || [];
    const cur = podDetail && !podDetail.error ? podDetail : null;
    const listHtml = eps.length ? eps.map(ep => `<div class="mc-task" data-pod-open="${ep.task_id}">
      <div class="tt"><div class="t1">${stateChip(ep.state)}<span class="nm">${esc(ep.title)}</span>
        <span class="mc-pr">${esc(ep.format || "two-host")}</span>
        <span class="mc-pr">${ep.ready ? formatClock(ep.duration_s) : `target ${ep.target_duration_min || 30}m`}</span>
        <span class="faint">#${ep.task_id}</span></div>
        <div class="gl">${esc(ep.summary || ep.note || "")}</div></div>
      <div class="mc-acts">${ep.ready ? `<button class="primary" data-pod-play="${ep.task_id}">▶ Play</button>` : `<button data-task="${ep.task_id}">Live log</button>`}</div>
    </div>`).join("") : `<div class="mc-empty">No podcasts yet. Click <b>+ New Podcast</b> to turn research reports + search guidelines into a 20–60 min episode.</div>`;
    const detailHtml = cur ? `<div class="mc-panel"><h2>${esc(cur.title)} <span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">${cur.ready ? formatClock(cur.duration_s) : cur.state}</span></h2>
      <div class="mc-body">
        ${cur.summary ? `<p style="margin-top:0">${esc(cur.summary)}</p>` : ""}
        <div class="mc-acts" style="margin-bottom:.6rem">${cur.ready ? `<button class="primary" data-pod-play="${cur.task_id}">▶ Play Episode</button>` : ""}<button data-task="${cur.task_id}">Inspect Task #${cur.task_id}</button></div>
        ${(cur.chapters || []).length ? `<h3 style="font-size:.78rem;color:var(--muted);text-transform:uppercase;margin:.5rem 0 .25rem">Chapters</h3>
          <div>${cur.chapters.map(c => `<div class="mc-chap" data-pod-seek="${c.start_s}" data-pod-id="${cur.task_id}"><code class="faint">${formatClock(c.start_s)}</code><span>${esc(c.title)}</span></div>`).join("")}</div>` : ""}
        ${(cur.transcript || []).length ? `<h3 style="font-size:.78rem;color:var(--muted);text-transform:uppercase;margin:.7rem 0 .25rem">Transcript (${cur.transcript.length} turns)</h3>
          <div style="max-height:360px;overflow:auto;border:1px solid var(--line2);border-radius:6px">${cur.transcript.map(t => `<div class="mc-turn" data-pod-seek="${t.start_s}" data-pod-id="${cur.task_id}"><code class="faint">${formatClock(t.start_s)}</code> <b>Host ${esc(t.speaker)}</b>: ${esc(t.text)}</div>`).join("")}</div>` : ""}
      </div></div>` : "";
    return `<div class="mc-panel"><h2>Podcast Studio <span class="c">${eps.length}</span><span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">Intel NPU/CPU TTS · variable-speed playback</span></h2>${listHtml}</div>${detailHtml}`;
  }

  function render() {
    if (!active && opts.lazy) return;
    const fe = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
    const focus = fe ? fe.dataset.f : null, focusAu = fe ? fe.dataset.auf : null;
    let body;
    if (alertCtx) body = alertView();
    else if (view.review != null) body = reviewView();
    else if (view.task != null) body = detailView();
    else if (view.tab === "settings") body = `<div class="mc-panel"><h2>Settings</h2><div class="mc-body">${settingsForm()}</div></div>`;
    else if (data.error && data.error.status === 401) body = connectHelp();
    else body = { overview, inbox, tasks: tasksView, automations: automationsView, podcasts: podcastsView, submit: submitView }[view.tab]?.() ?? overview();
    viewHost.innerHTML = topbar() + `<div class="mc-main">${body}</div>` + podcastModalView();
    if (focusAu) { const i = viewHost.querySelector(`[data-auf="${focusAu}"]`); if (i) { i.focus(); if (i.setSelectionRange && i.value) i.setSelectionRange(i.value.length, i.value.length); } }
    if (focus) { const i = viewHost.querySelector(`[data-f="${focus}"]`); if (i) { i.focus(); if (i.setSelectionRange && i.value) i.setSelectionRange(i.value.length, i.value.length); } }
  }
  function renderDetail() { if (view.task != null) render(); }

  // ---------------------------------------------------------------- dismiss / restore / delete
  async function dismissIds(ids, btn) {
    if (btn) btn.disabled = true;
    let ok = 0, last = "";
    for (const id of ids) {
      try { await api(`/api/v1/tasks/${id}/action`, { method: "POST", body: JSON.stringify({ action: "dismiss", note: (view.notes[id] || "").trim() }) }); ok++; view.sel.delete(id); delete view.notes[id]; }
      catch (err) { last = `#${id}: ${err.message}`; }
    }
    toast(ok === ids.length ? `${ok} dismissed` : `${ok} of ${ids.length} dismissed; ${last}`);
    await refresh();
    if (view.task != null) loadDetail(view.task, true);
  }
  async function restoreId(id, btn) {
    if (btn) btn.disabled = true;
    try { await api(`/api/v1/tasks/${id}/action`, { method: "POST", body: JSON.stringify({ action: "restore" }) }); toast(`#${id} is back in Needs you`); }
    catch (err) { toast(`restore failed: ${err.message}`); }
    await refresh();
    if (view.task != null) loadDetail(view.task, true);
  }
  async function deleteTask(id, btn) {
    const t = data.tasks.find(x => x.id === id) || detail?.task;
    let plan;
    try { plan = await api(`/api/v1/tasks/${id}/delete-plan`); }
    catch (err) { toast(`can't delete: ${err.message}`); return; }
    if (!confirm(deleteWarning(t ? `${taskLabel(t)} (#${id})` : `task #${id}`, plan))) return;
    if (btn) btn.disabled = true;
    try { await api(`/api/v1/tasks/${id}`, { method: "DELETE" }); toast(`#${id} deleted`); }
    catch (err) { toast(`delete failed: ${err.message}`); await refresh(); return; }
    view.sel.delete(id);
    await refresh();
    if (view.task === id) go(view.tab === "inbox" ? "inbox" : "tasks");
  }

  // ---------------------------------------------------------------- events
  el.addEventListener("click", async e => {
    const t = e.target.closest("[data-tab],[data-task],[data-review],[data-act],[data-action],[data-dismiss],[data-restore],[data-delete],[data-bulk],[data-dview],[data-release-hold],[data-pod-modal],[data-pod-open],[data-pod-play],[data-pod-seek],[data-pod-speed],[data-pod-speed-step],[data-pod-skip],[data-pod-close-player]");
    if (!t || !el.contains(t)) return;
    const d = t.dataset;
    if (d.podModal === "open") { view.podModal = true; podUploads = []; podSelectedSources = new Set(); render(); loadPodcastSources(); return; }
    if (d.podModal === "close" || (d.podModal === "bg" && e.target === t)) { view.podModal = false; render(); return; }
    if (d.podClosePlayer != null) { playerHost.innerHTML = ""; player.episode = null; return; }
    if (d.podSpeed != null) { playerHost._applySpeed?.(+d.podSpeed); return; }
    if (d.podSpeedStep != null) { playerHost._applySpeed?.(player.speed + +d.podSpeedStep); return; }
    if (d.podSkip != null) { const a = playerHost.querySelector("audio"); if (a) a.currentTime = Math.max(0, (a.currentTime || 0) + +d.podSkip); return; }
    if (d.podPlay) {
      e.stopPropagation();
      const id = +d.podPlay;
      const ep = (podDetail && podDetail.task_id === id ? podDetail : data.podcasts.find(x => x.task_id === id));
      if (ep && ep.ready) mountPlayer(ep);
      else { await loadPodcastDetail(id); if (podDetail && podDetail.ready) mountPlayer(podDetail); }
      return;
    }
    if (d.podSeek != null) {
      const id = +d.podId, sec = +d.podSeek;
      const ep = (podDetail && podDetail.task_id === id ? podDetail : data.podcasts.find(x => x.task_id === id));
      if (ep && ep.ready) mountPlayer(ep, sec);
      return;
    }
    if (d.podOpen) { const id = +d.podOpen; view.podcastId = id; loadPodcastDetail(id); return; }
    if (d.dview != null) { view.dismissed = d.dview === "1"; render(); }
    else if (d.dismiss) { await dismissIds([+d.dismiss], t); }
    else if (d.restore) { await restoreId(+d.restore, t); }
    else if (d.delete) { await deleteTask(+d.delete, t); }
    else if (d.bulk === "stale") { view.sel = new Set(staleIds(needsYou().filter(x => !asking().has(x.id)), view.staleDays, Date.now() / 1000)); render(); }
    else if (d.bulk === "selected") {
      const ids = [...view.sel];
      if (ids.length > 1 && !confirm(`Dismiss ${ids.length} tasks from Needs you? They stay under Dismissed and can be restored.`)) return;
      await dismissIds(ids, t);
    }
    else if (d.tab) { e.preventDefault(); go(d.tab); }
    else if (d.review) { e.preventDefault(); go("inbox", null, +d.review); }
    else if (d.task) { e.preventDefault(); go(view.tab === "inbox" ? "inbox" : "tasks", +d.task); }
    else if (d.act === "refresh") { await refresh(); if (view.task != null) loadDetail(view.task, true); toast("refreshed"); }
    else if (d.releaseHold) {
      t.disabled = true;
      const qs = d.releaseSession ? `?session=${encodeURIComponent(d.releaseSession)}` : "";
      try { await api(`/api/v1/gate/${encodeURIComponent(d.releaseHold)}/release-hold${qs}`, { method: "POST" }); toast(`released ${d.releaseHold} slot`); }
      catch (err) { toast(`release failed: ${err.message}`); }
      await refresh();
    }
    else if (d.action) {
      if (d.action === "cancel" && !confirm(`Cancel task #${d.id}? It stops and can't be resumed.`)) return;
      t.disabled = true;
      try { await api(`/api/v1/tasks/${d.id}/action`, { method: "POST", body: JSON.stringify({ action: d.action }) }); toast(d.action + "d"); }
      catch (err) { toast(`${d.action} failed: ${err.message}`); }
      await refresh(); loadDetail(+d.id);
    }
  });
  el.addEventListener("click", async e => {
    const t = e.target.closest("[data-au-open],[data-au-filter],[data-au-ack],[data-au-snooze],[data-au-flag],[data-au-star],[data-au-copy]");
    if (!t || !el.contains(t)) return;
    const d = t.dataset;
    if (d.auOpen != null) { e.preventDefault(); go("automations", null, null, d.auOpen); }
    else if (d.auFilter != null) { view.auFilter = d.auFilter === "" ? { q: "", state: "", host: "" } : Object.assign({}, view.auFilter, { state: view.auFilter.state === d.auFilter ? "" : d.auFilter }); store.set("auFilter", view.auFilter); render(); }
    else if (d.auAck != null) { const days = +d.days; await annotate(d.auAck, { ack: days ? { days } : false }, days ? `acknowledged for ${days} d` : "acknowledgement cleared"); }
    else if (d.auSnooze != null) { const h = +d.hours; await annotate(d.auSnooze, { snooze_hours: h }, h ? `snoozed for ${h} h` : "snooze cleared"); }
    else if (d.auFlag != null) { await annotate(d.auFlag, { flag: d.v === "1" }, d.v === "1" ? "flagged" : "unflagged"); }
    else if (d.auStar != null) { await annotate(d.auStar, { star: d.v === "1" }); }
    else if (d.auCopy != null) { try { await navigator.clipboard.writeText(d.auCopy); toast("copied"); } catch { toast("copy failed"); } }
  });
  el.addEventListener("input", e => {
    const f = e.target.dataset.auf;
    if (f) { view.auFilter[f] = e.target.value; store.set("auFilter", view.auFilter); render(); }
  });
  el.addEventListener("input", e => {
    const f = e.target.dataset.f;
    if (f === "podSrcQ") { view.podSrcQ = e.target.value; render(); return; }
    if (f && f.startsWith("note:")) { view.notes[+f.slice(5)] = e.target.value; return; }
    if (f === "stale") { view.staleDays = Math.max(1, +e.target.value || 1); render(); return; }
    if (f) { view.filter[f] = e.target.value; store.set("filter", view.filter); render(); }
  });
  el.addEventListener("change", async e => {
    if (e.target.dataset.podSrc) {
      const p = e.target.dataset.podSrc;
      if (e.target.checked) podSelectedSources.add(p); else podSelectedSources.delete(p);
      return;
    }
    if (e.target.dataset.podUpload != null) {
      for (const file of Array.from(e.target.files || [])) {
        try {
          const headers = cfg.key ? { Authorization: "Bearer " + cfg.key } : {};
          const r = await fetch(`${cfg.apiBase}/api/v1/podcasts/upload?filename=${encodeURIComponent(file.name)}`, { method: "POST", headers, body: file });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          podUploads.push(await r.json());
        } catch (err) { toast(`upload failed: ${err.message}`); }
      }
      render();
      return;
    }
    if (e.target.dataset.sel) { const id = +e.target.dataset.sel; if (e.target.checked) view.sel.add(id); else view.sel.delete(id); render(); }
    else if (e.target.dataset.selall != null) {
      view.sel = e.target.checked ? new Set(needsYou().filter(x => !asking().has(x.id)).map(x => x.id)) : new Set(); render();
    }
    else if (e.target.name === "kind" && e.target.closest("[data-form=submit]")) { view.submitKind = e.target.value; render(); }
    else if (e.target.dataset.prio) {
      const id = +e.target.dataset.prio, priority = e.target.value;
      try { const out = await api(`/api/v1/tasks/${id}/action`, { method: "POST", body: JSON.stringify({ action: "priority", priority }) }); toast(`priority → ${out.priority}`); }
      catch (err) { toast("reorder failed: " + err.message); }
      await refresh(); loadDetail(id, true);
    }
  });
  el.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target, fd = Object.fromEntries(new FormData(form));
    if (form.dataset.form === "au-note") { await annotate(form.dataset.id, { note: fd.note || "" }, "note saved"); return; }
    if (form.dataset.form === "settings") {
      cfg.apiBase = (fd.apiBase || "").trim().replace(/\/$/, ""); cfg.key = (fd.key || "").trim();
      store.set("apiBase", cfg.apiBase); store.set("key", cfg.key);
      data.error = null; data.loadedAt = 0; await refresh();
      if (!data.error) { toast("connected"); go("overview"); }
      return;
    }
    if (form.dataset.form === "answer") {
      const id = +form.dataset.id, qid = form.dataset.q, answer = answerFrom(fd);
      if (!answer) { toast("Pick an option or write an answer"); return; }
      form.querySelectorAll("button").forEach(b => { b.disabled = true; });
      try {
        const out = await api(`/api/v1/tasks/${id}/questions/${encodeURIComponent(qid)}/answer`, { method: "POST", body: JSON.stringify({ answer }) });
        toast(out.resumed ? `${qid} answered: task #${id} resumes (${out.task.state})` : `${qid} answered`);
        await refresh();
      } catch (err) { toast(`answer failed: ${err.message}`); form.querySelectorAll("button").forEach(b => { b.disabled = false; }); }
      return;
    }
    if (form.dataset.form === "review") {
      const action = e.submitter?.value, id = +form.dataset.id, note = (fd.note || "").trim();
      if (!action) return;
      if (action === "steer" && !note) { toast("Steer needs a note"); form.querySelector("textarea")?.focus(); return; }
      const ask = { approve: "Approve this commit and open the PR?", replan: "Re-plan from scratch? The current branch is backed up, then reset.", dismiss: "Dismiss this run without a PR?" }[action];
      if (ask && !confirm(ask)) return;
      form.querySelectorAll("button").forEach(b => { b.disabled = true; });
      try {
        const out = await api(`/api/v1/tasks/${id}/action`, { method: "POST", body: JSON.stringify({ action, note }) });
        toast(`${actionInfo(action)[0]}: task #${out.id} ${out.state}`);
        await refresh(); go("tasks", out.id);
      } catch (err) { toast(`${action} failed: ${err.message}`); form.querySelectorAll("button").forEach(b => { b.disabled = false; }); }
      return;
    }
    if (form.dataset.form === "podcast") {
      const urls = (fd.urls || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      const input = {
        title: (fd.title || "").trim(),
        duration_min: +(fd.duration_min || 30),
        format: fd.format || "two-host",
        angle: fd.angle || "high-level",
        vault_files: [...podSelectedSources],
        upload_ids: podUploads.map(u => u.upload_id),
        urls,
        raw_context: (fd.raw_context || "").trim(),
        research_guidelines: (fd.research_guidelines || "").trim(),
        research_mode: fd.research_mode || "targeted",
        recency: fd.recency || "any",
      };
      try {
        const t = await api("/api/v1/tasks", { method: "POST", body: JSON.stringify({ kind: "podcast", input, priority: "user" }) });
        view.podModal = false;
        toast(`podcast #${t.id} queued`);
        await refresh();
        go("podcasts");
      } catch (err) { toast("podcast submit failed: " + err.message); }
      return;
    }
    if (form.dataset.form === "submit") {
      const kind = fd.kind;
      let input;
      try {
        input = kind === "code-pr" ? { repo: fd.repo, todo_id: fd.todo_id.trim() }
          : kind === "research" ? (fd.note ? { note: fd.note } : {})
          : kind === "brief" ? {}
          : kind === "homelab" ? { job: "triage", agent: fd.agent, pr: fd.pr !== "no" }
          : JSON.parse(fd.input || "{}");
      } catch (err) { toast("input isn't valid JSON"); return; }
      try {
        const t = await api("/api/v1/tasks", { method: "POST", body: JSON.stringify({ kind, input, priority: fd.priority }) });
        toast(`task #${t.id} queued`); await refresh(); go("tasks", t.id);
      } catch (err) { toast("submit failed: " + err.message); }
    }
  });

  // ---------------------------------------------------------------- lifecycle (Odysseus calls activate/deactivate; standalone runs at once)
  const onHash = () => fromHash();
  function activate() {
    if (active) return;
    active = true;
    if (routed) window.addEventListener("hashchange", onHash);
    refresh().then(() => { if (routed) fromHash(); });
    timer = setInterval(() => { if (document.visibilityState !== "hidden") refresh(); }, 15000);
  }
  function deactivate() {
    active = false; clearInterval(timer); closeStream();
    if (routed) window.removeEventListener("hashchange", onHash);
  }
  if (!opts.lazy) activate();
  return { activate, deactivate, refresh, go, el };
}
