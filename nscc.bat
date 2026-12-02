@echo off
setlocal EnableExtensions
title NinjaSaga Bot - NSCC
cd /d "%~dp0"

:: Cek Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [!] Node.js belum terpasang di komputer ini.
  echo.
  echo   Install dulu Node.js LTS dari: https://nodejs.org/en/download
  echo   Setelah install, tutup jendela ini lalu jalankan nscc.bat lagi.
  echo.
  pause
  exit /b 1
)

:: Jika dipanggil dari wrapper internal, langsung ke core logic
if "%~1"=="__NSCC_MENU_CORE__" goto MENU_CORE

:: ======================================================================
:: RESILIENT WRAPPER LOOP
:: Saat sedang menjalankan bot, jika user menekan Ctrl+C (atau Q/Esc),
:: CMD tidak akan menutup jendela / keluar dari script.
:: Batch akan otomatis kembali ke menu utama dengan sesi yang tetap tersimpan.
:: Hanya akan keluar jika user memilih Menu '0' (Exit code 99).
:: ======================================================================
:WRAPPER_LOOP
"%COMSPEC%" /c ""%~f0" __NSCC_MENU_CORE__"
set "WRAP_CODE=%ERRORLEVEL%"
if "%WRAP_CODE%"=="99" (
  if exist ".char_env.bat" del ".char_env.bat" >nul 2>nul
  exit /b 0
)
set "NS_RELOAD=1"
:: Bouncing back ke menu jika proses dihentikan
goto WRAPPER_LOOP

:MENU_CORE
:: Muat sesi login & karakter aktif jika sudah ada
if exist "%~dp0.char_env.bat" (
  call "%~dp0.char_env.bat"
)

if not "%NS_USER%"=="" if not "%NS_PASS%"=="" if not "%NS_CHAR_ID%"=="" (
  if "%NS_RELOAD%"=="1" goto MENU
  cls
  echo ======================================================================
  echo                     NINJASAGA BOT - NSCC
  echo                     cc: MagnetScript(Razki)
  echo ======================================================================
  echo   Ditemukan sesi tersimpan sebelumnya:
  echo     Akun     : %NS_USER%
  echo     Karakter : %NS_CHAR_NAME% (Level %NS_CHAR_LEVEL% ^| Slot %NS_CHAR_SLOT%)
  echo ======================================================================
  echo.
  echo   [ 1 ] Lanjut gunakan akun ^& karakter ini
  echo   [ 2 ] Ganti karakter lain di akun ini
  echo   [ 3 ] Login akun baru / ganti akun
  echo.
  set "SESI_OPT="
  set /p "SESI_OPT=Pilih [1/2/3, Enter = 1]: "
  if "%SESI_OPT%"=="2" goto GANTICHAR
  if "%SESI_OPT%"=="3" goto GANTI
  goto MENU
)

:LOGIN
cls
call node ns_select_char.js
if errorlevel 1 (
  echo.
  echo Login gagal atau proses dibatalkan.
  echo Tekan sembarang tombol untuk coba lagi...
  pause >nul
  goto LOGIN
)
if exist "%~dp0.char_env.bat" (
  call "%~dp0.char_env.bat"
)
timeout /t 1 >nul

