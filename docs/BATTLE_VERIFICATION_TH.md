# สถานะการตรวจสอบการต่อสู้ออนไลน์

ตรวจสอบวันที่ 11 ธันวาคม 2026 จากโค้ดแคมเปญ Survival S2 ปัจจุบัน

## ข้อสรุปของ Online Alpha ที่กำลังพัฒนา

**ยังไม่เปิดการเริ่มเวฟและการจ่ายรางวัลต่อสู้ออนไลน์ให้ผู้เล่นจริง** ตัวแปร `BATTLE_VERIFICATION.available` ใน `server/battle.js` ยังเป็น `false` แม้ผู้ดูแลเปิด `BATTLES_ENABLED`, `LEADERBOARD_ENABLED` และสวิตช์ฐานข้อมูล ก็ไม่สามารถข้ามเงื่อนไขหลักฐานนี้ได้ Legacy ยังเล่นด้วยกติกาเดิมและเซฟเดิม

รุ่น Alpha มีโค้ด replay ที่ใช้คลาสต่อสู้จริงแล้ว รวมคำสั่งผู้เล่น, checkpoint, การกู้คืนข้ามอุปกรณ์, reward transaction และ client prediction แต่ **การมีโค้ดไม่เท่ากับผ่านการเปิดใช้งาน** ผล CPU ใน Node ยังมีกรณีเกินกรอบ 10 ms และยังต้องได้ผลจาก Cloudflare จริง รวมถึงทดสอบ parity เพิ่มเติมตามรายการท้ายหัวข้อนี้

Battle ID, seed, hash และเวลาไม่ถูกใช้เป็นหลักฐานให้รางวัลด้วยตัวเอง Client ส่งได้เฉพาะคำสั่ง focus/ยกเลิก focus, โหมดเล็งป้อม, ความเร็วที่บัญชีปลดล็อก และถอนกำลัง Server กู้ checkpoint ของตัวเองแล้วเดินเครื่องต่อสู้จริง จึงได้ kill order, HP, ความเสียหาย, ผลแพ้ชนะ และ active play time โดยไม่รับค่าพวกนี้จากผู้เล่น

### โค้ดที่เพิ่มใน Alpha

| ส่วน | หน้าที่และขอบเขตความเชื่อถือ |
|---|---|
| `scripts/build-battle-kernel.mjs` และ entry/bridge | Bundle คลาส Tower, Zombie, projectiles, survival, elemental, wave roster และกติกาเดิมเข้าฟังก์ชันแยก state/RNG; ไม่มี runtime eval และไม่แก้ global clock/RNG |
| `scr/shared/battleKernel.generated.js` | Browser และ Worker ใช้ไฟล์เครื่องเดียวกัน; hash ครอบคลุม combat source, attack manifest และ generator; สร้างใหม่ก่อนเซ็น content manifest |
| `server/battle.js` | สร้างทีม/roster จากบัญชีใน D1, ออก seed, replay สูงสุด 120 ticks ต่อคำขอ, ตรวจลำดับ/epoch/เวลา, เรียก economy เดิม |
| `server/battleRepository.js` | บันทึก account + checkpoint + transaction + analytics + verified ranking ใน D1 batch เดียว โดยตรวจ session และ CAS ภายใน SQL |
| `server/battleRoutes.js` | Route เริ่มเวฟ, checkpoint, resume, abandon, challenge และกระดานอันดับ; ไม่มี route อัปโหลดเซฟหรือผลชนะ |
| `scr/services/onlineBattleClient.js` | เก็บเฉพาะคำสั่งค้างยืนยันใน journal แยกต่อ player ID; ส่งซ้ำด้วย key/revision/body เดิมหลัง response loss |
| `scr/services/onlineBattleRuntime.js` | ใช้ kernel เดียวกับ Server, ส่งคำสั่งเป็นช่วง, วาดด้วย renderer เดิมผ่านสำเนา graph; visual RNG/UI ไม่เปลี่ยน state ใน kernel |
| `server/battleVerification.js` | เครื่องมือ staging ของ admin ที่มาจาก qualified identity ปัจจุบันเท่านั้น; ใช้ fixture ตายตัวและตาราง `battle_verification_runs` แยกจากบัญชีจริง |

