# คู่มือติดตั้งบอท LINE บันทึกรายรับ-รายจ่าย

คู่มือนี้พาตั้งค่าตั้งแต่ต้นจนใช้งานได้ ไม่ต้องเขียนโค้ด ใช้เวลาประมาณ 30-45 นาที ทุกบริการที่ใช้มีแพ็กเกจฟรี

สิ่งที่ต้องมี: บัญชี LINE, บัญชี GitHub (มีโปรเจกต์ `line-spliit` อยู่แล้ว), บัญชี Neon และบัญชี Vercel

## ภาพรวม

1. สร้างบัญชี LINE Official Account และเปิด Messaging API
2. สร้างฐานข้อมูลที่ Neon
3. นำโปรเจกต์ขึ้น Vercel พร้อมตั้งค่า Environment Variables
4. ตั้ง Webhook URL ใน LINE แล้วกด Verify
5. ทดลองใช้งาน

---

## ขั้นที่ 1: สร้าง LINE Official Account และ Messaging API

1. เข้า https://developers.line.biz/console/ แล้วล็อกอินด้วยบัญชี LINE
2. กด "Create a new provider" ตั้งชื่ออะไรก็ได้ (เช่น ชื่อของคุณ)
3. ในหน้า provider กด "Create a Messaging API channel"
   - ถ้าระบบให้สร้าง LINE Official Account ก่อน ให้ทำตามหน้าจอ แล้วกลับมาเปิด Messaging API
   - ใน LINE Official Account Manager (https://manager.line.biz/) ไปที่ "Settings" > "Messaging API" แล้วกด "Enable Messaging API" เลือก provider ที่สร้างไว้
4. กรอกข้อมูลช่อง: ชื่อบอท, คำอธิบาย, หมวดหมู่ แล้วกดสร้าง
5. เปิดช่องที่สร้างใน LINE Developers Console เพื่อเอาค่าสำคัญ 2 ค่า
   - แท็บ "Basic settings" > "Channel secret" คัดลอกเก็บไว้ (คือ `LINE_CHANNEL_SECRET`)
   - แท็บ "Messaging API" เลื่อนลงไปที่ "Channel access token (long-lived)" กด "Issue" แล้วคัดลอกเก็บไว้ (คือ `LINE_CHANNEL_ACCESS_TOKEN`)
6. ในแท็บ "Messaging API" ให้ตั้งค่า
   - "Allow bot to join group chats" ต้องเปิดเป็น "Enabled" (กด "Edit" ข้างหัวข้อนี้ในหน้า LINE Official Account Manager ถ้าหาไม่เจอในคอนโซล)
   - "Auto-reply messages" ต้องปิด (Disabled)
   - "Greeting messages" ต้องปิด (Disabled)
   - ปิดสองอย่างหลังที่ LINE Official Account Manager > "Settings" > "Response settings" ไม่งั้นบอทจะตอบข้อความซ้ำซ้อนกับข้อความอัตโนมัติของ LINE
7. สแกน QR code ในแท็บ "Messaging API" เพื่อเพิ่มบอทเป็นเพื่อนในแอป LINE

เก็บ Channel secret และ Channel access token เป็นความลับ ห้ามโพสต์หรือส่งให้ใคร

---

## ขั้นที่ 2: สร้างฐานข้อมูลที่ Neon

1. เข้า https://neon.tech/ ล็อกอิน แล้วกด "New Project" ตั้งชื่อ เลือก Region ใกล้ไทย (เช่น Singapore) แล้วกด "Create"
2. ในหน้า Dashboard กด "Connect"
3. คัดลอก connection string 2 แบบ
   - เปิดตัวเลือก "Connection pooling" (pooled) แล้วคัดลอก ค่านี้คือ `POSTGRES_PRISMA_URL`
   - ปิด "Connection pooling" (direct) แล้วคัดลอกอีกครั้ง ค่านี้คือ `POSTGRES_URL_NON_POOLING`
   - ทั้งสองค่าขึ้นต้นด้วย `postgresql://` และลงท้ายด้วย `?sslmode=require` (ค่า pooled จะมี `-pooler` อยู่ในชื่อโฮสต์)

---

## ขั้นที่ 3: นำขึ้น Vercel

1. เข้า https://vercel.com/ ล็อกอินด้วย GitHub
2. กด "Add New..." > "Project" แล้วเลือก repository `line-spliit` กด "Import"
3. ก่อนกด "Deploy" เปิดส่วน "Environment Variables" แล้วเพิ่มทีละตัว

| Name | ค่า |
| --- | --- |
| `POSTGRES_PRISMA_URL` | connection string แบบ pooled จาก Neon |
| `POSTGRES_URL_NON_POOLING` | connection string แบบ direct จาก Neon |
| `LINE_CHANNEL_SECRET` | Channel secret จากขั้นที่ 1 |
| `LINE_CHANNEL_ACCESS_TOKEN` | Channel access token (long-lived) จากขั้นที่ 1 |
| `BASE_URL` | URL เว็บของคุณบน Vercel เช่น `https://ชื่อโปรเจกต์.vercel.app` |

   - `BASE_URL` จำเป็นเมื่อเปิดใช้บอท LINE ถ้าไม่ตั้ง ลิงก์ที่บอทส่งใน LINE จะชี้ไปที่ localhost ใช้งานไม่ได้
   - ต้องใช้ชื่อตัวแปรว่า `BASE_URL` เท่านั้น (ไม่ใช่ `NEXT_PUBLIC_BASE_URL`) และไม่ต้องมี `/` ท้าย
   - ยังไม่รู้ชื่อโดเมน? ให้ใช้ชื่อโปรเจกต์ที่ตั้งในหน้านี้ (ช่อง "Project Name") ต่อด้วย `.vercel.app` ถ้าชื่อซ้ำ Vercel จะเติมตัวอักษรให้ ให้ตรวจ URL จริงหลัง deploy แล้วแก้ `BASE_URL` ใน Settings > Environment Variables แล้วกด Redeploy
4. กด "Deploy" แล้วรอจนขึ้น "Congratulations"

หมายเหตุ: ตอน build โปรเจกต์ Spliit จะรัน `prisma migrate deploy` (ผ่าน postinstall) เพื่อสร้างตารางในฐานข้อมูลให้อัตโนมัติ ฐานข้อมูล Neon จึงต้องเข้าถึงได้ตั้งแต่ตอน build ถ้า build ล้มเหลวเรื่องฐานข้อมูล ให้ตรวจว่า `POSTGRES_PRISMA_URL` และ `POSTGRES_URL_NON_POOLING` ใส่ครบและถูกต้อง แล้วกด Redeploy

---

## ขั้นที่ 4: ตั้ง Webhook ใน LINE

1. กลับไป LINE Developers Console > ช่องของคุณ > แท็บ "Messaging API"
2. ที่ "Webhook URL" กด "Edit" ใส่
   `https://<โดเมนของคุณ>/api/line/webhook`
   เช่น `https://ชื่อโปรเจกต์.vercel.app/api/line/webhook` แล้วกด "Update"
3. เปิดสวิตช์ "Use webhook" เป็น ON
4. กดปุ่ม "Verify" ต้องขึ้น "Success"
   - ถ้าไม่สำเร็จ: ตรวจว่า URL สะกดถูก, deploy เสร็จแล้ว, และ `LINE_CHANNEL_SECRET` ใน Vercel ตรงกับ Channel secret (แก้ค่าแล้วต้อง Redeploy)
5. ไม่ต้องเปิด "Webhook redelivery"

---

## ขั้นที่ 5: ทดลองใช้

- แชทส่วนตัว (1:1) กับบอท พิมพ์ `ข้าว 60` ควรได้ข้อความยืนยันการบันทึก
- สร้างกลุ่ม LINE เชิญบอทเข้ากลุ่ม แล้วพิมพ์ `-ข้าว 300`

---

## วิธีใช้งาน

พิมพ์ `วิธีใช้` ในแชทเพื่อดูสรุปคำสั่งได้ตลอด

### แชทส่วนตัว (1:1)

| พิมพ์ | ผลลัพธ์ |
| --- | --- |
| `ข้าว 60` | บันทึกรายจ่าย (ไม่ต้องมีเครื่องหมายนำหน้า) |
| `+เงินเดือน 25000` | บันทึกรายรับ |
| `สรุป` | สรุปเดือนนี้ |
| `สรุป เดือนที่แล้ว` | สรุปเดือนที่แล้ว (ใช้ได้ในแชทส่วนตัว) |
| `ล่าสุด` | ดูรายการล่าสุด |
| `ลบ` | ลบรายการล่าสุดของคุณเอง |
| `ลิงก์` | ลิงก์ดูข้อมูลบนเว็บ |
| `วิธีใช้` | แสดงวิธีใช้ |

### กลุ่ม LINE

ในกลุ่ม ข้อความทั่วไปจะถูกมองข้าม บอทสนใจเฉพาะข้อความที่ขึ้นต้นด้วย `-` หรือ `+` และคำสั่งพิเศษ

| พิมพ์ | ผลลัพธ์ |
| --- | --- |
| `-ข้าว 300` | รายจ่าย |
| `+คืนเงิน 200` | รายรับ |
| `-ข้าว 300 @แอน @บอส` | หารเฉพาะคนที่แท็ก (ต้องใส่แท็กหลังจำนวนเงิน) |
| `-ข้าว 300 @ฉัน @แอน` | `@ฉัน` คือรวมตัวคุณเองในคนที่หาร |
| `/ทริป ภูเก็ต` | เริ่มทริปชื่อ "ภูเก็ต" |
| `/เข้าร่วม` | เข้าร่วมทริป/กลุ่ม |
| `/ออก` | ออกจากทริป/กลุ่ม |
| `/จบทริป` | จบทริป |
| `สรุป` | สรุปยอดของกลุ่ม |
| `ล่าสุด` | ดูรายการล่าสุด |
| `ลบ` | ลบรายการล่าสุดของคุณเอง |
| `ลิงก์` | ลิงก์ดูกลุ่มบนเว็บ |

ส่งหลายรายการในข้อความเดียวได้ โดยพิมพ์ทีละบรรทัด (หนึ่งบรรทัดต่อหนึ่งรายการ)

### รูปแบบจำนวนเงิน

- ตัวเลขธรรมดา `60`
- มีคอมมา `1,200`
- มีทศนิยม `45.50` (ไม่เกิน 2 ตำแหน่ง)
- เลขไทย `๖๐`
- ต่อท้ายด้วย `บาท` หรือ `฿` ได้ เช่น `ข้าว 60 บาท`
- จำนวนเงินต้องมากกว่า 0

---

## ความเป็นส่วนตัว

- ลิงก์ของกลุ่มเป็นลิงก์ลับแบบ Spliit ใครก็ตามที่มีลิงก์ดูข้อมูลกลุ่มนั้นได้ จึงไม่ควรแชร์ลิงก์ให้คนนอกกลุ่ม
- ลิงก์ส่วนตัวของคุณจะถูกส่งในแชท 1:1 เท่านั้น ไม่ส่งในกลุ่ม

---

## ทดสอบในเครื่อง (สำหรับนักพัฒนา)

```
npm install --ignore-scripts
npx prisma generate
npm test
```

ใช้ `--ignore-scripts` เพื่อไม่ให้รัน `prisma migrate deploy` ตอนติดตั้ง (ต้องมีฐานข้อมูล) การทดสอบใช้ mock จึงไม่ต้องมีฐานข้อมูลจริง
