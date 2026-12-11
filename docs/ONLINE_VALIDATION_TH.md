# หลักฐานการทดสอบระบบบัญชีออนไลน์

ตรวจสอบวันที่ 11 ธันวาคม 2026 สำหรับรุ่น `online-foundation-1`

## สถานะที่ยืนยันได้

ระบบบัญชีและคำสั่งเศรษฐกิจผ่านชุดทดสอบ API กับฐานข้อมูล D1 จำลองจริงในเครื่อง การทดสอบใช้ SQLite/workerd ของ Miniflare และ SQL migration ของโครงการ ไม่ใช้ Map แทนฐานข้อมูล ธุรกรรม การบังคับ foreign key และ unique constraint จึงถูกทดสอบผ่านฐานข้อมูลจริงในสภาพแวดล้อมนี้

**ผลเหล่านี้ยังไม่รับรองการต่อสู้ออนไลน์หรือจำนวนผู้เล่น Production** การเริ่มเวฟ รางวัลชนะ/แพ้/ถอนกำลัง อันดับแข่งขัน การซื้อด้วยเงินจริง และรางวัลโฆษณาออนไลน์ยังปิดอยู่ ตัวตรวจสอบการต่อสู้ยังไม่สามารถพิสูจน์ผลจากเบราว์เซอร์และผ่านงบ CPU จริงของ Workers Free ได้ ดู [รายงานการตรวจสอบการต่อสู้](BATTLE_VERIFICATION_TH.md)

ระบบ Google และ Turnstile ในชุดทดสอบใช้การส่ง HTTP ที่จำลองไว้เฉพาะใน test harness มีการสร้างคีย์ RSA 2048 บิตและเซ็น JWT แบบ RS256 จริงในหน่วยความจำ จากนั้นให้ verifier ของ Production ตรวจลายเซ็น ไม่มีตัวเลือกข้ามการยืนยันตัวตนใน Worker ที่นำขึ้นเว็บ ชุดทดสอบไม่ส่ง credential ไป Google หรือ Turnstile จริง และไม่มีโฆษณาหรือการคลิกโฆษณาจริง

## ชุดทดสอบ API และความถูกต้องของบัญชี

คำสั่งที่รัน:

```sh
node --test tests/online-server.test.js
```

ผลล่าสุด **39/39 tests ผ่าน** ประกอบด้วย 38 สถานการณ์และ parent test ใช้เวลาประมาณ 11.62 วินาทีบนเครื่องทดสอบ รันหลังเพิ่ม strict argument schemas และหยุดแก้ backend ก่อนชุด load สุดท้าย ชุด load เก็บ `sourceSha256` ของ backend, migration และ harness เพื่อระบุ source ที่ใช้วัด CI ยังต้องรันซ้ำกับ commit ที่จะ deploy

