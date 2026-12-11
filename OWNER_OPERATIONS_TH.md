# ดูแลเว็บไซต์เกมและบัญชีผู้เล่น

คู่มือนี้ครอบคลุมการเปิด/หยุดเกม, รายการผู้เล่น และการตรวจบริการผู้เล่น งาน console, ประกาศ, สถิติสำหรับเจ้าของ, suspension และ backup อยู่ใน repository [zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre) แยกต่างหาก อ่าน [Owner Control Setup](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/OWNER_CONTROL_SETUP_TH.md) และ [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md)

## สิ่งที่ผู้เล่นทำในเว็บไซต์เกม

| งาน | พฤติกรรม |
| --- | --- |
| GitHub login | ยืนยันด้วย numeric ID ที่ server อ่านจาก GitHub, ได้ Player ID ถาวรของบัญชี |
| Google login เมื่อเปิดใช้ | ยืนยัน `sub` ของ Google แยก namespace จาก GitHub |
| เปลี่ยนชื่อ | เป็นคำสั่ง server มี revision/idempotency; ไม่เปลี่ยน Player ID |
| ออกจากระบบ | เพิกถอน session ปัจจุบัน |
| ออกจากทุกอุปกรณ์ | เพิกถอนทุก session ของผู้เล่นเดียวกัน; ไม่กระทบ session ระบบเจ้าของ |
| ส่งออกบัญชี | ดาวน์โหลดข้อมูลของตนเอง โดยไม่เผย future/unclaimed battle loot หรือ auth token |
| ลบบัญชี | ต้องยืนยัน Player ID และ session/CSRF; ลบข้อมูลผู้เล่นที่สัมพันธ์กันตาม schema |
| สลับ Legacy / Online | แยกเซฟ ไม่มีการใช้เงิน Legacy มาแทน server เมื่อเครือข่ายเสีย |

การผูก Google กับ GitHub ยังไม่มี (`accountLinking=false`) อย่ารวมบัญชีเองจาก email และอย่าแก้ Player ID/จำนวนเงินจาก browser

## อ่านสถานะก่อนสรุปว่า deploy สำเร็จ

เปิด `/api/status` ของ origin เป้าหมาย ตรวจ environment, API/ruleset/content versions, online/configured, maintenance และ readiness ของ endpoint เทียบกับ commit/Worker version ใน Cloudflare Dashboard ข้อมูล config ไม่ใช่หลักฐานการผ่าน OAuth, การบันทึกผู้เล่น หรือ CPU ของการต่อสู้

ตัวตรวจ content จะหยุด Online เมื่อรุ่นไม่เข้ากัน, ดาวน์โหลดไม่ครบ, signature/hash ไม่ผ่าน หรือไม่สามารถตรวจสถานะได้ API/auth ไม่ถูก cache เป็นเนื้อหาเกม ถ้าเกิด network error ให้เชื่อมต่อใหม่และกู้ pending command ด้วย idempotency key เดิมก่อนทำรายการต่อ อย่าล้าง journal เพื่อทำให้ข้อความผิดพลาดหาย

Local tests, browser fixtures และ load simulator เป็นหลักฐานของการทดสอบในเครื่องเท่านั้น ผลผู้ให้บริการจริงให้ดู [ONLINE_MASTER_PROGRESS_TH.md](ONLINE_MASTER_PROGRESS_TH.md)

## หยุดฉุกเฉิน

1. เลือก **Cloudflare → Workers & Pages → Worker เกมที่ถูกต้อง → Settings → Variables and Secrets** ตรวจชื่อและ origin ก่อนเปลี่ยน
2. ตั้ง `MAINTENANCE=true` เพื่อหยุดรายการเศรษฐกิจใหม่ตาม policy โดยยังคงเส้นทางอ่าน/กู้รายการ/logout/export ที่ระบบรองรับและฐานข้อมูลยังให้บริการได้
3. ถ้าต้องปิด player API ทั้งหมด ให้ตั้ง `ONLINE_ENABLED=false` และ deploy config ที่ตรงกัน ผู้เล่น Legacy ยังใช้เซฟในเครื่องได้; Online จะหยุดและไม่ชดเชยด้วยข้อมูลในเครื่อง
4. คง `ADS_MODE=OFF`, `BATTLES_ENABLED=false`, `LEADERBOARD_ENABLED=false` จนตรวจเหตุขัดข้องจบ
5. ตรวจ `/api/status` และหน้าบัญชีบน origin จริง บันทึกเวลาประเทศไทย/Worker version และอาการที่สังเกตได้

**หยุดเฉพาะสมัครใหม่:** ปิด `game_configuration.registrationOpen` ผ่าน console แยก หรือใช้ Maintenance ชั่วคราวจนเข้าระบบเจ้าของได้ `REGISTRATION_OPEN=false` ปิดสมัครทั่วไป แต่ผู้ที่เชิญไว้ยังสร้างบัญชีได้เมื่อ `BETA_ONLY=true`; จึงไม่ใช่สวิตช์หยุดบัญชีใหม่ทั้งหมด

**ถอนสิทธิ์ผู้ทดสอบ:** เอา provider-qualified identity ออกจาก `ALLOWED_IDENTITIES` (หรือรายชื่อ Google เดิม) แล้ว deploy secret/config ที่ตรง Worker สิทธิ์ถูกตรวจซ้ำทุกคำขอ ข้อมูลเดิมยังคงอยู่ การระงับสถานะผู้เล่นทำจาก console แยกและมี audit ไม่ใช้ legacy role field

## ขีดจำกัดที่โค้ดบังคับ

