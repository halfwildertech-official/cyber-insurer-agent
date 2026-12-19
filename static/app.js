// Cyber Insurer Agent: insurer dashboard. Plain JS, no build step. Icons and helpers come from icons.js.
const $ = (s, el = document) => el.querySelector(s);
const S = { book: null, runs: [], state: {}, selRun: null, files: [], outside: {}, view: "live", band: "All", q: "" };

const api = async (path, opts = {}) => { const r = await fetch(path, opts); if (!r.ok) throw new Error((await r.text()) || r.statusText); return r.json(); };
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }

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
  exposed: ["Customers at risk", "Which insured companies use the hacked supplier, what they must fix, and who has proved it"],
  runs: ["Agent runs", "Every run, step by step"],
  leads: ["CRM leads", "Companies we don't insure yet that use the hacked supplier"],
  book: ["Customers", "Every insured company and the security file the agent read"],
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
  const c = counts(), res = c.res, w = (S.state.warnings || [])[0];
  const intake = S.runs.find((r) => r.kind === "intake"), inc = S.runs.find((r) => r.kind === "incident");
  const book = S.state.book_size ?? S.book.customers.length;
  const x = res?.explain || {};
  const fixedRow = res?.rows.find((r) => r.band === "Resolved");
  let ch = 1, title, body = [], next = "";
  if (!intake && !inc) {
    title = "This is a cyber insurer's control room";
    body = [`The insurer covers ${book} companies against hacks. Each one sends a security file (a SOC 2: an outside auditor's report on how the company protects its data).`,
      "The agent reads every file and remembers which outside software each company depends on, like its login service, its email, its sales tools."];
    next = "<b>Next:</b> a customer uploads its security file in the customer portal.";
  } else if (!inc) {
    ch = 1; title = `${intake.summary?.name || "A customer"} just sent its security file`;
    body = [intake.status === "running" ? "The agent is reading it now. Watch the steps on the right." : `The agent read it, listed the software they rely on, and replied to them: “${intake.summary?.reply || ""}”`,
      `Now all ${book} customers are on file. The agent keeps watching the news and the US government's list of actively exploited flaws for any hack of a supplier they share.`];
    next = S.state.news_due != null ? `<b>Next:</b> a hack notice arrives in about ${S.state.news_due} seconds.` : "<b>Next:</b> a supplier gets hacked.";
  } else if (inc.status === "running" || !res) {
    ch = 2; title = x.vendor ? `A supplier was hacked: ${x.vendor}` : "A hack notice just arrived";
    body = [x.what || "The agent is reading the notice to work out which supplier was hacked.", x.happened || "", "The agent is now checking every customer to see who uses it."].filter(Boolean);
    next = "<b>Next:</b> the list of customers at risk.";
  } else if (inc.summary && inc.summary.known === false) {
    ch = 2; title = "No customer uses the company in this notice";
    body = ["The agent read the notice, found no supplier that any of our customers uses, and sent no alert. No false alarm."];
  } else if (!fixedRow) {
    ch = c.al.length ? 4 : 3; title = `${res.exposed} of ${book} customers use ${x.vendor || short(res.vendor)}. ${c.urgent} need action now.`;
    body = [`${x.what || ""} ${x.happened || ""}`.trim(),
      `The agent found who uses it from three places: the customer's own security file, public job posts (via Crustdata) and reports shared by other customers. Then it checked who skipped the safety steps ${x.vendor || "the supplier"} asks its customers to take. Those ${c.urgent} go to the top.`,
      c.al.length ? `The most at-risk customers were warned automatically on Slack (their security head, CEO and CTO). Weaker matches wait for the underwriter to approve.` : ""].filter(Boolean);
    next = "<b>Next:</b> a warned customer fixes the problem and sends proof from the portal.";
  } else if (!w) {
    ch = 4; title = `${fixedRow.name} fixed it and sent proof`;
    body = ["The customer did the steps in the alert and attached proof. Their row turned green, so the underwriter knows this risk is closed without a phone call."];
    next = "<b>Next:</b> lessons from one customer protect the others.";
  } else {
    ch = 5; title = `One customer's warning now protects ${w.matched} others`;
    body = [`A customer reported something suspicious (here: “${w.title}”). The agent removed their name and sent the warning, with what to do, to every customer with the same setup. Like herd immunity: one company's bad day becomes everyone's early warning.`,
      "Companies outside the book that use the same supplier show up under CRM leads, where a person approves any outreach."];
    next = "Sample data: customer companies are made up; the suppliers and the real hack are real.";
  }
  const names = ["Customer sends file", "A supplier is hacked", "Find who's at risk", "Warn and fix", "Share the lesson"];
  $("#story").innerHTML = `<div class="chapters">${names.map((n, i) => `<span class="ch ${i + 1 < ch ? "done" : i + 1 === ch ? "now" : ""}"><b>${i + 1 < ch ? "✓" : i + 1}</b>${n}</span>`).join("")}</div>
    <h2>${esc(title)}</h2>${body.map((b) => `<p>${esc(b)}</p>`).join("")}${next ? `<div class="next">${next}</div>` : ""}`;
}

