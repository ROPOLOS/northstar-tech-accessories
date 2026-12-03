const root = document.getElementById('app-root');
const toastRegion = document.getElementById('toast-region');

const state = {
  user: null,
  csrfToken: '',
  view: 'dashboard',
  authMode: 'login',
  authRole: 'customer',
  authNoticeType: '',
  recovery: { email: '' },
  pendingVerification: { username: '', email: '' },
  deletionCodeRequested: false,
  modal: null,
  cart: new Map(),
  productCache: [],
  categoryCache: [],
  customerCache: [],
  supplierCache: [],
  searchTimer: null,
  searching: false,
  searchSequence: 0,
  clockTimer: null
};
try {
  state.loginAttempted = localStorage.getItem('northstar-login-seen') === 'true';
} catch {
  state.loginAttempted = false;
}

try {
  if (localStorage.getItem('northstar-theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  }
} catch {
  // The interface remains usable when browser storage is disabled.
}

const navItems = [
  { id: 'dashboard', label: 'Overview', glyph: '◈', roles: ['admin', 'customer'] },
  { id: 'products', label: 'Products', glyph: '◇', roles: ['admin', 'customer'] },
  { id: 'categories', label: 'Categories', glyph: '▤', roles: ['admin'] },
  { id: 'inventory', label: 'Inventory', glyph: '▦', roles: ['admin'] },
  { id: 'orders', label: 'Orders', glyph: '↗', roles: ['admin', 'customer'] },
  { id: 'tracking', label: 'Order tracking', glyph: '⌁', roles: ['admin', 'customer'] },
  { id: 'promos', label: 'Promotions', glyph: '✳', roles: ['admin'] },
  { id: 'analytics', label: 'Sales analytics', glyph: '▥', roles: ['admin'] },
  { id: 'admins', label: 'Administrators', glyph: '◉', roles: ['admin'] },
  { id: 'customers', label: 'Customers', glyph: '◎', roles: ['admin'] },
  { id: 'account-records', label: 'Account records', glyph: '◷', roles: ['admin'] },
  { id: 'suppliers', label: 'Suppliers', glyph: '⌑', roles: ['admin'] },
  { id: 'account', label: 'Account settings', glyph: '◌', roles: ['admin', 'customer'] }
];

const resourceMeta = {
  products: {
    title: 'Product catalogue',
    singular: 'product',
    eyebrow: 'FR1 · Catalogue',
    description: 'Maintain the accessories customers can discover and order.',
    columns: [
      { key: 'sku', label: 'SKU' },
      { key: 'name', label: 'Product', secondary: 'category' },
      { key: 'price', label: 'Unit price', format: 'money' },
      { key: 'stock', label: 'Available stock', format: 'stock' },
      { key: 'active', label: 'Visibility', format: 'active' }
    ],
    fields: [
      { key: 'sku', label: 'SKU', required: true },
      { key: 'name', label: 'Product name', required: true },
      { key: 'category', label: 'Category', type: 'select', options: 'categories', required: true },
      { key: 'price', label: 'Unit price (MYR)', type: 'number', min: '0', step: '0.01', required: true },
      { key: 'description', label: 'Description', type: 'textarea', full: true },
      { key: 'image_url', label: 'Product image URL', type: 'url', full: true },
      { key: 'active', label: 'Available to customers', type: 'checkbox', defaultValue: true }
    ]
  },
  inventory: {
    title: 'Inventory control',
    singular: 'inventory record',
    eyebrow: 'FR2 · Stock control',
    description: 'Monitor on-hand stock, supplier assignments, and replenishment thresholds.',
    columns: [
      { key: 'product_name', label: 'Product', secondary: 'sku' },
      { key: 'supplier_name', label: 'Supplier', fallback: 'Unassigned' },
      { key: 'quantity', label: 'On hand', format: 'stock' },
      { key: 'low_stock_threshold', label: 'Reorder at' },
      { key: 'updated_at', label: 'Last updated', format: 'date' }
    ],
    fields: [
      { key: 'product_id', label: 'Product', type: 'select', options: 'products', required: true },
      { key: 'supplier_id', label: 'Supplier', type: 'select', options: 'suppliers', optional: true },
      { key: 'quantity', label: 'Quantity on hand', type: 'number', min: '0', step: '1', required: true },
      { key: 'low_stock_threshold', label: 'Low-stock threshold', type: 'number', min: '0', step: '1', required: true }
    ]
  },
  admins: {
    title: 'Administrator accounts',
    singular: 'administrator',
    eyebrow: 'FR4 · Access control',
    description: 'Manage staff profile details. Account passwords and account deletion remain under each user’s control.',
    columns: [
      { key: 'display_name', label: 'Administrator', secondary: 'username' },
      { key: 'email', label: 'Email', fallback: '—' },
      { key: 'created_at', label: 'Created', format: 'date' }
    ],
    fields: [
      { key: 'display_name', label: 'Display name', required: true },
      { key: 'username', label: 'Username', required: true, maxLength: 24, hint: 'Must be unique, up to 24 characters. Use letters, numbers, periods, hyphens, or underscores.' },
      { key: 'email', label: 'Email address', type: 'email', required: true },
      { key: 'password', label: 'Password', type: 'password', createOnly: true, hint: 'At least 8 characters, including lowercase, uppercase, a number, and a special character.' },
      { key: 'confirm_password', label: 'Confirm password', type: 'password', createOnly: true, required: true, hint: 'Enter the same password again.' },
      { key: 'access_code', label: 'Administrator access code', type: 'password', createOnly: true }
    ]
  },
  customers: {
    title: 'Customer directory',
    singular: 'customer',
    eyebrow: 'FR5 · Customer accounts',
    description: 'Review and maintain customer profile details. Passwords and account deletion remain under each user’s control.',
    columns: [
      { key: 'display_name', label: 'Customer', secondary: 'username' },
      { key: 'email', label: 'Email', fallback: '—' },
      { key: 'created_at', label: 'Joined', format: 'date' }
    ],
    fields: [
      { key: 'display_name', label: 'Display name', required: true },
      { key: 'username', label: 'Username', required: true, maxLength: 24, hint: 'Must be unique, up to 24 characters. Use letters, numbers, periods, hyphens, or underscores.' },
      { key: 'email', label: 'Email address', type: 'email', required: true },
      { key: 'password', label: 'Password', type: 'password', createOnly: true, hint: 'At least 8 characters, including lowercase, uppercase, a number, and a special character.' },
      { key: 'confirm_password', label: 'Confirm password', type: 'password', createOnly: true, required: true, hint: 'Enter the same password again.' }
    ]
  },
  'account-records': {
    title: 'Account creation records',
    singular: 'account creation record',
    eyebrow: 'FR4 · FR5 · Account history',
    description: 'Review when accounts were created. Deleting a record does not delete or change the account.',
    canCreate: false,
    columns: [
      { key: 'username', label: 'Account username' },
      { key: 'role', label: 'Account type', format: 'role' },
      { key: 'account_created_at', label: 'Created', format: 'date' }
    ],
    fields: []
  },
  suppliers: {
    title: 'Supplier directory',
    singular: 'supplier',
    eyebrow: 'FR6 · Procurement',
    description: 'Keep supplier contacts current for accurate stock replenishment.',
    columns: [
      { key: 'name', label: 'Supplier' },
      { key: 'contact_name', label: 'Contact', fallback: '—' },
      { key: 'email', label: 'Email', fallback: '—' },
      { key: 'phone', label: 'Phone', fallback: '—' },
      { key: 'address', label: 'Location', fallback: '—' }
    ],
    fields: [
      { key: 'name', label: 'Supplier name', required: true },
      { key: 'contact_name', label: 'Contact person' },
      { key: 'email', label: 'Email address', type: 'email' },
      { key: 'phone', label: 'Phone' },
      { key: 'address', label: 'Address', type: 'textarea', full: true }
    ]
  },
  categories: {
    title: 'Category management',
    singular: 'category',
    eyebrow: 'FR1 · Catalogue organization',
    description: 'Create and maintain the categories used to organize products.',
    columns: [
      { key: 'name', label: 'Category' },
      { key: 'created_at', label: 'Created', format: 'date' }
    ],
    fields: [
      { key: 'name', label: 'Category name', required: true, maxLength: 80 }
    ]
  },
  promos: {
    title: 'Discounts & promo codes',
    singular: 'promotion',
    eyebrow: 'FR8 · Customer offers',
    description: 'Configure offer rules; eligible codes are validated when an order is placed.',
    columns: [
      { key: 'code', label: 'Code' },
      { key: 'discount_type', label: 'Offer', format: 'discount' },
      { key: 'minimum_spend', label: 'Minimum spend', format: 'money' },
      { key: 'uses', label: 'Uses', secondary: 'usage_limit' },
      { key: 'expires_at', label: 'Expires', format: 'date' },
      { key: 'active', label: 'Status', format: 'active' }
    ],
    fields: [
      { key: 'code', label: 'Promo code', required: true },
      { key: 'discount_type', label: 'Discount type', type: 'select', choices: [['percent', 'Percentage'], ['fixed', 'Fixed amount']] },
      { key: 'discount_value', label: 'Discount value', type: 'number', min: '0', step: '0.01', required: true },
      { key: 'minimum_spend', label: 'Minimum spend (MYR)', type: 'number', min: '0', step: '0.01', hint: 'Leave at 0 for no minimum spend.' },
      { key: 'starts_at', label: 'Starts at', type: 'date' },
      { key: 'expires_at', label: 'Expires at', type: 'date' },
      { key: 'usage_limit', label: 'Use limit (optional)', type: 'number', min: '1', step: '1' },
      { key: 'active', label: 'Promotion active', type: 'checkbox', defaultValue: true }
    ]
  }
};

const currency = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' });

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function money(value) {
  return currency.format(Number(value) || 0);
}

function themeToggleMarkup(extraClass = '') {
  const isDark = document.documentElement.dataset.theme === 'dark';
  return `<button class="theme-toggle ${extraClass}" type="button" data-action="toggle-theme" aria-pressed="${isDark}" aria-label="Switch to ${isDark ? 'light' : 'dark'} mode">${isDark ? '☼ Light mode' : '☾ Dark mode'}</button>`;
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = isDark ? '#14202a' : '#eaf4fb';
  document.querySelectorAll('[data-action="toggle-theme"]').forEach((button) => {
    button.setAttribute('aria-pressed', String(isDark));
    button.setAttribute('aria-label', `Switch to ${isDark ? 'light' : 'dark'} mode`);
    button.textContent = isDark ? '☼ Light mode' : '☾ Dark mode';
  });
  try {
    localStorage.setItem('northstar-theme', isDark ? 'dark' : 'light');
  } catch {
    showToast('Theme changed for this session, but browser storage could not save your preference.', 'error');
  }
}

let loadingTimer = null;
let loadingProgressTimer = null;
function showLoading(message) {
  const overlay = document.getElementById('loading-overlay');
  const label = document.getElementById('loading-message');
  if (!overlay || !label) return;
  label.textContent = message;
  overlay.hidden = false;
  const progress = document.getElementById('loading-percentage');
  const track = overlay.querySelector('.loading-track span');
  const isLogin = message === 'Checking secure credentials';
  if (progress) {
    progress.hidden = !isLogin;
    progress.textContent = isLogin ? '0%' : '';
  }
  if (track) {
    track.classList.toggle('loading-track-percentage', isLogin);
    track.style.width = isLogin ? '0%' : '';
  }
  document.body.setAttribute('aria-busy', 'true');
}

function hideLoading() {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) overlay.hidden = true;
  window.clearInterval(loadingProgressTimer);
  loadingProgressTimer = null;
  document.body.removeAttribute('aria-busy');
}

async function withLoading(task, message) {
  loadingTimer = window.setTimeout(() => showLoading(message), 180);
  let progress = 0;
  if (message === 'Checking secure credentials') {
    window.clearTimeout(loadingTimer);
    loadingTimer = window.setTimeout(() => {
      showLoading(message);
      loadingProgressTimer = window.setInterval(() => {
        progress = Math.min(progress + Math.ceil(Math.random() * 8), 94);
        const label = document.getElementById('loading-percentage');
        const track = document.querySelector('.loading-track span');
        if (label) label.textContent = `${progress}%`;
        if (track) track.style.width = `${progress}%`;
      }, 120);
    }, 180);
  }
  try {
    const result = await task();
    if (message === 'Checking secure credentials' && loadingProgressTimer) {
      window.clearInterval(loadingProgressTimer);
      loadingProgressTimer = null;
      const label = document.getElementById('loading-percentage');
      const track = document.querySelector('.loading-track span');
      if (label) label.textContent = '100%';
      if (track) track.style.width = '100%';
      await new Promise((resolve) => window.setTimeout(resolve, 120));
    }
    return result;
  } finally {
    window.clearTimeout(loadingTimer);
    loadingTimer = null;
    hideLoading();
  }
}

function loadingMessageFor(target, eventType) {
  if (eventType === 'submit') {
    const form = target.closest('form[data-form]');
    const formMessages = {
      auth: state.authMode === 'login' ? 'Checking secure credentials' : 'Creating your account',
      'auth-verify-email': 'Verifying your email address',
      'auth-forgot': 'Sending your recovery code',
      'auth-reset': 'Updating your password',
      'account-delete': 'Verifying your code and processing account deletion',
      'account-password': 'Updating your account security',
      'account-profile': 'Saving your account details',
      resource: 'Saving workspace changes',
      order: 'Placing your order',
      status: 'Updating order status',
      delete: 'Removing this record',
      'delete-order': 'Removing this order',
      tracking: 'Checking order tracking details'
    };
    return formMessages[form?.dataset.form] || 'Connecting to the secure workspace';
  }
  const action = target.closest('[data-action]')?.dataset.action;
  const actionMessages = {
    'request-deletion-code': 'Sending your account deletion verification code',
    'resend-verification': 'Sending a new verification code',
    logout: 'Securely signing out',
    refresh: 'Refreshing workspace data',
    track: 'Checking order tracking details',
    create: 'Preparing the new record',
    edit: 'Loading record details',
    'create-order': 'Preparing your order',
    checkout: 'Preparing checkout',
    'edit-status': 'Loading order details',
    'cancel-order': 'Updating your order'
  };
  return actionMessages[action] || 'Connecting to the secure workspace';
}

function barHeightClass(value, maximum) {
  const steps = Math.ceil((Number(value) / maximum) * 20);
  return `h-${Math.max(5, Math.min(100, steps * 5))}`;
}

function dateLabel(value, includeTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-MY', includeTime
    ? { dateStyle: 'medium', timeStyle: 'short' }
    : { dateStyle: 'medium' }).format(date);
}

