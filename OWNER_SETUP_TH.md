# ตั้งค่าเว็บไซต์เกมและบัญชีผู้เล่น

เอกสารนี้ใช้กับ repository [thanawutmalirum29-creator/ZombiesVsTowers](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers) เท่านั้น เว็บไซต์นี้มีเกม, บัญชีผู้เล่น และ API ของผู้เล่น ระบบควบคุมเจ้าของอยู่ใน [zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) แยก repository, Worker, origin และเซสชัน

หน้า `/admin`, `/api/admin/*`, `/console/*` และ `/backup-tools.html` ไม่ใช่บริการของเกมอีกต่อไป คู่มือระบบเจ้าของและงานฐานข้อมูลอยู่ที่ [Owner Control Setup](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/OWNER_CONTROL_SETUP_TH.md) และ [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md)

## 1. สถานะและขอบเขต

- Production ใน config ยัง `ONLINE_ENABLED=false`, สมัครทั่วไปปิด, โฆษณา OFF, battles/leaderboard ปิด
- Staging เปิดเฉพาะ Online Alpha สำหรับตัวตนที่อยู่ในรายชื่อทดสอบ บัญชี GitHub จริงผ่านขั้นตอน login แล้วตามหลักฐานใน [ONLINE_MASTER_PROGRESS_TH.md](ONLINE_MASTER_PROGRESS_TH.md) การมีโค้ดหรือผล unit test ไม่ใช่หลักฐานว่า deployment ล่าสุดผ่านทุกรายการ
- Google เป็นทางเลือก ปุ่มไม่แสดงเมื่อไม่ได้ตั้ง `GOOGLE_CLIENT_ID` ไม่จำเป็นต้องเปิด Google เพื่อใช้ GitHub
- ผลต่อสู้ออนไลน์ยังมี compiled evidence gate จึงเปิดไม่ได้ด้วยการเปลี่ยน environment flag เพียงอย่างเดียว ไม่มีการรับรางวัลจากคำตอบ client ที่ยังพิสูจน์ไม่ได้
- Legacy เก็บเซฟใน browser ตาม origin ส่วน Online ใช้สถานะจาก D1 ไม่มีการอัปโหลดเซฟเก่าหรือรวมบัญชีอัตโนมัติ

ค่าใช้จ่าย: ขั้นตอนนี้ไม่ต้องเปิด paid plan หรือเพิ่มบัตรเพื่อเปิดฟีเจอร์ในโค้ด ข้อความนี้ไม่ได้ยืนยันยอด Billing ของบัญชีเจ้าของ ตรวจ usage และ Billing ของบัญชีจริงก่อนเปิดทั่วไป; ดู [ขอบเขตผู้ให้บริการ](docs/PROVIDER_LIMITS_TH.md)

## 2. ปลายทางที่ตั้งไว้

| Environment | Worker / origin | D1 binding `DB` |
| --- | --- | --- |
| Production | `zombiesvstowers` — `https://zombiesvstowers.thanawutmalirum29.workers.dev` | `zombiesvstowers-production` |
| Staging | `zombiesvstowers-staging` — `https://zombiesvstowers-staging.thanawutmalirum29.workers.dev` | `zombiesvstowers-staging` |
| Local | `zombiesvstowers-development` — `http://localhost:8787` | ฐาน local เท่านั้น |

ค่าจริงอยู่ใน [wrangler.jsonc](wrangler.jsonc) อย่าสร้างฐานซ้ำเพราะคู่มือเก่าระบุว่าไม่มี binding และอย่านำ Staging UUID ไปใส่ Production การย้าย GitHub repository ไม่ย้าย secret, D1, OAuth App หรือ localStorage อัตโนมัติ

## 3. เชื่อม GitHub กับ Workers Builds

