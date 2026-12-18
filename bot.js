require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { Bot, InlineKeyboard } = require('grammy');
const db = require('./db');

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_ID);
const WEBAPP_URL = process.env.WEBAPP_URL;
const PORT = process.env.PORT || 3000;

const bot = new Bot(BOT_TOKEN);
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// ── Telegram initData tekshirish (Xavfsizlik) ──
function verifyInitData(initData) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;

  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(BOT_TOKEN)
    .digest();

  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  if (computedHash !== hash) return null;
  const userJson = params.get('user');
  return userJson ? JSON.parse(userJson) : null;
}

// Middleware: faqat Telegram ichidan kelgan so‘rovlarni o‘tkazish
function authMiddleware(req, res, next) {
  const initData = req.headers['x-telegram-init-data'];
  const tgUser = verifyInitData(initData);
  if (!tgUser) {
    return res.status(401).json({ error: 'Ruxsat yo‘q (invalid initData)' });
  }
  req.tgUser = tgUser;
  next();
}

// ── TELEGRAM BOT QISMI ──
bot.command('start', async (ctx) => {
  const u = ctx.from;
  db.prepare(`
    INSERT OR IGNORE INTO users (telegram_id, full_name, username)
    VALUES (?, ?, ?)
  `).run(u.id, `${u.first_name || ''} ${u.last_name || ''}`.trim(), u.username || '');

  const kb = new InlineKeyboard().webApp('🚀 DirectStarsUZ ochish', WEBAPP_URL);
  await ctx.reply(
    `Assalomu alaykum, ${u.first_name}!\n\n` +
    `<b>DirectStarsUZ</b> — Telegram Stars, Premium, PUBG UC, SMM va Gemini Pro xizmatlari do‘koni.\n\n` +
    `Quyidagi tugma orqali ilovani oching:`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
});

// Admin buyurtma holatini o‘zgartirishi
bot.callbackQuery(/^order:(done|cancel):(\d+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCallbackQuery({ text: 'Faqat admin uchun!', show_alert: true });
  }

  const action = ctx.match[1];
  const orderId = Number(ctx.match[2]);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);

  if (!order) return ctx.answerCallbackQuery({ text: 'Buyurtma topilmadi' });
  if (order.status !== 'pending') {
    return ctx.answerCallbackQuery({ text: 'Bu buyurtma allaqachon ko‘rib chiqilgan' });
  }

  if (action === 'done') {
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run('done', orderId);
    await ctx.editMessageText(ctx.callbackQuery.message.text + '\n\n✅ <b>Holat: Bajarildi</b>', {
      parse_mode: 'HTML',
    });
    await bot.api.sendMessage(
      order.telegram_id,
      `✅ Buyurtmangiz #${orderId} (${order.service}) bajarildi!`
    );
  } else {
    // Bekor qilinganda pulni balansga qaytarish
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run('canceled', orderId);
    db.prepare('UPDATE users SET balance = balance + ? WHERE telegram_id = ?').run(
      order.price,
      order.telegram_id
    );
    await ctx.editMessageText(ctx.callbackQuery.message.text + '\n\n❌ <b>Holat: Bekor qilindi (pul qaytarildi)</b>', {
      parse_mode: 'HTML',
    });
    await bot.api.sendMessage(
      order.telegram_id,
      `❌ Buyurtmangiz #${orderId} (${order.service}) bekor qilindi. ${order.price} so‘m balansingizga qaytarildi.`
    );
  }

  await ctx.answerCallbackQuery({ text: 'Yangilandi' });
});

// ── API ENDPOINTLAR (Mini App bilan aloqa) ──

// 1. Profil va balansni olish
app.get('/api/me', authMiddleware, (req, res) => {
  const u = req.tgUser;
  db.prepare(`
    INSERT OR IGNORE INTO users (telegram_id, full_name, username)
    VALUES (?, ?, ?)
  `).run(u.id, `${u.first_name || ''} ${u.last_name || ''}`.trim(), u.username || '');

  const user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(u.id);
  const orders = db
    .prepare('SELECT * FROM orders WHERE telegram_id = ? ORDER BY id DESC LIMIT 20')
    .all(u.id);

  res.json({ user, orders });
});

// 2. Yangi buyurtma berish
app.post('/api/order', authMiddleware, async (req, res) => {
  const { service, target, amount, price } = req.body;
  const userId = req.tgUser.id;

  const user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(userId);
  if (!user || user.balance < price) {
    return res.status(400).json({ error: 'Balans yetarli emas!' });
  }

  // Balansdan yechish va buyurtmani yozish
  db.prepare('UPDATE users SET balance = balance - ? WHERE telegram_id = ?').run(price, userId);
  const result = db
    .prepare(
      'INSERT INTO orders (telegram_id, service, target, amount, price) VALUES (?, ?, ?, ?, ?)'
    )
    .run(userId, service, target, amount, price);

  const orderId = result.lastInsertRowid;

  // Adminga xabar yuborish
  const kb = new InlineKeyboard()
    .text('✅ Bajarildi', `order:done:${orderId}`)
    .text('❌ Bekor qilish', `order:cancel:${orderId}`);

  await bot.api.sendMessage(
    ADMIN_ID,
    `🛒 <b>Yangi buyurtma #${orderId}</b>\n\n` +
      `👤 Foydalanuvchi: ${req.tgUser.first_name} (ID: <code>${userId}</code>)\n` +
      `📦 Xizmat: <b>${service}</b>\n` +
      `🎯 Manzil/ID: <code>${target}</code>\n` +
      `🔢 Miqdor: ${amount}\n` +
      `💰 Summa: ${price} so‘m`,
    { parse_mode: 'HTML', reply_markup: kb }
  );

  res.json({ success: true, orderId });
});

// ── Server va Botni ishga tushirish ──
app.listen(PORT, () => {
  console.log(`API server ishga tushdi: http://localhost:${PORT}`);
});
bot.start();
console.log('Telegram bot ishga tushdi!');