| รายการ | ค่าเริ่มต้น / ขอบเขต |
| --- | --- |
| บัญชีต่อฐาน | `MAX_PLAYERS=250`, โค้ดรับได้สูงสุด 1000; ไม่ใช่การรับรองจำนวนคนพร้อมกัน |
| สมัครใหม่ | 100 ครั้งต่อวัน UTC ต่อฐาน; counter ไม่คืนโควตาเมื่อลบบัญชี ไม่มี owner exemption |
| Login challenge | รวม 2000 ต่อวัน UTC และ coarse limit 10/นาทีต่อ HMAC ของ IP ที่เปลี่ยนรายวัน |
| Session | เก็บ active ได้ไม่เกิน 5 ต่อผู้เล่น; อายุเริ่มต้น 7 วัน |
| คำสั่งเศรษฐกิจ | มี account/session/revision/idempotency guard และเพดาน 60 รายการ/นาทีใน DB |
| Receipts | ไม่เกิน 512 รายการล่าสุดต่อบัญชีและเก็บตามอายุไม่เกิน 30 วันก่อน cleanup |
| Analytics | daily aggregates cleanup เมื่อเกิน 90 วัน; client counters ไม่ใช่หลักฐานการรบ |
| งาน cleanup | cron เกมที่ตั้งไว้ทุก 15 นาที, จำกัด 250 แถวต่อ table และ closed battles 100 แถวต่อรอบ |

วัน UTC เปลี่ยนเวลา 07:00 ประเทศไทย โควตาเหล่านี้จำกัดงานแอป ไม่รับรองว่าจะไม่ถึง limit ผู้ให้บริการ ต้องดู usage จริงและ reserve headroom ดู [PROVIDER_LIMITS_TH.md](docs/PROVIDER_LIMITS_TH.md)

งาน cleanup เกมทำเมื่อ `ONLINE_ENABLED=true` และมี DB; เมื่อปิดนานจะมี backlog ให้ตรวจ ไม่เปิด paid plan อัตโนมัติ ไม่เพิ่ม polling/cron เพื่อไล่ล้างโดยไม่มีการประเมิน writes ระบบควบคุมมี cleanup ของ session/harness แยกของตนเอง

## กู้คืนจากรายการค้างหรือ deploy ผิด

- **คำตอบเครือข่ายหาย:** ใช้รายการเดิมที่มี idempotency key และ expected revision เดิม ถ้าคำสั่ง commit แล้ว server คืน receipt; ไม่สร้างคำสั่งชดเชยหรือเพิ่มยอดด้วย SQL
- **บัญชีเปลี่ยนในอีกแท็บ:** หยุดแท็บเก่าและโหลด session/state ใหม่ อย่าส่ง header ของ Player ID เก่ากับ session ใหม่
- **content ไม่ตรงรุ่น:** ตรวจ signed release และ deploy ที่คู่กัน เก็บ cache รุ่นก่อนที่ยังตรวจผ่านตามกลไก loader; ไม่ disable signature check
- **code deployment ผิด:** rollback ไป Worker version ที่ตรวจแล้วโดยรักษา compatibility กับ schema ปัจจุบัน การ rollback โค้ดไม่ rollback D1
- **ฐานข้อมูลต้องกู้คืน:** ปิดรายการใหม่ เก็บ encrypted export ล่าสุด แล้วทำตาม [Database Operations](https://github.com/thanawutmalirum29-creator/zbVStwpre/blob/main/docs/DATABASE_OPERATIONS_TH.md) ใน repository ผู้ดูแล ห้าม restore Production อัตโนมัติจาก test backup

Backup อาจมีข้อมูลก่อนคำขอลบ จึงต้องกำหนด retention จริงและเมื่อต้อง restore ให้ประเมินคำขอลบ/การเพิกถอนหลังจุดสำรองอีกครั้ง Artifact อายุ 7 วันไม่เท่ากับการลบสำเนาที่เจ้าของดาวน์โหลดเอง

## โฆษณาและการต่อสู้

รุ่นนี้ไม่มีผลตอบแทนเศรษฐกิจจาก ad callbacks ของ client และไม่เปิด real ads อัตโนมัติ `OFF` คือค่าปลอดภัย, `TEST` จำกัด environment ทดสอบและไม่มีมูลค่าเงิน/ไอเทม, `LIVE` ต้องมี provider approval ที่ตรวจได้ พร้อมกลไกพิสูจน์รางวัลที่รองรับจริง การตั้งชื่อ Publisher ID ไม่ใช่การอนุมัติ AdSense

Online battle/leaderboard ยังติด compiled evidence gate รายงาน local deterministic replay ไม่ใช่ CPU ของ Workers จริง หน้าเกมและ console ต้องแสดงสถานะนี้ตรงกัน ไม่ตั้ง flags เพื่ออ้างว่าผ่านแล้ว

## การสื่อสารและการเผยแพร่ทั่วไป

repository นี้เป็น private; Issues ให้บริการผู้ร่วมงานที่มีสิทธิ์เท่านั้น เจ้าของต้องกำหนดช่องทางติดต่อผู้เล่นสาธารณะและชื่อผู้ดำเนินการจริงใน Privacy/Terms ก่อนเปิดทั่วไป การขอลบบัญชีทำจากเมนูบัญชีที่ login แล้ว ไม่รับ password, cookie, OAuth code/token, PEM หรือ signing key ผ่าน Issue

คู่มือเก่าที่อ้างว่าเข้า `/admin` บนเว็บไซต์เกม, ใช้ `ADMIN_IDENTITIES` เป็นสิทธิ์ผู้เล่น หรือสร้าง backup key ที่ `/backup-tools.html` ใช้กับสถาปัตยกรรมปัจจุบันไม่ได้ ดูเอกสารของ repository ผู้ดูแลสำหรับขั้นตอนใหม่