:MENU
cls
echo ======================================================================
echo                     NINJASAGA BOT - NSCC
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   Akun Aktif     : %NS_USER%
if not "%NS_CHAR_NAME%"=="" (
  echo   Karakter Aktif : %NS_CHAR_NAME% (Level %NS_CHAR_LEVEL% ^| Slot %NS_CHAR_SLOT% ^| %NS_CHAR_GENDER%)
)
echo ======================================================================
echo.
echo   [ 1 ] RUTINITAS HARIAN ^& HUNTING
echo         1. Jatah Harian Lengkap (Auto Absen/Calendar/Scratch/Token + TP/SS + Dragon + HH)
echo         2. TP Training ^& SS Training (Jalur Misi Resmi)
echo         3. Eudemon Dragon Saja (Auto 3x Emblem / 1x Free Sampai Habis)
echo         4. Hunting House Saja (Auto Claim 5/10 Tiket + Battle Boss / Claim)
echo         5. Menu Gabungan Hunting House ^& Eudemon Dragon (Semua Mode)
echo.
echo   [ 2 ] EVENT SEASONAL ^(THANKSGIVING ^& CHRISTMAS 2026^)
echo         6. Thanksgiving Event 2026 ^(Battle / Wolf Mini-game / Full Automate Loop 15m^)
echo        20. Christmas Event 2026 ^(Auto Battle / Mini-game / Gacha / Daily+Full Loop 15m^)
echo.
echo   [ 3 ] MISI ^& GRINDING LEVEL
echo         7. Misi Grade S (Auto Selesaikan Misi 1-4 Sampai Energi Habis)
echo         8. Auto Leveling + Ujian Hard (Chunin / Jounin / Sennin)
echo         9. Murni Grinding Misi Grade Level (C / B / A / S)
echo        10. Cek Daftar Misi ^& Status Selesai (Per Grade)
echo.
echo   [ 4 ] MULTI-ACCOUNT ^& TOOLS
echo        11. Multi-Account ^& Multi-Character Runner (Full Daily Login + Event Loop 15m)
echo        12. Multi-Farm Crystal ^& Heart of Kari (Send Gift + Ask Friend + Claim Mailbox)
echo        13. Test Local Feed (Multi-Threaded Dev Test)
echo.
echo   [ 5 ] INFORMASI, ACADEMY ^& KARAKTER
echo        14. Cek Status Karakter (Level, XP, Gold, Token, Ujian, Hunting, Heart)
echo        15. Ganti Karakter Aktif (Pilih karakter lain di akun ini)
echo        16. Ganti Akun / Logout
echo        17. Auto Live PvP Duel (pvpduel.txt)
echo        18. Auto Co-op Cerberus Public Room (1 Akun)
echo        19. Auto Learn Jutsu Elemen ^& Scheduler [Khusus Akun Non-Emblem]
echo        21. Buka NSCC Web UI (browser lokal)
echo.
echo         0. Keluar
echo ======================================================================
set "PILIH="
set /p "PILIH=Pilih menu [0-21]: "

if "%PILIH%"=="1" goto DAILY
if "%PILIH%"=="2" goto TRAIN
if "%PILIH%"=="3" goto EUDEMON
if "%PILIH%"=="4" goto HUNTINGHOUSE
if "%PILIH%"=="5" goto HUNT
if "%PILIH%"=="6" goto THANKSGIVING
if "%PILIH%"=="7" goto GRADES
if "%PILIH%"=="8" goto LEVEL
if "%PILIH%"=="9" goto MISSIONONLY
if "%PILIH%"=="10" goto MISSIONS
if "%PILIH%"=="11" goto MULTIMANAGER
if "%PILIH%"=="12" goto DUMMYFARMER
if "%PILIH%"=="13" goto LOCALFEED
if "%PILIH%"=="14" goto STATE
if "%PILIH%"=="15" goto GANTICHAR
if "%PILIH%"=="16" goto GANTI
if "%PILIH%"=="17" goto PVPDUEL
if "%PILIH%"=="18" goto COOPCERBERUS
if "%PILIH%"=="19" goto ACADEMYJUTSU
if "%PILIH%"=="20" goto CHRISTMAS
if "%PILIH%"=="21" goto WEBUI
if "%PILIH%"=="0" goto END
goto MENU

:WEBUI
if not exist "ui\dist\index.html" (
  echo.
  echo   Web UI belum dibuild. Menjalankan build...
  call npm run ui:build
  if errorlevel 1 (
    echo   Build gagal. Jalankan npm install lalu coba lagi.
    pause
    goto MENU
  )
)
start "" /b node ui\server.js
timeout /t 2 >nul
start "" "http://127.0.0.1:37555"
echo   NSCC Web UI dibuka di browser.
timeout /t 2 >nul
goto MENU

