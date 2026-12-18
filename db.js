const Database = require('better-sqlite3');
const db = new Database('directstars.db');

// Jadvallarni yaratish
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    telegram_id INTEGER PRIMARY KEY,
    full_name TEXT,
    username TEXT,
    balance INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER,
    service TEXT,
    target TEXT,
    amount INTEGER,
    price INTEGER,
    status TEXT DEFAULT 'pending', -- pending, done, canceled
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

module.exports = db;