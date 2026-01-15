const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const QRCode = require('qrcode');

const { signToken, authRequired, requireRole } = require('../auth');
const { isoDate, makeInvoiceNo, makeReceiptNo } = require('../utils');
const { writePdf, money, drawKeyValue } = require('../printing/pdf');
const { sendCsv, sendXlsx, sendSimplePdf } = require('../reports/export');
const { telegramSendMessage } = require('../notifications/telegram');
const { backupDb } = require('../backup');

function createApiRouter({ db }) {
  const r = express.Router();

  r.post('/auth/login', (req, res) => {
    const body = z
      .object({
        username: z.string().min(1),
        password: z.string().min(1),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request' });

    const staff = db
      .prepare('SELECT id, username, password_hash, full_name, role, is_active FROM staff WHERE username = ?')
      .get(body.data.username);
    if (!staff || !staff.is_active) return res.status(401).json({ error: 'invalid_credentials' });
    if (!bcrypt.compareSync(body.data.password, staff.password_hash))
      return res.status(401).json({ error: 'invalid_credentials' });

    const token = signToken(staff);
    return res.json({ token, staff: { id: staff.id, username: staff.username, fullName: staff.full_name, role: staff.role } });
  });

  // Customers + (optional) water/waste accounts
  r.get('/customers', authRequired, (req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*,
                wa.meter_no AS water_meter_no, wa.status AS water_status, wa.is_cutoff,
                wsa.status AS waste_status, wsa.monthly_fee AS waste_monthly_fee
         FROM customers c
         LEFT JOIN water_accounts wa ON wa.customer_id = c.id
         LEFT JOIN waste_accounts wsa ON wsa.customer_id = c.id
         ORDER BY c.id DESC`
      )
      .all();
    res.json({ data: rows });
  });

  r.put('/customers/:id', authRequired, (req, res) => {
    const id = Number(req.params.id);
    const body = z
      .object({
        fullName: z.string().min(1).optional(),
        address: z.string().min(1).optional(),
        zoneId: z.number().int().nullable().optional(),
        routeId: z.number().int().nullable().optional(),
        lat: z.number().nullable().optional(),
        lng: z.number().nullable().optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(['active', 'cancelled', 'overdue']).optional(),
        water: z
          .object({
            enabled: z.boolean().optional(),
            meterNo: z.string().min(1).optional(),
            status: z.enum(['active', 'cancelled', 'overdue']).optional(),
            isCutoff: z.boolean().optional(),
          })
          .optional(),
        waste: z
          .object({
            enabled: z.boolean().optional(),
            status: z.enum(['active', 'cancelled', 'overdue']).optional(),
            monthlyFee: z.number().nonnegative().optional(),
          })
          .optional(),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });

    const exists = db.prepare('SELECT id FROM customers WHERE id = ?').get(id);
    if (!exists) return res.status(404).json({ error: 'not_found' });

    const d = body.data;
    const tx = db.transaction(() => {
      if (
        d.fullName !== undefined ||
        d.address !== undefined ||
        d.status !== undefined ||
        d.zoneId !== undefined ||
        d.routeId !== undefined ||
        d.lat !== undefined ||
        d.lng !== undefined ||
        d.notes !== undefined
      ) {
        db.prepare(
          `UPDATE customers
           SET full_name = COALESCE(@full_name, full_name),
               address   = COALESCE(@address, address),
               status    = COALESCE(@status, status),
               zone_id   = COALESCE(@zone_id, zone_id),
               route_id  = COALESCE(@route_id, route_id),
               lat       = COALESCE(@lat, lat),
               lng       = COALESCE(@lng, lng),
               notes     = COALESCE(@notes, notes),
               updated_at = datetime('now')
           WHERE id = @id`
        ).run({
          id,
          full_name: d.fullName ?? null,
          address: d.address ?? null,
          status: d.status ?? null,
          zone_id: d.zoneId ?? null,
          route_id: d.routeId ?? null,
          lat: d.lat ?? null,
          lng: d.lng ?? null,
          notes: d.notes ?? null,
        });
      }

      if (d.water) {
        const wa = db.prepare('SELECT id FROM water_accounts WHERE customer_id = ?').get(id);
        const enabled = d.water.enabled;
        if (enabled === true && !wa) {
          if (!d.water.meterNo) throw new Error('meterNo_required');
          db.prepare(
            `INSERT INTO water_accounts (customer_id, meter_no, status, is_cutoff)
             VALUES (@customer_id, @meter_no, @status, @is_cutoff)`
          ).run({
            customer_id: id,
            meter_no: d.water.meterNo,
            status: d.water.status || 'active',
            is_cutoff: d.water.isCutoff ? 1 : 0,
          });
        } else if (enabled === false && wa) {
          db.prepare('DELETE FROM water_accounts WHERE customer_id = ?').run(id);
        } else if (wa) {
          db.prepare(
            `UPDATE water_accounts
             SET meter_no = COALESCE(@meter_no, meter_no),
                 status = COALESCE(@status, status),
                 is_cutoff = COALESCE(@is_cutoff, is_cutoff),
                 updated_at = datetime('now')
             WHERE customer_id = @customer_id`
          ).run({
            customer_id: id,
            meter_no: d.water.meterNo ?? null,
            status: d.water.status ?? null,
            is_cutoff: d.water.isCutoff === undefined ? null : d.water.isCutoff ? 1 : 0,
          });
        }
      }

      if (d.waste) {
        const wsa = db.prepare('SELECT id FROM waste_accounts WHERE customer_id = ?').get(id);
        const enabled = d.waste.enabled;
        if (enabled === true && !wsa) {
          db.prepare(
            `INSERT INTO waste_accounts (customer_id, status, monthly_fee)
             VALUES (@customer_id, @status, @monthly_fee)`
          ).run({
            customer_id: id,
            status: d.waste.status || 'active',
            monthly_fee: d.waste.monthlyFee ?? 0,
          });
        } else if (enabled === false && wsa) {
          db.prepare('DELETE FROM waste_accounts WHERE customer_id = ?').run(id);
        } else if (wsa) {
          db.prepare(
            `UPDATE waste_accounts
             SET status = COALESCE(@status, status),
                 monthly_fee = COALESCE(@monthly_fee, monthly_fee),
                 updated_at = datetime('now')
             WHERE customer_id = @customer_id`
          ).run({
            customer_id: id,
            status: d.waste.status ?? null,
            monthly_fee: d.waste.monthlyFee ?? null,
          });
        }
      }
    });

    try {
      tx();
      return res.json({ ok: true });
    } catch (e) {
      if (String(e.message || e) === 'meterNo_required') return res.status(400).json({ error: 'meterNo_required' });
      if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ error: 'duplicate' });
      throw e;
    }
  });

  // Zones / routes
  r.get('/zones', authRequired, (req, res) => {
    const rows = db.prepare('SELECT * FROM zones ORDER BY id DESC').all();
    res.json({ data: rows });
  });

  r.post('/zones', authRequired, requireRole(['admin', 'manager']), (req, res) => {
    const body = z
      .object({ name: z.string().min(1), description: z.string().optional(), geojson: z.any().optional() })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });
    const info = db
      .prepare(`INSERT INTO zones (name, description, geojson) VALUES (@name, @description, @geojson)`)
      .run({
        name: body.data.name,
        description: body.data.description ?? null,
        geojson: body.data.geojson ? JSON.stringify(body.data.geojson) : null,
      });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  r.get('/routes', authRequired, (req, res) => {
    const zoneId = req.query.zoneId ? Number(req.query.zoneId) : null;
    const rows = db
      .prepare(
        `SELECT * FROM routes
         WHERE (? IS NULL OR zone_id = ?)
         ORDER BY id DESC`
      )
      .all(zoneId, zoneId);
    res.json({ data: rows });
  });

  r.post('/routes', authRequired, requireRole(['admin', 'manager']), (req, res) => {
    const body = z
      .object({
        zoneId: z.number().int().nullable().optional(),
        name: z.string().min(1),
        description: z.string().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });
    const info = db
      .prepare(`INSERT INTO routes (zone_id, name, description) VALUES (@zone_id, @name, @description)`)
      .run({
        zone_id: body.data.zoneId ?? null,
        name: body.data.name,
        description: body.data.description ?? null,
      });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  r.post('/customers', authRequired, (req, res) => {
    const body = z
      .object({
        fullName: z.string().min(1),
        address: z.string().min(1),
        zoneId: z.number().int().nullable().optional(),
        routeId: z.number().int().nullable().optional(),
        lat: z.number().nullable().optional(),
        lng: z.number().nullable().optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(['active', 'cancelled', 'overdue']).optional(),
        water: z
          .object({
            enabled: z.boolean(),
            meterNo: z.string().min(1).optional(),
            status: z.enum(['active', 'cancelled', 'overdue']).optional(),
          })
          .optional(),
        waste: z
          .object({
            enabled: z.boolean(),
            status: z.enum(['active', 'cancelled', 'overdue']).optional(),
            monthlyFee: z.number().nonnegative().optional(),
          })
          .optional(),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });

    const d = body.data;
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO customers (full_name, address, status, zone_id, route_id, lat, lng, notes)
           VALUES (@full_name, @address, @status, @zone_id, @route_id, @lat, @lng, @notes)`
        )
        .run({
          full_name: d.fullName,
          address: d.address,
          status: d.status || 'active',
          zone_id: d.zoneId ?? null,
          route_id: d.routeId ?? null,
          lat: d.lat ?? null,
          lng: d.lng ?? null,
          notes: d.notes ?? null,
        });
      const customerId = info.lastInsertRowid;

      if (d.water?.enabled) {
        if (!d.water.meterNo) throw new Error('meterNo_required');
        db.prepare(
          `INSERT INTO water_accounts (customer_id, meter_no, status, is_cutoff)
           VALUES (@customer_id, @meter_no, @status, 0)`
        ).run({
          customer_id: customerId,
          meter_no: d.water.meterNo,
          status: d.water.status || 'active',
        });
      }

      if (d.waste?.enabled) {
        db.prepare(
          `INSERT INTO waste_accounts (customer_id, status, monthly_fee)
           VALUES (@customer_id, @status, @monthly_fee)`
        ).run({
          customer_id: customerId,
          status: d.waste.status || 'active',
          monthly_fee: d.waste.monthlyFee ?? 0,
        });
      }

      return Number(customerId);
    });

    try {
      const id = tx();
      return res.status(201).json({ id });
    } catch (e) {
      if (String(e.message || e) === 'meterNo_required') return res.status(400).json({ error: 'meterNo_required' });
      if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ error: 'duplicate' });
      throw e;
    }
  });

  // Readings (water)
  r.post('/readings', authRequired, (req, res) => {
    const body = z
      .object({
        customerId: z.number().int(),
        meterNo: z.string().min(1),
        readingValue: z.number().int().nonnegative(),
        readingDate: z.string().min(10).optional(), // YYYY-MM-DD
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });

    const d = body.data;
    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(d.customerId);
    if (!customer) return res.status(404).json({ error: 'customer_not_found' });

    const water = db.prepare('SELECT meter_no FROM water_accounts WHERE customer_id = ?').get(d.customerId);
    if (!water || water.meter_no !== d.meterNo) return res.status(400).json({ error: 'meter_mismatch' });

    const info = db
      .prepare(
        `INSERT INTO readings (customer_id, meter_no, reading_value, reading_date, staff_id)
         VALUES (@customer_id, @meter_no, @reading_value, @reading_date, @staff_id)`
      )
      .run({
        customer_id: d.customerId,
        meter_no: d.meterNo,
        reading_value: d.readingValue,
        reading_date: d.readingDate || isoDate(),
        staff_id: Number(req.auth.sub),
      });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  // Invoice create (monthly/arrears) with line items (water/waste)
  r.post('/invoices', authRequired, (req, res) => {
    const body = z
      .object({
        customerId: z.number().int(),
        invoiceType: z.enum(['monthly', 'arrears']).default('monthly'),
        periodStart: z.string().min(10),
        periodEnd: z.string().min(10),
        dueDate: z.string().min(10),
        prevReadingId: z.number().int().nullable().optional(),
        currReadingId: z.number().int().nullable().optional(),
        discount: z.number().nonnegative().optional(),
        vatRate: z.number().nonnegative().optional(),
        lines: z
          .array(
            z.object({
              service: z.enum(['water', 'waste', 'other']),
              code: z.string().optional(),
              description: z.string().min(1),
              quantity: z.number().nonnegative().default(1),
              unitPrice: z.number().nonnegative().default(0),
              amount: z.number().nonnegative(),
            })
          )
          .min(1),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });

    const d = body.data;
    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(d.customerId);
    if (!customer) return res.status(404).json({ error: 'customer_not_found' });

    const tx = db.transaction(() => {
      const dayPrefix = makeInvoiceNo(new Date(), 0).slice(0, 13); // INV-YYYYMMDD-
      const last = db
        .prepare(`SELECT invoice_no FROM invoices WHERE invoice_no LIKE ? ORDER BY id DESC LIMIT 1`)
        .get(`${dayPrefix}%`);
      const nextSeq = last ? Number(last.invoice_no.slice(-4)) + 1 : 1;
      const invoiceNo = makeInvoiceNo(new Date(), nextSeq);

      const subtotal = d.lines.reduce((s, l) => s + Number(l.amount), 0);
      const discount = d.discount ?? 0;
      const vatRate = d.vatRate ?? 7;
      const base = Math.max(0, subtotal - discount);
      const vatAmount = Number(((base * vatRate) / 100).toFixed(2));
      const total = Number((base + vatAmount).toFixed(2));

      const invInfo = db
        .prepare(
          `INSERT INTO invoices
           (invoice_no, customer_id, invoice_type, period_start, period_end, prev_reading_id, curr_reading_id,
            subtotal, discount, vat_rate, vat_amount, total, status, due_date, created_by_staff_id)
           VALUES
           (@invoice_no, @customer_id, @invoice_type, @period_start, @period_end, @prev_reading_id, @curr_reading_id,
            @subtotal, @discount, @vat_rate, @vat_amount, @total, 'unpaid', @due_date, @staff_id)`
        )
        .run({
          invoice_no: invoiceNo,
          customer_id: d.customerId,
          invoice_type: d.invoiceType,
          period_start: d.periodStart,
          period_end: d.periodEnd,
          prev_reading_id: d.prevReadingId ?? null,
          curr_reading_id: d.currReadingId ?? null,
          subtotal,
          discount,
          vat_rate: vatRate,
          vat_amount: vatAmount,
          total,
          due_date: d.dueDate,
          staff_id: Number(req.auth.sub),
        });

      const invoiceId = Number(invInfo.lastInsertRowid);
      const stmt = db.prepare(
        `INSERT INTO invoice_lines (invoice_id, service, code, description, quantity, unit_price, amount)
         VALUES (@invoice_id, @service, @code, @description, @quantity, @unit_price, @amount)`
      );
      for (const line of d.lines) {
        stmt.run({
          invoice_id: invoiceId,
          service: line.service,
          code: line.code ?? null,
          description: line.description,
          quantity: line.quantity ?? 1,
          unit_price: line.unitPrice ?? 0,
          amount: line.amount,
        });
      }

      return { invoiceId, invoiceNo, subtotal, discount, vatRate, vatAmount, total };
    });

    try {
      const out = tx();
      res.status(201).json(out);
    } catch (e) {
      if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ error: 'duplicate' });
      throw e;
    }
  });

  // Payments
  r.post('/payments', authRequired, (req, res) => {
    const body = z
      .object({
        invoiceId: z.number().int(),
        method: z.enum(['qr', 'cash', 'transfer', 'app', 'seven']),
        amount: z.number().positive(),
        reference: z.string().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });
    const d = body.data;

    const invoice = db.prepare('SELECT id, status, total FROM invoices WHERE id = ?').get(d.invoiceId);
    if (!invoice) return res.status(404).json({ error: 'invoice_not_found' });
    if (invoice.status === 'cancelled') return res.status(400).json({ error: 'invoice_cancelled' });

    const tx = db.transaction(() => {
      const dayPrefix = makeReceiptNo(new Date(), 0).slice(0, 14); // RCPT-YYYYMMDD-
      const last = db
        .prepare(`SELECT receipt_no FROM payments WHERE receipt_no LIKE ? ORDER BY id DESC LIMIT 1`)
        .get(`${dayPrefix}%`);
      const nextSeq = last ? Number(last.receipt_no.slice(-4)) + 1 : 1;
      const receiptNo = makeReceiptNo(new Date(), nextSeq);

      const info = db
        .prepare(
          `INSERT INTO payments (receipt_no, invoice_id, method, amount, reference, staff_id)
           VALUES (@receipt_no, @invoice_id, @method, @amount, @reference, @staff_id)`
        )
        .run({
          receipt_no: receiptNo,
          invoice_id: d.invoiceId,
          method: d.method,
          amount: d.amount,
          reference: d.reference ?? null,
          staff_id: Number(req.auth.sub),
        });

      // Mark invoice as paid if cumulative payments >= total
      const paid = db.prepare('SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE invoice_id = ?').get(d.invoiceId).s;
      if (Number(paid) >= Number(invoice.total)) {
        db.prepare(`UPDATE invoices SET status = 'paid' WHERE id = ?`).run(d.invoiceId);
      }

      return { id: Number(info.lastInsertRowid), receiptNo };
    });

    const out = tx();
    res.status(201).json(out);
  });

  // Minimal invoice fetch
  r.get('/invoices/:id', authRequired, (req, res) => {
    const id = Number(req.params.id);
    const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    const lines = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id ASC').all(id);
    res.json({ invoice: inv, lines });
  });

  // Invoice PDF (simple)
  r.get('/invoices/:id/pdf', authRequired, (req, res) => {
    const id = Number(req.params.id);
    const inv = db
      .prepare(
        `SELECT i.*, c.full_name, c.address,
                wa.meter_no AS water_meter_no,
                wsa.monthly_fee AS waste_monthly_fee
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         LEFT JOIN water_accounts wa ON wa.customer_id = c.id
         LEFT JOIN waste_accounts wsa ON wsa.customer_id = c.id
         WHERE i.id = ?`
      )
      .get(id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    const lines = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id ASC').all(id);

    // template settings (optional)
    const templateKey = inv.invoice_type === 'arrears' ? 'invoice_template_arrears' : 'invoice_template_monthly';
    const tmplRow = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(templateKey);
    const tmpl = tmplRow ? JSON.parse(tmplRow.value_json) : {};

    return writePdf(res, `${inv.invoice_no}.pdf`, (doc) => {
      doc.fontSize(16).text(tmpl.title || 'ใบแจ้งหนี้ค่าน้ำ/ค่าขยะ', { align: 'center' });
      doc.moveDown(0.5);
      doc.fontSize(10).fillColor('#555').text(tmpl.subtitle || '', { align: 'center' });
      doc.moveDown(1);

      drawKeyValue(doc, 36, doc.y, 'เลขที่ใบแจ้งหนี้: ', inv.invoice_no);
      doc.moveDown(0.3);
      drawKeyValue(doc, 36, doc.y, 'ประเภท: ', inv.invoice_type === 'arrears' ? 'ลูกหนี้ค้างชำระ' : 'ประจำเดือน');
      doc.moveDown(0.3);
      drawKeyValue(doc, 36, doc.y, 'งวด: ', `${inv.period_start} - ${inv.period_end}`);
      doc.moveDown(0.3);
      drawKeyValue(doc, 36, doc.y, 'ครบกำหนด: ', inv.due_date);
      doc.moveDown(0.8);

      doc.fontSize(11).fillColor('#111').text('ผู้ใช้น้ำ/ขยะ');
      doc.fontSize(10).fillColor('#333').text(`${inv.full_name}`);
      doc.text(`${inv.address}`);
      if (inv.water_meter_no) doc.text(`เลขมิเตอร์: ${inv.water_meter_no}`);
      doc.moveDown(0.8);

      doc.fontSize(11).fillColor('#111').text('รายการ');
      doc.moveDown(0.3);
      doc.fontSize(10).fillColor('#333');
      for (const ln of lines) {
        doc.text(
          `- [${ln.service}] ${ln.description}  x${ln.quantity}  @${money(ln.unit_price)}  = ${money(ln.amount)}`
        );
      }
      doc.moveDown(0.8);

      doc.fontSize(10).fillColor('#111');
      doc.text(`รวมก่อนภาษี: ${money(inv.subtotal)}`, { align: 'right' });
      doc.text(`ส่วนลด: ${money(inv.discount)}`, { align: 'right' });
      doc.text(`VAT ${inv.vat_rate}%: ${money(inv.vat_amount)}`, { align: 'right' });
      doc.fontSize(12).text(`รวมสุทธิ: ${money(inv.total)}`, { align: 'right' });
      doc.moveDown(1.2);

      doc.fontSize(10).fillColor('#333');
      doc.text(tmpl.footerNote || 'กรุณาชำระเงินภายในกำหนด', { align: 'left' });
      doc.moveDown(1.2);

      // signature block (configurable)
      const sign = tmpl.signerName || '';
      const title = tmpl.signerTitle || '';
      doc.text('ลงชื่อ ____________________________', { align: 'right' });
      if (sign) doc.text(`(${sign})`, { align: 'right' });
      if (title) doc.text(`${title}`, { align: 'right' });
    });
  });

  // Invoice QR PNG (uses stored payload, or generates placeholder if missing)
  r.get('/invoices/:id/qr.png', authRequired, async (req, res) => {
    const id = Number(req.params.id);
    const inv = db.prepare('SELECT id, invoice_no, qr_payload, total FROM invoices WHERE id = ?').get(id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    const payload = inv.qr_payload || `INV:${inv.invoice_no}|AMT:${inv.total}`;
    const png = await QRCode.toBuffer(payload, { type: 'png', width: 256, margin: 1 });
    res.setHeader('content-type', 'image/png');
    res.setHeader('cache-control', 'no-store');
    res.end(png);
  });

  // Settings (for invoice template/header/signature)
  r.get('/settings/:key', authRequired, (req, res) => {
    const key = req.params.key;
    const row = db.prepare('SELECT key, value_json, updated_at FROM settings WHERE key = ?').get(key);
    if (!row) return res.status(404).json({ error: 'not_found' });
    res.json({ key: row.key, value: JSON.parse(row.value_json), updatedAt: row.updated_at });
  });

  r.put('/settings/:key', authRequired, (req, res) => {
    const key = req.params.key;
    const value = req.body ?? {};
    const valueJson = JSON.stringify(value);
    db.prepare(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (@key, @value_json, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run({ key, value_json: valueJson });
    res.json({ ok: true });
  });

  // Reports (CSV/XLSX/PDF)
  r.get('/reports/customers', authRequired, async (req, res) => {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const zoneId = req.query.zoneId ? Number(req.query.zoneId) : null;

    const rows = db
      .prepare(
        `SELECT c.id, c.full_name, c.address, c.status, c.zone_id, c.route_id, c.lat, c.lng,
                wa.meter_no AS water_meter_no, wa.status AS water_status, wa.is_cutoff,
                wsa.status AS waste_status, wsa.monthly_fee AS waste_monthly_fee
         FROM customers c
         LEFT JOIN water_accounts wa ON wa.customer_id = c.id
         LEFT JOIN waste_accounts wsa ON wsa.customer_id = c.id
         WHERE (? IS NULL OR c.zone_id = ?)
         ORDER BY c.id ASC`
      )
      .all(zoneId, zoneId);

    if (format === 'csv') return sendCsv(res, 'customers.csv', rows);
    if (format === 'pdf') return sendSimplePdf(res, 'customers.pdf', 'รายงานรายละเอียดผู้ใช้น้ำ/ขยะ', rows);
    return sendXlsx(
      res,
      'customers.xlsx',
      'Customers',
      [
        { header: 'ID', key: 'id', width: 8 },
        { header: 'ชื่อ', key: 'full_name', width: 22 },
        { header: 'ที่อยู่', key: 'address', width: 40 },
        { header: 'สถานะ', key: 'status', width: 12 },
        { header: 'เขต', key: 'zone_id', width: 10 },
        { header: 'เส้นทาง', key: 'route_id', width: 10 },
        { header: 'Lat', key: 'lat', width: 12 },
        { header: 'Lng', key: 'lng', width: 12 },
        { header: 'เลขมิเตอร์', key: 'water_meter_no', width: 16 },
        { header: 'สถานะน้ำ', key: 'water_status', width: 12 },
        { header: 'ตัดมาตร', key: 'is_cutoff', width: 10 },
        { header: 'สถานะขยะ', key: 'waste_status', width: 12 },
        { header: 'ค่าขยะ/เดือน', key: 'waste_monthly_fee', width: 14 }
      ],
      rows
    );
  });

  r.get('/reports/collections', authRequired, async (req, res) => {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const from = String(req.query.from || '0000-01-01');
    const to = String(req.query.to || '9999-12-31');
    const rows = db
      .prepare(
        `SELECT date(p.paid_at) as paid_date,
                p.method,
                COUNT(*) as receipts,
                SUM(p.amount) as amount
         FROM payments p
         WHERE date(p.paid_at) BETWEEN date(?) AND date(?)
         GROUP BY date(p.paid_at), p.method
         ORDER BY paid_date ASC, p.method ASC`
      )
      .all(from, to);
    if (format === 'csv') return sendCsv(res, 'collections.csv', rows);
    if (format === 'pdf') return sendSimplePdf(res, 'collections.pdf', 'รายงานการจัดเก็บ (แยกช่องทาง)', rows);
    return sendXlsx(
      res,
      'collections.xlsx',
      'Collections',
      [
        { header: 'วันที่', key: 'paid_date', width: 14 },
        { header: 'ช่องทาง', key: 'method', width: 10 },
        { header: 'จำนวนใบเสร็จ', key: 'receipts', width: 14 },
        { header: 'ยอดรวม', key: 'amount', width: 14 }
      ],
      rows
    );
  });

  r.get('/reports/arrears', authRequired, async (req, res) => {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const asOf = String(req.query.asOf || isoDate());
    const rows = db
      .prepare(
        `SELECT i.id, i.invoice_no, i.invoice_type, i.due_date, i.total, i.status,
                c.full_name, c.address, c.zone_id
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         WHERE i.status = 'unpaid' AND date(i.due_date) <= date(?)
         ORDER BY date(i.due_date) ASC`
      )
      .all(asOf);
    if (format === 'csv') return sendCsv(res, 'arrears.csv', rows);
    if (format === 'pdf') return sendSimplePdf(res, 'arrears.pdf', 'รายงานลูกหนี้ค้างชำระ', rows);
    return sendXlsx(
      res,
      'arrears.xlsx',
      'Arrears',
      [
        { header: 'ID', key: 'id', width: 8 },
        { header: 'เลขที่บิล', key: 'invoice_no', width: 18 },
        { header: 'ประเภท', key: 'invoice_type', width: 10 },
        { header: 'ครบกำหนด', key: 'due_date', width: 14 },
        { header: 'ยอด', key: 'total', width: 12 },
        { header: 'สถานะ', key: 'status', width: 10 },
        { header: 'ชื่อ', key: 'full_name', width: 22 },
        { header: 'ที่อยู่', key: 'address', width: 40 },
        { header: 'เขต', key: 'zone_id', width: 10 }
      ],
      rows
    );
  });

  // Telegram notifications (scaffold)
  r.post('/telegram/test', authRequired, requireRole(['admin', 'manager']), async (req, res) => {
    const body = z
      .object({
        chatId: z.string().optional(),
        message: z.string().min(1),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });
    const out = await telegramSendMessage({ chatId: body.data.chatId, text: body.data.message });
    res.json(out);
  });

  r.post('/telegram/subscribe', authRequired, requireRole(['admin', 'manager']), (req, res) => {
    const body = z
      .object({
        chatId: z.string().min(1),
        type: z.enum(['overdue', 'reading_cycle']),
        zoneId: z.number().int().nullable().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request', details: body.error.flatten() });
    const d = body.data;
    db.prepare(
      `INSERT INTO telegram_subscriptions (chat_id, type, zone_id)
       VALUES (@chat_id, @type, @zone_id)`
    ).run({ chat_id: d.chatId, type: d.type, zone_id: d.zoneId ?? null });
    res.status(201).json({ ok: true });
  });

  // Manual job: scan overdue invoices and notify subscribers
  r.post('/jobs/notify-overdue', authRequired, requireRole(['admin', 'manager']), async (req, res) => {
    const asOf = String(req.body?.asOf || isoDate());
    const subs = db.prepare(`SELECT chat_id, zone_id FROM telegram_subscriptions WHERE type = 'overdue'`).all();
    const overdue = db
      .prepare(
        `SELECT i.invoice_no, i.due_date, i.total, c.full_name, c.zone_id
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         WHERE i.status = 'unpaid' AND date(i.due_date) <= date(?)
         ORDER BY date(i.due_date) ASC
         LIMIT 50`
      )
      .all(asOf);
    const text =
      `แจ้งเตือนลูกหนี้ค้างชำระ (ณ วันที่ ${asOf})\n` +
      `จำนวน (แสดงไม่เกิน 50): ${overdue.length}\n\n` +
      overdue.map((x) => `- ${x.invoice_no} | ${x.full_name} | ครบกำหนด ${x.due_date} | ${x.total}`).join('\n');

    const sent = [];
    for (const s of subs) {
      const out = await telegramSendMessage({ chatId: s.chat_id, text });
      sent.push({ chatId: s.chat_id, ok: out.ok, skipped: out.skipped });
    }
    res.json({ asOf, subscribers: subs.length, sent });
  });

  // Backup DB (manual trigger)
  r.post('/admin/backup', authRequired, requireRole(['admin']), (req, res) => {
    const out = backupDb();
    res.json({ ok: true, ...out });
  });

  return r;
}

module.exports = { createApiRouter };