RNG ของ loot ไม่เผยใน response และแยกจาก combat seed การให้ EXP, เงิน, blueprint, milestone, modules, supplies, prestige multiplier และรางวัล Challenge ยังคงเรียกสูตรเดิมผ่าน `createGameService` ตัวช่วย `applyVerifiedBattleProgress` อยู่บน service object ภายใน ไม่มีใน public command allowlist

การเปลี่ยนบัญชีและ Legacy ยังแยกกัน ไม่มีการนำชื่อ เงิน หรือ inventory จาก localStorage มาเพิ่มให้บัญชีออนไลน์ ระหว่างมี active battle คำสั่งเศรษฐกิจใหม่ถูกปฏิเสธทั้งใน application guard และ SQL commit eligibility; receipt ของคำสั่งที่เคยสำเร็จยังอ่านคืนได้

### หลักฐานและข้อจำกัดของชุดทดสอบใหม่

คำสั่งที่ทำซ้ำได้:

```sh
node scripts/build-battle-kernel.mjs
node --test tests/authoritative-battle.test.js tests/online-battle-client.test.js
node devtools/authoritative-battle-benchmark.mjs docs/validation/authoritative-battle-local-cpu.json
```

ชุดทดสอบใหม่ตรวจทุก tower type แบบสลับ instance/JSON restore, replay input, active-play deadline รวม 2x, economy batch เทียบกับ kill/heartbeat เดิม, starter wave ที่เครื่องจำลองผ่านจริง, concurrent service isolation, real D1 idempotency/ownership/recovery, client response loss และการแยก Legacy bytes ชุด browser อยู่ใน `tests/authoritative-battle.spec.js` และใช้ authenticated fixture เฉพาะใน test; ไม่ได้เพิ่ม bypass เข้า Worker จริง การทดสอบ account provider/content signature มีชุดแยกต่างหาก

ผลตรวจล่าสุดใน worktree Alpha: **13/13 Node tests ใหม่ผ่าน** รวม transaction rollback, session ถูกเพิกถอนระหว่าง commit, pruning ที่ 512 receipts, per-admin cap เมื่อเริ่มพร้อมกัน และการเปลี่ยนบัญชีระหว่างคำสั่งค้าง ส่วน **2/2 browser tests ผ่าน** บน Chromium desktop และ viewport มือถือ (16.5 และ 15.6 วินาที) ตรวจภาพเกมจริง, เปลี่ยนโหมดเล็งผ่าน UI, checkpoint response loss/retry และ Legacy bytes ไม่เปลี่ยน ชุด browser นี้จำลองเฉพาะ bootstrap/provider boundary เพื่อแยกทดสอบ combat; ไม่ใช่ผล Google/GitHub จริงหรือ Cloudflare production

หลักฐานนี้ยัง **ไม่ครอบคลุมทุกชุดผสม** ของ tower/module/research/skin/condition/challenge และยังไม่พิสูจน์ WebKit/Safari หรือ browser ทุกเวอร์ชัน การใช้คลาสและสูตรเดียวกันลดความเสี่ยง แต่ไม่ทดแทน golden fixtures ของทุกกลไก รวมถึง simultaneous last enemy/last tower, brute poison, reconstruction, rewind, firewall, projectile overshoot และ timed settlement

### ผล CPU ของ implementation ใหม่ในเครื่อง

ข้อมูลดิบ: [authoritative-battle-local-cpu.json](validation/authoritative-battle-local-cpu.json)

การวัดใช้ `process.cpuUsage()` ของ Node v24.24.0 รวม replay, economy และการ serialize ผล ไม่รวม HTTP/auth/D1 และ **ไม่ใช่ CPU ที่ Cloudflare คิดจริง** แต่ละ scenario อุ่นเครื่องหนึ่งรอบแล้วเก็บอีกสองรอบ ทีมใช้เลเวลสูงสุดที่มีใน catalog ไม่มี upper-stat envelope เพิ่มพลัง สถานการณ์ทั้งหกจบด้วยการจำลองจริง

