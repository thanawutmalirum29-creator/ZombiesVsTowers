# คู่มือดูแลระบบและกู้คืน ZombiesVsTowers

อ้างอิง 11 ธันวาคม 2026 เขตเวลา Asia/Bangkok ใช้คู่กับ [คู่มือตั้งค่า](OWNER_SETUP_TH.md) และ [ข้อจำกัดบริการ](docs/PROVIDER_LIMITS_TH.md)

## 1. สถานะของ release นี้

Production เริ่มต้นออนไลน์ **OFF**, โฆษณา **OFF**, การซื้อเงินจริง **OFF** ส่วนบัญชีและเศรษฐกิจเตรียมไว้ทดสอบ staging การต่อสู้ออนไลน์และอันดับยังล็อกเพราะ verifier ยังไม่ผ่านเกณฑ์ อ่านผลและช่องว่างใน [BATTLE_VERIFICATION_TH.md](docs/BATTLE_VERIFICATION_TH.md)

ห้ามใช้รายงาน local tests เป็นผลรับรอง Cloudflare production หรือถือว่าหน้า admin แสดงได้หมายถึงบริการทุกส่วนพร้อมเปิดจริง

## 2. เปิดหน้า Admin

1. เข้าหน้าเกมของ environment ที่ต้องดูและ sign-in ด้วย GitHub ที่อยู่ใน `ADMIN_IDENTITIES` รูปแบบ `github:<numericID>` หรือ Google ที่อยู่ใน `ADMIN_IDENTITIES` รูปแบบ `google:<sub>`; `ADMIN_GOOGLE_SUBS` เดิมยังใช้ได้เฉพาะ Google
2. เปิด `/admin` บน origin เดียวกัน เช่น `https://<worker-host>/admin`
3. ตรวจชื่อ environment และ version ก่อนแก้ค่า โดยเฉพาะเมื่อเปิด staging และ production คนละแท็บ
4. กด **อัปเดตข้อมูล** เมื่ออยากอ่านค่าล่าสุด หน้าไม่ refresh อัตโนมัติ
5. ดูเวลาที่ server เก็บ snapshot; ค่ารายวันจากฐานใช้วัน UTC จึงเปลี่ยนวันเวลา 07:00 น. ไทย

บัญชีธรรมดาหรือผู้ที่ยังไม่ sign-in ต้องไม่ได้ข้อมูลจากทั้งหน้า admin และ `/api/admin/*` การซ่อนลิงก์อย่างเดียวไม่ใช่การจำกัดสิทธิ์ หากเข้าไม่ได้ให้ตรวจตัวตนพร้อม prefix ที่ตรวจแล้วใน secret และ sign-in ใหม่ อย่าเปลี่ยน player role จาก browser หรือ SQL เพื่อเลี่ยง allowlist สิทธิ์ admin ถูกคำนวณจากตัวตนที่ผูกกับบัญชีและ allowlist ปัจจุบันทุกคำขอ ไม่ใช้เลข ID ข้าม provider

### 2.1 ดูแลการเข้าสู่ระบบ GitHub

ปุ่ม **เข้าสู่ระบบด้วย GitHub** ต้องเริ่มจากหน้าเกมเดียวกับ `APP_ORIGIN` ผ่าน Turnstile แล้วไป GitHub OAuth App ของ environment นั้น Callback ที่ถูกต้องคือ `/api/auth/github/callback` บน origin เดิม State และ PKCE ใช้ได้ครั้งเดียว อายุ 5 นาที; ห้ามคัดลอก URL callback จากอีกเบราว์เซอร์มาลองแทน การกดย้อนกลับ/ยกเลิกไม่สร้างบัญชีและหน้าเกมต้องให้เริ่มใหม่ได้

เมื่อ OAuth กลับถึงเกมแล้ว เกมอ่านผลส่วนตัวครั้งเดียวจาก `/api/auth/github/result` และอ่าน session/state จริง ไม่มี access token ใน localStorage คุกกี้ `oauth_github` ชั่วคราวใช้ SameSite=Lax สำหรับ top-level callback; session เกมและผล OAuth ใช้ SameSite=Strict คำสั่งแก้ข้อมูลยังตรวจ Origin + CSRF + Player ID ตามเดิม

การแก้ GitHub username หรือ email ไม่เปลี่ยน Player ID เพราะใช้ numeric ID ถ้าผู้เล่นเลือก GitHub แทน Google เดิมจะได้คนละบัญชี รุ่นนี้ไม่เปิดเชื่อม/รวมบัญชีและไม่ย้ายเงินจาก Legacy ห้ามแก้ `auth_identities` ด้วยมือเพื่อย้ายบัญชี หากต้องการใช้เซฟเดิมให้กลับไปใช้ผู้ให้บริการและบัญชีเดิม

