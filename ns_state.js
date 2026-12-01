#!/usr/bin/env node
/** cc: MagnetScript(Razki) */
/**
 * ns_state.js — Cek Status Lengkap Karakter Ninja Saga
 * (Level, XP, Gold, Token, Rank & Level Cap, Status Ujian, Hunting House & Eudemon Dragon)
 */
'use strict';

const c = require('./nsclient.js');
const { summarizeDailyLoginStatusFromExtra } = require('./ns_daily_login.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const RANK_NAMES = {
    0: 'Academy Student',
    1: 'Genin',
    2: 'Chunin',
    3: 'Tensai Chunin',
    4: 'Jounin',
    5: 'Tensai Jounin',
    6: 'Special Jounin',
    7: 'Tensai Special Jounin',
    8: 'Tutor / Sennin',
    9: 'Senior Tutor'
};

const RANK_CAPS = {
    1: 20, // Genin cap = 20
    2: 40, // Chunin cap = 40
    3: 40,
    4: 60, // Jounin cap = 60
    5: 60,
    6: 80, // Special Jounin cap = 80
    7: 80,
    8: 100, // Tutor cap = 100
    9: 100
};

function countItemInString(rawStr, itemId) {
    if (!rawStr) return 0;
    const target = String(itemId).replace(/^item/, '');
    for (const part of String(rawStr).split(',')) {
        const [k, v] = part.trim().split(':');
        if (k === 'item' + target || k === target) {
            return parseInt(v, 10) || 0;
        }
    }
    return 0;
}