| Scenario | P99 ที่ 30 ticks (ms) | P99 ที่ 60 ticks (ms) | P99 ที่ 120 ticks (ms) |
|---|---:|---:|---:|
| Starter wave 1 | 6.183 | 3.261 | 2.674 |
| Mixed wave 50 | 12.426 | 4.656 | 6.699 |
| Mixed wave 140 | 11.097 | 9.722 | 21.613 |
| Mixed wave 1010 | 17.424 | 20.386 | 18.158 |
| Elemental wave 140 | 7.317 | 8.402 | 11.517 |
| Speedrun level 20 | 3.005 | 3.145 | 7.460 |

JSON ที่ persist ในการวัดมีขนาดสูงสุดประมาณ 15–78 KB ตาม scenario ความผันผวนของ JIT/GC และเครื่องทำให้ลดจำนวน ticks แล้ว P99 ไม่จำเป็นต้องลดตามสัดส่วน ผลนี้ยังไม่พอสำหรับการเปิดเล่นบน Workers Free

### เครื่องมือวัด Staging ของเจ้าของ

ต้องใช้ `ENVIRONMENT=staging` และ `auth.isAdmin === true` ซึ่งสร้างจาก qualified identity ใน environment ปัจจุบัน ไม่ใช้คอลัมน์ role เก่าในฐานข้อมูล ผู้เล่นทั่วไปและ Production ได้ 404 ไม่มีช่องรับ seed, ทีม, HP, kills, rewards หรือผลที่ Client อ้าง

- `GET /api/admin/battle-verification` แสดง scenario ที่ตายตัวและขอบเขตเครื่องมือ
- `POST /api/admin/battle-verification/start` รับ `{scenario,idempotencyKey}`
- `POST /api/admin/battle-verification/step` รับ `{runId,sequence,ticks,idempotencyKey}` โดย ticks เป็น 30, 60 หรือ 120

เครื่องมือนี้จำกัด 500 คำขอต่อวันและไม่เกิน 12 รอบต่อ admin ต่อวัน เก็บ record 24 ชั่วโมง การ retry ของ step ล่าสุดใช้ key/body เดิม ข้อมูลอยู่ในตารางทดสอบแยก ไม่มี transaction ที่เพิ่มเงินบัญชีจริง ไม่มีอันดับหรือเศรษฐกิจจริงเปลี่ยน

`measurements.wallMs` คือเวลาที่ผ่านไปใน Worker และ `cpuMs` จงใจเป็น `null` ต้องจับคู่กับ CPU ของ invocation ที่ Cloudflare รายงาน ค่า `rowsRead`/`rowsWritten` เป็น D1 meta จริงของ **ตารางเครื่องมือวัด** ไม่ใช่ค่าเต็มของ reward transaction ของผู้เล่น จึงต้องวัดทั้งสองส่วนแยกกันก่อนสรุปค่าใช้จ่าย

### โควตาและเงื่อนไขเปิดจริง

ค่าปัจจุบันจำกัด checkpoint/การเปลี่ยน battle รวม 5,000 ครั้งต่อวันทั้งเกม และ reserve recovery แยก 500 ครั้ง ไม่ใช่สัญญารองรับผู้เล่นจำนวนใด การส่ง 120 ticks เท่ากับประมาณหนึ่งคำขอต่อสองวินาทีที่ 1x หรือหนึ่งวินาทีที่ 2x; ไม่มี per-kill request และไม่มี heartbeat ที่เพิ่มเงิน การพัก/ซ่อนหน้าจอไม่จำลองต่อและไม่กินเวลาภารกิจ

ต้องตรวจ actual indexed D1 writes, analytics/auth/cleanup overhead, storage retention และ peak concurrency ด้วย โดยถ้าใช้ chunk 30/60 ticks ต้องปรับทั้ง request budget และ per-player rate limit ให้สอดคล้องก่อนเปิด ไม่ใช่เปลี่ยน ticks อย่างเดียว

ใน real local D1 ของ regression หลังเพิ่ม index สำหรับ transaction FK วัดได้: start 20 writes, checkpoint ปกติ 13, checkpoint ที่ prune receipt เก่า 14, resume 15, terminal checkpoint พร้อม ranking 15 และ duplicate receipt 0 writes จำนวน read ของ action ใน fixture อยู่ประมาณ 17–31 rows ตัวเลขนี้เป็น metadata ของ D1 emulator; ต้องวัด Cloudflare จริงอีกครั้ง โดย 5,000 checkpoints ที่ระดับ 14 writes ก็ใช้ประมาณ 70,000 writes ก่อนบวก login/คำสั่งอื่น/recovery/cleanup แล้ว

