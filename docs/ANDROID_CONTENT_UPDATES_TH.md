# อัปเดตในเกมและอัปเดตแอป Android

## แยกการอัปเดตสามชนิด

| ชนิด | ตัวอย่าง | วิธีอัปเดต |
| --- | --- | --- |
| เนื้อหาเกม | JavaScript ระบบเกม, UI/CSS, กติกาฝั่ง client, รูป, เสียง, แผนที่, รายการสินค้า | เผยแพร่ Content Release ที่ลงลายเซ็นเดิม ผู้เล่นดาวน์โหลดเฉพาะไฟล์ใหม่หรือไฟล์ที่เปลี่ยนผ่านหน้าดาวน์โหลดในเกม |
| ตัวเปิดเว็บ | ระบบตรวจลายเซ็น, Service Worker, ขั้นตอนดาวน์โหลด/กู้คืน | เผยแพร่เว็บ bootstrap และโหลดหน้าใหม่ ไม่ใช้เลข Android versionCode |
| ตัวแอป Android | ความสามารถ native, permission, Android SDK, ตัวเชื่อม browser | สร้าง APK/AAB รุ่นใหม่ด้วย applicationId และกุญแจเดิม เพิ่ม versionCode และส่งผ่านช่องทางติดตั้งเดิม |

แอป Android นี้ใช้ Trusted Web Activity/Custom Tabs ให้ browser เป็นผู้แสดงผลและจัดการ OAuth ไม่ได้ฝัง WebView ที่รับ JavaScript bridge หรือคัดลอก cookie การอัปเดต UI, ระบบเกมและแพ็กภาพตามปกติจึงไม่ต้องสร้าง APK ใหม่ทุกครั้ง ฝั่งเซิร์ฟเวอร์ยังต้อง deploy รุ่นที่เข้ากันได้เมื่อกติกาหรือ API เปลี่ยน

`APP_BUILD`/`APP_VERSION` และ `manifest.appBuildMin` เป็นรุ่น **ตัวเปิดเว็บ** เท่านั้น ห้ามใช้เป็นหลักฐานว่าเครื่องติดตั้ง APK รุ่นใด

## การดาวน์โหลดขนาดเล็กและขนาดใหญ่

ระบบตรวจ ES256 ของ manifest แล้วตรวจ SHA-256 และจำนวน bytes ของทุกไฟล์ก่อนเปิดชุดใหม่ ใช้ไฟล์เดิมตาม hash ได้แม้ไฟล์ย้ายแพ็ก จึงไม่ดาวน์โหลดทั้งเกมซ้ำเมื่อแก้ UI เพียงไม่กี่ไฟล์

มีปุ่มพักและดาวน์โหลดต่อ ไฟล์ที่ตรวจครบแล้วอยู่ใน CacheStorage ส่วนไฟล์ที่ขาดช่วงเก็บใน IndexedDB และใช้ HTTP Range/If-Range เมื่อเซิร์ฟเวอร์รองรับ หากเซิร์ฟเวอร์ไม่รองรับ Range หรือ ETag เปลี่ยน จะเริ่มไฟล์นั้นใหม่และตรวจ hash ทั้งไฟล์เสมอ

ไฟล์ใหญ่ตั้งแต่ 8 MiB หรืออุปกรณ์ที่เปิด Save-Data/เครือข่าย 2G ใช้การดาวน์โหลดพร้อมกันหนึ่งไฟล์ เพื่อลดหน่วยความจำ ไฟล์ทั่วไปใช้ได้สูงสุดสามไฟล์ การบันทึก partial ของไฟล์ใหญ่ขยายช่วง checkpoint ให้ไม่เขียนไฟล์ที่โตขึ้นซ้ำทุก 512 KiB; ไฟล์ 64 MiB ใช้ช่วง 4 MiB ส่วนที่ยังไม่ถึง checkpoint อาจต้องดาวน์โหลดใหม่หลังปิด process

