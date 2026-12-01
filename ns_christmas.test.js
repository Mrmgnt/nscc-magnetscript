'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const xmas = require('./ns_christmas.js');
const { parseDailyCliArgs } = require('./ns_daily.js');
const multi = require('./ns_multi_manager.js');
const captureEvent = require('./tools/capture_event_amf.js');

// 1. Validate live-configured christmas_event_config.json & captured AMF log
const realConfig = xmas.loadConfig();
assert.strictEqual(realConfig.configured, true);
assert.strictEqual(realConfig.event, 'christmas-2026');
assert.strictEqual(realConfig.status.service, 'ChristmasEvent2014.getBattleStatus');
assert.strictEqual(realConfig.battle.service, 'ChristmasEvent2014.startBattle');
assert.strictEqual(realConfig.battle.rewardService, 'ItemDAO.getBossReward');
assert.strictEqual(realConfig.minigame.status.service, 'ChristmasEvent2015.getMiniGameStatus');
assert.strictEqual(realConfig.minigame.start.service, 'ChristmasEvent2015.startMiniGame');
assert.strictEqual(realConfig.minigame.finish.service, 'ChristmasEvent2015.finishMiniGame');
assert.strictEqual(realConfig.gacha.status.service, 'Gashapon.returnGashaponPool');
assert.strictEqual(realConfig.gacha.draw.service, 'Gashapon.playGashapon');
assert.strictEqual(realConfig.gacha.drawType, 'coin');
assert.strictEqual(realConfig.gacha.coinsPerDraw, 5);
assert.ok(!realConfig.battle.tiers.some(t => t.key === 'normal'), 'christmas_event_config.json tidak boleh memiliki tier normal');
xmas.assertConfigured(realConfig, 'full');

// 2. Test parser status, materials, area resolution, and Mystery > Hard selection
const parsedLive = xmas.parseStatus({
    status: 1,
    result: { remain_heart: 7, heart_max: 8, heart_refill_remain: 3590, key_number: 2, area: [3] }
});
assert.strictEqual(parsedLive.heart, 7);
assert.strictEqual(parsedLive.heartMax, 8);
assert.strictEqual(parsedLive.keyNumber, 2);
assert.strictEqual(parsedLive.refillRemain, 3590);
assert.deepStrictEqual(parsedLive.areas, [3]);

assert.deepStrictEqual(xmas.normalizeMaterials({ material: { item861: 1, item859: 4 } }), { '861': 1, '859': 4 });
assert.deepStrictEqual(xmas.parseMaterialCounts('item861:2,859:5,852:10'), { '861': 2, '859': 5, '852': 10 });

assert.strictEqual(xmas.chooseBattleTier(realConfig, { key_number: 1, area: [2] }).key, 'mystery');
assert.strictEqual(xmas.chooseBattleTier(realConfig, { key_number: 1, area: [2] }).bossId, 'enemy387');
const hardArea2 = xmas.chooseBattleTier(realConfig, { key_number: 0, area: [2] });
assert.strictEqual(hardArea2.key, 'hard');
assert.strictEqual(hardArea2.startEnemyId, '382,382');
assert.strictEqual(hardArea2.bossId, 'enemy382,enemy382');

const hardArea5 = xmas.chooseBattleTier(realConfig, { material: { item861: 0 }, area: [5] });
assert.strictEqual(hardArea5.key, 'hard');
assert.strictEqual(hardArea5.startEnemyId, '385,385');
assert.strictEqual(hardArea5.bossId, 'enemy385,enemy385');

const mysFromMat = xmas.chooseBattleTier(realConfig, { material: { item861: 1 }, area: [1] });
assert.strictEqual(mysFromMat.key, 'mystery');

// Forced tier selection
assert.strictEqual(xmas.chooseBattleTier(realConfig, { key_number: 5, area: [1] }, 'hard').key, 'hard');
assert.strictEqual(xmas.chooseBattleTier(realConfig, { key_number: 0, area: [1] }, 'mystery').key, 'mystery');