หากคาดว่า secret รั่ว ให้หยุดรับการเข้าสู่ระบบใหม่ตามระดับเหตุ เปลี่ยน client secret ที่ GitHub และ Worker ของ environment เดียวกัน แล้วทดสอบ staging การเปลี่ยน OAuth secret หรือถอนสิทธิ์แอปที่ GitHub ไม่ใช่ปุ่มออกจากเซสชันเกมที่ออกไปแล้ว ผู้เล่นใช้ **ออกจากระบบทุกอุปกรณ์**; ผู้ดูแลใช้การระงับบัญชีที่มี audit เมื่อมีเหตุและขอบเขตชัดเจน ไม่ลบบัญชีหรือสร้าง Player ID ใหม่เพื่อแก้ login

เอกสารอ้างอิง: [GitHub OAuth code/PKCE/state](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [GitHub user identity](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)

## 3. อ่านตัวเลขอย่างถูกต้อง

| รายการ | หมายถึงอะไร | ข้อจำกัด |
| --- | --- | --- |
| DAU / WAU / MAU | ผู้เล่นที่มี activity ในตารางรายวัน ช่วง 1 / 7 / 30 วัน | เป็นนิยามของ activity ที่ backend บันทึก ไม่ใช่ทุกคนที่เปิดหน้า static |
| ผู้สมัครใหม่ | การสมัครสำเร็จในวัน UTC จาก counter ฝั่ง server | รวมบัญชีที่ลบภายหลังในวันนั้น; ไม่นับ Legacy ที่ยังไม่สมัครออนไลน์ |
| ผู้เล่นกลับมา | active ที่ไม่ใช่บัญชีใหม่ตาม snapshot | ใช้ประกอบ retention ไม่ใช่ผู้เล่นพร้อมกัน |
| D1 / D7 / D30 retention | สัดส่วน cohort วันที่กำหนดที่กลับมาวันนี้ | ถ้า cohort ยังไม่มีให้แสดงไม่มีข้อมูล ไม่ใส่ 0% แทน |
| เศรษฐกิจ | คำสั่ง/รายรับรายจ่ายที่ server บันทึก | Client analytics แยกต่างหากและไม่ยืนยันเงิน |
| โฆษณา | claim แยก mode/status/verification | TEST claim ไม่ใช่ impression จริงและไม่ใช่รายได้ |
| รายได้จริง | รายได้จากผู้ให้บริการที่เชื่อมแล้วเท่านั้น | ตอนนี้ยังไม่เชื่อม ต้องแสดงไม่มีข้อมูลจริง |
| Workers / D1 / CPU / latency / errors | Metrics ของบริการที่ต้องเชื่อมจาก Cloudflare | ค่า null คือยังไม่มีข้อมูลจริง ไม่ใช่ใช้งาน 0 |
| Backup | หลักฐานงานส่งออก/ทดสอบ restore ที่บันทึกไว้ | Local restore check ไม่ใช่ remote production backup |

**แหล่งตรวจโควตาจริง:** [Cloudflare Dashboard](https://dash.cloudflare.com/) → Worker → Metrics; D1 → ฐานที่ต้องดู → **Metrics → Row Metrics** ตรวจทั้ง quota รวมบัญชีและ environment อื่นที่ใช้ allowance ร่วมกัน

## 4. ค้นหาผู้เล่นและตรวจรายการ

1. ในหน้า admin ใส่ชื่อเริ่มต้นหรือ Player ID เต็ม → **ค้นหา**
2. กดชื่อ/รหัสผู้เล่นเพื่อดูสถานะและประวัติธุรกรรมที่ server คืนให้
3. ถ้ารายการมากใช้ **หน้าถัดไป** ไม่โหลดผู้เล่นทั้งฐานในครั้งเดียว
4. เปรียบเทียบ transaction ID, command, revision, timestamp และผลที่บันทึก แทนการตัดสินจากภาพเงินบนหน้าจอผู้เล่นอย่างเดียว
5. สถานะผิดปกติเป็นข้อมูลให้ตรวจต่อ ไม่ใช่หลักฐานว่าโกงโดยอัตโนมัติ
6. การระงับ/เปิดบัญชีต้องกดยืนยันและพิมพ์ Player ID ให้ตรง ระบบทำ audit log ฝั่ง server

อย่าแก้เงินหรือไอเทมด้วย SQL เพื่อชดเชยทันทีเมื่อ response หาย ให้ตรวจรายการด้วย idempotency/revision ก่อน หากจะมีระบบชดเชยในอนาคตต้องเป็นคำสั่ง admin ที่มีเหตุผล วงเงิน และ audit log ไม่ใช้ client ส่ง JSON เซฟทับบัญชี

## 5. ตั้ง maintenance และปิดรับสมัคร

**หยุดรับบัญชีใหม่ แต่ให้คนเดิมตรวจบัญชี/กู้รายการได้:** ในหน้า admin ปิดรับสมัคร → ตรวจค่าที่จะเปลี่ยน → กดยืนยัน หากต้องการ master switch ให้ตั้ง `REGISTRATION_OPEN=false` ใน Worker และ Wrangler config ด้วย

**หยุดรายการใหม่ชั่วคราว:** เปิด Maintenance ในหน้า admin → อ่านข้อความยืนยัน → ยืนยัน ระบบยังเผื่อเส้นทางที่อนุญาต เช่น recovery/logout/export/admin ตาม policy ฐานข้อมูลต้องยังเหลือโควตาและพร้อมใช้งานจึงทำงานเหล่านี้ได้

**กรณี admin เข้าไม่ได้:** Cloudflare → Worker → Settings → Variables and Secrets ตั้ง `MAINTENANCE=true` และ deploy configuration ที่ตรงกัน ห้ามลบฐานหรือเปิด Paid เพื่อแก้เหตุขัดข้องเฉพาะหน้า

**ปิดระบบออนไลน์ทั้งหมด:** ตั้ง `ONLINE_ENABLED=false` แล้ว deploy การปิดนี้ทำให้เส้นทางออนไลน์ไม่เปิดบริการ อย่าเลือกเป็นวิธีแรกหากต้องการให้ผู้เล่นกู้ธุรกรรมที่กำลังค้าง; ใช้ maintenance ก่อนเมื่อฐานยังทำงานได้ Local/Legacy ที่แยกต่างหากยังคงมีเซฟเดิม แต่ห้ามนำการเล่น Local มาจ่ายรางวัลให้บัญชีออนไลน์

การปิด flag ไม่ลบผู้เล่นหรือรีเซ็ตฐาน เมื่อเปิดกลับใช้ข้อมูลและ revision เดิม

## 6. นโยบายป้องกันโควตา

ดูข้อมูลจริงจาก Dashboard แล้วเลือก policy ใน admin ไม่ถือว่าค่าเปอร์เซ็นต์ต่อไปนี้เป็นการวัดแบบทันทีหรือ hard cap:

| เป้าหมายใช้งาน | ระดับ | การดูแล |
| --- | --- | --- |
| ต่ำกว่า 60% | `normal` | ทำงานตาม flag ที่อนุญาต |
| 60% | `warn` | แจ้งเจ้าของ ตรวจแนวโน้มจนหมดวัน |
| 80% | `degraded` | หยุดรับสมัคร/งาน analytics/ads ที่ไม่จำเป็นตาม policy |
| 90% | `reserve` | กันโควตาสำหรับรายการที่เริ่มแล้ว จำกัดการเริ่ม battle ใหม่เมื่อมีระบบนั้น |
| ใกล้เต็มหรือเกิดเหตุ | `maintenance` | หยุดงานใหม่ เหลือเส้นทางที่จำเป็นเท่าที่ฐานยังทำงานได้ |

ระบบ foundation ไม่ดึง account-wide metrics ทุกคำขอ ไม่สามารถรับประกันว่า policy จะหยุดก่อน quota เต็มในกรณีโดนโจมตีหรือ metrics ล่าช้า ติดตามข้อมูลเพิ่มและคงส่วนสำรอง หาก D1 เต็มแล้วแม้ recovery ก็อาจต้องรอ reset ห้ามแต่งผลว่าบันทึกสำเร็จ

D1 Free reset เวลา **07:00 น. ไทย**; บริการอื่นอาจมีช่วงวัด/ข้อจำกัดต่างกัน ตรวจข้อความ error และ dashboard จริงก่อนระบุเวลาที่กลับมาได้

### 6.1 เพดานของแอปและการล้างประวัติ

ตัวเลขต่อไปนี้เป็นข้อจำกัดในโค้ดของเกม ไม่ใช่จำนวนผู้เล่นที่ Cloudflare รับประกันว่าจะรองรับได้ อ่านร่วมกับ [config](server/config.js), [repository](server/repository.js) และ [config generator](scripts/configure-online.mjs)

| รายการ | ข้อจำกัดที่ใช้ | ผลต่อการดูแล |
| --- | --- | --- |
| จำนวนบัญชี | `MAX_PLAYERS=250` เริ่มต้น; ปรับได้สูงสุด 1,000 | เมื่อถึงเพดานหยุดรับสมัครทั่วไป ไม่ลบบัญชีเดิม; ต้องวัด storage/CPU/rows จริงก่อนเพิ่ม |
| สมัครใหม่ | 100 ครั้งต่อวัน UTC ต่อฐาน | ใช้ counter ที่ไม่ลบพร้อมบัญชี จึงไม่คืนสิทธิ์สมัครในวันเดียวกันจากการลบบัญชี; bootstrap admin ยกเว้นเพดานแต่ถูกนับในสถิติ |
| Login nonce / OAuth state | Google และ GitHub ใช้โควตาร่วม รวม 2,000 ครั้งต่อวันต่อฐาน และ 10 ครั้งต่อนาทีต่อรหัสเครือข่าย | รหัสเครือข่ายใช้ HMAC เปลี่ยนทุกวัน ไม่เก็บ IP ตรงในตาราง nonce; budget เต็มต้องรอวัน UTC ใหม่ ไม่เพิ่ม retry ถี่ |
| GitHub OAuth ชั่วคราว | state/binding อายุ 5 นาทีและใช้ครั้งเดียว; ผล callback อ่านได้ครั้งเดียวภายใน 5 นาที | PKCE verifier ล้างเมื่อ callback ถูกยึดใช้; ไม่มี access/refresh token ในฐาน; cleanup ลบ `oauth_requests` ที่หมดอายุเป็นชุด |
| Session | ไม่เกิน 5 รายการที่ยังไม่เพิกถอนต่อบัญชี; อายุเริ่มต้นและสูงสุด 7 วัน | Sign-in ใหม่คง session ใหม่ไว้และเพิกถอนรายการเก่าเกินเพดาน อุปกรณ์เก่าอาจต้องเข้าสู่ระบบใหม่ |
| Receipt ธุรกรรม | ล่าสุด 512 รายการต่อบัญชี พร้อมเกณฑ์อายุ 30 วัน | รายละเอียดเก่าอาจไม่อยู่แล้ว แต่ `expectedRevision` เก่าจะไม่ทำให้จ่ายซ้ำ; ตรวจสถานะล่าสุด ไม่เปลี่ยน key เพื่อบังคับทำซ้ำ |
| สถิติรายวัน | 90 วัน | Export สถิติที่จำเป็นก่อนหมดอายุ โดยใช้เฉพาะข้อมูลที่มีสิทธิ์เก็บ |
| ขนาดข้อมูล | State ไม่เกิน 256 KiB; ผล receipt ไม่เกิน 32 KiB | หากเกินเพดานคำสั่งถูกปฏิเสธ ไม่ตัดทรัพย์สินของผู้เล่นเองเพื่อให้บันทึกได้ |

Config สำหรับออนไลน์เปิด cleanup ทุก 15 นาที ลบข้อมูลเก่าครั้งละไม่เกิน 250 แถวจากแต่ละตารางที่มีแผน cleanup และ battle ที่ปิดแล้ว 100 แถว: OAuth request เข้าเกณฑ์ทันทีเมื่อหมดอายุ, nonce/session เริ่มเข้าเกณฑ์หลังหมดอายุ 1 วัน, receipts หลังสร้าง 30 วัน, ad claims หลังหมดอายุ 30 วัน, daily analytics หลัง 90 วัน และ battle ที่ไม่ active หลังหมดอายุ 7 วัน ตัวนับ quota ลบเมื่อครบอายุของ counter นั้น การลบจำนวนจำกัดอาจทิ้ง backlog จึงไม่ใช่คำรับประกันว่าทุกแถวจะหายทันทีเมื่อครบอายุ

ตรวจ Cron Triggers และผลรันตามคู่มือตั้งค่า งานนี้หยุดทำความสะอาดขณะ `ONLINE_ENABLED=false` และการลบ/index maintenance ใช้ D1 writes ด้วย หากใกล้เต็มให้หยุดรับงานใหม่และตรวจ backlog แทนเพิ่มความถี่โดยไม่ประเมินโควตา ข้อมูลบัญชีหลักยังอยู่จนขอลบ; audit log ยังไม่มีนโยบายล้างตามอายุอัตโนมัติในรุ่นนี้ เจ้าของต้องกำหนดระยะเก็บ audit และ backup จริงก่อนเปิดทั่วไป

## 7. โฆษณา: ดูสถานะและการปิดฉุกเฉิน

- ปิดทันที: หน้า admin ตั้ง Ads mode เป็น **OFF** และ/หรือ Worker `ADS_MODE=OFF`; ไม่จำเป็นต้องแก้ข้อมูลผู้เล่น
- เปิด TEST เฉพาะ staging/development ที่ใช้ฐานแยก และต้องเปิดทั้ง environment flag กับตำแหน่งใน settings
- ทดลองได้ไม่เกิน 3 ต่อบัญชีต่อวัน ระบบ server เป็นผู้กำหนดวันและจำนวน; reward มีค่า 0 สำหรับ marker ทดสอบ
- `daily_reward_bonus`, `wave_reward_bonus`, `shop_free_reward` เป็นตำแหน่งสมัครใจ; รางวัลปกติไม่ถูกตัดเมื่อไม่ดู
- `return_to_base` ปิดเริ่มต้น ไม่ใช้ระหว่างต่อสู้ ไม่เปิดทุกเวฟ
- ตัวนับ callback/claim ไม่ใช่รายได้ ห้ามกดสร้าง impression หรือคลิกจริงอัตโนมัติเพื่อเพิ่มตัวเลข
- LIVE rewarded economy เปิดไม่ได้ด้วยการแก้ settings เพราะยังไม่มีการยืนยันจากผู้ให้บริการที่เชื่อถือได้

เมื่อ no-fill/error ผู้เล่นต้องเล่นต่อได้ เมื่อโฆษณาแสดงต้องหยุดเกม/เสียงและคืนค่าก่อนหน้าให้ถูกต้อง อย่าเปิดตำแหน่งที่ปุ่มสัญญาให้เงินแต่ backend ไม่สามารถจ่ายอย่างตรวจสอบได้

## 8. ส่งออกสถิติและข้อมูลบัญชี

**สถิติ:** หน้า admin → **ส่งออกสถิติ 7 วัน** ดาวน์โหลด CSV; ถ้าต้องการช่วงอื่นให้ใช้ช่วงที่ API รองรับ ข้อมูลนี้มาจากฐาน ณ เวลาที่ขอ ไม่รวมรายได้ที่ยังไม่เชื่อม

**ข้อมูลส่วนบุคคลของผู้เล่น:** ผู้เล่นใช้หน้าบัญชี → ส่งออกข้อมูล; `/api/account/export` ตรวจ session ของเจ้าของบัญชี ไม่มีช่องให้กรอก Player ID ของคนอื่นเพื่ออ่านข้อมูล บางประวัติมีขอบเขตตาม retention/จำนวนรายการ จึงไม่ใช้ไฟล์ส่วนบุคคลแทน full database backup

**Legacy save:** ใช้ปุ่มส่งออกเซฟเดิมก่อนเปลี่ยนเครื่อง/ล้าง browser ไฟล์นี้เป็นข้อมูลของ Local mode ไม่ใช่หลักฐานนำเงิน/เพชรเข้าสู่บัญชีแข่งขัน

ไฟล์ export/backup มีข้อมูลส่วนบุคคล เก็บในพื้นที่ส่วนตัว ห้ามแนบ issue สาธารณะหรือ commit ลง repository

## 9. Backup ก่อน migration และการสำรองปกติ

Time Travel ของ D1 production storage เปิดอัตโนมัติบน Free ย้อนกลับได้ 7 วัน แต่ต้องมี SQL export สำหรับการย้ายบริการ/ตรวจ restore และมีหลักฐานว่าใช้งานได้

### เตรียมกุญแจครั้งแรกด้วยหน้าเว็บ

1. เปิด `/backup-tools.html` ของเกมรุ่น foundation ได้เลยโดยไม่ต้อง sign-in และไม่ต้องมี DB; เมื่อตั้งบัญชีครบแล้วใช้ `/admin` → ภาพรวม → **สำรองและกู้คืนข้อมูล → กุญแจสำรองข้อมูลของเจ้าของ** ได้เช่นกัน
2. กด **สร้างคู่กุญแจใหม่** อ่านผลกระทบแล้วกดยืนยัน WebCrypto สร้าง RSA 3072 บิตใน browser นี้ ไม่ส่ง private key ไป server
3. กด **ดาวน์โหลด Private PEM** ตรวจว่าไฟล์บันทึกจริง เก็บเป็นความลับแยกจาก backup และมีสำเนาที่ปลอดภัย การปิดหน้านี้ล้างกุญแจที่ยังไม่ได้ดาวน์โหลด
4. กด **คัดลอก Public PEM** แล้วเปิด GitHub → repository → **Settings → Secrets and variables → Actions → Variables → New repository variable** ใช้ชื่อ `STAGING_BACKUP_PUBLIC_KEY` สำหรับ staging และ `PRODUCTION_BACKUP_PUBLIC_KEY` สำหรับ production วาง Public PEM ทั้งส่วน BEGIN/END ตามกุญแจของฐานนั้น ดูชื่อ settings ทั้งชุดใน [คู่มือย้ายบัญชี](ACCOUNT_MIGRATION_TH.md)
5. อย่าใส่ Private PEM ลง repository, GitHub Secret, Issue หรือ chat งาน CI ต้องรู้เพียง public key
6. หากเปลี่ยนกุญแจใหม่ ให้เก็บ private key เดิมไว้สำหรับ backup เก่า การเปลี่ยน public key ไม่เข้ารหัสไฟล์เก่าย้อนหลัง

หน้าเครื่องมือ standalone เป็น static utility ที่ไม่มี account API หรือสิทธิ์ดูฐาน จึงใช้เตรียมกุญแจก่อน migration ครั้งแรกได้ ถ้ายังไม่ deploy หน้าใหม่ ให้ deploy foundation แบบออนไลน์ OFF ก่อนตามคู่มือตั้งค่า แล้วค่อยสร้างกุญแจ ไม่มีข้อยกเว้นให้ข้ามการเข้ารหัสใน workflow

### ทำ backup

1. เลือกช่วงผู้เล่นน้อย และเปิด maintenance หาก export/migration อาจทำให้ฐานตอบช้า
2. GitHub → **Actions → Online database operations → Run workflow** → input `operation` เป็น **export**, `environment` ที่ตั้งใจ และ `confirm_database` เป็นชื่อฐานตรงทุกตัว
3. ตรวจชื่อฐาน/UUID ใน log ว่าเป็นฐานที่ตั้งใจ รอ job สำเร็จ
4. ดาวน์โหลด artifact `.zvtbackup` ของงานไปเก็บส่วนตัวทันที; เป็นข้อมูลเข้ารหัส AES-256-GCM โดยกุญแจข้อมูลห่อด้วย RSA-OAEP SHA256 ของเจ้าของ ตั้ง retention 7 วันและไม่ใช่ที่เก็บถาวร ไม่มี SQL plaintext อยู่ใน artifact
5. เก็บชื่อไฟล์, เวลาสำรอง UTC พร้อมเวลาไทย, commit/schema version และผล hash/ตรวจไฟล์ในบันทึกส่วนตัว
6. ตรวจสถานะ Time Travel ในเครื่องมือ D1 ตามเอกสาร หากจะ migrate ให้เก็บ bookmark ก่อนเริ่ม
7. ก่อน migration production workflow ต้อง export, เข้ารหัส และอัปโหลด artifact สำเร็จก่อน จึงค่อย apply migration พร้อมยืนยันชื่อฐานตามกติกา ห้ามข้าม

SQL export ที่กำลังทำอาจบล็อก query อื่น จึงไม่ควรทำถี่หรือช่วงโหลดสูง ไม่เปิด R2 หรือบริการเสียเงินเพียงเพื่อเก็บ backup โดยอัตโนมัติในโครงการงบ 0 บาท

[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [Import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

## 10. ทดสอบ restore อย่างปลอดภัย

1. ใช้ **staging เท่านั้น** กับ `operation=restore-check` ใน workflow operations ตาม input ที่แสดง
2. การทดสอบต้องใช้ฐาน/ไฟล์ local ที่แยกจาก production ตรวจ schema, row counts, foreign keys และข้อมูลตัวอย่าง ไม่ย้ายเงินจาก mock ไป production
3. บันทึกว่าการทดสอบเป็น local SQLite หรือ remote D1; หากยังไม่เคยทดสอบ remote ให้รายงานว่า **ยังไม่ทดสอบกู้คืนบน Cloudflare จริง**
4. ก่อนเปิดบริการจริง ต้องนำ export staging ไปกู้คืนฐาน D1 ทดสอบแยกและทดสอบ sign-in/state/transaction ที่ไม่ใช้ข้อมูลจริง
5. หาก backup อ่านไม่ได้/restore ไม่ผ่าน ให้คง production online OFF และแก้สาเหตุก่อน

**ถอดรหัสโดยไม่อัปโหลด:** เปิด `/backup-tools.html` หรือหน้า admin → สำรองและกู้คืนข้อมูล → **ถอดรหัสไฟล์สำรองในเครื่อง** → เลือก `.zvtbackup` และ Private PEM ที่คู่กัน → **ถอดรหัสและดาวน์โหลด SQL ส่วนตัว** ข้อมูลอ่านและถอดรหัสใน browser ไม่มีการส่งไฟล์/กุญแจขึ้น server และไม่มีการ restore อัตโนมัติ เครื่องมือนี้จำกัดไฟล์เข้ารหัส 64 MiB เพื่อไม่ใช้หน่วยความจำมือถือเกินควร ถ้าไฟล์ใหญ่กว่านี้ใช้เครื่องมือ offline ที่ตรวจสอบแล้วบนเครื่องผู้ดูแล

ตรวจถอดรหัสอย่างน้อยหนึ่งไฟล์ก่อนพึ่ง backup ชุดนั้นจริง ไฟล์ SQL ที่ได้เป็นข้อมูลส่วนตัวแบบอ่านได้ อย่าส่งกลับ GitHub หรือแนบใน Issue เมื่อถอดรหัสไม่ได้ต้องตรวจคู่กุญแจ/ไฟล์ ไม่ปิดการตรวจ authentication tag หรือบังคับอ่านไฟล์ที่เสีย

สำหรับผู้ดูแลที่ใช้ CLI คำสั่งตัวอย่างต้องเปลี่ยนชื่อให้ตรงฐานที่เลือก ตรวจชื่อก่อนทุกครั้ง:

```sh
npx wrangler d1 export zombiesvstowers-staging --remote --output=staging-backup.sql
npx wrangler d1 execute zombiesvstowers-restore-check --remote --file=staging-backup.sql
```

อย่า copy คำสั่งนี้ไปใช้กับ production และอย่าใส่ `--remote` ให้ automated test ที่ควรใช้ local

## 11. เมื่อจำเป็นต้องกู้ production จริง

**การ restore เป็นการเขียนทับข้อมูล ณ จุดเวลาที่เลือก** อาจทำให้ความคืบหน้าหลังจุดนั้นย้อนกลับ จึงต้องให้เจ้าของตัดสินใจจากเหตุการณ์จริง ไม่ทำอัตโนมัติเมื่อ CI แดงหรือ API ตอบช้า

1. เปิด maintenance/ปิดรับสมัคร ปิดโฆษณาและงานที่สร้างข้อมูลใหม่
2. เก็บ SQL export และ bookmark ของสถานะปัจจุบันก่อน แม้ข้อมูลมีปัญหา เพื่อย้อนการกู้คืนหรือสืบเหตุได้
3. ระบุเวลาล่าสุดที่ข้อมูลยังถูกต้อง ตรวจธุรกรรมและ migration ที่เกี่ยวข้อง ไม่เลือกเวลาจากการเดา
4. ทดลองข้อมูลที่ต้องกู้ในฐานแยกก่อน ถ้าทำได้
5. ตรวจรายชื่อคำขอลบข้อมูลหลังจุด backup และขั้นตอนนำการลบกลับมาใช้ เพราะ restore อาจคืนบัญชีที่ผู้เล่นลบแล้ว รุ่นนี้ยังไม่มีระบบ replay deletion อัตโนมัติ เป็น gate ก่อน production recovery
6. เจ้าของใช้ D1 Time Travel/เครื่องมือที่มีสิทธิ์ยืนยัน restore ด้วยชื่อฐานและจุดเวลาที่ตรวจแล้ว งานนี้ไม่มีปุ่ม automated production restore ใน workflow
7. ตรวจจำนวนบัญชี, identities, wallet/inventory revisions, transaction uniqueness และ sessions; จัดการ session/revocation และคำขอลบก่อนเปิดกลับ
8. บันทึกเหตุผล ผู้ดำเนินการ เวลา และผลตรวจ หากจำเป็นต้องย้อน restore ใช้ bookmark ที่ D1 คืนให้ตามเอกสาร
9. เปิดเฉพาะผู้ทดสอบก่อน แล้วเฝ้าดู errors/quotas จึงค่อยเปิดตามขอบเขตที่ผ่านเกณฑ์

การกู้คืนบัญชีไม่ต้องเปลี่ยน Player ID หรือสร้างบัญชีใหม่ทั้งระบบ การเปลี่ยน schema/สมดุลใช้ migration ไม่ล้างผู้เล่น

## 12. คำอธิบายข้อผิดพลาดและการทำต่อ

| Error / อาการ | ความหมาย | สิ่งที่ทำ |
| --- | --- | --- |
| `ONLINE_DISABLED` | master switch ปิดออนไลน์ | ตรวจ environment; production ของ foundation ควรยังปิด |
| `AUTH_REQUIRED` / `SESSION_EXPIRED` | ไม่มี session หรือใช้ต่อไม่ได้ | Sign-in ใหม่; ไม่ใช้เซฟ local แทนบัญชี |
| `BETA_ACCESS_REQUIRED` | GitHub/Google ยืนยันแล้วแต่ตัวตนยังไม่ได้สิทธิ์ beta | ใช้รหัสพร้อม prefix จากผลส่วนตัวเพิ่ม `ALLOWED_IDENTITIES` ตามสิทธิ์ที่เจ้าของอนุญาต ไม่ใช่ email/username |
| `AUTH_NOT_CONFIGURED` | DB/Turnstile หรือผู้ให้บริการที่เลือกตั้งค่าไม่ครบ | ตรวจ public Client ID กับ Worker secret ว่าเป็น OAuth App/environment เดียวกัน; Google ว่างได้เมื่อใช้ GitHub-only |
| `OAUTH_CANCELLED` | ผู้ใช้ยกเลิกหรือกลับก่อน GitHub อนุญาต | เริ่มผ่านปุ่ม GitHub ใหม่ หรือเลือก Legacy; ไม่แก้ฐาน |
| `LOGIN_EXPIRED` / `INVALID_CALLBACK` | state/cookie/ผล callback หมดอายุ ถูกใช้ หรือไม่ใช่เบราว์เซอร์เดียวกัน | เริ่ม flow ใหม่ ไม่ replay callback และไม่ปิด PKCE/state/cookie binding |
| `GITHUB_AUTH_FAILED` / `IDENTITY_UNAVAILABLE` | แลก code หรืออ่านตัวตนจาก provider ไม่สำเร็จ | ตรวจสถานะบริการ, Client ID/secret และ callback exact origin; ห้ามแสดง provider token/response ใน log |
| `GITHUB_SCOPE_REJECTED` | token มี scope ที่เกิน public identity | ใช้ OAuth App สำหรับเกมโดยเฉพาะและตรวจสิทธิ์เก่าที่ผู้ใช้เคยอนุญาต ไม่เพิ่มสิทธิ์ repo/user เพื่อให้ผ่าน |
| `INVALID_ORIGIN` / `CSRF_REJECTED` | origin/CSRF ไม่ตรง | ตรวจ `APP_ORIGIN`, cookie และ tab; ห้ามปิด CSRF |
| `ACCOUNT_CHANGED` | อีกแท็บเปลี่ยนบัญชี | หยุดรายการเดิมและกลับเข้าหน้าบัญชี |
| `REVISION_CONFLICT` | อีกคำขอแก้บัญชีไปแล้ว | โหลดสถานะใหม่และตรวจรายการก่อนส่งใหม่ |
| `IDEMPOTENCY_CONFLICT` | ใช้ key เดิมกับเนื้อหาต่างกัน | ตรวจ client/retry; ไม่เขียนทับ receipt |
| `MAINTENANCE` / `BUDGET_PROTECTION` | ระบบหยุดรับงานใหม่ | ดู policy และ Cloudflare metrics |
| `RATE_LIMITED` / HTTP 429 | ส่งถี่เกินหรือโควตาจำกัด | ชะลอ retry พร้อม jitter; ไม่วนส่งไม่หยุด |
| `LOGIN_BUDGET` | ครบ 2,000 คำขอ nonce/OAuth state รวมของวัน UTC ในฐานนี้ | รอวันใหม่เวลา 07:00 น. ไทยและตรวจการเรียกผิดปกติ; session ที่มีอยู่ไม่ต้องขอ nonce ใหม่ทุกครั้ง |
| `STATE_LIMIT` / `RESULT_LIMIT` | ข้อมูลเกินเพดานที่แอปกำหนด | เก็บ revision/คำสั่งที่ปฏิเสธไว้ตรวจโดยผู้พัฒนา ไม่รีเซ็ตบัญชีหรือทำให้เหมือนบันทึกแล้ว |
| `DATABASE_UNAVAILABLE` / D1 error | binding/ฐาน/บริการมีปัญหา | ดู dashboard และ ID ฐาน; รักษา pending intent |
| `AD_REWARDS_UNAVAILABLE` | ยังไม่มีสิทธิ์หรือวิธียืนยันรางวัล | คงปิดรางวัลจริง ผู้เล่นยังได้ของปกติ |
| `UNVERIFIED_AD_CALLBACK` | browser callback พิสูจน์โฆษณาไม่ได้ | ไม่จ่ายเงิน/เพชรจากคำขอนี้ |
| Battle verification unavailable | verifier ยังไม่พร้อม | ใช้ Legacy ต่อได้; ไม่เปิดอันดับ/เงินซื้อจริง |
| ข้อมูล admin เป็น “ไม่มีข้อมูลจริง” | ยังไม่เชื่อม metrics/provider | เปิด dashboard ผู้ให้บริการ ไม่ใส่เลขสมมติ |

## 13. กิจวัตรที่แนะนำและค่าใช้จ่าย

ก่อนเปิดช่วงทดสอบ: ดู CI/commit, quota, error, backup ล่าสุด และทดสอบบัญชีธรรมดาว่าเข้า admin ไม่ได้ ระหว่าง beta เปิด dashboard เมื่อจำเป็นและบันทึกแนวโน้ม ไม่เปิด polling ทุกไม่กี่วินาที หลังเปลี่ยน schema ให้ตรวจข้อมูลเดิมยังอ่านได้และลอง recovery หนึ่งรายการใน staging

ไม่มีส่วนของโครงการอนุญาตให้เปิด Paid plan, ซื้อโดเมน, เรียกเก็บเงินจริง หรือขยายบัญชีบริการเพื่อหลบ quota อัตโนมัติ การอ้างว่าค่าใช้จ่ายปัจจุบัน 0 บาทต้องตรวจ billing ของบัญชีเจ้าของจริงด้วย เอกสารนี้ยืนยันได้เฉพาะว่าการออกแบบไม่ต้องสมัครบริการเสียเงินเพิ่มและค่าเริ่มต้นปิดฟีเจอร์ที่ยังไม่พร้อม
