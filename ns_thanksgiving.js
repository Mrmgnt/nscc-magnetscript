#!/usr/bin/env node
/** cc: MagnetScript(Razki) */
/**
 * ns_thanksgiving.js — Bot Auto Event Thanksgiving 2026 Ninja Saga
 *
 * Fitur:
 *   1. Status Event: Cek sisa Heart (Battle) & Bullet (Mini-game Werewolf) beserta timer refill.
 *   2. Auto Battle (Thanksgiving2015.startBattle + ItemDAO.getBossReward):
 *      - Rotasi 5 musuh event (enemy477..enemy481: Giant Rainbow Turkey .. Giant Corn Humanoid).
 *      - Klaim reward resmi server (item918..item922, item925 Turkey Coin, +30k XP, +30k Gold).
 *   3. Auto Mini-game Werewolf (Thanksgiving2015.startMiniGame + Thanksgiving2015.finishMiniGame):
 *      - Menembak Werewolf stage 1-3 (resultStatus=0, currStage=3), klaim Wolf Teeth/Gunpowder.
 *   4. Dukungan Single Account (--max N / argumen limit), Full Cycle, & Scheduler Loop.
 *
 * Penggunaan CLI:
 *   node ns_thanksgiving.js status
 *   node ns_thanksgiving.js battle [maxBattles]
 *   node ns_thanksgiving.js minigame [maxRuns]
 *   node ns_thanksgiving.js full [maxBattles] [maxMiniGames]
 *   node ns_thanksgiving.js loop [battle|minigame|full]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const c = require('./nsclient.js');
const k = require('./ns_crypto.js');

const CONFIG_FILE = path.join(__dirname, 'thanksgiving_event_config.json');
const REPORT_FILE = path.join(__dirname, 'thanksgiving_report.json');
const JSON_EMPTY = '{"battles":[]}';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ts = () => '[' + new Date().toTimeString().slice(0, 8) + '] ';
const line = msg => console.log(ts() + msg);

function formatTime(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

function loadConfig(file = CONFIG_FILE) {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    config.enemies = Array.isArray(config.enemies) ? config.enemies : [];
    return config;
}

function findNumber(value, keys) {
    if (!value || typeof value !== 'object') return null;
    for (const key of keys) {
        if (value[key] !== undefined && value[key] !== null && value[key] !== '' && Number.isFinite(Number(value[key]))) {
            return Number(value[key]);
        }
    }
    for (const child of Object.values(value)) {
        const found = child && typeof child === 'object' ? findNumber(child, keys) : null;
        if (found !== null) return found;
    }
    return null;
}

function parseStatus(result) {
    return {
        heart: findNumber(result, ['remain_heart', 'remaining_heart', 'heart', 'heart_remain']),
        heartMax: findNumber(result, ['heart_max', 'max_heart']),
        ammo: findNumber(result, ['remain_ammo', 'remaining_ammo', 'ammo', 'ammo_remain']),
        werewolf: findNumber(result, ['remain_werewolf', 'remaining_werewolf', 'werewolf_remain', 'werewolf_count'])
    };
}

function isConfigured(action) {
    return Boolean(action && action.service && Array.isArray(action.params));
}

function renderParam(value, context) {
    if (typeof value !== 'string') return value;
    return value.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => (context[key] === undefined ? '' : String(context[key])));
}

async function callAction(action, context) {
    if (!isConfigured(action)) {
        throw new Error('Protokol Thanksgiving belum diisi. Isi thanksgiving_event_config.json terlebih dahulu.');
    }
    return c.amf(action.service, action.params.map(param => renderParam(param, context)));
}

async function amfWithRetry(service, params, options = {}) {
    const retries = options.retries || 3;
    const onZ9f = options.onZ9f;
    let lastRes = null;

    for (let attempt = 1; attempt <= retries; attempt++) {
        lastRes = await c.amf(service, params);
        const body = (lastRes && lastRes.body) || {};
        if (body.z9f != null && typeof onZ9f === 'function') {
            onZ9f(String(body.z9f));
        }
        if (Number(body.status) === 1 && !lastRes.fault) {
            return { ok: true, response: lastRes, body };
        }
        const errMsg = String(body.error || (lastRes && (lastRes.netError || lastRes.parseError)) || '');
        if (/not enough|heart|bullet|ammo|energy/i.test(errMsg)) {
            return { ok: false, empty: true, error: errMsg, response: lastRes, body };
        }
        if (attempt < retries) {
            const waitMs = /please wait/i.test(errMsg) ? 3000 : 1200;
            await sleep(waitMs);
        }
    }

    const finalBody = (lastRes && lastRes.body) || {};
    const finalErr = String(finalBody.error || (lastRes && (lastRes.netError || lastRes.parseError)) || JSON.stringify(finalBody));
    return { ok: false, empty: false, error: finalErr || 'Unknown AMF error', response: lastRes, body: finalBody };
}

const MATERIAL_LIMIT_FREE = 20;
const MATERIAL_LIMIT_EMBLEM = 100;
const GUN_BLASTING_REQUIREMENTS = { '923': 40, '924': 30 };
const GUN_BLASTING_SKILL_ID = 'skill596';

function parseMaterialCounts(raw) {
    const mat = {};
    for (const part of String(raw || '').split(',')) {
        const [id, val] = part.split(':');
        if (id) mat[id] = Number(val) || 0;
    }
    return mat;
}

function normalizeSkillSet(rawSkills) {
    const out = new Set();
    for (const s of (Array.isArray(rawSkills) ? rawSkills : [])) {
        const id = String(s && typeof s === 'object' ? (s.skill_id ?? s.skillId ?? s.id ?? '') : s || '').trim();
        if (id) out.add(id.startsWith('skill') ? id : 'skill' + id);
    }
    return out;
}

function hasGunBlasting(context) {
    return Boolean(context && context.ownedSkills && context.ownedSkills.has(GUN_BLASTING_SKILL_ID));
}

function checkWerewolfMaterialSpace(context) {
    if (!context || !context.materialsInitial) {
        return { ok: true, blocked: false, full: false, matKinds: 0, maxSlots: null, missingIds: [] };
    }
    const maxSlots = Number.isFinite(Number(context.materialMaxSlots))
        ? Number(context.materialMaxSlots)
        : (Number(context.accountType) === 2 ? MATERIAL_LIMIT_EMBLEM : (Number(context.accountType) === 1 ? MATERIAL_LIMIT_FREE : null));
    const matKinds = Number.isFinite(Number(context.materialKinds))
        ? Number(context.materialKinds)
        : Object.keys(context.materialsInitial).length;
    if (!maxSlots) {
        return { ok: true, blocked: false, full: false, matKinds, maxSlots: null, missingIds: [] };
    }
    const missingIds = ['923', '924'].filter(id => !(Number(context.materialsInitial[id]) > 0));
    const full = matKinds >= maxSlots && missingIds.length > 0;
    const blocked = matKinds >= maxSlots && missingIds.length === 2;
    return { ok: !blocked, blocked, full, matKinds, maxSlots, missingIds };
}

function summarizeMiniGameRewards(rewards) {
    const dropCounts = { item923: 0, item924: 0 };
    let emptyCount = 0;
    for (const body of (Array.isArray(rewards) ? rewards : [])) {
        const add = (body && body.update_inventory && Array.isArray(body.update_inventory.add_item_id))
            ? body.update_inventory.add_item_id
            : [];
        if (!add.length) {
            emptyCount++;
            continue;
        }
        for (const entry of add) {
            const [baseId, qtyRaw] = String(entry).split('_');
            const qty = Math.max(1, Number(qtyRaw) || 1);
            dropCounts[baseId] = (dropCounts[baseId] || 0) + qty;
        }
    }
    return { dropCounts, emptyCount, totalDrops: (dropCounts.item923 || 0) + (dropCounts.item924 || 0) };
}

function diffMaterialProgress(before, after, dropCounts = {}) {
    const b923 = Number(before && before['923']) || 0;
    const b924 = Number(before && before['924']) || 0;
    const a923 = Number(after && after['923']) || 0;
    const a924 = Number(after && after['924']) || 0;
    const d923 = a923 - b923;
    const d924 = a924 - b924;
    const exp923 = Number(dropCounts.item923) || 0;
    const exp924 = Number(dropCounts.item924) || 0;
    return {
        before: { '923': b923, '924': b924 },
        after: { '923': a923, '924': a924 },
        delta: { '923': d923, '924': d924 },
        expected: { '923': exp923, '924': exp924 },
        verified: d923 >= exp923 && d924 >= exp924,
        readyForGunBlasting: a923 >= GUN_BLASTING_REQUIREMENTS['923'] && a924 >= GUN_BLASTING_REQUIREMENTS['924'],
    };
}

async function getContext(user, pass, slotOrId, options = {}) {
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
        accountType: Number(session.accountType) || 1,
        materialMaxSlots: Number(session.accountType) === 2 ? MATERIAL_LIMIT_EMBLEM : MATERIAL_LIMIT_FREE,
        materialKinds: 0,
        ownedSkills: new Set(),
        charId,
        charName,
        level,
        slotOrId,
        gk: '',
        ivg: '',
        ivn: '',
        materialsInitial: {}
    };

    if (options.loadCharacterData === false) {
        return context;
    }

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
    }
    context.gk = chRes.gk;
    context.level = Number(chRes.result.character_level) || level;
    context.materialsInitial = parseMaterialCounts(chRes.result.character_material);
    context.materialKinds = Object.keys(context.materialsInitial).length;
    context.ownedSkills = normalizeSkillSet(chRes.result.character_skills);

    const exRes = await c.getExtraDataWithRetry(context.sessionKey, charId, context.token, context.gk, 3);
    if (exRes.ok && exRes.result && exRes.result.z9t) {
        context.ivg = String(exRes.result.z9t);
    }

    return context;
}

async function getBattleStatus(context, config = loadConfig()) {
    const action = config.battleStatus || config.status;
    const response = await callAction(action, context);
    if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
        throw new Error('Status Battle Thanksgiving gagal: ' + JSON.stringify((response && response.body) || 'empty'));
    }
    const body = response.body;
    const res = body.result || body;
    if (body.z9f != null) context.ivn = String(body.z9f);
    const parsed = parseStatus(res);
    return {
        raw: res,
        heart: parsed.heart !== null ? parsed.heart : 0,
        heartMax: parsed.heartMax !== null ? parsed.heartMax : 5,
        refillRemain: Number(res.heart_refill_remain || 0),
        tutorial: Boolean(body.tutorial),
        z9f: body.z9f != null ? String(body.z9f) : ''
    };
}

async function getMiniGameStatus(context, config = loadConfig()) {
    const action = config.miniGameStatus || { service: 'Thanksgiving2015.getMiniGameStatus', params: ['{sessionKey}'] };
    const response = await callAction(action, context);
    if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
        throw new Error('Status Mini-game Thanksgiving gagal: ' + JSON.stringify((response && response.body) || 'empty'));
    }
    const res = response.body.result || response.body;
    const parsed = parseStatus(res);
    const bullets = parsed.ammo !== null ? parsed.ammo : (parsed.heart !== null ? parsed.heart : 0);
    return {
        raw: res,
        bullets,
        ammo: bullets,
        bulletMax: parsed.heartMax !== null ? parsed.heartMax : 5,
        refillRemain: Number(res.heart_refill_remain || 0)
    };
}

async function getStatus(context, config = loadConfig()) {
    const battle = await getBattleStatus(context, config);
    const miniGame = await getMiniGameStatus(context, config);
    return {
        raw: { battle: battle.raw, miniGame: miniGame.raw },
        heart: battle.heart,
        heartMax: battle.heartMax,
        ammo: miniGame.bullets,
        bulletMax: miniGame.bulletMax,
        werewolf: miniGame.bullets,
        battleRefillRemain: battle.refillRemain,
        miniGameRefillRemain: miniGame.refillRemain,
        battle,
        miniGame
    };
}

function summarizeBattleReward(body, config) {
    const materialNames = (config && config.materialNames) || {};
    const rewards = Array.isArray(body.reward) ? body.reward : [];
    const itemsRaw = Array.isArray(body.reward_get) ? body.reward_get : rewards;
    let xp = 0;
    let gold = 0;
    const items = [];

    for (const entry of rewards) {
        const s = String(entry);
        if (s.startsWith('xp_')) xp += parseInt(s.slice(3), 10) || 0;
        else if (s.startsWith('gold_')) gold += parseInt(s.slice(5), 10) || 0;
    }
    for (const entry of itemsRaw) {
        const s = String(entry);
        if (s.startsWith('item') || s.startsWith('skill')) {
            items.push(materialNames[s] ? `${materialNames[s]} (${s})` : s);
        }
    }
    return { xp, gold, items, rawReward: rewards, rewardGet: itemsRaw };
}

async function executeOneBattle(context, enemy, config = loadConfig(), options = {}) {
    const sk = context.sessionKey;
    const battleCfg = config.battle || {};
    const fastDelayMs = options.fastDelayMs !== undefined ? options.fastDelayMs : Number(battleCfg.fastDelayMs ?? 550);
    const enemyHash = c.getHash(sk, enemy.id);
    const startParams = Array.isArray(battleCfg.params)
        ? battleCfg.params.map(p => renderParam(p, { ...context, enemyId: enemy.id, enemyName: enemy.name, enemyHash }))
        : [sk, enemy.id, enemyHash];

    const startRes = await amfWithRetry(
        battleCfg.service || 'Thanksgiving2015.startBattle',
        startParams,
        { onZ9f: z => { context.ivn = z; } }
    );
    if (!startRes.ok) {
        return { ok: false, empty: startRes.empty, reason: `startBattle (${enemy.id}) gagal: ${startRes.error}` };
    }

    const sbId = String(startRes.body.startBattleId || startRes.body.start_battle_id || '1');
    const sisaHeart = startRes.body.remain_heart !== undefined ? Number(startRes.body.remain_heart) : null;

    if (fastDelayMs > 0) await sleep(fastDelayMs);

    const ver = '1';
    const json = JSON_EMPTY;
    const battleMethod = battleCfg.eventBattleMethod || 'token';
    const sig = c.getHash(sk, `${enemy.id}|0|${battleMethod},0`);
    const hsh = c.getHash(sk, ver + sbId + json);
    const br = k.br(`${enemy.id}~0~${sbId}`);
    const k8 = context.ivn ? k.zrb(String(context.ivg || ''), String(context.ivn)) : '';
    const rewardService = battleCfg.rewardService || 'ItemDAO.getBossReward';

    const rwRes = await amfWithRetry(
        rewardService,
        [sk, sig, enemy.id, 0, [battleMethod, 0], '', ver, sbId, json, hsh, br, k8],
        { onZ9f: z => { context.ivn = z; } }
    );
    if (!rwRes.ok) {
        return { ok: false, empty: false, reason: `${rewardService} gagal: ${rwRes.error}` };
    }

    const summary = summarizeBattleReward(rwRes.body, config);
    return { ok: true, sisaHeart, ...summary, body: rwRes.body };
}

async function executeOneMiniGame(context, config = loadConfig(), options = {}) {
    const sk = context.sessionKey;
    const miniCfg = config.minigame || {};
    const fastDelayMs = options.fastDelayMs !== undefined ? options.fastDelayMs : Number(miniCfg.fastDelayMs ?? 600);
    const resultStatus = miniCfg.resultStatus !== undefined ? Number(miniCfg.resultStatus) : 0;
    const stage = miniCfg.stage !== undefined ? Number(miniCfg.stage) : 3;

    const startParams = Array.isArray(miniCfg.params)
        ? miniCfg.params.map(p => renderParam(p, context))
        : [sk];
    const startRes = await amfWithRetry(miniCfg.service || 'Thanksgiving2015.startMiniGame', startParams);
    if (!startRes.ok) {
        return { ok: false, empty: startRes.empty, reason: `startMiniGame gagal: ${startRes.error}` };
    }

    const sisaBullets = startRes.body.remain_heart !== undefined ? Number(startRes.body.remain_heart) : null;
    if (fastDelayMs > 0) await sleep(fastDelayMs);

    const finishHash = c.getHash(sk, `${resultStatus}${stage}`);
    const finishService = miniCfg.finishService || (config.werewolf && config.werewolf.service) || 'Thanksgiving2015.finishMiniGame';
    const finishParams = Array.isArray(miniCfg.finishParams)
        ? miniCfg.finishParams.map(p => renderParam(p, { ...context, resultStatus, stage, finishHash }))
        : [sk, resultStatus, stage, finishHash];

    const finRes = await amfWithRetry(finishService, finishParams);
    if (!finRes.ok) {
        return { ok: false, empty: false, reason: `${finishService} gagal: ${finRes.error}` };
    }

    const upd = (finRes.body && finRes.body.update_inventory) || {};
    const addItems = Array.isArray(upd.add_item_id) ? upd.add_item_id : [];
    const materialNames = (config && config.materialNames) || {};
    const namedItems = addItems.map(entry => {
        const raw = String(entry);
        const [baseId, qty] = raw.split('_');
        const label = materialNames[raw] || materialNames[baseId];
        if (!label) return raw;
        return qty ? `${label} x${qty} (${baseId})` : `${label} (${baseId})`;
    });

    return {
        ok: true,
        sisaBullets,
        win: Number(finRes.body.result && finRes.body.result.win) || 1,
        stageCleared: Number(finRes.body.result && finRes.body.result.stage_cleared) || stage,
        addItems,
        items: namedItems,
        body: finRes.body
    };
}

function buildBattleEnemyQueue(enemies, count, rng = Math.random) {
    const list = Array.isArray(enemies) ? enemies.filter(Boolean) : [];
    const total = Math.max(0, Math.floor(Number(count) || 0));
    if (!list.length || total <= 0) return [];
    const queue = [];
    while (queue.length < total) {
        const bag = list.slice();
        for (let i = bag.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [bag[i], bag[j]] = [bag[j], bag[i]];
        }
        // Avoid back-to-back duplicate across 5-boss cycle boundary (e.g. Emblem 8 hearts).
        if (queue.length && bag.length > 1 && bag[0].id === queue[queue.length - 1].id) {
            const swapIdx = 1 + Math.floor(rng() * (bag.length - 1));
            [bag[0], bag[swapIdx]] = [bag[swapIdx], bag[0]];
        }
        for (const enemy of bag) {
            if (queue.length >= total) break;
            queue.push(enemy);
        }
    }
    return queue;
}

async function runBattle(context, config = loadConfig(), options = {}) {
    if (!config.enemies.length || config.enemies.some(enemy => !enemy.id)) {
        throw new Error('ID lima musuh belum diisi pada thanksgiving_event_config.json.');
    }

    let status = await getBattleStatus(context, config);
    const maxBattles = options.maxBattles !== undefined && options.maxBattles !== null
        ? Math.max(0, Number(options.maxBattles))
        : Infinity;
    const interDelayMs = options.interDelayMs !== undefined ? options.interDelayMs : Number((config.battle && config.battle.interDelayMs) ?? 750);
    const targetEnemy = options.enemyId ? config.enemies.find(e => e.id === options.enemyId) : null;

    line(`Battle Status Awal: ${status.heart}/${status.heartMax} Heart (Refill: ${formatTime(status.refillRemain)})`);
    const limit = Math.min(status.heart, maxBattles);
    const enemyQueue = targetEnemy ? [] : buildBattleEnemyQueue(config.enemies, limit);
    if (!targetEnemy && enemyQueue.length > 0) {
        line(`  Urutan Boss (Acak Tanpa Duplikat): ${enemyQueue.map(e => e.id).join(' -> ')}`);
    }
    let battles = 0;
    let totalXp = 0;
    let totalGold = 0;
    const rewards = [];

    for (let i = 0; i < limit; i++) {
        const enemy = targetEnemy || enemyQueue[i];
        const bRes = await executeOneBattle(context, enemy, config, options);
        if (!bRes.ok) {
            line(`  [#${i + 1}] STOP: ${bRes.reason}`);
            if (bRes.empty) break;
            break;
        }
        battles++;
        totalXp += bRes.xp;
        totalGold += bRes.gold;
        rewards.push(bRes.body);
        const curHeart = bRes.sisaHeart !== null ? bRes.sisaHeart : Math.max(0, status.heart - battles);
        const itemText = bRes.items.length ? bRes.items.join(', ') : '-';
        line(`  [Battle #${battles}/${limit}] ${enemy.name} (${enemy.id}) OK | Heart: ${curHeart}/${status.heartMax} | Item: ${itemText} | +${bRes.xp.toLocaleString('id-ID')} XP, +${bRes.gold.toLocaleString('id-ID')} Gold`);

        if (i < limit - 1 && interDelayMs > 0) await sleep(interDelayMs);
    }

    status = await getBattleStatus(context, config);
    return { battles, totalXp, totalGold, status, rewards };
}

async function claimGunBlastingSkill(context, matAfter, ownedSkills, options = {}) {
    if (!context || !context.sessionKey || options.autoClaimSkill === false) return { claimed: false, reason: 'disabled' };
    if (ownedSkills && ownedSkills.has('skill596')) return { claimed: false, alreadyOwned: true, reason: 'already_owned' };
    const c923 = Number(matAfter && matAfter['923']) || 0;
    const c924 = Number(matAfter && matAfter['924']) || 0;
    if (c923 < GUN_BLASTING_REQUIREMENTS['923'] || c924 < GUN_BLASTING_REQUIREMENTS['924']) {
        return { claimed: false, reason: 'insufficient_materials' };
    }
    const res = await amfWithRetry('ItemDAO.forgeObject', [context.sessionKey, 'skill596', 'en']);
    if (!res.ok) return { claimed: false, error: res.error, reason: 'forge_failed' };
    if (ownedSkills) ownedSkills.add('skill596');
    return { claimed: true, body: res.body };
}

async function runMiniGame(context, config = loadConfig(), options = {}) {
    if (!isConfigured(config.minigame)) {
        throw new Error('Protokol mini-game belum diisi.');
    }

    if (hasGunBlasting(context)) {
        line('  [SKIP] Werewolf Mini-game dilewati: Kinjutsu Gun Blasting sudah dimiliki.');
        return {
            minigames: 0,
            werewolves: 0,
            rewards: [],
            dropCounts: { item923: 0, item924: 0 },
            skippedReason: 'gun_blasting_already_owned'
        };
    }

    let status = await getMiniGameStatus(context, config);
    const maxMiniGames = options.maxMiniGames !== undefined && options.maxMiniGames !== null
        ? Math.max(0, Number(options.maxMiniGames))
        : Infinity;
    const interDelayMs = options.interDelayMs !== undefined ? options.interDelayMs : Number((config.minigame && config.minigame.interDelayMs) ?? 750);

    line(`Werewolf Mini-Game Status Awal: ${status.bullets}/${status.bulletMax} Bullet (Refill: ${formatTime(status.refillRemain)})`);
    const space = checkWerewolfMaterialSpace(context);
    if (space.full) {
        const missingLabel = space.missingIds.map(id => `item${id}`).join(', ');
        line(`  [PERINGATAN] Slot material penuh (${space.matKinds}/${space.maxSlots}); server dapat menolak drop baru (${missingLabel})!`);
        if (space.blocked && !options.force) {
            line(`  [SKIP] Werewolf dilewati agar bullet tidak terbuang sia-sia. Kosongkan minimal 2 slot material atau jalankan dengan --force.`);
            return {
                minigames: 0,
                werewolves: 0,
                status,
                rewards: [],
                dropCounts: { item923: 0, item924: 0 },
                skippedReason: 'material_inventory_full',
                space
            };
        }
    }

    const limit = Math.min(status.bullets, maxMiniGames);
    let minigames = 0;
    const rewards = [];

    for (let i = 0; i < limit; i++) {
        const mRes = await executeOneMiniGame(context, config, options);
        if (!mRes.ok) {
            line(`  [Werewolf #${i + 1}] STOP: ${mRes.reason}`);
            if (mRes.empty) break;
            break;
        }
        minigames++;
        rewards.push(mRes.body);
        const curBullets = mRes.sisaBullets !== null ? mRes.sisaBullets : Math.max(0, status.bullets - minigames);
        const itemText = mRes.items.length ? mRes.items.join(', ') : '0 item (tidak drop / inventory penuh)';
        line(`  [Werewolf #${minigames}/${limit}] Stage ${mRes.stageCleared} WIN | Bullet: ${curBullets}/${status.bulletMax} | Drop: ${itemText}`);

        if (i < limit - 1 && interDelayMs > 0) await sleep(interDelayMs);
    }

    status = await getMiniGameStatus(context, config);
    const dropSummary = summarizeMiniGameRewards(rewards);
    let inventoryCheck = null;
    let skillClaim = null;

    if (minigames > 0 && context.materialsInitial && context.charId && context.sessionKey && !options.skipInventoryVerify && typeof c.getCharacterByIdWithWait === 'function') {
        try {
            const afterRes = await c.getCharacterByIdWithWait({ sessionKey: context.sessionKey, token: context.token || '' }, context.charId, {
                maxWaitMs: 30000,
                onCooldown: sec => line(`  [Verifikasi Inventori] Menunggu ${sec}s cooldown check material...`)
            });
            if (afterRes && afterRes.ok && afterRes.result) {
                const afterMats = parseMaterialCounts(afterRes.result.character_material);
                inventoryCheck = diffMaterialProgress(context.materialsInitial, afterMats, dropSummary.dropCounts);
                const ownedNow = context.ownedSkills && context.ownedSkills.size ? context.ownedSkills : normalizeSkillSet(afterRes.result.character_skills);
                line(
                    `  [Werewolf Klaim] Wolf Teeth (item923): ${inventoryCheck.before['923']} -> ${inventoryCheck.after['923']} (+${inventoryCheck.delta['923']}) | ` +
                    `Gunpowder (item924): ${inventoryCheck.before['924']} -> ${inventoryCheck.after['924']} (+${inventoryCheck.delta['924']}) | ` +
                    `Status: ${inventoryCheck.verified ? 'TERVERIFIKASI MASUK' : 'SELISIH'}`
                );
                if (ownedNow.has('skill596')) {
                    line('  [Kinjutsu: Gun Blasting] skill596 sudah dimiliki.');
                    skillClaim = { claimed: false, alreadyOwned: true };
                } else {
                    line(`  [Kinjutsu: Gun Blasting] Progress material: Wolf Teeth ${inventoryCheck.after['923']}/40 | Gunpowder ${inventoryCheck.after['924']}/30`);
                    if (inventoryCheck.readyForGunBlasting) {
                        skillClaim = await claimGunBlastingSkill(context, afterMats, ownedNow, options);
                        if (skillClaim.claimed) {
                            line('  [AUTO CLAIM] Kinjutsu: Gun Blasting (skill596) berhasil ditempa/klaim!');
                        } else if (skillClaim.error) {
                            line('  [AUTO CLAIM] Gagal tempa skill596: ' + skillClaim.error);
                        }
                    }
                }
            }
        } catch (err) {
            line('  [Verifikasi Inventori] Lewati cek detail: ' + err.message);
        }
    }

    return { minigames, werewolves: minigames, status, rewards, ...dropSummary, inventoryCheck, skillClaim };
}

function parseLuckyGatchaItems(body, config = {}) {
    const names = { ...(config.materialNames || {}), ...((config.luckyGatcha && config.luckyGatcha.itemNames) || {}) };
    const found = [];
    const seen = new Set();
    const visit = value => {
        if (!value) return;
        if (Array.isArray(value)) return value.forEach(visit);
        if (typeof value !== 'object') {
            const raw = String(value);
            const match = raw.match(/^(item|skill)(\d+)(?:_(\d+))?$/i);
            if (!match) return;
            const id = match[1].toLowerCase() + match[2];
            const quantity = Number(match[3]) || 1;
            const name = names[id];
            if (!name) return;
            const key = `${id}:${quantity}`;
            if (!seen.has(key)) { seen.add(key); found.push(quantity > 1 ? `${name} x${quantity}` : name); }
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            if (/^(name|item_name|itemName|reward_name|rewardName|display_name|displayName)$/i.test(key) && typeof child === 'string') {
                const label = child.trim();
                if (label && !seen.has('name:' + label)) { seen.add('name:' + label); found.push(label); }
            } else visit(child);
        }
    };
    visit(body);
    return found;
}

async function runLuckyGatcha(context, config = loadConfig(), options = {}) {
    const gatcha = config.luckyGatcha;
    if (!gatcha || !isConfigured(gatcha.status) || !isConfigured(gatcha.draw)) {
        return { draws: 0, items: [], skippedReason: 'lucky_gatcha_protocol_not_configured' };
    }
    const coinKeys = Array.isArray(gatcha.coinKeys) && gatcha.coinKeys.length
        ? gatcha.coinKeys
        : ['remain_coin', 'remaining_coin', 'coin', 'coins', 'turkey_coin'];
    const readCoins = body => Math.max(0, findNumber(body && (body.result || body), coinKeys) || 0);
    const status = await callAction(gatcha.status, context);
    if (!status || status.fault || !status.body || Number(status.body.status) !== 1) {
        throw new Error('Status Lucky Gatcha gagal: ' + JSON.stringify((status && status.body) || 'empty'));
    }
    let coins = readCoins(status.body);
    const maxDraws = Math.min(coins, Math.max(0, Number(options.maxLuckyDraws ?? gatcha.maxDraws ?? coins)));
    const items = [];
    let draws = 0;
    line(`Lucky Gatcha: ${coins} coin tersedia. Draw sampai habis.`);
    while (draws < maxDraws && coins > 0) {
        const response = await callAction(gatcha.draw, { ...context, drawIndex: draws + 1, coins });
        if (!response || response.fault || !response.body || Number(response.body.status) !== 1) {
            throw new Error('Lucky Gatcha draw #' + (draws + 1) + ' gagal: ' + JSON.stringify((response && response.body) || 'empty'));
        }
        draws++;
        const won = parseLuckyGatchaItems(response.body, config);
        items.push(...won);
        coins = readCoins(response.body);
        line(`  [Lucky Gatcha #${draws}] ${won.length ? won.join(', ') : 'Nama hadiah tidak ada di respons/config'}`);
        if (coins <= 0) {
            const refreshed = await callAction(gatcha.status, context);
            if (refreshed && refreshed.body && Number(refreshed.body.status) === 1) coins = readCoins(refreshed.body);
        }
    }
    line(`  [Lucky Gatcha] Daftar hadiah (${items.length}): ${items.length ? items.join(', ') : '-'}`);
    return { draws, items, coinsRemaining: coins };
}

function appendReport(entry) {
    let report = [];
    try { report = JSON.parse(fs.readFileSync(REPORT_FILE, 'utf8')); } catch (_) { }
    report.push(entry);
    fs.writeFileSync(REPORT_FILE, JSON.stringify(report.slice(-200), null, 2));
}

async function runForAccount(user, pass, slotOrId, mode, config = loadConfig(), options = {}) {
    const startedAt = new Date().toISOString();
    try {
        const needCharData = ['battle', 'minigame', 'werewolf', 'full'].includes(mode);
        const context = (options && options.context) || await getContext(user, pass, slotOrId, { loadCharacterData: needCharData });
        line(`Akun: ${user} | Karakter: ${context.charName} (Lv.${context.level}, ID: ${context.charId})`);

        let result;
        if (mode === 'status') {
            result = await getStatus(context, config);
        } else if (mode === 'battle') {
            result = await runBattle(context, config, options);
        } else if (mode === 'minigame' || mode === 'werewolf') {
            result = await runMiniGame(context, config, options);
        } else if (mode === 'lucky-draw' || mode === 'lucky-gatcha') {
            result = await runLuckyGatcha(context, config, options);
        } else if (mode === 'full') {
            const battle = await runBattle(context, config, options);
            const luckyGatcha = await runLuckyGatcha(context, config, options);
            const minigame = await runMiniGame(context, config, options);
            result = { battle, luckyGatcha, minigame };
        } else {
            throw new Error('Mode tidak dikenal: ' + mode);
        }

        const entry = { ok: true, startedAt, endedAt: new Date().toISOString(), user, charId: context.charId, charName: context.charName, mode, result };
        appendReport(entry);
        return entry;
    } catch (error) {
        const entry = { ok: false, startedAt, endedAt: new Date().toISOString(), user, slotOrId, mode, error: error.message };
        appendReport(entry);
        return entry;
    }
}

async function runThanksgivingSession(opts = {}) {
    const mode = String(opts.mode || 'full').toLowerCase();
    const shared = opts.shared || null;
    const user = (shared && shared.user) || process.env.NS_USER;
    const pass = (shared && shared.pass) || process.env.NS_PASS;
    const slot = process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || '1';
    if (!user || !pass) {
        return { exitCode: 1, kredit: 0, summary: 'Butuh NS_USER dan NS_PASS' };
    }

    const config = opts.config || loadConfig();
    let context = null;
    if (shared && shared.s && shared.charId && shared.st) {
        const mats = parseMaterialCounts(shared.st.raw && shared.st.raw.character_material);
        const accType = Number(shared.s.accountType) || 1;
        context = {
            sessionKey: shared.s.sessionKey,
            token: shared.s.token || '',
            accountType: accType,
            materialMaxSlots: accType === 2 ? MATERIAL_LIMIT_EMBLEM : MATERIAL_LIMIT_FREE,
            materialKinds: Object.keys(mats).length,
            ownedSkills: normalizeSkillSet(shared.st.raw && shared.st.raw.character_skills),
            charId: String(shared.charId),
            charName: (shared.row && shared.row[1]) || 'Ninja',
            level: Number(shared.st.level) || 1,
            slotOrId: slot,
            gk: String(shared.st.gk || ''),
            ivg: shared.ex && shared.ex.z9t ? String(shared.ex.z9t) : '',
            ivn: '',
            materialsInitial: mats
        };
    }

    const entry = await runForAccount(user, pass, slot, mode, config, {
        maxBattles: opts.maxBattles,
        maxMiniGames: opts.maxMiniGames,
        enemyId: opts.enemyId,
        force: opts.force,
        context
    });
    if (!entry.ok) {
        return { exitCode: 1, kredit: 0, summary: entry.error || 'Thanksgiving gagal' };
    }

    const r = entry.result || {};
    const battles = r.battles ?? (r.battle && r.battle.battles) ?? 0;
    const minigames = r.minigames ?? (r.minigame && r.minigame.minigames) ?? 0;
    const mgDrops = (r.minigame && r.minigame.dropCounts) || r.dropCounts || {};
    const d923 = Number(mgDrops.item923) || 0;
    const d924 = Number(mgDrops.item924) || 0;
    const skipReason = (r.minigame && r.minigame.skippedReason) || r.skippedReason || '';
    const dropDetail = skipReason === 'material_inventory_full'
        ? ' (slot material penuh)'
        : ((d923 || d924) ? ` (Wolf Teeth +${d923}, Gunpowder +${d924})` : '');
    return {
        exitCode: 0,
        battles,
        minigames,
        kredit: battles + minigames,
        summary: `Battle ${battles}x | Werewolf ${minigames}x${dropDetail}`
    };
}

function parseCliArgs(argv) {
    const args = argv.slice(2);
    const positional = [];
    let maxBattles = null;
    let maxMiniGames = null;
    let enemyId = '';
    let force = false;
    let loopFlag = false;
    let intervalMin = 15;

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '--max' || a === '--max-battles') && args[i + 1] !== undefined) {
            const val = parseInt(args[++i], 10);
            if (!Number.isNaN(val)) maxBattles = val;
        } else if (a === '--max-minigame' && args[i + 1] !== undefined) {
            const val = parseInt(args[++i], 10);
            if (!Number.isNaN(val)) maxMiniGames = val;
        } else if (a === '--enemy' && args[i + 1] !== undefined) {
            enemyId = String(args[++i]).trim();
        } else if ((a === '--interval' || a === '--interval-min') && args[i + 1] !== undefined) {
            const val = Number(args[++i]);
            if (Number.isFinite(val) && val > 0) intervalMin = val;
        } else if (a === '--loop') {
            loopFlag = true;
        } else if (a === '--force') {
            force = true;
        } else {
            positional.push(a);
        }
    }

    const rawFirst = (positional[0] || 'status').toLowerCase();
    const mode = loopFlag && rawFirst !== 'loop' ? 'loop' : rawFirst;
    const subMode = loopFlag && rawFirst !== 'loop'
        ? (['battle', 'minigame', 'werewolf', 'full'].includes(rawFirst) ? rawFirst : 'full')
        : (positional[1] || 'full').toLowerCase();

    if (!loopFlag && rawFirst !== 'loop') {
        if (positional[1] !== undefined && /^\d+$/.test(positional[1])) {
            const n = parseInt(positional[1], 10);
            if (mode === 'minigame' || mode === 'werewolf') maxMiniGames = n;
            else if (maxBattles === null) maxBattles = n;
        }
        if (positional[2] !== undefined && /^\d+$/.test(positional[2]) && maxMiniGames === null) {
            maxMiniGames = parseInt(positional[2], 10);
        }
    }

    return { mode, subMode, maxBattles, maxMiniGames, enemyId, force, loop: mode === 'loop', intervalMin };
}

async function runSchedulerLoop(user, pass, slotOrId, subMode = 'full', config = loadConfig(), options = {}) {
    c.enableGracefulStop('menu thanksgiving');
    const targetMode = ['battle', 'minigame', 'werewolf', 'full'].includes(subMode) ? subMode : 'full';
    const intervalMin = Number.isFinite(Number(options.intervalMin)) && Number(options.intervalMin) > 0
        ? Number(options.intervalMin)
        : 15;
    const waitSecDefault = Math.max(60, Math.round(intervalMin * 60));
    const sleepFn = options.sleep || sleep;
    const maxCycles = options.maxCycles || Infinity;
    let cycle = 1;

    line(`>>> MODE AUTO-LOOP EVENT THANKSGIVING DIAKTIFKAN (${targetMode.toUpperCase()} | Cek tiap ${intervalMin} menit) <<<`);
    line('Bot otomatis menghabiskan Battle Heart & Werewolf Mini-game Bullet, lalu menunggu 15 menit untuk run lagi.');
    line('Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti kembali ke menu.\n');

    while (cycle <= maxCycles) {
        line(`=== THANKSGIVING AUTO-LOOP PUTARAN #${cycle} (${targetMode}) ===`);
        const entry = await runForAccount(user, pass, slotOrId, targetMode, config, options);
        if (entry.ok && entry.result) {
            const bCount = entry.result.battles ?? (entry.result.battle && entry.result.battle.battles) ?? 0;
            const mCount = entry.result.minigames ?? (entry.result.minigame && entry.result.minigame.minigames) ?? 0;
            line(`[PUTARAN #${cycle} SELESAI] Battle: ${bCount}x | Werewolf Mini-game: ${mCount}x`);
        } else if (!entry.ok) {
            line(`[PUTARAN #${cycle} PERINGATAN] ${entry.error || 'Gagal menjalankan putaran ini'}`);
        }

        if (cycle >= maxCycles) break;

        const waitSec = waitSecDefault;
        line(`[SCHEDULER] Energi Event (Heart & Bullet Werewolf) habis. Menunggu ${intervalMin} menit (${formatTime(waitSec)}) lalu run ulang... Tekan Q / Ctrl+C untuk berhenti.`);
        let remain = waitSec;
        while (remain > 0) {
            const step = Math.min(30, remain);
            await sleepFn(step * 1000);
            remain -= step;
            if (remain > 0) line(`[STANDBY] Cek & run ulang Event dalam: ${formatTime(remain)}...`);
        }
        cycle++;
    }
}

function releaseTerminalInput() {
    if (process.stdin.isTTY && process.stdin.setRawMode) {
        try {
            process.stdin.setRawMode(false);
        } catch (_) { }
    }
    try {
        process.stdin.pause();
    } catch (_) { }
}

async function main() {
    c.enableGracefulStop('menu event');
    const parsed = parseCliArgs(process.argv);
    const { mode, subMode, maxBattles, maxMiniGames, enemyId, force, intervalMin } = parsed;

    if (!['status', 'battle', 'minigame', 'werewolf', 'lucky-draw', 'lucky-gatcha', 'full', 'loop'].includes(mode)) {
        throw new Error('Pakai: status | battle [max] | minigame [max] | lucky-draw | full [maxBattle] [maxMini] | loop [mode] [--interval-min 15]');
    }

    const user = process.env.NS_USER;
    const pass = process.env.NS_PASS;
    const slot = process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || '1';
    if (!user || !pass) throw new Error('Butuh NS_USER dan NS_PASS.');

    const config = loadConfig();
    if (mode === 'loop') {
        await runSchedulerLoop(user, pass, slot, subMode, config, { force, intervalMin });
        return;
    }

    const result = await runForAccount(user, pass, slot, mode, config, { maxBattles, maxMiniGames, enemyId, force });
    if (!result.ok) throw new Error(result.error);

    if (mode === 'status') {
        const s = result.result;
        console.log('\n======================================================================');
        console.log('                  STATUS EVENT THANKSGIVING 2026');
        console.log('======================================================================');
        console.log(` Karakter       : ${result.charName} (${result.charId})`);
        console.log(` Battle Heart   : ${s.heart}/${s.heartMax} (Refill: ${formatTime(s.battleRefillRemain)})`);
        console.log(` Werewolf Bullet: ${s.ammo}/${s.bulletMax} (Refill: ${formatTime(s.miniGameRefillRemain)})`);
        console.log('======================================================================\n');
    } else {
        console.log(JSON.stringify({ ok: true, mode, charName: result.charName, battles: result.result.battles ?? result.result.battle?.battles ?? 0, minigames: result.result.minigames ?? result.result.minigame?.minigames ?? 0 }, null, 2));
    }
}

if (require.main === module) {
    main()
        .then(() => {
            releaseTerminalInput();
            process.exit(0);
        })
        .catch(error => {
            console.error('FATAL ' + error.message);
            releaseTerminalInput();
            process.exit(1);
        });
}

module.exports = {
    loadConfig,
    parseStatus,
    isConfigured,
    renderParam,
    parseCliArgs,
    summarizeBattleReward,
    parseMaterialCounts,
    normalizeSkillSet,
    checkWerewolfMaterialSpace,
    summarizeMiniGameRewards,
    diffMaterialProgress,
    claimGunBlastingSkill,
    hasGunBlasting,
    parseLuckyGatchaItems,
    runLuckyGatcha,
    buildBattleEnemyQueue,
    getContext,
    getBattleStatus,
    getMiniGameStatus,
    getStatus,
    executeOneBattle,
    executeOneMiniGame,
    runBattle,
    runMiniGame,
    runForAccount,
    runThanksgivingSession,
    runSchedulerLoop,
    formatTime,
    releaseTerminalInput,
    main
};
