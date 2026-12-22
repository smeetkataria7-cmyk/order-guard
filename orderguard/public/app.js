const PAGE_TITLES = {
  home: 'Home',
  contacts: 'Contacts',
  orders: 'Orders',
  inbox: 'Inbox',
  workflows: 'Workflows',
  aiagent: 'AI Agent',
  reports: 'Reports',
  connect: 'Connect Accounts',
  shipments: 'Shipments / RTO Tracking',
  tickets: 'Tickets',
  broadcasts: 'Broadcasts',
  team: 'Team',
  devtools: 'Dev Tools (simulate Shopify)',
};

let activeConvoId = null;
let activeInboxTab = 'open';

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

const INBOX_TABS = [
  { key: 'unassigned', label: 'Unassigned', filter: (c) => c.status !== 'closed' && !c.assignee },
  { key: 'open', label: 'Open', filter: (c) => c.status === 'open' || c.status === 'pending' },
  { key: 'closed', label: 'Closed', filter: (c) => c.status === 'closed' },
  { key: 'all', label: 'All', filter: () => true },
];

async function renderInbox() {
  const { conversations } = await api('/api/conversations');
  const tabCounts = Object.fromEntries(INBOX_TABS.map((t) => [t.key, conversations.filter(t.filter).length]));
  const tabsHtml = INBOX_TABS.map(
    (t) => `<button class="inbox-tab ${t.key === activeInboxTab ? 'active' : ''}" data-tab="${t.key}">
      ${t.label} <span class="count">${tabCounts[t.key]}</span>
    </button>`
  ).join('');

  const activeTab = INBOX_TABS.find((t) => t.key === activeInboxTab) || INBOX_TABS[0];
  const filtered = conversations.filter(activeTab.filter);
  const listHtml = filtered.length
    ? filtered
        .map(
          (c) => `<div class="convo-item ${c.id === activeConvoId ? 'active' : ''}" data-convo="${c.id}">
            <div class="name">${escapeHtml(c.contact_name)} ${c.unread ? '<span class="unread-dot"></span>' : ''}</div>
            <div class="meta">${escapeHtml(c.channel)} &middot; <span class="badge ${c.status}">${escapeHtml(c.status)}</span>
              ${c.assignee ? `&middot; ${escapeHtml(c.assignee)}` : ''}</div>
          </div>`
        )
        .join('')
    : `<div class="empty">No conversations in "${activeTab.label}".</div>`;

  return `
    <div class="inbox-tabs">${tabsHtml}</div>
    <div class="inbox-layout">
      <div class="convo-list">${listHtml}</div>
      <div class="convo-thread" id="convo-thread">
        <div class="empty">Select a conversation</div>
      </div>
    </div>
  `;
}

function wireInboxTabs() {
  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.onclick = async () => {
      activeInboxTab = el.dataset.tab;
      activeConvoId = null;
      await navigate('inbox');
    };
  });
}

async function renderThread(convoId) {
  const [{ messages }, { conversations }] = await Promise.all([
    api(`/api/conversations/${convoId}/messages`),
    api('/api/conversations'),
  ]);
  const convo = conversations.find((c) => c.id === convoId);
  const thread = document.getElementById('convo-thread');
  thread.innerHTML = `
    <div class="convo-header">
      <div>
        <strong>${escapeHtml(convo?.contact_name || '')}</strong>
        <span style="color:#6b7280;">&nbsp;${escapeHtml(convo?.contact_phone || '')}</span>
      </div>
      <div class="convo-actions">
        <select id="status-select">
          <option value="open" ${convo?.status === 'open' ? 'selected' : ''}>Open</option>
          <option value="pending" ${convo?.status === 'pending' ? 'selected' : ''}>Pending</option>
          <option value="closed" ${convo?.status === 'closed' ? 'selected' : ''}>Closed</option>
        </select>
      </div>
    </div>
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
  document.getElementById('status-select').onchange = async (e) => {
    await api(`/api/conversations/${convoId}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) });
    await navigate('inbox');
  };
}

