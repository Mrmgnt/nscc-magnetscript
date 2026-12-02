#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const client = require('../nsclient.js');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(__dirname, 'dist');
const PORT = Number(process.env.NSCC_UI_PORT || 37555);
const MAX_LOG_BUFFER = 400;
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

const APP_CODE = process.env.NSCC_APP_CODE || 'R4ZK!N1NJ4123';
const SESSION_SECRET = process.env.NSCC_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_TTL_SEC = 12 * 60 * 60;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 5;

const sessions = new Map();
const rateLimits = new Map();

const f = (name, label, value, type = 'number') => ({ name, label, value, type });

// [id, group, label, script, args, fields, mode, desc]
const rawActions = [
  ['play-web', 'Game Client', 'Main Ninja Saga (Web)', '', [], [], 'embed', 'Mainkan NinjaSaga.cc langsung di dalam web tanpa install file game di server, dengan Low Graphic Mode bawaan.'],

  ['daily', 'Daily', 'Jatah harian murni', 'ns_daily.js', ['--pure'], [], 'once', 'Menjalankan seluruh rutinitas harian murni (claim, mission/battle harian standar) dalam satu kali jalan.'],
  ['daily-hh', 'Daily', 'Daily + Hunting House', 'ns_daily.js', ['--pure', '--with-hh-battle'], [], 'once', 'Menjalankan jatah harian murni sekaligus menyelesaikan battle Hunting House.'],
  ['daily-login', 'Daily', 'Klaim login harian', 'ns_daily_login.js', [], [], 'once', 'Mengklaim hadiah absensi login harian karakter aktif.'],
  ['daily-level', 'Daily', 'Daily + leveling', 'ns_daily.js', ['--level', '$target'], [f('target', 'Target level', '100')], 'once', 'Menjalankan jatah harian lalu melanjutkan grinding leveling hingga target level tercapai.'],
  ['train', 'Daily', 'TP & SS Training', 'ns_train.js', ['all', '5', '3'], [], 'once', 'Menjalankan latihan Talent Point (TP) dan Sage/Scroll (SS) otomatis.'],

  ['eudemon', 'Hunting', 'Eudemon Dragon', 'ns_hunt.js', ['eudemon', '10', '10.5'], [], 'once', 'Auto battle Eudemon Dragon dengan jeda aman bawaan.'],
  ['hunt-house', 'Hunting', 'Hunting House penuh', 'ns_hunt.js', ['house', '10', '10.5'], [], 'once', 'Menyelesaikan seluruh kuota Hunting House harian secara otomatis.'],
  ['hunt-claim', 'Hunting', 'Claim Hunting Passport', 'ns_hunt.js', ['claim'], [], 'once', 'Mengklaim reward Hunting Passport yang sudah siap diambil.'],
  ['hunt-status', 'Hunting', 'Status Hunting', 'ns_hunt.js', ['status'], [], 'tool', 'Mengecek sisa kuota dan status Hunting House / Eudemon tanpa bertarung.'],
  ['hunt-both', 'Hunting', 'Hunting House + Eudemon', 'ns_hunt.js', ['both', '10', '10.5'], [], 'once', 'Menjalankan Hunting House dan Eudemon Dragon secara berurutan.'],

  ['thank-status', 'Thanksgiving', 'Status event', 'ns_thanksgiving.js', ['status'], [], 'tool', 'Melihat progres, token, dan kuota event Thanksgiving karakter aktif.'],
  ['thank-battle', 'Thanksgiving', 'Auto Battle', 'ns_thanksgiving.js', ['battle'], [], 'once', 'Menjalankan auto battle pada event Thanksgiving.'],
  ['thank-minigame', 'Thanksgiving', 'Auto mini-game', 'ns_thanksgiving.js', ['minigame'], [], 'once', 'Menyelesaikan mini-game event Thanksgiving secara otomatis.'],
  ['thank-full', 'Thanksgiving', 'Full event', 'ns_thanksgiving.js', ['full'], [], 'once', 'Menjalankan seluruh rangkaian event Thanksgiving (battle + mini-game + claim) satu siklus.'],
  ['thank-loop', 'Thanksgiving', 'Loop full event', 'ns_thanksgiving.js', ['loop', 'full'], [], 'loop', 'Menjalankan event Thanksgiving secara berulang terus-menerus hingga dihentikan.'],
  ['thank-lucky', 'Thanksgiving', 'Lucky Draw', 'ns_thanksgiving.js', ['lucky-draw'], [], 'once', 'Melakukan Lucky Draw menggunakan tiket/poin Thanksgiving yang tersedia.'],

  ['christmas-status', 'Christmas', 'Status event', 'ns_christmas.js', ['status'], [], 'tool', 'Mengecek progres, kuota battle, mini-game, dan gacha event Christmas.'],
  ['christmas-battle', 'Christmas', 'Battle priority', 'ns_christmas.js', ['battle'], [], 'once', 'Menjalankan battle Christmas sesuai prioritas tier optimal.'],
  ['christmas-mystery', 'Christmas', 'Battle Mystery', 'ns_christmas.js', ['battle', '--tier', 'mystery'], [], 'once', 'Fokus menjalankan battle Christmas tier Mystery.'],
  ['christmas-hard', 'Christmas', 'Battle Hard', 'ns_christmas.js', ['battle', '--tier', 'hard'], [], 'once', 'Fokus menjalankan battle Christmas tier Hard.'],
  ['christmas-mini', 'Christmas', 'Auto mini-game', 'ns_christmas.js', ['minigame'], [], 'once', 'Menyelesaikan mini-game event Christmas secara otomatis.'],
  ['christmas-gacha', 'Christmas', 'Auto gacha', 'ns_christmas.js', ['gacha'], [], 'once', 'Melakukan spin gacha event Christmas otomatis.'],
  ['christmas-full', 'Christmas', 'Full Christmas', 'ns_christmas.js', ['full'], [], 'once', 'Menjalankan seluruh rangkaian event Christmas dalam satu siklus penuh.'],
  ['christmas-loop', 'Christmas', 'Loop Christmas', 'ns_christmas.js', ['loop', 'full'], [], 'loop', 'Menjalankan full event Christmas berulang secara otomatis sampai dihentikan.'],

  ['grade-all', 'Misi & Level', 'Grade S stage 1-4', 'ns_grade_s.js', ['1-4', '$delay'], [f('delay', 'Jeda battle (detik)', '11')], 'once', 'Menjalankan misi Grade S stage 1 sampai 4 dengan jeda antar battle yang dapat diatur.'],
  ['grade-loop', 'Misi & Level', 'Grade S loop', 'ns_grade_s.js', ['loop', '$delay'], [f('delay', 'Jeda battle (detik)', '11')], 'loop', 'Mengulang farming Grade S terus-menerus dengan jeda battle kustom.'],
  ['grade-history', 'Misi & Level', 'History Grade S', 'ns_grade_s.js', ['history', '30', '--all'], [], 'tool', 'Menampilkan riwayat 30 hasil run Grade S terakhir.'],
  ['level', 'Misi & Level', 'Auto leveling + ujian', 'ns_level.js', ['$target', '$delay'], [f('target', 'Target level', '100'), f('delay', 'Jeda misi (detik)', '3')], 'once', 'Grinding EXP lewat misi sekaligus otomatis mengikuti ujian naik pangkat (Chunin/Jounin/dst).'],
  ['mission-only', 'Misi & Level', 'Grinding misi saja', 'ns_level.js', ['$target', '$delay', '--only-mission', '--no-event'], [f('target', 'Target level', '100'), f('delay', 'Jeda misi (detik)', '3')], 'once', 'Grinding misi murni menuju target level tanpa ujian dan tanpa event.'],
  ['missions', 'Misi & Level', 'Daftar misi', 'ns_mission.js', ['$grade'], [f('grade', 'Grade (kosong = semua)', '', 'text')], 'tool', 'Menampilkan daftar misi yang tersedia beserta filter Grade (C/B/A/S/E/D).'],

  ['state', 'Karakter', 'Status karakter', 'ns_state.js', [], [], 'tool', 'Menginspeksi profil lengkap karakter aktif: level, gold, token, stamina, dan status.'],
  ['academy-loop', 'Karakter', 'Scheduler jutsu', 'ns_academy_jutsu.js', ['loop'], [], 'loop', 'Menjalankan penjadwalan otomatis belajar dan klaim jutsu di Academy.'],
  ['academy-once', 'Karakter', 'Klaim & learn jutsu', 'ns_academy_jutsu.js', ['once'], [], 'once', 'Mengklaim jutsu yang selesai dipelajari dan memulai belajar jutsu berikutnya satu kali.'],
  ['academy-status', 'Karakter', 'Status Academy', 'ns_academy_jutsu.js', ['status'], [], 'tool', 'Melihat status antrean belajar jutsu di Academy.'],

  ['pvp', 'Tools', 'Auto Live PvP Duel', 'ns_pvp_duel.js', [], [], 'loop', 'Menjalankan duel PvP otomatis sesuai konfigurasi pada pvpduel.txt.'],
  ['coop-join', 'Tools', 'Cerberus quickmatch', 'ns_coop_minotaur.js', ['--accounts', 'coop_accounts.txt'], [], 'loop', 'Mencari dan bergabung ke room Co-op Cerberus/Minotaur publik memakai coop_accounts.txt.'],
  ['coop-host', 'Tools', 'Cerberus host room', 'ns_coop_minotaur.js', ['--host-room', '--headful', '--min-level', '80', '--accounts', 'coop_accounts.txt'], [], 'loop', 'Membuat room Co-op Cerberus (headful browser, min level 80) memakai coop_accounts.txt.'],
  ['local-feed', 'Tools', 'Test Local Feed', 'ns_local_feed_test.js', [], [], 'tool', 'Menguji pengiriman local feed/gift pada environment lokal.'],
  ['dummy-kari', 'Tools', 'Multi-farm Kari', 'ns_dummy_farmer.js', ['kari'], [], 'multi', 'Menjalankan farming Kari menggunakan daftar akun dummy.'],
  ['dummy-single', 'Tools', 'Kari akun aktif', 'ns_dummy_farmer.js', ['single'], [], 'once', 'Menjalankan farming Kari khusus pada karakter yang sedang aktif.'],
  ['dummy-claim', 'Tools', 'Claim mailbox Kari', 'ns_dummy_farmer.js', ['claim-inbox'], [], 'once', 'Mengklaim hadiah Kari dari mailbox akun aktif.'],
  ['dummy-status', 'Tools', 'Status dummy', 'ns_dummy_farmer.js', ['status'], [], 'tool', 'Mengecek status akun-akun dummy farmer.'],

  ['multi-daily', 'Multi Account', 'Multi daily full', 'ns_multi_manager.js', ['daily_pure', '--once'], [], 'multi', 'Menjalankan daily murni untuk seluruh akun di accounts.txt dalam satu putaran.'],
  ['multi-christmas', 'Multi Account', 'Multi Christmas loop', 'ns_multi_manager.js', ['christmas_full_loop', '--loop'], [], 'multi', 'Menjalankan full event Christmas secara bergantian untuk semua akun di accounts.txt.'],
  ['multi-event', 'Multi Account', 'Multi Thanksgiving loop', 'ns_multi_manager.js', ['thanksgiving_full', '--loop'], [], 'multi', 'Menjalankan full event Thanksgiving secara bergantian untuk semua akun di accounts.txt.']
];

