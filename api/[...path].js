const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { promisify } = require('util');
const { del: deleteBlob, put: putBlob } = require('@vercel/blob');
const { getPool } = require('../lib/db');

const pbkdf2 = promisify(crypto.pbkdf2);
const SESSION_COOKIE = 'tech_access_session';
const SESSION_HOURS = 8;
const PASSWORD_ITERATIONS = 210000;
const ACCOUNT_CODE_MINUTES = 10;
const PRODUCT_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const PRODUCT_IMAGE_TYPES = {
  'image/jpeg': { extension: 'jpg', signature: (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  'image/png': { extension: 'png', signature: (buffer) => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: 'webp', signature: (buffer) => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' }
};
const CAMPAIGN_GOALS = {
  best_sellers: 'Promote current best-selling products.',
  new_arrivals: 'Introduce newly added products without making unsupported product claims.',
  catalogue_awareness: 'Encourage customers to explore the tech accessories catalogue.'
};
let mailTransport;
const resources = {
  products: {
    table: 'products',
    roles: ['admin', 'staff', 'customer'],
    writeRoles: ['admin', 'staff'],
    fields: ['sku', 'name', 'category', 'description', 'price', 'image_url', 'active'],
    search: ['p.sku', 'p.name', 'p.category', 'p.description'],
    query: `SELECT p.*, i.quantity AS stock, i.low_stock_threshold
      FROM products p LEFT JOIN inventory i ON i.product_id = p.id`,
    orderBy: 'p.name'
  },
  categories: {
    table: 'categories',
    roles: ['admin', 'staff'],
    writeRoles: ['admin', 'staff'],
    fields: ['name'],
    search: ['name']
  },
  inventory: {
    table: 'inventory',
    roles: ['admin', 'staff'],
    writeRoles: ['admin', 'staff'],
    fields: ['product_id', 'supplier_id', 'quantity', 'low_stock_threshold'],
    search: ['p.name', 'p.sku', 's.name'],
    query: `SELECT i.*, p.name AS product_name, p.sku, s.name AS supplier_name
      FROM inventory i JOIN products p ON p.id = i.product_id
      LEFT JOIN suppliers s ON s.id = i.supplier_id`
  },
  suppliers: {
    table: 'suppliers',
    roles: ['admin', 'staff'],
    writeRoles: ['admin', 'staff'],
    fields: ['name', 'contact_name', 'email', 'phone', 'address'],
    search: ['name', 'contact_name', 'email', 'phone']
  },
  staff: {
    table: 'users',
    roles: ['admin'],
    writeRoles: ['admin'],
    fields: ['username', 'display_name', 'email'],
    search: ['username', 'display_name', 'email'],
    role: 'staff'
  },
  customers: {
    table: 'users',
    roles: ['admin'],
    writeRoles: [],
    fields: ['username', 'display_name', 'email'],
    search: ['username', 'display_name', 'email'],
    role: 'customer'
  },
  'account-records': {
    table: 'account_creation_records',
    roles: ['admin'],
    writeRoles: ['admin'],
    fields: [],
    search: ['username', 'role'],
    query: `SELECT id, username, role, account_created_at FROM account_creation_records`,
    orderBy: 'account_created_at DESC'
  },
  promos: {
    table: 'promo_codes',
    roles: ['admin', 'staff'],
    writeRoles: ['admin', 'staff'],
    fields: ['code', 'discount_type', 'discount_value', 'minimum_spend', 'starts_at', 'expires_at', 'usage_limit', 'active'],
    search: ['code']
  }
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new HttpError(status, message);
}

function send(res, status, body) {
  res.status(status).json(body);
}

function normalizeUsername(value) {
  if (typeof value !== 'string') fail(400, 'Username is required.');
  const username = value.trim().normalize('NFKC');
  if ([...username].length > 24 || !/^[\p{L}\p{N}_.-]+$/u.test(username)) {
    fail(400, 'Username must be at most 24 characters and use letters, numbers, dots, hyphens, or underscores.');
  }
  return username.toLocaleLowerCase('en-US');
}

function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8 ||
      !/[a-z]/.test(value) || !/[A-Z]/.test(value) ||
      !/[0-9]/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    fail(400, 'Password must be at least 8 characters and include a lowercase letter, uppercase letter, number, and special character.');
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string') fail(400, 'Email address is required.');
  const email = value.trim().normalize('NFKC').toLowerCase();
  const parts = email.split('@');
  const local = parts[0] || '';
  const domain = parts[1] || '';
  const labels = domain.split('.');
  const validLocal = local.length <= 64 &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) &&
    !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
  const validDomain = labels.length >= 2 &&
    labels.every((label) => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)) &&
    /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(labels[labels.length - 1]);
  if (parts.length !== 2 || email.length > 254 || !validLocal || !validDomain) {
    fail(400, 'Enter a valid email address.');
  }
  return email;
}

function accountCodeSecret() {
  const secret = process.env.APP_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    fail(503, 'Account verification is not configured. Set an APP_SECRET of at least 32 characters.');
  }
  return secret;
}

function getMailTransport() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM;
  const port = Number(process.env.SMTP_PORT || 587);
  if (!host || !user || !password || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail(503, 'Email verification is not configured. Check the SMTP settings in the server environment.');
  }
  if (!mailTransport) {
    mailTransport = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user, pass: password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
  }
  return { transport: mailTransport, from };
}

function createAccountCode() {
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const digits = '0123456789';
  const alphabet = uppercase + lowercase + digits;
  const characters = [
    uppercase[crypto.randomInt(uppercase.length)],
    lowercase[crypto.randomInt(lowercase.length)],
    digits[crypto.randomInt(digits.length)]
  ];
  while (characters.length < 6) characters.push(alphabet[crypto.randomInt(alphabet.length)]);
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [characters[index], characters[swap]] = [characters[swap], characters[index]];
  }
  return characters.join('');
}

function accountCodeDigest(userId, purpose, code) {
  return crypto.createHmac('sha256', accountCodeSecret())
    .update(`${userId}:${purpose}:${code}`)
    .digest('hex');
}

function sameHex(left, right) {
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function requiredText(value, label, max = 140) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    fail(400, `${label} is required and must be ${max} characters or fewer.`);
  }
  return value.trim();
}

function optionalText(value, max = 255) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) fail(400, 'A text field exceeds its allowed length.');
  return value.trim();
}

function optionalImageUrl(value) {
  const imageUrl = optionalText(value, 1000);
  if (!imageUrl) return null;
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    fail(400, 'Product image URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    fail(400, 'Product image URL must be a valid HTTPS URL.');
  }
  return parsed.toString();
}

function positiveMoney(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 99999999) fail(400, `${label} must be a non-negative amount.`);
  return Math.round(number * 100) / 100;
}

function integer(value, label, minimum = 0, maximum = 10000000) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) fail(400, `${label} must be a whole number between ${minimum} and ${maximum}.`);
  return number;
}

function booleanValue(value, label) {
  if ([true, 1, '1'].includes(value)) return 1;
  if ([false, 0, '0'].includes(value)) return 0;
  fail(400, `${label} must be enabled or disabled.`);
}

async function assertCategoryExists(pool, name) {
  const [rows] = await pool.execute('SELECT id FROM categories WHERE name = ? LIMIT 1', [name]);
  if (!rows.length) fail(400, 'Choose an existing product category.');
}

function promoDate(value, label, endOfDay = false) {
  const text = optionalText(value, 10);
  if (!text) return null;
  const parsed = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) ||
      Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    fail(400, `${label} must be a valid calendar date.`);
  }
  return `${text} ${endOfDay ? '23:59:59' : '00:00:00'}`;
}

function promoDateMillis(value) {
  if (!value) return null;
  const text = value instanceof Date
    ? value.toISOString()
    : `${String(value).replace(' ', 'T')}Z`;
  const milliseconds = Date.parse(text);
  return Number.isNaN(milliseconds) ? null : milliseconds;
}

function validatePromoRange(startsAt, expiresAt) {
  const start = promoDateMillis(startsAt);
  const end = promoDateMillis(expiresAt);
  if (start !== null && end !== null && start > end) {
    fail(400, 'The expiry date must be the same as or later than the start date.');
  }
}

