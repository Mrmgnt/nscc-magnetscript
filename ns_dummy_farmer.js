#!/usr/bin/env node
/** cc: MagnetScript(Razki) */
/**
 * ns_dummy_farmer.js — Ninja Saga Multi-Farm Crystal of Kari & Heart of Kari + Dummy Bot
 *
 * Fitur Lengkap (Protokol Resmi SWF + Web API api.ninjasaga.cc):
 *   1. Multi-Farm Crystal of Kari (item635) & Heart of Kari (item634) ke Karakter Target:
 *      - Auto-Friend Check & Accept (/friends/list, /friends/request, /friends/request/accept)
 *      - Send Free Gift Crystal of Kari (GiftService.createGiftRecord type=3 + POST /friends/gift-request)
 *      - Ask Friend Crystal of Kari (POST /friends/gift-request request_item=item_635) + Auto-Fulfill
 *      - Heart of Kari 2-Arah (FriendReward.getFriendReward("11") + /share-feed("heartofkari") + /claim-feed):
 *          a) Karakter utama buat link -> diklaim semua akun sekunder/dummy (+1 Heart per klaim)
 *          b) Tiap akun sekunder/dummy buat link -> diklaim karakter utama (+1 Heart per link)
 *      - Auto Claim Request Inbox (FacebookService.getRequestList + RequestIndexService.acceptGift)
 *        & Mailbox (MailService.getMail + claimMail / claimRewards) dengan re-login otomatis!
 *   2. Mode 1 Akun Mandiri (Single Account):
 *      - Send Gift Crystal of Kari ke daftar teman akun aktif
 *      - Ask Friend Crystal of Kari ke daftar teman akun aktif
 *      - Buat link Heart of Kari & Auto Claim Mailbox + Request Inbox pada karakter aktif
 *   3. Auto Re-Login Seamless:
 *      - Menangani otomatis kondisi server yang mewajibkan login ulang setelah kirim gift / klaim feed.
 *
 * Penggunaan CLI:
 *   node ns_dummy_farmer.js                                              -> Menu interaktif
 *   node ns_dummy_farmer.js kari --target Mrmgnt --char "Uchiha Razq"    -> Full Multi-Farm Kari ke karakter target
 *   node ns_dummy_farmer.js single --target Mrmgnt --char 1              -> Mode 1 Akun (Send + Ask + Share + Claim)
 *   node ns_dummy_farmer.js claim-inbox --target Mrmgnt --char 1         -> Auto Claim Mailbox & Request Inbox saja
 *   node ns_dummy_farmer.js run [--feed CODE] [--target USER] [--char 1] -> Alias Multi-Farm Kari (+ opsional feed)
 *   node ns_dummy_farmer.js click <url_atau_kode_feed>                   -> Semua akun dummy klaim link feed manual
 *   node ns_dummy_farmer.js share --target USER --pass PASS              -> Buat link feed + klaim semua dummy
 *   node ns_dummy_farmer.js gen dmmy 1001 20 Ninja@1234                  -> Generate akun dummy penomoran otomatis
 *   node ns_dummy_farmer.js status                                       -> Cek database akun dummy
 */
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const https = require('https');
const c = require('./nsclient.js');

const DUMMY_TXT = path.join(__dirname, 'dummy_accounts.txt');
const ACCOUNTS_TXT = process.env.NS_ACCOUNTS_FILE || path.join(__dirname, 'accounts.txt');
const DUMMY_JSON = path.join(__dirname, 'dummy_accounts.json');

const ITEM_HEART_OF_KARI = '634';
const ITEM_CRYSTAL_OF_KARI = '635';
const DAILY_GIFT_CRYSTAL_TYPE = 3; // popup_sendGift.as: "3" => "ESSENCE_item635" (Crystal of Kari)
const REQUEST_ITEM_CRYSTAL_ID = 'item_635'; // MaterialHouse.as: "request_item", "item_635"
const FEED_HEART_OF_KARI = 'heartofkari'; // SNSData.FEED_HEARTOFKRI

const SHARE_FEED_ITEMS = ['heartofkari', 'dailyscratch', 'fr_lucky_draw_token', 'fr_sp_token', 'fr_dt_token'];

const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const tsNow = () => new Date().toTimeString().slice(0, 8);
const line = s => console.log(`[${tsNow()}] ${s}`);

// ═══════════════════════════════════════════════════════════════
// Parsing & Helper Murni (Mudah Diuji Unit Test)
// ═══════════════════════════════════════════════════════════════

function parseMaterialMap(rawStr) {
    const map = {};
    if (!rawStr) return map;
    for (const entry of String(rawStr).split(',')) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        const idx = trimmed.indexOf(':');
        if (idx === -1) continue;
        const k = trimmed.slice(0, idx).trim().replace(/^item_?/i, '');
        const v = parseInt(trimmed.slice(idx + 1).trim(), 10);
        if (k && !Number.isNaN(v)) {
            map[k] = v;
        }
    }
    return map;
}

function getKariCounts(charData) {
    const matStr = (charData && charData.character_material) || '';
    const mats = parseMaterialMap(matStr);
    return {
        heart: Number(mats[ITEM_HEART_OF_KARI] || 0),
        crystal: Number(mats[ITEM_CRYSTAL_OF_KARI] || 0),
        allMaterials: mats
    };
}

function parseAccountLines(rawText) {
    const list = [];
    if (!rawText) return list;
    for (const rawLine of String(rawText).split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
        let user = '', pass = '', slot = '';
        if (trimmed.includes(':')) {
            const parts = trimmed.split(':');
            user = (parts[0] || '').trim();
            pass = (parts[1] || '').trim();
            slot = (parts[2] || '').trim();
        } else if (trimmed.includes(',')) {
            const parts = trimmed.split(',');
            user = (parts[0] || '').trim();
            pass = (parts[1] || '').trim();
            slot = (parts[2] || '').trim();
        } else {
            const parts = trimmed.split(/\s+/);
            user = (parts[0] || '').trim();
            pass = (parts[1] || '').trim();
            slot = (parts[2] || '').trim();
        }
        if (user && pass) {
            list.push({ user, pass, slot: slot || '1' });
        }
    }
    return list;
}

function mergeUniqueAccounts(...lists) {
    const seen = new Map();
    for (const arr of lists) {
        if (!Array.isArray(arr)) continue;
        for (const item of arr) {
            if (!item || !item.user || !item.pass) continue;
            const key = String(item.user).trim().toLowerCase();
            if (!seen.has(key)) {
                seen.set(key, { user: String(item.user).trim(), pass: String(item.pass).trim(), slot: item.slot || '1' });
            }
        }
    }
    return Array.from(seen.values());
}

function cleanFeedCode(input) {
    if (!input) return '';
    input = String(input).trim();
    if (input.includes('feed=')) {
        const m = input.match(/feed=([a-zA-Z0-9_\-]+)/i);
        if (m) return m[1];
    }
    return input.replace(/https?:\/\/[^\/]+\/\??/i, '').replace(/[^a-zA-Z0-9_\-]/g, '');
}

function isWebAuthExpired(res) {
    if (!res) return true;
    if (res.status === 401) return true;
    const msg = String((res.json && (res.json.message || res.json.error)) || res.raw || '');
    return /must be logged in|unauthorized|invalid token|token expired|please log ?in/i.test(msg);
}

function isAmfSessionExpired(res) {
    if (!res || !res.body) return false;
    const b = res.body;
    const errCode = Number(b.error);
    if (errCode === 100 || errCode === 101 || errCode === 102) return true;
    const errStr = String(b.error || b.result || b.message || '');
    return /session validation failed|please re-select|requirelogin|not logged in|invalid session/i.test(errStr);
}

function mapGiftRewardLabel(code) {
    const cStr = String(code === undefined || code === null ? '' : code).trim();
    const table = {
        '0': 'Secret Gift',
        '1': 'item549',
        '2': '500 Gold',
        '3': 'Crystal of Kari (item635)',
        '4': 'Jutsu Essence (item500)',
        '5': 'Material (item513)',
        '10': 'Material (item509)',
        '23': '500 Gold',
        '36': 'Material (item509)',
        '90': 'Material (item1026)',
        'item_635': 'Crystal of Kari (item635)',
        'item635': 'Crystal of Kari (item635)',
        '635': 'Crystal of Kari (item635)',
        'item_634': 'Heart of Kari (item634)',
        'item634': 'Heart of Kari (item634)',
        '634': 'Heart of Kari (item634)'
    };
    return table[cStr] || (cStr ? `Reward(${cStr})` : 'Reward');
}

function classifyRequestItem(reqObj) {
    if (!reqObj || typeof reqObj !== 'object') return { isKari: false, isIncomingConfirm: false, label: 'Unknown' };
    const rType = String(reqObj.request_type || reqObj.sub_request_type || '');
    const itemId = String(reqObj.item_id || reqObj.gift_type || '');
    const isConfirm = rType === 'daily_gift_bag' || String(reqObj.controller || '') === 'confirm';
    const isCrystal = itemId === '3' || itemId === 'item_635' || itemId === 'item635' || itemId === '635' ||
        rType === 'forge_house' || rType === 'request_material';
    const label = isCrystal
        ? 'Crystal of Kari (item635)'
        : mapGiftRewardLabel(itemId || rType);
    return {
        requestType: rType,
        itemId,
        isKari: isCrystal,
        isIncomingConfirm: isConfirm,
        label
    };
}

// ═══════════════════════════════════════════════════════════════
// File Storage & Daftar Akun
// ═══════════════════════════════════════════════════════════════

function loadDummyDb() {
    if (!fs.existsSync(DUMMY_JSON)) return { accounts: {} };
    try {
        return JSON.parse(fs.readFileSync(DUMMY_JSON, 'utf8')) || { accounts: {} };
    } catch (_) {
        return { accounts: {} };
    }
}

