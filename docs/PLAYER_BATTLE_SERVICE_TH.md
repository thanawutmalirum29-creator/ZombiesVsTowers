# บริการต่อสู้ภายใน Durable Object

รุ่นนี้ย้ายงานเส้นทางต่อสู้ทั้งคำขอออกจาก Worker ด้านหน้าไปยัง `PlayerBattleService` ซึ่งเป็น SQLite Durable Object ของเกมเดียวกัน เพื่อใช้ขอบเขต CPU ของ Durable Object สำหรับ auth, replay และธุรกรรม D1 การเปลี่ยนนี้ไม่เปิด public battle, leaderboard หรือสิทธิ์ canary ด้วยตัวเอง

## ขอบเขต

- Worker ด้านหน้ารับเฉพาะรายชื่อเส้นทาง `/api/battles/*` ที่ระบุชัดเจนและ `/api/leaderboard` ตรวจ method/origin และรูปแบบ session/player ก่อนส่งต่อ
- ใช้ binding ภายใน `PLAYER_BATTLE_SERVICE` เท่านั้น มี shard คงที่ไม่เกิน 32 ชื่อจาก hash ของ Player ID การเลือก shard ไม่ให้สิทธิ์บัญชี
- Durable Object เรียกแอปเดิมโดยปิดการส่งต่อซ้ำ แล้วตรวจ session ที่ยังไม่ถูกเพิกถอน, Player ID, CSRF, allowlist, release policy และ payload เดิมทั้งหมด
- D1 ยังคงเป็นแหล่งข้อมูลบัญชี, battle snapshot และ receipt เพียงแห่งเดียว ตัว Durable Object ไม่เขียนเซฟผู้เล่นอีกชุดหนึ่ง
- การคำนวณ canary ยังใช้ `PlayerReplayHelper` ภายในตามเดิม จึงยังมี helper invocation แยกอีกหนึ่งรายการ งาน auth/config/reservation/validation/commit ทั้งหมดอยู่ใน `PlayerBattleService`
- ไม่มี URL สาธารณะสำหรับ object ไม่มี admin endpoint และไม่เปิด API อื่นผ่าน binding นี้

## การตั้งค่าที่มากับ source

| สภาพแวดล้อม | เส้นทางบริการต่อสู้ | Public battle / leaderboard |
| --- | --- | --- |
| Production | `direct` ตามเดิม ยังไม่ผูก full-route DO | ปิด |
| Staging | `PLAYER_BATTLE_EXECUTION_MODE=durable-object`, `PLAYER_REPLAY_MODE=durable-object` | ปิด |
| Development | `direct` ตามเดิม | ปิด |

Staging มี migration `player-battle-service-v1` เพื่อเพิ่มคลาส SQLite ใหม่ โดยคง migration ของ `PlayerReplayHelper` และ D1 เดิมไว้ ไม่ลบฐานข้อมูลหรือ reset เซฟ ค่า canary ใน source ยังปิดและไม่มีรายชื่อ/หน้าต่างเวลา เจ้าของต้องใช้ขอบเขต Staging ที่ได้รับอนุญาตเพื่อทดสอบจริง

## ความผิดพลาดและการกู้คืน

การส่งต่อใช้ `redirect: manual` และปฏิเสธ redirect/Location ทุกชนิด ห้ามพา Cookie หรือ CSRF ไป URL อื่น ถ้า binding หาย, เกิดข้อผิดพลาด หรือเกิน 11 วินาที จะตอบ 503 โดยไม่ลองซ้ำและไม่กลับไป replay บน Worker ด้านหน้า

Timeout ไม่ได้ยืนยันว่า transaction ยังไม่ถูก commit ผู้เล่นต้องเก็บ idempotency key และลองรายการเดิมตาม journal เดิม Receipt ใน D1 เป็นตัวตัดสินว่ารายการสำเร็จแล้วหรือยัง การปิด public gate ยังอนุญาตกู้ receipt เดิมและถอนกำลังตามเงื่อนไขเดิม

Public replay ที่เปิดในอนาคตมีเงื่อนไข D1 เพิ่มใน atomic batch: configuration revision, maintenance, battle gate, budget level และ ranking gate ที่ใช้อนุญาตรายการต้องยังตรงกันหลัง replay ถ้าเปลี่ยน จะไม่เขียนรางวัล, snapshot, receipt หรืออันดับบางส่วน

## หลักฐานและขั้นตอนทดสอบจริง

`tests/player-battle-service.test.js` ใช้ workerd, คลาส DO จริง, binding ภายใน และ D1 ในเครื่อง ทดสอบจบเวฟจริง, lost response, concurrent duplicate, auth/CSRF, การเปลี่ยน account, การเพิกถอนระหว่าง replay, binding หาย, timeout และการแยกงานออกจาก front โดยตรวจว่า front ไม่มี D1 reads/writes ส่วน DO มีข้อมูลการทำงานจริง

ผลในเครื่องไม่ใช่ตัวเลข CPU ของ Cloudflare หลัง deploy Staging ต้องวัด invocation ของ front, `PlayerBattleService` และ `PlayerReplayHelper` แยกกัน พร้อมตรวจ reward/receipt หลัง reconnect และ duplicate terminal request ใช้ artifact และ kernel/content รุ่นเดียวกันกับที่จะเปิดจริง

ข้อกำหนดแพลตฟอร์มอ้างอิง: [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) และ [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) การมี execution path ใหม่ยังไม่ใช่ผลวัดความจุผู้เล่นจริง และไม่เปลี่ยน daily quota ของ D1/replay ที่มีอยู่