function cookieValue(req, key) {
  const cookie = (req.headers.cookie || '').split(';').map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${key}=`));
  return cookie ? decodeURIComponent(cookie.slice(key.length + 1)) : '';
}

function setSessionCookie(res, token, maxAge) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}

function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    email: user.email,
    role: user.role
  };
}

async function createSession(pool, user, res) {
  const rawToken = randomToken();
  const csrfToken = randomToken();
  await pool.execute('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP()');
  await pool.execute(
    'INSERT INTO sessions (id, csrf_token, user_id, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR))',
    [hash(rawToken), csrfToken, user.id, SESSION_HOURS]
  );
  setSessionCookie(res, rawToken, SESSION_HOURS * 60 * 60);
  return { user: publicUser(user), csrfToken };
}

async function readSession(pool, req) {
  const rawToken = cookieValue(req, SESSION_COOKIE);
  if (!rawToken || rawToken.length !== 64) return null;
  const [rows] = await pool.execute(
    `SELECT s.id AS session_id, s.csrf_token, u.id, u.username, u.display_name, u.email, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > UTC_TIMESTAMP() AND u.deleted_at IS NULL`,
    [hash(rawToken)]
  );
  if (!rows.length) return null;
  return { ...rows[0], user: publicUser(rows[0]) };
}

async function requireSession(pool, req) {
  const session = await readSession(pool, req);
  if (!session) fail(401, 'Please sign in to continue.');
  return session;
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) fail(403, 'You do not have permission to perform this action.');
}

function verifyOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    fail(403, 'Request origin is not allowed.');
  }
  if (originHost !== String(req.headers.host || '').toLowerCase()) fail(403, 'Request origin is not allowed.');
}

async function requireCsrf(req, session) {
  verifyOrigin(req);
  const supplied = req.headers['x-csrf-token'];
  const expected = session.csrf_token;
  if (typeof supplied !== 'string' || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    fail(403, 'The security token is missing or expired. Refresh the page and try again.');
  }
}

async function readBody(req, maxBytes = 1024 * 64) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  let byteLength = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += bytes.length;
    if (byteLength > maxBytes) fail(413, 'Request body is too large.');
    chunks.push(bytes);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'Request body must be valid JSON.');
  }
}

async function passwordDigest(password, salt) {
  const digest = await pbkdf2(password, salt, PASSWORD_ITERATIONS, 64, 'sha512');
  return digest.toString('hex');
}

async function createAccount(pool, body, role, emailVerified = true) {
  const username = normalizeUsername(body.username);
  if (role !== 'admin' && username === 'northad') fail(409, 'That username is reserved for the administrator account.');
  const displayName = requiredText(body.display_name, 'Display name', 100);
  const email = normalizeEmail(body.email);
  const password = body.password;
  if (typeof body.confirm_password !== 'string' || body.confirm_password !== password) {
    fail(400, 'Password confirmation does not match.');
  }
  validatePassword(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = await passwordDigest(password, salt);
  const id = crypto.randomUUID();
  const verifiedAt = emailVerified ? 'UTC_TIMESTAMP()' : 'NULL';
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT INTO users
         (id, username, display_name, email, role, password_hash, password_salt, email_verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ${verifiedAt})`,
      [id, username, displayName, email, role, digest, salt]
    );
    await connection.execute(
      `INSERT INTO account_creation_records (id, user_id, username, role, account_created_at)
       SELECT id, id, username, role, created_at FROM users WHERE id = ?`,
      [id]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') fail(409, 'That username is already in use.');
    throw error;
  } finally {
    connection.release();
  }
  return { id, username, display_name: displayName, email, role };
}

async function recordLoginFailure(pool, ipHash) {
  await pool.execute(
    `INSERT INTO login_attempts (ip_hash, failures, window_started, blocked_until)
     VALUES (?, 1, UTC_TIMESTAMP(), NULL)
     ON DUPLICATE KEY UPDATE
       blocked_until = IF(window_started < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), NULL,
         IF(failures >= 7, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), blocked_until)),
       failures = IF(window_started < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), 1, failures + 1),
       window_started = IF(window_started < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), UTC_TIMESTAMP(), window_started)`,
    [ipHash]
  );
}

async function assertAuthNotBlocked(pool, ipHash) {
  await pool.execute('DELETE FROM login_attempts WHERE window_started < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)');
  const [attempts] = await pool.execute(
    'SELECT blocked_until > UTC_TIMESTAMP() AS blocked FROM login_attempts WHERE ip_hash = ?',
    [ipHash]
  );
  if (attempts[0]?.blocked) fail(429, 'Too many authentication attempts. Please wait 15 minutes and try again.');
}