function saveDummyDb(db) {
    fs.writeFileSync(DUMMY_JSON, JSON.stringify(db, null, 2), 'utf8');
}

function loadAccountsList(options = {}) {
    const includeMainAccountsTxt = options.includeAccountsTxt !== false;
    const excludeUser = String(options.excludeUser || '').trim().toLowerCase();

    const dummyList = fs.existsSync(DUMMY_TXT) ? parseAccountLines(fs.readFileSync(DUMMY_TXT, 'utf8')) : [];
    const mainList = (includeMainAccountsTxt && fs.existsSync(ACCOUNTS_TXT))
        ? parseAccountLines(fs.readFileSync(ACCOUNTS_TXT, 'utf8'))
        : [];

    const merged = mergeUniqueAccounts(dummyList, mainList);
    if (!excludeUser) return merged;
    return merged.filter(a => a.user.toLowerCase() !== excludeUser);
}

function findCredentialsByUser(username) {
    if (!username) return null;
    const target = String(username).trim().toLowerCase();
    if (process.env.NS_USER && process.env.NS_PASS && process.env.NS_USER.trim().toLowerCase() === target) {
        return { user: process.env.NS_USER.trim(), pass: process.env.NS_PASS };
    }
    const all = loadAccountsList({ includeAccountsTxt: true });
    const found = all.find(a => a.user.toLowerCase() === target);
    return found ? { user: found.user, pass: found.pass } : null;
}

function generateCounterAccounts(prefix, startNum, count, defaultPass) {
    prefix = String(prefix || 'dmmy').trim();
    startNum = parseInt(startNum, 10) || 1001;
    count = parseInt(count, 10) || 10;
    defaultPass = String(defaultPass || 'Ninja@1234');

    const generated = [];
    const lines = [];
    for (let i = 0; i < count; i++) {
        const u = `${prefix}${startNum + i}`;
        generated.push({ user: u, pass: defaultPass });
        lines.push(`${u}:${defaultPass}`);
    }

    let existing = '';
    if (fs.existsSync(DUMMY_TXT)) existing = fs.readFileSync(DUMMY_TXT, 'utf8').trim() + '\n';
    fs.writeFileSync(DUMMY_TXT, existing + lines.join('\n') + '\n', 'utf8');

    const db = loadDummyDb();
    generated.forEach(acc => {
        if (!db.accounts[acc.user]) {
            db.accounts[acc.user] = {
                user: acc.user,
                created_at: new Date().toISOString(),
                has_character: false,
                char_name: '',
                char_id: 0,
                last_gift_sent: null,
                total_gifts_sent: 0
            };
        }
    });
    saveDummyDb(db);

    line(`✓ Berhasil men-generate ${count} akun (${prefix}${startNum}..${prefix}${startNum + count - 1}) ke ${DUMMY_TXT}`);
    return generated;
}

// ═══════════════════════════════════════════════════════════════
// Web API + AMF Client dengan Auto Re-Login Seamless
// ═══════════════════════════════════════════════════════════════

function webRequestAuth(method, apiPath, body, token) {
    const upperMethod = String(method || 'POST').toUpperCase();
    const hasBody = body !== null && body !== undefined && upperMethod !== 'GET';
    const payload = hasBody ? JSON.stringify(body) : '';

    if (process.platform === 'win32') {
        const { spawnSync } = require('child_process');
        const proxyArgs = typeof c.curlProxyArgs === 'function' ? c.curlProxyArgs() : [];
        const args = [
            '-s', '-S', ...proxyArgs, '-X', upperMethod,
            'https://api.ninjasaga.cc' + apiPath,
            '-H', 'Accept: application/json',
            '-H', 'Authorization: Bearer ' + token,
            '-H', 'Origin: https://ninjasaga.cc',
            '-H', 'Referer: https://ninjasaga.cc/',
            '-H', 'User-Agent: ' + WEB_UA,
            '--max-time', '20'
        ];
        if (hasBody) {
            args.push('-H', 'Content-Type: application/json', '--data-binary', '@-');
        }
        args.push('-w', '\n%{http_code}');
        const r = spawnSync('curl.exe', args, {
            input: hasBody ? payload : undefined,
            encoding: 'utf8',
            timeout: 25000,
            windowsHide: true
        });
        const out = r.stdout || '';
        const nl = out.lastIndexOf('\n');
        const status = nl >= 0 ? (parseInt(out.slice(nl + 1).trim(), 10) || 0) : 0;
        const raw = nl >= 0 ? out.slice(0, nl) : out;
        let json = null;
        try { json = JSON.parse(raw); } catch (_) {}
        return Promise.resolve({ status, json, raw: raw || (r.stderr || (r.error && r.error.message) || '') });
    }

    return new Promise(resolve => {
        const headers = {
            'Accept': 'application/json',
            'Authorization': 'Bearer ' + token,
            'Origin': 'https://ninjasaga.cc',
            'Referer': 'https://ninjasaga.cc/',
            'User-Agent': WEB_UA
        };
        if (hasBody) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = https.request({
            hostname: 'api.ninjasaga.cc',
            port: 443,
            path: apiPath,
            method: upperMethod,
            timeout: 20000,
            headers
        }, res => {
            const chunks = [];
            res.on('data', d => chunks.push(d));
            res.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try { json = JSON.parse(raw); } catch (_) {}
                resolve({ status: res.statusCode, json, raw });
            });
        });
        req.on('error', err => resolve({ status: 0, json: null, raw: err.message }));
        req.on('timeout', () => { req.destroy(); resolve({ status: 0, json: null, raw: 'Request timeout' }); });
        if (hasBody) req.write(payload);
        req.end();
    });
}

function apiPostAuth(apiPath, body, token) {
    return webRequestAuth('POST', apiPath, body || {}, token);
}

/**
 * Buat context akun yang sanggup re-login otomatis setiap kali sesi web/AMF kadaluarsa
 * (misal setelah kirim gift atau klaim wallfeed).
 */
async function createAccountContext(user, pass, charChoice = null, options = {}) {
    const s = await c.login(user, pass);
    if (!s || !s.ok) {
        return { ok: false, user, error: (s && (s.message || s.stage)) || 'Login gagal' };
    }
    const ctx = {
        ok: true,
        user,
        pass,
        session: s,
        playerId: Number(s.playerId),
        username: s.username || user,
        charId: null,
        charName: null,
        level: 1,
        charData: null,
        extraData: {},
        gk: '',
        amfSeq: 0,
        relogins: 0
    };

    const db = options.db || null;
    if (options.autoCreateChar && db) {
        const ensured = await ensureCharacter(ctx.session, db, user, pass);
        if (!ensured || !ensured.charId) {
            return { ok: false, user, error: 'Gagal menyiapkan karakter akun' };
        }
        ctx.charId = String(ensured.charId);
        ctx.charName = ensured.charName;
        ctx.charData = ensured.charData || null;
        if (ensured.session) ctx.session = ensured.session;
    } else {
        const selected = await selectTargetCharacter(ctx.session, options.askFunc || null, charChoice, {
            user,
            pass,
            silent: !!options.silentSelect
        });
        if (!selected) {
            return { ok: false, user, error: 'Tidak ada karakter ditemukan pada akun' };
        }
        ctx.charId = String(selected.charId);
        ctx.charName = selected.charName;
        ctx.level = selected.level;
        ctx.charData = selected.charData || null;
        ctx.gk = selected.gk || '';
        if (selected.session) ctx.session = selected.session;
    }

    return ctx;
}

async function reloginContext(ctx, reason = '', reselectChar = true) {
    if (!ctx || !ctx.user || !ctx.pass) return false;
    const s = await c.login(ctx.user, ctx.pass);
    if (!s || !s.ok) return false;
    ctx.session = s;
    ctx.playerId = Number(s.playerId);
    ctx.username = s.username || ctx.user;
    ctx.amfSeq = 0;
    ctx.relogins = (ctx.relogins || 0) + 1;

    if (reselectChar && ctx.charId) {
        const ch = await c.getCharacterByIdWithWait(ctx.session, ctx.charId, {
            credentials: { user: ctx.user, pass: ctx.pass },
            maxWaitMs: 35000
        });
        if (ch && ch.ok) {
            ctx.session = ch.session || ctx.session;
            ctx.charData = ch.result || ctx.charData;
            ctx.gk = ch.gk || ctx.gk;
        }
    }
    if (reason && !ctx.silentRelogin) {
        line(`  ↻ [${ctx.user}] Re-login otomatis berhasil (${reason})`);
    }
    return true;
}

async function callWebWithRelogin(ctx, method, apiPath, body = null) {
    let res = await webRequestAuth(method, apiPath, body, ctx.session && ctx.session.token);
    if (isWebAuthExpired(res)) {
        const ok = await reloginContext(ctx, `sesi web minta login ulang pada ${apiPath}`, true);
        if (ok) {
            res = await webRequestAuth(method, apiPath, body, ctx.session.token);
        }
    }
    return res;
}

async function callAmfWithRelogin(ctx, service, buildParamsFn) {
    let params = typeof buildParamsFn === 'function' ? buildParamsFn(ctx) : buildParamsFn;
    let res = await c.amf(service, params);
    if (isAmfSessionExpired(res)) {
        const ok = await reloginContext(ctx, `sesi AMF minta login ulang pada ${service}`, true);
        if (ok) {
            params = typeof buildParamsFn === 'function' ? buildParamsFn(ctx) : buildParamsFn;
            res = await c.amf(service, params);
        }
    }
    return res;
}

