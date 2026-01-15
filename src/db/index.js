const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const { config } = require('../config');

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function openDb() {
  ensureDir(path.dirname(config.dbPath));
  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

function migrate(db) {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);
}

function seedAdminIfEmpty(db) {
  const staffCount = db.prepare('SELECT COUNT(1) as c FROM staff').get().c;
  if (staffCount > 0) return { seeded: false };

  const passwordHash = bcrypt.hashSync(config.adminInit.password, 12);
  db.prepare(
    `INSERT INTO staff (username, password_hash, full_name, role, is_active)
     VALUES (@username, @password_hash, @full_name, 'admin', 1)`
  ).run({
    username: config.adminInit.username,
    password_hash: passwordHash,
    full_name: config.adminInit.fullName,
  });

  return { seeded: true, username: config.adminInit.username };
}

function initDb() {
  const db = openDb();
  migrate(db);
  const seed = seedAdminIfEmpty(db);
  return { db, seed };
}

module.exports = { initDb };

