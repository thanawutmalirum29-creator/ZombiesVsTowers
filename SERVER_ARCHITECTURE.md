# Online Foundation — สถานะจริงและขอบเขตความเชื่อถือ

เอกสารนี้แทนคำอธิบาย Express/Postgres/PIN รุ่นเก่า ซึ่งไม่ตรงกับโค้ดปัจจุบันแล้ว

**Production เริ่มที่ ONLINE OFF, ADS OFF, การต่อสู้ออนไลน์ OFF, อันดับแข่งขัน OFF และการชำระเงินจริง OFF** ระบบบัญชี/ธุรกรรมมีโค้ดและการทดสอบ D1 ในเครื่อง แต่ยังต้องตั้งค่าบัญชีบริการและทดสอบบน staging จริง ตัวตรวจผลต่อสู้ยังไม่ผ่านเกณฑ์ CPU/ความเหมือนกับเบราว์เซอร์ จึงไม่จ่ายรางวัลจากการรายงานฆ่าหรือจบเวฟของ Client

## ชั้นของระบบ

| ชั้น | ไฟล์หลัก | หน้าที่ |
|---|---|---|
| กติกาเกมร่วม | `scr/systems/gameService.js`, `scr/data/`, `savedTeams.js` | สูตรล่าสุด แยก storage/clock/RNG/identity ต่อ instance |
| Legacy adapter | `scr/systems/api.js`, `campaignTransaction.js` | เซฟเดิมพร้อม transaction journal ข้ามแท็บ |
| Online transport | `scr/services/onlineTransport.js` | Cookie, CSRF, expected player, revision, IndexedDB journal |
| Account UI | `scr/ui/accountUI.js` | Google, เลือกโหมดเดิม, logout, export, delete |
| Worker | `server/index.js` | API และ private Admin assets; static assets ปกติไม่เรียก Worker |
| Authentication | `server/auth.js`, `security.js` | Google, Turnstile, HttpOnly session, CSRF |
| Repository | `server/repository.js`, `migrations/` | Atomic D1 batch, CAS, receipts, migrations |
| Command boundary | `server/commands.js` | Allowlist ไม่รับเซฟ เงิน หรือผลฆ่าจาก Client |
| Battle | `server/battle.js` | Session/checkpoint/recovery contract พร้อม gate ปิดรางวัล |
| Analytics/Admin | `server/analytics.js`, `server/admin.js`, `admin/` | Server counters แยก Client telemetry; ตั้งค่าพร้อม audit |
| Ads | `scr/services/advertisements.js`, `server/advertisements.js` | OFF/TEST/LIVE, opt-in, pause/restore, claims ที่ไม่มีมูลค่าจนตรวจสอบได้ |

## Authentication

Client ขอ nonce/CSRF ผ่าน `POST /api/auth/nonce` พร้อม HttpOnly login cookie อายุ 5 นาที โหลด GIS/Turnstile เมื่อเลือกเข้าสู่บัญชีเท่านั้น Server ตรวจ exact origin, คุกกี้, CSRF, ลายเซ็น Google RS256, `iss`, `aud`, `azp` ถ้ามี, `exp`, `iat`, `nbf` ถ้ามี และ nonce จากนั้นตรวจ Siteverify hostname/action/เวลา

D1 consume nonce แบบ atomic ผูก Google `sub` กับ Player UUID ถาวร ไม่ใช้ email/name เป็นหลักฐาน Session เป็น random 256 บิต เก็บเฉพาะ hash/expiry/revocation ในฐานข้อมูล คุกกี้เป็น Secure/HttpOnly/SameSite=Lax/Path=/ ยกเว้น localhost development ใช้ชื่อและ Secure ตาม HTTP local

Mutation ต้องมี `X-CSRF-Token` และ `X-Player-ID` ที่ตรงกับ session ปัจจุบัน ป้องกันแท็บค้างทำรายการกับบัญชีที่เปลี่ยนจากอีกแท็บ Session ที่ถูกเพิกถอนถูกตรวจซ้ำใน transaction ของคำสั่งเขียนสำคัญ

ผู้ดูแลกำหนดจาก Google subject ใน `ADMIN_GOOGLE_SUBS` เท่านั้น เอาออกแล้วสิทธิ์หมด ไม่เชื่อ role จาก Client `BETA_ONLY=true` เป็นค่าเริ่มต้น ผู้ทดสอบทั่วไปต้องอยู่ใน `ALLOWED_GOOGLE_SUBS`; Google Testing mode ไม่ได้เป็น allowlist ของเกมแทน Server

