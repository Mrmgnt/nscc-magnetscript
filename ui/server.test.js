'use strict';
const fs = require('fs');
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  actions,
  argsFor,
  prepareRunConfig,
  verifyAppCode,
  signToken,
  verifyToken,
  getSecurityHeaders,
  serve
} = require('./server.js');
const { resolveIdName, sanitizeUiLogText } = require('../lib/ns_item_resolver.js');

test('action registry contains all UI categories and metadata', () => {
  for (const group of ['Game Client', 'Daily', 'Hunting', 'Thanksgiving', 'Christmas', 'Misi & Level', 'Karakter', 'Tools', 'Multi Account']) {
    assert.ok(actions.some(x => x.group === group));
  }
  for (const action of actions) {
    assert.ok(action.desc && action.desc.length > 10, `missing desc for ${action.id}`);
    assert.ok(['once', 'loop', 'tool', 'multi', 'embed'].includes(action.mode), `invalid mode for ${action.id}`);
  }
});

test('form tokens become CLI values', () => {
  const action = actions.find(x => x.id === 'level');
  assert.deepEqual(argsFor(action, { target: 80, delay: 3 }), ['80', '3']);
});

test('prepareRunConfig writes ephemeral cookie config and cleans up', () => {
  const multiAction = actions.find(x => x.id === 'multi-daily');
  assert.throws(() => prepareRunConfig(multiAction, ['ns_multi_manager.js'], {}, {}));

  const res = prepareRunConfig(multiAction, ['ns_multi_manager.js'], {}, {
    'accounts.txt': 'user1:pass1:80:all'
  });
  assert.ok(res.env.NS_ACCOUNTS_FILE && fs.existsSync(res.env.NS_ACCOUNTS_FILE));
  res.cleanup();
  assert.equal(fs.existsSync(res.env.NS_ACCOUNTS_FILE), false);

  const multiAcademy = actions.find(x => x.id === 'multi-academy');
  const resAcademy = prepareRunConfig(multiAcademy, ['ns_academy_jutsu.js', 'multi-loop'], {}, {
    'accounts.txt': 'user1:pass1:80:all'
  });
  assert.ok(resAcademy.env.NS_ACCOUNTS_FILE && fs.existsSync(resAcademy.env.NS_ACCOUNTS_FILE));
  resAcademy.cleanup();
});

test('Multi Account exposes all 23 modes and sub-choice argsFor works with select, prefix, and showWhen', () => {
  const multiActions = actions.filter(x => x.group === 'Multi Account');
  assert.equal(multiActions.length, 23);

  const xmasBattle = actions.find(x => x.id === 'christmas-battle');
  assert.deepEqual(argsFor(xmasBattle, { battleCmd: 'battle --tier mystery' }), ['battle', '--tier', 'mystery']);
  assert.deepEqual(argsFor(xmasBattle, { battleCmd: 'loop battle --tier hard' }), ['loop', 'battle', '--tier', 'hard']);

  const multiXmasBattle = actions.find(x => x.id === 'multi-christmas-battle');
  assert.deepEqual(
    argsFor(multiXmasBattle, { battleAction: 'christmas_status', loopMode: '--loop', interval: '15', parallel: '2', delay: '4' }),
    ['christmas_status', '--parallel', '2', '--delay', '4']
  );
  assert.deepEqual(
    argsFor(multiXmasBattle, { battleAction: 'christmas_battle_mystery', loopMode: '--once', interval: '15', parallel: '3', delay: '5' }),
    ['christmas_battle_mystery', '--once', '--parallel', '3', '--delay', '5']
  );
  assert.deepEqual(
    argsFor(multiXmasBattle, { battleAction: 'christmas_battle', loopMode: '--loop', interval: '20', parallel: '2', delay: '4' }),
    ['christmas_battle', '--loop', '--interval', '20', '--parallel', '2', '--delay', '4']
  );

  const gradeStage = actions.find(x => x.id === 'grade-stage');
  assert.deepEqual(argsFor(gradeStage, { runMode: '', stage: '3', delay: '11' }), ['3', '11']);
  assert.deepEqual(argsFor(gradeStage, { runMode: 'spam', stage: '5', delay: '12' }), ['spam', '5', '12']);
});

test('item and skill resolver replaces raw IDs with human-readable names in UI logs', () => {
  assert.equal(resolveIdName('item509'), 'Hunting Passport');
  assert.equal(resolveIdName('item_899'), 'Ramen (+10 Energy)');
  assert.equal(resolveIdName('skill595'), 'Kinjutsu: Cutlery Flurry');
  assert.equal(resolveIdName('skill1'), 'Lightning Edge');
  assert.equal(resolveIdName('wpn1527'), 'Ice and Fire Sword');
  assert.equal(resolveIdName('item99999'), 'Item #99999');

  const cleanedSkill = sanitizeUiLogText('├─ [LEARN INSTAN] Wind Cutter (skill82 | WIND Lv.17) — -1.490 Gold');
  assert.equal(cleanedSkill, '├─ [LEARN INSTAN] Wind Cutter (WIND Lv.17) — -1.490 Gold');

  const cleanedPrize = sanitizeUiLogText('Hadiah: item509_2, skill595, Snowflake (item927) x3, Crystal of Kari (item635)');
  assert.equal(cleanedPrize, 'Hadiah: Hunting Passport x2, Kinjutsu: Cutlery Flurry, Snowflake x3, Crystal of Kari');
});

test('App Code verification, token signing, and security headers', () => {
  assert.equal(verifyAppCode('R4ZK!N1NJ4123'), true);
  assert.equal(verifyAppCode('wrong-code'), false);

  const tok = signToken({ gate: true, exp: Date.now() + 60000 });
  assert.equal(verifyToken(tok).gate, true);
  assert.equal(verifyToken(tok + 'x'), null);

  const headers = getSecurityHeaders({ headers: {} });
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.ok(headers['Content-Security-Policy'].includes("frame-ancestors 'none'"));
  assert.ok(headers['Content-Security-Policy'].includes("frame-src https://ninjasaga.cc"));
});

test('HTTP gate blocks unauthenticated requests, enforces rate limit, and issues HttpOnly cookies', async () => {
  const server = http.createServer(serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const blocked = await fetch(`${base}/api/actions`);
    assert.equal(blocked.status, 401);
    assert.equal(blocked.headers.get('x-frame-options'), 'DENY');

    const okGate = await fetch(`${base}/api/auth/app-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'R4ZK!N1NJ4123' })
    });
    assert.equal(okGate.status, 200);
    const setCookie = okGate.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('nscc_gate='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));

    const gateCookie = setCookie.split(';')[0];
    const allowed = await fetch(`${base}/api/actions`, {
      headers: { Cookie: gateCookie }
    });
    assert.equal(allowed.status, 200);
    const sidCookie = allowed.headers.get('set-cookie') || '';
    assert.ok(sidCookie.includes('nscc_sid='));

    // Rate-limit check after 5 wrong attempts
    for (let i = 0; i < 5; i++) {
      const bad = await fetch(`${base}/api/auth/app-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'wrong' })
      });
      assert.equal(bad.status, 401);
    }
    const limited = await fetch(`${base}/api/auth/app-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'wrong' })
    });
    assert.equal(limited.status, 429);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
