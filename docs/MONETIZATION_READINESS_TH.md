# ระบบร้านค้าและโฆษณาที่เตรียมไว้

## สถานะเริ่มต้น

ระบบขายเงินจริงยังปิดอยู่จนกว่าเจ้าของจะตั้งค่าผู้ให้บริการและเปิดสิทธิ์ครบทั้งฝั่ง Deployment และแอดมิน ไม่สร้างบัญชีร้านค้า ไม่เรียกเก็บเงิน และไม่ส่งคำขอไปยัง Stripe หรือ Google เพียงเพราะผู้เล่นเปิดเกมหรือเปิดดูสินค้า

ในหน้าบัญชีมี **ร้านของตกแต่ง** พร้อมตัวอย่างสินค้า 3 ชิ้น ได้แก่ `supporter_badge`, `profile_frame_neon`, `profile_frame_ember` สินค้าเป็นตราและกรอบบนการ์ดบัญชี ใช้ได้ถาวร ไม่มีผลต่อความเสียหาย เงิน เพชร ของดรอป พลังงาน หรืออันดับ ราคายังไม่ถูกกำหนดและปุ่มแสดง “เตรียมเปิดจำหน่าย” จนกว่าสินค้านั้นพร้อมขายจริง ผู้มีสิทธิ์สินค้าสามารถใส่หรือถอดได้ แม้ร้านหยุดรับรายการใหม่

## การเปิดร้านในอนาคต

ต้องติดตั้ง migration `0007_commerce.sql` ที่ฐานข้อมูลของสภาพแวดล้อมนั้นก่อน พร้อมเก็บข้อมูลเดิมทั้งหมด Migration เพิ่มเฉพาะตาราง `purchase_intents`, `commerce_events`, `commerce_personalization` และดัชนี ไม่แก้เงิน เพชร สถานะการต่อสู้ หรือรายการสำรองเดิม ใช้ `purchase_entitlements` และ `payment_transactions` เดิมสำหรับสิทธิ์สินค้าและรายการชำระเงิน

ตั้งค่า Worker ฝั่งเกม โดยเก็บกุญแจเป็น Cloudflare Secrets:

| ชื่อ | ความหมาย |
|---|---|
| `COMMERCE_MODE` | `OFF` เป็นค่าเริ่มต้น; ใช้ `TEST` เฉพาะ Staging/Development; Production ต้องเป็น `LIVE` |
| `COMMERCE_APPROVED` | `true` เมื่อบัญชีผู้ให้บริการผ่านการอนุมัติและรับชำระได้จริง |
| `COMMERCE_LEGAL_READY` | `true` หลังเจ้าของจัดทำเงื่อนไขร้านค้า การคืนเงิน ช่องทางช่วยเหลือ ความเป็นส่วนตัว และระยะเวลาเก็บรายการตามธุรกิจจริงแล้ว |
| `STRIPE_SECRET_KEY` | Secret key ที่ตรงโหมด `sk_test_…` หรือ `sk_live_…`; ห้ามส่งสู่ Browser/Repository |
| `STRIPE_WEBHOOK_SECRET` | Secret ของ webhook endpoint นี้; ห้ามใช้ key ของ endpoint อื่น |
| `STRIPE_PRICES_JSON` | JSON ฝั่งเซิร์ฟเวอร์ผูก product ID กับ Stripe Price ID, สกุลเงิน และยอดหน่วยย่อย |
| `game_configuration.purchasesEnabled` | เจ้าของเปิดจากแอดมินหลังหน้า readiness ยืนยันว่าการตั้งค่าผู้ให้บริการครบ |

ตัวอย่างโครงสร้างราคาเท่านั้น ไม่ใช่ราคาที่เปิดขายจริง:

```json
{
  "supporter_badge": { "priceId": "price_FROM_STRIPE", "currency": "thb", "amountMinor": 9900 },
  "profile_frame_neon": { "priceId": "price_FROM_STRIPE_NEON", "currency": "thb", "amountMinor": 4900 }
}
```

