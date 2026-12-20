// Romualdo's · Time clock (romualdos.ph/app/clock)
// Same screens and words as the old romualdos.ph/hr kiosk (strings.js), now saving to the app's database.
// Runs only on devices the owner has registered (reception tablet, restaurant desktop). Staff do not log in:
// staff number + 4-digit PIN, a photo on every punch. The database refuses punches from any device without
// the registered key, so the clock cannot be used from a phone.
// If the Wi-Fi drops, punches are kept on the device with their time and sent when it is back (within 72 hours).

const CFG = window.ROM_SUPABASE || {};
const SUPA_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';
const TZ = 'Asia/Manila';
const DEV_KEY = 'rom-kiosk-device', QUEUE_KEY = 'rom-kiosk-queue', LANG_KEY = 'rc_lang';
// the old /hr button names → the database's punch kinds
const KIND = { IN: 'in', BRK_OUT: 'break_out', BRK_IN: 'break_in', LUNCH_OUT: 'lunch_out', LUNCH_IN: 'lunch_in', OUT: 'out' };
const TYPE = Object.fromEntries(Object.entries(KIND).map(([a, b]) => [b, a]));
const ALL = Object.keys(KIND);
const SHIFT_MIN = 540, BREAK_MIN = 15, LUNCH_MIN = 60;   // timekeeping-payroll-rules: 9-hour flexible shift

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }
};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');

// ---------------- words: the old /hr text, with the few changes the new clock needs (STR_FIX) ----------------
const T = window.CLOCK_T, GUIDE = window.CLOCK_GUIDE, VERSES = window.CLOCK_VERSES;
const STR_FIX = {
  en: {
    locked: 'Locked for 15 minutes', lockedText: 'Too many wrong PINs. Wait 15 minutes, or ask HR to reset your PIN.',
    wrongPinText: 'Try again. {n} tries left before your number is locked for 15 minutes.',
    noPin: 'No PIN yet', noPinText: 'Ask HR to set your PIN first.',
    devTitle: 'This device is not a time clock', devText: 'Clock in only on the reception tablet or the registered desktop. Staff phones cannot be used. Owner: open the Owner / HR tab on this device to register it.',
    offlineTime: 'A saved punch was refused', offlineTimeText: 'It was kept offline for more than 3 days. HR will enter it.',
    rqText: 'For a punch you forgot or that did not record. HR checks it against the punch photos and your supervisor.',
    sentText: 'Request #{id} is waiting for HR. Pay for that day stays on hold until it is approved.',
    tabHr: 'Owner / HR',
  },
  tl: {
    locked: 'Naka-lock nang 15 minuto', lockedText: 'Sobrang daming maling PIN. Maghintay nang 15 minuto, o magpa-reset ng PIN sa HR.',
    wrongPinText: 'Subukan ulit. {n} pang subok bago ma-lock ang numero mo nang 15 minuto.',
    noPin: 'Wala pang PIN', noPinText: 'Magpa-set muna ng PIN sa HR.',
    devTitle: 'Hindi time clock ang device na ito', devText: 'Mag-clock in lang sa tablet sa reception o sa naka-register na desktop. Hindi puwede ang cellphone ng staff. Owner: buksan ang Owner / HR tab sa device na ito para i-register ito.',
    offlineTime: 'Hindi tinanggap ang naka-save na punch', offlineTimeText: 'Mahigit 3 araw itong naka-save offline. Ang HR ang maglalagay nito.',
    rqText: 'Para sa punch na nakalimutan mo o hindi naitala. Susuriin ito ng HR gamit ang mga litrato ng punch at ang iyong supervisor.',
    sentText: 'Naghihintay ang request #{id} sa HR. Naka-hold ang sahod sa araw na iyon hanggang maaprubahan.',
    tabHr: 'Owner / HR',
  }
};
for (const l of ['en', 'tl']) Object.assign(T[l], STR_FIX[l]);
let LANG = store.get(LANG_KEY) === 'tl' ? 'tl' : 'en';
const t = (k, v) => { let s = T[LANG][k] ?? T.en[k] ?? k; for (const [a, b] of Object.entries(v || {})) s = s.split('{' + a + '}').join(b); return s; };

// ---------------- connection ----------------
let sb = null;
const KEEP = !store.get(DEV_KEY);   // not a registered time clock: keep the owner/HR signed in
async function supa() {
  if (sb) return sb;
  const { createClient } = await import(SUPA_JS);
  sb = createClient(CFG.url, CFG.key, {
    // On a registered time clock (shared by staff) an owner/HR sign-in lives only while the page is open.
    // On any other device (the owner's own laptop or phone) it shares the staff app's sign-in and stays signed in.
    auth: KEEP ? { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'rom-staff-auth' }
               : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'rom-clock-owner' },
    global: { fetch: (input, init = {}) => { const k = store.get(DEV_KEY); if (!k) return fetch(input, init);
      const h = new Headers(init.headers || {}); h.set('x-kiosk-device', k); return fetch(input, { ...init, headers: h }); } }
  });
  return sb;
}
const NET_RE = /Failed to fetch|NetworkError|network|Load failed|fetch failed|timeout|dynamically imported module/i;
const isNet = e => !navigator.onLine || NET_RE.test(e?.message || '') || NET_RE.test(e?.name || '');
async function rpc(fn, args) {
  let c; try { c = await supa(); } catch (e) { const er = new Error(e.message); er.net = true; throw er; }
  const { data, error } = await c.rpc(fn, args || {});
  if (error) { const er = new Error(error.message); er.net = isNet(error); er.device = /^DEVICE/.test(error.message || ''); throw er; }
  return data;
}
// The PIN is scrambled on the device, the same way as the old /hr
async function pinHash(code, pin) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('romualdos|' + code + '|' + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });

