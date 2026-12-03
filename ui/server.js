#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const client = require('../nsclient.js');
const { mk } = require('../ns_crypto.js');
const { sanitizeUiLogText, resolveIdName, getSkillMeta } = require('../lib/ns_item_resolver.js');

const SKILL_CATEGORY_LABELS = {
  fire: 'Fire',
  water: 'Water',
  wind: 'Wind',
  lightning: 'Lightning',
  earth: 'Earth',
  taijutsu: 'Taijutsu',
  genjutsu: 'Genjutsu',
  senjutsu: 'Senjutsu',
  kinjutsu: 'Kinjutsu / Khusus'
};

const ROOT = path.resolve(__dirname, '..');
const LOADOUT_FILE = path.join(ROOT, 'loadouts.json');
const FORGE_RECIPES_FILE = path.join(ROOT, 'lib', 'game_forge_recipes.json');
const DIST = path.join(__dirname, 'dist');
const PROTECTED_SELL_IDS = new Set([
  'item509', 'item899', 'item900', 'item901', 'item902',
  'item634', 'item635', 'item1026', 'item1027'
]);
const EXTRA_MARKET_RECIPES = [
  {
    id: 'forge-fire-stone',
    name: 'Fire Stone Pack (Material Forge)',
    category: 'Material Forge',
    materials: [{ id: 'item1144', qty: 10 }, { id: 'item901', qty: 2 }]
  },
  {
    id: 'forge-wind-stone',
    name: 'Wind Stone Pack (Material Forge)',
    category: 'Material Forge',
    materials: [{ id: 'item1145', qty: 10 }, { id: 'item902', qty: 2 }]
  },
  {
    id: 'forge-water-stone',
    name: 'Water Stone Pack (Material Forge)',
    category: 'Material Forge',
    materials: [{ id: 'item1146', qty: 10 }]
  },
  {
    id: 'forge-lightning-stone',
    name: 'Lightning Stone Pack (Material Forge)',
    category: 'Material Forge',
    materials: [{ id: 'item1147', qty: 10 }]
  },
  {
    id: 'forge-earth-stone',
    name: 'Earth Stone Pack (Material Forge)',
    category: 'Material Forge',
    materials: [{ id: 'item1148', qty: 10 }]
  },
  {
    id: 'forge-kari-set',
    name: 'Kari Exchange Bundle',
    category: 'Kari & Event',
    materials: [{ id: 'item634', qty: 20 }, { id: 'item635', qty: 20 }]
  },
  {
    id: 'forge-tg-lucky',
    name: 'Thanksgiving Lucky Draw (10x)',
    category: 'Event Forge',
    materials: [{ id: 'item925', qty: 20 }, { id: 'item923', qty: 10 }, { id: 'item924', qty: 10 }]
  },
  {
    id: 'forge-xmas-tree',
    name: 'Christmas Event Material Bundle',
    category: 'Event Forge',
    materials: [{ id: 'item852', qty: 10 }, { id: 'item853', qty: 10 }, { id: 'item856', qty: 10 }]
  }
];

let _cachedOfficialRecipes = null;
function getAllMarketRecipes() {
  if (_cachedOfficialRecipes === null) {
    let official = [];
    try {
      if (fs.existsSync(FORGE_RECIPES_FILE)) {
        official = JSON.parse(fs.readFileSync(FORGE_RECIPES_FILE, 'utf8')) || [];
      }
    } catch (_) {}
    _cachedOfficialRecipes = official;
  }
  return [..._cachedOfficialRecipes, ...EXTRA_MARKET_RECIPES];
}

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

const f = (name, label, value, type = 'number', extra = {}) => ({ name, label, value, type, ...extra });
const sel = (name, label, value, options, extra = {}) => ({ name, label, value, type: 'select', options, ...extra });

const MULTI_STD_FIELDS = () => [
  f('parallel', 'Akun paralel sekaligus', '2'),
  f('delay', 'Jeda antar karakter (detik)', '4')
];

const MULTI_LOOP_FIELDS = (defaultLoop = '--loop') => [
  sel('loopMode', 'Mode Auto-Loop 15 Menit', defaultLoop, [
    { value: '--loop', label: 'Aktifkan Auto-Loop (standby saat energi/kuota habis)' },
    { value: '--once', label: 'Sekali Jalan Saja (tanpa menunggu refill)' }
  ]),
  f('interval', 'Interval cek ulang (menit)', '15', 'number', {
    showWhen: { field: 'loopMode', in: ['--loop'] },
    prefix: '--interval'
  }),
  f('parallel', 'Akun paralel sekaligus', '2', 'number', { prefix: '--parallel' }),
  f('delay', 'Jeda antar karakter (detik)', '4', 'number', { prefix: '--delay' })
];

const MULTI_ONCE_FIELDS = () => [
  f('parallel', 'Akun paralel sekaligus', '2', 'number', { prefix: '--parallel' }),
  f('delay', 'Jeda antar karakter (detik)', '4', 'number', { prefix: '--delay' })
];

