'use strict';

const $ = id => document.getElementById(id);

const CONFIG_META = {
  'accounts.txt': {
    cookie: 'nscc_cfg_accounts',
    label: 'Multi Account',
    help: 'Disimpan aman di Cookie Browser Anda (tidak menyentuh file lokal server). Slot "all" otomatis mendeteksi semua karakter.'
  },
  'coop_accounts.txt': {
    cookie: 'nscc_cfg_coop',
    label: 'Co-op Cerberus',
    help: 'Disimpan aman di Cookie Browser Anda untuk fitur Co-op Cerberus / Minotaur quickmatch dan host room.'
  },
  'pvpduel.txt': {
    cookie: 'nscc_cfg_pvp',
    label: 'PvP Duel',
    help: 'Disimpan aman di Cookie Browser Anda untuk pasangan akun pemenang (winner) dan kalah (loser) PvP Duel.'
  }
};

function setCookie(name, value) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function getCookie(name) {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) return decodeURIComponent(trimmed.slice(prefix.length));
  }
  return '';
}

function readCookieConfig(file) {
  const meta = CONFIG_META[file];
  if (!meta) return { rows: [], loserAction: 'pass' };
  const raw = getCookie(meta.cookie);
  if (!raw) return { rows: [], loserAction: 'pass' };
  try {
    const parsed = JSON.parse(raw);
    return {
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
      loserAction: parsed.loserAction === 'dodge' ? 'dodge' : 'pass'
    };
  } catch (_) {
    return { rows: [], loserAction: 'pass' };
  }
}

function writeCookieConfig(file, payload) {
  const meta = CONFIG_META[file];
  if (!meta) return;
  const cleanRows = (payload.rows || []).filter(r => String(r.username || '').trim() && String(r.password || '').trim());
  setCookie(meta.cookie, JSON.stringify({
    rows: cleanRows,
    loserAction: payload.loserAction === 'dodge' ? 'dodge' : 'pass'
  }));
}

function serializeConfigText(file) {
  const data = readCookieConfig(file);
  const lines = [];
  if (file === 'pvpduel.txt' && data.rows.length) {
    lines.push(`loserAction:${data.loserAction === 'dodge' ? 'dodge' : 'pass'}`);
  }
  for (const row of data.rows) {
    const user = String(row.username || '').trim();
    const pass = String(row.password || '').trim();
    if (!user || !pass) continue;
    if (file === 'accounts.txt') {
      lines.push(`${user}:${pass}:${String(row.targetLevel || '80').trim() || '80'}:${String(row.slot || 'all').trim() || 'all'}`);
    } else {
      const defRole = file === 'coop_accounts.txt' ? 'main' : 'winner';
      lines.push(`${String(row.role || defRole).trim() || defRole}:${user}:${pass}:${String(row.slot || '1').trim() || '1'}`);
    }
  }
  return lines.join('\n');
}

function getAllSerializedConfigs() {
  return {
    'accounts.txt': serializeConfigText('accounts.txt'),
    'coop_accounts.txt': serializeConfigText('coop_accounts.txt'),
    'pvpduel.txt': serializeConfigText('pvpduel.txt')
  };
}

function refreshCookieConfigStatus() {
  state.configs = Object.keys(CONFIG_META).map(file => {
    const data = readCookieConfig(file);
    return { file, exists: data.rows.length > 0, count: data.rows.length };
  });
}

const DEFAULT_CERBERUS_HEADS = [
  { id: '5330', label: 'Kepala Utama', hp: 128420, maxHp: 128420 },
  { id: '5331', label: 'Kepala #2', hp: 83620, maxHp: 83620 },
  { id: '5332', label: 'Kepala #3', hp: 83620, maxHp: 83620 }
];

function createDefaultCerberusState(preserveMeta = null) {
  return {
    active: false,
    hasLiveData: false,
    updatedAt: null,
    heads: DEFAULT_CERBERUS_HEADS.map(h => ({ ...h })),
    players: [],
    playerMaxHp: {},
    rank: preserveMeta ? preserveMeta.rank : null,
    score: preserveMeta ? preserveMeta.score : null,
    captchaLeft: preserveMeta ? preserveMeta.captchaLeft : null
  };
}

const state = {
  gateUnlocked: false,
  isVercel: false,
  session: { loggedIn: false, active: null, chars: [] },
  actions: [],
  configs: [],
  selected: null,
  input: {},
  job: null,
  lastJobLabel: '',
  lastJobEnded: false,
  logs: [],
  search: '',
  logFilter: '',
  categoryFilter: 'all',
  autoScroll: true,
  expandedTerm: false,
  sseConnected: false,
  expandedGroups: new Set(),
  expandedSubgroups: new Set(),
  configEditor: { file: 'accounts.txt', rows: [], loserAction: 'pass' },
  cerberus: createDefaultCerberusState(),
  charStatus: null,
  charStatusLoading: false,
  charStatusError: '',
  charTab: 'profile',
  charDecks: {},
  deckDraftName: 'Hunting House',
  deckDraftSkills: [],
  deckSearch: '',
  invFilter: 'all',
  invSearch: '',
  marketFilter: 'all',
  marketCat: 'all',
  marketSearch: '',
  sellTarget: null
};

const ICON_PATHS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13.9 17 22l-5-3-5 3 1.5-8.1"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/>',
  gamepad: '<rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4M15 11h.01M18 13h.01"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  sparkles: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2Z"/>',
  snowflake: '<path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1"/>',
  scroll: '<path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v3h4"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/>',
  trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7Z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>'
};

