// Cyber Insurer Agent: insurer dashboard. Plain JS, no build step. Icons and helpers come from icons.js.
const $ = (s, el = document) => el.querySelector(s);
const S = { book: null, runs: [], state: {}, selRun: null, files: [], outside: {}, view: "live", band: "All", q: "" };

const api = async (path, opts = {}) => { const r = await fetch(path, opts); if (!r.ok) throw new Error((await r.text()) || r.statusText); return r.json(); };
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }

// Polling re-renders every view: skip identical HTML so scroll position, hover and tooltips stay put.
{
  const d = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(Element.prototype, "innerHTML", {
    get() { return d.get.call(this); },
    set(v) { if (this.__html === v && this.isConnected) return; this.__html = v; d.set.call(this, v); },
  });
}

// Flags: one small chip per notable fact. red = act, amber = check, blue = info, green = closed.
const FLAG_IC = { red: "alert", amber: "alert", blue: "dot", green: "check" };
const flag = (tone, text, t = "") => `<span class="flag f-${tone}"${t ? ` title="${esc(t)}"` : ""}>${ic(FLAG_IC[tone], 11)}${esc(text)}</span>`;
function soc2Flag(c) {
  if (!c?.period_end) return "";
  const [y, m] = c.period_end.split("-").map(Number), end = new Date(y + 1, m - 1, 1), now = new Date();
  const months = (end - now) / (30 * 864e5);
  return months < 0 ? flag("red", "SOC 2 expired", `Report period ended ${c.period_end}; renewal overdue`) : months < 4 ? flag("amber", "SOC 2 expiring", `Expires ${end.toLocaleString("en", { month: "short", year: "numeric" })}`) : "";
}
function rowFlags(r) {
  const c = S.book?.customers.find((x) => x.id === r.cid), a = (S.state.alerts || []).find((x) => x.cid === r.cid), f = [];
  if (r.undeclared_vendor) f.push(flag("amber", "Not declared", "Vendor found by Crustdata or the shared pool but missing from their SOC 2"));
  if (r.ack?.proof) f.push(flag("green", "Proof received"));
  else if (r.ack) f.push(flag("green", r.ack.status[0].toUpperCase() + r.ack.status.slice(1)));
  if (a?.status === "waiting for underwriter") f.push(flag("blue", "Needs review"));
  else if (a?.severe && !r.ack) f.push(flag("red", "Severe · auto-sent", "Sent to CISO, CEO and CTO on Slack with no approval step"));
  if (c?.opinion === "qualified") f.push(flag("red", "Qualified opinion", "The auditor qualified their last SOC 2"));
  f.push(soc2Flag(c));
  return f.filter(Boolean).join("");
}

// One vocabulary everywhere.
const BAND_CLS = { Urgent: "b-red", Watch: "b-amber", Low: "", Resolved: "b-green" };
const bandOf = (r) => (r.band === "Resolved" ? (r.ack?.status === "not affected" ? "Not affected" : "Fixed") : r.band);
const band = (r) => `<span class="badge ${BAND_CLS[r.band] ?? ""}">${esc(typeof r === "string" ? r : bandOf(r))}</span>`;
const label = (l) => `<span class="badge plain ${l === "Likely" ? "" : "b-blue"}">${esc(l)}</span>`;
const RUNSTAT = { running: ["b-blue", "Running"], done: ["b-green", "Done"], warn: ["b-red", "Action needed"], failed: ["b-red", "Failed"] };
const runBadge = (r) => { const [c, l] = RUNSTAT[r.status] || ["", r.status]; return `<span class="badge ${c}">${l}</span>`; };
const KIND = { intake: "Customer file", incident: "Breach check", warning: "Shared warning" };
const KIND_IC = { intake: "file", incident: "alert", warning: "users" };

