# Northstar Tech Accessories Ordering System

A JavaScript-only Vercel app with a MySQL data store. The interface is plain HTML, CSS, and browser JavaScript; all authentication, authorization, validation, and data changes run in the JavaScript API.

## Run locally with XAMPP MySQL

Apache and MySQL can stay open in XAMPP. The API runs on Node.js, not Apache/PHP.

1. Install Node.js 20 or later.
2. Create an empty database named `tech_accessories` in phpMyAdmin.
3. Copy `.env.example` to `.env.local` and set the local MySQL connection and `ADMIN_ACCESS_CODE`. Set `APP_SECRET` to a random secret of at least 32 characters. For signup verification, account recovery, and email-confirmed account deletion, also configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`. These secrets belong only in `.env.local` or the deployment environment, never in source control.
4. Install packages and create the schema/sample catalogue:

   ```powershell
   npm install
   npm run db:init
   ```

5. Start the local JavaScript app server:

   ```powershell
   npm run dev
   ```

6. Open `http://localhost:3000`.

Generate a suitable `APP_SECRET` from PowerShell with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Registration requires a syntactically valid email address and a six-character email verification code before the account can sign in. An unverified account is sent to the verification screen after a failed sign-in attempt; the sign-in page itself only offers the password-recovery link. Password recovery requires only the registered email address. Users can change their display name, update their password after confirming the current password, and delete their account after entering an email code and typing `DELETE`. Signup verification, recovery, and deletion codes expire after 10 minutes, can only be used once, and require working SMTP settings.

Use the XAMPP root account only for local development. The initializer creates the tables and adds sample suppliers, products, and stock when the supplier table is empty. It does not create a database or default user; register the first administrator with the configured access code.

Opening the folder through Apache alone serves the static page but not the JavaScript API. Use `npm run dev` so sign-in, CRUD operations, and orders reach the API. For Vercel deployment, the JavaScript API runs as serverless functions.

## Deploy to Vercel

The deployed app needs a MySQL server reachable from Vercel; an XAMPP database running only on your computer is not reachable by the deployed app. Provision a managed MySQL database, then add these environment variables to the Vercel project:

- `MYSQL_HOST`
- `MYSQL_PORT`
- `MYSQL_USER`
- `MYSQL_PASSWORD`
- `MYSQL_DATABASE`
- `MYSQL_SSL` (`true` when required by the provider)
- `ADMIN_ACCESS_CODE`
- `APP_SECRET` (random, server-only secret of at least 32 characters)
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_SECURE`
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SMTP_FROM`

Create the database through the provider, use a dedicated database user with only the permissions the app requires, and run `npm run db:init` against that database before deploying. Then deploy the project with the Vercel CLI or the Vercel Git integration. Do not commit `.env.local` or database credentials.

To initialize a cloud database without changing the local XAMPP settings, copy `.env.example` to `.env.cloud.local`, fill in the cloud connection values, and run:

```powershell
$env:DB_ENV_FILE = ".env.cloud.local"
npm run db:init
Remove-Item Env:DB_ENV_FILE
```

The `.env.*.local` files are ignored by Git. For TiDB Cloud Starter, use the exact host, port, username, and database shown in its **Connect** dialog, and set `MYSQL_SSL=true`. Allow your computer's current public IP in the database firewall while initializing; do not share database passwords in chat.

## Included modules

- Product, category, inventory, order, administrator, customer, and supplier management with search and CRUD. Products use managed categories, and category names are selectable from dropdowns.
- Account creation history with searchable, individually deletable records; removing a history record never removes its account.
- Order history, status transitions, customer cancellation of pending orders, and tracking timelines.
- Promotion-code management, optional minimum-spend requirements, and server-side validation during checkout.
- Sales analytics, best sellers, recent activity, and low-stock indicators.
- Customer catalogue with live stock counts, low-stock notices, out-of-stock states, multi-item cart, checkout, and order history.

Prices and reporting use MYR. Sample catalogue data is for local evaluation only.

The interface includes a saved light/dark negative-color theme, click-and-hold eye-icon password controls, inline search progress, and animated secure-channel screens whose diamond frames spin while the `N` remains upright. Sign-in progress shows a percentage. Requests that do not complete within 30 seconds show a timeout message.

## Security notes

- Password policy is enforced on the server; passwords use per-account salts and PBKDF2-HMAC-SHA-512.
- Sessions use random, opaque, HTTP-only, same-site cookies with an eight-hour expiry; writes require a CSRF token and same-origin requests.
- SQL values use prepared statements. Login failures are rate-limited. Role permissions are checked in the API, not only in the interface.
- Administrators cannot delete user accounts or change their passwords. They can edit profile details and delete account-creation history records only.
- Password recovery and account deletion codes are cryptographically generated, HMAC-protected, time-limited, one-use, and rate-limited. A deleted customer's past orders are retained with anonymized account details.
- The administrator access code is read only from `ADMIN_ACCESS_CODE`; never expose it in browser code.
