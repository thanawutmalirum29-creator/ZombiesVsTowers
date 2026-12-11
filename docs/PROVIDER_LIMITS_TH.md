# ข้อจำกัดบริการและการตัดสินใจสำหรับงบเริ่มต้น 0 บาท

ตรวจเอกสารทางการวันที่ **11 ธันวาคม 2026** เขตเวลา Asia/Bangkok เอกสารนี้อธิบายกรอบออกแบบ ไม่ใช่ผลวัดจากบัญชี Cloudflare ของเจ้าของเกม และไม่ใช่การรับประกันว่าข้อกำหนดผู้ให้บริการจะไม่เปลี่ยน

## 1. Cloudflare Free

| บริการ | ขีดจำกัดที่ตรวจพบ | ผลต่อเกม |
| --- | --- | --- |
| Workers Free | 100,000 requests/วัน, CPU 10 ms ต่อ invocation, หน่วยความจำ 128 MB | รวม API ให้น้อยครั้ง ไม่ประมวลผลทุกกระสุนหรือทุก kill บนเซิร์ฟเวอร์ |
| Static Assets | คำขอไฟล์ static ฟรีและไม่จำกัดตามราคา Workers | เสิร์ฟรูป เสียง CSS และ JavaScript โดยตรง; ใช้ Worker ก่อนเฉพาะ API/หน้าที่ต้องตรวจสิทธิ์ |
| D1 reads | 5,000,000 rows/วัน | สร้าง index, อ่านบัญชีเป็นชุด, จำกัดจำนวนผลลัพธ์ |
| D1 writes | 100,000 rows/วัน | ใช้ข้อมูลจริงจาก `meta.rows_written`; index และการลบข้อมูลก็ใช้โควตา |
| D1 storage | 500 MB ต่อฐานข้อมูล Free, 5 GB รวมทั้งบัญชี, สูงสุด 10 ฐานข้อมูล | แยก staging/production และจำกัดประวัติ; 5 GB ไม่ใช่ขนาดที่ฐานข้อมูลเดียวใช้ได้ |
| D1 Time Travel | ย้อนกลับได้ 7 วันบน Free | เปิดให้อัตโนมัติ แต่ยังต้องทดสอบกู้คืนและส่งออกสำเนาแยก |
| Turnstile Free | สูงสุด 20 widgets, 10 hostnames/widget, challenges ไม่จำกัด | ใช้ widget แยกสภาพแวดล้อมได้ ไม่ต้องซื้อ CAPTCHA |

แหล่งข้อมูล: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)

โควตารายวัน D1 เริ่มใหม่เวลา **00:00 UTC หรือ 07:00 น. ประเทศไทย** เมื่อโควตา Free เต็ม D1 จะตอบข้อผิดพลาดและไม่รับ query เพิ่มจนกว่าโควตาจะกลับมา ห้ามอัปเกรด Paid อัตโนมัติ ระบบต้องแจ้ง maintenance และเก็บคำขอที่ยังไม่ทราบผลไว้เพื่อตรวจสอบซ้ำ

อย่าตั้ง `assets.run_worker_first: true` ให้ทุกเส้นทาง เพราะจะทำให้การขอไฟล์เรียก Worker ด้วย ควรระบุเส้นทางเช่น `/api/*`, `/admin` และเส้นทาง admin ที่ใช้จริง ไฟล์ที่โหลดตรงผ่าน Static Assets ยังต้องไม่มี secret หรือข้อมูลผู้เล่นอยู่ภายใน [วิธีเลือกเส้นทาง Worker](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)

ตัวเลขข้างต้นเป็นโควตารวมของบัญชีหรือผลิตภัณฑ์ตามเอกสาร การมีหลายเกม/หลาย environment ในบัญชีเดียวไม่ได้ทำให้ได้โควตาแยกตามจำนวนผู้เล่น

### เพดานที่แอปตั้งเพิ่มเอง

เพื่อจำกัดฐานข้อมูลในช่วง beta โค้ดตั้ง `MAX_PLAYERS=250` (เพดานการปรับ 1,000), สมัครทั่วไป 100 ครั้งต่อวัน UTC, login nonce 2,000 ครั้งต่อวันต่อฐานและ 10 ครั้งต่อนาทีต่อ daily-HMAC IP การสมัครใช้ counter ถาวรตามวันจึงไม่รีเซ็ตเมื่อลบบัญชี ผู้ดูแลที่ตรวจแล้ว bootstrap ได้แม้ปิดสมัครหรือครบเพดาน

