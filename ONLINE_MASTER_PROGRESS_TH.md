# ความคืบหน้า Online Alpha — ZombiesVsTowers

อัปเดต: 11 ธันวาคม 2026 (ประเทศไทย) เอกสารนี้แยกหลักฐานจากโค้ด/บริการ/การทดสอบจริง ไม่ใช้ผลจำลองแทนการทดสอบผู้ให้บริการ

## ต้นทางงานที่สานต่อ

- Repository: `thanawutmalirum29-creator/ZombiesVsTowers` (Private)
- PR #1 ย้ายบัญชีรวมแล้ว: `d4be34866c380993db125e0638d0ce3d7c97221e`
- PR #2: `release/android-launch-20261211`; HEAD ที่ตรวจเมื่อเริ่ม Online Alpha คือ `74f4828a9950bf33c442f3b19bd1c4c70d2659e0`
- แก้ CI `sdkmanager: command not found` แล้ว; แก้ signing guard ที่ runner ไม่มี `rg` เป็น `grep -Fq` ที่ HEAD `082e63a284455992fb4d4253f50f09de56a0d82a`; Android และ Game Actions ของ HEAD นี้ผ่านครบแล้ว
- Game checks run `48785982092` ของ HEAD `74f4828...` ผ่านครบทั้ง 8 jobs รวม iPad 1/2 และ 2/2
- เว็บ production จริง: <https://zombiesvstowers.thanawutmalirum29.workers.dev/>
- Cloudflare account ใหม่ตรวจพบ Workers Free; production URL เปิด และ preview URLs ปิด

## สถานะตามหลักฐาน

| ส่วนงาน | โค้ด/ไฟล์ | Deploy/ตั้งค่าบริการ | ทดสอบจริง | ข้อจำกัดที่ยังค้าง |
| --- | --- | --- | --- | --- |
| ย้าย GitHub | ครบ พร้อมประวัติ main | PR #1 รวม main แล้ว | เทียบไฟล์และ tree หลังรวม | คลัง/เว็บเดิมยังเก็บไว้ |
| เว็บ Legacy | มีอยู่แล้ว | Cloudflare production version `4197213b-ae6e-46e4-802d-5fdaf3e4450c` | HTTP 200, เข้าสนาม, วาง 3 ป้อม, เริ่มเวฟ, รีโหลดแล้วยังมี 3 ป้อม | เซฟยังแยกตาม origin; ไม่ใช่เศรษฐกิจออนไลน์ |
| Android TWA | Package `com.zombiesvstowers.game`, 2.0.0/code 1, min 23/target 36 | Signed APK/AAB สร้างจาก clean HEAD `74f4828...` | compile/lint/unit/signature/AAB validation ผ่าน | ยังไม่อ้างว่าติดตั้งจริง/อัปเดตทับ/TWA OAuth ผ่าน |
| App signing | กุญแจถาวรและ upload key แยก จัดเก็บส่วนตัวแล้ว | fingerprint ปักในโครงการ | APK v1/v2/v3 และ AAB upload signature ผ่าน | ยังไม่ได้สมัครหรือส่ง Play; ต้องใช้ app key เดิมเมื่อสมัคร |
| Digital Asset Links | JSON พร้อม app certificate เดิมเท่านั้น | PR #2 รวมและ deploy ทั้งสอง Worker แล้ว | HTTP 200 / application/json จาก URL production และ staging; package/fingerprint ตรงของเดิม | ยังต้องทดสอบ association บน Android จริง |
| GitHub Login | auth-code + PKCE S256 + state ใช้ครั้งเดียวผูกเบราว์เซอร์; ใช้ GitHub numeric ID | OAuth Apps แยก production/staging; เก็บ Secret แยกใน Worker แล้ว | Node/D1/UI ทดสอบภายในผ่าน; ยังไม่ login ผ่าน GitHub จริง | ห้ามนับ provider mock เป็นผล login จริง |
| Google Login | เก็บโค้ดเดิมไว้ ซ่อนเมื่อไม่พร้อม | Google Cloud Console HTTP 403; ไม่ใช้เป็นเงื่อนไขขวาง GitHub | ยังไม่ผ่าน provider จริง | เพิ่มภายหลัง |
| D1/Backup/Admin | ต่อ provider identities, admin/allowlist และ backup-first workflow เดิม | Staging migrations 0001–0003 สำเร็จ; Production ยังไม่ migration | ดาวน์โหลด encrypted backup ทั้งก่อนและหลัง migration แล้ว ถอดรหัส/restore SQLite ชั่วคราวผ่าน; ยังไม่มีข้อมูลผู้เล่น | ยังต้องทดสอบ Cloud Save และ populated-player recovery จริง; production operations credential ยังติดข้อจำกัด scope |
| Server battle/อันดับ | deterministic kernel ใช้กติกาเดียวกับเกม; checkpoint/reconnect/idempotency/atomic settlement | Gate ยังปิด | Local D1 และ Chromium จริงผ่าน; benchmark local พบฉากหนักอาจเกิน 10 ms | ยังไม่มีผล CPU บน Cloudflare edge; ห้ามใช้ wall time หรือค่า local แทน CPU จริง |
| Content packs/update | loader/SW/manifest verification, diff download, resume, atomic activation, rollback, storage cleanup | Signed content 1 deploy บน Staging แล้ว; Production ยังใช้รุ่นเดิม | unit/static/signing, full-game fixtures และ 7 Chromium SW/IndexedDB tests ผ่าน; live HTML/manifest ตรงรุ่น | ยังต้องทดสอบ provider/device จริง; cache อาจถูกระบบลบ |

