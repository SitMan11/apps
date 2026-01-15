const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');

const { signToken, authRequired } = require('../auth');
const { isoDate, makeInvoiceNo, makeReceiptNo } = require('../utils');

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

  return r;
}

module.exports = { createApiRouter };

