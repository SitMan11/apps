const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env: ${name}`);
  return v;
}

const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-change-me',
  dataDir: path.join(process.cwd(), 'data'),
  dbPath: process.env.DB_PATH || path.join(process.cwd(), 'data', 'app.db'),
  adminInit: {
    username: process.env.ADMIN_INIT_USERNAME || 'admin',
    password: process.env.ADMIN_INIT_PASSWORD || 'admin1234',
    fullName: process.env.ADMIN_INIT_FULL_NAME || 'Administrator',
  },
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    defaultChatId: process.env.TELEGRAM_DEFAULT_CHAT_ID || '',
  },
};

module.exports = { config, required };

