const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_DB_FILE = path.join(os.tmpdir(), 'ms-global-users.json');
const HASH_KEY = 'ms_leaderboard_users_v1';
let memoryFallbackUsers = [];

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

function sanitizePublicUser(u) {
  if (!u || !u.id || !u.fullName) return null;
  return {
    id: String(u.id).slice(0, 80),
    firstName: String(u.firstName || '').slice(0, 40),
    lastName: String(u.lastName || '').slice(0, 40),
    fullName: String(u.fullName || '').slice(0, 85),
    totalEarnedCoins: Math.max(0, Math.floor(Number(u.totalEarnedCoins) || 0)),
    solvedCount: Math.max(0, Math.floor(Number(u.solvedCount) || 0)),
    avgGrade: String(u.avgGrade || '--').slice(0, 10),
    createdAt: Number(u.createdAt) || Date.now(),
    updatedAt: Number(u.updatedAt) || Date.now()
  };
}

function mergeLeaderboardUsers(existing, incoming) {
  const map = new Map();
  existing.forEach((raw) => {
    const u = sanitizePublicUser(raw);
    if (u) map.set(u.id, u);
  });
  incoming.forEach((raw) => {
    const u = sanitizePublicUser(raw);
    if (!u) return;
    const prev = map.get(u.id);
    if (!prev || u.totalEarnedCoins > prev.totalEarnedCoins || u.updatedAt >= prev.updatedAt) {
      map.set(
        u.id,
        prev
          ? {
              ...u,
              totalEarnedCoins: Math.max(prev.totalEarnedCoins, u.totalEarnedCoins),
              solvedCount: Math.max(prev.solvedCount, u.solvedCount),
              createdAt: Math.min(prev.createdAt, u.createdAt)
            }
          : u
      );
    }
  });
  return Array.from(map.values()).sort((a, b) => {
    if (b.totalEarnedCoins !== a.totalEarnedCoins) return b.totalEarnedCoins - a.totalEarnedCoins;
    if (b.solvedCount !== a.solvedCount) return b.solvedCount - a.solvedCount;
    return a.createdAt - b.createdAt;
  });
}

async function redisCommand(cfg, command) {
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  if (!resp.ok) throw new Error(`Redis HTTP ${resp.status}`);
  return resp.json();
}

async function readUsers(cfg) {
  if (cfg) {
    const data = await redisCommand(cfg, ['HGETALL', HASH_KEY]);
    const res = data && data.result;
    const list = [];
    if (Array.isArray(res)) {
      for (let i = 0; i + 1 < res.length; i += 2) {
        try {
          list.push(JSON.parse(res[i + 1]));
        } catch {
          // skip malformed entry
        }
      }
    } else if (res && typeof res === 'object') {
      Object.values(res).forEach((val) => {
        try {
          list.push(typeof val === 'string' ? JSON.parse(val) : val);
        } catch {
          // skip
        }
      });
    }
    return mergeLeaderboardUsers(list, []);
  }

  try {
    if (fs.existsSync(TMP_DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_DB_FILE, 'utf8'));
      if (Array.isArray(parsed)) memoryFallbackUsers = parsed;
    }
  } catch {
    // ignore /tmp read error
  }
  return mergeLeaderboardUsers(memoryFallbackUsers, []);
}

async function writeUsers(cfg, existing, incoming) {
  const merged = mergeLeaderboardUsers(existing, incoming);
  if (cfg) {
    for (const raw of incoming) {
      const clean = sanitizePublicUser(raw);
      if (!clean) continue;
      const latest = merged.find((u) => u.id === clean.id) || clean;
      await redisCommand(cfg, ['HSET', HASH_KEY, latest.id, JSON.stringify(latest)]);
    }
    return merged;
  }

  memoryFallbackUsers = merged;
  try {
    fs.writeFileSync(TMP_DB_FILE, JSON.stringify(merged), 'utf8');
  } catch {
    // ignore /tmp write error
  }
  return merged;
}

module.exports = async function handler(req, res) {
  const cfg = getRedisConfig();
  const mode = cfg ? 'redis' : 'memory';

  try {
    if (req.method === 'GET') {
      const users = await readUsers(cfg);
      return res.status(200).json({ ok: true, storage: mode, users });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const incoming = Array.isArray(body.users) ? body.users : body.user ? [body.user] : [];
      const existing = await readUsers(cfg);
      const users = await writeUsers(cfg, existing, incoming);
      return res.status(200).json({ ok: true, storage: mode, users });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    return res.status(200).json({ ok: false, storage: mode, users: [], error: err.message });
  }
};
