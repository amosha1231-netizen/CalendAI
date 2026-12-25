// Minimal transactional email through Resend's HTTP API (no dependency).
// Needs RESEND_API_KEY and MAIL_FROM (e.g. "CalendAI <reminders@calendai.org>",
// a sender on a domain verified in Resend). Without them nothing is sent and
// callers get { sent: false, reason: 'not_configured' }.
function isConfigured(env = process.env) {
  return !!(env.RESEND_API_KEY && env.MAIL_FROM);
}

async function sendMail({ to, subject, html, text }, { env = process.env, fetchFn = globalThis.fetch } = {}) {
  if (!isConfigured(env)) return { sent: false, reason: 'not_configured' };
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html, text })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { sent: false, reason: 'provider_error', status: res.status, detail: body.slice(0, 200) };
  }
  return { sent: true };
}

module.exports = { sendMail, isConfigured };
