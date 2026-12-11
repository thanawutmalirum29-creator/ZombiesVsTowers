# สิทธิ์ทดสอบผู้เล่น Staging แบบจำกัดบัญชี

สถานะชุดแก้ไข: ทำงานใน isolate และยังไม่เปิดใช้งานจริง ค่าใน source ปิดทั้งหมด ไม่มีการตั้ง roster/window จริง ไม่มีการ deploy, migration, ลงนาม content หรือเรียกผู้ให้บริการจริงจากชุดนี้

## ขอบเขตการอนุญาต

`staging-canary-v1` เป็นสิทธิ์ทดสอบของบัญชีผู้เล่นหนึ่งบัญชีบน `https://zombiesvstowers-staging.thanawutmalirum29.workers.dev` โดยใช้ identity แบบ `provider:subject` ที่ผู้ให้บริการยืนยันและผูกกับ player account ใน D1 แล้ว ไม่ใช้ชื่อ GitHub ชื่อแสดง อีเมล บทบาทแอดมิน header หรือข้อมูลใน browser เพื่อให้สิทธิ์

สิทธิ์นี้เป็นการเปลี่ยน release policy อย่างชัดแจ้งสำหรับการเก็บหลักฐานจากผู้ทดสอบ ไม่ใช่การรับรองว่าเปิดต่อสู้สำหรับผู้เล่นทั่วไป Public compiled availability, `BATTLES_ENABLED`, `LEADERBOARD_ENABLED` และ public `/api/config`/`/api/status` ยังคง false แม้เจ้าของที่ได้รับสิทธิ์จะเรียก endpoint เหล่านี้ Production ไม่มี private replay DO หรือ canary นี้ เกมผู้เล่นไม่มี admin API/UI เพิ่ม

ทุกคำขอยังต้องผ่าน session ผู้เล่นที่ใช้งานได้, beta allowlist, Origin, CSRF, `X-Player-ID`, account revision, battle ownership/lease, maintenance/budget และโควตาปกติ ทั้ง environment และ D1 ต้องปิดการลงทะเบียนก่อนให้สิทธิ์ Roster ของ canary ต้องมี identity เดียวและเป็น subset ของ beta allowlist เดิม การลงทะเบียนสาธารณะยังปิด; สิทธิ์นี้ไม่สร้างบัญชีหรือข้ามเงื่อนไขการเข้าสู่ระบบ

## ค่าที่เจ้าของต้องกำหนดภายหลังตรวจรับ

| ค่า Staging | ค่าเริ่มต้นใน source | เงื่อนไข |
|---|---|---|
| `PLAYER_BATTLE_CANARY_ENABLED` | `false` | เปิดเฉพาะช่วงที่ตรวจรับและอนุญาตแล้ว |
| `PLAYER_BATTLE_CANARY_IDENTITIES` | ว่าง | identity ที่ตรวจแล้วหนึ่งรายการ เช่น `github:<numeric-subject>`; ไม่ใช้ login name |
| `PLAYER_BATTLE_CANARY_START_AT` | ว่าง | ISO UTC ที่ลงท้าย Z |
| `PLAYER_BATTLE_CANARY_END_AT` | ว่าง | หลังเวลาเริ่มและไม่เกิน72ชั่วโมงต่อ window |
| `PLAYER_REPLAY_MODE` | `direct` | canary ต้องเปลี่ยนเป็น `durable-object`; ไม่ fallback ไป direct |

ต้องคง `BETA_ONLY=true`, `REGISTRATION_OPEN=false`, **ค่า `game_configuration.registrationOpen=false` ใน D1**, `BATTLES_ENABLED=false`, `LEADERBOARD_ENABLED=false`, exact Staging origin และ D1/binding ของ Staging เดิม ตัว resolver จะปิดสิทธิ์เมื่อค่าไม่ครบ ผิด origin ผิด environment ไม่มี DO หรือ identity ไม่ตรง ไม่สร้าง secret key/token ชนิดใหม่และไม่ส่ง roster ให้ client

ตัว build guard ของชุดนี้ตั้งใจตรวจว่า source defaults ยังปิดและไม่มี roster/window จริง การเปิด runtime ภายหลังเป็นขั้นตอน deployment แยกที่ต้องตรวจหลักฐานและ config โดยเจ้าของ ไม่ใช่ผลข้างเคียงจาก merge source นี้

## รางวัลและข้อมูลจริง

ขอบเขตแรกใช้เฉพาะเวฟแคมเปญปกติ: start, checkpoint, resume และ owned abandon; `practice=true`, challenge account และ challenge-start/exit ไม่ได้รับสิทธิ์นี้ ใช้ข้อมูลบัญชีจริงจาก D1 และกติกาเดิมทั้งหมด ไม่มี fixture seed, เพิ่มเงิน, import save, client reward input หรือ fixed victory ใน Worker ที่ deploy

