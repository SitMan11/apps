## Data Model / ERD (แนวทาง)

เอกสารนี้เป็น “แบบข้อมูลกลาง” เพื่อรองรับงานทะเบียนผู้ใช้น้ำ → จดหน่วย → ออกบิล → รับชำระ → รายงาน/แผนที่/แจ้งเตือน

### 1) ค่าคงที่/สถานะที่ควรใช้ (Enums)
- `customer_status`: `ACTIVE` (ปกติ), `CANCELLED` (ยกเลิก), `DELINQUENT` (ค้างชำระ)
- `meter_reading_status`: `DRAFT`, `SUBMITTED`, `VERIFIED`, `FLAGGED`
- `invoice_status`: `DRAFT`, `ISSUED`, `VOIDED`, `PAID`, `PARTIALLY_PAID`, `OVERDUE`
- `payment_method`: `QR`, `CASH`, `TRANSFER`, `KTB_CORPORATE_QR`
- `payment_status`: `PENDING`, `CONFIRMED`, `REVERSED`
- `route_task_status`: `PLANNED`, `IN_PROGRESS`, `DONE`, `CANCELLED`

### 2) ERD (Mermaid)

```mermaid
erDiagram
  ORG_UNIT ||--o{ USER : has
  ORG_UNIT ||--o{ ZONE : manages
  ZONE ||--o{ ROUTE : contains
  ROUTE ||--o{ ROUTE_ASSIGNMENT : schedules
  USER ||--o{ ROUTE_ASSIGNMENT : assigned

  ZONE ||--o{ CUSTOMER : groups
  ROUTE ||--o{ CUSTOMER : serves
  CUSTOMER ||--|| WATER_METER : has
  CUSTOMER ||--o{ METER_READING : produces
  ROUTE_ASSIGNMENT ||--o{ METER_READING : collected_in
  USER ||--o{ METER_READING : recorded_by

  CUSTOMER ||--o{ BILLING_ACCOUNT : owns
  BILLING_ACCOUNT ||--o{ INVOICE : issues
  INVOICE ||--o{ INVOICE_LINE : has
  INVOICE ||--o{ PAYMENT : paid_by
  PAYMENT ||--o{ PAYMENT_ALLOCATION : allocates
  INVOICE ||--o{ PAYMENT_ALLOCATION : receives

  TARIFF_PLAN ||--o{ BILLING_ACCOUNT : applies_to
  TARIFF_PLAN ||--o{ TARIFF_TIER : has

  CUSTOMER ||--o{ NOTIFICATION_SUBSCRIPTION : subscribes
  NOTIFICATION_SUBSCRIPTION ||--o{ NOTIFICATION_EVENT : sends

  USER ||--o{ AUDIT_LOG : generates

  ORG_UNIT {
    uuid id PK
    string name
  }

  USER {
    uuid id PK
    uuid org_unit_id FK
    string username
    string password_hash
    string full_name
    string role_key
    boolean is_active
    datetime created_at
  }

  ZONE {
    uuid id PK
    uuid org_unit_id FK
    string code
    string name
  }

  ROUTE {
    uuid id PK
    uuid zone_id FK
    string code
    string name
    int sequence_no
  }

  ROUTE_ASSIGNMENT {
    uuid id PK
    uuid route_id FK
    uuid assigned_user_id FK
    date billing_cycle_date
    string status
    datetime started_at
    datetime finished_at
  }

  CUSTOMER {
    uuid id PK
    uuid org_unit_id FK
    uuid zone_id FK
    uuid route_id FK
    string customer_code
    string full_name
    string address_text
    string status
    decimal latitude
    decimal longitude
    date start_service_date
    date end_service_date
  }

  WATER_METER {
    uuid id PK
    uuid customer_id FK
    string meter_no
    string meter_brand
    date installed_date
    date replaced_date
    int initial_reading
  }

  METER_READING {
    uuid id PK
    uuid customer_id FK
    uuid route_assignment_id FK
    uuid recorded_by_user_id FK
    datetime reading_at
    int reading_value
    string status
    string note
    string photo_url
  }

  BILLING_ACCOUNT {
    uuid id PK
    uuid customer_id FK
    uuid tariff_plan_id FK
    string account_no
    boolean is_active
  }

  TARIFF_PLAN {
    uuid id PK
    uuid org_unit_id FK
    string name
    decimal vat_rate
    string currency
    datetime effective_from
    datetime effective_to
  }

  TARIFF_TIER {
    uuid id PK
    uuid tariff_plan_id FK
    int start_unit
    int end_unit
    decimal price_per_unit
    decimal service_fee
  }

  INVOICE {
    uuid id PK
    uuid billing_account_id FK
    string invoice_no
    date billing_period_start
    date billing_period_end
    date issue_date
    date due_date
    int previous_reading
    int current_reading
    int usage_unit
    decimal subtotal_amount
    decimal discount_amount
    decimal vat_amount
    decimal penalty_amount
    decimal total_amount
    string status
    string qr_payload
  }

  INVOICE_LINE {
    uuid id PK
    uuid invoice_id FK
    string item_type
    string description
    int quantity
    decimal unit_price
    decimal amount
  }

  PAYMENT {
    uuid id PK
    uuid org_unit_id FK
    string receipt_no
    datetime paid_at
    decimal paid_amount
    string method
    string status
    string reference_no
    string evidence_url
    uuid created_by_user_id FK
  }

  PAYMENT_ALLOCATION {
    uuid id PK
    uuid payment_id FK
    uuid invoice_id FK
    decimal amount
  }

  NOTIFICATION_SUBSCRIPTION {
    uuid id PK
    uuid customer_id FK
    string channel
    string telegram_chat_id
    boolean is_active
  }

  NOTIFICATION_EVENT {
    uuid id PK
    uuid subscription_id FK
    string event_type
    datetime scheduled_at
    datetime sent_at
    string status
    string payload_json
  }

  AUDIT_LOG {
    uuid id PK
    uuid user_id FK
    string action
    string entity_type
    uuid entity_id
    datetime created_at
    string ip_address
    string detail_json
  }
```

### 3) หมายเหตุเชิงออกแบบ
- **โซน/เส้นทาง**: ผูก `CUSTOMER` กับ `ZONE`/`ROUTE` เพื่อรายงาน/คิวงานจดหน่วย/ทำแผนที่ได้ง่าย
- **งานจดหน่วย (Route Assignment)**: แยกเป็น entity เพื่อ “ติดตามความคืบหน้า” และรองรับการ assign หลายคน/หลายรอบบิล
- **ออกบิล**: เก็บ `previous_reading/current_reading/usage_unit` ใน `INVOICE` เพื่อ “ล็อกตัวเลข” และทำ audit ย้อนหลัง
- **รับชำระ**: ทำ `PAYMENT_ALLOCATION` เพื่อรองรับการจ่าย 1 ครั้งไปหลายบิล หรือ 1 บิลถูกจ่ายหลายครั้ง (partial)
- **QR Payload**: เก็บ `qr_payload` ใน `INVOICE` เพื่อพิมพ์ซ้ำ/ตรวจสอบได้ (และเก็บเวอร์ชันมาตรฐานที่ใช้)
