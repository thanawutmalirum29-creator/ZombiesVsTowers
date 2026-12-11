# ตัวช่วย replay ของผู้เล่น: candidate แยกสำหรับ Staging

ชุดนี้เพิ่มตำแหน่งประมวลผลให้การต่อสู้ของเกม โดยให้ D1 เดิมเป็นผู้ตัดสินบัญชีและรายการเงินทั้งหมด
ยังไม่เปิดการต่อสู้สาธารณะ อันดับ หรือสิทธิ์ทดสอบของผู้เล่นจริง และไม่มีผลทดสอบ CPU ของเส้นทางใหม่นี้บน Cloudflare จริง
ผลทดสอบที่ระบุด้านล่างเป็น workerd, SQLite Durable Object และ D1 ในเครื่องเท่านั้น

ฐานที่ตรวจครบ 598 blobs คือเกม commit `e42d57b3a9af5ee5c5537e559ba5a800fb6d84f9`
tree `d10e1d0210a64244d25094ba5c831370db249e0a` ซึ่งตรงกับ runtime ของ main merge `9a3a5096c44956e46503cf51930eb0b54e80537b`.
ไม่มีการแก้ combat core, Legacy, global Math, JavaScript ฝั่งผู้เล่น, Android, กุญแจ หรือ signed content ใน candidate นี้

## รุ่นและขอบเขต

| รายการ | ค่าที่ใช้ |
|---|---|
| Ruleset | `survival-s2-online-alpha-2` |
| Math | `zvt-binary64-spatial-1` |
| Kernel snapshot | schema 2 พร้อม marker `{"number":"-0"}` |
| Kernel hash | `a5de316045d638ea4b725aca61416f2fd0253ea7d72e68af7226ac525cfd7d18` |
| โปรโตคอล binding | `zvt-player-replay-1` |
| Signed content | content 4 เดิม payload SHA-256 `128e821587cb5439f34ab0aa5ba857d80d4c42075ca2e82843025f38c0608eab` |
| โหมดใน config ที่ส่งมอบ | `direct` ทั้ง Production และ Staging |
| ประตูสาธารณะ | `BATTLE_VERIFICATION.available=false`, `BATTLES_ENABLED=false`, `LEADERBOARD_ENABLED=false` |

`server/battleMetadata.js` เป็นข้อมูลรุ่นและประตูขนาดเล็กที่ทดสอบเทียบกับ core เดิม
การอ่าน config/status และการกู้ receipt ไม่ต้อง initialize kernel
`server/battle.js` และ `scr/shared/battleKernel.generated.js` คง bytes เดิม
ไม่มีเลข migration D1 ใหม่: ใช้ `quota_counters` และตารางบัญชี/การต่อสู้ที่มีอยู่แล้ว
migration `player-replay-v1` ใน Wrangler เป็นการประกาศ class SQLite DO เฉพาะ Staging ไม่ใช่ SQL migration

## ผู้ตัดสินแต่ละส่วน

Front Worker ยังคงตรวจ session, CSRF, Origin, X-Player-ID, account revision, policy และขีดจำกัดคำขอเดิม
เบราว์เซอร์ส่งได้เพียงคำสั่งเริ่มรอบหรือ checkpoint ตาม grammar เดิม ไม่รับเซฟ เงิน ฆ่าศัตรู HP หรือผลชนะจากผู้เล่น
ก่อนเรียก helper จะอ่าน receipt ของ `(playerId,idempotencyKey)` และเทียบ canonical intent ตามเดิม

เฉพาะ `start` และ `checkpoint` ที่เลือกโหมด `durable-object` เท่านั้นจึงไป helper
`resume`, `abandon`, receipt ที่บันทึกแล้ว และการอ่านสถานะอยู่ฝั่ง front/D1
Production ปฏิเสธการเลือกโหมด DO แม้ตั้งค่าผิด และไม่มี class/binding/migration ของ helper ใน entry point Production หรือ Development

การยืนยันรายการดำเนินตามลำดับนี้:

