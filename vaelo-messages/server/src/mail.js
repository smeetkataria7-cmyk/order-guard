// Transactional email via Postmark. Without POSTMARK_TOKEN, mails are logged (dev) and kept in memory for tests.
const sent = [];

async function sendMail({ to, subject, text }) {
  sent.push({ to, subject, text });
  if (!process.env.POSTMARK_TOKEN) {
    console.log(`[mail mock] to=${to} subject=${subject}\n${text}`);
    return { mock: true };
  }
  const res = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "X-Postmark-Server-Token": process.env.POSTMARK_TOKEN },
    body: JSON.stringify({ From: process.env.MAIL_FROM || "hello@vaelocreative.com", To: to, Subject: subject, TextBody: text, MessageStream: "outbound" }),
  });
  if (!res.ok) throw new Error(`Postmark send failed (${res.status})`);
  return { mock: false };
}

module.exports = { sendMail, sentMail: sent };