(async () => {
    c.enableGracefulStop('menu bot');
    const u = process.env.NS_USER;
    const p = process.env.NS_PASS;
    if (!u || !p) {
        console.log('[!] Butuh NS_USER dan NS_PASS di environment.');
        process.exit(1);
    }

    let s = await c.login(u, p);
    if (!s.ok) {
        console.log('LOGIN GAGAL: ' + s.stage + ' (' + (s.message || s.body || 'status ' + s.http) + ')');
        process.exit(2);
    }

    const rl = await c.amf('CharacterDAO.getCharactersList', [s.sessionKey]);
    const chars = (rl && rl.body && Array.isArray(rl.body.result)) ? rl.body.result : [];
    const row = c.getSelectedChar(chars, process.env.NS_CHAR_ID || process.env.NS_CHAR_SLOT);
    if (!row) {
        console.log('ERROR: Karakter tidak ditemukan.');
        process.exit(3);
    }

    const charId = row[0];
    const chRes = await c.getCharacterByIdWithWait(s, charId, {
        maxWaitMs: 45000,
        credentials: { user: u, pass: p },
        onCooldown: sec => console.log(`[Cooldown] Menunggu ${sec}s sebelum membaca data karakter...`)
    });
    if (!chRes.ok || !chRes.result) {
        console.log('ERROR: Gagal membaca data karakter dari server: ' + (chRes.error || 'cooldown'));
        process.exit(4);
    }
    if (chRes.session && chRes.session.sessionKey) s = chRes.session;
    const x = chRes.result;

    const charName = x.character_name || row[1];
    const level = Number(x.character_level) || Number(row[2]) || 1;
    const xp = Number(x.character_xp) || 0;
    const gold = Number(x.character_gold) || 0;
    const tokens = Number(s.tokens !== undefined ? s.tokens : (s.raw && s.raw.result && s.raw.result[2]) || 0);
    const isEmblem = Boolean(s.isEmblem || Number(s.accountType) === 2);
    const rank = Number(x.character_rank || 1);
    const rankName = RANK_NAMES[rank] || ('Rank ' + rank);
    const rankCap = RANK_CAPS[rank] || 100;
    const gender = Number(x.character_gender) === 0 ? 'Pria' : 'Wanita';

    // Periksa status ujian berdasarkan rank dan level
    let examStatus = 'Lulus semua ujian sesuai rank saat ini.';
    if (level >= 80 && rank < 8) {
        examStatus = 'PERLU UJIAN SENNIN / TUTOR (Level 80 Cap)!';
    } else if (level >= 60 && rank < 6) {
        examStatus = 'PERLU UJIAN SPECIAL JOUNIN (Level 60 Cap)!';
    } else if (level >= 40 && rank < 4) {
        examStatus = 'PERLU UJIAN JOUNIN (Level 40 Cap)!';
    } else if (level >= 20 && rank < 2) {
        examStatus = 'PERLU UJIAN CHUNIN (Level 20 Cap)!';
    }

    // Parsing Currency & Material
    const cur = {};
    String(x.character_common_currency || '').split(',').forEach(p => {
        const [a, b] = p.split(':');
        if (a) cur[a] = +b;
    });
    const mat = {};
    String(x.character_material || '').split(',').forEach(p => {
        const [a, b] = p.split(':');
        if (a) mat[a] = +b;
    });

    const tickets = countItemInString(x.character_item, '509') || countItemInString(x.character_material, '509');

    console.log('\n======================================================================');
    console.log('                     INFORMASI STATUS KARAKTER');
    console.log('======================================================================');
    console.log(` Akun         : ${s.username} (Player ID: ${s.playerId}) | Tipe: ${isEmblem ? 'Emblem User' : 'Free User'}`);
    console.log(` Karakter     : ${charName} (ID: ${charId}) | Gender: ${gender}`);
    console.log(` Level        : Lv ${level} (Maks Cap Rank: Lv ${rankCap})`);
    console.log(` Rank         : ${rankName} [Rank ID: ${rank}]`);
    console.log(` Status Ujian : ${examStatus}`);
    console.log('----------------------------------------------------------------------');
    console.log(` Gold         : ${gold.toLocaleString('id-ID')}`);
    console.log(` Tokens       : ${tokens.toLocaleString('id-ID')} Tokens`);
    console.log(` Total XP     : ${xp.toLocaleString('id-ID')}`);
    console.log('----------------------------------------------------------------------');

    // Hunting Passport & Material
    console.log(' Item & Material Penting:');
    console.log(`   - Hunting Passport (item509)   : ${tickets} Tiket`);
    const tgCoin = mat[925] !== undefined ? mat[925] : (cur[925] !== undefined ? cur[925] : '-');
    const tgWolf = mat[923] !== undefined ? mat[923] : (cur[923] !== undefined ? cur[923] : '-');
    const tgPowder = mat[924] !== undefined ? mat[924] : (cur[924] !== undefined ? cur[924] : '-');
    console.log(`   - Turkey Coin (item925)        : ${tgCoin}`);
    console.log(`   - Wolf Teeth (item923)         : ${tgWolf} | Gunpowder (item924): ${tgPowder}`);

    // Senjutsu Missions
    const mis = String(x.character_mission || '');
    const cariMsn = (m) => (mis.match(new RegExp('(^|,)' + m + ':([0-9:]+)')) || [])[2] || 'Belum';
    console.log('\n Status Misi Senjutsu / SS:');
    const ssMissions = ['279', '280', '281', '282', '283', '284', '285'];
    const ssOut = ssMissions.map(m => `msn${m}: ${cariMsn(m)}`).join('  ');
    console.log(`   ${ssOut}`);

    // Daily Login, Calendar, Scratch, & Daily Token Status
    try {
        const exRes = await c.getExtraDataWithRetry(s.sessionKey, charId, s.token, String(chRes.gk || ''), 2);
        if (exRes && exRes.ok && exRes.result) {
            const dl = summarizeDailyLoginStatusFromExtra(exRes.result, {
                isEmblem,
                accountType: s.accountType,
                level,
                rank
            });
            let calText = dl.dailyCalendar.stampAvailableFlag ? 'Stamp tersedia' : 'Tercatat hari ini';
            try {
                const calRes = await c.amf('NewDailyRewardStamp2017.getStatus', [s.sessionKey, 'en']);
                const cb = (calRes && calRes.body) || {};
                if (!calRes.fault && (Number(cb.status) === 1 || Array.isArray(cb.loginDay))) {
                    const days = Array.isArray(cb.loginDay) ? cb.loginDay.filter(d => String(d) === '1').length : 0;
                    const ready = Array.isArray(cb.claimReward) ? cb.claimReward.filter(v => String(v) === '1').length : 0;
                    const done = Array.isArray(cb.claimReward) ? cb.claimReward.filter(v => String(v) === '2').length : 0;
                    calText = `${days} hari login bulan ini | Milestone siap klaim: ${ready} (selesai: ${done}/6)`;
                }
            } catch (_) { }

            console.log('\n Status Klaim Harian (Login / Calendar / Scratch / Token):');
            console.log(`   - Absen Login 5 Hari  : ${dl.dailyAttendance.available ? `SIAP DIKLAIM (Hari ke-${dl.dailyAttendance.dayIndex})` : 'Sudah diklaim hari ini'}`);
            console.log(`   - Daily Calendar      : ${calText}`);
            console.log(`   - Free Scratch Card   : ${dl.scratchCard.unlocked ? `${dl.scratchCard.freeRemainingExtra}x gratis tersisa` : 'Terkunci (< Lv 8)'}`);
            console.log(`   - Daily Token Emblem  : ${dl.dailyTokens.emblemTokenAvailable ? `SIAP DIKLAIM (+${dl.dailyTokens.emblemTokenAmount} Token)` : (isEmblem ? 'Sudah diklaim hari ini' : 'Khusus Emblem / Trial')}`);
            if (isEmblem) {
                console.log(`   - Emblem +1 Level Up  : ${dl.dailyTokens.emblemLevelUpAvailable ? 'SIAP DIKLAIM (+1 Level Gratis)' : (level >= 80 ? 'Batas fitur < Lv 80' : 'Sudah diklaim / tertahan cap ujian')}`);
            }
            console.log(`   - Daily Lucky Spin    : ${dl.dailyTokens.luckySpinRemaining}x spin gratis tersisa`);
        }
    } catch (_) { }

    // Hunting House, Eudemon Dragon & Thanksgiving 2026 Status
    try {
        const hh = await c.amf('ItemDAO.getCharacterHuntingList', [s.sessionKey]);
        if (hh.body && Number(hh.body.status) === 1) {
            const canClaim = Boolean(hh.body.get_hunting_passport);
            console.log(`\n Hunting House : Klaim Tiket Harian = ${canClaim ? 'SIAP DIKLAIM (+5 Free / +10 Emblem)' : 'Sudah diklaim hari ini'}`);
        }
    } catch (_) { }

    try {
        const eg = await c.amf('EudemonGarden.getHuntingStatus', [s.sessionKey]);
        if (eg.body && eg.body.result && Array.isArray(eg.body.result.room)) {
            const rooms = eg.body.result.room;
            const totalTries = rooms.reduce((acc, r) => acc + (Number(r.time) || 0), 0);
            console.log(` Eudemon Dragon: Sisa total ${totalTries}x kesempatan battle hari ini dari ${rooms.length} room`);
        }
    } catch (_) { }

    try {
        const fmtSec = sec => {
            const m = Math.floor(sec / 60);
            const sRemain = sec % 60;
            return m > 0 ? `${m}m ${sRemain}s` : `${sRemain}s`;
        };
        const tgBattle = await c.amf('Thanksgiving2015.getBattleStatus', [s.sessionKey]);
        if (tgBattle.body && tgBattle.body.result) {
            const rHeart = tgBattle.body.result.remain_heart || 0;
            const mHeart = tgBattle.body.result.heart_max || 5;
            const rRefill = tgBattle.body.result.heart_refill_remain || 0;
            console.log(` Thanksgiving Battle  : Sisa ${rHeart}/${mHeart} Hearts (Refill: ${fmtSec(rRefill)}) | ${rHeart > 0 ? 'SIAP BATTLE' : 'Menunggu refill'}`);
        }
        const tgMini = await c.amf('Thanksgiving2015.getMiniGameStatus', [s.sessionKey]);
        if (tgMini.body && tgMini.body.result) {
            const rBullet = tgMini.body.result.remain_heart || 0;
            const mBullet = tgMini.body.result.heart_max || 5;
            const rRefill = tgMini.body.result.heart_refill_remain || 0;
            console.log(` Thanksgiving Werewolf: Sisa ${rBullet}/${mBullet} Bullets (Refill: ${fmtSec(rRefill)}) | ${rBullet > 0 ? 'SIAP MINI-GAME' : 'Menunggu refill'}`);
        }
        const xmasBattle = await c.amf('ChristmasEvent2014.getBattleStatus', [s.sessionKey]);
        if (xmasBattle.body && xmasBattle.body.result) {
            const xHeart = xmasBattle.body.result.remain_heart || 0;
            const xMax = xmasBattle.body.result.heart_max || (isEmblem ? 8 : 5);
            const xKey = xmasBattle.body.result.key_number || 0;
            const xRefill = xmasBattle.body.result.heart_refill_remain || 0;
            console.log(` Christmas Battle     : Sisa ${xHeart}/${xMax} Hearts | Key of Limbo: ${xKey} (Refill: ${fmtSec(xRefill)})`);
        }
        const xmasMini = await c.amf('ChristmasEvent2015.getMiniGameStatus', [s.sessionKey]);
        if (xmasMini.body && xmasMini.body.result) {
            const xStocking = xmasMini.body.result.remain_heart || 0;
            const xStockMax = xmasMini.body.result.heart_max || (isEmblem ? 8 : 5);
            const xStockRefill = xmasMini.body.result.heart_refill_remain || 0;
            console.log(` Christmas Mini-game  : Sisa ${xStocking}/${xStockMax} Stockings (Refill: ${fmtSec(xStockRefill)})`);
        }
        const xmasGacha = await c.amf('Gashapon.returnGashaponPool', [s.sessionKey, 'christmas2014']);
        if (xmasGacha.body && Number(xmasGacha.body.status) === 1) {
            const xCoin = Number(xmasGacha.body.gacha_coin) || 0;
            console.log(` Christmas Gacha Coin : ${xCoin} Coin (${Math.floor(xCoin / 5)}x Draw @ 5 Coin)`);
        }
    } catch (_) { }

    console.log('======================================================================\n');
    process.exit(0);
})().catch(e => {
    console.log('FATAL: ' + (e.message || e));
    process.exit(1);
});
