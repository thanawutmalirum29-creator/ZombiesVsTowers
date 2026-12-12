# ระบบโฆษณาที่เตรียมไว้ — 12 ธันวาคม 2026

รุ่นนี้เตรียม Display, H5 และหน้าควบคุมใน repository แอดมินแยก โดยยังไม่เปิดโฆษณาจริง ไม่ติดตั้ง Native SDK และไม่แจกบัฟจริง

## สถานะที่เจ้าของแจ้ง

- เว็บไซต์ `https://zvt-play-20261212.pages.dev/` เพิ่มใน AdSense และยืนยัน meta tag แล้ว ส่งคำขอแล้ว รอผลตรวจ
- Publisher `pub-7010717484217313`; client `ca-pub-7010717484217313`
- ยังไม่มี Display Ad Unit, H5 approval, AdMob App/Unit หรือ CMP ที่ยืนยันแล้ว
- `ads.txt` เป็นไฟล์ที่นักพัฒนาเตรียมไว้ สถานะ Google ตรวจพบยังไม่ทราบ
- ข้อมูลนี้ไม่ใช่ผลตรวจบัญชี Google โดยระบบเกม และไม่เปิดสวิตช์ให้เอง

## ตำแหน่ง

| ID | หน้าจอ | ชนิด |
|---|---|---|
| banner_base | ศูนย์บัญชาการ | Display |
| banner_wave_result | รายละเอียดรางวัลที่ได้รับ พร้อมสรุปผลหลังบันทึก | Display |
| banner_workshop | โรงสร้างป้อม | Display |
| banner_quests | ภารกิจ | Display |
| banner_leaderboard | อันดับ | Display |
| banner_guide | วิธีเล่น | Display |
| banner_modules | คลังโมดูล | Display |
| return_to_base | ช่วงกลับฐาน | H5 browse |
| after_battle | ช่วงพักหลังบันทึกผลและเลือกดูเอง | H5 next |
| daily_reward_bonus | โบนัสรายวัน | H5 reward |
| wave_reward_bonus | โบนัสหลังเวฟ | H5 reward |
| shop_free_reward | รางวัลสมัครใจในร้านค้า | H5 reward |

ทุกจุดเริ่มปิด หน้าผลใช้ dialog เดิมและแสดงยอดที่ได้รับแล้ว ไม่เปลี่ยนการจ่ายรางวัล แบนเนอร์เป็นพื้นที่ในหน้าจอ แยกจากปุ่มอย่างน้อย 150px ตามเกณฑ์จัดวางที่เลือกใช้; ระยะนี้ไม่ใช่ใบรับรองการปฏิบัติตามนโยบาย Google จอสั้นหรือแคบที่จัดวางปลอดภัยไม่ได้งดแสดง เมื่อปิดหรือไม่มีโฆษณาจะคืนพื้นที่ ไม่มี timer refresh หรือ Auto Ads

## ชั้นควบคุม

1. ค่า deploy `ADS_MODE=OFF`, `ADS_APPROVED=false`, `ADS_PRIVACY_READY=false` ยังคงเดิม
2. `ADS_DISPLAY_APPROVED`, `ADS_H5_APPROVED`, `ADS_ADMOB_APPROVED`, `ADS_WEBSITE_APPROVED` แยกกันและเป็น false
3. `ADS_APPROVED_ORIGINS_JSON=[]`, `ADS_DISPLAY_AD_UNITS_JSON={}`, `ADS_CMP_ID=''`, `ADS_REVIEWED_REGIONS_JSON=[]` ยังว่าง
4. คำขอของเจ้าของใน `game_configuration.value_json.adControls` ต้องผ่าน master, emergency, format และ placement ทุกชั้น
5. รหัส Display ที่เจ้าของใส่ต้องตรงกับค่าที่ตรวจแล้วใน deployment และ origin ต้องตรงรายการที่อนุมัติแบบ exact match
6. ผู้เล่นต้องผ่านความเหมาะสมตามอายุ ภูมิภาคที่ทบทวนแล้ว และสัญญาณ CMP ปัจจุบันก่อนโหลด SDK; unknown, minor, opt-out, GPC และ native context ปิดไว้
7. `rewardVerificationAvailable=false` และ `rewardedEconomyEnabled=false` เป็นข้อจำกัดฝั่ง server ไม่ใช่ค่าที่ browser หรือแอดมินแก้ให้เป็น true ได้