function clientIp(req) {
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

async function issueAccountCode(pool, user, purpose, ipHash) {
  const { transport, from } = getMailTransport();
  accountCodeSecret();
  await pool.execute(
    'DELETE FROM account_codes WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)'
  );
  await pool.execute(
    'DELETE FROM account_code_requests WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)'
  );
  await pool.execute(
    'INSERT INTO account_code_requests (id, ip_hash, purpose) VALUES (?, ?, ?)',
    [crypto.randomUUID(), ipHash, purpose]
  );
  const [[requestCount]] = await pool.execute(
    `SELECT COUNT(*) AS count FROM account_code_requests
     WHERE ip_hash = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)`,
    [ipHash]
  );
  if (requestCount.count > 10) return false;
  if (!user || !user.email) return true;

  const [recentCodes] = await pool.execute(
    `SELECT id, created_at FROM account_codes
     WHERE user_id = ? AND purpose = ?
       AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)
     ORDER BY created_at DESC`,
    [user.id, purpose]
  );
  if (recentCodes.length >= 3) return false;
  if (recentCodes[0] && Date.now() - new Date(recentCodes[0].created_at).getTime() < 60000) return false;

  const code = createAccountCode();
  const codeId = crypto.randomUUID();
  const digest = accountCodeDigest(user.id, purpose, code);
  await pool.execute(
    `UPDATE account_codes SET consumed_at = UTC_TIMESTAMP()
     WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL`,
    [user.id, purpose]
  );
  await pool.execute(
    `INSERT INTO account_codes
       (id, user_id, purpose, code_hash, request_ip_hash, expires_at)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))`,
    [codeId, user.id, purpose, digest, ipHash, ACCOUNT_CODE_MINUTES]
  );

  const verification = purpose === 'email_verification';
  const deletion = purpose === 'account_deletion';
  const subject = verification ? 'Verify your Northstar email'
    : deletion ? 'Your account deletion verification code'
      : 'Your password reset code';
  const action = verification ? 'verify your email address'
    : deletion ? 'confirm your account deletion'
      : 'reset your password';
  try {
    await transport.sendMail({
      from,
      to: user.email,
      subject,
      text: `Your Northstar code to ${action} is ${code}. It expires in ${ACCOUNT_CODE_MINUTES} minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your Northstar code to ${action} is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:5px">${code}</p><p>It expires in ${ACCOUNT_CODE_MINUTES} minutes. If you did not request this, you can ignore this email.</p>`
    });
  } catch (error) {
    await pool.execute(
      'UPDATE account_codes SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
      [codeId]
    );
    console.error('Verification email delivery failed:', error.message);
    fail(503, 'The verification email could not be sent. Check the SMTP configuration and try again.');
  }
  return true;
}

async function consumeAccountCode(connection, userId, purpose, suppliedCode) {
  const [rows] = await connection.execute(
    `SELECT id, code_hash, attempts FROM account_codes
     WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL
       AND expires_at > UTC_TIMESTAMP() AND attempts < 5
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [userId, purpose]
  );
  if (!rows.length) return false;

  const record = rows[0];
  const code = typeof suppliedCode === 'string' ? suppliedCode : '';
  const digest = accountCodeDigest(userId, purpose, code);
  const validFormat = /^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])[A-Za-z0-9]{6}$/.test(code);
  if (!validFormat || !sameHex(digest, record.code_hash)) {
    const attempts = Number(record.attempts) + 1;
    await connection.execute(
      `UPDATE account_codes
       SET attempts = ?, consumed_at = IF(? >= 5, UTC_TIMESTAMP(), consumed_at)
       WHERE id = ?`,
      [attempts, attempts, record.id]
    );
    return false;
  }
  await connection.execute(
    'UPDATE account_codes SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
    [record.id]
  );
  return true;
}

function genericResetResponse() {
  return {
    ok: true,
    message: 'If those account details match, a verification code has been emailed.'
  };
}

async function findResetAccount(pool, usernameValue, emailValue) {
  const username = normalizeUsername(usernameValue);
  const email = normalizeEmail(emailValue);
  const [rows] = await pool.execute(
    `SELECT id, username, display_name, email, role, email_verified_at
     FROM users WHERE username = ? AND email = ? AND deleted_at IS NULL LIMIT 1`,
    [username, email]
  );
  return rows[0] || null;
}

async function findResetAccountByEmail(pool, emailValue) {
  const email = normalizeEmail(emailValue);
  const [rows] = await pool.execute(
    `SELECT id, username, display_name, email, role, email_verified_at
     FROM users WHERE email = ? AND deleted_at IS NULL LIMIT 2`,
    [email]
  );
  return rows.length === 1 ? rows[0] : null;
}

async function requestPasswordReset(pool, body, req) {
  getMailTransport();
  accountCodeSecret();
  let user = null;
  try {
    user = await findResetAccountByEmail(pool, body.email);
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 400) throw error;
  }

  await issueAccountCode(pool, user, 'password_reset', hash(clientIp(req)));
  return genericResetResponse();
}

async function requestEmailVerification(pool, body, req) {
  getMailTransport();
  accountCodeSecret();
  let user = null;
  try {
    user = await findResetAccount(pool, body.username, body.email);
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 400) throw error;
  }
  const target = user && !user.email_verified_at ? user : null;
  const sent = await issueAccountCode(pool, target, 'email_verification', hash(clientIp(req)));
  if (!sent) fail(429, 'A verification code was recently sent or the request limit was reached. Try again later.');
  return {
    ok: true,
    message: 'If that account exists and still needs verification, a code has been emailed.'
  };
}

async function verifyEmail(pool, body, res) {
  accountCodeSecret();
  const user = await findResetAccount(pool, body.username, body.email);
  if (!user) {
    accountCodeDigest(crypto.randomUUID(), 'email_verification', typeof body.code === 'string' ? body.code : '');
    fail(400, 'The verification code is invalid or expired.');
  }
  if (user.email_verified_at) fail(400, 'This email is already verified. Please sign in.');

  const connection = await pool.getConnection();
  let validCode = false;
  try {
    await connection.beginTransaction();
    validCode = await consumeAccountCode(connection, user.id, 'email_verification', body.code);
    if (validCode) {
      const [result] = await connection.execute(
        'UPDATE users SET email_verified_at = UTC_TIMESTAMP() WHERE id = ? AND deleted_at IS NULL AND email_verified_at IS NULL',
        [user.id]
      );
      if (!result.affectedRows) fail(400, 'The email address could not be verified. Please sign in or request another code.');
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!validCode) fail(400, 'The verification code is invalid or expired.');
  return createSession(pool, user, res);
}

async function resetPassword(pool, body, req) {
  getMailTransport();
  accountCodeSecret();
  const user = await findResetAccountByEmail(pool, body.email);
  if (!user) {
    accountCodeDigest(crypto.randomUUID(), 'password_reset', typeof body.code === 'string' ? body.code : '');
    fail(400, 'The verification code is invalid or expired.');
  }
  if (body.password !== body.confirm_password) fail(400, 'Passwords do not match.');
  validatePassword(body.password);
  const connection = await pool.getConnection();
  let validCode = false;
  try {
    await connection.beginTransaction();
    validCode = await consumeAccountCode(connection, user.id, 'password_reset', body.code);
    if (validCode) {
      const salt = crypto.randomBytes(16).toString('hex');
      const digest = await passwordDigest(body.password, salt);
      await connection.execute(
        'UPDATE users SET password_hash = ?, password_salt = ?, email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ? AND deleted_at IS NULL',
        [digest, salt, user.id]
      );
      await connection.execute('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!validCode) fail(400, 'The verification code is invalid or expired.');
  return sendResetSuccess();
}

async function updateOwnProfile(pool, userId, body) {
  const displayName = requiredText(body.display_name, 'Display name', 100);
  const [result] = await pool.execute(
    'UPDATE users SET display_name = ? WHERE id = ? AND deleted_at IS NULL',
    [displayName, userId]
  );
  if (!result.affectedRows) fail(404, 'Account not found.');
  const [rows] = await pool.execute(
    'SELECT id, username, display_name, email, role FROM users WHERE id = ? AND deleted_at IS NULL',
    [userId]
  );
  return publicUser(rows[0]);
}

async function changeOwnPassword(pool, session, body, res) {
  const [rows] = await pool.execute(
    'SELECT password_hash, password_salt FROM users WHERE id = ? AND deleted_at IS NULL',
    [session.user.id]
  );
  if (!rows.length) fail(404, 'Account not found.');
  const account = rows[0];
  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const currentDigest = await passwordDigest(currentPassword, account.password_salt);
  if (!crypto.timingSafeEqual(Buffer.from(currentDigest), Buffer.from(account.password_hash))) {
    fail(403, 'The current password is incorrect.');
  }
  if (typeof body.confirm_password !== 'string' || body.confirm_password !== body.new_password) {
    fail(400, 'The new password confirmation does not match.');
  }
  validatePassword(body.new_password);
  if (body.new_password === currentPassword) fail(400, 'Choose a new password different from your current one.');

  const salt = crypto.randomBytes(16).toString('hex');
  const digest = await passwordDigest(body.new_password, salt);
  const rawToken = randomToken();
  const csrfToken = randomToken();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ? AND deleted_at IS NULL',
      [digest, salt, session.user.id]
    );
    await connection.execute(
      'DELETE FROM sessions WHERE user_id = ? AND id <> ?',
      [session.user.id, session.session_id]
    );
    const [result] = await connection.execute(
      `UPDATE sessions SET id = ?, csrf_token = ?,
       expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR)
       WHERE id = ? AND user_id = ?`,
      [hash(rawToken), csrfToken, SESSION_HOURS, session.session_id, session.user.id]
    );
    if (!result.affectedRows) fail(401, 'Your session expired. Sign in again.');
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  setSessionCookie(res, rawToken, SESSION_HOURS * 60 * 60);
  return { user: session.user, csrfToken };
}

async function requestAccountDeletionCode(pool, session, req) {
  if (!session.user.email) fail(400, 'This account has no email address for verification. Contact an administrator.');
  const sent = await issueAccountCode(
    pool,
    session.user,
    'account_deletion',
    hash(clientIp(req))
  );
  if (!sent) fail(429, 'A verification code was recently sent or the request limit was reached. Try again later.');
  return { ok: true, message: 'A deletion confirmation code was sent to your account email.' };
}

async function anonymizeAccount(connection, userId, role) {
  if (role === 'admin') {
    const [admins] = await connection.query(
      "SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL FOR UPDATE"
    );
    if (admins.length <= 1) fail(400, 'The last administrator account cannot be deleted.');
  }
  const username = `deleted_${crypto.randomBytes(8).toString('hex')}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.randomBytes(64).toString('hex');
  await connection.execute(
    `UPDATE users SET username = ?, display_name = 'Deleted account', email = NULL,
       password_hash = ?, password_salt = ?, deleted_at = UTC_TIMESTAMP()
     WHERE id = ? AND deleted_at IS NULL`,
    [username, passwordHash, salt, userId]
  );
  await connection.execute('DELETE FROM sessions WHERE user_id = ?', [userId]);
  await connection.execute('DELETE FROM account_codes WHERE user_id = ?', [userId]);
}

async function deleteOwnAccount(pool, session, body) {
  if (body.confirmation !== 'DELETE') fail(400, 'Type DELETE exactly to confirm account deletion.');
  const connection = await pool.getConnection();
  let validCode = false;
  try {
    await connection.beginTransaction();
    const [accounts] = await connection.execute(
      'SELECT role FROM users WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [session.user.id]
    );
    if (!accounts.length) fail(404, 'Account not found.');
    const role = accounts[0].role;
    if (role === 'admin') {
      const [admins] = await connection.query(
        "SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL FOR UPDATE"
      );
      if (admins.length <= 1) fail(400, 'The last administrator account cannot be deleted.');
    }
    validCode = await consumeAccountCode(
      connection,
      session.user.id,
      'account_deletion',
      body.code
    );
    if (validCode) await anonymizeAccount(connection, session.user.id, role);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!validCode) fail(400, 'The verification code is invalid or expired.');
  return { ok: true };
}

function sendResetSuccess() {
  return { ok: true, message: 'Password reset. Sign in with your new password.' };
}

async function authRoute(pool, req, res, path, method, body) {
  if (method === 'POST') verifyOrigin(req);
  if (path[1] === 'request-email-verification' && method === 'POST') {
    return send(res, 200, await requestEmailVerification(pool, body, req));
  }
  if (path[1] === 'verify-email' && method === 'POST') {
    return send(res, 200, await verifyEmail(pool, body, res));
  }
  if (path[1] === 'request-password-reset' && method === 'POST') {
    return send(res, 200, await requestPasswordReset(pool, body, req));
  }
  if (path[1] === 'reset-password' && method === 'POST') {
    return send(res, 200, await resetPassword(pool, body, req));
  }
  if (path[1] === 'request-account-deletion-code' && method === 'POST') {
    const session = await requireSession(pool, req);
    await requireCsrf(req, session);
    return send(res, 200, await requestAccountDeletionCode(pool, session, req));
  }
  if (path[1] === 'delete-account' && method === 'POST') {
    const session = await requireSession(pool, req);
    await requireCsrf(req, session);
    const result = await deleteOwnAccount(pool, session, body);
    setSessionCookie(res, '', 0);
    return send(res, 200, result);
  }
  if (path[1] === 'profile' && method === 'PATCH') {
    const session = await requireSession(pool, req);
    await requireCsrf(req, session);
    return send(res, 200, { user: await updateOwnProfile(pool, session.user.id, body) });
  }
  if (path[1] === 'change-password' && method === 'POST') {
    const session = await requireSession(pool, req);
    await requireCsrf(req, session);
    return send(res, 200, await changeOwnPassword(pool, session, body, res));
  }
  if (path[1] === 'register' && method === 'POST') {
    if (body.role !== undefined && body.role !== 'customer') fail(400, 'Public sign-up is only available for customer accounts.');
    const role = 'customer';
    normalizeEmail(body.email);
    getMailTransport();
    accountCodeSecret();
    const user = await createAccount(pool, body, role, false);
    try {
      const sent = await issueAccountCode(pool, user, 'email_verification', hash(clientIp(req)));
      if (!sent) fail(429, 'A verification code could not be sent yet. Please wait and try again.');
    } catch (error) {
      try {
        await pool.execute('DELETE FROM users WHERE id = ? AND email_verified_at IS NULL', [user.id]);
      } catch (cleanupError) {
        console.error('Unverified signup cleanup failed:', cleanupError.message);
      }
      throw error;
    }
    return send(res, 201, {
      ok: true,
      message: `A six-character verification code was sent to ${user.email}. It expires in ${ACCOUNT_CODE_MINUTES} minutes.`
    });
  }

  if (path[1] === 'login' && method === 'POST') {
    const ipHash = hash(clientIp(req));
    await assertAuthNotBlocked(pool, ipHash);
    const username = typeof body.username === 'string' ? body.username.trim().normalize('NFKC').toLocaleLowerCase('en-US') : '';
    const [rows] = await pool.execute(
      'SELECT id, username, display_name, email, role, password_hash, password_salt, email_verified_at FROM users WHERE LOWER(username) = ? AND deleted_at IS NULL',
      [username]
    );
    const user = rows[0];
    const candidate = await passwordDigest(typeof body.password === 'string' ? body.password : '', user?.password_salt || '00000000000000000000000000000000');
    const valid = user && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(user.password_hash));
    if (!valid) {
      await recordLoginFailure(pool, ipHash);
      fail(401, 'Username or password is incorrect.');
    }
    await pool.execute('DELETE FROM login_attempts WHERE ip_hash = ?', [ipHash]);
    if (!user.email_verified_at) {
      return send(res, 403, {
        error: 'Please verify your email before signing in. Use the verification page to enter a code.',
        email: user.email,
        username: user.username
      });
    }
    const session = await createSession(pool, user, res);
    return send(res, 200, session);
  }

  if (path[1] === 'logout' && method === 'POST') {
    const session = await requireSession(pool, req);
    await requireCsrf(req, session);
    await pool.execute('DELETE FROM sessions WHERE id = ?', [session.session_id]);
    setSessionCookie(res, '', 0);
    return send(res, 200, { ok: true });
  }
  fail(404, 'Authentication route not found.');
}

