# Christmas 2026 AMF Capture & Protocol Reference

## 1. Cara Menjalankan Alat Capture Event-Generic
- **Live HTTPS Proxy (Adobe AIR `ninja_saga.exe`)**:
  ```powershell
  node tools/capture_event_amf.js --event christmas-2026 --duration 600
  ```
- **Import dari Fiddler `.saz`, `.har`, atau `.jsonl`**:
  ```powershell
  node tools/capture_event_amf.js --event christmas-2026 --import path\ke\capture.saz
  ```
- Output tersimpan di:
  - Raw JSONL: `logs/christmas-2026_amf_capture.jsonl`
  - Metadata: `logs/christmas-2026_amf_capture_meta.json`
  - Decoded JSON: `logs/christmas-2026_amf_decoded.json`

## 2. Protokol Christmas 2026 Terverifikasi (`Panel_Christmas_2014_Menu`)
1. **Battle Status**: `ChristmasEvent2014.getBattleStatus([sessionKey])`
   - Mengembalikan `result.remain_heart`, `result.heart_max` (`5` Free / `8` Emblem), `result.heart_refill_remain` (`3600s`/heart), `result.key_number` (`item861` Key of Limbo), `result.area` (`1..5`), dan `z9f` (`ivn`).
2. **Battle (`Mystery > Hard`, Tanpa Normal)**:
   - **Mystery Boss**: `Vengeful Fury Jin` (`enemy387`, `startEnemyId = "387"`, syarat `key_number >= 1` / `item861 >= 1`).
   - **Hard Boss** (sesuai `result.area` aktif, 2 musuh per area — tier Normal 1 musuh tidak pernah dipanggil):
     - Area 1: `Takeda` (`386,386` -> `enemy386,enemy386`)
     - Area 2: `Jin` (`382,382` -> `enemy382,enemy382`)
     - Area 3: `Hanzo` (`383,383` -> `enemy383,enemy383`)
     - Area 4: `Suzune` (`384,384` -> `enemy384,enemy384`)
     - Area 5: `Shin'ichi` (`385,385` -> `enemy385,enemy385`)
   - Step 1: `ChristmasEvent2014.startBattle([sessionKey, startEnemyId, getHash(sessionKey, startEnemyId)])`
   - Step 2: `ItemDAO.getBossReward([sessionKey, sig, bossId, 0, ["token", 0], "", "1", startBattleId, '{"battles":[]}', hsh, br(bossId + '~0~' + startBattleId), zrb(ivg, ivn)])`
3. **Mini-game Christmas Stocking**:
   - Status: `ChristmasEvent2015.getMiniGameStatus([sessionKey])` (`result.remain_heart`, `5` Free / `8` Emblem)
   - Start: `ChristmasEvent2015.startMiniGame([sessionKey])`
   - Finish: `ChristmasEvent2015.finishMiniGame([sessionKey, 0, "1", getHash(sessionKey, "01")])` -> drop `item930` (`Christmas hat`), `item931` (`Snow Shovel`).
4. **Gacha Event (Coin/Ticket Christmas Saja)**:
   - Status: `Gashapon.returnGashaponPool([sessionKey, "christmas2014"])` -> `gacha_coin` (`item859` Christmas Gacha Coin, `5` coin per 1x draw).
   - Draw (1x Coin Event): `Gashapon.playGashapon([sessionKey, "coin", "1", 1, getHash(sessionKey, "coin11"), username, level, playerId, "christmas2014"])`.
   - Tidak pernah memakai `gold`, `token`, atau `crystal`.
