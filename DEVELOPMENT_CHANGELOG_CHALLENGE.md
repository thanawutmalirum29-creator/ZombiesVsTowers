# Development Update — Challenge Mode 1.0

พัฒนาต่อจาก Prestige Phase ตามลำดับ Roadmap โดยเพิ่ม Challenge Mode แบบ server-authoritative

## Challenge ที่เพิ่ม
- One Tower — ใช้ป้อมได้เพียงชนิดเดียว
- No Upgrade — ห้ามอัปเกรดป้อม
- Speedrun — ผ่าน 10 เวฟภายใน 180 วินาที

## ระบบ
- GET `/api/challenges` อ่านรายการและสถานะ Challenge
- POST `/api/challenges/start` เริ่ม Challenge
- POST `/api/challenges/abandon` ยกเลิก Challenge
- Challenge progress เก็บใน `players.challenge_session`
- Server ตรวจข้อจำกัดการวาง/อัปเกรดป้อม
- Server ตรวจเวลาของ Speedrun
- ครบ 10 เวฟรับเงิน/เพชรเป็นรางวัลทันที
- ถ้าเวฟแพ้หรือหมดเวลา Challenge จะจบและไม่ได้รางวัล Completion
- Reward multiplier ไม่ถูกใช้กับเงินรายตัว เพื่อป้องกันการเริ่ม Challenge แล้วกดยกเลิกเพื่อฟาร์มรางวัล
- เพิ่ม Challenge UI ใน Profile และแสดงสถานะบน HUD

## Balance
รางวัล Completion: 1,000–1,800 Money และ 5–10 Diamonds ตาม Challenge

## Validation
- JavaScript syntax check ผ่านทุกไฟล์
- Database migration ใช้ `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`


## Challenge Mode 2.0 — Score & Leaderboard
- เพิ่มคะแนน Challenge แบบ server-authoritative
- บันทึก Best Score แยกตาม Challenge ต่อผู้เล่น
- Tie-break: คะแนนสูงกว่า > เวลาน้อยกว่า > player id
- เพิ่ม `GET /api/challenges/leaderboard?id=...` Top 100
- เพิ่ม `GET /api/challenges/leaderboard/me?id=...`
- Challenge สำเร็จจะแจ้ง `score`, `isNewBest`, `bestScore`
- เพิ่ม UI ตารางคะแนน Top 10 และอันดับของผู้เล่น
- เพิ่ม `players.challenge_best` JSONB พร้อม migration ที่รันซ้ำได้
- XSS-safe สำหรับชื่อผู้เล่นใน leaderboard