## Android artifacts ที่ตรวจแล้ว

- APK SHA-256: `f125310db79d681d46ba77f5136101c2e6731ee6fea3fe48f6011a747a954e8a`
- AAB SHA-256: `757332050c39b1300fae52b1ca9327653306f6d49bc4f203392f9d864e375b27`
- App certificate SHA-256: `9D:25:22:1A:B2:C1:2D:DC:14:11:0C:17:34:4C:79:50:09:2B:7C:6E:FC:92:5E:92:51:77:7C:E1:B7:A2:7F:1E`
- Upload certificate SHA-256: `F8:BB:72:54:B5:40:53:48:30:A1:71:A9:A7:F2:12:C4:B1:C3:24:BC:63:41:E0:55:CC:92:E3:5C:72:C6:79:1F`
- APK/AAB และ release manifest บันทึกให้เจ้าของดาวน์โหลดแล้ว กุญแจ/รหัสผ่านไม่อยู่ใน repository, เว็บไซต์, APK/AAB หรือ CI artifacts

## ขอบเขตการเปิดระบบ

Production ยังไม่เปิดรับสมัครทั่วไป ไม่เปิด battle/leaderboard จนกว่าจะมีหลักฐานจริงตาม gate ของโครงการ โหมด Legacy ไม่อัปโหลดเงิน เพชร หรือคะแนนเข้าระบบอันดับออนไลน์ บริการทั้งหมดจำกัดโควตาฟรี ไม่สมัคร Play Console ไม่ซื้อบริการ และไม่ลบข้อมูลหรือบริการเดิม

เมื่อพบ password, 2FA หรือ CAPTCHA ให้เจ้าของดำเนินการใน Browser ตามคำสั่งล่าสุด ไม่รับรหัสลับผ่านแชท

## GitHub OAuth configuration ที่ตั้งค่าจริง

- Production OAuth App: `Zombies vs Towers` (ID `4104835`) ภายใต้บัญชีใหม่
- Public client ID: `Ov23liQbwBCU7zUwjRRU`
- Homepage: <https://zombiesvstowers.thanawutmalirum29.workers.dev/>
- Callback: <https://zombiesvstowers.thanawutmalirum29.workers.dev/api/auth/github/callback>
- Wildcard callback และ device flow ปิด; ไม่ขอ repo/workflow/private email
- Cloudflare ยืนยันรายการ Secret `GITHUB_CLIENT_SECRET` และตัวแปร `GITHUB_CLIENT_ID` แล้ว ไม่มี secret ลง source/APK/client JavaScript
- ยังไม่ deploy auth code และยังไม่ทดสอบ login จริง จึงยังไม่เปิดรับสมัคร

