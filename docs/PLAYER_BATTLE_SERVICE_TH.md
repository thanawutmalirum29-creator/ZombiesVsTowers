# บริการต่อสู้ภายใน Durable Object

รุ่นนี้ย้ายงานเส้นทางต่อสู้ทั้งคำขอออกจาก Worker ด้านหน้าไปยัง `PlayerBattleService` ซึ่งเป็น SQLite Durable Object ของเกมเดียวกัน เพื่อใช้ขอบเขต CPU ของ Durable Object สำหรับ auth, replay และธุรกรรม D1 Source ระบุ release ของ Public ไว้อย่างชัดเจน แต่ยังต้องผ่าน auth configuration และสวิตช์ D1 จึงใช้งานได้ Canary ไม่ได้เปิดตาม Public

## ขอบเขต

- Worker ด้านหน้ารับเฉพาะรายชื่อเส้นทาง `/api/battles/*` ที่ระบุชัดเจนและ `/api/leaderboard` ตรวจ method/origin และรูปแบบ session/player ก่อนส่งต่อ
- ใช้ binding ภายใน `PLAYER_BATTLE_SERVICE` เท่านั้น มี shard คงที่ไม่เกิน 32 ชื่อจาก hash ของ Player ID การเลือก shard ไม่ให้สิทธิ์บัญชี
- Durable Object เรียกแอปเดิมโดยปิดการส่งต่อซ้ำ แล้วตรวจ session ที่ยังไม่ถูกเพิกถอน, Player ID, CSRF, allowlist, release policy และ payload เดิมทั้งหมด
- D1 ยังคงเป็นแหล่งข้อมูลบัญชี, battle snapshot และ receipt เพียงแห่งเดียว ตัว Durable Object ไม่เขียนเซฟผู้เล่นอีกชุดหนึ่ง
- Public ใช้ `PLAYER_REPLAY_MODE=direct` เพื่อคำนวณ replay ภายใน `PlayerBattleService` โดยไม่กลับไป Worker ด้านหน้า ส่วน canary เดิมยังใช้ `PlayerReplayHelper` ภายในตามเดิม จึงมี helper invocation แยกอีกหนึ่งรายการ
- ไม่มี URL สาธารณะสำหรับ object ไม่มี admin endpoint และไม่เปิด API อื่นผ่าน binding นี้

## การตั้งค่า release ใน source

| สภาพแวดล้อม | เส้นทางบริการต่อสู้ | Public battle / leaderboard |
| --- | --- | --- |
| Production | `PLAYER_BATTLE_EXECUTION_MODE=durable-object`, `PLAYER_REPLAY_MODE=direct`; ผูก `PlayerBattleService` | ระบุ release/flags เปิด; ยังต้องผ่าน D1 gates |
| Staging | `PLAYER_BATTLE_EXECUTION_MODE=durable-object`, `PLAYER_REPLAY_MODE=direct`; คง binding ทั้งสอง DO | ระบุ release/flags เปิด; ยังเป็น beta-only และปิดสมัคร |
| Development | `direct` ตามเดิม ไม่มี DO | ปิด |

Production และ Staging มี migration `player-battle-service-v1` เพื่อเพิ่มคลาส SQLite ใหม่ โดย Staging คง migration ของ `PlayerReplayHelper` ไว้ ไม่มีการลบฐานข้อมูลหรือ reset เซฟ ไม่มี schema migration ของ D1 เพิ่มในรุ่นนี้ ค่า canary ใน source ยังปิดและไม่มีรายชื่อ/หน้าต่างเวลา

### ขอบเขตการอนุมัติและ source contract

คำขอเจ้าของวันที่ 12 ธันวาคม 2026 คือให้ส่งมอบทั้งเกมและระบบผู้ดูแล พร้อมการต่อสู้และอันดับจริง และคงค่าที่เปิดใช้งานไว้ใน repository เพื่อไม่ให้ build ถัดไปปิดกลับโดยไม่ตั้งใจ การเปลี่ยน source activation จัดทำเป็น commit แยกจาก capability โดยมีเงื่อนไขการนำไปรวมหลังยืนยัน Public/direct บน Staging ด้วย signed release เดียวกัน ข้อความนี้บันทึกขอบเขตและขั้นตอนการส่งมอบ ไม่ใช่หลักฐานว่า deployment ใดผ่านแล้ว