:DAILY
cls
echo ======================================================================
echo    JATAH HARIAN LENGKAP + FULL AUTO CLAIM LOGIN HARIAN
echo ======================================================================
echo   [Auto Login Claim Aktif: Absen 5 Hari + Daily Calendar + Free Scratch
echo    + Claim Token Harian Emblem/Lucky Spin + Emblem Free +1 Lv ^< 80]
echo.
echo   Pilih paket rutinitas harian yang ingin dijalankan:
echo     1. Jatah Harian Murni (Login Claim + Claim Tiket HH + TP + SS + Eudemon)
echo        [Tanpa battle Hunting House ^& tanpa grinding misi level]
echo     2. Jatah Harian + Sekalian Battle Boss Hunting House
echo     3. Jatah Harian + Lanjut Auto Leveling / Ujian / Grade S
echo     4. Jatah Harian + Thanksgiving Battle
echo     5. Jatah Harian + Thanksgiving Wolf Mini-game
echo     6. Jatah Harian + Thanksgiving Full Event (Sekali Jalan)
echo     7. FULL AUTOMATE Harian + Event Loop Tiap 15 Menit (Battle + Wolf Loop)
echo     8. Klaim Login Harian Saja (Absen + Calendar + Scratch Gratis + Token)
echo     9. Jatah Harian Full + Full Christmas 2026 (Sekali Jalan)
echo    10. FULL AUTOMATE Harian + Christmas 2026 Loop Tiap 15 Menit
echo     0. Kembali ke Menu Utama
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "DOPT="
set /p "DOPT=Pilih mode [0-10, Enter = 1]: "
if "%DOPT%"=="" set "DOPT=1"
if "%DOPT%"=="0" goto MENU
echo.
if "%DOPT%"=="1" (
  node ns_daily.js --pure
) else if "%DOPT%"=="2" (
  node ns_daily.js --pure --with-hh-battle
) else if "%DOPT%"=="3" (
  set "TARGET="
  set /p "TARGET=Target naik level berapa? (kosong = 100, misal: 60/80/100): "
  echo.
  if "%TARGET%"=="" (
    node ns_daily.js
  ) else (
    node ns_daily.js --level %TARGET%
  )
) else if "%DOPT%"=="4" (
  node ns_daily.js --pure --with-thanksgiving-battle
) else if "%DOPT%"=="5" (
  node ns_daily.js --pure --with-thanksgiving-minigame
) else if "%DOPT%"=="6" (
  node ns_daily.js --pure --with-thanksgiving-full
) else if "%DOPT%"=="7" (
  node ns_daily.js --pure --with-thanksgiving-full --loop-event
) else if "%DOPT%"=="8" (
  node ns_daily_login.js
) else if "%DOPT%"=="9" (
  node ns_daily.js --pure --with-christmas-full
) else if "%DOPT%"=="10" (
  node ns_daily.js --pure --with-christmas-full --loop-event
) else (
  node ns_daily.js --pure
)
echo.
pause
goto MENU

:TRAIN
cls
echo ======================================================================
echo                     TP + SS TRAINING
echo ======================================================================
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
node ns_train.js all 5 3
echo.
pause
goto MENU

:EUDEMON
cls
echo ======================================================================
echo          EUDEMON DRAGON / GARDEN (AUTO 3X EMBLEM / 1X FREE)
echo ======================================================================
echo   - Otomatis mendeteksi kuota harian per room dari server:
echo       * Akun Emblem     : 3x lawan per boss per hari
echo       * Akun Non-Emblem : 1x lawan per boss per hari
echo   - Room yang jatahnya sudah habis (0x) otomatis di-skip instan.
echo   - Menyelesaikan seluruh sisa jatah di semua room sampai tuntas (0x).
echo.
echo   1. Jalankan Farming Eudemon Dragon Sekarang (Sampai Habis)
echo   2. Lihat Status Room Eudemon Dragon ^& Hunting House
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "EUD="
set /p "EUD=Pilih [1/2, Enter = 1] : "
echo.
if "%EUD%"=="2" (
  node ns_hunt.js status
) else (
  node ns_hunt.js eudemon 10 10.5
)
echo.
pause
goto MENU

:HUNTINGHOUSE
cls
echo ======================================================================
echo        HUNTING HOUSE (AUTO CLAIM DAILY PASSPORT + BATTLE BOSS)
echo ======================================================================
echo   - Auto Claim Daily Hunting Passport (item509):
echo       * Free User   : +5 Tiket Hunting per hari
echo       * Emblem User : +10 Tiket Hunting per hari
echo   - Battle Boss Hunting House (Zone 1-6: Ginkaku s/d Tsuchigumo)
echo     menggunakan tiket Hunting Passport yang dimiliki.
echo.
echo   1. Auto Claim Daily Passport + Battle Boss Hunting House
echo   2. Auto Fight Boss Hunting House Saja (Tanpa Claim Daily)
echo   3. Claim Daily Hunting Passport Saja (Tanpa Battle)
echo   4. Lihat Status Tiket ^& Boss Hunting House
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "HHO="
set /p "HHO=Pilih [1/2/3/4, Enter = 1] : "
echo.
if "%HHO%"=="2" (
  node ns_hunt.js fight 10 10.5
) else if "%HHO%"=="3" (
  node ns_hunt.js claim
) else if "%HHO%"=="4" (
  node ns_hunt.js status
) else (
  node ns_hunt.js house 10 10.5
)
echo.
pause
goto MENU