จำนวนเป็นหน่วยสตางค์/เซนต์ รองรับ THB และ USD ขณะนี้ ร้านไม่เปิดคูปอง ภาษีอัตโนมัติ หรือจำนวนสินค้ามากกว่า 1 ชิ้นต่อรายการ เพราะยอดและ SKU ต้องตรงราคาที่เซิร์ฟเวอร์รับรองทุกประการ การเปลี่ยนรูปแบบภาษี/ราคาในอนาคตต้องเพิ่มการตรวจสอบและทดสอบก่อน

Webhook: `POST /api/payments/stripe/webhook` โดยสมัครเหตุการณ์ `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` ต้องทดสอบ Stripe sandbox จริงและการส่งซ้ำ/คืนเงินก่อนเปิด LIVE ระบบไม่ถือหน้า success หรือข้อความจาก Browser เป็นหลักฐานชำระเงิน

## ขั้นตอนและการคงสภาพข้อมูล

1. ผู้เล่นกดสินค้าและยืนยันเปิดหน้าชำระเงิน เซิร์ฟเวอร์ตรวจ session, CSRF, Player ID, สิทธิ์เดิม และราคาเซิร์ฟเวอร์ สร้าง intent ที่มีอายุ 35 นาที จำกัดการสร้างใหม่ 5 รายการต่อบัญชีใน 24 ชั่วโมง และมีรายการค้างของสินค้าชนิดเดียวได้เพียงรายการเดียว
2. Stripe Checkout ใช้ idempotency key จาก intent เดิม ถ้าเน็ตหลุด การลองซ้ำใช้ intent เดิมและราคาเดิม ไม่สร้าง session ชำระเงินซ้ำ ไม่รับ URL redirect หรือราคาจากผู้เล่น
3. Webhook ตรวจ HMAC-SHA256 บน raw body เดิมและ timestamp ±5 นาที จากนั้นเรียก Stripe API ที่ URL ตายตัวเพื่อตรวจ session, payment status, SKU, จำนวน, สกุลเงิน, ยอด, intent และสภาพแวดล้อม บัญชี Staging ใช้สิทธิ์ทดสอบข้ามไป Production ไม่ได้
4. บันทึก receipt และสิทธิ์ใน D1 batch เดียว เหตุการณ์หรือคำขอซ้ำให้สิทธิ์ครั้งเดียว ไม่มีการแก้ wallet หรือคะแนนอันดับ
5. Refund รวมถึงการคืนบางส่วน หรือ dispute จะเพิกถอนสิทธิ์สินค้าที่ผูกกับการชำระเงินนั้น การมาถึงช้าของเหตุการณ์ “จ่ายแล้ว” ไม่ทำให้สิทธิ์ที่เพิกถอนกลับมาเอง คืนสิทธิ์หลังการแก้ dispute ต้องมีงานตรวจสอบของเจ้าของแยกต่างหาก
6. ปิดสวิตช์รับรายการใหม่แล้ว webhook ของรายการที่จ่ายไปก่อนยังทำงานได้ อย่าลบ Secrets ขณะยังมีรายการค้าง ผู้เล่นที่ลบบัญชีจะไม่ถูกสร้างกลับจาก webhook: ข้อมูลเข้าสู่ระบบถูกลบตามเดิม สิทธิ์ถูก cascade และ intent เปลี่ยนเป็น `review` โดยไม่เก็บชื่อ อีเมล หรือเลขบัตร

ตารางรายการซื้อไม่ได้ตัดทิ้งตามอายุอัตโนมัติ เพื่อรักษาหลักฐานการชำระเงินและคืนเงิน เจ้าของต้องกำหนดระยะเวลาเก็บข้อมูลและการลบตามข้อกำหนดธุรกิจจริงก่อนเปิดรับเงิน หากเปิดธุรกิจระยะยาวควรเพิ่มนโยบายเก็บ/ย่อข้อมูลที่คงความสามารถตรวจ receipt ซ้ำไว้