Receipt จำกัด 512 รายการต่อบัญชีด้วยเงื่อนไข revision ใน batch เดียว; key ที่เก่ากว่าขอบเขตนี้ไม่สามารถชำระซ้ำได้เพราะยังส่ง expectedRevision เก่า Ranking เก็บ identifier และ compact proof ของผลที่ Server ตรวจแล้วในตัว record จึงไม่หายเมื่อ cleanup ลบ snapshot ต่อสู้ขนาดใหญ่

เงื่อนไขที่ยังไม่ผ่านสำหรับเปิด public battle:

1. หลักฐาน browser/Worker replay parity ที่ครอบคลุมกติกา/skin/module/condition/challenge ตามเกมจริงและใช้ content รุ่นเดียวกัน
2. ผล Cloudflare staging CPU, D1 และ error rate รวม cold/warm/late-wave/2x ที่อยู่ในงบจริง; ไม่ใช้ตัวเลข Node แทน
3. Adversarial และ concurrency tests ครอบคลุม loss/retreat/timeout, duplicate terminal settlement, revoked sessions, cross-device CAS และการเปลี่ยนบัญชี
4. การตรวจ migration/backup/rollback โดยเจ้าของ และการตั้งสวิตช์ทั้ง compiled evidence gate, environment และ DB settings โดยไม่ข้ามขั้น

ส่วนด้านล่างเก็บข้อค้นพบและหลักฐานต้นแบบก่อน Alpha ไว้เป็นประวัติ ไม่ใช่สถานะว่าโค้ด replay ใหม่ยังไม่มี

## สิ่งที่ตรวจพบในเกมเดิม

1. `gameLoop.js` ใช้ขั้นจำลองคงที่ 1/60 วินาที และความเร็ว 2x เพิ่มจำนวนขั้นโดยไม่เปลี่ยนขนาดขั้น เป็นจุดเริ่มที่เหมาะกับ replay
2. `Tower`, `Zombie`, กระสุน, poison, fire wall และ healer ใช้ field ที่นำเข้าจากโมดูลเดียวกัน และบางโมดูลมีคิวระดับโมดูล เช่น healer pulses ต้องแยก field และคิวระหว่างบัญชี
3. `Math.random()` ใช้ทั้ง spawn/crit/การสุ่มเป้าหมายและเอฟเฟกต์/ตัวเลขความเสียหาย/การวาด บนเบราว์เซอร์ จำนวนเฟรมหรือการเปิดเอฟเฟกต์ทำให้ลำดับสุ่มที่ไปถึงการต่อสู้เปลี่ยน การให้ seed โดยไม่แยก RNG ยังไม่ทำให้ replay ตรงกัน
4. `towerPort()` อาศัยว่า atlas โหลดสำเร็จแล้วหรือยัง ตำแหน่งปากกระบอกมีผลต่อการเดินทางของกระสุน ต้องกำหนด geometry ของการต่อสู้ให้แน่นอนแยกจากความพร้อมของภาพ
5. จังหวะโจมตีซอมบี้อาศัย animation manifest และมี skin-specific sockets ตัวตรวจสอบต้องใช้ manifest รุ่นเดียวกับเกมและไม่ตัดส่วนนี้ทิ้งโดยถือว่าเป็นเพียงภาพ
6. field มีวงอ้างอิง เช่น `tower.slot.towerRef`, เป้าหมายของกระสุน และเป้าหมายของป้อม `JSON.stringify(field)` ตรง ๆ ใช้ไม่ได้ ต้องมี serializer ที่เก็บชนิด entity และ reference อย่างถูกต้อง
7. `LightningBullet` เก็บ callback หาตำแหน่งปากกระบอกสำหรับวาด callback นี้ไม่ใช้ใน update/damage ต้นแบบจึงตัดออกจาก checkpoint ได้ แต่ยังไม่ควรตัด function อื่นโดยไม่มีการตรวจ
8. `killZombie()` เดิมให้รางวัลจาก group/ordinal ของเวฟ และ `completeWave()` เก็บตกทุกตัวที่ยังไม่ claim ได้ทันทีเมื่อเรียก ข้อมูลเหล่านี้ป้องกัน double claim ภายใน local row แต่ไม่ใช่หลักฐานการต่อสู้ จึงห้ามเปิดสองคำสั่งนี้เป็น API ออนไลน์โดยตรง
9. Challenge จ่ายรางวัลเมื่อผ่านแต่ละเลเวลและใช้เวลาที่สะสมใน heartbeat ของ Client การใช้เวลานี้เป็นหลักฐานคะแนนหรือ Speedrun ออนไลน์จะเปิดช่องโกง ต้องกำหนด clock ที่เซิร์ฟเวอร์ตรวจสอบและทดสอบ pause/speed/หลุดเกมแยกต่างหาก

