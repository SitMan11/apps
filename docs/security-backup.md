## Security / Backup / Audit (แนวทาง)

### 1) Authentication
- เก็บรหัสผ่านแบบ hash (เช่น bcrypt/argon2) พร้อม salt
- บังคับนโยบายรหัสผ่านขั้นต่ำ + lockout/rate limit การเดารหัส
- session/token มีอายุและสามารถ revoke ได้

### 2) Authorization (RBAC)
ตัวอย่าง permission groups:
- `customer:read/write`
- `reading:read/write/override`
- `invoice:generate/issue/void`
- `payment:record/reverse`
- `report:read/export`
- `admin:users/roles/settings`

แนวทาง:
- ใช้ `role_key` + mapping permissions (เก็บใน DB หรือ config)
- หน้าจอสำคัญ (void invoice/reverse payment) ต้อง require permission เฉพาะ

### 3) Audit Log
ต้อง log อย่างน้อย:
- login/logout/fail login
- create/update/delete สำหรับ customer/meter/reading/invoice/payment
- เปลี่ยนสถานะบิล/ยกเลิกใบเสร็จ
ฟิลด์แนะนำ (ดู `AUDIT_LOG`):
- user_id, action, entity_type, entity_id, timestamp, ip, detail_json

### 4) Data Integrity / Accounting Controls
- ใช้ database transaction สำหรับ:
  - ออกบิล (generate + issue)
  - รับชำระ (payment + allocations)
- ป้องกันเลขเอกสารซ้ำด้วย unique constraint
- การแก้ตัวเลขเงินหลังออกเอกสาร: ทำผ่าน “เอกสารแก้ไข/ยกเลิก” ไม่แก้ทับ (ถ้าหน่วยงานต้องการความเข้มงวด)

### 5) Backup/Restore
ขั้นต่ำ:
- nightly backup (เก็บอย่างน้อย 7–30 วัน)
- ตรวจสอบผลสำรอง (ส่งแจ้งเตือนเมื่อ backup fail)
- ทดสอบกู้คืนเป็นระยะ (รายเดือน/รายไตรมาส)

ตัวชี้วัด:
- RPO (ยอมเสียข้อมูลย้อนหลังได้กี่ชั่วโมง)
- RTO (ยอมให้ระบบหยุดได้กี่ชั่วโมง)

### 6) Privacy/PDPA (ถ้าเข้าข่าย)
- จำกัดการเห็นข้อมูลส่วนบุคคลตามบทบาท
- บันทึกการเข้าถึงข้อมูลสำคัญ (audit)
- การส่งออกข้อมูลต้องมีสิทธิ์และ traceable