## โฆษณา

Google H5 Ad Placement API ที่มีอยู่รองรับโฆษณาสมัครใจระหว่างพักที่ฐาน พร้อมพักเกมและเสียง คืนสภาพเดิมหลังโฆษณาปิด และเล่นต่อได้เมื่อไม่มีโฆษณา เพิ่มช่วงพักคำขอโฆษณา LIVE อย่างน้อย 10 นาทีต่อ instance ของหน้าเกม รวมถึงคำขอที่ไม่มีโฆษณา เพื่อลดการร้องขอซ้ำ ช่วงพักนี้เป็นกติกาหน้าจอ ไม่ใช่หลักฐานรับชมและไม่ใช่เพดานค่าใช้จ่ายบัญชี

การเปิดจริงต้องมี `ADS_MODE=LIVE`, `ADS_PROVIDER=google-h5`, `ADS_APPROVED=true`, `ADS_PRIVACY_READY=true`, `ADS_PUBLISHER_ID=ca-pub-…` ที่ถูกต้อง และเจ้าของเปิด `adsMode=LIVE` กับ placement `return_to_base` ในแอดมิน โดย `ADS_PRIVACY_READY` หมายถึงตั้งค่าความเป็นส่วนตัว/การยินยอมตามผู้ให้บริการและผู้ชมจริงเรียบร้อยแล้ว ต้องเผยแพร่และตรวจ `ads.txt` ตามค่าที่ผู้ให้บริการออกให้ก่อนเปิดรายได้

ไม่เปิดโบนัสเงิน เพชร ไอเทม หรือพลังงานจาก callback ใน Browser ระบบ Google H5 ที่เชื่อมไว้นี้ยังไม่มีตัวตรวจรางวัลจากผู้ให้บริการบนเซิร์ฟเวอร์ แม้ผู้ให้บริการรายอื่นอาจมี SSV ก็ต้องเพิ่ม adapter ตามเอกสารจริง ทดสอบ signature, claim, quota และการให้รางวัลครั้งเดียวก่อน จึงยังคืน `rewardVerificationAvailable=false` และ `rewardedEconomy=false` อย่างตรงไปตรงมา

## การตรวจที่ทำได้โดยไม่ผูกผู้ให้บริการจริง

`node --test tests/commerce.test.js tests/advertisements.test.js tests/online-server.test.js` ตรวจฐาน D1 แยก: duplicate/concurrent callbacks, ยอด/สกุลเงิน/SKU/intent ไม่ตรง, ลายเซ็นปลอม, raw body ถูกแก้, timestamp เก่า/อนาคต, สภาพแวดล้อมผิด, refund ก่อนและหลังรับสินค้า, สิทธิ์คนละบัญชี, webhook หลังลบบัญชี และ wallet ไม่เปลี่ยน

Playwright ใน `tests/online-account.spec.js` ตรวจหน้าร้าน ปุ่มที่ยังซื้อไม่ได้ การแสดงกรอบ/ตราที่บัญชีมีจริง และการหายไปเมื่อสิทธิ์ถูกเพิกถอน รวมถึงจอเล็ก ข้อมูลผู้ให้บริการในชุดทดสอบเป็น fixture เท่านั้น ผลทดสอบนี้ไม่ใช่การรับเงินจริงหรือการอนุมัติ merchant

## เอกสารผู้ให้บริการที่ใช้

- Stripe fulfillment: https://docs.stripe.com/checkout/fulfillment
- Stripe webhook signature/retries: https://docs.stripe.com/events/manage-webhook-endpoints
- Google H5 Ad Placement API: https://developers.google.com/ad-placement/apis

## บันทึกการเตรียม AdSense วันที่ 12 ธันวาคม 2026

