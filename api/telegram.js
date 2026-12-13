module.exports = async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      service: 'Milliy Sertifikat Telegram Bot Webhook',
      configured: Boolean(token)
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!token) {
    return res.status(200).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN env var not set' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const msg = update.message || update.edited_message;
    if (!msg || !msg.chat || !msg.chat.id) {
      return res.status(200).json({ ok: true });
    }

    const chatId = msg.chat.id;
    const firstName = (msg.from && msg.from.first_name) || 'Talaba';
    const hostUrl = req.headers && req.headers.host ? `https://${req.headers.host}` : '';
    const webAppUrl = (process.env.WEBAPP_URL || hostUrl).replace(/\/+$/, '');

    const text =
      `Assalomu alaykum, ${firstName}! 🎓\n\n` +
      `📚 *Milliy Sertifikat Tayyorlov Platformasi*ga xush kelibsiz:\n` +
      `• 3 ta fan: Matematika, Ona tili, Ingliz tili (har biri 30 savoldan)\n` +
      `• 1–20: Asosiy Test (osondan qiyiniga) + 21–30: Mok Imtihon bloki\n` +
      `• Har to‘g‘ri javobga +3 Coin va 10 xil sovg‘ali Do‘kon\n\n` +
      `Testni boshlash uchun quyidagi tugmani bosing 👇`;

    const replyMarkup = webAppUrl
      ? {
          inline_keyboard: [
            [
              {
                text: '🚀 Test va Coin Do‘konini ochish',
                web_app: { url: webAppUrl }
              }
            ]
          ]
        }
      : undefined;

    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        reply_markup: replyMarkup
      })
    });

    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err.message });
  }
};