1. เปิด [Cloudflare Dashboard](https://dash.cloudflare.com/) และเลือกบัญชีใหม่ที่มี Workers ด้านบน
2. **Workers & Pages → Worker เป้าหมาย → Settings → Builds** ตรวจ Git Repository เป็น `thanawutmalirum29-creator/ZombiesVsTowers`, production branch เป็น `main`, root directory เป็น `/`
3. ถ้ารายการ repository private ไม่ปรากฏ ให้ตรวจสิทธิ์ Cloudflare GitHub integration ของบัญชีเจ้าของและอนุญาตเฉพาะ repository ที่ต้องใช้งาน ไม่ต้องเปิด repository เป็น public
4. Build command: `npm run build`
5. Deploy command ของ Production: `npx wrangler deploy --env=""`; ของ Staging: `npx wrangler deploy --env staging`
6. หลัง build สำเร็จ ตรวจ commit และ deployment ใน Dashboard แล้วเปิด origin จริงของเป้าหมาย ไม่ใช้ชื่อ GitHub เดา subdomain

Production ของ repository เกมใช้ top-level config; ไม่มี `env.production` ให้เลือก ต่างจาก repository ผู้ดูแลที่ใช้ `env.production` การ build ตรวจลายเซ็นและ inventory ของ content ก่อนสร้าง `dist/`; ถ้าตรวจไม่ผ่านให้แก้ release ที่ลงนามอย่างถูกต้อง ไม่ข้ามการตรวจ

อ้างอิง [Workers Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/) ซึ่งระบุเมนู Settings → Builds และการอนุญาต Git provider

## 4. ค่าของ Worker เกม

ตั้งผ่าน **Worker → Settings → Variables and Secrets** ให้ตรง environment และเก็บ public config ใน Wrangler ให้ตรงค่าที่ตั้งจริง การ deploy รอบต่อไปไม่ควรย้อนค่าที่แก้เฉพาะ Dashboard ดู [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

| ชื่อ | ชนิด / ค่า | หน้าที่ |
| --- | --- | --- |
| `ENVIRONMENT` | Text: `staging` / `production` | แยกพฤติกรรมทดสอบ |
| `APP_ORIGIN` | Text: HTTPS origin จากตาราง ไม่มี `/` ท้าย | ตรวจ origin และ callback |
| `ONLINE_ENABLED` | Text: `true` เฉพาะ Staging ที่พร้อม | สวิตช์ API ผู้เล่น |
| `REGISTRATION_OPEN` | Text: `false` | ปิดสมัครทั่วไป |
| `BETA_ONLY` | Text: `true` | ต้องอยู่ในรายชื่อทดสอบ |
| `ALLOWED_IDENTITIES` | Secret: `github:<numericID>` หรือ `google:<sub>` คั่นด้วย comma | รายชื่อผู้เล่นที่ได้รับเชิญ |
| `ALLOWED_GOOGLE_SUBS` | Secret เฉพาะกรณีมีค่าเก่า | รายชื่อ Google เดิม; ไม่ให้สิทธิ์ GitHub เลขตรงกัน |
| `GITHUB_CLIENT_ID` | Text จาก OAuth App ของ environment | public identifier |
| `GITHUB_CLIENT_SECRET` | Secret จาก OAuth App เดียวกัน | แลก authorization code บน Worker |
| `GOOGLE_CLIENT_ID` | Text ว่างจนตั้ง Google | เปิดทางเลือก Google GIS |
| `TURNSTILE_SITE_KEY` | Text จาก widget ของเว็บไซต์เกม | เรียก widget ใน browser |
| `TURNSTILE_SECRET_KEY` | Secret คู่กับ site key | ตรวจ token บน Worker |
| `SESSION_TTL_SECONDS` | Text: ค่าเริ่มต้น `604800` | อายุ session สูงสุด 7 วัน |
| `MAX_PLAYERS` | Text: ค่าเริ่มต้น `250`, สูงสุดที่โค้ดยอมรับ `1000` | เพดานบัญชีต่อฐาน |
| `MAINTENANCE` | Text: `false` ตามปกติ | หยุดรายการใหม่ตาม policy |
| `BATTLES_ENABLED`, `LEADERBOARD_ENABLED` | Text: `false` | คงปิดจนผ่านเกณฑ์จริง |
| `ADS_MODE` | Text: `OFF` | ไม่มีโฆษณาจริงอัตโนมัติ |
| `ADS_APPROVED` | Text: `false` | ยังไม่รับรอง provider จริง |
| `ANALYTICS_ENABLED` | Text: `false` หากไม่มี binding เพิ่มเติม | Analytics Engine เป็นทางเลือก; ไม่ต้องสมัคร paid เพื่อเปิดเกม |

เกมไม่อ่าน `ADMIN_IDENTITIES`, `ADMIN_GOOGLE_SUBS` หรือ player role เพื่อให้สิทธิ์พิเศษอีกต่อไป ไม่ต้องใส่ secret เหล่านี้ในเกม

**เงื่อนไขบัญชีใหม่:** เมื่อ `BETA_ONLY=true` ผู้ได้รับเชิญใน `ALLOWED_IDENTITIES` สร้างบัญชีผู้เล่นได้แม้ `REGISTRATION_OPEN=false` แต่ยังต้องผ่าน `game_configuration.registrationOpen`, maintenance/budget policy, เพดานบัญชี และ 100 สมัครต่อวัน UTC ไม่มีข้อยกเว้นสำหรับเจ้าของ บัญชีเดิมเข้าใหม่ได้แม้ปิดรับสมัคร หากยังได้รับสิทธิ์และไม่ถูกระงับ

## 5. GitHub login ของผู้เล่น

ใช้ OAuth App แยกจากระบบเจ้าของและแยก Staging/Production ที่สร้างไว้แล้ว ตรวจที่ **GitHub → Settings → Developer settings → OAuth Apps**

| App | Client ID สาธารณะ | Homepage / callback |
| --- | --- | --- |
| Staging game | `Ov23liOscaUVu5APahhF` | Staging origin `/` และ `/api/auth/github/callback` |
| Production game | `Ov23liQbwBCU7zUwjRRU` | Production origin `/` และ `/api/auth/github/callback` |

หากต้องสร้างใหม่ ให้กรอก Application name ที่แยก environment, Homepage URL ตามตาราง และ Authorization callback URL เป็น origin ตามด้วย `/api/auth/github/callback` ไม่เปิด Device Flow สำหรับเว็บนี้ คัดลอก Client ID ไป Text variable และ Client Secret ไป Secret ของ Worker เป้าหมายเท่านั้น ไม่ส่งในแชต/Issue/PR

โค้ดขอเฉพาะ public identity, ตรวจ state/PKCE S256 และรับ numeric GitHub ID หลัง token exchange ไม่ใช้ username/email เป็นสิทธิ์ ไม่เก็บ access token เป็น session และไม่รับ grant ที่ติด scope กว้างจากแอปเก่า ดู [สร้าง OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) และ [Authorization flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)

ผู้ที่ยังไม่มีสิทธิ์ทดสอบจะได้รับรหัสตัวตนที่ server ตรวจแล้วในผล login ของตนเอง เจ้าของนำเฉพาะ `github:<numericID>` หรือ `google:<sub>` ไปใส่ `ALLOWED_IDENTITIES` ไม่ใช้ authorization code, access token, email หรือค่า Player ID แทน provider identity

## 6. Turnstile ของเกม

1. Cloudflare → **Turnstile → Add widget** หรือเปิด widget เดิมของ environment
2. เลือกโหมด **Managed**, ตั้งชื่อแยกเกม Staging/Production และใส่ hostname จริง เช่น `zombiesvstowers-staging.thanawutmalirum29.workers.dev` ไม่มี scheme หรือ path
3. คัดลอก Sitekey ไป `TURNSTILE_SITE_KEY` และ Secret key ไป `TURNSTILE_SECRET_KEY` ของ Worker เกมเดียวกัน
4. หน้าเกมส่ง action `login`; Worker ตรวจ success, hostname, action และเวลา token ก่อนอนุญาต login ห้ามใช้ widget ผู้ดูแลที่มี action `admin_login` แทน
5. ตรวจหน้าเกมว่า widget โหลดได้และการเข้าสู่ระบบจริงสำเร็จ ผล mocked tests ไม่ใช่ผลตรวจ token ของผู้ให้บริการจริง

ดู [สร้าง widget ผ่าน Dashboard](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) และ [การตรวจ token ฝั่ง server](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

## 7. Google เป็นทางเลือก

ถ้าจะเปิด Google ให้สร้าง OAuth client แบบ **Web application** ใน Google Auth Platform/Google Cloud ของเจ้าของ ใส่ **Authorized JavaScript origins** เป็น origin เกมที่ใช้จริง แล้วคัดลอก Client ID ไป `GOOGLE_CLIENT_ID` ไม่ต้องใส่ Google client secret สำหรับ GIS ID-token flow นี้ ตรวจ Branding/Audience/ผู้ทดสอบตามสถานะ project ใน Console

อ่าน [Google Identity Services setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) ก่อนส่งตรวจ แอป Android เปิด browser context ผ่าน TWA; อย่านำ OAuth ไปใส่ embedded WebView

Google `sub` และ GitHub numeric ID เป็นคนละ namespace ไม่มีการรวมบัญชีจาก email ที่เหมือนกัน รุ่นนี้ `accountLinking=false`; การ login ต่าง provider อาจเป็นคนละ Player ID ไม่ควรสัญญาว่าเชื่อมบัญชีได้แล้ว

## 8. ฐานข้อมูลและเปิด Staging

งาน remote migration/export/restore-check ทำจาก repository ผู้ดูแลเท่านั้น ตาม [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) ต้องมี encrypted backup ที่ upload สำเร็จก่อน migration ไม่แก้ applied migrations 0001–0003 และไม่ใช้ production DB ทดสอบ

ลำดับตรวจหลังตั้งค่าครบ:

1. เปิด `/api/status` ดู environment, `onlineEnabled`, `configured`, maintenance และ version contract; ไม่ควรมี secret
2. เปิด Online Alpha ผ่านตัวตรวจ content ให้ดาวน์โหลด/ตรวจลายเซ็นสำเร็จก่อนเข้าเกม
3. ใช้บัญชี GitHub ที่เชิญไว้ ยืนยัน Turnstile และตรวจว่ากลับเกมพร้อม Player ID ของเดิม
4. เปลี่ยนชื่อจากเมนูบัญชี รีโหลดและเข้าใหม่อีกเครื่อง ตรวจชื่อ/ยอด/Player ID จาก server
5. ทดสอบ logout และ logout-all, ปฏิเสธบัญชีนอกรายชื่อ, session expiry, network interruption และการกู้รายการที่ยังไม่ทราบผล
6. ตรวจ export/delete เฉพาะบัญชีทดสอบที่ตั้งใจลบ ไม่ลบบัญชีเจ้าของเพื่อทดสอบ
7. เก็บ commit, Worker version, วันที่, ผลจริง และข้อจำกัดในรายงานหลักฐาน; อย่าเท่ากับ local unit/load tests

## 9. พัฒนาในเครื่องและประตูเปิดทั่วไป

```sh
npm ci
npm test
npm run build
npm run db:migrate:local
npm run dev:online
```

ฐาน local แยกจาก remote และ automated auth tests ใช้ provider fixtures เท่านั้น สำหรับการเปลี่ยน signed content ให้ทำตามขั้นตอน release ของโครงการ ไม่แก้ manifest/signature เพื่อให้ผ่าน test

ก่อนเปิดทั่วไปยังต้องมีหลักฐาน battle parity/CPU, กติกา recovery/idempotency ที่ผ่านจริง, ทดสอบ deployment/provider ของเป้าหมาย, backup ของข้อมูลที่มีผู้เล่นและขั้นตอนกู้คืนที่ทดลองแล้ว, รวมถึงช่องทางติดต่อสาธารณะที่เจ้าของกำหนด Privacy/Terms ปัจจุบันยังเป็นร่าง Staging; repository private Issues ใช้ได้เฉพาะผู้ร่วมงาน ไม่ใช่ช่องทางผู้เล่นทั่วไป

ดู [OWNER_OPERATIONS_TH.md](OWNER_OPERATIONS_TH.md), [ONLINE_MASTER_PROGRESS_TH.md](ONLINE_MASTER_PROGRESS_TH.md), [Android signing](android/README.md) และ [battle verification](docs/BATTLE_VERIFICATION_TH.md)