ผลฆ่า loot และผลจบเวฟมาจาก replay ที่ตรวจแล้วและบันทึกบัญชี Staging จริงด้วย transaction เดิมพร้อม revision/receipt ไม่มีการย้ายข้อมูลหรือทรัพยากรไป Production ไม่เขียนหรือแก้ leaderboard จากรอบ canary แม้ผู้เรียก repository ส่ง ranking proposal หรือ ranking permission มาโดยผิดพลาด สำหรับรอบอื่น coordinator และ repository ก็ default-deny การเขียนอันดับ โดย HTTP route เท่านั้นที่ส่ง `rankingsAllowed` จาก `battleAvailability.leaderboard`; internal ranking fixtures ต้อง opt in อย่างชัดเจน และไม่เปลี่ยน compiled/public gate

Front ใส่ `releaseScope: staging-canary-v1` ใน battle snapshot และ receipt โดยไม่รับจาก body หรือ helper ข้อมูลนี้ถูกถอดออกก่อนสร้าง strict private DO request และนำค่าที่ front/D1 ถืออยู่กลับมาใส่หลังตรวจ response จึงไม่ต้องเปลี่ยน kernel, protocol, helper หรือ schema validator ไม่มี D1 migration ใหม่

## การปิดสิทธิ์ การแข่งกันบันทึก และ idempotency

D1 reservation ก่อน dispatch และ transaction สุดท้ายตรวจ session/player ที่ยังใช้งานได้, account/battle CAS, identity แบบ provider+subject ที่ยังอยู่ และ revision ของ `game_configuration` ที่ต้องไม่เปลี่ยนจากตอนอนุญาต รวมทั้งค่า maintenance/budget/registration/public switches ที่กำหนด เวลา commit อ่านใหม่หลังรอ DO แล้วตรวจว่า window ยังเปิดอยู่

Environment deployment revocation มีความหมาย **ต่อคำขอ**: คำขอที่เริ่มแล้วถือ environment snapshot เดิม ไม่สามารถอ่านค่าจาก deployment ใหม่โดยอัตโนมัติ หาก identity/session/settings ใน D1 ยังเดิมและเวลาไม่หมด คำขอที่อนุญาตไปแล้วอาจ commit หลังเปลี่ยน environment ได้ ต้องใช้การหยุดใน D1 เช่น maintenance พร้อม revision ใหม่ หรือเพิกถอน session/identity เพื่อ fence คำขอที่กำลังรอ ตัวทดสอบครอบคลุมข้อจำกัดนี้และไม่อ้างว่า deployment flag ย้อนหลังไปเปลี่ยนคำขอเก่าได้

Matching committed receipt ยังคงกู้คืนก่อนตรวจ launch permission ปัจจุบัน ใช้ `(playerId, idempotencyKey)` และ canonical request intent เดิม ไม่ให้การ retry รับรางวัลซ้ำ เมื่อ scope ปิดหรือหมดเวลา ห้าม start/checkpoint/resume ใหม่ แต่ยังอ่านรอบที่เป็นเจ้าของและถอนกำลังได้ภายใต้ session/beta authorization ปกติ การถอน identity ออกจากระบบย่อมทำให้บัญชีนั้นไม่ผ่าน auth ต่อไปด้วย ไม่ใช่การอนุญาตให้ข้าม auth เพื่อ recovery

Browser เก็บ pending journal เมื่อ retry ถูกปฏิเสธด้วย canary-closed หรือผลเครือข่ายยังไม่แน่นอน การเลือกถอนกำลังโดยชัดแจ้งต้องเก็บคำสั่งเดิมไว้พร้อมคำสั่ง abandon และรหัส idempotency ใหม่ของมันอย่างทนทาน จนได้รับ receipt ยืนยันการถอนกำลังที่ fence รอบเดิม หรือกู้คืน receipt ของคำสั่งเดิมที่ชนะการแข่งกันบันทึกได้ การอ่านว่า receipt ยังไม่มีเพียงอย่างเดียวไม่พิสูจน์ว่าคำขอเก่าหยุดแล้ว เพราะ environment revocation ไม่ย้อนหลังไปยัง invocation เดิม Network timeout และ ACCOUNT_CHANGED ต้องรักษาคำสั่งทั้งคู่ไว้เพื่อ retry รหัสเดิม

หาก receipt เดิมตรงกับคำสั่ง แต่รอบที่เป็นเจ้าของสิ้นสุดแล้วและ receipt นั้นมี `result=null` หรือคำตอบ abandon ของรอบเดียวกันยืนยัน `BATTLE_CLOSED` ตามเงื่อนไข recovery ที่ตรวจไว้ Client จะอ่านสถานะบัญชีจริงล่าสุดแล้วกลับหน้าจัดทีมพร้อมแจ้งว่ารอบสิ้นสุดแล้ว ไม่สร้างผลชนะ/แพ้ รางวัล หรือเรียก settlement ใหม่แทนผลที่ไม่มีอยู่

