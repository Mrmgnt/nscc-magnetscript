'use strict';

const assert = require('assert');
const {
    loadSkillCatalog,
    formatDuration,
    normalizeOwnedSkillSet,
    detectCharacterElements,
    resolveLearnableQueue,
    parseAcademyArgs
} = require('./ns_academy_jutsu.js');

const catalog = loadSkillCatalog();
assert.ok(Object.keys(catalog).length >= 900, 'Skill catalog harus memuat seluruh skill game');
assert.strictEqual(catalog.skill623.name, 'Vacuum Bomb');
assert.strictEqual(catalog.skill623.gold, 1200000);
assert.strictEqual(catalog.skill623.crystal, 0);
assert.strictEqual(catalog.skill623.type, 'wind');

assert.strictEqual(formatDuration(45), '45d');
assert.strictEqual(formatDuration(125), '2m 5d');
assert.strictEqual(formatDuration(7265), '2j 1m 5d');

const owned = normalizeOwnedSkillSet({
    character_skill: ['6', '13', '17'],
    character_skills: ['skill3', '652']
});
assert.ok(owned.has('skill6'));
assert.ok(owned.has('skill13'));
assert.ok(owned.has('skill3'));

// Deteksi elemen dari skill dimiliki + poin atribut (maks 2 elemen Non-Emblem)
const elems = detectCharacterElements(
    { character_wind: 25, character_water: 10, character_fire: 5 },
    owned,
    null,
    catalog
);
assert.deepStrictEqual(elems, ['wind', 'water']);

// Prioritas jutsu terbaru di level karakter + resolusi prasyarat otomatis + filter non-token & non-premium
const qLv20 = resolveLearnableQueue(
    {
        elements: ['wind'],
        level: 20,
        gold: 500000,
        ownedSkills: new Set(['skill6', 'skill13', 'skill17'])
    },
    catalog
);
assert.ok(qLv20.totalRemainingAtLevel > 0);
assert.ok(qLv20.nextPick && qLv20.nextPick.skill);
assert.strictEqual(qLv20.nextPick.skill.type, 'wind');
assert.strictEqual(qLv20.nextPick.skill.crystal, 0);
assert.strictEqual(qLv20.nextPick.skill.premium, false);
assert.ok(qLv20.nextPick.skill.level <= 20);

// Jika semua jutsu instan sudah dimiliki, pilih jutsu berdurasi dengan level tertinggi (atau prasyaratnya)
const allInstantWindOwned = new Set(
    Object.values(catalog)
        .filter(sk => sk.type === 'wind' && sk.vendor && sk.crystal === 0 && !sk.premium && sk.train_time === 0 && sk.level <= 30)
        .map(sk => sk.id)
);
const qTimed = resolveLearnableQueue(
    {
        elements: ['wind'],
        level: 30,
        gold: 500000,
        ownedSkills: allInstantWindOwned
    },
    catalog
);
assert.ok(qTimed.nextPick && qTimed.nextPick.skill.train_time > 0);
// Pastikan prasyarat skill terpilih sudah dimiliki (atau depend_skill === 0)
const dep = qTimed.nextPick.skill.depend_skill;
assert.ok(dep === 0 || allInstantWindOwned.has('skill' + dep));

// Jika Gold tidak cukup untuk semua skill tersisa
const qNoGold = resolveLearnableQueue(
    {
        elements: ['wind'],
        level: 30,
        gold: 0,
        ownedSkills: allInstantWindOwned
    },
    catalog
);
assert.strictEqual(qNoGold.nextPick, null);
assert.ok(qNoGold.skippedNoGold.length > 0);

assert.deepStrictEqual(parseAcademyArgs(['node', 'ns_academy_jutsu.js', 'loop', '--element', 'wind,fire', '--interval', '10']), {
    mode: 'loop',
    elements: ['wind', 'fire'],
    idleCheckMin: 10
});

console.log('ns_academy_jutsu.test.js OK');