function sqlFilter(columns, query) {
  const text = query.trim();
  if (!text) return { clause: '', values: [] };
  const clause = columns.map((column) => `CAST(${column} AS CHAR) LIKE ?`).join(' OR ');
  const term = `%${text.slice(0, 80)}%`;
  return { clause: ` WHERE (${clause})`, values: columns.map(() => term) };
}

function cleanUserInput(body, fields) {
  const result = {};
  for (const key of fields) {
    if (Object.prototype.hasOwnProperty.call(body, key) && !['password', 'confirm_password'].includes(key)) result[key] = body[key];
  }
  return result;
}

async function listResource(pool, resource, config, url, user) {
  const query = url.searchParams.get('q') || '';
  let base = config.query || `SELECT * FROM ${config.table}`;
  const params = [];
  let where = '';
  if (config.role) {
    where = ' WHERE role = ?';
    params.push(config.role);
  }
  if (config.table === 'users') {
    where += `${where ? ' AND' : ' WHERE'} deleted_at IS NULL`;
  }
  const searchable = config.search;
  if (query.trim()) {
    const clause = searchable.map((column) => `CAST(${column} AS CHAR) LIKE ?`).join(' OR ');
    where += `${where ? ' AND' : ' WHERE'} (${clause})`;
    const term = `%${query.trim().slice(0, 80)}%`;
    for (let index = 0; index < searchable.length; index += 1) params.push(term);
  }
  if (resource === 'products' && user.role === 'customer') {
    where += `${where ? ' AND' : ' WHERE'} active = TRUE`;
  }
  if (resource === 'products') {
    const conditions = user.role === 'customer' ? ['p.active = TRUE'] : [];
    const values = [];
    if (query.trim()) {
      conditions.push(`(${config.search.map((column) => `CAST(${column} AS CHAR) LIKE ?`).join(' OR ')})`);
      for (let index = 0; index < config.search.length; index += 1) values.push(`%${query.trim().slice(0, 80)}%`);
    }
    const [rows] = await pool.execute(
      `${base}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY ${config.orderBy}`,
      values
    );
    return rows;
  }
  if (config.query) {
    const searchClause = query.trim() ? ` WHERE (${config.search.map((column) => `CAST(${column} AS CHAR) LIKE ?`).join(' OR ')})` : '';
    const searchValues = query.trim() ? config.search.map(() => `%${query.trim().slice(0, 80)}%`) : [];
    const [rows] = await pool.execute(`${base}${searchClause} ORDER BY ${config.orderBy || (resource === 'inventory' ? 'p.name' : 'code')}`, searchValues);
    return rows;
  }
  const [rows] = await pool.execute(`${base}${where} ORDER BY ${config.table === 'products' ? 'name' : config.table === 'users' ? 'display_name' : config.table === 'promo_codes' ? 'code' : 'name'}`, params);
  return rows.map((row) => {
    if (config.table !== 'users') return row;
    const { password_hash, password_salt, ...safe } = row;
    return safe;
  });
}

async function getResource(pool, resource, config, id, user) {
  const conditions = ['id = ?'];
  const params = [id];
  if (config.role) {
    conditions.push('role = ?');
    params.push(config.role);
  }
  if (config.table === 'users') conditions.push('deleted_at IS NULL');
  if (resource === 'products' && user.role === 'customer') conditions.push('active = TRUE');
  const [rows] = await pool.execute(`SELECT * FROM ${config.table} WHERE ${conditions.join(' AND ')}`, params);
  if (!rows.length) fail(404, 'Record not found.');
  const row = rows[0];
  if (config.table === 'users') {
    const { password_hash, password_salt, ...safe } = row;
    return safe;
  }
  return row;
}

