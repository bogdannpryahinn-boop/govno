import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dns from 'node:dns';
import net from 'node:net';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

// Force IPv4-first and disable Happy Eyeballs timeout issues on VPS when calling api.telegram.org
dns.setDefaultResultOrder('ipv4first');
if (typeof (net as any).setDefaultAutoSelectFamily === 'function') {
  (net as any).setDefaultAutoSelectFamily(false);
}

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// Allow same-origin / configured APP_URL & SITE_URL requests and iframe embedding (Telegram WebApp & preview)
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const allowedOrigins = new Set<string>();
  if (host) {
    allowedOrigins.add(`https://${host}`);
    allowedOrigins.add(`http://${host}`);
  }
  for (const envUrl of [process.env.APP_URL, process.env.SITE_URL, 'https://infinego.online']) {
    if (envUrl) {
      try {
        allowedOrigins.add(new URL(envUrl).origin);
      } catch {
        // ignore invalid URL
      }
    }
  }

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Telegram-Init-Data');
  res.removeHeader('X-Frame-Options');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));
app.use(express.static(path.join(__dirname, 'public')));

// Path to products database
const DATA_FILE = path.join(__dirname, 'data/products.json');
const CONFIG_FILE = path.join(__dirname, 'data/bot_config.json');
const STATS_FILE = path.join(__dirname, 'data/stats.json');

// Interface for site analytics statistics
interface SiteStats {
  totalVisits: number;
  totalPageViews: number;
  totalBuyClicks: number;
  socialClicks: {
    telegramChannel: number;
    pinterest: number;
  };
  daily: Record<string, {
    visits: number;
    pageViews: number;
    buyClicks: number;
    uniqueIps: string[];
  }>;
  items: Record<string, {
    title: string;
    views: number;
    buyClicks: number;
    lastViewedAt?: string;
  }>;
}

function getInitialStats(): SiteStats {
  return {
    totalVisits: 0,
    totalPageViews: 0,
    totalBuyClicks: 0,
    socialClicks: {
      telegramChannel: 0,
      pinterest: 0,
    },
    daily: {},
    items: {},
  };
}

function getStats(): SiteStats {
  try {
    if (fs.existsSync(STATS_FILE)) {
      const data = fs.readFileSync(STATS_FILE, 'utf-8');
      const parsed = JSON.parse(data);
      return {
        ...getInitialStats(),
        ...parsed,
        socialClicks: { ...getInitialStats().socialClicks, ...(parsed.socialClicks || {}) },
        daily: parsed.daily || {},
        items: parsed.items || {},
      };
    }
  } catch (err) {
    console.error('Error reading stats:', err);
  }
  return getInitialStats();
}

function saveStats(stats: SiteStats): boolean {
  try {
    const dir = path.dirname(STATS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error('Error saving stats:', err);
    return false;
  }
}

// Escape HTML entities for Telegram HTML messages
function escapeTelegramHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeShortText(input: unknown, maxLen: number = 160): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLen);
}

function isSafeMediaUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// Track event helper
function recordStatEvent(event: {
  type: 'visit' | 'page_view' | 'product_view' | 'buy_click' | 'social_click';
  productId?: string;
  title?: string;
  target?: 'telegram' | 'pinterest';
  visitorId?: string;
  ip?: string;
}) {
  try {
    const stats = getStats();
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    if (!stats.daily[today]) {
      stats.daily[today] = { visits: 0, pageViews: 0, buyClicks: 0, uniqueIps: [] };
    }

    const clientIdentifier = sanitizeShortText(event.visitorId || event.ip || 'anonymous', 80) || 'anonymous';
    const safeProductId = sanitizeShortText(event.productId, 80);
    const safeTitle = sanitizeShortText(event.title, 160);

    if (event.type === 'visit') {
      stats.totalVisits += 1;
      stats.daily[today].visits += 1;
      if (stats.daily[today].uniqueIps.length < 50000 && !stats.daily[today].uniqueIps.includes(clientIdentifier)) {
        stats.daily[today].uniqueIps.push(clientIdentifier);
      }
    } else if (event.type === 'page_view') {
      stats.totalPageViews += 1;
      stats.daily[today].pageViews += 1;
    } else if (event.type === 'product_view' && safeProductId) {
      if (!stats.items[safeProductId] && Object.keys(stats.items).length < 5000) {
        stats.items[safeProductId] = {
          title: safeTitle || safeProductId,
          views: 0,
          buyClicks: 0,
        };
      }
      if (stats.items[safeProductId]) {
        stats.items[safeProductId].views += 1;
        stats.items[safeProductId].lastViewedAt = new Date().toISOString();
        if (safeTitle) stats.items[safeProductId].title = safeTitle;
      }
    } else if (event.type === 'buy_click') {
      stats.totalBuyClicks += 1;
      stats.daily[today].buyClicks += 1;
      if (safeProductId) {
        if (!stats.items[safeProductId] && Object.keys(stats.items).length < 5000) {
          stats.items[safeProductId] = {
            title: safeTitle || safeProductId,
            views: 0,
            buyClicks: 0,
          };
        }
        if (stats.items[safeProductId]) {
          stats.items[safeProductId].buyClicks += 1;
          if (safeTitle) stats.items[safeProductId].title = safeTitle;
        }
      }
    } else if (event.type === 'social_click') {
      if (event.target === 'telegram') {
        stats.socialClicks.telegramChannel = (stats.socialClicks.telegramChannel || 0) + 1;
      } else if (event.target === 'pinterest') {
        stats.socialClicks.pinterest = (stats.socialClicks.pinterest || 0) + 1;
      }
    }

    saveStats(stats);
  } catch (err) {
    console.error('Error recording stat event:', err);
  }
}

// Interface for product items
interface Measurement {
  label: string;
  value: string;
}

interface ProductItem {
  id: string;
  title: string;
  price: string;
  image: string;
  images?: string[];
  video?: string;
  measurements: Measurement[];
  category?: string;
}

// Category tags requested by user: #scarf #jacket #bag #jeans #sweater #zip #long #tee #shoes #hoodie #shorts #shirt #vest #necklace #glasses #mantle #accessory
const CATEGORY_TAGS = [
  'scarf', 'jacket', 'bag', 'jeans', 'sweater', 'zip', 'long', 'tee',
  'shoes', 'hoodie', 'shorts', 'shirt', 'vest', 'necklace', 'glasses', 'mantle', 'accessory'
];

function detectCategory(title: string, extraText?: string): string {
  const combined = `${title} ${extraText || ''}`.toLowerCase();

  // 1. Exact hashtag in text (#jacket, #hoodie, etc.)
  for (const tag of CATEGORY_TAGS) {
    if (combined.includes(`#${tag}`)) {
      return tag;
    }
  }

  // 2. Keyword mapping
  const keywordMap: Record<string, string[]> = {
    jacket: ['jacket', 'куртка', 'bomber', 'бомбер', 'parka', 'парка', 'blazer', 'пиджак', 'coat', 'пальто', 'пуховик', 'ветровка', 'puffer'],
    hoodie: ['hoodie', 'худи', 'толстовка'],
    zip: ['zip', 'зип', 'зипка', 'zip-hoodie'],
    sweater: ['sweater', 'свитер', 'джемпер', 'knit', 'кардиган', 'cardigan', 'вязаный', 'кофта'],
    long: ['longsleeve', 'лонгслив', 'sandlong', 'long', 'лонг'],
    tee: ['tee', 'футболка', 'майка', 't-shirt'],
    shirt: ['shirt', 'рубашка', 'сорочка'],
    vest: ['vest', 'жилет', 'жилетка'],
    jeans: ['jeans', 'джинсы', 'pants', 'брюки', 'trousers', 'штаны', 'denim', 'деним', 'cargo', 'карго'],
    shorts: ['shorts', 'шорты', 'бермуды'],
    shoes: ['shoes', 'обувь', 'sneakers', 'кроссовки', 'boots', 'ботинки', 'geobasket', 'high-top', 'кеды', 'лоферы', 'боты'],
    bag: ['bag', 'сумка', 'рюкзак', 'backpack', 'tote', 'тоут', 'мессенджер'],
    scarf: ['scarf', 'шарф', 'снуд', 'палантин'],
    necklace: ['necklace', 'колье', 'цепь', 'подвеска', 'цепочка', 'кулон', 'choker', 'чокер', 'chain'],
    glasses: ['glasses', 'очки', 'sunglasses'],
    mantle: ['mantle', 'мантия', 'cape', 'кейп', 'накидка', 'пончо', 'cloak'],
    accessory: ['accessory', 'аксессуар', 'аксессуары', 'belt', 'ремень', 'ring', 'кольцо', 'wallet', 'кошелек', 'cap', 'кепка', 'beanie', 'шапка', 'перчатки', 'gloves', 'браслет'],
  };

  for (const [cat, kws] of Object.entries(keywordMap)) {
    for (const kw of kws) {
      const regex = new RegExp(`(^|[\\s_#\\-,./])${kw}([\\s_#\\-,./]|$)`, 'i');
      if (regex.test(combined)) {
        return cat;
      }
    }
  }

  return 'accessory';
}

