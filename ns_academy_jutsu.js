#!/usr/bin/env node
/** cc: MagnetScript(Razki) */
/**
 * ns_academy_jutsu.js — Auto Learn Elemental Jutsu & Smart Scheduler (Khusus Non-Emblem)
 *
 * Fitur:
 *   1. Khusus Akun Non-Emblem (Free User, accountType === 1):
 *      - Akun Emblem otomatis dilewati dengan aman.
 *   2. Auto Deteksi Elemen Karakter (Wind / Fire / Lightning / Earth / Water, maks 2 elemen Free):
 *      - Membaca elemen dari jutsu yang sudah dimiliki, jutsu yang sedang dilatih, & poin atribut elemen.
 *   3. Hanya Jutsu Tanpa Token (Gold saja, crystal === 0, non-premium, vendor Academy resmi):
 *      - Memprioritaskan jutsu TERBARU (level tertinggi <= level karakter saat ini).
 *      - Jika jutsu terbaru membutuhkan jutsu prasyarat (depend_skill) yang belum dipelajari,
 *        otomatis mempelajari prasyaratnya terlebih dahulu agar jutsu terbaru terbuka.
 *      - Jutsu instan (train_time === 0) langsung dikuasai dalam sekali jalan.
 *   4. Smart Auto-Scheduler (Single Akun & Multi-Akun Non-Emblem):
 *      - Otomatis memanggil CharacterDAO.verifyTrainingSkill saat timer selesai (00:00:00),
 *        mengklaim jutsu yang selesai, membaca ulang level & Gold terbaru, lalu langsung
 *        mempelajari jutsu terbaru berikutnya tanpa jeda sia-sia!
 *
 * Penggunaan CLI:
 *   node ns_academy_jutsu.js status            -> Cek elemen, timer latihan aktif & antrean jutsu
 *   node ns_academy_jutsu.js once              -> Klaim yang selesai + mulai learn jutsu terbaru (1x jalan)
 *   node ns_academy_jutsu.js loop              -> Scheduler otomatis tunggu selesai -> auto learn lagi
 *   node ns_academy_jutsu.js multi             -> Jalankan sekali untuk semua akun Non-Emblem di accounts.txt
 *   node ns_academy_jutsu.js multi-loop        -> Scheduler otomatis semua akun Non-Emblem di accounts.txt
 */
'use strict';

const fs = require('fs');
const path = require('path');
const c = require('./nsclient.js');

const SKILLS_FILE = path.join(__dirname, 'lib', 'academy_skills.json');
const ACCOUNTS_FILE = path.join(__dirname, 'accounts.txt');
const ELEMENTS = ['wind', 'fire', 'lightning', 'earth', 'water'];
const ELEMENT_LABELS = {
    wind: 'Wind (Angin)',
    fire: 'Fire (Api)',
    lightning: 'Lightning (Petir)',
    earth: 'Earth (Tanah)',
    water: 'Water (Air)',
    taijutsu: 'Taijutsu',
    genjutsu: 'Genjutsu'
};
const FREE_MAX_ELEMENTS = 2;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ts = () => '[' + new Date().toTimeString().slice(0, 8) + '] ';
const line = msg => console.log(ts() + msg);

let _cachedSkills = null;
function loadSkillCatalog(file = SKILLS_FILE) {
    if (_cachedSkills && file === SKILLS_FILE) return _cachedSkills;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (file === SKILLS_FILE) _cachedSkills = data;
    return data;
}

