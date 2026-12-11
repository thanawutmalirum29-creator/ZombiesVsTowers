# รายงานสถานะ Online Foundation — ZombiesVsTowers

> **รายงานย้อนหลังของ Online Foundation — หมายเหตุเพิ่มวันที่ 11 ธันวาคม 2026 (Asia/Bangkok)**
>
> ตัวเลข tests/load, PR/commit, ข้อจำกัดและ provider status ด้านล่างเป็นหลักฐานของชุด Foundation และช่วงเวลาที่รายงานระบุ ไม่ใช่การรับรอง deployment ล่าสุดของ Online Alpha หรือระบบเจ้าของที่แยก repository แล้ว

สถาปัตยกรรมปัจจุบันย้าย private console, owner authentication/API, สถิติสำหรับเจ้าของ, backup และ workflow ฐานข้อมูลไป [zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) เกมเก็บเฉพาะบริการผู้เล่น ข้อ 10–12 ด้านล่าง รวมถึงคำแนะนำ `/admin`, `/backup-tools.html`, `ADMIN_GOOGLE_SUBS`/bootstrap และ workflow เดิม เป็นขั้นตอนในอดีต **ห้ามใช้เป็นคู่มือปฏิบัติการปัจจุบัน**

ใช้ [OWNER_SETUP_TH.md](../OWNER_SETUP_TH.md), [OWNER_OPERATIONS_TH.md](../OWNER_OPERATIONS_TH.md) และ [SERVER_ARCHITECTURE.md](../SERVER_ARCHITECTURE.md) สำหรับเว็บไซต์เกม ใช้ [Owner Control Setup](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/OWNER_CONTROL_SETUP_TH.md) กับ [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) สำหรับงานเจ้าของ ตรวจ actual provider/deployment evidence ใน [ONLINE_MASTER_PROGRESS_TH.md](../ONLINE_MASTER_PROGRESS_TH.md)

รายงานต้นฉบับต่อจากเส้นคั่นนี้คงไว้ครบ เพื่อไม่ย้ายผลทดสอบ/ข้ออ้างของ commit เก่าไปเป็นหลักฐานของรุ่นใหม่ การแยกระบบเจ้าของไม่ได้ทำให้ battle/leaderboard/rewarded-ad gates ผ่านโดยอัตโนมัติ

---


วันที่จัดทำ: **11 ธันวาคม 2026** · เวลาอ้างอิง Asia/Bangkok

**ผลที่ส่งมอบคือรากฐานบัญชีและธุรกรรมออนไลน์สำหรับทดสอบใน staging ยังไม่ใช่เกมออนไลน์ที่พร้อมเปิดสาธารณะ** โค้ดบัญชี D1 การควบคุมเศรษฐกิจ หน้า Admin การสำรองข้อมูล และบริการโฆษณาแบบปิด/ทดสอบถูกจัดเตรียมแล้ว ส่วนการตรวจผลการต่อสู้ยังมีงานสำคัญและหลักฐานบน Cloudflare จริงที่ต้องทำต่อ

ค่าเริ่มต้นของ production คง **ONLINE OFF / ADS OFF / ปิดรับสมัคร / BETA_ONLY** การต่อสู้ออนไลน์ อันดับแข่งขัน รางวัลโฆษณาที่เพิ่มทรัพยากร และการซื้อเงินจริงยังไม่เปิด ผู้เล่นเดิมยังใช้ Local/Legacy และส่งออกเซฟเดิมได้