| เรื่องที่ตรวจ | หลักฐานที่ทดสอบ |
|---|---|
| บัญชีถาวร | Google `sub` เดิมกลับเข้าบัญชีเดิมจากอุปกรณ์ใหม่ เปลี่ยนชื่อไม่เปลี่ยน Player ID; email/name ที่มากับ token ไม่ใช่สิทธิ์บัญชี |
| Google ID token | RS256 ถูกต้อง และปฏิเสธ issuer, audience, nonce, expiry, iat, azp, algorithm, kid, jku และลายเซ็นผิด |
| การเข้าสู่ระบบ | nonce ใช้ได้ครั้งเดียวแม้เรียกพร้อมกัน หมดอายุใน 5 นาที; login cookie, CSRF และ Turnstile ขาดไม่ได้; nonce จำกัด 10 ครั้งต่อนาทีต่อ address key และไม่เก็บ IP ดิบ |
| Session | cookie Secure/HttpOnly/SameSite; เก็บ hash ของ token ใน DB; logout เฉพาะเครื่อง/logout ทุกเครื่อง/expiry; cap 5 sessions ยังรักษา session ใหม่เมื่อเวลาออก token เท่ากัน; ถอด beta allowlist แล้ว session เดิมใช้ต่อไม่ได้ |
| ข้ามบัญชีและ CSRF | Player ID ของคนอื่น, Origin อื่น, CSRF ผิด และ token หมดอายุอ่านหรือเขียนบัญชีไม่ได้ |
| ข้อมูลจาก Client | ปฏิเสธการส่งยอดเงิน/เซฟทั้งก้อน, prototype keys, payload เกินขนาด และ HP ของทีมจาก Client |
| คำสั่งซ้ำและหลายแท็บ | คำสั่งเดิมพร้อมกันได้ receipt เดียว; กู้ response ที่หายได้; key เดิมกับ intent ต่างกันถูกปฏิเสธ; คำสั่งต่างกันบน revision เดียวมีผู้ชนะเพียงหนึ่งรายการ |
| Race ระหว่างอ่าน receipt กับ state | บังคับให้รายการเหมือนกัน commit ในช่องว่างนี้แล้วเรียกซ้ำได้ transaction เดิม ไม่ตอบ conflict ทั้งที่รายการเดิมสำเร็จแล้ว |
| เศรษฐกิจเดิม | daily reward ใช้วันของเซิร์ฟเวอร์และรับครั้งเดียว; ทีม 4/5 เสียเพชรตามเดิม; ย้ายทีม/ป้อม/โมดูลไม่เพิ่มของ; craft พร้อมกันไม่จ่ายซ้ำ; gacha ที่เลิกใช้ยังถูกปิด |
| การต่อสู้ปลอม | start/kill/complete/fail/heartbeat/Challenge รวม checkpoint/recover ปลอมไม่จ่ายรางวัล; leaderboard และเงินจริงยังถูกปิด |
| โฆษณา | TEST จำกัด 3 claims ต่อวันต่อบัญชี, retry ไม่กินครั้งเพิ่ม, วันใหม่เริ่ม quota ใหม่; callback ปลอมไม่เพิ่มเงิน/เพชร/ของ; OFF/no fill ไม่สร้าง claim; Production ไม่สร้าง TEST claim |
| ผู้ดูแล | ผู้เล่นทั่วไปเข้าหน้า/API ผู้ดูแลไม่ได้; การตั้งค่าต้องยืนยันและมี audit; การเอา `sub` ออกจาก allowlist ทำให้ role ใน DB อย่างเดียวใช้สิทธิ์ไม่ได้; search ที่เกินขีดจำกัด LIKE ของ D1 ถูกปฏิเสธเป็น input error |
| หยุดระบบ/โควตา | maintenance ปิดรายการใหม่แต่กู้ receipt เดิมและ export ได้; ปิดรับสมัครใน DB และ budget policy หยุดบัญชีใหม่; cap บัญชีและ signup 100/วันไม่ขัดการกลับเข้าบัญชีเดิม; การลบบัญชีไม่คืน signup quota; nonce 2,000/วันบังคับด้วย indexed counter; DB ขัดข้องไม่สร้าง local fallback หรือเปิดเผย SQL/token |
| Atomic commit | constraint ล้มกลาง D1 batch ทำให้เงิน ของ และ receipt rollback ทั้งชุด; session ที่ถูก revoke ก่อนเขียนไม่จ่าย daily reward, analytics, ad claim, เปลี่ยนค่าผู้ดูแล, ระงับผู้อื่น หรือลบบัญชี |
| ประวัติจำกัดขนาด | commit ใหม่ตัด receipt เกิน 512 รายการต่อบัญชี; key เก่าที่ถูกตัดแล้วพร้อม revision เก่าไม่ทำให้รับเงินซ้ำ |
| สถิติ | client events แยก trust เป็น client-reported, ไม่มีผลเศรษฐกิจ, จำกัดความถี่; คำสั่งเกมไม่ทำให้ client batch ถูกเลื่อนออกไปตลอดเวลา |
| Migration/ข้อมูล | schema version ที่ไม่รองรับไม่เขียนทับข้อมูล; additive migration ไม่ล้างบัญชี; DDL ที่ผิดใน batch rollback; export ไม่เปิดเผย session secret |
| Export/restore/delete | ย้ายข้อมูลบัญชี 4 ตารางไป D1 local อีกฐานแล้ว ID/state/revision/history ตรงกัน; ลบบัญชีต้องยืนยัน ID และไม่ลบบัญชีอื่น |