## Cloudflare resources ที่สร้างและตรวจจริง

- Worker staging สร้างด้วย repository เดิม; build `7bb4217b-ce45-4213-9a60-d2b078d2deea`, command `npx wrangler deploy --env staging`, ใช้ build token เดิม `zombiesvstowers-builds`, `NODE_VERSION=24`, preview builds ปิด
- D1 staging: `zombiesvstowers-staging`, UUID `b0caceb4-e339-4d30-909e-d14b95f06278`
- D1 production: `zombiesvstowers-production`, UUID `50458a91-9f86-44b2-90d9-18e97c189013`
- ทั้งสองฐานเลือก Asia Pacific; Dashboard แสดง 0 ตารางหลังสร้าง ยังไม่ migration หรืออ้างว่า Cloud Save ใช้ได้
- D1 Free ที่ Dashboard แสดง: 10 databases, 5M rows read/day, 100k rows written/day, 5GB รวม (ต้องติดตามใช้งานจริง)
- Android checks run `48787814092` และ Game checks `48787813898` ที่ HEAD `082e63a...` ผ่านครบแล้ว

## Staging OAuth ที่ตั้งค่าจริง

- Worker URL: <https://zombiesvstowers-staging.thanawutmalirum29.workers.dev/> (Dashboard ยืนยัน hostname และเปิด Worker URL; ปิด preview URLs)
- OAuth App `Zombies vs Towers Staging`, ID `4104853`, public client ID `Ov23liOscaUVu5APahhF`
- Callback: <https://zombiesvstowers-staging.thanawutmalirum29.workers.dev/api/auth/github/callback>; wildcard/device flow ปิด
- Worker staging เก็บ `GITHUB_CLIENT_SECRET`, `ADMIN_IDENTITIES`, `ALLOWED_IDENTITIES` แบบ Secret จริงแล้ว โดยสิทธิ์เจ้าของใช้ provider `github` + GitHub User ID ถาวร
- กุญแจ RSA4096 สำหรับสำรองฐานข้อมูลสร้างและเก็บส่วนตัวกับเจ้าของแล้ว public PEM SHA-256 `adf436cd070d46d6cbc3e098e90680afe04f2a8cc6e5c732d4ad3d10c791c0c5`; private key ไม่ขึ้น GitHub
- Turnstile/backup Actions settings ตั้งแล้ว; binding อยู่ในโค้ดชุดออนไลน์ซึ่งยังไม่ deploy และยังไม่ migration

- Staging Turnstile Managed widget สร้างจริง จำกัดเพียง hostname ของ staging; pre-clearance ปิด; public sitekey `0x4AAAAAAGqy52HQ90NbSEpS`
- Cloudflare staging ยืนยัน Secret `TURNSTILE_SECRET_KEY` ถูกบันทึกแล้ว ยังไม่ได้ทดสอบ challenge/siteverify จริง

- D1 operations token สร้างโดยจำกัด Account ใหม่ + D1:Edit อายุ 1 ปี ถึง 11 ธันวาคม 2027 และเก็บเฉพาะ `STAGING_CLOUDFLARE_API_TOKEN` ใน GitHub แล้ว
- ระบบตรวจอนุมัติอัตโนมัติปฏิเสธการนำ token เดียวกันไปเก็บใน `PRODUCTION_CLOUDFLARE_API_TOKEN` เพราะต้องแยก credential ระหว่าง staging/production; ไม่มีการเขียน production secret จากขั้นตอนนั้น ตรวจเอกสารแล้วพบขอบเขต D1 ที่ระบุเป็นระดับบัญชี จึงยังคงปิดงาน credential ของ production ไว้ตามรายละเอียดด้านล่าง

