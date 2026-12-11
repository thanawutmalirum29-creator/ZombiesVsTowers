# การตรวจและแยกกติกาเศรษฐกิจสำหรับระบบออนไลน์

อ้างอิงโค้ด `main` ที่ commit `a2f626ff93dfd5ce282b8a0a51764d45c6894ed4` ก่อนเริ่มงาน และไฟล์กติกาใน repository นี้

## สิ่งที่พบก่อนย้าย

เอกสาร `SERVER_ARCHITECTURE.md` เดิมอธิบาย Express/PostgreSQL/PIN และมีข้อความเกินจริงเรื่องป้องกันโกง แต่โค้ดที่เปิดใช้งานจริงเป็นระบบบันทึกในเครื่อง ไม่มี backend ดังกล่าวแล้ว จึงไม่ควรนำ backend เก่ากลับมาแทนกติกาปัจจุบันโดยตรง

โค้ดปัจจุบัน **ปิดกาชาและการซื้อป้อมโดยตรงไว้แล้ว** ทั้ง `rollGacha`, `recruitTower` และ `exchangeTower` ปฏิเสธคำขอ การได้ป้อมใช้พิมพ์เขียวกับเพชรตาม `scr/data/blueprints.js` รวมถึงเสบียงตามด่าน การย้ายออนไลน์คงกฎนี้ไว้ ไม่เปิดกาชารุ่นเก่ากลับมา

สกินป้อม สกินซอมบี้ และธีมสนามที่มีใน catalog ปัจจุบันยังใช้ฟรีทั้งหมด ป้อม normal มี obsidian เพิ่มจาก default/Songkran ห้ามทำให้ของฟรีเดิมกลายเป็นสินค้าที่ต้องซื้อโดยไม่ออกนโยบายใหม่อย่างชัดเจน

## กติกาที่ใช้ร่วมกัน

| ระบบ | กติกาที่รักษาไว้ | แหล่งข้อมูลหลัก |
| --- | --- | --- |
| บัญชีเริ่มต้น | 100 เหรียญ, 3 เพชร, normal 3 ตัว, เวฟ 1 | `scr/systems/gameService.js` |
| เหรียญต่อศัตรู | สูตรฐานตามเวฟ × ความอันตราย × ความแปรปรวน × Prestige ตามเดิม | `scr/systems/lootEconomy.js` |
| EXP | คำนวณจากเหรียญที่ได้ บอสมีตัวคูณ 1.5; เลเวลแรกใช้ 35 EXP จากนั้นเลเวล × 100 | `scr/systems/waveScaling.js`, `scr/data/waveConfig.js` |
| พิมพ์เขียว | สุ่มชนิดที่มีสิทธิ์ดรอปตามศัตรู/เวฟ ด้วยเปอร์เซ็นต์สัมบูรณ์ชุดเดิม | `scr/data/blueprints.js` |
| สร้างป้อม | หักพิมพ์เขียวเฉพาะชนิดและเพชรตามสูตร ตรวจด่านปลดล็อก | `scr/systems/gameService.js`, `scr/data/blueprints.js` |
| อัปเกรด/วิจัย | ใช้ราคาอัปเกรดเดิม วิจัยเริ่มเมื่อ bestWave ถึง 101 เพิ่มขั้นทุก 25 ด่าน | `scr/data/towerUpgrades.js` |
| อีโว | ใช้จำนวนฐานตาม EVOLVE_TREE; โดยทั่วไป 3 ตัว, diamond_cannon 2 ตัว | `scr/data/evolveTree.js` |
| โมดูล | สร้าง 10 ชิ้นส่วน ย่อย 2 ชิ้นส่วน บอสครั้งแรก 3 / ซ้ำ 2 | `scr/data/modules.js` |
| ทีม | ทีม 1–3 ฟรี; ทีม 4 ราคา 40 เพชร; ทีม 5 ราคา 100 เพชร ต้องปลดตามลำดับ | `scr/systems/savedTeams.js` |
| คืนป้อม | คืนเหรียญลงทุนและเครดิตอัปเกรดแยกกัน พร้อมคืนโมดูล | `scr/systems/gameService.js` |
| รายวัน | รางวัลเหรียญ 50/80/120/160/220/300/500 และเพชรวันละ 1 วนรอบ 7 วัน | `scr/data/dailyRewards.js` |
| เควสรายวัน | เลือกชุดจาก Player ID + วัน UTC; ออนไลน์ใช้ ID ถาวรของบัญชี | `scr/data/dailyQuests.js` |
| Prestige | ถึงเวฟ 100 ในรอบปัจจุบัน เพิ่มตัวคูณเหรียญครั้งละ 5%; คืนป้อม/โมดูลและเก็บสิทธิ์ทีม | `scr/systems/gameService.js` |
| Challenge | กติกา One Tower/No Upgrade/Speedrun, เหรียญชั่วคราวและรางวัลกลับแคมเปญแยกกัน | `scr/data/challenges.js`, `scr/systems/gameService.js` |