// [id, group, label, script, args, fields, mode, desc, subgroup?]
const rawActions = [
  ['play-web', 'Game Client', 'Main Ninja Saga (Web)', '', [], [], 'embed', 'Mainkan NinjaSaga.cc langsung di dalam web tanpa install file game di server, dengan Low Graphic Mode bawaan.'],

  ['daily', 'Daily', 'Jatah harian murni', 'ns_daily.js', ['--pure'], [], 'once', 'Menjalankan seluruh rutinitas harian murni (claim, mission/battle harian standar) dalam satu kali jalan.', 'Rutinitas Harian'],
  ['daily-hh', 'Daily', 'Daily + Hunting House', 'ns_daily.js', ['--pure', '--with-hh-battle'], [], 'once', 'Menjalankan jatah harian murni sekaligus menyelesaikan battle Hunting House.', 'Rutinitas Harian'],
  ['daily-login', 'Daily', 'Klaim login harian', 'ns_daily_login.js', [], [], 'once', 'Mengklaim hadiah absensi login harian karakter aktif.', 'Rutinitas Harian'],
  ['daily-level', 'Daily', 'Daily + leveling', 'ns_daily.js', ['--level', '$target'], [f('target', 'Target level', '100')], 'once', 'Menjalankan jatah harian lalu melanjutkan grinding leveling hingga target level tercapai.', 'Rutinitas Harian'],
  ['daily-thanksgiving', 'Daily', 'Daily + Thanksgiving 2026', 'ns_daily.js', ['--pure', '$tgMode'], [
    sel('tgMode', 'Pilih mode Thanksgiving setelah Daily', '--with-thanksgiving-full', [
      { value: '--with-thanksgiving-battle', label: 'Thanksgiving Battle saja' },
      { value: '--with-thanksgiving-minigame', label: 'Thanksgiving Wolf Mini-game saja' },
      { value: '--with-thanksgiving-full', label: 'Thanksgiving Full Event (Sekali Jalan)' },
      { value: '--with-thanksgiving-full --loop-event', label: 'FULL AUTOMATE: Daily + Thanksgiving Loop 15 Menit' }
    ])
  ], 'once', 'Menjalankan jatah harian penuh lalu melanjutkan event Thanksgiving 2026 sesuai sub-pilihan.', 'Daily + Event'],
  ['daily-christmas', 'Daily', 'Daily + Christmas 2026', 'ns_daily.js', ['--pure', '$xmasMode'], [
    sel('xmasMode', 'Pilih mode Christmas setelah Daily', '--with-christmas-full', [
      { value: '--with-christmas-full', label: 'Christmas Full Event (Sekali Jalan)' },
      { value: '--with-christmas-full --loop-event', label: 'FULL AUTOMATE: Daily + Christmas Loop 15 Menit' }
    ])
  ], 'once', 'Menjalankan jatah harian penuh lalu melanjutkan event Christmas 2026 sesuai sub-pilihan.', 'Daily + Event'],
  ['train', 'Daily', 'TP & SS Training', 'ns_train.js', ['all', '5', '3'], [], 'once', 'Menjalankan latihan Talent Point (TP) dan Sage/Scroll (SS) otomatis.', 'Rutinitas Harian'],

  ['eudemon', 'Hunting', 'Eudemon Dragon', 'ns_hunt.js', ['eudemon', '10', '10.5'], [], 'once', 'Auto battle Eudemon Dragon dengan jeda aman bawaan.', 'Eudemon Dragon'],
  ['hunt-house', 'Hunting', 'Hunting House penuh', 'ns_hunt.js', ['house', '10', '10.5'], [], 'once', 'Menyelesaikan seluruh kuota Hunting House harian secara otomatis (Auto Claim + Battle Boss).', 'Hunting House'],
  ['hunt-fight', 'Hunting', 'Hunting House (Battle Saja)', 'ns_hunt.js', ['fight', '10', '10.5'], [], 'once', 'Auto fight boss Hunting House menggunakan tiket yang sudah ada tanpa claim passport harian.', 'Hunting House'],
  ['hunt-claim', 'Hunting', 'Claim Hunting Passport', 'ns_hunt.js', ['claim'], [], 'once', 'Mengklaim reward Hunting Passport yang sudah siap diambil.', 'Hunting House'],
  ['hunt-daily', 'Hunting', 'Eudemon + Claim HH', 'ns_hunt.js', ['daily', '10', '10.5'], [], 'once', 'Paket harian: menjalankan Eudemon Dragon dan claim tiket Hunting House tanpa battle HH.', 'Gabungan & Status'],
  ['hunt-status', 'Hunting', 'Status Hunting', 'ns_hunt.js', ['status'], [], 'tool', 'Mengecek sisa kuota dan status Hunting House / Eudemon tanpa bertarung.', 'Gabungan & Status'],
  ['hunt-both', 'Hunting', 'Hunting House + Eudemon', 'ns_hunt.js', ['both', '10', '10.5'], [], 'once', 'Menjalankan Hunting House dan Eudemon Dragon secara berurutan.', 'Gabungan & Status'],

  ['thank-status', 'Thanksgiving', 'Status event', 'ns_thanksgiving.js', ['status'], [], 'tool', 'Melihat progres, token, dan kuota event Thanksgiving karakter aktif.', 'Lucky Draw & Status'],
  ['thank-battle', 'Thanksgiving', 'Auto Battle', 'ns_thanksgiving.js', ['$runMode'], [
    sel('runMode', 'Mode eksekusi', 'battle', [
      { value: 'battle', label: 'Sekali Jalan (sampai Heart habis)' },
      { value: 'loop battle', label: 'Auto-Loop 15 Menit (tunggu Heart refill)' }
    ])
  ], 'once', 'Menjalankan auto battle pada event Thanksgiving (sekali jalan atau auto-loop 15 menit).', 'Battle & Mini-game'],
  ['thank-minigame', 'Thanksgiving', 'Auto mini-game', 'ns_thanksgiving.js', ['$runMode'], [
    sel('runMode', 'Mode eksekusi', 'minigame', [
      { value: 'minigame', label: 'Sekali Jalan (habiskan Ammo)' },
      { value: 'loop minigame', label: 'Auto-Loop 15 Menit (tunggu Bullet refill)' }
    ])
  ], 'once', 'Menyelesaikan mini-game Wolf event Thanksgiving (sekali jalan atau auto-loop 15 menit).', 'Battle & Mini-game'],
  ['thank-full', 'Thanksgiving', 'Full event', 'ns_thanksgiving.js', ['full'], [], 'once', 'Menjalankan seluruh rangkaian event Thanksgiving (battle + mini-game + claim) satu siklus.', 'Full Event & Loop'],
  ['thank-loop', 'Thanksgiving', 'Loop full event', 'ns_thanksgiving.js', ['loop', 'full'], [], 'loop', 'Menjalankan event Thanksgiving secara berulang terus-menerus hingga dihentikan.', 'Full Event & Loop'],
  ['thank-lucky', 'Thanksgiving', 'Lucky Draw', 'ns_thanksgiving.js', ['lucky-draw'], [], 'once', 'Melakukan Lucky Draw menggunakan tiket/poin Thanksgiving yang tersedia.', 'Lucky Draw & Status'],

  ['christmas-status', 'Christmas', 'Status event', 'ns_christmas.js', ['status'], [], 'tool', 'Mengecek progres, kuota battle, mini-game, dan gacha event Christmas.', 'Full Event & Status'],
  ['christmas-battle', 'Christmas', 'Auto Battle Christmas', 'ns_christmas.js', ['$battleCmd'], [
    sel('battleCmd', 'Pilih Mode & Tier Battle (Tanpa Normal)', 'battle', [
      { value: 'battle', label: 'Auto Priority Full (Mystery > Hard) — Sekali Jalan' },
      { value: 'battle --tier mystery', label: 'Mystery Only — Sekali Jalan' },
      { value: 'battle --tier hard', label: 'Hard Only — Sekali Jalan' },
      { value: 'loop battle', label: 'Auto-Loop 15 Menit: Auto Priority (Mystery > Hard)' },
      { value: 'loop battle --tier hard', label: 'Auto-Loop 15 Menit: Hard Only' },
      { value: 'status', label: 'Cek Status Event Christmas' }
    ])
  ], 'once', 'Menjalankan battle Christmas sesuai sub-pilihan tier (Auto Priority / Mystery / Hard) dan opsi Auto-Loop 15 menit.', 'Auto Battle'],
  ['christmas-mystery', 'Christmas', 'Battle Mystery', 'ns_christmas.js', ['battle', '--tier', 'mystery'], [], 'once', 'Fokus menjalankan battle Christmas tier Mystery.', 'Auto Battle'],
  ['christmas-hard', 'Christmas', 'Battle Hard', 'ns_christmas.js', ['battle', '--tier', 'hard'], [], 'once', 'Fokus menjalankan battle Christmas tier Hard.', 'Auto Battle'],
  ['christmas-mini', 'Christmas', 'Auto mini-game', 'ns_christmas.js', ['minigame'], [], 'once', 'Menyelesaikan mini-game event Christmas secara otomatis.', 'Mini-game & Gacha'],
  ['christmas-gacha', 'Christmas', 'Auto gacha', 'ns_christmas.js', ['gacha'], [], 'once', 'Melakukan spin gacha event Christmas otomatis.', 'Mini-game & Gacha'],
  ['christmas-full', 'Christmas', 'Full Christmas', 'ns_christmas.js', ['full'], [], 'once', 'Menjalankan seluruh rangkaian event Christmas dalam satu siklus penuh.', 'Full Event & Status'],
  ['christmas-loop', 'Christmas', 'Loop Christmas', 'ns_christmas.js', ['loop', 'full'], [], 'loop', 'Menjalankan full event Christmas berulang secara otomatis sampai dihentikan.', 'Full Event & Status'],

  ['grade-all', 'Misi & Level', 'Grade S stage 1-4', 'ns_grade_s.js', ['1-4', '$delay'], [f('delay', 'Jeda battle (detik)', '11')], 'once', 'Menjalankan misi Grade S stage 1 sampai 4 dengan jeda antar battle yang dapat diatur.', 'Misi Grade S'],
  ['grade-loop', 'Misi & Level', 'Grade S loop', 'ns_grade_s.js', ['loop', '$delay'], [f('delay', 'Jeda battle (detik)', '11')], 'loop', 'Mengulang farming Grade S terus-menerus dengan jeda battle kustom.', 'Misi Grade S'],
  ['grade-stage', 'Misi & Level', 'Grade S pilih stage / spam', 'ns_grade_s.js', ['$runMode', '$stage', '$delay'], [
    sel('runMode', 'Mode stage', '', [
      { value: '', label: 'Misi Tertentu Saja (Sekali Habis Energi)' },
      { value: 'spam', label: 'Spam Satu Misi Terus (Loop Manual Stop)' }
    ]),
    sel('stage', 'Pilih Stage Grade S', '1', [
      { value: '1', label: 'Stage 1 (Min Lv 80 | XP 82.700 | -10 Energi)' },
      { value: '2', label: 'Stage 2 (Min Lv 81 | XP 88.600 | -12 Energi)' },
      { value: '3', label: 'Stage 3 (Min Lv 82 | XP 92.580 | -14 Energi)' },
      { value: '4', label: 'Stage 4 (Min Lv 83 | XP 95.430 | -16 Energi)' },
      { value: '5', label: 'Stage 5 Bonus (Min Lv 84 | XP 100.000 | -25 Energi)' }
    ]),
    f('delay', 'Jeda battle (detik)', '11')
  ], 'once', 'Memilih stage Grade S tertentu (1-5) untuk sekali jalan atau spam berulang.', 'Misi Grade S'],
  ['grade-history', 'Misi & Level', 'History Grade S', 'ns_grade_s.js', ['history', '30', '--all'], [], 'tool', 'Menampilkan riwayat 30 hasil run Grade S terakhir.', 'Misi Grade S'],
  ['level', 'Misi & Level', 'Auto leveling + ujian', 'ns_level.js', ['$target', '$delay'], [f('target', 'Target level', '100'), f('delay', 'Jeda misi (detik)', '3')], 'once', 'Grinding EXP lewat misi sekaligus otomatis mengikuti ujian naik pangkat (Chunin/Jounin/dst).', 'Leveling & Daftar Misi'],
  ['mission-only', 'Misi & Level', 'Grinding misi saja', 'ns_level.js', ['$target', '$delay', '--only-mission', '--no-event'], [f('target', 'Target level', '100'), f('delay', 'Jeda misi (detik)', '3')], 'once', 'Grinding misi murni menuju target level tanpa ujian dan tanpa event.', 'Leveling & Daftar Misi'],
  ['missions', 'Misi & Level', 'Daftar misi', 'ns_mission.js', ['$grade'], [f('grade', 'Grade (kosong = semua)', '', 'text')], 'tool', 'Menampilkan daftar misi yang tersedia beserta filter Grade (C/B/A/S/E/D).', 'Leveling & Daftar Misi'],

  ['state', 'Karakter', 'Status karakter', 'ns_state.js', [], [], 'tool', 'Menginspeksi profil lengkap karakter aktif: level, gold, token, stamina, dan status.', 'Status Karakter'],
  ['academy-loop', 'Karakter', 'Scheduler jutsu', 'ns_academy_jutsu.js', ['loop'], [], 'loop', 'Menjalankan penjadwalan otomatis belajar dan klaim jutsu di Academy.', 'Academy Jutsu (Non-Emblem)'],
  ['academy-once', 'Karakter', 'Klaim & learn jutsu', 'ns_academy_jutsu.js', ['once'], [], 'once', 'Mengklaim jutsu yang selesai dipelajari dan memulai belajar jutsu berikutnya satu kali.', 'Academy Jutsu (Non-Emblem)'],
  ['academy-status', 'Karakter', 'Status Academy', 'ns_academy_jutsu.js', ['status'], [], 'tool', 'Melihat status antrean belajar jutsu di Academy.', 'Academy Jutsu (Non-Emblem)'],

  ['pvp', 'Tools', 'Auto Live PvP Duel', 'ns_pvp_duel.js', [], [], 'loop', 'Menjalankan duel PvP otomatis sesuai konfigurasi pada pvpduel.txt.', 'PvP & Co-op'],
  ['coop-join', 'Tools', 'Cerberus quickmatch', 'ns_coop_minotaur.js', ['--accounts', 'coop_accounts.txt'], [], 'loop', 'Mencari dan bergabung ke room Co-op Cerberus/Minotaur publik memakai coop_accounts.txt.', 'PvP & Co-op'],
  ['coop-host', 'Tools', 'Cerberus host room', 'ns_coop_minotaur.js', ['--host-room', '--headful', '--min-level', '80', '--accounts', 'coop_accounts.txt'], [], 'loop', 'Membuat room Co-op Cerberus (headful browser, min level 80) memakai coop_accounts.txt.', 'PvP & Co-op'],
  ['local-feed', 'Tools', 'Test Local Feed', 'ns_local_feed_test.js', [], [], 'tool', 'Menguji pengiriman local feed/gift pada environment lokal.', 'PvP & Co-op'],
  ['dummy-kari', 'Tools', 'Multi-farm Kari', 'ns_dummy_farmer.js', ['kari'], [], 'multi', 'Menjalankan farming Kari menggunakan daftar akun dummy.', 'Kari & Dummy Farmer'],
  ['dummy-single', 'Tools', 'Kari akun aktif', 'ns_dummy_farmer.js', ['single'], [], 'once', 'Menjalankan farming Kari khusus pada karakter yang sedang aktif.', 'Kari & Dummy Farmer'],
  ['dummy-claim', 'Tools', 'Claim mailbox Kari', 'ns_dummy_farmer.js', ['claim-inbox'], [], 'once', 'Mengklaim hadiah Kari dari mailbox akun aktif.', 'Kari & Dummy Farmer'],
  ['dummy-status', 'Tools', 'Status dummy', 'ns_dummy_farmer.js', ['status'], [], 'tool', 'Mengecek status akun-akun dummy farmer.', 'Kari & Dummy Farmer'],

  // MULTI ACCOUNT — Lengkap sesuai Menu 11 (ns_multi_manager.js 1..23)
  ['multi-daily', 'Multi Account', '1. Jatah Harian Full', 'ns_multi_manager.js', ['daily_pure', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menjalankan daily murni (Absen+Calendar+Scratch+Token + TP/SS + Eudemon + Claim HH) untuk seluruh akun di accounts.txt.', 'Daily & Login'],
  ['multi-daily-hh', 'Multi Account', '2. Daily + Battle Boss HH', 'ns_multi_manager.js', ['daily_hh', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menjalankan Jatah Harian Full sekaligus Battle Boss Hunting House untuk seluruh akun.', 'Daily & Login'],
  ['multi-daily-level', 'Multi Account', '3. Daily + Auto Level / Grade S', 'ns_multi_manager.js', ['daily_level', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menjalankan Jatah Harian Lengkap lalu Auto Leveling / Grade S sesuai target level di accounts.txt.', 'Daily & Login'],
  ['multi-daily-tg-battle', 'Multi Account', '4. Daily + Thanksgiving Battle', 'ns_multi_manager.js', ['daily_thanksgiving_battle', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan Jatah Harian Full + Thanksgiving Battle (tanpa battle HH) untuk seluruh akun.', 'Daily & Login'],
  ['multi-daily-tg-full', 'Multi Account', '5. FULL AUTOMATE: Daily + TG Loop', 'ns_multi_manager.js', ['auto_all_event', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan Jatah Harian Full + Full Event Thanksgiving (Battle + Wolf Mini-game) dengan Auto-Loop 15 menit.', 'Daily & Login'],
  ['multi-daily-christmas', 'Multi Account', '19. Daily Full + Christmas 2026', 'ns_multi_manager.js', ['daily_christmas_full_loop', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan Daily Full + Full Christmas Event 2026 (Mystery/Hard + Mini-game + Gacha) untuk seluruh akun.', 'Daily & Login'],
  ['multi-daily-login', 'Multi Account', '15. Klaim Login Harian Saja', 'ns_multi_manager.js', ['daily_login', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Mengklaim Absen + Daily Calendar + Scratch Card + Token Harian saja untuk seluruh akun.', 'Daily & Login'],

  ['multi-eudemon', 'Multi Account', '6. Eudemon Dragon Saja', 'ns_multi_manager.js', ['eudemon', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menjalankan Eudemon Dragon (Auto 3x Emblem / 1x Free per Room) untuk seluruh akun.', 'Hunting & Training'],
  ['multi-house', 'Multi Account', '7. Hunting House Saja', 'ns_multi_manager.js', ['house', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Auto Claim Daily Passport + Battle Boss Hunting House untuk seluruh akun.', 'Hunting & Training'],
  ['multi-claim-hh', 'Multi Account', '8. Claim Daily HH Saja', 'ns_multi_manager.js', ['claim', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Claim Daily Hunting House Passport saja (tanpa battle) untuk seluruh akun.', 'Hunting & Training'],
  ['multi-train', 'Multi Account', '9. Training TP & SS Saja', 'ns_multi_manager.js', ['train', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menjalankan Training TP & SS otomatis untuk seluruh akun.', 'Hunting & Training'],

  ['multi-tg-battle', 'Multi Account', '10. Thanksgiving Battle', 'ns_multi_manager.js', ['thanksgiving_battle', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Farming Battle Thanksgiving sampai Heart habis (dengan opsi Auto-Loop 15 menit) untuk seluruh akun.', 'Event Thanksgiving'],
  ['multi-tg-minigame', 'Multi Account', '11. Thanksgiving Wolf Mini-game', 'ns_multi_manager.js', ['thanksgiving_minigame', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Farming Wolf Mini-game Thanksgiving sampai Bullet habis (dengan opsi Auto-Loop 15 menit) untuk seluruh akun.', 'Event Thanksgiving'],
  ['multi-event', 'Multi Account', '12. Thanksgiving Full Loop', 'ns_multi_manager.js', ['thanksgiving_full', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan full event Thanksgiving (Battle + Wolf Mini-game) secara bergantian untuk semua akun.', 'Event Thanksgiving'],
  ['multi-tg-lucky', 'Multi Account', '16. Thanksgiving Lucky Draw', 'ns_multi_manager.js', ['thanksgiving_lucky_draw', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Menghabiskan Lucky Gatcha Coin Thanksgiving untuk seluruh akun.', 'Event Thanksgiving'],

  ['multi-christmas-battle', 'Multi Account', '20. Christmas Auto Battle', 'ns_multi_manager.js', ['$battleAction', '$loopMode', '$interval', '$parallel', '$delay'], [
    sel('battleAction', 'Pilih Submenu Battle Christmas (Tanpa Normal)', 'christmas_battle', [
      { value: 'christmas_battle', label: 'Auto Priority Full (Mystery > Hard)' },
      { value: 'christmas_battle_mystery', label: 'Mystery Only' },
      { value: 'christmas_battle_hard', label: 'Hard Only' },
      { value: 'christmas_status', label: 'Cek Status Event Christmas' }
    ]),
    sel('loopMode', 'Mode Auto-Loop 15 Menit', '--loop', [
      { value: '--loop', label: 'Aktifkan Auto-Loop (standby saat energi/kuota habis)' },
      { value: '--once', label: 'Sekali Jalan Saja (tanpa menunggu refill)' }
    ], { showWhen: { field: 'battleAction', in: ['christmas_battle', 'christmas_battle_mystery', 'christmas_battle_hard'] } }),
    f('interval', 'Interval cek ulang (menit)', '15', 'number', {
      showWhen: { field: 'loopMode', in: ['--loop'] },
      prefix: '--interval'
    }),
    f('parallel', 'Akun paralel sekaligus', '2', 'number', { prefix: '--parallel' }),
    f('delay', 'Jeda antar karakter (detik)', '4', 'number', { prefix: '--delay' })
  ], 'multi', 'Menjalankan Auto Battle Christmas multi-akun dengan pilihan tier (Auto Priority / Mystery / Hard / Status).', 'Event Christmas'],
  ['multi-christmas-mini', 'Multi Account', '21. Christmas Mini-game', 'ns_multi_manager.js', ['christmas_minigame', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan mini-game Christmas untuk seluruh akun dengan opsi Auto-Loop 15 menit.', 'Event Christmas'],
  ['multi-christmas-gacha', 'Multi Account', '22. Christmas Auto Gacha', 'ns_multi_manager.js', ['christmas_gacha', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan Auto Gacha Christmas (Coin/Ticket Event saja) untuk seluruh akun.', 'Event Christmas'],
  ['multi-christmas', 'Multi Account', '23. Full Christmas Loop', 'ns_multi_manager.js', ['christmas_full_loop', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan full event Christmas secara bergantian untuk semua akun di accounts.txt.', 'Event Christmas'],

  ['multi-grades', 'Multi Account', '13. Misi Grade S Saja', 'ns_multi_manager.js', ['grades', '$loopMode', '$interval', '$parallel', '$delay'], MULTI_LOOP_FIELDS('--loop'), 'multi', 'Menjalankan Misi Grade S (Stage 1-4) untuk seluruh akun dengan opsi Auto-Loop 15 menit.', 'Misi, Academy & Leveling'],
  ['multi-level', 'Multi Account', '14. Auto Grinding Level + Ujian', 'ns_multi_manager.js', ['level', '--once', '$parallel', '$delay'], MULTI_ONCE_FIELDS(), 'multi', 'Grinding level + ujian otomatis sesuai target level di accounts.txt untuk seluruh akun.', 'Misi, Academy & Leveling'],
  ['multi-academy', 'Multi Account', '17. Auto Learn Jutsu Non-Emblem', 'ns_academy_jutsu.js', ['$academyMode'], [
    sel('academyMode', 'Mode Scheduler Academy Multi-Akun', 'multi-loop', [
      { value: 'multi-loop', label: 'Scheduler Presisi (tunggu timer selesai -> learn lagi)' },
      { value: 'multi', label: 'Sekali Jalan (klaim selesai & mulai learn)' }
    ])
  ], 'multi', 'Auto Learn Jutsu Elemen Non-Emblem (Gold saja, tanpa token) untuk seluruh akun Non-Emblem di accounts.txt.', 'Misi, Academy & Leveling'],
  ['multi-kari', 'Multi Account', '18. Multi-Farm Crystal & Heart Kari', 'ns_dummy_farmer.js', ['kari', '$targetUser', '$targetChar'], [
    f('targetUser', 'Username Akun Utama Penerima (kosong = akun aktif)', '', 'text', { prefix: '--target' }),
    f('targetChar', 'Target Karakter Penerima (Nama / Slot, kosong = aktif)', '', 'text', { prefix: '--char' })
  ], 'multi', 'Multi-Farm Crystal of Kari & Heart of Kari dari seluruh akun di accounts.txt ke karakter penerima.', 'Misi, Academy & Leveling']
];

const actions = rawActions.map(([id, group, label, script, args, fields = [], mode = 'once', desc = '', subgroup = '']) => ({
  id, group, label, script, args, fields, mode, desc, subgroup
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
  const cleanText = sanitizeUiLogText(String(text));
  const capM = cleanText.match(/(?:CAPTCHA_STATUS\s+)?fails_left=(\d+)/i);
  if (capM && Number.isFinite(Number(capM[1]))) {
    sess.lastCaptchaLeft = Number(capM[1]);
  }
  const rankTagM = cleanText.match(/CERBERUS_RANK\s+rank=([^\s]+)\s+score=([^\s]+)/i);
  if (rankTagM) {
    const r = Number(rankTagM[1]);
    const s = Number(rankTagM[2]);
    if (Number.isFinite(r) && r > 0) sess.lastCerberusRank = r;
    if (Number.isFinite(s)) sess.lastCerberusScore = s;
  }
  const entry = { stream, text: cleanText, at: new Date().toISOString() };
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
  const needed = action.mode === 'multi' ? 'accounts.txt' : SCRIPT_CONFIG_MAP[action.script];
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

function isFieldVisible(field, input, action) {
  if (!field || !field.showWhen) return true;
  const targetField = (action.fields || []).find(f => f.name === field.showWhen.field);
  if (targetField && !isFieldVisible(targetField, input, action)) return false;
  const actual = input[field.showWhen.field] !== undefined
    ? String(input[field.showWhen.field])
    : String((targetField && targetField.value) ?? '');
  return Array.isArray(field.showWhen.in) && field.showWhen.in.includes(actual);
}

function argsFor(action, input = {}) {
  const fieldsByName = new Map((action.fields || []).map(f => [f.name, f]));
  const out = [];
  for (const token of (action.args || [])) {
    if (!token.startsWith('$')) {
      if (token) out.push(token);
      continue;
    }
    const name = token.slice(1);
    const field = fieldsByName.get(name);
    if (field && !isFieldVisible(field, input, action)) continue;

    const rawVal = input[name] !== undefined ? input[name] : (field ? field.value : '');
    const val = String(rawVal ?? '').trim();
    if (!val) continue;

    if (field && field.prefix) {
      out.push(field.prefix, val);
    } else if (field && (field.type === 'select' || field.split === true)) {
      for (const part of val.split(/\s+/)) {
        if (part) out.push(part);
      }
    } else {
      out.push(val);
    }
  }
  return out;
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
  if (req.method === 'GET' && url.pathname === '/api/character/status') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const forceRefresh = url.searchParams.get('refresh') === '1';
    if (!forceRefresh && sess.charStatusCache && sess.charStatusCache.charId === String(sess.active.id)) {
      return reply(req, res, 200, sess.charStatusCache.data, cookieQueue);
    }
    if (sess.job && sess.charStatusCache && sess.charStatusCache.charId === String(sess.active.id)) {
      return reply(req, res, 200, sess.charStatusCache.data, cookieQueue);
    }
    try {
      const login = await client.login(sess.user, sess.pass);
      if (!login || !login.ok) {
        return reply(req, res, 502, { error: (login && login.message) || 'Gagal login ke server.' }, cookieQueue);
      }
      const chRes = await client.getCharacterByIdWithWait(login, sess.active.id, { maxWaitMs: 30000 });
      if (!chRes || !chRes.ok || !chRes.result) {
        return reply(req, res, 502, { error: (chRes && chRes.error) || 'Gagal memuat data karakter.' }, cookieQueue);
      }
      const x = chRes.result;
      let ex = {};
      if (chRes.gk && typeof client.getExtraDataWithRetry === 'function') {
        try {
          const exRes = await client.getExtraDataWithRetry(login.sessionKey, sess.active.id, login.token, chRes.gk, 2);
          if (exRes && exRes.ok && exRes.result) ex = exRes.result;
        } catch (_) {}
      }

      const RANK_NAMES = {
        0: 'Academy Student', 1: 'Genin', 2: 'Chunin', 3: 'Tensai Chunin',
        4: 'Jounin', 5: 'Tensai Jounin', 6: 'Special Jounin',
        7: 'Tensai Special Jounin', 8: 'Tutor / Sennin', 9: 'Senior Tutor'
      };
      const RANK_CAPS = { 1: 20, 2: 40, 3: 40, 4: 60, 5: 60, 6: 80, 7: 80, 8: 100, 9: 100 };

      const level = Number(x.character_level) || Number(sess.active.level) || 1;
      const rank = Number(x.character_rank || 1);
      const rankName = RANK_NAMES[rank] || `Rank ${rank}`;
      const rankCap = RANK_CAPS[rank] || 100;
      let examStatus = 'Lulus semua ujian sesuai rank saat ini';
      if (level >= 80 && rank < 8) examStatus = 'Perlu Ujian Sennin / Tutor (Lv 80 Cap)';
      else if (level >= 60 && rank < 6) examStatus = 'Perlu Ujian Special Jounin (Lv 60 Cap)';
      else if (level >= 40 && rank < 4) examStatus = 'Perlu Ujian Jounin (Lv 40 Cap)';
      else if (level >= 20 && rank < 2) examStatus = 'Perlu Ujian Chunin (Lv 20 Cap)';

      const parseContainer = val => {
        const map = {};
        if (Array.isArray(val)) {
          val.forEach(entry => {
            const k = String(entry || '').trim();
            if (k) map[k] = (map[k] || 0) + 1;
          });
          return map;
        }
        String(val || '').split(',').forEach(p => {
          const [k, v] = p.trim().split(':');
          if (k) map[k] = (map[k] || 0) + (v !== undefined ? (Number(v) || 0) : 1);
        });
        return map;
      };
      const itemsMap = parseContainer(x.character_item);
      const essenceMap = parseContainer(x.character_ninja_essence);
      const matMap = parseContainer(x.character_material);
      const curMap = parseContainer(x.character_common_currency);
      const getCnt = id => {
        const s = String(id).replace(/^item/i, '');
        return (itemsMap['item' + s] || itemsMap[s] || 0) +
          (essenceMap['item' + s] || essenceMap[s] || 0) +
          (matMap['item' + s] || matMap[s] || 0) +
          (curMap['item' + s] || curMap[s] || 0);
      };

      const pets = Array.isArray(ex.player_pet) ? ex.player_pet : [];
      const activePetObj = pets.find(p => p && (p.equipped === true || p.equipped === 1 || p.equipped === '1'));

      const senjutsuSkillIds = new Set(
        (Array.isArray(ex.senjutsu) ? ex.senjutsu : [])
          .map(s => String(s && (s.skill_id ?? s.skillId ?? s.id) || '').replace(/^skill/i, '').trim())
          .filter(Boolean)
      );
      const allSkillIds = [...new Set([
        ...(Array.isArray(x.character_skills) ? x.character_skills : []),
        ...(Array.isArray(x.character_skill) ? x.character_skill : []),
        ...senjutsuSkillIds
      ].map(id => String(id).replace(/^skill/i, '').trim()).filter(Boolean))];

      const mapSkillCategory = (rawId, isSenjutsu = false) => {
        if (isSenjutsu || Number(rawId) >= 3000) return 'Senjutsu';
        const meta = getSkillMeta('skill' + rawId);
        return SKILL_CATEGORY_LABELS[meta.type] || 'Kinjutsu / Khusus';
      };

      const ownedSkills = allSkillIds.map(id => {
        const meta = getSkillMeta('skill' + id);
        return {
          id,
          name: meta.name || resolveIdName('skill' + id),
          category: mapSkillCategory(id, senjutsuSkillIds.has(id)),
          level: meta.level || 1
        };
      });

      const equippedSkills = (Array.isArray(x.character_equipped_skills) ? x.character_equipped_skills : [])
        .map(rawId => {
          const id = String(rawId).replace(/^skill/i, '').trim();
          if (!id) return null;
          const meta = getSkillMeta('skill' + id);
          return {
            id,
            name: meta.name || resolveIdName('skill' + id),
            category: mapSkillCategory(id, senjutsuSkillIds.has(id)),
            level: meta.level || 1
          };
        })
        .filter(Boolean);

      const normalizeGearList = (prefix, raw) => {
        const counts = new Map();
        const arr = Array.isArray(raw) ? raw : String(raw || '').split(',').map(v => v.trim()).filter(Boolean);
        for (const entry of arr) {
          const id = String(entry).split('_')[0].replace(new RegExp('^' + prefix, 'i'), '').trim();
          if (!id || id === '0') continue;
          const normId = `${prefix}${id}`;
          counts.set(normId, (counts.get(normId) || 0) + 1);
        }
        return [...counts.entries()].map(([id, qty]) => ({ id, name: resolveIdName(id), qty }));
      };

      const invMapToList = (mapObj, category, sellable) => {
        return Object.entries(mapObj).map(([rawKey, qty]) => {
          const clean = String(rawKey).replace(/^item_?/i, '').trim();
          const itemId = `item${clean}`;
          return {
            id: itemId,
            name: resolveIdName(itemId),
            qty: Number(qty) || 0,
            category,
            sellable,
            protected: PROTECTED_SELL_IDS.has(itemId)
          };
        }).filter(it => it.qty > 0);
      };

      const ownedWeapons = normalizeGearList('wpn', x.character_weapon);
      const ownedSets = normalizeGearList('set', x.character_body_set);
      const ownedBacks = normalizeGearList('back', x.character_back_item);
      const ownedAccessories = normalizeGearList('acc', x.character_accessory);
      const ownedHairs = normalizeGearList('hair', x.character_inv_hair);

      const eqWpnId = x.character_equipped_weapon ? `wpn${x.character_equipped_weapon}` : '';
      const eqSetId = x.character_equipped_body_set ? `set${x.character_equipped_body_set}` : '';
      const eqBackId = x.character_equipped_back_item ? `back${x.character_equipped_back_item}` : '';
      const eqAccId = x.character_equipped_accessory ? `acc${x.character_equipped_accessory}` : '';

      const consumableList = invMapToList(itemsMap, 'Consumable', true);
      const essenceList = invMapToList(essenceMap, 'Essence', false);
      const materialList = invMapToList(matMap, 'Material', true);
      const currencyList = invMapToList(curMap, 'Currency & Token', false);

      const inventory = [
        ...consumableList,
        ...essenceList,
        ...materialList,
        ...currencyList,
        ...ownedWeapons.map(g => ({ ...g, category: 'Weapon', sellable: g.id !== eqWpnId, protected: g.id === eqWpnId })),
        ...ownedSets.map(g => ({ ...g, category: 'Clothing Set', sellable: g.id !== eqSetId, protected: g.id === eqSetId })),
        ...ownedBacks.map(g => ({ ...g, category: 'Back Item', sellable: g.id !== eqBackId, protected: g.id === eqBackId })),
        ...ownedAccessories.map(g => ({ ...g, category: 'Accessory', sellable: g.id !== eqAccId, protected: g.id === eqAccId })),
        ...ownedHairs.map(g => ({ ...g, category: 'Hairstyle', sellable: false, protected: false })),
        ...pets.map(p => ({
          id: `pet_${p.id}`,
          name: `${p.name || 'Pet'} (Lv.${p.level || 1})`,
          qty: 1,
          category: 'Pet',
          sellable: false,
          protected: true
        }))
      ];

      const isPrem = Boolean(login.isEmblem || Number(login.accountType) === 2);
      const extraSlots = (x.character_inv_slots && typeof x.character_inv_slots === 'object') ? x.character_inv_slots : {};
      const sumQty = arr => arr.reduce((s, it) => s + (Number(it.qty) || 0), 0);
      const inventorySummary = {
        totalItems: inventory.reduce((s, it) => s + (Number(it.qty) || 0), 0),
        categories: {
          Consumable: { used: sumQty(consumableList), max: (isPrem ? 120 : 24) + (Number(extraSlots.item) || 0) },
          Material: { used: sumQty(materialList), max: (isPrem ? 100 : 20) + (Number(extraSlots.material) || 0) },
          Weapon: { used: sumQty(ownedWeapons), max: (isPrem ? 150 : 20) + (Number(extraSlots.weapon) || 0) },
          'Clothing Set': { used: sumQty(ownedSets), max: (isPrem ? 150 : 20) + (Number(extraSlots.body_set) || 0) },
          'Back Item': { used: sumQty(ownedBacks), max: (isPrem ? 150 : 20) + (Number(extraSlots.back) || 0) },
          Accessory: { used: sumQty(ownedAccessories), max: (isPrem ? 150 : 20) + (Number(extraSlots.accessory) || 0) },
          Essence: { used: sumQty(essenceList), max: (isPrem ? 150 : 20) + (Number(extraSlots.essence) || 0) },
          Pet: { used: pets.length, max: (isPrem ? 175 : 20) + (Number(extraSlots.pet) || 0) }
        }
      };

      const marketMaterials = [...invMapToList(matMap, 'Material', true), ...invMapToList(curMap, 'Currency', false)];
      const marketRecipes = getAllMarketRecipes().map(rec => {
        const requirements = rec.materials.map(req => {
          const owned = getCnt(req.id);
          const missing = Math.max(0, req.qty - owned);
          return {
            id: req.id,
            name: resolveIdName(req.id),
            required: req.qty,
            owned,
            missing
          };
        });
        return {
          id: rec.id,
          name: resolveIdName(rec.id) || rec.name,
          category: rec.category,
          ready: requirements.every(r => r.missing === 0),
          requirements
        };
      });

      let pveEnergy = null;
      let pveRank = null;
      let pveScore = null;
      try {
        const pveRes = await client.amf('SystemData.getPvEServerInit', [login.sessionKey, 'en']);
        if (pveRes && pveRes.body && Number.isFinite(Number(pveRes.body.character_energy))) {
          pveEnergy = Number(pveRes.body.character_energy);
        }
        const rankRes = await client.amf('PVEService.getRankingList', [login.sessionKey]);
        const rd = rankRes && rankRes.body && rankRes.body.latest_ranking_data;
        if (rd && typeof rd === 'object') {
          if (Number(rd.player_own_ranking) > 0) pveRank = Number(rd.player_own_ranking);
          if (Number.isFinite(Number(rd.player_score))) pveScore = Number(rd.player_score);
        }
      } catch (_) {}

      const prefixId = (prefix, raw) => {
        if (raw == null || raw === '') return '-';
        const clean = String(raw).split('_')[0].trim();
        if (!clean || clean === '0') return '-';
        return resolveIdName(clean.toLowerCase().startsWith(prefix) ? clean : `${prefix}${clean}`);
      };

      const baseHp = Number(x.character_hp) || (60 + level * 40 + (Number(x.character_earth) || 0) * 10);
      const baseCp = Number(x.character_cp) || (60 + level * 40 + (Number(x.character_water) || 0) * 10);

      const data = {
        name: x.character_name || sess.active.name,
        level,
        rankName,
        rankCap,
        gender: Number(x.character_gender) === 0 ? 'Pria' : 'Wanita',
        accountType: Boolean(login.isEmblem || Number(login.accountType) === 2) ? 'Emblem User' : 'Free User',
        examStatus,
        hp: baseHp,
        maxHp: Number(x.character_max_hp) || baseHp,
        cp: baseCp,
        maxCp: Number(x.character_max_cp) || baseCp,
        gold: Number(x.character_gold) || 0,
        tokens: Number(login.tokens !== undefined ? login.tokens : (login.raw && login.raw.result && login.raw.result[2]) || 0),
        xp: Number(x.character_xp) || 0,
        pveEnergy,
        pveRank,
        pveScore,
        stats: {
          taijutsu: Number(x.character_taijutsu) || 0,
          genjutsu: Number(x.character_genjutsu) || 0,
          summon: Number(x.character_summon) || 0,
          control: Number(x.character_control) || 0
        },
        elements: {
          fire: Number(x.character_fire) || 0,
          water: Number(x.character_water) || 0,
          wind: Number(x.character_wind) || 0,
          lightning: Number(x.character_lightning) || 0,
          earth: Number(x.character_earth) || 0
        },
        gear: {
          weapon: prefixId('wpn', x.character_equipped_weapon),
          weaponId: x.character_equipped_weapon ? `wpn${x.character_equipped_weapon}` : '',
          bodySet: prefixId('set', x.character_equipped_body_set),
          bodySetId: x.character_equipped_body_set ? `set${x.character_equipped_body_set}` : '',
          backItem: prefixId('back', x.character_equipped_back_item),
          backItemId: x.character_equipped_back_item ? `back${x.character_equipped_back_item}` : '',
          accessory: prefixId('acc', x.character_equipped_accessory),
          accessoryId: x.character_equipped_accessory ? `acc${x.character_equipped_accessory}` : '',
          hair: prefixId('hair', x.character_hair),
          activePet: activePetObj ? (activePetObj.name || 'Pet Aktif') : 'Tidak ada',
          activePetId: activePetObj ? String(activePetObj.id) : ''
        },
        pets: pets.map(p => ({
          id: String(p.id),
          name: p.name || 'Pet',
          level: Number(p.level) || 1,
          equipped: Boolean(p.equipped === true || p.equipped === 1 || p.equipped === '1')
        })),
        ownedSkills,
        equippedSkills,
        inventory,
        inventorySummary,
        hasSwfIcons: fs.existsSync(path.join(__dirname, 'Asset', 'icons', 'skills')) || fs.existsSync(path.join(__dirname, 'Asset', 'icons', 'items')),
        market: {
          materials: marketMaterials,
          recipes: marketRecipes
        },
        items: {
          huntingPassport: getCnt('509'),
          ramen: getCnt('899'),
          advRamen: getCnt('900'),
          ganFire: getCnt('901'),
          ganSteel: getCnt('902'),
          crystalKari: getCnt('635') || getCnt('1026'),
          heartKari: getCnt('634') || getCnt('1027')
        },
        updatedAt: new Date().toISOString()
      };
      sess.charStatusCache = { charId: String(sess.active.id), data };
      return reply(req, res, 200, data, cookieQueue);
    } catch (err) {
      return reply(req, res, 500, { error: err.message || 'Gagal memuat status karakter.' }, cookieQueue);
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/character/decks') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    let presets = {};
    try {
      if (fs.existsSync(LOADOUT_FILE)) presets = JSON.parse(fs.readFileSync(LOADOUT_FILE, 'utf8')) || {};
    } catch (_) {}
    return reply(req, res, 200, { presets }, cookieQueue);
  }
  if (req.method === 'GET' && url.pathname === '/api/cerberus/status') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const out = {
      rank: sess.lastCerberusRank != null ? sess.lastCerberusRank : null,
      score: sess.lastCerberusScore != null ? sess.lastCerberusScore : null,
      captchaLeft: sess.lastCaptchaLeft != null ? sess.lastCaptchaLeft : null
    };
    try {
      for (const fname of ['coop_report.json', 'cerberus_host_report.json']) {
        const fpath = path.join(ROOT, fname);
        if (!fs.existsSync(fpath)) continue;
        const rep = JSON.parse(fs.readFileSync(fpath, 'utf8'));
        if (out.captchaLeft == null && rep && rep.captchaLeft != null && Number.isFinite(Number(rep.captchaLeft))) {
          out.captchaLeft = Number(rep.captchaLeft);
        }
        if (out.rank == null && rep && rep.rankEnd != null && Number.isFinite(Number(rep.rankEnd))) out.rank = Number(rep.rankEnd);
        if (out.score == null && rep && rep.totalScoreEnd != null && Number.isFinite(Number(rep.totalScoreEnd))) out.score = Number(rep.totalScoreEnd);
        if (Array.isArray(rep && rep.matches) && rep.matches.length > 0) {
          for (let i = rep.matches.length - 1; i >= 0; i--) {
            const m = rep.matches[i];
            if (out.rank == null && m && m.rankAfter != null && Number.isFinite(Number(m.rankAfter))) out.rank = Number(m.rankAfter);
            if (out.score == null && m && m.totalScoreAfter != null && Number.isFinite(Number(m.totalScoreAfter))) out.score = Number(m.totalScoreAfter);
            if (out.rank != null && out.score != null) break;
          }
        }
      }
    } catch (_) {}
    if (!sess.job) {
      try {
        const login = await client.login(sess.user, sess.pass);
        if (login && login.ok) {
          await client.getCharacterByIdWithWait(login, sess.active.id, { maxWaitMs: 25000 });
          const rankRes = await client.amf('PVEService.getRankingList', [login.sessionKey]);
          const data = rankRes && rankRes.body && rankRes.body.latest_ranking_data;
          if (data && typeof data === 'object') {
            const r = Number(data.player_own_ranking);
            const s = Number(data.player_score);
            if (Number.isFinite(r) && r > 0) {
              out.rank = r;
              sess.lastCerberusRank = r;
            }
            if (Number.isFinite(s)) {
              out.score = s;
              sess.lastCerberusScore = s;
            }
          }
        }
      } catch (_) {}
    }
    return reply(req, res, 200, out, cookieQueue);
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

  if (req.method === 'POST' && url.pathname === '/api/character/pet') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const petId = String(data.petId || '').trim();
    const active = Boolean(data.active);
    if (!petId) return reply(req, res, 400, { error: 'Pet belum dipilih.' }, cookieQueue);
    const login = await client.login(sess.user, sess.pass);
    if (!login || !login.ok) return reply(req, res, 502, { error: 'Gagal login ke server.' }, cookieQueue);
    await client.getCharacterByIdWithWait(login, sess.active.id, { maxWaitMs: 30000 });
    const method = active ? 'CharacterDAO.activatePet' : 'CharacterDAO.deactivatePet';
    const resPet = await client.amf(method, [login.sessionKey, Number(petId) || petId]);
    const body = (resPet && resPet.body) || {};
    if (resPet.fault || (body.status !== undefined && Number(body.status) !== 1)) {
      return reply(req, res, 400, { error: body.error || body.message || 'Gagal mengubah status pet di server.' }, cookieQueue);
    }
    sess.charStatusCache = null;
    return reply(req, res, 200, { ok: true }, cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/character/decks') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const act = String(data.action || 'save');
    const name = String(data.name || '').trim();
    if (!name) return reply(req, res, 400, { error: 'Nama preset wajib diisi.' }, cookieQueue);

    let presets = {};
    try {
      if (fs.existsSync(LOADOUT_FILE)) presets = JSON.parse(fs.readFileSync(LOADOUT_FILE, 'utf8')) || {};
    } catch (_) {}

    if (act === 'delete') {
      delete presets[name];
      fs.writeFileSync(LOADOUT_FILE, JSON.stringify(presets, null, 2), 'utf8');
      return reply(req, res, 200, { ok: true, presets }, cookieQueue);
    }

    const skills = Array.isArray(data.skills)
      ? data.skills.map(s => String(s).replace(/^skill/i, '').trim()).filter(Boolean)
      : (presets[name] && Array.isArray(presets[name].skills) ? presets[name].skills : []);

    if (act === 'save') {
      presets[name] = {
        ...(presets[name] || {}),
        char_name: sess.active.name,
        mode: String(data.mode || 'custom'),
        skills,
        created_at: new Date().toISOString()
      };
      fs.writeFileSync(LOADOUT_FILE, JSON.stringify(presets, null, 2), 'utf8');
      return reply(req, res, 200, { ok: true, presets }, cookieQueue);
    }

    if (act === 'apply') {
      const login = await client.login(sess.user, sess.pass);
      if (!login || !login.ok) return reply(req, res, 502, { error: 'Gagal login ke server.' }, cookieQueue);
      const chRes = await client.getCharacterByIdWithWait(login, sess.active.id, { maxWaitMs: 30000 });
      if (!chRes || !chRes.ok || !chRes.result) return reply(req, res, 502, { error: 'Gagal membaca data karakter.' }, cookieQueue);
      const h = mk(login.sessionKey);
      const lv = Number(chRes.result.character_level) || Number(sess.active.level) || 1;
      const arr = [login.sessionKey, sess.active.id, lv, 0, 0, [], 0, 0, 0, 0, ''];
      const upd = await client.amf('CharacterService.updateCharacter', [
        login.sessionKey, sess.active.id, lv, 0, 0, skills,
        0, 0, 0, h.getArrayHash(arr), h.updateSequence(), 0, '', '1', '', 0, '', '', '', ''
      ]);
      const body = (upd && upd.body) || {};
      if (upd.fault || (body.status !== undefined && Number(body.status) !== 1)) {
        return reply(req, res, 400, { error: body.error || body.message || 'Server menolak perubahan skill deck.' }, cookieQueue);
      }
      sess.charStatusCache = null;
      return reply(req, res, 200, { ok: true, presets }, cookieQueue);
    }

    return reply(req, res, 400, { error: 'Aksi deck tidak dikenal.' }, cookieQueue);
  }

  if (req.method === 'POST' && url.pathname === '/api/character/sell') {
    if (!sess.active) return reply(req, res, 401, { error: 'Login dan pilih karakter dahulu.' }, cookieQueue);
    const rawId = String(data.itemId || '').trim();
    const itemId = /^(item|wpn|set|back|acc|hair)\d+$/i.test(rawId)
      ? rawId.toLowerCase()
      : `item${rawId.replace(/^item_?/i, '')}`;
    const qty = Math.max(1, parseInt(data.qty, 10) || 1);
    const confirmProtected = Boolean(data.confirmProtected);
    if (!rawId) return reply(req, res, 400, { error: 'Item tidak valid.' }, cookieQueue);
    if (PROTECTED_SELL_IDS.has(itemId) && !confirmProtected) {
      return reply(req, res, 400, {
        error: `${resolveIdName(itemId)} termasuk item penting. Centang konfirmasi khusus jika tetap ingin menjual.`
      }, cookieQueue);
    }
    const login = await client.login(sess.user, sess.pass);
    if (!login || !login.ok) return reply(req, res, 502, { error: 'Gagal login ke server.' }, cookieQueue);
    await client.getCharacterByIdWithWait(login, sess.active.id, { maxWaitMs: 30000 });
    const h = mk(login.sessionKey);
    const resSell = await client.amf('CharacterDAO.sellItem', [login.sessionKey, itemId, h.updateSequence(), qty]);
    const body = (resSell && resSell.body) || {};
    if (resSell.fault || (body.status !== undefined && Number(body.status) !== 1)) {
      return reply(req, res, 400, { error: body.error || body.message || 'Gagal menjual item di server.' }, cookieQueue);
    }
    sess.charStatusCache = null;
    return reply(req, res, 200, { ok: true, name: resolveIdName(itemId), qty }, cookieQueue);
  }

  reply(req, res, 404, { error: 'Endpoint tidak ditemukan.' }, cookieQueue);
}

const STATIC_CACHE = new Map();
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico', '.svg']);
const MIME_TYPES = {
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

function getStaticEntry(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
  } catch (_) {
    return null;
  }
  const cached = STATIC_CACHE.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }
  const ext = path.extname(filePath).toLowerCase();
  const buf = fs.readFileSync(filePath);
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const gzBuf = COMPRESSIBLE_EXTS.has(ext) ? zlib.gzipSync(buf, { level: 6 }) : null;
  const entry = {
    buf,
    gzBuf,
    etag,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    isImage: IMAGE_EXTS.has(ext),
    contentType: MIME_TYPES[ext] || 'text/html; charset=utf-8'
  };
  STATIC_CACHE.set(filePath, entry);
  return entry;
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

  let entry = null;
  if (file.startsWith(DIST)) entry = getStaticEntry(file);
  if (!entry && asset.startsWith(assetDir)) entry = getStaticEntry(asset);
  if (!entry) entry = getStaticEntry(path.join(DIST, 'index.html'));
  if (!entry) return reply(req, res, 503, { error: 'UI belum dibuild. Jalankan npm run ui:build.' });

  const cacheControl = entry.isImage
    ? 'public, max-age=86400, stale-while-revalidate=604800'
    : 'public, max-age=0, must-revalidate';

  const headers = {
    ...getSecurityHeaders(req),
    'Content-Type': entry.contentType,
    'Cache-Control': cacheControl,
    'ETag': entry.etag,
    'Vary': 'Accept-Encoding'
  };

  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers);
    return res.end();
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (entry.gzBuf && /\bgzip\b/i.test(acceptEnc)) {
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = entry.gzBuf.length;
    res.writeHead(200, headers);
    return res.end(entry.gzBuf);
  }

  headers['Content-Length'] = entry.buf.length;
  res.writeHead(200, headers);
  return res.end(entry.buf);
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
