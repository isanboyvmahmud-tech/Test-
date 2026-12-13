const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT_DIR = __dirname;
const HOST = process.env.HOST || '0.0.0.0';
const START_PORT = Number(process.env.PORT) || 5173;
const USERS_DB_FILE = path.join(ROOT_DIR, 'users-db.json');
const notifyPurchaseHandler = require('./api/notify-purchase');
const vipUnlockHandler = require('./api/vip-unlock');
const { ensureOwnerInUsers } = require('./api/_owner');

function loadLocalEnv() {
  for (const name of ['.env.local', '.env']) {
    const envPath = path.join(ROOT_DIR, name);
    if (!fs.existsSync(envPath)) continue;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    lines.forEach((line) => {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    });
  }
}
loadLocalEnv();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        addrs.push(info.address);
      }
    }
  }
  return addrs;
}

function readUsersDb() {
  try {
    if (!fs.existsSync(USERS_DB_FILE)) return [];
    const raw = fs.readFileSync(USERS_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUsersDb(users) {
  try {
    fs.writeFileSync(USERS_DB_FILE, JSON.stringify(users, null, 2), 'utf8');
  } catch (err) {
    console.error('Foydalanuvchilarni saqlashda xato:', err.message);
  }
}

function mergeUsers(existing, incomingList) {
  const map = new Map();
  existing.forEach((u) => {
    if (u && u.id) map.set(u.id, u);
  });
  incomingList.forEach((u) => {
    if (!u || !u.id) return;
    const prev = map.get(u.id);
    if (!prev || (u.updatedAt || 0) >= (prev.updatedAt || 0)) {
      map.set(u.id, u);
    }
  });
  return Array.from(map.values());
}

function resolveSafePath(urlPath) {
  const cleanUrl = decodeURIComponent((urlPath || '/').split('?')[0]);
  const relative = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_DIR, relative);
  if (resolved !== ROOT_DIR && !resolved.startsWith(ROOT_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function forwardToVercelHandler(handler, req, res) {
  const wrapRes = {
    status(code) {
      return {
        json(obj) {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(obj));
        }
      };
    }
  };
  if (req.method === 'GET') {
    handler(req, wrapRes);
    return true;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1e6) req.destroy();
  });
  req.on('end', () => {
    req.body = body;
    handler(req, wrapRes);
  });
  return true;
}

function handleApi(req, res) {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath === '/api/users' && req.method === 'GET') {
    const users = ensureOwnerInUsers(readUsersDb());
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ users }));
    return true;
  }

  if (urlPath === '/api/users' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const incoming = Array.isArray(payload.users) ? payload.users : payload.user ? [payload.user] : [];
        const merged = ensureOwnerInUsers(mergeUsers(readUsersDb(), incoming));
        writeUsersDb(merged);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ users: merged }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Noto‘g‘ri ma’lumot' }));
      }
    });
    return true;
  }

  if (urlPath === '/api/notify-purchase') {
    return forwardToVercelHandler(notifyPurchaseHandler, req, res);
  }

  if (urlPath === '/api/vip-unlock') {
    return forwardToVercelHandler(vipUnlockHandler, req, res);
  }

  return false;
}

function createAppServer() {
  return http.createServer((req, res) => {
    if (handleApi(req, res)) return;

    const filePath = resolveSafePath(req.url);
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Ruxsat etilmagan manzil');
      return;
    }

    fs.stat(filePath, (statErr, stats) => {
      const targetPath = !statErr && stats.isDirectory()
        ? path.join(filePath, 'index.html')
        : filePath;

      fs.readFile(targetPath, (readErr, data) => {
        if (readErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Sahifa topilmadi (404)');
          return;
        }
        const ext = path.extname(targetPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        res.end(data);
      });
    });
  });
}

function startListening(port) {
  const server = createAppServer();
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      startListening(port + 1);
      return;
    }
    console.error('Server xatosi:', err.message);
    process.exit(1);
  });

  server.listen(port, HOST, () => {
    const lanIps = getLanAddresses();
    console.log('');
    console.log('  Milliy Sertifikat Tayyorlov & Mok serveri ishga tushdi!');
    console.log(`  Kompyuterdan:          http://localhost:${port}`);
    if (lanIps.length > 0) {
      lanIps.forEach((ip) => {
        console.log(`  Telefondan (Wi-Fi):    http://${ip}:${port}`);
      });
    }
    console.log('  To‘xtatish uchun:      Ctrl + C');
    console.log('');
  });
}

startListening(START_PORT);
