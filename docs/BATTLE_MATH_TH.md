# กติกาคณิตศาสตร์ของ Online battle kernel รุ่น 2

เอกสาร source candidate วันที่ 11 ธันวาคม 2026 — public battle readiness ยังเป็น `false`

## สถานะของการเปลี่ยนแปลง

ชุดนี้นำผลทดลอง deterministic math เข้าสู่ generator ของเกม โดยไม่เปลี่ยน Legacy formulas หรือ global Math และไม่เปิดระบบต่อสู้/อันดับ การเปลี่ยน source ทำให้ signed content เดิมล้าสมัยโดยตั้งใจ ต้องทบทวนและลงลายเซ็น release ใหม่ก่อน deploy; งานนี้ไม่ได้สร้างหรือใช้ signing key

ฐานที่ใช้ตรวจคือ main merge `09dadf49396906dbdcee208e664a61e9073f8e79` ซึ่งมี tree เดียวกับ `a4b148aace9d8ecc943e55c09fdddc452a2d93f2`: `1fe7f196019ffa27c101eab49b5f3077867f8d49` สำเนาเริ่มต้นเทียบ Git blob ของทั้ง 590 ไฟล์ตรงกับ tree นี้ทุกไฟล์ ไม่มีการย้อน auth/SW/login/storage fixes ที่เผยแพร่แล้ว

## เหตุผลที่ต้องเปลี่ยนกติกา

การทดสอบ baseline พบ `aimAngle` ต่างหนึ่ง float64 bit ระหว่าง Node/workerd ที่ starter tick 210 และพบ WebKit ต่างในผลยกกำลังของ HP ป้อมระดับสูงด้วย มุมไม่ได้มีหน้าที่วาดอย่างเดียว: มุมป้อมกำหนด muzzle position; มุมซอมบี้เลือกด้าน attack socket ซึ่งกำหนดจุดกำเนิดและทางเดินกระสุน ดังนั้นการตัด field ออกหรือยอม tolerance สามารถซ่อนความต่างของการต่อสู้ในอนาคต

ECMAScript อนุญาตผลแบบ implementation-approximated สำหรับ Math functions ที่เกี่ยวข้องหลายตัวและ Number exponentiation การใช้ source เหมือนกันจึงยังไม่รับประกันความเท่ากันทุกบิตข้าม engine:

