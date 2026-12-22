/* ============================================================
   تيتانيوم - قطع الغيار
   برنامج محل قطع غيار سيارات - يعمل بدون إنترنت (PWA)
   ============================================================ */
'use strict';
const APP_VERSION = '1.1.1';

/* ---------------- helpers ---------------- */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nowISO = () => new Date().toISOString();
const n2 = n => Math.round((Number(n) || 0) * 100) / 100;
const fmtN = n => n2(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const money = n => fmtN(n) + ' ج.م';
const pad2 = n => String(n).padStart(2, '0');
const fmtDate = iso => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); };
const fmtTime = iso => { const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const fmtDT = iso => fmtDate(iso) + ' · ' + fmtTime(iso);
const dayStart = (d) => { const x = new Date(d || Date.now()); x.setHours(0, 0, 0, 0); return x.toISOString(); };
const monthStart = (d) => { const x = new Date(d || Date.now()); x.setDate(1); x.setHours(0, 0, 0, 0); return x.toISOString(); };
const daysAgo = n => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString(); };
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const monthLabel = key => { const [y, m] = key.split('-'); return AR_MONTHS[Number(m) - 1] + ' ' + y; };
const digits = s => String(s || '').replace(/\D/g, '');

/* ---------------- storage ---------------- */
const DB_NAME = 'titanium-parts', STORE = 'kv', DB_KEY = 'state';
let _db = null;
function openIDB() {
  return new Promise(res => {
    try {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
async function dbGet() {
  if (!_db) _db = await openIDB();
  if (!_db) { try { const raw = localStorage.getItem(DB_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; } }
  return new Promise(res => {
    try {
      const q = _db.transaction(STORE, 'readonly').objectStore(STORE).get(DB_KEY);
      q.onsuccess = () => res(q.result || null);
      q.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
async function dbSet(val) {
  if (!_db) _db = await openIDB();
  if (!_db) { try { localStorage.setItem(DB_KEY, JSON.stringify(val)); return true; } catch (e) { toast('مساحة التخزين اتملت', 'bad'); return false; } }
  return new Promise(res => {
    try {
      const tx = _db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, DB_KEY);
      tx.oncomplete = () => res(true);
      tx.onerror = () => { toast('مشكلة في الحفظ', 'bad'); res(false); };
    } catch (e) { res(false); }
  });
}

/* ---------------- password hashing ---------------- */
const te = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode.apply(null, new Uint8Array(buf)));
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function weakHash(pw, salt) {
  let h = 2166136261; const s = salt + '::' + pw;
  for (let r = 0; r < 3000; r++) { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } h = (h ^ (h >>> 13)) >>> 0; }
  return 'w' + h.toString(16);
}
async function mkHash(pw, saltB64) {
  if (window.crypto && crypto.subtle) {
    const salt = saltB64 ? ub64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
    const k = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, k, 256);
    return { salt: b64(salt), hash: b64(bits), alg: 'pbkdf2' };
  }
  const salt = saltB64 || (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
  return { salt, hash: weakHash(pw, salt), alg: 'weak' };
}
async function checkPw(pw, user) {
  const r = await mkHash(pw, user.salt);
  return r.hash === user.hash;
}

/* ---------------- state ---------------- */
let state = null, curUser = null;
const SKEY = 'ti_session_v1';
const route = { name: 'home', id: null };
let lastRouteKey = '';

function emptyState(shopName) {
  return {
    v: 1, createdAt: nowISO(),
    shop: { name: shopName || 'تيتانيوم لقطع الغيار', phone: '', address: '', note: 'شكرًا لتعاملكم معنا' },
    users: [], items: [], suppliers: [], customers: [], sales: [], purchases: [], expenses: [], payments: [],
    counters: { sale: 1000, purchase: 500 },
    settings: { theme: 'light', lowStockOnly: false }
  };
}
function migrate(s) {
  ['items', 'suppliers', 'customers', 'sales', 'purchases', 'expenses', 'payments', 'users'].forEach(k => { if (!Array.isArray(s[k])) s[k] = []; });
  if (!s.counters) s.counters = { sale: 1000, purchase: 500 };
  if (!s.shop) s.shop = { name: 'تيتانيوم لقطع الغيار' };
  if (!s.settings) s.settings = { theme: 'light' };
  s.items.forEach(i => { if (i.qty == null) i.qty = 0; if (!Array.isArray(i.compat)) i.compat = []; });
  s.sales.forEach(sl => { sl.lines.forEach(l => { if (l.returned == null) l.returned = 0; }); if (sl.discount == null) sl.discount = 0; });
  return s;
}
let _sv = null;
function save() { clearTimeout(_sv); _sv = setTimeout(saveNow, 180); }
function saveNow() {
  clearTimeout(_sv);
  if (!state) return;
  state.meta = Object.assign({}, state.meta, { updatedAt: nowISO(), dirty: true });
  dbSet(state);
}

/* ---------------- permissions ---------------- */
const isOwner = () => !!curUser && curUser.role === 'owner';
const OWNER_ONLY = ['purchases', 'purchaseNew', 'purchase', 'suppliers', 'supplier', 'expenses', 'accounts', 'reports', 'settings', 'itemNew', 'itemEdit', 'users'];
function allowed(name) { return isOwner() || !OWNER_ONLY.includes(name); }

/* ---------------- money math ---------------- */
const itemById = id => state.items.find(i => i.id === id);
const supplierById = id => state.suppliers.find(s => s.id === id);
const customerById = id => state.customers.find(c => c.id === id);
const lineNet = l => n2((Number(l.price) || 0) * ((Number(l.qty) || 0) - (Number(l.returned) || 0)));
const lineCost = l => n2((Number(l.cost) || 0) * ((Number(l.qty) || 0) - (Number(l.returned) || 0)));
const saleTotal = s => n2(s.lines.reduce((a, l) => a + lineNet(l), 0) - (Number(s.discount) || 0));
const saleCost = s => n2(s.lines.reduce((a, l) => a + lineCost(l), 0));
const saleProfit = s => n2(saleTotal(s) - saleCost(s));
const saleOwed = s => n2(saleTotal(s) - (Number(s.paid) || 0));
const customerSales = id => state.sales.filter(s => s.customerId === id);
const customerBalance = id => n2(customerSales(id).reduce((a, s) => a + saleOwed(s), 0) - state.payments.filter(p => p.party === 'customer' && p.partyId === id).reduce((a, p) => a + Number(p.amount || 0), 0));
const supplierPurchases = id => state.purchases.filter(p => p.supplierId === id);
const supplierBalance = id => n2(supplierPurchases(id).reduce((a, p) => a + (Number(p.total) || 0), 0) - state.payments.filter(p => p.party === 'supplier' && p.partyId === id).reduce((a, p) => a + Number(p.amount || 0), 0));
const totalReceivables = () => n2(state.customers.reduce((a, c) => a + Math.max(0, customerBalance(c.id)), 0));
const totalPayables = () => n2(state.suppliers.reduce((a, s) => a + Math.max(0, supplierBalance(s.id)), 0));
const stockValue = () => n2(state.items.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.cost) || 0), 0));
function profitBetween(from, to) {
  const sales = state.sales.filter(s => s.at >= from && s.at < to);
  const rev = n2(sales.reduce((a, s) => a + saleTotal(s), 0));
  const cogs = n2(sales.reduce((a, s) => a + saleCost(s), 0));
  const exp = n2(state.expenses.filter(e => e.at >= from && e.at < to).reduce((a, e) => a + Number(e.amount || 0), 0));
  return { rev, cogs, exp, profit: n2(rev - cogs - exp), count: sales.length };
}
const itemLabel = i => (i ? i.nameAr : 'صنف محذوف');

/* ---------------- session ---------------- */
function loadSession() {
  try { const raw = localStorage.getItem(SKEY) || sessionStorage.getItem(SKEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function saveSession(s) {
  try {
    localStorage.removeItem(SKEY); sessionStorage.removeItem(SKEY);
    if (!s) return;
    (s.remember ? localStorage : sessionStorage).setItem(SKEY, JSON.stringify(s));
  } catch (e) {}
}

/* ---------------- icons ---------------- */
const S = (p, extra = '') => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' + extra + '>' + p + '</svg>';
const IC = {
  home: S('<path d="M3 10.6 12 3l9 7.6"/><path d="M5 9.6V21h14V9.6"/>'),
  box: S('<path d="M21 8.2 12 3.2 3 8.2v7.6l9 5 9-5z"/><path d="M3 8.2l9 5 9-5"/><path d="M12 13.2V21"/>'),
  cart: S('<circle cx="9.5" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3.5h3l2.4 11.5h11L21 7.5H6"/>'),
  users: S('<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.6-3.4 3.3-5.4 6.5-5.4S15 16.6 15.6 20"/><path d="M17 5.2a3 3 0 0 1 0 5.6"/><path d="M18.5 14.6c2 .7 3.2 2.5 3.5 5.4"/>'),
  wallet: S('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10.5h18"/><circle cx="17" cy="15" r="1.2" fill="currentColor" stroke="none"/>'),
  more: S('<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>'),
  chart: S('<path d="M4 20V11M10 20V4M16 20v-6M22 20H2"/>'),
  gear: S('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7.1 19l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 13H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.2 6.1l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9.9 2.1V2a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  car: S('<path d="M4 16.5h16M3.5 16.5v-4l2-5h13l2 5v4"/><circle cx="7.5" cy="16.5" r="1.7"/><circle cx="16.5" cy="16.5" r="1.7"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  search: S('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  back: S('<path d="M9 6l6 6-6 6"/>'),
  print: S('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="7" rx="2"/><path d="M6 14h12v7H6z"/>'),
  wa: S('<path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3.5 20.5l1.4-4.3A8.5 8.5 0 1 1 20.5 11.6z"/><path d="M8.6 8.6c.3 2.9 2.2 4.8 5.1 5.2"/>'),
  trash: S('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  edit: S('<path d="M4 20h4L20 8l-4-4L4 16z"/>'),
  back2: S('<path d="M15 6l-6 6 6 6"/>'),
  check: S('<path d="M4 12.5 9.5 18 20 6"/>'),
  x: S('<path d="M6 6l12 12M18 6 6 18"/>'),
  down: S('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
  up: S('<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>'),
  user: S('<circle cx="12" cy="8" r="4"/><path d="M4 21c.7-4 4-6.2 8-6.2S19.3 17 20 21"/>'),
  truck: S('<path d="M2 6h11v10H2z"/><path d="M13 9h4l3 3v4h-7"/><circle cx="6" cy="18.5" r="1.6"/><circle cx="17" cy="18.5" r="1.6"/>'),
  receipt: S('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  alert: S('<path d="M12 3 2.5 20h19z"/><path d="M12 9v5M12 17.2v.1"/>'),
  bolt: S('<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>')
};
const svg = k => IC[k] || '';

/* ---------------- ui atoms ---------------- */
function toast(msg, type) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.className = 'toast show ' + (type || '');
  clearTimeout(t._h); t._h = setTimeout(() => { t.className = 'toast'; }, 2300);
}
function sheet(opts) {
  const root = $('#modalRoot');
  root.innerHTML = '<div class="sheet-wrap" data-act="closeSheet"><div class="sheet" data-act="noop">' +
    '<div class="sheet-head"><div class="sheet-title">' + esc(opts.title || '') + '</div><button class="iconbtn dark" data-act="closeSheet">' + IC.x + '</button></div>' +
    '<div class="sheet-body">' + (opts.body || '') + '</div>' +
    (opts.footer ? '<div class="sheet-foot">' + opts.footer + '</div>' : '') +
    '</div></div>';
  root.classList.add('open');
  if (opts.onOpen) opts.onOpen(root);
  const first = root.querySelector('input,select,textarea');
  if (first && opts.focus !== false) setTimeout(() => { try { first.focus(); } catch (e) {} }, 60);
}
function closeSheet() { const r = $('#modalRoot'); r.classList.remove('open'); r.innerHTML = ''; }
function confirmBox(msg, onYes, yesLabel) {
  sheet({
    title: 'تأكيد',
    body: '<p style="font-size:15px;line-height:1.7">' + esc(msg) + '</p>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-danger" id="confirmYes">' + esc(yesLabel || 'تأكيد') + '</button>',
    onOpen: () => { $('#confirmYes').onclick = () => { closeSheet(); onYes(); }; }
  });
}
function back() { if (history.length > 1) history.back(); else go('home'); }
function go(path) { location.hash = '#/' + path; }

/* ---------------- shell ---------------- */
function navKey(name) {
  if (['item', 'itemNew', 'itemEdit', 'compat'].includes(name)) return 'inventory';
  if (['invoice', 'sales', 'checkout'].includes(name)) return 'sell';
  if (['customer', 'customers', 'supplier', 'suppliers', 'expenses', 'accounts'].includes(name)) return isOwner() ? 'accounts' : 'customers';
  if (['purchases', 'purchaseNew', 'purchase', 'reports', 'settings', 'account', 'more'].includes(name)) return name === 'more' ? 'more' : name;
  return name;
}
function tabbar() {
  const o = isOwner();
  const items = [
    ['home', 'الرئيسية', 'home'],
    ['inventory', 'المخزن', 'box'],
    ['sell', 'بيع', 'cart'],
    [o ? 'accounts' : 'customers', o ? 'الحسابات' : 'العملاء', o ? 'wallet' : 'users'],
    ['more', 'المزيد', 'more']
  ];
  const cur = navKey(route.name);
  return '<nav class="tabbar">' + items.map(([k, t, i]) =>
    '<a href="#/' + k + '" class="' + (cur === k ? 'on' : '') + '"><span class="tico">' + svg(i) + '</span><span>' + t + '</span></a>').join('') + '</nav>';
}
function shell(page) {
  const right = page.right || '';
  return '<header class="topbar">' +
    (page.back ? '<button class="iconbtn" data-act="back">' + IC.back + '</button>' : '<img src="icons/icon-192.png" class="tb-logo" alt="">') +
    '<div class="grow"><div class="tb-title">' + esc(page.title) + '</div>' + (page.sub ? '<div class="tb-sub">' + esc(page.sub) + '</div>' : '') + '</div>' +
    right + '</header>' +
    '<main class="screen ' + (page.nonav ? 'nonav' : '') + '">' + page.body + '</main>' +
    (page.nonav ? '' : tabbar()) + (page.fab || '');
}
function render() {
  if (_blocked) { renderBlocked(); return; }
  const _act = actState();
  if (!_act.ok) { renderActivation(); return; }
  if (!state) { renderAuth(); return; }
  if (!curUser) { renderLogin(); return; }
  if (!allowed(route.name)) { toast('الشاشة دي للمالك بس', 'bad'); route.name = 'home'; route.id = null; location.replace('#/home'); }
  const fn = SCREENS[route.name] || SCREENS.home;
  let page;
  try { page = fn(); } catch (e) { console.error(e); page = { title: 'خطأ', body: '<div class="card">حصل خطأ في الشاشة: ' + esc(e.message) + '</div>' }; }
  $('#app').innerHTML = shell(page);
  const key = route.name + '/' + (route.id || '');
  if (key !== lastRouteKey) { window.scrollTo(0, 0); lastRouteKey = key; }
  if (page.after) page.after();
}

/* ---------------- router ---------------- */
function parseRoute() {
  const h = (location.hash || '#/home').replace(/^#\/?/, '');
  const parts = h.split('/');
  route.name = parts[0] || 'home';
  route.id = parts[1] || null;
}
window.addEventListener('hashchange', () => { parseRoute(); render(); });

/* ---------------- global events ---------------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'noop') return;
  if (act === 'closeSheet') {
    if (e.target.closest('.sheet') && !e.target.closest('[data-act="closeSheet"]')) return;
    closeSheet(); return;
  }
  const fn = ACT[act];
  if (fn) { e.preventDefault(); fn(t.dataset.arg || '', t, e); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const fn = FORMS[f.dataset.form];
  if (fn) fn(f);
});
document.addEventListener('input', e => {
  const k = e.target.dataset.input;
  if (k && INPUTS[k]) INPUTS[k](e.target);
});
const ACT = {}, FORMS = {}, INPUTS = {};
ACT.back = back;
ACT.closeSheet = closeSheet;
ACT.noop = () => {};

/* ============================================================
   شاشات الدخول والتسجيل
   ============================================================ */
const ui = {
  invQ: '', invFilter: 'all',
  sell: { lines: [], q: '', customerId: null, pay: 'cash', paid: '' },
  purchase: { lines: [], q: '', supplierId: null, paid: '' },
  compat: { make: '', model: '', year: '' },
  report: { period: 'month', tab: 'top' },
  newItem: null, itemPhoto: null,
  loginFails: 0, lockUntil: 0
};

function renderAuth() {
  $('#app').innerHTML = '<div class="auth"><div class="box">' +
    '<img src="icons/icon-192.png" class="logo" alt="">' +
    '<h1>تيتانيوم</h1><div class="sub">قطع الغيار · أول تشغيل</div>' +
    '<div class="panel">' +
    '<p class="hint" style="margin:0 0 14px">اعمل حساب المالك الأول. الحساب ده بيشوف كل حاجة: أسعار الشراء والأرباح والتقارير. بعد كده تقدر تعمل حسابات للكاشير من الإعدادات.</p>' +
    '<form data-form="setup" autocomplete="off">' +
    '<div class="field"><label>اسم المحل (هو اللي يظهر في الفاتورة)</label><input class="input" name="shop" placeholder="مثال: محلات النور لقطع الغيار" required></div>' +
    '<div class="field"><label>تليفون المحل (اختياري - يظهر في الفاتورة)</label><input class="input" name="phone" inputmode="tel" placeholder="مثال: 01012345678"></div>' +
    '<div class="field"><label>اسمك</label><input class="input" name="name" placeholder="مثال: محمد" required></div>' +
    '<div class="field"><label>اسم المستخدم</label><input class="input" name="username" placeholder="مثال: owner" autocapitalize="none" required></div>' +
    '<div class="field"><label>كلمة السر (6 حروف أو أكتر)</label><input class="input" name="password" type="password" minlength="6" required></div>' +
    '<div class="field"><label>تأكيد كلمة السر</label><input class="input" name="password2" type="password" minlength="6" required></div>' +
    '<div id="setupErr"></div>' +
    '<button class="btn btn-primary btn-block" type="submit">إنشاء الحساب وبدء التشغيل</button>' +
    '</form></div>' +
    '<p class="hint center" style="margin-top:16px">البيانات بتتسجل على الجهاز نفسه، والبرنامج شغال بدون إنترنت.</p>' +
    '</div></div>';
}

function renderLogin() {
  const shop = state.shop.name || 'تيتانيوم';
  $('#app').innerHTML = '<div class="auth"><div class="box">' +
    '<img src="icons/icon-192.png" class="logo" alt="">' +
    '<h1>' + esc(shop) + '</h1><div class="sub">قطع الغيار · تسجيل الدخول</div>' +
    '<div class="panel">' +
    '<form data-form="login" autocomplete="off">' +
    '<div class="field"><label>اسم المستخدم</label><input class="input" name="username" autocapitalize="none" required></div>' +
    '<div class="field"><label>كلمة السر</label><input class="input" name="password" type="password" required></div>' +
    '<label class="checkline"><input type="checkbox" name="remember" checked> تذكرني على الجهاز ده</label>' +
    '<div id="loginErr"></div>' +
    '<button class="btn btn-primary btn-block" type="submit">دخول</button>' +
    '</form></div>' +
    '<p class="hint center" style="margin-top:16px">البرنامج شغال بدون إنترنت · البيانات محفوظة على الجهاز</p>' +
    '</div></div>';
}

FORMS.setup = async f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const err = $('#setupErr');
  if (d.password !== d.password2) { err.innerHTML = '<div class="err">كلمتين السر مش متطابقين</div>'; return; }
  if (d.password.length < 6) { err.innerHTML = '<div class="err">كلمة السر لازم 6 حروف أو أكتر</div>'; return; }
  const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'جاري الإنشاء...';
  const h = await mkHash(d.password);
  state = emptyState(d.shop.trim());
  state.shop.phone = (d.phone || '').trim();
  state.users.push({ id: uid('u'), name: d.name.trim(), username: d.username.trim().toLowerCase(), role: 'owner', salt: h.salt, hash: h.hash, alg: h.alg, active: true, createdAt: nowISO() });
  await dbSet(state);
  curUser = state.users[0];
  saveSession({ userId: curUser.id, remember: true });
  toast('تم إنشاء الحساب، أهلًا بيك', 'ok');
  go('home'); parseRoute(); render();
};

FORMS.login = async f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const err = $('#loginErr');
  if (Date.now() < ui.lockUntil) {
    err.innerHTML = '<div class="err">حاول تاني بعد ' + Math.ceil((ui.lockUntil - Date.now()) / 1000) + ' ثانية</div>'; return;
  }
  const u = state.users.find(x => x.username === String(d.username).trim().toLowerCase());
  const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
  const ok = u && u.active !== false && await checkPw(d.password, u);
  btn.disabled = false;
  if (!ok) {
    ui.loginFails++;
    if (ui.loginFails >= 5) { ui.lockUntil = Date.now() + 30000; ui.loginFails = 0; }
    err.innerHTML = '<div class="err">اسم المستخدم أو كلمة السر غلط</div>';
    return;
  }
  ui.loginFails = 0;
  curUser = u;
  saveSession({ userId: u.id, remember: !!d.remember });
  toast('أهلًا ' + u.name, 'ok');
  go('home'); parseRoute(); render();
};

ACT.logout = () => confirmBox('تسجيل الخروج؟', () => {
  curUser = null; saveSession(null); route.name = 'home'; route.id = null;
  location.hash = '#/home'; renderLogin();
});

/* ============================================================
   الرئيسية
   ============================================================ */
function home() {
  const o = isOwner();
  const t0 = dayStart();
  const today = state.sales.filter(s => s.at >= t0);
  const todayTotal = n2(today.reduce((a, s) => a + saleTotal(s), 0));
  const mp = profitBetween(monthStart(), nowISO());
  const low = state.items.filter(i => Number(i.qty) > 0 && Number(i.qty) <= Number(i.minQty || 0)).sort((a, b) => a.qty - b.qty);
  const out = state.items.filter(i => Number(i.qty) <= 0);
  const recent = state.sales.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 4);
  const recv = totalReceivables();

  let body = '<div class="rowb" style="margin-bottom:12px"><div><div style="font-size:19px;font-weight:800">أهلًا ' + esc(curUser.name) + '</div>' +
    '<div class="sm">' + fmtDate(nowISO()) + ' · ' + esc(state.shop.name) + '</div></div>' +
    '<div class="avatar">' + esc((curUser.name || '?').slice(0, 1)) + '</div></div>';

  body += '<div class="stats">' +
    '<div class="stat"><div class="k">مبيعات النهاردة</div><div class="v gold">' + money(todayTotal) + '</div><div class="xs">' + today.length + ' فاتورة</div></div>' +
    (o
      ? '<div class="stat"><div class="k">ربح الشهر</div><div class="v ' + (mp.profit >= 0 ? 'ok' : 'bad') + '">' + money(mp.profit) + '</div><div class="xs">بعد المصروفات</div></div>'
      : '<div class="stat"><div class="k">أصناف خلصت</div><div class="v ' + (out.length ? 'bad' : 'ok') + '">' + out.length + '</div><div class="xs">محتاجة طلب</div></div>') +
    '<div class="stat"><div class="k">مستحق على العملاء</div><div class="v">' + money(recv) + '</div><div class="xs">آجل مش متحصّل</div></div>' +
    '<div class="stat"><div class="k">' + (o ? 'قيمة المخزن' : 'أصناف قليلة') + '</div><div class="v">' + (o ? money(stockValue()) : low.length) + '</div><div class="xs">' + (o ? 'بسعر الشراء' : 'تحت حد التنبيه') + '</div></div>' +
    '</div>';

  body += '<div class="card"><div class="card-t">إجراءات سريعة</div><div class="gridmenu">' +
    '<div class="menu-item" data-act="go" data-arg="sell">' + svg('cart') + '<span>بيع جديد</span></div>' +
    '<div class="menu-item" data-act="go" data-arg="inventory">' + svg('box') + '<span>المخزن</span></div>' +
    (o ? '<div class="menu-item" data-act="newItem">' + svg('plus') + '<span>صنف جديد</span></div>' : '') +
    '<div class="menu-item" data-act="go" data-arg="compat">' + svg('car') + '<span>بحث بالعربية</span></div>' +
    (o ? '<div class="menu-item" data-act="newPurchase">' + svg('truck') + '<span>شراء جديد</span></div>' : '') +
    (o ? '<div class="menu-item" data-act="go" data-arg="reports">' + svg('chart') + '<span>التقارير</span></div>' : '') +
    '</div></div>';

  if (low.length || out.length) {
    body += '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">تنبيه مخزون <span class="badge bad">' + (low.length + out.length) + '</span></div>' +
      (out.concat(low)).slice(0, 5).map(i => itemRow(i)).join('') + '</div>';
  }
  if (recent.length) {
    body += '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">آخر الفواتير <a class="xs" href="#/sales">الكل</a></div>' +
      recent.map(s => saleRow(s)).join('') + '</div>';
  }
  if (!state.items.length) {
    body += '<div class="card"><div class="empty"><div class="big">' + svg('box') + '</div>ابدأ بإضافة أصناف من المخزن، أو اعمل شراء جديد وادخل منه الأصناف.</div></div>';
  }
  return { title: 'تيتانيوم', sub: 'قطع الغيار', body };
}
ACT.go = arg => go(arg);
ACT.newItem = () => { ui.newItem = null; ui.itemPhoto = null; go('itemNew'); };
ACT.newPurchase = () => { ui.purchase = { lines: [], q: '', supplierId: null, paid: '' }; go('purchaseNew'); };

/* ============================================================
   المزيد
   ============================================================ */
function more() {
  const o = isOwner();
  const it = (act, arg, icon, label) => '<div class="menu-item" data-act="' + act + '" data-arg="' + arg + '">' + svg(icon) + '<span>' + label + '</span></div>';
  let body = '<div class="card"><div class="card-t">كل الأقسام</div><div class="gridmenu">' +
    it('go', 'sales', 'receipt', 'الفواتير') +
    it('go', 'customers', 'users', 'العملاء') +
    it('go', 'compat', 'car', 'التوافق') +
    (o ? it('go', 'purchases', 'truck', 'المشتريات') : '') +
    (o ? it('go', 'suppliers', 'box', 'الموردين') : '') +
    (o ? it('go', 'expenses', 'wallet', 'المصروفات') : '') +
    (o ? it('go', 'reports', 'chart', 'التقارير') : '') +
    (o ? it('go', 'settings', 'gear', 'الإعدادات') : it('go', 'account', 'user', 'حسابي')) +
    '</div></div>' +
    '<div class="card"><div class="rowc"><div class="avatar">' + esc((curUser.name || '?').slice(0, 1)) + '</div><div class="grow"><div class="b">' + esc(curUser.name) + '</div><div class="xs">' + (isOwner() ? 'مالك' : 'كاشير') + ' · ' + esc(curUser.username) + '</div></div>' +
    '<button class="btn btn-sm btn-danger" data-act="logout">خروج</button></div></div>' +
    '<div class="center xs" style="margin-top:8px">تيتانيوم قطع الغيار · إصدار ' + APP_VERSION + '</div>';
  return { title: 'المزيد', sub: 'كل الأقسام', body };
}

/* ============================================================
   المخزن
   ============================================================ */
function matchItem(i, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return [i.nameAr, i.nameEn, i.partNo, i.supplierCode, i.barcode, i.location].some(v => String(v || '').toLowerCase().includes(s));
}
function itemRow(i) {
  const qty = Number(i.qty) || 0;
  const low = qty <= Number(i.minQty || 0);
  const thumb = i.photo ? '<img class="thumb" src="' + i.photo + '" alt="">' : '<div class="thumb">' + svg('box') + '</div>';
  return '<div class="lrow" data-act="go" data-arg="item/' + i.id + '">' + thumb +
    '<div class="grow"><div class="t1 ell">' + esc(i.nameAr) + '</div>' +
    '<div class="t2 ell">' + (i.partNo ? 'قطعة: ' + code(i.partNo) : '') + (i.partNo && i.location ? ' · ' : '') + (i.location ? 'رف ' + code(i.location) : '') + '</div></div>' +
    '<div style="text-align:left"><div class="badge ' + (qty <= 0 ? 'bad' : low ? 'gold' : 'ok') + '">' + qty + ' قطعة</div>' +
    '<div class="xs" style="margin-top:4px">' + money(i.price) + '</div></div></div>';
}
function invRows() {
  const q = ui.invQ.trim();
  let list = state.items.filter(i => matchItem(i, q));
  if (ui.invFilter === 'low') list = list.filter(i => Number(i.qty) > 0 && Number(i.qty) <= Number(i.minQty || 0));
  if (ui.invFilter === 'out') list = list.filter(i => Number(i.qty) <= 0);
  if (!list.length) return '<div class="empty"><div class="big">' + svg('box') + '</div>' + (state.items.length ? 'مفيش نتيجة للبحث' : 'المخزن فاضي، ابدأ بإضافة صنف') + '</div>';
  list = list.slice().sort((a, b) => String(a.nameAr).localeCompare(String(b.nameAr), 'ar'));
  return list.map(itemRow).join('');
}
function inventory() {
  const out = state.items.filter(i => Number(i.qty) <= 0).length;
  const low = state.items.filter(i => Number(i.qty) > 0 && Number(i.qty) <= Number(i.minQty || 0)).length;
  const body =
    '<div class="search">' + '<span class="sic">' + svg('search') + '</span>' +
    '<input class="input" id="invSearch" data-input="invSearch" placeholder="رقم القطعة، اسم، باركود، رف..." value="' + esc(ui.invQ) + '">' +
    (ui.invQ ? '<button class="xbtn" data-act="clearInvQ">✕</button>' : '') + '</div>' +
    '<div class="wrap" style="margin-bottom:12px">' +
    '<button class="chip ' + (ui.invFilter === 'all' ? 'on' : '') + '" data-act="invFilter" data-arg="all">الكل ' + state.items.length + '</button>' +
    '<button class="chip ' + (ui.invFilter === 'low' ? 'on' : '') + '" data-act="invFilter" data-arg="low">قليل ' + low + '</button>' +
    '<button class="chip ' + (ui.invFilter === 'out' ? 'on' : '') + '" data-act="invFilter" data-arg="out">خلص ' + out + '</button>' +
    '</div>' +
    '<div class="card p0" id="invList">' + invRows() + '</div>' +
    (isOwner() ? '<button class="btn btn-primary btn-block" data-act="newItem">' + svg('plus') + ' صنف جديد</button>' : '');
  return { title: 'المخزن', sub: state.items.length + ' صنف', body, nonav: false };
}
INPUTS.invSearch = el => {
  ui.invQ = el.value;
  const box = $('#invList'); if (box) box.innerHTML = invRows();
};
ACT.invFilter = f => { ui.invFilter = f; render(); };
ACT.clearInvQ = () => { ui.invQ = ''; render(); };

/* ============================================================
   تفاصيل صنف
   ============================================================ */
function item() {
  const it = itemById(route.id);
  if (!it) return { title: 'الصنف', body: '<div class="card">الصنف مش موجود أو اتحذف.</div>', back: true };
  const o = isOwner();
  const qty = Number(it.qty) || 0;
  const low = qty <= Number(it.minQty || 0);
  const alts = it.group ? state.items.filter(x => x.group === it.group && x.id !== it.id) : [];
  const typeLbl = { original: 'أصلي', alternative: 'بديل', used: 'مستعمل' }[it.altType] || 'أصلي';
  let body = '<div class="card">' +
    (it.photo ? '<img src="' + it.photo + '" style="width:100%;max-height:240px;object-fit:contain;border-radius:12px;background:var(--bg);margin-bottom:12px" alt="">' : '') +
    '<div class="rowb"><div class="grow"><div style="font-size:19px;font-weight:800">' + esc(it.nameAr) + '</div>' +
    (it.nameEn ? '<div class="sm">' + esc(it.nameEn) + '</div>' : '') + '</div>' +
    '<div class="badge ' + (qty <= 0 ? 'bad' : low ? 'gold' : 'ok') + '">' + qty + ' قطعة</div></div>' +
    '<div class="wrap mt12"><span class="badge blue">' + typeLbl + '</span>' + (it.group ? '<span class="badge grey">مجموعة بدائل: ' + esc(it.group) + '</span>' : '') + '</div>' +
    '<div class="mt12">' +
    kvr('رقم القطعة الأصلي', code(it.partNo)) +
    kvr('كود المورد', code(it.supplierCode)) +
    kvr('الباركود', code(it.barcode)) +
    kvr('مكان التخزين', code(it.location)) +
    kv('سعر البيع', money(it.price)) +
    (o ? kv('سعر الشراء', money(it.cost)) : '') +
    (o ? kv('الربح للقطعة', money(n2((it.price || 0) - (it.cost || 0)))) : '') +
    kv('حد التنبيه', it.minQty || 0) +
    (it.lastSoldAt ? kv('آخر بيع', fmtDate(it.lastSoldAt)) : '') +
    (it.lastPurchasedAt ? kv('آخر شراء', fmtDate(it.lastPurchasedAt)) : '') +
    '</div></div>';

  body += '<div class="card"><div class="card-t">التوافق</div>' +
    (it.compat && it.compat.length
      ? '<div class="wrap">' + it.compat.map(c => '<span class="chip" style="cursor:default">' + esc(c.make) + (c.model ? ' · ' + esc(c.model) : '') + ((c.from || c.to) ? ' · ' + years(c.from, c.to) : '') + '</span>').join('') + '</div>'
      : '<div class="sm">مفيش توافق مسجل. ضيف الماركة والموديل علشان تظهر في بحث العربية.</div>') + '</div>';

  if (it.group) {
    body += '<div class="card"><div class="card-t">البدائل <span class="badge grey">' + alts.length + '</span></div>' +
      (alts.length ? alts.map(a => '<div class="lrow" style="padding:10px 0" data-act="go" data-arg="item/' + a.id + '"><div class="grow"><div class="t1">' + esc(a.nameAr) + '</div><div class="t2">' + ({ original: 'أصلي', alternative: 'بديل', used: 'مستعمل' }[a.altType] || '') + ' · ' + money(a.price) + ' · متاح ' + (a.qty || 0) + '</div></div><span class="chev">‹</span></div>').join('')
        : '<div class="sm">مفيش بدائل مرتبطة بالمجموعة دي.</div>') +
      (o ? '<button class="btn btn-sm btn-block mt12" data-act="addAlt" data-arg="' + it.id + '">+ أضف بديل للمجموعة</button>' : '') + '</div>';
  }

  body += '<div class="btnrow">' +
    '<button class="btn btn-primary" data-act="sellItem" data-arg="' + it.id + '">' + svg('cart') + ' بيع</button>' +
    (o ? '<button class="btn" data-act="editItem" data-arg="' + it.id + '">' + svg('edit') + ' تعديل</button>' : '') + '</div>' +
    (o ? '<div class="btnrow"><button class="btn btn-sm" data-act="adjQty" data-arg="' + it.id + '">تعديل الكمية</button>' +
      (it.group ? '' : '<button class="btn btn-sm" data-act="makeGroup" data-arg="' + it.id + '">تعيين مجموعة بدائل</button>') +
      '<button class="btn btn-sm btn-danger" data-act="delItem" data-arg="' + it.id + '">حذف</button></div>' : '');
  return { title: 'صنف', sub: it.nameAr, body, back: true };
}
function kv(k, v) { return '<div class="kv"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>'; }
function kvr(k, html) { return '<div class="kv"><span class="k">' + esc(k) + '</span><span class="v">' + html + '</span></div>'; }
const code = s => (s ? '<bdi dir="ltr">' + esc(s) + '</bdi>' : '<span class="sm">—</span>');
const years = (a, b) => ((a || b) ? '<bdi dir="ltr">' + esc(a || '') + (b ? '-' + esc(b) : '') + '</bdi>' : '');
ACT.editItem = id => { ui.newItem = null; ui.itemPhoto = null; go('itemEdit/' + id); };
ACT.sellItem = id => { ui.sell.lines = [{ itemId: id, qty: 1, price: itemById(id).price, returned: 0 }]; go('sell'); };
ACT.addAlt = id => {
  const it = itemById(id);
  ui.newItem = { group: it.group || ('G' + Math.floor(Math.random() * 9000 + 1000)), altType: 'alternative' };
  ui.itemPhoto = null; go('itemNew');
};
ACT.makeGroup = id => {
  const it = itemById(id);
  sheet({
    title: 'مجموعة البدائل',
    body: '<div class="field"><label>كود المجموعة (نفس الكود يربط الأصناف كبدائل لبعض)</label><input class="input" id="grpInput" value="' + esc(it.group || ('G' + Math.floor(Math.random() * 9000 + 1000))) + '"></div><p class="sm">مثال: G1234 — الأصلي والبديل والمستعمل بنفس الكود يبقوا بدائل لبعض.</p>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="grpSave">حفظ</button>',
    onOpen: () => { $('#grpSave').onclick = () => { const v = $('#grpInput').value.trim(); it.group = v || null; save(); closeSheet(); render(); toast('تم الحفظ', 'ok'); }; }
  });
};
ACT.adjQty = id => {
  const it = itemById(id);
  sheet({
    title: 'تعديل كمية ' + it.nameAr,
    body: '<div class="field"><label>الكمية الفعلية في المخزن</label><input class="input" type="number" inputmode="numeric" id="qtyNow" value="' + (it.qty || 0) + '"></div>' +
      '<p class="sm">الفرق هيتسجل كتعديل مخزون.</p>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="qtySave">حفظ</button>',
    onOpen: () => { $('#qtySave').onclick = () => { it.qty = Number($('#qtyNow').value) || 0; save(); closeSheet(); render(); toast('تم تعديل الكمية', 'ok'); }; }
  });
};
ACT.delItem = id => {
  const it = itemById(id);
  confirmBox('حذف الصنف "' + it.nameAr + '" نهائي؟ الفواتير القديمة هتفضل زي ما هي.', () => {
    state.items = state.items.filter(x => x.id !== id);
    save(); go('inventory'); toast('تم الحذف', 'ok');
  }, 'حذف');
};

/* ============================================================
   إضافة / تعديل صنف
   ============================================================ */
function itemForm() {
  const editing = route.name === 'itemEdit';
  const it = editing ? itemById(route.id) : null;
  if (editing && !it) return { title: 'صنف', body: '<div class="card">الصنف مش موجود.</div>', back: true };
  const pre = ui.newItem || {};
  const v = it || { nameAr: '', nameEn: '', partNo: '', supplierCode: '', barcode: '', location: '', qty: 0, minQty: 2, cost: '', price: '', photo: '', group: pre.group || '', altType: pre.altType || 'original', compat: [] };
  const makes = [...new Set(state.items.flatMap(x => (x.compat || []).map(c => c.make)).filter(Boolean))];
  const groups = [...new Set(state.items.map(x => x.group).filter(Boolean))];
  const o = isOwner();

  const compatRow = c => '<div class="compat-row grid2" style="margin-bottom:8px;grid-template-columns:1fr 1fr 64px 64px 36px;gap:6px;align-items:center">' +
    '<input class="input" name="make" placeholder="ماركة" list="makesList" value="' + esc(c.make || '') + '" style="min-height:44px">' +
    '<input class="input" name="model" placeholder="موديل" value="' + esc(c.model || '') + '" style="min-height:44px">' +
    '<input class="input" name="from" placeholder="من" inputmode="numeric" value="' + esc(c.from || '') + '" style="min-height:44px;padding:8px">' +
    '<input class="input" name="to" placeholder="إلى" inputmode="numeric" value="' + esc(c.to || '') + '" style="min-height:44px;padding:8px">' +
    '<button type="button" class="btn btn-xs btn-danger" data-act="rmCompatRow" style="min-height:44px">✕</button></div>';

  const body = '<form data-form="itemSave" id="itemForm" data-id="' + (it ? it.id : '') + '">' +
    '<div class="card">' +
    '<div class="rowc" style="margin-bottom:12px"><div id="photoPrev" class="thumb" style="width:74px;height:74px;border-radius:14px">' + (v.photo ? '<img src="' + v.photo + '" style="width:100%;height:100%;object-fit:cover;border-radius:14px">' : svg('box')) + '</div>' +
    '<div class="grow"><label class="btn btn-sm btn-block" style="margin:0">' + svg('plus') + ' صورة الصنف<input type="file" accept="image/*" capture="environment" id="photoIn" style="display:none"></label>' +
    '<div class="xs" style="margin-top:6px">تقدر تصور القطعة بالموبايل</div></div></div>' +
    '<div class="field"><label>الاسم بالعربي *</label><input class="input" name="nameAr" required value="' + esc(v.nameAr) + '" placeholder="مثال: فلتر زيت تويوتا"></div>' +
    '<div class="field"><label>الاسم بالإنجليزي</label><input class="input" name="nameEn" value="' + esc(v.nameEn) + '" placeholder="Oil Filter"></div>' +
    '<div class="grid2"><div class="field"><label>رقم القطعة الأصلي</label><input class="input" name="partNo" value="' + esc(v.partNo) + '" placeholder="90915-YZZD4"></div>' +
    '<div class="field"><label>كود المورد</label><input class="input" name="supplierCode" value="' + esc(v.supplierCode) + '"></div></div>' +
    '<div class="grid2"><div class="field"><label>الباركود</label><input class="input" name="barcode" value="' + esc(v.barcode) + '" inputmode="numeric"></div>' +
    '<div class="field"><label>مكان التخزين (رف)</label><input class="input" name="location" value="' + esc(v.location) + '" placeholder="A3"></div></div>' +
    '<div class="grid2"><div class="field"><label>الكمية</label><input class="input" name="qty" type="number" inputmode="numeric" value="' + (v.qty || 0) + '"></div>' +
    '<div class="field"><label>حد التنبيه</label><input class="input" name="minQty" type="number" inputmode="numeric" value="' + (v.minQty == null ? 2 : v.minQty) + '"></div></div>' +
    (o ? '<div class="grid2"><div class="field"><label>سعر الشراء</label><input class="input" name="cost" type="number" inputmode="decimal" value="' + (v.cost === '' ? '' : v.cost) + '"></div>' : '') +
    '<div class="field"><label>سعر البيع *</label><input class="input" name="price" type="number" inputmode="decimal" required value="' + (v.price === '' ? '' : v.price) + '"></div>' +
    '</div>' +
    '<div class="card"><div class="card-t">البدائل</div>' +
    '<div class="grid2"><div class="field"><label>النوع</label><select class="input" name="altType">' +
    ['original', 'alternative', 'used'].map(t => '<option value="' + t + '"' + (v.altType === t ? ' selected' : '') + '>' + ({ original: 'أصلي', alternative: 'بديل أرخص', used: 'مستعمل' }[t]) + '</option>').join('') +
    '</select></div>' +
    '<div class="field"><label>كود مجموعة البدائل</label><input class="input" name="group" list="groupsList" value="' + esc(v.group) + '" placeholder="اختياري"></div></div>' +
    '<p class="sm">الأصناف اللي بنفس الكود بتظهر كبدائل لبعض، ووقت البيع لو الأصلي خلص بتلاقي البديل بضغطة.</p>' +
    '<datalist id="groupsList">' + groups.map(g => '<option value="' + esc(g) + '">').join('') + '</datalist></div>' +
    '<div class="card"><div class="card-t">التوافق مع العربيات</div>' +
    '<div id="compatRows">' + (v.compat && v.compat.length ? v.compat.map(compatRow).join('') : '') + '</div>' +
    '<button type="button" class="btn btn-sm btn-block" data-act="addCompatRow">+ ضيف ماركة/موديل</button>' +
    '<p class="sm mt8">مثال: تويوتا · كورولا · 2014 إلى 2019. لو الصنف بيركب على أكتر من موديل ضيف سطر لكل واحد.</p>' +
    '<datalist id="makesList">' + ['تويوتا', 'هيونداي', 'كيا', 'نيسان', 'فيات', 'شيفروليه', 'ميتسوبيشي', 'سكودا', 'رينو', 'بيجو', 'سوزوكي', 'مرسيدس', 'بي إم دبليو', 'أوبل', 'سيات', 'لادا', 'فولكس'].map(m => '<option value="' + m + '">').join('') + makes.filter(m => !['تويوتا', 'هيونداي', 'كيا', 'نيسان', 'فيات', 'شيفروليه', 'ميتسوبيشي', 'سكودا', 'رينو', 'بيجو', 'سوزوكي', 'مرسيدس', 'بي إم دبليو', 'أوبل', 'سيات', 'لادا', 'فولكس'].includes(m)).map(m => '<option value="' + esc(m) + '">').join('') + '</datalist>' +
    '</div>' +
    '<button class="btn btn-primary btn-block" type="submit">' + (editing ? 'حفظ التعديلات' : 'إضافة الصنف') + '</button>' +
    '</form>';
  return { title: editing ? 'تعديل صنف' : 'صنف جديد', sub: editing ? it.nameAr : 'املأ بيانات القطعة', body, back: true };
}
ACT.addCompatRow = () => {
  const box = $('#compatRows'); if (!box) return;
  const d = document.createElement('div');
  d.className = 'compat-row grid2';
  d.style.cssText = 'margin-bottom:8px;grid-template-columns:1fr 1fr 64px 64px 36px;gap:6px;align-items:center';
  d.innerHTML = '<input class="input" name="make" placeholder="ماركة" list="makesList" style="min-height:44px">' +
    '<input class="input" name="model" placeholder="موديل" style="min-height:44px">' +
    '<input class="input" name="from" placeholder="من" inputmode="numeric" style="min-height:44px;padding:8px">' +
    '<input class="input" name="to" placeholder="إلى" inputmode="numeric" style="min-height:44px;padding:8px">' +
    '<button type="button" class="btn btn-xs btn-danger" data-act="rmCompatRow" style="min-height:44px">✕</button>';
  box.appendChild(d);
};
ACT.rmCompatRow = (a, el) => { const r = el.closest('.compat-row'); if (r) r.remove(); };
document.addEventListener('change', e => {
  if (e.target && e.target.id === 'photoIn') {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    readPhoto(f).then(data => {
      ui.itemPhoto = data;
      const p = $('#photoPrev');
      if (p) p.innerHTML = '<img src="' + data + '" style="width:100%;height:100%;object-fit:cover;border-radius:14px">';
    });
  }
});
function readPhoto(file, max) {
  max = max || 760;
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.width, h = img.height;
        const s = Math.min(1, max / Math.max(w, h));
        w = Math.round(w * s); h = Math.round(h * s);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        res(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => res(null);
      img.src = fr.result;
    };
    fr.onerror = () => res(null);
    fr.readAsDataURL(file);
  });
}
FORMS.itemSave = f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const editing = !!f.dataset.id;
  const compat = $$('.compat-row', f).map(r => ({
    make: r.querySelector('[name=make]').value.trim(),
    model: r.querySelector('[name=model]').value.trim(),
    from: r.querySelector('[name=from]').value.trim(),
    to: r.querySelector('[name=to]').value.trim()
  })).filter(c => c.make || c.model);
  const base = editing ? itemById(f.dataset.id) : { id: uid('it'), createdAt: nowISO(), lastSoldAt: null, lastPurchasedAt: null };
  const obj = Object.assign(base, {
    nameAr: d.nameAr.trim(), nameEn: (d.nameEn || '').trim(), partNo: (d.partNo || '').trim(),
    supplierCode: (d.supplierCode || '').trim(), barcode: (d.barcode || '').trim(), location: (d.location || '').trim(),
    qty: Number(d.qty) || 0, minQty: Number(d.minQty) || 0,
    price: Number(d.price) || 0, group: (d.group || '').trim() || null,
    altType: d.altType || 'original', compat,
    photo: ui.itemPhoto !== null ? ui.itemPhoto : (base.photo || '')
  });
  if (isOwner()) obj.cost = Number(d.cost) || 0;
  if (editing) { const i = state.items.findIndex(x => x.id === base.id); state.items[i] = obj; }
  else state.items.push(obj);
  save();
  ui.newItem = null; ui.itemPhoto = null;
  toast(editing ? 'تم حفظ التعديلات' : 'تمت إضافة الصنف', 'ok');
  go('item/' + obj.id);
};

/* ============================================================
   التوافق - بحث بالعربية
   ============================================================ */
function compatResultsHTML() {
  const active = ui.compat.make || ui.compat.model || ui.compat.year;
  if (!active) return '<div class="empty"><div class="big">' + svg('car') + '</div>اختار ماركة (وموديل لو عايز) علشان تطلع القطع اللي بتركب عليها</div>';
  const list = state.items.filter(i => (i.compat || []).some(c => {
    if (ui.compat.make && c.make !== ui.compat.make) return false;
    if (ui.compat.model && c.model !== ui.compat.model) return false;
    if (ui.compat.year) {
      const y = Number(ui.compat.year);
      const from = Number(c.from) || 0, to = Number(c.to) || 9999;
      if (y < from || y > to) return false;
    }
    return true;
  }));
  return '<div class="card-t" style="padding:14px 14px 0">القطع المتوافقة <span class="badge grey">' + list.length + '</span></div>' +
    (list.length ? list.map(itemRow).join('') : '<div class="empty">مفيش قطع مسجلة للعربية دي</div>');
}
function compat() {
  const makes = [...new Set(state.items.flatMap(i => (i.compat || []).map(c => c.make)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
  const models = ui.compat.make ? [...new Set(state.items.flatMap(i => (i.compat || []).filter(c => c.make === ui.compat.make).map(c => c.model)).filter(Boolean))] : [];
  const body =
    '<div class="card"><div class="card-t">اختار العربية</div>' +
    '<div class="field"><label>الماركة</label><div class="wrap">' + (makes.length ? makes.map(m => '<button class="chip gold ' + (ui.compat.make === m ? 'on' : '') + '" data-act="compatMake" data-arg="' + esc(m) + '">' + esc(m) + '</button>').join('') : '<span class="sm">مفيش ماركات مسجلة في الأصناف</span>') + '</div></div>' +
    (models.length ? '<div class="field"><label>الموديل</label><div class="wrap">' + models.map(m => '<button class="chip ' + (ui.compat.model === m ? 'on' : '') + '" data-act="compatModel" data-arg="' + esc(m) + '">' + esc(m) + '</button>').join('') + '</div></div>' : '') +
    '<div class="field"><label>سنة الصنع</label><input class="input" id="compatYear" data-input="compatYear" inputmode="numeric" placeholder="مثال: 2016" value="' + esc(ui.compat.year) + '"></div>' +
    '<button class="btn btn-sm btn-block" data-act="compatReset">مسح الاختيار</button></div>' +
    '<div class="card p0" id="compatResults">' + compatResultsHTML() + '</div>';
  return { title: 'التوافق', sub: 'بحث بالعربية', body };
}
ACT.compatMake = m => { ui.compat.make = ui.compat.make === m ? '' : m; ui.compat.model = ''; render(); };
ACT.compatModel = m => { ui.compat.model = ui.compat.model === m ? '' : m; render(); };
ACT.compatReset = () => { ui.compat = { make: '', model: '', year: '' }; render(); };
INPUTS.compatYear = el => { ui.compat.year = el.value; const box = $('#compatResults'); if (box) box.innerHTML = compatResultsHTML(); };

/* ============================================================
   البيع
   ============================================================ */
function sellBar() {
  const n = ui.sell.lines.length;
  if (!n) return '';
  const total = n2(ui.sell.lines.reduce((a, l) => a + l.price * l.qty, 0) - (ui.sell.discount || 0));
  return '<div class="cartbar" data-act="openCart"><div><div class="ct">' + n + ' صنف في السلة</div><div class="cv">' + money(total) + '</div></div>' +
    '<button class="btn btn-primary btn-sm" data-act="openCart" style="min-height:40px">السلة وإتمام</button></div>';
}
function sell() {
  const q = ui.sell.q.trim();
  let list = q ? state.items.filter(i => matchItem(i, q)) : state.items.slice();
  list = list.slice().sort((a, b) => {
    const av = Number(a.qty) > 0 ? 0 : 1, bv = Number(b.qty) > 0 ? 0 : 1;
    if (av !== bv) return av - bv;
    return String(a.nameAr).localeCompare(String(b.nameAr), 'ar');
  }).slice(0, q ? 30 : 40);
  const body =
    '<div class="search"><span class="sic">' + svg('search') + '</span>' +
    '<input class="input" id="sellSearch" data-input="sellSearch" placeholder="دور برقم القطعة أو الاسم أو الباركود" value="' + esc(ui.sell.q) + '" autocomplete="off">' +
    (ui.sell.q ? '<button class="xbtn" data-act="sellClear">✕</button>' : '') + '</div>' +
    (q ? '' : '<div class="xs" style="margin:-4px 0 10px">اكتب حرفين من اسم القطعة أو رقمها، أو امسح البحث لتصفح كل الأصناف</div>') +
    '<div class="card p0">' + (list.length ? list.map(prodRow).join('') : '<div class="empty"><div class="big">' + svg('search') + '</div>مفيش صنف بالاسم ده. لو مش موجود في المخزن ضيفه الأول من المخزن.</div>') + '</div>' +
    '<div style="height:74px"></div>' +
    sellBar();
  return { title: 'بيع جديد', sub: 'اختار القطع وأضفها للسلة', body };
}
function prodRow(i) {
  const qty = Number(i.qty) || 0;
  const car = (i.compat && i.compat[0]) ? (i.compat[0].make + ' ' + (i.compat[0].model || '')).trim() : '';
  return '<div class="prod">' +
    (i.photo ? '<img class="thumb" src="' + i.photo + '" alt="">' : '<div class="thumb">' + svg('box') + '</div>') +
    '<div class="grow" data-act="prodInfo" data-arg="' + i.id + '"><div class="nm ell">' + esc(i.nameAr) + '</div>' +
    '<div class="meta ell">' + (i.partNo ? code(i.partNo) : '') + (car ? ' · ' + esc(car) : '') + ' · ' + money(i.price) + '</div></div>' +
    '<div style="text-align:center;flex:none"><div class="badge ' + (qty <= 0 ? 'bad' : qty <= Number(i.minQty || 0) ? 'gold' : 'ok') + '" style="margin-bottom:4px">' + qty + '</div>' +
    (qty > 0 ? '<button class="addbtn" data-act="addLine" data-arg="' + i.id + '">+</button>' : '<button class="addbtn" data-act="showAlts" data-arg="' + i.id + '" style="width:54px;font-size:11px;line-height:1.15;padding:0 2px;background:var(--danger-soft);color:var(--danger)">بدائل</button>') +
    '</div></div>';
}
ACT.sellClear = () => { ui.sell.q = ''; render(); };
INPUTS.sellSearch = el => {
  ui.sell.q = el.value;
  const box = $('#sellList'); render();
  const inp = $('#sellSearch'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
};
ACT.prodInfo = id => go('item/' + id);
ACT.addLine = id => {
  const it = itemById(id); if (!it) return;
  const line = ui.sell.lines.find(l => l.itemId === id);
  const avail = Number(it.qty) || 0;
  if (line) {
    if (line.qty + 1 > avail) return toast('المتاح في المخزن ' + avail + ' بس', 'bad');
    line.qty++;
  } else {
    if (avail <= 0) return toast('الصنف ده خلص من المخزن', 'bad');
    ui.sell.lines.push({ itemId: id, qty: 1, price: Number(it.price) || 0, returned: 0 });
  }
  save(); render(); toast(it.nameAr + ' اتضاف', 'ok');
};
ACT.showAlts = id => {
  const it = itemById(id);
  const alts = it.group ? state.items.filter(x => x.group === it.group && x.id !== it.id) : [];
  if (!alts.length) {
    sheet({
      title: 'البدائل', body: '<p style="font-size:15px;line-height:1.7">الصنف ده خلص ومفيش بدائل مرتبطة بيه.</p><p class="sm">اربط البدائل من صفحة الصنف ← "تعيين مجموعة بدائل"، وحدد نفس الكود للأصناف اللي بتقوم بنفس الوظيفة.</p>',
      footer: '<button class="btn" data-act="closeSheet">تمام</button><button class="btn btn-primary" data-act="goItemFromSheet" data-arg="' + id + '">صفحة الصنف</button>'
    });
    return;
  }
  sheet({
    title: 'بدائل ' + it.nameAr,
    body: alts.map(a => '<div class="lrow" style="padding:10px 0" data-act="addAltToSale" data-arg="' + a.id + '"><div class="grow"><div class="t1">' + esc(a.nameAr) + '</div><div class="t2">' + ({ original: 'أصلي', alternative: 'بديل', used: 'مستعمل' }[a.altType] || '') + ' · ' + money(a.price) + ' · متاح ' + (a.qty || 0) + '</div></div>' +
      '<button class="addbtn" style="width:36px;height:36px">+</button></div>').join(''),
    footer: '<button class="btn" data-act="closeSheet">قفل</button>'
  });
};
ACT.goItemFromSheet = id => { closeSheet(); go('item/' + id); };
ACT.addAltToSale = id => {
  const a = itemById(id);
  if (!a || Number(a.qty) <= 0) return toast('البديل ده كمان خلص', 'bad');
  const line = ui.sell.lines.find(l => l.itemId === id);
  if (line) line.qty++; else ui.sell.lines.push({ itemId: id, qty: 1, price: Number(a.price) || 0, returned: 0 });
  save(); closeSheet(); render(); toast(a.nameAr + ' اتضاف للسلة', 'ok');
};
ACT.openCart = () => {
  if (!ui.sell.lines.length) return;
  ui.sell.open = true;
  sheet({
    title: 'السلة', body: cartSheetBody(), focus: false,
    footer: '<button class="btn" data-act="closeSheet">متابعة</button><button class="btn btn-primary" data-act="goCheckout">إتمام البيع</button>'
  });
};
function cartSheetBody() {
  if (!ui.sell.lines.length) return '<div class="empty">السلة فاضية</div>';
  const rows = ui.sell.lines.map((l, idx) => {
    const it = itemById(l.itemId) || { nameAr: 'صنف محذوف', price: 0 };
    return '<div class="cartline">' +
      '<div class="grow"><div class="b" style="font-size:14px">' + esc(it.nameAr) + '</div>' +
      '<div class="rowc" style="margin-top:6px"><input class="input" style="min-height:38px;width:90px;padding:6px 8px" inputmode="decimal" value="' + l.price + '" data-input="linePrice" data-arg="' + idx + '">' +
      '<span class="xs">× ' + l.qty + ' = ' + money(l.price * l.qty) + '</span></div></div>' +
      '<div class="qtybox"><button data-act="lineDec" data-arg="' + idx + '">−</button><span>' + l.qty + '</span><button data-act="lineInc" data-arg="' + idx + '">+</button></div>' +
      '<button class="iconbtn dark" style="width:36px;height:36px" data-act="lineDel" data-arg="' + idx + '">' + IC.trash + '</button>' +
      '</div>';
  }).join('');
  const sub = n2(ui.sell.lines.reduce((a, l) => a + l.price * l.qty, 0));
  return rows + '<div class="totalbox" style="margin-top:10px"><span>الإجمالي</span><span class="tv" id="cartTotal">' + money(sub) + '</span></div>';
}
INPUTS.linePrice = (el) => {
  const idx = Number(el.dataset.arg);
  const l = ui.sell.lines[idx]; if (!l) return;
  l.price = Number(el.value) || 0; save();
  const tot = $('#cartTotal');
  if (tot) tot.textContent = money(n2(ui.sell.lines.reduce((a, x) => a + x.price * x.qty, 0)));
};
ACT.lineInc = idx => {
  const l = ui.sell.lines[Number(idx)]; const it = itemById(l.itemId);
  if (Number(it.qty) < l.qty + 1) return toast('المتاح ' + it.qty + ' بس', 'bad');
  l.qty++; save(); refreshCart();
};
ACT.lineDec = idx => { const l = ui.sell.lines[Number(idx)]; l.qty--; if (l.qty <= 0) ui.sell.lines.splice(Number(idx), 1); save(); refreshCart(); };
ACT.lineDel = idx => { ui.sell.lines.splice(Number(idx), 1); save(); refreshCart(); };
function refreshCart() {
  const b = $('.sheet-body');
  if (b && ui.sell.open) b.innerHTML = cartSheetBody();
  if (!ui.sell.lines.length) { closeSheet(); ui.sell.open = false; }
  const app = $('#app'); if (app) render();
  const bar = $('.cartbar');
  if (!ui.sell.lines.length) { const old = $('.cartbar'); if (old) old.remove(); }
}
ACT.goCheckout = () => { closeSheet(); ui.sell.open = false; go('checkout'); };

/* ---------------- checkout ---------------- */
function checkout() {
  if (!ui.sell.lines.length) return { title: 'إتمام البيع', body: '<div class="card">السلة فاضية. <a href="#/sell" style="color:var(--gold2);font-weight:700">ابدأ بيع جديد</a></div>', back: true };
  const sub = n2(ui.sell.lines.reduce((a, l) => a + l.price * l.qty, 0));
  const disc = Number(ui.sell.discount) || 0;
  const total = n2(sub - disc);
  const cust = ui.sell.customerId ? customerById(ui.sell.customerId) : null;
  const isCredit = ui.sell.pay === 'credit';
  const paid = isCredit ? (ui.sell.paid === '' ? 0 : Number(ui.sell.paid) || 0) : total;

  const lines = ui.sell.lines.map(l => {
    const it = itemById(l.itemId) || { nameAr: '—' };
    return '<div class="kv"><span class="k">' + esc(it.nameAr) + ' × ' + l.qty + '</span><span class="v">' + money(l.price * l.qty) + '</span></div>';
  }).join('');

  const body = '<div class="card"><div class="card-t">الفاتورة</div>' + lines +
    '<div class="kv"><span class="k">الإجمالي</span><span class="v">' + money(sub) + '</span></div>' +
    '<div class="kv"><span class="k">خصم</span><span class="v"><input class="input" style="min-height:38px;width:110px;padding:6px 8px;text-align:left" data-input="discount" inputmode="decimal" value="' + (ui.sell.discount || '') + '" placeholder="0"></span></div>' +
    '</div>' +
    '<div class="card"><div class="card-t">العميل</div>' +
    '<button class="btn btn-block" style="justify-content:space-between" data-act="pickCustomer"><span>' + (cust ? esc(cust.name) : 'زبون نقدي') + '</span><span class="sm">تغيير ›</span></button>' +
    (cust ? '<div class="xs mt8">' + (cust.phone ? esc(cust.phone) + ' · ' : '') + 'عليه ' + money(customerBalance(cust.id)) + '</div>' : '') +
    '</div>' +
    '<div class="card"><div class="card-t">طريقة الدفع</div>' +
    '<div class="seg"><button class="' + (!isCredit ? 'on' : '') + '" data-act="payType" data-arg="cash">نقدي</button><button class="' + (isCredit ? 'on' : '') + '" data-act="payType" data-arg="credit">آجل (على الحساب)</button></div>' +
    (isCredit ? '<div class="field mt12"><label>المدفوع دلوقتي (الباقي يتحسب على العميل)</label><input class="input" data-input="paidNow" inputmode="decimal" value="' + (ui.sell.paid === '' ? '' : ui.sell.paid) + '" placeholder="0"></div>' +
      (cust ? '<div class="xs">الباقي عليه بعد الفاتورة: ' + money(n2(customerBalance(cust.id) + total - paid)) + '</div>' : '<div class="xs" style="color:var(--danger)">الآجل لازم يكون على عميل مسجل</div>') : '') +
    '</div>' +
    '<div class="totalbox"><span>المطلوب</span><span class="tv">' + money(total) + '</span></div>' +
    '<button class="btn btn-primary btn-block mt12" data-act="saveSale">حفظ الفاتورة</button>';
  return { title: 'إتمام البيع', sub: ui.sell.lines.length + ' صنف', body, back: true };
}
ACT.payType = t => { ui.sell.pay = t; if (t === 'cash') ui.sell.paid = ''; render(); };
INPUTS.discount = el => { ui.sell.discount = Number(el.value) || 0; const tb = $('.totalbox .tv'); if (tb) tb.textContent = money(n2(ui.sell.lines.reduce((a, l) => a + l.price * l.qty, 0) - ui.sell.discount)); };
INPUTS.paidNow = el => { ui.sell.paid = el.value; };

ACT.pickCustomer = () => {
  const list = state.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  sheet({
    title: 'اختار العميل',
    body: '<button class="btn btn-block" style="justify-content:flex-start;margin-bottom:10px" data-act="setCustomer" data-arg=""><span>' + svg('user') + ' زبون نقدي (بدون حساب)</span></button>' +
      (list.length ? list.map(c => '<div class="lrow" style="padding:12px 4px" data-act="setCustomer" data-arg="' + c.id + '"><div class="grow"><div class="t1">' + esc(c.name) + '</div><div class="t2">' + esc(c.phone || '') + (c.type === 'workshop' ? ' · ورشة' : '') + ' · عليه ' + money(customerBalance(c.id)) + '</div></div><span class="chev">‹</span></div>').join('') : '<div class="sm">مفيش عملاء مسجلين</div>') +
      '<button class="btn btn-sm btn-block mt12" data-act="addCustomer" data-arg="pick">+ عميل جديد</button>',
    footer: '<button class="btn" data-act="closeSheet">قفل</button>'
  });
};
ACT.setCustomer = id => { ui.sell.customerId = id || null; if (!id && ui.sell.pay === 'credit') ui.sell.pay = 'cash'; closeSheet(); render(); };

function addCustomerSheet(after) {
  sheet({
    title: 'عميل جديد',
    body: '<form data-form="newCustomer" id="custForm"><div class="field"><label>الاسم *</label><input class="input" name="name" required></div>' +
      '<div class="field"><label>التليفون</label><input class="input" name="phone" inputmode="tel"></div>' +
      '<div class="field"><label>النوع</label><select class="input" name="type"><option value="customer">عميل عادي</option><option value="workshop">ورشة / مركز صيانة</option></select></div>' +
      '<div class="field"><label>ملاحظات</label><input class="input" name="note"></div>' +
      '<button class="btn btn-primary btn-block" type="submit">حفظ العميل</button></form>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button>'
  });
  window._afterNewCustomer = after;
}
FORMS.newCustomer = f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const c = { id: uid('c'), name: d.name.trim(), phone: (d.phone || '').trim(), type: d.type || 'customer', note: (d.note || '').trim(), createdAt: nowISO() };
  state.customers.push(c); save(); closeSheet();
  toast('تم إضافة العميل', 'ok');
  if (window._afterNewCustomer) { window._afterNewCustomer(c); window._afterNewCustomer = null; }
  else render();
};
ACT.addCustomer = (arg) => { closeSheet(); setTimeout(() => addCustomerSheet(c => { if (arg === 'pick') ui.sell.customerId = c.id; render(); }), 120); };

ACT.saveSale = () => {
  if (!ui.sell.lines.length) return;
  const isCredit = ui.sell.pay === 'credit';
  if (isCredit && !ui.sell.customerId) { toast('اختار العميل للبيع الآجل', 'bad'); return; }
  // stock check
  for (const l of ui.sell.lines) {
    const it = itemById(l.itemId);
    if (!it) { toast('صنف محذوف في السلة', 'bad'); return; }
    if (l.qty > Number(it.qty)) { toast('المتاح من ' + it.nameAr + ' هو ' + it.qty + ' بس', 'bad'); return; }
  }
  const sub = n2(ui.sell.lines.reduce((a, l) => a + l.price * l.qty, 0));
  const disc = Number(ui.sell.discount) || 0;
  const total = n2(sub - disc);
  const cust = ui.sell.customerId ? customerById(ui.sell.customerId) : null;
  const paid = isCredit ? Math.min(total, Math.max(0, Number(ui.sell.paid) || 0)) : total;
  state.counters.sale = (state.counters.sale || 1000) + 1;
  const sale = {
    id: uid('s'), no: state.counters.sale, at: nowISO(),
    userId: curUser.id, userName: curUser.name,
    customerId: cust ? cust.id : null, customerName: cust ? cust.name : 'زبون نقدي',
    type: isCredit ? 'credit' : 'cash',
    lines: ui.sell.lines.map(l => {
      const it = itemById(l.itemId);
      return { itemId: it.id, nameAr: it.nameAr, partNo: it.partNo || '', qty: l.qty, price: Number(l.price) || 0, cost: Number(it.cost) || 0, returned: 0 };
    }),
    discount: disc, total, paid
  };
  sale.lines.forEach(l => { const it = itemById(l.itemId); if (it) { it.qty = n2(Number(it.qty) - l.qty); it.lastSoldAt = sale.at; } });
  state.sales.push(sale);
  saveNow();
  ui.sell = { lines: [], q: '', customerId: null, pay: 'cash', paid: '', discount: 0, open: false };
  toast('تم حفظ الفاتورة رقم ' + sale.no, 'ok');
  go('invoice/' + sale.id);
};

/* ============================================================
   الفواتير
   ============================================================ */
function saleRow(s) {
  const ret = s.lines.some(l => (l.returned || 0) > 0);
  const badge = ret ? '<span class="badge grey">مرتجع</span>' : s.type === 'credit' ? '<span class="badge gold">آجل</span>' : '<span class="badge ok">نقدي</span>';
  return '<div class="lrow" data-act="go" data-arg="invoice/' + s.id + '">' +
    '<div class="thumb">' + svg('receipt') + '</div>' +
    '<div class="grow"><div class="t1 ell">فاتورة ' + s.no + ' · ' + esc(s.customerName) + '</div>' +
    '<div class="t2">' + fmtDT(s.at) + ' · ' + s.lines.length + ' صنف</div></div>' +
    '<div style="text-align:left"><div class="b">' + money(saleTotal(s)) + '</div><div style="margin-top:4px">' + badge + '</div></div></div>';
}
function sales() {
  const q = (ui.salesQ || '').trim().toLowerCase();
  let list = state.sales.slice().sort((a, b) => b.at.localeCompare(a.at));
  if (q) list = list.filter(s => String(s.no).includes(q) || String(s.customerName).toLowerCase().includes(q) || fmtDate(s.at).includes(q));
  if (ui.salesFilter === 'credit') list = list.filter(s => s.type === 'credit' && saleOwed(s) > 0);
  if (ui.salesFilter === 'cash') list = list.filter(s => s.type === 'cash');
  const total = n2(list.reduce((a, s) => a + saleTotal(s), 0));
  const body = '<div class="search"><span class="sic">' + svg('search') + '</span><input class="input" data-input="salesQ" placeholder="رقم الفاتورة أو اسم العميل أو التاريخ" value="' + esc(ui.salesQ || '') + '"></div>' +
    '<div class="wrap" style="margin-bottom:12px">' +
    '<button class="chip ' + (!ui.salesFilter ? 'on' : '') + '" data-act="salesFilter" data-arg="">الكل</button>' +
    '<button class="chip ' + (ui.salesFilter === 'cash' ? 'on' : '') + '" data-act="salesFilter" data-arg="cash">نقدي</button>' +
    '<button class="chip ' + (ui.salesFilter === 'credit' ? 'on' : '') + '" data-act="salesFilter" data-arg="credit">آجل عليه باقي</button>' +
    '</div>' +
    '<div class="card"><div class="rowb"><span class="sm">' + list.length + ' فاتورة</span><span class="b">' + money(total) + '</span></div></div>' +
    '<div class="card p0">' + (list.length ? list.slice(0, 100).map(saleRow).join('') : '<div class="empty"><div class="big">' + svg('receipt') + '</div>مفيش فواتير</div>') + '</div>' +
    '<button class="btn btn-primary btn-block" data-act="go" data-arg="sell">' + svg('cart') + ' بيع جديد</button>';
  return { title: 'الفواتير', sub: 'كل المبيعات', body };
}
INPUTS.salesQ = el => { ui.salesQ = el.value; const b = $('.card.p0'); render(); const i = $('[data-input=salesQ]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } };
ACT.salesFilter = f => { ui.salesFilter = f; render(); };

function invoice() {
  const s = state.sales.find(x => x.id === route.id);
  if (!s) return { title: 'فاتورة', body: '<div class="card">الفاتورة مش موجودة.</div>', back: true };
  const o = isOwner();
  const owed = saleOwed(s);
  const rows = s.lines.map((l, idx) => {
    const ret = l.returned || 0;
    return '<div class="lrow" style="padding:10px 0;cursor:default;align-items:flex-start">' +
      '<div class="grow"><div class="t1">' + esc(l.nameAr) + (ret ? ' <span class="badge bad">مرتجع ' + ret + '</span>' : '') + '</div>' +
      '<div class="t2">' + (l.partNo ? code(l.partNo) + ' · ' : '') + l.qty + ' × ' + money(l.price) + '</div>' +
      (o ? '<div class="xs">تكلفة ' + money(l.cost) + ' · ربح ' + money(n2(lineNet(l) - lineCost(l))) + '</div>' : '') +
      '</div>' +
      '<div class="b">' + money(lineNet(l)) + '</div>' +
      (ret < l.qty ? '<button class="btn btn-xs" data-act="retLine" data-arg="' + idx + '">إرجاع</button>' : '') +
      '</div>';
  }).join('');
  const body = '<div class="card"><div class="rowb"><div><div class="b" style="font-size:18px">فاتورة ' + s.no + '</div><div class="xs">' + fmtDT(s.at) + ' · ' + esc(s.userName || '') + '</div></div>' +
    '<span class="badge ' + (s.type === 'credit' ? 'gold' : 'ok') + '">' + (s.type === 'credit' ? 'آجل' : 'نقدي') + '</span></div>' +
    '<div class="mt12">' + rows + '</div>' +
    '<div class="kv mt12"><span class="k">الإجمالي</span><span class="v">' + money(saleTotal(s)) + '</span></div>' +
    (s.discount ? '<div class="kv"><span class="k">خصم</span><span class="v">-' + money(s.discount) + '</span></div>' : '') +
    '<div class="kv"><span class="k">المدفوع</span><span class="v">' + money(s.paid) + '</span></div>' +
    (owed > 0 ? '<div class="kv"><span class="k">الباقي على العميل</span><span class="v" style="color:var(--danger)">' + money(owed) + '</span></div>' : '') +
    (o ? '<div class="kv"><span class="k">ربح الفاتورة</span><span class="v" style="color:var(--ok)">' + money(saleProfit(s)) + '</span></div>' : '') +
    '</div>' +
    '<div class="card"><div class="card-t">العميل</div><div class="b">' + esc(s.customerName) + '</div>' +
    (s.customerId ? '<div class="xs">' + esc((customerById(s.customerId) || {}).phone || '') + ' · الرصيد عليه ' + money(customerBalance(s.customerId)) + '</div>' : '') + '</div>' +
    '<div class="btnrow"><button class="btn btn-dark" data-act="printInv" data-arg="' + s.id + '">' + svg('print') + ' طباعة</button>' +
    '<button class="btn btn-ok" data-act="waInv" data-arg="' + s.id + '">' + svg('wa') + ' واتساب</button></div>' +
    (o ? '<div class="btnrow"><button class="btn btn-sm btn-danger" data-act="delSale" data-arg="' + s.id + '">حذف الفاتورة</button></div>' : '');
  return { title: 'فاتورة ' + s.no, sub: s.customerName, body, back: true };
}
ACT.printInv = id => {
  const s = state.sales.find(x => x.id === id); if (!s) return;
  $('#printRoot').innerHTML = invoiceHTML(s);
  /* عنوان الصفحة بيظهر في رأس الطباعة/الـPDF - لازم يكون اسم المحل مش اسم البرنامج */
  const prevTitle = document.title;
  document.title = (state.shop.name || 'فاتورة') + ' - فاتورة ' + s.no;
  const restore = () => { document.title = prevTitle; window.removeEventListener('afterprint', restore); };
  window.addEventListener('afterprint', restore);
  setTimeout(() => { window.print(); setTimeout(restore, 60000); }, 60);
};
function invoiceHTML(s) {
  const shop = state.shop;
  return '<div class="inv"><div class="inv-head"><div><div class="inv-shop">' + esc(shop.name) + '</div>' +
    '<div class="inv-sub">' + (shop.phone ? 'ت: ' + esc(shop.phone) : '') + (shop.phone && shop.address ? ' · ' : '') + (shop.address ? esc(shop.address) : '') + '</div></div>' +
    '<div class="inv-no">فاتورة رقم <b>' + s.no + '</b><br>' + fmtDT(s.at) + '<br>' + (s.userName ? 'البائع: ' + esc(s.userName) : '') + '</div></div>' +
    '<div class="inv-meta">العميل: <b>' + esc(s.customerName) + '</b> · ' + (s.type === 'credit' ? 'آجل' : 'نقدي') + '</div>' +
    '<table class="inv-t"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>' +
    s.lines.map(l => '<tr><td>' + esc(l.nameAr) + (l.partNo ? '<div style="font-size:10px;color:#666"><bdi dir="ltr">' + esc(l.partNo) + '</bdi></div>' : '') + '</td><td>' + (l.qty - (l.returned || 0)) + '</td><td>' + fmtN(l.price) + '</td><td>' + fmtN(lineNet(l)) + '</td></tr>').join('') +
    '</tbody></table>' +
    (s.discount ? '<div class="inv-tot">خصم: ' + fmtN(s.discount) + '</div>' : '') +
    '<div class="inv-tot">الإجمالي: <b>' + money(saleTotal(s)) + '</b></div>' +
    (s.type === 'credit' ? '<div style="font-size:12px">المدفوع: ' + money(s.paid) + ' · الباقي: ' + money(saleOwed(s)) + '</div>' : '') +
    '<div class="inv-foot">' + esc(shop.note || 'شكرًا لتعاملكم معنا') + '</div></div>';
}
function invoiceText(s) {
  const shop = state.shop;
  let t = '*' + shop.name + '*' + (shop.phone ? '\nت: ' + shop.phone : '') + '\nفاتورة رقم ' + s.no + '\n' + fmtDT(s.at) + '\n' + (s.userName ? 'البائع: ' + s.userName + '\n' : '') + 'العميل: ' + s.customerName + '\n----------------\n';
  s.lines.forEach(l => { t += l.nameAr + ' × ' + (l.qty - (l.returned || 0)) + ' = ' + fmtN(lineNet(l)) + ' ج.م\n'; });
  t += '----------------\nالإجمالي: ' + fmtN(saleTotal(s)) + ' ج.م\n';
  if (s.type === 'credit') t += 'المدفوع: ' + fmtN(s.paid) + ' ج.م\nالباقي: ' + fmtN(saleOwed(s)) + ' ج.م\n';
  t += '\n' + (shop.note || 'شكرًا لتعاملكم معنا');
  return t;
}
ACT.waInv = id => {
  const s = state.sales.find(x => x.id === id); if (!s) return;
  const cust = s.customerId ? customerById(s.customerId) : null;
  let phone = cust ? digits(cust.phone) : '';
  if (phone.startsWith('0')) phone = '20' + phone.slice(1);
  const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(invoiceText(s));
  const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
};
ACT.retLine = idx => {
  const s = state.sales.find(x => x.id === route.id); if (!s) return;
  const l = s.lines[Number(idx)];
  const remain = l.qty - (l.returned || 0);
  sheet({
    title: 'إرجاع: ' + l.nameAr,
    body: '<div class="field"><label>الكمية المرتجعة (المتبقي في الفاتورة ' + remain + ')</label><input class="input" type="number" inputmode="numeric" id="retQty" value="1" min="1" max="' + remain + '"></div>' +
      '<p class="sm">الكمية هترجع للمخزن، وإجمالي الفاتورة هيقل، ولو الفاتورة نقدية الباقي هيتحسب للعميل.</p>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="retSave">تأكيد الإرجاع</button>',
    onOpen: () => {
      $('#retSave').onclick = () => {
        let q = Math.floor(Number($('#retQty').value) || 0);
        if (q < 1) return toast('اكتب كمية صحيحة', 'bad');
        if (q > remain) q = remain;
        l.returned = (l.returned || 0) + q;
        const it = itemById(l.itemId); if (it) it.qty = n2(Number(it.qty) + q);
        if (s.paid > saleTotal(s)) s.paid = saleTotal(s);
        saveNow(); closeSheet(); render(); toast('تم الإرجاع وإضافة ' + q + ' للمخزن', 'ok');
      };
    }
  });
};
ACT.delSale = id => confirmBox('حذف الفاتورة نهائي؟ الكميات هترجع للمخزن.', () => {
  const s = state.sales.find(x => x.id === id); if (!s) return;
  s.lines.forEach(l => { const it = itemById(l.itemId); if (it) it.qty = n2(Number(it.qty) + (l.qty - (l.returned || 0))); });
  state.sales = state.sales.filter(x => x.id !== id);
  saveNow(); go('sales'); toast('تم حذف الفاتورة', 'ok');
}, 'حذف');

/* ============================================================
   المشتريات
   ============================================================ */
function purchaseRow(p) {
  return '<div class="lrow" data-act="go" data-arg="purchase/' + p.id + '">' +
    '<div class="thumb">' + svg('truck') + '</div>' +
    '<div class="grow"><div class="t1 ell">مشتريات ' + p.no + ' · ' + esc(p.supplierName) + '</div>' +
    '<div class="t2">' + fmtDT(p.at) + ' · ' + p.lines.length + ' صنف</div></div>' +
    '<div class="b">' + money(p.total) + '</div></div>';
}
function purchases() {
  const list = state.purchases.slice().sort((a, b) => b.at.localeCompare(a.at));
  const total = n2(list.reduce((a, p) => a + Number(p.total || 0), 0));
  const body = '<div class="card"><div class="rowb"><span class="sm">' + list.length + ' عملية شراء</span><span class="b">' + money(total) + '</span></div></div>' +
    '<div class="card p0">' + (list.length ? list.slice(0, 100).map(purchaseRow).join('') : '<div class="empty"><div class="big">' + svg('truck') + '</div>مفيش مشتريات مسجلة</div>') + '</div>' +
    '<button class="btn btn-primary btn-block" data-act="newPurchase">' + svg('plus') + ' شراء جديد</button>';
  return { title: 'المشتريات', sub: 'فواتير الشراء من الموردين', body };
}
function purchaseNew() {
  const q = ui.purchase.q.trim();
  let list = q ? state.items.filter(i => matchItem(i, q)) : state.items.slice().sort((a, b) => (b.lastPurchasedAt || '').localeCompare(a.lastPurchasedAt || '')).slice(0, 15);
  list = list.slice(0, 25);
  const sup = ui.purchase.supplierId ? supplierById(ui.purchase.supplierId) : null;
  const total = n2(ui.purchase.lines.reduce((a, l) => a + l.qty * l.cost, 0));

  const lineRows = ui.purchase.lines.map((l, idx) => {
    const it = itemById(l.itemId) || { nameAr: '—' };
    const sp = sup ? supplierPrice(l.itemId, sup.id) : null;
    return '<div class="cartline"><div class="grow"><div class="b" style="font-size:14px">' + esc(it.nameAr) + '</div>' +
      '<div class="xs">آخر سعر شراء: ' + money(it.cost || 0) + (sp ? ' · من ' + esc(sup.name) + ': ' + money(sp.price) : '') + '</div>' +
      '<div class="rowc" style="margin-top:6px"><div class="qtybox"><button data-act="purQty" data-arg="' + idx + ':-1">−</button><span>' + l.qty + '</span><button data-act="purQty" data-arg="' + idx + ':1">+</button></div>' +
      '<input class="input" style="min-height:38px;width:100px;padding:6px 8px" inputmode="decimal" data-input="purCost" data-arg="' + idx + '" value="' + l.cost + '" placeholder="سعر الشراء"></div></div>' +
      '<div style="text-align:left"><div class="b">' + money(l.qty * l.cost) + '</div><button class="btn btn-xs btn-danger" data-act="purDel" data-arg="' + idx + '">حذف</button></div></div>';
  }).join('');

  const body =
    '<div class="card"><div class="card-t">المورد</div><button class="btn btn-block" style="justify-content:space-between" data-act="pickSupplier"><span>' + (sup ? esc(sup.name) : 'اختار المورد') + '</span><span class="sm">تغيير ›</span></button>' +
    (sup ? '<div class="xs mt8">عليه ليك ' + money(supplierBalance(sup.id)) + '</div>' : '') + '</div>' +
    (ui.purchase.lines.length ? '<div class="card"><div class="card-t">الأصناف المضافة</div>' + lineRows + '</div>' : '') +
    '<div class="search"><span class="sic">' + svg('search') + '</span><input class="input" data-input="purSearch" placeholder="دور على الصنف بالاسم أو رقم القطعة" value="' + esc(ui.purchase.q) + '"></div>' +
    '<div class="card p0">' + (list.length ? list.map(i => {
      const sp = sup ? supplierPrice(i.id, sup.id) : null;
      return '<div class="prod"><div class="grow" data-act="purAdd" data-arg="' + i.id + '"><div class="nm">' + esc(i.nameAr) + '</div>' +
        '<div class="meta">' + (i.partNo ? code(i.partNo) + ' · ' : '') + 'متاح ' + (i.qty || 0) + ' · آخر شراء ' + money(i.cost || 0) + (sp ? ' · المورد ' + money(sp.price) : '') + '</div></div>' +
        '<button class="addbtn" data-act="purAdd" data-arg="' + i.id + '">+</button></div>';
    }).join('') : '<div class="empty">' + (q ? 'مفيش صنف بالاسم ده' : 'مفيش أصناف') + '<div class="mt12"><button class="btn btn-sm btn-primary" data-act="quickItem" data-arg="' + esc(q) + '">+ صنف جديد "' + esc(q || '') + '"</button></div></div>') + '</div>' +
    '<div class="totalbox"><span>إجمالي الشراء</span><span class="tv">' + money(total) + '</span></div>' +
    '<div class="field mt12"><label>المدفوع للمورد دلوقتي (الباقي يتحسب عليه)</label><input class="input" data-input="purPaid" inputmode="decimal" value="' + (ui.purchase.paid === '' ? total : ui.purchase.paid) + '"></div>' +
    '<button class="btn btn-primary btn-block" data-act="savePurchase">حفظ فاتورة الشراء</button>';
  return { title: 'شراء جديد', sub: 'إضافة أصناف للمخزن', body, back: true };
}
function supplierPrice(itemId, supplierId) {
  let last = null;
  state.purchases.filter(p => p.supplierId === supplierId).forEach(p => {
    p.lines.forEach(l => { if (l.itemId === itemId && (!last || p.at > last.at)) last = { price: l.cost, at: p.at }; });
  });
  return last;
}
INPUTS.purSearch = el => {
  ui.purchase.q = el.value; render();
  const i = $('[data-input=purSearch]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
};
INPUTS.purCost = el => {
  const idx = Number(el.dataset.arg); const l = ui.purchase.lines[idx]; if (!l) return;
  l.cost = Number(el.value) || 0; save();
  const tb = $('.totalbox .tv'); if (tb) tb.textContent = money(n2(ui.purchase.lines.reduce((a, x) => a + x.qty * x.cost, 0)));
};
INPUTS.purPaid = el => { ui.purchase.paid = el.value; };
ACT.purAdd = id => {
  const it = itemById(id); if (!it) return;
  const line = ui.purchase.lines.find(l => l.itemId === id);
  if (line) line.qty++; else ui.purchase.lines.push({ itemId: id, qty: 1, cost: Number(it.cost) || 0 });
  save(); render(); toast(it.nameAr + ' اتضاف', 'ok');
};
ACT.purQty = arg => {
  const [idx, d] = arg.split(':').map(Number);
  const l = ui.purchase.lines[idx]; if (!l) return;
  l.qty += d; if (l.qty <= 0) ui.purchase.lines.splice(idx, 1);
  save(); render();
};
ACT.purDel = idx => { ui.purchase.lines.splice(Number(idx), 1); save(); render(); };
ACT.pickSupplier = () => {
  const list = state.suppliers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  sheet({
    title: 'اختار المورد',
    body: (list.length ? list.map(s => '<div class="lrow" style="padding:12px 4px" data-act="setSupplier" data-arg="' + s.id + '"><div class="grow"><div class="t1">' + esc(s.name) + '</div><div class="t2">' + esc(s.phone || '') + ' · عليه ليك ' + money(supplierBalance(s.id)) + '</div></div><span class="chev">‹</span></div>').join('') : '<div class="sm">مفيش موردين مسجلين</div>') +
      '<button class="btn btn-sm btn-block mt12" data-act="addSupplier">+ مورد جديد</button>',
    footer: '<button class="btn" data-act="closeSheet">قفل</button>'
  });
};
ACT.setSupplier = id => { ui.purchase.supplierId = id; closeSheet(); render(); };
function addSupplierSheet(after) {
  sheet({
    title: 'مورد جديد',
    body: '<form data-form="newSupplier"><div class="field"><label>اسم المورد *</label><input class="input" name="name" required></div>' +
      '<div class="field"><label>التليفون</label><input class="input" name="phone" inputmode="tel"></div>' +
      '<div class="field"><label>ملاحظات</label><input class="input" name="note"></div>' +
      '<button class="btn btn-primary btn-block" type="submit">حفظ المورد</button></form>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button>'
  });
  window._afterNewSupplier = after;
}
FORMS.newSupplier = f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const s = { id: uid('sp'), name: d.name.trim(), phone: (d.phone || '').trim(), note: (d.note || '').trim(), createdAt: nowISO() };
  state.suppliers.push(s); save(); closeSheet(); toast('تم إضافة المورد', 'ok');
  if (window._afterNewSupplier) { window._afterNewSupplier(s); window._afterNewSupplier = null; } else render();
};
ACT.addSupplier = () => { closeSheet(); setTimeout(() => addSupplierSheet(s => { ui.purchase.supplierId = s.id; render(); }), 120); };
ACT.quickItem = name => {
  ui.newItem = { nameAr: name || '', group: '', altType: 'original' };
  ui.itemPhoto = null;
  go('itemNew');
};
ACT.savePurchase = () => {
  if (!ui.purchase.lines.length) return toast('ضيف أصناف للشراء الأول', 'bad');
  if (!ui.purchase.supplierId) return toast('اختار المورد', 'bad');
  const sup = supplierById(ui.purchase.supplierId);
  const total = n2(ui.purchase.lines.reduce((a, l) => a + l.qty * l.cost, 0));
  const paid = Math.min(total, Math.max(0, ui.purchase.paid === '' ? total : Number(ui.purchase.paid) || 0));
  state.counters.purchase = (state.counters.purchase || 500) + 1;
  const p = {
    id: uid('p'), no: state.counters.purchase, at: nowISO(), supplierId: sup.id, supplierName: sup.name,
    userId: curUser.id, userName: curUser.name, paid,
    lines: ui.purchase.lines.map(l => { const it = itemById(l.itemId); return { itemId: it.id, nameAr: it.nameAr, partNo: it.partNo || '', qty: l.qty, cost: l.cost }; }),
    total
  };
  p.lines.forEach(l => { const it = itemById(l.itemId); if (it) { it.qty = n2(Number(it.qty) + l.qty); it.cost = l.cost; it.lastPurchasedAt = p.at; } });
  state.purchases.push(p);
  saveNow();
  ui.purchase = { lines: [], q: '', supplierId: null, paid: '' };
  toast('تم حفظ فاتورة الشراء ' + p.no, 'ok');
  go('purchase/' + p.id);
};
function purchase() {
  const p = state.purchases.find(x => x.id === route.id);
  if (!p) return { title: 'مشتريات', body: '<div class="card">الفاتورة مش موجودة.</div>', back: true };
  const body = '<div class="card"><div class="rowb"><div><div class="b" style="font-size:18px">مشتريات ' + p.no + '</div><div class="xs">' + fmtDT(p.at) + ' · ' + esc(p.userName || '') + '</div></div>' +
    '<span class="badge blue">' + esc(p.supplierName) + '</span></div>' +
    '<div class="mt12">' + p.lines.map(l => '<div class="kv"><span class="k">' + esc(l.nameAr) + ' × ' + l.qty + ' × ' + money(l.cost) + '</span><span class="v">' + money(l.qty * l.cost) + '</span></div>').join('') + '</div>' +
    '<div class="kv mt12"><span class="k">الإجمالي</span><span class="v">' + money(p.total) + '</span></div>' +
    '<div class="kv"><span class="k">المدفوع</span><span class="v">' + money(p.paid) + '</span></div>' +
    '<div class="kv"><span class="k">الباقي للمورد</span><span class="v" style="color:var(--danger)">' + money(n2(p.total - p.paid)) + '</span></div>' +
    '</div>' +
    '<button class="btn btn-block" data-act="go" data-arg="supplier/' + p.supplierId + '">حساب المورد</button>';
  return { title: 'مشتريات ' + p.no, sub: p.supplierName, body, back: true };
}

/* ============================================================
   الموردين والعملاء
   ============================================================ */
function partyRow(o, kind) {
  const bal = kind === 'supplier' ? supplierBalance(o.id) : customerBalance(o.id);
  const lbl = kind === 'supplier' ? (bal > 0 ? 'عليه ليك' : 'لك عنده') : (bal > 0 ? 'عليه' : 'ليه');
  return '<div class="lrow" data-act="go" data-arg="' + (kind === 'supplier' ? 'supplier/' : 'customer/') + o.id + '">' +
    '<div class="avatar" style="background:' + (kind === 'supplier' ? '#1e293b' : '#0f766e') + '">' + esc((o.name || '?').slice(0, 1)) + '</div>' +
    '<div class="grow"><div class="t1 ell">' + esc(o.name) + '</div><div class="t2">' + esc(o.phone || '') + (o.type === 'workshop' ? ' · ورشة' : '') + '</div></div>' +
    '<div style="text-align:left"><div class="b ' + (bal > 0 ? '' : 'sm') + '">' + money(Math.abs(bal)) + '</div><div class="xs">' + (bal === 0 ? 'مسدد' : lbl) + '</div></div></div>';
}
function customers() {
  const list = state.customers.slice().sort((a, b) => customerBalance(b.id) - customerBalance(a.id));
  const recv = totalReceivables();
  const body = '<div class="stats"><div class="stat wide"><div class="k">إجمالي المستحق على العملاء</div><div class="v gold">' + money(recv) + '</div><div class="xs">' + list.filter(c => customerBalance(c.id) > 0).length + ' عميل عليه فلوس</div></div></div>' +
    '<div class="card p0">' + (list.length ? list.map(c => partyRow(c, 'customer')).join('') : '<div class="empty"><div class="big">' + svg('users') + '</div>مفيش عملاء مسجلين</div>') + '</div>' +
    '<button class="btn btn-primary btn-block" data-act="addCustomer">' + svg('plus') + ' عميل جديد</button>';
  return { title: 'العملاء', sub: state.customers.length + ' عميل', body };
}
function suppliers() {
  const list = state.suppliers.slice().sort((a, b) => supplierBalance(b.id) - supplierBalance(a.id));
  const body = '<div class="stats"><div class="stat wide"><div class="k">إجمالي المستحق للموردين</div><div class="v bad">' + money(totalPayables()) + '</div><div class="xs">' + list.filter(s => supplierBalance(s.id) > 0).length + ' مورد ليه فلوس</div></div></div>' +
    '<div class="card p0">' + (list.length ? list.map(s => partyRow(s, 'supplier')).join('') : '<div class="empty"><div class="big">' + svg('box') + '</div>مفيش موردين</div>') + '</div>' +
    '<button class="btn btn-primary btn-block" data-act="addSupplier">' + svg('plus') + ' مورد جديد</button>';
  return { title: 'الموردين', sub: state.suppliers.length + ' مورد', body };
}
function customer() {
  const c = customerById(route.id);
  if (!c) return { title: 'عميل', body: '<div class="card">العميل مش موجود.</div>', back: true };
  const salesL = customerSales(c.id).sort((a, b) => b.at.localeCompare(a.at));
  const pays = state.payments.filter(p => p.party === 'customer' && p.partyId === c.id).sort((a, b) => b.at.localeCompare(a.at));
  const bal = customerBalance(c.id);
  const rows = salesL.map(s => '<div class="lrow" style="padding:11px 0" data-act="go" data-arg="invoice/' + s.id + '"><div class="grow"><div class="t1">فاتورة ' + s.no + '</div><div class="t2">' + fmtDT(s.at) + ' · ' + (s.type === 'credit' ? 'آجل' : 'نقدي') + '</div></div><div class="b">' + money(saleTotal(s)) + '</div></div>').join('') +
    pays.map(p => '<div class="lrow" style="padding:11px 0;cursor:default"><div class="grow"><div class="t1" style="color:var(--ok)">تحصيل</div><div class="t2">' + fmtDT(p.at) + (p.note ? ' · ' + esc(p.note) : '') + '</div></div><div class="b" style="color:var(--ok)">-' + money(p.amount) + '</div></div>').join('');
  const body = '<div class="card"><div class="rowb"><div><div class="b" style="font-size:18px">' + esc(c.name) + '</div><div class="xs">' + esc(c.phone || '') + (c.type === 'workshop' ? ' · ورشة' : '') + '</div></div>' +
    '<div style="text-align:left"><div class="xs">الرصيد</div><div class="b" style="font-size:18px;color:' + (bal > 0 ? 'var(--danger)' : 'var(--ok)') + '">' + money(Math.abs(bal)) + '</div><div class="xs">' + (bal > 0 ? 'عليه' : bal < 0 ? 'ليه' : 'مسدد') + '</div></div></div>' +
    '<div class="btnrow">' + (isOwner() ? '<button class="btn btn-primary" data-act="collect" data-arg="' + c.id + '">تحصيل دفعة</button>' : '') +
    '<button class="btn" data-act="waStatement" data-arg="' + c.id + '">' + svg('wa') + ' كشف حساب</button></div></div>' +
    '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">كشف الحساب</div>' + (rows || '<div class="empty">مفيش حركات</div>') + '</div>';
  return { title: 'حساب عميل', sub: c.name, body, back: true };
}
function supplier() {
  const s = supplierById(route.id);
  if (!s) return { title: 'مورد', body: '<div class="card">المورد مش موجود.</div>', back: true };
  const purs = supplierPurchases(s.id).sort((a, b) => b.at.localeCompare(a.at));
  const pays = state.payments.filter(p => p.party === 'supplier' && p.partyId === s.id).sort((a, b) => b.at.localeCompare(a.at));
  const bal = supplierBalance(s.id);
  const rows = purs.map(p => '<div class="lrow" style="padding:11px 0" data-act="go" data-arg="purchase/' + p.id + '"><div class="grow"><div class="t1">مشتريات ' + p.no + '</div><div class="t2">' + fmtDT(p.at) + ' · ' + p.lines.length + ' صنف</div></div><div class="b">' + money(p.total) + '</div></div>').join('') +
    pays.map(p => '<div class="lrow" style="padding:11px 0;cursor:default"><div class="grow"><div class="t1" style="color:var(--ok)">دفعة</div><div class="t2">' + fmtDT(p.at) + (p.note ? ' · ' + esc(p.note) : '') + '</div></div><div class="b" style="color:var(--ok)">-' + money(p.amount) + '</div></div>').join('');
  const body = '<div class="card"><div class="rowb"><div><div class="b" style="font-size:18px">' + esc(s.name) + '</div><div class="xs">' + esc(s.phone || '') + '</div></div>' +
    '<div style="text-align:left"><div class="xs">عليه ليك</div><div class="b" style="font-size:18px;color:' + (bal > 0 ? 'var(--danger)' : 'var(--ok)') + '">' + money(Math.abs(bal)) + '</div></div></div>' +
    '<div class="btnrow"><button class="btn btn-primary" data-act="paySupplier" data-arg="' + s.id + '">تسجيل دفعة</button></div></div>' +
    '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">كشف الحساب</div>' + (rows || '<div class="empty">مفيش حركات</div>') + '</div>';
  return { title: 'حساب مورد', sub: s.name, body, back: true };
}
ACT.collect = id => paymentSheet('customer', id);
ACT.paySupplier = id => paymentSheet('supplier', id);
function paymentSheet(party, id) {
  const obj = party === 'customer' ? customerById(id) : supplierById(id);
  const bal = party === 'customer' ? customerBalance(id) : supplierBalance(id);
  sheet({
    title: party === 'customer' ? 'تحصيل من ' + obj.name : 'دفعة لـ ' + obj.name,
    body: '<div class="field"><label>المبلغ</label><input class="input" id="payAmt" inputmode="decimal" placeholder="0"></div>' +
      '<div class="field"><label>ملاحظة</label><input class="input" id="payNote" placeholder="مثال: دفعة نقدية"></div>' +
      '<div class="xs">الرصيد الحالي: ' + money(bal) + '</div>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="paySave">حفظ</button>',
    onOpen: () => {
      $('#paySave').onclick = () => {
        const amt = Number($('#payAmt').value) || 0;
        if (amt <= 0) return toast('اكتب مبلغ صحيح', 'bad');
        state.payments.push({ id: uid('pay'), at: nowISO(), party, partyId: id, amount: amt, note: $('#payNote').value.trim(), userId: curUser.id, userName: curUser.name });
        saveNow(); closeSheet(); render(); toast('تم تسجيل الدفعة', 'ok');
      };
    }
  });
}
ACT.waStatement = id => {
  const c = customerById(id);
  const salesL = customerSales(id).sort((a, b) => a.at.localeCompare(b.at));
  let t = '*كشف حساب ' + c.name + '*\n' + state.shop.name + '\n----------------\n';
  salesL.forEach(s => { t += fmtDate(s.at) + ' · فاتورة ' + s.no + ' · ' + fmtN(saleTotal(s)) + ' ج.م\n'; });
  t += '----------------\nالمستحق: ' + fmtN(customerBalance(id)) + ' ج.م';
  let phone = digits(c.phone); if (phone.startsWith('0')) phone = '20' + phone.slice(1);
  const a = document.createElement('a'); a.href = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(t); a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
};

/* ============================================================
   المصروفات
   ============================================================ */
const EXP_CATS = ['إيجار', 'كهرباء ومياه', 'مرتبات', 'نقل وشحن', 'أدوات ومستهلكات', 'صيانة', 'تليفون وإنترنت', 'أخرى'];
function expenses() {
  const m0 = monthStart();
  const monthList = state.expenses.filter(e => e.at >= m0).sort((a, b) => b.at.localeCompare(a.at));
  const all = state.expenses.slice().sort((a, b) => b.at.localeCompare(a.at));
  const mTotal = n2(monthList.reduce((a, e) => a + Number(e.amount || 0), 0));
  const body = '<div class="stats"><div class="stat wide"><div class="k">مصروفات الشهر</div><div class="v bad">' + money(mTotal) + '</div><div class="xs">' + monthList.length + ' مصروف</div></div></div>' +
    '<button class="btn btn-primary btn-block" data-act="addExpense">' + svg('plus') + ' مصروف جديد</button>' +
    '<div class="card p0 mt12">' + (all.length ? all.slice(0, 100).map(e => '<div class="lrow" style="cursor:default"><div class="thumb">' + svg('wallet') + '</div><div class="grow"><div class="t1">' + esc(e.cat) + '</div><div class="t2">' + fmtDT(e.at) + (e.note ? ' · ' + esc(e.note) : '') + '</div></div><div class="b" style="color:var(--danger)">' + money(e.amount) + '</div></div>').join('') : '<div class="empty"><div class="big">' + svg('wallet') + '</div>مفيش مصروفات مسجلة</div>') + '</div>';
  return { title: 'المصروفات', sub: 'مصاريف المحل', body };
}
ACT.addExpense = () => {
  sheet({
    title: 'مصروف جديد',
    body: '<div class="field"><label>النوع</label><select class="input" id="expCat">' + EXP_CATS.map(c => '<option>' + c + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>المبلغ</label><input class="input" id="expAmt" inputmode="decimal" placeholder="0"></div>' +
      '<div class="field"><label>ملاحظة</label><input class="input" id="expNote"></div>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="expSave">حفظ</button>',
    onOpen: () => {
      $('#expSave').onclick = () => {
        const amt = Number($('#expAmt').value) || 0;
        if (amt <= 0) return toast('اكتب مبلغ صحيح', 'bad');
        state.expenses.push({ id: uid('ex'), at: nowISO(), cat: $('#expCat').value, amount: amt, note: $('#expNote').value.trim(), userId: curUser.id });
        saveNow(); closeSheet(); render(); toast('تم تسجيل المصروف', 'ok');
      };
    }
  });
};

/* ============================================================
   الحسابات
   ============================================================ */
function accounts() {
  const m0 = monthStart();
  const mp = profitBetween(m0, nowISO());
  const purchM = state.purchases.filter(p => p.at >= m0).reduce((a, p) => a + Number(p.total || 0), 0);
  const recv = totalReceivables(), pay = totalPayables();
  const debtors = state.customers.filter(c => customerBalance(c.id) > 0).sort((a, b) => customerBalance(b.id) - customerBalance(a.id)).slice(0, 5);
  const body = '<div class="stats">' +
    '<div class="stat"><div class="k">مبيعات الشهر</div><div class="v">' + money(mp.rev) + '</div><div class="xs">' + mp.count + ' فاتورة</div></div>' +
    '<div class="stat"><div class="k">تكلفة المبيعات</div><div class="v">' + money(mp.cogs) + '</div><div class="xs">سعر شراء القطع المبيعة</div></div>' +
    '<div class="stat"><div class="k">مصروفات الشهر</div><div class="v bad">' + money(mp.exp) + '</div></div>' +
    '<div class="stat"><div class="k">صافي ربح الشهر</div><div class="v ' + (mp.profit >= 0 ? 'ok' : 'bad') + '">' + money(mp.profit) + '</div></div>' +
    '<div class="stat"><div class="k">مشتريات الشهر</div><div class="v">' + money(purchM) + '</div></div>' +
    '<div class="stat"><div class="k">قيمة المخزن</div><div class="v">' + money(stockValue()) + '</div><div class="xs">' + state.items.length + ' صنف</div></div>' +
    '</div>' +
    '<div class="card"><div class="card-t">الأرصدة</div>' +
    '<div class="kv"><span class="k">مستحق على العملاء</span><span class="v" style="color:var(--danger)">' + money(recv) + '</span></div>' +
    '<div class="kv"><span class="k">مستحق للموردين</span><span class="v">' + money(pay) + '</span></div>' +
    '<div class="kv"><span class="k">صافي المركز (لك − عليك)</span><span class="v">' + money(n2(recv - pay + stockValue())) + '</span></div>' +
    '</div>' +
    (debtors.length ? '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">أكبر العملاء مديونية</div>' + debtors.map(c => partyRow(c, 'customer')).join('') + '</div>' : '') +
    '<div class="gridmenu"><div class="menu-item" data-act="go" data-arg="expenses">' + svg('wallet') + '<span>المصروفات</span></div>' +
    '<div class="menu-item" data-act="go" data-arg="reports">' + svg('chart') + '<span>التقارير</span></div>' +
    '<div class="menu-item" data-act="go" data-arg="customers">' + svg('users') + '<span>العملاء</span></div>' +
    '<div class="menu-item" data-act="go" data-arg="suppliers">' + svg('box') + '<span>الموردين</span></div></div>';
  return { title: 'الحسابات', sub: 'الأرباح والأرصدة', body };
}

/* ============================================================
   التقارير
   ============================================================ */
function periodRange(p) {
  if (p === 'today') return [dayStart(), nowISO()];
  if (p === 'month') return [monthStart(), nowISO()];
  if (p === '30') return [daysAgo(30), nowISO()];
  return ['2000-01-01T00:00:00.000Z', nowISO()];
}
function reports() {
  const [from, to] = periodRange(ui.report.period);
  const salesIn = state.sales.filter(s => s.at >= from && s.at < to);
  const p = profitBetween(from, to);
  const tabs = [['top', 'الأكثر مبيعًا'], ['profit', 'ربح الأصناف'], ['monthly', 'الربح الشهري'], ['dead', 'أصناف راكدة']];
  let inner = '';

  if (ui.report.tab === 'top') {
    const map = {};
    salesIn.forEach(s => s.lines.forEach(l => {
      const net = (l.qty || 0) - (l.returned || 0);
      if (!map[l.itemId]) map[l.itemId] = { name: l.nameAr, qty: 0, rev: 0 };
      map[l.itemId].qty += net; map[l.itemId].rev += net * (Number(l.price) || 0);
    }));
    const arr = Object.values(map).sort((a, b) => b.qty - a.qty).slice(0, 15);
    const max = Math.max(1, ...arr.map(a => a.qty));
    inner = arr.length ? arr.map((a, i) => '<div style="padding:9px 0;border-bottom:1px dashed var(--line)"><div class="rowb"><span class="b" style="font-size:14px">' + (i + 1) + '. ' + esc(a.name) + '</span><span class="sm">' + a.qty + ' قطعة · ' + money(a.rev) + '</span></div><div class="bar"><i style="width:' + Math.round(a.qty / max * 100) + '%"></i></div></div>').join('') : '<div class="empty">مفيش مبيعات في الفترة دي</div>';
  } else if (ui.report.tab === 'profit') {
    const map = {};
    salesIn.forEach(s => s.lines.forEach(l => {
      const net = (l.qty || 0) - (l.returned || 0);
      if (!map[l.itemId]) map[l.itemId] = { name: l.nameAr, qty: 0, rev: 0, cost: 0 };
      map[l.itemId].qty += net; map[l.itemId].rev += net * (Number(l.price) || 0); map[l.itemId].cost += net * (Number(l.cost) || 0);
    }));
    const arr = Object.values(map).map(a => ({ ...a, profit: n2(a.rev - a.cost), margin: a.rev ? Math.round((a.rev - a.cost) / a.rev * 100) : 0 })).sort((a, b) => b.profit - a.profit).slice(0, 20);
    inner = arr.length ? arr.map(a => '<div class="kv"><span class="k">' + esc(a.name) + ' <span class="xs">(' + a.qty + ' × · ' + a.margin + '%)</span></span><span class="v" style="color:' + (a.profit >= 0 ? 'var(--ok)' : 'var(--danger)') + '">' + money(a.profit) + '</span></div>').join('') : '<div class="empty">مفيش بيانات</div>';
  } else if (ui.report.tab === 'monthly') {
    const months = [];
    const d = new Date(); d.setDate(1);
    for (let i = 5; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); months.push(x.getFullYear() + '-' + pad2(x.getMonth() + 1)); }
    const data = months.map(mk => {
      const s = state.sales.filter(s => s.at.slice(0, 7) === mk);
      const rev = n2(s.reduce((a, x) => a + saleTotal(x), 0));
      const cogs = n2(s.reduce((a, x) => a + saleCost(x), 0));
      const exp = n2(state.expenses.filter(e => e.at.slice(0, 7) === mk).reduce((a, e) => a + Number(e.amount || 0), 0));
      return { mk, rev, cogs, exp, profit: n2(rev - cogs - exp), count: s.length };
    });
    const max = Math.max(1, ...data.map(x => Math.abs(x.profit)));
    inner = data.map(x => '<div style="padding:9px 0;border-bottom:1px dashed var(--line)"><div class="rowb"><span class="b">' + monthLabel(x.mk) + '</span><span class="b" style="color:' + (x.profit >= 0 ? 'var(--ok)' : 'var(--danger)') + '">' + money(x.profit) + '</span></div>' +
      '<div class="bar"><i style="width:' + Math.round(Math.abs(x.profit) / max * 100) + '%;' + (x.profit < 0 ? 'background:var(--danger)' : '') + '"></i></div>' +
      '<div class="xs" style="margin-top:4px">مبيعات ' + money(x.rev) + ' · تكلفة ' + money(x.cogs) + ' · مصروفات ' + money(x.exp) + '</div></div>').join('');
  } else {
    const N = 60;
    const arr = state.items.filter(i => Number(i.qty) > 0 && (!i.lastSoldAt || i.lastSoldAt < daysAgo(N)))
      .sort((a, b) => (Number(b.qty) * Number(b.cost || 0)) - (Number(a.qty) * Number(a.cost || 0))).slice(0, 30);
    const cap = n2(arr.reduce((a, i) => a + Number(i.qty) * Number(i.cost || 0), 0));
    inner = '<div class="card" style="margin:0 0 10px"><div class="xs">رأس مال متحبس في أصناف مش بتتحرك (أكتر من ' + N + ' يوم)</div><div class="b" style="font-size:18px">' + money(cap) + '</div></div>' +
      (arr.length ? arr.map(i => '<div class="kv"><span class="k">' + esc(i.nameAr) + ' <span class="xs">(' + (i.lastSoldAt ? 'آخر بيع ' + fmtDate(i.lastSoldAt) : 'متباعش أبدًا') + ')</span></span><span class="v">' + (i.qty || 0) + ' × ' + money(i.cost || 0) + '</span></div>').join('') : '<div class="empty">كل الأصناف بتتحرك، تمام</div>');
  }

  const body = '<div class="seg" style="margin-bottom:10px">' +
    [['today', 'النهاردة'], ['month', 'الشهر'], ['30', '30 يوم'], ['all', 'الكل']].map(([k, t]) => '<button class="' + (ui.report.period === k ? 'on' : '') + '" data-act="repPeriod" data-arg="' + k + '">' + t + '</button>').join('') + '</div>' +
    '<div class="stats"><div class="stat"><div class="k">مبيعات</div><div class="v">' + money(p.rev) + '</div><div class="xs">' + p.count + ' فاتورة</div></div>' +
    '<div class="stat"><div class="k">صافي ربح</div><div class="v ' + (p.profit >= 0 ? 'ok' : 'bad') + '">' + money(p.profit) + '</div><div class="xs">بعد التكلفة والمصروفات</div></div></div>' +
    '<div class="grid2" style="margin-bottom:12px">' + tabs.map(([k, t]) => '<button class="chip ' + (ui.report.tab === k ? 'on' : '') + '" data-act="repTab" data-arg="' + k + '" style="justify-content:center">' + t + '</button>').join('') + '</div>' +
    '<div class="card">' + inner + '</div>';
  return { title: 'التقارير', sub: 'مبيعات وأرباح ومخزون', body };
}
ACT.repPeriod = p => { ui.report.period = p; render(); };
ACT.repTab = t => { ui.report.tab = t; render(); };

/* ============================================================
   الإعدادات
   ============================================================ */
function settings() {
  const o = isOwner();
  const users = state.users.map(u => '<div class="lrow" style="cursor:default"><div class="avatar">' + esc((u.name || '?').slice(0, 1)) + '</div>' +
    '<div class="grow"><div class="t1">' + esc(u.name) + ' ' + (u.id === curUser.id ? '<span class="badge blue">أنت</span>' : '') + (u.active === false ? ' <span class="badge grey">موقوف</span>' : '') + '</div>' +
    '<div class="t2">' + esc(u.username) + ' · ' + (u.role === 'owner' ? 'مالك' : 'كاشير') + '</div></div>' +
    '<div class="rowc"><button class="btn btn-xs" data-act="resetPw" data-arg="' + u.id + '">كلمة السر</button>' +
    (u.id !== curUser.id ? '<button class="btn btn-xs ' + (u.active === false ? 'btn-ok' : 'btn-danger') + '" data-act="toggleUser" data-arg="' + u.id + '">' + (u.active === false ? 'تشغيل' : 'إيقاف') + '</button>' : '') +
    '</div></div>').join('');

  const body = '<div class="card"><div class="card-t">بيانات المحل</div>' +
    '<form data-form="shopSave">' +
    '<div class="field"><label>اسم المحل (يظهر في الفاتورة)</label><input class="input" name="name" value="' + esc(state.shop.name || '') + '" required></div>' +
    '<div class="grid2"><div class="field"><label>التليفون</label><input class="input" name="phone" value="' + esc(state.shop.phone || '') + '" inputmode="tel"></div>' +
    '<div class="field"><label>العنوان</label><input class="input" name="address" value="' + esc(state.shop.address || '') + '"></div></div>' +
    '<div class="field"><label>عبارة أسفل الفاتورة</label><input class="input" name="note" value="' + esc(state.shop.note || '') + '"></div>' +
    '<button class="btn btn-primary btn-block" type="submit">حفظ بيانات المحل</button></form></div>' +

    '<div class="card p0"><div class="card-t" style="padding:14px 14px 0">المستخدمين <span class="badge grey">' + state.users.length + '</span></div>' + users +
    '<div style="padding:12px 14px"><button class="btn btn-sm btn-block" data-act="addUser">+ مستخدم جديد (كاشير)</button></div></div>' +

    '<div class="card"><div class="card-t">النسخ الاحتياطي</div>' +
    '<p class="sm" style="margin-bottom:10px">كل البيانات محفوظة على الجهاز ده. نزّل نسخة كل فترة، ولو غيّرت الموبايل استرجعها هنا.</p>' +
    '<div class="btnrow"><button class="btn" data-act="backup">' + svg('down') + ' تنزيل نسخة</button>' +
    '<label class="btn" style="margin:0">' + svg('up') + ' استرجاع<input type="file" accept="application/json,.json" id="restoreIn" style="display:none"></label></div>' +
    '<div class="xs mt8">آخر نسخة: ' + (state.lastBackup ? fmtDT(state.lastBackup) : 'مفيش') + '</div></div>' +

    '<div class="card"><div class="card-t">الشكل</div>' +
    '<div class="seg"><button class="' + (document.body.classList.contains('dark') ? '' : 'on') + '" data-act="theme" data-arg="light">نهاري</button>' +
    '<button class="' + (document.body.classList.contains('dark') ? 'on' : '') + '" data-act="theme" data-arg="dark">ليلي</button></div></div>' +

    '<div class="card"><div class="card-t">عن البرنامج</div>' +
    '<div class="kv"><span class="k">الإصدار</span><span class="v">' + APP_VERSION + '</span></div>' +
    '<div class="kv"><span class="k">كود الجهاز</span><span class="v" dir="ltr" style="font-family:monospace">' + deviceCode().slice(0, 4) + '-' + deviceCode().slice(4) + '</span></div>' +
    '<div class="kv"><span class="k">التفعيل</span><span class="v">' + actLabel() + '</span></div>' +
    '<div class="kv"><span class="k">الحساب</span><span class="v">' + esc(curUser.name) + ' · ' + (o ? 'مالك' : 'كاشير') + '</span></div>' +
    '<div class="kv"><span class="k">عدد الأصناف</span><span class="v">' + state.items.length + '</span></div>' +
    '<div class="kv"><span class="k">عدد الفواتير</span><span class="v">' + state.sales.length + '</span></div>' +
    '<button class="btn btn-sm btn-danger btn-block mt12" data-act="logout">تسجيل الخروج</button></div>';
  return { title: 'الإعدادات', sub: 'المحل والمستخدمين والنسخ', body };
}
FORMS.shopSave = f => {
  const d = Object.fromEntries(new FormData(f).entries());
  state.shop.name = d.name.trim(); state.shop.phone = (d.phone || '').trim();
  state.shop.address = (d.address || '').trim(); state.shop.note = (d.note || '').trim();
  save(); toast('تم حفظ بيانات المحل', 'ok'); render();
};
ACT.addUser = () => {
  sheet({
    title: 'مستخدم جديد',
    body: '<form data-form="newUser"><div class="field"><label>الاسم</label><input class="input" name="name" required></div>' +
      '<div class="field"><label>اسم المستخدم</label><input class="input" name="username" autocapitalize="none" required></div>' +
      '<div class="field"><label>كلمة السر (6 حروف أو أكتر)</label><input class="input" name="password" type="password" minlength="6" required></div>' +
      '<div class="field"><label>الصلاحية</label><select class="input" name="role"><option value="cashier">كاشير (بيع بس، من غير أسعار شراء أو أرباح)</option><option value="owner">مالك (كل حاجة)</option></select></div>' +
      '<button class="btn btn-primary btn-block" type="submit">إضافة المستخدم</button></form>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button>'
  });
};
FORMS.newUser = async f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const un = d.username.trim().toLowerCase();
  if (state.users.some(u => u.username === un)) return toast('اسم المستخدم مستخدم قبل كده', 'bad');
  if (d.password.length < 6) return toast('كلمة السر قصيرة', 'bad');
  const btn = f.querySelector('button'); btn.disabled = true;
  const h = await mkHash(d.password);
  state.users.push({ id: uid('u'), name: d.name.trim(), username: un, role: d.role, salt: h.salt, hash: h.hash, alg: h.alg, active: true, createdAt: nowISO() });
  save(); closeSheet(); render(); toast('تم إضافة المستخدم', 'ok');
};
ACT.resetPw = id => {
  const u = state.users.find(x => x.id === id);
  sheet({
    title: 'كلمة سر جديدة: ' + u.name,
    body: '<div class="field"><label>كلمة السر الجديدة</label><input class="input" id="npw" type="password" minlength="6"></div>',
    footer: '<button class="btn" data-act="closeSheet">إلغاء</button><button class="btn btn-primary" id="npwSave">حفظ</button>',
    onOpen: () => {
      $('#npwSave').onclick = async () => {
        const v = $('#npw').value;
        if (v.length < 6) return toast('كلمة السر قصيرة', 'bad');
        const h = await mkHash(v);
        u.salt = h.salt; u.hash = h.hash; u.alg = h.alg;
        save(); closeSheet(); toast('تم تغيير كلمة السر', 'ok');
      };
    }
  });
};
ACT.toggleUser = id => {
  const u = state.users.find(x => x.id === id);
  u.active = u.active === false;
  save(); render(); toast(u.active ? 'تم تشغيل الحساب' : 'تم إيقاف الحساب', 'ok');
};
ACT.backup = () => {
  state.lastBackup = nowISO(); saveNow();
  const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'titanium-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('تم تنزيل النسخة الاحتياطية', 'ok'); render();
};
document.addEventListener('change', e => {
  if (!e.target || e.target.id !== 'restoreIn') return;
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const fr = new FileReader();
  fr.onload = () => {
    let obj = null;
    try { obj = JSON.parse(fr.result); } catch (err) {}
    if (!obj || !Array.isArray(obj.items) || !Array.isArray(obj.users)) return toast('الملف مش نسخة احتياطية صحيحة', 'bad');
    confirmBox('استرجاع النسخة؟ البيانات الحالية كلها هتتبدل ببيانات الملف (' + obj.items.length + ' صنف · ' + (obj.sales || []).length + ' فاتورة).', async () => {
      state = migrate(obj); await dbSet(state);
      const s = loadSession();
      const u = s && state.users.find(x => x.id === s.userId && x.active !== false);
      curUser = u || null;
      toast('تم استرجاع البيانات', 'ok');
      go('home'); render();
    }, 'استرجاع');
  };
  fr.readAsText(f);
});
ACT.theme = t => {
  document.body.classList.toggle('dark', t === 'dark');
  state.settings.theme = t; save(); render();
};

/* ============================================================
   حسابي (كاشير)
   ============================================================ */
function account() {
  const body = '<div class="card"><div class="rowc"><div class="avatar" style="width:52px;height:52px;font-size:20px">' + esc((curUser.name || '?').slice(0, 1)) + '</div>' +
    '<div class="grow"><div class="b" style="font-size:17px">' + esc(curUser.name) + '</div><div class="xs">' + esc(curUser.username) + ' · ' + (isOwner() ? 'مالك' : 'كاشير') + '</div></div></div></div>' +
    '<div class="card"><div class="card-t">تغيير كلمة السر</div>' +
    '<form data-form="changePw"><div class="field"><label>كلمة السر الحالية</label><input class="input" name="old" type="password" required></div>' +
    '<div class="field"><label>كلمة السر الجديدة</label><input class="input" name="pw" type="password" minlength="6" required></div>' +
    '<button class="btn btn-primary btn-block" type="submit">تغيير</button></form></div>' +
    '<div class="card"><div class="kv"><span class="k">الإصدار</span><span class="v">' + APP_VERSION + '</span></div>' +
    '<button class="btn btn-sm btn-danger btn-block mt12" data-act="logout">تسجيل الخروج</button></div>';
  return { title: 'حسابي', body };
}
FORMS.changePw = async f => {
  const d = Object.fromEntries(new FormData(f).entries());
  if (!await checkPw(d.old, curUser)) return toast('كلمة السر الحالية غلط', 'bad');
  if (d.pw.length < 6) return toast('كلمة السر الجديدة قصيرة', 'bad');
  const h = await mkHash(d.pw);
  curUser.salt = h.salt; curUser.hash = h.hash; curUser.alg = h.alg;
  save(); f.reset(); toast('تم تغيير كلمة السر', 'ok');
};

/* ============================================================
   الشاشات والتشغيل
   ============================================================ */
/* ============================================================
   تفعيل الجهاز
   ============================================================ */
/* ============================================================
   تفعيل الجهاز - نفس الكود بالظبط في ملف keygen (لازم يفضلوا متطابقين)
   أنواع التفعيل: M = دقيقة · D = يوم · Y = سنة · X = مدى الحياة
   ============================================================ */
const ACT_SECRET = 'TP-TITANIUM-PARTS-2026-K7Q9F3M2XW';
const ACT_ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ACT_EPOCH = Date.UTC(2024, 0, 1);
const ACT_MIN = 60000;

function actSha256(msg) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bytes = [];
  for (let i = 0; i < msg.length; i++) {
    let c = msg.charCodeAt(i);
    if (c < 128) bytes.push(c);
    else if (c < 2048) { bytes.push(192 | (c >> 6), 128 | (c & 63)); }
    else { bytes.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
  }
  const len = bytes.length;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const bits = len * 8;
  bytes.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    const w = new Array(64);
    for (let i = 0; i < 16; i++) {
      w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  const out = [];
  H.forEach(v => { out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); });
  return out;
}

function actB32(bytes) {
  let bits = 0, val = 0, out = '';
  for (let i = 0; i < bytes.length; i++) {
    val = (val << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) { out += ACT_ALPHA[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ACT_ALPHA[(val << (5 - bits)) & 31];
  return out;
}

function actNum(n, len) {
  let s = '';
  for (let i = len - 1; i >= 0; i--) { s += ACT_ALPHA[Math.floor(n / Math.pow(32, i)) % 32]; }
  return s;
}
function actNumDec(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) n = n * 32 + ACT_ALPHA.indexOf(s[i]);
  return n;
}
/* الدقايق من 1 يناير 2024 - ثابت في التطبيق وفي الkeygen */
function actNowMin() { return Math.floor((Date.now() - ACT_EPOCH) / ACT_MIN); }

/* يشيل الشرطات والمسافات ويصلح O/I/L اللي الناس بتغلط فيهم */
function actClean(s) {
  return String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
function actSig(deviceCode, payload) {
  return actB32(actSha256(ACT_SECRET + '|' + deviceCode + '|' + payload)).slice(0, 6);
}
/* يولّد كود تفعيل: dur = M / D / Y / X و expMin = دقايق الانتهاء من 1 يناير 2024 */
function actMake(deviceCode, dur, expMin) {
  const payload = dur + actNum(dur === 'X' ? 0 : expMin, 6);
  return payload + actSig(deviceCode, payload);
}
/* يقرأ ويتحقق من كود التفعيل لجهاز معين */
function actParse(code, deviceCode) {
  const c = actClean(code);
  if (c.length !== 13) return { err: 'كود التفعيل لازم 13 حرف' };
  const dur = c[0], expS = c.slice(1, 7), sig = c.slice(7);
  if ('MDYX'.indexOf(dur) < 0) return { err: 'كود التفعيل غير صحيح' };
  const payload = dur + expS;
  if (actSig(deviceCode, payload) !== sig) return { err: 'الكود ده مش بتاع الجهاز ده' };
  const exp = dur === 'X' ? 0 : actNumDec(expS);
  if (dur !== 'X' && actNowMin() > exp) return { err: 'الكود منتهي' };
  return { dur: dur, exp: exp };
}
function actPretty(code) {
  const c = actClean(code);
  return c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8);
}

/* ---------------- تفعيل الجهاز: الجهاز والحالة والشاشة ---------------- */
const ACT_STORE = 'ti_act_v1', ACT_DID = 'ti_did_v1';

function actRandom(n) {
  const a = new Uint8Array(n);
  if (window.crypto && crypto.getRandomValues) { crypto.getRandomValues(a); }
  else { for (let i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256); }
  return a;
}
function deviceId() {
  let v = null;
  try { v = localStorage.getItem(ACT_DID); } catch (e) {}
  if (!v) {
    v = actB32(actRandom(10)).slice(0, 16);
    try { localStorage.setItem(ACT_DID, v); } catch (e) {}
  }
  return v;
}
function deviceCode() { return actB32(actSha256(deviceId() + '|ti-device')).slice(0, 8); }
function actStored() { try { return JSON.parse(localStorage.getItem(ACT_STORE) || 'null'); } catch (e) { return null; } }

function actState() {
  const a = actStored();
  if (!a || !a.code) return { ok: false, reason: 'none' };
  const p = actParse(a.code, deviceCode());
  if (p.err) return { ok: false, reason: p.err.indexOf('منتهي') >= 0 ? 'expired' : 'bad' };
  const seen = Number(a.seen || 0);
  if (seen && Date.now() < seen - 3 * 86400000) return { ok: false, reason: 'clock' };
  if (Date.now() > seen) {
    a.seen = Date.now();
    try { localStorage.setItem(ACT_STORE, JSON.stringify(a)); } catch (e) {}
  }
  return { ok: true, dur: p.dur, exp: p.exp };
}
function actSave(code) {
  const p = actParse(code, deviceCode());
  if (p.err) return p.err;
  const a = { code: actClean(code), dur: p.dur, exp: p.exp, at: Date.now(), seen: Date.now() };
  try { localStorage.setItem(ACT_STORE, JSON.stringify(a)); } catch (e) { return 'مش قادر أحفظ التفعيل على الجهاز'; }
  return null;
}
function actWhen(exp) { return new Date(ACT_EPOCH + exp * ACT_MIN); }
function actLabel() {
  const s = actState();
  if (!s.ok) return 'غير مفعّل';
  if (s.dur === 'X') return 'مدى الحياة';
  if (s.dur === 'M') return 'ينتهي ' + actWhen(s.exp).toLocaleString('ar-EG');
  return 'ينتهي ' + actWhen(s.exp).toLocaleDateString('ar-EG');
}
function renderActivation() {
  const code = deviceCode();
  const shown = code.slice(0, 4) + '-' + code.slice(4);
  const st = actState();
  let msg = '';
  if (st.reason === 'expired') msg = '<div class="err" style="margin-bottom:12px">الاشتراك انتهى. ابعت كود الجهاز اللي تحت للمورد وهو هيبعتلك كود جديد.</div>';
  else if (st.reason === 'bad') msg = '<div class="err" style="margin-bottom:12px">التفعيل المحفوظ مش سليم. ادخل كود التفعيل تاني.</div>';
  else if (st.reason === 'clock') msg = '<div class="err" style="margin-bottom:12px">تاريخ الجهاز اتغيّر. ظبط تاريخ الموبايل وحاول تاني.</div>';
  $('#app').innerHTML = '<div class="auth"><div class="box">' +
    '<img src="icons/icon-192.png" class="logo" alt="">' +
    '<h1>تفعيل البرنامج</h1><div class="sub">خطوة واحدة قبل ما تبدأ</div>' +
    '<div class="panel">' + msg +
    '<p class="hint" style="margin:0 0 10px">ابعت كود الجهاز ده للمورد، وهو هيبعتلك كود التفعيل.</p>' +
    '<div class="devcode">' + shown + '</div>' +
    '<button class="btn btn-block mt12" data-act="copyDev">نسخ كود الجهاز</button>' +
    '<form data-form="act" autocomplete="off" class="mt12">' +
    '<div class="field"><label>كود التفعيل</label><input class="input" name="code" dir="ltr" style="text-align:center;letter-spacing:2px;font-family:monospace" placeholder="XXXX-XXXX-XXXXX" autocapitalize="characters" required></div>' +
    '<div id="actErr"></div>' +
    '<button class="btn btn-primary btn-block" type="submit">تفعيل</button></form>' +
    '</div>' +
    '<p class="hint center" style="margin-top:16px">البرنامج شغال بدون إنترنت، والتفعيل بيتم على الجهاز نفسه.</p>' +
    '</div></div>';
}
FORMS.act = f => {
  const d = Object.fromEntries(new FormData(f).entries());
  const err = actSave(d.code);
  if (err) { $('#actErr').innerHTML = '<div class="err">' + esc(err) + '</div>'; return; }
  toast('تم تفعيل البرنامج', 'ok');
  render();
};
ACT.copyDev = () => {
  const t = deviceCode();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(() => toast('اتنسخ كود الجهاز', 'ok')).catch(() => toast('كود الجهاز: ' + t, 'ok'));
  } else { toast('كود الجهاز: ' + t, 'ok'); }
};

/* ---------------- قفل الجهاز عن بعد (قائمة الأجهزة الموقوفة) ---------------- */
const BLOCK_FILE = 'blocked.json';
const BLOCK_STORE = 'ti_block_v1';
const BLOCK_TTL = 3 * 60000;
let _blocked = false;

function blockCache() { try { return JSON.parse(localStorage.getItem(BLOCK_STORE) || 'null'); } catch (e) { return null; } }
function blockSet(v) {
  try { localStorage.setItem(BLOCK_STORE, JSON.stringify({ blocked: !!v, at: Date.now() })); } catch (e) {}
}
async function checkBlock(force) {
  const c = blockCache();
  if (!force && c && (Date.now() - Number(c.at || 0)) < BLOCK_TTL) { _blocked = !!c.blocked; return _blocked; }
  if (!navigator.onLine) { _blocked = c ? !!c.blocked : false; return _blocked; }
  let timer = null;
  try {
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    if (ctrl) timer = setTimeout(() => ctrl.abort(), 3500);
    const r = await fetch(BLOCK_FILE + '?t=' + Date.now(), ctrl ? { cache: 'no-store', signal: ctrl.signal } : { cache: 'no-store' });
    if (timer) clearTimeout(timer);
    if (!r.ok) throw new Error('status ' + r.status);
    const j = await r.json();
    const list = Array.isArray(j && j.devices) ? j.devices.map(x => actClean(x)) : [];
    const mine = deviceCode();
    _blocked = list.indexOf(mine) >= 0;
    blockSet(_blocked);
    return _blocked;
  } catch (e) {
    if (timer) clearTimeout(timer);
    /* الشبكة وقعت أو الملف مش موجود: مش بنقفل حد بسبب كده */
    _blocked = c ? !!c.blocked : false;
    return _blocked;
  }
}
function renderBlocked() {
  const code = deviceCode();
  $('#app').innerHTML = '<div class="auth"><div class="box">' +
    '<img src="icons/icon-192.png" class="logo" alt="">' +
    '<h1>البرنامج موقوف</h1><div class="sub">الجهاز ده متوقف مؤقتًا</div>' +
    '<div class="panel">' +
    '<p class="hint" style="margin:0 0 12px">البرنامج مش شغال على الجهاز ده دلوقتي. كلم المورد عشان يتفعل تاني.</p>' +
    '<div class="devcode">' + code.slice(0, 4) + '-' + code.slice(4) + '</div>' +
    '<button class="btn btn-primary btn-block mt12" data-act="retryBlock">حاول تاني</button>' +
    '</div>' +
    '<p class="hint center" style="margin-top:16px">لو لسه متوقف، ابعت كود الجهاز للمورد.</p>' +
    '</div></div>';
}
ACT.retryBlock = async () => {
  toast('بنتأكد...', 'ok');
  const b = await checkBlock(true);
  if (!b) render(); else toast('الجهاز لسه متوقف', 'bad');
};

const SCREENS = {
  home, more, inventory, item, itemNew: itemForm, itemEdit: itemForm, compat,
  sell, checkout, invoice, sales, purchases, purchaseNew, purchase,
  suppliers, supplier, customers, customer, expenses, accounts, reports, settings, account
};

(async function boot() {
  try {
    const raw = await dbGet();
    if (raw && raw.users && raw.users.length) {
      state = migrate(raw);
      const s = loadSession();
      if (s) {
        const u = state.users.find(x => x.id === s.userId && x.active !== false);
        if (u) curUser = u;
      }
    }
  } catch (e) { console.error('boot', e); }
  if (state && state.settings && state.settings.theme === 'dark') document.body.classList.add('dark');
  await checkBlock(false);
  parseRoute();
  render();
  setInterval(() => { if (!actState().ok) render(); }, 15000);
  setInterval(async () => { const now = await checkBlock(true); if (now) render(); }, BLOCK_TTL);
  document.addEventListener('visibilitychange', async () => { if (document.hidden) return; await checkBlock(false); if (_blocked || !actState().ok) render(); });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    const regSW = () => navigator.serviceWorker.register('sw.js').catch(() => {});
    if (document.readyState === 'complete') regSW(); else window.addEventListener('load', regSW);
  }
})();