## Android PR #2 รวมแล้ว

- HEAD ที่ตรวจสุดท้าย: `082e63a284455992fb4d4253f50f09de56a0d82a`
- Android checks `48787814092`: success ทุกขั้น (SDK, compile, unit/lint, reject missing release keys, unsigned AAB validation)
- Game checks `48787813898`: success ทั้ง 8 jobs รวมทุก desktop/mobile/iPad shard
- PR #2 เปลี่ยนเป็น ready และ merge สำเร็จ: `830ae3e869743385dff92a851de77283b62e0afa`
- ตรวจ live Digital Asset Links หลัง deploy แล้ว: production และ staging ตอบ HTTP 200 พร้อม JSON ของ `com.zombiesvstowers.game` และ app-signing fingerprint เดิม; `/api/config` ทั้งสองยังปิดออนไลน์/battle/leaderboard

- GitHub Actions ตั้ง `STAGING_CLOUDFLARE_ACCOUNT_ID`, `STAGING_CLOUDFLARE_API_TOKEN`, `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` สำเร็จ
- ตั้ง Variables ครบสำหรับ staging/production origins, D1 UUID/names, canonical production guards และ public backup key ทั้งสองชุด (10 variables)
- Production operations credential ยังไม่ตั้ง: เอกสาร Cloudflare ปัจจุบันระบุ D1 token ระดับบัญชี ไม่มีหลักฐานรองรับ scope ราย D1 database; การออก token คนละตัวแยกการเพิกถอนได้แต่ยังเข้าถึง D1 ในบัญชีเดียวกัน การอนุมัติขอบเขต Production จริงยังค้างหลัง auto-review ปฏิเสธการใช้ token ร่วม

## ผลทบทวนก่อนส่งชุด Online Alpha

- ตรวจ source แยกอีกครั้ง: ไม่พบช่องทางเข้าบัญชีข้ามผู้เล่น, commit ด้วย session ที่ถูกเพิกถอน, รับรางวัลซ้ำ หรือ bypass GitHub จากเส้นทางที่ตรวจ; ผลนี้ไม่แทน penetration test หรือ provider test จริง
- แก้การเข้า Online ซ้ำแล้วสะสม reconnect callback: ยกเลิก callback เก่าเมื่อเปลี่ยน session/Logout/ลบบัญชี/เลือก Legacy และไม่ให้ callback เก่ากลับไป resume battle; transport regression 12/12 ผ่าน
- Battle transaction ตรวจ session/player/account revision/battle revision/ownership ณ ตอน commit และปรับ receipt retention ให้คงเพดาน 512 รายการ
- Staging battle verification harness เป็น owner-admin เท่านั้น แยกจากเงินจริง/อันดับ; จำกัดจำนวน run ภายใน SQL INSERT เพื่อกัน concurrent starts หลุดเพดาน
- Worker Cron ที่เตรียมไว้ล้างรายการหมดอายุทุก 15 นาที; แยกจาก GitHub Actions scheduled encrypted backup ของ staging ทุกวัน 10:35 น. ประเทศไทย (จะเริ่มเมื่อ workflow นี้เข้า main) ส่วน production ยังเป็น manual workflow เท่านั้น; migration ทุกครั้งต้อง export/เข้ารหัส/upload สำเร็จก่อน
- ยังไม่มี Android emulator พร้อมใช้และยังไม่ได้เชื่อมต่อ/ทดสอบอุปกรณ์จริง จึงไม่มีหลักฐานติดตั้ง APK, อัปเดตทับ หรือ OAuth ไป-กลับผ่าน TWA บนอุปกรณ์จริง
- Content Manifest เซ็นด้วยกุญแจเดิมสำเร็จ: `online-alpha-content-1`, sequence `1`, digest `1bc658dcda507feae52b3b22fe2de1e61f7aa23855e4d7d87948d6cb1f4eb387`; private key ไม่ถูกส่งไป GitHub/Cloudflare
- Observability ที่เตรียม deploy เปิด `redact_query_string: true` เพื่อไม่เก็บ OAuth code/state ใน query string; ต้องตรวจ marker ที่ไม่ใช่ความลับหลัง deploy ก่อนเริ่ม provider OAuth จริง

