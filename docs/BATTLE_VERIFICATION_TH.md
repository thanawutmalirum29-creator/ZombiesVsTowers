# สถานะการตรวจสอบการต่อสู้ออนไลน์

ตรวจสอบวันที่ 12 ธันวาคม 2026 จากโค้ดแคมเปญ Survival S2 ปัจจุบัน

## ข้อสรุปของ Online Alpha ที่กำลังพัฒนา

**Source ระบุ release และ env flags สำหรับ Public ของ Production/Staging อย่างชัดเจน ส่วน Development และ canary ยังปิด** รุ่นใหม่ใช้ private `PlayerBattleService` ที่ย้าย auth/replay/D1 transaction ทั้งคำขอเข้า SQLite Durable Object ของเกม การเปิด Public ต้องระบุ `PUBLIC_BATTLE_RELEASE` ที่ตรง kernel/ruleset, ใช้ full-route DO และ direct replay ภายใน DO, มี auth configuration ครบ และผ่าน D1 gates การนำ source activation ไปรวมต้องตามหลังหลักฐาน Public/direct บน Staging ตัวแปร `BATTLE_VERIFICATION.available` คงเป็นค่าเริ่มต้น false ส่วน `battleAvailability(config, settings)` ประเมินเงื่อนไขทั้งหมด ดู source contract ค่าที่ต้องตั้งและขั้นตอนปิดคืนใน [PLAYER_BATTLE_SERVICE_TH.md](PLAYER_BATTLE_SERVICE_TH.md)

รุ่น Alpha มีโค้ด replay ที่ใช้คลาสต่อสู้จริงแล้ว รวมคำสั่งผู้เล่น, checkpoint, การกู้คืนข้ามอุปกรณ์, reward transaction และ client prediction แต่ **การมีโค้ดไม่เท่ากับผ่านการเปิดใช้งาน** บันทึกถัดจากนี้เป็นประวัติก่อนใช้ full-route DO: ผล Cloudflare Staging วันที่ 11 ธันวาคม 2026 มี POST 14 รายการ ใช้ CPU 12–42 ms บน Worker ด้านหน้า จึงเกินกรอบ 10 ms ต้องวัด front และ full-route DO รุ่นใหม่จากบริการจริงแยกกัน ห้ามใช้ผลเก่านี้แทน capacity ของรุ่นใหม่

Battle ID, seed, hash และเวลาไม่ถูกใช้เป็นหลักฐานให้รางวัลด้วยตัวเอง Client ส่งได้เฉพาะคำสั่ง focus/ยกเลิก focus, โหมดเล็งป้อม, ความเร็วที่บัญชีปลดล็อก และถอนกำลัง Server กู้ checkpoint ของตัวเองแล้วเดินเครื่องต่อสู้จริง จึงได้ kill order, HP, ความเสียหาย, ผลแพ้ชนะ และ active play time โดยไม่รับค่าพวกนี้จากผู้เล่น

### หลักฐานครบทั้งเวฟและเกณฑ์ล่าสุด — 12 ธันวาคม 2026

รอบบัญชีStagingจริงที่จบclear683มี8mutation (start1/checkpoint6/resume1) ทุกคำสั่งHTTP200/outcomeok อ่านstructuredobservabilityโดยจับคู่telemetryrequestIdกับinvocationครบ ผลด้านล่างแทนตัวอย่างเพียง4คำสั่งในบันทึก01:00น. แต่ไม่เปลี่ยนข้อมูลทางประวัติศาสตร์นั้น

| คำสั่ง | CPU front (ms) | Wall (ms) | D1 reads | D1 writes |
| --- | ---: | ---: | ---: | ---: |
| start | 23 | 3167 | 36 | 27 |
| checkpoint1 | 27 | 2922 | 46 | 20 |
| checkpoint2 | 24 | 2977 | 46 | 20 |
| resume | 9 | 2191 | 29 | 15 |
| checkpoint3 | 18 | 2960 | 46 | 20 |
| checkpoint4 | 36 | 2908 | 46 | 20 |
| checkpoint5 | 13 | 2817 | 49 | 19 |
| terminal checkpoint6 | 17 | 2971 | 46 | 19 |
| **รวม D1 ของ8mutation** | — | — | **344** | **160** |

CPU9–36ms,median20.5ms มี7/8เกินเป้าหมาย10ms; wall2191–3167ms ไม่ใช้แทนCPU D1นี้รวมauth/config/reserve/commitของเส้นทางmutation แต่ไม่รวมGET/login/analytics/Cron/contentและไม่ใช่โหลดทดสอบหลายผู้เล่น CPUของprivateDOเป็นอีกinvocation/งบ ไม่บวกหรือแทนfrontเพื่ออ้างผ่านฟรี

| Release gate | สถานะตามหลักฐานล่าสุด |
| --- | --- |
| บัญชีจริง/รางวัลจริง | ผ่านหนึ่งเวฟที่สังเกต:100→120เหรียญ,EXP6,wave2,revision12,8canaryreceiptsและหนึ่งbattlecompleted |
| กู้กลางรอบและเปิดซ้ำ | ผ่านbrowserเดิม:resume1/start1,หลังจบreloadบัญชี/receipt/รางวัลเหมือนเดิม ไม่ใช่deliberate terminalretryหรือหลายอุปกรณ์ |
| แยกLegacyและอันดับ | Legacyไม่ย้ายทรัพยากรเข้าบัญชีออนไลน์; leaderboard0และpublicgatesfalseตลอดsample |
| Natural browser progression | regressionใหม่ผ่านdesktop/mobileในPR7บนlocalHTTP/workerd/DO/D1กับcontrolledprovider-sessionfixture ไม่ใช้แทนCloudflareหรือAndroidจริง |
| CPU/โควตาฟรี/ขนาดผู้เล่น | **ยังไม่ผ่าน**:7/8frontCPUเกิน10ms และไม่มีfullmulti-playercapacityproof |
| เปิดpublicbattle/leaderboard | **ยังปิด** compiledgate/env/DBและยังไม่ประกาศพร้อมเปิดทั่วไป |

[PR7 Actions48842880406](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48842880406) บนhead5b1c5f73/tree053e0014ผ่าน8jobs:370Node/338E2E/16signed-browser/28bounded-parity; mergeเป็นbb843935202985d4b1297e137eb484cfb208e16b เอกสารอัปเดตนี้ไม่เปลี่ยนkernel/runtime/content5/Androidหรือเปิดgate หลักฐานข้อมูลจริงจัดส่งแยกใน zvt-live-player-canary-20261212.json SHA25686c52a5f5beb020b949d10633e145b32ba83792a2b1fd5fc00b64843ba390f69