function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}j ${m}m ${s}d`;
    if (m > 0) return `${m}m ${s}d`;
    return `${s}d`;
}

function normalizeOwnedSkillSet(charData) {
    const out = new Set();
    const rawList = [
        ...(Array.isArray(charData && charData.character_skill) ? charData.character_skill : []),
        ...(Array.isArray(charData && charData.character_skills) ? charData.character_skills : []),
        ...(Array.isArray(charData && charData.character_equipped_skills) ? charData.character_equipped_skills : [])
    ];
    for (const item of rawList) {
        const raw = String(item && typeof item === 'object' ? (item.skill_id ?? item.skillId ?? item.id ?? '') : item || '').trim();
        if (!raw) continue;
        out.add(raw.startsWith('skill') ? raw : 'skill' + raw);
    }
    return out;
}

function detectCharacterElements(charData, ownedSkills, trainingSkill, catalog, options = {}) {
    const counts = new Map();
    for (const sid of (ownedSkills || [])) {
        const sk = catalog[sid];
        if (sk && ELEMENTS.includes(sk.type)) {
            counts.set(sk.type, (counts.get(sk.type) || 0) + 1);
        }
    }
    if (trainingSkill && trainingSkill.id && catalog[trainingSkill.id]) {
        const tType = catalog[trainingSkill.id].type;
        if (ELEMENTS.includes(tType)) {
            counts.set(tType, (counts.get(tType) || 0) + 1);
        }
    }

    const detected = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([el]) => el)
        .slice(0, FREE_MAX_ELEMENTS);

    if (options.elements && Array.isArray(options.elements)) {
        for (const reqEl of options.elements) {
            const norm = String(reqEl || '').trim().toLowerCase();
            if (ELEMENTS.includes(norm) && !detected.includes(norm) && detected.length < FREE_MAX_ELEMENTS) {
                detected.push(norm);
            }
        }
    }

    if (detected.length < FREE_MAX_ELEMENTS && charData) {
        const attrPairs = ELEMENTS
            .map(el => ({ el, pts: Number(charData[`character_${el}`]) || 0 }))
            .filter(x => x.pts > 0 && !detected.includes(x.el))
            .sort((a, b) => b.pts - a.pts);
        for (const item of attrPairs) {
            if (detected.length >= FREE_MAX_ELEMENTS) break;
            detected.push(item.el);
        }
    }

    return detected;
}

function buildUpgradedGroupSet(ownedSkills, catalog) {
    const groups = new Set();
    for (const sid of (ownedSkills || [])) {
        const sk = catalog[sid];
        if (sk && Number(sk.upgrade_group) > 0) {
            groups.add(Number(sk.upgrade_group));
        }
    }
    return groups;
}

function isSkillAlreadyLearned(skill, ownedSkills, upgradedGroups) {
    if (!skill) return true;
    if (ownedSkills.has(skill.id)) return true;
    if (Number(skill.upgrade_group) > 0 && upgradedGroups.has(Number(skill.upgrade_group))) return true;
    return false;
}

function isEligibleFreeElementalSkill(skill, allowedElements, charLevel) {
    if (!skill) return false;
    if (!allowedElements.includes(skill.type)) return false;
    if (!skill.vendor) return false;
    if (Number(skill.upgrade_skill) !== 0 || Number(skill.development) !== 0) return false;
    if (Number(skill.crystal) > 0) return false;
    if (skill.premium) return false;
    if (Number(skill.level) > Number(charLevel)) return false;
    return true;
}

/**
 * Cari daftar kandidat jutsu elemen (tanpa token, khusus Non-Emblem) hingga level karakter,
 * diurutkan dari level TERTINGGI (jutsu terbaru di levelnya) ke terendah.
 * Jika jutsu terbaru membutuhkan prasyarat (depend_skill) yang belum dipelajari,
 * otomatis menelusuri prasyaratnya agar terbuka berurutan.
 */
function resolveLearnableQueue( state, catalog ) {
    const { elements, level, gold, ownedSkills } = state;
    const upgradedGroups = buildUpgradedGroupSet(ownedSkills, catalog);

    const allEligibleUnlearned = Object.values(catalog)
        .filter(sk => isEligibleFreeElementalSkill(sk, elements, level) && !isSkillAlreadyLearned(sk, ownedSkills, upgradedGroups))
        .sort((a, b) => {
            if (b.level !== a.level) return b.level - a.level;
            const aInst = Number(a.train_time) === 0 ? 0 : 1;
            const bInst = Number(b.train_time) === 0 ? 0 : 1;
            if (aInst !== bInst) return aInst - bInst;
            return a.gold - b.gold;
        });

    const resolveChainRoot = targetSkill => {
        const visited = new Set();
        let cur = targetSkill;
        const chain = [cur];
        while (Number(cur.depend_skill) > 0) {
            const depId = 'skill' + Number(cur.depend_skill);
            if (visited.has(depId)) return null;
            visited.add(depId);
            const depSkill = catalog[depId];
            if (!depSkill) return null;
            if (isSkillAlreadyLearned(depSkill, ownedSkills, upgradedGroups)) {
                break;
            }
            if (!isEligibleFreeElementalSkill(depSkill, elements, level)) {
                return null;
            }
            chain.push(depSkill);
            cur = depSkill;
        }
        return { root: cur, target: targetSkill, chainDepth: chain.length - 1 };
    };

    const unlockedActionable = [];
    const seenRoots = new Set();
    let skippedNoGold = [];

    for (const candidate of allEligibleUnlearned) {
        const resolved = resolveChainRoot(candidate);
        if (!resolved) continue;
        const { root, target, chainDepth } = resolved;
        if (seenRoots.has(root.id)) continue;
        seenRoots.add(root.id);

        if (Number(gold) < Number(root.gold)) {
            skippedNoGold.push(root);
            continue;
        }
        unlockedActionable.push({ skill: root, unlockTarget: chainDepth > 0 ? target : null });
    }

    // Pisahkan jutsu instan (0 jam) yang bisa langsung dipelajari tanpa makan slot timer
    const instantReady = unlockedActionable.filter(x => Number(x.skill.train_time) === 0);
    const timedReady = unlockedActionable.filter(x => Number(x.skill.train_time) > 0);

    return {
        totalRemainingAtLevel: allEligibleUnlearned.length,
        allEligibleUnlearned,
        instantReady,
        timedReady,
        nextPick: instantReady[0] || timedReady[0] || null,
        skippedNoGold
    };
}

function loadAccountsList(file = ACCOUNTS_FILE) {
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8');
    const out = [];
    for (const l of raw.split(/\r?\n/)) {
        const trimmed = l.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes(':')) continue;
        const parts = trimmed.split(':').map(s => s.trim());
        const user = parts[0] || '';
        const pass = parts[1] || '';
        const slotRaw = parts[3] || 'all';
        if (!user || !pass) continue;
        if (slotRaw.includes(',')) {
            for (const sl of slotRaw.split(',').map(s => s.trim()).filter(Boolean)) {
                out.push({ user, pass, slot: sl });
            }
        } else {
            out.push({ user, pass, slot: slotRaw });
        }
    }
    return out;
}

async function fetchCharacterAcademyContext(user, pass, slotOrId, catalog, options = {}) {
    const session = await c.login(user, pass);
    if (!session.ok) {
        throw new Error(`Login gagal (${user}): ${session.message || session.stage}`);
    }

    const accountType = Number(session.accountType) || 1;
    const rl = await c.amf('CharacterDAO.getCharactersList', [session.sessionKey]);
    const chars = (rl && rl.body && Array.isArray(rl.body.result)) ? rl.body.result : [];
    const selected = c.getSelectedChar(chars, slotOrId);
    if (!selected) {
        throw new Error(`Karakter tidak ditemukan pada akun ${user} (slot: ${slotOrId}).`);
    }

    const charId = String(selected[0]);
    const charName = String(selected[1] || ('Char_' + charId));
    const listLevel = Number(selected[2]) || 1;

    if (accountType !== 1) {
        return {
            isEmblem: true,
            accountType,
            user,
            charId,
            charName,
            level: listLevel
        };
    }

    const chRes = await c.getCharacterByIdWithWait(session, charId, {
        maxWaitMs: 45000,
        credentials: { user, pass },
        onCooldown: sec => line(`  [Cooldown] Menunggu ${sec}s sebelum membuka karakter ${charName}...`)
    });
    if (!chRes.ok || !chRes.result || !chRes.gk) {
        throw new Error(`Gagal memuat data karakter ${charName}: ${chRes.error || 'cooldown'}`);
    }

    const activeSession = chRes.session && chRes.session.sessionKey ? chRes.session : session;
    const sessionKey = activeSession.sessionKey;
    const token = activeSession.token || session.token || '';
    const exRes = await c.getExtraDataWithRetry(sessionKey, charId, token, chRes.gk, 3);
    const extra = (exRes && exRes.ok && exRes.result) ? exRes.result : {};

    const ownedSkills = normalizeOwnedSkillSet(chRes.result);
    const trainingSkill = extra.training_skill && extra.training_skill.id
        ? { id: String(extra.training_skill.id), time: Math.max(0, Number(extra.training_skill.time) || 0) }
        : null;
    const level = Number(chRes.result.character_level) || listLevel;
    const gold = Math.max(0, Number(chRes.result.character_gold) || 0);
    const elements = detectCharacterElements(chRes.result, ownedSkills, trainingSkill, catalog, options);

    let amfSeq = 0;
    const nextSequenceHash = () => {
        amfSeq += 1;
        return c.getHash(sessionKey, String(amfSeq));
    };

    return {
        isEmblem: false,
        accountType,
        user,
        sessionKey,
        charId,
        charName,
        level,
        gold,
        ownedSkills,
        trainingSkill,
        elements,
        rawChar: chRes.result,
        nextSequenceHash
    };
}

async function verifyActiveTraining(ctx, catalog) {
    if (!ctx.trainingSkill || !ctx.trainingSkill.id) {
        return { active: false, claimed: null };
    }
    const skillId = ctx.trainingSkill.id;
    const skMeta = catalog[skillId] || { id: skillId, name: skillId, type: '-', level: '?' };

    const res = await c.amf('CharacterDAO.verifyTrainingSkill', [ctx.sessionKey, skillId]);
    const body = (res && res.body) || {};
    if (res.fault || Number(body.status) !== 1) {
        const remainFallback = Math.max(0, Number(ctx.trainingSkill.time) || 0);
        if (remainFallback > 0) {
            return {
                active: true,
                claimed: null,
                training: { id: skillId, name: skMeta.name, type: skMeta.type, level: skMeta.level, remainSec: remainFallback }
            };
        }
        throw new Error(`verifyTrainingSkill (${skillId}) gagal: ${body.error || JSON.stringify(body)}`);
    }

    const remainSec = Math.max(0, Number(body.result) || 0);
    if (remainSec === 0) {
        ctx.ownedSkills.add(skillId);
        ctx.trainingSkill = null;
        return {
            active: false,
            claimed: { id: skillId, name: skMeta.name, type: skMeta.type, level: skMeta.level }
        };
    }

    ctx.trainingSkill = { id: skillId, time: remainSec };
    return {
        active: true,
        claimed: null,
        training: { id: skillId, name: skMeta.name, type: skMeta.type, level: skMeta.level, remainSec }
    };
}

async function runAcademyStepForCharacter(user, pass, slotOrId, options = {}) {
    const catalog = options.catalog || loadSkillCatalog();
    const ctx = await fetchCharacterAcademyContext(user, pass, slotOrId, catalog, options);

    if (ctx.isEmblem) {
        line(`Akun: ${user} [EMBLEM] | Karakter: ${ctx.charName} (Lv.${ctx.level})`);
        line('  └─ [SKIP] Menu Auto Learn Jutsu ini khusus untuk akun Non-Emblem.');
        return {
            ok: true,
            skipped: true,
            skippedReason: 'emblem_account',
            user,
            charId: ctx.charId,
            charName: ctx.charName,
            level: ctx.level,
            learnedInstant: [],
            claimedFinished: null,
            startedTimed: null,
            activeTraining: null,
            remainingCount: 0
        };
    }

    const elText = ctx.elements.length
        ? ctx.elements.map(e => ELEMENT_LABELS[e] || e).join(', ')
        : '(belum ada elemen terdeteksi)';
    line(`Akun: ${user} [NON-EMBLEM] | Karakter: ${ctx.charName} (Lv.${ctx.level} | ID: ${ctx.charId})`);
    line(`  ├─ Elemen Aktif : ${elText} | Gold: ${ctx.gold.toLocaleString('id-ID')}`);

    if (!ctx.elements.length) {
        line('  └─ [INFO] Karakter belum memiliki elemen jutsu. Gunakan --element <wind|fire|lightning|earth|water> untuk memilih elemen awal.');
        return {
            ok: true,
            skipped: true,
            skippedReason: 'no_element_detected',
            user,
            charId: ctx.charId,
            charName: ctx.charName,
            level: ctx.level,
            learnedInstant: [],
            claimedFinished: null,
            startedTimed: null,
            activeTraining: null,
            remainingCount: 0
        };
    }

    let claimedFinished = null;
    if (ctx.trainingSkill) {
        const vRes = await verifyActiveTraining(ctx, catalog);
        if (vRes.claimed) {
            claimedFinished = vRes.claimed;
            line(`  ├─ [SELESAI LATIHAN] ${vRes.claimed.name} (${vRes.claimed.id} | ${vRes.claimed.type.toUpperCase()} Lv.${vRes.claimed.level}) berhasil dikuasai!`);
            ctx.elements = detectCharacterElements(ctx.rawChar, ctx.ownedSkills, null, catalog, options);
        } else if (vRes.active && vRes.training) {
            const qInfo = resolveLearnableQueue(ctx, catalog);
            line(`  ├─ [SEDANG LATIHAN] ${vRes.training.name} (${vRes.training.id} | ${vRes.training.type.toUpperCase()} Lv.${vRes.training.level})`);
            line(`  └─ [Ringkasan Jutsu] Sisa Waktu: ${formatDuration(vRes.training.remainSec)} | Antrean Jutsu Lv.<=${ctx.level}: ${Math.max(0, qInfo.totalRemainingAtLevel - 1)} jutsu lagi`);
            return {
                ok: true,
                skipped: false,
                user,
                charId: ctx.charId,
                charName: ctx.charName,
                level: ctx.level,
                gold: ctx.gold,
                elements: ctx.elements,
                learnedInstant: [],
                claimedFinished: null,
                startedTimed: null,
                activeTraining: vRes.training,
                remainingCount: Math.max(0, qInfo.totalRemainingAtLevel - 1)
            };
        }
    }

    if (options.statusOnly) {
        const qInfo = resolveLearnableQueue(ctx, catalog);
        return {
            ok: true,
            skipped: false,
            user,
            charId: ctx.charId,
            charName: ctx.charName,
            level: ctx.level,
            gold: ctx.gold,
            elements: ctx.elements,
            ownedCount: ctx.ownedSkills.size,
            claimedFinished,
            activeTraining: null,
            queueInfo: qInfo
        };
    }

    const learnedInstant = [];
    let startedTimed = null;
    let activeTraining = null;

    while (true) {
        const qInfo = resolveLearnableQueue(ctx, catalog);
        if (!qInfo.nextPick) {
            if (qInfo.skippedNoGold.length > 0) {
                const topNeed = qInfo.skippedNoGold[0];
                line(`  └─ [Ringkasan Jutsu] Gold belum cukup untuk ${topNeed.name} (Lv.${topNeed.level} | Butuh ${topNeed.gold.toLocaleString('id-ID')} Gold, Saldo ${ctx.gold.toLocaleString('id-ID')} Gold).`);
            } else {
                line(`  └─ [Ringkasan Jutsu] Semua jutsu elemen tanpa token s/d Lv.${ctx.level} sudah dikuasai!${learnedInstant.length ? ` (+${learnedInstant.length} instan baru)` : ''}`);
            }
            return {
                ok: true,
                skipped: false,
                allLearnedAtLevel: qInfo.skippedNoGold.length === 0,
                insufficientGold: qInfo.skippedNoGold.length > 0,
                user,
                charId: ctx.charId,
                charName: ctx.charName,
                level: ctx.level,
                gold: ctx.gold,
                elements: ctx.elements,
                learnedInstant,
                claimedFinished,
                startedTimed: null,
                activeTraining: null,
                remainingCount: qInfo.totalRemainingAtLevel
            };
        }

        const { skill, unlockTarget } = qInfo.nextPick;
        if (unlockTarget) {
            line(`  ├─ [PRASYARAT] Membuka syarat untuk ${unlockTarget.name} (Lv.${unlockTarget.level}) -> pelajari ${skill.name} (Lv.${skill.level}) dulu`);
        }

        const seqHash = ctx.nextSequenceHash();
        const trainRes = await c.amf('CharacterDAO.trainSkill', [ctx.sessionKey, skill.id, seqHash]);
        const body = (trainRes && trainRes.body) || {};
        if (trainRes.fault || Number(body.status) !== 1 || Number(body.result) < 0) {
            const errMsg = String(body.error || body.message || JSON.stringify(body));
            line(`  └─ [PERINGATAN] Gagal memulai learn ${skill.name} (${skill.id}): ${errMsg}`);
            return {
                ok: false,
                error: errMsg,
                user,
                charId: ctx.charId,
                charName: ctx.charName,
                level: ctx.level,
                learnedInstant,
                claimedFinished,
                startedTimed: null,
                activeTraining: null
            };
        }

        const trainSeconds = Math.max(0, Number(body.result) || 0);
        ctx.gold = Math.max(0, ctx.gold - Number(skill.gold || 0));

        if (trainSeconds === 0) {
            ctx.ownedSkills.add(skill.id);
            learnedInstant.push({ id: skill.id, name: skill.name, type: skill.type, level: skill.level, gold: skill.gold });
            line(`  ├─ [LEARN INSTAN] ${skill.name} (${skill.id} | ${skill.type.toUpperCase()} Lv.${skill.level}) — -${skill.gold.toLocaleString('id-ID')} Gold`);
            await sleep(450);
            continue;
        }

        startedTimed = { id: skill.id, name: skill.name, type: skill.type, level: skill.level, gold: skill.gold, remainSec: trainSeconds };
        activeTraining = { id: skill.id, name: skill.name, type: skill.type, level: skill.level, remainSec: trainSeconds };
        const remainAfter = Math.max(0, qInfo.totalRemainingAtLevel - 1);
        line(`  ├─ [MULAI LEARN] ${skill.name} (${skill.id} | ${skill.type.toUpperCase()} Lv.${skill.level}) — -${skill.gold.toLocaleString('id-ID')} Gold`);
        line(`  └─ [Ringkasan Jutsu] Durasi Latihan: ${formatDuration(trainSeconds)} | Sisa Antrean Lv.<=${ctx.level}: ${remainAfter} jutsu`);
        return {
            ok: true,
            skipped: false,
            user,
            charId: ctx.charId,
            charName: ctx.charName,
            level: ctx.level,
            gold: ctx.gold,
            elements: ctx.elements,
            learnedInstant,
            claimedFinished,
            startedTimed,
            activeTraining,
            remainingCount: remainAfter
        };
    }
}

async function printAcademyStatus(user, pass, slotOrId, options = {}) {
    const catalog = options.catalog || loadSkillCatalog();
    const ctx = await fetchCharacterAcademyContext(user, pass, slotOrId, catalog, options);

    console.log('\n======================================================================');
    console.log('          STATUS ACADEMY AUTO LEARN JUTSU (NON-EMBLEM)');
    console.log('======================================================================');
    console.log(` Akun             : ${user} (${ctx.isEmblem ? 'EMBLEM' : 'NON-EMBLEM / FREE'})`);
    console.log(` Karakter         : ${ctx.charName} (Lv.${ctx.level} | ID: ${ctx.charId})`);
    if (ctx.isEmblem) {
        console.log(' Status           : Menu ini khusus akun Non-Emblem (dilewati).');
        console.log('======================================================================\n');
        return;
    }

    let activeTraining = null;
    if (ctx.trainingSkill) {
        const vRes = await verifyActiveTraining(ctx, catalog);
        if (vRes.claimed) {
            console.log(` Klaim Otomatis   : ${vRes.claimed.name} (${vRes.claimed.id}) SELESAI & DIKLAIM!`);
        } else if (vRes.active) {
            activeTraining = vRes.training;
        }
    }

    const qInfo = resolveLearnableQueue(ctx, catalog);
    const elText = ctx.elements.length ? ctx.elements.map(e => ELEMENT_LABELS[e] || e).join(', ') : '-';
    console.log(` Elemen Karakter  : ${elText}`);
    console.log(` Saldo Gold       : ${ctx.gold.toLocaleString('id-ID')} Gold`);
    if (activeTraining) {
        console.log(` Sedang Dipelajari: ${activeTraining.name} (${activeTraining.id} | ${activeTraining.type.toUpperCase()} Lv.${activeTraining.level})`);
        console.log(` Sisa Waktu Timer : ${formatDuration(activeTraining.remainSec)}`);
    } else {
        console.log(' Sedang Dipelajari: Tidak ada (Slot latihan kosong / siap learn)');
    }
    console.log(` Sisa Jutsu Lv.${String(ctx.level).padEnd(3)}: ${qInfo.totalRemainingAtLevel} jutsu elemen tanpa token belum dipelajari`);

    if (qInfo.allEligibleUnlearned.length > 0) {
        console.log('----------------------------------------------------------------------');
        console.log(' Prioritas Jutsu Terbaru Berikutnya (Tanpa Token):');
        qInfo.allEligibleUnlearned.slice(0, 6).forEach((sk, idx) => {
            const depNote = sk.depend_skill > 0 && !ctx.ownedSkills.has('skill' + sk.depend_skill)
                ? ` [Butuh skill${sk.depend_skill}]`
                : '';
            const tLabel = sk.train_time > 0 ? `${sk.train_time}j` : 'Instan';
            console.log(`   ${idx + 1}. [Lv.${String(sk.level).padStart(2, ' ')}] ${sk.name} (${sk.id} | ${sk.type}) — ${sk.gold.toLocaleString('id-ID')} Gold | ${tLabel}${depNote}`);
        });
    }
    console.log('======================================================================\n');
}

async function waitCountdownSeconds(waitSec, label, sleepFn = sleep) {
    let remain = Math.max(1, Math.ceil(Number(waitSec) || 1));
    line(`[SCHEDULER] Menunggu ${formatDuration(remain)} hingga ${label}. Tekan [Q] / [Ctrl+C] untuk berhenti.`);
    while (remain > 0) {
        const step = remain > 3600 ? 300 : (remain > 300 ? 60 : Math.min(15, remain));
        await sleepFn(step * 1000);
        remain -= step;
        if (remain > 0) {
            line(`  [STANDBY JUTSU] ${label} selesai dalam ${formatDuration(remain)}...`);
        }
    }
}

async function runSingleScheduler(user, pass, slotOrId, options = {}) {
    c.enableGracefulStop('menu academy jutsu');
    const sleepFn = options.sleep || sleep;
    const idleCheckMin = Math.max(1, Number(options.idleCheckMin) || 15);
    const maxCycles = options.maxCycles || Infinity;
    let cycle = 1;

    console.log('\n======================================================================');
    console.log('     SCHEDULER AUTO LEARN JUTSU ELEMEN (KHUSUS AKUN NON-EMBLEM)');
    console.log('======================================================================');
    console.log('  Alur: Klaim jutsu selesai -> Learn jutsu elemen terbaru (tanpa token)');
    console.log('        -> Tunggu timer selesai presisi -> Otomatis learn jutsu berikutnya!');
    console.log('  Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk kembali ke menu.');
    console.log('======================================================================\n');

    while (cycle <= maxCycles) {
        line(`=== PUTARAN CEK JUTSU #${cycle} ===`);
        let res;
        try {
            res = await runAcademyStepForCharacter(user, pass, slotOrId, options);
        } catch (err) {
            line(`  [ERROR] ${err.message}. Coba ulang dalam 60 detik...`);
            if (cycle >= maxCycles) break;
            await sleepFn(60000);
            cycle++;
            continue;
        }

        if (res.skippedReason === 'emblem_account' || res.skippedReason === 'no_element_detected') {
            break;
        }
        if (cycle >= maxCycles) break;

        if (res.activeTraining && res.activeTraining.remainSec > 0) {
            const bufferSec = 4;
            const totalWait = res.activeTraining.remainSec + bufferSec;
            await waitCountdownSeconds(
                totalWait,
                `${res.charName}: ${res.activeTraining.name} (Lv.${res.activeTraining.level})`,
                sleepFn
            );
        } else {
            const waitSec = idleCheckMin * 60;
            const reasonLabel = res.insufficientGold
                ? `menunggu Gold bertambah (${res.charName})`
                : `cek kenaikan level baru (${res.charName} Lv.${res.level})`;
            await waitCountdownSeconds(waitSec, reasonLabel, sleepFn);
        }
        cycle++;
    }
}

