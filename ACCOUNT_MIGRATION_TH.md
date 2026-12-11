# ย้าย ZombiesVsTowers ไปบัญชี GitHub และ Cloudflare แยก

> **เอกสารประวัติ — หมายเหตุเพิ่มวันที่ 11 ธันวาคม 2026 (Asia/Bangkok)**
>
> เนื้อหาด้านล่างบันทึกการย้ายบัญชีและสถานะ ณ deployment แรกที่ระบุ จงอ่าน commit, Worker version, ข้อจำกัดและผลทดสอบเป็นหลักฐานของช่วงนั้น ไม่ใช่สถานะล่าสุดหรือคำสั่งปฏิบัติการปัจจุบัน

หลังบันทึกนี้ โครงการเพิ่ม GitHub Online Alpha และแยกระบบเจ้าของทั้งหมดไป repository [zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) เว็บไซต์เกมไม่มีหน้า/API ผู้ดูแลหรือ `/backup-tools.html` อีกแล้ว ข้อความเก่าที่ระบุว่า Staging ยังไม่มี origin, ยังไม่มี D1/OAuth หรือให้สร้าง backup key/รัน operations จากเกม เป็นข้อมูลตามช่วงย้ายเดิม ไม่ควรทำซ้ำตามข้อความนั้น

สำหรับงานปัจจุบัน ใช้ [ตั้งค่าเกม](OWNER_SETUP_TH.md), [ปฏิบัติการผู้เล่น](OWNER_OPERATIONS_TH.md), [สถาปัตยกรรมปัจจุบัน](SERVER_ARCHITECTURE.md), [ตั้งค่าระบบเจ้าของ](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/OWNER_CONTROL_SETUP_TH.md) และ [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) ตรวจ deployment/provider จริงล่าสุดใน [ONLINE_MASTER_PROGRESS_TH.md](ONLINE_MASTER_PROGRESS_TH.md)

เนื้อหาและหมายเลขหลักฐานเดิมต่อจากเส้นคั่นนี้คงไว้เพื่อการตรวจย้อนหลัง การเพิ่มหมายเหตุไม่ได้เปลี่ยนผลในอดีตให้เป็นผลของ release ใหม่

---


## สถานะที่ทำแล้ว — 11 ธันวาคม 2026

