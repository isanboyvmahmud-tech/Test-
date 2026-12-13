function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatNumber(num) {
  return String(Math.floor(Number(num) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

async function sendPurchaseAlert({ token, adminChatIds, payload }) {
  const buyerName = escapeHtml(payload.buyerName || 'Talaba');
  const productName = escapeHtml(payload.productName || 'Sovg‘a');
  const price = formatNumber(payload.price);
  const walletAfter = formatNumber(payload.walletAfter);
  const totalCoins = formatNumber(payload.totalCoins);

  const tgUser = payload.telegramUser && typeof payload.telegramUser === 'object' ? payload.telegramUser : null;
  let tgLine = '';
  if (tgUser && tgUser.id) {
    const uname = tgUser.username ? ` (@${escapeHtml(tgUser.username)})` : '';
    tgLine = `\n✈️ <b>Telegram:</b> <a href="tg://user?id=${Number(tgUser.id)}">${escapeHtml(tgUser.first_name || 'Profil')}</a>${uname}`;
  }

  const nowStr = new Date().toLocaleString('uz-UZ', {
    timeZone: 'Asia/Tashkent',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  const text =
    `🛍 <b>Yangi xarid! (Coin Do‘koni)</b>\n\n` +
    `👤 <b>Xaridor:</b> ${buyerName}${tgLine}\n` +
    `🎁 <b>Sotib oldi:</b> ${productName}\n` +
    `🪙 <b>Narxi:</b> ${price} Coin\n` +
    `💼 <b>Qolgan hamyoni:</b> ${walletAfter} Coin\n` +
    `🏆 <b>Jami yig‘ilgan:</b> ${totalCoins} Coin\n` +
    `🕒 <b>Vaqt:</b> ${escapeHtml(nowStr)}`;

  const results = [];
  for (const chatId of adminChatIds) {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML'
      })
    });
    results.push(resp.ok);
  }
  return results.some(Boolean);
}

module.exports = async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const rawAdmin = process.env.TELEGRAM_ADMIN_CHAT_ID || '';
  const adminChatIds = rawAdmin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      hasToken: Boolean(token),
      hasAdminChatId: adminChatIds.length > 0
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!token || adminChatIds.length === 0) {
    return res.status(200).json({
      ok: false,
      skipped: true,
      reason: 'TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID not configured'
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    if (!body.productName) {
      return res.status(400).json({ ok: false, error: 'Missing productName' });
    }
    const sent = await sendPurchaseAlert({ token, adminChatIds, payload: body });
    return res.status(200).json({ ok: sent });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err.message });
  }
};

module.exports.sendPurchaseAlert = sendPurchaseAlert;