สถานะ reported ของเจ้าของเป็นบันทึกติดตาม ไม่ใช่หลักฐานอนุมัติ ก่อนเปิดจริงต้องตรวจการอนุมัติจากบัญชี Google แล้วอัปเดตความสามารถ deployment โดยผู้ดูแลที่ได้รับสิทธิ์ ห้ามใส่รหัสสมมติหรือแก้ gate เพื่อให้สถานะผ่าน

`/api/status` รายงานความพร้อมโฆษณาของเว็บไซต์ Pages ที่กำหนดไว้ พร้อม `advertisingSiteOrigin` เพื่อให้แอดมินอ่านผ่าน Service Binding เดิมครั้งเดียว `/api/config` ของผู้เล่นยังคำนวณตาม origin ของคำขอจริง การอนุมัติ Pages จึงไม่เปิดโฆษณาบน Workers หรือ Preview โดยอัตโนมัติ

## Interstitial และ Rewarded

คั่นเกมเฉพาะผู้เล่นเลือกดูในช่วงพักหลังบันทึก ไม่แสดงทุกเวฟ ระยะห่างอย่างน้อย 600 วินาที ปรับเพิ่มได้ถึง 86400 วินาที คงช่วงพักผ่านการสร้าง service ใหม่และใช้ session storage เมื่อมี ไม่แสดงระหว่างเล่น อัตโนมัติ หรือบันทึกค้าง

Rewarded รักษาข้อเสนอ ×3 เป็นเวลา 300 วินาทีของการต่อสู้, โจมตี +10% หนึ่งเวฟ, HP +10% หนึ่งเวฟ ใช้เฉพาะ practice/farm ที่ไม่นับอันดับ จำกัด 3 ต่อวัน 10 นาที และหนึ่งบัฟที่ใช้อยู่ ไม่ซ้อน รางวัลพื้นฐานรับได้ตามปกติ กลไก server receipt/idempotency/anti-replay เดิมยังอยู่ แต่ไม่มี provider ที่เชื่อถือได้ให้เปิดสิทธิ์รับบัฟจริง รุ่นนี้จึงไม่ออกสิทธิ์จริงจากโฆษณา

Mock ใช้เฉพาะ Development/Staging ไม่มี Google SDK แม้ provider callback ส่ง rewardGranted=true ก็ถูกทิ้ง การทดสอบ `/api/ads/claims` ใช้ marker มูลค่า 0 ในตารางเดิมพร้อม atomic cap/cooldown และตรวจ session ในคำสั่งเขียน ไม่แก้ wallet/rank/boost

ตัวโหลด Google ในโค้ดเตรียมไว้แบบใช้ร่วมกัน Display/H5 และไม่โหลดซ้ำหรือแทรก Auto Ads เมื่อโหมด OFF จะไม่เรียกมัน การทดสอบ adapter ใช้ fake document ที่ไม่ทำ network จึงไม่ยืนยันว่าการส่งโฆษณาจริงหรือ CMP ของบัญชีนี้ผ่านแล้ว

## Emergency stop

แอดมินใน `zbVStwpre` เท่านั้นใช้เส้นทาง owner/CSRF/revision-CAS/audit เดิม บันทึก stop ได้แม้ provider หรือ game status ไม่ตอบ ค่า stop ปิด master และ legacy mode และเก็บรหัส/ตัวเลือกไว้

ก่อนคำขอ LIVE ใหม่ที่ผ่านข้อจำกัดในเครื่องจะอ่าน `/api/config` ใหม่หนึ่งครั้ง หากอ่านไม่ได้หรือ stop แล้ว จะไม่ส่งคำขอโฆษณา ไม่มี polling สำหรับ stop เมื่อ H5 เปิดเต็มจอไปแล้ว การเพิกถอนจะล็อกไม่ให้โฆษณาอื่นซ้อนและรอ callback ปิดจริง ไม่อ้างว่าสามารถถอนคำขอที่ส่งไปแล้วหรือยกเลิกโฆษณาของ Google ทันทีได้

## ความเป็นส่วนตัว

`privacy.html` อัปเดตให้ตรงสถานะปิดและสิ่งที่เตรียมไว้ `adConsent.js` อ่าน TCF ผ่าน addEventListener จาก CMP ที่ติดตั้งและระบุ ID ตรงเท่านั้น ไม่ดาวน์โหลด CMP เอง ไม่ถือ local preference เป็น consent ของ Google และไม่เก็บวันเกิด ต้องเชื่อม UI อายุ/ตัวเลือกและ CMP ที่ผ่านการตรวจจริงก่อนประกาศว่าพร้อมโฆษณา ประเทศที่ยังไม่มีการทบทวนหรือไม่มีสัญญาณที่รองรับงดโฆษณา