การ restore นี้ครอบคลุม `players`, `auth_identities`, `player_state`, `transactions` ของบัญชีทดสอบในฐานใหม่ ยังไม่ใช่การทดสอบ Cloudflare Time Travel หรือ full database restore บนบัญชีเจ้าของ และไม่ให้สิทธิ์ผู้เล่นนำไฟล์ export มาอัปโหลดทับยอดออนไลน์

## วิธีทดสอบจำนวนผู้เล่นจำลอง

```sh
node devtools/online-load.mjs docs/validation/online-load.json
```

เครื่องมือเปิด D1 local ใหม่สำหรับแต่ละจำนวน 10, 50, 100, 500 และ 1,000 บัญชี ทำงานพร้อมกันไม่เกิน 10 บัญชี แต่ละบัญชีทำ **7 คำขอ** ตามลำดับ: ตรวจ session เดิม, อ่าน state, รับ daily reward, วางป้อม normal, อัปเกรดป้อม, เปลี่ยนชื่อทีม และอ่าน state อีกครั้ง รวม 4 คำสั่งเขียนสถานะ

บัญชีและ session สำหรับ load ถูกเตรียมโดย fixture ก่อนเริ่มจับเวลา จึงไม่รวมการสมัคร, Google/Turnstile, RSA login, การต่อสู้, admin, cleanup, client analytics หรือการใช้งานทั้งวัน การเข้าช่วงสั้นถูกอัดเป็น burst ในเครื่อง ไม่ใช่ผู้เล่น 1,000 คนต่อสู้พร้อมกัน ไม่มี URL ภายนอกให้ส่ง load และไม่มี remote D1 binding

จำนวน 1,000 บัญชีใน fixture ไม่ใช่การเปิดรับสมัคร 1,000 บัญชีจริง ค่าเริ่มต้น `MAX_PLAYERS` เป็น 250 และจำกัดการสมัครปกติ 100 บัญชีต่อวันตาม UTC; ตัวเลขเหล่านี้เป็นมาตรการจำกัดการใช้งาน ไม่ใช่ขนาดผู้เล่นที่ผ่านการรับรองความจุ

วัดจำนวนแถวจาก `meta.rows_read` และ `meta.rows_written` ที่ Repository ได้จาก D1 emulator ของคำขอจริง รวมการเขียน index ที่ emulator รายงาน ขนาดฐานใช้ `meta.size_after` ไม่ใช้จำนวนตัวอักษรเซฟแทนขนาด DB

<!-- LOAD_RESULTS -->

ผลครบทั้งห้าขนาด: **11,620 คำขอหลัก, 0 errors** เก็บผลวันที่ 11 ธันวาคม 2026 เวลา 18:05 น. ประเทศไทย ด้วย Node `v24.24.0` ตรวจ SHA256 หลังจบรันแล้วตรงกับ source ที่จับไว้ก่อนเริ่มทุกไฟล์ในรายงาน

| บัญชีจำลอง | คำขอ | Handler wall P50 / P95 / P99 (ms) | Rows read/บัญชี | Rows written/บัญชี | DB หลังจบ (MiB) | Errors |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 70 | 540.72 / 784.26 / 784.98 | 87.700 | 42 | 0.273 | 0 |
| 50 | 350 | 529.47 / 631.88 / 781.36 | 87.940 | 42 | 0.469 | 0 |
| 100 | 700 | 430.41 / 744.61 / 823.90 | 87.940 | 42 | 0.770 | 0 |
| 500 | 3,500 | 421.17 / 636.79 / 737.55 | 87.964 | 42 | 2.730 | 0 |
| 1,000 | 7,000 | 398.03 / 567.89 / 646.92 | 87.982 | 42 | 5.207 | 0 |