:HUNT
cls
echo ======================================================================
echo          MENU GABUNGAN HUNTING HOUSE ^& EUDEMON DRAGON
echo ======================================================================
echo   1. Paket Harian: Eudemon Dragon + Claim Hunting House (Tanpa Battle HH)
echo   2. Keduanya Lengkap: Claim HH + Battle Hunting House + Eudemon Dragon
echo   3. Eudemon Dragon Saja (Auto 3x Emblem / 1x Free)
echo   4. Hunting House Saja (Auto Claim + Battle Boss Hunting House)
echo   5. Claim Daily Hunting House Passport Saja (Tanpa Battle)
echo   6. Lihat Daftar Room ^& Status Tiket (Status)
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "HNT="
set /p "HNT=Pilih [1-6, Enter = 1] : "
echo.
if "%HNT%"=="2" (
  node ns_hunt.js both 10 10.5
) else if "%HNT%"=="3" (
  node ns_hunt.js eudemon 10 10.5
) else if "%HNT%"=="4" (
  node ns_hunt.js house 10 10.5
) else if "%HNT%"=="5" (
  node ns_hunt.js claim
) else if "%HNT%"=="6" (
  node ns_hunt.js status
) else (
  node ns_hunt.js daily 10 10.5
)
echo.
pause
goto MENU

:THANKSGIVING
cls
echo ======================================================================
echo                    THANKSGIVING EVENT 2026
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   1. Cek Status Event
echo   2. Auto Battle: rotasi 5 musuh sampai Heart habis
echo   3. Auto Mini-game: habiskan Ammo termasuk Werewolf
echo   4. Full Event (Sekali Jalan): Battle lalu Wolf Mini-game
echo   5. FULL AUTOMATE LOOP 15 MENIT: Battle + Wolf Mini-game ^(energi habis tunggu 15m^)
echo   6. Auto-Loop Battle Saja ^(Heart habis tunggu 15 menit lalu run lagi^)
echo   7. Auto-Loop Wolf Mini-game Saja ^(Bullet habis tunggu 15 menit lalu run lagi^)
echo   8. Auto Draw Lucky Draw ^(Habiskan seluruh Lucky Gatcha Coin^)
echo     0. Kembali ke Menu Utama
echo.
echo   Info: Karakter yang sudah memiliki Pet Ninja Turkey otomatis di-skip pada Auto Event.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "TG_OPT="
set /p "TG_OPT=Pilih mode [0-8, default: 5]: "
if "%TG_OPT%"=="" set "TG_OPT=5"
if "%TG_OPT%"=="0" goto MENU
if "%TG_OPT%"=="1" node ns_thanksgiving.js status
if "%TG_OPT%"=="2" node ns_thanksgiving.js battle
if "%TG_OPT%"=="3" node ns_thanksgiving.js minigame
if "%TG_OPT%"=="4" node ns_thanksgiving.js full
if "%TG_OPT%"=="5" node ns_thanksgiving.js loop full
if "%TG_OPT%"=="6" node ns_thanksgiving.js loop battle
if "%TG_OPT%"=="7" node ns_thanksgiving.js loop minigame
if "%TG_OPT%"=="8" node ns_thanksgiving.js lucky-draw
echo.
pause
goto THANKSGIVING

:CHRISTMAS
cls
echo ======================================================================
echo                       CHRISTMAS EVENT 2026
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   1. Cek Status Event Christmas
echo   2. Auto Battle Christmas ^(Submenu: Auto Priority / Mystery Only / Hard Only / Status^)
echo   3. Auto Mini-game Christmas ^(Sampai Kuota Habis^)
echo   4. Auto Gacha Christmas ^(Coin/Ticket Event Saja - Tanpa Gold/Token/Crystal^)
echo   5. Full Christmas Event ^(Battle + Mini-game + Gacha^)
echo   6. Full Christmas Event ^[AUTO-LOOP TIAP 15 MENIT^]
echo   7. Daily Full + Christmas Full ^(Akun Aktif - Sekali Jalan^)
echo   8. Daily Full + Christmas Full ^[AUTO-LOOP EVENT TIAP 15 MENIT^]
echo   9. Multi-Account ^(accounts.txt^): Daily Full + Christmas Full ^[LOOP 15m^]
echo  10. Multi-Account ^(accounts.txt^): Full Christmas Event ^[LOOP 15m^]
echo   0. Kembali ke Menu Utama
echo.
echo   Catatan: Tier Normal tidak pernah dijalankan dalam mode apa pun.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "XMAS_OPT="
set /p "XMAS_OPT=Pilih mode [0-10, default: 6]: "
if "%XMAS_OPT%"=="" set "XMAS_OPT=6"
if "%XMAS_OPT%"=="0" goto MENU
if "%XMAS_OPT%"=="1" node ns_christmas.js status
if "%XMAS_OPT%"=="2" goto CHRISTMAS_BATTLE
if "%XMAS_OPT%"=="3" node ns_christmas.js minigame
if "%XMAS_OPT%"=="4" node ns_christmas.js gacha
if "%XMAS_OPT%"=="5" node ns_christmas.js full
if "%XMAS_OPT%"=="6" node ns_christmas.js loop full
if "%XMAS_OPT%"=="7" node ns_daily.js --pure --with-christmas-full
if "%XMAS_OPT%"=="8" node ns_daily.js --pure --with-christmas-full --loop-event
if "%XMAS_OPT%"=="9" node ns_multi_manager.js daily_christmas_full_loop
if "%XMAS_OPT%"=="10" node ns_multi_manager.js christmas_full_loop
echo.
pause
goto CHRISTMAS