## เศรษฐกิจและคำตอบสูญหาย

Mutation มี `{command,args,expectedRevision,idempotencyKey}` ไม่มีจำนวนรางวัลหรือบัญชีเป้าหมายที่ Client เปลี่ยนเองได้ Server โหลด aggregate ที่ยืนยันแล้ว คำนวณด้วย game service แยก instance จากนั้น D1 batch ทำสิ่งต่อไปนี้ใน transaction เดียว:

1. Insert receipt เมื่อ revision/session/สถานะบัญชียังถูกต้องและไม่เกินอัตราคำสั่ง
2. เปลี่ยน aggregate และ revision โดยอ้าง receipt ที่เพิ่งสร้าง
3. อัปเดตชื่อและ counter ประจำวันด้วย receipt เดียวกัน
4. จำกัดประวัติ receipt ไว้ล่าสุด 512 รายการต่อบัญชี

ข้อผิดพลาด statement ใดทำให้ batch ทั้งชุดย้อนกลับ Unique constraints กัน receipt และ revision ซ้ำ การอ่านก่อนเขียนเพียงอย่างเดียวไม่ได้ป้องกัน race

Client เก็บคำสั่งค้างใน IndexedDB แยก Player ID และใช้ origin Web Lock คำตอบสูญหายส่ง **key เดิม** Server ตรวจ hash ของ intent คืน receipt เดิมและสถานะล่าสุด ไม่จ่ายซ้ำ ถ้า revision ขัดกันจะโหลดข้อมูลล่าสุดและให้ผู้เล่นตรวจสอบก่อนทำคำสั่งใหม่ บัญชีที่เกิน 512 รายการหรือเก่าเกิน 30 วันอาจไม่มี receipt รายละเอียดเดิม แต่คำขอเก่ายังมี expectedRevision เก่าจึงไม่สามารถจ่ายซ้ำได้

ไม่มี endpoint ให้อัปโหลด local save มาเขียนทับบัญชีออนไลน์ เซฟ Legacy ถูกเก็บไว้ ผู้เล่นเลือกโหมดเดิมอย่างชัดเจน ไม่มีการลดระดับความเชื่อถืออัตโนมัติเมื่อเน็ตหลุด

## ขอบเขตข้อมูล

`player_state` เป็น versioned aggregate ของ wallets, inventory, teams, modules, blueprints, research, daily rewards/quests, achievements, Prestige และ Challenge ข้อมูล auth/sessions/receipts/battles/ad claims/leaderboard/config/analytics/audit/purchase scaffolding แยกตารางตาม access pattern

Database schema migration แยกจาก balance migration การเปลี่ยนสูตรไม่ลบบัญชี Schema version ที่ไม่รู้จักปฏิเสธการเขียนและรักษาข้อมูลเดิม ห้ามใช้ Production DB ใน automated tests

## Battle verification ยังเป็นตัวปิดการเปิดเกมออนไลน์

กติกา Local `completeWave` สามารถเติมรางวัลศัตรูที่ยังไม่ลงบัญชีได้เอง ซึ่งไม่ใช่หลักฐานการเล่นออนไลน์ Public route จึงปิด `startWave`, `startChallenge`, `killZombie`, `completeWave`, `failWave` และ heartbeat ที่อ้างเวลาเล่น

`server/battle.js` มี snapshot, ruleset, player/session binding, ownership epoch, sequence และ bounded command envelope แต่ `available:false` และไม่มี reward callback เปลี่ยน environment flag อย่างเดียวก็เปิดไม่ได้

ต้นแบบใน `devtools/online-kernel-build.mjs` สร้าง isolated factory ตอน build โดยไม่ใช้ runtime eval ทดสอบ snapshot/restore graph และ parity ภายใน prototype แล้ว แต่ยังไม่พิสูจน์ความเหมือน browser จริงเรื่อง RNG/มุมปากกระบอกที่ขึ้นกับภาพ/คำสั่งผู้เล่น และ CPU หางยาวในเครื่องทดสอบยังเกินกรอบ Workers Free ดู [ผลทดลอง](docs/BATTLE_VERIFICATION_TH.md)

บัญชีออนไลน์ระยะนี้ใช้ทดสอบล็อกอินและธุรกรรมในฐานบน staging ยังเล่นเวฟออนไลน์ไม่ได้ Legacy เล่นเกมเดิมได้ครบ ไม่มีการนำผลที่ยังตรวจสอบไม่ได้ไปแสดงอันดับแข่งขัน

