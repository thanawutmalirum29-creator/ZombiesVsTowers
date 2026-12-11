# Online Alpha — เว็บไซต์เกมและขอบเขตความเชื่อถือ

อัปเดตคำอธิบายโค้ดวันที่ **11 ธันวาคม 2026 (Asia/Bangkok)** หลังแยกระบบเจ้าของออกจาก repository เกม เอกสารนี้อธิบายสถาปัตยกรรมของ source ปัจจุบัน ไม่ใช่ใบรับรองว่า deployment ของทุก environment พร้อมแล้ว ให้ตรวจ commit, Worker version และผลบริการจริงใน [ONLINE_MASTER_PROGRESS_TH.md](ONLINE_MASTER_PROGRESS_TH.md)

**เว็บไซต์เกมมีเฉพาะเกมและบริการผู้เล่น** ระบบเจ้าของทั้งหมดอยู่ใน repository [thanawutmalirum29-creator/zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) ไม่มี embedded admin assets, admin API, service-binding proxy หรือการให้สิทธิ์เจ้าของจาก player session ใน Worker เกม

Production config ยังปิด Online/Ads/Battle/Leaderboard/การชำระเงินจริง ส่วน Staging เปิดบัญชี Online Alpha เฉพาะผู้ได้รับเชิญตาม allowlist การผ่าน login/ธุรกรรมไม่ได้ทำให้ battle verification ผ่านโดยอัตโนมัติ

## 1. ส่วนประกอบและเจ้าของข้อมูล

| ส่วน | ที่อยู่ / ไฟล์หลัก | หน้าที่และขอบเขต |
| --- | --- | --- |
| Legacy game | `scr/systems/api.js`, `campaignTransaction.js` | เซฟใน browser ตาม origin, transaction journal เดิมแยกจาก Online |
| กติกาเกมร่วม | `scr/systems/gameService.js`, `scr/data/`, `savedTeams.js` | สูตรที่ใช้ร่วมกัน แยก storage/clock/RNG/identity ต่อ instance |
| Signed content loader | `assets/content-loader/`, `sw.js`, `content/manifest.json` | ตรวจ API/ruleset/content contract และ signature/hash ก่อนเข้า Online |
| Online player transport | `scr/services/onlineTransport.js` | Cookie, CSRF, expected Player ID, revision และ pending journal |
| Account UI | `scr/ui/accountUI.js` | GitHub, Google เมื่อกำหนดค่า, เลือกโหมด, rename, logout/export/delete |
| Player Worker | `server/index.js` | Public config/status/events และ API ของผู้เล่น; public assets อยู่ใน `dist/` |
| Player authentication | `server/auth.js`, `security.js` | GitHub/Google, Turnstile action `login`, player session และ CSRF |
| Player persistence | `server/repository.js`, `migrations/` | D1 batches, revision CAS, receipts, account lifecycle และ bounded cleanup |
| Command boundary | `server/commands.js` | Allowlist ของคำสั่ง; ไม่รับเซฟทั้งก้อน ยอดเงิน หรือผลฆ่าจาก client |
| Battle boundary | `server/battle.js`, `battleRoutes.js`, `battleRepository.js`, generated kernel | Snapshot/checkpoint/epoch/replay/settlement ภายใต้ compiled release gate |
| Public announcements | `server/events.js`, `scr/ui/announcementsUI.js` | อ่านประกาศที่เผยแพร่และอยู่ในช่วงเวลาเท่านั้น; การเขียนเป็นของ control service |
| Player analytics | `server/analytics.js` และ counters ใน repository | รับ client telemetry แบบเป็นชุดและเพิ่ม server counters พร้อมธุรกรรม |
| Ads | `scr/services/advertisements.js`, `server/advertisements.js` | OFF/TEST/LIVE, opt-in, pause/restore; ไม่มีรางวัลเศรษฐกิจจาก callback ที่ยังพิสูจน์ไม่ได้ |
| Independent owner control | repository `zbVStwpre`, Owner Staging/Production Workers | Private console/API, owner auth, settings/events/suspension/audit/backup/harness |
| Isolated preview | repository `zbVStwpre`, Preview Worker | Guide/สนามจำลองบน origin แยก ไม่มี D1, OAuth, session หรือ secret |