function iconForAction(action) {
  const id = action.id || '';
  const g = action.group || '';
  let key = 'activity';
  if (id === 'play-web') key = 'gamepad';
  else if (id.includes('status') || id === 'state') key = 'activity';
  else if (id.includes('loop')) key = 'repeat';
  else if (id.includes('mini')) key = 'gamepad';
  else if (id.includes('gacha') || id.includes('lucky')) key = 'sparkles';
  else if (id.includes('claim')) key = 'gift';
  else if (id.includes('history')) key = 'history';
  else if (id === 'missions') key = 'scroll';
  else if (id.includes('level') || id === 'mission-only') key = 'trend';
  else if (id.includes('academy')) key = 'book';
  else if (id.includes('coop')) key = 'shield';
  else if (id === 'pvp') key = 'sword';
  else if (id.includes('dummy')) key = 'users';
  else if (g === 'Daily') key = id === 'daily-login' ? 'calendar' : 'sun';
  else if (g === 'Hunting') key = 'target';
  else if (g === 'Thanksgiving') key = 'award';
  else if (g === 'Christmas') key = 'snowflake';
  else if (g === 'Misi & Level') key = 'sword';
  else if (g === 'Karakter') key = 'user';
  else if (g === 'Multi Account') key = 'layers';
  return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[key] || ICON_PATHS.activity}</svg>`;
}

async function call(url, opts = {}) {
  const r = await fetch(url, opts);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Request gagal');
  return data;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripAnsi(text) {
  return String(text).replace(/\x1b\[[0-9;]*m/g, '');
}

function isNoiseLine(text) {
  return !text || /^[\s=\-*_~─│┌┐└┘├┤+|.]+$/.test(text);
}

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('toastHost').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function formatDuration(startedAt) {
  if (!startedAt) return '00:00';
  const sec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function parseStructuredLine(text) {
  const cleaned = text
    .replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, '')
    .replace(/^[-*•]+\s*/, '')
    .trim();

  if (cleaned.startsWith('DMG_EVENT ')) {
    try {
      const ev = JSON.parse(cleaned.slice('DMG_EVENT '.length));
      const dmgStr = formatHpNum(ev.totalDamage || 0);
      return {
        title: 'Damage Serangan',
        detail: `${ev.attacker || 'Tim'} memakai ${ev.skill || 'Serangan'} → -${dmgStr} DMG ke Cerberus`,
        pill: `-${dmgStr} DMG`
      };
    } catch (_) {}
  }

  if (cleaned.startsWith('TEAM_STATE ')) {
    try {
      const parsed = JSON.parse(cleaned.slice('TEAM_STATE '.length));
      const summary = (parsed.players || []).map(p => {
        const hpStr = p.hp != null ? `${formatHpNum(p.hp)}${p.maxHp ? '/' + formatHpNum(p.maxHp) : ''}` : '?';
        const buffsStr = Array.isArray(p.buffs) && p.buffs.length ? ` [${p.buffs.join(', ')}]` : '';
        return `${p.name || p.id}: ${hpStr}${buffsStr}`;
      }).join(' | ');
      return { title: 'Team HP & Buff', detail: summary || 'Update tim', pill: `${(parsed.players || []).length} Player` };
    } catch (_) {}
  }

  let title = '';
  let detail = cleaned;
  let pill = '';

  const colonIdx = cleaned.indexOf(':');
  if (colonIdx > 1 && colonIdx < 36) {
    title = cleaned.slice(0, colonIdx).trim();
    detail = cleaned.slice(colonIdx + 1).trim();
  }

  const pipeIdx = detail.lastIndexOf('|');
  if (pipeIdx > 0) {
    const tail = detail.slice(pipeIdx + 1).trim();
    if (tail.length <= 28) {
      pill = tail;
      detail = detail.slice(0, pipeIdx).trim();
    }
  }

  return { title, detail: detail || cleaned, pill };
}

function classifyEvent(stream, rawText) {
  const text = stripAnsi(rawText).trim();
  const low = text.toLowerCase();
  const parsed = parseStructuredLine(text);

  if (stream === 'stderr' || /\b(error|err|gagal|failed|exception|fatal|timeout|ditolak)\b/.test(low)) {
    return { kind: 'error', tag: 'ERROR', text, ...parsed };
  }
  if (stream === 'system') {
    return { kind: 'system', tag: 'SISTEM', text, ...parsed };
  }
  if (/\b(win|menang|reward|claim|klaim|berhasil|sukses|success|level up|sudah diklaim|siap diklaim|selesai|ok)\b/.test(low)) {
    return { kind: 'success', tag: 'SUKSES', text, ...parsed };
  }
  if (/\b(battle|attack|jutsu|serang|boss|stage|round|turn|eudemon|thanksgiving battle|christmas battle|siap battle)\b/.test(low)) {
    return { kind: 'battle', tag: 'BATTLE', text, ...parsed };
  }
  return { kind: 'info', tag: 'INFO', text, ...parsed };
}

function renderAuthOrApp() {
  if (!state.gateUnlocked) {
    $('appCodeGate').classList.remove('hidden');
    $('authGate').classList.add('hidden');
    $('appShell').classList.add('hidden');
    return;
  }

  $('appCodeGate').classList.add('hidden');
  const loggedIn = Boolean(state.session.active);
  $('authGate').classList.toggle('hidden', loggedIn);
  $('appShell').classList.toggle('hidden', !loggedIn);

  if (!loggedIn) {
    const hasChars = state.session.chars.length > 0;
    $('loginStep').classList.toggle('hidden', hasChars);
    $('charsSection').classList.toggle('hidden', !hasChars);
    if (hasChars) renderCharButtons($('chars'), pickCharacter);
    return;
  }

  renderProfile();
  renderSidebar();
  renderWorkspace();
  renderStatus();
  renderActivity();
}

function renderNavItemHtml(a) {
  return `
    <button type="button" class="nav-item ${a.mode === 'embed' ? 'featured' : ''} ${state.selected?.id === a.id ? 'selected' : ''}" data-id="${escapeHtml(a.id)}">
      <span class="nav-item-left">
        ${iconForAction(a)}
        <span>${escapeHtml(a.label)}</span>
      </span>
      <i class="mode-dot ${escapeHtml(a.mode || 'once')}" title="${escapeHtml(a.mode || 'once')}"></i>
    </button>
  `;
}

function renderSidebar() {
  const q = state.search.trim().toLowerCase();
  const filtered = q
    ? state.actions.filter(a =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.subgroup || '').toLowerCase().includes(q) ||
        (a.desc || '').toLowerCase().includes(q)
      )
    : state.actions;

  const groups = [...new Set(filtered.map(a => a.group))];
  const nav = $('nav');
  if (!groups.length) {
    nav.innerHTML = '<div class="nav-empty-msg">Tidak ada menu yang cocok.</div>';
    return;
  }

  nav.innerHTML = groups.map(group => {
    const items = filtered.filter(a => a.group === group);
    const isCollapsed = !q && !state.expandedGroups.has(group);
    const hasSubgroups = items.some(a => a.subgroup);

    let itemsHtml = '';
    if (hasSubgroups) {
      const subNames = [...new Set(items.map(a => a.subgroup || 'Lainnya'))];
      itemsHtml = subNames.map(sub => {
        const subKey = `${group}::${sub}`;
        const subItems = items.filter(a => (a.subgroup || 'Lainnya') === sub);
        const subCollapsed = !q && !state.expandedSubgroups.has(subKey);
        return `
          <div class="nav-subgroup ${subCollapsed ? 'collapsed' : ''}" data-subgroup="${escapeHtml(subKey)}">
            <button type="button" class="nav-subgroup-head" data-subgroup="${escapeHtml(subKey)}" aria-expanded="${!subCollapsed}">
              <span class="nav-group-title">
                <svg class="nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg>
                <span>${escapeHtml(sub)}</span>
              </span>
              <span class="count">${subItems.length}</span>
            </button>
            <div class="nav-subgroup-items">
              ${subItems.map(renderNavItemHtml).join('')}
            </div>
          </div>
        `;
      }).join('');
    } else {
      itemsHtml = items.map(renderNavItemHtml).join('');
    }

    return `
      <section class="nav-group ${isCollapsed ? 'collapsed' : ''}" data-group="${escapeHtml(group)}">
        <button type="button" class="nav-group-head" data-group="${escapeHtml(group)}" aria-expanded="${!isCollapsed}">
          <span class="nav-group-title">
            <svg class="nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg>
            <span>${escapeHtml(group)}</span>
          </span>
          <span class="count">${items.length}</span>
        </button>
        <div class="nav-group-items">
          ${itemsHtml}
        </div>
      </section>
    `;
  }).join('');

  nav.querySelectorAll('.nav-group-head').forEach(btn => {
    btn.onclick = () => {
      const grp = btn.dataset.group;
      if (state.expandedGroups.has(grp)) state.expandedGroups.delete(grp);
      else state.expandedGroups.add(grp);
      renderSidebar();
    };
  });

  nav.querySelectorAll('.nav-subgroup-head').forEach(btn => {
    btn.onclick = () => {
      const subKey = btn.dataset.subgroup;
      if (state.expandedSubgroups.has(subKey)) state.expandedSubgroups.delete(subKey);
      else state.expandedSubgroups.add(subKey);
      renderSidebar();
    };
  });

  nav.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => {
      const next = state.actions.find(a => a.id === btn.dataset.id);
      if (!next) return;
      selectAction(next);
      if (window.innerWidth <= 960) closeMobileDrawer();
    };
  });
}

async function loadCerberusStatus() {
  if (!state.session || !state.session.active) return;
  try {
    const info = await call('/api/cerberus/status');
    if (info.rank != null) state.cerberus.rank = info.rank;
    if (info.score != null) state.cerberus.score = info.score;
    if (info.captchaLeft != null) state.cerberus.captchaLeft = info.captchaLeft;
    renderCerberusMonitor();
  renderCharacterStatus();
  } catch (_) {}
}

async function loadCharacterStatus(force = false) {
  if (!state.session || !state.session.active) return;
  state.charStatusLoading = true;
  state.charStatusError = '';
  renderCharacterStatus();
  try {
    const [data, deckRes] = await Promise.all([
      call(`/api/character/status${force ? '?refresh=1' : ''}`),
      call('/api/character/decks').catch(() => ({ presets: {} }))
    ]);
    state.charStatus = data;
    state.charDecks = (deckRes && deckRes.presets) || {};
    if (!state.deckDraftSkills.length && Array.isArray(data.equippedSkills)) {
      state.deckDraftSkills = data.equippedSkills.map(s => (typeof s === 'object' ? s.id : String(s)));
    }
  } catch (err) {
    state.charStatusError = err.message || 'Gagal memuat status karakter.';
  } finally {
    state.charStatusLoading = false;
    renderCharacterStatus();
  }
}

function openSellModal(item) {
  state.sellTarget = item;
  $('sellItemDesc').textContent = `Item: ${item.name} (Stok tersedia: ${item.qty})`;
  $('sellQtyInput').value = '1';
  $('sellQtyInput').max = String(item.qty);
  $('sellProtectCheck').checked = false;
  $('sellProtectWrap').classList.toggle('hidden', !item.protected);
  $('sellModal').classList.remove('hidden');
}

function closeSellModal() {
  state.sellTarget = null;
  $('sellModal').classList.add('hidden');
}

async function submitSellItem() {
  const item = state.sellTarget;
  if (!item) return;
  const qty = Math.max(1, Math.min(item.qty, parseInt($('sellQtyInput').value, 10) || 1));
  const confirmProtected = $('sellProtectCheck').checked;
  if (item.protected && !confirmProtected) {
    toast('Centang konfirmasi terlebih dahulu karena item ini dilindungi.', 'error');
    return;
  }
  try {
    $('confirmSellBtn').disabled = true;
    const res = await call('/api/character/sell', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: item.id, qty, confirmProtected })
    });
    toast(`Berhasil menjual ${res.name} x${res.qty}`, 'success');
    closeSellModal();
    await loadCharacterStatus(true);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    $('confirmSellBtn').disabled = false;
  }
}

function getElementKey(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('lightning')) return 'lightning';
  if (c.includes('fire')) return 'fire';
  if (c.includes('water')) return 'water';
  if (c.includes('wind')) return 'wind';
  if (c.includes('earth')) return 'earth';
  if (c.includes('taijutsu')) return 'taijutsu';
  if (c.includes('genjutsu')) return 'genjutsu';
  if (c.includes('senjutsu')) return 'senjutsu';
  return 'kinjutsu';
}

function elementIconSvg(elKey) {
  const paths = {
    lightning: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
    fire: '<path d="M12 2c.5 3.5 3 5 3 8a4 4 0 0 1-8 0c0-2 1-4 2.5-5.5C9.5 6.5 11 7 11 7s-.5-3 1-5Z"/><path d="M12 22a6 6 0 0 0 6-6c0-4-3-7-6-10-3 3-6 6-6 10a6 6 0 0 0 6 6Z"/>',
    water: '<path d="M12 2.7C12 2.7 6 9.5 6 14a6 6 0 0 0 12 0c0-4.5-6-11.3-6-11.3Z"/>',
    wind: '<path d="M17.7 7.7A2.5 2.5 0 1 1 19 12H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
    earth: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
    taijutsu: '<path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a6 6 0 0 0 12 0v-3a2 2 0 0 0-4 0"/>',
    genjutsu: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    senjutsu: '<path d="m12 2 2.9 6.2L22 9.2l-5 4.9 1.2 6.9L12 17.8 5.8 21 7 14.1 2 9.2l7.1-1L12 2Z"/>',
    kinjutsu: '<circle cx="12" cy="12" r="9"/><path d="m12 7 3.5 6h-7L12 7Z"/><circle cx="12" cy="13" r="1.5"/>'
  };
  return `<svg class="el-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[elKey] || paths.kinjutsu}</svg>`;
}

function categoryIconSvg(category) {
  const c = String(category || '').toLowerCase();
  let path = ICON_PATHS.sparkles;
  if (c.includes('weapon')) path = ICON_PATHS.sword;
  else if (c.includes('set') || c.includes('clothing')) path = ICON_PATHS.shield;
  else if (c.includes('back')) path = ICON_PATHS.layers;
  else if (c.includes('accessory')) path = ICON_PATHS.award;
  else if (c.includes('hair')) path = ICON_PATHS.user;
  else if (c.includes('pet')) path = ICON_PATHS.users;
  else if (c.includes('material')) path = ICON_PATHS.sparkles;
  else if (c.includes('currency') || c.includes('token')) path = '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M9.5 10.5h5"/>';
  else if (c.includes('consumable') || c.includes('essence')) path = ICON_PATHS.gift;
  return `<svg class="cat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}

function renderEntityIcon(kind, id, fallbackSvg, hasSwfIcons) {
  if (!hasSwfIcons || !id) {
    return `<span class="entity-icon-wrap">${fallbackSvg}</span>`;
  }
  const cleanId = escapeHtml(String(id).replace(/^pet_/, ''));
  return `<span class="entity-icon-wrap"><img class="entity-icon-img" src="/icons/${escapeHtml(kind)}/${cleanId}.png" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'"><span class="entity-icon-fb" style="display:none">${fallbackSvg}</span></span>`;
}