async function expandNonEmblemTargets(rawAccounts) {
    const targets = [];
    const seen = new Set();

    for (const acc of rawAccounts) {
        const sl = String(acc.slot || 'all').trim().toLowerCase();
        const isAll = sl === '' || sl === 'all' || sl === '*';

        try {
            const s = await c.login(acc.user, acc.pass);
            if (!s.ok) {
                line(`  [!] Login gagal untuk ${acc.user}: ${s.message || s.stage}`);
                continue;
            }
            if (Number(s.accountType) === 2) {
                line(`  [SKIP] ${acc.user} terdeteksi akun EMBLEM — dilewati.`);
                await sleep(800);
                continue;
            }
            const rl = await c.amf('CharacterDAO.getCharactersList', [s.sessionKey]);
            const chars = (rl && rl.body && Array.isArray(rl.body.result)) ? rl.body.result : [];
            if (!chars.length) continue;

            if (isAll) {
                chars.forEach((ch, idx) => {
                    const key = `${acc.user.toLowerCase()}:${ch[0]}`;
                    if (seen.has(key)) return;
                    seen.add(key);
                    targets.push({ user: acc.user, pass: acc.pass, slot: String(idx + 1), charId: String(ch[0]), charName: String(ch[1] || '') });
                });
            } else {
                const picked = c.getSelectedChar(chars, acc.slot);
                if (picked) {
                    const key = `${acc.user.toLowerCase()}:${picked[0]}`;
                    if (!seen.has(key)) {
                        seen.add(key);
                        targets.push({ user: acc.user, pass: acc.pass, slot: String(chars.indexOf(picked) + 1), charId: String(picked[0]), charName: String(picked[1] || '') });
                    }
                }
            }
        } catch (err) {
            line(`  [!] Gagal mendeteksi akun ${acc.user}: ${err.message}`);
        }
        await sleep(1200);
    }
    return targets;
}