1. อ่านบัญชีและรอบจาก D1; เทียบผู้เล่นและ owner session จริงก่อนเอา owner hash ออกจากเอกสาร
2. ตรวจขนาด รูปแบบ และรุ่นของข้อมูลส่วนตัว แล้วจองโควตา helper ใน atomic D1 batch
3. เรียก private binding หนึ่งครั้ง พร้อม digest ของ input ทั้งฉบับและ request ID ใหม่
4. Helper ใช้ core เดิมในการเตรียมหรือจำลองรอบ ไม่มีการเขียนบัญชีหรือจดจำผลที่ commit แล้ว
5. Front ตรวจ response กับ input เดิม รวม player/battle/revision/epoch/version/digest แล้วประกอบส่วนที่แก้ไม่ได้จากข้อมูล D1 เดิม
6. อ่านเวลาใหม่หลัง await; ส่งเวลานี้ไปตรวจ session expiry และ battle lease ในเงื่อนไข SQL
7. ยืนยัน quota, receipt, account, battle, analytics และอันดับตามเส้นทางเดิมใน D1 batch เดียว โดยมี session/account/battle CAS
8. อ่าน state ล่าสุดจาก D1 เพื่อสร้างคำตอบ ไม่คืนบัญชีจาก proposal โดยตรงจนเผลอย้อน revision ของอีกแท็บ

ถ้าอีกคำขอที่ใช้ key เดียวกัน commit แทรกก่อน active-battle/reservation check,
front อ่าน receipt อีกครั้ง ตรวจ session ด้วยเวลาปัจจุบัน และเทียบ intent ก่อนตอบ
ไม่ซ่อนข้อผิดพลาด auth, ไม่เปลี่ยน intent และไม่ทำ replay ซ้ำเพื่อกู้ผลที่บันทึกแล้ว

## ข้อมูลที่ออกจาก front

เอกสารมี account/session ที่อ่านจาก D1, เวลา replay ที่ตรึงไว้, คำสั่ง checkpoint, ตัวระบุผู้เล่น/รอบ,
account revision, prior battle revision, ownership epoch, intent hash และรุ่นที่ตรงกัน
ไม่มี browser Request, Cookie, CSRF, OAuth credential, access token หรือ owner/session token hash
Helper ใช้ owner placeholder ภายในซึ่งไม่มีสิทธิ์ต่อบัญชีใด และ front ใส่ owner hash จริงกลับหลัง validation เท่านั้น

ตอนเริ่มรอบ core ใช้ `crypto.getRandomValues` สำหรับ combat seed และ private loot/settlement draws ที่แยกจากกัน
ไม่ใช้ fixture RNG หรือ public combat seed เพื่อสร้างเงินหรือ blueprint
loot ถูก materialize ในบัญชีส่วนตัว และ settlement tickets ถูกบันทึกพร้อมรอบ จึงไม่เปลี่ยนเมื่อ retry หลัง commit
ถ้า helper ตอบหายก่อน commit บัญชียังไม่เปลี่ยน; เริ่มใหม่ด้วย key เดิมได้ตามกติกา transaction เดิม

คำตอบเริ่มรอบไม่ส่ง `result.state` หรือสำเนา enemies ซ้ำใน result:
ใช้ marker แล้วประกอบ result จาก setup ที่ตรวจแล้ว
คำตอบ checkpoint ส่งเฉพาะ delta ที่อนุญาต: kernel, summary, checkpoint, status, revision, updatedAt, rewardCursor และ closedAt เมื่อจบ
seed, setup/snapshotHash, createdAt/expiresAt, mode, settlement tickets, identity และ epoch ใช้ค่าจาก D1 เดิม
helper ไม่สามารถเปลี่ยนฟิลด์เหล่านี้ผ่าน response delta

## ขนาด เวลา และโควตา

| ขอบเขต | เพดาน |
|---|---:|
| account ที่บันทึก | 256 KiB เดิม |
| kernel snapshot | 256 KiB เดิม |
| private battle session รวม owner/revision หลัง commit | 512 KiB เดิม |
| checkpoint | 16 KiB เดิม / ไม่เกิน 120 ticks และ 32 commands |
| compact result | 32 KiB |
| เอกสาร private binding รวมทุกส่วน | 1 MiB |
| deadline ต่อ helper call รวมอ่าน response stream และตรวจข้อมูล | 6,500 ms |
| จอง helper ทั้งเกม | 2,000 ครั้ง/วัน UTC |
| จอง helper ต่อผู้เล่น | 500 ครั้ง/วัน UTC และ 60 ครั้ง/นาที |

