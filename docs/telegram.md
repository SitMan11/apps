## Telegram Notifications (แนวทาง)

### 1) ประเภทการแจ้งเตือน (Event Types)
- `BILLING_CYCLE_START`: เริ่มรอบจดหน่วย (แจ้งหัวหน้า/ทีมจดหน่วย)
- `ROUTE_PROGRESS_DAILY`: สรุปความคืบหน้าประจำวันตามโซน/เส้นทาง
- `INVOICE_OVERDUE`: ค้างชำระเกินกำหนด (รายคน/สรุป)
- `AR_AGING_THRESHOLD`: อายุหนี้เกิน threshold (เช่น 60/90 วัน)
- `ANOMALY_READING`: อ่านมิเตอร์ผิดปกติ (เลขลดลง/เพิ่มขึ้นผิดปกติ)

### 2) ข้อมูลที่ต้องมีเพื่อส่งได้จริง
- Bot token
- chat_id (กลุ่ม/บุคคล) หรือ mapping ตามโซน/บทบาท
- ตารางเก็บ subscription (`NOTIFICATION_SUBSCRIPTION`) + event queue (`NOTIFICATION_EVENT`)

### 3) เทมเพลตข้อความ (ตัวอย่าง)
- ค้างชำระ (รายคน):
  - ผู้ใช้น้ำ: {full_name}
  - เลขมิเตอร์: {meter_no}
  - ยอดค้าง: {amount} บาท
  - เกินกำหนด: {days_overdue} วัน
  - โซน/เส้นทาง: {zone}/{route}

- สรุปความคืบหน้า route:
  - รอบ: {billing_cycle}
  - Route: {route_code} ({route_name})
  - จดแล้ว: {done}/{total}
  - ค้าง: {pending}, ผิดปกติ: {flagged}

### 4) การตั้งเวลา (Scheduler)
ขั้นต่ำ:
- daily summary เวลา 18:00
- overdue reminder ทุกเช้า (เฉพาะที่เกินกำหนด)
ควรทำแบบ:
- job สร้าง event → worker ส่ง → เก็บผลส่ง (sent_at/status/error)