// 3. Test Normal tier is NEVER selected or executed under any circumstance
const pollutedConfig = JSON.parse(JSON.stringify(realConfig));
pollutedConfig.battle.tiers.push({ id: 'enemy386', startEnemyId: '386', bossId: 'enemy386', key: 'normal', name: 'Normal' });
assert.strictEqual(xmas.chooseBattleTier(pollutedConfig, { key_number: 0, area: [1] }).key, 'hard');
assert.strictEqual(xmas.chooseBattleTier(pollutedConfig, { key_number: 0, area: [1] }, 'normal'), null);
assert.throws(() => xmas.assertNotNormalTier({ id: 'enemy386', key: 'normal' }, realConfig), /Normal/i);
assert.throws(() => xmas.assertNotNormalTier({ id: 'enemy386', startEnemyId: '386', bossId: 'enemy386', key: 'hard' }, realConfig), /Normal/i);

// 4. Test server error signal classification (missing item vs heart empty vs timeout/loss)
assert.strictEqual(xmas.isMissingDropError('You need a Key of Limbo to fight this boss.'), true);
assert.strictEqual(xmas.isMissingDropError('Not enough material'), true);
assert.strictEqual(xmas.isMissingDropError('Insufficient key_number'), true);
assert.strictEqual(xmas.isMissingDropError('Not enough heart'), false);
assert.strictEqual(xmas.isOutOfHeartError('Not enough heart'), true);
assert.strictEqual(xmas.isMissingDropError('socket timeout'), false);
assert.strictEqual(xmas.isMissingDropError('Battle lost'), false);

// 5. Test Gacha currency guard (coin/ticket Christmas ONLY; block gold, token, crystal)
for (const forbidden of ['gold', 'token', 'tokens', 'crystal', 'crystals']) {
    const badGacha = {
        ...realConfig.gacha,
        drawType: forbidden
    };
    assert.throws(() => xmas.assertSafeGachaConfig(badGacha), /coin\/ticket/i);

    const badParamGacha = {
        ...realConfig.gacha,
        drawType: 'coin',
        draw: { service: 'Gashapon.playGashapon', params: ['{sessionKey}', forbidden, '1', 1] }
    };
    assert.throws(() => xmas.assertSafeGachaConfig(badParamGacha), /terlarang/i);
}
// Ensure polluted currencyKeys cannot read gold/token/crystal balances
assert.strictEqual(
    xmas.getEventGachaCurrency(
        { gold: 999999, token: 5000, crystal: 250, gacha_coin: 4 },
        { currencyKeys: ['gold', 'token', 'crystal', 'gacha_coin'] }
    ),
    4
);

// 6. Test CLI & Menu Dispatchers (ns_christmas.js, ns_daily.js, ns_multi_manager.js, nscc.bat, capture_event_amf.js)
assert.deepStrictEqual(xmas.parseCliArgs(['battle', '--tier', 'mystery', '--max', '3']), {
    mode: 'battle',
    loop: false,
    loopMode: 'full',
    subMode: 'full',
    maxBattles: 3,
    maxRuns: undefined,
    maxDraws: undefined,
    tier: 'mystery',
    intervalMin: 15
});
assert.deepStrictEqual(xmas.parseCliArgs(['loop', 'full', '--interval-min', '15']), {
    mode: 'loop',
    loop: true,
    loopMode: 'full',
    subMode: 'full',
    maxBattles: undefined,
    maxRuns: undefined,
    maxDraws: undefined,
    tier: '',
    intervalMin: 15
});

const dailyXmasLoop = parseDailyCliArgs(['--pure', '--with-christmas-full', '--loop-event']);
assert.strictEqual(dailyXmasLoop.isPureDaily, true);
assert.strictEqual(dailyXmasLoop.christmasMode, 'full');
assert.strictEqual(dailyXmasLoop.thanksgivingMode, '', 'Thanksgiving tidak boleh ikut jalan saat --with-christmas-full --loop-event');
assert.strictEqual(dailyXmasLoop.loopEvent, true);
assert.strictEqual(dailyXmasLoop.intervalMin, 15);