async function addResource(pool, resource, config, body) {
  if (resource === 'staff') {
    const user = await createAccount(pool, body, config.role);
    return publicUser(user);
  }
  const values = cleanUserInput(body, config.fields);
  if (resource === 'products') {
    values.sku = requiredText(values.sku, 'SKU', 48);
    values.name = requiredText(values.name, 'Product name');
    values.category = requiredText(values.category, 'Category', 80);
    await assertCategoryExists(pool, values.category);
    values.description = optionalText(values.description, 2000);
    values.image_url = optionalImageUrl(values.image_url);
    values.price = positiveMoney(values.price, 'Price');
    values.active = 1;
  } else if (resource === 'categories') {
    values.name = requiredText(values.name, 'Category name', 80);
  } else if (resource === 'suppliers') {
    values.name = requiredText(values.name, 'Supplier name', 120);
    values.contact_name = optionalText(values.contact_name, 100);
    values.email = optionalText(values.email, 254);
    values.phone = optionalText(values.phone, 40);
    values.address = optionalText(values.address, 255);
  } else if (resource === 'inventory') {
    values.product_id = requiredText(values.product_id, 'Product');
    values.supplier_id = optionalText(values.supplier_id, 36);
    values.quantity = integer(values.quantity, 'Quantity');
    values.low_stock_threshold = integer(values.low_stock_threshold, 'Low-stock threshold');
  } else if (resource === 'promos') {
    values.code = requiredText(values.code, 'Promo code', 32).toUpperCase();
    if (!['percent', 'fixed'].includes(values.discount_type)) fail(400, 'Choose a valid discount type.');
    values.discount_value = positiveMoney(values.discount_value, 'Discount');
    if (values.discount_type === 'percent' && values.discount_value > 100) fail(400, 'Percentage discounts cannot exceed 100%.');
    values.minimum_spend = positiveMoney(values.minimum_spend ?? 0, 'Minimum spend');
    values.starts_at = promoDate(values.starts_at, 'Start date');
    values.expires_at = promoDate(values.expires_at, 'Expiry date', true);
    validatePromoRange(values.starts_at, values.expires_at);
    values.usage_limit = values.usage_limit === '' || values.usage_limit === null ? null : integer(values.usage_limit, 'Usage limit', 1);
    values.active = values.active === undefined ? 1 : booleanValue(values.active, 'Promotion status');
  }
  const keys = Object.keys(values);
  if (!keys.length) fail(400, 'No valid fields were provided.');
  const id = crypto.randomUUID();
  const placeholders = keys.map(() => '?').join(', ');
  if (resource === 'products') {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(
        `INSERT INTO products (id, ${keys.join(', ')}) VALUES (?, ${placeholders})`,
        [id, ...keys.map((key) => values[key])]
      );
      await connection.execute(
        'INSERT INTO inventory (id, product_id, quantity, low_stock_threshold) VALUES (?, ?, 0, 5)',
        [crypto.randomUUID(), id]
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } else {
    await pool.execute(
      `INSERT INTO ${config.table} (id, ${keys.join(', ')}) VALUES (?, ${placeholders})`,
      [id, ...keys.map((key) => values[key])]
    );
  }
  return getResource(pool, resource, config, id, { role: 'admin' });
}

async function updateResource(pool, resource, config, id, body, currentUser) {
  if (resource === 'customers') {
    if (Object.prototype.hasOwnProperty.call(body, 'password') ||
        Object.prototype.hasOwnProperty.call(body, 'password_hash') ||
        Object.prototype.hasOwnProperty.call(body, 'password_salt')) {
      fail(403, 'Administrators cannot change another account’s password. The account owner must update it in Account settings.');
    }
    const [rows] = await pool.execute('SELECT id, role FROM users WHERE id = ? AND role = ? AND deleted_at IS NULL', [id, config.role]);
    if (!rows.length) fail(404, 'Record not found.');
    const values = cleanUserInput(body, config.fields);
    if (Object.prototype.hasOwnProperty.call(values, 'username')) values.username = normalizeUsername(values.username);
    if (Object.prototype.hasOwnProperty.call(values, 'display_name')) values.display_name = requiredText(values.display_name, 'Display name', 100);
    if (Object.prototype.hasOwnProperty.call(values, 'email')) {
      values.email = normalizeEmail(values.email);
    }
    if (values.password) {
      validatePassword(values.password);
      const salt = crypto.randomBytes(16).toString('hex');
      values.password_salt = salt;
      values.password_hash = await passwordDigest(values.password, salt);
      delete values.password;
    } else {
      delete values.password;
    }
    const keys = Object.keys(values);
    if (!keys.length) fail(400, 'No valid fields were provided.');
    await pool.execute(`UPDATE users SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...keys.map((key) => values[key]), id]);
    return getResource(pool, resource, config, id, currentUser);
  }

  const values = cleanUserInput(body, config.fields);
  if (resource === 'products') {
    if (values.sku !== undefined) values.sku = requiredText(values.sku, 'SKU', 48);
    if (values.name !== undefined) values.name = requiredText(values.name, 'Product name');
    if (values.category !== undefined) {
      values.category = requiredText(values.category, 'Category', 80);
      await assertCategoryExists(pool, values.category);
    }
    if (values.description !== undefined) values.description = optionalText(values.description, 2000);
    if (values.image_url !== undefined) values.image_url = optionalImageUrl(values.image_url);
    if (values.price !== undefined) values.price = positiveMoney(values.price, 'Price');
    if (values.active !== undefined) values.active = booleanValue(values.active, 'Product visibility');
  } else if (resource === 'categories') {
    if (values.name !== undefined) values.name = requiredText(values.name, 'Category name', 80);
  } else if (resource === 'suppliers') {
    if (values.name !== undefined) values.name = requiredText(values.name, 'Supplier name', 120);
    for (const key of ['contact_name', 'email', 'phone', 'address']) if (values[key] !== undefined) values[key] = optionalText(values[key], key === 'email' ? 254 : key === 'phone' ? 40 : key === 'contact_name' ? 100 : 255);
  } else if (resource === 'inventory') {
    if (values.product_id !== undefined) values.product_id = requiredText(values.product_id, 'Product');
    if (values.supplier_id !== undefined) values.supplier_id = optionalText(values.supplier_id, 36);
    if (values.quantity !== undefined) values.quantity = integer(values.quantity, 'Quantity');
    if (values.low_stock_threshold !== undefined) values.low_stock_threshold = integer(values.low_stock_threshold, 'Low-stock threshold');
  } else if (resource === 'promos') {
    if (values.code !== undefined) values.code = requiredText(values.code, 'Promo code', 32).toUpperCase();
    if (values.discount_type !== undefined && !['percent', 'fixed'].includes(values.discount_type)) fail(400, 'Choose a valid discount type.');
    if (values.discount_value !== undefined) values.discount_value = positiveMoney(values.discount_value, 'Discount');
    if (values.discount_type === 'percent' && Number(values.discount_value) > 100) fail(400, 'Percentage discounts cannot exceed 100%.');
    if (values.minimum_spend !== undefined) values.minimum_spend = positiveMoney(values.minimum_spend, 'Minimum spend');
    if (values.starts_at !== undefined) values.starts_at = promoDate(values.starts_at, 'Start date');
    if (values.expires_at !== undefined) values.expires_at = promoDate(values.expires_at, 'Expiry date', true);
    const [existing] = await pool.execute('SELECT starts_at, expires_at FROM promo_codes WHERE id = ?', [id]);
    if (!existing.length) fail(404, 'Record not found.');
    validatePromoRange(
      values.starts_at !== undefined ? values.starts_at : existing[0].starts_at,
      values.expires_at !== undefined ? values.expires_at : existing[0].expires_at
    );
    if (values.usage_limit !== undefined) values.usage_limit = values.usage_limit === '' || values.usage_limit === null ? null : integer(values.usage_limit, 'Usage limit', 1);
    if (values.active !== undefined) values.active = booleanValue(values.active, 'Promotion status');
  }
  const keys = Object.keys(values);
  if (!keys.length) fail(400, 'No valid fields were provided.');
  if (resource === 'categories') {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existing] = await connection.execute('SELECT name FROM categories WHERE id = ? FOR UPDATE', [id]);
      if (!existing.length) fail(404, 'Record not found.');
      await connection.execute('UPDATE categories SET name = ? WHERE id = ?', [values.name, id]);
      if (existing[0].name !== values.name) {
        await connection.execute('UPDATE products SET category = ? WHERE category = ?', [values.name, existing[0].name]);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return getResource(pool, resource, config, id, currentUser);
  }
  await pool.execute(`UPDATE ${config.table} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`, [...keys.map((key) => values[key]), id]);
  return getResource(pool, resource, config, id, currentUser);
}

async function deleteResource(pool, resource, config, id) {
  if (resource === 'customers' || resource === 'staff') {
    fail(403, 'User accounts cannot be deleted from this module.');
  }
  if (resource === 'categories') {
    const [categories] = await pool.execute('SELECT name FROM categories WHERE id = ?', [id]);
    if (!categories.length) fail(404, 'Record not found.');
    const [products] = await pool.execute('SELECT id FROM products WHERE category = ? LIMIT 1', [categories[0].name]);
    if (products.length) fail(409, 'This category is assigned to products. Reassign them before deleting it.');
  }
  const [result] = await pool.execute(`DELETE FROM ${config.table} WHERE id = ?`, [id]);
  if (!result.affectedRows) fail(404, 'Record not found.');
}

async function getOrders(pool, user, query) {
  const conditions = [];
  const values = [];
  if (user.role === 'customer') {
    conditions.push('o.customer_id = ?');
    values.push(user.id);
  }
  if (query.trim()) {
    conditions.push('(o.tracking_number LIKE ? OR u.username LIKE ? OR u.display_name LIKE ? OR o.status LIKE ?)');
    const term = `%${query.trim().slice(0, 80)}%`;
    values.push(term, term, term, term);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.execute(
    `SELECT o.*, u.display_name AS customer_name, u.username AS customer_username,
       (SELECT GROUP_CONCAT(CONCAT(oi.quantity, ' × ', oi.product_name) ORDER BY oi.product_name SEPARATOR ', ')
        FROM order_items oi WHERE oi.order_id = o.id) AS items_summary
     FROM orders o JOIN users u ON u.id = o.customer_id
     ${where}
     ORDER BY o.created_at DESC LIMIT 200`,
    values
  );
  return rows;
}

async function getOrder(pool, orderId, user) {
  const conditions = ['o.id = ?'];
  const values = [orderId];
  if (user.role === 'customer') {
    conditions.push('o.customer_id = ?');
    values.push(user.id);
  }
  const [rows] = await pool.execute(
    `SELECT o.*, u.display_name AS customer_name, u.username AS customer_username
     FROM orders o JOIN users u ON u.id = o.customer_id WHERE ${conditions.join(' AND ')}`,
    values
  );
  if (!rows.length) fail(404, 'Order not found.');
  const [items] = await pool.execute('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  const [events] = await pool.execute('SELECT status, message, created_at FROM order_events WHERE order_id = ? ORDER BY created_at', [orderId]);
  return { ...rows[0], items, events };
}

async function createOrder(pool, body, user) {
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) fail(400, 'Add between 1 and 20 order items.');
  const isOperator = user.role !== 'customer';
  const customerId = isOperator ? requiredText(body.customer_id, 'Customer') : user.id;
  if (isOperator) {
    const [customers] = await pool.execute("SELECT id FROM users WHERE id = ? AND role = 'customer'", [customerId]);
    if (!customers.length) fail(400, 'Choose an existing customer account.');
  }
  const shippingAddress = requiredText(body.shipping_address, 'Shipping address', 255);
  const productQuantities = new Map();
  for (const item of body.items) {
    const productId = requiredText(item.product_id, 'Product ID', 36);
    const quantity = integer(item.quantity, 'Quantity', 1, 100);
    productQuantities.set(productId, (productQuantities.get(productId) || 0) + quantity);
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const selected = [];
    let subtotal = 0;
    for (const [productId, quantity] of productQuantities) {
      const [rows] = await connection.execute(
        `SELECT p.id, p.name, p.sku, p.price, i.quantity AS stock
         FROM products p JOIN inventory i ON i.product_id = p.id
         WHERE p.id = ? AND p.active = TRUE FOR UPDATE`,
        [productId]
      );
      if (!rows.length) fail(400, 'A selected product is no longer available.');
      if (rows[0].stock < quantity) fail(409, `Not enough stock for ${rows[0].name}.`);
      selected.push({ ...rows[0], quantity });
      subtotal += Number(rows[0].price) * quantity;
    }
    subtotal = Math.round(subtotal * 100) / 100;
    let promo = null;
    let discount = 0;
    const promoCode = typeof body.promo_code === 'string' ? body.promo_code.trim().toUpperCase() : '';
    if (promoCode) {
      const [promos] = await connection.execute(
        `SELECT * FROM promo_codes WHERE code = ? AND active = TRUE
         AND (starts_at IS NULL OR starts_at <= UTC_TIMESTAMP())
         AND (expires_at IS NULL OR expires_at >= UTC_TIMESTAMP())
         AND (usage_limit IS NULL OR uses < usage_limit) FOR UPDATE`,
        [promoCode]
      );
      if (!promos.length) fail(400, 'That promo code is invalid, expired, or has reached its usage limit.');
      promo = promos[0];
      if (subtotal < Number(promo.minimum_spend || 0)) {
        fail(400, `This promo code requires a minimum spend of ${Number(promo.minimum_spend).toFixed(2)} MYR.`);
      }
      discount = promo.discount_type === 'percent'
        ? subtotal * Number(promo.discount_value) / 100
        : Number(promo.discount_value);
      discount = Math.min(subtotal, Math.round(discount * 100) / 100);
    }
    const orderId = crypto.randomUUID();
    const trackingNumber = `TA-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    await connection.execute(
      `INSERT INTO orders (id, tracking_number, customer_id, subtotal, discount_amount, total, promo_code_id, shipping_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId, trackingNumber, customerId, subtotal, discount, subtotal - discount, promo?.id || null, shippingAddress]
    );
    for (const item of selected) {
      await connection.execute(
        'INSERT INTO order_items (id, order_id, product_id, product_name, sku, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), orderId, item.id, item.name, item.sku, item.quantity, item.price]
      );
      await connection.execute('UPDATE inventory SET quantity = quantity - ? WHERE product_id = ?', [item.quantity, item.id]);
    }
    if (promo) await connection.execute('UPDATE promo_codes SET uses = uses + 1 WHERE id = ?', [promo.id]);
    await connection.execute(
      'INSERT INTO order_events (id, order_id, status, message) VALUES (?, ?, ?, ?)',
      [crypto.randomUUID(), orderId, 'pending', 'Order received and awaiting confirmation.']
    );
    await connection.commit();
    return getOrder(pool, orderId, isOperator ? { role: user.role, id: user.id } : user);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function changeOrderStatus(pool, orderId, body, user) {
  const status = body.status;
  const allowed = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
  if (!allowed.includes(status)) fail(400, 'Choose a valid order status.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const ownerFilter = user.role === 'customer' ? ' AND customer_id = ?' : '';
    const parameters = user.role === 'customer' ? [orderId, user.id] : [orderId];
    const [rows] = await connection.execute(`SELECT * FROM orders WHERE id = ?${ownerFilter} FOR UPDATE`, parameters);
    if (!rows.length) fail(404, 'Order not found.');
    const order = rows[0];
    if (user.role === 'customer' && (status !== 'cancelled' || order.status !== 'pending')) {
      fail(403, 'Customers may only cancel orders that are still pending.');
    }
    const transitions = {
      pending: ['processing', 'cancelled'],
      processing: ['shipped', 'cancelled'],
      shipped: ['delivered'],
      delivered: [],
      cancelled: []
    };
    if (order.status !== status && !transitions[order.status].includes(status)) {
      fail(409, `An order cannot move from ${order.status} to ${status}.`);
    }
    if (order.status !== status) {
      await connection.execute('UPDATE orders SET status = ? WHERE id = ?', [status, orderId]);
      await connection.execute(
        'INSERT INTO order_events (id, order_id, status, message) VALUES (?, ?, ?, ?)',
        [crypto.randomUUID(), orderId, status, body.message ? requiredText(body.message, 'Update note', 200) : `Order marked ${status}.`]
      );
      if (status === 'cancelled') {
        const [items] = await connection.execute('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
        for (const item of items) {
          await connection.execute('UPDATE inventory SET quantity = quantity + ? WHERE product_id = ?', [item.quantity, item.product_id]);
        }
        if (order.promo_code_id) await connection.execute('UPDATE promo_codes SET uses = GREATEST(uses - 1, 0) WHERE id = ?', [order.promo_code_id]);
      }
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return getOrder(pool, orderId, user);
}

async function deleteOrder(pool, orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    if (!rows.length) fail(404, 'Order not found.');
    const order = rows[0];
    if (['pending', 'processing'].includes(order.status)) {
      const [items] = await connection.execute('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
      for (const item of items) {
        await connection.execute('UPDATE inventory SET quantity = quantity + ? WHERE product_id = ?', [item.quantity, item.product_id]);
      }
    }
    if (order.promo_code_id && order.status !== 'cancelled') {
      await connection.execute('UPDATE promo_codes SET uses = GREATEST(uses - 1, 0) WHERE id = ?', [order.promo_code_id]);
    }
    await connection.execute('DELETE FROM orders WHERE id = ?', [orderId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getTracking(pool, trackingNumber, user) {
  const [rows] = await pool.execute(
    `SELECT o.id, o.tracking_number, o.status, o.created_at, o.updated_at,
       o.total, o.shipping_address, u.display_name AS customer_name
     FROM orders o JOIN users u ON u.id = o.customer_id
     WHERE o.tracking_number = ? AND (? = 'admin' OR o.customer_id = ?)`,
    [trackingNumber, user.role, user.id]
  );
  if (!rows.length) fail(404, 'No order was found for that tracking number.');
  const order = rows[0];
  const [events] = await pool.execute(
    'SELECT status, message, created_at FROM order_events WHERE order_id = ? ORDER BY created_at',
    [order.id]
  );
  const [items] = await pool.execute(
    'SELECT product_name, sku, quantity, unit_price FROM order_items WHERE order_id = ?',
    [order.id]
  );
  return { ...order, events, items };
}

async function analytics(pool) {
  const [[summary]] = await pool.query(
    `SELECT
      COUNT(*) AS total_orders,
      COALESCE(SUM(status IN ('pending','processing','shipped')), 0) AS active_orders,
      COALESCE(SUM(status = 'delivered'), 0) AS delivered_orders,
      COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total ELSE 0 END), 0) AS gross_sales
     FROM orders`
  );
  const [monthly] = await pool.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m') AS month, SUM(total) AS sales, COUNT(*) AS orders
     FROM orders WHERE status <> 'cancelled' AND created_at >= DATE_SUB(UTC_DATE(), INTERVAL 5 MONTH)
     GROUP BY DATE_FORMAT(created_at, '%Y-%m') ORDER BY month`
  );
  const [topProducts] = await pool.query(
    `SELECT oi.product_name, SUM(oi.quantity) AS units, SUM(oi.quantity * oi.unit_price) AS sales
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status <> 'cancelled'
     GROUP BY oi.product_id, oi.product_name ORDER BY units DESC LIMIT 5`
  );
  const [recent] = await pool.query(
    `SELECT o.id, o.tracking_number, o.status, o.total, o.created_at, u.display_name AS customer_name
     FROM orders o JOIN users u ON u.id = o.customer_id ORDER BY o.created_at DESC LIMIT 6`
  );
  const [[stock]] = await pool.query(
    'SELECT COUNT(*) AS low_stock FROM inventory WHERE quantity <= low_stock_threshold'
  );
  return { ...summary, low_stock: stock.low_stock, monthly, top_products: topProducts, recent_orders: recent };
}

async function marketingTrends(pool) {
  const [rows] = await pool.query(
    `SELECT p.id, p.name, p.category, p.price, p.image_url,
       COALESCE(SUM(CASE WHEN o.status <> 'cancelled'
         AND o.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
         AND o.created_at < UTC_TIMESTAMP() THEN oi.quantity ELSE 0 END), 0) AS units_30d,
       COALESCE(SUM(CASE WHEN o.status <> 'cancelled'
         AND o.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 DAY)
         AND o.created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY) THEN oi.quantity ELSE 0 END), 0) AS units_previous_30d,
       COALESCE(SUM(CASE WHEN o.status <> 'cancelled'
         AND o.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 90 DAY)
         AND o.created_at < UTC_TIMESTAMP() THEN oi.quantity ELSE 0 END), 0) AS units_90d,
       COALESCE(SUM(CASE WHEN o.status <> 'cancelled'
         AND o.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
         AND o.created_at < UTC_TIMESTAMP() THEN oi.quantity * oi.unit_price ELSE 0 END), 0) AS sales_30d
     FROM products p
     LEFT JOIN order_items oi ON oi.product_id = p.id
     LEFT JOIN orders o ON o.id = oi.order_id
     WHERE p.active = TRUE
     GROUP BY p.id, p.name, p.category, p.price, p.image_url`
  );
  return rows
    .map((row) => {
      const units30 = Number(row.units_30d) || 0;
      const previous30 = Number(row.units_previous_30d) || 0;
      const units90 = Number(row.units_90d) || 0;
      const growth = units30 - previous30;
      return {
        id: row.id,
        name: row.name,
        category: row.category,
        price: Number(row.price),
        image_url: row.image_url,
        units_30d: units30,
        units_previous_30d: previous30,
        units_90d: units90,
        sales_30d: Number(row.sales_30d) || 0,
        trend_score: Math.round((units30 * 2 + Math.max(0, growth) * 1.5 + units90 * 0.1) * 100) / 100,
        trend: units30 >= 3 && growth > 0 ? 'hot'
          : growth > 0 ? 'rising'
            : growth < 0 ? 'cooling' : 'steady'
      };
    })
    .filter((product) => product.units_90d > 0)
    .sort((left, right) => right.trend_score - left.trend_score ||
      right.units_30d - left.units_30d || left.name.localeCompare(right.name))
    .slice(0, 8)
    .map((product, index) => ({ rank: index + 1, ...product }));
}

async function requestOpenAiJson(systemPrompt, input) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.Northstar_OPENAI_API_KEY;
  if (!apiKey) fail(503, 'Marketing AI is not configured. Add the server-side OPENAI_API_KEY setting.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  let response;
  try {
    response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.4,
        max_completion_tokens: 500,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(input) }
        ]
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === 'AbortError') fail(504, 'Marketing AI timed out. Please try again.');
    console.error('OpenAI marketing request failed:', error.name || 'unknown error');
    fail(502, 'Marketing AI is temporarily unavailable. Please try again.');
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    console.error('OpenAI marketing request returned HTTP', response.status);
    fail(502, 'Marketing AI could not complete the request. Please try again.');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    fail(502, 'Marketing AI returned an unreadable response. Please try again.');
  }
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    fail(502, 'Marketing AI returned an empty response. Please try again.');
  }
  try {
    return JSON.parse(content);
  } catch {
    fail(502, 'Marketing AI returned an invalid response. Please try again.');
  }
}