- [Math.atan2 และ Math functions — ECMAScript 2026](https://tc39.es/ecma262/2026/multipage/numbers-and-dates.html#sec-math.atan2)
- [Number::exponentiate — ECMAScript 2026](https://tc39.es/ecma262/2026/multipage/ecmascript-data-types-and-values.html#sec-numeric-types-number-exponentiate)
- [Number::multiply — ECMAScript 2026](https://tc39.es/ecma262/2026/multipage/ecmascript-data-types-and-values.html#sec-numeric-types-number-multiply)

## เวอร์ชันและขั้นตอนที่เป็นกติกา

| รายการ | ค่า |
| --- | --- |
| Ruleset | `survival-s2-online-alpha-2` |
| Math | `zvt-binary64-spatial-1` |
| Kernel snapshot schema | `2` |
| Kernel identity | `a5de316045d638ea4b725aca61416f2fd0253ea7d72e68af7226ac525cfd7d18` ซึ่ง generator สร้างจาก source/bundle/formulas/manifest |
| รูปแบบ active battle row | ยังใช้ session schema 1; metadata ระบุ math/ruleset/kernel แยกกัน |

`scripts/battle-math.mjs` กำหนดลำดับคำนวณแน่นอน:

- `sqrt`: initial estimate จาก exponent ของ binary64, scale subnormal, Newton 8 รอบตายตัว
- `hypot`: normalize ด้วย magnitude สูงสุด, รวมกำลังสองตามลำดับ, ใช้ sqrt ข้างต้น
- `atan2`: ระบุ quadrant/zero/infinity, ลดช่วงด้วย atan identity, อนุกรม 24 รอบตายตัว
- `sin/cos`: ลดช่วงด้วยค่าคงที่ TAU, quadrant และ recurrence 12 รอบตายตัว
- `asin`: ใช้ `atan2(value, sqrt((1-value)*(1+value)))`
- `pow`: exponent จำนวนเต็ม, fixed-order exponentiation-by-squaring

ผลของขั้นตอนเหล่านี้เป็นกติกาใหม่ ไม่ได้อ้างว่า correctly rounded เหมือน native Math ทุกกรณี หรือไม่เปลี่ยนผลการเล่นเดิมทุกกรณี

ขอบเขตมุมคือ `abs(angle) <= 1048576`; ขอบเขต exponent คือจำนวนเต็ม `abs(exponent) <= 29` ค่าหลังตรงกับ catalog ที่ server ใช้ตรวจ tower level: สูงสุด 30 จึงใช้ `level - 1` ได้สูงสุด 29 ส่วน geometric squares ใช้ 2 หากออกนอกขอบเขตจะ throw ไม่มี native fallback

## Build guards และความแยกจาก Legacy

`scripts/build-battle-kernel.mjs` ทำหน้าที่ดังนี้:

1. ตรวจ catalog เดียวกับ server (`TOWER_TYPES.maxLevel || MAX_TOWER_LEVEL`) ว่ายังตรงกับขอบเขต exponent ที่ทบทวนแล้ว
2. ตรวจทุก Math reference ใน combat bundle ให้เป็นสมาชิกที่ทบทวนแล้ว ปฏิเสธ method ใหม่, computed access, bare aliases และ `globalThis.Math` escape
3. ตรวจรายการ exponent expressions ของ bundle รวมจำนวน site หากมีสูตรใหม่ต้องทบทวนก่อน build
4. ใช้ esbuild ลด `**` ภายใน factory scope ไปยัง private `Math.pow`; ปฏิเสธ `**` ที่ยังเหลือหลังลดรูป
5. ตรวจ arithmetic factory ว่าใช้ host Math ได้เพียง primitive `floor`/`round` ที่ระบุไว้ และ hash math source รวมใน kernel identity
6. สร้าง private Math object ภายใน `createBattleKernel` เท่านั้น ไม่มีการแก้ `globalThis.Math`, shared entity source หรือเส้นทางเซฟ Legacy

หากปรับ math algorithm, iteration order หรือขอบเขต ต้องทบทวนและเปลี่ยน math/ruleset version พร้อมสร้าง kernel และ content release ใหม่ อย่าแก้รายการ guard เพื่อให้ build ผ่านโดยไม่มีการทบทวนสูตร

Kernel `start()` ตรวจระดับป้อมตาม catalog ก่อน reset state จึงไม่ยอมรับ level ที่อยู่นอก domain แม้มี malformed saved setup เข้ามาถึงชั้นนี้

## Checkpoint compatibility และการกู้คืนรอบเก่า

Snapshot schema 2 มี field แน่นอน:

```text
schemaVersion, rulesetVersion, mathVersion, kernelHash, randomState, graph
```

`restore()` ตรวจ schema/ruleset/math/hash และ seed state ก่อนเปลี่ยน kernel state จึงไม่รับ snapshot เก่าที่มีเพียง `randomState`/`graph` หรือ metadata ผสมคนละรุ่น

### เก็บ signed zero โดยไม่สูญเสียข้อมูลผ่าน JSON

การตรวจอิสระพบ edge case เพิ่มเติมหลัง corpus แรก: private `cos(PI / 2)` ให้ `-0` และ constructor ของ `ZombieBullet` ใช้ค่านี้เป็นความเร็วแกน x ของกระสุนแนวตั้ง `JSON.stringify(-0)` ปกติจะกลายเป็น `0` แม้การเปรียบเทียบ snapshot ที่ stringify แล้วจะดูเหมือนตรงกัน จึงต้องแก้ codec ไม่ใช่ตัด field หรือปรับ comparator ให้ยอมรับความต่าง

Schema 2 ใช้ scalar marker `{"number":"-0"}` เพื่อเก็บค่า `-0` อย่างครบถ้วน object ปกติใน graph ถูกแทนด้วย reference อยู่แล้ว จึงแยก marker นี้จาก `{"ref":n}` ได้ชัดเจน:

| Token | ข้อกำหนด |
| --- | --- |
| `{"number":"-0"}` | มี key เดียวและค่า exact ตามนี้; decode กลับเป็น `-0` |
| `{"ref":n}` | มี key เดียว; `n` เป็น safe integer อยู่ในช่วง node ที่มีจริง |
| graph root | เป็น reference รูปแบบข้างต้นไปยัง node ชนิด `Object` เท่านั้น |
| ตัวเลขปกติ | ต้อง finite และไม่เป็น raw `-0` เพราะ schema นี้ต้องใช้ marker |
| mixed/unknown tokens, array scalar, extra keys, invalid refs | ปฏิเสธก่อนนำ decoded graph ไปแทน live state |

Marker ใช้ JSON 15 bytes เทียบกับ `0` 1 byte จึงเพิ่ม **14 bytes ต่อหนึ่ง scalar ที่เป็น `-0`** ส่วน metadata envelope ของ schema/ruleset/math/hash รุ่นนี้เพิ่มคงที่ 183 bytes ต่อ snapshot เทียบกับ envelope เดิมที่มีเพียง randomState/graph ไม่ได้เพิ่มเพดานขนาด kernel 256 KiB หรือ battle row 512 KiB ตัวทดสอบใหม่อ่าน raw projectile velocity เป็น float64 bits `8000000000000000` ก่อน response JSON และตรวจ hash ของสถานะทันทีหลัง JSON restore ทุก checkpoint ก่อนเดิน tick ถัดไป

### กู้สถานะโดยไม่ replay กติกาเก่า

Server ปฏิเสธ replay/resume ของแถวที่ไม่ตรงรุ่นด้วย `BATTLE_RULESET_CHANGED` การตรวจ compatibility ของรอบที่บัญชีเป็นเจ้าของทำได้แบบ read-only แม้ public availability ปิดอยู่ จึงแยกได้ระหว่าง “รอบเก่าไม่สามารถจำลองได้แน่นอน” กับ “เครือข่ายขาดหาย ยังไม่ทราบผล” แต่ไม่ได้อนุญาตให้เริ่มหรือจำลองรอบใหม่ขณะ gate ปิด

Client ไม่แทน prediction ปัจจุบันด้วย kernel ผิดเวอร์ชัน หน้ากู้คืนซ่อนปุ่ม resume ที่ทำไม่ได้และแสดงการถอนกำลัง ผลที่ยืนยันแล้วจะยังอยู่ ไม่สลับบัญชีหรือเปิด Legacy economics อัตโนมัติ

หาก client เพิ่งเปิดใหม่และ journal กู้คืน receipt ของ checkpoint เก่าที่ server เคยบันทึกสำเร็จแล้ว client จะเก็บ battle ID ที่ server ยืนยันก่อนตรวจเวอร์ชัน จึงยังถอนกำลังได้หลังการปฏิเสธ resume ไม่กลายเป็นรอบที่ไม่มี identity ให้กู้ การ hydrate ตรวจ owner ทั้งก่อนและหลังสร้าง kernel แบบ async และไม่แทน prediction ที่ใช้งานได้ด้วยคำตอบของบัญชีอื่น

แม้ client เพิ่งเปิดใหม่และ `features.battles=false` การกดเริ่มในสนามจะอ่านเฉพาะรอบที่บัญชีเป็นเจ้าของหนึ่งครั้งเพื่อเปิดทางถอนกำลังจากรอบค้าง ไม่มีคำขอ start/resume/checkpoint จากเส้นทางนี้ และไม่มี polling เพิ่ม

การถอนกำลังยังเป็นการทำงานของ server:

- ตรวจ owner session/revision และใช้ atomic D1 guards เดิม
- ไม่รัน old kernel, ไม่รับ kill/HP/reward จาก client และไม่เพิ่มอันดับจากการถอนกำลัง
- ถ้ามี pending request จะกู้ receipt ก่อน; เฉพาะ server rejection `409 BATTLE_RULESET_CHANGED` ที่ชัดเจนและล้าง journal แล้วเท่านั้นจึงเดินหน้าถอนกำลังได้
- network failure ยังเก็บ idempotency key เดิมและไม่ข้ามคำขอที่ไม่ทราบผล

## คำสั่งตรวจซ้ำ

Build kernel โดยไม่ลงลายเซ็น content:

```sh
node scripts/build-battle-kernel.mjs
node --test tests/battle-math.test.js tests/battle-kernel-build.test.js
node --test tests/online-battle.test.js tests/authoritative-battle.test.js tests/online-battle-client.test.js
```

ทดสอบ real local Node + workerd + Chromium + WebKit (ต้องมี browser binaries ตาม Playwright ที่ pin ไว้):

```sh
npm run test:battle-parity
```

เลือก engine สำหรับ CI หรือขยาย 75 scenarios:

```sh
BATTLE_PARITY_BROWSER=webkit npm run test:battle-parity
BATTLE_PARITY_EXTENDED=1 npm run test:battle-parity
```

`CHROMIUM_PATH`/`WEBKIT_PATH` ใช้ระบุ executable ที่มีอยู่แล้ว; ถ้าไม่ระบุใช้ Playwright installation ปกติ `BATTLE_PARITY_REPORT` ใช้บันทึก JSON evidence ภายในเครื่อง ไม่มีการส่งข้อมูลออกไปยัง provider

ตัวเปรียบเทียบใช้ float64 bits ของ snapshot graph + summary + kill ledger ทั้งชุด ไม่มี tolerance หรือการตัด angle/HP/ตำแหน่งออก workerd สร้าง spawn queue ด้วย seed เดิมแล้ว restore JSON ทุก checkpoint ส่วน browser เล่นต่อเนื่องและมีจุดจำลอง resume ชุดเริ่มต้นมี 12 scenarios; ชุดขยาย 75 scenarios รวม exact-axis projectile ที่ตรวจ raw signed-zero bits แยกด้วย

CI เรียก parity suite ใน Chromium และ WebKit shard แรกหลังติดตั้ง browser ส่วน Node math/build tests อยู่ใน `test:online` แล้ว

## หลักฐานของ source candidate นี้

- Final targeted Node batch **97/97 ผ่าน** รวม math/build, battle lifecycle, actual local D1/transport, GitHub auth และ API/security/gate regressions; ตัวเลขย่อยด้านล่างเป็นส่วนหนึ่งของหลักฐาน ไม่ใช่จำนวนที่จะนำมาบวกซ้ำ
- Math/build tests 12/12 ผ่าน: reproducibility สองรอบ, committed generated bytes, bound/catalog guards, unsupported Math/power build failures, schema rejection ก่อน mutation, signed zero/subnormal/nonfinite, strict scalar markers และไม่มี native fallback
- Lifecycle + actual local-D1/player transport ผ่าน รวม committed response loss, retry key เดิม, full starter settlement, stale HTTP compatibility ขณะ gate ปิด, fresh-client committed old receipt, abandon และ journal uncertainty
- Extended cross-runtime suite: **75 scenarios, 4 runtimes, 2,580 checkpoint comparisons, 0 mismatch**; Node 24.24.0, workerd 1.20261203.1, Chromium 158.0.8127.0 และ WebKit 27.2 พร้อม primitive corpus 14,032 ผลที่ตรงกันทุกบิตต่อ runtime
- Rendered UI ใน Chromium/WebKit 4/4 ผ่าน: starter settlement + lost response และ old-version recovery/cancel/abandon ขณะที่ feature flag/API ยังปิด โดย Legacy bytes และ confirmed balances คงเดิม
- ชุดขยายครอบคลุม tower 35 แบบ, enemy 14 แบบทั้ง default/Songkran, projectile 4 classes และ exact-axis wire case ผล 74 scenarios/2,568 comparisons ของการทดลองก่อนหน้านี้ไม่ได้ครอบคลุม signed-zero case และไม่ใช้แทนหลักฐานชุดล่าสุด
- ผู้ตรวจอิสระอ่าน arithmetic/backend/lifecycle และทดสอบเฉพาะ marker/client follow-up 4/4 ผ่าน พบและติดตามการแก้ fresh receipt และ signed-zero ข้างต้นจนไม่พบ blocker ในขอบเขตนั้น ไม่ได้อ้างว่าทบทวนหรือทดสอบ launch gates ทั้งหมดแล้ว

การตรวจข้างต้นเป็น local test infrastructure ไม่ใช่ provider login จริงหรือการยืนยัน CPU ของ deployment จริง ไม่มี test bypass ถูกเพิ่มลง Worker route หรือ website

## ก่อน release และข้อจำกัดที่ยังเหลือ

1. **อย่า publish source นี้โดยไม่มี signed content ใหม่:** `npm run build` ต้องปฏิเสธ manifest เดิมตามปกติ Root ต้องจัด release sequence มากกว่า 3, ruleset 2, review inventory และลงลายเซ็นด้วย owner key เดิม กระบวนการนี้ยังไม่ได้ทำใน source candidate
2. อัปเดต admin/DO replay schema ให้รับ snapshot envelope รุ่น 2 รวม **exact signed-zero marker และ bounded references** และผูก math/ruleset/kernel hash ใหม่อย่างครบชุด ก่อนใช้ game source pin ใหม่; admin CPU experiment กติกาเดิมไม่ใช่หลักฐานของ candidate นี้ ตัว validator/pin เดิมยังอยู่กติกาเก่า ไม่ได้ถูกอัปเดตหรืออ้างว่า compatible โดยอัตโนมัติ
3. ทดสอบ CPU จริงทั้ง front Worker/DO, serialization, cold/warm, terminal settlement และ D1 costs ด้วยกติกาใหม่ การประมาณจากเวลาในเครื่องทดสอบใช้รับรอง Workers Free budget ไม่ได้
4. ทดสอบ Android ARM64 และ Safari บนอุปกรณ์จริง รวม modules/research/conditions, One Tower/No Upgrade เต็มวงจร และหลายคลื่น/เศรษฐกิจ/อันดับ สถานะ score ที่มีกติกาเก่าต้องมีนโยบายเวอร์ชันที่ชัดเจนก่อนเปิดอันดับ
5. รักษา compiled `BATTLE_VERIFICATION.available=false` และ public gates ปิดจนผ่านหลักฐานที่เหลือ ไม่ถือว่าผล parity ทำให้พร้อมเปิดเกมออนไลน์ทั้งหมด

ไฟล์ content release/manifest/server content metadata, signing material, Android identity, provider secrets และการตั้งค่า deployment ไม่ได้ถูกแก้ในชุดนี้