const actions = rawActions.map(([id, group, label, script, args, fields = [], mode = 'once', desc = '']) => ({
  id, group, label, script, args, fields, mode, desc
}));
const byId = new Map(actions.map(x => [x.id, x]));

const VERCEL_BLOCKED_IDS = new Set(['coop-join', 'coop-host', 'pvp', 'local-feed', 'dummy-kari']);

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest();
}

function verifyAppCode(inputCode) {
  return crypto.timingSafeEqual(sha256(inputCode || ''), sha256(APP_CODE));
}

function signToken(payloadObj) {
  const b64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
  }
  return out;
}

function isHttpsReq(req) {
  return req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
}

function buildCookieHeader(name, value, req, maxAge = COOKIE_TTL_SEC) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Strict'
  ];
  if (isHttpsReq(req)) parts.push('Secure');
  return parts.join('; ');
}

function getSecurityHeaders(req) {
  const headers = {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-src https://ninjasaga.cc https://*.ninjasaga.cc",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; '),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
  };
  if (isHttpsReq(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd && typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '127.0.0.1';
}

function checkRateLimit(bucketKey) {
  const now = Date.now();
  const entry = rateLimits.get(bucketKey);
  if (!entry || now > entry.resetAt) return { blocked: false, retryAfter: 0 };
  if (entry.count >= RATE_LIMIT_MAX) {
    return { blocked: true, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { blocked: false, retryAfter: 0 };
}

function recordFailedAttempt(bucketKey) {
  const now = Date.now();
  const entry = rateLimits.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    rateLimits.set(bucketKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearRateLimit(bucketKey) {
  rateLimits.delete(bucketKey);
}

function getOrCreateSession(req, resHeaders = []) {
  const cookies = parseCookies(req);
  const parsed = verifyToken(cookies.nscc_sid);
  let sid = parsed && parsed.sid;
  if (!sid || !sessions.has(sid)) {
    sid = crypto.randomUUID();
    sessions.set(sid, {
      user: '',
      pass: '',
      chars: [],
      active: null,
      job: null,
      logBuffer: [],
      listeners: new Set()
    });
    const token = signToken({ sid, exp: Date.now() + COOKIE_TTL_SEC * 1000 });
    resHeaders.push(buildCookieHeader('nscc_sid', token, req));
  }
  return { sid, state: sessions.get(sid) };
}

function isGateUnlocked(req) {
  const cookies = parseCookies(req);
  const parsed = verifyToken(cookies.nscc_gate);
  return Boolean(parsed && parsed.gate === true);
}

const pub = sess => ({ loggedIn: Boolean(sess.active), active: sess.active, chars: sess.chars });

const reply = (req, res, code, data, extraCookies = []) => {
  const headers = {
    ...getSecurityHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  if (extraCookies.length) headers['Set-Cookie'] = extraCookies;
  res.writeHead(code, headers);
  res.end(JSON.stringify(data));
};

const emit = (sess, event, data) => {
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  sess.listeners.forEach(res => res.write(message));
};

const log = (sess, stream, text) => {
  const entry = { stream, text: String(text), at: new Date().toISOString() };
  sess.logBuffer.push(entry);
  if (sess.logBuffer.length > MAX_LOG_BUFFER) sess.logBuffer.splice(0, sess.logBuffer.length - MAX_LOG_BUFFER);
  emit(sess, 'log', entry);
};

const SCRIPT_CONFIG_MAP = {
  'ns_multi_manager.js': 'accounts.txt',
  'ns_coop_minotaur.js': 'coop_accounts.txt',
  'ns_pvp_duel.js': 'pvpduel.txt'
};

function prepareRunConfig(action, args, env, configs = {}) {
  const needed = SCRIPT_CONFIG_MAP[action.script];
  if (!needed) return { args, env, cleanup: () => {} };
  const raw = String((configs && configs[needed]) || '').trim();
  if (!raw) {
    throw new Error(`Konfigurasi ${needed} di cookie browser masih kosong. Isi dahulu lewat "Kelola Akun & Konfigurasi".`);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nscc-cfg-'));
  const tmpFile = path.join(tmpDir, needed);
  fs.writeFileSync(tmpFile, raw + '\n', 'utf8');

  const nextArgs = [...args];
  const nextEnv = { ...env };
  if (needed === 'accounts.txt') nextEnv.NS_ACCOUNTS_FILE = tmpFile;
  else if (needed === 'pvpduel.txt') nextEnv.NS_PVP_FILE = tmpFile;
  else if (needed === 'coop_accounts.txt') {
    const idx = nextArgs.indexOf('--accounts');
    if (idx >= 0 && idx + 1 < nextArgs.length) nextArgs[idx + 1] = tmpFile;
    else nextArgs.push('--accounts', tmpFile);
  }
  const cleanup = () => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  };
  return { args: nextArgs, env: nextEnv, cleanup };
}

function getBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', x => {
      data += x;
      if (data.length > 100000) {
        req.destroy();
        reject(new Error('Payload terlalu besar'));
      }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (_) { reject(new Error('JSON tidak valid')); }
    });
  });
}

function argsFor(action, input) {
  return action.args.map(x => x.startsWith('$') ? String(input[x.slice(1)] || '') : x).filter(Boolean);
}

function stopSessionJob(sess) {
  if (!sess.job) return false;
  log(sess, 'system', 'Menghentikan proses...');
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(sess.job.child.pid), '/t', '/f'], () => {});
  else sess.job.child.kill('SIGINT');
  return true;
}

function isOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const allowed = new Set([
    `http://127.0.0.1:${PORT}`,
    `http://localhost:${PORT}`,
    `http://${host}`,
    `https://${host}`
  ]);
  const extra = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  for (const o of extra) allowed.add(o);
  return allowed.has(origin);
}

async function api(req, res, url) {
  if (!isOriginAllowed(req)) {
    return reply(req, res, 403, { error: 'Origin ditolak' });
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return reply(req, res, 200, { ok: true, vercel: IS_VERCEL });
  }

  const ip = getClientIp(req);

  if (req.method === 'GET' && url.pathname === '/api/auth/status') {
    return reply(req, res, 200, { unlocked: isGateUnlocked(req), vercel: IS_VERCEL });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/app-code') {
    const bucket = `gate:${ip}`;
    const rl = checkRateLimit(bucket);
    if (rl.blocked) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return reply(req, res, 429, { error: `Terlalu banyak percobaan salah. Coba lagi dalam ${rl.retryAfter} detik.` });
    }
    const data = await getBody(req);
    const code = String(data.code || '');
    if (!verifyAppCode(code)) {
      recordFailedAttempt(bucket);
      return reply(req, res, 401, { error: 'App Code tidak valid.' });
    }
    clearRateLimit(bucket);
    const gateToken = signToken({ gate: true, exp: Date.now() + COOKIE_TTL_SEC * 1000 });
    const cookies = [buildCookieHeader('nscc_gate', gateToken, req)];
    getOrCreateSession(req, cookies);
    return reply(req, res, 200, { unlocked: true }, cookies);
  }

  // Everything below requires valid App Code Gate cookie
  if (!isGateUnlocked(req)) {
    return reply(req, res, 401, { error: 'Verifikasi App Code diperlukan.' });
  }

  const cookieQueue = [];
  const { state: sess } = getOrCreateSession(req, cookieQueue);

  if (req.method === 'GET' && url.pathname === '/api/actions') {
    return reply(req, res, 200, actions, cookieQueue);
  }
  if (req.method === 'GET' && url.pathname === '/api/session') {
    return reply(req, res, 200, pub(sess), cookieQueue);
  }
  if (req.method === 'GET' && url.pathname === '/api/run/current') {
    return reply(req, res, 200, sess.job && { id: sess.job.id, label: sess.job.label, startedAt: sess.job.startedAt }, cookieQueue);
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    if (IS_VERCEL) {
      return reply(req, res, 501, { error: 'Live SSE tidak didukung di Vercel Serverless.' }, cookieQueue);
    }
    const headers = {
      ...getSecurityHeaders(req),
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    };
    if (cookieQueue.length) headers['Set-Cookie'] = cookieQueue;
    res.writeHead(200, headers);
    res.write('retry: 1000\n\n');
    if (sess.logBuffer.length > 0) res.write(`event: init\ndata: ${JSON.stringify(sess.logBuffer)}\n\n`);
    sess.listeners.add(res);
    req.on('close', () => sess.listeners.delete(res));
    return;
  }

  const data = await getBody(req);

  if (req.method === 'POST' && url.pathname === '/api/session/login') {
    const bucket = `login:${ip}`;
    const rl = checkRateLimit(bucket);
    if (rl.blocked) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return reply(req, res, 429, { error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${rl.retryAfter} detik.` }, cookieQueue);
    }
    const user = String(data.user || '').trim();
    const pass = String(data.pass || '');
    if (!user || !pass) return reply(req, res, 400, { error: 'Username dan password wajib diisi.' }, cookieQueue);
    const login = await client.login(user, pass);
    if (!login.ok) {
      recordFailedAttempt(bucket);
      return reply(req, res, 401, { error: login.message || 'Login gagal.' }, cookieQueue);
    }
    clearRateLimit(bucket);
    const result = await client.amf('CharacterDAO.getCharactersList', [login.sessionKey]);
    const rows = Array.isArray(result.body && result.body.result) ? result.body.result : [];
    sess.user = user;
    sess.pass = pass;
    sess.chars = rows.map((r, i) => ({
      id: r[0],
      slot: i + 1,
      name: r[1] || `Char_${r[0]}`,
      level: Number(r[2]) || 1,
      gender: r[3] === 0 ? 'Male' : r[3] === 1 ? 'Female' : 'Unknown'
    }));
    sess.active = null;
    return reply(req, res, 200, pub(sess), cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/session/inspect-chars') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dahulu.' }, cookieQueue);
    const user = String(data.user || '').trim();
    const pass = String(data.pass || '');
    if (!user || !pass) return reply(req, res, 400, { error: 'Username dan password baris wajib diisi.' }, cookieQueue);
    const login = await client.login(user, pass);
    if (!login.ok) return reply(req, res, 401, { error: login.message || 'Login akun gagal.' }, cookieQueue);
    const result = await client.amf('CharacterDAO.getCharactersList', [login.sessionKey]);
    const rows = Array.isArray(result.body && result.body.result) ? result.body.result : [];
    const chars = rows.map((r, i) => ({
      id: r[0],
      slot: i + 1,
      name: r[1] || `Char_${r[0]}`,
      level: Number(r[2]) || 1,
      gender: r[3] === 0 ? 'Male' : r[3] === 1 ? 'Female' : 'Unknown'
    }));
    return reply(req, res, 200, { chars }, cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/session/character') {
    const active = sess.chars.find(x => String(x.id) === String(data.id));
    if (!active) return reply(req, res, 400, { error: 'Karakter tidak ditemukan.' }, cookieQueue);
    sess.active = active;
    return reply(req, res, 200, pub(sess), cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/session/logout') {
    if (sess.job) return reply(req, res, 409, { error: 'Hentikan runner dahulu.' }, cookieQueue);
    Object.assign(sess, { user: '', pass: '', chars: [], active: null });
    return reply(req, res, 200, pub(sess), cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/run/stop') {
    return reply(req, res, stopSessionJob(sess) ? 202 : 409, { ok: Boolean(sess.job) }, cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/run') {
    if (sess.job) {
      return reply(req, res, 409, {
        error: `Masih ada runner aktif di sesi Anda (${sess.job.label}).`,
        job: { id: sess.job.id, label: sess.job.label, startedAt: sess.job.startedAt }
      }, cookieQueue);
    }
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const action = byId.get(data.actionId);
    if (!action) return reply(req, res, 400, { error: 'Aksi tidak dikenal.' }, cookieQueue);

    if (IS_VERCEL && (action.mode === 'loop' || action.mode === 'multi' || VERCEL_BLOCKED_IDS.has(action.id))) {
      const msg = `Fitur "${action.label}" tidak dapat berjalan di Vercel Serverless (butuh proses latar belakang / browser lokal). Jalankan NSCC di lokal untuk memakai fitur ini.`;
      log(sess, 'stderr', msg);
      return reply(req, res, 501, { error: msg }, cookieQueue);
    }

    const baseArgs = [action.script, ...argsFor(action, data.input || {})];
    const baseEnv = {
      ...process.env,
      NS_USER: sess.user,
      NS_PASS: sess.pass,
      NS_CHAR_ID: String(sess.active.id),
      NS_CHAR_SLOT: String(sess.active.slot),
      NS_CHAR_NAME: sess.active.name,
      NS_CHAR_LEVEL: String(sess.active.level),
      NS_CHAR_GENDER: sess.active.gender
    };
    let prepared;
    try {
      prepared = prepareRunConfig(action, baseArgs, baseEnv, data.configs || {});
    } catch (err) {
      return reply(req, res, 400, { error: err.message }, cookieQueue);
    }

    const child = spawn(process.execPath, prepared.args, { cwd: ROOT, env: prepared.env, windowsHide: true });
    sess.job = { id: action.id, label: action.label, child, startedAt: new Date().toISOString() };
    emit(sess, 'run', { id: sess.job.id, label: sess.job.label, startedAt: sess.job.startedAt });
    log(sess, 'system', `Memulai tugas: ${action.label}`);
    child.stdout.on('data', x => log(sess, 'stdout', x));
    child.stderr.on('data', x => log(sess, 'stderr', x));
    child.on('error', x => {
      prepared.cleanup();
      log(sess, 'stderr', x.message);
    });
    child.on('close', code => {
      prepared.cleanup();
      log(sess, 'system', code === 0 ? `Tugas "${action.label}" selesai.` : `Tugas "${action.label}" berhenti (kode ${code}).`);
      sess.job = null;
      emit(sess, 'run', null);
    });
    return reply(req, res, 202, { id: action.id }, cookieQueue);
  }

  reply(req, res, 404, { error: 'Endpoint tidak ditemukan.' }, cookieQueue);
}

function serve(req, res) {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const url = new URL(req.url, `http://${host}`);
  if (url.pathname.startsWith('/api/')) {
    return api(req, res, url).catch(() => reply(req, res, 500, { error: 'Terjadi kesalahan internal server.' }));
  }
  const wanted = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.resolve(DIST, '.' + wanted);
  const assetDir = path.join(__dirname, 'Asset');
  const asset = path.resolve(assetDir, '.' + wanted);
  const output = file.startsWith(DIST) && fs.existsSync(file)
    ? file
    : asset.startsWith(assetDir) && fs.existsSync(asset)
      ? asset
      : path.join(DIST, 'index.html');
  if (!fs.existsSync(output)) return reply(req, res, 503, { error: 'UI belum dibuild. Jalankan npm run ui:build.' });
  const types = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8'
  };
  res.writeHead(200, {
    ...getSecurityHeaders(req),
    'Content-Type': types[path.extname(output).toLowerCase()] || 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(output).pipe(res);
}

if (require.main === module) {
  http.createServer(serve).listen(PORT, '127.0.0.1', () => console.log(`NSCC UI: http://127.0.0.1:${PORT}`));
}

module.exports = {
  actions,
  argsFor,
  prepareRunConfig,
  verifyAppCode,
  signToken,
  verifyToken,
  getSecurityHeaders,
  serve
};