function renderCharacterStatus() {
  const panel = $('charStatusPanel');
  if (!panel) return;
  const visible = Boolean(state.selected && state.selected.id === 'state' && state.session && state.session.active);
  panel.classList.toggle('hidden', !visible);
  if (!visible) return;

  const tabsEl = $('charStatusTabs');
  if (tabsEl) {
    tabsEl.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === state.charTab);
    });
  }

  const body = $('charStatusBody');
  const d = state.charStatus;
  if (state.charStatusLoading && !d) {
    $('csName').textContent = state.session.active.name || 'Memuat...';
    $('csTypeBadge').className = 'cerberus-badge waiting';
    $('csTypeBadge').textContent = 'MEMUAT...';
    $('csSubline').textContent = 'Mengambil status lengkap karakter dari server...';
    body.innerHTML = '<div class="char-status-loading">Sedang memuat data karakter...</div>';
    return;
  }
  if (state.charStatusError && !d) {
    $('csName').textContent = state.session.active.name || 'Karakter';
    $('csTypeBadge').className = 'cerberus-badge defeated';
    $('csTypeBadge').textContent = 'GAGAL';
    $('csSubline').textContent = state.charStatusError;
    body.innerHTML = '';
    return;
  }
  if (!d) return;

  $('csName').textContent = `${d.name} · Lv. ${d.level}`;
  $('csTypeBadge').className = `cerberus-badge ${d.accountType === 'Emblem User' ? 'live' : 'waiting'}`;
  $('csTypeBadge').textContent = d.accountType;
  $('csSubline').textContent = `${d.rankName} (Cap Lv.${d.rankCap}) · ${d.gender} · ${d.examStatus}`;

  const fmt = n => (n != null && Number.isFinite(Number(n)) ? Number(n).toLocaleString('id-ID') : '-');
  const skillLabel = s => (typeof s === 'object' ? s.name : String(s));

  if (state.charTab === 'profile') {
    const pets = Array.isArray(d.pets) ? d.pets : [];
    body.innerHTML = `
      <div class="cs-grid-metrics">
        <div class="cs-stat"><span>HP / CP Dasar</span><strong>${fmt(d.hp)} / ${fmt(d.cp)}</strong></div>
        <div class="cs-stat"><span>Gold</span><strong>${fmt(d.gold)}</strong></div>
        <div class="cs-stat"><span>Tokens</span><strong>${fmt(d.tokens)}</strong></div>
        <div class="cs-stat"><span>Total XP</span><strong>${fmt(d.xp)}</strong></div>
        <div class="cs-stat"><span>PvE Energy</span><strong>${d.pveEnergy != null ? fmt(d.pveEnergy) : '-'}</strong></div>
        <div class="cs-stat"><span>Cerberus Rank / Score</span><strong>${d.pveRank != null ? '#' + fmt(d.pveRank) : '-'} / ${d.pveScore != null ? fmt(d.pveScore) : '-'}</strong></div>
      </div>
      <div class="cs-two-col">
        <div class="cs-box">
          <h4>Atribut &amp; Elemen</h4>
          <div class="cs-kv-list">
            <div><span>Fire / Water / Wind</span><b>${fmt(d.elements?.fire)} / ${fmt(d.elements?.water)} / ${fmt(d.elements?.wind)}</b></div>
            <div><span>Lightning / Earth</span><b>${fmt(d.elements?.lightning)} / ${fmt(d.elements?.earth)}</b></div>
            <div><span>Taijutsu / Genjutsu</span><b>${fmt(d.stats?.taijutsu)} / ${fmt(d.stats?.genjutsu)}</b></div>
            <div><span>Summon / Control</span><b>${fmt(d.stats?.summon)} / ${fmt(d.stats?.control)}</b></div>
          </div>
        </div>
        <div class="cs-box">
          <h4>Perlengkapan &amp; Kontrol Pet</h4>
          <div class="cs-kv-list">
            <div><span class="cs-gear-label">${categoryIconSvg('Weapon')} Weapon</span><b>${escapeHtml(d.gear?.weapon || '-')}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Clothing Set')} Clothing Set</span><b>${escapeHtml(d.gear?.bodySet || '-')}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Back Item')} Back Item</span><b>${escapeHtml(d.gear?.backItem || '-')}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Accessory')} Accessory</span><b>${escapeHtml(d.gear?.accessory || '-')}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Hairstyle')} Hairstyle</span><b>${escapeHtml(d.gear?.hair || '-')}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Pet')} Pet Aktif</span><b>${escapeHtml(d.gear?.activePet || 'Tidak ada')}</b></div>
          </div>
          ${pets.length ? `
            <div class="cs-pet-control">
              <select id="csPetSelect">
                ${pets.map(p => `<option value="${escapeHtml(p.id)}" ${p.equipped ? 'selected' : ''}>${escapeHtml(p.name)} (Lv.${p.level})${p.equipped ? ' [Aktif]' : ''}</option>`).join('')}
              </select>
              <button id="csPetActivateBtn" class="mini-btn" type="button">Pasang Pet</button>
              <button id="csPetDeactivateBtn" class="mini-btn danger" type="button">Lepas Pet</button>
            </div>
          ` : ''}
        </div>
        <div class="cs-box">
          <h4>Inventori Penting</h4>
          <div class="cs-kv-list">
            <div><span class="cs-gear-label">${categoryIconSvg('Essence')} Hunting Passport</span><b>${fmt(d.items?.huntingPassport)} tiket</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Consumable')} Ramen (+10) / Adv. Ramen</span><b>${fmt(d.items?.ramen)} / ${fmt(d.items?.advRamen)}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Consumable')} Gan Fire God / Steel</span><b>${fmt(d.items?.ganFire)} / ${fmt(d.items?.ganSteel)}</b></div>
            <div><span class="cs-gear-label">${categoryIconSvg('Material')} Crystal / Heart of Kari</span><b>${fmt(d.items?.crystalKari)} / ${fmt(d.items?.heartKari)}</b></div>
          </div>
        </div>
        <div class="cs-box">
          <h4>Skill Terpasang (${(d.equippedSkills || []).length})</h4>
          <div class="cs-skill-tags">
            ${(d.equippedSkills && d.equippedSkills.length)
              ? d.equippedSkills.map(sk => {
                  const elKey = getElementKey(typeof sk === 'object' ? sk.category : '');
                  return `<span class="cs-skill-pill" data-el="${elKey}">${renderEntityIcon('skills', sk.id ? 'skill' + sk.id : '', elementIconSvg(elKey), d.hasSwfIcons)}<span>${escapeHtml(skillLabel(sk))}</span></span>`;
                }).join('')
              : '<span class="player-buff-empty">Belum ada skill terpasang</span>'}
          </div>
        </div>
      </div>
    `;
    const actBtn = $('csPetActivateBtn');
    const deactBtn = $('csPetDeactivateBtn');
    if (actBtn) {
      actBtn.onclick = async () => {
        const petId = $('csPetSelect').value;
        try {
          await call('/api/character/pet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ petId, active: true }) });
          toast('Pet berhasil diaktifkan.', 'success');
          loadCharacterStatus(true);
        } catch (e) { toast(e.message, 'error'); }
      };
    }
    if (deactBtn) {
      deactBtn.onclick = async () => {
        const petId = d.gear?.activePetId || $('csPetSelect').value;
        try {
          await call('/api/character/pet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ petId, active: false }) });
          toast('Pet berhasil dinonaktifkan.', 'success');
          loadCharacterStatus(true);
        } catch (e) { toast(e.message, 'error'); }
      };
    }
    return;
  }

  const owned = Array.isArray(d.ownedSkills) ? d.ownedSkills : [];
  const SKILL_GROUP_ORDER = ['Lightning', 'Fire', 'Water', 'Wind', 'Earth', 'Taijutsu', 'Genjutsu', 'Senjutsu', 'Kinjutsu / Khusus'];
  const groupBySkillCat = list => {
    const map = new Map();
    for (const item of list) {
      const cat = item.category || 'Kinjutsu / Khusus';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(item);
    }
    return [...map.entries()].sort((a, b) => {
      const ia = SKILL_GROUP_ORDER.indexOf(a[0]);
      const ib = SKILL_GROUP_ORDER.indexOf(b[0]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  };

  if (state.charTab === 'deck') {
    const selectedSet = new Set(state.deckDraftSkills);
    const selectedObjs = [...selectedSet].map(sid => owned.find(o => o.id === sid) || { id: sid, name: skillLabel(sid), category: Number(sid) >= 3000 ? 'Senjutsu' : 'Kinjutsu / Khusus' });
    const normalCount = selectedObjs.filter(s => s.category !== 'Senjutsu').length;
    const senjutsuCount = selectedObjs.filter(s => s.category === 'Senjutsu').length;
    const presetNames = [...new Set(['Hunting House', 'PvE Cerberus', 'Daily & Leveling', 'PvP Duel', ...Object.keys(state.charDecks || {})])];
    const q = state.deckSearch.trim().toLowerCase();
    const filteredSkills = q ? owned.filter(sk => sk.name.toLowerCase().includes(q) || (sk.category || '').toLowerCase().includes(q)) : owned;

    const groupedSelected = groupBySkillCat(selectedObjs);
    const groupedPool = groupBySkillCat(filteredSkills);

    body.innerHTML = `
      <div class="cs-deck-bar">
        <div class="cs-deck-inputs">
          <label class="field">
            <span>Pilih Preset / Mode</span>
            <select id="csDeckPresetSel">
              ${presetNames.map(n => `<option value="${escapeHtml(n)}" ${state.deckDraftName === n ? 'selected' : ''}>${escapeHtml(n)}${state.charDecks[n] ? ' (Tersimpan)' : ''}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>Nama Preset Baru / Kustom</span>
            <input id="csDeckNameInput" type="text" value="${escapeHtml(state.deckDraftName)}">
          </label>
        </div>
        <div class="cs-deck-actions">
          <button id="csDeckSaveBtn" class="btn btn-ghost" type="button">Simpan Preset</button>
          <button id="csDeckApplyBtn" class="btn btn-primary" type="button">Terapkan ke Karakter</button>
          ${state.charDecks[state.deckDraftName] ? '<button id="csDeckDeleteBtn" class="btn btn-danger" type="button">Hapus Preset</button>' : ''}
          <button id="csGoAcademyBtn" class="btn btn-ghost" type="button">Academy Learn Jutsu</button>
        </div>
      </div>
      <div class="cs-deck-selected">
        <div class="cs-pool-head">
          <h4>Skill Dipilih</h4>
          <span class="cs-deck-counter">Slot Normal: <b>${normalCount} / 8</b> · Senjutsu: <b>${senjutsuCount}</b></span>
        </div>
        ${groupedSelected.length
          ? groupedSelected.map(([cat, list]) => {
              const elKey = getElementKey(cat);
              return `
              <div class="cs-skill-group" data-el="${elKey}">
                <span class="cs-skill-group-title" data-el="${elKey}">${elementIconSvg(elKey)}<span>${escapeHtml(cat)} (${list.length})</span></span>
                <div class="cs-skill-tags">
                  ${list.map(sk => `<button type="button" class="cs-skill-pill active-toggle" data-el="${elKey}" data-sid="${escapeHtml(sk.id)}">${renderEntityIcon('skills', 'skill' + sk.id, elementIconSvg(elKey), d.hasSwfIcons)}<span>${escapeHtml(sk.name)}</span><span class="skill-rm">×</span></button>`).join('')}
                </div>
              </div>
            `;
            }).join('')
          : '<span class="player-buff-empty">Pilih skill dari daftar di bawah.</span>'}
      </div>
      <div class="cs-deck-pool">
        <div class="cs-pool-head">
          <h4>Semua Jutsu Dimiliki (${owned.length})</h4>
          <input id="csDeckSearchInput" class="log-filter" type="search" placeholder="Cari nama jutsu / elemen..." value="${escapeHtml(state.deckSearch)}">
        </div>
        <div class="cs-skill-groups-wrap">
          ${groupedPool.map(([cat, list]) => {
            const elKey = getElementKey(cat);
            return `
            <div class="cs-skill-group" data-el="${elKey}">
              <span class="cs-skill-group-title" data-el="${elKey}">${elementIconSvg(elKey)}<span>${escapeHtml(cat)} (${list.length})</span></span>
              <div class="cs-skill-grid">
                ${list.map(sk => {
                  const active = selectedSet.has(sk.id);
                  return `<button type="button" class="cs-skill-choice ${active ? 'selected' : ''}" data-el="${elKey}" data-sid="${escapeHtml(sk.id)}">${renderEntityIcon('skills', 'skill' + sk.id, elementIconSvg(elKey), d.hasSwfIcons)}<span>${escapeHtml(sk.name)}</span></button>`;
                }).join('')}
              </div>
            </div>
          `;
          }).join('')}
        </div>
      </div>
    `;

    $('csDeckPresetSel').onchange = e => {
      const name = e.target.value;
      state.deckDraftName = name;
      if (state.charDecks[name] && Array.isArray(state.charDecks[name].skills)) {
        state.deckDraftSkills = state.charDecks[name].skills.map(String);
      }
      renderCharacterStatus();
    };
    $('csDeckNameInput').oninput = e => { state.deckDraftName = e.target.value; };
    $('csDeckSearchInput').oninput = e => { state.deckSearch = e.target.value; renderCharacterStatus(); };
    $('csDeckSaveBtn').onclick = async () => {
      try {
        const res = await call('/api/character/decks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save', name: state.deckDraftName, skills: state.deckDraftSkills })
        });
        state.charDecks = res.presets || state.charDecks;
        toast(`Preset "${state.deckDraftName}" disimpan.`, 'success');
        renderCharacterStatus();
      } catch (e) { toast(e.message, 'error'); }
    };
    $('csDeckApplyBtn').onclick = async () => {
      try {
        await call('/api/character/decks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'apply', name: state.deckDraftName, skills: state.deckDraftSkills })
        });
        toast('Deck skill berhasil diterapkan ke karakter!', 'success');
        loadCharacterStatus(true);
      } catch (e) { toast(e.message, 'error'); }
    };
    if ($('csDeckDeleteBtn')) {
      $('csDeckDeleteBtn').onclick = async () => {
        try {
          const res = await call('/api/character/decks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', name: state.deckDraftName })
          });
          state.charDecks = res.presets || {};
          toast(`Preset "${state.deckDraftName}" dihapus.`, 'info');
          renderCharacterStatus();
        } catch (e) { toast(e.message, 'error'); }
      };
    }
    $('csGoAcademyBtn').onclick = () => {
      const acad = state.actions.find(a => a.id === 'academy-once');
      if (acad) selectAction(acad);
    };
    body.querySelectorAll('[data-sid]').forEach(btn => {
      btn.onclick = () => {
        const sid = btn.dataset.sid;
        if (selectedSet.has(sid)) {
          state.deckDraftSkills = state.deckDraftSkills.filter(x => x !== sid);
        } else {
          const skObj = owned.find(o => o.id === sid);
          const isSen = (skObj && skObj.category === 'Senjutsu') || Number(sid) >= 3000;
          if (!isSen && normalCount >= 8) {
            toast('Maksimal 8 skill normal di deck! Lepas salah satu skill normal terlebih dahulu.', 'error');
            return;
          }
          state.deckDraftSkills = [...state.deckDraftSkills, sid];
        }
        renderCharacterStatus();
      };
    });
    return;
  }

  if (state.charTab === 'inventory') {
    const items = Array.isArray(d.inventory) ? d.inventory : [];
    const invSum = d.inventorySummary || { totalItems: items.reduce((s, it) => s + (Number(it.qty) || 0), 0), categories: {} };
    const cats = ['all', ...new Set(items.map(i => i.category))];
    const q = state.invSearch.trim().toLowerCase();
    const filtered = items.filter(i => {
      if (state.invFilter !== 'all' && i.category !== state.invFilter) return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.category.toLowerCase().includes(q)) return false;
      return true;
    });

    const capEntries = Object.entries(invSum.categories || {});
    body.innerHTML = `
      <div class="cs-inv-cap-strip">
        <span class="cs-cap-pill total">Total Item: <b>${fmt(invSum.totalItems)}</b></span>
        ${capEntries.map(([catName, info]) => `
          <span class="cs-cap-pill ${info.used >= info.max ? 'full' : ''}">${escapeHtml(catName)}: <b>${fmt(info.used)} / ${fmt(info.max)}</b></span>
        `).join('')}
      </div>
      <div class="cs-inv-toolbar">
        <div class="filter-chips">
          ${cats.map(c => `<button type="button" class="chip ${state.invFilter === c ? 'active' : ''}" data-cat="${escapeHtml(c)}">${c === 'all' ? 'Semua' : escapeHtml(c)}</button>`).join('')}
        </div>
        <input id="csInvSearch" class="log-filter" type="search" placeholder="Cari nama item..." value="${escapeHtml(state.invSearch)}">
      </div>
      <div class="cs-inv-list">
        ${filtered.length ? filtered.map((it, idx) => `
          <div class="cs-inv-row">
            <div class="cs-inv-left">
              ${renderEntityIcon('items', it.id, categoryIconSvg(it.category), d.hasSwfIcons)}
              <div class="cs-inv-info">
                <strong>${escapeHtml(it.name)}</strong>
                <span class="cs-inv-cat">${escapeHtml(it.category)}${it.protected ? ' · <span class="prot-tag">Dilindungi</span>' : ''}</span>
              </div>
            </div>
            <div class="cs-inv-right">
              <span class="cs-inv-qty">×${fmt(it.qty)}</span>
              ${it.sellable ? `<button type="button" class="mini-btn danger cs-sell-btn" data-idx="${idx}">Jual</button>` : '<span class="cs-inv-nosell">-</span>'}
            </div>
          </div>
        `).join('') : '<div class="char-status-loading">Tidak ada item yang cocok.</div>'}
      </div>
    `;
    $('csInvSearch').oninput = e => { state.invSearch = e.target.value; renderCharacterStatus(); };
    body.querySelectorAll('[data-cat]').forEach(btn => {
      btn.onclick = () => { state.invFilter = btn.dataset.cat; renderCharacterStatus(); };
    });
    body.querySelectorAll('.cs-sell-btn').forEach(btn => {
      btn.onclick = () => {
        const item = filtered[Number(btn.dataset.idx)];
        if (item) openSellModal(item);
      };
    });
    return;
  }

  if (state.charTab === 'market') {
    const recipes = (d.market && d.market.recipes) || [];
    const mats = (d.market && d.market.materials) || [];
    const marketCats = ['all', ...new Set(recipes.map(r => r.category))];
    const mq = state.marketSearch.trim().toLowerCase();
    const filteredRecipes = recipes.filter(r => {
      if (state.marketFilter === 'ready' && !r.ready) return false;
      if (state.marketFilter === 'missing' && r.ready) return false;
      if (state.marketCat !== 'all' && r.category !== state.marketCat) return false;
      if (mq && !r.name.toLowerCase().includes(mq) && !r.category.toLowerCase().includes(mq)) return false;
      return true;
    });
    const readyCount = recipes.filter(r => r.ready).length;

    const groupedMarket = [];
    const catMap = new Map();
    for (const r of filteredRecipes) {
      if (!catMap.has(r.category)) catMap.set(r.category, []);
      catMap.get(r.category).push(r);
    }
    for (const [cat, list] of catMap.entries()) groupedMarket.push([cat, list]);

    body.innerHTML = `
      <div class="cs-inv-toolbar">
        <div class="filter-chips">
          <button type="button" class="chip ${state.marketFilter === 'all' ? 'active' : ''}" data-mf="all">Semua (${recipes.length})</button>
          <button type="button" class="chip ${state.marketFilter === 'ready' ? 'active' : ''}" data-mf="ready">Siap Craft (${readyCount})</button>
          <button type="button" class="chip ${state.marketFilter === 'missing' ? 'active' : ''}" data-mf="missing">Kurang Bahan (${recipes.length - readyCount})</button>
        </div>
        <input id="csMarketSearch" class="log-filter" type="search" placeholder="Cari senjata / item forge..." value="${escapeHtml(state.marketSearch)}">
      </div>
      <div class="cs-inv-toolbar">
        <div class="filter-chips">
          ${marketCats.map(c => `<button type="button" class="chip ${state.marketCat === c ? 'active' : ''}" data-mc="${escapeHtml(c)}">${c === 'all' ? 'Semua Kategori' : escapeHtml(c)}</button>`).join('')}
        </div>
      </div>
      ${groupedMarket.length ? groupedMarket.map(([cat, list]) => `
        <div class="cs-market-group">
          <h4 class="cs-market-group-title">${categoryIconSvg(cat)}<span>${escapeHtml(cat)} (${list.length})</span></h4>
          <div class="cs-two-col">
            ${list.map(rec => `
              <div class="cs-box">
                <div class="cs-recipe-head">
                  <h4>${escapeHtml(rec.name)}</h4>
                  <span class="cerberus-badge ${rec.ready ? 'live' : 'defeated'}">${rec.ready ? 'SIAP' : 'KURANG'}</span>
                </div>
                <div class="cs-kv-list">
                  ${rec.requirements.map(r => `
                    <div>
                      <span>${escapeHtml(r.name)}</span>
                      <b class="${r.missing > 0 ? 'text-danger' : 'text-ok'}">${fmt(r.owned)} / ${fmt(r.required)}${r.missing > 0 ? ` (Kurang ${fmt(r.missing)})` : ' ✓'}</b>
                    </div>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `).join('') : '<div class="char-status-loading">Tidak ada resep yang cocok.</div>'}
      <div class="cs-box cs-market-stock">
        <h4>Semua Material Dimiliki (${mats.length})</h4>
        <div class="cs-skill-tags">
          ${mats.length
            ? mats.map(m => `<span class="cs-skill-pill" data-el="earth">${renderEntityIcon('items', m.id, categoryIconSvg('Material'), d.hasSwfIcons)}<span>${escapeHtml(m.name)} ×${fmt(m.qty)}</span></span>`).join('')
            : '<span class="player-buff-empty">Belum ada material tercatat.</span>'}
        </div>
      </div>
    `;
    $('csMarketSearch').oninput = e => { state.marketSearch = e.target.value; renderCharacterStatus(); };
    body.querySelectorAll('[data-mf]').forEach(btn => {
      btn.onclick = () => { state.marketFilter = btn.dataset.mf; renderCharacterStatus(); };
    });
    body.querySelectorAll('[data-mc]').forEach(btn => {
      btn.onclick = () => { state.marketCat = btn.dataset.mc; renderCharacterStatus(); };
    });
  }
}

function selectAction(action) {
  state.selected = action;
  state.input = Object.fromEntries((action.fields || []).map(f => [f.name, f.value ?? '']));
  renderSidebar();
  renderWorkspace();
  if (action && (action.id === 'coop-join' || action.id === 'coop-host')) {
    loadCerberusStatus();
  }
  if (action && action.id === 'state') {
    loadCharacterStatus();
  }
}

function renderProfile() {
  const box = $('profileCard');
  const active = state.session.active;
  if (!active) return;

  const initial = (active.name || 'N').trim().charAt(0).toUpperCase();
  box.innerHTML = `
    <div class="avatar-ring">${escapeHtml(initial)}</div>
    <div class="nav-profile-meta">
      <strong title="${escapeHtml(active.name)}">${escapeHtml(active.name)}</strong>
      <small>Lv. ${escapeHtml(active.level)} · Slot ${escapeHtml(active.slot)}</small>
    </div>
    <div class="nav-profile-btns">
      <button type="button" id="switchCharBtn" class="nav-pill-btn">Ganti</button>
      <button type="button" id="logoutBtn" class="nav-pill-btn danger">Logout</button>
    </div>
  `;

  $('switchCharBtn').onclick = openCharModal;
  $('logoutBtn').onclick = doLogout;
}

function renderStatus() {
  const sseClass = `sse-pill ${state.sseConnected ? 'connected' : ''}`;
  const sseLabel = state.sseConnected ? 'Server Terhubung' : 'Menghubungkan...';
  ['sseStatus', 'authSseStatus'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.className = sseClass;
    el.querySelector('span').textContent = sseLabel;
  });

  const pill = $('statusPill');
  const text = $('statusText');
  const badge = $('activityStateBadge');
  const subtitle = $('activitySubtitle');

  if (state.job) {
    const dur = formatDuration(state.job.startedAt);
    pill.className = 'status-pill running';
    text.textContent = `RUNNING · ${state.job.label} · ${dur}`;
    badge.className = 'activity-badge running';
    badge.textContent = 'BERJALAN';
    subtitle.textContent = `Sedang menjalankan: ${state.job.label}`;
    $('metricTimer').textContent = dur;
  } else {
    pill.className = 'status-pill ready';
    text.textContent = 'READY';
    badge.className = `activity-badge ${state.lastJobEnded ? 'done' : 'idle'}`;
    badge.textContent = state.lastJobEnded ? 'SELESAI' : 'IDLE';
    if (state.lastJobEnded && state.lastJobLabel) {
      subtitle.textContent = `Selesai menjalankan: ${state.lastJobLabel}`;
    } else if (!state.logs.length) {
      subtitle.textContent = 'Pilih menu di sebelah kiri dan klik Jalankan untuk melihat hasil secara real-time.';
    }
  }
}

function renderCharButtons(container, onPick) {
  container.innerHTML = state.session.chars.map(c => {
    const isActive = state.session.active && String(state.session.active.id) === String(c.id);
    return `
      <button type="button" class="char-card ${isActive ? 'active' : ''}" data-id="${escapeHtml(c.id)}">
        <strong>${escapeHtml(c.name)}</strong>
        <span>Lv. ${escapeHtml(c.level)} · ${escapeHtml(c.gender)} · Slot ${escapeHtml(c.slot)}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.char-card').forEach(btn => {
    btn.onclick = () => onPick(btn.dataset.id);
  });
}

function isFieldVisibleClient(field, action) {
  if (!field || !field.showWhen) return true;
  const parent = (action.fields || []).find(f => f.name === field.showWhen.field);
  if (parent && !isFieldVisibleClient(parent, action)) return false;
  const val = state.input[field.showWhen.field] !== undefined
    ? String(state.input[field.showWhen.field])
    : String((parent && parent.value) ?? '');
  return Array.isArray(field.showWhen.in) && field.showWhen.in.includes(val);
}

function renderActionFields(action) {
  const fieldsEl = $('fields');
  if (!action) {
    fieldsEl.innerHTML = '';
    return;
  }
  const visibleFields = (action.fields || []).filter(f => isFieldVisibleClient(f, action));
  fieldsEl.innerHTML = visibleFields.map(f => {
    const val = state.input[f.name] ?? f.value ?? '';
    if (f.type === 'select' && Array.isArray(f.options)) {
      return `
        <label class="field field-select">
          <span>${escapeHtml(f.label)}</span>
          <select data-field="${escapeHtml(f.name)}">
            ${f.options.map(opt => `
              <option value="${escapeHtml(opt.value)}" ${String(val) === String(opt.value) ? 'selected' : ''}>${escapeHtml(opt.label)}</option>
            `).join('')}
          </select>
        </label>
      `;
    }
    return `
      <label class="field">
        <span>${escapeHtml(f.label)}</span>
        <input data-field="${escapeHtml(f.name)}" type="${escapeHtml(f.type || 'text')}" value="${escapeHtml(val)}">
      </label>
    `;
  }).join('');

  fieldsEl.querySelectorAll('input').forEach(inp => {
    inp.oninput = () => {
      state.input[inp.dataset.field] = inp.value;
    };
  });

  fieldsEl.querySelectorAll('select').forEach(sel => {
    sel.onchange = () => {
      state.input[sel.dataset.field] = sel.value;
      renderActionFields(action);
    };
  });
}

function renderWorkspace() {
  const action = state.selected;
  $('breadcrumbGroup').textContent = action ? action.group : 'NINJA SAGA BOT';
  $('title').textContent = action ? action.label : 'Memuat...';

  const modeBadge = $('modeBadge');
  if (action && action.mode) {
    modeBadge.textContent = action.mode.toUpperCase();
    modeBadge.classList.remove('hidden');
  } else {
    modeBadge.classList.add('hidden');
  }

  const isEmbed = Boolean(action && action.mode === 'embed');
  const isStateView = Boolean(action && action.id === 'state' && state.session && state.session.active);
  $('actionView').classList.toggle('hidden', isEmbed || isStateView);
  $('activityPanel').classList.toggle('hidden', isEmbed || isStateView);
  $('gameClientView').classList.toggle('hidden', !isEmbed);

  if (isEmbed) {
    $('cerberusMonitor').classList.add('hidden');
    return;
  }

  renderCerberusMonitor();
  renderCharacterStatus();

  if (action) {
    $('description').textContent = action.desc || `${action.group} · jalankan perintah lewat panel kontrol.`;
    renderActionFields(action);
  }

  $('run').disabled = Boolean(state.job);
  $('stop').disabled = !state.job;

  $('configStrip').innerHTML = state.configs.map(cfg => {
    const label = CONFIG_META[cfg.file]?.label || cfg.file;
    return `
      <button type="button" class="cfg-badge ${cfg.exists && cfg.count > 0 ? 'ok' : 'missing'}" data-file="${escapeHtml(cfg.file)}">
        <i></i>
        <span>${escapeHtml(label)}: ${cfg.exists ? `${cfg.count} akun` : 'belum diisi'}</span>
      </button>
    `;
  }).join('');

  $('configStrip').querySelectorAll('.cfg-badge').forEach(btn => {
    btn.onclick = () => openConfigModal(btn.dataset.file);
  });
}

function renderActivity() {
  const total = state.logs.length;
  const successCount = state.logs.filter(x => x.kind === 'success').length;
  const battleCount = state.logs.filter(x => x.kind === 'battle').length;
  const errorCount = state.logs.filter(x => x.kind === 'error').length;

  $('metricTotal').textContent = String(total);
  $('metricSuccess').textContent = String(successCount);
  $('metricBattle').textContent = String(battleCount);
  $('metricError').textContent = String(errorCount);

  const q = state.logFilter.trim().toLowerCase();
  const cat = state.categoryFilter;
  const filtered = state.logs.filter(item => {
    if (cat !== 'all' && item.kind !== cat) return false;
    if (q && !item.text.toLowerCase().includes(q)) return false;
    return true;
  });

  const feedEl = $('activityFeed');
  if (!filtered.length) {
    feedEl.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 6v6l4 2"/><circle cx="12" cy="12" r="10"/></svg>
        <strong>${total ? 'Tidak ada aktivitas sesuai filter' : 'Belum ada aktivitas berjalan'}</strong>
        <span>${total ? 'Ubah kata kunci atau filter kategori di atas.' : 'Semua progres battle, klaim reward, dan status karakter akan tampil rapi di sini.'}</span>
      </div>
    `;
  } else {
    const visible = filtered.length > 150 ? filtered.slice(-150) : filtered;
    feedEl.innerHTML = visible.map(item => `
      <div class="event-card ${escapeHtml(item.kind)}">
        <span class="event-tag">${escapeHtml(item.tag)}</span>
        <div class="event-body">
          ${item.title ? `<span class="event-title">${escapeHtml(item.title)}</span>` : ''}
          <span class="event-detail">${escapeHtml(item.detail)}</span>
          ${item.pill ? `<span class="event-pill">${escapeHtml(item.pill)}</span>` : ''}
        </div>
        <span class="event-time">${escapeHtml(new Date(item.at).toLocaleTimeString())}</span>
      </div>
    `).join('');
  }
  if (state.autoScroll) feedEl.scrollTop = feedEl.scrollHeight;
}

function formatHpNum(n) {
  return Math.max(0, Math.round(Number(n) || 0)).toLocaleString('id-ID');
}

function isCerberusVisible() {
  const isCoopSelected = state.selected && (state.selected.id === 'coop-join' || state.selected.id === 'coop-host');
  const isCoopRunning = state.job && (state.job.id === 'coop-join' || state.job.id === 'coop-host');
  const hasMeta = state.cerberus && (state.cerberus.rank != null || state.cerberus.score != null || state.cerberus.captchaLeft != null);
  return Boolean((state.cerberus && state.cerberus.active) || isCoopSelected || isCoopRunning || hasMeta);
}

function spawnDamageBalloon(payload) {
  const overlay = $('cerberusDmgOverlay');
  if (!overlay || !payload || !(Number(payload.totalDamage) > 0)) return;
  const el = document.createElement('div');
  el.className = 'dmg-balloon';
  const offset = Math.round((Math.random() - 0.5) * 38);
  el.style.left = `calc(50% + ${offset}px)`;
  el.innerHTML = `<strong>-${formatHpNum(payload.totalDamage)}</strong>${payload.skill ? `<span>${escapeHtml(payload.skill)}</span>` : ''}`;
  overlay.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

function parseCerberusLine(line, at) {
  let changed = false;

  const dmgIdx = line.indexOf('DMG_EVENT ');
  if (dmgIdx >= 0) {
    try {
      const payload = JSON.parse(line.slice(dmgIdx + 'DMG_EVENT '.length).trim());
      spawnDamageBalloon(payload);
    } catch (_) {}
  }

  const captchaMatch = line.match(/(?:CAPTCHA_STATUS\s+)?fails_left=(\d+)/i);
  if (captchaMatch) {
    const val = Number(captchaMatch[1]);
    if (Number.isFinite(val)) {
      state.cerberus.captchaLeft = val;
      changed = true;
    }
  }

  const rankTagMatch = line.match(/CERBERUS_RANK\s+rank=([^\s]+)\s+score=([^\s]+)/i);
  if (rankTagMatch) {
    const r = Number(rankTagMatch[1]);
    const s = Number(rankTagMatch[2]);
    if (Number.isFinite(r) && r > 0) { state.cerberus.rank = r; changed = true; }
    if (Number.isFinite(s)) { state.cerberus.score = s; changed = true; }
  } else {
    const rankMatch = line.match(/\bRank:\s*#(\d+)/i);
    if (rankMatch) {
      const r = Number(rankMatch[1]);
      if (Number.isFinite(r) && r > 0) { state.cerberus.rank = r; changed = true; }
    }
    const scoreMatch = line.match(/\bTotal Score:\s*([\d.,]+)/i);
    if (scoreMatch) {
      const s = Number(scoreMatch[1].replace(/[.,]/g, ''));
      if (Number.isFinite(s)) { state.cerberus.score = s; changed = true; }
    }
  }

  const teamIdx = line.indexOf('TEAM_STATE ');
  if (teamIdx >= 0) {
    try {
      const payload = JSON.parse(line.slice(teamIdx + 'TEAM_STATE '.length).trim());
      if (Array.isArray(payload.players)) {
        if (!state.cerberus.playerMaxHp) state.cerberus.playerMaxHp = {};
        for (const p of payload.players) {
          const curMax = Number(state.cerberus.playerMaxHp[p.id]) || 0;
          const nextMax = Math.max(curMax, Number(p.maxHp) || 0, Number(p.hp) || 0);
          if (nextMax > 0) state.cerberus.playerMaxHp[p.id] = nextMax;
        }
        state.cerberus.players = payload.players;
        state.cerberus.active = true;
        state.cerberus.updatedAt = at || new Date().toISOString();
        changed = true;
      }
    } catch (_) {}
  }

  if (/\b(?:WIN|LOSE)\s+CERBERUS\b/i.test(line) || /\bRETRY\s*\(/i.test(line) || /\bSERVER\s+(?:force_lobby|destroy_battle)\b/i.test(line) || /\bbattle_(?:win|lose|finish)\b/i.test(line)) {
    if (state.cerberus.active || state.cerberus.hasLiveData || (state.cerberus.players && state.cerberus.players.length)) {
      state.cerberus = createDefaultCerberusState(state.cerberus);
      return true;
    }
    return changed;
  }
  if (/\bRECV\s+info\/(?:join|init|start|start_atb)\b/i.test(line) || /\bbattle_start\b/i.test(line)) {
    if (!state.cerberus.active) {
      state.cerberus = { ...createDefaultCerberusState(state.cerberus), active: true, updatedAt: at || new Date().toISOString() };
      changed = true;
    }
  }
  const match = line.match(/bossHP=\[([^\]]*)\]/i);
  if (match) {
    const rawList = match[1].trim();
    if (rawList) {
      const prevById = new Map(state.cerberus.heads.map(h => [String(h.id), h]));
      const nextHeads = [];
      const tokens = rawList.split(',').map(s => s.trim()).filter(Boolean);
      tokens.forEach((tok, idx) => {
        const m = tok.match(/^([^:]+):([0-9.]+)(?:\/([0-9.]+))?$/);
        if (!m) return;
        const id = String(m[1]).trim();
        const hp = Math.max(0, Number(m[2]));
        const prev = prevById.get(id) || state.cerberus.heads[idx];
        const parsedMax = m[3] != null ? Number(m[3]) : null;
        const maxHp = Number.isFinite(parsedMax) && parsedMax > 0
          ? parsedMax
          : (prev && prev.maxHp ? prev.maxHp : Math.max(hp, idx === 0 ? 128420 : 83620));
        const label = idx === 0 ? 'Kepala Utama' : `Kepala #${idx + 1}`;
        nextHeads.push({ id, label, hp: Number.isFinite(hp) ? hp : 0, maxHp });
      });
      if (nextHeads.length > 0) {
        while (nextHeads.length < 3) {
          const fallback = DEFAULT_CERBERUS_HEADS[nextHeads.length];
          const existing = state.cerberus.heads[nextHeads.length] || fallback;
          nextHeads.push({ ...existing });
        }
        state.cerberus.heads = nextHeads.slice(0, 3);
        state.cerberus.hasLiveData = true;
        state.cerberus.active = true;
        state.cerberus.updatedAt = at || new Date().toISOString();
        changed = true;
      }
    }
  }
  return changed;
}

function renderCerberusMonitor() {
  const panel = $('cerberusMonitor');
  if (!panel) return;
  const isEmbed = Boolean(state.selected && state.selected.mode === 'embed');
  const visible = !isEmbed && isCerberusVisible();
  panel.classList.toggle('hidden', !visible);
  if (!visible) return;

  const cerb = state.cerberus;
  const heads = cerb.heads || DEFAULT_CERBERUS_HEADS;
  const totalHp = heads.reduce((s, h) => s + Math.max(0, Number(h.hp) || 0), 0);
  const totalMax = heads.reduce((s, h) => s + Math.max(1, Number(h.maxHp) || 1), 0);
  const allDead = cerb.hasLiveData && totalHp <= 0;

  const badge = $('cerberusLiveBadge');
  if (allDead) {
    badge.className = 'cerberus-badge defeated';
    badge.textContent = 'DEFEATED';
  } else if (cerb.hasLiveData) {
    badge.className = 'cerberus-badge live';
    badge.textContent = 'LIVE HP';
  } else if (state.job && (state.job.id === 'coop-join' || state.job.id === 'coop-host')) {
    badge.className = 'cerberus-badge waiting';
    badge.textContent = 'MENUNGGU BATTLE';
  } else {
    badge.className = 'cerberus-badge waiting';
    badge.textContent = 'SIAP MONITOR';
  }

  $('cerberusRank').textContent = cerb.rank != null ? `#${formatHpNum(cerb.rank)}` : '-';
  $('cerberusScore').textContent = cerb.score != null ? formatHpNum(cerb.score) : '-';
  const capPill = $('cerberusCaptchaPill');
  const capEl = $('cerberusCaptchaLeft');
  if (cerb.captchaLeft != null) {
    const isCritical = cerb.captchaLeft <= 3;
    capPill.classList.toggle('danger', isCritical);
    capEl.textContent = isCritical ? `${cerb.captchaLeft} (STOP!)` : String(cerb.captchaLeft);
  } else {
    capPill.classList.remove('danger');
    capEl.textContent = '-';
  }

  $('cerberusTotalHp').textContent = `${formatHpNum(totalHp)} / ${formatHpNum(totalMax)}`;
  $('cerberusLastUpdate').textContent = cerb.hasLiveData && cerb.updatedAt
    ? `Update ${new Date(cerb.updatedAt).toLocaleTimeString()}`
    : 'Belum ada data live';

  const battleVisible = Boolean(cerb.active);
  $('cerberusSummaryPill').classList.toggle('hidden', !battleVisible);
  $('cerberusBody').classList.toggle('hidden', !battleVisible);
  $('cerberusTeamSection').classList.toggle('hidden', !battleVisible);

  const teamGrid = $('cerberusTeamGrid');
  if (teamGrid) {
    const players = Array.isArray(cerb.players) && cerb.players.length > 0
      ? cerb.players.slice(0, 3)
      : [
          { id: 'self', name: (state.session.active && state.session.active.name) || 'Player 1 (Anda)', hp: null, maxHp: null, isSelf: true, buffs: [] },
          { id: 'mate1', name: 'Teammate 1', hp: null, maxHp: null, isSelf: false, buffs: [] },
          { id: 'mate2', name: 'Teammate 2', hp: null, maxHp: null, isSelf: false, buffs: [] }
        ];
    teamGrid.innerHTML = players.map(p => {
      const hpKnown = p.hp != null && Number.isFinite(Number(p.hp));
      const hpVal = hpKnown ? Math.max(0, Number(p.hp)) : 0;
      const trackedMax = cerb.playerMaxHp && Number(cerb.playerMaxHp[p.id]);
      const maxVal = Math.max(Number(p.maxHp) || 0, trackedMax || 0, hpVal, 1);
      const pct = hpKnown ? Math.max(0, Math.min(100, (hpVal / maxVal) * 100)) : 0;
      const dead = Boolean(p.dead || p.left || (hpKnown && hpVal <= 0));
      const low = !dead && hpKnown && pct <= 35;
      const buffs = Array.isArray(p.buffs) ? p.buffs.filter(Boolean) : [];
      const avatarSrc = p.isSelf ? '/player_self.png' : '/player_mate.png';
      const hpLabel = hpKnown
        ? `${formatHpNum(hpVal)} / ${formatHpNum(maxVal)} (${pct.toFixed(0)}%)`
        : 'Menunggu data';
      return `
        <div class="cerberus-player-card ${p.isSelf ? 'self' : ''} ${dead ? 'dead' : ''} ${low ? 'low' : ''}">
          <div class="player-top">
            <div class="player-buffs">
              ${buffs.length
                ? buffs.map(b => `<span class="player-buff-badge">${escapeHtml(b)}</span>`).join('')
                : '<span class="player-buff-empty">Tidak ada buff</span>'}
            </div>
            <div class="player-name-row">
              <strong class="player-name" title="${escapeHtml(p.name || p.id)}">${escapeHtml(p.name || p.id)}</strong>
              ${p.level != null ? `<span class="player-lv-tag">Lv.${escapeHtml(p.level)}</span>` : ''}
              ${p.isSelf ? '<span class="player-self-tag">ANDA</span>' : ''}
            </div>
          </div>
          <div class="player-avatar-wrap">
            <img src="${avatarSrc}" alt="${escapeHtml(p.name || 'Player')}" class="player-avatar">
            ${dead ? '<span class="player-dead-overlay">KO</span>' : ''}
          </div>
          <div class="player-hp-wrap">
            <div class="player-hp-meta">
              <span>HP</span>
              <strong>${escapeHtml(hpLabel)}</strong>
            </div>
            <div class="player-hp-track">
              <div class="player-hp-fill" style="width:${hpKnown ? pct.toFixed(1) : 0}%"></div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  const barsHost = $('cerberusBars');
  if (barsHost.children.length !== 3) {
    barsHost.innerHTML = heads.map((_, idx) => `
      <div class="cerb-hp-row" data-head-idx="${idx}">
        <div class="cerb-hp-meta">
          <span class="cerb-hp-name"></span>
          <span class="cerb-hp-val"></span>
        </div>
        <div class="cerb-hp-track">
          <div class="cerb-hp-fill"></div>
        </div>
      </div>
    `).join('');
  }

  heads.slice(0, 3).forEach((h, idx) => {
    const row = barsHost.children[idx];
    if (!row) return;
    const hp = Math.max(0, Number(h.hp) || 0);
    const maxHp = Math.max(1, Number(h.maxHp) || 1);
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    const dead = cerb.hasLiveData && hp <= 0;
    const low = !dead && pct <= 25;

    row.classList.toggle('dead', dead);
    row.classList.toggle('low', low);
    row.querySelector('.cerb-hp-name').textContent = `${h.label} (#${h.id})`;
    row.querySelector('.cerb-hp-val').textContent = `${formatHpNum(hp)} / ${formatHpNum(maxHp)} (${pct.toFixed(1)}%)`;
    const fill = row.querySelector('.cerb-hp-fill');
    fill.style.width = `${pct.toFixed(2)}%`;
  });
}

let _activityRaf = 0;
function scheduleRenderActivity() {
  if (_activityRaf) return;
  _activityRaf = requestAnimationFrame(() => {
    _activityRaf = 0;
    renderActivity();
  });
}

function pushLogChunk(entry, skipRender = false) {
  const lines = String(entry.text || '')
    .split(/\r?\n/)
    .map(l => stripAnsi(l).trim())
    .filter(l => !isNoiseLine(l));

  let cerberusUpdated = false;
  for (const line of lines) {
    if (parseCerberusLine(line, entry.at)) cerberusUpdated = true;
    const parsed = classifyEvent(entry.stream, line);
    state.logs.push({
      stream: entry.stream,
      at: entry.at,
      kind: parsed.kind,
      tag: parsed.tag,
      text: parsed.text,
      title: parsed.title,
      detail: parsed.detail,
      pill: parsed.pill
    });
  }
  if (state.logs.length > 600) state.logs.splice(0, state.logs.length - 600);
  if (!skipRender) {
    scheduleRenderActivity();
    if (cerberusUpdated) renderCerberusMonitor();
  }
  return cerberusUpdated;
}

// Config Editor Modal
async function openConfigModal(file = 'accounts.txt') {
  state.configEditor.file = file;
  $('configModal').classList.remove('hidden');
  await loadConfigTab(file);
}

function closeConfigModal() {
  $('configModal').classList.add('hidden');
}

function loadConfigTab(file) {
  state.configEditor.file = file;
  $('configTabs').querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.file === file);
  });
  $('configHelpText').textContent = CONFIG_META[file]?.help || '';

  const res = readCookieConfig(file);
  state.configEditor.rows = res.rows.map(r => ({ ...r }));
  state.configEditor.loserAction = res.loserAction || 'pass';
  renderConfigTable();
}

function renderConfigTable() {
  const { file, rows, loserAction } = state.configEditor;
  const isMulti = file === 'accounts.txt';
  const isPvp = file === 'pvpduel.txt';

  $('pvpOptionsBar').classList.toggle('hidden', !isPvp);
  if (isPvp) $('pvpLoserAction').value = loserAction;

  $('configTableHead').innerHTML = isMulti
    ? '<tr><th>Username</th><th>Password</th><th>Target Level</th><th>Karakter / Slot</th><th class="col-action"></th></tr>'
    : '<tr><th>Peran (Role)</th><th>Username</th><th>Password</th><th>Karakter / Slot</th><th class="col-action"></th></tr>';

  if (!rows.length) {
    $('configTableBody').innerHTML = '<tr><td colspan="5" class="table-empty-cell">Belum ada akun. Klik "+ Tambah Akun" untuk menambahkan.</td></tr>';
    return;
  }

  $('configTableBody').innerHTML = rows.map((row, idx) => {
    const roleOptions = isPvp
      ? `<select data-idx="${idx}" data-key="role"><option value="winner" ${row.role === 'winner' ? 'selected' : ''}>winner</option><option value="loser" ${row.role === 'loser' ? 'selected' : ''}>loser</option></select>`
      : `<input data-idx="${idx}" data-key="role" value="${escapeHtml(row.role || 'main')}" placeholder="main">`;

    let slotControl = `<input data-idx="${idx}" data-key="slot" value="${escapeHtml(row.slot || (isMulti ? 'all' : '1'))}" placeholder="${isMulti ? 'all / 1 / 1,2' : '1'}">`;
    if (Array.isArray(row._chars) && row._chars.length > 0) {
      const currentSlot = String(row.slot || (isMulti ? 'all' : '1'));
      const charOpts = row._chars.map(c =>
        `<option value="${escapeHtml(c.slot)}" ${currentSlot === String(c.slot) ? 'selected' : ''}>Slot ${escapeHtml(c.slot)} · ${escapeHtml(c.name)} (Lv. ${escapeHtml(c.level)})</option>`
      ).join('');
      const allOpt = isMulti ? `<option value="all" ${currentSlot === 'all' ? 'selected' : ''}>Semua Karakter (all)</option>` : '';
      slotControl = `<select data-idx="${idx}" data-key="slot">${allOpt}${charOpts}</select>`;
    }

    return `
      <tr>
        ${isMulti ? '' : `<td>${roleOptions}</td>`}
        <td><input data-idx="${idx}" data-key="username" value="${escapeHtml(row.username || '')}" placeholder="Username"></td>
        <td><input data-idx="${idx}" data-key="password" type="password" value="${escapeHtml(row.password || '')}" placeholder="Password"></td>
        ${isMulti ? `<td><input data-idx="${idx}" data-key="targetLevel" type="number" value="${escapeHtml(row.targetLevel || '80')}" placeholder="80"></td>` : ''}
        <td>
          <div class="slot-cell">
            ${slotControl}
            <button type="button" class="mini-btn load-chars-btn" data-idx="${idx}" title="Login & pilih karakter dari akun ini">${row._loading ? '...' : 'Pilih Char'}</button>
          </div>
        </td>
        <td><button type="button" class="mini-btn danger del-row-btn" data-idx="${idx}">Hapus</button></td>
      </tr>
    `;
  }).join('');

  $('configTableBody').querySelectorAll('input, select').forEach(el => {
    el.oninput = () => {
      const idx = Number(el.dataset.idx);
      state.configEditor.rows[idx][el.dataset.key] = el.value;
    };
  });

  $('configTableBody').querySelectorAll('.load-chars-btn').forEach(btn => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.idx);
      const row = state.configEditor.rows[idx];
      if (!row.username || !row.password) {
        return toast('Isi Username dan Password dahulu untuk memuat karakter.', 'error');
      }
      row._loading = true;
      renderConfigTable();
      try {
        const res = await call('/api/session/inspect-chars', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: row.username, pass: row.password })
        });
        row._chars = res.chars || [];
        if (row._chars.length && (!row.slot || (isMulti && row.slot === ''))) {
          row.slot = String(row._chars[0].slot);
        }
        toast(`${row._chars.length} karakter ditemukan untuk ${row.username}.`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        row._loading = false;
        renderConfigTable();
      }
    };
  });

  $('configTableBody').querySelectorAll('.del-row-btn').forEach(btn => {
    btn.onclick = () => {
      state.configEditor.rows.splice(Number(btn.dataset.idx), 1);
      renderConfigTable();
    };
  });
}