// Helper to clean price: remove trailing dots or punctuation
function cleanPrice(price: string): string {
  if (!price) return 'ЦЕНА ПО ЗАПРОСУ';
  let cleaned = price.trim();
  cleaned = cleaned.replace(/\.+$/, '');
  cleaned = cleaned.replace(/\.\s*(₽|руб|rub|usd|\$|€)/gi, ' $1');
  return cleaned.trim();
}

function normalizeProductImages(item: Partial<ProductItem>): string[] {
  const list: string[] = [];
  if (Array.isArray(item.images)) {
    for (const img of item.images) {
      if (typeof img === 'string' && img.trim() && !list.includes(img.trim())) {
        list.push(img.trim());
      }
    }
  }
  if (typeof item.image === 'string' && item.image.trim() && !list.includes(item.image.trim())) {
    list.unshift(item.image.trim());
  }
  return list;
}

// Read products
function getProducts(): ProductItem[] {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const data = fs.readFileSync(DATA_FILE, 'utf-8');
      const items: ProductItem[] = JSON.parse(data);
      if (Array.isArray(items)) {
        return items.map(item => {
          const images = normalizeProductImages(item);
          return {
            ...item,
            image: images[0] || item.image || '',
            images,
            price: cleanPrice(item.price)
          };
        });
      }
    }
  } catch (err) {
    console.error('Error reading products:', err);
  }
  return [];
}

// Save products
function saveProducts(items: ProductItem[]): boolean {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(items, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error('Error saving products:', err);
    return false;
  }
}

// Bot configuration storage (bot token strictly loaded from environment or saved config, never hardcoded)
export const DEFAULT_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim().replace(/^["']|["']$/g, "");
export const ADMIN_IDS: (number | string)[] = [
  6988812182,
  757640249,
  1683391243,
  "6988812182",
  "757640249",
  "1683391243"
];

interface BotConfig {
  token: string;
  botUsername?: string;
  botName?: string;
  webhookUrl?: string;
  active: boolean;
}

function getBotConfig(): BotConfig {
  let savedCfg: Partial<BotConfig> = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      savedCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')) || {};
    }
  } catch (err) {
    console.error('Error reading bot config:', err);
  }
  if (DEFAULT_BOT_TOKEN) {
    return {
      token: DEFAULT_BOT_TOKEN,
      botUsername: savedCfg.botUsername || "infinegowebsite_bot",
      botName: savedCfg.botName || "infinego website",
      active: true,
    };
  }
  const savedToken = typeof savedCfg?.token === 'string'
    ? savedCfg.token.trim().replace(/^["']|["']$/g, '')
    : '';
  if (savedToken) {
    return {
      token: savedToken,
      botUsername: savedCfg.botUsername || "infinegowebsite_bot",
      botName: savedCfg.botName || "infinego website",
      active: savedCfg.active !== false,
    };
  }
  return {
    token: "",
    botUsername: "infinegowebsite_bot",
    botName: "infinego website",
    active: false,
  };
}

function saveBotConfig(config: BotConfig): void {
  try {
    const dir = path.dirname(CONFIG_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving bot config:', err);
  }
}

// Draft state for user adding an item step by step
interface UserDraft {
  step: 'title' | 'price' | 'measurements';
  imageUrl: string;
  images: string[];
  videoUrl?: string;
  title?: string;
  price?: string;
}

const userDrafts: Record<string | number, UserDraft> = {};

// Buffer for Telegram media groups (albums with multiple photos)
interface MediaGroupBuffer {
  token: string;
  chatId: number | string;
  fileIds: string[];
  caption: string;
  timer: ReturnType<typeof setTimeout>;
}

const mediaGroupBuffers: Record<string, MediaGroupBuffer> = {};

// Persistent admin secret saved to data/admin_secret.key (with random in-memory fallback)
const SECRET_FILE = path.join(__dirname, 'data/admin_secret.key');
function getAdminSecret(): string {
  if (process.env.ADMIN_SECRET) return process.env.ADMIN_SECRET;
  const newSecret = crypto.randomBytes(32).toString('hex');
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const s = fs.readFileSync(SECRET_FILE, 'utf-8').trim();
      if (s.length >= 16) return s;
    }
    const dir = path.dirname(SECRET_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SECRET_FILE, newSecret, { encoding: 'utf-8', mode: 0o600 });
    return newSecret;
  } catch {
    return newSecret;
  }
}
const ADMIN_SECRET = getAdminSecret();
const TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || crypto.createHmac('sha256', ADMIN_SECRET).update('tg_webhook_secret').digest('hex');

// Generate HMAC token for authorized Telegram admin user ID
function generateAdminAuthToken(userId: string | number): string {
  const payload = `${userId}:${Date.now()}`;
  const sig = crypto.createHmac('sha256', ADMIN_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

// Verify auth token with signature and expiration (max 30 days)
function verifyAdminAuthToken(tokenString: string): { valid: boolean; userId?: string } {
  try {
    const decoded = Buffer.from(tokenString, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 3) return { valid: false };
    const [userId, timestampStr, sig] = parts;
    const timestamp = parseInt(timestampStr, 10);
    
    // Check expiration: 30 days
    if (isNaN(timestamp) || Date.now() - timestamp > 30 * 24 * 60 * 60 * 1000) {
      return { valid: false };
    }

    // Check if ID is in ADMIN_IDS
    const isAdmin = ADMIN_IDS.includes(userId) || ADMIN_IDS.includes(Number(userId));
    if (!isAdmin) return { valid: false };

    // Constant-time signature verification
    const expectedSig = crypto.createHmac('sha256', ADMIN_SECRET).update(`${userId}:${timestampStr}`).digest('hex');
    const sigBuffer = Buffer.from(sig);
    const expectedSigBuffer = Buffer.from(expectedSig);
    if (sigBuffer.length === expectedSigBuffer.length && crypto.timingSafeEqual(sigBuffer, expectedSigBuffer)) {
      return { valid: true, userId };
    }
  } catch (e) {
    // invalid token
  }
  return { valid: false };
}

// Verify Telegram WebApp initData (cryptographic HMAC-SHA256 signature check + auth_date freshness)
function verifyTelegramInitData(initDataString: string, botToken: string): { valid: boolean; user?: any } {
  try {
    if (!botToken || !initDataString) return { valid: false };
    const params = new URLSearchParams(initDataString);
    const hash = params.get('hash');
    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return { valid: false };

    const authDateStr = params.get('auth_date');
    if (authDateStr) {
      const authDate = parseInt(authDateStr, 10);
      if (isNaN(authDate) || (Date.now() / 1000) - authDate > 86400) {
        return { valid: false };
      }
    }

    params.delete('hash');
    const pairs: string[] = [];
    params.sort();
    params.forEach((val, key) => {
      pairs.push(`${key}=${val}`);
    });
    const dataCheckString = pairs.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    const calcBuf = Buffer.from(calculatedHash, 'hex');
    const hashBuf = Buffer.from(hash, 'hex');
    if (calcBuf.length === hashBuf.length && crypto.timingSafeEqual(calcBuf, hashBuf)) {
      const userRaw = params.get('user');
      const user = userRaw ? JSON.parse(userRaw) : null;
      return { valid: true, user };
    }
  } catch (err) {
    console.error('Error verifying initData:', err);
  }
  return { valid: false };
}

// Helper: base URL detection for Telegram Mini App
function getSiteUrl(): string {
  const configured = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  return 'https://infinego.online';
}

function getMiniAppUrl(userId?: string | number): string {
  const base = `${getSiteUrl()}/miniapp`;
  if (userId) {
    const token = generateAdminAuthToken(userId);
    return `${base}?auth=${token}`;
  }
  return base;
}

function getTelegramApiBase(): string {
  const raw = (process.env.TELEGRAM_API_BASE || '').trim().replace(/\/+$/, '');
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw;
  }
  return 'https://api.telegram.org';
}

// Set up persistent menu button in Telegram to open Mini App
async function setupBotMenuButton(token: string) {
  try {
    const miniAppUrl = getMiniAppUrl();
    const res = await fetch(`${getTelegramApiBase()}/bot${token}/setChatMenuButton`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        menu_button: {
          type: 'web_app',
          text: 'Каталог ⚙️',
          web_app: { url: miniAppUrl },
        },
      }),
    });
    const data = await res.json();
    console.log('[Telegram Bot] setChatMenuButton result:', data, 'URL:', miniAppUrl);
  } catch (err) {
    console.error('Error setting chat menu button:', err);
  }
}

