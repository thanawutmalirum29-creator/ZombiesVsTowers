# สถานะการตรวจสอบการต่อสู้ออนไลน์

ตรวจสอบวันที่ 11 ธันวาคม 2026 จากโค้ดแคมเปญ Survival S2 ปัจจุบัน

## ข้อสรุปที่ใช้กับรุ่นนี้

**ยังไม่เปิดการเริ่มเวฟและการจ่ายรางวัลต่อสู้ออนไลน์ให้ผู้เล่นจริง** ตัวตรวจสอบใน `server/battle.js` ปิดไว้ในโค้ด การเปิด flag ใน Dashboard อย่างเดียวไม่สามารถเปลี่ยนผลการเล่นที่ยังตรวจสอบไม่ได้ให้เป็นรางวัลได้ ระบบบัญชีและคำสั่งเศรษฐกิจที่แยกทดสอบได้สามารถพัฒนาต่อใน Staging ได้ ส่วนเกม Local/Legacy ยังใช้การต่อสู้เดิม

มีต้นแบบจำลองจากคลาสจริงของเกมที่แบ่งประมวลผลเป็นช่วงและกู้สถานะจาก JSON ได้ ผลทดสอบในเครื่องช่วยยืนยันว่าแนวทางนี้มีทางพัฒนาต่อ แต่ยังไม่ผ่านเงื่อนไขการเปิดใช้งาน: ความตรงกันกับเบราว์เซอร์ทุกกรณี, replay คำสั่งผู้เล่น, การบันทึก checkpoint ที่เชื่อถือได้ และ CPU บน Cloudflare จริงยังไม่ยืนยัน

Battle ID, seed, hash, เวลาขั้นต่ำ และการตอบรับ checkpoint ช่วยจัดลำดับคำขอและป้องกันคำขอซ้ำ แต่ไม่มีสิ่งใดในรายการนี้พิสูจน์ว่าผู้เล่นฆ่าซอมบี้หรือผ่านเวฟได้ จึงไม่มีเส้นทางจ่ายเงิน เพชร EXP พิมพ์เขียว หรือรางวัลบางส่วนจากตัวเลขการฆ่าที่ Client ส่งมา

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