Player Worker และ Owner Worker ของ environment เดียวกันผูกฐาน D1 เดียวกัน แต่ใช้บัญชี/session/เส้นทางคนละชุด Preview ไม่มี binding ฐานข้อมูล เจ้าของแก้ game configuration ผ่าน control API ที่ตรวจสิทธิ์ของตน; เกมอ่าน configuration นั้นเพื่อบังคับ policy และยังต้องผ่าน environment/compiled gates ของเกมด้วย

อ่าน [ตั้งค่าเกม](OWNER_SETUP_TH.md), [ปฏิบัติการผู้เล่น](OWNER_OPERATIONS_TH.md), [ตั้งค่าระบบเจ้าของ](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/OWNER_CONTROL_SETUP_TH.md) และ [งานฐานข้อมูล](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md)

## 2. Player authentication และตัวตนถาวร

### GitHub เป็นทางเข้าหลัก

`POST /api/auth/github/start` ตรวจ exact origin และ Turnstile ก่อนสร้าง random state, PKCE verifier และ browser binding อายุ 5 นาที Browser ได้เพียง authorization URL กับ binding cookie; code verifier อยู่ฝั่ง server

Callback ต้องมี state ตรงกับ binding ของ browser และยังไม่ถูกใช้ Server consume state แบบ atomic ก่อนแลก authorization code ด้วย client secret/PKCE แล้วอ่าน public numeric GitHub ID จาก `/user` การ fetch ใช้ `redirect:'manual'` และตรวจ 2xx จึงไม่ส่ง code/secret/access token ตาม redirect ไปปลายทางอื่น Access token ไม่ถูกเก็บเป็น player session หรือส่งให้ browser

Identity เป็น `(provider='github', subject='<numericID>')` ไม่ใช้ username, email หรือชื่อที่แก้ได้ แอปขอ public identity เท่านั้นและปฏิเสธ token response ที่มี scopes กว้างกว่าที่รองรับ

### Google เป็นทางเลือก

เมื่อกำหนด `GOOGLE_CLIENT_ID` จึงแสดง GIS และอนุญาต `POST /api/auth/nonce` / `/api/auth/google` Server ตรวจ login cookie, nonce/CSRF, ลายเซ็น RS256, issuer, audience/authorized party, อายุ token และ Google `sub` พร้อม Turnstile hostname/action/เวลา ไม่ต้องมี Google client secret สำหรับ ID-token flow นี้

`auth_identities` มี unique provider+subject และชี้ไป Player UUID ที่เป็นอิสระจาก provider ตัวเลข GitHub กับ Google `sub` ที่เหมือนกันไม่ใช่ตัวตนเดียวกัน การ login ใหม่ของ identity เดิมรักษา Player ID และข้อมูลที่บันทึกไว้ ไม่มี automatic email linking หรือ account merge; ปัจจุบัน `accountLinking=false`

### Session และ beta access

| ขอบเขต | Cookie / table | สิทธิ์ |
| --- | --- | --- |
| ผู้เล่น | `__Host-tvz_session` / `sessions` + `players` | เฉพาะ Player ID ที่ session ผูกอยู่ |
| เจ้าของ | `__Host-zvt_admin_session` / `admin_sessions` + `admin_actors` ใน control service | เฉพาะ owner identity ที่ control allowlist ยอมรับ |
| OAuth browser binding | Cookie แยกชั่วคราวในแต่ละ service | ผูก authorization round-trip เท่านั้น ไม่ใช่ session สิทธิ์ผู้ใช้ |

