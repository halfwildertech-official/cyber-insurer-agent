// Vendor Exposure dashboard. Plain JS, no build step.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (v) => (v || "").split(" (")[0];

const ICONS = {
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 01-2 2H4a2 2 0 01-2-2v-6z"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  refresh: '<path d="M21 12a9 9 0 11-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  upload: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  play: '<path d="M6 4l14 8-14 8z"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  loader: '<path d="M12 3a9 9 0 109 9"/>',
  file: '<path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6"/>',
  message: '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
  minus: '<path d="M5 12h14"/>',
};
const ic = (n, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ""}</svg>`;
const paintIcons = (root = document) => root.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = ic(el.dataset.icon, el.classList.contains("ic") ? 20 : 16); el.removeAttribute("data-icon"); });

const S = { book: null, runs: [], state: {}, selRun: null, files: [], outside: {}, view: "overview" };

const api = async (path, opts = {}) => {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error((await r.text()) || r.statusText);
  return r.json();
};
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }

const BAND = { Urgent: "b-red", Watch: "b-amber", Low: "", Resolved: "b-green" };
const band = (b) => `<span class="badge ${BAND[b] ?? ""}">${esc(b)}</span>`;
const RUNSTAT = { running: ["b-blue", "Running"], done: ["b-green", "Done"], warn: ["b-red", "Needs attention"], failed: ["b-red", "Failed"] };
const runBadge = (r) => { const [c, l] = RUNSTAT[r.status] || ["", r.status]; return `<span class="badge ${c}">${l}</span>`; };

// ---------- routing ----------
const VIEWS = {
  overview: ["Overview", "Your insured book at a glance"],
  intake: ["Intake", "Customers submit their compliance pack; the agent processes it automatically"],
  incidents: ["Incidents", "Vendor breaches matched against each customer's duties"],
  market: ["Market signal", "Real Crustdata job data on companies outside the book"],
  customers: ["Customers", "Every customer file the agent has read"],
  activity: ["Activity", "Audit trail"],
};
function route() {
  const v = (location.hash.slice(1) || "overview").split("?")[0];
  S.view = VIEWS[v] ? v : "overview";
  document.querySelectorAll(".view").forEach((el) => (el.hidden = el.id !== "view-" + S.view));
  document.querySelectorAll(".nav a").forEach((a) => (a.dataset.view === S.view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $("#pageTitle").textContent = VIEWS[S.view][0];
  $("#pageSub").textContent = VIEWS[S.view][1];
  if (S.view === "market") loadMarket();
  render();
}
window.addEventListener("hashchange", route);

// ---------- data ----------
async function refreshBook() { S.book = await api("/api/book"); }
async function tick() {
  try {
    const [runs, state] = await Promise.all([api("/api/runs"), api("/api/state")]);
    const wasRunning = S.runs.some((r) => r.status === "running");
    if (runs[0] && S.runs[0] && runs[0].id !== S.runs[0].id) S.selRun = runs[0].id;
    if (runs[0] && runs[0].kind === "incident" && runs[0].status === "running" && S.autoJump !== runs[0].id) { S.autoJump = runs[0].id; S.selRun = runs[0].id; if (S.view !== "intake") location.hash = "#intake"; }
    if (S.autoJump && runs[0]?.id === S.autoJump && runs[0].status !== "running" && S.jumped !== S.autoJump) { S.jumped = S.autoJump; setTimeout(() => (location.hash = "#incidents"), 1500); }
    S.runs = runs; S.state = state;
    const running = runs.some((r) => r.status === "running");
    if (wasRunning && !running) await refreshBook();
    render();
    setTimeout(tick, running ? 500 : 2500);
  } catch (e) { setTimeout(tick, 3000); }
}

// ---------- render ----------
function render() {
  if (!S.book) return;
  const res = S.state.result;
  $("#modeLabel").textContent = S.book.mode;
  const due = S.state.news_due;
  $("#watchChip").textContent = due != null ? `News notice arriving in ${due}s` : `Watching vendor news · CISA KEV`;
  $("#watchChip").className = "badge " + (due != null ? "b-amber" : "b-green");
  $("#navCust").textContent = S.book.customers.length;
  const active = S.runs.filter((r) => r.status === "running").length;
  $("#navIntake").innerHTML = active ? `<span class="badge b-blue plain">${active}</span>` : "";
  const urgentOpen = res ? res.rows.filter((r) => r.band === "Urgent").length : 0;
  $("#navInc").innerHTML = urgentOpen ? `<span class="badge b-red plain">${urgentOpen}</span>` : "";
  ({ overview: renderOverview, intake: renderIntake, incidents: renderIncidents, customers: renderCustomers, activity: renderActivity, market: renderMarket })[S.view]?.();
}

function renderOverview() {
  const b = S.book, res = S.state.result;
  const urgent = res ? res.rows.filter((r) => r.band === "Urgent").length : 0;
  $("#kpis").innerHTML = [
    ["Customers in book", b.customers.length, `${b.customers.reduce((a, c) => a + c.records_held, 0).toLocaleString()} records insured`],
    ["Vendors mapped", b.vendors.length, `${b.vendors.filter((v) => v.duties).length} with a duty list on file`],
    ["Urgent customers", urgent, res ? `${res.exposed} exposed to ${short(res.vendor)}` : "No open incident", urgent ? "alert" : ""],
    ["Extraction accuracy", `${b.accuracy.control_pct}%`, `${b.accuracy.control_results_correct} control results vs answer key`],
  ].map(([l, v, f, cls]) => `<div class="card kpi ${cls || ""}"><div class="label">${l}</div><div class="value">${v}</div><div class="foot">${esc(f)}</div></div>`).join("");

  $("#ovIncident").innerHTML = res ? `
    <div class="inc-head" style="padding:var(--s4) var(--s5)">
      <div class="inc-icon">${ic("alert", 20)}</div>
      <div><h2>${esc(short(res.vendor))} breach</h2><div class="muted" style="font-size:var(--fs-sm)">${esc(res.category)} · ${esc(res.signal?.source || "")} at ${esc(res.signal?.t || "")}</div></div>
      <div class="inc-stats"><div><b>${res.exposed}</b><span>exposed</span></div><div><b style="color:var(--red)">${urgent}</b><span>urgent</span></div></div>
    </div>
    <ul class="list">${res.rows.slice(0, 4).map((r) => `<li><div class="grow"><div class="cell-title">${esc(r.name)}</div><div class="cell-sub wrap">${esc(r.industry)} · ${r.failed} of ${r.duties.length} duties failed</div></div>${band(r.band)}</li>`).join("")}</ul>`
    : `<div class="empty"><strong>No open incident</strong>Run a breach signal from the top bar, for example “Salesloft Drift”.</div>`;

  $("#ovRuns").innerHTML = S.runs.length ? `<ul class="list">${S.runs.slice(0, 5).map((r) => `
      <li><span class="muted">${ic(r.kind === "intake" ? "inbox" : "alert")}</span><div class="grow"><div class="cell-title">${esc(r.title)}</div>
      <div class="cell-sub">${({ intake: "Intake", incident: "Breach", warning: "Shared warning" })[r.kind]} · ${esc(r.started)}</div></div>${runBadge(r)}</li>`).join("")}</ul>`
    : `<div class="empty"><strong>No runs yet</strong>Submit a compliance pack or run a breach signal.</div>`;

  $("#ovVendors").innerHTML = `<table class="table"><thead><tr><th>Vendor</th><th class="r">Customers</th><th class="r">Duties on file</th></tr></thead><tbody>
    ${b.vendors.slice(0, 10).map((v) => `<tr><td class="cell-title">${esc(short(v.vendor))}</td><td class="r num">${v.customers.length}</td><td class="r num">${v.duties || "—"}</td></tr>`).join("")}</tbody></table>`;

  const GAPC = { "Expired report": "b-amber", "Qualified opinion": "b-red", "Undeclared vendor": "b-blue" };
  $("#ovGaps").innerHTML = b.gaps.length ? `<ul class="list">${b.gaps.map((g) => `<li><div class="grow"><div class="cell-title">${esc(g.name)}</div><div class="cell-sub wrap">${esc(g.detail)}</div></div><span class="badge ${GAPC[g.type] || ""}">${esc(g.type)}</span></li>`).join("")}</ul>` : `<div class="empty">No gaps found.</div>`;
}

function stepsHtml(run) {
  const icon = { done: "check", warn: "alert", failed: "x", running: "loader", pending: "dot", skipped: "minus" };
  return `<ol class="steps">${run.steps.map((s) => `
    <li class="step ${s.status}"><span class="dot">${ic(icon[s.status] || "dot", 14)}</span>
      <div><div class="t">${esc(s.title)}</div>${s.detail ? `<div class="d">${esc(s.detail)}</div>` : ""}</div>
      <span class="ms">${s.ms != null ? (s.ms / 1000).toFixed(1) + "s" : ""}</span></li>`).join("")}</ol>`;
}
const pct = (r) => Math.round(100 * r.steps.filter((s) => !["pending", "running"].includes(s.status)).length / r.steps.length);

function renderIntake() {
  const runs = S.runs;
  if (!S.selRun && runs[0]) S.selRun = runs[0].id;
  $("#runList").innerHTML = runs.length ? runs.map((r) => `
    <li class="run" data-run="${r.id}" aria-selected="${r.id === S.selRun}">
      <span class="muted">${ic(r.kind === "intake" ? "file" : "alert")}</span>
      <div style="min-width:0"><div class="t">${esc(r.title)}</div><div class="s">${({ intake: "Intake", incident: "Breach", warning: "Shared warning" })[r.kind]} · ${esc(r.started)}</div>
      ${r.status === "running" ? `<div class="progress"><i style="width:${pct(r)}%"></i></div>` : ""}</div>${runBadge(r)}</li>`).join("")
    : `<li class="empty">No runs yet.</li>`;
  const run = runs.find((r) => r.id === S.selRun);
  $("#runDetail").innerHTML = run ? `
    <div class="card-head"><h2>${esc(run.title)}</h2><span class="sub">${run.kind === "intake" ? "Intake" : "Breach signal"} · started ${esc(run.started)}${run.ms ? ` · ${(run.ms / 1000).toFixed(1)}s` : ""}</span><span class="right">${runBadge(run)}</span></div>
    ${stepsHtml(run)}
    ${run.summary?.flag === "Urgent" ? `<div class="card-body" style="border-top:1px solid var(--border)"><div class="row"><span class="badge b-red">Urgent</span><span>${esc(run.summary.name)} joined the open incident.</span><span class="spacer"></span><a class="btn btn-sm" href="#incidents">Open incident</a></div></div>` : ""}
    ${run.summary?.vendor ? `<div class="card-body" style="border-top:1px solid var(--border)"><div class="row"><span>${run.summary.exposed} exposed, ${run.summary.urgent} urgent.</span><span class="spacer"></span><a class="btn btn-sm" href="#incidents">Open incident</a></div></div>` : ""}`
    : `<div class="empty"><strong>Nothing selected</strong>Runs appear here with every step as it happens.</div>`;
  $("#chosen").innerHTML = S.files.map((f) => `<span class="filechip">${ic("file", 14)}${esc(f.name)} <span class="muted">${Math.max(1, Math.round(f.size / 1024))} KB</span></span>`).join("");
  $("#submitBtn").disabled = !S.files.length;
  if (S.book.holdout) { $("#sampleDl").href = "/samples/" + S.book.holdout; $("#portalLink").href = "/portal?c=" + S.book.holdout_id; }
}

function renderIncidents() {
  const res = S.state.result;
  $("#incBody").hidden = !res;
  $("#incEmpty").innerHTML = res ? "" : `<div class="card"><div class="empty"><strong>No open incident</strong>When a vendor breach signal arrives, the agent finds every exposed customer and checks their duties. Try “Salesloft Drift” in the top bar.</div></div>`;
  if (!res) return;
  const urgent = res.rows.filter((r) => r.band === "Urgent").length;
  const resolved = res.rows.filter((r) => r.band === "Resolved").length;
  $("#incHead").innerHTML = `<div class="inc-head">
    <div class="inc-icon">${ic("alert", 22)}</div>
    <div><h2>${esc(short(res.vendor))} breach</h2>
      <div class="muted" style="font-size:var(--fs-sm)">${esc(res.category)} · detected from ${esc(res.signal?.source || "")} at ${esc(res.signal?.t || "")} ·
      ${res.kev?.length ? `<span class="badge b-red plain">CISA KEV ${esc(res.kev[0].cve)}</span>` : "no CVE"}</div>
      <div style="margin-top:6px;font-size:var(--fs-sm)">Attack path: <span class="path">${esc(res.attack || "")}</span></div></div>
    <div class="inc-stats"><div><b>${res.exposed}</b><span>exposed of ${res.book_size}</span></div><div><b style="color:var(--red)">${urgent}</b><span>urgent</span></div><div><b style="color:var(--green)">${resolved}</b><span>resolved</span></div></div></div>`;

  $("#incTable").innerHTML = `<thead><tr><th>Customer</th><th>Exposure</th><th>Duties</th><th>Score</th><th>Priority</th><th>Alert and reply</th></tr></thead><tbody>
    ${res.rows.slice(0, S.showAll ? 999 : 25).map((r) => `<tr class="click ${r.band === "Resolved" ? "resolved" : ""}" data-cid="${r.cid}">
      <td><div class="cell-title">${esc(r.name)}</div><div class="cell-sub">${esc(r.industry)} · ${r.records_held.toLocaleString()} records</div></td>
      <td><span class="badge ${r.label === "Likely" ? "" : "b-blue"} plain">${r.label}</span>${r.undeclared_vendor ? `<div class="cell-sub">Not declared</div>` : ""}</td>
      <td class="num" style="white-space:nowrap">${r.failed ? `<span style="color:var(--red);font-weight:500">${r.failed} failed</span>` : `<span class="muted">0 failed</span>`}<div class="cell-sub">${r.not_evidenced} missing of ${r.duties.length}</div></td>
      <td><div class="score ${r.band === "Urgent" ? "u" : r.band === "Watch" ? "w" : ""}"><span class="bar"><i style="width:${Math.min(100, r.score)}%"></i></span><b>${r.score}</b></div></td>
      <td>${band(r.band)}</td>
      <td class="cell-sub">${r.ack ? `<b style="color:var(--green)">Replied ${esc(r.ack.status)}</b> · ${esc(r.ack.t)}${r.ack.proof ? "<br>proof attached" : ""}` : alertLabel(r.cid)}</td></tr>`).join("")}</tbody>
    ${res.rows.length > 25 && !S.showAll ? `<tbody><tr><td colspan="6" style="text-align:center"><button class="btn btn-sm" id="showAll">Show all ${res.rows.length}</button></td></tr></tbody>` : ""}`;

  const al = S.state.alerts || [], wait = al.filter((x) => x.status === "waiting for underwriter"), sentA = al.filter((x) => x.status === "sent");
  const tab = S.inboxTab || (wait.length ? "wait" : "sent");
  const item = (x) => `<div class="inbox-item"><div class="row"><b>${esc(x.name)}</b>${band(x.band)}<span class="badge plain">${esc(x.label)}</span><span class="spacer"></span><span class="cell-sub">${esc(x.t)}</span></div>
      <div class="cell-sub wrap">${x.status === "sent" ? `${esc(x.channel)} to ${esc(x.to)}${x.approved_by ? " · approved by you" : " · sent automatically"}` : "Mentioned only: check before it goes to the customer"} · ${x.failed} of ${x.duties} duties failed</div>
      ${x.reply ? `<div class="cell-sub" style="color:var(--green)">Customer replied: ${esc(x.reply.status)}${x.reply.proof ? " (proof attached)" : ""}</div>` : ""}
      ${x.correction ? `<div class="cell-sub">Correction sent: ${esc(x.correction)}</div>` : ""}
      <div class="acts">${x.status === "waiting for underwriter" ? `<button class="btn btn-sm btn-primary" data-al="approve" data-id="${x.id}">Approve and send</button>` : ""}
        <button class="btn btn-sm" data-al="call" data-id="${x.id}" ${x.call ? "disabled" : ""}>${x.call ? esc(x.call) : "Book a call"}</button>
        <button class="btn btn-sm" data-al="correction" data-id="${x.id}">Send correction</button></div></div>`;
  $("#inbox").innerHTML = `<div class="card-head"><h2>Underwriter inbox</h2><span class="right">${wait.length ? `<button class="btn btn-sm" id="approveAll">Approve all ${wait.length}</button>` : ""}</span></div>
    <div class="tabs"><button class="tab" data-tab="wait" aria-selected="${tab === "wait"}">Needs you (${wait.length})</button><button class="tab" data-tab="sent" aria-selected="${tab === "sent"}">Sent copies (${sentA.length})</button></div>
    <div class="scroll" style="max-height:520px">${(tab === "wait" ? wait : sentA).map(item).join("") || `<div class="empty">Nothing here.</div>`}</div>
    <div class="card-body note" style="border-top:1px solid var(--border)">Likely + Urgent go straight to the customer's CISO, CEO and CTO on Slack. Likely + Watch go by email. Mentioned waits for you.</div>`;

  const w = (S.state.warnings || [])[0];
  $("#warnCard").hidden = !w;
  if (w) $("#warnCard").innerHTML = `<div class="card-head"><h2>Shared warning</h2><span class="right"><span class="badge b-amber plain">Synthetic sample</span></span></div>
    <div class="card-body stack" style="gap:var(--s2)"><div class="cell-title wrap">${esc(w.title)}</div>
      <div class="cell-sub wrap">Reported by ${esc(w.peer)} · reporter never shown · ${esc(w.t)}</div>
      <div class="row"><span class="badge b-blue plain">Sent to ${w.matched} customers</span><span class="badge b-green plain">${w.done} done</span></div></div>`;
  const run = S.runs.find((r) => r.kind === "incident" && r.summary?.vendor === res.vendor) || S.runs.find((r) => r.kind === "incident");
  $("#incRun").innerHTML = run ? `<div class="card-head"><h2>How the agent got here</h2><span class="right">${runBadge(run)}</span></div>${stepsHtml(run)}` : "";
}