## ผลตรวจชุดออนไลน์ก่อนเผยแพร่ branch

- `test:online` ผ่าน 127/127 หลังแก้ generated D1 config ให้เหลือเฉพาะ environment เป้าหมาย; production binding ไม่ติดเข้าไฟล์สำหรับ staging/development
- `test:build` ผ่าน 22/22 รวมการปฏิเสธไฟล์/ลายเซ็นผิด, ดาวน์โหลดต่อ, rollback, ข้อมูลส่วนตัวไม่เข้า cache และป้องกัน private artifacts
- Full-game signed-content/account UI ผ่าน 24/24 บน Chromium desktop/mobile; ใช้ signed packs จริง แต่ provider/API บางกรณีเป็น controlled fixtures จึงไม่ใช่ผล GitHub login จริง
- Admin UI ผ่าน 8/8 บน Chromium desktop/mobile; มีแผงวัด battle สำหรับ staging admin พร้อมเพดาน 10 requests ต่อการกด, หยุดได้, retry ด้วย key เดิม และดาวน์โหลด JSON; ค่า CPU ในหน้ายังคงเป็น `null` จนกว่าจะอ่านหลักฐานจาก Cloudflare
- `npm run build`, `git diff --check`, Wrangler dry-run staging/production ผ่าน; build ตรวจ manifest ของไฟล์ 389 รายการ รวม 39,066,895 bytes
- RNG ของรางวัลจริงใช้ `crypto.getRandomValues` และเก็บผลสุ่มส่วนตัวฝั่ง server; seed สาธารณะใช้เฉพาะ simulation การต่อสู้ ส่วน deterministic reward fixture ใช้เฉพาะ admin harness ที่ไม่ให้เงินจริง/อันดับ
- ปิดการเผยผลสุ่มที่ยังไม่ได้รับผ่าน account export และ interrupted-wave state แล้ว โดยกรองเฉพาะสำเนาที่ส่งออก ไม่แก้ฐานข้อมูลหรือรางวัลที่รับแล้ว; online-server + authoritative battle regressions ผ่าน 49/49 หลังแก้

## Production security configuration ที่เตรียมไว้

- สร้าง Turnstile Managed widget แยก production: sitekey `0x4AAAAAAGq0OkYeT2usaQgW`, จำกัด hostname ของ production เท่านั้น, pre-clearance ปิด
- Production Worker เก็บ `TURNSTILE_SECRET_KEY`, `ADMIN_IDENTITIES`, `ALLOWED_IDENTITIES` แบบ Secret สำเร็จ; owner identity ใช้ `github:294042780`
- ค่าข้างต้นเป็นการเตรียมบริการเท่านั้น ยังไม่เปิด online/registration/battles/leaderboard และยังไม่ migration production

## Staging migration จริงและ branch สำหรับเผยแพร่