// ---------------- time helpers (Manila) ----------------
function phParts(d) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d || new Date()).map(x => [x.type, x.value])); const h = +p.hour % 24; return { iso: `${p.year}-${p.month}-${p.day}`, h, m: +p.minute, s: +p.second, mins: h * 60 + +p.minute }; }
const phNow = () => phParts();
const minsOf = at => phParts(new Date(at)).mins;
function fmt12(m) { m = ((m % 1440) + 1440) % 1440; let h = Math.floor(m / 60), mi = m % 60, ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + pad(mi) + ' ' + ap; }
function niceDate(iso) { return new Date(iso + 'T12:00:00+08:00').toLocaleDateString(LANG === 'tl' ? 'fil-PH' : 'en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }); }
function tick() {
  const n = phNow();
  $('clock').innerHTML = `${(n.h % 12) || 12}:${pad(n.m)}<small>:${pad(n.s)} ${n.h >= 12 ? 'PM' : 'AM'}</small>`;
  $('date').textContent = new Date().toLocaleDateString(LANG === 'tl' ? 'fil-PH' : 'en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 4200); }

// ---------------- verse of the moment (World English Bible, public domain) ----------------
let vLast = -1;
function newVerse() {
  const box = $('verse'); let i;
  do { i = Math.floor(Math.random() * VERSES.length); } while (i === vLast && VERSES.length > 1); vLast = i;
  box.classList.add('fade');
  setTimeout(() => { $('vtext').textContent = '“' + VERSES[i][0] + '”'; $('vref').textContent = VERSES[i][1]; box.classList.remove('fade'); }, $('vtext').textContent ? 400 : 0);
}

// ---------------- offline queue ----------------
const K = { registered: false, device: '', step: 'code', entry: '', code: '', hash: '', info: null, offline: false, timer: null, keepMsg: false };
const queue = () => { try { return JSON.parse(store.get(QUEUE_KEY) || '[]'); } catch (e) { return []; } };
function setQueue(q) { store.set(QUEUE_KEY, JSON.stringify(q)); updateNet(); }
function updateNet() {
  const b = $('netbanner'), q = queue().length;
  if (K.offline || q) { b.textContent = t('noNet', { q: q ? t('waiting', { n: q }) : '' }); b.classList.add('show'); } else b.classList.remove('show');
}
async function flushQueue() {
  const q = queue(); if (!q.length || !navigator.onLine) return;
  const rest = []; let sent = 0, refused = 0;
  for (const p of q) {
    try {
      const r = await rpc('kiosk_punch', { p_code: p.code, p_pin_hash: p.pinHash, p_kind: p.kind, p_client_id: p.id, p_client_at: p.at, p_offline: true, p_photo: p.photo || null, p_no_photo: p.noPhoto || null });
      if (r?.error === 'OFFLINE_TIME') refused++; else sent++;   // saved, a duplicate, or refused for good: never retried
    } catch (e) { if (e.net) rest.push(p); else sent++; }
  }
  K.offline = rest.length > 0; setQueue(rest);
  if (sent) toast(t('sentBack', { n: sent }));
  if (refused) setMsg('bad', t('offlineTime'), t('offlineTimeText'));
}

// ---------------- camera (same as /hr) ----------------
const CAM = { stream: null, err: '', starting: null };
async function startCam() {
  if (CAM.stream) return attachCam();
  if (CAM.starting) return CAM.starting;
  if (!navigator.mediaDevices?.getUserMedia) { CAM.err = 'camera not supported on this device'; return showCamState(); }
  CAM.starting = navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
    .then(st => { CAM.stream = st; CAM.err = ''; attachCam(); })
    .catch(e => { CAM.err = /NotAllowed|Permission/i.test(e?.name || '') ? 'camera permission blocked' : 'camera not available'; showCamState(); })
    .finally(() => { CAM.starting = null; });
  return CAM.starting;
}
function attachCam() { const v = $('camv'); if (v && CAM.stream && v.srcObject !== CAM.stream) { v.srcObject = CAM.stream; v.play().catch(() => {}); } showCamState(); }
function showCamState() { const n = $('camnote'); if (!n) return; n.textContent = CAM.stream ? t('camOn') : CAM.err ? t('camOff') : t('camWait'); n.className = 'camnote' + (CAM.err && !CAM.stream ? ' warn' : ''); }
function stopCam() { if (CAM.stream) { CAM.stream.getTracks().forEach(x => x.stop()); CAM.stream = null; } }
function snapPhoto() {
  const v = $('camv');
  if (!CAM.stream || !v || !v.videoWidth) return { noPhoto: CAM.err || 'camera not ready' };
  const c = document.createElement('canvas'), w = 320, h = Math.round(w * v.videoHeight / v.videoWidth);
  c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(v, 0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, h - 18, w, 18); g.fillStyle = '#fff'; g.font = '12px sans-serif';
  const n = phNow(); g.fillText(`${K.code} · ${n.iso} ${pad(n.h)}:${pad(n.m)}:${pad(n.s)}`, 6, h - 5);
  try { return { photo: c.toDataURL('image/jpeg', 0.6) }; } catch (e) { return { noPhoto: 'photo capture failed' }; }
}

// ---------------- kiosk screens (same layout as /hr) ----------------
function setMsg(kind, title, text) { const m = $('kmsg'); m.className = 'msg ' + (kind || ''); m.innerHTML = `<strong>${esc(title)}</strong>${esc(text || '')}`; }
function keypadHtml(goLabel) {
  return `<div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'GO'].map(k => k === 'GO' ? `<button class="key go" data-k="GO">${esc(goLabel)}</button>` : k === 'C' ? `<button class="key clear" data-k="C">${esc(t('clear'))}</button>` : `<button class="key" data-k="${k}">${k}</button>`).join('')}</div>`;
}
const todayList = list => (list || []).map(p => ({ type: TYPE[p.kind], mins: minsOf(p.at), at: p.at })).sort((a, b) => new Date(a.at) - new Date(b.at));
function stateText(list) {
  if (!list.length) return t('stNone');
  const last = list[list.length - 1], tm = fmt12(last.mins);
  return { IN: t('stWork', { t: tm }), BRK_IN: t('stWork', { t: tm }), LUNCH_IN: t('stWork', { t: tm }), BRK_OUT: t('stBreak', { t: tm }), LUNCH_OUT: t('stLunch', { t: tm }), OUT: t('stOut', { t: tm }) }[last.type];
}
const firstName = n => { n = String(n || ''); return (n.includes(',') ? n.split(',')[1] : n).trim().split(' ')[0] || n; };

function renderPad() {
  const p = $('padpane'); clearTimeout(K.timer); p.classList.remove('loading');
  $('devname').textContent = K.registered && K.device ? K.device : '';
  if (!K.registered) { p.innerHTML = `<div class="msg warn"><strong>${esc(t('devTitle'))}</strong>${esc(t('devText'))}</div>`; return; }
  if (K.step === 'code' || K.step === 'pin') {
    const isPin = K.step === 'pin', shown = isPin ? '•'.repeat(K.entry.length) : esc(K.entry);
    p.innerHTML = `<div class="steps"><span><b>${isPin ? '✓' : '1'}</b> ${esc(t('stepNum'))}</span><span>›</span><span><b>2</b> ${esc(t('stepPin'))}</span><span>›</span><span><b>3</b> ${esc(t('stepBtn'))}</span></div>
      <div class="entry num">${shown || '&nbsp;'}</div>${keypadHtml(isPin ? t('ok') : t('next'))}
      ${isPin ? `<button class="btn" id="kback">${esc(t('notMe', { name: '#' + K.code }))}</button>` : ''}`;
    p.querySelectorAll('.key').forEach(b => b.onclick = () => keyPress(b.dataset.k));
    if ($('kback')) $('kback').onclick = () => resetKiosk();
    if (isPin) K.timer = setTimeout(() => resetKiosk(), 30000);
  } else if (K.step === 'actions') {
    const i = K.info, list = i ? todayList(i.punches) : [];
    const acts = K.offline ? ALL : (i.actions || []).map(k => TYPE[k]).filter(Boolean);
    p.innerHTML = K.offline
      ? `<div class="who"><h2>${esc(K.code)}</h2></div><div class="msg warn" style="font-size:16px">${esc(t('offlinePick'))}</div>`
      : `<div class="who"><h2>${esc(t('hi', { name: firstName(i.name) }))}</h2><span class="muted">${esc(i.code)} · ${esc(i.position || '')}</span></div>
         <div class="muted">${esc(t('flexShift'))} · ${esc(stateText(list))}</div>`;
    p.innerHTML += `<div class="cam"><video id="camv" muted playsinline autoplay></video><div><b>${esc(t('camTitle'))}</b><div id="camnote" class="camnote"></div></div></div>`;
    startCam();
    // one big button for the punch that makes sense next; break and lunch smaller underneath
    // just timed out (last 6 hours): no big Time In, so a second tap doesn't start a new shift by mistake
    const lastP = (i?.punches || []).slice(-1)[0], justOut = lastP && lastP.kind === 'out' && Date.now() - new Date(lastP.at) < 6 * 36e5;
    const main = K.offline || justOut ? null : ['IN', 'BRK_IN', 'LUNCH_IN', 'OUT'].find(a => acts.includes(a));
    if (justOut) p.innerHTML += `<div class="msg ok">${esc(t('doneToday'))}</div>`;
    const ordered = main ? [main, ...acts.filter(a => a !== main)] : acts;
    const missed = (i?.missed || []).map(d => niceDate(d));
    if (missed.length) p.innerHTML += `<div class="msg bad missed">${esc(t(missed.length > 1 ? 'missedMany' : 'missed', { d: missed.join(', ') }))}</div>`;
    p.innerHTML += `<div class="actions">${ordered.length ? ordered.map(a => `<button class="act ${a === main ? 'main big' + (a === 'OUT' ? ' out' : '') : 'small'}" data-a="${a}">${esc(t(a))}</button>`).join('') : `<div class="msg ok" style="grid-column:1/-1">${esc(t('allDone'))}</div>`}</div>
      <div class="row" style="justify-content:space-between">${K.offline ? '<span></span>' : `<button class="btn" id="kreq">${esc(t('request'))}</button>`}<button class="btn" id="kdone">${esc(t('done'))}</button></div>`;
    p.querySelectorAll('.act').forEach(b => b.onclick = () => b.dataset.a === 'IN' && (i?.absent || []).length && !K.rtwDone ? (K.step = 'rtw', K.rtw = {}, renderPad()) : punch(b.dataset.a, b));
    if ($('kreq')) $('kreq').onclick = () => { K.step = 'request'; renderPad(); };
    $('kdone').onclick = () => resetKiosk();
    K.timer = setTimeout(() => resetKiosk(), 30000);
    attachCam();
  } else if (K.step === 'rtw') {
    // back after an absence: a short check-in before the time in
    const R = K.rtw, q = (k, opts) => `<div class="rtw-q">${opts.map(([v, l]) => `<button type="button" class="btn rtw-b${R[k] === v ? ' on' : ''}" data-rk="${k}" data-rv="${v}">${esc(t(l))}</button>`).join('')}</div>`;
    p.innerHTML = `<h2 style="font-size:28px">${esc(t('rtwTitle'))}</h2><p class="muted" style="margin:0">${esc(t('rtwText', { d: (K.info.absent || []).map(niceDate).join(', ') }))}</p>
      <div class="field"><label>${esc(t('rtwWhy'))}</label>${q('reason', [['sick', 'rtwSick'], ['family', 'rtwFamily'], ['leave', 'rtwLeave'], ['other', 'rtwOther']])}</div>
      <div class="field"><label>${esc(t('rtwMsg'))}</label>${q('messaged', [['1', 'yes'], ['0', 'no']])}</div>
      ${R.reason === 'sick' ? `<div class="field"><label>${esc(t('rtwHealth'))}</label>${q('healthy', [['1', 'yes'], ['0', 'no']])}</div>` : ''}
      <div class="field"><label for="rtw-note">${esc(t('rtwNote'))}</label><input id="rtw-note" maxlength="300" value="${esc(R.note || '')}"></div>
      <div class="err" id="rtw-err"></div>
      <div class="row"><button class="btn" id="rtw-cancel">${esc(t('cancel'))}</button><button class="btn primary" id="rtw-go">${esc(t('rtwGo'))}</button></div>`;
    p.querySelectorAll('[data-rk]').forEach(b => b.onclick = () => { R.note = $('rtw-note').value; R[b.dataset.rk] = b.dataset.rv; renderPad(); });
    $('rtw-cancel').onclick = () => { K.step = 'actions'; renderPad(); };
    $('rtw-go').onclick = async e => {
      R.note = $('rtw-note').value;
      if (!R.reason || !R.messaged || (R.reason === 'sick' && !R.healthy)) { $('rtw-err').textContent = t('rtwPick'); return; }
      e.target.disabled = true;
      try {
        const r = await rpc('kiosk_rtw', { p_code: K.code, p_pin_hash: K.hash, p_reason: R.reason, p_messaged: R.messaged === '1', p_healthy: R.reason === 'sick' ? R.healthy === '1' : null, p_note: R.note || null });
        if (r?.error) { e.target.disabled = false; return showKioskError(r); }
      } catch (err) { if (!err.net) { e.target.disabled = false; return showKioskError(err); } }   // offline: the time in still counts
      K.rtwDone = true; K.step = 'actions'; renderPad();
      await punch('IN', null);
      if (R.reason === 'sick' && R.healthy === '0') setTimeout(() => setMsg('bad', t('rtwTitle'), t('rtwNotWell')), 50);
    };
    K.timer = setTimeout(() => resetKiosk(), 120000);
  } else if (K.step === 'request') {
    const n = phNow(), dates = []; for (let k = 6; k >= 0; k--) dates.push(new Date(Date.now() - k * 864e5).toLocaleDateString('en-CA', { timeZone: TZ }));
    p.innerHTML = `<h2 style="font-size:28px">${esc(t('rqTitle'))}</h2><p class="muted" style="margin:0">${esc(t('rqText'))}</p>
      <div class="grid2">
        <div class="field"><label for="rq-date">${esc(t('rqDate'))}</label><select id="rq-date">${dates.map(d => `<option value="${d}" ${d === n.iso ? 'selected' : ''}>${esc(niceDate(d))}</option>`).join('')}</select></div>
        <div class="field"><label for="rq-type">${esc(t('rqType'))}</label><select id="rq-type">${ALL.map(x => `<option value="${x}">${esc(t(x))}</option>`).join('')}</select></div>
        <div class="field"><label for="rq-time">${esc(t('rqTime'))}</label><input id="rq-time" type="time" value="${pad(n.h)}:${pad(n.m)}"></div>
        <div class="field"><label for="rq-wit">${esc(t('rqWit'))}</label><input id="rq-wit" placeholder="${esc(t('rqWitPh'))}"></div>
      </div>
      <div class="field"><label for="rq-why">${esc(t('rqWhy'))}</label><textarea id="rq-why" rows="2" placeholder="${esc(t('rqWhyPh'))}"></textarea></div>
      <div class="err" id="rq-err"></div>
      <div class="row"><button class="btn" id="rq-cancel">${esc(t('cancel'))}</button><button class="btn primary" id="rq-send">${esc(t('send'))}</button></div>`;
    $('rq-cancel').onclick = () => { K.step = 'actions'; renderPad(); };
    $('rq-send').onclick = async e => {
      const why = $('rq-why').value.trim();
      if (why.length < 10 || !$('rq-time').value) { $('rq-err').textContent = t('rqErr'); return; }
      e.target.disabled = true;
      try {
        const r = await rpc('kiosk_request', { p_code: K.code, p_pin_hash: K.hash, p_date: $('rq-date').value, p_kind: KIND[$('rq-type').value], p_time: $('rq-time').value, p_reason: why, p_witness: $('rq-wit').value || null });
        if (r?.error) { e.target.disabled = false; return showKioskError(r); }
        setMsg('ok', t('sentTitle'), t('sentText', { id: r.id })); resetKiosk(true);
      } catch (err) { e.target.disabled = false; showKioskError(err); }
    };
  }
}

function showKioskError(e) {
  const code = e?.error;
  if (e?.device) { K.registered = false; renderPad(); return; }
  if (code === 'WRONG_PIN') { setMsg('bad', t('wrongPin'), t('wrongPinText', { n: e.left })); K.entry = ''; K.step = 'pin'; renderPad(); return; }
  if (code === 'LOCKED') { setMsg('bad', t('locked'), t('lockedText')); return resetKiosk(true); }
  if (code === 'NOT_FOUND') { setMsg('bad', t('notFound'), t('notFoundText')); return resetKiosk(true); }
  if (code === 'NO_PIN') { setMsg('bad', t('noPin'), t('noPinText')); return resetKiosk(true); }
  if (code === 'NOT_ALLOWED') { setMsg('bad', t('notAllowed'), ''); return resetKiosk(true); }
  if (code === 'REASON') { if ($('rq-err')) $('rq-err').textContent = t('rqErr'); return; }
  if (e?.net) { setMsg('bad', t('netErr'), t('netErrText')); return; }
  setMsg('bad', 'Error', e?.message || code || ''); resetKiosk(true);
}

async function keyPress(k) {
  if (k === 'C') { K.entry = ''; return renderPad(); }
  if (k !== 'GO') { if (K.entry.length < (K.step === 'pin' ? 4 : 6)) K.entry += k; return renderPad(); }
  if (K.step === 'code') {
    if (!K.entry) return;
    K.code = K.entry; K.entry = ''; K.step = 'pin'; setMsg('', t('typePin'), t('typePinText')); return renderPad();
  }
  if (K.entry.length !== 4) return;
  K.hash = await pinHash(K.code, K.entry); K.entry = '';
  $('padpane').classList.add('loading');
  try {
    const r = await rpc('kiosk_auth', { p_code: K.code, p_pin_hash: K.hash });
    if (r?.error) return showKioskError(r);
    K.info = r; K.offline = false; K.step = 'actions'; setMsg('', t('choose'), t('chooseText')); renderPad();
  } catch (e) {
    if (e.net) { K.offline = true; K.info = null; K.step = 'actions'; setMsg('warn', t('netErr'), t('offlinePick')); updateNet(); renderPad(); }
    else showKioskError(e);
  }
}

// The same messages /hr gave after a punch, worked out from today's punches (flexible 9-hour shift)
function feedback(type, r) {
  const list = todayList(r.punches), now = minsOf(r.at), name = firstName(r.name);
  const lastOf = k => [...list].reverse().find(p => p.type === k && new Date(p.at) <= new Date(r.at) && p.at !== r.at);
  if (type === 'IN') {
    if (r.late_min > 0) return r.in_grace ? { kind: 'warn', text: name + ': ' + t('grace', { n: r.late_min, g: r.grace_min }) }
                                          : { kind: 'bad', text: name + ': ' + t('lateIn', { n: r.late_min, s: r.start }) };
    return { kind: 'ok', text: name + ': ' + t('flexStart', { t: fmt12(now + SHIFT_MIN) }) };
  }
  if (type === 'BRK_IN' || type === 'LUNCH_IN') {
    const what = type === 'BRK_IN' ? 'break' : 'lunch', start = lastOf(type === 'BRK_IN' ? 'BRK_OUT' : 'LUNCH_OUT');
    if (!start) return { kind: '', text: name + ': ' + t('recorded') };
    const d = Math.max(0, now - start.mins), lim = what === 'break' ? BREAK_MIN : LUNCH_MIN;
    return d > lim ? { kind: 'warn', text: name + ': ' + t('over', { what: t(what), d, x: d - lim }) }
                   : { kind: 'ok', text: name + ': ' + t('backOk', { What: t(what === 'lunch' ? 'Lunch' : 'Break'), d }) };
  }
  if (type === 'OUT') {
    const tin = list.find(p => p.type === 'IN');
    if (tin) { const worked = now - tin.mins; if (worked < SHIFT_MIN) return { kind: 'warn', text: name + ': ' + t('early', { n: SHIFT_MIN - worked }) }; }
    return { kind: 'ok', text: name + ': ' + t('shiftDone') + ' ' + t('otNote') };
  }
  return { kind: '', text: name + ': ' + t('recorded') };
}

async function punch(type, btn, snap) {
  document.querySelectorAll('.act').forEach(b => b.disabled = true);
  snap = snap || snapPhoto();
  const id = uuid(), at = new Date().toISOString();
  if (K.offline) {
    const q = queue(), item = { id, code: K.code, pinHash: K.hash, kind: KIND[type], at, photo: snap.photo, noPhoto: snap.noPhoto };
    if (JSON.stringify(q).length > 3000000) { delete item.photo; item.noPhoto = 'tablet storage full while offline'; }
    q.push(item); setQueue(q);
    setMsg('warn', `${t(type)} · ${fmt12(phNow().mins)}`, `${K.code}: ${t('savedOffline')}`); return resetKiosk(true);
  }
  try {
    const r = await rpc('kiosk_punch', { p_code: K.code, p_pin_hash: K.hash, p_kind: KIND[type], p_client_id: id, p_client_at: at, p_offline: false, p_photo: snap.photo || null, p_no_photo: snap.noPhoto || null });
    if (r?.error) return showKioskError(r);
    const fb = feedback(type, r);
    setMsg(fb.kind, `${t(type)} · ${fmt12(minsOf(r.at))}`, fb.text);
    resetKiosk(true);
  } catch (e) {
    if (e.net) { K.offline = true; updateNet(); return punch(type, btn, snap); }
    showKioskError(e);
  }
}

function resetKiosk(keepMsg) {
  K.rtwDone = false; K.rtw = null;
  stopCam(); clearTimeout(K.timer);
  Object.assign(K, { step: 'code', entry: '', code: '', hash: '', info: null, keepMsg: !!keepMsg });
  if (!keepMsg) setMsg('', t('greet'), t('startText'));
  else setTimeout(() => { if (K.step === 'code' && !K.entry) { K.keepMsg = false; setMsg('', t('greet'), t('startText')); } }, 10000);
  renderPad();
}

// ---------------- staff guide (the /hr guide; the HR daily/cut-off lists come back with the HR desk) ----------------
function renderGuide() {
  const g = GUIDE[LANG];
  $('guide').innerHTML = `
    <div class="card"><h2 style="font-size:34px">${esc(g.title)}</h2><p class="muted" style="margin:4px 0 0">${esc(g.sub)}</p>
      <div class="stepsbig">${g.steps.map((s, i) => `<div><b>${i + 1}</b><strong>${esc(s[0])}</strong><br>${esc(s[1])}</div>`).join('')}</div></div>
    <div class="card"><h2 style="font-size:28px">${esc(g.rulesTitle)}</h2><ul class="rules">${g.rules.map(r => `<li><b>${esc(r[0])}</b> ${esc(r[1])}</li>`).join('')}</ul></div>
    <div class="card"><h2 style="font-size:26px">${esc(g.rollTitle)}</h2>
      <div style="overflow-x:auto"><table class="list"><tr>${g.rollHead.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${g.roll.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>
      <p class="muted" style="margin:10px 0 0"><b>${esc(g.talkTitle)}</b> ${esc(g.talk)}</p></div>`;
}

// ---------------- Owner / HR tab (signs out when you leave it) ----------------
let OWNER = false;
function hrLogin(err) {
  $('hrbox').className = 'card login';
  $('hrbox').innerHTML = `<h2 style="font-size:30px">Owner / HR sign-in</h2>
    <p class="muted" style="margin:0">Use your staff-app account. ${KEEP ? 'You stay signed in on this device, the same as the staff app.' : 'This is a time clock, so you are signed out again when you leave this tab.'}</p>
    <div class="field"><label for="hruser">Username or email</label><input id="hruser" autocomplete="username"></div>
    <div class="field"><label for="hrpw">Password</label><input id="hrpw" type="password" autocomplete="current-password"></div>
    <div class="err" id="hrerr">${esc(err || '')}</div>
    <button class="btn primary" id="hrgo">Sign in</button>`;
  $('hrgo').onclick = async () => {
    const u = $('hruser').value.trim(), pw = $('hrpw').value;
    const email = u.includes('@') ? u : `${u.toLowerCase()}@staff.romualdos.ph`;
    $('hrgo').disabled = true;
    try { const c = await supa(); const { error } = await c.auth.signInWithPassword({ email, password: pw }); if (error) throw error; OWNER = true; await hrHome(); }
    catch (e) { hrLogin(/Invalid login/i.test(e.message) ? 'Wrong username or password.' : e.message); }
  };
}
async function hrSignOut(force) { if (OWNER && (force || !KEEP)) { OWNER = false; try { await (await supa()).auth.signOut(); } catch (e) {} } }
async function hrHome(note) {
  const c = await supa(), box = $('hrbox');
  const isOwner = await rpc('is_admin').catch(() => false);
  const [devs, staff, st] = await Promise.all([
    isOwner ? c.from('kiosk_devices').select('id,name,registered_at,last_seen,revoked_at').order('registered_at').then(r => r.data || []) : [],
    // lock-out details are extra: if this database doesn't let HR read them, still show the staff list
    c.from('employees').select('code,full_name,pin_set_at,active,locked_until,pin_fails').not('code', 'is', null).order('code')
      .then(r => r.error ? c.from('employees').select('code,full_name,pin_set_at,active').not('code', 'is', null).order('code') : r).then(r => r.data || []),
    rpc('kiosk_status').catch(() => ({}))]);
  if (!isOwner && !staff.length) { if (KEEP) OWNER = false; else await hrSignOut(); return hrLogin('Only the owner or HR (Finance) can open this.'); }
  const noPin = staff.filter(s => s.active && !s.pin_set_at), isLocked = s => s.locked_until && new Date(s.locked_until) > new Date(), locked = staff.filter(s => s.active && isLocked(s));
  box.className = 'adminbox';
  box.innerHTML = `${note ? `<div class="msg ok" style="font-size:16px">${esc(note)}</div>` : ''}
    <div class="admingrid">
    ${isOwner ? `<div class="card adminbox"><h2 style="font-size:24px">This device</h2>
      ${st.registered ? `<p style="margin:0">Registered as <b>${esc(st.name)}</b>. Staff can clock in here.</p><div class="row" style="justify-content:flex-start"><button class="btn danger" id="d-unreg">Stop using this device as a clock</button></div>`
        : `<p class="muted" style="margin:0">Not a time clock. Register it only if it is a company device that stays at the restaurant, never a staff phone.</p>
           <div class="field"><label for="d-name">Device name</label><input id="d-name" value="Reception tablet"></div>
           <div class="row" style="justify-content:flex-start"><button class="btn primary" id="d-reg">Register this device as the time clock</button></div>`}
      <h3 style="font-size:20px;margin-top:6px">All time-clock devices</h3>
      <table class="list"><tr><th>Name</th><th>Last used</th><th></th></tr>${devs.filter(d => !d.revoked_at).map(d => `<tr><td>${esc(d.name)}</td><td class="muted">${d.last_seen ? esc(new Date(d.last_seen).toLocaleString('en-PH', { timeZone: TZ })) : '—'}</td><td><button class="btn" data-rev="${d.id}">Remove</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">None yet.</td></tr>'}</table></div>` : ''}
    <div class="card adminbox"><h2 style="font-size:24px">Set a staff PIN</h2>
      <div class="field"><label for="p-code">Staff</label><select id="p-code">${staff.filter(s => s.active).map(s => `<option value="${esc(s.code)}">${esc(s.code)} · ${esc(s.full_name)}${!s.pin_set_at ? ' (no PIN yet)' : isLocked(s) ? ' (LOCKED)' : s.pin_fails ? ` (${s.pin_fails} wrong tries)` : ''}</option>`).join('')}</select></div>
      ${locked.length ? `<div class="msg warn" style="font-size:15px"><strong>Locked out now</strong>${esc(locked.map(x => x.code + ' ' + x.full_name).join(', '))}. Pick the name and press Unlock, or set a new PIN.</div>` : ''}
      <div class="field"><label for="p-pin">New 4-digit PIN</label><input id="p-pin" inputmode="numeric" maxlength="4" autocomplete="off"></div>
      <div class="err" id="p-err"></div>
      <div class="row" style="justify-content:space-between"><span class="muted" style="font-size:14px">${noPin.length} staff still without a PIN</span><span><button class="btn" id="p-unlock">Unlock</button> <button class="btn primary" id="p-go">Save PIN</button></span></div>
      <p class="muted" style="margin:0;font-size:14px">Give the PIN privately. It is stored scrambled; nobody can read it back.</p></div>
    </div>
    <div class="card" style="margin-top:14px"><h2 style="font-size:22px">Out-of-town catering</h2><p class="muted" style="margin:0 0 10px">There is no time clock at out-of-town events. Flag those days for the staff who went: the day is paid double, and overtime is paid on the base rate.</p><a class="btn" href="../#/hr/oot">Flag out-of-town days in Payroll</a></div>
    <div class="row" style="justify-content:flex-start">${KEEP ? '<button class="btn" id="hrback">Back to the clock</button> <button class="btn" id="hrout">Sign out</button>' : '<button class="btn" id="hrout">Sign out and back to the clock</button>'}</div>`;
  if ($('d-reg')) $('d-reg').onclick = async () => {
    try { const tok = await rpc('kiosk_register_device', { p_name: $('d-name').value }); store.set(DEV_KEY, tok);
      try { localStorage.removeItem('rom-staff-auth'); } catch (e) {}   // a time clock must not stay signed in as the owner
      await boot(); await hrHome('Registered. This device is now a time clock.'); }
    catch (e) { toast(e.message); }
  };
  if ($('d-unreg')) $('d-unreg').onclick = async () => {
    if (!confirm('Stop using this device as a time clock?')) return;
    const mine = devs.filter(d => d.name === st.name && !d.revoked_at);
    try { if (mine.length === 1) await rpc('kiosk_revoke_device', { p_id: mine[0].id }); } catch (e) {}
    store.set(DEV_KEY, null); await boot(); await hrHome('This device is no longer a time clock.');
  };
  box.querySelectorAll('[data-rev]').forEach(b => b.onclick = async () => {
    if (!confirm('Remove this device? Staff can no longer clock in on it.')) return;
    try { await rpc('kiosk_revoke_device', { p_id: b.dataset.rev }); await boot(); await hrHome('Device removed.'); } catch (e) { toast(e.message); }
  });
  $('p-go').onclick = async () => {
    $('p-err').textContent = '';
    try { await rpc('hr_set_pin', { p_code: $('p-code').value, p_pin: $('p-pin').value }); await hrHome('PIN saved for ' + $('p-code').value + '.'); }
    catch (e) { $('p-err').textContent = e.message; }
  };
  $('p-unlock').onclick = async () => {
    $('p-err').textContent = '';
    try { await rpc('hr_unlock_pin', { p_code: $('p-code').value }); await hrHome('Unlocked ' + $('p-code').value + '. They can use their PIN again.'); }
    catch (e) { $('p-err').textContent = e.message; }
  };
  $('hrout').onclick = async () => { await hrSignOut(true); location.hash = '#kiosk'; };
  if ($('hrback')) $('hrback').onclick = () => { location.hash = '#kiosk'; };
}

// ---------------- tabs, language, start ----------------
let VIEW = 'kiosk';
async function route(v) {
  if (!['kiosk', 'hr', 'guide'].includes(v)) v = 'kiosk';
  if (VIEW === 'hr' && v !== 'hr') await hrSignOut();
  VIEW = v;
  document.querySelectorAll('section.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
  document.querySelectorAll('nav.tabs a[data-view]').forEach(a => a.setAttribute('aria-current', a.dataset.view === v ? 'page' : 'false'));
  window.scrollTo(0, 0);
  if (v === 'hr') {
    if (!OWNER && KEEP) { const { data } = await (await supa()).auth.getSession().catch(() => ({ data: {} })); if (data?.session) OWNER = true; }
    if (OWNER) hrHome(); else hrLogin();
  }
  if (v === 'kiosk') resetKiosk();
  toAppLink();
}
document.querySelectorAll('nav.tabs a[data-view]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); location.hash = '#' + a.dataset.view; }));
// Back to the staff app: always on the Owner / HR tab and on devices that aren't a registered clock; hidden on the clock screen of the reception tablet so staff stay on it
function toAppLink() { const l = $('toApp'); if (l) l.hidden = VIEW === 'kiosk' && K.registered; }
window.addEventListener('hashchange', () => route(location.hash.slice(1)));
function applyLang() {
  document.documentElement.lang = LANG === 'tl' ? 'fil' : 'en';
  document.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lang === LANG ? 'true' : 'false'));
  document.querySelectorAll('[data-i18n]').forEach(el => el.textContent = t(el.dataset.i18n));
  renderGuide(); tick(); updateNet();
  if (K.step === 'code' && !K.keepMsg) setMsg('', t('greet'), t('startText'));
  renderPad();
}
document.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { LANG = b.dataset.lang; store.set(LANG_KEY, LANG); applyLang(); });
$('versenext').onclick = newVerse;

async function boot() {
  try { const s = await rpc('kiosk_status'); K.registered = !!s.registered; K.device = s.name || ''; toAppLink(); }
  catch (e) { K.registered = !!store.get(DEV_KEY); if (e.net) K.offline = true; }   // offline at start: trust the saved key; punches queue
  renderPad(); updateNet();
}
async function wake() { try { await navigator.wakeLock?.request('screen'); } catch (e) {} }   // keep the screen on (where supported)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wake(); boot(); flushQueue(); } });
window.addEventListener('online', () => { K.offline = false; updateNet(); flushQueue(); });
window.addEventListener('offline', () => { K.offline = true; updateNet(); });
setInterval(flushQueue, 30000);
setInterval(tick, 1000);
setInterval(newVerse, 4 * 60 * 1000);

newVerse(); setMsg('', t('greet'), t('startText')); applyLang(); wake();
route(location.hash.slice(1) || 'kiosk');
boot().then(flushQueue);