function alertLabel(cid) {
  const a = (S.state.alerts || []).find((x) => x.cid === cid);
  if (!a) return "—";
  if (a.status === "waiting for underwriter") return `<span style="color:var(--amber)">Waiting for you</span>`;
  return `${esc(a.channel)} · ${a.channel === "Slack" ? "execs" : esc(a.to)}`;
}

function renderCustomers() {
  const b = S.book;
  $("#custSub").textContent = `${b.customers.length} customers · read by ${b.mode}`;
  $("#custBody").innerHTML = `<table class="table"><thead><tr><th>Customer</th><th>Data held</th><th>Frameworks</th><th class="r">Vendors</th><th>Report</th></tr></thead><tbody>
    ${b.customers.map((c) => `<tr><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${c.id} · ${esc(c.industry)} · ${c.headcount.toLocaleString()} staff</div></td>
      <td><div>${esc(c.data_type)}</div><div class="cell-sub num">${c.records_held.toLocaleString()} records</div></td>
      <td><div class="chips">${c.frameworks.map((f) => `<span class="badge plain">${esc(f)}</span>`).join("")}</div></td>
      <td class="r num">${c.vendors.length}</td>
      <td><span class="badge ${c.opinion === "qualified" ? "b-red" : "b-green"} plain">${esc(c.opinion)}</span><div class="cell-sub">Period ends ${esc(c.period_end)}</div></td></tr>`).join("")}</tbody></table>`;
}

