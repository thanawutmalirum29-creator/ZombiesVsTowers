# ความคืบหน้า Online Alpha — ZombiesVsTowers

อัปเดต: 12 ธันวาคม 2026 (ประเทศไทย) เอกสารนี้แยกหลักฐานจากโค้ด/บริการ/การทดสอบจริง ไม่ใช้ผลจำลองแทนการทดสอบผู้ให้บริการ

## ต้นทางงานที่สานต่อ

- Repository: `thanawutmalirum29-creator/ZombiesVsTowers` (Private)
- PR #1 ย้ายบัญชีรวมแล้ว: `d4be34866c380993db125e0638d0ce3d7c97221e`
- PR #2: `release/android-launch-20261211`; HEAD ที่ตรวจเมื่อเริ่ม Online Alpha คือ `74f4828a9950bf33c442f3b19bd1c4c70d2659e0`
- แก้ CI `sdkmanager: command not found` แล้ว; แก้ signing guard ที่ runner ไม่มี `rg` เป็น `grep -Fq` ที่ HEAD `082e63a284455992fb4d4253f50f09de56a0d82a`; Android และ Game Actions ของ HEAD นี้ผ่านครบแล้ว
- Game checks run `48785982092` ของ HEAD `74f4828...` ผ่านครบทั้ง 8 jobs รวม iPad 1/2 และ 2/2
- เว็บ production จริง: <https://zombiesvstowers.thanawutmalirum29.workers.dev/>
- Cloudflare account ใหม่ตรวจพบ Workers Free; production URL เปิด และ preview URLs ปิด

## สถานะล่าสุดตามหลักฐาน

ตารางนี้เป็นภาพรวมปัจจุบัน รายการตามลำดับด้านล่างเก็บประวัติการดำเนินงานไว้ เมื่อสถานะขัดกันให้ยึดตารางนี้และหัวข้ออัปเดตล่าสุด

| ส่วนงาน | โค้ด/ไฟล์ | Deploy/ตั้งค่าบริการ | ทดสอบจริง | ข้อจำกัดที่ยังค้าง |
| --- | --- | --- | --- | --- |
| ย้าย GitHub | เกมและ admin แยก repository ในบัญชีใหม่ | Game PR #2–7 และ admin PR #1–6 รวมแล้ว ประวัติเดิมครบ | ตรวจทั้งสองบัญชีและ branch heads ก่อนเผยแพร่ | repository และบริการเดิมยังเก็บไว้ |
| เกม Legacy | เซฟเดิมแยกจากออนไลน์ | เว็บ production เปิดสำหรับทดสอบ | เคยเข้าฉาก วางป้อม เริ่มเวฟ และ reload รักษาเซฟจริง | เงิน/คะแนน Legacy ไม่เข้าสู่เศรษฐกิจหรืออันดับจริง |
| Android TWA | Package `com.zombiesvstowers.game`, 2.0.0/code 1; app/upload keys เดิม | Signed APK/AAB ส่งมอบแล้ว; DAL deploy ทั้งสอง origin | compile/lint/unit/signature/AAB validation ผ่าน | ยังไม่มีการติดตั้ง/อัปเดตทับ/OAuth TWA บนอุปกรณ์ Android จริง |
| GitHub Login ผู้เล่น | PKCE S256, one-use browser-bound state, numeric subject, player session แยก | Staging เปิดจำกัดเจ้าของ; Production ยังปิดออนไลน์ | บัญชีเจ้าของเข้าสู่ระบบจริง บันทึกชื่อ `วุฒิ` ใน D1 และ Logout สำเร็จ | UI รุ่นรวมล่าสุด reuse session จริงหลัง reload ผ่านแล้ว; หลายอุปกรณ์ยังรอ |
| Google Login | เก็บโค้ดเดิมและซ่อนปุ่มเมื่อ environment ไม่พร้อม | Staging/Production `GOOGLE_CLIENT_ID` ว่าง; ไม่เปิดเพิ่มจากแพตช์ | ทดสอบด้วย controlled fixtures เท่านั้น | ยังไม่มี Google provider จริง; Console เคย HTTP 403 |
| หน้า Login Outpost | รวม ZIP และรักษา GitHub/content/journal/security; แก้เงื่อนไขเริ่ม test Speedrun ให้รอเวฟเริ่มสำเร็จ | Staging และ Production content5; runtime/กุญแจเดิมไม่เปลี่ยนจากการแก้ test | PR7ผ่าน370Node/338E2E/16signed/28parity; main1d9พบtest raceตามบันทึกด้านล่าง; หลังแก้target desktop/mobile/iPadผ่าน3/3และheld-startWebKitผ่าน1/1 | ผลCIหลังแก้ให้ยึดGame checksของHEADล่าสุด; Googleยังไม่configuredและAndroidจริงยังรอ |
| D1 Cloud Save | player identity/state และ migration schema เดิมคงอยู่ | Staging/Production 0001–0006 แล้ว; Production63schemaobjects/27ตาราง | ผู้เล่นจริง 1 บัญชี; manual และ Cron backup จริงถอดรหัส/restore ในหน่วยความจำผ่าน, schema63/63, migration6/6, integrity ok, FK0 | ยังไม่ restore ไป Cloudflare จริง; Productionตรวจschema/ledger/gatesและเข้ารหัสสำเนาก่อน/หลังแล้ว ไม่มีผู้เล่นProduction |
| Admin แยก | UI/API/OAuth/session/owner/operations อยู่ zbVStwpre; เกมไม่มีเส้นทาง admin แล้ว | Admin main84b85c02 ผ่านCIและdeploy Staging; Production configured=true/control=false; preview ASSETS-only | GitHub admin login, settings, draft, audit, reload, manual backup และ Cron รอบ00:17น.ผ่านจริง; reloadรุ่นใหม่ยังเป็นOwnerและเห็น12receipts/1เวฟ/+20เหรียญ | Production control รออนุมัติเฉพาะตามautomatic review; Cronตรวจหนึ่งรอบ ไม่ใช่หลักฐานหลายวัน |
| Server battle/อันดับ | deterministic math2, checkpoint/reconnect/idempotency/atomic settlement มีชุดตรวจ | Public battle/leaderboard ทั้งสอง environment ยังปิด; Staging owner canary เปิด48ชั่วโมง | บัญชีจริงclear683/3kills/เงิน100→120/EXP6, กู้รอบเดิมและreloadไม่จ่ายซ้ำ; revision4→12/8คำสั่ง/0อันดับ | front CPU ครบ8คำสั่ง9–36ms มี7/8เกิน10ms; full-route D1รวม344reads/160writes ไม่รวมGET/login/analytics/Cron; publiccapacityยังไม่ผ่าน |
| Content packs/update | ลงนาม content5 ด้วย content keyเดิม; แก้ WebKit IndexedDB partial checkpoint | Live Production/Staging/Preview เป็นcontent5; Preview main84b85c02 แสดงverified b3538533 | Stagingcontent4→5ใช้cache391/394 ดาวน์โหลด3ไฟล์63.4KBตามUI แล้วกลับบัญชีเดิมไม่ถามprovider/Turnstile; Chromium8/8 WebKit8/8ผ่าน | อุปกรณ์ Android จริงยังรอ และระบบอาจลบ browser cache |

## อัปเดต 12 ธันวาคม 2026 — แก้ลำดับเริ่มทดสอบ Speedrun บน WebKit

- [main Actions48845443320](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48845443320) ของเอกสารfollowup `1d9bc07ebba4b4d76b0cff33f429c6267a7896cf` พบiPad1/2ผ่าน73และล้มเหลว1ที่ `tests/lobby.spec.js` กรณีหมดเวลาSpeedrunกลางเวฟ ทำให้gateรวมไม่ผ่าน อีก6jobsก่อนgateผ่าน และsigned-WebKit8/8กับparity14/14ในjobเดียวกันผ่านแล้ว ผลนี้แยกจากPR7ที่ผ่านก่อนหน้า ไม่อ้างผลเดิมแทนCIรอบที่ล้มเหลว
+- Traceจริงแสดงว่าtestเพิ่มเวลา45วินาทีเพียงประมาณ16msหลังclickเริ่มเวฟจบ แล้วรอหน้าผล5วินาที; ภาพเมื่อfailยังเป็นSpeedrun25ที่เหลือ41วินาที ไม่มีผลภารกิจหรือpauseoverlay จึงตรวจลำดับasyncของstartแทนการเพิ่มtimeout
+- ทำซ้ำแบบควบคุมในWebKitโดยหน่วงเฉพาะpage-lock registration: ระหว่าง `waveStarting=true` testเดิมเขียนเวลาclient/Legacy saveเป็น45ก่อนมีdeadline พอปล่อยstart transactionได้ `waveStartedAt=45`, `waveDeadline=90` และassertionเดิมล้มเหลว นี่เป็นlocal diagnosticของtest fixture ไม่ใช่การแก้บัญชีStagingจริง เกมปกติไม่เพิ่มเวลา combat ระหว่างwaveStartingตามguardเดิม
+- แก้เฉพาะtestเพิ่ม8บรรทัดเพื่อรอแบบอ่านสถานะอย่างเดียวจนwaveStarting=false, outcome=active, session=speedrunและdeadlineเป็นเลขfinite แล้วจึงใช้recordPlayTime(15)สามครั้งเดิม คงassertionหน้าหมดเวลาที่5วินาทีและการกลับcampaignเวฟ7เดิม ไม่มีtimeout/retryหรือruntime change
+- ทดสอบtargetหลังแก้ desktop/mobile/iPadผ่าน3/3ใน16.3s (1worker/retries0); diagnosticWebKitที่หน่วงstartผ่าน1/1ใน9.8s เวลายัง0ขณะรอstart, deadline45หลังack, ขึ้นผลหมดเวลาและcampaignwave7/best9เดิม ผ่านindependentreviewแล้ว testfile SHA256 `16b1f09a44ef1ffd8c25506d74eeaebfaede4db1c76e1e6509f72dc053e92807`
+- ชุดแก้ที่ส่งมีเพียง `tests/lobby.spec.js` กับเอกสารนี้ ส่วน615ไฟล์อื่นตรงกับmain1d9ทุกbyte/mode คงsignedcontent5, payloadb3538533, runtime, Android package/keys, publicgates, Stagingfeaturebranchและช่วงcanaryเดิม ผลworkflowของcommitแก้ให้ตรวจที่ [Game checks](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/workflows/checks.yml) โดยเลือกHEADล่าสุด; รายงานส่งมอบบันทึกผลสุดท้ายแยกหลังworkflowจบ
+- เก็บfailureartifactต้นฉบับ SHA256 `a69486f580d00924e51e0343aec900e5a2ecd0825c233535c968483411bf36aa` และlocaldiagnostic evidence SHA256 `8859e70257e96c42bf34780c3d81e4dab126ecfad834e7ace3303a03b9533875` แยกจากโค้ดเพื่อให้ตรวจย้อนกลับได้ โดยไม่เอาผลlocal/CIไปอ้างเป็นผู้เล่นหรืออุปกรณ์จริง

## อัปเดต 12 ธันวาคม 2026 — ผลครบหลังจบเวฟจริงและรวม PR #7