const VIEWS = {
  live: ["Live run", "Everything the agent does, as it happens"],
  exposed: ["Exposed customers", "Exposure, failed duties and proof for the open incident"],
  runs: ["Agent runs", "Every run, step by step"],
  leads: ["CRM leads", "Companies outside the book that use the breached vendor"],
  book: ["Book", "Every customer file the agent has read"],
  activity: ["Audit trail", "Every automatic step and every human decision"],
};
function route() {
  const v = (location.hash.slice(1) || "live").split("?")[0];
  S.view = VIEWS[v] ? v : "live";
  document.querySelectorAll(".view").forEach((el) => (el.hidden = el.id !== "view-" + S.view));
  document.querySelectorAll(".nav a[data-view]").forEach((a) => (a.dataset.view === S.view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $("#pageTitle").textContent = VIEWS[S.view][0];
  $("#pageSub").textContent = VIEWS[S.view][1];
  if (S.view === "leads") loadLeads();
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("msg")) toast(q.get("msg"));
  if (q.get("tab")) S.inboxTab = q.get("tab");
  if (q.get("c")) S.openCid = q.get("c");
  if (q.toString()) history.replaceState(null, "", "#" + S.view);
  render();
}
window.addEventListener("hashchange", () => { closeDrawer(); route(); });

// ---------- data loop ----------
async function refreshBook() { S.book = await api("/api/book"); }
async function tick() {
  try {
    const [runs, state] = await Promise.all([api("/api/runs"), api("/api/state")]);
    const wasRunning = S.runs.some((r) => r.status === "running");
    const top = runs[0];
    if (top && top.kind === "incident" && top.status === "running" && S.follow !== top.id) { S.follow = top.id; if (S.view !== "live") location.hash = "#live"; }
    S.runs = runs; S.state = state;
    if (wasRunning && !runs.some((r) => r.status === "running")) await refreshBook();
    render();
    setTimeout(tick, runs.some((r) => r.status === "running") ? 500 : 2000);
  } catch (e) { setTimeout(tick, 3000); }
}
async function tick0() { [S.state, S.runs] = await Promise.all([api("/api/state"), api("/api/runs")]); render(); }

// ---------- render ----------
function render() {
  if (!S.book) return;
  const res = S.state.result;
  $("#modeLabel").textContent = S.book.mode;
  $("#slackLabel").textContent = S.state.slack ? "Connected" : "Preview";
  $("#navBook").textContent = S.state.book_size ?? S.book.customers.length;
  const urgentOpen = res ? res.rows.filter((r) => r.band === "Urgent").length : 0;
  $("#navExp").innerHTML = urgentOpen ? `<span class="badge b-red plain">${urgentOpen}</span>` : "";
  const active = S.runs.filter((r) => r.status === "running").length;
  $("#navRuns").innerHTML = active ? `<span class="badge b-blue plain">${active}</span>` : "";
  const due = S.state.news_due;
  $("#watchChip").textContent = due != null ? `News notice arriving in ${due}s` : "Watching vendor news and CISA list";
  $("#watchChip").className = "badge " + (due != null ? "b-amber" : "b-green");
  ({ live: renderLive, exposed: renderExposed, runs: renderRuns, book: renderBook, activity: renderActivity, leads: renderLeads })[S.view]?.();
}

function counts() {
  const res = S.state.result, al = S.state.alerts || [];
  const rows = res?.rows || [];
  return {
    res, rows, al,
    urgent: rows.filter((r) => r.band === "Urgent").length,
    auto: al.filter((a) => a.status === "sent" && !a.approved_by).length,
    approved: al.filter((a) => a.approved_by).length,
    waiting: al.filter((a) => a.status === "waiting for underwriter").length,
    proofs: rows.filter((r) => r.ack && r.ack.proof).length,
    resolved: rows.filter((r) => r.band === "Resolved").length,
    likely: rows.filter((r) => r.label === "Likely").length,
  };
}

function renderStory() {
  const idle = !S.runs.length && !S.state.result;
  const el = $("#story");
  el.hidden = !idle || localStorage.getItem("cia-welcome") === "1";
  if (el.hidden) return;
  el.innerHTML = `<div class="row" style="align-items:flex-start;gap:var(--s4)"><div style="flex:1"><h2>Welcome</h2>
    <p>This dashboard watches the suppliers every insured company relies on. When one is hacked, the agent finds which customers are at risk, warns them and tracks their fixes. Start by uploading a security file in the customer portal.</p></div>
    <button class="btn btn-sm" id="welcomeOk">Got it</button></div>`;
}
document.addEventListener("click", (e) => { if (e.target.closest("#welcomeOk")) { localStorage.setItem("cia-welcome", "1"); $("#story").hidden = true; } });
const tip = (t) => `<span class="tip" tabindex="0" data-tip="${esc(t)}">i</span>`;

function renderLive() {
  renderStory();
  const c = counts(), res = c.res, w = (S.state.warnings || [])[0];
  const kpi = (l, v, f, cls = "", t = "") => `<div class="card kpi ${cls}"><div class="label">${l}${t ? " " + tip(t) : ""}</div><div class="value">${v}</div><div class="foot">${esc(f)}</div></div>`;
  $("#kpis").innerHTML = [
    kpi("Customers", S.state.book_size ?? S.book.customers.length, "SOC 2 files on record", "", "Insured companies whose SOC 2 (an auditor's security report) the agent has read."),
    kpi("Exposed", res ? res.exposed : 0, res ? `to ${short(res.vendor)}` : "No incident", "", "Customers that use the breached supplier, found in their SOC 2, Crustdata job posts or the shared pool."),
    kpi("Urgent", c.urgent, res ? "Duty failed, high impact" : "—", c.urgent ? "alert" : "", "Exposed, failed at least one of the supplier's customer duties, and hold a lot of sensitive data."),
    kpi("Alerts sent", c.auto + c.approved, c.waiting ? `${c.waiting} waiting for underwriter` : "Slack and email", "", "Severe cases (Urgent or score 40+) go to Slack automatically with no approval. Single-source Watch matches wait for the underwriter."),
    kpi("Fixed with proof", c.proofs, c.resolved ? `${c.resolved} closed` : "Replies from the portal", "", "Customers who marked the alert Fixed and attached evidence."),
  ].join("");

  const intake = S.runs.find((r) => r.kind === "intake");
  const inc = S.runs.find((r) => r.kind === "incident");
  const warnRun = S.runs.find((r) => r.kind === "warning");
  const stepState = (run, key) => { const s = run?.steps.find((x) => x.key === key); return s ? s.status : "waiting"; };
  const st = (cls, title, result) => ({ cls, title, result });
  const fromRun = (run, key, title, doneText) => { const s = stepState(run, key); return st(s === "pending" || s === "waiting" ? "waiting" : s === "skipped" ? "waiting" : s, title, s === "done" || s === "warn" ? doneText : s === "running" ? "Working…" : "Waiting"); };
  const exp = inc?.steps.find((x) => x.key === "exposed");
  const lanes = [
    { n: 1, title: "Customer", who: "Portal", stages: [
      intake ? st(intake.status === "running" ? "running" : "done", "SOC 2 uploaded", intake.summary?.name ? `${intake.summary.name}` : "Reading…") : st("waiting", "SOC 2 uploaded", "Waiting for a customer"),
      intake?.summary?.reply ? st("done", "Agent replied", intake.summary.reply) : st("waiting", "Agent replied", "Waiting"),
    ] },
    { n: 2, title: "Insurer agent", who: "Automatic", stages: [
      fromRun(inc, "signal", "Breach detected", res ? `${short(res.vendor)} · ${res.signal?.source || ""}` : ""),
      fromRun(inc, "exposed", `${S.state.book_size ?? 300} files checked`, res ? `${res.exposed} exposed · ${c.likely} Likely, ${res.exposed - c.likely} Mentioned` : ""),
      fromRun(inc, "check", "Duties checked", res ? `${res.rows.reduce((a, r) => a + r.failed, 0)} failed duties` : ""),
      { ...fromRun(inc, "rank", "Customers ranked", res ? `${c.urgent} Urgent · ${res.rows.filter((r) => r.band === "Watch").length} Watch` : ""), cls: stepState(inc, "rank") === "warn" ? "warn" : fromRun(inc, "rank", "", "").cls },
    ] },
    { n: 3, title: "Alerts and proof", who: "Customer + underwriter", stages: [
      fromRun(inc, "alert", "Alerts sent", res ? `${c.auto} sent automatically · ${c.waiting} for underwriter` : ""),
      c.al.length ? st("done", "Underwriter copied", `${c.al.length} copies with Book a call / Send correction`) : st("waiting", "Underwriter copied", "Waiting"),
      c.proofs || c.resolved ? st("done", "Proof received", `${c.resolved} fixed · ${c.proofs} with proof`) : st("waiting", "Proof received", "Waiting for a customer to tap Fixed"),
    ] },
    { n: 4, title: "Shared intelligence", who: "Shared pool + CRM", stages: [
      w ? st(warnRun?.status === "running" ? "running" : "done", "Shared warning sent", `${w.matched} customers with the same setup · ${w.done} done`) : (warnRun ? st("running", "Shared warning sent", "Working…") : st("waiting", "Shared warning sent", "Waiting for a peer report")),
      Object.keys(S.state.outreach || {}).length ? st("done", "CRM leads", `${Object.keys(S.state.outreach).length} approved by a person`) : (res ? st("waiting", "CRM leads", "Ready for approval in CRM leads") : st("waiting", "CRM leads", "Waiting")),
    ] },
  ];
  const sIc = { done: "check", warn: "alert", running: "loader", waiting: "dot", failed: "x" };
  $("#flow").innerHTML = lanes.map((l) => `<div class="lane"><div class="lane-head"><span class="num">${l.n}</span><h3>${l.title}</h3><span class="who">${l.who}</span></div>
    ${l.stages.map((s) => `<div class="stage ${s.cls}"><span class="si">${ic(sIc[s.cls] || "dot", 12)}</span><div><div class="st">${esc(s.title)}</div><div class="sr">${esc(s.result)}</div></div></div>`).join("")}</div>`).join("");

  const now = S.runs[0];
  $("#nowCard").innerHTML = now ? `<div class="card-head"><span class="muted">${ic(KIND_IC[now.kind])}</span><h2>${esc(now.title)}</h2><span class="sub">${KIND[now.kind]} · ${esc(now.started)}${now.ms ? ` · ${(now.ms / 1000).toFixed(1)}s` : ""}</span><span class="right">${runBadge(now)}</span></div>${stepsHtml(now)}
      ${now.kind === "incident" && now.status !== "running" && now.summary?.known ? `<div class="card-body" style="border-top:1px solid var(--border)"><div class="row"><span>${now.summary.exposed} exposed, ${now.summary.urgent} urgent.</span><span class="spacer"></span><a class="btn btn-sm btn-primary" href="#exposed">See exposed customers</a></div></div>` : ""}`
    : `<div class="card-head"><h2>What the agent is doing</h2></div><div class="empty"><strong>Waiting</strong>Open the customer portal and upload a SOC 2, or report a breach in the box above.</div>`;
  const ev = (S.state.events || []).slice(0, 12);
  $("#feed").innerHTML = ev.length ? `<ul class="feed">${ev.map((e) => `<li><span class="t">${esc(e.t.slice(0, 5))}</span><span>${esc(e.msg)}</span></li>`).join("")}</ul>` : `<div class="empty">Nothing yet.</div>`;
}

function alertLabel(cid) {
  const a = (S.state.alerts || []).find((x) => x.cid === cid);
  if (!a) return `<span class="muted">No alert</span>`;
  if (a.status === "waiting for underwriter") return `<span style="color:var(--amber);font-weight:500">Waiting for underwriter</span>`;
  return `${ic(a.channel === "Slack" ? "message" : "mail", 12)} ${a.channel === "Slack" ? "CISO, CEO, CTO" : "CISO by email"}`;
}

function renderExposed() {
  const res = S.state.result;
  if (res && S.openCid) { const cid = S.openCid; S.openCid = null; if (res.rows.some((r) => r.cid === cid)) setTimeout(() => customerDrawer(cid), 0); }
  $("#expBody").hidden = !res;
  $("#expEmpty").innerHTML = res ? "" : `<div class="card"><div class="empty"><strong>No breach yet</strong>When a vendor breach is detected, every exposed customer appears here with the duties they still have to do.</div></div>`;
  if (!res) return;
  const c = counts(), x = res.explain || {};
  $("#incHead").innerHTML = `<div class="inc-head">
    <div class="inc-icon">${ic("alert", 22)}</div>
    <div><h2>${esc(short(res.vendor))} breach ${x.what ? tip(x.what + " " + (x.happened || "")) : ""}</h2>
      <div class="muted" style="font-size:var(--fs-sm)">${esc(res.category)} · detected from ${esc(res.signal?.source || "")} at ${esc(res.signal?.t || "")} · ${res.kev?.length ? `CISA KEV ${esc(res.kev[0].cve)}` : "no CVE"}</div>
      <div style="margin-top:6px;font-size:var(--fs-sm)">Attack path <span class="path">${esc(res.attack || "")}</span></div></div>
    <div class="inc-stats"><div><b>${res.exposed}</b><span>exposed of ${res.book_size}</span></div><div><b style="color:var(--red)">${c.urgent}</b><span>urgent</span></div><div><b style="color:var(--green)">${c.resolved}</b><span>fixed</span></div></div></div>`;
  const bands = ["All", "Urgent", "Watch", "Low", "Fixed"];
  $("#bandFilter").innerHTML = bands.map((b) => `<button data-band="${b}" aria-pressed="${S.band === b}">${b}</button>`).join("");
  const rows = res.rows.filter((r) => S.band === "All" || (S.band === "Fixed" ? r.band === "Resolved" : r.band === S.band));
  const lim = S.showAll ? 999 : 30;
  $("#expTable").innerHTML = `<thead><tr><th>Customer</th><th>Exposure ${tip("Likely: two sources (SOC 2 plus Crustdata or shared pool). Mentioned: one source, reviewed by the underwriter first.")}</th><th>Duties ${tip("Steps the supplier's own SOC 2 says each customer must do. Failed means the customer's audit shows it was not done.")}</th><th>Score ${tip("100 × exposure × (0.25 + 0.75 × duty gap) × impact (data type, records, size).")}</th><th>Priority</th><th>Alert</th></tr></thead><tbody>
    ${rows.slice(0, lim).map((r) => `<tr class="click ${r.band === "Resolved" ? "resolved" : "f-" + r.band.toLowerCase()}" data-cid="${r.cid}">
      <td><div class="cell-title">${esc(r.name)}</div><div class="cell-sub">${esc(r.industry)} · ${r.records_held.toLocaleString()} records</div>${(() => { const f = rowFlags(r); return f ? `<div class="flags">${f}</div>` : ""; })()}</td>
      <td>${label(r.label)}</td>
      <td class="num" style="white-space:nowrap">${r.duties.length ? (r.failed ? `<span style="color:var(--red);font-weight:500">${r.failed} failed</span>` : `<span class="muted">0 failed</span>`) + `<div class="cell-sub">of ${r.duties.length}</div>` : `<span class="muted">No list</span>`}</td>
      <td><div class="score ${r.band === "Urgent" ? "u" : r.band === "Watch" ? "w" : ""}"><span class="bar"><i style="width:${Math.min(100, r.score)}%"></i></span><b>${r.score}</b></div></td>
      <td>${band(r)}</td>
      <td class="cell-sub">${r.ack ? `<b style="color:var(--green)">${esc(r.ack.status === "fixed" ? "Fixed" : r.ack.status)}</b>${r.ack.proof ? " · proof" : ""}` : alertLabel(r.cid)}</td></tr>`).join("")}</tbody>
    ${rows.length > lim ? `<tbody><tr><td colspan="6" style="text-align:center"><button class="btn btn-sm" id="showAll">Show all ${rows.length}</button></td></tr></tbody>` : ""}`;

  const w = (S.state.warnings || [])[0];
  $("#warnCard").hidden = !w;
  if (w) $("#warnCard").innerHTML = `<div class="card-head"><h2>Shared warning</h2><span class="right"><span class="badge b-amber plain">Synthetic sample</span></span></div>
    <div class="card-body stack" style="gap:var(--s2)"><div class="cell-title wrap">${esc(w.title)}</div>
      <div class="cell-sub wrap">From ${esc(w.peer)}. The reporting company is never shown.</div>
      <div class="row"><span class="badge b-blue plain">Sent to ${w.matched}</span><span class="badge b-green plain">${w.done} done</span></div></div>`;

  const al = S.state.alerts || [], wait = al.filter((x) => x.status === "waiting for underwriter"), sentA = al.filter((x) => x.status === "sent");
  const tab = S.inboxTab || (wait.length ? "wait" : "sent");
  const item = (x) => `<div class="inbox-item"><div class="row"><b class="cell-title">${esc(x.name)}</b><span class="spacer"></span>${band(x.band)}</div>
      <div class="cell-sub wrap">${x.status === "sent" ? `${x.channel === "Slack" ? "Slack to CISO, CEO, CTO" : "Email to CISO"} · ${x.approved_by ? "approved by you" : x.severe ? "severe, sent automatically" : "sent automatically"} · ${esc(x.t)}` : `${esc(x.label)}: one source only, so it waits for you`} · ${x.failed} of ${x.duties} duties failed</div>
      ${x.reply ? `<div class="cell-sub" style="color:var(--green);font-weight:500">Customer replied ${esc(x.reply.status)}${x.reply.proof ? " with proof" : ""}</div>` : ""}
      ${x.correction ? `<div class="cell-sub wrap">Correction sent: ${esc(x.correction)}</div>` : ""}
      <div class="acts">${x.status === "waiting for underwriter" ? `<button class="btn btn-sm btn-primary" data-al="approve" data-id="${x.id}">Approve and send</button>` : ""}
        <button class="btn btn-sm" data-al="call" data-id="${x.id}" ${x.call ? "disabled" : ""}>${x.call ? esc(x.call) : "Book a call"}</button>
        <button class="btn btn-sm" data-al="correction" data-id="${x.id}">Send correction</button></div></div>`;
  $("#inbox").innerHTML = `<div class="card-head"><h2>Underwriter inbox</h2><span class="right">${wait.length ? `<button class="btn btn-sm" id="approveAll">Approve all ${wait.length}</button>` : ""}</span></div>
    <div class="tabs"><button class="tab" data-tab="wait" aria-selected="${tab === "wait"}">Needs you (${wait.length})</button><button class="tab" data-tab="sent" aria-selected="${tab === "sent"}">Copies (${sentA.length})</button></div>
    <div class="scroll" style="max-height:520px">${(tab === "wait" ? wait : sentA).map(item).join("") || `<div class="empty">Nothing here.</div>`}</div>
    <div class="card-body note" style="border-top:1px solid var(--border)">Severe (Urgent or score 40+): Slack to CISO, CEO and CTO automatically, no approval. Likely and Watch: email. Other single-source matches wait for you.</div>`;
}

function renderRuns() {
  const runs = S.runs;
  if (!S.selRun && runs[0]) S.selRun = runs[0].id;
  $("#runList").innerHTML = runs.length ? runs.map((r) => {
    const pct = Math.round(100 * r.steps.filter((s) => !["pending", "running"].includes(s.status)).length / r.steps.length);
    return `<li class="run" data-run="${r.id}" aria-selected="${r.id === S.selRun}"><span class="muted">${ic(KIND_IC[r.kind])}</span>
      <div style="min-width:0"><div class="t">${esc(r.title)}</div><div class="s">${KIND[r.kind]} · ${esc(r.started)}</div>
      ${r.status === "running" ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ""}</div>${runBadge(r)}</li>`;
  }).join("") : `<li class="empty">No runs yet.</li>`;
  const run = runs.find((r) => r.id === S.selRun);
  $("#runDetail").innerHTML = run ? `<div class="card-head"><h2>${esc(run.title)}</h2><span class="sub">${KIND[run.kind]} · started ${esc(run.started)}${run.ms ? ` · ${(run.ms / 1000).toFixed(1)}s` : ""}</span><span class="right">${runBadge(run)}</span></div>${stepsHtml(run, { logs: true })}
    ${run.summary?.reply ? `<div class="card-body" style="border-top:1px solid var(--border)"><span class="who-tag">Reply sent to the customer</span><div style="margin-top:4px;font-weight:500">${esc(run.summary.reply)}</div></div>` : ""}`
    : `<div class="empty"><strong>Nothing selected</strong>Runs appear here with every step as it happens.</div>`;
  $("#chosen").innerHTML = S.files.map((f) => `<span class="filechip">${ic("file", 14)}${esc(f.name)}</span>`).join("");
  $("#submitBtn").disabled = !S.files.length;
  if (S.book.holdout) $("#sampleDl").href = "/samples/" + S.book.holdout;
}

function renderBook() {
  const b = S.book;
  const kpi = (l, v, f) => `<div class="card kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="foot">${esc(f)}</div></div>`;
  $("#bookKpis").innerHTML = [
    kpi("Customers", b.customers.length, `${b.customers.reduce((a, c) => a + c.records_held, 0).toLocaleString()} records insured`),
    kpi("Vendors mapped", b.vendors.length, `${b.vendors.filter((v) => v.duties).length} with a duty list`),
    kpi("File gaps", b.gaps.length, "Expired, qualified or undeclared"),
    kpi("Reading accuracy", `${b.accuracy.control_pct}%`, `${b.accuracy.control_results_correct} control results vs answer key`),
  ].join("");
  $("#bkVendors").innerHTML = `<table class="table"><thead><tr><th>Vendor</th><th class="r">Customers</th><th class="r">Duties on file</th></tr></thead><tbody>
    ${b.vendors.slice(0, 16).map((v) => `<tr><td class="cell-title">${esc(short(v.vendor))}</td><td class="r num">${v.customers.length}</td><td class="r num">${v.duties || "—"}</td></tr>`).join("")}</tbody></table>`;
  const GAPC = { "Expired report": "b-amber", "Qualified opinion": "b-red", "Undeclared vendor": "b-blue" };
  $("#bkGaps").innerHTML = b.gaps.length ? `<ul class="list">${b.gaps.slice(0, 60).map((g) => `<li><div class="grow"><div class="cell-title">${esc(g.name)}</div><div class="cell-sub wrap">${esc(g.detail)}</div></div><span class="badge ${GAPC[g.type] || ""}">${esc(g.type)}</span></li>`).join("")}</ul>` : `<div class="empty">No gaps.</div>`;
  const list = b.customers.filter((c) => !S.q || c.name.toLowerCase().includes(S.q));
  $("#custSub").textContent = `${b.customers.length} customers · read by ${b.mode}`;
  $("#custBody").innerHTML = `<table class="table sticky"><thead><tr><th>Customer</th><th>Data held</th><th>Frameworks</th><th class="r">Vendors</th><th>Report</th></tr></thead><tbody>
    ${list.slice(0, 120).map((c) => `<tr><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${c.id} · ${esc(c.industry)}${c.synthetic_filler ? " · generated" : ""}</div>${(() => { const f = [soc2Flag(c), c.controls?.some((x) => x.status !== "in place") ? flag("amber", ((n) => `${n} exception${n > 1 ? "s" : ""}`)(c.controls.filter((x) => x.status !== "in place").length), "Controls not in place in their last SOC 2") : ""].filter(Boolean).join(""); return f ? `<div class="flags">${f}</div>` : ""; })()}</td>
      <td><div class="cell-sub">${esc(c.data_type)}</div><div class="cell-sub num">${c.records_held.toLocaleString()} records</div></td>
      <td><div class="chips">${c.frameworks.slice(0, 3).map((f) => `<span class="badge plain">${esc(f)}</span>`).join("")}</div></td>
      <td class="r num">${c.vendors.length}</td>
      <td><span class="badge ${c.opinion === "qualified" ? "b-red" : "b-green"} plain">${esc(c.opinion)}</span><div class="cell-sub">Period ends ${esc(c.period_end)}</div></td></tr>`).join("")}</tbody></table>`;
}

function renderActivity() {
  const ev = S.state.events || [];
  $("#actBody").innerHTML = ev.length ? `<ul class="feed">${ev.map((e) => `<li><span class="t">${esc(e.t)}</span><span>${esc(e.msg)}</span></li>`).join("")}</ul>` : `<div class="empty">Nothing yet.</div>`;
}

async function loadLeads() {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)";
  if (!S.outside[v]) S.outside[v] = await api("/api/outside?vendor=" + encodeURIComponent(v));
  renderLeads();
}
function renderLeads() {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)", d = S.outside[v];
  $("#mkTitle").textContent = `Companies outside the book that use ${short(v)}`;
  if (!d) { $("#mkBody").innerHTML = `<div class="empty">Loading…</div>`; return; }
  const victims = d.companies.filter((c) => c.later_named_victim).length;
  $("#mkSub").textContent = `Crustdata job posts · ${(d.total_posts || 0).toLocaleString()} posts`;
  $("#mkBody").innerHTML = d.companies.length ? `
    <div class="banner">${ic("sparkle")} Each company gets a free exposure-check offer. A person approves every lead before it goes to the CRM.${victims ? ` <b style="margin-left:auto">${victims} of these were later publicly named as victims</b>` : ""}</div>
    <table class="table sticky"><thead><tr><th>Company</th><th>Job posts naming ${esc(short(v))}</th><th>Signals</th><th>Lead</th><th></th></tr></thead><tbody>
    ${(() => { const mx = Math.max(...d.companies.map((c) => c.posts || 0), 1); return d.companies.map((c, i) => { const s = (S.state.outreach || {})[c.name];
      const fl = [c.later_named_victim ? flag("red", "Named victim", c.later_named_victim) : "", i < 5 ? flag("amber", "High usage", "Top 5 by job posts naming the vendor") : "", s ? flag("green", "In CRM") : ""].filter(Boolean).join("");
      return `<tr class="${c.later_named_victim ? "f-urgent" : ""}"><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${esc(c.domain)}</div></td>
      <td><div class="score"><span class="bar"><i style="width:${Math.round(100 * (c.posts || 0) / mx)}%"></i></span><b>${c.posts}</b></div></td>
      <td><div class="flags" style="margin:0">${fl || `<span class="muted">—</span>`}</div></td>
      <td>${s ? `<span class="badge b-green">${esc(s)}</span>` : `<span class="badge plain">Draft ready</span>`}</td>
      <td class="r"><button class="btn btn-sm" data-outreach="${esc(c.name)}" data-domain="${esc(c.domain)}" data-posts="${c.posts}">${s ? "View" : "Review"}</button></td></tr>`; }).join(""); })()}</tbody></table>`
    : `<div class="empty">No market data for this vendor.</div>`;
}

