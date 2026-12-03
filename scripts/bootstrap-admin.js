const crypto = require('crypto');
const { promisify } = require('util');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');

const envFile = process.env.DB_ENV_FILE || '.env.local';
dotenv.config({ path: envFile, override: Boolean(process.env.DB_ENV_FILE) });

const pbkdf2 = promisify(crypto.pbkdf2);
const database = process.env.MYSQL_DATABASE || 'tech_accessories';
const username = 'NorthAD';

async function bootstrap() {
  const password = process.env.ADMIN_INITIAL_PASSWORD;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const displayName = (process.env.ADMIN_DISPLAY_NAME || 'Northstar Administrator').trim();
  if (!password) throw new Error('Set ADMIN_INITIAL_PASSWORD in a private environment file before bootstrapping.');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set a valid ADMIN_EMAIL so account recovery can reach the administrator.');
  }
  if (password.length < 8 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) ||
      !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    throw new Error('ADMIN_INITIAL_PASSWORD must meet the application password requirements.');
  }
  if (!displayName || displayName.length > 100) throw new Error('ADMIN_DISPLAY_NAME must be 1–100 characters.');

  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database,
    charset: 'utf8mb4',
    ssl: process.env.MYSQL_SSL === 'true' ? { rejectUnauthorized: true } : undefined
  });

  try {
    const [roleColumn] = await connection.execute(
      `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
      [database]
    );
    if (!roleColumn[0]?.COLUMN_TYPE.includes("'staff'")) {
      throw new Error('Run npm run db:init before bootstrapping the administrator.');
    }

    await connection.beginTransaction();
    const [[migration]] = await connection.execute(
      'SELECT name FROM schema_migrations WHERE name = ? FOR UPDATE',
      ['single_admin_bootstrap_v1']
    );
    if (migration) throw new Error('The one-time administrator bootstrap has already run.');

    const [existingAdmins] = await connection.execute(
      "SELECT id, username FROM users WHERE role = 'admin' AND deleted_at IS NULL FOR UPDATE"
    );
    const [matchingAccounts] = await connection.execute(
      'SELECT id, role, deleted_at FROM users WHERE LOWER(username) = LOWER(?) FOR UPDATE',
      [username]
    );
    if (matchingAccounts.length && matchingAccounts[0].deleted_at) {
      throw new Error('The requested administrator username belongs to a deleted account and cannot be reused.');
    }
    if (matchingAccounts.length && matchingAccounts[0].role !== 'admin') {
      throw new Error('The requested administrator username already belongs to a non-administrator account.');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const digest = (await pbkdf2(password, salt, 210000, 64, 'sha512')).toString('hex');
    const adminId = matchingAccounts[0]?.id || crypto.randomUUID();
    if (matchingAccounts.length) {
      await connection.execute(
        `UPDATE users SET username = ?, display_name = ?, email = ?, password_hash = ?,
         password_salt = ?, email_verified_at = UTC_TIMESTAMP() WHERE id = ?`,
        [username, displayName, email, digest, salt, adminId]
      );
    } else {
      await connection.execute(
        `INSERT INTO users
         (id, username, display_name, email, role, password_hash, password_salt, email_verified_at)
         VALUES (?, ?, ?, ?, 'admin', ?, ?, UTC_TIMESTAMP())`,
        [adminId, username, displayName, email, digest, salt]
      );
    }

    for (const account of existingAdmins) {
      if (account.id === adminId) continue;
      await connection.execute("UPDATE users SET role = 'staff' WHERE id = ?", [account.id]);
      await connection.execute("UPDATE account_creation_records SET role = 'staff' WHERE user_id = ?", [account.id]);
    }
    for (const id of new Set([...existingAdmins.map((account) => account.id), adminId])) {
      await connection.execute('DELETE FROM sessions WHERE user_id = ?', [id]);
    }
    await connection.execute(
      `INSERT INTO account_creation_records (id, user_id, username, role, account_created_at)
       SELECT id, id, username, role, created_at FROM users WHERE id = ?
       ON DUPLICATE KEY UPDATE username = VALUES(username), role = VALUES(role)`,
      [adminId]
    );
    await connection.execute('INSERT INTO schema_migrations (name) VALUES (?)', ['single_admin_bootstrap_v1']);
    await connection.commit();
    console.log(`Administrator ${username} is ready. Other administrator accounts were demoted to staff.`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.end();
  }
}

bootstrap().catch((error) => {
  console.error('Administrator bootstrap failed:', error.message);
  process.exitCode = 1;
});