## โฆษณา

H5 callbacks เช่น `adViewed` ไม่ใช่ trusted SSV ใน release นี้ จึงไม่จ่ายเงิน/เพชร/ไอเทมจาก callback หรือ claim token

- OFF ไม่โหลด SDK และไม่แสดงปุ่ม
- TEST ใช้ development/staging เท่านั้น รางวัลทดสอบ amount 0 ไม่เพิ่มทรัพยากร
- LIVE ต้องมี publisher/approval แต่ rewarded economy ยังปิด; interstitial opt-in เฉพาะช่วงพักและปิดเป็นค่าเริ่มต้น
- Claim มี account/placement/day/expiry/status/provider verification/idempotency รวมไม่เกิน 3 ครั้งต่อวัน
- การชำระเงินจริง/entitlement restore มี schema เตรียมไว้เท่านั้น ยังไม่มี route เปิดใช้ ไม่มีข้อมูลบัตรเครดิต

## โควตาและความคงทน

Static Assets ให้บริการ JS/CSS/ภาพ/เสียงตรง ๆ `run_worker_first` เฉพาะ API/Admin ไม่มี HTTP ทุกเฟรม/กระสุน/kill และ Client telemetry ส่งเป็นชุด

Counter ฝั่ง Server เพิ่มพร้อมธุรกรรม Client analytics ติดป้าย untrusted หน้า Admin อัปเดตด้วยปุ่มเท่านั้น Metrics/revenue ที่ยังไม่ได้เชื่อมเป็น null/ไม่มีข้อมูลจริง

`normal`/`warn`/`degraded`/`reserve`/`maintenance` เป็นนโยบายจาก metrics ที่อาจล่าช้า ไม่ใช่ realtime quota meter ระดับเข้มข้นหยุดรับบัญชี/งานเสริมแต่ยังกู้คืน receipt ที่ commit แล้วได้ ไม่มีการอัปเกรด Paid Plan อัตโนมัติ

Default รับบัญชีรวม 250 (`MAX_PLAYERS`, สูงสุดที่ตัวตั้งค่าอนุญาต 1000), สมัครใหม่ไม่เกิน 100/วัน UTC ด้วย counter ที่ไม่ถูกลบพร้อมบัญชี, login challenge รวม 2000/วันด้วย indexed quota counter และ 10/นาทีต่อ daily-HMAC IP, คำสั่งเศรษฐกิจ 60/นาทีต่อบัญชี

Receipt จำกัด 512/บัญชีและ 30 วัน; telemetry 90 วัน; generated config เปิด cleanup ทุก 15 นาที จำกัดจำนวนลบต่อรอบ การลบและ index maintenance ใช้โควตาด้วย จึงต้องเผื่อในประมาณการจริง ไม่อ้างว่า Free รองรับจำนวนผู้เล่นจาก Node load test เพียงอย่างเดียว

## สำรองและย้ายบริการ

Deploy ไม่รัน reset schema งาน D1 เป็น workflow ที่เจ้าของเรียกเอง ต้องยืนยัน environment และชื่อ DB แยก staging จาก production ด้วย ID markers ก่อน migrate ต้อง export/encrypt/upload artifact สำเร็จ Private key อยู่กับเจ้าของเท่านั้น Public backup utility สร้าง/ถอดรหัสในเบราว์เซอร์ ไม่ส่งไฟล์หรือ key ไป API

Time Travel/remote restore ต้องทดสอบบน staging จริง ผล Miniflare/SQLite เป็น local evidence เท่านั้น การ restore อาจทำให้บัญชีที่ลบหลัง backup กลับมา ต้อง reconcile คำขอลบก่อนเปิดบริการ ดู [ตั้งค่า](OWNER_SETUP_TH.md), [ปฏิบัติการ](OWNER_OPERATIONS_TH.md), [ผลทดสอบ](docs/ONLINE_VALIDATION_TH.md)

## เอกสารทางการ

- [D1 atomic batches](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [D1 retry/timeouts](https://developers.cloudflare.com/d1/best-practices/retry-queries/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Static asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)
- [Google verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [H5 test mode](https://developers.google.com/ad-placement/docs/test)
- [ขีดจำกัดและ eligibility ที่ตรวจสอบ](docs/PROVIDER_LIMITS_TH.md)
