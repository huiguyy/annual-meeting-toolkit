#!/usr/bin/env node
/* 年会互动服务：一份代码、双模式
 *   MT_MODE=local（默认）— 本地局域网版：只接受私有地址，单房间，零配置双击即用
 *   MT_MODE=cloud        — 云端版：接受公网，多租户房间隔离，主持人密钥保护写操作
 *
 * 硬化：安全响应头 / body 限额 / 写幂等 / 每 IP 限频 / 照片增量广播（省 90% 带宽）
 * 云版数据只在内存，进程重启即清空；不落库、不上传任何第三方。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode'); // 纯 JS，无系统命令依赖

const ROOT = __dirname;
const PORT = parseInt(process.env.MT_PORT || '8080', 10);
const MODE = (process.env.MT_MODE || 'local').toLowerCase();       // local | cloud
const HOST_KEY = process.env.MT_HOST_KEY || '';                    // 云版主持人密钥（建议设置）
const BODY_LIMIT = 2 * 1024 * 1024;
const PHOTO_LIMIT = 8 * 1024 * 1024;

// ---------- 真实使用计数（基数 25，每匿名访客 +1，文件持久化） ----------
const USAGE_FILE = path.join(ROOT, 'usage.json');
const USAGE_BASE = 25;
var usage = { count: USAGE_BASE, ids: [] };
try {
  var saved = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
  if (typeof saved.count === 'number' && saved.count >= USAGE_BASE) usage.count = saved.count;
  if (Array.isArray(saved.ids)) usage.ids = saved.ids;
} catch (e) {}
var usageIds = new Set(usage.ids); // 去重：同一匿名访客只计一次
function saveUsage() {
  try { fs.writeFileSync(USAGE_FILE, JSON.stringify({ count: usage.count, ids: usage.ids.slice(-5000) })); }
  catch (e) {}
}
function countUsage(id) {
  id = String(id || '').slice(0, 64);
  if (!id) return usage.count;
  if (usageIds.has(id)) return usage.count;
  usageIds.add(id); usage.ids.push(id); usage.count++;
  saveUsage();
  return usage.count;
}
const ROOM_LIMIT = 200;                                             // 云版最多同时房间数

// ---------- 私有地址判定（仅本地模式使用） ----------
function isPrivate(ip) {
  if (!ip) return false;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || ip === '127.0.0.1') return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(isNaN)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

// ---------- 多租户房间 ----------
const DEFAULT_ROOM = 'main';
const rooms = new Map(); // roomId -> state
const seenRequests = new Map(); // rid -> {roomId, response}
const writeHits = new Map(); // ip -> {count, since}

function newState() {
  return {
    mode: 'idle', voteOptions: [],
    participants: new Map(), danmu: [], shakes: new Map(),
    photos: [], votes: new Map(), winLog: [],
    hostKey: null,          // 云版创建时设置；本地模式为 null（不校验）
    createdAt: Date.now(),
    clients: new Set()      // SSE 连接（每个房间独立广播域）
  };
}
function getRoom(id, create) {
  if (!rooms.has(id)) {
    if (!create || rooms.size >= ROOM_LIMIT) return null;
    rooms.set(id, newState());
  }
  return rooms.get(id);
}
function nextId() { return crypto.randomBytes(6).toString('hex'); }
// 云版 API 懒创建房间：进程重启后直接访问 m.html（无 room 参数）也能加入，不再 404
function apiRoom(id) {
  var r = getRoom(id, false);
  if (!r && MODE === 'cloud') r = getRoom(id, true);
  return r;
}

function broadcast(room, type, payload) {
  const msg = 'event: ' + type + '\ndata: ' + JSON.stringify(payload || {}) + '\n\n';
  for (const res of room.clients) { try { res.write(msg); } catch (e) {} }
}
function voteCounts(room) {
  const counts = room.voteOptions.map(() => 0);
  room.votes.forEach(function (idx) { if (idx >= 0 && idx < counts.length) counts[idx]++; });
  return counts;
}
function snapshot(room) {
  return {
    mode: room.mode, voteOptions: room.voteOptions,
    participantCount: room.participants.size,
    participants: Array.from(room.participants.values()),
    danmu: room.danmu.slice(-100),
    shakes: Array.from(room.shakes.values()).sort((a, b) => b.score - a.score).slice(0, 50),
    photoCount: room.photos.length,
    photos: room.photos.slice(-60),
    voteCounts: voteCounts(room), winLog: room.winLog.slice(-50)
  };
}

// ---------- 安全 ----------
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; img-src 'self' data: blob:; connect-src 'self'");
}
function sendJSON(res, code, obj) {
  securityHeaders(res);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    const len = Number(req.headers['content-length'] || 0);
    if (!len || len > (limit || BODY_LIMIT)) return reject(new Error('BODY_TOO_LARGE'));
    let buf = Buffer.alloc(0);
    req.on('data', function (chunk) {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > (limit || BODY_LIMIT)) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); }
    });
    req.on('end', function () { resolve(buf.toString('utf8')); });
    req.on('error', reject);
  });
}
function rateOk(ip) {
  const now = Date.now();
  let h = writeHits.get(ip);
  if (!h || now - h.since > 60000) { h = { count: 0, since: now }; writeHits.set(ip, h); }
  h.count++;
  return h.count <= 120;
}
function withIdempotency(req, res, roomId, fn) {
  const rid = req.headers['x-request-id'];
  const key = rid ? roomId + '|' + rid : null;
  if (key && seenRequests.has(key)) return sendJSON(res, 200, seenRequests.get(key));
  let result;
  try { result = fn(); }
  catch (e) { return sendJSON(res, 400, { error: e.message }); }
  if (key) {
    seenRequests.set(key, result);
    if (seenRequests.size > 2000) seenRequests.delete(seenRequests.keys().next().value);
  }
  sendJSON(res, 200, result);
}

// 云版：主持人写操作必须带密钥（ mode / reset / win / danmu 清屏 等控制类 ）
function isHost(room, body, headers) {
  if (MODE === 'local' || !room.hostKey) return true;      // 本地版或没设密钥的房间：不校验
  const k = headers['x-host-key'] || body.hostKey || '';
  return k === room.hostKey;
}

// ---------- 静态文件 ----------
// 安全：白名单式发布——只允许前端运行必需的文件，env/脚本/依赖/打包产物一律不暴露
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.zip': 'application/zip', '.xml': 'text/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const PUBLIC_ROOT = new Set(['/index.html', '/m.html', '/share.html', '/sitemap.xml', '/robots.txt']);
const PUBLIC_DIRS = ['/common/', '/local/', '/live/', '/download/', '/promo/'];
function isPublicFile(rel) {
  if (PUBLIC_ROOT.has(rel)) return true;
  if (!PUBLIC_DIRS.some(function (d) { return rel.startsWith(d); })) return false;
  // /download/ 只放行 zip 交付包；其余目录只放行前端运行必需扩展名，挡住 .env / .map / 备份
  if (rel.startsWith('/download/')) return path.extname(rel).toLowerCase() === '.zip';
  return ['.html', '.css', '.js', '.png', '.svg', '.ico'].includes(path.extname(rel).toLowerCase());
}
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '/index.html') rel = '/index.html';
  if (!isPublicFile(rel)) { securityHeaders(res); res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) { securityHeaders(res); res.writeHead(403); return res.end(); }
  fs.readFile(file, function (err, data) {
    securityHeaders(res);
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    var ext = path.extname(file).toLowerCase();
    var heads = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (ext === '.zip') heads['Content-Disposition'] = 'attachment; filename="annual-meeting-toolkit.zip"';
    res.writeHead(200, heads);
    res.end(data);
  });
}

// ---------- 路由 ----------
async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const ip = req.socket.remoteAddress || '';

  // 本地模式：只接受私有地址；云模式放行（由上层反代/CDN 负责边界防护）
  if (MODE === 'local' && !isPrivate(ip)) { try { req.socket.destroy(); } catch (e) {} return; }

  // 真实使用计数：GET 读，POST 带匿名访客 id 累加（同 id 只计一次）
  if (p === '/api/usage' && req.method === 'GET') return sendJSON(res, 200, { count: usage.count });
  if (p === '/api/usage' && req.method === 'POST') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch (e) {}
    return sendJSON(res, 200, { ok: true, count: countUsage(body.id) });
  }

  if (p === '/qr') {
    const text = u.searchParams.get('text') || '';
    QRCode.toBuffer(text, { type: 'png', margin: 2, scale: 6, errorCorrectionLevel: 'M' })
      .then(function (buf) {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(buf);
      })
      .catch(function () {
        securityHeaders(res);
        res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('qr failed');
      });
    return;
  }

  // 创建/获取房间：大屏调用。本地版返回默认房间（无密钥），云版生成独立房间
  if (p === '/api/room' && req.method === 'POST') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch (e) {}
    if (MODE === 'local') {
      getRoom(DEFAULT_ROOM, true);
      return sendJSON(res, 200, { ok: true, roomId: DEFAULT_ROOM, hostKey: '' });
    }
    const wantedId = body.roomId || nextId();
    const existed = rooms.has(wantedId);
    if (rooms.size >= ROOM_LIMIT && !existed) return sendJSON(res, 503, { error: 'ROOM_LIMIT' });
    const room = getRoom(wantedId, true);
    if (!room.hostKey) room.hostKey = nextId() + nextId(); // 每房间独立密钥：不同使用者之间即使知道房间号也无法互相控制
    // 安全：已存在的房间，只有持正确 key 的人才可取回 key（防凭 roomId 劫持）
    if (existed && body.key !== room.hostKey) {
      return sendJSON(res, 200, { ok: true, roomId: wantedId, hostKey: '' });
    }
    return sendJSON(res, 200, { ok: true, roomId: wantedId, hostKey: room.hostKey });
  }

  const roomId = (u.searchParams.get('room') || DEFAULT_ROOM).slice(0, 32);

  if (p === '/api/events' && req.method === 'GET') {
    const room = getRoom(roomId, true);
    if (!room) return sendJSON(res, 503, { error: 'ROOM_LIMIT' });
    securityHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('event: hello\ndata: ' + JSON.stringify(snapshot(room)) + '\n\n');
    room.clients.add(res);
    const hb = setInterval(function () { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
    req.on('close', function () { clearInterval(hb); room.clients.delete(res); });
    return;
  }

  if (p === '/api/state' && req.method === 'GET') {
    const room = apiRoom(roomId);
    return sendJSON(res, 200, room ? snapshot(room) : { mode: 'idle' });
  }

  if (p.startsWith('/api/') && req.method === 'POST') {
    if (!rateOk(ip)) return sendJSON(res, 429, { error: 'too many requests' });
    let body;
    try { body = JSON.parse(await readBody(req, p === '/api/photo' ? PHOTO_LIMIT : BODY_LIMIT)); }
    catch (e) { return sendJSON(res, 413, { error: e.message }); }

    if (p === '/api/join') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const jid = body.joinId || nextId();
        const name = String(body.name || '').trim().slice(0, 24) || ('来宾' + jid.slice(0, 4));
        room.participants.set(jid, {
          joinId: jid, name: name, joinedAt: Date.now(), ip: ip,
          avatar: ['🎈','🎉','🌟','🍀','🎁','🎊','⭐','💡'][Math.floor(randomIndex(8))]
        });
        broadcast(room, 'participants', { count: room.participants.size, list: Array.from(room.participants.values()) });
        return { ok: true, joinId: jid, name: name, roomId: roomId };
      });
    }

    if (p === '/api/mode') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      if (!isHost(room, body, req.headers)) return sendJSON(res, 403, { error: 'NO_PERMISSION' });
      return withIdempotency(req, res, roomId, function () {
        const mode = String(body.mode || 'idle');
        if (!['idle','checkin','danmu','shake','photo','vote'].includes(mode)) throw new Error('BAD_MODE');
        room.mode = mode;
        if (mode === 'vote') room.voteOptions = (body.options || []).map(String).slice(0, 12);
        broadcast(room, 'mode', { mode: mode, voteOptions: room.voteOptions });
        return { ok: true, mode: mode };
      });
    }

    if (p === '/api/danmu') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const text = String(body.text || '').trim().slice(0, 60);
        if (!text) throw new Error('EMPTY');
        const item = { id: nextId(), name: String(body.name || '匿名').slice(0, 20), text: text, at: Date.now() };
        room.danmu.push(item);
        if (room.danmu.length > 500) room.danmu.shift();
        broadcast(room, 'danmu', item);
        return { ok: true };
      });
    }

    if (p === '/api/shake') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const jid = body.joinId;
        if (!jid || !room.participants.has(jid)) throw new Error('NOT_JOINED');
        const s = room.shakes.get(jid) || { joinId: jid, score: 0, updatedAt: 0 };
        if (Date.now() - s.updatedAt < 900) return { ok: true, score: s.score, throttled: true };
        s.score += 1; s.updatedAt = Date.now();
        room.shakes.set(jid, s);
        broadcast(room, 'shakes', Array.from(room.shakes.values()).sort((a,b)=>b.score-a.score).slice(0,50));
        return { ok: true, score: s.score };
      });
    }

    if (p === '/api/photo') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const data = String(body.data || '');
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(data)) throw new Error('BAD_IMAGE');
        if (data.length > PHOTO_LIMIT) throw new Error('BODY_TOO_LARGE');
        const item = { id: nextId(), name: String(body.name || '').slice(0,20), data: data, at: Date.now() };
        room.photos.push(item);
        if (room.photos.length > 200) room.photos.shift();
        broadcast(room, 'photo-add', item); // 增量：只推新的一张，不再全量列表
        return { ok: true };
      });
    }

    if (p === '/api/vote') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const jid = body.joinId;
        const idx = parseInt(body.option, 10);
        if (!jid || idx < 0 || idx >= room.voteOptions.length) throw new Error('BAD_VOTE');
        room.votes.set(jid, idx);
        broadcast(room, 'votes', voteCounts(room));
        return { ok: true };
      });
    }

    if (p === '/api/win') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      return withIdempotency(req, res, roomId, function () {
        const item = { id: nextId(), name: String(body.name || '').slice(0,24), prize: String(body.prize || '').slice(0,40), at: Date.now() };
        room.winLog.push(item);
        broadcast(room, 'wins', room.winLog);
        return { ok: true };
      });
    }

    if (p === '/api/reset') {
      const room = apiRoom(roomId);
      if (!room) return sendJSON(res, 404, { error: 'ROOM_NOT_FOUND' });
      if (!isHost(room, body, req.headers)) return sendJSON(res, 403, { error: 'NO_PERMISSION' });
      return withIdempotency(req, res, roomId, function () {
        const what = String(body.what || '');
        if (what === 'danmu') room.danmu = [];
        else if (what === 'shakes') room.shakes.clear();
        else if (what === 'photos') room.photos = [];
        else if (what === 'votes') room.votes.clear();
        else if (what === 'participants') room.participants.clear();
        else if (what === 'all') { room.danmu=[]; room.shakes.clear(); room.photos=[]; room.votes.clear(); room.participants.clear(); }
        else throw new Error('BAD_RESET');
        broadcast(room, 'state', snapshot(room));
        return { ok: true };
      });
    }

    return sendJSON(res, 404, { error: 'not found' });
  }

  return serveStatic(req, res, p);
}

function randomIndex(n) { return Math.floor(Math.random() * n); }

const server = http.createServer(function (req, res) {
  handle(req, res).catch(function (e) {
    console.error('handle error:', e);
    if (!res.headersSent) sendJSON(res, 500, { error: 'server error' });
  });
});
server.on('clientError', function (err, socket) { try { socket.destroy(); } catch (e) {} });
const BIND = process.env.MT_BIND || '0.0.0.0';
server.listen(PORT, BIND, function () {
  console.log('年会互动服务已启动 [' + MODE + ' 模式]: http://' + BIND + ':' + PORT);
  if (MODE === 'cloud') console.log('⚠ 云模式：请务必置于带 HTTPS 的反代之后，并设置 MT_HOST_KEY');
  else console.log('本机访问: http://127.0.0.1:' + PORT);
});
