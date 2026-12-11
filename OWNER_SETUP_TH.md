# คู่มือตั้งค่า ZombiesVsTowers สำหรับเจ้าของเกม

วันที่ตรวจเอกสารบริการ: **11 ธันวาคม 2026** เวลาอ้างอิงประเทศไทย (Asia/Bangkok)

คู่มือนี้ใช้กับ repository [thanawutmalirum29-creator/ZombiesVsTowers](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers) และบัญชี Cloudflare ใหม่ที่แยกจากโครงการเดิม เริ่มจาก [คู่มือย้ายไปบัญชีใหม่](ACCOUNT_MIGRATION_TH.md) เพื่อเตรียมสิทธิ์เชื่อม repository และค่าบริการของบัญชีใหม่ การย้ายโค้ดไม่คัดลอก Secrets, D1 หรือเซฟในเครื่องอัตโนมัติ

## สถานะที่ต้องเข้าใจก่อนเริ่ม

โค้ดชุดนี้วางรากฐานบัญชี Session ฐานข้อมูล และคำสั่งเศรษฐกิจสำหรับทดสอบใน staging ค่าเริ่มต้นของ production คือ **ออนไลน์ OFF / โฆษณา OFF** การต่อสู้ออนไลน์ อันดับแข่งขัน และการซื้อเงินจริงยังล็อกไว้จนมี verifier ที่ตรวจการเล่นได้และมีผลทดสอบบนบริการจริง

การกรอกบัญชีและฐานข้อมูลครบไม่ได้แปลว่าระบบต่อสู้ออนไลน์พร้อมเปิดให้ผู้เล่นจริง การเปิด flag ไม่สามารถทดแทน verifier ที่ยังขาดได้ ดูข้อจำกัดและหลักฐานจากผู้ให้บริการใน [PROVIDER_LIMITS_TH.md](docs/PROVIDER_LIMITS_TH.md)

ทำ staging ให้ผ่านก่อน production ใช้ฐานข้อมูลคนละตัวเสมอ ห้ามใช้ฐาน production รัน test, seed, mock ads หรือ load test

## 1. เตรียมบัญชีโดยยังไม่เปิดบริการเสียเงิน