`scripts/player-release-contract.mjs` และ `tests/player-release-contract.test.js` ตรวจ release selector ให้ตรง kernel ปัจจุบัน, binding ของเกมเอง, SQLite migration, direct replay ภายใน DO, exact origin และแยกฐานข้อมูล รวมทั้งยืนยัน Production รับสมัครทั่วไปตามค่าเดิม, Staging เป็น beta-only/registration ปิด, Development ปิดทั้งหมด และไม่มี canary identity/window ฝังใน source การทดสอบยืนยันเพิ่มเติมว่า env ที่เปิดแล้วยังไม่ผ่านหาก binding/auth configuration หายหรือ D1 ปิด battle/maintenance/budget ไม่ได้แทนสวิตช์หยุดระบบด้วยการเปลี่ยนค่า test ให้ผ่าน

## เปิด Public หลังมีหลักฐานจริง

Release selector ผูกกับ kernel และ ruleset ที่ตรวจแล้ว ไม่ใช่ secret หรือหลักฐานจาก client ค่าเฉพาะของรุ่นนี้คือ:

```text
player-battle-service-v1:survival-s2-online-alpha-2:a5de316045d638ea4b725aca61416f2fd0253ea7d72e68af7226ac525cfd7d18
```

ค่าต่อไปนี้ต้องตรงกัน การเปิดเพียงสวิตช์ใดสวิตช์หนึ่งไม่พอ:

| ระดับ | ค่าเปิด Public |
| --- | --- |
| Binding | `PLAYER_BATTLE_SERVICE` เป็นคลาส SQLite `PlayerBattleService` ของเกมนี้ |
| สภาพแวดล้อม | `ENVIRONMENT=production` หรือ `staging`; `APP_ORIGIN` เป็น origin จริงของสภาพแวดล้อมนั้น |
| วิธีประมวลผล | `PLAYER_BATTLE_EXECUTION_MODE=durable-object`, `PLAYER_REPLAY_MODE=direct` |
| Release | `PUBLIC_BATTLE_RELEASE` ตรงค่าเต็มด้านบน |
| บัญชี | `ONLINE_ENABLED=true` และ DB/provider/Turnstile configuration เดิมครบ; ตรวจ session, Player ID และ CSRF ตามเดิม |
| Battle env | `BATTLES_ENABLED=true`, `MAINTENANCE=false`, `PLAYER_BATTLE_CANARY_ENABLED=false` |
| Battle D1 | `game_configuration.value_json`: `battlesEnabled=true`, `maintenance=false`, `budgetLevel=normal` (`warn`/`degraded` ยังอนุญาต) |
| Leaderboard | ทั้ง `LEADERBOARD_ENABLED=true` และ D1 `leaderboardEnabled=true`; ปิดอย่างใดอย่างหนึ่งแล้ว battle ยังเล่นได้โดยไม่เขียนอันดับใหม่ |
| สมัครทั่วไป | `BETA_ONLY=false`, `REGISTRATION_OPEN=true` และ D1 `registrationOpen=true` ใช้สำหรับรับผู้เล่นใหม่; การต่อสู้ยังตรวจบัญชีที่เข้าสู่ระบบแล้ว |

ติดตั้ง binding และ runtime โดยยังคง D1 `battlesEnabled=false` ไว้ก่อน ตรวจ Staging แบบ Public/direct ด้วย artifact เดียวกันจนเห็นผล clear, reward, receipt หลัง reload/duplicate และอันดับจริง แล้วจึงเปิดสวิตช์ D1 ผ่าน owner control ที่อนุญาต การเปลี่ยน settings ต้องใช้ revision/CAS ตามระบบผู้ดูแลเดิม ไม่มี admin route เพิ่มเข้าเกม