async function runMultiNonEmblemOnce(options = {}) {
    const rawAccounts = options.rawAccounts || loadAccountsList();
    if (!rawAccounts.length) {
        line('File accounts.txt kosong atau belum ditemukan.');
        return [];
    }
    line(`Memindai akun Non-Emblem dari accounts.txt (${rawAccounts.length} baris)...`);
    const targets = options.preTargets || await expandNonEmblemTargets(rawAccounts);
    if (!targets.length) {
        line('Tidak ada karakter Non-Emblem yang ditemukan di accounts.txt.');
        return [];
    }

    console.log('\n======================================================================');
    console.log(`   AUTO LEARN JUTSU NON-EMBLEM MULTI-AKUN (${targets.length} Karakter Free)`);
    console.log('======================================================================\n');

    const results = [];
    const lastAccTime = new Map();
    for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const prev = lastAccTime.get(t.user.toLowerCase());
        if (prev) {
            const elapsed = Date.now() - prev;
            if (elapsed < 21000) {
                const waitMs = 21000 - elapsed;
                line(`  [Cooldown] Menunggu ${(waitMs / 1000).toFixed(1)}s sebelum slot berikutnya di akun ${t.user}...`);
                await sleep(waitMs);
            }
        }
        try {
            const r = await runAcademyStepForCharacter(t.user, t.pass, t.charId || t.slot, options);
            results.push(r);
        } catch (err) {
            line(`  [GAGAL] ${t.user} (${t.charName || t.slot}): ${err.message}`);
            results.push({ ok: false, user: t.user, charName: t.charName, error: err.message });
        }
        lastAccTime.set(t.user.toLowerCase(), Date.now());
        if (i < targets.length - 1) await sleep(1800);
    }

    console.log('\n======================================================================');
    console.log('             RINGKASAN AUTO LEARN JUTSU MULTI-AKUN');
    console.log('======================================================================');
    results.forEach((r, idx) => {
        const nameCol = `${r.user} (${r.charName || '-'})`.padEnd(28);
        let detail = '-';
        if (!r.ok) detail = `GAGAL: ${r.error}`;
        else if (r.activeTraining) detail = `Aktif: ${r.activeTraining.name} (Lv.${r.activeTraining.level}) | Sisa ${formatDuration(r.activeTraining.remainSec)}`;
        else if (r.allLearnedAtLevel) detail = `Tuntas s/d Lv.${r.level}`;
        else if (r.insufficientGold) detail = 'Menunggu Gold cukup';
        console.log(`  ${idx + 1}. ${nameCol} -> ${detail}`);
    });
    console.log('======================================================================\n');

    return { targets, results };
}