### ผลจบเวฟผู้เล่นจริงบน content5 — 12 ธันวาคม 2026 เวลา01:00น.

Staging owner canaryจบหนึ่งเวฟจริง: clearที่tick683/checkpoint6/3kills บัญชีเงิน100→120,เพชร3,EXP6,wave2,revision4→12 D1มีหนึ่งbattle/หนึ่งstart/หกcheckpoint/หนึ่งresume/ไม่มีabandon มี8canaryreceiptsเพิ่มจาก4เดิม รวม12unique receipts/12unique resultrevisions ไม่มีrevisionstepผิดและactivebattle0 หลังreloadตรวจ01:00:43.597น.ข้อมูลทุกฟิลด์ยกเว้นเวลาสังเกตตรงกับ01:00:07.720น. ไม่มีการจ่ายเงินหรือสร้างรอบซ้ำ Leaderboardยัง0และpublicgatesยังfalse

**ผ่านการจบรอบ/บันทึกรางวัล/กู้กลางรอบ/reloadของบัญชีเดียวบนbrowserเดียวตามที่สังเกต** ไม่เท่ากับlive deliberate duplicate-terminal request,หลายอุปกรณ์,ทุกscenario,publicleaderboardหรือcapacity ข้อมูลก่อน/หลังอ่านด้วยboundedread-onlyqueryและcomplete=true ไม่อ่านsecret/token/commandbodyมาทำรายงาน

CPUที่สังเกตจริง frontstart23ms,checkpointแรก27ms,checkpointสอง24ms,resume9ms;wall3167ms/2922ms/ประมาณ2.98s/ประมาณ2.19sตามลำดับ Startและสองcheckpointเกิน10msทั้ง3ตัวอย่าง Full-route D1start36reads27writes และcheckpointแรก46reads20writesเป็นสองsample ไม่ใช่ยอดทั้งเวฟ การวัดนี้ไม่ผ่านงบเพื่อเปิดทั่วไป

เพิ่มnaturalRAFtest-onlyregressionของsignedcontent5 ใช้localHTTP/workerd/DO/D1และseededprovider-sessionfixture ผ่านdesktop1/1ใน31s clearคนละseedที่tick702/14.421sหลังยืนยัน ไม่เร่งนาฬิกาbrowser/gameหรือmanualkernelstep การforegroundnotificationเป็นsyntheticและระบุชัดเจน SourceframeClock/verificationเดิมไม่เปลี่ยน ผลนี้ช่วยตรวจว่าstart/autoplay-OFFไม่ได้ค้างถาวรในสภาพแวดล้อมที่ทดสอบ ไม่ใช้แทนผลCloudflareหรือสรุปสาเหตุความช้าของcloudbrowser

### หลักฐานผู้เล่นจริงบน content5 — 12 ธันวาคม 2026 เวลา00:50น.

Game PR6/main67ผ่าน8jobsทั้งสองrun และใช้ต้นไม้ `ed17a67cc67d831be0178979442e41f1a2f1a6c3` เดียวกัน จำนวนจากPRlogsคือ370Node/336E2E/16signed-browser พร้อมboundedexactparity Publiccompiled/env/DBbattleและleaderboardยังปิด Googlegateคงเดิม

เปิดเฉพาะStaging owner canary48ชั่วโมง 12ธันวาคม00:30–14ธันวาคม00:30น.ไทย บนruntime `3c029aa3-c503-4d72-aac1-5a4f140ea517` พร้อมprivatePlayerReplayHelper ส่วนsourceยังdefaultsปิด การเปลี่ยนruntimeenvironmentไม่ใช่fenceย้อนหลังของinvocationที่เริ่มไปแล้ว

| Gate | หลักฐาน ณ00:50น. | ข้อสรุป |
| --- | --- | --- |
| Full player start/checkpoint | บัญชีจริงหนึ่งราย,หนึ่งbattle/หนึ่งstart,สองcheckpointถึงtick240/sequence2,receiptuniqueและrevision4→7 | ผ่านเส้นทางที่สังเกต ไม่ใช่ผลจบรอบ |
| Reload/reconnect | signedloadercontent5กลับบัญชีเดิม;normalUIกู้battleเดิม,หนึ่งresume,revision8,ไม่สร้างstartที่สอง | ผ่านbrowserเดิม;ยังไม่ใช่หลายเครื่อง |
| Full player reward | 100เหรียญ/3เพชร/0killยังไม่เปลี่ยน ณ00:50:37.530น. | ยังรอterminalsettlementจริง |
| Ranking isolation | D1rankทั้งฐาน0ก่อน/หลัง,publicflagsfalse,canaryscopeไม่มีอันดับ | ผ่านข้อห้ามในsampleนี้;publicleaderboardยังไม่เปิด |
| Full request CPU/D1 | startHTTP200 CPU23ms/wall3167ms;fronttelemetry36reads/27writes/latency3153ms | เกินเป้าหมายCPU10ms;หนึ่งsampleไม่ใช่capacityproof |

Cloudbrowserมีภาพ/บันทึกcheckpointที่เดินต่อจริงหลังการสังเกตtick0ครั้งแรก จึงไม่มีหลักฐานว่าหน้ายืนยันทำให้ค้างถาวร ความช้ายังไม่ใช่เหตุผลให้ปิดCSRF,ลดการตรวจcheckpoint,หรือเปลี่ยนframe-clockกันเวลาข้าม เงื่อนไขเปิดpublicยังคงไม่ผ่าน ดูบันทึกอัปเดตถัดไปใน [ONLINE_MASTER_PROGRESS_TH.md](../ONLINE_MASTER_PROGRESS_TH.md)

### ชุดผู้เล่น Staging ที่ตรวจในเครื่อง — 12 ธันวาคม 2026

Private `PlayerReplayHelper` ย้ายงาน replay ไป SQLite Durable Object ที่ไม่มีpublicrouteและไม่เก็บบัญชีผู้เล่นในstorage ส่วน front ยังตรวจผลและเป็นผู้ทำ D1 transaction ของบัญชีพร้อมreceipt/checkpoint/รางวัล การแยกนี้ยังไม่ใช่หลักฐานว่า CPU ของfrontผ่านFreebudget ดู [PLAYER_REPLAY_DO_TH.md](PLAYER_REPLAY_DO_TH.md)