// Helper: send Telegram Message with optional keyboard / web_app markup
async function sendTelegramMessage(token: string, chatId: number | string, text: string, parseMode: string = 'HTML', replyMarkup?: any) {
  try {
    const url = `${getTelegramApiBase()}/bot${token}/sendMessage`;
    const payload: any = {
      chat_id: chatId,
      text,
      parse_mode: parseMode,
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('Error sending telegram message:', err);
  }
}

// Helper: answer Telegram callback query (inline button clicks)
async function answerCallbackQuery(token: string, callbackQueryId: string, text?: string, showAlert: boolean = false) {
  try {
    const url = `${getTelegramApiBase()}/bot${token}/answerCallbackQuery`;
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      }),
    });
  } catch (err) {
    console.error('Error answering callback query:', err);
  }
}

// Helper: edit Telegram message text in place
async function editTelegramMessage(token: string, chatId: number | string, messageId: number, text: string, replyMarkup?: any) {
  try {
    const payload: any = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }
    await fetch(`${getTelegramApiBase()}/bot${token}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('Error editing telegram message:', err);
  }
}

// Helper: download photo from Telegram and save to public/uploads
async function downloadTelegramPhoto(token: string, fileId: string): Promise<string | null> {
  try {
    // 1. Get file path from Telegram
    const fileRes = await fetch(`${getTelegramApiBase()}/bot${token}/getFile?file_id=${fileId}`);
    const fileData = await fileRes.json();
    if (!fileData.ok || !fileData.result?.file_path) {
      console.error('Failed to get file info from Telegram:', fileData);
      return null;
    }

    const filePath = fileData.result.file_path;
    const downloadUrl = `${getTelegramApiBase()}/file/bot${token}/${filePath}`;

    // 2. Download file buffer
    const imgRes = await fetch(downloadUrl);
    const arrayBuffer = await imgRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 3. Save to public/uploads
    const uploadsDir = path.join(__dirname, 'public/uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const filename = `item-${Date.now()}-${Math.random().toString(36).substring(2, 7)}.jpg`;
    const localFilePath = path.join(uploadsDir, filename);
    fs.writeFileSync(localFilePath, buffer);

    return `/uploads/${filename}`;
  } catch (err) {
    console.error('Error downloading telegram photo:', err);
    return null;
  }
}

// Helper: download video from Telegram and save to public/uploads
async function downloadTelegramVideo(token: string, fileId: string): Promise<string | null> {
  try {
    const fileRes = await fetch(`${getTelegramApiBase()}/bot${token}/getFile?file_id=${fileId}`);
    const fileData = await fileRes.json();
    if (!fileData.ok || !fileData.result?.file_path) {
      console.error('Failed to get video file info from Telegram:', fileData);
      return null;
    }

    const filePath = fileData.result.file_path;
    const downloadUrl = `${getTelegramApiBase()}/file/bot${token}/${filePath}`;

    const vidRes = await fetch(downloadUrl);
    const arrayBuffer = await vidRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const uploadsDir = path.join(__dirname, 'public/uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const ext = path.extname(filePath) || '.mp4';
    const filename = `item-video-${Date.now()}-${Math.random().toString(36).substring(2, 7)}${ext}`;
    const localFilePath = path.join(uploadsDir, filename);
    fs.writeFileSync(localFilePath, buffer);

    return `/uploads/${filename}`;
  } catch (err) {
    console.error('Error downloading telegram video:', err);
    return null;
  }
}

// Parse measurements string into structured array
function parseMeasurements(input: string): Measurement[] {
  if (!input || input.toLowerCase() === 'пропустить' || input.toLowerCase() === '-' || input.trim() === '') {
    return [
      { label: "Длина", value: "Стандарт" },
      { label: "Состояние", value: "Archive" }
    ];
  }

  const measurements: Measurement[] = [];
  // Split by comma, semicolon, or newline
  const parts = input.split(/[,;\n]+/).map((p: string) => p.trim()).filter(Boolean);

  for (const part of parts) {
    // Try to split by : or -
    if (part.includes(':')) {
      const [lbl, val] = part.split(':');
      measurements.push({ label: lbl.trim(), value: val.trim() });
    } else if (part.includes('-')) {
      const [lbl, val] = part.split('-');
      measurements.push({ label: lbl.trim(), value: val.trim() });
    } else {
      // e.g. "Длина 70см"
      const match = part.match(/^([а-яa-z\s]+)\s+([\d\w\sсм]+)$/i);
      if (match) {
        measurements.push({ label: match[1].trim(), value: match[2].trim() });
      } else {
        measurements.push({ label: "Параметр", value: part });
      }
    }
  }

  if (measurements.length === 0) {
    measurements.push({ label: "Замеры", value: input });
  }

  return measurements;
}

// Generate detailed analytics message for Telegram
function renderStatsMessage(userId?: string | number): { text: string; markup: any } {
  const stats = getStats();
  const products = getProducts();
  const today = new Date().toISOString().slice(0, 10);
  const todayStats = stats.daily[today] || { visits: 0, pageViews: 0, buyClicks: 0, uniqueIps: [] };

  // Calculate top viewed products
  const productEntries = Object.entries(stats.items);
  productEntries.sort((a, b) => (b[1].views + b[1].buyClicks * 2) - (a[1].views + a[1].buyClicks * 2));
  const topProducts = productEntries.slice(0, 6);

  let text = `📊 <b>СТАТИСТИКА И АНАЛИТИКА INFINEGO</b>\n`;
  text += `<i>Дата обновления: ${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} (МСК)</i>\n\n`;

  text += `📅 <b>СЕГОДНЯ (${today}):</b>\n`;
  text += `• Уникальных посетителей: <b>${todayStats.uniqueIps.length}</b>\n`;
  text += `• Просмотров страниц: <b>${todayStats.pageViews || todayStats.visits}</b>\n`;
  text += `• Кликов «Купить в Telegram»: <b>${todayStats.buyClicks}</b>\n\n`;

  text += `📈 <b>ЗА ВСЁ ВРЕМЯ:</b>\n`;
  text += `• Всего визитов: <b>${stats.totalVisits}</b>\n`;
  text += `• Всего просмотров страниц: <b>${stats.totalPageViews}</b>\n`;
  text += `• Запросов на покупку вещей: <b>${stats.totalBuyClicks}</b>\n`;
  text += `• Активных вещей в каталоге: <b>${products.length}</b>\n\n`;

  text += `📢 <b>ПЕРЕХОДЫ В СОЦСЕТИ:</b>\n`;
  text += `• Telegram Канал: <b>${stats.socialClicks.telegramChannel || 0}</b>\n`;
  text += `• Pinterest: <b>${stats.socialClicks.pinterest || 0}</b>\n\n`;

  text += `🔥 <b>ТОП ПОПУЛЯРНЫХ ВЕЩЕЙ:</b>\n`;
  if (topProducts.length === 0) {
    text += `<i>Пока нет данных о просмотрах вещей. Как только покупатели откроют витрину, здесь появится рейтинг!</i>\n`;
  } else {
    topProducts.forEach(([id, item], idx) => {
      text += `${idx + 1}. <b>${escapeTelegramHtml(item.title || id)}</b>\n`;
      text += `   👁 Просмотров: <b>${item.views}</b> | 💬 Кликов купить: <b>${item.buyClicks}</b>\n`;
    });
  }

  const markup = {
    inline_keyboard: [
      [
        { text: '🔄 Обновить статистику', callback_data: 'refresh_stats' },
        { text: '📋 Каталог товаров', callback_data: 'menu_items' },
      ],
      [
        { text: '🌐 Открыть сайт', url: getSiteUrl() },
        { text: '📱 Mini App', web_app: { url: getMiniAppUrl(userId) } }
      ]
    ]
  };

  return { text, markup };
}

// Generate interactive catalog menu with delete buttons right inside Telegram
function renderItemsMenu(page = 0): { text: string; markup: any } {
  const products = getProducts();
  if (products.length === 0) {
    return {
      text: '📭 <b>Каталог INFINEGO пуст.</b>\n\nОтправьте фотографию вещи в этот чат, чтобы моментально добавить её на сайт!',
      markup: {
        inline_keyboard: [
          [{ text: '➕ Как добавить вещь', callback_data: 'help_add' }],
          [{ text: '🌐 Открыть сайт', url: getSiteUrl() }]
        ]
      }
    };
  }

  const pageSize = 4;
  const totalPages = Math.ceil(products.length / pageSize);
  const curPage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = products.slice(curPage * pageSize, (curPage + 1) * pageSize);

  let text = `📋 <b>КАТАЛОГ INFINEGO</b>\n<i>Страница ${curPage + 1} из ${totalPages} (всего позиций: ${products.length})</i>\n\n`;
  const keyboard: any[] = [];

  slice.forEach((p, idx) => {
    const globalIdx = curPage * pageSize + idx + 1;
    text += `<b>${globalIdx}. ${p.title}</b>\n💰 <code>${p.price}</code>\n🆔 ID: <code>${p.id}</code>\n\n`;
    keyboard.push([
      {
        text: `🗑 Удалить: ${p.title.slice(0, 22)}...`,
        callback_data: `del_item:${p.id}:${curPage}`,
      }
    ]);
  });

  const navRow: any[] = [];
  if (curPage > 0) {
    navRow.push({ text: '⬅️ Назад', callback_data: `page:${curPage - 1}` });
  }
  navRow.push({ text: '🔄 Обновить', callback_data: `page:${curPage}` });
  if (curPage < totalPages - 1) {
    navRow.push({ text: 'Вперед ➡️', callback_data: `page:${curPage + 1}` });
  }
  if (navRow.length > 0) {
    keyboard.push(navRow);
  }

  keyboard.push([
    { text: '➕ Как добавить вещь', callback_data: 'help_add' },
    { text: '🌐 Открыть сайт', url: getSiteUrl() }
  ]);

  return { text, markup: { inline_keyboard: keyboard } };
}

// Handle Telegram Callback Queries (inline button clicks)
async function handleTelegramCallbackQuery(token: string, query: any) {
  if (!query || !query.data) return;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const userId = query.from?.id;
  const data = query.data;

  // Проверка прав администратора
  const isAdmin = ADMIN_IDS.includes(userId) || ADMIN_IDS.includes(String(userId));
  if (!isAdmin) {
    await answerCallbackQuery(token, query.id, '⛔️ Доступ ограничен!', true);
    return;
  }

  if (data === 'menu_items' || data.startsWith('page:')) {
    const page = data.startsWith('page:') ? parseInt(data.split(':')[1], 10) || 0 : 0;
    const { text, markup } = renderItemsMenu(page);
    await answerCallbackQuery(token, query.id);
    if (chatId && messageId) {
      await editTelegramMessage(token, chatId, messageId, text, markup);
    }
    return;
  }

  if (data.startsWith('del_item:')) {
    const parts = data.split(':');
    const targetId = parts[1];
    const page = parseInt(parts[2], 10) || 0;

    const products = getProducts();
    const itemToDelete = products.find(p => p.id === targetId);
    const updated = products.filter(p => p.id !== targetId);
    saveProducts(updated);

    await answerCallbackQuery(
      token, 
      query.id, 
      itemToDelete ? `✅ Удалено: ${itemToDelete.title}` : '✅ Вещь удалена!', 
      false
    );

    const { text, markup } = renderItemsMenu(page);
    if (chatId && messageId) {
      await editTelegramMessage(token, chatId, messageId, text, markup);
    }
    return;
  }

  if (data === 'refresh_stats' || data === 'menu_stats') {
    await answerCallbackQuery(token, query.id, '🔄 Статистика обновлена', false);
    const { text, markup } = renderStatsMessage(userId);
    if (chatId && messageId) {
      await editTelegramMessage(token, chatId, messageId, text, markup);
    }
    return;
  }

  if (data === 'help_add') {
    await answerCallbackQuery(token, query.id);
    const text = `🖤 <b>ИНСТРУКЦИЯ ПО ДОБАВЛЕНИЮ ВЕЩЕЙ, ФОТО И ВИДЕО:</b>\n\n` +
      `<b>1. Добавление новой вещи одним сообщением:</b>\n` +
      `Отправьте 1 или несколько фото (альбомом) в чат, а в подписи укажите:\n` +
      `<code>Строка 1: Название (например: #jacket Rick Owens Dunks)\n` +
      `Строка 2: Цена (например: 65 000 ₽)\n` +
      `Строка 3: Замеры (например: Длина 70 см, Грудь 60 см)</code>\n\n` +
      `<b>2. Добавление по шагам (с несколькими фото):</b>\n` +
      `Отправьте фото без подписи (можно по одному или альбомом) — пока не введено название, каждое следующее фото добавляется к этому же посту. Затем напишите название, цену и замеры.\n\n` +
      `<b>3. Добавить доп. фото к уже опубликованной вещи:</b>\n` +
      `Отправьте фото (или альбом) с подписью <code>+фото</code> (прикрепится к последней вещи) или <code>+фото название/ID</code>.\n\n` +
      `<b>4. Добавление видео к вещи 🎬:</b>\n` +
      `• Отправьте видеоролик прямо сюда в чат.\n` +
      `• Если в подписи к видео написать название вещи (или её ID), видео прикрепится к ней.\n` +
      `• Если отправить видео без подписи, оно автоматически прикрепится к самой последней добавленной вещи!\n\n` +
      `<b>5. Через Mini App:</b>\n` +
      `Нажмите кнопку <b>«Каталог ⚙️»</b> внизу экрана или откройте Mini App для редактирования фото, порядка снимков, видео и параметров.`;
    const markup = {
      inline_keyboard: [
        [{ text: '📋 Открыть каталог товаров', callback_data: 'menu_items' }],
        [{ text: '📱 Открыть Mini App', web_app: { url: getMiniAppUrl(userId) } }]
      ]
    };
    if (chatId && messageId) {
      await editTelegramMessage(token, chatId, messageId, text, markup);
    }
    return;
  }
}

// Finalize buffered Telegram album (media group)
async function finalizeTelegramMediaGroup(groupKey: string) {
  const group = mediaGroupBuffers[groupKey];
  if (!group) return;
  delete mediaGroupBuffers[groupKey];

  const { token, chatId, fileIds, caption } = group;
  if (!fileIds.length) return;

  await sendTelegramMessage(token, chatId, `⏳ Загружаю ${fileIds.length} фото на сервер...`);
  const uploadedUrls: string[] = [];
  for (const fileId of fileIds) {
    const url = await downloadTelegramPhoto(token, fileId);
    if (url) uploadedUrls.push(url);
  }

  if (uploadedUrls.length === 0) {
    await sendTelegramMessage(token, chatId, '❌ Ошибка при скачивании фото. Попробуйте еще раз.');
    return;
  }

  await processUploadedTelegramPhotos(token, chatId, uploadedUrls, caption);
}

// Handle 1 or more uploaded Telegram photos (publish, attach to existing, or add to draft)
async function processUploadedTelegramPhotos(
  token: string,
  chatId: number | string,
  imageUrls: string[],
  caption: string
) {
  if (!imageUrls.length) return;

  // Check if caption requests attaching photo(s) to an existing item: "+фото" or "/addphoto"
  const attachMatch = caption.match(/^(?:\+фото|\+photo|\/addphoto)\b(.*)$/i);
  if (attachMatch) {
    const query = (attachMatch[1] || '').trim();
    const products = getProducts();
    if (products.length === 0) {
      await sendTelegramMessage(token, chatId, 'Каталог пуст. Сначала добавьте вещь!');
      return;
    }

    let targetIndex = 0;
    if (query) {
      const foundIdx = products.findIndex(
        p => p.title.toLowerCase().includes(query.toLowerCase()) || p.id.toLowerCase() === query.toLowerCase()
      );
      if (foundIdx !== -1) targetIndex = foundIdx;
    }

    const existingImages = normalizeProductImages(products[targetIndex]);
    const merged = [...existingImages];
    for (const url of imageUrls) {
      if (!merged.includes(url)) merged.push(url);
    }
    products[targetIndex].images = merged;
    products[targetIndex].image = merged[0];
    saveProducts(products);

    const miniAppUrl = getMiniAppUrl(chatId);
    await sendTelegramMessage(
      token,
      chatId,
      `✅ <b>Добавлено фото (${imageUrls.length} шт.) к вещи:</b>\n\n🏷 <b>${products[targetIndex].title}</b>\n<b>Всего фото:</b> ${merged.length} шт.`,
      'HTML',
      {
        inline_keyboard: [
          [{ text: '⚡️ Открыть в Mini App', web_app: { url: miniAppUrl } }],
          [{ text: '🌐 Открыть сайт', url: getSiteUrl() }]
        ]
      }
    );
    return;
  }

  // Publish immediately if caption has item details
  if (caption) {
    const lines = caption.split('\n').map((l: string) => l.trim()).filter(Boolean);
    const title = lines[0] || 'ARCHIVE ITEM';
    const price = lines[1] || 'ЦЕНА ПО ЗАПРОСУ';
    const measurementsRaw = lines.slice(2).join(', ');
    const measurements = parseMeasurements(measurementsRaw);

    const category = detectCategory(title, caption);
    const newItem: ProductItem = {
      id: `inf-${Date.now().toString(36)}`,
      title: title.toUpperCase(),
      price: cleanPrice(price),
      image: imageUrls[0],
      images: imageUrls,
      measurements,
      category,
    };

    const products = getProducts();
    products.unshift(newItem);
    saveProducts(products);

    delete userDrafts[chatId];
    const miniAppUrl = getMiniAppUrl(chatId);
    const successMsg = `✅ <b>Товар опубликован на сайте!</b>\n\n🏷 <b>Название:</b> ${newItem.title}\n📁 <b>Группа:</b> #${newItem.category?.toUpperCase()}\n💰 <b>Цена:</b> ${newItem.price}\n<b>Фото:</b> ${imageUrls.length} шт.\n📏 <b>Замеры:</b> ${measurements.map(m => `${m.label}: ${m.value}`).join(', ')}\n\nВещь уже отображается в витрине INFINEGO!`;
    const replyMarkup = {
      inline_keyboard: [
        [{ text: '⚡️ Открыть в Mini App', web_app: { url: miniAppUrl } }],
        [{ text: '🌐 Открыть сайт', url: getSiteUrl() }]
      ]
    };
    await sendTelegramMessage(token, chatId, successMsg, 'HTML', replyMarkup);
    return;
  }

  // Step-by-step: if already waiting for title, append photos to the same draft
  const existingDraft = userDrafts[chatId];
  if (existingDraft && existingDraft.step === 'title') {
    for (const url of imageUrls) {
      if (!existingDraft.images.includes(url)) {
        existingDraft.images.push(url);
      }
    }
    await sendTelegramMessage(
      token,
      chatId,
      `<b>Фото добавлено!</b> Всего загружено: <b>${existingDraft.images.length} шт.</b>\n\nОтправьте ещё фото или введите <b>название вещи</b> (Шаг 1 из 3):`
    );
    return;
  }

  userDrafts[chatId] = {
    step: 'title',
    imageUrl: imageUrls[0],
    images: [...imageUrls],
  };

  await sendTelegramMessage(
    token,
    chatId,
    `<b>Фото сохранено (${imageUrls.length} шт.)!</b>\n\nШаг 1 из 3: Отправьте ещё фото (если нужно) или введите <b>название вещи</b> (можно указать хэштег, например: <code>#hoodie RICK OWENS</code>):`
  );
}

// Process incoming Telegram update (Message)
async function handleTelegramMessage(token: string, message: any) {
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const userId = message.from?.id || message.chat.id;
  const text = message.text ? message.text.trim() : '';
  const caption = message.caption ? message.caption.trim() : '';

  // Проверка прав администратора
  const isAdmin = ADMIN_IDS.includes(userId) || ADMIN_IDS.includes(String(userId));
  if (!isAdmin) {
    await sendTelegramMessage(
      token, 
      chatId, 
      `⛔️ <b>ДОСТУП ОГРАНИЧЕН</b>\n\nЭтот бот предназначен исключительно для администраторов INFINEGO.\nВаш Telegram ID: <code>${userId}</code>\n\nОбратитесь к главному администратору для предоставления доступа.`
    );
    return;
  }

  // 1. Command /start
  if (text === '/start' || text === '/menu') {
    delete userDrafts[chatId];
    const miniAppUrl = getMiniAppUrl(userId);
    setupBotMenuButton(token);

    const welcome = `<b>INFINEGO BOUTIQUE // ПАНЕЛЬ УПРАВЛЕНИЯ</b> 🖤\n\nДобро пожаловать! Вы авторизованы как администратор.\n\n👇 <b>Выберите действие прямо в чате:</b>\nНажмите <b>«Каталог товаров»</b>, чтобы просмотреть все вещи и удалять их в 1 клик прямо здесь без каких-либо сайтов и логинов!`;

    const replyMarkup = {
      inline_keyboard: [
        [
          {
            text: '📊 Статистика и аналитика',
            callback_data: 'menu_stats',
          },
        ],
        [
          {
            text: '📋 Каталог товаров (Список и удаление)',
            callback_data: 'menu_items',
          },
        ],
        [
          {
            text: '➕ Инструкция по добавлению вещей',
            callback_data: 'help_add',
          },
        ],
        [
          {
            text: '🌐 Открыть витрину сайта',
            url: getSiteUrl(),
          },
        ],
        [
          {
            text: '📱 Web-приложение (Mini App)',
            web_app: { url: miniAppUrl },
          },
        ],
      ],
    };

    await sendTelegramMessage(token, chatId, welcome, 'HTML', replyMarkup);
    return;
  }

  // 1.1 Command /stats or /analytics
  if (text === '/stats' || text === '/analytics' || text === '/stat' || text.toLowerCase() === 'статистика') {
    delete userDrafts[chatId];
    const { text: statsText, markup } = renderStatsMessage(userId);
    await sendTelegramMessage(token, chatId, statsText, 'HTML', markup);
    return;
  }

  // 2. Command /cancel
  if (text === '/cancel') {
    delete userDrafts[chatId];
    await sendTelegramMessage(token, chatId, '❌ Действие отменено.');
    return;
  }

  // 3. Command /items
  if (text === '/items') {
    const products = getProducts();
    const miniAppUrl = getMiniAppUrl(userId);
    if (products.length === 0) {
      await sendTelegramMessage(token, chatId, 'Каталог пуст.');
      return;
    }
    let listText = `<b>Каталог INFINEGO (${products.length} позиций):</b>\n\n`;
    products.forEach((p, idx) => {
      listText += `${idx + 1}. <b>${p.title}</b> — ${p.price}\nID: <code>${p.id}</code>\n\n`;
    });
    listText += `Управлять всеми вещами можно прямо в Mini App 👇`;

    const replyMarkup = {
      inline_keyboard: [
        [
          {
            text: '⚡️ Открыть Mini App',
            web_app: { url: miniAppUrl },
          },
        ],
      ],
    };

    await sendTelegramMessage(token, chatId, listText, 'HTML', replyMarkup);
    return;
  }

  // 4. Command /del <id>
  if (text.startsWith('/del ') || text.startsWith('/delete ')) {
    const targetId = text.split(' ')[1]?.trim();
    if (!targetId) {
      await sendTelegramMessage(token, chatId, 'Укажите ID вещи. Пример: /del inf-01');
      return;
    }
    const products = getProducts();
    const updated = products.filter(p => p.id !== targetId);
    if (updated.length === products.length) {
      await sendTelegramMessage(token, chatId, `Вещь с ID ${targetId} не найдена.`);
    } else {
      saveProducts(updated);
      await sendTelegramMessage(token, chatId, `✅ Вещь ${targetId} удалена из каталога.`);
    }
    return;
  }

  // 5. Handling Photo (single or media group album)
  if (message.photo && Array.isArray(message.photo) && message.photo.length > 0) {
    const photo = message.photo[message.photo.length - 1];

    // If part of an album (media_group_id), buffer all photos before processing
    if (message.media_group_id) {
      const groupKey = `${chatId}:${message.media_group_id}`;
      const existing = mediaGroupBuffers[groupKey];
      if (existing) {
        clearTimeout(existing.timer);
        existing.fileIds.push(photo.file_id);
        if (caption && !existing.caption) {
          existing.caption = caption;
        }
        existing.timer = setTimeout(() => {
          void finalizeTelegramMediaGroup(groupKey);
        }, 1100);
      } else {
        mediaGroupBuffers[groupKey] = {
          token,
          chatId,
          fileIds: [photo.file_id],
          caption,
          timer: setTimeout(() => {
            void finalizeTelegramMediaGroup(groupKey);
          }, 1100),
        };
      }
      return;
    }

    await sendTelegramMessage(token, chatId, '⏳ Загружаю фотографию на сервер...');
    const imageUrl = await downloadTelegramPhoto(token, photo.file_id);
    if (!imageUrl) {
      await sendTelegramMessage(token, chatId, '❌ Ошибка при скачивании фото. Попробуйте еще раз.');
      return;
    }

    await processUploadedTelegramPhotos(token, chatId, [imageUrl], caption);
    return;
  }

  // 6. Handle multi-step responses
  const currentDraft = userDrafts[chatId];
  if (currentDraft && text) {
    if (currentDraft.step === 'title') {
      currentDraft.title = text.toUpperCase();
      currentDraft.step = 'price';
      await sendTelegramMessage(token, chatId, `🏷 Название: <b>${currentDraft.title}</b>\n\nШаг 2 из 3: Укажите <b>цену вещи</b> (например: <code>45 000 ₽</code>):`);
      return;
    }

    if (currentDraft.step === 'price') {
      currentDraft.price = cleanPrice(text);
      currentDraft.step = 'measurements';
      await sendTelegramMessage(token, chatId, `💰 Цена: <b>${currentDraft.price}</b>\n\nШаг 3 из 3: Укажите <b>замеры изделия</b> (или отправьте "<b>пропустить</b>"):\n<i>Пример: Длина 72 см, Грудь 60 см, Рукав 66 см</i>`);
      return;
    }

    if (currentDraft.step === 'measurements') {
      const measurements = parseMeasurements(text);
      const category = detectCategory(currentDraft.title || '', text);
      const draftImages = currentDraft.images && currentDraft.images.length > 0
        ? currentDraft.images
        : [currentDraft.imageUrl];
      const newItem: ProductItem = {
        id: `inf-${Date.now().toString(36)}`,
        title: currentDraft.title || 'ARCHIVE ITEM',
        price: currentDraft.price || 'ЦЕНА ПО ЗАПРОСУ',
        image: draftImages[0],
        images: draftImages,
        measurements,
        category,
      };

      const products = getProducts();
      products.unshift(newItem);
      saveProducts(products);

      delete userDrafts[chatId];
      const miniAppUrl = getMiniAppUrl(userId);
      const successMsg = `✅ <b>Вещь успешно добавлена в каталог!</b>\n\n🏷 <b>${newItem.title}</b>\n📁 <b>Группа:</b> #${newItem.category?.toUpperCase()}\n💰 <b>${newItem.price}</b>\n<b>Фото:</b> ${draftImages.length} шт.\n📏 <b>Замеры:</b> ${measurements.map(m => `${m.label}: ${m.value}`).join(' | ')}\n\nКарточка сразу появилась на сайте! 🖤`;
      const replyMarkup = {
        inline_keyboard: [
          [{ text: '⚡️ Открыть в Mini App', web_app: { url: miniAppUrl } }],
          [{ text: '🌐 Открыть сайт', url: getSiteUrl() }]
        ]
      };
      await sendTelegramMessage(token, chatId, successMsg, 'HTML', replyMarkup);
      return;
    }
  }

  // 7. Handling Video upload in Telegram chat
  const videoObj = message.video || message.animation || (message.document && message.document.mime_type?.startsWith('video/') ? message.document : null);
  if (videoObj && videoObj.file_id) {
    await sendTelegramMessage(token, chatId, '⏳ Загружаю видеоролик на сервер...');
    const videoUrl = await downloadTelegramVideo(token, videoObj.file_id);
    if (!videoUrl) {
      await sendTelegramMessage(token, chatId, '❌ Ошибка при скачивании видеоролика.');
      return;
    }

    const products = getProducts();
    if (products.length === 0) {
      await sendTelegramMessage(token, chatId, 'Сначала добавьте вещь с фотографией, а затем прикрепите к ней видео!');
      return;
    }

    // Attach video to the latest product or product matching caption
    let targetIndex = 0;
    if (caption) {
      const foundIdx = products.findIndex(p => p.title.toLowerCase().includes(caption.toLowerCase()) || p.id === caption);
      if (foundIdx !== -1) targetIndex = foundIdx;
    }

    products[targetIndex].video = videoUrl;
    saveProducts(products);

    const miniAppUrl = getMiniAppUrl(userId);
    await sendTelegramMessage(
      token,
      chatId,
      `✅ <b>Видеоролик успешно прикреплен к вещи:</b>\n\n🏷 <b>${products[targetIndex].title}</b>\n\nТеперь в модальном окне товара на сайте и в Mini App доступен переключатель VIDEO!`,
      'HTML',
      {
        inline_keyboard: [
          [{ text: '⚡️ Открыть в Mini App', web_app: { url: miniAppUrl } }],
          [{ text: '🌐 Открыть сайт', url: getSiteUrl() }]
        ]
      }
    );
    return;
  }

  // Default reply if no draft active and not a command
  const miniAppUrl = getMiniAppUrl(userId);
  await sendTelegramMessage(
    token, 
    chatId, 
    'Отправьте фотографию вещи или откройте Mini App для управления каталогом.',
    'HTML',
    {
      inline_keyboard: [
        [{ text: '⚡️ Открыть Mini App', web_app: { url: miniAppUrl } }]
      ]
    }
  );
}

// Polling loop for local / server environments without external webhook
let isPolling = false;
let pollingOffset = 0;
let lastBotError: string | null = null;
let botVerified = false;

function formatFetchError(err: any, fallback: string): string {
  const code = err?.cause?.code || err?.code;
  const causeMsg = err?.cause?.message;
  const msg = err?.message || fallback;
  if (code && causeMsg) return `${msg} (${code}: ${causeMsg})`;
  if (code) return `${msg} (${code})`;
  if (causeMsg) return `${msg} (${causeMsg})`;
  return msg;
}

async function startTelegramPolling(token: string) {
  if (isPolling) return;
  isPolling = true;
  lastBotError = null;
  console.log('[Telegram Bot] Starting long polling loop...');

  // Verify token via getMe
  try {
    const meRes = await fetch(`${getTelegramApiBase()}/bot${token}/getMe`);
    const meData = await meRes.json();
    if (meData.ok && meData.result) {
      botVerified = true;
      console.log(`[Telegram Bot] Connected as @${meData.result.username}`);
    } else {
      botVerified = false;
      lastBotError = `getMe ${meData.error_code || ''}: ${meData.description || 'Invalid token'}`.trim();
      console.error('[Telegram Bot] getMe failed:', lastBotError);
    }
  } catch (err: any) {
    botVerified = false;
    lastBotError = formatFetchError(err, 'Network error on getMe');
    console.error('[Telegram Bot] getMe network error:', lastBotError);
  }

  // Delete webhook first to allow polling
  try {
    await fetch(`${getTelegramApiBase()}/bot${token}/deleteWebhook`);
  } catch (err) {
    console.error('Error deleting webhook for polling:', err);
  }

  while (isPolling) {
    const config = getBotConfig();
    if (!config.token || !config.active) {
      isPolling = false;
      break;
    }

    try {
      const res = await fetch(`${getTelegramApiBase()}/bot${token}/getUpdates?offset=${pollingOffset}&timeout=25`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.result)) {
        lastBotError = null;
        botVerified = true;
        for (const update of data.result) {
          pollingOffset = update.update_id + 1;
          if (update.message) {
            await handleTelegramMessage(token, update.message);
          }
          if (update.callback_query) {
            await handleTelegramCallbackQuery(token, update.callback_query);
          }
        }
      } else {
        lastBotError = `getUpdates ${data.error_code || ''}: ${data.description || 'Unknown error'}`.trim();
        console.error('[Telegram Bot] Polling error:', lastBotError);
        if (data.error_code === 401) {
          botVerified = false;
          await new Promise(r => setTimeout(r, 15000));
        } else {
          await new Promise(r => setTimeout(r, 4000));
        }
      }
    } catch (err: any) {
      lastBotError = formatFetchError(err, 'Polling fetch error');
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

// -------------------------------------------------------------
// REST API ENDPOINTS
// -------------------------------------------------------------

// Middleware to enforce admin authentication for mutations (POST, PUT, DELETE, Upload, Config)
function requireAdminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  // Check authorization header or auth query param
  const authHeader = req.headers['authorization'];
  const authQuery = req.query.auth as string | undefined;
  const rawToken = authHeader ? authHeader.replace(/^Bearer\s+/i, '').trim() : (authQuery || '').trim();
  const token = rawToken && rawToken !== 'undefined' && rawToken !== 'null' ? rawToken : '';

  if (token) {
    const authResult = verifyAdminAuthToken(token);
    if (authResult.valid) {
      return next();
    }
  }

  // Also check if Telegram initData is provided in header
  const initDataHeader = String(req.headers['x-telegram-init-data'] || '').trim();
  if (initDataHeader) {
    const botConfig = getBotConfig();
    const initDataResult = verifyTelegramInitData(initDataHeader, botConfig.token);
    if (initDataResult.valid && initDataResult.user?.id) {
      const tgUserId = initDataResult.user.id;
      if (ADMIN_IDS.includes(tgUserId) || ADMIN_IDS.includes(String(tgUserId))) {
        return next();
      }
    }
  }

  return res.status(403).json({
    ok: false,
    error: 'Доступ запрещен. Только администраторы могут вносить изменения.',
    code: 'ACCESS_DENIED'
  });
}

// Verification endpoint for miniapp to check admin status
app.get('/api/auth/verify', (req, res) => {
  const authHeader = req.headers['authorization'];
  const authQuery = req.query.auth as string | undefined;
  const rawToken = authHeader ? authHeader.replace(/^Bearer\s+/i, '').trim() : (authQuery || '').trim();
  const token = rawToken && rawToken !== 'undefined' && rawToken !== 'null' ? rawToken : '';

  if (token) {
    const authResult = verifyAdminAuthToken(token);
    if (authResult.valid) {
      return res.json({ ok: true, admin: true, userId: authResult.userId });
    }
  }

  const botConfig = getBotConfig();
  const initDataHeader = String(req.headers['x-telegram-init-data'] || '').trim();
  if (initDataHeader) {
    if (!botConfig.token) {
      return res.status(503).json({
        ok: false,
        admin: false,
        missingBotToken: true,
        error: 'На сервере не настроен TELEGRAM_BOT_TOKEN. Добавьте токен бота в .env и перезапустите сервер.'
      });
    }
    const initDataResult = verifyTelegramInitData(initDataHeader, botConfig.token);
    if (initDataResult.valid && initDataResult.user?.id) {
      const tgUserId = initDataResult.user.id;
      if (ADMIN_IDS.includes(tgUserId) || ADMIN_IDS.includes(String(tgUserId))) {
        // Return fresh session token for future requests
        const sessionToken = generateAdminAuthToken(tgUserId);
        return res.json({ ok: true, admin: true, userId: tgUserId, token: sessionToken });
      }
      return res.status(403).json({
        ok: false,
        admin: false,
        error: `Ваш Telegram ID (${tgUserId}) не добавлен в список администраторов.`
      });
    }
    return res.status(403).json({
      ok: false,
      admin: false,
      error: 'Не удалось подтвердить подпись Telegram. Откройте Mini App заново через бота.'
    });
  }

  if (!botConfig.token) {
    return res.status(503).json({
      ok: false,
      admin: false,
      missingBotToken: true,
      error: 'На сервере не настроен TELEGRAM_BOT_TOKEN. Добавьте токен бота в .env и перезапустите сервер.'
    });
  }

  return res.status(403).json({
    ok: false,
    admin: false,
    error: 'Откройте Mini App через Telegram-бота (кнопка «Каталог» или /start).'
  });
});

// 1. Get all products (Public - needed for customer showcase)
app.get('/api/items', (req, res) => {
  const products = getProducts();
  res.json({ ok: true, items: products });
});

// 2. Add product directly (from web admin or bot) - PROTECTED
app.post('/api/items', requireAdminAuth, (req, res) => {
  const { title, price, image, images, video, measurements, category } = req.body || {};
  const rawImages: string[] = [];
  if (Array.isArray(images)) {
    for (const img of images) {
      if (isSafeMediaUrl(img) && !rawImages.includes(img.trim())) {
        rawImages.push(img.trim());
      }
    }
  }
  if (isSafeMediaUrl(image) && !rawImages.includes(String(image).trim())) {
    rawImages.unshift(String(image).trim());
  }

  const safeTitle = sanitizeShortText(title, 180);
  if (!safeTitle || rawImages.length === 0) {
    return res.status(400).json({ ok: false, error: 'Title and at least one valid image are required' });
  }

  if (video !== undefined && video !== '' && !isSafeMediaUrl(video)) {
    return res.status(400).json({ ok: false, error: 'Invalid video URL' });
  }

  const detectedCategory = sanitizeShortText(category, 40) || detectCategory(safeTitle);
  const safeMeasurements: Measurement[] = Array.isArray(measurements)
    ? measurements
        .filter((m: any) => m && typeof m.label === 'string' && typeof m.value === 'string')
        .slice(0, 20)
        .map((m: any) => ({
          label: sanitizeShortText(m.label, 60) || 'Параметр',
          value: sanitizeShortText(m.value, 120) || '-',
        }))
    : [];

  const newItem: ProductItem = {
    id: `inf-${Date.now().toString(36)}`,
    title: safeTitle.toUpperCase(),
    price: cleanPrice(sanitizeShortText(price, 60) || 'ЦЕНА ПО ЗАПРОСУ'),
    image: rawImages[0],
    images: rawImages,
    video: video ? String(video).trim() : undefined,
    measurements: safeMeasurements.length > 0
      ? safeMeasurements
      : [{ label: 'Состояние', value: 'Archive' }],
    category: detectedCategory,
  };

  const products = getProducts();
  products.unshift(newItem);
  saveProducts(products);

  res.json({ ok: true, item: newItem });
});

// 3. Delete product - PROTECTED
app.delete('/api/items/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  const products = getProducts();
  const updated = products.filter(p => p.id !== id);
  saveProducts(updated);
  res.json({ ok: true, deleted: products.length !== updated.length });
});

// 3.1. Update product - PROTECTED
app.put('/api/items/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  const { title, price, image, images, video, measurements, category } = req.body || {};
  const products = getProducts();
  const index = products.findIndex(p => p.id === id);
  if (index === -1) {
    return res.status(404).json({ ok: false, error: 'Вещь не найдена' });
  }

  const safeTitle = sanitizeShortText(title, 180);
  const safePrice = sanitizeShortText(price, 60);
  if (safeTitle) products[index].title = safeTitle.toUpperCase();
  if (safePrice) products[index].price = cleanPrice(safePrice);

  if (Array.isArray(images)) {
    const cleanImgs: string[] = [];
    for (const img of images) {
      if (isSafeMediaUrl(img) && !cleanImgs.includes(img.trim())) {
        cleanImgs.push(img.trim());
      }
    }
    if (cleanImgs.length > 0) {
      products[index].images = cleanImgs;
      products[index].image = cleanImgs[0];
    }
  } else if (isSafeMediaUrl(image)) {
    const imgStr = String(image).trim();
    products[index].image = imgStr;
    const existing = Array.isArray(products[index].images) ? products[index].images! : [];
    if (existing.length <= 1) {
      products[index].images = [imgStr];
    } else {
      products[index].images = [imgStr, ...existing.filter(x => x !== imgStr)];
    }
  }

  if (video !== undefined) {
    if (video === '' || video === null) {
      products[index].video = undefined;
    } else if (isSafeMediaUrl(video)) {
      products[index].video = String(video).trim();
    } else {
      return res.status(400).json({ ok: false, error: 'Invalid video URL' });
    }
  }

  if (Array.isArray(measurements)) {
    products[index].measurements = measurements
      .filter((m: any) => m && typeof m.label === 'string' && typeof m.value === 'string')
      .slice(0, 20)
      .map((m: any) => ({
        label: sanitizeShortText(m.label, 60) || 'Параметр',
        value: sanitizeShortText(m.value, 120) || '-',
      }));
  }

  const safeCategory = sanitizeShortText(category, 40);
  if (safeCategory) products[index].category = safeCategory;
  else if (safeTitle) products[index].category = detectCategory(safeTitle);

  saveProducts(products);
  res.json({ ok: true, item: products[index] });
});