function nextSeqHash(ctx) {
    ctx.amfSeq = (ctx.amfSeq || 0) + 1;
    return c.getHash(ctx.session.sessionKey, String(ctx.amfSeq));
}

async function refreshCharacterData(ctx, forceReloginFirst = false) {
    if (forceReloginFirst) {
        await reloginContext(ctx, 'sinkronisasi data karakter & mailbox', false);
    }
    const ch = await c.getCharacterByIdWithWait(ctx.session, ctx.charId, {
        credentials: { user: ctx.user, pass: ctx.pass },
        maxWaitMs: 45000
    });
    if (ch && ch.ok) {
        ctx.session = ch.session || ctx.session;
        ctx.charData = ch.result || ctx.charData;
        ctx.gk = ch.gk || ctx.gk;
        return { ok: true, charData: ctx.charData, kari: getKariCounts(ctx.charData) };
    }
    return { ok: false, error: (ch && ch.error) || 'Gagal memuat ulang karakter', kari: getKariCounts(ctx.charData) };
}

// ═══════════════════════════════════════════════════════════════
// Pemilihan & Setup Karakter
// ═══════════════════════════════════════════════════════════════

async function selectTargetCharacter(session, askFunc = null, preselectedChar = null, opts = {}) {
    if (!session || !session.sessionKey) return null;
    let curSession = session;

    let rl = null;
    for (let i = 0; i < 3; i++) {
        rl = await c.amf('CharacterDAO.getCharactersList', [curSession.sessionKey]);
        if (rl && rl.body && rl.body.result) break;
        if (isAmfSessionExpired(rl) && opts.user && opts.pass) {
            const relog = await c.login(opts.user, opts.pass);
            if (relog && relog.ok) curSession = relog;
        }
        await sleep(1000);
    }

    const rawList = (rl && rl.body && rl.body.result) ? rl.body.result : [];
    const chars = [];
    if (Array.isArray(rawList)) {
        for (const item of rawList) {
            if (Array.isArray(item) && item.length >= 2) {
                chars.push({
                    charId: String(item[0]),
                    charName: String(item[1]),
                    level: Number(item[2]) || 1,
                    raw: item
                });
            }
        }
    }

    if (chars.length === 0) {
        if (!opts.silent) line('! Peringatan: Tidak ada karakter ditemukan pada akun.');
        return null;
    }

    let chosen = chars[0];
    if (preselectedChar !== null && preselectedChar !== undefined && String(preselectedChar).trim() !== '') {
        const pickedRaw = c.getSelectedChar(rawList, preselectedChar);
        if (pickedRaw) {
            const found = chars.find(ch => ch.charId === String(pickedRaw[0]));
            if (found) chosen = found;
        }
    } else if (chars.length > 1 && askFunc) {
        console.log('\n==========================================================');
        console.log(`  DAFTAR KARAKTER AKUN (${curSession.username || curSession.playerId}):`);
        console.log('==========================================================');
        chars.forEach((ch, idx) => {
            console.log(`  [${idx + 1}] ${ch.charName.padEnd(20)} | Level ${String(ch.level).padEnd(4)} | ID: ${ch.charId}`);
        });
        console.log('==========================================================');
        const ans = (await askFunc(`Pilih Karakter Penerima (1-${chars.length}) [Default: 1]: `)).trim();
        const pickIdx = parseInt(ans, 10);
        if (!Number.isNaN(pickIdx) && pickIdx >= 1 && pickIdx <= chars.length) {
            chosen = chars[pickIdx - 1];
        }
    }

    const chRes = await c.getCharacterByIdWithWait(curSession, chosen.charId, {
        credentials: opts.user && opts.pass ? { user: opts.user, pass: opts.pass } : null,
        maxWaitMs: 45000
    });
    if (chRes && chRes.ok) {
        curSession = chRes.session || curSession;
        chosen.charData = chRes.result || null;
        chosen.gk = chRes.gk || '';
        chosen.level = Number((chRes.result && chRes.result.character_level) || chosen.level);
    }
    chosen.session = curSession;

    if (!opts.silent) {
        line(`✓ Karakter Aktif: "${chosen.charName}" (Lv.${chosen.level}, ID: ${chosen.charId})`);
    }
    return chosen;
}

async function ensureCharacter(session, db, username, pass) {
    let curSession = session;
    const rl = await c.amf('CharacterDAO.getCharactersList', [curSession.sessionKey]);
    const charList = (rl.body && Array.isArray(rl.body.result) && Array.isArray(rl.body.result[0])) ? rl.body.result[0] : [];

    if (charList.length > 0) {
        const charId = String(charList[0]);
        const ch = await c.getCharacterByIdWithWait(curSession, charId, {
            credentials: { user: username, pass },
            maxWaitMs: 35000
        });
        if (ch && ch.ok) curSession = ch.session || curSession;
        const charData = (ch && ch.result) || null;
        const name = (charData && charData.character_name) || String(charList[1] || ('Char_' + charId));
        const lvl = Number((charData && charData.character_level) || charList[2] || 1);
        if (db && db.accounts) {
            db.accounts[username] = Object.assign(db.accounts[username] || {}, {
                user: username, has_character: true, char_id: charId, char_name: name, level: lvl
            });
        }
        return { charId, charName: name, level: lvl, charData, session: curSession };
    }

    line(`  ├─ [AUTO-SETUP] Akun ${username} belum punya karakter -> membuat karakter baru...`);
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const charName = (username.length > 10 ? username.slice(0, 10) : username) + randomSuffix;
    try {
        await c.amf('CharacterDAO.createCharacter', [
            curSession.sessionKey, charName, 0, [0, 0, 0], 0, 'hair_1', 'face_1_0'
        ]);
        await sleep(1200);
        try { await c.amf('Tracking.tutTracking', [curSession.sessionKey, 'STEP10']); } catch (_) {}

        const rl2 = await c.amf('CharacterDAO.getCharactersList', [curSession.sessionKey]);
        const newCharId = String((rl2.body && rl2.body.result && rl2.body.result[0] && rl2.body.result[0][0]) || '');
        if (!newCharId) return null;

        const ch2 = await c.getCharacterByIdWithWait(curSession, newCharId, {
            credentials: { user: username, pass },
            maxWaitMs: 30000
        });
        if (ch2 && ch2.ok) curSession = ch2.session || curSession;

        line(`  ├─ [AUTO-SETUP] ✓ Karakter "${charName}" (ID: ${newCharId}) siap!`);
        if (db && db.accounts) {
            db.accounts[username] = Object.assign(db.accounts[username] || {}, {
                user: username, has_character: true, char_id: newCharId, char_name: charName,
                level: 1, created_char_at: new Date().toISOString()
            });
        }
        return { charId: newCharId, charName, level: 1, charData: (ch2 && ch2.result) || null, session: curSession };
    } catch (err) {
        line(`  ├─ [AUTO-SETUP] ✗ Gagal membuat karakter: ${err.message}`);
        return null;
    }
}

// ═══════════════════════════════════════════════════════════════
// Operasi Pertemanan, Send Gift, Ask Friend, Share/Claim Feed & Mailbox
// ═══════════════════════════════════════════════════════════════

async function getFriendsInfo(ctx) {
    const res = await callWebWithRelogin(ctx, 'POST', '/friends/list', { page: 1, limit: 100, search: '' });
    const j = res.json || {};
    return {
        ok: res.status === 200 && j.success === true,
        status: res.status,
        friends: Array.isArray(j.friends) ? j.friends : [],
        myFriendCode: j.my_friend_code ? String(j.my_friend_code) : '',
        totalFriends: Number(j.total_friends || 0),
        maxFriends: Number(j.max_friends || 0),
        message: j.message || ''
    };
}

async function acceptPendingFriendRequests(ctx, onlySenderId = null) {
    const res = await callWebWithRelogin(ctx, 'GET', '/friends/requests/pending', null);
    const j = res.json || {};
    const reqs = Array.isArray(j.requests) ? j.requests : [];
    const accepted = [];
    for (const r of reqs) {
        const senderId = Number(r.id || r.sender_id || 0);
        if (!senderId) continue;
        if (onlySenderId && senderId !== Number(onlySenderId)) continue;
        const acc = await callWebWithRelogin(ctx, 'POST', '/friends/request/accept', { sender_id: senderId });
        if (acc.status === 200 && acc.json && acc.json.success) {
            accepted.push(senderId);
        }
    }
    return { ok: res.status === 200, pendingCount: reqs.length, accepted };
}

async function ensureFriendship(senderCtx, targetCtx, cachedTargetFriendCode = '') {
    const fInfo = await getFriendsInfo(senderCtx);
    const match = fInfo.friends.find(f =>
        Number(f.id) === Number(targetCtx.playerId) ||
        (f.username && String(f.username).toLowerCase() === String(targetCtx.user).toLowerCase())
    );
    if (match) {
        return { ok: true, alreadyFriends: true, friendId: Number(match.id) };
    }

    // Cek apabila target sudah mengirim request ke sender terlebih dahulu
    await acceptPendingFriendRequests(senderCtx, targetCtx.playerId);

    let targetCode = cachedTargetFriendCode;
    if (!targetCode) {
        const tInfo = await getFriendsInfo(targetCtx);
        targetCode = tInfo.myFriendCode;
    }
    if (!targetCode) {
        return { ok: false, error: 'Tidak dapat membaca friend_code akun target' };
    }

    const sendReq = await callWebWithRelogin(senderCtx, 'POST', '/friends/request', { friend_code: targetCode });
    const msg = String((sendReq.json && sendReq.json.message) || '');
    if (sendReq.status === 200 || /already|pending|sent/i.test(msg)) {
        await acceptPendingFriendRequests(targetCtx, senderCtx.playerId);
        const verify = await getFriendsInfo(senderCtx);
        const matchedAfter = verify.friends.find(f => Number(f.id) === Number(targetCtx.playerId));
        if (matchedAfter) {
            return { ok: true, alreadyFriends: false, addedNow: true, friendId: Number(matchedAfter.id) };
        }
    }
    return { ok: false, error: msg || `HTTP ${sendReq.status} gagal berteman` };
}