เพิ่ม scope `staging-canary-v1` สำหรับเก็บหลักฐานจากบัญชีStagingจริงหนึ่งราย ซึ่งต้องอยู่ในbetaallowlistที่ผู้ให้บริการยืนยันแล้ว ทั้งenv/D1ปิดregistration,originตรง,windowไม่เกิน72ชั่วโมงและใช้privateDO ไม่มีadmin UI/API/authเพิ่มเข้าเกม ผลscopeนี้ไม่เขียนleaderboardและไม่ย้ายเศรษฐกิจเข้าProduction Publicflagsและcompiledgateยังfalse Sourceเปิดไว้เป็นfalse,roster/windowว่าง,mode=direct ดู [STAGING_PLAYER_CANARY_TH.md](STAGING_PLAYER_CANARY_TH.md)

ชุดรวมcontent5ผ่าน370Node testsในรอบเดียว (game155/online189/build26) และbuildผ่าน SourceUIที่SHAตรงกันผ่าน9/9desktop/mobile/iPadWebKitโดยใช้fixtures ส่วนการแข่งกันระหว่างcheckpointกับabandonทดสอบpublicHTTP+DO+D1จริงในเครื่องแล้ว: journalเก็บทั้งรหัสเดิม/รหัสabandonจนมีreceiptหรือauthenticatedownedclosurefence ผลclearจริงแสดงรางวัลที่serverตอบ ส่วนcompletedroundที่ไม่มีsettlementreceiptกลับplanningด้วยaccountล่าสุดโดยไม่สร้างผลแพ้ชนะ/รางวัลเอง

Content5ลงนามด้วยกุญแจเดิม signedpayloadSHA256 `b3538533faf1321be219160c060a93a67e6f9b69cec18271525d14e19f581467` โค้ดcore/kernel/ruleset2/migrationsเดิมไม่เปลี่ยน หลักฐานเหล่านี้ยังไม่ใช่CI/deploy/liveplayerCPUหรือรางวัลจริงบนCloudflare ต้องบันทึกผลหลังเผยแพร่แยกกัน ข้อจำกัดSTARTที่ไม่ทราบผลยังเก็บpending; active=nullไม่ใช่cancellationproof

### หลักฐานบริการก่อน content5 — 11 ธันวาคม 2026 เวลา23:48น.ประเทศไทย

รายละเอียดด้านล่างที่กล่าวถึง kernel/ruleset1 เป็นประวัติ ห้ามใช้ผลนั้นแทนรุ่นที่เผยแพร่ปัจจุบัน ปัจจุบัน game main `9a3a5096c44956e46503cf51930eb0b54e80537b` ผ่าน [PR5 checks](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48824838173) และ [main checks](https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/actions/runs/48827026666) แล้วทั้งชุด ใช้ signedcontent4/ruleset `survival-s2-online-alpha-2` และkernel `a5de316045d638ea4b725aca61416f2fd0253ea7d72e68af7226ac525cfd7d18`

| Release gate | หลักฐานปัจจุบัน | สถานะ |
| --- | --- | --- |
| คณิตศาสตร์/serializationข้ามengine | [BATTLE_MATH_TH.md](BATTLE_MATH_TH.md):75scenarios,4runtimes,2,580exactcomparisons รวมsignedzero; CIdesktop/iPadมี12scenarios/3runtimes/272comparisonsต่อชุด | ผ่านชุดที่ระบุ ไม่ใช่ทุกconfigurationที่เป็นไปได้ |
| Buildและregressions | 326Node,327E2Edesktop/mobile/iPad,16signed-browserผ่านที่HEAD e42/main9a | ผ่านCI |
| Deployedรุ่นตรงกัน | Staging version98226d84/sourcee42; Productionapi/statusรายงานcontent4/ruleset2; adminmainaeac8b5fต่อprotocol/validatorรุ่น2แล้ว | ตรวจบริการจริงแล้ว |
| Serverreplayจนจบ | Ownerharnessจริง run33f17f9e-c0bc-4989-86b0-00b89358ba8e,start+6×120ticks,clear710 | ผ่านfixtureบนStaging ไม่ใช่บัญชีผู้เล่น |
| งบWorkersFreeของเส้นทางเต็ม | ชุดruleset2front7POST CPU11,12,7,7,7,7,11ms;3/7เกิน10ms | ยังไม่ผ่าน |
| Atomicreward/อันดับของผู้เล่นจริง | โค้ดและlocalD1testsมีแล้ว แต่ยังไม่มีหลักฐานLiveplayertransactionครบวงจร | ยังไม่ผ่าน |
| หลายอุปกรณ์/AndroidTWAจริง | Browserเดิมใช้GitHubsessionซ้ำหลังcontentupdateผ่าน; physicaldeviceยังไม่มี | ยังไม่ผ่าน |

ชุดruleset2ข้างต้นวัด23:45น.บนadminversion `a01d81fa-dfeb-43a0-beb6-c3ca78f0cfea` โดยpublicgatesยังfalse RouteD1รวม97reads/24writes ไม่รวมauth/session/settingsmiddlewareหรือplayerrewardtransaction; helperCPU18,11,13,9,8,9,9msมาจากprivateDurableObjectและมีงบแยก Frontwallที่Dashboardปัดเศษอยู่1.44–1.81วินาที ไม่ใช่CPU ไม่มีlive successful-receipt retryในชุดนี้ และไม่อ้างว่าตัวอย่างน้อยเจ็ดคำขอพิสูจน์capacityได้

ก่อนหน้านี้การทดลองlazyinitializationบนruleset1มี14POSTCPU14–23msซึ่งยังไม่ผ่านเช่นกัน เป็นคนละเวลา/กติกากับชุดใหม่ จึงห้ามสรุปว่ารุ่น2ลดCPUอย่างเป็นเหตุเป็นผลจากสองชุดนี้ ห้ามเปิด `BATTLES_ENABLED` หรือ `LEADERBOARD_ENABLED` จนปิดช่องว่างของเส้นทางผู้เล่นและงบจริงครบ

### โค้ดที่เพิ่มใน Alpha