ขอบเขตที่ตรวจอยู่คือ 64 MiB ต่อไฟล์, 512 MiB ต่อ release, สูงสุด 2,000 ไฟล์และ 32 แพ็ก จัดทรัพยากรใหญ่เป็นหลายไฟล์ภายในขอบเขตนี้ ห้ามเพิ่มเพดานโดยไม่ตรวจ RAM, พื้นที่ว่างและอุปกรณ์จริง เว็บแสดง bytes ที่ต้องโหลดและพื้นที่ว่างประมาณจาก browser ก่อนเริ่ม แพ็กทั้งหมดใน release ยังต้องครบก่อนเปิดเล่น ไม่ได้อ้างว่ามีการโหลดแพ็กตามด่านแบบอิสระ

แคชไม่ใช่ข้อมูลบัญชี authoritative การล้างแพ็กเก่าไม่ลบข้อมูลผู้เล่น, session หรือฐาน Production การขาดเครือข่ายยังพักเกมแข่งขันจนตรวจเซิร์ฟเวอร์และซิงก์บัญชี/การต่อสู้สำเร็จ

## การเปิดใช้และการกู้คืน

การดาวน์โหลดใหม่ไม่เปลี่ยน active pointer จนทุกไฟล์ผ่านการตรวจครบ การสลับ active/previous เกิดใน IndexedDB transaction เดียว เมื่อ runtime ใหม่เริ่มไม่ได้ สามารถคืน pointer ไปชุดก่อนที่ตรวจครบแล้วได้ โดยยังเก็บ highest sequence ป้องกัน manifest ย้อนรุ่น

การคืนชุดเก่าไม่ทำให้เล่นออนไลน์กับกติกาเก่าที่เซิร์ฟเวอร์ไม่ยอมรับ ระบบออนไลน์ตรวจ API, ruleset และ Content Version ทุกครั้งตามเดิม แต่ข้อมูลครบชุดเก่าและข้อมูลผู้เล่นยังไม่ถูกทิ้งเพียงเพราะการอัปเดตล้มเหลว

## ตรวจความเข้ากันได้ของ Android

ไฟล์ `/assets/native-compatibility.json` เป็นไฟล์ภายในรายการที่ลงลายเซ็น ใช้ schema แยกจาก web bootstrap:

```json
{
  "schema": 1,
  "applicationId": "com.zombiesvstowers.game",
  "nativeMinVersionCode": 1,
  "nativeMinProtocolVersion": 0,
  "latestVersionCode": 1,
  "downloads": { "direct": null, "play": null }
}
```

ตัวเปิดตรวจ hash ของไฟล์นี้ก่อนโหลดแพ็กเกมหรือเปลี่ยน active pointer เมื่อเวอร์ชัน native ต่ำกว่าขั้นต่ำ จะแสดงให้อัปเดต **ตัวแอป Android**; เมื่อเฉพาะ web bootstrap เก่า จะแสดง **โหลดตัวเปิดเว็บล่าสุด**; เมื่อเป็น UI/เกม/ทรัพยากรตามปกติ จะแสดง **อัปเดตข้อมูลภายในเกม**

Android รุ่นใหม่ส่ง versionCode, protocol version และช่องทางติดตั้งผ่าน query ที่สร้างจากค่าที่คอมไพล์ไว้ ตัวเปิดเว็บอ่านแล้วลบออกจาก URL ทันที เก็บเฉพาะข้อมูล UX นี้ใน sessionStorage ของแท็บเพื่อให้ OAuth กลับมาแล้วไม่สูญเสียบริบท ไม่มีรหัสผ่าน, token หรือข้อมูลส่วนบุคคลใน hint

**Hint นี้ไม่ใช่ attestation** ผู้ใช้แก้ URL/JavaScript ได้ จึงไม่มีการนำไปให้สิทธิ์บัญชี, รางวัล, การชำระเงิน หรือสิทธิ์ native การรักษาความปลอดภัยยังอยู่ที่เซิร์ฟเวอร์และ OS