const dailyTgLoop = parseDailyCliArgs(['--pure', '--with-thanksgiving-full', '--loop-event']);
assert.strictEqual(dailyTgLoop.thanksgivingMode, 'full');
assert.strictEqual(dailyTgLoop.christmasMode, '');

assert.strictEqual(multi.normalizeLoopBaseAction('daily_christmas_full_loop'), 'daily_christmas_full');
assert.strictEqual(multi.getFollowupEventAction('daily_christmas_full'), 'christmas_full');
assert.strictEqual(multi.isDailyPlusEventAction('daily_christmas_full'), true);
assert.deepStrictEqual(multi.buildScriptArgs('daily_christmas_full_loop', { targetLevel: 60 }, []), ['--pure', '--with-christmas-full']);
assert.deepStrictEqual(multi.buildScriptArgs('christmas_battle_mystery', {}, []), ['battle', '--tier', 'mystery']);
assert.deepStrictEqual(multi.buildScriptArgs('christmas_battle_hard', {}, []), ['battle', '--tier', 'hard']);
assert.strictEqual(multi.resolveActionMeta('christmas_full_loop').targetScript, 'ns_christmas.js');
assert.strictEqual(multi.resolveActionMeta('daily_christmas_full_loop').targetScript, 'ns_daily.js');
assert.strictEqual(multi.parseMultiCliArgs(['daily_christmas_full_loop']).useLoop, true);
assert.strictEqual(multi.parseMultiCliArgs(['daily_christmas_full_loop']).intervalMin, 15);

const batContent = fs.readFileSync(path.join(__dirname, 'nscc.bat'), 'utf8');
assert.ok(batContent.includes(':THANKSGIVING'), 'Menu Thanksgiving harus tetap ada di nscc.bat');
assert.ok(batContent.includes(':CHRISTMAS'), 'Menu Christmas harus ada di nscc.bat');
assert.ok(batContent.includes(':CHRISTMAS_BATTLE'), 'Submenu Auto Battle Christmas harus ada di nscc.bat');
assert.ok(batContent.includes('Auto Priority Full'), 'Submenu Auto Priority Full harus ada');
assert.ok(batContent.includes('Mystery Only'), 'Submenu Mystery Only harus ada');
assert.ok(batContent.includes('Hard Only'), 'Submenu Hard Only harus ada');
assert.ok(batContent.includes('ns_daily.js --pure --with-christmas-full --loop-event'), 'Menu Daily Full + Christmas Full Loop harus ada');
assert.ok(batContent.includes('ns_multi_manager.js daily_christmas_full_loop'), 'Shortcut Multi-Account Daily Full + Christmas Full Loop harus ada di nscc.bat');
assert.ok(batContent.includes('ns_multi_manager.js christmas_full_loop'), 'Shortcut Multi-Account Full Christmas Loop harus ada di nscc.bat');
assert.ok(batContent.includes('ns_christmas.js loop battle'), 'Opsi Auto-Loop Battle Christmas harus ada di submenu battle');

const capArgs = captureEvent.parseEventArgs(['--event', 'christmas-2026', '--duration', '600']);
assert.strictEqual(capArgs.event, 'christmas-2026');
assert.strictEqual(capArgs.durationSec, 600);
assert.ok(captureEvent.getOutputPaths('christmas-2026').decoded.endsWith('christmas-2026_amf_decoded.json'));