// ---------- drawer ----------
function openDrawer(html) { const d = $("#drawer"); d.innerHTML = html; d.classList.add("open"); d.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open"); }
function closeDrawer() { $("#drawer").classList.remove("open"); $("#drawer").setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open"); }
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());
const drawerHead = (title, sub, right = "") => `<div class="drawer-head"><div><h3>${esc(title)}</h3><div class="muted" style="font-size:var(--fs-sm)">${esc(sub)}</div></div><span class="spacer"></span>${right}<button class="btn btn-ghost btn-sm" data-close aria-label="Close">${ic("x")}</button></div>`;

function customerDrawer(cid) {
  const r = S.state.result.rows.find((x) => x.cid === cid);
  const a = (S.state.alerts || []).find((x) => x.cid === cid);
  const RES = { done: "b-green", failed: "b-red", "not evidenced": "b-amber" };
  openDrawer(`${drawerHead(r.name, `${r.industry} · ${cid}`, band(r))}
    <div class="drawer-body">
      <dl class="kv"><dt>Score</dt><dd class="num"><b>${r.score}</b> of 100</dd><dt>Exposure</dt><dd>${r.label}${r.undeclared_vendor ? " · vendor not declared in their file" : ""}</dd>
        <dt>Data held</dt><dd>${r.records_held.toLocaleString()} records of ${esc(r.data_type)}</dd><dt>Alert</dt><dd>${alertLabel(cid)}</dd></dl>
      <div><p class="section-title">Why exposed</p><div class="stack" style="gap:var(--s2)">${r.evidence.map((e) => `<div class="quote">“${esc(e.quote)}”<div class="cell-sub">${esc(e.source)}</div></div>`).join("")}</div></div>
      <div><p class="section-title">Vendor duties</p><div class="stack" style="gap:var(--s2)">${r.duties.map((d) => `<div class="duty"><div class="top-line"><span class="mono muted">${esc(d.id)}</span><span class="spacer"></span><span class="badge ${RES[d.result] || ""}">${esc(d.result)}</span></div><div>${esc(d.text)}</div><div class="cell-sub wrap">${esc(d.evidence)}</div></div>`).join("") || `<div class="muted">No duty list on file for this vendor.</div>`}</div></div>
      ${r.ack ? `<div><p class="section-title">Customer reply</p><div><b>${esc(r.ack.status)}</b> at ${esc(r.ack.t)}${r.ack.proof ? ` · proof: ${esc(r.ack.proof)}` : ""}</div></div>` : ""}
    </div>
    ${a ? `<div class="drawer-foot"><span class="spacer"></span><button class="btn" data-al="correction" data-id="${a.id}">Send correction</button><button class="btn btn-primary" data-al="call" data-id="${a.id}" ${a.call ? "disabled" : ""}>${a.call ? esc(a.call) : "Book a call"}</button></div>` : ""}`);
}

async function leadDrawer(t) {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)";
  const d = await api(`/api/outreach?company=${encodeURIComponent(t.dataset.outreach)}&vendor=${encodeURIComponent(v)}`);
  const done = (S.state.outreach || {})[t.dataset.outreach];
  openDrawer(`${drawerHead(`Lead: ${t.dataset.outreach}`, `${t.dataset.domain} · not a customer · ${t.dataset.posts} job posts name ${short(v)}`)}
    <div class="drawer-body"><div><p class="section-title">Offer the CRM agent will send</p><pre class="draft">${esc(d.draft)}</pre></div><div class="note">Evidence comes only from public job posts. The CRM applies its own consent and opt-out rules.</div></div>
    <div class="drawer-foot"><span class="spacer"></span><button class="btn" data-close>Close</button>${done ? "" : `<button class="btn btn-primary" data-approve-lead="${esc(t.dataset.outreach)}" data-domain="${esc(t.dataset.domain)}" data-posts="${t.dataset.posts}">Approve and send to CRM</button>`}</div>`);
}

