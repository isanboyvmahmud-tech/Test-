const crypto = require('crypto');

const OWNER_ID = 'mahmud_isanboyev';
const OWNER_COINS = 1000000000000000;
const OWNER_DEFAULT = {
  id: OWNER_ID,
  firstName: 'Mahmud',
  lastName: 'Isanboyev',
  fullName: 'Mahmud Isanboyev',
  totalEarnedCoins: OWNER_COINS,
  solvedCount: 0,
  avgGrade: 'A+',
  createdAt: 1797168969237,
  updatedAt: 1797168969237
};

const DEFAULT_PIN_SALT = 'ms_vip_2026_salt_942';
const DEFAULT_PIN_HASH = '58ee96be4c14151989a8b467b0ad7f113aae1a35238265326d55249a4f6d10a7';

function isProtectedAccount(userId) {
  return String(userId || '').trim().toLowerCase() === OWNER_ID;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyOwnerPin(submittedPin) {
  const pin = String(submittedPin || '').trim();
  if (!pin) return false;

  const envPin = String(process.env.OWNER_PIN || '').trim();
  if (envPin) {
    return timingSafeEqualStr(pin, envPin);
  }

  const derived = crypto.scryptSync(pin, DEFAULT_PIN_SALT, 32);
  const expected = Buffer.from(DEFAULT_PIN_HASH, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function ensureOwnerInUsers(users) {
  const list = Array.isArray(users) ? users.map((u) => ({ ...u })) : [];
  const idx = list.findIndex((u) => u && u.id === OWNER_ID);

  if (idx === -1) {
    list.push({ ...OWNER_DEFAULT });
  } else {
    const existing = list[idx];
    list[idx] = {
      ...existing,
      totalEarnedCoins: Math.max(Number(existing.totalEarnedCoins) || 0, OWNER_COINS),
      avgGrade: !existing.avgGrade || existing.avgGrade === '--' ? 'A+' : existing.avgGrade
    };
  }

  return list.sort((a, b) => {
    if ((b.totalEarnedCoins || 0) !== (a.totalEarnedCoins || 0)) {
      return (b.totalEarnedCoins || 0) - (a.totalEarnedCoins || 0);
    }
    if ((b.solvedCount || 0) !== (a.solvedCount || 0)) {
      return (b.solvedCount || 0) - (a.solvedCount || 0);
    }
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

module.exports = {
  OWNER_ID,
  OWNER_COINS,
  OWNER_DEFAULT,
  isProtectedAccount,
  verifyOwnerPin,
  ensureOwnerInUsers
};
