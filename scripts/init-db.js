const envFile = process.env.DB_ENV_FILE || '.env.local';
require('dotenv').config({ path: envFile, override: Boolean(process.env.DB_ENV_FILE) });
const mysql = require('mysql2/promise');

const database = process.env.MYSQL_DATABASE || 'tech_accessories';

async function initialize() {
  const options = {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database,
    charset: 'utf8mb4',
    ssl: process.env.MYSQL_SSL === 'true' ? { rejectUnauthorized: true } : undefined
  };
  const connection = await mysql.createConnection(options);
  try {
    const schema = [
      `CREATE TABLE IF NOT EXISTS users (
        id CHAR(36) PRIMARY KEY,
        username VARCHAR(24) NOT NULL UNIQUE,
        display_name VARCHAR(100) NOT NULL,
        email VARCHAR(254) NULL,
        role ENUM('admin','staff','customer') NOT NULL,
        password_hash CHAR(128) NOT NULL,
        password_salt CHAR(32) NOT NULL,
        email_verified_at DATETIME NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        deleted_at DATETIME NULL,
        INDEX (role)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS account_creation_records (
        id CHAR(36) PRIMARY KEY,
        user_id CHAR(36) NOT NULL UNIQUE,
        username VARCHAR(24) NOT NULL,
        role ENUM('admin','staff','customer') NOT NULL,
        account_created_at DATETIME NOT NULL,
        INDEX (account_created_at),
        CONSTRAINT fk_account_creation_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(100) PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS sessions (
        id CHAR(64) PRIMARY KEY,
        csrf_token CHAR(64) NOT NULL,
        user_id CHAR(36) NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX (expires_at),
        CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS login_attempts (
        ip_hash CHAR(64) PRIMARY KEY,
        failures INT NOT NULL DEFAULT 0,
        window_started DATETIME NOT NULL,
        blocked_until DATETIME NULL,
        INDEX (window_started)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS account_codes (
        id CHAR(36) PRIMARY KEY,
        user_id CHAR(36) NOT NULL,
        purpose ENUM('password_reset','account_deletion','email_verification') NOT NULL,
        code_hash CHAR(64) NOT NULL,
        request_ip_hash CHAR(64) NOT NULL,
        attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
        expires_at DATETIME NOT NULL,
        consumed_at DATETIME NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX (user_id, purpose, created_at),
        INDEX (request_ip_hash, created_at),
        CONSTRAINT fk_account_codes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS account_code_requests (
        id CHAR(36) PRIMARY KEY,
        ip_hash CHAR(64) NOT NULL,
        purpose ENUM('password_reset','account_deletion','email_verification') NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX (ip_hash, created_at)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS suppliers (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        contact_name VARCHAR(100) NULL,
        email VARCHAR(254) NULL,
        phone VARCHAR(40) NULL,
        address VARCHAR(255) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS categories (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(80) NOT NULL UNIQUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS products (
        id CHAR(36) PRIMARY KEY,
        sku VARCHAR(48) NOT NULL UNIQUE,
        name VARCHAR(140) NOT NULL,
        category VARCHAR(80) NOT NULL,
        description TEXT NULL,
        price DECIMAL(10,2) NOT NULL,
        image_url VARCHAR(1000) NULL,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS inventory (
        id CHAR(36) PRIMARY KEY,
        product_id CHAR(36) NOT NULL UNIQUE,
        supplier_id CHAR(36) NULL,
        quantity INT NOT NULL DEFAULT 0,
        low_stock_threshold INT NOT NULL DEFAULT 5,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_inventory_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
        CONSTRAINT fk_inventory_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS promo_codes (
        id CHAR(36) PRIMARY KEY,
        code VARCHAR(32) NOT NULL UNIQUE,
        discount_type ENUM('percent','fixed') NOT NULL,
        discount_value DECIMAL(10,2) NOT NULL,
        minimum_spend DECIMAL(10,2) NOT NULL DEFAULT 0,
        starts_at DATETIME NULL,
        expires_at DATETIME NULL,
        usage_limit INT NULL,
        uses INT NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS orders (
        id CHAR(36) PRIMARY KEY,
        tracking_number VARCHAR(32) NOT NULL UNIQUE,
        customer_id CHAR(36) NOT NULL,
        status ENUM('pending','processing','shipped','delivered','cancelled') NOT NULL DEFAULT 'pending',
        subtotal DECIMAL(10,2) NOT NULL,
        discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
        total DECIMAL(10,2) NOT NULL,
        promo_code_id CHAR(36) NULL,
        shipping_address VARCHAR(255) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX (customer_id, created_at),
        INDEX (status, created_at),
        CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT,
        CONSTRAINT fk_orders_promo FOREIGN KEY (promo_code_id) REFERENCES promo_codes(id) ON DELETE SET NULL
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS order_items (
        id CHAR(36) PRIMARY KEY,
        order_id CHAR(36) NOT NULL,
        product_id CHAR(36) NOT NULL,
        product_name VARCHAR(140) NOT NULL,
        sku VARCHAR(48) NOT NULL,
        quantity INT NOT NULL,
        unit_price DECIMAL(10,2) NOT NULL,
        CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
        CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS order_events (
        id CHAR(36) PRIMARY KEY,
        order_id CHAR(36) NOT NULL,
        status VARCHAR(32) NOT NULL,
        message VARCHAR(255) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX (order_id, created_at),
        CONSTRAINT fk_order_events_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      ) ENGINE=InnoDB`
    ];
    for (const statement of schema) await connection.query(statement);
    for (const table of ['users', 'account_creation_records']) {
      const [roleColumn] = await connection.execute(
        `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = 'role'`,
        [database, table]
      );
      if (!roleColumn[0]?.COLUMN_TYPE.includes("'staff'")) {
        await connection.query(`ALTER TABLE ${table} MODIFY role ENUM('admin','staff','customer') NOT NULL`);
      }
    }
    const [minimumSpendColumn] = await connection.execute(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'promo_codes' AND COLUMN_NAME = 'minimum_spend'`,
      [database]
    );
    if (!minimumSpendColumn.length) {
      await connection.query('ALTER TABLE promo_codes ADD COLUMN minimum_spend DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER discount_value');
    }
    const [accountRecordMigration] = await connection.execute(
      'SELECT name FROM schema_migrations WHERE name = ?',
      ['account_creation_records_v1']
    );
    if (!accountRecordMigration.length) {
      await connection.beginTransaction();
      try {
        await connection.query(
          `INSERT IGNORE INTO account_creation_records (id, user_id, username, role, account_created_at)
           SELECT id, id, username, role, created_at FROM users`
        );
        await connection.execute(
          'INSERT INTO schema_migrations (name) VALUES (?)',
          ['account_creation_records_v1']
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }

    const [deletedAtColumn] = await connection.execute(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'deleted_at'`,
      [database]
    );
    if (!deletedAtColumn.length) {
      await connection.query('ALTER TABLE users ADD COLUMN deleted_at DATETIME NULL');
    }

    const [emailVerifiedColumn] = await connection.execute(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'email_verified_at'`,
      [database]
    );
    if (!emailVerifiedColumn.length) {
      await connection.query('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
      await connection.query('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL');
    }

    for (const table of ['account_codes', 'account_code_requests']) {
      const [purposeColumn] = await connection.execute(
        `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = 'purpose'`,
        [database, table]
      );
      if (!purposeColumn[0]?.COLUMN_TYPE.includes("'email_verification'")) {
        await connection.query(
          `ALTER TABLE ${table} MODIFY purpose ENUM('password_reset','account_deletion','email_verification') NOT NULL`
        );
      }
    }

    const [[supplierCount]] = await connection.query('SELECT COUNT(*) AS count FROM suppliers');
    if (supplierCount.count === 0) {
      await connection.beginTransaction();
      try {
        const supplierId = require('crypto').randomUUID();
        await connection.execute(
          'INSERT INTO suppliers (id, name, contact_name, email, phone, address) VALUES (?, ?, ?, ?, ?, ?)',
          [supplierId, 'Northstar Components', 'Supply Desk', 'orders@northstar.example', '+1 555 0100', 'Regional distribution centre']
        );
        const examples = [
          ['TA-USB-C-01', 'Arc USB-C Fast Charger', 'Power', 'Compact 45W USB-C PD wall charger.', 29.99, 24],
          ['TA-AUD-02', 'Aero Wireless Earbuds', 'Audio', 'Bluetooth earbuds with a pocket charging case.', 64.50, 18],
          ['TA-CBL-03', 'Braided USB-C Cable', 'Cables', 'Two-metre braided USB-C to USB-C cable.', 14.95, 42],
          ['TA-HUB-04', 'Portline 7-in-1 Hub', 'Adapters', 'USB-C hub with HDMI, USB-A, and card readers.', 49.00, 9],
          ['TA-CASE-05', 'Shield Laptop Sleeve', 'Cases', 'Protective sleeve for 14-inch laptops.', 35.00, 4]
        ];
        for (const [sku, name, category, description, price, quantity] of examples) {
          const productId = require('crypto').randomUUID();
          await connection.execute(
            'INSERT INTO products (id, sku, name, category, description, price) VALUES (?, ?, ?, ?, ?, ?)',
            [productId, sku, name, category, description, price]
          );
          await connection.execute(
            'INSERT INTO inventory (id, product_id, supplier_id, quantity, low_stock_threshold) VALUES (?, ?, ?, ?, ?)',
            [require('crypto').randomUUID(), productId, supplierId, quantity, 5]
          );
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
    const [existingCategories] = await connection.query("SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND category <> ''");
    for (const row of existingCategories) {
      await connection.execute(
        'INSERT IGNORE INTO categories (id, name) VALUES (?, ?)',
        [require('crypto').randomUUID(), row.category]
      );
    }
    console.log('Database schema is ready. Use the one-time administrator bootstrap command if no administrator exists.');
  } finally {
    await connection.end();
  }
}

initialize().catch((error) => {
  console.error('Database initialization failed:', error.message);
  process.exitCode = 1;
});