ทุกบัญชีผ่านการตรวจ revision 4, daily streak 1, มีป้อมที่วางหนึ่งป้อมเลเวล 2 และ receipt 4 รายการ ฐาน 1,000 บัญชีมีขนาด 5,459,968 bytes รวม schema, state, ประวัติ 4 รายการต่อคนและ index; state JSON หลังลำดับนี้มีขนาด 1,902 bytes ทุกบัญชี ขนาดดังกล่าวเป็นบัญชีเริ่มต้นหลังคำสั่งสั้น ๆ ไม่ใช่ขนาดหลังเล่นหลายเดือน

Serial calibration แยกหลัง warm-up จำนวน 70 ช่วงคำขอ ได้ **Node process CPU P50/P95/P99 = 26.090 / 65.018 / 177.034 ms** เป็น CPU ของ process ที่รวม handler, harness และ Miniflare bridge โดยไม่รวม workerd/D1 process และ **ไม่ใช่ Workers CPU** ในชุดพร้อมกัน mean Node CPU/request อยู่ที่ 13.926–31.953 ms ซึ่งไม่ใช้รับรอง CPU ต่อ request บน Cloudflare เช่นกัน

<!-- /LOAD_RESULTS -->

หลักฐานดิบอยู่ใน [online-load.json](validation/online-load.json) มี percentile, ขนาด state/ฐานข้อมูล, จำนวนแถว, error count, integrity assertions และคำจำกัดความของการวัด

### อ่านค่า CPU และ latency อย่างไร

- Latency เป็น wall time ของ handler Node ที่รอการเรียก workerd/D1 local รวม bridge และการจัดคิว ไม่ใช่ network latency ของผู้เล่นที่ Cloudflare edge
- ในการรันพร้อมกัน CPU ของ Node ถูกวัดรวมทั้ง process ซึ่งรวม handler, ตัวสร้าง/อ่าน Request/Response ใน harness และ bridge ของ Miniflare จึงรายงาน total และ mean/request เท่านั้น การเอา `process.cpuUsage()` ของช่วงที่หลายคำขอซ้อนกันมาเรียงเป็น CPU percentile ต่อ request จะนับซ้ำและไม่ถูกต้อง
- มี calibration แยกที่ concurrency 1 หลัง warm-up เพื่อแสดง Node CPU P50/P95/P99 ของช่วงคำขอ 70 ครั้ง CPU ของ workerd/D1 process แยกยังไม่รวม และค่านี้ก็ไม่ใช่ CPU ของ Workers
- `cloudflareCpuMs.p50/p95/p99` และ `productionCapacity.supportedPlayers` ในรายงานเป็น `null` โดยเจตนา ต้องวัดบน Staging จริงก่อนระบุค่า
- เครื่องทดสอบเป็น workspace พัฒนาที่มีงานอื่นร่วมใช้เครื่อง ไม่ใช่ benchmark host ที่แยกทรัพยากร ผล wall time ใช้ตรวจ regression และทำความเข้าใจต้นทุน local ได้ แต่ไม่ควรนำไปเป็น SLA

### ขีดจำกัดจากโควตาที่คำนวณได้

เอกสาร [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) ระบุ Free 100,000 requests/วัน และ 10 ms CPU/HTTP request; [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) ระบุ Free 5,000,000 rows read/วัน และ 100,000 rows written/วัน โควตารายวันใช้เวลา UTC ต้องตรวจข้อกำหนดปัจจุบันอีกครั้งก่อนเปิดบริการ