/**
 * Send Free Gift Crystal of Kari (item635) dari senderCtx ke friendId:
 *   1. FriendReward.getDailygiftStatus([sessionKey])
 *   2. GiftService.createGiftRecord([sessionKey, "daily_gift_bag", 3]) -> record_id
 *   3. POST /friends/gift-request { friend_id, request_type: "daily_gift_bag", requested_item: record_id }
 */
async function sendCrystalGiftToFriend(senderCtx, friendId) {
    await callAmfWithRelogin(senderCtx, 'FriendReward.getDailygiftStatus', c0 => [c0.session.sessionKey]);
    const recRes = await callAmfWithRelogin(
        senderCtx,
        'GiftService.createGiftRecord',
        c0 => [c0.session.sessionKey, 'daily_gift_bag', DAILY_GIFT_CRYSTAL_TYPE]
    );
    const b = (recRes && recRes.body) || {};
    if (Number(b.status) !== 1 || !b.record_id) {
        return {
            ok: false,
            limitReached: Number(b.status) === 1 && !b.record_id,
            message: !b.record_id ? 'Batas kirim gift harian tercapai' : String(b.error || b.result || 'Gagal createGiftRecord')
        };
    }

    const webRes = await callWebWithRelogin(senderCtx, 'POST', '/friends/gift-request', {
        friend_id: Number(friendId),
        request_type: 'daily_gift_bag',
        requested_item: b.record_id
    });
    const j = webRes.json || {};
    const ok = webRes.status === 200 && j.success === true;
    return {
        ok,
        status: webRes.status,
        recordId: b.record_id,
        alreadySentToday: webRes.status === 403 || /already exists|already sent|limit/i.test(String(j.message || '')),
        message: j.message || String(webRes.raw || '').slice(0, 140)
    };
}

/**
 * Ask Friend Crystal of Kari (item635) dari requesterCtx ke friendId:
 *   POST /friends/gift-request { friend_id, request_type: "request_item", requested_item: "item_635" }
 */
async function askFriendCrystalOfKari(requesterCtx, friendId) {
    const webRes = await callWebWithRelogin(requesterCtx, 'POST', '/friends/gift-request', {
        friend_id: Number(friendId),
        request_type: 'request_item',
        requested_item: REQUEST_ITEM_CRYSTAL_ID
    });
    const j = webRes.json || {};
    const ok = webRes.status === 200 && j.success === true;
    return {
        ok,
        status: webRes.status,
        alreadyAskedToday: webRes.status === 403 || /already exists|already/i.test(String(j.message || '')),
        message: j.message || String(webRes.raw || '').slice(0, 140)
    };
}

/**
 * Buat Wallfeed Heart of Kari (item634) pada ctx:
 *   1. FriendReward.getFriendReward([sk, "11", "", "", "", getHash(sk, sk+"11"), updateSequence()])
 *   2. POST /share-feed { item_name: "heartofkari" } -> { share_code }
 */
async function createHeartOfKariFeed(ctx) {
    try {
        await callAmfWithRelogin(ctx, 'FriendReward.getFriendReward', c0 => {
            const sk = c0.session.sessionKey;
            return [sk, '11', '', '', '', c.getHash(sk, sk + '11'), nextSeqHash(c0)];
        });
    } catch (_) {}

    const webRes = await callWebWithRelogin(ctx, 'POST', '/share-feed', { item_name: FEED_HEART_OF_KARI });
    const j = webRes.json || {};
    if (webRes.status === 200 && j.success && j.share_code) {
        return {
            ok: true,
            shareCode: String(j.share_code),
            link: 'https://ninjasaga.cc/?feed=' + j.share_code,
            alreadyPosted: !!j.already_posted,
            message: j.message || 'Feed Heart of Kari berhasil dibuat'
        };
    }
    return {
        ok: false,
        status: webRes.status,
        rateLimited: webRes.status === 429,
        retryAfter: j.retry_after || null,
        message: j.message || String(webRes.raw || '').slice(0, 140)
    };
}

async function claimFeedWithCtx(ctx, feedCodeOrUrl) {
    const code = cleanFeedCode(feedCodeOrUrl);
    if (!code) return { ok: false, message: 'Feed code kosong' };
    const r = await callWebWithRelogin(ctx, 'POST', '/claim-feed', { share_code: code });
    const j = r.json || {};
    const ok = r.status === 200 && j.success === true;
    return {
        ok,
        statusCode: r.status,
        alreadyClaimed: r.status === 409 || /already claimed/i.test(String(j.message || '')),
        ownFeed: /own feed|cannot claim your own/i.test(String(j.message || '')),
        feedCode: code,
        reward: j.item_display_name || j.item_name || null,
        message: j.message || String(r.raw || '').slice(0, 140)
    };
}

/**
 * Auto Claim Request Inbox (FacebookService.getRequestList + RequestIndexService.acceptGift)
 * & Mailbox (MailService.getMail + MailService.claimMail / claimRewards).
 *
 * Penting:
 *   - Bila `reloginBeforeClaim = true`, melakukan re-login + aktivasi karakter dulu
 *     supaya perubahan terbaru dari Web API langsung sinkron ke karakter yang tepat.
 *   - Bila `onlyFromFriendId` diisi (mis. pada akun dummy saat membantu akun utama),
 *     hanya memproses request dari akun utama agar kuota harian dummy hemat untuk akun utama.
 */
async function claimInboxAndMailbox(ctx, options = {}) {
    const reloginBefore = options.reloginBeforeClaim !== false;
    const onlyKari = !!options.onlyKari;
    const onlyFromFriendId = options.onlyFromFriendId ? Number(options.onlyFromFriendId) : null;

    if (reloginBefore) {
        await refreshCharacterData(ctx, true);
    }

    const summary = {
        requestsFound: 0,
        requestsClaimed: 0,
        crystalClaimedFromRequests: 0,
        asksFulfilled: 0,
        mailsFound: 0,
        mailsClaimed: 0,
        rewards: [],
        errors: []
    };

    // 1. Request Inbox (FacebookService.getRequestList -> RequestIndexService.acceptGift)
    const reqListRes = await callAmfWithRelogin(
        ctx,
        'FacebookService.getRequestList',
        c0 => [c0.session.sessionKey, c0.session.token]
    );
    const rb = (reqListRes && reqListRes.body) || {};
    const requests = Array.isArray(rb.requests) ? rb.requests : [];
    const remain = (rb.remain && typeof rb.remain === 'object') ? { ...rb.remain } : {};
    summary.requestsFound = requests.length;

    for (const reqObj of requests) {
        if (onlyFromFriendId && Number(reqObj.friend_account_id || reqObj.friend_uid) !== onlyFromFriendId) {
            continue;
        }
        const info = classifyRequestItem(reqObj);
        if (onlyKari && !info.isKari) continue;

        const rType = info.requestType;
        if (info.isIncomingConfirm && remain[rType] !== undefined && Number(remain[rType]) <= 0) {
            continue;
        }

        const accRes = await callAmfWithRelogin(
            ctx,
            'RequestIndexService.acceptGift',
            c0 => [c0.session.sessionKey, reqObj, c0.username, 'en']
        );
        const ab = (accRes && accRes.body) || {};
        if (Number(ab.status) === 1 && Number(ab.error || 0) === 0) {
            summary.requestsClaimed++;
            if (info.isIncomingConfirm && remain[rType] !== undefined) {
                remain[rType] = Math.max(0, Number(remain[rType]) - 1);
            }
            if (!info.isIncomingConfirm) {
                summary.asksFulfilled++;
            }
            const rwCode = String(ab.reward !== undefined ? ab.reward : info.itemId);
            const rwLabel = mapGiftRewardLabel(rwCode);
            summary.rewards.push(rwLabel);
            if (rwCode === '3' || info.isKari) {
                summary.crystalClaimedFromRequests++;
            }
        } else if (Number(ab.error) > 0) {
            summary.errors.push('Inventory penuh saat klaim Request Inbox');
            break;
        }
    }

    // 2. Mailbox (MailService.getMail -> claimMail [type=8] / claimRewards [type=9])
    const mailRes = await callAmfWithRelogin(ctx, 'MailService.getMail', c0 => [c0.session.sessionKey]);
    const mb = (mailRes && mailRes.body) || {};
    const mails = Array.isArray(mb.result) ? mb.result : [];
    summary.mailsFound = mails.length;

    for (const mail of mails) {
        const mType = Number(mail.type);
        const typeData = String(mail.type_data || '');
        const isKariMail = /(?:^|[_,])(?:item_?)?(?:634|635)(?:$|[_,])/i.test(typeData) ||
            /kari/i.test(String(mail.title || '') + ' ' + String(mail.body || ''));
        if (onlyKari && !isKariMail) continue;

        if (mType === 8) {
            const cm = await callAmfWithRelogin(ctx, 'MailService.claimMail', c0 => [c0.session.sessionKey, '', mail.id]);
            if (cm.body && Number(cm.body.status) === 1) {
                summary.mailsClaimed++;
                const items = Array.isArray(cm.body.item) ? cm.body.item : [typeData];
                items.forEach(it => summary.rewards.push(mapGiftRewardLabel(it)));
            }
        } else if (mType === 9) {
            const cr = await callAmfWithRelogin(ctx, 'MailService.claimRewards', c0 => [
                c0.session.sessionKey,
                c.getHash(c0.session.sessionKey, String(mail.id) + String(mail.type)),
                mail.id
            ]);
            if (cr.body && Number(cr.body.status) === 1) {
                summary.mailsClaimed++;
                summary.rewards.push(typeData || mail.title || 'Mail Reward');
            }
        }
    }

    return summary;
}