**หลักฐานที่บันทึกในรายงาน:** โค้ด Foundation commit `522c618ca4309b979241a8f0a652d4efc0db5719` ผ่าน CI ทั้ง 8 jobs แล้ว และ load test ครบ 5 ระดับโดย source SHA256 ตรงกับโค้ดที่ตรวจ รายงานฉบับนี้และผลวัดถูกเพิ่มเป็น commit เอกสารต่อท้าย ตรวจสถานะ HEAD, Checks และ merge ล่าสุดได้จาก [PR #61](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/pull/61) ซึ่งต้องผ่าน CI ของ HEAD ก่อน merge เสมอ

เอกสารประกอบ:

- [ตั้งค่าบริการทีละขั้นสำหรับเจ้าของ](../OWNER_SETUP_TH.md)
- [ดูแลระบบ ปิดฉุกเฉิน และกู้คืน](../OWNER_OPERATIONS_TH.md)
- [สถาปัตยกรรมและขอบเขตความเชื่อถือ](../SERVER_ARCHITECTURE.md)
- [หลักฐานการทดสอบบัญชี](ONLINE_VALIDATION_TH.md) · [หลักฐานและงานค้างของ Battle Verification](BATTLE_VERIFICATION_TH.md)
- [กติกาเศรษฐกิจที่รักษาไว้](ECONOMY_SHARED_RULES_TH.md) · [ขีดจำกัดและเงื่อนไขผู้ให้บริการ](PROVIDER_LIMITS_TH.md)

## 1. สิ่งที่พัฒนาและแก้ไขจริง

| ความต้องการ | สิ่งที่มีในโค้ด | สถานะที่เปิดใช้ได้ |
| --- | --- | --- |
| บัญชีถาวร | Google subject ที่ตรวจแล้วเชื่อม Player ID, session cookie, logout ทุกเครื่อง, export/delete | พร้อมตรวจใน staging หลังตั้งค่าผู้ให้บริการ |
| ข้อมูลข้ามอุปกรณ์ | อ่านสถานะบัญชีจาก D1 แทนการอัปโหลดเซฟใน browser | ต้องยืนยันด้วย Google/Turnstile และสองอุปกรณ์จริงก่อนเปิดทั่วไป |
| เศรษฐกิจที่ server ควบคุม | Shared rules, revision, atomic D1 batch, idempotency receipt, ตรวจเจ้าของรายการ | คำสั่งที่ไม่ต้องใช้ผลต่อสู้พร้อมทดสอบ; รางวัลต่อสู้ยังปิด |
| กติกาเกมเดิม | แยกกฎที่ใช้ร่วมกันและเก็บ adapter Local/Legacy | ไม่เปิดกาชาที่เลิกใช้ ไม่แปลงของฟรีเดิมเป็นสินค้าจ่ายเงิน |
| Battle anti-cheat | โครงสร้าง battle/session/sequence และต้นแบบ replay/restore | Verifier ยังไม่พร้อม; server ปฏิเสธผลต่อสู้ที่ตรวจไม่ได้ |
| Analytics | Activity/economy พื้นฐานจาก D1 และ client counters ส่งเป็นชุดโดยแยก trust | ยังไม่มี full battle/balance funnels; metrics Cloudflare และรายได้ provider แสดงไม่มีข้อมูลจริง |
| Admin | ตรวจสิทธิ์จาก server, ภาพรวม/ค้นผู้เล่น/ตั้งค่า/ระงับบัญชี/CSV/audit | ไม่มี auto refresh; ต้อง sign-in ด้วย subject ที่มีสิทธิ์ |
| โควตา | Admission caps, rate limits, receipt retention, bounded cleanup และ maintenance policy | ยังต้องดู quota จริงจาก Cloudflare; ไม่มี realtime quota meter |
| Backup/Recovery | Export เข้ารหัสก่อน migration, เครื่องมือสร้างกุญแจ/ถอดรหัสในเครื่อง | Local tests มีแล้ว; remote backup/restore ของเจ้าของยังต้องทำ |
| โฆษณา | OFF/TEST/LIVE interface, mock และ Google H5 test adapter, 4 placements | OFF เป็นค่าเริ่มต้น; TEST เฉพาะ staging/development; รางวัลจริงปิด |
| นโยบาย/คู่มือ | คู่มือไทยและหน้า privacy/terms ฉบับร่าง | เจ้าของต้องเติมผู้ดำเนินการ ช่องทางส่วนตัว และ retention ก่อนเผยแพร่ |

การเพิ่มระบบออนไลน์ไม่เปิด API ให้ client ส่งยอดเงิน เพชร หรือเซฟทั้งก้อนมาแทนสถานะบัญชี และไม่ย้ายทรัพยากร Local เข้าเศรษฐกิจออนไลน์โดยอัตโนมัติ การขัดข้องของ API ไม่ทำให้เปลี่ยนไปจ่ายรางวัลจาก local fallback

## 2. รายชื่อ Pull Request และ Commit

| รายการ | หลักฐาน | สถานะ |
| --- | --- | --- |
| แยกกฎเศรษฐกิจที่ใช้ร่วมกัน | [PR #60](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/pull/60) | Merge แล้ว หลัง CI ทั้ง 8 jobs ผ่าน |
| Head ของ PR #60 | [`a407aafa97f7a89689a6ad28a4baaf1802ad38cc`](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/commit/a407aafa97f7a89689a6ad28a4baaf1802ad38cc) | เป็น head ของงาน shared rules; ไม่ใช่การยืนยัน Foundation ทั้งชุด |
| Merge commit ของ PR #60 | [`9f59ffbe1c3f487cc3dbede43e07ff687f281796`](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/commit/9f59ffbe1c3f487cc3dbede43e07ff687f281796) | Merge แล้ว |
| Online Foundation PR | [PR #61](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/pull/61) | แสดงสถานะ review, HEAD, Checks และ merge ล่าสุด |
| Branch ของ Foundation | [feat/online-foundation](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/tree/feat/online-foundation) | ใช้ติดตาม commit/evidence ที่เพิ่มก่อน ready/merge |
| Implementation commit ที่ทดสอบ | [`522c618ca4309b979241a8f0a652d4efc0db5719`](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/commit/522c618ca4309b979241a8f0a652d4efc0db5719) | [CI 48769008568](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/actions/runs/48769008568) ผ่านครบ 8 jobs; ยังไม่รวม commit เอกสารผลวัด |
| Commit รวมเอกสารและ merge | [Commits ของ PR #61](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/pull/61/commits) · [Checks ล่าสุด](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/pull/61/checks) | ใช้ SHA จากหน้า PR และ CI ของ SHA นั้นก่อน deploy; SHA256 ในผล load ตรวจเฉพาะ source ที่วัด |

การ merge โค้ดที่ตั้งค่า OFF ไม่ใช่การเปิด production online การตั้งค่าบัญชี ฐานข้อมูล และ provider approval ยังเป็นงานแยกที่เจ้าของต้องทำเองตามข้อ 10

## 3. ผลการทดสอบและ CI

### หลักฐานที่มีและขอบเขตของหลักฐาน

| ชุดตรวจ | สิ่งที่ตรวจ | สิ่งที่ผลนี้ยังไม่ยืนยัน |
| --- | --- | --- |
| API + D1 local | Migration จริงบน Miniflare/SQLite, auth, CSRF, ข้ามบัญชี, race, rollback, retry, receipt, export/delete | ไม่ใช่ Cloudflare production และไม่ใช่ Google/Turnstile จริง |
| Google verification | เซ็น RS256 ด้วยกุญแจทดสอบและให้ verifier จริงตรวจ; ปฏิเสธ claim/signature ที่ผิด | ไม่ยืนยันว่าบัญชี Google ของเจ้าของตั้ง origins/publishing ถูกแล้ว |
| เศรษฐกิจ | ใช้กฎเดิม, daily reward, ทีม, inventory/module, concurrent craft, ปฏิเสธกาชาเก่า | ไม่ใช่การรับรองรางวัลจากเวฟออนไลน์ |
| Ad unit/API tests | TEST, no-fill, opt-in, pause/restore, claim cap และ callback ปลอมไม่จ่ายเงิน | ไม่สร้าง impression/คลิกจริง และไม่รับรอง AdSense approval |
| Browser account/admin | สถานะบัญชี, retry/offline, compiled admin, headers/confirmation, ไม่มี HTML injection, layout | Provider responses ใช้ fixture; ต้องตรวจอุปกรณ์จริงบน staging เพิ่ม |
| Backup crypto | Node เข้ารหัส → browser ถอดรหัสตรงต้นฉบับ; ไฟล์แก้ไขถูกปฏิเสธ; ไม่มีอัปโหลด key/ไฟล์ | ไม่ใช่ full remote database restore |
| เกมเดิม | Unit/browser suites เดิม รวมการจัดทีมและ gameplay ตาม CI | ไม่รับรอง FPS ทุกอุปกรณ์จากการผ่าน test เพียงอย่างเดียว |
| Battle prototype | เปรียบเทียบ replay/restore ภายในต้นแบบและทดลอง CPU | ยังไม่พิสูจน์ browser↔server parity และ budget ของ production |

**ผลจาก implementation commit ที่ระบุในข้อ 2:**

- เกมเดิม **155/155 tests ผ่าน** พร้อม consistency check และ survival regression
- ชุด shared service / online / auth / D1 / ads / backup / config **93/93 tests ผ่าน** รวมสองกลุ่ม **248/248** โดยจำนวนของ Node รวม parent tests ตามที่ test runner รายงาน
- Browser **285/285 tests ผ่าน**: desktop 95, mobile 95 และ iPad/WebKit 95; แต่ละ project แบ่ง CI เป็นสอง shards 60 + 35
- Build ผ่าน; Worker dry-run production และ staging ผ่านโดยไม่มีการอัปโหลดจริง แพ็กเกจ Worker 281.45 KiB / gzip 66.12 KiB และ public assets 427 ไฟล์ ไม่มี production DB binding
- [CI run 48769008568](https://github.com/tanawutmalirum29-ux/ZombiesVsTowers/actions/runs/48769008568) **8/8 jobs ผ่าน** รวม gate `game`; commit เอกสารผลวัดต่อท้ายต้องผ่าน Checks ของ HEAD ก่อน merge เช่นเดียวกัน
- Load **10/50/100/500/1,000 บัญชีผ่านทั้งหมด** รวม 11,620 คำขอในห้าสถานการณ์หลัก, error 0; ผลดิบ `complete: true` และ SHA256 ของ source ไม่มีความต่างจากไฟล์ที่วัด

รายละเอียดและข้อจำกัดของแต่ละสถานการณ์อยู่ใน [ONLINE_VALIDATION_TH.md](ONLINE_VALIDATION_TH.md) ผลทดสอบกลางทางที่ผ่านไม่ใช้แทน CI ของ commit สุดท้าย และผลของ PR #60 ไม่ใช้รับรอง PR Foundation โดยอัตโนมัติ

## 4. สถานะระบบบัญชีและฐานข้อมูล

โค้ดใช้ Google Identity Services ระบุตัวตนด้วย `sub` ที่ตรวจลายเซ็นและ claims แล้ว แยก session ของเกมจาก Google ID token และป้องกันการส่งซ้ำด้วย nonce/CSRF/Turnstile ใช้ Player ID เดิมเมื่อกลับเข้าบัญชีจากอีกเครื่อง ชื่อในเกมหรืออีเมลไม่ใช่สิทธิ์เข้าถึงข้อมูล

สถานะเกมอยู่ใน aggregate ที่มี schema version และ revision ตาราง identity/session/receipt/analytics/audit แยกตามการใช้งาน D1 batch บันทึกสถานะและ receipt ร่วมกัน เมื่อ response หาย client ส่ง intent และ key เดิมเพื่อกู้ผล ไม่สร้างคำสั่งใหม่เพื่อชดเชยเอง

| สิ่งที่พร้อมใน repository | สิ่งที่ต้องทำกับบัญชีบริการจริง |
| --- | --- |
| Migrations, binding `DB`, config generator และ production database guards | สร้าง D1 staging/production คนละฐาน คัดลอก ID/ชื่อจริง และ apply migration |
| Google/Turnstile server verification และหน้าบัญชี | ตั้ง Web Client origins, widget hostname, site key และ secrets |
| Admin/closed beta allowlists | เพิ่ม `ADMIN_GOOGLE_SUBS` และ `ALLOWED_GOOGLE_SUBS` จาก subject ที่ server ตรวจแล้ว |
| Versioned state และ migration ledger | สำรองและทดลอง migrate/restore ข้อมูลเก่าจริงใน staging |
| Export/delete ผ่าน authenticated UI | เจ้าของตรวจนโยบายข้อมูลและการรับคำขอลบ รวมผลของ backup |

ขณะจัดทำรายงานนี้ **ยังไม่มีหลักฐานยืนยัน remote DB/provider setup หรือ remote restore ของเจ้าของ** ตัวอย่างชื่อ/hostname ในคู่มือไม่ใช่คำยืนยันว่าบริการเหล่านั้นสร้างแล้ว

ข้อมูลบัญชีหลักไม่ถูกล้างเพื่อ deploy หรือเปลี่ยน balance migration การย้ายบริการในอนาคตต้องรักษา Player ID, schema และ transaction semantics; ความสามารถส่งออก SQL ช่วยเตรียมการย้าย แต่ยังต้องทดสอบปลายทางจริง

อ้างอิง: [GIS server verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [Turnstile Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/)

## 5. สถานะการป้องกันโกง

**สิ่งที่บังคับใช้แล้วในรากฐานบัญชี:** server ตรวจเจ้าของบัญชีและ session ทุกคำสั่งที่ต้องใช้สิทธิ์, ไม่รับยอดทรัพยากรจาก client, ใช้ expected revision/unique constraints/atomic commit, ผูก idempotency key กับผู้เล่นและ intent, ใช้เวลาฝั่ง server สำหรับวันและ quota และปฏิเสธการสวม Player ID

ข้อจำกัดต่อข้อมูลและการเรียกที่ตั้งเพิ่มในแอป:

- `MAX_PLAYERS` เริ่มต้น 250 ปรับได้สูงสุด 1,000; เป็นเพดานรับสมัคร ไม่ใช่ผลรับรองจำนวน DAU
- สมัครทั่วไป 100 ครั้งต่อวัน UTC ด้วย counter ที่ยังอยู่แม้ลบบัญชี; bootstrap ผู้ดูแลที่ตรวจแล้วมีข้อยกเว้น
- Login nonce 2,000 ครั้งต่อวันต่อฐาน และ 10 ครั้งต่อนาทีต่อ daily-HMAC IP
- Session ที่ยังไม่เพิกถอนไม่เกิน 5 ต่อบัญชี อายุสูงสุด/เริ่มต้น 7 วัน
- Receipt ล่าสุด 512 รายการต่อบัญชีและเกณฑ์ล้างหลัง 30 วัน; client ต้องตรวจ state ล่าสุดเมื่อรายละเอียดเก่าหมดอายุ

**การต่อสู้ยังพิสูจน์ไม่ครบ:** เวลารอ, kill count, score, checksum หรือคำว่า `completeWave` จาก browser ไม่ใช่หลักฐานชัยชนะ Public API จึงปิด start/kill/complete/fail/Challenge และไม่จ่ายเงินหรือ EXP จากผลเหล่านี้ เปลี่ยน flag อย่างเดียวไม่เปิด verifier ที่ยังไม่พร้อม

ต้นแบบยังต้องทำ deterministic RNG/geometry ที่ตรง browser, ครอบคลุมทุก mechanic/Challenge, เก็บ trusted checkpoint และตรวจคำสั่งผู้เล่น รวมถึงวัด CPU/rows จริงก่อนเปิด ผลแพ้ หลุด และ reconnect ออนไลน์จึงยังเป็น release gate ตาม [BATTLE_VERIFICATION_TH.md](BATTLE_VERIFICATION_TH.md)

การทดสอบความปลอดภัยชุดนี้ไม่ใช่คำรับประกันว่าไม่มีช่องโหว่ทุกชนิด และไม่มีการอ้างว่ามีการตรวจจากผู้ตรวจภายนอกอิสระแล้ว

## 6. สถานะโฆษณา OFF / TEST / LIVE

| โหมด | สถานะ | การจ่ายทรัพยากร |
| --- | --- | --- |
| OFF | ค่าเริ่มต้น production; ไม่โหลด ad SDK/แสดงปุ่มที่ใช้ไม่ได้ | ไม่มี |
| TEST mock | ใช้ได้เฉพาะ development/staging ที่แยกฐาน; มี outcomes จำลอง | Marker ทดสอบรางวัล 0 ไม่มีเงิน/เพชรจริง |
| Google H5 TEST | Adapter เตรียม `data-adbreak-test=on` และโหลดเมื่อผู้เล่นเลือก | ต้องตั้ง provider จริงก่อนทดลอง; ไม่ใช่การอนุมัติ LIVE |
| LIVE | ยังไม่เปิดใน release นี้; ต้องผ่านบัญชี/เว็บไซต์/consent/นโยบายของ provider | Rewarded economy ยังปิด แม้มี publisher ID แล้ว |

เตรียม placement `daily_reward_bonus`, `wave_reward_bonus`, `shop_free_reward`, `return_to_base` และจุดเชื่อม UI แล้ว ตำแหน่งสุดท้ายปิดเริ่มต้น ทุกตำแหน่งต้องสมัครใจ ไม่แสดงระหว่างต่อสู้ ไม่ตัดรางวัลปกติเมื่อไม่ดู และคืนสถานะเกม/เสียงเมื่อจบหรือ no-fill

Server claim จำกัดจำนวนและป้องกันการรับซ้ำได้ แต่ **claim token และ `adViewed()` ไม่พิสูจน์ว่าดูโฆษณาจริง** เอกสาร H5 ที่ตรวจยังไม่มีกลไก trusted verification ที่นำมาเปิด economy reward ใน release นี้ จึงไม่ใช้ browser callback เป็นหลักฐานให้เงิน/เพชร

การสมัคร H5/AdSense และสิทธิ์ของ hostname `workers.dev` ยังต้องตรวจในบัญชีจริง ไม่รับรองว่าจะอนุมัติ และไม่บังคับซื้อโดเมนเพื่อให้รากฐานบัญชีทำงาน ทางเลือกไม่มีค่าโดเมนเพิ่มคือคง Ads OFF ระหว่างรอ

อ้างอิง: [H5 games application](https://support.google.com/adsense/answer/1705831), [Official test mode](https://developers.google.com/ad-placement/docs/test), [Ad Placement callbacks](https://developers.google.com/ad-placement/apis/adbreak), [Rewarded ad policy](https://support.google.com/adsense/answer/9121589)

## 7. จำนวนผู้เล่นที่คาดว่าจะรองรับจากผลวัด

**ยังระบุจำนวนผู้เล่นเกมออนไลน์เต็มรูปแบบบน Free ที่รับรองได้ไม่ได้** เพราะการต่อสู้ยังปิด และยังไม่มี CPU/usage จาก Cloudflare staging จริง การเตรียม fixture 1,000 บัญชีไม่ใช่หลักฐานว่ารองรับ 1,000 คนต่อสู้พร้อมกัน

Load harness ใช้ฐาน local แยกที่ระดับ 10, 50, 100, 500 และ 1,000 บัญชี แต่ละบัญชีทดสอบ sequence แบบจำกัดและ concurrency จำกัดตามรายงาน การสมัคร Google/Turnstile, admin, cleanup, battle และกิจกรรมทั้งวันไม่รวมโดยอัตโนมัติ ต้องเปิดอ่าน workload ก่อนแปลงเป็นค่า DAU

| รายการที่ผู้ใช้ขอ | ผลสำหรับ Foundation release |
| --- | --- |
| Requests/ผู้เล่น/วัน | **7 ต่อช่วงสั้นที่จำลอง**; ถ้าสมมติ 1 ช่วงนี้ต่อวันจึงเท่ากับ 7/วัน ยังไม่รวม gameplay เต็มวัน |
| Rows read/ผู้เล่น/วัน | **87.982 ต่อช่วง** จากระดับ 1,000 บัญชี; เป็น D1 emulator และสมมติ 1 ช่วง/วันเท่านั้น |
| Rows written/ผู้เล่น/วัน | **42 ต่อช่วง**; ต้องเผื่อ index/ประวัติที่สะสม, cleanup, login, admin และ battle ที่ยังไม่รวม |
| CPU P50/P95/P99 | Serial calibration 70 ช่วงคำขอ: **26.090 / 65.018 / 177.034 ms ของ process Node** รวมงาน harness/bridge ไม่รวม CPU ของ process workerd/D1; **Cloudflare CPU = null** |
| Latency P50/P95/P99 | ระดับ 1,000 บัญชี/concurrency 10: **398.03 / 567.89 / 646.92 ms** ของ handler ในเครื่อง ไม่ใช่ edge/network latency |
| ขนาดเฉลี่ยต่อบัญชี | State ใหม่หลัง 4 คำสั่ง **1,902 bytes**; DB 1,000 บัญชี **5,459,968 bytes** หรือเฉลี่ย **5,459.968 bytes/บัญชี** รวม overhead/ประวัติ 4 receipts และ index ตามการวัดนี้ |
| Error rate แต่ละระดับ | **0/70, 0/350, 0/700, 0/3,500 และ 0/7,000**; ตรวจ revision 4, daily reward ครั้งเดียว, ป้อม/อัปเกรด และ 4 receipts ของทุกบัญชี |
| จำนวนผู้เล่นในกรอบ Free | **ยังไม่รับรอง**; ต้องได้ workload รายวันและ CPU ผ่านก่อน |

ผลครบทุกระดับอยู่ใน [ONLINE_VALIDATION_TH.md](ONLINE_VALIDATION_TH.md) และ [online-load.json](validation/online-load.json) ค่าหาร quota เฉพาะ workload นี้ติดเพดาน writes ที่ประมาณ 2,380 ช่วง/วัน หรือ 1,428 ช่วงเมื่อกันงบไว้ใช้ 60% **ไม่ใช่ DAU ของเกมเต็มรูปแบบ** และยังไม่ผ่านการรับรอง CPU จริง

กรอบผู้ให้บริการที่ใช้คำนวณ: Workers Free 100,000 requests/วันและ CPU 10 ms ต่อ HTTP invocation; D1 Free 5 ล้าน rows read/วัน, 100,000 rows written/วัน และ 500 MB ต่อฐาน พร้อม quota รวมบัญชีตามเอกสาร ไฟล์ static ที่เข้า Static Assets โดยตรงไม่กิน Worker invocation แบบ API

เมื่อมีค่าต่อผู้เล่น/วันจริง ให้หาเพดานจาก requests, rows read, rows written และพื้นที่เก็บข้อมูลแยกกัน แล้วใช้ค่าต่ำสุดพร้อมส่วนสำรองสำหรับเหตุขัดข้อง/งานดูแล ยังต้องผ่าน CPU tail latency และ burst concurrency ด้วย การคำนวณหาร quota อย่างเดียวไม่ยืนยันความพร้อม

อ้างอิง: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## 8. ค่าใช้จ่ายปัจจุบัน

**งานนี้ไม่ได้เปิด Paid Plan ซื้อโดเมน เปิดการชำระเงินจริง หรือเปิดโฆษณาจริงให้เจ้าของ** การออกแบบใช้ Workers/D1/Turnstile Free และคงส่วนที่ยังไม่พร้อมปิดไว้ ไม่มีโค้ดอัปเกรด plan อัตโนมัติหรือสร้างบัญชีบริการเพิ่มเพื่อหลบ quota

ข้อความ “เริ่มต้น 0 บาท” ในที่นี้หมายถึง **ไม่เปิดบริการเสียเงินเพิ่มระหว่างงานนี้** ไม่ใช่ผลตรวจยอด billing ของบัญชีเจ้าของ ไม่มีการเข้าถึงใบแจ้งหนี้หรือยืนยันว่าบริการเดิมของเจ้าของไม่มีค่าใช้จ่าย

ก่อนเปิด staging ให้เจ้าของตรวจ Cloudflare Billing/Subscriptions และ allowance ของ GitHub Actions ที่ใช้จริง หากหน้าบริการเสนอให้เปิด billing/upgrade ให้ตรวจเหตุและคง OFF ได้ ไม่จำเป็นต้องเปิดบริการเสียเงินเพื่อทำตามคู่มือส่วนที่ยังไม่พร้อม

รายได้โฆษณายังไม่มีข้อมูลจริง จึงไม่มีตัวเลขรายได้มาหักลบกับค่าใช้จ่าย ไม่มีการคาดการณ์ว่ารายได้โฆษณาจะจ่ายค่าโฮสติ้งได้

## 9. ข้อจำกัดและความเสี่ยงที่ยังไม่ได้แก้

| งานค้าง/ข้อจำกัด | ผลต่อการเปิดบริการ | วิธีจัดการใน release นี้ |
| --- | --- | --- |
| Battle verifier ไม่พร้อม | ยืนยันชัยชนะ/แพ้และจ่ายรางวัลไม่ได้ | ปิดการต่อสู้ออนไลน์ อันดับ และเงินจริง |
| ไม่มีผล CPU/usage บน Cloudflare จริง | รับรอง DAU หรือพื้นที่เหลือใน Free ไม่ได้ | ทดสอบ staging กลุ่มเล็กก่อน; คง admission cap |
| Metrics ไม่เชื่อมแบบทันที | Policy อาจช้ากว่า quota/การเรียกผิดปกติ | แสดง null/ไม่มีข้อมูลจริง ดู Dashboard และกันส่วนสำรอง |
| Analytics ยังเป็นชุดพื้นฐาน | ยังไม่มี full battle funnels และรายงานสมดุลป้อม/ด่าน/ความก้าวหน้าครบตามคำขอ | ใช้ basic activity/economy กับ client counters ตามที่มีจริง; เติมจาก verified battle events เมื่อ verifier พร้อม |
| Google/Turnstile setup จริงยังไม่ยืนยัน | Sign-in จริงอาจติด origins/hostname/consent | เจ้าของตั้งค่าตามคู่มือและตรวจสองอุปกรณ์ |
| H5 approval/domain/verification ยังไม่ยืนยัน | เปิด LIVE หรือ economy reward ไม่ได้ | OFF/TEST เท่านั้น |
| Remote backup/restore ยังไม่ทำ | ไม่ทราบเวลาหรือความครบของการกู้จริง | ทำ export/encrypt/decrypt/restore ในฐานแยกก่อน |
| Restore อาจคืนบัญชีที่ลบหลัง backup | คำขอลบข้อมูลอาจไม่ถูกนำกลับมาบังคับใช้ | ต้อง reconcile การลบก่อนเปิดกลับ; ยังไม่มี replay deletion อัตโนมัติ |
| Retention เป็นงานล้างแบบจำกัดจำนวน | อาจมี backlog และใช้ D1 writes | ตรวจ cron/ข้อมูลค้าง; audit retention ยังต้องกำหนด |
| นโยบาย/ช่องทางติดต่อยังเป็นร่าง | ยังไม่พร้อมยื่น provider/เปิดสาธารณะ | เจ้าของเติมข้อมูลจริงและช่องทางส่วนตัว |

ไม่มีส่วนใดของรายงานรับรองว่า feature ที่ถูกปิดเพียงเปิด flag ก็พร้อมใช้ การแก้กติกา online ต่อจากนี้ต้องมี migration/versioning และ regression tests โดยรักษา Local/Legacy

## 10. สิ่งที่เจ้าของเกมต้องสมัครหรือตั้งค่าด้วยตนเอง

ทำตาม [OWNER_SETUP_TH.md](../OWNER_SETUP_TH.md) ซึ่งระบุเว็บไซต์ เมนู ช่องกรอก ปลายทางคัดลอก วิธีตรวจ และค่าใช้จ่ายแยกทีละขั้น ลำดับงานหลักคือ:

1. ตรวจ Cloudflare Free และบัญชี GitHub ที่เชื่อม repository; สร้าง D1 staging กับ production แยกกันก่อน
2. สำหรับ repository บัญชีใหม่ ตั้ง Variables ที่ **Settings → Secrets and variables → Actions** ชื่อ `STAGING_D1_DATABASE_ID/NAME` กับ `PRODUCTION_D1_DATABASE_ID/NAME` และ marker กลาง `PRODUCTION_DATABASE_ID/NAME` จริงตาม [คู่มือย้ายบัญชี](../ACCOUNT_MIGRATION_TH.md) เครื่องมือจะปฏิเสธการขาด marker หรือชี้ staging ไป production
3. Deploy foundation แบบ OFF เพื่อเปิดเครื่องมือ `/backup-tools.html`; กดสร้างกุญแจเอง ดาวน์โหลด Private PEM เก็บแยก แล้วใส่เฉพาะ Public PEM ใน repository Variables ชื่อ `STAGING_BACKUP_PUBLIC_KEY` และ `PRODUCTION_BACKUP_PUBLIC_KEY` ตามฐานเป้าหมาย
4. ตั้ง repository Actions secrets ชื่อ `STAGING_CLOUDFLARE_ACCOUNT_ID`/`STAGING_CLOUDFLARE_API_TOKEN` กับ `PRODUCTION_CLOUDFLARE_ACCOUNT_ID`/`PRODUCTION_CLOUDFLARE_API_TOKEN` โดยใช้ token สิทธิ์ D1 ที่จำกัดตามคู่มือ; ไม่ส่ง token/private key ในแชท Issue หรือ PR
5. รัน **Online database operations** บน staging พิมพ์ชื่อฐานให้ตรง งานต้อง export/encrypt/upload backup ก่อน migration
6. สร้าง Google Auth Platform/Web Client ระบุ origins จริง และสร้าง Turnstile widget/hostname แยก environment
7. ใส่ Client ID, site key, `APP_ORIGIN` และ secrets ใน Worker ที่ถูกตัว; เปิดออนไลน์เฉพาะ staging เมื่อ DB/การตั้งค่าครบ
8. ใช้ Google subject ที่ server ตรวจแล้วใส่ `ADMIN_GOOGLE_SUBS`; เพิ่มผู้ทดสอบใน `ALLOWED_GOOGLE_SUBS` และเปิดสมัครตามช่วงที่ตั้งใจ
9. ตรวจ Cron ทุก 15 นาที, role/access, backup จริง และการกลับเข้าบัญชีคนเดิมก่อนขยาย beta
10. เติม privacy/terms/ผู้ดำเนินการ/ช่องทางส่วนตัว; สมัคร H5/AdSense และจัดการ consent/เอกสารรับเงินเองเมื่อจะขอโฆษณา โดยคง OFF ระหว่างรอ

Google OAuth Testing อย่างเดียวไม่ใช่ closed-beta allowlist ที่เพียงพอ จึงต้องคง `BETA_ONLY` ของเกมด้วย การยอมรับเงื่อนไข เอกสารยืนยันตัวตน และข้อมูลรับเงินเป็นหน้าที่เจ้าของบัญชีบริการ

## 11. ขั้นตอนเปิดระบบออนไลน์ให้ผู้เล่นจริง

**ยังไม่ควรเปิด public online ในรุ่นนี้** สามารถเดินหน้าทดสอบบัญชี/ธุรกรรมกับผู้ที่อนุญาตบน staging ได้โดยไม่อ้างว่าเป็นเกมออนไลน์เต็มรูปแบบ

ก่อนพิจารณา production ต้องมีหลักฐานครบดังนี้:

- [ ] Foundation PR และ CI ของ commit ที่จะใช้ผ่านทุก gate; ระบุผลในข้อ 2–3
- [ ] Google/Turnstile/D1 จริงทำงาน มีผู้ทดสอบสองอุปกรณ์และ multi-tab/offline/retry recovery ผ่าน
- [ ] Battle verifier ผ่าน browser↔server parity, ชนะ/แพ้/หลุด/reconnect/Challenge และทุกความเร็วที่อนุญาต
- [ ] Trusted checkpoint และ transaction/reward ledger ป้องกันการ replay ข้ามเครื่องโดยไม่จ่ายซ้ำ
- [ ] Cloudflare staging CPU P50/P95/P99, latency/errors และ rows/requests/storage จริงผ่านงบพร้อมส่วนสำรอง
- [ ] Backup จริงถอดรหัสได้และ restore ลงฐานทดสอบแยก ตรวจข้อมูลเดิมและการบังคับคำขอลบสำเร็จ
- [ ] Cron/retention, admin audit, maintenance และวิธีหยุดฉุกเฉินผ่านการทดลองจริง
- [ ] หน้า privacy/contact/terms ตรงบริการจริง และเจ้าของรับข้อกำหนดผู้ให้บริการที่เกี่ยวข้องแล้ว
- [ ] Ads/อันดับ/เงินจริงยังปิดจนผ่านเกณฑ์เฉพาะของแต่ละระบบ ไม่ผูกการเปิดบัญชีกับการอนุมัติโฆษณา

เมื่อผ่านจึง deploy production พร้อม DB ที่ถูกตัว เปิด `ONLINE_ENABLED` สำหรับกลุ่ม allowlist ก่อน คง `BETA_ONLY=true` และจำกัดการสมัคร เฝ้าดูข้อมูลจริงแล้วเพิ่มผู้เล่นเป็นช่วง ไม่เปิดสาธารณะพร้อมกันด้วยการเพิ่ม `MAX_PLAYERS` อย่างเดียว

แผนนี้ไม่ต้องล้างบัญชีเพื่อขยายทรัพยากร แต่การย้าย backend/ฐานในอนาคตยังต้องพิสูจน์ด้วย export/migration/restore และรักษา Player ID เดิม

## 12. วิธีปิดระบบฉุกเฉินและกู้คืนข้อมูล

### หยุดเหตุโดยยังรักษาโอกาสกู้รายการ

1. ตรวจว่าอยู่ environment ที่ต้องการ แล้วหน้า `/admin` ปิดสมัคร เปิด Maintenance และตั้ง Ads OFF ยืนยันการเปลี่ยนค่าใน dialog
2. หากเข้า admin ไม่ได้ ใช้ Cloudflare Worker → **Settings → Variables and Secrets** ตั้ง `MAINTENANCE=true`, `REGISTRATION_OPEN=false`, `ADS_MODE=OFF` และปรับ config ใน repository ให้ตรงก่อน deploy ครั้งถัดไป
3. ให้ผู้เล่นหยุดสร้าง intent ใหม่ เก็บ pending key เดิมและตรวจ state/receipt เมื่อระบบพร้อม อย่าสุ่ม key ใหม่หรือเติมรางวัลจากเซฟ Local ชดเชย
4. ถ้าจำเป็นต้องปิดทุกเส้นทางออนไลน์ ตั้ง `ONLINE_ENABLED=false` และ deploy; ระหว่าง OFF เส้นทางกู้บัญชีและ cleanup ออนไลน์จะไม่ทำงาน จึงใช้ maintenance ก่อนเมื่อฐานยังเข้าถึงได้
5. ตรวจ Workers/D1 metrics และเหตุขัดข้องจริง ถ้า D1 quota เต็มแม้ recovery ก็อาจต้องรอ reset รายวันเวลา 07:00 น. ไทย ห้ามแจ้งว่าบันทึกแล้วหากยังไม่ทราบผล

### กู้ข้อมูลเมื่อเจ้าของตัดสินใจว่าจำเป็น

1. คง Maintenance/ปิดสมัครและ Ads OFF; เก็บ export ที่เข้ารหัสกับ Time Travel bookmark ของสถานะปัจจุบันก่อนแก้ เพื่อรักษาหลักฐานและทางย้อนกลับ
2. ใช้ workflow **Online database operations → export** พิมพ์ชื่อฐานให้ตรง ดาวน์โหลด artifact `.zvtbackup` ภายใน retention 7 วัน เก็บ Private PEM แยกและถอดรหัสในเครื่องเท่านั้น
3. เลือกจุดเวลาที่ข้อมูลถูกต้องจากเหตุการณ์/ธุรกรรม ทดลอง restore ลงฐานแยกและตรวจ ID/state/revision/team/module/history ก่อนแตะ production
4. รวบรวมและนำคำขอลบข้อมูลที่เกิดหลัง backup กลับมาบังคับใช้ ไม่มีระบบทำขั้นนี้อัตโนมัติในรุ่นนี้
5. เจ้าของยืนยัน remote production restore ด้วยเครื่องมือ D1 ที่มีสิทธิ์โดยตรวจชื่อฐาน/จุดเวลา งาน restore เขียนทับสถานะและอาจทำให้ความคืบหน้าหลังจุดนั้นย้อนกลับ ไม่มี workflow ที่ restore production อัตโนมัติ
6. ตรวจความครบของข้อมูล/session/สิทธิ์ admin และทดสอบ recovery ด้วยบัญชีที่อนุญาตก่อนเปิดกลับทีละช่วง พร้อมบันทึกเวลาสำรอง/กู้คืนและผลจริง

`restore-check` ใน workflow ใช้ staging และคืนข้อมูลไป SQLite ชั่วคราวใน runner เท่านั้น ผลผ่านไม่ใช่หลักฐานว่า restore ลง D1 remote แล้ว การเปิดหน้า backup utility หรือสร้างกุญแจไม่ใช่การสำรองฐานข้อมูล

อ้างอิง: [ขั้นตอนปฏิบัติการเต็ม](../OWNER_OPERATIONS_TH.md), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