function requiredAiText(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    fail(502, `Marketing AI returned an invalid ${label}. Please try again.`);
  }
  return value.trim();
}

async function generateMarketingCampaign(pool, body) {
  if (!Object.prototype.hasOwnProperty.call(CAMPAIGN_GOALS, body.goal)) {
    fail(400, 'Choose a valid campaign goal.');
  }
  const products = await marketingTrends(pool);
  const input = {
    goal: CAMPAIGN_GOALS[body.goal],
    trending_products: products.slice(0, 5).map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      price_myr: product.price,
      units_sold_last_30_days: product.units_30d,
      units_sold_previous_30_days: product.units_previous_30d,
      units_sold_last_90_days: product.units_90d
    }))
  };
  const generated = await requestOpenAiJson(
    'You write concise, truthful marketing drafts for a tech accessories shop. Use only the supplied campaign goal and product data. Never invent specifications, discounts, guarantees, customer details, or sales claims. If no products are supplied, write general catalogue copy and do not name products. Return JSON with string fields title, headline, body, and call_to_action.',
    input
  );
  return {
    title: requiredAiText(generated.title, 'campaign title', 100),
    headline: requiredAiText(generated.headline, 'headline', 140),
    body: requiredAiText(generated.body, 'campaign copy', 700),
    call_to_action: requiredAiText(generated.call_to_action, 'call to action', 100)
  };
}