:CHRISTMAS_BATTLE
cls
echo ======================================================================
echo                  AUTO BATTLE CHRISTMAS 2026
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   1. Auto Priority Full ^(Mystery bila item cukup, bila tidak langsung Hard^)
echo   2. Mystery Only
echo   3. Hard Only
echo   4. Status
echo   5. Auto-Loop 15 Menit: Auto Priority Full ^(Mystery ^> Hard^)
echo   6. Auto-Loop 15 Menit: Hard Only
echo   0. Kembali
echo.
echo   Catatan: Tier Normal tidak pernah dijalankan dalam mode apa pun.
echo.
set "XMAS_BATTLE_OPT="
set /p "XMAS_BATTLE_OPT=Pilih mode [0-6, default: 1]: "
if "%XMAS_BATTLE_OPT%"=="" set "XMAS_BATTLE_OPT=1"
if "%XMAS_BATTLE_OPT%"=="0" goto CHRISTMAS
if "%XMAS_BATTLE_OPT%"=="1" node ns_christmas.js battle
if "%XMAS_BATTLE_OPT%"=="2" node ns_christmas.js battle --tier mystery
if "%XMAS_BATTLE_OPT%"=="3" node ns_christmas.js battle --tier hard
if "%XMAS_BATTLE_OPT%"=="4" node ns_christmas.js status
if "%XMAS_BATTLE_OPT%"=="5" node ns_christmas.js loop battle
if "%XMAS_BATTLE_OPT%"=="6" node ns_christmas.js loop battle --tier hard
echo.
pause
goto CHRISTMAS_BATTLE

:GRADES
cls
echo ======================================================================
echo       MISI GRADE S (MAP MISI 1 s/d 4 - AUTO ENERGY / STAMINA RUNNER)
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   Misi Grade S memakai energi Rank S (SLevelMission, max 75) + roda SPIN hadiah
echo   dan memberikan XP, Gold, serta peluang drop Ramen / Gan / 10 Token per match:
echo     - Misi 1 (Stage 1, Min Lv 80) : XP 82.700  ^| Gold 5.000 ^| -10 Energi
echo     - Misi 2 (Stage 2, Min Lv 81) : XP 88.600  ^| Gold 5.300 ^| -12 Energi
echo     - Misi 3 (Stage 3, Min Lv 82) : XP 92.580  ^| Gold 5.500 ^| -14 Energi
echo     - Misi 4 (Stage 4, Min Lv 83) : XP 95.430  ^| Gold 5.600 ^| -16 Energi
echo     - Stage 5 (Bonus, Min Lv 84)  : XP 100.000 ^| Gold 5.900 ^| -25 Energi
echo.
echo   Fitur:
echo     - Menyelesaikan semua Misi 1-4 secara berurutan setiap hari sampai energi habis
echo     - Mengumpulkan (collect) semua prize / drop reward after match
echo     - Counter Saga Token sesi tampil tiap battle; token hanya tercatat bila server memberi reward
echo.
echo   Pilih Mode yang ingin dimainkan:
echo     1. Selesaikan Semua Misi 1-4 Sampai Energi Habis [RECOMMENDED]
echo     2. Scheduler Harian Loop (Habiskan Misi 1-4, standby tunggu refill)
echo     3. Misi Tertentu Saja (Pilih Stage 1, 2, 3, 4, atau 5)
echo     4. Spam Satu Misi Terus (Pilih Stage 1-5, stop manual)
echo     5. Lihat History Misi Grade S ^& Counter Token
echo     0. Kembali ke Menu Utama
echo.
set "GS_MODE="
set /p "GS_MODE=Pilihan Mode [0-5, default: 1]: "
if "%GS_MODE%"=="" set "GS_MODE=1"
if "%GS_MODE%"=="0" goto MENU
if "%GS_MODE%"=="3" goto GRADES_PICK
if "%GS_MODE%"=="4" goto GRADES_SPAM
if "%GS_MODE%"=="5" goto GRADES_HISTORY