// 3.2. Telegram Mini App dedicated route
app.get('/miniapp', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/miniapp.html'));
});

app.get('/admin', (req, res) => {
  res.redirect('/miniapp');
});

// 4. Upload photo or video from web/miniapp - PROTECTED
app.post('/api/upload', requireAdminAuth, (req, res) => {
  try {
    const { imageBase64, videoBase64, filename } = req.body;
    const mediaBase64 = videoBase64 || imageBase64;
    if (!mediaBase64) {
      return res.status(400).json({ ok: false, error: 'No media file provided' });
    }

    // Strip base64 metadata header if present
    const base64Data = mediaBase64.replace(/^data:(image|video)\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    const uploadsDir = path.join(__dirname, 'public/uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const isVideo = Boolean(videoBase64) || (filename && /\.(mp4|mov|webm|m4v)$/i.test(filename));
    const prefix = isVideo ? 'web-video' : 'web';
    // Strictly whitelist allowed extensions to prevent any malicious script/file execution
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.mov', '.webm'];
    const originalExt = path.extname(filename || '').toLowerCase();
    const safeExt = allowedExtensions.includes(originalExt) ? originalExt : (isVideo ? '.mp4' : '.jpg');
    const safeName = `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
    const filePath = path.join(uploadsDir, safeName);
    fs.writeFileSync(filePath, buffer);

    res.json({ ok: true, url: `/uploads/${safeName}` });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ ok: false, error: 'Failed to upload media' });
  }
});

// 4.1. Event Tracking API (Public - used by website visitors, with strict input validation)
const ALLOWED_TRACK_TYPES = new Set(['visit', 'page_view', 'product_view', 'buy_click', 'social_click']);
app.post('/api/track', (req, res) => {
  try {
    const { type, productId, title, target, visitorId } = req.body || {};
    const clientIp = (req.headers['x-forwarded-for'] as string || req.socket.remoteAddress || '').split(',')[0].trim();

    if (typeof type === 'string' && ALLOWED_TRACK_TYPES.has(type)) {
      recordStatEvent({
        type: type as 'visit' | 'page_view' | 'product_view' | 'buy_click' | 'social_click',
        productId: typeof productId === 'string' ? productId : undefined,
        title: typeof title === 'string' ? title : undefined,
        target: target === 'telegram' || target === 'pinterest' ? target : undefined,
        visitorId: typeof visitorId === 'string' ? visitorId : undefined,
        ip: clientIp,
      });
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false });
  }
});

// 4.2. Get Statistics API (Protected - for bot / miniapp)
app.get('/api/stats', requireAdminAuth, (req, res) => {
  const stats = getStats();
  const today = new Date().toISOString().slice(0, 10);
  const todayStats = stats.daily[today] || { visits: 0, pageViews: 0, buyClicks: 0, uniqueIps: [] };

  res.json({
    ok: true,
    stats,
    today: {
      date: today,
      visits: todayStats.visits,
      pageViews: todayStats.pageViews,
      uniqueVisitors: todayStats.uniqueIps.length,
      buyClicks: todayStats.buyClicks,
    },
  });
});

// 5. Telegram Bot Status & Info
app.get('/api/telegram/status', async (req, res) => {
  const config = getBotConfig();
  const products = getProducts();

  res.json({
    ok: true,
    active: config.active,
    botUsername: config.botUsername || null,
    botName: config.botName || null,
    totalItems: products.length,
    hasToken: Boolean(config.token),
    botVerified,
    lastError: lastBotError,
  });
});

// 6. Setup Telegram Bot Token - PROTECTED
app.post('/api/telegram/setup', requireAdminAuth, async (req, res) => {
  const { token } = req.body || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ ok: false, error: 'Token is required' });
  }

  const cleanToken = token.trim();
  if (!/^\d{5,16}:[A-Za-z0-9_-]{20,80}$/.test(cleanToken)) {
    return res.status(400).json({
      ok: false,
      error: 'Неверный формат токена бота.',
    });
  }

  try {
    // Validate token with Telegram getMe API
    const testRes = await fetch(`${getTelegramApiBase()}/bot${cleanToken}/getMe`);
    const testData = await testRes.json();

    if (!testData.ok || !testData.result) {
      return res.status(400).json({
        ok: false,
        error: 'Неверный токен бота. Проверьте токен, полученный от @BotFather.',
      });
    }

    const botInfo = testData.result;

    const config: BotConfig = {
      token: cleanToken,
      botUsername: botInfo.username,
      botName: botInfo.first_name,
      active: true,
    };

    saveBotConfig(config);

    // Stop previous polling and start new polling loop
    isPolling = false;
    setTimeout(() => {
      startTelegramPolling(cleanToken);
    }, 500);

    res.json({
      ok: true,
      botUsername: botInfo.username,
      botName: botInfo.first_name,
      message: `Бот @${botInfo.username} успешно подключен и готов принимать фото!`,
    });
  } catch (err: any) {
    console.error('Error setting up Telegram bot:', err);
    res.status(500).json({ ok: false, error: err.message || 'Ошибка подключения к Telegram' });
  }
});

// 7. Webhook receiver for Telegram (verifies X-Telegram-Bot-Api-Secret-Token)
app.post('/api/telegram/webhook', async (req, res) => {
  const secretHeader = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  const providedBuf = Buffer.from(secretHeader, 'utf8');
  const expectedBuf = Buffer.from(TELEGRAM_WEBHOOK_SECRET, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return res.status(403).json({ ok: false, error: 'Unauthorized webhook' });
  }

  res.sendStatus(200);
  const config = getBotConfig();
  if (config.token && req.body) {
    try {
      if (req.body.message) {
        await handleTelegramMessage(config.token, req.body.message);
      }
      if (req.body.callback_query) {
        await handleTelegramCallbackQuery(config.token, req.body.callback_query);
      }
    } catch (err) {
      console.error('Error handling webhook update:', err);
    }
  }
});

// Initialize existing bot on startup if token is configured
const initialConfig = getBotConfig();
if (initialConfig.token && initialConfig.active) {
  startTelegramPolling(initialConfig.token);
  setupBotMenuButton(initialConfig.token);
}

// -------------------------------------------------------------
// VITE / SPA INTEGRATION
// -------------------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, 'dist/index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[INFINEGO] Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
