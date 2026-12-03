'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const CORE_ITEM_NAMES = {
  item503: 'Secret Scroll of Wisdom',
  item509: 'Hunting Passport',
  item634: 'Heart of Kari',
  item635: 'Crystal of Kari',
  item899: 'Ramen (+10 Energy)',
  item900: 'Advanced Ramen (Full Energy)',
  item901: 'Gan of Fire God',
  item902: 'Gan of Steel',
  item1026: 'Crystal of Kari',
  item1027: 'Heart of Kari',
  item1140: 'Janken Eternal Candy',
  item1141: '9th Anniversary Fukubukuro',
  item1142: 'Heavenly Dango',
  item1143: '9th Friendship Box',
  item1144: 'Fire Stone Fragment',
  item1145: 'Wind Stone Fragment',
  item1146: 'Water Stone Fragment',
  item1147: 'Lightning Stone Fragment',
  item1148: 'Earth Stone Fragment',
  item1149: 'Halloween Fukubukuro',
  ramen: 'Ramen (+Energi)',
  fire_magatama: 'Fire Magatama',
  steel_magatama: 'Steel Magatama',
  water_magatama: 'Water Magatama',
  wind_magatama: 'Wind Magatama',
  earth_magatama: 'Earth Magatama',
  lightning_magatama: 'Lightning Magatama',
  hp_potion: 'HP Healing Potion',
  cp_potion: 'CP Chakra Potion',
  skill3000: 'Sage Mode',
  skill3101: 'Senjutsu: Dragon Soul',
  skill3102: 'Senjutsu: Dragon Claw',
  skill3103: 'Senjutsu: Dragon Tail',
  skill3104: 'Senjutsu: Dragon Scale',
  skill3105: 'Senjutsu: Dragon Roar',
  skill3106: 'Senjutsu: Dragon Breath',
  skill3107: 'Senjutsu: Dragon Wing',
  skill3108: 'Senjutsu: Dragon Fang',
  skill3109: 'Senjutsu: Dragon Fury',
  skill3110: 'Senjutsu: Dragon Sublimation',
  skill3500: 'Senjutsu: Super Charges'
};

const PREFIX_LABELS = {
  item: 'Item',
  skill: 'Jutsu',
  wpn: 'Weapon',
  set: 'Clothing Set',
  back: 'Back Item',
  pet: 'Pet',
  hair: 'Hairstyle',
  acc: 'Accessory',
  enemy: 'Boss'
};

let cachedMap = null;
let cachedSkillMeta = null;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function normalizeEntityId(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(item|skill|wpn|set|back|pet|hair|acc|enemy)_?(\d+)$/i);
  if (m) return `${m[1].toLowerCase()}${m[2]}`;
  return s;
}

function buildNameMap() {
  if (cachedMap) return cachedMap;
  const map = {};

  const put = (rawKey, rawVal) => {
    const key = normalizeEntityId(rawKey);
    const val = String(rawVal || '').trim();
    if (!key || !val) return;
    if (/^[-_]+locked[-_]+$/i.test(val) || /^not used yet$/i.test(val)) return;
    if (/^(item|skill|wpn|set|back|pet|hair|acc)_?\d+$/i.test(val)) return;
    map[key] = val;
  };

  // 0. Full official game item/gear/skill dictionary extracted from data_library_en.swf
  const gameNames = readJsonSafe(path.join(__dirname, 'game_item_names.json'));
  if (gameNames && typeof gameNames === 'object') {
    for (const [k, v] of Object.entries(gameNames)) put(k, v);
  }

  // 1. Event configs
  const tgCfg = readJsonSafe(path.join(ROOT, 'thanksgiving_event_config.json'));
  if (tgCfg) {
    for (const [k, v] of Object.entries(tgCfg.materialNames || {})) put(k, v);
    for (const [k, v] of Object.entries((tgCfg.luckyGatcha && tgCfg.luckyGatcha.itemNames) || {})) put(k, v);
  }

  const xmasCfg = readJsonSafe(path.join(ROOT, 'christmas_event_config.json'));
  if (xmasCfg) {
    for (const [k, v] of Object.entries(xmasCfg.materialNames || {})) put(k, v);
    for (const [k, v] of Object.entries((xmasCfg.gacha && xmasCfg.gacha.itemNames) || {})) put(k, v);
  }

  // 2. Academy & game skills
  const skills = readJsonSafe(path.join(__dirname, 'academy_skills.json'));
  cachedSkillMeta = {};
  if (skills && typeof skills === 'object') {
    for (const [k, obj] of Object.entries(skills)) {
      if (obj && typeof obj === 'object' && obj.name) {
        const normKey = normalizeEntityId(obj.id || k);
        put(normKey, obj.name);
        cachedSkillMeta[normKey] = {
          name: String(obj.name).trim(),
          type: String(obj.type || '').toLowerCase().trim(),
          level: Number(obj.level) || 1
        };
      }
    }
  }

  // 3. Core item names take highest priority for known standard items (e.g. item509 = Hunting Passport)
  for (const [k, v] of Object.entries(CORE_ITEM_NAMES)) {
    put(k, v);
  }

  cachedMap = map;
  return cachedMap;
}

