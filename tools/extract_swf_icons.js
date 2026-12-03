#!/usr/bin/env node
'use strict';
/**
 * tools/extract_swf_icons.js
 * Unduh library SWF ikon Ninja Saga dari CDN resmi dan ekstrak sprite ikon ke ui/Asset/icons/
 * menggunakan JPEXS Free Flash Decompiler (ffdec).
 *
 * Penggunaan:
 *   node tools/extract_swf_icons.js [--ffdec "C:\Program Files (x86)\FFDec\ffdec.bat"]
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const c = require('../nsclient.js');

const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, 'logs', 'swf_cache');
const OUT_ITEMS = path.join(ROOT, 'ui', 'Asset', 'icons', 'items');
const OUT_SKILLS = path.join(ROOT, 'ui', 'Asset', 'icons', 'skills');

const CDN_BASE = 'https://cdn.ninjasaga.cc/cdn/swf/latest/swf';
const SWF_LIST = [
  { kind: 'items', url: `${CDN_BASE}/library/item_icons/item_icon_before_801.swf`, name: 'item_icon_before_801.swf' },
  { kind: 'items', url: `${CDN_BASE}/library/item_icons/item_icon_801-1200.swf`, name: 'item_icon_801-1200.swf' },
  { kind: 'skills', url: `${CDN_BASE}/library/icons/skill_icon_1-500.swf`, name: 'skill_icon_1-500.swf' },
  { kind: 'skills', url: `${CDN_BASE}/library/icons/skill_icon_501-1000.swf`, name: 'skill_icon_501-1000.swf' }
];

function findFfdec(explicitPath) {
  const candidates = [
    explicitPath,
    process.env.FFDEC_PATH,
    'ffdec',
    'C:\\Program Files (x86)\\FFDec\\ffdec.bat',
    'C:\\Program Files\\FFDec\\ffdec.bat'
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === 'ffdec') {
      try {
        execFileSync('where.exe', ['ffdec'], { stdio: 'ignore' });
        return 'ffdec';
      } catch (_) {}
    } else if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

function downloadSwf(url, dest) {
  const args = [...(c.curlProxyArgs ? c.curlProxyArgs() : []), '-sL', '--max-time', '30', '-o', dest, url];
  execFileSync('curl.exe', args, { stdio: 'inherit' });
  if (!fs.existsSync(dest)) return false;
  const sig = fs.readFileSync(dest).slice(0, 3).toString();
  return sig === 'CWS' || sig === 'FWS';
}

function main() {
  const idx = process.argv.indexOf('--ffdec');
  const explicitFfdec = idx >= 0 ? process.argv[idx + 1] : '';
  const ffdec = findFfdec(explicitFfdec);

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(OUT_ITEMS, { recursive: true });
  fs.mkdirSync(OUT_SKILLS, { recursive: true });

  const downloaded = [];
  for (const entry of SWF_LIST) {
    const dest = path.join(CACHE_DIR, entry.name);
    console.log(`Mengunduh ${entry.name}...`);
    const ok = downloadSwf(entry.url, dest);
    if (ok) {
      console.log(`  OK: ${dest}`);
      downloaded.push({ ...entry, dest });
    } else {
      try { fs.unlinkSync(dest); } catch (_) {}
      console.log(`  SKIP: ${entry.name} tidak tersedia di CDN.`);
    }
  }

  if (!ffdec) {
    console.log('\n[INFO] JPEXS FFDec belum ditemukan di sistem.');
    console.log('Install FFDec lalu jalankan: node tools/extract_swf_icons.js --ffdec "C:\\Program Files (x86)\\FFDec\\ffdec.bat"');
    console.log('Sementara itu, Web UI otomatis menggunakan ikon SVG elemen & kategori bawaan.');
    return;
  }

  for (const item of downloaded) {
    const outDir = item.kind === 'skills' ? OUT_SKILLS : OUT_ITEMS;
    console.log(`Mengekstrak sprite dari ${item.name} -> ${outDir}...`);
    execFileSync(ffdec, ['-export', 'sprite', outDir, item.dest], { stdio: 'inherit' });
  }
  console.log('Ekstraksi ikon SWF selesai.');
}

if (require.main === module) {
  main();
}

module.exports = { findFfdec, SWF_LIST };