Player session เป็น random 256 บิต เก็บ hash/expiry/revocation ใน D1 Cookie เป็น **Secure/HttpOnly/SameSite=Strict/Path=/**; เฉพาะ OAuth binding ใช้ Lax เพื่อข้าม GitHub redirect Development HTTP loopback มีชื่อ cookie/local handling แยก ไม่ลดระดับ cookie ของ Staging/Production

ทุก mutation ต้องมี Origin, `X-CSRF-Token` และ `X-Player-ID` ที่ตรง session ปัจจุบัน การตรวจ session/status ซ้ำใน SQL guard ป้องกันการเพิกถอนระหว่างอ่านกับ commit คุกกี้เจ้าของหรือค่า role เก่าไม่ทำให้ผ่าน player authentication

เกมอ่าน `ALLOWED_IDENTITIES` แบบ provider-qualified และรองรับ `ALLOWED_GOOGLE_SUBS` เดิมเฉพาะ Google เมื่อ `BETA_ONLY=true` ต้องผ่านรายการนี้ทุกคำขอ เกมไม่อ่าน `ADMIN_IDENTITIES` / `ADMIN_GOOGLE_SUBS` เพื่อให้สิทธิ์พิเศษอีกต่อไป

เมื่อปิดสมัครทั่วไป ผู้ที่ได้รับเชิญยังสร้างบัญชีผู้เล่นได้หาก `BETA_ONLY=true`, database registration switch เปิด และ policy/เพดานปกติยังอนุญาต ไม่มี owner bootstrap หรือข้อยกเว้น signup cap การตั้ง `REGISTRATION_OPEN=false` จึงไม่ใช่การหยุดบัญชีใหม่ที่ได้รับเชิญทั้งหมด; ใช้ database registration switch หรือ Maintenance ตามคู่มือ

## 3. API และ static boundary ของเกม

Public reads มี `/api/config`, `/api/status` และ `/api/events`; ข้อมูลสถานะไม่เปิดเผย secret `/api/status` บอก version contract และ readiness ไม่ใช่ telemetry รับรอง deployment หรือ CPU ของ battle

หลัง authentication เส้นทางผู้เล่นครอบคลุม session/logout/logout-all, state/query/commands, account export/delete, battle/leaderboard ที่ติด gate, client analytics และ ad claims ที่ไม่มีมูลค่าเศรษฐกิจจริง

เส้นทางควบคุมเดิม `/admin`, `/api/admin/*`, `/console/*`, `/backup-tools.html` และไฟล์ helper เก่าถูกปฏิเสธก่อน auth/DB/static fallback; encoded aliases ที่รู้จักถูกปฏิเสธด้วย ตัว build ไม่คัดลอก admin/control/backup tools หรือ server source ลง `dist/` แม้มีไฟล์หลงในต้นทาง

Private console ถูก compile/เสิร์ฟโดย Worker ใน repository เจ้าของเองหลังตรวจ independent owner session ไม่มี no-binding fallback กลับมาใช้ UI ที่ฝังในเกม และไม่มีการ forward cookie/CSRF/Player ID ของเกมไปยัง preview หรือ control service

## 4. ธุรกรรมเศรษฐกิจและคำตอบสูญหาย

Mutation มี `{command,args,expectedRevision,idempotencyKey}` Server โหลด aggregate ที่ยืนยันแล้วและคำนวณด้วย game service แยก instance D1 batch ทำใน transaction เดียว:

1. Insert receipt เมื่อ revision, session, สถานะบัญชีและอัตราคำสั่งยังผ่าน รวมทั้งไม่มี active battle ที่ขัดกับ planning mutation
2. เปลี่ยน aggregate และ revision โดยอ้าง receipt ที่เพิ่งสร้าง
3. อัปเดตชื่อและ counters ด้วย marker เดียวกัน
4. จำกัด receipt ล่าสุด 512 รายการต่อบัญชี

ข้อผิดพลาด statement ทำให้ batch ย้อนกลับ Unique constraints กับ CAS ป้องกันผลซ้ำ การอ่านก่อนเขียนเพียงอย่างเดียวไม่ใช่การป้องกัน race

Client เก็บ pending command ใน IndexedDB แยก Player ID และใช้ origin Web Lock คำตอบสูญหายให้ส่ง **key เดิม** Server ตรวจ intent hash และคืน receipt ของรายการเดิม ไม่จ่ายซ้ำ Revision conflict ต้องโหลดข้อมูลล่าสุดก่อนให้ผู้เล่นตัดสินใจใหม่ เมื่อ receipt เก่าถูก cleanup คำขอเก่ายังมี revision เก่าและไม่สามารถนำกลับมารับรางวัลซ้ำได้

ไม่มี endpoint อัปโหลด local save เขียนทับ Online เมื่อเน็ตหลุดจะหยุด Online/กู้สถานะตามลำดับ ไม่สลับไปใช้เงิน Legacy อัตโนมัติ การสลับโหมดทำผ่านตัวตรวจ content/การ reload ที่กำหนดไว้

## 5. ขอบเขตข้อมูลและ schema

`player_state` เป็น versioned aggregate ของ wallets, inventory, teams, modules, blueprints, research, daily/quests, achievements, Prestige และ Challenge ข้อมูล identities/sessions/receipts/battles/ad claims/leaderboard/config/analytics แยกตารางตาม access pattern Public projection และ export ของผู้เล่นไม่เผย future/unclaimed battle ledger

การลบบัญชีใช้ session-guarded DELETE พร้อมผล RETURNING และ cascade เฉพาะความสัมพันธ์ของ player นั้น เกมไม่เขียน audit ของเจ้าของ Control migration กำหนด privacy trigger สำหรับ redaction ของ audit ที่เกี่ยวกับผู้เล่นที่ถูกลบ โดยไม่รวม owner actor/session เข้ากับ player account

Applied migrations `0001`–`0003` คง byte เดิม แม้มี historical role/admin tables อยู่ใน schema ก็ไม่ถูกใช้เป็นสิทธิ์ของ Player Worker การแยก runtime ไม่ลบข้อมูลหรือเขียนทับประวัติ migration `0004` เป็น public announcement schema; `0005`–`0006` ของ repository เจ้าของเพิ่ม independent control auth/operations

Schema migration แยกจาก balance migration และไม่ reset บัญชี Schema version ที่ไม่รู้จักปฏิเสธการเขียนพร้อมรักษาข้อมูลเดิม Automated tests ใช้ฐาน isolated local เท่านั้น

## 6. Battle release gate

Public economy commands ไม่รับ `killZombie`, `completeWave`, `failWave`, การเริ่มต่อสู้หรือ heartbeat ที่อ้างเวลา/ผลรางวัลจาก client การ settle ต้องมาจาก battle route และ trusted replay/ledger ที่ตรวจแล้วเท่านั้น

Battle modules มี snapshot, ruleset, session binding, ownership epoch, sequence, bounded input/checkpoint/recovery และ atomic settlement แต่ **`BATTLE_VERIFICATION.available=false`** ยังเป็น compiled gate การเปลี่ยน `BATTLES_ENABLED` / `LEADERBOARD_ENABLED` หรือ DB setting อย่างเดียวเปิดไม่ได้

Local kernel/replay tests ไม่ใช่หลักฐาน browser parity หรือ Cloudflare CPU P95/P99 Staging verification harness เป็น owner-only ใน repository เจ้าของ ใช้ตารางอิสระ ไม่เขียน player currency/state/ranking และรายงาน wall-time แยกจาก CPU ที่ยังต้องอ่านจาก Cloudflare จริง ดู [ผลตรวจ battle](docs/BATTLE_VERIFICATION_TH.md) และรายงานหลักฐานปัจจุบัน

## 7. โฆษณาและข้อมูลวัดผล

- OFF ไม่โหลด real ad SDK อัตโนมัติ
- TEST ใช้ environment ทดสอบเท่านั้น เครื่องหมายทดสอบ amount 0 ไม่มีเงิน/เพชร/ไอเทม
- LIVE ต้องมี publisher/approval ที่รองรับ แต่ rewarded economy ยังปิดหากไม่มี trusted verification; client `adViewed` ไม่ใช่หลักฐานจ่ายรางวัล
- Claims ผูก account/placement/day/expiry/idempotency และมีเพดาน ไม่เพิ่มทรัพยากรจาก callback ที่ client ส่งเอง
- การชำระเงินจริงยังไม่เปิด ไม่มี credit-card flow ที่ใช้งานได้ในรุ่นนี้

Server economy/activity counters เพิ่มพร้อมธุรกรรม ส่วน client events ถูกแยกเป็น telemetry ที่ไม่ใช่หลักฐานการรบ หน้า overview/สถิติและ audit อยู่ใน control service; platform metrics/revenue ที่ยังไม่มีแหล่งจริงต้องเป็น null/ไม่มีข้อมูล ไม่ตีความเป็นศูนย์หรือการผ่าน release gate

## 8. โควตา การเผยแพร่ และการกู้คืน

Static game assets ให้บริการตรงจาก `dist/` API/auth ไม่ถูก service worker cache ไม่มี HTTP ทุกเฟรม/กระสุน/kill Client analytics ส่งเป็นชุดและ public announcements อ่านแบบจำกัดตาม lifecycle ของหน้า ไม่ใช้ heartbeat

ค่าเริ่มต้นรับ 250 บัญชีต่อฐาน (`MAX_PLAYERS`, โค้ดรับสูงสุด 1000), สมัครใหม่ 100/วัน UTC ด้วย counter ที่ไม่ลบตาม player, login challenge 2000/วันและ coarse limit 10/นาทีต่อ daily-HMAC IP, คำสั่งเศรษฐกิจ 60/นาทีต่อบัญชี Session active สูงสุด 5 ต่อผู้เล่น อายุเริ่มต้น 7 วัน

Receipt จำกัด 512/บัญชีและ age cleanup 30 วัน; analytics cleanup 90 วัน Game cron ที่กำหนดไว้ทำทุก 15 นาทีเมื่อ Online/DB เปิด โดยจำกัดจำนวนลบต่อรอบ Control cleanup เป็นคนละ handler/ตารางและต้องมี trigger ของตนเอง การลบ/index maintenance ใช้ D1 quota ต้องเผื่อ headroom ไม่แปลง local load test เป็นจำนวนผู้เล่นจริงที่รับรอง

`normal`/`warn`/`degraded`/`reserve`/`maintenance` เป็น policy ไม่ใช่มาตรวัดโควตาแบบทันที ไม่มี automatic paid-plan upgrade

Remote migration/export/restore-check อยู่ใน repository เจ้าของเท่านั้น ต้องตรวจ environment/production markers และ export → encrypt → upload backup สำเร็จก่อน migration Private backup key อยู่กับเจ้าของ เครื่องมือถอดรหัสใน private console อ่านไฟล์บนเครื่องโดยไม่ส่ง key/SQL ขึ้น API

Rollback โค้ดไม่ rollback D1; restore อาจคืนบัญชีที่ลบหลังจุดสำรอง ต้อง reconcile คำขอลบก่อนเปิดกลับ ผล Miniflare/SQLite ไม่ใช่ remote restore evidence อ่าน [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) และ [หลักฐานทดสอบเดิมพร้อมขอบเขต](docs/ONLINE_VALIDATION_TH.md)

## เอกสารทางการ

- [GitHub authorization code flow และ PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [Google ID-token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [Turnstile server validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- [D1 atomic batches](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [Workers static asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Provider limits และ eligibility ที่ตรวจสอบ](docs/PROVIDER_LIMITS_TH.md)