ไม่มี Player ID, ชื่อ, อีเมล, session/OAuth token หรือข้อมูลบัญชีใน metadata ที่ส่งผ่าน adapter โฆษณา ขณะ OFF ไม่มีคำขอโฆษณาใหม่หรือการติดตามผ่าน Google Ads; Google Login และ Turnstile เดิมเป็นบริการคนละส่วน

## Cloudflare และ Android

ใช้ Workers/Pages/Service Binding/D1 เดิม ไม่มีตารางหรือ database ใหม่ ไม่มี paid plan ไม่มี per-frame API/polling และไม่มีการเขียน impression ลง D1 ฝั่ง OFF มีเพียงไฟล์โค้ดที่ cache ร่วมกับ content pack ส่วน banner CSS โหลดเมื่อเข้าเงื่อนไขเท่านั้น

ในอนาคตหนึ่งคำขอ LIVE ที่ผ่าน cadence จะอ่านนโยบายก่อนหนึ่งครั้ง ใช้การอ่าน settings เดิมและไม่มี reward write สำหรับ Display/interstitial การเปิดหน้าแอดมินอ่านเมื่อผู้ใช้เปิดหรือกดอัปเดต; การบันทึก owner settings มี configuration+audit ตามเดิม

หน้าแรกตามเทศกาลจากงานก่อนหน้าใช้ Function/Worker เมื่อเปิด `/`; นี่เป็นต้นทุนของหน้าแรกเดิมหลังรวม commit a6b6c27 ไม่ใช่การเรียกจากแบนเนอร์ ไฟล์ภาพ/เสียง/JavaScript/ads.txt ยังเป็น static assets

Android TWA และ URL Workers เดิมคงเดิม ไม่สร้าง APK/AAB ใหม่ native advertising ยังปิด สัญญาณ TWA ที่รู้จักงดโฆษณาเว็บ รุ่นนี้ไม่ใช้ AdSense เป็น AdMob native หากจะเพิ่ม native ภายหลังต้องมีแผน SDK/CMP/architecture/SSV/Play disclosures และทดสอบอุปกรณ์พร้อมไฟล์ติดตั้งใหม่ตามความจำเป็น

## สิ่งที่ต้องได้ก่อนรอบเปิดจริง

- สถานะเว็บไซต์ Ready/approved ของ URL จริง และ Policy center ไม่มีข้อขัดข้องที่เกี่ยวข้อง
- Display ad unit IDs ที่สร้างจริงและรูปแบบ responsive ที่เหมาะกับแต่ละจุด
- สถานะ ads.txt จาก Google เปรียบเทียบกับบรรทัดจริงในบัญชี
- ผลสมัคร H5 Games Ads แยกจาก Display
- CMP ที่ได้รับการรับรองและตั้งค่าข้อความ/ภูมิภาค/อายุ/ถอนความยินยอมจริง รวมทดสอบ TCF รุ่นที่ผู้ให้บริการรองรับในวันเปิด
- ช่องทางติดต่อเรื่องข้อมูลส่วนบุคคลที่เจ้าของประกาศได้และรายละเอียด audience
- สำหรับ rewarded: วิธีพิสูจน์จาก provider ฝั่ง server ที่เชื่อถือได้ มิฉะนั้นยัง OFF
- สำหรับ native: AdMob App ID/Ad Unit ID จริงและแผนที่ตรวจนโยบายแล้ว

ไม่ต้องส่งรหัสผ่าน OTP session token หรือกุญแจส่วนตัวเพื่อยืนยันสถานะเหล่านี้

## เอกสารผู้ให้บริการที่ใช้ทบทวน

- https://support.google.com/adsense/answer/2768340?hl=en — Display บนหน้าเกม
- https://support.google.com/adsense/answer/1346295?hl=en — การวางโฆษณา
- https://developers.google.com/ad-placement/apis/adbreak — types/callbacks/statuses
- https://developers.google.com/ad-placement/docs/signup — สมัคร H5
- https://support.google.com/adsense/answer/13554116?hl=en — certified CMP
- https://support.google.com/adsense/answer/9999955?hl=en — TCF และ Google vendor consent
- https://developer.chrome.com/docs/android/trusted-web-activity — TWA
- https://developers.google.com/ad-placement/docs/example — H5/WebView app integration
- https://developers.google.com/admob/android/ssv — Native SSV
- https://support.google.com/googleplay/android-developer/answer/9857753?hl=en — disruptive ads

ผลอนุมัติจริงขึ้นกับ Google และข้อมูลบัญชีในวันเปิด ไม่อนุมานจากการทดสอบ Mock