function renderActivity() {
  const ev = S.state.events || [];
  $("#actBody").innerHTML = ev.length ? `<table class="table"><thead><tr><th style="width:110px">Time</th><th>Event</th></tr></thead><tbody>${ev.map((e) => `<tr><td class="mono muted">${esc(e.t)}</td><td>${esc(e.msg)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No activity yet.</div>`;
}

async function loadMarket() {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)";
  if (!S.outside[v]) { S.outside[v] = await api("/api/outside?vendor=" + encodeURIComponent(v)); }
  renderMarket();
}
function renderMarket() {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)", d = S.outside[v];
  $("#mkTitle").textContent = `Free exposure-check offers: companies outside the book using ${short(v)}`;
  if (!d) { $("#mkBody").innerHTML = `<div class="empty">Loading…</div>`; return; }
  const victims = d.companies.filter((c) => c.later_named_victim).length;
  $("#mkSub").textContent = `${d.source} · ${(d.total_posts || 0).toLocaleString()} job posts`;
  $("#mkBody").innerHTML = d.companies.length ? `
    ${victims ? `<div class="card-body" style="border-bottom:1px solid var(--border)"><span class="badge b-red">${victims} of these were later publicly named as victims</span></div>` : ""}
    <div class="scroll" style="max-height:620px"><table class="table"><thead><tr><th>Company</th><th class="r">Job posts naming ${esc(short(v))}</th><th>Public record</th><th>Offer</th><th></th></tr></thead><tbody>
    ${d.companies.map((c) => `<tr><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${esc(c.domain)}</div></td><td class="r num">${c.posts}</td>
      <td>${c.later_named_victim ? `<span class="badge b-red">${esc(c.later_named_victim)}</span>` : `<span class="muted">—</span>`}</td>
      <td>${(S.state.outreach || {})[c.name] ? `<span class="badge b-green">Approved, queued</span>` : `<span class="badge plain">Draft ready</span>`}</td>
      <td class="r"><button class="btn btn-sm" data-outreach="${esc(c.name)}">Review</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">No market data for this vendor.</div>`;
}

// ---------- drawer ----------
function openDrawer(html) { const d = $("#drawer"); d.innerHTML = html; d.classList.add("open"); d.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open"); }
function closeDrawer() { $("#drawer").classList.remove("open"); $("#drawer").setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open"); }
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());

function customerDrawer(cid) {
  const r = S.state.result.rows.find((x) => x.cid === cid);
  const RES = { done: "b-green", failed: "b-red", "not evidenced": "b-amber" };
  openDrawer(`
    <div class="drawer-head"><div><h3>${esc(r.name)}</h3><div class="muted" style="font-size:var(--fs-sm)">${esc(r.industry)} · ${cid}</div></div><span class="spacer"></span>${band(r.band)}<button class="btn btn-ghost btn-sm" data-close aria-label="Close">${ic("x")}</button></div>
    <div class="drawer-body">
      <dl class="kv"><dt>Score</dt><dd class="num"><b>${r.score}</b> of 100</dd><dt>Exposure</dt><dd>${r.label}${r.undeclared_vendor ? " · vendor not declared in their file" : ""}</dd>
        <dt>Data held</dt><dd>${r.records_held.toLocaleString()} records of ${esc(r.data_type)}</dd><dt>Impact weight</dt><dd class="num">${r.impact}</dd></dl>
      <div><p class="section-title">Why they are exposed</p><div class="stack" style="gap:var(--s2)">${r.evidence.map((e) => `<div class="quote">${esc(e.quote)}<div class="cell-sub">${esc(e.source)}</div></div>`).join("")}</div></div>
      <div><p class="section-title">Vendor duties</p><div class="stack" style="gap:var(--s2)">${r.duties.map((d) => `<div class="duty"><div class="top-line"><span class="mono muted">${esc(d.id)}</span><span class="spacer"></span><span class="badge ${RES[d.result] || ""}">${esc(d.result)}</span></div><div>${esc(d.text)}</div><div class="cell-sub">${esc(d.evidence)}</div></div>`).join("")}</div></div>
      ${r.fix.length ? `<div><p class="section-title">What to fix</p><ol style="margin:0;padding-left:18px">${r.fix.map((f) => `<li>${esc(f)}</li>`).join("")}</ol></div>` : ""}
      ${r.ack ? `<div><p class="section-title">Customer reply</p><div>${esc(r.ack.status)} at ${esc(r.ack.t)}${r.ack.proof ? ` · proof: ${esc(r.ack.proof)}` : ""}</div></div>` : ""}
    </div>
    <div class="drawer-foot"><span class="note" style="align-self:center">${esc(alertLabel(cid).replace(/<[^>]+>/g, ""))}</span><span class="spacer"></span>
      ${(S.state.alerts || []).find((x) => x.cid === cid) ? `<button class="btn" data-al="correction" data-id="${(S.state.alerts || []).find((x) => x.cid === cid).id}">Send correction</button><button class="btn btn-primary" data-al="call" data-id="${(S.state.alerts || []).find((x) => x.cid === cid).id}">Book a call</button>` : ""}</div>`);
  $("#drawer").dataset.cid = cid;
}

async function outreachDrawer(company) {
  const v = S.state.result?.vendor || "Salesloft (incl. Drift)";
  const d = await api(`/api/outreach?company=${encodeURIComponent(company)}&vendor=${encodeURIComponent(v)}`);
  openDrawer(`<div class="drawer-head"><div><h3>Outreach to ${esc(company)}</h3><div class="muted" style="font-size:var(--fs-sm)">Not a customer · draft only</div></div><span class="spacer"></span><button class="btn btn-ghost btn-sm" data-close aria-label="Close">${ic("x")}</button></div>
    <div class="drawer-body"><pre class="draft">${esc(d.draft)}</pre><div class="note">Based only on public job listings. Nothing is sent without approval.</div></div>
    <div class="drawer-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-approve-outreach="${esc(company)}">Approve and send</button></div>`);
}

// ---------- events ----------
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-run],[data-cid],[data-close],[data-outreach],[data-approve-outreach],[data-al],[data-tab],#approveAll,#showAll");
  if (!t) return;
  if (t.dataset.al) {
    if (t.dataset.al === "correction") {
      const a = S.state.alerts.find((x) => x.id === t.dataset.id);
      openDrawer(`<div class="drawer-head"><div><h3>Send correction to ${esc(a.name)}</h3><div class="muted" style="font-size:var(--fs-sm)">Goes to the same people as the alert</div></div><span class="spacer"></span><button class="btn btn-ghost btn-sm" data-close aria-label="Close">${ic("x")}</button></div>
        <div class="drawer-body"><label class="field">Message<textarea class="input" id="corrNote" rows="5" style="height:auto;padding:var(--s3)">Update: our records show you completed the token rotation duty. Please ignore that item.</textarea></label></div>
        <div class="drawer-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-al="sendcorr" data-id="${a.id}">Send correction</button></div>`);
      return;
    } else if (t.dataset.al === "sendcorr") {
      await post(`/api/alerts/${t.dataset.id}/correction`, { note: $("#corrNote").value }); closeDrawer(); toast("Correction sent");
    } else { await post(`/api/alerts/${t.dataset.id}/${t.dataset.al}`); toast(t.dataset.al === "call" ? "Call booked" : "Approved and sent"); }
    return tick0();
  }
  if (t.dataset.tab) { S.inboxTab = t.dataset.tab; return render(); }
  if (t.id === "approveAll") { for (const x of S.state.alerts.filter((x) => x.status === "waiting for underwriter")) await post(`/api/alerts/${x.id}/approve`); toast("All approved and sent"); return tick0(); }
  if (t.id === "showAll") { S.showAll = true; return render(); }
  if (t.dataset.run) { S.selRun = t.dataset.run; render(); }
  else if (t.dataset.cid && !t.closest(".drawer")) customerDrawer(t.dataset.cid);
  else if (t.hasAttribute("data-close")) closeDrawer();
  else if (t.dataset.outreach) outreachDrawer(t.dataset.outreach);
  else if (t.hasAttribute("data-approve-outreach")) { await post("/api/outreach/approve", { company: t.dataset.approveOutreach }); closeDrawer(); toast("Outreach approved and queued"); tick0(); }
});
async function tick0() { S.state = await api("/api/state"); S.runs = await api("/api/runs"); render(); }

async function runSignal() {
  const v = $("#signalInput").value.trim() || "Salesloft Drift breached";
  const { run } = await post("/api/signal", { text: v, source: "Typed notice" });
  S.selRun = run; location.hash = "#intake"; toast(`Checking: ${v}`); tick0();
}
$("#signalBtn").onclick = runSignal;
$("#signalInput").addEventListener("keydown", (e) => e.key === "Enter" && runSignal());

const drop = $("#drop"), fin = $("#fileInput");
fin.onchange = () => { S.files = [...fin.files]; render(); };
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { S.files = [...e.dataTransfer.files]; render(); });
$("#submitBtn").onclick = async () => {
  const fd = new FormData(); S.files.forEach((f) => fd.append("files", f)); fd.append("company", $("#company").value);
  const { run } = await api("/api/intake", { method: "POST", body: fd });
  S.selRun = run; S.files = []; fin.value = ""; toast("Intake started"); tick0();
};
$("#resetBtn").onclick = async () => { await post("/api/reset"); S.selRun = null; S.outside = {}; await refreshBook(); await tick0(); toast("Demo reset"); };

(async () => {
  paintIcons();
  await refreshBook();
  route();
  tick();
})();