async function runMultiNonEmblemLoop(options = {}) {
    c.enableGracefulStop('menu academy multi-akun');
    const sleepFn = options.sleep || sleep;
    const idleCheckMin = Math.max(1, Number(options.idleCheckMin) || 15);
    const rawAccounts = options.rawAccounts || loadAccountsList();
    if (!rawAccounts.length) {
        line('File accounts.txt kosong atau belum ditemukan.');
        return;
    }

    line(`Memindai akun Non-Emblem dari accounts.txt (${rawAccounts.length} baris)...`);
    const targets = await expandNonEmblemTargets(rawAccounts);
    if (!targets.length) {
        line('Tidak ada karakter Non-Emblem yang ditemukan di accounts.txt.');
        return;
    }

    let cycle = 1;
    while (true) {
        line(`=== MULTI-AKUN JUTSU SCHEDULER PUTARAN #${cycle} ===`);
        const { results } = await runMultiNonEmblemOnce({ ...options, preTargets: targets });

        const activeTimers = results
            .filter(r => r && r.ok && r.activeTraining && r.activeTraining.remainSec > 0)
            .sort((a, b) => a.activeTraining.remainSec - b.activeTraining.remainSec);

        if (activeTimers.length > 0) {
            const soonest = activeTimers[0];
            const waitSec = soonest.activeTraining.remainSec + 5;
            await waitCountdownSeconds(
                waitSec,
                `${soonest.user} (${soonest.charName}): ${soonest.activeTraining.name}`,
                sleepFn
            );
        } else {
            await waitCountdownSeconds(idleCheckMin * 60, 'cek ulang kenaikan level / Gold semua akun Non-Emblem', sleepFn);
        }
        cycle++;
    }
}