function initials(name) {
  return String(name || 'N').split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase();
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  toastRegion.append(toast);
  window.setTimeout(() => {
    if (!toast.isConnected) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      toast.remove();
      return;
    }
    const removeToast = () => toast.remove();
    toast.addEventListener('animationend', (event) => {
      if (event.target === toast && event.animationName === 'toast-dismiss') removeToast();
    }, { once: true });
    window.setTimeout(removeToast, 500);
    toast.classList.add('toast-dismiss');
  }, 4200);
}

function playElementAnimation(element, className, animationName, fallbackDelay) {
  if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(fallback);
      element.removeEventListener('animationend', onAnimationEnd);
      resolve();
    };
    const onAnimationEnd = (event) => {
      if (event.target === element && event.animationName === animationName) finish();
    };
    const fallback = window.setTimeout(finish, fallbackDelay);
    element.addEventListener('animationend', onAnimationEnd);
    element.classList.add(className);
  });
}

function animateWorkspaceExit() {
  return playElementAnimation(root.querySelector('.workspace'), 'is-exiting', 'logout-sweep', 600);
}

function animateAuthExit() {
  return playElementAnimation(root.querySelector('.auth-layout'), 'is-authenticating', 'signin-sweep', 600);
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD'].includes(method) && state.csrfToken) headers['X-CSRF-Token'] = state.csrfToken;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30000);
  let response;
  try {
    response = await fetch(`./api/${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('The request timed out. Check your connection and try again.');
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const message = payload.error || (response.status === 404
      ? 'The JavaScript API is not running. Start the app with npm run dev.'
      : `Request failed (${response.status}).`);
    const error = new Error(message);
    error.payload = payload;
    throw error;
  }
  return payload;
}

function brandMarkup(compact = false) {
  return `<div class="brand-lockup ${compact ? 'sidebar-brand' : ''}">
    <div class="brand-emblem" aria-hidden="true"><span>N</span></div>
    <div><p class="brand-title">NORTHSTAR</p><p class="brand-subtitle">Tech accessories</p></div>
  </div>`;
}

function passwordInputMarkup(id, name, autocomplete, attributes = '') {
  const label = name === 'confirm_password'
    ? 'confirm password'
    : name === 'access_code' ? 'administrator access code' : 'password';
  return `<div class="password-input-wrap">
    <input id="${id}" name="${name}" type="password" autocomplete="${autocomplete}" ${attributes}>
    <button class="password-toggle" type="button" data-password-target="${id}" data-label="${label}" aria-label="Press and hold to show ${label}" aria-pressed="false">
      <svg class="password-eye password-eye-closed" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12c2.2-3.2 5.2-4.8 9-4.8 3.8 0 6.8 1.6 9 4.8M4 16.5l2.2-2.1M9 18l1-2.8M15 18l-1-2.8M20 16.5l-2.2-2.1"/></svg>
      <svg class="password-eye password-eye-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.3-6 9.5-6 9.5 6 9.5 6-3.3 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.6"/></svg>
    </button>
  </div>`;
}

function renderAuth(message = '') {
  stopClock();
  const recovering = ['forgot', 'reset', 'verify-email'].includes(state.authMode);
  const title = state.authMode === 'login' ? (state.loginAttempted ? 'Welcome back.' : 'Welcome to Northstar Tech Accessories.')
    : state.authMode === 'register' ? 'Create your account.'
      : state.authMode === 'forgot' ? 'Recover your account.'
        : state.authMode === 'verify-email' ? 'Check your inbox.'
          : 'Choose a new password.';
  const description = state.authMode === 'login'
    ? 'Sign in to browse the catalogue or open your operations console.'
    : state.authMode === 'register'
      ? 'Create a customer account or register an administrator with an access code. Verify your email before signing in.'
      : state.authMode === 'forgot'
        ? 'Enter the email address on your account. If it matches, we will send a one-time code.'
        : state.authMode === 'verify-email'
            ? `Enter the six-character code sent to ${escapeHtml(state.pendingVerification.email)}. It expires in 10 minutes.`
            : 'Enter the six-character code sent to your registered email address.';
  const authFields = state.authMode === 'register'
    ? `<div class="field">
        <label for="auth-role">Account type</label>
        <select id="auth-role" name="role">
          <option value="customer" ${state.authRole === 'customer' ? 'selected' : ''}>Customer</option>
          <option value="admin" ${state.authRole === 'admin' ? 'selected' : ''}>Administrator</option>
        </select>
      </div>
      <div class="field"><label for="auth-name">Display name</label><input id="auth-name" name="display_name" maxlength="100" autocomplete="name" required></div>
      <div class="field"><label for="auth-email">Email address</label><input id="auth-email" name="email" type="email" maxlength="254" autocomplete="email" required><span class="field-hint">A six-character verification code will be sent to this address.</span></div>
      <div class="field"><label for="auth-username">Username</label><input id="auth-username" name="username" maxlength="24" autocomplete="username" required><span class="field-hint">Must be unique, up to 24 characters. Use letters, numbers, periods, hyphens, or underscores.</span></div>
      <div class="field"><label for="auth-password">Password</label>${passwordInputMarkup('auth-password', 'password', 'new-password', 'minlength="8" required')}</div>
      <p class="password-hint">At least 8 characters, including at least one lowercase letter, one uppercase letter, one number, and one special character.</p>
      <div class="field"><label for="auth-confirm-password">Confirm password</label>${passwordInputMarkup('auth-confirm-password', 'confirm_password', 'new-password', 'required')}<span class="field-hint">Enter the same password again.</span></div>
      ${state.authRole === 'admin' ? '<div class="field"><label for="admin-access-code">Administrator access code</label><input id="admin-access-code" name="access_code" type="password" autocomplete="off" required></div>' : ''}`
    : state.authMode === 'login'
      ? `<div class="field"><label for="auth-username">Username</label><input id="auth-username" name="username" maxlength="24" autocomplete="username" required></div>
         <div class="field"><label for="auth-password">Password</label>${passwordInputMarkup('auth-password', 'password', 'current-password', 'required')}</div>`
      : state.authMode === 'forgot'
        ? `<div class="field"><label for="recovery-email">Email address</label><input id="recovery-email" name="email" type="email" maxlength="254" autocomplete="email" required></div>`
        : state.authMode === 'verify-email'
            ? `<input type="hidden" name="username" value="${escapeHtml(state.pendingVerification.username)}">
               <input type="hidden" name="email" value="${escapeHtml(state.pendingVerification.email)}">
               <div class="field"><label for="verification-code">Verification code</label><input id="verification-code" name="code" minlength="6" maxlength="6" pattern="[A-Za-z0-9]{6}" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required></div>`
            : `<input type="hidden" name="email" value="${escapeHtml(state.recovery.email)}">
               <div class="field"><label for="recovery-code">One-time code</label><input id="recovery-code" name="code" minlength="6" maxlength="6" autocomplete="one-time-code" required></div>
               <div class="field"><label for="recovery-password">New password</label>${passwordInputMarkup('recovery-password', 'password', 'new-password', 'minlength="8" required')}</div>
               <p class="password-hint">Use at least 8 characters, including one lowercase letter, one uppercase letter, one number, and one special character.</p>
               <div class="field"><label for="recovery-confirm-password">Confirm new password</label>${passwordInputMarkup('recovery-confirm-password', 'confirm_password', 'new-password', 'required')}</div>`;
  const formType = state.authMode === 'forgot' ? 'auth-forgot'
    : state.authMode === 'reset' ? 'auth-reset'
        : state.authMode === 'verify-email' ? 'auth-verify-email' : 'auth';
  const submitLabel = state.authMode === 'login' ? 'Sign in to workspace'
    : state.authMode === 'register' ? 'Create account'
      : state.authMode === 'forgot' ? 'Send recovery code'
        : state.authMode === 'reset' ? 'Reset password'
            : state.authMode === 'verify-email' ? 'Verify and continue' : 'Continue';
  const authActions = state.authMode === 'login'
    ? '<button class="text-button" type="button" data-action="forgot-password">Forgot your password?</button>'
    : state.authMode === 'verify-email'
      ? '<button class="text-button" type="button" data-action="resend-verification">Resend verification code</button><button class="text-button" type="button" data-action="auth-recovery-back">Back to sign in</button>'
      : '<button class="text-button" type="button" data-action="auth-recovery-back">Back to sign in</button>';
  root.innerHTML = `<section class="auth-layout">
    <div class="auth-card">
      <div class="auth-card-tools">${brandMarkup()}${themeToggleMarkup()}</div>
      <p class="auth-eyebrow">Commerce operations · Secure workspace</p>
      <h1>${title}</h1>
      <p class="auth-description">${description}</p>
      ${message ? `<div class="notice ${state.authNoticeType === 'success' ? '' : 'error'}" role="status">${escapeHtml(message)}</div>` : ''}
      ${!recovering ? `<div class="auth-switch" role="tablist" aria-label="Account action">
        <button type="button" class="${state.authMode === 'login' ? 'is-selected' : ''}" data-auth-mode="login" role="tab" aria-selected="${state.authMode === 'login'}">Sign in</button>
        <button type="button" class="${state.authMode === 'register' ? 'is-selected' : ''}" data-auth-mode="register" role="tab" aria-selected="${state.authMode === 'register'}">Create account</button>
      </div>` : ''}
      <form class="form-stack" data-form="${formType}">
        ${authFields}
        <button class="button button-primary auth-submit" type="submit">${submitLabel}</button>
      </form>
      ${authActions}
      ${!recovering ? '<div class="security-note"><span class="security-dot"></span> Passwords are protected with a salted, one-way hash.</div>' : ''}
      <p class="auth-footnote">Account credentials are validated by the application server. Do not share your password or administrator access code.</p>
    </div>
  </section>`;
}

function visibleNav() {
  return navItems.filter((item) => item.roles.includes(state.user.role));
}

function updateClock() {
  const clock = document.getElementById('live-clock');
  if (!clock) return;
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = new Intl.DateTimeFormat('en-MY', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(now);
}

function startClock() {
  window.clearInterval(state.clockTimer);
  updateClock();
  state.clockTimer = window.setInterval(updateClock, 1000);
}

function stopClock() {
  window.clearInterval(state.clockTimer);
  state.clockTimer = null;
}

function renderShell() {
  const nav = visibleNav();
  const active = nav.find((item) => item.id === state.view) || nav[0];
  if (!active) state.view = 'dashboard';
  if (root.querySelector('.workspace') && root.dataset.userRole === state.user.role) {
    root.querySelectorAll('.nav-link').forEach((link) => {
      const selected = link.dataset.view === state.view;
      link.classList.toggle('is-active', selected);
      link.setAttribute('aria-current', selected ? 'page' : 'false');
    });
    return;
  }
  root.dataset.userRole = state.user.role;
  root.innerHTML = `<div class="workspace">
    <aside class="sidebar" id="sidebar">
      ${brandMarkup(true)}
      <div class="nav-caption">Workspace</div>
      <nav class="side-nav" aria-label="Main navigation">
        ${nav.map((item) => `<button type="button" class="nav-link ${state.view === item.id ? 'is-active' : ''}" data-view="${item.id}" aria-current="${state.view === item.id ? 'page' : 'false'}">
          <span class="nav-icon" aria-hidden="true">${item.glyph}</span><span class="nav-label">${item.label}</span>
        </button>`).join('')}
      </nav>
      <div class="sidebar-foot">
        <div class="profile-line"><div class="avatar">${escapeHtml(initials(state.user.display_name))}</div>
          <div class="profile-copy"><div class="profile-name">${escapeHtml(state.user.display_name)}</div><div class="profile-role">${state.user.role === 'admin' ? 'Administrator' : 'Customer'}</div></div>
          <button type="button" class="signout-button" data-action="logout" aria-label="Sign out">Exit</button>
        </div>
      </div>
    </aside>
    <section class="main-area">
      <header class="topbar">
        <div class="topbar-tools">
          <button class="mobile-menu" type="button" data-action="toggle-menu" aria-label="Open navigation">☰</button>
          <div><div class="topbar-context">NORTHSTAR · FIELD OPERATIONS</div><div class="topbar-title">${state.user.role === 'admin' ? 'Operations console' : 'Customer workspace'}</div></div>
        </div>
        <div class="topbar-actions">${themeToggleMarkup()}<div class="system-status"><span class="status-light"></span> Secure session <span aria-hidden="true">·</span> <time id="live-clock" aria-label="Current local time"></time></div></div>
      </header>
      <div id="page-content" class="page-content" aria-live="polite"></div>
    </section>
  </div>`;
  void playElementAnimation(root.querySelector('.workspace'), 'is-entering', 'workspace-sweep', 600);
  startClock();
}

function emptyState(title, message, action = '') {
  return `<div class="empty-state"><div class="empty-mark" aria-hidden="true"><span>N</span></div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p>${action ? `<div class="empty-action">${action}</div>` : ''}</div>`;
}

function pageHeading(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${escapeHtml(eyebrow)}</div><h1>${escapeHtml(title)}</h1><p class="page-description">${escapeHtml(description)}</p></div>${actions ? `<div class="heading-actions">${actions}</div>` : ''}</div>`;
}

function metric(label, value, note, accent = '') {
  return `<div class="metric-card"><div class="metric-label">${escapeHtml(label)}</div><div class="metric-value ${accent}">${escapeHtml(value)}</div><div class="metric-note">${escapeHtml(note)}</div></div>`;
}

function statusPill(status) {
  const safe = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'].includes(String(status).toLowerCase())
    ? String(status).toLowerCase() : '';
  return `<span class="status-pill ${safe}">${escapeHtml(status || '—')}</span>`;
}

function currentTitle() {
  const current = navItems.find((item) => item.id === state.view);
  return current?.label || 'Overview';
}

async function renderDashboard() {
  const target = document.getElementById('page-content');
  if (state.user.role === 'admin') {
    const [orders, stock] = await Promise.all([api('orders'), api('inventory')]);
    const lowStock = stock.filter((item) => Number(item.quantity) <= Number(item.low_stock_threshold));
    const recent = orders.slice(0, 6);
    const activeOrders = orders.filter((order) => ['pending', 'processing', 'shipped'].includes(order.status));
    target.innerHTML = `${pageHeading('Operations overview', `Good ${new Date().getHours() < 12 ? 'morning' : 'day'}, ${state.user.display_name.split(' ')[0]}.`, 'Your order flow, fulfilment, and stock signals at a glance.', '<button class="button button-secondary" type="button" data-view="analytics">Sales analytics</button><button class="button button-primary" type="button" data-view="products">Manage catalogue <span aria-hidden="true">→</span></button>')}
      <section class="metric-grid" aria-label="Operations summary">
        ${metric('Orders received', orders.length, 'All customer orders')}
        ${metric('Active orders', activeOrders.length, 'Pending, preparing, or shipping')}
        ${metric('Pending orders', orders.filter((order) => order.status === 'pending').length, 'Awaiting processing')}
        ${metric('Low stock', lowStock.length, lowStock.length ? 'Replenishment may be needed' : 'Stock levels look healthy', lowStock.length ? 'stock-low' : '')}
      </section>
      ${lowStock.length ? `<div class="low-stock-strip"><div><strong>${lowStock.length} item${lowStock.length === 1 ? '' : 's'} need a stock check</strong><span>${lowStock.slice(0, 3).map((item) => escapeHtml(item.product_name)).join(' · ')}</span></div><button class="button button-gold button-small" type="button" data-view="inventory">Review inventory</button></div>` : ''}
      <article class="panel panel-spaced"><div class="panel-header"><div><h2 class="panel-title">Latest orders</h2><p class="panel-kicker">Recent customer activity</p></div><button class="button button-secondary button-small" type="button" data-view="orders">All orders</button></div>
        <div class="recent-list">${recent.length ? recent.map((order) => `<div class="recent-row"><div><div class="recent-customer">${escapeHtml(order.customer_name)}</div><div class="recent-reference">${escapeHtml(order.tracking_number)}</div></div>${statusPill(order.status)}<div class="recent-total">${escapeHtml(money(order.total))}</div></div>`).join('') : emptyState('No orders yet', 'New customer orders will appear here.')}</div></article>`;
    return;
  }

  const [orders, products] = await Promise.all([api('orders'), api('products')]);
  const totalSpent = orders.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + Number(order.total), 0);
  target.innerHTML = `${pageHeading('Customer home', `Welcome, ${state.user.display_name.split(' ')[0]}.`, 'Discover useful everyday tech and keep an eye on your recent orders.', '<button class="button button-primary" type="button" data-view="products">Explore products <span aria-hidden="true">→</span></button>')}
    <section class="metric-grid" aria-label="Your order summary">
      ${metric('Your orders', orders.length, 'Order history in this account')}
      ${metric('In progress', orders.filter((order) => ['pending', 'processing', 'shipped'].includes(order.status)).length, 'Pending, preparing, or on the way')}
      ${metric('Delivered', orders.filter((order) => order.status === 'delivered').length, 'Successfully completed')}
      ${metric('Order value', money(totalSpent), 'Excludes cancelled orders')}
    </section>
    <article class="panel"><div class="panel-header"><div><h2 class="panel-title">Your latest orders</h2><p class="panel-kicker">Tracking details are available for each order</p></div><button class="button button-secondary button-small" type="button" data-view="orders">Order history</button></div>
      <div class="recent-list">${orders.length ? orders.slice(0, 5).map((order) => `<div class="recent-row"><div><div class="recent-customer">${escapeHtml(order.items_summary || 'Tech accessories')}</div><div class="recent-reference">${escapeHtml(order.tracking_number)} · ${escapeHtml(dateLabel(order.created_at))}</div></div>${statusPill(order.status)}<div class="recent-total">${escapeHtml(money(order.total))}</div></div>`).join('') : emptyState('Your order history is clear', 'Browse the catalogue to place your first order.', '<button class="button button-primary button-small" type="button" data-view="products">Browse products</button>')}</div>
    </article>
    <div class="panel panel-spaced"><div class="panel-header"><div><h2 class="panel-title">Curated essentials</h2><p class="panel-kicker">A few useful picks from the catalogue</p></div><button class="button button-secondary button-small" type="button" data-view="products">View catalogue</button></div>
      <div class="panel-body"><div class="product-grid">${products.slice(0, 3).map((product) => productCard(product, true)).join('')}</div></div>
    </div>`;
  state.productCache = products;
}

function productCard(product, compact = false) {
  const glyphs = { Power: 'ϟ', Audio: '♫', Cables: '⌁', Adapters: '⊞', Cases: '◇' };
  const stock = Number(product.stock ?? 0);
  const threshold = Number(product.low_stock_threshold ?? 5);
  const outOfStock = stock <= 0;
  const lowStock = !outOfStock && stock <= threshold;
  return `<article class="product-card ${outOfStock ? 'is-out-of-stock' : ''}">
    <div class="product-art" aria-hidden="true"><span class="product-glyph">${escapeHtml(glyphs[product.category] || '◇')}</span></div>
    <div class="product-category">${escapeHtml(product.category)}</div>
    <h3 class="product-title">${escapeHtml(product.name)}</h3>
    <p class="product-description">${escapeHtml(product.description || 'Reliable everyday technology, selected for your setup.')}</p>
    <div class="product-stock ${lowStock || outOfStock ? 'stock-low' : 'stock-ok'}">${outOfStock ? 'Out of stock' : lowStock ? `Only ${escapeHtml(stock)} amount left!` : `${escapeHtml(stock)} in stock`}</div>
    <div class="product-bottom"><div><div class="product-price">${escapeHtml(money(product.price))}</div><div class="product-sku">${escapeHtml(product.sku)}</div></div>
      ${state.user.role === 'customer'
        ? `<button type="button" class="button ${compact ? 'button-secondary' : 'button-primary'} button-small" data-action="add-cart" data-id="${escapeHtml(product.id)}" ${outOfStock ? 'disabled' : ''}>${outOfStock ? 'Unavailable' : `Add to ${compact ? 'cart' : 'order'}`}</button>`
        : `<span class="field-hint">Stock managed in Inventory</span>`}
    </div>
  </article>`;
}

async function renderProducts() {
  const isAdmin = state.user.role === 'admin';
  const target = document.getElementById('page-content');
  const searchSequence = state.searchSequence;
  const actions = isAdmin
    ? '<button class="button button-primary" type="button" data-action="create" data-resource="products">＋ Add product</button>'
    : `<button class="button button-primary" type="button" data-action="checkout" ${state.cart.size ? '' : 'disabled'}>Review cart <span class="cart-count">${cartCount()}</span></button>`;
  const [products, inventory] = await Promise.all([
    api(`products?q=${encodeURIComponent(searchValue())}`),
    isAdmin ? api('inventory') : Promise.resolve([])
  ]);
  if (searchSequence !== state.searchSequence || state.view !== 'products') return;
  state.productCache = products;
  const stockByProduct = new Map(inventory.map((item) => [item.product_id, {
    quantity: item.quantity,
    threshold: item.low_stock_threshold
  }]));
  const heading = pageHeading('FR1 · Product management', isAdmin ? 'Products' : 'The catalogue', isAdmin
    ? 'Create, update, search, or retire the products offered in your store.'
    : 'Browse the current selection and add your picks to a secure order.', actions);
  const resultMarkup = products.length
    ? isAdmin
      ? renderTable('products', products, resourceMeta.products.columns, stockByProduct)
      : `<div class="product-grid">${products.map((product) => productCard(product)).join('')}</div>`
    : emptyState(isAdmin ? 'No products found' : 'No products match', 'Try a different product name or category.');
  const resultCount = `${products.length} ${isAdmin ? 'records' : 'items'}`;
  if (updateSearchResults(target, resultMarkup, resultCount)) return;
  if (!isAdmin) {
    target.innerHTML = `${heading}<div class="toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input id="search-input" type="search" value="${escapeHtml(searchValue())}" placeholder="Search products, SKUs, or categories" aria-label="Search products"></label><span id="search-result-count" class="result-count">${resultCount}</span></div>
      <div id="search-results">${resultMarkup}</div>`;
    return;
  }
  target.innerHTML = `${heading}<div class="toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input id="search-input" type="search" value="${escapeHtml(searchValue())}" placeholder="Search name, SKU, or category" aria-label="Search products"></label><span id="search-result-count" class="result-count">${resultCount}</span></div>
    <div id="search-results">${resultMarkup}</div>`;
}

function updateSearchResults(target, markup, count) {
  const results = target.querySelector('#search-results');
  const resultCount = target.querySelector('#search-result-count');
  if (!state.searching || !results || !resultCount) return false;
  results.innerHTML = markup;
  resultCount.textContent = count;
  return true;
}

let searchText = '';
function searchValue() {
  return searchText;
}

function cartCount() {
  return [...state.cart.values()].reduce((total, quantity) => total + quantity, 0);
}

function renderTable(resource, rows, columns, stockByProduct = new Map()) {
  const isAdmin = state.user.role === 'admin';
  const tableRows = rows.map((row) => {
    const cells = columns.map((column) => {
      let raw = row[column.key];
      let productStock = null;
      if (resource === 'products' && column.key === 'stock') {
        productStock = stockByProduct.get(row.id) || { quantity: 0, threshold: 5 };
        raw = productStock.quantity;
      }
      if (column.format === 'money') raw = money(raw);
      if (column.format === 'date') raw = dateLabel(raw);
      if (column.format === 'role') raw = raw === 'admin' ? 'Administrator' : 'Customer';
      if (column.format === 'stock') {
        const low = resource === 'inventory'
          ? Number(row.quantity) <= Number(row.low_stock_threshold)
          : Number(raw) <= Number(productStock?.threshold ?? 5);
        return `<td><span class="${low ? 'stock-low' : 'stock-ok'}">${escapeHtml(raw)}</span>${low ? ' <span class="field-hint">· low</span>' : ''}</td>`;
      }
      if (column.format === 'active') raw = row.active ? 'Active' : 'Hidden';
      if (column.format === 'discount') raw = row.discount_type === 'percent' ? `${row.discount_value}% off` : `${money(row.discount_value)} off`;
      if (column.key === 'status') return `<td>${statusPill(raw)}</td>`;
      if (column.key === 'active') return `<td><span class="status-pill ${row.active ? 'delivered' : 'cancelled'}">${escapeHtml(raw)}</span></td>`;
      if (column.key === 'code' || column.key === 'sku' || column.key === 'tracking_number') {
        return `<td><span class="primary-cell">${escapeHtml(raw || '—')}</span></td>`;
      }
      if (column.secondary) {
        const secondary = column.secondary === 'usage_limit'
          ? (row.usage_limit == null ? 'Unlimited uses' : `Limit ${row.usage_limit}`)
          : row[column.secondary];
        const primary = raw || column.fallback || '—';
        return `<td><div class="primary-cell">${escapeHtml(column.format === 'discount' ? primary : primary)}</div><div class="secondary-cell">${escapeHtml(secondary || (column.key === 'name' ? '' : column.fallback || ''))}</div></td>`;
      }
      return `<td>${escapeHtml(raw || column.fallback || '—')}</td>`;
    }).join('');
    const userResource = ['admins', 'customers'].includes(resource);
    const actions = isAdmin
      ? `<td><div class="table-actions">${resource !== 'account-records' ? `<button class="button button-secondary button-small" type="button" data-action="edit" data-resource="${resource}" data-id="${escapeHtml(row.id)}">Edit</button>` : ''}${!userResource ? `<button class="button button-danger button-small" type="button" data-action="delete" data-resource="${resource}" data-id="${escapeHtml(row.id)}">Delete</button>` : ''}</div></td>`
      : '';
    return `<tr>${cells}${actions}</tr>`;
  }).join('');
  return `<div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr>${columns.map((column) => `<th scope="col">${escapeHtml(column.label)}</th>`).join('')}${isAdmin ? '<th scope="col" class="actions-heading">Actions</th>' : ''}</tr></thead><tbody>${tableRows}</tbody></table></div></div>`;
}

async function renderResource(resource) {
  const meta = resourceMeta[resource];
  const target = document.getElementById('page-content');
  const searchSequence = state.searchSequence;
  if (!meta) return renderNotFound();
  const headingActions = meta.canCreate === false ? '' : `<button class="button button-primary" type="button" data-action="create" data-resource="${resource}">＋ Add ${escapeHtml(meta.singular)}</button>`;
  const rows = await api(`${resource}?q=${encodeURIComponent(searchValue())}`);
  if (resource === 'inventory') state.productCache = await api('products');
  if (resource === 'inventory') state.supplierCache = await api('suppliers');
  if (searchSequence !== state.searchSequence || state.view !== resource) return;
  if (resource === 'customers') state.customerCache = rows;
  const resultMarkup = rows.length ? renderTable(resource, rows, meta.columns) : emptyState(`No ${meta.singular} records`, meta.canCreate === false ? 'No account creation records match your search.' : `Create a ${meta.singular} or adjust your search.`, meta.canCreate === false ? '' : `<button class="button button-primary button-small" type="button" data-action="create" data-resource="${resource}">Add ${escapeHtml(meta.singular)}</button>`);
  const resultCount = `${rows.length} records`;
  if (updateSearchResults(target, resultMarkup, resultCount)) return;
  target.innerHTML = `${pageHeading(meta.eyebrow, meta.title, meta.description, headingActions)}
    <div class="toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input id="search-input" type="search" value="${escapeHtml(searchValue())}" placeholder="Search ${escapeHtml(meta.title.toLowerCase())}" aria-label="Search ${escapeHtml(meta.title.toLowerCase())}"></label><span id="search-result-count" class="result-count">${resultCount}</span></div>
    <div id="search-results">${resultMarkup}</div>`;
}

async function renderOrders() {
  const target = document.getElementById('page-content');
  const searchSequence = state.searchSequence;
  const isAdmin = state.user.role === 'admin';
  const rows = await api(`orders?q=${encodeURIComponent(searchValue())}`);
  if (searchSequence !== state.searchSequence || state.view !== 'orders') return;
  const heading = pageHeading(isAdmin ? 'FR3 · Fulfilment' : 'Your purchases', 'Orders', isAdmin
    ? 'Review incoming orders, update fulfilment status, and keep the order trail current.'
    : 'Review your purchases, follow the delivery journey, or cancel an order while it is pending.',
  isAdmin ? '<button class="button button-primary" type="button" data-action="create-order">＋ Create order</button>' : '');
  const columns = [
    { key: 'tracking_number', label: 'Tracking' },
    ...(isAdmin ? [{ key: 'customer_name', label: 'Customer', secondary: 'customer_username' }] : []),
    { key: 'items_summary', label: 'Order items' },
    { key: 'total', label: 'Total', format: 'money' },
    { key: 'status', label: 'Status' },
    { key: 'created_at', label: 'Placed', format: 'date' }
  ];
  const table = rows.length ? `<div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr>${columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('')}<th class="actions-heading">Actions</th></tr></thead><tbody>
      ${rows.map((order) => `<tr><td><span class="primary-cell">${escapeHtml(order.tracking_number)}</span></td>${isAdmin ? `<td><div class="primary-cell">${escapeHtml(order.customer_name)}</div><div class="secondary-cell">${escapeHtml(order.customer_username)}</div></td>` : ''}<td>${escapeHtml(order.items_summary || 'Tech accessories')}</td><td class="primary-cell">${escapeHtml(money(order.total))}</td><td>${statusPill(order.status)}</td><td>${escapeHtml(dateLabel(order.created_at))}</td><td><div class="table-actions"><button class="button button-secondary button-small" type="button" data-action="track" data-tracking="${escapeHtml(order.tracking_number)}">Details</button>${isAdmin && !['delivered', 'cancelled'].includes(order.status) ? `<button class="button button-secondary button-small" type="button" data-action="edit-status" data-id="${escapeHtml(order.id)}" data-status="${escapeHtml(order.status)}">Update</button>` : ''}${!isAdmin && order.status === 'pending' ? `<button class="button button-danger button-small" type="button" data-action="cancel-order" data-id="${escapeHtml(order.id)}">Cancel</button>` : ''}${isAdmin ? `<button class="button button-danger button-small" type="button" data-action="delete-order" data-id="${escapeHtml(order.id)}">Delete</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div></div>` : emptyState('No orders found', isAdmin ? 'Customer orders will appear here as soon as they are placed.' : 'Your placed orders will be listed here.');
  const resultCount = `${rows.length} orders`;
  if (updateSearchResults(target, table, resultCount)) return;
  target.innerHTML = `${heading}<div class="toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input id="search-input" type="search" value="${escapeHtml(searchValue())}" placeholder="Search by tracking number${isAdmin ? ', customer, or status' : ''}" aria-label="Search orders"></label><span id="search-result-count" class="result-count">${resultCount}</span></div><div id="search-results">${table}</div>`;
}

async function renderTracking(initialNumber = '') {
  const target = document.getElementById('page-content');
  const isAdmin = state.user.role === 'admin';
  target.innerHTML = `${pageHeading('FR7 · Live fulfilment', 'Order tracking', isAdmin
    ? 'Look up an order by tracking reference and review its status history.'
    : 'Follow your order from confirmation to delivery using its tracking reference.', '')}
    <form class="tracking-search" data-form="tracking"><input name="tracking_number" maxlength="32" value="${escapeHtml(initialNumber)}" placeholder="Enter tracking reference (e.g. TA-…)" aria-label="Tracking reference" required><button class="button button-primary" type="submit">Track order</button></form>
    <div id="tracking-result">${initialNumber ? '<div class="panel panel-body tracking-result-initial"><div class="skeleton"></div></div>' : ''}</div>`;
  if (initialNumber) {
    try {
      const order = await api(`tracking/${encodeURIComponent(initialNumber)}`);
      document.getElementById('tracking-result').innerHTML = trackingCard(order);
    } catch (error) {
      document.getElementById('tracking-result').innerHTML = `<div class="notice error tracking-error">${escapeHtml(error.message)}</div>`;
    }
  }
}

function trackingCard(order) {
  const events = order.events || [];
  return `<article class="panel tracking-card">
    <div class="tracking-header"><div><div class="tracking-code">Tracking reference · ${escapeHtml(order.tracking_number)}</div><div class="tracking-status">${statusPill(order.status)}</div></div><span class="field-hint">Last updated ${escapeHtml(dateLabel(order.updated_at, true))}</span></div>
    <div class="tracking-timeline">${events.map((event) => `<div class="timeline-item"><span class="timeline-dot" aria-hidden="true"></span><div class="timeline-copy"><strong>${escapeHtml(event.status)}</strong><p>${escapeHtml(event.message)}</p></div><span class="timeline-date">${escapeHtml(dateLabel(event.created_at, true))}</span></div>`).join('')}</div>
    <div class="tracking-summary"><div><div class="summary-label">Customer</div><div class="summary-value">${escapeHtml(order.customer_name)}</div></div><div><div class="summary-label">Order total</div><div class="summary-value">${escapeHtml(money(order.total))}</div></div><div><div class="summary-label">Shipping destination</div><div class="summary-value">${escapeHtml(order.shipping_address)}</div></div></div>
    <div class="panel-body"><div class="eyebrow tracking-items-eyebrow">Items</div><div class="field-hint">${(order.items || []).map((item) => `${escapeHtml(item.quantity)} × ${escapeHtml(item.product_name)} · ${escapeHtml(money(item.unit_price))}`).join('<br>')}</div></div>
  </article>`;
}

async function renderAnalytics() {
  const target = document.getElementById('page-content');
  const stats = await api('analytics');
  const maxSales = Math.max(1, ...(stats.monthly || []).map((row) => Number(row.sales) || 0));
  const chart = (stats.monthly || []).map((item) => {
    return `<div class="chart-column"><div class="chart-bar-wrap"><div class="chart-bar ${barHeightClass(item.sales, maxSales)}" title="${escapeHtml(money(item.sales))}"></div></div><div class="chart-label">${escapeHtml(item.month)}</div></div>`;
  }).join('');
  target.innerHTML = `${pageHeading('FR9 · Business intelligence', 'Sales analytics', 'A practical snapshot of demand, sales value, popular products, and fulfilment.', '<button class="button button-secondary" type="button" data-action="refresh">Refresh data</button>')}
    <section class="metric-grid">
      ${metric('Gross sales', money(stats.gross_sales), 'Excludes cancelled orders')}
      ${metric('Orders placed', stats.total_orders, 'All order statuses')}
      ${metric('Successfully delivered', stats.delivered_orders, 'Completed order count')}
      ${metric('Low-stock products', stats.low_stock, 'At or below reorder point')}
    </section>
    <section class="dashboard-grid">
      <article class="panel"><div class="panel-header"><div><h2 class="panel-title">Sales by month</h2><p class="panel-kicker">Order totals · MYR</p></div><span class="eyebrow">Recent period</span></div><div class="panel-body"><div class="chart">${chart || '<span class="field-hint">Sales data appears after the first order.</span>'}</div></div></article>
      <article class="panel"><div class="panel-header"><div><h2 class="panel-title">Best sellers</h2><p class="panel-kicker">Product units sold</p></div></div><div class="panel-body"><div class="product-rank-list">${(stats.top_products || []).length ? stats.top_products.map((item, index) => `<div class="rank-row"><div class="rank-number">0${index + 1}</div><div><div class="rank-name">${escapeHtml(item.product_name)}</div><div class="rank-units">${escapeHtml(money(item.sales))} revenue</div></div><div class="rank-units">${escapeHtml(item.units)} units</div></div>`).join('') : '<span class="field-hint">No sales recorded yet.</span>'}</div></div></article>
    </section>
    <article class="panel panel-spaced"><div class="panel-header"><div><h2 class="panel-title">Recent activity</h2><p class="panel-kicker">Latest orders across the store</p></div></div><div class="recent-list">${(stats.recent_orders || []).length ? stats.recent_orders.map((order) => `<div class="recent-row"><div><div class="recent-customer">${escapeHtml(order.customer_name)}</div><div class="recent-reference">${escapeHtml(order.tracking_number)} · ${escapeHtml(dateLabel(order.created_at))}</div></div>${statusPill(order.status)}<div class="recent-total">${escapeHtml(money(order.total))}</div></div>`).join('') : emptyState('No sales activity', 'Orders will populate this dashboard.')}</div></article>`;
}

function renderAccount() {
  const target = document.getElementById('page-content');
  target.innerHTML = `${pageHeading('Profile · Security', 'Account settings', 'Update your profile and secure your sign-in details.')}
    <section class="account-grid">
      <article class="panel account-panel">
        <div class="panel-header"><div><h2 class="panel-title">Profile</h2><p class="panel-kicker">Your account identity</p></div></div>
        <div class="panel-body">
          <form class="form-stack" data-form="account-profile">
            <div class="field"><label for="profile-display-name">Display name</label><input id="profile-display-name" name="display_name" maxlength="100" value="${escapeHtml(state.user.display_name)}" required></div>
            <div class="field"><label>Email address</label><input type="email" value="${escapeHtml(state.user.email || '')}" disabled><span class="field-hint">Email changes are not available here because it is used for account verification.</span></div>
            <div class="field"><label>Username</label><input value="${escapeHtml(state.user.username)}" disabled></div>
            <button class="button button-primary" type="submit">Save display name</button>
          </form>
        </div>
      </article>
      <article class="panel account-panel">
        <div class="panel-header"><div><h2 class="panel-title">Change password</h2><p class="panel-kicker">Confirm your current password first</p></div></div>
        <div class="panel-body">
          <form class="form-stack" data-form="account-password">
            <div class="field"><label for="current-password">Current password</label>${passwordInputMarkup('current-password', 'current_password', 'current-password', 'required')}</div>
            <div class="field"><label for="new-password">New password</label>${passwordInputMarkup('new-password', 'new_password', 'new-password', 'minlength="8" required')}</div>
            <div class="field"><label for="confirm-password">Confirm new password</label>${passwordInputMarkup('confirm-password', 'confirm_password', 'new-password', 'minlength="8" required')}</div>
            <p class="password-hint">At least 8 characters with a lowercase letter, uppercase letter, number, and special character.</p>
            <button class="button button-primary" type="submit">Update password</button>
          </form>
        </div>
      </article>
      <article class="panel account-panel account-danger">
        <div class="panel-header"><div><h2 class="panel-title">Delete account</h2><p class="panel-kicker">Permanent account removal</p></div></div>
        <div class="panel-body">
          <p class="confirm-copy">We will email a one-time code to <strong>${escapeHtml(state.user.email || 'no email address on file')}</strong>. Your personal sign-in details will be removed; order records are retained with an anonymized account label.</p>
          ${state.deletionCodeRequested ? `<form class="form-stack" data-form="account-delete">
            <div class="field"><label for="deletion-code">Email verification code</label><input id="deletion-code" name="code" minlength="6" maxlength="6" autocomplete="one-time-code" required></div>
            <div class="field"><label for="deletion-confirmation">Type DELETE to confirm</label><input id="deletion-confirmation" name="confirmation" autocomplete="off" required></div>
            <button class="button button-danger" type="submit">Permanently delete my account</button>
            <p id="deletion-progress" class="deletion-status" role="status" aria-live="polite" hidden></p>
            <button class="text-button" type="button" data-action="request-deletion-code">Resend verification code</button>
            <p id="deletion-code-status" class="deletion-status" role="status" aria-live="polite"></p>
          </form>` : `<button class="button button-danger" type="button" data-action="request-deletion-code" ${state.user.email ? '' : 'disabled'}>Email me a deletion code</button>
            <p id="deletion-code-status" class="deletion-status" role="status" aria-live="polite"></p>`}
          ${!state.user.email ? '<p class="field-hint">This account has no email address for verification. Contact an administrator.</p>' : ''}
        </div>
      </article>
    </section>`;
}

function renderNotFound() {
  document.getElementById('page-content').innerHTML = emptyState('This section is unavailable', 'Choose an available section from the navigation.');
}

async function loadView() {
  if (!state.user) return renderAuth();
  const nav = visibleNav();
  if (!nav.some((item) => item.id === state.view)) state.view = 'dashboard';
  renderShell();
  const target = document.getElementById('page-content');
  const searchSequence = state.searchSequence;
  const requestedView = state.view;
  if (!state.searching) target.innerHTML = `<div class="panel panel-body" aria-label="Loading ${escapeHtml(currentTitle())}"><div class="skeleton skeleton-short"></div><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-panel"></div></div>`;
  try {
    if (state.view === 'dashboard') return await renderDashboard();
    if (state.view === 'products') return await renderProducts();
    if (state.view === 'orders') return await renderOrders();
    if (state.view === 'tracking') return await renderTracking();
    if (state.view === 'analytics') return await renderAnalytics();
    if (state.view === 'account') return renderAccount();
    if (resourceMeta[state.view]) return await renderResource(state.view);
    renderNotFound();
  } catch (error) {
    if (searchSequence !== state.searchSequence || requestedView !== state.view) return;
    if (state.searching && target.querySelector('#search-results')) {
      target.querySelector('#search-results').innerHTML = `<div class="notice error" role="alert">${escapeHtml(error.message)}</div>`;
    } else {
      target.innerHTML = `<div class="notice error" role="alert">${escapeHtml(error.message)}</div><button class="button button-secondary" type="button" data-action="refresh">Try again</button>`;
    }
  } finally {
    if (state.searching && searchSequence === state.searchSequence && requestedView === state.view) {
      state.searching = false;
      const searchBox = target.querySelector('.search-box');
      searchBox?.classList.remove('is-searching');
      searchBox?.removeAttribute('aria-busy');
    }
  }
}

function fieldMarkup(field, value, mode) {
  const type = field.type || 'text';
  if ((field.createOnly && mode === 'edit') || (field.editOnly && mode === 'create')) return '';
  const id = `field-${field.key.replace(/[^a-z0-9]/gi, '-')}`;
  const fieldValue = type === 'date' && value ? String(value).slice(0, 10) : value;
  const escapedValue = fieldValue === undefined || fieldValue === null ? '' : fieldValue;
  const required = field.required && !(field.editOnly && mode === 'edit') ? 'required' : '';
  const full = field.full ? 'full' : '';
  const hint = field.hint ? `<span class="field-hint">${escapeHtml(field.hint)}</span>` : '';
  if (type === 'checkbox') {
    const checked = value === undefined ? field.defaultValue : Boolean(value);
    return `<div class="field ${full}"><label for="${id}">${escapeHtml(field.label)}</label><select id="${id}" name="${field.key}"><option value="1" ${checked ? 'selected' : ''}>Enabled</option><option value="0" ${!checked ? 'selected' : ''}>Disabled</option></select></div>`;
  }
  if (type === 'select') {
    const choices = field.options === 'products'
      ? state.productCache.map((product) => [product.id, `${product.name} · ${product.sku}`])
      : field.options === 'categories'
        ? state.categoryCache.map((category) => [category.name, category.name])
      : field.options === 'suppliers'
        ? [['', 'Unassigned'], ...state.supplierCache.map((supplier) => [supplier.id, supplier.name])]
        : field.choices || [];
    const placeholder = field.options === 'categories'
      ? '<option value="">Choose a category</option>'
      : field.optional ? '<option value="">Unassigned</option>' : '';
    return `<div class="field ${full}"><label for="${id}">${escapeHtml(field.label)}</label><select id="${id}" name="${field.key}" ${required}>${placeholder}${choices.map(([choice, label]) => `<option value="${escapeHtml(choice)}" ${String(escapedValue) === String(choice) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>${hint}</div>`;
  }
  if (type === 'textarea') return `<div class="field ${full}"><label for="${id}">${escapeHtml(field.label)}</label><textarea id="${id}" name="${field.key}" maxlength="${field.key === 'description' ? 2000 : 255}" ${required}>${escapeHtml(escapedValue)}</textarea>${hint}</div>`;
  if (type === 'password') {
    const attributes = `${field.maxLength ? `maxlength="${field.maxLength}"` : ''} ${required}`;
    return `<div class="field ${full}"><label for="${id}">${escapeHtml(field.label)}</label>${passwordInputMarkup(id, field.key, 'new-password', attributes)}${hint}</div>`;
  }
  return `<div class="field ${full}"><label for="${id}">${escapeHtml(field.label)}</label><input id="${id}" name="${field.key}" type="${type}" value="${escapeHtml(escapedValue)}" ${field.maxLength ? `maxlength="${field.maxLength}"` : ''} ${field.min ? `min="${field.min}"` : ''} ${field.step ? `step="${field.step}"` : ''} ${required}>${hint}</div>`;
}

async function openResourceModal(resource, id = '') {
  const meta = resourceMeta[resource];
  let record = {};
  if (id) record = await api(`${resource}/${encodeURIComponent(id)}`);
  if (resource === 'inventory') {
    [state.productCache, state.supplierCache] = await Promise.all([api('products'), api('suppliers')]);
  }
  if (resource === 'products') state.categoryCache = await api('categories');
  const mode = id ? 'edit' : 'create';
  const fields = meta.fields.map((field) => fieldMarkup(field, record[field.key], mode)).filter(Boolean).join('');
  showModal(`<div class="modal-header"><div><div class="eyebrow">${id ? 'Update record' : 'New record'}</div><h2>${id ? 'Edit' : 'Add'} ${escapeHtml(meta.singular)}</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>
    <div class="modal-body"><form data-form="resource" data-resource="${resource}" data-id="${escapeHtml(id)}"><div class="form-grid">${fields}</div><div class="modal-footer"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">${id ? 'Save changes' : 'Create'} ${escapeHtml(meta.singular)}</button></div></form></div>`);
}

function showModal(content) {
  closeModal();
  const wrapper = document.createElement('div');
  wrapper.className = 'modal-backdrop';
  wrapper.id = 'modal-backdrop';
  wrapper.innerHTML = `<section class="modal" role="dialog" aria-modal="true">${content}</section>`;
  document.body.append(wrapper);
  state.modal = wrapper;
  wrapper.querySelector('input,select,textarea,button')?.focus();
}

function closeModal() {
  document.getElementById('modal-backdrop')?.remove();
  state.modal = null;
}

async function openOrderModal(cartMode = false) {
  const [products, customers] = await Promise.all([api('products'), state.user.role === 'admin' ? api('customers') : Promise.resolve([])]);
  state.productCache = products;
  state.customerCache = customers;
  if (!cartMode && state.user.role === 'admin') state.cart.clear();
  const items = cartMode
    ? [...state.cart.entries()].map(([productId, quantity]) => ({ productId, quantity }))
    : [{ productId: '', quantity: 1 }];
  const customerField = state.user.role === 'admin'
    ? `<div class="field full"><label for="order-customer">Customer account</label><select id="order-customer" name="customer_id" required><option value="">Select a customer</option>${customers.map((customer) => `<option value="${escapeHtml(customer.id)}">${escapeHtml(customer.display_name)} · @${escapeHtml(customer.username)}</option>`).join('')}</select></div>`
    : '';
  const itemRows = items.map((item) => orderLineMarkup(products, item.productId, item.quantity)).join('');
  showModal(`<div class="modal-header"><div><div class="eyebrow">FR3 · Checkout</div><h2>${cartMode ? 'Review your order' : 'Create customer order'}</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>
    <div class="modal-body"><form data-form="order" data-cart="${cartMode ? 'yes' : 'no'}">
      <div class="form-grid">${customerField}
        <div class="field full"><label for="shipping-address">Shipping address</label><textarea id="shipping-address" name="shipping_address" maxlength="255" required placeholder="Street, city, postcode, and country"></textarea></div>
        <div class="field full"><label for="promo-code">Promo code <span class="field-hint">(optional)</span></label><input id="promo-code" name="promo_code" maxlength="32" autocomplete="off" placeholder="Enter an active code"></div>
        <div class="field full"><label>Items</label><div class="order-lines" id="order-lines">${itemRows}</div><button class="button button-secondary button-small add-line-button" type="button" data-action="add-order-line">＋ Add another item</button></div>
      </div>
      <div class="order-total-preview"><span>Estimated total <small class="order-total-note">Before promo discounts</small></span><strong id="order-total">Choose products</strong></div>
      <p class="order-total-footnote">The final amount is confirmed when you place the order; any valid promo discount is applied then.</p>
      <div class="modal-footer"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">Place order</button></div>
    </form></div>`);
  updateOrderEstimate();
}

function orderLineMarkup(products, productId = '', quantity = 1) {
  return `<div class="order-line">
    <div class="field"><label>Product</label><select class="order-product-select" required><option value="">Choose a product</option>${products.map((product) => `<option value="${escapeHtml(product.id)}" ${productId === product.id ? 'selected' : ''} ${Number(product.stock) <= 0 ? 'disabled' : ''}>${escapeHtml(product.name)} · ${escapeHtml(money(product.price))}${Number(product.stock) <= 0 ? ' · Out of stock' : ` · ${escapeHtml(product.stock)} in stock`}</option>`).join('')}</select></div>
    <div class="field"><label>Quantity</label><input class="order-quantity" type="number" min="1" max="100" step="1" value="${escapeHtml(quantity)}" required></div>
    <button class="order-line-remove" type="button" data-action="remove-order-line" aria-label="Remove item">×</button>
  </div>`;
}

function updateOrderEstimate() {
  const totalElement = document.getElementById('order-total');
  if (!totalElement) return;
  let totalCents = 0;
  let complete = true;
  document.querySelectorAll('.order-line').forEach((line) => {
    const productId = line.querySelector('.order-product-select').value;
    const quantity = Number(line.querySelector('.order-quantity').value);
    const product = state.productCache.find((item) => item.id === productId);
    if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      complete = false;
      return;
    }
    totalCents += Math.round(Number(product.price) * 100) * quantity;
  });
  totalElement.textContent = complete ? money(totalCents / 100) : 'Choose products';
}

async function openStatusModal(orderId, status) {
  const options = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
  showModal(`<div class="modal-header"><div><div class="eyebrow">Order fulfilment</div><h2>Update order status</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>
    <div class="modal-body"><form data-form="status" data-id="${escapeHtml(orderId)}"><div class="form-stack">
      <div class="field"><label for="new-order-status">New status</label><select id="new-order-status" name="status">${options.map((option) => `<option value="${option}" ${option === status ? 'selected' : ''}>${option[0].toUpperCase()}${option.slice(1)}</option>`).join('')}</select></div>
      <div class="field"><label for="order-note">Update note <span class="field-hint">(optional)</span></label><textarea id="order-note" name="message" maxlength="200" placeholder="A short note for the customer"></textarea></div>
      <div class="modal-footer"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">Save status</button></div>
    </div></form></div>`);
}

function confirmDelete(resource, id) {
  const meta = resourceMeta[resource];
  const accountRecord = resource === 'account-records';
  showModal(`<div class="modal-header"><div><div class="eyebrow">Confirm deletion</div><h2>Delete this ${escapeHtml(meta.singular)}?</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>
    <div class="modal-body"><p class="confirm-copy">${accountRecord ? 'Only this account creation history entry will be removed. The user account, sign-in access, and all other data will remain unchanged.' : 'This change cannot be undone. Records referenced by existing orders may be protected from deletion.'}</p><form data-form="delete" data-resource="${resource}" data-id="${escapeHtml(id)}"><div class="modal-footer"><button class="button button-secondary" type="button" data-action="close-modal">Keep record</button><button class="button button-danger" type="submit">Delete ${escapeHtml(meta.singular)}</button></div></form></div>`);
}

function confirmDeleteOrder(id) {
  showModal(`<div class="modal-header"><div><div class="eyebrow">Order management</div><h2>Delete this order?</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>
    <div class="modal-body"><p class="confirm-copy">The order and its timeline will be permanently removed. Reserved stock will be restored if the order is still active.</p><form data-form="delete-order" data-id="${escapeHtml(id)}"><div class="modal-footer"><button class="button button-secondary" type="button" data-action="close-modal">Keep order</button><button class="button button-danger" type="submit">Delete order</button></div></form></div>`);
}

async function handleClick(event) {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) {
    state.view = viewButton.dataset.view;
    searchText = '';
    window.clearTimeout(state.searchTimer);
    state.searching = false;
    state.searchSequence += 1;
    document.getElementById('sidebar')?.classList.remove('is-open');
    await loadView();
    return;
  }
  const authTab = event.target.closest('[data-auth-mode]');
  if (authTab) {
    state.authMode = authTab.dataset.authMode;
    state.authNoticeType = '';
    renderAuth();
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  try {
    if (action === 'toggle-menu') document.getElementById('sidebar')?.classList.toggle('is-open');
    if (action === 'toggle-theme') {
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      return;
    }
    if (action === 'forgot-password') {
      state.loginAttempted = true;
      try { localStorage.setItem('northstar-login-seen', 'true'); } catch {}
      state.authMode = 'forgot';
      state.authNoticeType = '';
      renderAuth();
    }
    if (action === 'resend-verification') {
      const originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = 'Sending...';
      try {
        const result = await api('auth/request-email-verification', {
          method: 'POST',
          body: state.pendingVerification
        });
        state.authNoticeType = 'success';
        renderAuth(result.message);
      } catch (error) {
        button.disabled = false;
        button.textContent = originalLabel;
        throw error;
      }
      return;
    }
    if (action === 'auth-recovery-back') {
      state.authMode = 'login';
      state.authNoticeType = '';
      renderAuth();
    }
    if (action === 'request-deletion-code') {
      const originalLabel = button.textContent;
      const status = document.getElementById('deletion-code-status');
      button.disabled = true;
      button.textContent = 'Sending verification code...';
      if (status) status.textContent = 'Please wait while we send your verification code to your email.';
      try {
        await api('auth/request-account-deletion-code', { method: 'POST', body: {} });
      } catch (error) {
        button.textContent = originalLabel;
        if (status) status.textContent = '';
        throw error;
      }
      state.deletionCodeRequested = true;
      renderAccount();
      showToast('A deletion verification code was sent to your email.');
      return;
    }
    if (action === 'close-modal') closeModal();
    if (action === 'create') await openResourceModal(button.dataset.resource);
    if (action === 'edit') await openResourceModal(button.dataset.resource, button.dataset.id);
    if (action === 'delete') confirmDelete(button.dataset.resource, button.dataset.id);
    if (action === 'create-order') await openOrderModal(false);
    if (action === 'checkout') await openOrderModal(true);
    if (action === 'edit-status') await openStatusModal(button.dataset.id, button.dataset.status);
    if (action === 'delete-order') confirmDeleteOrder(button.dataset.id);
    if (action === 'add-cart') {
      const id = button.dataset.id;
      state.cart.set(id, (state.cart.get(id) || 0) + 1);
      showToast('Added to your order cart.');
      if (state.view === 'products') await renderProducts();
      else if (state.view === 'dashboard') await renderDashboard();
    }
    if (action === 'remove-order-line') {
      if (document.querySelectorAll('.order-line').length > 1) {
        button.closest('.order-line').remove();
        updateOrderEstimate();
      }
    }
    if (action === 'add-order-line') {
      const products = state.productCache;
      document.getElementById('order-lines').insertAdjacentHTML('beforeend', orderLineMarkup(products));
      updateOrderEstimate();
    }
    if (action === 'track') {
      state.view = 'tracking';
      await loadView();
      await renderTracking(button.dataset.tracking);
    }
    if (action === 'cancel-order') {
      button.disabled = true;
      await api(`orders/${encodeURIComponent(button.dataset.id)}`, { method: 'PATCH', body: { status: 'cancelled' } });
      showToast('The pending order was cancelled.');
      await renderOrders();
    }
    if (action === 'logout') {
      button.disabled = true;
      button.textContent = 'Signing out...';
      await api('auth/logout', { method: 'POST', body: {} });
      await animateWorkspaceExit();
      state.user = null;
      state.csrfToken = '';
      state.cart.clear();
      state.authMode = 'login';
      renderAuth();
    }
    if (action === 'refresh') await loadView();
  } catch (error) {
    showToast(error.message, 'error');
    button.disabled = false;
    if (action === 'logout') button.textContent = 'Exit';
  }
}

async function handleSubmit(event) {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  const formData = new FormData(form);
  const values = Object.fromEntries(formData.entries());
  try {
    if (form.dataset.form === 'auth') {
      const mode = state.authMode;
      const endpoint = mode === 'login' ? 'auth/login' : 'auth/register';
      if (mode === 'login') {
        state.loginAttempted = true;
        try { localStorage.setItem('northstar-login-seen', 'true'); } catch {}
        if (submitButton) submitButton.textContent = 'Signing in...';
      }
      if (mode === 'register') {
        if (values.password !== values.confirm_password) {
          markInvalidField(form.elements.namedItem('confirm_password'));
          showToast('Passwords do not match.', 'error');
          form.elements.namedItem('confirm_password').focus();
          return;
        }
        values.role = values.role || state.authRole;
      }
      const result = await api(endpoint, { method: 'POST', body: values });
      if (mode === 'register') {
        state.pendingVerification = { username: values.username, email: values.email };
        state.authMode = 'verify-email';
        state.authNoticeType = 'success';
        renderAuth(result.message);
        return;
      }
      if (mode === 'login') await animateAuthExit();
      state.user = result.user;
      state.csrfToken = result.csrfToken;
      state.view = 'dashboard';
      state.authMode = 'login';
      state.authNoticeType = '';
      state.cart.clear();
      await loadView();
      showToast(`Welcome${state.user.display_name ? `, ${state.user.display_name}` : ''}.`);
      return;
    }
    if (form.dataset.form === 'auth-verify-email') {
      const result = await api('auth/verify-email', { method: 'POST', body: values });
      await animateAuthExit();
      state.user = result.user;
      state.csrfToken = result.csrfToken;
      state.view = 'dashboard';
      state.authMode = 'login';
      state.authNoticeType = '';
      state.cart.clear();
      await loadView();
      showToast(`Email verified. Welcome${state.user.display_name ? `, ${state.user.display_name}` : ''}.`);
      return;
    }
    if (form.dataset.form === 'auth-forgot') {
      state.recovery = { email: values.email };
      const result = await api('auth/request-password-reset', { method: 'POST', body: state.recovery });
      state.authMode = 'reset';
      state.authNoticeType = 'success';
      renderAuth(result.message);
      return;
    }
    if (form.dataset.form === 'auth-reset') {
      if (values.password !== values.confirm_password) {
        markInvalidField(form.elements.namedItem('confirm_password'));
        throw new Error('Passwords do not match.');
      }
      const result = await api('auth/reset-password', { method: 'POST', body: values });
      state.authMode = 'login';
      state.authNoticeType = 'success';
      renderAuth(result.message);
      return;
    }
    if (form.dataset.form === 'account-profile') {
      const result = await api('auth/profile', { method: 'PATCH', body: values });
      state.user = result.user;
      root.dataset.userRole = '';
      await loadView();
      showToast('Your display name was updated.');
      return;
    }
    if (form.dataset.form === 'account-password') {
      if (values.new_password !== values.confirm_password) {
        markInvalidField(form.elements.namedItem('confirm_password'));
        throw new Error('Passwords do not match.');
      }
      const result = await api('auth/change-password', { method: 'POST', body: values });
      state.user = result.user;
      state.csrfToken = result.csrfToken;
      root.dataset.userRole = '';
      await loadView();
      showToast('Your password was updated.');
      return;
    }
    if (form.dataset.form === 'account-delete') {
      const progress = document.getElementById('deletion-progress');
      if (progress) {
        progress.hidden = false;
        progress.textContent = 'Please wait while we verify your code and process the account deletion.';
      }
      if (submitButton) submitButton.textContent = 'Processing deletion...';
      await api('auth/delete-account', { method: 'POST', body: values });
      state.user = null;
      state.csrfToken = '';
      state.deletionCodeRequested = false;
      state.authMode = 'login';
      state.authNoticeType = 'success';
      renderAuth('Your account has been deleted.');
      return;
    }
    if (form.dataset.form === 'resource') {
      const resource = form.dataset.resource;
      const id = form.dataset.id;
      const body = {};
      for (const [key, value] of Object.entries(values)) {
        const input = form.elements.namedItem(key);
        if (input?.type === 'number' && value !== '') body[key] = Number(value);
        else if (input?.tagName === 'SELECT' && ['active'].includes(key)) body[key] = value === '1';
        else body[key] = value;
      }
      await api(id ? `${resource}/${encodeURIComponent(id)}` : resource, { method: id ? 'PUT' : 'POST', body });
      closeModal();
      showToast(`Successfully ${id ? 'updated' : 'created'} ${resourceMeta[resource].singular}.`);
      await loadView();
      return;
    }
    if (form.dataset.form === 'order') {
      const lines = [...form.querySelectorAll('.order-line')].map((line) => ({
        product_id: line.querySelector('.order-product-select').value,
        quantity: Number(line.querySelector('.order-quantity').value)
      }));
      const body = {
        items: lines,
        shipping_address: values.shipping_address,
        promo_code: values.promo_code || ''
      };
      if (values.customer_id) body.customer_id = values.customer_id;
      const order = await api('orders', { method: 'POST', body });
      closeModal();
      state.cart.clear();
      showToast(`Order placed. Total: ${money(order.total)}. Tracking reference: ${order.tracking_number}`);
      state.view = 'orders';
      await loadView();
      return;
    }
    if (form.dataset.form === 'status') {
      await api(`orders/${encodeURIComponent(form.dataset.id)}`, { method: 'PATCH', body: values });
      closeModal();
      showToast('Order status updated.');
      await loadView();
      return;
    }
    if (form.dataset.form === 'delete') {
      await api(`${form.dataset.resource}/${encodeURIComponent(form.dataset.id)}`, { method: 'DELETE', body: {} });
      closeModal();
      showToast(`${resourceMeta[form.dataset.resource].singular} deleted.`);
      await loadView();
      return;
    }
    if (form.dataset.form === 'delete-order') {
      await api(`orders/${encodeURIComponent(form.dataset.id)}`, { method: 'DELETE', body: {} });
      closeModal();
      showToast('Order deleted.');
      await loadView();
      return;
    }
    if (form.dataset.form === 'tracking') {
      const number = values.tracking_number.trim().toUpperCase();
      const order = await api(`tracking/${encodeURIComponent(number)}`);
      document.getElementById('tracking-result').innerHTML = trackingCard(order);
      return;
    }
  } catch (error) {
    if (form.dataset.form === 'account-delete') {
      const progress = document.getElementById('deletion-progress');
      if (progress) progress.textContent = 'We could not complete the deletion. Check your code and confirmation, then try again.';
      if (submitButton) submitButton.textContent = 'Permanently delete my account';
    }
    if (form.dataset.form === 'auth') {
      if (submitButton) submitButton.textContent = state.authMode === 'login' ? 'Sign in to workspace' : 'Create account';
      if (state.authMode === 'login') {
        state.loginAttempted = true;
        try { localStorage.setItem('northstar-login-seen', 'true'); } catch {}
        if (/verify your email/i.test(error.message)) {
          state.pendingVerification = { username: values.username, email: error.payload?.email || '' };
          state.authMode = 'verify-email';
          state.authNoticeType = 'error';
          renderAuth(error.message);
          return;
        }
        const heading = root.querySelector('.auth-card h1');
        if (heading) heading.textContent = 'Welcome back.';
      }
    }
    if (form.dataset.form === 'order' && /promo code|minimum spend/i.test(error.message)) {
      markInvalidField(form.elements.namedItem('promo_code'));
      form.elements.namedItem('promo_code')?.focus();
    }
    markInvalidFields(form, error.message);
    showToast(error.message, 'error');
  } finally {
    if (submitButton && submitButton.isConnected) submitButton.disabled = false;
  }
}

function markInvalidField(field) {
  if (!field || !('classList' in field)) return;
  field.classList.add('is-invalid');
  field.setAttribute('aria-invalid', 'true');
}

function markInvalidFields(form, message) {
  form.querySelectorAll(':invalid').forEach(markInvalidField);
  const normalizedMessage = message.toLowerCase();
  [...form.elements].forEach((field) => {
    const name = field.name?.replace(/_/g, ' ').toLowerCase();
    const label = field.labels?.[0]?.textContent.toLowerCase() || '';
    if ((name && name.length > 2 && normalizedMessage.includes(name)) ||
        (label && label.length > 2 && normalizedMessage.includes(label))) markInvalidField(field);
  });
  const fieldErrors = [
    [/start date/i, 'starts_at'],
    [/expiry date/i, 'expires_at'],
    [/discount/i, 'discount_value'],
    [/minimum spend/i, 'minimum_spend'],
    [/category/i, 'category']
  ];
  for (const [pattern, name] of fieldErrors) {
    if (pattern.test(message)) markInvalidField(form.elements.namedItem(name));
  }
  if (/type DELETE/i.test(message)) markInvalidField(form.elements.namedItem('confirmation'));
  const stockError = message.match(/not enough stock for (.+)\./i);
  if (stockError) {
    form.querySelectorAll('.order-product-select').forEach((select) => {
      if (select.selectedOptions[0]?.textContent.toLowerCase().includes(stockError[1].toLowerCase())) {
        markInvalidField(select);
      }
    });
  }
  if (/unique value/i.test(message)) {
    const uniqueField = form.dataset.resource === 'categories' ? 'name'
      : form.dataset.resource === 'products' ? 'sku'
        : form.dataset.resource === 'promos' ? 'code' : '';
    if (uniqueField) markInvalidField(form.elements.namedItem(uniqueField));
  }
}

function handleInput(event) {
  if (event.target.matches('.order-quantity')) {
    updateOrderEstimate();
    return;
  }
  if (event.target.id !== 'search-input') return;
  searchText = event.target.value;
  state.searching = true;
  state.searchSequence += 1;
  const searchSequence = state.searchSequence;
  const searchBox = event.target.closest('.search-box');
  searchBox?.classList.add('is-searching');
  searchBox?.setAttribute('aria-busy', 'true');
  window.clearTimeout(state.searchTimer);
  state.searchTimer = window.setTimeout(() => {
    if (searchSequence === state.searchSequence) void loadView();
  }, 250);
}

function handleChange(event) {
  if (event.target.id === 'auth-role') {
    state.authRole = event.target.value;
    renderAuth();
  }
  if (event.target.matches('.order-product-select')) updateOrderEstimate();
}

function revealPassword(button) {
  const input = document.getElementById(button.dataset.passwordTarget);
  if (!input) return;
  input.type = 'text';
  button.setAttribute('aria-pressed', 'true');
  button.setAttribute('aria-label', `Release to hide ${button.dataset.label}`);
}

function concealPassword(button) {
  const input = document.getElementById(button.dataset.passwordTarget);
  if (!input) return;
  input.type = 'password';
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', `Press and hold to show ${button.dataset.label}`);
}

document.addEventListener('pointerdown', (event) => {
  const button = event.target.closest('[data-password-target]');
  if (!button || event.button !== 0) return;
  event.preventDefault();
  button.setPointerCapture?.(event.pointerId);
  revealPassword(button);
});
document.addEventListener('pointerup', (event) => {
  const button = event.target.closest('[data-password-target]') ||
    document.querySelector('[data-password-target][aria-pressed="true"]');
  if (button) concealPassword(button);
});
document.addEventListener('pointercancel', (event) => {
  const button = event.target.closest('[data-password-target]') ||
    document.querySelector('[data-password-target][aria-pressed="true"]');
  if (button) concealPassword(button);
});
document.addEventListener('keydown', (event) => {
  const button = event.target.closest('[data-password-target]');
  if (button && [' ', 'Enter'].includes(event.key)) {
    event.preventDefault();
    revealPassword(button);
  }
  if (event.key === 'Escape') closeModal();
  if (event.key === 'Enter' && event.target.id === 'search-input') event.preventDefault();
});
document.addEventListener('keyup', (event) => {
  const button = event.target.closest('[data-password-target]');
  if (button && [' ', 'Enter'].includes(event.key)) concealPassword(button);
});
window.addEventListener('blur', () => {
  document.querySelectorAll('[data-password-target][aria-pressed="true"]').forEach(concealPassword);
});
document.addEventListener('click', (event) => {
  void withLoading(() => handleClick(event), loadingMessageFor(event.target, 'click'));
});
document.addEventListener('submit', (event) => {
  void withLoading(() => handleSubmit(event), loadingMessageFor(event.target, 'submit'));
});
document.addEventListener('input', handleInput);
document.addEventListener('input', (event) => {
  const field = event.target;
  if (field.classList.contains('is-invalid') && field.validity.valid) {
    field.classList.remove('is-invalid');
    field.removeAttribute('aria-invalid');
  }
});
document.addEventListener('invalid', (event) => markInvalidField(event.target), true);
document.addEventListener('change', handleChange);
document.addEventListener('click', (event) => {
  if (event.target.id === 'modal-backdrop') closeModal();
});

async function initialize() {
  try {
    const session = await api('session');
    state.user = session.user;
    state.csrfToken = session.csrfToken || '';
    if (state.user) await loadView();
    else renderAuth();
  } catch (error) {
    renderAuth(error.message);
  }
}

initialize();