| ขั้นตอน | เว็บไซต์ / เมนู | กรอกหรือคัดลอกอะไร | ใส่ที่ไหน / วิธีตรวจ | ค่าใช้จ่าย |
| --- | --- | --- | --- | --- |
| ตรวจ Cloudflare | [Cloudflare Dashboard](https://dash.cloudflare.com/) → เลือกบัญชีใหม่ → Billing / Subscriptions | ดูว่า Workers เป็น Free | ไม่กด Upgrade หรือเพิ่ม paid subscription; จด Account ID ใหม่ที่ใช้กับสำเนานี้ | Free ภายในโควตา |
| ตรวจ GitHub | [Repository ใหม่](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers) → Actions; บัญชี GitHub → Billing → Budgets and alerts | ดูผล Game checks ของ commit ที่จะใช้ และงบ Actions | ต้องผ่าน unit/build และ browser jobs; ใช้ runner มาตรฐานเดิม; ตรวจตัวเลือก **Stop usage when budget limit is reached** | ตรวจโควตาและงบของบัญชี; ไม่เปิดบริการเพิ่ม |
| เตรียม GitHub OAuth | [GitHub Developer settings](https://github.com/settings/developers) | OAuth App สำหรับเกม แยก staging/production | ใช้ public identity เท่านั้น ไม่ขอสิทธิ์ repository หรืออีเมลส่วนตัว | ไม่ต้องเปลี่ยนแผน GitHub เพื่อใช้ flow นี้ |
| Google ทางเลือก | [Google Cloud Console](https://console.cloud.google.com/) | บัญชีเจ้าของและชื่อโครงการ ถ้าต้องการเปิด Google | ใช้เฉพาะ Identity; เว้น `GOOGLE_CLIENT_ID` ได้เมื่อใช้ GitHub อย่างเดียว | ไม่เปิด VM หรือฐานข้อมูลแบบชำระเงิน |
| ข้อมูลติดต่อ | อีเมลที่เจ้าของตรวจจริง | อีเมลช่วยเหลือ, ชื่อผู้ดำเนินเกม, URL นโยบาย/เงื่อนไข | ต้องเป็นข้อมูลจริงก่อนเผยแพร่ให้ผู้เล่นหรือส่ง AdSense ตรวจ | ไม่มีค่าใช้จ่ายจากโค้ด |

รหัสผ่าน Google/Cloudflare, Turnstile secret, API token และข้อมูลรับเงินไม่ใส่ใน PR, Issue, source code หรือแชท ให้กรอกในหน้าเจ้าของบัญชี/Secret ที่ระบุโดยตรง Client ID และ Turnstile site key เป็นค่าที่เปิดเผยต่อ browser ได้ ส่วน secret key เปิดเผยไม่ได้

สำหรับ Actions ใน private repository ให้ตรวจงบที่ **Billing → Budgets and alerts** และตัวเลือก **Stop usage when budget limit is reached** ก่อนรันงาน การตั้งแจ้งเตือนอย่างเดียวไม่หยุดการใช้งานหรือค่าใช้จ่าย ตรวจ allowance และงบของบัญชีจริงโดยไม่สมมติจำนวนที่แผนให้มา ดู [GitHub budgets](https://docs.github.com/en/billing/how-tos/set-up-budgets)

## 2. สร้างฐานข้อมูลแยก environment

เข้า [Cloudflare Dashboard](https://dash.cloudflare.com/) → เลือก **บัญชีใหม่ของสำเนานี้** → **Storage & databases → D1 SQL database** (บางหน้าจอแสดง D1 SQL database โดยตรง) → **Create Database** ใช้ Database ID ที่สร้างในบัญชีใหม่นี้สำหรับขั้นตอนด้านล่าง

สร้างฐานดังนี้ หรือใช้ชื่อที่ตรงกับ `wrangler.jsonc` ใน commit ปัจจุบัน:

| Environment | ชื่อที่แนะนำ | ใช้ทำอะไร |
| --- | --- | --- |
| development | local emulator; ถ้าจำเป็นใช้ฐาน remote แยกชื่อ development | ทดลองโดยนักพัฒนา ไม่มีข้อมูลจริง |
| staging | `zombiesvstowers-staging` | ทดสอบ GitHub login, Google เมื่อเปิดใช้, recovery และผลก่อนเปิดจริง |
| production | `zombiesvstowers-production` | บัญชีผู้เล่นจริงเท่านั้น |
| restore check | สร้างชื่อแยกเมื่อจะทดลองกู้คืน | ห้ามชี้ Worker production มาที่ฐานทดลอง |

1. กรอกชื่อ → เลือก location hint ที่เหมาะสมถ้าต้องการ → **Create**
2. เปิดฐานที่สร้าง คัดลอก **Database ID** (UUID)
3. ใน GitHub repository → **Settings → Secrets and variables → Actions → Variables → New repository variable** ใส่ `STAGING_D1_DATABASE_ID` และ `STAGING_D1_DATABASE_NAME` ของฐาน staging กับ `PRODUCTION_D1_DATABASE_ID` และ `PRODUCTION_D1_DATABASE_NAME` ของฐาน production ไม่ต้องสร้าง GitHub Environments
4. สร้างทั้งฐาน staging และ production ก่อน แล้วเพิ่ม repository variables อีกคู่ชื่อ `PRODUCTION_DATABASE_ID` และ `PRODUCTION_DATABASE_NAME` เป็น UUID และชื่อ **production จริง** สำหรับตรวจความถูกต้องของปลายทางทุกครั้ง ทั้งงาน staging และ production ใช้ค่าคู่นี้ร่วมกัน โดยแยกจาก `PRODUCTION_D1_DATABASE_ID` / `PRODUCTION_D1_DATABASE_NAME` ที่เลือกฐานเป้าหมาย เครื่องมือจะไม่สร้าง remote config หากขาดค่าตรวจสอบ: staging/development ต้องใช้ ID และชื่อที่ต่างจาก production; production ต้องตรงกับค่าตรวจสอบทุกตัว ชื่อฐาน staging ต้องมีคำว่า `staging`
5. Workflow ใช้ `scripts/configure-online.mjs` สร้าง `wrangler.online.json` ชั่วคราวจากค่าจริง โดย binding ชื่อ **`DB`**: staging อยู่ใน `env.staging`, production อยู่ระดับบนสุด ไม่ใช้ `--env production` และไม่ใส่ UUID จริงใน config ต้นฉบับเพื่อทำทีว่าตั้งค่าแล้ว
6. สำหรับ Workers Builds ให้ใส่ค่าฐานเป้าหมายใน Build variables ชื่อ `D1_DATABASE_ID` / `D1_DATABASE_NAME` และค่าตรวจสอบ production จริงใน `PRODUCTION_DATABASE_ID` / `PRODUCTION_DATABASE_NAME` ของ Worker นั้น ชื่อที่ขึ้นต้น `STAGING_` / `PRODUCTION_` สำหรับเลือกชุดค่าใช้เฉพาะ GitHub Actions ตามตารางขั้นที่ 6 แล้วใช้คำสั่ง deploy ในขั้นที่ 7 เปิดหน้า **Bindings** ตรวจว่า `DB` ชี้ฐานที่ตั้งใจหลัง deploy

**ตรวจสำเร็จ:** หน้า Bindings แสดง `DB` ไปยังฐานที่ตั้งใจ และ UUID staging ไม่ซ้ำ production การสร้างฐานยังไม่สร้างตารางเกม ต้องทำ migration ในขั้นที่ 6

**ค่าใช้จ่าย:** D1 Free ภายในจำนวนฐานและโควตา ไม่กด upgrade ดู [D1 getting started](https://developers.cloudflare.com/d1/get-started/) และ [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

## 3. ตั้งค่า GitHub เป็นหลัก และ Google เป็นทางเลือก

### 3.1 GitHub OAuth App

1. เข้า [GitHub → Settings → Developer settings → OAuth Apps](https://github.com/settings/developers) → **New OAuth App** ใช้บัญชีเจ้าของที่ตั้งใจให้ดูแลบริการ สร้างแอปแยกสำหรับ staging และ production
2. กรอก Application name เช่น `ZombiesVsTowers staging` และ **Homepage URL** เป็น origin ของ Worker นั้นที่คัดลอกจาก Cloudflare Dashboard จริง ห้ามใช้ URL ของ production ในแอป staging
3. กรอก **Authorization callback URL** เป็น `APP_ORIGIN` ต่อด้วย `/api/auth/github/callback` ตรงทุกตัว สำหรับ production ปัจจุบันคือ `https://zombiesvstowers.thanawutmalirum29.workers.dev/api/auth/github/callback` ไม่ใช้ path ของ callback Google หรือ GitHub App installation
4. ลงทะเบียนแอป คัดลอก **Client ID** ไปที่ Worker `GITHUB_CLIENT_ID` ซึ่งเป็นตัวแปร public ที่ deploy ต้องรักษาไว้ ไม่ใส่ OAuth App ID แทน Client ID
5. หากยังไม่มี secret ให้กด **Generate a new client secret** แล้วใส่ใน Cloudflare Worker → **Settings → Variables and Secrets → Add → Secret** ชื่อ `GITHUB_CLIENT_SECRET` ของ environment เดียวกัน ไม่ใส่ใน Wrangler `vars`, GitHub source, Issue, URL หรือ browser JavaScript
6. Flow นี้ใช้ OAuth App แบบ authorization code + **PKCE S256** ไม่ใช้ Device flow, PAT หรือ GitHub App private key และไม่ขอ `repo`, `user`, `read:user`, `user:email` หรือ `offline_access` ใช้แอปใหม่สำหรับการเข้าสู่เกมโดยเฉพาะ เพราะ GitHub อาจคืน scope เดิมของแอปที่เคยให้สิทธิ์มาก่อน โค้ดปฏิเสธ token ที่มี scope ไม่ว่าง
7. ตั้ง Turnstile/DB/`APP_ORIGIN` ตามขั้นต่อไปก่อนเปิดออนไลน์ ตรวจ `/api/config`: `configured:true`, `authProviders.github:true` และ `authProviders.google:false` หากยังไม่ตั้ง Google จากนั้นทดสอบผ่านปุ่ม **เข้าสู่ระบบด้วย GitHub** ของเกม

Backend ตรวจ Turnstile **ก่อน** สร้างคำขอ OAuth สร้าง state และ PKCE verifier แบบสุ่ม อายุ 5 นาที และผูกกับคุกกี้ชั่วคราว `HttpOnly; Secure; SameSite=Lax` ของเบราว์เซอร์ที่เริ่มคำขอ Callback ใช้ state ได้ครั้งเดียวก่อนแลก code ด้วย client secret ฝั่ง Worker แล้วเรียก `GET https://api.github.com/user` เก็บเพียง `provider=github` กับรหัส `id` แบบเลขที่แปลงเป็น string ไม่ใช้ username หรือ email เป็นตัวตน ไม่เก็บ access/refresh token ลงฐานหรือส่งกลับ browser

คุกกี้เซสชันเกมใช้ `HttpOnly; Secure; SameSite=Strict` และคำสั่งเปลี่ยนข้อมูลยังต้องมี Origin, `X-CSRF-Token` และ `X-Player-ID` ผล callback กลับหน้าเกมด้วย URL ที่ไม่มี token หรือรหัสบัญชี และอ่านผลส่วนตัวได้ครั้งเดียวจาก `/api/auth/github/result` การมี config ครบยังไม่ใช่ผลรับรองว่าล็อกอินบริการจริงผ่านแล้ว

**บัญชีคนละผู้ให้บริการ:** `github:123` กับ `google:123` เป็นคนละตัวตนและคนละ Player ID การใช้อีเมลตรงกันไม่รวมบัญชี รุ่นนี้ **ยังไม่เปิดเชื่อมหรือรวมบัญชี**; ใช้ผู้ให้บริการเดิมเพื่อกลับไปเซฟเดิม Google ที่เคยสร้างไว้ยังคง Player ID และข้อมูลเดิม

เอกสารทางการตรวจ 11 ธันวาคม 2026: [OAuth authorization code, state, PKCE และ secret](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [ขอบเขตสิทธิ์แบบไม่มี scope](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), [GET authenticated user และ durable numeric ID](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)

### 3.2 Google Identity Services — เปิดเมื่อพร้อม

หากใช้ GitHub อย่างเดียวให้เว้น `GOOGLE_CLIENT_ID` ว่าง ปุ่ม Google และ Google script จะไม่แสดง/โหลดจากหน้าบัญชี การขาด Google client ไม่ทำให้ GitHub ถูกปิด เมื่อต้องการเพิ่ม Google จึงทำขั้นตอนนี้ โดยไม่มีการเชื่อมบัญชี Google กับ GitHub อัตโนมัติ

#### 3.2.1 โครงการและหน้าขออนุญาต

1. เข้า [Google Cloud Console](https://console.cloud.google.com/) → ตัวเลือกโครงการด้านบน → **New Project** ใช้ชื่อเช่น `ZombiesVsTowers Login`
2. เปิด **Google Auth Platform → Overview → Get started**
3. ที่ **Branding** ใส่ชื่อแอป `ZombiesVsTowers`, support email ของเจ้าของ และ developer contact ที่ติดต่อได้
4. ที่ **Audience** เลือก **External** สำหรับเกมที่ผู้เล่นทั่วไปจะใช้ อย่าเลือก Personal mode เพราะจำกัดเฉพาะผู้สร้างและเปลี่ยนเป็น External ภายหลังไม่ได้
5. เริ่มในสถานะ **Testing** เพิ่มบัญชีเจ้าของและผู้ทดสอบใน **Test users** หากหน้าจอมีส่วนนี้
6. ใส่ Homepage, Privacy Policy และ Terms of Service URL ที่เผยแพร่จริงเมื่อ Google ร้องขอ ห้ามใส่ลิงก์ปลอม/หน้าที่ไม่มีอยู่

**ข้อควรจำ:** Sign in with Google มีข้อยกเว้นจากข้อจำกัดรายชื่อ Test users ของ OAuth Testing บางกรณี ดังนั้น closed beta ใช้ `BETA_ONLY` และ `ALLOWED_IDENTITIES` รูปแบบ `google:<sub>` อีกชั้น ค่ารุ่นเก่า `ALLOWED_GOOGLE_SUBS` ยังใช้เฉพาะตัวตน Google ได้ ห้ามเปิดรับทั่วไปโดยคิดว่า Google Testing จำกัดคนให้แล้ว

[Google Auth Platform setup](https://support.google.com/cloud/answer/15544987), [Audience และข้อยกเว้น Sign in with Google](https://support.google.com/cloud/answer/15549945)

#### 3.2.2 สร้าง Web client

1. **Google Auth Platform → Clients → Create client**
2. Application type: **Web application**
3. ชื่อ: `ZombiesVsTowers staging` และสร้างอีก client สำหรับ production เพื่อแยกการตั้งค่า
4. **Authorized JavaScript origins** เปิดหน้า Worker ของ staging และ production ใน **Cloudflare Dashboard บัญชีใหม่** แล้วคัดลอก URL `workers.dev` ที่แสดงจริง ใส่ origin ของ environment ที่ตรงกับ client นั้น โดยไม่มี path, query, fragment หรือ `/` ท้าย หากยังไม่มี Worker ให้ deploy แบบ OFF ตามขั้นที่ 7 ก่อน จึงคัดลอก URL กลับมาใส่

   ไม่อนุมาน subdomain จากชื่อบัญชี GitHub หรือเปลี่ยนชื่อใน URL ของบัญชีเดิมเพื่อเดา URL ใหม่ ใช้ origin เดียวกันนี้ใน `APP_ORIGIN` ด้วย สำหรับ local development เพิ่ม `http://localhost` และ `http://localhost:8787` ใน client ที่ใช้พัฒนาเท่านั้น

5. Flow ของ **Google** ในโครงการใช้ JavaScript callback รับ ID token จึงไม่ต้องสร้าง Redirect URI หรือใช้ Google OAuth client secret เพื่อแลก authorization code ส่วน GitHub ใช้ callback และ secret ตามข้อ 3.1
6. กด **Create** คัดลอก **Client ID** ที่ลงท้าย `.apps.googleusercontent.com` ไปที่ `GOOGLE_CLIENT_ID` ของ environment นั้น

**ตรวจสำเร็จ:** เปิดหน้าต้อนรับ staging ปุ่ม Google แสดงและ token ถูก backend ตรวจผ่านโดย audience ตรง client นั้น หากขึ้น origin mismatch ให้ตรวจ scheme/hostname/port ที่กรอก

**ค่าใช้จ่าย:** ไม่มีการเปิดบริการ compute/ฐานข้อมูล Google ในขั้นนี้ ห้ามกดเปิด billing หรือสมัครผลิตภัณฑ์เสียเงินเพื่อแก้ปัญหา sign-in โดยไม่ตรวจเหตุ

เอกสาร: [GIS setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid), [Server verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)

## 4. สร้าง Turnstile Widget

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → เลือกบัญชีใหม่ → **Turnstile → Add widget**
2. Widget name: `ZombiesVsTowers staging` หรือ `ZombiesVsTowers production`
3. Hostname management: ใส่ hostname จริงของ environment โดยไม่ใส่ `https://` หรือ path
4. Widget mode: **Managed**; เลือกภูมิภาคที่ตรงผู้เล่นตามตัวเลือกของ Cloudflare
5. กด **Create** คัดลอก **Site key** ไปที่ `TURNSTILE_SITE_KEY`
6. คัดลอก **Secret key** ไปที่ Worker → **Settings → Variables and Secrets → Add → Secret** ชื่อ `TURNSTILE_SECRET_KEY` อย่า commit ลง GitHub

**ตรวจสำเร็จ:** ทดลอง sign-in staging แล้ว Siteverify ผ่าน hostname/action ที่ถูกต้อง token ที่ปลอม/หมดอายุต้องถูกปฏิเสธ ถ้า token หมดอายุให้ทำ challenge ใหม่ ไม่ปิดการตรวจ

**ค่าใช้จ่าย:** Turnstile Free; ไม่ต้องซื้อ plan เพิ่ม [Widget dashboard guide](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/), [Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

## 5. ตั้งค่า Worker และสิทธิ์ผู้ดูแล

### 5.1 ตัวแปรแต่ละ environment

ค่าที่จัดการจาก repository ต้องแก้ใน `wrangler.jsonc` ให้ตรงกันด้วย เพราะการ deploy อาจแทนที่ค่าบน Dashboard Secret ให้ใส่บน Dashboard ของ Worker แต่ละตัว ไม่ใส่ใน `vars`

| ชื่อ | ค่าเริ่มต้น/ค่าที่ใส่ | ที่เก็บ | วิธีตรวจ |
| --- | --- | --- | --- |
| `ENVIRONMENT` | `staging`, `development`, หรือ `production` | vars | `/api/config` แสดง environment ตรงกัน |
| `APP_ORIGIN` | เว้นว่างจนคัดลอก origin จริงของ Worker บัญชีใหม่; ไม่มี path หรือ `/` ท้าย | vars | ใส่ให้ครบก่อนเปิดออนไลน์; ส่ง API จาก origin อื่นต้องไม่ผ่าน CSRF |
| `ONLINE_ENABLED` | production `false`; staging `true` เมื่อเตรียมครบ | vars | online status ใน `/api/config` |
| `REGISTRATION_OPEN` | `false` เริ่มต้น | vars | ผู้ไม่อยู่ในสิทธิ์สมัครไม่ได้ |
| `BETA_ONLY` | `true` สำหรับช่วงทดสอบ | vars | บัญชีนอก allowlist ถูกปฏิเสธจาก server |
| `MAX_PLAYERS` | `250`; โค้ดจำกัดค่าสูงสุด `1000` | vars | เมื่อบัญชีรวมถึงเพดานจะหยุดรับสมัครทั่วไป; bootstrap ผู้ดูแลที่ตรวจแล้วมีข้อยกเว้น |
| `MAINTENANCE` | `false` ปกติ | vars | เปิดเมื่อหยุดรับรายการใหม่ |
| `GITHUB_CLIENT_ID` | Client ID ของ OAuth App ที่ตรง environment | vars | `/api/config` แสดง `authProviders.github:true` เมื่อตั้งครบ |
| `GITHUB_CLIENT_SECRET` | Client secret ของ OAuth App เดียวกับ Client ID | **Secret** | ใช้แลก code ที่ Worker; ไม่ปรากฏใน config/browser |
| `GOOGLE_CLIENT_ID` | ว่างเมื่อยังไม่เปิด Google; ใช้ Web client ID เมื่อพร้อม | vars | Google ไม่จำเป็นสำหรับ GitHub-only; server ตรวจ audience เมื่อใช้ Google |
| `TURNSTILE_SITE_KEY` | Site key ของ widget | vars | widget แสดงใน hostname ที่อนุญาต |
| `TURNSTILE_SECRET_KEY` | Secret key ของ widget | **Secret** | Siteverify สำเร็จ; ไม่ปรากฏใน config public |
| `ADMIN_IDENTITIES` | ตัวตนที่ตรวจแล้ว เช่น `github:<numericID>,google:<sub>` | **Secret** | ต้องมี prefix ผู้ให้บริการ; ผู้ดูแล bootstrap ได้ขณะปิดรับสมัคร |
| `ALLOWED_IDENTITIES` | รายชื่อ beta แบบ `github:<numericID>,google:<sub>` | **Secret** | บัญชีนอก allowlist ไม่ผ่านแม้มี OAuth ที่ถูกต้อง |
| `ADMIN_GOOGLE_SUBS` / `ALLOWED_GOOGLE_SUBS` | ค่าเดิม ถ้ามี | **Secret** | รองรับเฉพาะ Google เพื่อรักษาบัญชีเดิม ไม่ให้สิทธิ์ GitHub เลขตรงกัน |
| `SESSION_TTL_SECONDS` | `604800` (7 วัน) | vars | Session หมดอายุ/ถูกเพิกถอนได้ |
| `BATTLES_ENABLED` | `false`; รุ่นนี้ verifier ยังไม่พร้อม | vars | server ยังปฏิเสธเวฟออนไลน์ |
| `LEADERBOARD_ENABLED` | `false` | vars | ไม่มีอันดับแข่งขันจากเซฟออฟไลน์ |
| `ADS_MODE` | `OFF` | vars | ไม่โหลด Google ad script ใน production |
| `ADS_PROVIDER` | `mock` สำหรับ staging test หรือ `google-h5` เมื่อพร้อม | vars | ต้องตรง mode/environment |
| `ADS_PUBLISHER_ID` | ว่างจนมี ID จริง | vars | ไม่ใส่ค่าปลอมเพื่อเปิด LIVE |
| `ADS_APPROVED` | `false` | vars | LIVE ไม่เปิดก่อนอนุมัติจริง |

ค่าที่ชื่อ “Secret” ไม่ใช่รหัสผ่านที่ต้องส่งให้ผู้พัฒนา ให้เจ้าของใส่ในพื้นที่ secret โดยตรง สามารถหมุน/เปลี่ยนค่าได้ผ่าน Dashboard

`MAX_PLAYERS` เป็นเพดานรับสมัครเพื่อจำกัดข้อมูล ไม่ใช่คำรับรองว่า Free รองรับผู้เล่นพร้อมกันหรือ DAU เท่าตัวเลขนี้ ยังต้องวัด staging จริงก่อนเพิ่มเพดาน ระบบจำกัดสมัครใหม่ทั่วไป 100 ครั้งต่อวัน UTC ด้วย counter ที่ไม่หายเมื่อลบบัญชี, ขอ login nonce รวม 2,000 ครั้งต่อวันต่อฐาน และ 10 ครั้งต่อนาทีต่อรหัสเครือข่ายที่เปลี่ยนทุกวัน เมื่อ sign-in ใหม่จะเก็บ session ที่ยังไม่เพิกถอนได้ไม่เกิน 5 รายการต่อบัญชี อุปกรณ์เก่าอาจต้อง sign-in ใหม่ รายละเอียดการดูแลอยู่ใน [คู่มือปฏิบัติการ](OWNER_OPERATIONS_TH.md)

### 5.2 รับตัวตนเจ้าของและให้สิทธิ์อย่างถูกต้อง

1. ตั้ง GitHub/Turnstile/DB staging ให้ครบและ apply migration ก่อน เปิดเฉพาะ `ONLINE_ENABLED` ของ staging โดยยังใช้ `REGISTRATION_OPEN=false` และ `BETA_ONLY=true`
2. ลงชื่อเข้าด้วย GitHub ของเจ้าของ หากยังไม่อยู่ allowlist ระบบปฏิเสธแล้วแสดงรหัสตัวตนที่เซิร์ฟเวอร์ตรวจแล้วในผลส่วนตัว เช่น `github:<numericID>` หน้าต้อนรับมีปุ่มคัดลอกรหัสนี้
3. คัดลอกค่าพร้อม prefix ไปใส่ `ADMIN_IDENTITIES` ของ staging ไม่ใช้ username, email, authorization code หรือ access token หากใช้ Google ให้ใช้ `google:<sub>`; ค่า `ADMIN_GOOGLE_SUBS` เดิมยังรับ raw Google sub ได้
4. Save/Deploy configuration แล้วลอง sign-in อีกครั้ง ผู้ดูแลที่ตรวจแล้วสามารถ bootstrap ขณะปิดรับสมัครทั่วไปได้
5. สำหรับผู้ทดสอบ เพิ่มตัวตนที่ตรวจแล้วพร้อม prefix ลง `ALLOWED_IDENTITIES`; เปิด `REGISTRATION_OPEN` เฉพาะช่วงที่ต้องให้ผู้ที่อนุญาตสร้างบัญชี รักษา production ปิดรับสมัครจน staging ผ่านและเจ้าของอนุญาต
6. ทดสอบบัญชีที่ไม่อยู่รายการ ต้องไม่สามารถสร้างบัญชี/เข้า admin ได้ แม้แก้ค่าหน้าเว็บเอง

GitHub numeric ID และ Google `sub` เป็นตัวตนถาวรของผู้ให้บริการ ไม่ใช่รหัสลับสำหรับเข้าบัญชี แต่ควรเก็บเป็นข้อมูลส่วนบุคคล ไม่โพสต์รายชื่อผู้ทดสอบสาธารณะ อย่านำค่าที่ browser สร้างเองมาใส่สิทธิ์ admin สิทธิ์ถูกอ่านจาก allowlist ฝั่ง server ทุกคำขอ การลบชื่อออกจึงมีผลกับ session ที่ออกไปแล้วด้วย

## 6. Apply migration และตรวจฐานข้อมูล

โครงสร้างตารางอยู่ใน `migrations/` และต้องใช้ migration ledger ทุกครั้ง ไม่กดล้างฐานหรือ import เซฟผู้เล่นทับบัญชี

Workflow **Online database operations** ใช้ Secrets และ Variables ระดับ repository จึงตั้งค่าตามคู่มือนี้กับ private repository บน GitHub Free ได้โดยไม่ต้องสร้าง GitHub Environments เปลี่ยน repo เป็น Public หรืออัปเกรดแผน ค่า input `environment` ยอมรับเฉพาะ `staging` หรือ `production` และเลือกชุดชื่อ `STAGING_` หรือ `PRODUCTION_` ตามตารางด้านล่าง ส่วนตัวแปรที่ส่งให้สคริปต์ยังใช้ชื่อเดิม เช่น `APP_ORIGIN` และ `D1_DATABASE_ID` การแยกฐาน การยืนยันชื่อฐาน และการสำรองก่อน migration ยังเป็นเงื่อนไขบังคับ

แนวทางสำหรับเจ้าของที่ใช้หน้าเว็บ:

1. เปิด [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token → Create Custom Token** ใส่ชื่อสำหรับ D1 operations, permission **Account → D1 → Edit**, จำกัด Account resources เป็น **บัญชี Cloudflare ใหม่** คัดลอก token ครั้งที่แสดงไปเก็บเป็น GitHub repository secret `STAGING_CLOUDFLARE_API_TOKEN` หรือ `PRODUCTION_CLOUDFLARE_API_TOKEN` ให้ตรงชุดที่จะใช้ โดยไม่วาง token ลง Variables
2. GitHub repository `thanawutmalirum29-creator/ZombiesVsTowers` → **Settings → Secrets and variables → Actions** ใช้แท็บ **Secrets → New repository secret** สำหรับ Account ID จาก account overview ของบัญชี Cloudflare ใหม่และ token ตามตาราง Secrets ส่วนค่าที่ไม่ใช่ secret ใช้แท็บ **Variables → New repository variable** ตามตาราง Variables รวม **`STAGING_APP_ORIGIN` / `PRODUCTION_APP_ORIGIN` ของ Worker นั้นก่อนรัน workflow ครั้งแรก** โดยคัดลอก URL จริงจาก Dashboard หลัง deploy แบบ OFF Secrets และ Variables ของ repository เดิมไม่ได้ตามมากับประวัติ Git ให้ตั้งค่าของบัญชีใหม่โดยตรวจบัญชี/ฐานของแต่ละชุด
3. **Actions → Online database operations → Run workflow** เลือก branch/commit ที่ผ่าน CI, input `environment` เป็น **staging**, `operation` เป็น **migrate**, และ `confirm_database` เป็นชื่อฐาน staging ตรงทุกตัว
4. เปิด log ตรวจว่าสำเร็จและชื่อ/UUID เป็น staging ห้ามทดลองโดยเลือก production
5. กลับ Cloudflare → D1 → ฐาน staging → **Tables** ต้องพบ `players`, `auth_identities`, `sessions`, `player_state`, `transactions`, `game_configuration` และ `oauth_requests` จาก `0002_github_auth.sql` การเพิ่มตารางชั่วคราวนี้ไม่แก้ Player ID/identity Google เดิม
6. ใช้ **Console** ทำ read-only check เช่น `SELECT name FROM sqlite_master WHERE type='table';` ไม่แก้ wallet หรือ role ด้วยมือเพื่อทดลอง

production migration ต้องสำรองก่อนและยืนยันชื่อฐานตาม workflow ห้ามข้ามเงื่อนไขด้วยการแก้ workflow หรือใส่ชื่อฐานเท็จ หาก workflow/สิทธิ์ของบัญชียังไม่พร้อม ให้คงออนไลน์ OFF จนผู้ดูแลระบบทำขั้นนี้สำเร็จ

**ก่อนรัน operations ทุกครั้ง รวม migration staging ครั้งแรก:** เปิด `/backup-tools.html` ของเกมรุ่นนี้เพื่อสร้างคู่กุญแจในเครื่องโดยไม่ต้อง sign-in หรือมีตารางฐานข้อมูล ดูรายละเอียดใน [OWNER_OPERATIONS_TH.md](OWNER_OPERATIONS_TH.md) ใส่เฉพาะ Public PEM ใน GitHub repository variable `STAGING_BACKUP_PUBLIC_KEY` หรือ `PRODUCTION_BACKUP_PUBLIC_KEY` ให้ตรงชุดที่จะใช้ เก็บ Private PEM ไว้กับเจ้าของ ห้ามใส่ใน GitHub แม้เป็น secret งานจะเก็บเฉพาะ artifact `.zvtbackup` ที่เข้ารหัส ไม่อัปโหลด SQL plaintext และจะ apply migration ได้ต่อเมื่อ export/เข้ารหัสและอัปโหลด artifact สำเร็จแล้ว

หากหน้าเครื่องมือยังไม่ถูก deploy ให้เชื่อม repository ใหม่กับ Worker ในบัญชี Cloudflare ใหม่ แล้วเผยแพร่โค้ดรุ่น foundation **แบบ OFF** ด้วย `npm run build` และ `npx wrangler deploy --env=""` ตาม config ต้นฉบับก่อน การเสิร์ฟหน้า static นี้ไม่ต้องมี DB และไม่เปิดบัญชีออนไลน์ คัดลอก URL จริงที่ Dashboard แสดง แล้วเปิด `/backup-tools.html` บน URL ใหม่นั้นเพื่อสร้างกุญแจและทำ migration ไม่มีข้อยกเว้นข้าม backup/encryption

**Repository Variables — แท็บ Variables → New repository variable**

| เมื่อเลือก staging | เมื่อเลือก production | ค่า |
| --- | --- | --- |
| `STAGING_APP_ORIGIN` | `PRODUCTION_APP_ORIGIN` | HTTPS origin จริงของ Worker ในชุดนั้น ไม่มี path/query/fragment หรือ `/` ท้าย; ต้องใส่ก่อน export, migrate หรือ restore-check และไม่ใช้ staging URL ใน production |
| `STAGING_D1_DATABASE_ID` | `PRODUCTION_D1_DATABASE_ID` | UUID ของฐานเป้าหมายในชุดนั้น |
| `STAGING_D1_DATABASE_NAME` | `PRODUCTION_D1_DATABASE_NAME` | ชื่อฐานเป้าหมายในชุดนั้น; ชื่อ staging ต้องมีคำว่า `staging` |
| `STAGING_BACKUP_PUBLIC_KEY` | `PRODUCTION_BACKUP_PUBLIC_KEY` | Public SPKI PEM เต็มจากเครื่องมือของชุดนั้น รวม BEGIN/END; ไม่ใช่ Private PEM |

**Repository Variables สำหรับตรวจฐาน production — ต้องมีอีกสองค่านี้ แม้จะรันเฉพาะ staging**

| ชื่อที่ใช้ร่วมกันทั้งสองชุด | ค่า |
| --- | --- |
| `PRODUCTION_DATABASE_ID` | UUID production จริงที่ใช้เป็นค่าตรวจสอบอิสระจากฐานเป้าหมาย |
| `PRODUCTION_DATABASE_NAME` | ชื่อ production จริงที่ใช้เป็นค่าตรวจสอบอิสระจากฐานเป้าหมาย |

อย่าสับสน `PRODUCTION_DATABASE_ID` / `PRODUCTION_DATABASE_NAME` กับ `PRODUCTION_D1_DATABASE_ID` / `PRODUCTION_D1_DATABASE_NAME`: คู่แรกระบุ production ที่ต้องป้องกันเสมอ ส่วนคู่หลังเลือกฐานที่จะดำเนินการเมื่อ input เป็น production ต้องกรอกทั้งสองคู่จากฐาน production จริงให้ตรงกัน ห้ามเปลี่ยนค่าตรวจสอบเป็น staging เพื่อให้ workflow ผ่าน

**Repository Secrets — แท็บ Secrets → New repository secret**

| เมื่อเลือก staging | เมื่อเลือก production | ค่า |
| --- | --- | --- |
| `STAGING_CLOUDFLARE_ACCOUNT_ID` | `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` | Account ID จริงของบัญชี Cloudflare ที่มีฐานเป้าหมาย |
| `STAGING_CLOUDFLARE_API_TOKEN` | `PRODUCTION_CLOUDFLARE_API_TOKEN` | API token สิทธิ์ D1 ที่จำกัดบัญชีไว้ตามขั้นตอนข้างต้น |

ชื่อในตารางนี้ใช้สำหรับ GitHub Actions เท่านั้น Workers Builds และ Worker runtime ใช้ชื่อเดิมตามขั้นที่ 5 และ 7 ส่วนการรัน operations ในเครื่องใช้ `APP_ORIGIN`, `D1_DATABASE_ID`, `D1_DATABASE_NAME`, `BACKUP_PUBLIC_KEY`, `CLOUDFLARE_ACCOUNT_ID` และ `CLOUDFLARE_API_TOKEN` โดยไม่เติม `STAGING_` / `PRODUCTION_` เพื่อเลือกชุด ส่วน `PRODUCTION_DATABASE_ID` / `PRODUCTION_DATABASE_NAME` ยังคงเป็น production จริงเสมอ การตั้งค่า workflow ฐานข้อมูลไม่เปิดเกมออนไลน์หรือโฆษณา ให้คง `ONLINE_ENABLED=false` และ `ADS_MODE=OFF` ระหว่างเตรียมบัญชีใหม่

คำสั่งอ้างอิงสำหรับนักพัฒนา (ไม่ใช่สิ่งที่เจ้าของต้องพิมพ์ในการใช้งานปกติ):

```sh
node scripts/configure-online.mjs
npx wrangler d1 migrations apply DB --config wrangler.online.json --env staging --remote
```

**ตรวจสำเร็จ:** ตารางและ migration ledger ครบ; apply ซ้ำไม่สร้างข้อมูลซ้ำ; `/api/state` ใช้ได้หลัง sign-in; migration integration tests ผ่าน

**ค่าใช้จ่าย:** ใช้ D1/Actions ใน allowance ที่มี ตรวจแผนจริงก่อนรัน workflow; ไม่ใช้ runner เสียเงินหรือเปิด Paid เพื่อรันทดสอบ

## 7. เชื่อม Repository และ deploy ให้ตรง Workers

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → เลือกบัญชีใหม่ → **Workers & Pages → Create application → GitHub** หรือเปิด Worker ใหม่ที่สร้างไว้ → **Settings → Builds → Connect**
2. เจ้าของอนุญาต GitHub เฉพาะ repository `thanawutmalirum29-creator/ZombiesVsTowers`
3. Worker name ต้องตรง `name` ของ environment ใน Wrangler; staging ใช้ Worker แยก
4. Root directory: repository root; Build command: `npm run build`
5. ใส่ Build variables `ONLINE_ENVIRONMENT`, `D1_DATABASE_ID`, `D1_DATABASE_NAME`, `PRODUCTION_DATABASE_ID`, `PRODUCTION_DATABASE_NAME` และ public settings `APP_ORIGIN`, `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID` เมื่อเปิด Google และ `TURNSTILE_SITE_KEY` ให้ตรง environment ใช้ชื่อเดิมเหล่านี้โดยไม่มี prefix สำหรับเลือกชุดของ GitHub Actions โดย `PRODUCTION_DATABASE_ID` / `PRODUCTION_DATABASE_NAME` ต้องเป็น production จริงแม้กำลัง deploy Worker staging ไม่ส่ง client secret เป็น Build variable
6. Deploy command สำหรับ staging: `node scripts/configure-online.mjs && npx wrangler deploy --config wrangler.online.json --env staging`; production ใช้ `node scripts/configure-online.mjs && npx wrangler deploy --config wrangler.online.json` โดยตั้ง `ONLINE_ENVIRONMENT=production` และคง OFF จนผ่าน gate ไม่ใช้ `--env production`
7. ตั้ง branch ที่จะ deploy staging ตาม branch ทดสอบ และ production ตาม `main` เมื่อ PR ผ่าน CI แล้วเท่านั้น
8. ตรวจ **Bindings** และ **Variables and Secrets** ของ Worker ที่ถูก deploy อีกครั้ง
9. คัดลอก URL ของ Worker ที่แสดงจริงใน Dashboard ตรวจว่าไฟล์เกมยังโหลดได้และ `/api/config` ตอบ JSON ที่ตรง environment โดยไม่เผย secret ใช้ origin นี้กับ GitHub OAuth callback, Google client เมื่อเปิดใช้, Turnstile hostname และ `APP_ORIGIN` ให้ตรงกัน

การ deploy ครั้งแรกแบบ OFF ก่อนมี D1 ใช้ `npx wrangler deploy --env=""` สำหรับ production หรือ `npx wrangler deploy --env staging` สำหรับ staging กับ config ต้นฉบับ เมื่อคัดลอก URL จริงและเตรียมฐาน/ตัวแปรครบแล้ว จึงใช้ขั้นตอนสร้าง `wrangler.online.json` ด้านบน การเชื่อมสำเนาใหม่นี้ไม่เปลี่ยน Worker หรือ URL ของบัญชีเดิม

Config ที่สร้างด้วย `scripts/configure-online.mjs` เพิ่ม Cron Trigger `*/15 * * * *` สำหรับล้างข้อมูลเป็นชุด หลัง deploy ให้เปิด Worker → **Settings → Triggers → Cron Triggers** ตรวจว่ามีรอบทุก 15 นาที ดูผลรันที่ **Settings → Trigger Events → View events** การแก้ trigger อาจใช้เวลาส่งต่อถึง 15 นาที งานล้างข้อมูลทำงานเมื่อมี binding `DB` และ `ONLINE_ENABLED=true`; การ deploy OFF ครั้งแรกยังไม่ใช่หลักฐานว่างานออนไลน์รันแล้ว แต่ละรอบลบไม่เกิน 250 แถวต่อกลุ่มตารางและ battle ที่ปิดแล้ว 100 แถว เพื่อคุมการใช้ D1 จึงต้องตรวจ backlog/โควตาจริงด้วย [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

Workflow เดิม **Deploy to Cloudflare Pages** เป็นเส้นทางเผยแพร่ static แยกต่างหาก ไม่ใช่การ deploy API + D1 ของ Workers รุ่นนี้ อย่าสับสนชื่อ Pages กับ Workers หรือเปิดทั้งสองเส้นทางโดยยังไม่ตรวจ configuration

**ตรวจสำเร็จ:** Cloudflare build log ผ่าน, URL จริงของ staging ในบัญชีใหม่ใช้งานได้, assets ไม่ผ่าน Worker ทุกไฟล์, production ใหม่ยังเล่น Legacy ได้โดยเปิดออนไลน์ OFF ส่วนเซฟที่เคยเล่นบนเว็บไซต์เดิมยังต้องเปิดจากโดเมนเดิม

**ค่าใช้จ่าย:** อยู่ใน Workers Free และ build allowance ที่บัญชีมี ไม่เปิด paid plan [Workers Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/)

## 8. ตรวจการสมัคร/เข้าสู่บัญชีใน staging

ใช้ GitHub จริงของผู้ทดสอบที่อนุญาต และทดสอบ Google เพิ่มเมื่อเปิดใช้ ไม่ใช้ mock token กับ staging สำหรับหลักฐานบริการจริงหรือ production:

1. Sign-in ครั้งแรก → ได้ Player ID; sign-out → กลับสู่หน้าต้อนรับ
2. Sign-in เดิมในอุปกรณ์อีกเครื่อง → Player ID และ revision เดิม
3. เปลี่ยนชื่อ → ID ไม่เปลี่ยน; หน้าจอไม่รับ Player ID ของคนอื่นเพื่อเปลี่ยนเจ้าของข้อมูล
4. ส่งคำสั่งเศรษฐกิจที่อนุญาต → ได้ revision ใหม่; ส่ง key เดิมอีกครั้งต้องไม่จ่ายซ้ำ
5. เปิดสองแท็บ → คำขอที่ใช้ revision เก่าต้องถูกปฏิเสธ/ให้โหลดใหม่ โดยเงินและของไม่หาย
6. ตัดเครือข่ายช่วงทำรายการ → โหลดสถานะจาก server และกู้ intent เดิม ไม่คิดรางวัลจาก Local ชดเชย
7. ทดลอง export/delete เฉพาะบัญชีทดสอบ ตรวจว่ามีการยืนยันก่อนลบและ session ใช้ต่อไม่ได้
8. บัญชีธรรมดาเปิด `/admin` หรือเรียก `/api/admin/*` ต้องไม่เห็นข้อมูลจริง

ตรวจ GitHub consent/cancellation, callback state ที่หมดอายุ, เปลี่ยนอุปกรณ์แล้ว Player ID เดิม, logout-all, session expiry, แก้ชื่อแล้วแสดงตรงกัน และ Google เมื่อเปิดใช้ รวมถึง Safari/iOS cookies, Turnstile จริง, latency และ CPU บน staging จริง ผล local emulator และ mocked providers ไม่ครอบคลุมสิ่งเหล่านี้

## 9. สมัคร AdSense/H5 Games Ads โดยคง OFF

### 9.1 บัญชี โดเมน และเนื้อหาที่ต้องมี

1. เข้า [Google AdSense](https://adsense.google.com/) → สมัคร/เข้าสู่ระบบ เจ้าของดำเนินการยอมรับเงื่อนไข ยืนยันตัวตน ข้อมูลภาษีและรับเงินเอง
2. **Sites → +New site** กรอกไซต์เกมและตรวจว่ายอมรับ URL จริงหรือไม่ → **Save**
3. เลือกวิธียืนยันที่ Google เสนอ (code snippet, meta tag หรือ ads.txt) คัดลอกค่าที่ Google ให้มาและให้ deploy ตรงไซต์; อย่าเปิด LIVE เพียงเพราะวาง snippet แล้ว
4. **Verify / Request review** และรอสถานะอนุมัติ
5. เปิด [หน้าสมัคร H5 Games Ads](https://support.google.com/adsense/answer/1705831) → ลิงก์แบบฟอร์มสมัคร → กรอกข้อมูลเกม/URL/บัญชี AdSense ตามจริง → รออนุมัติ H5 แยก
6. ใน **Account → Settings → Account information** คัดลอก Publisher ID; ถ้าแสดง `pub-...` ให้ใช้รูปแบบ script `ca-pub-...` ตาม snippet ที่บัญชีออกให้ ใส่เป็น `ADS_PUBLISHER_ID`

ก่อนส่งตรวจต้องมี Privacy Policy ที่ตรงพฤติกรรมเก็บข้อมูลจริง ข้อมูลติดต่อที่ใช้ได้ เงื่อนไขเกม และช่องทางลบบัญชี ระบุ GitHub sign-in และ Google เมื่อเปิดใช้, cookie session, OAuth state ชั่วคราว, ข้อมูลเกม/สถิติที่เก็บ, ระยะเวลาเก็บ/ลบและ backup รวมทั้งโฆษณาหากเปิดจริง ห้ามเผยแพร่ข้อความนโยบายที่กล่าวว่าไม่เก็บข้อมูลทั้งที่ backend เก็บแล้ว

โครงการเตรียม `/privacy.html` และ `/terms.html` เป็น **ฉบับร่าง staging** ซึ่งระบุสิ่งที่ยังขาดไว้ตรงหน้า เจ้าของต้องเติมชื่อผู้ดำเนินการและช่องทางติดต่อผู้เล่นที่ใช้งานได้จริง ระยะเวลาเก็บ backup แยก และขอบเขตบริการให้จริงก่อนเปิดทั่วไป สำหรับ repository แบบ private นั้น GitHub Issues เข้าถึงได้เฉพาะผู้ร่วมงานที่ได้รับสิทธิ์ จึงยังใช้เป็นช่องทางติดต่อสาธารณะสำหรับผู้เล่นไม่ได้ ช่องทางติดต่อผู้เล่นยังรอเจ้าของระบุและต้องพร้อมก่อนเปิดออนไลน์ทั่วไป ห้ามรับ token หรือข้อมูลบัญชีส่วนตัวผ่าน Issue ช่องทางลบบัญชีหลักคือเมนูบัญชีที่เข้าสู่ระบบแล้ว

**workers.dev ยังไม่ยืนยันว่าได้รับรอง:** ใช้ URL จริงของ Worker บัญชีใหม่ที่คัดลอกจาก Dashboard เพื่อตรวจข้อกำหนดของ AdSense การตรวจไซต์และ ads.txt ระดับ root อาจเป็น blocker ต้องดูผลจากบัญชี AdSense จริง ห้ามกล่าวว่าอนุมัติอัตโนมัติ หากระบบไม่รับ ให้คง OFF และประเมิน free hosting/partner หรือโดเมนที่มีอยู่ก่อน การซื้อโดเมนต้องขออนุญาตค่าใช้จ่ายแยก

**ค่าใช้จ่าย:** การสมัคร AdSense ไม่ใช่การซื้อ server แต่การอนุมัติไม่รับประกัน ไม่สมัครบริการเสียเงินเพื่อแก้เรื่องโดเมนอัตโนมัติ

[การเพิ่มไซต์](https://support.google.com/adsense/answer/12169212), [H5 program](https://support.google.com/adsense/answer/9959170), [URL rules](https://support.google.com/adsense/answer/2784438)

### 9.2 Consent และ ads.txt

- ใน AdSense → **Privacy & messaging** ตรวจข้อกำหนดพื้นที่ที่ให้บริการและเลือก CMP/ข้อความที่ผู้ให้บริการรองรับ เจ้าของต้องเลือกภูมิภาคและยอมรับเงื่อนไขตามการให้บริการจริง
- ใช้ข้อความ ads.txt ที่บัญชี AdSense ออกให้เท่านั้น อย่าคัดลอก publisher ของผู้อื่น ตรวจ URL `/ads.txt` ว่าเปิดอ่านได้ ณ root ที่ Google ตรวจ
- ยังไม่เปิดโฆษณาเพื่อทดสอบระบบ consent หากไม่มีการอนุมัติที่จำเป็น

[Connect site / privacy messaging](https://support.google.com/adsense/answer/7584263), [Rewarded ad requirements](https://support.google.com/adsense/answer/9121589)

### 9.3 TEST และ LIVE

| โหมด | ค่าที่ใช้ | สิ่งที่ตรวจ | เงื่อนไข |
| --- | --- | --- | --- |
| OFF | `ADS_MODE=OFF` | เกมเล่นได้โดยไม่โหลด ad script | ค่าเริ่มต้น production |
| Mock TEST | staging, `ADS_MODE=TEST`, `ADS_PROVIDER=mock` | การยอมรับ/ปฏิเสธ, no-fill, pause/restore, กันเรียกซ้อน | ไม่มีเงินจริง/รางวัลเข้าบัญชีจริง |
| Google TEST | staging, `ADS_MODE=TEST`, `ADS_PROVIDER=google-h5`, Publisher ID จริง | adapter ใส่ `data-adbreak-test=on` | ไม่ใช่หลักฐานการอนุมัติบัญชี; ไม่สร้างคลิกจริง |
| LIVE | ยังไม่เปิดใน release นี้ | ต้องผ่าน approval, consent, domain, integration review ก่อน | rewarded economy ยังปิดเพราะไม่มี H5 server verification ที่ยืนยันได้ |

มีตำแหน่งเตรียมไว้ `daily_reward_bonus`, `wave_reward_bonus`, `shop_free_reward`, `return_to_base` โดย interstitial `return_to_base` ปิดเริ่มต้น ไม่แสดงระหว่างต่อสู้ และผู้ไม่ดูยังได้รางวัลปกติครบ

โควตาทดลอง rewarded เริ่มที่ไม่เกิน 3 ต่อบัญชีต่อวันจาก server เวลาเครื่องผู้เล่นเปลี่ยน quota ไม่ได้ Callback `adViewed` ไม่ใช่หลักฐานให้เงิน/เพชร ห้ามเปิดรางวัลจริงด้วยการแก้ callback บน client

[Official test mode](https://developers.google.com/ad-placement/docs/test), [Ad Placement API](https://developers.google.com/ad-placement/apis/adbreak)

## 10. ก่อนเปิดออนไลน์ให้ผู้เล่นจริง

รุ่น foundation นี้ยังไม่ผ่านเงื่อนไขการต่อสู้ออนไลน์ครบ จึงยังไม่ควรเปลี่ยน production เป็น public online ให้ใช้รายการนี้เป็น release gate หลังพัฒนาส่วนที่เหลือ:

- [ ] GitHub/Turnstile/DB production ตั้งครบและแยก staging; Google เปิดเฉพาะเมื่อตั้งครบ; secret ไม่รั่ว
- [ ] รายงาน CI ของ commit จริงผ่าน รวม tests concurrency/recovery/authorization
- [ ] Battle verification ตรวจได้ทั้งชนะ แพ้ หลุด reconnect, challenge, practice, prestige และทุกความเร็วที่อนุญาต
- [ ] มีผลวัด Workers CPU p50/p95/p99 และ D1/latency จริงจาก staging พร้อมส่วนสำรองโควตา
- [ ] ผู้เล่นเปลี่ยนอุปกรณ์แล้วต่อจาก revision เดิมได้; Legacy save ยัง export ได้และไม่นำทรัพยากรเข้าระบบแข่งขัน
- [ ] backup จริงถูกส่งออก เข้ารหัส ถอดรหัส และ restore ลงฐานแยกสำเร็จ; เจ้าของเก็บ Private PEM แยกจากไฟล์สำรอง
- [ ] หน้า privacy/contact/terms และการลบข้อมูลตรงกับการใช้งานจริง
- [ ] admin ได้รับสิทธิ์จาก server, มี audit log และวิธี maintenance ที่ลองแล้ว
- [ ] ไม่เปิดโฆษณา/การซื้อ/อันดับที่ยังไม่มีหลักฐานรองรับ

เมื่อผ่านจริงจึงเปิด production สำหรับรายชื่อ beta ก่อน; publish Google Auth Platform ตามข้อกำหนดเฉพาะเมื่อเปิด Google เฝ้าดูโควตาและข้อผิดพลาด แล้วค่อยขยายผู้เล่น ไม่ต้องล้างบัญชีเพื่อย้ายจาก Free ไปสู่ทรัพยากรที่มากขึ้น

ขั้นตอนหยุดระบบและกู้คืน: [OWNER_OPERATIONS_TH.md](OWNER_OPERATIONS_TH.md)