- [Game PR #7](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/7) head `5b1c5f7351f9ae59b629579dcb8df78039446ba5` ผ่าน [Actions 48842880406](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48842880406) ครบ8jobs เวลา01:12:44น.ไทย (attempt1) ก่อนรวมเป็น `bb843935202985d4b1297e137eb484cfb208e16b`; Git tree `053e0014b948c6f2dc5f3a2d7afcd33e5191148c` ตรงกับหัวสาขาที่ตรวจแล้วทั้งหมด ชุดนี้เพิ่ม regression และเอกสาร ไม่เปลี่ยน runtime, content, Android, keys หรือ migration
- ผลจากlogรุ่นนี้คือ370Node,338E2E (desktop113/mobile113/iPad112),16signed-browser (8+8) และ28bounded-parity (14+14) แยกชุดไม่บวกเป็นจำนวนผู้เล่นหรือจำนวนอุปกรณ์จริง NaturalRAFผ่านทั้งdesktop/mobileในCI ผลclear/seedของfixtureต่างจากรอบCloudflareจริง ห้ามใช้สลับกัน
- เก็บobservabilityครบ8คำสั่งจริงของรอบที่จบclear683แล้ว ทุกคำสั่งHTTP200/outcomeok และtelemetryrequestIdตรงinvocation: start CPU23ms; checkpoint1–2 CPU27/24ms; resume9ms; checkpoint3–6 CPU18/36/13/17ms รวมD1 **344reads/160writes** โดยนับเส้นทางauth/config/reserve/commitของ8mutationนี้เท่านั้น ไม่รวมGET/login/analytics/Cron/contentหรือprivateDO CPU; 7/8frontinvocationsเกินเป้าหมาย10ms จึงยังไม่ผ่านpublicreleasegate
- หลักฐานเต็ม `zvt-live-player-canary-20261212.json` SHA256 `86c52a5f5beb020b949d10633e145b32ba83792a2b1fd5fc00b64843ba390f69` จัดส่งแยกให้เจ้าของ เป็นการถอดข้อมูลจากD1Console/structured Copy as JSONที่อ่านได้จริง ไม่ใช่ข้อมูลจำลองและไม่อ้างว่าเป็นrawdownload; การส่งออกไฟล์เพิ่มเติมของDashboardไม่คืนpathจึงไม่นำมาอ้างเป็นหลักฐาน
- [Admin PR #6](https://github.com/thanawutmalirum29-creator/zbVStwpre/pull/6) รวมเป็น main `84b85c02a7f8593dc88d6948324cb213c4b933eb`, tree `f392d3cf6796d6b03ae772a3aa51bb77bd795060`; [main Actions48843966552](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48843966552) ผ่านทุกขั้น รวม119Node,48console/loginตามtreeที่ตรวจและ3Worker dryruns Preview deployment `86132be6` จากbuild `bd2d0cdc-0551-4ed5-8940-df18e00eb85c` Ready01:11:43น.ไทย; reload live /#lab แสดงชุดตรวจแล้ว b3538533 ตรงsignedpayloadของcontent5
- Admin Staging deployment `a80f385a`, build `4daa6c3d-126f-4546-86ff-4b8317f0fa26` Ready01:10:07น.ไทยจากmain84b85c02; actualreload01:12น.ใช้owner sessionเดิมและแสดง12คำสั่ง/1เวฟยืนยัน/เงินเข้า20จากD1 ตรงกับรอบจริง ไม่ได้สั่งสร้างbackupใหม่หรือเปิดregistration/battle/ranking
- Production game ยังให้เล่นLegacy; เปิดProfile→บัญชีผู้เล่น→เล่นเซฟในเครื่องอีกครั้งบนcontent5แล้ว459เหรียญ/7เพชรเดิมคงอยู่ Googleยังไม่configuredทั้งสองenvironment ไม่เปิดเพิ่มจากแพตช์ การเปิดAdminProduction `CONTROL_ENABLED=true` ยังรอคำอนุมัติขอบเขตเฉพาะตามautomatic approval review; คงfalseและไม่เปลี่ยนผ่านช่องทางอื่น

## อัปเดต 12 ธันวาคม 2026 เวลา 01:00 น. — จบเวฟผู้เล่นจริงและตรวจเปิดเกมซ้ำ

- บัญชีStagingจริงจบแคมเปญเวฟ1ด้วยserver replay: `outcome=clear`,tick683,checkpointsequence6,kills3 หนึ่งbattle/หนึ่งstart/หนึ่งresume/ไม่มีabandon; เงิน100→120,เพชร3เท่าเดิม,EXP0→6,wave1→2 และป้อมยัง3ตัว UIแสดงรางวัล20เหรียญ/6EXP/พิมพ์เขียวป้อมพื้นฐาน2แผ่น ตัวเลขนี้มาจากบริการจริง ไม่ใช่ผลlocalfixtureที่clearคนละtick/seed
- D1ก่อนเล่นเวลา00:40:14.364น. revision4 มี4receipts; หลังจบเวลา01:00:07.720น. revision12 มี12receipts ประกอบด้วย8canaryreceipts (start1/checkpoint6/resume1) ไม่พบidempotencykeyหรือresultrevisionซ้ำ ทุกrevisionstepถูกต้อง activebattle0/completed1 และleaderboardทั้งฐานยัง0 ขอบเขตqueryมีcomplete=trueทุกส่วนที่นับ
- Reloadหลังจบแล้วsignedloaderกลับบัญชีเดิมอัตโนมัติ หน้าฐานแสดง120เหรียญ/3เพชร/ด่านสูงสุด02/กำจัด3โดยไม่ถามprovider/Turnstile; D1เวลา01:00:43.597น.เหมือนsnapshotหลังจบทุกฟิลด์ยกเว้นเวลาสังเกต revisionยัง12/receipt12/รอบ1 เงินไม่เพิ่มซ้ำ **นี่เป็นการตรวจreload ไม่ใช่การยิงterminalrequestเดิมซ้ำโดยเจตนา** และยังไม่ใช่หลายอุปกรณ์
- ค่าfrontจริงที่ตรวจจากCloudflare: start23ms/wall3167ms,checkpointแรก27ms/wall2922ms,checkpointที่สอง24ms/wallUIประมาณ2.98s,resume9ms/wallUIประมาณ2.19s ตัวอย่างstart/สองcheckpointทั้ง3เกินเป้าหมาย10ms ค่าprivateDOไม่นับรวมเป็นfrontและwallไม่ใช่CPU Publicbattle/leaderboard/registrationยังปิด ไม่มีการอ้างcapacityจากหนึ่งเวฟ
- Full-route D1telemetry: start36reads/27writes/latency3153ms; checkpointแรก46reads/20writes/latency2904ms ครอบคลุมauth/config/reserve/commit ตัวเลขสองคำขอนี้ไม่ใช่ต้นทุนรวมทั้งเวฟและไม่ใช้route-onlyharness97/24มาแทน
- เพิ่มregression `tests/player-canary-natural-raf.spec.js` หลังตรวจอิสระสองคน เป็นtest-only ไม่มีruntime/manifest/key/schema/workflowเปลี่ยน ใช้signedcontent5จริง +seededexisting-session fixture+localpublicHTTP/workerd/privateDO/D1จริง ทดสอบUIปกติและปิดautoplayก่อนstartresponseกลับ; fileสุดท้ายdesktop1/1ผ่าน31.0s,firstcheckpointtick120ที่3.714s,cleartick702ที่14.421s,1start/1resume/0abandon/8unique receipts/ranks0/Legacybytesเดิม
- Regressionไม่เรียกkernelstepเอง ไม่แทนRAF/นาฬิกาbrowserหรือเขียนappstate; fixtureเซิร์ฟเวอร์ตั้งCANARY_TIME+เวลาจริงให้เข้าช่วงทดสอบ การแจ้งvisibilitychangeเป็นsyntheticDOMnotificationอย่างเปิดเผยเพราะheadlessยังvisibleทุกtab จึงไม่อ้างnativehidden-return/อุปกรณ์จริง/CloudflareCPUจากผลนี้ ExistingCIจะdiscoverdesktop/mobileโดยไม่เพิ่มiPadlist ต้องตรวจCIของcommitที่รวมtestใหม่นี้แยกจากผล370/336/16เดิม

## อัปเดต 12 ธันวาคม 2026 เวลา 00:50 น. — CI และรอบผู้เล่น Staging จริง

- Game PR #6 HEAD `7440ff72bc52fd086416390ad9615271a1bb19d7` รวมเป็น main `67c3257658979e388e4845aefa27ac0cf9881a3c` หลัง [PR checks 48836611318](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48836611318) ผ่าน8/8jobs; [main push 48838592283](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48838592283) ผ่าน8/8เช่นกันเวลา00:48:30น. ต้นไม้ตรงกัน `ed17a67cc67d831be0178979442e41f1a2f1a6c3` ไม่เปลี่ยนassertionsหรือใช้rerunเพื่อกลบผล
- จำนวนจากlogs PRของต้นไม้เดียวกัน:370Node (155game/189online/26build),336E2E (desktop112/mobile112/iPad112),signed-content Chromium8+WebKit8 และboundedparity14testsต่อenginejob แต่ละชุด12scenarios/3runtimes/272exactcheckpointcomparisons/0failedCases พร้อม14,032primitivefloat64bitresults ไม่บวกกับcorpus75scenariosเป็นกรณีอิสระรวม
- Staging code7440 build `79ad7be2-3fda-4e33-b541-53d6afb8f052` Ready00:29:16น.; Production `/api/status` ตรวจจริง00:47:31น.เป็นcontent5/ruleset2 โดยonline/registration/battles/leaderboardfalse Googleยังfalseทั้งสองenvironment
- ตรวจProductionUIหลังreloadรับรุ่น5อีกครั้ง: โปรไฟล์→บัญชีผู้เล่น→เล่นเซฟในเครื่องกลับฐานสำเร็จ เงิน459/เพชร7/ด่านสูงสุด10/กำจัด46/ป้อม3ยังเดิม ไม่มีปุ่มproviderในenvironmentออนไลน์ปิด ไม่ต้องล็อกอินหรือตรวจบอทเพื่อเล่นLegacy
- เปิดruntimeStagingเฉพาะidentityเจ้าของที่อยู่ในbetaเดิม ด้วยprivatePlayerReplayHelperและwindow `2026-12-11T17:30:00Z` ถึง `2026-12-13T17:30:00Z` (12ธันวาคม00:30–14ธันวาคม00:30น.ไทย) รวม48ชั่วโมง; version `3c029aa3-c503-4d72-aac1-5a4f140ea517` พร้อม00:40:49น. Source defaultsยังปิด และการdeployใหม่จากsourceจะปิดcanaryอีกครั้ง ไม่มีการเปิดรับสมัครหรืออันดับทั่วไป
- เริ่มรอบผ่านเกมจริงและหน้าต่างยืนยันcanaryหนึ่งครั้ง; D1ก่อนเล่นrevision4/100เหรียญ/3เพชร/0battle/0rank จากนั้นstartสำเร็จหนึ่งรอบและcheckpointสองครั้งถึงtick240/sequence2 รายการreceiptไม่ซ้ำและrevisionเพิ่มทีละหนึ่ง
- Reloadเกมกลางรอบผ่านsignedloadercontent5แล้วกลับบัญชีเดิมโดยไม่เรียกprovider/Turnstileใหม่ กดเข้าสนาม/เริ่มตามUIปกติ แล้วD1เวลา00:50:37.530น.ยืนยันหนึ่งbattleเดิม หนึ่งstart สองcheckpoint หนึ่งresume ไม่มีabandon,revision8/100เหรียญ/3เพชร และrankยัง0 ณจุดนี้ยังไม่มีผลจบรอบหรือรางวัล จึงไม่อ้างว่าatomicterminalrewardผ่านจากการresume
- Startจริงเวลา00:42:00.041น. HTTP200/outcomeok ใช้frontCPU23ms/wall3167ms; telemetry `player_canary_d1_v1` ครอบคลุมfrontauth/config/reserve/commitมี36rowsRead/27rowsWritten/latency3153ms เป็นหนึ่งsampleและเกินเป้าหมายCPU10ms ค่าwallไม่ใช่CPUและไม่นำไปยืนยันcapacity
- หน้าเกมในcloudbrowserเดินช้าแต่มีcheckpointและภาพเคลื่อนไปจริง ไม่พบหลักฐานการค้างถาวรที่tick0; ยังไม่สรุปสาเหตุจากvisible/hiddenเพียงอย่างเดียว และไม่ลดframe-clock/verificationเพื่อทำให้ผ่าน การทดสอบnaturalRAFในสภาพแวดล้อมควบคุมบันทึกแยกจากบริการจริง
- Admin PR #6 แก้เพียงpincontent5/เอกสาร/guardtestไม่เปลี่ยนprovenanceของcoreที่ไม่ได้เปลี่ยน รุ่นHEAD `0e85cbc2199c413543f1ce5d1b117f9f0389eba9` มีpushCIผ่านแล้วแต่ยังรอPRCIและการmerge/deploy ไม่มีการเปิดProduction controlเพื่อข้ามการปฏิเสธของระบบอนุมัติอัตโนมัติ

## อัปเดต 12 ธันวาคม 2026 — ชุด content5 ผ่านการตรวจรวมในเครื่อง

- รวม private PlayerReplayHelper และขอบเขตทดสอบผู้เล่น `staging-canary-v1` จากสองแพตช์ที่ตรวจอิสระแล้ว โดยเทียบ SHA ทุกไฟล์ก่อน/หลัง ไม่เขียนทับงาน progress เดิม ไม่เปลี่ยน core/kernel/math, migrations, Android package หรือกุญแจใด
- `npm test` ของชุดรวมผ่าน370Node tests ในรอบเดียว: game155 +online189 +build/content26; buildจริงผ่าน ตัวเลขนี้แยกจากชุดทดสอบย่อยก่อนรวมซึ่งมีกรณีซ้ำกัน ไม่บวกจำนวนซ้ำ
- UI ของ source ที่ตรง SHA รุ่นรวมผ่าน9/9กรณีบนdesktop/mobile/iPadWebKit รวมกู้ผลclearหลังreload,เก็บcheckpointเดิมคู่กับabandon,และกลับplanningด้วยaccountล่าสุดเมื่ออีกเครื่องจบรอบแล้วแต่ไม่มีsettlementreceipt ผลนี้ใช้controlledHTTP fixtures ไม่ใช่การเล่นบนCloudflareจริง
- ลงนาม `online-alpha-content-5`,sequence5ด้วยกุญแจcontentเดิมเวลา2026-12-11T17:25:11Z; signedpayloadSHA256 `b3538533faf1321be219160c060a93a67e6f9b69cec18271525d14e19f581467` เปลี่ยนclientสามไฟล์เท่านั้น โค้ดGoogle/การตรวจผู้ให้บริการ/เซสชันเดิมและเซฟLegacyยังคงอยู่
- Canaryยังปิดในsource: enable=false,roster/windowว่าง,PLAYER_REPLAY_MODE=direct; publicbattle/leaderboard=false การเปิดทดสอบต้องใช้identityผู้เล่นที่ผู้ให้บริการยืนยันอยู่ในbetaเดิมหนึ่งราย,originStagingตรง,registrationปิดทั้งenvและD1,privateDOและช่วงเวลาไม่เกิน72ชั่วโมง ห้ามให้สิทธิ์จากชื่อผู้เล่น/roleadmin/header/body/client
- Atomiccommitตรวจsession/identity/settingsrevision/accountrevision/ownership/expiryอีกครั้งและห้ามเขียนอันดับจากcanary เงินและรางวัลถ้าเปิดทดสอบจะอยู่ในบัญชีStagingจริง ไม่ย้ายProduction/Legacy เอกสารรายละเอียด: `docs/PLAYER_REPLAY_DO_TH.md`, `docs/STAGING_PLAYER_CANARY_TH.md`
- ข้อจำกัดที่ยังรักษา: envเปลี่ยนไม่ย้อนหลังไปหยุดinvocationที่อนุญาตก่อนหน้า ต้องใช้D1/session/identity/expiryfence; STARTที่ยังไม่มีreceiptและไม่ทราบownedroundยังเก็บpendingแม้active=null ไม่เดาว่าล้มเหลว จากขั้นนี้ยังไม่อ้างCI/deployใหม่,liveplayerrewardหรือCPUผ่านจนมีหลักฐานจริง

## อัปเดต 12 ธันวาคม 2026 เวลา 00:20 น. — สำรอง Staging ตามเวลาจริง

- Cron `17 * * * *` ทำงานจริงรอบ00:17น.ไทย ไม่ได้กดสร้างแทน Cron; Cloudflare scheduled invocation เวลา00:17:21.080น. outcome `ok`, CPU5ms/wall2788ms และ private `BackupExporter` เวลา00:17:21.028น. HTTP200/outcomeok, CPU35ms/wall1445ms ทั้งคู่มี trace ID `2e73998f7cff2a81f68fa1124d36fcc3` เดียวกัน บน runtime `17334192-0db0-4218-a689-a395ffcc416f`
- หน้าเจ้าของแสดงใบรับcomplete817,356bytes หมดอายุ19ธันวาคม00:17น.; ดาวน์โหลดจริง SHA256 `af8443ed4a1722cb3f6512368c0363cc7d0673ef3455b5dc0e7e66e1621a6919` ตรงใบรับ ใช้backupkeyเดิมถอดรหัสและตรวจrestoreในSQLiteหน่วยความจำผ่าน63/63schema,6/6ledger,27tables/42rows,integrityok/FK0 ไม่มีSQLplaintext/privatekey/แถวผู้เล่นในรายงาน
- ส่งมอบไฟล์ `zvt-staging-cron-20261212-af8443ed.zvtbackup`, aggregate restore check, observations และ `ZVT_STAGING_CRON_20261212_EVIDENCE_TH.md` แล้ว ผลนี้ไม่ใช่remoteD1restoreหรือmulti-day reliability และfullreceiptJSONไม่ได้ส่งเข้าverifier จึงบันทึกadditionalReceiptMetadata=not suppliedตามจริง
- งานplayer canaryยังอยู่ระหว่างตรวจจุดกู้คืนผลเมื่อคำสั่งcheckpointเดิมแข่งกับการถอนกำลัง เก็บทั้งสองรหัสจนมีreceipt/fenceยืนยัน ไม่ลบรหัสจากเพียงactive=null และไม่สร้างผลรางวัลแทนserver ยังไม่deployหรือเปิดสิทธิ์canaryในขั้นนี้

## อัปเดต 12 ธันวาคม 2026 เวลา 00:12 น. — เตรียม Production D1 และตัวตรวจการต่อสู้ผู้เล่น

- Admin [PR #5](https://github.com/thanawutmalirum29-creator/zbVStwpre/pull/5) HEAD `533bb49837f5a2e4d19fc096b1333c72549f5c29` ผ่าน [Actions48829911434](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48829911434) แล้วรวม main `ee64f275dd510c46debb0e0376c6927712dc03cf`; [post-merge48831096877](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48831096877) ผ่านด้วย SourceคงBACKUP_ENABLED=trueเฉพาะStagingตามruntimeที่ตรวจจริง
- Production D1 ตรวจผ่านConsoleเวลา23:58:38น.วันที่11ธันวาคมว่ามีapplication schema0objects จัดเก็บencrypted logical baselineของฐานที่ว่างด้วยbackupkeyเดิมพร้อมTimeTravelbookmarkก่อนเปลี่ยนแปลง สำเนานี้ไม่ใช่Wranglerexport
- Apply0001–0006ผ่านConsoleจริงเวลา00:03:30น.วันที่12ธันวาคม ใช้packageที่reviewสองรอบก่อนรัน; ตรวจsnapshotหนึ่งคำสั่งเวลา00:04:37น.พบ63schemaobjects/27ตาราง/9แถว(migration6+configuration1+audit1+sequence1),FK0,configurationrevision1และregistration/battles/leaderboard=false ไม่มีplayer/identity/session/rankingถูกสร้าง
- SnapshotJSONจริง19,384bytes SHA256`84caeebc0816395f5df4c92dfb3b7f9ebcbffe1bfd4bd7b89a8b1a28ac2d95e3`; ตรวจไบต์ครบก่อนสร้างencryptedbackupหลังmigration20,076bytes SHA256`d31761c3e9fc30440ea2f7af90481b1e89e895a0bea0715d26a85f81f908dc95` และเก็บให้เจ้าของแล้ว การถอดรหัสเปรียบเทียบไบต์ผ่าน แต่ไม่มีProductionrestoreทั้งในเครื่องหรือCloudflare
- AdminProduction `/api/config` จริงเป็นconfigured=true/controlEnabled=false; การเปลี่ยนCONTROL_ENABLED=trueผ่านDeployถูกautomaticapprovalreviewปฏิเสธเพราะต้องอนุมัติขอบเขตProductionaccessโดยเฉพาะ ยกเลิกformและตรวจfalseอีกครั้ง คงsourcefalseและไม่เปลี่ยนผ่านช่องทางอื่น Stagingยังใช้งานได้ตามเดิม
- ตัวprivatePlayerReplayHelperมีcodeครบและintegrateจากpatchที่reviewแล้ว17files: localworkerd+DO+D1จริง12/12, regressionเดิม47/47, malformed-proposal9/9,3bundleboundarychecksและ3Wranglerdryrunsผ่าน core/kernel/Android/signing/migrationsเดิมไม่เปลี่ยน ดู`docs/PLAYER_REPLAY_DO_TH.md` ผลนี้ยังไม่ใช่liveplayerCPUproofหรือเปิดpublicbattle
- Scopeทดสอบผู้เล่นStagingเฉพาะบัญชีที่ตรวจprovider+subjectกำลังreviewแยก ต้องรักษาpublicflagsfalse,ไม่มีrankwrite,ใช้รางวัลStagingจริงและรักษาpendingjournalจนรู้ผลแน่นอน ยังไม่ได้เปิดscopeหรืออ้างว่าทดสอบเล่นจริงสำเร็จ

## อัปเดต 11 ธันวาคม 2026 เวลา 23:48 น. — ผลรวมจริงหลังเผยแพร่ content4 และ scoped backup

หัวข้อนี้แทนสถานะรอ CI/deploy ในบันทึก23:24น.ด้านล่าง โดยยังคงประวัติการทดลองเดิมไว้

- Game [PR #5](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/5) HEAD `e42d57b3a9af5ee5c5537e559ba5a800fb6d84f9` ผ่าน [Actions48824838173](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48824838173) ครบ8jobs ก่อนรวม main `9a3a5096c44956e46503cf51930eb0b54e80537b`; post-merge [Actions48827026666](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48827026666) สำเร็จด้วย ตัวเลขชุดรวมคือ326Node,327E2E(109ต่อdesktop/mobile/iPad),16signed-browser; iPad Speedrun ผ่านจริงในCI ไม่ใช่เครื่อง iPad ของเจ้าของ
- เพิ่ม corpus deterministic math2 แบบ exact bit comparison: local75scenarios/4runtimes/2,580comparisons ไม่มีความต่าง; CIแต่ละชุดdesktop/iPadตรวจ12scenarios/3runtimes/272comparisonsผ่าน ไม่ใช้ tolerance หรือตัด field ความเสียหาย/มุมออก
- Staging build `8b017c89-b7c1-4284-ad82-659beebc0b17`, version prefix `98226d84`, sourcee42d57b3 Ready100%เวลา23:26น.; เข้าเกมจริง ดาวน์โหลดเฉพาะ3ไฟล์ที่เปลี่ยน173,032bytesจาก394ไฟล์ แล้วแสดงวุฒิ/Player IDเดิม/100เหรียญ3เพชรโดยไม่ถามOAuthหรือTurnstileซ้ำ เป็นBrowserเดิมเท่านั้น
- Production `/api/status` ที่อ่านจริงเวลา23:46น.รายงาน `contentVersion=online-alpha-content-4`, `rulesetVersion=survival-s2-online-alpha-2`; online/registration/battle/leaderboard=false และauthGitHub/Google=falseตามenvironment เปิดProfile→บัญชีผู้เล่น→เล่นเซฟในเครื่องจริงสำเร็จ เซฟLegacyเดิม459เหรียญ7เพชรคงอยู่ Googleไม่มีconfigurationจึงไม่ได้ทดสอบproviderจริงหรือเปิดเพิ่ม
- Admin [PR #4](https://github.com/thanawutmalirum29-creator/zbVStwpre/pull/4) HEAD `5ad57bf0b843ce4bde14112cb17a15be3af547b2` ผ่าน [Actions48826773251](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48826773251):119Node,48console/login,14viewport checksและ3Worker dry-runs; รวม main `aeac8b5f409f832cdaca5ecd9110e918da457e07` แล้ว post-merge [Actions48827454073](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48827454073) ผ่าน
- Admin Staging build `f5cb7493-bc7e-40d1-a806-5a92ecc16045`, version prefix `d1daad92` Ready23:41:56น.; เปิดBACKUP_ENABLEDเฉพาะStagingในruntime version `a01d81fa-dfeb-43a0-beb6-c3ca78f0cfea` Ready23:43:57น. ตรวจDBbindingเดิม,privateBACKUP_EXPORTER,BACKUP_STOREและpublic-key pinครบ กุญแจส่วนตัวไม่ขึ้นCloudflare
- Manual backupจริงสร้าง23:44:55.127น. ดาวน์โหลด771,176bytes SHA256 `8f829b071d1c8c11081b3ee7ef16d02ea751106f72cb858c407fccb25580fa48` ตรงDOMreceipt; ใช้กุญแจเดิมถอดรหัสและrestoreในSQLiteหน่วยความจำผ่าน63schemaobjects,6migrationentries,27tablecounts/41rows,integrityok/FK0; ไม่มีplaintextSQL/privatekeyหรือแถวผู้เล่นในรายงาน ไม่อ้างremoteTimeTravelrestoreหรือfullreceiptmetadataที่ยังไม่ได้ส่งออก
- Cloudflare ของbackupจริง: front status/create/download CPU3/4/2ms; privateBackupExporter status/create/download CPU6/33/4ms,createwall2014msจากeventเต็ม เป็นคนละexecutionmodel; มีหนึ่งmanualsample ไม่ใช่loadtestหรือCronproof Cronถัดไป00:17น.วันที่12ธันวาคมยังไม่เกิดตอนบันทึกนี้
- Admin liveharnessรุ่น2 starter run `33f17f9e-c0bc-4989-86b0-00b89358ba8e` start+6×120ticksจบclear710 เวลา23:45น.; routeD1รวม97reads/24writes ไม่รวมauthmiddlewareและplayerreward; frontCPU11,12,7,7,7,7,11ms มี3/7เกิน10ms helperCPU18,11,13,9,8,9,9msเป็นDO; ไม่มีการจ่ายเงิน/คะแนนผู้เล่นและไม่มีlive same-keyretryในชุดนี้ ยังไม่ผ่านreleasegate
- หน้าpreview `/#lab` จริงแสดงverifiedsignedpayloadprefix `128e8215` ตรงcontent4; แยกเซฟทดลอง/previewจากบัญชีเกม และไม่มีcontrolbindingsในpreview
- แพ็กเกจAndroidและapp/upload/content signingkeysไม่เปลี่ยน ไม่มีบริการเสียเงิน ไม่มีPlayStore signup และไม่ลบข้อมูลหรือบริการเดิม งานที่ยังต้องพิสูจน์คือเส้นทางผู้เล่นจริง/atomicreward/reconnect/งบฟรี และติดตั้ง-อัปเดตTWAบนAndroidจริง


## อัปเดต 11 ธันวาคม 2026 เวลา 23:24 น. — CI, CPU จริง และกติกาคำนวณรุ่น 2

- Game PR #4 `fix/ci-browser-image`, HEAD `ea08b0b6e4e1e91d1686bbbcc691d05dbbc2fae5` ผ่าน run `48820951783` ครบ8jobs ก่อนรวมเป็น main `d0d0f4753980a21ad90edba9d23faa78d98127aa` ใช้ official Playwright1.65.2-noble image พร้อม immutable digest ลด dependency-install stalls; ไม่ลด assertions หรือ strict gate
- ถอด binding `ADMIN_IDENTITIES` ที่ไม่มีผู้ใช้ใน game runtime ออกจากทั้งสอง game Workers แล้ว: Production version `a3e5ef00-b720-4968-9f24-79446c60e6d8`, Staging `fef0478d-e431-465c-a04b-d13b8aa45dbe` พร้อมใช้งาน100%; ไม่แก้ player allowlist/OAuth/Turnstile/บัญชีเดิม Staging reload แล้วกลับเข้า Player ID เดิมสำเร็จ
- Admin PR #3 lazy initialization ผ่าน CI `48821691358` และรวมเป็น `d20500b5bc9aaa449fa94631975cf91542a2beb8`; deployed version `391bedc4-2404-4ba7-9794-3b227076fb2c` เป็นการทดลอง Staging ที่ไม่เปลี่ยน kernel/ruleset1
- วัดจริง23:17–23:20น.: front15success/0errors (14POST+1GET), private DO14success/0errors; ทุก14POSTใช้CPU14–23ms เกินเกณฑ์10ms ส่วน helper11–27ms อยู่คนละ execution model ค่า wall ไม่ใช้แทน CPU; lazy-init **ยังไม่ผ่าน** และตัวอย่างนี้ใช้CPUมากกว่าชุดDOก่อนหน้า ไม่อ้าง causal improvement จากการเปรียบเทียบคนละเวลา
- Exportใหม่ `zvt-staging-lazy-20261211-harness.json` 46,681bytes SHA256 `0d739ede6b6e6fe58cb38f1127dc946b20d0699cade05b096ca1c4a70308fa6f`; starter+mixed1010รวม14POST เทียบผลเดิมได้, ไม่ให้เงิน/เพชร/คะแนนจริง และใช้ fixture quotaรวม7/12รอบแล้ว
- โค้ดใน commit นี้รวม deterministic private math รุ่น `zvt-binary64-spatial-1`, ruleset `survival-s2-online-alpha-2`, snapshot schema2 และ kernel `a5de316045d638ea4b725aca61416f2fd0253ea7d72e68af7226ac525cfd7d18` โดยไม่เปลี่ยน Legacy/global Math/Android keys
- Local source validation: targeted97/97, 75scenariosใน Node24.24/workerd1.20261203.1/Chromium158/WebKit27.2, exact2,580checkpoint comparisonsไม่ต่างกัน; rendered recovery4/4 และ independent follow-up4/4 ผ่าน ใช้ strict signed-zero markerและกู้/ถอนรอบเก่าได้โดยไม่ข้าม pending request ที่ยังไม่ทราบผล ดู `docs/BATTLE_MATH_TH.md`
- ลงนาม `online-alpha-content-4`, sequence4 ด้วย content keyเดิมแล้ว payloadSHA256 `128e821587cb5439f34ab0aa5ba857d80d4c42075ca2e82843025f38c0608eab` โค้ด/ลายเซ็นนี้ยังต้องผ่าน CIและตรวจdeployของ commitใหม่; หลักฐานliveก่อนหน้านี้ยังเป็นcontent3 ไม่เอา local testsไปอ้างว่าdeployหรือเล่นจริงแล้ว
- Admin benchmarkยังpinruleset1/source87 และต้องปรับsnapshot validator/pinให้ตรงรุ่น2ก่อนวัดกติกาใหม่; private backup binding alternativeอยู่ระหว่างreviewและยังไม่เปิดจริง; public registration/battle/leaderboardยังปิด Googleยังคงตามenvironmentเดิม ไม่สร้าง credentials ใหม่

## CI ที่ใช้รวม PR #3 และการตรวจ Staging ล่าสุด

- Game PR #3 ใช้ runtime commit `87fbfb9c8c5370f69f47bd601e904ae626895506` และ signed content3 เดิม; HEAD `a4b148aace9d8ecc943e55c09fdddc452a2d93f2` ผ่าน Game checks ครบ8jobs แล้วจึงรวมเป็น main `09dadf49396906dbdcee208e664a61e9073f8e79` เวลา22:51:50น. ประเทศไทย
- Run `48811972918` attempt1: unit/build/Cloudflare, desktop1–2, mobile1–2 และ iPad2 ผ่าน; iPad1 ถูกยกเลิกเมื่อครบ job limit15นาที และ strict fan-in จึงไม่ผ่านตามที่ควร ไม่มีการนับงานที่ถูกตัดว่า success
- Logs แสดง WebKit dependencies ของ iPad1 ใช้7นาที59วินาที ขณะที่ iPad2 ใช้42วินาที; signed-content WebKit8/8 ผ่าน จากนั้น iPad1 เหลือ6นาที45วินาทีสำหรับ72กรณีเทียบกับ35กรณีใน iPad2 ที่ใช้3นาที44วินาที ยังไม่มีหลักฐานว่าทดสอบค้างเพียงเพราะ dot reporter ไม่แสดงความคืบหน้าระหว่างรัน
- ปรับเฉพาะ browser job limitเป็น20นาทีและใช้ line reporter เพื่อเผื่อเวลาติดตั้ง dependency และเห็นกรณีที่กำลังรัน; unit limit15นาที, per-test default20วินาที, assertions, strict fan-in, runtime, content signature และ Google flags เดิมไม่เปลี่ยน ผล HEAD ใหม่ run48816331473 ผ่านครบก่อน merge ตามหัวข้อหลักฐานด้านล่าง
- Admin Staging51d56e7 deploy จริง build `ac4920f5-4337-4b9f-8af9-c30849349bce`, Worker version `e73ab464-eab8-454e-9d91-fe2118ed0acd`, traffic100%; public preview51d56e7เป็น signed content3 ตามหัวข้อหลักฐานด้านล่าง
- ชุดทดลอง CPU อยู่ admin PR #2, branch `perf/staging-replay-helper`, commit `a482dd2522384a5549b5987a3b5ab055a8427e3f` ใช้ private SQLite Durable Object เฉพาะ Staging และยังรักษา D1 CAS/session checks เป็นผู้ตัดสินการบันทึก ผ่าน97 local tests และ3 Worker dry-runs รวม independent review แล้ว จากนั้นผ่าน CI48816191052 และรวมเป็น5df88338bbbc723ef289a688f4ac76d71a315028; มีผล deploy/CPUจริงด้านล่าง แต่ยังไม่ใช้เป็นหลักฐานเปิด player battle/leaderboard
- พบ native `Math.atan2` ต่างกันประมาณ2×10⁻¹⁶ระหว่าง Node/workerd ใน checkpoint ตัวอย่าง; exact direct-Worker↔DO parity ไม่ใช่ browser↔server proof และยังไม่ลดความเข้มงวดด้วย tolerance

## Android artifacts ที่ตรวจแล้ว

- APK SHA-256: `f125310db79d681d46ba77f5136101c2e6731ee6fea3fe48f6011a747a954e8a`
- AAB SHA-256: `757332050c39b1300fae52b1ca9327653306f6d49bc4f203392f9d864e375b27`
- App certificate SHA-256: `9D:25:22:1A:B2:C1:2D:DC:14:11:0C:17:34:4C:79:50:09:2B:7C:6E:FC:92:5E:92:51:77:7C:E1:B7:A2:7F:1E`
- Upload certificate SHA-256: `F8:BB:72:54:B5:40:53:48:30:A1:71:A9:A7:F2:12:C4:B1:C3:24:BC:63:41:E0:55:CC:92:E3:5C:72:C6:79:1F`
- APK/AAB และ release manifest บันทึกให้เจ้าของดาวน์โหลดแล้ว กุญแจ/รหัสผ่านไม่อยู่ใน repository, เว็บไซต์, APK/AAB หรือ CI artifacts

## ขอบเขตการเปิดระบบ

Production ยังไม่เปิดรับสมัครทั่วไป ไม่เปิด battle/leaderboard จนกว่าจะมีหลักฐานจริงตาม gate ของโครงการ โหมด Legacy ไม่อัปโหลดเงิน เพชร หรือคะแนนเข้าระบบอันดับออนไลน์ บริการทั้งหมดจำกัดโควตาฟรี ไม่สมัคร Play Console ไม่ซื้อบริการ และไม่ลบข้อมูลหรือบริการเดิม

เมื่อพบ password, 2FA หรือ CAPTCHA ให้เจ้าของดำเนินการใน Browser ตามคำสั่งล่าสุด ไม่รับรหัสลับผ่านแชท

## GitHub OAuth configuration ที่ตั้งค่าจริง

- Production OAuth App: `Zombies vs Towers` (ID `4104835`) ภายใต้บัญชีใหม่
- Public client ID: `Ov23liQbwBCU7zUwjRRU`
- Homepage: <https://zombiesvstowers.thanawutmalirum29.workers.dev/>
- Callback: <https://zombiesvstowers.thanawutmalirum29.workers.dev/api/auth/github/callback>
- Wildcard callback และ device flow ปิด; ไม่ขอ repo/workflow/private email
- Cloudflare ยืนยันรายการ Secret `GITHUB_CLIENT_SECRET` และตัวแปร `GITHUB_CLIENT_ID` แล้ว ไม่มี secret ลง source/APK/client JavaScript
- ยังไม่ deploy auth code และยังไม่ทดสอบ login จริง จึงยังไม่เปิดรับสมัคร

## Cloudflare resources ที่สร้างและตรวจจริง

- Worker staging สร้างด้วย repository เดิม; build `7bb4217b-ce45-4213-9a60-d2b078d2deea`, command `npx wrangler deploy --env staging`, ใช้ build token เดิม `zombiesvstowers-builds`, `NODE_VERSION=24`, preview builds ปิด
- D1 staging: `zombiesvstowers-staging`, UUID `b0caceb4-e339-4d30-909e-d14b95f06278`
- D1 production: `zombiesvstowers-production`, UUID `50458a91-9f86-44b2-90d9-18e97c189013`
- ทั้งสองฐานเลือก Asia Pacific; Dashboard แสดง 0 ตารางหลังสร้าง ยังไม่ migration หรืออ้างว่า Cloud Save ใช้ได้
- D1 Free ที่ Dashboard แสดง: 10 databases, 5M rows read/day, 100k rows written/day, 5GB รวม (ต้องติดตามใช้งานจริง)
- Android checks run `48787814092` และ Game checks `48787813898` ที่ HEAD `082e63a...` ผ่านครบแล้ว

## Staging OAuth ที่ตั้งค่าจริง

- Worker URL: <https://zombiesvstowers-staging.thanawutmalirum29.workers.dev/> (Dashboard ยืนยัน hostname และเปิด Worker URL; ปิด preview URLs)
- OAuth App `Zombies vs Towers Staging`, ID `4104853`, public client ID `Ov23liOscaUVu5APahhF`
- Callback: <https://zombiesvstowers-staging.thanawutmalirum29.workers.dev/api/auth/github/callback>; wildcard/device flow ปิด
- Worker staging เก็บ `GITHUB_CLIENT_SECRET`, `ADMIN_IDENTITIES`, `ALLOWED_IDENTITIES` แบบ Secret จริงแล้ว โดยสิทธิ์เจ้าของใช้ provider `github` + GitHub User ID ถาวร
- กุญแจ RSA4096 สำหรับสำรองฐานข้อมูลสร้างและเก็บส่วนตัวกับเจ้าของแล้ว public PEM SHA-256 `adf436cd070d46d6cbc3e098e90680afe04f2a8cc6e5c732d4ad3d10c791c0c5`; private key ไม่ขึ้น GitHub
- Turnstile/backup Actions settings ตั้งแล้ว; binding อยู่ในโค้ดชุดออนไลน์ซึ่งยังไม่ deploy และยังไม่ migration

- Staging Turnstile Managed widget สร้างจริง จำกัดเพียง hostname ของ staging; pre-clearance ปิด; public sitekey `0x4AAAAAAGqy52HQ90NbSEpS`
- Cloudflare staging ยืนยัน Secret `TURNSTILE_SECRET_KEY` ถูกบันทึกแล้ว ยังไม่ได้ทดสอบ challenge/siteverify จริง

- D1 operations token สร้างโดยจำกัด Account ใหม่ + D1:Edit อายุ 1 ปี ถึง 11 ธันวาคม 2027 และเก็บเฉพาะ `STAGING_CLOUDFLARE_API_TOKEN` ใน GitHub แล้ว
- ระบบตรวจอนุมัติอัตโนมัติปฏิเสธการนำ token เดียวกันไปเก็บใน `PRODUCTION_CLOUDFLARE_API_TOKEN` เพราะต้องแยก credential ระหว่าง staging/production; ไม่มีการเขียน production secret จากขั้นตอนนั้น ตรวจเอกสารแล้วพบขอบเขต D1 ที่ระบุเป็นระดับบัญชี จึงยังคงปิดงาน credential ของ production ไว้ตามรายละเอียดด้านล่าง

## Android PR #2 รวมแล้ว

- HEAD ที่ตรวจสุดท้าย: `082e63a284455992fb4d4253f50f09de56a0d82a`
- Android checks `48787814092`: success ทุกขั้น (SDK, compile, unit/lint, reject missing release keys, unsigned AAB validation)
- Game checks `48787813898`: success ทั้ง 8 jobs รวมทุก desktop/mobile/iPad shard
- PR #2 เปลี่ยนเป็น ready และ merge สำเร็จ: `830ae3e869743385dff92a851de77283b62e0afa`
- ตรวจ live Digital Asset Links หลัง deploy แล้ว: production และ staging ตอบ HTTP 200 พร้อม JSON ของ `com.zombiesvstowers.game` และ app-signing fingerprint เดิม; `/api/config` ทั้งสองยังปิดออนไลน์/battle/leaderboard

- GitHub Actions ตั้ง `STAGING_CLOUDFLARE_ACCOUNT_ID`, `STAGING_CLOUDFLARE_API_TOKEN`, `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` สำเร็จ
- ตั้ง Variables ครบสำหรับ staging/production origins, D1 UUID/names, canonical production guards และ public backup key ทั้งสองชุด (10 variables)
- Production operations credential ยังไม่ตั้ง: เอกสาร Cloudflare ปัจจุบันระบุ D1 token ระดับบัญชี ไม่มีหลักฐานรองรับ scope ราย D1 database; การออก token คนละตัวแยกการเพิกถอนได้แต่ยังเข้าถึง D1 ในบัญชีเดียวกัน การอนุมัติขอบเขต Production จริงยังค้างหลัง auto-review ปฏิเสธการใช้ token ร่วม

## ผลทบทวนก่อนส่งชุด Online Alpha

- ตรวจ source แยกอีกครั้ง: ไม่พบช่องทางเข้าบัญชีข้ามผู้เล่น, commit ด้วย session ที่ถูกเพิกถอน, รับรางวัลซ้ำ หรือ bypass GitHub จากเส้นทางที่ตรวจ; ผลนี้ไม่แทน penetration test หรือ provider test จริง
- แก้การเข้า Online ซ้ำแล้วสะสม reconnect callback: ยกเลิก callback เก่าเมื่อเปลี่ยน session/Logout/ลบบัญชี/เลือก Legacy และไม่ให้ callback เก่ากลับไป resume battle; transport regression 12/12 ผ่าน
- Battle transaction ตรวจ session/player/account revision/battle revision/ownership ณ ตอน commit และปรับ receipt retention ให้คงเพดาน 512 รายการ
- Staging battle verification harness เป็น owner-admin เท่านั้น แยกจากเงินจริง/อันดับ; จำกัดจำนวน run ภายใน SQL INSERT เพื่อกัน concurrent starts หลุดเพดาน
- Worker Cron ที่เตรียมไว้ล้างรายการหมดอายุทุก 15 นาที; แยกจาก GitHub Actions scheduled encrypted backup ของ staging ทุกวัน 10:35 น. ประเทศไทย (จะเริ่มเมื่อ workflow นี้เข้า main) ส่วน production ยังเป็น manual workflow เท่านั้น; migration ทุกครั้งต้อง export/เข้ารหัส/upload สำเร็จก่อน
- ยังไม่มี Android emulator พร้อมใช้และยังไม่ได้เชื่อมต่อ/ทดสอบอุปกรณ์จริง จึงไม่มีหลักฐานติดตั้ง APK, อัปเดตทับ หรือ OAuth ไป-กลับผ่าน TWA บนอุปกรณ์จริง
- Content Manifest เซ็นด้วยกุญแจเดิมสำเร็จ: `online-alpha-content-1`, sequence `1`, digest `1bc658dcda507feae52b3b22fe2de1e61f7aa23855e4d7d87948d6cb1f4eb387`; private key ไม่ถูกส่งไป GitHub/Cloudflare
- Observability ที่เตรียม deploy เปิด `redact_query_string: true` เพื่อไม่เก็บ OAuth code/state ใน query string; ต้องตรวจ marker ที่ไม่ใช่ความลับหลัง deploy ก่อนเริ่ม provider OAuth จริง

## ผลตรวจชุดออนไลน์ก่อนเผยแพร่ branch

- `test:online` ผ่าน 127/127 หลังแก้ generated D1 config ให้เหลือเฉพาะ environment เป้าหมาย; production binding ไม่ติดเข้าไฟล์สำหรับ staging/development
- `test:build` ผ่าน 22/22 รวมการปฏิเสธไฟล์/ลายเซ็นผิด, ดาวน์โหลดต่อ, rollback, ข้อมูลส่วนตัวไม่เข้า cache และป้องกัน private artifacts
- Full-game signed-content/account UI ผ่าน 24/24 บน Chromium desktop/mobile; ใช้ signed packs จริง แต่ provider/API บางกรณีเป็น controlled fixtures จึงไม่ใช่ผล GitHub login จริง
- Admin UI ผ่าน 8/8 บน Chromium desktop/mobile; มีแผงวัด battle สำหรับ staging admin พร้อมเพดาน 10 requests ต่อการกด, หยุดได้, retry ด้วย key เดิม และดาวน์โหลด JSON; ค่า CPU ในหน้ายังคงเป็น `null` จนกว่าจะอ่านหลักฐานจาก Cloudflare
- `npm run build`, `git diff --check`, Wrangler dry-run staging/production ผ่าน; build ตรวจ manifest ของไฟล์ 389 รายการ รวม 39,066,895 bytes
- RNG ของรางวัลจริงใช้ `crypto.getRandomValues` และเก็บผลสุ่มส่วนตัวฝั่ง server; seed สาธารณะใช้เฉพาะ simulation การต่อสู้ ส่วน deterministic reward fixture ใช้เฉพาะ admin harness ที่ไม่ให้เงินจริง/อันดับ
- ปิดการเผยผลสุ่มที่ยังไม่ได้รับผ่าน account export และ interrupted-wave state แล้ว โดยกรองเฉพาะสำเนาที่ส่งออก ไม่แก้ฐานข้อมูลหรือรางวัลที่รับแล้ว; online-server + authoritative battle regressions ผ่าน 49/49 หลังแก้

## Production security configuration ที่เตรียมไว้

- สร้าง Turnstile Managed widget แยก production: sitekey `0x4AAAAAAGq0OkYeT2usaQgW`, จำกัด hostname ของ production เท่านั้น, pre-clearance ปิด
- Production Worker เก็บ `TURNSTILE_SECRET_KEY`, `ADMIN_IDENTITIES`, `ALLOWED_IDENTITIES` แบบ Secret สำเร็จ; owner identity ใช้ `github:294042780`
- ค่าข้างต้นเป็นการเตรียมบริการเท่านั้น ยังไม่เปิด online/registration/battles/leaderboard และยังไม่ migration production

## Staging migration จริงและ branch สำหรับเผยแพร่

- เปิด PR #3: <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/3>, branch `feature/github-online-alpha`, initial HEAD `41f2bf5e806cd96c1ccf6ccca12617873ccaa90f`; Git tree `d14d8f4cdd33748ee70892e919a625476ca2928e` ตรงกับ snapshot ที่ตรวจในเครื่อง
- Cloudflare staging เปลี่ยน source branch เป็น `feature/github-online-alpha` และบันทึกแล้ว; production ยังคง `main`
- Migration run <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48793792399> สำเร็จ: encrypted backup artifact finalize เวลา 20:37:33 ประเทศไทย ก่อนเริ่ม migrations เวลา 20:37:36; `0001`, `0002`, `0003` สำเร็จทั้งหมด
- ตรวจ backup ที่ดาวน์โหลดจริง: ถอดรหัส RSA-OAEP/AES-GCM ด้วยกุญแจเดิมได้, restore ใน SQLite ชั่วคราวแล้ว `integrity_check=ok`, ไม่มี foreign-key violations; dump ก่อน migration แรกมี 0 ตาราง จึงยังไม่ใช่หลักฐานการกู้บัญชีผู้เล่น
- เก็บไฟล์ `zvt-staging-before-migrations-48793792399.zvtbackup` ให้เจ้าของแล้ว; SHA-256 `82d9b5626c66fd1936c1121369b0fd969c955d277c4564d618ebb912b3a276d6`; ไม่อัปโหลด plaintext/private key
- Post-migration restore-check <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48794328100> สำเร็จ; ดาวน์โหลดและถอดรหัส artifact จริงแล้วได้ 19 ตาราง, migrations ครบ 3 รายการ, integrity `ok`, foreign-key violations 0; players/player_state/auth_identities/transactions ยัง 0 ทั้งหมด จึงเป็นหลักฐานกู้ schema ว่าง ไม่ใช่เซฟผู้เล่นที่มีข้อมูล
- เก็บไฟล์ `zvt-staging-after-migrations-48794328100.zvtbackup` แล้ว; SHA-256 `7e50072d7854bfda099ba58042476065ea013e763251a2da273019692f225985`
- เตรียมเปิด `ONLINE_ENABLED=true` เฉพาะ staging หลัง migration สำเร็จ; คง `BETA_ONLY=true`, `REGISTRATION_OPEN=false` และ allowlist/admin เฉพาะเจ้าของ จึงไม่ใช่เปิดรับสมัครทั่วไป และ battle/leaderboard ยังปิด
- Game checks รอบแรก `48793432642`: Unit/build/Cloudflare ผ่าน แต่ desktop/mobile shard 2 พบ content overlay ถูก stylesheet เกมซ่อน จึงแก้ specificity และ selectors ของ fixtures; focused startup/zoom 8/8 และ Chromium SW/IndexedDB 6/6 ผ่านหลังแก้ ต้องรอ CI ของ HEAD ใหม่ก่อนรวม PR
- ตรวจเพิ่มเติมพบ Legacy BFCache ถูก bootstrap สั่ง reload จนทดสอบเสียงหลังกลับเข้าเกมไม่ผ่าน; แก้ให้ Legacy ที่ init เสร็จเก็บ heap/audio ส่วน Online และ startup ที่ยังไม่เสร็จยังกลับผ่าน live gates; focused startup/zoom/audio 10/10 และ SW/IndexedDB 7/7 ผ่าน
- Wrangler export เคยพิมพ์ URL ชั่วคราวสำหรับ SQL ลง private job log ของสองรอบที่ยังไม่มีผู้เล่น; แก้ export subprocess ให้เก็บและทิ้ง stdout/stderr พร้อม generic error เพื่อไม่เก็บ URL นี้ในรอบต่อไป; backup regression 3/3 ผ่าน ไม่ลบประวัติเดิม
- แก้ scheduled backup ให้เลือก `STAGING` credential prefix เมื่อไม่มี workflow inputs ตามเวลาอัตโนมัติ; production ยังคงต้องเลือกโดยผู้ดำเนินการ

## งานแอดมินที่เจ้าของเพิ่ม

- รับคำสั่งย้าย <https://github.com/tanawutmalirum29-ux/zbVStwpre> ไปบัญชีใหม่ พร้อมปรับปรุง/deploy หน้าแอดมินและพรีวิวหลายขนาดจอ
- ตรวจ source main ที่ `c4a08e088840ec4e49f5b599ea05d0c138e2fec4`; งานย้าย/ปรับปรุงกำลังดำเนินต่อ ต้องใช้สิทธิ์เจ้าของและ API ที่มีการตรวจสอบจริงสำหรับคำสั่งเซิร์ฟเวอร์

## Staging runtime ที่ตรวจจากบริการจริงหลัง HEAD 9dd146f

- วันที่ 11 ธันวาคม 2026 เวลา 20:52–20:57 ประเทศไทย: Cloudflare แสดง active version `8c838b5e-fee7-4b0b-ae07-589ac17d8034` traffic 100%, build `cea3db32-f25a-421b-8676-a413cb2f8f2e` สำเร็จจาก commit `9dd146fd58adb4b1c8dd4068b7119fbdd5041899`
- `/api/status` จริงตอบ HTTP 200, environment `staging`, `configured=true`, `onlineEnabled=true`, GitHub พร้อม, Google ไม่พร้อม, registration/battles/leaderboard ยังปิด
- หน้า HTML live SHA-256 `c0f5de21e98f83f8f6b74432d355900c41a2ebfc7217a07b9167f4d24e8738bf` ตรงไฟล์ที่ตรวจ; public manifest bytes SHA-256 `2d5035d3fbdf3712cc0ff870d3abe5b79793eeef28180d52fbc0dc3fdc9bc1dd`, 94,481 bytes (ต่างจาก digest ของ signed manifest payload ตามนิยาม)
- ส่ง marker ที่ไม่ใช่ความลับใน query ของ `/api/status`; ตรวจ event ใน Cloudflare Observability ของ ray `a684f7af39d6a1f7` พบ URL และ message ตัด query ออกทั้งหมด ไม่มี marker/code/state ใน request URL ที่เก็บ
- Event เดียวกันแสดง `$workers.cpuTimeMs=4`, `$workers.wallTimeMs=271`; เป็นค่า status request เพียงครั้งเดียว ไม่ใช่ battle CPU benchmark และไม่ใช่หลักฐานผ่าน battle release gate
- Game checks ของ HEAD นี้คือ run `48795433243`; กำลังตรวจผลครบทุก shard ก่อนรวม PR #3
- เริ่ม GitHub Importer สำหรับ `thanawutmalirum29-creator/zbVStwpre` แบบ Private และเพิ่ม repository นี้ให้ ChatGPT Connector เฉพาะรายการที่เลือก; ต้องตรวจ SHA/ทุก branch หลัง import จบก่อนนับว่าย้ายประวัติครบ

## การตรวจ GitHub จริงและแก้ startup จากบริการจริง

- Turnstile จริงอนุญาตให้ดำเนินการ แล้ว GitHub แสดง `Public data only` สำหรับ OAuth App ของ Staging; เลือกบัญชีเจ้าของและอนุญาตจริงแล้วกลับสู่ `/?auth=github` โดยไม่มี Session Token ใน URL
- ยังไม่นับว่า Cloud Save/หลายอุปกรณ์ผ่าน เพราะหลัง callback พบ Service Worker ยังเปิดไม่ได้
- ตรวจ HTTP จริงพบ Cloudflare Static Assets ตอบ `307` สำหรับ `/index.html` แต่ `/` และ bootstrap assets ตอบ `200`; การ install SW เดิมห้าม redirect จึงล้มเหลว แก้ให้ดึง public root โดยตรงแต่เก็บ cache key `/index.html` เดิม และยังห้าม redirect
- Chromium SW/IndexedDB 7/7 ผ่านหลัง fixture จำลอง canonical redirect ตามบริการจริง รวม offline Legacy, reconnect, integrity rejection, rollback และ Range resume
- iPad run `48795433243` ล้มเหลว 3 กรณีเพราะ service worker ของ WebKit ส่ง `/api/status` ข้าม Playwright route mock ไปยัง local server ที่ปิด Online; แก้ fixture เป็น local HTTP API ต้นทางเดียวกับชุด signed content โดยไม่ข้าม SW หรือข้าม assertion เดิม
- ทั้ง 3 กรณีผ่าน Chromium จริงพร้อมยืนยัน SW คุมหน้าและ status เดินทางถึง fixture มากกว่าหนึ่งครั้ง; ยังต้องรอ iPad/WebKit Actions ของ commit ถัดไป


## หลักฐาน GitHub Login จริงหลังแก้ Workers runtime

- พบสาเหตุจริง: `redirect: error` ของ Workers ถูกปฏิเสธก่อนส่งคำขอเมื่อ compatibility date เป็น `2026-12-01` โดยไม่มี flag; ยืนยันจาก Cloudflare Request docs และ reproducer ใน workerd ซึ่งล้มเหลว 503 ก่อนแก้
- แก้ token/profile fetch เป็น `redirect: manual` และปฏิเสธทุก non-2xx เดิมก่อนอ่านข้อมูล; ทดสอบ 301/302/303/307/308 ทั้งสอง endpoint แล้วไม่มีการติดตาม Location หรือส่ง credential ต่อ; GitHub tests ผ่าน 17/17
- เผยแพร่ commit `74595c9f878d4463fbe3a6219b0ab45526cead58`, tree `a62d3b7ccdcef7337ea40805ac8e0583e95e4029`; Cloudflare Staging build `0f5ad010-1ab5-40b4-a6ca-1351fed38813` Ready, active version prefix `6c2ac784` traffic 100% เวลา 21:15 ประเทศไทย
- ทดสอบผ่าน Browser ด้วย Turnstile จริง + GitHub OAuth บัญชีเจ้าของจริง; callback กลับ `/?auth=github` แล้วเกมแสดงเชื่อมบัญชีออนไลน์ และแสดงบัญชี GitHub Player ID `3d1b547d-2c72-4983-ae15-e24015d9a3ce`
- ใช้หน้าโปรไฟล์จริงบันทึกชื่อ `วุฒิ`; หน้าเกมแสดงค่าที่บันทึกแล้ว ทรัพยากรเริ่มต้น 100 เหรียญ/3 เพชร; ยังไม่อ้างว่าผ่านหลายอุปกรณ์หรือ Android TWA
- สร้าง OAuth App และ Turnstile แยก admin-staging/admin-production แล้ว; widget เป็น Managed จำกัด hostname ตรงรายการเดียว, pre-clearance ปิด; ยังไม่เปิด control Worker จน migration/auth/security checks ผ่าน
- คำสั่งล่าสุดกำหนดให้ admin UI/API/session/authorization ทั้งหมดอยู่ใน `zbVStwpre`; กำลังย้าย implementation ออกจากเกม รวมถึงยกเลิกแนวทาง ADMIN_UI proxy ที่เคยเตรียมไว้


## การแยกแอดมินไป zbVStwpre — สถานะหลัง migration Staging 11 ธันวาคม 2026

ส่วนนี้เป็นสถานะล่าสุดและแทนคำแนะนำเดิมเรื่องแอดมินที่ฝังในเกม; รายการก่อนหน้าเก็บไว้เป็นประวัติการดำเนินงาน

### โค้ดและ repository

- ย้ายประวัติ `tanawutmalirum29-ux/zbVStwpre` ไป `thanawutmalirum29-creator/zbVStwpre` แบบ Private แล้ว: main เดิม `c4a08e088840ec4e49f5b599ea05d0c138e2fec4`, tree `66c5116d8776d0b77c1d22c4974459091cfa7b3b`, 44 ไฟล์ และทั้ง 9 branch heads ตรงต้นฉบับ; ไม่แก้หรือลบ repository เดิม
- PR แอดมิน <https://github.com/thanawutmalirum29-creator/zbVStwpre/pull/1> merge แล้วที่ commit prefix `472a2f`; โค้ดแยกชุดแรก `9c4486d3867d54409d64dfbe6302bb57b760e0e7` และชุดแก้ assertion รอ navigation ของ iPad/เก็บ restore-check JSON แบบเจาะจงคือ `3ad954f78d0689475b4275229408888576da7c9d`
- แยก admin UI/API/OAuth/session/owner authorization/operations และ workflow สำรองข้อมูลออกจาก game source แล้ว; ไม่มี `/admin`, `/api/admin`, proxy, `ADMIN_UI` binding หรือ admin role response ใน player runtime ชุดใหม่
- Control Workers ใช้ OAuth Apps, Turnstile widgets และ `__Host-zvt_admin_session` ของตัวเอง; ใช้ `OWNER_IDENTITIES=github:<numeric id>` เท่านั้น สิทธิ์ผู้เล่นไม่ให้สิทธิ์แอดมิน
- Public preview Worker มี ASSETS อย่างเดียว ไม่มี D1/session/secrets ของแอดมิน พรีวิวเกมใน sandbox และใช้เซฟชั่วคราว
- ทดสอบ local admin Node 91/91, console/login Chromium desktop/mobile 24/24, game online 121/121 และ focused auth/static 62/62 ผ่าน; รอบ CI แอดมินแรกผ่าน WebKit 7 ขนาดจอ แต่ assertion ตอนเปลี่ยนหน้า login ล้มเหลว 1 รายการ จึงแก้ที่การรอ navigation โดยไม่แก้ runtime
- ผล GitHub Actions จริงของแอดมินที่ `3ad954...` รอบ <https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48804659751> และ <https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48804646380> ผ่านแล้ว: Node 91 รายการ, browser 36 รายการรวม iPad และชุดตรวจ 158 samples; นี่เป็นผล CI ของแอดมิน ไม่ใช่หลักฐานเข้าสู่ระบบ OAuth จริง
- แก้ Game CI ที่กดปิด inspector ระหว่าง animation: commit `94eabf52166eca3296c32e0ad6e69fe607fa138d` เปลี่ยนเฉพาะ `tests/lobby.spec.js` +8 บรรทัด; ตรวจ popup hidden และ appShell เลิก inert หลังคลิกจริง; ไม่มี force click/skip/เปลี่ยนเกม
- Game Actions ของ `94eabf...` รอบ `48804031216` ยังมี iPad 1/2 ล้มเหลว 3 รายการใน `online-account.spec.js` ที่รอปุ่ม Deploy หลังดาวน์โหลด content; ชุดนี้ผ่าน 64 และล้มเหลว 3 รายการ ส่วนปัญหา lobby เดิมไม่เกิดในรอบนี้ จึงยังไม่นับ CI เกมทั้งหมดว่าผ่าน

### Control Workers ที่ deploy จริงแล้ว

- Staging `zombiesvstowers-admin-staging` deploy สำเร็จจริง version `1f455839-d15b-4a4f-884b-3492abf9e3c3`
- Preview `zombiesvstowers-preview` deploy สำเร็จจริง version `9c5be58d-d93c-48d4-9b91-0d2e975459ad`
- Production `zombiesvstowers-admin` deploy สำเร็จจริง version `d44c5c7e-c8f1-446a-a600-025be7825857`; Production D1 ยังว่างและ `CONTROL_ENABLED=false`
- ตรวจหน้า <https://zombiesvstowers-preview.thanawutmalirum29.workers.dev/> จริงแล้วแสดงคู่มือ 35 towers/14 enemies และยืนยัน signed content 1 digest prefix `1bc658dc`; เป็นหลักฐาน deploy public preview แยกต่างหาก ไม่ใช่การเปิด control หรือการเปิด battle ออนไลน์
- ตรวจใน Cloudflare แล้วว่า runtime secrets ทั้ง `GITHUB_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY` และ `OWNER_IDENTITIES` ของ Staging และ Production เป็น encrypted ครบ environment ละ 3 รายการ; ไม่ใส่ค่าลับใน source/รายงาน
- เผยแพร่การแก้เฉพาะ `env.staging.vars.CONTROL_ENABLED` จาก `false` เป็น `true` ที่ commit `2d694f586229b0fd856da22c01335409a12e4dd7`, tree `73b4109b363688b17f87c9055ecb8922662d0c01`; Cloudflare build `89aad1fa-d0f0-4255-af59-f4fd2676ae25` แสดง Ready จริงและใช้ version prefix `cb70ae0c` แล้ว
- ตรวจ `/api/config` ของ control Staging จริงได้ `configured=true` และ `controlEnabled=true`; Production คง `CONTROL_ENABLED=false`
- ส่ง harmless query marker และตรวจ Cloudflare log จริงของ ray `a68556867c27a600`: request URL และ message ตัด query ออก; `invocation_logs=true` และ `redact_query_string=true` คงใช้งานอยู่ Event `/api/config` นี้แสดง CPU `1 ms`/wall `2 ms` เป็นคำขอ config ครั้งเดียว ไม่ใช่ battle benchmark หรือหลักฐานผ่าน battle release gate
- ทดสอบ admin OAuth จริงผ่าน Browser: Turnstile สำเร็จอัตโนมัติ, GitHub แสดง `Public data only`, หลังอนุญาตบัญชีเจ้าของกลับเข้า owner console สำเร็จ หน้า overview อ่านข้อมูลจริงแสดง DAU `1` และ transactions `4`; นับว่าการเข้าสู่ระบบแอดมินจริงและอ่าน dashboard ผ่านแล้ว แต่ยังไม่อ้างว่าคำสั่งแก้ settings/events หรือการกู้ session ทุกกรณีผ่าน

### สำรองข้อมูลผู้เล่นจริงและ migration

- Existing game workflow <https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48803938783> สำรอง Staging และ restore-check สำเร็จ ก่อนถอด workflow นี้ออกจากเกม; credential เดิมยังอยู่ใน repository/เป้าหมาย Staging เดิม ไม่มีการคัดลอกหรือเปลี่ยนเป็น Production
- Artifact `16534470220` เก็บ encrypted dump `zvt-staging-populated-before-admin-48803938783.zvtbackup` 22,168 bytes, SHA-256 `e827a33d195ce4339827fb91fc740921a3704fd898e1ad10af4b306de336233e`; เก็บไฟล์และรายงานกู้คืนให้เจ้าของแล้ว
- ถอดรหัสด้วย backup key เดิมและกู้เข้า SQLite ชั่วคราวจริง: integrity `ok`, foreign-key violations `0`, players `1`, auth_identities `1`, player_state `1`, transactions `4`; Player ID เจ้าของเดิมคงอยู่ นี่เป็นหลักฐานกู้ฐานข้อมูลที่มีผู้เล่นจริง ไม่ใช่ schema ว่าง
- ใน Cloudflare Dashboard เลือกฐานข้อมูล `zombiesvstowers-staging` UUID `b0caceb4-e339-4d30-909e-d14b95f06278` ตรงตัว ตรวจ ledger เดิม 0001–0003 และไม่มี schema ใหม่ก่อนเริ่ม
- เก็บ Time Travel bookmark ก่อนเริ่ม `0000000e-00000002-0000513e-23a5e18a432a7a44bd2a0188feb7efa4` เป็นจุดอ้างอิงเพิ่มเติม; ไม่ได้สั่ง restore
- ใช้ Console เพิ่ม schema ตาม `0004_announcement_events.sql`, `0005_control_auth.sql`, `0006_control_operations.sql` ตามลำดับ ตรวจ SQL ของ table/index/trigger ครบก่อนบันทึกชื่อ migration ลง ledger; ไม่อ้างว่า Console มี atomic wrapper ของ Wrangler
- หลังเสร็จ ledger ครบ 0001–0006; players `1`, player_state `1`, Player ID เดิมคงอยู่, admin_actors/events/verification runs ยัง `0`; `PRAGMA quick_check` ได้ `ok` และ `PRAGMA foreign_key_check` ไม่คืนรายการผิดพลาด
- คำสั่ง table-valued `pragma_integrity_check` ถูก D1 ปฏิเสธ `SQLITE_AUTH`; ใช้ `PRAGMA quick_check` ที่รองรับและตรวจสำเร็จ ไม่ปิดการป้องกันของ D1
- Production ยังไม่ migration และ control ยังไม่เปิด
- Post-migration backup/restore-check รอบ `48805280920` สำเร็จจริงหลังเพิ่ม schema; encrypted backup SHA-256 `bbb7ea77c99f51c7e55cb08db8ae85899c2b903b9646b1a2781059d619c2aab1`
- ถอดรหัสและตรวจฐานข้อมูลสำรองจริงแล้ว normalized schema objects ตรงครบ 62 รายการ รวมของใหม่ 20 รายการ, ledger 0001–0006 ครบ, integrity `ok`, foreign-key violations `0`; owner player และ saved state ตรงกับสำรองก่อน migration ทุกไบต์ ไม่มีหลักฐานเปลี่ยนแปลงข้อมูลผู้เล่นจาก migration นี้
- เก็บ encrypted backup ถาวร receipt `libfile_2544fcff04d081919bda23d6185c70be` และ aggregate verification report receipt `libfile_8d05a08778bc8191822a7fb7909a516b`; ไม่อัปโหลด SQL ที่ถอดรหัสแล้ว

### งานจริงที่ยังรอ

- ตัวเกม Staging เคยผ่าน GitHub Login จริง, บันทึกชื่อ และ Logout จริงแล้ว; การเข้าใหม่ติด Turnstile checkbox ที่ต้องให้เจ้าของทำตามคำสั่ง จึงยังไม่มีหลักฐาน re-login/หลายเบราว์เซอร์/หลายอุปกรณ์
- Control Staging รุ่นเปิดใช้งาน, admin OAuth login และการอ่าน dashboard ผ่านบริการจริงแล้วตามหลักฐานข้างต้น; ยังไม่มีหลักฐานแก้ settings/events ผ่าน control จริงหรือทดสอบครบทุก session lifecycle ไม่ใช้ fixture หรือผล CI มานับแทนผลจริง
- ตรวจ staging verification harness ผ่าน owner console จริงแล้วในขอบเขตนี้: starter 60 ticks ถึง step 1 และ mixed seed 1010 ครั้งละ 120 ticks ถึง step 11 รวม 1,320 ticks; actual Cloudflare requests 14 POST + 1 metadata GET สำเร็จ 15/15 ไม่มี error ในรอบที่ตรวจ ไม่ใช่หลักฐานผ่านทุก scenario หรือระบบ battle ของผู้เล่นครบวงจร
- Cloudflare invocation ของ POST ที่ตรวจใช้ CPU `12–42 ms` และ wall `1,193–1,608 ms`; ค่า wall ที่ harness วัดภายใน `714–1,120 ms` เป็นคนละขอบเขตกัน ผลนี้ยัง **ไม่ผ่านเกณฑ์ CPU 10 ms** ที่ใช้ตัดสินความพร้อมสำหรับ Workers Free จึงคง battles/leaderboard ปิด ดูรายละเอียดและหลักฐานแยกขอบเขตใน [BATTLE_VERIFICATION_TH.md](docs/BATTLE_VERIFICATION_TH.md); ไม่ใช้ CPU ของ `/api/config` แทนผล battle
- การสร้างโทเคนใหม่ให้ admin Actions ถูก auto-review ปฏิเสธเพราะ D1 Write ครอบคลุมทั้งบัญชี มีอายุหนึ่งปีและไม่จำกัด IP; โทเคนไม่ถูกสร้าง ไม่เปลี่ยนวิธีเพื่อข้ามข้อปฏิเสธ จึงยังไม่เปิด scheduled backup จาก repository แอดมิน
- ตั้ง admin Actions Variables 10 รายการและ Account ID Secrets แยก staging/production แล้ว แต่ยังไม่มี API token Secrets ทั้งสองรายการ
- Content 2 (`online-alpha-content-2`, sequence 2) เซ็นด้วย key เดิมแล้วใน source แต่ยังไม่เผยแพร่; admin preview pin ยัง content 1 การเปลี่ยนรุ่นหลังรวมหน้า login และแก้ storage ต้องผ่านการ review/เซ็นใหม่ก่อน และยังไม่มีหลักฐานว่า content รุ่นถัดไปพร้อม
- ผู้ใช้ส่ง ZIP หน้า login เพิ่มเติมแล้ว กำลังรวมกับระบบจริงพร้อมแก้ปัญหา storage/iPad; หยุดสร้าง final publication manifest ของเกมไว้จนได้รับ handoff และตรวจชุดเนื้อหาที่เซ็นแล้วครบ ไม่เขียนทับงาน extraction/events/การแก้ auth/SW เดิม
- Production CONTROL, BATTLES_ENABLED, LEADERBOARD_ENABLED และการสมัครทั่วไปยังปิด; Staging control เปิดและเข้าสู่ระบบจริงผ่านแล้วตามหลักฐานที่ระบุ ไม่มีการเปิดบริการเสียเงิน
- Package ID และ Android app/upload signing keys เดิมทั้งหมดคงเดิม; ยังไม่มีหลักฐานติดตั้ง/อัปเดต APK หรือ OAuth TWA บนอุปกรณ์ Android จริง


## รวม ZIP Login Outpost และแก้การโหลดบน iPad — ชุดเตรียมเผยแพร่

- ตรวจปลายทางทั้งสองบัญชีจริง: `tanawutmalirum29-ux/ZombiesVsTowers` main คือ `1ffc7b4df1f1fa9230c8507eb1344341d33de38c`; งานที่สานต่ออยู่ `thanawutmalirum29-creator/ZombiesVsTowers`, branch `feature/github-online-alpha`, PR #3 และ HEAD ก่อนเผยแพร่ `94eabf52166eca3296c32e0ad6e69fe607fa138d`
- ZIP `ZombiesVsTowers-login-handoff.zip` มี `ACCOUNT_LOGIN_HANDOFF_TH.md` และ `login-outpost.patch`; ทดสอบใช้แพตช์บน worktree แยกที่ตรงฐานเดิมก่อน จากนั้นรวมเฉพาะ UI/Google flow/transport cancellation ที่เกี่ยวข้อง ไม่ใช้แพตช์เก่าทับงานแอดมินที่แยกออก, events, GitHub redirect fix หรือ Service Worker ล่าสุด
- UI ใหม่ยังเปิดจาก **โปรไฟล์ → บัญชีผู้เล่น**; Legacy เปิดเซฟได้ทันที; เซสชันที่ใช้ได้กลับออนไลน์โดยไม่โหลด Google/Turnstile; Google ที่ตั้งค่าแล้วเลือกบัญชีก่อน Turnstile `interaction-only`; server verification, nonce/CSRF, GitHub PKCE/state และ session cookie เดิมยังอยู่
- ป้องกัน callback/คำตอบที่มาหลังยกเลิกไม่ให้เปลี่ยนโหมดหรือเริ่มขั้นตอนต่อไป; แก้ปุ่ม async ให้เก็บ DOM control ก่อน `await` แล้วคืนสถานะได้ทั้งสำเร็จและผิดพลาด
- ตรวจด้วย WebKit จริงพบ IndexedDB ใน ephemeral context ไม่รับ Blob ของ partial checkpoint (`UnknownError`); เปลี่ยนการเก็บชั่วคราวเป็น ArrayBuffer และอ่าน Blob รุ่นเก่าได้ รอ `transaction.onabort` เพื่อเก็บ error ต้นเหตุ ไม่มีการข้าม SHA-256/ลายเซ็น/atomic activation
- เพิ่มรัน content browser suite ใน CI ทั้ง Chromium และ WebKit; reconnect test รอการเชื่อมต่อที่ใช้ได้จริงเมื่อ online event มาก่อน network พร้อม โดยไม่ลด health/account/battle ordering assertions
- ลงนาม `online-alpha-content-3`, sequence `3`, ES256 key ID `zvt-content-p256-c25e23d4c7c4c134` ด้วย key เดิม: signed payload digest `b702f625f403c524b8053215990c8cce5c00b4cda2cda117017d6f94b33cea0a`; manifest file SHA-256 `727d98f922354f0254daaa0808376220cc540d38d5b8b55f3fc16dd9dbf8fb1c`, 95,607 bytes; inventory 394 files / 39,288,398 bytes
- Content 2 เป็นรุ่นที่เซ็นเฉพาะ local และไม่เคย publish; รุ่น 3 ใช้ลำดับเพิ่มขึ้น ไม่ย้อน sequence หรือสร้างกุญแจใหม่
- `npm test` exit 0; online unit/D1 tests 129/129 และ build/content release tests 26/26; Wrangler dry-run Staging/Production ผ่านและยืนยัน Google ว่าง, battle/leaderboard/registration ปิดเหมือนเดิม
- Browser component ก่อนเซ็นผ่าน 48/48, transport 20/20, profile geometry 3/3, ปุ่ม export หลังตอบ HTTP success/503 อีก 3/3; ตัวเลขนี้ไม่ใช่ provider login จริง และไม่แทนผล full signed-game รอบสุดท้ายซึ่งกำลังตรวจ
- Admin commit `2d694f586229b0fd856da22c01335409a12e4dd7` ผ่าน Actions [48807801230](https://github.com/thanawutmalirum29-creator/zbVStwpre/actions/runs/48807801230) แล้ว; CONTROL เปิดเฉพาะ Staging
- เก็บหลักฐาน harness จริงแบบ byte-for-byte SHA-256 `0a595c8d1e16ba973f8dc79fb815b53a9a13d64bf56ea2d90e62b3c6decf27ed`; POST CPU median 18.50 ms, ช่วง 12–42 ms; harness D1 รวม 126 reads/36 writes โดยไม่รวม middleware/auth ก่อนเข้า route และไม่ใช่ธุรกรรมจ่ายรางวัลผู้เล่น ดูขอบเขตและเหตุผลที่ยังปิด gates ใน [BATTLE_VERIFICATION_TH.md](docs/BATTLE_VERIFICATION_TH.md)


### ตรวจ admin settings/events และ session จริงเพิ่มเติม

- วันที่ 11 ธันวาคม 2026 เวลา 22:11–22:12 ประเทศไทย ใช้ owner session จริงบน `zombiesvstowers-admin-staging` เปลี่ยนค่า database `registrationOpen` จาก true เป็น false ผ่านหน้าตรวจยืนยัน; revision 0 → 1, audit ID `6ac9252a-cad2-48a5-be5c-bf1acb1b534c` ค่า environment master switch เดิมยัง false อยู่ การเปลี่ยนนี้ทำให้ทั้งสองชั้นปิดรับบัญชีใหม่
- สร้างร่าง `ทดสอบระบบประกาศบน Staging`, event ID `26a61f3f-d21e-4bc2-b937-a1fa3a5d8142`, revision 1; เริ่ม 12 ธันวาคม 2026 09:00 และสิ้นสุด 10:00 ประเทศไทย; audit ID `2b14b9aa-f49d-49da-8f2c-617482c6f5fa`
- หน้า audit จริงแสดงทั้ง settings และ event_create โดย actor เดียวกัน; ร่างยังไม่ได้เผยแพร่ ไม่ให้เงิน/รางวัลและไม่แก้ข้อมูลผู้เล่น
- Reload หน้า admin แล้วกลับเข้า Owner console โดยไม่เข้าสู่ GitHub หรือทำ Turnstile ใหม่ และอ่านร่างเดิมจาก server ได้; เป็นหลักฐาน session reuse ใน Browser เดิมของ admin เท่านั้น ไม่ใช่หลักฐาน session ผู้เล่นหรือหลายอุปกรณ์


### ผลตรวจสุดท้ายก่อนเผยแพร่ content 3

- ชุด `online-account.spec.js` + `lobby.spec.js` รวม 117 กรณีบน desktop/mobile/iPad: รอบเต็มผ่าน 113 กรณี พบ logout 3 กรณีรอเพียง 5 วินาทีระหว่างตรวจ cached content และ iPad One Tower 1 กรณีใช้เวลารวมเกิน 20 วินาทีก่อนถึง assertion สุดท้าย
- อ่าน trace แล้วไม่พบ account/provider error หรือ gameplay assertion ผิด; logout diagnostic จบเองด้วย runtime เดิมใน 2,925 ms เมื่อรันแยก เทียบรอบที่โหลดเครื่องซึ่ง cached-install status ใช้แล้วประมาณ 4.5 วินาที
- แก้เฉพาะการรอใน logout test ให้รอหน้าบัญชีหลัง verified startup ด้วยขอบเขต 30 วินาทีเหมือน startup แรก และเพิ่ม assertion ว่า SW ควบคุมหน้า, content gate ปิด, deploy ยัง disabled, session เป็น null, มี unauthenticated session response, ไม่โหลด Google/Turnstile และ Legacy bytes ไม่เปลี่ยน
- รันทวน logout และ One Tower ทั้งสามโครงการด้วย 1 worker ผ่าน 6/6 โดย One Tower คง timeout และ assertion เดิมทั้งหมด; ไม่แก้ gameplay หรือหลบการตรวจลายเซ็นเพื่อทำให้ผ่าน
- รวมหลักฐานสองรอบครอบคลุมครบ 117 กรณีแล้ว รวม Speedrun บน iPad; GitHub Actions ของ commit ใหม่ยังต้องรอหลังเผยแพร่ ไม่อ้างว่ารอบเต็มแรกผ่านทั้งหมด
- ตรวจภาพจริง desktop 1366×850/mobile 390×844 ทั้งออนไลน์ปิดและ GitHub-only fixture ครบ 4 ภาพ: ไม่ล้นจอ, ปุ่มอยู่ในจอ, เปิดจากโปรไฟล์ได้, Legacy เข้าได้ทันที, focus กลับปุ่มเดิม และไม่มี provider SDK/page error
- Independent review ตรวจ player/admin separation ผ่าน: 394 signed files และ 408 built static source files ไม่มี admin/control/backup/private path; retired admin routes ตอบ 404 ก่อน auth/DB/assets; GitHub executable verifier และ canonical SW fix ตรง HEAD 94 เดิม; package/certificates/trust pin/migrations 0001–0003 ไม่เปลี่ยน


## เผยแพร่ Login Outpost และ content 3 บน Staging จริงแล้ว

- Repository `thanawutmalirum29-creator/ZombiesVsTowers`, branch `feature/github-online-alpha`, [PR #3](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/3)
- Commit [87fbfb9c8c5370f69f47bd601e904ae626895506](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/commit/87fbfb9c8c5370f69f47bd601e904ae626895506), tree `aa3b50ffe089fc98082a8d1149d929314239b956`, parent94; เขียนด้วย expected-head lease และตรวจ Git tree ที่สร้างตรง local review ไม่มี force push
- Game Actions [48811972918](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48811972918) เริ่มตรวจจาก commit นี้; ยังรอผลครบทุก job ก่อน merge main
- Cloudflare Staging build `0edc8aed-5d89-453a-9927-a343d2ab5607` Ready46s เชื่อม commit87จริง; active version `2aa8ba2d-64f2-41d1-ab3d-9d8d5f049ea8` traffic100%
- `/api/status` จริงแสดง `contentVersion=online-alpha-content-3`, API/ruleset ตรง, online/configured true, GitHub true/Google false, registration/battle/leaderboard false
- เปิดหน้าเกมจริงใน Browser เดิม: ใช้ไฟล์เดิม385/394 ดาวน์โหลดเฉพาะ9ไฟล์รวม285,767bytes (UI279.1KB) จากทั้งหมด37.5MB; ลงนาม/ตรวจเนื้อหาเสร็จแล้วเปิดบัญชีเดิมชื่อ `วุฒิ` GitHub Player ID `3d1b547d-2c72-4983-ae15-e24015d9a3ce`, เหรียญ100/เพชร3
- Reload อีกครั้งแล้วกลับเข้าเกมออนไลน์และเปิดโปรไฟล์/บัญชีได้เอง โดยไม่แสดง Google, GitHub consent หรือ Turnstile ใหม่; Player ID และชื่อเดิมตรงกัน เป็นผล session reuse จริงบน Browser เดิม ไม่ใช่ mock และไม่ใช่หลักฐานหลายอุปกรณ์
- Google ยังไม่ได้ตั้งค่าใน Staging/Production จึงไม่มีการทดสอบเข้าสู่ระบบ Google จริง และไม่ได้เปิด Google จากการรวมแพตช์นี้


### Admin preview pin และการตรวจเส้นทางเกมหลัง deploy

- เผยแพร่ admin main commit [51d56e7ecba20b643142ea3b5dff357cf82da0de](https://github.com/thanawutmalirum29-creator/zbVStwpre/commit/51d56e7ecba20b643142ea3b5dff357cf82da0de), tree `fdd60914f9bc0848dbf0139ec1cdc638966d7e21`, parent2d เปลี่ยนเฉพาะ `game-source.json` และ README เพื่อ pin content3/source87
- ก่อนเผยแพร่ ตรวจ HTTPS manifest/signature/payload/shell/status จริง และ build ดาวน์โหลดตรวจ hash/ขนาดครบ394ไฟล์; focused tests57/57, guide browser รวม3challenge modesและsave isolation, artwork158samples/8sizes และ Worker dry-run ทั้ง3ชุดผ่าน; generated artifacts ไม่ commit
- Cloudflare preview build `e1e88030-24d9-4901-8622-cede1ad3da30` Ready51s แล้ว; active version `b0fc0ab4-43d0-4377-90b5-98cb9e22a696` traffic100% เชื่อม commit51จริง และหน้า preview live แสดง signed digest `b702f625` หลัง reload
- Browser จริงเปิด `/admin` และ `/api/admin` บน game Staging รุ่น87แล้วตอบ JSON `NOT_FOUND`; ไม่มีหน้าแอดมินหรือหน้าเข้าสู่ระบบแอดมินในเกม ขณะ owner console แยกยังใช้งานได้
- การอ่าน retired paths ด้วย Python ที่ไม่ได้ใช้ Browser session ตอบ HTTP403 โดยยังไม่ได้ยืนยันสาเหตุ จึงไม่ใช้ผลนั้นอ้างว่า application ตอบ404; ใช้ Browserจริงและ local/CI route assertions แยกกัน


## ผลรวม Login Outpost และ Production ที่ตรวจจริงหลัง merge

- PR #3: https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/pull/3 รวมสำเร็จ commit `09dadf49396906dbdcee208e664a61e9073f8e79`
- Run `48816331473` ของ HEAD a4 ผ่านครบ8jobs: game155 +online129 +build/content26 =310 Node tests; E2E desktop54+54, mobile54+54, iPad72+35 =323กรณี; signed-content Chromium8/8 และ WebKit8/8 แยกอีก16กรณี ทั้งหมดเป็นผล CI จริง ไม่ใช่ provider login จริงจาก fixtures
- Cloudflare Production build `6dee7901-df24-476f-a05b-984236421b64` Ready47วินาที, traffic100%, version `6ad91bd8-52e0-4ae8-82e5-36e6ccfde06c` เชื่อม commit09dadf4
- เปิดเว็บหลักจริงผ่าน Profile→บัญชีผู้เล่น พบ Login Outpost ใหม่; กดเล่นเซฟในเครื่องกลับฐานสำเร็จโดยไม่ผ่าน Google/Turnstile เซฟเดิมยังแสดง459เหรียญ7เพชร/ด่านสูงสุด10/กำจัด46/ป้อม3 ตัวเลขนี้เป็น Legacy เท่านั้น ไม่มีการนำเข้าเศรษฐกิจออนไลน์
- Production `/api/status` รายงาน content3 และ API online-alpha-1 โดย online/registration/battles/leaderboard=false; Google clientยังว่างและผู้ให้บริการออนไลน์ซ่อนตาม environment
- Production `/admin` และ `/api/admin` ตอบ NOT_FOUND JSON ทั้งคู่; private owner UI/API อยู่บริการ zbVStwpre แยกต่างหาก
- Production D1 ยัง0ตารางและ onlineยังปิด; ไม่อ้างว่าเล่นออนไลน์หรือ Googleจริงพร้อมจากผลเข้า Legacy

## Private DO replay: deploy และผลวัดจริง

- Admin PR #2 ผ่าน CI `48816191052` แล้วรวม main `5df88338bbbc723ef289a688f4ac76d71a315028`;97Node,36console/login,158layout/detail,7viewports×2engines และ3dry-runs ผ่าน
- Staging build `a13cafae-8a75-47fe-8a7f-3a6cb8f75efa` สำเร็จ; Worker version `5ab08ef6-4311-4ad7-b53f-13e504b82922` พร้อม private BattleReplayHelper/SQLite binding ใช้กุญแจ/สิทธิ์เดิม ไม่มี paid CPU setting
- ใช้ owner sessionจริงผ่าน UI: starter run `dd02149c-ff7b-4b36-bb6c-d9351ce09198` start+60ticks; mixed1010 `ac224249-3508-4880-9134-e6d7aa516ccb` start+11×120 ถึง1320ticks; terminal starter `92eb6a8c-46cc-4b54-a245-56599bc1a6f4` start+6×120 จบclearที่710ticks รวม21POSTสำเร็จ backenddurable-object ทั้งหมด ไม่มี live successful-receipt retry เพราะ UI ไม่เปิดปุ่มนั้นหลังsuccess; กรณีดังกล่าวมีหลักฐาน local เท่านั้น
- Exportจริง61,592bytes SHA256 `9840ed7c3a9ee504dfca454b040c20ca4ade857bf9a8b9b2737c2ebfc32b216d` เวลา15:49:17.677Z; actual request series15:47:31.218Z–15:49:06.275Z
- Cloudflare invocation table ช่วง15:47–15:50Z: front22success(21POST+1metadataGET), helper21success, errors0ทั้งคู่; helper event ยืนยัน executionModel=durableObject, entrypoint=BattleReplayHelper และ versionตรง
- Front POST21: CPU5–21ms/P50=9/P95=13; ชุดเปรียบเทียบ14คำขอ CPU8–21ms/P50=9/P95=15.8 เทียบเดิม12–42/P50=18.5 แต่ยังมี5/14เกินเป้าหมาย10ms จึง **ยังไม่ผ่าน gate**; terminal7คำขอ CPU5–9ms/P50=6
- Helper CPU21คำขอ11–30ms/P50=19 เป็นงบของ Durable Objectแยกจาก front ไม่เอาเกณฑ์10msไปตัดสินhelper; front wall1453–1962ms/P50=1532 ไม่ใช่CPU
- Harness route D1รวม266reads/74writes; comparison14=175/50 เทียบเดิม126/36; terminal7=91/24 ไม่รวม auth/settings middleware และไม่ใช่ต้นทุน player reward transaction
- Refresh dashboardหลังจบยัง4commands/0verifiedwaves/เงินเข้าออก0/เพชรเข้าออก0; fixture ไม่เพิ่ม rewardผู้เล่น ตัวเลขCPUมาจากตารางDashboardที่อ่านจริง ไม่ใช่TelemetryAPI export และไม่อ้างว่าจับคู่ request IDs ทุกคำขอแล้ว
- ข้อมูลสรุป14ชุดแรกและขนาดcheckpointตรงbaselineทุกค่า แต่ browser/servermath parity, rendered-player transport, atomicplayer reward, reconnect และงบจริงทั้งหมดของplayerยังเป็นgateแยก; BATTLES_ENABLED/LEADERBOARD_ENABLEDคงfalse


## เก็บค่ากำหนดผู้ดูแลที่ค้างในเกม — 11 ธันวาคม 2026 23:00–23:02 น.

- ตรวจ source main09dadf4 แล้ว `ADMIN_IDENTITIES` ไม่มี runtime consumer ในเกม จึงถอดเฉพาะ binding ชื่อนี้จาก game Production และ Staging ผ่าน Cloudflare Dashboard; ไม่เปลี่ยน OAuth credentials, `ALLOWED_IDENTITIES`, Turnstile หรือ player session
- Production cleanup version `a3e5ef00-b720-4968-9f24-79446c60e6d8`, Ready/traffic100% เวลา16:00:49Z; ต่อจาก runtime deployment6ad91bd8 โดยไม่เปลี่ยน content3
- Staging cleanup version `fef0478d-e431-465c-a04b-d13b8aa45dbe`, Ready/traffic100% เวลา16:01:27Z; runtime table ไม่มี `ADMIN_IDENTITIES` แล้วทั้งสอง environment
- Reload Staging จริงหลัง cleanup ผ่านการตรวจ signed content3 และเข้าออนไลน์โดยไม่มี provider/Turnstile ซ้ำ: ชื่อวุฒิ, Player ID `3d1b547d-2c72-4983-ae15-e24015d9a3ce`,100เหรียญ/3เพชร; Profile→บัญชีออนไลน์ยืนยัน GitHub identity เดิม
- Cron ที่เหลือในเกมเป็น bounded player-data retention (`server/index.js` → `Repository.purgeExpired`) ไม่ใช่ owner backup/control; immutable migrations/role columns เก่าเก็บไว้และไม่มีการให้สิทธิ์จากคอลัมน์เหล่านั้น
- Admin main5df หลัง merge ผ่าน CI `48817014903`; Game main09 หลัง merge กำลังจบ shard iPad1 ใน run48818390321 ณ ตอนบันทึกนี้ โดย PR head a4 ผ่านครบ8jobsแล้ว


## CI image เพื่อแก้ dependency installation stall

- หลัง merge run48818390321 ผ่าน unit และ5 browser shards แล้ว แต่ iPad1ยังค้างที่ `playwright install --with-deps webkit` มากกว่า10นาทีก่อนเริ่มทดสอบ; ก่อนหน้านี้ run48811972918 เคยใช้เวลาติดตั้ง WebKit dependencies7นาที59วินาทีจนเหลือเวลาทดสอบไม่พอ
- เตรียม browser jobs ใช้ Microsoft Playwright official `v1.65.2-noble` ตรง package-lock โดย pin OCI digest `sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5`; ตรวจ registry manifest HTTP200 และมีlinux/amd64+arm64จริงก่อนใช้
- คง20นาที,6shards,tests/assertions,content-signature checks,strict fan-in และ Node24เดิม; เพิ่ม image/package equality guard และใช้ browser binaries ที่มากับimage ไม่มีการติดตั้ง apt ทุกshard
- เอกสารทางการ: https://playwright.dev/docs/next/docker และ https://playwright.dev/docs/ci ; ผล CI ของimageใหม่นี้ต้องตรวจแยกจากผลa4ที่ผ่านแล้ว