// ---------- events ----------
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-run],[data-cid],[data-close],[data-outreach],[data-approve-lead],[data-al],[data-tab],[data-band],#approveAll,#showAll");
  if (!t) return;
  try {
    if (t.dataset.al) {
      if (t.dataset.al === "correction") {
        const a = S.state.alerts.find((x) => x.id === t.dataset.id);
        openDrawer(`${drawerHead(`Send correction to ${a.name}`, "Goes to the same people as the alert")}
          <div class="drawer-body"><label class="field">Message<textarea class="input" id="corrNote" rows="5" style="height:auto;padding:var(--s3)">Update: our records show you already rotated the integration tokens. Please ignore that item.</textarea></label></div>
          <div class="drawer-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-al="sendcorr" data-id="${a.id}">Send correction</button></div>`);
        return;
      }
      if (t.dataset.al === "sendcorr") { await post(`/api/alerts/${t.dataset.id}/correction`, { note: $("#corrNote").value }); closeDrawer(); toast("Correction sent"); }
      else { await post(`/api/alerts/${t.dataset.id}/${t.dataset.al}`); toast(t.dataset.al === "call" ? "Call booked" : "Approved and sent"); if (t.closest(".drawer")) closeDrawer(); }
      return tick0();
    }
    if (t.dataset.tab) { S.inboxTab = t.dataset.tab; return render(); }
    if (t.dataset.band) { S.band = t.dataset.band; return render(); }
    if (t.id === "approveAll") { await post("/api/alerts/approve-all"); toast("All approved and sent"); return tick0(); }
    if (t.id === "showAll") { S.showAll = true; return render(); }
    if (t.dataset.run) { S.selRun = t.dataset.run; return render(); }
    if (t.dataset.cid && !t.closest(".drawer")) return customerDrawer(t.dataset.cid);
    if (t.hasAttribute("data-close")) return closeDrawer();
    if (t.dataset.outreach) return leadDrawer(t);
    if (t.dataset.approveLead) { const r = await post("/api/outreach/approve", { company: t.dataset.approveLead, domain: t.dataset.domain, posts: +t.dataset.posts }); closeDrawer(); toast(r.status); return tick0(); }
  } catch (err) { toast("Something went wrong: " + err.message.slice(0, 80)); }
});