ประวัติ receipt จำกัดล่าสุด 512 รายการต่อบัญชีและ 30 วัน; session ที่ยังไม่เพิกถอนสูงสุด 5 รายการ อายุไม่เกิน 7 วัน; daily analytics เก็บตามเกณฑ์ 90 วัน Config ที่สร้างสำหรับออนไลน์ใส่ cron ทุก 15 นาทีเพื่อล้างเป็นชุดละไม่เกิน 250 แถวต่อกลุ่มตาราง และ 100 battle ที่ปิดแล้วต่อรอบ ต้องมี `ONLINE_ENABLED=true` และตรวจการทำงานจริงก่อนอ้างว่า retention ได้ผล การ cleanup เองใช้ reads/writes และอาจมี backlog

ข้อจำกัดเหล่านี้อ้างจาก [server/config.js](../server/config.js), [server/repository.js](../server/repository.js) และ [scripts/configure-online.mjs](../scripts/configure-online.mjs) ไม่ใช่ผลทดสอบว่ารับ 250 DAU หรือ 250 คนพร้อมกันบน Free ได้ ก่อนเพิ่มเพดานต้องวัด API requests, rows read/written, storage และ CPU บน staging จริง

## 2. D1 transaction, concurrency และการส่งซ้ำ

`DB.batch()` ทำหลาย statement ใน SQLite transaction เดียวและยกเลิกทั้งชุดเมื่อเกิดข้อผิดพลาด ห้ามใส่ `BEGIN`/`COMMIT` เอง แต่การอ่านข้อมูลใน JavaScript ก่อนเรียก batch ยังมีโอกาสชนคำขออื่น จึงต้องมี revision condition และ unique constraints ในฐานข้อมูล

แนวทางในโครงการ:

- คลัง เงิน เพชร ทีม โมดูล พิมพ์เขียว และความคืบหน้าอยู่ใน aggregate ของ `player_state` ที่มี schema version และ revision
- Client ส่ง intent พร้อม `expectedRevision` และ `idempotencyKey`; ไม่ส่ง JSON เซฟไปแทนบัญชี
- บันทึกบัญชีและ transaction แบบ atomic; กุญแจส่งซ้ำผูกกับผู้เล่นและเนื้อหาคำสั่ง
- เมื่อคำตอบหาย ส่ง intent เดิมพร้อม key เดิม ห้ามสุ่ม key ใหม่ให้รายการเดิม
- ถ้าคำขอชน revision ให้โหลดข้อมูลล่าสุดและให้ผู้เล่นตรวจรายการใหม่ ห้ามนำผลที่คำนวณจากข้อมูลเก่าทับบัญชี

D1 อาจ commit สำเร็จแม้ฝั่งแอปรอจน timeout หรือได้รับ 5xx จึงห้ามถือว่า network error หมายถึงรายการไม่เกิดขึ้น ฐานข้อมูล D1 แต่ละตัวประมวลผล query ทีละงานและอาจตอบ overloaded เมื่อคิวเต็ม