function parseAcademyArgs(argv) {
    const args = argv.slice(2);
    let mode = 'once';
    const elements = [];
    let idleCheckMin = 15;

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '--element' || a === '--elements') && args[i + 1]) {
            elements.push(...String(args[++i]).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
        } else if ((a === '--interval' || a === '--interval-min') && args[i + 1]) {
            const v = Number(args[++i]);
            if (Number.isFinite(v) && v > 0) idleCheckMin = v;
        } else if (a === '--loop') {
            mode = mode === 'multi' ? 'multi-loop' : 'loop';
        } else if (!a.startsWith('-')) {
            mode = a.toLowerCase();
        }
    }
    return { mode, elements, idleCheckMin };
}

async function main() {
    const { mode, elements, idleCheckMin } = parseAcademyArgs(process.argv);
    const opts = { elements, idleCheckMin };

    if (mode === 'multi') {
        c.enableGracefulStop('menu academy multi');
        await runMultiNonEmblemOnce(opts);
        return;
    }
    if (mode === 'multi-loop' || mode === 'multiloop') {
        await runMultiNonEmblemLoop(opts);
        return;
    }

    const user = process.env.NS_USER;
    const pass = process.env.NS_PASS;
    const slot = process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT || '1';
    if (!user || !pass) {
        throw new Error('Butuh NS_USER dan NS_PASS (login terlebih dahulu via nscc.bat).');
    }

    if (mode === 'status') {
        await printAcademyStatus(user, pass, slot, opts);
    } else if (mode === 'loop' || mode === 'scheduler') {
        await runSingleScheduler(user, pass, slot, opts);
    } else {
        c.enableGracefulStop('menu academy jutsu');
        await runAcademyStepForCharacter(user, pass, slot, opts);
    }
}

if (require.main === module) {
    main()
        .then(() => process.exit(0))
        .catch(err => {
            console.error('FATAL ' + (err.message || err));
            process.exit(1);
        });
}

module.exports = {
    loadSkillCatalog,
    formatDuration,
    normalizeOwnedSkillSet,
    detectCharacterElements,
    buildUpgradedGroupSet,
    isSkillAlreadyLearned,
    isEligibleFreeElementalSkill,
    resolveLearnableQueue,
    fetchCharacterAcademyContext,
    verifyActiveTraining,
    runAcademyStepForCharacter,
    printAcademyStatus,
    runSingleScheduler,
    runMultiNonEmblemOnce,
    runMultiNonEmblemLoop,
    parseAcademyArgs
};