$("#signalForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = $("#signalInput").value.trim() || "Salesloft Drift breached";
  await post("/api/signal", { text: v, source: "Reported by the underwriter" });
  $("#signalInput").value = ""; location.hash = "#live"; toast(`Checking the book for: ${v}`); tick0();
});
$("#custSearch").addEventListener("input", (e) => { S.q = e.target.value.toLowerCase(); render(); });

const drop = $("#drop"), fin = $("#fileInput");
fin.onchange = () => { S.files = [...fin.files]; render(); };
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { S.files = [...e.dataTransfer.files]; render(); });
$("#submitBtn").onclick = async () => {
  const fd = new FormData(); S.files.forEach((f) => fd.append("files", f)); fd.append("company", $("#company").value);
  const { run } = await api("/api/intake", { method: "POST", body: fd });
  S.selRun = run; S.files = []; fin.value = ""; toast("Reading files"); tick0();
};
$("#resetBtn").onclick = async () => { await post("/api/reset"); S.selRun = null; S.outside = {}; S.follow = null; await refreshBook(); await tick0(); toast("Demo reset"); };

(async () => { paintIcons(); await refreshBook(); route(); tick(); })();

// Keep sticky table headers just below the page header, whatever its height.
new ResizeObserver(([e]) => document.documentElement.style.setProperty("--top-h", e.target.offsetHeight + "px")).observe(document.querySelector(".top"));
