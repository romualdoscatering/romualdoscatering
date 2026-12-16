// Romualdo's staff app · Restaurant & Catering
import { db, posDevice } from './db.js';

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const peso = n => (num(n) < 0 ? '−' : '') + '₱' + Math.abs(num(n)).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fq = n => (Math.round(num(n) * 1000) / 1000).toLocaleString('en-PH', { maximumFractionDigits: 3 });
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // Manila date
const fmtD = s => s ? new Date(s.slice(0, 10) + 'T00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
const fmtT = s => s ? new Date(s).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtClock = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
let toastT;
function toast(msg, bad, undo) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '') + (undo ? ' has-undo' : ''); clearTimeout(toastT);
  if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-undo'; b.textContent = 'Undo';
    b.onclick = async () => { b.disabled = true; clearTimeout(toastT); t.className = 'toast'; try { await undo(); } catch (e) { toast(e.message, true); } }; t.append(' ', b); }
  toastT = setTimeout(() => t.className = 'toast', bad ? 6000 : undo ? 8000 : 3000);
}

const EVENT_STATUS = { inquiry: 'Inquiry', draft: 'Draft', for_client_approval: 'For client approval', confirmed: 'Confirmed', in_prep: 'In preparation', done: 'Done', closed: 'Closed', cancelled: 'Cancelled' };
const PR_STATUS = { draft: 'Draft', submitted: 'To approve', approved: 'Approved', rejected: 'Rejected', ordered: 'Ordered', received: 'Received', cancelled: 'Cancelled' };
const PO_STATUS = { open: 'Open', partly_received: 'Partly received', received: 'Received', closed: 'Closed', cancelled: 'Cancelled' };
const KIND = { buffet: 'Buffet', trays: 'Food trays', packs: 'Packed meals', tasting: 'Food tasting' };
// What one menu quantity counts: trays, packs, or tasting portions
const kUnit = (k, q = 2) => k === 'packs' ? (num(q) === 1 ? 'pack' : 'packs') : k === 'tasting' ? (num(q) === 1 ? 'portion' : 'portions') : (num(q) === 1 ? 'tray' : 'trays');
const COURSES = ['Soup', 'Salad / appetizer', 'Main', 'Pasta / noodles', 'Vegetables', 'Rice', 'Dessert', 'Drinks', 'Station'];
// Serving order for any menu list: soup, salad/appetizer, mains (then pasta, vegetables), rice, dessert, drinks
const courseRank = c => { const i = COURSES.findIndex(x => x.toLowerCase() === String(c || '').trim().toLowerCase()); return i < 0 ? 98 : i; };
const byServing = ([a], [b]) => courseRank(a) - courseRank(b);
const EV_TYPES = ['Anniversary', 'Birthday', 'Christening / Baptism', 'Christmas Party', 'Corporate Event', 'Debut', 'Funeral / Wake', 'Graduation', 'Retirement Party', 'Reunion', 'Seminar', 'Training', 'Wedding', 'Other'];
const ROLES = [['manager', 'Manager', 'Oversees catering and the restaurant: approvals, events, purchasing, schedules, activity log (not payroll)'], ['finance', 'Finance', 'Billing, payments, contract prices, costing'],
  ['event_specialist', 'Event specialist', 'Bookings, inquiries and events: creates events'], ['coordinator', 'Coordinator', 'Runs events: menu, details, print (cannot create events)'],
  ['purchaser', 'Purchaser', 'Orders and buying'], ['storekeeper', 'Storekeeper', 'Stockist: receiving, stock counts, Kitchen stocks daily count'],
  ['head_chef', 'Head chef', 'Recipes, dish details and costing'], ['rnd_chef', 'R&D chef', 'Writes and costs recipes only'], ['chef', 'Chef', 'Kitchen work: event menus, prep (reads recipes)'],
  ['driver', 'Driver', 'Delivery runs: loads, leaves, arrives, hands over'], ['on_call', 'On-call', 'Reads the events and fills the after-event check'], ['utility', 'Utility', 'Cleaning checklists, equipment and breakage, non-food supplies'], ['cashier', 'Cashier', 'POS payments and Z-reading'], ['waiter', 'Waiter', 'View only: events, reservations, 86 list; marks guests arrived'], ['staff', 'Staff', 'POS orders; sees the 86 / running-low list']];
const roleName = k => (ROLES.find(r => r[0] === k) || [k, k])[1];
const chip = (label, tone) => `<span class="chip ${tone || ''}">${esc(label)}</span>`;
const statusTone = s => ({ draft: 'mut', inquiry: 'mut', for_client_approval: 'warn', submitted: 'warn', confirmed: 'ok', approved: 'ok', in_prep: 'info', ordered: 'info', open: 'info', partly_received: 'warn', done: 'ok', received: 'ok', closed: 'mut', rejected: 'bad', cancelled: 'bad' }[s] || '');

// The Edge Function's web address name (Supabase → Edge Functions → URL ends in /functions/v1/<this>). Set in config.js.
const PUSH_FN = window.ROM_PUSH_FN || 'poke-push';

/* ================= Line icons (used instead of emoji) ================= */
const SV = (d, w = 16) => `<svg class="ico" viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  bell: w => SV('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>', w),
  cal: w => SV('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>', w),
  clock: w => SV('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', w),
  repeat: w => SV('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>', w),
  note: w => SV('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>', w),
  msg: w => SV('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', w),
  check: w => SV('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>', w),
  pin: w => SV('<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>', w),
  cam: w => SV('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>', w),
  plate: w => SV('<circle cx="12" cy="13" r="7"/><circle cx="12" cy="13" r="3.5"/><path d="M3 4v5M21 4v5"/>', w),
  bag: w => SV('<path d="M6 7h12l1 14H5z"/><path d="M9 7a3 3 0 0 1 6 0"/>', w),
  bike: w => SV('<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17h6l3-7h3M12 17 9 9H6"/>', w),
  users: w => SV('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>', w),
};

/* ================= Night mode: dark from 9 PM to 6 AM (Manila time), or always light / always dark, per phone ================= */
const THEME_KEY = 'rom-theme';   // 'auto' | 'light' | 'dark'
const themePref = () => { try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) { return 'auto'; } };
const isNightHour = () => { const h = new Date(Date.now() + 8 * 3600e3).getUTCHours(); return h >= 21 || h < 6; };
function applyTheme() {
  const p = themePref(), dark = p === 'dark' || (p === 'auto' && isNightHour());
  const pos = document.body?.classList.contains('pos-mode');   // the POS is dark already
  document.documentElement.classList.toggle('night', dark && !pos);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark && !pos ? '#0f1524' : '#fbf8ee');
}
applyTheme(); setInterval(applyTheme, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) applyTheme(); });

/* ================= state ================= */
const S = { user: null, me: null, items: [], itemsById: {}, dishes: [], dishById: {}, aliasMap: {}, packs: [] };
const isAdmin = () => !!S.me?.is_admin;
// A manager (in either workspace) oversees both: counts as a member and a manager of catering and the restaurant.
const isMgr = () => (S.me?.roles || []).some(r => r.role === 'manager');
const member = ws => isAdmin() || isMgr() || (S.me?.roles || []).some(r => r.ws === ws);
const resFront = () => !can('restaurant', 'manager', 'finance', 'purchaser', 'storekeeper', 'head_chef', 'chef');   // Restaurant Staff / Cashier only
const kCounts = () => can('restaurant', 'storekeeper', 'manager');   // the stockist (Storekeeper) and Manager enter the daily count
const can = (ws, ...roles) => isAdmin() || (roles.includes('manager') && isMgr()) || (S.me?.roles || []).some(r => r.ws === ws && roles.includes(r.role));
const canAny = (...roles) => isAdmin() || (S.me?.roles || []).some(r => roles.includes(r.role));
const who = () => S.me?.full_name || S.me?.username || '';
const nick = () => (S.me?.nickname || '').trim() || (S.me?.full_name || '').split(' ')[0] || S.me?.username || 'team';   // what the app calls them

async function loadMaster() {
  const [items, dishes, aliases, packs] = await Promise.all([
    db.select('items', { cols: 'id,name,category,stock_unit,purchase_unit,units_per_purchase,last_cost,waste_pct,active,unit_g,g_per_ml,cooked_yield,yield_estimate,prep_dish', eq: { active: true }, order: [['category'], ['name']] })
      .catch(() => db.select('items', { cols: 'id,name,category,stock_unit,purchase_unit,units_per_purchase,last_cost,waste_pct,active', eq: { active: true }, order: [['category'], ['name']] })),
    db.select('dishes', { cols: 'id,name,category,course,tray_price,tray_serves,standard,times_booked,active,sold_as,tier,price_tier', order: [['times_booked', false], ['name']] })
      .catch(() => db.select('dishes', { cols: 'id,name,category,course,tray_price,tray_serves,standard,times_booked,active,sold_as', order: [['times_booked', false], ['name']] })),
    db.select('dish_aliases', { cols: 'alias,dish_id' }),
    db.select('pack_sets', { cols: 'id,name,price,active', eq: { active: true }, order: [['name']] }),
  ]);
  S.items = items; S.itemsById = Object.fromEntries(items.map(i => [i.id, i]));
  S.dishes = dishes; S.dishById = Object.fromEntries(dishes.map(d => [d.id, d]));
  S.aliasMap = Object.fromEntries(aliases.map(a => [a.alias, a.dish_id]));
  S.packs = packs;
}
const itemName = id => S.itemsById[id]?.name || '(item)';
const itemUnit = id => S.itemsById[id]?.stock_unit || '';
const itemDatalist = () => `<datalist id="dl-items">${S.items.map(i => `<option value="${esc(i.name)}">${esc(i.category)} · ${esc(i.stock_unit)}</option>`).join('')}</datalist>`;
const cateringDish = d => !(d.sold_as && ((d.sold_as.length === 1 && d.sold_as[0] === 'restaurant') || (!d.sold_as.length && d.category === 'Prep (made in-house)')));   // prep recipes are not offered on catering menus
const dishOptions = (course, cat) => S.dishes.filter(d => d.active && cateringDish(d) && (!course || d.course === course) && (!cat || d.category === cat))
  .map(d => `<option value="${esc(d.name)}"${course === 'Main' && !cat ? ` label="${esc(d.category)}"` : ''}>`).join('');
const mainCats = () => [...new Set(S.dishes.filter(d => d.active && cateringDish(d) && d.course === 'Main').map(d => d.category))].sort();
// The dish suggestions follow the course (and, for Main, the meat) picked on the add-dish line
document.addEventListener('change', e => {
  const f = e.target.closest('form[data-form="addMenu"]'); if (!f || !['course', 'cat'].includes(e.target.name)) return;
  const course = f.course.value, catSel = f.querySelector('[name="cat"]');
  if (catSel) { catSel.hidden = course !== 'Main'; if (course !== 'Main') catSel.value = ''; }
  const dl = document.getElementById('dl-dishes'); if (dl) dl.innerHTML = dishOptions(course, catSel?.value || '');
  f.dish.value = ''; f.dish.focus();
});
// Ingredient names match whatever the spacing, capitals or punctuation ("aji-ginisa" = "Aji Ginisa")
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9ñ]+/g, '');
function itemIdFromName(name) { const n = normName(name); return n ? S.items.find(i => normName(i.name) === n)?.id || null : null; }
// One ingredient that contains what was typed (or the other way round) → offered as "Did you mean …?"
function itemGuess(name) {
  const n = normName(name); if (n.length < 3) return null;
  const c = S.items.filter(i => { const m = normName(i.name); return m.includes(n) || (m.length >= 4 && n.includes(m)); });
  return c.length === 1 ? c[0] : null;
}

// Shopping order: proteins first (chicken, beef, pork, fish & seafood — biggest quantity first),
// then the wet market (vegetables, fruit, eggs, rice), then grocery, then everything else — A–Z after proteins
const SHOP = [['Chicken', ['Poultry']], ['Beef', ['Beef']], ['Pork', ['Pork']], ['Fish & seafood', ['Seafood']],
  ['Vegetables & wet market (Bankerohan)', ['Vegetables', 'Fruits', 'Rice & grains']],
  ['Grocery', ['Dairy & eggs', 'Pantry', 'Dry goods', 'Oil & fats', 'Condiments & spices', 'Beverages', 'Processed meat', 'Frozen']]];
function shopRank(itemId) {
  const it = S.itemsById[itemId] || {};
  if (/^eggs?\b/i.test(it.name || '')) return 4;                       // eggs are bought at the market
  const i = SHOP.findIndex(([, cats]) => cats.includes(it.category)); return i < 0 ? SHOP.length : i;
}
const SHOP_HEADS = [...SHOP.map(([h]) => h), 'Miscellaneous'];
// rows: any objects; idOf(row) → item id; qtyOf(row) → quantity; cols: table width; render(row) → <tr>
function shopRows(rows, idOf, qtyOf, cols, render) {
  const sorted = [...rows].sort((a, b) => { const ra = shopRank(idOf(a)), rb = shopRank(idOf(b));
    return ra - rb || (ra < 4 ? num(qtyOf(b)) - num(qtyOf(a)) : 0) || itemName(idOf(a)).localeCompare(itemName(idOf(b))); });
  let last = -1;
  return sorted.map(r => { const g = shopRank(idOf(r)); const head = g !== last ? `<tr class="grp"><td colspan="${cols}">${g < 4 ? 'Protein · ' : ''}${esc(SHOP_HEADS[g])}</td></tr>` : ''; last = g; return head + render(r); }).join('');
}
// Countable items are bought whole; items sold by the tray/pack/sack also show how that splits:
// 77 eggs → "2 trays + 17 pc", 0.06 kg pepper → "2 packs"
const COUNTABLE = ['pc', 'pack', 'can', 'bundle', 'bottle', 'tray', 'box', 'case', 'sack'];
const buyRound = (itemId, q) => COUNTABLE.includes(S.itemsById[itemId]?.stock_unit) ? Math.ceil(num(q) - 1e-9) : num(q);
const plural = (n, u) => `${fq(n)} ${u}${n > 1 && !/s$/.test(u) && !['kg', 'g', 'L', 'ml'].includes(u) ? 's' : ''}`;
function packSplit(itemId, q) {
  const it = S.itemsById[itemId]; q = buyRound(itemId, q); if (!it || !(q > 0)) return '';
  const upp = num(it.units_per_purchase); if (it.purchase_unit === it.stock_unit || !(upp > 0) || upp === 1) return '';
  if (upp < 1) return plural(Math.ceil(q / upp - 1e-9), it.purchase_unit);
  const whole = Math.floor(q / upp + 1e-9), rest = Math.round((q - whole * upp) * 1000) / 1000;
  if (!whole) return '';
  return plural(whole, it.purchase_unit) + (rest > 0 ? ` + ${fq(rest)} ${it.stock_unit}` : '');
}
const buyCell = (itemId, q) => { const r = buyRound(itemId, q), sp = packSplit(itemId, q); return `${fq(r)}${sp ? `<div class="small mut">${esc(sp)}</div>` : ''}`; };
// Mains listed chicken → beef → pork → seafood → others, then A–Z
const MEAT_ORDER = ['Chicken', 'Beef', 'Pork', 'Seafood'];
const sortMenu = l => [...l].sort((a, b) => { const da = S.dishById[a.dish_id], db_ = S.dishById[b.dish_id];
  const ra = MEAT_ORDER.indexOf(da?.category), rb = MEAT_ORDER.indexOf(db_?.category);
  return (ra < 0 ? 9 : ra) - (rb < 0 ? 9 : rb) || String(da?.name || a.custom_name || '').localeCompare(String(db_?.name || b.custom_name || '')); });
/* ================= router ================= */
const routes = {};
let current = '';
// Which workspace the page belongs to: #/r/… = restaurant, #/c/… = catering (shared pages read this)
const WS = () => current.startsWith('r/') ? 'restaurant' : 'catering';
const P = () => current.startsWith('r/') ? 'r' : 'c';
const STORE = () => WS() === 'restaurant' ? 'restaurant store' : 'catering store';
async function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (!S.user) return renderLogin();
  const [page, ...rest] = hash.split('/');
  const pre = page === 'c' || page === 'r';
  const key = pre ? page + '/' + (rest[0] || (utilityOnly() ? 'clean' : page === 'c' ? (driverOnly() ? 'runs' : 'events') : 'kitchen')) : (page || 'home');
  const arg = pre ? rest.slice(1).join('/') : rest.join('/');
  const r = routes[key] || routes.home;
  current = key;
  document.body.classList.toggle('pos-mode', key === 'r/pos' || key === 'r/kds'); document.body.classList.toggle('kds-mode', key === 'r/kds'); if (key !== 'r/kds') kdsStop(); readyWatch(); applyTheme();
  renderShell(key); setNet();
  $('#main').innerHTML = '<div class="loading">Loading…</div>';
  try { $('#main').innerHTML = await r(arg); afterRender(); }
  catch (e) { console.error(e); $('#main').innerHTML = `<div class="card"><p class="bad-t">${esc(e.message)}</p><button data-act="reload">Try again</button></div>`; }
  window.scrollTo(0, 0);
}
async function refresh() { const y = scrollY; await route(); window.scrollTo(0, y); }
window.addEventListener('hashchange', route);
function go(h) { if (location.hash === h) refresh(); else location.hash = h; }
function afterRender() {
  recalcCosting(); recalcCostTab();
  document.querySelectorAll('form[data-form="buyReport"]').forEach(brTotals);
  evBarWatch();
  try { draftRestore(); } catch (e) { console.error(e); }
  document.querySelectorAll('[data-show-if]').forEach(el => { const [name, val] = el.dataset.showIf.split('='); const src = document.querySelector(`[name="${name}"]`); const upd = () => el.hidden = src?.value !== val; src?.addEventListener('change', upd); upd(); });
}

/* Menu: pages only the roles that use them see (owner and managers see everything; the pages still open from links).
   From the Dec 11 usage check: Borrowing, Equipment, Cleaning, Stock and Recipes had little or no use outside these roles. */
const NAV_ROLES = { borrow: ['storekeeper', 'head_chef'], equipment: ['storekeeper', 'coordinator', 'driver', 'utility'],
  clean: ['utility', 'head_chef'], stock: ['storekeeper', 'purchaser', 'head_chef'], recipes: ['rnd_chef', 'head_chef'],
  inquiries: ['event_specialist', 'coordinator', 'finance'] };
const navKeep = k => { const want = NAV_ROLES[k.split('/').pop()]; if (!want || isAdmin() || isMgr() || utilityOnly()) return true;
  return (S.me?.roles || []).some(r => want.includes(r.role)); };
/* ================= shell ================= */
function renderShell(key) {
  requestAnimationFrame(fitHeader);
  const resPg = key === 'reservations', inRes = key.startsWith('r/') || (resPg && member('restaurant')), inCat = key.startsWith('c/') || (resPg && !inRes && member('catering'));
  let nav = utilityOnly() ? [[P() + '/clean', 'Cleaning'], [P() + '/equipment', 'Equipment'], [P() + '/supplies', 'Supplies']] : inCat ? (waiterOnly() ? [['reservations', 'Reservations'], ['events', 'Events']] : onCallOnly() ? [['c/after', 'After-event checks'], ['c/runs', 'Runs'], ['events', 'Events board']] : driverOnly() ? [['c/runs', 'Runs'], ['events', 'Events board'], ['c/equipment', 'Equipment'], ['c/production', 'Production']] : [['c/events', 'Events'], ...(runTeam() ? [['c/runs', 'Runs']] : []), ['c/production', 'Production'], ['c/borrow', 'Borrowing'], ['c/inquiries', 'Inquiries'], ...(resEditor() && !member('restaurant') ? [['reservations', 'Reservations']] : []), ['c/requests', 'Purchasing'], ['c/stock', 'Stock'], ['c/equipment', 'Equipment'], ['c/clean', 'Cleaning'], ['c/recipes', 'Recipes'], ...(can('catering', 'manager', 'finance') ? [['c/billing', 'Billing & archive']] : [])])
    : inRes ? (waiterOnly() ? [['reservations', 'Reservations'], ['r/kitchen', '86 & running low']]
      : resFront() ? [...(can('restaurant', 'cashier', 'staff') ? [['r/pos', 'POS']] : []), ...(can('restaurant', 'cashier') ? [['r/sales', 'Sales']] : []), ['reservations', 'Reservations'], ['r/kitchen', '86 & running low'], ['r/clean', 'Cleaning'], ...(can('restaurant', 'cashier', 'staff') ? [['r/requests', 'Requests']] : [])]
      : [['|', 'Service'], ['r/pos', 'POS'], ['r/kds', 'Kitchen screen'], ['r/sales', 'Sales'], ['reservations', 'Reservations'], ['|', 'Kitchen'], ['r/kitchen', 'Kitchen stocks'], ['r/borrow', 'Borrowing'], ...(canProd() ? [['c/production', 'Production']] : []), ['r/clean', 'Cleaning'], ['|', 'Store'], ['r/requests', 'Purchasing'], ['r/stock', 'Store & par'], ['r/equipment', 'Equipment']]) : [];
  const navAll = nav.filter(([k]) => k === '|' || navKeep(k));
  nav = navAll.filter(([k], i) => k !== '|' || (navAll[i + 1] && navAll[i + 1][0] !== '|'));   // drop a group heading left with nothing under it
  $('#top').innerHTML = `<div class="bar"><a class="brand" href="#/"><img src="../assets/logo.png" alt="Romualdo's"><em>${inCat ? 'Catering' : inRes ? 'Restaurant' : 'Staff'}</em></a>
    <div class="who">${[['tasks', 'Tasks'], ['events', 'Events'], ['schedule', 'Schedule']].map(([k, l]) => `<a href="#/${k}" class="hn${key === k ? ' on' : ''}">${l}</a>`).join('')}<span class="bell-slot">${bellHtml()}</span>${acctMenu(key)}</div>
    ${mobileMenu(key, nav, inCat, inRes)}</div>
    ${nav.length ? `<nav>${nav.map(([k, l]) => k === '|' ? `<span class="ng">${l}</span>` : `<a href="#/${k}" class="${navOf(key) === k ? 'on' : ''}">${l}</a>`).join('')}${member('catering') && member('restaurant') ? `<a href="#/${inCat ? 'r' : 'c'}" class="sw">⇄ ${inCat ? 'Restaurant' : 'Catering'}</a>` : ''}</nav>` : ''}`;
}
// Computer: your photo opens a small menu with your account and the owner's pages
function acctMenu(key) {
  const role = S.me?.is_admin ? 'Owner' : [...new Set((S.me?.roles || []).map(r => roleName(r.role)))].join(', ');
  return `<details class="acct"><summary title="My account">${av(S.me?.id, S.me?.full_name, 'sm')}<span class="acct-n">${esc(nick())}</span><span class="acct-car">▾</span></summary>
    <div class="acct-p"><div class="acct-h">${av(S.me?.id, S.me?.full_name, 'md')}<div><b>${esc(S.me?.full_name || '')}</b><small>${esc(role)}</small></div></div>
      <a href="#/me"${key === 'me' ? ' class="on"' : ''}>My account</a><a href="#/team"${key === 'team' ? ' class="on"' : ''}>Team &amp; HR</a>
      ${canDash() || canInbox() || hrCan() || isAdmin() || isMgr() ? '<div class="acct-g">Manage</div>' : ''}${canDash() ? `<a href="#/dash"${key === 'dash' ? ' class="on"' : ''}>Dashboard</a>` : ''}${canInbox() ? `<a href="#/approvals"${key === 'approvals' ? ' class="on"' : ''}>Approvals${INBOX.n ? ` <i class="acct-n2">${INBOX.n}</i>` : ''}</a>` : ''}
      ${hrCan() ? `<a href="#/hr"${key === 'hr' ? ' class="on"' : ''}>Payroll</a>` : ''}${isAdmin() ? `<a href="#/people"${key === 'people' ? ' class="on"' : ''}>People & roles</a>` : ''}${isAdmin() || isMgr() ? `<a href="#/activity"${key === 'activity' ? ' class="on"' : ''}>Activity</a>` : ''}
      <div class="acct-g"></div>${canInstall() ? '<button type="button" data-act="install">Get the app</button>' : ''}
      <button type="button" class="acct-out" data-act="logout">Log out</button></div></details>`;
}
// Phones: one "☰ Menu" button opens a dropdown with every page and account action (pills and header links are hidden there).
function mobileMenu(key, nav, inCat, inRes) {
  const cur = nav.find(([k]) => navOf(key) === k)?.[1] || { events: 'Events board', activity: 'Activity', people: 'People', me: 'My account', pokes: 'Pokes', tasks: 'My tasks', dash: 'Dashboard', approvals: 'Approvals', reservations: 'Reservations', hr: 'Payroll', schedule: 'Schedule', team: 'Team & HR' }[key.split('/')[0]] || 'Home';
  const a = (href, label, on) => `<a href="#/${href}"${on ? ' class="on"' : ''}>${label}</a>`;
  const sect = nav.length ? `${nav[0][0] === '|' ? '' : `<div class="mn-h">${inCat ? 'Catering' : 'Restaurant'}</div>`}<div class="mn-g">${nav.map(([k, l]) => k === '|' ? `<span class="mn-s">${l}</span>` : a(k, l, navOf(key) === k)).join('')}</div>` : '';
  const go = [a('', 'Home', key === '' || key === 'home'), a('tasks', 'My tasks', key === 'tasks'), a('events', 'Events board', key === 'events'), a('schedule', 'Schedule', key === 'schedule'), a('team', 'Team & HR', key === 'team'),
    ...(runTeam() && !inCat ? [a('c/runs', 'Runs', key === 'c/runs')] : []), ...(canDash() ? [a('dash', 'Dashboard', key === 'dash')] : []), ...(canInbox() ? [a('approvals', 'Approvals' + (INBOX.n ? ` (${INBOX.n})` : ''), key === 'approvals')] : []),
    ...(inCat ? [a('r', 'Switch to Restaurant')] : inRes ? [a('c', 'Switch to Catering')] : []),
    ...(hrCan() ? [a('hr', 'Payroll', key === 'hr')] : []),
    ...(isAdmin() ? [a('people', 'People & roles', key === 'people')] : []), ...(isAdmin() || isMgr() ? [a('activity', 'Activity', key.startsWith('activity'))] : [])].join('');
  return `<span class="bell-slot mob">${bellHtml()}</span><details class="mnav"><summary aria-label="Menu"><span class="mn-cur">${esc(cur)}</span><span class="mn-ic">☰</span></summary>
    <div class="mn-p">${sect}<div class="mn-l">${go}</div>
      <div class="mn-q">${esc(nick())} · <a href="#/me">My account</a>${canInstall() ? ' · <button type="button" data-act="install">Get the app</button>' : ''} · <button type="button" data-act="logout">Log out</button></div></div></details>`;
}
// close the menu after picking something, or when tapping outside it
document.addEventListener('click', e => {
  document.querySelectorAll('details.mnav[open], details.acct[open]').forEach(m => {
    if (!m.contains(e.target) || e.target.closest('.mn-p a, .mn-p button, .acct-p a, .acct-p button')) m.open = false;
  });
});
function navOf(key) {
  return { 'c/event': 'c/events', 'c/event-new': 'c/events', 'c/duplicates': 'c/events', 'c/pr': 'c/requests', 'c/po': 'c/requests', 'c/orders': 'c/requests', 'c/count': 'c/stock', 'c/recipe': 'c/recipes', 'c/inquiry': 'c/inquiries',
    'r/pr': 'r/requests', 'r/po': 'r/requests', 'r/orders': 'r/requests', 'r/count': 'r/stock' }[key] || key;
}

/* ================= login ================= */
function renderLogin(msg) {
  $('#top').innerHTML = `<div class="bar"><span class="brand"><img src="../assets/logo.png" alt="Romualdo's"><em>Staff</em></span></div>`;
  $('#main').innerHTML = `<form class="card login" id="loginForm"><h1>Log in</h1>
    ${msg ? `<p class="alert warn">${esc(msg)}</p>` : ''}
    <label>Email or username<input name="login" autocomplete="username" autocapitalize="none" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="pri wide">Log in</button>
    ${installTip()}
    <p class="mut small">Forgot your password or need an account? Ask the owner.</p></form>`;
}
/* ---- home-screen app (same as /ops): icon, full-screen launch, install button ---- */
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const UA = navigator.userAgent, ANDROID = /android/i.test(UA);
// Messenger, Facebook, Instagram etc. open links in their own browser, where "Add to Home Screen" doesn't exist
const INAPP = /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|Snapchat/i.test(UA);
const IOS_OTHER = IOS && /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(UA);   // Chrome/Firefox/Google app on iPhone
const APP_URL = 'https://romualdos.ph/app/';
let INSTALL_EVT = null;
const canInstall = () => !STANDALONE && (INSTALL_EVT || IOS || ANDROID);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; if (S.user) renderShell(current); else renderLogin(); });
window.addEventListener('appinstalled', () => { INSTALL_EVT = null; toast("Romualdo's is on your home screen"); if (S.user) renderShell(current); });
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
function installTip() {
  if (STANDALONE || !(INSTALL_EVT || IOS || ANDROID)) return '';
  return `<button type="button" class="ghost wide" data-act="install">Add the staff app to this phone's home screen</button>`;
}
async function doInstall() {
  if (INSTALL_EVT && !INAPP) {   // Android Chrome: the phone's own install prompt
    INSTALL_EVT.prompt(); try { await INSTALL_EVT.userChoice; } catch (e) {} INSTALL_EVT = null; if (S.user) renderShell(current); else renderLogin(); return;
  }
  installGuide();
}
// Step-by-step help for putting the app on the home screen (iPhone has no one-tap install for web apps)
const IG = {
  dots: '<span class="ig-key" aria-label="three dots">•••</span>',
  share: '<span class="ig-key" aria-label="Share"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg></span>',
  add: '<span class="ig-key" aria-label="Add to Home Screen"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg></span>',
  kebab: '<span class="ig-key" aria-label="menu">⋮</span>'
};
function installGuide() {
  const app = INAPP ? (/Messenger|MESSENGER/.test(UA) ? 'Messenger' : /Instagram/.test(UA) ? 'Instagram' : /FBAN|FBAV|FB_IAB|FBIOS/.test(UA) ? 'Facebook' : 'this app') : '';
  const steps = (list) => `<ol class="ig-steps">${list.map(x => `<li>${x}</li>`).join('')}</ol>`;
  const copy = `<div class="ig-link"><input readonly value="${APP_URL}" aria-label="Staff app link"><button type="button" class="ghost" data-igcopy>Copy link</button></div>`;
  let body;
  if (INAPP) body = `<div class="alert warn small">You're inside <b>${app}</b>. The app can't be added to the home screen from here — open the page in ${IOS ? 'Safari' : 'Chrome'} first.</div>
    ${steps([`Tap ${IG.dots} or ${IG.kebab} at the ${IOS ? 'bottom or top right' : 'top right'} of this screen.`,
      `Tap <b>${IOS ? 'Open in Safari' : 'Open in Chrome'}</b> (it may say <b>Open in browser</b> or <b>Open in external browser</b>).`,
      `Then tap <b>Get the app</b> again — the steps for ${IOS ? 'Safari' : 'Chrome'} will show.`])}
    <p class="small mut">No “Open in” option? Copy the link, open ${IOS ? 'Safari' : 'Chrome'} and paste it in the address bar.</p>${copy}`;
  else if (IOS_OTHER) body = `<div class="alert warn small">On iPhone, use <b>Safari</b> to add the app — it gives the full-screen app.</div>
    ${steps(['Tap <b>Copy link</b> below.', 'Open <b>Safari</b>, tap the address bar and paste the link.', 'Tap <b>Get the app</b> there and follow the steps.'])}${copy}`;
  else if (IOS) body = steps([
      `Tap ${IG.dots} at the bottom of Safari, next to the address bar.<br><span class="small mut">Older iPhones: skip this — the ${IG.share} Share button is already at the bottom.</span>`,
      `Tap ${IG.share} <b>Share</b>.`,
      `Scroll down and tap ${IG.add} <b>Add to Home Screen</b>.`,
      `Keep <b>Open as Web App</b> on, then tap <b>Add</b> (top right).`])
    + `<p class="small mut">The <b>Romualdo's</b> icon appears on your home screen. Open the app from that icon from now on — you stay signed in.</p>`;
  else body = steps([`Tap ${IG.kebab} at the top right of Chrome.`, `Tap <b>Add to Home screen</b> or <b>Install app</b>.`, `Tap <b>Install</b> / <b>Add</b>.`])
    + `<p class="small mut">The <b>Romualdo's</b> icon appears on your home screen.</p>`;
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<div class="card ig"><div class="row"><h2>Get the staff app</h2><span class="sp"></span><button type="button" class="x" data-close aria-label="Close">✕</button></div>${body}
    <div class="row end"><button type="button" class="pri" data-close>Got it</button></div></div>`;
  document.body.appendChild(box);
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]') || ev.target === box) return box.remove();
    const c = ev.target.closest('[data-igcopy]'); if (!c) return;
    const inp = box.querySelector('.ig-link input');
    try { await navigator.clipboard.writeText(APP_URL); } catch (e) { inp.select(); try { document.execCommand('copy'); } catch (e2) {} }
    c.textContent = 'Copied ✓';
  });
}
document.addEventListener('submit', async e => {
  if (e.target.id !== 'loginForm') return;
  e.preventDefault(); const f = new FormData(e.target); const b = e.target.querySelector('button'); b.disabled = true; b.textContent = 'Checking…';
  try { S.user = await db.signIn(f.get('login'), f.get('password')); await afterLogin(); }
  catch (err) { renderLogin(err.message); }
});
async function afterLogin() {
  S.me = await db.rpc('my_access');
  if (!S.me || S.me.active === false) { await db.signOut(); S.user = null; return renderLogin(!S.me ? 'Your login is not set up yet. Ask the owner to add you on the People page.' : 'This account is switched off. Ask the owner.'); }
  await Promise.all([loadMaster(), loadAvatars()]);
  route(); pokePoll(); inboxCount();
}

/* ================= home ================= */
// Home: a warm welcome, today at a glance, then the three ways in
const GREET = h => h < 4 ? ['Magandang gabi', 'Good evening'] : h < 11 ? ['Magandang umaga', 'Good morning'] : h < 13 ? ['Magandang tanghali', 'Good noon'] : h < 18 ? ['Magandang hapon', 'Good afternoon'] : ['Magandang gabi', 'Good evening'];
const DAILY_LINES = [
  'Every plate that leaves the kitchen carries our name. Let\'s make it one worth remembering.',
  'Ready stations, calm service. A good day starts with good prep.',
  'Serve every guest like family coming home for Sunday lunch.',
  'Small things done well — a hot plate, a warm greeting, a clean table — are what guests remember.',
  'Taste, check, then send. Pride is in the details.',
  'We feed celebrations. Somebody\'s best day depends on our work today.',
  'Help each other out. A strong kitchen is a team that has each other\'s back.',
  'Clean as you go, count what you use, say something when something\'s short.',
  'Masarap, mainit, maayos — delicious, hot and well served, every time.',
  'Our food goes to birthdays, weddings and offices across Davao. Let\'s make them proud.'
];
const ICONS = {
  res: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3v8a2 2 0 0 0 2 2v8"/><path d="M11 3v6a2 2 0 0 1-2 2"/><path d="M7 3v6"/><path d="M17 21V3c-2 1.5-3 4-3 7v3h3"/></svg>',
  cat: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18"/><path d="M4 18a8 8 0 0 1 16 0"/><path d="M12 10V8"/><path d="M10.5 8h3"/><path d="M2 21h20"/></svg>',
  hr: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  evs: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h3v3H8z"/></svg>'
};
routes.home = async () => {
  if (simpleHome()) return homeSimple();
  const t = today(), tm = addDays(t, 1), hour = new Date(Date.now() + 8 * 3600e3).getUTCHours();
  const [fil, en] = GREET(hour), first = esc(nick());
  const doy = Math.floor((Date.parse(t) - Date.parse(t.slice(0, 4) + '-01-01')) / 864e5);
  const [ev, pk, tk, , rn, ib, rs, cl, sc] = await Promise.all([db.rpc('events_board', { p_from: t, p_to: tm }).then(r => r.filter(e => !['done', 'closed'].includes(e.status))).catch(() => null), homePokes(), homeTasks(), appCfg().catch(() => null), homeRuns(), homeInbox(), homeRes(), homeClean(), homeSched()]), jobs = await homeJobs().catch(() => '');
  const nextGo = ev && CFG.v ? ev.map(e => ({ e, p: sendOff(e, e.travel_mins != null ? { mins: e.travel_mins, km: e.travel_km, source: e.travel_source } : null, CFG.v) })).filter(x => x.p?.leave && x.p.leave > Date.now() - 15 * 60000 && mnlParts(x.p.leave)[0] === t).sort((a, b) => a.p.leave - b.p.leave)[0] : null;
  const nToday = ev ? ev.filter(e => e.event_date === t).length : null, nTmr = ev ? ev.filter(e => e.event_date === tm).length : null;
  const next = ev?.find(e => e.event_date === t && e.serve_time && e.serve_time.slice(0, 5) >= new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16));
  const cards = [];
  if (member('restaurant')) cards.push(`<a class="hw-card res" href="#/r/${can('restaurant', 'cashier', 'staff') && !can('restaurant', 'manager', 'chef') ? 'pos' : 'kitchen'}"><span class="hw-ic">${ICONS.res}</span><div class="hw-tx"><b>Restaurant</b><span>POS, sales, kitchen stocks & the 86 list</span></div><em>→</em></a>`);
  if (member('catering')) cards.push(`<a class="hw-card cat" href="#/c/events"><span class="hw-ic">${ICONS.cat}</span><div class="hw-tx"><b>Catering</b><span>Events, menus, purchasing & recipes</span></div><em>→</em></a>`);
  cards.push(`<a class="hw-card evs" href="#/events"><span class="hw-ic">${ICONS.evs}</span><div class="hw-tx"><b>Events board</b><span>What's coming up for the whole team</span></div><em>→</em></a>`);
  cards.push(`<a class="hw-card hrc" href="#/team"><span class="hw-ic">${ICONS.hr}</span><div class="hw-tx"><b>Team &amp; HR</b><span>Schedule, time clock${hrCan() ? ', payroll' : ''} and requests</span></div><em>→</em></a>`);
  return `<section class="hw-hero">
      <div class="hw-date">${esc(fmtLong(t))}</div>
      <h1>${fil}, ${first}!</h1>
      <blockquote class="hw-line">${esc(DAILY_LINES[doy % DAILY_LINES.length])}</blockquote>
      ${ev ? `<div class="hw-glance">
        <a href="#/events"><b>${nToday}</b><span>event${nToday === 1 ? '' : 's'} today</span></a>
        <a href="#/events"><b>${nTmr}</b><span>event${nTmr === 1 ? '' : 's'} tomorrow</span></a>
        ${nextGo ? `<a href="#/events"><b>${esc(clk(nextGo.p.leave))}</b><span>send-off: ${esc(nextGo.e.client || nextGo.e.title)}</span></a>` : next ? `<a href="#/events"><b>${esc(fmtClock(next.serve_time))}</b><span>next: ${esc(next.client || next.title)}</span></a>` : ''}
      </div>` : ''}
    </section>
    ${jobs}${ib}${sc || ''}
    <div class="hw-today${[pk, tk, rn, rs, cl].filter(Boolean).length === 2 ? '' : ' one'}${[pk, tk, rn, rs, cl].filter(Boolean).length >= 3 ? ' three' : ''}">${cl}${rs}${rn}${pk}${tk}</div>
    <h2 class="hw-where">Where are you working today?</h2>
    <div class="hw-grid">${cards.join('')}</div>
    ${!member('restaurant') && !member('catering') ? `<div class="card mt"><p>You don't have a workspace yet — ask the owner to give you a role. Meanwhile you can see the Events board.</p></div>` : ''}
    `;
};

/* Simple home for chefs and on-call staff, who use the app on a phone in the kitchen or on site:
   big buttons for their own work, today's events, and a one-line link to new pokes. Nothing else. */
const SIMPLE_ROLES = ['chef', 'staff', 'on_call'];
const simpleHome = () => !isAdmin() && !isMgr() && (S.me?.roles || []).length > 0 && (S.me.roles || []).every(r => SIMPLE_ROLES.includes(r.role))
  && (S.me.roles || []).some(r => r.role !== 'staff');
async function homeSimple() {
  const t = today(), hour = new Date(Date.now() + 8 * 3600e3).getUTCHours(), [fil] = GREET(hour);
  const [ev, inbox] = await Promise.all([
    db.rpc('events_board', { p_from: t, p_to: t }).then(r => r.filter(e => e.event_date === t && !['done', 'closed', 'cancelled'].includes(e.status))).catch(() => []),
    db.rpc('my_pokes').catch(() => null)]);
  const cut = Date.now() - 3 * 864e5, newPokes = (inbox?.inbox || []).filter(p => !p.done_at && new Date(p.created_at) >= cut).length;
  const B = [];
  if (onlyRole('on_call') || can('catering', 'on_call')) B.push(['#/c/after', 'After-event check', 'Report how the event went']);
  if (canProd()) B.push(['#/c/production', 'Production sheet', "What to cook for events"]);
  if (member('restaurant')) B.push(['#/r/kds', 'Kitchen screen', 'Orders to cook now'], ['#/r/kitchen', '86 & running low', 'Out of stock or low']);
  if (can('catering', 'on_call')) B.push(['#/c/runs', 'Runs', "Today's deliveries"]);
  B.push(['#/events', 'Events board', 'Everything coming up']);
  const row = e => `<a class="hs-ev" href="#/events"><span class="hs-t">${e.serve_time ? esc(fmtClock(e.serve_time)) : '—'}</span><span class="hs-m"><b>${esc(e.client || e.title)}</b><small>${[KIND[e.kind], e.pax ? e.pax + ' guests' : '', e.venue ? split1(e.venue) : ''].filter(Boolean).map(esc).join(' · ')}</small></span></a>`;
  return `<section class="hs">
    <div class="hs-hi"><span>${esc(fmtLong(t))}</span><h1>${fil}, ${esc(nick())}!</h1></div>
    ${newPokes ? `<a class="hs-pokes" href="#/pokes"><b>${newPokes}</b> new poke${newPokes > 1 ? 's' : ''} for you →</a>` : ''}
    <h2>Your work</h2>
    <div class="hs-btns">${B.map(([h, b, sub]) => `<a class="hs-btn" href="${h}"><b>${esc(b)}</b><span>${esc(sub)}</span></a>`).join('')}</div>
    <h2>Today's events <span class="evb-n">${ev.length}</span></h2>
    ${ev.length ? `<div class="hs-evs">${ev.sort((a, b) => String(a.serve_time || '99').localeCompare(String(b.serve_time || '99'))).map(row).join('')}</div>` : '<div class="hs-none">No events today.</div>'}
  </section>`;
}
const split1 = v => String(v || '').split(',')[0].trim();

/* ================= EVENTS BOARD (everyone, read-only) ================= */
// The whole team sees what's coming (like the 86 board); only catering roles open and edit events.
const BOARD_DAYS = 45;
function boardSendOff(e) {
  const pl = CFG.v ? sendOff(e, e.travel_mins != null ? { mins: e.travel_mins, km: e.travel_km, source: e.travel_source } : null, CFG.v) : null;
  if (!pl) return '';
  if (!pl.out) return `<div class="evb-go">Ready for pick-up by <b>${esc(clk(pl.ready))}</b></div>`;
  const from = (CFG.v.kitchens || []).filter(k => k.lat != null).length > 1 && pl.kitchen ? esc(pl.kitchen.name || 'the kitchen') : 'the kitchen';
  if (pl.leave) return `<div class="evb-go">Leave ${from} by <b>${esc(clk(pl.leave))}</b><span> · ${pl.mins} min drive${pl.source === 'google' ? '' : ' (rough)'} · load by ${esc(clk(pl.load))}</span></div>`;
  return `<div class="evb-go mut">Arrive by <b>${esc(clk(pl.arrive))}</b><span> · pin the location for a send-off time</span></div>`;
}
// Mark an event done (served / handed over / picked up): event specialist, coordinator, manager, cashier, owner. Tap again to undo.
const canDone = () => isAdmin() || can('catering', 'event_specialist', 'coordinator', 'manager') || canAny('manager', 'cashier');
// Mark done appears from the day of the event (not for upcoming events); Undo done stays available
const doneBtn = (e, sz = '') => !canDone() || ['closed', 'cancelled'].includes(e.status) || (e.status !== 'done' && (NOT_APPROVED.includes(e.status) || (e.event_date && e.event_date > today()))) ? ''
  : e.status === 'done' ? `<button type="button" class="ghost ${sz} ev-undone" data-act="evDone" data-id="${e.id}" data-done="0" title="Undo: put the event back to its earlier status">Undo done</button>`
  : `<button type="button" class="ok ${sz} ev-done" data-act="evDone" data-id="${e.id}" data-done="1" title="The event is finished: served, delivered or picked up">Mark done</button>`;
function boardCard(e, open) {
  const cat = e.kind === 'buffet', fulfil = e.fulfil || 'Pick-up', del = fulfil === 'Delivery';
  const t = e.serve_time ? fmtClock(e.serve_time).split(' ') : null;
  const v = (e.venue || '').trim(), vOk = v && !/^(pick[\s-]?up|delivery|tba|tbc|-+)$/i.test(v);
  const where = cat ? v : del ? (vOk ? 'Deliver to ' + v : 'Delivery') : 'Pick-up ' + (vOk && !/romualdo/i.test(v) ? '· ' + v : 'at Romualdo\'s');
  const facts = [e.event_type, e.pax ? e.pax + ' guests' : '', KIND[e.kind] || '', e.pkg ? 'Package: ' + e.pkg : '', e.call ? 'Call time ' + e.call : ''].filter(Boolean);
  const unit = e.kind === 'buffet' ? '' : ' ' + kUnit(e.kind, 1);
  const qty = m => num(m.qty) ? ` <span class="evb-q">× ${fq(m.qty)}${unit}${num(m.qty) > 1 && unit ? 's' : ''}</span>` : '';
  const byCourse = {}; (e.menu || []).forEach(m => (byCourse[cat ? (m.course || 'Menu') : 'Menu'] ||= []).push(m));
  const menu = (e.menu || []).length ? Object.entries(byCourse).sort(byServing).map(([c, ms]) => `${cat && Object.keys(byCourse).length > 1 ? `<div class="evb-course">${esc(c)}</div>` : ''}<ul class="evb-menu">${ms.map(m => `<li>${esc(m.name || '—')}${qty(m)}${m.note ? ` <span class="mut small">(${esc(m.note)})</span>` : ''}</li>`).join('')}</ul>`).join('')
    : '<p class="small mut">Menu not set yet.</p>';
  return `<article class="evb${NOT_APPROVED.includes(e.status) ? ' tent' : ''}" id="evb-${e.id}">
    <div class="evb-time">${t ? `<b>${t[0]}</b><span>${t[1]}</span>` : '<span>Time<br>TBC</span>'}</div>
    <div class="evb-main">
      <div class="evb-head"><h3>${esc(e.client || e.title)}</h3>${chip(EVENT_STATUS[e.status], statusTone(e.status))}</div>
      ${evName({ title: e.title }, { name: e.client }) ? `<div class="evb-sub">${esc(e.title)}</div>` : ''}
      <div class="evb-facts">${facts.map(esc).join(' · ')}</div>
      ${where ? `<div class="evb-where">${IC.pin(15)} ${esc(where)}</div>` : ''}
      ${boardSendOff(e)}${runLine(e.run_status, e.run_left_at, e.run_arrived_at, e.run_done_at, CFG.v ? sendOff(e, e.travel_mins != null ? { mins: e.travel_mins } : null, CFG.v) : null)}
      ${e.allergy ? `<div class="evb-warn">Allergies: ${esc(e.allergy)}</div>` : ''}
      ${e.special ? `<div class="evb-note">Special requests: ${esc(e.special)}</div>` : ''}
      <details class="evb-det"${open ? ' open' : ''}><summary>Menu${(e.menu || []).length ? ` (${e.menu.length})` : ''}</summary>${menu}</details>
      <div class="evb-foot"><span class="mut small">${esc(e.ref)}${NOT_APPROVED.includes(e.status) ? ' · not yet confirmed by the client' : ''}</span>${doneBtn(e, 'sm')}${member('catering') ? `<a href="#/c/event/${e.id}">Open event →</a>` : ''}</div>
    </div></article>`;
}
routes.events = async () => {
  clearTimeout(S.evTimer); const tick = () => { if (!location.hash.startsWith('#/events')) return; if (document.querySelector('.modal') || document.querySelector('[data-evsearch]')?.value) { S.evTimer = setTimeout(tick, 30000); return; } refresh(); };
  S.evTimer = setTimeout(tick, 60000);   // new bookings show up within a minute
  const t = today(), tm = addDays(t, 1);
  const [all] = await Promise.all([db.rpc('events_board', { p_from: t, p_to: addDays(t, BOARD_DAYS) }), appCfg()]);
  const FIN = ['done', 'closed'], rows = all.filter(e => !FIN.includes(e.status)), fin = all.filter(e => FIN.includes(e.status));
  const on = d => rows.filter(e => e.event_date === d), later = rows.filter(e => e.event_date > tm);
  const sec = (cls, title, sub, list, open, empty) => `<section class="evb-sec ${cls}"><h2>${title} <span class="evb-n">${list.length}</span><span class="evb-d">${sub}</span></h2>
    ${list.length ? list.map(e => boardCard(e, open)).join('') : `<div class="evb-empty">${empty}</div>`}</section>`;
  const days = [...new Set(later.map(e => e.event_date))];
  return `<div class="row"><h1>Events</h1><span class="sp"></span><button class="ghost" data-act="daySum">Events summary</button>${member('catering') ? '<a class="btn ghost" href="#/c/events">Catering list</a>' : ''}</div>
    <p class="mut small" style="margin-top:-6px">What's coming up for the whole team — updates by itself every minute. Prices and client contact details aren't shown here.</p>
    <div class="ev-tools evb-tools"><div class="evs-box"><input type="search" class="evs-in" data-evsearch="board" placeholder="Search client, date (dec 20), venue, dish…" autocomplete="off" aria-label="Search upcoming events" aria-autocomplete="list"><div class="evs-sug" hidden></div></div></div>
    ${sec('today', 'Today', fmtLong(t), on(t), true, fin.length ? 'All of today\'s events are done.' : 'No events today.')}
    ${fin.length ? `<details class="card evb-fin"><summary>Done <span class="evb-n">${fin.length}</span> <span class="small mut">moved here once marked done${member('catering') ? ' · older ones are under <a href="#/c/events/past">Catering list → Past</a>' : ''}</span></summary>${fin.map(e => boardCard(e, false)).join('')}</details>` : ''}
    ${sec('tmr', 'Tomorrow', fmtLong(tm), on(tm), true, 'No events tomorrow.')}
    <section class="evb-sec later"><h2>Upcoming <span class="evb-n">${later.length}</span><span class="evb-d">next ${BOARD_DAYS - 1} days</span></h2>
    ${later.length ? days.map(d => `<h4 class="evb-day">${esc(fmtLong(d))}</h4>${later.filter(e => e.event_date === d).map(e => boardCard(e, false)).join('')}`).join('') : '<div class="evb-empty">Nothing booked yet.</div>'}</section>`;
};

/* ================= AFTER-EVENT CHECK (on-call staff, coordinators, chefs, drivers, managers) ================= */
const canCheck = () => isAdmin() || can('catering', 'on_call', 'coordinator', 'event_specialist', 'manager', 'chef', 'head_chef', 'driver');
const LEFT_L = { none: 'None', little: 'A little', half: 'About half', most: 'Most of it' };
const LEFT_TO = { client: 'Given to the client', brought_back: 'Brought back', staff: 'Given to staff', discarded: 'Thrown away' };
const ISSUES = ['Arrived late', 'Food ran short', 'Client complained', 'Equipment broken or lost', 'Short on staff', 'Venue problem', 'Food quality'];
const MOOD = { happy: 'Happy', ok: 'Okay', unhappy: 'Not happy' };
async function evClientNames(evs) {
  const ids = [...new Set(evs.map(e => e.client_id).filter(Boolean))], m = {};
  if (ids.length) (await db.select('clients', { cols: 'id,name', in: { id: ids } }).catch(() => [])).forEach(c => m[c.id] = c.name);
  return e => m[e.client_id] || e.sheet?.client || e.title || 'Event';
}
routes['c/after'] = async id => {
  if (!canCheck()) return '<div class="card">The after-event check is for the on-call staff, coordinators, chefs, drivers and managers.</div>';
  if (id) return afterForm(id);
  const t = today();
  let evs, checks;
  try { [evs, checks] = await Promise.all([db.select('events', { gte: { event_date: addDays(t, -14) }, lte: { event_date: addDays(t, 1) }, order: [['event_date', false], ['serve_time']] }), db.select('event_checks', { cols: 'event_id,served_pax,filed_at,client_mood,equipment_ok' })]); }
  catch (e) { return '<div class="card">The after-event check needs the latest database update (SQL 47).</div>'; }
  evs = evs.filter(e => !['inquiry', 'draft', 'cancelled', 'for_client_approval'].includes(e.status));
  const done = Object.fromEntries(checks.map(c => [c.event_id, c])), nm = await evClientNames(evs);
  const card = e => { const c = done[e.id], future = e.event_date > t;
    return `<a class="ac-row${c ? ' ok' : future ? '' : ' need'}" href="#/c/after/${e.id}"><div class="ac-d"><b>${new Date(e.event_date + 'T00:00:00+08:00').toLocaleDateString('en-US', { day: 'numeric' })}</b><span>${new Date(e.event_date + 'T00:00:00+08:00').toLocaleDateString('en-US', { month: 'short' })}</span></div>
      <div class="ac-m"><b>${esc(nm(e))}</b><span>${[e.serve_time ? fmtHM(atMnl(e.event_date, e.serve_time.slice(0, 5))) : '', e.venue, e.pax ? e.pax + ' guests' : ''].filter(Boolean).map(esc).join(' · ')}</span></div>
      <span class="ac-s">${c ? `Done${c.served_pax != null ? ' · ' + c.served_pax + ' served' : ''}` : future ? 'Tomorrow' : 'Fill in'}</span></a>`; };
  const need = evs.filter(e => !done[e.id] && e.event_date <= t), rest = evs.filter(e => done[e.id] || e.event_date > t);
  return `<div class="ac-wrap"><h1>After-event checks</h1>
    <p class="mut">After each event, tap it and answer the questions: how many guests were served, the food left over, the equipment, and anything that happened. It takes about two minutes.</p>
    <h2 class="ac-h">To fill in <span class="chip ${need.length ? 'warn' : 'ok'}">${need.length}</span></h2>
    ${need.length ? need.map(card).join('') : '<p class="ok-t">All caught up. No events waiting for a check.</p>'}
    ${rest.length ? `<h2 class="ac-h">Done and coming up</h2>${rest.map(card).join('')}` : ''}</div>`;
};
async function afterForm(id) {
  const [[e], menu, [c]] = await Promise.all([db.select('events', { eq: { id } }), db.select('event_menu', { eq: { event_id: id }, order: [['sort'], ['course']] }), db.select('event_checks', { eq: { event_id: id } })]);
  if (!e) return '<div class="card">Event not found.</div>';
  const nm = (await evClientNames([e]))(e), x = c || {}, left = Object.fromEntries((x.food_left || []).map(f => [f.dish, f.level]));
  const dishes = [...new Set(menu.map(m => m.dish_id ? S.dishById[m.dish_id]?.name : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name).filter(Boolean))];
  const radio = (name, val, label, on) => `<label class="segb"><input type="radio" name="${name}" value="${esc(val)}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  return `<div class="ac-wrap"><p><a href="#/c/after">‹ After-event checks</a></p>
   <form data-form="evCheck" data-id="${id}" data-dishes="${esc(JSON.stringify(dishes))}" class="ac-form">
    <div class="ac-ev"><b>${esc(nm)}</b><span>${esc(fmtLong(e.event_date))}${e.venue ? ' · ' + esc(e.venue) : ''}</span><span>${e.pax ? 'Booked for ' + e.pax + ' guests' : ''}${e.kind ? ' · ' + esc(KIND[e.kind] || '') : ''}</span>${c ? `<span class="ok-t small">Filled ${esc(fmtT(c.filed_at))}${c.updated_at && c.updated_at !== c.filed_at ? ', updated ' + esc(fmtT(c.updated_at)) : ''}. You can still correct it.</span>` : ''}</div>
    <section class="ac-q"><h3><i>1</i>How many guests were served?</h3>
     <div class="row" style="gap:10px;flex-wrap:wrap"><input name="served" type="number" inputmode="numeric" min="0" max="5000" value="${x.served_pax ?? ''}" placeholder="Number" class="ac-num" required>${e.pax ? `<button type="button" class="ghost" data-same="${e.pax}">Same as booked (${e.pax})</button>` : ''}</div></section>
    <section class="ac-q"><h3><i>2</i>Food left over</h3>
     ${dishes.length ? dishes.map((d, i) => `<div class="ac-dish"><span>${esc(d)}</span><div class="segs">${Object.entries(LEFT_L).map(([k, l]) => radio('left' + i, k, l, (left[d] || 'none') === k)).join('')}</div></div>`).join('') : '<p class="small mut">No menu on this event. Write the leftovers in the notes below.</p>'}
     <p class="ac-sub">Where did the leftover food go?</p><div class="segs wrap">${Object.entries(LEFT_TO).map(([k, l]) => radio('left_to', k, l, x.leftover_to === k)).join('')}${radio('left_to', '', 'No leftovers', !x.leftover_to && !!c)}</div></section>
    <section class="ac-q"><h3><i>3</i>Did all the equipment come back in good condition?</h3>
     <div class="segs">${radio('eq', 'yes', 'Yes, all complete', x.equipment_ok === true)}${radio('eq', 'no', 'No', x.equipment_ok === false)}</div>
     <label class="ac-eqn"${x.equipment_ok === false ? '' : ' hidden'}>What is missing or broken?<textarea name="eq_note" rows="2" placeholder="e.g. 1 chafing dish lid missing, 2 glasses broken">${esc(x.equipment_note || '')}</textarea></label></section>
    <section class="ac-q"><h3><i>4</i>Did anything happen? <small>Tap all that apply</small></h3>
     <div class="segs wrap">${ISSUES.map(k => `<label class="segb chk"><input type="checkbox" name="issue" value="${esc(k)}"${(x.issues || []).includes(k) ? ' checked' : ''}><span>${esc(k)}</span></label>`).join('')}</div>
     <textarea name="notes" rows="3" placeholder="Anything the office should know: what happened, what the client said, requests for next time">${esc(x.notes || '')}</textarea></section>
    <section class="ac-q"><h3><i>5</i>How was the client at the end?</h3>
     <div class="segs">${Object.entries(MOOD).map(([k, l]) => radio('mood', k, l, x.client_mood === k)).join('')}</div></section>
    <div class="ac-save"><button class="pri big">${c ? 'Save changes' : 'Submit check'}</button></div>
   </form></div>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-same]'); if (b) { const i = b.closest('form').served; i.value = b.dataset.same; } });
document.addEventListener('change', e => { if (e.target.name === 'eq' && e.target.closest('.ac-form')) { const l = e.target.closest('form').querySelector('.ac-eqn'); l.hidden = e.target.value !== 'no'; if (!l.hidden) l.querySelector('textarea').focus(); } });

// On the event page: the check, read-only, for the office
function afterCard(e, c) {
  if (!c) return e.event_date <= today() && !['cancelled', 'inquiry', 'draft'].includes(e.status) ? `<section class="card ac-card"><div class="row"><h2>After-event check</h2><span class="sp"></span>${canCheck() ? `<a class="btn pri" href="#/c/after/${e.id}">Fill in</a>` : ''}</div><p class="small mut">Not filled in yet.</p></section>` : '';
  const left = (c.food_left || []).filter(f => f.level && f.level !== 'none');
  return `<section class="card ac-card"><div class="row"><h2>After-event check</h2><span class="sp"></span><span class="small mut">${esc(fmtT(c.filed_at))}</span>${canCheck() ? `<a class="btn ghost sm" href="#/c/after/${e.id}">Edit</a>` : ''}</div>
    <div class="kpis"><div><span>Guests served</span><b>${c.served_pax ?? '—'}</b><small>${e.pax ? 'booked ' + e.pax : ''}</small></div><div><span>Equipment</span><b class="${c.equipment_ok ? 'ok-t' : 'bad-t'}">${c.equipment_ok ? 'Complete' : 'Missing / broken'}</b><small>${esc(c.equipment_note || '')}</small></div>
      <div><span>Client</span><b class="${c.client_mood === 'unhappy' ? 'bad-t' : c.client_mood === 'happy' ? 'ok-t' : ''}">${MOOD[c.client_mood] || '—'}</b></div></div>
    <p><b>Food left over:</b> ${left.length ? left.map(f => `${esc(f.dish)} (${LEFT_L[f.level].toLowerCase()})`).join(', ') : 'none'}${c.leftover_to ? ' · ' + esc(LEFT_TO[c.leftover_to] || c.leftover_to).toLowerCase() : ''}</p>
    ${(c.issues || []).length ? `<p><b>What happened:</b> ${c.issues.map(i => `<span class="chip warn">${esc(i)}</span>`).join(' ')}</p>` : ''}${c.notes ? `<p class="ac-notes">${esc(c.notes)}</p>` : ''}</section>`;
}

/* ================= EVENTS ================= */
// The client is the headline; the event name is optional (shown only when it adds something)
const evClient = (e, c) => c?.name || e.sheet?.client || e.title;
const evName = (e, c) => { const n = (e.title || '').trim(), cl = evClient(e, c); return n && n !== cl && !n.startsWith(cl + ' · ') ? n : ''; };
const evSub = (e, c) => evName(e, c) || e.event_type || '';
// Money (contract price) lives in event_finance, readable only by finance, catering managers and the owner
async function contractOf(ids) { const m = {}; if (ids.length && can('catering', 'manager', 'finance')) (await db.select('event_finance', { cols: 'event_id,contract_price', in: { event_id: ids } })).forEach(r => m[r.event_id] = r.contract_price); return m; }
async function saveContract(id, f) { if (!('contract_price' in f) || !can('catering', 'manager', 'finance')) return; await db.upsert('event_finance', { event_id: id, contract_price: f.contract_price === '' ? null : num(f.contract_price), updated_at: new Date().toISOString() }, 'event_id'); }
const autoTitle = (client, type) => [client, type].filter(Boolean).join(' · ');
// Delete (as in /ops): anyone in catering while the client hasn't approved yet; after that only the owner
const NOT_APPROVED = ['inquiry', 'draft', 'for_client_approval'];
const canDelEvent = e => isAdmin() || can('catering', 'manager', 'event_specialist') || (member('catering') && NOT_APPROVED.includes(e.status));
const delEvBtn = (e, label, cls = 'x') => canDelEvent(e) ? `<button type="button" class="${cls}" data-act="delEvent" data-id="${e.id}" data-name="${esc(e._name || e.title || '')}" data-ref="${esc(e.ref || '')}" title="Delete this event">${label}</button>` : '';
async function saveClient(f, current) {
  const name = (f.client_name || '').trim(), phone = (f.client_phone || '').trim() || null, email = (f.client_email || '').trim() || null;
  if (!name) return current?.id || null;
  if (current && current.name === name) { if (phone !== (current.phone || null) || (email && email !== current.email)) await db.update('clients', { phone, ...(email ? { email } : {}) }, { id: current.id }); return current.id; }
  return (await db.insert('clients', { name, phone, email }))[0].id;
}
routes['c/events'] = async arg => {
  const tab = arg || 'upcoming', t = today();
  const opts = { cols: 'id,ref,title,kind,event_type,event_date,serve_time,pax,status,venue,client_id,sheet', order: [['event_date', tab !== 'past']] };
  if (tab === 'upcoming') opts.gte = { event_date: t }; if (tab === 'past') opts.lte = { event_date: t };
  const all = await db.select('events', opts);
  // status filter: one chip per status with its count in this tab; no chip = the usual list (Upcoming hides done, closed, cancelled)
  const stN = {}; all.forEach(e => stN[e.status] = (stN[e.status] || 0) + 1);
  let st = EVF.st && stN[EVF.st] ? EVF.st : '';
  let ev = st ? all.filter(e => e.status === st) : tab === 'upcoming' ? all.filter(e => !['cancelled', 'closed', 'done'].includes(e.status)) : all;   // done events move to Past
  const stChips = `<div class="evst" role="tablist" aria-label="Filter by status"><button type="button" data-evst="" class="${st ? '' : 'on'}">${tab === 'upcoming' ? 'All open' : 'All'} <i>${tab === 'upcoming' ? all.filter(e => !['cancelled', 'closed', 'done'].includes(e.status)).length : all.length}</i></button>${
    Object.keys(EVENT_STATUS).filter(k => stN[k]).map(k => `<button type="button" data-evst="${k}" class="st-${k}${st === k ? ' on' : ''}">${esc(EVENT_STATUS[k])} <i>${stN[k]}</i></button>`).join('')}</div>`;
  const cids = [...new Set(ev.map(e => e.client_id).filter(Boolean))], cl = {};
  if (cids.length) (await db.select('clients', { cols: 'id,name', in: { id: cids } })).forEach(c => cl[c.id] = c);
  const MM = canBill() ? await moneyOf(ev.map(e => e.id)) : {};
  const tabs = [['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']];
  const dups = eventAdmin() ? await db.rpc('event_duplicates').catch(() => []) : [];
  const row = e => `<a class="li" href="#/c/event/${e.id}"><div class="li-date"><b>${esc(fmtD(e.event_date).split(',')[0])}</b><span>${esc(fmtD(e.event_date).split(',').slice(1).join(','))}</span></div>
      <div class="li-main"><b>${esc(evClient(e, cl[e.client_id]))}</b><span class="mut small">${evSub(e, cl[e.client_id]) ? esc(evSub(e, cl[e.client_id])) + ' · ' : ''}${esc(e.ref)} · ${KIND[e.kind]}${e.pax ? ' · ' + e.pax + ' guests' : ''}${e.serve_time ? ' · ' + fmtClock(e.serve_time) : ''}${e.venue ? ' · ' + esc(e.venue) : ''}</span></div>
      <span class="li-act"><span class="li-st">${['partial', 'paid', 'over'].includes(MM[e.id]?.status) ? payChip(MM[e.id]) : ''}${chip(EVENT_STATUS[e.status], statusTone(e.status))}</span>${e.status === 'done' ? '' : doneBtn(e, 'sm')}<button class="pdf sm" data-act="evPdf" data-id="${e.id}" title="Print the event sheet">PDF</button><button class="pdf sm" data-act="kitchenPdf" data-id="${e.id}" title="Kitchen sheet: what to cook, times and reminders">Kitchen</button>${delEvBtn({ ...e, _name: evClient(e, cl[e.client_id]) }, '') || '<span class="x-ph"></span>'}</span></a>`;
  return `<div class="row"><h1>Events</h1><span class="sp"></span><button class="ghost" data-act="daySum">Events summary</button>${can('catering', 'event_specialist', 'manager') ? '<a class="btn pri" href="#/c/event-new">＋ New event</a>' : ''}</div>
   ${dups.length ? `<a class="hw-inbox" href="#/c/duplicates"><b>${dups.length}</b><span>possible duplicate event${dups.length > 1 ? 's' : ''} (same client, same day)</span><em>Review →</em></a>` : ''}
   <div class="ev-tools"><div class="seg">${tabs.map(([k, l]) => `<a href="#/c/events/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
     <div class="evs-box"><input type="search" class="evs-in" data-evsearch placeholder="Search client, date (dec 20), ref, venue…" autocomplete="off" aria-label="Search events" aria-autocomplete="list"><div class="evs-sug" hidden></div></div></div>
   ${stChips}
   ${ev.length ? (tab === 'upcoming' ? [['Today', ev.filter(e => e.event_date === t)], ['Tomorrow', ev.filter(e => e.event_date === addDays(t, 1))], ['Upcoming', ev.filter(e => e.event_date > addDays(t, 1))]] : [['', ev]])
      .filter(([h, g]) => g.length || h === 'Today').map(([h, g]) => `${h ? `<h2 class="ev-grp">${h} <span class="evb-n">${g.length}</span>${h !== 'Upcoming' && g.length ? `<span class="evd-sum">${evDaySum(g)}</span>` : ''}</h2>` : ''}${g.length
        ? (h === 'Today' || h === 'Tomorrow' ? `<div class="list">${g.map(row).join('')}</div>` : evDays(g, t).map(([d, list]) => `<section class="evd${d === t ? ' is-today' : ''}"><div class="evd-h"><span class="evd-dow">${esc(new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Asia/Manila' }))}</span><b>${esc(new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }))}</b><span class="evd-sum">${evDaySum(list)}</span></div><div class="list">${list.map(row).join('')}</div></section>`).join(''))
        : '<div class="empty small">No events today.</div>'}`).join('') : '<div class="empty">No events here.</div>'}`;
};


const EVF = { st: (() => { try { return sessionStorage.getItem('rom-evst') || ''; } catch (e) { return ''; } })() };
document.addEventListener('click', e => { const b = e.target.closest('[data-evst]'); if (!b) return;
  EVF.st = b.dataset.evst; try { sessionStorage.setItem('rom-evst', EVF.st); } catch (x) {} refresh(); });
// Events list: one block per day, with how many events and guests that day
const evDays = (ev, t) => { const m = new Map(); ev.forEach(e => { m.has(e.event_date) || m.set(e.event_date, []); m.get(e.event_date).push(e); }); return [...m]; };
const evDaySum = list => { const pax = list.reduce((a, e) => a + (+e.pax || 0), 0), conf = list.filter(e => !NOT_APPROVED.includes(e.status)).length;
  return `${list.length} event${list.length > 1 ? 's' : ''}${pax ? ` · ${pax.toLocaleString('en-US')} guests` : ''}${conf < list.length ? ` · ${list.length - conf} not confirmed` : ''}`; };
// ---- Event search with suggestions as you type: client, ref, venue, occasion, contact, phone; every date and status ----
const EVS = { at: {}, idx: {}, sel: -1 };
const evsNorm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase();
async function evsIndex(src) {
  src = src || 'cat';
  if (EVS.idx[src] && Date.now() - (EVS.at[src] || 0) < 60000) return EVS.idx[src];
  if (src === 'board') {   // the team board: upcoming events only, no client phones; menus are searchable too
    const rows = (await db.rpc('events_board', { p_from: today(), p_to: addDays(today(), BOARD_DAYS) })).filter(e => !['done', 'closed'].includes(e.status));
    EVS.idx.board = rows.map(e => ({ e, name: e.client || e.title, href: '#evb-' + e.id,
      hay: evsNorm([e.client, e.title, e.ref, e.venue, e.event_type, KIND[e.kind], fmtD(e.event_date), ...(e.menu || []).map(m => m.name)].join(' · ')) }));
    EVS.at.board = Date.now(); return EVS.idx.board;
  }
  const ev = await db.select('events', { cols: 'id,ref,title,kind,event_type,event_date,serve_time,pax,status,venue,client_id,sheet', order: [['event_date', false]] });
  const ids = [...new Set(ev.map(e => e.client_id).filter(Boolean))], cl = {};
  if (ids.length) (await db.select('clients', { cols: 'id,name,phone', in: { id: ids } })).forEach(c => cl[c.id] = c);
  EVS.list = ev.map(e => { const c = cl[e.client_id] || {}, sh = e.sheet || {}, name = evClient(e, c);
    const phone = [c.phone, sh.mobile].filter(Boolean).join(' ');
    return { e, name, href: '#/c/event/' + e.id, hay: evsNorm([name, e.title, e.ref, e.venue, e.event_type, sh.contact, phone, phone.replace(/\D/g, ''), KIND[e.kind], fmtD(e.event_date)].join(' · ')) }; });
  EVS.at.cat = Date.now(); return (EVS.idx.cat = EVS.list);
}
// Dates in the search: "dec 20", "december 20", "20 dec", "12/20", "2026-12-20", "today", "tomorrow", or a month alone ("december")
const EVS_MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const EVS_MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
function evsDate(q) {
  const p2 = n => String(n).padStart(2, '0'), mon = m => EVS_MON.indexOf(m.slice(0, 3)) + 1;
  const md = (m, d, y) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null; const k = p2(m) + '-' + p2(d); y = y && String(y).length === 2 ? '20' + y : y; return y ? (x => x === `${y}-${k}`) : (x => x.slice(5) === k); };
  const R = [
    [/\b(today|tomorrow|yesterday)\b/, m => { const d = addDays(today(), { today: 0, tomorrow: 1, yesterday: -1 }[m[1]]); return x => x === d; }],
    [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, m => md(+m[2], +m[3], m[1])],
    [new RegExp('\\b' + EVS_MONTH + '\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b'), m => md(mon(m[1]), +m[2], m[3])],
    [new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + EVS_MONTH + '\\b(?:,?\\s+(\\d{4}))?'), m => md(mon(m[2]), +m[1], m[3])],
    [/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2}|\d{4}))?\b/, m => md(+m[1], +m[2], m[3])],
    [new RegExp('^' + EVS_MONTH + '$|^' + EVS_MONTH + '\\s+(\\d{4})$'), m => { const k = p2(mon(m[1] || m[2])); return m[3] ? (x => x.slice(0, 7) === m[3] + '-' + k) : (x => x.slice(5, 7) === k); }],
  ];
  for (const [re, f] of R) { const m = q.match(re); if (m) { const test = f(m); if (test) return { test, rest: (q.slice(0, m.index) + ' ' + q.slice(m.index + m[0].length)).trim() }; } }
  return null;
}
function evsFind(q, src) {
  q = evsNorm(q).trim(); if (!q) return [];
  const dt = evsDate(q), words = (dt ? dt.rest : q).split(/\s+/).filter(Boolean);
  const t = today();
  return (EVS.idx[src || 'cat'] || []).filter(x => (!dt || dt.test(x.e.event_date)) && words.every(w => x.hay.includes(w.replace(/^0/, '')) || x.hay.includes(w)))
    .map(x => { const n = evsNorm(x.name); const score = (dt || !words.length ? 0 : n.startsWith(words[0]) ? 0 : n.split(/\s+/).some(p => p.startsWith(words[0])) ? 1 : 2) * 1e9 + Math.abs(Date.parse(x.e.event_date) - Date.parse(t)) / 864e5 + (x.e.event_date < t ? 1e5 : 0); return { ...x, score }; })
    .sort((a, b) => dt ? (a.e.event_date.localeCompare(b.e.event_date) || String(a.e.serve_time || '').localeCompare(String(b.e.serve_time || ''))) : a.score - b.score).slice(0, dt ? 30 : 8);
}
const evsMark = (txt, q) => { let h = esc(txt); evsNorm(q).split(/\s+/).filter(w => w.length > 1).forEach(w => { const i = evsNorm(txt).indexOf(w); if (i >= 0 && evsNorm(txt).length === txt.length) h = esc(txt.slice(0, i)) + '<mark>' + esc(txt.slice(i, i + w.length)) + '</mark>' + esc(txt.slice(i + w.length)); }); return h; };
function evsShow(inp) {
  const box = inp.parentElement.querySelector('.evs-sug'), q = inp.value.trim(), src = inp.dataset.evsearch || 'cat';
  if (!q || !EVS.idx[src]) { box.hidden = true; box.innerHTML = ''; return; }
  const hits = evsFind(q, src); EVS.sel = hits.length ? 0 : -1; EVS.hits = hits;
  box.innerHTML = hits.length ? hits.map((x, i) => `<a class="evs-it${i === 0 ? ' on' : ''}" href="${x.href}" data-i="${i}"><div class="evs-d"><b>${esc(fmtD(x.e.event_date).split(',')[0])}</b><span>${esc(fmtD(x.e.event_date).split(',').slice(1).join(',').trim())}</span></div>
      <div class="evs-m"><b>${evsMark(x.name, q)}</b><span>${esc([x.e.event_type, x.e.ref, x.e.pax ? x.e.pax + ' guests' : '', x.e.venue].filter(Boolean).join(' · '))}</span></div>${chip(EVENT_STATUS[x.e.status], statusTone(x.e.status))}</a>`).join('')
    : `<div class="evs-none">No ${src === 'board' ? 'upcoming ' : ''}event matches “${esc(q)}”.</div>`;
  box.hidden = false;
}
document.addEventListener('input', async e => {
  const inp = e.target.closest('[data-evsearch]'); if (!inp) return;
  const src = inp.dataset.evsearch || 'cat';
  if (!EVS.idx[src] || Date.now() - (EVS.at[src] || 0) > 60000) { try { await evsIndex(src); } catch (x) { return; } }
  evsShow(inp);
});
document.addEventListener('focusin', e => { const i = e.target.closest('[data-evsearch]'); if (i) evsIndex(i.dataset.evsearch || 'cat').catch(() => {}); });
// Board: a suggestion scrolls to that event's card, opens its menu and flashes it
function evsJump(href) {
  if (!href.startsWith('#evb-')) return go(href);
  const card = document.getElementById(href.slice(1)); if (!card) return;
  card.querySelector('.evb-det')?.setAttribute('open', '');
  card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.remove('evb-flash'); void card.offsetWidth; card.classList.add('evb-flash');
}
document.addEventListener('keydown', e => {
  const inp = e.target.closest('[data-evsearch]'); if (!inp) return;
  const box = inp.parentElement.querySelector('.evs-sug'), items = [...box.querySelectorAll('.evs-it')];
  if (e.key === 'Escape') { inp.value = ''; box.hidden = true; return; }
  if (!items.length || box.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); EVS.sel = (EVS.sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((a, i) => a.classList.toggle('on', i === EVS.sel)); items[EVS.sel].scrollIntoView({ block: 'nearest' }); }
  if (e.key === 'Enter') { e.preventDefault(); const a = items[Math.max(0, EVS.sel)]; if (a) { box.hidden = true; evsJump(a.getAttribute('href')); } }
});
document.addEventListener('click', e => { const it = e.target.closest('.evs-it[href^="#evb-"]'); if (it) { e.preventDefault(); evsJump(it.getAttribute('href')); }
  document.querySelectorAll('.evs-sug:not([hidden])').forEach(b => { if (!b.parentElement.contains(e.target) || e.target.closest('.evs-it')) b.hidden = true; }); });

routes['c/event-new'] = async () => {
  if (!can('catering', 'event_specialist', 'manager')) return '<div class="card">Only the owner, managers and event specialists can create events.</div>';
  return `<h1>New event</h1><form class="card" data-form="newEvent">
    <h3 style="margin-top:0">Client</h3>
    <div class="grid">
     <label>Client name *<input name="client_name" required placeholder="e.g. Maria Santos, or UNILAB" autocapitalize="words"></label>
     <label>Mobile<input name="client_phone" inputmode="tel" placeholder="09XX XXX XXXX"></label>
     <label>Email<input name="client_email" type="email"></label>
    </div>
    <h3>Event</h3>
    <div class="grid">
     <label>Order type<select name="kind">${Object.entries(KIND).map(([k, l]) => opt(k, l)).join('')}</select></label>
     <label>Occasion<select name="event_type">${opt('', '—')}${EV_TYPES.map(x => opt(x, x)).join('')}</select></label>
     <label>Date *<input name="event_date" type="date" required value="${today()}"></label>
     <label>Serving, ready or tasting time<input name="serve_time" type="time"></label>
     <label>Guests<input name="pax" type="number" min="0" inputmode="numeric"></label>
     <label>Venue / delivery address<input name="venue"></label>
     ${can('catering', 'manager', 'finance') ? '<label>Contract price ₱<input name="contract_price" type="number" step="any" min="0"></label>' : ''}
     <label>Event name (optional)<input name="title" placeholder="e.g. 100th Anniversary"></label>
    </div><p class="small mut">Leave the event name blank and the client's name is used. Next, the event page opens and you add the menu there.</p>
    <div class="row end"><a class="btn ghost" href="#/c/events">Cancel</a><button class="pri">Create event</button></div></form>`;
};
const FORMS = {};
FORMS.newEvent = async f => {
  if (!(f.client_name || '').trim()) return toast('Enter the client name.', true);
  const client_id = await saveClient(f, null);
  const row = { kind: f.kind, title: (f.title || '').trim() || autoTitle(f.client_name.trim(), f.event_type), event_type: f.event_type || null, event_date: f.event_date, serve_time: f.serve_time || null,
    pax: f.pax ? parseInt(f.pax) : null, venue: f.venue || null, client_id, status: 'draft' };
  const ev = (await db.insert('events', row))[0];
  if (f.contract_price) await saveContract(ev.id, f);
  toast(`Event ${ev.ref} created — now add the menu.`); go('#/c/event/' + ev.id);
};

/* ================= who changed an event, live refresh, no silent overwrites (same as /ops Event sheets) ================= */
const whenFull = t => t ? new Date(t).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const clockOf = t => new Date(t || Date.now()).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const NAMES = {};
async function namesOf(ids) {
  const want = [...new Set(ids.filter(x => x && !(x in NAMES)))];
  if (want.length) (await db.select('profiles', { cols: 'id,full_name', in: { id: want } }).catch(() => [])).forEach(p => NAMES[p.id] = p.full_name);
  return NAMES;
}
const nameOf = id => id === S.me?.id ? 'You' : (NAMES[id] || 'Someone');
function changedLine(ev) {
  const t = ev.updated_at && ev.updated_at !== ev.created_at ? `Last changed by <b>${esc(nameOf(ev.updated_by))}</b> · ${esc(whenFull(ev.updated_at))}` : '';
  const c = ev.created_at ? `${t ? ' <span class="mut">· ' : ''}created by ${esc(nameOf(ev.created_by))}, ${esc(whenFull(ev.created_at))}${t ? '</span>' : ''}` : '';
  const h = (isAdmin() || isMgr()) && ev.id ? ` · <a href="#/activity/${encodeURIComponent(['', '', '', 'event', ev.id].join('|'))}">Edit history</a>` : '';
  return t || c ? `<div class="small mut changed">✎ ${t}${c}${h}</div>` : '';
}
// What each form was showing when the page opened: a save only stops if someone else changed that same part since.
const DETAIL_KEYS = [['status', 'Status'], ['client_id', 'Client'], ['title', 'Event name'], ['kind', 'Order type'], ['event_type', 'Occasion'], ['event_date', 'Date'], ['serve_time', 'Serving time'], ['pax', 'Guests'], ['venue', 'Venue']];
const SHEET_LABELS = { contact: 'Contact person', mobile: 'Mobile', email: 'Email', source: 'How they found us', call: 'Call time', pull: 'Pull-out time', coord: 'Venue coordinator', pkg: 'Package', motif: 'Motif', setup: 'Table setup', staff: 'Service staff', equip: 'Equipment', fulfil: 'Pick-up or delivery', allergy: 'Allergies', special: 'Special requests', approvedOn: 'Approved on', preparedBy: 'Prepared by' };
const EVW = { id: null, at: null, snap: null, dirty: false, busy: false, off: false, told: null };
function watchEvent(ev) {
  EVW.id = ev.id; EVW.at = ev.updated_at || null; EVW.dirty = false; EVW.told = null; EVW.off = !('updated_at' in ev);
  EVW.snap = { details: Object.fromEntries(DETAIL_KEYS.map(([k]) => [k, ev[k] ?? null])), sheet: ev.sheet || {} };
}
function changedParts(ev, part) {
  if (!EVW.snap || EVW.id !== ev.id) return [];
  if (part === 'details') return DETAIL_KEYS.filter(([k]) => String(ev[k] ?? '') !== String(EVW.snap.details[k] ?? '')).map(([, l]) => l);
  const a = EVW.snap.sheet, b = ev.sheet || {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).map(k => SHEET_LABELS[k] || k);
}
async function overwriteCheck(form, ev, part) {
  if (form.dataset.force === '1' || !ev) return false;
  const diff = changedParts(ev, part); if (!diff.length) return false;
  await namesOf([ev.updated_by]);
  form.querySelector('.conflict')?.remove();
  form.insertAdjacentHTML('afterbegin', `<div class="alert bad conflict"><b>${esc(nameOf(ev.updated_by))} changed this event${ev.updated_at ? ' at ' + esc(clockOf(ev.updated_at)) : ''} while you were editing</b> (${esc(diff.join(', '))}).
    Your typing is still in the boxes below but has <b>not been saved</b>.
    <div class="row mt"><button type="button" class="pri" data-act="keepMine">Save mine (replace theirs)</button><button type="button" class="ghost" data-act="showTheirs">Show their version</button></div></div>`);
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast('Not saved: someone else changed this event — choose which version to keep.', true);
  return true;
}
// typing in any form on the event page counts as unsaved work
document.addEventListener('input', e => { if (current === 'c/event' && e.target.closest('#main form[data-form]')) EVW.dirty = true; });
window.addEventListener('beforeunload', () => { try { draftFlushAll(); } catch (e) {} });   // typing is kept on this phone (see AUTO-SAVE), so no 'leave page?' prompt
// re-render the page but keep the open sections open
async function refreshKeep() {
  const open = [...document.querySelectorAll('#main details')].map(d => d.open);
  await refresh();
  document.querySelectorAll('#main details').forEach((d, i) => { if (open[i]) d.open = true; });
}
async function eventFreshCheck() {
  if (current !== 'c/event' || !EVW.id || EVW.off || EVW.busy || document.visibilityState !== 'visible') return;
  EVW.busy = true;
  try {
    const [r] = await db.select('events', { cols: 'updated_at,updated_by', eq: { id: EVW.id } });
    if (!r || !r.updated_at || r.updated_at === EVW.at || r.updated_at === EVW.told) return;
    if (r.updated_by === S.me?.id) { EVW.at = r.updated_at; return; }
    await namesOf([r.updated_by]);
    if (!EVW.dirty) { await refreshKeep(); toast(`This event was just updated by ${nameOf(r.updated_by)}`); return; }
    EVW.told = r.updated_at;   // they're typing: don't wipe it, just tell them
    const box = document.getElementById('evlive');
    if (box) box.innerHTML = `<div class="alert warn"><b>${esc(nameOf(r.updated_by))} just changed this event (${esc(clockOf(r.updated_at))}).</b> What you've typed is kept. When you save, you'll be asked which version to keep if you both changed the same part.
      <div class="row mt"><button type="button" class="ghost" data-act="showTheirs">Show the latest (drops what I typed)</button></div></div>`;
  } catch (e) { if (/updated_at|column/i.test(e.message || '')) EVW.off = true; }
  finally { EVW.busy = false; }
}
setInterval(eventFreshCheck, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') eventFreshCheck(); });

/* client name bar that stays at the top while scrolling the event page (like /ops) */
function evBar(ev, client) {
  const meta = [ev.event_type || KIND[ev.kind], fmtD(ev.event_date), ev.serve_time ? fmtClock(ev.serve_time) : '', ev.pax ? ev.pax + ' guests' : '', ev.venue].filter(Boolean).map(esc).join(' · ');
  return `<div class="evbar" id="evbar" aria-hidden="true"><div><b>${esc(evClient(ev, client))}</b><span>${meta}</span></div></div>`;
}
function fitHeader() { const h = document.getElementById('top'); if (h) document.documentElement.style.setProperty('--hdrH', h.offsetHeight + 'px'); }
window.addEventListener('resize', fitHeader);
let evBarObs = null;
function evBarWatch() {
  evBarObs?.disconnect(); evBarObs = null;
  const bar = document.getElementById('evbar'), head = document.getElementById('evhead'); if (!bar || !head) return;
  fitHeader();
  evBarObs = new IntersectionObserver(([x]) => bar.classList.toggle('show', !x.isIntersecting && x.boundingClientRect.top < 200), { rootMargin: `-${document.getElementById('top')?.offsetHeight || 0}px 0px 0px 0px` });
  evBarObs.observe(head);
}

routes['c/event'] = async id => {
  const [ev] = await db.select('events', { eq: { id } }); if (!ev) return '<div class="card">Event not found.</div>';
  const [menu, client, warnings, needs, prs, pick, cost, extras] = await Promise.all([
    db.select('event_menu', { eq: { event_id: id }, order: [['sort'], ['course']] }),
    ev.client_id ? db.select('clients', { eq: { id: ev.client_id } }).then(r => r[0]) : null,
    db.rpc('event_warnings', { p_event: id }),
    db.rpc('event_requirements', { p_event: id }),
    db.select('pr_overview', { eq: { event_id: id }, order: [['created_at', false]] }),
    db.select('event_pick_list', { eq: { event_id: id } }),
    db.select('event_costing', { eq: { event_id: id } }).then(r => r[0]),
    db.select('event_extra_needs', { eq: { event_id: id } }),
  ]);
  const check = await db.select('event_checks', { eq: { event_id: id } }).then(r => r[0]).catch(() => null);
  const xfers = await db.select('kitchen_moves', { eq: { event_id: id }, order: [['count_date']] }).catch(() => []);
  ev.contract_price = (await contractOf([ev.id]))[ev.id] ?? null;
  const B = await billBundle(ev, client);
  const names = await namesOf([ev.updated_by, ev.created_by]);
  watchEvent(ev, names);
  const recipeState = {}; const dishIds = [...new Set(menu.map(m => m.dish_id).filter(Boolean))];
  if (dishIds.length) (await db.select('recipes', { cols: 'dish_id,status', in: { dish_id: dishIds } })).forEach(r => recipeState[r.dish_id] = r.status);
  const open = !['done', 'closed', 'cancelled'].includes(ev.status);
  const canMenu = open && can('catering', 'event_specialist', 'coordinator', 'manager');   // chefs and kitchen staff read the menu; the event team changes it
  const canEdit = ev.status !== 'closed' && can('catering', 'event_specialist', 'coordinator', 'manager', 'finance');
  const byCourse = COURSES.map(c => [c, menu.filter(m => m.course === c)]).concat([['Other', menu.filter(m => !COURSES.includes(m.course))]]).filter(([, l]) => l.length);
  const lineName = m => m.dish_id ? S.dishById[m.dish_id]?.name : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name;
  const lineFlag = m => m.custom_name && !m.dish_id && !m.pack_id ? 'Off-menu' : m.dish_id ? (recipeState[m.dish_id] === 'verified' ? '' : recipeState[m.dish_id] ? 'Recipe not final' : 'No recipe yet') : '';
  const lineChip = m => lineFlag(m) ? chip(lineFlag(m), 'warn') : '';
  const toBuy = needs.filter(n => num(n.to_buy) > 0);
  const margin = cost && ev.contract_price ? num(ev.contract_price) - num(cost.total_cost) : null;
  return `${evBar(ev, client)}<div class="row"><a href="#/c/events" class="back">‹ Events</a></div>
  <div id="evlive"></div>
  <div class="row" id="evhead"><h1>${esc(evClient(ev, client))}</h1>${canEdit && ev.status !== 'closed' ? `<label class="st-pick tone-${statusTone(ev.status) || 'plain'}" title="Change the status"><span class="sr">Status</span><select data-evstatus="${ev.id}">${Object.entries(EVENT_STATUS).filter(([k]) => k !== 'closed').map(([k, l]) => opt(k, l, ev.status === k)).join('')}</select></label>` : chip(EVENT_STATUS[ev.status], statusTone(ev.status))}<span class="sp"></span>${doneBtn(ev, 'lg')}<button class="pdf lg" data-act="evPdf" data-id="${ev.id}" title="Print the one-page event sheet: works at any status, for the team's hard copy">Print event sheet (PDF)</button><button class="pdf lg" data-act="kitchenPdf" data-id="${ev.id}" title="Internal sheet for the kitchen: what to cook, times and reminders">Kitchen sheet (PDF)</button></div>
  ${evHero(ev, client)}
  ${await evAssist(ev, client, { menu, prs, run: runTeam() && goesOut(ev) ? (await db.rpc('runs_for', { p_date: ev.event_date }).catch(() => [])).find(r => r.id === ev.id) : null })}
  ${changedLine(ev, names)}

  ${canEdit ? `<details class="card evdet"><summary>Event details <span class="small mut">— booking, client and what prints on the event sheet</span></summary><form data-form="editEvent" data-id="${ev.id}" class="mt">
    <h3>Booking</h3><div class="grid">
     <label>Status<select name="status">${Object.entries(EVENT_STATUS).filter(([k]) => k !== 'closed').map(([k, l]) => opt(k, l, ev.status === k)).join('')}</select></label>
     <label>Order type<select name="kind">${Object.entries(KIND).map(([k, l]) => opt(k, l, ev.kind === k)).join('')}</select></label>
     <label>Occasion<select name="event_type">${opt('', '—')}${EV_TYPES.map(x => opt(x, x, ev.event_type === x)).join('')}</select></label>
     <label>Event name (optional)<input name="title" value="${esc(evName(ev, client))}" placeholder="Blank = client name"></label>
     <label>Date<input name="event_date" type="date" value="${esc(ev.event_date)}" required></label>
     <label>${ev.kind === 'buffet' ? 'Serving time' : ev.kind === 'tasting' ? 'Tasting time' : 'Ready by'}<input name="serve_time" type="time" value="${esc((ev.serve_time || '').slice(0, 5))}"></label>
     <label>Guests<input name="pax" type="number" min="0" value="${esc(ev.pax ?? '')}"></label>
     <label>${ev.kind === 'buffet' || ev.kind === 'tasting' ? 'Venue' : 'Venue / delivery address'}<input name="venue" value="${esc(ev.venue || '')}"></label>
     ${canBill() ? `<label>Contract price ₱<input name="contract_price" type="number" step="any" min="0" value="${esc(ev.contract_price ?? '')}"></label>` : ''}
    </div>
    ${sheetFields(ev, client)}
    <div class="row end">${can('catering', 'manager', 'finance') && ev.status === 'done' ? `<button type="button" class="ghost" data-act="closeEvent" data-id="${ev.id}">Close event (releases leftover stock)</button>` : ''}<button type="button" class="pdf" data-act="evPdf" data-id="${ev.id}">Print PDF</button><button class="pri">Save</button></div></form></details>` : ''}
  ${ev.ops_id ? `<p class="small mut" style="margin:0 0 8px">Moved from /ops${ev.sheet?.ops_ref ? ' (' + esc(ev.sheet.ops_ref) + ')' : ''}. Billing and payments are kept here in the app.</p>` : ''}
  ${ev.booking_id || ev.sheet?.website_ref ? `<div class="alert info"><b>From a website inquiry</b>${ev.sheet?.website_ref ? ' (' + esc(ev.sheet.website_ref) + ')' : ''} · <a href="#/c/inquiry/${ev.booking_id}">see what the client sent</a>${ev.sheet?.date_missing ? '<br><b>The client gave no date</b> — a date two weeks ahead was used; set the real one under Event details.' : ''}${ev.sheet?.notes ? `<br>Client notes: ${esc(ev.sheet.notes)}` : ''}${num(ev.sheet?.estimate?.total) ? `<br>Estimate shown to the client: ${peso(ev.sheet.estimate.total)}` : ''}</div>` : ''}
  ${afterCard(ev, check)}
  ${xfers.length ? `<section class="card"><div class="row"><h2>Food from the restaurant kitchen</h2><span class="sp"></span>${canSeeCost() ? `<b>${peso(xfers.reduce((a, m) => a + (m.kind === 'from_catering' ? -1 : 1) * kmVal(m), 0))}</b>` : ''}</div>
    ${xfers.map(m => `<div class="mline"><span>${m.kind === 'from_catering' ? 'Back to the restaurant' : 'Sent to the event'} · ${fq(m.qty)} ${esc(S.dishById[m.dish_id]?.name || 'dish')}</span><span class="sp"></span><span class="small mut">${esc(fmtD(m.count_date))}${canSeeCost() && m.unit_cost ? ' · ' + peso(kmVal(m)) : ''}</span></div>`).join('')}</section>` : ''}
  <section class="card menu-card${menuSumOn() && byCourse.length ? ' sum' : ''}"><div class="row"><h2>Menu</h2><span class="sp"></span><span class="small mut">${menu.length} ${menu.length === 1 ? 'dish' : 'dishes'}${ev.kind === 'buffet' && ev.pax ? ` · buffet for ${ev.pax} guests` : ''}</span>${byCourse.length ? `<button type="button" class="ghost sm menu-tg" data-act="menuSum" aria-pressed="${menuSumOn()}">${menuSumOn() ? 'Show full menu' : 'Summary only'}</button>` : ''}</div>
   ${byCourse.length ? `<div class="menu-sum">${byCourse.map(([c, l]) => `<div><b>${esc(c)}</b><span>${sortMenu(l).map(m => esc(lineName(m)) + (m.qty ? ` <i>(${fq(m.qty)})</i>` : '')).join(', ')}</span></div>`).join('')}</div>` : ''}
   ${byCourse.length ? `<div class="mg3">${byCourse.map(([c, l]) => `<div class="mg3-c"><h3 class="mg3-h">${esc(c)}<span>${l.length}</span></h3>${sortMenu(l).map(m => { const d = S.dishById[m.dish_id], fl = lineFlag(m);
     const meta = [c === 'Main' && d ? esc(d.category) : '', fl ? `<span class="mg3-fl">${esc(fl)}</span>` : ''].filter(Boolean).join('<i>·</i>');
     return `<div class="mg3-r"><div class="mg3-t"><div class="mg3-n">${esc(lineName(m))}${m.qty ? `<span class="mg3-q">${fq(m.qty)} ${kUnit(ev.kind, m.qty)}</span>` : ''}</div>${meta ? `<div class="mg3-m">${meta}</div>` : ''}${m.note ? `<div class="mg3-note">${esc(m.note)}</div>` : ''}</div>
       ${canMenu ? `<div class="mg3-a"><button type="button" class="mg3-e" data-act="menuNote" data-id="${m.id}" data-name="${esc(lineName(m) || '')}" data-note="${esc(m.note || '')}" data-qty="${m.qty ?? ''}" data-pack="${m.pack_id ? 1 : ''}" data-unit="${ev.kind === 'buffet' ? '' : kUnit(ev.kind)}">Edit</button><button class="mg3-x" title="Remove from the menu" aria-label="Remove ${esc(lineName(m) || 'dish')}" data-act="rmMenu" data-id="${m.id}">✕</button></div>` : ''}</div>`; }).join('')}</div>`).join('')}</div>` : '<p class="mut">No dishes yet.</p>'}
   ${canMenu ? `<div class="addbox"><div class="small"><b>Add a dish</b></div><form data-form="addMenu" data-id="${ev.id}" class="addline">
     <select name="course" aria-label="Course">${COURSES.map(c => opt(c, c, c === (S.lastCourse || 'Main'))).join('')}</select>
     ${ev.kind === 'packs' && S.packs.length ? `<select name="pack_id">${opt('', 'Dish (type below)')}${S.packs.map(p => opt(p.id, p.name)).join('')}</select>` : ''}
     <select name="cat" aria-label="Main dish type"${(S.lastCourse || 'Main') !== 'Main' ? ' hidden' : ''}>${opt('', 'All mains')}${mainCats().map(c => opt(c, c, c === S.lastCat)).join('')}</select>
     <input name="dish" list="dl-dishes" placeholder="Type or pick a dish" autocomplete="off">
     ${ev.kind !== 'buffet' ? `<input name="qty" type="number" step="any" min="0" placeholder="${kUnit(ev.kind)}" class="qty">` : ''}
     <button class="pri">Add</button></form><datalist id="dl-dishes">${dishOptions(S.lastCourse || 'Main', (S.lastCourse || 'Main') === 'Main' ? S.lastCat || '' : '')}</datalist>
     <p class="small mut">Pick the course first to shorten the list. Unknown dishes are kept as off-menu for the chef.${ev.kind === 'buffet' ? ' Buffet quantities come from the guest count.' : ''}</p></div>` : ''}
  </section>
  ${await menuPricingHtml({ ...ev, contract_price: (await contractOf([ev.id]))[ev.id] }, menu)}

  ${(menu.some(m => m.custom_name && !m.dish_id && !m.pack_id) || extras.length) ? `<section class="card"><h2>Off-menu ingredients</h2>
    <p class="small mut">For off-menu dishes the chef lists the extra ingredients to buy.</p>
    ${extras.length ? `<table><tbody>${extras.map(x => `<tr><td>${esc(itemName(x.item_id))}</td><td class="n">${fq(x.qty)} ${esc(itemUnit(x.item_id))}</td><td class="mut small">${esc(x.note || '')}</td><td>${can('catering', 'chef', 'head_chef', 'manager') && open ? `<button class="x" data-act="rmExtra" data-ev="${ev.id}" data-item="${x.item_id}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table>` : ''}
    ${can('catering', 'chef', 'head_chef', 'manager') && open ? `<form data-form="addExtra" data-id="${ev.id}" class="addline"><input name="item" list="dl-items" placeholder="Ingredient" autocomplete="off"><input name="qty" type="number" step="any" min="0" placeholder="qty" class="qty"><input name="note" placeholder="for which dish"><button class="pri">Add</button></form>${itemDatalist()}` : ''}
  </section>` : ''}

  <section class="card"><div class="row"><h2>Purchasing</h2><span class="sp"></span>${open && can('catering', 'event_specialist', 'coordinator', 'manager', 'chef', 'head_chef') && menu.length ? `<button class="pri" data-act="genPR" data-id="${ev.id}">${prs.some(p => p.status === 'draft' && p.source === 'event_auto') ? 'Update purchase request' : 'Create purchase request'}</button>` : ''}</div>
   ${warnings.length ? `<div class="alert warn"><b>Not included yet:</b><ul>${warnings.map(w => `<li>${esc(w.dish)} — ${esc(w.problem)}</li>`).join('')}</ul></div>` : ''}
   ${needs.length ? `<details ${toBuy.length ? 'open' : ''}><summary>What this event needs (${needs.length} ingredients, ${toBuy.length} to buy · est. ${peso(needs.reduce((s, n) => s + num(n.est_cost), 0))})</summary>
     <div class="tw"><table><thead><tr><th>Ingredient</th><th class="n">Needed</th><th class="n">In store</th><th class="n">To buy</th><th class="n">Est. cost</th></tr></thead><tbody>
     ${shopRows(needs, n => n.item_id, n => n.needed, 5, n => `<tr><td>${esc(n.item)}<div class="small mut">${esc(n.from_dishes || '')}</div></td><td class="n">${fq(n.needed)} ${esc(n.unit)}</td><td class="n mut">${fq(n.free_stock)}</td><td class="n"><b>${num(n.to_buy) > 0 ? buyCell(n.item_id, n.to_buy) : '—'}</b></td><td class="n">${num(n.est_cost) ? peso(n.est_cost) : '<span class="mut small">no price yet</span>'}</td></tr>`)}
     </tbody></table></div></details>` : '<p class="mut">Add dishes with verified recipes to see what to buy.</p>'}
   ${prs.length ? `<h3 class="mt">Requests for this event</h3><div class="list">${prs.map(p => `<a class="li" href="#/c/pr/${p.id}"><div class="li-main"><b>${esc(p.pr_no)}</b><span class="mut small">${p.line_count} items · ${peso(p.est_total)} · ${esc(fmtT(p.created_at))}</span></div>${chip(PR_STATUS[p.status], statusTone(p.status))}</a>`).join('')}</div>` : ''}
  </section>

  ${['inquiry', 'cancelled'].includes(ev.status) ? '' : await evEquipCard(ev)}
  ${(pick.length || ['confirmed', 'in_prep', 'done'].includes(ev.status)) && can('catering', 'storekeeper', 'manager', 'chef', 'head_chef') ? `<section class="card"><h2>Prep day</h2>
   ${pick.length ? `<form data-form="issue" data-id="${ev.id}"><p class="small mut">Stock set aside for this event in the catering store. Issue it to the cook in charge.</p>
     <div class="tw"><table><thead><tr><th>Item</th><th class="n">Set aside</th><th class="n">Issue now</th></tr></thead><tbody>
     ${shopRows(pick, p => p.item_id, p => p.reserved, 3, p => `<tr><td>${esc(p.name)}</td><td class="n">${fq(p.reserved)} ${esc(p.stock_unit)}</td><td class="n"><input name="q_${p.item_id}" type="number" step="any" min="0" value="${num(p.reserved)}" class="qty"></td></tr>`)}
     </tbody></table></div><div class="row end"><input name="received_by" placeholder="Received by (cook in charge)" required><button class="pri">Issue to event</button></div></form>` : '<p class="mut">Nothing set aside for this event right now.</p>'}
   <details class="mt"><summary>Return leftovers to the store</summary><form data-form="returnLeft" data-id="${ev.id}" class="addline"><input name="item" list="dl-items" placeholder="Item" autocomplete="off"><input name="qty" type="number" step="any" min="0" placeholder="qty" class="qty"><input name="by" placeholder="Returned by" required><button>Return</button></form>${itemDatalist()}</details>
  </section>` : ''}

  ${billCard(ev, B)}
  ${cost && canBill() ? `<section class="card"><h2>Costing</h2><div class="kpis">
    <div class="kpi"><span>Contract</span><b>${ev.contract_price ? peso(ev.contract_price) : '—'}</b></div>
    <div class="kpi"><span>Ingredients used</span><b>${peso(cost.ingredients_used)}</b></div>
    <div class="kpi"><span>Event expenses</span><b>${peso(cost.expenses)}</b></div>
    <div class="kpi"><span>Total cost</span><b>${peso(cost.total_cost)}</b></div>
    <div class="kpi ${margin != null && margin < 0 ? 'bad' : ''}"><span>Margin</span><b>${margin != null ? peso(margin) + (num(ev.contract_price) ? ` <small>${Math.round(margin / num(ev.contract_price) * 100)}%</small>` : '') : '—'}</b></div>
    <div class="kpi"><span>Cost per guest</span><b>${ev.pax ? peso(num(cost.total_cost) / ev.pax) : '—'}</b></div></div>
    <p class="small mut">Ingredients used = stock issued to the event minus leftovers returned, at purchase prices.</p></section>` : ''}
  ${(() => { const d = delEvBtn({ ...ev, _name: evClient(ev, client) }, 'Delete this event', 'ghost danger'), f = eventAdmin() ? '<a class="lnk small" href="#/c/duplicates">Find duplicate events</a>' : '';
    return d || f ? `<div class="row end-acts">${f}<span class="sp"></span>${d ? `<span class="small mut">Made by mistake or a duplicate?</span>${d}` : ''}</div>` : ''; })()}`;
};
// Quick status change from the event header
document.addEventListener('change', async e => { const sel = e.target.closest('[data-evstatus]'); if (!sel) return;
  const v = sel.value, was = [...sel.options].find(o => o.defaultSelected)?.value;
  if (v === 'cancelled' && !confirm('Mark this event as Cancelled?')) { sel.value = was; return; }
  try { if (v === 'done' || was === 'done') await db.rpc('event_set_done', { p_event: sel.dataset.evstatus, p_done: v === 'done' }); if (v !== 'done') await db.update('events', { status: v }, { id: sel.dataset.evstatus });
    toast('Status: ' + EVENT_STATUS[v]); refresh(); }
  catch (err) { sel.value = was; toast(err.message, true); } });
FORMS.editEvent = async (f, el) => {
  const [ev] = await db.select('events', { eq: { id: el.dataset.id } });
  if (await overwriteCheck(el, ev, 'details') || await overwriteCheck(el, ev, 'sheet')) return;
  const cur = ev?.client_id ? (await db.select('clients', { eq: { id: ev.client_id } }))[0] : null;
  const client_id = await saveClient(f, cur), cname = (f.client_name || cur?.name || '').trim();
  const sheet = { ...(ev?.sheet || {}) };
  f.mobile = f.client_phone;
  SHEET_KEYS.forEach(k => { if (k in f) { const x = String(f[k] ?? '').trim(); if (x) sheet[k] = x; else delete sheet[k]; } });
  await db.update('events', { status: f.status, client_id, title: (f.title || '').trim() || autoTitle(cname, f.event_type), kind: f.kind, event_type: f.event_type || null, event_date: f.event_date, serve_time: f.serve_time || null,
    pax: f.pax ? parseInt(f.pax) : null, venue: f.venue || null, sheet }, { id: el.dataset.id });
  await saveContract(el.dataset.id, f);
  draftClear(el); toast('Saved'); refresh();
};
const SHEET_KEYS = ['contact', 'mobile', 'email', 'source', 'call', 'pull', 'coord', 'pkg', 'motif', 'setup', 'staff', 'equip', 'fulfil', 'allergy', 'special', 'approvedOn', 'preparedBy'];
/* ================= EVENT SHEET (1-page PDF for the kitchen and the client — same layout as /ops) ================= */
const SHEET_ST = { inquiry: 'Inquiry', draft: 'Draft', for_client_approval: 'For client approval', confirmed: 'Approved by client', in_prep: 'Approved by client', done: 'Approved by client', closed: 'Approved by client', cancelled: 'Cancelled' };
const DRINK_RE = /\b(water|juice|soda|soft ?drinks?|coke|sprite|royal|pepsi|7.?up|mountain dew|iced tea|tea|coffee|lemonade|drinks?|beverages?|c2|zesto|milk ?tea|shakes?|calamansi)\b/i;
const fmtLong = s => s ? new Date(s.slice(0, 10) + 'T00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';
function sheetFields(ev, client) {
  const s = ev.sheet || {}, cat = ev.kind === 'buffet', v = k => esc(s[k] ?? '');
  const inp = (k, l, ph = '', t = 'text') => `<label>${l}<input name="${k}" type="${t}" value="${v(k)}" placeholder="${esc(ph)}"></label>`;
  const ta = (k, l, ph = '') => `<label>${l}<textarea name="${k}" rows="2" placeholder="${esc(ph)}">${v(k)}</textarea></label>`;
  return `<h3>Client</h3><div class="grid"><label>Client name<input name="client_name" value="${esc(client?.name || '')}" required></label><label>Client mobile<input name="client_phone" value="${esc(s.mobile ?? client?.phone ?? '')}" inputmode="tel" placeholder="09XX XXX XXXX"></label><label>Email<input name="email" type="email" value="${esc(s.email ?? client?.email ?? '')}"></label>${inp('contact', 'Contact person (if not the client)')}${inp('source', 'How they found us', 'Facebook, website, referral…')}</div>
   ${cat ? `<h3>Event</h3><div class="grid">${inp('call', 'Call time (team at venue)', '', 'time')}${inp('pull', 'Pull-out time', '', 'time')}${inp('coord', 'Venue coordinator & contact')}${inp('pkg', 'Package', 'Classic / Signature / Premium / Custom')}</div>
   <h3>Setup &amp; service</h3><div class="grid">${inp('motif', 'Motif / theme')}${inp('setup', 'Table setup', 'Buffet, plated; no. of tables')}${inp('staff', 'Service staff', 'e.g. 1 head waiter, 8 servers')}</div>${ta('equip', 'Equipment', 'Chafing dishes, tables, linens, tent…')}`
   : ev.kind === 'tasting' ? `<p class="small mut">Food tasting: put the tasting portions on the menu below. The venue is where the client tastes (usually the restaurant).</p>`
   : `<h3>Pick-up or delivery</h3><div class="grid"><label>Pick-up or delivery<select name="fulfil">${['Pick-up', 'Delivery'].map(x => opt(x, x, (s.fulfil || 'Pick-up') === x)).join('')}</select></label></div><p class="small mut">Quantities come from the menu below.</p>`}
   <h3>Notes</h3><div class="grid">${ta('allergy', 'Allergies / dietary needs')}${ta('special', 'Special requests')}</div>
   <h3>Approval</h3><div class="grid">${inp('approvedOn', 'Approved by the client on', '', 'date')}<label>Prepared by<input name="preparedBy" value="${esc(s.preparedBy || S.me.full_name)}"></label></div>`;
}
FORMS.evSheet = async (f, el) => {
  const [ev] = await db.select('events', { eq: { id: el.dataset.id } });
  if (await overwriteCheck(el, ev, 'sheet')) return;
  const keys = ['contact', 'mobile', 'email', 'source', 'call', 'pull', 'coord', 'pkg', 'motif', 'setup', 'staff', 'equip', 'fulfil', 'allergy', 'special', 'approvedOn', 'preparedBy'];
  const sheet = { ...(ev?.sheet || {}) }; keys.forEach(k => { if (k in f) { const x = String(f[k] ?? '').trim(); if (x) sheet[k] = x; else delete sheet[k]; } });
  await db.update('events', { sheet }, { id: el.dataset.id }); toast('Event sheet saved'); refresh();
};
function sheetHtml(ev, menuRows, client, money) {
  const d = ev.sheet || {}, k = ev.kind, cat = k === 'buffet', st = SHEET_ST[ev.status] || 'Draft', logo = S.logoData || new URL('../assets/logo.png', location.href).href;
  const who = client?.name || ev.title, mobile = d.mobile || client?.phone, email = d.email || client?.email, fulfil = d.fulfil || 'Pick-up', del = fulfil === 'Delivery';
  const name = m => m.dish_id ? S.dishById[m.dish_id]?.name : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name;
  const row = (l, v) => v ? `<tr><th>${esc(l)}</th><td>${esc(v)}</td></tr>` : '';
  const courses = COURSES.map(c => [c, sortMenu(menuRows.filter(m => m.course === c))]).concat([['Other', menuRows.filter(m => !COURSES.includes(m.course))]]).filter(([, l]) => l.length);
  const lines = menuRows.map(m => ({ ...m, n: name(m), t: m.course === 'Drinks' || DRINK_RE.test(name(m) || '') ? 'drink' : k === 'packs' && !m.pack_id && /\btrays?\b/i.test(name(m) || '') ? 'addon' : 'main', q: num(m.qty) || 1 }));
  const grp = t => lines.filter(l => l.t === t), sum = t => grp(t).reduce((a, l) => a + l.q, 0);
  const unit = kUnit(k, 1), orderTxt = [sum('main') ? plural(sum('main'), unit) : '', sum('addon') ? plural(sum('addon'), 'add-on') : ''].filter(Boolean).join(' + ');
  const docTitle = cat ? 'Event Details' : k === 'packs' ? 'Food Pack Order' : k === 'tasting' ? 'Food Tasting' : 'Food Tray Order';
  const hero = cat ? [['Date', fmtLong(ev.event_date)], ['Guests', ev.pax ? ev.pax + ' pax' : 'To be confirmed'], ['Occasion', ev.event_type || 'To be confirmed']]
    : [[del ? 'Delivery date' : 'Pick-up date', fmtLong(ev.event_date)], [del ? 'Delivery time' : 'Ready by', ev.serve_time ? fmtClock(ev.serve_time) : 'To be confirmed'], ['Order', (orderTxt || docTitle) + ' · ' + fulfil]];
  const times = cat ? [['Call time', d.call], ['Serving', ev.serve_time], ['Pull-out', d.pull]].filter(x => x[1]) : [];
  const setup = cat ? [['Motif / theme', d.motif], ['Table setup', d.setup], ['Service staff', d.staff], ['Equipment', d.equip]] : [];
  const notes = [['Allergies & dietary', d.allergy], ['Special requests', d.special]];
  const issued = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const menuHtml = !menuRows.length ? '' : cat
    ? `<div class="menu"><h2>The Menu</h2>${courses.map(([c, l]) => `<div class="c">${esc(c === 'Main' ? (l.length > 1 ? 'Main dishes' : 'Main dish') : c)}</div>${l.map(m => `<div class="d">${esc(name(m))}</div>${m.note ? `<div class="n">${esc(m.note)}</div>` : ''}`).join('')}`).join('')}</div>`
    : `<div class="menu" style="text-align:left"><h2>The Order</h2><table class="items"><thead><tr><th>Item</th><th class="q">Qty</th></tr></thead><tbody>${[['main', k === 'packs' ? 'Meal packs' : k === 'tasting' ? 'Tasting portions' : 'Trays'], ['drink', 'Drinks'], ['addon', 'Add-ons']].filter(([t]) => grp(t).length).map(([t, h]) => `<tr><td colspan="2" class="gh">${h} · ${fq(sum(t))}</td></tr>` + grp(t).map(l => `<tr><td><div class="d">${esc(l.n)}</div>${l.note ? `<div class="n">${esc(l.note)}</div>` : ''}</td><td class="q">${fq(l.q)}</td></tr>`).join('')).join('')}</tbody></table></div>`;
  const title = `${cat ? 'Event Sheet' : docTitle} - ${who} - ${fmtLong(ev.event_date).replace(/^\w+, /, '')}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400;1,500&family=Montserrat:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}
:root{--ink:#14213F;--txt:#1F2433;--lab:#4A5265;--acc:#8A5A00;--rule:#9C9479;--wine:#631B1C}
body{font-family:Montserrat,Arial,sans-serif;color:var(--txt);font-size:9.6pt;line-height:1.42;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#ECE8DA}
h1,h2,.who,.hero b,.times b,.menu .d,.items .d{font-family:'Playfair Display',Georgia,serif}
.page{width:210mm;min-height:279mm;margin:0 auto;padding:11mm 13mm 9mm;background:#fff;display:flex;flex-direction:column}
.bar{display:flex;gap:10px;justify-content:center;padding:12px;background:#F7F4EA;border-bottom:1px solid #E4DFC8}
.bar button{font:600 13px Montserrat;border:0;border-radius:8px;padding:10px 18px;cursor:pointer;background:#1A2C54;color:#fff}.bar button.alt{background:#fff;color:#1A2C54;border:1px solid #CFC9B0}.bar span{align-self:center;font-size:12px;color:#5B6478}
header{display:flex;align-items:center;gap:6mm;padding-bottom:3.5mm;border-bottom:1pt solid var(--rule)}header img{height:17mm}
.hd{flex:1;min-width:0}.tag{font-size:7pt;font-weight:600;letter-spacing:.24em;text-transform:uppercase;color:var(--acc);white-space:nowrap}
h1{font-weight:400;font-style:italic;font-size:22pt;line-height:1.1;margin:.8mm 0 .6mm;color:var(--ink)}.who{font-size:12.5pt;color:var(--ink)}
.meta{text-align:right;font-size:8pt;color:var(--lab);line-height:1.75;white-space:nowrap}
.status{display:inline-block;border:.8pt solid var(--wine);color:var(--wine);border-radius:20px;padding:0 2.5mm;font-size:7pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase}
.hero{border-top:1.6pt solid var(--ink);border-bottom:1.6pt solid var(--ink);padding:3mm 4mm;display:grid;grid-template-columns:1.35fr 1fr 1fr;gap:4mm;text-align:center;margin:4mm 0;color:var(--ink)}
.hero div+div{border-left:.6pt solid var(--rule)}.hero span{display:block;font-size:6.8pt;font-weight:600;letter-spacing:.22em;text-transform:uppercase;color:var(--acc)}.hero b{font-weight:400;font-size:13pt;color:var(--ink)}
.cols{display:grid;grid-template-columns:1.12fr 1fr;gap:7mm;align-items:start}
h2{font-weight:600;font-size:11.5pt;margin:0 0 1.5mm;letter-spacing:.02em;border-bottom:.8pt solid var(--rule);padding-bottom:1mm;color:var(--ink)}
h2 small{font-family:Montserrat,Arial,sans-serif;font-weight:600;font-size:6.5pt;letter-spacing:.24em;text-transform:uppercase;color:var(--acc);margin-left:2mm}
section{margin:0 0 3.5mm}table.kv{width:100%;border-collapse:collapse}
.kv th{width:31mm;text-align:left;vertical-align:top;font-weight:600;font-size:7pt;letter-spacing:.1em;text-transform:uppercase;color:var(--lab);padding:1mm 2mm 1mm 0}
.kv td{font-weight:500;padding:.8mm 0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--txt)}
.times{display:flex;gap:3mm}.times div{flex:1;border:.8pt solid var(--rule);border-radius:2mm;text-align:center;padding:1.3mm 0}
.times span{display:block;font-size:6.6pt;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--lab)}.times b{font-size:12pt;font-weight:400;color:var(--ink)}
.menu{text-align:center;border:1pt solid var(--rule);border-radius:2.5mm;padding:4mm 5mm 3.5mm;background:#FBF9F2}
.menu h2{border:0;text-align:center;font-size:14pt;font-style:italic;font-weight:400;margin-bottom:1mm}
.menu .c{font-size:6.6pt;font-weight:600;letter-spacing:.22em;text-transform:uppercase;color:var(--acc);margin-top:2mm}
.menu .d{font-style:italic;font-size:11.5pt;line-height:1.22;color:var(--ink)}.menu .n{font-size:7.6pt;color:var(--wine);font-style:italic;font-weight:500}
.items{width:100%;border-collapse:collapse;text-align:left}.items th{font-size:6.6pt;letter-spacing:.18em;text-transform:uppercase;color:var(--lab);font-weight:600;border-bottom:.8pt solid var(--rule);padding:1mm}
.items td{padding:1.4mm 1mm;border-bottom:.6pt solid #CFC8B0;vertical-align:top}.items .d{font-size:11pt}.items .q{text-align:center;width:16mm;font-weight:700;color:var(--ink)}
.items td.gh{font-size:6.6pt;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:#8A5A00;padding-top:2.5mm;border:0}
.foot{margin-top:auto;padding-top:4mm}.ack{font-size:8pt;color:var(--lab);text-align:center;margin:0 0 7mm}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:14mm}.sign div{border-top:.8pt solid var(--ink);padding-top:1.2mm;font-size:7.4pt;color:var(--lab)}.sign b{display:block;color:var(--ink);font-weight:600;font-size:8.6pt}
footer{margin-top:4mm;text-align:center;font-size:7.2pt;color:var(--lab);letter-spacing:.03em;border-top:.8pt solid var(--rule);padding-top:2mm}
@media screen{.page{margin:16px auto;box-shadow:0 2px 14px rgba(0,0,0,.12)}}@media print{html,body{background:#fff}.bar{display:none}.page{margin:0;break-after:avoid;page-break-after:avoid;max-height:279mm;overflow:hidden}}
</style></head><body>
<div class="bar"><button onclick="window.print()">Save as PDF / Print</button><button class="alt" onclick="window.close()">Close</button><span>Choose <b>Save as PDF</b> as the destination.</span></div>
<div class="page" id="pg">
<header><img src="${logo}" alt="Romualdo's"><div class="hd"><div class="tag">Catering Services · Davao City</div><h1>${esc(docTitle)}</h1><div class="who">${esc(who)}</div></div>
<div class="meta">Ref. ${esc(ev.ref)}<br><span class="status">${esc(st)}</span><br>${money && money.status !== 'none' ? `<span class="status" style="border-color:${money.status === 'paid' ? '#2F6B3A;color:#2F6B3A' : '#8A5A00;color:#8A5A00'}">${esc(PAY_ST[money.status][0])}</span><br>` : ''}Issued ${esc(issued)}</div></header>
<div class="hero">${hero.map(([l, v]) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>
<div class="cols"><div>
<section><h2>Client${cat ? ' &amp; venue' : ''}<small>Details</small></h2><table class="kv">
${row('Client', who)}${row('Contact person', d.contact)}${row('Mobile', mobile)}${row('Email', email)}${cat ? row('Event', evName(ev, client)) + row('Venue', ev.venue) + row('Coordinator', d.coord) + row('Package', d.pkg) : row(del ? 'Deliver to' : 'Pick-up at', del ? ev.venue : (ev.venue || "Romualdo's, 13 Juna Ave., Juna Subd.")) + row('Good for', ev.pax ? ev.pax + ' pax' : '')}
</table></section>
${times.length ? `<section><h2>Timeline<small>Schedule</small></h2><div class="times">${times.map(([l, t]) => `<div><span>${l}</span><b>${esc(fmtClock(t))}</b></div>`).join('')}</div></section>` : ''}
${setup.some(x => x[1]) ? `<section><h2>Setup &amp; service<small>On site</small></h2><table class="kv">${setup.map(([l, v]) => row(l, v)).join('')}</table></section>` : ''}
${notes.some(x => x[1]) ? `<section><h2>Notes<small>Please note</small></h2><table class="kv">${notes.map(([l, v]) => row(l, v)).join('')}</table></section>` : ''}
</div><div>${menuHtml}</div></div>
<div class="foot"><p class="ack">By signing below, the client confirms the ${cat ? 'event details and menu' : 'order details'} above.${d.approvedOn ? ` Approved on ${esc(fmtLong(d.approvedOn).replace(/^\w+, /, ''))}.` : ''}</p>
<div class="sign"><div><b>${esc(who)}</b>Client signature over printed name · Date</div><div><b>${esc(d.preparedBy || S.me.full_name || "Romualdo's Catering Services")}</b>Prepared by · Romualdo's Catering Services</div></div>
<footer>${esc(contactLine())}</footer></div>
</div><script>
function fit(){var p=document.getElementById('pg'),H=p.offsetWidth*279/210*.97;p.style.zoom=1;p.style.minHeight='0';var h=p.scrollHeight,z=h>H?Math.max(.55,H/h):1;p.style.zoom=z;p.style.minHeight=(H/z)+'px';}
window.addEventListener('beforeprint',fit);
window.addEventListener('load',function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){fit();setTimeout(function(){window.print()},400)})});
<\/script></body></html>`;
}

// Business contact line for PDF footers — the details live in config.js (window.ROM_CONTACT)
function contactLine() {
  const c = window.ROM_CONTACT || {};
  return [c.name || "Romualdo's Catering Services", c.address, c.phone, c.email, c.web].filter(Boolean).join(' · ');
}
function evHero(ev, client) {
  const s = ev.sheet || {}, cat = ev.kind === "buffet", del = s.fulfil === "Delivery", sub = evName(ev, client);
  const cells = [[cat ? 'Date' : del ? 'Delivery' : 'Pick-up', fmtD(ev.event_date)], [cat ? 'Serving' : 'Ready by', ev.serve_time ? fmtClock(ev.serve_time) : '—'],
    ['Guests', ev.pax ? ev.pax + ' pax' : '—'], ['Occasion', ev.event_type || '—'], [cat ? 'Venue' : del ? 'Deliver to' : 'Pick-up at', ev.venue || (cat || del ? '—' : "Romualdo's")]];
  const contact = [s.contact, s.mobile || client?.phone, s.email || client?.email].filter(Boolean);
  return `<div class="ev-sub">${sub ? `<b>${esc(sub)}</b> · ` : ''}${esc(ev.ref)} · ${KIND[ev.kind]}${contact.length ? ' · ' + contact.map(esc).join(' · ') : ''}${ev.contract_price ? ` · Contract <b>${peso(ev.contract_price)}</b>` : ''}</div>
   <div class="ev-hero">${cells.map(([l, v]) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
}
FORMS.addMenu = async (f, el) => {
  const id = el.dataset.id, qty = f.qty ? num(f.qty) : null;
  if (f.pack_id) { await db.insert('event_menu', { event_id: id, course: f.course, pack_id: f.pack_id, qty }); return refresh(); }
  S.lastCourse = f.course; S.lastCat = f.cat || '';
  if (!f.dish?.trim()) return toast('Type a dish name.', true);
  const n = await db.rpc('add_menu_text', { p_event: id, p_course: f.course, p_text: f.dish, p_qty: qty });
  toast(n > 1 ? `Added as ${n} dishes` : 'Added'); refresh();
};
FORMS.addExtra = async (f, el) => {
  const item = itemIdFromName(f.item); if (!item) return toast('Pick an ingredient from the list (or add it on a recipe page).', true);
  if (!(num(f.qty) > 0)) return toast('Enter a quantity.', true);
  await db.upsert('event_extra_needs', { event_id: el.dataset.id, item_id: item, qty: num(f.qty), note: f.note || null }, 'event_id,item_id'); refresh();
};
FORMS.issue = async (f, el) => {
  const lines = Object.entries(f).filter(([k, v]) => k.startsWith('q_') && num(v) > 0).map(([k, v]) => ({ item_id: k.slice(2), qty: num(v) }));
  if (!lines.length) return toast('Nothing to issue.', true);
  const n = await db.rpc('issue_to_event', { p_event: el.dataset.id, p_lines: lines, p_received_by: f.received_by });
  toast(`${n} items issued to the event`); refresh();
};
FORMS.returnLeft = async (f, el) => {
  const item = itemIdFromName(f.item); if (!item) return toast('Pick an item from the list.', true);
  await db.rpc('issue_to_event', { p_event: el.dataset.id, p_lines: [{ item_id: item, qty: num(f.qty) }], p_received_by: f.by, p_return: true });
  toast('Leftovers returned to the catering store'); refresh();
};
const ACT = {};
// Edit one menu line: the dish name (an off-menu name that matches a dish on the list links to that dish and its recipe),
// the trays/packs, and a note or spec (e.g. sauce on the side). The note shows on the event page, the Events board and the printouts.
ACT.menuNote = el => {
  const D = el.dataset, box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="menuNoteSave" data-id="${D.id}" data-was="${esc(D.name || '')}"><div class="row"><h2>Edit dish</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    ${D.pack ? `<p><b>${esc(D.name)}</b></p>` : `<label>Dish name<input name="name" required maxlength="100" list="dish-names" value="${esc(D.name || '')}"><datalist id="dish-names">${S.dishes.filter(d => d.active).map(d => `<option value="${esc(d.name)}">`).join('')}</datalist></label>`}
    ${D.unit || D.qty ? `<label>${D.unit ? D.unit[0].toUpperCase() + D.unit.slice(1) : 'Quantity'}<input name="qty" type="number" min="0" step="any" inputmode="decimal" value="${esc(D.qty || '')}" class="qty"></label>` : ''}
    <label>Note / specs for the kitchen<textarea name="note" rows="3" maxlength="200" placeholder="e.g. sauce on the side · no chili, kids' party · 2 skewers per pax">${esc(D.note || '')}</textarea></label>
    <p class="small mut">A name that matches a dish on the menu list is linked to that dish and its recipe. The note shows beside the dish on the event page, the Events board and the printed order.</p>
    <div class="row end mt"><button class="pri">Save</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=name]')?.focus();
};
FORMS.menuNoteSave = async (f, el) => {
  const row = { note: (f.note || '').replace(/\s+/g, ' ').trim() || null };
  if (f.qty !== undefined) row.qty = f.qty === '' ? null : num(f.qty);
  const name = (f.name || '').replace(/\s+/g, ' ').trim();
  let linked = null;
  if (f.name !== undefined && name && name !== el.dataset.was) {
    const d = await db.rpc('find_dish', { p: name }).catch(() => null);
    if (d) { row.dish_id = d; row.custom_name = null; linked = S.dishById[d]?.name; } else { row.dish_id = null; row.custom_name = name; }
  }
  await db.update('event_menu', row, { id: el.dataset.id });
  el.closest('.modal')?.remove(); toast(linked ? `Saved, linked to ${linked} on the menu list` : 'Saved'); refresh();
};
ACT.install = () => doInstall();
ACT.delEvent = async el => {
  const what = [el.dataset.name, el.dataset.ref].filter(Boolean).join(' · ');
  if (!confirm(`Delete this event?\n\n${what}\n\nIts menu and draft purchase requests are deleted too. This can't be undone.`)) return;
  try { const ref = await db.rpc('delete_event', { p_event: el.dataset.id }); EVW.dirty = false; toast(`${ref || 'Event'} deleted`); go('#/c/events'); }
  catch (err) { toast(/delete_event|function/i.test(err.message) && /not find|exist/i.test(err.message) ? 'Deleting needs the latest database update — ask the owner to run it.' : err.message, true); }
};
ACT.delInquiry = async el => {
  if (!confirm(`Delete this inquiry${el.dataset.name ? ' from ' + el.dataset.name : ''}?\n\nUse this for spam, tests and duplicates. A copy is kept in Activity. Any event made from it stays.`)) return;
  const ref = await db.rpc('delete_booking', { p_id: el.dataset.id }); toast(`${ref} deleted`); go('#/c/inquiries');
};
ACT.keepMine = el => { const f = el.closest('form'); f.dataset.force = '1'; f.requestSubmit(); };
ACT.showTheirs = () => { EVW.dirty = false; refreshKeep(); toast('Showing the latest saved version'); };
async function loadLogo() {
  if (!S.logoData) S.logoData = await fetch(new URL('../assets/logo.png', location.href)).then(r => r.blob()).then(b => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); })).catch(() => '');
}
ACT.evPdf = async el => {
  const w = window.open('', '_blank');   // open now, while it still counts as a tap, so the browser doesn't block it
  if (!w) return toast('The browser blocked the PDF window. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing PDF…</title><body style="font:15px Montserrat,Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Preparing the event sheet…</body>');
  try {
    const id = el.dataset.id, [ev] = await db.select('events', { eq: { id } });
    const [menu, client] = await Promise.all([db.select('event_menu', { eq: { event_id: id }, order: [['sort'], ['course']] }), ev.client_id ? db.select('clients', { eq: { id: ev.client_id } }).then(r => r[0]) : null]);
    await loadLogo();
    w.document.open(); w.document.write(sheetHtml(ev, menu, client)); w.document.close();
  } catch (e) { w.close(); throw e; }
};
// ================= Kitchen sheet: internal, for the kitchen and the event team (never for the client) =================
// Built live from the app, so it gets more complete as recipes and counts are encoded. Checks at the top catch the
// mistakes that cost us before: old restaurant counts, dishes typed by hand, double entries, no pin, out-of-town crews.
async function kitchenData(id) {
  const [ev] = await db.select('events', { eq: { id } }); if (!ev) throw new Error('Event not found');
  const [menu, client, kl, req, bd, bw, cfg, tr, same] = await Promise.all([
    db.select('event_menu', { eq: { event_id: id }, order: [['sort'], ['course']] }),
    ev.client_id ? db.select('clients', { eq: { id: ev.client_id } }).then(r => r[0]).catch(() => null) : null,
    db.select('course_rules').catch(() => []),
    db.rpc('event_requirements', { p_event: id }).catch(() => null),
    db.rpc('borrow_dishes', { p_event: id }).catch(() => []),
    db.select('dish_borrows', { eq: { event_id: id }, order: [['id']] }).catch(() => []),
    appCfg(), db.select('event_travel', { eq: { event_id: id } }).then(r => r[0]).catch(() => null),
    db.select('events', { cols: 'id,ref,pax,kind,kitchen,status', eq: { event_date: ev.event_date } }).catch(() => [])]);
  // portions per menu line, the same rule purchasing uses (menu_line_servings), and the recipe's batch size
  const ids = [...new Set(menu.map(m => m.dish_id).filter(Boolean))];
  const recs = ids.length ? await db.select('recipes', { cols: 'dish_id,batch_serves,status', in: { dish_id: ids } }).catch(() => []) : [];
  const rec = Object.fromEntries(recs.map(r => [r.dish_id, r])), share = Object.fromEntries((kl || []).map(c => [c.course, num(c.share)]));
  const lines = menu.map(m => {
    const serv = m.servings != null ? num(m.servings) : m.qty != null && m.dish_id ? num(m.qty) * num(S.dishById[m.dish_id]?.tray_serves || 10)
      : m.qty != null && m.pack_id ? num(m.qty) : num(ev.pax) * (share[m.course] ?? 1);
    const r = rec[m.dish_id];
    return { line_id: m.id, servings: serv, recipe_status: m.pack_id ? 'pack' : !m.dish_id ? 'typed' : r ? r.status : 'none', batch_serves: r ? num(r.batch_serves) : null };
  });
  return { ev, menu, client, kl: lines, req, bd, bw, cfg, tr, same: same.filter(x => x.id !== id && x.status !== 'cancelled') };
}
function kitchenSheetHtml(D) {
  const { ev, menu, client, req, bd, bw, cfg, tr } = D, d = ev.sheet || {}, k = ev.kind;
  const KL = Object.fromEntries((D.kl || []).map(x => [x.line_id, x]));
  const name = m => m.dish_id ? S.dishById[m.dish_id]?.name : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name;
  const who = client?.name || d.client || ev.title || 'Event', plan = sendOff(ev, tr, cfg), out = goesOut(ev), today0 = today();
  const fulfil = d.fulfil || (k === 'buffet' ? 'Buffet' : 'Pick-up');
  const ago = dt => { const n = Math.round((new Date(today0) - new Date(dt)) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'; };
  // ---- reminders: one bold word, then a short plain sentence. Facts and options; the team decides. ----
  const rem = [], add = (grp, key, t, hi) => { if (!rem.some(r => r.key === key && r.t === t)) rem.push({ grp, key, t, hi }); };
  const G = { allergy: 0, time: 1, borrow: 2, stock: 3, menu: 4, other: 5 };
  if (d.allergy) add('allergy', 'Allergy', d.allergy, true);
  if (plan?.leave) add('time', 'Leave', `${clk(plan.leave)}.${plan.mins ? ` The drive is ${plan.mins} minutes.` : ''} Food ready and loading by ${clk(plan.load)}.`);
  if (plan?.leave && +mnlParts(plan.leave)[1].slice(0, 2) < 5) add('time', 'Early start', 'Tell the crew and the driver. Someone must open the kitchen.');
  if (plan?.mins >= 120) add('time', 'Out of town', 'No time clock there. HR records the crew\'s days. Bring spare fuel, ice, serving tools and a few extra servings.');
  const readyAt = plan?.load || plan?.ready, gapH = readyAt && plan?.serve ? (plan.serve - readyAt) / 36e5 : 0;
  if (gapH > 4) add('time', `Food waits ${Math.round(gapH)} hours`, 'Keep it hot, or reheat at the venue.');
  if (!ev.serve_time) add('time', 'No time yet', 'Ask the event specialist for the serving time.');
  if (out && plan?.badPin) add('time', 'Check the pin', 'The venue pin on the map looks wrong. The times above may be off.');
  else if (out && plan && !plan.pinned) add('time', 'No map pin', 'The drive time is a guess.');
  const bwBy = {}; bw.forEach(b => bwBy[b.dish_id] = b);
  bd.forEach(x => {
    const b = bwBy[x.dish_id], when = x.counted_on ? ` (counted ${ago(x.counted_on)})` : '';
    if (b?.status === 'handed_over') add('borrow', 'Received', `${fq(b.handed_qty || b.qty)} ${x.name} from the resto.`);
    else if (b?.status === 'set_aside') add('borrow', 'Set aside', `The resto kept ${fq(b.qty)} ${x.name} for you.`);
    else if (b?.status === 'asked') add('borrow', 'Waiting', `The resto has not answered about ${fq(b.qty)} ${x.name}.`);
    else if (b?.status === 'declined') add('borrow', 'Resto said no', `${x.name}. Cook it.`);
    else if (!x.counted_on) add('borrow', 'Ask the resto', `${x.name}: they have not counted it yet.`);
    else if (num(x.has) <= 0) add('borrow', 'Resto has none', `${x.name}${when}. Cook it.`);
    else add('borrow', `Resto has ${fq(x.has)}`, `${x.name}${when}. You can ask to borrow.`);
  });
  const short = (req || []).filter(r => num(r.to_buy) > 0).sort((a, b) => num(b.to_buy) - num(a.to_buy));
  if (short.length) add('stock', 'Low stock', `${short.slice(0, 6).map(r => `${r.item} (need ${fq(r.needed)} ${r.unit || ''}, have ${fq(r.free_stock)})`).join(', ')}${short.length > 6 ? `, and ${short.length - 6} more` : ''}.`);
  if (!['confirmed', 'in_prep', 'done', 'closed'].includes(ev.status)) add('other', 'Not confirmed', 'The client has not confirmed yet.');
  if (k === 'buffet' && !ev.pax) add('menu', 'No guest count', 'The batches are a guess.');
  const noQty = menu.filter(m => k !== 'buffet' && !num(m.qty)); if (noQty.length) add('menu', 'No quantity', [...new Set(noQty.map(name))].join(', ') + '.');
  const seen = {}, dup = []; menu.forEach(m => { const n = (name(m) || '').toLowerCase().replace(/[^a-z0-9]/g, ''); if (n && seen[n]) dup.push(name(m)); seen[n] = 1; });
  [...new Set(dup)].forEach(n => add('menu', 'On the list 2 times', `${n}. Ask if it is a mistake.`));
  const noRec = [...new Set(menu.filter(m => !m.pack_id && ['none', 'typed'].includes(KL[m.id]?.recipe_status)).map(name))];
  if (noRec.length) add('menu', 'No recipe yet', `${noRec.join(', ')}. Ask the head chef for the amounts.`);
  if (D.same.length) add('other', 'Also this day', `${D.same.map(x => x.ref).join(', ')}. See the Production sheet.`);
  rem.sort((a, b) => G[a.grp] - G[b.grp]);
  // ---- times: the leave time stands out ----
  const times = !plan ? [] : out ? [['Food ready', plan.load], ['Leave', plan.leave, true], ...(k === 'buffet' ? [['Arrive', plan.arrive]] : []), [k === 'buffet' ? 'Serve' : 'Hand over', plan.serve]]
    : [['Food ready', plan.ready, true], ['Pick-up', plan.serve]];
  // ---- what to cook ----
  const half = x => { const v = Math.ceil(x * 2) / 2, w = Math.floor(v); return (w ? w : '') + (v % 1 ? '½' : '') || '0'; };
  const batchTxt = m => { const L = KL[m.id];
    if (m.pack_id) return '';
    if (!L || !L.batch_serves || ['none', 'typed'].includes(L.recipe_status)) return '<span class="nr">No recipe yet</span>';
    const v = Math.ceil(num(L.servings) / num(L.batch_serves) * 2) / 2;
    return `<b class="bt">${half(num(L.servings) / num(L.batch_serves))}</b> ${v > 1 ? 'batches' : 'batch'}<small>1 batch = ${fq(L.batch_serves)} servings</small>`; };
  const srcTxt = m => { const x = bd.find(y => y.dish_id === m.dish_id || (y.typed_as && y.typed_as === m.custom_name)); const b = x && bwBy[x.dish_id];
    if (!b || b.status === 'cancelled' || b.status === 'declined') return 'Cook';
    return { asked: `Borrow ${fq(b.qty)} from resto: waiting`, set_aside: `Borrow ${fq(b.qty)} from resto: set aside`, handed_over: `Got ${fq(b.handed_qty || b.qty)} from resto` }[b.status] || 'Cook'; };
  const unit = k === 'packs' ? 'Packs' : k === 'tasting' ? 'Portions' : 'Trays', showQty = k !== 'buffet';
  const keyOf = m => (name(m) || '').toLowerCase().replace(/[^a-z0-9]/g, ''), twice = new Set(dup.map(n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '')));
  const isBorrow = m => { const x = bd.find(y => y.dish_id === m.dish_id || (y.typed_as && y.typed_as === m.custom_name)); const b = x && bwBy[x.dish_id]; return !!b && ['asked', 'set_aside', 'handed_over'].includes(b.status); };
  const noR = m => !m.pack_id && ['none', 'typed'].includes(KL[m.id]?.recipe_status);
  const cnt = { dishes: menu.length, borrow: menu.filter(isBorrow).length, norec: menu.filter(noR).length, notes: menu.filter(m => m.note).length, twice: menu.filter(m => twice.has(keyOf(m))).length };
  const summary = [[`${cnt.dishes} dish${cnt.dishes === 1 ? '' : 'es'}`, ''], cnt.borrow && [`${cnt.borrow} to borrow`, 'bw'], cnt.norec && [`${cnt.norec} without recipe`, 'nr'], cnt.notes && [`${cnt.notes} with notes`, 'nt'], cnt.twice && [`${cnt.twice} listed twice`, 'nr']].filter(Boolean);
  const courses = COURSES.concat(['Other']).map(c => [c, sortMenu(menu.filter(m => c === 'Other' ? !COURSES.includes(m.course) : m.course === c))]).filter(([, l]) => l.length);
  const cols = showQty ? 6 : 5;
  const reqRows = (req || []).slice().sort((a, b) => num(b.to_buy) - num(a.to_buy) || a.item.localeCompare(b.item));
  const logo = S.logoData || new URL('../assets/logo.png', location.href).href;
  const kindTxt = k === 'buffet' ? 'Buffet' : k === 'tasting' ? 'Food tasting' : (k === 'packs' ? 'Food packs' : 'Food trays') + ' · ' + fulfil;
  return `<div class="page">
<header><img src="${logo}" alt="Romualdo's"><div class="hd"><div class="tag">Internal · Not for the client</div><div class="kt">Kitchen Sheet</div><h1>${esc(who)}</h1></div>
<div class="meta">Ref. ${esc(ev.ref)}<br><span class="status">${esc(EVENT_STATUS[ev.status] || ev.status)}</span></div></header>
<div class="hero"><div><span>Date</span><b>${esc(fmtLong(ev.event_date).replace(/, \d{4}$/, ''))}</b></div><div><span>${k === 'buffet' ? 'Guests' : 'Order'}</span><b>${k === 'buffet' ? (ev.pax ? ev.pax + ' pax' : 'Not set') : esc(kindTxt)}</b></div><div><span>${out ? 'Venue' : 'Pick-up'}</span><b class="sm">${esc(ev.venue || (out ? 'Not set' : 'Kitchen'))}</b></div></div>
${times.length ? `<div class="times">${times.map(([l, t, hi]) => `<div class="${hi ? 'hi' : ''}"><span>${esc(l)}</span><b>${t ? clk(t) : '—'}</b></div>`).join('')}</div>` : ''}
<section><h2>What to cook<small>Tick when done</small></h2>
<div class="sum">${summary.map(([t, c]) => `<span class="${c}">${esc(t)}</span>`).join('')}</div>
<table class="items"><thead><tr><th class="ck"></th><th>Dish</th>${showQty ? `<th class="n">${unit}</th>` : ''}<th>Batches</th><th>From</th><th>Notes</th></tr></thead><tbody>
${courses.map(([c, l]) => `<tr><td class="gh" colspan="${cols}">${esc(c)}</td></tr>${l.map(m => `<tr class="${[m.note ? 'has-note' : '', isBorrow(m) ? 'is-bw' : ''].join(' ')}"><td class="ck">☐</td><td><span class="d">${esc(name(m) || '')}</span>${twice.has(keyOf(m)) ? ' <span class="tg nr">2×</span>' : ''}${isBorrow(m) ? ' <span class="tg bw">Borrow</span>' : ''}</td>${showQty ? `<td class="n"><b class="bt">${fq(m.qty || 0)}</b></td>` : ''}<td>${batchTxt(m)}</td><td>${esc(srcTxt(m))}</td><td class="note">${esc(m.note || '')}</td></tr>`).join('')}`).join('')}
</tbody></table></section>
${rem.length ? `<section><h2>Reminders<small>Read before cooking</small></h2><ul class="rem">${rem.map(r => `<li class="${r.hi ? 'hi' : ''}"><b>${esc(r.key)}:</b> ${esc(r.t)}</li>`).join('')}</ul></section>` : ''}
${d.special || d.equip || d.staff || d.setup ? `<section><h2>From the event team<small>On site</small></h2><table class="kv">${[['Special requests', d.special], ['Equipment', d.equip], ['Service staff', d.staff], ['Setup', d.setup]].filter(x => x[1]).map(([l, v]) => `<tr><th>${l}</th><td>${esc(v)}</td></tr>`).join('')}</table></section>` : ''}
${req && reqRows.length ? `<section><h2>Ingredients<small>From the recipes</small></h2><table class="items ing"><thead><tr><th class="ck"></th><th>Ingredient</th><th class="n">Need</th><th class="n">In the store</th><th class="n">Buy</th></tr></thead><tbody>
${reqRows.map(r => `<tr class="${num(r.to_buy) > 0 ? 'short' : ''}"><td class="ck">☐</td><td>${esc(r.item)}</td><td class="n">${fq(r.needed)} ${esc(r.unit || '')}</td><td class="n">${fq(r.free_stock)}</td><td class="n">${num(r.to_buy) > 0 ? '<b>' + fq(r.to_buy) + '</b>' : '—'}</td></tr>`).join('')}</tbody></table></section>`
  : `<p class="mut">Ingredients will show here once the recipes are done.</p>`}
<footer>Printed ${esc(new Date().toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }))} · print again if the menu or time changes</footer>
</div>`;
}
function kitchenDoc(title, sheets) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400;1,500&family=Montserrat:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}
:root{--ink:#14213F;--txt:#1F2433;--lab:#4A5265;--acc:#8A5A00;--rule:#9C9479;--wine:#631B1C}
body{font-family:Montserrat,Arial,sans-serif;color:var(--txt);font-size:9.6pt;line-height:1.42;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#ECE8DA}
h1,h2,.who,.hero b,.times b,.items .d{font-family:'Playfair Display',Georgia,serif}
.page{width:210mm;min-height:279mm;margin:0 auto;padding:11mm 13mm 9mm;background:#fff;display:flex;flex-direction:column}.page+.page{break-before:page}
.bar{display:flex;gap:10px;justify-content:center;padding:12px;background:#F7F4EA;border-bottom:1px solid #E4DFC8}
.bar button{font:600 13px Montserrat;border:0;border-radius:8px;padding:10px 18px;cursor:pointer;background:#1A2C54;color:#fff}.bar button.alt{background:#fff;color:#1A2C54;border:1px solid #CFC9B0}
header{display:flex;align-items:center;gap:6mm;padding-bottom:3.5mm;border-bottom:1pt solid var(--rule)}header img{height:17mm}
.hd{flex:1;min-width:0}.tag{font-size:7pt;font-weight:600;letter-spacing:.24em;text-transform:uppercase;color:var(--wine);white-space:nowrap}
h1{font-weight:400;font-style:italic;font-size:22pt;line-height:1.1;margin:.8mm 0 .6mm;color:var(--ink)}.who{font-size:12.5pt;color:var(--ink)}
.meta{text-align:right;font-size:8pt;color:var(--lab);line-height:1.75;white-space:nowrap}
.status{display:inline-block;border:.8pt solid var(--wine);color:var(--wine);border-radius:20px;padding:0 2.5mm;font-size:7pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase}
.hero{border-top:1.6pt solid var(--ink);border-bottom:1.6pt solid var(--ink);padding:3mm 4mm;display:grid;grid-template-columns:1.2fr .8fr 1.3fr;gap:4mm;text-align:center;margin:4mm 0 3mm;color:var(--ink)}
.hero div+div{border-left:.6pt solid var(--rule)}.hero span{display:block;font-size:6.8pt;font-weight:600;letter-spacing:.22em;text-transform:uppercase;color:var(--acc)}.hero b{font-weight:400;font-size:13pt;color:var(--ink)}.hero b.sm{font-size:11pt}
.times{display:flex;gap:3mm;margin:0 0 4mm}.times div{flex:1;border:.8pt solid var(--rule);border-radius:2mm;text-align:center;padding:1.6mm 0;background:#FBF9F2}
.times span{display:block;font-size:6.6pt;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lab)}.times b{font-size:14pt;font-weight:400;color:var(--ink)}
h2{font-weight:600;font-size:11.5pt;margin:0 0 1.5mm;letter-spacing:.02em;border-bottom:.8pt solid var(--rule);padding-bottom:1mm;color:var(--ink)}
h2 small{font-family:Montserrat,Arial,sans-serif;font-weight:600;font-size:6.5pt;letter-spacing:.24em;text-transform:uppercase;color:var(--acc);margin-left:2mm}
section{margin:0 0 4mm}
.kt{font-family:'Playfair Display',Georgia,serif;font-style:italic;font-size:12.5pt;color:var(--ink);margin-top:.6mm}.hd h1{font-size:23pt;margin-top:.2mm}.sum{display:flex;flex-wrap:wrap;gap:1.5mm;margin:0 0 2mm}.sum span{font-size:7.6pt;font-weight:600;border:.7pt solid var(--rule);border-radius:20px;padding:.4mm 2.6mm;color:var(--ink)}.sum .bw{border-color:var(--ink);background:var(--ink);color:#fff}.sum .nr{border-color:var(--wine);color:var(--wine)}.sum .nt{border-color:var(--acc);color:var(--acc);background:#FBF3E2}
.items tr.has-note td{background:#FBF3E2}.items tr.is-bw td:first-child{box-shadow:inset 2pt 0 0 var(--ink)}.tg{display:inline-block;font-size:6.6pt;font-weight:700;letter-spacing:.08em;text-transform:uppercase;border-radius:3px;padding:.2mm 1.4mm;vertical-align:2px;margin-left:1mm}.tg.bw{background:var(--ink);color:#fff}.tg.nr{background:var(--wine);color:#fff}.items .d{font-size:12pt!important}.items td.n{padding-right:4mm}
.times div.hi{background:var(--ink);border-color:var(--ink)}.times div.hi span,.times div.hi b{color:#fff}.bt{font-size:12pt;color:var(--ink)}.nr{font-size:8pt;color:var(--wine);font-weight:600}.rem li b{color:var(--ink);text-transform:uppercase;font-size:8.4pt;letter-spacing:.04em}.rem li.hi b{color:var(--wine)}.rem{margin:0;padding:0 0 0 4.5mm}.rem li{margin:0 0 1.3mm;padding-left:1mm;font-weight:500;break-inside:avoid}.rem li::marker{color:var(--acc)}.rem li.hi{color:var(--wine);font-weight:700}.warns{display:grid;gap:1.2mm}.w{display:flex;gap:3mm;align-items:baseline;padding:1.2mm 2.5mm;border-left:2.2pt solid var(--rule);background:#FBF9F2;break-inside:avoid}
.w b{font-size:6.8pt;font-weight:700;letter-spacing:.18em;text-transform:uppercase;min-width:11mm;color:var(--lab)}.w span{font-weight:500}
.w.bad{border-left-color:var(--wine);background:#F8EDEA}.w.bad b{color:var(--wine)}.w.warn{border-left-color:var(--acc)}.w.warn b{color:var(--acc)}.w.ok{border-left-color:#2F6B3A}.w.ok b{color:#2F6B3A}
.items{width:100%;border-collapse:collapse;text-align:left}.items th{font-size:6.6pt;letter-spacing:.16em;text-transform:uppercase;color:var(--lab);font-weight:600;border-bottom:.8pt solid var(--rule);padding:1mm}
.items td{padding:1.4mm 1mm;border-bottom:.6pt solid #CFC8B0;vertical-align:top}.items tr{break-inside:avoid}.items .d{font-size:11pt;font-style:italic;color:var(--ink)}
.items td small{display:block;font-size:7pt;color:var(--lab)}.items td.gh{font-size:6.6pt;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:var(--acc);padding-top:2.5mm;border:0}
.ck{width:6mm;font-size:12pt;color:var(--ink);text-align:center}.note{font-style:italic;color:var(--wine);font-weight:500}.n{text-align:right;white-space:nowrap}.ing .short td{background:#F8EDEA}
table.kv{width:100%;border-collapse:collapse}.kv th{width:31mm;text-align:left;vertical-align:top;font-weight:600;font-size:7pt;letter-spacing:.1em;text-transform:uppercase;color:var(--lab);padding:1mm 2mm 1mm 0}
.kv td{font-weight:500;padding:.8mm 0;white-space:pre-wrap;overflow-wrap:anywhere}
.mut{color:var(--lab);font-size:8pt;margin:1.5mm 0}
.foot{margin-top:auto;padding-top:5mm}.sign{display:grid;grid-template-columns:1fr 1fr;gap:9mm 12mm}.sign div{border-top:.8pt solid var(--ink);padding-top:1.2mm;font-size:7.4pt;color:var(--lab);margin-top:7mm}.sign b{display:block;color:var(--ink);font-weight:600;font-size:8.4pt}
footer{margin-top:4mm;text-align:center;font-size:7pt;color:var(--lab);border-top:.8pt solid var(--rule);padding-top:2mm}
footer{margin-top:auto}@media screen{.page{margin:16px auto;box-shadow:0 2px 14px rgba(0,0,0,.12)}}@media print{body{background:#fff}.bar{display:none}}
</style></head><body><div class="bar"><button onclick="window.print()">Save as PDF / Print</button><button class="alt" onclick="window.close()">Close</button></div>${sheets.join('')}
<script>function fit(){document.querySelectorAll('.page').forEach(function(p){var H=p.offsetWidth*279/210;p.style.zoom=1;p.style.minHeight='0';var L=H*.98,h=p.scrollHeight,z=h>L?Math.max(.5,L/h):1;p.style.zoom=z;p.style.minHeight=(L/z)+'px';})}
window.addEventListener('beforeprint',fit);window.addEventListener('load',function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){fit();setTimeout(function(){window.print()},400)})})<\/script></body></html>`;
}
async function kitchenOpen(label, ids) {
  const w = window.open('', '_blank');
  if (!w) return toast('The browser blocked the window. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing…</title><body style="font:15px Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Preparing the kitchen sheet…</body>');
  try {
    const [all] = await Promise.all([Promise.all(ids.map(kitchenData)), loadLogo()]);
    w.document.open(); w.document.write(kitchenDoc(label, all.map(kitchenSheetHtml))); w.document.close();
  } catch (e) { w.close(); throw e; }
}
/* ================= DAY SUMMARY: the events of one day or a range, to share in the team group chat ================= */
const SUM_TENT = ['inquiry', 'draft', 'for_client_approval'];
const SUM_ST = { inquiry: 'Tentative (inquiry)', draft: 'Tentative (draft)', for_client_approval: 'Tentative (for client approval)', confirmed: 'Confirmed', in_prep: 'Confirmed, in preparation', done: 'Done' };
ACT.daySum = () => {
  const t = addDays(today(), 1), team = isAdmin() || can('catering', 'event_specialist', 'coordinator', 'manager');
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card sum-card" data-form="none" id="sumForm"><div class="row"><h2>Events summary</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">Pick the days, tick the events, then print or share them. No prices or client phone numbers.</p>
    <div class="grid"><label>From<input type="date" name="from" value="${t}"></label><label>To<input type="date" name="to" value="${t}"></label></div>
    <div class="row wrap" style="gap:6px;margin:4px 0 8px">${[['Today', today(), today()], ['Tomorrow', t, t], ['Next 3 days', t, addDays(t, 2)], ['Next 7 days', today(), addDays(today(), 6)]].map(([l, a, b]) => `<button type="button" class="ghost sm" data-sumq="${a}|${b}">${l}</button>`).join('')}</div>
    <div class="row" style="align-items:center;margin-top:6px"><b class="small">Events</b><span class="sum-n small mut" style="margin-left:6px"></span><span class="sp"></span><button type="button" class="lnk small" data-sumall="1">Select all</button><button type="button" class="lnk small" data-sumall="0">Clear</button></div>
    <div class="sum-list"><p class="small mut">Loading…</p></div>
    <label class="inline"><input type="checkbox" name="menu" checked> Include menus</label>
    <div class="row end mt" style="flex-wrap:wrap;gap:8px">${navigator.share ? '<button type="button" class="ghost" data-sumgo="share">Share</button>' : ''}<button type="button" class="ghost" data-sumgo="copy">Copy text</button>${team ? '<button type="button" class="ghost" data-sumgo="kitchen">Kitchen sheets</button>' : ''}<button type="button" class="pri" data-sumgo="pic">Print summary</button></div>
    <div class="sum-out"></div></form>`;
  document.body.appendChild(box);
  const f = box.querySelector('#sumForm'), listEl = box.querySelector('.sum-list'); let rows = [], seq = 0;
  const count = () => { const n = box.querySelectorAll('.sum-ck:checked').length; box.querySelector('.sum-n').textContent = rows.length ? `${n} of ${rows.length} selected` : ''; };
  const load = async () => {
    const from = f.from.value, to = f.to.value || from, my = ++seq;
    if (!from || to < from) { listEl.innerHTML = '<p class="small bad-t">Pick the dates: To must not be before From.</p>'; rows = []; return count(); }
    listEl.innerHTML = '<p class="small mut">Loading…</p>';
    try { const r = await db.rpc('events_board', { p_from: from, p_to: to }); if (my !== seq) return; rows = r; }
    catch (e) { listEl.innerHTML = `<p class="small bad-t">${esc(e.message)}</p>`; rows = []; return count(); }
    listEl.innerHTML = rows.length ? sumGroups(rows).map(([d, l]) => `${from !== to ? `<div class="sum-day">${esc(fmtD(d))}</div>` : ''}${l.map(e => `<label class="sum-row"><input type="checkbox" class="sum-ck" value="${e.id}" checked><span><b>${esc(e.client)}</b>${SUM_TENT.includes(e.status) ? ' <span class="sum-tent">Tentative</span>' : ''}<small>${esc(sumKind(e))}${e.pax ? ' · ' + e.pax + ' pax' : ''} · ${esc(e.kind === 'buffet' || e.kind === 'tasting' ? (e.serve_time ? fmtClock(e.serve_time) : 'no time yet') : (e.fulfil || 'Pick-up') + (e.serve_time ? ' ' + fmtClock(e.serve_time) : ''))}${e.venue ? ' · ' + esc(e.venue) : ''}</small></span></label>`).join('')}`).join('')
      : '<p class="small mut">No events on those days.</p>';
    count();
  };
  f.from.addEventListener('change', () => { if (f.to.value < f.from.value) f.to.value = f.from.value; load(); }); f.to.addEventListener('change', load);
  listEl.addEventListener('change', count);
  load();
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]') || ev.target === box) return box.remove();
    const q = ev.target.closest('[data-sumq]'); if (q) { [f.from.value, f.to.value] = q.dataset.sumq.split('|'); return load(); }
    const all = ev.target.closest('[data-sumall]'); if (all) { box.querySelectorAll('.sum-ck').forEach(c => c.checked = all.dataset.sumall === '1'); return count(); }
    const go = ev.target.closest('[data-sumgo]'); if (!go) return;
    const ids = new Set([...box.querySelectorAll('.sum-ck:checked')].map(c => c.value)), pick = rows.filter(e => ids.has(e.id));
    if (!pick.length) return toast('Tick at least one event.', true);
    const from = pick[0].event_date, to = pick[pick.length - 1].event_date, kind = go.dataset.sumgo;
    if (kind === 'kitchen') return kitchenOpen(`Kitchen sheets - ${from}${to !== from ? ' to ' + to : ''}`, pick.map(e => e.id)).catch(e => toast(e.message, true));
    if (kind === 'pic') { const w = window.open('', '_blank'); if (!w) return toast('The browser blocked the window. Allow pop-ups for romualdos.ph and try again.', true);
      try { await loadLogo(); w.document.open(); w.document.write(sumDoc(pick, from, to, f.menu.checked)); w.document.close(); } catch (e) { w.close(); toast(e.message, true); } return; }
    const txt = sumText(pick, from, to, f.menu.checked);
    if (kind === 'share') { try { await navigator.share({ text: txt }); } catch (e) { if (e.name !== 'AbortError') toast(e.message, true); } return; }
    try { await navigator.clipboard.writeText(txt); toast('Copied. Paste it in the group chat.'); }
    catch (e) { box.querySelector('.sum-out').innerHTML = `<p class="small mut">Copy this:</p><textarea rows="12" style="width:100%">${esc(txt)}</textarea>`; box.querySelector('.sum-out textarea').select(); }
  });
};
function sumGroups(rows) { const days = {}; rows.forEach(e => (days[e.event_date] ||= []).push(e)); return Object.entries(days).sort(([a], [b]) => a.localeCompare(b)); }
const sumKind = e => e.kind === 'trays' ? 'Food trays' : e.kind === 'packs' ? 'Food packs' : e.kind === 'tasting' ? 'Food tasting' : 'Catering';
const sumWhen = e => e.kind === 'tasting' ? (e.serve_time ? 'Tasting at ' + fmtClock(e.serve_time) : 'No tasting time yet') : e.kind === 'buffet' ? (e.serve_time ? 'Serving ' + fmtClock(e.serve_time) : 'No serving time yet') : [(e.fulfil || 'Pick-up'), e.serve_time ? 'ready by ' + fmtClock(e.serve_time) : 'no time yet'].join(', ');
const sumQty = (e, m) => e.kind !== 'buffet' && num(m.qty) ? ` (${fq(m.qty)} ${kUnit(e.kind, m.qty)})` : '';
function sumCourses(e) {
  const by = {}; (e.menu || []).forEach(m => (by[m.course || 'Main'] ||= []).push(m));
  const ix = c => { const i = COURSES.findIndex(x => x.toLowerCase() === String(c).toLowerCase()); return i < 0 ? 98 : i; };
  return Object.entries(by).sort(([a], [b]) => ix(a) - ix(b));
}
function sumText(rows, from, to, withMenu) {
  const out = [from === to ? `EVENTS FOR ${fmtLong(from).toUpperCase()}` : `EVENTS ${fmtD(from).toUpperCase()} TO ${fmtD(to).toUpperCase()}`, `${rows.length} booking${rows.length > 1 ? 's' : ''}`];
  sumGroups(rows).forEach(([d, list]) => {
    if (from !== to) out.push('', `== ${fmtLong(d)} ==`);
    list.forEach((e, i) => {
      out.push('', `${i + 1}. ${sumKind(e)}: ${e.client}${e.event_type ? ' - ' + e.event_type : ''} (${e.ref})`);
      out.push(`${SUM_ST[e.status] || EVENT_STATUS[e.status]}${e.pax ? ' · ' + e.pax + ' pax' : ''} · ${sumWhen(e)}${e.call && e.kind === 'buffet' ? ' · Call time ' + fmtClock(e.call) : ''}`);
      if (e.venue) out.push(`${e.kind === 'buffet' || e.kind === 'tasting' ? 'Venue' : 'Address'}: ${e.venue}`);
      if (withMenu && (e.menu || []).length) sumCourses(e).forEach(([c, l]) => out.push(`${c}: ${l.map(m => m.name + sumQty(e, m) + (m.note ? ' [' + m.note + ']' : '')).join(', ')}`));
      else if (withMenu) out.push('Menu: not encoded yet');
      if (e.allergy) out.push(`ALLERGY: ${e.allergy}`);
      if (e.special) out.push(`Note: ${e.special}`);
      if (SUM_TENT.includes(e.status)) out.push('Not yet confirmed. Please follow up with the client.');
    });
  });
  out.push('', 'Details and kitchen sheets: romualdos.ph/app');
  return out.join('\n');
}
function sumDoc(rows, from, to, withMenu) {
  const logo = S.logoData || new URL('../assets/logo.png', location.href).href;
  const title = from === to ? fmtLong(from) : `${fmtD(from)} to ${fmtD(to)}`;
  const card = (e, i) => `<div class="ev${SUM_TENT.includes(e.status) ? ' tent' : ''}"><div class="eh"><span class="no">${i + 1}</span><div><div class="k">${esc(sumKind(e))}${e.event_type ? ' · ' + esc(e.event_type) : ''}</div><div class="c">${esc(e.client)}</div></div><span class="st">${SUM_TENT.includes(e.status) ? 'Tentative' : esc(EVENT_STATUS[e.status] || '')}</span></div>
    <div class="facts">${e.pax ? `<span><b>${e.pax}</b> pax</span>` : ''}<span>${esc(sumWhen(e))}</span>${e.call && e.kind === 'buffet' ? `<span>Call time ${esc(fmtClock(e.call))}</span>` : ''}${e.venue ? `<span>${esc(e.venue)}</span>` : ''}</div>
    ${withMenu ? ((e.menu || []).length ? `<div class="menu">${sumCourses(e).map(([c, l]) => `<div><i>${esc(c)}</i><span>${l.map(m => esc(m.name) + esc(sumQty(e, m)) + (m.note ? ` <em>(${esc(m.note)})</em>` : '')).join(', ')}</span></div>`).join('')}</div>` : '<div class="menu none">Menu not encoded yet</div>') : ''}
    ${e.allergy ? `<div class="al"><b>Allergy</b> ${esc(e.allergy)}</div>` : ''}${e.special ? `<div class="nt"><b>Note</b> ${esc(e.special)}</div>` : ''}
    ${SUM_TENT.includes(e.status) ? '<div class="tn">Not yet confirmed. Follow up with the client.</div>' : ''}<div class="ref">${esc(e.ref)}</div></div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Events - ${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400&family=Montserrat:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box}body{margin:0;background:#ECE8DA;font-family:Montserrat,Arial,sans-serif;color:#1F2433;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{display:flex;gap:10px;justify-content:center;padding:12px;background:#F7F4EA;border-bottom:1px solid #E4DFC8}.bar button{font:600 13px Montserrat;border:0;border-radius:8px;padding:10px 18px;cursor:pointer;background:#1A2C54;color:#fff}.bar button.alt{background:#fff;color:#1A2C54;border:1px solid #CFC9B0}
.hint{text-align:center;font-size:12px;color:#4A5265;margin:8px 12px 0}
.sheet{width:210mm;margin:14px auto 24px;background:#fff;padding:12mm 12mm 10mm;box-shadow:0 2px 14px rgba(0,0,0,.12);transform-origin:top left}
.evs{display:grid;grid-template-columns:1fr 1fr;gap:0 6mm;align-items:start}.evs .ev{margin:0 0 8px}
header{border-bottom:2px solid #1A2C54;padding-bottom:10px}header img{height:30px;display:block;margin-bottom:8px}
.tag{font-size:10px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:#631B1C}h1{font-family:'Playfair Display',Georgia,serif;font-weight:400;font-style:italic;font-size:25px;margin:2px 0 0;color:#14213F;line-height:1.15}
.cnt{font-size:12px;color:#4A5265;margin-top:2px}h2{font-family:'Playfair Display',Georgia,serif;font-weight:600;font-size:17px;color:#14213F;margin:16px 0 6px;border-bottom:1px solid #9C9479;padding-bottom:3px}
.ev{border:1px solid #D8D2BC;border-left:4px solid #1A2C54;border-radius:8px;padding:10px 12px 8px;margin:10px 0;position:relative;break-inside:avoid}.ev.tent{border-left-color:#E89908;background:#FFFBF1}
.eh{display:flex;align-items:flex-start;gap:10px}.no{flex:none;width:26px;height:26px;border-radius:50%;background:#1A2C54;color:#fff;font-weight:700;font-size:13px;display:grid;place-items:center}.ev.tent .no{background:#E89908}
.eh>div{flex:1;min-width:0}.k{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#8A5A00}.c{font-family:'Playfair Display',Georgia,serif;font-size:19px;color:#14213F;line-height:1.2}
.st{flex:none;font-size:9.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;border:1px solid #2F6B3A;color:#2F6B3A;border-radius:20px;padding:2px 8px}.ev.tent .st{border-color:#B86E00;color:#B86E00}
.facts{display:flex;flex-wrap:wrap;gap:4px 6px;margin:7px 0 6px}.facts span{font-size:12.5px;background:#F3F0E4;border-radius:5px;padding:3px 7px}.facts b{color:#14213F}
.menu{font-size:13px;line-height:1.45}.menu div{display:flex;gap:8px;padding:2px 0;border-top:1px dotted #DDD6BE}.menu i{flex:none;width:92px;font-style:normal;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#4A5265;padding-top:2px}.menu em{color:#631B1C}.menu.none{color:#B86E00;font-style:italic}
.al,.nt,.tn{font-size:12.5px;margin-top:5px;border-radius:5px;padding:4px 7px}.al{background:#F8EDEA;color:#631B1C}.al b,.nt b{text-transform:uppercase;font-size:10px;letter-spacing:.1em;margin-right:4px}.nt{background:#F3F0E4}.tn{color:#B86E00;font-weight:600;padding-left:0}
.ref{text-align:right;font-size:9.5px;color:#9C9479;margin-top:3px}
@media screen{body.narrow .sheet{margin:10px auto;width:210mm}body.narrow{overflow-x:auto}}
.evs.one{grid-template-columns:1fr}
footer{text-align:center;font-size:10.5px;color:#4A5265;border-top:1px solid #9C9479;margin-top:14px;padding-top:7px}
@media print{body{background:#fff}.bar,.hint{display:none}.sheet{box-shadow:none;margin:0;width:auto;min-height:0!important;padding:0}.ev{break-inside:avoid;page-break-inside:avoid}h2{break-after:avoid;page-break-after:avoid}footer{break-inside:avoid}@page{size:A4;margin:10mm 11mm 11mm}}</style></head><body>
<div class="bar"><button onclick="window.print()">Save as PDF / Print</button><button class="alt" onclick="window.close()">Close</button></div>
<p class="hint">A4 page. Use Save as PDF / Print, or pinch to zoom and take a screenshot for the group chat.</p>
<div class="sheet"><header><img src="${logo}" alt="Romualdo's"><div><div class="tag">Events summary · Internal</div><h1>${esc(title)}</h1><div class="cnt">${rows.length} booking${rows.length > 1 ? 's' : ''}</div></div></header>
${sumGroups(rows).map(([d, list]) => `${from !== to ? `<h2>${esc(fmtLong(d))}</h2>` : ''}<div class="evs${list.length < 2 ? ' one' : ''}">${list.map(card).join('')}</div>`).join('')}
<footer>Details and kitchen sheets in the staff app · romualdos.ph/app</footer></div>
<script>/* One page when it nearly fits (shrink up to 15%); longer summaries run over several full-width pages */
function fit(pr){var p=document.querySelector('.sheet');p.style.zoom=1;p.style.width='';var L=p.offsetWidth*(pr?257/188:257/210),h=p.scrollHeight;var z=h>L&&h<L*1.18?Math.max(.85,L/h):1;p.style.zoom=z;if(pr&&z<1)p.style.width=(100/z)+'%';
var vw=document.documentElement.clientWidth;document.body.classList.toggle('narrow',vw<p.offsetWidth*z+20);}
window.addEventListener('beforeprint',function(){document.body.classList.remove('narrow');fit(1)});window.addEventListener('afterprint',function(){fit()});window.addEventListener('resize',fit);
window.addEventListener('load',function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(fit)})<\/script></body></html>`;
}

ACT.kitchenPdf = async el => { const [ev] = await db.select('events', { cols: 'ref', eq: { id: el.dataset.id } }); return kitchenOpen(`Kitchen sheet - ${ev?.ref || ''}`, [el.dataset.id]); };
ACT.kitchenDay = async el => {
  const day = el.dataset.day, evs = (await db.select('events', { cols: 'id,status,serve_time', eq: { event_date: day } })).filter(e => !['cancelled', 'inquiry', 'draft'].includes(e.status))
    .sort((a, b) => (a.serve_time || '').localeCompare(b.serve_time || ''));
  if (!evs.length) return toast('No events that day.', true);
  return kitchenOpen(`Kitchen sheets - ${day}`, evs.map(e => e.id));
};
ACT.rmMenu = async el => { await db.remove('event_menu', { id: el.dataset.id }); refresh(); };
ACT.rmExtra = async el => { await db.remove('event_extra_needs', { event_id: el.dataset.ev, item_id: el.dataset.item }); refresh(); };
ACT.genPR = async el => {
  const r = await db.rpc('generate_event_pr', { p_event: el.dataset.id });
  if (r.pr) { toast(`${r.pr}: ${r.lines} items to buy${r.warnings?.length ? ` · ${r.warnings.length} dish(es) not included yet` : ''}`); go('#/c/pr/' + r.pr_id); }
  else { toast(r.message, !!r.warnings?.length); refresh(); }
};
ACT.evDone = async el => {
  const done = el.dataset.done === '1'; el.disabled = true;
  try { const id = el.dataset.id, st = await db.rpc('event_set_done', { p_event: id, p_done: done });
    if (done) toast('Marked done', false, async () => { const b = await db.rpc('event_set_done', { p_event: id, p_done: false }); toast('Back to ' + (EVENT_STATUS[b] || b)); refresh(); });
    else toast('Back to ' + (EVENT_STATUS[st] || st));
    refresh(); }
  catch (err) { el.disabled = false; toast(needsUpdate(err) ? 'Mark done needs the latest database update (SQL 39).' : err.message, true); }
};
ACT.closeEvent = async el => { if (!confirm('Close this event? Leftover stock set aside for it will be released.')) return; await db.rpc('close_event', { p_event: el.dataset.id }); toast('Event closed'); refresh(); };

/* ================= REQUESTS ================= */
// Purchasing = Requests + Orders & receiving, one menu button with two tabs (front-of-house staff only see Requests)
const purchBoth = () => !utilityOnly() && !waiterOnly() && !driverOnly() && (P() === 'c' || !resFront());
const purchTabs = on => purchBoth() ? `<div class="seg ptabs"><a href="#/${P()}/requests" class="${on === 'req' ? 'on' : ''}">Requests</a><a href="#/${P()}/orders" class="${on === 'ord' ? 'on' : ''}">Orders & receiving</a></div>` : '';
routes['c/requests'] = async arg => {
  const tab = arg || (can(WS(), 'manager') ? 'approve' : 'open');
  const tabs = [['approve', 'To approve'], ['open', 'In progress'], ['draft', 'Drafts'], ['all', 'All']];
  const st = { approve: ['submitted'], open: ['submitted', 'approved', 'ordered'], draft: ['draft'] }[tab];
  let rows = await db.select('pr_overview', { eq: { ws: WS() }, ...(st ? { in: { status: st } } : {}), order: [['created_at', false]], limit: 200 });
  const waitRep = new Set((await db.select('purchase_reports', { cols: 'pr_id', eq: { ws: WS(), status: 'submitted' } }).catch(() => [])).map(r => r.pr_id));
  if (tab === 'approve' && waitRep.size) { const have = new Set(rows.map(r => r.id)), more = [...waitRep].filter(x => !have.has(x));
    if (more.length) rows = [...rows, ...await db.select('pr_overview', { in: { id: more } })]; }
  return `${purchTabs('req')}<div class="row"><h1>Purchase requests</h1><span class="sp"></span>${rows.length ? '<button class="ghost" data-act="delPRs" title="Delete the ticked requests">Delete ticked</button>' : ''}${rows.length > 1 ? '<button class="ghost" data-act="combinePR">Combine into one list</button>' : ''}<button class="pri" data-act="newPR">＋ New request</button></div>
   <div class="seg">${tabs.map(([k, l]) => `<a href="#/${P()}/requests/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
   ${rows.length ? `<p class="small mut">Tick requests to <b>combine</b> them into one buying list, or to <b>delete</b> ones made by mistake, duplicated, or replaced by a revised order.</p>` : ''}
   ${rows.length ? `<div class="list">${rows.map(p => `<div class="pick"><label class="pk" title="Tick to combine or delete"><input type="checkbox" data-pr="${p.id}" data-no="${esc(p.pr_no)}"></label><a class="li" href="#/${P()}/pr/${p.id}"><div class="li-main"><b>${esc(p.pr_no)}${p.priority === 'urgent' ? ' ' + chip('urgent', 'bad') : ''}</b>
     <span class="mut small">${esc([p.event_title ? p.event_ref + ' · ' + p.event_title : '', prPurpose(p)].filter(Boolean).join(' · '))}</span>
     <span class="mut small">${p.line_count} items · est. ${peso(p.est_total)} · ${esc(p.requested_by_name || '')}${p.needed_by ? ' · needed ' + esc(fmtD(p.needed_by)) : ''}</span></div>${waitRep.has(p.id) ? chip('Bought — to check', 'warn') : chip(PR_STATUS[p.status], statusTone(p.status))}</a></div>`).join('')}</div>` : '<div class="empty">No requests here.</div>'}`;
};
// "Auto from EV-… · client · type" repeats the event already shown — only show a purpose that adds something
const prPurpose = p => p.event_title && /^auto from/i.test(p.purpose || '') ? '' : (p.purpose || '');
const prCanDel = p => !['ordered', 'received'].includes(p.status) && (isAdmin() || can(p.ws, 'manager') || (p.requested_by === S.user.id && p.status !== 'approved'));
async function deletePRs(ids, nos) {
  if (!ids.length) return toast('Tick the requests to delete first.', true);
  const what = nos.length === 1 ? nos[0] : `${nos.length} requests (${nos.join(', ')})`;
  if (!confirm(`Delete ${what}?\n\nUse this for requests made by mistake, duplicates, or ones replaced by a revised event or client order. This can't be undone.`)) return false;
  try { const n = await db.rpc('delete_prs', { p_ids: ids }); toast(`${n} request${n === 1 ? '' : 's'} deleted`); return true; }
  catch (err) { toast(/delete_prs/.test(err.message) ? 'Deleting needs the latest database update — ask the owner to run it.' : err.message, true); return false; }
}
ACT.delPRs = async () => { const t = [...document.querySelectorAll('input[data-pr]:checked')]; if (await deletePRs(t.map(x => x.dataset.pr), t.map(x => x.dataset.no))) refresh(); };
ACT.delPR = async el => { if (await deletePRs([el.dataset.id], [el.dataset.no])) go(`#/${P()}/requests`); };
ACT.newPR = async () => { const r = (await db.insert('purchase_requests', { ws: WS(), purpose: WS() === 'restaurant' ? 'Restaurant restock' : 'Catering store restock', requested_by: S.user.id }))[0]; go(`#/${P()}/pr/${r.id}`); };

/* ---- "Record what was bought": one form on the request → approval → stock ---- */
function buyReportForm(p, toBuy, remaining) {
  let ticks = null; try { const t = JSON.parse(localStorage.getItem('prl-' + p.id) || 'null'); if (t && Object.values(t).some(Boolean)) ticks = t; } catch (e) {}
  const row = l => { const on = ticks ? !!ticks[l.id] : true, u = esc(itemUnit(l.item_id)), q = remaining(l), c = num(l.est_unit_cost);
    return `<tr class="br${on ? '' : ' off'}" data-br="${l.id}"><td class="ck"><input type="checkbox" name="b_${l.id}" ${on ? 'checked' : ''} aria-label="Bought"></td>
     <td class="nm"><span class="t">${esc(itemName(l.item_id))}</span>${l.note ? `<span class="d">${esc(l.note.replace(/^for:\s*/i, ''))}</span>` : ''}<span class="nb">not bought</span></td>
     <td class="n nowrap"><input name="bq_${l.id}" data-asked="${q}" type="number" step="any" min="0" value="${q}" class="qty" title="Asked ${fq(q)} ${u}"><span class="u">${u}</span></td>
     <td class="n nowrap"><span class="u">₱</span><input name="bc_${l.id}" data-est="${c}" type="number" step="any" min="0" value="${c || ''}" placeholder="0" class="qty" title="Estimated ${peso(c)} per ${u}"><span class="u">/${u}</span></td>
     <td class="n amt" data-bamt>${peso(q * c)}</td></tr>`; };
  return `<form class="card buyrep" data-form="buyReport" data-id="${p.id}"><h2>Record what was bought</h2>
   <p class="small mut">Untick what you couldn't buy; fix quantities or prices that differ. Stock updates after a manager or storekeeper approves.${ticks ? ' <b>Pre-ticked from your purchase list.</b>' : ''}</p>
   <div class="tw"><table class="brt"><thead><tr><th></th><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Amount</th></tr></thead><tbody>
   ${shopRows(toBuy, l => l.item_id, l => remaining(l), 5, row)}</tbody>
   <tfoot><tr><td colspan="5"><div id="brSum" class="brsum"></div></td></tr></tfoot></table></div>
   <div class="brf"><input name="supplier" placeholder="Where bought (e.g. Bankerohan)"><input name="or_no" placeholder="OR / receipt no."><input name="note" placeholder="Note (optional)"><button class="pri">Submit for approval</button></div></form>`;
}
function brTotals(f) {
  let tot = 0, nb = 0, n = 0;
  f.querySelectorAll('tr[data-br]').forEach(tr => { const id = tr.dataset.br, on = f.elements['b_' + id].checked, a = num(f.elements['bq_' + id].value) * num(f.elements['bc_' + id].value);
    tr.classList.toggle('off', !on); tr.querySelector('[data-bamt]').textContent = on ? peso(a) : '—'; n++; if (on) tot += a; else nb++;
    const q = f.elements['bq_' + id], c = f.elements['bc_' + id];
    q.classList.toggle('chg', num(q.value) !== num(q.dataset.asked)); c.classList.toggle('chg', num(c.value) !== num(c.dataset.est)); });
  const s = f.querySelector('#brSum'); if (s) s.innerHTML = `<span>${n - nb} of ${n} bought${nb ? ` · <span class="bad-t">${nb} not bought</span>` : ''}</span><b>${peso(tot)}</b>`;
}
document.addEventListener('input', e => { const f = e.target.closest('form[data-form="buyReport"]'); if (f) brTotals(f); });
document.addEventListener('change', e => { const f = e.target.closest('form[data-form="buyReport"]'); if (f) brTotals(f); });
FORMS.buyReport = async (f, el) => {
  const ids = [...el.querySelectorAll('tr[data-br]')].map(tr => tr.dataset.br);
  const lines = ids.map(id => ({ pr_line_id: id, bought: !!el.elements['b_' + id].checked, qty: num(f['bq_' + id]), unit_cost: num(f['bc_' + id]) }));
  if (lines.some(l => l.bought && !(l.qty > 0))) return toast('Enter how much was bought for each ticked item, or untick it.', true);
  const nb = lines.filter(l => !l.bought).length;
  if (!confirm(`Submit for approval?\n\n${lines.length - nb} bought${nb ? `, ${nb} not bought` : ''}. Stock changes only after a manager or storekeeper approves.`)) return;
  try { await db.rpc('submit_purchase_report', { p_pr: el.dataset.id, p_lines: lines, p_supplier: f.supplier, p_or_no: f.or_no, p_note: f.note });
    try { localStorage.removeItem('prl-' + el.dataset.id); } catch (e) {}
    toast('Sent for approval'); refresh(); }
  catch (err) { toast(err.message, true); }
};
function reportCard(r, ls, prLines, p) {
  const byId = Object.fromEntries(prLines.map(l => [l.id, l])), me = S.user.id;
  const approver = can(p.ws, 'manager', 'storekeeper') && (r.submitted_by !== me || isAdmin());
  const nb = ls.filter(x => !x.bought), tot = ls.reduce((a, x) => a + (x.bought ? num(x.qty) * num(x.unit_cost) : 0), 0);
  const rows = ls.map(x => ({ ...x, item_id: byId[x.pr_line_id]?.item_id, est: num(byId[x.pr_line_id]?.est_unit_cost), note: byId[x.pr_line_id]?.note }));
  return `<section class="card buyrep pend"><div class="row"><h2>Bought — waiting for approval</h2><span class="sp"></span>${chip('To check', 'warn')}</div>
   <p class="small mut">Recorded by <b>${esc(nameOf(r.submitted_by))}</b> · ${esc(fmtT(r.submitted_at))}${r.supplier_text ? ' · ' + esc(r.supplier_text) : ''}${r.or_no ? ' · OR ' + esc(r.or_no) : ''}${r.note ? `<br>“${esc(r.note)}”` : ''}</p>
   <div class="tw"><table class="brt"><thead><tr><th>Item</th><th class="n">Bought</th><th class="n">Price paid</th><th class="n">Amount</th></tr></thead><tbody>
   ${shopRows(rows, x => x.item_id, x => x.qty, 4, x => `<tr class="${x.bought ? '' : 'off'}"><td>${esc(itemName(x.item_id))}${x.bought ? '' : '<div class="small bad-t">Not bought</div>'}</td>
     <td class="n">${x.bought ? `${fq(x.qty)} ${esc(itemUnit(x.item_id))}` : '—'}</td><td class="n">${x.bought ? `${peso(x.unit_cost)}${x.est && Math.abs(num(x.unit_cost) - x.est) > 0.009 ? `<div class="small ${num(x.unit_cost) > x.est ? 'bad-t' : 'ok-t'}">est. ${peso(x.est)}</div>` : ''}` : ''}</td><td class="n">${x.bought ? peso(num(x.qty) * num(x.unit_cost)) : ''}</td></tr>`)}
   </tbody><tfoot><tr><td colspan="4"><b>${ls.length - nb.length} of ${ls.length} bought · ${peso(tot)}</b>${nb.length ? ` · <span class="bad-t">${nb.length} not bought</span>` : ''}</td></tr></tfoot></table></div>
   ${approver ? `<div class="grid mt"><label>Note (optional, or reason for rejecting)<input id="repNote"></label></div>
     ${nb.length ? `<label class="tick mt"><input type="checkbox" id="repClose"> The ${nb.length} unbought item${nb.length > 1 ? 's' : ''} won't be bought — close this request</label>` : ''}
     <div class="row end mt"><button type="button" class="ghost danger" data-act="decideReport" data-id="${r.id}" data-ok="0">Reject</button><button type="button" class="pri" data-act="decideReport" data-id="${r.id}" data-ok="1">Approve — add to stock</button></div>`
     : `<p class="alert info">${r.submitted_by === me ? 'You recorded these purchases, so a manager or storekeeper will check and approve them.' : 'Waiting for a manager or storekeeper to check and approve.'}</p>`}
   ${r.submitted_by === me || can(p.ws, 'manager') ? `<div class="row end"><button type="button" class="lnk" data-act="withdrawReport" data-id="${r.id}">Withdraw to fix it</button></div>` : ''}</section>`;
}
ACT.decideReport = async el => {
  const ok = el.dataset.ok === '1', note = document.getElementById('repNote')?.value || '', close = !!document.getElementById('repClose')?.checked;
  if (!ok && !note.trim()) return toast('Write the reason for rejecting, so the buyer can fix it.', true);
  if (ok && !confirm('Approve these purchases? The bought items go into stock at the prices paid.')) return;
  try { const r = await db.rpc('decide_purchase_report', { p_report: el.dataset.id, p_approve: ok, p_note: note, p_close: close });
    toast(ok ? `Added to stock${r.request_status === 'received' ? ' · request complete' : ' · unbought items are still to buy'}` : 'Rejected — the buyer can fix it and submit again'); await loadMaster(); refresh(); }
  catch (err) { toast(err.message, true); }
};
ACT.withdrawReport = async el => { if (!confirm('Withdraw this purchase report? You can fix it and submit it again.')) return;
  try { await db.rpc('withdraw_purchase_report', { p_report: el.dataset.id }); toast('Withdrawn'); refresh(); } catch (err) { toast(err.message, true); } };
routes['c/pr'] = async id => {
  if (!id) { location.hash = '#/c/requests'; return ''; }
  const [p] = await db.select('pr_overview', { eq: { id } }); if (!p) return '<div class="card">Request not found.</div>';
  const [lines, orders] = await Promise.all([db.select('pr_lines', { eq: { pr_id: id } }), db.select('po_overview', { eq: { pr_id: id }, order: [['ordered_at']] })]);
  const mine = p.requested_by === S.user.id;
  const editable = p.status === 'draft' && (mine || can(p.ws, 'manager'));
  const approver = p.status === 'submitted' && can(p.ws, 'manager') && (!mine || isAdmin());
  const buyer = ['approved', 'ordered'].includes(p.status) && can(p.ws, 'purchaser', 'manager', 'finance');
  let ordered = {};
  if (orders.length) { const pl = await db.select('po_lines', { in: { po_id: orders.filter(o => o.status !== 'cancelled').map(o => o.id) } }); pl.forEach(x => ordered[x.pr_line_id] = (ordered[x.pr_line_id] || 0) + num(x.qty)); }
  const remaining = l => Math.max(num(l.approved_qty) - (ordered[l.id] || 0), 0);
  const advances = buyer ? await db.select('cash_advances', { eq: { ws: p.ws, status: 'open' }, order: [['released_at', false]] }) : [];
  // purchase reports ("Record what was bought")
  let reports = [], rLines = [], repOff = false;
  try { reports = await db.select('purchase_reports', { eq: { pr_id: id }, order: [['submitted_at', false]] });
    if (reports.length) rLines = await db.select('purchase_report_lines', { in: { report_id: reports.map(r => r.id) } }); }
  catch (e) { repOff = true; }
  await namesOf(reports.flatMap(r => [r.submitted_by, r.decided_by]));
  const pending = reports.find(r => r.status === 'submitted');
  const canReport = ['approved', 'ordered'].includes(p.status) && can(p.ws, 'purchaser', 'manager', 'finance', 'storekeeper', 'chef', 'coordinator');
  const toBuy = lines.filter(l => remaining(l) > 0);
  const total = lines.reduce((s, l) => s + num(l.approved_qty ?? l.qty) * num(l.est_unit_cost), 0);
  return `<div class="row"><a href="#/${P()}/requests" class="back">‹ Requests</a></div>
  <div class="row"><h1>${esc(p.pr_no)}</h1>${chip(PR_STATUS[p.status], statusTone(p.status))}<span class="sp"></span>${lines.length ? `<button type="button" class="ghost" data-act="prPreview" data-id="${id}">Preview list</button>` : ''}${prCanDel(p) ? `<button type="button" class="ghost danger" data-act="delPR" data-id="${id}" data-no="${esc(p.pr_no)}" title="Delete this request (mistake, duplicate, or revised order)">Delete</button>` : ''}</div>
  <p class="lede">${p.event_id ? `<a href="#/c/event/${p.event_id}">${esc(p.event_ref + ' · ' + p.event_title)}</a>${prPurpose(p) ? ' · ' : ''}` : ''}${esc(prPurpose(p))}<br><span class="small mut">Requested by ${esc(p.requested_by_name || '')} · ${esc(fmtT(p.created_at))}${p.needed_by ? ' · needed by ' + esc(fmtD(p.needed_by)) : ''}${p.approved_by_name ? ` · ${p.status === 'rejected' ? 'rejected' : 'approved'} by ${esc(p.approved_by_name)} ${esc(fmtT(p.approved_at))}` : ''}</span></p>
  ${p.decision_note ? `<div class="alert ${p.status === 'rejected' ? 'bad' : 'info'}">${esc(p.decision_note)}</div>` : ''}
  ${(fold => `${fold ? `<details class="card prfold"><summary><b>Requested items</b> <span class="mut">${lines.length} items · est. ${peso(total)}</span></summary>` : ''}<form class="${fold ? 'mt' : 'card'}" data-form="${approver ? 'approvePR' : editable ? 'saveDraft' : 'none'}" data-id="${id}">
   <div class="tw"><table class="prt"><thead><tr><th>Item</th><th class="n">Requested</th>${p.status !== 'draft' ? '<th class="n">Approved</th>' : ''}<th class="n">Est. price</th><th class="n">In store then</th>${editable ? '<th></th>' : ''}</tr></thead><tbody>
   ${shopRows(lines, l => l.item_id, l => l.approved_qty ?? l.qty, 7, l => `<tr><td>${esc(itemName(l.item_id))}${l.note ? `<div class="small mut">${esc(l.note)}</div>` : ''}</td>
     <td class="n">${editable ? `<input name="q_${l.id}" type="number" step="any" min="0" value="${num(l.qty)}" class="qty">` : fq(l.qty)} ${esc(itemUnit(l.item_id))}${packSplit(l.item_id, l.qty) ? `<div class="small mut">${esc(packSplit(l.item_id, l.qty))}</div>` : ''}</td>
     ${p.status !== 'draft' ? `<td class="n">${approver ? `<input name="a_${l.id}" type="number" step="any" min="0" max="${num(l.qty)}" value="${num(l.qty)}" class="qty">` : l.approved_qty != null ? buyCell(l.item_id, l.approved_qty) : '—'}</td>` : ''}
     <td class="n">${num(l.est_unit_cost) ? peso(l.est_unit_cost) : '<span class="mut small">—</span>'}</td><td class="n mut">${l.on_hand_then != null ? fq(l.on_hand_then) : ''}</td>
     ${editable ? `<td><button type="button" class="x" data-act="rmLine" data-id="${l.id}">✕</button></td>` : ''}</tr>`)}
   </tbody><tfoot><tr><td colspan="9">Estimated total ${peso(total)} <span class="small mut">(items without a price yet count as ₱0)</span></td></tr></tfoot></table></div>
   ${editable ? `<div class="addline mt"><input name="new_item" list="dl-items" placeholder="Add item" autocomplete="off"><input name="new_qty" type="number" step="any" min="0" placeholder="qty" class="qty"><button type="button" data-act="addLine" data-id="${id}">Add</button></div>${itemDatalist()}
     <div class="grid mt"><label>Purpose<input name="purpose" value="${esc(p.purpose || '')}"></label><label>Needed by<input name="needed_by" type="date" value="${esc(p.needed_by || '')}"></label>
     <label>Priority<select name="priority">${opt('normal', 'Normal', p.priority === 'normal')}${opt('urgent', 'Urgent', p.priority === 'urgent')}</select></label></div>
     <div class="row end"><button class="ghost">Save draft</button><button type="button" class="pri" data-act="submitPR" data-id="${id}">Submit for approval</button></div>` : ''}
   ${approver ? `<label class="mt">Note to the buyer, or reason for rejecting<input name="note"></label>
     <div class="row end"><button type="button" class="danger" data-act="rejectPR" data-id="${id}">Reject</button><button class="pri">Approve</button></div>` : ''}
   ${p.status === 'submitted' && can(p.ws, 'manager') && mine && !isAdmin() ? '<p class="alert warn">You filed this request, so another manager or the owner must approve it.</p>' : ''}
  </form>${fold ? '</details>' : ''}`)(['approved', 'ordered', 'received'].includes(p.status) && !approver && !editable)}
  ${pending ? reportCard(pending, rLines.filter(x => x.report_id === pending.id), lines, p) : ''}
  ${canReport && !pending && toBuy.length ? (repOff ? '<div class="alert warn">Recording purchases needs the latest database update — ask the owner to run it.</div>' : buyReportForm(p, toBuy, remaining)) : ''}
  ${buyer && lines.some(l => remaining(l) > 0) ? `<details class="card"><summary><b>Ordering from a supplier for delivery instead?</b> <span class="small mut">Create an order, then receive it in Orders &amp; receiving</span></summary><form class="mt" id="orderForm" data-form="createPO" data-id="${id}">
    <p class="small mut">One order per supplier. Tick what this supplier delivers.</p>
    <div class="otick">${lines.filter(l => remaining(l) > 0).map(l => `<label class="tick"><input type="checkbox" name="o_${l.id}" checked> ${esc(itemName(l.item_id))} <span class="mut">${fq(remaining(l))} ${esc(itemUnit(l.item_id))}</span></label>`).join('')}</div>
    <div class="grid"><label>Supplier / stall<input name="supplier" required placeholder="e.g. Agdao market — stall 12"></label>
    <label>Cash advance used<select name="advance">${opt('', 'None / paid directly')}${advances.map(a => opt(a.id, `${peso(a.amount)} · ${fmtT(a.released_at)}`)).join('')}</select></label></div>
    <div class="row end"><button class="pri">Create order</button></div></form></details>` : ''}
  ${reports.filter(r => r.status !== 'submitted').length ? `<section class="card"><h2>Purchase reports</h2><div class="list">${reports.filter(r => r.status !== 'submitted').map(r => { const ls = rLines.filter(x => x.report_id === r.id), nb = ls.filter(x => !x.bought).length;
    return `<div class="li"><div class="li-main"><b>${esc(nameOf(r.submitted_by))} · ${esc(fmtT(r.submitted_at))}</b><span class="mut small">${ls.filter(x => x.bought).length} bought${nb ? ` · ${nb} not bought` : ''} · ${peso(ls.reduce((a, x) => a + num(x.qty) * num(x.unit_cost), 0))}${r.or_no ? ' · OR ' + esc(r.or_no) : ''} · ${r.status === 'approved' ? 'approved' : 'rejected'} by ${esc(nameOf(r.decided_by))}${r.decision_note ? ' — “' + esc(r.decision_note) + '”' : ''}</span></div>${chip(r.status === 'approved' ? 'In stock' : 'Rejected', r.status === 'approved' ? 'ok' : 'bad')}</div>`; }).join('')}</div></section>` : ''}
  ${orders.length ? `<section class="card"><h2>Orders</h2><div class="list">${orders.map(o => `<a class="li" href="#/${P()}/po/${o.id}"><div class="li-main"><b>${esc(o.po_no)}</b><span class="mut small">${esc(o.supplier || '')} · ${o.line_count} items · by ${esc(o.buyer_name || '')}</span></div>${chip(PO_STATUS[o.status], statusTone(o.status))}</a>`).join('')}</div></section>` : ''}`;
};
// Printable purchase list — opens in a new tab, grouped the way the buyer shops (proteins → market → grocery)
ACT.prPreview = async el => {
  const w = window.open('', '_blank');   // open while it still counts as a tap, so pop-up blockers allow it
  if (!w) return toast('The browser blocked the preview. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing list…</title><body style="font:15px Montserrat,Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Preparing the purchase list…</body>');
  try {
    const id = el.dataset.id, [[p], lines] = await Promise.all([db.select('pr_overview', { eq: { id } }), db.select('pr_lines', { eq: { pr_id: id } })]);
    // a draft being edited: show the quantities on screen, even if not saved yet
    const f = document.querySelector(`form[data-id="${id}"]`);
    const typed = l => { const v = f?.elements['q_' + l.id]?.value; return v != null && v !== '' ? num(v) : null; };
    const rows = lines.map(l => ({ ...l, q: typed(l) ?? num(l.approved_qty ?? l.qty) })).filter(l => l.q > 0);
    await loadLogo();
    w.document.open(); w.document.write(prListHtml(p, rows)); w.document.close();
  } catch (e) { w.close(); throw e; }
};
// Printable buying list. One request, or several events merged (evs = [{key:'A', ref, title, date, pax}], rows carry parts:[{ev, q, dish}]).
// Two columns on paper and tablets, one on phones; printing shrinks it to a single A4 page. Tap a line to tick it off.
// Several requests (usually one per event) merged into one buying list: same items added up, split shown per event
ACT.combinePR = async () => {
  const ids = [...document.querySelectorAll('input[data-pr]:checked')].map(x => x.dataset.pr);
  if (!ids.length) return toast('Tick the requests to combine first.', true);
  const w = window.open('', '_blank');
  if (!w) return toast('The browser blocked the list. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing list…</title><body style="font:15px Montserrat,Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Combining the requests…</body>');
  try {
    const [prs, lines] = await Promise.all([db.select('pr_overview', { in: { id: ids } }), db.select('pr_lines', { in: { pr_id: ids } })]);
    const evIds = [...new Set(prs.map(p => p.event_id).filter(Boolean))];
    const evRows = evIds.length ? await db.select('events', { cols: 'id,event_date,pax,kind', in: { id: evIds } }) : [];
    const evById = Object.fromEntries(evRows.map(e => [e.id, e]));
    prs.sort((a, b) => (evById[a.event_id]?.event_date || a.needed_by || '9').localeCompare(evById[b.event_id]?.event_date || b.needed_by || '9') || a.pr_no.localeCompare(b.pr_no));
    const evs = prs.map((p, i) => { const e = evById[p.event_id];
      return { key: String.fromCharCode(65 + i), pr: p.id, ref: p.event_ref || p.pr_no, title: p.event_title || p.purpose || p.pr_no,
        date: e?.event_date || p.needed_by, pax: e?.pax ? `${e.pax} ${e.kind === 'packs' ? 'packs' : 'pax'}` : p.event_ref ? p.pr_no : '' }; });
    const keyOf = Object.fromEntries(evs.map(e => [e.pr, e.key]));
    const m = new Map();
    lines.forEach(l => { const q = num(l.approved_qty ?? l.qty); if (!(q > 0)) return;
      if (!m.has(l.item_id)) m.set(l.item_id, { id: l.item_id, item_id: l.item_id, q: 0, est_unit_cost: 0, parts: [] });
      const r = m.get(l.item_id), k = keyOf[l.pr_id], dish = (l.note || '').replace(/^for:\s*/i, '');
      r.q += q; if (num(l.est_unit_cost)) r.est_unit_cost = num(l.est_unit_cost);
      const pt = r.parts.find(x => x.ev === k); if (pt) { pt.q += q; if (dish && !pt.dish.includes(dish)) pt.dish = [pt.dish, dish].filter(Boolean).join(', '); } else r.parts.push({ ev: k, q, dish }); });
    for (const r of m.values()) r.parts.sort((a, b) => a.ev.localeCompare(b.ev));
    const sts = [...new Set(prs.map(p => p.status))], dates = prs.map(p => p.needed_by).filter(Boolean).sort(), names = [...new Set(prs.map(p => p.requested_by_name).filter(Boolean))];
    const allEv = prs.every(p => p.event_id), apprs = [...new Set(prs.map(p => p.approved_by_name).filter(Boolean))];
    const p = { id: 'combo-' + [...ids].sort().join('-').slice(0, 80), ws: prs[0]?.ws, pr_no: prs.length > 1 ? `${prs.length} requests combined` : prs[0]?.pr_no,
      status: sts.length === 1 ? sts[0] : 'Mixed', needed_by: dates[0], priority: prs.some(p => p.priority === 'urgent') ? 'urgent' : 'normal',
      requested_by_name: names.join(', '), approved_by_name: apprs.join(', '), purpose: `${prs.length} ${allEv ? 'events' : 'requests'} · ${prs.map(p => p.pr_no.replace(/^PR-\d{4}-/, '#')).join(' ')}` };
    await loadLogo();
    w.document.open(); w.document.write(prListHtml(p, [...m.values()], prs.length > 1 ? evs : [])); w.document.close();
  } catch (e) { w.close(); throw e; }
};
function prListHtml(p, rows, evs = []) {
  const logo = S.logoData || new URL('../assets/logo.png', location.href).href, multi = evs.length > 1;
  const EVC = ['#1A2C54', '#8C2F39', '#7A5A00', '#2F6B4F', '#5B3F8C'], evc = k => EVC[Math.max(0, evs.findIndex(e => e.key === k))];
  const amt = l => buyRound(l.item_id, l.q) * num(l.est_unit_cost), short = n => peso(n).replace(/\.00$/, '');
  const groups = new Map();
  [...rows].sort((a, b) => { const ra = shopRank(a.item_id), rb = shopRank(b.item_id);
    return ra - rb || (ra < 4 ? b.q - a.q : 0) || itemName(a.item_id).localeCompare(itemName(b.item_id)); })
    .forEach(l => { const g = shopRank(l.item_id); groups.has(g) || groups.set(g, []); groups.get(g).push(l); });
  const total = rows.reduce((s, l) => s + amt(l), 0), noPrice = rows.filter(l => !num(l.est_unit_cost)).length;
  const tag = k => `<em class="ev" style="background:${evc(k)}">${esc(k)}</em>`;
  const line = l => { const u = itemUnit(l.item_id), sp = packSplit(l.item_id, l.q), c = num(l.est_unit_cost);
    const dish = multi ? (l.parts || []).map(x => tag(x.ev) + esc(x.dish || '')).join(' ') : esc((l.note || '').replace(/^for:\s*/i, ''));
    const split = multi && (l.parts || []).length > 1 ? l.parts.map(x => `${x.ev} ${fq(x.q)}`).join(' + ') : sp;
    return `<div class="r" data-k="${esc(l.id || l.item_id)}"><i></i><div class="nm">${esc(itemName(l.item_id))}${dish ? `<small>${dish}</small>` : ''}</div>
     <div class="q">${fq(buyRound(l.item_id, l.q))} ${esc(u)}${split ? `<small>${esc(split)}</small>` : ''}</div>
     <div class="a">${c ? `${short(amt(l))}<small>@ ${short(c)}/${esc(u)}</small>` : '<small>no price</small>'}</div></div>`; };
  const body = [...groups].map(([g, ls]) => { const sub = ls.reduce((s, l) => s + amt(l), 0);
    return `<div class="g"><div class="gh">${g < 4 ? 'Protein · ' : ''}${esc(SHOP_HEADS[g])}<span>${ls.length} item${ls.length > 1 ? 's' : ''}${sub ? ' · ' + short(sub) : ''}</span></div>${ls.map(line).join('')}</div>`; }).join('');
  const info = [['For', multi ? (p.purpose || `${evs.length} events`) : p.event_title ? `${p.event_ref} · ${p.event_title}` : (p.purpose || '—')], ['Needed by', p.needed_by ? fmtD(p.needed_by) : 'Not set'],
    ['Priority', p.priority === 'urgent' ? 'Urgent' : 'Normal'], ['Requested by', p.requested_by_name || '—'], ['Est. total', peso(total)]];
  const approved = ['approved', 'ordered', 'received'].includes(p.status) || (p.status === 'Mixed' && p.approved_by_name);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`Purchase List - ${p.pr_no}${p.needed_by ? ' - ' + fmtD(p.needed_by) : ''}`)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital@1&family=Montserrat:wght@400;500;600&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:9mm}*{box-sizing:border-box}html,body{margin:0}
body{font:400 13px/1.3 Montserrat,Arial,sans-serif;color:#1B1F2A;background:#ECE8DA;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{position:sticky;top:0;z-index:2;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#F7F4EA;border-bottom:1px solid #E0DAC4;font-size:12px;color:#4A5265}
.bar .sp{flex:1}.bar button{font:500 13px Montserrat,Arial;border:0;border-radius:7px;padding:8px 14px;background:#1A2C54;color:#fff}.bar button.alt{background:#fff;color:#1A2C54;border:1px solid #CFC9B0}
.page{background:#fff;max-width:192mm;margin:14px auto;padding:9mm;box-shadow:0 2px 12px rgba(0,0,0,.1)}
header{display:flex;align-items:center;gap:4mm;padding-bottom:2.5mm;border-bottom:1.3px solid #1A2C54}header img{height:11mm}
.hd{flex:1}.tag{font-size:9px;font-weight:500;letter-spacing:.2em;text-transform:uppercase;color:#7A5A00}
h1{font:italic 400 22px/1.1 'Playfair Display',Georgia,serif;margin:1px 0 0;color:#1A2C54}
.meta{text-align:right;font-size:11px;line-height:1.5;color:#4A5265}.meta b{display:block;font-weight:600;font-size:14px;color:#1A2C54}
.st{display:inline-block;border:1px solid #1A2C54;color:#1A2C54;border-radius:20px;padding:0 7px;font-size:9px;font-weight:500;letter-spacing:.1em;text-transform:uppercase}
.info{display:grid;grid-template-columns:1.4fr 1fr .7fr 1fr 1fr;border:1px solid #B5AE95;border-radius:6px;margin:3mm 0 2.5mm}
.info div{padding:4px 8px}.info div+div{border-left:1px solid #B5AE95}.info span{display:block;font-size:8.5px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:#6B7280}
.info b{font-weight:500}.info .urg{color:#9B1C1C}.info .tot{font-weight:600;color:#1A2C54}
.evs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px 10px;margin:0 0 2.5mm;font-size:11.5px}
.evs div{display:flex;gap:6px;align-items:baseline}.evs small{display:block;color:#5B6478;font-size:10.5px}
.ev{display:inline-grid;place-items:center;min-width:15px;height:15px;border-radius:3px;color:#fff;font:normal 500 9.5px/1 Montserrat,Arial;margin-right:3px;vertical-align:1px}
.cols{column-count:2;column-gap:6mm}
.g{margin-bottom:3mm;border:1px solid #E3DDCF;border-radius:5px;overflow:hidden;break-inside:avoid-column}
.gh{display:flex;justify-content:space-between;background:#F3EFE3;border-bottom:1px solid #E0D8C4;padding:5px 8px;font-size:10.5px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:#14213F;break-after:avoid}
.gh span{white-space:nowrap;margin-left:8px;letter-spacing:.02em;font-weight:500;text-transform:none;color:#5B6170}
.r{display:grid;grid-template-columns:13px 1fr auto 64px;gap:0 8px;padding:5px 8px;border-bottom:1px solid #E3DDCF;break-inside:avoid;cursor:pointer}.r:last-child{border-bottom:0}
.r i{width:11px;height:11px;border:1px solid #8A8577;border-radius:2px;margin-top:3px}
.nm{min-width:0;color:#1F2433}.q{text-align:right;white-space:nowrap;color:#1F2433}.a{text-align:right;white-space:nowrap;color:#1F2433}
.r small{display:block;font-size:10.5px;color:#5B6170;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.4}
.nm small .ev{min-width:13px;height:13px;font-size:8.5px}
.r.done{background:#F1F7F2}.r.done i{background:#2F6B4F;border-color:#2F6B4F}.r.done .nm{text-decoration:line-through;color:#6B7280}
.end{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;border-top:1.3px solid #1A2C54;margin-top:1mm;padding-top:2mm;font-size:11.5px;color:#4A5265}
.end .sp{flex:1}.end b{font-weight:600;font-size:16px;color:#1A2C54}
.sig{display:grid;grid-template-columns:repeat(4,1fr);gap:7mm;margin-top:8mm;break-inside:avoid;font-size:10px;color:#5B6478}.sig div{border-top:1px solid #1A2C54;padding-top:2px}.sig b{display:block;font-weight:500;color:#1B1F2A;font-size:11px;min-height:1.3em}
@media (max-width:640px){.page{margin:0;padding:12px;box-shadow:none}.cols{column-count:1}body{font-size:15px}.r{padding:9px 10px;grid-template-columns:17px 1fr auto 72px}.r i{width:15px;height:15px}
 .info{grid-template-columns:1fr 1fr}.info div:nth-child(odd){border-left:0}.info div:nth-child(n+3){border-top:1px solid #B5AE95}.sig{grid-template-columns:1fr 1fr}header{flex-wrap:wrap}header img{height:9mm}.meta{width:100%;display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;text-align:left}.meta b{display:inline}.meta br{display:none}.evs{grid-template-columns:1fr}}
@media print{body{background:#fff}.bar{display:none}}
body.pp{font-size:11.5px}.pp .page{width:192mm;max-width:none;margin:0;padding:0;box-shadow:none}.pp .cols{column-count:2}
.pp .r{grid-template-columns:11px 1fr auto 66px;padding:3px 6px}.pp .r small{font-size:9.5px}.pp .r.done{background:none}
.pp .info{grid-template-columns:1.4fr 1fr .7fr 1fr 1fr}.pp .info div{border-top:0!important;border-left:1px solid #B5AE95}.pp .info div:first-child{border-left:0}.pp .sig{grid-template-columns:repeat(4,1fr)}
</style></head><body>
<div class="bar"><span>Tap an item to tick it off</span><span class="sp"></span><button onclick="window.print()">Print / PDF</button><button class="alt" onclick="window.close()">Close</button></div>
<div class="page" id="pg">
<header><img src="${logo}" alt="Romualdo's"><div class="hd"><div class="tag">${p.ws === 'restaurant' ? 'Restaurant' : 'Catering'} · Purchasing</div><h1>Purchase List</h1></div>
<div class="meta"><b>${esc(p.pr_no)}</b><span class="st">${esc(PR_STATUS[p.status] || p.status)}</span><br>${rows.length} items · printed ${esc(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</div></header>
<div class="info">${info.map(([l, v]) => `<div><span>${l}</span><b class="${v === 'Urgent' ? 'urg' : l === 'Est. total' ? 'tot' : ''}">${esc(v)}</b></div>`).join('')}</div>
${multi ? `<div class="evs">${evs.map(e => `<div>${tag(e.key)}<span>${esc(e.ref)} · ${esc(e.title)}<small>${esc([e.date ? fmtD(e.date) : '', e.pax].filter(Boolean).join(' · '))}</small></span></div>`).join('')}</div>` : ''}
${rows.length ? `<div class="cols">${body}</div>` : '<p>No items on this request yet.</p>'}
<div class="end"><span>${noPrice ? `${noPrice} item${noPrice > 1 ? 's' : ''} without a price, not in the total` : 'All items priced'}${p.decision_note ? ` · Note: ${esc(p.decision_note)}` : ''}</span><span class="sp"></span><span>Estimated total &nbsp;<b>${peso(total)}</b></span><span>Actual spent ₱ ______________</span></div>
<div class="sig"><div><b>${esc(p.requested_by_name || '')}</b>Requested by</div><div><b>${approved ? esc(p.approved_by_name || '') : ''}</b>Approved by</div><div><b></b>Purchased by · date</div><div><b></b>Received by · date</div></div>
</div><script>
var K='prl-${esc(p.id || p.pr_no)}',done={};try{done=JSON.parse(localStorage.getItem(K)||'{}')}catch(e){}
document.querySelectorAll('.r').forEach(function(r){if(done[r.dataset.k])r.classList.add('done');r.onclick=function(){r.classList.toggle('done');done[r.dataset.k]=r.classList.contains('done');try{localStorage.setItem(K,JSON.stringify(done))}catch(e){}}});
var pg=document.getElementById('pg');
function fit(){document.body.classList.add('pp');pg.style.zoom=1;var H=274*96/25.4,h=pg.scrollHeight;pg.style.zoom=h>H?Math.max(.6,(H-4)/h):1}
function unfit(){document.body.classList.remove('pp');pg.style.zoom=1}
window.addEventListener('beforeprint',fit);window.addEventListener('afterprint',unfit);
try{matchMedia('print').addEventListener('change',function(m){m.matches?fit():unfit()})}catch(e){}
if(/[?#]print/.test(location.href))fit();
<\/script></body></html>`;
}
async function saveDraftLines(f, id) {
  const lines = Object.entries(f).filter(([k]) => k.startsWith('q_'));
  for (const [k, v] of lines) { if (num(v) > 0) await db.update('pr_lines', { qty: num(v) }, { id: k.slice(2) }); }
  await db.update('purchase_requests', { purpose: f.purpose || null, needed_by: f.needed_by || null, priority: f.priority || 'normal' }, { id });
}
FORMS.saveDraft = async (f, el) => { await saveDraftLines(f, el.dataset.id); toast('Draft saved'); refresh(); };
FORMS.approvePR = async (f, el) => {
  const q = {}; Object.entries(f).filter(([k]) => k.startsWith('a_')).forEach(([k, v]) => q[k.slice(2)] = num(v));
  await db.rpc('decide_pr', { p_pr: el.dataset.id, p_approve: true, p_note: f.note || null, p_qtys: q }); toast('Approved'); refresh();
};
FORMS.createPO = async (f, el) => {
  const ids = Object.keys(f).filter(k => k.startsWith('o_')).map(k => k.slice(2));
  if (!ids.length) return toast('Tick at least one line.', true);
  const no = await db.rpc('create_po', { p_pr: el.dataset.id, p_supplier_text: f.supplier, p_line_ids: ids, p_advance: f.advance || null });
  toast(`Order ${no} created`); refresh();
};
ACT.rejectPR = async el => {
  const f = formData(el.closest('form')); if (!f.note) return toast('Write the reason for rejecting in the note.', true);
  await db.rpc('decide_pr', { p_pr: el.dataset.id, p_approve: false, p_note: f.note }); toast('Rejected'); refresh();
};
ACT.submitPR = async el => { const f = formData(el.closest('form')); await saveDraftLines(f, el.dataset.id); await db.rpc('submit_pr', { p_pr: el.dataset.id }); toast('Sent for approval'); refresh(); };
ACT.rmLine = async el => { await db.remove('pr_lines', { id: el.dataset.id }); refresh(); };
ACT.addLine = async el => {
  const f = formData(el.closest('form')); const item = itemIdFromName(f.new_item);
  if (!item) return toast('Pick an item from the list.', true); if (!(num(f.new_qty) > 0)) return toast('Enter a quantity.', true);
  await db.upsert('pr_lines', { pr_id: el.dataset.id, item_id: item, qty: num(f.new_qty), est_unit_cost: num(S.itemsById[item]?.last_cost) }, 'pr_id,item_id'); refresh();
};

/* ================= ORDERS & RECEIVING ================= */
routes['c/orders'] = async arg => {
  const tab = arg || 'open', tabs = [['open', 'To receive'], ['received', 'Received'], ['all', 'All']];
  const st = { open: ['open', 'partly_received'], received: ['received', 'closed'] }[tab];
  const rows = await db.select('po_overview', { eq: { ws: WS() }, ...(st ? { in: { status: st } } : {}), order: [['ordered_at', false]], limit: 200 });
  return `${purchTabs('ord')}<h1>Orders & receiving</h1><div class="seg">${tabs.map(([k, l]) => `<a href="#/${P()}/orders/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
   ${rows.length ? `<div class="list">${rows.map(o => `<a class="li" href="#/${P()}/po/${o.id}"><div class="li-main"><b>${esc(o.po_no)}</b><span class="mut small">${esc(o.supplier || '')} · ${esc(o.pr_no || '')}${o.event_title ? ' · ' + esc(o.event_title) : ''}</span><span class="mut small">${o.line_count} items · bought by ${esc(o.buyer_name || '')} · ${esc(fmtT(o.ordered_at))}${num(o.received_value) ? ' · received ' + peso(o.received_value) : ''}</span></div>${chip(PO_STATUS[o.status], statusTone(o.status))}</a>`).join('')}</div>` : '<div class="empty">Nothing here.</div>'}`;
};
routes['c/po'] = async id => {
  if (!id) { location.hash = '#/c/orders'; return ''; }
  const [o] = await db.select('po_overview', { eq: { id } }); if (!o) return '<div class="card">Order not found.</div>';
  const [lines, receipts] = await Promise.all([db.select('po_line_progress', { eq: { po_id: id } }), db.select('receipts', { eq: { po_id: id }, order: [['received_at', false]] })]);
  const canRecv = ['open', 'partly_received'].includes(o.status) && can(o.ws, 'storekeeper', 'manager', 'chef');
  const people = receipts.length ? Object.fromEntries((await db.select('profiles', { cols: 'id,full_name', in: { id: [...new Set(receipts.map(r => r.received_by))] } })).map(p => [p.id, p.full_name])) : {};
  return `<div class="row"><a href="#/${P()}/orders" class="back">‹ Orders</a></div>
  <div class="row"><h1>${esc(o.po_no)}</h1>${chip(PO_STATUS[o.status], statusTone(o.status))}</div>
  <p class="lede">${esc(o.supplier || '')} · from <a href="#/${P()}/pr/${o.pr_id}">${esc(o.pr_no)}</a>${o.event_id ? ` · <a href="#/c/event/${o.event_id}">${esc(o.event_title)}</a>` : ''} · bought by ${esc(o.buyer_name || '')}</p>
  <form class="card" data-form="${canRecv ? 'receive' : 'none'}" data-id="${id}"><h2>${canRecv ? 'Receive' : 'Items'}</h2>
   ${canRecv ? `<p class="small mut">Weigh or count what actually arrived. Only what you enter goes into the ${STORE()}.${o.buyer === S.user.id ? ' <b class="warn-t">You are the buyer on this order — it will be flagged if you receive it yourself.</b>' : ''}</p>` : ''}
   <div class="tw"><table><thead><tr><th>Item</th><th class="n">Ordered</th><th class="n">Received so far</th>${canRecv ? '<th class="n">Received now</th><th class="n">Actual unit price ₱</th>' : '<th class="n">Unit price</th>'}</tr></thead><tbody>
   ${shopRows(lines, l => l.item_id, l => l.ordered, 5, l => { const left = Math.max(num(l.ordered) - num(l.received), 0); return `<tr><td>${esc(l.name)}</td><td class="n">${fq(l.ordered)} ${esc(l.stock_unit)}${packSplit(l.item_id, l.ordered) ? `<div class="small mut">${esc(packSplit(l.item_id, l.ordered))}</div>` : ''}</td><td class="n ${num(l.received) < num(l.ordered) && o.status !== 'open' ? 'warn-t' : ''}">${fq(l.received)}</td>
     ${canRecv ? `<td class="n"><input name="q_${l.id}" type="number" step="any" min="0" value="${left}" class="qty"></td><td class="n"><input name="c_${l.id}" type="number" step="any" min="0" value="${num(l.unit_cost) || ''}" class="qty" placeholder="price"></td>` : `<td class="n">${peso(l.unit_cost)}</td>`}</tr>`; })}
   </tbody></table></div>
   ${canRecv && o.ws === 'catering' && ((await appCfg()).kitchens || []).length > 1 ? `<label class="mt">Received at<select name="loc">${(CFG.v.kitchens || []).map((k, i) => opt(k.id, k.name, o.event_id ? false : i === 0)).join('')}${o.event_id ? opt('', "The event's kitchen", true) : ''}</select></label>` : ''}
   ${canRecv ? `<div class="grid mt"><label>Official receipt / invoice no.<input name="or_no"></label><label>Note<input name="note" placeholder="e.g. 0.5 kg short, wilted pechay"></label></div><div class="row end"><button class="pri">Receive into store</button></div>` : ''}
  </form>
  ${receipts.length ? `<section class="card"><h2>Receipts</h2><table><tbody>${receipts.map(r => `<tr><td>${esc(fmtT(r.received_at))}<div class="small mut">by ${esc(people[r.received_by] || '')}${r.or_no ? ' · OR ' + esc(r.or_no) : ''}${r.note ? ' · ' + esc(r.note) : ''}</div></td>
     <td>${num(r.short_value) > 0 ? chip('short ' + peso(r.short_value), 'bad') : chip('complete', 'ok')} ${num(r.price_var) ? chip('price ' + (num(r.price_var) > 0 ? '+' : '') + peso(r.price_var), num(r.price_var) > 0 ? 'warn' : 'info') : ''} ${r.same_person ? chip('received by buyer', 'warn') : ''}</td></tr>`).join('')}</tbody></table></section>` : ''}`;
};
FORMS.receive = async (f, el) => {
  const lines = Object.keys(f).filter(k => k.startsWith('q_')).map(k => ({ po_line_id: k.slice(2), qty: num(f[k]), unit_cost: f['c_' + k.slice(2)] === '' ? undefined : num(f['c_' + k.slice(2)]) }));
  if (lines.some(l => l.qty > 0 && !(l.unit_cost > 0))) return toast('Enter the actual unit price for each item received.', true);
  const r = f.loc !== undefined ? await db.rpc('receive_po_at', { p_loc: f.loc || null, p_po: el.dataset.id, p_lines: lines, p_or_no: f.or_no || null, p_note: f.note || null })
    : await db.rpc('receive_po', { p_po: el.dataset.id, p_lines: lines, p_or_no: f.or_no || null, p_note: f.note || null });
  toast(num(r.short_value) > 0 ? `Received — short by ${peso(r.short_value)}` : 'Received into the ' + STORE(), num(r.short_value) > 0);
  await loadMaster(); refresh();
};

/* ================= STOCK & COUNTS ================= */
routes['c/stock'] = async arg => {
  if (arg === 'par') return parView();
  if (arg === 'transfer') return transferView();
  if (arg === 'send') return storeSendView();
  const kits = WS() === 'catering' ? ((await appCfg()).kitchens || []) : [], multi = kits.length > 1;
  const kit = multi && (arg || '').startsWith('k:') ? kits.find(k => k.id === arg.slice(2))?.id || '' : '';
  const [all, counts, byK] = await Promise.all([db.select('stock_on_hand', { eq: { ws: WS() }, order: [['category'], ['name']] }), db.select('stock_counts', { eq: { ws: WS() }, order: [['counted_at', false]], limit: 15 }),
    multi ? db.select('stock_by_kitchen', { order: [['name']] }) : []]);
  const atK = {}; for (const r of byK) (atK[r.item_id] ||= {})[r.loc] = num(r.on_hand);
  const stock = kit ? byK.filter(r => r.loc === kit && Math.abs(num(r.on_hand)) > 0.0005).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)) : all;
  const kName = id => kits.find(k => k.id === id)?.name || 'Main kitchen';
  const val = stock.reduce((s, x) => s + Math.max(num(x.value), 0), 0);
  return `<div class="row"><h1>${WS() === 'restaurant' ? 'Restaurant store' : 'Catering store'}</h1><span class="sp"></span><a class="btn ghost" href="#/${P()}/stock/par">Par levels &amp; restock</a>${multi && canTransfer() ? `<a class="btn" href="#/c/stock/transfer">Transfer between kitchens</a>` : ''}${canStoreSend() ? `<a class="btn" href="#/${P()}/stock/send">${WS() === 'restaurant' ? 'Send to catering' : 'Send to restaurant'}</a>` : ''}${can(WS(), 'storekeeper', 'manager', 'chef') ? `<button class="pri" data-act="startCount"${kit ? ` data-loc="${esc(kit)}"` : ''}>${kit ? 'Count ' + esc(kName(kit)) : 'Start a count'}</button>` : ''}</div>
   ${multi ? `<div class="seg"><a href="#/c/stock" class="${kit ? '' : 'on'}">Both kitchens</a>${kits.map(k => `<a href="#/c/stock/k:${esc(k.id)}" class="${kit === k.id ? 'on' : ''}">${esc(k.name)}</a>`).join('')}</div>` : ''}
   <div class="kpis"><div class="kpi"><span>Items in stock</span><b>${stock.filter(s => num(s.on_hand) > 0).length}</b></div><div class="kpi"><span>Stock value (last prices)</span><b>${peso(val)}</b></div></div>
   <input class="search" placeholder="Search…" data-filter="#stockTable tbody tr">
   ${stock.length ? `<div class="card tw"><table id="stockTable"><thead><tr><th>Item</th>${multi && !kit ? kits.map(k => `<th class="n">${esc(k.name)}</th>`).join('') : ''}<th class="n">${multi && !kit ? 'Total' : 'On hand'}</th><th class="n">Value</th></tr></thead><tbody>
     ${stock.map(s => `<tr><td>${esc(s.name)}<div class="small mut">${esc(s.category)}</div></td>${multi && !kit ? kits.map(k => { const v = atK[s.item_id]?.[k.id] || 0; return `<td class="n ${v < 0 ? 'bad-t' : v ? '' : 'mut'}">${v ? fq(v) : '—'}</td>`; }).join('') : ''}<td class="n ${num(s.on_hand) < 0 ? 'bad-t' : ''}">${fq(s.on_hand)} ${esc(s.stock_unit)}</td><td class="n">${peso(s.value)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">The ${STORE()} is empty. Receive an order or do an opening count.</div>`}
   ${counts.length ? `<h2>Counts</h2><div class="list">${counts.map(c => `<a class="li" href="#/${P()}/count/${c.id}"><div class="li-main"><b>${esc(fmtT(c.counted_at))}${multi ? ' · ' + esc(kName(c.loc)) : ''}</b><span class="mut small">${c.status === 'posted' ? `missing ${peso(Math.abs(num(c.loss_value)))} · excess ${peso(c.gain_value)}` : 'not posted yet'}</span></div>${chip(c.status === 'posted' ? 'Posted' : 'Open', c.status === 'posted' ? (num(c.loss_value) < -1 ? 'bad' : 'ok') : 'warn')}</a>`).join('')}</div>` : ''}`;
};

// ---- Ingredient transfers between the restaurant store and the catering store ----
const canStoreSend = () => isAdmin() || ['restaurant', 'catering'].some(w => can(w, 'storekeeper', 'purchaser', 'chef', 'head_chef', 'manager'));
async function storeSendView() {
  const src = WS(), dst = src === 'restaurant' ? 'catering' : 'restaurant', DST = dst === 'catering' ? 'Catering' : 'Restaurant';
  const kits = (await appCfg()).kitchens || [], multi = kits.length > 1;
  let hist; try { hist = await db.rpc('store_transfers', { p_limit: 15 }); } catch (e) { if (/store_transfers|function/i.test(e.message)) return '<div class="card">Store transfers need the latest database update (SQL 59).</div>'; throw e; }
  const fromK = src === 'catering' && multi ? (S.stFrom && kits.some(k => k.id === S.stFrom) ? S.stFrom : kits[0].id) : '';
  const rows = fromK ? (await db.select('stock_by_kitchen', { order: [['category'], ['name']] })).filter(r => r.loc === fromK)
    : await db.select('stock_on_hand', { eq: { ws: src }, order: [['category'], ['name']] });
  const here = rows.filter(r => num(r.on_hand) > 0.0005), cats = [...new Set(here.map(r => r.category))];
  const wsName = w => w === 'catering' ? 'Catering' : 'Restaurant';
  return `<div class="row"><a href="#/${P()}/stock" class="back">‹ Stock</a></div><h1>Send to ${DST.toLowerCase()}</h1>
   <p class="lede">Ingredients leaving the ${src} store for the ${dst} store. This store's stock goes down and the other's goes up by the same amount, at cost, so each side's food cost stays right.</p>
   ${canStoreSend() ? `<form class="card" data-form="storeSend"><input type="hidden" name="from" value="${src}">
     <div class="grid">${src === 'catering' && multi ? `<label>From kitchen<select name="from_loc" data-stfrom>${kits.map(k => opt(k.id, k.name, k.id === fromK)).join('')}</select></label>` : ''}
       ${dst === 'catering' && multi ? `<label>Into catering kitchen<select name="to_loc">${kits.map(k => opt(k.id, k.name)).join('')}</select></label>` : ''}</div>
     <input class="search mt" placeholder="Find item…" data-filter=".tr-row">
     ${here.length ? cats.map(c => `<h3>${esc(c)}</h3>${here.filter(r => r.category === c).map(r => `<div class="tr-row mline"><span>${esc(r.name)}<small class="mut"> · ${fq(r.on_hand)} ${esc(r.stock_unit)} here</small></span><span class="sp"></span><input name="q_${r.item_id}" type="number" step="any" min="0" class="qty"> <span class="unit">${esc(r.stock_unit)}</span></div>`).join('')}`).join('')
       : `<p class="mut">The ${src} store has nothing in stock to send. Receive or count stock first.</p>`}
     <div class="grid mt"><label>Received by<input name="received_by" placeholder="Who took it at the ${dst}"></label><label>Note<input name="note" placeholder="e.g. short on pork for Sunday buffet"></label></div>
     <div class="row end sticky"><button class="pri">Send to ${DST.toLowerCase()}</button></div></form>` : ''}
   <h2>Recent transfers between stores</h2>
   ${hist.length ? `<div class="list">${hist.map(t => `<div class="li"><div class="li-main"><b>${wsName(t.from_ws)} → ${wsName(t.to_ws)} · ${t.items} item${t.items > 1 ? 's' : ''}${num(t.value) ? ' · ' + peso(t.value) : ''}</b>
     <span class="mut small">${esc(fmtT(t.at))}${t.who ? ' · by ' + esc(t.who) : ''}${t.note ? ' · ' + esc(String(t.note).split(' · ').slice(1).join(' · ')) : ''}</span>
     <span class="small">${(t.lines || []).map(l => `${esc(l.name)} ${fq(l.qty)} ${esc(l.unit)}`).join(' · ')}</span></div></div>`).join('')}</div>` : '<p class="mut small">No transfers between stores yet.</p>'}`;
}
document.addEventListener('change', e => { if (e.target.matches('[data-stfrom]')) { S.stFrom = e.target.value; refresh(); } });
FORMS.storeSend = async f => {
  const lines = Object.entries(f).filter(([k, v]) => k.startsWith('q_') && num(v) > 0).map(([k, v]) => ({ item_id: k.slice(2), qty: num(v) }));
  if (!lines.length) return toast('Enter how much of at least one item.', true);
  const r = await db.rpc('store_transfer', { p_from: f.from, p_to_loc: f.to_loc || null, p_lines: lines, p_from_loc: f.from_loc || null, p_received_by: f.received_by || null, p_note: f.note || null });
  toast(r.short ? `Sent. More than recorded was sent of: ${r.short}. Count this store soon.` : `${r.items} item${r.items > 1 ? 's' : ''} sent`, !!r.short); refresh();
};
const canTransfer = () => isAdmin() || can('catering', 'storekeeper', 'manager', 'chef', 'head_chef', 'purchaser');
async function transferView() {
  const kits = (await appCfg()).kitchens || [];
  if (kits.length < 2) return '<div class="card">Add a second kitchen in Delivery settings first.</div>';
  const [byK, hist] = await Promise.all([db.select('stock_by_kitchen', { order: [['category'], ['name']] }), db.rpc('kitchen_transfers', { p_limit: 15 })]);
  const kn = id => kits.find(k => k.id === id)?.name || 'Main kitchen';
  const from = S.trFrom && kits.some(k => k.id === S.trFrom) ? S.trFrom : kits[0].id, to = kits.find(k => k.id !== from).id;
  const here = byK.filter(r => r.loc === from && num(r.on_hand) > 0.0005);
  const cats = [...new Set(here.map(r => r.category))];
  return `<div class="row"><a href="#/c/stock" class="back">‹ Stock</a></div><h1>Transfer between kitchens</h1>
   <p class="lede">Moving ingredients from one kitchen to the other. Each kitchen's stock goes down and up by the same amount; the catering total stays the same.</p>
   ${canTransfer() ? `<form class="card" data-form="transfer">
     <div class="grid"><label>From<select name="from" data-trfrom>${kits.map(k => opt(k.id, k.name, k.id === from)).join('')}</select></label>
       <label>To<select name="to">${kits.filter(k => k.id !== from).map(k => opt(k.id, k.name, k.id === to)).join('')}</select></label></div>
     <input class="search mt" placeholder="Find item…" data-filter=".tr-row">
     ${here.length ? cats.map(c => `<h3>${esc(c)}</h3>${here.filter(r => r.category === c).map(r => `<div class="tr-row mline"><span>${esc(r.name)}<small class="mut"> · ${fq(r.on_hand)} ${esc(r.stock_unit)} here</small></span><span class="sp"></span><input name="q_${r.item_id}" type="number" step="any" min="0" max="${num(r.on_hand)}" class="qty"> <span class="unit">${esc(r.stock_unit)}</span></div>`).join('')}`).join('')
       : `<p class="mut">${esc(kn(from))} has nothing in stock to send.</p>`}
     <div class="grid mt"><label>Received by<input name="received_by" placeholder="Who took it at the other kitchen"></label><label>Note<input name="note" placeholder="e.g. for Santos buffet"></label></div>
     <div class="row end sticky"><button class="pri">Transfer</button></div></form>` : ''}
   <h2>Recent transfers</h2>
   ${hist.length ? `<div class="list">${hist.map(t => `<div class="li"><div class="li-main"><b>${esc(kn(t.from_loc))} → ${esc(kn(t.to_loc))} · ${t.items} item${t.items > 1 ? 's' : ''}${num(t.value) ? ' · ' + peso(t.value) : ''}</b>
     <span class="mut small">${esc(fmtT(t.at))}${t.who ? ' · by ' + esc(t.who) : ''}${(t.note || '').includes('received by') ? ' · ' + esc(t.note.split(' · ').filter(x => x.startsWith('received by')).join('')) : ''}</span>
     <span class="small">${(t.lines || []).map(l => `${esc(l.name)} ${fq(l.qty)} ${esc(l.unit)}`).join(' · ')}</span></div></div>`).join('')}</div>` : '<p class="mut small">No transfers yet.</p>'}`;
}
document.addEventListener('change', e => { if (e.target.matches('[data-trfrom]')) { S.trFrom = e.target.value; refresh(); } });
FORMS.transfer = async f => {
  const lines = Object.entries(f).filter(([k, v]) => k.startsWith('q_') && num(v) > 0).map(([k, v]) => ({ item_id: k.slice(2), qty: num(v) }));
  if (!lines.length) return toast('Enter how much of at least one item.', true);
  const r = await db.rpc('kitchen_transfer', { p_from: f.from, p_to: f.to, p_lines: lines, p_received_by: f.received_by || null, p_note: f.note || null });
  toast(r.short ? `Transferred. More than recorded was sent of: ${r.short}. Count that kitchen soon.` : `${r.items} item${r.items > 1 ? 's' : ''} transferred`, !!r.short); refresh();
};
ACT.startCount = async el => {
  let loc = el.dataset.loc || null;
  if (!loc && WS() === 'catering') { const kits = (await appCfg()).kitchens || []; if (kits.length > 1) return toast('Open one kitchen first (the tabs above), then count it.', true); }
  const c = (await db.insert('stock_counts', { ws: WS(), counted_by: S.user.id, ...(loc ? { loc } : {}) }))[0]; go(`#/${P()}/count/${c.id}`);
};
routes['c/count'] = async id => {
  if (!id) { location.hash = '#/' + P() + '/stock'; return ''; }
  const [c] = await db.select('stock_counts', { eq: { id } }); if (!c) return '<div class="card">Count not found.</div>';
  const lines = await db.select('stock_count_lines', { eq: { count_id: id } }); const got = Object.fromEntries(lines.map(l => [l.item_id, l]));
  if (c.status === 'posted') {
    const diff = lines.map(l => ({ ...l, d: num(l.counted) - num(l.expected) })).filter(l => Math.abs(l.d) > 0.0005).sort((a, b) => a.d * num(S.itemsById[a.item_id]?.last_cost) - b.d * num(S.itemsById[b.item_id]?.last_cost));
    return `<div class="row"><a href="#/${P()}/stock" class="back">‹ Stock</a></div><h1>Count · ${esc(fmtT(c.counted_at))}</h1>
     <div class="kpis"><div class="kpi bad"><span>Missing</span><b>${peso(Math.abs(num(c.loss_value)))}</b></div><div class="kpi"><span>Excess</span><b>${peso(c.gain_value)}</b></div><div class="kpi"><span>Items counted</span><b>${lines.length}</b></div></div>
     ${diff.length ? `<div class="card tw"><table><thead><tr><th>Item</th><th class="n">Expected</th><th class="n">Counted</th><th class="n">Difference</th></tr></thead><tbody>${diff.map(l => `<tr><td>${esc(itemName(l.item_id))}</td><td class="n">${fq(l.expected)}</td><td class="n">${fq(l.counted)}</td><td class="n ${l.d < 0 ? 'bad-t' : 'ok-t'}">${l.d > 0 ? '+' : ''}${fq(l.d)} ${esc(itemUnit(l.item_id))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="alert ok">Everything matched.</div>'}
     <p class="small mut">Missing stock left the store without an issue or waste record. Recount big differences and ask who had access.</p>`;
  }
  const nf = c.scope === 'nonfood', NF = new Set(NONFOOD_CATS), its = S.items.filter(i => !nf || NF.has(i.category));
  const cats = [...new Set(its.map(i => i.category))], kc = c.loc ? ((await appCfg()).kitchens || []).find(k => k.id === c.loc) : null;
  return `<div class="row"><a href="#/${P()}/${nf ? 'supplies' : 'stock'}" class="back">‹ ${nf ? 'Supplies' : 'Stock'}</a></div><h1>${nf ? 'Count non-food supplies' : 'Count ' + (kc ? esc(kc.name) : 'the ' + STORE())}</h1>
   <p class="lede">Count what is physically on the shelves, chiller and freezer. Expected quantities are hidden so nobody copies them. Leave items you didn't count blank.</p>
   <form class="card" data-form="saveCount" data-id="${id}"><label>Witness<input name="witness" value="${esc(c.witness || '')}" placeholder="Second person present"></label>
   <input class="search mt" placeholder="Find item…" data-filter=".count-row">
   ${cats.map(cat => `<h3>${esc(cat)}</h3>${its.filter(i => i.category === cat).map(i => `<div class="count-row mline"><span>${esc(i.name)}</span><span class="sp"></span><input name="n_${i.id}" type="number" step="any" min="0" class="qty" value="${got[i.id] ? num(got[i.id].counted) : ''}"> <span class="unit">${esc(i.stock_unit)}</span></div>`).join('')}`).join('')}
   <div class="row end sticky"><button class="ghost">Save</button><button type="button" class="pri" data-act="postCount" data-id="${id}">Post count</button></div></form>`;
};
async function saveCount(f, id) {
  const rows = Object.entries(f).filter(([k, v]) => k.startsWith('n_') && v !== '').map(([k, v]) => ({ count_id: id, item_id: k.slice(2), counted: num(v) }));
  if (rows.length) await db.upsert('stock_count_lines', rows, 'count_id,item_id');
  if (f.witness) await db.update('stock_counts', { witness: f.witness }, { id });
  return rows.length;
}
FORMS.saveCount = async (f, el) => { const n = await saveCount(f, el.dataset.id); toast(`${n} items saved`); };
ACT.postCount = async el => {
  const f = formData(el.closest('form')); const n = await saveCount(f, el.dataset.id);
  if (!n) return toast('Enter at least one counted quantity.', true);
  if (!confirm(`Post the count of ${n} items? Differences become stock adjustments and can't be undone.`)) return;
  const r = await db.rpc('post_count', { p_count: el.dataset.id }); toast(`Posted · missing ${peso(Math.abs(num(r.loss_value)))}`, num(r.loss_value) < -1); refresh();
};

/* ================= RECIPES ================= */
// Dishes grouped the way a menu reads: by course, Main split by meat, A–Z inside each group
const MAIN_ORDER = ['Chicken', 'Pork', 'Beef', 'Seafood', 'Vegetables'];
function dishGroups(list) {
  const key = d => d.course === 'Main' ? `Main · ${d.category}` : d.course;
  const rank = d => { const c = COURSES.indexOf(d.course); const m = d.course === 'Main' ? (MAIN_ORDER.indexOf(d.category) + 1 || 9) : 0; return (c < 0 ? 99 : c) * 10 + m; };
  const g = new Map();
  [...list].sort((a, b) => rank(a) - rank(b) || (a.course === 'Main' ? a.category.localeCompare(b.category) : 0) || a.name.localeCompare(b.name)).forEach(d => { const k = key(d); g.has(k) || g.set(k, []); g.get(k).push(d); });
  return [...g];
}
/* ================= Recipes → Clean-up: duplicates, unused and archived dishes and ingredients ================= */
// Spelling key that treats common variants as the same: Kalamansi/Calamansi, Lechon/Litson, double letters, plurals
const looseKey = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\b(the|and|at|sa|na|ng|with|w)\b/g, ' ').replace(/k/g, 'c').replace(/ph/g, 'f').replace(/z/g, 's').replace(/(.)\1+/g, '$1')
  .split(/\s+/).filter(Boolean).map(w => w.length > 3 ? w.replace(/(es|s)$/, '') : w);
function likelyPairs(list, name) {   // pairs of rows whose names are the same, or one is the other plus extra words
  const keys = list.map(x => ({ x, w: looseKey(name(x)) })).filter(k => k.w.length), out = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i], b = keys[j], A = new Set(a.w), B = new Set(b.w), common = [...A].filter(w => B.has(w)).length;
    const same = a.w.join(' ') === b.w.join(' '), sub = common >= 2 && common === Math.min(A.size, B.size), close = common / Math.max(A.size, B.size) >= .75 && common >= 2;
    if (same || sub || close) out.push([a.x, b.x, same]);
  }
  return out.sort((p, q) => (q[2] - p[2]) || name(p[0]).localeCompare(name(q[0])));
}
// Pairs → groups: Beef Broccoli / Beef with Brocolli / Beef with Broccoli are one card, not three
function likelyGroups(list, name, skip) {
  const par = new Map(list.map(x => [x.id, x.id])), find = a => par.get(a) === a ? a : (par.set(a, find(par.get(a))), par.get(a));
  likelyPairs(list, name).filter(([a, b]) => !skip.has([a.id, b.id].sort().join('|'))).forEach(([a, b]) => par.set(find(a.id), find(b.id)));
  const g = new Map(); list.forEach(x => { const r = find(x.id); g.has(r) || g.set(r, []); g.get(r).push(x); });
  return [...g.values()].filter(x => x.length > 1);
}
const CLEAN_SKIP = () => { try { return JSON.parse(localStorage.getItem('rom-clean-skip') || '[]'); } catch (e) { return []; } };
async function cleanupHtml() {
  if (!canEditMenu()) return '<div class="card">Clean-up is for managers and chefs.</div>';
  const [rs, rl, rm, oldItems] = await Promise.all([db.select('recipes', { cols: 'dish_id,status' }), db.select('recipe_lines', { cols: 'dish_id,item_id' }),
    db.select('restaurant_menu', { cols: 'dish_id,on_pos,price' }).catch(() => []), db.select('items', { cols: 'id,name,category,stock_unit', eq: { active: false }, order: [['name']] })]);
  const rec = Object.fromEntries(rs.map(r => [r.dish_id, r])), nLines = {}, uses = {}, pos = Object.fromEntries(rm.map(r => [r.dish_id, r]));
  rl.forEach(l => { nLines[l.dish_id] = (nLines[l.dish_id] || 0) + 1; uses[l.item_id] = (uses[l.item_id] || 0) + 1; });
  const skip = new Set(CLEAN_SKIP()), pk = (a, b) => [a.id, b.id].sort().join('|');
  const live = S.dishes.filter(d => d.active), archived = S.dishes.filter(d => !d.active);
  const where = d => [d.sold_as?.includes('restaurant') && pos[d.id]?.on_pos ? `POS ₱${fq(pos[d.id].price ?? 0)}` : d.sold_as?.includes('restaurant') ? 'restaurant' : '', cateringDish(d) ? (d.tray_price ? `catering tray ${peso(d.tray_price).replace('.00', '')}` : 'catering') : '',
    `chosen ${d.times_booked}×`, rec[d.id] ? `recipe: ${nLines[d.id] || 0} ingredients${rec[d.id].status === 'verified' ? ' ✓' : ''}` : 'no recipe'].filter(Boolean).join(' · ');
  // the one to keep: most used, has a recipe, a price, on the POS — then the shorter, plainer name
  const dScore = d => d.times_booked * 100 + (nLines[d.id] || 0) * 10 + (rec[d.id]?.status === 'verified' ? 50 : 0) + (pos[d.id] ? 40 : 0) + (d.tray_price ? 20 : 0) - d.name.length / 100;
  const iScore = i => (uses[i.id] || 0) * 10 + (num(i.last_cost) ? 5 : 0) + (/^others?$/i.test(i.category) ? 0 : 2) - i.name.length / 100;
  const dGroups = likelyGroups(live, d => d.name, skip).map(g => g.sort((a, b) => dScore(b) - dScore(a))).sort((a, b) => a[0].name.localeCompare(b[0].name));
  const iGroups = likelyGroups(S.items, i => i.name, skip).map(g => g.sort((a, b) => iScore(b) - iScore(a))).sort((a, b) => a[0].name.localeCompare(b[0].name));
  const gIds = g => g.map(x => x.id).join(','), gNames = g => g.map(x => x.name).join('|');
  const unusedDish = live.filter(d => !d.times_booked && !rec[d.id] && !pos[d.id] && !d.sold_as?.includes('restaurant'));   // restaurant dishes are on the POS menu
  const unusedItem = S.items.filter(i => !uses[i.id]);
  const noPrice = S.items.filter(i => uses[i.id] && !num(i.last_cost)), noCat = S.items.filter(i => /^others?$/i.test(i.category || ''));
  const dishCard = (d, g, i) => `<div class="cu-side${i === 0 ? ' best' : ''}">${i === 0 ? '<em class="cu-best">Suggested</em>' : ''}<a href="#/c/recipe/${d.id}"><b>${esc(d.name)}</b></a><small>${esc(d.category)} · ${esc(d.course)} · ${esc(where(d))}</small>
    <div class="cu-acts"><button type="button" class="${i === 0 ? 'pri' : 'ghost'} sm" data-act="mergeDish" data-into="${d.id}" data-ids="${gIds(g)}" data-names="${esc(gNames(g))}" title="Merge the others into this one">Keep this one</button>
    <button type="button" class="lnk" data-act="cleanSkip" data-k="${esc(g.filter(o => o.id !== d.id).map(o => [d.id, o.id].sort().join('|')).join(','))}" title="This dish is different from the others">Not a duplicate</button><button type="button" class="lnk bad-t" data-act="delDish" data-id="${d.id}" data-name="${esc(d.name)}" title="Delete this dish">Delete</button></div></div>`;
  const itemCard = (it, g, i) => { const odd = g.some(o => normName(o.stock_unit) !== normName(it.stock_unit));
    return `<div class="cu-side${i === 0 ? ' best' : ''}">${i === 0 ? '<em class="cu-best">Suggested</em>' : ''}<b>${esc(it.name)}</b><small>${esc(it.category)} · per ${esc(it.stock_unit)} · ${num(it.last_cost) ? peso(it.last_cost) : 'no price'} · in ${uses[it.id] || 0} recipe${uses[it.id] === 1 ? '' : 's'}</small>
    <div class="cu-acts">${odd ? '<small class="warn-t">Units differ in this group — set them all to the same unit first (✎ on a recipe page)</small>' : `<button type="button" class="${i === 0 ? 'pri' : 'ghost'} sm" data-act="mergeItem" data-into="${it.id}" data-ids="${gIds(g)}" data-names="${esc(gNames(g))}" title="Merge the others into this one">Keep this one</button>`}
    <button type="button" class="lnk" data-act="cleanSkip" data-k="${esc(g.filter(o => o.id !== it.id).map(o => [it.id, o.id].sort().join('|')).join(','))}" title="This ingredient is different from the others">Not a duplicate</button><button type="button" class="lnk bad-t" data-act="delItem" data-id="${it.id}" data-name="${esc(it.name)}" title="Delete this ingredient">Delete</button></div></div>`; };
  const groupBox = (g, card) => `<div class="cu-group"><div class="cu-row">${g.map((x, i) => card(x, g, i)).join('')}</div><button type="button" class="x cu-skip" title="None of these are the same" data-act="cleanSkip" data-k="${esc(g.map((a, i) => g.slice(i + 1).map(b => [a.id, b.id].sort().join('|'))).flat().join(','))}" title="They're different">None are the same</button></div>`;
  const sec = (title, n, help, body, open) => `<details class="card cu"${open ? ' open' : ''}><summary><h2>${title}</h2><span class="chip ${n ? 'warn' : 'ok'}">${n || '✓ none'}</span></summary><p class="small mut">${help}</p>${n ? body : ''}</details>`;
  return `${sec('Possible duplicate dishes', dGroups.length, 'Same dish under two names, often one from the catering tray menu and one from the restaurant menu. <b>Keep this one</b> moves events, POS sales, kitchen counts, the recipe and the menu listing to the dish you keep, and the other name keeps working. If they really are different dishes, tap <b>Not the same</b>. The <b>Suggested</b> one is the most used (events, recipe, POS, tray price).',
      `<div class="cu-list">${dGroups.map(g => groupBox(g, dishCard)).join('')}</div>`, true)}
   ${sec('Possible duplicate ingredients', iGroups.length, 'Two spellings of one ingredient (Kalamansi / Calamansi) split the shopping list and the stock count. Merging moves recipes, stock, requests and orders to the one kept; amounts in the same recipe are added together. Both must use the same unit.',
      `<div class="cu-list">${iGroups.map(g => groupBox(g, itemCard)).join('')}</div>`, true)}
   ${sec('Dishes never used', unusedDish.length, 'Catering dishes never on an event and with no recipe: usually typos or old menu items. (Restaurant dishes are managed from the POS menu.) <b>Delete</b> removes them for good; <b>Archive</b> just hides them.',
      `<div class="list">${unusedDish.map(d => `<div class="li"><div class="li-main"><a href="#/c/recipe/${d.id}"><b>${esc(d.name)}</b></a><span class="mut small">${esc(d.category)} · ${esc(d.course)}</span></div><button type="button" class="ghost sm" data-act="archDish" data-id="${d.id}" data-on="1">Archive</button><button type="button" class="ghost sm danger" data-act="delDish" data-id="${d.id}" data-name="${esc(d.name)}">Delete</button></div>`).join('')}</div>`)}
   ${sec('Ingredients not in any recipe', unusedItem.length, 'Not used by any recipe. Some are fine (bought for the store only). Delete works only if it was never bought or counted; otherwise it is archived instead.',
      `<div class="list">${unusedItem.map(i => `<div class="li"><div class="li-main"><b>${esc(i.name)}</b><span class="mut small">${esc(i.category)} · per ${esc(i.stock_unit)}${num(i.last_cost) ? ' · ' + peso(i.last_cost) : ''}</span></div><button type="button" class="ghost sm danger" data-act="delItem" data-id="${i.id}" data-name="${esc(i.name)}">Delete</button></div>`).join('')}</div>`)}
   ${sec('Ingredients with no price', noPrice.length, 'Used in recipes but priced at ₱0, so recipe costs and purchase estimates come out low. Open a recipe that uses them and type the price in the table.',
      `<div class="cu-tags">${noPrice.map(i => `<span class="chip">${esc(i.name)} · ${esc(i.stock_unit)}</span>`).join('')}</div>`)}
   ${sec('Ingredients with no category', noCat.length, 'Category "Other" puts them at the end of purchase lists instead of with the market or grocery items. Set it with ✎ on any recipe that uses them.',
      `<div class="cu-tags">${noCat.map(i => `<span class="chip">${esc(i.name)}</span>`).join('')}</div>`)}
   ${sec('Archived (off the menu)', archived.length + oldItems.length, 'Dishes and ingredients taken off the menu. Their history stays; restore them if they come back.',
      `<div class="list">${archived.map(d => `<div class="li"><div class="li-main"><b>${esc(d.name)}</b><span class="mut small">dish · ${esc(d.category)}</span></div><button type="button" class="ghost sm" data-act="archDish" data-id="${d.id}" data-on="0">Restore</button></div>`).join('')}
       ${oldItems.map(i => `<div class="li"><div class="li-main"><b>${esc(i.name)}</b><span class="mut small">ingredient · ${esc(i.category)} · ${esc(i.stock_unit)}</span></div><button type="button" class="ghost sm" data-act="restoreItem" data-id="${i.id}">Restore</button></div>`).join('')}</div>`)}`;
}
const canEditMenu = () => canAny('head_chef', 'rnd_chef');
const canSeeCost = () => canAny('head_chef', 'rnd_chef', 'finance');   // ingredient costs, recipe costs, Costing tab
const needsUpdate = err => /merge_dishes|delete_dish|archive_dish|merge_items|delete_item|function/i.test(err.message || '') && /find|exist|schema cache/i.test(err.message || '');
async function cleanRun(fn, args, ok) {
  try { const r = await db.rpc(fn, args); await loadMaster(); toast(ok(r)); refresh(); }
  catch (err) { toast(needsUpdate(err) ? 'Clean-up needs the latest database update — ask the owner to run it.' : err.message, true); }
}
async function mergeGroup(el, fn, what) {
  const ids = el.dataset.ids.split(','), names = el.dataset.names.split('|'), into = el.dataset.into, keep = names[ids.indexOf(into)];
  const others = ids.map((id, i) => [id, names[i]]).filter(([id]) => id !== into);
  if (!confirm(`Keep "${keep}" and merge ${others.map(o => `"${o[1]}"`).join(', ')} into it?\n\n${what(keep)}\n\nThis can't be undone.`)) return;
  let n = 0;
  try { for (const [id] of others) { await db.rpc(fn, { p_from: id, p_into: into }); n++; } toast(`${n} merged into ${keep}`); }
  catch (err) { toast(needsUpdate(err) ? 'Clean-up needs the latest database update — ask the owner to run it.' : (n ? `${n} merged; then: ` : '') + err.message, true); }
  await loadMaster(); refresh();
}
ACT.mergeDish = el => mergeGroup(el, 'merge_dishes', k => `Events, POS sales, kitchen counts, recipes and menu listings move to "${k}". The other names still work when typed.`);
ACT.mergeItem = el => mergeGroup(el, 'merge_items', k => `Recipes, stock, requests and orders move to "${k}"; amounts in the same recipe are added together.`);
ACT.delDish = async el => {
  if (!confirm(`Delete "${el.dataset.name}" for good?`)) return;
  try { await db.rpc('delete_dish', { p_dish: el.dataset.id }); await loadMaster(); toast(`${el.dataset.name} deleted`); current === 'c/recipe' ? go('#/c/recipes') : refresh(); }
  catch (err) {
    if (needsUpdate(err)) return toast('Clean-up needs the latest database update — ask the owner to run it.', true);
    if (/archive it instead/i.test(err.message) && confirm(`"${el.dataset.name}" can't be deleted: it's on the restaurant menu or was used on events, POS sales or kitchen counts.\n\nTake it off the menu (archive) instead? Its history is kept.`)) {
      await db.rpc('archive_dish', { p_dish: el.dataset.id, p_archive: true }); await loadMaster(); toast(`${el.dataset.name} archived`); refresh(); }
    else if (!/archive it instead/i.test(err.message)) toast(err.message, true);
  }
};
ACT.archDish = el => cleanRun('archive_dish', { p_dish: el.dataset.id, p_archive: el.dataset.on === '1' }, () => el.dataset.on === '1' ? 'Archived — off the POS and new menus' : 'Restored');
ACT.delItem = async el => {
  if (!confirm(`Delete "${el.dataset.name}" from the ingredient list?`)) return;
  try { await db.rpc('delete_item', { p_item: el.dataset.id }); await loadMaster(); toast(`${el.dataset.name} deleted`); refresh(); }
  catch (err) {
    if (needsUpdate(err)) return toast('Clean-up needs the latest database update — ask the owner to run it.', true);
    if (/history/i.test(err.message) && confirm(`${err.message}\n\nArchive "${el.dataset.name}" now?`)) { await db.update('items', { active: false }, { id: el.dataset.id }); await loadMaster(); toast('Archived'); refresh(); }
    else if (!/history/i.test(err.message)) toast(err.message, true);
  }
};
ACT.restoreItem = async el => { await db.update('items', { active: true }, { id: el.dataset.id }); await loadMaster(); toast('Restored'); refresh(); };
ACT.cleanSkip = el => { const s = CLEAN_SKIP(); s.push(...el.dataset.k.split(',')); try { localStorage.setItem('rom-clean-skip', JSON.stringify(s)); } catch (e) {} refresh(); };

routes['c/recipes'] = async arg => {
  const tab = arg || 'standard';
  const [rs, rl] = await Promise.all([db.select('recipes', { cols: 'dish_id,status,batch_serves' }), db.select('recipe_lines', { cols: 'dish_id,item_id,qty' })]);
  const recipes = Object.fromEntries(rs.map(r => [r.dish_id, r]));
  const costOf = {}; rl.forEach(l => costOf[l.dish_id] = (costOf[l.dish_id] || 0) + num(l.qty) * num(S.itemsById[l.item_id]?.last_cost));
  const costTag = d => { const r = recipes[d.id]; if (!r || !costOf[d.id] || !canSeeCost()) return ''; const c = costOf[d.id], pct = d.tray_price && num(r.batch_serves) > 1 ? Math.round(c / num(d.tray_price) * 100) : null;
    return ` · cost ${peso(c)}${pct !== null ? ` · <span class="${pct > 45 ? 'bad-t' : pct > 35 ? 'warn-t' : 'ok-t'}">${pct}%</span>` : ''}`; };
  // Three tabs: Dishes (with a Show filter), Costing, Clean-up. Old links (#/c/recipes/draft etc.) still open the right filter.
  const tabs = [['standard', 'Dishes'], ...(canSeeCost() ? [['costing', 'Costing']] : []), ...(canEditMenu() ? [['cleanup', 'Clean-up']] : [])];
  const filters = [['standard', 'Standard list'], ['draft', 'Draft'], ['verified', 'Verified'], ['none', 'No recipe'], ['all', 'All dishes']];
  const isDish = !['costing', 'cleanup'].includes(tab);
  const list = S.dishes.filter(d => d.active).filter(d => tab === 'all' || (tab === 'standard' ? d.standard : tab === 'none' ? !recipes[d.id] && d.standard : recipes[d.id]?.status === tab));
  return `<h1>Dishes & recipes</h1><p class="lede">A dish's recipe lists what to buy for one batch and how many buffet guests it feeds. House rule: 1 to 1.2 kg raw protein feeds 10 guests, per dish, for the full headcount. Only <b>verified</b> recipes are used for purchase requests.</p>
   <div class="seg">${tabs.map(([k, l]) => `<a href="#/c/recipes/${k}" class="${(k === 'standard' ? isDish : tab === k) ? 'on' : ''}">${l}</a>`).join('')}</div>
   ${isDish && canEditMenu() ? `<details class="card newprep"><summary><b>New prep recipe</b> <span class="small mut">a sauce, base, stock or marinade used inside other dishes</span></summary>
     <form data-form="newPrep" class="grid mt"><label>Name<input name="name" required placeholder="e.g. Kare-Kare Sauce"></label>
      <label>Measured in<select name="unit"><option value="kg">kg</option><option value="L">L</option><option value="pc">pc</option></select></label>
      <label>One batch makes<input name="makes" type="number" step="any" min="0" placeholder="e.g. 5"></label>
      <div class="row end"><button class="pri">Create</button></div></form></details>` : ''}
   ${tab === 'cleanup' ? await cleanupHtml() : tab === 'costing' ? costSheetCard() + (await tierCardHtml()) + costingTab(recipes, rl) : `<div class="seg rfil"><span class="mut small">Show</span>${filters.map(([k, l]) => `<a href="#/c/recipes/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div><input class="search" placeholder="Search dishes…" data-filter=".dgroup .li">
   ${(g => g.length > 2 ? `<div class="jump">${g.map(([head], i) => `<button type="button" data-jump="g${i}">${esc(head.replace('Main · ', ''))}</button>`).join('')}</div>` : '')(dishGroups(list))}
   ${dishGroups(list).map(([head, ds], i) => `<section class="dgroup" data-group id="g${i}"><h3>${esc(head)} <span class="cnt">${ds.length}</span></h3><div class="list">${ds.map(d => `<a class="li" href="#/c/recipe/${d.id}"><div class="li-main"><b>${esc(d.name)}</b><span class="mut small">chosen ${d.times_booked}×${d.tray_price ? ' · tray ' + peso(d.tray_price) : ''}${costTag(d)}</span></div>${recipes[d.id] ? chip(recipes[d.id].status === 'verified' ? 'Verified' : 'Draft', recipes[d.id].status === 'verified' ? 'ok' : 'warn') : chip('No recipe', 'mut')}</a>`).join('')}</div></section>`).join('') || '<div class="empty">None.</div>'}`}`;
};
// Recipe order, the way recipes are written: main item (protein, or the pasta/noodles/rice the dish is built on),
// then supporting ingredients, then sauces, seasonings and oil — salt and pepper last
const RECIPE_HEADS = ['Main', 'Supporting ingredients', 'Sauces, seasonings & others'];
const SUPPORT_PANTRY = /tomato sauce|coconut milk|liver spread|pineapple|peanut butter|mayonnaise|gulaman|anchov|peanuts|condensed|evaporated/i;
function recipeRank(itemId) {
  const it = S.itemsById[itemId] || {}, c = it.category || '', n = it.name || '';
  if (['Poultry', 'Beef', 'Pork', 'Seafood', 'Processed meat', 'Beverages'].includes(c) || c === 'Rice & grains' || /pasta|spaghetti|penne|lasagna|noodles|bihon|sotanghon/i.test(n)) return 0;
  if (['Condiments & spices', 'Oil & fats'].includes(c) || (c === 'Pantry' && !SUPPORT_PANTRY.test(n))) return 2;
  return 1;
}
const isToTaste = itemId => /^(salt|black pepper|whole peppercorns)/i.test(S.itemsById[itemId]?.name || '') ? 1 : 0;
// Recipe cost line: total, per guest, share of tray price (with a warning colour when the margin is thin)
function recipeTotalText(cost, tray, serves) {
  const pct = tray > HOUSE.trayCost ? Math.round(cost / (tray - HOUSE.trayCost) * 100) : null;   // food part of the tray price
  return `Ingredient cost per batch <b>${peso(cost)}</b> · ${peso(cost / (serves || 1))} per guest${pct !== null ? ` · <span class="${fcTone(pct)}">${pct}% of the tray price</span>` : ''}`;
}
// Live recompute while quantities are typed; each change is saved on its own
document.addEventListener('input', e => {
  const m = /^q_(.+)$/.exec(e.target.name || ''); if (!m || !e.target.closest('form[data-form="saveRecipe"]')) return;
  const cell = document.querySelector(`[data-linecost="${m[1]}"]`); if (!cell) return;
  const price = num(cell.dataset.price); if (price) cell.textContent = peso(num(e.target.value) * price);
  let total = 0; document.querySelectorAll('[data-linecost]').forEach(c => { const q = document.querySelector(`[name="q_${c.dataset.linecost}"]`); total += num(q?.value) * num(c.dataset.price); });
  const t = $('#recipeTotal'); if (t) t.innerHTML = recipeTotalText(total, num(t.dataset.tray), num(t.dataset.serves));
});
document.addEventListener('change', async e => {
  const m = /^q_(.+)$/.exec(e.target.name || ''); const form = e.target.closest('form[data-form="saveRecipe"]'); if (!m || !form) return;
  if (num(e.target.value) < 0) return toast('Quantity cannot be negative (use ✕ to remove an ingredient).', true);
  try { await db.update('recipe_lines', { qty: num(e.target.value) }, { dish_id: form.dataset.id, item_id: m[1] }); toast(num(e.target.value) ? 'Saved' : 'Saved — quantity still to fill in'); } catch (err) { toast(qtyErr(err), true); }
});
routes['c/recipe'] = async id => {
  const d = S.dishById[id]; if (!d) return '<div class="card">Dish not found.</div>';
  const [[r], lines] = await Promise.all([db.select('recipes', { eq: { dish_id: id } }), db.select('recipe_lines', { eq: { dish_id: id } })]);
  const edit = canAny('head_chef', 'rnd_chef'), sc = edit || canSeeCost();   // sc: may see ingredient prices and costs
  const cost = lines.reduce((s, l) => s + num(l.qty) * num(S.itemsById[l.item_id]?.last_cost), 0);
  // No meat, pasta or rice (desserts, soups, salads)? The ingredient named in the dish is the main one — Buko Pandan → buko
  const words = d.name.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3);
  const named = itemId => { const n = (S.itemsById[itemId]?.name || '').toLowerCase(); return words.some(w => n.includes(w)); };
  const noMain = !lines.some(l => recipeRank(l.item_id) === 0);
  const rank0 = recipeRank; const recipeRankD = itemId => noMain && named(itemId) ? 0 : rank0(itemId);
  lines.sort((a, b) => recipeRankD(a.item_id) - recipeRankD(b.item_id) || (isToTaste(a.item_id) - isToTaste(b.item_id)) || num(b.qty) - num(a.qty) || itemName(a.item_id).localeCompare(itemName(b.item_id)));
  let lastG = -1; const head = itemId => { const g = recipeRankD(itemId); if (g === lastG) return ''; lastG = g; return `<tr class="grp"><td colspan="5">${g === 1 && !lines.some(l => recipeRankD(l.item_id) === 0) ? 'Ingredients' : RECIPE_HEADS[g]}</td></tr>`; };
  const batchSel = (cur) => `<input type="number" step="any" min="0.1" name="serves" class="qty" data-recipeserves="${id}" value="${cur}" aria-label="Guests one batch feeds" title="Buffet guests one batch feeds. 10 = one large tray, 1 = one guest (rice, drinks, fruit)"> <span class="small mut">guests <span title="House rule: 1 to 1.2 kg raw protein feeds 10 guests">(1 tray = 10)</span></span>`;
  const serves = r ? num(r.batch_serves) : 10, trayP = d.tray_price && serves > 1 ? num(d.tray_price) : 0;
  const DISH_CATS = [...new Set(['Chicken', 'Pork', 'Beef', 'Seafood', 'Vegetables', 'Pasta & noodles', 'Salads', 'Soup', 'Rice', 'Desserts', 'Drinks', ...Object.values(S.dishById).map(x => x.category)])];
  return `<div class="row"><a href="#/c/recipes" class="back">‹ Dishes</a></div>
  <div class="row"><h1>${esc(d.name)}</h1>${r ? chip(r.status === 'verified' ? 'Verified' : 'Draft', r.status === 'verified' ? 'ok' : 'warn') : chip('No recipe yet', 'mut')}${d.active ? '' : ' ' + chip('Archived', 'bad')}<span class="sp"></span>${canEditDish() ? `<button type="button" class="ghost" data-act="toggleDishEdit">✎ Edit dish</button>` : ''}</div>
  <p class="lede">${esc(d.category)} · ${esc(d.course)}${d.tier ? ` · ${TIER_LBL[d.tier]}` : ''} · chosen ${d.times_booked}× ${d.tray_price ? '· tray price ' + peso(d.tray_price) : ''}</p>
  ${canEditDish() ? `<form class="card" data-form="editDish" data-id="${id}" id="dishEdit" hidden><h2>Dish details</h2><div class="grid">
    <label>Dish name<input name="name" value="${esc(d.name)}" required data-cap></label>
    <label>Category<input name="category" list="dl-dishcats" value="${esc(d.category)}" required></label>
    <label>Course on the event sheet<select name="course">${COURSES.map(c => opt(c, c, c === d.course)).join('')}</select></label>
    <label>Tray price ₱<input name="tray_price" type="number" step="any" min="0" value="${d.tray_price ?? ''}" placeholder="not sold by the tray"></label>
    ${'tier' in d ? `<label>Package menu<select name="tier">${opt('', '— not on a package menu', !d.tier)}${opt('standard', 'Standard selection', d.tier === 'standard')}${opt('premium', 'Premium selection', d.tier === 'premium')}${opt('both', 'Both selections', d.tier === 'both')}</select></label>` : ''}</div>
    <datalist id="dl-dishcats">${DISH_CATS.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <p class="small mut">The new name shows everywhere this dish is used: event menus, the POS, Kitchen stocks and purchase requests.</p>
    <div class="row end">${canEditMenu() ? `<button type="button" class="ghost danger" data-act="archDish" data-id="${id}" data-on="${d.active ? 1 : 0}" title="${d.active ? 'Hide from the POS and new event menus; history is kept' : ''}">${d.active ? 'Take off the menu' : 'Put back on the menu'}</button><button type="button" class="ghost danger" data-act="delDish" data-id="${id}" data-name="${esc(d.name)}">Delete dish</button><span class="sp"></span>` : ''}<button type="button" class="ghost" data-act="toggleDishEdit">Cancel</button><button class="pri">Save dish</button></div></form>` : ''}
  ${!edit && !r ? '<div class="card">No recipe yet. The head chef or R&D chef can add it.</div>' : `
  <form class="card" data-form="${edit ? 'saveRecipe' : 'none'}" data-id="${id}">
   ${prepItemOf(id) ? `<div class="row rhead"><h2>One batch makes</h2>${edit ? `<input type="number" step="any" min="0" class="qty" data-prepmakes="${id}" value="${serves}">` : `<b>${fq(serves)}</b>`} <b>${esc(S.itemsById[prepItemOf(id)]?.stock_unit || '')}</b> <span class="small mut">prep recipe: other dishes use ${esc(d.name)} as an ingredient</span></div>`
   : `<div class="row rhead"><h2>One batch feeds</h2>${edit ? batchSel(serves) : `<b>${serves === 1 ? 'one guest' : serves === 10 ? 'one tray (10 guests)' : `one batch (${fq(serves)} guests)`}</b>`}</div>
   ${'orders_per_batch' in (r || { orders_per_batch: null }) ? `<div class="row rhead small"><span>Restaurant orders one batch makes</span>${edit ? `<input type="number" step="any" min="0" class="qty" data-ordersbatch="${id}" value="${r?.orders_per_batch ?? ''}" placeholder="e.g. 11">` : `<b>${r?.orders_per_batch ? fq(r.orders_per_batch) : '—'}</b>`}<span class="mut">used for the commissary order${r && !r.orders_per_batch ? `; until set, ${fq(Math.round(serves * HOUSE.servingsPerTray / HOUSE.pax * 10) / 10)} orders (a third of a tray each)` : ''}</span></div>` : ''}`}
   ${lines.length ? `<div class="tw"><table class="rtable"><thead><tr><th>Ingredient</th><th class="n">Qty</th>${sc ? '<th class="n">Price per unit</th><th class="n">Cost</th>' : ''}${edit ? '<th></th>' : ''}</tr></thead><tbody>
   ${lines.map(l => { const it = S.itemsById[l.item_id] || {}, u = esc(itemUnit(l.item_id)); return `${head(l.item_id)}<tr><td>${esc(itemName(l.item_id))}</td>
     <td class="n nowrap">${edit ? `<input name="q_${l.item_id}" type="number" step="any" min="0" value="${num(l.qty) || ''}" placeholder="qty?" class="qty${num(l.qty) ? '' : ' need'}">` : num(l.qty) ? fq(l.qty) : '<span class="warn-t small">qty?</span>'} ${u}${l.cooked ? ` <span class="chip warn" title="Cooked weight: purchasing buys ${it.cooked_yield ? fq(num(l.qty) / num(it.cooked_yield)) + ' ' + u + ' raw' : 'raw by the cooked yield'}">cooked</span>` : ''}${l.as_written ? `<div class="small mut">${esc(l.as_written)}</div>` : ''}</td>
     ${sc ? `<td class="n nowrap">${edit ? `₱<input name="p_${l.item_id}" type="number" step="any" min="0" value="${num(it.last_cost) || ''}" placeholder="—" class="qty price" title="Price per ${u}: changes it for every recipe using ${esc(it.name || '')}"> /${u}` : num(it.last_cost) ? `${peso(it.last_cost)} /${u}` : '<span class="mut small">no price</span>'}</td>
     <td class="n" data-linecost="${l.item_id}" data-price="${num(it.last_cost)}" data-qty="${num(l.qty)}">${num(it.last_cost) && num(l.qty) ? peso(num(l.qty) * num(it.last_cost)) : '<span class="mut small">—</span>'}</td>` : ''}${edit ? `<td class="nowrap"><button type="button" class="x" title="Rename, change unit, or replace" data-act="editIng" data-item="${l.item_id}">✎</button><button type="button" class="x" title="Remove" data-act="rmIng" data-dish="${id}" data-item="${l.item_id}">✕</button></td>` : ''}</tr>
   ${edit ? `<tr class="ing-edit" id="ie_${l.item_id}" hidden><td colspan="5"><div class="grid">
     <label>Ingredient name<input name="e_name_${l.item_id}" value="${esc(it.name || '')}" data-cap></label>
     <label>Unit used in recipes<input name="e_unit_${l.item_id}" list="dl-units" value="${esc(it.stock_unit || '')}"></label>
     <label>Price per unit ₱<input name="e_cost_${l.item_id}" type="number" step="any" min="0" value="${num(it.last_cost) || ''}"></label>
     <label>Or replace with another ingredient (this recipe only)<input name="e_swap_${l.item_id}" list="dl-items" placeholder="leave empty to keep ${esc(it.name || '')}" autocomplete="off"></label>
     ${'unit_g' in it ? `<label>Weight of one piece (g)<input name="e_ug_${l.item_id}" type="number" step="any" min="0" value="${it.unit_g ?? ''}" placeholder="e.g. 1200 for a whole chicken"></label>
     <label>Grams in 1 cup (240 ml)<input name="e_gc_${l.item_id}" type="number" step="any" min="0" value="${it.g_per_ml ? Math.round(num(it.g_per_ml) * 240) : ''}" placeholder="${prGuess(PR_DENS, it.name) ? 'about ' + Math.round(prGuess(PR_DENS, it.name) * 240) : 'weigh one cup'}"></label>
     <label>Cooked yield %<input name="e_cy_${l.item_id}" type="number" step="any" min="5" max="100" value="${it.cooked_yield ? Math.round(num(it.cooked_yield) * 100) : ''}" placeholder="cooked ÷ raw weight"> <span class="small mut">${it.cooked_yield && it.yield_estimate !== false ? 'estimate: weigh raw and cooked once and enter it' : ''}</span></label>` : ''}</div>
     <p class="small mut">Name, unit and price belong to the ingredient, so they change in every recipe that uses it. Price is updated again automatically when goods are received.</p>
     <div class="row end"><button type="button" class="ghost" data-act="editIng" data-item="${l.item_id}">Cancel</button><button type="button" class="pri" data-act="saveIng" data-dish="${id}" data-item="${l.item_id}">Save ingredient</button></div></td></tr>` : ''}`; }).join('')}
   </tbody>${sc ? `<tfoot><tr><td colspan="5" id="recipeTotal" data-tray="${trayP}" data-serves="${serves}">${recipeTotalText(cost, trayP, serves)}</td></tr></tfoot>` : ''}</table></div>` : `<p class="mut">No ingredients yet${edit ? ' — add the first one below. The recipe is saved as you go.' : '.'}</p>`}
   ${edit ? `<div class="addrow mt" id="addRow"><label class="an">Ingredient<input name="new_item" list="dl-items" placeholder="Type or pick an ingredient" autocomplete="off" data-newitem></label>
     <label>Qty <span class="mut">(can wait)</span><input name="new_qty" type="number" step="any" min="0" placeholder="later" class="qty"></label>
     <label>Unit<input name="new_unit" list="dl-units" placeholder="kg" class="qty"></label>
     <label>Price per unit ₱<input name="new_price" type="number" step="any" min="0" placeholder="0.00" class="qty"></label>
     <label class="ncat" hidden>Category (new ingredient)<input name="new_cat" list="dl-cats" placeholder="e.g. Vegetables"></label>
     <button type="button" class="pri" data-act="addIng" data-id="${id}">＋ Add</button></div>
     <p class="small mut" id="addHint">Pick an ingredient and its unit and last price fill in. A new name is added to the ingredient list too.</p>
     ${itemDatalist()}<datalist id="dl-cats">${[...new Set(S.items.map(i => i.category))].sort().map(c => `<option value="${esc(c)}">`).join('')}</datalist>
     <datalist id="dl-units">${['kg', 'g', 'L', 'ml', 'pc', 'pack', 'can', 'bundle', 'bottle', 'tray', 'sack', 'box'].map(u => `<option value="${u}">`).join('')}</datalist>
     ${r && lines.length ? `<div class="row end mt">${r.status !== 'verified' ? `<button type="button" class="pri" data-act="verify" data-id="${id}">Mark verified</button>` : ''}</div>
     <p class="small mut">Every change saves by itself. ${r.status === 'verified' ? 'Any change puts this recipe back to draft until the head chef or R&D chef verifies it again.' : 'Check each quantity against how the kitchen really cooks this dish, then mark it verified so it can be used for purchase requests.'}</p>` : ''}
     <details class="copyr mt"><summary>Copy ingredients from another dish</summary><div class="addline mt"><input id="copyFrom" list="dl-recipes" placeholder="Dish with a recipe, e.g. Tuna Bicol Express" autocomplete="off"><button type="button" data-act="copyRecipe" data-id="${id}">Copy</button></div>
       <p class="small mut">Adds the other recipe's ingredients that aren't here yet (quantities you already have stay). Good for variants of the same dish.</p>
       <datalist id="dl-recipes">${S.dishes.filter(x => x.id !== id && x.active).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist></details>` : ''}
  </form>
  ${edit ? `<details class="card paste" ${lines.length ? '' : 'open'}><summary><b>Paste a recipe</b> <span class="small mut">write it the usual way; the app reads it and converts cups and spoons</span></summary>
    <textarea id="pasteText" rows="8" placeholder="Makes: 11-12 orders
Whole Chicken - 3 whole
Cane Vinegar - 2 1/2 cups
Garlic - 150g
Laurel Leaves - approx 4-5 pcs
Oxtail - 50g cooked"></textarea>
    <div class="row end mt">${prepItemOf(id) ? '' : `<button type="button" class="ghost" data-act="makePrep" data-id="${id}" title="For sauces, pastes and marinades used inside other dishes">Use ${esc(d.name)} as an ingredient</button>`}<button type="button" class="pri" data-act="pasteRead" data-id="${id}">Read it</button></div>
    <div id="pastePrev"></div></details>` : ''}
  ${lines.length && sc ? (prepItemOf(id) ? await prepCostCard(d, r, cost) : costingCard(d, r, lines, serves, edit)) : ''}
  ${edit || r?.method ? `<section class="card"><h2>Method &amp; notes</h2>${edit ? `<textarea id="recipeMethod" data-dish="${id}" rows="5" placeholder="Prep and cooking steps, yields, plating, what to watch out for…">${esc(r?.method || '')}</textarea><p class="small mut">Saves when you click away. Printed on the recipe card.</p>` : `<p class="pre">${esc(r.method)}</p>`}</section>` : ''}`}`;
};
/* ---- House pricing (Romualdo's) ----
   S = ingredient cost for one large tray (10–12 guests, planned at 10)
   Tray price        = S × 3
   Buffet per head   = (tray price − 35% of S) ÷ 10
   Restaurant serving (3–4 guests ≈ ⅓ of a tray) = tray price ÷ 3
   Shown inside the app only (chef, manager, finance). Change the numbers here and every screen follows. */
// trayCost: the large disposable tray, added on top of every tray price (not to buffet or restaurant prices)
const HOUSE = { markup: 3, pax: 10, servingsPerTray: 3, trayCost: 50, get buffetLess() { return buffetLessPct() / 100; } };
// Buffet deduction: 40% by default, up to 50% for volume events (kept per device)
const buffetLessPct = () => { try { const v = num(localStorage.getItem('rom-buffet-less')); return v >= 35 && v <= 50 ? v : 40; } catch (e) { return 40; } };
const pkgPax = () => { try { const v = num(localStorage.getItem('rom-pkg-pax')); return v >= 1 ? Math.round(v) : 50; } catch (e) { return 50; } };
const portionPct = () => { try { const v = num(localStorage.getItem('rom-buffet-portion')); return v >= 20 && v <= 100 ? v : 60; } catch (e) { return 60; } };
const FC_TARGET = 100 / HOUSE.markup;                       // 33.3% food cost on a tray
const fcTone = pct => pct > FC_TARGET + 10 ? 'bad-t' : pct > FC_TARGET + 2 ? 'warn-t' : 'ok-t';
const roundUp = (n, step) => n > 0 ? Math.ceil(n / step - 1e-9) * step : 0;
const roundUp10 = n => roundUp(n, 10);
const pesoR = n => n ? peso(n).replace('.00', '') : '—';
const TIER_LBL = { standard: 'Standard', premium: 'Premium', both: 'Standard + Premium' };
const tierChip = t => t ? `<span class="tier t-${t}">${t === 'both' ? 'Std + Prem' : TIER_LBL[t]}</span>` : '';
const qtyErr = err => /qty_check|violates check/i.test(err?.message || '') ? 'The database update for blank quantities isn\'t installed yet (20261126000700). Enter a quantity for now.' : err?.message || String(err);
function housePrices(S) {
  const tray = S * HOUSE.markup, head = (tray - HOUSE.buffetLess * S) / HOUSE.pax, serving = tray / HOUSE.servingsPerTray;
  return { S, tray, head, serving, trayR: roundUp(tray, 10) + HOUSE.trayCost, headR: roundUp(head, 1), servingR: roundUp(serving, 5) };
}
// cost of a recipe scaled to one tray of 10, from its lines (qty 0 = not filled in yet)
function recipeS(lines, serves, priceOf = id => num(S.itemsById[id]?.last_cost)) {
  const cost = lines.reduce((a, l) => a + num(l.qty) * priceOf(l.item_id), 0);
  return cost * HOUSE.pax / (num(serves) || HOUSE.pax);
}

/* ---- Recipes → Costing tab: every dish with a recipe at house prices, filters, price-change simulator, package check ---- */
const PACKAGES = [
  { k: 'cv500', tier: 'standard', price: 500, slots: ['Salad / soup', 'Chicken', 'Beef / pork', 'Pasta / noodles', 'Rice', 'Dessert'], note: 'Casa Vieja · + drinks' },
  { k: 's450', tier: 'standard', price: 450, slots: ['Soup', 'Chicken', 'Veggies / noodles', 'Rice', 'Dessert'], note: '+ softdrinks · min. 100 pax' },
  { k: 's550', tier: 'standard', price: 550, slots: ['Soup', 'Appetizer', 'Chicken', '2nd viand', 'Veggie', 'Pasta / noodle', 'Rice', 'Dessert'], note: 'min. 50 pax' },
  { k: 's650', tier: 'standard', price: 650, slots: ['Soup', 'Appetizer', 'Chicken', 'Pork', 'Beef / fish', 'Veggies', 'Pasta / noodle', 'Rice', 'Dessert'], note: 'min. 50 pax' },
  { k: 'm700', tier: 'premium', price: 700, slots: ['Soup', 'Salad / appetizer', 'Chicken', 'Beef', 'Pork', 'Fish / seafood', 'Pasta / noodles', 'Rice', 'Dessert'], note: 'regular-to-premium set menu' },
  { k: 'p750', tier: 'premium', price: 750, slots: ['Soup', 'Chicken', '2nd viand', 'Veggies', 'Rice', 'Dessert'], note: '+ softdrinks · min. 50 pax' },
  { k: 'p850', tier: 'premium', price: 850, slots: ['Soup', 'Appetizer', 'Chicken', 'Beef', 'Pork / fish', 'Pasta / noodle', 'Rice', 'Dessert'], note: '+ softdrinks · min. 50 pax' },
  { k: 'p990', tier: 'premium', price: 990, slots: ['Soup', 'Assorted appetizers', 'Chicken', 'Pork', 'Beef / fish', 'Veggies', 'Pasta / noodle', 'Rice', 'Dessert'], note: '2–3 desserts · min. 50 pax' },
];
let COST_ROWS = [], KSORT = ['name', true], KFILT = 'all';
/* ================= Costing worksheet: download all dishes + ingredients as one Excel file, edit, upload back ================= */
// Tiny .xlsx writer/reader (no library): the writer stores files uncompressed; the reader also unpacks Excel's / Google Sheets' compressed files.
const XL = (() => {
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b);
  function zip(files) {   // files: [[name, string]] → Uint8Array (stored)
    const parts = [], cd = []; let off = 0;
    files.forEach(([name, text]) => {
      const n = enc(name), d = enc(text), c = crc32(d), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
      parts.push(new Uint8Array(h.buffer), n, d);
      const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true);
      e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, off, true);
      cd.push(new Uint8Array(e.buffer), n); off += 30 + n.length + d.length;
    });
    const cdLen = cd.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdLen, true); end.setUint32(16, off, true);
    const all = [...parts, ...cd, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((a, x) => a + x.length, 0)); let p = 0; all.forEach(x => { out.set(x, p); p += x.length; }); return out;
  }
  async function unzip(buf) {   // → { name: Uint8Array }
    const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('This is not an Excel (.xlsx) file.');
    const count = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = {};
    for (let i = 0; i < count; i++) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
      const name = dec(b.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      const ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = b.subarray(ds, ds + size);
      out[name] = method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    return out;
  }
  const xe = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };
  // cell: string | number | null | {f: formula, s: style} | {v, s}
  function sheetXml(sh) {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
      if (c === null || c === undefined || c === '') return ''; const ref = col(ci) + (ri + 1), o = typeof c === 'object' ? c : { v: c }, s = o.s ? ` s="${o.s}"` : '';
      if (o.f) return `<c r="${ref}"${s}><f>${xe(o.f)}</f></c>`;
      return typeof o.v === 'number' ? `<c r="${ref}"${s}><v>${o.v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xe(o.v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const cols = sh.widths ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const pane = sh.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '';
    const dv = sh.list ? `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${sh.list.ref}"><formula1>${xe(sh.list.src)}</formula1></dataValidation></dataValidations>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${rows}</sheetData>${sh.filter ? `<autoFilter ref="${sh.filter}"/>` : ''}${dv}</worksheet>`;
  }
  // styles: 0 normal · 1 header · 2 money · 3 percent · 4 formula money (grey) · 5 title · 6 wrap text · 7 qty
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF1A2C54"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1A2C54"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1EEE4"/></patternFill></fill></fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="8"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="164" fillId="3" applyNumberFormat="1" applyFill="1"/><xf fontId="2" applyFont="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  function build(sheets) {
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xe(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some(s => s.filter) ? `<definedNames>${sheets.map((s, i) => s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xe(s.name)}'!$${s.filter.replace(':', ':$').replace(/([A-Z]+)(\d+)/g, '$1$$$2')}</definedName>` : '').join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
    const wbr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    return zip([['[Content_Types].xml', ct], ['_rels/.rels', rels], ['xl/workbook.xml', wb], ['xl/_rels/workbook.xml.rels', wbr], ['xl/styles.xml', STYLES], ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])]);
  }
  async function read(buf) {   // → { sheetName: [[cell values]] } (formulas give their last computed value)
    const f = await unzip(buf), X = s => new DOMParser().parseFromString(dec(s), 'application/xml'), T = el => [...el.getElementsByTagName('t')].map(t => t.textContent).join('');
    if (!f['xl/workbook.xml']) throw new Error('This is not an Excel (.xlsx) file.');
    const ss = f['xl/sharedStrings.xml'] ? [...X(f['xl/sharedStrings.xml']).getElementsByTagName('si')].map(T) : [];
    const rel = {}; if (f['xl/_rels/workbook.xml.rels']) [...X(f['xl/_rels/workbook.xml.rels']).getElementsByTagName('Relationship')].forEach(r => rel[r.getAttribute('Id')] = r.getAttribute('Target'));
    const out = {};
    [...X(f['xl/workbook.xml']).getElementsByTagName('sheet')].forEach(sh => {
      const id = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'), tgt = (rel[id] || '').replace(/^\/?(xl\/)?/, '');
      const file = f['xl/' + tgt]; if (!file) return; const rows = [];
      [...X(file).getElementsByTagName('row')].forEach(r => {
        const ri = +r.getAttribute('r') - 1, row = rows[ri] = [];
        [...r.getElementsByTagName('c')].forEach(c => {
          const ref = c.getAttribute('r') || '', ci = [...ref.replace(/\d+/g, '')].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1, t = c.getAttribute('t'), vEl = c.getElementsByTagName('v')[0];
          row[ci] = t === 's' ? ss[+vEl?.textContent] ?? '' : t === 'inlineStr' ? T(c) : t === 'str' || t === 'b' ? (vEl?.textContent ?? '') : vEl ? Number(vEl.textContent) : '';
        });
      });
      out[sh.getAttribute('name')] = rows;
    });
    return out;
  }
  return { build, read, col };
})();

// Sheets: How to use · Ingredients (name, unit, price) · Recipes (one row per ingredient, cost by formula) · Dish costs (totals by formula)
async function costSheetBuild() {
  const [rs, rl] = await Promise.all([db.select('recipes', { cols: 'dish_id,status,batch_serves' }), db.select('recipe_lines', { cols: 'dish_id,item_id,qty' })]);
  const R = Object.fromEntries(rs.map(r => [r.dish_id, r])), by = {}; rl.forEach(l => (by[l.dish_id] ||= []).push(l));
  const NFC = new Set(NONFOOD_CATS), items = S.items.filter(i => i.active !== false && !NFC.has(i.category)).sort((a, b) => a.name.localeCompare(b.name));
  const dishes = dishGroups(S.dishes.filter(d => d.active)).flatMap(([g, ds]) => ds.map(d => [g, d]));
  const H = l => ({ v: l, s: 1 }), N = items.length + 1;
  const ing = [['Ingredient', 'Unit', 'Price per unit (₱)', 'Category'].map(H), ...items.map(i => [i.name, i.stock_unit, { v: num(i.last_cost), s: 2 }, i.category || ''])];
  const rec = [['Dish', 'Group', 'Batch serves', 'Ingredient', 'Qty', 'Unit', 'Price (₱)', 'Line cost (₱)', 'Recipe status'].map(H)];
  dishes.forEach(([g, d]) => {
    const r = R[d.id], ls = (by[d.id] || []).sort((a, b) => itemName(a.item_id).localeCompare(itemName(b.item_id))), st = r ? (r.status === 'verified' ? 'Verified' : 'Draft') : 'No recipe';
    (ls.length ? ls : [null]).forEach(l => { const n = rec.length + 1;
      rec.push([d.name, g, { v: num(r?.batch_serves) || HOUSE.pax, s: 7 }, l ? itemName(l.item_id) : '', l ? { v: num(l.qty), s: 7 } : '',
        { f: `IF(D${n}="","",IFERROR(VLOOKUP(D${n},Ingredients!$A$2:$C$5000,2,FALSE),"new?"))` }, { f: `IF(D${n}="","",IFERROR(VLOOKUP(D${n},Ingredients!$A$2:$C$5000,3,FALSE),0))`, s: 4 },
        { f: `IF(D${n}="","",IFERROR(E${n}*G${n},0))`, s: 4 }, st]); });
  });
  const cost = [['Dish', 'Group', 'Batch serves', 'Food cost per batch (₱)', 'Food cost per guest (₱)', 'Tray price now (₱)', 'Food cost % of tray', 'Ingredients listed', 'Recipe status'].map(H)];
  dishes.forEach(([g, d]) => { const n = cost.length + 1, r = R[d.id];
    cost.push([d.name, g, { f: `IFERROR(INDEX(Recipes!$C:$C,MATCH(A${n},Recipes!$A:$A,0)),"")` }, { f: `SUMIF(Recipes!$A:$A,A${n},Recipes!$H:$H)`, s: 4 }, { f: `IFERROR(D${n}/C${n},"")`, s: 4 },
      num(d.tray_price) ? { v: num(d.tray_price), s: 2 } : '', { f: `IF(OR(F${n}="",F${n}=0),"",D${n}/F${n})`, s: 3 }, { f: `COUNTIFS(Recipes!$A:$A,A${n},Recipes!$D:$D,"<>")` }, r ? (r.status === 'verified' ? 'Verified' : 'Draft') : 'No recipe']); });
  const how = [[{ v: "Romualdo's · Costing worksheet", s: 5 }], [`Downloaded ${fmtLong(today())} by ${who()}. ${items.length} ingredients, ${dishes.length} dishes.`], [],
    ['1. Ingredients tab: fix prices here. One price per ingredient, per its unit (per kg, per L, per pc). A price changed here changes every recipe that uses it.'],
    ['2. New ingredient? Add a row at the bottom of the Ingredients tab with its name, unit and price, then use that exact name in Recipes.'],
    ['3. Recipes tab: one row per ingredient. Keep the dish name exactly as it is. To add ingredients to a dish, insert rows under it and copy the dish name.'],
    ['   Qty is in the ingredient\'s unit (0.25 for 250 g when the unit is kg). Batch serves = guests one batch feeds (a large tray = 10).'],
    ['   Unit, Price and Line cost fill in by themselves. "new?" in Unit means the name is not on the Ingredients tab: check the spelling.'],
    ['4. Dish costs tab: totals per dish and food cost % of the current tray price. Read only: it updates as you type.'],
    ['5. Save as Excel (.xlsx). In Google Sheets: File → Download → Microsoft Excel. Then in the app: Recipes → Costing → Upload worksheet.'],
    ['   The app shows every change before saving. Changed recipes go back to Draft until the head chef verifies them. Delete a row to remove that ingredient from the dish.'],
    ['Do not rename the tabs or the column headings.']];
  return XL.build([
    { name: 'How to use', rows: how, widths: [140] },
    { name: 'Ingredients', rows: ing, widths: [34, 9, 18, 22], freeze: 1, filter: `A1:D${N}` },
    { name: 'Recipes', rows: rec, widths: [32, 18, 12, 30, 9, 9, 11, 13, 13], freeze: 1, filter: `A1:I${rec.length}`, list: { ref: 'D2:D6000', src: `Ingredients!$A$2:$A$5000` } },
    { name: 'Dish costs', rows: cost, widths: [32, 18, 12, 20, 20, 16, 16, 16, 13], freeze: 1, filter: `A1:I${cost.length}` }]);
}
ACT.costSheetDl = async el => {
  el.disabled = true;
  try { const b = await costSheetBuild(), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `Romualdos costing worksheet ${today()}.xlsx`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast('Worksheet downloaded'); }
  catch (err) { toast(err.message, true); } finally { el.disabled = false; }
};
ACT.costSheetUp = () => document.getElementById('costSheetFile')?.click();
document.addEventListener('change', async e => {
  if (e.target.id !== 'costSheetFile' || !e.target.files[0]) return; const file = e.target.files[0]; e.target.value = '';
  try { toast('Reading the worksheet…'); costSheetPreview(costSheetPlan(await XL.read(await file.arrayBuffer())), file.name); }
  catch (err) { toast(err.message, true); }
});
// Compare the file with the app → a plan of changes and a list of problems (nothing is saved yet)
let CS_PLAN = null;
function costSheetPlan(wb) {
  const sh = n => wb[Object.keys(wb).find(k => k.trim().toLowerCase() === n.toLowerCase())];
  const ING = sh('Ingredients'), REC = sh('Recipes'); if (!ING || !REC) throw new Error('The file needs the "Ingredients" and "Recipes" tabs. Start from Download worksheet.');
  const hdr = rows => (rows[0] || []).map(x => String(x ?? '').trim().toLowerCase()), at = (h, word) => h.findIndex(x => x.startsWith(word));
  const s = x => String(x ?? '').trim().replace(/\s+/g, ' '), probs = [], prices = [], newItems = [], changes = [];
  const ih = hdr(ING), iN = at(ih, 'ingredient'), iU = at(ih, 'unit'), iP = at(ih, 'price'), iC = at(ih, 'category');
  if (iN < 0 || iP < 0) throw new Error('The Ingredients tab needs its Ingredient and Price columns.');
  const fileItems = {};   // normName → {name, unit, price, cat, id}
  ING.slice(1).forEach((r, k) => { if (!r) return; const name = s(r[iN]); if (!name) return; const row = k + 2, key = normName(name);
    if (fileItems[key]) return probs.push(`Ingredients row ${row}: "${name}" is listed twice; the first one is used.`);
    const priceTxt = r[iP], price = priceTxt === '' || priceTxt == null ? null : Number(String(priceTxt).replace(/[₱,\s]/g, ''));
    if (price !== null && !(price >= 0)) return probs.push(`Ingredients row ${row}: "${name}" has a price that is not a number.`);
    const id = itemIdFromName(name), unit = iU >= 0 ? s(r[iU]) : '';
    fileItems[key] = { name, unit, price, cat: iC >= 0 ? s(r[iC]) : '', id, row };
    if (id) { const it = S.itemsById[id]; if (price !== null && Math.abs(price - num(it.last_cost)) > 0.004) prices.push({ id, name: it.name, unit: it.stock_unit, from: num(it.last_cost), to: price });
      if (unit && normName(unit) !== normName(it.stock_unit)) probs.push(`Ingredients row ${row}: ${it.name} is counted in ${it.stock_unit} in the app; the unit "${unit}" was ignored (change units in the app, not the worksheet).`); }
    else if (!unit) probs.push(`Ingredients row ${row}: new ingredient "${name}" needs a unit (kg, g, L, pc…); it was skipped.`);
    else newItems.push(fileItems[key]);
  });
  const rh = hdr(REC), cD = at(rh, 'dish'), cB = at(rh, 'batch'), cI = at(rh, 'ingredient'), cQ = at(rh, 'qty');
  if (cD < 0 || cI < 0 || cQ < 0) throw new Error('The Recipes tab needs its Dish, Ingredient and Qty columns.');
  const dishOf = {}; S.dishes.filter(d => d.active).forEach(d => dishOf[normName(d.name)] = d);
  const want = {}; const order = [];
  REC.slice(1).forEach((r, k) => { if (!r) return; const dn = s(r[cD]), row = k + 2; if (!dn) return;
    const d = dishOf[normName(dn)]; if (!d) { if (s(r[cI])) probs.push(`Recipes row ${row}: no dish called "${dn}" in the app (dish names must match); skipped.`); return; }
    const w = want[d.id] ||= (order.push(d.id), { d, serves: null, lines: {} });
    const bs = cB >= 0 ? Number(r[cB]) : NaN; if (bs > 0 && w.serves === null) w.serves = bs;
    const iname = s(r[cI]); if (!iname) return;
    const qTxt = r[cQ], q = qTxt === '' || qTxt == null ? 0 : Number(String(qTxt).replace(/,/g, ''));
    if (!(q >= 0)) return probs.push(`Recipes row ${row}: ${d.name} · ${iname}: Qty is not a number; skipped.`);
    const key = normName(iname), id = itemIdFromName(iname) || null, fi = fileItems[key];
    if (!id && !(fi && fi.unit)) return probs.push(`Recipes row ${row}: ${d.name} · "${iname}" is not an ingredient in the app or on the Ingredients tab; skipped.`);
    const ref = id || 'new:' + key; if (w.lines[ref] !== undefined) probs.push(`Recipes row ${row}: ${d.name} lists ${iname} twice; the quantities were added up.`);
    w.lines[ref] = (w.lines[ref] || 0) + q;
  });
  return { want, order, prices, newItems, probs, dishOf, fileItems };
}
async function costSheetDiff(P) {
  const [rs, rl] = await Promise.all([db.select('recipes', { cols: 'dish_id,status,batch_serves' }), db.select('recipe_lines', { cols: 'dish_id,item_id,qty' })]);
  const R = Object.fromEntries(rs.map(r => [r.dish_id, r])), cur = {}; rl.forEach(l => (cur[l.dish_id] ||= {})[l.item_id] = num(l.qty));
  const out = [];
  P.order.forEach(id => { const w = P.want[id], has = cur[id] || {}, r = R[id], wl = w.lines, keys = Object.keys(wl);
    if (!keys.length) return;   // a dish with no ingredient rows is left as it is
    const add = keys.filter(k => !(k in has)), rm = Object.keys(has).filter(k => !(k in wl)), qty = keys.filter(k => k in has && Math.abs(has[k] - wl[k]) > 0.00005);
    const serves = w.serves && (!r || Math.abs(num(r.batch_serves) - w.serves) > 0.004) ? w.serves : null;
    if (!r || add.length || rm.length || qty.length || serves) out.push({ d: w.d, isNew: !r, verified: r?.status === 'verified', add, rm, qty, serves, wl, has }); });
  return out;
}
async function costSheetPreview(P, fname) {
  P.changes = await costSheetDiff(P); CS_PLAN = P;
  const nm = k => k.startsWith('new:') ? P.fileItems[k.slice(4)]?.name + ' (new)' : itemName(k);
  const nothing = !P.prices.length && !P.newItems.length && !P.changes.length;
  const html = `<div class="modal" id="csModal"><div class="card wide"><div class="row"><h2>Upload: ${esc(fname)}</h2><span class="sp"></span><button type="button" class="ghost" data-act="csClose">Close</button></div>
   ${nothing ? '<p>No changes: the worksheet matches the app.</p>' : `<p class="small mut">Nothing is saved until you tap <b>Save these changes</b>.${P.changes.some(c => c.verified) ? ' Verified recipes that change go back to <b>Draft</b> until the head chef verifies them again.' : ''}</p>`}
   ${P.prices.length ? `<h3>Ingredient prices (${P.prices.length})</h3><div class="tw"><table><thead><tr><th>Ingredient</th><th class="n">Now</th><th class="n">New</th></tr></thead><tbody>${P.prices.map(p => `<tr><td>${esc(p.name)} <span class="mut small">per ${esc(p.unit)}</span></td><td class="n">${peso(p.from)}</td><td class="n"><b>${peso(p.to)}</b>${p.from && (p.to / p.from > 1.5 || p.to / p.from < 0.67) ? ' ' + chip('big change: check', 'warn') : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
   ${P.newItems.length ? `<h3>New ingredients (${P.newItems.length})</h3><ul class="small">${P.newItems.map(i => `<li>${esc(i.name)} · ${esc(i.unit)} · ${i.price === null ? 'no price yet' : peso(i.price)}</li>`).join('')}</ul>` : ''}
   ${P.changes.length ? `<h3>Recipes (${P.changes.length})</h3><div class="cs-list">${P.changes.map(c => `<div class="cs-d"><b>${esc(c.d.name)}</b> ${c.isNew ? chip('new recipe', 'info') : c.verified ? chip('verified → draft', 'warn') : ''}${c.serves ? ` <span class="small mut">serves ${fq(c.serves)}</span>` : ''}
      <div class="small">${[...c.add.map(k => `<span class="ok-t">+ ${esc(nm(k))} ${fq(c.wl[k])}</span>`), ...c.qty.map(k => `${esc(nm(k))} ${fq(c.has[k])} → <b>${fq(c.wl[k])}</b>`), ...c.rm.map(k => `<span class="bad-t">− ${esc(nm(k))}</span>`)].join(' · ')}</div></div>`).join('')}</div>` : ''}
   ${P.probs.length ? `<h3>Check these (${P.probs.length})</h3><ul class="small warn-t">${P.probs.slice(0, 80).map(x => `<li>${esc(x)}</li>`).join('')}${P.probs.length > 80 ? `<li>…and ${P.probs.length - 80} more</li>` : ''}</ul>` : ''}
   <div class="row end">${nothing ? '' : '<button type="button" class="pri" data-act="csApply">Save these changes</button>'}</div></div></div>`;
  document.getElementById('csModal')?.remove(); document.body.insertAdjacentHTML('beforeend', html);
}
ACT.csClose = () => { document.getElementById('csModal')?.remove(); CS_PLAN = null; };
ACT.csApply = async el => {
  const P = CS_PLAN; if (!P) return; el.disabled = true; el.textContent = 'Saving…'; let done = 0; const fails = [];
  try {
    const newId = {};
    for (const i of P.newItems) {
      const row = { name: i.name, category: i.cat || 'Others', stock_unit: i.unit, purchase_unit: i.unit, units_per_purchase: 1, last_cost: i.price || 0 };
      try { newId[normName(i.name)] = (await db.insert('items', row))[0]?.id; }
      catch (err) { if (!/duplicate|unique/i.test(err.message || '')) { fails.push(`${i.name}: ${err.message}`); continue; }
        const [old] = await db.select('items', { cols: 'id', eq: { name: i.name } }); if (old) { await db.update('items', { ...row, active: true }, { id: old.id }); newId[normName(i.name)] = old.id; } }
    }
    for (const p of P.prices) { try { await db.update('items', { last_cost: p.to }, { id: p.id }); done++; } catch (err) { fails.push(`${p.name} price: ${err.message}`); } }
    const idOf = k => k.startsWith('new:') ? newId[k.slice(4)] : k;
    for (const c of P.changes) {
      try {
        if (c.isNew) await db.insert('recipes', { dish_id: c.d.id, batch_serves: c.serves || HOUSE.pax, status: 'draft' });
        else if (c.serves || c.verified) await db.update('recipes', { ...(c.serves ? { batch_serves: c.serves } : {}), ...(c.verified ? { status: 'draft', verified_by: null, verified_at: null } : {}) }, { dish_id: c.d.id });
        for (const k of c.rm) await db.remove('recipe_lines', { dish_id: c.d.id, item_id: k });
        const up = [...c.add, ...c.qty].map(k => ({ dish_id: c.d.id, item_id: idOf(k), qty: c.wl[k] })).filter(x => x.item_id);
        if (up.length) await db.upsert('recipe_lines', up, 'dish_id,item_id');
        done++;
      } catch (err) { fails.push(`${c.d.name}: ${err.message}`); }
    }
    await loadMaster(); ACT.csClose();
    toast(fails.length ? `Saved ${done}; ${fails.length} could not be saved: ${fails.slice(0, 3).join(' · ')}` : `Saved: ${P.prices.length} price${P.prices.length === 1 ? '' : 's'}, ${P.newItems.length} new ingredient${P.newItems.length === 1 ? '' : 's'}, ${P.changes.length} recipe${P.changes.length === 1 ? '' : 's'}`, !!fails.length);
    refresh();
  } catch (err) { el.disabled = false; el.textContent = 'Save these changes'; toast(err.message, true); }
};
function costSheetCard() {
  return `<div class="card cs-card"><div class="row"><div><h3 style="margin:0">Costing worksheet</h3><p class="small mut" style="margin:2px 0 0">Every dish and ingredient in one Excel file: fix prices and encode recipes on a computer, then upload it back. You see every change before it is saved.</p></div><span class="sp"></span>
    <button type="button" class="ghost" data-act="costSheetDl">Download worksheet</button>${canEditMenu() ? '<button type="button" class="pri" data-act="costSheetUp">Upload worksheet</button><input type="file" id="costSheetFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>' : ''}</div></div>`;
}

function costingTab(recipes, rl) {
  const by = {}; rl.forEach(l => (by[l.dish_id] = by[l.dish_id] || []).push(l));
  COST_ROWS = S.dishes.filter(d => d.active && recipes[d.id] && by[d.id]).map(d => {
    const r = recipes[d.id], ls = by[d.id];
    return { d, serves: num(r.batch_serves) || HOUSE.pax, ls, status: r.status, now: num(d.tray_price),
      missing: ls.filter(l => !num(S.itemsById[l.item_id]?.last_cost)).length, noQty: ls.filter(l => !num(l.qty)).length };
  });
  const usedItems = [...new Set(rl.map(l => l.item_id))].filter(i => S.itemsById[i]).sort((a, b) => itemName(a).localeCompare(itemName(b)));
  const hasTier = S.dishes.some(d => 'tier' in d);
  return `<div class="card ctools">
    <p class="small mut hf1"><b>House formula</b> · tray = ingredient cost (10–12 pax) × ${HOUSE.markup} + ₱${HOUSE.trayCost} large tray · buffet per head = (tray − 40% of the cost by default, adjustable 35 to 50%) ÷ ${HOUSE.pax} · restaurant serving (3–4 pax) = tray ÷ ${HOUSE.servingsPerTray}, both without the ₱${HOUSE.trayCost} tray. Rounded up: food part of the tray to ₱10, serving to ₱5, per head to ₱1.</p>
    <div class="ct-row"><label>Buffet deduction<span><input id="ktLess" type="number" min="35" max="50" step="1" value="${buffetLessPct()}"> % of cost (35–50)</span></label>
     <label>All ingredient prices<span><input id="ktInfl" type="number" step="1" value="0"> % change</span></label>
     <label class="wide">One ingredient's new price<span><input id="ktItem" list="dl-citems" placeholder="e.g. Pork kasim" autocomplete="off"> ₱<input id="ktPrice" type="number" step="any" min="0" placeholder="new price"></span></label></div>
    <datalist id="dl-citems">${usedItems.map(i => `<option value="${esc(itemName(i))}">`).join('')}</datalist>
    <div class="ct-row filt"><span class="mut small">Show</span>${[['all', 'All'], ...(hasTier ? [['standard', 'Standard'], ['premium', 'Premium'], ['untiered', 'Not on a package']] : []), ['under', 'Priced below formula'], ['incomplete', 'Missing price / qty'], ['affected', 'Affected by the price change']].map(([k, l]) => `<button type="button" class="chipbtn${k === KFILT ? ' on' : ''}" data-kfilt="${k}">${l}</button>`).join('')}<span class="sp"></span><span id="ktSum" class="small"></span></div>
   </div>
   <div class="card tw"><table class="ktable"><thead><tr>${[['name', 'Dish'], ['S', 'Cost · 10 pax'], ['tray', 'Tray ×3'], ['head', 'Buffet / head'], ['serving', 'Restaurant serving'], ['now', 'Tray price now'], ['new', 'After change']].map(([k, l], i) => `<th class="${i ? 'n' : ''}" data-ksort="${k}">${l}</th>`).join('')}</tr></thead><tbody id="ktBody"></tbody></table></div>
   ${packageCheck()}`;
}
function costRowsCalc() {
  const infl = num($('#ktInfl')?.value), itemId = itemIdFromName($('#ktItem')?.value || ''), np = ($('#ktPrice')?.value ?? '') === '' ? null : num($('#ktPrice').value);
  const sim = !!(infl || (itemId && np !== null));
  return { sim, rows: COST_ROWS.map(x => {
    const Sv = recipeS(x.ls, x.serves), nS = recipeS(x.ls, x.serves, id => id === itemId && np !== null ? np : num(S.itemsById[id]?.last_cost)) * (1 + infl / 100);
    const h = housePrices(Sv), nh = housePrices(nS);
    return { ...x, S: Sv, h, nh, tray: h.trayR, head: h.headR, serving: h.servingR, fcNow: x.now > HOUSE.trayCost && Sv ? Sv / (x.now - HOUSE.trayCost) * 100 : null, affected: sim && Math.abs(nS - Sv) > 0.005 };
  }) };
}
function recalcCostTab() {
  const body = $('#ktBody'); if (!body) return;
  const { sim, rows: all } = costRowsCalc();
  const rows = all.filter(x => KFILT === 'all' || (KFILT === 'standard' && ['standard', 'both'].includes(x.d.tier)) || (KFILT === 'premium' && ['premium', 'both'].includes(x.d.tier)) || (KFILT === 'untiered' && !x.d.tier)
    || (KFILT === 'under' && x.now && x.tray > x.now) || (KFILT === 'incomplete' && (x.missing || x.noQty)) || (KFILT === 'affected' && x.affected));
  const [k, asc] = KSORT, val = x => k === 'name' ? x.d.name : k === 'new' ? x.nh.trayR : x[k] ?? -1;
  rows.sort((a, b) => { const A = val(a), B = val(b); return (typeof A === 'string' ? A.localeCompare(B) : A - B) * (asc ? 1 : -1); });
  document.querySelectorAll('[data-ksort]').forEach(th => th.classList.toggle('sorted', th.dataset.ksort === k));
  body.innerHTML = rows.map(x => `<tr${x.affected ? ' class="aff"' : ''}><td><a href="#/c/recipe/${x.d.id}">${esc(x.d.name)}</a> ${tierChip(x.d.tier)}<div class="small mut">${x.status === 'verified' ? '✓ verified' : 'draft'}${x.missing ? ` · <span class="warn-t">${x.missing} without price</span>` : ''}${x.noQty ? ` · <span class="warn-t">${x.noQty} without qty</span>` : ''}</div></td>
    <td class="n">${peso(x.S)}</td><td class="n"><b>${pesoR(x.tray)}</b></td><td class="n">${pesoR(x.head)}</td><td class="n">${pesoR(x.serving)}</td>
    <td class="n">${x.now ? `${pesoR(x.now)}<div class="small ${fcTone(x.fcNow)}">${x.fcNow.toFixed(0)}% food cost${x.tray > x.now ? ' ▲' : ''}</div>` : '<span class="mut">—</span>'}</td>
    <td class="n">${sim ? (x.affected ? `tray ${pesoR(x.nh.trayR)}<div class="small mut">head ${pesoR(x.nh.headR)}</div>` : '<span class="mut">same</span>') : '<span class="mut">—</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="mut">No dishes here.</td></tr>';
  const under = rows.filter(x => x.now && x.tray > x.now).length, inc = rows.filter(x => x.missing || x.noQty).length;
  $('#ktSum').innerHTML = `${rows.length} dishes · <b>${under}</b> priced below the formula${inc ? ` · <b class="warn-t">${inc}</b> incomplete` : ''}${sim ? ` · <b>${rows.filter(x => x.affected).length}</b> affected` : ''}`;
  recalcPackage(all);
}
// Package check: pick a dish per course and compare with the package price
const pkgPicks = () => { try { return JSON.parse(localStorage.getItem('rom-pkg-picks') || '{}'); } catch (e) { return {}; } };
function packageCheck() {
  const cur = (() => { try { return localStorage.getItem('rom-pkg') || 's650'; } catch (e) { return 's650'; } })(), P = PACKAGES.find(x => x.k === cur) || PACKAGES[2], picks = pkgPicks()[P.k] || [];
  return `<section class="card pkg" id="pkg"><div class="row"><h2>Package check</h2><select id="pkgSel">${PACKAGES.map(x => opt(x.k, `${TIER_LBL[x.tier]} ₱${x.price} per head`, x.k === P.k)).join('')}</select><span class="small mut">${esc(P.note)}</span></div>
   <p class="small mut">Pick one dish per course. Only dishes with a recipe can be priced. Each dish counts at its course share, the same as on events and quotations: soup and rice 100%, salad and dessert 80%, pasta 70%, mains and vegetables 60%. Rice &amp; drinks (unless rice is picked) and the service team are added, so the package is checked against its full floor at <input id="pkPax" type="number" min="1" step="1" value="${pkgPax()}"> guests.</p>
   <datalist id="dl-pkgdish">${COST_ROWS.map(x => `<option value="${esc(x.d.name)}">${x.d.tier ? TIER_LBL[x.d.tier] : ''}</option>`).join('')}</datalist>
   <table class="pkt"><thead><tr><th>Course</th><th>Dish</th><th class="n">Buffet price share</th><th class="n">Ingredients / head</th></tr></thead><tbody>
   ${P.slots.map((sl, i) => `<tr><td>${esc(sl)}</td><td><input data-pkslot="${i}" list="dl-pkgdish" value="${esc(picks[i] || '')}" placeholder="pick a dish" autocomplete="off"></td><td class="n" id="pkh${i}">—</td><td class="n" id="pkc${i}">—</td></tr>`).join('')}
   </tbody><tfoot><tr><td colspan="2">Total</td><td class="n" id="pkH">—</td><td class="n" id="pkC">—</td></tr></tfoot></table>
   <div id="pkOut" class="pkout"></div></section>`;
}
function recalcPackage(all) {
  const box = $('#pkg'); if (!box) return;
  all = all || costRowsCalc().rows;
  const P = PACKAGES.find(x => x.k === $('#pkgSel').value), byName = Object.fromEntries(all.map(x => [normName(x.d.name), x]));
  let H = 0, C = 0, n = 0, off = [], rice = false;
  box.querySelectorAll('[data-pkslot]').forEach(inp => {
    const i = inp.dataset.pkslot, x = byName[normName(inp.value)];
    $('#pkh' + i).textContent = '—'; $('#pkc' + i).textContent = '—';
    if (x) { const sh = shareOf(x.d.course); if (x.d.course === 'Rice') rice = true;
      $('#pkh' + i).textContent = pesoR(roundUp(x.head * sh, 1)); $('#pkc' + i).textContent = peso(x.S / HOUSE.pax * sh); H += x.head * sh; C += x.S / HOUSE.pax * sh; n++; if (x.d.tier && !(x.d.tier === P.tier || x.d.tier === 'both')) off.push(x.d.name); }
  });
  H = roundUp(H, 1); $('#pkH').textContent = n ? pesoR(H) : '—'; $('#pkC').textContent = n ? peso(C) : '—';
  if (!n) { $('#pkOut').innerHTML = '<p class="small mut">Pick dishes to see if the package price covers them.</p>'; return; }
  const extra = (rice ? 0 : GUARD.riceDrinks) + serviceHead(pkgPax()), F = roundUp(H + extra, 1), gap = P.price - F, fc = C / P.price * 100;
  $('#pkOut').innerHTML = `<div class="kpis kp3"><div><span>Package price</span><b>${pesoR(P.price)}</b><small>${n} of ${P.slots.length} courses picked</small></div>
    <div><span>Floor: dishes + ${rice ? '' : 'rice &amp; drinks + '}service</span><b class="${gap < 0 ? 'bad-t' : 'ok-t'}">${pesoR(F)}</b><small>${pesoR(H)} dishes + ${pesoR(roundUp(extra, 1))} · ${gap < 0 ? `${pesoR(-gap)} more than the package` : `${pesoR(gap)} margin left`}</small></div>
    <div><span>Food cost per head</span><b class="${fcTone(fc)}">${fc.toFixed(0)}%</b><small>${peso(C)} of ${pesoR(P.price)} at course shares</small></div></div>
    ${off.length ? `<p class="small warn-t">Not on the ${TIER_LBL[P.tier]} list: ${off.map(esc).join(', ')}</p>` : ''}`;
}
document.addEventListener('input', e => {
  if (e.target.id === 'pkPax' && num(e.target.value) >= 1) try { localStorage.setItem('rom-pkg-pax', Math.round(num(e.target.value))); } catch (er) {}
  if (e.target.id === 'ktLess' || e.target.id === 'cLess' || e.target.id === 'pkPortion') {
    const v = num(e.target.value), [key, lo, hi] = e.target.id === 'pkPortion' ? ['rom-buffet-portion', 20, 100] : ['rom-buffet-less', 35, 50];
    if (v >= lo && v <= hi) try { localStorage.setItem(key, v); } catch (er) {}
  }
  if (e.target.closest('.ctools') || e.target.id === 'pkPortion' || e.target.id === 'pkPax') recalcCostTab();
  if (e.target.dataset?.pkslot !== undefined) {
    const k = $('#pkgSel').value, all = pkgPicks(); all[k] = [...document.querySelectorAll('[data-pkslot]')].map(i => i.value);
    try { localStorage.setItem('rom-pkg-picks', JSON.stringify(all)); } catch (er) {}
    recalcPackage();
  }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'pkgSel') return;
  try { localStorage.setItem('rom-pkg', e.target.value); } catch (er) {}
  $('#pkg').outerHTML = packageCheck(); recalcPackage();
});
document.addEventListener('click', e => {
  const th = e.target.closest('[data-ksort]'); if (th) { KSORT = [th.dataset.ksort, KSORT[0] === th.dataset.ksort ? !KSORT[1] : th.dataset.ksort === 'name']; return recalcCostTab(); }
  const f = e.target.closest('[data-kfilt]'); if (f) { KFILT = f.dataset.kfilt; document.querySelectorAll('[data-kfilt]').forEach(b => b.classList.toggle('on', b === f)); recalcCostTab(); }
});

/* ---- Costing on the recipe page: house prices, what-ifs, and a check for swapped quantity/price ---- */
// A prep recipe is not sold: its cost per kg (or L, pc) becomes the price of its ingredient, so every dish that uses it is costed
async function prepCostCard(d, r, cost) {
  const it = S.itemsById[prepItemOf(d.id)], makes = num(r?.batch_serves), unit = it?.stock_unit || 'kg';
  const per = makes > 0 ? Math.round(cost / makes * 100) / 100 : 0;
  if (it && makes > 0 && Math.abs(num(it.last_cost) - per) >= 0.01) { try { await db.update('items', { last_cost: per }, { id: it.id }); it.last_cost = per; } catch (e) {} }
  return `<section class="card costing"><div class="row"><h2>Costing</h2><span class="small mut">prep recipe · inside the app only</span></div>
   <div class="kpis"><div><span>Ingredient cost per batch</span><b>${peso(cost)}</b></div><div><span>One batch makes</span><b>${fq(makes)} ${esc(unit)}</b></div><div><span>Cost per ${esc(unit)}</span><b>${makes > 0 ? peso(per) : '—'}</b><small>used as the price of ${esc(d.name)} in other recipes</small></div></div></section>`;
}
function costingCard(d, r, lines, serves, edit) {
  return `<section class="card costing" id="costing" data-dish="${d.id}" data-serves="${serves}" data-now="${num(d.tray_price)}">
   <div class="row"><h2>Costing</h2><span class="small mut">house formula · inside the app only</span><span class="sp"></span><button type="button" class="ghost sm" data-act="recipeCard" data-id="${d.id}">Recipe card</button></div>
   <div class="kpis">
    <div><span>Ingredient cost · 10–12 pax</span><b id="hS">—</b><small id="hSg"></small></div>
    <div><span>Tray price</span><b id="hTray">—</b><small id="hTrayNow"></small></div>
    <div><span>Buffet · per head</span><b id="hHead">—</b><small>(tray − <input id="cLess" type="number" min="35" max="50" step="1" value="${buffetLessPct()}">% of cost) ÷ ${HOUSE.pax}</small></div>
    <div><span>Restaurant serving · 3–4 pax</span><b id="hServ">—</b><small>tray ÷ ${HOUSE.servingsPerTray}</small></div>
   </div>
   <div id="hWarn"></div>
   ${edit && canEditDish() ? `<div class="row end"><button type="button" class="lnk" data-act="useSuggested" data-id="${d.id}" id="cUse" hidden></button></div>` : ''}
   <div class="cgrid">
    <div><h3>Biggest costs</h3><div id="cDrivers" class="drivers"></div></div>
    <div><h3>What if…</h3>
     <label class="wi">We charge ₱<input id="cPrice" type="number" step="any" min="0" value="${num(d.tray_price) || ''}" placeholder="tray"> per tray</label><p class="small" id="cPriceOut"></p>
     <label class="wi">Ingredient prices go up <input id="cInfl" type="number" step="1" value="0"> %</label><p class="small" id="cInflOut"></p>
     <label class="wi">Make <input id="cScale" type="number" step="any" min="0" value="1"> trays</label><p class="small" id="cScaleOut"></p>
     <details class="small"><summary>Quantities for that amount</summary><div id="cScaled" class="scaled"></div></details>
    </div>
   </div></section>`;
}
const isBulkUnit = u => /^(kg|l|liters?|litres?)$/i.test((u || '').trim());
function recalcCosting() {
  const box = document.getElementById('costing'); if (!box) return;
  const serves = num(box.dataset.serves) || HOUSE.pax, now = num(box.dataset.now), toTray = HOUSE.pax / serves;
  const rows = [...document.querySelectorAll('[data-linecost]')].map(c => {
    const id = c.dataset.linecost, q = document.querySelector(`[name="q_${id}"]`), pr = document.querySelector(`[name="p_${id}"]`);
    const qty = q ? num(q.value) : num(c.dataset.qty), price = pr ? num(pr.value) : num(c.dataset.price);
    q?.classList.toggle('need', !qty);
    c.innerHTML = qty && price ? peso(qty * price) : '<span class="mut small">—</span>';
    lineCheck(c, id, qty, price, serves, !!q);
    return { id, qty, price, cost: qty * price };
  });
  const cost = rows.reduce((a, x) => a + x.cost, 0), Sv = cost * toTray, h = housePrices(Sv);
  const noQty = rows.filter(x => !x.qty), noPrice = rows.filter(x => x.qty && !x.price);
  $('#hS').textContent = peso(Sv); $('#hSg').textContent = `${peso(Sv / HOUSE.pax)} per guest${serves !== HOUSE.pax ? ` · recipe is for ${fq(serves)}` : ''}`;
  $('#hTray').textContent = pesoR(h.trayR); $('#hHead').textContent = pesoR(h.headR); $('#hServ').textContent = pesoR(h.servingR);
  const T = HOUSE.trayCost, fcOf = pr => pr > T ? Sv / (pr - T) * 100 : null, fcNow = fcOf(now);
  $('#hTrayNow').innerHTML = now ? `cost × ${HOUSE.markup} + ₱${T} tray · now ${pesoR(now)}${fcNow !== null ? ` <span class="${fcTone(fcNow)}">(${fcNow.toFixed(0)}% food cost)</span>` : ''}` : `cost × ${HOUSE.markup} + ₱${T} tray · no tray price set yet`;
  $('#hWarn').innerHTML = [noQty.length ? `<b>${noQty.length}</b> ingredient${noQty.length > 1 ? 's' : ''} still without a quantity (${noQty.map(x => esc(itemName(x.id))).join(', ')}): the prices above leave ${noQty.length > 1 ? 'them' : 'it'} out.` : '',
    noPrice.length ? `No price yet for ${noPrice.map(x => `<b>${esc(itemName(x.id))}</b>`).join(', ')}.` : ''].filter(Boolean).map(t => `<p class="alert warn small">${t}</p>`).join('');
  const use = $('#cUse'); if (use) { use.hidden = !h.trayR || Math.abs(h.trayR - now) < 1 || noQty.length > 0; use.dataset.v = h.trayR; use.textContent = `Set the tray price to ${pesoR(h.trayR)}`; }
  const tot = cost || 1;
  $('#cDrivers').innerHTML = [...rows].sort((a, b) => b.cost - a.cost).slice(0, 5).filter(x => x.cost > 0).map(x => `<div class="drv"><span>${esc(itemName(x.id))}</span><i><em style="width:${Math.max(2, x.cost / tot * 100)}%"></em></i><b>${Math.round(x.cost / tot * 100)}%</b><small>${peso(x.cost * toTray)}</small></div>`).join('') || '<p class="small mut">Add quantities and prices to see what drives the cost.</p>';
  const price = num($('#cPrice').value);
  const fcP = fcOf(price);
  $('#cPriceOut').innerHTML = price && Sv && fcP !== null ? `Food cost <b class="${fcTone(fcP)}">${fcP.toFixed(1)}%</b> · profit <b>${peso(price - T - Sv)}</b> per tray after the ₱${T} tray · buffet per head would be <b>${pesoR(roundUp((price - T - HOUSE.buffetLess * Sv) / HOUSE.pax, 1))}</b>` : '<span class="mut">Type a tray price to test it.</span>';
  const infl = num($('#cInfl').value), nh = housePrices(Sv * (1 + infl / 100));
  $('#cInflOut').innerHTML = infl ? `Cost becomes <b>${peso(nh.S)}</b> · tray <b>${pesoR(nh.trayR)}</b> · per head <b>${pesoR(nh.headR)}</b> · serving <b>${pesoR(nh.servingR)}</b>` : '<span class="mut">Type a % to see the effect of a price increase.</span>';
  const sc = num($('#cScale').value) || 0, sell = price || h.trayR;
  $('#cScaleOut').innerHTML = sc ? `Ingredients cost <b>${peso(Sv * sc)}</b> + trays ${peso(T * sc)} · sales ${peso(sell * sc)} · profit <b>${peso((sell - T - Sv) * sc)}</b>` : '';
  $('#cScaled').innerHTML = rows.map(x => `<div><span>${esc(itemName(x.id))}</span><b>${x.qty ? `${fq(+(x.qty * toTray * sc).toFixed(3))} ${esc(itemUnit(x.id))}` : '<span class="warn-t">qty?</span>'}</b></div>`).join('');
}
// Catch quantity/price typed the wrong way round (250 kg at ₱0.25/kg instead of 0.25 kg at ₱250/kg) before it reaches the ingredient list
function lineCheck(cell, id, qty, price, serves, editable) {
  const td = cell.closest('tr')?.querySelector('td'); if (!td) return;
  let el = td.querySelector('.lchk'); const u = itemUnit(id), perGuest = qty / (serves || 1);
  let msg = '';
  if (isBulkUnit(u) && qty && perGuest > 1.5) {
    msg = price && price < 5
      ? `Looks swapped: ${fq(qty)} ${esc(u)} at ₱${fq(price)}/${esc(u)}. ${editable ? `<button type="button" data-act="fixLine" data-item="${id}" data-mode="swap">Make it ${fq(price)} ${esc(u)} at ₱${fq(qty)}/${esc(u)}</button>` : ''}`
      : `${fq(qty)} ${esc(u)} for ${fq(serves)} guest${serves > 1 ? 's' : ''} is a lot. Grams? ${editable ? `<button type="button" data-act="fixLine" data-item="${id}" data-mode="g">Make it ${fq(qty / 1000)} ${esc(u)}</button>` : ''}`;
  } else if (isBulkUnit(u) && price && price < 5) msg = `₱${fq(price)} per ${esc(u)} looks low — the price is for a whole ${esc(u)}.`;
  if (!msg) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'lchk small'; td.appendChild(el); }
  if (el.dataset.m !== msg) { el.innerHTML = '' + msg; el.dataset.m = msg; }
}
ACT.fixLine = el => {
  const id = el.dataset.item, q = document.querySelector(`[name="q_${id}"]`), p = document.querySelector(`[name="p_${id}"]`); if (!q) return;
  const qty = num(q.value), price = num(p?.value);
  if (el.dataset.mode === 'swap' && p) { q.value = price; p.value = qty; p.dispatchEvent(new Event('input', { bubbles: true })); p.dispatchEvent(new Event('change', { bubbles: true })); }
  else q.value = +(qty / 1000).toFixed(4);
  q.dispatchEvent(new Event('input', { bubbles: true })); q.dispatchEvent(new Event('change', { bubbles: true }));
};
document.addEventListener('input', e => { if (e.target.closest('#costing') || e.target.closest('form[data-form="saveRecipe"]')) recalcCosting(); });
ACT.useSuggested = async el => {
  const v = num(el.dataset.v);
  if (!v || !confirm(`Set the tray price of this dish to ${peso(v)}?\n\nThis is the price shown on the catering menu and used for new event costing.`)) return;
  try { await db.update('dishes', { tray_price: v }, { id: el.dataset.id }); await loadMaster(); toast('Tray price updated'); refresh(); } catch (err) { toast(err.message, true); }
};
// Method & notes: saved when they leave the box
document.addEventListener('change', async e => {
  if (e.target.id !== 'recipeMethod') return;
  const id = e.target.dataset.dish;
  try { await ensureRecipe(id); await db.update('recipes', { method: e.target.value.trim() || null }, { dish_id: id }); toast('Method saved'); } catch (err) { toast(err.message, true); }
});
ACT.copyRecipe = async el => {
  const name = ($('#copyFrom')?.value || '').trim(), src = S.dishes.find(x => normName(x.name) === normName(name));
  if (!src) return toast('Pick a dish from the list.', true);
  const [from, mine] = await Promise.all([db.select('recipe_lines', { eq: { dish_id: src.id } }), db.select('recipe_lines', { cols: 'item_id', eq: { dish_id: el.dataset.id } })]);
  if (!from.length) return toast(`${src.name} has no recipe to copy.`, true);
  const have = new Set(mine.map(x => x.item_id)), add = from.filter(x => !have.has(x.item_id));
  if (!add.length) return toast('All of those ingredients are already here.');
  const [srcR] = await db.select('recipes', { cols: 'batch_serves', eq: { dish_id: src.id } });
  const [r] = await db.select('recipes', { cols: 'dish_id', eq: { dish_id: el.dataset.id } });
  if (!r) await db.insert('recipes', { dish_id: el.dataset.id, batch_serves: num(srcR?.batch_serves) || 10, status: 'draft' });
  await db.insert('recipe_lines', add.map(x => ({ dish_id: el.dataset.id, item_id: x.item_id, qty: x.qty })));
  toast(`${add.length} ingredient${add.length > 1 ? 's' : ''} copied from ${src.name} — adjust the quantities`); refresh();
};
// Printable recipe card (kitchen copy): ingredients at the chosen amount, method, cost summary
ACT.recipeCard = el => {
  const d = S.dishById[el.dataset.id], box = $('#costing'), serves = num(box.dataset.serves) || 1, sc = num($('#cScale').value) || 1;
  const rows = [...document.querySelectorAll('[data-linecost]')].map(c => { const id = c.dataset.linecost, q = document.querySelector(`[name="q_${id}"]`), pr = document.querySelector(`[name="p_${id}"]`);
    return { id, qty: (q ? num(q.value) : num(c.dataset.qty)) * sc, price: pr ? num(pr.value) : num(c.dataset.price) }; });
  const cost = rows.reduce((a, x) => a + x.qty * x.price, 0), price = num($('#cPrice').value) * sc, method = $('#recipeMethod')?.value ?? document.querySelector('.card .pre')?.textContent ?? '';
  const amt = serves > 1 ? `${fq(sc)} tray${sc === 1 ? '' : 's'} (${fq(sc * serves)} guests)` : `${fq(sc)} guest${sc === 1 ? '' : 's'}`;
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print the recipe card.', true);
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Recipe - ${esc(d.name)}</title><style>
   @page{size:A5;margin:10mm}body{font:11pt/1.4 Montserrat,Arial,sans-serif;color:#1b1f2a;margin:0}h1{font:italic 22pt 'Playfair Display',Georgia,serif;color:#14213f;margin:0}
   .m{color:#5b6170;font-size:9.5pt;margin:2px 0 10px}table{width:100%;border-collapse:collapse}td{padding:4px 0;border-bottom:.6pt solid #ddd}td.n{text-align:right;white-space:nowrap}
   h2{font-size:9pt;letter-spacing:.14em;text-transform:uppercase;color:#8a5a00;margin:14px 0 4px}.pre{white-space:pre-wrap}.c{display:flex;gap:16px;font-size:9.5pt;color:#5b6170;margin-top:12px;border-top:1pt solid #14213f;padding-top:6px}
   .bar{margin-bottom:8px}@media print{.bar{display:none}}</style></head><body>
   <div class="bar"><button onclick="print()">Print</button></div>
   <h1>${esc(d.name)}</h1><div class="m">${esc(d.category)} · ${esc(d.course)} · for ${amt}</div>
   <h2>Ingredients</h2><table>${rows.map(x => `<tr><td>${esc(itemName(x.id))}</td><td class="n">${fq(+x.qty.toFixed(3))} ${esc(itemUnit(x.id))}</td></tr>`).join('')}</table>
   ${method.trim() ? `<h2>Method</h2><div class="pre">${esc(method)}</div>` : ''}
   <div class="c"><span>Ingredient cost ${peso(cost)}</span>${price ? `<span>Price ${peso(price)}</span><span>Food cost ${(cost / price * 100).toFixed(1)}%</span>` : ''}<span>Printed ${esc(new Date().toLocaleDateString('en-US'))}</span></div></body></html>`);
  w.document.close();
};
// The recipe row is made the first time something is added — no separate "Start recipe" step
async function ensureRecipe(dishId) {
  const [r] = await db.select('recipes', { cols: 'dish_id', eq: { dish_id: dishId } }); if (r) return;
  await db.insert('recipes', { dish_id: dishId, batch_serves: num(document.querySelector(`[data-recipeserves="${dishId}"]`)?.value) || 10, status: 'draft' });
}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('#addRow') && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.closest('#addRow').querySelector('[data-act=addIng]').click(); } });
const canEditDish = () => canAny('head_chef', 'rnd_chef');
ACT.toggleDishEdit = () => { const f = document.getElementById('dishEdit'); if (f) { f.hidden = !f.hidden; if (!f.hidden) f.name.focus(); } };
FORMS.editDish = async (f, el) => {
  const name = f.name.trim().replace(/\s+/g, ' '), id = el.dataset.id;
  const clash = Object.values(S.dishById).find(x => x.id !== id && normName(x.name) === normName(name)); if (clash) return toast(`Another dish is already called "${clash.name}".`, true);
  const patch = { name, category: f.category.trim() || 'Others', course: f.course, tray_price: f.tray_price === '' ? null : num(f.tray_price) };
  if ('tier' in (S.dishById[id] || {})) patch.tier = f.tier || null;
  await db.update('dishes', patch, { id });
  await loadMaster(); toast('Dish saved'); refresh();
};
// Batch size: saved straight away (makes the recipe if there isn't one yet)
document.addEventListener('change', async e => {
  const d = e.target.dataset?.recipeserves; if (!d) return;
  try { const [r] = await db.select('recipes', { cols: 'dish_id', eq: { dish_id: d } });
    if (r) await db.update('recipes', { batch_serves: num(e.target.value) }, { dish_id: d }); else await ensureRecipe(d);
    toast('Saved'); refresh(); } catch (err) { toast(err.message, true); }
});
// Picking an ingredient in the add row fills in its unit and last price; a new name asks for a category
document.addEventListener('input', e => {
  if (!e.target.matches('[data-newitem]')) return;
  const row = e.target.closest('#addRow'), id = itemIdFromName(e.target.value), it = id && S.itemsById[id], typed = e.target.value.trim();
  const u = row.querySelector('[name=new_unit]'), p = row.querySelector('[name=new_price]'), cat = row.querySelector('.ncat'), hint = $('#addHint');
  if (it) { u.value = it.stock_unit || ''; u.readOnly = true; p.value = num(it.last_cost) || ''; cat.hidden = true;
    hint.innerHTML = `<b>${esc(it.name)}</b> · priced per ${esc(it.stock_unit)}. Changing the price here updates it for every recipe. To change its unit, use ✎ after adding.`; }
  else { if (u.readOnly) { u.value = ''; p.value = ''; } u.readOnly = false; cat.hidden = !typed;
    hint.innerHTML = typed ? `<b>${esc(typed)}</b> is new — it will be added to the ingredient list with this unit and price.` : 'Pick an ingredient and its unit and last price fill in. A new name is added to the ingredient list too.'; }
});
// Price typed in the table: live cost now, saved to the ingredient (all recipes) when they leave the box
document.addEventListener('input', e => {
  const m = /^p_(.+)$/.exec(e.target.name || ''); if (!m || !e.target.closest('form[data-form="saveRecipe"]')) return;
  const cell = document.querySelector(`[data-linecost="${m[1]}"]`); if (!cell) return; cell.dataset.price = num(e.target.value);
  const q = document.querySelector(`[name="q_${m[1]}"]`); cell.textContent = num(e.target.value) ? peso(num(q?.value) * num(e.target.value)) : '—';
  let total = 0; document.querySelectorAll('[data-linecost]').forEach(c => { const qq = document.querySelector(`[name="q_${c.dataset.linecost}"]`); total += num(qq?.value) * num(c.dataset.price); });
  const t = $('#recipeTotal'); if (t) t.innerHTML = recipeTotalText(total, num(t.dataset.tray), num(t.dataset.serves));
});
document.addEventListener('change', async e => {
  const m = /^p_(.+)$/.exec(e.target.name || ''); if (!m || !e.target.closest('form[data-form="saveRecipe"]')) return;
  if (e.target.value === '' || num(e.target.value) < 0) return toast('Enter a price of 0 or more.', true);
  try { await db.update('items', { last_cost: num(e.target.value) }, { id: m[1] }); S.itemsById[m[1]] && (S.itemsById[m[1]].last_cost = num(e.target.value)); toast(`Price saved for ${itemName(m[1])} (all recipes)`); }
  catch (err) { toast(err.message, true); }
});
FORMS.startRecipe = async (f, el) => { await db.insert('recipes', { dish_id: el.dataset.id, batch_serves: num(f.serves), status: 'draft' }); refresh(); };
FORMS.saveRecipe = async (f, el) => {
  for (const [k, v] of Object.entries(f).filter(([k]) => k.startsWith('q_'))) if (v !== '' && num(v) >= 0) await db.update('recipe_lines', { qty: num(v) }, { dish_id: el.dataset.id, item_id: k.slice(2) });
  toast('Saved'); refresh();
};
FORMS.newItem = async (f, el) => {
  const name = f.name.trim().replace(/\s+/g, ' ');
  if (itemIdFromName(name)) return toast('An item with that name exists already.', true);
  const row = { name, category: f.category.trim(), stock_unit: f.stock_unit.trim(), purchase_unit: f.purchase_unit.trim(), units_per_purchase: num(f.units_per_purchase) || 1, last_cost: num(f.last_cost) };
  let id;
  try { id = (await db.insert('items', row))[0]?.id; }
  catch (err) {   // same name as an item that was switched off earlier → switch it back on with these details
    if (!/duplicate|unique/i.test(err.message || '')) throw err;
    const [old] = await db.select('items', { cols: 'id,active', eq: { name } });
    if (!old) throw new Error('An item with that name exists already.');
    id = (await db.update('items', { ...row, active: true }, { id: old.id }))[0]?.id;
  }
  const qty = num(el?.dataset.qty);
  if (id && el?.dataset.dish && qty > 0) { await db.upsert('recipe_lines', { dish_id: el.dataset.dish, item_id: id, qty }, 'dish_id,item_id'); delete el.dataset.qty; }
  await loadMaster(); toast(qty > 0 ? `${name} added to the list and to this recipe` : `${name} added to the ingredient list`); refresh();
};
ACT.addIng = async el => {
  const f = formData(el.closest('form')), typed = (f.new_item || '').trim().replace(/\s+/g, ' '), dish = el.dataset.id, qty = num(f.new_qty);
  if (!typed) return toast('Type or pick an ingredient.', true);
  if (qty < 0) return toast('Quantity cannot be negative.', true);
  let item = itemIdFromName(typed);
  if (!item) { const g = itemGuess(typed); if (g && confirm(`"${typed}" isn't on the ingredient list.\n\nDid you mean "${g.name}" (${g.stock_unit})?\n\nOK = use ${g.name} · Cancel = add "${typed}" as a new ingredient`)) item = g.id; }
  const price = f.new_price === '' || f.new_price == null ? null : num(f.new_price);
  if (price !== null && price < 0) return toast('Price cannot be negative.', true);
  if (!item) {   // new ingredient, made right here with the unit and price typed
    const unit = (f.new_unit || '').trim(); if (!unit) return toast(`Enter the unit for ${typed} (kg, g, L, pc…).`, true);
    const row = { name: typed, category: (f.new_cat || '').trim() || 'Others', stock_unit: unit, purchase_unit: unit, units_per_purchase: 1, last_cost: price || 0 };
    try { item = (await db.insert('items', row))[0]?.id; }
    catch (err) {
      if (!/duplicate|unique/i.test(err.message || '')) throw err;   // switched off earlier → back on with these details
      const [old] = await db.select('items', { cols: 'id', eq: { name: typed } }); if (!old) throw err;
      item = (await db.update('items', { ...row, active: true }, { id: old.id }))[0]?.id || old.id;
    }
    await loadMaster();
  } else if (price !== null && price !== num(S.itemsById[item]?.last_cost)) {
    await db.update('items', { last_cost: price }, { id: item }); await loadMaster();
  }
  await ensureRecipe(dish);
  try { await db.upsert('recipe_lines', { dish_id: dish, item_id: item, qty }, 'dish_id,item_id'); } catch (err) { return toast(qtyErr(err), true); }
  toast(qty ? `${itemName(item)} added` : `${itemName(item)} listed — fill in the quantity later`); await refresh();
  document.querySelector('[data-newitem]')?.focus();
};
ACT.editIng = async el => { const r = document.getElementById('ie_' + el.dataset.item); if (r) r.hidden = !r.hidden; };
ACT.saveIng = async el => {
  const f = formData(el.closest('form')), id = el.dataset.item, dish = el.dataset.dish, it = S.itemsById[id];
  let swap = (f['e_swap_' + id] || '').trim(), name = (f['e_name_' + id] || '').trim().replace(/\s+/g, ' ');
  const unit = (f['e_unit_' + id] || '').trim(), cost = f['e_cost_' + id];
  if (swap && (normName(swap) === normName(it?.name) || normName(swap) === normName(name))) swap = '';   // same ingredient: just save the edits
  let to = null;
  if (swap) {
    to = itemIdFromName(swap);
    if (!to) { const g = itemGuess(swap); if (g && g.id !== id && confirm(`"${swap}" isn't on the ingredient list.\n\nReplace with "${g.name}" (${g.stock_unit}) in this recipe?`)) to = g.id; }
    if (!to) {   // not an ingredient yet: most likely they meant to rename this one
      if (!confirm(`There's no ingredient called "${swap}".\n\nRename "${it?.name || 'this ingredient'}" to "${swap}" instead?\n(Unit and price changes are saved too. The new name shows in every recipe.)`))
        return toast('Nothing saved. To only change the name, unit or price, leave "Replace with" empty.', true);
      name = swap;
    }
    if (to === id) to = null;
  }
  if (to) {
    const qty = num(f['q_' + id]) || num((await db.select('recipe_lines', { eq: { dish_id: dish, item_id: id } }))[0]?.qty);
    await db.upsert('recipe_lines', { dish_id: dish, item_id: to, qty }, 'dish_id,item_id');
    await db.remove('recipe_lines', { dish_id: dish, item_id: id });
    toast(`Replaced with ${itemName(to)}`); return refresh();
  }
  if (!name || !unit) return toast('Name and unit cannot be empty.', true);
  const other = itemIdFromName(name); if (other && other !== id) return toast('Another ingredient already has that name. Use "Replace with" instead.', true);
  const patch = { name, stock_unit: unit };
  if (it && it.purchase_unit === it.stock_unit && num(it.units_per_purchase) === 1) patch.purchase_unit = unit;
  if (cost !== '' && cost != null) { if (num(cost) < 0) return toast('Price cannot be negative.', true); patch.last_cost = num(cost); }
  if (it && 'unit_g' in it) {
    const ug = f['e_ug_' + id], gc = f['e_gc_' + id], cy = f['e_cy_' + id];
    patch.unit_g = ug === '' || ug == null ? null : num(ug) || null;
    patch.g_per_ml = gc === '' || gc == null ? null : (num(gc) / 240) || null;
    const ny = cy === '' || cy == null ? null : Math.min(1, Math.max(0.06, num(cy) / 100));
    if (ny !== (it.cooked_yield == null ? null : num(it.cooked_yield))) { patch.cooked_yield = ny; patch.yield_estimate = ny == null; }
  }
  await db.update('items', patch, { id });
  await loadMaster(); toast('Ingredient saved'); refresh();
};
ACT.rmIng = async el => { await db.remove('recipe_lines', { dish_id: el.dataset.dish, item_id: el.dataset.item }); refresh(); };
ACT.verify = async el => { const f = formData(el.closest('form'));
  const blank = Object.entries(f).filter(([k, v]) => k.startsWith('q_') && !(num(v) > 0)).map(([k]) => itemName(k.slice(2)));
  if (blank.length) return toast(`Fill in the quantity for ${blank.join(', ')} before verifying.`, true);
  await FORMS.saveRecipe(f, el.closest('form')); await db.rpc('verify_recipe', { p_dish: el.dataset.id }); toast('Recipe verified — it will now be used for purchase requests'); refresh(); };


/* ================= PASTE A RECIPE (kitchen writes it the usual way; the app reads it) =================
   Lines like "Cane Vinegar - 2 1/2 cups", "50g - oxtail", "3 whole chickens", "Makes: 11-12 orders".
   Cups and spoons are US (1 cup = 240 ml). Ranges: ingredients take the high end, yields the low end.
   Words like "cooked" mark cooked weight; the app buys raw using the ingredient's cooked yield. */
const PR_NUM = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?`;
const PR_RANGE = new RegExp(String.raw`(${PR_NUM})(?:\s*(?:-|–|to)\s*(${PR_NUM}))?`);
const prNum = s => { s = String(s).trim(); let m; if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3]; if ((m = s.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2]; return parseFloat(s); };
const PR_UNITS = [[/^(kgs?|kilos?|kilograms?)$/, 'g', 1000], [/^(g|gr|grams?|gms?)$/, 'g', 1], [/^(l|ltrs?|liters?|litres?)$/, 'ml', 1000], [/^(ml|milliliters?|millilitres?)$/, 'ml', 1],
  [/^(cups?|c)$/, 'ml', 240], [/^(tbsps?|tablespoons?|tbs)$/, 'ml', 15], [/^(tsps?|teaspoons?)$/, 'ml', 5],
  [/^(pcs?|pieces?|whole|wholes|heads?|cloves?|bunch(es)?|bundles?|packs?|packets?|cans?|bottles?|sachets?|eggs?|leaves|leaf|sticks?|stalks?|slices?|thumbs?)$/, 'pc', 1]];
const prUnit = w => { const x = String(w || '').toLowerCase().replace(/\.$/, ''); for (const [re, k, f] of PR_UNITS) if (re.test(x)) return { k, f, word: x }; return null; };
// grams per ml and grams per piece when the ingredient doesn't say: standard kitchen figures, shown as estimates
const PR_DENS = [[/brown sugar|muscovado/, 0.83], [/sugar/, 0.85], [/cracked.*pepper|pepper.*cracked/, 0.4], [/pepper|paminta/, 0.5], [/salt|asin/, 1.2], [/vinegar|suka/, 1.01],
  [/soy|toyo/, 1.17], [/fish sauce|patis/, 1.2], [/oyster sauce/, 1.25], [/oil|mantika/, 0.92], [/honey/, 1.42], [/ketchup|catsup|banana sauce/, 1.1], [/mayo/, 0.95], [/butter|margarine/, 0.96],
  [/flour|harina/, 0.53], [/corn ?starch|cornstarch|gawgaw/, 0.54], [/coconut (milk|cream)|gata/, 1.0], [/milk|cream|evap/, 1.03], [/garlic|ginger|luya|bawang/, 0.9], [/aji|seasoning|msg|powder|granules/, 0.6],
  [/water|broth|stock|juice/, 1.0]];
const PR_PCG = [[/whole chicken/, 1200], [/\beggs?\b|itlog/, 60], [/laurel|bay leaf/, 0.2], [/garlic|bawang/, 40], [/onion|sibuyas/, 150], [/tomato|kamatis/, 100], [/calamansi/, 15],
  [/chil(i|e)|sili/, 5], [/lemongrass|tanglad/, 15], [/ginger|luya/, 25], [/potato|patatas/, 180], [/carrot/, 120], [/eggplant|talong/, 150]];
const prGuess = (list, name) => { const n = String(name || '').toLowerCase(); for (const [re, v] of list) if (re.test(n)) return v; return null; };
// one parsed line → quantity in the ingredient's own unit
function prConvert(it, qty, u, name) {
  const su = String(it.stock_unit || '').toLowerCase(), tm = su === 'kg' ? 1000 : su === 'g' ? 1 : 0, tv = su === 'l' ? 1000 : su === 'ml' ? 1 : 0;
  if (qty == null) return { q: null, note: 'quantity missing', est: true };
  if (!u) u = { k: 'pc', f: 1, word: '' };
  const base = qty * u.f, d = num(it.g_per_ml) || prGuess(PR_DENS, it.name || name), dEst = !num(it.g_per_ml);
  let pg = num(it.unit_g) || prGuess(PR_PCG, (it.name || name) + (/clove/.test(u.word) ? ' clove' : ''));
  if (/clove/.test(u.word) && /garlic|bawang/i.test(it.name || name)) pg = 5;
  const pgEst = !num(it.unit_g);
  let g = null, ml = null, pc = null, est = false, how = '';
  if (u.k === 'g') g = base;
  if (u.k === 'ml') { ml = base; if (u.f !== 1 && u.f !== 1000) how = `${fq(qty)} ${u.word} = ${fq(ml)} ml`; }
  if (u.k === 'pc') pc = base;
  if (tm) {                       // ingredient counted by weight
    if (g == null && ml != null) { if (!d) return { q: null, note: 'needs grams per cup', est: true }; g = ml * (d || 1); est = dEst; how += `${how ? ' ≈ ' : ''}${fq(Math.round(g))} g`; }
    if (g == null && pc != null) { if (!pg) return { q: null, note: 'needs weight per piece', est: true }; g = pc * pg; est = pgEst; how = `${fq(pc)} pc × ${fq(pg)} g`; }
    return { q: +(g / tm).toFixed(4), note: how, est };
  }
  if (tv) {                       // counted by volume
    if (ml == null && g != null) { if (!d) return { q: null, note: 'needs grams per cup', est: true }; ml = g / d; est = dEst; how = `${fq(g)} g ≈ ${fq(Math.round(ml))} ml`; }
    if (ml == null && pc != null) { if (!pg || !d) return { q: null, note: 'needs weight per piece', est: true }; ml = pc * pg / d; est = true; }
    if (d) { how += `${how ? ' ' : ''}≈ ${fq(Math.round(ml * d))} g`; est = est || dEst; }
    return { q: +(ml / tv).toFixed(4), note: how, est };
  }
  // counted by the piece (pc, pack, can…)
  if (pc != null) {   // pieces into a counted unit: only the same kind (pc → pc, pack → pack); leaves into packs needs the cook
    const same = /^(pc|pcs|piece)$/.test(su) || (u.word && u.word.replace(/s$/, '') === su.replace(/s$/, ''));
    return same ? { q: pc, note: '', est: false } : { q: null, note: `${fq(pc)} ${u.word || 'pc'}: how much is that in ${su}? Or change the ingredient's unit to pc`, est: true };
  }
  if (!pg) return { q: null, note: `needs weight per ${su || 'piece'}`, est: true };
  const gg = g != null ? g : ml * (d || 1);
  return { q: +(gg / pg).toFixed(3), note: `${fq(Math.round(gg))} g ÷ ${fq(pg)} g per ${su}`, est: pgEst || (g == null && dEst) };
}
function parseRecipeText(text) {
  const out = { name: '', makes: null, makesUnit: '', cookedAll: false, lines: [] };
  for (let raw of String(text || '').split(/\r?\n/)) {
    let s = raw.replace(/[•·*]/g, ' ').replace(/\s+/g, ' ').trim(); if (!s) continue;
    let m;
    if ((m = s.match(/^recipe(?: name)?\s*:?\s*(.*)$/i))) { if (m[1]) out.name = m[1].replace(/^\d+\.\s*/, ''); continue; }
    if ((m = s.match(/^(?:makes|yield|yields|portions?|serves|orders?)\b\s*:?\s*(.+)$/i)) || (m = s.match(/^(.*\d.*)\b(?:orders?)\s*yield$/i))) {
      const r = m[1].match(PR_RANGE); if (r) { out.makes = Math.min(prNum(r[1]), r[2] ? prNum(r[2]) : Infinity); const w = m[1].slice(m[1].indexOf(r[0]) + r[0].length).trim().split(' ')[0].toLowerCase(); out.makesUnit = prUnit(w) ? w : /order|serving|pax|guest/.test(w) || !w ? 'orders' : w; }
      continue; }
    if (/^portioning\b/i.test(s)) { out.cookedAll = out.cookedAll || /cooked/i.test(s); out.perOrder = true; continue; }
    if ((m = s.match(/^dish\s*:\s*(.+)$/i))) { out.name = out.name || m[1].split(/\s[-–]\s/)[0].trim(); out.cookedAll = out.cookedAll || /cooked/i.test(m[1]); continue; }
    const cooked = /\bcooked\b/i.test(s);
    let paren = (s.match(/\(([^)]*)\)/g) || []).join(' ').toLowerCase();
    s = s.replace(/\([^)]*\)/g, ' ').replace(/\b(approx(imately)?\.?|about|around|cooked( weight)?)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    let name = '', qtyPart = '';
    const parts = s.split(/\s+[-–:]\s+|\s+[-–]$|^[-–]\s+/).filter(Boolean);
    if (parts.length >= 2) { const iq = PR_RANGE.test(parts[1]) && /^\s*\d/.test(parts[1]) ? 1 : /^\s*\d/.test(parts[0]) ? 0 : 1; qtyPart = parts[iq]; name = parts.filter((_, i) => i !== iq).join(' - '); }
    else if ((m = s.match(new RegExp(String.raw`^(${PR_NUM}(?:\s*(?:-|–|to)\s*(?:${PR_NUM}))?)\s*([a-zA-Z]+\.?)?\s+(.+)$`)))) { const u = prUnit(m[2]); qtyPart = m[1] + (u ? ' ' + m[2] : ''); name = (u ? '' : (m[2] || '') + ' ') + m[3]; }
    else { if (!out.name && !out.lines.length) out.name = s.replace(/^\d+\.\s*/, ''); else if (/^\d+\.\s/.test(s)) out.name = out.name || s.replace(/^\d+\.\s*/, ''); continue; }
    name = name.replace(/^\d+\.\s*/, '').trim();
    const r = qtyPart.match(PR_RANGE), after = r ? qtyPart.slice(qtyPart.indexOf(r[0]) + r[0].length).trim() : '';
    const qty = r ? (r[2] ? Math.max(prNum(r[1]), prNum(r[2])) : prNum(r[1])) : null;
    let u = prUnit(after.split(' ')[0]) || (paren.match(/\btsp\b|teaspoon/) ? prUnit('tsp') : paren.match(/\btbsp\b|tablespoon/) ? prUnit('tbsp') : null);
    if (!u && /^(\d+(\.\d+)?)(kg|g|ml|l)$/i.test(qtyPart.replace(/\s/g, ''))) u = prUnit(qtyPart.replace(/\s/g, '').replace(/^[\d.]+/, ''));
    out.lines.push({ written: raw.trim(), name, qty, u, cooked, cookedAll: out.cookedAll });
  }
  if (out.perOrder && out.makes == null) { out.makes = 1; out.makesUnit = 'orders'; }   // a portioning sheet is for one order
  return out;
}
function prMatch(name) {
  const id = itemIdFromName(name); if (id) return id;
  const n = normName(name), plural = n.replace(/s$/, '');
  const exact = S.items.find(i => normName(i.name) === plural || normName(i.name).replace(/s$/, '') === plural); if (exact) return exact.id;
  return itemGuess(name)?.id || null;
}
function pastePreview(dishId) {
  const P = S.paste; if (!P) return '';
  const isPrep = !!prepItemOf(dishId);
  const rows = P.lines.map((l, i) => {
    const id = l.item || prMatch(l.name), it = id ? S.itemsById[id] : null;
    const c = it ? prConvert(it, l.qty, l.u, l.name) : { q: l.qty, note: 'new ingredient', est: false };
    // a new ingredient: liquids in L; spices, sugar and other dry things measured by the spoon or cup go in kg
    const liquid = /vinegar|suka|soy|toyo|sauce|patis|oil|milk|water|juice|broth|stock|cream|wine|syrup|gata|honey/i.test(l.name);
    const dryMl = !it && l.u?.k === 'ml' && !liquid, dd = prGuess(PR_DENS, l.name) || 0.6;
    const unit = it ? it.stock_unit : (l.u?.k === 'g' || dryMl ? 'kg' : l.u?.k === 'ml' ? 'L' : 'pc');
    const q = it ? c.q : (l.qty == null ? null : l.u?.k === 'g' ? +(l.qty * l.u.f / 1000).toFixed(4) : dryMl ? +(l.qty * l.u.f * dd / 1000).toFixed(4) : l.u?.k === 'ml' ? +(l.qty * l.u.f / 1000).toFixed(4) : l.qty);
    if (dryMl && l.qty != null) c.note = `${fq(l.qty)} ${l.u.word} ≈ ${fq(Math.round(l.qty * l.u.f * dd * 10) / 10)} g`, c.est = true;
    return `<tr class="${it ? '' : 'pp-new'}"><td class="small">${esc(l.written)}</td>
      <td><input name="pn_${i}" value="${esc(it ? it.name : l.name)}" list="dl-items" autocomplete="off">${it ? '' : '<div class="small warn-t">New ingredient: pick the unit and category</div>'}</td>
      <td class="nowrap"><input name="pq_${i}" type="number" step="any" min="0" value="${q ?? ''}" class="qty${q == null ? ' need' : ''}"> ${it ? esc(unit) : `<input name="pu_${i}" value="${esc(unit)}" list="dl-units" class="qty">`}
        ${it ? '' : `<input name="pc_${i}" list="dl-cats" placeholder="Category" class="qty" value="${/pepper|salt|laurel|bay|spice|powder|seasoning|aji|sauce|vinegar|soy/i.test(l.name) ? 'Condiments & spices' : ''}">`}</td>
      <td class="small">${c.note ? esc(c.note) : ''}${c.est ? ' <span class="chip warn">estimate</span>' : ''}</td>
      <td><label class="small"><input type="checkbox" name="pk_${i}" ${l.cooked || (l.cookedAll && it && !it.prep_dish && (it.cooked_yield || /meat|beef|pork|poultry|chicken|seafood|fish/i.test(it.category + ' ' + it.name))) ? 'checked' : ''}> cooked</label><input type="hidden" name="pw_${i}" value="${esc(l.written)}"></td></tr>`; }).join('');
  const mk = P.makes;
  // house rule: 1 to 1.2 kg raw protein feeds 10 guests → about 120 g per guest
  const PROT = /poultry|meat|beef|pork|seafood|chicken|fish/i, protKg = P.lines.reduce((a, l) => { const id = l.item || prMatch(l.name), it = id && S.itemsById[id]; if (!it || !PROT.test(it.category + ' ' + it.name)) return a;
    const c = prConvert(it, l.qty, l.u, l.name), su = String(it.stock_unit).toLowerCase(); return a + (c.q == null ? 0 : su === 'kg' ? c.q : su === 'g' ? c.q / 1000 : num(it.unit_g) ? c.q * num(it.unit_g) / 1000 : 0); }, 0);
  const guessGuests = protKg > 0 ? Math.max(1, Math.round(protKg / 0.12)) : mk ? Math.round(mk * HOUSE.pax / HOUSE.servingsPerTray) : '';
  return `<form data-form="pasteSave" data-id="${dishId}" class="mt">
    <div class="grid">${isPrep ? `<label>One batch makes<input name="makes" type="number" step="any" min="0" value="${mk ?? ''}" placeholder="e.g. 5"> <span class="small mut">${esc(S.itemsById[prepItemOf(dishId)]?.stock_unit || 'kg')} of ${esc(S.itemsById[prepItemOf(dishId)]?.name || '')}</span></label>`
      : `<label>Restaurant orders one batch makes<input name="makes" type="number" step="any" min="0" value="${mk ?? ''}" placeholder="e.g. 11"></label>
         <label>Buffet guests one batch serves<input name="guests" type="number" step="any" min="0" value="${guessGuests}" placeholder="guests"></label>`}</div>
    ${isPrep ? '' : `<p class="small mut">${protKg > 0 ? `Guests follow the house rule: ${fq(Math.round(protKg * 100) / 100)} kg raw protein at about 120 g per guest (1 to 1.2 kg feeds 10). Saucy boneless dishes go further (100 g per guest); bone-heavy cuts less (150 g).` : 'No meat or seafood found, so guests follow the restaurant orders (1 order ≈ a third of a 10-guest tray).'} Change it if needed.</p>`}
    <div class="tw"><table class="pp"><thead><tr><th>As written</th><th>Ingredient</th><th>Qty in the ingredient's unit</th><th>How it was worked out</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small mut">Cups and spoons are US (1 cup = 240 ml). Estimates use standard weights until the ingredient has its own. "Cooked" lines are cooked weight; purchasing buys the raw weight using the ingredient's cooked yield.</p>
    <div class="row end"><button type="button" class="ghost" data-act="pasteCancel">Cancel</button><button class="pri">Save as this recipe</button></div></form>`;
}
const prepItemOf = dishId => S.items.find(i => i.prep_dish === dishId)?.id || null;
ACT.pasteRead = async el => {
  const t = document.getElementById('pasteText')?.value || ''; const P = parseRecipeText(t);
  if (!P.lines.length) return toast('No ingredient lines found. Write one per line, e.g. "Garlic - 150g".', true);
  S.paste = P; document.getElementById('pastePrev').innerHTML = pastePreview(el.dataset.id) + itemDatalist()
    + `<datalist id="dl-cats">${[...new Set(S.items.map(i => i.category))].sort().map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
};
ACT.pasteCancel = () => { S.paste = null; const p = document.getElementById('pastePrev'); if (p) p.innerHTML = ''; };
FORMS.pasteSave = async (f, el) => {
  const dish = el.dataset.id, P = S.paste; if (!P) return;
  const rows = [];
  for (let i = 0; i < P.lines.length; i++) {
    const name = (f['pn_' + i] || '').trim().replace(/\s+/g, ' '); if (!name) continue;
    let id = itemIdFromName(name) || prMatch(name);
    if (!id) {
      const unit = (f['pu_' + i] || '').trim(); if (!unit) return toast(`Pick a unit for ${name}.`, true);
      const row = { name, category: (f['pc_' + i] || '').trim() || 'Others', stock_unit: unit, purchase_unit: unit, units_per_purchase: 1, last_cost: 0 };
      try { id = (await db.insert('items', row))[0]?.id; } catch (err) {
        if (!/duplicate|unique/i.test(err.message || '')) throw err;
        const [old] = await db.select('items', { cols: 'id', eq: { name } }); id = old?.id; if (id) await db.update('items', { active: true }, { id }); }
    }
    if (!id) continue;
    const ex = rows.find(r => r.item_id === id), qty = f['pq_' + i] === '' ? 0 : num(f['pq_' + i]);
    if (ex) { ex.qty += qty; ex.as_written += ' + ' + f['pw_' + i]; continue; }
    rows.push({ dish_id: dish, item_id: id, qty, cooked: !!f['pk_' + i], as_written: (f['pw_' + i] || '').slice(0, 200) });
  }
  if (!rows.length) return toast('Nothing to save.', true);
  const old = await db.select('recipe_lines', { cols: 'item_id', eq: { dish_id: dish } });
  if (old.length && !confirm(`Replace the ${old.length} ingredient${old.length > 1 ? 's' : ''} in this recipe with the ${rows.length} you pasted?`)) return;
  await ensureRecipe(dish);
  const isPrep = !!prepItemOf(dish), makes = num(f.makes), guests = num(f.guests);
  const patch = { status: 'draft', verified_by: null, verified_at: null };
  if (isPrep && makes > 0) patch.batch_serves = makes;
  if (!isPrep && makes > 0) { patch.orders_per_batch = makes; if (guests > 0) patch.batch_serves = guests; }
  else if (!isPrep && guests > 0) patch.batch_serves = guests;
  await db.update('recipes', patch, { dish_id: dish });
  await db.remove('recipe_lines', { dish_id: dish });
  for (const r of rows) await db.insert('recipe_lines', r);
  S.paste = null; await loadMaster(); toast(`Recipe saved: ${rows.length} ingredients${rows.some(r => !r.qty) ? ' (some quantities still empty)' : ''}`); refresh();
};
// Prep recipe: the dish becomes an ingredient other recipes can use (Kare-Kare Sauce, garlic paste, marinades)
// A prep recipe that is not sold: no POS, no daily count, not on catering menus (sold_as empty)
FORMS.newPrep = async f => {
  const name = f.name.trim().replace(/\s+/g, ' '), unit = f.unit || 'kg', makes = num(f.makes);
  if (!name) return toast('Type the name.', true);
  let id = S.dishes.find(d => d.name.toLowerCase() === name.toLowerCase())?.id;
  if (!id) id = (await db.insert('dishes', { name, category: 'Prep (made in-house)', course: 'Main', sold_as: [] }))[0].id;
  const row = { name, category: 'Prep (made in-house)', stock_unit: unit, purchase_unit: unit, units_per_purchase: 1, last_cost: 0, prep_dish: id };
  try { await db.insert('items', row); } catch (err) {
    if (!/duplicate|unique/i.test(err.message || '')) throw err;
    const [old] = await db.select('items', { cols: 'id', eq: { name } }); if (old) await db.update('items', { prep_dish: id, active: true }, { id: old.id }); }
  const [r] = await db.select('recipes', { cols: 'dish_id', eq: { dish_id: id } });
  if (!r) await db.insert('recipes', { dish_id: id, batch_serves: makes > 0 ? makes : 1, status: 'draft' });
  else if (makes > 0) await db.update('recipes', { batch_serves: makes }, { dish_id: id });
  await loadMaster(); toast(`${name} created. Paste its ingredients.`); location.hash = `#/c/recipe/${id}`;
};
ACT.makePrep = async el => {
  const d = S.dishById[el.dataset.id]; if (!d) return;
  const unit = (prompt(`${d.name} will be an ingredient other recipes can use.\n\nWhat unit is it measured in? (kg, L or pc)`, 'kg') || '').trim(); if (!unit) return;
  const row = { name: d.name, category: 'Prep (made in-house)', stock_unit: unit, purchase_unit: unit, units_per_purchase: 1, last_cost: 0, prep_dish: d.id };
  try { await db.insert('items', row); } catch (err) {
    if (!/duplicate|unique/i.test(err.message || '')) throw err;
    const [old] = await db.select('items', { cols: 'id', eq: { name: d.name } }); if (old) await db.update('items', { prep_dish: d.id, active: true }, { id: old.id }); }
  await ensureRecipe(d.id); await loadMaster(); toast(`${d.name} can now be used as an ingredient. Set how much one batch makes.`); refresh();
};
// Restaurant orders per batch, and a prep recipe's batch yield: saved straight away
document.addEventListener('change', async e => {
  const d = e.target.dataset?.ordersbatch || e.target.dataset?.prepmakes; if (!d) return;
  const v = num(e.target.value); if (!(v > 0)) return toast('Enter a number above 0.', true);
  try { await ensureRecipe(d); await db.update('recipes', e.target.dataset.ordersbatch ? { orders_per_batch: v } : { batch_serves: v }, { dish_id: d }); toast('Saved'); } catch (err) { toast(err.message, true); }
});

/* ================= INQUIRIES (from the website) ================= */
const BK_STATUS = { new: 'New', contacted: 'Contacted', quoted: 'Quoted', won: 'Won', lost: 'Lost', spam: 'Spam' };
const BK_TONE = { new: 'info', contacted: 'warn', quoted: 'warn', won: 'ok', lost: 'mut', spam: 'mut' };
const BK_KIND = { package: 'Package', custom: 'Custom menu', tray: 'Food trays', corporate: 'Corporate lead' };
const COURSE_OF = { soup: 'Soup', appetizer: 'Appetizer', chicken: 'Chicken', pork: 'Pork', beef: 'Beef', fish: 'Fish / seafood', veg: 'Vegetables', pasta: 'Pasta / noodles', dessert: 'Dessert', drinks: 'Drinks', rice: 'Rice' };
routes['c/inquiries'] = async arg => {
  const tab = arg || 'open';
  const rows = await db.select('bookings', { cols: 'id,ref,website_ref,kind,status,received_at,client_name,phone,event_date,pax,event_type,event_id', order: [['received_at', false]], limit: 300 });
  const groups = { open: ['new', 'contacted', 'quoted'], won: ['won'], closed: ['lost', 'spam'], all: null };
  const isOpen = r => groups.open.includes(r.status), past = r => isOpen(r) && r.event_date && r.event_date < today();
  const list = rows.filter(r => (!groups[tab] || groups[tab].includes(r.status)) && !(tab === 'open' && past(r)));
  const gone = tab === 'open' ? rows.filter(past) : [];
  const nNew = rows.filter(r => r.status === 'new').length;
  const tabs = [['open', `Open${nNew ? ` (${nNew} new)` : ''}`], ['won', 'Won'], ['closed', 'Lost / spam'], ['all', 'All']];
  // How inquiries turn out: last 60 days, by kind (only the ones that are decided: won or lost)
  const since = addDays(today(), -60), recent = rows.filter(r => r.received_at && mnlParts(r.received_at)[0] >= since && r.status !== 'spam');
  const rate = arr => { const w = arr.filter(r => r.status === 'won').length, l = arr.filter(r => r.status === 'lost').length; return { n: arr.length, w, l, open: arr.length - w - l }; };
  const all = rate(recent), byKind = Object.keys(BK_KIND).map(k => [BK_KIND[k], rate(recent.filter(r => r.kind === k))]).filter(([, x]) => x.n);
  const pct = x => x.w + x.l ? Math.round(100 * x.w / (x.w + x.l)) + '%' : '–';
  const waited = r => { const h = Math.floor((Date.now() - new Date(r.received_at)) / 36e5); return h < 1 ? 'just now' : h < 48 ? `waiting ${h} h` : `waiting ${Math.floor(h / 24)} days`; };
  const item = (b, btns) => `${btns ? '<div class="bk-past">' : ''}<a class="li" href="#/c/inquiry/${b.id}"><div class="li-date"><b>${b.event_date ? esc(fmtD(b.event_date).split(',')[0]) : '—'}</b><span>${b.event_date ? esc(fmtD(b.event_date).split(',').slice(1).join(',')) : 'no date'}</span></div>
      <div class="li-main"><b>${esc(b.client_name || 'No name')}${b.event_type ? ' · ' + esc(b.event_type) : ''}</b><span class="mut small">${esc(BK_KIND[b.kind] || 'Inquiry')}${b.pax ? ' · ' + b.pax + ' guests' : ''} · received ${esc(fmtT(b.received_at))}${b.event_id ? ' · event made' : ''}</span>
      ${b.status === 'new' ? `<span class="bk-wait${Date.now() - new Date(b.received_at) > 6 * 36e5 ? ' late' : ''}">No reply yet · ${waited(b)}</span>` : ''}</div>
      ${chip(BK_STATUS[b.status], BK_TONE[b.status])}</a>
      ${btns ? `<div class="bk-btns"><button type="button" class="sm pri" data-act="bkSet" data-id="${b.id}" data-st="won">We got it</button><button type="button" class="sm ghost" data-act="bkSet" data-id="${b.id}" data-st="lost">Lost</button></div></div>` : ''}`;
  return `<h1>Inquiries</h1><p class="lede">Bookings and quote requests sent from romualdos.ph. Turn one into an event to plan the menu and purchasing.</p>
   ${all.n ? `<div class="bk-rate"><div><b>${all.n}</b><span>inquiries, last 60 days</span></div><div><b>${all.w}</b><span>won</span></div><div><b>${all.l}</b><span>lost</span></div><div><b>${pct(all)}</b><span>win rate</span></div>
     <p class="small mut">${byKind.map(([k, x]) => `${esc(k)}: ${x.w} of ${x.n} won${x.open ? ` (${x.open} still open)` : ''}`).join(' · ')}. An inquiry turns Won by itself when its event is confirmed.</p></div>` : ''}
   <div class="seg">${tabs.map(([k, l]) => `<a href="#/c/inquiries/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
   ${gone.length ? `<section class="card bk-gone"><h2>The date has passed. Did we get these?</h2><p class="small mut">Tap one so the win rate stays true.</p><div class="list">${gone.map(b => item(b, true)).join('')}</div></section>` : ''}
   ${list.length ? `<div class="list">${list.map(b => item(b)).join('')}</div>` : '<div class="empty">Nothing here.</div>'}`;
};
ACT.bkSet = async el => {
  try { await db.update('bookings', { status: el.dataset.st, handled_by: S.user.id }, { id: el.dataset.id }); toast(el.dataset.st === 'won' ? 'Marked won' : 'Marked lost'); refresh(); } catch (err) { toast(err.message, true); }
};
routes['c/inquiry'] = async id => {
  const [b] = await db.select('bookings', { eq: { id } }); if (!b) return '<div class="card">Inquiry not found.</div>';
  const p = b.payload || {}, c = p.customer || {}, ev = p.event || {}, pl = p.plan || {}, es = p.estimate || {}, k = p.corp || {};
  const canAct = can('catering', 'event_specialist', 'manager');
  const items = (p.items || []).filter(i => i.dish);
  const row = (l, v) => v ? `<tr><td class="mut">${l}</td><td>${v}</td></tr>` : '';
  let G = null;
  if (eventAdmin() && b.quote && canPrice() && pl.kind !== 'tray' && items.length) { G = await priceFloor(items, b.quote.pax || ev.pax).catch(() => null); (S.qGuard ||= {})[b.id] = G ? { floor: G.floor, ph: quotePerHead(b.quote), n: G.priced.length } : null; }
  const plan = pl.kind === 'package' ? `${esc(pl.packageName || 'Package')}${canBill() && num(pl.pricePerHead) ? ` · ${peso(pl.pricePerHead)} per head` : ''}` : esc(BK_KIND[pl.kind] || pl.kind || '');
  return `<div class="row"><a href="#/c/inquiries" class="back">‹ Inquiries</a></div>
  <div class="row"><h1>${esc(b.client_name || 'Inquiry')}</h1>${chip(BK_STATUS[b.status], BK_TONE[b.status])}</div>
  <p class="lede">${esc(b.ref)}${b.website_ref ? ' · website ref ' + esc(b.website_ref) : ''} · received ${esc(fmtT(b.received_at))}</p>
  <section class="card"><h2>Customer and event</h2><table class="kv"><tbody>
   ${row('Event / date', esc([ev.type, ev.date ? fmtD(ev.date) : '', ev.time ? fmtClock(ev.time) : ''].filter(Boolean).join(' · ')))}${row('Venue', esc(ev.venue || ''))}${row('Guests', ev.pax ? esc(ev.pax) : '')}
   ${row('Plan', plan)}${row('Fulfilment', esc([pl.fulfil, pl.payment].filter(Boolean).join(' · ')))}
   ${row('Estimate', canBill() && num(es.total) ? `${peso(es.total)}${num(es.perHead) ? ` (${peso(es.perHead)} per head)` : ''} <span class="mut small">— estimate shown to the customer</span>` : '')}
   ${row('Mobile', c.phone ? `<a href="tel:${esc(String(c.phone).replace(/\s+/g, ''))}">${esc(c.phone)}</a>` : '')}${row('Email', c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '')}
   ${row('Company', esc([k.company, k.position].filter(Boolean).join(' · ')))}
   ${row('Notes', p.notes ? esc(p.notes).replace(/\n/g, '<br>') : '')}
  </tbody></table></section>
  ${items.length || pl.chefPick ? `<section class="card"><h2>Menu picked</h2>${pl.chefPick ? '<p>Chef to recommend the menu.</p>' : ''}
   ${items.map(i => `<div class="mline"><span class="mut small" style="min-width:120px">${esc(COURSE_OF[i.cat] || i.cat || '')}</span><span>${esc(i.dish)}</span>${i.tier === 'request' ? chip('special request', 'warn') : ''}<span class="sp"></span>${i.qty ? `<b>${esc(i.qty)}${pl.kind === 'tray' ? ' tray' + (num(i.qty) > 1 ? 's' : '') : ''}</b>` : ''}</div>`).join('')}</section>` : ''}
  ${eventAdmin() ? quoteCard(b, G) : ''}
  ${canAct ? `<section class="card"><div class="row"><h2>Next step</h2></div>
   <div class="row">${b.event_id ? `<a class="btn pri" href="#/c/event/${b.event_id}">Open the event</a> <button class="pdf" data-act="evPdf" data-id="${b.event_id}">Print event sheet (PDF)</button>` : `<button class="pri" data-act="bkEvent" data-id="${b.id}">Create event from this inquiry</button>`}
    <span class="sp"></span><label class="inline">Status <select data-bkstatus="${b.id}">${Object.entries(BK_STATUS).map(([v, l]) => opt(v, l, v === b.status)).join('')}</select></label></div>
   <p class="small mut">${b.event_id ? 'The event was made from this inquiry. Set the status to Won once the client confirms.' : 'Makes an event (status: Inquiry) with the customer, date, guests and the dishes they picked. Unknown dishes are kept as off-menu for the chef.'}</p></section>` : ''}
  ${eventAdmin() ? `<div class="row end-acts"><span class="small mut">Spam, a test or a duplicate?</span><button class="ghost danger" data-act="delInquiry" data-id="${b.id}" data-name="${esc(b.client_name || '')}">Delete this inquiry</button></div>` : ''}`;
};
ACT.bkEvent = async el => {
  el.disabled = true; el.textContent = 'Making the event…';
  try { const e = await db.rpc('create_event_from_booking', { p_booking: el.dataset.id }); toast('Event made — check the date, guests and menu'); go('#/c/event/' + e); }
  catch (err) { el.disabled = false; el.textContent = 'Create event from this inquiry'; toast(err.message, true); }
};
document.addEventListener('change', async e => {
  const id = e.target.dataset?.bkstatus; if (!id) return;
  try { await db.update('bookings', { status: e.target.value, handled_by: S.user.id }, { id }); toast('Status saved'); refresh(); } catch (err) { toast(err.message, true); }
});


/* ================= QUOTATIONS (from an inquiry, editable, printable) ================= */
// The quote lives on the inquiry (bookings.quote). Same lines as a statement: rate × qty, qty blank = per guest.
// House signature dishes: guest-facing name on bills, receipts, quotations and statements; a Signature tag on the POS tile
const SIGNATURE = [
  [/^(romualdo'?s\s+)?tuna bicol express\b/i, "Romualdo's Tuna Bicol Express"],
  [/^oxtail kare[- ]?kare\b/i, null], [/^pork pata kare[- ]?kare\b/i, null], [/^(3|three)[- ]cheese caldereta\b/i, null],
  [/^chicken teriyaki\b/i, null], [/^chicken inasal\b/i, null], [/^(signature\s+)?baked lasagna\b/i, 'Baked Lasagna'],
  [/^baked (creamy )?spaghetti\b/i, null], [/^lumpia ubod\b/i, null]];
const gname = n => { const t = String(n || ''); for (const [re, full] of SIGNATURE) if (re.test(t)) return full ? t.replace(re, full) : t; return t; };
const isSig = n => SIGNATURE.some(([re]) => re.test(String(n || '')));
function quoteLines(b) {
  const p = b.payload || {}, pl = p.plan || {}, es = p.estimate || {}, ev = p.event || {}, pax = num(ev.pax || b.pax);
  const items = (p.items || []).filter(i => i.dish), menuTxt = items.map(i => gname(i.dish)).join('\n'), r2 = x => Math.round(x * 100) / 100;
  const perHead = num(pl.pricePerHead) || num(es.perHead) || (pax && num(es.total) ? r2(num(es.total) / pax) : 0);
  const L = [];
  if (pl.kind === 'tray') items.forEach(i => { const d = S.dishes.find(x => normName(x.name) === normName(i.dish)); L.push({ label: gname(i.dish), items: i.tier === 'request' ? 'Special request' : '', rate: num(d?.tray_price), qty: num(i.qty) || 1, unit: 'tray' }); });
  else L.push({ label: pl.kind === 'package' ? (pl.packageName || 'Catering') + ' package' : pl.kind === 'custom' ? 'Custom buffet menu' : 'Catering', items: menuTxt || (pl.chefPick ? 'Menu: chef to recommend' : ''),
    rate: pax ? perHead : num(es.total), qty: pax ? null : 1, unit: pax ? 'head' : '' });
  if (/deliver/i.test(pl.fulfil || '')) L.push({ label: 'Delivery', items: ev.venue || '', rate: 0, qty: 1, unit: '' });
  return L.length ? L : [{ label: 'Catering', items: '', rate: 0, qty: 1, unit: '' }];
}
async function quoteNew(b, keepNo) {
  const [set] = await db.select('bill_settings', {}).catch(() => []), p = b.payload || {}, c = p.customer || {}, k = p.corp || {};
  return { no: keepNo || await db.rpc('next_quote_no'), issued: today(), valid_until: addDays(today(), 14), bill_to: [b.client_name || c.name, k.company].filter(Boolean).join(' · '),
    pax: num(p.event?.pax || b.pax) || null, lines: quoteLines(b), discount: 0, notes: set?.quote_terms || '', by: S.me.id, updated_at: new Date().toISOString() };
}
const quoteTotal = q => { const sub = (q.lines || []).reduce((a, l) => a + lineAmt(l, q.pax), 0); return { sub, total: Math.max(0, Math.round((sub - num(q.discount)) * 100) / 100) }; };
function quoteCard(b, G) {
  const q = b.quote;
  if (!q) return `<section class="card" id="quote"><div class="row"><h2>Quotation</h2></div>
    <p class="small mut">Makes a quotation from what the client picked: the package or menu, guests and prices from the website estimate (tray prices from the menu). You can change every line before printing.</p>
    <div class="row"><button class="pri" data-act="quoteMake" data-id="${b.id}">Make quotation from this inquiry</button></div></section>`;
  const T = quoteTotal(q), pax = q.pax || '';
  return `<section class="card" id="quote"><div class="row"><h2>Quotation ${esc(q.no || '')}</h2><span class="sp"></span><button type="button" class="pdf" data-act="quotePdf" data-id="${b.id}">Print quotation (PDF)</button></div>
   <form data-form="saveQuote" data-id="${b.id}" data-pax="${esc(pax)}" class="mt">
    <div class="grid"><label>Prepared for<input name="bill_to" value="${esc(q.bill_to || '')}"></label><label>Guests<input name="pax" type="number" min="0" value="${esc(pax)}" data-qpax></label>
     <label>Date issued<input name="issued" type="date" value="${esc(q.issued || today())}"></label><label>Valid until<input name="valid_until" type="date" value="${esc(q.valid_until || '')}"></label></div>
    <div class="tw"><table class="bill-ed"><thead><tr><th>Description</th><th>Rate ₱</th><th>Qty</th><th>Per</th><th class="n">Amount</th><th></th></tr></thead><tbody>${(q.lines || []).map((l, i) => billRow(l, i, pax)).join('')}</tbody>
     <tfoot><tr><td colspan="6"><button type="button" class="ghost sm" data-act="billAddRow">＋ Add a line</button></td></tr></tfoot></table></div>
    <div class="grid"><label>Discount ₱<input name="discount" type="number" step="any" min="0" value="${esc(num(q.discount) || '')}"></label><div class="qt-tot"><span class="mut small">Total</span><b data-bltotal>${peso(T.total)}</b></div></div>
    <label>Terms and notes (printed on the quotation)<textarea name="notes" rows="4">${esc(q.notes || '')}</textarea></label>
    <div class="row end"><button type="button" class="ghost" data-act="quoteRemake" data-id="${b.id}" title="Start the lines again from the inquiry (your edits are replaced)">Rebuild from inquiry</button><button class="pri">Save quotation</button></div>
   </form>${guardHtml(G, q)}<p class="small mut">Saving sets the inquiry to Quoted. When you create the event, the billing statement starts from these lines.</p></section>`;
}
ACT.quoteMake = async el => {
  el.disabled = true;
  try { const [b] = await db.select('bookings', { eq: { id: el.dataset.id } }), q = await quoteNew(b);
    await db.update('bookings', { quote: q, handled_by: S.user.id }, { id: b.id }); toast('Quotation ready — check the prices, then save'); await refresh(); document.getElementById('quote')?.scrollIntoView({ block: 'start' }); }
  catch (err) { el.disabled = false; toast(/next_quote_no|quote/i.test(err.message) && /exist|schema cache|find/i.test(err.message) ? 'Quotations need the latest database update (SQL 39).' : err.message, true); }
};
ACT.quoteRemake = async el => {
  if (!confirm('Replace the lines with fresh ones from the inquiry? Your price changes on this quotation will be lost.')) return;
  const [b] = await db.select('bookings', { eq: { id: el.dataset.id } }), q = await quoteNew(b, b.quote?.no);
  await db.update('bookings', { quote: { ...q, notes: b.quote?.notes ?? q.notes } }, { id: b.id }); toast('Lines rebuilt'); refresh();
};
FORMS.saveQuote = async (f, el) => {
  const id = el.dataset.id, [b] = await db.select('bookings', { cols: 'id,status,quote', eq: { id } });
  const lines = [...el.querySelectorAll('tr[data-bl]')].map(tr => { const g = n => tr.querySelector(`[name^="${n}_"]`)?.value ?? '';
    return { label: g('label').trim(), items: g('items').trim(), rate: num(g('rate')), qty: g('qty') === '' ? null : num(g('qty')), unit: g('unit') }; }).filter(l => l.label);
  if (!lines.length) return toast('Add at least one line.', true);
  const q = { ...(b.quote || {}), bill_to: (f.bill_to || '').trim(), pax: num(f.pax) || null, issued: f.issued || today(), valid_until: f.valid_until || null, lines, discount: num(f.discount), notes: (f.notes || '').trim(), by: S.me.id, updated_at: new Date().toISOString() };
  await db.update('bookings', { quote: q, ...(['new', 'contacted'].includes(b.status) ? { status: 'quoted' } : {}), handled_by: S.user.id }, { id });
  toast('Quotation saved'); refresh();
};
document.addEventListener('input', e => { const f = e.target.closest('form[data-form=saveQuote]'); if (!f) return; if (e.target.matches('[data-qpax]')) f.dataset.pax = e.target.value; billLive(f); });
ACT.quotePdf = async el => {
  const g = S.qGuard?.[el.dataset.id];
  if (g && g.n && g.ph < g.floor && !confirm(`This quotation is ${pesoR(roundUp(g.floor - g.ph, 1))} per head below the floor of ${pesoR(g.floor)} (formula food + rice & drinks + service). Print it anyway?`)) return;
  const w = window.open('', '_blank'); if (!w) return toast('The browser blocked the PDF window. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing PDF…</title><body style="font:15px Montserrat,Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Preparing the quotation…</body>');
  try {
    const [b] = await db.select('bookings', { eq: { id: el.dataset.id } }), [set] = await db.select('bill_settings', {}).catch(() => []);
    if (!b?.quote) { w.close(); return toast('Make the quotation first.', true); }
    if (!S.logoData) S.logoData = await fetch(new URL('../assets/logo.png', location.href)).then(r => r.blob()).then(x => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x); })).catch(() => '');
    w.document.open(); w.document.write(quoteHtml(b, b.quote, set || {})); w.document.close();
  } catch (e) { w.close(); throw e; }
};
function quoteHtml(b, q, set) {
  const p = b.payload || {}, c = p.customer || {}, ev = p.event || {}, k = p.corp || {}, T = quoteTotal(q), pax = q.pax;
  const logo = S.logoData || new URL('../assets/logo.png', location.href).href, who = q.bill_to || b.client_name || 'Client';
  const lf = d => fmtLong(d).replace(/^\w+, /, ''), pr = (l, v) => v ? `<p><b>${l}:</b> ${esc(v)}</p>` : '';
  const unitTxt = (l, n) => l.unit ? ' ' + l.unit + (n === 1 ? '' : 's') : '';
  const menuLines = (q.lines || []).filter(l => (l.items || '').trim() && l.unit === 'head');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(`Quotation ${q.no || ''} - ${who}`)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400;1,500&family=Montserrat:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>${SOA_CSS}.terms{margin-top:4mm;font-size:8.6pt;white-space:pre-wrap;line-height:1.55}.terms b{color:var(--ink);font-size:7pt;letter-spacing:.18em;text-transform:uppercase;display:block;margin-bottom:.8mm}.ph{font-size:8.4pt;color:var(--lab);text-align:right;margin-top:1mm}</style></head><body>
<div class="bar"><button onclick="window.print()">Save as PDF / Print</button><button class="alt" onclick="window.close()">Close</button><span>Choose <b>Save as PDF</b> as the destination.</span></div>
<div class="page" id="pg">
<div class="bill-h"><img src="${logo}" alt="Romualdo's"><div><div class="tag">Catering Services · Davao City</div><h1>Quotation</h1><div class="who">${esc(who)}</div></div>
<div class="meta">No. ${esc(q.no || '')}<br>Issued ${esc(lf(q.issued || today()))}${q.valid_until ? '<br>Valid until ' + esc(lf(q.valid_until)) : ''}</div></div>
<p class="addr">${esc(set.bill_address || '')}<br>${esc(set.bill_contact || '')}</p>
<div class="boxes"><div><h3>Prepared for</h3>${pr('Name', b.client_name || c.name)}${pr('Company', [k.company, k.position].filter(Boolean).join(' · '))}${pr('Email', c.email)}${pr('Mobile', c.phone)}</div>
<div><h3>Event</h3>${pr('Occasion', ev.type)}${pr('Date', ev.date ? fmtLong(ev.date) : '')}${pr('Time', ev.time ? fmtClock(ev.time) : '')}${pr('Guests', pax ? pax + ' pax' : '')}${pr('Venue', ev.venue)}${pr('Reference', b.website_ref || b.ref)}</div></div>
${menuLines.length ? `<div class="am"><h2>Proposed Menu</h2>${menuLines.map(l => `<div class="c">${esc(l.label)}${num(l.rate) ? ` <i>(${peso(l.rate)}/head)</i>` : ''}</div>${l.items.split('\n').filter(x => x.trim()).map(x => `<div class="d">${esc(x.trim())}</div>`).join('')}`).join('')}</div>` : ''}
<h2>Breakdown<small>Quotation</small></h2>
<table class="bd"><thead><tr><th>Description</th><th class="r">Rate</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead><tbody>
${(q.lines || []).map(l => { const n = l.qty === null || l.qty === undefined ? num(pax) : num(l.qty); return `<tr><td class="l">${esc(l.label)}${l.items && l.unit !== 'head' ? `<small>${esc(l.items.split('\n').filter(Boolean).join(' · '))}</small>` : ''}</td><td class="r">${peso(l.rate)}</td><td class="r">${fq(n)}${esc(unitTxt(l, n))}</td><td class="r">${peso(lineAmt(l, pax))}</td></tr>`; }).join('')}</tbody>
<tfoot>${num(q.discount) ? `<tr><td colspan="3" class="r">Subtotal</td><td class="r">${peso(T.sub)}</td></tr><tr><td colspan="3" class="r">Less discount</td><td class="r">− ${peso(q.discount)}</td></tr>` : ''}
<tr class="tt"><td colspan="3">TOTAL</td><td class="r">${peso(T.total)}</td></tr></tfoot></table>
${pax && T.total ? `<p class="ph">About ${peso(Math.round(T.total / pax * 100) / 100)} per guest</p>` : ''}
${q.notes ? `<div class="terms"><b>Terms</b>${esc(q.notes)}</div>` : ''}${set.pay_info ? `<div class="pay"><b>Payment details</b>${esc(set.pay_info)}</div>` : ''}
<div class="foot"><div class="sign"><div><b>${esc(b.client_name || who)}</b>Conforme · client signature over printed name · date</div><div><b>${esc(S.me.full_name || "Romualdo's Catering Services")}</b>Prepared by · Romualdo's Catering Services</div></div>
<footer>Romualdo's Catering Services · ${esc(set.bill_address || '')} · romualdos.ph</footer></div>
</div><script>
${SOA_JS}<\/script></body></html>`;
}

/* ================= PAR LEVELS (both stores) ================= */
// Par = the least the store should hold. "Make restock request" lists everything below par, topped up to par.
async function parView() {
  const [par, stock] = await Promise.all([db.select('item_par', { eq: { ws: WS() } }), db.select('stock_on_hand', { eq: { ws: WS() } })]);
  const parOf = Object.fromEntries(par.map(x => [x.item_id, num(x.par_qty)])), oh = Object.fromEntries(stock.map(x => [x.item_id, num(x.on_hand)]));
  const edit = can(WS(), 'manager', 'chef'), mayReq = can(WS(), 'storekeeper', 'manager', 'chef');
  const items = S.items.filter(i => i.active !== false);
  const low = items.filter(i => parOf[i.id] > 0 && (oh[i.id] || 0) < parOf[i.id]);
  return `<div class="row"><a href="#/${P()}/stock" class="back">‹ Store</a></div>
   <div class="row"><h1>Par levels</h1><span class="sp"></span>${mayReq ? `<button class="pri" data-act="parPR"${low.length ? '' : ' disabled'}>Make restock request${low.length ? ` (${low.length})` : ''}</button>` : ''}</div>
   <p class="lede">Set the least the ${STORE()} should hold of each item. When stock falls below par, one tap makes a purchase request that tops everything back up — in market order. Leave par blank for items you only buy when needed.</p>
   ${low.length ? `<div class="alert warn"><b>${low.length} item${low.length > 1 ? 's are' : ' is'} below par:</b> ${low.slice(0, 12).map(i => esc(i.name)).join(', ')}${low.length > 12 ? '…' : ''}</div>` : ''}
   <input class="search" placeholder="Find item…" data-filter="#parTable tbody tr:not(.grp)">
   <div class="card tw"><table id="parTable"><thead><tr><th>Item</th><th class="n">On hand</th><th class="n">Par</th></tr></thead><tbody>
   ${shopRows(items, i => i.id, i => parOf[i.id] || 0, 3, i => { const o = oh[i.id] || 0, pq = parOf[i.id];
     return `<tr><td>${esc(i.name)}</td><td class="n ${pq > 0 && o < pq ? 'warn-t' : ''}">${fq(o)} ${esc(i.stock_unit)}</td><td class="n">${edit ? `<input class="qty" type="number" min="0" step="any" data-par="${i.id}" value="${pq || ''}" placeholder="—">` : pq ? fq(pq) : '—'} <span class="unit">${esc(i.stock_unit)}</span></td></tr>`; })}
   </tbody></table></div>
   <p class="small mut">Changes save by themselves. Only a manager or chef can change par levels.</p>`;
}
document.addEventListener('change', async e => {
  const id = e.target.dataset?.par; if (!id) return;
  const v = e.target.value === '' ? 0 : num(e.target.value);
  try { if (v > 0) await db.upsert('item_par', { item_id: id, ws: WS(), par_qty: v }, 'item_id,ws'); else await db.remove('item_par', { item_id: id, ws: WS() }); toast('Par saved'); }
  catch (err) { toast(err.message, true); }
});
ACT.parPR = async el => {
  el.disabled = true;
  try { const r = await db.rpc('generate_par_pr', { p_ws: WS() }); if (!r.pr) { toast('Nothing is below par.'); return refresh(); } toast(`${r.pr}: ${r.lines} items to buy`); go(`#/${P()}/pr/${r.pr_id}`); }
  catch (err) { el.disabled = false; toast(err.message, true); }
};

/* ================= RESTAURANT · KITCHEN STOCKS ================= */
// Daily count of cooked portions per menu dish: Beginning (yesterday's ending) + Cooked − Pull-out − Sold = Ending.
// Each box saves by itself, under the logged-in person's name. Below the low level → on the restock list.
const KFIELDS = [['produced', 'Cooked'], ['pulled_out', 'Pull-out'], ['sold', 'Sold']];
const KPROT_ORDER = ['Chicken', 'Pork', 'Beef', 'Fish & Seafood', 'Veggies and Produce', 'Noodles & Pasta', 'Rice', 'Others'];
const kEnd = r => num(r.beginning) + num(r.produced) - num(r.pulled_out) - num(r.sold);
const kGroups = (rows, by) => { const g = new Map(); const order = by === 'protein' ? KPROT_ORDER : [...new Set(rows.map(r => r.section))];
  rows.forEach(r => { const k = by === 'protein' ? r.protein : r.section; g.has(k) || g.set(k, []); g.get(k).push(r); });
  return [...g].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99)); };
routes['r/kitchen'] = async arg => {
  const kq = `<div class="ksearch"><input type="text" enterkeyhint="search" class="search" placeholder="Search a dish…" data-ksearch value="${esc(S.kq || '')}" autocomplete="off"><button type="button" class="ksx" data-kclear aria-label="Clear the search"${S.kq ? '' : ' hidden'}>✕</button></div>`;
  if (!kCounts()) return `<h1>86 &amp; running low</h1>${kq}<div class="kpage">${await kOut()}</div>`;
  const [tab, dArg] = (arg || 'day').split('/');
  const tabs = [['day', 'Daily count'], ['board', '86 & running low'], ['restock', 'Restock list'], ['week', 'Weekly report'], ...(can('restaurant', 'manager', 'head_chef', 'chef') ? [['dishes', 'Menu, prices & par']] : [])];
  const seg = `<div class="seg">${tabs.map(([k, l]) => `<a href="#/r/kitchen/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
  const body = tab === 'board' ? await kOut() : tab === 'restock' ? await kRestock(dArg) : tab === 'week' ? await kWeek(dArg) : tab === 'dishes' ? await kDishes() : await kDay(dArg);
  return `<h1>Kitchen stocks</h1>${seg}${kq}<div class="kpage">${body}</div>`;
};
/* Staff, Cashier, Chef and others: the stockist's latest count, as a read-only 86 / running-low list (POS sales today included) */
async function kOut() {
  const d = today(), [rows, days] = await Promise.all([db.rpc('kitchen_sheet', { p_date: d }), db.select('kitchen_days', { cols: 'count_date,saved_by,saved_at,note', order: [['count_date', false]], limit: 1 })]);
  const last = days[0], who = last?.saved_by ? (await db.select('profiles', { cols: 'full_name', eq: { id: last.saved_by } }))[0]?.full_name : (last?.note || '').replace(/^Counted by /, '').replace(/ \(copied from \/ops\)$/, '');
  return (await kSetAside()) + k86Html(rows, last, who, d);
}
/* Dishes the restaurant has promised to catering (set aside, not handed over yet): don't sell these */
async function kSetAside() {
  const rows = await db.select('dish_borrows', { eq: { lender: 'restaurant', status: 'set_aside' }, order: [['needed_on']] }).catch(() => []);
  if (!rows.length) return '';
  return `<div class="card borrow-aside"><b>Set aside for catering. Do not sell:</b> ${rows.map(r => `${esc(S.dishById[r.dish_id]?.name || 'Dish')} × ${fq(r.qty)} <span class="small mut">(${fmtD(r.needed_on)})</span>`).join(' · ')} <a href="#/r/borrow" class="small">Borrowing ›</a></div>`;
}
/* The 86 board: big, colour-coded tiles that read at a glance from across the counter. Refreshes itself every minute. */
function k86Html(rows, last, who, d) {
  const out = rows.filter(r => kEnd(r) <= 0), low = rows.filter(r => kEnd(r) > 0 && kEnd(r) < num(r.min_level)).sort((a, b) => kEnd(a) - kEnd(b));
  const tile = (r, isOut) => `<div class="k86t ${isOut ? 'out' : 'low'}"><span class="k86n">${esc(r.name)}</span><span class="k86v">${isOut ? '86' : fq(kEnd(r))}<small>${isOut ? 'out' : 'left'}</small></span></div>`;
  const when = last ? `${fmtD(last.count_date)}${last.saved_at && last.count_date === d ? ', ' + new Date(last.saved_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}` : '';
  clearTimeout(S.k86Timer); S.k86Timer = setTimeout(() => { if (location.hash === '#/r/kitchen' || location.hash.startsWith('#/r/kitchen/board') || (!kCounts() && location.hash.startsWith('#/r/kitchen'))) refresh(); }, 60000);
  return `<div class="k86sum"><span class="k86c out"><b>${out.length}</b> out</span><span class="k86c low"><b>${low.length}</b> running low</span><span class="k86c ok"><b>${rows.length - out.length - low.length}</b> OK</span></div>
   <p class="small mut k86when">Stockist's count${when ? ` · ${esc(when)}` : ''}${who ? ` · ${esc(who)}` : ''}${last && d !== last.count_date ? ' · plus today\'s POS sales' : ''} · updates every minute</p>
   ${out.length ? `<h2 class="k86h out">86 — don't take orders</h2><div class="k86g">${out.map(r => tile(r, true)).join('')}</div>` : '<div class="k86none">Nothing is 86 right now </div>'}
   ${low.length ? `<h2 class="k86h low">Running low — tell the guest it may run out</h2><div class="k86g">${low.map(r => tile(r, false)).join('')}</div>` : ''}`;
}
async function kDay(d) {
  d = d || S.kDate || today(); S.kDate = d;
  const [rows, [day], posDay, moves] = await Promise.all([db.rpc('kitchen_sheet', { p_date: d }), db.select('kitchen_days', { eq: { count_date: d } }), db.select('pos_daily', { eq: { biz_date: d } }).catch(() => []),
    db.select('kitchen_moves', { eq: { count_date: d }, order: [['logged_at']] }).catch(() => null)]);
  S.kMoves = moves; const mv = kMoveTotals(moves || []);
  const fromPos = num(posDay[0]?.orders) > 0 && !can('restaurant', 'manager');
  S.kRows = Object.fromEntries(rows.map(r => [r.dish_id, r]));
  const by = S.kGroup || 'section', mayEdit = kCounts();
  const low = rows.filter(r => kEnd(r) < num(r.min_level));
  const saver = day?.saved_by ? (await db.select('profiles', { cols: 'full_name', eq: { id: day.saved_by } }))[0]?.full_name : '';
  return `${await kSetAside()}<div class="card"><div class="row wrap"><label class="inline">Date <input type="date" value="${d}" data-kdate max="${today()}"></label>
     <label class="inline">Group by <select data-kgroup>${opt('section', 'Menu section', by === 'section')}${opt('protein', 'Main ingredient', by === 'protein')}</select></label><span class="sp"></span>
     ${day ? `<button class="pdf" data-act="kDayPdf" data-d="${d}" title="One A4 page: counts by menu section, totals and the dishes to cook">Daily report (PDF)</button>` : ''}
     <span class="small mut">${day ? `Started ${saver ? 'by ' + esc(saver) : ''} ${day.note ? '· ' + esc(day.note) : ''}` : 'Not started yet — beginning stock is yesterday\'s ending.'}</span></div></div>
   ${moves && (mv.waste || mv.staff_meal || mv.comp || mv.to_catering || mv.from_catering) ? `<div class="alert ${mv.waste > WASTE_CHECK && mv.unchecked ? 'bad' : 'info'} kmv-sum"><b>Pull-outs today:</b>
      ${[['waste', 'Wastage'], ['staff_meal', 'Staff meals'], ['comp', 'Complimentary'], ['to_catering', 'To catering'], ['from_catering', 'From catering']].filter(([k]) => mv[k]).map(([k, l]) => `<span>${l} <b>${peso(mv[k]).replace('.00', '')}</b></span>`).join(' · ')}
      ${mv.waste > WASTE_CHECK ? (mv.unchecked ? ` · <b>Wastage is over ${peso(WASTE_CHECK).replace('.00', '')}: a manager should check it.</b>${can('restaurant', 'manager') ? ` <button class="pri sm" data-act="kWasteCheck" data-d="${d}">Checked</button>` : ''}` : ' · <span class="ok-t">wastage checked by a manager</span>') : ''}</div>` : ''}
   ${low.length ? `<div class="alert warn"><b>${low.length} dish${low.length > 1 ? 'es are' : ' is'} low</b> (ending below the low level). <a href="#/r/kitchen/restock/${d}">Open the restock list →</a></div>` : ''}
   ${kGroups(rows, by).map(([g, list]) => `<section class="card kcard" data-group><h3>${esc(g)}</h3>
     <div class="khead"><span></span><span>Beg</span>${KFIELDS.map(([, l]) => `<span>${l}</span>`).join('')}<span>End</span></div>
     ${list.map(r => { const e = kEnd(r), lowR = e < num(r.min_level);
       return `<div class="krow li" data-kid="${r.dish_id}"><span class="kname">${esc(r.name)}${r.note ? `<small class="mut"> · ${esc(r.note)}</small>` : ''}</span>
         <span class="kbeg">${fq(r.beginning)}</span>
         ${KFIELDS.map(([k]) => k === 'pulled_out' && moves ? `<button type="button" class="qty kpo${(moves || []).some(m => m.dish_id === r.dish_id && m.kind === 'waste') ? ' w' : ''}" data-kpo="${r.dish_id}" title="Pull-outs with reasons: tap to add or see them"${kLogs() ? '' : ' disabled'}>${num(r.pulled_out) ? fq(r.pulled_out) : '<span class="mut">+</span>'}</button>`
           : `<input type="number" inputmode="numeric" min="0" step="any" class="qty" data-kf="${k}" value="${num(r[k]) || ''}" placeholder="0"${mayEdit && !(k === 'sold' && fromPos) ? '' : ' disabled'}>`).join('')}
         <b class="kend ${e < 0 ? 'bad-t' : lowR ? 'warn-t' : ''}" data-kend>${fq(e)}</b></div>`; }).join('')}</section>`).join('')}
   <p class="small mut">${fromPos ? '<b>Sold comes from the POS today</b> — every paid order adds its dishes here. ' : ''}Each box saves by itself. Beginning comes from the last saved day. ${moves ? 'Tap a <b>Pull-out</b> box to log what left the kitchen and why: wastage, staff meal, complimentary, or food sent to (or back from) a catering event.' : 'Write pull-outs (spoiled, staff meal, tasting) with a note — tap the dish name to add one.'}</p>`;
}
document.addEventListener('input', e => {
  const k = e.target.dataset?.kf; if (!k) return; const row = e.target.closest('[data-kid]'), r = S.kRows?.[row.dataset.kid]; if (!r) return;
  r[k] = e.target.value; const el = row.querySelector('[data-kend]'), v = kEnd(r); el.textContent = fq(v);
  el.className = 'kend ' + (v < 0 ? 'bad-t' : v < num(r.min_level) ? 'warn-t' : '');
});
document.addEventListener('change', async e => {
  if (e.target.dataset?.kdate !== undefined && e.target.matches('[data-kdate]')) { S.kDate = e.target.value; return go('#/r/kitchen/day/' + e.target.value); }
  if (e.target.matches('[data-kgroup]')) { S.kGroup = e.target.value; return refresh(); }
  const k = e.target.dataset?.kf; if (!k) return;
  const id = e.target.closest('[data-kid]').dataset.kid, r = S.kRows[id];
  try { await kSave(r, k); toast('Saved'); } catch (err) { toast(err.message, true); }
});
// ---- Pull-outs with reasons (kitchen_moves): wastage, staff meal, complimentary, to / from catering
const WASTE_CHECK = 500;   // a day's wastage above this (₱) asks for a manager's check
const KM_KIND = { waste: 'Wastage', staff_meal: 'Staff meal', comp: 'Complimentary', to_catering: 'To catering', from_catering: 'From catering', other: 'Used for another dish' };
const KM_WHY = { spoiled: 'Spoiled / expired', burnt: 'Burnt / failed batch', returned: 'Returned by a guest', dropped: 'Dropped / spilled', other: 'Other' };
const kLogs = () => isAdmin() || member('restaurant') || can('catering', 'manager', 'event_specialist', 'coordinator', 'head_chef', 'chef');
const kmVal = m => num(m.qty) * num(m.unit_cost);
function kMoveTotals(moves) { const t = { unchecked: false }; moves.forEach(m => { t[m.kind] = (t[m.kind] || 0) + kmVal(m); if (m.kind === 'waste' && !m.checked_by) t.unchecked = true; }); return t; }
ACT.kWasteCheck = async el => { try { const n = await db.rpc('kitchen_waste_check', { p_date: el.dataset.d }); toast(`Wastage checked (${n})`); refresh(); } catch (err) { toast(err.message, true); } };
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-kpo]'); if (!b || b.disabled) return;
  const r = S.kRows?.[b.dataset.kpo]; if (!r) return;
  const d = S.kDate || today(), evs = (await db.select('events', { gte: { event_date: addDays(d, -3) }, lte: { event_date: addDays(d, 3) }, order: [['event_date'], ['serve_time']] }).catch(() => []))
    .filter(x => !['inquiry', 'cancelled'].includes(x.status));
  const cl = await evClientNames(evs);
  let kind = 'waste', why = 'spoiled', qty = 1;
  const box = document.createElement('div'); box.className = 'modal km-m';
  const list = () => (S.kMoves || []).filter(m => m.dish_id === r.dish_id);
  const draw = () => { const L = list(), ev = kind === 'to_catering' || kind === 'from_catering';
    box.innerHTML = `<div class="card"><div class="row"><h2>${esc(r.name)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
      <p class="small mut">${esc(fmtD(d))} · pull-out today: <b>${fq(r.pulled_out)}</b></p>
      ${L.length ? `<div class="km-l">${L.map(m => `<div class="km-r"><b>${m.kind === 'from_catering' ? '+' : '−'}${fq(m.qty)}</b><span>${KM_KIND[m.kind]}${m.reason ? ' · ' + esc(KM_WHY[m.reason] || m.reason) : ''}${m.event_id ? ' · ' + esc(cl(evs.find(x => x.id === m.event_id) || {}) || 'event') : ''}${m.note ? `<small>${esc(m.note)}</small>` : ''}</span>
        <span class="small mut">${m.unit_cost ? peso(kmVal(m)).replace('.00', '') + (m.cost_est ? ' est.' : '') : ''}<br>${esc(fmtT(m.logged_at))}</span><button type="button" class="lnk bad-t" data-kmdel="${m.id}" title="Remove this entry">✕</button></div>`).join('')}</div>` : ''}
      <h3 class="km-h">Add</h3>
      <div class="km-q"><button type="button" data-kq="-1">−</button><input type="number" min="0.5" step="0.5" inputmode="decimal" value="${qty}" data-kqv><button type="button" data-kq="1">＋</button><span class="small mut">portions</span></div>
      <div class="segs wrap km-k">${Object.entries(KM_KIND).map(([k, l]) => `<button type="button" class="${kind === k ? 'on' : ''}" data-kk="${k}">${l}</button>`).join('')}</div>
      ${kind === 'waste' ? `<p class="km-sub">Why?</p><div class="segs wrap km-k">${Object.entries(KM_WHY).map(([k, l]) => `<button type="button" class="${why === k ? 'on' : ''}" data-kw="${k}">${l}</button>`).join('')}</div>` : ''}
      ${ev ? `<label class="km-ev">Which event?<select data-kev><option value="">Choose…</option>${evs.map(x => `<option value="${x.id}">${esc(fmtD(x.event_date).split(',').slice(0, 2).join(','))} · ${esc(cl(x))}${x.pax ? ' · ' + x.pax + ' pax' : ''}</option>`).join('')}</select></label>` : ''}
      <input data-knote maxlength="120" placeholder="${kind === 'other' ? 'Which dish? e.g. Made into Sisig' : 'Note (optional)' + (kind === 'comp' ? ': who, why' : kind === 'staff_meal' ? ': who' : '')}">
      ${kind === 'other' ? '<p class="small mut">Then add the portions you made to that dish\'s <b>Cooked</b> box.</p>' : ''}
      <div class="row end mt"><button type="button" class="ghost" data-close>Close</button><button type="button" class="pri" data-ksave>Save</button></div></div>`; };
  draw(); document.body.appendChild(box);
  box.addEventListener('input', ev => { if (ev.target.matches('[data-kqv]')) qty = num(ev.target.value); });
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]') || ev.target === box) { box.remove(); return refresh(); }
    const q = ev.target.closest('[data-kq]'); if (q) { qty = Math.max(0.5, num(qty) + num(q.dataset.kq)); box.querySelector('[data-kqv]').value = qty; return; }
    const k = ev.target.closest('[data-kk]'); if (k) { kind = k.dataset.kk; return draw(); }
    const w = ev.target.closest('[data-kw]'); if (w) { why = w.dataset.kw; return draw(); }
    const del = ev.target.closest('[data-kmdel]'); if (del) { if (!confirm('Remove this entry?')) return;
      try { await db.remove('kitchen_moves', { id: del.dataset.kmdel }); S.kMoves = S.kMoves.filter(m => String(m.id) !== del.dataset.kmdel); await kRowReload(r); draw(); } catch (err) { toast(err.message, true); } return; }
    if (ev.target.closest('[data-ksave]')) {
      const evId = box.querySelector('[data-kev]')?.value || null;
      if (!(num(qty) > 0)) return toast('How many portions?', true);
      if ((kind === 'to_catering' || kind === 'from_catering') && !evId) return toast('Choose the event.', true);
      if (kind === 'other' && !box.querySelector('[data-knote]').value.trim()) return toast('Write which dish it was used for, e.g. Made into Sisig.', true);
      try { const [m] = await db.insert('kitchen_moves', { count_date: d, dish_id: r.dish_id, qty: num(qty), kind, reason: kind === 'waste' ? why : null, event_id: evId, note: box.querySelector('[data-knote]').value.trim() || null });
        (S.kMoves ||= []).push(m); qty = 1; await kRowReload(r); toast('Saved'); draw(); }
      catch (err) { toast(err.message, true); }
    }
  });
});
async function kRowReload(r) { const x = (await db.rpc('kitchen_sheet', { p_date: S.kDate || today() })).find(y => y.dish_id === r.dish_id); if (x) Object.assign(r, x); }
// Save only the box that changed, so a sale rung on the POS meanwhile is never overwritten by an older screen
async function kSave(r, field) {
  if (!S.kDayMade?.[S.kDate]) { await db.insert('kitchen_days', { count_date: S.kDate, saved_by: S.user.id }).catch(() => {}); (S.kDayMade ||= {})[S.kDate] = 1; }
  const patch = field === 'note' ? { note: r.note || null } : { [field]: num(r[field]) };
  if (r.saved) await db.update('dish_day_counts', { ...patch, counted_by: S.user.id, updated_at: new Date().toISOString() }, { count_date: S.kDate, dish_id: r.dish_id });
  else { await db.insert('dish_day_counts', { count_date: S.kDate, dish_id: r.dish_id, beginning: num(r.beginning), ...patch, counted_by: S.user.id }).catch(async () =>
    db.update('dish_day_counts', { ...patch, counted_by: S.user.id, updated_at: new Date().toISOString() }, { count_date: S.kDate, dish_id: r.dish_id })); }
  r.saved = true;
}
document.addEventListener('click', async e => {
  const n = e.target.closest('.kname'); if (!n || !kCounts()) return;
  const row = n.closest('[data-kid]'), r = S.kRows?.[row.dataset.kid]; if (!r) return;
  const note = prompt(`Note for ${r.name} (e.g. 2 burnt, staff meal):`, r.note || ''); if (note === null) return;
  r.note = note.trim(); try { await kSave(r, 'note'); toast('Note saved'); refresh(); } catch (err) { toast(err.message, true); }
});
async function kRestock(d) {
  d = d || S.kDate || today();
  const rows = await db.rpc('kitchen_sheet', { p_date: d });
  const need = rows.map(r => ({ ...r, end: kEnd(r) })).filter(r => r.end < num(r.min_level)).map(r => ({ ...r, need: Math.max(num(r.par) - r.end, 0) }));
  const co = canCommissary(), kits = co ? ((await appCfg()).kitchens || []) : [];
  const comm = kits.find(k => /commiss/i.test(k.name || '')) || kits[0];
  return `<div class="card"><div class="row wrap"><label class="inline">Date <input type="date" value="${d}" onchange="location.hash='#/r/kitchen/restock/'+this.value" max="${today()}"></label><span class="sp"></span><button class="pdf" data-act="kDayPdf" data-d="${d}">Daily report (PDF)</button><button class="ghost" onclick="window.print()">Print this list</button></div></div>
   ${need.length ? `<div class="card tw"><h2>To cook — ${esc(fmtD(d))}</h2><p class="small mut">Dishes that ended below their low level. Cook back up to par.${co ? ' Change a number in Cook if the commissary will make a different amount.' : ''}</p>
     <table><thead><tr><th>Dish</th><th class="n">Ending</th><th class="n">Par</th><th class="n">Cook</th></tr></thead><tbody>
     ${kGroups(need, 'protein').map(([g, l]) => `<tr class="grp"><td colspan="4">${esc(g)}</td></tr>${l.sort((a, b) => b.need - a.need).map(r => `<tr><td>${esc(r.name)}</td><td class="n ${r.end <= 0 ? 'bad-t' : ''}">${fq(r.end)}</td><td class="n">${fq(r.par)}</td><td class="n">${co ? `<input type="number" step="any" min="0" class="qty" data-cook="${r.dish_id}" value="${fq(r.need)}" aria-label="Orders to cook: ${esc(r.name)}">` : `<b>${fq(r.need)}</b>`}</td></tr>`).join('')}`).join('')}
     </tbody></table></div>
     ${co ? `<section class="card co"><div class="row wrap"><h2>Commissary order</h2><span class="sp"></span>${kits.length > 1 ? `<label class="inline small">Store counted<select id="coLoc">${kits.map(k => opt(k.id, k.name, k.id === comm?.id)).join('')}</select></label>` : ''}<button class="pri" data-act="coCalc" data-d="${d}">Work out ingredients</button></div>
       <p class="small mut">Turns the orders to cook into ingredients with each dish's recipe, takes off what the store already has, and makes one purchase request for the rest. Draft recipes count too, marked as estimates.</p>
       <div id="coOut"></div></section>` : ''}` : '<div class="empty">Nothing is low. </div>'}`;
}
const canCommissary = () => isAdmin() || canAny('manager', 'head_chef', 'chef', 'storekeeper', 'purchaser');
const coLines = () => [...document.querySelectorAll('[data-cook]')].map(i => ({ dish_id: i.dataset.cook, orders: num(i.value) })).filter(x => x.orders > 0);
function coHtml(res, d) {
  const items = res.items || [], buy = items.filter(x => num(x.to_buy) > 0), est = items.some(x => x.estimate);
  const cost = buy.reduce((a, x) => a + num(x.to_buy) * num(x.last_cost), 0);
  return `${res.missing?.length ? `<div class="alert warn"><b>No recipe yet, not counted:</b> ${res.missing.map(esc).join(', ')}. Add them on the dish's recipe page (Paste a recipe).</div>` : ''}
   ${items.length ? `<div class="tw"><table><thead><tr><th>Ingredient</th><th class="n">Needed</th><th class="n">In store</th><th class="n">To buy</th>${canSeeCost() ? '<th class="n">Est.</th>' : ''}</tr></thead><tbody>
   ${shopRows(items, x => x.item_id, x => x.to_buy, canSeeCost() ? 5 : 4, x => `<tr class="${num(x.to_buy) > 0 ? '' : 'mut'}"><td>${esc(x.name)}${x.estimate ? ` <span class="chip warn" title="${esc(x.why || '')}">estimate</span>` : ''}<div class="small mut">${esc(x.dishes || '')}</div></td>
     <td class="n">${fq(x.needed)} ${esc(x.unit)}</td><td class="n">${fq(x.in_store)}</td><td class="n"><b>${num(x.to_buy) > 0 ? fq(x.to_buy) + ' ' + esc(x.unit) : '—'}</b></td>${canSeeCost() ? `<td class="n">${num(x.to_buy) > 0 && num(x.last_cost) ? peso(num(x.to_buy) * num(x.last_cost)).replace('.00', '') : ''}</td>` : ''}</tr>`)}
   </tbody></table></div>
   <div class="row wrap mt"><span class="small mut">${buy.length} to buy${canSeeCost() && cost ? ' · est. ' + peso(cost).replace('.00', '') : ''}${est ? ' · estimates come from draft recipes or estimated cooked yields' : ''}</span><span class="sp"></span>
     ${buy.length ? `<button class="pri" data-act="coMake" data-d="${d}">${res.pr ? 'Update' : 'Create'} purchase request</button>` : '<b class="ok-t">The store has everything.</b>'}</div>` : '<p class="mut">None of these dishes has a recipe yet.</p>'}`;
}
ACT.coCalc = async el => {
  const lines = coLines(); if (!lines.length) return toast('Nothing to cook.', true);
  const res = await db.rpc('commissary_order', { p_lines: lines, p_loc: document.getElementById('coLoc')?.value || null, p_make: false, p_date: el.dataset.d });
  document.getElementById('coOut').innerHTML = coHtml(res, el.dataset.d);
};
ACT.coMake = async el => {
  const lines = coLines(); if (!lines.length) return toast('Nothing to cook.', true);
  const res = await db.rpc('commissary_order', { p_lines: lines, p_loc: document.getElementById('coLoc')?.value || null, p_make: true, p_date: el.dataset.d });
  if (!res.pr) return toast('Nothing to buy: the store has everything.');
  toast(`${res.pr}: ${res.lines} item${res.lines === 1 ? '' : 's'} to buy for the commissary`); if (member('catering')) go('#/c/pr/' + res.pr_id); else document.getElementById('coOut').innerHTML = coHtml(res, el.dataset.d) + `<p class="alert ok">Sent to purchasing as <b>${esc(res.pr)}</b>.</p>`;
};
// date-only arithmetic in UTC so the phone's time zone can't shift the day
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekStart = d => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));   // Monday
// Weekly wastage: pesos and share of what was cooked, worst dishes, by reason; staff meals, complimentary, catering transfers
function kWeekWaste(km, list) {
  const T = kMoveTotals(km), w = km.filter(m => m.kind === 'waste'), byDish = {}, byWhy = {};
  w.forEach(m => { const x = byDish[m.dish_id] ||= { q: 0, v: 0 }; x.q += num(m.qty); x.v += kmVal(m); byWhy[m.reason || 'other'] = (byWhy[m.reason || 'other'] || 0) + kmVal(m); });
  const cookedV = list.reduce((a, x) => a + x.in * num((km.find(m => m.dish_id === x.id) || {}).unit_cost || 0), 0);
  const wq = w.reduce((a, m) => a + num(m.qty), 0), cq = list.reduce((a, x) => a + x.in, 0);
  const worst = Object.entries(byDish).sort((a, b) => b[1].v - a[1].v).slice(0, 5);
  return `<div class="card"><h3>Wastage and pull-outs</h3>
    <div class="mline"><span><b>Wastage</b>${cq ? ` · ${(wq / cq * 100).toFixed(1)}% of portions cooked` : ''}</span><span class="sp"></span><b class="${T.waste ? 'bad-t' : ''}">${peso(T.waste || 0).replace('.00', '')}</b></div>
    ${Object.entries(byWhy).map(([k, v]) => `<div class="mline small"><span>&nbsp;&nbsp;${esc(KM_WHY[k] || k)}</span><span class="sp"></span><span>${peso(v).replace('.00', '')}</span></div>`).join('')}
    ${worst.length ? `<p class="small mut" style="margin:6px 0 2px">Most wasted</p>${worst.map(([id, x]) => `<div class="mline small"><span>${esc(S.dishById[id]?.name || '?')}</span><span class="sp"></span><span>${fq(x.q)} · ${peso(x.v).replace('.00', '')}</span></div>`).join('')}` : ''}
    <div class="mline" style="margin-top:6px"><span>Staff meals</span><span class="sp"></span><b>${peso(T.staff_meal || 0).replace('.00', '')}</b></div>
    <div class="mline"><span>Complimentary</span><span class="sp"></span><b>${peso(T.comp || 0).replace('.00', '')}</b></div>
    <div class="mline"><span>Sent to catering · back</span><span class="sp"></span><b>${peso(T.to_catering || 0).replace('.00', '')} · ${peso(T.from_catering || 0).replace('.00', '')}</b></div>
    ${km.some(m => m.cost_est) ? '<p class="small mut">Some values are estimates (a third of the menu price) until those recipes are costed.</p>' : ''}</div>`;
}
async function kWeek(w) {
  const from = weekStart(w || today()), to = addDays(from, 6);
  const rows = await db.select('dish_day_counts', { gte: { count_date: from }, lte: { count_date: to }, order: [['count_date']] });
  const km = await db.select('kitchen_moves', { gte: { count_date: from }, lte: { count_date: to } }).catch(() => null);
  const menu = Object.fromEntries((await db.select('restaurant_menu', { cols: 'dish_id,section,protein' })).map(m => [m.dish_id, m]));
  const by = {}; rows.forEach(r => { const x = by[r.dish_id] ||= { id: r.dish_id, start: num(r.beginning), in: 0, out: 0, sold: 0, end: 0, notes: [] };
    x.in += num(r.produced); x.out += num(r.pulled_out); x.sold += num(r.sold); x.end = num(r.ending); if (r.note) x.notes.push(fmtD(r.count_date).split(',')[0] + ': ' + r.note); });
  const list = Object.values(by).map(x => ({ ...x, name: S.dishById[x.id]?.name || '?', section: menu[x.id]?.section || '' })).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name));
  const days = new Set(rows.map(r => r.count_date)).size, T = k => list.reduce((s, x) => s + x[k], 0);
  const top = list.filter(x => x.sold > 0).slice(0, 5), pulled = list.filter(x => x.out > 0).sort((a, b) => b.out - a.out).slice(0, 5), idle = list.filter(x => !x.sold && (x.start || x.in));
  return `<div class="card"><div class="row wrap"><a class="btn ghost" href="#/r/kitchen/week/${addDays(from, -7)}">‹ Previous</a><b>${esc(fmtD(from))} – ${esc(fmtD(to))}</b>${from < weekStart(today()) ? `<a class="btn ghost" href="#/r/kitchen/week/${addDays(from, 7)}">Next ›</a>` : ''}<span class="sp"></span><span class="small mut">${days} of 7 days counted</span>${days ? `<button class="pdf" data-act="kWeekPdf" data-w="${from}">Weekly report (PDF)</button>` : ''}</div></div>
   ${list.length ? `<div class="kpis"><div class="kpi"><span>Portions sold</span><b>${fq(T('sold'))}</b></div><div class="kpi"><span>Cooked</span><b>${fq(T('in'))}</b></div><div class="kpi ${T('out') ? 'bad' : ''}"><span>Pulled out</span><b>${fq(T('out'))}</b></div></div>
   <div class="two"><div class="card"><h3>Best sellers</h3>${top.map((x, i) => `<div class="mline"><span>${i + 1}. ${esc(x.name)}</span><span class="sp"></span><b>${fq(x.sold)}</b></div>`).join('') || '<span class="mut small">No sales recorded.</span>'}</div>
     ${km ? kWeekWaste(km, list) : `<div class="card"><h3>Pulled out — check waste</h3>${pulled.map(x => `<div class="mline"><span>${esc(x.name)}</span><span class="sp"></span><b class="warn-t">${fq(x.out)}</b></div>`).join('') || '<span class="mut small">None.</span>'}</div>`}</div>
   ${idle.length ? `<p class="small mut">In stock but not sold this week: ${idle.map(x => esc(x.name)).join(', ')}</p>` : ''}
   <div class="card tw"><table><thead><tr><th>Dish</th><th class="n">Beg</th><th class="n">Cooked</th><th class="n">Pull-out</th><th class="n">Sold</th><th class="n">End</th></tr></thead><tbody>
   ${list.map(x => `<tr><td>${esc(x.name)}<div class="small mut">${esc(x.section)}${x.notes.length ? ' · ' + esc(x.notes.join(' · ')) : ''}</div></td><td class="n">${fq(x.start)}</td><td class="n">${x.in ? fq(x.in) : ''}</td><td class="n ${x.out ? 'warn-t' : ''}">${x.out ? fq(x.out) : ''}</td><td class="n"><b>${fq(x.sold)}</b></td><td class="n">${fq(x.end)}</td></tr>`).join('')}
   </tbody></table></div>` : '<div class="empty">No counts this week.</div>'}`;
}
/* ================= Kitchen stocks reports (PDF): one A4 page, same layout as the /ops daily and weekly reports ================= */
function kReportHtml(title, sub, stats, groups, notes, extra, needs) {
  const C = { navy: '#1A2C54', gold: '#F6E3B4', orange: '#E89908', cream: '#F3EFE2', line: '#E4DFC8', mut: '#4A5265', red: '#A3271F' };
  const th = 'font-size:7pt;color:' + C.mut + ';text-align:right;font-weight:600;padding:1px 3px;border-bottom:.6pt solid #9C9479';
  const td = 'padding:1.4px 3px;text-align:right;border-bottom:.4pt solid ' + C.line + ';font-size:8.4pt';
  const v = x => x === 0 || x === '' || x == null ? '' : fq(x);
  const tbl = g => `<table style="width:100%;border-collapse:collapse;margin-bottom:5px"><tr><td colspan="6" style="background:${C.gold};border-left:3pt solid ${C.orange};font-weight:700;padding:2px 5px;font-size:8.8pt">${esc(g.cat)}</td></tr>
    <tr><th style="${th};text-align:left;width:44%">Dish</th><th style="${th}">Beg</th><th style="${th}">In</th><th style="${th}">Out</th><th style="${th}">Sold</th><th style="${th}">End</th></tr>
    ${g.rows.map(r => `<tr><td style="${td};text-align:left">${esc(r.name)}${r.n ? ' *' : ''}</td><td style="${td}">${fq(r.b)}</td><td style="${td}">${v(r.i)}</td><td style="${td}">${v(r.o)}</td><td style="${td}"><b>${v(r.s)}</b></td><td style="${td}${r.e < 0 ? ';color:' + C.red : ''}"><b>${fq(r.e)}</b></td></tr>`).join('')}</table>`;
  const hOf = g => g.rows.length + 2.2, prodH = needs?.length ? needs.length + 3 : 0, noteH = notes.length ? notes.length + 1.5 : 0;
  const total = groups.reduce((a, g) => a + hOf(g), 0) + prodH + noteH; let acc = 0; const L = [], R = [];
  groups.forEach(g => { const left = acc + hOf(g) / 2 <= total / 2; (left ? L : R).push(g); if (left) acc += hOf(g); });
  const lh = L.reduce((a, g) => a + hOf(g), 0), rh = R.reduce((a, g) => a + hOf(g), 0), prodLeft = lh <= rh;
  const prod = needs?.length ? `<table style="width:100%;border-collapse:collapse;border:.8pt solid ${C.orange};background:#FFFBF0"><tr><td colspan="4" style="font-weight:700;color:#7A4E00;font-size:8.6pt;padding:3px 5px">For production / purchase request</td></tr>
      <tr><th style="${th};text-align:left">Dish</th><th style="${th}">End</th><th style="${th}">Par</th><th style="${th}">Need</th></tr>
      ${needs.map(r => `<tr><td style="${td};font-size:7.8pt;text-align:left">${esc(r.name)}</td><td style="${td};font-size:7.8pt${r.e <= 0 ? ';color:' + C.red : ''}">${fq(r.e)}</td><td style="${td};font-size:7.8pt">${fq(r.par)}</td><td style="${td};font-size:7.8pt"><b>${fq(r.need)}</b></td></tr>`).join('')}
      <tr><td colspan="4" style="font-size:6.8pt;color:#5B6478;padding:2px 5px">Need = Par − End (dishes below their low level).</td></tr></table>` : '';
  const nts = notes.length ? `<div style="font-size:9pt;font-weight:700;margin:0 0 2px">Notes / remarks</div>${notes.map(n => `<div style="font-size:8.2pt;margin:1px 0">* ${esc(n)}</div>`).join('')}` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4;margin:10mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:Arial,sans-serif;color:#14213F;margin:0}
    .bar{text-align:center;padding:10px;background:#F7F4EA}.bar button{font:600 13px Arial;border:0;border-radius:8px;padding:10px 18px;background:#1A2C54;color:#fff;cursor:pointer;margin:0 4px}.bar .alt{background:#E4DFC8;color:#14213F}@media print{.bar{display:none}}</style></head><body>
    <div class="bar"><button onclick="print()">Save as PDF / Print</button><button class="alt" onclick="close()">Close</button></div>
    <div style="font-size:8.5pt;color:${C.mut};border-bottom:1.5pt solid ${C.navy};padding-bottom:4px;margin-bottom:6px">${sub}</div>
    <table style="width:100%;border-collapse:separate;border-spacing:4px 0;margin:0 -4px 7px"><tr>${stats.map(([l, x]) => `<td style="background:${C.cream};padding:4px 6px"><div style="font-size:7.5pt;color:${C.mut};text-transform:uppercase">${l}</div><div style="font-size:11.5pt;font-weight:700">${x}</div></td>`).join('')}</tr></table>
    ${extra || ''}
    <table style="width:100%;border-collapse:collapse"><tr><td style="width:50%;vertical-align:top;padding-right:3.5mm">${L.map(tbl).join('')}${prodLeft ? prod : ''}${prodLeft ? '' : nts}</td>
      <td style="width:50%;vertical-align:top;padding-left:3.5mm">${R.map(tbl).join('')}${prodLeft ? '' : prod}<div style="margin-top:6px">${prodLeft ? nts : ''}</div></td></tr></table>
    <table style="width:100%;margin-top:14px;font-size:7.5pt;color:${C.mut}"><tr><td style="width:46%;border-top:.7pt solid #14213F;padding-top:2px">Prepared by</td><td style="width:8%"></td><td style="width:46%;border-top:.7pt solid #14213F;padding-top:2px">Checked by</td></tr></table>
    <script>window.onload=function(){setTimeout(function(){print()},400)}<\/script></body></html>`;
}
function kOpenWin() { const w = window.open('', '_blank'); if (!w) toast('Your browser blocked the report window. Allow pop-ups for romualdos.ph.', true); else w.document.write('<p style="font:14px Arial;padding:20px">Preparing the report…</p>'); return w; }
function kShow(w, html) { if (!w) return; w.document.open(); w.document.write(html); w.document.close(); }
const kSecGroups = rows => kGroups(rows, 'section').map(([cat, list]) => ({ cat: cat || 'Others', rows: list }));
ACT.kDayPdf = async el => {
  const d = el.dataset.d || S.kDate || today(), w = kOpenWin(); if (!w) return;
  try {
    const [rows, [day]] = await Promise.all([db.rpc('kitchen_sheet', { p_date: d }), db.select('kitchen_days', { eq: { count_date: d } })]);
    const used = rows.filter(r => r.saved || [r.beginning, r.produced, r.pulled_out, r.sold].some(x => num(x)));
    if (!day && !rows.some(r => r.saved)) { w.close(); return toast(`No count was saved for ${fmtD(d)}.`, true); }
    const whoId = day?.saved_by || (await db.select('dish_day_counts', { cols: 'counted_by', eq: { count_date: d }, order: [['updated_at', false]], limit: 1 }).catch(() => []))[0]?.counted_by;
    const by = (whoId ? (await db.select('profiles', { cols: 'full_name', eq: { id: whoId } }))[0]?.full_name : '') || (day?.note || '').replace(/^Counted by /, '').replace(/ \(copied from \/ops\)$/, '');
    const R = used.map(r => ({ ...r, b: num(r.beginning), i: num(r.produced), o: num(r.pulled_out), s: num(r.sold), e: kEnd(r), n: r.note || '' }));
    const needs = R.filter(r => r.e < num(r.min_level)).map(r => ({ name: r.name, e: r.e, min: num(r.min_level), par: num(r.par), need: Math.max(0, Math.ceil(num(r.par) - r.e)), sort: r.sort }))
      .sort((a, b) => (a.e - a.min) - (b.e - b.min) || a.sort - b.sort);
    const T = k => Math.round(R.reduce((a, r) => a + r[k], 0) * 100) / 100, neg = R.filter(r => r.e < 0).length;
    kShow(w, kReportHtml('Kitchen stocks · ' + d, `${esc(fmtLong(d))} · Encoded by: <b>${esc(by || '—')}</b>`,
      [['Dishes counted', R.length], ['Stock in', T('i')], ['Pulled out', T('o')], ['Sold', T('s')], ['Ending stock', T('e')], ...(neg ? [['Below zero', neg]] : [])],
      kSecGroups(R), R.filter(r => r.n).map(r => r.name + ': ' + r.n), '', needs));
  } catch (err) { w.close(); toast(err.message, true); }
};
ACT.kWeekPdf = async el => {
  const from = weekStart(el.dataset.w || today()), to = addDays(from, 6), w = kOpenWin(); if (!w) return;
  try {
    const [rows, menu] = await Promise.all([db.select('dish_day_counts', { gte: { count_date: from }, lte: { count_date: to }, order: [['count_date']] }), db.select('restaurant_menu', { cols: 'dish_id,section,protein,sort' })]);
    if (!rows.length) { w.close(); return toast('No daily counts saved for this week.', true); }
    const M = Object.fromEntries(menu.map(m => [m.dish_id, m])), by = {};
    rows.forEach(r => { const x = by[r.dish_id] ||= { b: num(r.beginning), i: 0, o: 0, s: 0, e: 0, notes: [] };
      x.i += num(r.produced); x.o += num(r.pulled_out); x.s += num(r.sold); x.e = num(r.ending); if (r.note) x.notes.push(fmtD(r.count_date).split(',')[0] + ': ' + r.note); });
    const list = Object.entries(by).map(([id, x]) => ({ ...x, name: S.dishById[id]?.name || '?', section: M[id]?.section || 'Others', sort: M[id]?.sort ?? 999, n: x.notes.join('; ') }));
    const days = [...new Set(rows.map(r => r.count_date))], missing = []; for (let d = from; d <= to && d <= today(); d = addDays(d, 1)) if (!days.includes(d)) missing.push(d);
    const top = [...list].filter(r => r.s > 0).sort((a, b) => b.s - a.s).slice(0, 5), po = list.filter(r => r.o > 0).sort((a, b) => b.o - a.o).slice(0, 5), slow = list.filter(r => !r.s && (r.b || r.i));
    const T = k => Math.round(list.reduce((a, r) => a + r[k], 0) * 100) / 100;
    const extra = `<table style="width:100%;border-collapse:collapse;margin-bottom:6px;font-size:8.4pt"><tr><td style="width:50%;vertical-align:top;padding-right:3.5mm"><div style="font-size:9pt;font-weight:700">Best sellers</div>${top.map((r, i) => `<div>${i + 1}. ${esc(r.name)} — <b>${fq(r.s)}</b></div>`).join('') || '<div>None</div>'}</td>
      <td style="width:50%;vertical-align:top;padding-left:3.5mm"><div style="font-size:9pt;font-weight:700">Most pulled out</div>${po.map((r, i) => `<div>${i + 1}. ${esc(r.name)} — <b>${fq(r.o)}</b></div>`).join('') || '<div>None</div>'}${slow.length ? `<div style="margin-top:3px"><b>Not sold this week:</b> ${slow.map(r => esc(r.name)).join(', ')}</div>` : ''}</td></tr></table>`;
    kShow(w, kReportHtml('KITCHEN STOCKS · WEEKLY REPORT', `<b>Kitchen stocks · weekly report</b> · ${esc(fmtD(from))} – ${esc(fmtD(to))} · ${days.length} day${days.length === 1 ? '' : 's'} counted${missing.length ? ' · missing ' + missing.map(x => esc(fmtD(x).split(', ').slice(0, 2).join(' '))).join(', ') : ''}`,
      [['Dishes', list.length], ['Stock in', T('i')], ['Pulled out', T('o')], ['Sold', T('s')], ['Ending stock', T('e')]],
      kSecGroups(list.sort((a, b) => a.sort - b.sort)), list.filter(r => r.n).map(r => r.name + ' — ' + r.n), extra, null));
  } catch (err) { w.close(); toast(err.message, true); }
};

async function kDishes() {
  const rows = await db.select('restaurant_menu', { order: [['sort']] });
  const sections = [...new Set(rows.map(r => r.section))];
  const noPrice = rows.filter(r => r.on_pos && r.price == null).length;
  return `<p class="lede">Everything sold at the restaurant. <b>Price</b> is what the POS charges. <b>Counted</b> = included in the daily Kitchen stocks count (cooked dishes); drinks, rice and add-ons are usually on the POS but not counted. <b>Par</b> = cook back up to this many portions; <b>Low</b> = below this it goes on the restock list. Changes save by themselves.</p>
   ${noPrice ? `<div class="alert warn"><b>${noPrice} item${noPrice > 1 ? 's have' : ' has'} no price yet</b> — they can't be rung up on the POS until a price is set.</div>` : ''}
   <input class="search" placeholder="Find…" data-filter="#rmTable tbody tr">
   <div class="card tw"><table id="rmTable"><thead><tr><th>Item</th><th>Menu section</th><th>Main ingredient</th><th class="n">Price ₱</th><th class="n">On POS</th><th class="n">Counted</th><th class="n">Par</th><th class="n">Low</th></tr></thead><tbody>
   ${rows.map(r => `<tr data-rm="${r.dish_id}"><td>${esc(S.dishById[r.dish_id]?.name || '?')}</td>
     <td><input list="dl-sec" data-rmf="section" value="${esc(r.section)}"></td><td><select data-rmf="protein">${KPROT_ORDER.map(p => opt(p, p, p === r.protein)).join('')}</select></td>
     <td class="n"><input class="qty ${r.on_pos && r.price == null ? 'need' : ''}" type="number" min="0" step="any" data-rmf="price" value="${r.price ?? ''}" placeholder="—"></td>
     <td class="n"><input type="checkbox" data-rmf="on_pos" ${r.on_pos ? 'checked' : ''}></td><td class="n"><input type="checkbox" data-rmf="active" ${r.active ? 'checked' : ''}></td>
     <td class="n"><input class="qty" type="number" min="0" step="1" data-rmf="par" value="${num(r.par)}"></td><td class="n"><input class="qty" type="number" min="0" step="1" data-rmf="min_level" value="${num(r.min_level)}"></td></tr>`).join('')}
   </tbody></table><datalist id="dl-sec">${sections.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
   <form class="card addline" data-form="addKDish"><input name="name" placeholder="Add an item (dish, drink, rice, add-on)" list="dl-dishes-all" required><input name="section" list="dl-sec" placeholder="Menu section" required><input name="price" type="number" min="0" step="any" placeholder="Price ₱" class="qty"><label class="tick"><input type="checkbox" name="counted" checked> Counted daily</label><button class="pri">Add</button></form>
   <datalist id="dl-dishes-all">${S.dishes.map(d => `<option value="${esc(d.name)}">`).join('')}</datalist>`;
}
document.addEventListener('change', async e => {
  const f = e.target.dataset?.rmf; if (!f) return; const id = e.target.closest('[data-rm]').dataset.rm;
  const v = ['active', 'on_pos'].includes(f) ? e.target.checked : f === 'price' ? (e.target.value === '' ? null : num(e.target.value)) : ['par', 'min_level'].includes(f) ? num(e.target.value) : e.target.value.trim();
  try { await db.update('restaurant_menu', { [f]: v }, { dish_id: id }); toast('Saved'); } catch (err) { toast(err.message, true); }
});
FORMS.addKDish = async f => {
  let id = S.dishes.find(d => d.name.toLowerCase() === f.name.trim().toLowerCase())?.id;
  if (!id) id = (await db.insert('dishes', { name: f.name.trim(), category: 'Others', course: 'Main', sold_as: ['restaurant'] }))[0].id;
  const max = (await db.select('restaurant_menu', { cols: 'sort', order: [['sort', false]], limit: 1 }))[0]?.sort || 0;
  await db.upsert('restaurant_menu', { dish_id: id, section: f.section.trim(), sort: max + 10, active: !!f.counted, on_pos: true, price: f.price === '' || f.price == null ? null : num(f.price) }, 'dish_id');
  await loadMaster(); toast('Added to the daily count'); refresh();
};

/* ================= RESTAURANT · POS (order taking) ================= */
// Tablet POS laid out like the common café POS: dark menu grid on the left, the bill on the right.
// Tap dishes → tap cash notes → Charge. Each tile shows the portions left from today's kitchen count.
// Prices, service charge and Senior/PWD discounts are worked out by the database; paying adds the dishes to the kitchen's Sold.
// The BIR invoice still comes from the registered POS — the slip printed here says so.
const POS = { order: null, menu: [], sec: 'All', q: '', t: null, busy: false, settings: null, shift: null, tab: undefined, cash: 0, left: {}, drawer: false, search: false, ver: 0, saved: 0 };   // ver/saved: edits made vs. edits stored
const KIND_L = { dine_in: 'Dine-in', take_out: 'Take-out', pick_up: 'Pick-up', delivery: 'Delivery' };
const KIND_I = { dine_in: IC.plate(16), take_out: IC.bag(16), pick_up: IC.clock(16), delivery: IC.bike(16) };
const PROT_C = { Chicken: '#e8a33d', Pork: '#d9577a', Beef: '#c2412d', 'Fish & Seafood': '#3b8fd9', 'Veggies and Produce': '#46a35a', 'Noodles & Pasta': '#9b6ad8', Rice: '#b8ab8a', Others: '#7d8597' };
const posCan = () => can('restaurant', 'cashier', 'manager', 'staff');
const posCash = () => can('restaurant', 'cashier', 'manager');
function posBlank() { return { id: null, kind: 'dine_in', table_no: '', pax: 1, seniors: 0, customer: '', note: '', lines: [], subtotal: 0, sc_amount: 0, discount: 0, total: 0, order_no: null }; }
function posTotals(o) {   // preview while tapping; the database recalculates on every save
  const st = POS.settings || { sc_rate: 10, senior_pct: 20 }, sub = o.lines.reduce((a, l) => a + num(l.qty) * num(l.price), 0);
  const sc = o.kind === 'dine_in' ? Math.round(sub * num(st.sc_rate)) / 100 : 0;
  const disc = o.seniors > 0 ? Math.round(sub * Math.min(o.seniors, o.pax) / Math.max(o.pax, 1) * num(st.senior_pct)) / 100 : 0;
  return { sub, sc, disc, total: Math.round((sub + sc - disc) * 100) / 100 };
}
routes['r/pos'] = async arg => {
  if (!can('restaurant', 'cashier', 'manager', 'staff')) return '<div class="card">The POS is for cashiers and restaurant staff. <a href="#/reservations">Reservations</a> · <a href="#/r/kitchen">86 &amp; running low</a></div>';
  if (!posCan()) return '<div class="card">The POS is for cashiers, servers and managers. Ask the owner to add the Cashier or Staff job in Restaurant.</div>';
  const dev = await db.rpc('pos_device_status').catch(() => ({ registered: true }));   // before the database update: no lock yet
  if (!dev.registered && !isAdmin()) return `<div class="card"><h2>This device isn't a POS tablet</h2>
    <p>The POS works only on the restaurant's registered tablet, so sales can't be rung up from personal phones.</p>
    <p class="small mut">Owner: to make this tablet a POS, open <b>People → POS tablets</b> on this tablet and tap <b>Register this device</b>.</p>
    <div class="row" style="flex-wrap:wrap;gap:8px"><a class="btn" href="#/r/sales">Sales today</a><a class="btn ghost" href="#/r/kitchen">Kitchen stocks</a><a class="btn ghost" href="#/">Home</a></div></div>`;
  if (!dev.registered && !POS.ownerNoted) { POS.ownerNoted = true; setTimeout(() => toast('Owner access: this device isn\'t a registered POS tablet.'), 300); }
  let menu, st, shift, open, sheet;
  try {
    [menu, [st], [shift], open, sheet] = await Promise.all([
      db.select('restaurant_menu', { eq: { on_pos: true }, order: [['sort']] }), db.select('pos_settings'),
      db.select('pos_shifts', { order: [['opened_at', false]], limit: 1 }), db.select('pos_orders', { eq: { status: 'open' }, order: [['opened_at']] }),
      db.rpc('kitchen_sheet', { p_date: today() }).catch(() => [])]);
  } catch (e) {
    const C = posCacheGet(); if (!isNetErr(e) || !C) throw e;
    posGoOffline(); POS.menu = C.menu; POS.settings = C.settings; POS.shift = C.shift; POS.open = []; POS.left = {};
    POS.tables = C.tables; POS.layout = C.layout; POS.res = []; POS.order = arg !== 'new' && POS.order?.lines?.length ? POS.order : posBlank(); POS.cash = 0; POS.view = 'menu'; POS.drawer = false; POS.pick = false;
    return posHtml();
  }
  if (pqLoad().length) setTimeout(() => pqSync(), 0);   // anything rung up offline earlier: upload now
  POS.menu = menu.map(m => ({ ...m, name: S.dishById[m.dish_id]?.name || '?' })); POS.settings = st; POS.shift = shift && !shift.closed_at ? shift : null; POS.open = open;
  POS.left = Object.fromEntries(sheet.map(r => [r.dish_id, num(r.ending)]));      // portions left per counted dish
  if (arg && arg !== 'new') { const [o] = await db.select('pos_orders', { eq: { id: arg } }); POS.order = o && o.status === 'open' ? { ...o, lines: await db.select('pos_lines', { eq: { order_id: arg }, order: [['created_at']] }) } : posBlank(); POS.cash = 0; POS.saved = POS.ver; }
  else if (arg === 'new' || !POS.order || (POS.order.id && !open.some(o => o.id === POS.order.id))) { POS.order = posBlank(); POS.cash = 0; POS.saved = POS.ver; }
  POS.drawer = false;
  POS.tables = await floorLoad(); POS.layout = await floorActive();
  POS.res = await db.select('reservations', { eq: { res_date: today() } }).catch(() => []);
  if (POS.tables) { const mine = POS.tables.filter(t => layOf(t) === POS.layout); POS.tables = mine.length ? mine : POS.tables.filter(t => layOf(t) === 'Default'); }
  if (!arg && POS.tables?.some(t => isTbl(t)) && !POS.order.lines.length) POS.view = 'floor'; else if (arg) POS.view = 'menu';
  POS.pick = false; setTimeout(() => readyPoll(true), 0); posCacheSet();
  return posHtml();
};
function posLeft(m) {   // portions left after what is already on this order (null = dish not counted)
  if (!(m.dish_id in POS.left) || !m.active) return null;
  const onOrder = POS.order.lines.filter(l => l.dish_id === m.dish_id).reduce((a, l) => a + num(l.qty), 0);
  return POS.left[m.dish_id] - onOrder;
}
function posSum(o) {
  const T = posTotals(o), change = POS.cash - T.total, short = POS.cash && change < 0;
  return `<div class="p-sum">
    <div class="ps-row"><span>Subtotal</span><span>${peso(T.sub)}</span></div>
    ${T.sc ? `<div class="ps-row"><span>Service charge ${fq(POS.settings?.sc_rate ?? 10)}%</span><span>${peso(T.sc)}</span></div>` : ''}
    ${T.disc ? `<div class="ps-row disc"><span>Senior / PWD (${o.seniors} of ${o.pax})</span><span>−${peso(T.disc)}</span></div>` : ''}
    <div class="ps-total"><span>Total</span><b>${peso(T.total)}</b></div>
    ${POS.cash ? `<div class="ps-cash ${short ? 'short' : ''}"><span>Cash ${peso(POS.cash)}</span><b>${short ? 'Still due ' + peso(-change) : 'Change ' + peso(change)}</b></div>` : ''}
  </div>`;
}
// Bill printed = the table moves from Ordering to Billing (kept on this tablet; remembers the total that was printed)
const posBilledMap = () => { try { return JSON.parse(localStorage.getItem('rom-billed') || '{}'); } catch (e) { return {}; } };
const posBilledSet = (id, total) => { try { const m = posBilledMap(); if (total === null) delete m[id]; else m[id] = { t: total, at: Date.now() };
  for (const k in m) if (Date.now() - m[k].at > 864e5) delete m[k]; localStorage.setItem('rom-billed', JSON.stringify(m)); } catch (e) {} };
// 'billing' = bill printed and nothing changed since; 'changed' = dishes added or removed after the bill was printed
// Shared by all POS tablets once SQL 43 is run (pos_orders.billed_total); until then this tablet remembers it
const posStage = o => { if (!o?.id) return 'ordering';
  const t = o.billed_total !== undefined ? o.billed_total : posBilledMap()[o.id]?.t;
  if (t === null || t === undefined) return 'ordering'; return Math.abs(num(t) - num(o.total)) < 0.01 ? 'billing' : 'changed'; };
const POS_LOW = 3;   // "only a few left" warning on the tile
function posTile(m, o) {
  const left = posLeft(m), inO = o.lines.filter(l => l.dish_id === m.dish_id).reduce((a, l) => a + num(l.qty), 0);
  const out = left !== null && left <= 0, low = left !== null && left > 0 && left <= POS_LOW;
  const stock = left === null ? '' : out ? '<span class="st out">Sold out</span>' : `<span class="st ${low ? 'low' : ''}">${fq(left)} left</span>`;
  return `<button type="button" class="p-tile${out ? ' out' : ''}${inO ? ' in' : ''}" style="--c:${PROT_C[m.protein] || PROT_C.Others}" data-posadd="${m.dish_id}" title="${esc(m.name)}">
    ${inO ? `<i class="q">${fq(inO)}</i>` : ''}<b class="nm">${esc(m.name)}</b><span class="ft"><span class="pr">${peso(m.price).replace('.00', '')}${isSig(m.name) ? '<i class="sig-t" title="Romualdo\'s signature dish: recommend it">Signature</i>' : ''}</span>${stock}</span></button>`;
}
function posRail(o, T, unsent) {
  const st = posStage(o), dine = o.kind === 'dine_in', settleHot = !dine || st === 'billing', paid = o.lines.length && posCash();
  const tables = POS.tables?.some(t => isTbl(t)), held = o.lines.filter(l => l.held && !l.sent_at).reduce((a, l) => a + num(l.qty), 0);
  return `<div class="p-rail">
    <button type="button" class="r-btn${dine && st !== 'billing' && o.lines.length && !unsent && !held ? ' next' : ''}" data-act="posPreBill"${o.lines.length ? '' : ' disabled'}>${st === 'ordering' ? 'Print bill' : 'Print bill again'}</button>
    <button type="button" class="r-btn${POS.tab === 'discount' ? ' on' : ''}" data-postab="discount">Guests &amp; Senior/PWD${o.seniors ? ` <em>${o.seniors}</em>` : ''}</button>
    ${dine ? `<button type="button" class="r-btn" ${tables ? 'data-pospick' : 'data-act="posTransfer"'}${o.id || o.lines.length ? '' : ' disabled'}>Transfer table</button>` : ''}
    <button type="button" class="r-btn" data-act="posSplit"${o.lines.reduce((a, l) => a + num(l.qty), 0) > 1 ? '' : ' disabled'}>Split check</button>
    <button type="button" class="r-btn" data-act="posBill"${paid ? '' : ' disabled'}>Pay several ways</button>
    <button type="button" class="r-btn sm" data-act="kSlip" title="Print a kitchen slip on this tablet each time you tap Send">Kitchen slip: ${kSlipOn() ? 'On' : 'Off'}</button>
    ${o.id && (!o.lines.some(l => l.sent_at) || can('restaurant', 'manager')) ? '<button type="button" class="r-btn sm danger" data-act="posVoid">Void order</button>' : ''}
    <span class="sp"></span>
    ${held ? `<button type="button" class="r-fire" data-act="posFire">Fire held <em>${fq(held)}</em></button>` : ''}
    <button type="button" class="r-send${unsent ? ' hot' : ''}" data-act="posSend"${unsent ? '' : ' disabled'}><span>Send to kitchen</span>${unsent ? `<em>${fq(unsent)} new</em>` : '<small>All sent</small>'}</button>
    <div class="r-settle${settleHot ? ' hot' : ''}"><small>${dine && st !== 'billing' ? 'Settle when the guest asks for the bill' : 'Settle'}</small>
     <button type="button" class="r-cash" data-act="posCharge"${paid ? '' : ' disabled'}>Cash <b>${peso(T.total).replace('.00', '')}</b></button>
     <button type="button" class="r-gcash" data-act="posGcash"${paid ? '' : ' disabled'}>GCash</button></div>
  </div>`;
}
ACT.posTransfer = async () => {
  const o = POS.order, n = prompt(`Move order #${o.order_no || 'new'} to which table?`, o.table_no || ''); if (n === null || !n.trim()) return;
  o.kind = 'dine_in'; o.table_no = n.trim(); posPaint(); posQueueSave(); toast('Moved to table ' + n.trim());
};
function posHtml() {
  const floor = POS.view === 'floor' && !!POS.tables;
  const o = POS.order, T = posTotals(o), first = nick();
  if (POS.tab === 'service') POS.tab = 'change';
  if (POS.tab === undefined) POS.tab = innerHeight > 820 ? 'change' : null;   // short tablets: keypad folded until Cash is tapped
  const priced = POS.menu.filter(m => m.price != null), unpriced = POS.menu.length - priced.length;
  const secs = [...new Set(priced.map(m => m.section))];
  const q = POS.q.trim().toLowerCase();
  const items = priced.filter(m => (q ? m.name.toLowerCase().includes(q) : POS.sec === 'All' || m.section === POS.sec));
  const nItems = o.lines.reduce((a, l) => a + num(l.qty), 0), unsent = o.lines.filter(l => !l.sent_at && !l.held).reduce((a, l) => a + num(l.qty), 0);
  const nextNo = o.order_no || (POS.open.reduce((a, x) => Math.max(a, x.order_no), 0) + 1);
  // All, no search: the menu's own sections as headings, in menu order (staff find dishes where the printed menu has them)
  const grid = q || POS.sec !== 'All' ? items.map(m => posTile(m, o)).join('')
    : secs.map(s => { const l = items.filter(m => m.section === s); return l.length ? `<h4 class="p-sec">${esc(s)}<span>${l.length}</span></h4>${l.map(m => posTile(m, o)).join('')}` : ''; }).join('');
  const tabBody = {
    change: `<div class="notes">${[20, 50, 100, 200, 500, 1000].map((v, i) => `<button type="button" class="note n${i}" data-posnote-cash="${v}">₱${v.toLocaleString()}</button>`).join('')}
       <button type="button" class="note exact" data-posnote-cash="exact">Exact</button><button type="button" class="note clr" data-posnote-cash="0" title="Clear the cash">Clear</button>
       <label class="note-in"><span>₱</span><input type="text" inputmode="decimal" autocomplete="off" placeholder="Type the cash received" data-poscashin value="${POS.cash ? String(+POS.cash.toFixed(2)) : ''}"></label></div>`,
    discount: `<div class="ptab-grid"><label>Guests<span class="step"><button type="button" data-posstep="pax|-1">−</button><b>${o.pax}</b><button type="button" data-posstep="pax|1">＋</button></span></label>
       <label>Senior / PWD<span class="step"><button type="button" data-posstep="seniors|-1">−</button><b>${o.seniors}</b><button type="button" data-posstep="seniors|1">＋</button></span></label>
       <p class="small mut">${fq(POS.settings?.senior_pct ?? 20)}% off each Senior/PWD's share of the bill. Check their ID.</p></div>`,
    print: `<div class="ptab-grid two"><button type="button" class="pbtn" data-act="posPreBill"${o.lines.length ? '' : ' disabled'}>Print bill</button>
       <button type="button" class="pbtn" data-act="posBill"${o.lines.length && posCash() ? '' : ' disabled'}>Pay several ways</button><button type="button" class="pbtn" data-act="posSplit"${nItems > 1 ? '' : ' disabled'}>Split check</button>${o.lines.some(l => l.held && !l.sent_at) ? '<button type="button" class="pbtn" data-act="posFire">Fire held dishes</button>' : ''}${o.id && (!o.lines.some(l => l.sent_at) || can('restaurant', 'manager')) ? '<button type="button" class="pbtn danger" data-act="posVoid">✕ Void order</button>' : ''}<button type="button" class="pbtn" data-act="kSlip" title="Print a kitchen slip on this tablet each time you tap Send">Kitchen slip: ${kSlipOn() ? 'On' : 'Off'}</button></div>`
  }[POS.tab] || '';
  const stage = posStage(o);
  setTimeout(setNet, 0);
  return `<div class="pos2 pos3 pos4">
   <div class="p-left">
    <div class="p-bar"><button type="button" class="ic" data-posdrawer title="Open orders and menu">☰</button><span class="p-brand">R</span>${POS.tables?.some(t => isTbl(t)) || canFloorEdit() ? `<div class="p-view"><button type="button" class="${floor ? 'on' : ''}" data-posview="floor">Tables</button><button type="button" class="${floor ? '' : 'on'}" data-posview="menu">Menu</button></div>` : ''}
     ${floor ? posFloorBar() : `<div class="p-tabs">${['All', ...secs].map(x => `<button type="button" class="${!q && POS.sec === x ? 'on' : ''}" data-possec="${esc(x)}">${esc(x)}<em>${x === 'All' ? priced.length : priced.filter(m => m.section === x).length}</em></button>`).join('')}</div>
     <label class="p-find${q ? ' on' : ''}"><span>⌕</span><input placeholder="Find a dish  ( / )" value="${esc(POS.q)}" data-posq autocomplete="off">${q ? '<button type="button" class="clrq" data-posqclear title="Clear">✕</button>' : ''}</label>`}</div>
    ${floor ? `<div class="p-grid fl-grid">${posFloorHtml()}</div>` : `<div class="p-grid">${grid || (posEditor() ? '' : `<div class="p-empty">${q ? `No dish matches “${esc(POS.q)}”.` : 'No dishes here.'}</div>`)}
     ${posEditor() && !q ? '<button type="button" class="p-tile add" data-act="posNewItem"><b>＋</b><small>Add item</small></button>' : ''}</div>`}
    ${floor ? '' : `<div class="p-foot"><span class="lg"><i style="--c:${PROT_C.Chicken}"></i>Chicken<i style="--c:${PROT_C.Pork}"></i>Pork<i style="--c:${PROT_C.Beef}"></i>Beef<i style="--c:${PROT_C['Fish & Seafood']}"></i>Seafood<i style="--c:${PROT_C['Veggies and Produce']}"></i>Veggies<i style="--c:${PROT_C['Noodles & Pasta']}"></i>Noodles</span>
     <span class="sp"></span>${unpriced ? `<span>${unpriced} hidden — no price yet${can('restaurant', 'manager', 'chef') ? ' · <a href="#/r/kitchen/dishes">set prices</a>' : ''}</span>` : ''}</div>`}
   </div>
   <div class="p-right">
    <div id="posReady">${readyStrip()}</div>
    <div class="p-head"><div class="p-ono"><small>${o.id ? 'Order' : 'New order'}</small><b>#${nextNo}</b></div>
     <div class="p-kind">${Object.entries(KIND_L).map(([k, l]) => `<button type="button" class="${o.kind === k ? 'on' : ''}" data-poskind="${k}"><span>${KIND_I[k]}</span>${l}</button>`).join('')}</div></div>
    <div class="p-meta">${o.kind === 'dine_in' ? `<label>Table<input data-posf="table_no" value="${esc(o.table_no || '')}" inputmode="numeric" placeholder="—"></label>${POS.tables?.some(t => isTbl(t)) ? '<button type="button" class="p-pick" data-pospick>Pick</button>' : ''}` : `<label class="wide">Name<input data-posf="customer" value="${esc(o.customer || '')}" placeholder="Customer"></label>${o.kind !== 'take_out' ? `<label class="wide">${o.kind === 'delivery' ? 'Address' : 'Time'}<input data-posf="note" value="${esc(o.note || '')}" placeholder="${o.kind === 'delivery' ? 'Address / landmark, time' : 'Pick-up time, phone'}"></label>` : ''}`}
     <span class="who">${esc(first)}</span>${POS.shift ? '<span class="dr ok">Drawer open</span>' : posCash() ? '<button type="button" class="dr btn" data-act="posShift">Open drawer</button>' : '<span class="dr">Drawer closed</span>'}</div>
    ${POS.open.filter(x => x.id !== o.id).length ? `<div class="p-open">${POS.open.filter(x => x.id !== o.id).map(x => `<a href="#/r/pos/${x.id}" title="Switch to this order"><b>${x.table_no ? 'T' + esc(x.table_no) : '#' + x.order_no}</b>${KIND_I[x.kind]} ${peso(x.total).replace('.00', '')}</a>`).join('')}<a href="#/r/pos/new" class="new" title="New order">＋</a></div>` : ''}
    <div class="p-items"><span>${fq(nItems)} item${nItems === 1 ? '' : 's'}</span>${o.kind === 'dine_in' && o.lines.length ? `<span class="chip stg ${stage}">${stage === 'billing' ? 'Billing · bill printed' : stage === 'changed' ? 'Bill changed · print again' : 'Ordering'}</span>` : ''}${unsent && o.lines.some(l => l.sent_at) ? `<span class="chip warn">${fq(unsent)} not sent yet</span>` : ''}<span class="sp"></span>${o.lines.length && !o.lines.some(l => l.sent_at) ? '<button type="button" class="lnk" data-posclear>Clear order</button>' : ''}</div>
    <div class="p-lines">${o.lines.length ? o.lines.map((l, i) => `<div class="pl ${l.sent_at ? 'sent' : ''}${l.held && !l.sent_at ? ' held' : ''}${POS.flash === l.dish_id && !l.sent_at ? ' flash' : ''}"><div class="pl-n" data-posnote="${i}"><b>${esc(l.name)}</b><small class="u">${peso(l.price).replace('.00', '')} each${l.sent_at ? ' · <span class="k">sent</span>' : ''}${!l.sent_at ? ` · <button type="button" class="hold${l.held ? ' on' : ''}" data-poshold="${i}" title="${l.held ? 'Held: Send skips it. Tap to release.' : 'Keep it from the kitchen until you tap Fire'}">${l.held ? 'Held' : 'Hold'}</button>` : ''}</small>${l.note ? `<small class="nt">✎ ${esc(l.note)}</small>` : '<small class="add">+ note</small>'}</div>
       <span class="step sm"><button type="button" data-posqty="${i}|-1" aria-label="One less">−</button><b>${fq(l.qty)}</b><button type="button" data-posqty="${i}|1" aria-label="One more">＋</button></span><span class="pl-a">${peso(num(l.qty) * num(l.price)).replace('.00', '')}</span></div>`).join('')
      : `<div class="p-tap"><div class="p-circle">${IC.plate(34)}</div><b>Tap a dish to start order #${nextNo}</b><span>${KIND_L[o.kind]}${o.kind === 'dine_in' ? ' · set the table above' : ''}</span></div>`}</div>
    ${posSum(o)}
    <div class="p-tabs2">${[['change', 'Cash'], ['discount', 'Senior / PWD'], ['print', '⋯ More']].map(([k, l]) => `<button type="button" class="${POS.tab === k ? 'on' : ''}" data-postab="${k}">${l}${k === 'discount' && o.seniors ? ` <em>${o.seniors}</em>` : ''}</button>`).join('')}</div>
    ${tabBody ? `<div class="p-tabbody">${tabBody}</div>` : ''}
    <div class="p-act"><button type="button" class="send" data-act="posSend"${unsent ? '' : ' disabled'}>Send${unsent ? ` <em>${fq(unsent)}</em>` : ''}</button>
     <button type="button" class="charge" data-act="posCharge"${o.lines.length && posCash() ? '' : ' disabled'}>Charge <b>${peso(T.total).replace('.00', '')}</b></button><button type="button" class="gcash" data-act="posGcash"${o.lines.length && posCash() ? '' : ' disabled'}>GCash</button></div>
   </div>
   ${posRail(o, T, unsent)}
   ${POS.drawer ? `<div class="p-drawer" data-posdrawer-bg><div class="p-dpanel"><h2>Open orders</h2>
     ${POS.open.map(x => `<a class="otab ${x.id === o.id ? 'on' : ''}" href="#/r/pos/${x.id}"><b>${x.table_no ? 'Table ' + esc(x.table_no) : '#' + x.order_no + ' · ' + KIND_L[x.kind]}</b><small>${peso(x.total)}</small></a>`).join('') || '<p class="mut small">No open orders.</p>'}
     <a class="btn pri" href="#/r/pos/new">＋ New order</a><hr>
     ${posEditor() ? '<a href="javascript:void 0" data-act="posNewItem">＋ Add an item to the POS</a>' : ''}<a href="#/r/sales">Sales today</a><a href="#/r/kitchen">Kitchen stocks</a>${POS.shift && posCash() ? '<a href="#/r/sales">Close the cash drawer</a>' : ''}<a href="#/">Exit POS</a></div></div>` : ''}
  </div>`;
}
// Re-draw without losing the menu or bill scroll position; a just-added line glows for a moment
function posPaint() {
  const g = $('.p-grid')?.scrollTop || 0, l = $('.p-lines')?.scrollTop || 0;
  $('#main').innerHTML = posHtml();
  const G = $('.p-grid'), L = $('.p-lines'); if (G) G.scrollTop = g;
  if (L) { const f = L.querySelector('.pl.flash'); if (f && POS.flashNew) f.scrollIntoView({ block: 'nearest' }); else L.scrollTop = l; }
  POS.flashNew = false;
}
function posQueueSave() { POS.ver++; clearTimeout(POS.t); POS.t = setTimeout(() => posSave().catch(err => toast(err.message, true)), 700); }
async function posSave() {
  clearTimeout(POS.t); const o = POS.order; if (!o.id && !o.lines.length) return o;
  while (POS.busy) await new Promise(r => setTimeout(r, 120));
  POS.busy = true; const v = POS.ver;
  if (POS.offline && navigator.onLine) await pqSync();   // back online: upload first
  if (POS.offline) { POS.busy = false; return posOfflineKeep(o, v); }
  try {
    const r = await db.rpc('pos_save', { p: { id: o.id, kind: o.kind, table_no: o.table_no, pax: o.pax, seniors: o.seniors, customer: o.customer, note: o.note,
      lines: o.lines.map(l => ({ id: l.id || null, dish_id: l.dish_id, qty: num(l.qty), note: l.note || '', held: !!l.held && !l.sent_at })) } });
    const lines = await db.select('pos_lines', { eq: { order_id: r.id }, order: [['created_at']] });
    const wasNew = !o.id; POS.order = { ...r, lines }; POS.saved = Math.max(POS.saved, v);
    if (wasNew) { history.replaceState(null, '', '#/r/pos/' + r.id); POS.open = await db.select('pos_orders', { eq: { status: 'open' }, order: [['opened_at']] }); }
    else POS.open = POS.open.map(x => x.id === r.id ? r : x);
    if (!$('[data-posq]') || document.activeElement !== $('[data-posq]')) posPaint();
    return POS.order;
  } catch (e) { if (isNetErr(e)) { posGoOffline(); return posOfflineKeep(o, v); } throw e; }
  finally { POS.busy = false; }
}
document.addEventListener('click', async e => {
  if (!current.startsWith('r/pos')) return;
  if (e.target.matches('[data-posdrawer-bg]')) { POS.drawer = false; return posPaint(); }
  const b = e.target.closest('button,[data-posnote]'); if (!b) return; const o = POS.order;
  if (b.dataset.posdrawer !== undefined) { POS.drawer = true; return posPaint(); }
  if (b.dataset.possearch !== undefined) { POS.search = !POS.search; if (!POS.search) POS.q = ''; posPaint(); return $('[data-posq]')?.focus(); }
  if (b.dataset.possec) { POS.sec = b.dataset.possec; POS.q = ''; $('.p-grid') && ($('.p-grid').scrollTop = 0); posPaint(); $('.p-grid').scrollTop = 0; return; }
  if (b.dataset.posqclear !== undefined) { POS.q = ''; posPaint(); return $('[data-posq]')?.focus(); }
  if (b.dataset.postab) { POS.tab = POS.tab === b.dataset.postab ? null : b.dataset.postab; return posPaint(); }
  if (b.dataset.posclear !== undefined) { if (!confirm('Clear this order?')) return; o.lines = []; POS.cash = 0; posPaint(); return o.id ? posQueueSave() : null; }
  if (b.dataset.posnoteCash !== undefined) { const v = b.dataset.posnoteCash; POS.cash = v === 'exact' ? posTotals(o).total : v === '0' ? 0 : POS.cash + Number(v); return posPaint(); }
  if (b.dataset.posadd) { const m = POS.menu.find(x => x.dish_id === b.dataset.posadd), left = posLeft(m);
    if (left !== null && left <= 0 && !confirm(`${m.name} shows 0 portions left in the kitchen count. Add it anyway?`)) return;
    const l = o.lines.find(x => x.dish_id === m.dish_id && !x.sent_at && !x.note && !x.held);
    if (l) l.qty = num(l.qty) + 1; else o.lines.push({ dish_id: m.dish_id, name: m.name, price: m.price, qty: 1 }); POS.flash = m.dish_id; POS.flashNew = true; clearTimeout(POS.ft); POS.ft = setTimeout(() => { POS.flash = null; document.querySelector('.pl.flash')?.classList.remove('flash'); }, 900); posPaint(); return posQueueSave(); }
  if (b.dataset.poshold !== undefined) { const l = o.lines[b.dataset.poshold]; if (!l || l.sent_at) return; l.held = !l.held; posPaint(); return posQueueSave(); }
  if (b.dataset.posqty) { const [i, d] = b.dataset.posqty.split('|').map(Number), l = o.lines[i]; const nq = num(l.qty) + d;
    if (l.sent_at && d < 0 && !can('restaurant', 'manager')) return toast('This dish is already with the kitchen — ask a manager to reduce it.', true);
    if (nq <= 0) o.lines.splice(i, 1); else l.qty = nq; posPaint(); return posQueueSave(); }
  if (b.dataset.posstep) { const [f, d] = b.dataset.posstep.split('|'); o[f] = Math.max(num(o[f]) + Number(d), f === 'pax' ? 1 : 0); if (o.seniors > o.pax) o.seniors = o.pax; posPaint(); return posQueueSave(); }
  if (b.dataset.poskind) { o.kind = b.dataset.poskind; posPaint(); return posQueueSave(); }
  if (b.dataset.posnote !== undefined) { const l = o.lines[b.dataset.posnote]; const n = prompt(`Note for ${l.name} (no onions, extra sauce…):`, l.note || ''); if (n === null) return; l.note = n.trim(); posPaint(); return posQueueSave(); }
});
document.addEventListener('input', e => {
  if (e.target.matches('[data-posq]')) { POS.q = e.target.value; const pos = e.target.selectionStart; posPaint(); const i = $('[data-posq]'); i.focus(); i.setSelectionRange(pos, pos); }
  if (e.target.matches('[data-poscashin]')) {
    const i = e.target; let v = i.value.replace(/[^0-9.]/g, '').replace(/^0+(?=\d)/, ''); const d = v.indexOf('.'); if (d >= 0) v = v.slice(0, d + 1) + v.slice(d + 1).replace(/\./g, '').slice(0, 2);
    if (v !== i.value) i.value = v; POS.cash = num(v); const sum = $('.p-sum'); if (sum) sum.outerHTML = posSum(POS.order); }
});
document.addEventListener('keydown', e => {
  if (!current.startsWith('r/pos')) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (e.key === '/' && !inField) { e.preventDefault(); $('[data-posq]')?.focus(); }
  if (e.key === 'Escape' && document.activeElement?.matches('[data-posq]')) { POS.q = ''; posPaint(); }
  if (e.key === 'Enter' && document.activeElement?.matches('[data-posq]')) { const t = $('.p-grid .p-tile:not(.out):not(.add)'); if (t) { t.click(); POS.q = ''; posPaint(); $('[data-posq]')?.focus(); } }
});
document.addEventListener('change', e => { const f = e.target.dataset?.posf; if (f && POS.order) { POS.order[f] = e.target.value.trim(); posQueueSave(); } });

// ---- add an item (or change a price) straight from the POS — managers and chefs ----
const posEditor = () => can('restaurant', 'manager', 'chef');
const PROT_CAT = { Chicken: 'Chicken', Pork: 'Pork', Beef: 'Beef', 'Fish & Seafood': 'Seafood', 'Veggies and Produce': 'Vegetables', Rice: 'Rice', 'Noodles & Pasta': 'Pasta & noodles', Others: 'Others' };
ACT.posNewItem = async (el, e) => {
  if (!posEditor()) return toast('Only a manager or chef can add items.', true);
  POS.drawer = false; posPaint();
  const secs = [...new Set(POS.menu.map(m => m.section))], sec0 = POS.sec !== 'All' ? POS.sec : '';
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" id="newItemForm"><div class="row"><h2>Add an item</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <div class="grid"><label>Name<input name="name" list="dl-allitems" required autocomplete="off" placeholder="e.g. Extra Rice"></label><label>Price ₱<input name="price" type="number" min="0" step="any" inputmode="decimal" required></label>
     <label>Menu section<select name="section">${secs.map(x => opt(x, x, x === sec0)).join('')}${opt('__new', '＋ New section…')}</select></label><label class="newsec" hidden>New section name<input name="newsec" placeholder="e.g. Add-ons"></label>
     <label>Main ingredient<select name="protein">${KPROT_ORDER.map(x => opt(x, x, x === 'Others')).join('')}</select></label>
     <label class="tick"><input type="checkbox" name="counted"> Count it in the daily Kitchen stocks (cooked dishes; leave off for drinks, rice, add-ons)</label></div>
    <p class="small mut" id="niHint"></p>
    <div class="row end"><button type="button" class="ghost" data-close>Cancel</button><button class="pri big">Save</button></div></form>
    <datalist id="dl-allitems">${S.dishes.map(d => `<option value="${esc(d.name)}">`).join('')}</datalist>`;
  document.body.appendChild(box);
  const f = box.querySelector('form'); f.name.focus();
  const hint = () => { const n = f.name.value.trim().toLowerCase(), m = POS.menu.find(x => x.name.toLowerCase() === n);
    $('#niHint').innerHTML = m ? `<b>${esc(m.name)}</b> is already on the POS at ${peso(m.price ?? 0)} (${esc(m.section)}). Saving changes its price and section.` : ''; };
  f.name.addEventListener('input', hint);
  f.section.addEventListener('change', () => { box.querySelector('.newsec').hidden = f.section.value !== '__new'; if (f.section.value === '__new') f.newsec.focus(); });
  box.addEventListener('click', ev => { if (ev.target.dataset.close !== undefined) box.remove(); });
  f.addEventListener('submit', async ev => {
    ev.preventDefault(); const name = f.name.value.trim().replace(/\s+/g, ' '), price = num(f.price.value);
    const section = f.section.value === '__new' ? f.newsec.value.trim() : f.section.value;
    if (!name || !(price >= 0) || f.price.value === '') return toast('Type the name and the price.', true);
    if (!section) return toast('Choose or type the menu section.', true);
    try {
      let id = S.dishes.find(d => d.name.toLowerCase() === name.toLowerCase())?.id;
      if (!id) id = (await db.insert('dishes', { name, category: PROT_CAT[f.protein.value] || 'Others', course: 'Main', sold_as: ['restaurant'] }))[0].id;
      const existing = POS.menu.find(m => m.dish_id === id);
      const inSec = POS.menu.filter(m => m.section === section).map(m => m.sort);
      const sort = existing ? existing.sort : inSec.length ? Math.max(...inSec) + 1 : Math.max(0, ...POS.menu.map(m => m.sort)) + 1000;   // end of its section, or a new section last
      await db.upsert('restaurant_menu', { dish_id: id, section, protein: f.protein.value, price, on_pos: true, active: !!f.counted.checked, sort }, 'dish_id');
      box.remove(); await loadMaster(); POS.sec = section;
      toast(existing ? `${name}: price updated to ${peso(price)}` : `${name} added — tap it to ring it up`);
      const keep = POS.order; await route(); if (keep?.id) POS.order = keep;
    } catch (err) { toast(err.message, true); }
  });
};
// Ready for the next customer straight away: the bill panel clears locally and the
// open orders and "X left" counts refresh quietly behind it (no full POS reload).
function posNext(doneId) {
  if (doneId) posBilledSet(doneId, null);
  POS.open = (POS.open || []).filter(x => x.id !== doneId);
  POS.order = posBlank(); POS.cash = 0; POS.tab = undefined; POS.saved = POS.ver;
  history.replaceState(null, '', '#/r/pos/new'); posPaint(); posRefreshQuiet();
}
async function posRefreshQuiet() {
  try {
    const [open, sheet] = await Promise.all([db.select('pos_orders', { eq: { status: 'open' }, order: [['opened_at']] }),
      db.rpc('kitchen_sheet', { p_date: today() }).catch(() => null)]);
    if (!current.startsWith('r/pos')) return;
    POS.open = open; if (sheet) POS.left = Object.fromEntries(sheet.map(r => [r.dish_id, num(r.ending)]));
    if (!document.activeElement?.closest('#main input, #main textarea')) posPaint();   // don't interrupt someone typing
  } catch (e) { /* the next full load picks it up */ }
}

/* ---- POS offline mode ----
   If the internet drops during service, the POS keeps working on this tablet: orders, kitchen slips (printed),
   and payments are kept in a queue on the tablet and uploaded in order as soon as the connection is back.
   Orders made offline get a temporary number (OFF-1, OFF-2…) and their real number when they upload. */
const PQ_KEY = 'rom-pos-queue';
const isNetErr = e => !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed|timed? ?out|err_internet|fetch failed/i.test(String(e?.message || e));
const pqLoad = () => { try { return JSON.parse(localStorage.getItem(PQ_KEY) || '[]'); } catch (e) { return []; } };
const pqSave = q => { try { localStorage.setItem(PQ_KEY, JSON.stringify(q)); } catch (e) { toast('This tablet is out of storage space: offline sales may not be kept.', true); } };
function posGoOffline() {
  if (!POS.offline) { POS.offline = true; toast('Internet is down. The POS keeps working on this tablet and uploads when it is back.', true); }
  clearInterval(POS.syncT); POS.syncT = setInterval(() => { if (navigator.onLine) pqSync(); }, 20000);
  if (current.startsWith('r/pos')) posPaint();
}
function posOfflineKeep(o, v) {
  const T = posTotals(o);
  Object.assign(o, { subtotal: T.sub, sc_amount: T.sc, discount: T.disc, total: T.total });
  if (o.lines.length || o.id) { const it = pqUpsert(o, {}); o.order_no = o.order_no || 'OFF-' + it.offNo; }
  POS.saved = Math.max(POS.saved, v ?? POS.ver);
  return o;
}
function pqUpsert(o, extra) {
  const q = pqLoad();
  if (!o.id && !o.cid) o.cid = 'off-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const key = o.id || o.cid; let it = q.find(x => x.key === key);
  if (!it) { let n = 0; try { n = +localStorage.getItem('rom-pos-offno') || 0; localStorage.setItem('rom-pos-offno', ++n); } catch (e) { n = q.length + 1; }
    it = { key, offNo: n, at: new Date().toISOString(), by: S.me?.full_name || '' }; q.push(it); }
  it.snap = { id: o.id || null, kind: o.kind, table_no: o.table_no, pax: o.pax, seniors: o.seniors, customer: o.customer, note: o.note,
    lines: o.lines.map(l => ({ id: l.id || null, dish_id: l.dish_id, qty: num(l.qty), note: l.note || '', held: !!l.held && !l.sent_at, name: l.name, price: num(l.price) })) };
  it.total = num(o.total); Object.assign(it, extra); pqSave(q); return it;
}
function posOfflineSend(o, fire) {
  const out = o.lines.filter(l => !l.sent_at && (fire ? l.held : !l.held));
  if (fire) out.forEach(l => { l.held = false; });
  pqUpsert(o, fire ? { fire: true } : { send: true });
  return out.map(l => ({ ...l }));
}
function posOfflinePay(o, pay) {
  const it = pqUpsert(o, { pay }), lines = o.lines, change = Math.round((num(pay.cash) + num(pay.card) + num(pay.gcash) + num(pay.charge) - num(o.total)) * 100) / 100;
  posNext(o.id || null); POS.order = posBlank(); posPaint();
  toast(`Paid (saved on this tablet as OFF-${it.offNo})${change > 0 ? ' · change ' + peso(change) : ''}`);
  if (confirm(`Paid${change > 0 ? ' — change ' + peso(change) : ''}. Print the order slip?`)) posSlip({ ...o, order_no: 'OFF-' + it.offNo, change_due: Math.max(0, change), paid_cash: pay.cash, paid_card: pay.card, paid_gcash: pay.gcash, paid_charge: pay.charge, paid_at: new Date().toISOString() }, lines);
}
// Upload the queue, oldest first. Each step is remembered, so a dropped connection never makes a double sale.
async function pqSync() {
  if (POS.syncing || !navigator.onLine) return; const q0 = pqLoad(); if (!q0.length) { POS.offline = false; return; }
  POS.syncing = true; let ok = 0;
  try {
    for (const it0 of q0) {
      const q = pqLoad(), it = q.find(x => x.key === it0.key); if (!it || it.error) continue;
      try {
        if (!it.done_save) {
          const snap = it.snap, r = await db.rpc('pos_save', { p: { id: snap.id, kind: snap.kind, table_no: snap.table_no, pax: snap.pax, seniors: snap.seniors, customer: snap.customer, note: snap.note,
            lines: snap.lines.map(l => ({ id: l.id, dish_id: l.dish_id, qty: l.qty, note: l.note, held: l.held })) } });
          it.snap.id = r.id; it.order_no = r.order_no; it.done_save = true; pqSave(q);
        }
        if (it.send && !it.done_send) { await db.rpc('pos_send', { p_order: it.snap.id }); it.done_send = true; pqSave(q); }
        if (it.fire && !it.done_fire) { await db.rpc('pos_fire', { p_order: it.snap.id }); it.done_fire = true; pqSave(q); }
        if (it.pay && !it.done_pay) { const p = it.pay; await db.rpc('pos_pay', { p_order: it.snap.id, p_cash: p.cash || 0, p_card: p.card || 0, p_gcash: p.gcash || 0, p_charge: p.charge || 0, p_ref: [p.ref, 'offline OFF-' + it.offNo].filter(Boolean).join(' · '), p_invoice: p.invoice || '' }); it.done_pay = true; pqSave(q); }
        { pqSave(pqLoad().filter(x => x.key !== it.key)); ok++;
          if (POS.order?.cid && POS.order.cid === it.key) { POS.order.id = it.snap.id; POS.order.cid = null; POS.order.order_no = it.order_no; } }
      } catch (e) {
        if (isNetErr(e)) break;                                 // still offline: try again later
        const q2 = pqLoad(), x = q2.find(y => y.key === it.key); if (x) { x.error = String(e.message || e).slice(0, 200); pqSave(q2); }
      }
    }
  } finally { POS.syncing = false; }
  const left = pqLoad();
  if (!left.length || left.every(x => x.error)) { POS.offline = false; clearInterval(POS.syncT); }
  if (ok) toast(`Back online: ${ok} offline order${ok > 1 ? 's' : ''} uploaded`);
  if (current.startsWith('r/pos')) { try { POS.open = await db.select('pos_orders', { eq: { status: 'open' }, order: [['opened_at']] }); } catch (e) {} posPaint(); }
}
window.addEventListener('online', () => { if (pqLoad().length) pqSync(); });
window.addEventListener('offline', () => { if (current?.startsWith('r/pos')) posGoOffline(); });
function posOfflineBar() {
  const q = pqLoad(); if (!POS.offline && !q.length) return '';
  const bad = q.filter(x => x.error), waiting = q.filter(x => !x.error);
  return `<div class="pq-bar${POS.offline ? ' off' : ''}">${POS.offline ? '<b>Offline</b> · ' : ''}${waiting.length ? `${waiting.length} order${waiting.length > 1 ? 's' : ''} saved on this tablet, uploading when the internet is back. Don't clear this tablet's browser data.` : 'Working on this tablet until the internet is back.'}
    ${bad.length ? `<span class="pq-bad">${bad.length} couldn't upload: ${bad.map(x => `OFF-${x.offNo} (${esc(x.error)})`).join('; ')}. Tell the manager.</span>` : ''}
    ${navigator.onLine && q.length ? '<button type="button" class="ghost sm" data-act="pqRetry">Upload now</button>' : ''}
    ${waiting.filter(x => !x.pay && x.key !== (POS.order?.cid || POS.order?.id)).map(x => `<button type="button" class="ghost sm" data-act="pqOpen" data-key="${esc(x.key)}">Open ${x.snap.id ? '#' + esc(String(x.order_no || '')) : 'OFF-' + x.offNo}${x.snap.table_no ? ' · Table ' + esc(x.snap.table_no) : ''} · ${peso(x.total)}</button>`).join('')}</div>`;
}
// reopen an unpaid order that only exists on this tablet (made or changed offline)
ACT.pqOpen = el => {
  const x = pqLoad().find(y => y.key === el.dataset.key); if (!x) return;
  if (POS.order?.lines?.length && !POS.order.cid && !POS.order.id) return toast('Finish or clear the current order first.', true);
  POS.order = { ...posBlank(), ...x.snap, id: x.snap.id, cid: x.snap.id ? null : x.key, order_no: x.order_no || 'OFF-' + x.offNo,
    lines: x.snap.lines.map(l => ({ ...l, sent_at: (x.send || x.fire) && !l.held ? x.at : null })) };
  POS.cash = 0; POS.view = 'menu'; posPaint();
};
ACT.pqRetry = async () => { const q = pqLoad(); q.forEach(x => delete x.error); pqSave(q); await pqSync(); };
// last good menu and settings, so a POS reload without internet can still ring up sales
function posCacheSet() { try { localStorage.setItem('rom-pos-cache', JSON.stringify({ menu: POS.menu, settings: POS.settings, shift: POS.shift, tables: POS.tables, layout: POS.layout, at: Date.now() })); } catch (e) {} }
function posCacheGet() { try { return JSON.parse(localStorage.getItem('rom-pos-cache') || 'null'); } catch (e) { return null; } }
async function posPayNow(pay) {
  try {
    const o = !POS.order.id || POS.ver !== POS.saved || POS.offline ? await posSave() : POS.order;   // skip the save when nothing changed
    if (POS.offline || o.cid) return posOfflinePay(o, pay);
    const r = await db.rpc('pos_pay', { p_order: o.id, p_cash: pay.cash || 0, p_card: pay.card || 0, p_gcash: pay.gcash || 0, p_charge: pay.charge || 0, p_ref: pay.ref || '', p_invoice: pay.invoice || '' });
    const lines = POS.order.lines;
    lines.forEach(l => { if (l.dish_id in POS.left) POS.left[l.dish_id] -= num(l.qty); });   // tiles show the sale before the refresh lands
    posNext(r.id); toast(num(r.change_due) ? `Paid · change ${peso(r.change_due)}` : 'Paid');
    if (confirm(`Paid${num(r.change_due) ? ' — change ' + peso(r.change_due) : ''}. Print the order slip?`)) posSlip(r, lines);
  } catch (err) { if (isNetErr(err)) { posGoOffline(); return posOfflinePay(posOfflineKeep(POS.order, POS.ver), pay); } toast(err.message, true); }
}
ACT.posCharge = async () => {
  const T = posTotals(POS.order);
  if (!POS.cash) { if (POS.tab !== 'change') { POS.tab = 'change'; posPaint(); } return toast('Tap the cash received (₱20 … ₱1,000 or Exact), then Charge.'); }
  if (POS.cash < T.total) return toast(`Cash is short by ${peso(T.total - POS.cash)}.`, true);
  posPayNow({ cash: POS.cash });
};
ACT.posGcash = async () => {
  const ref = prompt(`GCash payment of ${peso(posTotals(POS.order).total)}. Reference number (from the customer's GCash receipt):`); if (ref === null) return;
  const o = await posSave(); posPayNow({ gcash: num(o.total), ref: ref.trim() ? 'GCash ' + ref.trim() : null });
};
ACT.posPreBill = async () => {
  const o = await posSave();
  if (o?.id) {
    try { const r = await db.rpc('pos_mark_billed', { p_order: o.id }); Object.assign(POS.order, { billed_total: r.billed_total, billed_at: r.billed_at });
      POS.open = POS.open.map(x => x.id === o.id ? { ...x, billed_total: r.billed_total, billed_at: r.billed_at } : x); }
    catch (e) { posBilledSet(o.id, num(o.total)); }   // before SQL 43: kept on this tablet
    posPaint();
  }
  posPrint(`<h2>Romualdo's</h2><p>BILL · Order #${o.order_no}${o.table_no ? ' · Table ' + esc(o.table_no) : ''}</p><hr>
   ${POS.order.lines.map(l => `<div class="tl"><span>${fq(l.qty)} × ${esc(gname(l.name))}</span><span>${peso(num(l.qty) * num(l.price))}</span></div>`).join('')}<hr>
   <div class="tl"><span>Subtotal</span><span>${peso(o.subtotal)}</span></div>${num(o.sc_amount) ? `<div class="tl"><span>Service charge</span><span>${peso(o.sc_amount)}</span></div>` : ''}${num(o.discount) ? `<div class="tl"><span>Senior/PWD discount</span><span>−${peso(o.discount)}</span></div>` : ''}
   <div class="tl big"><span>TOTAL</span><span>${peso(o.total)}</span></div><hr><p class="foot">${esc(POS.settings?.slip_footer || '')}</p>`);
};
const kSlipOn = () => { try { return localStorage.getItem('rom-kslip') !== '0'; } catch (e) { return true; } };
ACT.kSlip = () => { try { localStorage.setItem('rom-kslip', kSlipOn() ? '0' : '1'); } catch (e) {} toast(kSlipOn() ? 'Kitchen slips will print on Send' : 'Kitchen slips off: the kitchen screen gets the orders'); posPaint(); };
function posTicket(o, lines, tag) {   // one slip per station (hot kitchen first, then drinks & desserts), on one print
  const stOf = l => POS.menu.find(m => m.dish_id === l.dish_id)?.station || 'kitchen';
  if (lines.length && kSlipOn()) posPrint(['kitchen', 'bar'].map(stn => lines.filter(l => stOf(l) === stn)).filter(g => g.length).map((g, i) => `${i ? '<div style="page-break-before:always"></div>' : ''}
    <h2>${tag ? tag + ' · ' : ''}${stOf(g[0]) === 'bar' ? 'DRINKS & DESSERTS' : 'KITCHEN'} · ${o.table_no ? 'Table ' + esc(o.table_no) : KIND_L[o.kind]}</h2><p>Order #${o.order_no} · ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · ${esc(who())}</p><hr>
    ${g.map(l => `<div class="tk"><b>${fq(l.qty)} × ${esc(l.name)}</b>${l.note ? `<div>→ ${esc(l.note)}</div>` : ''}</div>`).join('')}`).join(''));
}
ACT.posSend = async () => {
  const addon = POS.order.lines.some(l => l.sent_at), o = await posSave();
  const lines = POS.offline ? posOfflineSend(o, false) : await db.rpc('pos_send', { p_order: o.id }).catch(e => { if (!isNetErr(e)) throw e; posGoOffline(); return posOfflineSend(posOfflineKeep(o, POS.ver), false); });
  posTicket(o, lines, addon ? 'ADD-ON' : '');
  const held = POS.order.lines.filter(l => l.held && !l.sent_at).length;
  toast(lines.length ? `Sent ${lines.length} item${lines.length === 1 ? '' : 's'} to the kitchen${held ? ` · ${held} held` : ''}` : 'Nothing new to send'); POS.order.lines.forEach(l => { if (!l.held) l.sent_at = l.sent_at || new Date().toISOString(); }); posPaint();
};
ACT.posFire = async () => {
  const o = await posSave();
  const lines = POS.offline ? posOfflineSend(o, true) : await db.rpc('pos_fire', { p_order: o.id }).catch(e => { if (!isNetErr(e)) throw e; posGoOffline(); return posOfflineSend(posOfflineKeep(o, POS.ver), true); });
  posTicket(o, lines, 'FIRE');
  toast(lines.length ? `Fired ${lines.length} held item${lines.length === 1 ? '' : 's'} to the kitchen` : 'Nothing held');
  POS.order.lines.forEach(l => { if (l.held && !l.sent_at) { l.held = false; l.sent_at = new Date().toISOString(); } }); posPaint();
};
// Split check: choose how many of each dish move to a new bill on the same table
ACT.posSplit = async () => {
  const o = await posSave(); if (!o?.id) return;
  const L = POS.order.lines, mv = L.map(() => 0);
  const box = document.createElement('div'); box.className = 'modal split-m';
  const draw = () => { const n = mv.reduce((a, q, i) => a + q * num(L[i].price), 0);
    box.innerHTML = `<div class="card"><div class="row"><h2>Split check · ${o.table_no ? 'Table ' + esc(o.table_no) : '#' + o.order_no}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
      <p class="small mut">Tap ＋ for each dish the other guest pays for. They move to a new bill on the same table; dishes already sent stay sent.</p>
      <div class="sp-l">${L.map((l, i) => `<div class="sp-r${mv[i] ? ' on' : ''}"><span><b>${esc(l.name)}</b><small>${fq(l.qty)} on this bill · ${peso(l.price).replace('.00', '')} each</small></span>
        <span class="step sm"><button type="button" data-mv="${i}|-1">−</button><b>${mv[i]}</b><button type="button" data-mv="${i}|1">＋</button></span></div>`).join('')}</div>
      <div class="row" style="margin-top:12px;gap:10px;align-items:center"><label class="inline">Guests on the new bill <input type="number" min="1" max="99" value="${box.dataset.pax || 1}" data-spax style="width:70px"></label><span class="sp"></span><b>New bill ${peso(n)}</b></div>
      <div class="row end mt"><button type="button" class="ghost" data-close>Cancel</button><button type="button" class="pri" data-go${mv.some(q => q) ? '' : ' disabled'}>Move to new bill</button></div></div>`; };
  draw(); document.body.appendChild(box);
  box.addEventListener('input', ev => { if (ev.target.matches('[data-spax]')) box.dataset.pax = ev.target.value; });
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]') || ev.target === box) return box.remove();
    const b = ev.target.closest('[data-mv]'); if (b) { const [i, d] = b.dataset.mv.split('|').map(Number); mv[i] = Math.max(0, Math.min(num(L[i].qty), mv[i] + d)); return draw(); }
    if (ev.target.closest('[data-go]')) {
      try { const n = await db.rpc('pos_split', { p_order: o.id, p_moves: L.map((l, i) => ({ id: l.id, qty: mv[i] })).filter(x => x.qty > 0), p_pax: Math.max(1, Math.round(num(box.dataset.pax || 1))) });
        box.remove(); toast(`New bill #${n.order_no} for ${o.table_no ? 'table ' + o.table_no : 'this order'}: ${peso(n.total)}`);
        go('#/r/pos/' + o.id); refresh(); }
      catch (err) { toast(err.message, true); }
    }
  });
};
ACT.posBill = async () => {
  const o = await posSave(), t = num(o.total);
  const quick = [...new Set([t, Math.ceil(t / 100) * 100, Math.ceil(t / 500) * 500, Math.ceil(t / 1000) * 1000])].filter(x => x >= t).slice(0, 4);
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" id="payForm"><div class="row"><h2>Bill out · Order #${o.order_no}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <div class="pay-total">${peso(t)}</div><p class="small mut" style="text-align:center">Subtotal ${peso(o.subtotal)}${num(o.sc_amount) ? ' · SC ' + peso(o.sc_amount) : ''}${num(o.discount) ? ' · Senior/PWD −' + peso(o.discount) : ''}</p>
    <div class="quick">${quick.map(v => `<button type="button" data-cash="${v}">${v === t ? 'Exact' : peso(v)}</button>`).join('')}</div>
    <div class="grid"><label>Cash ₱<input name="cash" type="number" step="any" min="0" inputmode="decimal"></label><label>GCash ₱<input name="gcash" type="number" step="any" min="0" inputmode="decimal"></label>
     <label>Card ₱<input name="card" type="number" step="any" min="0" inputmode="decimal"></label><label>Charge ₱<input name="charge" type="number" step="any" min="0" inputmode="decimal"></label>
     <label>Reference / charged to<input name="ref" placeholder="GCash ref, card approval, or who pays later"></label><label>Invoice no. (registered POS)<input name="invoice" placeholder="optional"></label></div>
    <div class="pay-change" id="payChange"></div>
    <div class="row end"><button type="button" class="ghost" data-close>Back</button><button class="pri big">Paid</button></div></form>`;
  document.body.appendChild(box);
  const f = box.querySelector('form'), upd = () => { const v = k => num(f[k].value), paid = v('cash') + v('gcash') + v('card') + v('charge'), d = paid - t;
    $('#payChange').innerHTML = paid ? (d >= 0 ? `Change <b>${peso(d)}</b>` : `<span class="bad-t">Short ${peso(-d)}</span>`) : ''; };
  box.addEventListener('click', ev => { if (ev.target.dataset.close !== undefined) box.remove(); if (ev.target.dataset.cash) { f.cash.value = ev.target.dataset.cash; upd(); } });
  f.addEventListener('input', upd); f.cash.focus();
  f.addEventListener('submit', async ev => { ev.preventDefault(); const v = k => f[k].value === '' ? 0 : num(f[k].value);
    box.remove(); posPayNow({ cash: v('cash'), card: v('card'), gcash: v('gcash'), charge: v('charge'), ref: f.ref.value, invoice: f.invoice.value }); });
};
ACT.posVoid = async () => {
  const reason = prompt('Why is this order being voided? (Paid or already-cooking orders need a manager.)'); if (!reason) return;
  try { const id = POS.order.id; await db.rpc('pos_void', { p_order: id, p_reason: reason }); posNext(id); toast('Order voided'); } catch (err) { toast(err.message, true); }
};
ACT.posShift = async () => {
  const v = prompt('Opening cash in the drawer (₱):', '0'); if (v === null) return;
  try { await db.rpc('pos_open_shift', { p_cash: num(v) }); toast('Cash drawer open'); refresh(); } catch (err) { toast(err.message, true); }
};
function posSlip(o, lines) {
  posPrint(`<h2>Romualdo's</h2><p>Order #${o.order_no} · ${o.table_no ? 'Table ' + esc(o.table_no) + ' · ' : ''}${KIND_L[o.kind]} · ${new Date(o.paid_at || Date.now()).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</p><hr>
   ${lines.map(l => `<div class="tl"><span>${fq(l.qty)} × ${esc(gname(l.name))}</span><span>${peso(num(l.qty) * num(l.price))}</span></div>`).join('')}<hr>
   <div class="tl"><span>Subtotal</span><span>${peso(o.subtotal)}</span></div>${num(o.sc_amount) ? `<div class="tl"><span>Service charge</span><span>${peso(o.sc_amount)}</span></div>` : ''}${num(o.discount) ? `<div class="tl"><span>Senior/PWD discount</span><span>−${peso(o.discount)}</span></div>` : ''}
   <div class="tl big"><span>TOTAL</span><span>${peso(o.total)}</span></div>${num(o.change_due) ? `<div class="tl"><span>Change</span><span>${peso(o.change_due)}</span></div>` : ''}<hr><p class="foot">${esc(POS.settings?.slip_footer || '')}</p>`);
}
// 80 mm receipt printing through the tablet's print dialog (works with Bluetooth/Wi-Fi printers set up on the device)
function posPrint(html) {
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; document.body.appendChild(f);
  f.contentDocument.write(`<!doctype html><html><head><style>@page{size:80mm auto;margin:3mm}body{font:13px/1.35 monospace;width:72mm;margin:0}h2{font-size:16px;margin:0 0 4px;text-align:center}p{margin:2px 0;text-align:center}hr{border:0;border-top:1px dashed #000;margin:6px 0}.tk{font-size:15px;margin:4px 0}.tl{display:flex;justify-content:space-between}.big{font-weight:700;font-size:15px}.foot{font-size:11px}</style></head><body>${html}</body></html>`);
  f.contentDocument.close(); setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) {} setTimeout(() => f.remove(), 2000); }, 250);
}

/* ================= RESTAURANT · KITCHEN SCREEN (tickets from the POS; Ready → cashier and waiters are alerted) ================= */
const KDS = { board: null, sig: '', seen: null, cseen: null, started: false, timer: null, tick: null, recent: false, sound: (() => { try { return localStorage.getItem('rom-kds-sound') !== '0'; } catch (e) { return true; } })(), lock: null, err: 0 };
const kCook = () => isAdmin() || can('restaurant', 'manager', 'head_chef', 'chef', 'rnd_chef');
const kServe = () => isAdmin() || can('restaurant', 'manager', 'cashier', 'staff', 'waiter');
const kWho = t => t.kind === 'dine_in' ? (t.table_no ? 'Table ' + esc(t.table_no) : 'Dine-in #' + t.order_no) : `${KIND_L[t.kind]}${t.customer ? ' · ' + esc(t.customer) : ''}`;
const STATION = { kitchen: 'Hot kitchen', bar: 'Drinks & desserts' };
const kKey = t => t.order_id + '|' + t.sent_at + '|' + (t.station || 'kitchen');
const kStation = () => { try { return localStorage.getItem('rom-kds-station') || 'kitchen'; } catch (e) { return 'kitchen'; } };
const kMine = x => !kStation() || kStation() === 'all' || (x.station || 'kitchen') === kStation();
const kTimes = () => KDS.times || { warn: 10, late: 20 };
const kTone = m => { const T = kTimes(); return m >= T.late + 10 ? 'late over' : m >= T.late ? 'late' : m >= T.warn ? 'warn' : 'fresh'; };
const kOrd = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const kMin = (s, now = Date.now()) => Math.max(0, Math.floor((now - new Date(s)) / 60000));
const kClock = s => { const sec = Math.max(0, Math.floor((Date.now() - new Date(s)) / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
let kAudio = null;
function kChime(kind = 'new') {
  try { navigator.vibrate?.(kind === 'cancel' ? [200, 100, 200, 100, 200] : [160, 80, 160]); } catch (e) {}
  if (!KDS.sound && current === 'r/kds') return;
  try {
    kAudio ||= new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'cancel' ? [440, 330, 440, 330] : kind === 'ready' ? [660, 880] : [880, 1175, 880];
    notes.forEach((f, i) => { const o = kAudio.createOscillator(), g = kAudio.createGain(), t0 = kAudio.currentTime + i * 0.18;
      o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.5, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
      o.connect(g); g.connect(kAudio.destination); o.start(t0); o.stop(t0 + 0.17); });
  } catch (e) {}
}
async function kLoad() { const b = await db.rpc('kitchen_board', { p_recent: 45 }); KDS.err = 0; if (!KDS.times || Date.now() - (KDS.timesAt || 0) > 60000) { KDS.times = await db.rpc('kitchen_times').catch(() => KDS.times); KDS.timesAt = Date.now(); } return b; }
function kTicket(t, i) {
  const m = kMin(t.sent_at), tone = kTone(m);
  return `<div class="kd ${tone}${t.addon ? ' add' : ''}${i === 0 ? ' first' : ''}" data-kt="${esc(kKey(t))}">
    <div class="kd-q"><b>${i + 1}</b><span>${i === 0 ? 'NEXT UP' : kOrd(i + 1).toUpperCase()}</span><span class="sp"></span><span>Sent ${new Date(t.sent_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></div>
    <div class="kd-h"><b>${kWho(t)}</b>${t.addon ? '<span class="kd-tag">ADD-ON</span>' : ''}${t.kind !== 'dine_in' ? `<span class="kd-tag ko">${KIND_L[t.kind].toUpperCase()}</span>` : ''}${(!kStation() || kStation() === 'all') && t.station === 'bar' ? '<span class="kd-tag br">DRINKS & DESSERTS</span>' : ''}
      <span class="sp"></span><span class="kd-age" data-since="${esc(t.sent_at)}">${kClock(t.sent_at)}</span></div>
    <div class="kd-m">Order #${t.order_no}${t.by ? ' · ' + esc(t.by) : ''}${t.kind === 'dine_in' && t.pax ? ` · ${t.pax} guest${t.pax > 1 ? 's' : ''}` : ''}</div>
    <div class="kd-l">${(t.lines || []).map(l => `<div class="kdl"><b>${fq(l.qty)}</b><span>${esc(l.name)}${l.note ? `<em>${esc(l.note)}</em>` : ''}</span></div>`).join('')}</div>
    ${t.order_note && !t.addon ? `<div class="kd-n">${esc(t.order_note)}</div>` : ''}
    ${kCook() ? `<button type="button" class="kd-go" data-kready="${esc(kKey(t))}">Ready</button>` : ''}</div>`;
}
function kdsHtml() {
  const b0 = KDS.board || { tickets: [], cancels: [] }, b = { tickets: b0.tickets.filter(kMine), cancels: b0.cancels.filter(kMine) }, st = kStation(), all = st === 'all';
  const cooking = b.tickets.filter(t => !t.ready_at), ready = b.tickets.filter(t => t.ready_at && !t.served_at), done = b.tickets.filter(t => t.served_at).reverse();
  if (!KDS.started) return `<div class="kds"><div class="kds-start"><h1>Kitchen screen</h1>
    <p>Orders sent from the POS show up here within a few seconds, with a sound. Tap <b>Ready</b> when a ticket is up; the cashier and waiters are told right away.</p>
    <p><b>Which station is this tablet?</b></p>
    <div class="kds-st">${[['kitchen', STATION.kitchen], ['bar', STATION.bar], ['all', 'All stations']].map(([k, l]) => `<button type="button" class="${st === k ? 'on' : ''}" data-kstation="${k}">${l}</button>`).join('')}</div>
    <button type="button" class="pri big" data-act="kdsStart">Start ${all ? 'all stations' : STATION[st]}</button>
    <p class="small mut">Keep this tablet plugged in. The screen stays on while this page is open.${kCook() ? '' : ' You can watch the tickets; only the kitchen team or a manager can mark them ready.'}</p>
    <a href="#/" class="small">Back to the app</a></div></div>`;
  return `<div class="kds">
   <div class="kds-bar"><b class="kds-t">${all ? 'All stations' : STATION[st]}</b><button type="button" class="kb" data-act="kdsSwitch">Switch</button><span class="kds-c"><b>${cooking.length}</b> cooking</span><span class="kds-c rd"><b>${ready.length}</b> ready</span><span class="kds-leg"><i class="fresh"></i>under ${kTimes().warn} min<i class="warn"></i>${kTimes().warn}–${kTimes().late}<i class="late"></i>${kTimes().late}+ min</span>${isAdmin() || can('restaurant', 'manager', 'head_chef') ? '<button type="button" class="kb" data-act="kdsTimes">Times</button><button type="button" class="kb" data-act="kdsSections">Stations</button>' : ''}
    ${KDS.err ? '<span class="kds-off">Connection lost, retrying…</span>' : ''}<span class="sp"></span>
    <span class="kds-clock" id="kdsClock">${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
    <button type="button" class="kb" data-act="kdsSound">${KDS.sound ? 'Sound on' : 'Sound off'}</button>
    <button type="button" class="kb${KDS.recent ? ' on' : ''}" data-act="kdsRecent">Served (${done.length})</button>
    <a class="kb" href="#/">Exit</a></div>
   ${b.cancels.length ? `<div class="kds-x">${b.cancels.map(c => `<div class="kx"><b>${c.whole ? 'VOID' : 'CANCEL'}</b><span><b>${fq(c.qty)} × ${esc(c.name)}</b> · ${kWho(c)} · #${c.order_no}${c.reason ? ` · ${esc(c.reason)}` : ''}</span><span class="sp"></span>${kCook() ? `<button type="button" data-kack="${c.id}">Got it</button>` : ''}</div>`).join('')}</div>` : ''}
   <div class="kds-grid">${cooking.map((t, i) => kTicket(t, i)).join('') || '<div class="kds-empty">No orders waiting. New orders appear here with a sound.</div>'}</div>
   ${ready.length ? `<div class="kds-ready"><h3>Ready, waiting to be served</h3>${ready.map(t => `<div class="kr"><b>${kWho(t)}</b><span>#${t.order_no}${t.addon ? ' add-on' : ''} · ready ${kMin(t.ready_at)} min ago${t.ready_by ? ' · ' + esc(t.ready_by) : ''}</span><span class="sp"></span>
      ${kCook() ? `<button type="button" class="ghost" data-kback="${esc(kKey(t))}">Back to cooking</button>` : ''}<button type="button" data-kserve="${esc(kKey(t))}">Served</button></div>`).join('')}</div>` : ''}
   ${KDS.recent ? `<div class="kds-ready done"><h3>Served in the last 45 minutes</h3>${done.map(t => `<div class="kr"><b>${kWho(t)}</b><span>#${t.order_no} · ${(t.lines || []).map(l => fq(l.qty) + '× ' + esc(l.name)).join(', ')}</span><span class="sp"></span>${kCook() ? `<button type="button" class="ghost" data-kback="${esc(kKey(t))}">Back to cooking</button>` : ''}</div>`).join('') || '<p class="small mut">Nothing yet.</p>'}</div>` : ''}
  </div>`;
}
function kdsPaint() { if (current !== 'r/kds') return; const y = $('.kds-grid')?.scrollTop || 0; $('#main').innerHTML = kdsHtml(); const g = $('.kds-grid'); if (g) g.scrollTop = y; }
async function kdsPoll() {
  if (current !== 'r/kds') return kdsStop();
  if (document.hidden) return;
  try {
    const b = await kLoad(), sig = JSON.stringify([b.tickets.map(t => [kKey(t), t.ready_at, t.served_at]), b.cancels.map(c => c.id)]);
    const ids = new Set(b.tickets.filter(t => !t.ready_at && kMine(t)).map(kKey)), cids = new Set(b.cancels.filter(kMine).map(c => c.id));
    if (KDS.seen && [...cids].some(i => !KDS.cseen.has(i))) kChime('cancel');
    else if (KDS.seen && [...ids].some(i => !KDS.seen.has(i))) kChime('new');
    KDS.seen = new Set([...(KDS.seen || []), ...ids]); KDS.cseen = new Set([...(KDS.cseen || []), ...cids]);
    KDS.board = b; if (sig !== KDS.sig) { KDS.sig = sig; kdsPaint(); }
  } catch (e) { if (!KDS.err++) kdsPaint(); }
}
async function kdsLock() { try { if (navigator.wakeLock && !KDS.lock) { KDS.lock = await navigator.wakeLock.request('screen'); KDS.lock.addEventListener?.('release', () => KDS.lock = null); } } catch (e) {} }
function kdsStop() { clearInterval(KDS.timer); clearInterval(KDS.tick); KDS.timer = KDS.tick = null; try { KDS.lock?.release(); } catch (e) {} KDS.lock = null; }
function kdsRun() {
  kdsStop(); KDS.timer = setInterval(kdsPoll, 4000); kdsLock();
  KDS.tick = setInterval(() => {   // timers and colours tick every second without a redraw
    if (current !== 'r/kds') return kdsStop();
    document.querySelectorAll('.kd-age[data-since]').forEach(el => { el.textContent = kClock(el.dataset.since); const card = el.closest('.kd'); if (!card) return; const tone = kTone(kMin(el.dataset.since));
      ['fresh', 'warn', 'late', 'over'].forEach(c => card.classList.toggle(c, tone.split(' ').includes(c))); });
    const c = $('#kdsClock'); if (c) c.textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }, 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && current === 'r/kds' && KDS.started) { kdsLock(); kdsPoll(); } });
routes['r/kds'] = async () => {
  if (!member('restaurant') && !isAdmin()) return '<div class="card">The kitchen screen is for the restaurant team.</div>';
  KDS.board = await kLoad().catch(e => { if (/kitchen_board|function/i.test(e.message)) throw new Error('The kitchen screen needs the latest database update (SQL 30).'); throw e; });
  KDS.sig = ''; KDS.seen = new Set(KDS.board.tickets.filter(t => !t.ready_at).map(kKey)); KDS.cseen = new Set(KDS.board.cancels.map(c => c.id));
  if (KDS.started) setTimeout(kdsRun, 0);
  return kdsHtml();
};
ACT.kdsStart = async () => {
  KDS.started = true; kChime('ready');   // a tap is needed once so the tablet allows sound
  try { await document.documentElement.requestFullscreen?.(); } catch (e) {}
  kdsPaint(); kdsRun();
};
ACT.kdsSound = () => { KDS.sound = !KDS.sound; try { localStorage.setItem('rom-kds-sound', KDS.sound ? '1' : '0'); } catch (e) {} if (KDS.sound) kChime('ready'); kdsPaint(); };
ACT.kdsTimes = async () => {
  const T = kTimes(), w = parseInt(prompt('Minutes before a ticket turns amber:', T.warn), 10); if (!w) return;
  const l = parseInt(prompt('Minutes before it turns red:', T.late), 10); if (!l) return;
  try { await db.rpc('kds_set_times', { p_warn: w, p_late: l }); KDS.times = { warn: w, late: l }; KDS.timesAt = Date.now(); toast(`Amber after ${w} min, red after ${l} min`); kdsPaint(); } catch (e) { toast(e.message, true); }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-kstation]'); if (!b || current !== 'r/kds') return;
  try { localStorage.setItem('rom-kds-station', b.dataset.kstation); } catch (err) {} KDS.seen = null; KDS.sig = ''; kdsPaint(); });
ACT.kdsSwitch = () => { KDS.started = false; kdsStop(); kdsPaint(); };
ACT.kdsSections = async () => {
  let rows; try { rows = await db.select('restaurant_menu', { cols: 'section,station' }); } catch (e) { return toast('Needs the latest database update (SQL 32)', true); }
  const secs = {}; rows.forEach(r => { (secs[r.section || 'Others'] ||= new Set()).add(r.station || 'kitchen'); });
  const box = document.createElement('div'); box.className = 'modal';
  const draw = () => box.innerHTML = `<div class="card"><div class="row"><h2>Which station makes what</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">Each menu section goes to one station. Changes apply to the next orders sent.</p>
    ${Object.entries(secs).map(([sec, set]) => `<div class="kds-sec"><b>${esc(sec)}</b><span class="sp"></span>${Object.entries(STATION).map(([k, l]) => `<button type="button" class="${set.size === 1 && set.has(k) ? 'on' : ''}" data-sec="${esc(sec)}" data-to="${k}">${l}</button>`).join('')}</div>`).join('')}
    <div class="row end mt"><button type="button" class="pri" data-close>Done</button></div></div>`;
  draw(); document.body.appendChild(box);
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]')) { box.remove(); KDS.sig = ''; return kdsPoll(); }
    const t = ev.target.closest('[data-sec]'); if (!t) return;
    try { await db.rpc('kitchen_set_station', { p_section: t.dataset.sec, p_station: t.dataset.to }); secs[t.dataset.sec] = new Set([t.dataset.to]); draw(); toast(`${t.dataset.sec}: ${STATION[t.dataset.to]}`); }
    catch (err) { toast(err.message, true); }
  });
};
ACT.kdsRecent = () => { KDS.recent = !KDS.recent; kdsPaint(); };
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-kready],[data-kback],[data-kserve],[data-kack]'); if (!b || b.disabled) return;
  b.disabled = true;
  try {
    if (b.dataset.kack) await db.rpc('kitchen_cancel_ack', { p_id: b.dataset.kack });
    else { const [o, s, stn] = (b.dataset.kready || b.dataset.kback || b.dataset.kserve).split('|');
      if (b.dataset.kserve) await db.rpc('kitchen_served', { p_order: o, p_sent_at: s, p_station: stn || 'kitchen' });
      else await db.rpc('kitchen_ready', { p_order: o, p_sent_at: s, p_ready: !!b.dataset.kready, p_station: stn || 'kitchen' }); }
    if (current === 'r/kds') { KDS.sig = ''; await kdsPoll(); } else if (current === 'r/pos') readyPoll(true); else refresh();
  } catch (err) { toast(err.message, true); b.disabled = false; }
});

/* Ready alerts outside the kitchen: the POS shows a "Ready" strip; servers get a toast and a buzz anywhere in the app */
const READY = { seen: null, timer: null, list: [], board: null };
function readyStrip() {
  const l = READY.list; if (!l.length) return '';
  return `<div class="p-ready"><span class="pr-h">Ready</span>${l.map(t => `<span class="pr-i${t.station === 'bar' ? ' bar' : ''}"><b>${kWho(t)}</b><small>${t.station === 'bar' ? 'Drinks/desserts · ' : ''}#${t.order_no}${t.addon ? ' add-on' : ''} · ${kMin(t.ready_at)}m</small><button type="button" data-kserve="${esc(kKey(t))}">Served</button></span>`).join('')}</div>`;
}
async function readyPoll(force) {
  if (!S.user || !kServe() || !member('restaurant') || current === 'r/kds' || (document.hidden && !force)) return;
  let b; try { b = await db.rpc('kitchen_board', { p_recent: 0 }); } catch (e) { return; }
  READY.board = b; READY.list = b.tickets.filter(t => t.ready_at && !t.served_at);
  if (current === 'r/pos' && POS.view === 'floor' && !POS.drawer && !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) {
    try { POS.open = await db.select('pos_orders', { eq: { status: 'open' }, order: [['opened_at']] }); } catch (e) {}
    const sig = JSON.stringify([POS.open.map(o => [o.id, o.table_no, o.total]), b.tickets.map(t => [t.order_id, t.ready_at, t.served_at]), Math.floor(Date.now() / 60000)]);
    if (sig !== READY.sig) { READY.sig = sig; posPaint(); }
  }
  const ids = READY.list.map(kKey), fresh = READY.seen ? READY.list.filter(t => !READY.seen.has(kKey(t))) : [];
  READY.seen = new Set(ids);
  if (fresh.length) { kChime('ready'); toast(`Ready: ${fresh.map(t => kWho(t).replace(/&amp;/g, '&') + (t.station === 'bar' ? ' (drinks/desserts)' : '')).join(', ')}`); }
  const slot = $('#posReady'); if (slot) slot.innerHTML = readyStrip();
}
function readyWatch() { if (READY.timer || !S.user) return; READY.timer = setInterval(() => readyPoll(), current === 'r/pos' ? 5000 : 10000); readyPoll(); }

/* ================= RESTAURANT · FLOOR PLAN (POS tables view + layout editor) ================= */
const isTbl = t => (t.kind || 'table') === 'table';
// Reservation table field "3, 4" / "T3 & T4" / "Table 7" → ['3','4'] (matched to floor-plan labels, case-insensitive)
const tblKey = x => String(x || '').trim().toLowerCase().replace(/^(table|tbl|t)\s*(?=\d)/, '');
const resTables = v => String(v || '').split(/\s*(?:,|&|\/|\band\b|\+)\s*/i).map(tblKey).filter(Boolean);
// Today's reservations on a floor table: a reminder only, the table stays open for other guests
const RES_LIVE = ['tentative', 'confirmed'];
const resOnTable = (label, list) => (list || []).filter(r => RES_LIVE.includes(r.status) && resTables(r.table_no).includes(tblKey(label))).sort((a, b) => String(a.time_in || '99').localeCompare(String(b.time_in || '99')));
const isWall = t => t.kind === 'wall';
const wallH = t => t.w * 16 >= t.h * 10;   // horizontal when it is wider than tall on the 16:10 floor
const canFloorEdit = () => isAdmin() || can('restaurant', 'manager');
// The dining room is an L (about 80 m², 15 m × 7.5 m, from the owner's drawing): tables stay inside it.
// fit = the two rectangles whose union is the L; out = the parts of the floor that are not dining space.
const FLOOR_ROOM = { Dining: { fit: [{ x: 0, y: 0, w: 100, h: 46 }, { x: 0, y: 0, w: 31, h: 80 }],
  out: [{ x: 31, y: 46, w: 69, h: 54, label: 'Kitchen · back of house' }, { x: 0, y: 80, w: 31, h: 20, label: '' }], note: 'Dining area · about 80 m² · 15 m × 7.5 m' } };
// Three saved arrangements; the POS shows the one in use
const FL_LAYOUTS = [['Default', 'Regular dining'], ['Variation 1', 'Groups and parties'], ['Variation 2', 'Buffet']];
const FLOOR_TPL = {"Default":[{"kind":"label","label":"Entrance","seats":null,"shape":"square","x":30,"y":0.5,"w":17,"h":6,"area":"Dining"},{"kind":"label","label":"Hotel door","seats":null,"shape":"square","x":96,"y":5,"w":3.5,"h":28,"area":"Dining"},{"kind":"label","label":"Cashier","seats":null,"shape":"square","x":35,"y":40,"w":15,"h":6,"area":"Dining"},{"kind":"label","label":"Kitchen door","seats":null,"shape":"square","x":14,"y":40,"w":17,"h":6,"area":"Dining"},{"kind":"table","label":"1","seats":4,"shape":"square","x":3,"y":6,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"2","seats":4,"shape":"square","x":16,"y":6,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"3","seats":4,"shape":"square","x":50,"y":6,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"4","seats":4,"shape":"square","x":62,"y":6,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"5","seats":4,"shape":"square","x":74,"y":6,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"6","seats":4,"shape":"square","x":3,"y":24,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"7","seats":4,"shape":"square","x":16,"y":24,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"8","seats":2,"shape":"square","x":50,"y":25,"w":7,"h":11,"area":"Dining"},{"kind":"table","label":"9","seats":2,"shape":"square","x":59,"y":25,"w":7,"h":11,"area":"Dining"},{"kind":"table","label":"10","seats":2,"shape":"square","x":68,"y":25,"w":7,"h":11,"area":"Dining"},{"kind":"table","label":"15","seats":9,"shape":"round","x":80,"y":24,"w":14,"h":22,"area":"Dining"},{"kind":"table","label":"11","seats":4,"shape":"square","x":3,"y":49,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"12","seats":4,"shape":"square","x":17,"y":49,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"13","seats":4,"shape":"square","x":3,"y":65,"w":10,"h":14,"area":"Dining"},{"kind":"table","label":"14","seats":4,"shape":"square","x":17,"y":65,"w":10,"h":14,"area":"Dining"}],"Variation 1":[{"kind":"label","label":"Entrance","seats":null,"shape":"square","x":30,"y":0.5,"w":17,"h":6,"area":"Dining"},{"kind":"label","label":"Hotel door","seats":null,"shape":"square","x":96,"y":5,"w":3.5,"h":28,"area":"Dining"},{"kind":"label","label":"Cashier","seats":null,"shape":"square","x":35,"y":40,"w":15,"h":6,"area":"Dining"},{"kind":"label","label":"Kitchen door","seats":null,"shape":"square","x":14,"y":40,"w":17,"h":6,"area":"Dining"},{"kind":"table","label":"1","seats":10,"shape":"long","x":3,"y":6,"w":26,"h":13,"area":"Dining"},{"kind":"table","label":"2","seats":10,"shape":"long","x":50,"y":6,"w":26,"h":13,"area":"Dining"},{"kind":"table","label":"3","seats":10,"shape":"long","x":3,"y":24,"w":26,"h":13,"area":"Dining"},{"kind":"table","label":"4","seats":10,"shape":"long","x":50,"y":24,"w":26,"h":13,"area":"Dining"},{"kind":"table","label":"7","seats":9,"shape":"round","x":80,"y":22,"w":14,"h":22,"area":"Dining"},{"kind":"table","label":"5","seats":8,"shape":"long","x":3,"y":50,"w":24,"h":13,"area":"Dining"},{"kind":"table","label":"6","seats":8,"shape":"long","x":3,"y":64,"w":24,"h":13,"area":"Dining"}],"Variation 2":[{"kind":"label","label":"Entrance","seats":null,"shape":"square","x":30,"y":0.5,"w":17,"h":6,"area":"Dining"},{"kind":"label","label":"Hotel door","seats":null,"shape":"square","x":96,"y":5,"w":3.5,"h":28,"area":"Dining"},{"kind":"label","label":"Cashier","seats":null,"shape":"square","x":35,"y":40,"w":15,"h":6,"area":"Dining"},{"kind":"label","label":"Kitchen door","seats":null,"shape":"square","x":14,"y":40,"w":17,"h":6,"area":"Dining"},{"kind":"label","label":"Buffet","seats":null,"shape":"square","x":3,"y":48,"w":26,"h":7,"area":"Dining"},{"kind":"table","label":"1","seats":6,"shape":"round","x":3,"y":5,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"2","seats":6,"shape":"round","x":19,"y":5,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"3","seats":6,"shape":"round","x":52,"y":5,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"4","seats":6,"shape":"round","x":68,"y":5,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"5","seats":6,"shape":"round","x":11,"y":23,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"6","seats":6,"shape":"round","x":56,"y":24,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"7","seats":9,"shape":"round","x":76,"y":24,"w":14,"h":22,"area":"Dining"},{"kind":"table","label":"8","seats":6,"shape":"round","x":3,"y":60,"w":11,"h":17,"area":"Dining"},{"kind":"table","label":"9","seats":6,"shape":"round","x":17,"y":60,"w":11,"h":17,"area":"Dining"}]};
const layOf = t => t.layout || 'Default';
const labVert = t => t.kind === 'label' && t.h * 10 > t.w * 16 * 1.05;   // a label taller than wide on screen reads top to bottom
async function floorActive() { try { const [r] = await db.select('pos_settings', { cols: 'floor_layout' }); return r?.floor_layout || 'Default'; } catch (e) { return 'Default'; } }
function flInside(t) { const rm = FLOOR_ROOM[t.area || 'Dining']; if (!rm || isWall(t)) return true;
  return rm.fit.some(r => t.x >= r.x - 0.01 && t.y >= r.y - 0.01 && t.x + t.w <= r.x + r.w + 0.01 && t.y + t.h <= r.y + r.h + 0.01); }
function flFit(t) {   // nudge into the room by the shortest move
  const rm = FLOOR_ROOM[t.area || 'Dining']; if (!rm || isWall(t)) return t; let best = null;
  rm.fit.forEach(r => { if (t.w > r.w || t.h > r.h) return; const x = Math.max(r.x, Math.min(r.x + r.w - t.w, t.x)), y = Math.max(r.y, Math.min(r.y + r.h - t.h, t.y)), d = Math.abs(x - t.x) + Math.abs(y - t.y); if (!best || d < best.d) best = { x, y, d }; });
  if (best) { t.x = best.x; t.y = best.y; } return t;
}
const FL_ST = { free: 'Free', seated: 'Ordering', cooking: 'Cooking', ready: 'Food ready', eating: 'Served', billing: 'Billing' };
async function floorLoad() { try { return await db.select('pos_tables', { order: [['sort']] }); } catch (e) { return null; } }
// Status of one table: the open dine-in order(s) on it and their kitchen tickets
function tableState(label, open, board) {
  const os = open.filter(o => o.kind === 'dine_in' && String(o.table_no || '').trim().toLowerCase() === String(label).trim().toLowerCase());
  if (!os.length) return { st: 'free', os };
  const ts = (board?.tickets || []).filter(t => os.some(o => o.id === t.order_id));
  const st = ts.some(t => t.ready_at && !t.served_at) ? 'ready' : ts.some(t => !t.ready_at) ? 'cooking' : ts.length ? 'eating' : 'seated';
  const since = os.reduce((a, o) => Math.min(a, new Date(o.opened_at).getTime()), Infinity);
  return { st, os, total: os.reduce((a, o) => a + num(o.total), 0), mins: Math.max(0, Math.floor((Date.now() - since) / 60000)) };
}
function floorCanvas(items, area, cell) {
  const list = items.filter(t => (t.area || 'Dining') === area), rm = FLOOR_ROOM[area];
  return `<div class="fl"><div class="fl-in${rm ? ' room' : ''}">${rm ? rm.out.map((o, i) => `<div class="fl-out o${i}" style="left:${o.x}%;top:${o.y}%;width:${o.w}%;height:${o.h}%">${o.label ? `<span>${esc(o.label)}</span>` : ''}</div>`).join('') + `<div class="fl-note">${esc(rm.note)}</div>` : ''}${list.map(t => `<div class="fl-it ${isWall(t) ? 'wall ' + t.shape + (wallH(t) ? ' h' : ' v') : t.kind === 'label' ? 'lab' + (labVert(t) ? ' vert' : '') : 'tb ' + t.shape}" style="left:${t.x}%;top:${t.y}%;width:${t.w}%;height:${t.h}%">${cell(t)}</div>`).join('')}</div></div>`;
}
const floorAreas = items => [...new Set(items.map(t => t.area || 'Dining'))];
// POS: the tables view (left side, instead of the menu)
function posFloorHtml() {
  const items = POS.tables || [], areas = floorAreas(items);
  if (!items.some(t => isTbl(t))) return `<div class="p-empty fl-none"><b>No floor plan yet</b><span>${canFloorEdit() ? 'Set up the tables once; the cashier then taps a table to open or continue its order.' : 'Ask the owner or a manager to set up the tables. You can still type the table number on the order.'}</span>${canFloorEdit() ? '<a class="btn pri" href="#/r/floor">Set up tables</a>' : ''}</div>`;
  if (!areas.includes(POS.area)) POS.area = areas[0];
  const board = READY.board, pick = POS.pick;
  return `${pick ? `<div class="fl-pick">Tap the table for order #${POS.order.order_no || 'new'}<button type="button" data-posview="menu">Cancel</button></div>` : ''}
    ${pick ? '' : posFloatHtml(items, board)}
    ${floorCanvas(items, POS.area, t => {
      if (isWall(t)) return '';
      if (t.kind === 'label') return `<span>${esc(t.label)}</span>`;
      const s = tableState(t.label, POS.open, board); if (s.st !== 'free' && s.os.every(x => posStage(x) === 'billing')) s.st = 'billing';
      const cur = POS.order.kind === 'dine_in' && POS.order.table_no && String(POS.order.table_no).trim().toLowerCase() === t.label.trim().toLowerCase();
      const rv = resOnTable(t.label, POS.res)[0], nowHM = new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16);
      const soon = rv?.time_in && (() => { const [h, m] = rv.time_in.split(':').map(Number), [a, b] = nowHM.split(':').map(Number), d = h * 60 + m - (a * 60 + b); return d <= 60 && d >= -45; })();
      return `${rv ? `<i class="ft-rsv">${rv.time_in ? esc(fmtClock(rv.time_in).replace(':00', '').replace(' ', '')) : 'RSVD'}</i>` : ''}<button type="button" class="ft st-${s.st}${cur ? ' cur' : ''}${rv ? ' rsv' + (soon ? ' soon' : '') : ''}" data-postable="${esc(t.label)}"${rv ? ` title="Reserved: ${esc(rv.guest)}${rv.time_in ? ' at ' + fmtClock(rv.time_in) : ''}${rv.pax ? ', ' + rv.pax + ' guests' : ''} (reminder only)"` : ''}><b>${esc(t.label)}</b>
        <small>${s.st === 'free' ? 'Free' : `${FL_ST[s.st]} · ${s.os.reduce((a, x) => a + (num(x.pax) || 0), 0) || '?'} pax${s.os.length > 1 ? ' · ' + s.os.length + ' bills' : ''}`}</small>
        ${s.st !== 'free' ? `<small class="ft-x">${peso(s.total).replace('.00', '')} · ${s.mins}m</small>` : ''}</button>`; })}`;
}
// Floating tables: open orders that aren't on a table of the floor plan (a custom spot, take-out, pick-up, delivery)
function posFloats(items) {
  const fixed = new Set(items.filter(t => isTbl(t)).map(t => t.label.trim().toLowerCase()));
  return (POS.open || []).filter(o => o.kind !== 'dine_in' || !o.table_no || !fixed.has(String(o.table_no).trim().toLowerCase()));
}
function posFloatHtml(items, board) {
  const fl = posFloats(items);
  return `<div class="fl-float"><span class="ff-t">Floating</span>
    ${fl.map(o => { const ts = (board?.tickets || []).filter(t => t.order_id === o.id);
      let st = ts.some(t => t.ready_at && !t.served_at) ? 'ready' : ts.some(t => !t.ready_at) ? 'cooking' : ts.length ? 'eating' : 'seated';
      if (posStage(o) === 'billing') st = 'billing';
      const name = o.kind === 'dine_in' ? (o.table_no || 'No table') : (o.customer || KIND_L[o.kind]);
      const mins = Math.max(0, Math.floor((Date.now() - new Date(o.opened_at).getTime()) / 60000));
      return `<a class="ff st-${st}" href="#/r/pos/${o.id}" title="${esc(KIND_L[o.kind])} · order #${o.order_no}"><span class="ff-k">${KIND_I[o.kind]}</span><span class="ff-n"><b>${esc(name)}</b><small>#${o.order_no} · ${num(o.total) ? peso(o.total).replace('.00', '') : 'empty'} · ${mins}m</small></span></a>`; }).join('')}
    <button type="button" class="ff-add" data-act="posFloatNew">＋ Floating table</button></div>`;
}
ACT.posFloatNew = () => {
  const box = document.createElement('div'); box.className = 'modal pax-ask float-ask';
  const types = [['spot', 'Custom spot', 'Dine-in somewhere not on the floor plan'], ['take_out', 'Take-out', 'Waiting at the counter'], ['pick_up', 'Pick-up', 'Ordered ahead, collects later'], ['delivery', 'Delivery', 'We bring it to them']];
  let ty = 'spot';
  const draw = () => { box.innerHTML = `<form class="card"><div class="row"><h2>Floating table</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <div class="ft-types">${types.map(([k, l, d]) => `<button type="button" class="${ty === k ? 'on' : ''}" data-ty="${k}"><b>${l}</b><small>${d}</small></button>`).join('')}</div>
    <label>${ty === 'spot' ? 'Where are they seated?' : 'Customer name'}<input name="nm" required maxlength="40" autocomplete="off" placeholder="${ty === 'spot' ? 'e.g. Garden, Function room, Lobby 2' : 'e.g. Ms. Santos'}"></label>
    ${ty === 'spot' ? '<label>How many guests?<input name="pax" type="number" min="1" max="99" inputmode="numeric" required></label>' : `<label>${ty === 'delivery' ? 'Address / landmark and time' : ty === 'pick_up' ? 'Pick-up time and phone (optional)' : 'Note (optional)'}<input name="note" maxlength="120" autocomplete="off"></label>`}
    <div class="row end mt"><button type="button" class="ghost" data-close>Cancel</button><button class="pri">Start order</button></div></form>`;
    box.querySelector('[name=nm]').focus(); };
  document.body.appendChild(box); draw();
  box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) return box.remove(); const b = ev.target.closest('[data-ty]'); if (b) { ty = b.dataset.ty; draw(); } });
  box.addEventListener('submit', ev => { ev.preventDefault(); const f = ev.target, nm = f.nm.value.trim(); if (!nm) return;
    if (ty === 'spot' && !(num(f.pax.value) >= 1)) return toast('Enter the number of guests.', true);
    box.remove(); if (POS.order.id || POS.order.lines.length) history.replaceState(null, '', '#/r/pos/new');
    POS.order = ty === 'spot' ? { ...posBlank(), table_no: nm, pax: Math.round(num(f.pax.value)) } : { ...posBlank(), kind: ty, customer: nm, note: f.note?.value.trim() || '' };
    POS.cash = 0; POS.saved = POS.ver; POS.view = 'menu'; posPaint(); toast(ty === 'spot' ? `${nm}: tap the dishes` : `${KIND_L[ty]} for ${nm}: tap the dishes`); });
};
function posFloorBar() {
  const areas = floorAreas(POS.tables || []);
  return `${areas.length > 1 ? `<div class="p-tabs">${areas.map(a => `<button type="button" class="${POS.area === a ? 'on' : ''}" data-posarea="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : `<span class="fl-title">Tables${POS.layout && POS.layout !== 'Default' ? ' · ' + esc(POS.layout) : ''}</span>`}
    <span class="fl-leg">${['free', 'seated', 'cooking', 'ready', 'eating', 'billing'].map(k => `<i class="lg-${k}"></i>${FL_ST[k]}`).join('')}${(POS.res || []).some(r => RES_LIVE.includes(r.status) && r.table_no) ? '<i class="lg-rsv"></i>Reserved today' : ''}</span>
    ${canFloorEdit() ? '<a class="fl-edit" href="#/r/floor">Edit floor</a>' : ''}`;
}
async function posTableTap(label) {
  const o = POS.order;
  if (POS.pick) {   // assign the table to the order on screen
    POS.pick = false; POS.view = 'menu'; o.kind = 'dine_in'; o.table_no = label; posPaint(); if (o.id || o.lines.length) posQueueSave(); return;
  }
  const s = tableState(label, POS.open, READY.board);
  if (s.os.length === 1) { POS.view = 'menu'; return go('#/r/pos/' + s.os[0].id); }
  if (s.os.length > 1) {   // several bills on one table: choose
    const box = document.createElement('div'); box.className = 'modal';
    box.innerHTML = `<div class="card"><div class="row"><h2>Table ${esc(label)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
      <div class="list">${s.os.map(x => `<a class="li" href="#/r/pos/${x.id}" data-close><div class="li-main"><b>Order #${x.order_no}</b><span class="small mut">${peso(x.total)} · opened ${fmtT(x.opened_at)}</span></div></a>`).join('')}</div>
      <button type="button" class="btn ghost mt" data-newbill>＋ New bill on this table</button></div>`;
    document.body.appendChild(box);
    box.addEventListener('click', ev => { if (ev.target.closest('[data-close]')) { box.remove(); POS.view = 'menu'; } if (ev.target.closest('[data-newbill]')) { box.remove(); posNewOnTable(label); } });
    return;
  }
  posNewOnTable(label);
}
// New order on a table: ask how many guests first (no preset number)
function posNewOnTable(label) {
  const box = document.createElement('div'); box.className = 'modal pax-ask';
  box.innerHTML = `<div class="card"><div class="row"><h2>Table ${esc(label)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    ${resOnTable(label, POS.res).map(r => `<div class="pax-rsv"><div><b>Reserved today${r.time_in ? ' at ' + esc(fmtClock(r.time_in)) : ''}</b><span>${esc(r.guest)}${r.pax ? ' · ' + r.pax + ' guests' : ''}${r.occasion ? ' · ' + esc(r.occasion) : ''}</span>${r.allergy ? `<span class="bad-t">Allergy: ${esc(r.allergy)}</span>` : ''}</div><button type="button" class="pri" data-seat="${r.id}">Seat them</button></div>`).join('')}
    ${resOnTable(label, POS.res).length ? '<p class="small mut" style="margin:0 0 8px">A reminder only: you can still seat other guests here.</p>' : ''}
    <p class="mut" style="margin:0 0 10px">How many guests?</p>
    <div class="pax-grid">${Array.from({ length: 12 }, (_, i) => `<button type="button" data-pax="${i + 1}">${i + 1}</button>`).join('')}</div>
    <form class="pax-other"><input type="number" min="1" max="99" inputmode="numeric" placeholder="Other number" name="n"><button class="pri">Start order</button></form></div>`;
  document.body.appendChild(box);
  const start = n => { n = Math.round(num(n)); if (!(n >= 1 && n <= 99)) return toast('Enter the number of guests (1 to 99).', true); box.remove();
    if (POS.order.id || POS.order.lines.length) history.replaceState(null, '', '#/r/pos/new');
    POS.order = { ...posBlank(), table_no: label, pax: n }; POS.cash = 0; POS.saved = POS.ver; POS.view = 'menu'; posPaint(); };
  box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); const b = ev.target.closest('[data-pax]'); if (b) start(b.dataset.pax);
    const sb = ev.target.closest('[data-seat]'); if (sb) { const r = (POS.res || []).find(x => x.id === sb.dataset.seat); if (!r) return;
      start(r.pax || 1); POS.order.customer = r.guest; if (r.allergy || r.preorder) POS.order.note = [r.allergy ? 'Allergy: ' + r.allergy : '', r.preorder ? 'Pre-order: ' + r.preorder : ''].filter(Boolean).join(' · ').slice(0, 300); posPaint();
      db.rpc('reservation_mark', { p_id: r.id, p_status: 'seated' }).then(() => { r.status = 'seated'; toast(`${r.guest} seated at table ${label}`); }).catch(() => {}); } });
  box.querySelector('form').addEventListener('submit', ev => { ev.preventDefault(); ev.stopPropagation(); start(ev.target.n.value); });
}
document.addEventListener('click', e => {
  if (!current.startsWith('r/pos')) return;
  const v = e.target.closest('[data-posview]'), t = e.target.closest('[data-postable]'), a = e.target.closest('[data-posarea]'), pk = e.target.closest('[data-pospick]');
  if (v) { POS.view = v.dataset.posview; if (POS.view === 'menu') POS.pick = false; posPaint(); }
  else if (t) posTableTap(t.dataset.postable);
  else if (a) { POS.area = a.dataset.posarea; posPaint(); }
  else if (pk) { POS.pick = true; POS.view = 'floor'; posPaint(); }
});

/* Floor editor (#/r/floor): drag tables, resize from the corner, edit number, seats and shape; Save writes the whole layout */
const FL = { items: [], all: [], layout: null, active: 'Default', sel: null, area: 'Dining', dirty: false, draw: null, draftAt: null, undo: [], redo: [] };
// Undo / Redo: a copy of the layout is kept before every change (up to 100 steps)
function flSnap(prev) { FL.undo.push(prev || JSON.stringify(FL.items)); if (FL.undo.length > 100) FL.undo.shift(); FL.redo = []; }
function flStep(from, to) { if (!from.length) return; to.push(JSON.stringify(FL.items)); FL.items = JSON.parse(from.pop()); FL.sel = null; FL.dirty = true; flPaint(); }
const flResetHistory = () => { FL.undo = []; FL.redo = []; FL._pre = null; };
// Drafts: every change is kept on this device, so a reload, an app update or a closed tab loses nothing before Save layout
const FL_DRAFT = () => 'rom-floor-draft:' + (S.user?.id || '') + ':' + (FL.layout || 'Default');
function flDraftSave() { try { FL.draftAt = Date.now(); localStorage.setItem(FL_DRAFT(), JSON.stringify({ at: FL.draftAt, area: FL.area, items: FL.items })); } catch (e) {} }
function flDraftLoad() { try { return JSON.parse(localStorage.getItem(FL_DRAFT()) || 'null'); } catch (e) { return null; } }
function flDraftClear() { try { localStorage.removeItem(FL_DRAFT()); } catch (e) {} FL.draftAt = null; }
routes['r/floor'] = async () => {
  if (!canFloorEdit()) return '<div class="card">Only the owner or a restaurant manager can change the floor plan.</div>';
  const items = await floorLoad();
  if (!items) return '<div class="card"><h2>Floor plan</h2><p>Needs the latest database update (SQL 31).</p></div>';
  try { localStorage.removeItem('rom-floor-draft:' + (S.user?.id || '')); } catch (e) {}   // drafts are kept per layout now
  FL.all = items.map(t => ({ ...t, x: num(t.x), y: num(t.y), w: num(t.w), h: num(t.h) })); FL.active = await floorActive();
  if (!FL.layout) FL.layout = FL.active;
  if (!FL.dirty) flLoadLayout();
  const areas = floorAreas(FL.items); if (!areas.includes(FL.area)) FL.area = areas[0] || 'Dining';
  return flEditorHtml();
};
function flLoadLayout() {   // this layout's draft if there is one, else what is saved
  const d = flDraftLoad();
  if (d && Array.isArray(d.items)) { FL.items = d.items; FL.area = d.area || FL.area; FL.dirty = true; FL.draftAt = d.at; FL.restored = true; }
  else { FL.items = FL.all.filter(t => layOf(t) === FL.layout).map(t => ({ ...t })); FL.dirty = false; FL.restored = false; FL.draftAt = null; }
  FL.sel = null; FL.draw = null; flResetHistory();
  const areas = floorAreas(FL.items); if (!areas.includes(FL.area)) FL.area = areas[0] || 'Dining';
}
function flEditorHtml() {
  const areas = floorAreas(FL.items); if (!areas.includes(FL.area)) areas.push(FL.area);
  const s = FL.items.find(t => t.id === FL.sel || t._k === FL.sel);
  const nT = FL.items.filter(t => isTbl(t)).length;
  return `<div class="row"><h1>Floor plan</h1><span class="sp"></span><a class="btn ghost" href="#/r/pos">Back to POS</a>
      <button type="button" class="pri" data-act="flSave"${FL.dirty ? '' : ' disabled'}>${FL.dirty ? 'Save layout' : 'Saved'}</button></div>
    ${FL.dirty ? `<div class="fl-draft"><span>${FL.restored ? `<b>Your unsaved draft is back</b> (last change ${new Date(FL.draftAt || Date.now()).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}).` : '<b>Draft saved on this device.</b>'} The POS keeps the old layout until you tap Save layout.</span><button type="button" class="ghost" data-act="flDiscard">Discard draft</button></div>` : ''}
    <div class="fl-lays">${FL_LAYOUTS.map(([k, d]) => `<button type="button" class="${FL.layout === k ? 'on' : ''}" data-fllay="${esc(k)}"><b>${esc(k)}</b><small>${esc(d)}${FL.active === k ? ' · on the POS' : ''}</small></button>`).join('')}
      <span class="sp"></span>${FL.active === FL.layout ? '<span class="small ok-t fl-live">The POS uses this layout</span>' : `<button type="button" class="pri" data-act="flUse"${FL.dirty ? ' disabled title="Save layout first"' : ''}>Use ${esc(FL.layout)} on the POS</button>`}<button type="button" class="ghost" data-act="flTpl" title="Replace this layout with Romualdo's suggested arrangement (you can Undo)">Load suggested</button></div>
    <p class="small mut">Drag a table to move it, drag its corner to resize. Tap it to change its number, seats or shape. Tables stay inside the dining area. ${nT} table${nT === 1 ? '' : 's'} · ${FL.items.filter(t => isTbl(t)).reduce((a, t) => a + (num(t.seats) || 0), 0)} seats.</p>
    <div class="fl-tools"><div class="seg">${areas.map(a => `<button type="button" class="${FL.area === a ? 'on' : ''}" data-flarea="${esc(a)}">${esc(a)}</button>`).join('')}<button type="button" data-act="flNewArea" title="Another room or floor">＋ Area</button></div>
      <span class="sp"></span><button type="button" class="ghost fl-ur" data-act="flUndo" title="Undo the last change (Ctrl+Z)"${FL.undo.length ? '' : ' disabled'}>↶ Undo</button><button type="button" class="ghost fl-ur" data-act="flRedo" title="Redo (Ctrl+Y)"${FL.redo.length ? '' : ' disabled'}>↷ Redo</button><button type="button" data-act="flAdd" data-kind="table">＋ Table</button><button type="button" data-act="flAdd" data-kind="round9" title="The big round table, 9 seats">＋ Round (9)</button><button type="button" data-act="flAdd" data-kind="label">＋ Label</button><button type="button" class="${FL.draw === 'wall' ? 'pri' : ''}" data-act="flDraw" data-kind="wall">${FL.draw === 'wall' ? 'Done drawing' : '＋ Wall'}</button><button type="button" class="${FL.draw === 'divider' ? 'pri' : ''}" data-act="flDraw" data-kind="divider">${FL.draw === 'divider' ? 'Done drawing' : '＋ Divider'}</button><button type="button" class="ghost" data-act="flQuick">Quick add…</button></div>
    ${FL.draw ? `<div class="fl-hint"><span>Drag on the floor to draw a ${FL.draw}. Lines snap straight across or straight down. Made a mistake? Tap <b>Undo</b>. Tap Done drawing when finished.</span><button type="button" class="ghost" data-act="flUndo"${FL.undo.length ? '' : ' disabled'}>↶ Undo last line</button></div>` : ''}
    <div class="fl-ed"><div class="fl-wrap${FL.draw ? ' drawing' : ''}" id="flCanvas">${floorCanvas(FL.items, FL.area, t => isWall(t) ? `<div class="fe fw ${t.shape}${(t.id || t._k) === FL.sel ? ' sel' : ''}" data-fl="${t.id || t._k}" title="${t.shape === 'divider' ? 'Divider' : 'Wall'}"><i class="fe-rs" data-flrs></i></div>` : `<div class="fe ${t.kind === 'label' ? 'lab' + (labVert(t) ? ' vert' : '') : t.shape}${(t.id || t._k) === FL.sel ? ' sel' : ''}" data-fl="${t.id || t._k}"><b>${esc(t.label)}</b>${t.kind !== 'label' && t.seats ? `<small>${t.seats} seats</small>` : ''}<i class="fe-rs" data-flrs></i></div>`)}</div>
      <div class="card fl-side">${s && isWall(s) ? `<h3>${s.shape === 'divider' ? 'Divider' : 'Wall'}</h3>
        <div class="fl-shape">${[['wall', 'Wall'], ['divider', 'Divider']].map(([k, l]) => `<button type="button" class="${s.shape === k ? 'on' : ''}" data-flwall="${k}">${l}</button>`).join('')}</div>
        <p class="small mut">Drag it to move. Drag its end to make it longer or shorter.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="ghost" data-act="flTurn">Turn</button><button type="button" class="ghost" data-act="flDup">Duplicate</button><button type="button" class="ghost danger" data-act="flDel">Delete</button></div>`
      : s ? `<h3>${s.kind === 'label' ? 'Label' : 'Table'} ${esc(s.label)}</h3>
        <label>${s.kind === 'label' ? 'Text (e.g. Counter, Door, Kitchen)' : 'Table number or name'}<input data-flf="label" value="${esc(s.label)}" maxlength="30"></label>
        ${s.kind !== 'label' ? `<label>Seats<input data-flf="seats" type="number" min="1" max="40" inputmode="numeric" value="${s.seats || ''}"></label>
        <div class="fl-shape">${[['square', 'Square'], ['round', 'Round'], ['long', 'Long']].map(([k, l]) => `<button type="button" class="${s.shape === k ? 'on' : ''}" data-flshape="${k}">${l}</button>`).join('')}</div>` : ''}
        <label>Area<input data-flf="area" value="${esc(s.area || 'Dining')}" maxlength="30"></label>
        <div class="row" style="gap:8px;flex-wrap:wrap">${s.kind === 'label' ? `<button type="button" class="ghost" data-act="flTurnLab" title="Turn the label to read across or top to bottom">Turn ${labVert(s) ? 'across' : 'upright'}</button>` : ''}<button type="button" class="ghost" data-act="flDup">Duplicate</button><button type="button" class="ghost danger" data-act="flDel">Delete</button></div>`
      : `<h3>Tips</h3><ul class="small"><li>Tap <b>＋ Table</b>, then drag it into place.</li><li><b>Quick add</b> lays out many numbered tables at once.</li><li>Use <b>＋ Label</b> for the counter, door, kitchen pass or windows.</li><li>Use <b>＋ Wall</b> and <b>＋ Divider</b>, then drag on the floor to draw walls and partitions.</li><li>Use <b>＋ Area</b> for a second room or the al fresco side.</li><li>Tap <b>Save layout</b> when done; the POS updates right away.</li></ul>`}</div>
    </div>`;
}
function flPaint() { if (FL.dirty) flDraftSave(); if (current !== 'r/floor') return; const y = scrollY; $('#main').innerHTML = flEditorHtml(); scrollTo(0, y); }
const flKey = () => 'n' + Math.random().toString(36).slice(2, 9);
const flGet = k => FL.items.find(t => (t.id || t._k) === k);
const flNextNo = () => { const n = FL.items.filter(t => isTbl(t)).map(t => parseInt(t.label, 10)).filter(x => !isNaN(x)); return String((n.length ? Math.max(...n) : 0) + 1); };
function flFree(w, h) {   // first empty spot on a 5% grid
  const here = FL.items.filter(t => (t.area || 'Dining') === FL.area);
  for (let y = 4; y <= 100 - h; y += 5) for (let x = 4; x <= 100 - w; x += 5)
    if (flInside({ x, y, w, h, area: FL.area }) && !here.some(t => x < t.x + t.w + 1 && x + w + 1 > t.x && y < t.y + t.h + 1 && y + h + 1 > t.y)) return { x, y };
  return { x: 4, y: 4 };
}
ACT.flAdd = el => {
  const lab = el.dataset.kind === 'label', r9 = el.dataset.kind === 'round9', w = lab ? 16 : r9 ? 14 : 10, h = lab ? 7 : r9 ? 22 : 14, p = flFree(w, h);
  const t = { _k: flKey(), area: FL.area, kind: lab ? 'label' : 'table', label: lab ? 'Counter' : flNextNo(), seats: lab ? null : r9 ? 9 : 4, shape: r9 ? 'round' : 'square', w, h, ...p };
  flSnap(); FL.items.push(t); FL.sel = t._k; FL.dirty = true; flPaint();
};
ACT.flQuick = () => {
  const n = parseInt(prompt('How many tables to add?', '8'), 10); if (!n || n < 1 || n > 60) return;
  const seats = parseInt(prompt('Seats per table?', '4'), 10) || 4;
  flSnap(); for (let i = 0; i < n; i++) { const p = flFree(10, 14); FL.items.push({ _k: flKey(), area: FL.area, kind: 'table', label: flNextNo(), seats, shape: 'square', w: 10, h: 14, ...p }); }
  FL.dirty = true; flPaint();
};
ACT.flDiscard = () => { if (!confirm('Discard the unsaved changes and go back to the saved layout?')) return; flDraftClear(); FL.dirty = false; FL.restored = false; FL.sel = null; FL.draw = null; flResetHistory(); refresh(); };
ACT.flUndo = () => flStep(FL.undo, FL.redo);
ACT.flTpl = () => {
  const tp = FLOOR_TPL[FL.layout]; if (!tp) return;
  if (FL.items.length && !confirm(`Replace ${FL.layout} with the suggested arrangement? You can tap Undo to get yours back.`)) return;
  flSnap(); const keep = FL.items.filter(t => (t.area || 'Dining') !== 'Dining');
  FL.items = [...keep, ...tp.map(t => ({ ...t, _k: flKey() }))]; FL.area = 'Dining'; FL.sel = null; FL.dirty = true; flPaint();
};
ACT.flUse = async () => {
  if (FL.dirty) return toast('Save layout first.', true);
  try { await db.rpc('floor_use', { p_layout: FL.layout }); FL.active = FL.layout; POS.tables = null; toast(`The POS now uses ${FL.layout}`); flPaint(); }
  catch (err) { toast(/floor_use|function|schema cache/i.test(err.message || '') ? 'Needs the latest database update (SQL 41).' : err.message, true); }
};
ACT.flRedo = () => flStep(FL.redo, FL.undo);
document.addEventListener('keydown', e => {
  if (current !== 'r/floor' || !(e.ctrlKey || e.metaKey) || e.target.closest('input,textarea,select')) return;
  const k = e.key.toLowerCase(); if (k === 'z' && !e.shiftKey) { e.preventDefault(); ACT.flUndo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); ACT.flRedo(); }
});
ACT.flDraw = el => { FL.draw = FL.draw === el.dataset.kind ? null : el.dataset.kind; FL.sel = null; flPaint(); };
ACT.flTurn = () => { const s = flGet(FL.sel); if (!s) return; flSnap(); const cx = s.x + s.w / 2, cy = s.y + s.h / 2, horiz = wallH(s);
  const len = horiz ? s.w * 16 / 10 : s.h * 10 / 16, th = horiz ? s.h : s.w * 16 / 10;   // keep the same length and thickness on screen
  if (horiz) { s.w = Math.max(0.3, th * 10 / 16); s.h = Math.min(100, len); } else { s.h = Math.max(0.3, th); s.w = Math.min(100, len * 10 / 16); }
  s.x = Math.max(0, Math.min(100 - s.w, cx - s.w / 2)); s.y = Math.max(0, Math.min(100 - s.h, cy - s.h / 2)); FL.dirty = true; flPaint(); };
ACT.flTurnLab = () => { const s = flGet(FL.sel); if (!s) return; flSnap(); const cx = s.x + s.w / 2, cy = s.y + s.h / 2, w = s.h * 10 / 16, h = s.w * 16 / 10;
  s.w = Math.min(100, Math.max(2, +w.toFixed(2))); s.h = Math.min(100, Math.max(2, +h.toFixed(2))); s.x = Math.max(0, Math.min(100 - s.w, cx - s.w / 2)); s.y = Math.max(0, Math.min(100 - s.h, cy - s.h / 2)); flFit(s); FL.dirty = true; flPaint(); };
ACT.flNewArea = () => { const a = (prompt('Name of the area (e.g. Al fresco, 2nd floor)') || '').trim().slice(0, 30); if (!a) return; FL.area = a; FL.sel = null; flPaint(); };
ACT.flDup = () => { const s = flGet(FL.sel); if (!s) return; flSnap(); const p = flFree(s.w, s.h); const t = { ...s, id: undefined, _k: flKey(), ...p, label: isTbl(s) ? flNextNo() : s.label }; FL.items.push(t); FL.sel = t._k; FL.dirty = true; flPaint(); };
ACT.flDel = () => { const s = flGet(FL.sel); if (!s) return; flSnap(); FL.items = FL.items.filter(t => t !== s); FL.sel = null; FL.dirty = true; flPaint(); };
ACT.flSave = async () => {
  const bad = FL.items.find(t => !String(t.label || '').trim()); if (bad) return toast('Every table needs a number or name', true);
  const L = FL.layout || 'Default';
  try { await db.rpc('floor_save', { p_layout: L, p_items: FL.items.map(t => ({ id: t.id || null, area: t.area || 'Dining', kind: t.kind, label: String(t.label).trim(), seats: t.seats || null, shape: t.shape, x: +t.x.toFixed(2), y: +t.y.toFixed(2), w: +t.w.toFixed(2), h: +t.h.toFixed(2) })) }); }
  catch (err) { return toast(/p_layout|function|schema cache/i.test(err.message || '') ? 'Saving layouts needs the latest database update (SQL 41).' : err.message, true); }
  FL.dirty = false; FL.restored = false; flDraftClear(); flResetHistory(); POS.tables = null; toast('Floor plan saved'); refresh();
};
document.addEventListener('click', e => {
  if (current !== 'r/floor') return;
  const wl = e.target.closest('[data-flwall]'); if (wl) { const s = flGet(FL.sel); if (s && s.shape !== wl.dataset.flwall) { flSnap(); s.shape = wl.dataset.flwall; s.label = s.shape === 'divider' ? 'Divider' : 'Wall'; FL.dirty = true; flPaint(); } return; }
  const ly = e.target.closest('[data-fllay]'); if (ly) { if (ly.dataset.fllay === FL.layout) return; if (FL.dirty) flDraftSave(); FL.layout = ly.dataset.fllay; flLoadLayout(); flPaint(); return; }
  const a = e.target.closest('[data-flarea]'), sh = e.target.closest('[data-flshape]');
  if (a) { FL.area = a.dataset.flarea; FL.sel = null; flPaint(); }
  else if (sh) { const s = flGet(FL.sel); if (s && s.shape !== sh.dataset.flshape) { flSnap(); s.shape = sh.dataset.flshape; if (s.shape === 'long' && s.w < 18) s.w = Math.min(100 - s.x, 22); FL.dirty = true; flPaint(); } }
});
document.addEventListener('input', e => {
  const f = e.target.dataset?.flf; if (!f || current !== 'r/floor') return; const s = flGet(FL.sel); if (!s) return;
  if (FL._pre) { flSnap(FL._pre); FL._pre = null; }
  s[f] = f === 'seats' ? (parseInt(e.target.value, 10) || null) : e.target.value; FL.dirty = true; flDraftSave();
  const ub = document.querySelector('[data-act="flUndo"]'); if (ub) ub.disabled = false;
  const el = document.querySelector(`[data-fl="${FL.sel}"] b`); if (el && f === 'label') el.textContent = e.target.value;
  const sv = document.querySelector('[data-act="flSave"]'); if (sv) { sv.disabled = false; sv.textContent = 'Save layout'; }
});
document.addEventListener('focusin', e => { if (e.target.dataset?.flf && current === 'r/floor') FL._pre = JSON.stringify(FL.items); });
document.addEventListener('change', e => { if (e.target.dataset?.flf === 'area' && current === 'r/floor') { const s = flGet(FL.sel); if (s) { s.area = (e.target.value || 'Dining').trim(); FL.area = s.area; flPaint(); } } });
// Drag to move, drag the corner to resize (mouse, finger or pen); snaps to whole percents
document.addEventListener('pointerdown', e => {
  if (current !== 'r/floor' || !FL.draw) return;
  const cv = e.target.closest('#flCanvas .fl-in'); if (!cv) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const r = cv.getBoundingClientRect(), pt = ev => [Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)), Math.max(0, Math.min(100, (ev.clientY - r.top) / r.height * 100))];
  const [x0, y0] = pt(e), kind = FL.draw, thH = kind === 'divider' ? 0.9 : 1.4, thW = thH * 10 / 16;   // same thickness on screen across or down
  const pv = document.createElement('div'); pv.className = 'fl-it fl-pv'; pv.style.background = kind === 'divider' ? '#9aa6c2' : '#5b6a8c'; pv.style.opacity = '.8'; cv.appendChild(pv); let g = null;
  const mv = ev => { const [x1, y1] = pt(ev), dx = x1 - x0, dy = (y1 - y0) * 10 / 16;
    g = Math.abs(dx) >= Math.abs(dy) ? { x: Math.min(x0, x1), y: Math.max(0, y0 - thH / 2), w: Math.abs(x1 - x0), h: thH } : { x: Math.max(0, x0 - thW / 2), y: Math.min(y0, y1), w: thW, h: Math.abs(y1 - y0) };
    Object.assign(pv.style, { left: g.x + '%', top: g.y + '%', width: g.w + '%', height: g.h + '%' }); };
  const up = () => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); pv.remove();
    if (g && Math.max(g.w * 16 / 10, g.h) >= 2) { const t = { _k: flKey(), area: FL.area, kind: 'wall', label: kind === 'divider' ? 'Divider' : 'Wall', seats: null, shape: kind, x: +g.x.toFixed(2), y: +g.y.toFixed(2), w: +Math.max(0.3, g.w).toFixed(2), h: +Math.max(0.3, g.h).toFixed(2) }; flSnap(); FL.items.push(t); FL.dirty = true; flPaint(); } };
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
}, true);
document.addEventListener('pointerdown', e => {
  if (current !== 'r/floor' || FL.draw) return;
  const box = e.target.closest('[data-fl]'); if (!box) return;
  const t = flGet(box.dataset.fl), cv = $('#flCanvas .fl-in'); if (!t || !cv) return;
  e.preventDefault(); const r = cv.getBoundingClientRect(), rs = !!e.target.closest('[data-flrs]'), x0 = e.clientX, y0 = e.clientY, o = { ...t }, before = JSON.stringify(FL.items); let moved = false;
  if (FL.sel !== box.dataset.fl) { FL.sel = box.dataset.fl; document.querySelectorAll('.fe.sel').forEach(n => n.classList.remove('sel')); box.classList.add('sel'); }
  const wrap = box.parentElement;
  const mv = ev => {
    const dx = (ev.clientX - x0) / r.width * 100, dy = (ev.clientY - y0) / r.height * 100; if (Math.abs(dx) + Math.abs(dy) > 0.6) moved = true;
    const was = { w: t.w, h: t.h };
    if (rs && isWall(t)) { if (wallH(o)) t.w = Math.round(Math.max(2, Math.min(100 - t.x, o.w + dx))); else t.h = Math.round(Math.max(2, Math.min(100 - t.y, o.h + dy))); wrap.style.width = t.w + '%'; wrap.style.height = t.h + '%'; }
    else if (rs) { t.w = Math.round(Math.max(3, Math.min(100 - t.x, o.w + dx))); t.h = Math.round(Math.max(3, Math.min(100 - t.y, o.h + dy))); if (!flInside(t)) { t.w = was.w; t.h = was.h; } wrap.style.width = t.w + '%'; wrap.style.height = t.h + '%'; }
    else { t.x = Math.round(Math.max(0, Math.min(100 - t.w, o.x + dx))); t.y = Math.round(Math.max(0, Math.min(100 - t.h, o.y + dy))); flFit(t); wrap.style.left = t.x + '%'; wrap.style.top = t.y + '%'; }
  };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved) { flSnap(before); FL.dirty = true; } flPaint(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
window.addEventListener('beforeunload', e => { if (FL.dirty && current === 'r/floor') { e.preventDefault(); e.returnValue = ''; } });

/* ================= RESTAURANT · SALES (daily report) ================= */
routes['r/sales'] = async arg => {
  const d = arg || today();
  const [[day], orders, shifts, [reg]] = await Promise.all([db.select('pos_daily', { eq: { biz_date: d } }), db.select('pos_orders', { eq: { biz_date: d }, order: [['order_no']] }),
    db.select('pos_shifts', { order: [['opened_at', false]], limit: 10 }), db.select('daily_sales', { eq: { sale_date: d } })]);
  const paid = orders.filter(o => o.status === 'paid'), voids = orders.filter(o => o.status === 'void'), open = orders.filter(o => o.status === 'open');
  const lines = paid.length ? await db.select('pos_lines', { in: { order_id: paid.map(o => o.id) } }) : [];
  const items = {}; lines.forEach(l => { const x = items[l.name] ||= { name: l.name, qty: 0, amt: 0 }; x.qty += num(l.qty); x.amt += num(l.qty) * num(l.price); });
  const top = Object.values(items).sort((a, b) => b.amt - a.amt);
  const people = {}; (await db.select('profiles', { cols: 'id,full_name' }).catch(() => [])).forEach(p => people[p.id] = p.full_name);
  const z = day || { orders: 0, guests: 0, gross: 0, service_charge: 0, discounts: 0, net: 0, cash: 0, card: 0, gcash: 0, charge: 0 };
  const dayShifts = shifts.filter(s => (s.opened_at || '').slice(0, 10) <= d && (!s.closed_at || s.closed_at.slice(0, 10) >= addDays(d, -1)));
  const openShift = shifts.find(s => !s.closed_at), canVoidPaid = can('restaurant', 'manager');
  const diff = (a, b) => { const x = num(a) - num(b); return Math.abs(x) < 0.5 ? '<span class="ok-t">matches</span>' : `<span class="bad-t">${x > 0 ? '+' : ''}${peso(x)}</span>`; };
  const kitchen = await db.rpc('kitchen_sheet', { p_date: d }).catch(() => []), kmoves = await db.select('kitchen_moves', { eq: { count_date: d } }).catch(() => []);
  SALES = { d, z, orders, paid, voids, open, top, dayShifts, reg, people, kitchen, kmoves };
  // Before the app POS is in use: the Z-reading from the registered POS is the day's sales record
  // (a drawer left open from testing must not count, so this looks at real orders only)
  const posUsed = orders.length || (await db.select('pos_orders', { gte: { biz_date: addDays(d, -13) }, lte: { biz_date: d }, cols: 'id', limit: 1 }).catch(() => [])).length;
  const manual = !posUsed;
  const canZ = can('restaurant', 'cashier', 'manager', 'finance');
  const zForm = !canZ ? '' : `<form class="card" data-form="saveZ" data-date="${d}"><h2>Registered POS Z-reading · ${esc(fmtD(d))}</h2><p class="small mut">${manual ? 'After closing, copy the totals from the registered POS Z-reading printout. One entry a day. Service charge for the staff is based on it.' : 'At closing, copy the totals from the registered POS\'s Z-reading. The app compares them with its own orders — a difference means a sale was rung on one system but not the other.'}</p>
     ${reg ? `<p class="small ok-t">Saved. You can correct it and save again.</p>` : ''}
     <div class="grid">${[['gross', 'Gross sales (before SC)', z.gross], ['service_charge', 'Service charge', z.service_charge], ['discounts', 'Senior / PWD discounts', z.discounts], ['cash', 'Cash', z.cash], ['gcash', 'GCash / other', z.gcash], ['card', 'Card', z.card], ['charge', 'Charge / AR', z.charge]].map(([k, l, mine]) => `<label>${l}<input name="${k}" type="number" step="any" min="0" inputmode="decimal" value="${reg && reg[k] != null ? num(reg[k]) : ''}">${manual ? '' : `<small>${reg && reg[k] != null ? diff(reg[k], mine) : 'app: ' + peso(mine)}</small>`}</label>`).join('')}
      <label>Guests<input name="guests" type="number" min="0" inputmode="numeric" value="${reg?.guests ?? ''}"></label><label>Beginning invoice no.<input name="or_from" value="${esc(reg?.or_from || '')}"></label><label>Ending invoice no.<input name="or_to" value="${esc(reg?.or_to || '')}"></label>
      <label>Note<input name="note" placeholder="Optional: power outage, private event, etc." value="${esc(reg?.note || '')}"></label></div>
     <div class="row end"><button class="pri">Save Z-reading</button></div></form>`;
  const recent = await db.select('daily_sales', { gte: { sale_date: addDays(d, -13) }, lte: { sale_date: d }, order: [['sale_date', false]] }).catch(() => []);
  const byDay = {}; recent.forEach(r => byDay[r.sale_date] = r);
  const days = Array.from({ length: 14 }, (_, i) => addDays(d, -i));
  const closedDay = x => new Date(x + 'T00:00:00').getDay() === 2;   // closed on Tuesdays
  const missing = days.filter(x => !byDay[x] && !closedDay(x) && x < today()).length;
  const recentHtml = `<section class="card tw"><h2>Last 14 days</h2>${missing ? `<p class="small bad-t"><b>${missing} day${missing > 1 ? 's' : ''} not entered.</b> Tap a date to enter it.</p>` : ''}<table><thead><tr><th>Date</th><th class="n">Gross</th><th class="n">Service charge</th><th class="n">Cash</th><th class="n">GCash</th><th class="n">Card</th><th class="n">Guests</th></tr></thead><tbody>
     ${days.map(x => { const r = byDay[x]; const lk = `<a href="#/r/sales/${x}">${esc(fmtD(x))}</a>${x === d ? ' <small class="mut">(shown)</small>' : ''}`;
       return r ? `<tr><td>${lk}</td><td class="n">${peso(r.gross)}</td><td class="n">${peso(r.service_charge)}</td><td class="n">${r.cash == null ? '' : peso(r.cash)}</td><td class="n">${r.gcash == null ? '' : peso(r.gcash)}</td><td class="n">${r.card == null ? '' : peso(r.card)}</td><td class="n">${r.guests ?? ''}</td></tr>`
         : `<tr><td>${lk}</td><td colspan="6">${closedDay(x) ? '<span class="mut">Closed (Tuesday)</span>' : x >= today() ? '<span class="mut">Today: enter after closing</span>' : '<b class="bad-t">Not entered</b>'}</td></tr>`; }).join('')}
     </tbody></table>${recent.length ? `<p class="small mut">Total for the days shown: gross ${peso(recent.reduce((t, r) => t + num(r.gross), 0))} · service charge ${peso(recent.reduce((t, r) => t + num(r.service_charge), 0))}</p>` : ''}</section>`;
  const head = `<div class="row wrap"><h1>Sales</h1><span class="sp"></span><label class="inline">Date <input type="date" value="${d}" max="${today()}" onchange="location.hash='#/r/sales/'+this.value"></label>`;
  if (manual) return `${head}</div>${zForm || '<p class="mut">Only the cashier, manager or finance can enter the Z-reading.</p>'}${recentHtml}`;
  return `<div class="row wrap"><h1>Sales</h1><span class="sp"></span><label class="inline">Date <input type="date" value="${d}" max="${today()}" onchange="location.hash='#/r/sales/'+this.value"></label><button class="pri" data-act="closingReport">Closing report</button><button class="ghost" onclick="window.print()">Print this page</button></div>
   ${open.length ? `<div class="alert warn"><b>${open.length} order${open.length > 1 ? 's are' : ' is'} still open:</b> ${open.map(o => `<a href="#/r/pos/${o.id}">#${o.order_no}${o.table_no ? ' (T' + esc(o.table_no) + ')' : ''}</a>`).join(', ')}</div>` : ''}
   <div class="kpis"><div class="kpi"><span>Net sales</span><b>${peso(z.net)}</b></div><div class="kpi"><span>Service charge (staff)</span><b>${peso(z.service_charge)}</b></div><div class="kpi"><span>Orders · guests</span><b>${z.orders} · ${z.guests}</b></div><div class="kpi"><span>Average per guest</span><b>${z.guests ? peso(num(z.net) / z.guests) : '—'}</b></div></div>
   <div class="two"><section class="card"><h2>Summary</h2><table class="kv"><tbody>
     <tr><td>Gross sales (before SC)</td><td class="n">${peso(z.gross)}</td></tr><tr><td class="mut">· take-out / delivery (no SC)</td><td class="n">${peso(z.gross_no_sc || 0)}</td></tr>
     <tr><td>Service charge</td><td class="n">${peso(z.service_charge)}</td></tr><tr><td>Senior/PWD discounts</td><td class="n">−${peso(z.discounts)}</td></tr><tr><td><b>Net sales</b></td><td class="n"><b>${peso(z.net)}</b></td></tr>
     <tr><td>Cash</td><td class="n">${peso(z.cash)}</td></tr><tr><td>GCash</td><td class="n">${peso(z.gcash)}</td></tr><tr><td>Card</td><td class="n">${peso(z.card)}</td></tr><tr><td>Charge (to collect)</td><td class="n">${peso(z.charge)}</td></tr>
     <tr><td>Voids</td><td class="n ${voids.length ? 'warn-t' : ''}">${voids.length}</td></tr></tbody></table></section>
    <section class="card"><h2>Cash drawer</h2>${dayShifts.length ? dayShifts.map(s => `<div class="mline"><span>${esc(fmtT(s.opened_at))}${s.closed_at ? ' – ' + esc(new Date(s.closed_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) : ' · <b>open</b>'}<br><small class="mut">by ${esc(people[s.opened_by] || '')}${s.closed_by ? ' · closed by ' + esc(people[s.closed_by] || '') : ''}</small></span><span class="sp"></span>
       ${s.closed_at ? `<span class="n">expected ${peso(s.expected_cash)}<br>counted ${peso(s.counted_cash)} · ${num(s.over_short) === 0 ? '<span class="ok-t">exact</span>' : `<b class="${num(s.over_short) < 0 ? 'bad-t' : 'warn-t'}">${num(s.over_short) < 0 ? 'short' : 'over'} ${peso(Math.abs(num(s.over_short)))}</b>`}</span>` : `start ${peso(s.opening_cash)}`}</div>`).join('') : '<p class="mut">No drawer opened.</p>'}
     ${openShift && can('restaurant', 'cashier', 'manager') ? '<div class="row end"><button class="pri" data-act="posCloseShift">Close the drawer (count cash)</button></div>' : ''}</section></div>
   ${top.length ? `<section class="card tw"><h2>Sold today</h2><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Amount</th></tr></thead><tbody>${top.map(x => `<tr><td>${esc(x.name)}</td><td class="n">${fq(x.qty)}</td><td class="n">${peso(x.amt)}</td></tr>`).join('')}</tbody></table><p class="small mut">Counted dishes were added to Kitchen stocks → Sold automatically.</p></section>` : ''}
   ${voids.length ? `<section class="card"><h2>Voided orders</h2>${voids.map(o => `<div class="mline"><span>#${o.order_no} · ${peso(o.total)}${o.paid_at ? ' <b class="bad-t">(was paid)</b>' : ''}<br><small class="mut">${esc(o.void_reason || '')} · by ${esc(people[o.voided_by] || '')}</small></span></div>`).join('')}</section>` : ''}
   ${zForm}
   ${recentHtml}
   ${orders.length ? `<details class="card"${canVoidPaid && paid.length ? ' open' : ''}><summary>All orders (${orders.length})</summary>${canVoidPaid && paid.length ? '<p class="small mut">To undo a paid sale (wrong item, customer cancelled), tap <b>Void</b> on its row.</p>' : ''}<div class="tw"><table><thead><tr><th>#</th><th>Type</th><th>Time</th><th class="n">Total</th><th>Paid by</th><th>Status</th>${canVoidPaid ? '<th></th>' : ''}</tr></thead><tbody>
     ${orders.map(o => `<tr><td>${o.order_no}</td><td>${KIND_L[o.kind]}${o.table_no ? ' · T' + esc(o.table_no) : ''}</td><td>${o.paid_at ? esc(new Date(o.paid_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) : ''}</td><td class="n">${peso(o.total)}</td><td>${['cash', 'gcash', 'card', 'charge'].filter(k => num(o['paid_' + k])).join(' + ')}${o.invoice_no ? `<div class="small mut">inv ${esc(o.invoice_no)}</div>` : ''}</td><td>${chip(o.status, o.status === 'paid' ? 'ok' : o.status === 'void' ? 'bad' : 'warn')}</td>${canVoidPaid ? `<td>${o.status === 'paid' ? `<button type="button" class="ghost sm danger" data-act="salesVoid" data-id="${o.id}" data-no="${o.order_no}" data-total="${num(o.total)}" data-cash="${num(o.paid_cash)}" data-open="${o.shift_id && o.shift_id === openShift?.id ? 1 : ''}">Void</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div></details>` : ''}`;
};
// One-page end-of-day report: sales by payment, drawer, voids, discounts, kitchen leftovers, signatures
let SALES = null;
ACT.closingReport = () => {
  const X = SALES; if (!X) return; const z = X.z, d = X.d;
  const t = s => s ? new Date(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
  const disc = X.paid.filter(o => num(o.discount) > 0), card = X.paid.filter(o => num(o.paid_card) || num(o.paid_gcash) || num(o.paid_charge));
  const kit = (X.kitchen || []).filter(k => num(k.beginning) || num(k.produced) || num(k.sold) || num(k.ending));
  const row = (k, v, b) => `<tr><td>${b ? '<b>' + k + '</b>' : k}</td><td class="n">${b ? '<b>' + v + '</b>' : v}</td></tr>`;
  const zr = X.reg ? [['Gross', 'gross'], ['Cash', 'cash'], ['GCash', 'gcash'], ['Card', 'card'], ['Charge', 'charge']].map(([l, k]) => X.reg[k] == null ? '' : `<tr><td>${l}</td><td class="n">${peso(X.reg[k])}</td><td class="n">${peso(z[k])}</td><td class="n">${Math.abs(num(X.reg[k]) - num(z[k])) < 0.5 ? 'matches' : '<b>' + peso(num(X.reg[k]) - num(z[k])) + '</b>'}</td></tr>`).join('') : '';
  hrPrintDoc('Closing report ' + d, `<style>.cr2{display:grid;grid-template-columns:1fr 1fr;gap:8mm}h3{font-family:'Libre Baskerville',Georgia,serif;font-size:11.5pt;color:#1A2C54;margin:10px 0 4px;border-bottom:1px solid #c9cfdb;padding-bottom:2px}
    td,th{padding:3px 4px;border-bottom:1px solid #e2e7f0;text-align:left;font-size:9.5pt}th{font-size:8.5pt;text-transform:uppercase;letter-spacing:.04em}.n{text-align:right}.sig div{flex:1;border-top:1px solid #1A2C54;padding-top:3px;font-size:9pt;margin-top:24px}h3,table{break-inside:avoid}</style><div class="hd"><div><b>Romualdo's</b><small>13 Juna Avenue, Juna Subdivision, Davao City</small></div><div style="text-align:right"><b>DAILY CLOSING REPORT</b><small>${fmtD(d)} · printed ${new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</small></div></div>
    ${X.open.length ? `<p style="color:#b42318;font-weight:700">${X.open.length} order${X.open.length > 1 ? 's are' : ' is'} still open: ${X.open.map(o => '#' + o.order_no + (o.table_no ? ' (T' + esc(o.table_no) + ')' : '') + ' ' + peso(o.total)).join(', ')}. Settle or void before closing.</p>` : ''}
    <div class="cr2"><div><h3>Sales</h3><table>${row('Orders · guests', z.orders + ' · ' + z.guests)}${row('Gross sales (before service charge)', peso(z.gross))}${row('Service charge (staff)', peso(z.service_charge))}${row('Senior / PWD discounts', '−' + peso(z.discounts))}${row('Net sales', peso(z.net), 1)}${row('Average per guest', z.guests ? peso(num(z.net) / z.guests) : '—')}</table>
      <h3>Paid by</h3><table>${row('Cash', peso(z.cash))}${row('GCash', peso(z.gcash))}${row('Card', peso(z.card))}${row('Charge (to collect)', peso(z.charge))}${row('Total', peso(num(z.cash) + num(z.gcash) + num(z.card) + num(z.charge)), 1)}</table></div>
     <div><h3>Cash drawer</h3>${X.dayShifts.length ? X.dayShifts.map(s => `<table>${row('Opened', t(s.opened_at) + ' · ' + esc(X.people[s.opened_by] || ''))}${row('Opening cash', peso(s.opening_cash))}${s.closed_at ? row('Expected cash', peso(s.expected_cash)) + row('Counted cash', peso(s.counted_cash)) + row(num(s.over_short) < 0 ? 'SHORT' : num(s.over_short) > 0 ? 'OVER' : 'Over / short', num(s.over_short) ? peso(Math.abs(num(s.over_short))) : 'exact', 1) + row('Closed', t(s.closed_at) + ' · ' + esc(X.people[s.closed_by] || '')) : row('Status', '<b style="color:#b42318">still open: count and close the drawer</b>')}</table>`).join('') : '<p class="small">No drawer opened.</p>'}
      ${zr ? `<h3>Registered POS Z-reading</h3><table><thead><tr><th></th><th class="n">Z-reading</th><th class="n">App</th><th class="n">Difference</th></tr></thead><tbody>${zr}</tbody></table>${X.reg.or_from ? `<p class="small">Invoices ${esc(X.reg.or_from)} to ${esc(X.reg.or_to || '')}</p>` : ''}` : '<p class="small">Z-reading not entered in the app.</p>'}</div></div>
    <h3>Voids (${X.voids.length})</h3>${X.voids.length ? `<table><thead><tr><th>#</th><th>Table / type</th><th class="n">Amount</th><th>Reason</th><th>By</th></tr></thead><tbody>${X.voids.map(o => `<tr><td>${o.order_no}</td><td>${o.table_no ? 'T' + esc(o.table_no) : KIND_L[o.kind]}</td><td class="n">${peso(o.total)}${o.paid_at ? ' (was paid)' : ''}</td><td>${esc(o.void_reason || '')}</td><td>${esc(X.people[o.voided_by] || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="small">None.</p>'}
    <h3>Senior / PWD discounts (${disc.length})</h3>${disc.length ? `<table><thead><tr><th>#</th><th>Table / type</th><th class="n">Senior/PWD of guests</th><th class="n">Discount</th></tr></thead><tbody>${disc.map(o => `<tr><td>${o.order_no}</td><td>${o.table_no ? 'T' + esc(o.table_no) : KIND_L[o.kind]}</td><td class="n">${o.seniors} of ${o.pax}</td><td class="n">${peso(o.discount)}</td></tr>`).join('')}</tbody></table>` : '<p class="small">None.</p>'}
    ${card.length ? `<h3>GCash, card and charge payments</h3><table><thead><tr><th>#</th><th class="n">GCash</th><th class="n">Card</th><th class="n">Charge</th><th>Reference</th></tr></thead><tbody>${card.map(o => `<tr><td>${o.order_no}</td><td class="n">${num(o.paid_gcash) ? peso(o.paid_gcash) : ''}</td><td class="n">${num(o.paid_card) ? peso(o.paid_card) : ''}</td><td class="n">${num(o.paid_charge) ? peso(o.paid_charge) : ''}</td><td>${esc(o.pay_ref || '')}</td></tr>`).join('')}</tbody></table>` : ''}
    ${(X.kmoves || []).length ? (() => { const T = kMoveTotals(X.kmoves), nm = id => S.dishById[id]?.name || 'Dish', w = X.kmoves.filter(m => m.kind === 'waste');
      return `<h3>Pull-outs and wastage</h3><table>${[['waste', 'Wastage'], ['staff_meal', 'Staff meals'], ['comp', 'Complimentary'], ['to_catering', 'Sent to catering'], ['from_catering', 'Back from catering']].filter(([k]) => T[k]).map(([k, l]) => row(l, peso(T[k]), k === 'waste')).join('')}</table>
      ${w.length ? `<p class="small">Wastage: ${w.map(m => `${fq(m.qty)} ${esc(nm(m.dish_id))} (${esc((KM_WHY[m.reason] || 'other').toLowerCase())})`).join(', ')}${T.waste > WASTE_CHECK ? (T.unchecked ? ` · <b>over ${peso(WASTE_CHECK)}, not yet checked by a manager</b>` : ' · checked by a manager') : ''}</p>` : ''}`; })() : ''}
    <h3>Kitchen count: dishes left</h3>${kit.length ? `<table><thead><tr><th>Dish</th><th class="n">Beginning</th><th class="n">Cooked</th><th class="n">Sold</th><th class="n">Pulled out</th><th class="n">Left</th></tr></thead><tbody>${kit.map(k => `<tr><td>${esc(k.name)}</td><td class="n">${fq(k.beginning)}</td><td class="n">${fq(k.produced)}</td><td class="n">${fq(k.sold)}</td><td class="n">${fq(k.pulled_out)}</td><td class="n"><b>${fq(k.ending)}</b></td></tr>`).join('')}</tbody></table>${kit.some(k => !k.saved) ? '<p class="small">Some dishes were not counted today; their numbers carry over from the last count.</p>' : ''}` : '<p class="small">No kitchen count for this day.</p>'}
    ${X.top.length ? `<h3>Top sellers</h3><table><tbody>${X.top.slice(0, 10).map(x => `<tr><td>${esc(x.name)}</td><td class="n">${fq(x.qty)}</td><td class="n">${peso(x.amt)}</td></tr>`).join('')}</tbody></table>` : ''}
    <div class="sig"><div>Prepared by (cashier)</div><div>Checked by (manager)</div><div>Received by</div></div>`);
};
FORMS.saveZ = async (f, el) => {
  const n = k => f[k] === '' ? null : num(f[k]);
  if (f.gross === '') return toast('Enter the gross sales from the Z-reading');
  const pays = ['cash', 'gcash', 'card', 'charge'].filter(k => f[k] !== ''), due = num(f.gross) + num(f.service_charge) - num(f.discounts);
  if (pays.length) { const got = pays.reduce((t, k) => t + num(f[k]), 0);
    if (Math.abs(got - due) >= 1 && !confirm(`The payments add up to ${peso(got)}, but gross + service charge − discounts is ${peso(due)} (difference ${peso(got - due)}).\n\nCheck the Z-reading. Save anyway?`)) return; }
  await db.upsert('daily_sales', { sale_date: el.dataset.date, gross: n('gross') ?? 0, discounts: n('discounts') ?? 0, service_charge: n('service_charge') ?? 0, cash: n('cash'), card: n('card'), gcash: n('gcash'), charge: n('charge'),
    guests: f.guests === '' ? null : Math.round(num(f.guests)), or_from: f.or_from || null, or_to: f.or_to || null, note: f.note || null, source: 'registered_pos', verified_by: S.user.id }, 'sale_date');
  toast('Z-reading saved'); refresh();
};
ACT.salesVoid = async el => {   // managers: undo a paid sale (the database also allows only managers)
  const { id, no, total, cash, open } = el.dataset;
  const money = num(cash) ? open ? `\nIf you refund the customer, take ${peso(cash)} out of the drawer — it is no longer expected at closing.` : `\nThis order's drawer is already closed, so its count stays as it was.` : '';
  const reason = prompt(`Void paid order #${no} (${peso(total)})? It comes off today's sales and Kitchen stocks.${money}\n\nReason:`);
  if (!reason?.trim()) return;
  await db.rpc('pos_void', { p_order: id, p_reason: reason.trim() }); toast(`Order #${no} voided`); refreshKeep();
};
ACT.posCloseShift = async () => {
  const v = prompt('Count all the cash in the drawer. Total cash (₱):'); if (v === null || v === '') return;
  try { const s = await db.rpc('pos_close_shift', { p_counted: num(v), p_note: null });
    toast(num(s.over_short) === 0 ? 'Drawer closed — cash is exact' : `Drawer closed — ${num(s.over_short) < 0 ? 'short' : 'over'} ${peso(Math.abs(num(s.over_short)))}`, num(s.over_short) < 0); refresh(); }
  catch (err) { toast(err.message, true); }
};

// Restaurant reuses the purchasing, receiving and store pages; they read the workspace from the address (#/r/…)
['requests', 'pr', 'orders', 'po', 'stock', 'count', 'supplies', 'equipment', 'eqcount', 'breakage', 'clean'].forEach(k => routes['r/' + k] = (...a) => routes['c/' + k](...a));

/* ================= PEOPLE (owner) ================= */
// People & roles: new sign-ins first with a one-tap role, search and filters, select several to add or remove a role, one person per page
const ROLE_GROUPS = [['Leads', ['manager', 'finance']], ['Events and delivery', ['event_specialist', 'coordinator', 'driver', 'on_call']], ['Kitchen', ['head_chef', 'rnd_chef', 'chef', 'utility']],
  ['Store', ['purchaser', 'storekeeper']], ['Front of house', ['cashier', 'waiter', 'staff']]];
const WSL = { catering: 'Catering', restaurant: 'Restaurant' };
const PP = { f: 'all', sel: new Set() };
const ppName = p => p.full_name || (p.username || p.email.split('@')[0]).replace(/^./, c => c.toUpperCase());
const ppNeeds = p => !p.is_admin && !(p.roles || []).length;
const ppSeen = (x) => !x ? 'never logged in' : 'last in ' + ago(x);
async function ppSave(p, roles, extra = {}) {
  await db.rpc('admin_set_member', { p_email: p.email, p_username: p.username || p.email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, ''), p_full_name: ppName(p),
    p_roles: roles, p_is_admin: !!p.is_admin, p_active: p.username ? !!p.active : true, ...extra });
}
routes.people = async arg => {
  if (!isAdmin()) return '<div class="card">Only the owner can manage people.</div>';
  const a = decodeURIComponent(arg || '');
  if (a === 'settings') {
    const [tabs, dev, vk] = await Promise.all([db.select('pos_devices', { order: [['registered_at']] }).catch(() => null), db.rpc('pos_device_status').catch(() => null), vapidKey()]);
    return `${ppTabs('settings')}${tabletsHtml(tabs, dev)}${deliveryCfgHtml(await appCfg(true))}${pushSetupHtml(!!vk)}`;
  }
  const [people, logins] = await Promise.all([db.rpc('admin_people'), db.rpc('admin_logins').catch(() => [])]);
  const L = Object.fromEntries(logins.map(l => [l.id, l]));
  people.forEach(p => { p.created = L[p.id]?.created_at; p.seen = L[p.id]?.last_sign_in_at; });
  S.ppPeople = people;
  if (a && a !== 'list') return ppPerson(people, a);
  const needs = people.filter(ppNeeds).sort((x, y) => (y.created || '').localeCompare(x.created || ''));
  const off = people.filter(p => p.username && !p.active), f = PP.f;
  const shown = people.filter(p => !ppNeeds(p)).filter(p => f === 'all' || (f === 'off' ? p.username && !p.active : f === 'owner' ? p.is_admin : (p.roles || []).some(r => r.ws === f)));
  const roleOpts = `${opt('', 'Give a role…')}${['catering', 'restaurant'].map(ws => `<optgroup label="${WSL[ws]}">${ROLES.map(([k, l]) => opt(ws + '|' + k, `${WSL[ws]} · ${l}`)).join('')}</optgroup>`).join('')}`;
  const fl = (k, l, n) => `<a href="#" data-act="ppFilter" data-f="${k}" class="${f === k ? 'on' : ''}">${l}${n != null ? ` <i>${n}</i>` : ''}</a>`;
  PP.sel = new Set([...PP.sel].filter(id => people.some(p => p.id === id)));
  return `${ppTabs('people')}
    <div class="pp-stats"><div><b>${people.length}</b><span>logins</span></div><div class="${needs.length ? 'warn' : ''}"><b>${needs.length}</b><span>waiting for a role</span></div><div><b>${people.filter(p => p.username && p.active && !ppNeeds(p)).length}</b><span>active with roles</span></div><div><b>${off.length}</b><span>switched off</span></div></div>
    ${needs.length ? `<section class="card pp-new"><h2>Waiting for a role <span class="hp-n hp-dark">${needs.length}</span></h2><p class="small mut">New sign-ins, newest first. Pick their main role and tap Give; open them to add more.</p>
      ${needs.map(p => `<div class="pp-q">${av(p.id, ppName(p), 'sm')}<div class="pp-who"><a href="#/people/${p.id}"><b>${esc(ppName(p))}</b></a><span class="small mut">${esc(p.email)} · ${p.created ? 'made ' + esc(ago(p.created)) : ''}</span></div>
        <select data-ppq="${p.id}">${roleOpts}</select><button class="pri" data-act="ppGive" data-id="${p.id}">Give</button></div>`).join('')}</section>` : ''}
    <div class="row pp-tools"><input class="search" placeholder="Search name, username or role…" data-filter=".pp-row" style="flex:1;min-width:200px">
      <div class="seg">${fl('all', 'All')}${fl('catering', 'Catering', people.filter(p => (p.roles || []).some(r => r.ws === 'catering')).length)}${fl('restaurant', 'Restaurant', people.filter(p => (p.roles || []).some(r => r.ws === 'restaurant')).length)}${fl('owner', 'Owners')}${off.length ? fl('off', 'Switched off', off.length) : ''}</div></div>
    <div class="card pp-list">${shown.length ? shown.map(p => `<div class="pp-row${p.username && !p.active ? ' off' : ''}"><input type="checkbox" data-ppsel="${p.id}" ${PP.sel.has(p.id) ? 'checked' : ''} aria-label="Select ${esc(ppName(p))}">
        <a class="pp-link" href="#/people/${p.id}">${av(p.id, ppName(p), 'sm')}<div class="pp-who"><b>${esc(ppName(p))}${p.nickname ? ` <span class="mut">“${esc(p.nickname)}”</span>` : ''}</b><span class="small mut">${esc(p.username || p.email)} · ${esc(ppSeen(p.seen))}</span></div>
        <div class="pp-roles">${p.is_admin ? chip('Owner', 'info') : ''}${['catering', 'restaurant'].map(ws => { const rs = (p.roles || []).filter(r => r.ws === ws); return rs.length ? `<span class="pp-ws"><em>${ws === 'catering' ? 'C' : 'R'}</em>${rs.map(r => esc(roleName(r.role))).join(', ')}</span>` : ''; }).join('')}${p.username && !p.active ? chip('switched off', 'bad') : ''}</div></a></div>`).join('') : '<p class="mut">Nobody here.</p>'}</div>
    <div class="pp-bulk${PP.sel.size ? '' : ' hid'}" id="ppBulk"><b id="ppN">${PP.sel.size} selected</b><select id="ppBulkRole">${roleOpts.replace('Give a role…', 'Choose a role…')}</select>
      <button class="pri" data-act="ppBulk" data-op="add">Add role</button><button class="ghost" data-act="ppBulk" data-op="remove">Remove role</button><button class="lnk" data-act="ppClear">Clear</button></div>
    <p class="small mut">Adding someone new: they need a login first. In Supabase → Authentication → Users → Add user, use <code>username@staff.romualdos.ph</code> (or their own email) and a starting password. They then appear under "Waiting for a role".</p>`;
};
const ppTabs = on => `<div class="row"><h1>People &amp; roles</h1></div><div class="seg">${[['people', '#/people', 'People'], ['settings', '#/people/settings', 'Tablets, delivery &amp; notifications']].map(([k, h, l]) => `<a href="${h}" class="${on === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
function ppPerson(people, id) {
  const sel = people.find(p => p.id === id); if (!sel) return '<div class="card">Not found. <a href="#/people">Back to everyone</a></div>';
  const has = (ws, role) => (sel.roles || []).some(r => r.ws === ws && r.role === role);
  const list = people.filter(p => !ppNeeds(p) || p.id === id), i = list.findIndex(p => p.id === id), prev = list.at(i - 1), next = list.at((i + 1) % list.length);
  return `<div class="row"><a href="#/people" class="back">‹ Everyone</a><span class="sp"></span>${list.length > 1 ? `<a class="btn ghost" href="#/people/${prev.id}">‹ ${esc(ppName(prev).split(' ')[0])}</a><a class="btn ghost" href="#/people/${next.id}">${esc(ppName(next).split(' ')[0])} ›</a>` : ''}</div>
  <form class="card" data-form="savePerson" data-email="${esc(sel.email)}" data-id="${sel.id}">
    <div class="row" style="gap:12px">${av(sel.id, ppName(sel), 'md')}<div><h2 style="margin:0">${esc(ppName(sel))}</h2><span class="small mut">${esc(sel.email)} · ${esc(ppSeen(sel.seen))}${sel.created ? ' · login made ' + esc(fmtD(sel.created.slice(0, 10))) : ''}</span></div>${AV.img[sel.id] ? `<span class="sp"></span><button type="button" class="lnk" data-act="avatarClear" data-id="${sel.id}">Remove photo</button>` : ''}</div>
    <div class="grid mt"><label>Full name<input name="full_name" value="${esc(sel.full_name || '')}" required></label>${/@staff\.romualdos\.ph$/i.test(sel.email) ? `<label>Login name<span class="pp-login"><input name="username" value="${esc(sel.email.split('@')[0].toLowerCase())}" readonly><button type="button" class="ghost" data-act="renameLogin" data-id="${sel.id}" data-cur="${esc(sel.email.split('@')[0].toLowerCase())}" data-name="${esc(ppName(sel))}">Change</button></span><span class="small mut">What they type to log in. Changing it keeps their password, roles and history.</span></label>`
      : `<label>Username<input name="username" value="${esc(sel.username || sel.email.split('@')[0])}" required pattern="[a-z0-9._\\-]{2,40}" title="lower-case letters, numbers, . _ -"><span class="small mut">They log in with their email, ${esc(sel.email)}.</span></label>`}
      <label>Nickname<input name="nickname" value="${esc(sel.nickname || '')}" maxlength="30" placeholder="${esc((sel.full_name || '').split(' ')[0] || 'e.g. Chef Jas')}"><span class="small mut">What the app calls them. Blank = first name.</span></label></div>
    <div class="row mt pp-copy"><h3 style="margin:0">Roles</h3><span class="sp"></span><select data-ppcopy>${opt('', 'Copy roles from…')}${people.filter(p => p.id !== id && (p.roles || []).length).map(p => opt(p.id, `${ppName(p)}: ${(p.roles || []).map(r => (r.ws === 'catering' ? 'C ' : 'R ') + roleName(r.role)).join(', ')}`)).join('')}</select></div>
    <div class="pp-grid">${['catering', 'restaurant'].map(ws => `<div class="pp-wsbox"><h3>${WSL[ws]}</h3>${ROLE_GROUPS.map(([g, ks]) => `<div class="pp-g"><span>${g}</span><div>${ks.map(k => { const r = ROLES.find(x => x[0] === k); return `<label class="pill" title="${esc(r[2])}"><input type="checkbox" name="r_${ws}_${k}" ${has(ws, k) ? 'checked' : ''}><span>${esc(r[1])}</span></label>`; }).join('')}</div></div>`).join('')}</div>`).join('')}</div>
    <p class="small mut">Hover or long-press a role to see what it does. Most people need one or two.</p>
    <label class="tick"><input type="checkbox" name="is_admin" ${sel.is_admin ? 'checked' : ''}> Owner (everything, both workspaces)</label>
    <label class="tick"><input type="checkbox" name="active" ${!sel.username || sel.active ? 'checked' : ''}> Can log in</label>
    <div class="row end"><a class="btn ghost" href="#/people">Close</a><button class="pri">Save</button></div></form>
  ${sel.id === S.me?.id ? '' : `<section class="card pp-pw"><h2>Reset password</h2>
    <p class="small mut">For when ${esc(ppName(sel).split(' ')[0])} forgets it. Give them the new password; they can change it under My account.</p>
    <div class="row pp-pwrow"><input id="ppPw" type="text" minlength="8" autocomplete="off" placeholder="New password, at least 8 characters" style="flex:1;min-width:220px">
      <button type="button" class="ghost" data-act="ppPwGen">Make one</button><button type="button" class="pri" data-act="ppPwSet" data-email="${esc(sel.email)}" data-name="${esc(ppName(sel))}">Set password</button></div></section>`}`;
}
ACT.ppPwGen = () => {
  const L = 'abcdefghjkmnpqrstuvwxyz', r = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const el = document.getElementById('ppPw'); if (!el) return;
  el.value = 'Romu' + String(1000 + r(9000)) + L[r(L.length)] + L[r(L.length)]; el.focus(); el.select();
};
ACT.ppPwSet = async btn => {
  const el = document.getElementById('ppPw'), pw = (el?.value || '').trim();
  if (pw.length < 8) return toast('The password needs at least 8 characters.', true);
  if (!confirm(`Set this as ${btn.dataset.name}'s new password?\n\n${pw}\n\nThey will need it the next time they log in.`)) return;
  btn.disabled = true;
  try {
    const r = await db.edge('admin-reset-function', { email: btn.dataset.email, new_password: pw });
    if (!r || r.ok === false || r.error) throw new Error(r?.error || 'The reset did not go through.');
    toast(`Password set for ${btn.dataset.name}. Give them: ${pw}`);
  } catch (e) { toast('Could not reset: ' + (e.message || e), true); }
  finally { btn.disabled = false; }
};
ACT.renameLogin = async el => {
  const v = prompt(`New login name for ${el.dataset.name}?\n\nLower-case letters, numbers, dots or dashes. They will log in with it from now on, with the same password.`, el.dataset.cur);
  if (v == null || !v.trim() || v.trim().toLowerCase() === el.dataset.cur) return;
  try { const u = await db.rpc('admin_rename_login', { p_user: el.dataset.id, p_new_username: v.trim() }); toast(`${el.dataset.name} now logs in as "${u}". Tell them before their next login.`); refresh(); }
  catch (err) { toast(err.message, true); }
};
ACT.ppFilter = el => { PP.f = el.dataset.f; refresh(); };
ACT.ppGive = async el => {
  const v = document.querySelector(`[data-ppq="${el.dataset.id}"]`)?.value; if (!v) return toast('Pick a role first.', true);
  const p = S.ppPeople.find(x => x.id === el.dataset.id), [ws, role] = v.split('|');
  await ppSave(p, [{ ws, role }]); toast(`${ppName(p)}: ${WSL[ws]} · ${roleName(role)}`); refresh();
};
document.addEventListener('change', e => {
  const c = e.target.closest('[data-ppsel]');
  if (c) { c.checked ? PP.sel.add(c.dataset.ppsel) : PP.sel.delete(c.dataset.ppsel); const b = document.getElementById('ppBulk'); if (b) { b.classList.toggle('hid', !PP.sel.size); document.getElementById('ppN').textContent = PP.sel.size + ' selected'; } return; }
  const cp = e.target.closest('[data-ppcopy]');
  if (cp && cp.value) {
    const src = S.ppPeople.find(p => p.id === cp.value), form = cp.closest('form');
    form.querySelectorAll('input[name^="r_"]').forEach(x => { x.checked = (src.roles || []).some(r => x.name === `r_${r.ws}_${r.role}`); x.dispatchEvent(new Event('change', { bubbles: true })); });
    toast(`Roles copied from ${ppName(src)}. Tap Save to keep them.`); cp.value = '';
  }
});
ACT.ppClear = () => { PP.sel.clear(); refresh(); };
ACT.ppBulk = async el => {
  const v = document.getElementById('ppBulkRole').value; if (!v) return toast('Choose a role.', true);
  const [ws, role] = v.split('|'), add = el.dataset.op === 'add', list = S.ppPeople.filter(p => PP.sel.has(p.id));
  if (!confirm(`${add ? 'Add' : 'Remove'} ${WSL[ws]} · ${roleName(role)} ${add ? 'to' : 'from'} ${list.length} ${list.length === 1 ? 'person' : 'people'}?`)) return;
  let n = 0;
  for (const p of list) {
    const cur = (p.roles || []).map(r => ({ ws: r.ws, role: r.role })), hasIt = cur.some(r => r.ws === ws && r.role === role);
    if (add === hasIt) continue;
    await ppSave(p, add ? [...cur, { ws, role }] : cur.filter(r => !(r.ws === ws && r.role === role))); n++;
  }
  PP.sel.clear(); toast(`${n} updated${list.length - n ? ` · ${list.length - n} ${add ? 'already had' : 'did not have'} it` : ''}`); refresh();
};
/* ================= activity log (owner) ================= */
// Every change in the database is stamped with who and when (audit_log). This page reads it in plain words.
const AUD_AREA = {
  'Catering events': ['events', 'event_menu', 'event_extra_needs', 'event_finance', 'stock_reservations', 'clients', 'bookings'],
  'Purchasing': ['purchase_requests', 'pr_lines', 'purchase_orders', 'po_lines', 'receipts', 'receipt_lines', 'suppliers', 'cash_advances', 'expenses', 'purchase_report_lines'],
  'Stock': ['items', 'item_par', 'stock_moves', 'stock_counts', 'stock_count_lines'],
  'Menu & recipes': ['dishes', 'dish_aliases', 'recipes', 'recipe_lines', 'restaurant_menu', 'course_rules', 'pack_sets', 'pack_components'],
  'POS & sales': ['pos_orders', 'pos_lines', 'pos_shifts', 'pos_settings', 'pos_devices', 'daily_sales', 'kitchen_days', 'dish_day_counts'],
  'Billing': ['bills', 'bill_lines', 'payments', 'bill_settings'],
  'Pokes': ['pokes', 'poke_to', 'app_config'],
  'People & HR': ['profiles', 'avatars', 'memberships', 'employees', 'time_punches', 'auth.users']
};
const AUD_NOUN = { events: 'event', event_menu: 'event menu dish', event_extra_needs: 'off-menu ingredient', event_finance: 'contract price', stock_reservations: 'stock set aside',
  clients: 'client', bookings: 'website inquiry', purchase_requests: 'purchase request', pr_lines: 'request line', purchase_orders: 'purchase order', po_lines: 'order line',
  receipts: 'delivery', receipt_lines: 'delivery line', suppliers: 'supplier', cash_advances: 'cash advance', expenses: 'expense', items: 'ingredient', item_par: 'par level',
  stock_moves: 'stock movement', stock_counts: 'stock count', stock_count_lines: 'count line', dishes: 'dish', dish_aliases: 'dish name', recipes: 'recipe', recipe_lines: 'recipe line',
  restaurant_menu: 'POS menu item', course_rules: 'course rule', pack_sets: 'pack set', pack_components: 'pack item', pos_orders: 'POS order', pos_lines: 'POS order line',
  pos_shifts: 'cash drawer', pos_settings: 'POS settings', pos_devices: 'POS tablet', daily_sales: 'daily sales / Z-reading', kitchen_days: 'kitchen day', dish_day_counts: 'kitchen count',
  bills: 'billing statement', event_bills: 'statement of account', bill_lines: 'statement line', payments: 'payment', event_payments: 'payment', event_equipment: 'event equipment', event_checks: 'after-event check', kitchen_moves: 'kitchen pull-out', bill_settings: 'statement settings', profiles: 'person', memberships: 'role',
  pokes: 'poke', poke_to: 'poke', avatars: 'profile photo', app_config: 'app setting', employees: 'employee', time_punches: 'time punch', 'auth.users': 'login' };
const AUD_SKIP = new Set(['updated_at', 'created_at', 'last_seen', 'token_hash']);
function audLabel(e, row, evById) {
  const r = row || {}, dish = S.dishById[r.dish_id]?.name, item = S.itemsById?.[r.item_id]?.name, ev = evById[r.event_id];
  const own = r.ref || r.pr_no || r.po_no || r.bill_no || r.custom_name || (r.order_no != null && e.tbl.startsWith('pos_') ? '#' + r.order_no : '') || r.title || r.name || r.full_name || r.username || '';
  const bits = [own, dish && dish !== own ? dish : '', item && item !== own ? item : '', e.tbl === 'memberships' && r.role ? `${r.ws} · ${r.role}` : '',
    ev && e.tbl !== 'events' ? `for ${ev.ref || ''} ${ev.title || ''}`.trim() : ''].filter(Boolean);
  return bits.join(' · ');
}
const audVal = v => v == null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : String(v).length > 40 ? String(v).slice(0, 40) + '…' : String(v);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function audWhat(e, nameOf) {
  const o = e.old_row || {}, n = e.new_row || {};
  if (e.action === 'PASSWORD_RESET') return { verb: 'reset the password of', changes: [] };
  if (e.action === 'INSERT') return { verb: 'created', changes: [] };
  if (e.action === 'DELETE') return { verb: 'deleted', changes: [] };
  // what a person changed: names for *_by, no internal codes or timestamps (the entry already has its time)
  const shown = (k, v) => k.endsWith('_by') ? (v ? nameOf[v] || 'someone' : '—') : audVal(v);
  const changes = Object.keys(n).filter(k => !AUD_SKIP.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])
    && !k.endsWith('_at') && k !== 'id' && !(k.endsWith('_id') || UUID_RE.test(String(n[k] ?? o[k] ?? ''))) || (k.endsWith('_by') && JSON.stringify(o[k]) !== JSON.stringify(n[k])));
  let verb = 'changed';
  if (n.status !== o.status && n.status === 'void') verb = 'voided';
  else if (n.voided_at && !o.voided_at) verb = 'voided';
  else if (n.approved_by && !o.approved_by) verb = n.status === 'rejected' ? 'rejected' : 'approved';
  else if (n.status === 'paid' && o.status !== 'paid') verb = 'took payment for';
  else if (n.revoked_at && !o.revoked_at) verb = 'removed';
  else if (n.closed_at && !o.closed_at) verb = 'closed';
  else if (n.posted_at && !o.posted_at) verb = 'posted';
  else if (n.verified_at && !o.verified_at) verb = 'verified';
  else if (n.sent_at && !o.sent_at && changes.length === 1) verb = 'sent to the kitchen';
  else if (e.tbl === 'events' && n.status === 'done' && o.status !== 'done') verb = 'marked done';
  else if (e.tbl === 'events' && o.status === 'done' && n.status !== 'done') verb = 'undid done on';
  const SHEET_L = { contact: 'contact person', mobile: 'mobile', email: 'email', source: 'how they found us', call: 'call time', pull: 'pull-out time', coord: 'venue coordinator', pkg: 'package', motif: 'motif', setup: 'table setup', staff: 'service staff', equip: 'equipment', fulfil: 'pick-up or delivery', allergy: 'allergies', special: 'special requests', approvedOn: 'approved on', preparedBy: 'prepared by' };
  const out = [];
  changes.forEach(k => { if (k === 'sheet' && (o.sheet || n.sheet) && typeof (o.sheet || n.sheet) === 'object') {
      const a = o.sheet || {}, b = n.sheet || {}; [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(x => !['done_at', 'done_by', 'pre_done'].includes(x) && !x.startsWith('_') && JSON.stringify(a[x]) !== JSON.stringify(b[x]))
        .forEach(x => out.push(`${SHEET_L[x] || x}: ${audVal(a[x])} → ${audVal(b[x])}`)); }
    else if (!/^alert_|_poked_at$|^ops_ref$/.test(k) && k !== 'updated_by') out.push(k === 'status' && e.tbl === 'events' ? `status: ${EVENT_STATUS[o.status] || audVal(o.status)} → ${EVENT_STATUS[n.status] || audVal(n.status)}` : `${k.replace(/_/g, ' ')}: ${shown(k, o[k])} → ${shown(k, n[k])}`); });
  return { verb, changes: out };
}
const dayIso = (d, end) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}+08:00`).toISOString();
routes.activity = async arg => {
  if (!isAdmin() && !isMgr()) return '<div class="card">Only the owner and managers can see the activity log.</div>';
  const [d0, who0, area0, tbl0, row0, sys0] = decodeURIComponent(arg || '').split('|'), sys = sys0 === '1';
  const day = d0 || today(), area = area0 || '', actor = who0 || '', tbl = tbl0 || '', rowId = row0 || '';
  const opts = { order: [['at', false]], limit: 400 };
  if (rowId) opts.eq = { tbl, row_id: rowId }; else { opts.gte = { at: dayIso(day) }; opts.lte = { at: dayIso(day, true) }; }
  if (actor) opts.eq = { ...(opts.eq || {}), actor };
  else if (!rowId && !sys) opts.nn = ['actor'];   // system jobs (reminders, tidy-ups, imports) hidden unless asked for
  if (area && !rowId) opts.in = { tbl: AUD_AREA[area] || [] };
  // One event's full story: the event itself plus its menu, off-menu ingredients, contract price, equipment and billing
  const EV_KIDS = ['event_menu', 'event_extra_needs', 'event_finance', 'event_equipment', 'stock_reservations', 'event_bills', 'bill_lines', 'event_payments', 'event_checks', 'kitchen_moves'];
  const evRows = async id => { const [a, b, c] = await Promise.all([db.select('audit_log', { eq: { tbl: 'events', row_id: id }, order: [['at', false]], limit: 400 }),
      db.select('audit_log', { in: { tbl: EV_KIDS }, eq: { 'new_row->>event_id': id }, order: [['at', false]], limit: 400 }),
      db.select('audit_log', { in: { tbl: EV_KIDS }, eq: { action: 'DELETE', 'old_row->>event_id': id }, order: [['at', false]], limit: 200 })]);
    const seen = new Set(); return [...a, ...b, ...c].filter(e => !seen.has(e.id) && seen.add(e.id)).sort((x, y) => y.at.localeCompare(x.at)); };
  const [rows, people] = await Promise.all([tbl === 'event' ? evRows(rowId) : db.select('audit_log', opts), isAdmin() ? db.rpc('admin_people') : db.select('profiles', { cols: 'id,full_name', order: [['full_name']] })]);
  const nameOf = Object.fromEntries(people.map(p => [p.id, p.full_name || p.email]));
  const evIds = [...new Set(rows.map(e => (e.new_row || e.old_row || {}).event_id).filter(Boolean))];
  const evs = evIds.length ? await db.select('events', { cols: 'id,ref,title', in: { id: evIds } }).catch(() => []) : [];
  const evById = Object.fromEntries(evs.map(x => [x.id, x]));
  const list = rows.map(e => {
    const row = e.new_row || e.old_row, w = audWhat(e, nameOf), lbl = audLabel(e, row, evById);
    if (e.action === 'UPDATE' && w.verb === 'changed' && !w.changes.length) return '';   // system recalculation, nothing a person changed
    return `<div class="li"><div class="li-main"><span><b>${esc(e.actor ? nameOf[e.actor] || 'Someone (removed account)' : 'Supabase dashboard / system')}</b> ${esc(w.verb)} ${esc(AUD_NOUN[e.tbl] || e.tbl)}${lbl ? ' <b>' + esc(lbl) + '</b>' : ''}</span>
      ${w.changes.length ? `<span class="small">${w.changes.slice(0, 6).map(esc).join(' · ')}${w.changes.length > 6 ? ` · +${w.changes.length - 6} more` : ''}</span>` : ''}
      ${n0(row?.void_reason) ? `<span class="small">Reason: ${esc(row.void_reason)}</span>` : ''}${n0(row?.decision_note) && w.verb !== 'changed' ? `<span class="small">Note: ${esc(row.decision_note)}</span>` : ''}
      <span class="mut small">${fmtT(e.at)}${tbl === 'event' ? '' : ` · <a href="#/activity/${encodeURIComponent(['', '', '', e.tbl, e.row_id].join('|'))}">history of this record</a>`}</span></div></div>`;
  }).join('');
  return `<div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h1 style="margin:0">Activity</h1>${rowId ? '' : '<a class="btn" href="#/team">Team summary</a>'}</div>
  <p class="mut small">Every creation, change, approval, void and deletion in the app is recorded here with who did it and when. Entries can't be edited or deleted.</p>
  ${tbl === 'event' ? `<div class="alert info small">Every change to this event, its menu, ingredients, price and billing, newest first — <a href="#/c/event/${esc(rowId)}">back to the event</a></div>`
    : rowId ? `<div class="alert info small">History of one ${esc(AUD_NOUN[tbl] || tbl)} — <a href="#/activity">back to all activity</a></div>`
    : `<form class="card row" data-form="audFilter" style="flex-wrap:wrap;gap:10px;align-items:end">
      <label>Day<input type="date" name="day" value="${day}" max="${today()}"></label>
      <label>Person<select name="actor">${opt('', 'Everyone')}${people.map(p => opt(p.id, p.full_name || p.email, p.id === actor)).join('')}</select></label>
      <label>Area<select name="area">${opt('', 'Everything')}${Object.keys(AUD_AREA).map(a => opt(a, a, a === area)).join('')}</select></label>
      <label class="row" style="gap:6px;align-items:center"><input type="checkbox" name="sys" value="1" ${sys ? 'checked' : ''}> Include system entries</label>
      <button class="pri">Show</button></form>`}
  ${rows.length ? `<input class="search mt" placeholder="Search these entries…" data-filter="#audList .li"><div class="list" id="audList">${list}</div>${rows.length === 400 ? '<p class="small mut">Showing the latest 400 — narrow it with Person or Area.</p>' : ''}`
    : '<div class="card mt">Nothing recorded for this choice.</div>'}`;
};
const n0 = v => v != null && String(v).trim() !== '';

/* ================= TEAM APP USAGE (owner and managers): who uses the app, for what, and who needs help ================= */
// The areas each role is expected to work in, so the page can point out who hasn't started using their part yet
const USE_EXPECT = { event_specialist: 'Catering events', coordinator: 'Catering events', storekeeper: 'Kitchen stocks', cashier: 'POS & sales',
  waiter: 'POS & sales', purchaser: 'Purchasing', head_chef: 'Menu & recipes', rnd_chef: 'Menu & recipes' };
routes.usage = async arg => {
  if (!isAdmin() && !isMgr()) return '<div class="card">Only the owner and managers can see this.</div>';
  const days = [7, 14, 30].includes(+arg) ? +arg : 7;
  const rows = await db.rpc('team_activity', { p_days: days }).catch(e => { if (/team_activity/.test(e.message)) return null; throw e; });
  if (!rows) return '<a class="lnk" href="#/activity">‹ Activity</a><h1>Team app usage</h1><div class="alert warn">One database update is needed first (SQL 84, team activity). Ask the owner to run it in Supabase.</div>';
  const staff = rows;
  const quietDays = r => r.last_seen ? Math.floor((Date.now() - new Date(r.last_seen)) / 864e5) : null;
  const card = r => {
    const roles = [...new Set((r.roles || []).map(x => x.role))], areas = Object.entries(r.areas || {}).sort((a, b) => b[1] - a[1]);
    const miss = [...new Set(roles.map(k => USE_EXPECT[k]).filter(Boolean))].filter(a => !(r.areas || {})[a]);
    const q = quietDays(r), flags = [];
    if (!r.last_seen) flags.push(chip('Never opened the app', 'bad'));
    else if (q >= 3) flags.push(chip(`Not in the app for ${q} days`, 'warn'));
    if (r.last_seen && !r.actions) flags.push(chip(`Opens the app but did nothing in ${days} days`, 'warn'));
    miss.forEach(a => flags.push(chip(`Nothing in ${a} yet`, 'warn')));
    const owner = isAdmin() && r.id === S.user?.id;
    if (!roles.length && !owner) flags.push(chip('No role yet: sees almost nothing', 'warn'));
    if (r.on_clock === false && !owner) flags.push(chip('Not linked to the time clock', 'warn'));
    return `<div class="card us-card"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline">
        <b class="us-name">${esc(r.full_name)}</b><span class="small mut">${roles.length ? roles.map(k => esc(roleName(k))).join(', ') : (isAdmin() && r.id === S.user?.id ? 'Owner' : 'No role yet')}</span></div>
      <div class="us-stats">
        <div><span class="mut small">Last in the app</span><b>${r.last_seen ? esc(ago(r.last_seen)) : 'Never'}</b></div>
        <div><span class="mut small">Things done</span><b>${r.actions}</b></div>
        <div><span class="mut small">Days used</span><b>${r.days_active} of ${days}</b></div>
        <div><span class="mut small">Time clock</span><b>${r.on_clock === false ? 'Not linked' : r.clock_days + ' day' + (r.clock_days === 1 ? '' : 's')}</b></div></div>
      ${areas.length ? `<div class="small us-areas">${areas.map(([a, n]) => `<span>${esc(a)} <b>${n}</b></span>`).join('')}</div>` : ''}
      ${flags.length ? `<div class="us-flags">${flags.join('')}</div>` : ''}
      ${r.last_day ? `<a class="small" href="#/activity/${encodeURIComponent([r.last_day, r.id, ''].join('|'))}">See ${esc(r.full_name.split(' ')[0])}'s last day of activity</a>` : ''}</div>`;
  };
  const using = staff.filter(r => r.actions), idle = staff.filter(r => !r.actions);
  const needHelp = staff.filter(r => !(isAdmin() && r.id === S.user?.id) && (!r.last_seen || quietDays(r) >= 3 || !r.actions || !(r.roles || []).length || r.on_clock === false
    || (r.roles || []).some(x => USE_EXPECT[x.role] && !(r.areas || {})[USE_EXPECT[x.role]]))).length;
  return `<a class="lnk" href="#/activity">‹ Activity</a>
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h1 style="margin:0">Team app usage</h1>
      <div class="seg">${[7, 14, 30].map(d => `<a class="btn ${d === days ? 'pri' : 'ghost'}" href="#/usage/${d}">${d} days</a>`).join('')}</div></div>
    <p class="mut small">What each person did in the app over the last ${days} days. Only work people did themselves is counted: sending a poke or marking one done counts, just opening the bell doesn't. Reminders and system jobs are left out.
      ${needHelp ? `<b>${needHelp} ${needHelp === 1 ? 'person needs' : 'people need'} a check-in</b> (marked below).` : 'Everyone is using the app.'}</p>
    <input class="search" placeholder="Search a name or role…" data-filter="#usList .us-card">
    <div id="usList">${using.map(card).join('')}
    ${idle.length ? `<h2 class="tm-h">Did nothing in the app in ${days} days (${idle.length})</h2>${idle.map(card).join('')}` : ''}</div>`;
};
FORMS.audFilter = async f => go('#/activity/' + encodeURIComponent([f.day, f.actor, f.area, '', '', f.sys ? '1' : ''].join('|')));

/* ================= MY TASKS (private to-do list for each person) ================= */
// Quick add understands: "Order eggs tomorrow 8am !" → tomorrow 8:00 AM, important. "#Prep" puts it in your Prep list.
// Reminders ping the phone (when phone notifications are on) and pop up in the app when it's open.
const TK = { prefs: null, edit: null, gear: false, justDone: null, list: '' };
const TK_DEF = { view: 'today', morning: '08:00', defRemind: 'at', home: true };
const TK_COLORS = ['#c9a44c', '#2f7a45', '#294074', '#b42318', '#8a5a00', '#6b4fa0', '#1d8a99', '#555555'];
const REPEAT = { none: 'Never', daily: 'Every day', weekdays: 'Every weekday (Mon–Fri)', weekly: 'Every week', monthly: 'Every month' };
// (lists, not objects: number-like keys would otherwise jump to the front)
const REMIND_T = [['none', 'No reminder'], ['at', 'At the time'], ['10', '10 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before'], ['1440', '1 day before'], ['custom', 'Pick a time…']];
const REMIND_D = [['none', 'No reminder'], ['at', 'Morning of'], ['1440', 'Morning before'], ['custom', 'Pick a time…']];
const hasOpt = (list, k) => list.some(o => o[0] === k);
const tkPrefs = () => ({ ...TK_DEF, ...(TK.prefs || {}) });
async function tkLoadPrefs() { if (TK.prefs) return; const r = await db.select('task_prefs').catch(() => []); TK.prefs = r[0]?.prefs || {}; }
async function tkSavePrefs(patch) { TK.prefs = { ...(TK.prefs || {}), ...patch }; await db.upsert('task_prefs', { user_id: S.me.id, prefs: TK.prefs, updated_at: new Date().toISOString() }, 'user_id'); }
const mnl = (d, t) => new Date(`${d}T${(t || '00:00').slice(0, 5)}:00+08:00`);
const mnlParts = dt => { const x = new Date(new Date(dt).getTime() + 8 * 3600e3).toISOString(); return [x.slice(0, 10), x.slice(11, 16)]; };
// When the reminder goes off
function remindAt(t, custom) {
  const r = t.remind || 'none';
  if (r === 'none') return null;
  if (r === 'custom') return custom ? new Date(custom + ':00+08:00').toISOString() : null;
  if (!t.due_date) return null;
  if (!t.due_time) return mnl(r === '1440' ? addDays(t.due_date, -1) : t.due_date, tkPrefs().morning).toISOString();
  return new Date(mnl(t.due_date, t.due_time).getTime() - (r === 'at' ? 0 : Number(r)) * 60000).toISOString();
}
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "Order eggs tomorrow 8am ! #Purchasing" → { title, due_date, due_time, priority, list_id }
function tkParse(text, lists) {
  let s = ' ' + text + ' ', due_date = null, due_time = null, priority = 0, list_id = null;
  const t0 = today(), dowToday = new Date(t0 + 'T00:00:00Z').getUTCDay();
  const cut = re => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };
  if (cut(/\s!+(?=\s)/)) priority = 1;
  const lm = s.match(/\s#([^\s#]+)/);
  if (lm) { const key = lm[1].toLowerCase(), l = lists.find(x => x.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').startsWith(key.replace(/[^\p{L}\p{N}]/gu, ''))); if (l) { list_id = l.id; s = s.replace(lm[0], ' '); } }
  if (cut(/\s(today|ngayon)(?=\s)/i)) due_date = t0;
  else if (cut(/\s(tonight|mamaya)(?=\s)/i)) { due_date = t0; due_time = '19:00'; }
  else if (cut(/\s(tomorrow|tmrw|tom|bukas)(?=\s)/i)) due_date = addDays(t0, 1);
  else { let m = cut(/\s(?:on\s)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday)?(?=\s)/i);
    if (m) { const d = DOW.indexOf(m[1].slice(0, 3).toLowerCase()); due_date = addDays(t0, ((d - dowToday) + 7) % 7); }
    else if ((m = cut(/\s(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s(\d{1,2})(?=\s)/i))) {
      const mo = MON.indexOf(m[1].slice(0, 3).toLowerCase()), y = Number(t0.slice(0, 4)); let d = `${y}-${String(mo + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
      if (d < t0) d = `${y + 1}${d.slice(4)}`; due_date = d; }
    else if ((m = cut(/\s(\d{1,2})\/(\d{1,2})(?=\s)/))) { const y = Number(t0.slice(0, 4)); let d = `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`; if (d < t0) d = `${y + 1}${d.slice(4)}`; due_date = d; } }
  let m = cut(/\s(?:at\s|@)?(\d{1,2})(?::(\d{2}))?\s?(am|pm|a|p)(?=\s)/i);
  if (m) { let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12; due_time = `${String(h).padStart(2, '0')}:${m[2] || '00'}`; }
  else if ((m = cut(/\s(?:at\s|@)(\d{1,2}):(\d{2})(?=\s)/i)) || (m = cut(/\s(\d{1,2}):(\d{2})(?=\s)/))) due_time = `${String(m[1]).padStart(2, '0')}:${m[2]}`;
  else if (cut(/\s(noon|tanghali)(?=\s)/i)) due_time = '12:00';
  if (due_time && !due_date) due_date = due_time > new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16) ? t0 : addDays(t0, 1);
  return { title: s.replace(/\s+/g, ' ').trim(), due_date, due_time, priority, list_id };
}
const tkWhen = t => {
  if (!t.due_date) return '';
  const t0 = today(), d = t.due_date, tm = t.due_time ? ' ' + fmtClock(t.due_time) : '';
  const day = d === t0 ? 'Today' : d === addDays(t0, 1) ? 'Tomorrow' : d === addDays(t0, -1) ? 'Yesterday'
    : new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return day + tm;
};
const tkLate = t => !t.done_at && t.due_date && (t.due_date < today() || (t.due_date === today() && t.due_time && mnl(t.due_date, t.due_time) < new Date()));
function tkRow(t, lists, opts = {}) {
  const l = lists.find(x => x.id === t.list_id), rem = t.remind_at && !t.done_at ? mnlParts(t.remind_at) : null;
  const chips = [t.due_date ? `<span class="tkc ${tkLate(t) ? 'late' : t.due_date === today() ? 'today' : ''}">${IC.cal(12)} ${esc(tkWhen(t))}${tkLate(t) ? ' · late' : ''}</span>` : '',
    rem ? `<span class="tkc">${IC.bell(12)} ${esc(rem[0] === today() ? fmtClock(rem[1]) : tkWhen({ due_date: rem[0], due_time: rem[1] }))}</span>` : '',
    t.repeat !== 'none' ? `<span class="tkc">${IC.repeat(12)} ${esc(REPEAT[t.repeat].replace('Every ', '').replace(' (Mon–Fri)', ''))}</span>` : '',
    l && !opts.hideList ? `<span class="tkc" style="--lc:${esc(l.color || '#c9a44c')}"><i class="tkdot"></i>${esc(l.name)}</span>` : '',
    t.notes ? `<span class="tkc">${IC.note(12)} note</span>` : '', t.from_poke ? `<span class="tkc">${IC.msg(12)} from a poke</span>` : ''].filter(Boolean).join('');
  return `<div class="tk${t.done_at ? ' done' : ''}${t.priority ? ' imp' : ''}" style="--lc:${esc(l?.color || 'transparent')}">
    <button class="tk-chk" data-act="${t.done_at ? 'tkUndone' : 'tkDone'}" data-id="${t.id}" aria-label="${t.done_at ? 'Mark not done' : 'Mark done'}">${t.done_at ? '✓' : ''}</button>
    <button class="tk-main" data-act="tkEdit" data-id="${t.id}"><span class="tk-t">${t.priority ? '<b class="tk-imp">!</b> ' : ''}${esc(t.title)}</span>${chips ? `<span class="tk-m">${chips}</span>` : ''}</button></div>`;
}
function tkForm(t, lists) {
  const p = tkPrefs(), isNew = !t.id, rem = t.remind || (isNew ? (t.due_time ? p.defRemind : t.due_date ? (p.defRemind === 'none' ? 'none' : 'at') : 'none') : 'none');
  const custom = t.remind === 'custom' && t.remind_at ? mnlParts(t.remind_at).join('T') : '';
  const remOpts = (t.due_time ? REMIND_T : REMIND_D);
  return `<form class="card tk-form" data-form="tkSave" data-id="${t.id || ''}" data-poke="${esc(t.from_poke || '')}">
    <div class="row"><h2>${isNew ? 'New task' : 'Edit task'}</h2><span class="sp"></span><button type="button" class="lnk" data-act="tkClose">Close</button></div>
    <label>Task<input name="title" maxlength="200" required value="${esc(t.title || '')}" placeholder="What needs doing?" autocomplete="off"></label>
    <label>Notes<textarea name="notes" maxlength="1000" rows="2" placeholder="Optional">${esc(t.notes || '')}</textarea></label>
    <div class="tk-grid">
      <label>Date<input type="date" name="due_date" value="${t.due_date || ''}" data-tkre></label>
      <label>Time<input type="time" name="due_time" value="${(t.due_time || '').slice(0, 5)}" data-tkre></label>
      <label>Reminder<select name="remind" data-tkrem>${remOpts.map(([k, v]) => opt(k, v, k === rem)).join('')}</select></label>
      <label class="tk-cust"${rem === 'custom' ? '' : ' hidden'}>Remind me at<input type="datetime-local" name="custom" value="${custom}"></label>
      <label>Repeat<select name="repeat">${Object.entries(REPEAT).map(([k, v]) => opt(k, v, k === (t.repeat || 'none'))).join('')}</select></label>
      <label>List<select name="list_id">${opt('', 'No list')}${lists.map(l => opt(l.id, l.name, l.id === (t.list_id ?? (isNew ? (TK.list || p.defaultList || '') : '')))).join('')}</select></label>
    </div>
    <label class="tk-impl"><input type="checkbox" name="priority" ${t.priority ? 'checked' : ''}> <span>Important</span></label>
    <div class="row end">${isNew ? '' : `<button type="button" class="lnk bad-t" data-act="tkDelete" data-id="${t.id}">Delete</button><span class="sp"></span>`}<button class="pri">${isNew ? 'Add task' : 'Save'}</button></div>
  </form>`;
}
// Date/time changes switch the reminder choices (a task with a time can remind "10 minutes before"; a date-only task reminds in the morning)
document.addEventListener('change', e => {
  const f = e.target.closest('form[data-form="tkSave"]'); if (!f) return;
  if (e.target.matches('[data-tkrem]')) f.querySelector('.tk-cust').hidden = e.target.value !== 'custom';
  if (e.target.matches('[data-tkre]')) {
    const sel = f.querySelector('[data-tkrem]'), cur = sel.value, src = f.due_time.value ? REMIND_T : REMIND_D, p = tkPrefs();
    let pick = hasOpt(src, cur) ? cur : (f.due_time.value ? p.defRemind : 'at');
    if (cur === 'none' && !f.dataset.touched) pick = f.due_date.value ? (f.due_time.value ? p.defRemind : (p.defRemind === 'none' ? 'none' : 'at')) : 'none';
    sel.innerHTML = src.map(([k, v]) => opt(k, v, k === pick)).join('');
    f.querySelector('.tk-cust').hidden = pick !== 'custom';
  }
  if (e.target.matches('[data-tkrem]')) f.dataset.touched = '1';
});

routes.tasks = async arg => {
  await tkLoadPrefs();
  const p = tkPrefs(), view = arg && ['today', 'upcoming', 'anytime', 'all', 'done'].includes(arg) ? arg : p.view;
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [lists, open, done] = await Promise.all([db.select('task_lists', { order: [['sort'], ['created_at']] }), db.select('tasks', { eq: { done_at: null }, order: [['due_date'], ['due_time'], ['created_at']] }),
    view === 'done' ? db.select('tasks', { gte: { done_at: since }, order: [['done_at', false]], limit: 100 }) : []]);
  TK.lists = lists;
  const t0 = today(), inList = t => !TK.list || t.list_id === TK.list;
  const byDue = (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || (a.due_time || '99').localeCompare(b.due_time || '99') || b.priority - a.priority;
  const sets = { today: open.filter(t => t.due_date && t.due_date <= t0), upcoming: open.filter(t => t.due_date > t0), anytime: open.filter(t => !t.due_date), all: open, done };
  const cnt = k => sets[k].filter(inList).length;
  const shown = sets[view].filter(inList).sort(view === 'done' ? () => 0 : byDue);
  // groups
  let body = '';
  if (view === 'today') {
    const late = shown.filter(tkLate), rest = shown.filter(t => !tkLate(t)).sort((a, b) => b.priority - a.priority || (a.due_time || '99').localeCompare(b.due_time || '99'));
    body = (late.length ? `<h3 class="tk-g late">Late</h3>${late.map(t => tkRow(t, lists)).join('')}` : '') + (rest.length ? `<h3 class="tk-g">Today</h3>${rest.map(t => tkRow(t, lists)).join('')}` : '');
  } else if (view === 'upcoming' || view === 'all') {
    const g = {}; for (const t of shown) (g[t.due_date ? (t.due_date < t0 ? 'late' : t.due_date) : 'none'] ||= []).push(t);
    body = Object.keys(g).sort((a, b) => (a === 'late' ? '0' : a === 'none' ? 'z' : a).localeCompare(b === 'late' ? '0' : b === 'none' ? 'z' : b))
      .map(k => `<h3 class="tk-g${k === 'late' ? ' late' : ''}">${k === 'late' ? 'Late' : k === 'none' ? 'Anytime' : esc(tkWhen({ due_date: k }))}</h3>${g[k].map(t => tkRow(t, lists)).join('')}`).join('');
  } else body = shown.map(t => tkRow(t, lists)).join('');
  const empty = { today: 'Nothing due today. Add one above, or check Upcoming.', upcoming: 'Nothing planned for the coming days.', anytime: 'No tasks without a date.', all: 'No open tasks. ', done: 'Nothing finished in the last 7 days yet.' }[view];
  const editT = TK.edit === 'new' ? { title: '', due_date: view === 'today' ? t0 : null } : TK.edit ? [...open, ...done].find(t => t.id === TK.edit) : null;
  const jd = TK.justDone;
  return `<div class="row"><h1>My tasks</h1><span class="sp"></span><button class="ghost tk-gear${TK.gear ? ' on' : ''}" data-act="tkGear" title="Customize">︎ Customize</button></div>
  <p class="mut small" style="margin-top:-4px">Only you can see your tasks.</p>
  ${TK.gear ? await tkSettings(lists) : ''}
  <form class="tk-quick" data-form="tkQuick" autocomplete="off"><input name="q" placeholder="Add a task… e.g. Order eggs tomorrow 8am !" maxlength="240" data-tkq><button class="pri" aria-label="Add">＋</button>
    <button type="button" class="ghost" data-act="tkNew" title="More details">⋯</button><div class="tk-prev" hidden></div></form>
  ${editT ? tkForm(editT, lists) : ''}
  ${jd ? `<div class="tk-undo">✓ Done: <b>${esc(jd.title)}</b>${jd.next ? ' · next one added' : ''}<button class="lnk" data-act="tkUndo">Undo</button></div>` : ''}
  <div class="seg tk-views">${[['today', 'Today'], ['upcoming', 'Upcoming'], ['anytime', 'Anytime'], ['all', 'All'], ['done', 'Done']].map(([k, l]) => `<a href="#/tasks/${k}" class="${view === k ? 'on' : ''}">${l}${k !== 'done' && cnt(k) ? ` <i>${cnt(k)}</i>` : ''}</a>`).join('')}</div>
  ${lists.length ? `<div class="tk-lists"><button class="${!TK.list ? 'on' : ''}" data-act="tkList" data-id="">All lists</button>${lists.map(l => `<button class="${TK.list === l.id ? 'on' : ''}" data-act="tkList" data-id="${l.id}" style="--lc:${esc(l.color || '#c9a44c')}"><i class="tkdot"></i>${esc(l.name)}</button>`).join('')}</div>` : ''}
  <div class="tk-list">${body || `<div class="tk-empty">${empty}</div>`}</div>
  <p class="small mut mt">Tip: type <b>today</b>, <b>tomorrow</b>, a day (<b>fri</b>), a date (<b>dec 5</b>), a time (<b>8am</b>, <b>3:30pm</b>), <b>!</b> for important${lists.length ? ' and <b>#' + esc(lists[0].name.split(' ')[0]) + '</b> for a list' : ''}.</p>`;
};
async function tkSettings(lists) {
  const p = tkPrefs();
  return `<section class="card tk-set"><h2>Customize my tasks</h2>
    <h3>My lists</h3><p class="small mut">Group your tasks your way — e.g. Purchasing, Prep, Personal.</p>
    <div class="tk-ls">${lists.map(l => `<form class="tk-l" data-form="tkListSave" data-id="${l.id}"><input name="name" value="${esc(l.name)}" maxlength="40" required><input type="color" name="color" value="${esc(l.color || '#c9a44c')}"><button class="ghost">Save</button><button type="button" class="lnk bad-t" data-act="tkListDel" data-id="${l.id}" title="Delete list">✕</button></form>`).join('')}
      <form class="tk-l" data-form="tkListSave" data-id=""><input name="name" maxlength="40" required placeholder="New list name"><input type="color" name="color" value="${TK_COLORS[lists.length % TK_COLORS.length]}"><button class="pri">Add list</button></form></div>
    <form data-form="tkPrefs" class="tk-pf">
      <label>Open on<select name="view">${[['today', 'Today'], ['upcoming', 'Upcoming'], ['all', 'All']].map(([k, l]) => opt(k, l, p.view === k)).join('')}</select></label>
      <label>My morning time <span class="small mut">(reminders for tasks with a date but no time)</span><input type="time" name="morning" value="${esc(p.morning)}"></label>
      <label>Default reminder for tasks with a time<select name="defRemind">${REMIND_T.filter(o => ['none', 'at', '10', '30', '60'].includes(o[0])).map(([k, v]) => opt(k, v, p.defRemind === k)).join('')}</select></label>
      <label>New tasks go to<select name="defaultList">${opt('', 'No list')}${lists.map(l => opt(l.id, l.name, p.defaultList === l.id)).join('')}</select></label>
      <label class="tk-impl"><input type="checkbox" name="home" ${p.home !== false ? 'checked' : ''}> <span>Show my tasks for today on the home screen</span></label>
      <div class="row end"><button class="pri">Save settings</button></div></form>
    ${await pushCard(null)}</section>`;
}
// Live preview of what quick add understood
document.addEventListener('input', e => {
  if (!e.target.matches('[data-tkq]')) return;
  const box = e.target.form.querySelector('.tk-prev'), v = e.target.value.trim(); if (!v) { box.hidden = true; return; }
  const r = tkParse(v, TK.lists || []), l = (TK.lists || []).find(x => x.id === r.list_id);
  const bits = [r.due_date && tkWhen(r), r.priority && 'Important', l && 'List: ' + l.name].filter(Boolean);
  box.hidden = !bits.length; box.innerHTML = bits.map(b => `<span class="tkc">${esc(b)}</span>`).join('') + (bits.length ? `<span class="small mut">“${esc(r.title)}”</span>` : '');
});
FORMS.tkQuick = async (f, form) => {
  if (!f.q) return;
  const p = tkPrefs(), r = tkParse(f.q, TK.lists || []); if (!r.title) return toast('Write the task first.', true);
  const t = { ...r, list_id: r.list_id || TK.list || p.defaultList || null, due_date: r.due_date || null, remind: r.due_time ? p.defRemind : r.due_date ? (p.defRemind === 'none' ? 'none' : 'at') : 'none' };
  if (t.list_id && !(TK.lists || []).some(l => l.id === t.list_id)) t.list_id = null;
  t.remind_at = remindAt(t);
  if (t.remind_at && new Date(t.remind_at) < new Date()) { t.remind_at = null; t.remind = 'none'; }
  await db.insert('tasks', t); form.reset(); toast('Added' + (t.due_date ? ' · ' + tkWhen(t) : '') + (t.remind_at ? ' · ' : ''));
  refresh(); setTimeout(() => $('[data-tkq]')?.focus(), 150);
};
FORMS.tkSave = async (f, form) => {
  const t = { title: f.title, notes: f.notes || null, due_date: f.due_date || null, due_time: f.due_date && f.due_time ? f.due_time : null, remind: f.remind || 'none',
    repeat: f.due_date ? f.repeat : 'none', list_id: f.list_id || null, priority: f.priority ? 1 : 0 };
  if (t.remind === 'custom' && !f.custom) return toast('Pick when to remind you.', true);
  if (!t.due_date && !['none', 'custom'].includes(t.remind)) t.remind = 'none';
  t.remind_at = remindAt(t, f.custom);
  if (t.remind_at && new Date(t.remind_at) < new Date(Date.now() - 60000) && t.remind !== 'none') toast('Note: that reminder time has already passed.');
  if (form.dataset.id) await db.update('tasks', t, { id: form.dataset.id });
  else await db.insert('tasks', { ...t, from_poke: form.dataset.poke || null });
  TK.edit = null; toast(form.dataset.id ? 'Saved' : 'Task added'); refresh();
};
FORMS.tkListSave = async (f, form) => {
  const row = { name: f.name, color: f.color || null };
  if (form.dataset.id) await db.update('task_lists', row, { id: form.dataset.id }); else await db.insert('task_lists', { ...row, sort: (TK.lists || []).length });
  toast('List saved'); refresh();
};
FORMS.tkPrefs = async f => { await tkSavePrefs({ view: f.view, morning: f.morning || '08:00', defRemind: f.defRemind, defaultList: f.defaultList || null, home: !!f.home }); toast('Settings saved'); TK.gear = false; refresh(); };
ACT.tkListDel = async el => { if (!confirm('Delete this list? Its tasks stay, without a list.')) return; await db.remove('task_lists', { id: el.dataset.id }); if (TK.list === el.dataset.id) TK.list = ''; refresh(); };
ACT.tkGear = async () => { TK.gear = !TK.gear; refresh(); };
ACT.tkList = async el => { TK.list = el.dataset.id; refresh(); };
ACT.tkNew = async () => { TK.edit = 'new'; await refresh(); $('.tk-form [name=title]')?.focus(); };
ACT.tkEdit = async el => { TK.edit = TK.edit === el.dataset.id ? null : el.dataset.id; await refresh(); if (TK.edit) $('.tk-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
ACT.tkClose = async () => { TK.edit = null; refresh(); };
ACT.tkDelete = async el => { if (!confirm('Delete this task?')) return; await db.remove('tasks', { id: el.dataset.id }); TK.edit = null; toast('Deleted'); refresh(); };
ACT.tkDone = async el => {
  el.closest('.tk')?.classList.add('done', 'pop');
  const [t] = await db.select('tasks', { eq: { id: el.dataset.id } });
  const next = await db.rpc('task_done', { p_id: el.dataset.id });
  TK.justDone = { id: el.dataset.id, title: t?.title || '', next }; if (TK.edit === el.dataset.id) TK.edit = null;
  setTimeout(() => { if (TK.justDone?.id === el.dataset.id) { TK.justDone = null; if (current.startsWith('tasks')) refresh(); } }, 8000);
  setTimeout(refresh, 350);
};
ACT.tkUndo = async () => { const j = TK.justDone; if (!j) return; await db.update('tasks', { done_at: null }, { id: j.id }); if (j.next) await db.remove('tasks', { id: j.next }).catch(() => {}); TK.justDone = null; toast('Undone'); refresh(); };
ACT.tkUndone = async el => { await db.update('tasks', { done_at: null }, { id: el.dataset.id }); toast('Back on your list'); refresh(); };
// A poke → my task (keeps its due time; reminder at that time)
ACT.pokeToTask = async el => {
  const d = JSON.parse(el.dataset.poke); await tkLoadPrefs();
  const t = { title: d.body.slice(0, 200), from_poke: d.id, due_date: null, due_time: null, remind: 'none' };
  if (d.due) { const [dd, tt] = mnlParts(d.due); t.due_date = dd; t.due_time = tt; t.remind = tkPrefs().defRemind === 'none' ? 'at' : tkPrefs().defRemind; }
  t.remind_at = remindAt(t);
  await db.insert('tasks', t); el.textContent = '✓ In My tasks'; el.disabled = true; toast('Added to My tasks' + (t.due_date ? ' · ' + tkWhen(t) : ''));
};
// Home screen: today's tasks
async function homeTasks() {
  try {
    await tkLoadPrefs(); if (tkPrefs().home === false) return '';
    const t0 = today(), [lists, rows] = await Promise.all([db.select('task_lists'), db.select('tasks', { eq: { done_at: null }, lte: { due_date: t0 }, order: [['due_date'], ['due_time']], limit: 30 })]);
    TK.lists = lists;
    const list = rows.sort((a, b) => tkLate(b) - tkLate(a) || b.priority - a.priority || (a.due_time || '99').localeCompare(b.due_time || '99'));
    return `<section class="hw-panel"><div class="hp-h"><span class="hp-ic hp-tk">${IC.check(18)}</span><h2>My tasks today</h2>${list.length ? `<span class="hp-n hp-dark">${list.length}</span>` : ''}<span class="sp"></span>
        <a class="hp-a" href="#/tasks">Open</a></div>
      <form class="hp-quick" data-form="tkQuick" autocomplete="off"><input name="q" placeholder="＋ Add a task… e.g. Count the rice 3pm" maxlength="240" data-tkq><div class="tk-prev" hidden></div></form>
      ${list.length ? `<div class="tk-list">${list.slice(0, 5).map(t => tkRow(t, lists)).join('')}</div>${list.length > 5 ? `<a class="hp-more" href="#/tasks/today">+ ${list.length - 5} more today →</a>` : ''}`
        : `<div class="hp-empty"><div><b>Nothing due today</b><small>Type above to add one — try “tomorrow 8am”.</small></div></div>`}</section>`;
  } catch (e) { return ''; }
}
// In-app reminder pop-ups while the app is open (the phone notification comes from the server)
const TK_SHOWN = new Set(JSON.parse(sessionStorage.getItem('rom-tk-shown') || '[]'));
async function tkReminderCheck() {
  const now = Date.now(), rows = await db.select('tasks', { cols: 'id,title,priority,remind_at', eq: { done_at: null }, lte: { remind_at: new Date(now).toISOString() }, gte: { remind_at: new Date(now - 15 * 60000).toISOString() } }).catch(() => []);
  for (const t of rows) {
    if (TK_SHOWN.has(t.id + t.remind_at)) continue; TK_SHOWN.add(t.id + t.remind_at);
    toast(`${t.priority ? 'Important reminder' : 'Reminder'}: ${t.title}`);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && !(await pushSub())) {
      const reg = await navigator.serviceWorker?.getRegistration(); reg?.showNotification(`Reminder: ${t.title}`, { body: 'From My tasks', tag: 'task-' + t.id, icon: './icons/icon-192.png', data: { url: './#/tasks' } });
    }
  }
  try { sessionStorage.setItem('rom-tk-shown', JSON.stringify([...TK_SHOWN].slice(-200))); } catch (e) {}
}

/* ================= EVENT ASSISTANT: pin the venue, drive time (Google Maps), send-off time ================= */
// Send-off = serve time − set-up buffer (30 min) − drive (Google Maps, with traffic for that time of day) ; loading starts before that.
const CFG = { at: 0, v: null };
async function appCfg(force) {
  if (!force && CFG.v && Date.now() - CFG.at < 5 * 60000) return CFG.v;
  const rows = await db.select('app_config').catch(() => []), m = Object.fromEntries(rows.map(r => [r.key, r.value]));
  let kitchens = []; try { kitchens = JSON.parse(m.kitchens || '[]') || []; } catch (e) {}
  if (!kitchens.length) { try { const o = JSON.parse(m.origin || 'null'); if (o?.lat != null) kitchens = [{ id: 'k1', name: 'Main kitchen', ...o }]; } catch (e) {} }
  CFG.v = { gmaps: m.gmaps_key || '', kitchens, setup: Number(m.setup_mins || 30), load: Number(m.load_mins || 15) }; CFG.at = Date.now(); return CFG.v;
}
const hav = (a, b) => { const R = 6371, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const rush = d => { const h = new Date(d.getTime() + 8 * 3600e3).getUTCHours(); return (h >= 7 && h < 9) || (h >= 16 && h < 19) || (h >= 11 && h < 13); };
// Rough drive when Google Maps isn't connected: straight line × 1.4 for roads, 20 km/h at rush hour, 28 km/h otherwise, +5 min
function roughDrive(origin, dest, around) { const km = hav(origin, dest) * 1.4; return { mins: Math.ceil((km / (rush(around) ? 20 : 28) * 60 + 5) / 5) * 5, km: Math.round(km * 10) / 10, source: 'rough' }; }
// Which kitchen the food leaves from: the event's choice, else the first kitchen
const kitchenOf = (e, cfg) => (cfg.kitchens || []).find(k => k.id === e.kitchen) || (cfg.kitchens || []).filter(k => k.lat != null)[0] || null;
const goesOut = e => e.kind === 'buffet' || (e.fulfil || e.sheet?.fulfil) === 'Delivery';
// The plan for one event: { out, serve, leave, load, arrive, mins, km, source } (times as Date)
// Set-up time at the venue: buffets only. Trays and packs are handed over on arrival.
const setupOf = (e, cfg) => e.kind && e.kind !== 'buffet' ? 0 : cfg.setup;
function sendOff(e, travel, cfg) {
  if (!e.serve_time) return null;
  const serve = mnl(e.event_date, e.serve_time);
  if (!goesOut(e)) return { out: false, serve, ready: new Date(serve.getTime() - 15 * 60000) };
  const pinned = e.venue_lat != null && e.venue_lng != null;
  let t = travel && travel.mins != null ? { mins: travel.mins, km: travel.km, source: travel.source || 'google', at: travel.computed_at } : null;
  const K = kitchenOf(e, cfg);
  // A pin over 150 km from the kitchen is almost always a wrong pin (e.g. the search landed on "Philippines"): don't work out times from it
  const farKm = pinned && K?.lat != null ? hav(K, { lat: e.venue_lat, lng: e.venue_lng }) : 0;
  if (farKm > 150) return { out: true, serve, pinned, kitchen: K, badPin: Math.round(farKm), arrive: new Date(serve.getTime() - setupOf(e, cfg) * 60000) };
  if (!t && pinned && K?.lat != null) t = roughDrive(K, { lat: e.venue_lat, lng: e.venue_lng }, new Date(serve.getTime() - 90 * 60000));
  if (!t) return { out: true, serve, pinned, kitchen: K, arrive: new Date(serve.getTime() - setupOf(e, cfg) * 60000) };
  const arrive = new Date(serve.getTime() - setupOf(e, cfg) * 60000), leave = new Date(arrive.getTime() - t.mins * 60000);
  return { out: true, serve, pinned, kitchen: K, arrive, leave, load: new Date(leave.getTime() - cfg.load * 60000), ...t };
}
const clk = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });
const dayWord = (d, ref) => { const a = mnlParts(d)[0]; return a === ref ? '' : a === addDays(ref, -1) ? ' (day before)' : ' (' + new Date(a + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ')'; };
const gmapsLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
const gmapsDir = (o, d) => `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lng}&destination=${d.lat},${d.lng}&travelmode=driving`;

async function evAssist(ev, client, ctx) {
  const cfg = await appCfg(), [tr] = await db.select('event_travel', { eq: { event_id: ev.id } }).catch(() => []);
  const s = ev.sheet || {}, plan = sendOff(ev, tr, cfg), canPin = can('catering', 'event_specialist', 'coordinator', 'manager', 'finance');
  const pinned = ev.venue_lat != null && ev.venue_lng != null, out = goesOut(ev), K = kitchenOf(ev, cfg), kits = (cfg.kitchens || []).filter(k => k.lat != null);
  // what's still missing, in the order it matters
  const checks = [
    ['Serving time set', !!ev.serve_time],
    ...(out ? [['Address / venue written', !!(ev.venue || '').trim()], ['Location pinned on the map', pinned && !(K?.lat != null && hav(K, { lat: ev.venue_lat, lng: ev.venue_lng }) > 150)]] : []),
    ...(ev.kind === 'buffet' ? [['Number of guests', !!ev.pax]] : []),
    ['Menu has dishes', ctx.menu.length > 0],
    ...(ctx.menu.length ? [['Purchase request made', ctx.prs.length > 0]] : []),
    ['Client contact number', !!(s.mobile || client?.phone)],
    ['Status is Confirmed or later', ['confirmed', 'in_prep', 'done'].includes(ev.status)],
  ];
  const nOk = checks.filter(c => c[1]).length;
  const tips = [];
  if (plan?.leave) {
    if (rush(plan.leave) && plan.source !== 'google') tips.push('The send-off falls in busy traffic hours. Leave 10–15 minutes earlier to be safe.');
    const h = new Date(plan.leave.getTime() + 8 * 3600e3).getUTCHours(); if (h < 6) tips.push('Very early send-off: check that the kitchen and driver are in on time.');
    if (plan.km > 25) tips.push(`It's a long drive (${plan.km} km). Pack food hot-held and bring extra fuel for chafing dishes.`);
    if (plan.source === 'google' && plan.at && (Date.now() - new Date(plan.at)) > 6 * 3600e3) tips.push('The drive time is from ' + ago(plan.at) + '. Recalculate on the day for live traffic.');
  }
  if (out && pinned && !K) tips.push(isAdmin() ? 'Pin the kitchen location on the People page so the app can work out the drive.' : 'The owner still needs to pin the kitchen location.');
  if (ev.kind === 'buffet' && ev.pax >= 150) tips.push(`${ev.pax} guests: plan for two buffet lines and an extra server.`);
  const row = (label, d, strong, note) => `<div class="as-t${strong ? ' key' : ''}"><span>${label}</span><b>${d ? esc(clk(d)) + esc(dayWord(d, ev.event_date)) : '—'}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  let body = '';
  if (!plan) body = `<p class="as-warn">Add the serving time (Event details) and the assistant will work out the send-off.</p>`;
  else if (!plan.out) body = `<div class="as-line">${row('Ready for pick-up by', plan.ready, true, '15 minutes before the pick-up time')}${row('Client picks up', plan.serve)}</div>`;
  else {
    // Google Maps (traffic) when it has worked it out; the app's own estimate shown next to it to compare
    const est = plan.source === 'google' && K?.lat != null && pinned ? roughDrive(K, { lat: ev.venue_lat, lng: ev.venue_lng }, plan.leave || plan.serve) : null;
    const gErr = tr?.google_error && !(plan.source === 'google' && new Date(tr.computed_at) >= new Date(tr.tried_at || 0)) ? tr.google_error : '';
    const src = plan.mins == null ? '' : plan.source === 'google'
      ? `Google Maps, with expected traffic · updated ${ago(plan.at)}${est ? ` · app estimate ${est.mins} min` : ''}`
      : gErr ? `App estimate (straight-line distance). Google Maps couldn't work it out: ${gErr}` : cfg.gmaps ? 'App estimate (straight-line distance). Google Maps will update this by itself.' : 'App estimate (straight-line distance). Connect Google Maps for traffic.';
    body = `<div class="as-drive">${plan.badPin
        ? `<div><b class="bad-t">The pin looks wrong</b><small>It is ${plan.badPin} km from the kitchen${ev.venue_place ? `, placed on "${esc(ev.venue_place)}"` : ''}, not at the venue. Tap Change pin and pick the exact place, so the send-off times can be worked out.</small></div>`
        : pinned
        ? `<div><b>${plan.mins != null ? `${plan.mins} min drive` : 'Drive time not worked out yet'}</b>${plan.km != null ? ` <span class="mut">· ${plan.km} km</span>` : ''}<small>${esc(src)}</small></div>
           <div class="as-btns">${K ? `<a class="btn" target="_blank" rel="noopener" href="${gmapsDir(K, { lat: ev.venue_lat, lng: ev.venue_lng })}">Directions</a>` : ''}${cfg.gmaps ? `<button class="ghost" data-act="evRoute" data-id="${ev.id}">Recalculate</button>` : ''}</div>`
        : `<div><b>Pin the location</b><small>So the app can work out the drive and the send-off time.</small></div>`}</div>
      ${kits.length > 1 ? `<div class="as-kit">Leaving from ${canPin ? `<select data-evkitchen="${ev.id}">${kits.map(k => opt(k.id, k.name || 'Kitchen', k.id === K?.id)).join('')}</select>` : `<b>${esc(K?.name || '')}</b>`}</div>` : ''}
      <div class="as-place">${IC.pin(14)} ${pinned ? `<a target="_blank" rel="noopener" href="${gmapsLink(ev.venue_lat, ev.venue_lng)}">${esc(ev.venue || ev.venue_place || 'Pinned location')}</a>${ev.venue && ev.venue_place && ev.venue_place !== ev.venue ? ` <span class="small mut">· pinned at ${esc(ev.venue_place)}</span>` : ''}` : `<span class="mut">${esc(ev.venue || 'No address yet')}</span>`}
        ${canPin ? `<button class="lnk" data-act="evPin" data-id="${ev.id}">${pinned ? 'Change pin' : 'Pin on the map'}</button>` : ''}</div>
      ${plan.leave ? `<div class="as-line">${row(ev.kind === 'buffet' ? 'Pack & load by' : 'Plate, repack & load by', plan.load, false, `${cfg.load} min to ${ev.kind === 'buffet' ? 'load the van' : 'plate or repack and load'}`)}${row('Jump-off by', plan.leave, true, `leave the kitchen · ${plan.mins} min drive${plan.source === 'google' ? ' (Google Maps)' : ' (app estimate)'}`)}${setupOf(ev, cfg) ? row('Arrive by', plan.arrive, false, `${cfg.setup} min to set up`) : ''}${row(ev.kind === 'buffet' ? 'Serve at' : 'Hand over at', plan.serve)}</div>
        <div class="as-btns mt"><button class="ghost" data-act="evSendTask" data-id="${ev.id}" data-at="${plan.leave.toISOString()}" data-name="${esc(evClient(ev, client))}">Add send-off to my tasks</button><button class="ghost" data-act="evSendPoke" data-at="${plan.leave.toISOString()}" data-load="${plan.load.toISOString()}" data-name="${esc(evClient(ev, client))}" data-venue="${esc(ev.venue || '')}">Poke the team</button></div>`
        : `<div class="as-line">${setupOf(ev, cfg) ? row('Arrive by', plan.arrive, true, `${cfg.setup} min before serving, to set up`) : ''}${row(ev.kind === 'buffet' ? 'Serve at' : 'Hand over at', plan.serve)}</div>`}`;
  }
  // refresh the drive by itself: none yet, older than 6 hours, or within 2 hours of the send-off (live traffic)
  if (out && pinned && !plan?.badPin && cfg.gmaps && K && ev.serve_time && !['done', 'closed', 'cancelled'].includes(ev.status)) {
    const age = tr ? Date.now() - new Date(tr.computed_at) : Infinity, toLeave = plan?.leave ? plan.leave - Date.now() : Infinity;
    const due = age > 6 * 3600e3 || (toLeave < 2 * 3600e3 && toLeave > -3600e3 && age > 10 * 60000);
    if (due && plan.serve > Date.now() - 3 * 3600e3 && !EV_AUTO[ev.id]) { EV_AUTO[ev.id] = 1; setTimeout(() => evRoute(ev.id, true), 300); }
  }
  return `<section class="card as" id="assist"><div class="as-h"><span class="as-ic">${SV('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>', 18)}</span>
      <h2>Event assistant</h2><span class="sp"></span><span class="as-score${nOk === checks.length ? ' ok' : ''}">${nOk}/${checks.length} ready</span></div>
    ${ctx.run ? runLine(ctx.run.run_status, ctx.run.left_at, ctx.run.arrived_at, ctx.run.done_at, plan) + (ctx.run.driver_name ? `<p class="small mut">Driver: ${esc(ctx.run.driver_name)} · <a href="#/c/runs/${ev.event_date}">Runs</a></p>` : `<p class="small mut">No driver yet · <a href="#/c/runs/${ev.event_date}">assign on Runs</a></p>`) : ''}
    ${body}
    ${checks.some(c => !c[1]) ? `<div class="as-todo"><b>Still to do</b>${checks.filter(c => !c[1]).map(c => `<span>${esc(c[0])}</span>`).join('')}</div>` : ''}
    ${tips.length ? `<ul class="as-tips">${tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</section>`;
}
const EV_AUTO = {};
document.addEventListener('change', async e => {
  const sel = e.target.closest('[data-evkitchen]'); if (!sel) return;
  try { await db.rpc('event_set_kitchen', { p_event: sel.dataset.evkitchen, p_kitchen: sel.value }); delete EV_AUTO[sel.dataset.evkitchen]; toast('Kitchen changed — drive worked out again'); refresh(); }
  catch (err) { toast(err.message, true); }
});
async function evRoute(id, quiet) {
  const r = await db.edge(PUSH_FN, { event: 'route', event_id: id });
  if (r?.ok) { if (!quiet) toast(`Drive: ${r.mins} min (${r.km} km)`); if (current.startsWith('c/event')) refresh(); }
  else if (!quiet) toast(r?.error || 'Could not reach Google Maps', true);
}
ACT.evRoute = async el => { el.textContent = 'Working…'; await evRoute(el.dataset.id); };
ACT.evPin = async el => {
  const [ev] = await db.select('events', { eq: { id: el.dataset.id } });
  openPin({ title: 'Pin the location', lat: ev.venue_lat, lng: ev.venue_lng, query: ev.venue || '', onSave: async (lat, lng, place) => {
    await db.rpc('event_set_pin', { p_event: ev.id, p_lat: lat, p_lng: lng, p_place: place || ev.venue || null });
    toast('Location pinned'); delete EV_AUTO[ev.id]; refresh();
  } });
};
ACT.evSendTask = async el => {
  await tkLoadPrefs(); const [d, t] = mnlParts(el.dataset.at);
  const row = { title: `Send off food: ${el.dataset.name}`.slice(0, 200), due_date: d, due_time: t, remind: '30', priority: 1 };
  row.remind_at = remindAt(row); await db.insert('tasks', row); toast('Added to My tasks, with a reminder 30 min before');
};
ACT.evSendPoke = async el => {
  const leave = clk(new Date(el.dataset.at)), load = clk(new Date(el.dataset.load));
  sessionStorage.setItem('pokeDraft', `Send-off for ${el.dataset.name}${el.dataset.venue ? ' (' + el.dataset.venue + ')' : ''}: food packed and loaded by ${load}, leave the kitchen by ${leave}.`.slice(0, 500));
  go('#/pokes/new');
};

// ---- Map pin picker: Google Maps when connected; otherwise paste a link / coordinates or use this phone's location
let GM_LOAD = null;
function loadGmaps(key) {
  if (window.google?.maps) return Promise.resolve();
  return GM_LOAD ||= new Promise((ok, bad) => { window.__gmOk = ok; const sc = document.createElement('script');
    sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&libraries=places&callback=__gmOk&region=PH&language=en`;
    sc.async = true; sc.onerror = () => { GM_LOAD = null; bad(new Error('Google Maps did not load')); }; document.head.appendChild(sc); });
}
function parseLatLng(t) {
  t = String(t || '');
  const m = t.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i) || t.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (!m) return null; const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
async function openPin({ title, lat, lng, query, onSave }) {
  const cfg = await appCfg(), DAVAO = { lat: 7.0731, lng: 125.6128 };
  let cur = lat != null ? { lat, lng } : null, place = '';
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<div class="card pin-card"><div class="row"><h2>${esc(title)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    ${cfg.gmaps ? `<div class="pin-search"><input placeholder="Search a place, building or barangay" value="${esc(query || '')}" autocomplete="off"><button type="button" class="pri" data-pin-find>Find</button><div class="pin-sug" hidden></div></div>
      <div class="pin-map"></div><p class="small mut">Tap the map or drag the pin to the exact gate or entrance.</p>`
      : `<p class="small">Google Maps isn't connected yet, so pin it this way:</p>`}
    <label class="small">${cfg.gmaps ? 'Or paste' : 'Paste'} a Google Maps link or coordinates<input data-pin-paste placeholder="e.g. 7.0731, 125.6128"></label>
    <p class="small mut">In Google Maps, long-press the spot: the coordinates appear at the top. Copy and paste them here. Short links (maps.app.goo.gl) can't be read; open them first and copy the coordinates.</p>
    <div class="pin-now"><span data-pin-show>${cur ? `${cur.lat.toFixed(5)}, ${cur.lng.toFixed(5)}` : 'No pin yet'}</span>${cur ? ` · <a target="_blank" rel="noopener" href="${gmapsLink(cur.lat, cur.lng)}">check on Google Maps</a>` : ''}</div>
    <div class="row end mt"><button type="button" class="ghost" data-pin-here>Use this phone's location</button>${lat != null ? '<button type="button" class="lnk bad-t" data-pin-clear>Remove pin</button>' : ''}<span class="sp"></span><button type="button" class="pri" data-pin-save>Save pin</button></div></div>`;
  document.body.appendChild(box);
  const show = () => { const s = box.querySelector('[data-pin-show]'); s.parentElement.innerHTML = `<span data-pin-show>${cur ? `${cur.lat.toFixed(5)}, ${cur.lng.toFixed(5)}` : 'No pin yet'}</span>${cur ? ` · <a target="_blank" rel="noopener" href="${gmapsLink(cur.lat, cur.lng)}">check on Google Maps</a>` : ''}${place ? `<br><small>${esc(place)}</small>` : ''}`; };
  let map, marker, geo;
  const setPin = (p, pan, reverse = true) => { cur = { lat: +p.lat, lng: +p.lng }; show();
    if (map) { marker.setPosition(cur); if (pan) { map.panTo(cur); map.setZoom(Math.max(map.getZoom(), 16)); } }
    if (geo && reverse) geo.geocode({ location: cur }, (r, st) => { if (st === 'OK' && r[0]) { place = r[0].formatted_address; show(); } }); };
  if (cfg.gmaps) {
    try {
      await loadGmaps(cfg.gmaps);
      map = new google.maps.Map(box.querySelector('.pin-map'), { center: cur || cfg.kitchens?.[0] || DAVAO, zoom: cur ? 16 : 13, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false });
      marker = new google.maps.Marker({ map, position: cur || cfg.kitchens?.[0] || DAVAO, draggable: true, visible: !!cur }); geo = new google.maps.Geocoder();
      map.addListener('click', e => { marker.setVisible(true); setPin({ lat: e.latLng.lat(), lng: e.latLng.lng() }); });
      marker.addListener('dragend', e => setPin({ lat: e.latLng.lat(), lng: e.latLng.lng() }));
      // Address search: Philippines only, Davao first. Suggestions as you type (Google Places), else a plain search
      const inp = box.querySelector('.pin-search input'), sugBox = box.querySelector('.pin-sug'), center = cfg.kitchens?.[0]?.lat != null ? { lat: +cfg.kitchens[0].lat, lng: +cfg.kitchens[0].lng } : DAVAO;
      let PL = null, token = null, sugs = [], tmr = null, seq = 0;
      try { PL = await google.maps.importLibrary('places'); token = new PL.AutocompleteSessionToken(); } catch (e) { PL = null; }
      const hideSug = () => { sugBox.hidden = true; sugBox.innerHTML = ''; sugs = []; };
      const pickSug = async i => { const s = sugs[i]; if (!s) return; hideSug();
        try { const pl = s.placePrediction.toPlace(); await pl.fetchFields({ fields: ['location', 'formattedAddress', 'displayName'] });
          token = new PL.AutocompleteSessionToken(); inp.value = pl.displayName || inp.value; marker.setVisible(true);
          place = [pl.displayName, pl.formattedAddress].filter(Boolean).join(', '); setPin({ lat: pl.location.lat(), lng: pl.location.lng() }, true, false); }
        catch (err) { toast('Could not open that place. Tap the map instead.', true); } };
      const suggest = () => { const q = inp.value.trim(); if (!PL || q.length < 3) return hideSug(); const my = ++seq;
        PL.AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: q, sessionToken: token, includedRegionCodes: ['ph'], locationBias: { center, radius: 30000 }, origin: center })
          .then(({ suggestions }) => { if (my !== seq) return; sugs = (suggestions || []).filter(x => x.placePrediction).slice(0, 6);
            if (!sugs.length) return hideSug();
            sugBox.innerHTML = sugs.map((x, i) => { const pp = x.placePrediction, km = pp.distanceMeters ? ` · ${(pp.distanceMeters / 1000).toFixed(pp.distanceMeters < 10000 ? 1 : 0)} km` : '';
              return `<button type="button" data-sug="${i}"><b>${esc(pp.mainText?.text || pp.text?.text || '')}</b><small>${esc(pp.secondaryText?.text || '')}${km}</small></button>`; }).join(''); sugBox.hidden = false; })
          .catch(() => { PL = null; hideSug(); }); };
      const find = () => { if (sugs.length) return pickSug(0); const q = inp.value.trim(); if (!q) return;
        geo.geocode({ address: q, componentRestrictions: { country: 'PH' }, bounds: new google.maps.LatLngBounds({ lat: 6.9, lng: 125.3 }, { lat: 7.4, lng: 125.8 }) }, (r, st) => {
          if (st !== 'OK' || !r[0] || (r[0].types || []).some(t => ['country', 'administrative_area_level_1', 'administrative_area_level_2'].includes(t)))
            return toast('Not found exactly. Try a nearby landmark or street, add "Davao", or tap the map.', true);
          marker.setVisible(true); place = r[0].formatted_address; setPin({ lat: r[0].geometry.location.lat(), lng: r[0].geometry.location.lng() }, true, false); }); };
      box.querySelector('[data-pin-find]').onclick = find;
      inp.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(suggest, 250); });
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } if (e.key === 'Escape') hideSug(); });
      sugBox.addEventListener('click', e => { const b = e.target.closest('[data-sug]'); if (b) pickSug(+b.dataset.sug); });
    } catch (err) { box.querySelector('.pin-map').innerHTML = `<p class="small bad-t" style="padding:12px">${esc(err.message)}. Check the Google Maps key on the People page.</p>`; }
  }
  box.querySelector('[data-pin-paste]').addEventListener('input', e => { const p = parseLatLng(e.target.value); if (p) { marker?.setVisible(true); setPin(p, true); } });
  box.querySelector('[data-pin-here]').onclick = () => { if (!navigator.geolocation) return toast("This phone can't share its location", true);
    navigator.geolocation.getCurrentPosition(p => { marker?.setVisible(true); setPin({ lat: p.coords.latitude, lng: p.coords.longitude }, true); }, () => toast('Location not allowed', true), { enableHighAccuracy: true, timeout: 10000 }); };
  box.querySelector('[data-pin-clear]')?.addEventListener('click', async () => { if (!confirm('Remove this pin?')) return; box.remove(); await onSave(null, null, null); });
  box.querySelector('[data-pin-save]').onclick = async () => { if (!cur) return toast('Put a pin first.', true);
    const K0 = (cfg.kitchens || []).find(k => k.lat != null), far = K0 ? hav(K0, cur) : 0;
    if (far > 150 && !confirm(`This pin is ${Math.round(far)} km from the kitchen. Is that really the venue?`)) return;
    try { await onSave(cur.lat, cur.lng, place); box.remove(); } catch (err) { toast(err.message, true); } };
  box.addEventListener('click', e => { if (e.target.dataset.close !== undefined || e.target === box) box.remove(); });
}

// ---- Owner: delivery planning settings (People page)
function deliveryCfgHtml(cfg) {
  return `<section class="card mt" id="delivery-cfg"><h2>Delivery planning</h2>
    <p class="small mut">Used by the Event assistant to work out send-off times: serving time − set-up buffer − drive time − loading.</p>
    <h3 class="kt-h">Kitchens <span class="small mut">(where the food leaves from; the first one is the default)</span></h3>
    <div class="kt-list">${(cfg.kitchens || []).map((k, i) => `<div class="kt"><input value="${esc(k.name || '')}" data-ktname="${i}" maxlength="40" placeholder="Kitchen name">
      <span class="kt-pl">${IC.pin(14)} ${k.lat != null ? `<a target="_blank" rel="noopener" href="${gmapsLink(k.lat, k.lng)}">${esc(k.place || `${(+k.lat).toFixed(5)}, ${(+k.lng).toFixed(5)}`)}</a>` : '<span class="bad-t">not pinned</span>'}</span>
      <button class="lnk" data-act="ktPin" data-i="${i}">${k.lat != null ? 'Change pin' : 'Pin it'}</button>${(cfg.kitchens || []).length > 1 ? `<button class="lnk bad-t" data-act="ktDel" data-i="${i}">Remove</button>` : ''}</div>`).join('') || '<p class="bad-t small">No kitchen yet.</p>'}
      <button class="ghost" data-act="ktAdd">Add a kitchen</button></div>
    <form data-form="cfgDelivery" class="tk-pf">
      <label>Set-up buffer at the venue, buffets only (minutes)<input type="number" name="setup" min="0" max="240" value="${cfg.setup}"></label>
      <label>Loading time before leaving (minutes)<input type="number" name="load" min="0" max="240" value="${cfg.load}"></label>
      <label style="grid-column:1/-1">Google Maps key for the map <span class="small mut">(browser key, locked to romualdos.ph)</span><input name="gmaps" value="${esc(cfg.gmaps)}" placeholder="AIza…" autocomplete="off"></label>
      <div class="row end"><button class="pri">Save</button></div></form>
    <details class="small mt"><summary><b>How to connect Google Maps</b></summary><ol>
      <li>Go to <b>console.cloud.google.com</b>, make a project (e.g. "Romualdos app") and add a billing account.</li>
      <li>APIs &amp; Services → Library: enable <b>Maps JavaScript API</b>, <b>Geocoding API</b>, <b>Places API (New)</b> (for address suggestions) and <b>Routes API</b>.</li>
      <li>Credentials → Create API key → <b>Browser key</b>: restrict it to websites <code>https://romualdos.ph/*</code> and to the Maps JavaScript, Geocoding and Places (New) APIs. Paste it above.</li>
      <li>Create a second key → <b>Server key</b>: restrict it to the Routes API only. In Supabase → Edge Functions → Secrets, add it as <code>GOOGLE_MAPS_KEY</code>.</li>
      <li>Paste the latest <b>poke-push</b> code from GitHub into the Edge Function and deploy it.</li></ol>
      <p>Without Google Maps the assistant still works with rough estimates from the pinned locations.</p></details></section>`;
}
FORMS.cfgDelivery = async f => {
  await db.rpc('admin_set_config', { p_key: 'setup_mins', p_value: String(Math.max(0, Number(f.setup) || 30)) });
  await db.rpc('admin_set_config', { p_key: 'load_mins', p_value: String(Math.max(0, Number(f.load) || 15)) });
  await db.rpc('admin_set_config', { p_key: 'gmaps_key', p_value: (f.gmaps || '').trim() });
  await appCfg(true); toast('Saved'); refresh();
};
const saveKitchens = async list => { await db.rpc('admin_set_config', { p_key: 'kitchens', p_value: JSON.stringify(list) }); await appCfg(true); };
ACT.ktAdd = async () => { const cfg = await appCfg(true), n = (cfg.kitchens || []).length + 1;
  openPin({ title: `Pin kitchen ${n}`, query: '', onSave: async (lat, lng, place) => { if (lat == null) return;
    await saveKitchens([...(cfg.kitchens || []), { id: 'k' + Date.now().toString(36), name: n === 1 ? 'Main kitchen' : `Kitchen ${n}`, lat, lng, place: place || '' }]); toast('Kitchen added'); refresh(); } }); };
ACT.ktPin = async el => { const cfg = await appCfg(true), list = [...cfg.kitchens], k = list[+el.dataset.i];
  openPin({ title: `Pin ${k.name || 'the kitchen'}`, lat: k.lat, lng: k.lng, onSave: async (lat, lng, place) => { if (lat == null) return toast('A kitchen needs a pin — use Remove instead.', true);
    list[+el.dataset.i] = { ...k, lat, lng, place: place || k.place || '' }; await saveKitchens(list); toast('Kitchen pinned'); refresh(); } }); };
ACT.ktDel = async el => { const cfg = await appCfg(true), list = [...cfg.kitchens], k = list[+el.dataset.i];
  if (!confirm(`Remove ${k.name || 'this kitchen'}? Events that leave from it will use ${list.find((x, i) => i !== +el.dataset.i)?.name || 'the first kitchen'}.`)) return;
  list.splice(+el.dataset.i, 1); await saveKitchens(list); toast('Kitchen removed'); refresh(); };
// kitchen names save as you leave the box
document.addEventListener('change', async e => { const i = e.target.dataset?.ktname; if (i === undefined) return;
  const cfg = await appCfg(true), list = [...cfg.kitchens]; list[+i] = { ...list[+i], name: e.target.value.trim() || `Kitchen ${+i + 1}` }; await saveKitchens(list); toast('Kitchen name saved'); });

/* ================= DRIVER RUNS: today's deliveries in send-off order, with Loaded / Left / Arrived / Handed over ================= */
const RUN_STEPS = [['loaded', 'Loaded'], ['left', 'Left the kitchen'], ['arrived', 'Arrived'], ['handed_over', 'Handed over']];
const RUN_LABEL = { planned: 'Not started', loaded: 'Loaded', left: 'On the way', arrived: 'Arrived', handed_over: 'Handed over' };
const RUN_TONE = { planned: 'mut', loaded: 'warn', left: 'info', arrived: 'info', handed_over: 'ok' };
const runTeam = () => isAdmin() || can('catering', 'event_specialist', 'coordinator', 'manager', 'driver', 'on_call');
const runPlanner = () => isAdmin() || can('catering', 'event_specialist', 'coordinator', 'manager');
const driverOnly = () => !isAdmin() && can('catering', 'driver') && !can('catering', 'manager', 'finance', 'event_specialist', 'coordinator', 'purchaser', 'storekeeper', 'head_chef', 'rnd_chef', 'chef');
const minsLate = (actual, planned) => actual && planned ? Math.round((new Date(actual) - planned) / 60000) : null;
function runCard(r, cfg, drivers) {
  const tr = r.travel_mins != null ? { mins: r.travel_mins, km: r.travel_km, source: r.travel_source } : null;
  const pl = sendOff(r, tr, cfg), K = kitchenOf(r, cfg), st = r.run_status || 'planned', mine = r.driver === S.me.id;
  const idx = RUN_STEPS.findIndex(s => s[0] === st), next = RUN_STEPS[idx + 1];
  const late = pl?.leave && r.left_at ? minsLate(r.left_at, pl.leave) : null;
  const lateNow = pl?.leave && !r.left_at && st !== 'handed_over' && Date.now() > pl.leave.getTime() + 5 * 60000 ? Math.round((Date.now() - pl.leave) / 60000) : null;
  const mayAct = runPlanner() || mine || (!r.driver && can('catering', 'driver'));
  const stamp = (lbl, t) => `<div class="rn-st${t ? ' on' : ''}"><i></i><span>${lbl}</span><b>${t ? esc(clk(new Date(t))) : '—'}</b></div>`;
  const tel = (r.mobile || '').replace(/[^\d+]/g, '');
  return `<article class="rn rn-${st}${lateNow ? ' late' : ''}">
    <div class="rn-top"><div class="rn-time"><small>${pl?.leave ? 'Leave by' : pl && !pl.out ? 'Ready by' : 'Serve at'}</small><b>${pl?.leave ? esc(clk(pl.leave)) : pl?.ready ? esc(clk(pl.ready)) : r.serve_time ? esc(fmtClock(r.serve_time)) : 'TBC'}</b></div>
      <div class="rn-who"><h3>${esc(r.client)}</h3><span class="mut small">${esc([KIND[r.kind] || '', r.pax ? r.pax + ' guests' : '', r.serve_time ? 'serve ' + fmtClock(r.serve_time) : ''].filter(Boolean).join(' · '))}</span></div>
      ${chip(RUN_LABEL[st], RUN_TONE[st])}</div>
    ${lateNow ? `<div class="rn-late">Should have left ${lateNow} min ago</div>` : late != null && late > 5 ? `<div class="rn-late soft">Left ${late} min after the planned send-off</div>` : ''}
    <div class="rn-where">${IC.pin(15)} <span>${esc(r.venue || r.venue_place || 'No address yet')}</span>
      ${r.venue_lat != null && K ? `<a class="btn" target="_blank" rel="noopener" href="${gmapsDir(K, { lat: r.venue_lat, lng: r.venue_lng })}">Directions</a>` : r.venue_lat != null ? `<a class="btn" target="_blank" rel="noopener" href="${gmapsLink(r.venue_lat, r.venue_lng)}">Map</a>` : ''}</div>
    <div class="rn-facts">${[K && (CFG.v.kitchens || []).length > 1 ? ['From', K.name] : null, pl?.load ? ['Load by', clk(pl.load)] : null, pl?.mins != null ? ['Drive', `${pl.mins} min${pl.km != null ? ' · ' + pl.km + ' km' : ''}${pl.source === 'google' ? '' : ' (rough)'}`] : null,
      r.call ? ['Call time', r.call] : null, r.contact ? ['Contact', r.contact] : null, r.coord ? ['Venue coordinator', r.coord] : null, r.equip ? ['Equipment', r.equip] : null, r.special ? ['Special', r.special] : null]
      .filter(Boolean).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <div class="rn-steps">${stamp('Loaded', r.loaded_at)}${stamp('Left', r.left_at)}${stamp('Arrived', r.arrived_at)}${stamp('Handed over', r.done_at)}</div>
    ${r.run_note ? `<p class="small mut">Note: ${esc(r.run_note)}</p>` : ''}
    <div class="rn-act">
      ${next && mayAct ? (next[0] === 'handed_over'
        ? `<label class="btn pri rn-go">Handed over<input type="file" accept="image/*" capture="environment" data-runphoto="${r.id}" hidden></label><button class="ghost" data-act="runStep" data-id="${r.id}" data-step="handed_over">Without photo</button>`
        : `<button class="pri rn-go" data-act="runStep" data-id="${r.id}" data-step="${next[0]}">${next[1]}</button>`) : ''}
      ${tel ? `<a class="btn" href="tel:${esc(tel)}">Call client</a>` : ''}
      ${r.has_proof ? `<button class="ghost" data-act="runProof" data-id="${r.id}">See photo</button>` : ''}
      ${runPlanner() ? `<select class="rn-drv" data-rundriver="${r.id}">${opt('', r.driver ? 'Remove driver' : 'Assign a driver…')}${drivers.map(d => opt(d.id, d.name + (d.name !== d.full_name ? ' · ' + d.full_name : ''), d.id === r.driver)).join('')}</select>` : `<span class="small mut">${r.driver_name ? 'Driver: ' + esc(r.driver_name) : 'No driver yet'}</span>`}
      ${st !== 'planned' && runPlanner() ? `<button class="lnk" data-act="runStep" data-id="${r.id}" data-step="${idx > 0 ? RUN_STEPS[idx - 1][0] : 'planned'}">Undo</button>` : ''}
      <a class="lnk" href="#/c/event/${r.id}">Event</a></div></article>`;
}
routes['c/runs'] = async arg => {
  if (!runTeam()) return '<div class="card">Runs are for drivers and the event team.</div>';
  const t = today(), day = /^\d{4}-\d{2}-\d{2}$/.test(arg || '') ? arg : t;
  const [rows, cfg, drivers] = await Promise.all([db.rpc('runs_for', { p_date: day }), appCfg(), db.rpc('run_drivers').catch(() => [])]);
  const mine = rows.filter(r => r.driver === S.me.id), list = driverOnly() && mine.length ? [...mine, ...rows.filter(r => r.driver !== S.me.id)] : rows;
  const order = list.map(r => ({ r, p: sendOff(r, r.travel_mins != null ? { mins: r.travel_mins } : null, cfg) })).sort((a, b) => ((a.p?.leave || a.p?.ready || a.p?.serve || 0) - (b.p?.leave || b.p?.ready || b.p?.serve || 0)));
  const done = rows.filter(r => r.run_status === 'handed_over').length;
  clearTimeout(S.runTimer); S.runTimer = setTimeout(() => { if (location.hash.startsWith('#/c/runs') && !document.querySelector('.modal')) refresh(); }, 60000);
  return `<div class="row"><h1>Runs</h1><span class="sp"></span><span class="mut small">${done}/${rows.length} handed over</span></div>
    <div class="seg">${[[t, 'Today'], [addDays(t, 1), 'Tomorrow']].map(([d, l]) => `<a href="#/c/runs/${d}" class="${day === d ? 'on' : ''}">${l}</a>`).join('')}
      <label class="rn-date"><input type="date" value="${day}" data-rundate></label></div>
    <p class="small mut">${esc(fmtLong(day))} · deliveries and on-site events, in send-off order. Tap the big button at each step: everyone sees where the food is.</p>
    ${order.length ? order.map(x => runCard(x.r, cfg, drivers)).join('') : '<div class="card mut">No deliveries or on-site events this day.</div>'}`;
};
document.addEventListener('change', async e => {
  if (e.target.matches('[data-rundate]') && e.target.value) return go('#/c/runs/' + e.target.value);
  const sel = e.target.closest('[data-rundriver]');
  if (sel) { try { await db.rpc('run_assign', { p_event: sel.dataset.rundriver, p_driver: sel.value || null }); toast(sel.value ? 'Driver assigned' : 'Driver removed'); refresh(); } catch (err) { toast(err.message, true); } return; }
  const ph = e.target.closest('[data-runphoto]');
  if (ph && ph.files?.[0]) {
    try { const img = await photoJpeg(ph.files[0]); await db.rpc('run_step', { p_event: ph.dataset.runphoto, p_status: 'handed_over', p_note: null, p_img: img }); toast('Handed over, with photo'); refresh(); }
    catch (err) { toast(err.message, true); }
  }
});
ACT.runStep = async el => {
  const step = el.dataset.step, note = step === 'arrived' || step === 'handed_over' ? '' : '';
  await db.rpc('run_step', { p_event: el.dataset.id, p_status: step, p_note: note, p_img: null });
  toast({ planned: 'Back to not started', loaded: 'Loaded', left: 'On the way — drive safe', arrived: 'Arrived', handed_over: 'Handed over' }[step]); refresh();
};
ACT.runProof = async el => {
  const img = await db.rpc('run_proof', { p_event: el.dataset.id }); if (!img) return toast('No photo', true);
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<div class="card"><div class="row"><h2>Hand-over photo</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div><img src="${img}" alt="" style="width:100%;border-radius:10px"></div>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.dataset.close !== undefined || ev.target === box) box.remove(); });
};
// A photo for proof: longest side 900px, JPEG under ~150 KB
async function photoJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo this phone can open.")); i.src = url; });
    const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let q = 0.8, out = c.toDataURL('image/jpeg', q); while (out.length > 190000 && q > 0.35) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
// Status line used on the Event assistant and the Events board
function runLine(st, leftAt, arrivedAt, doneAt, plan) {
  if (!st || st === 'planned') return '';
  const late = plan?.leave && leftAt ? minsLate(leftAt, plan.leave) : null;
  const txt = st === 'handed_over' ? `Handed over ${clk(new Date(doneAt))}` : st === 'arrived' ? `Arrived ${clk(new Date(arrivedAt))}` : st === 'left' ? `On the way · left ${clk(new Date(leftAt))}${late > 5 ? ` (${late} min late)` : ''}` : 'Loaded, about to leave';
  return `<div class="run-line run-${st}"><i></i>${esc(txt)}</div>`;
}
// Home: the driver's runs today
async function homeRuns() {
  if (!can('catering', 'driver') || isAdmin()) return '';
  try {
    const [rows, cfg] = await Promise.all([db.rpc('runs_for', { p_date: today() }), appCfg()]);
    const mine = rows.filter(r => r.driver === S.me.id && r.run_status !== 'handed_over'), open = rows.filter(r => !r.driver && r.run_status !== 'handed_over');
    const line = r => { const p = sendOff(r, r.travel_mins != null ? { mins: r.travel_mins } : null, cfg); return `<a class="pk-nl" href="#/c/runs"><span class="rn-mini">${p?.leave ? esc(clk(p.leave)) : '—'}</span><span><b>${esc(r.client)}</b><small>${esc(RUN_LABEL[r.run_status])} · ${esc(r.venue || '')}</small></span></a>`; };
    return `<section class="hw-panel"><div class="hp-h"><span class="hp-ic pk">${IC.bike(18)}</span><h2>My runs today</h2>${mine.length ? `<span class="hp-n hp-dark">${mine.length}</span>` : ''}<span class="sp"></span><a class="hp-a" href="#/c/runs">Open</a></div>
      ${mine.length ? mine.map(line).join('') : `<div class="hp-empty"><div><b>No runs assigned to you</b><small>${open.length ? open.length + ' run(s) today without a driver.' : 'Nothing going out today.'}</small></div></div>`}</section>`;
  } catch (e) { return ''; }
}

/* ================= PRODUCTION SHEET: every dish for a date, added up per kitchen ================= */
const canProd = () => isAdmin() || member('catering') || can('restaurant', 'manager', 'head_chef', 'chef');
routes['c/production'] = async arg => {
  if (!canProd()) return '<div class="card">The production sheet is for the kitchen and event teams.</div>';
  const [d0, k0] = decodeURIComponent(arg || '').split('|'), day = /^\d{4}-\d{2}-\d{2}$/.test(d0 || '') ? d0 : addDays(today(), 1);
  const [rows, cfg] = await Promise.all([db.rpc('production_sheet', { p_date: day }), appCfg()]);
  const kits = (cfg.kitchens || []).filter(k => k.lat != null || k.name), kOf = r => kitchenOf(r, cfg)?.id || '';
  const kit = k0 && kits.some(k => k.id === k0) ? k0 : '';
  const use = rows.filter(r => !kit || kOf(r) === kit);
  // one entry per event (for timing), then dishes
  const evs = {}; for (const r of use) evs[r.event_id] ||= { ...r, plan: sendOff(r, r.travel_mins != null ? { mins: r.travel_mins, km: r.travel_km, source: r.travel_source } : null, cfg) };
  const readyBy = e => e.plan ? (e.plan.load || e.plan.ready || e.plan.arrive || e.plan.serve) : null;
  const dishes = {};
  for (const r of use) {
    const key = r.dish_id || r.pack_id || 'c:' + (r.name || '').toLowerCase();
    const d = dishes[key] ||= { name: r.name || '—', course: r.course || 'Other', lines: [], portions: 0, exact: true, ready: null };
    const e = evs[r.event_id], rb = readyBy(e);
    let amt, por;
    if (r.kind === 'buffet') { amt = (r.servings ? num(r.servings) : num(r.pax)) + ' pax'; por = r.servings ? num(r.servings) : num(r.pax); }
    else if (r.kind === 'trays') { amt = fq(r.qty || 1) + ' tray' + (num(r.qty) > 1 ? 's' : ''); por = r.tray_serves ? num(r.qty || 1) * num(r.tray_serves) : null; }
    else { amt = fq(r.qty || 1) + (r.kind === 'packs' || r.kind === 'tasting' ? ' ' + kUnit(r.kind, r.qty || 1) : ''); por = num(r.qty || 1); }
    if (por == null) d.exact = false; else d.portions += por;
    if (rb && (!d.ready || rb < d.ready)) d.ready = rb;
    d.lines.push({ e, amt, note: r.note });
  }
  const groups = COURSES.concat(['Other']).map(c => [c, Object.values(dishes).filter(d => (COURSES.includes(d.course) ? d.course : 'Other') === c).sort((a, b) => (a.ready || 0) - (b.ready || 0) || a.name.localeCompare(b.name))]).filter(([, l]) => l.length);
  const evList = Object.values(evs).sort((a, b) => (readyBy(a) || 0) - (readyBy(b) || 0));
  const guests = evList.reduce((a, e) => a + (e.kind === 'buffet' ? num(e.pax) : 0), 0);
  const allergies = evList.filter(e => (e.allergy || '').trim());
  const ln = (k, l) => `<a href="#/c/production/${encodeURIComponent(day + '|' + k)}" class="${kit === k ? 'on' : ''}">${esc(l)}</a>`;
  return `<div class="row"><h1>Production</h1><span class="sp"></span><a class="btn ghost" href="#/c/borrow" title="Borrow cooked dishes from the restaurant">Borrow from the restaurant</a> <button class="ghost" data-act="kitchenDay" data-day="${day}" title="One kitchen sheet per event for this day">Kitchen sheets</button> <button class="ghost" data-act="prodPrint">Print</button></div>
    <div class="seg">${[[today(), 'Today'], [addDays(today(), 1), 'Tomorrow']].map(([d, l]) => `<a href="#/c/production/${d}${kit ? encodeURIComponent('|' + kit) : ''}" class="${day === d ? 'on' : ''}">${l}</a>`).join('')}
      <label class="rn-date"><input type="date" value="${day}" data-proddate="${esc(kit)}"></label></div>
    ${kits.length > 1 ? `<div class="seg mt">${ln('', 'All kitchens')}${kits.map(k => ln(k.id, k.name || 'Kitchen')).join('')}</div>` : ''}
    <div class="pd-sum"><div><b>${evList.length}</b><span>event${evList.length === 1 ? '' : 's'}</span></div><div><b>${guests}</b><span>buffet guests</span></div><div><b>${Object.keys(dishes).length}</b><span>dishes</span></div>
      <div><b>${evList.length && readyBy(evList[0]) ? esc(clk(readyBy(evList[0]))) : '—'}</b><span>first ready-by</span></div></div>
    <p class="small mut pd-date">${esc(fmtLong(day))}${kit ? ' · ' + esc(kits.find(k => k.id === kit)?.name || '') : ''}. "Ready by" = packed and loaded for deliveries and on-site events, 15 minutes before pick-up for pick-ups.</p>
    ${allergies.length ? `<div class="alert bad small"><b>Allergies:</b> ${allergies.map(e => `${esc(e.client)}: ${esc(e.allergy)}`).join(' · ')}</div>` : ''}
    ${evList.length ? `<section class="card"><h2>Events</h2><div class="pd-evs">${evList.map(e => `<a href="#/c/event/${e.event_id}" class="pd-ev"><b>${readyBy(e) ? esc(clk(readyBy(e))) : '—'}</b><span>${esc(e.client)}<small>${esc([KIND[e.kind], e.kind === 'buffet' && e.pax ? e.pax + ' guests' : '', goesOut(e) ? (e.kind === 'buffet' ? 'on site' : 'delivery') : 'pick-up', (CFG.v.kitchens || []).length > 1 ? kitchenOf(e, cfg)?.name : ''].filter(Boolean).join(' · '))}</small></span></a>`).join('')}</div></section>` : ''}
    ${groups.length ? groups.map(([c, list]) => `<section class="card pd-g"><h2>${esc(c)}</h2>${list.map(d => `<div class="pd-d">
        <div class="pd-h"><b>${esc(d.name)}</b><span class="pd-t">${d.portions ? (d.exact ? '' : '≈ ') + fq(d.portions) + ' portions' : ''}</span>${d.ready ? `<span class="chip warn">ready by ${esc(clk(d.ready))}</span>` : ''}</div>
        <div class="pd-l">${d.lines.map(l => `<span>${esc(l.e.client)} · <b>${esc(l.amt)}</b>${l.note ? ` · ${esc(l.note)}` : ''}</span>`).join('')}</div></div>`).join('')}</section>`).join('')
      : `<div class="card mut">No event dishes ${kit ? 'for this kitchen ' : ''}on this day.</div>`}`;
};
document.addEventListener('change', e => { if (e.target.matches('[data-proddate]') && e.target.value) go('#/c/production/' + encodeURIComponent(e.target.value + (e.target.dataset.proddate ? '|' + e.target.dataset.proddate : ''))); });
ACT.prodPrint = async () => { document.body.classList.add('print-prod'); window.print(); setTimeout(() => document.body.classList.remove('print-prod'), 500); };

/* ================= APPROVALS INBOX + OWNER DASHBOARD ================= */
const canInbox = () => isAdmin() || canAny('manager', 'finance', 'head_chef') || can('catering', 'event_specialist');
const canDash = () => isAdmin() || canAny('manager', 'finance');
const INBOX = { n: null };
async function inboxCount() {
  if (!canInbox()) return 0;
  try { const a = await db.rpc('approvals_inbox'); INBOX.data = a;
    INBOX.n = a.requests.length + a.reports.length + a.zreadings.length + a.advances.length + a.counts.length + (a.recipes ? 1 : 0) + (a.inquiries ? 1 : 0); return INBOX.n; } catch (e) { return 0; }
}
const prLink = (ws, id) => `#/${ws === 'restaurant' ? 'r' : 'c'}/pr/${id}`;
routes.approvals = async () => {
  if (!canInbox()) return '<div class="card">Nothing to approve for your role.</div>';
  const [a, eqo] = await Promise.all([db.rpc('approvals_inbox'), (isAdmin() || member('catering')) ? db.rpc('equipment_open').catch(() => []) : []]), WS = w => w === 'restaurant' ? 'Restaurant' : 'Catering';
  const sec = (title, items, help) => items.length ? `<section class="card ap-s"><div class="row"><h2>${title}</h2><span class="hp-n">${items.length}</span></div>${help ? `<p class="small mut">${help}</p>` : ''}<div class="list">${items.join('')}</div></section>` : '';
  const li = (href, main, sub, right) => `<a class="li" href="${href}"><div class="li-main"><b>${main}</b><span class="mut small">${sub}</span></div>${right || ''}<span class="ap-go">›</span></a>`;
  const parts = [
    sec('Purchase requests to approve', a.requests.map(p => li(prLink(p.ws, p.id), `${esc(p.no)} · ${peso(p.total)}`, esc([WS(p.ws), p.who, p.event, p.lines + ' items', p.needed_by ? 'needed ' + fmtD(p.needed_by) : '', ago(p.at)].filter(Boolean).join(' · ')), p.priority === 'urgent' ? chip('Urgent', 'bad') : ''))),
    sec('Purchases bought, to approve', a.reports.map(r => li(prLink(r.ws, r.pr_id), `${esc(r.no)} · ${peso(r.total)}`, esc([WS(r.ws), r.who, r.supplier, ago(r.at)].filter(Boolean).join(' · ')))), 'What was actually bought and paid, against the request.'),
    sec('Z-readings to verify', a.zreadings.map(z => li('#/r/sales', fmtD(z.date), 'Net ' + peso(z.net)))),
    sec('Stock counts not posted', a.counts.map(c => li(`#/${c.ws === 'restaurant' ? 'r' : 'c'}/count/${c.id}`, `${WS(c.ws)} count`, esc([c.who, fmtT(c.at)].filter(Boolean).join(' · '))))),
    sec('Cash advances not liquidated', a.advances.map(x => li(x.ws === 'restaurant' ? '#/r/requests' : '#/c/requests', `${peso(x.amount)} · ${esc(x.who || '')}`, `${WS(x.ws)} · released ${esc(fmtT(x.at))}`)), 'Older than 2 days: ask for receipts and change.'),
    a.recipes ? sec('Recipes in draft', [li('#/c/recipes/draft', `${a.recipes} draft recipe${a.recipes > 1 ? 's' : ''}`, 'Check and verify so costing is right')]) : '',
    a.inquiries ? sec('New website inquiries', [li('#/c/inquiries', `${a.inquiries} new inquir${a.inquiries > 1 ? 'ies' : 'y'}`, 'Not contacted yet')]) : '',
    sec('Equipment not back from events', eqo.map(o => li(`#/c/event/${o.id}`, esc(o.client), esc([fmtD(o.date), o.not_back ? o.not_back + ' not checked in' : '', o.missing ? o.missing + ' missing' : ''].filter(Boolean).join(' · ')), o.missing ? chip('Missing', 'bad') : '')), 'Check the items back in on the event page, or chase what is missing.'),
    sec('Voided orders (last 3 days, to review)', a.voids.map(v => li('#/r/sales', `#${v.no} · ${peso(v.total)}${v.paid ? ' · was paid' : ''}`, esc([v.who, v.reason, fmtT(v.at)].filter(Boolean).join(' · '))))),
  ].filter(Boolean);
  const waiting = a.requests.length + a.reports.length + a.zreadings.length + a.counts.length + a.advances.length + (a.recipes ? 1 : 0) + (a.inquiries ? 1 : 0);
  return `<div class="row"><h1>Approvals</h1><span class="sp"></span>${canDash() ? '<a class="btn" href="#/dash">Dashboard</a>' : ''}</div>
    <p class="mut small">Everything waiting on a decision, in one place. Tap one to open it.</p>
    ${parts.length ? parts.join('') : '<div class="card"><b>All clear.</b> <span class="mut">Nothing waiting for you.</span></div>'}
    ${waiting === 0 && a.voids.length ? '' : ''}`;
};
const pct = (a, b) => b ? Math.round((a - b) / b * 100) : null;
const trend = p => p == null ? '' : `<span class="db-tr ${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span>`;
routes.dash = async () => {
  if (!canDash()) return '<div class="card">The dashboard is for the owner and managers.</div>';
  const [d, a, board, cfg, eqo] = await Promise.all([db.rpc('owner_dashboard'), db.rpc('approvals_inbox').catch(() => null), db.rpc('events_board', { p_from: today(), p_to: today() }).catch(() => []), appCfg(), db.rpc('equipment_open').catch(() => [])]);
  const st = d.sales_today || {}, lw = d.sales_lastweek || {};
  const owed = d.balances.reduce((s, b) => s + num(b.balance), 0), overdue = d.balances.filter(b => b.due && b.due < d.today);
  const nApp = a ? a.requests.length + a.reports.length + a.zreadings.length + a.counts.length + a.advances.length : 0;
  const evGuests = d.events_week.reduce((s, e) => s + (e.kind === 'buffet' ? num(e.pax) : 0), 0);
  const max = Math.max(1, ...d.sales_days.map(x => num(x.net)));
  const sends = board.map(e => ({ e, p: sendOff(e, e.travel_mins != null ? { mins: e.travel_mins, km: e.travel_km, source: e.travel_source } : null, cfg) })).filter(x => x.p).sort((x, y) => (x.p.leave || x.p.ready || x.p.serve) - (y.p.leave || y.p.ready || y.p.serve));
  const fc = d.food_cost.map(x => ({ ...x, p: num(x.contract) ? Math.round(num(x.cost) / num(x.contract) * 100) : null }));
  const tile = (href, label, big, sub, tone) => `<a class="db-t${tone ? ' ' + tone : ''}" href="${href}"><span>${label}</span><b>${big}</b><small>${sub}</small></a>`;
  return `<div class="row"><h1>Dashboard</h1><span class="sp"></span><span class="mut small">${esc(fmtLong(d.today))}</span></div>
    <div class="db-grid">
      ${tile('#/r/sales', 'Restaurant today', peso(st.net || 0), `${st.orders || 0} orders · ${st.guests || 0} guests ${trend(pct(num(st.net), num(lw.net)))} vs last ${new Date(d.today + 'T00:00').toLocaleDateString('en-US', { weekday: 'short' })}`)}
      ${tile('#/r/sales', 'Last 7 days', peso(d.sales_7), `${trend(pct(num(d.sales_7), num(d.sales_prev7)))} vs the 7 days before`)}
      ${tile('#/events', 'Events next 7 days', d.events_week.length, `${evGuests} buffet guests`)}
      ${tile('#/c/billing', 'Unpaid balances', peso(owed), `${d.balances.length} event${d.balances.length === 1 ? '' : 's'}${overdue.length ? ` · <b class="bad-t">${overdue.length} overdue</b>` : ''}`, overdue.length ? 'bad' : '')}
      ${tile('#/approvals', 'Waiting for approval', nApp, nApp ? 'Tap to review' : 'All clear', nApp ? 'warn' : 'ok')}
      ${tile('#/r/kitchen', 'Restaurant 86 / low', `${d.k86} / ${d.klow}`, 'dishes out / running low', d.k86 ? 'bad' : '')}
      ${tile('#/c/stock', 'Catering stock below par', d.below_par, 'items to restock', d.below_par ? 'warn' : '')}
      ${tile('#/c/equipment', 'Equipment not back', eqo.reduce((s, o) => s + num(o.missing) + num(o.not_back), 0), eqo.length ? `from ${eqo.length} past event${eqo.length > 1 ? 's' : ''}` : 'Everything returned', eqo.some(o => o.missing) ? 'bad' : eqo.length ? 'warn' : 'ok')}
      ${tile('#/c/inquiries', 'New inquiries', d.inquiries, d.inquiries ? 'Not contacted yet' : 'All handled', d.inquiries ? 'warn' : '')}
    </div>
    <div class="db-two">
      <section class="card"><h2>Restaurant sales, last 14 days</h2><div class="db-bars">${d.sales_days.map(x => `<div title="${esc(fmtD(x.d))}: ${peso(x.net)}"><i style="height:${Math.max(2, Math.round(num(x.net) / max * 100))}%"${x.d === d.today ? ' class="now"' : ''}></i><span>${new Date(x.d + 'T00:00').toLocaleDateString('en-US', { weekday: 'narrow' })}</span></div>`).join('')}</div></section>
      <section class="card"><h2>Send-offs today</h2>${sends.length ? `<div class="list">${sends.map(({ e, p }) => `<a class="li" href="#/c/event/${e.id}"><div class="li-main"><b>${esc(e.client)}</b><span class="mut small">${p.leave ? 'leave ' + clk(p.leave) : p.ready ? 'pick-up ready ' + clk(p.ready) : 'serve ' + fmtClock(e.serve_time)}${e.run_status && e.run_status !== 'planned' ? ' · ' + esc(RUN_LABEL[e.run_status]) : ''}</span></div></a>`).join('')}</div>` : '<p class="mut small">Nothing going out today.</p>'}</section>
    </div>
    <div class="db-two">
      <section class="card"><h2>This week's events</h2>${d.events_week.length ? `<div class="list">${d.events_week.map(e => `<a class="li" href="#/c/event/${e.id}"><div class="li-main"><b>${esc(e.client)}</b><span class="mut small">${esc(fmtD(e.date))}${e.time ? ' · ' + fmtClock(e.time) : ''} · ${esc(KIND[e.kind] || '')}${e.pax ? ' · ' + e.pax + ' guests' : ''}</span></div>${chip(EVENT_STATUS[e.status], statusTone(e.status))}</a>`).join('')}</div>` : '<p class="mut small">No events in the next 7 days.</p>'}</section>
      <section class="card"><h2>Unpaid balances</h2>${d.balances.length ? `<div class="list">${d.balances.slice(0, 8).map(b => `<a class="li" href="#/c/event/${b.event_id}"><div class="li-main"><b>${esc(b.client)} · ${peso(b.balance)}</b><span class="mut small">${esc(b.ref)} · ${esc(fmtD(b.event_date))}${b.due ? ' · due ' + esc(fmtD(b.due)) : ''}</span></div>${b.due && b.due < d.today ? chip('Overdue', 'bad') : chip(b.status === 'partial' ? 'Partly paid' : 'Unpaid', 'warn')}</a>`).join('')}</div>` : '<p class="mut small">Everything is paid.</p>'}</section>
    </div>
    <section class="card"><h2>Food cost, last 30 days</h2><p class="small mut">Ingredients and expenses against the contract price. Above 40% is worth a look.</p>
      ${fc.length ? `<div class="list">${fc.map(x => `<a class="li" href="#/c/event/${x.id}"><div class="li-main"><b>${esc(x.title)}</b><span class="mut small">${esc(x.ref)} · ${esc(fmtD(x.date))} · cost ${peso(x.cost)} of ${peso(x.contract)}</span></div>${x.p != null ? chip(x.p + '%', x.p > 40 ? 'bad' : x.p > 33 ? 'warn' : 'ok') : ''}</a>`).join('')}</div>` : '<p class="mut small">No priced events in the last 30 days.</p>'}</section>`;
};
// Home: a short line for managers and the owner
async function homeInbox() {
  if (!canInbox()) return '';
  const n = await inboxCount();
  return n ? `<a class="hw-inbox" href="#/approvals"><b>${n}</b><span>waiting for your approval</span><em>Review →</em></a>` : '';
}

/* ================= EQUIPMENT: what goes out to each event, what comes back ================= */
const equipTeam = () => equipTeamWs('catering');
async function evEquipCard(ev) {
  if (!(isAdmin() || member('catering'))) return '';
  const [lines, eq] = await Promise.all([db.select('event_equipment', { eq: { event_id: ev.id } }), db.select('equipment', { eq: { active: true }, order: [['category'], ['name']] })]);
  const byId = Object.fromEntries(eq.map(q => [q.id, q])), edit = equipTeam(), sheetEq = (ev.sheet?.equip || '').trim();
  const rows = lines.map(l => ({ ...l, q: byId[l.equipment_id] || { name: '(removed item)', category: '' } })).sort((a, b) => a.q.category.localeCompare(b.q.category) || a.q.name.localeCompare(b.q.name));
  const packed = rows.filter(r => r.out_qty != null).length, back = rows.filter(r => r.back_qty != null).length;
  const missing = rows.filter(r => r.back_qty != null && r.back_qty < r.out_qty);
  const past = ev.event_date < today();
  const notBack = past ? rows.filter(r => r.out_qty != null && r.back_qty == null) : [];
  const unused = eq.filter(q => !lines.some(l => l.equipment_id === q.id));
  const cell = (r, what) => {
    const v = what === 'out' ? r.out_qty : r.back_qty, need = what === 'out' ? r.qty : (r.out_qty ?? r.qty);
    if (!edit) return v == null ? '<span class="mut">—</span>' : `<b>${v}</b>`;
    if (what === 'back' && r.out_qty == null) return '<span class="mut small">not out</span>';
    return v == null ? `<button class="eq-tick" data-act="eqTick" data-ev="${ev.id}" data-eq="${r.equipment_id}" data-what="${what}" data-q="${need}">${what === 'out' ? 'Packed' : 'Back'} ${need}</button>`
      : `<button class="eq-done${what === 'back' && v < r.out_qty ? ' short' : ''}" data-act="eqEdit" data-ev="${ev.id}" data-eq="${r.equipment_id}" data-what="${what}" data-v="${v}" title="Change">${v}${what === 'back' && v < r.out_qty ? ` <small>${r.out_qty - v} missing</small>` : ''}</button>`;
  };
  return `<section class="card eq-card" id="equip"><div class="row"><h2>Equipment</h2><span class="sp"></span>${rows.length ? `<span class="small mut">${packed}/${rows.length} packed · ${back}/${rows.length} back</span>` : ''}</div>
    ${missing.length ? `<div class="alert bad small"><b>Missing after this event:</b> ${missing.map(r => `${esc(r.q.name)} ×${r.out_qty - r.back_qty}`).join(' · ')}</div>` : ''}
    ${notBack.length ? `<div class="alert warn small"><b>Not checked back in yet:</b> ${notBack.map(r => esc(r.q.name)).join(' · ')}</div>` : ''}
    ${sheetEq ? `<p class="small mut">From the event sheet: ${esc(sheetEq)}</p>` : ''}
    ${rows.length ? `<div class="tw"><table class="eq-t"><thead><tr><th>Item</th><th class="n">Needed</th><th class="n">Packed out</th><th class="n">Came back</th>${edit ? '<th></th>' : ''}</tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.q.name)}<div class="small mut">${esc(r.q.category)}${r.note ? ' · ' + esc(r.note) : ''}</div></td>
        <td class="n" data-l="Needed">${edit && r.out_qty == null ? `<input class="qty eq-q" type="number" min="0" value="${r.qty}" data-eqqty="${r.equipment_id}" data-ev="${ev.id}">` : r.qty}</td>
        <td class="n" data-l="Packed out">${cell(r, 'out')}</td><td class="n" data-l="Came back">${cell(r, 'back')}</td>
        ${edit ? `<td>${r.out_qty == null ? `<button class="lnk" data-act="eqDel" data-ev="${ev.id}" data-eq="${r.equipment_id}" aria-label="Remove">Remove</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
      : `<p class="mut small">No equipment listed yet. Add what has to go out with the food: chafing dishes, linens, serving spoons.</p>`}
    ${edit ? `<form data-form="eqAdd" data-id="${ev.id}" class="addline mt"><select name="eq">${opt('', 'Add an item…')}${unused.map(q => opt(q.id, q.name)).join('')}</select><input name="qty" type="number" min="1" value="1" class="qty"><button class="ghost">Add</button>
      ${!rows.length ? `<button type="button" class="lnk" data-act="eqCopy" data-id="${ev.id}">Copy the list from the last similar event</button>` : ''}<a class="lnk" href="#/c/equipment">All equipment</a></form>` : ''}
  </section>`;
}
FORMS.eqAdd = async (f, el) => {
  if (!f.eq) return toast('Pick an item.', true);
  await db.upsert('event_equipment', { event_id: el.dataset.id, equipment_id: f.eq, qty: Math.max(1, Math.round(num(f.qty) || 1)) }, 'event_id,equipment_id'); refresh();
};
ACT.eqCopy = async el => { const n = await db.rpc('equip_copy_last', { p_event: el.dataset.id }); toast(n ? `${n} items copied. Adjust the quantities.` : 'No earlier event has an equipment list yet.', !n); if (n) refresh(); };
ACT.eqDel = async el => { await db.remove('event_equipment', { event_id: el.dataset.ev, equipment_id: el.dataset.eq }); refresh(); };
ACT.eqTick = async el => { await db.rpc('equip_check', { p_event: el.dataset.ev, p_equipment: el.dataset.eq, p_what: el.dataset.what, p_qty: Math.round(num(el.dataset.q)) }); refresh(); };
ACT.eqEdit = async el => {
  const v = prompt(`How many ${el.dataset.what === 'out' ? 'were packed out' : 'came back'}? Leave empty to clear.`, el.dataset.v);
  if (v === null) return;
  await db.rpc('equip_check', { p_event: el.dataset.ev, p_equipment: el.dataset.eq, p_what: el.dataset.what, p_qty: v.trim() === '' ? null : Math.max(0, Math.round(num(v))) }); refresh();
};
document.addEventListener('change', async e => {
  const q = e.target.closest('[data-eqqty]');
  if (q) { try { await db.update('event_equipment', { qty: Math.max(0, Math.round(num(q.value))) }, { event_id: q.dataset.ev, equipment_id: q.dataset.eqqty }); toast('Saved'); } catch (err) { toast(err.message, true); } }
  const o = e.target.closest('[data-eqown]');
  if (o) { try { await db.update('equipment', { owned: Math.max(0, Math.round(num(o.value))) }, { id: o.dataset.eqown }); toast('Saved'); refresh(); } catch (err) { toast(err.message, true); } }
});

/* ================= DUPLICATE EVENTS: merge or delete (owner and catering managers) ================= */
const eventAdmin = () => isAdmin() || can('catering', 'manager', 'event_specialist');
const linkTxt = l => [l.menu && `${l.menu} menu line${l.menu > 1 ? 's' : ''}`, l.payments && `${l.payments} payment${l.payments > 1 ? 's' : ''} (${peso(l.paid)})`, l.bill && 'a bill',
  l.requests && `${l.requests} purchase request${l.requests > 1 ? 's' : ''}`, l.orders && `${l.orders} order${l.orders > 1 ? 's' : ''}`, l.expenses && `${l.expenses} expense${l.expenses > 1 ? 's' : ''}`,
  l.advances && `${l.advances} cash advance${l.advances > 1 ? 's' : ''}`, l.stock && 'stock issued', l.equipment && 'equipment list', l.inquiry && 'website inquiry'].filter(Boolean);
routes['c/duplicates'] = async () => {
  if (!eventAdmin()) return '<div class="card">Only the owner, catering managers and event specialists can merge or delete events.</div>';
  const groups = await db.rpc('event_duplicates'), ids = groups.flatMap(g => g.events.map(e => e.id));
  const [full, menu, money] = ids.length ? await Promise.all([db.select('events', { cols: 'id,serve_time,pax,venue,venue_place,coordinator,sheet,kitchen', in: { id: ids } }),
    db.select('event_menu', { in: { event_id: ids }, order: [['sort']] }), contractOf(ids)]) : [[], [], {}];
  const F = Object.fromEntries(full.map(e => [e.id, e])), M = {};
  menu.forEach(m => (M[m.event_id] ||= []).push(m));
  const nm = m => m.dish_id ? (S.dishById[m.dish_id]?.name || 'Dish') : m.pack_id ? (S.packs?.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : (m.custom_name || 'Item');
  const lineKey = m => (m.course || '') + '|' + nm(m).toLowerCase() + '|' + (m.qty ?? '') + '|' + (m.servings ?? '');
  const facts = e => { const f = F[e.id] || {}, s = f.sheet || {}; return [['Serve time', e.serve_time ? fmtClock(e.serve_time) : ''], ['Guests', e.pax || ''], ['Venue', e.venue || f.venue || f.venue_place || ''],
    ['Contact', [s.contact, s.mobile].filter(Boolean).join(' · ')], ['Coordinator', f.coordinator || s.coord || ''], ['Package', s.pkg || ''], ['Setup', s.setup || ''], ['Allergies', s.allergy || ''], ['Special', s.special || ''],
    ...(e.id in money ? [['Contract price', money[e.id] != null ? peso(money[e.id]) : '']] : [])]; };
  const preview = (e, g) => {
    const others = g.events.filter(x => x.id !== e.id), mine = M[e.id] || [], otherKeys = new Set(others.flatMap(o => (M[o.id] || []).map(lineKey)));
    const of = others.map(facts), rows = facts(e).filter(([k, v]) => v || of.some(o => (o.find(x => x[0] === k) || [])[1]));
    const courses = [...new Set(mine.map(m => m.course || 'Other'))].sort((a, b) => courseRank(a) - courseRank(b));
    const myKeys = new Set(mine.map(lineKey)), lost = o => (M[o.id] || []).filter(m => !myKeys.has(lineKey(m))).map(nm);
    const keepLines = others.map(o => { const lk = linkTxt(o.links), om = (M[o.id] || []).length; const moved = lk.filter(t => !/menu line/.test(t));
      return `${esc(o.ref)} is removed.${moved.length ? ' Its ' + esc(moved.join(', ')) + ' move here.' : ''}${om ? (mine.length ? ` Its ${om} menu line${om > 1 ? 's are' : ' is'} dropped: this copy keeps its own menu.${lost(o).length ? ` <span class="bad-t">Not on this copy and would be lost: ${esc(lost(o).join(', '))}.</span>` : ''}` : ` Its ${om} menu line${om > 1 ? 's move' : ' moves'} here.`) : ''}`; }).join(' ');
    return `<div class="dup-pv" role="region" aria-label="Preview of ${esc(e.ref)}"><div class="dup-pv-h">Preview · ${esc(e.ref)}</div>
      <table class="dup-f">${rows.map(([k, v]) => { const diff = of.some(o => ((o.find(x => x[0] === k) || [])[1] || '') !== (v || '')); return `<tr class="${diff ? 'diff' : ''}"><th>${k}</th><td>${v ? esc(String(v)) : '<span class="mut">—</span>'}${diff ? ' <em>differs</em>' : ''}</td></tr>`; }).join('')}</table>
      <div class="dup-pv-s">Menu · ${mine.length} line${mine.length === 1 ? '' : 's'}</div>
      ${mine.length ? courses.map(c => `<div class="dup-c"><span>${esc(c)}</span><div>${mine.filter(m => (m.course || 'Other') === c).map(m => `<div class="${otherKeys.has(lineKey(m)) ? '' : 'only'}">${esc(nm(m))}${m.qty ? ' × ' + fq(m.qty) : ''}${m.note ? ` <span class="mut">(${esc(m.note)})</span>` : ''}${otherKeys.has(lineKey(m)) ? '' : ' <em>only here</em>'}</div>`).join('')}</div></div>`).join('') : '<p class="mut small">No menu yet.</p>'}
      <div class="dup-pv-s">What happens</div>
      <p class="dup-if keep"><b>Keep this one:</b> ${keepLines}</p>
      <p class="dup-if del"><b>Delete:</b> ${esc(e.ref)}${mine.length ? ` and its ${mine.length} menu line${mine.length > 1 ? 's' : ''}` : ''} ${mine.length ? 'are' : 'is'} deleted. A full copy is kept in Activity.${(e.links?.payments || e.links?.requests || e.links?.orders || e.links?.stock) ? ' <span class="bad-t">It has money or purchases attached, so the app will refuse: use Keep instead.</span>' : ''}</p></div>`;
  };
  return `<div class="row"><a href="#/c/events" class="back">‹ Events</a></div><h1>Duplicate events</h1>
    <p class="lede">Events on the same day for the same client. Hover a copy (or tap Preview on a phone) to see its details, its menu and what Keep or Delete would do. Lines and details that differ are marked.</p>
    ${groups.length ? groups.map(g => `<section class="card dup-g"><h2>${esc(g.who)} · ${esc(fmtD(g.date))}</h2><div class="dup-row">${g.events.map(e => {
      const lk = linkTxt(e.links), others = g.events.filter(x => x.id !== e.id).map(x => x.id).join(',');
      return `<div class="dup-ev" tabindex="0"><div class="row"><a href="#/c/event/${e.id}"><b>${esc(e.ref)}</b></a><span class="sp"></span>${chip(EVENT_STATUS[e.status] || e.status, statusTone(e.status))}</div>
        <div class="small">${esc([KIND[e.kind], e.serve_time ? fmtClock(e.serve_time) : '', e.pax ? e.pax + ' guests' : '', e.venue].filter(Boolean).join(' · ') || '—')}</div>
        <div class="small mut">${esc(e.title || '')}${e.ops_id ? ' · moved from /ops' : ''} · made ${esc(fmtT(e.created_at))}</div>
        <div class="small dup-l">${lk.length ? 'Has ' + esc(lk.join(', ')) : '<span class="mut">Nothing attached</span>'}</div>
        <div class="row mt"><button class="pri dup-keep" data-act="evKeep" data-keep="${e.id}" data-drop="${others}" data-ref="${esc(e.ref)}">Keep this one</button>
          <button class="ghost danger dup-del" data-act="evDelete" data-id="${e.id}" data-ref="${esc(e.ref)}" data-back="dups">Delete</button><span class="sp"></span><button class="lnk dup-pvbtn" data-act="dupPv">Preview</button></div>
        ${preview(e, g)}</div>`; }).join('')}</div></section>`).join('')
      : '<div class="card"><b>No duplicates found.</b> <span class="mut">Checked events from the last 60 days onward.</span></div>'}`;
};
ACT.dupPv = el => { const c = el.closest('.dup-ev'); c.classList.toggle('pv-open'); el.textContent = c.classList.contains('pv-open') ? 'Hide preview' : 'Preview'; };
ACT.evKeep = async el => {
  const drop = el.dataset.drop.split(',').filter(Boolean);
  if (!confirm(`Keep ${el.dataset.ref} and merge the other ${drop.length > 1 ? drop.length + ' copies' : 'copy'} into it? The other copy is removed. This can't be undone from the app.`)) return;
  for (const d of drop) await db.rpc('event_merge', { p_drop: d, p_keep: el.dataset.keep });
  toast(`Merged into ${el.dataset.ref}`); refresh();
};
ACT.evDelete = async el => {
  if (!confirm(`Delete ${el.dataset.ref}? Its menu and checklists go with it. This can't be undone from the app.`)) return;
  try { await db.rpc('event_delete', { p_event: el.dataset.id, p_reason: null }); toast(`${el.dataset.ref} deleted`); el.dataset.back ? refresh() : go('#/c/events'); }
  catch (err) { toast(err.message, true); }
};

/* ================= RESERVATIONS + the floor's day (waiters see it without prices) ================= */
const RES_STATUS = { tentative: ['Tentative', 'warn'], confirmed: ['Confirmed', 'ok'], seated: ['Seated', 'info'], done: ['Done', 'mut'], no_show: ['No-show', 'bad'], cancelled: ['Cancelled', 'mut'] };
const RES_AREAS = ['Dining area', 'Private room', 'Whole restaurant (exclusive)', 'Take-out / pick-up', 'Delivery'];
const resEditor = () => isAdmin() || can('restaurant', 'manager', 'cashier', 'finance') || can('restaurant', 'event_specialist') || can('catering', 'event_specialist');   // event specialists in either workspace take reservations too
const resViewer = () => member('restaurant') || can('catering', 'waiter', 'manager', 'event_specialist', 'coordinator');
const resFloor = () => resEditor() || can('restaurant', 'waiter', 'staff');
const waiterOnly = () => !isAdmin() && (S.me?.roles || []).length > 0 && (S.me.roles || []).every(r => r.role === 'waiter');
function resCard(r, ed) {
  const [sl, st] = RES_STATUS[r.status] || [r.status, ''];
  const time = r.time_in ? (r.time_out ? 'until ' + fmtClock(r.time_out) : '') : 'Time TBC';
  return `<article class="rs rs-${r.status}"><div class="rs-top"><div class="rs-time"><b>${esc(r.time_in ? fmtClock(r.time_in) : '—')}</b><small>${r.pax ? r.pax + ' pax' : ''}</small></div>
    <div class="rs-who"><h3>${esc(r.guest)}</h3><span class="small mut">${esc([r.area, r.table_no ? 'table ' + r.table_no : '', r.occasion, time].filter(Boolean).join(' · '))}</span></div>${chip(sl, st)}</div>
    ${r.allergy ? `<div class="rn-late soft">Allergy: ${esc(r.allergy)}</div>` : ''}
    ${[['Pre-order', r.preorder], ['Setup', r.setup], ['Notes', r.note], ...(ed ? [['Contact', r.contact], ['Down payment', r.downpayment != null ? peso(r.downpayment) : ''], ['Hold until', r.status === 'tentative' && r.hold_until ? fmtD(r.hold_until) : '']] : [])]
      .filter(([, v]) => v).map(([k, v]) => `<div class="rs-f"><span>${k}</span><p>${esc(v)}</p></div>`).join('')}
    <div class="rn-act">${resFloor() && ['tentative', 'confirmed'].includes(r.status) ? `<button class="pri" data-act="resMark" data-id="${r.id}" data-s="seated">Guests arrived</button><button class="ghost" data-act="resMark" data-id="${r.id}" data-s="no_show">No-show</button>` : ''}
      ${resFloor() && r.status === 'seated' ? `<button class="ghost" data-act="resMark" data-id="${r.id}" data-s="done">Done</button>` : ''}
      ${ed ? `<a class="lnk" href="#/reservations/edit/${r.id}">Edit</a>` : ''}<span class="sp"></span><span class="small mut">${esc(r.ref)}</span></div></article>`;
}
routes.reservations = async arg => {
  if (!resViewer()) return '<div class="card">Reservations are for the restaurant and service team.</div>';
  const [a0, a1] = (arg || '').split('/');
  if (a0 === 'new' || a0 === 'edit') return resForm(a0 === 'edit' ? a1 : null);
  const t = today(), d = /^\d{4}-\d{2}-\d{2}$/.test(a0 || '') ? a0 : t, week = a0 === 'week';
  const from = week ? t : d, to = week ? addDays(t, 6) : d;
  const x = await db.rpc('service_day', { p_from: from, p_to: to }), ed = x.editor;
  const live = x.reservations.filter(r => r.status !== 'cancelled'), pax = live.reduce((s, r) => s + num(r.pax), 0);
  const byDay = list => week ? [...new Set(list.map(i => i.res_date || i.date))].map(dd => [dd, list.filter(i => (i.res_date || i.date) === dd)]) : [[d, list]];
  clearTimeout(S.resTimer); S.resTimer = setTimeout(() => { if (location.hash.startsWith('#/reservations') && !location.hash.includes('/edit') && !location.hash.includes('/new')) refresh(); }, 60000);
  return `<div class="row"><h1>Reservations</h1><span class="sp"></span>${ed ? '<a class="btn pri" href="#/reservations/new">New reservation</a>' : ''}</div>
    <div class="seg">${[[t, 'Today'], [addDays(t, 1), 'Tomorrow'], ['week', 'Next 7 days']].map(([k, l]) => `<a href="#/reservations/${k}" class="${(week ? 'week' : d) === k ? 'on' : ''}">${l}</a>`).join('')}
      <label class="rn-date"><input type="date" value="${d}" data-resdate></label></div>
    <p class="small mut">${week ? 'Today to ' + esc(fmtD(to)) : esc(fmtLong(d))} · ${live.length} reservation${live.length === 1 ? '' : 's'}${pax ? ', ' + pax + ' guests' : ''} · ${x.events.length} catering event${x.events.length === 1 ? '' : 's'}</p>
    <h2 class="rs-h">Restaurant</h2>
    ${x.reservations.length ? byDay(x.reservations).map(([dd, l]) => (week ? `<h3 class="rs-day">${esc(fmtLong(dd))}</h3>` : '') + l.map(r => resCard(r, ed)).join('')).join('') : '<div class="card mut">No reservations.</div>'}
    <h2 class="rs-h">Catering events</h2>
    ${x.events.length ? byDay(x.events).map(([dd, l]) => (week ? `<h3 class="rs-day">${esc(fmtLong(dd))}</h3>` : '') + l.map(e => `<article class="rs rs-ev"><div class="rs-top"><div class="rs-time"><b>${esc(e.time ? fmtClock(e.time) : '—')}</b><small>${e.pax ? e.pax + ' pax' : ''}</small></div>
      <div class="rs-who"><h3>${esc(e.client)}</h3><span class="small mut">${esc([KIND[e.kind], e.type, e.venue].filter(Boolean).join(' · '))}</span></div>${chip(EVENT_STATUS[e.status] || e.status, statusTone(e.status))}</div>
      ${e.allergy ? `<div class="rn-late soft">Allergy: ${esc(e.allergy)}</div>` : ''}
      ${[['Call time', e.call], ['Staff', e.staff], ['Table setup', e.setup]].filter(([, v]) => v).map(([k, v]) => `<div class="rs-f"><span>${k}</span><p>${esc(v)}</p></div>`).join('')}
      ${member('catering') ? `<div class="rn-act"><a class="lnk" href="#/c/event/${e.id}">Event details</a></div>` : ''}</article>`).join('')).join('') : '<div class="card mut">No catering events.</div>'}`;
};
// Other reservations on the same day that already have a table (a hint, not a block)
async function resBusyHtml(d, id) {
  if (!d) return '';
  const l = (await db.select('reservations', { eq: { res_date: d } }).catch(() => [])).filter(x => x.id !== id && x.table_no && RES_LIVE.concat('seated').includes(x.status));
  return l.length ? 'Same day: ' + l.map(x => `table ${esc(x.table_no)} for ${esc(x.guest)}${x.time_in ? ' at ' + esc(fmtClock(x.time_in)) : ''}`).join(' · ') : '';
}
document.addEventListener('click', e => { const b = e.target.closest('[data-rtbl]'); if (!b) return; const f = b.closest('form'), i = f.table_no;
  let l = resTables(i.value).length ? String(i.value).split(/\s*(?:,|&|\/|\band\b|\+)\s*/i).filter(Boolean) : [];
  const k = tblKey(b.dataset.rtbl), has = l.some(x => tblKey(x) === k);
  l = has ? l.filter(x => tblKey(x) !== k) : [...l, b.dataset.rtbl]; i.value = l.join(', ').slice(0, 40); b.classList.toggle('on', !has); i.dispatchEvent(new Event('input', { bubbles: true })); });
document.addEventListener('change', async e => { if (e.target.name === 'res_date' && e.target.closest('form[data-form="res"]')) { const x = e.target.closest('form').querySelector('[data-resbusy]'); if (x) x.innerHTML = await resBusyHtml(e.target.value, e.target.closest('form').dataset.id); } });
document.addEventListener('input', e => { if (e.target.matches('[data-restbl]')) { const k = resTables(e.target.value); e.target.closest('form').querySelectorAll('[data-rtbl]').forEach(b => b.classList.toggle('on', k.includes(tblKey(b.dataset.rtbl)))); } });
async function resForm(id) {
  if (!resEditor()) return '<div class="card">Only the cashier, managers and the owner take reservations.</div>';
  const r = id ? (await db.select('reservations', { eq: { id } }))[0] : { res_date: today(), status: 'tentative', area: RES_AREAS[0] };
  if (!r) return '<div class="card">Reservation not found.</div>';
  const v = k => esc(r[k] ?? ''), tm = k => esc((r[k] || '').slice(0, 5));
  const all = await floorLoad().catch(() => null), lay = await floorActive();
  const tbls = (all || []).filter(t => isTbl(t) && (t.layout || 'Default') === lay);
  const mine = resTables(r.table_no), tblPick = tbls.map(t => `<button type="button" class="rs-t${mine.includes(tblKey(t.label)) ? ' on' : ''}" data-rtbl="${esc(t.label)}">${esc(t.label)}</button>`).join('');
  const busy = await resBusyHtml(r.res_date, id);
  return `<div class="row"><a href="#/reservations/${r.res_date || ''}" class="back">‹ Reservations</a></div><h1>${id ? 'Edit ' + esc(r.ref) : 'New reservation'}</h1>
    <form class="card" data-form="res" data-id="${id || ''}">
      <div class="grid"><label>Guest / company<input name="guest" required maxlength="120" value="${v('guest')}"></label><label>Contact no.<input name="contact" maxlength="60" value="${v('contact')}"></label></div>
      <div class="grid"><label>Date<input name="res_date" type="date" required value="${v('res_date')}"></label><label>Time in<input name="time_in" type="time" value="${tm('time_in')}"></label><label>Time out<input name="time_out" type="time" value="${tm('time_out')}"></label><label>Guests (pax)<input name="pax" type="number" min="1" value="${v('pax')}"></label></div>
      <div class="grid"><label>Area<select name="area">${[...new Set([...RES_AREAS, r.area].filter(Boolean))].map(a => opt(a, a, a === r.area)).join('')}</select></label><label>Table(s)<input name="table_no" maxlength="40" value="${v('table_no')}" placeholder="Tap below, or type" data-restbl></label><label>Occasion<input name="occasion" maxlength="80" value="${v('occasion')}" placeholder="Birthday, meeting…"></label></div>
      ${tblPick ? `<div class="rs-pick"><span class="small mut">Tap to choose the table(s). It's a reminder for the cashier on the day; the table isn't blocked.</span><div class="rs-tbls">${tblPick}</div><div class="small" data-resbusy>${busy}</div></div>` : ''}
      <div class="grid"><label>Status<select name="status">${Object.entries(RES_STATUS).map(([k, [l]]) => opt(k, l, k === r.status)).join('')}</select></label><label>Hold until (if tentative)<input name="hold_until" type="date" value="${v('hold_until')}"></label><label>Down payment (₱)<input name="downpayment" type="number" min="0" step="0.01" value="${v('downpayment')}"></label></div>
      <label>Food &amp; drinks pre-order<textarea name="preorder" rows="3" maxlength="2000" placeholder="Item and quantity, serve time">${v('preorder')}</textarea></label>
      <div class="grid"><label>Setup &amp; requests<textarea name="setup" rows="2" maxlength="1000" placeholder="Table setup, cake, decor, sound">${v('setup')}</textarea></label><label>Allergies<textarea name="allergy" rows="2" maxlength="300">${v('allergy')}</textarea></label></div>
      <label>Notes<textarea name="note" rows="2" maxlength="1000">${v('note')}</textarea></label>
      <p class="small mut">A booking is confirmed only after the down payment is received. Waiters see everything here except the contact number and the down payment.</p>
      <div class="row end"><button class="pri">${id ? 'Save' : 'Add reservation'}</button></div></form>`;
}
FORMS.res = async (f, el) => {
  const row = { guest: f.guest.trim(), contact: f.contact || null, res_date: f.res_date, time_in: f.time_in || null, time_out: f.time_out || null, pax: f.pax ? Math.round(num(f.pax)) : null,
    area: f.area, table_no: f.table_no || null, occasion: f.occasion || null, status: f.status, hold_until: f.hold_until || null, downpayment: f.downpayment === '' ? null : num(f.downpayment),
    preorder: f.preorder || null, setup: f.setup || null, allergy: f.allergy || null, note: f.note || null };
  if (row.status === 'confirmed' && !row.downpayment && !confirm('Mark as confirmed without a down payment?')) return;
  if (el.dataset.id) await db.update('reservations', row, { id: el.dataset.id }); else await db.insert('reservations', row);
  toast(el.dataset.id ? 'Saved' : 'Reservation added'); go('#/reservations/' + row.res_date);
};
ACT.resMark = async el => { await db.rpc('reservation_mark', { p_id: el.dataset.id, p_status: el.dataset.s }); toast({ seated: 'Marked as arrived', done: 'Done', no_show: 'Marked as no-show' }[el.dataset.s]); refresh(); };
document.addEventListener('change', e => { if (e.target.matches('[data-resdate]') && e.target.value) go('#/reservations/' + e.target.value); });
async function homeRes() {
  if (!resViewer()) return '';
  try {
    const x = await db.rpc('service_day', { p_from: today(), p_to: today() }), l = x.reservations.filter(r => !['cancelled', 'done', 'no_show'].includes(r.status));
    if (!l.length && !waiterOnly()) return '';
    return `<section class="hw-panel"><div class="hp-h"><h2>Reservations today</h2>${l.length ? `<span class="hp-n hp-dark">${l.length}</span>` : ''}<span class="sp"></span><a class="hp-a" href="#/reservations">Open</a></div>
      ${l.length ? l.slice(0, 6).map(r => `<a class="pk-nl" href="#/reservations"><span class="rn-mini">${r.time_in ? esc(fmtClock(r.time_in)) : '—'}</span><span><b>${esc(r.guest)}</b><small>${esc([r.pax ? r.pax + ' pax' : '', r.area, (RES_STATUS[r.status] || [])[0]].filter(Boolean).join(' · '))}</small></span></a>`).join('')
        : '<div class="hp-empty"><div><b>No reservations today</b><small>Walk-ins only so far.</small></div></div>'}</section>`;
  } catch (e) { return ''; }
}

/* ================= AUTO-SAVE: what you type is kept on this phone as you type, and put back after an update, reload or crash.
   The event sheet details also save online a few seconds after typing stops (same as /ops). ================= */
const DRAFT = { pre: 'rom-draft|', days: 7, timers: new Map(), skip: null };
const draftKey = form => `${DRAFT.pre}${S.user?.id || ''}|${location.hash.replace(/^#\/?/, '')}|${form.dataset.form}|${form.dataset.id || ''}`;
const draftable = form => form?.dataset?.form && form.dataset.form !== 'none' && !form.dataset.nodraft && !form.querySelector('input[type=password]') && form.closest('#main');
function draftFields(form) {
  return [...form.elements].filter(el => el.name && !['password', 'file', 'hidden', 'submit', 'button', 'reset'].includes(el.type) && !el.disabled);
}
function draftValues(form) {
  const v = {};
  for (const el of draftFields(form)) {
    if (el.type === 'checkbox') v[`cb:${el.name}:${el.value}`] = el.checked;
    else if (el.type === 'radio') { if (el.checked) v[`rd:${el.name}`] = el.value; }
    else if (el.multiple) v[el.name] = [...el.selectedOptions].map(o => o.value);
    else v[el.name] = el.value;
  }
  return v;
}
function draftWrite(form) {
  if (!draftable(form)) return;
  try {
    const now = draftValues(form), base = form._draftBase || {};
    const changed = Object.keys(now).some(k => JSON.stringify(now[k]) !== JSON.stringify(base[k]));
    if (changed) localStorage.setItem(draftKey(form), JSON.stringify({ at: Date.now(), v: now }));
    else localStorage.removeItem(draftKey(form));
  } catch (e) {}
}
const draftClear = form => { try { localStorage.removeItem(draftKey(form)); } catch (e) {} form.querySelector('.draft-bar')?.remove(); };
function draftFlushAll() { document.querySelectorAll('#main form[data-form]').forEach(f => { clearTimeout(DRAFT.timers.get(f)); draftWrite(f); }); }
// After every screen is drawn: remember the saved values, then put back any unsaved typing
function draftRestore() {
  document.querySelectorAll('#main form[data-form]').forEach(form => {
    if (!draftable(form)) return;
    form._draftBase = draftValues(form);
    let d; try { d = JSON.parse(localStorage.getItem(draftKey(form)) || 'null'); } catch (e) { d = null; }
    if (!d?.v) return;
    if (Date.now() - d.at > DRAFT.days * 864e5) { draftClear(form); return; }
    let n = 0;
    for (const el of draftFields(form)) {
      const k = el.type === 'checkbox' ? `cb:${el.name}:${el.value}` : el.type === 'radio' ? `rd:${el.name}` : el.name;
      if (!(k in d.v)) continue;
      const want = d.v[k];
      if (el.type === 'checkbox') { if (el.checked !== want) { el.checked = want; n++; el.dispatchEvent(new Event('change', { bubbles: true })); } }
      else if (el.type === 'radio') { if ((el.value === want) !== el.checked) { el.checked = el.value === want; n++; el.dispatchEvent(new Event('change', { bubbles: true })); } }
      else if (el.multiple) { [...el.options].forEach(o => o.selected = want.includes(o.value)); n++; }
      else if (el.value !== want) {
        if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === want)) continue;
        el.value = want; n++; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    if (!n) { draftClear(form); return; }
    form.closest('details')?.setAttribute('open', '');
    if (current === 'c/event') EVW.dirty = true;
    const online = form.dataset.form === 'evSheet';
    form.insertAdjacentHTML('afterbegin', `<div class="draft-bar"><span>Your unsaved typing from ${esc(clockOf(new Date(d.at).toISOString()))} was put back.${online ? ' It saves online in a few seconds.' : ' Tap Save when ready.'}</span><button type="button" class="lnk" data-act="draftDiscard">Discard it</button></div>`);
    if (online) autoSaveSoon(form, 1500);
  });
}
document.addEventListener('input', e => {
  const form = e.target.closest?.('#main form[data-form]'); if (!draftable(form) || !e.isTrusted) return;
  clearTimeout(DRAFT.timers.get(form)); DRAFT.timers.set(form, setTimeout(() => draftWrite(form), 300));
  if (form.dataset.form === 'evSheet') autoSaveSoon(form);
});
document.addEventListener('change', e => { const form = e.target.closest?.('#main form[data-form]'); if (draftable(form) && e.isTrusted) { draftWrite(form); if (form.dataset.form === 'evSheet') autoSaveSoon(form); } });
window.addEventListener('pagehide', draftFlushAll);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') draftFlushAll(); });
ACT.draftDiscard = async el => { const form = el.closest('form'); draftClear(form); if (current === 'c/event') EVW.dirty = false; await refresh(); toast('Discarded'); };

// Event sheet details: save online 3 seconds after typing stops, without reloading the page
const AUTO = { timers: new Map() };
function autoSaveSoon(form, ms = 3000) {
  clearTimeout(AUTO.timers.get(form));
  autoStatus(form, 'Unsaved changes, saving…');
  AUTO.timers.set(form, setTimeout(() => autoSaveSheet(form), ms));
}
function autoStatus(form, txt, bad) {
  let s = form.querySelector('.autosave'); if (!s) { form.insertAdjacentHTML('beforeend', '<p class="autosave small"></p>'); s = form.querySelector('.autosave'); }
  s.textContent = txt; s.classList.toggle('bad-t', !!bad);
}
async function autoSaveSheet(form) {
  if (!form.isConnected) return;
  if (form._saving) return autoSaveSoon(form, 1500);
  form._saving = true;
  const rev = JSON.stringify(draftValues(form));
  try {
    const [ev] = await db.select('events', { eq: { id: form.dataset.id } });
    if (await overwriteCheck(form, ev, 'sheet')) { autoStatus(form, 'Not saved: someone else changed this event. Choose a version above.', true); return; }
    const f = formData(form);
    const keys = ['contact', 'mobile', 'email', 'source', 'call', 'pull', 'coord', 'pkg', 'motif', 'setup', 'staff', 'equip', 'fulfil', 'allergy', 'special', 'approvedOn', 'preparedBy'];
    const sheet = { ...(ev?.sheet || {}) }; keys.forEach(k => { if (k in f) { const x = String(f[k] ?? '').trim(); if (x) sheet[k] = x; else delete sheet[k]; } });
    await db.update('events', { sheet }, { id: form.dataset.id });
    const [after] = await db.select('events', { cols: 'updated_at', eq: { id: form.dataset.id } }).catch(() => []);
    if (EVW.id === form.dataset.id && EVW.snap) { EVW.snap.sheet = sheet; if (after?.updated_at) EVW.at = after.updated_at; }
    if (JSON.stringify(draftValues(form)) === rev) {      // nothing typed while saving
      form._draftBase = draftValues(form); draftClear(form); EVW.dirty = false;
      autoStatus(form, 'Saved online ' + clockOf(new Date().toISOString()));
    } else autoSaveSoon(form, 1500);
  } catch (e) { draftWrite(form); autoStatus(form, 'Not saved online yet (' + (e.message || 'offline') + '). Kept on this phone; trying again.', true); autoSaveSoon(form, 15000); }
  finally { form._saving = false; }
}

/* ================= UTILITY: non-food supplies, equipment counts and breakage, cleaning checklists ================= */
const NONFOOD_CATS = ['Cleaning', 'Disposables & packaging', 'Paper & tissue', 'LPG & fuel', 'Kitchen supplies', 'Office & others'];
const onlyRole = role => !isAdmin() && (S.me?.roles || []).length > 0 && (S.me.roles || []).every(r => r.role === role);
const utilityOnly = () => onlyRole('utility');
const onCallOnly = () => onlyRole('on_call');
const equipTeamWs = ws => isAdmin() || (ws === 'catering' ? can('catering', 'manager', 'event_specialist', 'coordinator', 'storekeeper', 'head_chef', 'chef', 'driver', 'utility') : can('restaurant', 'manager', 'storekeeper', 'head_chef', 'chef', 'utility'));
const equipBoss = ws => isAdmin() || can(ws, 'manager', 'head_chef', 'storekeeper');
const supplyStaff = ws => isAdmin() || can(ws, 'utility', 'storekeeper', 'manager');
const cleanBoss = ws => isAdmin() || can(ws, 'manager', 'head_chef');

// Supplies: non-food on hand against par, no prices
routes['c/supplies'] = async () => {
  const ws = WS(); if (!(isAdmin() || member(ws))) return '<div class="card">Supplies are for the team of this store.</div>';
  const [rows, counts] = await Promise.all([db.rpc('supplies_status', { p_ws: ws }), db.select('stock_counts', { eq: { ws, scope: 'nonfood' }, order: [['counted_at', false]], limit: 5 }).catch(() => [])]);
  const low = rows.filter(r => r.par != null && num(r.par) > 0 && num(r.on_hand) < num(r.par)), cats = [...new Set(rows.map(r => r.category))];
  const open = counts.find(c => c.status === 'open'), mayAdd = isAdmin() || can(ws, 'manager', 'storekeeper', 'purchaser', 'chef');
  return `<div class="row"><h1>Supplies</h1><span class="sp"></span>${supplyStaff(ws) ? (open ? `<a class="btn pri" href="#/${P()}/count/${open.id}">Continue the count</a>` : `<button class="pri" data-act="supplyCount">Count supplies</button>`) : ''}</div>
    <p class="lede">Non-food supplies for the ${ws === 'restaurant' ? 'restaurant' : 'catering'} store: cleaning, disposables and packaging, paper and tissue, LPG and fuel. Count them, then request what is below par.</p>
    <div class="kpis"><div class="kpi"><span>Supplies</span><b>${rows.length}</b></div><div class="kpi ${low.length ? 'warn' : ''}"><span>Below par</span><b>${low.length}</b></div><div class="kpi"><span>Last count</span><b>${counts.find(c => c.status === 'posted') ? esc(fmtD(counts.find(c => c.status === 'posted').counted_at.slice(0, 10))) : '—'}</b></div></div>
    ${low.length ? `<div class="alert warn"><b>${low.length} below par:</b> ${low.map(r => esc(r.name)).join(', ')}${supplyStaff(ws) ? ` <button class="ghost" data-act="supplyPr">Request them</button>` : ''}</div>` : ''}
    <input class="search" placeholder="Find a supply…" data-filter="#supTable tbody tr">
    <div class="card tw"><table id="supTable"><thead><tr><th>Supply</th><th class="n">On hand</th><th class="n">Par</th></tr></thead><tbody>
    ${cats.map(c => `<tr class="eq-cat"><td colspan="3">${esc(c)}</td></tr>${rows.filter(r => r.category === c).map(r => `<tr><td>${esc(r.name)}</td><td class="n ${r.par != null && num(r.on_hand) < num(r.par) ? 'warn-t' : ''}">${fq(r.on_hand)} ${esc(r.unit)}</td><td class="n">${r.par != null ? fq(r.par) : '<span class="mut">—</span>'}</td></tr>`).join('')}`).join('')}
    </tbody></table></div>
    <p class="small mut">Par levels are set by a manager on Store &amp; par. Supplies come in through receiving like any other item, and go out when issued from the store.</p>
    ${mayAdd ? `<form class="card" data-form="supplyNew"><h2>Add a supply</h2><div class="grid"><label>Name<input name="name" required maxlength="80" placeholder="e.g. Kitchen towel"></label>
      <label>Group<select name="category">${NONFOOD_CATS.map(c => opt(c, c)).join('')}</select></label><label>Counted in<input name="unit" required maxlength="20" placeholder="pc, L, pack, roll"></label></div>
      <div class="row end"><button class="pri">Add</button></div></form>` : ''}`;
};
ACT.supplyCount = async () => { const c = (await db.insert('stock_counts', { ws: WS(), scope: 'nonfood', counted_by: S.user.id }))[0]; go(`#/${P()}/count/${c.id}`); };
ACT.supplyPr = async () => { const r = await db.rpc('generate_supplies_pr', { p_ws: WS() }); if (!r.pr) { toast('Nothing is below par.'); return refresh(); } toast(`${r.pr}: ${r.lines} supplies to buy`); go(`#/${P()}/pr/${r.pr_id}`); };
FORMS.supplyNew = async f => {
  const name = f.name.trim().replace(/\s+/g, ' '); if (itemIdFromName(name)) return toast('An item with that name exists already.', true);
  await db.insert('items', { name, category: f.category, stock_unit: f.unit.trim(), purchase_unit: f.unit.trim(), units_per_purchase: 1, last_cost: 0 });
  await loadMaster(); toast('Added'); refresh();
};

// Equipment and smallwares, per workspace
routes['c/equipment'] = async () => {
  const ws = WS(); if (!(isAdmin() || member(ws))) return '<div class="card">Equipment is for the team of this workspace.</div>';
  const cat = ws === 'catering';
  const [st, open, brk] = await Promise.all([db.rpc('equipment_status', { p_ws: ws }), cat ? db.rpc('equipment_open') : [], db.select('equipment_breakage', { eq: { ws, status: 'open' }, order: [['reported_at', false]] })]);
  const edit = equipTeamWs(ws), boss = equipBoss(ws), byId = Object.fromEntries(st.map(q => [q.id, q]));
  const cats = [...new Set(st.map(q => q.category))];
  const miss = st.reduce((s, q) => s + num(q.missing), 0), out = st.reduce((s, q) => s + num(q.out_now), 0), broken = st.reduce((s, q) => s + num(q.broken), 0);
  const names = await namesOf(brk.map(b => b.reported_by));
  const cols = cat ? 6 : 4;
  return `<div class="row"><h1>Equipment</h1><span class="sp"></span>${edit ? `<a class="btn" href="#/${P()}/eqcount">Count equipment</a>` : ''}<a class="btn pri" href="#/${P()}/breakage">Report breakage</a></div>
    <p class="lede">${cat ? 'Chafing dishes, linens, utensils and boxes: how many we own, how many are out at events, what is broken and what never came back.' : 'Plates, glasses, cutlery, pans and linens: how many we own, what is broken, and what the last count found.'}</p>
    <div class="pd-sum"><div><b>${st.filter(q => q.active).length}</b><span>kinds of items</span></div>${cat ? `<div><b>${out}</b><span>out at events now</span></div>` : ''}<div><b class="${broken ? 'warn-t' : ''}">${broken}</b><span>broken, not yet replaced</span></div>${cat ? `<div><b class="${miss ? 'bad-t' : ''}">${miss}</b><span>missing after events</span></div>` : ''}</div>
    ${brk.length ? `<section class="card"><h2>Breakage reports</h2><div class="list">${brk.map(b => `<div class="li"><div class="li-main"><b>${esc(byId[b.equipment_id]?.name || 'Item')} × ${b.qty} ${b.kind === 'missing' ? 'missing' : 'broken'}</b>
        <span class="mut small">${esc([names[b.reported_by] || NAMES[b.reported_by] || '', fmtT(b.reported_at), b.note].filter(Boolean).join(' · '))}</span></div>
        ${b.photo ? `<button class="ghost" data-act="brkPhoto" data-id="${b.id}">Photo</button>` : ''}${boss ? `<button class="ghost" data-act="brkResolve" data-id="${b.id}" data-s="replaced" title="Bought again: we still own the same number">Replaced</button><button class="ghost danger" data-act="brkResolve" data-id="${b.id}" data-s="written_off" title="We now own fewer">Write off</button>` : ''}</div>`).join('')}</div></section>` : ''}
    ${cat && open.length ? `<section class="card"><h2>Not all back yet</h2><div class="list">${open.map(o => `<a class="li" href="#/c/event/${o.id}"><div class="li-main"><b>${esc(o.client)}</b><span class="mut small">${esc(fmtD(o.date))}${o.not_back ? ` · ${o.not_back} not checked in` : ''}${o.missing ? ` · ${o.missing} missing` : ''}</span></div>${o.missing ? chip('Missing', 'bad') : chip('Check in', 'warn')}</a>`).join('')}</div></section>` : ''}
    <input class="search" placeholder="Search…" data-filter="#eqTable tbody tr">
    <div class="card tw"><table id="eqTable"><thead><tr><th>Item</th><th class="n">We own</th>${cat ? '<th class="n">Out now</th><th class="n">Booked ahead</th>' : ''}<th class="n">Broken</th><th class="n">Last count</th></tr></thead><tbody>
    ${cats.map(c => `<tr class="eq-cat"><td colspan="${cols}">${esc(c)}</td></tr>${st.filter(q => q.category === c && q.active).map(q => { const lc = q.last_count, exp = num(q.owned) - num(q.out_now) - num(q.broken), short = lc && num(lc.n) < exp;
      return `<tr><td>${esc(q.name)}${(q.where_now || []).length ? `<div class="small mut">${q.where_now.slice(0, 3).map(w => `<a href="#/c/event/${w.event_id}">${esc(w.client)}</a> ${esc(fmtD(w.date))}`).join(' · ')}</div>` : ''}</td>
      <td class="n">${boss ? `<input class="qty" type="number" min="0" value="${q.owned}" data-eqown="${q.id}">` : q.owned}</td>${cat ? `<td class="n">${q.out_now || '—'}</td><td class="n ${q.owned && num(q.booked) > q.owned ? 'bad-t' : ''}">${q.booked || '—'}</td>` : ''}
      <td class="n ${q.broken ? 'warn-t' : ''}">${q.broken || '—'}</td><td class="n ${short ? 'bad-t' : ''}" title="${lc ? 'Counted ' + esc(fmtT(lc.at)) + (short ? ' · ' + (exp - num(lc.n)) + ' fewer than expected' : '') : ''}">${lc ? fq(lc.n) : '—'}</td></tr>`; }).join('')}`).join('')}
    </tbody></table></div>
    <p class="small mut">Last count in red = fewer found than we own${cat ? ', minus what is out at events and' : ', minus'} what is reported broken. Report it, or ask who had them last.</p>
    ${boss ? `<form class="card" data-form="eqNew"><h2>Add equipment</h2><div class="grid"><label>Name<input name="name" required maxlength="80" placeholder="${cat ? 'e.g. Chafing dish (half size)' : 'e.g. Dessert plate'}"></label>
      <label>Group<input name="category" list="eqcats" maxlength="40" placeholder="${cat ? 'Buffet, Linens…' : 'Plates and bowls, Kitchen…'}"><datalist id="eqcats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label><label>We own<input name="owned" type="number" min="0" value="0"></label></div>
      <div class="row end"><button class="pri">Add</button></div></form>` : ''}`;
};
FORMS.eqNew = async f => { await db.insert('equipment', { ws: WS(), name: f.name.trim(), category: (f.category || 'Other').trim() || 'Other', owned: Math.max(0, Math.round(num(f.owned))) }); toast('Added'); refresh(); };
ACT.brkResolve = async el => {
  if (el.dataset.s === 'written_off' && !confirm('Write it off? We will own fewer of this item from now on.')) return;
  await db.rpc('breakage_resolve', { p_id: el.dataset.id, p_status: el.dataset.s }); toast(el.dataset.s === 'replaced' ? 'Marked replaced' : 'Written off'); refresh();
};
ACT.brkPhoto = async el => {
  const [b] = await db.select('equipment_breakage', { cols: 'photo', eq: { id: el.dataset.id } }); if (!b?.photo) return toast('No photo', true);
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<div class="card"><div class="row"><h2>Breakage photo</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div><img src="${b.photo}" alt="" style="width:100%;border-radius:10px"></div>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.dataset.close !== undefined || ev.target === box) box.remove(); });
};
routes['c/eqcount'] = async () => {
  const ws = WS(); if (!equipTeamWs(ws)) return '<div class="card">Counting equipment is for the utility, kitchen and store team.</div>';
  const st = (await db.rpc('equipment_status', { p_ws: ws })).filter(q => q.active), cats = [...new Set(st.map(q => q.category))];
  return `<div class="row"><a href="#/${P()}/equipment" class="back">‹ Equipment</a></div><h1>Count equipment</h1>
    <p class="lede">Count what is here now${ws === 'catering' ? ' (not what is out at events)' : ''}. Leave a line blank if you didn't count it.</p>
    <form class="card" data-form="eqCount"><input class="search" placeholder="Find…" data-filter=".eqc-row">
    ${cats.map(c => `<h3>${esc(c)}</h3>${st.filter(q => q.category === c).map(q => `<div class="eqc-row mline"><span>${esc(q.name)}</span><span class="sp"></span><input name="c_${q.id}" type="number" inputmode="numeric" min="0" step="1" class="qty"></div>`).join('')}`).join('')}
    <label class="mt">Note<input name="note" maxlength="300" placeholder="e.g. 3 glasses chipped, set aside"></label>
    <div class="row end sticky"><button class="pri">Save count</button></div></form>`;
};
FORMS.eqCount = async f => {
  const lines = Object.entries(f).filter(([k, v]) => k.startsWith('c_') && v !== '').map(([k, v]) => ({ equipment_id: k.slice(2), counted: Math.max(0, Math.round(num(v))) }));
  if (!lines.length) return toast('Enter at least one count.', true);
  const c = (await db.insert('equipment_counts', { ws: WS(), note: f.note || null }))[0];
  await db.insert('equipment_count_lines', lines.map(l => ({ ...l, count_id: c.id })));
  toast(`${lines.length} items counted`); go(`#/${P()}/equipment`);
};
routes['c/breakage'] = async () => {
  const ws = WS(), st = (await db.rpc('equipment_status', { p_ws: ws })).filter(q => q.active);
  const evs = ws === 'catering' ? await db.select('events', { cols: 'id,ref,title,event_date', gte: { event_date: addDays(today(), -14) }, lte: { event_date: addDays(today(), 1) }, order: [['event_date', false]] }).catch(() => []) : [];
  return `<div class="row"><a href="#/${P()}/equipment" class="back">‹ Equipment</a></div><h1>Report breakage</h1>
    <p class="lede">Broken or missing plates, glasses, pans, chafing dishes, linens. Report it the same day, with a photo if you can.</p>
    <form class="card" data-form="brkNew"><div class="grid"><label>Item<select name="eq" required>${opt('', 'Choose…')}${[...new Set(st.map(q => q.category))].map(c => `<optgroup label="${esc(c)}">${st.filter(q => q.category === c).map(q => opt(q.id, q.name)).join('')}</optgroup>`).join('')}</select></label>
      <label>How many<input name="qty" type="number" min="1" max="500" value="1" required></label><label>What happened<select name="kind">${opt('broken', 'Broken')}${opt('missing', 'Missing')}</select></label>
      ${evs.length ? `<label>At an event (optional)<select name="event">${opt('', '—')}${evs.map(e => opt(e.id, `${fmtD(e.event_date)} · ${e.title || e.ref}`)).join('')}</select></label>` : ''}</div>
      <label>Note<input name="note" maxlength="300" placeholder="e.g. dropped while washing"></label>
      <label class="btn ghost mt">Add a photo<input type="file" accept="image/*" capture="environment" name="photo_file" data-brkphoto hidden></label> <span class="small mut" id="brkPhotoOk"></span>
      <div class="row end"><button class="pri">Send report</button></div></form>`;
};
document.addEventListener('change', async e => {
  const f = e.target.closest('[data-brkphoto]'); if (!f || !f.files?.[0]) return;
  try { S.brkPhoto = await photoJpeg(f.files[0]); document.getElementById('brkPhotoOk').textContent = 'Photo added'; } catch (err) { toast(err.message, true); }
});
FORMS.brkNew = async f => {
  if (!f.eq) return toast('Choose the item.', true);
  await db.insert('equipment_breakage', { ws: WS(), equipment_id: f.eq, qty: Math.max(1, Math.round(num(f.qty))), kind: f.kind, event_id: f.event || null, note: f.note || null, photo: S.brkPhoto || null, reported_by: S.user.id });
  S.brkPhoto = null; toast('Reported. A manager will mark it replaced or written off.'); go(`#/${P()}/equipment`);
};

// Cleaning checklists: opening, closing and anytime duties per area; tick with your name and the time
const SHIFT_L = { opening: 'Opening', closing: 'Closing', anytime: 'Anytime' };
routes['c/clean'] = async arg => {
  const ws = WS(); if (!(isAdmin() || member(ws))) return '<div class="card">Cleaning checklists are for the team of this workspace.</div>';
  const [a0] = (arg || '').split('/');
  if (a0 === 'edit') return cleanEdit(ws);
  const t = today(), d = /^\d{4}-\d{2}-\d{2}$/.test(a0 || '') ? a0 : t, mayTick = d >= addDays(t, -1) && d <= t;
  const rows = await db.rpc('clean_day', { p_ws: ws, p_date: d }), done = rows.filter(r => r.done_at).length;
  const pct = rows.length ? Math.round(done / rows.length * 100) : 0;
  return `<div class="row"><h1>Cleaning</h1><span class="sp"></span>${cleanBoss(ws) ? `<a class="btn ghost" href="#/${P()}/clean/edit">Edit the list</a>` : ''}</div>
    <div class="seg">${[[t, 'Today'], [addDays(t, -1), 'Yesterday']].map(([k, l]) => `<a href="#/${P()}/clean/${k}" class="${d === k ? 'on' : ''}">${l}</a>`).join('')}<label class="rn-date"><input type="date" value="${d}" max="${t}" data-cleandate></label></div>
    <div class="cl-prog"><div><b>${done} of ${rows.length}</b> done · ${esc(fmtLong(d))}</div><i style="width:${pct}%"></i></div>
    ${['opening', 'closing', 'anytime'].map(sh => { const l = rows.filter(r => r.shift === sh); if (!l.length) return '';
      const areas = [...new Set(l.map(r => r.area))];
      return `<section class="card cl-sec"><h2>${SHIFT_L[sh]} <span class="small mut">${l.filter(r => r.done_at).length}/${l.length}</span></h2>${areas.map(a => `<h3>${esc(a)}</h3>${l.filter(r => r.area === a).map(r => `<button class="cl-row${r.done_at ? ' on' : ''}" ${mayTick ? `data-act="cleanTick" data-id="${r.id}" data-d="${d}" data-done="${r.done_at ? 1 : ''}"` : 'disabled'}>
          <span class="cl-box">${r.done_at ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>' : ''}</span><span class="cl-t">${esc(r.task)}</span>${r.done_at ? `<span class="cl-who">${esc((r.who || '').split(' ')[0])} · ${esc(clockOf(r.done_at))}</span>` : ''}</button>`).join('')}`).join('')}</section>`; }).join('') || '<div class="card mut">No checklist yet.</div>'}
    <p class="small mut">Tap a task when it is done; your name and the time are recorded. Tap again to undo (today only). ${cleanBoss(ws) ? 'You can see past days with the date box.' : ''}</p>`;
};
document.addEventListener('change', e => { if (e.target.matches('[data-cleandate]') && e.target.value) go(`#/${P()}/clean/${e.target.value}`); });
ACT.cleanTick = async el => {
  if (el.dataset.done) { try { await db.remove('clean_ticks', { task_id: el.dataset.id, tick_date: el.dataset.d }); } catch (err) { return toast('Only the person who ticked it (today) or a manager can undo it.', true); } }
  else await db.insert('clean_ticks', { task_id: el.dataset.id, tick_date: el.dataset.d, done_by: S.user.id });
  refresh();
};
async function cleanEdit(ws) {
  if (!cleanBoss(ws)) return '<div class="card">Only a manager or the head chef can change the checklist.</div>';
  const rows = await db.select('clean_tasks', { eq: { ws }, order: [['shift'], ['area'], ['sort']] }), areas = [...new Set(rows.map(r => r.area))];
  return `<div class="row"><a href="#/${P()}/clean" class="back">‹ Cleaning</a></div><h1>Edit the cleaning list</h1>
    <div class="card tw"><table><thead><tr><th>When</th><th>Area</th><th>Task</th><th class="n">On the list</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(SHIFT_L[r.shift])}</td><td>${esc(r.area)}</td><td>${esc(r.task)}</td><td class="n"><input type="checkbox" data-cleanact="${r.id}" ${r.active ? 'checked' : ''}></td></tr>`).join('')}</tbody></table></div>
    <form class="card" data-form="cleanNew"><h2>Add a task</h2><div class="grid"><label>When<select name="shift">${Object.entries(SHIFT_L).map(([k, l]) => opt(k, l, k === 'closing')).join('')}</select></label>
      <label>Area<input name="area" list="clareas" required maxlength="40" placeholder="Kitchen, Dining area…"><datalist id="clareas">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label></div>
      <label>Task<input name="task" required maxlength="160" placeholder="e.g. Clean the exhaust filters"></label><div class="row end"><button class="pri">Add</button></div></form>`;
}
document.addEventListener('change', async e => { const c = e.target.closest('[data-cleanact]'); if (!c) return; try { await db.update('clean_tasks', { active: c.checked }, { id: c.dataset.cleanact }); toast(c.checked ? 'Back on the list' : 'Taken off the list'); } catch (err) { toast(err.message, true); } });
FORMS.cleanNew = async f => { await db.insert('clean_tasks', { ws: WS(), shift: f.shift, area: f.area.trim(), task: f.task.trim(), sort: 500 }); toast('Added'); refresh(); };
async function homeClean() {
  if (!(isAdmin() || canAny('utility', 'manager', 'head_chef'))) return '';
  const wss = ['restaurant', 'catering'].filter(w => (S.me?.roles || []).some(r => r.ws === w && ['utility', 'manager', 'head_chef'].includes(r.role)) || (isAdmin() && w === 'restaurant'));
  try {
    const out = await Promise.all(wss.map(async w => { const r = await db.rpc('clean_day', { p_ws: w, p_date: today() }); return [w, r.filter(x => x.done_at).length, r.length]; }));
    if (!out.some(([, , n]) => n)) return '';
    return `<section class="hw-panel"><div class="hp-h"><h2>Cleaning today</h2><span class="sp"></span></div>${out.filter(([, , n]) => n).map(([w, d, n]) => `<a class="pk-nl" href="#/${w === 'restaurant' ? 'r' : 'c'}/clean"><span class="rn-mini">${d}/${n}</span><span><b>${w === 'restaurant' ? 'Restaurant' : 'Catering kitchen'}</b><small>${d === n ? 'All done' : n - d + ' still to do'}</small></span></a>`).join('')}</section>`;
  } catch (e) { return ''; }
}

/* ================= MENU PRICING: price per head from recipes, Regular / Premium worked out from cost ================= */
// Share of a full portion each guest takes when several dishes are on the buffet (blueprint course shares)
const COURSE_SHARE = { 'Soup': 1, 'Rice': 1, 'Salad / appetizer': 0.8, 'Dessert': 0.8, 'Pasta / noodles': 0.7, 'Main': 0.6, 'Vegetables': 0.6, 'Drinks': 1.5, 'Station': 1 };
const shareOf = c => COURSE_SHARE[c] ?? 0.6;
const canPrice = () => isAdmin() || canSeeCost() || can('catering', 'manager', 'event_specialist', 'coordinator');
async function pricing(force) {
  if (!force && S.pricing && Date.now() - S.pricing.at < 120000 && S.pricing.less === buffetLessPct()) return S.pricing;
  const rows = await db.rpc('dish_pricing', { p_less: buffetLessPct() / 100 }).catch(() => []);
  const by = Object.fromEntries(rows.map(r => [r.dish_id, { ...r, head: num(r.head), cost10: r.cost_10 == null ? null : num(r.cost_10) }]));
  // auto tier: within each course, the costliest third per head is Premium (courses with fewer than 3 priced dishes stay Regular)
  const courses = {}; rows.forEach(r => (courses[r.course || 'Other'] ||= []).push(by[r.dish_id]));
  Object.values(courses).forEach(list => { list.sort((a, b) => a.head - b.head); const cut = list.length >= 3 ? list.length - Math.ceil(list.length / 3) : list.length; list.forEach((x, i) => x.auto = i >= cut ? 'premium' : 'regular'); });
  S.pricing = { at: Date.now(), less: buffetLessPct(), by, courses };
  return S.pricing;
}
const tierOfDish = (d, P) => d?.price_tier || P.by[d?.id]?.auto || null;
/* ---- Price guard: the lowest per-head price that still covers the business ----
   floor = dishes at the house formula (each at its course share) + rice & drinks + service team.
   Rice & drinks and the waiter rate mirror the website's Custom rates (₱120/head; ₱600 per waiter, 1 per 25 guests). */
const GUARD = { riceDrinks: 120, waiterFee: 600, guestsPerWaiter: 25 };
const CAT_SHARE = { soup: 1, appetizer: 0.8, chicken: 0.6, pork: 0.6, beef: 0.6, fish: 0.6, veg: 0.6, pasta: 0.7, dessert: 0.8, rice: 1, drinks: 1.5 };
function dishByName(n) {
  const k = normName(n); if (!k) return null;
  return S.dishes.find(x => normName(x.name) === k) || S.dishById[S.aliasMap[String(n).toLowerCase().trim()]] || null;
}
const serviceHead = pax => { const n = Math.max(1, num(pax)); return Math.ceil(n / GUARD.guestsPerWaiter) * GUARD.waiterFee / n; };
// items: [{ dish, cat }] as the website sends them (cat = soup, chicken, …)
async function priceFloor(items, pax) {
  const P = await pricing(), priced = [], unpriced = []; let food = 0, hasRice = false;
  for (const i of items) {
    const d = dishByName(i.dish), p = d && P.by[d.id], sh = CAT_SHARE[i.cat] ?? shareOf(d?.course);
    if ((d?.course || '') === 'Rice' || i.cat === 'rice') hasRice = true;
    if (p && p.head > 0) { food += p.head * sh; priced.push(i.dish); } else unpriced.push(i.dish);
  }
  const rice = hasRice ? 0 : GUARD.riceDrinks, service = serviceHead(pax);
  return { food, rice, service, floor: roundUp(food + rice + service, 1), priced, unpriced };
}
// Per head the quotation charges for food: per-guest lines, less the discount spread over the guests
const quotePerHead = q => { const pax = num(q.pax); if (!pax) return 0;
  return (q.lines || []).filter(l => l.unit === 'head' && (l.qty === null || l.qty === '' || l.qty === undefined)).reduce((a, l) => a + num(l.rate), 0) - num(q.discount) / pax; };
function guardHtml(G, q) {
  if (!G || !G.priced.length) return G && G.unpriced.length ? `<div class="alert warn small mt">Price guard: none of the dishes has a priced recipe yet, so this quotation can't be checked against the formula.</div>` : '';
  const ph = quotePerHead(q), gap = ph - G.floor, ok = gap >= 0;
  return `<div class="card-in pguard mt ${ok ? 'ok' : 'bad'}"><div class="row"><b>Price guard</b><span class="sp"></span>${ok ? chip('Covers the floor', 'ok') : chip('Below the floor', 'bad')}</div>
    <table class="kv small"><tbody>
     <tr><td class="mut">Dishes at the house formula</td><td class="n">${pesoR(roundUp(G.food, 1))} per head</td></tr>
     ${G.rice ? `<tr><td class="mut">Rice &amp; drinks</td><td class="n">${pesoR(G.rice)} per head</td></tr>` : ''}
     <tr><td class="mut">Service team (1 waiter per ${GUARD.guestsPerWaiter} guests at ₱${GUARD.waiterFee})</td><td class="n">${pesoR(roundUp(G.service, 1))} per head</td></tr>
     <tr><td><b>Floor</b></td><td class="n"><b>${pesoR(G.floor)}</b> per head</td></tr>
     <tr><td><b>This quotation</b></td><td class="n"><b class="${ok ? 'ok-t' : 'bad-t'}">${ph ? pesoR(roundUp(ph, 1)) : '—'}</b> per head${ph ? ` · ${ok ? pesoR(roundUp(gap, 1)) + ' above' : pesoR(roundUp(-gap, 1)) + ' below'}` : ''}</td></tr>
    </tbody></table>
    ${G.unpriced.length ? `<p class="small warn-t">Not counted, no priced recipe yet: ${G.unpriced.map(esc).join(', ')}. The real floor is higher.</p>` : ''}
    ${ok ? '' : `<p class="small bad-t">Raise the per-head rate to at least ${pesoR(G.floor)} or get the owner's approval before sending. Printing asks for confirmation.</p>`}</div>`;
}
const TIER2 = { regular: 'Regular', premium: 'Premium' };
const tier2Chip = (t, manual) => t ? `<span class="tier2 t2-${t}">${TIER2[t]}${manual ? '' : ' · auto'}</span>` : '';
// Per-head price range for one course and tier, at that course's share
function courseRange(P, course, tier) {
  const xs = (P.courses[course] || []).filter(x => tierOfDish(S.dishById[x.dish_id], P) === tier).map(x => x.head * shareOf(course));
  return xs.length ? [Math.min(...xs), Math.max(...xs)] : null;
}
// Event page: live price per head for a buffet menu, its Regular / Premium range and food cost
async function menuPricingHtml(ev, menu) {
  if (ev.kind !== 'buffet' || !menu.length || !canPrice()) return '';
  const P = await pricing(), seeCost = isAdmin() || canSeeCost();
  const lines = menu.map(m => ({ m, d: S.dishById[m.dish_id], c: m.course || S.dishById[m.dish_id]?.course || 'Main' })).map(x => ({ ...x, p: x.d ? P.by[x.d.id] : null }));
  const priced = lines.filter(x => x.p && x.p.head > 0), unpriced = lines.filter(x => !(x.p && x.p.head > 0));
  if (!priced.length) return `<section class="card mprice"><h2>Price per head</h2><p class="small mut">None of these dishes has a recipe with prices yet, so the menu can't be priced. ${unpriced.length} dish${unpriced.length > 1 ? 'es' : ''} waiting for recipes.</p></section>`;
  const head = priced.reduce((a, x) => a + x.p.head * shareOf(x.c), 0), cost = seeCost ? priced.reduce((a, x) => a + (x.p.cost10 || 0) / 10 * shareOf(x.c), 0) : null;
  const rng = t => priced.reduce((acc, x) => { const r = courseRange(P, x.c, t) || courseRange(P, x.c, t === 'regular' ? 'premium' : 'regular'); return acc && r ? [acc[0] + r[0], acc[1] + r[1]] : null; }, [0, 0]);
  const reg = rng('regular'), prem = rng('premium');
  const label = reg && head <= reg[1] + 0.5 ? 'regular' : 'premium', nPrem = priced.filter(x => tierOfDish(x.d, P) === 'premium').length;
  const sug = roundUp(head, 10), contract = ev.contract_price != null && ev.pax ? num(ev.contract_price) / num(ev.pax) : null;
  const pos = reg && prem ? Math.max(0, Math.min(100, (head - reg[0]) / ((prem[1] - reg[0]) || 1) * 100)) : null;
  return `<section class="card mprice"><div class="row"><h2>Price per head</h2>${tier2Chip(label, true)}<span class="sp"></span><span class="small mut">house formula · buffet deduction ${buffetLessPct()}%</span></div>
    <div class="kpis kp3"><div><span>Menu at the formula</span><b>${pesoR(roundUp(head, 1))}</b><small>suggested price ${pesoR(sug)} per head</small></div>
      <div><span>Regular range for these courses</span><b>${reg ? `${pesoR(roundUp(reg[0], 10))} to ${pesoR(roundUp(reg[1], 10))}` : '—'}</b><small>Premium: ${prem ? `${pesoR(roundUp(prem[0], 10))} to ${pesoR(roundUp(prem[1], 10))}` : '—'}</small></div>
      <div><span>${contract != null ? 'Contract per head' : 'Premium dishes'}</span><b class="${contract != null && contract < head ? 'bad-t' : ''}">${contract != null ? pesoR(contract) : nPrem + ' of ' + priced.length}</b><small>${contract != null ? (contract < head ? `${pesoR(roundUp(head - contract, 1))} below the formula` : `${pesoR(roundUp(contract - head, 1))} above the formula`) : 'decides the label with the price'}</small></div></div>
    ${pos != null ? `<div class="mp-bar"><i class="reg" style="width:${Math.max(0, Math.min(100, (reg[1] - reg[0]) / ((prem[1] - reg[0]) || 1) * 100))}%"></i><b style="left:${pos}%"></b><span>Regular</span><span>Premium</span></div>` : ''}
    <details class="mp-det"><summary>How each dish adds up</summary><table class="mp-t"><thead><tr><th>Dish</th><th>Course</th><th class="n">Share</th><th class="n">Per head</th>${seeCost ? '<th class="n">Food cost</th>' : ''}</tr></thead><tbody>
      ${priced.map(x => `<tr><td>${esc(x.d.name)} ${tier2Chip(tierOfDish(x.d, P), !!x.d.price_tier)}${x.p.missing ? ` <span class="small warn-t">${x.p.missing} line${x.p.missing > 1 ? 's' : ''} without price</span>` : ''}</td><td>${esc(x.c)}</td><td class="n">${Math.round(shareOf(x.c) * 100)}%</td><td class="n">${pesoR(roundUp(x.p.head * shareOf(x.c), 1))}</td>${seeCost ? `<td class="n">${peso((x.p.cost10 || 0) / 10 * shareOf(x.c))}</td>` : ''}</tr>`).join('')}
    </tbody><tfoot><tr><td colspan="3">Total</td><td class="n">${pesoR(roundUp(head, 1))}</td>${seeCost ? `<td class="n">${peso(cost)}</td>` : ''}</tr></tfoot></table>
    <p class="small mut">Each guest takes part of a full portion when several dishes are served: soup and rice 100%, salad and dessert 80%, pasta 70%, mains and vegetables 60%, drinks 150%.${seeCost && contract ? ` Food cost at the contract price: <b class="${fcTone(cost / contract * 100)}">${(cost / contract * 100).toFixed(0)}%</b>.` : ''}</p></details>
    ${unpriced.length ? `<p class="small warn-t">Not counted, no priced recipe yet: ${unpriced.map(x => esc(x.d?.name || x.m.custom_name || 'item')).join(', ')}.</p>` : ''}</section>`;
}
// Recipes → Costing: Regular and Premium per course, with the auto choice and an override per dish
const rngTxt = r => !r ? '—' : roundUp(r[0], 1) === roundUp(r[1], 1) ? pesoR(roundUp(r[0], 1)) : `${pesoR(roundUp(r[0], 1))} to ${pesoR(roundUp(r[1], 1))}`;
async function tierCardHtml() {
  const P = await pricing(true), edit = canEditMenu() || isAdmin();
  const courses = COURSES.filter(c => P.courses[c]?.length);
  if (!courses.length) return '';
  return `<section class="card tiers"><div class="row"><h2>Regular and Premium, per course</h2><span class="sp"></span><span class="small mut">price per head at the course share · deduction ${buffetLessPct()}%</span></div>
    <p class="small mut">Worked out from cost: in each course, the costliest third per head is Premium. ${edit ? 'Change any dish with its menu; "Auto" follows the cost again.' : ''}</p>
    <div class="tw"><table class="tier-t"><thead><tr><th>Course</th><th class="n">Regular per head</th><th class="n">Premium per head</th><th>Dishes</th></tr></thead><tbody>
    ${courses.map(c => { const r = courseRange(P, c, 'regular'), p = courseRange(P, c, 'premium');
      return `<tr><td><b>${esc(c)}</b><div class="small mut">${Math.round(shareOf(c) * 100)}% portion</div></td><td class="n">${rngTxt(r)}</td><td class="n">${rngTxt(p)}</td>
        <td>${P.courses[c].map(x => { const d = S.dishById[x.dish_id]; if (!d) return ''; const t = tierOfDish(d, P);
          return `<div class="tier-d"><a href="#/c/recipe/${d.id}">${esc(d.name)}</a> <span class="small mut">${pesoR(roundUp(x.head * shareOf(c), 1))}</span> ${edit ? `<select data-ptier="${d.id}" class="t2sel t2-${t}">${opt('', 'Auto: ' + TIER2[x.auto], !d.price_tier)}${opt('regular', 'Regular', d.price_tier === 'regular')}${opt('premium', 'Premium', d.price_tier === 'premium')}</select>` : tier2Chip(t, !!d.price_tier)}</div>`; }).join('')}</td></tr>`; }).join('')}
    </tbody></table></div></section>`;
}
document.addEventListener('change', async e => {
  const s = e.target.closest('[data-ptier]'); if (!s) return;
  try { await db.update('dishes', { price_tier: s.value || null }, { id: s.dataset.ptier }); const d = S.dishById[s.dataset.ptier]; if (d) d.price_tier = s.value || null; S.pricing = null; toast('Saved'); refresh(); }
  catch (err) { toast(err.message, true); }
});

/* ================= HR DESK · PAYROLL (owner + Finance). Punches from the time clock → attendance → pay → payslips ================= */
const hrCan = () => isAdmin() || canAny('finance');
const HRK = { in: 'in', out: 'out', break_out: 'bo', break_in: 'bi', lunch_out: 'lo', lunch_in: 'li' };
const DAYN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DT_LABEL = { ordinary: 'Ordinary', rest: 'Rest day', special: 'Special non-working', special_rest: 'Special + rest day', regular: 'Regular holiday', regular_rest: 'Regular holiday + rest day', special_working: 'Special working' };
const r2 = n => Math.round(num(n) * 100) / 100;
// Manila calendar helpers
const mnlDate = t => new Date(new Date(t).getTime() + 8 * 3600e3).toISOString().slice(0, 10);
const mnlMin = t => { const d = new Date(new Date(t).getTime() + 8 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const atMnl = (day, hhmm) => new Date(`${day}T${hhmm.length === 5 ? hhmm + ':00' : hhmm}+08:00`);
const dow = day => new Date(day + 'T00:00:00Z').getUTCDay();
const fmtHM = t => t ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }) : '—';
const hrsTxt = m => m ? (m / 60).toFixed(2).replace(/\.?0+$/, '') : '0';
// Cut-offs: 26th–10th (paid the 15th) and 11th–25th (paid the last day), named by their last day
function cutoffOf(day) {
  const [y, m, d] = day.split('-').map(Number), pad = n => String(n).padStart(2, '0');
  const ym = (yy, mm) => { if (mm < 1) { yy--; mm += 12; } if (mm > 12) { yy++; mm -= 12; } return `${yy}-${pad(mm)}`; };
  const last = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  if (d >= 11 && d <= 25) return { start: `${ym(y, m)}-11`, end: `${ym(y, m)}-25`, pay: `${ym(y, m)}-${pad(last(y, m))}` };
  if (d >= 26) { const n = ym(y, m + 1); return { start: `${ym(y, m)}-26`, end: `${n}-10`, pay: `${n}-15` }; }
  const p = ym(y, m - 1); return { start: `${p}-26`, end: `${ym(y, m)}-10`, pay: `${ym(y, m)}-15` };
}
const cutoffShift = (c, n) => cutoffOf(addDays(n > 0 ? c.end : c.start, n > 0 ? 1 : -1));
const cutoffName = c => `${fmtD(c.start).replace(/^\w+, /, '')} – ${fmtD(c.end).replace(/^\w+, /, '')}`;
function cutoffDays(c) { const out = []; for (let d = c.start; d <= c.end; d = addDays(d, 1)) out.push(d); return out; }
// Group one person's punches into shifts: each time-in starts a shift; the shift belongs to the time-in's date
function hrShifts(punches) {
  const shifts = []; let cur = null;
  for (const p of punches) {
    const k = HRK[p.kind] || p.kind;
    if (k === 'in') { cur = { day: mnlDate(p.punched_at), in: p.punched_at, out: null, ev: [] }; shifts.push(cur); continue; }
    if (!cur || (cur.out && k !== 'out')) { cur = { day: mnlDate(p.punched_at), in: null, out: null, ev: [] }; shifts.push(cur); }
    if (k === 'out') { cur.out = p.punched_at; cur.extraOut = (cur.extraOut || 0) + (cur.outSeen ? 1 : 0); cur.outSeen = true; }
    else cur.ev.push({ k, t: p.punched_at });
  }
  return shifts;
}
// Minutes inside [a,b] that fall in the night window (22:00–06:00 by default)
function nightMin(a, b, S) {
  if (!a || !b || b <= a) return 0;
  const [sh, sm] = S.night_start.split(':').map(Number), [eh, em] = S.night_end.split(':').map(Number);
  let tot = 0;
  for (let d = addDays(mnlDate(a), -1); d <= mnlDate(b); d = addDays(d, 1)) {
    const ws = atMnl(d, `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`).getTime(), we = atMnl(addDays(d, 1), `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`).getTime();
    tot += Math.max(0, Math.min(b, we) - Math.max(a, ws));
  }
  return Math.round(tot / 60000);
}
const pairsMin = (ev, outK, inK) => { let tot = 0, open = null; ev.forEach(e => { if (e.k === outK) open = e.t; else if (e.k === inK && open) { tot += (new Date(e.t) - new Date(open)) / 60000; open = null; } }); return { min: Math.round(tot), open: !!open }; };

// One person's whole cut-off: every day, then pay, deductions and flags
function hrPayLine(emp, prof, punches, fixes, ctx) {
  const S = ctx.S, c = ctx.c, P = prof || {}, flags = [], days = [];
  const flag = (day, text, level = 'warn') => flags.push({ day, text, level });
  const monthly = P.pay_basis === 'monthly';
  const daily = monthly ? num(P.monthly_rate) * 12 / num(S.days_factor) : num(P.daily_rate);
  const hourly = daily / num(S.paid_hours), shiftMin = num(S.shift_hours) * 60, paidMin = num(S.paid_hours) * 60;
  const rest = new Set(P.rest_days || []);
  if (!daily) flag(null, 'No pay rate set. Pay cannot be calculated.', 'bad');
  else if (!monthly && daily < num(S.min_wage)) flag(null, `Daily rate ${peso(daily)} is below the minimum wage (${peso(S.min_wage)}).`, 'bad');
  const shifts = hrShifts(punches).filter(s => s.day >= addDays(c.start, -1) && s.day <= c.end);
  const byDay = {}; shifts.forEach(s => (byDay[s.day] ||= []).push(s));
  if (!emp.active && shifts.some(s => s.day >= c.start)) flag(null, 'Marked inactive but has punches in this cut-off.', 'bad');
  const fixOf = d => fixes[d] || null;
  const worked = d => (byDay[d] || []).length > 0 || fixOf(d)?.in_at;
  const sch = (ctx.sched || {})[emp.id] || {}, isOff = d => sch[d] ? sch[d].kind === 'off' : rest.has(dow(d)), startOf = d => (sch[d]?.start_at || P.shift_start || '').slice(0, 5);
  const dayType = d => { const h = ctx.hol[d], r = isOff(d); return h ? (h.kind === 'special_working' ? 'special_working' : h.kind + (r ? '_rest' : '')) : r ? 'rest' : 'ordinary'; };
  const prevWorkday = d => { for (let x = addDays(d, -1), i = 0; i < 10; x = addDays(x, -1), i++) if (!isOff(x) && !ctx.hol[x]) return x; return null; };
  let late = 0, under = 0, over = 0, otMin = 0, absent = 0, daysWorked = 0, lateCount = 0, pay = 0, regPayAll = 0, otPayAll = 0, nightPayAll = 0, holPayAll = 0;
  for (const d of cutoffDays(c)) {
    const t = dayType(d), [mult, otm] = (S.day_types[t] || [1, 1.25]).map(num), fx = fixOf(d), list = byDay[d] || [];
    // out-of-town catering: the day is paid double (or the holiday rate if higher); overtime stays on the base rate
    const oo = ctx.oot?.[emp.id]?.[d] || null, pm = oo ? Math.max(mult, 2) : mult, baseOt = num((S.day_types.ordinary || [1, 1.25])[1]);
    const row = { d, type: t, mult: pm, oot: !!oo, in: null, out: null, late: 0, under: 0, over: 0, reg: 0, ot: 0, otExtra: 0, night: 0, pay: 0, note: fx?.note || '', status: '', flags: [] };
    const f = (text, level) => { row.flags.push(text); flag(d, text, level); };
    if (list.length > 1) f(`${list.length} separate time-ins on this day. Check the punches.`, 'warn');
    const s = list[0] || (fx?.in_at || fx?.out_at ? { day: d, in: null, out: null, ev: [] } : null);
    if (s || fx?.in_at) {
      row.in = fx?.in_at || s?.in; row.out = fx?.out_at || s?.out;
      const fixed = !!(fx?.in_at || fx?.out_at);
      const live = row.in && !row.out && !fixed && Date.now() - new Date(row.in).getTime() < 12 * 36e5;   // shift still going: not a missed punch yet
      if (live) { row.status = 'At work now'; }
      else if (!row.in || !row.out) {
        if (fx?.status === 'paid_leave') { row.status = 'Paid leave'; row.reg = paidMin; }
        else if (S.missing_punch === 'hold') { row.status = 'On hold'; f(`Missing time-${row.in ? 'out' : 'in'}. Day not paid until fixed.`, 'bad'); }
        else { row.status = 'Paid by schedule'; row.reg = paidMin; f(`Missing time-${row.in ? 'out' : 'in'}. Paid by schedule; please fix.`, 'bad'); }
      } else {
        const a = new Date(row.in).getTime(), b = new Date(row.out).getTime(), span = Math.round((b - a) / 60000);
        const ev = s?.ev || [], brk = pairsMin(ev, 'bo', 'bi'), lun = pairsMin(ev, 'lo', 'li');
        if (brk.open) f('Went out on break and never came back in.', 'warn');
        if (lun.open) f('Went out for lunch and never came back in.', 'warn');
        const st = startOf(d), start = st ? atMnl(d, st).getTime() : a;
        if (st) { const l = Math.round((a - start) / 60000); row.late = l > num(S.grace_min) ? l : 0; }
        const reqEnd = start + shiftMin * 60000;
        row.under = Math.max(0, Math.round((reqEnd - b) / 60000));
        row.over = Math.max(0, brk.min - num(S.break_min) * num(S.breaks_per_shift)) + Math.max(0, lun.min - num(S.lunch_min));
        if (span < 60) f(`Time-in to time-out is only ${span} minutes.`, 'warn');
        row.reg = Math.max(0, paidMin - row.late - row.under - row.over);
        const extra = Math.max(0, Math.round((b - reqEnd) / 60000)), blocks = Math.floor(extra / num(S.ot_block_min)) * num(S.ot_block_min);
        row.otExtra = blocks;
        const appr = fx?.ot_approved_min;
        row.ot = oo?.ot_min != null ? num(oo.ot_min) : S.ot_needs_approval ? Math.min(blocks, num(appr)) : blocks;
        if (oo?.ot_min == null && S.ot_needs_approval && blocks > 0 && appr == null) f(`${hrsTxt(blocks)} h overtime not approved (not paid).`, 'warn');
        const regEnd = Math.min(b, reqEnd);
        const nReg = nightMin(a, regEnd, S), nOt = row.ot ? nightMin(reqEnd, reqEnd + row.ot * 60000, S) : 0;
        row.night = nReg + nOt;
        row.nightPay = hourly * num(S.night_rate) * (nReg / 60 * mult + nOt / 60 * mult * otm);
        if (row.late) { lateCount++; }
        if (fixed) row.status = 'Fixed by HR';
      }
      if (oo) row.status = 'Out of town' + (row.status ? ' · ' + row.status : '');
      daysWorked++;
    } else if (oo) { row.status = 'Out of town (no time clock there, paid full day)'; row.reg = paidMin; row.ot = num(oo.ot_min); row.otExtra = row.ot; daysWorked++; }
    else if (fx?.status === 'paid_leave') { row.status = 'Paid leave'; row.reg = paidMin; row.leave = true; }
    else if (fx?.status) { row.status = { unpaid_leave: 'Unpaid leave', day_off: 'Day off', excused: 'Excused' }[fx.status]; }
    else if (t === 'regular' || t === 'regular_rest') {
      if (t === 'regular') {
        const pw = prevWorkday(d);   // eligible if present (or on paid leave) on the workday before; earlier cut-offs are assumed present
        if (!pw || worked(pw) || fixOf(pw)?.status === 'paid_leave' || pw < c.start) { row.status = 'Regular holiday (unworked, paid)'; row.holUnworked = paidMin; }
        else { row.status = 'Regular holiday (not paid)'; f('Regular holiday not paid: absent on the workday before.', 'warn'); }
      } else row.status = 'Regular holiday on rest day';
    }
    else if (t === 'rest' || t === 'special_rest') row.status = 'Rest day';
    else if (t === 'special') row.status = 'Special holiday (no work, no pay)';
    else if (!emp.active) row.status = 'Inactive';
    else if (d <= ctx.todayD) { row.status = 'Absent'; absent++; f('Absent (no punches).', 'warn'); }
    else row.status = 'Not yet';
    // pay for the day
    const regH = row.reg / 60, otH = row.ot / 60;
    if (monthly) {
      // monthly-paid: the base covers ordinary days; add premiums, OT and night; deduct absences and lost minutes later
      row.prem = row.leave ? 0 : hourly * regH * (pm - 1);
      row.otPay = oo ? hourly * otH * baseOt : hourly * otH * mult * otm;
      row.pay = row.prem + row.otPay + (row.nightPay || 0);
    } else {
      row.regPay = row.leave ? hourly * regH : hourly * regH * pm;
      row.otPay = oo ? hourly * otH * baseOt : hourly * otH * mult * otm;
      row.holPay = row.holUnworked ? hourly * row.holUnworked / 60 : 0;
      row.pay = row.regPay + row.otPay + (row.nightPay || 0) + row.holPay;
      regPayAll += row.regPay; holPayAll += row.holPay;
    }
    otPayAll += row.otPay || 0; nightPayAll += row.nightPay || 0;
    late += row.late; under += row.under; over += row.over; otMin += row.ot;
    pay += row.pay; days.push(row);
  }
  let base = 0;
  if (monthly) base = num(P.monthly_rate) / 2 - absent * daily - (late + under + over) / 60 * hourly;
  const gross = r2(Math.max(0, base + pay));
  if (lateCount >= 3) flag(null, `Late ${lateCount} times this cut-off (Handbook Sec. 1.2).`, 'warn');
  // government contributions (employee share), half each cut-off
  const basis = monthly ? num(P.monthly_rate) : daily * num(S.days_factor) / 12, half = S.contrib_split === 'half' ? 0.5 : 1, on = gross > 0;
  const msc = Math.min(num(S.sss_max_msc), Math.max(num(S.sss_min_msc), Math.round(basis / 500) * 500));
  const sss = on && P.sss !== false ? r2(msc * num(S.sss_rate) * half) : 0;
  const ph = on && P.philhealth !== false ? r2(Math.min(num(S.ph_ceiling), Math.max(num(S.ph_floor), basis)) * num(S.ph_rate) * half) : 0;
  const pagibig = on && P.pagibig !== false ? r2(Math.min(num(S.pagibig_cap), basis) * num(S.pagibig_rate) * half) : 0;
  const mwe = !monthly && daily > 0 && daily <= num(S.min_wage);
  const taxable = r2(Math.max(0, gross - sss - ph - pagibig));
  let tax = 0;
  if (!mwe && P.tax !== false && P.category !== 'none') {
    const row = (S.tax_table || []).find(([lo, hi]) => taxable > num(lo) && (hi == null || taxable <= num(hi)));
    if (row) tax = r2(num(row[2]) + (taxable - num(row[0])) * num(row[3]));
  }
  // cash advances: what is still owed, up to the per-cut-off amount
  const ca = ctx.cas.filter(a => a.employee_id === emp.id && a.start_cutoff <= c.end).map(a => {
    const paid = ctx.caPaid[a.id] || 0, left = r2(num(a.amount) - paid);
    return { id: a.id, amt: left > 0 ? r2(Math.min(num(a.per_cutoff), left)) : 0, left: r2(Math.max(0, left - Math.min(num(a.per_cutoff), Math.max(0, left)))), purpose: a.purpose };
  }).filter(x => x.amt > 0);
  const caAmt = r2(ca.reduce((t, x) => t + x.amt, 0));
  const other = ctx.others.filter(o => o.employee_id === emp.id && o.cutoff_end === c.end).map(o => ({ id: o.id, label: o.label, amt: r2(o.amount) }));
  const otherAmt = r2(other.reduce((t, x) => t + x.amt, 0));
  // while the cut-off is still running, SSS, PhilHealth and Pag-IBIG are shown as "taken when it ends" (else a few days in look negative)
  const running = !ctx.full && c.end > ctx.todayD, govLater = running && sss + ph + pagibig > 0 ? { sss, ph, pagibig, total: r2(sss + ph + pagibig) } : null;
  const gov = govLater ? 0 : sss + ph + pagibig;
  const ded = r2(gov + tax + caAmt + otherAmt), net = r2(gross - ded);
  if (net < 0 && !running) flag(null, `Net pay is negative (${peso(net)}). Reduce the deductions this cut-off.`, 'bad');
  if (!emp.pin_set && emp.active) flag(null, 'No PIN set on the time clock yet.', 'info');
  return { id: emp.id, code: emp.code, name: emp.full_name, position: emp.position, department: P.department || '', active: emp.active, basis: monthly ? 'Monthly' : 'Daily', daily: r2(daily), hourly: r2(hourly),
    daysWorked, absent, late, under, over, otMin, lateCount, regPay: r2(regPayAll), otPay: r2(otPayAll), nightPay: r2(nightPayAll), holPay: r2(holPayAll), base: r2(base), gross,
    sss: govLater ? 0 : sss, ph: govLater ? 0 : ph, pagibig: govLater ? 0 : pagibig, govLater, mwe, taxable, tax, ca, caAmt, other, otherAmt, ded, net, flags, days };
}

// Load everything a cut-off needs, then work out every line
const HR = { c: null, data: null, lines: null, run: null };
async function hrLoad(c, full) {
  const from = addDays(c.start, -12), [staff, profs, [set], hols, punches, fixes, cas, runs, others] = await Promise.all([
    db.rpc('hr_staff'), db.select('hr_pay_profiles'), db.select('hr_settings'), db.select('hr_holidays', { gte: { day: from }, lte: { day: c.end } }),
    db.rpc('hr_punches', { p_from: addDays(c.start, -1), p_to: c.end }), db.select('hr_days', { gte: { work_date: addDays(c.start, -12) }, lte: { work_date: c.end } }),
    db.select('hr_cash_advances', { order: [['released_on']] }), db.select('hr_payroll_runs', { order: [['cutoff_end']] }), db.select('hr_other_deductions', { eq: { cutoff_end: c.end } })]);
  const schedRows = await db.select('sched', { gte: { day: addDays(c.start, -12) }, lte: { day: c.end } }).catch(() => []);
  const ootRows = await db.select('hr_oot_days', { gte: { day: c.start }, lte: { day: c.end } }).catch(() => []);
  const oot = {}; ootRows.forEach(r => ((oot[r.employee_id] ||= {})[r.day] = r));
  const sched = {}; schedRows.forEach(r => ((sched[r.employee_id] ||= {})[r.day] = r));
  const S = set?.s || {}, hol = Object.fromEntries(hols.map(h => [h.day, h])), prof = Object.fromEntries(profs.map(p => [p.employee_id, p]));
  const caPaid = {}; runs.filter(r => r.status === 'approved' && r.cutoff_end < c.end).forEach(r => (r.lines || []).forEach(l => (l.ca || []).forEach(x => caPaid[x.id] = (caPaid[x.id] || 0) + num(x.amt))));
  const pBy = {}; punches.forEach(p => (pBy[p.employee_id] ||= []).push(p));
  const fBy = {}; fixes.forEach(f => ((fBy[f.employee_id] ||= {})[f.work_date] = f));
  const run = runs.find(r => r.cutoff_end === c.end) || null;
  const ctx = { S, c, hol, todayD: today(), cas, caPaid, others, sched, oot, full: !!full };
  const people = staff.filter(e => e.active || (pBy[e.id] || []).some(p => mnlDate(p.punched_at) >= c.start));
  const lines = run?.status === 'approved' ? run.lines : people.map(e => hrPayLine(e, prof[e.id], pBy[e.id] || [], fBy[e.id] || {}, ctx));
  return { S, staff, prof, hol, cas, caPaid, others, runs, run, lines, fixes: fBy, punches: pBy, ctx };
}
const hrTotals = lines => ['gross', 'sss', 'ph', 'pagibig', 'tax', 'caAmt', 'otherAmt', 'ded', 'net', 'regPay', 'otPay', 'nightPay', 'holPay'].reduce((o, k) => (o[k] = r2(lines.reduce((t, l) => t + num(l[k]), 0)), o), {});
const HR_TAB = { today: 'today', act: 'today', approve: 'approve', fix: 'approve', ot: 'approve', '': 'cut', c: 'cut', p: 'cut', sc: 'cut', oot: 'cut', staff: 'setup', ded: 'setup', settings: 'setup' };
const HR_SUB = { today: [['today', 'Now'], ['act', 'Clock activity']], approve: [['approve', 'Inbox'], ['ot', 'Overtime history'], ['fix', 'Corrections history']],
  cut: [['c', 'Payroll'], ['sc', 'Service charge'], ['oot', 'Out-of-town days']], setup: [['staff', 'Staff pay'], ['ded', 'Cash advances'], ['settings', 'Settings and holidays']] };
const hrTabs = on => { const k = HR_TAB[on] ?? 'cut', sub = on === '' || on === 'p' ? 'c' : on, n = HR.pendN || 0;
  return `<div class="row hr-head"><h1>Payroll</h1><span class="sp"></span><div class="seg hr-tabs">${[['today', 'Today', '#/hr/today'], ['approve', `To approve${n ? ` <i class="hr-n">${n}</i>` : ''}`, '#/hr/approve'], ['cut', 'Cut-off', '#/hr/c'], ['setup', 'Setup', '#/hr/staff']]
    .map(([t, l, h]) => `<a class="${k === t ? 'on' : ''}" href="${h}">${l}</a>`).join('')}</div></div>
    <div class="hr-sub">${HR_SUB[k].map(([t, l]) => `<a class="${sub === t ? 'on' : ''}" href="#/hr/${t}">${l}</a>`).join('')}</div>`; };
// How many things wait for a decision (missed-punch fixes, overtime, leave); kept for a minute
async function hrPendCount(force) {
  if (!force && HR.pendAt && Date.now() - HR.pendAt < 60000) return HR.pendN;
  const c = cutoffOf(today()), p = cutoffShift(c, -1);
  const [fx, ot, lv] = await Promise.all([db.rpc('hr_punch_requests', { p_days: 45 }).catch(() => []), db.rpc('hr_ot_requests', { p_from: p.start, p_to: c.end }).catch(() => []), db.rpc('hr_leave_requests', { p_days: 120 }).catch(() => [])]);
  HR.pend = { fx: (fx || []).filter(r => r.status === 'pending'), ot: (ot || []).filter(r => r.status === 'pending'), lv: (lv || []).filter(r => r.status === 'pending') };
  HR.pendN = HR.pend.fx.length + HR.pend.ot.length + HR.pend.lv.length; HR.pendAt = Date.now(); return HR.pendN;
}
// ================= Borrowing: cooked dishes between the restaurant and catering (both ways) =================
const BW_STATUS = { asked: ['Asked', 'warn'], set_aside: ['Set aside', 'ok'], declined: ["Can't lend", 'bad'], handed_over: ['Handed over', 'ok'], cancelled: ['Cancelled', ''] };
const wsName = w => w === 'restaurant' ? 'Restaurant' : 'Catering';
async function borrowPage(arg) {
  const me = WS(), other = me === 'restaurant' ? 'catering' : 'restaurant';
  if (!member(me)) return '<div class="card">Borrowing is for the kitchen teams.</div>';
  let all; try { all = await db.select('dish_borrows', { gte: { needed_on: addDays(today(), -14) }, order: [['needed_on'], ['id']] }); }
  catch (e) { if (/dish_borrows/.test(e.message)) return '<div class="card">Borrowing needs the latest database update (SQL 74).</div>'; throw e; }
  const [pre, preEv] = (arg || '').startsWith('ask/') ? arg.slice(4).split('/') : [];
  const evs = await db.select('events', { cols: 'id,ref,event_date,title,client_id,status,sheet', gte: { event_date: today() }, lte: { event_date: addDays(today(), 14) }, order: [['event_date']] }).catch(() => []);
  const live = evs.filter(e => !['cancelled', 'inquiry', 'draft'].includes(e.status)), who = await evClientNames(evs), evBy = Object.fromEntries(evs.map(e => [e.id, e]));
  const evTxt = id => { const e = evBy[id]; return e ? `${e.ref} · ${who(e)}` : ''; };
  const dn = id => S.dishById[id]?.name || 'Dish';
  const askedOfUs = all.filter(b => b.lender === me && ['asked', 'set_aside'].includes(b.status));
  const weAsked = all.filter(b => b.lender === other);
  const done = all.filter(b => b.lender === me && !['asked', 'set_aside'].includes(b.status));
  const line = (b, mine) => `<tr><td>${fmtD(b.needed_on)}</td><td><b>${esc(dn(b.dish_id))}</b> × ${fq(b.qty)}${b.handed_qty != null && num(b.handed_qty) !== num(b.qty) ? ` <span class="small mut">(${fq(b.handed_qty)} given)</span>` : ''}</td>
    <td class="small">${esc(evTxt(b.event_id))}${b.note ? `<div class="mut">${esc(b.note)}</div>` : ''}${b.answer_note ? `<div class="mut">Answer: ${esc(b.answer_note)}</div>` : ''}</td>
    <td>${chip(...BW_STATUS[b.status])}</td>
    <td class="nowrap">${mine ? (['asked', 'set_aside'].includes(b.status) ? `${b.status === 'asked' ? `<button type="button" class="ghost sm" data-act="bwAnswer" data-id="${b.id}" data-yes="1">Set aside</button> <button type="button" class="ghost sm" data-act="bwAnswer" data-id="${b.id}">Can't lend</button> ` : ''}<button type="button" class="sm pri" data-act="bwHand" data-id="${b.id}" data-q="${b.qty}">Handed over</button>` : '')
      : (['asked', 'set_aside', 'declined'].includes(b.status) ? `<button type="button" class="ghost sm" data-act="bwCancel" data-id="${b.id}">Cancel</button>` : '')}</td></tr>`;
  const table = (rows, mine) => `<div class="tw"><table class="hr-t"><thead><tr><th>Needed</th><th>Dish</th><th>For</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(b => line(b, mine)).join('')}</tbody></table></div>`;
  // catering: restaurant dishes on the coming events, with the restaurant's latest count
  let check = '';
  if (me === 'catering') {
    const soon = live.filter(e => e.event_date <= addDays(today(), 7));
    const per = await Promise.all(soon.map(e => db.rpc('borrow_dishes', { p_event: e.id }).then(r => [e, r]).catch(() => [e, []])));
    const rows = per.flatMap(([e, r]) => r.map(x => ({ e, ...x })));
    check = `<section class="card"><h2>Restaurant dishes on the next 7 days of events</h2>
      ${rows.length ? `<div class="tw"><table class="hr-t"><thead><tr><th>Event</th><th>Dish</th><th class="n">Restaurant has</th><th></th></tr></thead><tbody>${rows.map(x => {
        const age = x.counted_on ? Math.round((new Date(today()) - new Date(x.counted_on)) / 864e5) : null, none = x.counted_on && num(x.has) <= 0, low = !none && x.counted_on && num(x.has) < num(x.min_level);
        return `<tr><td>${fmtD(x.e.event_date)}<div class="small mut">${esc(x.e.ref)} · ${esc(who(x.e))}</div></td><td>${esc(x.name)}${x.typed_as ? `<div class="small mut">typed as "${esc(x.typed_as)}". Use Edit on the event to link it.</div>` : ''}</td>
          <td class="n"><b class="${none ? 'bad-t' : low ? 'warn-t' : ''}">${x.counted_on ? (none ? 'None' : fq(x.has)) : 'Not counted'}</b>${x.counted_on ? `<div class="small mut">counted ${fmtD(x.counted_on)}${age > 1 ? `, ${age} days ago` : ''}</div>` : ''}</td>
          <td>${none ? '<span class="small mut">Cook or buy</span>' : `<a class="btn ghost sm" href="#/c/borrow/ask/${x.dish_id}/${x.e.id}">Ask</a>`}</td></tr>`; }).join('')}</tbody></table></div>`
      : '<p class="mut">None of the coming events use a dish the restaurant makes.</p>'}
      <p class="small mut">Counts are the restaurant's latest daily count. The app also pokes both kitchens 3 days and 1 day before each event.</p></section>`;
  }
  const dishOpts = S.dishes.filter(d => d.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const form = `<form class="card" data-form="bwAsk" id="bwAsk"><h2>Ask ${other === 'restaurant' ? 'the restaurant' : 'catering'} to lend a dish</h2>
    <div class="two"><label>Dish<select name="dish_id" required><option value="">Choose…</option>${dishOpts.map(d => opt(d.id, d.name, d.id === pre)).join('')}</select></label>
      <label>Portions<input name="qty" type="number" min="0.5" step="0.5" inputmode="decimal" required></label></div>
    <div class="two"><label>Needed on<input type="date" name="needed_on" required value="${(preEv && evBy[preEv]?.event_date) || today()}"></label>
      ${other === 'restaurant' ? `<label>For which event<select name="event_id" required><option value="">Choose…</option>${live.map(e => opt(e.id, `${fmtD(e.event_date)} · ${e.ref} · ${who(e)}`, e.id === preEv)).join('')}</select></label>` : '<label>Note<input name="note" maxlength="120" placeholder="e.g. for dinner service"></label>'}</div>
    ${other === 'restaurant' ? '<label>Note<input name="note" maxlength="120" placeholder="e.g. we will cook the rest"></label>' : ''}
    <div class="row end mt"><button class="pri">Send request</button></div></form>`;
  return `<div class="row"><h1>Borrowing</h1><span class="sp"></span><span class="small mut">${wsName(me)} ⇄ ${wsName(other)}</span></div>
    <p class="mut">Borrow cooked dishes between the restaurant and catering. The kitchen that lends sets it aside, then marks it handed over; the restaurant's count is updated by itself.</p>
    ${askedOfUs.length ? `<section class="card"><h2>${wsName(other)} is asking us</h2>${table(askedOfUs, true)}</section>` : ''}
    ${check}${form}
    ${weAsked.length ? `<section class="card mt"><h2>We asked ${other === 'restaurant' ? 'the restaurant' : 'catering'}</h2>${table(weAsked, false)}</section>` : ''}
    ${done.length ? `<section class="card mt"><h2>Recent, from us</h2>${table(done, true)}</section>` : ''}`;
}
routes['c/borrow'] = borrowPage; routes['r/borrow'] = borrowPage;
FORMS.bwAsk = async fd => {
  const lender = WS() === 'restaurant' ? 'catering' : 'restaurant';
  await db.rpc('borrow_ask', { p_lender: lender, p_dish: fd.dish_id, p_qty: num(fd.qty), p_needed: fd.needed_on, p_event: fd.event_id || null, p_note: fd.note || null });
  toast(`Request sent to ${lender === 'restaurant' ? 'the restaurant' : 'catering'}`); location.hash = '#/' + P() + '/borrow';
};
ACT.bwAnswer = async el => {
  const yes = !!el.dataset.yes, note = prompt(yes ? 'Set aside. Any note? (optional)' : "Why can't you lend it? (optional)");
  if (note === null) return;
  await db.rpc('borrow_answer', { p_id: +el.dataset.id, p_yes: yes, p_note: note }); toast(yes ? 'Set aside' : 'Answered'); refresh();
};
ACT.bwHand = async el => {
  const q = prompt('How many portions are you handing over?', el.dataset.q); if (q === null) return;
  if (!(num(q) > 0)) return toast('How many portions?', true);
  await db.rpc('borrow_handover', { p_id: +el.dataset.id, p_qty: num(q) }); toast('Handed over. The restaurant count is updated.'); refresh();
};
ACT.bwCancel = async el => { if (!confirm('Cancel this request?')) return; await db.rpc('borrow_cancel', { p_id: +el.dataset.id }); refresh(); };

// ================= Payroll → Out of town: catering days away from the kitchen (double pay, overtime on the base rate) =================
async function hrOotPage(a1) {
  const c = cutoffOf(/^\d{4}-\d\d-\d\d$/.test(a1 || '') ? a1 : today()), prev = cutoffShift(c, -1), next = cutoffShift(c, 1);
  const [rows, staff, evs] = await Promise.all([
    db.select('hr_oot_days', { gte: { day: c.start }, lte: { day: c.end }, order: [['day'], ['employee_id']] }).catch(e => { if (/hr_oot_days/.test(e.message)) return null; throw e; }),
    db.rpc('hr_staff'), db.select('events', { cols: 'id,ref,event_date,title,venue,client_id,status,sheet', gte: { event_date: addDays(today(), -45) }, lte: { event_date: addDays(today(), 45) }, order: [['event_date']] })]);
  if (!rows) return `${hrTabs('oot')}<div class="card">Out-of-town days need the latest database update (SQL 73).</div>`;
  const who = await evClientNames(evs), emp = Object.fromEntries(staff.map(e => [e.id, e])), evBy = Object.fromEntries(evs.map(e => [e.id, e]));
  const evName = e => e ? `${e.ref} · ${who(e)}${e.venue ? ' · ' + e.venue : ''}` : '';
  const S0 = HR.data?.S || (await db.select('hr_settings'))[0]?.s || {}, locked = (await db.select('hr_payroll_runs', { eq: { cutoff_end: c.end } }))[0]?.status === 'approved';
  const otm = num((S0.day_types || {}).ordinary?.[1] || 1.25);
  return `${hrTabs('oot')}
    <div class="row hr-cut"><a class="btn ghost" href="#/hr/oot/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">${locked ? 'Approved, locked' : 'Out-of-town days in this cut-off'}</div></div><a class="btn ghost" href="#/hr/oot/${next.end}">›</a></div>
    <div class="card"><p class="small mut">An out-of-town catering day is paid <b>double</b>. Overtime that day is paid on the <b>base rate</b> (base hourly × ${otm}), not on the doubled rate. There is no time clock out of town, so a flagged day without punches is paid as a full day; type the overtime hours here if any.</p>
      ${rows.length ? `<div class="tw"><table class="hr-t"><thead><tr><th>Day</th><th>Staff</th><th>Event</th><th class="n">Overtime</th><th>Note</th><th></th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${fmtD(r.day)}</td><td>${esc(emp[r.employee_id]?.full_name || '?')}</td><td class="small">${esc(evName(evBy[r.event_id]))}</td><td class="n">${r.ot_min != null ? hrsTxt(r.ot_min) + ' h' : '<span class="mut">from punches</span>'}</td><td class="small">${esc(r.note || '')}</td>
          <td>${locked ? '' : `<button type="button" class="ghost sm danger" data-act="hrOotDel" data-e="${r.employee_id}" data-d="${r.day}">Remove</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">No out-of-town days in this cut-off yet.</p>'}</div>
    ${locked ? '' : `<form class="card mt" data-form="hrOotAdd"><h2>Flag out-of-town days</h2>
      <label>Event<select name="event_id" data-oot-ev><option value="">Not linked to an event</option>${evs.filter(e => e.status !== 'cancelled').map(e => `<option value="${e.id}" data-d="${e.event_date}">${esc(fmtD(e.event_date) + ' · ' + evName(e))}</option>`).join('')}</select></label>
      <div class="two"><label>From<input type="date" name="from" required value="${c.start <= today() && today() <= c.end ? today() : c.start}"></label><label>To<input type="date" name="to" required value="${c.start <= today() && today() <= c.end ? today() : c.start}"></label></div>
      <p class="small mut">Include travel days if they count as out-of-town days.</p>
      <fieldset class="oot-staff"><legend>Staff who went</legend>${staff.filter(e => e.active).map(e => `<label class="chk"><input type="checkbox" name="emp" value="${e.id}"> ${esc(e.full_name)} <span class="small mut">${esc(e.position || '')}</span></label>`).join('')}</fieldset>
      <div class="two"><label>Overtime hours per day <span class="small mut">(leave empty to use the punches)</span><input name="ot_h" type="number" min="0" max="24" step="0.5" inputmode="decimal"></label><label>Note<input name="note" maxlength="120" placeholder="e.g. Koronadal, left 3 AM"></label></div>
      <div class="row end mt"><button class="pri">Save out-of-town days</button></div></form>`}`;
}
document.addEventListener('change', e => {
  const s = e.target.closest('[data-oot-ev]'); if (!s) return;
  const d = s.selectedOptions[0]?.dataset.d, f = s.form; if (d) { f.from.value = d; f.to.value = d; }
});
FORMS.hrOotAdd = async (fd, form) => {
  const emps = [...form.querySelectorAll('[name=emp]:checked')].map(x => x.value);
  if (!emps.length) return toast('Tick the staff who went', true);
  if (fd.to < fd.from) return toast('"To" is before "From"', true);
  const days = []; for (let d = fd.from; d <= fd.to && days.length < 14; d = addDays(d, 1)) days.push(d);
  const ot = fd.ot_h === '' ? null : Math.round(num(fd.ot_h) * 60);
  const rows = emps.flatMap(id => days.map(d => ({ employee_id: id, day: d, event_id: fd.event_id || null, ot_min: ot, note: fd.note.trim() || null })));
  await db.upsert('hr_oot_days', rows, 'employee_id,day');
  HR.data = null; toast(`${rows.length} out-of-town day${rows.length > 1 ? 's' : ''} saved`); refresh();
};
ACT.hrOotDel = async el => { if (!confirm('Remove this out-of-town day?')) return; await db.remove('hr_oot_days', { employee_id: el.dataset.e, day: el.dataset.d }); HR.data = null; refresh(); };

// ================= Payroll → Service charge: daily SC from the BIR POS Z-reading (typed in), split by share among those who worked =================
const SC = {};
function scCalc(D, c) {
  const days = D.days.map(x => x.day), clock = {}, present = (s, d) => s.set[d] != null ? !!s.set[d] : (clock[s.id] ||= new Set(s.clock)).has(d);
  const staff = D.staff.filter(s => num(s.share) > 0 || s.clock.length || Object.keys(s.set).length);
  const shares = {}; days.forEach(d => shares[d] = staff.reduce((t, s) => t + (present(s, d) ? num(s.share) : 0), 0));
  const amt = Object.fromEntries(D.days.map(x => [x.day, num(x.amount)])), per = Object.fromEntries(days.map(d => [d, shares[d] ? amt[d] / shares[d] : 0]));
  // centavos: round down, then hand the leftover centavos to the largest remainders, so the shares add up to the service charge exactly
  const raw = staff.map(s => { const pd = days.filter(d => present(s, d)); return { s, pd, c: pd.reduce((t, d) => t + per[d] * num(s.share), 0) * 100 }; });
  const pool = Math.round(days.reduce((t, d) => t + (shares[d] ? amt[d] : 0), 0) * 100); let left = pool - raw.reduce((t, r) => t + Math.floor(r.c + 1e-6), 0);
  raw.map((r, i) => [r.c - Math.floor(r.c + 1e-6), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { raw[i].cents = Math.floor(raw[i].c + 1e-6) + (left > 0 && raw[i].c > 0 ? (left--, 1) : 0); });
  const rows = raw.map(({ s, pd, cents }) => { const earned = cents / 100, ded = num(s.line?.deduction), adv = num(s.line?.advance);
    return { ...s, pd, days: pd.length, earned, ded, adv, net: Math.round((earned - ded - adv) * 100) / 100 }; });
  const total = days.reduce((t, d) => t + amt[d], 0), unshared = days.filter(d => amt[d] > 0 && !shares[d]);
  return { days, staff: rows, present, shares, amt, per, total, given: rows.reduce((t, r) => t + r.earned, 0), unshared };
}
async function hrScPage(at) {
  const c = cutoffOf(/^\d{4}-\d\d-\d\d$/.test(at || '') ? at : today()), prev = cutoffShift(c, -1), next = cutoffShift(c, 1);
  let D; try { D = await db.rpc('hr_sc', { p_from: c.start, p_to: c.end }); }
  catch (e) { if (/hr_sc|function/i.test(e.message)) return `${hrTabs('sc')}<div class="card"><p>Service charge needs the latest database update (SQL 68).</p></div>`; throw e; }
  const X = scCalc(D, c), locked = !!D.run?.released_at; SC.D = D; SC.c = c; SC.X = X;
  const dl = d => `${DAYN[dow(d)][0]}<br>${+d.slice(8)}`;
  const cell = (s, d) => { const on = X.present(s, d), set = s.set[d] != null, clk = s.clock.includes(d);
    return `<td class="sc-c${on ? ' on' : ''}${set ? ' set' : ''}"${locked ? '' : ` data-scday="${s.id}|${d}|${on ? 0 : 1}|${clk ? 1 : 0}" role="button" tabindex="0"`} title="${esc(s.name)} · ${fmtD(d)}: ${on ? 'worked' : 'did not work'}${set ? ' (set by HR)' : clk ? ' (time clock)' : ''}">${on ? '✓' : ''}</td>`; };
  return `${hrTabs('sc')}<div class="row hr-cut"><a class="btn ghost" href="#/hr/sc/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">${locked ? `Released ${esc(fmtD(D.run.release_date))}${D.run.by ? ' by ' + esc(D.run.by) : ''}` : 'Not released yet'}</div></div><a class="btn ghost" href="#/hr/sc/${next.start}">›</a></div>
    <div class="tm-k sc-k"><div><b>${peso(X.total)}</b><span>service charge in this cut-off</span></div><div><b>${X.staff.filter(r => r.days).length}</b><span>people who worked</span></div><div class="${X.unshared.length ? 'bad' : ''}"><b>${X.unshared.length}</b><span>days with SC but no one present</span></div><div><b>${peso(X.staff.reduce((t, r) => t + r.net, 0))}</b><span>net to release</span></div></div>
    ${locked ? `<p class="alert small">This cut-off is released and locked.${isAdmin() ? ' <button type="button" class="lnk" data-act="scReopen">Reopen</button>' : ''}</p>` : ''}
    <section class="card"><h2>1. Daily service charge</h2><p class="small mut">Type each day's <b>Service charge</b> from the BIR-registered POS Z-reading. Days already entered on Sales → Registered POS Z-reading show here.</p>
      <div class="sc-days">${D.days.map(x => `<label class="${dow(x.day) === 0 ? 'sun' : ''}"><span>${esc(fmtD(x.day).split(',')[0])} ${+x.day.slice(8)}</span><input type="number" step="0.01" min="0" inputmode="decimal" value="${x.amount != null && num(x.amount) ? num(x.amount) : ''}" placeholder="0" data-scamt="${x.day}"${locked ? ' disabled' : ''}></label>`).join('')}</div></section>
    <section class="card"><h2>2. Who worked</h2><p class="small mut">✓ comes from the time clock. Tap a box to change it (blue = changed by HR; tap again to put it back). Share: 1 = full, 0.5 = half, 0 = not in the service charge.</p>
      <div class="tw"><table class="sc-t"><thead><tr><th>Name</th><th class="n">Share</th>${X.days.map(d => `<th class="${dow(d) === 0 ? 'sun' : ''}">${dl(d)}</th>`).join('')}<th class="n">Days</th><th class="n">SC</th></tr></thead><tbody>
      ${X.staff.map(s => `<tr class="${s.active ? '' : 'mut'}"><td><b>${esc(s.name)}</b><div class="small mut">${esc([s.code, s.dept].filter(Boolean).join(' · '))}</div></td>
        <td class="n"><input class="sc-sh" type="number" step="0.25" min="0" max="3" value="${num(s.share)}" data-scshare="${s.id}"${locked ? ' disabled' : ''}></td>${X.days.map(d => cell(s, d)).join('')}<td class="n">${s.days}</td><td class="n"><b>${peso(s.earned)}</b></td></tr>`).join('')}
      </tbody><tfoot><tr><td>Shares present</td><td></td>${X.days.map(d => `<td class="n small">${X.shares[d] ? +X.shares[d].toFixed(2) : ''}</td>`).join('')}<td></td><td></td></tr>
        <tr><td>Per full share</td><td></td>${X.days.map(d => `<td class="n small${X.amt[d] && !X.shares[d] ? ' bad-t' : ''}">${X.amt[d] ? (X.shares[d] ? Math.round(X.per[d]).toLocaleString('en-PH') : '!') : ''}</td>`).join('')}<td></td><td class="n">${peso(X.given)}</td></tr></tfoot></table></div>
      ${X.unshared.length ? `<p class="alert warn small">${X.unshared.map(d => esc(fmtD(d))).join(', ')}: service charge entered but nobody is marked as working, so it isn't shared yet.</p>` : ''}</section>
    <section class="card"><h2>3. Release</h2><p class="small mut">Less breakage or other deductions and any advance already given. Then print the release sheet for signatures.</p>
      <div class="tw"><table class="sc-r"><thead><tr><th>Name</th><th class="n">Days</th><th class="n">SC earned</th><th class="n">Deductions</th><th class="n">Advance given</th><th class="n">Net to receive</th><th>Remarks</th></tr></thead><tbody>
      ${X.staff.filter(r => r.days || r.earned || r.ded || r.adv).map(r => `<tr data-scline="${r.id}"><td><b>${esc(r.name)}</b></td><td class="n">${r.days}</td><td class="n">${peso(r.earned)}</td>
        <td class="n"><input type="number" step="0.01" min="0" name="ded" value="${r.ded || ''}" placeholder="0"${locked ? ' disabled' : ''}></td><td class="n"><input type="number" step="0.01" min="0" name="adv" value="${r.adv || ''}" placeholder="0"${locked ? ' disabled' : ''}></td>
        <td class="n"><b>${peso(r.net)}</b></td><td><input name="rem" maxlength="120" value="${esc(r.line?.remarks || '')}"${locked ? ' disabled' : ''}></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td></td><td class="n">${peso(X.given)}</td><td class="n">${peso(X.staff.reduce((t, r) => t + r.ded, 0))}</td><td class="n">${peso(X.staff.reduce((t, r) => t + r.adv, 0))}</td><td class="n"><b>${peso(X.staff.reduce((t, r) => t + r.net, 0))}</b></td><td></td></tr></tfoot></table></div>
      <div class="row hr-acts"><button type="button" data-act="scPrint" data-what="release">Release sheet (signatures)</button><button type="button" data-act="scPrint" data-what="daily">Daily SC &amp; attendance</button>
        <span class="sp"></span>${locked ? '' : `<label class="inline small">Release date <input type="date" id="sc-rel" value="${today()}"></label><button type="button" class="pri" data-act="scRelease">Release and lock</button>`}</div></section>`;
}
async function scSaveLine(tr) {
  const v = n => tr.querySelector(`[name=${n}]`)?.value;
  await db.rpc('hr_sc_line_set', { p_cutoff_end: SC.c.end, p_emp: tr.dataset.scline, p_deduction: num(v('ded')), p_advance: num(v('adv')), p_remarks: v('rem') || '' });
}
document.addEventListener('change', async e => {
  if (current !== 'hr' || !SC.c) return;
  try {
    const a = e.target.closest('[data-scamt]'); if (a) { await db.rpc('hr_sc_day_set', { p_day: a.dataset.scamt, p_amount: a.value === '' ? 0 : num(a.value) }); toast('Saved'); return refresh(); }
    const sh = e.target.closest('[data-scshare]'); if (sh) { await db.rpc('hr_sc_share_set', { p_emp: sh.dataset.scshare, p_share: num(sh.value) }); toast('Share saved'); return refresh(); }
    const tr = e.target.closest('[data-scline]'); if (tr) { await scSaveLine(tr); toast('Saved'); return refresh(); }
  } catch (err) { toast(err.message, true); }
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-scday]'); if (!b || current !== 'hr') return;
  const [emp, d, want, clk] = b.dataset.scday.split('|');
  // back to what the time clock says → remove HR's change; otherwise set it
  const val = (want === '1') === (clk === '1') ? null : want === '1';
  try { await db.rpc('hr_sc_attend_set', { p_emp: emp, p_day: d, p_present: val }); refresh(); } catch (err) { toast(err.message, true); }
});
ACT.scRelease = async () => {
  const X = SC.X, c = SC.c, rel = document.getElementById('sc-rel')?.value || today();
  if (X.unshared.length && !confirm('Some days have service charge but nobody marked as working. Release anyway?')) return;
  if (!confirm(`Release ${peso(X.staff.reduce((t, r) => t + r.net, 0))} for ${cutoffName(c)} and lock it?`)) return;
  const snap = { total: X.total, per: X.per, staff: X.staff.map(r => ({ id: r.id, name: r.name, share: r.share, days: r.days, earned: r.earned, ded: r.ded, adv: r.adv, net: r.net })) };
  await db.rpc('hr_sc_release', { p_from: c.start, p_to: c.end, p_release: rel, p_snapshot: snap }); toast('Released and locked'); refresh();
};
ACT.scReopen = async () => { if (!confirm('Reopen this cut-off so it can be changed?')) return; await db.rpc('hr_sc_reopen', { p_to: SC.c.end }); toast('Reopened'); refresh(); };
ACT.scPrint = async el => {
  const X = SC.X, c = SC.c, D = SC.D; if (!X) return;
  const [S0] = await db.select('hr_settings', { limit: 1 }).catch(() => [{}]); const S = S0?.s || {};
  const head = what => `<div class="hd"><div><b>${esc(S.company || "ROMUALDO'S")}</b><small>${esc(S.branch || '')}</small></div><div style="text-align:right"><b>${what}</b><small>Cut-off ${cutoffName(c)}${D.run?.release_date ? ' · Release ' + fmtD(D.run.release_date) : ''}</small></div></div>`;
  const draft = D.run?.released_at ? '' : '<p style="color:#b42318;font-weight:700;margin:0 0 6px">DRAFT: not yet released</p>';
  const R = X.staff.filter(r => r.days || r.earned);
  if (el.dataset.what === 'release') hrPrintDoc('Service charge release ' + cutoffName(c), `${head('SERVICE CHARGE RELEASE')}${draft}<table><thead><tr><th style="width:5%">No.</th><th>Full name</th><th class="n">Share</th><th class="n">Days</th><th class="n">SC earned</th><th class="n">Less: deductions</th><th class="n">Less: advance</th><th class="n">Net to receive</th><th style="width:20%">Signature</th><th style="width:11%">Date received</th></tr></thead><tbody>
      ${R.map((r, i) => `<tr style="height:11mm"><td>${i + 1}</td><td>${esc(r.name)}${r.line?.remarks ? `<div class="small">${esc(r.line.remarks)}</div>` : ''}</td><td class="n">${num(r.share)}</td><td class="n">${r.days}</td><td class="n">${peso(r.earned)}</td><td class="n">${r.ded ? peso(r.ded) : ''}</td><td class="n">${r.adv ? peso(r.adv) : ''}</td><td class="n"><b>${peso(r.net)}</b></td><td></td><td></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">Total (${R.length})</td><td class="n">${peso(X.given)}</td><td class="n">${peso(R.reduce((t, r) => t + r.ded, 0))}</td><td class="n">${peso(R.reduce((t, r) => t + r.adv, 0))}</td><td class="n">${peso(R.reduce((t, r) => t + r.net, 0))}</td><td colspan="2"></td></tr></tfoot></table>
      <p class="small">Service charge for the cut-off: ${peso(X.total)}, from the BIR-registered POS Z-readings. Shared each day among those who worked, by share.</p>${hrSigs(S)}`, true);
  else hrPrintDoc('Daily service charge and attendance ' + cutoffName(c), `${head('DAILY SERVICE CHARGE & ATTENDANCE')}${draft}<table style="font-size:8pt"><thead><tr><th>Name</th><th class="n">Share</th>${X.days.map(d => `<th class="n">${DAYN[dow(d)][0]} ${+d.slice(8)}</th>`).join('')}<th class="n">Days</th><th class="n">SC</th></tr>
      <tr><th>Service charge</th><th></th>${X.days.map(d => `<th class="n">${X.amt[d] ? Math.round(X.amt[d]).toLocaleString('en-PH') : ''}</th>`).join('')}<th></th><th class="n">${peso(X.total)}</th></tr></thead><tbody>
      ${R.map(r => `<tr><td>${esc(r.name)}</td><td class="n">${num(r.share)}</td>${X.days.map(d => `<td class="n">${X.present(r, d) ? '✓' : ''}</td>`).join('')}<td class="n">${r.days}</td><td class="n">${peso(r.earned)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Per full share</td><td></td>${X.days.map(d => `<td class="n">${X.per[d] ? Math.round(X.per[d]).toLocaleString('en-PH') : ''}</td>`).join('')}<td></td><td class="n">${peso(X.given)}</td></tr></tfoot></table>${hrSigs(S)}`, true);
};
// Overtime to approve: reasons from staff; approving pays it (hr_days.ot_approved_min), declining keeps it unpaid
async function hrOtPage(at) {
  const c = cutoffOf(/^\d{4}-\d\d-\d\d$/.test(at || '') ? at : today()), prev = cutoffShift(c, -1), next = cutoffShift(c, 1);
  let L; try { L = await db.rpc('hr_ot_requests', { p_from: c.start, p_to: c.end }); }
  catch (e) { if (/hr_ot_requests|function/i.test(e.message)) return `${hrTabs('ot')}<div class="card"><p>Overtime needs the latest database update (SQL 65).</p></div>`; throw e; }
  const pend = L.filter(o => o.status === 'pending'), done = L.filter(o => o.status !== 'pending');
  const item = o => `<div class="li ot-li"><div class="li-main"><div><b>${esc(o.name)}</b> <span class="small mut">${esc(o.code || '')}</span> · ${esc(fmtD(o.day))} · <b>${hrsTxt(o.minutes)} h</b> past the shift</div>
      <div class="small">${o.reason ? 'Reason: ' + esc(o.reason) + (o.asked_by ? ' · asked by ' + esc(o.asked_by) : '') : '<span class="bad-t">No reason given yet</span>'}</div>
      ${o.status === 'pending' ? '' : `<div class="small mut">${o.status === 'approved' ? 'Approved ' + hrsTxt(o.approved_min) + ' h' : 'Not approved'}${o.decided_by ? ' by ' + esc(o.decided_by) : ''}${o.hr_note ? ' · ' + esc(o.hr_note) : ''}</div>`}</div>
    ${o.status === 'pending' ? `<div class="ot-act"><label class="small">Hours to pay<input type="number" step="0.5" min="0" value="${hrsTxt(o.minutes) || 0}" data-othrs="${o.id}"></label>
      <button type="button" class="pri sm" data-act="hrOt" data-id="${o.id}" data-ok="1">Approve</button><button type="button" class="ghost sm" data-act="hrOt" data-id="${o.id}">Decline</button></div>` : chip(o.status === 'approved' ? 'Approved' : 'Not approved', o.status === 'approved' ? 'ok' : 'bad')}</div>`;
  return `${hrTabs('ot')}<div class="row hr-cut"><a class="btn ghost" href="#/hr/ot/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">Pay day ${fmtD(c.pay)}</div></div><a class="btn ghost" href="#/hr/ot/${next.start}">›</a></div>
    <section class="card"><div class="row"><h2>Overtime to approve</h2><span class="sp"></span>${pend.length > 1 ? `<button type="button" class="pri" data-act="hrOtAll" data-ids="${pend.map(o => o.id).join(',')}">Approve all ${pend.length} (${hrsTxt(pend.reduce((t, o) => t + num(o.minutes), 0))} h)</button>` : ''}</div>
      <p class="small mut">Staff get an alert when they stay one overtime block past their shift, and give a reason here. Overtime with no decision is not paid. <b>Approve all</b> pays the hours typed in each box; change a box first to pay less, or decline that one.</p>
      ${pend.length ? `<div class="list">${pend.map(item).join('')}</div>` : '<p class="small mut">Nothing waiting.</p>'}</section>
    ${done.length ? `<section class="card"><h2>Decided</h2><div class="list">${done.map(item).join('')}</div></section>` : ''}`;
}
// Questionable activity on the time clock: owner + HR review each item (Looks fine / Note), photos to check faces
const QA_KIND = { photo: 'No photo', buddy: 'Same device, two people', pin: 'Wrong PIN', dayoff: 'In on a day off', leave: 'In while on leave', inactive: 'Inactive staff',
  early: 'Very early time-in', night: 'Late-night punch', noout: 'No time-out', late: 'Late 3+ times', break: 'Break / lunch', requests: 'Many missed-punch requests', ot: 'Overtime, no reason' };
async function hrActPage(at, kindF) {
  const c = cutoffOf(/^\d{4}-\d\d-\d\d$/.test(at || '') ? at : today()), prev = cutoffShift(c, -1), next = cutoffShift(c, 1);
  let L; try { L = await db.rpc('hr_activity', { p_from: c.start, p_to: c.end }); }
  catch (e) { if (/hr_activity|function/i.test(e.message)) return `${hrTabs('act')}<div class="card"><p>Activity needs the latest database update (SQL 66).</p></div>`; throw e; }
  const kinds = [...new Set(L.map(i => i.kind))], show = L.filter(i => !kindF || i.kind === kindF), open = show.filter(i => !i.review), seen = show.filter(i => i.review);
  const byDay = {}; open.forEach(i => (byDay[i.day] ||= []).push(i));
  const card = i => `<div class="qa-i ${i.level}${i.review ? ' rev' : ''}">${i.punch ? `<div class="qa-ph" data-qaphoto="${i.punch}">${i.has_photo ? '<span>Loading photo…</span>' : '<span>No photo</span>'}</div>` : ''}
      <div class="qa-b"><div><b>${esc(i.name)}</b> <span class="small mut">${esc(i.code || '')}</span> ${chip(QA_KIND[i.kind] || i.kind, i.level === 'bad' ? 'bad' : 'warn')}</div>
        <div>${esc(i.text)}</div>${i.extra?.other_punch ? `<div class="qa-ph sm" data-qaphoto="${i.extra.other_punch}"><span>…</span></div>` : ''}
        ${i.review ? `<div class="small mut">${i.review.status === 'ok' ? 'Looks fine' : 'Note: ' + esc(i.review.note || '')} · ${esc(i.review.by || '')}, ${esc(ago(i.review.at))} <button type="button" class="lnk small" data-act="qaRev" data-key="${esc(i.key)}" data-st="clear">Undo</button></div>`
          : `<div class="row qa-btn"><button type="button" class="ghost sm" data-act="qaRev" data-key="${esc(i.key)}" data-st="ok">Looks fine</button><button type="button" class="ghost sm" data-act="qaRev" data-key="${esc(i.key)}" data-st="note">Note / incident</button></div>`}</div></div>`;
  setTimeout(qaPhotos, 50);
  return `${hrTabs('act')}<div class="row hr-cut"><a class="btn ghost" href="#/hr/act/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">${open.length} to look at · ${seen.length} reviewed</div></div><a class="btn ghost" href="#/hr/act/${next.start}">›</a>
      <select data-qakind="${c.end}"><option value="">All kinds (${L.length})</option>${kinds.map(k => opt(k, `${QA_KIND[k] || k} (${L.filter(i => i.kind === k).length})`, k === kindF)).join('')}</select></div>
    <p class="small mut">Things on the time clock worth a second look. Check each one and mark it <b>Looks fine</b>, or write a note for an incident report. HR gets a poke at 9 AM when there are new ones.</p>
    ${open.length ? Object.entries(byDay).map(([d, l]) => `<section class="card"><h2>${esc(fmtD(d))}</h2>${l.map(card).join('')}</section>`).join('') : '<div class="card mut">Nothing new to look at.</div>'}
    ${seen.length ? `<details class="card"><summary><b>Reviewed (${seen.length})</b></summary>${seen.map(card).join('')}</details>` : ''}`;
}
async function qaPhotos() {
  for (const el of document.querySelectorAll('[data-qaphoto]')) {
    if (el.dataset.done) continue; el.dataset.done = 1;
    try {
      const src = await db.rpc('hr_punch_photo', { p_punch: +el.dataset.qaphoto });
      if (src) { const u = /^(data:|https?:)/.test(src) ? src : 'data:image/jpeg;base64,' + src; el.innerHTML = `<img src="${esc(u)}" alt="Punch photo" loading="lazy">`; el.onclick = () => window.open(u, '_blank'); }
      else el.innerHTML = '<span>No photo</span>';
    } catch (e) { el.innerHTML = '<span>Photo not available</span>'; }
  }
}
ACT.qaRev = async el => {
  let note = '';
  if (el.dataset.st === 'note') { note = prompt('What happened? (saved with your name and the time)'); if (!note) return; }
  await db.rpc('hr_activity_review', { p_key: el.dataset.key, p_status: el.dataset.st, p_note: note });
  toast(el.dataset.st === 'clear' ? 'Back on the list' : 'Saved'); refresh();
};
document.addEventListener('change', e => { const s = e.target.closest('[data-qakind]'); if (s) location.hash = `#/hr/act/${s.dataset.qakind}${s.value ? '/' + s.value : ''}`; });
ACT.hrOt = async el => {
  const ok = !!el.dataset.ok, hrs = num(document.querySelector(`[data-othrs="${el.dataset.id}"]`)?.value);
  const note = ok ? '' : (prompt('Reason for declining (optional, the staff member sees it):') ?? null);
  if (note === null) return;
  await db.rpc('hr_ot_decide', { p_id: +el.dataset.id, p_ok: ok, p_minutes: ok ? Math.round(hrs * 60) : 0, p_note: note || '' });
  toast(ok ? 'Approved. It is now in the payroll.' : 'Declined. The overtime stays unpaid.'); HR.data = null; HR.pendAt = 0; refresh();
};
const flagCls = l => l === 'bad' ? 'bad-t' : l === 'info' ? 'mut' : 'warn-t';
routes.hr = async arg => {
  if (!hrCan()) return '<div class="card">Payroll is for the owner and the Finance role.</div>';
  const [tab, a1, a2] = (arg || '').split('/');
  try { await db.select('hr_settings', { limit: 1 }); } catch (e) { return `${hrTabs('')}<div class="card"><p>Payroll needs the latest database update (SQL 35).</p></div>`; }
  await hrPendCount().catch(() => 0);
  if (!tab || tab === 'today') return hrTodayPage();
  if (tab === 'approve') return hrApprovePage();
  if (tab === 'staff') return hrStaffPage();
  if (tab === 'fix') return hrReqPage();
  if (tab === 'ot') return hrOtPage(a1);
  if (tab === 'oot') return hrOotPage(a1);
  if (tab === 'act') return hrActPage(a1, a2);
  if (tab === 'sc') return hrScPage(a1);
  if (tab === 'ded') return hrDedPage(a1);
  if (tab === 'settings') return hrSettingsPage();
  if (tab === 'p') return hrPersonPage(a1, a2);
  const c = cutoffOf(tab === 'c' && /^\d{4}-\d\d-\d\d$/.test(a1 || '') ? a1 : today());
  const D = HR.data = await hrLoad(c); HR.c = c;
  const L = D.lines, T = hrTotals(L), approved = D.run?.status === 'approved';
  const allFlags = L.flatMap(l => l.flags.map(f => ({ ...f, l }))), bad = allFlags.filter(f => f.level === 'bad'), warn = allFlags.filter(f => f.level === 'warn');
  const prev = cutoffShift(c, -1), next = cutoffShift(c, 1), chk = hrChecks(L, c, approved);
  return `${hrTabs('')}
    <div class="row hr-cut"><a class="btn ghost" href="#/hr/c/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">Pay day ${fmtD(c.pay)} · ${approved ? `Approved ${D.run.approved_at ? fmtD(D.run.approved_at) : ''}, locked` : 'Draft: updates as punches come in'}</div></div><a class="btn ghost" href="#/hr/c/${next.end}">›</a>
      <span class="sp"></span><span class="chip ${approved ? 'ok' : 'warn'}">${approved ? 'Approved' : 'Draft'}</span></div>
    <div class="kpis hr-k"><div><span>Net pay</span><b>${peso(T.net)}</b><small>${L.length} people</small></div><div><span>Gross pay</span><b>${peso(T.gross)}</b><small>deductions ${peso(T.ded)}</small></div>
      ${L.some(l => l.govLater) ? `<div><span>Government (employee share)</span><b>${peso(L.reduce((t, l) => t + num(l.govLater?.total), 0))}</b><small>taken when the cut-off ends, so pay doesn't look negative mid-cut-off</small></div>`
        : `<div><span>Government (employee share)</span><b>${peso(T.sss + T.ph + T.pagibig)}</b><small>SSS ${peso(T.sss)} · PhilHealth ${peso(T.ph)} · Pag-IBIG ${peso(T.pagibig)}</small></div>`}
      <div><span>To check</span><b class="${bad.length ? 'bad-t' : warn.length ? 'warn-t' : ''}">${chk.bad.length}</b><small>must fix${chk.warn.length ? ` · ${chk.warn.length} to review` : ''}</small></div></div>
    <div class="row hr-acts"><button type="button" data-act="hrPrint" data-what="register">Payroll register</button><button type="button" data-act="hrPrint" data-what="slips">Payslips</button><button type="button" data-act="hrPrint" data-what="sign">Signing sheet</button>
      <span class="sp"></span>${approved ? (isAdmin() ? '<button type="button" class="ghost danger" data-act="hrReopen">Reopen</button>' : '') : `<button type="button" class="pri" data-act="hrApprove">Approve and lock</button>`}</div>
    ${chk.bad.length || chk.warn.length ? `<section class="card hr-chk"><h2>To check before approving</h2>
      ${chk.bad.length ? chk.bad.map(chk.row).join('') : '<p class="ok-t small">Nothing that must be fixed.</p>'}
      ${chk.warn.length ? `<details class="hr-more"><summary>Show ${chk.warn.length} more to review</summary>${chk.warn.map(chk.row).join('')}</details>` : ''}</section>` : `<p class="ok-t">Nothing to check. Every day is accounted for.</p>`}
    <section class="card"><div class="tw"><table class="hr-t"><thead><tr><th>Code</th><th>Name</th><th class="n">Days</th><th class="n">Absent</th><th class="n">Late / UT / OB min</th><th class="n">OT h</th><th class="n">Gross</th><th class="n">Deductions</th><th class="n">Net pay</th><th class="n">Checks</th></tr></thead><tbody>
      ${L.map(l => `<tr class="hr-row" data-href="#/hr/p/${l.id}/${c.end}"><td>${esc(l.code)}</td><td><b>${esc(l.name)}</b><div class="small mut">${esc(l.position || '')}${l.active ? '' : ' · inactive'}</div></td><td class="n">${l.daysWorked}</td><td class="n">${l.absent || ''}</td><td class="n">${l.late + l.under + l.over || ''}</td><td class="n">${l.otMin ? hrsTxt(l.otMin) : ''}</td>
        <td class="n">${peso(l.gross)}</td><td class="n">${peso(l.ded)}</td><td class="n"><b>${peso(l.net)}</b></td><td class="n">${l.flags.filter(f => f.level !== 'info').length ? `<span class="${l.flags.some(f => f.level === 'bad') ? 'bad-t' : 'warn-t'}">${l.flags.filter(f => f.level !== 'info').length}</span>` : '<span class="ok-t">OK</span>'}</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="6">Total</td><td class="n">${peso(T.gross)}</td><td class="n">${peso(T.ded)}</td><td class="n">${peso(T.net)}</td><td></td></tr></tfoot></table></div></section>
    <p class="small mut">Rules: ${esc(D.S.wage_order || '')}, minimum wage ${peso(D.S.min_wage)}. ${D.S.shift_hours} h shift (${D.S.paid_hours} h paid), grace ${D.S.grace_min} min, OT in ${D.S.ot_block_min}-min blocks${D.S.ot_needs_approval ? ' with approval' : ''}. Change them in Setup.</p>`;
};
// "To check": one line per person per kind of problem, must-fix first, each with the button that fixes it here
function hrChecks(L, c, locked) {
  const kindOf = t => /^Missing time-out/.test(t) ? ['out', 'missing time-out', 'Fix time'] : /^Missing time-in/.test(t) ? ['in', 'missing time-in', 'Fix time']
    : /overtime not approved/.test(t) ? ['ot', 'overtime not approved yet'] : /^Absent/.test(t) ? ['abs', 'absent, no punches', 'Mark day'] : /^No pay rate/.test(t) ? ['rate', 'no pay rate set'] : /below the minimum wage/.test(t) ? ['wage', null]
    : /^Net pay is negative/.test(t) ? ['neg', null] : /never came back in/.test(t) ? ['brk', 'break or lunch never closed', 'Fix time'] : /separate time-ins/.test(t) ? ['multi', 'more than one time-in on a day', 'Check']
    : /only \d+ minutes/.test(t) ? ['short', 'very short time in to time out', 'Check'] : /^Late \d+ times/.test(t) ? ['late', null] : ['x:' + t, null];
  const G = {};
  L.forEach(l => l.flags.filter(f => f.level !== 'info').forEach(f => {
    const [k, label, btn] = kindOf(f.text), key = l.id + '|' + k, g = G[key] ||= { l, k, label: label || f.text.replace(/\.$/, ''), btn, level: f.level, days: [], hours: 0, n: 0 };
    g.n++; if (f.level === 'bad') g.level = 'bad'; if (f.day) g.days.push(f.day);
    const h = /([\d.]+) h overtime/.exec(f.text); if (h) g.hours += num(h[1]);
  }));
  const all = Object.values(G).sort((a, b) => a.l.name.localeCompare(b.l.name));
  const md = d => fmtD(d).replace(/^\w+, /, '').replace(/, \d{4}$/, '');
  const row = g => {
    const what = g.k === 'ot' ? `${g.n} overtime claim${g.n > 1 ? 's' : ''}, ${hrsTxt(g.hours * 60)} h, not approved yet` : g.n > 1 && g.days.length ? `${g.n} days: ${esc(g.label)}` : esc(g.label);
    const act = locked ? '' : g.k === 'ot' ? '<a class="btn pri sm" href="#/hr/approve">Approve overtime</a>'
      : g.k === 'rate' || g.k === 'wage' ? `<button type="button" class="pri sm" data-act="hrRate" data-id="${g.l.id}" data-name="${esc(g.l.name)}">Set rate</button>`
      : g.btn && g.days.length ? g.days.map(d => `<button type="button" class="${g.level === 'bad' ? 'pri' : 'ghost'} sm" data-act="hrFix" data-id="${g.l.id}" data-d="${d}">${esc(g.btn)} · ${esc(md(d))}</button>`).join('')
      : `<a class="btn ghost sm" href="#/hr/p/${g.l.id}/${c.end}">Open</a>`;
    return `<div class="hr-cg ${g.level}"><a href="#/hr/p/${g.l.id}/${c.end}"><b>${esc(g.l.name)}</b></a><span class="${flagCls(g.level)}">${what}</span><div class="hr-cb">${act}</div></div>`;
  };
  return { bad: all.filter(g => g.level === 'bad'), warn: all.filter(g => g.level !== 'bad'), row };
}
ACT.hrRate = el => {
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="hrRate"><div class="row"><h2>Pay rate · ${esc(el.dataset.name || '')}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <input type="hidden" name="id" value="${el.dataset.id}">
    <label>Daily rate (PHP)<input name="rate" type="number" min="1" step="0.01" inputmode="decimal" required></label>
    <p class="small mut">For a monthly rate, shift start, rest days and contributions, use Setup → Staff pay.</p>
    <div class="row end mt"><button class="pri">Save rate</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=rate]').focus();
};
FORMS.hrRate = async (fd, form) => {
  await db.upsert('hr_pay_profiles', { employee_id: fd.id, pay_basis: 'daily', daily_rate: num(fd.rate), updated_at: new Date().toISOString() }, 'employee_id');
  form.closest('.modal')?.remove(); HR.data = null; toast('Rate saved'); refresh();
};

// ---- Today: who is in, on break or late; open breaks and shifts; what waits on HR ----
async function hrTodayPage() {
  const t = today(), [atWork, staff, P] = await Promise.all([teamToday().catch(() => ''), db.rpc('hr_staff').catch(() => []), db.rpc('hr_punches', { p_from: addDays(t, -1), p_to: t }).catch(() => [])]);
  const nm = Object.fromEntries((staff || []).map(e => [e.id, e])), by = {};
  (P || []).forEach(p => (by[p.employee_id] ||= []).push(p));
  const now = Date.now(), mins = x => Math.round((now - new Date(x)) / 60000), hm = x => fmtHM(x);
  const brk = [], shift = [];
  Object.entries(by).forEach(([id, ps]) => {
    ps.sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
    const last = ps[ps.length - 1]; if (!last || last.kind === 'out' || now - new Date(last.punched_at) > 20 * 36e5) return;
    const tin = [...ps].reverse().find(p => p.kind === 'in'), e = nm[id] || {};
    if (/_out$/.test(last.kind)) { const lunch = last.kind === 'lunch_out', m = mins(last.punched_at), lim = lunch ? 75 : 30;
      brk.push({ e, txt: `On ${lunch ? 'lunch' : 'break'} since ${mnlDate(last.punched_at) < t ? 'yesterday ' : ''}${hm(last.punched_at)} · ${m < 120 ? m + ' min' : hrsTxt(m) + ' h'}`, bad: m > lim }); }
    if (tin && mins(tin.punched_at) >= 600) shift.push({ e, txt: `Clocked in ${mnlDate(tin.punched_at) < t ? 'yesterday ' : ''}${hm(tin.punched_at)} · ${hrsTxt(mins(tin.punched_at))} h, no time-out` });
  });
  const pend = HR.pend || { fx: [], ot: [], lv: [] }, n = HR.pendN || 0;
  const li = x => `<div class="tm-r"><b>${esc(x.e.full_name || '?')}</b><span class="small mut">${esc(x.e.position || '')}</span><span class="tm-st ${x.bad === false ? 'warn' : 'bad'}">${esc(x.txt)}</span></div>`;
  return `${hrTabs('today')}
    ${n ? `<a class="hr-wait" href="#/hr/approve"><b>${n} waiting for your decision</b><span>${[pend.fx.length && `${pend.fx.length} missed-punch fix${pend.fx.length > 1 ? 'es' : ''}`, pend.ot.length && `${pend.ot.length} overtime`, pend.lv.length && `${pend.lv.length} leave`].filter(Boolean).join(' · ')}</span><em>Open →</em></a>` : '<p class="ok-t small">Nothing waiting for a decision.</p>'}
    ${brk.length || shift.length ? `<section class="card hr-open"><h2>Open right now</h2>
      ${brk.length ? `<h3>On break or lunch</h3><div class="tm-list">${brk.map(li).join('')}</div>` : ''}
      ${shift.length ? `<h3>Over 10 hours with no time-out</h3><div class="tm-list">${shift.map(x => li({ ...x, bad: true })).join('')}</div>` : ''}
      <p class="small mut">Staff on a break past 30 minutes (lunch 75) get a poke on their phone; at 45 (lunch 90) the supervisors and the owner get one too.</p></section>` : ''}
    ${atWork}`;
}

// ---- To approve: one inbox for missed-punch fixes, overtime and leave ----
async function hrApprovePage() {
  await hrPendCount(true).catch(() => 0);
  const P = HR.pend || { fx: [], ot: [], lv: [] }, tm = t => t ? fmtHM(atMnl('2000-01-01', String(t).slice(0, 5))) : '';
  const items = [
    ...P.fx.map(r => ({ d: r.work_date, html: `<div class="ap-c"><div class="ap-h"><b>${esc(r.full_name)}</b>${chip('Missed punch', 'bad')}<span class="small mut">${esc(fmtD(r.work_date))}</span></div>
      <div>${esc(PK_L[r.kind] || r.kind)} at <b>${tm(r.at_time)}</b></div><div class="small">Reason: ${esc(r.reason)}${r.witness ? ` · witness: ${esc(r.witness)}` : ''}</div>
      <div class="ap-b"><button type="button" class="pri sm" data-act="hrReq" data-id="${r.id}" data-ok="1" data-quick="1">Approve</button><button type="button" class="ghost sm" data-act="hrReq" data-id="${r.id}" data-ok="0">Decline</button></div></div>` })),
    ...P.lv.map(l => ({ d: l.from_day, html: `<div class="ap-c"><div class="ap-h"><b>${esc(l.name)}</b>${chip(LEAVE_K[l.kind] || 'Leave', 'info')}<span class="small mut">${esc(leaveDays(l))}</span></div>
      <div class="small">Reason: ${esc(l.reason)} · paid leave used ${num(l.used)} of ${num(l.allowance)} this year</div>
      <div class="ap-b">${l.kind === 'unpaid' ? `<button type="button" class="pri sm" data-act="hrLeave" data-id="${l.id}" data-ok="1" data-paid="">Approve</button>` : `<button type="button" class="pri sm" data-act="hrLeave" data-id="${l.id}" data-ok="1" data-paid="1">Approve, paid</button><button type="button" class="ghost sm" data-act="hrLeave" data-id="${l.id}" data-ok="1" data-paid="">Approve, unpaid</button>`}<button type="button" class="ghost sm" data-act="hrLeave" data-id="${l.id}">Decline</button></div></div>` }))];
  // overtime: the same reason more than once → approve them together
  const otCard = o => `<div class="ap-c"><div class="ap-h"><b>${esc(o.name)}</b>${chip('Overtime', 'warn')}<span class="small mut">${esc(fmtD(o.day))}</span></div>
      <div><b>${hrsTxt(o.minutes)} h</b> past the shift</div><div class="small">${o.reason ? 'Reason: ' + esc(o.reason) + (o.asked_by ? ' · asked by ' + esc(o.asked_by) : '') : '<span class="bad-t">No reason given yet</span>'}</div>
      <div class="ap-b"><label class="small ap-h2">Hours to pay<input type="number" step="0.5" min="0" value="${hrsTxt(o.minutes) || 0}" data-othrs="${o.id}"></label><button type="button" class="pri sm" data-act="hrOt" data-id="${o.id}" data-ok="1">Approve</button><button type="button" class="ghost sm" data-act="hrOt" data-id="${o.id}">Decline</button></div></div>`;
  const rk = o => String(o.reason || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const grp = {}; P.ot.forEach(o => (grp[rk(o) || '#' + o.id] ||= []).push(o));
  Object.values(grp).forEach(g => {
    if (g.length > 1 && rk(g[0])) items.push({ d: g.map(o => o.day).sort()[0], html: `<div class="ap-grp"><div class="ap-gh"><span>${g.length} overtime claims with the same reason: <b>“${esc(g[0].reason)}”</b></span>
      <button type="button" class="pri sm" data-act="hrOtAll" data-ids="${g.map(o => o.id).join(',')}">Approve all ${g.length} (${hrsTxt(g.reduce((t, o) => t + num(o.minutes), 0))} h)</button></div>${g.map(otCard).join('')}</div>` });
    else g.forEach(o => items.push({ d: o.day, html: otCard(o) }));
  });
  items.sort((a, b) => String(a.d).localeCompare(String(b.d)));
  const bulk = [P.ot.length > 1 && `<button type="button" class="pri" data-act="hrOtAll" data-ids="${P.ot.map(o => o.id).join(',')}">Approve all overtime (${P.ot.length}, ${hrsTxt(P.ot.reduce((t, o) => t + num(o.minutes), 0))} h)</button>`,
    P.fx.length > 1 && `<button type="button" class="pri" data-act="hrReqAll" data-ids="${P.fx.map(r => r.id).join(',')}">Approve all missed-punch fixes (${P.fx.length})</button>`].filter(Boolean);
  return `${hrTabs('approve')}
    <p class="small mut">Everything waiting for a decision, oldest first. Approved fixes, overtime and leave go straight into the payroll.</p>
    ${bulk.length ? `<div class="row ap-bulk">${bulk.join('')}<span class="small mut">Overtime is paid for the hours typed in each box. Leave is decided one by one (paid or unpaid).</span></div>` : ''}
    ${items.length ? `<div class="ap-list">${items.map(i => i.html).join('')}</div>` : '<div class="card"><p class="ok-t">Nothing waiting. All caught up.</p></div>'}`;
}
ACT.hrOtAll = async el => {
  const ids = el.dataset.ids.split(','), hrs = id => num(document.querySelector(`[data-othrs="${id}"]`)?.value), tot = ids.reduce((t, id) => t + hrs(id), 0);
  const noReason = ids.filter(id => /No reason/.test(document.querySelector(`[data-othrs="${id}"]`)?.closest('.li,.ap-c')?.textContent || '')).length;
  if (!confirm(`Approve ${ids.length} overtime claims, ${Math.round(tot * 10) / 10} hours in total?${noReason ? `\n\n${noReason} of them have no reason from the staff member yet.` : ''}\n\nThey are paid in this cut-off.`)) return;
  el.disabled = true; let done = 0;
  for (const id of ids) { el.textContent = `Approving ${++done} of ${ids.length}…`; await db.rpc('hr_ot_decide', { p_id: +id, p_ok: true, p_minutes: Math.round(hrs(id) * 60), p_note: '' }); }
  toast(`${ids.length} approved. They are now in the payroll.`); HR.data = null; HR.pendAt = 0; refresh();
};
ACT.hrReqAll = async el => {
  const ids = el.dataset.ids.split(',');
  if (!confirm(`Approve all ${ids.length} missed-punch fixes with the times the staff typed? They go into the payroll.`)) return;
  el.disabled = true; let done = 0;
  for (const id of ids) { el.textContent = `Approving ${++done} of ${ids.length}…`; await db.rpc('hr_punch_decide', { p_id: +id, p_approve: true, p_note: null }); }
  toast(`${ids.length} fixes approved`); HR.data = null; HR.pendAt = 0; refresh();
};
document.addEventListener('click', e => { const r = e.target.closest('tr.hr-row[data-href]'); if (r && !e.target.closest('a,button')) go(r.dataset.href); });

// Missed-punch corrections filed on the time clock: approve (goes into that day's payroll) or reject
const PK_L = { in: 'Time in', out: 'Time out', break_out: 'Break start', break_in: 'Break end', lunch_out: 'Lunch start', lunch_in: 'Lunch end' };
async function hrReqPage() {
  let rows; try { rows = await db.rpc('hr_punch_requests', { p_days: 45 }); } catch (e) { return `${hrTabs('fix')}<div class="card"><p>Corrections need the latest database update (SQL 44).</p></div>`; }
  const pend = rows.filter(r => r.status === 'pending'), done = rows.filter(r => r.status !== 'pending');
  const tm = t => t ? fmtHM(atMnl('2000-01-01', String(t).slice(0, 5))) : '';
  const row = (r, act) => `<tr><td><b>${esc(r.full_name)}</b><div class="small mut">${esc(r.code || '')}</div></td><td>${fmtD(r.work_date)}</td><td>${PK_L[r.kind] || esc(r.kind)}</td><td><b>${tm(r.at_time)}</b></td>
    <td>${esc(r.reason)}${r.witness ? `<div class="small mut">Witness: ${esc(r.witness)}</div>` : ''}</td><td class="small mut">${fmtT(r.filed_at)}</td>
    <td>${act ? `<div class="row" style="gap:6px;flex-wrap:nowrap"><button type="button" class="pri sm" data-act="hrReq" data-id="${r.id}" data-ok="1">Approve</button><button type="button" class="ghost sm danger" data-act="hrReq" data-id="${r.id}" data-ok="0">Reject</button></div>`
      : `<span class="chip ${r.status === 'approved' ? 'ok' : 'bad'}">${r.status === 'approved' ? 'Approved' : 'Rejected'}</span>${r.decision_note ? `<div class="small mut">${esc(r.decision_note)}</div>` : ''}`}</td></tr>`;
  const head = '<thead><tr><th>Staff</th><th>Day</th><th>Punch</th><th>Time</th><th>Reason</th><th>Filed</th><th></th></tr></thead>';
  return `${hrTabs('fix')}
    <section class="card"><h2>Waiting for approval <span class="chip ${pend.length ? 'warn' : 'ok'}">${pend.length}</span></h2>
      <p class="small mut">Staff file these on the time clock when they forget a punch. Approving a time in or time out puts it into that day's payroll (you can still change it with Fix on the person's page). Break and lunch corrections go into the clock record.</p>
      ${pend.length ? `<div class="tw"><table class="hr-t">${head}<tbody>${pend.map(r => row(r, true)).join('')}</tbody></table></div>` : '<p class="ok-t">No corrections waiting.</p>'}</section>
    ${done.length ? `<section class="card"><h3>Decided in the last 45 days</h3><div class="tw"><table class="hr-t">${head}<tbody>${done.map(r => row(r, false)).join('')}</tbody></table></div></section>` : ''}`;
}
ACT.hrReq = async el => {
  const ok = el.dataset.ok === '1';
  const note = ok && el.dataset.quick ? '' : prompt(ok ? 'Approve this correction. Note (optional):' : 'Reject this correction. Reason (the staff member may ask):', ''); if (note === null) return;
  if (!ok && !note.trim()) return toast('Type why it is rejected.', true);
  try { await db.rpc('hr_punch_decide', { p_id: Number(el.dataset.id), p_approve: ok, p_note: note.trim() || null }); HR.data = null; HR.pendAt = 0; toast(ok ? 'Approved: added to payroll' : 'Rejected'); refresh(); }
  catch (err) { toast(err.message, true); }
};

// One person: every day, with a Fix button
async function hrPersonPage(id, end) {
  const c = cutoffOf(end || today()); const D = (HR.data && HR.c?.end === c.end) ? HR.data : (HR.data = await hrLoad(c)); HR.c = c;
  const l = D.lines.find(x => x.id === id); if (!l) return `${hrTabs('')}<div class="card">This person has no payroll line in this cut-off. <a href="#/hr/c/${c.end}">Back</a></div>`;
  const approved = D.run?.status === 'approved', fx = D.fixes[id] || {};
  const busy = r => r.d <= today() && (r.in || r.out || r.pay || fx[r.d] || r.flags.some(t => !/^Absent/.test(t))), shown = (l.days || []).filter(r => HR.allDays || busy(r)), hidden = (l.days || []).length - (l.days || []).filter(busy).length;
  return `${hrTabs('')}<p><a href="#/hr/c/${c.end}">‹ ${cutoffName(c)}</a></p>
    <div class="row"><h2>${esc(l.name)} <span class="small mut">${esc(l.code)} · ${esc(l.position || '')}</span></h2><span class="sp"></span><button type="button" data-act="hrPrint" data-what="slip" data-id="${id}">Payslip</button></div>
    <div class="kpis hr-k"><div><span>Net pay</span><b>${peso(l.net)}</b><small>gross ${peso(l.gross)}</small></div><div><span>Rate</span><b>${peso(l.daily)}</b><small>${l.basis.toLowerCase()} · ${peso(l.hourly)}/h${l.mwe ? ' · minimum wage earner' : ''}</small></div>
      <div><span>Days worked</span><b>${l.daysWorked}</b><small>${l.absent} absent · OT ${hrsTxt(l.otMin)} h</small></div><div><span>Late / undertime / overbreak</span><b>${l.late} / ${l.under} / ${l.over}</b><small>minutes</small></div></div>
    ${l.flags.filter(f => !f.day).map(f => `<p class="${flagCls(f.level)}">${esc(f.text)}</p>`).join('')}
    <section class="card"><div class="tw"><table class="hr-t hr-days"><thead><tr><th>Date</th><th>Day</th><th>In</th><th>Out</th><th class="n">Late</th><th class="n">Undertime</th><th class="n">Overbreak</th><th class="n">Paid hours</th><th class="n">Overtime</th><th class="n">Night hours</th><th class="n">Pay</th><th>Notes</th><th></th></tr></thead><tbody>
      ${shown.map(r => `<tr class="${r.flags.length ? 'flag' : ''}"><td>${fmtD(r.d)}</td><td>${r.oot ? '<b>Out of town</b> · ' : ''}${DT_LABEL[r.type]}${r.mult !== 1 ? ` <span class="small mut">${Math.round(r.mult * 100)}%</span>` : ''}</td><td>${fmtHM(r.in)}</td><td>${fmtHM(r.out)}</td>
        <td class="n">${r.late || ''}</td><td class="n">${r.under || ''}</td><td class="n">${r.over || ''}</td><td class="n">${r.reg ? hrsTxt(r.reg) : ''}</td><td class="n">${r.ot ? hrsTxt(r.ot) : r.otExtra ? `<span class="warn-t">0 of ${hrsTxt(r.otExtra)}</span>` : ''}</td><td class="n">${r.night ? hrsTxt(r.night) : ''}</td>
        <td class="n">${r.pay ? peso(r.pay) : ''}</td><td class="small">${esc(r.status || '')}${r.flags.map(t => `<div class="warn-t">${esc(t)}</div>`).join('')}${fx[r.d]?.note ? `<div class="mut">${esc(fx[r.d].note)}</div>` : ''}</td>
        <td>${approved || !(HR.allDays || fx[r.d] || r.flags.length) ? '' : `<button type="button" class="${r.flags.length && !fx[r.d] ? 'pri' : 'ghost'} sm" data-act="hrFix" data-id="${id}" data-d="${r.d}">${fx[r.d] ? 'Edit fix' : 'Fix'}</button>`}</td></tr>`).join('')}
    </tbody></table></div>${hidden ? `<button type="button" class="lnk small" data-act="hrAllDays">${HR.allDays ? 'Hide days with nothing to do' : `Show all days (${hidden} more: absent, rest days, not yet)`}</button>` : ''}</section>
    <section class="card hr-sum"><h3>This cut-off</h3><table class="hr-t"><tbody>
      ${l.basis === 'Monthly' ? `<tr><td>Basic (half month, less absences and lost minutes)</td><td class="n">${peso(l.base)}</td></tr>` : `<tr><td>Regular pay</td><td class="n">${peso(l.regPay)}</td></tr>`}
      <tr><td>Overtime</td><td class="n">${peso(l.otPay)}</td></tr><tr><td>Night differential</td><td class="n">${peso(l.nightPay)}</td></tr>${l.holPay ? `<tr><td>Holiday pay (unworked)</td><td class="n">${peso(l.holPay)}</td></tr>` : ''}
      <tr class="tot"><td>Gross pay</td><td class="n">${peso(l.gross)}</td></tr>
      ${l.govLater ? `<tr><td class="mut">SSS, PhilHealth, Pag-IBIG (${peso(l.govLater.total)}): taken when the cut-off ends</td><td class="n">–</td></tr>` : `<tr><td>SSS</td><td class="n">${peso(l.sss)}</td></tr><tr><td>PhilHealth</td><td class="n">${peso(l.ph)}</td></tr><tr><td>Pag-IBIG</td><td class="n">${peso(l.pagibig)}</td></tr>`}
      <tr><td>Withholding tax${l.mwe ? ' (minimum wage earner, exempt)' : ''}</td><td class="n">${peso(l.tax)}</td></tr>
      ${(l.ca || []).map(x => `<tr><td>Cash advance${x.purpose ? ': ' + esc(x.purpose) : ''} <span class="small mut">balance after ${peso(x.left)}</span></td><td class="n">${peso(x.amt)}</td></tr>`).join('')}
      ${(l.other || []).map(x => `<tr><td>${esc(x.label)}</td><td class="n">${peso(x.amt)}</td></tr>`).join('')}
      <tr class="tot"><td>Net pay</td><td class="n">${peso(l.net)}</td></tr></tbody></table></section>`;
}
ACT.hrAllDays = () => { HR.allDays = !HR.allDays; refresh(); };
ACT.hrFix = el => {
  const id = el.dataset.id, d = el.dataset.d, f = (HR.data?.fixes[id] || {})[d] || {}, l = HR.data.lines.find(x => x.id === id), r = l?.days.find(x => x.d === d) || {};
  const tm = t => t ? new Date(new Date(t).getTime() + 8 * 3600e3).toISOString().slice(11, 16) : '';
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="hrFix"><div class="row"><h2>${esc(l?.name || '')} · ${fmtD(d)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">Clock shows: in ${fmtHM(r.in && !f.in_at ? r.in : null)} · out ${fmtHM(r.out && !f.out_at ? r.out : null)}. Leave a time empty to keep what the clock recorded.</p>
    <input type="hidden" name="id" value="${id}"><input type="hidden" name="d" value="${d}">
    <div class="g2"><label>Time in<input type="time" name="tin" value="${tm(f.in_at)}"></label><label>Time out<input type="time" name="tout" value="${tm(f.out_at)}"></label></div>
    <label class="chk"><input type="checkbox" name="nextday"${f.out_at && f.in_at && mnlDate(f.out_at) > mnlDate(f.in_at) ? ' checked' : ''}> Time out is the next day (night shift)</label>
    <label>Approved overtime (hours)<input type="number" name="ot" min="0" max="16" step="0.5" inputmode="decimal" value="${f.ot_approved_min != null ? f.ot_approved_min / 60 : ''}" placeholder="${r.otExtra ? `${hrsTxt(r.otExtra)} h worked past the shift` : 'none'}"></label>
    <label>Day status<select name="status">${opt('', 'As recorded', !f.status)}${opt('paid_leave', 'Paid leave (8 h)', f.status === 'paid_leave')}${opt('unpaid_leave', 'Unpaid leave', f.status === 'unpaid_leave')}${opt('day_off', 'Day off (not absent)', f.status === 'day_off')}${opt('excused', 'Excused (not absent, unpaid)', f.status === 'excused')}</select></label>
    <label>Reason (kept in the record)<input name="note" value="${esc(f.note || '')}" maxlength="200" placeholder="e.g. forgot to clock out, confirmed by the manager" required></label>
    <div class="row end mt">${f.work_date ? '<button type="button" class="ghost danger" data-clear>Remove fix</button>' : ''}<span class="sp"></span><button type="button" class="ghost" data-close>Cancel</button><button class="pri">Save fix</button></div></form>`;
  document.body.appendChild(box);
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]')) box.remove();
    if (ev.target.closest('[data-clear]')) { try { await db.remove('hr_days', { employee_id: id, work_date: d }); box.remove(); HR.data = null; toast('Fix removed'); refresh(); } catch (err) { toast(err.message, true); } }
  });
};
FORMS.hrFix = async (fd, form) => {
  const d = fd['d'], tin = fd['tin'], tout = fd['tout'];
  const inAt = tin ? atMnl(d, tin).toISOString() : null, outAt = tout ? atMnl(fd['nextday'] ? addDays(d, 1) : d, tout).toISOString() : null;
  if (inAt && outAt && outAt <= inAt) throw new Error('Time out must be after time in. Tick "next day" for a night shift.');
  const ot = fd['ot'];
  await db.upsert('hr_days', { employee_id: fd['id'], work_date: d, in_at: inAt, out_at: outAt, ot_approved_min: ot === '' ? null : Math.round(num(ot) * 60), status: fd['status'] || null, note: fd['note'].trim() }, 'employee_id,work_date');
  form.closest('.modal')?.remove(); HR.data = null; toast('Fix saved'); refresh();
};

// Approve: save every line as it is now and lock the cut-off
ACT.hrApprove = async () => {
  let D = HR.data; const c = HR.c; if (!D || !c) return;
  if (c.end > today()) D = await hrLoad(c, true);   // approving early: take the contributions now
  const bad = D.lines.reduce((t, l) => t + l.flags.filter(f => f.level === 'bad').length, 0);
  if (c.end > today() && !confirm('This cut-off has not ended yet. Approve anyway?')) return;
  if (bad && !confirm(`${bad} problem${bad > 1 ? 's' : ''} marked "must fix" are still open. Approve and lock anyway?`)) return;
  if (!confirm(`Approve and lock ${cutoffName(c)}? Net pay ${peso(hrTotals(D.lines).net)} for ${D.lines.length} people. Days in this cut-off can no longer be changed.`)) return;
  const lines = D.lines.map(l => ({ ...l, days: l.days.map(r => ({ d: r.d, type: r.type, mult: r.mult, oot: r.oot, in: r.in, out: r.out, late: r.late, under: r.under, over: r.over, reg: r.reg, ot: r.ot, otExtra: r.otExtra, night: r.night, pay: r2(r.pay), status: r.status, flags: r.flags })) }));
  await db.upsert('hr_payroll_runs', { cutoff_end: c.end, cutoff_start: c.start, pay_date: c.pay, status: 'approved', lines, totals: hrTotals(lines) }, 'cutoff_end');
  HR.data = null; toast('Approved and locked'); refresh();
};
ACT.hrReopen = async () => {
  if (!confirm('Reopen this cut-off? It goes back to a draft and recalculates from the punches; the saved figures are replaced when you approve again.')) return;
  await db.remove('hr_payroll_runs', { cutoff_end: HR.c.end }); HR.data = null; toast('Reopened'); refresh();
};

// Staff pay details
async function hrStaffPage() {
  const [staff, profs] = await Promise.all([db.rpc('hr_staff'), db.select('hr_pay_profiles')]); const P = Object.fromEntries(profs.map(p => [p.employee_id, p]));
  // people who left are hidden; "Show former staff" brings them back (their records are kept for past payroll)
  const gone = staff.filter(e => !e.active), list = staff.filter(e => e.active || (HR.showGone && P[e.id]));
  HR.staffList = staff; HR.depts = [...new Set(profs.map(p => p.department).filter(Boolean))].sort();
  return `${hrTabs('staff')}<div class="row"><p class="small mut" style="margin:0">Pay details for everyone on the time clock. Each row saves by itself when you change it. Leave shift start empty for a flexible ${'9'}-hour shift.</p><span class="sp"></span>${gone.length ? `<button type="button" class="ghost sm" data-act="hrShowGone">${HR.showGone ? 'Hide' : 'Show'} former staff (${gone.length})</button>` : ''}<button type="button" class="pri sm" data-act="hrStaffEdit">＋ Add staff</button></div>
    <section class="card"><div class="tw"><table class="hr-t hr-staff"><thead><tr><th>Code</th><th>Name</th><th>Pay</th><th class="n">Daily rate</th><th class="n">Monthly</th><th>Shift start</th><th>Rest day</th><th>Department</th><th>Hired</th><th>SSS</th><th>PhilHealth</th><th>Pag-IBIG</th><th>Tax</th><th></th></tr></thead><tbody>
    ${list.map(e => { const p = P[e.id] || { pay_basis: 'daily', rest_days: [], sss: true, philhealth: true, pagibig: true, tax: true }; return `<tr data-hrstaff="${e.id}" class="${e.active ? '' : 'inact'}">
      <td>${esc(e.code)}</td><td><b>${esc(e.full_name)}</b> <button type="button" class="lnk small" data-act="hrStaffEdit" data-id="${e.id}">Edit</button><div class="small mut">${esc(e.position || '')}${e.active ? '' : ' · inactive'}${e.pin_set ? '' : ' · no PIN'}</div><button type="button" class="lnk small" data-act="schLink" data-id="${e.id}" data-name="${esc(e.full_name)}" data-cur="${e.profile_id || ''}">${e.account ? 'App: ' + esc(e.account) : 'Link app account'}</button></td>
      <td><select name="pay_basis">${opt('daily', 'Daily', p.pay_basis !== 'monthly')}${opt('monthly', 'Monthly', p.pay_basis === 'monthly')}</select></td>
      <td class="n"><input name="daily_rate" type="number" min="0" step="0.01" inputmode="decimal" value="${p.daily_rate ?? ''}" class="${p.daily_rate || p.monthly_rate ? '' : 'need'}"></td>
      <td class="n"><input name="monthly_rate" type="number" min="0" step="0.01" inputmode="decimal" value="${p.monthly_rate ?? ''}"></td>
      <td><input name="shift_start" type="time" value="${(p.shift_start || '').slice(0, 5)}"></td>
      <td><div class="hr-rd">${DAYN.map((n, i) => `<label title="${n}"><input type="checkbox" name="rd${i}"${(p.rest_days || []).includes(i) ? ' checked' : ''}><span>${n[0]}</span></label>`).join('')}</div></td>
      <td><input name="department" value="${esc(p.department || '')}" maxlength="40"></td><td><input name="hired_on" type="date" value="${p.hired_on || ''}"></td>
      ${['sss', 'philhealth', 'pagibig', 'tax'].map(k => `<td class="c"><input type="checkbox" name="${k}"${p[k] !== false ? ' checked' : ''}></td>`).join('')}
      <td><button type="button" class="ghost sm" data-act="hrStaffSave" data-id="${e.id}">Save</button></td></tr>`; }).join('')}
    </tbody></table></div></section>`;
}
// Add a new person (gets the next staff code and shows on the time clock's PIN list) or edit name, position, code, department, active
ACT.hrShowGone = () => { HR.showGone = !HR.showGone; refresh(); };
ACT.hrStaffEdit = el => {
  const e = el.dataset.id ? (HR.staffList || []).find(x => x.id === el.dataset.id) : null, tr = e && document.querySelector(`tr[data-hrstaff="${e.id}"]`);
  const dep = tr?.querySelector('[name=department]')?.value || '', hired = tr?.querySelector('[name=hired_on]')?.value || '';
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="hrStaffSave"><div class="row"><h2>${e ? 'Edit staff' : 'Add staff'}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <input type="hidden" name="id" value="${e?.id || ''}">
    <label>Full name (surname, first name)<input name="name" required maxlength="80" value="${esc(e?.full_name || '')}" placeholder="e.g. Dela Cruz, Rena"></label>
    <div class="g2"><label>Position<input name="position" maxlength="60" value="${esc(e?.position || '')}" placeholder="e.g. Cashier"></label>
      <label>Department<input name="department" maxlength="40" list="hr-depts" value="${esc(dep)}" placeholder="e.g. Restaurant"><datalist id="hr-depts">${(HR.depts || []).map(d => `<option value="${esc(d)}">`).join('')}</datalist></label></div>
    <div class="g2"><label>Staff code (for the time clock)<input name="code" inputmode="numeric" maxlength="6" pattern="\\d{3,6}" value="${esc(e?.code || '')}" placeholder="${e ? '' : 'Leave empty for the next free code'}"></label>
      <label>Hired on<input name="hired" type="date" value="${hired}"></label></div>
    ${e ? `<label class="chk"><input type="checkbox" name="active"${e.active ? ' checked' : ''}> Active (on the time clock and schedule)</label>` : ''}
    <p class="small mut">${e ? 'Pay rate, shift and rest days stay in the table.' : 'After saving, set their PIN on the time clock (Owner / HR tab) and their pay rate in this table.'}</p>
    <div class="row end mt"><button class="pri">${e ? 'Save' : 'Add to staff'}</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=name]').focus();
};
FORMS.hrStaffSave = async (fd, form) => {
  const was = fd.id ? (HR.staffList || []).find(x => x.id === fd.id) : null;
  if (was && was.pin_set && fd.code && fd.code !== was.code && !confirm(`Change ${was.full_name}'s staff code from ${was.code} to ${fd.code}?\n\nThis clears their time-clock PIN. Set a new one on the time clock (Owner / HR tab) before their next time-in.`)) return;
  const r = await db.rpc('hr_staff_save', { p_id: fd.id || null, p_name: fd.name, p_position: fd.position || '', p_department: fd.department || '', p_code: fd.code || '', p_hired: fd.hired || null,
    p_active: fd.id ? !!form.querySelector('[name=active]')?.checked : null });
  form.closest('.modal')?.remove(); HR.data = null;
  toast(r.pin_cleared ? `Code changed to ${r.code}. Set a new PIN for ${r.name} on the time clock (Owner / HR tab).` : fd.id ? 'Saved' : `${r.name} added with staff code ${r.code}. Set their PIN on the time clock.`); refresh();
};
ACT.hrStaffSave = async el => {
  const tr = el.closest('tr'), v = n => tr.querySelector(`[name="${n}"]`), id = el.dataset.id;
  const row = { employee_id: id, pay_basis: v('pay_basis').value, daily_rate: v('daily_rate').value === '' ? null : num(v('daily_rate').value), monthly_rate: v('monthly_rate').value === '' ? null : num(v('monthly_rate').value),
    shift_start: v('shift_start').value || null, rest_days: DAYN.map((_, i) => v('rd' + i).checked ? i : -1).filter(i => i >= 0), department: v('department').value.trim() || null, hired_on: v('hired_on').value || null,
    sss: v('sss').checked, philhealth: v('philhealth').checked, pagibig: v('pagibig').checked, tax: v('tax').checked, updated_at: new Date().toISOString() };
  if (row.pay_basis === 'daily' && !row.daily_rate) return toast('Enter the daily rate', true);
  if (row.pay_basis === 'monthly' && !row.monthly_rate) return toast('Enter the monthly rate', true);
  await db.upsert('hr_pay_profiles', row, 'employee_id'); HR.data = null; el.textContent = 'Saved'; toast('Saved'); setTimeout(() => { el.textContent = 'Save'; }, 1500);
};

// Staff pay rows save by themselves when a field changes (the row's Save button sits far right, out of view on most screens)
document.addEventListener('change', e => {
  const tr = e.target.closest?.('table.hr-staff tr[data-hrstaff]'); if (!tr) return;
  const btn = tr.querySelector('[data-act="hrStaffSave"]'); if (!btn) return;
  const v = n => tr.querySelector(`[name="${n}"]`)?.value || '';
  if (!(num(v('daily_rate')) || num(v('monthly_rate')))) return;   // nothing to save until a rate is in
  ACT.hrStaffSave(btn).catch(err => toast(err.message, true));
});
// Cash advances and other deductions
async function hrDedPage(end) {
  const c = cutoffOf(end || today());
  const [staff, cas, runs, others] = await Promise.all([db.rpc('hr_staff'), db.select('hr_cash_advances', { order: [['released_on', false]] }), db.select('hr_payroll_runs', { eq: { status: 'approved' } }), db.select('hr_other_deductions', { eq: { cutoff_end: c.end } })]);
  const nm = Object.fromEntries(staff.map(e => [e.id, e])), paid = {};
  runs.forEach(r => (r.lines || []).forEach(l => (l.ca || []).forEach(x => paid[x.id] = (paid[x.id] || 0) + num(x.amt))));
  const staffOpts = staff.filter(e => e.active).map(e => opt(e.id, `${e.code} · ${e.full_name}`)).join('');
  return `${hrTabs('ded')}
    <section class="card"><h2>Cash advances</h2><p class="small mut">Deducted each cut-off until paid, starting from the cut-off you choose. Keep the signed authorization on file.</p>
      <div class="tw"><table class="hr-t"><thead><tr><th>Released</th><th>Name</th><th>Purpose</th><th class="n">Amount</th><th class="n">Per cut-off</th><th>Starts</th><th class="n">Paid</th><th class="n">Balance</th><th></th></tr></thead><tbody>
      ${cas.map(a => { const p = r2(paid[a.id] || 0), bal = r2(num(a.amount) - p); return `<tr class="${bal <= 0 ? 'mut' : ''}"><td>${fmtD(a.released_on)}</td><td>${esc(nm[a.employee_id]?.full_name || '')}</td><td>${esc(a.purpose || '')}</td><td class="n">${peso(a.amount)}</td><td class="n">${peso(a.per_cutoff)}</td><td>${cutoffName(cutoffOf(a.start_cutoff))}</td><td class="n">${peso(p)}</td><td class="n"><b>${bal > 0 ? peso(bal) : 'Paid'}</b></td>
        <td>${p ? '' : `<button type="button" class="ghost sm danger" data-act="hrDel" data-t="hr_cash_advances" data-id="${a.id}">Delete</button>`}</td></tr>`; }).join('') || '<tr><td colspan="9" class="mut">No cash advances.</td></tr>'}
      </tbody></table></div>
      <form data-form="hrCa" class="hr-add"><select name="employee_id" required><option value="">Who</option>${staffOpts}</select><input name="amount" type="number" min="1" step="0.01" placeholder="Amount" required inputmode="decimal">
        <input name="per_cutoff" type="number" min="1" step="0.01" placeholder="Deduct per cut-off" required inputmode="decimal"><select name="start_cutoff">${[0, 1, 2].map(i => { let x = cutoffOf(today()); for (let k = 0; k < i; k++) x = cutoffShift(x, 1); return opt(x.end, 'From ' + cutoffName(x), i === 0); }).join('')}</select>
        <input name="purpose" placeholder="Purpose" maxlength="80"><button class="pri">Add cash advance</button></form></section>
    <section class="card"><div class="row"><h2>Other deductions</h2><span class="sp"></span><a class="btn ghost sm" href="#/hr/ded/${cutoffShift(c, -1).end}">‹</a><b>${cutoffName(c)}</b><a class="btn ghost sm" href="#/hr/ded/${cutoffShift(c, 1).end}">›</a></div>
      <p class="small mut">One-time deductions for this cut-off only, such as uniform, breakage or a shortage. Keep the signed authorization on file.</p>
      <div class="tw"><table class="hr-t"><tbody>${others.map(o => `<tr><td>${esc(nm[o.employee_id]?.full_name || '')}</td><td>${esc(o.label)}</td><td class="n">${peso(o.amount)}</td><td><button type="button" class="ghost sm danger" data-act="hrDel" data-t="hr_other_deductions" data-id="${o.id}">Delete</button></td></tr>`).join('') || '<tr><td class="mut">None for this cut-off.</td></tr>'}</tbody></table></div>
      <form data-form="hrOther" class="hr-add"><input type="hidden" name="cutoff_end" value="${c.end}"><select name="employee_id" required><option value="">Who</option>${staffOpts}</select><input name="label" placeholder="What for" required maxlength="80"><input name="amount" type="number" min="1" step="0.01" placeholder="Amount" required inputmode="decimal"><button class="pri">Add deduction</button></form></section>`;
}
FORMS.hrCa = async fd => { await db.insert('hr_cash_advances', { employee_id: fd['employee_id'], amount: num(fd['amount']), per_cutoff: num(fd['per_cutoff']), start_cutoff: fd['start_cutoff'], purpose: fd['purpose'] || null }); HR.data = null; toast('Cash advance added'); refresh(); };
FORMS.hrOther = async fd => { await db.insert('hr_other_deductions', { employee_id: fd['employee_id'], cutoff_end: fd['cutoff_end'], amount: num(fd['amount']), label: fd['label'].trim() }); HR.data = null; toast('Deduction added'); refresh(); };
ACT.hrDel = async el => { if (!confirm('Delete this entry?')) return; await db.remove(el.dataset.t, { id: el.dataset.id }); HR.data = null; toast('Deleted'); refresh(); };

// Settings and holidays
const HR_SET = [['wage_order', 'Region and wage order', 'text'], ['min_wage', 'Daily minimum wage (₱)', 'num'], ['days_factor', 'Days-per-year factor (monthly-paid)', 'num'], ['shift_hours', 'Shift length (hours)', 'num'], ['paid_hours', 'Paid hours per day', 'num'],
  ['lunch_min', 'Unpaid lunch (minutes)', 'num'], ['break_min', 'Short break (minutes)', 'num'], ['breaks_per_shift', 'Short breaks per shift', 'num'], ['grace_min', 'Grace period (minutes)', 'num'], ['ot_block_min', 'OT counted in blocks of (minutes)', 'num'],
  ['ot_needs_approval', 'OT needs approval', 'bool'], ['missing_punch', 'Missing punch', 'mp'], ['night_rate', 'Night differential rate (0.10 = 10%)', 'num'], ['sss_rate', 'SSS employee rate', 'num'], ['sss_min_msc', 'SSS minimum MSC', 'num'], ['sss_max_msc', 'SSS maximum MSC', 'num'],
  ['ph_rate', 'PhilHealth employee rate', 'num'], ['ph_floor', 'PhilHealth salary floor', 'num'], ['ph_ceiling', 'PhilHealth salary ceiling', 'num'], ['pagibig_rate', 'Pag-IBIG employee rate', 'num'], ['pagibig_cap', 'Pag-IBIG salary cap', 'num'],
  ['company', 'Company name (printouts)', 'text'], ['address', 'Company address', 'text'], ['branch', 'Payroll for (branch)', 'text'], ['prepared_by', 'Prepared by', 'text'], ['noted_by', 'Noted by', 'text'], ['approved_by', 'Approved by', 'text']];
async function hrSettingsPage() {
  const [[set], hols] = await Promise.all([db.select('hr_settings'), db.select('hr_holidays', { order: [['day']] })]); const s = set?.s || {};
  return `${hrTabs('settings')}<form class="card" data-form="hrSettings"><h2>Pay rules</h2><p class="small mut">Copied from the old HR sheet. Changes apply to draft cut-offs; approved cut-offs keep their figures.</p><div class="g2 hr-set">
    ${HR_SET.map(([k, l, t]) => `<label>${l}${t === 'bool' ? `<select name="${k}">${opt('1', 'Yes', !!s[k])}${opt('', 'No', !s[k])}</select>` : t === 'mp' ? `<select name="${k}">${opt('schedule_flag', 'Pay by schedule and flag', s[k] !== 'hold')}${opt('hold', 'Hold the day until fixed', s[k] === 'hold')}</select>` : `<input name="${k}" value="${esc(s[k] ?? '')}"${t === 'num' ? ' inputmode="decimal"' : ''}>`}</label>`).join('')}</div>
    <h3>Day rates</h3><div class="tw"><table class="hr-t"><thead><tr><th>Day</th><th class="n">Day ×</th><th class="n">OT ×</th></tr></thead><tbody>${Object.entries(DT_LABEL).map(([k, l]) => `<tr><td>${l}</td><td class="n"><input name="dt_${k}_0" value="${s.day_types?.[k]?.[0] ?? ''}" inputmode="decimal"></td><td class="n"><input name="dt_${k}_1" value="${s.day_types?.[k]?.[1] ?? ''}" inputmode="decimal"></td></tr>`).join('')}</tbody></table></div>
    <h3>Withholding tax, semi-monthly</h3><p class="small mut">${(s.tax_table || []).map(r => `over ${peso(r[0])}${r[1] != null ? ' up to ' + peso(r[1]) : ''}: ${peso(r[2])} + ${Math.round(r[3] * 100)}% of the excess`).join(' · ')}. Minimum wage earners are exempt.</p>
    <div class="row end"><button class="pri">Save rules</button></div></form>
    <section class="card"><h2>Holidays</h2><p class="small mut">Add next year's holidays when the proclamation comes out.</p><div class="tw"><table class="hr-t"><tbody>${hols.map(h => `<tr><td>${fmtD(h.day)}</td><td>${esc(h.name)}</td><td>${{ regular: 'Regular holiday', special: 'Special non-working', special_working: 'Special working' }[h.kind]}</td><td><button type="button" class="ghost sm danger" data-act="hrHolDel" data-d="${h.day}">Remove</button></td></tr>`).join('')}</tbody></table></div>
      <form data-form="hrHol" class="hr-add"><input type="date" name="day" required><input name="name" placeholder="Holiday name" required maxlength="60"><select name="kind">${opt('regular', 'Regular holiday')}${opt('special', 'Special non-working')}${opt('special_working', 'Special working')}</select><button class="pri">Add holiday</button></form></section>`;
}
FORMS.hrSettings = async fd => {
  const [[set]] = await Promise.all([db.select('hr_settings')]); const s = { ...(set?.s || {}) };
  HR_SET.forEach(([k, , t]) => { const v = fd[k]; s[k] = t === 'num' ? num(v) : t === 'bool' ? !!v : v; });
  s.day_types = Object.fromEntries(Object.keys(DT_LABEL).map(k => [k, [num(fd[`dt_${k}_0`]), num(fd[`dt_${k}_1`])]]));
  if (!(s.min_wage > 0) || !(s.paid_hours > 0) || !(s.shift_hours >= s.paid_hours)) throw new Error('Check the minimum wage and the shift hours.');
  await db.update('hr_settings', { s, updated_at: new Date().toISOString() }, { id: 1 }); HR.data = null; toast('Rules saved'); refresh();
};
FORMS.hrHol = async fd => { await db.upsert('hr_holidays', { day: fd['day'], name: fd['name'].trim(), kind: fd['kind'] }, 'day'); HR.data = null; toast('Holiday added'); refresh(); };
ACT.hrHolDel = async el => { if (!confirm('Remove this holiday?')) return; await db.remove('hr_holidays', { day: el.dataset.d }); HR.data = null; refresh(); };

// Printouts: payroll register (landscape), payslips (two per A4 page), signing sheet
const HR_CSS = `*{box-sizing:border-box}body{-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:Montserrat,Arial,sans-serif;color:#14213f;margin:0;font-size:10.5pt}
.hd{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1A2C54;padding-bottom:6px;margin-bottom:8px}.hd b{font-size:12.5pt}.hd small{display:block;color:#4a5568;font-size:9pt}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #b8c2d6;padding:4px 5px;text-align:left;vertical-align:top}th{background:#1A2C54;color:#fff;font-weight:600;font-size:9pt}
td.n,th.n{text-align:right;white-space:nowrap}tfoot td{font-weight:700;background:#eef1f6}.sig{display:flex;gap:30px;margin-top:26px}.sig div{flex:1;border-top:1px solid #14213f;padding-top:4px;font-size:9.5pt}
.slip{height:131mm;overflow:hidden;border:1.5px solid #1A2C54;border-radius:6px;padding:9px 12px;margin-bottom:6mm;break-inside:avoid;display:flex;flex-direction:column}.slip:nth-of-type(2n){break-after:page}
.slip .hd b{font-size:11pt}.slip .hd small{font-size:8pt}.slip .who{display:flex;justify-content:space-between;margin:6px 0;font-size:10pt}.slip .cols{display:grid;grid-template-columns:1fr 1fr;gap:10px;flex:1}.slip table td{border:0;border-bottom:1px solid #e2e7f0;padding:2.5px 3px}
.slip .net{display:flex;justify-content:space-between;align-items:center;border-top:2px solid #1A2C54;margin-top:6px;padding-top:5px;font-size:12.5pt;font-weight:700}.slip .rcv{font-size:9pt;margin-top:12px;display:flex;justify-content:space-between}
.small{font-size:9pt;color:#4a5568}`;
function hrPrintDoc(title, body, landscape) {
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups for romualdos.ph to print.', true);
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4${landscape ? ' landscape' : ''};margin:10mm}${HR_CSS}</style></head><body>${body}<script>setTimeout(()=>print(),400)<\/script></body></html>`); w.document.close();
}
const hrHead = (S, c, what) => `<div class="hd"><div><b>${esc(S.company || '')}</b><small>${esc(S.address || '')}</small><small>Payroll for: ${esc(S.branch || '')}</small></div><div style="text-align:right"><b>${what}</b><small>Cut-off ${cutoffName(c)} · Pay day ${fmtD(c.pay)}</small></div></div>`;
const hrSigs = S => `<div class="sig"><div>Prepared by: ${esc(S.prepared_by || '')}</div><div>Noted by: ${esc(S.noted_by || '')}</div><div>Approved by: ${esc(S.approved_by || '')}</div></div>`;
function hrSlip(l, S, c) {
  const e = [[l.basis === 'Monthly' ? 'Basic (half month)' : `Regular pay (${l.daysWorked} day${l.daysWorked === 1 ? '' : 's'})`, l.basis === 'Monthly' ? l.base : l.regPay], [`Overtime (${hrsTxt(l.otMin)} h)`, l.otPay], ['Night differential', l.nightPay], ['Holiday pay', l.holPay]].filter(([, v]) => num(v));
  const d = [['SSS', l.sss], ['PhilHealth', l.ph], ['Pag-IBIG', l.pagibig], ['Withholding tax', l.tax], ...(l.ca || []).map(x => ['Cash advance', x.amt]), ...(l.other || []).map(x => [x.label, x.amt])].filter(([, v]) => num(v));
  return `<div class="slip">${hrHead(S, c, 'PAYSLIP')}<div class="who"><span><b>${esc(l.name)}</b> · ${esc(l.code)}</span><span>${esc(l.position || '')}${l.department ? ' · ' + esc(l.department) : ''}</span><span>Rate ${peso(l.daily)}/${l.basis === 'Monthly' ? 'day equiv.' : 'day'}</span></div>
    <div class="small">Days worked ${l.daysWorked} · Absent ${l.absent} · Late/undertime/overbreak ${l.late + l.under + l.over} min${l.mwe ? ' · Minimum wage earner' : ''}</div>
    <div class="cols"><div><b>Earnings</b><table>${e.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${peso(v)}</td></tr>`).join('')}<tr><td><b>Gross pay</b></td><td class="n"><b>${peso(l.gross)}</b></td></tr></table></div>
      <div><b>Deductions</b><table>${d.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${peso(v)}</td></tr>`).join('') || '<tr><td>None</td><td></td></tr>'}<tr><td><b>Total deductions</b></td><td class="n"><b>${peso(l.ded)}</b></td></tr></table>
      ${(l.ca || []).length ? `<div class="small">Cash advance balance after this pay: ${peso((l.ca || []).reduce((t, x) => t + num(x.left), 0))}</div>` : ''}</div></div>
    <div class="net"><span>NET PAY</span><span>${peso(l.net)}</span></div><div class="rcv"><span>Received by: ______________________</span><span>Date: ____________</span></div></div>`;
}
ACT.hrPrint = el => {
  const D = HR.data, c = HR.c; if (!D || !c) return toast('Open the cut-off first', true);
  const S = D.S, L = el.dataset.id ? D.lines.filter(l => l.id === el.dataset.id) : D.lines.filter(l => l.gross > 0 || l.active), T = hrTotals(L), draft = D.run?.status !== 'approved';
  const mark = draft ? '<p style="color:#b42318;font-weight:700;margin:0 0 6px">DRAFT: not yet approved</p>' : '';
  if (el.dataset.what === 'register') {
    const cols = [['Days', l => l.daysWorked], ['Rate', l => peso(l.daily)], ['Regular', l => peso(l.basis === 'Monthly' ? l.base : l.regPay)], ['OT', l => peso(l.otPay)], ['Night', l => peso(l.nightPay)], ['Holiday', l => peso(l.holPay)], ['Gross', l => peso(l.gross)], ['SSS', l => peso(l.sss)], ['PhilHealth', l => peso(l.ph)], ['Pag-IBIG', l => peso(l.pagibig)], ['Tax', l => peso(l.tax)], ['Cash adv.', l => peso(l.caAmt)], ['Other', l => peso(l.otherAmt)], ['Deductions', l => peso(l.ded)], ['Net pay', l => `<b>${peso(l.net)}</b>`]];
    hrPrintDoc('Payroll register ' + cutoffName(c), `${hrHead(S, c, 'PAYROLL REGISTER')}${mark}<table style="font-size:9pt"><thead><tr><th>Code</th><th style="min-width:42mm">Name</th>${cols.map(([h]) => `<th class="n">${h}</th>`).join('')}</tr></thead><tbody>
      ${L.map(l => `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}<div class="small">${esc(l.position || '')}</div></td>${cols.map(([, f]) => `<td class="n">${f(l)}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">Total (${L.length})</td><td class="n">${peso(L.reduce((t, l) => t + num(l.basis === 'Monthly' ? l.base : l.regPay), 0))}</td><td class="n">${peso(T.otPay)}</td><td class="n">${peso(T.nightPay)}</td><td class="n">${peso(T.holPay)}</td><td class="n">${peso(T.gross)}</td><td class="n">${peso(T.sss)}</td><td class="n">${peso(T.ph)}</td><td class="n">${peso(T.pagibig)}</td><td class="n">${peso(T.tax)}</td><td class="n">${peso(T.caAmt)}</td><td class="n">${peso(T.otherAmt)}</td><td class="n">${peso(T.ded)}</td><td class="n">${peso(T.net)}</td></tr></tfoot></table>${hrSigs(S)}`, true);
  } else if (el.dataset.what === 'sign') {
    hrPrintDoc('Payroll signing sheet ' + cutoffName(c), `${hrHead(S, c, 'PAYROLL SIGNING SHEET')}${mark}<table><thead><tr><th style="width:9%">Code</th><th>Name</th><th class="n" style="width:16%">Net pay</th><th style="width:28%">Signature</th><th style="width:14%">Date</th></tr></thead><tbody>
      ${L.map(l => `<tr style="height:11mm"><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td class="n"><b>${peso(l.net)}</b></td><td></td><td></td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">Total</td><td class="n">${peso(T.net)}</td><td colspan="2"></td></tr></tfoot></table>${hrSigs(S)}`);
  } else hrPrintDoc('Payslips ' + cutoffName(c), (draft ? mark : '') + L.map(l => hrSlip(l, S, c)).join(''));
};


/* ================= SCHEDULE: team roster (HR, managers, head chefs edit), my schedule, staff-to-staff swaps ================= */
const SCH = { view: 'week', at: null, data: null };
const schCanEdit = () => isAdmin() || canAny('finance', 'manager', 'head_chef');
const schT = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
const schCellTxt = c => !c ? '' : c.kind === 'off' ? 'Off' : c.start ? schT(c.start.slice(0, 5)) + '–' + schT(schEnd(c)) : 'Work';
function schRange() {
  const a = SCH.at || today();
  if (SCH.view === 'month') { const s = a.slice(0, 8) + '01', e = addDays(addDays(s.slice(0, 8) + '28', 4).slice(0, 8) + '01', -1); return { from: s, to: e }; }
  const s = weekStart(a); return { from: s, to: addDays(s, 6) };
}
async function schLoad() { const r = schRange(); SCH.data = await db.rpc('sched_roster', { p_from: r.from, p_to: r.to }); SCH.range = r; return SCH.data; }
const schCell = (id, d) => SCH.data?.days?.[id + '|' + d];

// ---- Team & HR: one place for everything about people — my schedule, time clock, requests; payroll and staff for HR ----
const teamTile = (href, title, sub, ic, n, ext) => `<a class="tm-tile" href="${href}"${ext ? ' target="_blank" rel="noopener"' : ''}><span class="tm-ic">${ic}</span><span class="tm-tx"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${n ? `<i class="tm-n">${n}</i>` : '<em>→</em>'}</a>`;

// HR: who is at work today, from the schedule and the time clock (live)
async function teamToday() {
  const t = today();
  const [R, P, sets, profs] = await Promise.all([db.rpc('sched_roster', { p_from: t, p_to: t }), db.rpc('hr_punches', { p_from: t, p_to: t }),
    db.select('hr_settings', { limit: 1 }).catch(() => []), db.select('hr_pay_profiles', { cols: 'employee_id,shift_start' }).catch(() => [])]);
  const grace = num(sets?.[0]?.s?.grace_min) || 0, shiftOf = Object.fromEntries(profs.map(p => [p.employee_id, p.shift_start]));
  const nowM = (() => { const [h, m] = mnlParts(Date.now())[1].split(':').map(Number); return h * 60 + m; })();
  const mins = x => { if (!x) return null; const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m; };
  const by = {}; (P || []).forEach(p => { const [d, hm] = mnlParts(p.punched_at); if (d === t) (by[p.employee_id] ||= []).push({ ...p, hm }); });
  const rows = (R?.staff || []).map(s => {
    const c = (R.days || {})[s.id + '|' + t], ps = by[s.id] || [], start = (c?.start || shiftOf[s.id] || '').slice(0, 5) || null;
    const ins = ps.filter(p => p.kind === 'in'), outs = ps.filter(p => p.kind === 'out'), first = ins[0], last = ps[ps.length - 1];
    const late = first && start ? mins(first.hm) - mins(start) : null;
    let st, cls, txt;
    if (!ps.length && c?.kind === 'off') { st = 'off'; cls = 'mut'; txt = 'Day off'; }
    else if (!first) { const due = start ? nowM > mins(start) + grace : nowM >= 12 * 60;   // flexible shift: flagged from noon
      st = due ? 'missing' : 'later'; cls = due ? 'bad' : 'mut'; txt = start ? (due ? `Not in yet · shift ${schT(start)}` : `Starts ${schT(start)}`) : due ? 'No punch today · flexible shift' : 'Not in yet · flexible shift'; }
    else if (last.kind === 'out') { st = 'done'; cls = 'ok'; txt = `Done · ${schT(first.hm)}–${schT(outs[outs.length - 1].hm)}`; }
    else { st = late > grace ? 'late' : 'in'; cls = late > grace ? 'warn' : 'ok'; txt = `In since ${schT(first.hm)}${late > grace ? ` · ${late} min late` : ''}${/_out$/.test(last.kind) ? ' · on ' + (last.kind === 'lunch_out' ? 'lunch' : 'break') : ''}${c?.kind === 'off' ? ' · on a day off' : ''}`; }
    return { s, st, cls, txt };
  });
  const order = { missing: 0, late: 1, in: 2, later: 3, done: 4, off: 5 }; rows.sort((a, b) => order[a.st] - order[b.st] || a.s.name.localeCompare(b.s.name));
  const n = k => rows.filter(r => k.includes(r.st)).length;
  const row = r => `<div class="tm-r"><b>${esc(r.s.name)}</b><span class="small mut">${esc(r.s.dept || '')}</span><span class="tm-st ${r.cls}">${esc(r.txt)}</span></div>`;
  const top = rows.filter(r => ['missing', 'late', 'in'].includes(r.st)), rest = rows.filter(r => ['later', 'done'].includes(r.st));
  const sum = [[n(['in', 'late']), 'at work', ''], [n(['late']), 'late', 'warn'], [n(['missing']), 'not in yet', 'bad'], [n(['done']), 'done', ''], [n(['off']), 'off', '']]
    .filter(([v], i) => v || i === 0).map(([v, l, c]) => `<span class="${v && c ? c : ''}"><b>${v}</b> ${l}</span>`).join('');
  return `<section class="card tm-today"><div class="row"><h2>At work today</h2><span class="sp"></span><span class="small mut">${esc(fmtD(t))}</span></div>
    <div class="tm-sum">${sum}</div>
    <div class="tm-list">${top.map(row).join('') || `<p class="small mut tm-none">${rows.length ? 'Nobody has clocked in yet.' : 'Nobody is scheduled today.'}</p>`}
      ${rest.length ? `<details class="tm-off"><summary>${rest.length} more: ${n(['later']) ? `${n(['later'])} not due yet` : ''}${n(['later']) && n(['done']) ? ', ' : ''}${n(['done']) ? `${n(['done'])} done` : ''}</summary>${rest.map(row).join('')}</details>` : ''}
      ${n(['off']) ? `<details class="tm-off"><summary>Day off (${n(['off'])})</summary>${rows.filter(r => r.st === 'off').map(r => esc(r.s.name)).join(', ')}</details>` : ''}</div></section>`;
}

// ---- My attendance: my own punches, late minutes and absences per cut-off (no pay), and missed-punch requests ----
const PUNCH_L = { in: 'Time in', out: 'Time out', break_out: 'Break start', break_in: 'Break end', lunch_out: 'Lunch start', lunch_in: 'Lunch end' };
const clkOf = x => x ? schT(mnlParts(x)[1]) : '';
async function teamTime(arg) {
  const c = /^\d{4}-\d\d-\d\d$/.test(arg || '') ? cutoffOf(arg) : cutoffOf(today());
  let D, OT = []; try { [D, OT] = await Promise.all([db.rpc('my_attendance', { p_from: c.start, p_to: c.end }), db.rpc('my_ot').catch(() => null)]); }
  catch (e) { if (/my_attendance|function/i.test(e.message)) return '<div class="card"><h2>My attendance</h2><p>This needs the latest database update (SQL 56).</p></div>'; throw e; }
  const back = '<a class="lnk" href="#/team">‹ Team &amp; HR</a>';
  if (!D.linked) return `${back}<h1>My attendance</h1><div class="card"><p>Your app account isn't linked to your name on the time clock yet, so your attendance can't show here. Ask HR to link it (Payroll → Staff pay).</p></div>`;
  const S = D.settings || {}, sched = {}; (D.sched || []).forEach(r => ((sched[r.employee_id] ||= {})[r.day] = r));
  const fixes = {}; (D.fixes || []).forEach(f => fixes[f.work_date] = f);
  const hol = Object.fromEntries((D.holidays || []).map(h => [h.day, h]));
  const myOot = D.emp?.id ? await db.select('hr_oot_days', { eq: { employee_id: D.emp.id }, gte: { day: c.start }, lte: { day: c.end } }).catch(() => []) : [];
  const L = hrPayLine({ ...D.emp }, { ...(D.prof || {}), daily_rate: 1, monthly_rate: 1 }, D.punches || [], fixes, { S, c, hol, todayD: today(), cas: [], caPaid: {}, others: [], sched, oot: { [D.emp?.id]: Object.fromEntries(myOot.map(r => [r.day, r])) } });
  const days = (L.days || []).filter(r => r.d <= today());
  const missing = days.filter(r => r.status !== 'At work now' && ((r.in && !r.out) || (!r.in && r.out) || /On hold|Paid by schedule/.test(r.status || '')));
  const reqs = D.requests || [], pend = reqs.filter(r => r.status === 'pending');
  const prev = cutoffShift(c, -1), next = cutoffShift(c, 1);
  // Overtime: days worked past the shift (from the punches) plus any alert or reason on file
  const otBy = Object.fromEntries((OT || []).map(o => [o.day, o]));
  const otDays = [...new Set([...days.filter(r => r.otExtra > 0).map(r => r.d), ...(OT || []).filter(o => o.day >= c.start && o.day <= c.end).map(o => o.day)])].sort().reverse();
  const otMin = d => otBy[d]?.minutes ?? (days.find(r => r.d === d)?.otExtra || 0);
  const otCard = OT === null ? '' : otDays.length ? `<section class="card" id="my-ot"><h2>Overtime</h2><p class="small mut">Overtime is paid only after HR approves it. Give a short reason for each day, and who asked you to stay if someone did.</p>
      <div class="list">${otDays.map(d => { const o = otBy[d], stt = o?.status || 'none';
        return `<div class="li"><div class="li-main"><b>${esc(fmtD(d))} · ${hrsTxt(otMin(d))} h past your shift</b>
          <div class="small">${o?.reason ? 'Reason: ' + esc(o.reason) + (o.asked_by ? ' · asked by ' + esc(o.asked_by) : '') : '<span class="warn-t">No reason yet</span>'}${o?.hr_note ? ` · HR: ${esc(o.hr_note)}` : ''}</div></div>
          ${chip(stt === 'approved' ? `Approved ${hrsTxt(o.approved_min)} h` : stt === 'declined' ? 'Not approved' : o?.reason ? 'Waiting for HR' : 'Needs a reason', stt === 'approved' ? 'ok' : stt === 'declined' ? 'bad' : o?.reason ? 'warn' : 'bad')}
          ${stt === 'approved' || stt === 'declined' ? '' : `<button type="button" class="${o?.reason ? 'ghost' : 'pri'} sm" data-act="myOtReason" data-day="${d}">${o?.reason ? 'Edit' : 'Add reason'}</button>`}</div>`; }).join('')}</div></section>` : '';
  const st = r => r.status === 'At work now' ? ['At work now', 'ok'] : r.status === 'Absent' ? ['Absent', 'bad'] : r.status === 'Rest day' ? ['Day off', 'mut'] : (r.in && !r.out) ? ['No time out', 'bad'] : (!r.in && r.out) ? ['No time in', 'bad']
    : r.status === 'Paid by schedule' || r.status === 'On hold' ? ['Missing punch', 'bad'] : r.late ? [`${r.late} min late`, 'warn'] : r.in ? ['On time', 'ok'] : [r.status || '', 'mut'];
  const row = r => { const [t, cls] = st(r), sc = sched[D.emp.id]?.[r.d], shift = sc?.kind === 'off' ? 'Off' : (sc?.start_at || D.prof?.shift_start) ? schT((sc?.start_at || D.prof.shift_start).slice(0, 5)) : '';
    const need = r.status === 'At work now' ? '' : (r.in && !r.out) ? 'out' : (!r.in && r.out) ? 'in' : (r.status === 'Absent' ? 'in' : '');
    return `<div class="at-r"><div class="at-d"><b>${esc(fmtD(r.d).split(',')[0])}</b><span>${esc(fmtD(r.d).split(',').slice(1).join(',').replace(/, \d{4}$/, ''))}</span></div>
      <div class="at-m"><span>${shift ? 'Shift ' + esc(shift) : ''}${r.in || r.out ? `${shift ? ' · ' : ''}In <b>${esc(clkOf(r.in) || '—')}</b> · Out <b>${esc(clkOf(r.out) || '—')}</b>` : ''}</span>
        ${r.under ? `<small class="mut">Left ${r.under} min early</small>` : ''}${r.note ? `<small class="mut">HR note: ${esc(r.note)}</small>` : ''}</div>
      <span class="at-st ${cls}">${esc(t)}</span>${need && r.d >= addDays(today(), -14) ? `<button type="button" class="ghost sm" data-act="myPunchReq" data-day="${r.d}" data-kind="${need}">Fix my time</button>` : '<span></span>'}</div>`; };
  return `${back}<div class="row"><h1>My attendance</h1><span class="sp"></span><button type="button" class="pri" data-act="myPunchReq">Fix my time</button></div>
    <div class="row hr-cut"><a class="btn ghost" href="#/team/time/${prev.end}">‹</a><div><b>${cutoffName(c)}</b><div class="small mut">Pay day ${fmtD(c.pay)} · ${esc(D.emp.full_name)}</div></div><a class="btn ghost" href="#/team/time/${next.start}">›</a></div>
    <div class="tm-k at-k"><div><b>${L.daysWorked}</b><span>days worked</span></div><div class="${L.lateCount ? 'warn' : ''}"><b>${L.lateCount}</b><span>late (${L.late} min)</span></div>
      <div class="${L.absent ? 'bad' : ''}"><b>${L.absent}</b><span>absent</span></div><div class="${missing.length ? 'bad' : ''}"><b>${missing.length}</b><span>missing punch</span></div><div><b>${pend.length}</b><span>reports waiting</span></div></div>
    ${missing.length ? `<p class="alert warn small">Missing punches can hold up or reduce your pay. Tap <b>Fix my time</b> on the day, type the real time and why. HR approves it before it changes your pay.</p>` : ''}
    ${otCard}
    <section class="card"><h2>Day by day</h2>${days.length ? `<div class="at-list">${days.slice().reverse().map(row).join('')}</div>` : '<p class="small mut">Nothing yet in this cut-off.</p>'}</section>
    ${reqs.length ? `<section class="card"><h2>My missed-punch reports</h2><div class="list">${reqs.map(q => `<div class="li"><div class="li-main"><b>${esc(PUNCH_L[q.kind] || q.kind)} · ${esc(fmtD(q.work_date))} · ${esc(schT(String(q.at_time).slice(0, 5)))}</b><span class="mut small">${esc(q.reason)}${q.decision_note ? ' · HR: ' + esc(q.decision_note) : ''}</span></div>
        ${chip({ pending: 'Waiting for HR', approved: 'Approved', rejected: 'Not approved', declined: 'Not approved', cancelled: 'Cancelled' }[q.status] || q.status, { pending: 'warn', approved: 'ok', rejected: 'bad', declined: 'bad', cancelled: 'mut' }[q.status])}
        ${q.status === 'pending' ? `<button type="button" class="ghost sm" data-act="myPunchCancel" data-id="${q.id}">Cancel</button>` : ''}</div>`).join('')}</div></section>` : ''}
    <p class="small mut">Late minutes count from your shift start after the ${num(S.grace_min) || 0}-minute grace period. Pay amounts are on your payslip.</p>`;
}
ACT.myOtReason = async el => {
  const day = el.dataset.day, o = ((await db.rpc('my_ot').catch(() => [])) || []).find(x => x.day === day) || {};
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="myOtReason"><div class="row"><h2>Overtime reason</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">${esc(fmtD(day))}. HR reads this before approving the overtime. You can change it until HR decides.</p>
    <input type="hidden" name="day" value="${day}">
    <label>Why did you work past your shift?<textarea name="reason" rows="3" minlength="10" maxlength="300" required placeholder="e.g. Stayed to finish plating for the 7 PM event">${esc(o.reason || '')}</textarea></label>
    <label>Who asked you to stay (optional)<input name="asked_by" maxlength="80" value="${esc(o.asked_by || '')}" placeholder="e.g. Chef JP"></label>
    <div class="row end mt"><button class="pri">Send to HR</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=reason]').focus();
};
FORMS.myOtReason = async (fd, form) => {
  await db.rpc('my_ot_save', { p_day: fd.day, p_reason: fd.reason, p_asked_by: fd.asked_by || '' });
  form.closest('.modal')?.remove(); toast('Sent to HR. You\'ll get a poke with the answer.'); refresh();
};
ACT.myPunchReq = el => {
  const day = el.dataset.day || today(), kind = el.dataset.kind || 'out';
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="myPunchReq"><div class="row"><h2>Fix my time</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">Pick the punch you missed and type the real time. HR checks it; nothing changes your pay until HR approves.</p>
    <label>Which day<input type="date" name="day" value="${day}" max="${today()}" min="${addDays(today(), -14)}" required></label>
    <label>Which punch<select name="kind">${Object.entries(PUNCH_L).map(([k, l]) => opt(k, l, k === kind)).join('')}</select></label>
    <label>The time it really was<input type="time" name="time" required></label>
    <label>Why it was missed (at least 10 letters)<input name="reason" minlength="10" maxlength="300" placeholder="e.g. Forgot to tap Back from break, left at 9 PM" required></label>
    <label>Who saw you (optional)<input name="witness" maxlength="80" placeholder="e.g. Glen"></label>
    <div class="row end mt"><button class="pri">Send to HR</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=time]').focus();
};
FORMS.myPunchReq = async (fd, form) => {
  await db.rpc('my_punch_request', { p_date: fd.day, p_kind: fd.kind, p_time: fd.time, p_reason: fd.reason, p_witness: fd.witness || null });
  form.closest('.modal')?.remove(); toast('Sent to HR. You\'ll see the answer here.'); refresh();
};
ACT.myPunchCancel = async el => { await db.rpc('my_punch_cancel', { p_id: +el.dataset.id }); toast('Report cancelled'); refresh(); };

// ---- Leave: staff file, HR approves (paid or unpaid) → payroll day status + schedule day off ----
const LEAVE_K = { vacation: 'Vacation leave', sick: 'Sick leave', emergency: 'Emergency leave', unpaid: 'Unpaid leave' };
const LEAVE_ST = { pending: ['Waiting for HR', 'warn'], approved: ['Approved', 'ok'], declined: ['Not approved', 'bad'], cancelled: ['Cancelled', 'mut'] };
const leaveDays = l => `${fmtD(l.from_day)}${l.to_day > l.from_day ? ' – ' + fmtD(l.to_day) : ''} · ${num(l.days)} day${num(l.days) === 1 ? '' : 's'}`;
const sqlMissing = (e, n) => /function|leave_requests|my_leave|hr_leave/i.test(e.message) ? `<div class="card"><p>This needs the latest database update (SQL ${n}).</p></div>` : null;
async function teamLeave() {
  let D; try { D = await db.rpc('my_leave'); } catch (e) { const m = sqlMissing(e, 58); if (m) return m; throw e; }
  const back = '<a class="lnk" href="#/team">‹ Team &amp; HR</a>';
  if (!D.linked) return `${back}<h1>My leave</h1><div class="card"><p>Your app account isn't linked to your name on the time clock yet. Ask HR to link it (Payroll → Staff pay).</p></div>`;
  const left = Math.max(0, num(D.allowance) - num(D.used));
  return `${back}<div class="row"><h1>My leave</h1><span class="sp"></span><button type="button" class="pri" data-act="myLeaveNew">File leave</button></div>
    <div class="tm-k at-k lv-k"><div><b>${left}</b><span>paid leave days left in ${D.year}</span></div><div><b>${num(D.used)}</b><span>paid days used</span></div><div><b>${num(D.allowance)}</b><span>days a year</span></div>
      <div class="${(D.list || []).some(l => l.status === 'pending') ? 'warn' : ''}"><b>${(D.list || []).filter(l => l.status === 'pending').length}</b><span>waiting for HR</span></div></div>
    <section class="card"><h2>My requests</h2>${(D.list || []).length ? `<div class="list">${D.list.map(l => `<div class="li"><div class="li-main"><b>${esc(LEAVE_K[l.kind] || l.kind)} · ${esc(leaveDays(l))}</b>
      <span class="mut small">${esc(l.reason)}${l.status === 'approved' ? ` · ${l.paid ? 'paid' : 'unpaid'}` : ''}${l.decision_note ? ' · HR: ' + esc(l.decision_note) : ''}</span></div>
      ${chip(...LEAVE_ST[l.status])}${l.status === 'pending' ? `<button type="button" class="ghost sm" data-act="myLeaveCancel" data-id="${l.id}">Cancel</button>` : ''}</div>`).join('')}</div>` : '<p class="small mut">No leave filed yet.</p>'}</section>
    <p class="small mut">File leave as early as you can. Sick or emergency leave can be filed up to 2 weeks after. HR decides if it is paid; approved days show as days off on the schedule.</p>`;
}
ACT.myLeaveNew = () => {
  const t = addDays(today(), 1), box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="myLeave"><div class="row"><h2>File leave</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <label>Type<select name="kind">${Object.entries(LEAVE_K).map(([k, l]) => opt(k, l)).join('')}</select></label>
    <div class="row g2"><label>First day<input type="date" name="from" value="${t}" min="${addDays(today(), -14)}" required></label><label>Last day<input type="date" name="to" value="${t}" min="${addDays(today(), -14)}" required></label></div>
    <label class="chk"><input type="checkbox" name="half"> Half day (one day only)</label>
    <label>Reason<input name="reason" maxlength="300" placeholder="e.g. Family event in Tagum / Fever" required></label>
    <div class="row end mt"><button class="pri">Send to HR</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  const f = box.querySelector('[name=from]'), to = box.querySelector('[name=to]'); f.addEventListener('change', () => { if (to.value < f.value) to.value = f.value; to.min = f.value; });
};
FORMS.myLeave = async (fd, form) => {
  await db.rpc('my_leave_request', { p_from: fd.from, p_to: fd.to, p_kind: fd.kind, p_reason: fd.reason, p_half: !!fd.half });
  form.closest('.modal')?.remove(); toast('Leave sent to HR'); refresh();
};
ACT.myLeaveCancel = async el => { await db.rpc('my_leave_cancel', { p_id: +el.dataset.id }); toast('Leave request cancelled'); refresh(); };
async function teamLeaves() {
  if (!hrCan()) return '<div class="card">Leave requests are for the owner and the Finance role.</div>';
  let L; try { L = await db.rpc('hr_leave_requests', { p_days: 120 }); } catch (e) { const m = sqlMissing(e, 58); if (m) return m; throw e; }
  const pend = L.filter(l => l.status === 'pending'), done = L.filter(l => l.status !== 'pending');
  const card = l => `<div class="li lv-r"><div class="li-main"><b>${esc(l.name)} · ${esc(LEAVE_K[l.kind] || l.kind)}</b><span>${esc(leaveDays(l))}</span>
      <span class="mut small">${esc(l.reason)} · filed ${esc(fmtT(l.filed_at))} · paid leave used ${num(l.used)} of ${num(l.allowance)} this year${l.decision_note ? ' · note: ' + esc(l.decision_note) : ''}${l.decided_name ? ' · by ' + esc(l.decided_name) : ''}</span></div>
    ${l.status === 'pending' ? `<div class="lv-a"><button type="button" class="pri sm" data-act="hrLeave" data-id="${l.id}" data-ok="1" data-paid="${l.kind === 'unpaid' ? '' : '1'}">${l.kind === 'unpaid' ? 'Approve' : 'Approve, paid'}</button>${l.kind === 'unpaid' ? '' : `<button type="button" class="ghost sm" data-act="hrLeave" data-id="${l.id}" data-ok="1" data-paid="">Approve, unpaid</button>`}<button type="button" class="ghost sm danger" data-act="hrLeave" data-id="${l.id}" data-ok="">Decline</button></div>`
      : `${chip(...LEAVE_ST[l.status])}${l.status === 'approved' ? ' ' + chip(l.paid ? 'Paid' : 'Unpaid', l.paid ? 'ok' : 'mut') : ''}`}</div>`;
  return `<a class="lnk" href="#/team">‹ Team &amp; HR</a><div class="row"><h1>Leave requests</h1></div>
    <p class="small mut">Approving marks each day as Paid or Unpaid leave in Payroll and as a day off on the schedule. A cut-off that is already approved and locked can't be changed.</p>
    <section class="card"><h2>Waiting for a decision <span class="evb-n">${pend.length}</span></h2>${pend.length ? `<div class="list">${pend.map(card).join('')}</div>` : '<p class="small mut">Nothing waiting.</p>'}</section>
    ${done.length ? `<section class="card"><h2>Decided (last 4 months)</h2><div class="list">${done.map(card).join('')}</div></section>` : ''}`;
}
ACT.hrLeave = async el => {
  const ok = !!el.dataset.ok, note = ok ? '' : (prompt('Reason for declining (the staff member sees this):', '') ?? null);
  if (note === null) return;
  await db.rpc('hr_leave_decide', { p_id: +el.dataset.id, p_approve: ok, p_paid: !!el.dataset.paid, p_note: note || null });
  HR.pendAt = 0; toast(ok ? 'Leave approved: payroll and schedule updated' : 'Leave declined'); refresh();
};
routes.team = async arg => {
  if ((arg || '').startsWith('time')) return teamTime((arg || '').split('/')[1]);
  if (arg === 'leave') return teamLeave();
  if (arg === 'leaves') return teamLeaves();
  const hr = hrCan(), [sch, fixes, roster, atWork, staff, leaves] = await Promise.all([
    homeSched().catch(() => ''),
    hr ? db.rpc('hr_punch_requests', { p_days: 1 }).catch(() => null) : null,
    db.rpc('sched_roster', { p_from: today(), p_to: addDays(today(), 31) }).catch(() => null),
    hr ? teamToday().catch(() => '') : '', hr ? db.rpc('hr_staff').catch(() => []) : [], hr ? db.rpc('hr_leave_requests', { p_days: 1 }).catch(() => []) : []]);
  const pendLeave = (leaves || []).filter(l => l.status === 'pending').length;
  const unlinked = (staff || []).filter(x => x.active && !x.profile_id).length, cut = hr ? cutoffOf(today()) : null;
  const pendFix = (fixes || []).filter(r => r.status === 'pending').length;
  const sw = roster?.swaps || [], me = roster?.me;
  const swIn = me ? sw.filter(w => w.to_emp === me && w.status === 'pending').length : 0;
  const swAll = roster?.can_edit ? sw.filter(w => w.status === 'pending').length : 0;
  if (canInbox() && INBOX.n == null) await inboxCount().catch(() => 0);
  const plural = (k, w) => `${k} ${w}${k > 1 ? 's' : ''}`;
  // Waiting on you: only what has a number
  const wait = [
    swIn && ['#/schedule', plural(swIn, 'swap request') + ' for you'],
    roster?.can_edit && swAll - swIn > 0 && ['#/schedule', plural(swAll - swIn, 'swap request')],
    hr && pendLeave && ['#/team/leaves', plural(pendLeave, 'leave request')],
    hr && pendFix && ['#/hr/approve', plural(pendFix, 'missed punch') + ' to fix'],
    canInbox() && INBOX.n && ['#/approvals', plural(INBOX.n, 'approval')],
    hr && unlinked && ['#/hr/staff', `${unlinked} staff not linked to the app`]].filter(Boolean);
  const boss = hr || roster?.can_edit || canInbox();
  const tiles = [
    teamTile('#/schedule', roster?.can_edit ? 'Schedule' : 'My schedule', roster?.can_edit ? 'Yours and the team’s shifts' : 'Shifts, days off, swaps', IC.cal(20)),
    ...(me ? [teamTile('#/team/time', 'My attendance', 'Time in and out, missed punches', IC.clock(20)),
              teamTile('#/team/leave', 'My leave', 'File leave, see your balance', IC.cal(20))] : []),
    ...(hr ? [teamTile('#/hr', 'Payroll', `Pay day ${fmtD(cut.pay).replace(/^\w+, /, '').replace(/, \d{4}$/, '')}`, IC.bag(20)),
              teamTile('#/team/leaves', 'Leave requests', 'Approve or decline', IC.cal(20)),
              teamTile('#/hr/staff', 'Staff pay', 'Rates and app links', IC.users(20))] : [])];
  const more = [['/app/clock/', 'Time clock page', 1], ...(hr ? [['#/hr/fix', 'Punch corrections'], ['#/hr/ded', 'Cash advances'], ['#/hr/settings', 'Payroll settings']] : []),
    ...(isAdmin() || isMgr() ? [['#/usage', 'Team app usage']] : []), ...(isAdmin() ? [['#/people', 'People & roles']] : [])];
  return `<div class="row"><h1>Team &amp; HR</h1></div>
    ${boss ? `<div class="tm-wait">${wait.length ? `<b>Waiting on you</b>${wait.map(([h, t]) => `<a href="${h}">${esc(t)}</a>`).join('')}` : '<span class="mut">Nothing waiting on you.</span>'}</div>` : wait.length ? `<div class="tm-wait">${wait.map(([h, t]) => `<a href="${h}">${esc(t)}</a>`).join('')}</div>` : ''}
    ${sch || (roster && !roster.me && !hr && !isAdmin() ? '<p class="alert warn small">Your app account isn’t linked to your name on the time clock yet, so your schedule can’t show here. Ask HR to link it.</p>' : '')}
    ${atWork || ''}
    <div class="tm-grid">${tiles.join('')}</div>
    <p class="small tm-more">${more.map(([h, l, x]) => `<a href="${h}"${x ? ' target="_blank" rel="noopener"' : ''}>${esc(l)}</a>`).join(' · ')}</p>`;
};
// Times: a day with only a start time is shown ending 9 hours later (the usual shift)
const schEnd = c => { if (!c?.start) return null; if (c.end) return c.end.slice(0, 5); const [h, m] = c.start.split(':').map(Number), t = h * 60 + m + Math.round((num(SCH.data?.shift_hours) || 9) * 60); return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const schLong = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const schTimeLong = c => !c ? '' : c.kind === 'off' ? 'Day off' : c.start ? `${schLong(c.start.slice(0, 5))} – ${schLong(schEnd(c))}` : 'Working · time not set';
const schTimeGrid = c => !c ? '' : c.kind === 'off' ? 'Off' : c.start ? `<b>${schT(c.start.slice(0, 5))}</b><small>to ${schT(schEnd(c))}</small>` : '<b>Work</b><small>no time</small>';
routes.schedule = async arg => {
  if (arg && /^\d{4}-\d\d-\d\d$/.test(arg)) SCH.at = arg;
  let D, TR; try { [D, TR] = await Promise.all([schLoad(), db.rpc('sched_time_requests_list').catch(() => null)]); } catch (e) { if (/sched_roster|function/i.test(e.message)) return '<div class="card"><h2>Schedule</h2><p>The schedule needs the latest database update (SQL 38).</p></div>'; throw e; }
  const trs = TR || [], myTr = d => trs.find(t => t.mine && t.day === d && t.status !== 'cancelled'), trWait = trs.filter(t => t.status === 'pending' && !t.mine);
  const r = SCH.range, days = []; for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.push(d);
  const me = D.me, edit = D.can_edit, staff = D.staff || [], swaps = D.swaps || [], nm = Object.fromEntries(staff.map(s => [s.id, s.name]));
  const inc = swaps.filter(w => w.to_emp === me && w.status === 'pending'), out = swaps.filter(w => w.from_emp === me && w.status === 'pending');
  const depts = [...new Set(staff.map(s => s.dept || 'Others'))], myDept = staff.find(s => s.id === me)?.dept || 'Others';
  const month = SCH.view === 'month', step = month ? 31 : 7;
  let mode = month ? 'grid' : (SCH.mode || (() => { try { return localStorage.getItem('rom-sch-mode'); } catch (e) { return null; } })() || (edit && innerWidth >= 820 ? 'grid' : 'day'));
  if (!days.includes(SCH.day)) SCH.day = days.includes(today()) ? today() : days[0];
  const title = month ? new Date(r.from + 'T00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : `${fmtD(r.from).replace(/^\w+, /, '').replace(/, \d{4}$/, '')} – ${fmtD(r.to).replace(/^\w+, /, '')}`;
  const nav = `<div class="row sch-nav"><a class="btn ghost sm" href="#/schedule/${addDays(r.from, -step).slice(0, month ? 8 : 10)}${month ? '01' : ''}" aria-label="Earlier">‹</a><b>${title}</b><a class="btn ghost sm" href="#/schedule/${addDays(month ? r.to : r.from, month ? 1 : 7)}" aria-label="Later">›</a>${days.includes(today()) ? '' : `<a class="small" href="#/schedule/${today()}">This week</a>`}</div>`;
  const working = (id, d) => schCell(id, d)?.kind !== 'off';
  // My schedule: one line per day, with the full times
  const mine = me ? `<section class="card sch-me"><div class="row"><h2>My schedule</h2><span class="sp"></span>${out.length ? `<span class="small mut">${out.length} swap request${out.length > 1 ? 's' : ''} waiting</span>` : ''}</div>
      ${month ? `<div class="sch-mine">${days.map(d => { const c = schCell(me, d); return `<div class="sch-md ${c?.kind === 'off' ? 'off' : ''}${d === today() ? ' today' : ''}"><small>${DAYN[dow(d)]} ${+d.slice(8)}</small><b>${c?.kind === 'off' ? 'Off' : c?.start ? schT(c.start.slice(0, 5)) : 'Work'}</b></div>`; }).join('')}</div>`
      : `<div class="sch-my">${days.map(d => { const c = schCell(me, d); return `<div class="sch-myd${c?.kind === 'off' ? ' off' : ''}${d === today() ? ' today' : ''}"><div class="sch-myl"><b>${DAYN[dow(d)]}</b><span>${fmtD(d).split(',').slice(1).join(',').replace(/, \d{4}$/, '').trim()}</span></div>
          <div class="sch-myt">${esc(schTimeLong(c))}${(t => !t ? '' : `<small class="sch-trs ${t.status}">${t.status === 'pending' ? 'Asked' : t.status === 'approved' ? 'Approved' : 'Not approved'}: in at ${schLong(t.start.slice(0, 5))}${t.status === 'pending' ? ` · waiting <button type="button" class="lnkb" data-act="schTimeCancel" data-id="${t.id}">Cancel</button>` : ''}</small>`)(myTr(d))}${d >= today() && myTr(d)?.status !== 'pending' && TR ? `<button type="button" class="lnkb sch-chg" data-act="schTimeAsk" data-day="${d}" data-start="${(c?.start || '').slice(0, 5)}">Change time in</button>` : ''}</div>${d === today() ? '<span class="sch-tag">Today</span>' : c?.note === 'Swapped' ? '<span class="sch-tag sw">Swapped</span>' : c?.note === 'Leave' ? '<span class="sch-tag lv">Leave</span>' : ''}</div>`; }).join('')}</div>`}
            ${out.map(w => `<div class="sch-sw out"><div>You asked <b>${esc(nm[w.to_emp] || '')}</b>: your ${fmtD(w.from_day)}${w.to_day !== w.from_day ? ` for their ${fmtD(w.to_day)}` : ''}. Waiting for their answer.</div><button type="button" class="ghost sm" data-schans="cancel" data-id="${w.id}">Cancel</button></div>`).join('')}
      <details class="sch-ask"><summary>Ask someone to swap</summary><form data-form="schSwap" class="g2">
        <label>My day<input type="date" name="from_day" min="${today()}" required></label>
        <label>Swap with<select name="to_emp" required><option value="">Choose a colleague</option>${staff.filter(s => s.id !== me).map(s => opt(s.id, `${s.name}${s.position ? ' · ' + s.position : ''}`)).join('')}</select></label>
        <label>Their day<input type="date" name="to_day" min="${today()}" placeholder="same day"><small class="mut">Leave empty to swap the same day</small></label>
        <label>Note (optional)<input name="note" maxlength="200" placeholder="e.g. family event"></label>
        <div class="row end" style="grid-column:1/-1"><button class="pri">Send request</button></div></form>
        <p class="small mut">Your colleague gets a poke and accepts or declines. Once they accept, both schedules change. No one else needs to approve.</p></details></section>` : '';
  // Team: by day (who works when on one day) or the full week grid; each section opens and closes
  const dayView = () => `<div class="sch-days">${days.map(d => `<button type="button" class="${d === SCH.day ? 'on' : ''}${d === today() ? ' today' : ''}" data-schday="${d}"><b>${DAYN[dow(d)]}</b><span>${+d.slice(8)}</span></button>`).join('')}</div>
      ${depts.map(dp => { const ppl = staff.filter(s => (s.dept || 'Others') === dp), on = ppl.filter(s => working(s.id, SCH.day));
        const sorted = [...ppl].sort((a, b) => (working(a.id, SCH.day) ? 0 : 1) - (working(b.id, SCH.day) ? 0 : 1) || String(schCell(a.id, SCH.day)?.start || '99').localeCompare(String(schCell(b.id, SCH.day)?.start || '99')) || a.name.localeCompare(b.name));
        return `<details class="sch-dept"${(SCH.open ? SCH.open.has(dp) : dp === myDept) || depts.length === 1 ? ' open' : ''}><summary><b>${esc(dp)}</b><span>${on.length} working · ${ppl.length - on.length} off</span></summary>
          ${sorted.map(s => { const c = schCell(s.id, SCH.day); return `<div class="sch-pr${c?.kind === 'off' ? ' off' : ''}${s.id === me ? ' me' : ''}"${edit ? ` data-schcell="${s.id}|${SCH.day}" role="button" tabindex="0"` : ''}><div><b>${esc(s.name)}${s.id === me ? ' (you)' : ''}</b><small>${esc(s.position || '')}</small></div><span class="sch-prt">${esc(schTimeLong(c))}</span></div>`; }).join('')}</details>`; }).join('')}`;
  const gridView = () => depts.map(dp => `<details class="sch-dept"${(SCH.open ? SCH.open.has(dp) : edit || dp === myDept) || depts.length === 1 ? ' open' : ''}><summary><b>${esc(dp)}</b><span>${staff.filter(s => (s.dept || 'Others') === dp).length} people</span></summary>
      <div class="tw"><table class="sch-t ${SCH.view}"><thead><tr><th>Name</th>${days.map(d => `<th class="${dow(d) === 0 ? 'sun' : ''}${d === today() ? ' today' : ''}"${edit ? ` data-schcol="${esc(dp)}|${d}"` : ''}>${month ? `${DAYN[dow(d)][0]}<br>${+d.slice(8)}` : `${DAYN[dow(d)]}<br>${+d.slice(8)}`}</th>`).join('')}</tr></thead><tbody>
      ${staff.filter(s => (s.dept || 'Others') === dp).map(s => `<tr class="${s.id === me ? 'me' : ''}"><td class="sch-n"${edit ? ` data-schrow="${s.id}" title="With a quick-set picked, tap a name to fill the whole ${month ? 'month' : 'week'}"` : ''}><b>${esc(s.name)}</b><div class="small mut">${esc(s.position || '')}</div></td>
        ${days.map(d => { const c = schCell(s.id, d); return `<td class="sch-c ${c?.kind === 'off' ? 'off' : 'work'}${c?.set ? ' set' : ''}${d === today() ? ' today' : ''}"${edit ? ` data-schcell="${s.id}|${d}"` : ''} title="${esc(s.name)} · ${fmtD(d)} · ${esc(schTimeLong(c))}">${month ? (c?.kind === 'off' ? 'Off' : c?.start ? schT(c.start.slice(0, 5)) : '•') : schTimeGrid(c)}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div></details>`).join('');
  return `<div class="row"><h1>Schedule</h1><span class="sp"></span><div class="seg">${['week', 'month'].map(v => `<button type="button" class="${SCH.view === v ? 'on' : ''}" data-schview="${v}">${v === 'week' ? 'Week' : 'Month'}</button>`).join('')}</div></div>
    ${me ? '' : `<p class="small mut">Your app account isn't linked to your name on the time clock yet, so your own schedule can't show at the top. Ask HR to link it (Payroll → Staff pay).</p>`}
    ${inc.length ? `<section class="card sch-inc"><h2>Swap requests for you</h2>${inc.map(w => `<div class="sch-sw"><div><b>${esc(nm[w.from_emp] || '')}</b> asks to swap: their <b>${fmtD(w.from_day)}</b>${w.to_day !== w.from_day ? ` for your <b>${fmtD(w.to_day)}</b>` : ' (same day)'}.
      ${[w.from_day, w.to_day].every(d => schCell(me, d) && schCell(w.from_emp, d)) ? `<div class="small mut">Yours now: ${fmtD(w.from_day).split(',')[0]} ${schCellTxt(schCell(me, w.from_day)) || '—'}${w.to_day !== w.from_day ? ` · ${fmtD(w.to_day).split(',')[0]} ${schCellTxt(schCell(me, w.to_day)) || '—'}` : ''}. Theirs: ${schCellTxt(schCell(w.from_emp, w.from_day)) || '—'}${w.to_day !== w.from_day ? ` · ${schCellTxt(schCell(w.from_emp, w.to_day)) || '—'}` : ''}.</div>` : ''}${w.note ? `<div class="small">"${esc(w.note)}"</div>` : ''}</div>
      <div class="sch-btns"><button type="button" class="pri" data-schans="accept" data-id="${w.id}">Accept</button><button type="button" class="ghost" data-schans="decline" data-id="${w.id}">Decline</button></div></div>`).join('')}</section>` : ''}
    ${edit && trWait.length ? `<section class="card sch-inc"><h2>Time-in changes to approve</h2>${trWait.map(t => { const u = schCell(t.emp, t.day); return `<div class="sch-sw"><div><b>${esc(t.name)}</b> · ${fmtD(t.day)}<div>In at <b>${schLong(t.start.slice(0, 5))}</b>${t.end ? ` until ${schLong(t.end.slice(0, 5))}` : ''} <span class="small mut">(usual: ${u ? esc(schTimeLong(u)) : 'not on this week'})</span></div><div class="small">Reason: ${esc(t.reason)}</div></div>
      <div class="sch-btns"><button type="button" class="pri sm" data-act="schTimeDecide" data-id="${t.id}" data-ok="1">Approve</button><button type="button" class="ghost sm" data-act="schTimeDecide" data-id="${t.id}">Decline</button></div></div>`; }).join('')}</section>` : ''}
    ${nav}
    ${mine}
    <section class="card sch-team"><div class="row"><h2>Team schedule</h2><span class="sp"></span>
        ${month ? '' : `<div class="seg sm">${[['day', 'By day'], ['grid', 'Whole week']].map(([k, l]) => `<button type="button" class="${mode === k ? 'on' : ''}" data-schmode="${k}">${l}</button>`).join('')}</div>`}</div>
      <div class="row sch-tools">${edit && !month ? '<button type="button" class="ghost sm" data-act="schCopyWeek" data-weeks="1">Copy last week</button><button type="button" class="ghost sm" data-act="schCopyWeek" data-weeks="2" title="Copies the last two weeks onto this week and next week, for an A/B rotation">Copy last 2 weeks</button>' : ''}<button type="button" class="ghost sm" data-act="schPrint">Print</button><button type="button" class="ghost sm" data-schall>Open all</button></div>
      ${edit ? (mode === 'day' && !month ? `<p class="small mut">Tap a name to set work hours or a day off. For many changes at once, switch to <b>Whole week</b>.</p>` : schBrushBar()) : ''}
      <div class="${edit && SCH.brush && !(mode === 'day' && !month) ? 'sch-painting' : ''}">${mode === 'day' && !month ? dayView() : gridView()}</div>
    </section>`;
};
// ---- Quick-set: pick a shift once, then tap or drag across boxes (or tap a name for the whole row, a day heading for the whole team) ----
const schBrushKey = b => !b ? '' : b.clear ? 'clear' : b.kind === 'off' ? 'off' : b.start ? 't:' + b.start + (b.end ? '-' + b.end : '') : 'flex';
const schBrushLbl = b => b.clear ? 'Usual' : b.kind === 'off' ? 'Off' : b.start ? schT(b.start) + (b.end ? '–' + schT(b.end) : '') : 'Work, no time';
function schBrushBar() {
  const cnt = {}; Object.values(SCH.data?.days || {}).forEach(c => { if (c?.kind !== 'off' && c?.start) { const k = c.start.slice(0, 5) + (c.end ? '-' + c.end.slice(0, 5) : ''); cnt[k] = (cnt[k] || 0) + 1; } });
  const times = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k).sort();
  ['06:00', '08:00', '10:00', '14:00'].forEach(t => { if (times.length < 6 && !times.some(x => x.startsWith(t))) times.push(t); }); times.sort();
  const brushes = [{ kind: 'off' }, ...times.map(t => { const [a, b] = t.split('-'); return { kind: 'work', start: a, end: b || null }; }), { kind: 'work', start: null }, { clear: true }];
  if (SCH.brush && !brushes.some(b => schBrushKey(b) === schBrushKey(SCH.brush))) brushes.splice(brushes.length - 2, 0, SCH.brush);
  const on = schBrushKey(SCH.brush);
  return `<div class="sch-brush"><span class="sch-bl">Quick set</span>
    ${brushes.map(b => `<button type="button" class="sch-bb ${b.clear ? 'clr' : b.kind === 'off' ? 'off' : 'work'}${schBrushKey(b) === on ? ' on' : ''}" data-schbrush="${schBrushKey(b)}">${esc(schBrushLbl(b))}</button>`).join('')}
    <span class="sch-bt"><input type="time" id="schBrS" aria-label="Start"><span>to</span><input type="time" id="schBrE" aria-label="End (optional)"><button type="button" class="ghost sm" data-schbrush="custom">Use</button></span>
    ${SCH.undo?.length ? `<button type="button" class="ghost sm" data-schundo>Undo</button>` : ''}${on ? `<button type="button" class="pri sm" data-schbrush="">Done</button>` : ''}</div>
    <p class="small mut sch-bh">${on ? `<b>${esc(schBrushLbl(SCH.brush))}</b> picked: tap or drag across boxes. Tap a name to fill their whole ${SCH.view === 'month' ? 'month' : 'week'}, or a day at the top to fill the whole team that day. Saves by itself.` : 'Pick a shift above, then tap or drag across boxes to fill them. Or tap one box to set it by hand.'}</p>`;
}
const schBrushFrom = k => !k ? null : k === 'clear' ? { clear: true } : k === 'off' ? { kind: 'off' } : k === 'flex' ? { kind: 'work', start: null, end: null } : (([a, b]) => ({ kind: 'work', start: a, end: b || null }))(k.slice(2).split('-'));
const SCHP = { down: false, q: new Map(), t: null, stroke: [] };
function schPaint(id, d) {
  const b = SCH.brush, key = id + '|' + d; if (!b || SCHP.q.has(key)) return;
  const prev = schCell(id, d) || null;
  SCHP.stroke.push({ id, d, prev: prev?.set ? { kind: prev.kind, start: prev.start, end: prev.end } : null });
  SCHP.q.set(key, b);
  if (!b.clear) SCH.data.days[key] = { ...(prev || {}), kind: b.kind, start: b.kind === 'off' ? null : b.start ? b.start + ':00' : null, end: b.kind === 'off' ? null : b.end ? b.end + ':00' : null, set: true };
  document.querySelectorAll(`[data-schcell="${key}"]`).forEach(td => { const c = schCell(id, d); td.classList.add('painted');
    if (!b.clear) { td.classList.toggle('off', c.kind === 'off'); td.classList.toggle('work', c.kind !== 'off'); td.classList.add('set'); td.innerHTML = SCH.view === 'month' ? (c.kind === 'off' ? 'Off' : c.start ? schT(c.start.slice(0, 5)) : '•') : schTimeGrid(c); } });
  clearTimeout(SCHP.t); if (!SCHP.down) SCHP.t = setTimeout(schFlush, 250);
}
async function schFlush() {
  if (!SCHP.q.size) return;
  const q = [...SCHP.q.entries()]; SCHP.q.clear(); const stroke = SCHP.stroke; SCHP.stroke = [];
  const ups = q.filter(([, b]) => !b.clear).map(([k, b]) => { const [employee_id, day] = k.split('|'); return { employee_id, day, kind: b.kind, start_at: b.kind === 'off' ? null : b.start || null, end_at: b.kind === 'off' ? null : b.end || null, note: null }; });
  const clr = q.filter(([, b]) => b.clear).map(([k]) => k.split('|'));
  try {
    if (ups.length) await db.upsert('sched', ups, 'employee_id,day');
    for (const [employee_id, day] of clr) await db.remove('sched', { employee_id, day });
    (SCH.undo = SCH.undo || []).push(stroke); if (SCH.undo.length > 20) SCH.undo.shift();
    HR.data = null; toast(`Saved ${q.length} box${q.length > 1 ? 'es' : ''}`);
  } catch (e) { toast('Could not save: ' + e.message, true); }
  SCH.open = new Set([...document.querySelectorAll('.sch-dept[open] summary b')].map(b => b.textContent)); refresh();
}
async function schUndo() {
  const st = SCH.undo?.pop(); if (!st?.length) return;
  try {
    const ups = st.filter(x => x.prev).map(x => ({ employee_id: x.id, day: x.d, kind: x.prev.kind, start_at: x.prev.start || null, end_at: x.prev.end || null, note: null }));
    if (ups.length) await db.upsert('sched', ups, 'employee_id,day');
    for (const x of st.filter(x => !x.prev)) await db.remove('sched', { employee_id: x.id, day: x.d });
    HR.data = null; toast(`Undone (${st.length} box${st.length > 1 ? 'es' : ''})`);
  } catch (e) { toast('Could not undo: ' + e.message, true); }
  SCH.open = new Set([...document.querySelectorAll('.sch-dept[open] summary b')].map(b => b.textContent)); refresh();
}
document.addEventListener('pointerdown', e => {
  if (current !== 'schedule' || !SCH.brush || !SCH.data?.can_edit) return;
  const c = e.target.closest('.sch-painting [data-schcell]'); if (!c) return;
  e.preventDefault(); SCHP.down = true; const [id, d] = c.dataset.schcell.split('|'); schPaint(id, d);
});
document.addEventListener('pointermove', e => {
  if (!SCHP.down) return; const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.sch-painting [data-schcell]');
  if (el) { const [id, d] = el.dataset.schcell.split('|'); schPaint(id, d); }
});
document.addEventListener('pointerup', () => { if (!SCHP.down) return; SCHP.down = false; clearTimeout(SCHP.t); SCHP.t = setTimeout(schFlush, 150); });
document.addEventListener('click', async e => {
  if (current !== 'schedule') return;
  const v = e.target.closest('[data-schview]'); if (v) { SCH.view = v.dataset.schview; return refresh(); }
  const keepOpen = () => { SCH.open = new Set([...document.querySelectorAll('.sch-dept[open] summary b')].map(b => b.textContent)); };
  const dy = e.target.closest('[data-schday]'); if (dy) { keepOpen(); SCH.day = dy.dataset.schday; return refresh(); }
  const md = e.target.closest('[data-schmode]'); if (md) { keepOpen(); SCH.mode = md.dataset.schmode; try { localStorage.setItem('rom-sch-mode', SCH.mode); } catch (x) {} return refresh(); }
  const all = e.target.closest('[data-schall]'); if (all) { const ds = [...document.querySelectorAll('.sch-dept')], open = !ds.every(x => x.open); ds.forEach(x => x.open = open); all.textContent = open ? 'Close all' : 'Open all'; return; }
  const a = e.target.closest('[data-schans]');
  if (a) { if (a.dataset.schans !== 'accept' || confirm('Accept this swap? Both schedules change right away.')) { try { const r = await db.rpc('sched_swap_answer', { p_id: +a.dataset.id, p_answer: a.dataset.schans }); toast(r === 'accepted' ? 'Swap accepted. Schedules updated.' : r === 'declined' ? 'Declined' : 'Request cancelled'); refresh(); } catch (err) { toast(err.message, true); } } return; }
  const br = e.target.closest('[data-schbrush]');
  if (br) { const k = br.dataset.schbrush; if (k === 'custom') { const a = document.getElementById('schBrS')?.value, b = document.getElementById('schBrE')?.value; if (!a) return toast('Type a start time first.', true); SCH.brush = { kind: 'work', start: a, end: b || null }; } else SCH.brush = schBrushFrom(k); keepOpen(); return refresh(); }
  if (e.target.closest('[data-schundo]')) return schUndo();
  if (SCH.brush) {
    const row = e.target.closest('[data-schrow]'), col = e.target.closest('[data-schcol]');
    if (row || col) { const r = SCH.range, ds = []; for (let d = r.from; d <= r.to; d = addDays(d, 1)) ds.push(d);
      if (row) ds.forEach(d => schPaint(row.dataset.schrow, d));
      else { const [dp, d] = col.dataset.schcol.split('|'); (SCH.data.staff || []).filter(s => (s.dept || 'Others') === dp).forEach(s => schPaint(s.id, d)); }
      clearTimeout(SCHP.t); return schFlush(); }
    if (e.target.closest('.sch-painting [data-schcell]')) return;   // painted on pointerdown
  }
  const c = e.target.closest('[data-schcell]'); if (!c) return;
  const [id, d] = c.dataset.schcell.split('|'), cur = schCell(id, d) || {}, who = SCH.data.staff.find(s => s.id === id);
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="schSet"><div class="row"><h2>${esc(who?.name || '')} · ${fmtD(d)}</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <input type="hidden" name="id" value="${id}"><input type="hidden" name="d" value="${d}">
    <div class="seg sch-kind">${[['work', 'Working'], ['off', 'Day off']].map(([k, l]) => `<label><input type="radio" name="kind" value="${k}"${(cur.kind || 'work') === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
    <div class="g2"><label>Start (empty = flexible)<input type="time" name="start" value="${(cur.start || '').slice(0, 5)}"></label><label>End (optional)<input type="time" name="end" value="${(cur.end || '').slice(0, 5)}"></label></div>
    <label class="chk"><input type="checkbox" name="rest_of_week"> Same for the rest of this week</label>
    <div class="row end mt">${cur.set ? '<button type="button" class="ghost" data-clear>Back to usual pattern</button>' : ''}<span class="sp"></span><button class="pri">Save</button></div></form>`;
  document.body.appendChild(box);
  box.addEventListener('click', async ev => {
    if (ev.target.closest('[data-close]')) box.remove();
    if (ev.target.closest('[data-clear]')) { try { await db.remove('sched', { employee_id: id, day: d }); box.remove(); refresh(); } catch (err) { toast(err.message, true); } }
  });
});
FORMS.schSet = async (fd, form) => {
  const days = [fd.d]; if (fd.rest_of_week) { for (let x = addDays(fd.d, 1); dow(x) !== 1; x = addDays(x, 1)) days.push(x); }
  await db.upsert('sched', days.map(day => ({ employee_id: fd.id, day, kind: fd.kind || 'work', start_at: fd.kind === 'off' ? null : fd.start || null, end_at: fd.kind === 'off' ? null : fd.end || null, note: null })), 'employee_id,day');
  form.closest('.modal')?.remove(); HR.data = null; toast('Schedule saved'); refresh();
};
FORMS.schSwap = async fd => {
  const id = await db.rpc('sched_swap_request', { p_to_emp: fd.to_emp, p_from_day: fd.from_day, p_to_day: fd.to_day || fd.from_day, p_note: fd.note || null });
  toast('Request sent. They will get a poke.'); refresh(); return id;
};
ACT.schCopyWeek = async el => {
  const n = +(el?.dataset.weeks || 1), r = SCH.range, prevFrom = addDays(r.from, -7 * n);
  const what = n === 2 ? 'the last 2 weeks onto this week and next week' : "last week's schedule onto this week";
  if (!confirm(`Copy ${what}? Boxes already set in ${n === 2 ? 'those two weeks' : 'this week'} are replaced.`)) return;
  const prev = await db.select('sched', { gte: { day: prevFrom }, lte: { day: addDays(r.from, -1) } });
  if (!prev.length) return toast(`Nothing was set in the last ${n === 2 ? '2 weeks' : 'week'} to copy.`, true);
  await db.upsert('sched', prev.map(p => ({ employee_id: p.employee_id, day: addDays(p.day, 7 * n), kind: p.kind, start_at: p.start_at, end_at: p.end_at, note: null })), 'employee_id,day');
  HR.data = null; toast(`Copied ${prev.length} entries`); refresh();
};
// Print the week or month on one landscape page, to post in the kitchen
ACT.schPrint = () => {
  const D = SCH.data, r = SCH.range; if (!D) return;
  const days = []; for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.push(d);
  const staff = D.staff || [], depts = [...new Set(staff.map(s => s.dept || 'Others'))], month = SCH.view === 'month';
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups for romualdos.ph to print.', true);
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Schedule ${r.from} to ${r.to}</title><style>@page{size:A4 landscape;margin:8mm}body{font-family:Montserrat,Arial,sans-serif;color:#14213f;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    h1{font-size:15pt;margin:0 0 2px}p{margin:0 0 6px;font-size:9pt;color:#4a5568}table{width:100%;border-collapse:collapse;font-size:${month ? 7.5 : 10}pt}
    th,td{border:1px solid #9aa6c2;padding:${month ? '2px 1px' : '5px 4px'};text-align:center}th{background:#1A2C54;color:#fff}td.n{text-align:left;white-space:nowrap;padding-left:5px}
    td.off{background:#e6e8ee;color:#6b7280}tr.dep td{background:#f4f6fb;font-weight:700;text-align:left;font-size:8pt;letter-spacing:.05em}th.sun,td.sun{border-left:2px solid #1A2C54}</style></head><body>
    <h1>ROMUALDO'S · Staff schedule</h1><p>${fmtD(r.from)} to ${fmtD(r.to)} · Printed ${fmtD(today())}. Swaps agreed in the app after printing are not shown; check the app for the latest.</p>
    <table><thead><tr><th style="text-align:left">Name</th>${days.map(d => `<th class="${dow(d) === 1 ? 'sun' : ''}">${DAYN[dow(d)].slice(0, month ? 1 : 3)}<br>${+d.slice(8)}</th>`).join('')}</tr></thead><tbody>
    ${depts.map(dp => `<tr class="dep"><td colspan="${days.length + 1}">${esc(dp).toUpperCase()}</td></tr>${staff.filter(s => (s.dept || 'Others') === dp).map(s => `<tr><td class="n">${esc(s.name)}</td>${days.map(d => { const c = schCell(s.id, d); return `<td class="${c?.kind === 'off' ? 'off' : ''}${dow(d) === 1 ? ' sun' : ''}">${c?.kind === 'off' ? 'OFF' : c?.start ? schT(c.start.slice(0, 5)) + (!month ? '–' + schT(schEnd(c)) : '') : (month ? '' : 'Work')}</td>`; }).join('')}</tr>`).join('')}`).join('')}
    </tbody></table><script>setTimeout(()=>print(),400)<\/script></body></html>`); w.document.close();
};
// Event page: show the menu as a short summary (one line per course) or in full; remembered on this device
const menuSumOn = () => { try { return localStorage.getItem('rom-menu-sum') === '1'; } catch (e) { return false; } };
ACT.menuSum = el => { const on = !menuSumOn(); try { localStorage.setItem('rom-menu-sum', on ? '1' : '0'); } catch (e) {} const c = el.closest('.menu-card'); c.classList.toggle('sum', on); el.textContent = on ? 'Show full menu' : 'Summary only'; el.setAttribute('aria-pressed', on); };
// Ask to come in at a different time (event moved earlier, early prep) → owner/HR/manager approves
ACT.schTimeAsk = el => {
  const day = el.dataset.day, box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="schTimeAsk"><div class="row"><h2>Change my time in</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">${fmtD(day)}${el.dataset.start ? ` · usual time in ${schLong(el.dataset.start)}` : ''}. The owner or HR approves it, and your schedule updates.</p>
    <input type="hidden" name="day" value="${day}">
    <div class="g2"><label>New time in<input type="time" name="start" required></label><label>Until (optional)<input type="time" name="end"></label></div>
    <label>Reason<textarea name="reason" rows="2" maxlength="300" placeholder="e.g. Event moved to 10 AM, need to start prep earlier" required></textarea></label>
    <div class="row end mt"><button class="pri">Send for approval</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]') || ev.target === box) box.remove(); });
  box.querySelector('[name=start]').focus();
};
FORMS.schTimeAsk = async (fd, form) => {
  await db.rpc('sched_time_request', { p_day: fd.day, p_start: fd.start, p_end: fd.end || null, p_reason: fd.reason });
  form.closest('.modal')?.remove(); toast('Sent for approval. You\'ll get a poke with the answer.'); refresh();
};
ACT.schTimeCancel = async el => { await db.rpc('sched_time_cancel', { p_id: +el.dataset.id }); toast('Request cancelled'); refresh(); };
ACT.schTimeDecide = async el => { const ok = !!el.dataset.ok; await db.rpc('sched_time_decide', { p_id: +el.dataset.id, p_ok: ok }); toast(ok ? 'Approved: schedule updated' : 'Declined'); refresh(); };
// Home: this week at a glance, and swap requests waiting for you
async function homeSched() {
  try {
    const s = weekStart(today()), D = await db.rpc('sched_roster', { p_from: today(), p_to: addDays(today(), 6) });
    if (!D.me) return '';
    const inc = (D.swaps || []).filter(w => w.to_emp === D.me && w.status === 'pending').length;
    const days = []; for (let i = 0; i < 7; i++) days.push(addDays(today(), i));
    return `<section class="card"><div class="row"><h2>My schedule</h2><span class="sp"></span><a class="btn ghost sm" href="#/schedule">Open</a></div>
      ${inc ? `<a class="sch-alert" href="#/schedule">${inc} swap request${inc > 1 ? 's' : ''} waiting for your answer</a>` : ''}
      <div class="sch-mine">${days.map(d => { const c = D.days[D.me + '|' + d]; return `<div class="sch-md ${c?.kind === 'off' ? 'off' : ''}${d === today() ? ' today' : ''}"><small>${d === today() ? 'Today' : DAYN[dow(d)] + ' ' + (+d.slice(8))}</small><b>${c?.kind === 'off' ? 'Off' : c?.start ? schT(c.start.slice(0, 5)) : 'Work'}</b>${c?.kind !== 'off' && c?.start ? `<small>to ${schT(schEnd(c))}</small>` : ''}</div>`; }).join('')}</div></section>`;
  } catch (e) { return ''; }
}
// Payroll → Staff pay: link a time-clock name to an app account
ACT.schLink = async el => {
  const accts = await db.rpc('sched_accounts'), id = el.dataset.id;
  const box = document.createElement('div'); box.className = 'modal';
  box.innerHTML = `<form class="card" data-form="schLink"><div class="row"><h2>Link app account</h2><span class="sp"></span><button type="button" class="x" data-close>✕</button></div>
    <p class="small mut">Links <b>${esc(el.dataset.name)}</b> on the time clock to their staff app login, so they see their schedule and can ask for swaps.</p><input type="hidden" name="id" value="${id}">
    <label>App account<select name="profile"><option value="">Not linked</option>${accts.map(a => opt(a.id, `${a.full_name}${a.username ? ' (' + a.username + ')' : ''}`, a.id === el.dataset.cur)).join('')}</select></label>
    <div class="row end mt"><button class="pri">Save</button></div></form>`;
  document.body.appendChild(box); box.addEventListener('click', ev => { if (ev.target.closest('[data-close]')) box.remove(); });
};
FORMS.schLink = async (fd, form) => { await db.rpc('sched_link', { p_emp: fd.id, p_profile: fd.profile || null }); form.closest('.modal')?.remove(); toast('Linked'); refresh(); };

/* ================= Profile photos ================= */
// Small square JPEGs kept in the database; each phone keeps a copy and only downloads photos that changed.
const AV = { img: {}, key: 'rom-avatars' };
try { AV.img = JSON.parse(localStorage.getItem(AV.key) || '{}'); } catch (e) { AV.img = {}; }
async function loadAvatars() {
  try {
    const list = await db.rpc('avatar_list'), now = {}; for (const a of list) now[a.user_id] = a.updated_at;
    const need = list.filter(a => AV.img[a.user_id]?.t !== a.updated_at).map(a => a.user_id);
    for (const id of Object.keys(AV.img)) if (!now[id]) delete AV.img[id];
    if (need.length) for (const a of await db.rpc('avatar_get', { p_ids: need })) AV.img[a.user_id] = { t: a.updated_at, img: a.img };
    try { localStorage.setItem(AV.key, JSON.stringify(AV.img)); } catch (e) {}
  } catch (e) {}
}
// A person's photo, or their initials when there's none
const av = (id, name, cls = '') => { const a = AV.img[id]?.img;
  return `<span class="av ${cls}">${a ? `<img src="${a}" alt="">` : esc(initials(name || '?'))}</span>`; };
// Shrink a picked photo to a 320px square JPEG (centre crop)
async function squareJpeg(file, size = 320) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo this phone can open. Try a JPG or PNG.")); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    let q = 0.85, out = c.toDataURL('image/jpeg', q);
    while (out.length > 150000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
document.addEventListener('change', async e => {
  const inp = e.target; if (!inp.matches('input[data-avatar]') || !inp.files?.[0]) return;
  const wrap = inp.closest('.av-up'); wrap?.classList.add('busy');
  try { await db.rpc('my_set_avatar', { p_img: await squareJpeg(inp.files[0]) }); await loadAvatars(); toast('Photo saved'); renderShell(current); refresh(); }
  catch (err) { toast(err.message, true); } finally { wrap?.classList.remove('busy'); inp.value = ''; }
});
ACT.avatarRemove = async () => { if (!confirm('Remove your photo?')) return; await db.rpc('my_set_avatar', { p_img: null }); await loadAvatars(); toast('Photo removed'); renderShell(current); refresh(); };
ACT.avatarClear = async el => { if (!confirm('Remove this person’s photo?')) return; await db.rpc('admin_clear_avatar', { p_user: el.dataset.id }); await loadAvatars(); toast('Photo removed'); refresh(); };

/* ================= My account: your details, your roles and what they let you do, password, this device, your recent activity ================= */
const ROLE_DO = {
  utility: ['Ticks off the opening and closing cleaning checklist', 'Counts equipment and non-food supplies; reports breakage with a photo', 'Requests supplies that are below par'],
  waiter: ['Sees today\'s reservations and catering events, without prices', 'Marks guests arrived, done or no-show', 'Checks the 86 / running-low list before taking orders'],
  driver: ['Sees the day\'s runs in send-off order, with directions and the client contact', 'Taps Loaded, Left, Arrived and Handed over (with a photo)'],
  manager: ['Approves purchase requests, orders and reports', 'Creates and edits events; closes and voids when needed', 'Sees billing, sales and costing for the workspace'],
  finance: ['Makes billing statements and records payments', 'Sets contract prices', 'Sees costing and ingredient prices'],
  event_specialist: ['Creates events and takes website inquiries', 'Edits event details and menus', 'Makes purchase requests for events'],
  coordinator: ['Runs events: menu, details and printouts', 'Makes purchase requests for events', 'Cannot create new events or take inquiries'],
  purchaser: ['Turns approved requests into purchase orders', 'Records buying and purchase reports'],
  storekeeper: ['Receives deliveries and counts stock', 'Does the Kitchen stocks daily count (sets the 86 / running-low list)'],
  head_chef: ['Writes and edits recipes and dish details', 'Sees costing and ingredient prices', 'Kitchen work on events: menus, extra ingredients, prep'],
  rnd_chef: ['Writes, tests and costs recipes', 'Edits dish details'],
  chef: ['Kitchen work on events: menus, extra ingredients, prep day', 'Reads recipes'],
  cashier: ['Takes payments on the POS and opens/closes the cash drawer', 'Gives Senior/PWD discounts', 'Does the Z-reading on the Sales page'],
  staff: ['Takes orders on the POS and sends them to the kitchen', 'Sees the 86 / running-low list']
};
const WS_NAME = { catering: 'Catering', restaurant: 'Restaurant' };
const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const ago = s => { if (!s) return ''; const m = Math.round((Date.now() - new Date(s)) / 60000);
  return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : fmtT(s); };
routes.me = async () => {
  const [acct, , acts, dev, team] = await Promise.all([db.rpc('my_account').catch(() => null), loadAvatars(), db.rpc('my_activity', { p_limit: 15 }).catch(() => null), db.rpc('pos_device_status').catch(() => null), db.rpc('team_list').catch(() => null)]);
  const me = { ...S.me, ...(acct || {}) }, roles = S.me?.roles || [];
  const byWs = Object.keys(WS_NAME).map(ws => [ws, roles.filter(r => r.ws === ws)]).filter(([, rs]) => rs.length);
  const roleCards = me.is_admin
    ? `<div class="me-role own"><b>Owner</b><span class="small">Full access to everything in Catering and Restaurant, plus People, Activity and POS tablets.</span></div>`
    : byWs.length ? byWs.map(([ws, rs]) => `<h3 class="me-ws">${WS_NAME[ws]}</h3>${rs.map(r => {
        const def = ROLES.find(x => x[0] === r.role);
        return `<div class="me-role"><b>${esc(roleName(r.role))}</b>${def?.[2] ? `<span class="small mut">${esc(def[2])}</span>` : ''}
          ${ROLE_DO[r.role] ? `<ul>${ROLE_DO[r.role].map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>`; }).join('')}`).join('')
      : '<p class="mut">You have no roles yet. Ask the owner to set them on the People page.</p>';
  const go2 = [member('catering') && ['#/c', 'Catering'], member('restaurant') && ['#/r', 'Restaurant'], ['#/events', 'Events board'], me.is_admin && ['#/people', 'People']].filter(Boolean);
  const actRows = (acts || []).map(e => { const w = audWhat(e, {}), row = e.new_row || e.old_row || {};
    if (e.tbl === 'profiles' && e.action === 'UPDATE') return `<span>You updated ${row.username === S.me?.username ? 'your details' : 'the details of <b>' + esc(row.full_name || '') + '</b>'}</span>`;
    const lbl = row.ref || row.pr_no || row.po_no || row.bill_no || (row.order_no != null && e.tbl.startsWith('pos_') ? '#' + row.order_no : '') || row.title || row.name
      || (e.tbl === 'memberships' && row.role ? `${roleName(row.role)} · ${WS_NAME[row.ws] || row.ws}` : '') || S.dishById[row.dish_id]?.name || S.itemsById?.[row.item_id]?.name || '';
    if (e.action === 'UPDATE' && w.verb === 'changed' && !lbl) return '';
    return `<span>You ${esc(w.verb)} ${esc(AUD_NOUN[e.tbl] || e.tbl)}${lbl ? ' <b>' + esc(String(lbl)) + '</b>' : ''}</span>`;
  }).map((h, i, all) => h && (i === 0 || h !== all[i - 1]) && `<div class="li"><div class="li-main">${h}<span class="mut small">${ago(acts[i].at)}</span></div></div>`).filter(Boolean);
  const actList = acts == null ? '<p class="small mut">Needs the latest database update.</p>'
    : !actRows.length ? '<p class="small mut">Nothing yet. What you create, change, approve or void will show here.</p>' : `<div class="list">${actRows.join('')}</div>`;
  return `<div class="me-hero"><div class="me-avw"><label class="av-up" title="Change photo">${av(me.id, me.full_name || me.username, "me-av")}<span class="av-cam">${IC.cam(15)}</span><input type="file" accept="image/*" data-avatar hidden></label>${AV.img[me.id] ? '<button class="lnk me-avx" data-act="avatarRemove">Remove photo</button>' : '<span class="me-avx">Add a photo</span>'}</div>
      <div><span class="me-hi">Hi, ${esc(nick())}</span><h1>${esc(me.full_name || me.username || '')}</h1>
      <div class="me-chips">${me.is_admin ? chip('Owner', 'ok') : roles.map(r => chip(`${roleName(r.role)} · ${WS_NAME[r.ws] || r.ws}`, 'info')).join('')}</div></div></div>
  <div class="me-grid">
  <section class="card"><h2>My details</h2>
    <form data-form="meSave" class="stack">
      <label>Nickname <span class="small mut">(what the app calls you)</span><input name="nickname" maxlength="30" value="${esc(me.nickname || '')}" placeholder="${esc((me.full_name || '').split(' ')[0] || '')}"></label>
      <label>Phone<input name="phone" type="tel" maxlength="30" value="${esc(me.phone || '')}" placeholder="09xx xxx xxxx"></label>
      <div class="me-ro"><span>Full name</span><b>${esc(me.full_name || '—')}</b></div>
      <div class="me-ro"><span>Login name</span><b>${esc(me.username || '—')}</b></div>
      ${me.since ? `<div class="me-ro"><span>On the app since</span><b>${fmtD(me.since)}</b></div>` : ''}
      <p class="small mut">To change your full name or login name, ask the owner.</p>
      <button class="pri">Save</button></form></section>
  <section class="card"><h2>My role${me.is_admin || roles.length > 1 ? 's' : ''}</h2>${roleCards}
    <p class="small mut mt">Need to do something your role doesn't allow? Ask the owner or your manager.</p></section>
  <section class="card"><h2>Password &amp; sign-in</h2>
    <form data-form="mePassword" class="stack">
      <label>New password<input name="pw" type="password" minlength="8" autocomplete="new-password" required></label>
      <label>Type it again<input name="pw2" type="password" minlength="8" autocomplete="new-password" required></label>
      <label class="row small"><input type="checkbox" data-showpw> Show password</label>
      <button class="pri">Change password</button></form>
    ${me.last_sign_in ? `<p class="small mut mt">Last signed in: ${fmtT(me.last_sign_in)}</p>` : ''}
    <div class="me-ro"><span>This device</span><b>${dev?.registered ? `POS tablet “${esc(dev.name || '')}”` : 'Not a POS tablet'}</b></div>
    <button class="ghost mt" data-act="logout">Log out of this device</button></section>
  <section class="card"><h2>Appearance</h2>
    <div class="seg th-seg">${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button type="button" data-theme="${k}" class="${themePref() === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="small mut mt">Auto turns dark from 9 PM to 6 AM, easier on the eyes for night work. Saved on this phone only.</p></section>
  <section class="card"><h2>Go to</h2><div class="me-go">${go2.map(([h, l]) => `<a class="btn" href="${h}">${l}</a>`).join('')}${canInstall() ? '<button class="ghost" data-act="install">Get the app</button>' : ''}</div>
    <h2 class="mt">Good to know</h2><ul class="me-tips">
      <li>Keep your password to yourself. Everything you do is saved under your name.</li>
      <li>Using a shared or borrowed phone? Log out when you're done.</li>
      <li>Forgot your password? Ask the owner to reset it.</li></ul></section>
  </div>
  ${teamHtml(team)}
  <section class="card mt"><h2>My recent activity</h2>${actList}</section>`;
};
// My teammates: everyone on the team, who's in the app right now, and a quick poke
const ONLINE_MS = 2 * 60 * 1000;
function seenText(t) {
  if (!t) return ["Hasn't opened the app yet", 'never'];
  const ms = Date.now() - new Date(t);
  if (ms < ONLINE_MS) return ['In the app now', 'on'];
  if (ms < 864e5) return ['Active ' + ago(t), 'today'];
  return ['Last in ' + new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), 'old'];
}
function teamHtml(team) {
  if (!team) return '<section class="card mt"><h2>My teammates</h2><p class="small mut">Needs the latest database update.</p></section>';
  const others = team.filter(t => t.id !== S.me.id), nOn = others.filter(t => seenText(t.last_seen)[1] === 'on').length;
  const roles = t => t.is_admin ? chip('Owner', 'ok') : (t.roles || []).map(r => chip(`${roleName(r.role)} · ${WS_NAME[r.ws] || r.ws}`, 'info')).join(' ');
  return `<section class="card mt" id="teammates"><div class="row"><h2>My teammates <span class="mut small">${others.length}</span></h2><span class="sp"></span>
      <span class="tm-on">${nOn ? `<i></i>${nOn} in the app now` : 'Nobody else in the app right now'}</span></div>
    ${others.length > 6 ? '<input class="search" placeholder="Find a teammate…" data-filter="#tmList .tm">' : ''}
    <div class="tm-list" id="tmList">${others.map(t => { const [txt, st] = seenText(t.last_seen);
      return `<div class="tm"><div class="tm-av ${st}">${av(t.id, t.full_name)}<i></i></div>
        <div class="tm-main"><b>${esc(t.name)}</b>${t.name !== t.full_name ? ` <span class="mut small">${esc(t.full_name)}</span>` : ''}
          <div class="tm-roles">${roles(t)}</div><span class="tm-st ${st}">${esc(txt)}</span></div>
        <a class="btn" href="#/pokes/new~${t.id}" title="Poke ${esc(t.name)}">Poke</a></div>`; }).join('') || '<p class="mut">No teammates yet.</p>'}</div></section>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-theme]'); if (!b) return;
  try { localStorage.setItem(THEME_KEY, b.dataset.theme); } catch (err) {} applyTheme();
  document.querySelectorAll('[data-theme]').forEach(x => x.classList.toggle('on', x === b));
  toast(b.dataset.theme === 'auto' ? 'Dark from 9 PM to 6 AM' : b.dataset.theme === 'dark' ? 'Always dark' : 'Always light'); });
FORMS.meSave = async f => {
  await db.rpc('my_update_profile', { p_nickname: f.nickname || '', p_phone: f.phone || '' });
  S.me = await db.rpc('my_access'); toast('Saved'); refresh();
};
FORMS.mePassword = async (f, form) => {
  if ((f.pw || '').length < 8) return toast('Use at least 8 characters.', true);
  if (f.pw !== f.pw2) return toast("The two passwords don't match.", true);
  await db.changePassword(f.pw); form.reset(); toast('Password changed');
};
document.addEventListener('change', e => { if (e.target.matches('[data-showpw]')) e.target.closest('form').querySelectorAll('input[name^=pw]').forEach(i => i.type = e.target.checked ? 'text' : 'password'); });

/* ================= POKES (endorsements) ================= */
// A short note to a person or a team ("Put the crispy pata in the oven by 8AM tomorrow"). It shows on their home screen,
// the in the header counts what's open, and their phone gets a notification. Owner, managers and head chefs see every poke.
const POKE = { unread: { open: 0, unseen: 0, replies: 0 }, lastId: null, lastReply: null };
const pokeDue = d => {
  if (!d) return '';
  const t = new Date(d), now = new Date(), day = x => x.toDateString(), tm = new Date(now.getTime() + 864e5);
  const clock = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return day(t) === day(now) ? `by ${clock} today` : day(t) === day(tm) ? `by ${clock} tomorrow` : `by ${t.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock}`;
};
const pokeLate = p => p.due_at && !p.done_at && new Date(p.due_at) < new Date();
// Message layout for quick reading: "Headline: part · part · part (EV-…)" → bold headline, one detail per line, times in bold, ref small
const POKE_GO = [[/^(You are past your shift end|Past your shift end)/, '#/team/time', 'Add overtime reason'], [/^You are still (on break|on lunch|clocked in)/, '#/team/time', 'Fix my time'],
  [/^(Still on (break|lunch)|Still clocked in)/, '#/hr/today', 'Open Payroll · Today', () => hrCan()], [/^Missed punch:/, '#/hr/approve', 'Open To approve', () => hrCan()],
  [/^Leave request:/, '#/hr/approve', 'Open To approve', () => hrCan()], [/^(Time-in change:|Swap request:)/, '#/schedule', 'Open schedule'],
  [/^(After-event check|After-event check due|After-event check overdue|Still no after-event)/, '#/c/after', 'Open after-event checks'], [/^Time clock:/, '#/hr/act', 'Open Activity', () => hrCan()],
  [/^Overtime (approved|not approved)/, '#/team/time', 'My attendance'], [/^(Leave approved|Leave not approved)/, '#/team/leave', 'My leave']];
const pokeGo = p => { const g = POKE_GO.find(([re, , , ok]) => re.test(p.body || '') && (!ok || ok())); return g ? `<a class="btn pri" href="${g[1]}">${g[2]}</a>` : ''; };
function pokeBody(body) {
  if (/\n/.test(body || '')) {   // daily summary: "Today, Thu Dec 10: 3 bookings" then one line per booking
    const [first, ...lines] = String(body).split('\n'), ci = first.indexOf(': '), hi = t => esc(t).replace(/^(\d{1,2}:\d{2} ?(?:AM|PM))/, '<b>$1</b>');
    return `<div class="pk-b pk-fmt"><div class="pk-hd">${esc(ci > 0 ? first.slice(0, ci) : first)}</div>${ci > 0 ? `<div class="pk-sum">${esc(first.slice(ci + 2))}</div>` : ''}<ul class="pk-list">${lines.filter(Boolean).map(l => `<li>${hi(l)}</li>`).join('')}</ul></div>`;
  }
  const b = String(body || ''), ref = (b.match(/\s*\(((?:EV|RS)-\d{4}-\d{3,5})\)\s*$/) || [])[1], core = ref ? b.replace(/\s*\((?:EV|RS)-\d{4}-\d{3,5}\)\s*$/, '') : b;
  const ci = core.indexOf(': '), parts = core.split(' · ');
  // plain messages from people (no "Headline:" and no " · " parts) stay as written
  if (parts.length < 2 || ci < 0 || ci > 40) return `<div class="pk-b">${esc(b)}</div>`;
  const head = core.slice(0, ci), rest = core.slice(ci + 2).split(' · ');
  const hi = t => esc(t).replace(/\b(\d{1,2}(?::\d{2})? ?(?:AM|PM))\b/g, '<b>$1</b>');
  return `<div class="pk-b pk-fmt"><div class="pk-hd">${esc(head)}</div><div class="pk-ln">${rest.map(x => `<span>${hi(x)}</span>`).join('')}</div>${ref ? `<div class="pk-ref">${esc(ref)}</div>` : ''}</div>`;
}
function pokeCard(p, mode) {
  // mode: 'in' (for me), 'sent' (I sent it), 'all' (overseer view)
  const head = mode === 'in' ? `<b>${esc(p.from_name)}</b>${p.others > 0 ? ` <span class="mut small">to you + ${p.others} other${p.others > 1 ? 's' : ''}</span>` : ''}`
    : `<b>${esc(p.event_id ? 'Auto notice' : mode === 'sent' ? 'You' : p.from_name)}</b> → ${esc(p.to_label || (p.recipients || []).map(r => r.name).join(', '))}`;
  const rs = mode !== 'in' && p.recipients ? p.recipients : [];
  const isNew = r => mode === 'sent' && r.done_at && r.done_at > (p.sender_seen_at || p.created_at);
  const stChip = r => `<span class="pk-st ${r.done_at ? 'done' : r.seen_at ? 'seen' : ''}${isNew(r) ? ' new' : ''}" title="${r.done_at ? 'Done ' + fmtT(r.done_at) : r.seen_at ? 'Seen ' + fmtT(r.seen_at) : 'Not seen yet'}">${r.done_at ? '✓' : r.seen_at ? 'Seen ·' : '•'} ${esc(r.name)}${r.reply ? `: “${esc(r.reply)}”` : ''}</span>`;
  // up to 4 people: show each name. More: one progress line (tap to see names); replies stay visible
  const nD = rs.filter(r => r.done_at).length, nS = rs.filter(r => !r.done_at && r.seen_at).length, nW = rs.length - nD - nS;
  const pct = n => (n / (rs.length || 1) * 100).toFixed(1) + '%';
  // one person: their name is already in the header, so just say where it stands
  const one = r => `<span class="pk-st ${r.done_at ? 'done' : r.seen_at ? 'seen' : ''}${isNew(r) ? ' new' : ''}">${r.done_at ? `✓ Done ${ago(r.done_at)}` : r.seen_at ? `Seen ${ago(r.seen_at)}` : 'Not seen yet'}${r.reply ? `: “${esc(r.reply)}”` : ''}</span>`;
  const rec = !rs.length ? '' : rs.length === 1 ? `<div class="pk-rec">${one(rs[0])}</div>` : rs.length <= 4 ? `<div class="pk-rec">${rs.map(stChip).join('')}</div>`
    : `${rs.some(r => r.reply) ? `<div class="pk-rec">${rs.filter(r => r.reply).map(stChip).join('')}</div>` : ''}
      <details class="pk-rd"><summary><span class="pk-bar"><i class="d" style="width:${pct(nD)}"></i><i class="s" style="width:${pct(nS)}"></i></span>
        <span class="pk-cnt">${[nD && `✓ ${nD} done`, nS && `${nS} seen`, nW && `${nW} waiting`].filter(Boolean).join(' · ')}</span><span class="pk-tog">${rs.length} people</span></summary>
        <div class="pk-rec">${rs.map(stChip).join('')}</div></details>`;
  const allDone = p.recipients && p.recipients.every(r => r.done_at);
  const acts = p.cancelled_at ? `<span class="chip mut">Taken back</span>`
    : mode === 'in' ? (p.done_at ? `<span class="chip ok">Done ${ago(p.done_at)}</span>${p.reply ? ` <span class="small mut">“${esc(p.reply)}”</span>` : ''} <button class="lnk" data-act="pokeUndo" data-id="${p.id}">Undo</button>`
        : `${pokeGo(p)}<button class="pri" data-act="pokeDone" data-id="${p.id}">✓ Done</button><button class="ghost" data-act="pokeReply" data-id="${p.id}">Reply</button><button class="lnk" data-act="pokeToTask" data-poke="${esc(JSON.stringify({ id: p.id, body: p.body, due: p.due_at }))}">＋ My tasks</button>`)
    : (allDone ? '<span class="chip ok">All done</span>' : '') + (p.event_id && member('catering') ? `<a class="small" href="#/c/event/${p.event_id}">Open event →</a>` : '')
      + ((mode === 'sent' || isAdmin()) && !allDone ? `<button class="lnk pk-back" data-act="pokeCancel" data-id="${p.id}">Take back</button>` : '');
  const face = av(mode === 'sent' ? S.me.id : p.from_user, mode === 'sent' ? S.me.full_name : p.from_full || p.from_name, 'sm');
  return `<div class="poke${p.urgent ? ' urgent' : ''}${p.event_id ? ' auto' : ''}${(mode === 'in' && p.done_at) || p.cancelled_at ? ' done' : ''}">${p.urgent && !(p.done_at || p.cancelled_at) ? `<div class="pk-urgbar">${IC.bell ? IC.bell(14) : ''}<b>URGENT</b><span>do this first</span></div>` : ''}
    <div class="pk-h"><span class="pk-who">${face}<span>${head}</span></span><span class="mut small">${ago(p.created_at)}</span></div>
    ${pokeBody(p.body)}
    ${p.urgent || p.due_at ? `<div class="pk-tags">${p.due_at ? `<span class="chip ${pokeLate(p) ? 'bad' : 'warn'}">${esc(pokeDue(p.due_at))}${pokeLate(p) ? ' · late' : ''}</span>` : ''}</div>` : ''}
    ${rec}<div class="pk-a">${acts}</div></div>`;
}
// Mark what's on screen as seen (clears the bell)
async function pokesSeen(list) {
  const ids = (list || []).filter(p => !p.seen_at && !p.done_at).map(p => p.id); if (!ids.length) return;
  await Promise.all(ids.map(id => db.rpc('poke_seen', { p_poke: id }).catch(() => {})));
  pokePoll();
}
// Home screen block: open pokes for me
// "done / replied" on pokes I sent, since I last looked at Sent
function pokeNews(sent) {
  const out = [];
  for (const p of sent || []) if (!p.cancelled_at && !pokeIsAuto(p)) for (const r of p.recipients || [])
    if (r.done_at && r.done_at > (p.sender_seen_at || p.created_at)) out.push({ p, r });
  return out.sort((a, b) => b.r.done_at.localeCompare(a.r.done_at));
}
const newsLine = ({ p, r }) => `<a class="pk-nl" href="#/pokes/sent">${av(r.id, r.name, 'sm')}<span><b>${esc(r.name)}</b> ${r.reply ? `replied: “${esc(r.reply)}”` : 'marked it done ✓'}<small>re: ${esc(p.body.slice(0, 90))}${p.body.length > 90 ? '…' : ''} · ${ago(r.done_at)}</small></span></a>`;
/* "Your work" on home: one tap to the pages each role uses, with a status where it helps.
   Built after the Dec 11 check-up: most of the team only read pokes because their own pages were three taps deep. */
async function homeJobs() {
  if (isAdmin() || onCallOnly()) return '';
  const J = [], t = today(), has = r => (S.me?.roles || []).some(x => x.role === r);
  if (kCounts()) {
    const d = (await db.select('dish_day_counts', { cols: 'dish_id', eq: { count_date: t }, gte: { sold: 0.01 }, limit: 1 }).catch(() => [])).length;
    J.push(['#/r/kitchen', 'Kitchen stocks', d ? "Tonight's count has started" : "Tonight's count isn't in yet", d ? 'ok' : 'warn']);
  }
  if (member('restaurant') && !kCounts()) J.push(['#/r/kitchen/board', '86 & running low', 'What the kitchen is out of or low on']);
  if (can('restaurant', 'cashier', 'staff') && !isMgr()) J.push(['#/r/pos', 'POS', 'Take orders and payments']);
  if (can('restaurant', 'cashier')) J.push(['#/r/sales', 'Sales', "Close the day: enter the Z-reading"]);
  if (has('event_specialist') || has('coordinator')) J.push(['#/c/inquiries', 'Inquiries', 'New website inquiries to answer'], ['#/c/events', 'Events', 'Create and update bookings']);
  if (has('chef') || has('head_chef') || has('rnd_chef') || has('storekeeper')) if (canProd()) J.push(['#/c/production', 'Production sheet', "Tomorrow's cooking list for events"]);
  if (has('rnd_chef') || has('head_chef')) J.push(['#/c/recipes', 'Recipes', 'Write and cost recipes']);
  if (has('purchaser')) J.push([member('catering') ? '#/c/requests' : '#/r/requests', 'Purchasing', 'Requests to buy and deliveries to receive']);
  if (has('storekeeper') && member('catering')) J.push(['#/c/stock', 'Store & stock', 'Receive deliveries and count the store']);
  if (has('driver')) J.push(['#/c/runs', 'Runs', "Today's deliveries"]);
  if (utilityOnly()) J.push([`#/${member('restaurant') ? 'r' : 'c'}/clean`, 'Cleaning', "Today's cleaning list"]);
  if (!J.length) return '';
  const seen = new Set(), list = J.filter(j => !seen.has(j[0]) && seen.add(j[0]));
  return `<section class="hw-jobs"><h2>Your work</h2><div class="hj-grid">${list.map(([h, b, sub, tone]) =>
    `<a class="hj" href="${h}"><b>${esc(b)}</b><span class="${tone ? 'hj-' + tone : ''}">${esc(sub)}</span></a>`).join('')}</div></section>`;
}
const HPK = { tab: null };
async function homePokes() {
  const d = await db.rpc('my_pokes').catch(() => null); if (!d) return '';
  const all = d.inbox.filter(p => !p.done_at), cut = Date.now() - 3 * 864e5;
  const open = all.filter(p => new Date(p.created_at) >= cut), older = all.length - open.length;   // week-old endorsements bury today's work
  const team = open.filter(p => !pokeIsAuto(p)), upd = open.filter(pokeIsAuto);
  let tab = HPK.tab || (() => { try { return localStorage.getItem('rom-hpk'); } catch (e) { return null; } })() || 'team';
  if (!HPK.tab && tab === 'team' && !team.length && upd.length) tab = 'upd';
  const list = tab === 'upd' ? upd : team;
  setTimeout(() => pokesSeen(list), 1200);
  const news = pokeNews(d.sent), urg = l => { const n = l.filter(p => p.urgent).length; return n ? ` <em class="hpk-u">${n} urgent</em>` : ''; };
  list.sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
  const seg = `<div class="seg sm hpk-seg"><button type="button" class="${tab === 'team' ? 'on' : ''}" data-hpk="team">From the team${team.length ? ` <i>${team.length}</i>` : ''}${urg(team)}</button><button type="button" class="${tab === 'upd' ? 'on' : ''}" data-hpk="upd">App updates${upd.length ? ` <i>${upd.length}</i>` : ''}${urg(upd)}</button></div>`;
  return `<section class="hw-panel" id="homePokes"><div class="hp-h"><span class="hp-ic pk">${IC.msg(18)}</span><h2>Pokes for you</h2>${open.length ? `<span class="hp-n">${open.length}</span>` : ''}<span class="sp"></span>
      <a class="hp-a" href="#/pokes/new" title="Poke someone">＋ Poke</a></div>
    ${seg}
    ${tab === 'team' && news.length ? `<div class="hp-news">${news.slice(0, 3).map(newsLine).join('')}${news.length > 3 ? `<a class="small" href="#/pokes/sent">+ ${news.length - 3} more replies</a>` : ''}</div>` : ''}
    ${list.length ? list.slice(0, 4).map(p => pokeCard(p, 'in')).join('') + (list.length > 4 ? `<a class="hp-more" href="#/pokes${tab === 'upd' ? '/auto' : ''}">See all ${list.length} →</a>` : '')
      : `<div class="hp-empty"><div><b>All clear</b><small>${tab === 'upd' ? 'No booking, stock or reminder updates in the last 3 days.' : 'No messages from the team in the last 3 days.'}</small></div></div>`}
    ${older ? `<a class="hp-more" href="#/pokes">${older} older poke${older > 1 ? 's' : ''} in the bell →</a>` : ''}</section>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-hpk]'); if (!b) return;
  HPK.tab = b.dataset.hpk; try { localStorage.setItem('rom-hpk', HPK.tab); } catch (x) {}
  const sec = document.getElementById('homePokes'); if (sec) sec.outerHTML = await homePokes();
});
routes.pokes = async arg => {
  const tab = ['sent', 'all', 'done', 'auto'].includes(arg) ? arg : 'in', compose = (arg || '').startsWith('new'), preTo = (arg || '').split('~')[1] || '';
  const [d, people] = await Promise.all([db.rpc('my_pokes'), compose ? db.rpc('poke_people') : null]);
  // For me = still open; Done = ones I've finished (or that were taken back), newest first
  const doneL = d.inbox.filter(p => p.done_at || p.cancelled_at).sort((a, b) => String(b.done_at || b.cancelled_at).localeCompare(String(a.done_at || a.cancelled_at)));
  // Messages = notes from a person; Updates = bookings, reminders and other automatic notices
  const open = d.inbox.filter(p => !p.done_at && !p.cancelled_at);
  const lists = { in: open.filter(p => !pokeIsAuto(p)), auto: open.filter(pokeIsAuto), done: doneL, sent: d.sent.filter(p => !p.auto), all: d.all || [] }, nOpen = lists[tab === 'auto' ? 'auto' : 'in'].length;
  if ((tab === 'in' || tab === 'auto') && !compose) setTimeout(() => pokesSeen(lists[tab]), 800);
  if (compose) setTimeout(() => { const f = $('form[data-form="sendPoke"]'); if (f) pkSummary(f); }, 0);
  const nNews = pokeNews(d.sent).length;
  if (tab === 'sent' && nNews) setTimeout(() => db.rpc('poke_sent_seen').then(pokePoll).catch(() => {}), 1500);
  const tabs = [['in', `Messages${lists.in.length ? ' (' + lists.in.length + ')' : ''}`], ['auto', `Updates${lists.auto.length ? ' (' + lists.auto.length + ')' : ''}`], ['done', 'Done'], ['sent', `Sent${nNews ? ' (' + nNews + ' new)' : ''}`], ...(d.overseer ? [['all', 'All pokes']] : [])];
  return `<div class="row"><h1>Pokes</h1><span class="sp"></span>${compose ? '' : '<a class="btn pri" href="#/pokes/new">＋ New poke</a>'}</div>
  <p class="mut small" style="margin-top:-4px">Quick notes to a person or a team. They pop up on their home screen and phone.</p>
  ${compose ? pokeForm(people, preTo) : ''}
  ${compose ? '' : `<div class="row pk-tabs"><div class="seg">${tabs.map(([k, l]) => `<a href="#/pokes${k === 'in' ? '' : '/' + k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div><span class="sp"></span>${(tab === 'in' || tab === 'auto') && nOpen > 1 ? `<button type="button" class="ghost sm" data-act="pokeAllDone" data-auto="${tab === 'auto' ? 1 : 0}">✓ Mark all ${nOpen} done</button>` : ''}</div>
  <div class="pk-list mt">${lists[tab].length ? lists[tab].map(p => pokeCard(p, tab === 'done' || tab === 'auto' ? 'in' : tab)).join('') : `<div class="card mut">${tab === 'in' ? 'No messages waiting. Finished pokes are under Done.' : tab === 'auto' ? 'No updates waiting. Booking and reminder notices show up here.' : tab === 'done' ? 'Nothing marked done in the last 14 days.' : tab === 'sent' ? "You haven't sent any pokes in the last 14 days." : 'No pokes in the last 7 days.'}</div>`}</div>
  ${await pushCard(d)}`}`;
};
function pokeTeams(people) {
  const t = {};
  for (const p of people) for (const r of p.roles || []) {
    for (const k of [r.ws + '|' + r.role, r.ws + '|*']) (t[k] ||= { ws: r.ws, role: k.split('|')[1], ids: new Set() }).ids.add(p.id);
  }
  return Object.values(t).map(x => ({ ...x, n: x.ids.size, label: `${pkPlural(x.role)} · ${WS_NAME[x.ws] || x.ws}` }))
    .sort((a, b) => (a.role === '*') - (b.role === '*') || a.label.localeCompare(b.label));
}
const pkPlural = r => r === '*' ? 'Everyone' : /staff$/i.test(roleName(r)) ? roleName(r) : roleName(r) + 's';
const pokeDraft = () => { const d = sessionStorage.getItem('pokeDraft') || ''; sessionStorage.removeItem('pokeDraft'); return d; };
function pokeForm(people, preTo) {
  const others = people.filter(p => p.id !== S.me.id), teams = pokeTeams(others);
  const role1 = p => roleName((p.roles || [])[0]?.role || '') || (p.is_admin ? 'Owner' : '');
  // people as bubble heads; teams tucked away, grouped by workspace
  const groups = Object.keys(WS_NAME).map(ws => [ws, teams.filter(t => t.ws === ws)]).filter(([, ts]) => ts.length);
  // data-nodraft: an old, unsent poke's picks (e.g. a whole team) must never come back by themselves
  return `<form class="card pk-form" data-form="sendPoke" data-nodraft="1">
    <h2>New poke</h2>
    <div class="pk-to"><span class="pk-lbl">To</span><span class="pk-sum mut">Tap a face below</span><button type="button" class="lnk pk-clear" data-act="pkClear" hidden>Clear</button></div>
    ${others.length > 10 ? '<input class="search pk-find" placeholder="Find a person…" data-filter=".pk-faces .pk-face">' : ''}
    <div class="pk-faces">${others.map(p => `<label class="pk-face" title="${esc(p.full_name)}"><input type="checkbox" name="u_${p.id}"${p.id === preTo ? ' checked' : ''} data-label="${esc(p.name)}">
      <span class="pk-fav">${av(p.id, p.full_name, '')}<i class="pk-ck">✓</i></span><b>${esc(p.name)}</b><small>${esc(role1(p))}</small><span hidden>${esc(p.full_name)}</span></label>`).join('')}</div>
    <details class="pk-tdet"><summary>Send to a whole team</summary>
      ${groups.map(([ws, ts]) => `<div class="pk-tg"><span>${WS_NAME[ws]}</span><div class="pk-teams">${ts.map(t => `<label class="pk-chip"><input type="checkbox" name="t_${t.ws}|${t.role}" data-label="${esc(t.label)}" data-ids="${[...t.ids].join(',')}"><span>${esc(pkPlural(t.role))} <i>${t.n}</i></span></label>`).join('')}</div></div>`).join('')}</details>
    <label>Message<textarea name="body" maxlength="500" rows="3" required placeholder="e.g. Put the crispy pata in the oven by 8AM tomorrow">${esc(pokeDraft())}</textarea></label>
    <div class="pk-due"><span class="pk-lbl">Needed by <small class="mut">(optional)</small></span>
      <div class="pk-qd">${[['30', 'In 30 min'], ['60', 'In 1 hr'], ['120', 'In 2 hrs'], ['tom8', 'Tomorrow 8 AM'], ['', 'No time']].map(([k, l]) => `<button type="button" class="pk-q${k ? '' : ' on'}" data-act="pkDue" data-k="${k}">${l}</button>`).join('')}</div>
      <input type="datetime-local" name="due" aria-label="Needed by (pick a time)"></div>
    <label class="pk-urg"><input type="checkbox" name="urgent"> <span>Urgent</span></label>
    <div class="row end"><a class="btn" href="#/pokes">Cancel</a><button class="pri pk-send">Send poke</button></div></form>`;
}
// "To: Kamata, Jeoff + Chefs · Catering" as you tap
// Everyone a poke would reach: picked faces + members of picked teams (no doubles)
function pkReach(form) {
  const ids = new Set();
  form.querySelectorAll('.pk-face input:checked').forEach(b => ids.add(b.name.slice(2)));
  form.querySelectorAll('.pk-tdet input:checked').forEach(b => (b.dataset.ids || '').split(',').filter(Boolean).forEach(i => ids.add(i)));
  return ids.size;
}
function pkSummary(form) {
  const on = [...form.querySelectorAll('.pk-face input:checked, .pk-tdet input:checked')];
  const sum = form.querySelector('.pk-sum'), n = pkReach(form);
  sum.innerHTML = on.length ? on.map(b => `<button type="button" class="pk-pill${b.name.startsWith('t_') ? ' team' : ''}" data-act="pkRm" data-name="${esc(b.name)}">${esc(b.dataset.label)} <i>✕</i></button>`).join('') : 'Tap a face below';
  sum.classList.toggle('mut', !on.length); form.querySelector('.pk-clear').hidden = on.length < 2;
  const btn = form.querySelector('.pk-send'); if (btn) btn.textContent = n ? `Send to ${n} ${n === 1 ? 'person' : 'people'}` : 'Send poke';
  const nT = form.querySelectorAll('.pk-tdet input:checked').length, s = form.querySelector('.pk-tdet summary');
  s.textContent = nT ? `${nT} team${nT > 1 ? 's' : ''} picked` : 'Send to a whole team';
}
document.addEventListener('change', e => { const f = e.target.closest('form[data-form="sendPoke"]'); if (f && e.target.type === 'checkbox' && e.target.name !== 'urgent') pkSummary(f); });
ACT.pkRm = async el => { const f = el.closest('form'), i = f.querySelector(`input[name="${CSS.escape(el.dataset.name)}"]`); if (i) i.checked = false; pkSummary(f); };
// Quick "needed by" times; the time box stays for anything else
ACT.pkDue = async el => {
  const f = el.closest('form'), k = el.dataset.k, t = new Date();
  if (k === 'tom8') { t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0); } else if (k) t.setMinutes(t.getMinutes() + Number(k), 0, 0);
  const z = n => String(n).padStart(2, '0');
  f.due.value = k ? `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}T${z(t.getHours())}:${z(t.getMinutes())}` : '';
  f.querySelectorAll('.pk-q').forEach(b => b.classList.toggle('on', b === el));
};
document.addEventListener('input', e => { if (e.target.name === 'due' && e.target.closest('form[data-form="sendPoke"]')) e.target.form.querySelectorAll('.pk-q').forEach(b => b.classList.toggle('on', !e.target.value && !b.dataset.k)); });
ACT.pkClear = async el => { const f = el.closest('form'); f.querySelectorAll('.pk-face input, .pk-tdet input').forEach(i => i.checked = false); pkSummary(f); };
FORMS.sendPoke = async (f, form) => {
  const boxes = [...form.querySelectorAll('input[type=checkbox]:checked')];
  const to = boxes.filter(b => b.name.startsWith('u_')).map(b => b.name.slice(2));
  const teams = boxes.filter(b => b.name.startsWith('t_')).map(b => { const [ws, role] = b.name.slice(2).split('|'); return { ws, role }; });
  if (!to.length && !teams.length) return toast('Pick who to poke.', true);
  if (f.due && new Date(f.due) < new Date(Date.now() + 5 * 60e3)) return toast('Pick a needed-by time at least 5 minutes from now (or just tick Urgent).', true);
  const names = boxes.filter(b => b.name.startsWith('u_')).map(b => b.dataset.label), tnames = boxes.filter(b => b.name.startsWith('t_')).map(b => b.dataset.label);
  const label = [names.join(', '), ...tnames].filter(Boolean).join(' + '), n = pkReach(form);
  if ((teams.length || n > 5) && !confirm(`Send this poke to ${n} people?\n\n${label}`)) return;
  const id = await db.rpc('send_poke', { p_to: to, p_teams: teams.length ? teams : null, p_body: f.body, p_due: f.due ? new Date(f.due).toISOString() : null, p_urgent: !!f.urgent, p_label: label });
  db.edge(PUSH_FN, { poke_id: id });   // phone notifications; the poke is already saved even if this fails
  toast('Poke sent to ' + label); go('#/pokes/sent');
};
// Automatic notices (booking confirmed, event/kitchen/reservation reminders, after-event checks, HR and schedule answers)
const POKE_AUTO_TO = new Set(['Kitchen', 'Restaurant team', 'Schedule', 'You', 'HR', 'On-call + managers']);
const pokeIsAuto = p => !!p.auto || POKE_AUTO_TO.has(p.to_label) || /^(Restaurant low on|Kitchen count|Changed:|Updated:|New booking|New inquiry|Added (today|tomorrow)|Event day|Day-before|Borrow)/.test(String(p.body || '')) || /^(You are still (on break|on lunch|clocked in)|Still on (break|lunch)|Still clocked in|Past your shift end|Overtime (approved|not approved)|Missed punch:|Leave (request|approved|not approved):|Time-in change|Swap (request|accepted):|After-event check|Time clock:|You are past your shift end|Your overtime|Confirmed|Event \d|Food ready|Reservation |Today: |Tomorrow: |After-event check|Still no after-event|Your (leave|time-in|schedule)|Schedule swap)/.test(String(p.body || ''));
// Mark every open poke for me done at once (no phone notice to the senders for each one; they see it in the app)
ACT.pokeAllDone = async el => {
  const d = await db.rpc('my_pokes'), auto = el.dataset.auto === '1', open = d.inbox.filter(p => !p.done_at && !p.cancelled_at && pokeIsAuto(p) === auto);
  if (!open.length) return refresh();
  if (!confirm(`Mark all ${open.length} pokes as done?`)) return;
  el.disabled = true; el.textContent = 'Working…';
  let n = 0; for (const p of open) { try { await db.rpc('poke_done', { p_poke: p.id, p_reply: '' }); n++; } catch (e) {} }
  toast(`${n} poke${n === 1 ? '' : 's'} marked done`); pokePoll(); refresh();
};
ACT.pokeDone = async el => { await db.rpc('poke_done', { p_poke: el.dataset.id, p_reply: '' }); db.edge(PUSH_FN, { poke_id: el.dataset.id, event: 'done' }); toast('Moved to Done. The sender is told.'); pokePoll(); refresh(); };
ACT.pokeReply = async el => { const r = prompt('Reply (it also marks the poke done):'); if (r == null) return; await db.rpc('poke_done', { p_poke: el.dataset.id, p_reply: r }); db.edge(PUSH_FN, { poke_id: el.dataset.id, event: 'done' }); toast('Reply sent'); pokePoll(); refresh(); };
ACT.pokeUndo = async el => { await db.rpc('poke_undo', { p_poke: el.dataset.id }); pokePoll(); refresh(); };
ACT.pokeCancel = async el => { if (!confirm('Take back this poke? It disappears from their home screen.')) return; await db.rpc('poke_cancel', { p_poke: el.dataset.id }); toast('Taken back'); refresh(); };

// The count: checked every 30 seconds and whenever the app comes back to the front
function bellHtml() { const u = POKE.unread, n = (u.open || 0) + (u.replies || 0);
  return `<a href="#/pokes${!u.open && u.replies ? '/sent' : ''}" class="bell${u.unseen || u.replies ? ' new' : ''}" title="Pokes${u.replies ? ` · ${u.replies} update${u.replies > 1 ? 's' : ''} on pokes you sent` : ''}">${IC.bell(22)}${n ? `<i>${n}</i>` : ''}</a>`; }
function paintBell() {
  document.querySelectorAll('.bell-slot').forEach(s => s.innerHTML = bellHtml());
  document.querySelectorAll('.mn-pokes i').forEach(i => { const n = (POKE.unread.open || 0) + (POKE.unread.replies || 0); i.textContent = n || ''; i.hidden = !n; });
  document.querySelector('.mnav summary')?.classList.toggle('dot', !!(POKE.unread.unseen || POKE.unread.replies));
}
let pokeBusy = false;
async function pokePoll() {
  if (!S.user || !S.me || pokeBusy || !navigator.onLine) return; pokeBusy = true;
  try {
    if (!document.hidden) db.rpc('i_am_here').catch(() => {});   // "in the app now" for My teammates
    tkReminderCheck();
    const u = await db.rpc('poke_unread'); const prev = POKE.lastId; POKE.unread = u; paintBell();
    const l = u.latest;
    if (l && l.id !== prev && prev !== null) {
      toast(`${l.from} poked you: ${l.body.slice(0, 70)}${l.body.length > 70 ? '…' : ''}`);
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && !(await pushSub())) {
        const reg = await navigator.serviceWorker?.getRegistration(); reg?.showNotification(`${l.urgent ? 'Urgent: ' : ''}${l.from} poked you`, { body: l.body, tag: 'poke-' + l.id, icon: './icons/icon-192.png' });
      }
      if (['home', 'pokes'].includes((current || 'home').split('/')[0])) refresh();
    }
    POKE.lastId = l ? l.id : (prev ?? '');
    // someone did (or answered) a poke I sent
    const r = u.latest_reply, prevR = POKE.lastReply;
    if (r && r.key !== prevR && prevR !== null) {
      const t = r.reply ? `${r.from} replied: “${r.reply}”` : `✓ ${r.from} did your poke`;
      toast(`${t} — ${r.body.slice(0, 50)}${r.body.length > 50 ? '…' : ''}`);
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && !(await pushSub())) {
        const reg = await navigator.serviceWorker?.getRegistration(); reg?.showNotification(t, { body: 're: ' + r.body, tag: 'pokedone-' + r.key, icon: './icons/icon-192.png' });
      }
      if (['home', 'pokes'].includes((current || 'home').split('/')[0])) refresh();
    }
    POKE.lastReply = r ? r.key : (prevR ?? '');
  } catch (e) {} finally { pokeBusy = false; }
}
setInterval(pokePoll, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pokePoll(); });

// Phone notifications for this phone
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function pushSub() { try { const reg = await navigator.serviceWorker?.getRegistration(); return await reg?.pushManager?.getSubscription() || null; } catch (e) { return null; } }
async function vapidKey() { const r = await db.select('app_config', { eq: { key: 'vapid_public' } }).catch(() => []); return r?.[0]?.value || ''; }
async function pushCard(d) {
  const IOS = /iphone|ipad|ipod/i.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ok = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  const perm = ok ? Notification.permission : 'unsupported', sub = ok ? await pushSub() : null;
  const status = !ok ? (IOS && !standalone ? 'On iPhone, add the app to your home screen first (Get the app), open it from there, then come back here.' : "This browser can't show notifications. Pokes still appear on your home screen.")
    : perm === 'denied' ? 'Notifications are blocked for this app. Allow them in the phone’s Settings → Notifications (or the browser’s site settings), then come back here.'
    : sub ? 'On for this phone ✓ You’ll be pinged when someone pokes you.' : perm === 'granted' ? 'Allowed, but not connected yet. Tap the button to finish.' : 'Off for this phone.';
  if (sub) return `<details class="card mt pk-push"><summary>Phone notifications: on for this phone ✓</summary>
    <div class="row mt" style="gap:8px;flex-wrap:wrap"><button class="ghost" data-act="pushTest">Send me a test</button><button class="lnk" data-act="pushOff">Turn off for this phone</button></div>
    ${d?.overseer ? `<label class="row small mt" style="gap:8px;justify-content:flex-start"><input type="checkbox" data-watch ${d.watch !== false ? 'checked' : ''} style="width:18px;height:18px"> Also notify me of every poke between other team members</label>` : ''}</details>`;
  return `<section class="card mt"><h2>Phone notifications</h2><p class="small">${status}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap">${ok && perm !== 'denied' && !sub ? '<button class="pri" data-act="pushOn">Turn on for this phone</button>' : ''}${sub ? '<button class="ghost" data-act="pushTest">Send me a test</button><button class="lnk" data-act="pushOff">Turn off for this phone</button>' : ''}</div>
    ${d?.overseer ? `<label class="row small mt" style="gap:8px;justify-content:flex-start"><input type="checkbox" data-watch ${d.watch !== false ? 'checked' : ''} style="width:18px;height:18px"> Also notify me of every poke between other team members</label>` : ''}</section>`;
}
ACT.pushOn = async () => {
  const p = await Notification.requestPermission(); if (p !== 'granted') return toast('Notifications were not allowed.', true);
  const key = await vapidKey();
  if (!key) { toast('On while the app is open. Full phone notifications start once the owner finishes the setup.'); return refresh(); }
  const reg = await navigator.serviceWorker.ready;
  const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
  const j = s.toJSON(); await db.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent });
  toast('Notifications on for this phone'); refresh();
};
ACT.pushOff = async () => { const s = await pushSub(); if (s) { await db.rpc('push_unsubscribe', { p_endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } toast('Notifications off for this phone'); refresh(); };
ACT.pushTest = async () => { const reg = await navigator.serviceWorker.ready; await reg.showNotification("Test from Romualdo's", { body: 'This is how a poke will look on this phone.', icon: './icons/icon-192.png' }); };
document.addEventListener('change', async e => { if (!e.target.matches('[data-watch]')) return;
  try { await db.rpc('set_watch_pokes', { p_on: e.target.checked }); toast(e.target.checked ? 'You’ll be notified of every poke' : 'Only pokes to you will notify you'); } catch (err) { toast(err.message, true); } });

// Owner: one-time setup of the phone-notification keys. Made in this browser; the private key is shown once and saved nowhere in the app.
function pushSetupHtml(has) {
  return `<section class="card mt"><h2>Phone notifications setup (Pokes)</h2>
    <p class="small">${has ? 'Set up ✓ The public key is saved. If phones don’t get pinged, check the <b>poke-push</b> Edge Function and its secrets.' : 'Not set up yet. Pokes already show in the app; this lets them ping phones even when the app is closed.'}</p>
    <button class="${has ? 'ghost' : 'pri'}" data-act="vapidMake">${has ? 'Make new keys (every phone must turn notifications on again)' : 'Create notification keys'}</button><div id="vapidOut"></div></section>`;
}
ACT.vapidMake = async el => {
  if (el.classList.contains('ghost') && !confirm('Make new keys? Every phone will have to tap "Turn on" again.')) return;
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', k.privateKey), pub = b64u(await crypto.subtle.exportKey('raw', k.publicKey)), priv = jwk.d;
  await db.rpc('admin_set_config', { p_key: 'vapid_public', p_value: pub });
  const row = (n, v) => `<div class="vk"><span>${n}</span><code>${esc(v)}</code><button type="button" class="ghost" data-copy="${esc(v)}">Copy</button></div>`;
  $('#vapidOut').innerHTML = `<div class="alert warn small mt"><b>Do this now — the private key is shown only once.</b>
    <ol><li>Supabase → <b>Edge Functions</b> → <b>Secrets</b> → add these three (name and value):</li></ol>
    ${row('VAPID_PUBLIC_KEY', pub)}${row('VAPID_PRIVATE_KEY', priv)}${row('VAPID_SUBJECT', 'https://romualdos.ph')}
    <ol start="2"><li>Edge Functions → <b>Deploy a new function</b> → name it <b>poke-push</b> → paste the code from <code>supabase/functions/poke-push/index.ts</code> on GitHub → deploy → turn <b>Verify JWT</b> off in its settings.</li>
    <li>Each person opens <b>Pokes</b> and taps <b>Turn on for this phone</b>.</li></ol>
    <p>Don't paste the private key anywhere else — not in chat, not on GitHub.</p></div>`;
  el.remove();
};
document.addEventListener('click', async e => { const b = e.target.closest('[data-copy]'); if (!b) return; try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied ✓'; } catch (err) { toast('Copy failed — select it and copy by hand', true); } });

function tabletsHtml(tabs, dev) {
  if (!tabs) return `<section class="card mt"><h2>POS tablets</h2><p class="small mut">Needs the latest database update (migration <code>20261127000100_pos_tablets</code>).</p></section>`;
  const live = tabs.filter(t => !t.revoked_at);
  return `<section class="card mt" id="pos-tablets"><h2>POS tablets</h2>
    <p class="small mut">Only these tablets can ring up sales, send orders to the kitchen and take payment. You (owner) can use the POS anywhere; managers can check Sales, close the drawer and void a paid order from any device.</p>
    ${dev?.registered ? `<div class="alert ok small">✓ This device is registered as <b>${esc(dev.name)}</b>.</div>`
      : `<form class="row" data-form="regTablet" style="flex-wrap:wrap;gap:8px"><input name="name" placeholder="e.g. Counter tablet" required maxlength="60" style="flex:1;min-width:200px"><button class="pri">Register this device</button></form>
         <p class="small mut">Do this on the tablet itself${STANDALONE ? '' : ', after adding the app to its home screen and opening it from there (the app and the browser keep separate memory)'}.</p>`}
    ${live.length ? `<div class="list">${live.map(t => `<div class="li"><div class="li-main"><b>${esc(t.name)}${dev?.id === t.id ? ' ' + chip('this device', 'info') : ''}</b><span class="mut small">Registered ${fmtT(t.registered_at)}${t.last_seen ? ' · last used ' + fmtT(t.last_seen) : ''}</span></div>
      <button type="button" class="ghost sm danger" data-act="revokeTablet" data-id="${t.id}" data-name="${esc(t.name)}" data-me="${dev?.id === t.id ? 1 : ''}">Remove</button></div>`).join('')}</div>`
      : '<p class="small mut">No tablets yet — until you register one, only you can use the POS.</p>'}
  </section>`;
}
FORMS.regTablet = async f => {
  const key = await db.rpc('pos_register_device', { p_name: f.name });
  posDevice.set(key); toast(`Registered “${f.name.trim()}” — this device can now use the POS`); refresh();
};
ACT.revokeTablet = async el => {
  if (!confirm(`Remove “${el.dataset.name}”? It stops working as a POS right away.`)) return;
  await db.rpc('pos_revoke_device', { p_id: el.dataset.id });
  if (el.dataset.me) posDevice.set('');
  toast('Tablet removed'); refresh();
};
FORMS.savePerson = async (f, el) => {
  // r_<workspace>_<role>: the role itself may contain "_" (event_specialist, head_chef, rnd_chef)
  const roles = Object.keys(f).filter(k => k.startsWith('r_')).map(k => { const [, ws, ...rest] = k.split('_'); return { ws, role: rest.join('_') }; });
  await db.rpc('admin_set_member', { p_email: el.dataset.email, p_username: f.username, p_full_name: f.full_name, p_roles: roles, p_is_admin: !!f.is_admin, p_active: !!f.active });
  let note = '';
  try { await db.rpc('admin_set_nickname', { p_user: el.dataset.id, p_nickname: f.nickname || '' }); }
  catch (e) { note = ' — nickname needs the latest database update (20261127000400_nicknames)'; }
  if (el.dataset.id === S.me?.id) S.me = await db.rpc('my_access');   // your own nickname shows straight away
  toast('Saved' + note); refresh();
};

/* ================= account ================= */
ACT.account = async () => go('#/me');
ACT.logout = async () => { if (!confirm('Log out of the staff app?\n\nYou stay signed in until you log out, so you only need this on a shared or lost phone.')) return; S.user = null; await db.signOut(); S.user = null; S.me = null; location.hash = ''; renderLogin('You have logged out.'); };
ACT.reload = () => refresh();

/* ================= events wiring ================= */
function formData(form) { const o = {}; new FormData(form).forEach((v, k) => o[k] = typeof v === 'string' ? v.trim() : v); return o; }
document.addEventListener('submit', async e => {
  const form = e.target; const name = form.dataset.form; if (!name) return;
  e.preventDefault(); if (name === 'none' || !FORMS[name]) return;
  const btns = form.querySelectorAll('button'); btns.forEach(b => b.disabled = true);
  const dk = draftable(form) ? draftKey(form) : null, dv = dk && localStorage.getItem(dk);
  clearTimeout(DRAFT.timers.get(form)); clearTimeout(AUTO.timers.get(form)); if (dk) try { localStorage.removeItem(dk); } catch (e) {}
  try { await FORMS[name](formData(form), form); } catch (err) { console.error(err); toast(err.message, true); if (dv) try { localStorage.setItem(dk, dv); } catch (e) {} } finally { btns.forEach(b => b.disabled = false); }
});
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el || !ACT[el.dataset.act]) return;
  e.preventDefault(); if (el.disabled) return; el.disabled = true;
  try { await ACT[el.dataset.act](el); } catch (err) { console.error(err); toast(err.message, true); } finally { el.disabled = false; }
});
// Names start with a capital letter: "ox" → "Ox" as it is typed (ingredients, dishes, categories, sections).
// Units (kg, pc, L…) are left as typed.
const CAP_SEL = 'input[list]:not([list="dl-units"]), input[data-cap]';
const cap1 = s => s.replace(/^(\s*)(\p{Ll})/u, (_, sp, c) => sp + c.toUpperCase());
document.addEventListener('input', e => {
  const t = e.target; if (!t.matches?.(CAP_SEL) || (e.inputType && !e.inputType.startsWith('insert'))) return;
  const v = t.value, c = cap1(v); if (c === v) return;
  const a = t.selectionStart, b = t.selectionEnd; t.value = c; try { t.setSelectionRange(a, b); } catch (err) {}
});
// phone keyboards: start these fields with Shift on
new MutationObserver(() => document.querySelectorAll(CAP_SEL).forEach(i => { if (!i.hasAttribute('autocapitalize')) i.setAttribute('autocapitalize', 'sentences'); }))
  .observe(document.body, { childList: true, subtree: true });
document.addEventListener('click', e => { const j = e.target.closest('[data-jump]'); if (j) document.getElementById(j.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
document.addEventListener('input', e => {
  const t = e.target.dataset?.filter; if (!t) return; const q = e.target.value.toLowerCase();
  document.querySelectorAll(t).forEach(r => r.hidden = q && !r.textContent.toLowerCase().includes(q));
  document.querySelectorAll('[data-group]').forEach(g => g.hidden = ![...g.querySelectorAll('.li')].some(r => !r.hidden));
});

/* Kitchen stocks search: one box for every tab (daily count, restock, weekly, menu & par, 86 board). Survives the auto-refresh. */
function kFilter() {
  const q = (S.kq || '').trim().toLowerCase(), root = document.querySelector('#main .kpage'); if (!root) return;
  const items = root.querySelectorAll('.krow, .k86t, table tbody tr:not(.grp)');
  items.forEach(r => { const n = (r.querySelector('.kname, .k86n, td') || r).textContent.toLowerCase(); r.hidden = !!q && !n.includes(q); });
  root.querySelectorAll('.kcard').forEach(g => g.hidden = !!q && ![...g.querySelectorAll('.krow')].some(r => !r.hidden));
  root.querySelectorAll('tr.grp').forEach(g => { let n = g.nextElementSibling, any = false; while (n && !n.classList.contains('grp')) { if (!n.hidden) any = true; n = n.nextElementSibling; } g.hidden = !!q && !any; });
  root.querySelectorAll('.k86g').forEach(g => { const vis = [...g.children].some(t => !t.hidden); g.hidden = !!q && !vis; const h = g.previousElementSibling; if (h?.matches('.k86h')) h.hidden = g.hidden; });
  let none = root.querySelector('.knone'); const shown = [...items].some(r => !r.hidden);
  if (q && items.length && !shown) { if (!none) { none = document.createElement('p'); none.className = 'knone mut'; root.prepend(none); } none.textContent = `No dish matches "${S.kq.trim()}".`; } else none?.remove();
}
document.addEventListener('input', e => { if (!e.target.matches?.('[data-ksearch]')) return; S.kq = e.target.value; const x = document.querySelector('[data-kclear]'); if (x) x.hidden = !S.kq; kFilter(); });
document.addEventListener('click', e => { if (!e.target.closest?.('[data-kclear]')) return; S.kq = ''; const i = document.querySelector('[data-ksearch]'); if (i) { i.value = ''; i.focus(); } e.target.closest('[data-kclear]').hidden = true; kFilter(); });
new MutationObserver(() => { if (S.kq && document.querySelector('#main .kpage') && !document.querySelector('#main .kpage[data-kf]')) { document.querySelector('#main .kpage').dataset.kf = 1; kFilter(); } }).observe(document.getElementById('main') || document.body, { childList: true });

/* ================= start ================= */
(async () => {
  if (!window.ROM_SUPABASE?.url && !window.ROM_TEST_API) { $('#main').innerHTML = '<div class="card">The app is not connected yet (config.js).</div>'; return; }
  try { S.user = await db.currentUser(); if (S.user) return await afterLogin(); }
  catch (e) { console.error(e); if (S.user && (db.isNetErr(e) || !navigator.onLine)) return offlineStart(); }
  renderLogin();
})();
/* ---- Staying signed in, seamlessly ----
   Opening the app with no signal keeps the saved login and retries by itself instead of asking for the password. */
function offlineStart() {
  $('#top').innerHTML = `<div class="bar"><span class="brand"><img src="../assets/logo.png" alt="Romualdo's"><em>Staff</em></span></div>`;
  $('#main').innerHTML = `<div class="card login"><h1>Waiting for internet…</h1><p>You're still signed in. The app will open by itself as soon as the phone is back online.</p><button class="pri wide" data-act="retryStart">Try again</button></div>`;
}
ACT.retryStart = async () => { try { S.user = await db.currentUser(); if (S.user) await afterLogin(); else renderLogin(); } catch (e) { toast('Still no internet. Check the Wi-Fi or data.', true); } };
window.addEventListener('online', () => { setNet(); if (S.user && !S.me) ACT.retryStart(); });
window.addEventListener('offline', setNet);
function setNet() {
  let b = document.getElementById('netbar');
  const onPos = typeof current === 'string' && current.startsWith('r/pos'), pq = onPos ? posOfflineBar() : '';
  if (navigator.onLine && !pq) { b?.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'netbar'; b.className = 'netbar'; document.body.appendChild(b); }
  b.classList.toggle('pq', !!pq);
  if (pq) b.innerHTML = pq; else b.textContent = 'No internet — changes won’t save until you’re back online.';
}
setNet();
db.onSignedOut(() => { if (S.user) { S.user = null; S.me = null; renderLogin('You were signed out. Please log in again.'); } });
// Phone woke up / app came back to the screen: renew the login quietly
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.user) db.wake(); });

/* ================= BILLING (Statement of Account per event + payments) ================= */
const canBill = () => can('catering', 'manager', 'finance');
const PAY_ST = { none: ['No bill yet', ''], unpaid: ['Unpaid', 'bad'], partial: ['Partially paid', 'warn'], paid: ['Paid in full', 'ok'], over: ['Overpaid', 'info'] };
const payChip = m => m && m.status !== 'none' ? chip(PAY_ST[m.status][0], PAY_ST[m.status][1]) : '';
const PAY_METHODS = [['cash', 'Cash'], ['gcash', 'GCash'], ['bank', 'Bank transfer / deposit'], ['check', 'Check'], ['card', 'Card'], ['other', 'Other']];
const payMethod = k => (PAY_METHODS.find(x => x[0] === k) || [, k])[1];
async function moneyOf(ids) { const m = {}; if (ids.length) (await db.rpc('event_money', { p_events: ids })).forEach(r => m[r.event_id] = r); return m; }
const lineAmt = (l, pax) => Math.round(num(l.rate) * (l.qty === null || l.qty === '' || l.qty === undefined ? num(pax) : num(l.qty)) * 100) / 100;
function billCalc(bill, lines, pays, pax) {
  const sub = lines.reduce((a, l) => a + lineAmt(l, pax), 0), disc = num(bill?.discount), total = Math.max(0, Math.round((sub - disc) * 100) / 100);
  const paid = pays.filter(p => !p.voided_at).reduce((a, p) => a + num(p.amount), 0);
  return { sub, disc, total, paid, balance: Math.round((total - paid) * 100) / 100 };
}
// Starting lines from the event: buffet = one package line (contract ÷ guests per head); trays/packs = one line per menu item
function linesFromEvent(ev, menu) {
  const nm = m => m.dish_id ? gname(S.dishById[m.dish_id]?.name) : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name;
  if (ev.kind === 'buffet') {
    const pax = num(ev.pax), c = num(ev.contract_price), items = COURSES.flatMap(c => sortMenu(menu.filter(m => m.course === c))).concat(menu.filter(m => !COURSES.includes(m.course))).map(nm).filter(Boolean).join('\n');
    return [{ label: ev.sheet?.pkg ? ev.sheet.pkg + ' package' : 'Catering package', items, rate: c && pax ? Math.round(c / pax * 100) / 100 : c, qty: c && !pax ? 1 : null, unit: c && !pax ? '' : 'head' }];
  }
  const L = menu.map(m => ({ label: nm(m) || 'Item', items: m.note || '', rate: 0, qty: num(m.qty) || 1, unit: m.course === 'Drinks' || DRINK_RE.test(nm(m) || '') ? '' : kUnit(ev.kind, 1) }));
  L.sort((x, y) => (x.unit ? 0 : 1) - (y.unit ? 0 : 1));   // trays / packs first, then drinks
  if (ev.sheet?.fulfil === 'Delivery') L.push({ label: 'Delivery', items: ev.venue || '', rate: 0, qty: 1, unit: '' });
  return L.length ? L : [{ label: 'Food trays', items: '', rate: num(ev.contract_price), qty: 1, unit: '' }];
}
function billRow(l, i, pax) {
  const q = l.qty === null || l.qty === undefined ? '' : l.qty;
  return `<tr data-bl><td><input name="label_${i}" value="${esc(l.label || '')}" placeholder="e.g. Catering package" required><textarea name="items_${i}" rows="2" placeholder="Menu or details (one per line) — optional">${esc(l.items || '')}</textarea></td>
   <td><input name="rate_${i}" type="number" step="any" min="0" inputmode="decimal" value="${esc(l.rate ?? '')}" class="qty"></td>
   <td><input name="qty_${i}" type="number" step="any" min="0" inputmode="decimal" value="${esc(q)}" placeholder="${pax ? pax + ' pax' : 'qty'}" class="qty"></td>
   <td><select name="unit_${i}">${[['', '—'], ['head', 'per head'], ['tray', 'per tray'], ['pack', 'per pack']].map(([v, t]) => opt(v, t, (l.unit || '') === v)).join('')}</select></td>
   <td class="n" data-blamt>${peso(lineAmt(l, pax))}</td><td><button type="button" class="ghost sm" data-act="billRmRow" title="Remove line">✕</button></td></tr>`;
}
function billCard(ev, B) {
  if (!canBill()) return '';
  const { bill, lines, pays, client } = B, pax = ev.pax;
  if (!bill) return `<section class="card" id="billing"><div class="row"><h2>Billing &amp; payment</h2><span class="sp"></span>${payChip(B.money)}</div>
    <p class="mut">No statement yet. Create one and the lines are filled in from this event${ev.kind === 'buffet' ? (ev.contract_price ? ` (contract ${peso(ev.contract_price)}${ev.pax ? ' ÷ ' + ev.pax + ' guests per head' : ''})` : '') : ' (one line per tray or pack — type the prices)'}. You can change everything after.</p>
    <div class="row end"><button class="pri" data-act="billCreate" data-id="${ev.id}">Create statement of account</button></div>
    ${pays.length ? payList(ev, pays) : ''}</section>`;
  const C = billCalc(bill, lines, pays, pax), overdue = bill.due && bill.due < today() && C.balance > 0;
  return `<section class="card" id="billing"><div class="row"><h2>Billing &amp; payment</h2>${payChip(B.money)}${overdue ? chip('Overdue', 'bad') : ''}<span class="sp"></span><button class="pdf" data-act="soaPdf" data-id="${ev.id}">Statement of Account (PDF)</button></div>
   <div class="kpis"><div class="kpi"><span>Total</span><b>${peso(C.total)}</b></div><div class="kpi"><span>Paid</span><b>${peso(C.paid)}</b></div><div class="kpi"><span>Balance</span><b class="${C.balance > 0 ? 'bad-t' : 'ok-t'}">${peso(C.balance)}</b></div><div class="kpi"><span>${esc(bill.soa_no)}</span><b style="font-size:15px">${bill.due ? 'Due ' + esc(fmtD(bill.due)) : 'No due date'}</b></div></div>
   <details class="mt" ${lines.length && C.total ? '' : 'open'}><summary>Edit the statement</summary>
   <form data-form="saveBill" data-id="${ev.id}" data-pax="${esc(pax ?? '')}" class="mt">
    <div class="grid"><label>Bill to<input name="bill_to" value="${esc(bill.bill_to || '')}" placeholder="${esc(client?.name || 'Client name')}"></label><label>Address<input name="address" value="${esc(bill.address || '')}"></label>
     <label>Issued<input name="issued" type="date" value="${esc(bill.issued)}"></label><label>Due<input name="due" type="date" value="${esc(bill.due || '')}"></label></div>
    <div class="tw"><table class="bill-ed"><thead><tr><th>Description</th><th>Rate ₱</th><th>Qty</th><th>Per</th><th class="n">Amount</th><th></th></tr></thead><tbody>${lines.map((l, i) => billRow(l, i, pax)).join('')}</tbody>
     <tfoot><tr><td colspan="6"><button type="button" class="ghost sm" data-act="billAddRow">＋ Add line</button> <span class="small mut">Leave Qty blank to use the guest count${pax ? ` (${pax})` : ''}.</span></td></tr>
     <tr><td colspan="4" class="n">Less discount ₱</td><td class="n"><input name="discount" type="number" step="any" min="0" value="${esc(num(bill.discount) || '')}" class="qty" placeholder="0"></td><td></td></tr>
     <tr><td colspan="4" class="n"><b>Total</b></td><td class="n"><b data-bltotal>${peso(C.total)}</b></td><td></td></tr></tfoot></table></div>
    <label>Notes on the statement<textarea name="notes" rows="2" placeholder="e.g. 50% down payment to confirm the date; balance on the event day">${esc(bill.notes || '')}</textarea></label>
    <div class="row end"><button type="button" class="ghost" data-act="billRefill" data-id="${ev.id}">Refill lines from the event</button><button class="pri">Save statement</button></div></form></details>
   ${payList(ev, pays, C)}</section>`;
}
function payList(ev, pays, C) {
  const live = pays.filter(p => !p.voided_at), voided = pays.filter(p => p.voided_at);
  return `<h3 class="mt">Payments received</h3>
   ${live.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="n">Amount</th><th></th></tr></thead><tbody>
    ${live.map(p => `<tr><td>${esc(fmtD(p.paid_on))}</td><td>${esc(payMethod(p.method))}</td><td class="small">${esc(p.ref || '')}${p.note ? `<div class="mut">${esc(p.note)}</div>` : ''}</td><td class="n">${peso(p.amount)}</td><td><button class="ghost sm" data-act="payVoid" data-id="${p.id}" title="Void this payment (wrong entry)">Void</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="mut small">None yet.</p>'}
   ${voided.length ? `<details><summary class="small mut">${voided.length} voided</summary><ul class="small mut">${voided.map(p => `<li>${esc(fmtD(p.paid_on))} · ${peso(p.amount)} · ${esc(payMethod(p.method))} — voided: ${esc(p.void_reason || '')}</li>`).join('')}</ul></details>` : ''}
   <form data-form="addPay" data-id="${ev.id}" class="addline mt"><input name="paid_on" type="date" value="${today()}" required><input name="amount" type="number" step="any" min="0.01" inputmode="decimal" placeholder="Amount ₱${C && C.balance > 0 ? ' (balance ' + fq(C.balance) + ')' : ''}" required>
    <select name="method">${PAY_METHODS.map(([v, l]) => opt(v, l)).join('')}</select><input name="ref" placeholder="Ref / OR no. (optional)"><button class="pri">Add payment</button></form>`;
}
async function billBundle(ev, client) {
  if (!canBill()) return {};
  const [bill, lines, pays, money] = await Promise.all([db.select('event_bills', { eq: { event_id: ev.id } }).then(r => r[0]), db.select('bill_lines', { eq: { event_id: ev.id }, order: [['sort']] }),
    db.select('event_payments', { eq: { event_id: ev.id }, order: [['paid_on'], ['created_at']] }), moneyOf([ev.id]).then(m => m[ev.id])]);
  return { bill, lines, pays, money, client };
}
async function writeLines(evId, lines) {
  await db.remove('bill_lines', { event_id: evId });
  if (lines.length) await db.insert('bill_lines', lines.map((l, i) => ({ event_id: evId, sort: i, label: l.label, items: l.items || null, rate: num(l.rate), qty: l.qty === null || l.qty === '' ? null : num(l.qty), unit: l.unit || null })));
}
async function evAndMenu(id) {
  const [ev] = await db.select('events', { eq: { id } }); ev.contract_price = (await contractOf([id]))[id] ?? null; const menu = await db.select('event_menu', { eq: { event_id: id }, order: [['sort'], ['course']] }); return [ev, menu];
}
ACT.billCreate = async el => {
  const [ev, menu] = await evAndMenu(el.dataset.id), [set] = await db.select('bill_settings', {});
  let due = set?.due_days && ev.event_date ? new Date(new Date(ev.event_date + 'T00:00').getTime() - set.due_days * 864e5 + 8 * 3600e3).toISOString().slice(0, 10) : ev.event_date;
  const retro = !due || due < today(); if (retro) due = addDays(today(), 7);   // billed after the event: due a week from today, not already overdue
  const [bk] = await db.select('bookings', { cols: 'quote', eq: { event_id: ev.id } }).catch(() => []), q = bk?.quote;
  await db.insert('event_bills', { event_id: ev.id, due, ...(q && num(q.discount) ? { discount: num(q.discount) } : {}) });
  await writeLines(ev.id, q?.lines?.length ? q.lines : linesFromEvent(ev, menu)); toast((q ? 'Statement created from the quotation ' + (q.no || '') : 'Statement created — check the rates') + (retro ? ` · due ${fmtD(due)}` : ''));
  if (el.dataset.go) { go('#/c/event/' + ev.id); setTimeout(() => document.getElementById('billing')?.scrollIntoView({ block: 'start' }), 1200); } else refresh();
};
ACT.billRefill = async el => {
  if (!confirm('Replace the lines on this statement with lines from the event (menu and contract price)?')) return;
  const [ev, menu] = await evAndMenu(el.dataset.id); await writeLines(ev.id, linesFromEvent(ev, menu)); toast('Lines refilled'); refresh();
};
ACT.billAddRow = el => { const tb = el.closest('table').querySelector('tbody'), pax = el.closest('form').dataset.pax, i = Date.now() % 1e7;
  tb.insertAdjacentHTML('beforeend', billRow({ label: '', rate: '', qty: null, unit: '' }, i, pax)); tb.lastElementChild.querySelector('input').focus(); };
ACT.billRmRow = el => { const f = el.closest('form'); el.closest('tr').remove(); billLive(f); };
function billLive(f) {
  if (!f) return; const pax = f.dataset.pax; let sub = 0;
  f.querySelectorAll('tr[data-bl]').forEach(tr => { const g = n => tr.querySelector(`[name^="${n}_"]`)?.value ?? '', a = lineAmt({ rate: g('rate'), qty: g('qty') === '' ? null : g('qty') }, pax); sub += a; tr.querySelector('[data-blamt]').textContent = peso(a); });
  const t = f.querySelector('[data-bltotal]'); if (t) t.textContent = peso(Math.max(0, sub - num(f.querySelector('[name=discount]')?.value)));
}
document.addEventListener('input', e => { const f = e.target.closest('form[data-form=saveBill]'); if (f) billLive(f); });
FORMS.saveBill = async (f, el) => {
  const id = el.dataset.id, lines = [...el.querySelectorAll('tr[data-bl]')].map(tr => { const g = n => tr.querySelector(`[name^="${n}_"]`)?.value ?? '';
    return { label: g('label').trim(), items: g('items').trim(), rate: g('rate'), qty: g('qty') === '' ? null : g('qty'), unit: g('unit') }; }).filter(l => l.label);
  await db.update('event_bills', { bill_to: (f.bill_to || '').trim() || null, address: (f.address || '').trim() || null, issued: f.issued || today(), due: f.due || null, discount: num(f.discount), notes: (f.notes || '').trim() || null, updated_at: new Date().toISOString() }, { event_id: id });
  await writeLines(id, lines); toast('Statement saved'); refresh();
};
FORMS.addPay = async (f, el) => {
  if (!(num(f.amount) > 0)) return toast('Enter the amount received.', true);
  if (f.method !== 'cash' && !(f.ref || '').trim() && !confirm('No reference number for this ' + payMethod(f.method) + ' payment. Save anyway?')) return;
  await db.insert('event_payments', { event_id: el.dataset.id, paid_on: f.paid_on || today(), amount: num(f.amount), method: f.method, ref: (f.ref || '').trim() || null });
  toast('Payment recorded'); refresh();
};
ACT.payVoid = async el => {
  const r = prompt('Why void this payment? (e.g. wrong amount, entered twice)'); if (!r || !r.trim()) return;
  await db.update('event_payments', { voided_at: new Date().toISOString(), voided_by: S.me.id, void_reason: r.trim() }, { id: el.dataset.id }); toast('Payment voided'); refresh();
};
ACT.soaPdf = async el => {
  const w = window.open('', '_blank'); if (!w) return toast('The browser blocked the PDF window. Allow pop-ups for romualdos.ph and try again.', true);
  w.document.write('<!DOCTYPE html><title>Preparing PDF…</title><body style="font:15px Montserrat,Arial,sans-serif;color:#1A2C54;display:grid;place-items:center;height:90vh;margin:0">Preparing the statement…</body>');
  try {
    const id = el.dataset.id, [ev] = await db.select('events', { eq: { id } }), client = ev.client_id ? (await db.select('clients', { eq: { id: ev.client_id } }))[0] : null;
    const [B, [set], menu] = await Promise.all([billBundle(ev, client), db.select('bill_settings', {}), db.select('event_menu', { eq: { event_id: id } })]);
    if (!B.bill) { w.close(); return toast('Create the statement first.', true); }
    B.menu = menu;
    if (!S.logoData) S.logoData = await fetch(new URL('../assets/logo.png', location.href)).then(r => r.blob()).then(b => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); })).catch(() => '');
    w.document.open(); w.document.write(soaHtml(ev, B, set || {})); w.document.close();
  } catch (e) { w.close(); throw e; }
};
const SOA_CSS = `@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}
:root{--ink:#14213F;--navy:#1A2C54;--txt:#1F2433;--lab:#4A5265;--acc:#8A5A00;--gold:#E89908;--rule:#B9B197;--wine:#631B1C;--cream:#F6F2E4}
body{font-family:Montserrat,Arial,sans-serif;color:var(--txt);font-size:9.4pt;line-height:1.42;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#ECE8DA}
h1,.who,.big{font-family:'Playfair Display',Georgia,serif}
.page{width:210mm;min-height:279mm;margin:0 auto;padding:11mm 13mm 8mm;background:#fff;display:flex;flex-direction:column}
.bar{display:flex;gap:10px;justify-content:center;padding:12px;background:#F7F4EA;border-bottom:1px solid #E4DFC8}
.bar button{font:600 13px Montserrat;border:0;border-radius:8px;padding:10px 18px;cursor:pointer;background:#1A2C54;color:#fff}.bar button.alt{background:#fff;color:#1A2C54;border:1px solid #CFC9B0}.bar span{align-self:center;font-size:12px;color:#5B6478}
.lab{font:600 6.6pt Montserrat,Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:var(--acc)}
.top{display:flex;align-items:flex-start;gap:5mm;padding-bottom:3mm;border-bottom:1.2pt solid var(--navy)}.top img{height:12mm;margin-top:2mm}
.top .t{flex:1}h1{font-weight:400;font-style:italic;font-size:21pt;line-height:1.05;margin:1mm 0 .5mm;color:var(--ink);white-space:nowrap}.who{font-size:13pt;color:var(--ink)}
.meta{text-align:right;font-size:8pt;color:var(--lab);line-height:1.7;white-space:nowrap}.meta b{color:var(--ink);font-size:9pt}
.status{display:inline-block;border:.8pt solid var(--wine);color:var(--wine);border-radius:20px;padding:0 2.5mm;font-size:6.6pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase}
.hero{display:grid;grid-template-columns:1fr 1fr 1.25fr;margin:4mm 0;background:var(--navy);color:#fff;border-radius:2mm;overflow:hidden}
.hero>div{padding:3mm 4.5mm}.hero>div+div{border-left:.6pt solid rgba(255,255,255,.25)}.hero .lab{color:#E5DEB2}.hero .big{font-size:13pt;margin-top:.8mm;line-height:1.2}.hero .amt{background:var(--gold);color:var(--ink)}.hero .amt .lab{color:var(--ink)}.hero .amt .big{font-family:Montserrat,Arial,sans-serif;font-weight:700;font-size:14pt}
.boxes{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin:0 0 4mm}.boxes>div{border-top:.9pt solid var(--ink);padding-top:2mm}
.kv{display:grid;grid-template-columns:27mm 1fr;gap:.6mm 2mm;margin-top:1.5mm;font-size:9pt}.kv span{font-size:6.6pt;letter-spacing:.14em;text-transform:uppercase;color:var(--lab);padding-top:.6mm}.kv b{font-weight:500;color:var(--ink)}
table.bd{width:100%;border-collapse:collapse}.bd th{font-size:6.6pt;letter-spacing:.16em;text-transform:uppercase;color:var(--lab);font-weight:600;text-align:left;border-bottom:.9pt solid var(--ink);padding:1.3mm 1.5mm}
.bd td{padding:2mm 1.5mm;border-bottom:.6pt solid #D9D2BA;vertical-align:top}.bd .r{text-align:right;white-space:nowrap}.bd .no{width:9mm;color:var(--acc);font-weight:600}.bd td.l{font-weight:600;color:var(--ink)}.bd td.l small{display:block;font-weight:400;color:var(--lab);font-size:7.8pt;margin-top:.5mm}
.menu{margin:3.5mm 0 0;padding:3mm 4mm;background:var(--cream);border-radius:2mm}.menu .g{display:grid;grid-template-columns:30mm 1fr;gap:.9mm 3mm;margin-top:1.6mm;font-size:9pt}.menu .g span{font-size:6.6pt;letter-spacing:.14em;text-transform:uppercase;color:var(--lab);padding-top:.7mm}.menu .g b{font-weight:500;color:var(--ink)}
.menu .sr{margin:2mm 0 0;font-size:8.4pt;color:var(--wine)}.menu .sr b{font-weight:600}
.tot{margin:3.5mm 0 0 auto;width:92mm;font-size:9pt}.tot div{display:flex;justify-content:space-between;padding:.9mm 0}.tot .pd{color:var(--lab);font-size:8.4pt}
.tot .due{border-top:1.4pt solid var(--ink);margin-top:1mm;padding-top:2mm;font-weight:700;font-size:12pt;color:var(--ink)}.tot .due.paid{color:#2F6B3A}.tot .words{display:block;text-align:right;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-size:9.4pt;color:var(--lab);padding-top:0}
.pay{margin-top:4mm;border:.8pt dashed var(--rule);border-radius:2mm;padding:2.6mm 4mm;font-size:8.8pt}.pay .txt{white-space:pre-wrap;margin-top:1.2mm;color:var(--ink)}.pay .ref{margin-top:1.6mm;font-size:8pt;color:var(--lab)}
.note{margin:3mm 0 0;font-size:8.6pt;white-space:pre-wrap}
.foot{margin-top:auto;padding-top:7mm}.sign{display:grid;grid-template-columns:1fr 1fr;gap:16mm}.sign div{border-top:.8pt solid var(--ink);padding-top:1.2mm;font-size:7.2pt;color:var(--lab)}.sign b{display:block;color:var(--ink);font-weight:600;font-size:8.6pt}
.thanks{text-align:center;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-size:11pt;color:var(--ink);margin:5mm 0 0}
footer{margin-top:2.5mm;text-align:center;font-size:7pt;color:var(--lab);letter-spacing:.03em;border-top:.8pt solid var(--rule);padding-top:2mm}
@media screen{.page{margin:16px auto;box-shadow:0 2px 14px rgba(0,0,0,.12)}}@media print{html,body{background:#fff}.bar{display:none}.page{margin:0;max-height:279mm;overflow:hidden}}
`;
// Amount in words for the statement: "Twenty-One Thousand Pesos Only" (centavos as "and 50/100")
function pesoWords(n) {
  const o = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const h = x => (x >= 100 ? o[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 < 20 ? o[x % 100] : t[Math.floor(x % 100 / 10)] + (x % 10 ? '-' + o[x % 10] : ''));
  const v = Math.round(Math.abs(num(n)) * 100), p = Math.floor(v / 100), c = v % 100;
  if (!p && !c) return 'Zero Pesos Only';
  const parts = []; [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand'], [1, '']].reduce((r, [d, w]) => { const q = Math.floor(r / d); if (q) parts.push(h(q) + (w ? ' ' + w : '')); return r % d; }, p);
  return (p ? parts.join(' ') + (p === 1 ? ' Peso' : ' Pesos') : '') + (c ? (p ? ' and ' : '') + c + '/100' : '') + ' Only';
}
const php = n => (num(n) < 0 ? '− ' : '') + 'PHP ' + Math.abs(num(n)).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Menu for the statement, by course; mains split by meat (Chicken, Beef, Fish / Seafood…) like the client's menu
function soaMenu(menu) {
  const CAT = { Fish: 'Fish / Seafood', Vegetables: 'Vegetables', Noodles: 'Pasta / Noodles' }, g = {}, order = [];
  sortMenu(menu).forEach(m => { const d = S.dishById[m.dish_id], c = m.course || 'Main';
    const k = c === 'Main' && d?.category ? (CAT[d.category] || d.category) : c === 'Salad / appetizer' ? 'Appetizer' : c;
    if (!g[k]) { g[k] = []; order.push([k, COURSES.indexOf(c) < 0 ? 98 : COURSES.indexOf(c)]); } g[k].push(d ? d.name : m.pack_id ? (S.packs.find(p => p.id === m.pack_id)?.name || 'Packed meal set') : m.custom_name); });
  return order.sort((a, b) => a[1] - b[1]).map(([k]) => [k, g[k].filter(Boolean)]);
}
const SOA_JS = `function fit(){var p=document.getElementById('pg'),H=p.offsetWidth*279/210*.97;p.style.zoom=1;p.style.minHeight='0';var h=p.scrollHeight,z=h>H?Math.max(.55,H/h):1;p.style.zoom=z;p.style.minHeight=(H/z)+'px';}
window.addEventListener('beforeprint',fit);
window.addEventListener('load',function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){fit();setTimeout(function(){window.print()},400)})});
`;
function soaHtml(ev, B, set) {
  const { bill, lines, pays, client } = B, C = billCalc(bill, lines, pays, ev.pax), s = ev.sheet || {}, live = pays.filter(p => !p.voided_at);
  const st = PAY_ST[B.money?.status || 'unpaid'][0], who = bill.bill_to || client?.name || ev.title, logo = S.logoData || new URL('../assets/logo.png', location.href).href;
  const lf = d => fmtLong(d).replace(/^\w+, /, ''), kv = (l, v) => v ? `<span>${l}</span><b>${esc(v)}</b>` : '';
  const cat = ev.kind === 'buffet', unitTxt = (l, q) => l.unit === 'head' ? ' pax' : l.unit ? ' ' + l.unit + (q === 1 ? '' : 's') : '';
  const due = Math.max(0, C.balance), menu = cat ? soaMenu(B.menu || []) : [], ref = ev.ref || bill.soa_no;
  const addr = !set.bill_address || /LPS|Nacilla|Ma-a/i.test(set.bill_address) ? '13 Juna Avenue, Juna Subdivision, Davao City' : set.bill_address;   // guests are never sent to the commissary
  const special = [s.allergy, s.special].filter(x => (x || '').trim()).join(' · ');
  const sub = l => { if (!cat) return (l.items || '').split('\n').filter(Boolean).join(' · ');
    return [[ev.event_type, ev.event_date ? lf(ev.event_date) : ''].filter(Boolean).join(', '), s.staff ? `Inclusive of food and service staff (${s.staff})` : ''].filter(Boolean).join(' · '); };
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(`Statement of Account - ${who} - ${ev.event_date ? lf(ev.event_date) : bill.soa_no}`)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400;1,500&family=Montserrat:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
${SOA_CSS}</style></head><body>
<div class="bar"><button onclick="window.print()">Save as PDF / Print</button><button class="alt" onclick="window.close()">Close</button><span>Choose <b>Save as PDF</b> as the destination.</span></div>
<div class="page" id="pg">
<div class="top"><img src="${logo}" alt="Romualdo's"><div class="t"><div class="lab">Catering Services · Davao City</div><h1>Statement of Account</h1><div class="who">${esc(who)}</div></div>
<div class="meta"><b>Ref. ${esc(ref)}</b><br>SOA No. ${esc(bill.soa_no)}<br>Issued ${esc(lf(bill.issued))}${bill.due ? '<br>Due ' + esc(lf(bill.due)) : ''}<br><span class="status">${esc(st)}</span></div></div>
<div class="hero"><div><div class="lab">${cat ? 'Event date' : ev.kind === 'tasting' ? 'Tasting date' : s.fulfil === 'Delivery' ? 'Delivery date' : 'Pick-up date'}</div><div class="big">${ev.event_date ? esc(fmtD(ev.event_date)) : '—'}</div></div>
 <div><div class="lab">${cat ? 'Guests' : 'Good for'}</div><div class="big">${ev.pax ? ev.pax + ' pax' : '—'}</div></div>
 <div class="amt"><div class="lab">${due > 0 || !C.total ? 'Amount due' : 'Balance'}</div><div class="big">${php(due)}</div></div></div>
<div class="boxes"><div><div class="lab">Bill to</div><div class="kv">${kv('Client', who)}${s.contact && s.contact.trim().toLowerCase() !== String(who).trim().toLowerCase() ? kv('Contact', s.contact) : ''}${kv('Mobile', s.mobile || client?.phone)}${kv('Email', s.email || client?.email)}${kv('Address', bill.address)}</div></div>
<div><div class="lab">${cat ? 'Event' : ev.kind === 'tasting' ? 'Food tasting' : 'Order'}</div><div class="kv">${kv('Occasion', ev.event_type)}${kv(cat ? 'Serving time' : ev.kind === 'tasting' ? 'Tasting time' : 'Ready by', ev.serve_time ? fmtClock(ev.serve_time) + (ev.event_date ? ', ' + fmtD(ev.event_date) : '') : '')}${kv(cat || ev.kind === 'tasting' ? 'Venue' : s.fulfil === 'Delivery' ? 'Deliver to' : 'Pick-up', ev.venue || (s.fulfil === 'Delivery' ? '' : "Romualdo's, 13 Juna Avenue"))}</div></div></div>
<table class="bd"><thead><tr><th>No.</th><th>Description</th><th class="r">Rate</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead><tbody>
${lines.map((l, i) => { const q = l.qty === null ? num(ev.pax) : num(l.qty), d = sub(l); return `<tr><td class="no">${String(i + 1).padStart(2, '0')}</td><td class="l">${esc(l.label)}${d ? `<small>${esc(d)}</small>` : ''}</td><td class="r">${php(l.rate)}</td><td class="r">${fq(q)}${esc(unitTxt(l, q))}</td><td class="r">${php(lineAmt(l, ev.pax))}</td></tr>`; }).join('')}</tbody></table>
${menu.length || special ? `<div class="menu"><div class="lab">Menu</div>${menu.length ? `<div class="g">${menu.map(([k, l]) => `<span>${esc(k)}</span><b>${esc(l.join(', '))}</b>`).join('')}</div>` : ''}${special ? `<p class="sr"><b>Special request noted:</b> ${esc(special)}</p>` : ''}</div>` : ''}
<div class="tot"><div><span>Subtotal</span><span>${php(C.sub)}</span></div>${C.disc ? `<div><span>Less discount</span><span>− ${php(C.disc)}</span></div>` : ''}
${live.length ? live.map(p => `<div class="pd"><span>Less payment ${esc(lf(p.paid_on))} · ${esc(payMethod(p.method))}${p.ref ? ' · ' + esc(p.ref) : ''}</span><span>− ${php(p.amount)}</span></div>`).join('') : `<div class="pd"><span>Less: payments received</span><span>${php(0)}</span></div>`}
<div class="due${C.balance <= 0 && C.total ? ' paid' : ''}"><span>${C.balance > 0 || !C.total ? 'TOTAL AMOUNT DUE' : C.balance < 0 ? 'OVERPAID' : 'FULLY PAID'}</span><span>${php(Math.abs(C.balance))}</span></div>
${C.balance > 0 ? `<div class="words">${esc(pesoWords(C.balance))}</div>` : ''}</div>
${set.pay_info ? `<div class="pay"><div class="lab">Payment details</div><div class="txt">${esc(set.pay_info)}</div><div class="ref">Please send proof of payment${set.bill_contact ? ' to ' + esc(set.bill_contact) : ''}, with reference <b>${esc(ref)}</b>.</div></div>` : ''}
${bill.notes ? `<p class="note">${esc(bill.notes)}</p>` : ''}
<div class="foot"><div class="sign"><div><b>${esc(s.contact || who)}</b>Received by · Signature over printed name · Date</div><div><b>Romualdo's Catering Services</b>Authorized signature</div></div>
<p class="thanks">Thank you for choosing Romualdo's.</p>
<footer>Romualdo's Catering Services · ${esc(addr)} · ${set.bill_contact ? esc(set.bill_contact) + ' · ' : ''}romualdos.ph</footer></div>
</div><script>
${SOA_JS}<\/script></body></html>`;
}
// Billing overview: who still owes what
routes['c/billing'] = async arg => {
  if (!canBill()) return '<div class="card">Billing is for finance, catering managers and the owner.</div>';
  const evs = await db.select('events', { cols: 'id,ref,title,kind,event_type,event_date,pax,status,client_id,sheet,contract_price', order: [['event_date', false]] });
  const live = evs.filter(e => e.status !== 'cancelled'), M = await moneyOf(live.map(e => e.id)), CP = await contractOf(live.map(e => e.id)); live.forEach(e => e.contract_price = CP[e.id] ?? null);
  const cids = [...new Set(live.map(e => e.client_id).filter(Boolean))], cl = {}; if (cids.length) (await db.select('clients', { cols: 'id,name', in: { id: cids } })).forEach(c => cl[c.id] = c);
  const t = today(), withBill = live.filter(e => M[e.id]?.status !== 'none');
  const due = withBill.filter(e => num(M[e.id].balance) > 0), over = due.filter(e => M[e.id].due && M[e.id].due < t);
  const noBill = live.filter(e => M[e.id]?.status === 'none' && !['inquiry', 'cancelled'].includes(e.status));
  // To bill: events that already happened (or are marked done) with no statement yet: bill them after the fact
  const toBill = noBill.filter(e => e.event_date <= t || ['done', 'closed'].includes(e.status)).sort((a, b) => a.event_date.localeCompare(b.event_date));
  const tab = arg || (toBill.length ? 'tobill' : 'due');
  const arch = evs.filter(e => ['done', 'closed', 'cancelled'].includes(e.status) || (e.event_date < t && e.status !== 'inquiry'));
  const sumK = (L, k) => L.reduce((a, e) => a + num(M[e.id][k]), 0);
  const list = tab === 'due' ? due.sort((a, b) => (M[a.id].due || a.event_date).localeCompare(M[b.id].due || b.event_date)) : tab === 'paid' ? withBill.filter(e => num(M[e.id].balance) <= 0) : tab === 'tobill' ? toBill : tab === 'nobill' ? noBill.filter(e => !toBill.includes(e)) : tab === 'archive' ? arch : live;
  if (tab === 'archive') arch.forEach(e => { M[e.id] ||= { status: 'none' }; });
  const [set] = isAdmin() ? await db.select('bill_settings', {}) : [null];
  const tabs = [['tobill', `To bill (${toBill.length})`], ['due', `Balance due (${due.length})`], ['nobill', `Upcoming, no statement (${noBill.length - toBill.length})`], ['paid', 'Paid'], ['archive', 'Archive'], ['all', 'All']];
  return `<h1>Billing &amp; archive</h1>
   <div class="kpis"><div class="kpi"><span>Billed</span><b>${peso(sumK(withBill, 'total'))}</b></div><div class="kpi"><span>Collected</span><b>${peso(sumK(withBill, 'paid'))}</b></div>
    <div class="kpi"><span>Receivable</span><b class="${sumK(due, 'balance') > 0 ? 'bad-t' : ''}">${peso(sumK(due, 'balance'))}</b></div><div class="kpi"><span>Overdue</span><b class="${over.length ? 'bad-t' : ''}">${over.length ? peso(sumK(over, 'balance')) : '—'}</b></div></div>
   <div class="seg">${tabs.map(([k, l]) => `<a href="#/c/billing/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
   ${tab === 'tobill' ? `<p class="small mut">Events that already happened (or are marked done) with no statement yet. Bill now creates the statement from the event (or its quotation), due in 7 days, and opens it to check.</p>` : tab === 'archive' ? `<div class="row" style="gap:8px;margin:0 0 8px"><input data-archq placeholder="Search client, event or ref" style="max-width:340px"><span class="small mut">${arch.length} past, done, closed and cancelled events</span></div>` : ''}
   ${list.length ? `<div class="tw card" style="padding:6px 12px"><table><thead><tr><th>Event date</th><th>Client</th><th>Statement</th><th class="n">Total</th><th class="n">Paid</th><th class="n">Balance</th><th>Status</th></tr></thead><tbody>
   ${list.map(e => { const m = M[e.id], od = m.due && m.due < t && num(m.balance) > 0; return `<tr class="click" data-href="#/c/event/${e.id}" data-q="${esc([evClient(e, cl[e.client_id]), e.ref, e.title, e.event_type, e.event_date].filter(Boolean).join(' ').toLowerCase())}"><td class="nowrap">${esc(fmtD(e.event_date))}</td><td><a href="#/c/event/${e.id}"><b>${esc(evClient(e, cl[e.client_id]))}</b></a><div class="small mut">${esc(e.ref)} · ${KIND[e.kind]}${e.pax ? ' · ' + e.pax + ' pax' : ''}</div></td>
     <td class="small">${m.soa_no ? esc(m.soa_no) + (m.due ? `<div class="${od ? 'bad-t' : 'mut'}">due ${esc(fmtD(m.due))}</div>` : '') : `<span class="mut">—</span>${e.contract_price ? `<div class="mut">contract ${peso(e.contract_price)}</div>` : ''}`}</td>
     <td class="n">${m.status === 'none' ? '' : peso(m.total)}</td><td class="n">${num(m.paid) ? peso(m.paid) : ''}</td><td class="n"><b class="${num(m.balance) > 0 ? 'bad-t' : ''}">${m.status === 'none' ? '' : peso(m.balance)}</b></td><td>${payChip(m) || chip('No statement')}${od ? ' ' + chip('Overdue', 'bad') : ''} ${chip(EVENT_STATUS[e.status] || e.status, statusTone(e.status))}${tab === 'tobill' ? ` <button class="pri sm" data-act="billCreate" data-id="${e.id}" data-go="1">Bill now</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">Nothing here.</div>'}
   ${set ? `<details class="card mt"><summary>Statement and quotation settings <span class="small mut">— printed on every statement and quotation (owner only)</span></summary><form data-form="billSettings" class="mt">
     <label>Business address<input name="bill_address" value="${esc(set.bill_address)}"></label><label>Contact line<input name="bill_contact" value="${esc(set.bill_contact)}"></label>
     <label>Payment details (bank / GCash)<textarea name="pay_info" rows="3" placeholder="e.g. BDO Savings · Romualdo's Catering Services · 0000-0000-0000&#10;GCash 0917 000 0000 · J. Domingo">${esc(set.pay_info)}</textarea></label>
     <label>Quotation terms (start of every new quotation; can be edited per quote)<textarea name="quote_terms" rows="3">${esc(set.quote_terms || '')}</textarea></label>
     <label>Default due date<select name="due_days">${[[0, 'On the event day'], [1, '1 day before the event'], [3, '3 days before'], [7, '7 days before']].map(([v, l]) => opt(v, l, num(set.due_days) === v)).join('')}</select></label>
     <div class="row end"><button class="pri">Save</button></div></form></details>` : ''}`;
};
document.addEventListener('input', e => { if (!e.target.matches('[data-archq]')) return; const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll('tr[data-q]').forEach(tr => tr.hidden = q && !tr.dataset.q.includes(q)); });
FORMS.billSettings = async f => { await db.update('bill_settings', { bill_address: f.bill_address.trim(), bill_contact: f.bill_contact.trim(), pay_info: (f.pay_info || '').trim(), due_days: num(f.due_days), ...('quote_terms' in f ? { quote_terms: (f.quote_terms || '').trim() } : {}) }, { id: 1 }); toast('Saved'); refresh(); };
document.addEventListener('click', e => { const tr = e.target.closest('tr.click[data-href]'); if (tr && !e.target.closest('a,button,input,select')) location.hash = tr.dataset.href; });

/* ---- New version published? Show a bar to reload, so nobody keeps working on an old copy after an update ---- */
const MY_VER = new URL(import.meta.url).searchParams.get('v') || '';
let verShown = false;
async function checkVersion() {
  if (verShown || !MY_VER || document.visibilityState !== 'visible') return;
  try {
    const html = await (await fetch('./index.html?check=' + Date.now(), { cache: 'no-store' })).text();
    const live = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (live && live !== MY_VER) {
      verShown = true;
      const bar = document.createElement('div'); bar.className = 'verbar';
      bar.innerHTML = '<span>A new version of the app is ready.</span><button type="button">Update now</button>';
      bar.querySelector('button').onclick = () => {
        draftFlushAll();   // what's being typed is kept on this phone and put back after the update
        location.reload();
      };
      document.body.appendChild(bar);
    }
  } catch (e) {}
}
setInterval(checkVersion, 3 * 60 * 1000);
document.addEventListener('visibilitychange', checkVersion);
setTimeout(checkVersion, 15000);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && current === 'r/floor' && FL.draw) { FL.draw = null; flPaint(); } });

// After-event check save (defined here, after FORMS exists)
FORMS.evCheck = async (fd, form) => {
  const id = form.dataset.id, dishes = JSON.parse(form.dataset.dishes || '[]'), v = n => form.querySelector(`[name="${n}"]:checked`)?.value;
  const served = form.served.value;
  if (served === '') throw new Error('Question 1: type how many guests were served.');
  if (!v('eq')) throw new Error('Question 3: tap Yes or No for the equipment.');
  if (v('eq') === 'no' && !form.eq_note.value.trim()) throw new Error('Question 3: write what is missing or broken.');
  if (!v('mood')) throw new Error('Question 5: tap how the client was.');
  const food = dishes.map((d, i) => ({ dish: d, level: v('left' + i) || 'none' }));
  await db.upsert('event_checks', { event_id: id, served_pax: Math.round(num(served)), food_left: food, leftover_to: v('left_to') || null, equipment_ok: v('eq') === 'yes',
    equipment_note: form.eq_note.value.trim() || null, issues: [...form.querySelectorAll('[name=issue]:checked')].map(i => i.value), client_mood: v('mood'), notes: form.notes.value.trim() || null }, 'event_id');
  toast('After-event check saved. Salamat!'); go('#/c/after');
};