// ═══════════════════════════════════════════════════════════════
// Mode Utama 1: Multi-Farm Crystal of Kari & Heart of Kari
// ═══════════════════════════════════════════════════════════════

async function runMultiKariFarm(options = {}) {
    const targetUser = String(options.targetUser || process.env.NS_USER || '').trim();
    let targetPass = String(options.targetPass || '').trim();
    const targetCharChoice = options.targetChar !== undefined && options.targetChar !== null
        ? options.targetChar
        : (process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || 1);
    const delaySec = Number.isFinite(Number(options.delaySec)) ? Math.max(0, Number(options.delaySec)) : 2;
    const extraFeedCode = cleanFeedCode(options.sharedFeedLink || '');
    const askFunc = options.askFunc || null;

    if (!targetUser) {
        line('✗ Username akun utama penerima wajib ditentukan (--target USER atau login via nscc.bat).');
        return { ok: false, error: 'Missing targetUser' };
    }
    if (!targetPass) {
        const cred = findCredentialsByUser(targetUser);
        if (cred) targetPass = cred.pass;
    }
    if (!targetPass) {
        line(`✗ Password untuk akun utama "${targetUser}" tidak ditemukan.`);
        return { ok: false, error: 'Missing targetPass' };
    }

    const workers = loadAccountsList({ includeAccountsTxt: true, excludeUser: targetUser });
    if (workers.length === 0) {
        line(`✗ Tidak ada akun sekunder/dummy selain "${targetUser}" di accounts.txt maupun dummy_accounts.txt.`);
        return { ok: false, error: 'No secondary accounts' };
    }

    console.log('\n======================================================================');
    console.log('      NINJA SAGA — MULTI-FARM CRYSTAL OF KARI & HEART OF KARI');
    console.log('                        cc: MagnetScript(Razki)');
    console.log('======================================================================');
    console.log(`  Akun Utama Penerima   : ${targetUser}`);
    console.log(`  Akun Pengirim/Worker  : ${workers.length} akun (${workers.map(w => w.user).join(', ')})`);
    console.log(`  Jeda Antar Akun       : ${delaySec} detik`);
    console.log('  Alur Otomatis         : Auto-Friend -> Ask & Send Crystal of Kari ->');
    console.log('                          2-Way Heart of Kari Feed -> Auto Relogin & Claim');
    console.log('======================================================================\n');

    // Tahap 1: Login Akun Utama + Pilih Karakter Penerima + Catat Jumlah Awal Material Kari
    line(`[TAHAP 1/4] Menyiapkan akun penerima utama "${targetUser}"...`);
    const mainCtx = await createAccountContext(targetUser, targetPass, targetCharChoice, { askFunc });
    if (!mainCtx.ok) {
        line(`✗ Gagal menyiapkan akun utama ${targetUser}: ${mainCtx.error}`);
        return { ok: false, error: mainCtx.error };
    }

    const beforeKari = getKariCounts(mainCtx.charData);
    const mainFriendsInfo = await getFriendsInfo(mainCtx);
    await acceptPendingFriendRequests(mainCtx);

    line(`  ├─ Karakter Target    : ${mainCtx.charName} (Lv.${mainCtx.level}, ID: ${mainCtx.charId}, PlayerID: ${mainCtx.playerId})`);
    line(`  ├─ Friend Code Utama  : ${mainFriendsInfo.myFriendCode || '-'}`);
    line(`  ├─ Saldo Awal Kari    : Heart of Kari = ${beforeKari.heart} | Crystal of Kari = ${beforeKari.crystal}`);

    // Akun utama membuat link Heart of Kari agar diklaim seluruh worker
    const mainHeartFeed = await createHeartOfKariFeed(mainCtx);
    const mainFeedCode = mainHeartFeed.ok ? mainHeartFeed.shareCode : extraFeedCode;
    if (mainHeartFeed.ok) {
        line(`  └─ Link Heart Utama   : ${mainHeartFeed.link} (siap diklaim ${workers.length} akun)`);
    } else {
        line(`  └─ Link Heart Utama   : ${mainHeartFeed.message}${mainFeedCode ? ` (pakai kode: ${mainFeedCode})` : ''}`);
    }

    // Tahap 2: Proses tiap Akun Sekunder / Dummy
    console.log('');
    line(`[TAHAP 2/4] Memproses ${workers.length} akun pengirim/dummy ke "${mainCtx.charName}"...`);
    const db = loadDummyDb();
    const dummyFeedCodes = [];
    const stats = {
        workersOk: 0,
        workersFailed: 0,
        giftsSent: 0,
        asksSentByMain: 0,
        asksSentByDummy: 0,
        asksFulfilledByDummy: 0,
        mainFeedClaims: 0,
        dummyFeedsCreated: 0,
        dummyFeedsClaimedByMain: 0
    };

    for (let i = 0; i < workers.length; i++) {
        const w = workers[i];
        const tag = `[${i + 1}/${workers.length}] ${w.user}`;
        line(`${tag} -> Login & cek karakter...`);

        const wCtx = await createAccountContext(w.user, w.pass, w.slot || 1, {
            db,
            autoCreateChar: true,
            silentSelect: true
        });
        if (!wCtx.ok) {
            line(`  └─ ✗ Skip ${w.user}: ${wCtx.error}`);
            stats.workersFailed++;
            continue;
        }
        stats.workersOk++;

        // 2a. Pastikan sudah berteman dengan akun utama
        const fr = await ensureFriendship(wCtx, mainCtx, mainFriendsInfo.myFriendCode);
        if (!fr.ok) {
            line(`  ├─ ! Pertemanan belum aktif (${fr.error})`);
        } else if (fr.addedNow) {
            line(`  ├─ ✓ Auto-Friend berhasil terhubung dengan ${mainCtx.user}`);
        }

        // 2b. Akun utama Ask Friend Crystal of Kari ke worker ini -> lalu worker langsung penuhi!
        if (fr.ok) {
            const mAsk = await askFriendCrystalOfKari(mainCtx, wCtx.playerId);
            if (mAsk.ok) {
                stats.asksSentByMain++;
                line(`  ├─ ✓ [${mainCtx.charName} -> ${w.user}] Ask Friend Crystal of Kari terkirim`);
            } else if (mAsk.alreadyAskedToday) {
                line(`  ├─ • [${mainCtx.charName} -> ${w.user}] Ask Friend hari ini sudah tercatat`);
            }
        }

        // 2c. Worker Send Free Gift Crystal of Kari ke akun utama
        if (fr.ok) {
            const giftRes = await sendCrystalGiftToFriend(wCtx, mainCtx.playerId);
            if (giftRes.ok) {
                stats.giftsSent++;
                line(`  ├─ ✓ [${w.user} -> ${mainCtx.charName}] Send Gift Crystal of Kari sukses (Record #${giftRes.recordId})`);
            } else {
                line(`  ├─ • [${w.user} -> ${mainCtx.charName}] Send Gift: ${giftRes.message}`);
            }

            // Worker juga Ask Friend Crystal of Kari ke akun utama (saat akun utama accept, keduanya dapat Crystal!)
            const dAsk = await askFriendCrystalOfKari(wCtx, mainCtx.playerId);
            if (dAsk.ok) {
                stats.asksSentByDummy++;
                line(`  ├─ ✓ [${w.user} -> ${mainCtx.charName}] Ask Request Crystal dikirim (bonus timbal-balik)`);
            }
        }

        // 2d. Worker klaim Request Inbox dari akun utama (memenuhi Ask Friend akun utama -> Crystal balik ke akun utama!)
        const wInbox = await claimInboxAndMailbox(wCtx, {
            reloginBeforeClaim: true,
            onlyFromFriendId: mainCtx.playerId
        });
        if (wInbox.requestsClaimed > 0) {
            stats.asksFulfilledByDummy += wInbox.requestsClaimed;
            line(`  ├─ ✓ [${w.user}] Memenuhi/menerima ${wInbox.requestsClaimed} request dengan ${mainCtx.user}`);
        }

        // 2e. Worker klaim link Heart of Kari milik akun utama (+1 Heart ke Uchiha Razq & +1 ke worker)
        if (mainFeedCode) {
            const cf = await claimFeedWithCtx(wCtx, mainFeedCode);
            if (cf.ok) {
                stats.mainFeedClaims++;
                line(`  ├─ ✓ [${w.user}] Klaim Heart of Kari feed [${mainFeedCode}] sukses (+1 Heart ke ${mainCtx.charName})`);
            } else {
                line(`  ├─ • [${w.user}] Klaim feed [${mainFeedCode}]: ${cf.message}`);
            }
        }

        // 2f. Worker membuat link Heart of Kari sendiri agar diklaim balik oleh Karakter Utama!
        const wShare = await createHeartOfKariFeed(wCtx);
        if (wShare.ok && wShare.shareCode) {
            stats.dummyFeedsCreated++;
            dummyFeedCodes.push({ from: w.user, code: wShare.shareCode });
            line(`  └─ ✓ [${w.user}] Share Heart of Kari dibuat [${wShare.shareCode}] untuk diklaim ${mainCtx.charName}`);
        } else {
            line(`  └─ • [${w.user}] Share Heart of Kari: ${wShare.message}`);
        }

        db.accounts[w.user] = Object.assign(db.accounts[w.user] || {}, {
            user: w.user,
            has_character: true,
            char_id: wCtx.charId,
            char_name: wCtx.charName,
            level: wCtx.level,
            last_gift_sent: new Date().toISOString(),
            total_gifts_sent: ((db.accounts[w.user] && db.accounts[w.user].total_gifts_sent) || 0) + 1
        });
        saveDummyDb(db);

        if (i < workers.length - 1 && delaySec > 0) {
            await sleep(delaySec * 1000);
        }
    }

    // Tahap 3: Karakter Utama mengklaim semua link Heart of Kari dari worker
    console.log('');
    line(`[TAHAP 3/4] "${mainCtx.charName}" mengklaim ${dummyFeedCodes.length} link Heart of Kari dari akun worker...`);
    if (dummyFeedCodes.length > 0) {
        await refreshCharacterData(mainCtx, true);
        for (const df of dummyFeedCodes) {
            const mc = await claimFeedWithCtx(mainCtx, df.code);
            if (mc.ok) {
                stats.dummyFeedsClaimedByMain++;
                line(`  ├─ ✓ Klaim feed [${df.code}] dari ${df.from} -> +1 Heart of Kari!`);
            } else {
                line(`  ├─ • Feed [${df.code}] dari ${df.from}: ${mc.message}`);
            }
        }
    } else {
        line('  └─ • Tidak ada link feed baru dari worker untuk diklaim.');
    }

    // Tahap 4: Re-login Akun Utama, Aktifkan Karakter Target, Auto Claim Request Inbox & Mailbox, Verifikasi Material!
    console.log('');
    line(`[TAHAP 4/4] Re-login "${mainCtx.user}" -> Auto Claim Request Inbox & Mailbox pada "${mainCtx.charName}"...`);
    const claimSummary = await claimInboxAndMailbox(mainCtx, { reloginBeforeClaim: true, onlyKari: false });
    line(`  ├─ Request Inbox      : ${claimSummary.requestsClaimed}/${claimSummary.requestsFound} diklaim (Crystal of Kari: +${claimSummary.crystalClaimedFromRequests})`);
    line(`  ├─ Mailbox            : ${claimSummary.mailsClaimed}/${claimSummary.mailsFound} diklaim`);

    const finalState = await refreshCharacterData(mainCtx, false);
    const afterKari = finalState.kari;
    const deltaHeart = afterKari.heart - beforeKari.heart;
    const deltaCrystal = afterKari.crystal - beforeKari.crystal;
    const sign = n => (n >= 0 ? `+${n}` : `${n}`);

    console.log('\n======================================================================');
    console.log('         RINGKASAN MULTI-FARM CRYSTAL & HEART OF KARI SELESAI');
    console.log('======================================================================');
    console.log(`  Penerima Utama        : ${mainCtx.user} -> ${mainCtx.charName} (ID: ${mainCtx.charId})`);
    console.log(`  Akun Worker Diproses  : ${stats.workersOk}/${workers.length} sukses`);
    console.log(`  Gift Crystal Dikirim  : ${stats.giftsSent}x | Ask Dipenuhi: ${stats.asksFulfilledByDummy}x | Inbox Diklaim: ${claimSummary.requestsClaimed}x`);
    console.log(`  Heart Feed Diklaim    : ${stats.mainFeedClaims}x oleh worker + ${stats.dummyFeedsClaimedByMain}x oleh ${mainCtx.charName}`);
    console.log('----------------------------------------------------------------------');
    console.log(`  Heart of Kari (634)   : ${beforeKari.heart} -> ${afterKari.heart} (${sign(deltaHeart)})`);
    console.log(`  Crystal of Kari (635) : ${beforeKari.crystal} -> ${afterKari.crystal} (${sign(deltaCrystal)})`);
    console.log('======================================================================\n');

    return {
        ok: true,
        targetUser: mainCtx.user,
        charId: mainCtx.charId,
        charName: mainCtx.charName,
        before: beforeKari,
        after: afterKari,
        delta: { heart: deltaHeart, crystal: deltaCrystal },
        stats,
        claimSummary
    };
}

