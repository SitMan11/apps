const { config } = require('../config');

async function telegramSendMessage({ chatId, text }) {
  if (!config.telegram.botToken) {
    return { ok: false, skipped: true, reason: 'missing_TELEGRAM_BOT_TOKEN' };
  }
  const targetChatId = chatId || config.telegram.defaultChatId;
  if (!targetChatId) return { ok: false, skipped: true, reason: 'missing_chat_id' };

  const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: targetChatId, text }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, json };
  return { ok: true, json };
}

module.exports = { telegramSendMessage };