function resolveIdName(rawId, extraNames = {}) {
  const s = normalizeEntityId(rawId);
  if (!s) return '';

  const extraNorm = extraNames && (extraNames[s] || extraNames[s.toLowerCase()]);
  if (extraNorm && !/^(item|skill|wpn|set|back|pet|hair|acc)_?\d+$/i.test(String(extraNorm))) {
    return String(extraNorm).trim();
  }

  const map = buildNameMap();
  if (map[s]) return map[s];
  if (map[s.toLowerCase()]) return map[s.toLowerCase()];

  if (/^tokens?$/i.test(s) || /saga.?token/i.test(s)) return 'Saga Token';
  if (/ramen/i.test(s)) return 'Ramen (+Energi)';
  if (/magatama/i.test(s)) return `Magatama (${s})`;
  if (/potion/i.test(s)) return `Healing Potion (${s})`;

  const m = s.match(/^(item|skill|wpn|set|back|pet|hair|acc|enemy)(\d+)$/i);
  if (m) {
    const label = PREFIX_LABELS[m[1].toLowerCase()] || 'Item';
    return `${label} #${m[2]}`;
  }
  return s;
}

function sanitizeUiLogText(text) {
  let out = String(text || '');
  if (!out) return out;

  // 1. Strip "(skill123 | WIND Lv.17)" -> "(WIND Lv.17)"
  out = out.replace(/\(\s*(?:item|skill|wpn|set|back|pet|hair|acc)_?\d+\s*\|\s*([^)]+)\)/gi, '($1)');

  // 2. Strip trailing/inline redundant "(item509)" or "(skill82)" when preceded by text
  out = out.replace(/([A-Za-z0-9\]'":.+!/-])\s*\(\s*(?:item|skill|wpn|set|back|pet|hair|acc)_?\d+\s*\)/gi, '$1');

  // 3. Replace standalone IDs like item509, item_899_3, skill595, wpn1527, pet18, set1516, back700, hair479
  out = out.replace(/(?<![a-zA-Z0-9_/=-])(item|skill|wpn|set|back|pet|hair|acc)_?(\d+)(?:[_:](\d+))?(?![a-zA-Z0-9_])/gi,
    (_full, prefix, num, qty) => {
      const id = `${prefix.toLowerCase()}${num}`;
      const name = resolveIdName(id);
      if (qty && Number(qty) > 1) return `${name} x${Number(qty)}`;
      return name;
    });

  return out;
}

function getSkillMeta(rawId) {
  buildNameMap();
  const norm = normalizeEntityId(String(rawId).startsWith('skill') ? rawId : `skill${rawId}`);
  const meta = (cachedSkillMeta && cachedSkillMeta[norm]) || null;
  const num = Number(norm.replace(/^skill/i, ''));
  if (Number.isFinite(num) && num >= 3000) {
    return { name: resolveIdName(norm), type: 'senjutsu', level: 1 };
  }
  if (meta) return meta;
  return { name: resolveIdName(norm), type: 'kinjutsu', level: 1 };
}

module.exports = {
  CORE_ITEM_NAMES,
  normalizeEntityId,
  buildNameMap,
  resolveIdName,
  getSkillMeta,
  sanitizeUiLogText
};