## โค้ดที่เพิ่มจริง

### Lifecycle ที่ไม่จ่ายรางวัล

`server/battle.js` มีฟังก์ชันสร้าง record จาก snapshot ที่เซิร์ฟเวอร์ประกอบเอง, อ่านสถานะ, ย้าย ownership ไป session ใหม่, ยกเลิก, ตรวจลำดับ checkpoint และปฏิเสธผลการแข่งขันที่ยังตรวจสอบไม่ได้

- ผูก `battleId`, `playerId`, `ownerSessionId`, revision บัญชี, ruleset version และ ownership epoch
- Snapshot ตั้งต้นสูงสุด 128 KiB และเก็บ private hash เพื่อระบุเนื้อหา ไม่ใช่ proof ของผลการเล่น
- แต่ละ checkpoint มีไม่เกิน 120 ticks, 32 คำสั่ง และ 16 KiB; ยอมรับเฉพาะคำสั่ง focus, ยกเลิก focus, เป้าหมายป้อม, speed และ retreat
- ไม่รับ reward, wallet, HP, kill count หรือ JSON เซฟจาก Client
- ปฏิเสธลำดับขาด ลำดับถอยหลัง epoch เก่า คำสั่งผิดรูปแบบ และความเร็วที่ยังไม่มีสิทธิ์จาก snapshot
- คำขอซ้ำล่าสุดที่เนื้อหาตรงกันตอบรับซ้ำได้โดยไม่เพิ่ม revision แต่ยังคง `verified: false`
- ไม่เก็บ command history เพิ่มไม่จำกัด เก็บเพียง sequence/tick/hash ของ checkpoint ล่าสุดใน lifecycle record รุ่นนี้ เนื้อหาคำสั่งยังไม่ได้ถูกนำไป replay
- การย้ายอุปกรณ์เพิ่ม ownership epoch เพื่อไม่ให้เครื่องเดิมเขียนต่อ ผู้เรียกต้อง commit ด้วย compare-and-swap ในฐานข้อมูล
- อายุ 24 ชั่วโมงเป็นอายุ transport lease ไม่ใช่กติกาบังคับแพ้แคมเปญ เมื่อหมดอายุไม่รีเซ็ตบัญชีและไม่จ่ายรางวัลเอง

โมดูลนี้เป็น pure transition ไม่มี SQL และไม่มี callback จ่ายรางวัล ต้องบันทึกการเปลี่ยน ownership/revision ด้วย transaction ของ repository จึงจะป้องกัน race ระหว่างคำขอจริงได้ ชุดทดสอบ lifecycle ไม่ได้แทนที่การทดสอบ DB concurrency

`tests/online-battle.test.js` ทดสอบการผูกบัญชี, cross-account access, สลับอุปกรณ์, retry หลัง response หาย, checkpoint ซ้ำหรือปลอม, ขนาดคำขอ, version/expiry, speed entitlement และการปฏิเสธผลชนะ/แพ้/ถอนกำลัง/หมดเวลาของทั้งแคมเปญ ฝึก และ Challenge

### ต้นแบบแบ่งช่วงจาก Game Logic จริง

ต้นแบบอยู่ใน `devtools/online-kernel-entry.mjs` และ `devtools/online-kernel-build.mjs` ไม่ถูก import โดย Worker หรือเกมที่เผยแพร่

