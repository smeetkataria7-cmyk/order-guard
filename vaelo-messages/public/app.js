/* Vaelo Messages web app. Talks to the API in server/ (session cookie auth). */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CH = (c) => (c === "whatsapp" ? "WhatsApp" : "Instagram");

  const ui = { ch: "all", st: "open", sel: null, me: null, org: null, conversations: [], team: [], flash: null };

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (res.status === 401 && path !== "/api/login" && path !== "/api/signup") { showAuth(); throw new Error("signed out"); }
    if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
    return data;
  }

  // ---- auth screen
  function showAuth() {
    $("#auth").hidden = false; $("#appShell").hidden = true;
  }
  function showApp() {
    $("#auth").hidden = true; $("#appShell").hidden = false;
  }
  function showAuthForm(name) {
    document.querySelectorAll("[data-auth]").forEach((x) => x.classList.toggle("active", x.dataset.auth === name));
    $("#loginForm").hidden = name !== "login";
    $("#signupForm").hidden = name !== "signup";
    $("#forgotForm").hidden = name !== "forgot";
    $("#resetForm").hidden = name !== "reset";
    $("#forgotLink").hidden = name === "reset";
    $("#authError").hidden = true;
    $("#authNotice").hidden = true;
  }
  document.querySelectorAll("[data-auth]").forEach((b) => b.addEventListener("click", () => showAuthForm(b.dataset.auth)));
  $("#forgotLink").addEventListener("click", () => showAuthForm("forgot"));
  function authError(msg) { const el = $("#authError"); el.textContent = msg; el.hidden = false; }
  function authNotice(msg) { const el = $("#authNotice"); el.textContent = msg; el.hidden = false; }
  $("#forgotForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("POST", "/api/password/request", Object.fromEntries(new FormData(e.target)));
      authNotice(r.message);
    } catch (err) { authError(err.message); }
  });
  // Opened from a reset link: ?reset=TOKEN
  const params = new URLSearchParams(location.search);
  const resetToken = params.get("reset");
  $("#resetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = new FormData(e.target).get("password");
    try {
      await api("POST", "/api/password/reset", { token: resetToken, password });
      history.replaceState(null, "", "/");
      showAuthForm("login");
      authNotice("Password updated. Sign in with your new password.");
    } catch (err) { authError(err.message); }
  });
  // Opened from a verify link: ?verify=TOKEN
  async function handleVerifyLink() {
    const token = params.get("verify");
    if (!token) return;
    history.replaceState(null, "", "/");
    try { await api("POST", "/api/verify", { token }); } catch (_) {}
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try { await api("POST", "/api/login", f); await handleVerifyLink(); await boot(); } catch (err) { authError(err.message); }
  });
  $("#signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try { await api("POST", "/api/signup", f); await boot(); } catch (err) { authError(err.message); }
  });
  $("#logoutBtn").addEventListener("click", async () => {
    await api("POST", "/api/logout").catch(() => {});
    location.reload();
  });

  // ---- navigation
  document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + b.dataset.page));
    loadPage(b.dataset.page);
  }));
  function currentPage() {
    const a = document.querySelector(".nav-item.active");
    return a ? a.dataset.page : "inbox";
  }
  function loadPage(page) {
    if (page === "inbox") return loadThreads();
    if (page === "automations") return loadRules();
    if (page === "contacts") return loadContacts();
    if (page === "team") return loadTeam();
    if (page === "settings") return loadConnect();
    if (page === "billing") return loadBilling();
  }

  // ---- inbox
  async function loadThreads() {
    const qs = new URLSearchParams();
    if (ui.ch !== "all") qs.set("channel", ui.ch);
    qs.set("status", ui.st);
    const s = $("#search").value.trim();
    if (s) qs.set("q", s);
    const data = await api("GET", "/api/conversations?" + qs.toString());
    ui.conversations = data.conversations;
    renderThreads();
    const unread = ui.conversations.filter((c) => c.unread).length;
    $("#unreadCount").textContent = unread ? unread : "";
  }

  function renderThreads() {
    $("#threads").innerHTML = ui.conversations.map((c) => `
      <li data-id="${c.id}" class="${c.id === ui.sel ? "sel" : ""}">
        <div class="row1"><span>${esc(c.name)}${c.unread ? '<span class="unread"></span>' : ""}</span>
        <span class="badge ${c.channel === "whatsapp" ? "wa" : "ig"}">${CH(c.channel)}</span></div>
        <div class="preview">${esc(c.last_text || "")}</div></li>`).join("")
      || '<li class="muted">No conversations here</li>';
    document.querySelectorAll("#threads li[data-id]").forEach((li) => li.addEventListener("click", () => openThread(+li.dataset.id)));
  }

  async function openThread(id) {
    ui.sel = id;
    const data = await api("GET", `/api/conversations/${id}`);
    renderThread(data.conversation, data.messages);
    renderThreads();
  }

  function renderThread(conv, messages) {
    const assignee = (ui.team.find((u) => u.id === conv.assignee_id) || {}).name || "Unassigned";
    const teamOpts = [`<option value="">Unassigned</option>`].concat(ui.team.map((u) =>
      `<option value="${u.id}" ${conv.assignee_id === u.id ? "selected" : ""}>${esc(u.name)}</option>`)).join("");
    const stOpts = ["open", "pending", "closed"].map((s) =>
      `<option value="${s}" ${conv.status === s ? "selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("");
    $("#threadView").innerHTML = `
      <div class="tv-head">
        <div><h2>${esc(conv.name)}</h2><div class="muted small">${CH(conv.channel)} · ${esc(conv.stage)} · ${esc(assignee)}</div></div>
        <div class="tv-actions">
          <select class="ctl" id="assignSel">${teamOpts}</select>
          <select class="ctl" id="statusSel">${stOpts}</select>
          ${ui.org && ui.org.devMode ? '<button class="btn ghost" id="simIn">Simulate incoming</button>' : ""}
        </div>
      </div>
      <div class="msgs">${messages.map((m) => `
        <div class="msg ${m.direction === "in" ? "in" : "out"}">${m.auto ? '<div class="msg auto">AUTOMATION</div>' : ""}${esc(m.body)}
        <div class="small" style="opacity:.6">${new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div></div>`).join("")}</div>
      <div class="composer">
        <div class="suggest">Quick replies (fixed phrases, no AI yet):
          <div>${["Thanks for reaching out, happy to help.", "Could you share a little more about your brief?", "Our team will get back to you today."].map((s) => `<button data-sug="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        </div>
        <div class="composer-row">
          <textarea id="reply" placeholder="Type a reply"></textarea>
          <button class="btn" id="send">Send</button>
        </div>
        <p id="sendError" class="error" hidden></p>
      </div>`;
    $("#assignSel").addEventListener("change", (e) => patchConv(conv.id, { assigneeId: e.target.value || null }));
    $("#statusSel").addEventListener("change", (e) => patchConv(conv.id, { status: e.target.value }));
    if ($("#simIn")) $("#simIn").addEventListener("click", () => simulate(conv));
    $("#send").addEventListener("click", () => sendReply(conv.id));
    document.querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => { $("#reply").value = b.dataset.sug; }));
  }

  async function patchConv(id, body) {
    await api("PATCH", `/api/conversations/${id}`, body);
    await loadThreads();
    if (ui.sel === id) await openThread(id);
  }

  async function sendReply(id) {
    const text = $("#reply").value.trim();
    if (!text) return;
    const err = $("#sendError");
    try {
      await api("POST", `/api/conversations/${id}/messages`, { text });
      await loadThreads();
      await openThread(id);
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  }

  async function simulate(conv) {
    const samples = ["What is the price?", "Can you send more samples?", "Thanks, looks good!"];
    const text = samples[Math.floor(Math.random() * samples.length)];
    await api("POST", "/api/dev/inbound", { channel: conv.channel, name: conv.name, text });
    await loadThreads();
    await openThread(conv.id);
  }

  $("#search").addEventListener("input", () => loadThreads());
  document.querySelectorAll("[data-ch]").forEach((b) => b.addEventListener("click", () => {
    ui.ch = b.dataset.ch; document.querySelectorAll("[data-ch]").forEach((x) => x.classList.toggle("active", x === b)); loadThreads();
  }));
  document.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => {
    ui.st = b.dataset.st; document.querySelectorAll("[data-st]").forEach((x) => x.classList.toggle("active", x === b)); loadThreads();
  }));

  // ---- automations
  async function loadRules() {
    const { rules } = await api("GET", "/api/rules");
    $("#rules").innerHTML = rules.map((r) => `
      <li><div><strong>${CH(r.channel)}</strong> · keyword "<em>${esc(r.keyword)}</em>"<div class="muted small">${esc(r.reply)}</div></div>
      <div><button class="toggle" data-toggle="${r.id}" data-on="${r.enabled}">${r.enabled ? "On" : "Off"}</button>
      <button class="toggle" data-del="${r.id}">Delete</button></div></li>`).join("") || '<li class="muted">No rules yet</li>';
    document.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", async () => {
      await api("PATCH", `/api/rules/${b.dataset.toggle}`, { enabled: b.dataset.on !== "true" }); loadRules();
    }));
    document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      await api("DELETE", `/api/rules/${b.dataset.del}`); loadRules();
    }));
  }
  $("#ruleForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = {
      channel: $("#ruleChannel").value.trim().toLowerCase(),
      keyword: $("#ruleKeyword").value.trim(),
      reply: $("#ruleReply").value.trim(),
    };
    try {
      await api("POST", "/api/rules", body);
      e.target.reset();
      loadRules();
    } catch (err) { alert(err.message); }
  });

  // ---- contacts
  async function loadContacts() {
    const { contacts } = await api("GET", "/api/contacts");
    $("#contactRows").innerHTML = contacts.map((c) => `<tr><td>${esc(c.name)}</td>
      <td>${CH(c.channel)}</td><td>${esc(c.stage)}</td><td>${c.engaged ? "Yes" : "No"}</td></tr>`).join("")
      || '<tr><td colspan="4" class="muted">No contacts yet</td></tr>';
  }

  // ---- team
  async function loadTeam() {
    const [{ team }, billing] = await Promise.all([api("GET", "/api/team"), api("GET", "/api/billing")]);
    ui.team = team;
    const cap = billing.limits.seats === null ? "unlimited" : billing.limits.seats;
    $("#seatCount").textContent = `${billing.seatsUsed} of ${cap} seats used (${billing.plan} plan)`;
    $("#teamList").innerHTML = team.map((u) => `<li><span><strong>${esc(u.name)}</strong> <span class="muted small">${esc(u.email)}</span></span><span class="muted">${esc(u.role)}</span></li>`).join("");
    const canManage = ui.me && (ui.me.role === "owner" || ui.me.role === "admin");
    $("#teamForm").hidden = !canManage;
  }
  $("#teamForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#teamError");
    try {
      await api("POST", "/api/team", Object.fromEntries(new FormData(e.target)));
      e.target.reset(); err.hidden = true; loadTeam();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  // ---- billing
  async function loadBilling() {
    const b = await api("GET", "/api/billing");
    $("#usage").innerHTML = `
      <h3>Your usage this month</h3>
      <p>Plan: <strong>${esc(b.plan)}</strong> · Seats: ${b.seatsUsed}${b.limits.seats === null ? "" : " / " + b.limits.seats}
      · Engaged contacts: <strong>${b.engagedContacts.toLocaleString("en-US")}</strong></p>
      <p class="muted small">${esc(b.note)}</p>`;
    const canBill = ui.me && (ui.me.role === "owner" || ui.me.role === "admin");
    $("#upgradeBox").innerHTML = b.plan === "free" && canBill
      ? '<div class="card usage"><h3>Upgrade to Pro</h3><p class="muted small">Opens Stripe Checkout. You can cancel any time.</p><button class="btn" id="upgradeBtn">Upgrade to Pro</button><p id="upgradeError" class="error" hidden></p></div>'
      : "";
    const btn = $("#upgradeBtn");
    if (btn) btn.addEventListener("click", async () => {
      try {
        const r = await api("POST", "/api/billing/checkout", {});
        location.href = r.url;
      } catch (err) { const el = $("#upgradeError"); el.textContent = err.message; el.hidden = false; }
    });
  }

  // ---- connect accounts
  async function loadConnect() {
    const c = await api("GET", "/api/org/connect");
    $("#callbackUrl").textContent = c.callbackUrl;
    $("#verifyStatus").textContent = c.verifyTokenConfigured
      ? "Verify token is set on the server."
      : "Verify token is not set on the server yet. Add META_VERIFY_TOKEN in Render.";
    const f = $("#connectForm");
    f.waPhoneNumberId.value = c.waPhoneNumberId || "";
    f.igAccountId.value = c.igAccountId || "";
    const canManage = ui.me && (ui.me.role === "owner" || ui.me.role === "admin");
    f.hidden = !canManage;
  }
  $("#connectForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = $("#connectNotice");
    try {
      await api("PATCH", "/api/org", Object.fromEntries(new FormData(e.target)));
      note.textContent = "Saved."; note.hidden = false;
    } catch (err) { note.textContent = err.message; note.hidden = false; }
  });

  // Resend verification link from the banner
  $("#resendVerify").addEventListener("click", async () => {
    try {
      await api("POST", "/api/verify/resend", {});
      $("#verifyNotice").textContent = " Sent. Check your inbox.";
    } catch (err) { $("#verifyNotice").textContent = " " + err.message; }
  });

  // ---- Pro calculator (same placeholder curve as the server)
  const CURVE = [[500, 15], [2500, 20], [10000, 65], [100000, 420], [1000000, 3500], [2000000, 6600]];
  function proPrice(n) {
    if (n <= CURVE[0][0]) return CURVE[0][1];
    for (let i = 1; i < CURVE.length; i++) {
      const [x0, y0] = CURVE[i - 1], [x1, y1] = CURVE[i];
      if (n <= x1) return y0 + (y1 - y0) * (n - x0) / (x1 - x0);
    }
    return CURVE[CURVE.length - 1][1];
  }
  $("#engRange").addEventListener("input", renderCalc);
  function renderCalc() {
    const n = +$("#engRange").value;
    $("#engVal").textContent = n.toLocaleString("en-US");
    $("#engPrice").textContent = "$" + Math.round(proPrice(n)).toLocaleString("en-US") + "/mo";
  }

  // ---- boot
  async function boot() {
    await handleVerifyLink();
    let me;
    try { me = await api("GET", "/api/me"); } catch (_) {
      showAuth();
      if (resetToken) showAuthForm("reset");
      return;
    }
    ui.me = me.user; ui.org = me.org;
    $("#orgName").textContent = me.org.name;
    $("#userName").textContent = me.user.name + " · " + me.user.role;
    $("#verifyBanner").hidden = Boolean(me.user.email_verified_at);
    showApp();
    if (params.get("billing") === "success") alert("Thanks. Your Pro plan is being activated.");
    ui.team = (await api("GET", "/api/team")).team;
    renderCalc();
    await loadThreads();
    const first = ui.conversations[0];
    if (first && !ui.sel) await openThread(first.id);
  }
  boot();
})();