set "JDA="
set /p "JDA=Jeda antar battle dalam detik (min & default: 11s): "
if "%JDA%"=="" set "JDA=11"
echo.
if "%GS_MODE%"=="2" (
  node ns_grade_s.js loop %JDA%
) else (
  node ns_grade_s.js 1-4 %JDA%
)
echo.
pause
goto MENU

:GRADES_PICK
echo.
echo   Pilih Stage yang ingin dimainkan:
echo     1. Misi 1 (Stage 1, Min Lv 80)
echo     2. Misi 2 (Stage 2, Min Lv 81 - Story Genin)
echo     3. Misi 3 (Stage 3, Min Lv 82)
echo     4. Misi 4 (Stage 4, Min Lv 83)
echo     5. Stage 5 (Bonus, Min Lv 84)
echo.
set "STG="
set /p "STG=Pilihan Stage [1-5, default: 1]: "
if "%STG%"=="" set "STG=1"
set "JDA="
set /p "JDA=Jeda antar battle dalam detik (min & default: 11s): "
if "%JDA%"=="" set "JDA=11"
echo.
node ns_grade_s.js %STG% %JDA%
echo.
pause
goto MENU

:GRADES_SPAM
cls
echo ======================================================================
echo                SPAM SATU MISI GRADE S - LOOP MANUAL STOP
echo ======================================================================
echo   Pilih Stage. Bot menjalankan stage sama sampai energi habis,
echo   menunggu refill, lalu lanjut lagi. Berhenti: Ctrl+C.
echo.
echo     1. Misi 1 (Stage 1, Min Lv 80)
echo     2. Misi 2 (Stage 2, Min Lv 81)
echo     3. Misi 3 (Stage 3, Min Lv 82)
echo     4. Misi 4 (Stage 4, Min Lv 83)
echo     5. Stage 5 (Bonus, Min Lv 84)
echo.
set "STG="
set /p "STG=Pilihan Stage [1-5, default: 1]: "
if "%STG%"=="" set "STG=1"
set "JDA="
set /p "JDA=Jeda antar battle dalam detik (min & default: 11s): "
if "%JDA%"=="" set "JDA=11"
echo.
node ns_grade_s.js spam %STG% %JDA%
echo.
pause
goto MENU

:GRADES_HISTORY
cls
node ns_grade_s.js history 30 --all
echo.
pause
goto GRADES

:LEVEL
cls
echo ======================================================================
echo               AUTO LEVELING + UJIAN HARD OTOMATIS
echo ======================================================================
echo   Menaikkan level karakter secara bertahap:
echo     - Misi level tertinggi yang tersedia
echo     - Ujian Chunin / Jounin / Sp. Jounin / Sennin diselesaikan otomatis
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "TARGET="
set /p "TARGET=Target Level (misal: 60 / 80 / 100, default: 100): "
if "%TARGET%"=="" set "TARGET=100"
set "JEDA="
set /p "JEDA=Jeda antar misi dalam detik (default: 3s): "
if "%JEDA%"=="" set "JEDA=3"
echo.
node ns_level.js %TARGET% %JEDA%
echo.
pause
goto MENU

:MISSIONONLY
cls
echo ======================================================================
echo             MURNI GRINDING MISI GRADE LEVEL (C / B / A / S)
echo ======================================================================
echo.
echo   Urutan:
echo     (1) Misi Grade (C/B/A/S) level tertinggi karakter, naik terus
echo     (2) Ujian Chunin/Jounin/Special Jounin/Sennin SELALU HARD MODE
echo     (3) Murni misi grade (tanpa Hunting / Daily lain)
echo   Setiap level 20/40/60/80 ujian diselesaikan dulu sebelum lanjut.
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "TARGET="
set /p "TARGET=Mau naik sampai level berapa? (kosong = 100) : "
if "%TARGET%"=="" set "TARGET=100"
set "JEDA="
set /p "JEDA=Jeda antar misi dalam detik (default: 3s): "
if "%JEDA%"=="" set "JEDA=3"
echo.
node ns_level.js %TARGET% %JEDA% --only-mission --no-event
echo.
pause
goto MENU