ผู้ใช้แจ้ง Publisher ID `pub-7010717484217313` และได้เตรียมรูปแบบ Client ID `ca-pub-7010717484217313` สำหรับตรวจยืนยันกับรหัสที่ Google ออกให้บนเว็บไซต์จริงภายหลัง โดยบัญชี AdSense ยังไม่พร้อมแสดงโฆษณา, เว็บไซต์ยังไม่ได้รับการยอมรับ และยังไม่สมัคร H5 Games Ads.

- หน้าแรกมี `<meta name="google-adsense-account" ...>` ที่ไม่โหลดสคริปต์โฆษณา ใช้เตรียมยืนยันความเป็นเจ้าของเว็บไซต์. ดู https://support.google.com/adsense/answer/7584263
- `ads.txt` ที่ root หลัง build เป็นบรรทัดมาตรฐานของ Google: `google.com, pub-7010717484217313, DIRECT, f08c47fec0942fa0`. ข้อความนี้สร้างจากรูปแบบอย่างเป็นทางการและ Publisher ID ที่ผู้ใช้รายงาน **ไม่ใช่ไฟล์ ads.txt ที่คัดลอกจากบัญชี Google** ต้องเปรียบเทียบอีกครั้งเมื่อ Google ออกให้. ดู https://support.google.com/adsense/answer/12171612
- ใส่ `ADS_PUBLISHER_ID` ใน Production Worker config แล้ว. **ยังคง** `ADS_MODE=OFF`, `ADS_APPROVED=false`, `ADS_PRIVACY_READY=false`; Staging ไม่ใส่ publisher เพื่อแยกการทดสอบ. ไม่มีการยิง LIVE ads และไม่มีการให้เงินจริง/เงินในเกมจากโฆษณา.
- Google รับการเพิ่มเว็บไซต์จาก root domain ปกติ ไม่รับ subdomain ทั่วไปยกเว้น Host Partner. Cloudflare `*.pages.dev` ยังคงเป็น subdomain จึงไม่ควรสร้าง Pages เป็นทางแก้ AdSense โดยไม่มีหลักฐานว่าจะได้รับอนุมัติ. ดู https://support.google.com/adsense/answer/2784438
- **ห้ามเปลี่ยน GAME_ORIGIN/APP_ORIGIN หรือ redirect ผู้ใช้เดิมก่อนพร้อม** เพราะ OAuth callback, cookies, session, Google origin, Turnstile, CORS, Cache Storage/IndexedDB, เซฟ Legacy และ Android TWA จะได้รับผลกระทบ. ไม่ย้ายฐาน D1/DO ไม่สร้างแอปใหม่ในงานนี้.
- เมื่อเจ้าของมีโดเมนหลักที่ลงทะเบียนและควบคุม DNS ได้ ให้ชี้ Custom Domain ไปยัง Worker เดิม ทดสอบหน้าเกม, `/ads.txt` แบบ HTTP 200 text/plain, HTML ownership meta, login ทั้งสองผู้ให้บริการ, session และ rollback. หากจะให้เกมเริ่มใช้ hostname ใหม่นั้น ต้องปรับและทดสอบ OAuth/APP_ORIGIN/TWA รวมถึง Digital Asset Links และอาจต้องออก APK รุ่นใหม่. อย่าเปลี่ยนอย่างเงียบ ๆ.
- ผู้ดำเนินการต้องระบุช่องทางติดต่อ/นโยบายข้อมูลที่ถูกต้อง และตั้งค่า consent/CMP ก่อนให้เจ้าของเปิด approval/Privacy Ready. เมื่อ Google ยืนยัน Sites → Ready และอนุมัติ H5 Games Ads แล้ว จึงทดสอบโฆษณาบน Staging ตามข้อกำหนดผู้ให้บริการ ก่อนเปิด LIVE.

สถานะการส่งมอบนี้คือเตรียม source และการยืนยันเว็บไซต์ในอนาคตเท่านั้น ไม่มีการอนุมัติจาก Google, ไม่มีโดเมนใหม่ และไม่มีรายได้จริง.