async function renderConnect() {
  const status = await api('/api/connect-status');
  return `
    <div class="panel">
      <h3>Shopify</h3>
      <p><span class="badge ${status.shopify.connected ? 'confirmed' : 'cancelled'}">${status.shopify.connected ? 'Connected' : 'Not connected'}</span>
      &nbsp; ${escapeHtml(status.shopify.shop_domain || '')}</p>
      <p style="color:#6b7280;">${escapeHtml(status.shopify.note)}</p>
      <div style="display:flex; gap:8px; max-width:520px; margin-top:10px;">
        <input id="shop-domain-input" placeholder="your-store.myshopify.com" style="flex:1;padding:8px;" value="${escapeHtml(status.shopify.shop_domain === 'demo-store.myshopify.com' ? '' : status.shopify.shop_domain || '')}" />
        <button class="btn" id="shop-domain-save">Save</button>
      </div>
      <p style="margin-top:14px; color:#6b7280;">Once saved, add this webhook URL in your Shopify admin
        (<b>Settings &rarr; Notifications &rarr; Webhooks &rarr; Create webhook</b>), format <b>JSON</b>,
        for events <b>Order creation</b>, <b>Order cancellation</b>, and <b>Order fulfillment</b>:</p>
      <code style="display:block; background:#f3f4f6; padding:10px; border-radius:6px; word-break:break-all;">${escapeHtml(status.shopify.webhook_url)}</code>
    </div>
    <div class="panel">
      <h3>WhatsApp (via ${escapeHtml(status.whatsapp.provider)})</h3>
      <p><span class="badge ${status.whatsapp.connected ? 'confirmed' : 'cod_risk'}">${status.whatsapp.connected ? 'Live' : 'Mock mode'}</span></p>
      <p style="color:#6b7280;">${escapeHtml(status.whatsapp.note)}</p>
    </div>
  `;
}

function wireConnect() {
  const btn = document.getElementById('shop-domain-save');
  if (!btn) return;
  btn.onclick = async () => {
    const value = document.getElementById('shop-domain-input').value.trim();
    if (!value) return;
    await api('/api/org', { method: 'PATCH', body: JSON.stringify({ shop_domain: value }) });
    await navigate('connect');
  };
}

async function renderReports() {
  const { messagesByDay, workflowPerformance, ordersByStatus } = await api('/api/reports/overview');
  const maxMsg = Math.max(1, ...messagesByDay.map((d) => d.out_count + d.in_count));

  const barsHtml = messagesByDay.length
    ? `<div style="display:flex; align-items:flex-end; gap:10px; height:140px;">
        ${messagesByDay
          .map((d) => {
            const h = Math.round(((d.out_count + d.in_count) / maxMsg) * 120) || 2;
            return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;">
              <div style="width:28px; height:${h}px; background:#17181a; border-radius:4px;" title="${d.out_count} out / ${d.in_count} in"></div>
              <div style="font-size:11px; color:#9aa0a6;">${escapeHtml(d.day.slice(5))}</div>
            </div>`;
          })
          .join('')}
      </div>`
    : `<div class="empty">No message activity yet.</div>`;

  return `
    <div class="panel">
      <h3>Messages by day</h3>
      ${barsHtml}
    </div>
    <div class="panel">
      <h3>Workflow performance</h3>
      <table>
        <thead><tr><th>Workflow</th><th>Trigger</th><th>Enrolled</th></tr></thead>
        <tbody>
          ${workflowPerformance.map((w) => `<tr><td>${escapeHtml(w.name)}</td><td>${escapeHtml(w.trigger)}</td><td>${w.total_enrolled}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel">
      <h3>Orders by status</h3>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        ${ordersByStatus.map((o) => `<span class="badge ${o.status}">${escapeHtml(o.status)}: ${o.c}</span>`).join('')}
      </div>
    </div>
  `;
}

function renderAiAgent() {
  return `
    <div class="panel">
      <h3>Test the AI Agent</h3>
      <p style="color:#6b7280;">Demo mode: answers come straight from your order data, e.g. try "status of #1042" or "what's my RTO rate".</p>
      <div id="agent-chat" style="display:flex; flex-direction:column; gap:10px; max-width:600px; min-height:120px; margin-bottom:12px;"></div>
      <div style="display:flex; gap:8px; max-width:600px;">
        <input id="agent-input" type="text" placeholder="Ask something..." style="flex:1; padding:8px 10px; border:1px solid #e6e7ea; border-radius:6px;" />
        <button class="btn" id="agent-send">Ask</button>
      </div>
    </div>
  `;
}

function wireAiAgent() {
  const chat = document.getElementById('agent-chat');
  const input = document.getElementById('agent-input');
  const send = document.getElementById('agent-send');
  const push = (who, text) => {
    const div = document.createElement('div');
    div.className = `msg ${who === 'you' ? 'out' : 'in'}`;
    div.style.maxWidth = '80%';
    div.textContent = text;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
  };
  const ask = async () => {
    const question = input.value.trim();
    if (!question) return;
    push('you', question);
    input.value = '';
    const { answer } = await api('/api/ai-agent/ask', { method: 'POST', body: JSON.stringify({ question }) });
    push('agent', answer);
  };
  send.onclick = ask;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') ask();
  };
}

