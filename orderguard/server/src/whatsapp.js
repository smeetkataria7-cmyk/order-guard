// WhatsApp sender with three modes, tried in this order:
//   1. Interakt (recommended — no Meta Business/App Review needed, what BotSpace itself runs on)
//   2. Meta Graph API direct (if you later get your own WhatsApp Business API access)
//   3. Mock mode (default): logs the message instead of sending, so the app works with zero credentials.
//
// To enable Interakt: set INTERAKT_API_KEY (from Interakt dashboard > Settings > Developer Settings)
// and INTERAKT_TEMPLATE_NAME to an approved template name. Interakt requires an approved template
// for the first message in a 24h window; plain text only works as a reply inside an open session.

const sentLog = [];

async function sendViaInterakt(toPhone, body) {
  const apiKey = process.env.INTERAKT_API_KEY;
  const templateName = process.env.INTERAKT_TEMPLATE_NAME;

  // Session message (reply inside an already-open 24h window) — plain text, no template needed.
  const payload = templateName
    ? {
        fullPhoneNumber: toPhone,
        type: 'Template',
        template: {
          name: templateName,
          languageCode: 'en',
          bodyValues: [body],
        },
      }
    : {
        fullPhoneNumber: toPhone,
        type: 'Session',
        message: { text: { body } },
      };

  const res = await fetch('https://api.interakt.ai/v1/public/message/', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Interakt send failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return { provider: 'interakt', ...data };
}

async function sendViaMetaDirect(toPhone, body) {
  const accessToken = process.env.META_ACCESS_TOKEN;
  const phoneNumberId = process.env.META_PHONE_NUMBER_ID;
  const version = process.env.META_GRAPH_VERSION || 'v20.0';

  const res = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toPhone,
      type: 'text',
      text: { body },
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Meta send failed: ${JSON.stringify(data)}`);
  }
  return { provider: 'meta', ...data };
}

export async function sendWhatsAppMessage(toPhone, body) {
  if (process.env.INTERAKT_API_KEY) {
    return sendViaInterakt(toPhone, body);
  }
  if (process.env.META_ACCESS_TOKEN && process.env.META_PHONE_NUMBER_ID) {
    return sendViaMetaDirect(toPhone, body);
  }
  sentLog.push({ to: toPhone, body, at: new Date().toISOString(), mock: true });
  return { mock: true, to: toPhone, body };
}

export function getMockSentLog() {
  return sentLog;
}