ข้อจำกัดที่ยังคงไว้โดยเจตนา: ถ้า pending เป็น START ที่ผลยังไม่แน่นอน ไม่มี committed receipt และยังไม่ทราบรอบที่เป็นเจ้าของ เมื่อ scope ปิดต้องเก็บ journal นี้ไว้ การอ่าน `/active` แล้วได้ `null` ไม่ใช่หลักฐานว่าคำขอ START เดิมถูกยกเลิก ผู้ควบคุมการทดสอบต้องเปิด window เดิมให้กู้ผล หรือออกแบบ cancellation/fence บนเซิร์ฟเวอร์เป็นชุดแก้ไขแยก ชุดนี้ไม่เพิ่ม API ดังกล่าวและไม่ลบ journal เพื่อทำให้หน้าจอดูพร้อมเล่น

หาก scope ปิดระหว่าง reconnect ตัว synchronizer คง combat เป็น blocked และเปิดปุ่มถอนกำลัง โดยให้ content network overlay ปิดเพื่อเข้าถึง dialog ได้ ไม่มีการ advance หรือ settle อัตโนมัติ Error ที่ยังเป็น network/auth uncertainty ยังคงปฏิเสธ synchronization ตามเดิม

## หน้าจอและ signed content

บัญชีผู้เล่นอ่าน `battleAccess` จาก `/api/auth/session` จริง แสดงว่าเป็นการทดสอบ Staging ชั่วคราว รางวัลบันทึกจริงใน Staging และไม่มีอันดับ ก่อนเริ่มเวฟมี dialog ยืนยัน; ยกเลิกไม่ส่ง start หรือสร้าง journal ใหม่ Client capability เป็นเพียงข้อมูลแสดงผล การแก้ object ใน browser ไม่ให้สิทธิ์บนเซิร์ฟเวอร์

ไฟล์ `scr/ui/accountUI.js`, `scr/services/onlineBattleRuntime.js` และ `scr/services/onlineBattleClient.js` เปลี่ยนจากชุด content เดิม จึงต้องสร้าง **content release ใหม่และลงนามด้วยกุญแจเจ้าของตามกระบวนการเดิม** ก่อนใช้งานจริง ห้ามแก้ trust/signature gate หรือเรียก source UI fixture ว่าเป็น signed release ที่ตรวจแล้ว

## บันทึกต้นทุนสำหรับการตรวจ Staging

เฉพาะ POST start/checkpoint/resume/abandon ที่ผ่าน auth และ resolver ของ current canary scope จะมี private log `player_canary_d1_v1` ข้อมูลเป็น schema คงที่: environment/scope, route ที่กำหนด, HTTP status, `rowsRead`, `rowsWritten`, `latencyMs` และ `cfRay` เมื่อรูปแบบผ่านการตรวจเท่านั้น

จำนวนแถวสะสมจาก observer ของคำขอทั้งหมด รวม auth/config/receipt/reservation/commit/final reads ไม่ใช่เฉพาะ snapshot เวลา `latencyMs` เป็น **wall duration** ของ Worker; ไม่มี field CPU และต้องอ่านค่า CPU จาก Cloudflare แยกต่างหาก ไม่มี player/session IDs, token, request body, SQL, URL/query เต็ม หรือ environment values ใน log Logger ล้มเหลวไม่เปลี่ยน response ที่ commit แล้ว และไม่มีข้อมูล debug เพิ่มใน API response

Receipt/abandon หลัง scope ปิดอาจไม่มี custom log นี้ เพราะไม่ได้ขยายการอนุญาตเพียงเพื่อเก็บ telemetry ผลทดสอบในเครื่องยืนยันรูปแบบและการไม่รั่วข้อมูลเท่านั้น ยังไม่มีการอ้าง CPU/โควตาจาก Cloudflare ของ canary ที่ยังไม่ได้ deploy

## การตรวจรับ

- `tests/player-canary.test.js`: HTTP ของ `createApp` จริงใน workerd, private SQLite DO และ local D1; ไม่มีเส้นทางทดสอบที่เรียก internal coordinator แทน player route
- `tests/player-canary-client.test.js` และ `tests/player-canary-recovery.test.js`: pending journal, definite closure, network/account uncertainty, durable abandon retry และการแข่งกันระหว่าง terminal receipt กับ abandon ผ่าน public HTTP/DO/D1
- `tests/player-canary.spec.js`: source UI บน Chromium/mobile/WebKit ด้วย session fixture; account notice, cancel, actual public battle API, reconnect closure, owned abandon และ Legacy bytes
- `scripts/check-player-replay.mjs`: public flags/defaults ปิด, exports แยก Staging, private helper ไม่อยู่ใน Production, lazy front graph และไม่มี admin imports

ผล local/fixture ไม่ใช่หลักฐาน OAuth จริง, Cloudflare CPU จริง หรือการเล่น signed release จริง ขั้นตอนถัดไปหลัง review/CI/signing/deployment คือเปิด window ให้ identity ที่เจ้าของตรวจแล้ว เล่นผ่าน UI จริง ตรวจ D1 reward/revision/receipt และไม่มีอันดับ แล้วอ่าน Front/DO CPU แยกกันก่อนตัดสินใจขยาย scope
