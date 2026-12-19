// Customer portal: upload a SOC 2, read the agent's reply, answer alerts with proof, act on shared warnings.
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
let CID = params.get("c") || "C14";
if (params.get("msg")) setTimeout(() => toast(params.get("msg")), 300);
if (params.get("msg")) history.replaceState(null, "", `/portal?c=${CID}`);
const P = { data: null, proof: null };
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }

function render() {
  const d = P.data; if (!d) return;
  const isNew = CID === "new";
  $("#co").textContent = isNew ? "New company" : d.name;
  document.title = (isNew ? "New company" : d.name) + " · Security portal";
  const run = d.run, a = d.alerts?.[0], row = d.row, w = d.warnings?.[0];
  const openAlert = a && !row?.ack, openWarn = w && !w.is_done;

  // status strip
  const file = run?.summary?.reply ? (run.summary.gaps.length ? `${run.summary.gaps.length} gap${run.summary.gaps.length > 1 ? "s" : ""} to fix` : "On record") : run ? "Reading…" : d.in_book ? "On record" : "Not uploaded";
  $("#status").innerHTML = [
    ["Security file", file],
    ["Open alerts", openAlert ? `<span style="color:var(--red)">1 action needed</span>` : row?.ack ? (row.ack.status === "need help" ? `<span style="color:var(--amber)">Help requested</span>` : `<span style="color:var(--green)">${row.ack.status === "fixed" ? "Fixed" : "Not affected"}</span>`) : "None"],
    ["Updates", openWarn ? `<span style="color:var(--amber)">1 new warning</span>` : w ? `<span style="color:var(--green)">Done</span>` : "None"],
  ].map(([l, v]) => `<div class="card"><div class="label">${l}</div><div class="value">${v}</div></div>`).join("");

  // actions card: alert + warning
  let html = "";
  if (a) {
    const fixList = a.fix.map((f) => `<li>${esc(f)}</li>`).join("");
    html += `<div class="card-body stack" style="border-bottom:1px solid var(--border)">
      <div class="row"><span class="who-tag">Alert · ${esc(a.t)}</span><span class="spacer"></span><span class="badge ${row?.ack ? "b-green" : "b-red"}">${row?.ack ? "Answered" : "Action needed"}</span></div>
      <div class="alert-box"><h3>${esc(short(a.vendor))}, a vendor you use, was breached. Please check your setup.</h3>
        <div><b>What happened:</b> ${esc(a.explain ? a.explain.happened : a.attack + ".")}</div>
        <div><b>Why you:</b> your team uses ${esc(short(a.vendor))}. Your last SOC 2 shows ${a.failed} of the vendor's ${a.duties} customer duties not done${a.fix.length > a.failed ? ` and ${a.fix.length - a.failed} with no evidence` : ""}.</div>
        <div><b>Please do now:</b><ol style="margin:4px 0 0;padding-left:18px">${fixList}</ol></div>
        <div class="note">Sent to your CISO, CEO and CTO on Slack.</div></div>
      ${row?.ack ? `<div class="ok-box">${ic("check")} You answered “${esc(row.ack.status)}” at ${esc(row.ack.t)}${row.ack.proof ? ` with proof (${esc(row.ack.proof)})` : ""}. Your insurer can see it.</div>` : `
      <div class="row" style="flex-wrap:wrap">
        <label class="btn" style="cursor:pointer">${ic("upload")}<span id="proofName">${P.proof ? esc(P.proof.name) : "Attach proof"}</span><input type="file" id="proof" hidden></label>
        <span class="note">For example a screenshot of rotated tokens or narrowed app access</span>
        <span class="spacer"></span>
        <button class="btn" data-reply="need help">Need help</button>
        <button class="btn" data-reply="not affected">Not affected</button>
        <button class="btn btn-primary" data-reply="fixed">${ic("check")}Fixed</button>
      </div>`}</div>`;
  }
  if (w) {
    html = `<div class="card-body stack" style="border-bottom:1px solid var(--border)">
      <div class="row"><span class="who-tag">Shared warning · ${esc(w.t)}</span><span class="badge b-amber plain">Synthetic sample</span><span class="spacer"></span><span class="badge ${w.is_done ? "b-green" : "b-amber"}">${w.is_done ? "Done" : "New"}</span></div>
      <div class="warn-box"><b>${esc(w.title)}</b>
        <div>${esc(w.what_happened)}</div>
        <div class="note">Reported by ${esc(w.peer)}. We never share who.</div>
        <div class="grid g2" style="margin-top:4px"><div><p class="section-title">What they did</p><ul style="margin:0;padding-left:18px">${w.peer_did.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
          <div><p class="section-title">Do this too</p><ul style="margin:0;padding-left:18px">${w.fixes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div></div>
      ${w.is_done ? `<div class="ok-box">${ic("check")} Marked done. Your insurer can see it.</div>` : `<div class="row"><span class="spacer"></span><button class="btn btn-primary" data-wdone="${w.id}">${ic("check")}Done</button></div>`}</div>` + html;
  }
  $("#actions").innerHTML = `<div class="card-head"><span class="muted">${ic("inbox")}</span><h2>From your insurer</h2><span class="sub">Alerts and warnings that need you</span></div>` +
    (html || `<div class="empty"><strong>Nothing needs you</strong>If a vendor you use is breached, you'll hear here, on Slack and by email.</div>`);

  // file card
  $("#nameField").hidden = !isNew;
  $("#uploadBody").hidden = !!run && !P.again;
  $("#sampleBtn").hidden = !d.sample;
  $("#runBody").innerHTML = run && !P.again ? `${run.status === "running" ? stepsHtml(run, { compact: true }) : ""}
    ${run.summary?.reply ? `<div class="card-body"><div class="bubble"><span class="av">${ic("shield")}</span><div class="body">
      <span class="big">${esc(run.summary.reply)}</span>
      ${run.summary.gaps.length ? `<ul style="margin:0;padding-left:18px">${run.summary.gaps.map((g) => `<li>${esc(g.text)}.</li>`).join("")}</ul>` : ""}
      ${run.summary.exceptions?.length ? `<p class="section-title" style="margin-top:var(--s3)">Control exceptions in your report</p><ul style="margin:0;padding-left:18px">${run.summary.exceptions.map((x) => `<li>${esc(x.id)}: ${esc(x.text)}</li>`).join("")}</ul>` : ""}
      <div class="note" style="margin-top:var(--s2)">Your file is on record. We'll tell you if a vendor you use is breached.</div></div></div>
      <div class="row" style="margin-top:var(--s3)"><span class="spacer"></span><button class="btn btn-sm" id="againBtn">Upload a new version</button></div></div>` : ""}` : "";
}