ตารางนี้เป็นแผนที่ไปยังสูตรจริง ไม่ใช่สำเนา config อีกชุด การเปลี่ยนสมดุลครั้งต่อไปต้องแก้แหล่งข้อมูลหลักและใช้ migration เมื่อจำเป็น

## โครงสร้างหลังแยก

- `scr/systems/gameService.js`: factory ของกฎเกม แต่ละ instance มี campaign, challenge, encounter, นาฬิกา และแหล่งสุ่มของตัวเอง
- `scr/systems/api.js`: adapter สำหรับผู้เรียกฝั่งเกม โดยโหมดเดิมยังใช้ transaction และ save keys เดิม
- `scr/data/cosmeticsCatalog.js`: catalog ล้วนที่ backend และ renderer ใช้ร่วมกัน ไม่ต้องโหลด Canvas หรือรูปภาพบน Worker
- `scr/systems/balanceSave.js` และ `gachaSave.js`: รับ storage ที่ส่งเข้ามาได้ โดยโหมดเดิมยังสำรองเซฟด้วยชื่อเดิม

ตัวอย่างใช้จาก repository ฝั่งเซิร์ฟเวอร์:

```js
const service = createGameService({
  initialState: persistedState,
  playerId: authenticatedPlayerId,
  authoritative: true,
  now: () => serverTime,
  random: secureRandom,
  makeId: () => crypto.randomUUID(),
});
const result = await service.api[validatedCommand](...validatedArguments);
const next = service.exportState();
// Commit next + transaction log with revision compare-and-swap atomically.
```

`initialState` ต้องมาจากฐานข้อมูลที่อ่านภายใต้บัญชีที่ตรวจสอบแล้วเท่านั้น **ห้ามรับ JSON จาก client แล้วส่งเข้า factory เพื่อเขียนทับเซฟออนไลน์** การแยก instance ไม่แทนที่ authentication, authorization, idempotency หรือ transaction ของฐานข้อมูล

`api.killZombie`, `api.completeWave`, `api.failWave` และ `api.heartbeat` ใน service เป็นกลไกภายในที่ verifier อาจใช้ได้ ไม่ใช่ public endpoints ที่ client มีสิทธิ์กำหนดผลการเล่นเอง การมี seed หรือ encounter ID ไม่ได้พิสูจน์ว่าฆ่าศัตรูหรือผ่านเวฟได้จริง

ใน `authoritative: true`:

- ปฏิเสธการ restore เซฟเก่าและคำสั่ง `getState({ restartWave: true })`; การกู้คืนออนไลน์ต้องผ่าน lifecycle ของ battle/session
- ไม่รับ health/cooldown/สถานะป้อมที่ client ส่งมากับการสลับทีม
- ใช้ Player ID ที่ได้รับจาก authentication และวันจากนาฬิกาเซิร์ฟเวอร์
- ส่ง `exportState()` เป็นสำเนาที่แยกจาก instance เพื่อไม่ให้ผู้เรียกแก้ state ผ่าน reference โดยไม่ตั้งใจ

## หลักฐานทดสอบ

ก่อนแก้: unit tests เดิม 155 ข้อ, consistency check, survival regression, build และ Wrangler dry-run ผ่านทั้งหมดตาม baseline ที่บันทึกไว้ในงานนี้

หลังแยก: `npm test` ชุดเดิมผ่าน โดยยังคงผล survival regression รวมการทดสอบความเร็ว 1×/2× เพิ่ม `tests/game-service.test.js` อีก 6 กรณี:

1. สองบัญชีทำงานพร้อมกันโดยไม่ปะปน storage, Player ID, วันรายวัน, เควส หรือผลสุ่ม
2. บันทึกและสร้าง instance ใหม่ระหว่าง Challenge แล้วคงความคืบหน้าและการใช้สิทธิ์ loot
3. ปฏิเสธ restore/restart ที่ไม่ถูกวิธี และไม่รับ HP จาก client
4. แยก backup migration และป้องกัน reference ของ exported state แก้ข้อมูล instance เดิม
5. รับรางวัลรายวันใหม่เมื่อวัน UTC ของเซิร์ฟเวอร์เปลี่ยน พร้อมปฏิเสธรับซ้ำ
6. รักษาราคาทีม การย้ายโมดูล ความถูกต้องของคลัง และการปฏิเสธกาชาที่เลิกใช้แล้ว

ผลเหล่านี้ยืนยันกฎเศรษฐกิจใน unit environment ไม่ใช่หลักฐานว่า Cloudflare Production หรือ battle verification ผ่านแล้ว ต้องผ่าน integration, concurrency และ verification gates ของระบบออนไลน์แยกต่างหาก
