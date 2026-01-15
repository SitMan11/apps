const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

function sendCsv(res, filename, rows) {
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const escape = (v) => {
    const s = String(v ?? '');
    if (/[,"\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [];
  lines.push(keys.join(','));
  for (const row of rows) lines.push(keys.map((k) => escape(row[k])).join(','));
  const csv = lines.join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  res.end('\ufeff' + csv); // BOM for Excel Thai
}

async function sendXlsx(res, filename, sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName || 'Report');
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 18 }));
  ws.addRows(rows);
  res.setHeader(
    'content-type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  await wb.xlsx.write(res);
  res.end();
}

function sendSimplePdf(res, filename, title, rows) {
  res.setHeader('content-type', 'application/pdf');
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  const doc = new PDFDocument({ size: 'A4', margin: 36 });
  doc.pipe(res);
  doc.fontSize(14).text(title || 'Report', { align: 'center' });
  doc.moveDown(1);
  doc.fontSize(9);
  for (const row of rows) {
    doc.text(Object.entries(row).map(([k, v]) => `${k}: ${v ?? ''}`).join(' | '));
    doc.moveDown(0.2);
  }
  doc.end();
}

module.exports = { sendCsv, sendXlsx, sendSimplePdf };