- esbuild รวมโมดูลการต่อสู้จริงเป็น factory ในขั้น build แต่ละ instance มี module state และ RNG ของตัวเอง
- โค้ดที่สร้างไม่มี runtime `eval`, `Function`, Node VM หรือการเปลี่ยน `globalThis.Math.random`
- ตัว adapter ตัด rendering, audio, UI และการบันทึกรางวัลออก แต่คง damage, targeting, projectiles, healer, status, poison, fire wall, spawn และ attack manifest
- กำหนดสนาม 400×775 ตามเกม และใช้ atlas geometry ที่แน่นอนในต้นแบบ
- Serializer เก็บ graph และชนิด entity ก่อนนำมา restore ใน factory ใหม่ รวม RNG state
- ทดลองทิ้ง instance ทุก checkpoint แล้วสร้างใหม่ และทดลอง reuse instance พร้อม restore จาก JSON ทุกครั้ง เพื่อแยกต้นทุนแบบ cold กับ warm

**ความตรงกันที่ทดสอบเป็นระหว่างต้นแบบเดียวกันเมื่อรันรวดเดียวกับเมื่อ restore** ยังไม่ใช่การพิสูจน์ว่าตรงกับเบราว์เซอร์เดิมที่มีเอฟเฟกต์และโหลดภาพจริง

## ผลวัดในเครื่อง

คำสั่งทำงานในเครื่องเท่านั้น ไม่อ่านบัญชีจริง ไม่เรียกฐานข้อมูล Production และไม่สร้างโฆษณาจริง:

```sh
node devtools/online-battle-benchmark.mjs docs/validation/online-battle-benchmark.json
BATTLE_BENCH_TICKS=60 BATTLE_BENCH_FACTORY=warm node devtools/online-battle-benchmark.mjs docs/validation/online-battle-benchmark-warm-60.json
```

ผลสองชุดใช้ 9 สถานการณ์ × 5 seeds ต่อสถานการณ์ รวม **90 การเปรียบเทียบ replay/restore ที่ผ่าน** และทดสอบการสลับรันสอง factory ที่ใช้ seed เดียวกันโดยแทรก RNG ภายนอก ผลยังตรงกัน

สถานการณ์ครอบคลุมผู้เริ่มต้นเวฟ 1, ทีมผสมเวฟ 50/140/300/1010, ทีมป้อมธาตุ+relay+healer และ roster ของ Challenge ทั้งสามแบบ กรณีทีมบนเพดานใช้ upper-stat envelope ตามเครื่องมือ survival เดิม การทดสอบ Challenge ชุดนี้ตรวจกลไก combat/roster; ยังไม่ตรวจคะแนน เวลา Speedrun หรือการจ่ายรางวัลจริง

| วิธีจำลอง checkpoint | จำนวนตัวอย่าง | CPU P50/P95/P99 (ms) | Wall time P50/P95/P99 (ms) | JSON P50 / สูงสุด |
|---|---:|---:|---:|---:|
| Factory ใหม่ + restore + 120 ticks + snapshot | 775 | 4.340 / 13.857 / 25.673 | 3.917 / 8.477 / 12.002 | 31,096 / 66,013 bytes |
| Factory เดิม + restore + 60 ticks + snapshot | 1,532 | 2.992 / 7.674 / 12.932 | 2.722 / 6.292 / 9.055 | 31,209 / 66,232 bytes |

ตัว factory ที่สร้างมีขนาด 152,425 bytes ก่อนบีบอัด ผล full replay ในชุด cold มี CPU median ประมาณ 23.9 ms สำหรับเวฟ 1, 29.2 ms สำหรับเวฟ 50, 71.4 ms สำหรับเวฟ 140, 93.7 ms สำหรับเวฟ 300 และ 150.2 ms สำหรับทีมธาตุเวฟ 140

ผลละเอียดอยู่ใน JSON สองไฟล์ด้านบน มีเวอร์ชัน Node เวลาเก็บผล percentile รายสถานการณ์และข้อยกเว้น การวัด `process.cpuUsage()` รวม CPU ของ process Node ไม่ใช่มาตรวัดของ Cloudflare ผลอาจเปลี่ยนตามเครื่อง/JIT/GC; ไม่สามารถใช้รับประกันจำนวนผู้เล่น Production ได้

เอกสาร [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) ระบุ Workers Free ที่ 10 ms CPU ต่อ HTTP request และ 100,000 requests ต่อวัน การแบ่งช่วงช่วยลด CPU ต่อคำขอ แต่ผล local warm P99 ยังเกิน 10 ms ก่อนรวม auth, JSON ของ API และ transaction logic จึงยังไม่มีหลักฐานเพียงพอให้เปิดตัวตรวจสอบบนแพ็กเกจฟรี