async function renderShipments() {
  const { shipments } = await api('/api/shipments');
  if (!shipments.length) return `<div class="empty">No shipments yet.</div>`;
  return `
    <table>
      <thead><tr><th>Order</th><th>Customer</th><th>Courier</th><th>AWB</th><th>Status</th><th>Last update</th></tr></thead>
      <tbody>
        ${shipments
          .map(
            (s) => `<tr>
              <td>${escapeHtml(s.order_number)}</td>
              <td>${escapeHtml(s.contact_name)}</td>
              <td>${escapeHtml(s.courier)}</td>
              <td>${escapeHtml(s.awb_number)}</td>
              <td><span class="badge ${s.status}">${s.status.replace(/_/g, ' ')}</span></td>
              <td>${escapeHtml(s.last_update || s.updated_at)}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function renderTickets() {
  const { tickets } = await api('/api/tickets');
  if (!tickets.length) return `<div class="empty">No tickets yet.</div>`;
  return `
    <table>
      <thead><tr><th>Subject</th><th>Customer</th><th>Order</th><th>Priority</th><th>Status</th><th>Assignee</th></tr></thead>
      <tbody>
        ${tickets
          .map(
            (t) => `<tr>
              <td>${escapeHtml(t.subject)}</td>
              <td>${escapeHtml(t.contact_name || '-')}</td>
              <td>${escapeHtml(t.order_number || '-')}</td>
              <td>${escapeHtml(t.priority)}</td>
              <td><span class="badge ${t.status}" data-ticket-status="${t.id}" style="cursor:pointer;">${escapeHtml(t.status)}</span></td>
              <td>${escapeHtml(t.assignee || '-')}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function wireTickets() {
  const cycle = { open: 'pending', pending: 'resolved', resolved: 'open' };
  document.querySelectorAll('[data-ticket-status]').forEach((el) => {
    el.onclick = async () => {
      const id = el.dataset.ticketStatus;
      const current = [...el.classList].find((c) => cycle[c]);
      const next = cycle[current] || 'open';
      await api(`/api/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      el.className = `badge ${next}`;
      el.textContent = next;
    };
  });
}

async function renderBroadcasts() {
  const { broadcasts } = await api('/api/broadcasts');
  const rows = broadcasts.length
    ? broadcasts
        .map(
          (b) => `<tr>
            <td>${escapeHtml(b.name)}</td>
            <td>${escapeHtml(b.audience)}</td>
            <td><span class="badge ${b.status}">${escapeHtml(b.status)}</span></td>
            <td>${b.recipient_count}</td>
            <td>${b.status === 'draft' ? `<button class="btn" data-send-broadcast="${b.id}">Send now</button>` : escapeHtml(b.sent_at || '')}</td>
          </tr>`
        )
        .join('')
    : '';

  return `
    <div class="panel">
      <h3>New broadcast</h3>
      <div style="display:flex; flex-direction:column; gap:10px; max-width:520px;">
        <label>Name <input id="bc-name" style="width:100%;padding:6px;" value="Flash sale announcement" /></label>
        <label>Audience <select id="bc-audience" style="width:100%;padding:6px;">
          <option value="all">All contacts</option>
          <option value="cod_risk">High COD-risk contacts</option>
          <option value="cancelled">Contacts with a cancelled order</option>
        </select></label>
        <label>Message <textarea id="bc-message" rows="3" style="width:100%;padding:6px;">Hi {{name}}, check out our new collection this week!</textarea></label>
        <button class="btn" id="bc-create">Create draft</button>
      </div>
    </div>
    <div class="panel">
      <h3>Broadcasts</h3>
      <table>
        <thead><tr><th>Name</th><th>Audience</th><th>Status</th><th>Recipients</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function wireBroadcasts() {
  document.getElementById('bc-create').onclick = async () => {
    const name = document.getElementById('bc-name').value;
    const audience = document.getElementById('bc-audience').value;
    const message_template = document.getElementById('bc-message').value;
    await api('/api/broadcasts', { method: 'POST', body: JSON.stringify({ name, message_template, audience }) });
    await navigate('broadcasts');
  };
  document.querySelectorAll('[data-send-broadcast]').forEach((el) => {
    el.onclick = async () => {
      const id = el.dataset.sendBroadcast;
      el.textContent = 'Sending...';
      el.disabled = true;
      await api(`/api/broadcasts/${id}/send`, { method: 'POST' });
      await navigate('broadcasts');
    };
  });
}

async function renderTeam() {
  const { members } = await api('/api/team');
  return `
    <div class="panel">
      <h3>Invite a teammate</h3>
      <div style="display:flex; gap:8px; max-width:560px;">
        <input id="team-name" placeholder="Name" style="flex:1;padding:8px;" />
        <input id="team-email" placeholder="Email" style="flex:1;padding:8px;" />
        <select id="team-role" style="padding:8px;">
          <option value="agent">Agent</option>
          <option value="admin">Admin</option>
        </select>
        <button class="btn" id="team-invite">Invite</button>
      </div>
    </div>
    <table>
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th></tr></thead>
      <tbody>
        ${members
          .map(
            (m) => `<tr><td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.email)}</td><td>${escapeHtml(m.role)}</td><td><span class="badge ${m.status}">${escapeHtml(m.status)}</span></td></tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function wireTeam() {
  document.getElementById('team-invite').onclick = async () => {
    const name = document.getElementById('team-name').value.trim();
    const email = document.getElementById('team-email').value.trim();
    const role = document.getElementById('team-role').value;
    if (!name || !email) return;
    await api('/api/team', { method: 'POST', body: JSON.stringify({ name, email, role }) });
    await navigate('team');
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
      wireInboxTabs();
      content.querySelectorAll('[data-convo]').forEach((el) => {
        el.onclick = async () => {
          activeConvoId = Number(el.dataset.convo);
          content.querySelectorAll('.convo-item').forEach((i) => i.classList.toggle('active', i === el));
          await renderThread(activeConvoId);
        };
      });
    } else if (page === 'connect') {
      content.innerHTML = await renderConnect();
      wireConnect();
    } else if (page === 'reports') {
      content.innerHTML = await renderReports();
    } else if (page === 'aiagent') {
      content.innerHTML = renderAiAgent();
      wireAiAgent();
    } else if (page === 'shipments') {
      content.innerHTML = await renderShipments();
    } else if (page === 'tickets') {
      content.innerHTML = await renderTickets();
      wireTickets();
    } else if (page === 'broadcasts') {
      content.innerHTML = await renderBroadcasts();
      wireBroadcasts();
    } else if (page === 'team') {
      content.innerHTML = await renderTeam();
      wireTeam();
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