1 MiB เป็นพื้นที่สำหรับรวม account 256 KiB + session 512 KiB + checkpoint/metadata/ผลแบบย่อ
ไม่ใช่การเพิ่มเพดานเซฟชิ้นใด ไม่ encode JSON ซ้อนเป็น string ทั้งก้อน และไม่ truncate/fill-default ข้อมูลเพื่อให้ผ่าน
เมื่อแต่ละชิ้นอยู่ใต้เพดานเดิม มี headroom สำหรับ checkpoint ต่อไปโดยไม่เกิดปัญหา 768 KiB รวมแล้วเกินก่อนนับ envelope
การโตของเซฟจนชนเพดานชิ้นเดิมยังถูกปฏิเสธและเก็บสถานะที่ commit ล่าสุดไว้

ตัวนับ 3 ตัวใช้ indexed primary-key lookup และจองใน batch เดียว พร้อม session/account/battle eligibility
คำตอบผิดรูป, timeout, คำตอบหาย และการเรียก helper ล้มเหลวใช้โควตาครั้งนั้นด้วย
ไม่มี automatic retry หรือ local heavy fallback; receipt recovery ไม่เรียก helper และไม่จองโควตาเพิ่ม
ไม่มีการสแกนทั้งตารางเพื่อคำนวณโควตา และตัวนับหมดอายุใช้ bounded cleanup เดิม

เพดานเหล่านี้เป็นกลไกจำกัดการใช้ทรัพยากร ไม่ใช่หลักฐานว่า Workers/D1/DO ทุกโควตาผ่านหรือมี CPU ต่ำกว่าเกณฑ์
ยังต้องวัดเส้นทางผู้เล่นจริงทั้งหมด รวม validation, auth, D1 และ cold initialization ก่อนเปิดใช้

## ขอบเขต validation

ตรวจ campaign row ครบฟิลด์และ challenge row ซึ่งไม่มี `saved_teams` โดยไม่แปลงเป็น default row
ตรวจ numeric domains/catalog limits, inventory/team shape, private enemy loot ledger และข้อมูลรุ่น
ไม่มี map limit แบบ fixture 512 keys: ทดสอบประวัติ first clears 15,000 รายการที่ยังอยู่ใต้ cap จริง
เปรียบเทียบข้อมูลบัญชีที่ไม่ควรเปลี่ยนกับ input จาก D1 โดยแยกช่วง start, ongoing, failure และ successful clear

ongoing/failure ไม่เปลี่ยน wave/best/run-best, เพชร, module offers/parts, inventory หรือสิทธิ์ first-clear/supply
play time ต้องตรงสมการและลำดับ binary64 ของ core โดยตรง:
`before + Math.max(0, setup.startedPlayTime + summary.elapsedUnits / 120 - before)`
และ delta ต้องไม่เกิน `2.000001` วินาทีตาม core เดิม
campaign ที่ไม่ได้กำลังเล่นของ challenge คงเดิมจนเกิดการ bank successful clear จริง

kernel มี envelope 6 ฟิลด์ตรงรุ่น, node type/refs/root/field ที่ถูกต้อง, kill ledger และ summary ที่สอดคล้องกัน
negative zero marker ต้องเป็น object ฟิลด์เดียวและแยกจาก `{ref:n}`; marker ผสม/ไม่รู้จัก, ref เกินขอบเขต และ nonfinite ถูกปฏิเสธ
result ใช้รายชื่อฟิลด์ตามแต่ละผลลัพธ์; campaign score อ้าง wave ใน setup และ challenge score ต้องตรง record ของ next state
การตรวจเหล่านี้ไม่ใช่การจำลองรอบที่สองหรือหลักฐานอิสระว่าคณิตศาสตร์รางวัลถูกต้อง
การคำนวณยังต้องมาจาก core ที่ pin และทบทวนแล้วภายใน binding ที่ไว้ใจได้

DO ใน Worker เดียวกันมี platform environment capability ตามการตั้งค่า Worker
implementation ไม่ส่ง env, DB หรือ credential เข้า pure helper และไม่อ่าน storage/network
ขอบเขตการเขียนโปรแกรมนี้ไม่ใช่ capability sandbox ที่แยกสิทธิ์แพลตฟอร์ม

## หลักฐาน local ของ candidate

คำสั่งหลัก:

```sh
npm run test:player-replay
node --test tests/authoritative-battle.test.js tests/online-battle.test.js tests/online-battle-client.test.js tests/online-transport.test.js
npm run build
```

`test:player-replay` มี build graph gate 3 targets และทดสอบ actual workerd front coordinator + local DO + D1
test-only dispatcher ไม่อยู่ใน entry point ที่ deploy ได้; HTTP player routes จริงยังปิด battle ตาม compiled gate
provider authentication ไม่ได้ทดสอบกับบัญชีจริงในชุดนี้ และไม่มีการกล่าวว่าผ่าน live OAuth จาก fixture

