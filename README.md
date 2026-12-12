# Zombies vs Towers

เกมป้องกันฐานสำหรับเบราว์เซอร์ เล่นด้วยเมาส์ สัมผัส หรือคีย์บอร์ด ใช้ภาษาไทยและเก็บความคืบหน้าในเบราว์เซอร์ของผู้เล่น

**เล่นเกม:** [ZombiesVsTowers บนบัญชีใหม่](https://zombiesvstowers.thanawutmalirum29.workers.dev/)

โครงการย้ายเข้า repository [thanawutmalirum29-creator/ZombiesVsTowers](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers) และเผยแพร่จาก Cloudflare บัญชีแยกแล้วเมื่อ 11 ธันวาคม 2026 ผ่าน Workers Builds จาก `main` Production ยังรองรับ Legacy ที่เก็บเซฟในเบราว์เซอร์ ส่วน Staging เปิด Online Alpha สำหรับผู้ได้รับเชิญ อ่าน [คู่มือย้ายไปบัญชีใหม่](ACCOUNT_MIGRATION_TH.md) สำหรับรายละเอียดและงานบริการออนไลน์ที่ยังต้องเตรียม การย้าย repository ไม่ย้าย Secrets, ฐานข้อมูล D1 หรือเซฟในเครื่องไปด้วยโดยอัตโนมัติ

## สถานะ Online Alpha

เกมมีบัญชีผู้เล่น GitHub, Google ทางเลือก, session แยกอุปกรณ์, ธุรกรรม D1 และตัวตรวจ signed content แล้ว **Production ยังตั้ง ONLINE/ADS เป็น OFF** ส่วน Staging เปิดทดสอบบัญชี GitHub ที่ได้รับเชิญ ดูผลผู้ให้บริการจริงและ commit ที่ตรวจแล้วใน [รายงานความคืบหน้า](ONLINE_MASTER_PROGRESS_TH.md) เซฟ Legacy อยู่ใน browser ตาม origin และไม่ถูกอัปโหลดหรือรวมเป็นบัญชีออนไลน์อัตโนมัติ

เว็บไซต์เกมมีเฉพาะเกมและบริการผู้เล่น ระบบเจ้าของ, การจัดการประกาศ, สถิติสำหรับเจ้าของ, backup และเครื่องมือทดสอบอยู่ใน repository [zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) แยก origin/เซสชันทั้งหมด ไม่มีหน้าและ API ผู้ดูแลในเกม

ยังไม่พร้อมเปิดการต่อสู้ออนไลน์ทั่วไป: ตัวตรวจผลต้องผ่านหลักฐาน browser parity และ CPU ของ Workers จริงก่อน โค้ดยังคง gate การเล่นเวฟ/Challenge ออนไลน์, leaderboard และการชำระเงินจริง บัญชี Staging ใช้ทดสอบ login และรายการในฐาน อ่าน [คู่มือตั้งค่าเกม](OWNER_SETUP_TH.md), [การดูแลบริการผู้เล่น](OWNER_OPERATIONS_TH.md) และ [ผลตรวจ battle](docs/BATTLE_VERIFICATION_TH.md)

กติกาเศรษฐกิจปัจจุบันยังใช้การสร้างป้อมจากพิมพ์เขียว ไม่เปิดกาชารุ่นเก่ากลับมา ดู [การเทียบกติกาเดิม](docs/ECONOMY_SHARED_RULES_TH.md)

## แอป Android

โครงการ Android อยู่ใน [android/](android/) และใช้ Trusted Web Activity เปิดเกมจาก HTTPS origin ใหม่ผ่านเบราว์เซอร์ของเครื่อง แพ็กเกจถาวรคือ `com.zombiesvstowers.game`, รุ่นแรก `versionCode=1` / `versionName=2.0.0`, รองรับ Android 6 ขึ้นไปและ target API 36 การอัปเดตเว็บเผยแพร่จาก `main` ส่วนการเปลี่ยน native shell ใช้ APK/AAB รุ่นใหม่ที่เพิ่ม versionCode และเซ็นด้วยกุญแจเดิม

อ่าน [คู่มือสร้างแอปและรักษาลายเซ็นเดิม](android/README.md) ก่อนออกแต่ละรุ่น APK ใช้กุญแจ app-signing เดิม ส่วน AAB สำหรับ Play ใช้ upload key แยกกัน โครงการเก็บเพียง fingerprint สาธารณะและปฏิเสธการ build release เมื่อไม่มีหรือใช้กุญแจผิด ไฟล์กุญแจและรหัสผ่านเก็บในชุดสำรองส่วนตัวของเจ้าของ ไม่อยู่ใน repository หรือเว็บไซต์

ตัวแอปไม่ได้เปิด provider login/ระบบต่อสู้ออนไลน์เอง ความพร้อมของระบบเหล่านี้ขึ้นอยู่กับบริการของเว็บไซต์และ Feature Gates ข้างต้น การมี AAB ไม่ใช่การสมัครบัญชีหรือผ่านการตรวจ Google Play

อ่าน [รายงานส่งมอบและข้อจำกัด 12 ข้อ](docs/ONLINE_RELEASE_STATUS_TH.md) และ [ผลทดสอบ API/โหลดในเครื่อง](docs/ONLINE_VALIDATION_TH.md) ก่อนเปิด staging; ตัวเลขบัญชีจำลองไม่ใช่จำนวนผู้เล่น Production ที่รับรองแล้ว

![ฐานป่าสนใน Zombies vs Towers](assets/art/outpost.webp)

## วิธีเล่น

1. จากศูนย์บัญชาการ กด **เข้าสนามรบ** เลือกช่องว่างหรือกด **จัดชุด 3 ป้อม** ผู้เล่นใหม่มีป้อมพื้นฐาน 3 ป้อม ควรวางครบก่อนเริ่ม
2. กด **เริ่มเล่นต่อเนื่อง** เมื่อพร้อม เกมจะเล่นเวฟต่อกันอัตโนมัติ แตะศัตรูเพื่อโฟกัส แตะป้อมเพื่อดูสถานะหรือเปลี่ยนเป้าหมาย อัปเกรด วาง ย้าย อีโว และคืนคลังได้ระหว่างเตรียมเวฟ
3. กลับฐานเพื่อสร้างป้อมจากพิมพ์เขียวและเพชร รับเสบียงรายวัน ทำภารกิจ หรือวิวัฒนาการป้อม เวลาและการเกิดศัตรูพักเมื่อเปิดเมนู กลับฐาน หรือสลับแท็บ

**แคมเปญไม่มีเวลาจำกัด แพ้เมื่อป้อมที่วางอยู่ไม่มีตัวใดพร้อมรบ** ป้อมที่กำลังฟื้นยังไม่นับ แม้หลอด HP กำลังเพิ่ม ป้อมฮีลช่วยรักษาเลือดและเติมหลอดฟื้นรวมครั้งละ 2 เป้าหมาย ป้อมหนึ่งรับการเร่งได้รวม 50% ต่อการแตกหนึ่งครั้ง ได้ป้อมฮีลแน่นอนหลังเวฟ 15 และ 35

ทุกเวฟจบจะบันทึกผลและรางวัลก่อนซ่อมป้อมเต็ม จากนั้นแสดงชนิดและจำนวนศัตรูของเวฟถัดไปพร้อมนับถอยหลัง **3 วินาที** แล้วเริ่มให้เอง หากแพ้ในแคมเปญจะลองเวฟเดิมหลังแสดงตัวอย่าง 3 วินาที การนับถอยหลังไม่เร่งตามความเร็วเกม และพักเมื่อเปิดเมนู กลับฐาน หรือสลับแท็บ คำแนะนำศัตรูครั้งแรกจะแสดงเมื่อกลับมาเล่นแบบควบคุมเอง

กด **ยกเลิกอัตโนมัติ** ได้ระหว่างรบหรือระหว่างนับถอยหลังเพื่อหยุดการเริ่มเวฟต่อไป การรบที่เริ่มแล้วจะเล่นจนจบ หากต้องการหยุดการรบทันทีให้กด **ถอนกำลัง** ซึ่งยกเลิกการเล่นต่อเนื่องด้วย กด **เล่นต่อเนื่อง** ระหว่างรบเพื่อเปิดกลับ หรือกดเริ่มจากช่วงเตรียมอีกครั้งได้ โหมดฝึกเล่นครั้งเดียวตามเวฟที่เลือก ช่วงเตรียมย้ายป้อมพร้อมเลเวลกับโมดูล หรือคืนเข้าคลังเพื่อรับค่าอัปคืนเต็มตามเหรียญและเครดิตที่ลงทุน

**โรงสร้างป้อม** แสดงพิมพ์เขียวเฉพาะของป้อมพื้นฐานทั้ง 24 ชนิด พร้อมแหล่งดรอป อัตราต่อศัตรูหนึ่งตัว และค่าเพชร เลือกด่านฟาร์มที่เคยผ่านเพื่อเก็บชิ้นที่ยังขาด การผ่านบอสซ้ำให้ 2 เพชรและ 2 ชิ้นส่วนโมดูล หลังผ่านด่าน 100 เปิดวิจัยด้วยเหรียญซึ่งเพิ่ม HP และดาเมจให้ป้อมชนิดนั้นทุกตัว รวมร่างอีโว [สมุดภาพพิมพ์เขียวทั้ง 24 แบบ](docs/BLUEPRINT_ATLAS_TH.md) · [ตารางป้อม ซอมบี้ และผลจำลอง](docs/BLUEPRINT_ECONOMY_TH.md)

เมื่อรีโหลด เกมจะเก็บทรัพยากร คลังป้อม ด่าน และป้อมที่วางแล้ว จากนั้นให้จัดแนวป้องกันก่อนเริ่มเวฟปัจจุบันใหม่ การเล่นอัตโนมัติจะปิดไว้จนกดเริ่ม ข้อมูลบันทึกผูกกับเบราว์เซอร์และโดเมนที่เล่น

### จัดทีมป้อม

เปิด **จัดทีมป้อม** จากฐานหรือช่วงเตรียมเวฟ เลือกทีมเพื่อแก้ไขได้ทันที แล้วกด **ใช้งานทีมนี้** เมื่อต้องการเปลี่ยนแนวรบ ทีม 1–3 ฟรี ทีม 4 และ 5 ปลดล็อกถาวรตามลำดับด้วย 40 และ 100 เพชร ป้อมและโมดูลที่อยู่ในทีมจะถูกจองไว้จนกว่าจะถอดออก การเกิดใหม่คืนสมาชิกทุกทีมเข้าคลังและเก็บชื่อกับสิทธิ์ปลดล็อกไว้

เมื่อเปิดเซฟเดิม เกมจะเก็บข้อมูลก่อนย้ายไว้ที่ `tvz_before_saved_teams` และกำหนดให้ป้อมบนสนามเดิมเป็นทีม 1 โดยใช้ตำแหน่ง เลเวล โมดูล โหมดเล็ง และเงินลงทุนเดิม ข้อมูล `saved_teams.version` รุ่น 1 เก็บหมายเลขทีมที่ใช้งานและทีมสำรอง ส่วน `placed_towers` เก็บสมาชิกทีมที่ใช้งานเพียงชุดเดียว การสลับทีมเปลี่ยนเจ้าของรายการทั้งสองภายในธุรกรรมเดียว

### โหมดท้าทาย

เลือก **โหมดท้าทาย** ที่ฐาน แต่ละรอบเริ่มจากเลเวลที่ยังไม่ผ่านบนสนามว่าง ใช้ป้อมที่ว่างอยู่ในคลังแคมเปญ รวมถึงร่าง Evo ทุกป้อมเริ่มที่เลเวล 1 และใช้เหรียญท้าทายในการอัปเกรด สำหรับ One Tower เลือกได้ชนิดเดียวตลอดรอบและวางได้ครั้งละ 1 ป้อม กด **ออกจากชาเลนจ์** เพื่อดูรางวัลรวมที่ส่งกลับฐาน เวฟหลักที่พักไว้จะเล่นต่อได้จากจุดเดิม

One Tower, No Upgrade และ Speedrun มีเลเวลไม่จำกัดและบันทึกความคืบหน้าแยกกัน: ผ่านหนึ่งเวฟเท่ากับผ่านหนึ่งเลเวล ศัตรูแข็งแกร่งขึ้นทุกเลเวล มีบอสทุก 10 เลเวล รับเงินรางวัลเข้าฐานทันทีเมื่อผ่านเลเวลและ 2 เพชรเมื่อผ่านบอสครั้งแรกของเลเวลนั้น Speedrun มีเวลาต่อเวฟ 45 วินาที (55 วินาทีสำหรับบอส) และจะเริ่มจับเวลาใหม่ทุกเลเวล เซฟเดิมใช้จำนวนเวฟสะสมเป็นจุดเริ่มต่อ เช่น ผ่าน 64 เวฟเริ่มเลเวล 65 โดยคงคะแนนระบบเดิมแยกไว้

การเล่นต่อเนื่องใช้ได้เมื่อผ่านเลเวลท้าทายเช่นกัน โดยช่วงแสดงศัตรู 3 วินาทีไม่นับรวมเวลาต่อเวฟของ Speedrun เมื่อแพ้ หมดเวลา หรือออกจากชาเลนจ์ รอบท้าทายจะจบตามกติกาเดิม

## พัฒนาและทดสอบ

ใช้ Node.js 24 และ npm

```sh
npm ci
npm run dev
```

เปิด <http://127.0.0.1:3000> หากต้องการเปลี่ยนพอร์ตให้ตั้ง `PORT`

```sh
npm test
npx playwright install --with-deps chromium webkit
npm run test:e2e
npm run build
```

Playwright ทดสอบ build จริงบน Chromium ทั้งจอมือถือและเดสก์ท็อป รวมถึง WebKit ในขนาดและการสัมผัสแบบ iPad ตั้ง `CHROMIUM_PATH` หรือ `WEBKIT_PATH` ได้หากต้องการใช้เบราว์เซอร์ที่ติดตั้งไว้ ตัวจำลองบาลานซ์ใน `devtools/topic7_validation.js` รันด้วย Node ได้โดยตรง

## Cloudflare Workers (Static Assets และ Player API)

เชื่อม repository private `thanawutmalirum29-creator/ZombiesVsTowers` กับ Workers Builds ในบัญชี Cloudflare ของเจ้าของ Root directory `/`, Build command `npm run build` ตัว build ตรวจ signed content ก่อนสร้าง `dist/` และไม่คัดลอกโค้ด server, secret, Android signing material หรือระบบเจ้าของไปเป็น public assets

| เป้าหมาย | Deploy command | Origin |
| --- | --- | --- |
| Production | `npx wrangler deploy --env=""` | `https://zombiesvstowers.thanawutmalirum29.workers.dev` |
| Staging | `npx wrangler deploy --env staging` | `https://zombiesvstowers-staging.thanawutmalirum29.workers.dev` |

Production ใช้ top-level [wrangler.jsonc](wrangler.jsonc) และ Staging ใช้ `env.staging`; ทั้งสองมี D1 binding ที่ระบุเป้าหมายไว้แล้ว เก็บ secret ใน Worker ที่ตรง environment และคง Production online ปิดจนมีหลักฐานพร้อมจริง ขั้นตอน GitHub/Turnstile/Google ทางเลือกอยู่ใน [OWNER_SETUP_TH.md](OWNER_SETUP_TH.md)

Remote migration, encrypted backup และ restore-check ทำจาก [repository ผู้ดูแล](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) เกมไม่เผยแพร่เครื่องมือเหล่านี้ การทดสอบฐาน local ยังแยกจาก remote:

```sh
npm run db:migrate:local
npm run dev:online
```

Automated auth tests ใช้ D1 ชั่วคราวกับ provider fixtures ไม่เรียกบัญชีจริงหรือรับรองผลผู้ให้บริการจริง ตรวจ package โดยไม่เผยแพร่ได้ด้วย:

```sh
npm run build
npx wrangler deploy --dry-run --env=""
```

## Cloudflare Pages (URL เกมฟรีที่ใช้บัญชีออนไลน์เดิม)

`npm run build` สร้างเว็บสแตติกไว้ที่ `dist/` รวมฟอนต์และภาพในตัว เปิดเสิร์ฟผ่าน HTTP(S) เพื่อให้เบราว์เซอร์โหลด ES modules ได้ เอกสารออกแบบเดิมและเครื่องมือพัฒนาอยู่ภายนอกโฟลเดอร์เผยแพร่

Workflow **Game checks** ทำงานเมื่อเปิดหรืออัปเดต PR ส่วน **Deploy to Cloudflare Pages** เป็นช่องทางสำรองที่ไม่เปิดใช้งานอัตโนมัติโดยค่าเริ่มต้น โดยตั้งใจใช้ Cloudflare Workers Builds ที่เจ้าของเชื่อมกับ repository ใหม่เป็นช่องทางหลัก หากต้องการเผยแพร่ Pages ให้สั่ง Run workflow จาก Actions หรือกำหนด repository variable `CLOUDFLARE_PAGES_AUTO_DEPLOY=true` เพื่อเปิดการเผยแพร่เมื่อ push เข้า `main` หรือส่งแท็ก `deploy-*` โดยใช้

- `CLOUDFLARE_API_TOKEN` ใน Actions secrets ให้สิทธิ์ **Account → Cloudflare Pages → Edit** สำหรับบัญชีเป้าหมาย
- `CLOUDFLARE_ACCOUNT_ID` ใน Actions secrets หรือ variables

โปรเจกต์ Pages `zvt-play-20261212` ใช้ `https://zvt-play-20261212.pages.dev` เป็น URL เพิ่มเติมของเกมเดียวกัน `npm run build:pages` ตรวจลายเซ็นและชุดไฟล์สาธารณะเหมือน Workers แล้วสร้าง `pages/dist-pages/` แยกจาก `dist/` โดยเพิ่ม `_routes.json` ให้เฉพาะ `/` และ `/api/*` เข้า Pages Functions รูป เสียง JavaScript และ `/ads.txt` จึงเสิร์ฟเป็นไฟล์สแตติก

หน้าแรกใช้ปฏิทินเวลาไทยใน `server/festivalPage.js` เลือกภาพหน้าอัปเดตและภาพแชร์ให้ตรงกันตั้งแต่ HTML แรก หากต้องการแชร์ธีมเฉพาะตลอดปี ให้เติม `?theme=christmas`, `?theme=lunar-new-year`, `?theme=songkran`, `?theme=halloween`, `?theme=loy-krathong` หรือ `?theme=default` สำหรับภาพปกติ ลิงก์เหล่านี้ไม่เปลี่ยนแผนที่ที่เลือกไว้ในเกม

Pages Git integration ใช้ Root directory `pages`, Build command `npm --prefix .. ci && npm --prefix .. run build:pages`, Output directory `dist-pages` และ Node `24.24.0` ไฟล์ผลลัพธ์ต้องอยู่ภายใน root ของโปรเจกต์ Pages: อย่าใช้ `../dist-pages` เพราะ Cloudflare ปฏิเสธไดเรกทอรีผลลัพธ์นอก root การตั้งค่า `pages/wrangler.jsonc` ผูก `GAME_SERVICE` กับ Worker `zombiesvstowers` เดิม ไม่มี D1 หรือ Durable Object ชุดใหม่ คำขอ API รักษา URL, Origin, cookie และ CSRF header ไว้ทั้งชุด และไม่มีการส่งผ่านเครือข่ายสาธารณะสำรอง Preview ไม่มี Service Binding และไม่สามารถใช้บัญชี Production ผ่าน hostname อื่นได้

`npm run deploy` เรียก Wrangler จากไดเรกทอรี `pages/` เพื่อใช้ `pages/wrangler.jsonc` และ Pages Functions ชุดเดียวกับ Git integration โดยไม่ใช้ `--config` ซึ่ง Pages deploy ไม่รองรับ ไฟล์ `wrangler.pages.jsonc` ที่ root เก็บค่าคู่กันสำหรับตรวจความสอดคล้องเท่านั้น CLI จำกัดบัญชี Cloudflare เดิม `75831f8d3b9b68c374052b0e3fb15c4f` และ production branch `main` การเผยแพร่ Pages ไม่เปลี่ยน `APP_ORIGIN` ของ Workers หรือลิงก์เริ่มต้นของ Android TWA ผู้ดูแลต้องเพิ่ม hostname Pages ที่ระบุไว้อย่างเจาะจงใน Turnstile, GitHub callback และ Google authorized JavaScript origins ก่อนทดสอบล็อกอินจริง

บัญชี Online บน URL ใหม่อ่านและเขียนฐาน Production เดิม เมื่อเข้าสู่ระบบด้วยผู้ให้บริการและบัญชีเดิมจะพบข้อมูลผู้เล่นเดิม แต่ cookie เป็นแบบ HttpOnly/Secure เฉพาะแต่ละ hostname จึงต้องเข้าสู่ระบบบน URL ใหม่อีกครั้ง โฆษณายังคง OFF และการมี meta/`ads.txt` ไม่ใช่หลักฐานว่า Google อนุมัติแล้ว

**Google บน Pages:** `PAGES_GOOGLE_ENABLED=false` ใน Worker Production หมายถึงยังไม่ได้เปิด Google สำหรับ hostname Pages ใหม่ ส่วน Google บน Workers/TWA เดิมคงการทำงานเดิมไว้ และ GitHub บน Pages ใช้ callback ที่เพิ่มไว้แล้ว ผู้ที่เคยเล่นด้วย Google ต้องใช้ลิงก์ Workers เดิมเพื่อเข้าบัญชีเดิมจนกว่าจะตั้งค่า Pages พร้อม ผู้มีสิทธิ์แก้ Google OAuth client ต้องเพิ่ม `https://zvt-play-20261212.pages.dev` ใน Authorized JavaScript origins ของ client เดิม ตรวจ Turnstile hostname แล้วจึงตั้ง `PAGES_GOOGLE_ENABLED=true` และ Deploy Worker จากนั้นทดสอบ Google Login จริงก่อนประกาศพร้อมใช้งานและปรับข้อความสถานะในคู่มือ การอัปเกรดแผน Cloudflare ไม่เปิดสวิตช์นี้ให้อัตโนมัติ

ข้อมูล Legacy เก็บใน localStorage ของโดเมนที่เล่น; บัญชี Online ใช้ D1 ของ environment แยกกัน การคัดลอก repository หรือเผยแพร่ที่โดเมนใหม่ไม่ย้ายเซฟระหว่าง `pages.dev` และ `workers.dev` หรือระหว่างบัญชี Cloudflare ให้โดยอัตโนมัติ [เว็บไซต์เดิม](https://zombiesvstowers.tanawutmalirum29.workers.dev/) เป็นช่องทางเปิดเซฟเดิมด้วยเบราว์เซอร์และเครื่องที่เคยเล่น ลิงก์นี้เก็บไว้สำหรับประวัติโครงการและการเข้าถึงเซฟเดิม ไม่ใช่ URL เผยแพร่ของบัญชีใหม่

## เตรียมโฆษณาโดยยังปิดการส่งจริง

ดู [คู่มือโฆษณาและเงื่อนไขก่อนเปิด](docs/ADVERTISING_PREPARATION_TH.md) สำหรับแบนเนอร์ 7 จุด, H5 5 จุด, สวิตช์ในแอดมินแยก, CMP, TWA และผลกระทบโควตา ค่า deployment ทุกประเภทเริ่ม OFF; Publisher ID หรือ reported approval ไม่เปิดโฆษณาหรือบัฟให้เอง ใช้ `npm run test:ads` และ `npm run test:ads:ui` ทดสอบ Mock โดยไม่เรียก Google Ads