// ═══════════════════════════════════════════════════════════════
// Mode Utama 2: Mode 1 Akun Mandiri (Send Gift + Ask Friend + Share + Claim)
// ═══════════════════════════════════════════════════════════════

async function runSingleAccountKari(options = {}) {
    const user = String(options.user || process.env.NS_USER || '').trim();
    let pass = String(options.pass || process.env.NS_PASS || '').trim();
    const charChoice = options.charChoice !== undefined && options.charChoice !== null
        ? options.charChoice
        : (process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || 1);
    const maxFriendsToProcess = Number(options.maxFriends || 25);

    if (!user) {
        line('✗ Username akun belum diisi.');
        return { ok: false, error: 'Missing user' };
    }
    if (!pass) {
        const cred = findCredentialsByUser(user);
        if (cred) pass = cred.pass;
    }
    if (!pass) {
        line(`✗ Password akun "${user}" tidak ditemukan.`);
        return { ok: false, error: 'Missing pass' };
    }

    line(`[1-AKUN KARI] Login "${user}" & mengaktifkan karakter...`);
    const ctx = await createAccountContext(user, pass, charChoice, { askFunc: options.askFunc || null });
    if (!ctx.ok) {
        line(`✗ Gagal menyiapkan akun ${user}: ${ctx.error}`);
        return { ok: false, error: ctx.error };
    }

    const beforeKari = getKariCounts(ctx.charData);
    await acceptPendingFriendRequests(ctx);
    const fInfo = await getFriendsInfo(ctx);
    const friends = fInfo.friends.slice(0, maxFriendsToProcess);

    line(`  ├─ Karakter Aktif     : ${ctx.charName} (Lv.${ctx.level}, ID: ${ctx.charId})`);
    line(`  ├─ Total Teman        : ${fInfo.friends.length} teman (diproses maks ${friends.length})`);
    line(`  ├─ Saldo Awal Kari    : Heart of Kari = ${beforeKari.heart} | Crystal of Kari = ${beforeKari.crystal}`);

    let sentGifts = 0, askedFriends = 0;
    let giftLimitHit = false;
    for (const f of friends) {
        const fid = Number(f.id);
        if (!fid) continue;
        if (!giftLimitHit) {
            const g = await sendCrystalGiftToFriend(ctx, fid);
            if (g.ok) sentGifts++;
            else if (g.limitReached) giftLimitHit = true;
        }
        const a = await askFriendCrystalOfKari(ctx, fid);
        if (a.ok) askedFriends++;
    }
    line(`  ├─ Send Gift Crystal  : ${sentGifts} teman berhasil dikirimi`);
    line(`  ├─ Ask Friend Crystal : ${askedFriends} teman berhasil diminta`);

    const shareRes = await createHeartOfKariFeed(ctx);
    if (shareRes.ok) {
        line(`  ├─ Share Heart Feed   : ${shareRes.link}`);
    } else {
        line(`  ├─ Share Heart Feed   : ${shareRes.message}`);
    }

    const claimSummary = await claimInboxAndMailbox(ctx, { reloginBeforeClaim: true, onlyKari: false });
    const afterState = await refreshCharacterData(ctx, false);
    const afterKari = afterState.kari;
    const dHeart = afterKari.heart - beforeKari.heart;
    const dCrystal = afterKari.crystal - beforeKari.crystal;
    const sign = n => (n >= 0 ? `+${n}` : `${n}`);

    line(`  ├─ Klaim Inbox/Mail   : Request ${claimSummary.requestsClaimed}/${claimSummary.requestsFound} | Mail ${claimSummary.mailsClaimed}/${claimSummary.mailsFound}`);
    line(`  └─ Saldo Akhir Kari   : Heart = ${beforeKari.heart} -> ${afterKari.heart} (${sign(dHeart)}) | Crystal = ${beforeKari.crystal} -> ${afterKari.crystal} (${sign(dCrystal)})`);

    return {
        ok: true,
        user: ctx.user,
        charId: ctx.charId,
        charName: ctx.charName,
        sentGifts,
        askedFriends,
        shareLink: shareRes.ok ? shareRes.link : null,
        claimSummary,
        before: beforeKari,
        after: afterKari,
        delta: { heart: dHeart, crystal: dCrystal }
    };
}

// ═══════════════════════════════════════════════════════════════
// Fungsi Kompatibilitas Feed Clicker / Share Feed / Dummy Runner
// ═══════════════════════════════════════════════════════════════

async function claimFeed(session, feedCode) {
    const code = cleanFeedCode(feedCode);
    if (!session || !session.token || !code) {
        return { ok: false, message: 'Missing session token or feed code', feedCode: code };
    }
    const r = await apiPostAuth('/claim-feed', { share_code: code }, session.token);
    const j = r.json;
    const ok = r.status === 200 && !!j && j.success === true;
    const msg = (j && (j.message || j.error)) || ('HTTP ' + r.status + ' ' + String(r.raw).slice(0, 120));
    return {
        ok,
        statusCode: r.status,
        message: msg,
        feedCode: code,
        reward: j ? (j.item_display_name || j.item_name || j.reward || null) : null,
        raw: j || r.raw
    };
}

async function shareFeed(session, itemNames = SHARE_FEED_ITEMS) {
    if (!session || !session.token) return { ok: false, message: 'Missing session token' };
    const list = Array.isArray(itemNames) ? itemNames : [itemNames];
    const tried = [];
    for (const item of list) {
        const r = await apiPostAuth('/share-feed', { item_name: item }, session.token);
        const j = r.json || {};
        tried.push({ item, status: r.status, message: j.message || String(r.raw).slice(0, 120) });
        if (r.status === 200 && j.success && j.share_code) {
            return {
                ok: true,
                item,
                shareCode: j.share_code,
                link: 'https://ninjasaga.cc/?feed=' + j.share_code,
                message: j.message || '',
                raw: j,
                tried
            };
        }
        if (r.status === 429) {
            return { ok: false, rateLimited: true, item, retryAfter: j.retry_after || null, message: j.message || 'Rate limited', tried };
        }
        if (r.status === 401) return { ok: false, item, message: j.message || 'Unauthorized', tried };
    }
    return { ok: false, message: 'Tidak ada item feed yang bisa dishare saat ini', tried };
}

