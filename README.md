## Smart City – ระบบค่าน้ำประปา + ค่าขยะ (MVP)

ระบบต้นแบบแบบออนไลน์ (เว็บ) สำหรับชุมชน/เทศบาล เพื่อ:
- จัดเก็บข้อมูลผู้ใช้น้ำ/ขยะ + โซน/เส้นทาง + พิกัด GIS
- จดหน่วยน้ำ
- ออกใบแจ้งหนี้ (ประจำเดือน/ลูกหนี้ค้างชำระ) แบบมีรายการ (น้ำ/ขยะ/อื่นๆ)
- รับชำระหลายช่องทาง (QR/เงินสด/โอน/แอป/เซเว่น)
- พิมพ์บิลเป็น PDF + QR เป็นภาพ
- ออกรายงาน export เป็น PDF/CSV/Excel (XLSX)
- โครงแจ้งเตือนผ่าน Telegram + สั่งสแกนลูกหนี้ค้างชำระได้

### ติดตั้ง/รัน

```bash
npm install
cp .env.example .env
npm start
```

เปิดเว็บ: `http://localhost:3000/`

### บัญชีเริ่มต้น

ถ้าฐานข้อมูลว่าง ระบบจะสร้างผู้ใช้ `admin` อัตโนมัติจากค่าใน `.env`:
- `ADMIN_INIT_USERNAME`
- `ADMIN_INIT_PASSWORD`

ฐานข้อมูลอยู่ที่ `data/app.db`

### API ที่สำคัญ (สรุป)

- `POST /api/auth/login`
- `GET /api/customers`
- `POST /api/customers`
- `POST /api/readings`
- `POST /api/invoices`
- `GET /api/invoices/:id`
- `GET /api/invoices/:id/pdf`
- `GET /api/invoices/:id/qr.png`
- `POST /api/payments`

### รายงาน (PDF/CSV/XLSX)

- `GET /api/reports/customers?format=xlsx|csv|pdf&zoneId=...`
- `GET /api/reports/collections?format=xlsx|csv|pdf&from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/reports/arrears?format=xlsx|csv|pdf&asOf=YYYY-MM-DD`

### ตั้งค่าใบแจ้งหนี้ (หัวเอกสาร/ผู้ลงนาม)

- `PUT /api/settings/invoice_template_monthly`
- `PUT /api/settings/invoice_template_arrears`

ตัวอย่าง payload:

```json
{
  "title": "ใบแจ้งหนี้ค่าน้ำประปาและค่าขยะ",
  "subtitle": "เทศบาล/อบต. ...",
  "signerName": "นาย/นาง ...",
  "signerTitle": "ปลัดเทศบาล/ผู้มีอำนาจ",
  "footerNote": "กรุณาชำระเงินภายในกำหนด"
}
```

### Telegram (โครง)

- `POST /api/telegram/subscribe` (admin/manager)
- `POST /api/telegram/test` (admin/manager)
- `POST /api/jobs/notify-overdue` (admin/manager)

ต้องตั้งค่า:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_DEFAULT_CHAT_ID` (ถ้าต้องการ)

### Backup ฐานข้อมูล (โครง)

- `POST /api/admin/backup` (admin)

ไฟล์ backup จะอยู่ที่ `data/backups/`

