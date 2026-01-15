function nowIso() {
  return new Date().toISOString();
}

function isoDate(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function makeInvoiceNo(date = new Date(), seq = 1) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `INV-${y}${m}${d}-${String(seq).padStart(4, '0')}`;
}

function makeReceiptNo(date = new Date(), seq = 1) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `RCPT-${y}${m}${d}-${String(seq).padStart(4, '0')}`;
}

module.exports = { nowIso, isoDate, makeInvoiceNo, makeReceiptNo };

