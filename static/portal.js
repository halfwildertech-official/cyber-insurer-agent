// Customer portal: upload SOC 2, see the agent's reply, answer insurer alerts with proof.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const CID = new URLSearchParams(location.search).get("c") || "C14";
const P = { data: null, choice: null };
const I = {
  check: '<path d="M20 6L9 17l-5-5"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>', loader: '<path d="M12 3a9 9 0 109 9"/>',
  dot: '<circle cx="12" cy="12" r="3"/>', alert: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  upload: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12"/>', minus: '<path d="M5 12h14"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M10 21v-3h4v3"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>',
};
const ic = (n, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${I[n] || ""}</svg>`;
document.querySelectorAll("[data-icon]").forEach((el) => (el.innerHTML = ic(el.dataset.icon, el.classList.contains("ic") ? 20 : 16)));
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2600); }

function steps(run) {
  const icon = { done: "check", warn: "alert", failed: "x", running: "loader", pending: "dot", skipped: "minus" };
  return `<ol class="steps">${run.steps.map((s) => `<li class="step ${s.status === "warn" ? "done" : s.status}"><span class="dot">${ic(icon[s.status === "warn" ? "done" : s.status] || "dot", 14)}</span><div><div class="t">${esc(s.title)}</div></div><span class="ms"></span></li>`).join("")}</ol>`;
}

function render() {
  const d = P.data; if (!d) return;
  $("#co").textContent = d.name;
  document.title = d.name + " · Security portal";
  const run = d.run;
  $("#uploadBody").hidden = !!run;
  $("#runBody").innerHTML = run ? `${run.status === "running" ? steps(run) : ""}
    ${run.summary?.reply ? `<div class="card-body" style="border-top:1px solid var(--border)"><div class="bubble"><span class="av">${ic("shield")}</span><div class="body">
      <b class="big">${esc(run.summary.reply)}</b>
      <ul style="margin:0;padding-left:18px">${run.summary.gaps.map((g) => `<li><b>${esc(g.type)}:</b> ${esc(g.text)}</li>`).join("")}</ul>
      <div class="note" style="margin-top:var(--s2)">Your file is now on record with your insurer. We'll message you if a vendor you use is breached.</div></div></div></div>` : ""}` : "";

  const w = (d.warnings || [])[0];
  $("#warnPortal").hidden = !w;
  if (w) $("#warnPortal").innerHTML = `<div class="card-head"><h2>Update from your insurer</h2><span class="right"><span class="badge b-amber plain">Synthetic sample</span><span class="cell-sub">${esc(w.t)}</span></span></div>
    <div class="card-body stack">
      <div><b>${esc(w.title)}</b></div>
      <div>${esc(w.what_happened)} <span class="muted">(reported by ${esc(w.peer)}; we never share who)</span></div>
      <div class="grid g2"><div><p class="section-title">What they did</p><ul style="margin:0;padding-left:18px">${w.peer_did.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
        <div><p class="section-title">Recommended for you</p><ul style="margin:0;padding-left:18px">${w.fixes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>
      ${w.is_done ? `<div class="ok-card">${ic("check")} Marked done. Your insurer has been told.</div>` : `<div class="row"><span class="spacer"></span><button class="btn btn-primary" data-wdone="${w.id}">${ic("check")}Done</button></div>`}
    </div>`;
  const a = d.alerts[0], row = d.row;
  if (!a) { $("#alertsCard").innerHTML = `<div class="card-head"><h2>Alerts from your insurer</h2></div><div class="empty"><strong>No alerts</strong>You'll hear from us here, on Slack and by email if a vendor you rely on is breached.</div>`; return; }
  const replied = row?.ack;
  $("#alertsCard").innerHTML = `<div class="card-head"><h2>Alerts from your insurer</h2><span class="right"><span class="badge b-red">Sent to CISO, CEO, CTO · ${esc(a.t)}</span></span></div>
    <div class="card-body stack">
      <div class="alert-card"><h3>${esc(a.vendor.split(" (")[0])} breach: action needed</h3>
        <div><b>What happened:</b> ${esc(a.attack)}</div>
        <div>The vendor asks every customer to do ${a.duties} things. Your last SOC 2 shows ${a.failed} not done${a.fix.length > a.failed ? ` and ${a.fix.length - a.failed} with no evidence` : ""}. Please check these now:</div>
        <ol style="margin:0;padding-left:18px">${a.fix.map((f) => `<li>${esc(f)}</li>`).join("")}</ol></div>
      ${replied ? `<div class="ok-card">${ic("check")} You replied “${esc(replied.status)}” at ${esc(replied.t)}${replied.proof ? ` with proof (${esc(replied.proof)})` : ""}. Your insurer has been told.</div>` : `
      <div class="row" style="flex-wrap:wrap">
        <label class="btn" style="cursor:pointer">${ic("upload")}<span id="proofName">Attach proof</span><input type="file" id="proof" hidden></label>
        <span class="spacer"></span>
        <button class="btn" data-reply="need help">Need help</button>
        <button class="btn" data-reply="not affected">Not affected</button>
        <button class="btn btn-primary" data-reply="fixed">${ic("check")}Fixed</button>
      </div>`}
    </div>`;
}

async function tick() {
  try { P.data = await (await fetch(`/api/portal/${CID}`)).json(); if (!document.querySelector("#proof:focus")) render(); } catch (e) {}
  setTimeout(tick, P.data?.run?.status === "running" ? 500 : 1500);
}

document.addEventListener("change", (e) => { if (e.target.id === "proof") { P.proof = e.target.files[0]; $("#proofName").textContent = P.proof ? P.proof.name : "Attach proof"; } if (e.target.id === "fileInput") upload([...e.target.files]); });
document.addEventListener("click", async (e) => {
  const wd = e.target.closest("[data-wdone]");
  if (wd) { await fetch(`/api/portal/${CID}/warning/${wd.dataset.wdone}/done`, { method: "POST" }); toast("Thanks. Your insurer has been told."); return tick1(); }
  const b = e.target.closest("[data-reply]"); if (!b) return;
  if (b.dataset.reply === "fixed" && !P.proof) { toast("Attach proof first, for example a screenshot or a config export."); return; }
  const fd = new FormData(); fd.append("cid", CID); fd.append("status", b.dataset.reply); if (P.proof) fd.append("proof", P.proof);
  await fetch("/api/ack", { method: "POST", body: fd }); P.proof = null; toast("Reply sent to your insurer"); tick1();
});
async function tick1() { P.data = await (await fetch(`/api/portal/${CID}`)).json(); render(); }
async function upload(files) { const fd = new FormData(); files.forEach((f) => fd.append("files", f)); await fetch(`/api/portal/${CID}/upload`, { method: "POST", body: fd }); tick1(); }
const drop = $("#drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => upload([...e.dataTransfer.files]));
$("#sampleBtn").onclick = async () => { await fetch(`/api/portal/${CID}/sample`, { method: "POST" }); tick1(); };
tick();
