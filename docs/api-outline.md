## API Outline (แนวทาง)

เอกสารนี้เป็น “สัญญาเบื้องต้น” ระหว่าง frontend/backend เพื่อให้ทีมแตกงานทำได้เร็ว (สามารถปรับได้ตามสแต็กจริง)

### 1) Auth / Users / RBAC
- `POST /api/auth/login` → token/session
- `POST /api/auth/logout`
- `GET /api/me`
- `GET /api/users` / `POST /api/users`
- `PATCH /api/users/{id}` (activate/deactivate/reset password)
- `GET /api/roles` (role_key + permissions)

### 2) Master Data
#### Org / Tariff
- `GET /api/org-units`
- `GET /api/tariff-plans` / `POST /api/tariff-plans`
- `POST /api/tariff-plans/{id}/tiers`

#### Zone / Route
- `GET /api/zones` / `POST /api/zones`
- `GET /api/routes?zoneId=...` / `POST /api/routes`
- `POST /api/routes/{id}/resequence` (ปรับลำดับในเส้นทาง)

### 3) Customers / Meters
- `GET /api/customers` (search + filter zone/route/status)
- `POST /api/customers`
- `GET /api/customers/{id}`
- `PATCH /api/customers/{id}` (ย้ายโซน/เส้นทาง, เปลี่ยนสถานะ)
- `POST /api/customers/{id}/meters` (ติดตั้ง/เปลี่ยนมิเตอร์)

### 4) Meter Reading (จดหน่วย)
- `POST /api/route-assignments` (สร้างงานจดหน่วยตามรอบบิล)
- `GET /api/route-assignments?billingCycle=YYYY-MM-DD&zoneId=...`
- `PATCH /api/route-assignments/{id}` (start/finish/cancel)
- `GET /api/route-assignments/{id}/readings`
- `POST /api/readings` (บันทึกจดหน่วย)
- `PATCH /api/readings/{id}` (แก้ไขต้องมี reason + audit)

### 5) Billing / Invoices
- `POST /api/invoices/generate` (จาก readings + รอบบิล + tariff)
- `GET /api/invoices` (filter: period/status/zone/route)
- `GET /api/invoices/{id}`
- `POST /api/invoices/{id}/issue` (lock เลขที่เอกสาร + QR)
- `POST /api/invoices/{id}/void` (ต้องมีสิทธิ์ + reason)
- `GET /api/invoices/{id}/print` (PDF)

### 6) Payments / Receipts
- `POST /api/payments` (สร้างรับชำระ + allocate ไป invoices)
- `GET /api/payments` (filter method/date/status)
- `GET /api/payments/{id}`
- `GET /api/payments/{id}/print-receipt` (PDF)
- (Optional) `POST /api/webhooks/ktb` (หากมี callback/statement feed)

### 7) Notifications (Telegram)
- `POST /api/notifications/test` (ส่งทดสอบ)
- `POST /api/notifications/schedule` (ตั้ง job เตือน)
- `GET /api/notifications/events` (ดูสถานะส่ง)

### 8) Reports
- `GET /api/reports/usage/monthly?year=YYYY&zoneId=...`
- `GET /api/reports/usage/yearly?from=YYYY&to=YYYY`
- `GET /api/reports/ar-aging`
- `GET /api/reports/forms/p17?period=...`
- `GET /api/reports/forms/p31?period=...`
- `GET /api/reports/forms/p32?period=...`
- `GET /api/reports/forms/p41-1?period=...`

### 9) Maps
- `GET /api/maps/customers` (geojson: points + status)
- `GET /api/maps/routes/{id}` (line/path + customers)
- `GET /api/maps/delinquent` (geojson + aging)

### 10) Audit/Logs
- `GET /api/audit-logs?entityType=...&entityId=...`