เมื่อต้องหยุด ให้ปิด D1 `battlesEnabled` พร้อมเพิ่ม configuration revision ก่อน แล้วค่อยปิด env flags หรือเอา release selector ออก D1 fence จะกัน invocation ที่กำลังคำนวณจากการจ่ายรางวัลภายหลัง การเปลี่ยน env อย่างเดียวไม่ยกเลิก invocation ที่รับค่าเก่าไปแล้ว

## Canary เดิมสำหรับ Staging

Canary เป็นอีก scope หนึ่งและไม่สร้างอันดับ ค่า runtime ต้องเป็น `ENVIRONMENT=staging`, origin `https://zombiesvstowers-staging.thanawutmalirum29.workers.dev`, full-route mode `durable-object`, replay mode `durable-object`, `PUBLIC_BATTLE_RELEASE` ว่าง, public battle/leaderboard env และ D1 ทั้งหมดเป็น false, `BETA_ONLY=true`, registration env และ D1 เป็น false, maintenance ทั้งสองระดับเป็น false และ budget อยู่ `normal`/`warn`/`degraded`

เปิด `PLAYER_BATTLE_CANARY_ENABLED=true` ให้ `PLAYER_BATTLE_CANARY_IDENTITIES` เป็น verified provider identity เพียงหนึ่งรายที่อยู่ใน `ALLOWED_IDENTITIES` และตั้ง `PLAYER_BATTLE_CANARY_START_AT`/`PLAYER_BATTLE_CANARY_END_AT` เป็น UTC ISO timestamp หน้าต่างไม่เกิน 72 ชั่วโมง โดยเวลาปัจจุบันอยู่ในช่วงนั้น ต้องใช้ provider subject จริง ไม่ใช้ชื่อแสดงผลหรือ Player ID หลังปิด scope ยังอ่าน receipt เดิมและถอนกำลังรอบที่เป็นเจ้าของได้

## ความผิดพลาดและการกู้คืน

การส่งต่อใช้ `redirect: manual` และปฏิเสธ redirect/Location ทุกชนิด ห้ามพา Cookie หรือ CSRF ไป URL อื่น ถ้า binding หาย, เกิดข้อผิดพลาด หรือเกิน 11 วินาที จะตอบ 503 โดยไม่ลองซ้ำและไม่กลับไป replay บน Worker ด้านหน้า

Timeout ไม่ได้ยืนยันว่า transaction ยังไม่ถูก commit ผู้เล่นต้องเก็บ idempotency key และลองรายการเดิมตาม journal เดิม Receipt ใน D1 เป็นตัวตัดสินว่ารายการสำเร็จแล้วหรือยัง การปิด public gate ยังอนุญาตกู้ receipt เดิมและถอนกำลังตามเงื่อนไขเดิม

Public replay มีเงื่อนไข D1 ใน atomic batch: configuration revision, maintenance, battle gate, budget level และ ranking gate ที่ใช้อนุญาตรายการต้องยังตรงกันหลัง replay ถ้าเปลี่ยน จะไม่เขียนรางวัล, snapshot, receipt หรืออันดับบางส่วน

Client ยอมให้ถอนกำลังหลัง error ที่ระบุชัดเจนเท่านั้น เช่น `BATTLE_RELEASE_CLOSED`, `BATTLE_RELEASE_CHANGED`, `BATTLE_BUDGET` และ `PLAYER_REPLAY_BUDGET` โดยคง key ของ checkpoint เดิมไว้ใต้ `recoveryOf` จนยืนยัน receipt หรือผลถอนกำลังที่เป็นเจ้าของ ถ้า checkpoint เดิมชนะการแข่งขันและจ่ายรางวัลไปแล้ว Client จะกู้ผลนั้น ไม่มีการทิ้ง journal เพราะ generic 429/503

## โควตาฟรีและขอบเขตเริ่มต้น

Public start/checkpoint จองโควตาใน D1 **ก่อน** คำนวณ: ทั้งระบบ 3,000 ครั้งต่อวัน UTC, บัญชีละ 1,500 ครั้งต่อวันและ 90 ครั้งต่อนาที การคำนวณที่ payload ไม่ผ่านกินโควตาด้วย ส่วน receipt ที่เคย commit แล้วไม่คำนวณซ้ำและไม่จองเพิ่ม มี commit cap แยกที่ 3,000 start/checkpoint และ 500 resume/abandon ต่อวัน; ก่อนเริ่มหรือ checkpoint ต้องมี transaction ของบัญชีน้อยกว่า 65 รายการในหนึ่งนาทีด้วย

