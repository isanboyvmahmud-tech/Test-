const { OWNER_ID, OWNER_COINS, isProtectedAccount, verifyOwnerPin } = require('./_owner');

const ATTEMPT_WINDOW_MS = 60 * 1000;
const MAX_ATTEMPTS_PER_WINDOW = 6;
const failedAttempts = new Map();

function getClientKey(req) {
  const fwd = req && req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return (req && req.socket && req.socket.remoteAddress) || 'local';
}

function isRateLimited(clientKey) {
  const now = Date.now();
  const rec = failedAttempts.get(clientKey);
  if (!rec) return false;
  if (now - rec.firstAt > ATTEMPT_WINDOW_MS) {
    failedAttempts.delete(clientKey);
    return false;
  }
  return rec.count >= MAX_ATTEMPTS_PER_WINDOW;
}

function recordFailedAttempt(clientKey) {
  const now = Date.now();
  const rec = failedAttempts.get(clientKey);
  if (!rec || now - rec.firstAt > ATTEMPT_WINDOW_MS) {
    failedAttempts.set(clientKey, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  } catch {
    return res.status(400).json({ ok: false, error: 'Noto‘g‘ri so‘rov formati' });
  }

  const userId = String(body.userId || '').trim().toLowerCase();
  if (!isProtectedAccount(userId)) {
    return res.status(400).json({ ok: false, error: 'Bu hisob uchun PIN talab qilinmaydi' });
  }

  const clientKey = getClientKey(req);
  if (isRateLimited(clientKey)) {
    return res.status(429).json({
      ok: false,
      error: 'Juda ko‘p noto‘g‘ri urinish. 1 daqiqadan keyin qayta urinib ko‘ring.'
    });
  }

  if (!verifyOwnerPin(body.pin)) {
    recordFailedAttempt(clientKey);
    return res.status(403).json({
      ok: false,
      error: 'Noto‘g‘ri PIN-kod! Qayta tekshirib kiriting.'
    });
  }

  failedAttempts.delete(clientKey);
  return res.status(200).json({
    ok: true,
    userId: OWNER_ID,
    coins: OWNER_COINS
  });
};
