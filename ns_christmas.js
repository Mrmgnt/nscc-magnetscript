#!/usr/bin/env node
/** cc: MagnetScript(Razki) */
/**
 * ns_christmas.js — Bot Auto Event Christmas 2026 Ninja Saga
 *
 * Fitur:
 *   1. Status Event: Cek sisa Battle Heart, Key of Limbo (Mystery Boss), Christmas Stocking (Mini-game),
 *      dan Christmas Gacha Coin beserta timer refill.
 *   2. Auto Battle Christmas (Mystery > Hard, TANPA Normal):
 *      - Auto Priority Full: Lawan Mystery Boss (enemy387) bila Key of Limbo cukup, bila tidak langsung Hard (sesuai area aktif).
 *      - Mystery Only / Hard Only: Mode khusus sesuai pilihan submenu/CLI.
 *      - Setelah tiap battle selesai, status di-refresh lalu syarat Mystery dicek ulang.
 *      - Fallback otomatis Mystery -> Hard bila server eksplisit menolak syarat item drop Mystery.
 *      - Retry tier sama maksimal 3x saat error/timeout/kalah; jika tetap gagal tanpa sinyal kurang item -> Stop Aman & lapor alasan.
 *   3. Auto Mini-game Christmas (ChristmasEvent2015.startMiniGame + finishMiniGame) sampai kuota habis.
 *   4. Auto Gacha Christmas (Gashapon.returnGashaponPool + playGashapon event "christmas2014"):
 *      - Hanya memakai coin/ticket event Christmas (5 coin/draw). Dilarang memakai gold, token, atau crystal.
 *   5. Mode Full (Battle -> Mini-game -> Gacha) & Scheduler Loop tiap 15 menit.
 *
 * Penggunaan CLI:
 *   node ns_christmas.js status
 *   node ns_christmas.js battle [maxBattles] [--tier mystery|hard|auto]
 *   node ns_christmas.js minigame [maxRuns]
 *   node ns_christmas.js gacha [maxDraws]
 *   node ns_christmas.js full [maxBattles] [maxMiniGames] [maxDraws]
 *   node ns_christmas.js loop [full|battle|minigame|gacha] [--tier mystery|hard] [--interval-min 15]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const c = require('./nsclient.js');
const k = require('./ns_crypto.js');

const CONFIG_FILE = path.join(__dirname, 'christmas_event_config.json');
const REPORT_FILE = path.join(__dirname, 'christmas_report.json');
const JSON_EMPTY = '{"battles":[]}';
const FORBIDDEN_GACHA_CURRENCIES = new Set(['gold', 'token', 'tokens', 'crystal', 'crystals', 'emblem', 'balance', 'account_balance']);
const ALLOWED_GACHA_DRAW_TYPES = new Set(['coin', 'ticket']);
const DEFAULT_NORMAL_ENEMY_IDS = new Set(['enemy382', 'enemy383', 'enemy384', 'enemy385', 'enemy386', '382', '383', '384', '385', '386']);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ts = () => '[' + new Date().toTimeString().slice(0, 8) + '] ';
const line = msg => console.log(ts() + msg);

function formatTime(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(value / 60);
    const secs = value % 60;
    return minutes > 0 ? `${minutes}m ${secs}s` : `${secs}s`;
}

function loadConfig(file = CONFIG_FILE) {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    config.battle = config.battle || {};
    config.battle.tiers = Array.isArray(config.battle.tiers) ? config.battle.tiers : [];
    config.minigame = config.minigame || {};
    config.gacha = config.gacha || {};
    return config;
}

function isConfigured(action) {
    return Boolean(action && typeof action.service === 'string' && action.service.trim() && Array.isArray(action.params));
}

function renderParam(value, context) {
    if (Array.isArray(value)) return value.map(item => renderParam(item, context));
    if (typeof value !== 'string') return value;
    const numeric = value.match(/^\{#([a-zA-Z0-9_]+)\}$/);
    if (numeric) {
        const raw = context[numeric[1]];
        return raw === undefined || raw === null || raw === '' ? 0 : Number(raw);
    }
    return value.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => (context[key] === undefined || context[key] === null ? '' : String(context[key])));
}

function assertSafeGachaConfig(gachaCfg) {
    if (!gachaCfg || typeof gachaCfg !== 'object') {
        throw new Error('Konfigurasi gacha Christmas tidak ditemukan.');
    }
    const drawType = String(gachaCfg.drawType || 'coin').trim().toLowerCase();
    if (FORBIDDEN_GACHA_CURRENCIES.has(drawType) || !ALLOWED_GACHA_DRAW_TYPES.has(drawType)) {
        throw new Error(`Gacha Christmas menolak tipe currency "${gachaCfg.drawType || drawType}". Hanya coin/ticket event yang diizinkan.`);
    }
    if (gachaCfg.draw && typeof gachaCfg.draw.service === 'string') {
        if (/buy|token|purchase|payment/i.test(gachaCfg.draw.service)) {
            throw new Error(`Service gacha terlarang terdeteksi: ${gachaCfg.draw.service}`);
        }
    }
    const rawParams = (gachaCfg.draw && Array.isArray(gachaCfg.draw.params)) ? gachaCfg.draw.params : [];
    for (const p of rawParams) {
        if (typeof p === 'string' && FORBIDDEN_GACHA_CURRENCIES.has(p.trim().toLowerCase())) {
            throw new Error(`Parameter gacha Christmas mengandung currency terlarang "${p}".`);
        }
    }
}

function assertSafeRenderedGachaParams(renderedParams) {
    const currencyArg = renderedParams && renderedParams.length > 1 ? String(renderedParams[1] || '').trim().toLowerCase() : '';
    if (currencyArg && (FORBIDDEN_GACHA_CURRENCIES.has(currencyArg) || !ALLOWED_GACHA_DRAW_TYPES.has(currencyArg))) {
        throw new Error(`Draw gacha Christmas dibatalkan: parameter currency "${renderedParams[1]}" bukan coin/ticket event.`);
    }
}

function assertNotNormalTier(tier, config = {}) {
    if (!tier || typeof tier !== 'object') {
        throw new Error('Tier battle Christmas tidak valid.');
    }
    const key = String(tier.key || '').trim().toLowerCase();
    if (key === 'normal' || /normal/i.test(key)) {
        throw new Error('Tier Normal dilarang dijalankan pada Christmas Event.');
    }
    const forbidden = new Set([
        ...DEFAULT_NORMAL_ENEMY_IDS,
        ...(((config.battle && Array.isArray(config.battle.forbiddenNormalEnemyIds)) ? config.battle.forbiddenNormalEnemyIds : []).map(x => String(x).toLowerCase()))
    ]);
    for (const candidate of [tier.id, tier.startEnemyId, tier.bossId]) {
        if (candidate && forbidden.has(String(candidate).trim().toLowerCase())) {
            throw new Error(`ID musuh tier Normal (${candidate}) dilarang dijalankan pada Christmas Event.`);
        }
    }
}

function assertConfigured(config, mode) {
    if (!config || config.configured === false) {
        throw new Error(`Protokol Christmas 2026 belum diisi. Capture AMF lalu lengkapi ${path.basename(CONFIG_FILE)}.`);
    }
    const statusAction = config.battleStatus || config.status;
    const required = [];
    if (mode === 'status' || mode === 'battle' || mode === 'full') required.push(statusAction);
    if (mode === 'battle' || mode === 'full') required.push(config.battle);
    if (mode === 'minigame' || mode === 'full') {
        required.push(config.minigame.status || config.miniGameStatus, config.minigame.start, config.minigame.finish);
    }
    if (mode === 'gacha' || mode === 'full') {
        required.push(config.gacha.status, config.gacha.draw);
        assertSafeGachaConfig(config.gacha);
    }
    if (required.some(action => !isConfigured(action))) {
        throw new Error('Config Christmas belum lengkap untuk mode ' + mode + '.');
    }
    if (mode === 'battle' || mode === 'full') {
        const usableTiers = (config.battle.tiers || []).filter(t => t && String(t.key || '').toLowerCase() !== 'normal');
        const mystery = usableTiers.find(t => t.key === 'mystery');
        const hard = usableTiers.find(t => t.key === 'hard');
        if (!mystery || !mystery.id || !hard || !hard.id) {
            throw new Error('ID Mystery dan Hard belum diisi pada christmas_event_config.json.');
        }
    }
}

async function callAction(action, context, amfFn = c.amf) {
    if (!isConfigured(action)) throw new Error('Action AMF Christmas belum dikonfigurasi.');
    const rendered = action.params.map(value => renderParam(value, context));
    return amfFn(action.service, rendered);
}

function findNumber(value, keys) {
    if (!value || typeof value !== 'object') return null;
    for (const key of (keys || [])) {
        if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined && value[key] !== null && value[key] !== '' && Number.isFinite(Number(value[key]))) {
            return Number(value[key]);
        }
    }
    for (const child of Object.values(value)) {
        if (child && typeof child === 'object') {
            const found = findNumber(child, keys);
            if (found !== null) return found;
        }
    }
    return null;
}

function parseMaterialCounts(raw) {
    const mat = {};
    if (!raw) return mat;
    if (typeof raw === 'string') {
        for (const part of raw.split(',')) {
            const [rawKey, rawVal] = part.trim().split(':');
            if (!rawKey) continue;
            const cleanId = rawKey.replace(/^item_?/i, '');
            if (/^\d+$/.test(cleanId)) {
                mat[cleanId] = (mat[cleanId] || 0) + (Number(rawVal) || 0);
            }
        }
        return mat;
    }
    if (typeof raw === 'object') {
        return normalizeMaterials(raw);
    }
    return mat;
}

function normalizeMaterials(raw) {
    const result = {};
    const visit = value => {
        if (!value) return;
        if (typeof value === 'string') {
            for (const [kId, cnt] of Object.entries(parseMaterialCounts(value))) {
                result[kId] = (result[kId] || 0) + cnt;
            }
            return;
        }
        if (Array.isArray(value)) {
            value.forEach(visit);
            return;
        }
        if (typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            const item = key.match(/^(?:item_?)?(\d+)$/i);
            if (item && child !== null && child !== '' && typeof child !== 'object' && Number.isFinite(Number(child))) {
                result[item[1]] = Number(child);
            } else {
                visit(child);
            }
        }
    };
    visit(raw);
    return result;
}

function parseStatus(raw) {
    const src = (raw && typeof raw === 'object' && raw.result && typeof raw.result === 'object') ? raw.result : (raw || {});
    const areaRaw = Array.isArray(src.area) ? src.area : (Array.isArray(raw && raw.area) ? raw.area : null);
    const areas = areaRaw ? areaRaw.map(n => Number(n)).filter(n => Number.isFinite(n) && n >= 1) : [];
    const materialsObj = (raw && (raw.materials || raw.material || raw.character_material)) || (src && (src.materials || src.material)) || {};
    return {
        heart: findNumber(raw, ['remain_heart', 'remaining_heart', 'heart', 'heart_remain']),
        heartMax: findNumber(raw, ['heart_max', 'max_heart']),
        ammo: findNumber(raw, ['remain_ammo', 'remaining_ammo', 'ammo', 'ammo_remain', 'remain_bullet', 'remain_stocking']),
        stocking: findNumber(raw, ['remain_stocking', 'remain_ammo', 'remaining_ammo', 'ammo', 'remain_heart', 'remaining_heart']),
        keyNumber: findNumber(raw, ['key_number', 'mystery_key', 'secret_key']),
        refillRemain: findNumber(raw, ['heart_refill_remain', 'refill_remain', 'remain_time', 'cooldown']),
        areas,
        materials: typeof materialsObj === 'string' ? parseMaterialCounts(materialsObj) : materialsObj
    };
}

function tierRequirement(tier, rawStatus) {
    if (!tier || typeof tier !== 'object') return { known: false, met: false };
    const minRequired = tier.requirement && typeof tier.requirement === 'object'
        ? Math.max(1, ...Object.values(tier.requirement).map(v => Number(v) || 1))
        : 1;

    for (const key of (tier.requirementKeys || [])) {
        const value = findNumber(rawStatus, [key]);
        if (value !== null) {
            return { known: true, met: value >= minRequired, value };
        }
    }
    if (tier.requirement && typeof tier.requirement === 'object') {
        const materials = normalizeMaterials(rawStatus);
        const entries = Object.entries(tier.requirement);
        if (entries.length > 0) {
            const met = entries.every(([id, count]) => (materials[String(id).replace(/^item_?/i, '')] || 0) >= Number(count));
            return { known: true, met, materials };
        }
    }
    return { known: false, met: false };
}

function resolveHardTierForArea(hardTier, rawStatus) {
    if (!hardTier) return null;
    const areasMap = hardTier.areas && typeof hardTier.areas === 'object' ? hardTier.areas : null;
    if (!areasMap) return { ...hardTier };

    const parsed = parseStatus(rawStatus);
    const activeAreas = parsed.areas && parsed.areas.length ? parsed.areas : [1];
    for (const areaId of activeAreas) {
        const areaSpec = areasMap[String(areaId)];
        if (areaSpec && areaSpec.id) {
            return {
                ...hardTier,
                ...areaSpec,
                key: 'hard',
                areaId
            };
        }
    }
    return { ...hardTier, key: 'hard' };
}

function chooseBattleTier(config, rawStatus, forcedTier = '') {
    const tiers = ((config && config.battle && config.battle.tiers) || []).filter(tier => tier && String(tier.key || '').toLowerCase() !== 'normal');
    const normForced = String(forcedTier || '').trim().toLowerCase();
    if (normForced === 'normal') return null;

    const mystery = tiers.find(tier => tier.key === 'mystery') || null;
    const hardRaw = tiers.find(tier => tier.key === 'hard') || null;
    const hard = resolveHardTierForArea(hardRaw, rawStatus);

    if (normForced && normForced !== 'auto') {
        if (normForced === 'mystery') return mystery ? { ...mystery } : null;
        if (normForced === 'hard') return hard;
        const picked = tiers.find(tier => tier.key === normForced);
        return picked ? { ...picked } : null;
    }

    if (mystery && tierRequirement(mystery, rawStatus).met) {
        return { ...mystery };
    }
    return hard || null;
}

function errorText(response) {
    if (!response) return 'Response kosong / timeout';
    if (response.netError) return String(response.netError);
    if (response.parseError) return 'Parse AMF error: ' + String(response.parseError);
    const body = response.body || {};
    if (response.fault || body.faultString) {
        return String(body.faultString || body.faultCode || 'AMF Fault');
    }
    if (body.error !== undefined && body.error !== null && body.error !== '') return String(body.error);
    if (body.message !== undefined && body.message !== null && body.message !== '') return String(body.message);
    if (typeof body.result === 'string' && body.result.trim()) return body.result.trim();
    return 'Response event tidak valid';
}

function isOutOfHeartError(message) {
    const msg = String(message || '');
    return /(not enough|insufficient|no|out of|habis).*(heart|energy|stamina|stocking|ammo|bullet)|(heart|energy|stamina|stocking).*(not enough|empty|habis)/i.test(msg);
}

function isMissingDropError(message) {
    const msg = String(message || '').trim();
    if (!msg) return false;
    if (isOutOfHeartError(msg)) return false;
    if (/inventory.*full|not enough.*(token|gold|crystal|space|inventory)/i.test(msg)) return false;
    return /(key of limbo|key_number|secret.?key|item_?861|(?:not enough|insufficient|missing|lack|kurang|belum cukup).*(?:item|material|drop|key|ticket|badge|essence|requirement)|(?:require(?:ment)?|need|butuh|syarat).*(?:key|item|material|drop|limbo))/i.test(msg);
}

function isBattleLoseResponse(body) {
    if (!body || typeof body !== 'object') return false;
    const res = (body.result && typeof body.result === 'object') ? body.result : null;
    if (body.win === 0 || body.win === false || (res && (res.win === 0 || res.win === false))) return true;
    if (String(body.battle_result || '').toLowerCase() === 'lose') return true;
    const msg = String(body.error || body.message || '');
    return /\b(lose|lost|defeat|kalah|mission fail)\b/i.test(msg);
}

const { resolveIdName } = require('./lib/ns_item_resolver.js');

function parseRewardItemEntry(rawEntry, names = {}) {
    const raw = String(rawEntry || '').trim();
    if (!raw) return null;
    if (/^(xp|gold|petxp)_?\d+$/i.test(raw)) return null;

    const m = raw.match(/^(item|skill|wpn|back|set|hair|pet|acc)_?(\d+)(?:_(\d+))?$/i);
    if (!m) return { id: raw, qty: 1, label: names[raw] || resolveIdName(raw, names) || raw };
    const prefix = m[1].toLowerCase();
    const num = m[2];
    const normId = `${prefix}${num}`;
    const underId = `${prefix}_${num}`;
    const qty = m[3] ? Math.max(1, Number(m[3]) || 1) : 1;
    const baseName = names[normId] || names[underId] || resolveIdName(normId, names);
    const label = qty > 1 ? `${baseName} x${qty}` : baseName;
    return { id: normId, qty, label };
}

function summarizeBattleReward(body, config = {}) {
    const names = { ...(config.materialNames || {}), ...((config.gacha && config.gacha.itemNames) || {}) };
    const rewards = Array.isArray(body && body.reward) ? body.reward : [];
    const rewardGet = Array.isArray(body && body.reward_get) ? body.reward_get : rewards;
    let xp = 0;
    let gold = 0;
    const items = [];
    const itemCounts = {};

    for (const entry of rewards) {
        const s = String(entry || '');
        if (s.startsWith('xp_')) xp += parseInt(s.slice(3), 10) || 0;
        else if (s.startsWith('gold_')) gold += parseInt(s.slice(5), 10) || 0;
    }
    for (const entry of rewardGet) {
        const parsed = parseRewardItemEntry(entry, names);
        if (parsed) {
            items.push(parsed.label);
            itemCounts[parsed.id] = (itemCounts[parsed.id] || 0) + parsed.qty;
        }
    }
    return { xp, gold, items, itemCounts, rawReward: rewards, rewardGet };
}

function parseGachaRewardItems(body, config = {}) {
    if (!body || typeof body !== 'object') return [];
    const names = { ...(config.materialNames || {}), ...((config.gacha && config.gacha.itemNames) || {}) };
    const sources = [];
    if (Array.isArray(body.reward_get) && body.reward_get.length) {
        sources.push(...body.reward_get);
        if (Array.isArray(body.reward)) {
            for (const r of body.reward) {
                if (/^(token|gold|xp)_?\d+$/i.test(String(r))) sources.push(r);
            }
        }
    } else if (Array.isArray(body.reward) && body.reward.length) {
        sources.push(...body.reward);
    } else if (body.update_inventory && Array.isArray(body.update_inventory.add_item_id)) {
        sources.push(...body.update_inventory.add_item_id);
    }

    const labels = [];
    const seen = new Set();
    for (const raw of sources) {
        const s = String(raw || '').trim();
        if (!s) continue;
        const curMatch = s.match(/^(token|gold|xp)_?(\d+)$/i);
        if (curMatch) {
            const kind = curMatch[1].toLowerCase();
            const amt = Number(curMatch[2]) || 0;
            const unit = kind === 'xp' ? 'XP' : (kind === 'gold' ? 'Gold' : 'Token');
            const key = `${kind}:${amt}`;
            if (!seen.has(key)) {
                seen.add(key);
                labels.push(`${amt.toLocaleString('id-ID')} ${unit}`);
            }
            continue;
        }
        const parsed = parseRewardItemEntry(s, names);
        if (parsed) {
            const key = `${parsed.id}:${parsed.qty}:${labels.length}`;
            if (!seen.has(key)) {
                seen.add(key);
                const cleanName = names[parsed.id]
                    ? (parsed.qty > 1 ? `${names[parsed.id]} x${parsed.qty}` : names[parsed.id])
                    : (parsed.qty > 1 ? `${parsed.id} x${parsed.qty}` : parsed.id);
                labels.push(cleanName);
            }
        }
    }
    return labels;
}

function summarizeLabels(labels = []) {
    const counts = {};
    for (const label of labels) {
        const m = String(label).match(/^(.*)\s+x(\d+)$/);
        if (m) counts[m[1]] = (counts[m[1]] || 0) + (Number(m[2]) || 1);
        else if (label) counts[label] = (counts[label] || 0) + 1;
    }
    return counts;
}

async function getContext(user, pass, slotOrId, options = {}) {
    if (!user || !pass) throw new Error('Butuh NS_USER dan NS_PASS.');
    const session = await c.login(user, pass);
    if (!session.ok) throw new Error(session.message || 'Login gagal.');

    const charsResponse = await c.amf('CharacterDAO.getCharactersList', [session.sessionKey]);
    const chars = charsResponse && charsResponse.body && Array.isArray(charsResponse.body.result) ? charsResponse.body.result : [];
    const selected = c.getSelectedChar(chars, slotOrId);
    if (!selected) throw new Error('Karakter tidak ditemukan.');

    const charId = String(selected[0]);
    const charName = String(selected[1] || '');
    const level = Number(selected[2]) || 1;
    const context = {
        sessionKey: session.sessionKey,
        token: session.token || '',
        playerId: String(session.playerId || ''),
        username: String(session.username || user),
        accountType: Number(session.accountType) || 1,
        isEmblem: Boolean(session.isEmblem || Number(session.accountType) === 2),
        charId,
        charName,
        level,
        slotOrId,
        gk: '',
        ivg: '',
        ivn: '',
        materialsInitial: {}
    };

    if (options.loadCharacterData === false) return context;

    const chRes = await c.getCharacterByIdWithWait(session, charId, {
        maxWaitMs: 45000,
        credentials: { user, pass },
        onCooldown: sec => line(`  [Cooldown] Menunggu ${sec}s sebelum memilih karakter ${charName}...`)
    });
    if (!chRes.ok || !chRes.result || !chRes.gk) {
        throw new Error('Gagal membaca data karakter: ' + (chRes.error || 'cooldown'));
    }
    if (chRes.session && chRes.session.sessionKey) {
        context.sessionKey = chRes.session.sessionKey;
        context.token = chRes.session.token || context.token;
        if (chRes.session.playerId !== undefined) context.playerId = String(chRes.session.playerId);
        if (chRes.session.username) context.username = String(chRes.session.username);
    }
    context.gk = String(chRes.gk);
    context.level = Number(chRes.result.character_level) || level;
    context.materialsInitial = {
        ...parseMaterialCounts(chRes.result.character_item),
        ...parseMaterialCounts(chRes.result.character_essence),
        ...parseMaterialCounts(chRes.result.character_material)
    };

    const exRes = await c.getExtraDataWithRetry(context.sessionKey, charId, context.token, context.gk, 3);
    if (exRes.ok && exRes.result && exRes.result.z9t) {
        context.ivg = String(exRes.result.z9t);
    }
    return context;
}

function buildContextFromShared(shared, user, slot) {
    if (!shared || !shared.s || !shared.charId || !shared.st) return null;
    const rawChar = shared.st.raw || {};
    const mats = {
        ...parseMaterialCounts(rawChar.character_item),
        ...parseMaterialCounts(rawChar.character_essence),
        ...parseMaterialCounts(rawChar.character_material)
    };
    const accType = Number(shared.s.accountType) || 1;
    return {
        sessionKey: shared.s.sessionKey,
        token: shared.s.token || '',
        playerId: shared.s.playerId !== undefined ? String(shared.s.playerId) : '',
        username: String(shared.s.username || user || ''),
        accountType: accType,
        isEmblem: Boolean(shared.s.isEmblem || accType === 2),
        charId: String(shared.charId),
        charName: String((shared.row && shared.row[1]) || rawChar.character_name || 'Ninja'),
        level: Number(shared.st.level || rawChar.character_level) || 1,
        slotOrId: slot,
        gk: String(shared.st.gk || ''),
        ivg: shared.ex && shared.ex.z9t ? String(shared.ex.z9t) : '',
        ivn: '',
        materialsInitial: mats
    };
}

async function getBattleStatus(context, config = loadConfig(), options = {}) {
    const amfFn = options.amfCall || c.amf;
    const action = config.battleStatus || config.status;
    const response = await callAction(action, context, amfFn);
    if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
        throw new Error('Status Battle Christmas gagal: ' + errorText(response));
    }
    const body = response.body;
    if (body.z9f != null) context.ivn = String(body.z9f);
    const rawResult = body.result && typeof body.result === 'object' ? body.result : body;
    const mergedRaw = (context && context.materialsInitial && Object.keys(context.materialsInitial).length && !rawResult.material && !rawResult.materials)
        ? { ...rawResult, materials: context.materialsInitial }
        : rawResult;
    const parsed = parseStatus(mergedRaw);
    const defaultMax = context && context.isEmblem
        ? Number((config.quota && config.quota.heartMaxEmblem) || 8)
        : Number((config.quota && config.quota.heartMaxFree) || 5);
    return {
        raw: mergedRaw,
        heart: parsed.heart !== null ? parsed.heart : 0,
        heartMax: parsed.heartMax !== null ? parsed.heartMax : defaultMax,
        keyNumber: parsed.keyNumber !== null ? parsed.keyNumber : (Number(context && context.materialsInitial && context.materialsInitial['861']) || 0),
        refillRemain: parsed.refillRemain !== null ? parsed.refillRemain : 0,
        areas: parsed.areas.length ? parsed.areas : [1],
        materials: parsed.materials,
        z9f: body.z9f != null ? String(body.z9f) : ''
    };
}

async function getMiniGameStatus(context, config = loadConfig(), options = {}) {
    const amfFn = options.amfCall || c.amf;
    const action = (config.minigame && config.minigame.status) || config.miniGameStatus;
    const response = await callAction(action, context, amfFn);
    if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
        throw new Error('Status Mini-game Christmas gagal: ' + errorText(response));
    }
    const rawResult = (response.body.result && typeof response.body.result === 'object') ? response.body.result : response.body;
    const quotaKeys = (config.minigame && Array.isArray(config.minigame.quotaKeys) && config.minigame.quotaKeys.length)
        ? config.minigame.quotaKeys
        : ['remain_heart', 'remaining_heart', 'remain_stocking', 'remain_ammo', 'ammo'];
    const quota = findNumber(rawResult, quotaKeys);
    const maxVal = findNumber(rawResult, ['heart_max', 'max_heart', 'stocking_max']);
    const refill = findNumber(rawResult, ['heart_refill_remain', 'refill_remain', 'remain_time', 'cooldown']);
    const defaultMax = context && context.isEmblem
        ? Number((config.quota && config.quota.miniGameMaxEmblem) || 8)
        : Number((config.quota && config.quota.miniGameMaxFree) || 5);
    const remain = quota !== null ? quota : 0;
    return {
        raw: rawResult,
        stocking: remain,
        ammo: remain,
        stockingMax: maxVal !== null ? maxVal : defaultMax,
        refillRemain: refill !== null ? refill : 0
    };
}

function getEventGachaCurrency(raw, gachaCfg = {}, context = null) {
    const configuredKeys = Array.isArray(gachaCfg.currencyKeys) && gachaCfg.currencyKeys.length
        ? gachaCfg.currencyKeys
        : ['gacha_coin', 'xmas_coin', 'christmas_coin', 'remain_coin', 'remaining_coin', 'coin', 'coins', 'ticket', 'tickets'];
    const safeKeys = configuredKeys.filter(kName => !FORBIDDEN_GACHA_CURRENCIES.has(String(kName || '').trim().toLowerCase()));
    const found = findNumber(raw, safeKeys);
    if (found !== null) return Math.max(0, found);
    const coinItem = String(gachaCfg.coinItem || 'item859').replace(/^item_?/i, '');
    if (context && context.materialsInitial && context.materialsInitial[coinItem] !== undefined) {
        return Math.max(0, Number(context.materialsInitial[coinItem]) || 0);
    }
    return 0;
}

async function getGachaStatus(context, config = loadConfig(), options = {}) {
    assertSafeGachaConfig(config.gacha);
    const amfFn = options.amfCall || c.amf;
    const response = await callAction(config.gacha.status, context, amfFn);
    if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
        throw new Error('Status Gacha Christmas gagal: ' + errorText(response));
    }
    const raw = response.body;
    const coins = getEventGachaCurrency(raw, config.gacha, context);
    const coinsPerDraw = Math.max(1, Number(config.gacha.coinsPerDraw) || 5);
    return {
        raw,
        coins,
        coinsPerDraw,
        availableDraws: Math.floor(coins / coinsPerDraw)
    };
}

async function getStatus(context, config = loadConfig(), options = {}) {
    const battle = await getBattleStatus(context, config, options);
    let miniGame = null;
    let gacha = null;
    if (isConfigured((config.minigame && config.minigame.status) || config.miniGameStatus)) {
        miniGame = await getMiniGameStatus(context, config, options);
    }
    if (config.gacha && isConfigured(config.gacha.status)) {
        gacha = await getGachaStatus(context, config, options);
    }
    return {
        raw: battle.raw,
        heart: battle.heart,
        heartMax: battle.heartMax,
        keyNumber: battle.keyNumber,
        areas: battle.areas,
        refillRemain: battle.refillRemain,
        ammo: miniGame ? miniGame.ammo : battle.raw.remain_ammo ?? null,
        stocking: miniGame ? miniGame.stocking : null,
        stockingMax: miniGame ? miniGame.stockingMax : null,
        miniGameRefillRemain: miniGame ? miniGame.refillRemain : 0,
        gachaCoins: gacha ? gacha.coins : 0,
        coinsPerDraw: gacha ? gacha.coinsPerDraw : (Number(config.gacha && config.gacha.coinsPerDraw) || 5),
        availableDraws: gacha ? gacha.availableDraws : 0,
        materials: battle.materials,
        battle,
        miniGame,
        gacha
    };
}

async function executeBattle(context, tier, config = loadConfig(), options = {}) {
    assertNotNormalTier(tier, config);
    const amfFn = options.amfCall || c.amf;
    const sleepFn = options.sleep || sleep;
    const battleCfg = config.battle || {};
    const maxRetries = Math.max(1, Number(options.maxRetries ?? battleCfg.maxRetries) || 3);
    const retryDelayMs = options.retryDelayMs !== undefined ? Number(options.retryDelayMs) : (Number(battleCfg.retryDelayMs) || 1200);
    const fastDelayMs = options.fastDelayMs !== undefined ? Number(options.fastDelayMs) : (Number(battleCfg.fastDelayMs) || 0);

    const bossId = String(tier.bossId || tier.id);
    const startEnemyId = String(tier.startEnemyId || bossId.replace(/enemy/g, ''));
    const startHash = c.getHash(context.sessionKey || '', startEnemyId);
    const hasRewardStep = Boolean(battleCfg.rewardService && String(battleCfg.rewardService).trim());

    let startSucceeded = false;
    let startBattleId = '1';
    let sisaHeart = null;
    let lastError = '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (!startSucceeded) {
            const startCtx = {
                ...context,
                enemyId: tier.id,
                tierId: tier.id,
                tierKey: tier.key,
                bossId,
                startEnemyId,
                startHash,
                enemyHash: startHash
            };
            const startRes = await callAction(battleCfg, startCtx, amfFn);
            const sBody = (startRes && startRes.body) || {};
            if (sBody.z9f != null) context.ivn = String(sBody.z9f);

            if (startRes && !startRes.fault && !startRes.netError && !startRes.parseError && Number(sBody.status) === 1 && !isBattleLoseResponse(sBody)) {
                startSucceeded = true;
                startBattleId = String(sBody.startBattleId || sBody.start_battle_id || (typeof sBody.result === 'number' || typeof sBody.result === 'string' ? sBody.result : '1') || '1');
                if (sBody.remain_heart !== undefined) sisaHeart = Number(sBody.remain_heart);
                if (!hasRewardStep) {
                    const summary = summarizeBattleReward(sBody, config);
                    return {
                        ok: true,
                        tier: tier.key,
                        enemyId: bossId,
                        enemyName: tier.name || tier.key,
                        sisaHeart,
                        attempts: attempt,
                        ...summary,
                        body: sBody
                    };
                }
                if (fastDelayMs > 0) await sleepFn(fastDelayMs);
            } else {
                lastError = isBattleLoseResponse(sBody) ? (String(sBody.error || sBody.message || 'Battle kalah')) : errorText(startRes);
                if (isMissingDropError(lastError)) {
                    return { ok: false, missingDrop: true, error: lastError, attempts: attempt };
                }
                if (isOutOfHeartError(lastError)) {
                    return { ok: false, outOfHeart: true, error: lastError, attempts: attempt };
                }
                if (attempt < maxRetries) {
                    if (retryDelayMs > 0) await sleepFn(retryDelayMs);
                    continue;
                }
                return { ok: false, safeStop: true, error: lastError, attempts: maxRetries };
            }
        }

        const battleVer = '1';
        const battleJson = JSON_EMPTY;
        const battleMethod = String(battleCfg.eventBattleMethod || 'token');
        const bossSig = c.getHash(context.sessionKey || '', `${bossId}|0|${battleMethod},0`);
        const battleHash = c.getHash(context.sessionKey || '', battleVer + startBattleId + battleJson);
        const brCode = k.br(`${bossId}~0~${startBattleId}`);
        const zrbCode = context.ivn ? k.zrb(String(context.ivg || ''), String(context.ivn)) : '';

        const rewardAction = Array.isArray(battleCfg.rewardParams)
            ? { service: battleCfg.rewardService, params: battleCfg.rewardParams }
            : {
                service: battleCfg.rewardService,
                params: [
                    '{sessionKey}', '{bossSig}', '{bossId}', 0, ['{battleMethod}', 0], '',
                    '{battleVer}', '{startBattleId}', '{battleJson}', '{battleHash}', '{brCode}', '{zrbCode}'
                ]
            };

        const rwRes = await callAction(rewardAction, {
            ...context,
            bossSig,
            bossId,
            battleMethod,
            battleVer,
            startBattleId,
            battleJson,
            battleHash,
            brCode,
            zrbCode
        }, amfFn);
        const rBody = (rwRes && rwRes.body) || {};
        if (rBody.z9f != null) context.ivn = String(rBody.z9f);

        if (rwRes && !rwRes.fault && !rwRes.netError && !rwRes.parseError && Number(rBody.status) === 1 && !isBattleLoseResponse(rBody)) {
            const summary = summarizeBattleReward(rBody, config);
            return {
                ok: true,
                tier: tier.key,
                enemyId: bossId,
                enemyName: tier.name || tier.key,
                sisaHeart,
                attempts: attempt,
                ...summary,
                body: rBody
            };
        }

        lastError = isBattleLoseResponse(rBody) ? String(rBody.error || rBody.message || 'Battle kalah') : errorText(rwRes);
        if (attempt < maxRetries && retryDelayMs > 0) {
            await sleepFn(retryDelayMs);
        }
    }

    return { ok: false, safeStop: true, error: lastError || 'Battle gagal setelah 3 percobaan', attempts: maxRetries };
}

async function runBattle(context, config = loadConfig(), options = {}) {
    assertConfigured(config, 'battle');
    const sleepFn = options.sleep || sleep;
    const quiet = Boolean(options.quiet);
    const interDelayMs = options.interDelayMs !== undefined ? Number(options.interDelayMs) : (Number(config.battle && config.battle.interDelayMs) || 0);
    const maxBattles = options.maxBattles == null ? Infinity : Math.max(0, Number(options.maxBattles));
    const rawForced = String(options.tier || '').trim().toLowerCase();
    if (rawForced === 'normal') {
        throw new Error('Tier Normal tidak diizinkan pada mode apa pun.');
    }
    const forcedTier = rawForced === 'auto' ? '' : rawForced;

    let status = await getBattleStatus(context, config, options);
    if (!quiet) {
        line(`Battle Status Awal: ${status.heart}/${status.heartMax} Heart | Key of Limbo: ${status.keyNumber} | Area: [${status.areas.join(',')}] (Refill: ${formatTime(status.refillRemain)})`);
    }

    const results = [];
    let battlesWon = 0;
    let totalXp = 0;
    let totalGold = 0;
    let stoppedSafely = false;
    let stopReason = '';
    const maxIterations = Number.isFinite(maxBattles) ? Math.max(1, maxBattles * 2 + 2) : 200;
    let guard = 0;

    while ((status.heart || 0) > 0 && battlesWon < maxBattles && guard < maxIterations) {
        guard++;
        if (forcedTier === 'mystery') {
            const mysteryTier = chooseBattleTier(config, status.raw, 'mystery');
            if (!mysteryTier) break;
            const req = tierRequirement(mysteryTier, status.raw);
            if (req.known && !req.met) {
                stopReason = 'Key of Limbo / syarat item Mystery belum cukup (mode Mystery Only)';
                if (!quiet) line(`  [Mystery Only] ${stopReason}.`);
                break;
            }
        }

        const tier = chooseBattleTier(config, status.raw, forcedTier);
        if (!tier) break;
        assertNotNormalTier(tier, config);

        const result = await executeBattle(context, tier, config, options);
        results.push({ tier: tier.key, ...result });

        if (!result.ok) {
            if (result.outOfHeart) {
                if (!quiet) line(`  [Battle] Heart habis menurut server: ${result.error}`);
                break;
            }
            if (tier.key === 'mystery' && result.missingDrop && !forcedTier) {
                if (!quiet) {
                    line(`  [Fallback] Mystery ditolak server karena syarat item (${result.error}) -> langsung lanjut Hard!`);
                }
                const hard = chooseBattleTier(config, status.raw, 'hard');
                if (!hard) break;
                assertNotNormalTier(hard, config);
                const hardResult = await executeBattle(context, hard, config, options);
                results.push({ tier: hard.key, fallbackFrom: 'mystery', ...hardResult });
                if (!hardResult.ok) {
                    if (!hardResult.outOfHeart) {
                        stoppedSafely = true;
                        stopReason = `Hard gagal setelah ${hardResult.attempts}x retry: ${hardResult.error}`;
                        if (!quiet) line(`  [STOP AMAN] ${stopReason}`);
                    }
                    break;
                }
                battlesWon++;
                totalXp += hardResult.xp || 0;
                totalGold += hardResult.gold || 0;
                if (!quiet) {
                    const itemsTxt = hardResult.items && hardResult.items.length ? hardResult.items.join(', ') : '-';
                    line(`  [Battle #${battlesWon}] ${hard.name || 'Hard'} (${hard.bossId || hard.id}) OK [Fallback] | Drop: ${itemsTxt} | +${(hardResult.xp || 0).toLocaleString('id-ID')} XP, +${(hardResult.gold || 0).toLocaleString('id-ID')} Gold`);
                }
            } else if (tier.key === 'mystery' && result.missingDrop && forcedTier === 'mystery') {
                stopReason = `Mystery ditolak server karena syarat item: ${result.error}`;
                if (!quiet) line(`  [Mystery Only] ${stopReason}`);
                break;
            } else {
                stoppedSafely = true;
                stopReason = `${tier.key.toUpperCase()} gagal setelah ${result.attempts}x retry: ${result.error}`;
                if (!quiet) line(`  [STOP AMAN] Battle dihentikan (${stopReason})`);
                break;
            }
        } else {
            battlesWon++;
            totalXp += result.xp || 0;
            totalGold += result.gold || 0;
            if (!quiet) {
                const itemsTxt = result.items && result.items.length ? result.items.join(', ') : '-';
                line(`  [Battle #${battlesWon}] [${tier.key.toUpperCase()}] ${tier.name || tier.key} (${tier.bossId || tier.id}) OK | Drop: ${itemsTxt} | +${(result.xp || 0).toLocaleString('id-ID')} XP, +${(result.gold || 0).toLocaleString('id-ID')} Gold`);
            }
        }

        if (battlesWon < maxBattles && interDelayMs > 0) {
            await sleepFn(interDelayMs);
        }
        status = await getBattleStatus(context, config, options);
    }

    const finalStatus = await getBattleStatus(context, config, options);
    return {
        battles: battlesWon,
        totalXp,
        totalGold,
        stoppedSafely,
        stopReason,
        results,
        status: finalStatus
    };
}

async function callActionWithRetry(action, context, maxRetries, retryDelayMs, amfFn, sleepFn) {
    let lastRes = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        lastRes = await callAction(action, context, amfFn);
        const body = (lastRes && lastRes.body) || {};
        if (lastRes && !lastRes.fault && !lastRes.netError && !lastRes.parseError && Number(body.status) === 1) {
            return { ok: true, response: lastRes, body, attempts: attempt };
        }
        const err = errorText(lastRes);
        if (isOutOfHeartError(err)) {
            return { ok: false, empty: true, error: err, response: lastRes, body, attempts: attempt };
        }
        if (attempt < maxRetries && retryDelayMs > 0) {
            await sleepFn(retryDelayMs);
        }
    }
    return { ok: false, empty: false, error: errorText(lastRes), response: lastRes, body: (lastRes && lastRes.body) || {}, attempts: maxRetries };
}

async function runMiniGame(context, config = loadConfig(), options = {}) {
    assertConfigured(config, 'minigame');
    const amfFn = options.amfCall || c.amf;
    const sleepFn = options.sleep || sleep;
    const quiet = Boolean(options.quiet);
    const miniCfg = config.minigame || {};
    const maxRuns = (options.maxRuns ?? options.maxMiniGames) == null ? Infinity : Math.max(0, Number(options.maxRuns ?? options.maxMiniGames));
    const maxRetries = Math.max(1, Number(options.maxRetries ?? miniCfg.maxRetries) || 3);
    const retryDelayMs = options.retryDelayMs !== undefined ? Number(options.retryDelayMs) : (Number(miniCfg.retryDelayMs) || 1200);
    const fastDelayMs = options.fastDelayMs !== undefined ? Number(options.fastDelayMs) : (Number(miniCfg.fastDelayMs) || 0);
    const interDelayMs = options.interDelayMs !== undefined ? Number(options.interDelayMs) : (Number(miniCfg.interDelayMs) || 0);
    const resultStatus = miniCfg.resultStatus !== undefined ? Number(miniCfg.resultStatus) : 0;
    const stage = miniCfg.stage !== undefined ? String(miniCfg.stage) : '1';

    let runs = 0;
    const items = [];
    let stoppedSafely = false;
    let stopReason = '';
    const names = config.materialNames || {};

    let status = await getMiniGameStatus(context, config, options);
    if (!quiet) {
        line(`Mini-game Status Awal: ${status.stocking}/${status.stockingMax} Christmas Stocking (Refill: ${formatTime(status.refillRemain)})`);
    }

    while ((status.stocking || 0) > 0 && runs < maxRuns) {
        const startRes = await callActionWithRetry(miniCfg.start, context, maxRetries, retryDelayMs, amfFn, sleepFn);
        if (!startRes.ok) {
            if (!startRes.empty) {
                stoppedSafely = true;
                stopReason = `Start mini-game gagal: ${startRes.error}`;
                if (!quiet) line(`  [STOP AMAN] ${stopReason}`);
            }
            break;
        }

        if (fastDelayMs > 0) await sleepFn(fastDelayMs);

        const finishHash = c.getHash(context.sessionKey || '', `${resultStatus}${stage}`);
        const finishCtx = { ...context, resultStatus, stage, finishHash };
        const finRes = await callActionWithRetry(miniCfg.finish, finishCtx, maxRetries, retryDelayMs, amfFn, sleepFn);
        if (!finRes.ok) {
            stoppedSafely = true;
            stopReason = `Finish mini-game gagal: ${finRes.error}`;
            if (!quiet) line(`  [STOP AMAN] ${stopReason}`);
            break;
        }

        runs++;
        const addIds = (finRes.body && finRes.body.update_inventory && Array.isArray(finRes.body.update_inventory.add_item_id))
            ? finRes.body.update_inventory.add_item_id
            : [];
        const runDrops = [];
        for (const rawId of addIds) {
            const parsed = parseRewardItemEntry(rawId, names);
            if (parsed) {
                items.push(parsed.label);
                runDrops.push(parsed.label);
            }
        }
        if (!quiet) {
            const dropTxt = runDrops.length ? runDrops.join(', ') : '0 item';
            line(`  [Mini-game #${runs}] WIN | Drop: ${dropTxt}`);
        }

        if (runs < maxRuns && interDelayMs > 0) await sleepFn(interDelayMs);
        status = await getMiniGameStatus(context, config, options);
    }

    return { runs, minigames: runs, items, stoppedSafely, stopReason, status };
}

async function runGacha(context, config = loadConfig(), options = {}) {
    assertConfigured(config, 'gacha');
    assertSafeGachaConfig(config.gacha);

    const amfFn = options.amfCall || c.amf;
    const sleepFn = options.sleep || sleep;
    const quiet = Boolean(options.quiet);
    const gachaCfg = config.gacha;
    const maxDraws = options.maxDraws == null ? Infinity : Math.max(0, Number(options.maxDraws));
    const coinsPerDraw = Math.max(1, Number(gachaCfg.coinsPerDraw) || 5);
    const drawType = String(gachaCfg.drawType || 'coin').trim().toLowerCase();
    const serverSlot = gachaCfg.serverSlot !== undefined ? String(gachaCfg.serverSlot) : '1';
    const drawCount = Math.max(1, Number(gachaCfg.drawCount) || 1);
    const eventId = String(gachaCfg.eventId || 'christmas2014');
    const interDelayMs = options.interDelayMs !== undefined ? Number(options.interDelayMs) : (Number(gachaCfg.interDelayMs) || 0);
    const maxRetries = Math.max(1, Number(options.maxRetries ?? gachaCfg.maxRetries) || 3);
    const retryDelayMs = options.retryDelayMs !== undefined ? Number(options.retryDelayMs) : 1200;

    let gachaState = await getGachaStatus(context, config, options);
    let coins = gachaState.coins;
    const coinsInitial = coins;

    if (coins < coinsPerDraw || maxDraws <= 0) {
        if (!quiet) {
            line(`  └─ Gacha Christmas: ${coins} Christmas Gacha Coin tersedia (butuh ${coinsPerDraw} coin/draw) — dilewati.`);
        }
        return { draws: 0, coinsInitial, coinsSpent: 0, coinsRemaining: coins, coinsPerDraw, items: [], itemSummary: {} };
    }

    if (!quiet) {
        const target = Number.isFinite(maxDraws) ? Math.min(Math.floor(coins / coinsPerDraw), maxDraws) : Math.floor(coins / coinsPerDraw);
        line(`  ├─ Gacha Christmas: ${coins} Christmas Gacha Coin tersedia (${coinsPerDraw} coin/draw -> target ${target}x draw coin event)`);
    }

    let draws = 0;
    const items = [];
    let stopReason = '';

    while (draws < maxDraws && coins >= coinsPerDraw) {
        const drawHash = c.getHash(context.sessionKey || '', `${drawType}${serverSlot}${drawCount}`);
        const drawCtx = {
            ...context,
            drawType,
            serverSlot,
            drawCount,
            drawHash,
            eventId,
            username: context.username || context.charName || '',
            playerId: context.playerId || ''
        };
        const renderedParams = gachaCfg.draw.params.map(val => renderParam(val, drawCtx));
        assertSafeRenderedGachaParams(renderedParams);

        let drawRes = null;
        let ok = false;
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            drawRes = await amfFn(gachaCfg.draw.service, renderedParams);
            const dBody = (drawRes && drawRes.body) || {};
            if (drawRes && !drawRes.fault && !drawRes.netError && !drawRes.parseError && Number(dBody.status) === 1) {
                ok = true;
                break;
            }
            const err = errorText(drawRes);
            if (/not enough|insufficient|coin|ticket|inventory/i.test(err)) {
                stopReason = err;
                break;
            }
            if (attempt < maxRetries && retryDelayMs > 0) await sleepFn(retryDelayMs);
            else stopReason = err;
        }

        if (!ok) {
            if (!quiet) line(`  ├─ [STOP GACHA] Draw #${draws + 1} berhenti: ${stopReason}`);
            break;
        }

        draws++;
        const dBody = drawRes.body || {};
        const won = parseGachaRewardItems(dBody, config);
        items.push(...won);

        const safeCoinKeys = (Array.isArray(gachaCfg.currencyKeys) ? gachaCfg.currencyKeys : ['gacha_coin'])
            .filter(kName => !FORBIDDEN_GACHA_CURRENCIES.has(String(kName || '').trim().toLowerCase()));
        const reportedCoins = findNumber(dBody, safeCoinKeys);
        if (reportedCoins !== null) {
            coins = Math.max(0, reportedCoins);
        } else {
            gachaState = await getGachaStatus(context, config, options);
            coins = gachaState.coins;
        }

        if (!quiet) {
            line(`  │   [Draw #${draws}] ${won.length ? won.join(', ') : '(reward diterima)'} | Sisa Coin Event: ${coins}`);
        }

        if (draws < maxDraws && coins >= coinsPerDraw && interDelayMs > 0) {
            await sleepFn(interDelayMs);
        }
    }

    const itemSummary = summarizeLabels(items);
    const coinsSpent = Math.max(0, coinsInitial - coins);
    if (!quiet) {
        const sumText = Object.entries(itemSummary).map(([kName, n]) => (n > 1 ? `${kName} x${n}` : kName)).join(', ');
        line(`  └─ [Ringkasan Gacha Christmas] ${draws}x Draw (-${coinsSpent} coin, Sisa: ${coins}) | Hadiah: ${sumText || '-'}`);
    }
    return { draws, coinsInitial, coinsSpent, coinsRemaining: coins, coinsPerDraw, items, itemSummary, stopReason };
}

function appendReport(entry) {
    try {
        let report = [];
        if (fs.existsSync(REPORT_FILE)) {
            report = JSON.parse(fs.readFileSync(REPORT_FILE, 'utf8'));
            if (!Array.isArray(report)) report = [];
        }
        report.push(entry);
        fs.writeFileSync(REPORT_FILE, JSON.stringify(report.slice(-200), null, 2), 'utf8');
    } catch (_) { }
}

function formatSessionSummary(mode, result) {
    if (mode === 'status') {
        return `Heart ${result.heart}/${result.heartMax} | Key ${result.keyNumber} | Stocking ${result.stocking ?? '-'}/${result.stockingMax ?? '-'} | Coin ${result.gachaCoins}`;
    }
    if (mode === 'battle') {
        const stopPart = result.stopReason ? ` [STOP: ${result.stopReason}]` : '';
        return `Battle: ${result.battles}x${stopPart}`;
    }
    if (mode === 'minigame') {
        const stopPart = result.stopReason ? ` [STOP: ${result.stopReason}]` : '';
        return `Mini-game: ${result.runs}x${stopPart}`;
    }
    if (mode === 'gacha') {
        return `Gacha: ${result.draws}x (Sisa Coin: ${result.coinsRemaining})`;
    }
    const b = (result.battle && result.battle.battles) || 0;
    const m = (result.minigame && result.minigame.runs) || 0;
    const g = (result.gacha && result.gacha.draws) || 0;
    const stopPart = result.battle && result.battle.stoppedSafely && result.battle.stopReason
        ? ` [Battle Stop Aman: ${result.battle.stopReason}]`
        : '';
    return `Battle: ${b}x | Mini-game: ${m}x | Gacha: ${g}x${stopPart}`;
}

async function runChristmasSession(options = {}) {
    const config = options.config || loadConfig();
    const mode = String(options.mode || 'full').toLowerCase();
    const shared = options.shared || null;
    const user = (shared && shared.user) || options.user || process.env.NS_USER;
    const pass = (shared && shared.pass) || options.pass || process.env.NS_PASS;
    const slot = (shared && (shared.charId || shared.slot)) || options.slot || process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || '1';
    const startedAt = new Date().toISOString();

    try {
        assertConfigured(config, mode);
        const context = options.context
            || buildContextFromShared(shared, user, slot)
            || await getContext(user, pass, slot);

        if (!options.quiet) {
            const badge = context.isEmblem ? 'EMBLEM' : 'FREE';
            line(`Akun: ${user || context.username} [${badge}] | Karakter: ${context.charName} (Lv.${context.level} | ID: ${context.charId})`);
        }

        let result;
        if (mode === 'status') {
            result = await getStatus(context, config, options);
        } else if (mode === 'battle') {
            result = await runBattle(context, config, options);
        } else if (mode === 'minigame') {
            result = await runMiniGame(context, config, options);
        } else if (mode === 'gacha') {
            result = await runGacha(context, config, options);
        } else if (mode === 'full') {
            const battle = await runBattle(context, config, options);
            const minigame = await runMiniGame(context, config, options);
            const gacha = await runGacha(context, config, options);
            result = { battle, minigame, gacha };
        } else {
            throw new Error('Mode Christmas tidak dikenal: ' + mode);
        }

        const summary = formatSessionSummary(mode, result);
        if (!options.quiet && mode !== 'status') {
            line(`  └─ [Ringkasan Event] ${summary}`);
        }
        const battles = result.battles ?? (result.battle && result.battle.battles) ?? 0;
        const minigames = result.runs ?? (result.minigame && result.minigame.runs) ?? 0;
        const draws = result.draws ?? (result.gacha && result.gacha.draws) ?? 0;

        if (!options.skipReportWrite) {
            appendReport({ ok: true, startedAt, endedAt: new Date().toISOString(), user: user || context.username, charId: context.charId, charName: context.charName, mode, summary });
        }
        return {
            exitCode: 0,
            ok: true,
            charName: context.charName,
            charId: context.charId,
            battles,
            minigames,
            draws,
            kredit: battles + minigames + draws,
            result,
            summary
        };
    } catch (error) {
        if (!options.quiet) line('Christmas gagal: ' + error.message);
        if (!options.skipReportWrite) {
            appendReport({ ok: false, startedAt, endedAt: new Date().toISOString(), user, slot, mode, error: error.message });
        }
        return { exitCode: 1, ok: false, kredit: 0, error: error.message, summary: error.message };
    }
}

function parseCliArgs(argv) {
    const args = Array.isArray(argv) && (argv[0] === process.execPath || (argv[1] && argv[1].endsWith('.js')))
        ? argv.slice(2)
        : (Array.isArray(argv) ? argv.slice() : []);

    const positional = [];
    let maxBattles;
    let maxRuns;
    let maxDraws;
    let tier = '';
    let intervalMin = 15;
    let loopFlag = false;

    for (let i = 0; i < args.length; i++) {
        const arg = String(args[i]);
        if (arg === '--tier' && args[i + 1] !== undefined) {
            tier = String(args[++i]).trim().toLowerCase();
        } else if ((arg === '--max' || arg === '--max-battles') && args[i + 1] !== undefined) {
            const v = Number(args[++i]);
            if (Number.isFinite(v)) maxBattles = Math.max(0, v);
        } else if ((arg === '--max-minigame' || arg === '--max-runs') && args[i + 1] !== undefined) {
            const v = Number(args[++i]);
            if (Number.isFinite(v)) maxRuns = Math.max(0, v);
        } else if ((arg === '--max-draws' || arg === '--max-gacha') && args[i + 1] !== undefined) {
            const v = Number(args[++i]);
            if (Number.isFinite(v)) maxDraws = Math.max(0, v);
        } else if ((arg === '--interval' || arg === '--interval-min') && args[i + 1] !== undefined) {
            const v = Number(args[++i]);
            if (Number.isFinite(v) && v > 0) intervalMin = v;
        } else if (arg === '--loop') {
            loopFlag = true;
        } else if (!arg.startsWith('--')) {
            positional.push(arg);
        }
    }

    const first = String(positional[0] || 'full').toLowerCase();
    const isLoop = first === 'loop' || loopFlag;
    const mode = isLoop ? 'loop' : first;
    let loopMode = 'full';
    let numStartIdx = 1;

    if (first === 'loop') {
        if (positional[1] && !/^\d+$/.test(positional[1])) {
            loopMode = String(positional[1]).toLowerCase();
            numStartIdx = 2;
        }
    } else if (loopFlag) {
        loopMode = ['battle', 'minigame', 'gacha', 'full'].includes(first) ? first : 'full';
    }

    const nums = positional.slice(numStartIdx).filter(x => /^\d+$/.test(x)).map(Number);
    const effectiveMode = isLoop ? loopMode : mode;
    if (nums.length > 0) {
        if (effectiveMode === 'minigame') {
            if (maxRuns === undefined) maxRuns = nums[0];
        } else if (effectiveMode === 'gacha') {
            if (maxDraws === undefined) maxDraws = nums[0];
        } else {
            if (maxBattles === undefined) maxBattles = nums[0];
            if (nums[1] !== undefined && maxRuns === undefined) maxRuns = nums[1];
            if (nums[2] !== undefined && maxDraws === undefined) maxDraws = nums[2];
        }
    }

    return {
        mode,
        loop: isLoop,
        loopMode,
        subMode: loopMode,
        maxBattles,
        maxRuns,
        maxDraws,
        tier,
        intervalMin
    };
}

async function runSchedulerLoop(options = {}) {
    const config = options.config || loadConfig();
    const targetMode = ['battle', 'minigame', 'gacha', 'full'].includes(String(options.loopMode || options.subMode || 'full').toLowerCase())
        ? String(options.loopMode || options.subMode || 'full').toLowerCase()
        : 'full';
    assertConfigured(config, targetMode);

    const intervalMin = Number.isFinite(Number(options.intervalMin)) && Number(options.intervalMin) > 0
        ? Number(options.intervalMin)
        : 15;
    const waitSec = Math.max(60, Math.round(intervalMin * 60));
    const sleepFn = options.sleep || sleep;
    const maxCycles = options.maxCycles || Infinity;
    const runSessionFn = options.runSessionFn || runChristmasSession;
    const quiet = Boolean(options.quiet);

    if (!quiet) {
        line(`>>> MODE AUTO-LOOP CHRISTMAS 2026 DIAKTIFKAN (${targetMode.toUpperCase()} | Cek tiap ${intervalMin} menit) <<<`);
        line('Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti kembali ke menu.\n');
    }

    const summaries = [];
    let cycle = 1;
    let lastResult = { exitCode: 0 };

    while (cycle <= maxCycles) {
        if (!quiet) line(`=== CHRISTMAS 2026 AUTO-LOOP PUTARAN #${cycle} (${targetMode}) ===`);
        lastResult = await runSessionFn({ ...options, config, mode: targetMode });
        summaries.push(lastResult);

        if (cycle >= maxCycles) break;

        if (!quiet) {
            line(`[SCHEDULER CHRISTMAS] Putaran #${cycle} selesai (${lastResult.summary || '-'}). Standby ${intervalMin} menit (${formatTime(waitSec)}) sebelum cek ulang...`);
        }
        let remain = waitSec;
        while (remain > 0) {
            const step = Math.min(30, remain);
            await sleepFn(step * 1000);
            remain -= step;
            if (!quiet && remain > 0) {
                line(`[STANDBY CHRISTMAS] Cek & run ulang dalam ${formatTime(remain)}...`);
            }
        }
        cycle++;
    }

    return { exitCode: lastResult.exitCode || 0, cycles: summaries.length, summaries };
}

function releaseTerminalInput() {
    if (process.stdin.isTTY && process.stdin.setRawMode) {
        try { process.stdin.setRawMode(false); } catch (_) { }
    }
    try { process.stdin.pause(); } catch (_) { }
}

function printStatusTable(charName, charId, s) {
    console.log('\n======================================================================');
    console.log('                   STATUS EVENT CHRISTMAS 2026');
    console.log('======================================================================');
    console.log(` Karakter             : ${charName} (${charId})`);
    console.log(` Area Aktif           : Area ${(s.areas || [1]).join(', ')}`);
    console.log(` Battle Heart         : ${s.heart}/${s.heartMax} (Refill: ${formatTime(s.refillRemain)})`);
    console.log(` Key of Limbo (item861): ${s.keyNumber} key (${s.keyNumber > 0 ? 'SIAP MYSTERY BOSS' : 'Lawan Hard dulu'})`);
    console.log(` Christmas Stocking   : ${s.stocking ?? 0}/${s.stockingMax ?? 5} (Refill: ${formatTime(s.miniGameRefillRemain)})`);
    console.log(` Christmas Gacha Coin : ${s.gachaCoins} coin (${s.availableDraws}x Draw @ ${s.coinsPerDraw} coin/draw)`);
    console.log('======================================================================\n');
}

async function main() {
    c.enableGracefulStop('menu christmas');
    const options = parseCliArgs(process.argv.slice(2));
    if (!['status', 'battle', 'minigame', 'gacha', 'full', 'loop'].includes(options.mode)) {
        throw new Error('Pakai: status | battle [max] [--tier mystery|hard] | minigame [max] | gacha [max] | full | loop [mode] [--interval-min 15]');
    }

    if (options.mode === 'loop') {
        const loopRes = await runSchedulerLoop(options);
        process.exitCode = loopRes.exitCode;
        return;
    }

    const res = await runChristmasSession(options);
    if (!res.ok) {
        process.exitCode = res.exitCode || 1;
        return;
    }
    if (options.mode === 'status') {
        printStatusTable(res.charName, res.charId, res.result);
    }
    process.exitCode = 0;
}

if (require.main === module) {
    main()
        .then(() => {
            releaseTerminalInput();
            process.exit(process.exitCode || 0);
        })
        .catch(error => {
            console.error('FATAL ' + error.message);
            releaseTerminalInput();
            process.exit(1);
        });
}

module.exports = {
    loadConfig,
    isConfigured,
    assertConfigured,
    assertSafeGachaConfig,
    assertNotNormalTier,
    renderParam,
    formatTime,
    parseStatus,
    parseMaterialCounts,
    normalizeMaterials,
    tierRequirement,
    resolveHardTierForArea,
    chooseBattleTier,
    isOutOfHeartError,
    isMissingDropError,
    isBattleLoseResponse,
    summarizeBattleReward,
    parseGachaRewardItems,
    getEventGachaCurrency,
    getContext,
    getBattleStatus,
    getMiniGameStatus,
    getGachaStatus,
    getStatus,
    executeBattle,
    runBattle,
    runMiniGame,
    runGacha,
    runChristmasSession,
    runSchedulerLoop,
    parseCliArgs,
    releaseTerminalInput,
    main
};