(async () => {
    const baseCtx = {
        sessionKey: 'gs_test_christmas_session',
        username: 'tester',
        playerId: '999',
        charId: '000001',
        charName: 'TestNinja',
        level: 100,
        isEmblem: true,
        ivg: '1122334455667788',
        ivn: '8877665544332211',
        materialsInitial: {}
    };

    // 7. Async Test: Fallback Mystery -> Hard on explicit server missing-item rejection,
    //    then refresh status after Hard & re-check Mystery on every subsequent battle!
    {
        const statusQueue = [
            { remain_heart: 3, heart_max: 8, key_number: 1, area: [2] }, // Initial: claims key_number=1 -> tries Mystery
            { remain_heart: 2, heart_max: 8, key_number: 0, area: [2] }, // After Hard #1 (fallback): key_number=0 -> runs Hard #2
            { remain_heart: 1, heart_max: 8, key_number: 1, area: [2] }, // After Hard #2: key dropped! key_number=1 -> runs Mystery #3
            { remain_heart: 0, heart_max: 8, key_number: 0, area: [2] }, // After Mystery #3: 0 heart -> loop exits
            { remain_heart: 0, heart_max: 8, key_number: 0, area: [2] }  // Final status
        ];
        let mysteryAttempts = 0;
        const calledStartIds = [];
        const calledBossIds = [];

        const mockAmf = async (service, params) => {
            if (service === 'ChristmasEvent2014.getBattleStatus') {
                const next = statusQueue.shift() || { remain_heart: 0, heart_max: 8, key_number: 0, area: [2] };
                return { body: { status: 1, z9f: 'abcdef0123456789', result: next } };
            }
            if (service === 'ChristmasEvent2014.startBattle') {
                calledStartIds.push(params[1]);
                if (params[1] === '387') {
                    mysteryAttempts++;
                    if (mysteryAttempts === 1) {
                        // Server explicitly rejects Mystery due to missing Key of Limbo
                        return { body: { status: 0, error: 'You need a Key of Limbo to fight this boss.' } };
                    }
                    return { body: { status: 1, result: 1, remain_heart: 0, key_number: 0, z9f: '1234567890abcdef' } };
                }
                return { body: { status: 1, result: 1, remain_heart: 1, key_number: 0, z9f: '1234567890abcdef' } };
            }
            if (service === 'ItemDAO.getBossReward') {
                calledBossIds.push(params[2]);
                return {
                    body: {
                        status: 1,
                        z9f: 'fedcba9876543210',
                        reward: ['xp_5550', 'gold_4400', 'item852', 'item_859_1'],
                        reward_get: ['item852', 'item_859_1']
                    }
                };
            }
            throw new Error('Unexpected service: ' + service);
        };

        const battleRes = await xmas.runBattle({ ...baseCtx }, realConfig, {
            amfCall: mockAmf,
            sleep: async () => { },
            fastDelayMs: 0,
            interDelayMs: 0,
            retryDelayMs: 0,
            quiet: true
        });

        assert.strictEqual(battleRes.battles, 3);
        assert.strictEqual(battleRes.stoppedSafely, false);
        // 1st attempt: Mystery ('387') rejected on attempt 1 -> fallback Hard ('382,382')
        // 2nd heart: refreshed key_number=0 -> Hard ('382,382')
        // 3rd heart: refreshed key_number=1 -> Mystery ('387') succeeds!
        assert.deepStrictEqual(calledStartIds, ['387', '382,382', '382,382', '387']);
        assert.deepStrictEqual(calledBossIds, ['enemy382,enemy382', 'enemy382,enemy382', 'enemy387']);
        assert.ok(calledStartIds.every(id => !['382', '383', '384', '385', '386'].includes(id)), 'Normal tidak boleh pernah dipanggil');
    }

    // 8. Async Test: Mystery Only does NOT fallback to Hard when item insufficient
    {
        const calledServices = [];
        const mysOnlyRes = await xmas.runBattle({ ...baseCtx }, realConfig, {
            tier: 'mystery',
            amfCall: async (service, params) => {
                calledServices.push({ service, params });
                return { body: { status: 1, result: { remain_heart: 5, heart_max: 8, key_number: 0, area: [1] } } };
            },
            sleep: async () => { },
            quiet: true
        });
        assert.strictEqual(mysOnlyRes.battles, 0);
        assert.ok(!calledServices.some(c => c.service === 'ChristmasEvent2014.startBattle'), 'Mystery Only harus berhenti tanpa fallback Hard saat key=0');
    }

    // 9. Async Test: Retry 3x on transient error/timeout/loss — succeeds on 3rd try vs Safe Stop after 3 failures
    {
        let tries = 0;
        const recoverRes = await xmas.executeBattle({ ...baseCtx }, xmas.chooseBattleTier(realConfig, { key_number: 0, area: [1] }), realConfig, {
            amfCall: async (service) => {
                if (service === 'ChristmasEvent2014.startBattle') {
                    tries++;
                    if (tries === 1) return { netError: 'ETIMEDOUT' };
                    if (tries === 2) return { body: { status: 0, win: 0, error: 'Battle lost' } };
                    return { body: { status: 1, result: 1, z9f: 'aaaa1111bbbb2222' } };
                }
                return { body: { status: 1, reward: ['xp_5550', 'gold_4400'], reward_get: [] } };
            },
            sleep: async () => { },
            fastDelayMs: 0,
            retryDelayMs: 0
        });
        assert.strictEqual(recoverRes.ok, true);
        assert.strictEqual(recoverRes.attempts, 3);
    }

    // 10. Async Test: Full mode with Battle Safe Stop (3x retry exhausted) -> stops battle safely & reports reason,
    //     then continues Mini-game until quota=0, then Gacha using ONLY Christmas coins (<5 stops)!
    {
        let startBattleAttempts = 0;
        let miniStockings = 2;
        let gachaCoins = 12; // 5 per draw -> 2 draws, 2 remaining!
        const gachaDrawCalls = [];

        const mockFullAmf = async (service, params) => {
            if (service === 'ChristmasEvent2014.getBattleStatus') {
                return { body: { status: 1, z9f: '1111222233334444', result: { remain_heart: 5, heart_max: 8, key_number: 0, area: [1] } } };
            }
            if (service === 'ChristmasEvent2014.startBattle') {
                startBattleAttempts++;
                return { netError: 'Gateway timeout 504' };
            }
            if (service === 'ChristmasEvent2015.getMiniGameStatus') {
                return { body: { status: 1, result: { remain_heart: miniStockings, heart_max: 8, heart_refill_remain: 1200 } } };
            }
            if (service === 'ChristmasEvent2015.startMiniGame') {
                miniStockings = Math.max(0, miniStockings - 1);
                return { body: { status: 1, result: 1, remain_heart: miniStockings } };
            }
            if (service === 'ChristmasEvent2015.finishMiniGame') {
                assert.strictEqual(params[1], 0);
                assert.strictEqual(params[2], '1');
                return { body: { status: 1, result: { win: 1, stage_cleared: 1 }, update_inventory: { add_item_id: ['item930_1'] } } };
            }
            if (service === 'Gashapon.returnGashaponPool') {
                assert.strictEqual(params[1], 'christmas2014');
                return { body: { status: 1, gacha_coin: gachaCoins, gold: 999999, token: 5000 } };
            }
            if (service === 'Gashapon.playGashapon') {
                gachaDrawCalls.push(params);
                assert.strictEqual(params[1], 'coin', 'Gacha hanya boleh memakai coin event');
                assert.strictEqual(params[8], 'christmas2014');
                gachaCoins -= 5;
                return {
                    body: {
                        status: 1,
                        reward: ['wpn_808'],
                        reward_get: ['wpn_808'],
                        gacha_coin: gachaCoins
                    }
                };
            }
            throw new Error('Unexpected AMF in full test: ' + service);
        };

        const fullRes = await xmas.runChristmasSession({
            mode: 'full',
            config: realConfig,
            context: { ...baseCtx },
            amfCall: mockFullAmf,
            sleep: async () => { },
            fastDelayMs: 0,
            interDelayMs: 0,
            retryDelayMs: 0,
            skipReportWrite: true,
            quiet: true
        });

        assert.strictEqual(fullRes.exitCode, 0);
        assert.strictEqual(startBattleAttempts, 3, 'Battle harus retry tepat 3x lalu stop aman');
        assert.strictEqual(fullRes.result.battle.stoppedSafely, true);
        assert.match(fullRes.result.battle.stopReason, /Gateway timeout 504/);
        assert.match(fullRes.summary, /Battle Stop Aman/);
        assert.strictEqual(fullRes.result.minigame.runs, 2, 'Mini-game harus jalan sampai stocking habis');
        assert.strictEqual(fullRes.result.gacha.draws, 2, 'Gacha 12 coin @ 5 coin/draw harus tepat 2x draw');
        assert.strictEqual(fullRes.result.gacha.coinsRemaining, 2);
        assert.strictEqual(gachaDrawCalls.length, 2);
    }

    // 11. Async Test: Single-account 15-minute scheduler loop & Multi-account Daily Full + Christmas Full 15m loop
    {
        const sleepLog = [];
        let sessionCalls = 0;
        const schedRes = await xmas.runSchedulerLoop({
            config: realConfig,
            loopMode: 'full',
            intervalMin: 15,
            maxCycles: 2,
            quiet: true,
            sleep: async ms => sleepLog.push(ms),
            runSessionFn: async opts => {
                sessionCalls++;
                assert.strictEqual(opts.mode, 'full');
                return { exitCode: 0, ok: true, summary: 'Battle: 0x | Mini-game: 0x | Gacha: 0x' };
            }
        });
        assert.strictEqual(schedRes.cycles, 2);
        assert.strictEqual(sessionCalls, 2);
        assert.strictEqual(sleepLog.reduce((a, b) => a + b, 0), 15 * 60 * 1000, 'Scheduler harus menunggu tepat 15 menit antar siklus');
    }

    {
        const multiCalls = [];
        const multiSleeps = [];
        const dates = ['2026-12-01', '2026-12-01', '2026-12-02'];
        const loopSummaries = await multi.runBulkLoop('daily_christmas_full_loop', [], 0, 1, {
            preExpanded: [{ user: 'acc1', pass: 'pw', targetLevel: 60, slot: '1', charId: '101', charName: 'CharA', charLevel: 60 }],
            maxCycles: 3,
            intervalMin: 15,
            skipReportWrite: true,
            getDateStr: () => dates.shift() || '2026-12-02',
            sleep: async ms => multiSleeps.push(ms),
            runScriptFn: async (script, args) => {
                multiCalls.push({ script, args });
                return { ok: true, code: 0, note: 'Battle: 1x | Mini-game: 1x | Gacha: 0x' };
            }
        });
        assert.strictEqual(loopSummaries.length, 3);
        // Cycle 1: Daily Full + Christmas Full
        assert.deepStrictEqual(multiCalls[0], { script: 'ns_daily.js', args: ['--pure', '--with-christmas-full'] });
        // Cycle 2 (same day, +15m): Christmas Full only
        assert.deepStrictEqual(multiCalls[1], { script: 'ns_christmas.js', args: ['full'] });
        // Cycle 3 (new day, +15m): Daily Full + Christmas Full again
        assert.deepStrictEqual(multiCalls[2], { script: 'ns_daily.js', args: ['--pure', '--with-christmas-full'] });
        assert.strictEqual(multiSleeps.reduce((a, b) => a + b, 0), 2 * 15 * 60 * 1000);
    }

    // 12. Test event-generic capture recorder & importer roundtrip
    {
        const tmpSlug = 'test-xmas-unit-' + process.pid;
        const rec = captureEvent.createJsonlSessionRecorder(tmpSlug);
        try {
            rec.record('ChristmasEvent2014.getBattleStatus', ['gs_abc123'], {
                body: { status: 1, result: { remain_heart: 5, key_number: 1, area: [1] } }
            });
            const decoded = rec.flush('unit-test');
            assert.strictEqual(decoded.totalAmfCalls, 1);
            assert.deepStrictEqual(decoded.services, ['ChristmasEvent2014.getBattleStatus']);
            const tmpOut = path.join(os.tmpdir(), `${tmpSlug}_imported.json`);
            const imported = captureEvent.importEventCapture(rec.output.jsonl, tmpSlug, tmpOut);
            assert.strictEqual(imported.report.totalAmfCalls, 1);
            fs.rmSync(tmpOut, { force: true });
        } finally {
            for (const f of Object.values(rec.output)) {
                fs.rmSync(f, { force: true });
            }
        }
    }

    console.log('ns_christmas.test.js OK');
})();
