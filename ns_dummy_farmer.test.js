'use strict';

const assert = require('assert');
const df = require('./ns_dummy_farmer.js');

// 1. parseMaterialMap & getKariCounts
{
    const raw = '634:12,635:3,925:104,item_1026:5,invalid';
    const map = df.parseMaterialMap(raw);
    assert.strictEqual(map['634'], 12);
    assert.strictEqual(map['635'], 3);
    assert.strictEqual(map['925'], 104);
    assert.strictEqual(map['1026'], 5);

    const kari = df.getKariCounts({ character_material: raw });
    assert.strictEqual(kari.heart, 12);
    assert.strictEqual(kari.crystal, 3);

    const empty = df.getKariCounts({});
    assert.strictEqual(empty.heart, 0);
    assert.strictEqual(empty.crystal, 0);
}

// 2. parseAccountLines & mergeUniqueAccounts
{
    const lines = [
        '# comment',
        'Mrmgnt:pass1:all:60',
        'Mrmgnt1,pass2',
        'dummymagnet pass3 1',
        'mrmgnt:duplicate_ignored'
    ].join('\n');
    const parsed = df.parseAccountLines(lines);
    assert.strictEqual(parsed.length, 4);
    assert.strictEqual(parsed[0].user, 'Mrmgnt');
    assert.strictEqual(parsed[1].user, 'Mrmgnt1');
    assert.strictEqual(parsed[2].user, 'dummymagnet');

    const merged = df.mergeUniqueAccounts(parsed);
    assert.strictEqual(merged.length, 3);
    assert.strictEqual(merged[0].pass, 'pass1');
}

// 3. cleanFeedCode
{
    assert.strictEqual(df.cleanFeedCode('https://ninjasaga.cc/?feed=2da0873b'), '2da0873b');
    assert.strictEqual(df.cleanFeedCode('  49c9f69a  '), '49c9f69a');
    assert.strictEqual(df.cleanFeedCode(''), '');
}

// 4. Auth/Session expiry detectors (re-login triggers)
{
    assert.strictEqual(df.isWebAuthExpired({ status: 401, json: { message: 'You must be logged in to claim a reward.' } }), true);
    assert.strictEqual(df.isWebAuthExpired({ status: 200, json: { success: true } }), false);
    assert.strictEqual(df.isAmfSessionExpired({ body: { status: 0, error: 101 } }), true);
    assert.strictEqual(df.isAmfSessionExpired({ body: { status: 0, error: 'Session validation failed' } }), true);
    assert.strictEqual(df.isAmfSessionExpired({ body: { status: 1 } }), false);
}

// 5. classifyRequestItem & mapGiftRewardLabel
{
    const giftBag = df.classifyRequestItem({
        request_type: 'daily_gift_bag',
        item_id: '3',
        gift_type: '3',
        friend_account_id: 95320
    });
    assert.strictEqual(giftBag.isKari, true);
    assert.strictEqual(giftBag.isIncomingConfirm, true);
    assert.ok(giftBag.label.includes('Crystal of Kari'));

    const askFromFriend = df.classifyRequestItem({
        request_type: 'request_item',
        item_id: 'item_635',
        controller: 'send'
    });
    assert.strictEqual(askFromFriend.isKari, true);
    assert.strictEqual(askFromFriend.isIncomingConfirm, false);

    assert.strictEqual(df.mapGiftRewardLabel('3'), 'Crystal of Kari (item635)');
    assert.strictEqual(df.mapGiftRewardLabel('634'), 'Heart of Kari (item634)');
}

console.log('ns_dummy_farmer.test.js OK');
