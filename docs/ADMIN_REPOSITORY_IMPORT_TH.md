# หลักฐานตรวจการนำเข้า repository สำหรับหน้า Admin

ตรวจวันที่ **11 ธันวาคม 2026** ผ่าน GitHub connector ของบัญชีปลายทาง โดยอ่านข้อมูลอย่างเดียว ไม่มีการสร้าง commit หรือเปลี่ยน branch ระหว่างการตรวจนี้

## ผลที่ตรวจได้จริง

- ต้นทาง: [tanawutmalirum29-ux/zbVStwpre](https://github.com/tanawutmalirum29-ux/zbVStwpre)
- ปลายทาง: [thanawutmalirum29-creator/zbVStwpre](https://github.com/thanawutmalirum29-creator/zbVStwpre)
- Repository ID ปลายทาง: `1492732869`
- การเข้าถึงปลายทาง: **Private**; default branch คือ `main`
- Commit ของ `main`: `c4a08e088840ec4e49f5b599ea05d0c138e2fec4`
- Git tree: `66c5116d8776d0b77c1d22c4974459091cfa7b3b`
- Recursive tree ส่งกลับครบ (`truncated: false`) มีไฟล์ blob **44 ไฟล์**
- ทั้ง **9 branch heads ตรงกับ snapshot ที่ตรวจไว้ของต้นทาง** ไม่มี branch ขาดหรือเกินในผลอ่านครั้งนี้

อ้างอิงต้นฉบับที่ใช้เปรียบเทียบ: `ZombiesVsTowers-admin-source-audit.json` ซึ่งบันทึก main `c4a08e088840ec4e49f5b599ea05d0c138e2fec4` และ tree `66c5116d8776d0b77c1d22c4974459091cfa7b3b` ก่อนนำเข้า การตรงกันของ commit/tree หมายถึง Git objects และเนื้อหาที่ต้นทางอ้างอิงถูกเก็บครบตาม snapshot นี้ ไม่ใช่การเลือกคัดลอกเฉพาะ main แล้วทิ้ง branch ที่แยกออกมา

## Branch heads ที่ตรวจครบ

| Branch | SHA ต้นทางและปลายทาง | ผล |
|---|---|---|
| `codex/live-field-guide` | `f378c8b540f0563d4c0899cbe507f9965a548e76` | ตรงกัน |
| `feat/acquisition-progression` | `0ac4dec32f9661ffd20a63dc3979cff3fee65961` | ตรงกัน |
| `fix/active-preview-single-screen` | `f80345d1fa7d9e919cc0ab797a0c856e00175f6c` | ตรงกัน |
| `fix/isolated-guide-scroll` | `6ea944d0762f2b58a12320a3d328ed0dffb00352` | ตรงกัน |
| `fix/native-guide-art` | `17a56fcf4f891693a1a23e73cf2840ce2e6dad3c` | ตรงกัน |
| `fix/reliable-game-sync` | `6ad447e1b4d30205ebc05d122edbd9412a470e86` | ตรงกัน |
| `fix/upstream-current-art-and-sync` | `27d56e792833765ce63ed7e6f874162f58d3e5ba` | ตรงกัน |
| `main` | `c4a08e088840ec4e49f5b599ea05d0c138e2fec4` | ตรงกัน |
| `ui/compact-field-guide-headers` | `e0b56bb1fab528016c6cfa656333a2513185b1e5` | ตรงกัน |

## แหล่งข้อมูลตรวจซ้ำ

- [ข้อมูล repository](https://api.github.com/repos/thanawutmalirum29-creator/zbVStwpre)
- [รายการ branches](https://api.github.com/repos/thanawutmalirum29-creator/zbVStwpre/branches?per_page=100)
- [Commit main ณ snapshot ที่ตรวจ](https://github.com/thanawutmalirum29-creator/zbVStwpre/commit/c4a08e088840ec4e49f5b599ea05d0c138e2fec4)
- [Recursive Git tree](https://api.github.com/repos/thanawutmalirum29-creator/zbVStwpre/git/trees/66c5116d8776d0b77c1d22c4974459091cfa7b3b?recursive=1)

ลิงก์ปลายทางต้องใช้สิทธิ์เข้าถึง repository ส่วนตัว ข้อมูลนี้ยืนยันว่า Git refs และ tree ที่ต้องการอ่านได้ครบแล้ว ขณะตรวจ metadata ช่องขนาด repository ยังรายงาน `0`; จึงไม่ใช้ช่องขนาดหรือหน้าจอ “preparing” เป็นหลักฐานตัดสินความครบของ Git objects และไม่ได้อ้างว่าอ่านสถานะ terminal ของ Importer จาก API แล้ว

## ขอบเขตของหลักฐาน

การตรวจนี้ไม่ได้ย้าย GitHub Secrets, Cloudflare bindings, OAuth applications, สิทธิ์ผู้ดูแล, Actions history, Issues หรือ pull requests ของต้นทาง และไม่ได้ยืนยันว่าหน้า Admin ถูก deploy หรือเชื่อมต่อเกมสำเร็จแล้ว การตั้งค่าบริการและการทดสอบหลัง deploy ต้องมีหลักฐานแยกต่างหาก

ผลเป็น snapshot ก่อนการพัฒนา Admin integration; commit ใหม่ที่เจ้าของอนุมัติภายหลังย่อมทำให้หัว branch เปลี่ยนได้ โดยไม่ลบหลักฐานว่าทั้งเก้า branch ของต้นทางถูกเก็บไว้ ณ จุดนำเข้า