async function reviewTrendingProducts(pool) {
  const products = (await marketingTrends(pool)).filter((product) => product.units_30d > 0).slice(0, 5);
  if (!products.length) fail(409, 'There are no recent product sales to review yet.');
  const generated = await requestOpenAiJson(
    'You review product sales momentum for a tech accessories shop. For each supplied product, write one concise, evidence-based marketing angle grounded only in its category and the supplied aggregate sales counts. Do not invent product features, causes, discounts, inventory, customer information, or sales facts. Preserve each supplied product_id exactly. Return JSON with a reviews array containing one object per product, each with string product_id and angle fields.',
    {
      products: products.map((product) => ({
        product_id: product.id,
        name: product.name,
        category: product.category,
        units_sold_last_30_days: product.units_30d,
        units_sold_previous_30_days: product.units_previous_30d,
        units_sold_last_90_days: product.units_90d
      }))
    }
  );
  const expectedIds = new Set(products.map((product) => product.id));
  if (!Array.isArray(generated.reviews) || generated.reviews.length !== expectedIds.size) {
    fail(502, 'Marketing AI returned an incomplete trend review. Please try again.');
  }
  const seenIds = new Set();
  const reviews = generated.reviews.map((review) => {
    if (!review || !expectedIds.has(review.product_id) || seenIds.has(review.product_id)) {
      fail(502, 'Marketing AI returned an invalid trend review. Please try again.');
    }
    seenIds.add(review.product_id);
    return {
      product_id: review.product_id,
      angle: requiredAiText(review.angle, 'marketing angle', 180)
    };
  });
  return { reviews };
}