### จำนวนคำขอและข้อมูลที่ต้องเผื่อ

หนึ่ง checkpoint ที่ 60 ticks เท่ากับ 1 วินาทีของ simulation ถ้าเวฟใช้ 40 วินาที simulation จะมีประมาณ 40 checkpoint; 120 ticks จะเหลือประมาณ 20 checkpoint นี่เป็นการคำนวณจากขนาดช่วง ไม่ใช่ usage จริงของผู้เล่น การเปิด 2x ลดเวลาจริงของเวฟ แต่ยังมีจำนวนขั้นและ checkpoint เท่าเดิม

หากสมมติ 20 เวฟต่อผู้เล่นต่อวันและ 40 checkpoint ต่อเวฟ จะได้ 800 checkpoint requests ต่อวันต่อผู้เล่น ก่อนนับ login, state และร้านค้า ภายใต้ 100,000 requests/วัน ขีดจำกัดหยาบจาก battle requests เพียงอย่างเดียวคือ 125 ผู้เล่น โดยยังไม่มีพื้นที่สำรองและยังไม่รวม D1 จึงไม่ควรใช้ตัวเลขนี้เป็นขนาด Closed Beta ที่รับรองได้

แต่ละ checkpoint ควร overwrite trusted state ล่าสุด แล้วเก็บ audit แบบจำกัดอายุ ไม่ควรเก็บ snapshot 30–66 KB ทุกวินาทีตลอดไป [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) ระบุ 5 ล้าน rows read และ 100,000 rows written ต่อวันใน Free plan และการเขียน index เพิ่มต้นทุน ต้องวัด `meta.rows_read`/`meta.rows_written` จาก query จริง รวมการ cleanup ด้วย ก่อนคำนวณ DAU ที่รองรับ

## เกณฑ์ก่อนปลดล็อกการต่อสู้ออนไลน์

1. แยก RNG combat ออกจาก visual ในเส้นทางเบราว์เซอร์จริง โดยเปิดใช้เฉพาะ online ruleset รุ่นใหม่และรักษา Local/Legacy ให้เล่นเดิมได้
2. ทำให้ combat geometry ไม่ขึ้นกับการโหลดภาพหรือ FPS; pin attack manifest, skins, modules, research, target modes, team generation และกติกาทุกส่วนใน session
3. บันทึกคำสั่งด้วย fixed ticks แล้วตรวจสิทธิ์/ลำดับของทุกคำสั่งบนเซิร์ฟเวอร์ ไม่รับ HP/kills/เงินที่ Client คำนวณ
4. ขยาย serializer ที่มี version ให้ครอบคลุมทุกป้อม ทุกสถานะ ทุก projectile และ snapshot ที่ถูกตัดตอนตรงขอบ tick ทดสอบ browser↔server, 1x↔2x, pause/resume, เงื่อนไขแพ้, simultaneous last kill/last tower และ Challenge deadline
5. Persist trusted checkpoint + lease + revision + loot ledger ด้วย CAS/unique constraints การ replay ทั้งสองอุปกรณ์ต้องไม่จ่ายซ้ำ เมื่อฐานข้อมูลไม่ตอบต้อง retry ธุรกรรมเดิมโดยไม่สร้าง reward ใน local fallback
6. วัด CPU และปริมาณ D1 ใน Staging แบบจำกัดจำนวน หลังตั้งค่าบัญชีจริงแล้ว ถ้า P99 ไม่มีพื้นที่เหลือใน 10 ms ให้ลด allocation/ขนาด snapshot/จำนวน ticks และวัดใหม่ ห้ามอ้างว่าการหน่วงเวลา network เพิ่มงบ CPU
7. เปิด Closed Beta เฉพาะหลังผ่าน integrity และ performance gates เก็บยอดรางวัลจาก verified simulation เท่านั้น การซื้อทรัพยากรด้วยเงินจริงและอันดับแข่งขันยังปิดจนตรวจสอบครบ

การปิด gate ในรุ่นนี้รักษาความคงทนและความน่าเชื่อถือของบัญชี การพัฒนา kernel ต่อไม่ต้องล้างบัญชีหรือเปลี่ยน Player ID