120 ticks ต่อ checkpoint เท่ากับสองวินาทีของเกมที่ 1× ดังนั้น 3,000 attempts ให้เพดานคร่าว ๆ ต่ำกว่า 100 นาทีที่ 1× รวมทั้งระบบต่อวัน (หรือต่ำกว่า 50 นาทีที่ 2×) เพราะ start และ failed attempts ก็กินโควตา ผู้เล่นเดียวมีเพดานครึ่งหนึ่ง ค่านี้เหมาะกับการเริ่มใช้กลุ่มเล็ก ไม่ใช่คำรับรองจำนวนผู้เล่นพร้อมกันหรือรองรับการเล่นต่อเนื่องไม่จำกัด

ตัวอย่าง workerd+D1 ในเครื่องที่เดินผ่าน HTTP และ DO ครบ: สองเวฟแรกมี mutation สูงสุด 29 writes/คำขอ; checkpoint ที่มี 512 receipts และทำ pruning ใช้ 50 reads/20 writes รายการเหล่านี้ไม่รวม login, คำสั่งจัดป้อม, GET, Cron, admin หรือฐานข้อมูลอื่น การคูณ 3,000×29 ได้ 87,000 writes เป็นเพียงการประมาณจากตัวอย่าง ไม่ใช่ upper bound ของทุกสถานการณ์ ต้องดู D1 Row Metrics รวมทั้งบัญชีและลดเป็น `budgetLevel=reserve` ก่อน headroom หมด

Cloudflare Free ให้ D1 5 ล้าน rows read/100,000 rows written ต่อวันและเก็บรวม 5 GB; เกิน quota แล้ว query จะ error ไม่ได้ย้ายไปแผนจ่ายเงินอัตโนมัติ SQLite DO Free มี CPU ต่อคำขอ 30 วินาที, 100,000 requests/วัน และ 13,000 GB-s/วัน แต่ Worker ด้านหน้ายังมี CPU budget 10 ms งานต่อสู้หนักจึงต้องอยู่ใน DO นี้ ดู [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) และ [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) ตรวจข้อมูลวันที่ 12 ธันวาคม 2026

## หลักฐานและขั้นตอนทดสอบจริง

`tests/player-battle-service.test.js` ใช้ workerd, คลาส DO จริง, binding ภายใน และ D1 ในเครื่อง ทดสอบจบเวฟจริง, lost response, concurrent duplicate, auth/CSRF, การเปลี่ยน account, การเพิกถอนระหว่าง replay, binding หาย, timeout และการแยกงานออกจาก front โดยตรวจว่า front ไม่มี D1 reads/writes ส่วน DO มีข้อมูลการทำงานจริง

`tests/public-battle-service.test.js` ใช้ entry ผ่าน HTTP และคลาส DO เดียวกันใน production mode ทดสอบ victory ของ campaign/challenge, จ่ายรางวัลครั้งเดียว, verified ranking, ไม่แสดง legacy/unverified หรือบัญชี suspended, ปิด gate/revoke session ระหว่าง reservation กับ commit, quota ที่กิน failed compute และกู้ abandon ได้ รวมทั้ง receipt pruning 512 รายการ

ผลในเครื่องไม่ใช่ตัวเลข CPU ของ Cloudflare หลัง deploy Staging ต้องวัด invocation ของ front และ `PlayerBattleService` แยกกัน (canary มี `PlayerReplayHelper` เพิ่ม) พร้อมตรวจ reward/receipt หลัง reconnect และ duplicate terminal request ใช้ artifact และ kernel/content รุ่นเดียวกันกับที่จะเปิดจริง Service ส่ง structured log `kind=player_battle_service_v1` พร้อม route/status/latency/rows read/rows written เท่านั้น ไม่มี cookie, token, body หรือ provider identity และ log failure ไม่เปลี่ยนผล transaction ที่ commit แล้ว