async function uploadProductImage(body) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    fail(503, 'Product image storage is not configured. Connect a Vercel Blob store first.');
  }
  const imageType = PRODUCT_IMAGE_TYPES[body.content_type];
  if (!imageType) fail(400, 'Choose a JPEG, PNG, or WebP image.');
  const encoded = body.data;
  const maxEncodedLength = Math.ceil(PRODUCT_IMAGE_MAX_BYTES / 3) * 4;
  if (typeof encoded !== 'string' || !encoded || encoded.length > maxEncodedLength) {
    fail(413, 'Product images must be 3 MiB or smaller.');
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    fail(400, 'The uploaded image data is invalid.');
  }
  const image = Buffer.from(encoded, 'base64');
  if (!image.length || image.length > PRODUCT_IMAGE_MAX_BYTES ||
      image.toString('base64') !== encoded || !imageType.signature(image)) {
    fail(400, 'The image content does not match its file type or size.');
  }
  const pathname = `product-images/${crypto.randomUUID()}.${imageType.extension}`;
  try {
    const blob = await putBlob(pathname, image, {
      access: 'public',
      contentType: body.content_type,
      cacheControlMaxAge: 31536000
    });
    return { url: blob.url, pathname: blob.pathname };
  } catch (error) {
    const errorObject = error && typeof error === 'object' ? error : {};
    const cause = errorObject.cause && typeof errorObject.cause === 'object' ? errorObject.cause : {};
    const token = process.env.BLOB_READ_WRITE_TOKEN || '';
    const redactToken = (message) => token && typeof message === 'string'
      ? message.split(token).join('[redacted]')
      : message;
    console.error('Product image upload failed:', JSON.stringify({
      name: error instanceof Error ? error.name : 'unknown error',
      message: redactToken(error instanceof Error ? error.message : 'Non-Error value thrown by Blob storage'),
      code: typeof errorObject.code === 'string' ? errorObject.code : undefined,
      statusCode: Number.isInteger(errorObject.statusCode) ? errorObject.statusCode : undefined,
      causeCode: typeof cause.code === 'string' ? cause.code : undefined,
      causeMessage: redactToken(cause instanceof Error ? cause.message : undefined)
    }));
    fail(502, 'Image storage rejected the upload. Verify BLOB_READ_WRITE_TOKEN is valid for a public Vercel Blob store connected to this deployment, then retry.');
  }
}

async function deleteProductImage(body) {
  const pathname = typeof body.pathname === 'string' ? body.pathname : '';
  if (!/^product-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(pathname)) {
    fail(400, 'The product image reference is invalid.');
  }
  try {
    await deleteBlob(pathname);
  } catch (error) {
    console.error('Product image cleanup failed:', error.name || 'unknown error');
    fail(502, 'The uploaded image could not be removed after the product save failed.');
  }
  return { ok: true };
}

async function handle(req, res) {
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const pool = getPool();
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const method = req.method;
  const bodyMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  const imageUploadBodyLimit = Math.ceil(PRODUCT_IMAGE_MAX_BYTES / 3) * 4 + 1024;
  const body = bodyMethods.includes(method)
    ? await readBody(req, path[0] === 'product-images' && method === 'POST' ? imageUploadBodyLimit : undefined)
    : {};

  if (path[0] === 'auth') return authRoute(pool, req, res, path, method, body);
  if (path[0] === 'session' && method === 'GET') {
    const session = await readSession(pool, req);
    if (!session) return send(res, 200, { user: null });
    return send(res, 200, { user: session.user, csrfToken: session.csrf_token });
  }
  if (path[0] === 'tracking' && method === 'GET') {
    const session = await requireSession(pool, req);
    const trackingNumber = requiredText(path[1] || url.searchParams.get('number'), 'Tracking number', 32).toUpperCase();
    return send(res, 200, await getTracking(pool, trackingNumber, session.user));
  }
  if (path[0] === 'analytics' && method === 'GET') {
    const session = await requireSession(pool, req);
    requireRole(session.user, ['admin']);
    return send(res, 200, await analytics(pool));
  }
  if (path[0] === 'marketing') {
    const session = await requireSession(pool, req);
    requireRole(session.user, ['admin']);
    if (path.length === 2 && path[1] === 'trends' && method === 'GET') {
      return send(res, 200, { products: await marketingTrends(pool), window_days: 30 });
    }
    if (path.length === 2 && path[1] === 'campaign' && method === 'POST') {
      await requireCsrf(req, session);
      return send(res, 200, await generateMarketingCampaign(pool, body));
    }
    if (path.length === 2 && path[1] === 'trends-review' && method === 'POST') {
      await requireCsrf(req, session);
      return send(res, 200, await reviewTrendingProducts(pool));
    }
    fail(405, 'Marketing method is not supported.');
  }
  if (path[0] === 'product-images') {
    const session = await requireSession(pool, req);
    requireRole(session.user, ['admin', 'staff']);
    await requireCsrf(req, session);
    if (path.length !== 1) fail(404, 'Product image route not found.');
    if (method === 'POST') return send(res, 201, await uploadProductImage(body));
    if (method === 'DELETE') return send(res, 200, await deleteProductImage(body));
    fail(405, 'Product image method is not supported.');
  }
  if (path[0] === 'orders') {
    const session = await requireSession(pool, req);
    if (method === 'GET' && !path[1]) return send(res, 200, await getOrders(pool, session.user, url.searchParams.get('q') || ''));
    if (method === 'POST' && !path[1]) {
      await requireCsrf(req, session);
      requireRole(session.user, ['admin', 'customer']);
      return send(res, 201, await createOrder(pool, body, session.user));
    }
    if ((method === 'PATCH' || method === 'PUT') && path[1]) {
      await requireCsrf(req, session);
      return send(res, 200, await changeOrderStatus(pool, path[1], body, session.user));
    }
    if (method === 'GET' && path[1]) return send(res, 200, await getOrder(pool, path[1], session.user));
    if (method === 'DELETE' && path[1]) {
      await requireCsrf(req, session);
      requireRole(session.user, ['admin']);
      await deleteOrder(pool, path[1]);
      return send(res, 200, { ok: true });
    }
    fail(405, 'Order method is not supported.');
  }

  const resource = path[0];
  const config = resources[resource];
  if (!config) fail(404, 'Resource not found.');
  if (resource === 'account-records' && !['GET', 'DELETE'].includes(method)) {
    fail(405, 'Account creation records can only be viewed or deleted.');
  }
  if (resource === 'staff' && !['GET', 'POST'].includes(method)) {
    fail(405, 'Staff accounts can only be viewed or created here.');
  }
  if (resource === 'customers' && method !== 'GET') {
    fail(405, 'Customers create and manage their own accounts.');
  }
  const session = await requireSession(pool, req);
  requireRole(session.user, config.roles);
  if (method === 'GET' && path[1]) return send(res, 200, await getResource(pool, resource, config, path[1], session.user));
  if (method === 'GET') return send(res, 200, await listResource(pool, resource, config, url, session.user));
  await requireCsrf(req, session);
  requireRole(session.user, config.writeRoles);
  if (method === 'POST' && !path[1]) return send(res, 201, await addResource(pool, resource, config, body));
  if ((method === 'PUT' || method === 'PATCH') && path[1]) {
    return send(res, 200, await updateResource(pool, resource, config, path[1], body, session.user));
  }
  if (method === 'DELETE' && path[1]) {
    await deleteResource(pool, resource, config, path[1]);
    return send(res, 200, { ok: true });
  }
  fail(405, 'Resource method is not supported.');
}

module.exports = async function handler(req, res) {
  try {
    await handle(req, res);
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    if (error.code === 'ER_DUP_ENTRY') return send(res, 409, { error: 'A record with that unique value already exists.' });
    if (error.code === 'ER_NO_REFERENCED_ROW_2') return send(res, 400, { error: 'A referenced record does not exist.' });
    if (error.code === 'ER_ROW_IS_REFERENCED_2') return send(res, 409, { error: 'This record is in use and cannot be deleted.' });
    console.error('API request failed:', error);
    return send(res, 500, { error: 'The request could not be completed. Check the server configuration and try again.' });
  }
};
