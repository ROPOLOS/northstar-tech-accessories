# Northstar Tech Accessories Ordering System

A JavaScript-only Vercel app with a MySQL data store. The interface is plain HTML, CSS, and browser JavaScript; all authentication, authorization, validation, and data changes run in the JavaScript API.

## Run locally with XAMPP MySQL

Apache and MySQL can stay open in XAMPP. The API runs on Node.js, not Apache/PHP.

1. Install Node.js 20 or later.
2. Create an empty database named `tech_accessories` in phpMyAdmin.
3. Copy `.env.example` to `.env.local` and set the local MySQL connection. Set `APP_SECRET` to a random secret of at least 32 characters. For signup verification, account recovery, and email-confirmed account deletion, also configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`. These secrets belong only in `.env.local` or the deployment environment, never in source control.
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

Customer registration requires a syntactically valid email address and a six-character email verification code before the account can sign in. Staff accounts can only be created by an administrator in the Staff module; staff cannot access the administrator/customer directories, account records, or sales analytics. The system uses one administrator account with the reserved username `NorthAD`. Public registration cannot create administrator or staff accounts.

After `npm run db:init`, set `ADMIN_INITIAL_PASSWORD` and `ADMIN_EMAIL` in the private environment file, then run `npm run db:bootstrap-admin` once. The initial password must meet the application password policy; choose a fresh password and never commit or share it. The one-time command creates or initializes `NorthAD`, demotes any other existing administrator accounts to staff, and invalidates their sessions. Remove `ADMIN_INITIAL_PASSWORD` from the environment file after the command succeeds. Keep `ADMIN_EMAIL` available for account recovery.

An unverified customer account is sent to the verification screen after a failed sign-in attempt; the sign-in page itself only offers the password-recovery link. Password recovery requires only the registered email address. Users can change their display name, update their password after confirming the current password, and delete their account after entering an email code and typing `DELETE`. Signup verification, recovery, and deletion codes expire after 10 minutes, can only be used once, and require working SMTP settings.

To use AI campaign drafts locally, set `OPENAI_API_KEY` (and optionally `OPENAI_MODEL`) in `.env.local`. To upload product images locally, configure `BLOB_READ_WRITE_TOKEN` for a Vercel Blob store. Keep these server-only credentials out of browser code and source control.

Use the XAMPP root account only for local development. The initializer creates the tables and adds sample suppliers, products, and stock when the supplier table is empty. It does not create a database or default user. `npm run db:init` migrates the account-role enums to support staff; `npm run db:bootstrap-admin` is a separate, one-time step.

Opening the folder through Apache alone serves the static page but not the JavaScript API. Use `npm run dev` so sign-in, CRUD operations, and orders reach the API. For Vercel deployment, the JavaScript API runs as serverless functions.

## Deploy to Vercel

The deployed app needs a MySQL server reachable from Vercel; an XAMPP database running only on your computer is not reachable by the deployed app. Provision a managed MySQL database, then add these environment variables to the Vercel project:

- `MYSQL_HOST`
- `MYSQL_PORT`
- `MYSQL_USER`
- `MYSQL_PASSWORD`
- `MYSQL_DATABASE`
- `MYSQL_SSL` (`true` when required by the provider)
- `APP_SECRET` (random, server-only secret of at least 32 characters)
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_SECURE`
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SMTP_FROM`
- `OPENAI_API_KEY` (server-side key for AI campaign drafts and product trend reviews)
- `Northstar_OPENAI_API_KEY` (accepted as an alias when already configured in Vercel; prefer `OPENAI_API_KEY` for new setups)
- `OPENAI_MODEL` (optional; defaults to `gpt-4o-mini`)
- `BLOB_READ_WRITE_TOKEN` (server-side token for uploaded product images)

Create the database through the provider, use a dedicated database user with only the permissions the app requires, and run `npm run db:init` against that database before deploying. Run the one-time administrator bootstrap against the same database using a private local environment file, then remove `ADMIN_INITIAL_PASSWORD` from it. The bootstrap password is not a Vercel runtime variable. Deploy the project with the Vercel CLI or the Vercel Git integration. Do not commit `.env.local`, `.env.cloud.local`, bootstrap passwords, or database credentials.

The administrator Marketing studio ranks products using non-cancelled aggregate sales counts from the last 30, 60, and 90 days. Campaign drafts and trend-review suggestions require `OPENAI_API_KEY` (or its existing Vercel alias, `Northstar_OPENAI_API_KEY`); only product details and aggregate sales counts are sent to OpenAI, never customer-identifying or order-level data. Product image upload requires a Vercel Blob store connected to the project and `BLOB_READ_WRITE_TOKEN`. Administrators can upload JPEG, PNG, or WebP images up to 3 MiB while creating or editing a product. Uploaded images are public product assets; the browser saves their URL in the product record. Keep both integration credentials in Vercel's server-side environment settings and redeploy after changing them.

To initialize a cloud database without changing the local XAMPP settings, copy `.env.example` to `.env.cloud.local`, fill in the cloud connection values, and run:

```powershell
$env:DB_ENV_FILE = ".env.cloud.local"
npm run db:init
npm run db:bootstrap-admin
Remove-Item Env:DB_ENV_FILE
```

Before running `db:bootstrap-admin`, add a new `ADMIN_INITIAL_PASSWORD` and the administrator's `ADMIN_EMAIL` to `.env.cloud.local`. After it succeeds, remove the initial password. The bootstrap operation preserves previous administrator accounts as staff rather than deleting them.

The `.env.*.local` files are ignored by Git. For TiDB Cloud Starter, use the exact host, port, username, and database shown in its **Connect** dialog, and set `MYSQL_SSL=true`. Allow your computer's current public IP in the database firewall while initializing; do not share database passwords in chat.

## Included modules

- Product, category, inventory, order, and supplier management with search and CRUD. Administrators can create staff accounts; customers register themselves. Customer directories are administrator read-only, and account-creation records can be removed without deleting accounts. Products use managed categories, new products are always visible, and inventory status controls out-of-stock presentation.
- Account creation history with searchable, individually deletable records; removing a history record never removes its account.
- Order history, status transitions, customer cancellation of pending orders, and tracking timelines.
- Promotion-code management, optional minimum-spend requirements, and server-side validation during checkout.
- Sales analytics, best sellers, recent activity, and low-stock indicators.
- Customer catalogue with live stock counts, low-stock notices, greyed-out out-of-stock products, multi-item cart, checkout, and order history.
- Search results, product lists, and record tables show 10 rows/items per page with numbered navigation, a page selector, and first/previous/next/last controls.

Prices and reporting use MYR. Sample catalogue data is for local evaluation only.

The interface includes a saved light/dark negative-color theme, click-and-hold eye-icon password controls, inline search progress, and animated secure-channel screens whose diamond frames spin while the `N` remains upright. Sign-in progress shows a percentage. Requests that do not complete within 30 seconds show a timeout message.

## Security notes

- Password policy is enforced on the server; passwords use per-account salts and PBKDF2-HMAC-SHA-512.
- Sessions use random, opaque, HTTP-only, same-site cookies with an eight-hour expiry; writes require a CSRF token and same-origin requests.
- SQL values use prepared statements. Login failures are rate-limited. Role permissions are checked in the API, not only in the interface.
- Administrators cannot delete user accounts or change their passwords. They can edit profile details and delete account-creation history records only.
- Password recovery and account deletion codes are cryptographically generated, HMAC-protected, time-limited, one-use, and rate-limited. A deleted customer's past orders are retained with anonymized account details.
- The single administrator is created through a one-time server-side bootstrap, never public registration. Do not expose bootstrap credentials in browser code or source control.

Demo Accounts:
-Customer
  username:  louistyc
  password:  Northstar2026$
-Staff
  username:  jjfg123
  password:  Ilovecats1234$
-Administator
  username:  NorthAD
  password:  NSad03122036##