async function autoShareAndClaim(mainUser, mainPass, opts = {}) {
    const { claim = true, delaySec = 2, items = SHARE_FEED_ITEMS, charChoice = null } = opts;
    line(`[SHARE] Login akun utama: ${mainUser}`);
    const mainCtx = await createAccountContext(mainUser, mainPass, charChoice);
    if (!mainCtx.ok) {
        line('[SHARE] ✗ Gagal login: ' + mainCtx.error);
        return { ok: false, message: mainCtx.error };
    }
    if (items.includes(FEED_HEART_OF_KARI)) {
        try {
            await callAmfWithRelogin(mainCtx, 'FriendReward.getFriendReward', c0 => {
                const sk = c0.session.sessionKey;
                return [sk, '11', '', '', '', c.getHash(sk, sk + '11'), nextSeqHash(c0)];
            });
        } catch (_) {}
    }
    const res = await shareFeed(mainCtx.session, items);
    for (const t of res.tried || []) line(`  ├─ item=${t.item} -> HTTP ${t.status}: ${t.message}`);
    if (!res.ok) {
        line(`  └─ ✗ ${res.message}`);
        return res;
    }
    line(`  └─ ✓ Link feed dibuat (${res.item}): ${res.link}`);
    if (claim) {
        await clickFeedForAllDummies(res.link, mainUser, mainPass, mainCtx.charId, delaySec);
    }
    return res;
}

async function executeGiftsForDummy(sessionOrCtx, charId, sharedFeedCode, targetFriendId = null) {
    const ctx = sessionOrCtx && sessionOrCtx.session ? sessionOrCtx : {
        user: (sessionOrCtx && sessionOrCtx.username) || 'dummy',
        pass: '',
        session: sessionOrCtx,
        charId: String(charId),
        username: (sessionOrCtx && sessionOrCtx.username) || 'dummy',
        amfSeq: 0
    };
    const results = {
        heart_of_kari_claimed: false,
        heart_of_kari_sent: false,
        crystal_of_kari: false,
        claim_message: '',
        feed_code_clicked: sharedFeedCode ? cleanFeedCode(sharedFeedCode) : null
    };

    if (sharedFeedCode) {
        const claimRes = await claimFeedWithCtx(ctx, sharedFeedCode);
        results.claim_message = claimRes.message;
        results.heart_of_kari_claimed = !!claimRes.ok;
    }

    const shareRes = await createHeartOfKariFeed(ctx);
    results.heart_of_kari_sent = !!shareRes.ok;
    results.share_code = shareRes.shareCode || null;

    if (targetFriendId) {
        const gRes = await sendCrystalGiftToFriend(ctx, targetFriendId);
        results.crystal_of_kari = !!(gRes.ok || gRes.alreadySentToday);
    }

    return results;
}

async function clickFeedForAllDummies(feedUrlOrCode, targetMainUser = '', targetMainPass = '', targetCharChoice = null, delaySec = 2, askFunc = null) {
    const code = cleanFeedCode(feedUrlOrCode);
    if (!code) {
        line('✗ Link atau feed code tidak valid.');
        return { ok: false, claimed: 0 };
    }

    const accounts = loadAccountsList({ includeAccountsTxt: true, excludeUser: targetMainUser });
    if (accounts.length === 0) {
        line('✗ Tidak ada akun dummy/sekunder ditemukan.');
        return { ok: false, claimed: 0 };
    }

    let mainCtx = null;
    if (targetMainUser) {
        const mp = targetMainPass || (findCredentialsByUser(targetMainUser) || {}).pass || '';
        if (mp) {
            mainCtx = await createAccountContext(targetMainUser, mp, targetCharChoice, { askFunc });
        }
    }

    console.log('\n==========================================================');
    console.log('       NINJA SAGA — DUMMY FEED LINK AUTO CLICKER');
    console.log('==========================================================');
    console.log(`  Target Feed Code     : ${code}`);
    console.log(`  Total Akun Pengklaim : ${accounts.length}`);
    console.log('==========================================================\n');

    const db = loadDummyDb();
    let success = 0, failed = 0;
    for (let i = 0; i < accounts.length; i++) {
        const acc = accounts[i];
        const tag = `[${i + 1}/${accounts.length}] ${acc.user}`;
        const wCtx = await createAccountContext(acc.user, acc.pass, acc.slot || 1, {
            db,
            autoCreateChar: true,
            silentSelect: true
        });
        if (!wCtx.ok) {
            line(`${tag} -> ✗ Gagal login: ${wCtx.error}`);
            failed++;
            continue;
        }
        const res = await claimFeedWithCtx(wCtx, code);
        if (res.ok) {
            line(`${tag} -> ✓ Klaim feed [${code}] sukses (${res.reward || 'OK'})`);
            success++;
        } else {
            line(`${tag} -> • ${res.message}`);
            if (res.alreadyClaimed) success++;
            else failed++;
        }
        saveDummyDb(db);
        if (i < accounts.length - 1 && delaySec > 0) await sleep(delaySec * 1000);
    }

    if (mainCtx && mainCtx.ok) {
        const after = await refreshCharacterData(mainCtx, true);
        line(`✓ Saldo Karakter Utama "${mainCtx.charName}": Heart of Kari = ${after.kari.heart} | Crystal of Kari = ${after.kari.crystal}`);
    }

    console.log(`\n[SELESAI] Berhasil diproses: ${success}/${accounts.length} (${failed} gagal)\n`);
    return { ok: true, claimed: success, failed };
}

async function runDummyFarmer(sharedFeedLink = '', targetMainUser = '', targetMainPass = '', targetCharChoice = null, delaySec = 2, askFunc = null) {
    if (targetMainUser) {
        return runMultiKariFarm({
            targetUser: targetMainUser,
            targetPass: targetMainPass,
            targetChar: targetCharChoice,
            delaySec,
            sharedFeedLink,
            askFunc
        });
    }
    if (sharedFeedLink) {
        return clickFeedForAllDummies(sharedFeedLink, '', '', null, delaySec, askFunc);
    }
    const fallbackUser = process.env.NS_USER || '';
    if (fallbackUser) {
        return runMultiKariFarm({
            targetUser: fallbackUser,
            targetPass: process.env.NS_PASS || '',
            targetChar: targetCharChoice,
            delaySec,
            askFunc
        });
    }
    line('✗ Harap tentukan akun utama penerima (--target USER) atau jalankan menu interaktif.');
    return { ok: false };
}

function showStatus() {
    const db = loadDummyDb();
    const keys = Object.keys(db.accounts);
    const allTxt = loadAccountsList({ includeAccountsTxt: true });
    console.log('\n======================================================================');
    console.log('              STATUS DATABASE AKUN DUMMY & WORKER KARI');
    console.log('======================================================================');
    console.log(`  Terdeteksi di file txt : ${allTxt.length} akun (${allTxt.map(a => a.user).join(', ') || '-'})`);
    console.log(`  Tercatat di riwayat DB : ${keys.length} akun\n`);
    keys.slice(0, 50).forEach((k, idx) => {
        const a = db.accounts[k];
        const charSt = a.has_character ? `✓ ${a.char_name || 'Char'} (Lv.${a.level || 1})` : '✗ Belum ada karakter';
        const sent = a.total_gifts_sent ? `${a.total_gifts_sent}x run` : 'Belum pernah';
        console.log(`  ${String(idx + 1 + '.').padEnd(4)} ${String(a.user || k).padEnd(16)} | ${charSt.padEnd(28)} | ${sent}`);
    });
    console.log('======================================================================\n');
}

// ═══════════════════════════════════════════════════════════════
// Menu Interaktif & CLI Dispatcher
// ═══════════════════════════════════════════════════════════════