กรณีที่ตรวจรวม start→checkpoint→starter clear, exact direct-core parity ใน workerd,
lost helper/HTTP response, retry, concurrent same-key, race ก่อน dispatch/reservation,
session revocation/suspension/expiry, battle lease/owner/epoch เปลี่ยนระหว่าง await,
rename จากอีกแท็บระหว่าง start, malformed/big responses, phase/wave/time mutations,
large account history, challenge clear/failure, boss practice, old-version receipt/abandon และ stream timeout
รายละเอียดจำนวนผ่านและ SHA ของไฟล์อยู่ใน handoff validation manifest ของ candidate

core/Legacy regressions เดิมผ่าน 47 tests ในการตรวจชุดนี้
build เดิมยัง verify signed content 4; บันเดิล Production/Development ไม่มี helper class และ front ไม่ eager-initialize kernel
Wrangler dry-run ตรวจเฉพาะการ compile/config ไม่ได้สร้าง DO หรือ deploy ไป Cloudflare

## ขั้นถัดไปสำหรับการเล่นจริงเฉพาะผู้ทดสอบ

baseline นี้ยังไม่อนุญาต owner หรือผู้ทดสอบจริงให้ต่อสู้ เพราะ compiled public gate ยัง false
ต้องแยก review อีกชุดสำหรับสิทธิ์ `staging-canary-v1` ที่ชัดเจน ไม่ใช้ query/header ลับหรือ admin role ข้ามการตรวจ player auth
ข้อเสนอที่ตรวจร่วมกันคือใช้ Staging origin แน่นอน, registration ปิด, BETA_ONLY, immutable provider-qualified tester allowlist,
expiry และ maintenance/budget guard; capability ส่งเฉพาะ session ที่ยืนยันแล้ว ไม่เปลี่ยน public status/config ให้ดูเปิดพร้อม

canary ต้องใช้บัญชี D1 Staging จริงและ economy/revision/idempotency เดิม ไม่ใช้ fixture boost หรือ import เซฟ
เก็บ scope ที่ front เป็นเจ้าของใน battle/receipt และไม่ให้ helper เป็นผู้อนุญาต scope
เมื่อปิดหรือหมดเวลา ห้าม start/checkpoint/resume ใหม่ แต่ยังคืน matching receipt และถอนกำลังรอบของตนได้
ต้องตรวจ scope/expiry/settings/identity ใหม่ทั้งตอนจองโควตาและ atomic commit

ก่อน canary ต้องตัด leaderboard writes ของ scope นี้ทั้ง coordinator และ repository ด้วย
baseline ยังคงเส้นทาง ranking เดิมซึ่งสร้าง record เมื่อ internal coordinator จบชัยชนะ แม้ public leaderboard flag ปิด
ห้ามอ้างว่าการปิดหน้า leaderboard เพียงอย่างเดียวแยกข้อมูลทดสอบแล้ว
ฝั่งผู้เล่นต้องมี authenticated capability และข้อความขอบเขต/ความเสี่ยงที่ชัดเจน; หากแก้ client ต้องออก signed content รุ่นใหม่

การแก้ baseline นี้เป็น server/config/test เท่านั้น จึงไม่ต้องเซ็น content ใหม่หรือเปลี่ยน admin content pin
ห้ามนำผล benchmark ของ admin fixture หรือ ruleset รุ่นเก่ามานับเป็นผลของ player adapter
สถานะงานจริงและหลักฐานล่าสุดอยู่ใน [ONLINE_MASTER_PROGRESS_TH.md](../ONLINE_MASTER_PROGRESS_TH.md)
และ [BATTLE_VERIFICATION_TH.md](BATTLE_VERIFICATION_TH.md) ซึ่งแยกจาก patch นี้

## อ้างอิง implementation

- [coordinator](../server/battleRoutes.js) และ [atomic repository](../server/battleRepository.js)
- [private protocol](../server/playerReplayProtocol.js), [caller](../server/playerReplay.js), [player schema](../server/playerReplaySchema.js)
- [pure helper](../server/playerReplayHelper.js) และ [staging class](../worker/player-replay.mjs)
- [actual workerd/D1 tests](../tests/player-replay.test.js) และ [build graph gate](../scripts/check-player-replay.mjs)
- เอกสารแพลตฟอร์ม: [Durable Objects bindings](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/), [SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