:MISSIONS
cls
echo ======================================================================
echo                      DAFTAR MISI PER GRADE
echo ======================================================================
echo   Grade di data server: C / B / A / S / E / D
set "GRD="
set /p "GRD=Pilih Grade (C/B/A/S, kosong = ringkasan semua) : "
echo.
node ns_mission.js %GRD%
echo.
pause
goto MENU

:STATE
cls
node ns_state.js
echo.
pause
goto MENU

:GANTICHAR
cls
set "NS_FORCE_SELECT=1"
call node ns_select_char.js
if exist "%~dp0.char_env.bat" (
  call "%~dp0.char_env.bat"
)
set "NS_FORCE_SELECT="
goto MENU

:GANTI
if exist ".char_env.bat" del ".char_env.bat" >nul 2>nul
set "NS_USER="
set "NS_PASS="
set "NS_CHAR_ID="
set "NS_CHAR_NAME="
set "NS_CHAR_LEVEL="
set "NS_CHAR_GENDER="
set "NS_CHAR_SLOT="
set "NS_FORCE_SELECT="
set "NS_RELOAD="
goto LOGIN

:DUMMYFARMER
cls
echo ======================================================================
echo       MULTI-FARM CRYSTAL OF KARI ^& HEART OF KARI + DUMMY FARMER
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   Akun Aktif     : %NS_USER%
if not "%NS_CHAR_NAME%"=="" (
  echo   Karakter Aktif : %NS_CHAR_NAME% ^(Level %NS_CHAR_LEVEL% ^| Slot %NS_CHAR_SLOT% ^| ID: %NS_CHAR_ID%^)
)
echo ----------------------------------------------------------------------
echo   - Send Gift Crystal of Kari ^(item635^) ^& Ask Friend + Auto Fulfill
echo   - Two-Way Heart of Kari ^(item634^) Share ^& Claim Feed Otomatis
echo   - Auto Re-Login saat server meminta login ulang seusai kirim gift/feed
echo   - Auto Claim Request Inbox ^& Mailbox ke Karakter Aktif + Laporan Saldo
echo.
echo   1. Multi-Farm Crystal ^& Heart of Kari ke Karakter Aktif [RECOMMENDED]
echo   2. Mode 1 Akun Aktif ^(Send Gift + Ask Friend + Share Heart + Claim Mailbox^)
echo   3. Auto Claim Mailbox ^& Request Inbox Saja ^(Karakter Aktif^)
echo   4. Buka Menu Lengkap Dummy Farmer ^(Link Manual / Generator / Status^)
echo   0. Kembali ke Menu Utama
echo.
set "DF_OPT="
set /p "DF_OPT=Pilih mode [0-4, Enter = 1]: "
if "%DF_OPT%"=="" set "DF_OPT=1"
if "%DF_OPT%"=="0" goto MENU
echo.
if "%DF_OPT%"=="1" (
  node ns_dummy_farmer.js kari
) else if "%DF_OPT%"=="2" (
  node ns_dummy_farmer.js single
) else if "%DF_OPT%"=="3" (
  node ns_dummy_farmer.js claim-inbox
) else (
  node ns_dummy_farmer.js
)
echo.
pause
goto DUMMYFARMER

:LOCALFEED
cls
echo ======================================================================
echo                         TEST LOCAL FEED
echo ======================================================================
echo   Target : https://ninjasaga.cc/?feed=XXXXXXXX
echo   Mode   : login akun, 5 request paralel, jeda batch 3 detik.
echo   Tekan Ctrl+C untuk menghentikan pengujian.
echo.
node ns_local_feed_test.js
echo.
pause
goto MENU

:MULTIMANAGER
cls
echo ======================================================================
echo             MULTI-ACCOUNT ^& MULTI-CHARACTER BULK RUNNER
echo ======================================================================
echo   Menjalankan akun dan karakter dari accounts.txt secara otomatis
echo   dengan jeda aman tanpa saling bertabrakan sesi login.
echo   - Mendukung Full Auto Claim Login (Absen, Calendar, Scratch, Token)
echo   - Mendukung Full Automate Event + Wolf Mini-game (Loop Tiap 15 Menit)
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
node ns_multi_manager.js
echo.
pause
goto MENU

