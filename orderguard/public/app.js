const PAGE_TITLES = {
  home: 'Home',
  contacts: 'Contacts',
  orders: 'Orders',
  inbox: 'Inbox',
  workflows: 'Workflows',
  devtools: 'Dev Tools (simulate Shopify)',
};

let activeConvoId = null;

async function api(path, options) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) throw new Error((await res.json()).error || res.statusText);
  return res.json();
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function renderHome() {
  const { org, stats } = await api('/api/overview');
  document.getElementById('plan-badge').textContent = `${org.plan[0].toUpperCase()}${org.plan.slice(1)} plan`;
  return `
    <div class="card-grid">
      <div class="stat-card"><div class="label">Total revenue</div><div class="value">Rs. ${stats.totalRevenue.toFixed(2)}</div></div>
      <div class="stat-card"><div class="label">Orders at COD risk</div><div class="value risk">${stats.codAtRisk}</div></div>
      <div class="stat-card"><div class="label">Cancelled / RTO</div><div class="value">${stats.cancelledCount}</div></div>
      <div class="stat-card"><div class="label">RTO rate</div><div class="value ${stats.rtoRate > 15 ? 'risk' : 'good'}">${stats.rtoRate}%</div></div>
    </div>
    <div class="panel">
      <h3>Start here</h3>
      <p>Connect a Shopify store to automatically trigger WhatsApp order confirmations, COD risk follow-ups,
      shipping notices and cart recovery messages. No live store yet? Use <b>Dev Tools</b> to simulate orders.</p>
    </div>
  `;
}