แหล่งข้อมูล: [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/), [Retry and idempotent writes](https://developers.cloudflare.com/d1/best-practices/retry-queries/), [D1 concurrency](https://developers.cloudflare.com/d1/platform/limits/)

## 3. Battle verification และการจัดอันดับ

ข้อจำกัด 10 ms ของ Workers Free ทำให้ต้องวัดการตรวจ replay จริงก่อนเลือกวิธี ตรวจ Battle ID, seed, ระยะเวลา หรือผลรวม kill อย่างเดียวพิสูจน์ไม่ได้ว่าผู้เล่นต่อสู้ถูกกติกา

รุ่น foundation ยังไม่มี deterministic verifier ที่ผ่านเกณฑ์สำหรับการต่อสู้ทุกระบบของเกม จึงล็อกการต่อสู้ออนไลน์ การจัดอันดับแข่งขัน และการซื้อทรัพยากรจริงไว้ การตั้ง flag เพียงอย่างเดียวไม่ทำให้ verifier ที่ยังไม่มีพร้อมใช้งาน โหมด Local/Legacy ต้องคงเดิมและไม่โอนทรัพยากรเข้าบัญชีออนไลน์

ค่า latency และ CPU จาก Node, SQLite หรือ local emulator เป็นผลของเครื่องทดสอบเท่านั้น จำนวนผู้เล่นที่รองรับจริงต้องวัดใน staging บน Cloudflare โดยไม่ยิง load test ใส่ production

## 4. Analytics และโควตาที่อาจมาช้า

หน้า pricing หลักของ Analytics Engine ณ วันที่ตรวจระบุ Free 100,000 data points/วัน และ 10,000 read queries/วัน พร้อมข้อความว่ายังไม่เริ่มคิดค่าบริการตามตาราง จึงไม่ควรยึดข้อความนี้เป็นคำสัญญาระยะยาว ใช้ D1 daily aggregates เป็นทางเลือกพื้นฐาน และเปิด Analytics Engine เฉพาะเมื่อเจ้าของตรวจแผนปัจจุบันแล้ว

Analytics Engine เก็บข้อมูล 3 เดือน รองรับสูงสุด 250 data points ต่อ invocation; แต่ละจุดมี blobs/doubles/index ตามเพดานที่ระบุไว้ในเอกสาร ไม่ควรส่งหนึ่งจุดต่อ zombie หรือกระสุน

[Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/), [Analytics Engine limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/)

GraphQL Analytics API มีค่าเริ่มต้น 300 queries ในช่วง 5 นาที พร้อมข้อจำกัด dataset/field ตามแผน ใช้ snapshot ที่มีเวลาอัปเดตแทนการเรียก API ทุกครั้งที่ผู้เล่นทำรายการ เป้าหมายเตือน 60%, ลดงาน 80%, จำกัดเวฟใหม่ 90% เป็นนโยบาย ไม่ใช่ hard limit ที่รับรองว่าหยุดได้ทันทุกกรณี [GraphQL limits](https://developers.cloudflare.com/analytics/graphql-api/limits/)

D1 query latency ใน metrics วัดเฉพาะช่วงทำ SQL ไม่รวมเวลารอคิว/เครือข่ายทั้งหมด และคำขอที่ล้มก่อนเริ่ม SQL อาจไม่ปรากฏในกราฟ ดังนั้น “กราฟว่าง” ไม่ได้แปลว่าไม่มีปัญหา ใช้ end-to-end latency และ error rate ประกอบ [D1 metrics](https://developers.cloudflare.com/d1/observability/metrics-analytics/)

หากยังไม่เชื่อมข้อมูล Workers CPU, account-wide quota, รายได้จากผู้ให้บริการ หรือ backup จริง หน้า admin ต้องแสดงว่า **ยังไม่มีข้อมูลจริง** ไม่คำนวณตัวเลขสมมติมาแสดงเป็น production

## 5. Google Identity และ Turnstile

ใช้ Google Identity Services แบบรับ ID token ผ่าน callback แล้วส่งให้ backend ตรวจลายเซ็น `iss`, `aud`, `exp` และ nonce ระบุตัวผู้เล่นด้วย `sub` ที่ตรวจแล้ว Session ของเกมแยกจากอายุ Google ID token และใช้ cookie ที่ JavaScript อ่านไม่ได้ การตั้งชื่อหรืออีเมลใน browser ไม่ใช่หลักฐานตัวตน

[Verify Google ID tokens](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [GIS setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid), [Nonce reference](https://developers.google.com/identity/gsi/web/reference/html-reference)

โหมด Testing ของ Google Auth Platform **ไม่ใช่ตัวจำกัด closed beta ที่เพียงพอ** สำหรับ Sign in with Google: เอกสารมีข้อยกเว้นสำหรับ scope พื้นฐาน/การ sign-in ซึ่งไม่บังคับรายชื่อ test users แบบเดียวกับ scope อื่น ต้องใช้ allowlist และการเปิดรับสมัครของ backend ของเกม [Manage App Audience](https://support.google.com/cloud/answer/15549945)

Turnstile ต้องเรียก Siteverify จากเซิร์ฟเวอร์ ตรวจ hostname/action และปฏิเสธ token หมดอายุ เอกสารล่าสุดแจ้งว่าการตรวจการใช้ token ซ้ำมีความหน่วงในการกระจายสถานะ คำขอที่ส่งใกล้กันอาจผ่านหลายครั้งได้ ต้องมี nonce หรือ unique operation ในฐานข้อมูลของเกมอีกชั้น [Server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

## 6. โฆษณา H5 และหลักฐานการดูจริง

AdSense H5 Games Ads ต้องสมัครและรับอนุมัติแยก บัญชี AdSense ต้องได้รับอนุมัติก่อน และการสมัครไม่ได้รับรองว่าจะผ่าน [H5 signup](https://support.google.com/adsense/answer/1705831)

Public Ad Placement API ที่ตรวจมี callback บน browser เช่น `adViewed` แต่ยังไม่พบวิธีพิสูจน์ reward แบบ server-to-server ที่ใช้ได้กับ H5 นี้โดยตรง จึงปิดรางวัลเศรษฐกิจจริงไว้ การมี claim ID หรือ idempotency ช่วยกันรับซ้ำแต่ไม่พิสูจน์ว่าดูโฆษณาจริง ส่วน signed SSV ของ AdMob native เป็นความสามารถอีกผลิตภัณฑ์หนึ่ง ห้ามนำมาสมมติว่าใช้กับเว็บนี้ได้

[H5 adBreak reference](https://developers.google.com/ad-placement/apis/adbreak), [AdMob native SSV เพื่อเปรียบเทียบผลิตภัณฑ์](https://developers.google.com/admob/android/ssv)

โหมด TEST ทางการใช้ `data-adbreak-test="on"` จำลองทั้งกรณีมีและไม่มีโฆษณา โดยไม่ส่งคำขอโฆษณาจริง และไม่พิสูจน์ว่า publisher ID ได้รับอนุมัติ ชุด automated tests ของโครงการใช้ mock/fake browser ไม่มีการสร้าง impression หรือคลิกจริง [Official test mode](https://developers.google.com/ad-placement/docs/test)

ทุก rewarded placement ต้องบอกผลที่จะได้ก่อน ผู้เล่นเลือกเอง และปฏิเสธแล้วเล่นต่อได้ เมื่อไม่มีหลักฐานที่ใช้จ่ายรางวัลจริงได้ ห้ามแสดงข้อเสนอว่าจะให้เงินหรือเพชรแล้วค่อยปฏิเสธหลังดูจบ จึงต้องซ่อน/ปิด placement นั้นไว้ [Reward policies](https://support.google.com/adsense/answer/9121589)

## 7. โดเมน workers.dev: ยังยืนยันการอนุมัติไม่ได้

Public Suffix List ที่ตรวจระบุ `workers.dev` จึงได้ระดับ registrable site เป็น `tanawutmalirum29.workers.dev` ส่วน `zombiesvstowers.tanawutmalirum29.workers.dev` เป็น subdomain ถัดลงมา Google มีเอกสารที่ให้เพิ่ม subdomain ของแพลตฟอร์มใน public suffix list แต่หน้าการกรอก URL ตอนสมัครยังกล่าวถึง host partners จึงไม่สามารถรับรองว่า URL ปัจจุบันจะผ่านขั้นสมัคร/ตรวจ root/ads.txt ได้

ต้องให้เจ้าของทดลองเพิ่มไซต์และรอคำตอบจาก AdSense/H5 ตามบัญชีจริง ระบุสถานะนี้ว่า **ยังไม่ยืนยันการรองรับ** ไม่กล่าวว่า Google อนุมัติแล้วหรือบังคับให้ซื้อโดเมนทันที

ทางเลือกเริ่มต้นที่ไม่เสียเงินคือเปิดเกมโดยปิดโฆษณาไว้ก่อน หากผู้ให้บริการไม่รับโดเมนนี้ ค่อยตรวจ free hosting/partner ที่เหมาะสมหรือใช้โดเมนที่เจ้าของมีอยู่แล้ว การซื้อโดเมนหรือบริการใดต้องได้รับอนุญาตใหม่

[Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat), [AdSense site management](https://support.google.com/adsense/answer/12170421), [URL signup rules](https://support.google.com/adsense/answer/2784438), [Adding a site](https://support.google.com/adsense/answer/12169212)

## 8. สำรองข้อมูลและการกู้คืน

Time Travel เปิดให้อัตโนมัติและการ restore ไม่มีค่าใช้จ่ายเพิ่มตามเอกสาร แต่การ restore เป็นการเขียนทับฐานข้อมูล ณ เวลาที่เลือกและยกเลิก query ที่กำลังรัน ต้องหยุดรับธุรกรรมใหม่ สำรองก่อน และให้เจ้าของตรวจจุดเวลาเสมอ

SQL export ใช้ย้ายบริการได้ แต่ export ที่กำลังทำอาจบล็อก query อื่น และไม่รองรับฐานข้อมูลที่มี virtual tables เช่น FTS5 โครงการนี้จึงไม่พึ่ง FTS5 ในข้อมูลบัญชีหลัก

[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

## 9. สูตรประเมินผู้เล่นจากข้อมูลจริง

เมื่อมีข้อมูล staging ที่เป็นตัวแทนพฤติกรรมจริง ให้ใช้ค่าต่อผู้เล่นที่รวม login, state sync, คำสั่งเศรษฐกิจ, retry และ analytics แล้ว:

```text
DAU โดยประมาณ = ค่าต่ำที่สุดของ
  (request budget หลังหักส่วนสำรอง / requests ต่อผู้เล่นต่อวัน)
  (read budget หลังหักส่วนสำรอง / rows read ต่อผู้เล่นต่อวัน)
  (write budget หลังหักส่วนสำรอง / rows written ต่อผู้เล่นต่อวัน)
```

ยังต้องตรวจขนาดฐานข้อมูลและ peak concurrency แยกต่างหาก ใช้ p50/p95/p99 ของ CPU และ latency ประกอบ ไม่ใช้ค่าเฉลี่ยเดียวสรุปว่าเล่นพร้อมกันได้ตามจำนวน DAU ตัวเลขจำลอง 10–1,000 บัญชีเป็นเพียงขอบเขตการทดลอง ไม่ใช่ผลรับประกันบน Cloudflare