:COOPCERBERUS
cls
echo.
echo ======================================================================
echo              AUTO CO-OP CERBERUS - PUBLIC ROOM
echo ======================================================================
echo.
echo   Config : coop_accounts.txt
echo   Format : main:username:password:slot
echo   Syarat : room punya player lain; Emblem dicek bila status dikirim server.
echo.
echo   [ 1 ] Auto quickmatch: cari dan join room Cerberus publik ^(energy habis: cek ulang tiap 15 menit^)
echo   [ 2 ] Create room: host, kick pemain Lv ^< 80, start saat 3 pemain ready ^(energy habis: cek ulang tiap 15 menit^)
echo   [ 0 ] Kembali
echo.
set "COOP_OPT="
set /p "COOP_OPT=Pilih [0-2]: "
if "%COOP_OPT%"=="0" goto MENU
if "%COOP_OPT%"=="1" (
  echo.
  echo ======================================================================
  echo   MODE [1] QUICKMATCH CERBERUS EXTREME - MEMULAI...
  echo ======================================================================
  echo.
  node ns_coop_minotaur.js --accounts coop_accounts.txt
) else if "%COOP_OPT%"=="2" (
  echo.
  echo ======================================================================
  echo   MODE [2] HOST ROOM CERBERUS EXTREME ^(MIN LV 80^) - MEMULAI...
  echo ======================================================================
  echo.
  node ns_coop_minotaur.js --host-room --headful --min-level 80 --accounts coop_accounts.txt
) else (
  echo.
  echo   Pilihan tidak dikenal.
  timeout /t 2 >nul
  goto COOPCERBERUS
)

echo.
echo ======================================================================
echo   SESI CO-OP CERBERUS SELESAI
echo ======================================================================
echo.
pause
goto MENU

:PVPDUEL
cls
echo ======================================================================
echo                        AUTO LIVE PVP DUEL
echo ======================================================================
echo   Config : pvpduel.txt
echo   Format : winner:username:password:characterSlot
echo            loser:username:password:characterSlot
echo   Option : loserAction:dodge ^| loserAction:pass
echo.
echo   Winner menyerang otomatis. pass lebih cepat, dodge mode default.
echo   Loop berjalan sampai Q, Esc, atau Ctrl+C. Tidak memakai rematch.
echo.
node ns_pvp_duel.js
echo.
pause
goto MENU

:ACADEMYJUTSU
cls
echo ======================================================================
echo       AUTO LEARN JUTSU ELEMEN ^& SCHEDULER ^(KHUSUS NON-EMBLEM^)
echo                     cc: MagnetScript(Razki)
echo ======================================================================
echo   - Khusus akun Non-Emblem ^(Free User^) — akun Emblem otomatis di-skip.
echo   - Otomatis mendeteksi elemen karakter ^(Wind/Fire/Lightning/Earth/Water^).
echo   - Hanya mempelajari jutsu TANPA TOKEN ^(pakai Gold saja^).
echo   - Prioritas jutsu TERBARU ^(level tertinggi^) sesuai level karakter saat ini.
echo   - Mode Scheduler otomatis menunggu timer selesai ^(00:00:00^), mengklaim
echo     jutsu, lalu langsung learn jutsu terbaru berikutnya!
echo.
echo   1. Scheduler Auto Learn Jutsu ^(Akun Aktif - Auto Lanjut Saat Selesai^) [RECOMMENDED]
echo   2. Klaim Jutsu Selesai ^& Mulai Learn Sekarang ^(Akun Aktif - Sekali Jalan^)
echo   3. Cek Status Elemen, Sisa Waktu Timer ^& Antrean Jutsu ^(Akun Aktif^)
echo   4. Multi-Akun Non-Emblem ^(accounts.txt^): Scheduler Auto Tunggu ^& Learn Terus
echo   5. Multi-Akun Non-Emblem ^(accounts.txt^): Klaim ^& Mulai Learn Sekali Jalan
echo   0. Kembali ke Menu Utama
echo.
echo   Tips: Tekan [Q] atau [Ctrl+C] kapan saja untuk berhenti ke menu.
echo.
set "AJ_OPT="
set /p "AJ_OPT=Pilih mode [0-5, Enter = 1]: "
if "%AJ_OPT%"=="" set "AJ_OPT=1"
if "%AJ_OPT%"=="0" goto MENU
echo.
if "%AJ_OPT%"=="1" node ns_academy_jutsu.js loop
if "%AJ_OPT%"=="2" node ns_academy_jutsu.js once
if "%AJ_OPT%"=="3" node ns_academy_jutsu.js status
if "%AJ_OPT%"=="4" node ns_academy_jutsu.js multi-loop
if "%AJ_OPT%"=="5" node ns_academy_jutsu.js multi
echo.
pause
goto ACADEMYJUTSU

:END
if exist ".char_env.bat" del ".char_env.bat" >nul 2>nul
exit /b 99