async function pickCharacter(id) {
  try {
    state.session = await call('/api/session/character', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    state.charStatus = null;
    state.deckDraftSkills = [];
    const stateAction = state.actions.find(a => a.id === 'state');
    if (stateAction) {
      state.selected = stateAction;
      state.input = {};
    }
    closeCharModal();
    renderAuthOrApp();
    if (state.selected && (state.selected.id === 'coop-join' || state.selected.id === 'coop-host')) {
      loadCerberusStatus();
    }
    if (state.selected && state.selected.id === 'state') {
      loadCharacterStatus(true);
    }
    toast(`Selamat datang, ${state.session.active.name}!`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function doLogout() {
  try {
    state.session = await call('/api/session/logout', { method: 'POST' });
    renderAuthOrApp();
    toast('Berhasil logout dari sesi UI.');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openCharModal() {
  renderCharButtons($('modalCharGrid'), pickCharacter);
  $('charModal').classList.remove('hidden');
}

function closeCharModal() {
  $('charModal').classList.add('hidden');
}

function toggleSidebar() {
  if (window.innerWidth <= 960) {
    const isOpen = $('sidebar').classList.toggle('open');
    $('drawerBackdrop').classList.toggle('hidden', !isOpen);
  } else {
    $('appShell').classList.toggle('sidebar-collapsed');
  }
}

function closeMobileDrawer() {
  $('sidebar').classList.remove('open');
  $('drawerBackdrop').classList.add('hidden');
}

async function init() {
  try {
    const [session, actions, job] = await Promise.all([
      call('/api/session'),
      call('/api/actions'),
      call('/api/run/current')
    ]);
    state.session = session;
    state.actions = actions;
    state.job = job;
    if (job) state.lastJobLabel = job.label;
    refreshCookieConfigStatus();
    if (!state.selected && actions[0]) {
      const def = actions.find(a => a.id === 'state') || actions.find(a => a.mode !== 'embed') || actions[0];
      state.selected = def;
      state.input = Object.fromEntries((def.fields || []).map(f => [f.name, f.value ?? '']));
    }
    renderAuthOrApp();
    renderStatus();
    if (state.session && state.session.active && state.selected && state.selected.id === 'state') {
      loadCharacterStatus();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

function connectSSE() {
  const source = new EventSource('/api/events');
  source.onopen = () => {
    state.sseConnected = true;
    renderStatus();
  };
  source.onerror = () => {
    state.sseConnected = false;
    renderStatus();
  };
  source.addEventListener('init', e => {
    const rows = JSON.parse(e.data);
    if (Array.isArray(rows) && rows.length) {
      state.logs = [];
      let cerb = false;
      for (const row of rows) {
        if (pushLogChunk(row, true)) cerb = true;
      }
      scheduleRenderActivity();
      if (cerb) renderCerberusMonitor();
    }
  });
  source.addEventListener('log', e => pushLogChunk(JSON.parse(e.data)));
  source.addEventListener('run', e => {
    const nextJob = JSON.parse(e.data);
    if (state.job && !nextJob) {
      const endedId = state.job.id;
      state.lastJobLabel = state.job.label;
      state.lastJobEnded = true;
      state.cerberus = createDefaultCerberusState(state.cerberus);
      if (endedId === 'coop-join' || endedId === 'coop-host') {
        loadCerberusStatus();
      }
    }
    if (nextJob) {
      state.lastJobLabel = nextJob.label;
      state.lastJobEnded = false;
    }
    state.job = nextJob;
    renderStatus();
    if (state.session.active) renderWorkspace();
    else renderCerberusMonitor();
  });
}

$('appCodeForm').onsubmit = async e => {
  e.preventDefault();
  const btn = $('appCodeBtn');
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Memverifikasi...';
  try {
    const res = await call('/api/auth/app-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: $('appCodeInput').value })
    });
    if (res.unlocked) {
      state.gateUnlocked = true;
      $('appCodeInput').value = '';
      toast('App Code terverifikasi.', 'success');
      await init();
      if (!state.isVercel) connectSSE();
    }
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('span').textContent = 'Verifikasi & Lanjutkan';
  }
};

$('toggleAppCode').onclick = () => {
  const inp = $('appCodeInput');
  inp.type = inp.type === 'password' ? 'text' : 'password';
};

// Event bindings
$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const btn = $('loginBtn');
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Memproses Login...';
  try {
    state.session = await call('/api/session/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: $('user').value, pass: $('pass').value })
    });
    renderAuthOrApp();
    toast(`Login berhasil (${state.session.chars.length} karakter ditemukan).`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('span').textContent = 'Login & Muat Karakter';
  }
};

$('backToLoginBtn').onclick = () => {
  state.session.chars = [];
  renderAuthOrApp();
};

$('togglePass').onclick = () => {
  const pass = $('pass');
  pass.type = pass.type === 'password' ? 'text' : 'password';
};

$('run').onclick = async () => {
  if (!state.selected) return;
  if (state.selected.id === 'coop-join' || state.selected.id === 'coop-host') {
    state.cerberus = createDefaultCerberusState();
    renderCerberusMonitor();
  renderCharacterStatus();
  }
  try {
    await call('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actionId: state.selected.id,
        input: state.input,
        configs: getAllSerializedConfigs()
      })
    });
    const cur = await call('/api/run/current').catch(() => null);
    if (cur) {
      state.job = cur;
      state.lastJobLabel = cur.label;
      state.lastJobEnded = false;
      renderStatus();
      renderWorkspace();
    }
  } catch (err) {
    toast(err.message, 'error');
    pushLogChunk({ stream: 'stderr', text: err.message, at: new Date().toISOString() });
    const cur = await call('/api/run/current').catch(() => null);
    if (cur) {
      state.job = cur;
      renderStatus();
      renderWorkspace();
    }
  }
};

$('stop').onclick = () => {
  call('/api/run/stop', { method: 'POST' })
    .then(() => toast('Perintah stop dikirim ke proses.'))
    .catch(err => toast(err.message, 'error'));
};

$('actionSearch').oninput = e => {
  state.search = e.target.value;
  renderSidebar();
};

$('logFilter').oninput = e => {
  state.logFilter = e.target.value;
  renderActivity();
};

$('filterChips').querySelectorAll('.chip').forEach(chip => {
  chip.onclick = () => {
    state.categoryFilter = chip.dataset.filter;
    $('filterChips').querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
    renderActivity();
  };
});

$('autoScrollBtn').onclick = () => {
  state.autoScroll = !state.autoScroll;
  $('autoScrollBtn').classList.toggle('active', state.autoScroll);
  renderActivity();
};

$('expandTermBtn').onclick = () => {
  state.expandedTerm = !state.expandedTerm;
  $('activityPanel').classList.toggle('expanded', state.expandedTerm);
  $('expandTermBtn').textContent = state.expandedTerm ? 'Perkecil' : 'Perluas';
  $('expandTermBtn').classList.toggle('active', state.expandedTerm);
};

if ($('refreshCharStatusBtn')) {
  $('refreshCharStatusBtn').onclick = () => loadCharacterStatus(true);
}
if ($('charStatusTabs')) {
  $('charStatusTabs').querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      state.charTab = btn.dataset.tab || 'profile';
      renderCharacterStatus();
    };
  });
}
if ($('closeSellModal')) $('closeSellModal').onclick = closeSellModal;
if ($('closeSellModalBg')) $('closeSellModalBg').onclick = closeSellModal;
if ($('cancelSellBtn')) $('cancelSellBtn').onclick = closeSellModal;
if ($('confirmSellBtn')) $('confirmSellBtn').onclick = submitSellItem;
if ($('sellQtyOne')) $('sellQtyOne').onclick = () => { $('sellQtyInput').value = '1'; };
if ($('sellQtyHalf')) $('sellQtyHalf').onclick = () => { if (state.sellTarget) $('sellQtyInput').value = String(Math.max(1, Math.floor(state.sellTarget.qty / 2))); };
if ($('sellQtyMax')) $('sellQtyMax').onclick = () => { if (state.sellTarget) $('sellQtyInput').value = String(state.sellTarget.qty); };

$('copyLogsBtn').onclick = async () => {
  const text = state.logs.map(l => `[${new Date(l.at).toLocaleTimeString()}] [${l.tag}] ${l.text}`).join('\n');
  if (!text) return toast('Belum ada aktivitas untuk disalin.');
  try {
    await navigator.clipboard.writeText(text);
    toast('Aktivitas disalin ke clipboard.', 'success');
  } catch (_) {
    toast('Gagal menyalin aktivitas.', 'error');
  }
};

$('clear').onclick = () => {
  state.logs = [];
  state.lastJobEnded = false;
  state.cerberus = createDefaultCerberusState();
  $('metricTimer').textContent = '00:00';
  renderStatus();
  renderActivity();
  renderCerberusMonitor();
  renderCharacterStatus();
};

$('openConfigSidebarBtn').onclick = () => openConfigModal('accounts.txt');
$('configTabs').querySelectorAll('.tab-btn').forEach(btn => {
  btn.onclick = () => loadConfigTab(btn.dataset.file);
});
$('pvpLoserAction').onchange = e => {
  state.configEditor.loserAction = e.target.value;
};
$('addConfigRowBtn').onclick = () => {
  const file = state.configEditor.file;
  if (file === 'accounts.txt') {
    state.configEditor.rows.push({ username: '', password: '', targetLevel: '80', slot: 'all' });
  } else if (file === 'coop_accounts.txt') {
    state.configEditor.rows.push({ role: 'main', username: '', password: '', slot: '1' });
  } else {
    state.configEditor.rows.push({ role: 'winner', username: '', password: '', slot: '1' });
  }
  renderConfigTable();
};
$('saveConfigBtn').onclick = () => {
  writeCookieConfig(state.configEditor.file, {
    rows: state.configEditor.rows,
    loserAction: state.configEditor.loserAction
  });
  refreshCookieConfigStatus();
  renderWorkspace();
  closeConfigModal();
  toast(`Konfigurasi ${CONFIG_META[state.configEditor.file]?.label || state.configEditor.file} disimpan di Cookie Browser.`, 'success');
};

$('menuToggle').onclick = toggleSidebar;
$('drawerBackdrop').onclick = closeMobileDrawer;

// Embedded Game Client (ninjasaga.cc) controls
$('gameQualitySelect').onchange = e => {
  const val = e.target.value;
  $('gameStage').className = `game-stage quality-${val}`;
  document.body.classList.toggle('low-gfx-active', val === 'low' && !$('gameFrame').classList.contains('hidden'));
};

$('gameStartBtn').onclick = () => {
  const frame = $('gameFrame');
  frame.src = 'https://ninjasaga.cc/';
  frame.classList.remove('hidden');
  $('gamePlaceholder').classList.add('hidden');
  $('gameStopBtn').classList.remove('hidden');
  $('gameStartBtn').textContent = 'Muat Ulang';
  document.body.classList.toggle('low-gfx-active', $('gameQualitySelect').value === 'low');
};

$('gameStopBtn').onclick = () => {
  const frame = $('gameFrame');
  frame.src = 'about:blank';
  frame.classList.add('hidden');
  $('gamePlaceholder').classList.remove('hidden');
  $('gameStopBtn').classList.add('hidden');
  $('gameStartBtn').textContent = 'Mulai Main';
  document.body.classList.remove('low-gfx-active');
};

$('gameFullscreenBtn').onclick = () => {
  const stage = $('gameStage');
  if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
};

$('gamePopupBtn').onclick = () => {
  window.open('https://ninjasaga.cc/', 'nscc_ninjasaga_web', 'width=820,height=520,menubar=no,toolbar=no,location=no,status=no');
};
$('closeCharModal').onclick = closeCharModal;
$('closeCharModalBg').onclick = closeCharModal;
$('closeConfigModal').onclick = closeConfigModal;
$('closeConfigModalBg').onclick = closeConfigModal;
$('cancelConfigBtn').onclick = closeConfigModal;

document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && state.session.active) {
    e.preventDefault();
    $('actionSearch').focus();
  } else if (e.key === 'Escape') {
    closeCharModal();
    closeConfigModal();
    closeMobileDrawer();
  }
});

setInterval(() => {
  if (state.job) renderStatus();
}, 1000);

async function bootstrap() {
  try {
    const status = await call('/api/auth/status');
    state.gateUnlocked = Boolean(status.unlocked);
    state.isVercel = Boolean(status.vercel);
    renderAuthOrApp();
    if (state.gateUnlocked) {
      await init();
      if (!state.isVercel) connectSSE();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

bootstrap();
