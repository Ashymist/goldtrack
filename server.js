'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = parseInt(process.env.GOLDTRACK_PORT || '4587', 10);
const HOST = process.env.GOLDTRACK_HOST || '127.0.0.1';

const DATA_DIR = process.env.GOLDTRACK_DATA_DIR ||
  (process.env.XDG_DATA_HOME
    ? path.join(process.env.XDG_DATA_HOME, 'goldtrack')
    : path.join(os.homedir(), '.local', 'share', 'goldtrack'));
const DATA_FILE = path.join(DATA_DIR, 'data.json');

const PUB_DIR = path.join(__dirname, 'public');

const DEFAULT_AVATAR = 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="48" fill="#1e9e63"/><circle cx="128" cy="100" r="44" fill="#0c7a4b"/><path d="M128 156c-46 0-72 22-74 58-6 22 6 42 26 42h96c20 0 32-20 26-42-2-36-28-58-74-58z" fill="#0c7a4b"/><circle cx="108" cy="94" r="6" fill="#fff"/><circle cx="148" cy="94" r="6" fill="#fff"/></svg>`).toString('base64');

function defaultData() {
  return {
    version: 1,
    settings: {
      avatar: DEFAULT_AVATAR,
      displayName: 'Gold Tracker'
    },
    graph: {
      blocks: {},
      edges: [],
      nextId: 100
    },
    categories: {},
    progress: []
  };
}

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const d = defaultData();
      // merge shallowly, keep stored values
      return Object.assign(d, parsed, {
        settings: Object.assign(d.settings, parsed.settings || {}),
        categories: Object.assign(d.categories, parsed.categories || {}),
        graph: Object.assign(d.graph, parsed.graph || { category: 'Без категории' })
      });
    }
  } catch (e) {
    console.error('[goldtrack] Failed to read data file, starting fresh:', e.message);
  }
  return defaultData();
}

let DATA = load();
fs.mkdirSync(DATA_DIR, { recursive: true });

let saveTimer = null;
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(DATA, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 150);
}
setInterval(() => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); } }, 5000);

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, maxBytes = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('Payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + req.headers.host);
  const pathname = decodeURIComponent(url.pathname);

  try {
    // ---------------- REST API ----------------
    if (pathname.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

      if (pathname === '/api/graph' && req.method === 'GET') return sendJSON(res, 200, DATA.graph);
      if (pathname === '/api/graph' && req.method === 'PUT') {
        DATA.graph = JSON.parse(await readBody(req));
        scheduleSave();
        return sendJSON(res, 200, { ok: true });
      }
      if (pathname === '/api/settings' && req.method === 'GET') return sendJSON(res, 200, DATA.settings);
      if (pathname === '/api/settings' && req.method === 'PUT') {
        DATA.settings = JSON.parse(await readBody(req));
        scheduleSave();
        return sendJSON(res, 200, { ok: true });
      }
      if (pathname === '/api/categories' && req.method === 'GET') return sendJSON(res, 200, DATA.categories);
      if (pathname === '/api/categories' && req.method === 'PUT') {
        DATA.categories = JSON.parse(await readBody(req));
        scheduleSave();
        return sendJSON(res, 200, { ok: true });
      }
      if (pathname === '/api/progress' && req.method === 'GET') return sendJSON(res, 200, DATA.progress);
      if (pathname === '/api/progress' && req.method === 'POST') {
        const item = JSON.parse(await readBody(req, 60 * 1024 * 1024));
        item.id = item.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
        if (!item.date) item.date = new Date();
        if (!item.category) item.category = '';
        DATA.progress.unshift(item);
        scheduleSave();
        return sendJSON(res, 200, item);
      }
      if (pathname.startsWith('/api/progress/') && req.method === 'PUT') {
        const id = pathname.slice('/api/progress/'.length);
        const body = JSON.parse(await readBody(req, 60 * 1024 * 1024));
        const idx = DATA.progress.findIndex(p => p.id === id);
        if (idx === -1) return sendJSON(res, 404, { error: 'Not found' });
        DATA.progress[idx] = Object.assign({}, DATA.progress[idx], body, { id });
        scheduleSave();
        return sendJSON(res, 200, DATA.progress[idx]);
      }
      if (pathname.startsWith('/api/progress/') && req.method === 'DELETE') {
        const id = pathname.slice('/api/progress/'.length);
        DATA.progress = DATA.progress.filter(p => p.id !== id);
        scheduleSave();
        return sendJSON(res, 200, { ok: true });
      }
      return sendJSON(res, 404, { error: 'Not found' });
    }

    // ---------------- static ----------------
    let rel = pathname === '/' ? '/index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.join(PUB_DIR, rel);
    if (!filePath.startsWith(PUB_DIR)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); res.end('Not found'); return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const data = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    console.error('[goldtrack] Request error:', e.message);
    if (!res.headersSent) sendJSON(res, 500, { error: e.message });
    else res.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`goldtrack running at http://${HOST}:${PORT}`);
  console.log(`data stored in ${DATA_FILE}`);
});

function shutdown() {
  clearTimeout(saveTimer);
  try { save(); } catch (e) { console.error('save failed', e); }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);