async function interactiveMenu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = q => new Promise(res => rl.question(q, res));

    while (true) {
        const activeUser = process.env.NS_USER || '';
        const activeCharName = process.env.NS_CHAR_NAME || '';
        console.log('\n======================================================================');
        console.log('      NINJA SAGA — MULTI-FARM CRYSTAL & HEART OF KARI + DUMMY BOT');
        console.log('                        cc: MagnetScript(Razki)');
        console.log('======================================================================');
        if (activeUser) {
            console.log(`  Sesi Aktif : ${activeUser}${activeCharName ? ` -> ${activeCharName} (ID: ${process.env.NS_CHAR_ID || '-'})` : ''}`);
            console.log('----------------------------------------------------------------------');
        }
        console.log('  1. Multi-Farm Crystal & Heart of Kari ke Karakter Utama [RECOMMENDED]');
        console.log('     (Semua akun lain kirim Gift Crystal + Ask/Fulfill + 2-Way Heart + Auto Claim)');
        console.log('  2. Mode 1 Akun Mandiri (Send Gift + Ask Friend + Share Heart + Claim Mailbox)');
        console.log('  3. Auto Claim Mailbox & Request Inbox Saja (Crystal/Heart of Kari & Gift)');
        console.log('  4. Klik / Klaim Link Feed Manual dengan Semua Akun Lain');
        console.log('  5. Buat Link Share Feed + Klaim Otomatis oleh Semua Akun Lain');
        console.log('  6. Generate Akun Dummy Penomoran Otomatis (Counter Engine)');
        console.log('  7. Lihat Status Akun Dummy & Worker Tersimpan');
        console.log('  0. Kembali / Keluar');
        console.log('======================================================================');

        const ans = (await ask('Pilih menu [0-7, Enter = 1] : ')).trim() || '1';
        if (ans === '0') {
            rl.close();
            break;
        }

        if (ans === '1') {
            let mainU = activeUser;
            if (activeUser) {
                const useActive = (await ask(`Gunakan penerima aktif "${activeUser}"${activeCharName ? ` (${activeCharName})` : ''}? [Y/n] : `)).trim().toLowerCase();
                if (useActive === 'n') mainU = '';
            }
            if (!mainU) {
                const all = loadAccountsList({ includeAccountsTxt: true });
                const def = (all[0] && all[0].user) || '';
                mainU = (await ask(`Username Akun Utama Penerima${def ? ` [${def}]` : ''} : `)).trim() || def;
            }
            if (!mainU) continue;
            const known = findCredentialsByUser(mainU);
            const mainP = known ? known.pass : (await ask(`Password ${mainU} : `)).trim();
            const charPick = (mainU.toLowerCase() === activeUser.toLowerCase() && process.env.NS_CHAR_ID)
                ? process.env.NS_CHAR_ID
                : null;
            const del = parseInt((await ask('Jeda antar akun dalam detik (default = 2) : ')).trim(), 10);
            await runMultiKariFarm({
                targetUser: mainU,
                targetPass: mainP,
                targetChar: charPick,
                delaySec: Number.isNaN(del) ? 2 : del,
                askFunc: ask
            });
        } else if (ans === '2') {
            let u = activeUser;
            if (!u) {
                const all = loadAccountsList({ includeAccountsTxt: true });
                const def = (all[0] && all[0].user) || '';
                u = (await ask(`Username Akun${def ? ` [${def}]` : ''} : `)).trim() || def;
            }
            if (!u) continue;
            const known = findCredentialsByUser(u);
            const p = known ? known.pass : (await ask(`Password ${u} : `)).trim();
            const charPick = (u.toLowerCase() === activeUser.toLowerCase() && process.env.NS_CHAR_ID) ? process.env.NS_CHAR_ID : null;
            await runSingleAccountKari({ user: u, pass: p, charChoice: charPick, askFunc: ask });
        } else if (ans === '3') {
            let u = activeUser;
            if (!u) {
                const all = loadAccountsList({ includeAccountsTxt: true });
                const def = (all[0] && all[0].user) || '';
                u = (await ask(`Username Akun${def ? ` [${def}]` : ''} : `)).trim() || def;
            }
            if (!u) continue;
            const known = findCredentialsByUser(u);
            const p = known ? known.pass : (await ask(`Password ${u} : `)).trim();
            const charPick = (u.toLowerCase() === activeUser.toLowerCase() && process.env.NS_CHAR_ID) ? process.env.NS_CHAR_ID : null;
            const ctx = await createAccountContext(u, p, charPick, { askFunc: ask });
            if (ctx.ok) {
                const before = getKariCounts(ctx.charData);
                const res = await claimInboxAndMailbox(ctx, { reloginBeforeClaim: false });
                const after = (await refreshCharacterData(ctx, false)).kari;
                line(`✓ Klaim selesai -> Request: ${res.requestsClaimed}/${res.requestsFound} | Mail: ${res.mailsClaimed}/${res.mailsFound}`);
                line(`✓ Heart of Kari: ${before.heart} -> ${after.heart} | Crystal of Kari: ${before.crystal} -> ${after.crystal}`);
            } else {
                line(`✗ Gagal login: ${ctx.error}`);
            }
        } else if (ans === '4') {
            const feedUrl = (await ask('Masukkan Link / Kode Feed : ')).trim();
            if (!feedUrl) continue;
            const del = parseInt((await ask('Jeda antar klik dalam detik (default = 2) : ')).trim(), 10);
            await clickFeedForAllDummies(feedUrl, activeUser, process.env.NS_PASS || '', process.env.NS_CHAR_ID || null, Number.isNaN(del) ? 2 : del, ask);
        } else if (ans === '5') {
            let mainU = activeUser || (await ask('Username Akun Pembuat Link : ')).trim();
            if (!mainU) continue;
            const known = findCredentialsByUser(mainU);
            const mainP = known ? known.pass : (await ask(`Password ${mainU} : `)).trim();
            await autoShareAndClaim(mainU, mainP, { claim: true, delaySec: 2, charChoice: process.env.NS_CHAR_ID || null });
        } else if (ans === '6') {
            const prefix = (await ask('Prefix akun (default = dmmy) : ')).trim() || 'dmmy';
            const start = (await ask('Nomor mulai (default = 1001) : ')).trim() || '1001';
            const count = (await ask('Jumlah akun (default = 20) : ')).trim() || '20';
            const pass = (await ask('Password default (default = Ninja@1234) : ')).trim() || 'Ninja@1234';
            generateCounterAccounts(prefix, start, count, pass);
        } else if (ans === '7') {
            showStatus();
        }
    }
}

function getArgValue(argv, flag) {
    const idx = argv.indexOf(flag);
    return idx !== -1 && argv[idx + 1] !== undefined ? argv[idx + 1] : null;
}

if (require.main === module) {
    const argv = process.argv.slice(2);
    const cmd = (argv[0] || '').toLowerCase();

    (async () => {
        const allAccs = loadAccountsList({ includeAccountsTxt: true });
        const defaultUser = process.env.NS_USER || (allAccs[0] && allAccs[0].user) || '';
        const targetUser = getArgValue(argv, '--target') || defaultUser;
        const targetPass = getArgValue(argv, '--pass') || (findCredentialsByUser(targetUser) || {}).pass || process.env.NS_PASS || '';
        const targetChar = getArgValue(argv, '--char') || (targetUser.toLowerCase() === (process.env.NS_USER || '').toLowerCase() ? (process.env.NS_CHAR_ID || null) : null);
        const delayRaw = parseInt(getArgValue(argv, '--delay'), 10);
        const delaySec = Number.isNaN(delayRaw) ? 2 : Math.max(0, delayRaw);

        if (cmd === 'kari' || cmd === 'multifarm' || cmd === 'farm') {
            await runMultiKariFarm({
                targetUser,
                targetPass,
                targetChar,
                delaySec,
                sharedFeedLink: getArgValue(argv, '--feed') || ''
            });
        } else if (cmd === 'single' || cmd === 'solo') {
            await runSingleAccountKari({
                user: targetUser,
                pass: targetPass,
                charChoice: targetChar
            });
        } else if (cmd === 'claim-inbox' || cmd === 'claim' || cmd === 'mailbox') {
            const ctx = await createAccountContext(targetUser, targetPass, targetChar);
            if (!ctx.ok) {
                line(`✗ Gagal login ${targetUser}: ${ctx.error}`);
                process.exit(1);
            }
            const before = getKariCounts(ctx.charData);
            const res = await claimInboxAndMailbox(ctx, { reloginBeforeClaim: false });
            const after = (await refreshCharacterData(ctx, false)).kari;
            line(`✓ [${ctx.user} -> ${ctx.charName}] Klaim Request: ${res.requestsClaimed}/${res.requestsFound} | Mail: ${res.mailsClaimed}/${res.mailsFound}`);
            line(`✓ Heart of Kari (634): ${before.heart} -> ${after.heart} | Crystal of Kari (635): ${before.crystal} -> ${after.crystal}`);
        } else if (cmd === 'gen') {
            generateCounterAccounts(argv[1] || 'dmmy', argv[2] || '1001', argv[3] || '10', argv[4] || 'Ninja@1234');
        } else if (cmd === 'status') {
            showStatus();
        } else if (cmd === 'click') {
            await clickFeedForAllDummies(argv[1] || '', targetUser, targetPass, targetChar, delaySec);
        } else if (cmd === 'share') {
            const item = getArgValue(argv, '--item');
            await autoShareAndClaim(targetUser, targetPass, {
                claim: !argv.includes('--no-claim'),
                delaySec,
                charChoice: targetChar,
                items: item ? item.split(',') : SHARE_FEED_ITEMS
            });
        } else if (cmd === 'run') {
            await runDummyFarmer(getArgValue(argv, '--feed') || '', targetUser, targetPass, targetChar, delaySec);
        } else {
            await interactiveMenu();
        }
        process.exit(0);
    })().catch(err => {
        line('FATAL: ' + (err && err.message ? err.message : err));
        process.exit(1);
    });
}

module.exports = {
    ITEM_HEART_OF_KARI,
    ITEM_CRYSTAL_OF_KARI,
    DAILY_GIFT_CRYSTAL_TYPE,
    REQUEST_ITEM_CRYSTAL_ID,
    FEED_HEART_OF_KARI,
    SHARE_FEED_ITEMS,
    parseMaterialMap,
    getKariCounts,
    parseAccountLines,
    mergeUniqueAccounts,
    cleanFeedCode,
    isWebAuthExpired,
    isAmfSessionExpired,
    mapGiftRewardLabel,
    classifyRequestItem,
    webRequestAuth,
    apiPostAuth,
    createAccountContext,
    reloginContext,
    callWebWithRelogin,
    callAmfWithRelogin,
    refreshCharacterData,
    getFriendsInfo,
    acceptPendingFriendRequests,
    ensureFriendship,
    sendCrystalGiftToFriend,
    askFriendCrystalOfKari,
    createHeartOfKariFeed,
    claimFeedWithCtx,
    claimInboxAndMailbox,
    runMultiKariFarm,
    runSingleAccountKari,
    claimFeed,
    shareFeed,
    autoShareAndClaim,
    selectTargetCharacter,
    ensureCharacter,
    executeGiftsForDummy,
    clickFeedForAllDummies,
    runDummyFarmer,
    generateCounterAccounts,
    showStatus,
    loadAccountsList,
    loadDummyDb,
    saveDummyDb
};