async function renderContacts() {
  const { contacts } = await api('/api/contacts');
  if (!contacts.length) return `<div class="empty">No contacts yet. Simulate an order in Dev Tools to create one.</div>`;
  return `
    <table>
      <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Created</th></tr></thead>
      <tbody>
        ${contacts
          .map(
            (c) => `<tr><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.phone)}</td><td>${escapeHtml(c.email || '-')}</td><td>${escapeHtml(c.created_at)}</td></tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function renderOrders() {
  const { orders } = await api('/api/orders');
  if (!orders.length) return `<div class="empty">No orders yet. Simulate one in Dev Tools.</div>`;
  return `
    <table>
      <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>COD risk</th><th>Total</th><th>Updated</th></tr></thead>
      <tbody>
        ${orders
          .map(
            (o) => `<tr>
              <td>${escapeHtml(o.order_number)}</td>
              <td>${escapeHtml(o.contact_name)} (${escapeHtml(o.contact_phone)})</td>
              <td><span class="badge ${o.status}">${o.status}</span></td>
              <td>${o.cod_risk_score >= 70 ? `<span class="badge cod_risk">${o.cod_risk_score}</span>` : o.cod_risk_score}</td>
              <td>Rs. ${Number(o.total_price).toFixed(2)}</td>
              <td>${escapeHtml(o.updated_at)}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function renderWorkflows() {
  const { workflows } = await api('/api/workflows');
  return `
    <table>
      <thead><tr><th>Name</th><th>Trigger</th><th>Status</th><th>Enrolled</th><th>Message template</th></tr></thead>
      <tbody>
        ${workflows
          .map(
            (w) => `<tr>
              <td>${escapeHtml(w.name)}</td>
              <td>${escapeHtml(w.trigger)}</td>
              <td><span class="toggle ${w.enabled ? 'on' : ''}" data-wf-toggle="${w.id}"><span class="knob"></span></span></td>
              <td>${w.total_enrolled}</td>
              <td style="max-width:360px;">${escapeHtml(w.message_template)}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function renderInbox() {
  const { conversations } = await api('/api/conversations');
  const listHtml = conversations.length
    ? conversations
        .map(
          (c) => `<div class="convo-item ${c.id === activeConvoId ? 'active' : ''}" data-convo="${c.id}">
            <div class="name">${escapeHtml(c.contact_name)} ${c.unread ? '🟢' : ''}</div>
            <div class="meta">${escapeHtml(c.channel)} &middot; ${escapeHtml(c.status)} &middot; ${escapeHtml(c.updated_at)}</div>
          </div>`
        )
        .join('')
    : `<div class="empty">No conversations yet.</div>`;

  return `
    <div class="inbox-layout">
      <div class="convo-list">${listHtml}</div>
      <div class="convo-thread" id="convo-thread">
        <div class="empty">Select a conversation</div>
      </div>
    </div>
  `;
}

async function renderThread(convoId) {
  const { messages } = await api(`/api/conversations/${convoId}/messages`);
  const thread = document.getElementById('convo-thread');
  thread.innerHTML = `
    <div class="convo-messages">
      ${messages.map((m) => `<div class="msg ${m.direction}">${escapeHtml(m.body)}</div>`).join('')}
    </div>
    <div class="convo-composer">
      <input type="text" id="composer-input" placeholder="Type a reply..." />
      <button id="composer-send">Send</button>
    </div>
  `;
  document.getElementById('composer-send').onclick = async () => {
    const input = document.getElementById('composer-input');
    const body = input.value.trim();
    if (!body) return;
    await api(`/api/conversations/${convoId}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
    input.value = '';
    await renderThread(convoId);
  };
}

function renderDevTools() {
  return `
    <div class="panel">
      <h3>Simulate a Shopify order event</h3>
      <p>No live Shopify store connected yet. Use this to generate test orders and trigger WhatsApp workflows.</p>
      <div style="display:flex; flex-direction:column; gap:10px; max-width:480px;">
        <label>Customer name <input id="dev-name" value="Test Customer" style="width:100%;padding:6px;" /></label>
        <label>Phone (any format) <input id="dev-phone" value="+919999900001" style="width:100%;padding:6px;" /></label>
        <label>Order total (Rs.) <input id="dev-total" type="number" value="1500" style="width:100%;padding:6px;" /></label>
        <label>Payment <select id="dev-payment" style="width:100%;padding:6px;">
          <option value="cod">COD</option>
          <option value="prepaid">Prepaid</option>
        </select></label>
        <label>Event <select id="dev-topic" style="width:100%;padding:6px;">
          <option value="orders/create">Order placed</option>
          <option value="orders/cancelled">Order cancelled</option>
          <option value="orders/fulfilled">Order fulfilled</option>
        </select></label>
        <button class="btn" id="dev-fire">Fire event</button>
      </div>
      <div id="dev-result" style="margin-top:14px;"></div>
    </div>
    <div class="panel">
      <h3>Mock WhatsApp outbox</h3>
      <div id="dev-wa-log"></div>
    </div>
  `;
}

async function wireDevTools() {
  let orderIdCounter = Date.now();
  document.getElementById('dev-fire').onclick = async () => {
    const name = document.getElementById('dev-name').value;
    const phone = document.getElementById('dev-phone').value;
    const total = Number(document.getElementById('dev-total').value);
    const payment = document.getElementById('dev-payment').value;
    const topic = document.getElementById('dev-topic').value;
    orderIdCounter += 1;
    const payload = {
      id: orderIdCounter,
      name: `#${1000 + (orderIdCounter % 1000)}`,
      phone,
      total_price: total,
      financial_status: payment === 'cod' ? 'pending' : 'paid',
      payment_gateway_names: [payment],
      customer: { first_name: name, phone },
    };
    const result = await api('/api/dev/shopify', { method: 'POST', body: JSON.stringify({ topic, payload }) });
    document.getElementById('dev-result').innerHTML = `<pre>${escapeHtml(JSON.stringify(result, null, 2))}</pre>`;
    await refreshWaLog();
  };
  await refreshWaLog();
}

async function refreshWaLog() {
  const { log } = await api('/api/dev/whatsapp-log');
  const el = document.getElementById('dev-wa-log');
  if (!el) return;
  el.innerHTML = log.length
    ? log
        .slice()
        .reverse()
        .map((l) => `<div class="msg out" style="max-width:100%;">To ${escapeHtml(l.to)}: ${escapeHtml(l.body)}</div>`)
        .join('')
    : '<div class="empty">No messages sent yet.</div>';
}

async function navigate(page) {
  document.querySelectorAll('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  document.getElementById('page-title').textContent = PAGE_TITLES[page];
  const content = document.getElementById('content');
  content.innerHTML = '<div class="empty">Loading...</div>';
  try {
    if (page === 'home') content.innerHTML = await renderHome();
    else if (page === 'contacts') content.innerHTML = await renderContacts();
    else if (page === 'orders') content.innerHTML = await renderOrders();
    else if (page === 'workflows') {
      content.innerHTML = await renderWorkflows();
      content.querySelectorAll('[data-wf-toggle]').forEach((el) => {
        el.onclick = async () => {
          const id = el.dataset.wfToggle;
          const nowOn = !el.classList.contains('on');
          await api(`/api/workflows/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled: nowOn }) });
          el.classList.toggle('on', nowOn);
        };
      });
    } else if (page === 'inbox') {
      content.innerHTML = await renderInbox();
      content.querySelectorAll('[data-convo]').forEach((el) => {
        el.onclick = async () => {
          activeConvoId = Number(el.dataset.convo);
          content.querySelectorAll('.convo-item').forEach((i) => i.classList.toggle('active', i === el));
          await renderThread(activeConvoId);
        };
      });
    } else if (page === 'devtools') {
      content.innerHTML = renderDevTools();
      await wireDevTools();
    }
  } catch (err) {
    content.innerHTML = `<div class="empty">Error: ${escapeHtml(err.message)}</div>`;
  }
}

document.querySelectorAll('.sidebar nav a').forEach((a) => {
  a.addEventListener('click', () => navigate(a.dataset.page));
});

navigate('home');