- เปิด PR #3: <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/3>, branch `feature/github-online-alpha`, initial HEAD `41f2bf5e806cd96c1ccf6ccca12617873ccaa90f`; Git tree `d14d8f4cdd33748ee70892e919a625476ca2928e` ตรงกับ snapshot ที่ตรวจในเครื่อง
- Cloudflare staging เปลี่ยน source branch เป็น `feature/github-online-alpha` และบันทึกแล้ว; production ยังคง `main`
- Migration run <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48793792399> สำเร็จ: encrypted backup artifact finalize เวลา 20:37:33 ประเทศไทย ก่อนเริ่ม migrations เวลา 20:37:36; `0001`, `0002`, `0003` สำเร็จทั้งหมด
- ตรวจ backup ที่ดาวน์โหลดจริง: ถอดรหัส RSA-OAEP/AES-GCM ด้วยกุญแจเดิมได้, restore ใน SQLite ชั่วคราวแล้ว `integrity_check=ok`, ไม่มี foreign-key violations; dump ก่อน migration แรกมี 0 ตาราง จึงยังไม่ใช่หลักฐานการกู้บัญชีผู้เล่น
- เก็บไฟล์ `zvt-staging-before-migrations-48793792399.zvtbackup` ให้เจ้าของแล้ว; SHA-256 `82d9b5626c66fd1936c1121369b0fd969c955d277c4564d618ebb912b3a276d6`; ไม่อัปโหลด plaintext/private key
- Post-migration restore-check <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48794328100> สำเร็จ; ดาวน์โหลดและถอดรหัส artifact จริงแล้วได้ 19 ตาราง, migrations ครบ 3 รายการ, integrity `ok`, foreign-key violations 0; players/player_state/auth_identities/transactions ยัง 0 ทั้งหมด จึงเป็นหลักฐานกู้ schema ว่าง ไม่ใช่เซฟผู้เล่นที่มีข้อมูล
- เก็บไฟล์ `zvt-staging-after-migrations-48794328100.zvtbackup` แล้ว; SHA-256 `7e50072d7854bfda099ba58042476065ea013e763251a2da273019692f225985`
- เตรียมเปิด `ONLINE_ENABLED=true` เฉพาะ staging หลัง migration สำเร็จ; คง `BETA_ONLY=true`, `REGISTRATION_OPEN=false` และ allowlist/admin เฉพาะเจ้าของ จึงไม่ใช่เปิดรับสมัครทั่วไป และ battle/leaderboard ยังปิด
- Game checks รอบแรก `48793432642`: Unit/build/Cloudflare ผ่าน แต่ desktop/mobile shard 2 พบ content overlay ถูก stylesheet เกมซ่อน จึงแก้ specificity และ selectors ของ fixtures; focused startup/zoom 8/8 และ Chromium SW/IndexedDB 6/6 ผ่านหลังแก้ ต้องรอ CI ของ HEAD ใหม่ก่อนรวม PR
- ตรวจเพิ่มเติมพบ Legacy BFCache ถูก bootstrap สั่ง reload จนทดสอบเสียงหลังกลับเข้าเกมไม่ผ่าน; แก้ให้ Legacy ที่ init เสร็จเก็บ heap/audio ส่วน Online และ startup ที่ยังไม่เสร็จยังกลับผ่าน live gates; focused startup/zoom/audio 10/10 และ SW/IndexedDB 7/7 ผ่าน
- Wrangler export เคยพิมพ์ URL ชั่วคราวสำหรับ SQL ลง private job log ของสองรอบที่ยังไม่มีผู้เล่น; แก้ export subprocess ให้เก็บและทิ้ง stdout/stderr พร้อม generic error เพื่อไม่เก็บ URL นี้ในรอบต่อไป; backup regression 3/3 ผ่าน ไม่ลบประวัติเดิม
- แก้ scheduled backup ให้เลือก `STAGING` credential prefix เมื่อไม่มี workflow inputs ตามเวลาอัตโนมัติ; production ยังคงต้องเลือกโดยผู้ดำเนินการ

## งานแอดมินที่เจ้าของเพิ่ม

- รับคำสั่งย้าย <https://github.com/tanawutmalirum29-ux/zbVStwpre> ไปบัญชีใหม่ พร้อมปรับปรุง/deploy หน้าแอดมินและพรีวิวหลายขนาดจอ
- ตรวจ source main ที่ `c4a08e088840ec4e49f5b599ea05d0c138e2fec4`; งานย้าย/ปรับปรุงกำลังดำเนินต่อ ต้องใช้สิทธิ์เจ้าของและ API ที่มีการตรวจสอบจริงสำหรับคำสั่งเซิร์ฟเวอร์

## Staging runtime ที่ตรวจจากบริการจริงหลัง HEAD 9dd146f

