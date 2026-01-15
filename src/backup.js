const fs = require('fs');
const path = require('path');

const { config } = require('./config');

function ts() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds())
  );
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function backupDb() {
  const dbPath = config.dbPath;
  if (!fs.existsSync(dbPath)) throw new Error(`DB not found at ${dbPath}`);
  const backupDir = path.join(config.dataDir, 'backups');
  ensureDir(backupDir);
  const out = path.join(backupDir, `app-${ts()}.db`);
  fs.copyFileSync(dbPath, out);
  return { backupPath: out };
}

module.exports = { backupDb };