async function load() { P.data = await (await fetch(`/api/portal/${CID === "new" ? "new-placeholder" : CID}`)).json(); render(); }
async function tick() {
  try { await load(); } catch (e) {}
  setTimeout(tick, P.data?.run?.status === "running" ? 500 : 1500);
}

async function fillCompanies() {
  const list = await (await fetch("/api/portal-list")).json();
  $("#who").innerHTML = list.map((c) => `<option value="${c.cid}" ${c.cid === CID ? "selected" : ""}>${esc(c.name)}</option>`).join("") + `<option value="new" ${CID === "new" ? "selected" : ""}>+ New company</option>`;
}
$("#who").onchange = (e) => { CID = e.target.value; history.replaceState(null, "", `/portal?c=${CID}`); P.proof = null; load(); };
$("#resetCo").onclick = async () => {
  if (CID === "new") return;
  await fetch(`/api/portal/${CID}/reset`, { method: "POST" });
  P.proof = null; P.again = false; $("#runBody") && ($("#runBody").innerHTML = "");
  await load(); toast("Company reset. Upload again to rerun.");
};
$("#refreshBtn").onclick = async () => { await load(); await fillCompanies(); toast("Up to date"); };

document.addEventListener("change", (e) => {
  if (e.target.id === "proof") { P.proof = e.target.files[0]; $("#proofName").textContent = P.proof ? P.proof.name : "Attach proof"; }
  if (e.target.id === "fileInput") upload([...e.target.files]);
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("#againBtn")) { P.data.run = null; $("#uploadBody").hidden = false; $("#runBody").innerHTML = ""; P.again = true; return; }
  const wd = e.target.closest("[data-wdone]");
  if (wd) { await fetch(`/api/portal/${CID}/warning/${wd.dataset.wdone}/done`, { method: "POST" }); toast("Marked done"); return load(); }
  const b = e.target.closest("[data-reply]"); if (!b) return;
  if (b.dataset.reply === "fixed" && !P.proof) { toast("Attach proof first, for example a screenshot"); return; }
  const fd = new FormData(); fd.append("cid", CID); fd.append("status", b.dataset.reply); if (P.proof) fd.append("proof", P.proof);
  const r = await fetch("/api/ack", { method: "POST", body: fd });
  if (!r.ok) { toast("Could not send. Try Refresh."); return; }
  P.proof = null; toast("Sent to your insurer"); load();
});

async function upload(files) {
  if (!files.length) return;
  P.again = false;
  if (CID === "new") {
    const name = $("#newName").value.trim();
    if (!name) { toast("Type your company name first"); return; }
    CID = (await (await fetch("/api/portal/new", { method: "POST" })).json()).cid;
    const fd = new FormData(); files.forEach((f) => fd.append("files", f)); fd.append("company", name);
    await fetch(`/api/portal/${CID}/upload`, { method: "POST", body: fd });
    history.replaceState(null, "", `/portal?c=${CID}`);
  } else {
    const fd = new FormData(); files.forEach((f) => fd.append("files", f));
    await fetch(`/api/portal/${CID}/upload`, { method: "POST", body: fd });
  }
  toast("File received"); load();
}
const drop = $("#drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => upload([...e.dataTransfer.files]));
$("#sampleBtn").onclick = async () => { P.again = false; await fetch(`/api/portal/${CID}/sample`, { method: "POST" }); toast("File received"); load(); };

paintIcons(); fillCompanies(); tick();