คอลัมน์ `quotaArithmeticOnly` ใน JSON หารโควตาด้วยต้นทุนของการเข้าบัญชีช่วงสั้น 7 คำขอนี้เท่านั้น พร้อมคำนวณจุดใช้ 60% ของงบ จากค่ามากสุดที่วัดได้ 87.982 rows read และ 42 rows written ต่อการเข้าหนึ่งครั้ง ได้เพดานจาก requests 14,285 ครั้ง/วัน, reads 56,829 ครั้ง/วัน และ writes 2,380 ครั้ง/วัน; จุด 60% ของข้อจำกัดที่ต่ำสุดคือ 1,428 ครั้ง/วัน นี่เป็นเพียงการหารโควตาของสถานการณ์นี้ ตัวเลขนี้ไม่ใช่ DAU ของเกมเต็มรูปแบบ และไม่ใช่คำรับรองให้เปิดรับผู้เล่นตามจำนวนนั้น ก่อนตั้ง beta cap ต้องรวม login, สมัครใหม่, cleanup, ประวัติ, admin, analytics, retries, traffic ไม่พึงประสงค์ และ trusted combat checkpoint ที่ยังไม่มี

Storage ต้องเผื่อประวัติและ index ตลอดอายุการเก็บ ปัจจุบัน receipt เก็บไม่เกิน 512 รายการต่อบัญชีและมี cleanup ตามอายุ 30 วัน หลังพ้นหน้าต่างเก็บนี้การเรียก revision เก่ายังคงถูกปฏิเสธ แต่ไม่รับรองว่าจะคืน receipt เดิมได้ เครื่องมือตั้งค่าเพิ่ม cron ทุก 15 นาที การลบทีละจำนวนจำกัดช่วยคุมต้นทุนต่อ cron แต่ไม่รับรองว่าลบได้ทันข้อมูลที่เข้าต่อวัน ต้องวัด backlog และลดการรับข้อมูลเมื่อแตะ reserve แทนการขยายแพ็กเกจหรือปล่อยให้รายการหาย

## สิ่งที่ต้องตรวจบน Staging ก่อนเปิดให้คนจริง

1. ตั้งค่า Google Client ID, approved origins, Turnstile, D1 แยก Staging/Production และ allowlist จากบัญชีของเจ้าของ แล้วทดสอบ Google/Turnstile จริงด้วยบัญชีตนเอง ไม่ใช้ test transport นี้เป็นหลักฐานว่า provider ตั้งค่าเสร็จแล้ว
2. รัน CI ของ commit ที่จะ deploy รวมเกมเดิม, API, browser และ build; ตรวจ Google popup, cookie, เปลี่ยนอุปกรณ์, reload, offline/retry และ Logout ในเบราว์เซอร์จริง
3. วัด CPU P50/P95/P99, latency/error rate, requests, rows read/write และขนาดฐานจาก Cloudflare โดยเริ่มกลุ่มเล็ก การทดสอบ local นี้ไม่ทำรายการใน Production หรือกิน quota เพื่อจำลองวันหมดโควตา
4. ทำ full backup/export และ restore ไปฐานทดสอบของเจ้าของ ตรวจ Player ID, state, transaction, team/module และ audit พร้อมบันทึกเวลาที่ใช้; local restore ไม่แทนขั้นตอนนี้
5. ตรวจงาน cleanup ว่าทันข้อมูลใหม่และไม่กินงบสำรอง ตรวจกรณีตั้ง maintenance, ปิดสมัคร, ลด analytics/ads และปิดออนไลน์โดยไม่ลบเซฟ
6. คงอันดับแข่งขัน การซื้อด้วยเงินจริง และรางวัลโฆษณาไว้ OFF จนมีหลักฐานการตรวจสอบของแต่ละระบบ; การปลด gate การต่อสู้ต้องผ่านรายการในรายงาน battle โดยไม่ยอมรับ kill count, เวลารอ หรือ checksum เป็นหลักฐานชัยชนะ

เครื่องมือทดสอบไม่เปลี่ยนสูตรการต่อสู้ในเกม Local/Legacy การทดสอบ gameplay และ survival ของโครงการต้องผ่านควบคู่กับชุดออนไลน์เสมอ