APK เดิมไม่รายงาน versionCode ถ้า browser ส่ง Android referrer มา ระบบแสดงว่าไม่ทราบรุ่นจริง; ถ้าไม่มีทั้ง hint และ referrer จะไม่สามารถแยกจากผู้เล่นเว็บธรรมดาได้ ห้ามเดาว่าเป็น APK รุ่นล่าสุดจาก `APP_BUILD` รุ่นปัจจุบันยังยอมรับ native version 1/protocol 0 จึงไม่บังคับติดตั้งใหม่โดยไม่จำเป็น หากเพิ่ม native minimum ในอนาคต บริบท Android ที่ไม่ทราบรุ่นต้องตรวจตัวแอปใหม่ก่อน ส่วนผู้เล่นเว็บไม่ถูกบังคับติดตั้ง APK

## ช่องทางส่งอัปเดต native

- ติดตั้งจาก Google Play: ใช้ URL HTTPS ของ Play Store สำหรับ package นี้เท่านั้น ไม่เสนอ APK ภายนอกเป็น fallback
- ติดตั้ง APK โดยตรง: ใช้ asset `.apk` ของ GitHub Release ใน repository `thanawutmalirum29-creator/ZombiesVsTowers` ที่ระบุ tag และ filename แน่นอน พร้อม SHA-256 ที่ตรวจแล้ว
- ไม่ทราบช่องทางติดตั้ง: ไม่เดาว่าติดตั้งโดยตรงและไม่แสดงปุ่ม APK ภายนอกโดยอัตโนมัติ

ไม่มี permission `REQUEST_INSTALL_PACKAGES`, การติดตั้งเงียบ, หรือการดาวน์โหลด dex/JAR/.so มาแทน native app ปุ่มเปิดช่องทางดาวน์โหลดที่ลงนโยบายไว้เท่านั้น Android/browser เป็นผู้ให้ผู้ใช้ยืนยันการติดตั้งและตรวจ signing identity

ก่อนใส่ URL ใน policy ต้องสร้างและตรวจ APK จริง อัปโหลด release ที่เข้าถึงได้ ตรวจ SHA-256, certificate และ versionCode แล้วจึงกำหนด `latestVersionCode` และรายการ `downloads` พร้อมลงลายเซ็น Content Release ใหม่ ค่า `null` แสดงว่ายังไม่มีช่องทางที่ตรวจแล้ว ไม่ใช่ URL ตัวอย่างที่ผู้เล่นกดแล้วเสีย

APK release ยังคง package `com.zombiesvstowers.game` และ certificate เดิม Android รุ่นที่เพิ่ม compatibility hint ใช้ versionCode 2 / versionName 2.0.3 และ native protocol 1 การใช้ upload key ของ Play ไม่แทนกุญแจที่ลงนาม APK สำหรับอัปเดตการติดตั้งเดิม

## หลักฐานที่ต้องตรวจเมื่อเผยแพร่

ทดสอบ signature/hash/antirollback, ขาดเครือข่าย, pause/resume, พื้นที่ไม่พอ, updateล้มเหลวและ active pointer เดิม, browser ที่ไม่มี native hint, native ที่ต่ำกว่า minimum และช่องทาง Play/direct แยกกัน การทดสอบ browser fixture ไม่แทนการติดตั้ง APK บนอุปกรณ์ Android จริงหรือหลักฐานอนุมัติจาก Google Play

เอกสารหลักของแพลตฟอร์ม:

- การส่งข้อมูลจาก TWA ผ่าน query และการลบข้อมูลออกจาก URL: https://developer.chrome.com/docs/android/trusted-web-activity/query-parameters
- การอัปเดต native app กับ interpreted browser code: https://support.google.com/googleplay/android-developer/answer/16559646

ข้อกำหนดของ Play อาจเปลี่ยน ก่อนเผยแพร่ผ่าน Play ต้องตรวจนโยบายการชำระเงิน โฆษณา และการอัปเดตของช่องทางนั้นอีกครั้ง การรองรับเว็บ checkout ไม่ได้ยืนยันว่าเปิด Stripe checkout ในแอปที่เผยแพร่ผ่าน Play ได้ทุกตลาด