- ย้ายโค้ดและประวัติ `main` เข้า repository ใหม่และรวม PR #1 แล้ว (`d4be34866c380993db125e0638d0ce3d7c97221e`)
- เชื่อม Workers Builds กับ `thanawutmalirum29-creator/ZombiesVsTowers` ใน Cloudflare บัญชีใหม่แล้ว สาขา production คือ `main`
- เผยแพร่เกมที่ [https://zombiesvstowers.thanawutmalirum29.workers.dev/](https://zombiesvstowers.thanawutmalirum29.workers.dev/) สำเร็จครั้งแรกด้วย Worker version `4197213b-ae6e-46e4-802d-5fdaf3e4450c`
- ตั้ง production `APP_ORIGIN` เป็น URL จริงนี้แล้ว และปิด version preview URLs ใน config; staging ยังรอ origin ของ Worker staging จริง
- เกม Legacy เปิดเล่นได้ ส่วน Google Login/D1/Turnstile ยังไม่ได้เปิดให้ผู้เล่น: Google Cloud Console ตอบ HTTP 403 ในเบราว์เซอร์ที่ใช้ตั้งค่าครั้งนี้ จึงยังสร้างและทดสอบ Google client จริงไม่ได้
- เก็บ `ONLINE_ENABLED=false`, `ADS_MODE=OFF` และข้อจำกัดการต่อสู้ออนไลน์ตามเดิม การ Deploy เกมสำเร็จไม่ใช่การผ่าน gate ของระบบออนไลน์

ขั้นตอนด้านล่างเป็นคู่มือสำหรับตรวจการตั้งค่าและดำเนินงานที่ยังเหลือ ไม่ต้องสร้าง Worker production ซ้ำ

จัดทำวันที่ 11 ธันวาคม 2026 · เวลาอ้างอิง Asia/Bangkok

## ขอบเขตของชุดย้าย

- Repository ต้นทาง: https://github.com/tanawutmalirum29-ux/ZombiesVsTowers
- Repository ปลายทางที่เจ้าของระบุ: https://github.com/thanawutmalirum29-creator/ZombiesVsTowers
- ต้นทางที่ใช้เตรียมชุดย้าย: commit `1ffc7b4df1f1fa9230c8507eb1344341d33de38c`
- รวมเกม ภาพ เสียง source ของ Worker, migration, tests, workflows และคู่มือ Online Foundation
- ค่าเริ่มต้นยังเป็น `ONLINE_ENABLED=false`, `REGISTRATION_OPEN=false`, `ADS_MODE=OFF`
- การต่อสู้ออนไลน์ อันดับแข่งขัน การชำระเงินจริง และรางวัลโฆษณาที่เพิ่มทรัพยากรยังปิดตามรายงานเดิม

การคัดลอก source ไม่ย้าย Cloudflare account, Worker, D1, Turnstile, Google OAuth, GitHub Actions Secrets/Variables, PR หรือประวัติ Actions ตามไปด้วย รายงาน PR/CI ของต้นทางเก็บ URL เดิมไว้เป็นหลักฐาน ไม่เปลี่ยนเลข PR ให้ดูเหมือนเกิดใน repository ใหม่

## 1. ให้ GitHub เข้าถึง repository ใหม่

ตรวจว่าเข้าสู่บัญชี `thanawutmalirum29-creator` แล้วเปิด repository ปลายทางได้

หากการเชื่อมต่อใน ChatGPT ตอบ 404 ทั้งที่เจ้าของเปิด repo ได้ ให้เปิด GitHub → **Settings → Applications → Installed GitHub Apps → Configure** ของแอปที่เชื่อมกับ ChatGPT แล้วเลือกให้เข้าถึง `ZombiesVsTowers` โดยเฉพาะ การตอบ 404 อาจหมายถึงไม่มีสิทธิ์ ไม่ได้ยืนยันว่า repo ไม่มีอยู่ ไม่ต้องเปลี่ยน visibility เป็น Public เพื่อแก้ปัญหานี้

เมื่อ source อยู่ใน repo ใหม่ ให้เปิด **Actions → Game checks** ตรวจ commit ที่จะนำขึ้นเว็บ ต้องผ่าน unit/build และ browser jobs หากเป็น private repository ให้ตรวจ allowance และงบ Actions ของบัญชีใหม่ที่ **Billing → Budgets and alerts** รวมตัวเลือก **Stop usage when budget limit is reached** การตั้งแจ้งเตือนอย่างเดียวไม่หยุดการใช้งานหรือค่าใช้จ่าย ไม่เปิดการใช้จ่ายเพิ่มเพื่อให้รัน CI และไม่สมมติจำนวน allowance ก่อนตรวจแผนจริง

อ้างอิง: [GitHub REST troubleshooting](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api), [GitHub budgets](https://docs.github.com/en/billing/how-tos/set-up-budgets)

## 2. เปิดเกมเดิมบน Cloudflare ใหม่ก่อน

ขั้นนี้ใช้เกม Local/Legacy และยังไม่ต้องสร้าง D1, Google Client หรือ Turnstile เพื่อให้หน้าเกมเล่นได้

1. เข้า https://dash.cloudflare.com/ และเลือกบัญชีใหม่ที่ต้องการใช้ดูแลเกมนี้
2. ตรวจ **Billing / Subscriptions** ว่า Workers เป็น Free ไม่กด Upgrade หรือสมัครบริการเสียเงิน
3. เปิด **Workers & Pages → Create application → GitHub**
4. ติดตั้ง/อนุญาต **Cloudflare Workers & Pages GitHub App** กับบัญชี `thanawutmalirum29-creator` และเลือก repository `ZombiesVsTowers`
5. ถ้ามี Worker ในบัญชีใหม่อยู่แล้ว ใช้ **Worker → Settings → Builds → Connect** แทนการสร้างซ้ำ
6. ตั้งค่าตามตาราง แล้ว deploy

| ช่อง | ค่า |
| --- | --- |
| Repository | `thanawutmalirum29-creator/ZombiesVsTowers` |
| Production branch | `main` |
| Worker name | `zombiesvstowers` |
| Root directory | `/` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy --env=""` |
| Build variable | `NODE_VERSION=24` |
| Online | คง `false` |
| Ads | คง `OFF` |

`wrangler.jsonc` กำหนด `assets.directory` เป็น `dist` แล้ว เส้นทางนี้คือ Workers พร้อม Static Assets ไม่ต้องเปิด workflow Pages หรือใช้ `npm run deploy` ซึ่งเป็นช่องทาง Pages เดิม

ค่าที่ใส่ใน Build variables ใช้ใน build container ส่วน runtime variables/secrets ตั้งใน **Worker → Settings → Variables and Secrets** ตามคู่มือตั้งค่า และต้องสอดคล้องกับ config ใน repo เพื่อไม่ให้ deployment ถัดไปแทนค่าที่ตั้งไว้

อ้างอิง: [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/), [GitHub integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/), [Build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [Node version](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)

## 3. ใช้ URL ใหม่ที่ Cloudflare ให้จริง

หลัง deploy ให้คัดลอก URL จากหน้า Worker รูปแบบคือ `https://<worker-name>.<account-subdomain>.workers.dev`

**ชื่อ account subdomain ของ Cloudflare ไม่จำเป็นต้องตรงกับ username GitHub** หลัง Deploy จริง production ใช้ `https://zombiesvstowers.thanawutmalirum29.workers.dev` และบันทึกใน `APP_ORIGIN` แล้ว ส่วน staging ยังเว้นว่างจนกว่าจะสร้างและตรวจ Worker staging จริง Development ยังคง `http://localhost:8787` อย่าใช้ production origin แทน staging หรือเดาชื่อจากบัญชี GitHub

- เปิดเกมจาก URL ใหม่ ต้องโหลดและเล่น Legacy ได้
- เปิด `<URL ใหม่>/api/config` ต้องตอบ `environment: production`, `onlineEnabled: false` และโฆษณา OFF
- เปิด `<URL ใหม่>/backup-tools.html` ได้ การ redirect ไป `/backup-tools` เป็นพฤติกรรมเส้นทาง HTML ของ Static Assets
- จด URL จริงไว้ใช้กับ `APP_ORIGIN`, Google Authorized JavaScript origins, Turnstile hostname และลิงก์นโยบายในขั้นออนไลน์

สำหรับการ deploy เกมแบบ OFF ครั้งแรก ให้ใช้ config ต้นฉบับ ไม่รัน `configure:online` ก่อนมี DB markers และ origin จริง เครื่องมือออนไลน์จะปฏิเสธ origin ที่ยังไม่กำหนด

อ้างอิง: [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)

## 4. เซฟเดิมเมื่อเปลี่ยนโดเมน

เซฟ Local อยู่ใน browser ของผู้เล่นและผูกกับ origin เว็บใหม่จะอ่าน localStorage ของเว็บเดิมไม่ได้ แม้ source เหมือนกันหรือใช้บัญชี Google เดียวกัน การ redirect URL อย่างเดียวไม่โอนข้อมูลนี้

**เก็บเว็บเดิมและ repository เดิมไว้ก่อน** ไม่ลบหรือบังคับ redirect จนมีวิธีย้ายเซฟที่ตรวจสอบแล้ว ผู้เล่นที่ยังมีเซฟอยู่สามารถกลับไปใช้ URL เดิมได้

โค้ด foundation ต้นทางมีฟังก์ชันส่งออก Legacy แต่ยังไม่มีหน้าต่างนำเข้า JSON Legacy ที่ใช้งานครบ และตัวเปิดหน้าบัญชีถูกซ่อนขณะ Online OFF จึงไม่ควรประกาศให้ผู้เล่นส่งออกแล้วนำเข้าบนเว็บใหม่ทันที การย้ายความคืบหน้าต้องเพิ่ม/ทดสอบ flow ส่งออกบน origin เดิมและนำเข้าเฉพาะ Legacy บน origin ใหม่ก่อน โดยสำรองก่อนแทนข้อมูล

ห้ามนำเงิน เพชร หรือไอเทมในไฟล์ Legacy ไปยืนยันเป็นทรัพยากรของบัญชีออนไลน์

อ้างอิง: [HTML Standard — localStorage และ origin](https://html.spec.whatwg.org/multipage/webstorage.html#the-localstorage-attribute)

## 5. ตั้งค่าบัญชีออนไลน์บนบัญชีใหม่ภายหลัง

ทำตาม [OWNER_SETUP_TH.md](OWNER_SETUP_TH.md) โดยเริ่ม staging ก่อน เมื่อจะใช้ส่วนบัญชี/ธุรกรรมออนไลน์:

Workflow ฐานข้อมูลใช้ Secrets และ Variables ระดับ repository จึงไม่ต้องสร้าง GitHub Environments สำหรับ private repository บน GitHub Free และไม่ต้องเปลี่ยน repo เป็น Public หรืออัปเกรดแผนเพื่อทำตามขั้นตอนนี้ การเลือก staging/production อยู่ที่ input ของ workflow ซึ่งเลือกเฉพาะชุด `STAGING_` / `PRODUCTION_` ที่กำหนดไว้

1. สร้าง D1 staging และ production ใน Cloudflare ใหม่แยกกัน ใช้ Database ID และชื่อจริงของบัญชีนี้
2. ใน repo ใหม่เปิด **Settings → Secrets and variables → Actions → Variables → New repository variable** ใส่ `STAGING_D1_DATABASE_ID`, `STAGING_D1_DATABASE_NAME`, `PRODUCTION_D1_DATABASE_ID`, `PRODUCTION_D1_DATABASE_NAME` พร้อม `STAGING_APP_ORIGIN` และ `PRODUCTION_APP_ORIGIN` ตามตารางในคู่มือ **ก่อนรัน workflow ฐานข้อมูล** ใช้ HTTPS origin จริงของ Worker นั้นที่คัดลอกจาก Dashboard หลัง deploy แบบ OFF ไม่มี path/query/fragment หรือ `/` ท้าย และไม่ใช้ staging URL ใน production เพิ่มค่าตรวจสอบอิสระอีกคู่ชื่อ `PRODUCTION_DATABASE_ID` และ `PRODUCTION_DATABASE_NAME` เป็นฐาน production จริงเสมอ ทั้ง staging และ production อ่านค่าคู่นี้ร่วมกัน: staging ต้องต่างจากคู่นี้ ส่วน production ต้องตรงทุกตัว
3. ในหน้า Actions settings เดิม ใช้แท็บ **Secrets → New repository secret** ใส่ `STAGING_CLOUDFLARE_ACCOUNT_ID` / `STAGING_CLOUDFLARE_API_TOKEN` และ `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` / `PRODUCTION_CLOUDFLARE_API_TOKEN` สำหรับบัญชีใหม่ให้ตรงฐานของแต่ละชุด อย่าใช้ token ของบัญชีเก่าแทนโดยไม่ตรวจปลายทาง
4. สร้างคู่กุญแจสำรองผ่าน `/backup-tools.html` เก็บ Private PEM กับเจ้าของ ใส่เฉพาะ Public PEM เต็มใน repository Variables `STAGING_BACKUP_PUBLIC_KEY` / `PRODUCTION_BACKUP_PUBLIC_KEY` ให้ตรงชุดที่จะใช้ ห้ามใส่ Private PEM ใน GitHub แม้เป็น secret
5. รัน **Actions → Online database operations** โดยเลือก `environment=staging`, `operation=migrate` และยืนยันชื่อฐาน staging ตรงทุกตัว งานต้อง export เข้ารหัสและอัปโหลด artifact `.zvtbackup` สำเร็จก่อนจึง apply migration ได้ ไม่มีข้อยกเว้นข้าม backup สำหรับฐานใหม่
6. สร้าง Google Web Client หรือใช้ client เดิมที่เจ้าของยังมีสิทธิ์ เพิ่ม **Authorized JavaScript origin** ของ Worker ใหม่ใน Google Auth Platform → Clients แล้วตั้ง `GOOGLE_CLIENT_ID` ให้ตรงกัน Flow ปัจจุบันเป็น JavaScript callback จึงไม่ต้องใช้ OAuth client secret ใน browser
7. สร้าง Turnstile widget ใน Cloudflare ใหม่ เลือก Managed และ hostname จริง ตั้ง `TURNSTILE_SITE_KEY` และ Secret `TURNSTILE_SECRET_KEY` เป็นคู่เดียวกัน
8. ตั้ง `APP_ORIGIN` ใน Build variables และ runtime configuration ของ Worker แต่ละ environment ให้ตรงกับ repository Variable `STAGING_APP_ORIGIN` หรือ `PRODUCTION_APP_ORIGIN` ในขั้นที่ 2 และตรงกับ Google origin / Turnstile hostname ชื่อที่เติม prefix ใช้เฉพาะ GitHub Actions; Workers Builds และ Worker runtime ใช้ชื่อเดิมตามคู่มือตั้งค่า
9. ตั้งผู้ดูแลและ beta allowlist ตาม subject ที่ server ตรวจแล้ว ทดสอบ Google/Turnstile จริง สองอุปกรณ์ การหมดอายุ และ recovery

ระหว่างเตรียมและย้ายบัญชีให้คง `ONLINE_ENABLED=false` และ `ADS_MODE=OFF` เปิด staging เพื่อทดสอบได้ต่อเมื่อเตรียมครบตามคู่มือตั้งค่า การรัน migration สำเร็จยังไม่ใช่เงื่อนไขให้เปิด production ออนไลน์

หากมีฐานออนไลน์จริงในบัญชีเก่า ต้องสำรองและย้าย SQL ไป D1 ของบัญชีใหม่พร้อมตรวจ Player ID, identities, state และ migration history การสร้างฐานว่างไม่ใช่การย้ายบัญชี และ cookie ของ hostname เดิมไม่ใช่ session บน hostname ใหม่

รหัสผ่าน, API token, Turnstile secret และ Private PEM ไม่ใส่ใน source, Issue, PR หรือแชท ให้กรอกที่ Secret/หน้าบัญชีเจ้าของโดยตรง

อ้างอิง: [GIS setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid), [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/), [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [D1 export/import](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

## 6. เกณฑ์ก่อนเลิกใช้บัญชีเก่า

- เว็บใหม่และ commit ที่ deploy ตรงกับ repo ใหม่ และ CI ผ่าน
- มีวิธีย้ายหรือรักษาเซฟเดิมที่ผู้เล่นเข้าถึงได้จริง
- ข้อมูลออนไลน์จริง (ถ้ามี) ถูกสำรอง ย้าย และทดลอง restore โดยยังรักษา Player ID
- Runtime secrets, repository-level Actions Secrets/Variables, Google origins และ Turnstile ของใหม่ตรวจแล้ว
- ตั้งช่องทางติดต่อผู้เล่น/นโยบายให้ตรงผู้ดำเนินการและ URL จริง; Issues ของ repo private ใช้ได้เฉพาะผู้ร่วมงานที่ได้รับสิทธิ์ ช่องทางติดต่อสาธารณะยังรอเจ้าของระบุและต้องพร้อมก่อนเปิดออนไลน์ทั่วไป
- ยังไม่เปิดเวฟออนไลน์ อันดับเงินจริง หรือ rewarded economy จนผ่าน gate ใน [BATTLE_VERIFICATION_TH.md](docs/BATTLE_VERIFICATION_TH.md)

เมื่อครบจึงพิจารณาหยุด deploy จากบัญชีเก่า การลบ Worker/ฐาน/บัญชีเดิมเป็นการตัดสินใจอีกขั้นที่ต้องตรวจข้อมูลและทางย้อนกลับก่อน