- วันที่ 11 ธันวาคม 2026 เวลา 20:52–20:57 ประเทศไทย: Cloudflare แสดง active version `8c838b5e-fee7-4b0b-ae07-589ac17d8034` traffic 100%, build `cea3db32-f25a-421b-8676-a413cb2f8f2e` สำเร็จจาก commit `9dd146fd58adb4b1c8dd4068b7119fbdd5041899`
- `/api/status` จริงตอบ HTTP 200, environment `staging`, `configured=true`, `onlineEnabled=true`, GitHub พร้อม, Google ไม่พร้อม, registration/battles/leaderboard ยังปิด
- หน้า HTML live SHA-256 `c0f5de21e98f83f8f6b74432d355900c41a2ebfc7217a07b9167f4d24e8738bf` ตรงไฟล์ที่ตรวจ; public manifest bytes SHA-256 `2d5035d3fbdf3712cc0ff870d3abe5b79793eeef28180d52fbc0dc3fdc9bc1dd`, 94,481 bytes (ต่างจาก digest ของ signed manifest payload ตามนิยาม)
- ส่ง marker ที่ไม่ใช่ความลับใน query ของ `/api/status`; ตรวจ event ใน Cloudflare Observability ของ ray `a684f7af39d6a1f7` พบ URL และ message ตัด query ออกทั้งหมด ไม่มี marker/code/state ใน request URL ที่เก็บ
- Event เดียวกันแสดง `$workers.cpuTimeMs=4`, `$workers.wallTimeMs=271`; เป็นค่า status request เพียงครั้งเดียว ไม่ใช่ battle CPU benchmark และไม่ใช่หลักฐานผ่าน battle release gate
- Game checks ของ HEAD นี้คือ run `48795433243`; กำลังตรวจผลครบทุก shard ก่อนรวม PR #3
- เริ่ม GitHub Importer สำหรับ `thanawutmalirum29-creator/zbVStwpre` แบบ Private และเพิ่ม repository นี้ให้ ChatGPT Connector เฉพาะรายการที่เลือก; ต้องตรวจ SHA/ทุก branch หลัง import จบก่อนนับว่าย้ายประวัติครบ

## การตรวจ GitHub จริงและแก้ startup จากบริการจริง

- Turnstile จริงอนุญาตให้ดำเนินการ แล้ว GitHub แสดง `Public data only` สำหรับ OAuth App ของ Staging; เลือกบัญชีเจ้าของและอนุญาตจริงแล้วกลับสู่ `/?auth=github` โดยไม่มี Session Token ใน URL
- ยังไม่นับว่า Cloud Save/หลายอุปกรณ์ผ่าน เพราะหลัง callback พบ Service Worker ยังเปิดไม่ได้
- ตรวจ HTTP จริงพบ Cloudflare Static Assets ตอบ `307` สำหรับ `/index.html` แต่ `/` และ bootstrap assets ตอบ `200`; การ install SW เดิมห้าม redirect จึงล้มเหลว แก้ให้ดึง public root โดยตรงแต่เก็บ cache key `/index.html` เดิม และยังห้าม redirect
- Chromium SW/IndexedDB 7/7 ผ่านหลัง fixture จำลอง canonical redirect ตามบริการจริง รวม offline Legacy, reconnect, integrity rejection, rollback และ Range resume
- iPad run `48795433243` ล้มเหลว 3 กรณีเพราะ service worker ของ WebKit ส่ง `/api/status` ข้าม Playwright route mock ไปยัง local server ที่ปิด Online; แก้ fixture เป็น local HTTP API ต้นทางเดียวกับชุด signed content โดยไม่ข้าม SW หรือข้าม assertion เดิม
- ทั้ง 3 กรณีผ่าน Chromium จริงพร้อมยืนยัน SW คุมหน้าและ status เดินทางถึง fixture มากกว่าหนึ่งครั้ง; ยังต้องรอ iPad/WebKit Actions ของ commit ถัดไป