| ส่วน | หน้าที่และขอบเขตความเชื่อถือ |
|---|---|
| `scripts/build-battle-kernel.mjs` และ entry/bridge | Bundle คลาส Tower, Zombie, projectiles, survival, elemental, wave roster และกติกาเดิมเข้าฟังก์ชันแยก state/RNG; ไม่มี runtime eval และไม่แก้ global clock/RNG |
| `scr/shared/battleKernel.generated.js` | Browser และ Worker ใช้ไฟล์เครื่องเดียวกัน; hash ครอบคลุม combat source, attack manifest และ generator; สร้างใหม่ก่อนเซ็น content manifest |
| `server/battle.js` | สร้างทีม/roster จากบัญชีใน D1, ออก seed, replay สูงสุด 120 ticks ต่อคำขอ, ตรวจลำดับ/epoch/เวลา, เรียก economy เดิม |
| `server/battleRepository.js` | บันทึก account + checkpoint + transaction + analytics + verified ranking ใน D1 batch เดียว โดยตรวจ session และ CAS ภายใน SQL |
| `server/battleRoutes.js` | Route เริ่มเวฟ, checkpoint, resume, abandon, challenge และกระดานอันดับ; ไม่มี route อัปโหลดเซฟหรือผลชนะ |
| `scr/services/onlineBattleClient.js` | เก็บเฉพาะคำสั่งค้างยืนยันใน journal แยกต่อ player ID; ส่งซ้ำด้วย key/revision/body เดิมหลัง response loss |
| `scr/services/onlineBattleRuntime.js` | ใช้ kernel เดียวกับ Server, ส่งคำสั่งเป็นช่วง, วาดด้วย renderer เดิมผ่านสำเนา graph; visual RNG/UI ไม่เปลี่ยน state ใน kernel |
| `zbVStwpre/server/battleVerification.js` ใน [repository ผู้ดูแลแยกต่างหาก](https://github.com/thanawutmalirum29-creator/zbVStwpre) | เครื่องมือ staging ใช้ independent owner session, fixture ตายตัว และตาราง `admin_battle_verification_runs`; ไม่ใช่ UI/route ของเกมผู้เล่น |

RNG ของ loot ไม่เผยใน response และแยกจาก combat seed การให้ EXP, เงิน, blueprint, milestone, modules, supplies, prestige multiplier และรางวัล Challenge ยังคงเรียกสูตรเดิมผ่าน `createGameService` ตัวช่วย `applyVerifiedBattleProgress` อยู่บน service object ภายใน ไม่มีใน public command allowlist

การเปลี่ยนบัญชีและ Legacy ยังแยกกัน ไม่มีการนำชื่อ เงิน หรือ inventory จาก localStorage มาเพิ่มให้บัญชีออนไลน์ ระหว่างมี active battle คำสั่งเศรษฐกิจใหม่ถูกปฏิเสธทั้งใน application guard และ SQL commit eligibility; receipt ของคำสั่งที่เคยสำเร็จยังอ่านคืนได้

### หลักฐานและข้อจำกัดของชุดทดสอบใหม่

คำสั่งที่ทำซ้ำได้:

```sh
node scripts/build-battle-kernel.mjs
node --test tests/authoritative-battle.test.js tests/online-battle-client.test.js
```

เครื่องมือ `devtools/authoritative-battle-benchmark.mjs` ย้ายไป repository `zbVStwpre` แล้ว รันจาก repository ผู้ดูแลหลัง build snapshot ที่ pin ไว้; ผล local CPU เดิมที่อ้างด้านล่างเป็นหลักฐานประวัติ ไม่ใช่ผล invocation ของ Cloudflare

ชุดทดสอบใหม่ตรวจทุก tower type แบบสลับ instance/JSON restore, replay input, active-play deadline รวม 2x, economy batch เทียบกับ kill/heartbeat เดิม, starter wave ที่เครื่องจำลองผ่านจริง, concurrent service isolation, real D1 idempotency/ownership/recovery, client response loss และการแยก Legacy bytes ชุด browser อยู่ใน `tests/authoritative-battle.spec.js` และใช้ authenticated fixture เฉพาะใน test; ไม่ได้เพิ่ม bypass เข้า Worker จริง การทดสอบ account provider/content signature มีชุดแยกต่างหาก

ผลตรวจล่าสุดใน worktree Alpha: **13/13 Node tests ใหม่ผ่าน** รวม transaction rollback, session ถูกเพิกถอนระหว่าง commit, pruning ที่ 512 receipts, per-admin cap เมื่อเริ่มพร้อมกัน และการเปลี่ยนบัญชีระหว่างคำสั่งค้าง ส่วน **2/2 browser tests ผ่าน** บน Chromium desktop และ viewport มือถือ (16.5 และ 15.6 วินาที) ตรวจภาพเกมจริง, เปลี่ยนโหมดเล็งผ่าน UI, checkpoint response loss/retry และ Legacy bytes ไม่เปลี่ยน ชุด browser นี้จำลองเฉพาะ bootstrap/provider boundary เพื่อแยกทดสอบ combat; ไม่ใช่ผล Google/GitHub จริงหรือ Cloudflare production

หลักฐานนี้ยัง **ไม่ครอบคลุมทุกชุดผสม** ของ tower/module/research/skin/condition/challenge และยังไม่พิสูจน์ WebKit/Safari หรือ browser ทุกเวอร์ชัน การใช้คลาสและสูตรเดียวกันลดความเสี่ยง แต่ไม่ทดแทน golden fixtures ของทุกกลไก รวมถึง simultaneous last enemy/last tower, brute poison, reconstruction, rewind, firewall, projectile overshoot และ timed settlement

### ผล CPU ของ implementation ใหม่ในเครื่อง

ข้อมูลดิบ: [authoritative-battle-local-cpu.json](validation/authoritative-battle-local-cpu.json)

การวัดใช้ `process.cpuUsage()` ของ Node v24.24.0 รวม replay, economy และการ serialize ผล ไม่รวม HTTP/auth/D1 และ **ไม่ใช่ CPU ที่ Cloudflare คิดจริง** แต่ละ scenario อุ่นเครื่องหนึ่งรอบแล้วเก็บอีกสองรอบ ทีมใช้เลเวลสูงสุดที่มีใน catalog ไม่มี upper-stat envelope เพิ่มพลัง สถานการณ์ทั้งหกจบด้วยการจำลองจริง

| Scenario | P99 ที่ 30 ticks (ms) | P99 ที่ 60 ticks (ms) | P99 ที่ 120 ticks (ms) |
|---|---:|---:|---:|
| Starter wave 1 | 6.183 | 3.261 | 2.674 |
| Mixed wave 50 | 12.426 | 4.656 | 6.699 |
| Mixed wave 140 | 11.097 | 9.722 | 21.613 |
| Mixed wave 1010 | 17.424 | 20.386 | 18.158 |
| Elemental wave 140 | 7.317 | 8.402 | 11.517 |
| Speedrun level 20 | 3.005 | 3.145 | 7.460 |

JSON ที่ persist ในการวัดมีขนาดสูงสุดประมาณ 15–78 KB ตาม scenario ความผันผวนของ JIT/GC และเครื่องทำให้ลดจำนวน ticks แล้ว P99 ไม่จำเป็นต้องลดตามสัดส่วน ผลนี้ยังไม่พอสำหรับการเปิดเล่นบน Workers Free

### เครื่องมือวัด Staging ของเจ้าของ

เครื่องมืออยู่ที่ origin ผู้ดูแล `https://zombiesvstowers-admin-staging.thanawutmalirum29.workers.dev` ใน repository `zbVStwpre` ต้องใช้ `ENVIRONMENT=staging` และ independent owner session ของ control Worker ซึ่งให้ `auth.isAdmin === true` ไม่ใช้ session ผู้เล่นหรือคอลัมน์ role เก่าในฐานข้อมูล ไม่มีเครื่องมือผู้ดูแลใน bundle ของเกม และ Production ไม่เปิด harness นี้ ไม่มีช่องรับ seed, ทีม, HP, kills, rewards หรือผลที่ Client อ้าง

- `GET /api/admin/battle-verification` แสดง scenario ที่ตายตัวและขอบเขตเครื่องมือ
- `POST /api/admin/battle-verification/start` รับ `{scenario,idempotencyKey}`
- `POST /api/admin/battle-verification/step` รับ `{runId,sequence,ticks,idempotencyKey}` โดย ticks เป็น 30, 60 หรือ 120

เครื่องมือนี้จำกัด 500 คำขอต่อวันและไม่เกิน 12 รอบต่อ admin ต่อวัน เก็บ record 24 ชั่วโมง การ retry ของ step ล่าสุดใช้ key/body เดิม ข้อมูลอยู่ในตารางทดสอบแยก ไม่มี transaction ที่เพิ่มเงินบัญชีจริง ไม่มีอันดับหรือเศรษฐกิจจริงเปลี่ยน

`measurements.wallMs` เริ่มจับเวลาภายใน route หลัง middleware และรวมเวลารอ D1 ของ route ส่วน `cpuMs` จงใจเป็น `null` ต้องใช้ CPU ของ invocation ที่ Cloudflare รายงาน ค่า `rowsRead`/`rowsWritten` เป็น D1 meta จริงของ query/batch ภายใน harness รวม run record, quota และ active-session SQL predicates ใน batch แต่ **ไม่รวม query ของ auth/session/settings middleware ก่อนเข้า route และไม่รวม reward/ranking transaction ของผู้เล่น** จึงต้องวัดเส้นทางเต็มแยกกันก่อนสรุปค่าใช้จ่าย

### ผล Cloudflare Staging จริง — 11 ธันวาคม 2026

วัดบน `zombiesvstowers-admin-staging`, Cloudflare version prefix `cb70ae0c`, admin commit prefix `2d694f` ใช้ authority source `9dd146fd58adb4b1c8dd4068b7119fbdd5041899` และ snapshot `online-alpha-content-1` โดย kernel hash คือ `56704945dd2ea5cd21b10f968528a63fe0cc02d3a96faeb85642dcba38054ae1`

JSON ที่ดาวน์โหลดจริงเวลา `2026-12-11T15:02:54.301Z` มี **14 samples จาก 2 runs**: starter start + 60-tick checkpoint หนึ่งครั้ง และ mixed_1010 start + 120-tick checkpoint 11 ครั้ง ถึง tick 1,320 ทั้งสอง run ยังเป็น `ongoing` ไม่มี terminal settlement และไม่มีการจ่ายรางวัลผู้เล่น รวมเป็น 2 starts + 12 steps ไม่ใช่ 14 เวฟที่ทดสอบจบ

Cloudflare Dashboard ในช่วง `14:59–15:03 UTC` แสดง **15 invocations สำเร็จ / 0 errors**: GET metadata 1 รายการ และ POST 14 รายการ ตัวเลข CPU/wall ถอดจาก UI จริงโดยเจ้าของงาน; ไม่ใช่ CPU ที่ประมาณจาก wall หรือ Node ค่า GET metadata เป็น CPU 2 ms / wall 477 ms และแยกออกจากตาราง POST ด้านล่าง

| ตัววัดของ POST 14 รายการ | ต่ำสุด–สูงสุด | P50 | P95 | P99 |
|---|---:|---:|---:|---:|
| Cloudflare CPU ทั้ง invocation (ms) | 12–42 | 18.50 | 41.35 | 41.87 |
| Cloudflare wall ทั้ง invocation (ms) | 1,193–1,608 | 1,433.50 | 1,524.15 | 1,591.23 |
| Harness route wall (ms) | 714–1,120 | 936.00 | 1,039.40 | 1,103.88 |

Percentile ใช้ linear interpolation แบบ Hyndman–Fan type 7: เรียง n ค่าแล้วใช้ตำแหน่ง zero-based `(n−1)×p` ค่า P50 เป็น median ปกติ ตัวเลขทศนิยมเกิดจาก interpolation; UI ต้นทางแสดง integer ms **เป็น descriptive percentile ของตัวอย่างเล็กชุดนี้ ไม่ใช่ P95/P99 ที่รับรอง Production หรือจำนวนผู้เล่น**

เฉพาะ checkpoint 12 รายการมี CPU P50/P95/P99 = **19.50 / 41.45 / 41.89 ms** ช่วง 12–42 ms โดย starter 60 ticks วัดเพียงครั้งเดียวได้ 12 ms ส่วน mixed_1010 120 ticks 11 ครั้งได้ 15–42 ms ยังใช้เปรียบเทียบผลของ tick size ไม่ได้เพราะเป็นคนละ scenario และจำนวนตัวอย่างไม่สมดุล

D1 ภายใน harness รวม **126 rows read / 36 rows written**: starts สองรายการรวม 18/12 และ steps 12 รายการรวม 108/24 ทุก step ในชุดนี้เป็น 9 reads / 2 writes ตัวเลขนี้ **ไม่ใช่ต้นทุน checkpoint ของผู้เล่นจริง** เพราะไม่รวม middleware และ production reward transaction ขนาด serialized kernel snapshot ที่วัดทุก sample อยู่ที่ 4,693–54,790 bytes; ไม่ใช่ขนาดฐานข้อมูลที่เก็บรวมทั้งหมด

การจับคู่แต่ละ POST กับ sample ใช้ลำดับเวลาและ action ที่สังเกต ไม่มี common invocation ID ในไฟล์ จึงเป็น order-based association; aggregate ของ POST ทั้งหมดไม่ขึ้นกับการจับคู่รายแถว เวลาของ Cloudflare เป็นทั้ง invocation ขณะที่เวลา harness เป็นเฉพาะ route ไม่ได้นำผลต่างไปเรียกว่า middleware CPU

**ผลตัดสินยังปิด gate:** POST ทั้ง 14 รายการสูงกว่าเป้าหมาย [Workers Free 10 ms CPU ต่อ HTTP request](https://developers.cloudflare.com/workers/platform/limits/) หรือ 1.2–4.2 เท่า การที่คำขอสำเร็จในชุดเล็กไม่รับรองงบต่อเนื่อง Cloudflare ระบุว่าบาง isolate ยอมให้เกินได้เป็นครั้งคราว หลักฐานนี้ยังไม่ครอบคลุมทุก scenario, cold/warm, 2x, concurrency, retry, การจบเวฟ หรือ full reward transaction และการเปิด harness จาก browser ไม่ใช่การเทียบ browser simulation กับ Worker จึงไม่ใช่ parity proof

เก็บไฟล์ต้นฉบับ, UI observations, analysis JSON และรายงานแยกไว้ให้เจ้าของภายใต้ชื่อ `zvt-staging-battle-20261211-150254-*` โดยไม่ใส่ raw harness response หรือข้อมูลการยืนยันตัวตนลง repository สำเนา JSON ต้นฉบับมี 38,815 bytes และ SHA-256 `0a595c8d1e16ba973f8dc79fb815b53a9a13d64bf56ea2d90e62b3c6decf27ed` ไม่มีการเปลี่ยน `BATTLE_VERIFICATION.available=false`, `BATTLES_ENABLED=false` หรือ `LEADERBOARD_ENABLED=false` จากผลวัดนี้

### โควตาและเงื่อนไขเปิดจริง

ค่าปัจจุบันจำกัด checkpoint/การเปลี่ยน battle รวม 5,000 ครั้งต่อวันทั้งเกม และ reserve recovery แยก 500 ครั้ง ไม่ใช่สัญญารองรับผู้เล่นจำนวนใด การส่ง 120 ticks เท่ากับประมาณหนึ่งคำขอต่อสองวินาทีที่ 1x หรือหนึ่งวินาทีที่ 2x; ไม่มี per-kill request และไม่มี heartbeat ที่เพิ่มเงิน การพัก/ซ่อนหน้าจอไม่จำลองต่อและไม่กินเวลาภารกิจ

ต้องตรวจ actual indexed D1 writes, analytics/auth/cleanup overhead, storage retention และ peak concurrency ด้วย โดยถ้าใช้ chunk 30/60 ticks ต้องปรับทั้ง request budget และ per-player rate limit ให้สอดคล้องก่อนเปิด ไม่ใช่เปลี่ยน ticks อย่างเดียว

ใน real local D1 ของ regression หลังเพิ่ม index สำหรับ transaction FK วัดได้: start 20 writes, checkpoint ปกติ 13, checkpoint ที่ prune receipt เก่า 14, resume 15, terminal checkpoint พร้อม ranking 15 และ duplicate receipt 0 writes จำนวน read ของ action ใน fixture อยู่ประมาณ 17–31 rows ตัวเลขนี้เป็น metadata ของ D1 emulator; ต้องวัด Cloudflare จริงอีกครั้ง โดย 5,000 checkpoints ที่ระดับ 14 writes ก็ใช้ประมาณ 70,000 writes ก่อนบวก login/คำสั่งอื่น/recovery/cleanup แล้ว

Receipt จำกัด 512 รายการต่อบัญชีด้วยเงื่อนไข revision ใน batch เดียว; key ที่เก่ากว่าขอบเขตนี้ไม่สามารถชำระซ้ำได้เพราะยังส่ง expectedRevision เก่า Ranking เก็บ identifier และ compact proof ของผลที่ Server ตรวจแล้วในตัว record จึงไม่หายเมื่อ cleanup ลบ snapshot ต่อสู้ขนาดใหญ่

เงื่อนไขที่ยังไม่ผ่านสำหรับเปิด public battle:

1. หลักฐาน browser/Worker replay parity ที่ครอบคลุมกติกา/skin/module/condition/challenge ตามเกมจริงและใช้ content รุ่นเดียวกัน
2. ผล Cloudflare staging CPU, D1 และ error rate รวม cold/warm/late-wave/2x ที่อยู่ในงบจริง; ไม่ใช้ตัวเลข Node แทน
3. Adversarial และ concurrency tests ครอบคลุม loss/retreat/timeout, duplicate terminal settlement, revoked sessions, cross-device CAS และการเปลี่ยนบัญชี
4. การตรวจ migration/backup/rollback โดยเจ้าของ และการตั้งสวิตช์ทั้ง compiled evidence gate, environment และ DB settings โดยไม่ข้ามขั้น

ส่วนด้านล่างเก็บข้อค้นพบและหลักฐานต้นแบบก่อน Alpha ไว้เป็นประวัติ ไม่ใช่สถานะว่าโค้ด replay ใหม่ยังไม่มี

## สิ่งที่ตรวจพบในเกมเดิม

1. `gameLoop.js` ใช้ขั้นจำลองคงที่ 1/60 วินาที และความเร็ว 2x เพิ่มจำนวนขั้นโดยไม่เปลี่ยนขนาดขั้น เป็นจุดเริ่มที่เหมาะกับ replay
2. `Tower`, `Zombie`, กระสุน, poison, fire wall และ healer ใช้ field ที่นำเข้าจากโมดูลเดียวกัน และบางโมดูลมีคิวระดับโมดูล เช่น healer pulses ต้องแยก field และคิวระหว่างบัญชี
3. `Math.random()` ใช้ทั้ง spawn/crit/การสุ่มเป้าหมายและเอฟเฟกต์/ตัวเลขความเสียหาย/การวาด บนเบราว์เซอร์ จำนวนเฟรมหรือการเปิดเอฟเฟกต์ทำให้ลำดับสุ่มที่ไปถึงการต่อสู้เปลี่ยน การให้ seed โดยไม่แยก RNG ยังไม่ทำให้ replay ตรงกัน
4. `towerPort()` อาศัยว่า atlas โหลดสำเร็จแล้วหรือยัง ตำแหน่งปากกระบอกมีผลต่อการเดินทางของกระสุน ต้องกำหนด geometry ของการต่อสู้ให้แน่นอนแยกจากความพร้อมของภาพ
5. จังหวะโจมตีซอมบี้อาศัย animation manifest และมี skin-specific sockets ตัวตรวจสอบต้องใช้ manifest รุ่นเดียวกับเกมและไม่ตัดส่วนนี้ทิ้งโดยถือว่าเป็นเพียงภาพ
6. field มีวงอ้างอิง เช่น `tower.slot.towerRef`, เป้าหมายของกระสุน และเป้าหมายของป้อม `JSON.stringify(field)` ตรง ๆ ใช้ไม่ได้ ต้องมี serializer ที่เก็บชนิด entity และ reference อย่างถูกต้อง
7. `LightningBullet` เก็บ callback หาตำแหน่งปากกระบอกสำหรับวาด callback นี้ไม่ใช้ใน update/damage ต้นแบบจึงตัดออกจาก checkpoint ได้ แต่ยังไม่ควรตัด function อื่นโดยไม่มีการตรวจ
8. `killZombie()` เดิมให้รางวัลจาก group/ordinal ของเวฟ และ `completeWave()` เก็บตกทุกตัวที่ยังไม่ claim ได้ทันทีเมื่อเรียก ข้อมูลเหล่านี้ป้องกัน double claim ภายใน local row แต่ไม่ใช่หลักฐานการต่อสู้ จึงห้ามเปิดสองคำสั่งนี้เป็น API ออนไลน์โดยตรง
9. Challenge จ่ายรางวัลเมื่อผ่านแต่ละเลเวลและใช้เวลาที่สะสมใน heartbeat ของ Client การใช้เวลานี้เป็นหลักฐานคะแนนหรือ Speedrun ออนไลน์จะเปิดช่องโกง ต้องกำหนด clock ที่เซิร์ฟเวอร์ตรวจสอบและทดสอบ pause/speed/หลุดเกมแยกต่างหาก

## โค้ดที่เพิ่มจริง

### Lifecycle ที่ไม่จ่ายรางวัล

`server/battle.js` มีฟังก์ชันสร้าง record จาก snapshot ที่เซิร์ฟเวอร์ประกอบเอง, อ่านสถานะ, ย้าย ownership ไป session ใหม่, ยกเลิก, ตรวจลำดับ checkpoint และปฏิเสธผลการแข่งขันที่ยังตรวจสอบไม่ได้

- ผูก `battleId`, `playerId`, `ownerSessionId`, revision บัญชี, ruleset version และ ownership epoch
- Snapshot ตั้งต้นสูงสุด 128 KiB และเก็บ private hash เพื่อระบุเนื้อหา ไม่ใช่ proof ของผลการเล่น
- แต่ละ checkpoint มีไม่เกิน 120 ticks, 32 คำสั่ง และ 16 KiB; ยอมรับเฉพาะคำสั่ง focus, ยกเลิก focus, เป้าหมายป้อม, speed และ retreat
- ไม่รับ reward, wallet, HP, kill count หรือ JSON เซฟจาก Client
- ปฏิเสธลำดับขาด ลำดับถอยหลัง epoch เก่า คำสั่งผิดรูปแบบ และความเร็วที่ยังไม่มีสิทธิ์จาก snapshot
- คำขอซ้ำล่าสุดที่เนื้อหาตรงกันตอบรับซ้ำได้โดยไม่เพิ่ม revision แต่ยังคง `verified: false`
- ไม่เก็บ command history เพิ่มไม่จำกัด เก็บเพียง sequence/tick/hash ของ checkpoint ล่าสุดใน lifecycle record รุ่นนี้ เนื้อหาคำสั่งยังไม่ได้ถูกนำไป replay
- การย้ายอุปกรณ์เพิ่ม ownership epoch เพื่อไม่ให้เครื่องเดิมเขียนต่อ ผู้เรียกต้อง commit ด้วย compare-and-swap ในฐานข้อมูล
- อายุ 24 ชั่วโมงเป็นอายุ transport lease ไม่ใช่กติกาบังคับแพ้แคมเปญ เมื่อหมดอายุไม่รีเซ็ตบัญชีและไม่จ่ายรางวัลเอง

โมดูลนี้เป็น pure transition ไม่มี SQL และไม่มี callback จ่ายรางวัล ต้องบันทึกการเปลี่ยน ownership/revision ด้วย transaction ของ repository จึงจะป้องกัน race ระหว่างคำขอจริงได้ ชุดทดสอบ lifecycle ไม่ได้แทนที่การทดสอบ DB concurrency

`tests/online-battle.test.js` ทดสอบการผูกบัญชี, cross-account access, สลับอุปกรณ์, retry หลัง response หาย, checkpoint ซ้ำหรือปลอม, ขนาดคำขอ, version/expiry, speed entitlement และการปฏิเสธผลชนะ/แพ้/ถอนกำลัง/หมดเวลาของทั้งแคมเปญ ฝึก และ Challenge

### ต้นแบบแบ่งช่วงจาก Game Logic จริง

ต้นแบบอยู่ใน `devtools/online-kernel-entry.mjs` และ `devtools/online-kernel-build.mjs` ไม่ถูก import โดย Worker หรือเกมที่เผยแพร่

- esbuild รวมโมดูลการต่อสู้จริงเป็น factory ในขั้น build แต่ละ instance มี module state และ RNG ของตัวเอง
- โค้ดที่สร้างไม่มี runtime `eval`, `Function`, Node VM หรือการเปลี่ยน `globalThis.Math.random`
- ตัว adapter ตัด rendering, audio, UI และการบันทึกรางวัลออก แต่คง damage, targeting, projectiles, healer, status, poison, fire wall, spawn และ attack manifest
- กำหนดสนาม 400×775 ตามเกม และใช้ atlas geometry ที่แน่นอนในต้นแบบ
- Serializer เก็บ graph และชนิด entity ก่อนนำมา restore ใน factory ใหม่ รวม RNG state
- ทดลองทิ้ง instance ทุก checkpoint แล้วสร้างใหม่ และทดลอง reuse instance พร้อม restore จาก JSON ทุกครั้ง เพื่อแยกต้นทุนแบบ cold กับ warm

**ความตรงกันที่ทดสอบเป็นระหว่างต้นแบบเดียวกันเมื่อรันรวดเดียวกับเมื่อ restore** ยังไม่ใช่การพิสูจน์ว่าตรงกับเบราว์เซอร์เดิมที่มีเอฟเฟกต์และโหลดภาพจริง

## ผลวัดในเครื่อง

คำสั่งทำงานในเครื่องเท่านั้น ไม่อ่านบัญชีจริง ไม่เรียกฐานข้อมูล Production และไม่สร้างโฆษณาจริง:

```sh
node devtools/online-battle-benchmark.mjs docs/validation/online-battle-benchmark.json
BATTLE_BENCH_TICKS=60 BATTLE_BENCH_FACTORY=warm node devtools/online-battle-benchmark.mjs docs/validation/online-battle-benchmark-warm-60.json
```

ผลสองชุดใช้ 9 สถานการณ์ × 5 seeds ต่อสถานการณ์ รวม **90 การเปรียบเทียบ replay/restore ที่ผ่าน** และทดสอบการสลับรันสอง factory ที่ใช้ seed เดียวกันโดยแทรก RNG ภายนอก ผลยังตรงกัน

สถานการณ์ครอบคลุมผู้เริ่มต้นเวฟ 1, ทีมผสมเวฟ 50/140/300/1010, ทีมป้อมธาตุ+relay+healer และ roster ของ Challenge ทั้งสามแบบ กรณีทีมบนเพดานใช้ upper-stat envelope ตามเครื่องมือ survival เดิม การทดสอบ Challenge ชุดนี้ตรวจกลไก combat/roster; ยังไม่ตรวจคะแนน เวลา Speedrun หรือการจ่ายรางวัลจริง

| วิธีจำลอง checkpoint | จำนวนตัวอย่าง | CPU P50/P95/P99 (ms) | Wall time P50/P95/P99 (ms) | JSON P50 / สูงสุด |
|---|---:|---:|---:|---:|
| Factory ใหม่ + restore + 120 ticks + snapshot | 775 | 4.340 / 13.857 / 25.673 | 3.917 / 8.477 / 12.002 | 31,096 / 66,013 bytes |
| Factory เดิม + restore + 60 ticks + snapshot | 1,532 | 2.992 / 7.674 / 12.932 | 2.722 / 6.292 / 9.055 | 31,209 / 66,232 bytes |

ตัว factory ที่สร้างมีขนาด 152,425 bytes ก่อนบีบอัด ผล full replay ในชุด cold มี CPU median ประมาณ 23.9 ms สำหรับเวฟ 1, 29.2 ms สำหรับเวฟ 50, 71.4 ms สำหรับเวฟ 140, 93.7 ms สำหรับเวฟ 300 และ 150.2 ms สำหรับทีมธาตุเวฟ 140

ผลละเอียดอยู่ใน JSON สองไฟล์ด้านบน มีเวอร์ชัน Node เวลาเก็บผล percentile รายสถานการณ์และข้อยกเว้น การวัด `process.cpuUsage()` รวม CPU ของ process Node ไม่ใช่มาตรวัดของ Cloudflare ผลอาจเปลี่ยนตามเครื่อง/JIT/GC; ไม่สามารถใช้รับประกันจำนวนผู้เล่น Production ได้

เอกสาร [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) ระบุ Workers Free ที่ 10 ms CPU ต่อ HTTP request และ 100,000 requests ต่อวัน การแบ่งช่วงช่วยลด CPU ต่อคำขอ แต่ผล local warm P99 ยังเกิน 10 ms ก่อนรวม auth, JSON ของ API และ transaction logic จึงยังไม่มีหลักฐานเพียงพอให้เปิดตัวตรวจสอบบนแพ็กเกจฟรี

### จำนวนคำขอและข้อมูลที่ต้องเผื่อ

หนึ่ง checkpoint ที่ 60 ticks เท่ากับ 1 วินาทีของ simulation ถ้าเวฟใช้ 40 วินาที simulation จะมีประมาณ 40 checkpoint; 120 ticks จะเหลือประมาณ 20 checkpoint นี่เป็นการคำนวณจากขนาดช่วง ไม่ใช่ usage จริงของผู้เล่น การเปิด 2x ลดเวลาจริงของเวฟ แต่ยังมีจำนวนขั้นและ checkpoint เท่าเดิม

หากสมมติ 20 เวฟต่อผู้เล่นต่อวันและ 40 checkpoint ต่อเวฟ จะได้ 800 checkpoint requests ต่อวันต่อผู้เล่น ก่อนนับ login, state และร้านค้า ภายใต้ 100,000 requests/วัน ขีดจำกัดหยาบจาก battle requests เพียงอย่างเดียวคือ 125 ผู้เล่น โดยยังไม่มีพื้นที่สำรองและยังไม่รวม D1 จึงไม่ควรใช้ตัวเลขนี้เป็นขนาด Closed Beta ที่รับรองได้

แต่ละ checkpoint ควร overwrite trusted state ล่าสุด แล้วเก็บ audit แบบจำกัดอายุ ไม่ควรเก็บ snapshot 30–66 KB ทุกวินาทีตลอดไป [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) ระบุ 5 ล้าน rows read และ 100,000 rows written ต่อวันใน Free plan และการเขียน index เพิ่มต้นทุน ต้องวัด `meta.rows_read`/`meta.rows_written` จาก query จริง รวมการ cleanup ด้วย ก่อนคำนวณ DAU ที่รองรับ

## เกณฑ์ก่อนปลดล็อกการต่อสู้ออนไลน์

1. แยก RNG combat ออกจาก visual ในเส้นทางเบราว์เซอร์จริง โดยเปิดใช้เฉพาะ online ruleset รุ่นใหม่และรักษา Local/Legacy ให้เล่นเดิมได้
2. ทำให้ combat geometry ไม่ขึ้นกับการโหลดภาพหรือ FPS; pin attack manifest, skins, modules, research, target modes, team generation และกติกาทุกส่วนใน session
3. บันทึกคำสั่งด้วย fixed ticks แล้วตรวจสิทธิ์/ลำดับของทุกคำสั่งบนเซิร์ฟเวอร์ ไม่รับ HP/kills/เงินที่ Client คำนวณ
4. ขยาย serializer ที่มี version ให้ครอบคลุมทุกป้อม ทุกสถานะ ทุก projectile และ snapshot ที่ถูกตัดตอนตรงขอบ tick ทดสอบ browser↔server, 1x↔2x, pause/resume, เงื่อนไขแพ้, simultaneous last kill/last tower และ Challenge deadline
5. Persist trusted checkpoint + lease + revision + loot ledger ด้วย CAS/unique constraints การ replay ทั้งสองอุปกรณ์ต้องไม่จ่ายซ้ำ เมื่อฐานข้อมูลไม่ตอบต้อง retry ธุรกรรมเดิมโดยไม่สร้าง reward ใน local fallback
6. วัด CPU และปริมาณ D1 ใน Staging แบบจำกัดจำนวน หลังตั้งค่าบัญชีจริงแล้ว ถ้า P99 ไม่มีพื้นที่เหลือใน 10 ms ให้ลด allocation/ขนาด snapshot/จำนวน ticks และวัดใหม่ ห้ามอ้างว่าการหน่วงเวลา network เพิ่มงบ CPU
7. เปิด Closed Beta เฉพาะหลังผ่าน integrity และ performance gates เก็บยอดรางวัลจาก verified simulation เท่านั้น การซื้อทรัพยากรด้วยเงินจริงและอันดับแข่งขันยังปิดจนตรวจสอบครบ

การปิด gate ในรุ่นนี้รักษาความคงทนและความน่าเชื่อถือของบัญชี การพัฒนา kernel ต่อไม่ต้องล้างบัญชีหรือเปลี่ยน Player ID
