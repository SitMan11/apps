const PDFDocument = require('pdfkit');

function writePdf(res, filename, build) {
  res.setHeader('content-type', 'application/pdf');
  res.setHeader('content-disposition', `inline; filename="${filename}"`);
  const doc = new PDFDocument({ size: 'A4', margin: 36 });
  doc.pipe(res);
  build(doc);
  doc.end();
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function drawKeyValue(doc, x, y, k, v) {
  doc.fontSize(10).fillColor('#111').text(k, x, y, { continued: true });
  doc.fillColor('#333').text(String(v ?? ''), { continued: false });
}

module.exports = { writePdf, money, drawKeyValue };