function renderLive() {
  renderStory();
  const c = counts(), res = c.res, w = (S.state.warnings || [])[0];
  const kpi = (l, v, f, cls = "") => `<div class="card kpi ${cls}"><div class="label">${l}</div><div class="value">${v}</div><div class="foot">${esc(f)}</div></div>`;
  $("#kpis").innerHTML = [
    kpi("Customers insured", S.state.book_size ?? S.book.customers.length, "Security files on record"),
    kpi("Use the hacked supplier", res ? res.exposed : 0, res ? `${short(res.vendor)}` : "No hack yet"),
    kpi("Need action now", c.urgent, res ? "Skipped safety steps, lots of data" : "—", c.urgent ? "alert" : ""),
    kpi("Warnings sent", c.auto + c.approved, c.waiting ? `${c.waiting} waiting for the underwriter` : "Slack and email to the customer"),
    kpi("Fixed with proof", c.proofs, c.resolved ? `${c.resolved} customer${c.resolved > 1 ? "s" : ""} closed` : "Customers reply in the portal"),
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
      intake ? st(intake.status === "running" ? "running" : "done", "Security file uploaded", intake.summary?.name ? `${intake.summary.name}` : "Reading…") : st("waiting", "Security file uploaded", "Waiting for a customer"),
      intake?.summary?.reply ? st("done", "Agent replied", intake.summary.reply) : st("waiting", "Agent replied", "Waiting"),
    ] },
    { n: 2, title: "Insurer agent", who: "Automatic", stages: [
      fromRun(inc, "signal", "Hack detected", res ? `${short(res.vendor)} · ${res.signal?.source || ""}` : ""),
      fromRun(inc, "exposed", `${S.state.book_size ?? 300} customers checked`, res ? `${res.exposed} use it · ${c.likely} Likely, ${res.exposed - c.likely} Mentioned` : ""),
      fromRun(inc, "check", "Safety steps checked", res ? `${res.rows.reduce((a, r) => a + r.failed, 0)} skipped steps found` : ""),
      { ...fromRun(inc, "rank", "Put in order of risk", res ? `${c.urgent} Urgent · ${res.rows.filter((r) => r.band === "Watch").length} Watch` : ""), cls: stepState(inc, "rank") === "warn" ? "warn" : fromRun(inc, "rank", "", "").cls },
    ] },
    { n: 3, title: "Warn and fix", who: "Customer + underwriter", stages: [
      fromRun(inc, "alert", "Customers warned", res ? `${c.auto} sent automatically · ${c.waiting} for underwriter` : ""),
      c.al.length ? st("done", "Underwriter copied", `${c.al.length} copies with Book a call / Send correction`) : st("waiting", "Underwriter copied", "Waiting"),
      c.proofs || c.resolved ? st("done", "Proof received", `${c.resolved} fixed · ${c.proofs} with proof`) : st("waiting", "Proof received", "Waiting for a customer to tap Fixed"),
    ] },
    { n: 4, title: "Share the lesson", who: "Shared pool + CRM", stages: [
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
  $("#expBody").hidden = !res;
  $("#expEmpty").innerHTML = res ? "" : `<div class="card"><div class="empty"><strong>No breach yet</strong>When a vendor breach is detected, every exposed customer appears here with the duties they still have to do.</div></div>`;
  if (!res) return;
  const c = counts();
  $("#incHead").innerHTML = `<div class="inc-head">
    <div class="inc-icon">${ic("alert", 22)}</div>
    <div><h2>${esc(short(res.vendor))} was hacked</h2>
      <div class="muted" style="font-size:var(--fs-sm)">${esc(res.category)} · detected from ${esc(res.signal?.source || "")} at ${esc(res.signal?.t || "")} · ${res.kev?.length ? `CISA KEV ${esc(res.kev[0].cve)}` : "no CVE"}</div>
      <div style="margin-top:6px;font-size:var(--fs-sm)">How they got in <span class="path">${esc(res.attack || "")}</span></div></div>
    <div class="inc-stats"><div><b>${res.exposed}</b><span>exposed of ${res.book_size}</span></div><div><b style="color:var(--red)">${c.urgent}</b><span>urgent</span></div><div><b style="color:var(--green)">${c.resolved}</b><span>fixed</span></div></div></div>`;
  const x = res.explain || {};
  $("#plain").innerHTML = `<div class="card-head"><h2>In plain words</h2><span class="sub">For anyone new to this hack</span></div>
    <div class="plain-grid"><div><h4>What is ${esc(x.vendor || short(res.vendor))}</h4><p>${esc(x.what || "")}</p></div>
      <div><h4>What happened</h4><p>${esc(x.happened || res.attack || "")}</p></div>
      <div><h4>Why the insurer cares</h4><p>${esc(x.why || "")}</p></div>
      <div><h4>Who goes to the top</h4><p>${esc(x.duties || "")}</p></div></div>
    <div class="legend"><span><b>Likely</b> = two sources say they use it</span><span><b>Mentioned</b> = one source only, a person checks first</span><span><b>Safety steps failed</b> = steps the supplier asks customers to take, that their audit says they skipped</span><span><b>Urgent</b> = steps skipped and lots of sensitive data</span></div>`;
  const bands = ["All", "Urgent", "Watch", "Low", "Fixed"];
  $("#bandFilter").innerHTML = bands.map((b) => `<button data-band="${b}" aria-pressed="${S.band === b}">${b}</button>`).join("");
  const rows = res.rows.filter((r) => S.band === "All" || (S.band === "Fixed" ? r.band === "Resolved" : r.band === S.band));
  const lim = S.showAll ? 999 : 30;
  $("#expTable").innerHTML = `<thead><tr><th>Customer</th><th>Uses it?</th><th>Safety steps</th><th>Risk score</th><th>Priority</th><th>Warned how</th></tr></thead><tbody>
    ${rows.slice(0, lim).map((r) => `<tr class="click ${r.band === "Resolved" ? "resolved" : ""}" data-cid="${r.cid}">
      <td><div class="cell-title">${esc(r.name)}</div><div class="cell-sub">${esc(r.industry)} · ${r.records_held.toLocaleString()} records</div></td>
      <td>${label(r.label)}${r.undeclared_vendor ? `<div class="cell-sub">Not declared</div>` : ""}</td>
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
      <div class="cell-sub wrap">${x.status === "sent" ? `${x.channel === "Slack" ? "Slack to CISO, CEO, CTO" : "Email to CISO"} · ${x.approved_by ? "approved by you" : "sent automatically"} · ${esc(x.t)}` : `${esc(x.label)}: one source only, so it waits for you`} · ${x.failed} of ${x.duties} duties failed</div>
      ${x.reply ? `<div class="cell-sub" style="color:var(--green);font-weight:500">Customer replied ${esc(x.reply.status)}${x.reply.proof ? " with proof" : ""}</div>` : ""}
      ${x.correction ? `<div class="cell-sub wrap">Correction sent: ${esc(x.correction)}</div>` : ""}
      <div class="acts">${x.status === "waiting for underwriter" ? `<button class="btn btn-sm btn-primary" data-al="approve" data-id="${x.id}">Approve and send</button>` : ""}
        <button class="btn btn-sm" data-al="call" data-id="${x.id}" ${x.call ? "disabled" : ""}>${x.call ? esc(x.call) : "Book a call"}</button>
        <button class="btn btn-sm" data-al="correction" data-id="${x.id}">Send correction</button></div></div>`;
  $("#inbox").innerHTML = `<div class="card-head"><h2>Underwriter inbox</h2><span class="right">${wait.length ? `<button class="btn btn-sm" id="approveAll">Approve all ${wait.length}</button>` : ""}</span></div>
    <div class="tabs"><button class="tab" data-tab="wait" aria-selected="${tab === "wait"}">Needs you (${wait.length})</button><button class="tab" data-tab="sent" aria-selected="${tab === "sent"}">Copies (${sentA.length})</button></div>
    <div class="scroll" style="max-height:520px">${(tab === "wait" ? wait : sentA).map(item).join("") || `<div class="empty">Nothing here.</div>`}</div>
    <div class="card-body note" style="border-top:1px solid var(--border)">Likely and Urgent: Slack to the customer's CISO, CEO and CTO. Likely and Watch: email. Mentioned: waits for you.</div>`;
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
  $("#runDetail").innerHTML = run ? `<div class="card-head"><h2>${esc(run.title)}</h2><span class="sub">${KIND[run.kind]} · started ${esc(run.started)}${run.ms ? ` · ${(run.ms / 1000).toFixed(1)}s` : ""}</span><span class="right">${runBadge(run)}</span></div>${stepsHtml(run)}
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
  $("#custBody").innerHTML = `<table class="table"><thead><tr><th>Customer</th><th>Data held</th><th>Frameworks</th><th class="r">Vendors</th><th>Report</th></tr></thead><tbody>
    ${list.slice(0, 120).map((c) => `<tr><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${c.id} · ${esc(c.industry)}${c.synthetic_filler ? " · generated" : ""}</div></td>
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
    <div class="scroll" style="max-height:640px"><table class="table"><thead><tr><th>Company</th><th class="r">Job posts naming ${esc(short(v))}</th><th>Public record</th><th>Lead</th><th></th></tr></thead><tbody>
    ${d.companies.map((c) => { const s = (S.state.outreach || {})[c.name]; return `<tr><td><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${esc(c.domain)}</div></td><td class="r num">${c.posts}</td>
      <td>${c.later_named_victim ? `<span class="badge b-red">Named victim</span>` : `<span class="muted">—</span>`}</td>
      <td>${s ? `<span class="badge b-green">${esc(s)}</span>` : `<span class="badge plain">Draft ready</span>`}</td>
      <td class="r"><button class="btn btn-sm" data-outreach="${esc(c.name)}" data-domain="${esc(c.domain)}" data-posts="${c.posts}">${s ? "View" : "Review"}</button></td></tr>`; }).join("")}</tbody></table></div>`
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
    if (t.id === "approveAll") { for (const x of S.state.alerts.filter((x) => x.status === "waiting for underwriter")) await post(`/api/alerts/${x.id}/approve`); toast("All approved and sent"); return tick0(); }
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
