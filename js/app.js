// Home Organizer — single-page app (no build step).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_KEY, PUBLIC_URL } from './config.js';

const VERSION = '2.31.0';
const recoveryLink = /type=recovery/.test(location.hash);
const configured = /^https:\/\//.test(SUPABASE_URL) && SUPABASE_KEY && !SUPABASE_KEY.startsWith('PASTE');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
}) : null;

// ---------- state ----------
const S = {
  email: '', me: null,
  members: [], categories: [], locations: [], boxes: [], items: [], photos: [], tools: [], tool_loans: [], tool_photos: [], toolsErr: '', shop_items: [], shop_photos: [], shopErr: '', offline: false, devices: [], bridge: null, areaLinks: [], scenes: [], prefsRaw: {},
  loadedAt: 0, q: '', cat: '', sub: '', cleanup: null, urls: new Map(),
};
const ix = { catKids: new Map(), cat: new Map(), loc: new Map(), box: new Map(), boxByCode: new Map(), locByCode: new Map(),
  itemsByBox: new Map(), photosByBox: new Map(), photosByLoc: new Map(), kids: new Map(), tool: new Map(), toolByCode: new Map(), loansByTool: new Map(), photosByTool: new Map(), shop: new Map(), shopByCode: new Map(), photosByShop: new Map() };

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const cleanCode = s => String(s ?? '').toUpperCase().trim().replace(/\s+/g, '-').replace(/[^A-Z0-9-]/g, '');
const base = () => (PUBLIC_URL || location.origin).replace(/\/$/, '');
const boxLink = code => `${base()}/b/${code}`;
const locLink = code => `${base()}/loc/${code}`;
const plural = (n, w) => `${n} ${n === 1 ? w : /(x|s|ch|sh)$/.test(w) ? w + 'es' : w + 's'}`;
const fmtDate = d => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}
async function run(p) {
  const { data, error } = await p;
  if (error) { toast(error.message || 'Something went wrong', 4000); throw error; }
  return data;
}
async function fetchAll(table, order = 'created_at') {
  const out = []; const page = 1000;
  for (let from = 0; ; from += page) {
    const rows = await run(sb.from(table).select('*').order(order).range(from, from + page - 1));
    out.push(...rows);
    if (rows.length < page) break;
  }
  return out;
}
function reindex() {
  for (const m of Object.values(ix)) m.clear();
  S.categories.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  S.categories.forEach(c => ix.cat.set(c.id, c));
  S.categories.forEach(c => { const k = c.parent_id || ''; if (!ix.catKids.has(k)) ix.catKids.set(k, []); ix.catKids.get(k).push(c); });
  S.locations.forEach(l => { ix.loc.set(l.id, l); ix.locByCode.set(l.code, l); });
  S.locations.forEach(l => { const k = l.parent_id || ''; if (!ix.kids.has(k)) ix.kids.set(k, []); ix.kids.get(k).push(l); });
  for (const arr of ix.kids.values()) arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  S.boxes = (S.allBoxes || []).filter(b => !b.destroyed_at);
  (S.allBoxes || []).forEach(b => { ix.box.set(b.id, b); ix.boxByCode.set(b.code, b); });
  S.items.forEach(i => { if (!ix.itemsByBox.has(i.box_id)) ix.itemsByBox.set(i.box_id, []); ix.itemsByBox.get(i.box_id).push(i); });
  S.tools.forEach(t => { ix.tool.set(t.id, t); ix.toolByCode.set(t.code, t); });
  S.tool_loans.forEach(l => { if (!ix.loansByTool.has(l.tool_id)) ix.loansByTool.set(l.tool_id, []); ix.loansByTool.get(l.tool_id).push(l); });
  S.tool_photos.forEach(p => { if (!ix.photosByTool.has(p.tool_id)) ix.photosByTool.set(p.tool_id, []); ix.photosByTool.get(p.tool_id).push(p); });
  S.shop_items.forEach(x => { ix.shop.set(x.id, x); ix.shopByCode.set(x.code, x); });
  S.shop_photos.forEach(p => { if (!ix.photosByShop.has(p.shop_item_id)) ix.photosByShop.set(p.shop_item_id, []); ix.photosByShop.get(p.shop_item_id).push(p); });
  for (const arr of ix.photosByShop.values()) arr.sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
  for (const arr of ix.photosByTool.values()) arr.sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
  for (const arr of ix.loansByTool.values()) arr.sort((a, b) => b.lent_on.localeCompare(a.lent_on) || b.created_at.localeCompare(a.created_at));
  S.photos.forEach(p => {
    const m = p.box_id ? ix.photosByBox : ix.photosByLoc; const k = p.box_id || p.location_id;
    if (!m.has(k)) m.set(k, []); m.get(k).push(p);
  });
}
async function loadAll() {
  const [members, categories, locations, boxes, items, photos] = await Promise.all([
    fetchAll('members'), fetchAll('categories'), fetchAll('locations'),
    fetchAll('boxes'), fetchAll('items'), fetchAll('photos'),
  ]);
  Object.assign(S, { members, categories, locations, allBoxes: boxes, items, photos, loadedAt: Date.now() });
  try { await Promise.all([loadDevices(), loadPrefs(), loadTools(), loadShop()]); } catch {}
  S.me = members.find(m => m.email === S.email) || null;
  S.offline = false;
  reindex();
  if (S.me) { keepShop(); flushShop(); }
}
function putLocal(table, row) {
  if (table === 'boxes') table = 'allBoxes';
  const arr = S[table]; const i = arr.findIndex(r => r.id === row.id);
  if (i >= 0) arr[i] = row; else arr.push(row);
  reindex();
}
function dropLocal(table, id) { if (table === 'boxes') table = 'allBoxes'; S[table] = S[table].filter(r => r.id !== id); reindex(); }

function locTrail(id) {
  const out = []; const seen = new Set(); let cur = ix.loc.get(id);
  while (cur && !seen.has(cur.id)) { out.unshift(cur); seen.add(cur.id); cur = ix.loc.get(cur.parent_id); }
  return out;
}
const locText = id => locTrail(id).map(l => l.name).join(' › ');
function descendants(id) {
  const out = new Set([id]); const stack = [id];
  while (stack.length) for (const k of ix.kids.get(stack.pop()) || []) if (!out.has(k.id)) { out.add(k.id); stack.push(k.id); }
  return out;
}
const boxesIn = ids => S.boxes.filter(b => ids.has(b.location_id));
const KIND_LABEL = { building: 'Building', room: 'Room', shelf: 'Shelf' };
const levelsOf = l => (l && l.kind === 'shelf' ? Math.max(1, l.levels || 1) : 1);
function levelLabel(n, total) { return `Level ${n}${total > 1 && n === total ? ' (top)' : total > 1 && n === 1 ? ' (bottom)' : ''}`; }
function whereText(b) {
  if (!b.location_id) return '';
  const l = ix.loc.get(b.location_id); const t = locText(b.location_id);
  return levelsOf(l) > 1 && b.level ? `${t} · Level ${b.level}` : t;
}
const buildings = () => (ix.kids.get('') || []).filter(l => l.kind === 'building');
const firstPhoto = b => (ix.photosByBox.get(b.id) || [])[0];

// signed photo URLs, fetched in batches for whatever is on screen
async function hydrate(root = document) {
  const imgs = $$('img[data-path]', root).filter(i => !i.src);
  if (S.offline) return hydrateOffline(imgs);
  const bucketOf = i => i.dataset.bucket || 'photos';
  const key = (b, p) => `${b}|${p}`;
  const byBucket = new Map();
  for (const i of imgs) {
    const b = bucketOf(i), c = S.urls.get(key(b, i.dataset.path));
    if (c && c.exp > Date.now()) continue;
    if (!byBucket.has(b)) byBucket.set(b, new Set());
    byBucket.get(b).add(i.dataset.path);
  }
  for (const [b, set] of byBucket) {
    const need = [...set];
    for (let i = 0; i < need.length; i += 100) {
      const { data } = await sb.storage.from(b).createSignedUrls(need.slice(i, i + 100), 6 * 3600);
      (data || []).forEach(d => d.signedUrl && S.urls.set(key(b, d.path), { url: d.signedUrl, exp: Date.now() + 5.5 * 3600e3 }));
    }
  }
  imgs.forEach(i => {
    const c = S.urls.get(key(bucketOf(i), i.dataset.path));
    if (c) i.src = c.url + (i.dataset.ver ? `&v=${encodeURIComponent(i.dataset.ver)}` : '');
  });
}

// ---------- navigation ----------
let navIdx = history.state?.idx || 0;
function go(path, replace = false) {
  if (replace) history.replaceState({ idx: navIdx }, '', path);
  else history.pushState({ idx: ++navIdx }, '', path);
  render();
}
function back(fallback = '/') { if (navIdx > 0) history.back(); else go(fallback, true); }
window.addEventListener('popstate', e => { navIdx = e.state?.idx || 0; render(); });
document.addEventListener('click', e => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || a.target || e.metaKey || e.ctrlKey || a.hasAttribute('download')) return;
  e.preventDefault(); go(a.getAttribute('href'));
});

const ICON = {
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
  places: '<svg viewBox="0 0 24 24"><path d="M4 3v18M20 3v18M4 8h16M4 14h16M4 20h16"/></svg>',
  scan: '<svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9h2v2H8zM14 9h2v2h-2zM8 14h2v2H8zM14 14h2v2h-2z"/></svg>',
  add: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18M12 13v5M9.5 15.5h5M7 7l2-3h6l2 3"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/></svg>',
  lights: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg>',
  cams: '<svg viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  org: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18M10 15h4M7 7l2-3h6l2 3"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
};
function tabs(active) {
  const t = [['/', 'Home', 'home'], ['/lights', 'Lights', 'lights'], ...(canCams() ? [['/cameras', 'Cameras', 'cams']] : []), ['/organizer', 'Organizer', 'org'], ['/more', 'More', 'more']];
  const nav = $('#tabs'); nav.hidden = false;
  nav.innerHTML = `<div class="in">${t.map(([href, label, ic]) =>
    `<a href="${href}" class="t-${ic}" ${active === ic ? 'aria-current="page"' : ''}>${ICON[ic]}${label}</a>`).join('')}</div>`;
}
function header(title, { backBtn = false, right = '' } = {}) {
  $('#top').innerHTML = `${backBtn ? '<button class="back" aria-label="Back">‹</button>' : ''}<h1>${esc(title)}</h1>${right}`;
  const b = $('#top .back'); if (b) b.onclick = () => back();
}
const view = () => $('#view');

const routes = [
  [/^\/$/, viewHomeDash], [/^\/organizer$/, viewOrganizer], [/^\/lights$/, viewLights], [/^\/cameras$/, viewCameras],
  [/^\/edit-home$/, viewEditHome], [/^\/weather$/, viewWeather], [/^\/scene\/([^/]+)$/, viewSceneEditor], [/^\/home$/, () => go('/', true)],
  [/^\/b\/([^/]+)$/, viewBox], [/^\/destroyed$/, viewDestroyed], [/^\/shopping$/, viewShopping], [/^\/s\/([^/]+)$/, viewShopItem], [/^\/tools$/, viewTools], [/^\/t\/([^/]+)$/, viewTool], [/^\/loc\/([^/]+)$/, viewLoc],
  [/^\/places$/, viewPlaces], [/^\/scan$/, viewScan], [/^\/new$/, viewNewBox], [/^\/new-place$/, viewNewLoc],
  [/^\/devices$/, viewDeviceAdmin],
  [/^\/automations$/, viewAutomations], [/^\/automation\/new$/, viewAutoIdeas], [/^\/automation\/([^/]+)\/edit$/, viewAutoEdit], [/^\/automation\/([^/]+)$/, viewAutomation],
  [/^\/routines$/, viewRoutines], [/^\/heat$/, viewHeat], [/^\/energy$/, viewEnergy], [/^\/watt$/, viewWattCheck], [/^\/sprinklers$/, viewSprinklers], [/^\/alerts$/, viewAlerts], [/^\/tesla$/, viewTesla], [/^\/activity$/, viewActivity], [/^\/routine\/([^/]+)\/edit$/, viewRoutineEdit], [/^\/routine\/([^/]+)$/, viewRoutine],
  [/^\/tour$/, viewTour], [/^\/emergency$/, viewEmergency], [/^\/tour-setup$/, viewTourSetup], [/^\/tour\/([^/]+)$/, viewTourScene],
  [/^\/more$/, viewMore], [/^\/labels$/, viewLabels], [/^\/categories$/, viewCats], [/^\/family$/, viewFamily],
];
function render() {
  if (S.cleanup) { try { S.cleanup(); } catch {} S.cleanup = null; }
  closeSheet();
  if (!S.me) return;
  if (S.offline) return viewShopping();
  const path = decodeURIComponent(location.pathname).replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(location.search);
  for (const [re, fn] of routes) { const m = path.match(re); if (m) { window.scrollTo(0, 0); return fn(...m.slice(1), params); } }
  go('/', true);
}

// ---------- sheets ----------
function sheet(html) {
  closeSheet();
  const o = document.createElement('div'); o.className = 'overlay'; o.id = 'sheet';
  o.innerHTML = `<div class="sheet" role="dialog">${html}</div>`;
  o.addEventListener('click', e => { if (e.target === o) closeSheet(); });
  document.body.appendChild(o);
  return o.firstElementChild;
}
function closeSheet() { stopLive(); $('#sheet')?.remove(); $('#viewer')?.remove(); }

// ---------- shared bits ----------
const topCats = () => ix.catKids.get('') || [];
const subCats = c => ix.catKids.get(c.id) || [];
const catPath = c => !c ? '' : c.parent_id && ix.cat.get(c.parent_id) ? `${ix.cat.get(c.parent_id).name} › ${c.name}` : c.name;
const inCat = (b, id) => { const c = ix.cat.get(b.category_id); return !!c && (c.id === id || c.parent_id === id); };
function catChip(c, pressed, attr = 'data-cat') { return `<button type="button" class="chip" ${attr}="${c.id}" aria-pressed="${pressed}"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`; }
// Every category a box can go in, grouped: main categories with subs get their own row
function catPickerHtml(selectedId) {
  const withSubs = topCats().filter(c => subCats(c).length), plain = topCats().filter(c => !subCats(c).length);
  return withSubs.map(m => `<div class="lab" style="margin-top:4px">${esc(m.name)}</div><div class="chips" style="flex-wrap:wrap">${subCats(m).map(c => catChip(c, c.id === selectedId)).join('')}</div>`).join('')
    + (plain.length ? `<div class="lab" style="margin-top:4px">${withSubs.length ? 'Other' : 'Category'}</div><div class="chips" style="flex-wrap:wrap">${plain.map(c => catChip(c, c.id === selectedId)).join('')}</div>` : '');
}
function catPill(c) { return c ? `<span class="pill"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</span>` : ''; }
function thumbHtml(p) { return p ? `<img class="thumb" data-path="${esc(p.thumb_path)}" alt="">` : '<div class="thumb">📦</div>'; }
function highlight(text, toks) {
  let h = esc(text);
  for (const t of toks) { if (!t) continue; h = h.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`); }
  return h;
}
// Category order for "by type": main categories in their order, each followed by its sub-categories
function catRank(b) {
  const c = ix.cat.get(b.category_id); if (!c) return 1e9;
  const tops = topCats(); const top = c.parent_id ? ix.cat.get(c.parent_id) : c;
  const ti = Math.max(0, tops.indexOf(top)); const si = c.parent_id ? subCats(top).indexOf(c) + 1 : 0;
  return ti * 1000 + si;
}
function boxRow(b, hits = [], toks = []) {
  const c = ix.cat.get(b.category_id); const n = (ix.itemsByBox.get(b.id) || []).length;
  return `<a class="boxrow" href="/b/${esc(b.code)}">${thumbHtml(firstPhoto(b))}
    <div style="min-width:0"><div class="row" style="gap:6px"><span class="code">${highlight(b.code, toks)}</span>${catPill(c)}</div>
    <div class="t">${highlight(b.title || 'Untitled box', toks)}</div>
    <div class="s">${b.location_id ? '📍 ' + esc(whereText(b)) : 'No location'} · ${plural(n, 'item')}</div>
    ${hits.length ? `<div class="hits">${hits.slice(0, 4).map(i => highlight(i.name, toks) + (i.qty > 1 ? ` ×${i.qty}` : '')).join(' · ')}${hits.length > 4 ? ` · +${hits.length - 4} more` : ''}</div>` : ''}
    </div></a>`;
}
function locOptions(selected = '', exclude = null, kinds = null) {
  const ex = exclude ? descendants(exclude) : new Set();
  const out = []; const walk = (pid, depth) => (ix.kids.get(pid) || []).forEach(l => {
    if (!ex.has(l.id) && (!kinds || kinds.includes(l.kind))) out.push(`<option value="${l.id}" ${l.id === selected ? 'selected' : ''}>${esc(locText(l.id))}${l.kind === 'shelf' && levelsOf(l) > 1 ? ` (${levelsOf(l)} levels)` : ''}</option>`);
    if (!ex.has(l.id)) walk(l.id, depth + 1);
  });
  walk('', 0); return out.join('');
}
function levelButtons(total, current) {
  const btns = []; for (let n = total; n >= 1; n--) btns.push(`<button type="button" class="chip lvlbtn" data-lvl="${n}" aria-pressed="${current === n}">${n}${n === total ? ' ▲' : n === 1 ? ' ▼' : ''}</button>`);
  return `<div class="lvlbtns">${btns.join('')}</div>`;
}
function askLevel(l, current = null) {
  return new Promise(resolve => {
    const total = levelsOf(l);
    if (total <= 1) return resolve(null);
    const s = sheet(`<h3>Which level of ${esc(l.name)}?</h3><p class="small muted" style="margin:0">Level 1 is the bottom, ${total} is the top.</p>${levelButtons(total, current)}<button class="btn" id="lvlCancel">Cancel</button>`);
    $$('[data-lvl]', s).forEach(b => b.onclick = () => { closeSheet(); resolve(+b.dataset.lvl); });
    $('#lvlCancel', s).onclick = () => { closeSheet(); resolve(undefined); };
  });
}
const linkFor = kind => ({ tool: toolLink, box: boxLink, loc: locLink, shop: shopLink })[kind];
function labelCard(kind, rec) {
  const link = linkFor(kind)(rec.code);
  return `<div class="card"><h2>QR label <span class="pill">${rec.labeled ? '✓ Printed' : 'Not printed yet'}</span></h2>
    <div class="linkbox">${esc(link)}</div>
    <div class="small muted">In P-touch Editor: Insert → QR Code, paste this link. Put <b>${esc(rec.code)}</b> in large text beside it.</div>
    <div class="row"><button class="btn sm" data-copy="${esc(link)}">Copy link</button>
    <button class="btn sm" id="toggleLabel">${rec.labeled ? 'Mark as not printed' : 'Mark as printed'}</button></div></div>`;
}
function wireCopy(root) {
  $$('[data-copy]', root).forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Link copied'); }
    catch { prompt('Copy this link:', b.dataset.copy); }
  });
}

// ---------- photos ----------
async function shrink(file, max, quality) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // see-through PNGs → white, not black
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
  } finally { URL.revokeObjectURL(url); }
}
const photoTable = p => p.shop_item_id ? 'shop_photos' : p.tool_id ? 'tool_photos' : 'photos';
async function uploadPhotos(files, owner) {
  const list = [...files]; let done = 0;
  for (const f of list) {
    toast(`Uploading photo ${done + 1} of ${list.length}…`, 60000);
    try {
      const [full, thumb] = await Promise.all([shrink(f, 1600, 0.82), shrink(f, 420, 0.72)]);
      const folder = owner.shop_item_id ? 'shopping' : owner.tool_id ? 'tools' : owner.box_id ? `boxes/${owner.box_id}` : `places/${owner.location_id}`;
      const id = crypto.randomUUID(); const path = `${folder}/${id}.jpg`; const thumb_path = `${folder}/${id}_t.jpg`;
      await run(sb.storage.from('photos').upload(path, full, { contentType: 'image/jpeg' }));
      await run(sb.storage.from('photos').upload(thumb_path, thumb, { contentType: 'image/jpeg' }));
      const table = photoTable(owner);
      const row = await run(sb.from(table).insert({ ...owner, path, thumb_path }).select().single());
      putLocal(table, row); done++;
    } catch (e) { console.error(e); toast(`Couldn't upload ${f.name || 'a photo'}`, 4000); }
  }
  if (done) toast(`${plural(done, 'photo')} added`);
}
function photoGrid(list, inputId) {
  return `<div class="photos">${list.map((p, i) => `<button data-photo="${i}"><img data-path="${esc(p.thumb_path)}" alt="Photo ${i + 1}"></button>`).join('')}
    <label class="add" style="aspect-ratio:1;border-radius:10px;cursor:pointer;text-align:center">＋ Add photo<input type="file" id="${inputId}" accept="image/*" multiple hidden></label></div>`;
}
function wirePhotos(root, list, owner, rerender) {
  $$('[data-photo]', root).forEach(b => b.onclick = () => openViewer(list, +b.dataset.photo, rerender));
  const inp = $('input[type=file]', root);
  inp.onchange = async () => { if (inp.files.length) { await uploadPhotos(inp.files, owner); rerender(); } };
}
async function openViewer(list, i, rerender, lookOnly = false) {
  const v = document.createElement('div'); v.className = 'viewer'; v.id = 'viewer';
  const show = async () => {
    const p = list[i];
    v.innerHTML = `<div class="bar"><button class="btn sm" data-x>Close</button><span style="color:#fff;align-self:center">${i + 1} / ${list.length}</span>${lookOnly ? '<span style="width:62px"></span>' : '<button class="btn sm" data-del>Delete</button>'}</div>
      <img data-path="${esc(p.path)}" alt=""><div class="bar b"><button class="btn" data-p ${i === 0 ? 'disabled' : ''}>‹ Prev</button>${!lookOnly && (p.tool_id || p.shop_item_id) && i > 0 ? '<button class="btn" data-main>Make main photo</button>' : ''}<button class="btn" data-n ${i === list.length - 1 ? 'disabled' : ''}>Next ›</button></div>`;
    $('[data-x]', v).onclick = () => v.remove();
    $('[data-p]', v).onclick = () => { i--; show(); };
    $('[data-n]', v).onclick = () => { i++; show(); };
    const mb = $('[data-main]', v); if (mb) mb.onclick = async () => {
      mb.disabled = true;
      try { putLocal(photoTable(p), await run(sb.from(photoTable(p)).update({ sort: list[0].sort - 1 }).eq('id', p.id).select().single())); } catch { mb.disabled = false; return; }
      v.remove(); toast('Main photo changed'); rerender();
    };
    if (!lookOnly) $('[data-del]', v).onclick = async () => {
      if (!confirm('Delete this photo?')) return;
      await sb.storage.from('photos').remove([p.path, p.thumb_path]);
      await run(sb.from(photoTable(p)).delete().eq('id', p.id));
      dropLocal(photoTable(p), p.id); v.remove(); toast('Photo deleted'); rerender();
    };
    await hydrate(v);
  };
  document.body.appendChild(v); show();
}

// ---------- HOME DEVICES (cameras, switches, sensors from Home Assistant) ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const canCams = () => !!(S.me?.is_admin || S.me?.see_cameras);
const canControl = () => !!(S.me?.is_admin || S.me?.can_control);
const canUnlock = () => !!(S.me?.is_admin || S.me?.can_unlock);
async function loadDevices() {
  const [d, st, al, sc, rt, ht] = await Promise.all([
    sb.from('ha_devices').select('*').order('name'),
    sb.from('ha_bridge_status').select('*').eq('id', 1).maybeSingle(),
    sb.from('ha_area_links').select('*'),
    sb.from('ha_scenes').select('*').order('sort'),
    sb.from('ha_routines').select('*').order('sort'),
    sb.from('ha_heat_controls').select('*').order('name'),
  ]);
  S.routines = rt.error ? [] : rt.data;
  S.heat = ht.error ? [] : ht.data;
  S.scenes = sc.error ? [] : sc.data;
  S.devices = d.error ? [] : d.data.map(applyThermoHold);
  S.bridge = st.error ? null : st.data;
  S.areaLinks = al.error ? [] : al.data;
  S.devicesAt = Date.now();
}
// the car (Teslemetry) has its own Tesla page, so it stays out of Doors, Lights, alerts and room lists
const CAR_PLATFORMS = ['teslemetry', 'tessie', 'tesla_fleet'];
const isCar = d => CAR_PLATFORMS.includes(d.platform);
const shownDevices = () => (S.devices || []).filter(d => d.enabled && !isCar(d));
const carDevices = () => (S.devices || []).filter(d => d.enabled && isCar(d));
const bridgeOnline = () => !!S.bridge?.last_seen && Date.now() - Date.parse(S.bridge.last_seen) < 3 * 60e3;
function relTime(t) {
  if (!t) return 'never';
  const s = (Date.now() - Date.parse(t)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  return fmtDate(t);
}
const devName = d => d.display_name || (d.platform === 'generac' ? String(d.entity_id).replace(/^.*?generac_\d+_?/i, '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) : '')
  || d.name.replace(/\s+live view$/i, '').trim() || d.entity_id;
// name without the device's own name in front ("Tallman WS Wind Speed" → "Wind Speed")
const shortName = d => { const n = devName(d), pre = (d.device_name || '').trim(); return !d.display_name && pre && n.toLowerCase().startsWith(pre.toLowerCase() + ' ') ? n.slice(pre.length + 1) : n; };
const DEV_ICON = { camera: '📷', switch: '🔌', light: '💡', lock: '🔒', cover: '🚪', sensor: '🌡️', binary_sensor: '◉', climate: '🌡️' };
function genBinaryText(d) { return d.state === 'on' ? (/show_warning/.test(d.entity_id) ? { text: 'Reminder', cls: 'warn' } : { text: 'Warning', cls: 'alarm' }) : d.state === 'off' ? { text: 'OK', cls: '' } : null; }
function devIcon(d) {
  if (d.platform === 'rachio') return '💧';
  if (d.platform === 'generac') return /batter/.test(d.entity_id) ? '🔋' : /status/.test(d.entity_id) ? '⚙️' : /warning|alarm/.test(d.entity_id) ? '⚠️' : '🔌';
  if (d.entity_id.startsWith('input_boolean.')) return '🔔';
  if (d.kind === 'sensor') return { humidity: '💧', moisture: '💧', illuminance: '☀️', pressure: '⏲️' }[d.device_class] || '🌡️';
  if (d.kind === 'binary_sensor') return { moisture: '💧', door: '🚪', window: '🪟', garage_door: '🚗', opening: '🚪', motion: '🏃', smoke: '🔥', carbon_monoxide: '☠️', gas: '⚠️' }[d.device_class] || '◉';
  if (d.kind === 'lock') return d.state === 'locked' ? '🔒' : '🔓';
  if (d.kind === 'cover') return /garage/.test(d.device_class + d.entity_id + d.name.toLowerCase()) ? '🚗' : '🚪';
  return DEV_ICON[d.kind] || '•';
}
const BIN_TEXT = { door: ['Open', 'Closed'], window: ['Open', 'Closed'], opening: ['Open', 'Closed'], garage_door: ['Open', 'Closed'],
  moisture: ['Water!', 'Dry'], motion: ['Motion', 'Clear'], occupancy: ['Occupied', 'Clear'], presence: ['Home', 'Away'], smoke: ['Smoke!', 'Clear'], carbon_monoxide: ['CO!', 'Clear'],
  gas: ['Gas!', 'Clear'], cold: ['Cold!', 'OK'], heat: ['Hot!', 'OK'], problem: ['Problem', 'OK'], safety: ['Unsafe', 'OK'], lock: ['Unlocked', 'Locked'],
  vibration: ['Vibration', 'Still'], tamper: ['Tampered', 'OK'] };
const ALARM_CLASSES = ['moisture', 'smoke', 'carbon_monoxide', 'gas', 'cold', 'heat', 'problem', 'safety', 'tamper'];
function devValue(d) {
  const st = d.state;
  if (!st || st === 'unavailable' || st === 'unknown') return { text: 'Offline', cls: 'off' };
  if (d.platform === 'generac' && d.kind === 'binary_sensor' && genBinaryText(d)) return genBinaryText(d);
  if (d.kind === 'sensor' && d.device_class === 'timestamp') return { text: relTime(st) };
  if (d.kind === 'sensor' && /wind.*dir/i.test(d.name) && !isNaN(parseFloat(st))) return { text: `${compass(+st)} (${Math.round(+st)}°)` };
  if (d.kind === 'sensor') {
    const n = parseFloat(st);
    if (isNaN(n)) return { text: st };
    const u = d.unit || d.attributes?.unit_of_measurement || '';
    const dec = /inhg/i.test(u) ? 100 : 10;
    return { text: `${Math.round(n * dec) / dec}${u === '%' ? '%' : u ? ' ' + u : ''}` };
  }
  if (d.kind === 'binary_sensor') {
    const on = st === 'on'; const t = BIN_TEXT[d.device_class] || ['On', 'Off'];
    return { text: on ? t[0] : t[1], cls: on && ALARM_CLASSES.includes(d.device_class) ? 'alarm' : on ? 'on' : '' };
  }
  if (d.kind === 'lock') return { text: { locked: 'Locked', unlocked: 'Unlocked', locking: 'Locking…', unlocking: 'Unlocking…', jammed: 'JAMMED', open: 'Open' }[st] || st,
    cls: st === 'jammed' ? 'alarm' : st === 'unlocked' || st === 'open' ? 'on' : '' };
  if (d.kind === 'climate') return thermoText(d);
  if (d.kind === 'cover') return { text: { open: 'Open', closed: 'Closed', opening: 'Opening…', closing: 'Closing…' }[st] || st[0].toUpperCase() + st.slice(1), cls: st === 'open' || st === 'opening' ? 'on' : '' };
  return { text: st };
}
function devPlace(d) { return d.location_id ? locTrail(d.location_id) : []; }
const compass = deg => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];

function camTile(d) {
  const recent = d.last_motion && Date.now() - Date.parse(d.last_motion) < 15 * 60e3;
  return `<button class="camtile" data-cam="${esc(d.entity_id)}">
    ${d.snapshot_path ? `<img data-bucket="cams" data-path="${esc(d.snapshot_path)}" data-ver="${esc(d.snapshot_at || '')}" alt="">` : '<div class="ph">No picture yet — tap to take one</div>'}
    ${recent ? `<span class="mot">Motion ${esc(relTime(d.last_motion))}</span>` : ''}
    <span class="cap">${esc(devName(d))}${d.snapshot_at ? ` · ${esc(relTime(d.snapshot_at))}` : ''}</span></button>`;
}
function devRow(d, showRoom) {
  const room = showRoom ? devPlace(d).slice(1).map(l => l.name).join(' › ') : '';
  const sub = [room, d.kind === 'switch' || d.kind === 'light' ? (d.last_changed ? `changed ${relTime(d.last_changed)}` : '') : d.last_changed ? `updated ${relTime(d.last_changed)}` : '']
    .filter(Boolean).join(' · ');
  let right;
  if (d.kind === 'switch' || d.kind === 'light') {
    const off = !d.state || d.state === 'unavailable';
    right = off ? '<span class="val off">Offline</span>'
      : `<button class="tgl" role="switch" aria-label="${esc(devName(d))}" aria-checked="${d.state === 'on'}" data-tgl="${esc(d.entity_id)}" ${canControl() ? '' : 'disabled'}></button>`;
  } else if (d.kind === 'lock' && canUnlock() && ['locked', 'unlocked', 'jammed', 'open'].includes(d.state)) {
    const v = devValue(d), act = d.state === 'locked' ? 'unlock' : 'lock';
    right = `<span class="row" style="gap:6px;flex-wrap:nowrap"><span class="val ${v.cls || ''}">${esc(v.text)}</span><button class="btn sm ${act === 'lock' ? 'primary' : ''}" data-lock="${esc(d.entity_id)}" data-act="${act}">${act === 'lock' ? 'Lock' : 'Unlock'}</button></span>`;
  } else if (d.kind === 'cover' && canUnlock() && ['open', 'closed'].includes(d.state)) {
    const v = devValue(d), act = d.state === 'closed' ? 'open' : 'close';
    right = `<span class="row" style="gap:6px;flex-wrap:nowrap"><span class="val ${v.cls || ''}">${esc(v.text)}</span><button class="btn sm ${act === 'close' ? 'primary' : ''}" data-cover="${esc(d.entity_id)}" data-act="${act}">${act === 'open' ? 'Open' : 'Close'}</button></span>`;
  } else if (d.kind === 'climate' && d.state !== 'unavailable') {
    const v = devValue(d);
    right = `<span class="row" style="gap:6px;flex-wrap:nowrap"><span class="val ${v.cls || ''}">${esc(v.text)}</span><button class="btn sm" data-thermo="${esc(d.entity_id)}">${canControl() ? 'Adjust' : 'View'}</button></span>`;
  } else { const v = devValue(d); right = `<span class="val ${v.cls || ''}">${esc(v.text)}</span>`; }
  const hist = canChart(d) ? ` data-hist="${esc(d.entity_id)}" role="button" tabindex="0"` : '';
  const dim = dimmable(d) && d.state === 'on' && canControl()
    ? `<div class="dimrow"><span class="small muted">🔅</span><input type="range" class="dim" min="1" max="100" step="1" value="${dimPct(d)}" data-dim="${esc(d.entity_id)}" aria-label="${esc(devName(d))} brightness"><span class="small dimv">${dimPct(d)}%</span>${colorable(d) || whiteable(d) ? `<button class="cdot" data-color="${esc(d.entity_id)}" style="background:${esc(lightCss(d))}" aria-label="${esc(devName(d))} color"></button>` : ''}</div>` : '';
  return `<div class="devrow${hist ? ' tapable' : ''}${dim ? ' hasdim' : ''}"${hist}><span class="ic">${devIcon(d)}</span><div class="grow"><div class="nm">${esc(devName(d))}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div>${right}${dim}</div>`;
}
// Dimmers: lights Home Assistant says can change brightness (not plain on/off plugs)
function dimmable(d) {
  if (d.kind !== 'light') return false;
  const m = d.attributes?.supported_color_modes;
  return Array.isArray(m) ? m.some(x => x !== 'onoff') : d.attributes?.brightness != null;
}
const COLOR_MODES = ['hs', 'rgb', 'xy', 'rgbw', 'rgbww'];
const colorable = d => (d.attributes?.supported_color_modes || []).some(m => COLOR_MODES.includes(m));
const whiteable = d => (d.attributes?.supported_color_modes || []).includes('color_temp');
// HSV → CSS so the little dot shows the bulb's current color
function hsToHex(h, s, v = 100) {
  s /= 100; v /= 100; const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
function hexToHs(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0; if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), Math.round(mx ? d / mx * 100 : 0)];
}
function kelvinHex(k) { const t = Math.min(1, Math.max(0, (k - 2000) / 4500)); const mix = (a, b) => Math.round(a + (b - a) * t); return `rgb(${mix(255, 235)},${mix(170, 240)},${mix(80, 255)})`; }
function lightCss(d) {
  const a = d.attributes || {};
  if (a.color_mode === 'color_temp' && a.color_temp_kelvin) return kelvinHex(a.color_temp_kelvin);
  if (Array.isArray(a.hs_color)) return hsToHex(+a.hs_color[0], +a.hs_color[1]);
  return '#ffe7a8';
}
const SWATCHES = [['Red', 0, 100], ['Orange', 25, 100], ['Yellow', 50, 100], ['Green', 120, 100], ['Teal', 170, 100], ['Blue', 225, 100], ['Purple', 275, 100], ['Pink', 320, 70]];
const WHITES = [['Candle', 2200], ['Warm', 2700], ['Soft', 3000], ['Neutral', 4000], ['Daylight', 5500]];
function openColor(d, redraw) {
  if (!d) return;
  const a0 = d.attributes || {}, kmin = +a0.min_color_temp_kelvin || 2500, kmax = +a0.max_color_temp_kelvin || 6500;
  const s = sheet(`<h3>${esc(devName(d))}</h3>
    <div class="cprev" id="cprev"></div>
    <div class="lab">Brightness</div>
    <div class="dimrow" style="padding:0"><span>🔅</span><input type="range" class="dim" id="cb" min="1" max="100" value="${dimPct(d)}"><span class="small dimv" id="cbv">${dimPct(d)}%</span></div>
    ${whiteable(d) ? `<div class="lab">White</div>
      <div class="chips" style="flex-wrap:wrap">${WHITES.filter(([, k]) => k >= kmin - 200 && k <= kmax + 200).map(([n, k]) => `<button class="chip" data-k="${k}"><span class="sw" style="background:${kelvinHex(k)}"></span>${n}</button>`).join('')}</div>
      <input type="range" class="dim ktrack" id="ck" min="${kmin}" max="${kmax}" step="50" value="${a0.color_temp_kelvin || 2700}" aria-label="Warm to cool">
      <div class="row small muted" style="justify-content:space-between;margin-top:-6px"><span>Warm</span><span>Cool</span></div>` : ''}
    ${colorable(d) ? `<div class="lab">Color</div>
      <div class="swgrid">${SWATCHES.map(([n, h, sat]) => `<button class="swbtn" data-h="${h}" data-s="${sat}" style="background:${hsToHex(h, sat)}" aria-label="${n}"></button>`).join('')}
        <label class="swbtn swpick" aria-label="Any color">🎨<input type="color" id="cpick" value="${Array.isArray(a0.hs_color) ? hsToHex(+a0.hs_color[0], +a0.hs_color[1]) : '#ff8800'}"></label></div>
      <input type="range" class="dim htrack" id="ch" min="0" max="359" value="${Array.isArray(a0.hs_color) ? Math.round(a0.hs_color[0]) : 30}" aria-label="Color">` : ''}
    <button class="btn" id="cDone">Done</button>`);
  const prev = () => { const cur = S.devices.find(x => x.entity_id === d.entity_id) || d; $('#cprev', s).style.background = lightCss(cur); };
  prev();
  let t, pend = {};
  const send = (patch, now) => {
    Object.assign(pend, patch);
    if (patch.hs_color) delete pend.color_temp_kelvin; if (patch.color_temp_kelvin) delete pend.hs_color;
    const cur = S.devices.find(x => x.entity_id === d.entity_id) || d;
    cur.attributes = { ...(cur.attributes || {}), ...(patch.brightness_pct ? { brightness: Math.round(patch.brightness_pct * 2.55) } : {}),
      ...(patch.hs_color ? { hs_color: patch.hs_color, color_mode: 'hs' } : {}), ...(patch.color_temp_kelvin ? { color_temp_kelvin: patch.color_temp_kelvin, color_mode: 'color_temp' } : {}) };
    prev(); clearTimeout(t);
    t = setTimeout(async () => { const pay = pend; pend = {}; await sendRaw({ entity_id: d.entity_id, action: 'turn_on', payload: pay }, `${devName(d)} changed`); redraw?.(); }, now ? 0 : 500);
  };
  $('#cb', s).oninput = e => { $('#cbv', s).textContent = `${e.target.value}%`; };
  $('#cb', s).onchange = e => send({ brightness_pct: +e.target.value }, true);
  $$('[data-k]', s).forEach(b => b.onclick = () => { if ($('#ck', s)) $('#ck', s).value = b.dataset.k; send({ color_temp_kelvin: +b.dataset.k }, true); });
  const ck = $('#ck', s); if (ck) ck.onchange = () => send({ color_temp_kelvin: +ck.value }, true);
  $$('[data-h]', s).forEach(b => b.onclick = () => { if ($('#ch', s)) $('#ch', s).value = b.dataset.h; send({ hs_color: [+b.dataset.h, +b.dataset.s] }, true); });
  const ch = $('#ch', s); if (ch) ch.onchange = () => send({ hs_color: [+ch.value, 100] }, true);
  const pk = $('#cpick', s); if (pk) pk.oninput = () => send({ hs_color: hexToHs(pk.value) });
  $('#cDone', s).onclick = closeSheet;
}
const dimPct = d => d.attributes?.brightness != null ? Math.max(1, Math.round(+d.attributes.brightness / 2.55)) : 100;
const KIND_ORDER = { climate: 0, lock: 0, cover: 0, switch: 1, light: 1, binary_sensor: 3, sensor: 4 };
function devicesBlock(list, { showRoom = true } = {}) {
  const cams = list.filter(d => d.kind === 'camera' && canCams());
  const rest = list.filter(d => d.kind !== 'camera').sort((a, b) => (KIND_ORDER[a.kind] || 9) - (KIND_ORDER[b.kind] || 9) || devName(a).localeCompare(devName(b)));
  return `${cams.length ? `<div class="cams">${cams.map(camTile).join('')}</div>` : ''}
    ${rest.length ? `<div class="list">${rest.map(d => devRow(d, showRoom)).join('')}</div>` : ''}`;
}
function wireDevices(root, redraw) {
  wireHistory(root);
  const go = $('#genOpen', root); if (go) go.onclick = openGenerator;
  $$('[data-color]', root).forEach(b => b.onclick = e => { e.stopPropagation(); openColor(S.devices.find(x => x.entity_id === b.dataset.color), redraw); });
  $$('[data-dim]', root).forEach(r => {
    const label = r.parentElement.querySelector('.dimv');
    r.oninput = () => { label.textContent = `${r.value}%`; };
    r.onclick = e => e.stopPropagation();
    r.onchange = async () => {
      const d = S.devices.find(x => x.entity_id === r.dataset.dim); if (!d) return;
      d.attributes = { ...(d.attributes || {}), brightness: Math.round(+r.value * 2.55) };
      d.dimHold = Date.now() + 15000;
      await sendRaw({ entity_id: d.entity_id, action: 'turn_on', payload: { brightness_pct: +r.value } }, `${devName(d)} ${r.value}%`);
    };
  });
  $$('[data-thermo]', root).forEach(b => b.onclick = () => openThermostat(S.devices.find(d => d.entity_id === b.dataset.thermo), redraw));
  $$('[data-tq]', root).forEach(b => b.onclick = () => {
    const d = S.devices.find(x => x.entity_id === b.dataset.tq); if (!d) return;
    thermoNudge(d, +b.dataset.dir, redraw);
  });
  $$('[data-cam]', root).forEach(b => b.onclick = () => openCamera(S.devices.find(d => d.entity_id === b.dataset.cam), redraw));
  $$('[data-tgl]', root).forEach(b => b.onclick = async () => {
    const d = S.devices.find(x => x.entity_id === b.dataset.tgl); if (!d || b.classList.contains('busy')) return;
    const want = d.state === 'on' ? 'turn_off' : 'turn_on';
    b.classList.add('busy'); b.setAttribute('aria-checked', String(want === 'turn_on'));
    const ok = await sendCommand(d, want);
    if (ok) { d.state = want === 'turn_on' ? 'on' : 'off'; d.last_changed = new Date().toISOString(); }
    await sleep(ok ? 2500 : 0); await loadDevices().catch(() => {}); redraw();
  });
  $$('[data-lock]', root).forEach(b => b.onclick = () => {
    const d = S.devices.find(x => x.entity_id === b.dataset.lock); if (!d) return;
    const act = b.dataset.act;
    const go_ = async () => {
      closeSheet(); b.disabled = true; b.textContent = act === 'lock' ? 'Locking…' : 'Unlocking…';
      const ok = await sendCommand(d, act);
      if (ok) toast(act === 'lock' ? `${devName(d)} locked` : `${devName(d)} unlocked`);
      await sleep(ok ? 3000 : 0); await loadDevices().catch(() => {}); redraw();
    };
    if (act === 'lock') return go_();
    (async () => {
      const ok = await unlockWithPin(d, 'unlock');
      if (ok) { b.disabled = true; b.textContent = 'Unlocking…'; toast(`${devName(d)} unlocked`); }
      await sleep(ok ? 3000 : 0); await loadDevices().catch(() => {}); redraw();
    })();
  });
  $$('[data-cover]', root).forEach(b => b.onclick = () => {
    const d = S.devices.find(x => x.entity_id === b.dataset.cover); if (!d) return;
    const act = b.dataset.act;
    if (act === 'open') return (async () => {
      const ok = await unlockWithPin(d, 'open');
      if (ok) { b.disabled = true; b.textContent = 'Opening…'; toast(`${devName(d)} opening`); }
      await sleep(ok ? 4000 : 0); await loadDevices().catch(() => {}); redraw();
      if (ok) setTimeout(async () => { await loadDevices().catch(() => {}); redraw(); }, 15000);
    })();
    const s = sheet(`<h3>${act === 'open' ? 'Open' : 'Close'} ${esc(devName(d))}?</h3>
      <p class="small muted" style="margin:0">${act === 'close' ? 'Make sure nothing and nobody is in the doorway. ' : ''}You'll get a phone alert saying who ${act === 'open' ? 'opened' : 'closed'} it.</p>
      <button class="btn primary" id="cYes">${act === 'open' ? 'Open' : 'Close'} the door</button><button class="btn" id="cNo">Cancel</button>`);
    $('#cNo', s).onclick = closeSheet;
    $('#cYes', s).onclick = async () => {
      closeSheet(); b.disabled = true; b.textContent = act === 'open' ? 'Opening…' : 'Closing…';
      const ok = await sendCommand(d, act);
      if (ok) toast(`${devName(d)} ${act === 'open' ? 'opening' : 'closing'}`);
      await sleep(ok ? 4000 : 0); await loadDevices().catch(() => {}); redraw();
      if (ok) setTimeout(async () => { await loadDevices().catch(() => {}); redraw(); }, 15000);   // doors take a while
    };
  });
  hydrate(root);
}
// ---------- Thermostat (Nest via Home Assistant) ----------
const MODE_TEXT = { off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Heat·Cool', auto: 'Auto', fan_only: 'Fan', dry: 'Dry' };
const ACTION_TEXT = { heating: 'Heating', cooling: 'Cooling', idle: 'Idle', off: 'Off', fan: 'Fan', drying: 'Drying' };
const tnum = v => v == null || v === '' || isNaN(+v) ? null : +v;
const tdeg = v => tnum(v) == null ? '–' : `${Math.round(+v)}°`;
const isEco = d => /eco/i.test(d.attributes?.preset_mode || '');
function thermoTarget(d) {
  const a = d.attributes || {};
  if (d.state === 'off') return 'Off';
  if (isEco(d)) return 'Eco';
  if (tnum(a.target_temp_low) != null && tnum(a.target_temp_high) != null && d.state === 'heat_cool') return `${tdeg(a.target_temp_low)}–${tdeg(a.target_temp_high)}`;
  return tnum(a.temperature) != null ? tdeg(a.temperature) : MODE_TEXT[d.state] || d.state;
}
function thermoText(d) {
  if (!d.state || d.state === 'unavailable' || d.state === 'unknown') return { text: 'Offline', cls: 'off' };
  const a = d.attributes || {}, act = a.hvac_action;
  if (isCar(d)) return { text: d.state === 'off' ? 'Off' : `On · ${thermoTarget(d)}`, cls: d.state === 'off' ? '' : 'on' };
  const doing = act && act !== 'idle' && act !== 'off' ? ACTION_TEXT[act] || act : '';
  return { text: `${tdeg(a.current_temperature)} inside · ${doing ? `${doing} to ${thermoTarget(d)}` : d.state === 'off' ? 'Off' : `set ${thermoTarget(d)}`}`, cls: act === 'heating' || act === 'cooling' ? 'on' : '' };
}
function thermoTile(d) {
  const a = d.attributes || {}, act = a.hvac_action;
  const single = ['heat', 'cool'].includes(d.state) && !isEco(d) && tnum(a.temperature) != null && canControl();
  const doing = d.state === 'off' ? 'Off' : act && act !== 'idle' ? `${ACTION_TEXT[act] || act} to ${thermoTarget(d)}` : `${MODE_TEXT[d.state] || d.state} · set ${thermoTarget(d)}`;
  return `<div class="card ttile ${act === 'heating' ? 'heat' : act === 'cooling' ? 'cool' : ''}">
    <button class="tmain" data-thermo="${esc(d.entity_id)}"><span class="tbig">${esc(tdeg(a.current_temperature))}</span>
      <span class="grow" style="min-width:0;text-align:left"><b>${esc(devName(d))}</b><br><span class="small">${esc(d.state === 'unavailable' ? 'Offline' : doing)}${tnum(a.current_humidity) != null ? ` · ${Math.round(a.current_humidity)}% humidity` : ''}</span></span></button>
    ${single ? `<div class="tq"><button class="btn sm" data-tq="${esc(d.entity_id)}" data-dir="-1" aria-label="Cooler">−</button><b>${esc(tdeg(a.temperature))}</b><button class="btn sm" data-tq="${esc(d.entity_id)}" data-dir="1" aria-label="Warmer">＋</button></div>` : ''}</div>`;
}
// What someone just picked stays on screen until the thermostat reports it (or 30 s pass).
const thermoHold = new Map();
function holdThermo(d, patch) {
  const h = thermoHold.get(d.entity_id) || { attrs: {} };
  if (patch.state) { h.state = patch.state; d.state = patch.state; }
  if (patch.attrs) { Object.assign(h.attrs, patch.attrs); d.attributes = { ...(d.attributes || {}), ...patch.attrs }; }
  h.until = Date.now() + 30000; thermoHold.set(d.entity_id, h);
}
function applyThermoHold(x) {
  const h = x.kind === 'climate' && thermoHold.get(x.entity_id);
  if (!h) return x;
  const a = x.attributes || {};
  const same = (!h.state || x.state === h.state) && Object.entries(h.attrs).every(([k, v]) => String(a[k]) === String(v));
  if (same || h.until < Date.now()) { thermoHold.delete(x.entity_id); return x; }
  return { ...x, state: h.state || x.state, attributes: { ...a, ...h.attrs } };
}
// Taps on − / ＋ are gathered for a moment, then sent as one change.
const thermoQueue = new Map();
function thermoStep(d) { const st = tnum(d.attributes?.target_temp_step); return st || (tnum(d.attributes?.max_temp) > 40 ? 1 : 0.5); }
function thermoClamp(d, v) { const a = d.attributes || {}; return Math.min(tnum(a.max_temp) ?? 90, Math.max(tnum(a.min_temp) ?? 50, v)); }
function thermoNudge(d, dir, redraw, key = 'temperature') {
  if (!canControl()) return;
  d = S.devices.find(x => x.entity_id === d.entity_id) || d;
  const a = { ...(d.attributes || {}) };
  if (tnum(a[key]) == null) return;
  a[key] = thermoClamp(d, Math.round((+a[key] + dir * thermoStep(d)) * 2) / 2);
  if (key === 'target_temp_low' && a.target_temp_high != null && a[key] > a.target_temp_high - 3) a[key] = +a.target_temp_high - 3;
  if (key === 'target_temp_high' && a.target_temp_low != null && a[key] < +a.target_temp_low + 3) a[key] = +a.target_temp_low + 3;
  holdThermo(d, { attrs: d.state === 'heat_cool' ? { target_temp_low: a.target_temp_low, target_temp_high: a.target_temp_high } : { temperature: a.temperature } });
  const q = thermoQueue.get(d.entity_id) || {}; clearTimeout(q.t);
  q.t = setTimeout(async () => {
    thermoQueue.delete(d.entity_id);
    const cur = S.devices.find(x => x.entity_id === d.entity_id) || d, ca = cur.attributes || {};
    const pay = cur.state === 'heat_cool' ? { target_temp_low: ca.target_temp_low, target_temp_high: ca.target_temp_high } : { temperature: ca.temperature };
    await thermoSend(cur, pay, `${devName(cur)} set to ${thermoTarget(cur)}`); redraw?.();
  }, 1200);
  thermoQueue.set(d.entity_id, q);
  redraw?.();
}
async function thermoSend(d, payload, label) {
  const ok = await sendRaw({ entity_id: d.entity_id, action: 'climate_set', payload }, label);
  if (!ok) thermoHold.delete(d.entity_id);
  await sleep(ok ? 2500 : 0); await loadDevices().catch(() => {});
  return ok;
}
function openThermostat(d, redraw) {
  if (!d) return;
  const s = sheet('<div id="th"></div>');
  const draw = () => {
    const cur = S.devices.find(x => x.entity_id === d.entity_id) || d; d = cur;
    const a = cur.attributes || {}, can = canControl() && cur.state !== 'unavailable';
    const modes = (a.hvac_modes || ['off', 'heat', 'cool', 'heat_cool']).filter(m => MODE_TEXT[m]);
    const ecoOk = (a.preset_modes || []).some(p => /eco/i.test(p));
    const ctl = (key, label) => `<div class="tset"><span class="small muted">${label}</span><div class="tq big">
        <button class="btn" data-nudge="${key}" data-dir="-1" ${can ? '' : 'disabled'} aria-label="${label} cooler">−</button><b>${esc(tdeg(a[key]))}</b>
        <button class="btn" data-nudge="${key}" data-dir="1" ${can ? '' : 'disabled'} aria-label="${label} warmer">＋</button></div></div>`;
    let setters = '';
    if (cur.state === 'off') setters = '<p class="small muted" style="margin:0">The thermostat is off. Pick Heat or Cool to turn it on.</p>';
    else if (isEco(cur)) setters = '<p class="small muted" style="margin:0">Eco is on — the thermostat keeps its own energy-saving range. Turn Eco off to set a temperature.</p>';
    else if (cur.state === 'heat_cool' && tnum(a.target_temp_low) != null) setters = `<div class="row" style="justify-content:space-around">${ctl('target_temp_low', 'Heat to')}${ctl('target_temp_high', 'Cool to')}</div>`;
    else if (tnum(a.temperature) != null) setters = ctl('temperature', cur.state === 'cool' ? 'Cool to' : 'Heat to');
    $('#th', s).innerHTML = `<h3>${esc(devName(cur))}</h3>
      <div class="tnow"><span class="tbig">${esc(tdeg(a.current_temperature))}</span><span class="small muted">inside now${tnum(a.current_humidity) != null ? ` · ${Math.round(a.current_humidity)}% humidity` : ''}<br>${esc(ACTION_TEXT[a.hvac_action] || '')}</span></div>
      ${setters}
      <div class="lab">Mode</div>
      <div class="chips" style="flex-wrap:wrap">${modes.map(m => `<button class="chip" aria-pressed="${cur.state === m}" data-mode="${m}" ${can ? '' : 'disabled'}>${MODE_TEXT[m]}</button>`).join('')}
        ${ecoOk ? `<button class="chip" aria-pressed="${isEco(cur)}" data-eco ${can && cur.state !== 'off' ? '' : 'disabled'}>🍃 Eco</button>` : ''}</div>
      ${canControl() ? '' : '<p class="small muted" style="margin:0">Ask an admin to turn on <b>Can control</b> to change the thermostat.</p>'}
      ${isCar(cur) ? '' : `<button class="btn" id="thHist">📈 Temperature history</button>
      <a class="btn" href="https://home.google.com/" target="_blank" rel="noopener">🔥 Emergency heat — open Google Home</a>
      <p class="small muted" style="margin:-4px 0 0">Google doesn't let other apps turn on emergency heat, so it opens the Google Home app. Tap the thermostat there, then Mode.</p>`}
      ${'alert_low' in cur && !isCar(cur) ? `<div class="lab">Phone alerts</div>
      <div class="card" style="gap:8px;padding:10px 14px">
        ${[['alert_low', '🥶 Too cold below'], ['alert_high', '🥵 Too hot above']].map(([k, label]) => `<div class="row" style="justify-content:space-between;flex-wrap:nowrap">
          <span>${label}</span>${S.me.is_admin
            ? `<span class="tq"><button class="btn sm" data-al="${k}" data-dir="-1" aria-label="${label} lower">−</button><b>${cur[k] == null ? 'Off' : esc(tdeg(cur[k]))}</b><button class="btn sm" data-al="${k}" data-dir="1" aria-label="${label} higher">＋</button></span>`
            : `<b>${cur[k] == null ? 'Off' : esc(tdeg(cur[k]))}</b>`}</div>`).join('')}
        <span class="small muted">A phone alert comes if it stays there 10 minutes.${S.me.is_admin ? '' : ' Only an admin can change these.'}</span></div>` : ''}
      <button class="btn" id="thDone">Done</button>`;
    $$('[data-nudge]', s).forEach(b => b.onclick = () => thermoNudge(cur, +b.dataset.dir, () => { draw(); redraw?.(); }, b.dataset.nudge));
    $$('[data-mode]', s).forEach(b => b.onclick = async () => {
      const m = b.dataset.mode; if (m === cur.state) return;
      const pay = { hvac_mode: m };
      if (isEco(cur) && m !== 'off') pay.preset_mode = 'none';
      holdThermo(cur, { state: m, ...(pay.preset_mode ? { attrs: { preset_mode: 'none' } } : {}) });
      draw(); redraw?.(); $$('[data-mode],[data-eco]', s).forEach(x => x.disabled = true);
      await thermoSend(cur, pay, `${devName(cur)}: ${MODE_TEXT[m]}`); if ($('#th')) draw(); redraw?.();
    });
    const eco = $('[data-eco]', s);
    if (eco) eco.onclick = async () => {
      const want = isEco(cur) ? 'none' : (a.preset_modes || []).find(p => /eco/i.test(p));
      holdThermo(cur, { attrs: { preset_mode: want } });
      draw(); redraw?.(); $$('[data-mode],[data-eco]', s).forEach(x => x.disabled = true);
      await thermoSend(cur, { preset_mode: want }, `Eco ${want === 'none' ? 'off' : 'on'}`); if ($('#th')) draw(); redraw?.();
    };
    $('#thDone', s).onclick = closeSheet;
    if ($('#thHist', s)) $('#thHist', s).onclick = () => openHistory(cur);
    let alT;
    $$('[data-al]', s).forEach(b => b.onclick = () => {
      const k = b.dataset.al, other = k === 'alert_low' ? cur.alert_high : cur.alert_low;
      const base = cur[k] ?? (k === 'alert_low' ? 60 : 78);
      let v = Math.round(+base + +b.dataset.dir);
      v = k === 'alert_low' ? Math.max(30, Math.min(v, (other ?? 110) - 2)) : Math.min(110, Math.max(v, (other ?? 30) + 2));
      cur[k] = v; draw();
      clearTimeout(alT);
      alT = setTimeout(async () => {
        try { await run(sb.from('ha_devices').update({ alert_low: cur.alert_low, alert_high: cur.alert_high }).eq('entity_id', cur.entity_id)); toast(`Alerts: below ${tdeg(cur.alert_low)} · above ${tdeg(cur.alert_high)}`); }
        catch { await loadDevices().catch(() => {}); if ($('#th')) draw(); }
      }, 1000);
    });
  };
  draw();
}
async function sendCommand(d, action) {
  if (!bridgeOnline()) toast('The house looks offline — trying anyway…', 3000);
  let row;
  try { row = await run(sb.from('ha_commands').insert({ entity_id: d.entity_id, action }).select().single()); } catch { return false; }
  return waitCommand(row.id, action);
}
async function waitCommand(id, action) {
  const row = { id };
  for (let i = 0; i < (action === 'snapshot' ? 50 : 20); i++) {
    await sleep(1000);
    const { data } = await sb.from('ha_commands').select('status, result').eq('id', row.id).maybeSingle();
    if (data?.status === 'done') return true;
    if (data?.status === 'failed') { toast(data.result || "That didn't work", 4000); return false; }
  }
  toast('No answer from the house yet — it may be offline', 4000);
  return false;
}
// ---------- Unlock PIN (needs supabase/022_unlock_pin.sql) ----------
// Unlock and Open garage ask for the person's own 4-digit PIN; the database checks it, not the phone.
const noPinSql = e => /unlock_with_pin|set_my_pin|pin_status|function .* does not exist|schema cache/i.test(e?.message || '');
function pinPad(title, sub, err = '') {
  return new Promise(resolve => {
    let pin = '', done = false;
    const s = sheet(`<h3>${title}</h3><p class="small muted" style="margin:0">${sub}</p>
      <div id="pDots" style="display:flex;justify-content:center;gap:16px;font-size:28px;min-height:36px"></div>
      <div id="pMsg" class="small center" style="color:#c0392b;min-height:18px">${esc(err)}</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;max-width:300px;width:100%;margin:0 auto">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="btn" data-k="${n}" style="font-size:22px;padding:14px 0">${n}</button>`).join('')}
        <button class="btn" data-k="x" style="padding:14px 0">Cancel</button>
        <button class="btn" data-k="0" style="font-size:22px;padding:14px 0">0</button>
        <button class="btn" data-k="b" style="padding:14px 0" aria-label="Delete">⌫</button>
      </div>`);
    const dots = () => { $('#pDots', s).textContent = [0, 1, 2, 3].map(i => i < pin.length ? '●' : '○').join(' '); };
    const finish = v => { if (done) return; done = true; document.removeEventListener('keydown', key); resolve(v); };
    const press = k => {
      if (done) return;
      if (k === 'x') { closeSheet(); return finish(null); }
      if (k === 'b') pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
      $('#pMsg', s).textContent = ''; dots();
      if (pin.length === 4) setTimeout(() => finish({ pin }), 120);
    };
    const key = e => { if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('b'); else if (e.key === 'Escape') press('x'); };
    document.addEventListener('keydown', key);
    $$('[data-k]', s).forEach(b => b.onclick = () => press(b.dataset.k));
    $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') finish(null); });
    dots();
  });
}
// Set or change my PIN. Resolves true when saved.
async function setMyPin(hasPin) {
  let old = null;
  if (hasPin) { const o = await pinPad('Current PIN', 'Enter your current unlock PIN.'); if (!o) return false; old = o.pin; }
  for (;;) {
    const a = await pinPad(hasPin ? 'New PIN' : 'Set your unlock PIN', "Pick 4 numbers. You'll enter them to unlock a door or open the garage. Avoid 1111 or 1234.");
    if (!a) return false;
    const b = await pinPad('Enter it again', 'Type the same 4 numbers to confirm.');
    if (!b) return false;
    if (a.pin !== b.pin) { toast("Those didn't match — try again", 3000); continue; }
    const { data, error } = await sb.rpc('set_my_pin', { p_pin: a.pin, p_old: old });
    if (error) { closeSheet(); toast(noPinSql(error) ? 'Run 022_unlock_pin.sql in Supabase first' : error.message, 5000); return false; }
    if (!data?.ok) { closeSheet(); toast(data?.msg || "That didn't work", 4000); if (/current PIN|permission|wrong PINs/i.test(data?.msg || '')) return false; continue; }
    closeSheet(); toast('Unlock PIN saved'); return true;
  }
}
// Unlock a door or open the garage. Returns true when the house did it.
async function unlockWithPin(d, action) {
  const verb = action === 'open' ? 'Open' : 'Unlock';
  let err = '';
  for (;;) {
    const r = await pinPad(`${verb} ${esc(devName(d))}`,
      `Enter your 4-digit PIN. ${action === 'open' ? 'Make sure the doorway is clear. ' : ''}You'll get a phone alert saying who did it.`, err);
    if (!r) return false;
    const { data, error } = await sb.rpc('unlock_with_pin', { p_entity: d.entity_id, p_action: action, p_pin: r.pin });
    if (error) {
      closeSheet();
      if (noPinSql(error)) return sendCommand(d, action);   // 022 not run in Supabase yet: works as before
      toast(error.message, 4000); return false;
    }
    if (data?.no_pin) {
      closeSheet();
      if (!confirm("You haven't set an unlock PIN yet. Set one now?")) return false;
      if (!await setMyPin(false)) return false;
      continue;
    }
    if (!data?.ok) {
      if (data?.locked) { closeSheet(); toast(data.msg, 6000); return false; }
      err = data?.msg || 'Wrong PIN'; continue;
    }
    closeSheet();
    if (!bridgeOnline()) toast('The house looks offline — trying anyway…', 3000);
    return waitCommand(data.id, action);
  }
}
function openImage(path, caption, bucket = 'cams') {
  const v = document.createElement('div'); v.className = 'viewer'; v.id = 'viewer';
  v.innerHTML = `<div class="bar"><button class="btn sm" data-x>Close</button><span style="color:#fff;align-self:center">${esc(caption || '')}</span><span></span></div><img data-bucket="${bucket}" data-path="${esc(path)}" alt="">`;
  $('[data-x]', v).onclick = () => v.remove();
  document.body.appendChild(v); hydrate(v);
}
async function openCamera(d, redraw) {
  if (!d) return;
  const live = '<button class="btn" id="camLive">▶ Live</button>';
  const s = sheet(`<h3>${esc(devName(d))}</h3>
    <div class="camview" id="camImg"></div>
    <div class="small muted" id="camMeta"></div><div class="small" id="liveState" hidden></div>
    <div class="row"><button class="btn primary grow" id="camRef">Take a new picture</button>${live}</div>
    ${d.on_battery ? '<div class="small muted">Battery camera — pictures are taken on motion or when you ask, to save its battery.</div>' : ''}
    <div class="lab">Recent motion</div><div class="photos" id="camHist"><p class="muted small">Loading…</p></div>`);
  const draw = () => {
    const cur = S.devices.find(x => x.entity_id === d.entity_id) || d;
    $('#camImg', s).innerHTML = cur.snapshot_path ? `<img data-bucket="cams" data-path="${esc(cur.snapshot_path)}" data-ver="${esc(cur.snapshot_at || '')}" alt="">` : '<div class="camph">No picture yet</div>';
    $('#camMeta', s).textContent = [cur.snapshot_at ? `Picture taken ${relTime(cur.snapshot_at)}` : '', cur.last_motion ? `last motion ${relTime(cur.last_motion)}` : ''].filter(Boolean).join(' · ');
    hydrate(s);
  };
  draw();
  const lb = $('#camLive', s);
  if (lb) lb.onclick = () => live_ && live_.entity === d.entity_id ? (stopLive(), lb.textContent = '▶ Live', draw()) : d.platform === 'ring' ? startLive(d, s, draw) : startFrameLive(d, s, draw);
  $('#camRef', s).onclick = async () => {
    const b = $('#camRef', s); b.disabled = true; b.textContent = 'Asking the camera…';
    const ok = await sendCommand(d, 'snapshot');
    await loadDevices().catch(() => {});
    if ($('#camRef', s)) { b.disabled = false; b.textContent = 'Take a new picture'; draw(); }
    if (ok) toast('New picture'); redraw?.();
  };
  const { data } = await sb.from('ha_snapshots').select('*').eq('entity_id', d.entity_id).order('taken_at', { ascending: false }).limit(12);
  const h = $('#camHist', s); if (!h) return;
  h.innerHTML = (data || []).map((p, i) => `<button data-snap="${i}"><img data-bucket="cams" data-path="${esc(p.path)}" alt=""></button>`).join('')
    || '<p class="muted small" style="grid-column:1/-1">No motion pictures in the last few days.</p>';
  $$('[data-snap]', h).forEach(b => b.onclick = () => { const p = data[+b.dataset.snap]; openImage(p.path, `${devName(d)} · ${new Date(p.taken_at).toLocaleString()}`); });
  hydrate(h);
}
// ---------- Ring live view (server function "ring"; keys and tokens never reach the app) ----------
const RING_FN = SUPABASE_URL + '/functions/v1/ring';
let live_ = null;
async function callRing(body) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error('Sign in again');
  const r = await fetch(RING_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token, apikey: SUPABASE_KEY }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || j.message || `error ${r.status}`); e.status = r.status; throw e; }
  return j;
}
const ringKey = t => String(t || '').trim().toLowerCase().replace(/\s+(live view|live|snapshot|camera)$/, '').trim();
async function ringDeviceFor(d) {
  if (!S.ringDevs || Date.now() - S.ringDevs.at > 10 * 60000) {
    const r = await callRing({ action: 'devices' });
    S.ringDevs = { at: Date.now(), list: r.devices || [], errors: r.errors || [] };
  }
  const keys = [d.device_name, d.name, devName(d)].map(ringKey).filter(Boolean);
  return S.ringDevs.list.find(x => keys.includes(ringKey(x.name)));
}
function setLive(t) { const el = $('#liveState'); if (el) { el.hidden = !t; el.textContent = t; } }
async function startLive(d, s, redraw) {
  stopLive();
  if (!('RTCPeerConnection' in window)) return toast("This browser can't show live video", 4000);
  const lb = $('#camLive', s); if (lb) lb.textContent = '■ Stop';
  const box = $('#camImg', s);
  box.innerHTML = '<video id="liveVid" autoplay playsinline muted></video>';
  setLive('Connecting to the camera…');
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const mine = live_ = { entity: d.entity_id, pc, id: '', session: '', timer: setTimeout(() => { if (live_ === mine) { stopLive(); if (lb) lb.textContent = '▶ Live'; redraw?.(); toast('Live view stopped after 5 minutes'); } }, 5 * 60000) };
  const fail = msg => { if (live_ !== mine) return; stopLive(); if (lb) lb.textContent = '▶ Live'; redraw?.(); setLive(msg); };
  try {
    const rd = await ringDeviceFor(d);
    if (live_ !== mine) return;
    if (!rd) return fail("Couldn't find this camera on the Ring connection. An admin can check More → Home devices → Ring live view.");
    mine.id = rd.id;
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = ev => {
      if (live_ !== mine || ev.track.kind !== 'video') return;
      const v = $('#liveVid'); if (v) v.srcObject = ev.streams[0] || new MediaStream([ev.track]);
      setLive('● Live');
    };
    pc.onconnectionstatechange = () => { if (live_ === mine && ['failed', 'disconnected'].includes(pc.connectionState)) fail('The live connection dropped. Tap Live to try again.'); };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise(res => { if (pc.iceGatheringState === 'complete') return res(); const t = setTimeout(res, 2500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
    const r = await callRing({ action: 'whep', device_id: rd.id, sdp: pc.localDescription.sdp });
    if (live_ !== mine) { callRing({ action: 'whep_stop', device_id: rd.id, session: r.session }).catch(() => {}); return; }
    mine.session = r.session;
    await pc.setRemoteDescription({ type: 'answer', sdp: r.answer });
    setLive('Starting video…');
  } catch (e) { console.error(e); fail(`Live view didn't start: ${e.message}`); }
}
// Near-live for Kasa / Tapo / other cameras: the bridge sends a new picture about once a second while we watch.
async function startFrameLive(d, s, redraw) {
  stopLive();
  const lb = $('#camLive', s); if (lb) lb.textContent = '■ Stop';
  const box = $('#camImg', s);
  box.innerHTML = '<img id="liveImg" alt="">';
  setLive('Starting live view…');
  const ask = live => sb.from('ha_commands').insert({ entity_id: d.entity_id, action: 'snapshot', payload: { live } }).then(({ error }) => { if (error) throw error; });
  const mine = live_ = { entity: d.entity_id, frames: true, ask, url: '', last: '', lastAt: 0, started: Date.now(), timers: [] };
  const end = msg => { if (live_ !== mine) return; stopLive(); if (lb) lb.textContent = '▶ Live'; redraw?.(); if (msg) toast(msg, 4000); };
  mine.timer = setTimeout(() => end('Live view stopped after 5 minutes'), 5 * 60000);
  try {
    if (!bridgeOnline()) toast('The house looks offline — trying anyway…', 3000);
    await ask(true);
    mine.timers.push(setInterval(() => { if (live_ === mine) ask(true).catch(() => {}); }, 60000));
    const { data, error } = await sb.storage.from('cams').createSignedUrl(`${d.entity_id}/live.jpg`, 600);
    if (error) throw error;
    mine.url = data.signedUrl;
  } catch (e) { return end(`Live view didn't start: ${e.message}`); }
  let busy = false;
  const tick = async () => {
    if (live_ !== mine || busy) return; busy = true;
    try {
      const r = await fetch(`${mine.url}${mine.url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const mod = r.headers.get('last-modified') || r.headers.get('etag') || '';
        const blob = await r.blob();
        if (live_ !== mine) return;
        const sig = mod + ':' + blob.size;
        if (sig !== mine.last) {
          mine.last = sig; mine.lastAt = Date.now();
          const img = $('#liveImg'); if (img) { const old = img.src; img.src = URL.createObjectURL(blob); if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 2000); }
        }
      }
      const age = mine.lastAt ? Math.round((Date.now() - mine.lastAt) / 1000) : null;
      setLive(age === null ? (Date.now() - mine.started > 20000 ? 'Still waiting for the camera…' : 'Starting live view…') : age <= 4 ? '● Live · refreshes about every second' : `● Live · last picture ${age}s ago`);
    } catch {} finally { busy = false; }
  };
  mine.timers.push(setInterval(tick, 1000));
  setTimeout(tick, 1500);
}
function stopLive() {
  if (!live_) return; const l = live_; live_ = null; clearTimeout(l.timer);
  if (l.frames) { l.timers.forEach(clearInterval); l.ask('stop').catch(() => {}); const img = $('#liveImg'); if (img?.src.startsWith('blob:')) URL.revokeObjectURL(img.src); return; }
  try { l.pc.close(); } catch {}
  if (l.session) callRing({ action: 'whep_stop', device_id: l.id, session: l.session }).catch(() => {});
}
// Ring sends the admin back to /ring-link.html after they allow the app; that page hands the one-time details over here.
async function handleRingLink() {
  const m = location.hash.match(/ring-link=([^&]+)&time=(\d+)/);
  let p = m ? { nonce: decodeURIComponent(m[1]), time: m[2] } : null;
  if (!p) try { p = JSON.parse(sessionStorage.getItem('ringLink') || 'null'); } catch {}
  if (!p) return;
  const clear = () => { try { sessionStorage.removeItem('ringLink'); } catch {} if (location.hash) history.replaceState(history.state, '', location.pathname + location.search); };
  if (!S.me?.is_admin) { clear(); return toast('Only an admin can connect Ring', 4000); }
  toast('Finishing the Ring connection…', 20000);
  for (let i = 0; i < 6; i++) {
    try { await callRing({ action: 'link', nonce: p.nonce, time: p.time }); clear(); S.ringDevs = null; toast('Ring is connected'); if (location.pathname === '/devices') render(); return; }
    catch (e) { if (e.status !== 409 || i === 5) { clear(); return toast(`Ring connection didn't finish: ${e.message}`, 6000); } await new Promise(r => setTimeout(r, 3000)); }
  }
}
async function ringCard(el) {
  el.innerHTML = '<h2>Ring live view</h2><p class="small muted" style="margin:0">Checking…</p>';
  let st;
  try { st = await callRing({ action: 'status' }); }
  catch (e) { el.innerHTML = `<h2>Ring live view</h2><p class="small muted" style="margin:0">${e.status === 404 ? 'The "ring" server function isn\'t deployed yet.' : esc(e.message)}</p>`; return; }
  let body;
  if (!st.configured) body = '<p class="small muted" style="margin:0">The Ring app keys haven\'t been added to Supabase yet (RING_CLIENT_ID, RING_CLIENT_SECRET, RING_HMAC_KEY).</p>';
  else if (!st.linked && st.waiting) body = '<p class="small muted" style="margin:0">Ring approved the connection. Tap below to finish.</p><button class="btn primary" id="ringClaim">Finish connecting Ring</button>';
  else if (!st.linked) body = '<p class="small muted" style="margin:0">Not connected yet. In the Ring app on your phone, open Control Center → Authorized Client Services (or the developer console\'s test link) and allow <b>McDonald Home Cameras</b>. Ring brings you back here and it finishes on its own.</p>';
  else {
    let list = '';
    try { const r = await callRing({ action: 'devices' }); S.ringDevs = { at: Date.now(), list: r.devices || [], errors: r.errors || [] };
      list = S.ringDevs.list.map(x => `<div class="small">${x.online === false ? '⚪' : '🟢'} ${esc(x.name)}</div>`).join('') || '<div class="small muted">No home cameras matched. Ring camera names must match the camera names in Home Assistant.</div>';
    } catch (e) { list = `<div class="small muted">${esc(e.message)}</div>`; }
    body = `<p class="small muted" style="margin:0 0 6px">Connected. Live view works on these cameras (Salem Center cameras are always left out):</p>${list}`;
  }
  el.innerHTML = `<h2>Ring live view</h2>${body}`;
  const c = $('#ringClaim', el);
  if (c) c.onclick = async () => { c.disabled = true; try { await callRing({ action: 'claim' }); toast('Ring is connected'); S.ringDevs = null; ringCard(el); } catch (e) { c.disabled = false; toast(e.message, 5000); } };
}
function statusLine() {
  if (!S.bridge) return '<div class="hstatus bad"><span class="sdot"></span>The house hasn\'t connected yet</div>';
  const on = bridgeOnline();
  return `<div class="hstatus ${on ? 'ok' : 'bad'}"><span class="sdot"></span>${on ? 'House connected' : 'House offline'} <span class="muted small">· ${on ? 'checked' : 'last heard'} ${esc(relTime(S.bridge.last_seen))}</span></div>`;
}
function pollDevices(redraw, ms = 10000) {
  const t = setInterval(async () => { if (document.visibilityState !== 'visible' || $('#sheet')) return; try { await loadDevices(); redraw(); } catch {} }, ms);
  return () => clearInterval(t);
}
function locDevicesCard(l) {
  const ids = descendants(l.id);
  const list = shownDevices().filter(d => ids.has(d.location_id) && (d.kind !== 'camera' || canCams()));
  if (!list.length) return '';
  return `<div class="card"><h2>Cameras &amp; devices <span class="count">${list.length}</span></h2>${devicesBlock(list, { showRoom: l.kind === 'building' })}</div>`;
}

// Admin: which devices show, where they go, names, camera picture schedule
function viewDeviceAdmin(params) {
  header('Home devices', { backBtn: true }); tabs('more');
  if (!S.me.is_admin) { view().innerHTML = '<div class="card">Only an admin can change device settings.</div>'; return; }
  let q = '', showHidden = params.get('hidden') === '1';
  view().innerHTML = `<div class="card">${statusLine()}
      ${S.bridge ? `<div class="small muted">Bridge ${esc(S.bridge.version)} · Home Assistant ${esc(S.bridge.ha_version)} · ${esc(S.bridge.message)}</div>` : ''}</div>
    <div class="card" id="ringCard" style="padding:10px 14px"></div>
    <div class="card" style="padding:10px 14px 4px"><h2>Home Assistant areas</h2>
      <p class="small muted" style="margin:0">Link each area to a building or room. Everything in that area — now and later — shows on that page.</p>
      <div class="list" id="areas"></div></div>
    <div class="card" style="padding:10px 14px 4px"><h2>Devices <span class="count" id="dcount"></span></h2>
      <input type="search" id="dq" placeholder="Search devices…">
      <label class="chk"><input type="checkbox" id="dHidden" ${showHidden ? 'checked' : ''}> Include hidden devices</label>
      <div class="list" id="dlist"></div></div>
    <p class="small muted">Only devices that have an Area in Home Assistant are sent to the app. To add or remove one entirely, set or clear its Area in Home Assistant.</p>`;
  ringCard($('#ringCard'));
  const placeOpts = sel => `<option value="">— Not linked —</option>${locOptions(sel || '', null, ['building', 'room'])}`;
  const draw = () => {
    if (!$('#dlist')) return;
    const areas = [...new Set((S.devices || []).map(d => d.ha_area).filter(Boolean))].sort();
    $('#areas').innerHTML = areas.map(a => {
      const link = S.areaLinks.find(x => x.ha_area.toLowerCase() === a.toLowerCase());
      const devs = S.devices.filter(d => d.ha_area === a);
      const cur = link?.location_id || (devs.every(d => d.location_id === devs[0].location_id) ? devs[0].location_id : '');
      return `<div class="locrow"><div><div class="nm">${esc(a)}</div><div class="small muted">${plural(devs.length, 'device')}</div></div>
        <select data-area="${esc(a)}" style="max-width:200px">${placeOpts(cur)}</select></div>`;
    }).join('') || '<p class="muted small">No areas yet.</p>';
    $$('[data-area]').forEach(sel => sel.onchange = async () => {
      const a = sel.dataset.area, loc = sel.value || null;
      if (loc) await run(sb.from('ha_area_links').upsert({ ha_area: a, location_id: loc }));
      else await run(sb.from('ha_area_links').delete().eq('ha_area', a));
      await run(sb.from('ha_devices').update({ location_id: loc }).eq('ha_area', a));
      await loadDevices(); toast(loc ? `${a} → ${locText(loc)}` : `${a} unlinked`); draw();
    });
    const t = norm(q);
    const list = (S.devices || []).filter(d => (showHidden || d.enabled) && (!t || norm([devName(d), d.name, d.entity_id, d.ha_area, d.device_name].join(' ')).includes(t)))
      .sort((a, b) => (a.ha_area || '').localeCompare(b.ha_area || '') || (KIND_ORDER[a.kind] || 0) - (KIND_ORDER[b.kind] || 0) || devName(a).localeCompare(devName(b)));
    $('#dcount').textContent = list.length;
    $('#dlist').innerHTML = list.map(d => `<div class="devrow" data-dev="${esc(d.entity_id)}" style="cursor:pointer${d.enabled ? '' : ';opacity:.55'}"><span class="ic">${devIcon(d)}</span>
      <div class="grow" style="min-width:0"><div class="nm">${esc(devName(d))}</div><div class="small muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc([d.location_id ? locText(d.location_id) : d.ha_area || 'No area', d.kind === 'camera' ? (d.snapshot_minutes ? `picture every ${d.snapshot_minutes} min` : 'pictures on motion only') : ''].filter(Boolean).join(' · '))}</div></div>
      <span class="pill">${d.enabled ? 'Shown' : 'Hidden'}</span></div>`).join('') || '<p class="muted small">No devices match.</p>';
    $$('[data-dev]').forEach(el => el.onclick = () => editDevice(S.devices.find(d => d.entity_id === el.dataset.dev), draw));
  };
  $('#dq').oninput = e => { q = e.target.value; draw(); };
  $('#dHidden').onchange = e => { showHidden = e.target.checked; history.replaceState(history.state, '', showHidden ? '/devices?hidden=1' : '/devices'); draw(); };
  draw();
  loadDevices().then(draw).catch(() => {});
}
function editDevice(d, done) {
  const s = sheet(`<h3>${esc(devName(d))}</h3>
    <div class="small muted">${esc(d.entity_id)}${d.device_name ? ` · ${esc(d.device_name)}` : ''}${d.ha_area ? ` · HA area: ${esc(d.ha_area)}` : ''}</div>
    <label class="chk"><input type="checkbox" id="vEn" ${d.enabled ? 'checked' : ''}> Show in the app</label>
    <label class="f">Name in the app<input id="vName" value="${esc(d.display_name)}" placeholder="${esc(d.name.replace(/\s+live view$/i, ''))}"></label>
    <label class="f">Building or room<select id="vLoc"><option value="">— Not linked —</option>${locOptions(d.location_id || '', null, ['building', 'room'])}</select></label>
    ${d.kind === 'camera' ? `<label class="f">Take a picture<select id="vSnap">${[[0, 'Only on motion or when asked'], [5, 'Every 5 minutes'], [10, 'Every 10 minutes'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour']]
      .map(([v, l]) => `<option value="${v}" ${d.snapshot_minutes === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${d.on_battery ? '<div class="small muted">Battery camera — frequent pictures drain its battery.</div>' : ''}` : ''}
    <button class="btn primary" id="vSave">Save</button>`);
  $('#vSave', s).onclick = async () => {
    const patch = { enabled: $('#vEn', s).checked, display_name: $('#vName', s).value.trim(), location_id: $('#vLoc', s).value || null };
    const snap = $('#vSnap', s); if (snap) patch.snapshot_minutes = +snap.value;
    const row = await run(sb.from('ha_devices').update(patch).eq('entity_id', d.entity_id).select().single());
    Object.assign(d, row); closeSheet(); toast('Saved'); done();
  };
}

// ---------- APP 2.0: Home dashboard, Lights, Cameras, Edit Home, scene editor ----------
const SCENE_ICONS = {
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
  sun: '<path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2"/><circle cx="12" cy="12" r="4"/>',
  lamp: '<path d="M8 3h8l3 8H5z"/><path d="M12 11v8M8 21h8"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>',
  bed: '<path d="M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 15h18M7 10V7h4v3"/>',
  house: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
  leave: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
};
const sicon = (k, size = 22) => `<svg class="sic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${SCENE_ICONS[k] || SCENE_ICONS.bulb}</svg>`;
const sortedScenes = () => [...(S.scenes || [])].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
const sceneById = id => (S.scenes || []).find(x => x.id === id);
// on/off settings made in Home Assistant (like "Boiler alerts") aren't lights
const isSetting = d => d.entity_id.startsWith('input_boolean.');
const isSprinkler = d => d.platform === 'rachio';
const switchables = () => shownDevices().filter(d => ['switch', 'light'].includes(d.kind) && !isSetting(d) && !isSprinkler(d));
const settingSwitches = () => shownDevices().filter(d => d.kind === 'switch' && isSetting(d));
function placeName(d) { const t = devPlace(d); return t.length ? t.map(l => l.name).join(' › ') : d.ha_area || 'No area'; }
function groupByPlace(list) {
  const order = buildings().map(b => b.name);
  const g = new Map();
  for (const d of list) { const k = placeName(d); if (!g.has(k)) g.set(k, []); g.get(k).push(d); }
  return [...g.entries()].sort(([a], [b]) => {
    const ia = order.indexOf(a.split(' › ')[0]), ib = order.indexOf(b.split(' › ')[0]);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a === 'No area') - (b === 'No area') || a.localeCompare(b);
  });
}

// ---- each person's Home settings ----
const SECTIONS = [['doors', 'Doors'], ['scenes', 'Scenes'], ['glance', 'At a glance & weather'], ['cameras', 'Cameras'], ['shop', 'Shopping list'], ['tools', 'Tools on loan'], ['boxes', 'Recent boxes']];
const GLANCE_MAX = 16;
// a camera's own motion / person / tamper sensors: not useful as an At a glance reading
const isCamSensor = d => ['ring', 'tapo_control'].includes(d.platform) || (!!d.device_name && (S.devices || []).some(c => c.kind === 'camera' && c.device_name === d.device_name));
const weatherDevices = () => shownDevices().filter(d => d.platform === 'ambient_station' && ['sensor', 'binary_sensor'].includes(d.kind));
// the station's outside air temperature — never an "Inside temp" / indoor / feels-like / dew point reading
const INDOOR_RE = /indoor|inside|\bin\b|tempinf|_in_/i;
function outdoorTemp() {
  const w = weatherDevices().filter(d => d.device_class === 'temperature' && !INDOOR_RE.test(shortName(d)) && !INDOOR_RE.test(d.entity_id));
  const plain = w.filter(d => !/feels|dew|chill|heat|max|min|soil|leak|batt|\d/i.test(shortName(d)));
  return plain.find(d => /^(outdoor |outside )?temp(erature)?$/i.test(shortName(d).trim())) || plain[0] || null;
}
async function loadPrefs() {
  const { data, error } = await sb.from('home_prefs').select('prefs').eq('email', S.email).maybeSingle();
  S.prefsRaw = error ? {} : data?.prefs || {};
}
function prefs() {
  const p = S.prefsRaw || {};
  const order = (p.sections || []).filter(s => SECTIONS.some(([k]) => k === s.key));
  for (const [k] of SECTIONS) if (!order.some(s => s.key === k)) order.push({ key: k, show: k !== 'boxes' || !S.devices?.length });
  const glanceDefault = shownDevices().filter(d => d.kind === 'sensor' && d.device_class === 'temperature').sort((a, b) => (b.platform === 'monnit') - (a.platform === 'monnit') || devName(a).localeCompare(devName(b))).slice(0, 3).map(d => d.entity_id);
  const camDefault = shownDevices().filter(d => d.kind === 'camera' && d.snapshot_path).slice(0, 2).map(d => d.entity_id);
  return {
    sections: order,
    scenes: (p.scenes || sortedScenes().map(s => s.id)).filter(id => sceneById(id)),
    lights: (p.lights || []).filter(id => S.devices.some(d => d.entity_id === id)),
    glance: (p.glance || glanceDefault).filter(id => S.devices.some(d => d.entity_id === id)),
    cameras: (p.cameras || camDefault).filter(id => S.devices.some(d => d.entity_id === id)),
  };
}
async function savePrefs(patch) {
  S.prefsRaw = { ...prefs(), ...patch };
  const { error } = await sb.from('home_prefs').upsert({ email: S.email, prefs: S.prefsRaw, updated_at: new Date().toISOString() });
  if (error) toast(error.message, 4000);
}

// ---- commands for scenes and groups ----
async function sendRaw(row, label) {
  if (!bridgeOnline()) toast('The house looks offline — trying anyway…', 3000);
  let ins;
  try { ins = await run(sb.from('ha_commands').insert(row).select('id').single()); } catch { return false; }
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    const { data } = await sb.from('ha_commands').select('status, result').eq('id', ins.id).maybeSingle();
    if (data?.status === 'done') { if (label) toast(label); return true; }
    if (data?.status === 'failed') { toast(data.result || "That didn't work", 4000); return false; }
  }
  toast('No answer from the house yet — it may be offline', 4000);
  return false;
}
function sceneRow(sc) {
  const n = (sc.items || []).length;
  // how many of the scene's lights are on right now (the blue button shows the current state)
  const devs = (sc.items || []).map(i => S.devices.find(d => d.entity_id === i.entity_id)).filter(d => d && d.enabled && ['on', 'off'].includes(d.state));
  const on = devs.filter(d => d.state === 'on').length;
  const state = !devs.length ? '' : on === devs.length ? 'on' : on === 0 ? 'off' : 'some';
  const sub = sc.mode === 'single' ? `${plural(n, 'device')}${(sc.extras || []).length ? ' + doors' : ''}`
    : !n ? '0 lights — tap to set up' : state === 'on' ? (devs.length === 1 ? 'On' : `All ${devs.length} on`) : state === 'off' ? (devs.length === 1 ? 'Off' : `All ${devs.length} off`)
    : state === 'some' ? `${on} of ${devs.length} on` : plural(n, 'light');
  const dis = canControl() ? '' : 'disabled';
  const btns = sc.mode === 'single'
    ? `<button class="btn sm primary sbtn" data-scene="${sc.id}" data-act="run" ${dis}>Run</button>`
    : `<button class="btn sm sbtn ${state === 'on' ? 'primary' : ''}" data-scene="${sc.id}" data-act="on" aria-pressed="${state === 'on'}" ${dis}>On</button><button class="btn sm sbtn ${state === 'off' ? 'primary' : ''}" data-scene="${sc.id}" data-act="off" aria-pressed="${state === 'off'}" ${dis}>Off</button>`;
  const sch = schedText(sc);
  return `<div class="scrow">${sicon(sc.icon)}<div class="grow" style="min-width:0">${canControl() ? `<a class="nm" href="/scene/${sc.id}">${esc(sc.name)}</a>` : `<span class="nm">${esc(sc.name)}</span>`}<div class="small ${sc.mode !== 'single' && (state === 'on' || state === 'some') ? 'scon' : 'muted'}">${esc(sub)}</div>${sch ? `<div class="small muted">🕒 ${esc(sch)}</div>` : ''}</div>${btns}</div>`;
}
// "On at sunset · Off 11:30 PM (Fri, Sat)" for a scene's schedules
function schedText(sc) {
  const one = s => {
    if (!s || !s.kind || s.kind === 'none') return '';
    if (s.kind === 'time') { const [h, m] = String(s.time || '22:00').split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    const o = +s.offset || 0; return o ? `${Math.abs(o)} min ${o < 0 ? 'before' : 'after'} ${s.kind}` : `at ${s.kind}`;
  };
  const days = s => { const d = (s?.days || [0, 1, 2, 3, 4, 5, 6]); return d.length === 7 ? '' : d.length === 5 && !d.includes(0) && !d.includes(6) ? 'weekdays' : d.length === 2 && d.includes(0) && d.includes(6) ? 'weekends' : d.map(i => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).join(', '); };
  const sch = sc.schedule || {};
  const parts = (sc.mode === 'single' ? [['Runs', sch.run]] : [['On', sch.on], ['Off', sch.off]]).map(([l, s]) => one(s) ? `${l} ${one(s)}` : '').filter(Boolean);
  if (!parts.length) return '';
  const ds = [...new Set((sc.mode === 'single' ? [sch.run] : [sch.on, sch.off]).filter(s => s && s.kind && s.kind !== 'none').map(days))];
  return parts.join(' · ') + (ds.length === 1 && ds[0] ? ` (${ds[0]})` : '');
}
function wireScenes(root, redraw) {
  $$('[data-scene]', root).forEach(b => b.onclick = async () => {
    const sc = sceneById(b.dataset.scene); if (!sc) return;
    const act = b.dataset.act, label = b.textContent;
    $$(`[data-scene="${sc.id}"]`, root).forEach(x => x.disabled = true); b.textContent = '…';
    const ok = await sendRaw({ scene_id: sc.id, action: `scene_${act}` }, `${sc.name}${act === 'run' ? '' : act === 'on' ? ' on' : ' off'}`);
    b.textContent = label;
    await sleep(ok ? 2500 : 0); await loadDevices().catch(() => {}); redraw();
  });
  $$('[data-bulk]', root).forEach(b => b.onclick = async () => {
    const ids = b.dataset.ids.split(',').filter(Boolean); if (!ids.length) return;
    const act = b.dataset.bulk; b.disabled = true;
    const ok = await sendRaw({ action: `bulk_${act}`, payload: { entity_ids: ids } }, act === 'on' ? 'Turned on' : 'Turned off');
    await sleep(ok ? 2500 : 0); await loadDevices().catch(() => {}); redraw();
  });
  $$('[data-timer]', root).forEach(b => b.onclick = () => openOffTimer(b.dataset.timer, b.dataset.ids.split(',').filter(Boolean), redraw));
}

// ---- Off timers ("turn off the Tree House in 45 minutes") — run by the bridge, listed in ha_bridge_status.timers ----
// an older bridge would treat a timer as "turn off now", so the button only shows once the bridge can run timers
const timersReady = () => { const v = String(S.bridge?.version || '0').split('.').map(Number); return v[0] > 1 || (v[0] === 1 && (v[1] > 0 || v[2] >= 2)); };
const onOffReady = () => { const v = String(S.bridge?.version || '0').split('.').map(Number); return v[0] > 1 || (v[0] === 1 && (v[1] > 0 || v[2] >= 3)); };
const hm = d => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayWord = d => { const t = new Date(); t.setHours(0, 0, 0, 0); const x = new Date(d); x.setHours(0, 0, 0, 0); const n = Math.round((x - t) / 86400e3); return n === 0 ? '' : n === 1 ? ' tomorrow' : ` ${x.toLocaleDateString([], { weekday: 'short' })}`; };
// what a timer will do next, in words
const timerSays = t => t.on_at && !t.on_done ? `on at ${hm(t.on_at)}${dayWord(t.on_at)}, off at ${hm(t.at)}${dayWord(t.at)}` : `turns off ${timerLeft(t)}`;
const offTimers = () => (Array.isArray(S.bridge?.timers) ? S.bridge.timers : []).filter(t => Date.parse(t.at) > Date.now() - 60e3);
function timerLeft(t) {
  const m = Math.max(0, Math.ceil((Date.parse(t.at) - Date.now()) / 60e3));
  return m <= 0 ? 'now' : m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
function openOffTimer(place, ids, redraw) {
  const cur = offTimers().find(t => t.label === place);
  const devs = ids.map(id => S.devices.find(d => d.entity_id === id)).filter(Boolean);
  const chosen = new Set(cur ? cur.entity_ids : devs.map(d => d.entity_id));
  const PRE = [[15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']];
  let mins = cur ? Math.max(1, Math.ceil((Date.parse(cur.at) - Date.now()) / 60e3)) : 60;
  let mode = cur?.on_at && !cur.on_done ? 'onoff' : 'in';
  const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const nextHalf = () => { const d = new Date(Date.now() + 15 * 60e3); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); return d; };
  let onT = cur?.on_at && !cur.on_done ? hhmm(new Date(cur.on_at)) : hhmm(nextHalf());
  let offT = cur?.on_at && !cur.on_done ? hhmm(new Date(cur.at)) : hhmm(new Date(nextHalf().getTime() + 3 * 3600e3));
  // turn "18:00" / "22:30" into real dates: the on time is today (or tomorrow if it's passed); off is after on
  const plan = () => {
    const at = t => { const [h, m] = t.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d; };
    const on = at(onT); if (on < Date.now() - 60e3) on.setDate(on.getDate() + 1);
    const off = at(offT); off.setFullYear(on.getFullYear(), on.getMonth(), on.getDate()); if (off <= on) off.setDate(off.getDate() + 1);
    return { on, off };
  };
  const s = sheet(`<h3>⏲ Timer — ${esc(place)}</h3>
    ${cur ? `<div class="card small" style="margin:0">Set by ${esc(String(cur.by || '').split('@')[0])} · ${esc(timerSays(cur))}</div>` : ''}
    ${onOffReady() ? `<div class="seg" id="tmMode" style="display:flex;gap:6px"><button class="chip" data-mode="in">Turn off in…</button><button class="chip" data-mode="onoff">On &amp; off at… (one time)</button></div>` : ''}
    <div id="tmIn">
      <div class="lab">Turn off in</div>
      <div class="chips" id="tmPre" style="flex-wrap:wrap">${PRE.map(([m, l]) => `<button class="chip" data-m="${m}">${l}</button>`).join('')}</div>
      <div class="row" style="align-items:center;gap:10px">
        <input type="range" id="tmRange" min="5" max="480" step="5" style="flex:1">
        <input type="number" id="tmNum" min="1" max="1440" inputmode="numeric" style="width:84px"> <span class="small muted">min</span>
      </div>
    </div>
    <div id="tmOnOff" hidden>
      <div class="row" style="gap:12px">
        <label style="flex:1;margin:0"><span class="lab">Turn on at</span><input type="time" id="tmOnT"></label>
        <label style="flex:1;margin:0"><span class="lab">Turn off at</span><input type="time" id="tmOffT"></label>
      </div>
    </div>
    <div class="small" id="tmAt"></div>
    <div class="lab">Lights and switches</div>
    <div class="card" style="padding:2px 14px"><div class="list">${devs.sort((a, b) => devName(a).localeCompare(devName(b))).map(d => `<label style="display:flex;flex-direction:row;padding:9px 0;gap:12px;align-items:center;margin:0;font-weight:400"><input type="checkbox" data-dev="${esc(d.entity_id)}" ${chosen.has(d.entity_id) ? 'checked' : ''} style="width:20px;height:20px;flex:none;margin:0;padding:0"> <span style="flex:1">${esc(devName(d))}</span><span class="small muted">${d.state === 'on' ? 'on' : d.state === 'off' ? 'off' : esc(d.state)}</span></label>`).join('')}</div></div>
    <div class="small muted">The timer runs at the house, so it works even if your phone is off. It runs once, then it's gone.</div>
    <div class="row"><button class="btn primary grow" id="tmGo">${cur ? 'Update timer' : 'Start timer'}</button>${cur ? '<button class="btn" id="tmCancel">Cancel timer</button>' : ''}</div>`);
  const sync = (from) => {
    $$('#tmMode [data-mode]', s).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#tmIn', s).hidden = mode !== 'in'; $('#tmOnOff', s).hidden = mode !== 'onoff';
    if (mode === 'onoff') {
      if (from !== 'time') { $('#tmOnT', s).value = onT; $('#tmOffT', s).value = offT; }
      const { on, off } = plan();
      $('#tmAt', s).textContent = `On at ${hm(on)}${dayWord(on)}, off at ${hm(off)}${dayWord(off)} (${Math.round((off - on) / 6e4 / 60 * 10) / 10} h)`;
      return;
    }
    mins = Math.min(1440, Math.max(1, Math.round(mins)));
    if (from !== 'range') $('#tmRange', s).value = Math.min(480, mins);
    if (from !== 'num') $('#tmNum', s).value = mins;
    $$('#tmPre [data-m]', s).forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.m === mins)));
    const at = new Date(Date.now() + mins * 60e3);
    $('#tmAt', s).textContent = `Turns off at ${hm(at)}${dayWord(at)}`;
  };
  $$('#tmMode [data-mode]', s).forEach(b => b.onclick = () => { mode = b.dataset.mode; sync(); });
  $('#tmOnT', s).oninput = e => { if (e.target.value) { onT = e.target.value; sync('time'); } };
  $('#tmOffT', s).oninput = e => { if (e.target.value) { offT = e.target.value; sync('time'); } };
  $$('#tmPre [data-m]', s).forEach(b => b.onclick = () => { mins = +b.dataset.m; sync(); });
  $('#tmRange', s).oninput = e => { mins = +e.target.value; sync('range'); };
  $('#tmNum', s).oninput = e => { if (+e.target.value > 0) { mins = +e.target.value; sync('num'); } };
  sync();
  $$('[data-dev]', s).forEach(c => c.onchange = () => c.checked ? chosen.add(c.dataset.dev) : chosen.delete(c.dataset.dev));
  const done = async () => { await sleep(1500); await loadDevices().catch(() => {}); redraw?.(); };
  $('#tmGo', s).onclick = async () => {
    const list = [...chosen]; if (!list.length) return toast('Pick at least one light or switch');
    const b = $('#tmGo', s); b.disabled = true; b.textContent = 'Setting…';
    let timer, said;
    if (mode === 'onoff') { const { on, off } = plan(); timer = { label: place, on_at: on.toISOString(), off_at: off.toISOString() }; said = `⏲ ${place} on at ${hm(on)}${dayWord(on)}, off at ${hm(off)}${dayWord(off)}`; }
    else { timer = { minutes: mins, label: place }; said = `⏲ ${place} turns off ${timerLeft({ at: new Date(Date.now() + mins * 60e3).toISOString() })}`; }
    const ok = await sendRaw({ action: 'bulk_off', payload: { entity_ids: list, timer } }, said);
    if (ok) { closeSheet(); done(); } else if ($('#tmGo')) { b.disabled = false; b.textContent = cur ? 'Update timer' : 'Start timer'; }
  };
  const cb = $('#tmCancel', s);
  if (cb) cb.onclick = async () => {
    cb.disabled = true;
    const ok = await sendRaw({ action: 'bulk_off', payload: { entity_ids: cur.entity_ids, cancel_timer: cur.id } }, `Timer for ${place} cancelled`);
    if (ok) { closeSheet(); done(); } else cb.disabled = false;
  };
}

// ---- History charts ----
const canChart = d => (d.kind === 'sensor' && d.device_class !== 'timestamp' && !isNaN(parseFloat(d.state))) || d.kind === 'climate';
function wireHistory(root) {
  $$('[data-hist]', root).forEach(el => {
    const open = e => { if (e.target.closest('button, a, .tgl')) return; openHistory(S.devices.find(d => d.entity_id === el.dataset.hist)); };
    el.onclick = open; el.onkeydown = e => { if (e.key === 'Enter') open(e); };
  });
}
const RANGES = [['24h', 1, 10], ['7 days', 7, 60], ['30 days', 30, 240], ['90 days', 90, 720]];
function fmtNum(v, u) { if (v == null || isNaN(v)) return '–'; const r = Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10; return /°/.test(u) ? `${r}°` : u === '%' ? `${r}%` : `${r}${u ? ' ' + u : ''}`; }
function chartSvg(pts, unit, days) {
  if (pts.length < 2) return '<div class="camph" style="aspect-ratio:2/1">Not enough history yet — it fills in every 10 minutes.</div>';
  const W = 340, H = 170, L = 38, R = 8, T = 10, B = 24;
  const t0 = +new Date(pts[0].t), t1 = +new Date(pts[pts.length - 1].t);
  let lo = Math.min(...pts.map(p => p.lo)), hi = Math.max(...pts.map(p => p.hi));
  if (hi - lo < 1) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const x = t => L + (W - L - R) * ((+new Date(t) - t0) / Math.max(1, t1 - t0)), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  // break the line where readings are missing (bridge or house offline)
  const step = RANGES.find(r => r[1] === days)[2] * 60e3 * 2.5;
  let d = '', band = '';
  pts.forEach((p, i) => { const gap = i && +new Date(p.t) - +new Date(pts[i - 1].t) > step; d += `${!i || gap ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.avg).toFixed(1)}`; });
  if (days > 1) band = `<path d="M${pts.map(p => `${x(p.t).toFixed(1)},${y(p.hi).toFixed(1)}`).join('L')}L${pts.slice().reverse().map(p => `${x(p.t).toFixed(1)},${y(p.lo).toFixed(1)}`).join('L')}Z" fill="var(--brand)" opacity=".12"/>`;
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const lbl = t => days <= 1 ? new Date(t).toLocaleTimeString([], { hour: 'numeric' }) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart">
    ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${y(v) + 4}" text-anchor="end" class="ct">${esc(fmtNum(v, unit))}</text>`).join('')}
    ${band}<path d="${d}" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="${L}" y="${H - 6}" class="ct">${esc(lbl(t0))}</text><text x="${W - R}" y="${H - 6}" text-anchor="end" class="ct">${esc(days <= 1 ? 'now' : lbl(t1))}</text>
    <line id="cx" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3" visibility="hidden"/><circle id="cdot" r="4" fill="var(--brand)" visibility="hidden"/>
    <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="chit"/></svg>`;
}
function openHistory(d) {
  if (!d) return;
  const unit = d.kind === 'climate' ? '°' : d.unit || d.attributes?.unit_of_measurement || '';
  let days = 1;
  // other readings from the same sensor (a humidity sensor that also reads temperature, etc.)
  const sibs = d.kind === 'sensor' && d.device_name && d.device_name !== 'Monnit' ? (S.devices || []).filter(x => x !== d && x.kind === 'sensor' && x.device_name === d.device_name && !isCar(x)
    && ['temperature', 'humidity', 'moisture', 'illuminance', 'pressure', 'battery'].includes(x.device_class) && !isNaN(parseFloat(x.state)))
    .sort((a, b) => (a.device_class !== 'temperature') - (b.device_class !== 'temperature')) : [];
  const label = x => ({ temperature: 'Temperature', humidity: 'Humidity', moisture: 'Moisture', illuminance: 'Light', pressure: 'Pressure', battery: 'Battery' })[x.device_class] || devName(x);
  const s = sheet(`<h3>${esc(d.kind === 'climate' ? devName(d) + ' — inside temperature' : devName(d))}</h3>
    <div class="row" style="justify-content:space-between;align-items:baseline"><span class="tbig" style="font-size:34px">${esc(d.kind === 'climate' ? tdeg(d.attributes?.current_temperature) : devValue(d).text)}</span><span class="small muted" id="hpick"></span></div>
    ${sibs.length ? `<div class="chips">${sibs.map(x => `<button class="chip" data-sib="${esc(x.entity_id)}">${esc(label(x))} <b>${esc(devValue(x).text)}</b> ›</button>`).join('')}</div>` : ''}
    <div class="chips">${RANGES.map(([l, n]) => `<button class="chip" data-days="${n}" aria-pressed="${n === 1}">${l}</button>`).join('')}</div>
    <div id="hchart"><div class="camph" style="aspect-ratio:2/1">Loading…</div></div>
    <div class="small muted" id="hstats"></div>
    <div id="hact"></div>
    <button class="btn" id="hDone">Done</button>`);
  $('#hDone', s).onclick = closeSheet;
  $$('[data-sib]', s).forEach(b => b.onclick = () => { const x = S.devices.find(y => y.entity_id === b.dataset.sib); closeSheet(); setTimeout(() => openHistory(x), 50); });
  const load = async () => {
    const [, n, bucket] = RANGES.find(r => r[1] === days);
    const { data, error } = await sb.rpc('ha_series', { p_entity: d.entity_id, p_since: new Date(Date.now() - n * 86400e3).toISOString(), p_bucket_minutes: bucket });
    if (!$('#hchart', s)) return;
    if (error) { $('#hchart', s).innerHTML = `<div class="card small">${/ha_series|function/i.test(error.message) ? 'History isn\'t set up yet — run supabase/013_history_activity.sql in Supabase.' : esc(error.message)}</div>`; return; }
    const pts = (data || []).map(p => ({ ...p, avg: +p.avg, lo: +p.lo, hi: +p.hi }));
    $('#hchart', s).innerHTML = chartSvg(pts, unit, days);
    if (pts.length) {
      const lo = pts.reduce((a, p) => p.lo < a.lo ? p : a), hi = pts.reduce((a, p) => p.hi > a.hi ? p : a);
      const when = t => new Date(t).toLocaleString([], days <= 1 ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric' });
      $('#hstats', s).innerHTML = `Low <b>${esc(fmtNum(lo.lo, unit))}</b> (${esc(when(lo.t))}) · High <b>${esc(fmtNum(hi.hi, unit))}</b> (${esc(when(hi.t))})`;
    } else $('#hstats', s).textContent = '';
    // touch / hover the chart to read a value
    const svg = $('svg.chart', s), hit = $('#chit', s);
    if (svg && hit && pts.length > 1) {
      const pick = e => {
        const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) * (340 / r.width);
        const t0 = +new Date(pts[0].t), t1 = +new Date(pts[pts.length - 1].t), tt = t0 + (t1 - t0) * Math.min(1, Math.max(0, (vx - 38) / (340 - 46)));
        const p = pts.reduce((a, q) => Math.abs(+new Date(q.t) - tt) < Math.abs(+new Date(a.t) - tt) ? q : a);
        const px = 38 + (340 - 46) * ((+new Date(p.t) - t0) / Math.max(1, t1 - t0));
        const ys = [...svg.querySelectorAll('line')].slice(0, 3).map(l => +l.getAttribute('y1'));
        const vals = [...svg.querySelectorAll('text.ct')].slice(0, 3).map(t => parseFloat(t.textContent));
        const py = ys[0] + (ys[2] - ys[0]) * ((p.avg - vals[0]) / ((vals[2] - vals[0]) || 1));
        $('#cx', s).setAttribute('x1', px); $('#cx', s).setAttribute('x2', px); $('#cx', s).setAttribute('visibility', 'visible');
        $('#cdot', s).setAttribute('cx', px); $('#cdot', s).setAttribute('cy', py); $('#cdot', s).setAttribute('visibility', 'visible');
        $('#hpick', s).textContent = `${fmtNum(p.avg, unit)} · ${new Date(p.t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
      };
      hit.addEventListener('pointermove', pick); hit.addEventListener('pointerdown', pick);
    }
  };
  $$('[data-days]', s).forEach(b => b.onclick = () => { days = +b.dataset.days; $$('[data-days]', s).forEach(x => x.setAttribute('aria-pressed', String(x === b))); load(); });
  load();
  if (d.kind === 'climate') sb.from('ha_activity').select('*').eq('entity_id', d.entity_id).order('at', { ascending: false }).limit(5).then(({ data }) => {
    if (data?.length && $('#hact', s)) $('#hact', s).innerHTML = `<div class="lab">Recent changes</div><div class="card" style="padding:2px 14px">${data.map(actRow).join('')}</div>`;
  });
}

// ---- Activity log ----
const ACT_FILTERS = [['all', 'All'], ['doors', 'Doors'], ['lights', 'Lights'], ['climate', 'Thermostat'], ['tesla', 'Tesla']];
function actWho(by) {
  if (!by) return '';
  const [who, via] = by.split(' · ');
  const m = S.members.find(x => x.email === who);
  return m ? `${m.name || m.email.split('@')[0]}${via ? ` · ${via}` : ''}` : by;
}
function actIcon(a) {
  if (a.kind === 'lock') return /unlock/i.test(a.event) ? '🔓' : '🔒';
  if (a.kind === 'cover') return '🚗';
  if (a.kind === 'scene') return '✨';
  if (a.kind === 'automation') return '⚙️';
  if (a.kind === 'climate') return '🌡️';
  if (/plug/i.test(a.event)) return '⚡';
  if (/water|smoke|gas/i.test(a.event)) return '⚠️';
  if (a.kind === 'binary_sensor') return '🚪';
  return /on$/i.test(a.event) ? '💡' : '⚪';
}
function actRow(a) {
  const d = a.entity_id && S.devices.find(x => x.entity_id === a.entity_id);
  const name = a.kind === 'scene' ? `${a.name} scene` : /plugged/i.test(a.event) ? 'Tesla' : d ? devName(d) : a.name;
  const who = actWho(a.by_who);
  return `<div class="actrow"><span class="ic">${actIcon(a)}</span><div class="grow" style="min-width:0"><div><b>${esc(name)}</b> ${esc(a.event.toLowerCase())}</div>${who ? `<div class="small muted">${esc(who)}</div>` : ''}</div>
    <span class="small muted" style="white-space:nowrap">${esc(new Date(a.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span></div>`;
}
function viewActivity(params) {
  header('Activity log', { backBtn: true }); tabs('more');
  let f = params.get('show') || 'all', rows = [], done = false, busy = false;
  view().innerHTML = `<div class="chips" id="af" style="flex-wrap:wrap"></div><div id="al" style="display:flex;flex-direction:column;gap:14px"><div class="card muted">Loading…</div></div>`;
  const chips = () => { $('#af').innerHTML = ACT_FILTERS.map(([k, l]) => `<button class="chip" data-af="${k}" aria-pressed="${f === k}">${l}</button>`).join('');
    $$('[data-af]').forEach(b => b.onclick = () => { f = b.dataset.af; history.replaceState(history.state, '', f === 'all' ? '/activity' : `/activity?show=${f}`); rows = []; done = false; chips(); more(); }); };
  const query = () => {
    let q = sb.from('ha_activity').select('*').order('at', { ascending: false }).limit(100);
    if (f === 'doors') q = q.or('kind.in.(lock,cover),and(kind.eq.binary_sensor,event.in.(Opened,Closed))');
    if (f === 'lights') q = q.in('kind', ['light', 'switch', 'scene']);
    if (f === 'climate') q = q.eq('kind', 'climate');
    if (f === 'tesla') q = q.in('event', ['Plugged in', 'Unplugged']);
    if (rows.length) q = q.lt('at', rows[rows.length - 1].at);
    return q;
  };
  const draw = () => {
    const el = $('#al'); if (!el) return;
    const days = new Map();
    for (const a of rows) { const k = new Date(a.at).toDateString(); if (!days.has(k)) days.set(k, []); days.get(k).push(a); }
    el.innerHTML = rows.length ? [...days].map(([k, list]) => `<section class="hsec"><div class="lab">${esc(dayName(new Date(k)))}</div><div class="card" style="padding:2px 14px">${list.map(actRow).join('')}</div></section>`).join('')
        + (done ? '<p class="center small muted">That\'s everything (the log keeps 6 months).</p>' : '<button class="btn" id="amore">Show older</button>')
      : '<div class="card muted">Nothing here yet. Door, garage, light and thermostat changes show up as they happen.</div>';
    const m = $('#amore'); if (m) m.onclick = more;
  };
  const more = async () => {
    if (busy) return; busy = true;
    const { data, error } = await query();
    busy = false;
    if (error) { $('#al').innerHTML = `<div class="card">${/ha_activity/.test(error.message) ? 'The activity log isn\'t set up yet — run supabase/013_history_activity.sql in Supabase and update the bridge to 0.7.0.' : esc(error.message)}</div>`; return; }
    rows.push(...data); if (data.length < 100) done = true; draw();
  };
  chips(); more();
}
const dayName = d => { const t = new Date(); t.setHours(0, 0, 0, 0); const x = new Date(d); x.setHours(0, 0, 0, 0); const diff = Math.round((t - x) / 86400e3);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : x.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }); };

// ---- Energy (Sense) ----
const kw = w => isNaN(w) ? '–' : w >= 1000 ? `${(w / 1000).toFixed(w >= 10000 ? 0 : 1)} kW` : `${Math.round(w)} W`;
function kwhOf(d) { if (!d) return NaN; const v = parseFloat(d.state), u = String(d.unit || d.attributes?.unit_of_measurement || ''); return /^mwh$/i.test(u) ? v * 1000 : /^wh$/i.test(u) ? v / 1000 : v; }
function watts(d) { if (!d) return NaN; let v = parseFloat(d.state); if (/kw/i.test(d.unit || d.attributes?.unit_of_measurement || '')) v *= 1000; return v; }
// SolarEdge Modbus gives each inverter's lifetime kWh; today = now minus the first reading saved since midnight.
const solarBase = { day: '', at: 0, base: {}, last: {} };
function modbusInverters() {
  const M = shownDevices().filter(d => d.platform === 'solaredge_modbus' && !/meter|batter|storage/i.test(d.entity_id + ' ' + d.device_name));
  const by = new Map();
  for (const d of M) { const k = d.device_name || d.entity_id; if (!by.has(k)) by.set(k, {}); const g = by.get(k);
    if (d.device_class === 'power' && !g.power) g.power = d; if (d.device_class === 'energy' && !g.energy) g.energy = d; }
  return [...by.entries()].map(([name, g]) => ({ name, ...g })).filter(g => g.power || g.energy).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function refreshSolarBase(inv, redraw) {
  const day = new Date().toDateString();
  if (solarBase.day !== day) { solarBase.day = day; solarBase.base = {}; solarBase.last = {}; solarBase.at = 0; }
  if (!sb || Date.now() - solarBase.at < 5 * 60e3) return;
  solarBase.at = Date.now();
  const since = new Date(); since.setHours(0, 0, 0, 0);
  Promise.all(inv.filter(g => g.energy).map(async g => {
    const { data } = await sb.rpc('ha_series', { p_entity: g.energy.entity_id, p_since: since.toISOString(), p_bucket_minutes: 10 });
    if (data?.length) { const u = { state: 0, unit: g.energy.unit }; u.state = data[0].lo; solarBase.base[g.energy.entity_id] = kwhOf(u); u.state = Math.max(...data.map(r => r.hi)); solarBase.last[g.energy.entity_id] = kwhOf(u); }
  })).then(() => redraw && redraw()).catch(() => {});
}
function modbusSolar(redraw) {
  const inv = modbusInverters(); if (!inv.length) return null;
  refreshSolarBase(inv, redraw);
  const W = g => { const w = watts(g.power); return isNaN(w) ? 0 : w; };   // inverters sleep at night
  const life = g => { const k = kwhOf(g.energy); return isNaN(k) ? solarBase.last[g.energy?.entity_id] : k; };
  const today = g => { const b = solarBase.base[g.energy?.entity_id], l = life(g); return b == null || l == null || isNaN(l) ? NaN : Math.max(0, l - b); };
  const per = inv.map(g => ({ name: g.name, d: g.power || g.energy, w: W(g), kwh: today(g) }));
  const sum = a => a.reduce((t, v) => t + v, 0);
  const lifeAll = inv.every(g => g.energy && !isNaN(life(g))) ? sum(inv.map(life)) : NaN;
  const todayAll = per.every(p => !isNaN(p.kwh)) ? sum(per.map(p => p.kwh)) : NaN;
  const first = inv.find(g => g.power)?.power || inv[0].energy;
  return { solar: { entity_id: first.entity_id, platform: 'solaredge_modbus', state: String(sum(per.map(p => p.w))), unit: 'W' },
    solarToday: isNaN(todayAll) ? null : { state: String(todayAll), unit: 'kWh' },
    solarLife: isNaN(lifeAll) ? null : { state: String(lifeAll), unit: 'kWh' }, inverters: per };
}
function energyState(redraw) {
  const E = shownDevices().filter(d => d.platform === 'sense');
  const SE = shownDevices().filter(d => d.platform === 'solaredge');
  const MB = modbusSolar(redraw);
  if (!E.length && !SE.length && !MB) return null;
  // SolarEdge (cloud): production now and today
  const sePower = SE.find(d => d.device_class === 'power' && /current_power|power$/i.test(d.entity_id) && !/consumption|grid|import|export|storage|battery/i.test(d.entity_id)) || SE.find(d => d.device_class === 'power');
  const seToday = SE.find(d => d.device_class === 'energy' && /today|energy_this_day|_day/i.test(d.entity_id));
  const seLife = SE.find(d => d.device_class === 'energy' && /lifetime/i.test(d.entity_id));
  const power = E.filter(d => d.device_class === 'power'), energy = E.filter(d => d.device_class === 'energy');
  const isMain = d => /energy_usage|active_usage|^sensor\.energy$|usage$/i.test(d.entity_id) && !/production/i.test(d.entity_id);
  const main = power.find(isMain) || power.slice().sort((a, b) => watts(b) - watts(a))[0];
  const solar = power.find(d => /production/i.test(d.entity_id));
  const today = energy.find(d => /daily_usage|daily_energy$|today/i.test(d.entity_id) && (d.device_name === main?.device_name)) || energy.find(d => /daily_usage/i.test(d.entity_id));
  const devs = power.filter(d => d !== main && d !== solar && d.device_name !== main?.device_name).map(d => ({ d, w: watts(d),
    kwh: parseFloat(energy.find(x => x.device_name === d.device_name && /daily/i.test(x.entity_id))?.state) })).sort((a, b) => (b.w || 0) - (a.w || 0));
  if (MB) return { main, solar: MB.solar, solarToday: MB.solarToday, solarLife: MB.solarLife, inverters: MB.inverters, today, devs };
  return { main, solar: solar || sePower, solarToday: seToday, solarLife: seLife, today, devs };
}
function energyTile() {
  const e = energyState(); if (!e) return '';
  if (!e.main) return e.solar ? `<a class="card gtile etile" href="/energy"><span class="tmain"><span class="gico">☀️</span><span class="grow"><b>Solar ${esc(kw(watts(e.solar)))}</b>${e.solarToday ? ` <span class="small muted">· ${esc(kwhOf(e.solarToday).toFixed(1))} kWh today</span>` : ''}</span><span class="muted">›</span></span></a>` : '';
  const sun = e.solar && watts(e.solar) > 20 ? ` · ☀️ ${kw(watts(e.solar))}` : '';
  const top = e.devs.filter(x => x.w > 50).slice(0, 2).map(x => `${devName(x.d).replace(/ power$/i, '')} ${kw(x.w)}`).join(', ');
  return `<a class="card gtile etile" href="/energy"><span class="tmain"><span class="gico">⚡</span><span class="grow" style="min-width:0;text-align:left"><b>Using ${esc(kw(watts(e.main)))}</b>${e.today ? ` <span class="small muted">· ${esc(kwhOf(e.today).toFixed(1))} kWh today</span>` : ''}
    ${sun ? `<span class="small" style="color:#b7791f;font-weight:600">${esc(sun)}</span>` : ''}${top ? `<br><span class="small muted">${esc(top)}</span>` : ''}</span><span class="muted">›</span></span></a>`;
}
function viewEnergy() {
  header('Energy', { backBtn: true }); tabs('home');
  view().innerHTML = '<div id="ev" style="display:flex;flex-direction:column;gap:14px"></div>';
  const draw = () => {
    const el = $('#ev'); if (!el) return;
    const e = energyState(draw);
    if (!e) { el.innerHTML = '<div class="card muted">Sense / SolarEdge aren\'t in the app yet. Update the bridge to 0.9.3.</div>'; return; }
    if (!e.main) e.main = e.solar;
    const on = e.devs.filter(x => x.w > 5), off = e.devs.filter(x => !(x.w > 5));
    const row = x => `<div class="devrow tapable" data-hist="${esc(x.d.entity_id)}"><span class="ic">${x.w > 5 ? '🟢' : '⚪'}</span><div class="grow"><div class="nm">${esc(devName(x.d).replace(/ power$/i, ''))}</div>${isNaN(x.kwh) ? '' : `<div class="small muted">${x.kwh.toFixed(2)} kWh today</div>`}</div><span class="val">${esc(kw(x.w))}</span></div>`;
    el.innerHTML = `<div class="card whero tapable" data-hist="${esc(e.main.entity_id)}"><div class="wbig">${esc(kw(watts(e.main)))}</div><div class="grow"><b>Using right now</b>
        ${e.today ? `<div>${esc(kwhOf(e.today).toFixed(1))} kWh so far today</div>` : ''}<div class="small muted">from Sense · updates every 30 s · tap for history</div></div></div>
      ${e.solar ? `<div class="card whero tapable" data-hist="${esc(e.solar.entity_id)}" style="border-color:#e0b04a"><div class="wbig" style="color:#b7791f">${esc(kw(watts(e.solar)))}</div><div class="grow"><b>☀️ Solar making now</b>
        ${e.solarToday ? `<div>${esc(kwhOf(e.solarToday).toFixed(1))} kWh today</div>` : ''}${e.solarLife ? `<div class="small muted">${esc(Math.round(kwhOf(e.solarLife)).toLocaleString())} kWh lifetime</div>` : ''}
        ${e.inverters && e.inverters.length > 1 ? e.inverters.map(i => `<div class="small">${esc(i.name)}: <b>${esc(kw(i.w))}</b>${isNaN(i.kwh) ? '' : ` · ${esc(i.kwh.toFixed(1))} kWh today`}</div>`).join('') : ''}
        <div class="small muted">${e.solar.platform === 'solaredge_modbus' ? 'from the inverters (local) · updates every 30 s' : e.solar.platform === 'solaredge' ? 'from SolarEdge · updates about every 15 min' : 'from Sense'}</div></div></div>` : ''}
      ${on.length ? `<section class="hsec"><div class="lab">Running now</div><div class="card" style="padding:2px 14px"><div class="list">${on.map(row).join('')}</div></div></section>` : ''}
      ${off.length ? `<details class="card"><summary class="lab" style="cursor:pointer">Off (${off.length})</summary><div class="list">${off.map(row).join('')}</div></details>` : ''}`;
    wireHistory(el);
  };
  draw(); S.cleanup = pollDevices(draw, 30000);
}

// ---- Watt Check: measure one device from Sense's whole-house reading ----
// The house is read for a few seconds, the device goes on, then off. The jump up and the drop back
// should match; if they don't, something else in the house changed during the test and we say so.
const WATT_CATS = [
  { k: 'light', label: '💡 Light(s)', hrs: 5 }, { k: 'heater', label: '🔥 Space heater', hrs: 6 }, { k: 'fan', label: '🌀 Fan', hrs: 8 },
  { k: 'tv', label: '📺 TV / electronics', hrs: 4 }, { k: 'kitchen', label: '🍞 Toaster / kitchen', hrs: 0.25 }, { k: 'hair', label: '💨 Hair dryer', hrs: 0.25 },
  { k: 'tool', label: '🛠️ Power tool', hrs: 0.5 }, { k: 'vacuum', label: '🧹 Vacuum', hrs: 0.25 }, { k: 'other', label: '❓ Something else', hrs: 1 },
];
const wattCat = k => WATT_CATS.find(c => c.k === k) || WATT_CATS[WATT_CATS.length - 1];
function wattRate() { try { const v = parseFloat(localStorage.getItem('wattRate')); return v > 0 && v < 2 ? v : 0.20; } catch { return 0.20; } }
const wattMonth = (w, hrs) => w / 1000 * hrs * 30.4 * wattRate();
const money = v => v < 1 ? `${Math.max(0, Math.round(v * 100))}¢` : `$${v.toFixed(v < 100 ? 2 : 0)}`;
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const verAtLeast = (v, min) => { const a = String(v || '0').split('.').map(Number), b = min.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; } return true; };
function senseMain() { const m = energyState()?.main; return m && m.platform === 'sense' ? m : null; }

function viewWattCheck() {
  header('Watt Check', { backBtn: true }); tabs('more');
  view().innerHTML = '<div id="wv" style="display:flex;flex-direction:column;gap:14px"></div>';
  const main = senseMain();
  const el = () => $('#wv');
  if (!main) { el().innerHTML = '<div class="card muted">Watt Check uses the Sense energy monitor, and Sense isn\'t in the app yet.</div>'; return; }
  if (!canControl()) { el().innerHTML = '<div class="card muted">Ask an admin to turn on <b>Use switches</b> for you (More → Family members) to run Watt Check.</div>'; return; }

  const W = { step: 'pick', cat: null, name: '', hrs: null, phase: null, phaseAt: 0, levels: {}, spread: {}, samples: [], offset: null, firstNow: null, live: false, err: '' };
  let poll = null, saved = null;
  const PHASE = { base: { settle: 0, min: 10e3 }, on: { settle: 2500, min: 12e3 }, off: { settle: 2500, min: 12e3 } };

  const send = mode => sb.from('ha_commands').insert({ entity_id: main.entity_id, action: 'watt_check', payload: { mode } }).then(({ error }) => { if (error) throw error; });
  const qualifying = () => W.offset == null ? [] : W.samples.filter(([t]) => t + W.offset >= W.phaseAt + PHASE[W.phase].settle).map(s => s[1]);
  const gap = () => { const s = W.samples.slice(-12); if (s.length < 3) return null; const d = []; for (let i = 1; i < s.length; i++) d.push(s[i][0] - s[i - 1][0]); return Math.round(median(d) / 1000); };

  async function pull() {
    if (!W.phase || document.visibilityState !== 'visible') return;
    const { data, error } = await sb.from('ha_bridge_status').select('watt').eq('id', 1).maybeSingle();
    if (error) { if (/watt/.test(error.message)) stop('The database isn\'t set up for Watt Check yet — run supabase/015_watt_check.sql in Supabase.'); return; }
    const w = data?.watt;
    if (!w || w.entity !== main.entity_id) return;
    if (W.firstNow == null) { W.firstNow = w.now; return; }       // skip whatever was left from an earlier check
    if (w.now === W.firstNow && !W.live) return;
    W.live = true;
    if (w.done) { if (w.done === 'timed out') send('start').catch(() => {}); return; }
    const off = Date.now() - w.now; W.offset = W.offset == null ? off : Math.min(W.offset, off);
    W.samples = w.samples || [];
  }
  function tick() {
    if (!W.phase) return;
    const q = qualifying(), el2 = Date.now() - W.phaseAt;
    const done = (q.length >= 3 && el2 >= PHASE[W.phase].min) || (q.length >= 2 && el2 >= 60e3);
    if (done) {
      W.levels[W.phase] = median(q); W.spread[W.phase] = Math.max(...q) - Math.min(...q);
      const was = W.phase; W.phase = null;
      W.step = was === 'base' ? 'turnon' : was === 'on' ? 'turnoff' : 'result';
      if (W.step === 'result') { send('stop').catch(() => {}); clearInterval(poll); poll = null; }
    } else if (el2 > 150e3) {
      return stop(W.live ? 'Sense isn\'t sending new readings fast enough right now. Try again in a few minutes.'
        : 'No answer from the house. Make sure the McDonald Home Bridge is updated to 1.0.4 and running.');
    }
    draw();
  }
  function startPhase(p) {
    W.phase = p; W.phaseAt = Date.now(); W.step = p;
    send('start').catch(e => stop(/check constraint|watt_check|Unknown/i.test(e.message) ? 'The database isn\'t set up for Watt Check yet — run supabase/015_watt_check.sql in Supabase.' : e.message));
    if (!poll) poll = setInterval(() => pull().catch(() => {}).finally(tick), 1000);
    draw();
  }
  function stop(msg) {
    if (W.phase || W.step !== 'pick') send('stop').catch(() => {});
    clearInterval(poll); poll = null; W.phase = null; W.err = msg || ''; W.step = 'pick'; W.levels = {}; W.firstNow = null; W.live = false; W.samples = [];
    draw();
  }
  S.cleanup = () => { if (poll || W.phase) send('stop').catch(() => {}); clearInterval(poll); poll = null; W.phase = null; };

  function result() {
    const { base, on, off } = W.levels;
    const up = on - base, down = on - off, avg = (up + down) / 2;
    const noise = Math.max(W.spread.base || 0, W.spread.on || 0, W.spread.off || 0);
    const tol = Math.max(25, 0.2 * Math.max(Math.abs(up), Math.abs(down)), noise);
    if (up < 10 && down < 10) return { kind: 'small', up, down };
    if (up > 0 && down > 0 && Math.abs(up - down) <= tol) return { kind: 'good', w: avg, up, down, rough: noise > 0.3 * avg };
    return { kind: 'mismatch', up, down, guess: Math.min(...[up, down].filter(v => v > 0)) };
  }

  async function loadSaved() {
    const { data, error } = await sb.from('watt_checks').select('*').order('at', { ascending: false }).limit(50);
    saved = error ? [] : data; if (W.step === 'pick') draw();
  }

  const big = (n, sub) => `<div class="card whero"><div class="wbig">${esc(n)}</div><div class="grow">${sub}</div></div>`;
  const nowW = () => W.samples.length ? kw(W.samples[W.samples.length - 1][1]) : kw(watts(main));
  const progress = () => { const q = W.offset == null ? 0 : qualifying().length; const g = gap();
    return `<div class="small muted">${W.live ? `Reading ${Math.min(q, 3)} of 3${g ? ` · Sense sends one about every ${g} s` : ''}` : 'Waking up the house…'}</div>`; };
  const cancelBtn = '<button class="btn" id="wCancel">Cancel</button>';

  function draw() {
    const box = el(); if (!box) return;
    const c = W.cat && wattCat(W.cat), label = W.name || c?.label.replace(/^\S+\s/, '') || 'the device';
    if (W.step === 'pick') {
      const old = S.bridge?.version && !verAtLeast(S.bridge.version, '1.0.4');
      box.innerHTML = `${W.err ? `<div class="card" style="border-color:#d9822b"><b>That didn't work.</b> ${esc(W.err)}</div>` : ''}
        ${old ? `<div class="card" style="border-color:#d9822b">Update the McDonald Home Bridge to 1.0.4 first (Home Assistant → Settings → Apps → McDonald Home Bridge → Update).</div>` : ''}
        <div class="card"><h2>What are you checking?</h2>
          <div class="chips" style="flex-wrap:wrap">${WATT_CATS.map(x => `<button type="button" class="chip" data-wc="${x.k}" aria-pressed="${W.cat === x.k}">${esc(x.label)}</button>`).join('')}</div>
          <label class="f" style="margin-top:10px">Name (optional)<input id="wName" placeholder="e.g. Shop lights" value="${esc(W.name)}" autocomplete="off"></label>
          <button class="btn primary" id="wStart" style="margin-top:12px;width:100%" ${W.cat ? '' : 'disabled'}>Start</button></div>
        <div class="card small muted">Best for things you can switch on and off by hand: lights, heaters, fans, tools. Fridges, freezers, the boiler, the Tesla charger and anything that cycles on its own won't measure well — and if one of them kicks on during the test, the app will tell you to try again. The shop subpanel isn't on Sense, so things out there won't show up.</div>
        ${saved == null ? '' : saved.length ? `<section class="hsec"><div class="lab">Saved checks</div><div class="card" style="padding:2px 14px"><div class="list">${saved.map(r => `<div class="devrow"><div class="grow"><div class="nm">${esc(r.name || r.category)}</div><div class="small muted">${esc(r.name ? r.category + ' · ' : '')}${r.hours_per_day ? `${esc(String(r.hours_per_day))} h/day ≈ ${esc(money(wattMonth(r.watts, r.hours_per_day)))}/month · ` : ''}${esc(relTime(r.at))}</div></div><span class="val">${esc(kw(r.watts))}</span><button class="btn sm" data-wdel="${r.id}" aria-label="Delete">✕</button></div>`).join('')}</div></div></section>` : ''}
        <div class="card"><label class="f">Electric rate ($ per kWh)<input id="wRate" type="number" step="0.01" min="0.01" max="1.99" inputmode="decimal" value="${wattRate().toFixed(2)}"></label><div class="small muted">Used for the cost estimates. Your PGE bill shows the rate per kWh.</div></div>`;
      box.querySelectorAll('[data-wc]').forEach(b => b.onclick = () => { W.cat = b.dataset.wc; W.name = $('#wName').value.trim(); W.err = ''; draw(); });
      $('#wName').oninput = e => { W.name = e.target.value.trim(); };
      $('#wRate').onchange = e => { const v = parseFloat(e.target.value); if (v > 0 && v < 2) { try { localStorage.setItem('wattRate', String(v)); } catch {} draw(); } };
      $('#wStart').onclick = () => { W.err = ''; W.levels = {}; W.samples = []; W.firstNow = null; W.live = false; W.offset = null; startPhase('base'); };
      box.querySelectorAll('[data-wdel]').forEach(b => b.onclick = async () => { if (!confirm('Delete this saved check?')) return; await run(sb.from('watt_checks').delete().eq('id', b.dataset.wdel)); saved = saved.filter(r => String(r.id) !== b.dataset.wdel); draw(); });
    } else if (W.step === 'base') {
      box.innerHTML = big(nowW(), `<b>Measuring the house…</b><div>Leave ${esc(label)} <b>off</b> for now.</div>${progress()}`) + cancelBtn;
    } else if (W.step === 'turnon') {
      box.innerHTML = big('ON', `<b>Turn ${esc(label)} on now.</b><div>Then tap the button.</div><div class="small muted">House was using ${esc(kw(W.levels.base))}</div>`)
        + `<button class="btn primary" id="wNext" style="width:100%;min-height:56px;font-size:18px">It's on</button>${cancelBtn}`;
    } else if (W.step === 'on') {
      box.innerHTML = big(nowW(), `<b>Measuring…</b><div>Leave it <b>on</b>.</div>${progress()}`) + cancelBtn;
    } else if (W.step === 'turnoff') {
      box.innerHTML = big('OFF', `<b>Now turn ${esc(label)} off.</b><div>Then tap the button.</div><div class="small muted">With it on: ${esc(kw(W.levels.on))}</div>`)
        + `<button class="btn primary" id="wNext" style="width:100%;min-height:56px;font-size:18px">It's off</button>${cancelBtn}`;
    } else if (W.step === 'off') {
      box.innerHTML = big(nowW(), `<b>Measuring…</b><div>Leave it <b>off</b>.</div>${progress()}`) + cancelBtn;
    } else if (W.step === 'result') {
      const r = result(), hrs = W.hrs ?? c.hrs;
      const nums = `<div class="small muted">House: ${esc(kw(W.levels.base))} → ${esc(kw(W.levels.on))} with it on → ${esc(kw(W.levels.off))} off again</div>`;
      const cost = w => `<div class="card"><label class="f">Hours a day it's on<input id="wHrs" type="number" step="0.25" min="0" max="24" inputmode="decimal" value="${hrs}"></label>
        <div style="margin-top:8px"><b>${esc(money(wattMonth(w, hrs)))}</b> a month · ${esc(money(wattMonth(w, hrs) * 12))} a year <span class="small muted">at $${wattRate().toFixed(2)}/kWh</span></div></div>`;
      if (r.kind === 'good') box.innerHTML = big(kw(r.w), `<b>${esc(label)}</b><div>${r.rough ? 'Rough reading — the house was a little busy.' : 'Up and back down matched.'}</div>${nums}`)
        + cost(r.w) + `<div class="row"><button class="btn primary" id="wSave">Save</button><button class="btn" id="wAgain">Check another</button></div>`;
      else if (r.kind === 'small') box.innerHTML = big('< 10 W', `<b>Too small to see</b><div>Sense couldn't pick it out of the whole house. A Kasa plug with energy monitoring would measure it exactly.</div>${nums}`)
        + `<button class="btn" id="wAgain">Check another</button>`;
      else box.innerHTML = `<div class="card" style="border-color:#d9822b"><b>Something else in the house changed during the test.</b>
          <div>Going on it jumped ${esc(kw(r.up))}; going off it dropped ${esc(kw(r.down))}. Those should match.</div>${nums}
          <div class="small muted" style="margin-top:6px">Probably the freezer, boiler pump or another device cycling. Try again${r.guess > 0 ? ` — or save the lower number (${esc(kw(r.guess))}) as a rough guess` : ''}.</div></div>
        <div class="row"><button class="btn primary" id="wRetry">Try again</button>${r.guess > 0 ? '<button class="btn" id="wSave">Save rough guess</button>' : ''}<button class="btn" id="wAgain">Check another</button></div>`;
      const h = $('#wHrs'); if (h) h.onchange = () => { const v = parseFloat(h.value); if (v >= 0 && v <= 24) { W.hrs = v; draw(); } };
      const sv = $('#wSave'); if (sv) sv.onclick = async () => {
        const w = r.kind === 'good' ? r.w : r.guess;
        try { await run(sb.from('watt_checks').insert({ category: c.label.replace(/^\S+\s/, ''), name: W.name, watts: Math.round(w), hours_per_day: W.hrs ?? c.hrs })); }
        catch { return; }
        toast('Saved'); W.step = 'pick'; W.hrs = null; loadSaved(); draw();
      };
      const rt = $('#wRetry'); if (rt) rt.onclick = () => { W.levels = {}; W.samples = []; W.firstNow = null; W.live = false; W.offset = null; startPhase('base'); };
      const ag = $('#wAgain'); if (ag) ag.onclick = () => { W.step = 'pick'; W.cat = null; W.name = ''; W.hrs = null; draw(); };
    }
    const nx = $('#wNext'); if (nx) nx.onclick = () => startPhase(W.step === 'turnon' ? 'on' : 'off');
    const cn = $('#wCancel'); if (cn) cn.onclick = () => stop();
  }
  draw(); loadSaved();
}

// ---- Alert settings (on/off helpers like "Boiler alerts" and "Solar alerts") ----
function viewAlerts() {
  header('Alert settings', { backBtn: true }); tabs('more');
  view().innerHTML = '<div id="alv" style="display:flex;flex-direction:column;gap:14px"></div>';
  const draw = () => {
    const el = $('#alv'); if (!el) return;
    const list = settingSwitches().sort((a, b) => devName(a).localeCompare(devName(b)));
    el.innerHTML = list.length ? `<div class="card" style="padding:2px 14px"><div class="list">${list.map(d => devRow(d, false)).join('')}</div></div>
      <p class="small muted" style="margin:0">Turn one off to pause those phone alerts (for example, boiler alerts in summer). Thermostat cold/hot limits are set on the thermostat itself.</p>`
      : '<div class="card muted">No alert switches yet.</div>';
    wireDevices(el, draw);
  };
  draw(); S.cleanup = pollDevices(draw, 15000);
}

// ---- Sprinklers (Rachio) ----
function viewSprinklers() {
  header('Sprinklers', { backBtn: true }); tabs('more');
  view().innerHTML = '<div id="spv" style="display:flex;flex-direction:column;gap:14px"></div>';
  const draw = () => {
    const el = $('#spv'); if (!el) return;
    const all = shownDevices().filter(isSprinkler);
    const zones = all.filter(d => d.kind === 'switch' && !/standby|rain|schedule/i.test(devName(d) + d.entity_id));
    const other = all.filter(d => !zones.includes(d));
    const on = zones.filter(d => d.state === 'on');
    el.innerHTML = all.length ? `${on.length ? `<div class="card" style="border-color:var(--brand)">💧 <b>Watering now:</b> ${esc(on.map(devName).join(', '))}</div>` : ''}
      <section class="hsec"><div class="lab">Zones</div><div class="card" style="padding:2px 14px"><div class="list">${zones.map(d => devRow(d, false)).join('') || '<p class="small muted">No zones found.</p>'}</div></div>
        <p class="small muted" style="margin:0">Turning a zone on runs it for Rachio's default time; turn it off to stop early.</p></section>
      ${other.length ? `<section class="hsec"><div class="lab">Controller</div><div class="card" style="padding:2px 14px"><div class="list">${other.map(d => devRow(d, false)).join('')}</div></div></section>` : ''}`
      : '<div class="card muted">Rachio isn\'t in the app yet.</div>';
    wireDevices(el, draw);
  };
  draw(); S.cleanup = pollDevices(draw, 10000);
}

// ---- Generator (Generac Mobile Link) ----
const genDevices = () => shownDevices().filter(d => d.platform === 'generac');
const genLabel = d => d.display_name || String(d.entity_id).replace(/^.*?generac_\d+_?/i, '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()).trim() || 'Generator';
function genState() {
  const G = genDevices(); if (!G.length) return null;
  const status = G.find(d => d.kind === 'sensor' && /_status$/.test(d.entity_id)) || G.find(d => d.kind === 'sensor' && /status/.test(d.entity_id));
  const batt = G.find(d => d.kind === 'sensor' && /batter/.test(d.entity_id));
  const warn = G.filter(d => d.kind === 'binary_sensor' && /warning|alarm|fault|maintenance/.test(d.entity_id) && d.state === 'on');
  const st = String(status?.state || 'unknown'), low = st.toLowerCase(), v = parseFloat(batt?.state);
  // Mobile Link's "show warning" flag is usually a maintenance reminder; real faults come through the status
  const cls = /warning|alarm|fault|communication|stopped|^off/.test(low) || v < 12.2 ? 'bad' : /running|exercis/.test(low) ? 'run' : warn.length ? 'due' : /ready/.test(low) ? 'ok' : '';
  return { G, status, batt, warn, st, v, cls };
}
function genTile() {
  const g = genState(); if (!g) return '';
  const icon = g.cls === 'run' ? '⚡' : g.cls === 'bad' ? '⚠️' : g.cls === 'due' ? '🔧' : '🔌';
  return `<div class="card gtile ${g.cls}"><button class="tmain" id="genOpen"><span class="gico">${icon}</span>
    <span class="grow" style="min-width:0;text-align:left"><b>Generator</b><br><span class="small">${esc(['unknown', 'unavailable'].includes(g.st) ? 'No report from Mobile Link' : g.st)}${isNaN(g.v) ? '' : ` · battery ${g.v.toFixed(1)} V`}</span>
      ${g.warn.length ? `<br><span class="small gwarn">🔧 Maintenance reminder — see the Mobile Link app</span>` : ''}</span><span class="muted">›</span></button></div>`;
}
function openGenerator() {
  const g = genState(); if (!g) return;
  const order = d => d === g.status ? 0 : d === g.batt ? 1 : d.kind === 'binary_sensor' ? 2 : 3;
  const rows = g.G.slice().sort((a, b) => order(a) - order(b)).map(d => devRow({ ...d, display_name: genLabel(d) }, false)).join('');
  const s = sheet(`<h3>Generator</h3><div class="card" style="padding:2px 14px"><div class="list">${rows}</div></div>
    <p class="small muted" style="margin:0">From Generac Mobile Link (updates every few minutes, needs the internet). You'll get a phone alert when it starts running, stops, has a warning, or the battery gets low. Tap the battery to see its history.</p>
    <button class="btn" id="gDone">Done</button>`);
  wireHistory(s); $('#gDone', s).onclick = closeSheet;
}

// ---- Tesla (the car, through Teslemetry) ----
function carName() { const d = carDevices().find(x => x.device_name); return d?.device_name || 'Tesla'; }
const carFind = (re, kinds) => carDevices().find(d => (!kinds || kinds.includes(d.kind)) && re.test(shortName(d)));
function carBattery() { return carDevices().find(d => d.kind === 'sensor' && d.device_class === 'battery' && /battery/i.test(shortName(d)) && !/range|heater/i.test(shortName(d))) || carDevices().find(d => d.kind === 'sensor' && d.device_class === 'battery'); }
function carRange() { return carFind(/^(estimate |ideal )?battery range$|^range$/i, ['sensor']) || carDevices().find(d => d.kind === 'sensor' && d.device_class === 'distance' && /range/i.test(shortName(d)) && !/ideal|estimate/i.test(shortName(d))); }
function viewTesla() {
  header('Tesla', { backBtn: true }); tabs('home');
  view().innerHTML = '<div id="tv" style="display:flex;flex-direction:column;gap:16px"></div>';
  const draw = () => {
    const el = $('#tv'); if (!el) return;
    const all = carDevices();
    if (!all.length) { el.innerHTML = '<div class="card muted">The car isn\'t in the app yet. Add Teslemetry in Home Assistant and give the car the Area <b>Garage</b>.</div>'; return; }
    const bat = carBattery(), rng = carRange(), wc = shownDevices().filter(d => d.platform === 'tesla_wall_connector');
    const pct = bat ? parseFloat(bat.state) : NaN;
    const ins = carFind(/inside temp/i, ['sensor']), lock = all.find(d => d.kind === 'lock' && /^lock$/i.test(shortName(d))) || all.find(d => d.kind === 'lock');
    const controls = all.filter(d => ['lock', 'cover', 'switch', 'climate', 'light'].includes(d.kind));
    const details = all.filter(d => ['sensor', 'binary_sensor'].includes(d.kind) && d !== bat && d !== rng).sort((a, b) => shortName(a).localeCompare(shortName(b)));
    const row = d => devRow({ ...d, display_name: d.display_name || shortName(d) }, false);
    el.innerHTML = `<div class="card whero" style="flex-wrap:wrap"><div class="wbig">${isNaN(pct) ? '—' : Math.round(pct) + '%'}</div>
        <div class="grow" style="display:flex;flex-direction:column;gap:2px"><b>${esc(carName())}</b>
          ${rng ? `<div>Range <b>${esc(devValue(rng).text)}</b></div>` : ''}
          ${wc.length ? `<div>${esc(teslaLine(wc))}</div>` : ''}
          ${ins ? `<div>Inside <b>${esc(devValue(ins).text)}</b>${lock ? ` · ${esc(devValue(lock).text.toLowerCase())}` : ''}</div>` : ''}
          ${bat ? `<div class="small muted">updated ${esc(relTime(bat.last_changed))}</div>` : ''}</div>
        ${isNaN(pct) ? '' : `<div class="batbar"><span style="width:${Math.max(2, Math.min(100, pct))}%"></span></div>`}</div>
      ${controls.length ? `<section class="hsec"><div class="lab">Controls</div><div class="card" style="padding:2px 14px"><div class="list">${controls.map(row).join('')}</div></div></section>` : ''}
      ${details.length ? `<details class="card"><summary class="lab" style="cursor:pointer">All readings (${details.length})</summary><div class="list">${details.map(row).join('')}</div></details>` : ''}`;
    wireDevices(el, draw);
  };
  draw();
  S.cleanup = pollDevices(draw, 15000);
  loadDevices().then(draw).catch(() => {});
}

// ---- Routines (checklists when the Tesla is unplugged / plugged in) ----
const CHECKS = [['boiler', 'Boiler'], ['door', 'Front door'], ['garage', 'Garage'], ['lights', 'Lights'], ['thermostat', 'Thermostat'],
  ['chickens', 'Chickens'], ['weather', 'Weather'], ['charge', 'Tesla charge']];
const routineById = id => (S.routines || []).find(r => r.id === id);
const todayKey = () => new Date().toLocaleDateString('en-CA');
function ticks(rt) { try { return JSON.parse(localStorage.getItem(`rt:${rt.id}:${todayKey()}`) || '[]'); } catch { return []; } }
function setTicks(rt, list) { try { localStorage.setItem(`rt:${rt.id}:${todayKey()}`, JSON.stringify(list)); } catch {} }
const findDev = (test, kinds) => shownDevices().filter(d => (!kinds || kinds.includes(d.kind)) && test(`${devName(d)} ${d.name} ${d.ha_area} ${d.entity_id}`.toLowerCase(), d));
const fmt12 = t => { const [h, m] = String(t || '').split(':').map(Number); if (isNaN(h)) return ''; return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; };
// one live line per automatic check: { icon, title, text, st: ok | warn | info }
function routineCheck(key, rt) {
  const leaving = rt.button === 'leave';
  const off = d => !d.state || d.state === 'unavailable' || d.state === 'unknown';
  if (key === 'boiler') {
    const b = findDev(t => /boiler/.test(t), ['sensor']).find(d => d.device_class === 'temperature') || findDev(t => /boiler/.test(t), ['sensor'])[0];
    if (!b) return null;
    const n = parseFloat(b.state);
    return { icon: '🔥', title: 'Boiler', text: off(b) ? 'No reading' : `${devValue(b).text}${b.last_changed ? ` · updated ${relTime(b.last_changed)}` : ''}${n < 170 ? ' — getting low' : ''}`, st: !isNaN(n) && n < 170 ? 'warn' : 'info' };
  }
  if (key === 'door') {
    const L = shownDevices().filter(d => d.kind === 'lock');
    if (!L.length) return null;
    const open = L.filter(d => d.state !== 'locked');
    return { icon: open.length ? '🔓' : '🔒', title: L.length > 1 ? 'Doors' : devName(L[0]), text: open.length ? open.map(d => L.length > 1 ? `${devName(d)}: ${devValue(d).text}` : devValue(d).text).join(' · ') : 'Locked', st: open.length ? 'warn' : 'ok' };
  }
  if (key === 'garage') {
    const G = shownDevices().filter(d => d.kind === 'cover');
    if (!G.length) return null;
    const open = G.filter(d => d.state !== 'closed');
    return { icon: '🚗', title: G.length > 1 ? 'Garage doors' : devName(G[0]), text: open.length ? `${open.map(d => devValue(d).text).join(', ')}${leaving ? ' — it should close once you pull out' : ''}` : 'Closed', st: open.length ? 'warn' : 'ok', btn: open.length && canUnlock() ? `<button class="btn sm" data-rclose="${esc(open[0].entity_id)}">Close</button>` : '' };
  }
  if (key === 'lights') {
    const on = shownDevices().filter(d => !isSprinkler(d) && (d.kind === 'light' || (d.kind === 'switch' && !/alert|heat|boiler|fan|circulat/i.test(devName(d)) && d.entity_id.startsWith('switch.') || d.kind === 'light'))).filter(d => d.state === 'on');
    const uniq = [...new Map(on.map(d => [d.entity_id, d])).values()];
    return { icon: '💡', title: 'Lights', text: uniq.length ? `${uniq.length} on: ${uniq.slice(0, 4).map(devName).join(', ')}${uniq.length > 4 ? '…' : ''}` : 'All off', st: uniq.length && leaving ? 'warn' : uniq.length ? 'info' : 'ok' };
  }
  if (key === 'thermostat') {
    const T = shownDevices().filter(d => d.kind === 'climate');
    if (!T.length) return null;
    const t = T[0];
    return { icon: '🌡️', title: devName(t), text: thermoText(t).text + (isEco(t) ? ' · Eco on' : ''), st: leaving ? (isEco(t) || t.state === 'off' ? 'ok' : 'info') : (isEco(t) ? 'warn' : 'ok') };
  }
  if (key === 'chickens') {
    const temp = findDev(t => /coop|chicken/.test(t), ['sensor']).find(d => d.device_class === 'temperature');
    const heat = findDev(t => /chicken|coop/.test(t) && /heat|lamp/.test(t), ['switch', 'light'])[0];
    if (!temp && !heat) return null;
    const n = temp ? parseFloat(temp.state) : NaN;
    return { icon: '🐔', title: 'Chickens', href: (S.heat || []).length ? '/heat' : '', text: [temp ? `Coop ${devValue(temp).text}` : '', heat ? `heat ${heat.state === 'on' ? 'on' : 'off'}` : ''].filter(Boolean).join(' · '), st: !isNaN(n) && n < (+(S.heat || [])[0]?.on_below || 35) && heat?.state !== 'on' ? 'warn' : 'ok' };
  }
  if (key === 'weather') {
    const ot = outdoorTemp(); if (!ot) return null;
    const n = parseFloat(ot.state);
    const rain = weatherDevices().find(d => /rain|precip/i.test(devName(d)) && /rate|hourly|event/i.test(devName(d)) && parseFloat(d.state) > 0);
    const tips = [n <= 34 ? 'freezing — check the chickens\' water' : n < 50 ? 'take a jacket' : '', rain ? 'raining now' : ''].filter(Boolean);
    return { icon: n <= 34 ? '🥶' : rain ? '🌧️' : '⛅', title: 'Weather', text: `${devValue(ot).text} outside${tips.length ? ' — ' + tips.join(', ') : ''}`, st: n <= 34 ? 'warn' : 'info' };
  }
  if (key === 'charge') {
    const W = shownDevices().filter(d => d.platform === 'tesla_wall_connector');
    const bat = carBattery(), rng = carRange();
    if (!W.length && !bat) return null;
    const car = [bat && !off(bat) ? `${Math.round(parseFloat(bat.state))}% charged` : '', rng && !off(rng) ? `${devValue(rng).text} range` : ''].filter(Boolean).join(' · ');
    return { icon: '⚡', title: 'Tesla', text: [car, W.length ? teslaLine(W, off) : ''].filter(Boolean).join(' · '), st: bat && parseFloat(bat.state) < 30 ? 'warn' : 'info' };
  }
  return null;
}
// "Plugged in · charging at 10.6 kW · 2.6 kWh this session" from the Wall Connector's sensors
function teslaLine(W, off = d => !d.state || ['unavailable', 'unknown'].includes(d.state)) {
  const plug = W.find(d => d.device_class === 'plug');
  const kwh = W.find(d => d.device_class === 'energy' && /session/i.test(devName(d))) || W.find(d => d.device_class === 'energy' && !/lifetime/i.test(devName(d)));
  const pw = W.find(d => d.device_class === 'power');
  let kw = pw && !off(pw) ? parseFloat(pw.state) : NaN;
  if (!isNaN(kw) && /^w$/i.test(pw.unit || '')) kw /= 1000;
  const parts = [plug ? (off(plug) ? 'Charger offline' : plug.state === 'on' ? 'Plugged in' : 'Unplugged') : ''];
  if (plug?.state === 'on' && !isNaN(kw)) parts.push(kw > 0.05 ? `charging at ${Math.round(kw * 10) / 10} kW` : 'done charging');
  if (kwh && !off(kwh) && parseFloat(kwh.state) > 0) parts.push(`${Math.round(parseFloat(kwh.state) * 10) / 10} kWh this session`);
  return parts.filter(Boolean).join(' · ');
}
function viewRoutines() {
  header('Routines', { backBtn: true }); tabs('more');
  const plug = shownDevices().find(d => d.platform === 'tesla_wall_connector' && d.device_class === 'plug');
  view().innerHTML = `<div class="card small">${plug ? `⚡ Tesla: <b>${esc(teslaLine(shownDevices().filter(d => d.platform === 'tesla_wall_connector')))}</b>` : '⚡ The Tesla Wall Connector isn\'t in the app yet. Add it in Home Assistant (Settings → Devices &amp; services → Tesla Wall Connector) and give it the Area <b>Garage</b>.'}</div>
    <div class="card" style="padding:4px 14px"><div class="list">${(S.routines || []).map(r => `<div class="locrow"><a href="/routine/${r.id}" class="grow" style="color:inherit;text-decoration:none"><div class="nm">${r.icon === 'moon' ? '🌙' : '🚗'} ${esc(r.name)}${r.enabled ? '' : ' <span class="muted small">(off)</span>'}</div>
      <div class="small muted">When the Tesla is ${r.trigger_to === 'off' ? 'unplugged' : 'plugged in'} · ${fmt12(r.start_time)}–${fmt12(r.end_time)}${(r.days || []).length < 7 ? ' · ' + (r.days || []).map(d => DAY_LETTERS[d]).join('') : ''}</div></a>
      ${S.me.is_admin ? `<a class="btn sm" href="/routine/${r.id}/edit">Edit</a>` : ''}</div>`).join('') || '<p class="muted small">No routines yet. Run supabase/012_routines.sql in Supabase.</p>'}</div></div>
    ${S.me.is_admin ? '<a class="btn" href="/routine/new/edit">＋ New routine</a>' : ''}`;
}
function viewRoutine(id) {
  const rt = routineById(id);
  if (!rt) { header('Routine', { backBtn: true }); tabs('home'); view().innerHTML = '<div class="card">That routine isn\'t here. <a href="/routines">See all routines</a></div>'; return; }
  header(rt.name, { backBtn: true, right: S.me.is_admin ? `<a class="hdr-link" href="/routine/${rt.id}/edit">Edit</a>` : '' }); tabs('home');
  view().innerHTML = '<div id="rv" style="display:flex;flex-direction:column;gap:14px"></div>';
  const draw = () => {
    const el = $('#rv'); if (!el) return;
    const t = ticks(rt), items = rt.items || [];
    const checks = (rt.checks || []).map(k => routineCheck(k, rt)).filter(Boolean);
    const done = items.filter(x => t.includes(x)).length;
    el.innerHTML = `${items.length ? `<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Don't forget</div><span class="small muted">${done} of ${items.length}</span></div>
        <div class="card" style="padding:2px 14px"><div class="list">${items.map((x, i) => `<button class="rtick ${t.includes(x) ? 'done' : ''}" data-tick="${i}"><span class="box">${t.includes(x) ? '✓' : ''}</span><span class="grow">${esc(x)}</span></button>`).join('')}</div></div></section>` : ''}
      ${checks.length ? `<section class="hsec"><div class="lab">Around the house</div><div class="card" style="padding:2px 14px"><div class="list">${checks.map(c => `<div class="rcheck ${c.st}"><span class="ic">${c.icon}</span><div class="grow" style="min-width:0"><div class="nm">${c.href ? `<a href="${c.href}" style="color:inherit">${esc(c.title)} ›</a>` : esc(c.title)}</div><div class="small">${esc(c.text)}</div></div>${c.btn || `<span class="rst">${c.st === 'ok' ? '✅' : c.st === 'warn' ? '⚠️' : ''}</span>`}</div>`).join('')}</div></div></section>` : ''}
      ${rt.button === 'leave' ? `<button class="btn primary" id="rgo">Leaving now — lock up, lights off, thermostat to Eco</button>` : rt.button === 'home' ? `<button class="btn primary" id="rgo">I'm home — thermostat out of Eco</button>` : ''}
      ${done === items.length && items.length ? '<p class="center small muted" style="margin:0">All set. Drive safe! 🚗</p>' : ''}`;
    $$('[data-tick]', el).forEach(b => b.onclick = () => { const x = items[+b.dataset.tick]; const cur = ticks(rt); setTicks(rt, cur.includes(x) ? cur.filter(y => y !== x) : [...cur, x]); draw(); });
    $$('[data-rclose]', el).forEach(b => b.onclick = async () => { const d = S.devices.find(x => x.entity_id === b.dataset.rclose); b.disabled = true; b.textContent = 'Closing…'; if (await sendCommand(d, 'close')) toast(`${devName(d)} closing`); await sleep(4000); await loadDevices().catch(() => {}); draw(); });
    const gb = $('#rgo');
    if (gb) gb.onclick = async () => {
      gb.disabled = true; const did = [];
      if (rt.button === 'leave') {
        if (canUnlock()) for (const d of shownDevices().filter(d => d.kind === 'lock' && d.state === 'unlocked')) if (await sendCommand(d, 'lock')) did.push(`${devName(d)} locked`);
        const on = shownDevices().filter(d => d.kind === 'light' && d.state === 'on' || (d.kind === 'switch' && d.state === 'on' && (S.scenes || []).some(sc => (sc.items || []).some(i => i.entity_id === d.entity_id))));
        if (canControl() && on.length && await sendRaw({ action: 'bulk_off', payload: { entity_ids: on.map(d => d.entity_id) } })) did.push(`${on.length} lights off`);
        for (const t of shownDevices().filter(d => d.kind === 'climate' && !isEco(d) && d.state !== 'off')) {
          const eco = (t.attributes?.preset_modes || []).find(p => /eco/i.test(p));
          if (canControl() && eco && await sendRaw({ entity_id: t.entity_id, action: 'climate_set', payload: { preset_mode: eco } })) did.push('thermostat on Eco');
        }
      } else {
        for (const t of shownDevices().filter(d => d.kind === 'climate' && isEco(d)))
          if (canControl() && await sendRaw({ entity_id: t.entity_id, action: 'climate_set', payload: { preset_mode: 'none' } })) did.push('thermostat back to normal');
      }
      toast(did.length ? did.join(' · ') : 'Everything was already set', 4000);
      await sleep(2500); await loadDevices().catch(() => {}); draw();
    };
  };
  draw();
  S.cleanup = pollDevices(draw, 8000);
  loadDevices().then(draw).catch(() => {});
}
function viewRoutineEdit(id) {
  if (!S.me.is_admin) { header('Routine', { backBtn: true }); view().innerHTML = '<div class="card">Only an admin can change routines.</div>'; return; }
  const isNew = id === 'new';
  const rt = isNew ? { name: '', icon: 'car', trigger_to: 'off', start_time: '05:00', end_time: '10:00', days: [0, 1, 2, 3, 4, 5, 6], items: [], checks: CHECKS.map(c => c[0]), button: 'leave', garage_nag: false, enabled: true, sort: (S.routines || []).length }
    : structuredClone(routineById(id) || {});
  if (!isNew && !rt.id) return go('/routines', true);
  header(isNew ? 'New routine' : 'Edit routine', { backBtn: true }); tabs('more');
  const plugs = shownDevices().filter(d => d.kind === 'binary_sensor' && d.device_class === 'plug');
  const hm = t => String(t || '').slice(0, 5);
  view().innerHTML = `<div class="card">
      <label class="lab" for="rn">Name</label><input id="rn" value="${esc(rt.name)}" maxlength="60" placeholder="Heading out">
      <label class="lab">Pops up when the Tesla is</label>
      <div class="chips"><button class="chip" data-tt="off" aria-pressed="${rt.trigger_to === 'off'}">Unplugged</button><button class="chip" data-tt="on" aria-pressed="${rt.trigger_to === 'on'}">Plugged in</button></div>
      ${plugs.length > 1 ? `<select id="rte"><option value="">Tesla Wall Connector</option>${plugs.map(d => `<option value="${esc(d.entity_id)}" ${rt.trigger_entity === d.entity_id ? 'selected' : ''}>${esc(devName(d))}</option>`).join('')}</select>` : ''}
      <label class="lab">Only between</label>
      <div class="row" style="gap:8px;flex-wrap:nowrap"><input type="time" id="rs" value="${hm(rt.start_time)}"><span>and</span><input type="time" id="re" value="${hm(rt.end_time)}"></div>
      <div class="chips" id="rdays">${DAY_LETTERS.map((l, i) => `<button class="chip day" data-day="${i}" aria-pressed="${(rt.days || []).includes(i)}">${l}</button>`).join('')}</div>
      <label class="lab" for="ri">Things to tick off (one per line)</label><textarea id="ri" rows="6">${esc((rt.items || []).join('\n'))}</textarea>
      <label class="lab">Show these automatically</label>
      <div class="chips" style="flex-wrap:wrap">${CHECKS.map(([k, l]) => `<button class="chip" data-ck="${k}" aria-pressed="${(rt.checks || []).includes(k)}">${l}</button>`).join('')}</div>
      <label class="lab">Button at the bottom</label>
      <div class="chips" style="flex-wrap:wrap"><button class="chip" data-bt="leave" aria-pressed="${rt.button === 'leave'}">Leaving now</button><button class="chip" data-bt="home" aria-pressed="${rt.button === 'home'}">I'm home</button><button class="chip" data-bt="" aria-pressed="${!rt.button}">None</button></div>
      <label class="chk"><input type="checkbox" id="rg" ${rt.garage_nag ? 'checked' : ''}> Alert me if the garage is still open 5 minutes later</label>
      <label class="chk"><input type="checkbox" id="ren" ${rt.enabled ? 'checked' : ''}> On</label>
      <button class="btn primary" id="rsave">Save</button>
      ${isNew ? '' : '<button class="btn danger" id="rdel">Delete routine</button>'}</div>`;
  const pick = (sel, attr, set) => $$(sel).forEach(b => b.onclick = () => { set(b.dataset[attr]); $$(sel).forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
  pick('[data-tt]', 'tt', v => rt.trigger_to = v);
  pick('[data-bt]', 'bt', v => rt.button = v || null);
  $$('[data-day]').forEach(b => b.onclick = () => { const d = +b.dataset.day, s = new Set(rt.days || []); s.has(d) ? s.delete(d) : s.add(d); if (!s.size) return toast('Pick at least one day'); rt.days = [...s].sort(); b.setAttribute('aria-pressed', String(s.has(d))); });
  $$('[data-ck]').forEach(b => b.onclick = () => { const k = b.dataset.ck, s = new Set(rt.checks || []); s.has(k) ? s.delete(k) : s.add(k); rt.checks = CHECKS.map(c => c[0]).filter(c => s.has(c)); b.setAttribute('aria-pressed', String(s.has(k))); });
  $('#rsave').onclick = async () => {
    const row = { name: $('#rn').value.trim(), icon: rt.trigger_to === 'on' ? 'moon' : 'car', trigger_to: rt.trigger_to, trigger_entity: $('#rte')?.value || rt.trigger_entity || null,
      start_time: $('#rs').value || '00:00', end_time: $('#re').value || '23:59', days: rt.days, items: $('#ri').value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 30),
      checks: rt.checks, button: rt.button || null, garage_nag: $('#rg').checked, enabled: $('#ren').checked, sort: rt.sort ?? 0, updated_at: new Date().toISOString() };
    if (!row.name) return toast('Give it a name');
    const saved = await run(isNew ? sb.from('ha_routines').insert(row).select().single() : sb.from('ha_routines').update(row).eq('id', rt.id).select().single());
    S.routines = [...(S.routines || []).filter(x => x.id !== saved.id), saved].sort((a, b) => a.sort - b.sort);
    toast(`${saved.name} saved — Home Assistant picks it up within a minute`, 3500); go('/routines', true);
  };
  const del = $('#rdel');
  if (del) del.onclick = async () => { if (!confirm(`Delete ${rt.name}?`)) return; await run(sb.from('ha_routines').delete().eq('id', rt.id)); S.routines = S.routines.filter(x => x.id !== rt.id); toast('Deleted'); go('/routines', true); };
}

// ---- Heat control (Chicken Heat): when the lamp comes on and goes off ----
function viewHeat() {
  header((S.heat || [])[0]?.name || 'Chicken Heat', { backBtn: true }); tabs('more');
  const admin = !!S.me.is_admin;
  const hm = t => String(t || '').slice(0, 5);
  const edits = new Map();   // id → working copy
  const draw = () => {
    const list = S.heat || [];
    if (!list.length) { view().innerHTML = '<div class="card muted">Not set up yet — run <b>supabase/016_heat_control.sql</b> in Supabase, then update the bridge to 1.0.5.</div>'; return; }
    view().innerHTML = list.map(h0 => {
      const h = edits.get(h0.id) || structuredClone(h0); edits.set(h0.id, h);
      const temp = (S.devices || []).find(d => d.entity_id === h.sensor_entity), lamp = (S.devices || []).find(d => d.entity_id === h.switch_entity);
      const step = (k, label) => `<div class="row" style="justify-content:space-between;flex-wrap:nowrap"><span>${label}</span>${admin
        ? `<span class="tq"><button class="btn sm" data-h="${h.id}" data-k="${k}" data-dir="-1" aria-label="${label} lower">−</button><b>${esc(tdeg(h[k]))}</b><button class="btn sm" data-h="${h.id}" data-k="${k}" data-dir="1" aria-label="${label} higher">＋</button></span>`
        : `<b>${esc(tdeg(h[k]))}</b>`}</div>`;
      return `<div class="card">
        <div class="tnow"><span class="tbig">${temp ? esc(devValue(temp).text) : '–'}</span><span class="small muted">${temp ? `${esc(devName(temp))}${temp.last_changed ? ` · ${relTime(temp.last_changed)}` : ''}` : 'thermometer not found'}<br>Lamp is <b>${lamp ? (lamp.state === 'on' ? 'on' : lamp.state === 'off' ? 'off' : esc(lamp.state)) : '–'}</b></span></div>
        ${h0.from_ha ? '' : '<p class="small muted" style="margin:0">Waiting for the house to send over the temperatures set in Home Assistant (bridge 1.0.5 does this within a minute).</p>'}
        <label class="chk"><input type="checkbox" data-en="${h.id}" ${h.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'}> Switch the lamp automatically</label>
        <div ${h.enabled ? '' : 'hidden'} style="display:flex;flex-direction:column;gap:10px">
          ${step('on_below', '🔥 Turn on below')}
          ${step('off_above', '❄️ Turn off above')}
          <span class="small muted">In between, the lamp stays as it is, so it doesn't flick on and off.</span>
          <label class="chk"><input type="checkbox" data-uh="${h.id}" ${h.use_hours ? 'checked' : ''} ${admin ? '' : 'disabled'}> Only during certain hours</label>
          <div ${h.use_hours ? '' : 'hidden'}>
            <div class="row" style="gap:8px;flex-wrap:nowrap"><input type="time" data-st="${h.id}" value="${hm(h.start_time)}" ${admin ? '' : 'disabled'}><span>to</span><input type="time" data-et="${h.id}" value="${hm(h.end_time)}" ${admin ? '' : 'disabled'}></div>
            <span class="small muted">Outside these hours the lamp is switched off, even if it's cold.</span>
          </div>
        </div>
        ${h.enabled ? '' : '<p class="small muted" style="margin:0">The lamp is only switched by hand (Home tab or the Chicken Coop page).</p>'}
        ${admin ? `<button class="btn primary" data-save="${h.id}">Save</button>` : '<p class="small muted" style="margin:0">Only an admin can change these.</p>'}
        <p class="small muted" style="margin:0">Runs on the Pi at home, so it keeps working when the internet is down. Saved changes reach Home Assistant within a minute.</p>
      </div>`;
    }).join('');
    const get = id => edits.get(id);
    $$('[data-k]').forEach(b => b.onclick = () => {
      const h = get(b.dataset.h), k = b.dataset.k, v = Math.round(+h[k] + +b.dataset.dir);
      if (k === 'on_below' && (v < -20 || v > +h.off_above - 3)) return toast('Keep at least 3° between on and off');
      if (k === 'off_above' && (v > 110 || v < +h.on_below + 3)) return toast('Keep at least 3° between on and off');
      h[k] = v; draw();
    });
    $$('[data-en]').forEach(c => c.onchange = () => { get(c.dataset.en).enabled = c.checked; draw(); });
    $$('[data-uh]').forEach(c => c.onchange = () => { get(c.dataset.uh).use_hours = c.checked; draw(); });
    $$('[data-st]').forEach(i => i.onchange = () => { get(i.dataset.st).start_time = i.value || '18:00'; });
    $$('[data-et]').forEach(i => i.onchange = () => { get(i.dataset.et).end_time = i.value || '08:00'; });
    $$('[data-save]').forEach(b => b.onclick = async () => {
      const h = get(b.dataset.save);
      if (h.use_hours && hm(h.start_time) === hm(h.end_time)) return toast('Pick different start and end times');
      b.disabled = true;
      try {
        const saved = await run(sb.from('ha_heat_controls').update({ on_below: h.on_below, off_above: h.off_above, enabled: h.enabled, use_hours: h.use_hours,
          start_time: hm(h.start_time), end_time: hm(h.end_time), from_ha: true, updated_at: new Date().toISOString() }).eq('id', h.id).select().single());
        S.heat = S.heat.map(x => x.id === saved.id ? saved : x); edits.delete(saved.id);
        toast(saved.enabled ? `Saved: on below ${tdeg(saved.on_below)}, off above ${tdeg(saved.off_above)}` : 'Saved: switched by hand only', 3500);
        draw();
      } catch { b.disabled = false; }
    });
  };
  draw();
  // keep the live reading fresh, but don't wipe changes that haven't been saved
  S.cleanup = pollDevices(() => { if (![...edits.entries()].some(([id, h]) => JSON.stringify(h) !== JSON.stringify((S.heat || []).find(x => x.id === id)))) { edits.clear(); draw(); } }, 10000);
}

// ---- Home ----
function doorTile(d) {
  const v = devValue(d);
  let btn = '';
  if (d.kind === 'lock' && canUnlock() && ['locked', 'unlocked', 'jammed', 'open'].includes(d.state)) {
    const act = d.state === 'locked' ? 'unlock' : 'lock';
    btn = `<button class="btn sm ${act === 'lock' ? 'primary' : ''}" data-lock="${esc(d.entity_id)}" data-act="${act}">${act === 'lock' ? 'Lock' : 'Unlock'}</button>`;
  } else if (d.kind === 'cover' && canUnlock() && ['open', 'closed'].includes(d.state)) {
    const act = d.state === 'closed' ? 'open' : 'close';
    btn = `<button class="btn sm ${act === 'close' ? 'primary' : ''}" data-cover="${esc(d.entity_id)}" data-act="${act}">${act === 'open' ? 'Open' : 'Close'}</button>`;
  }
  return `<div class="card dtile ${v.cls === 'on' || v.cls === 'alarm' ? 'warn' : ''}"><div class="row" style="gap:10px;flex-wrap:nowrap"><span class="ic">${devIcon(d)}</span><div style="min-width:0"><div style="font-weight:700">${esc(devName(d))}</div><div class="small" style="font-weight:600">${esc(v.text)}</div></div></div>${btn}</div>`;
}
function homeAlerts() {
  const out = [];
  for (const l of openLoans().filter(isOverdue)) { const t = ix.tool.get(l.tool_id); out.push({ text: `${l.borrower} still has ${t.name}`, sub: dueText(l), btn: `<a class="btn sm" href="/t/${esc(t.code)}">Open</a>` }); }
  if (S.bridge && !bridgeOnline()) out.push({ text: `House offline — last heard ${relTime(S.bridge.last_seen)}` });
  for (const d of shownDevices()) {
    if (d.kind === 'lock' && d.state === 'jammed') out.push({ text: `${devName(d)} is jammed`, sub: 'Check the lock' });   // unlocked/open doors show in the Doors section
    if (d.kind === 'binary_sensor' && devValue(d).cls === 'alarm' && d.platform !== 'generac') out.push({ text: d.device_class === 'moisture' ? 'Water detected' : `${devName(d)}: ${devValue(d).text.replace(/!$/, '')}`, sub: `${devName(d)} · ${placeName(d)}` });
  }
  return out;
}
function viewHomeDash() {
  header('McDonald Home', { right: '<a class="hdr-link" href="/edit-home">Edit</a>' }); tabs('home');
  view().innerHTML = '<div id="hd" style="display:flex;flex-direction:column;gap:16px"></div>';
  const draw = () => {
    const el = $('#hd'); if (!el) return;
    const p = prefs();
    const parts = [statusLine()];
    const al = homeAlerts();
    if ((S.routines || []).some(r => r.enabled)) parts.push(`<div class="chips" style="flex-wrap:wrap">${S.routines.filter(r => r.enabled).map(r => `<a class="chip" href="/routine/${r.id}">${r.icon === 'moon' ? '🌙' : '🚗'} ${esc(r.name)}</a>`).join('')}${carDevices().length ? '<a class="chip" href="/tesla">⚡ Tesla</a>' : ''}</div>`);
    if (al.length) parts.push(al.map(a => `<div class="alert"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17.5v.01"/></svg><div class="grow"><b>${esc(a.text)}</b>${a.sub ? `<br><span class="small">${esc(a.sub)}</span>` : ''}</div>${a.btn || ''}</div>`).join(''));
    for (const s of p.sections.filter(s => s.show)) {
      if (s.key === 'doors') {
        const doors = shownDevices().filter(d => ['lock', 'cover'].includes(d.kind));
        if (doors.length) parts.push(`<section class="hsec"><div class="lab">Doors</div><div class="grid2">${doors.map(doorTile).join('')}</div></section>`);
      } else if (s.key === 'scenes') {
        const list = p.scenes.map(sceneById).filter(Boolean);
        parts.push(`<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Scenes</div><a class="small" href="/lights">All lights ›</a></div>
          ${list.length ? `<div class="card" style="padding:4px 14px">${list.map(sceneRow).join('')}</div>` : `<div class="card small muted">No scenes on your Home yet. ${canControl() ? '<a href="/scene/new">Make one</a> or pick some under <a href="/edit-home">Edit</a>.' : ''}</div>`}</section>`);
      } else if (s.key === 'glance') {
        const list = p.glance.map(id => S.devices.find(d => d.entity_id === id)).filter(Boolean);
        const ot = outdoorTemp(), wind = weatherDevices().find(d => /wind.*speed|^wind$/i.test(devName(d)));
        const wbtn = weatherDevices().length ? `<a class="wbtn" href="/weather"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.6-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/></svg><span class="grow"><b>Weather</b>${ot ? `<br><span class="small">${esc(devValue(ot).text)}${wind ? ` · wind ${esc(devValue(wind).text)}` : ''}</span>` : ''}</span><span aria-hidden="true">›</span></a>` : '';
        const thermos = shownDevices().filter(d => d.kind === 'climate').map(thermoTile).join('') + genTile() + energyTile();
        if (list.length || wbtn || thermos) parts.push(`<section class="hsec"><div class="lab">At a glance</div>${thermos}${list.length ? `<div class="card glance" style="grid-template-columns:repeat(${Math.min(list.length, 4)},minmax(0,1fr))">${list.map(d => { const v = devValue(d); const n = parseFloat(d.state); const u = d.unit || ''; const deg = /°/.test(u), pct = u === '%'; const num = d.kind === 'sensor' && !isNaN(n) && d.device_class !== 'timestamp';
          const big = num ? (deg || pct ? `${Math.round(n)}${deg ? '°' : '%'}` : `${/inhg/i.test(u) ? Math.round(n * 100) / 100 : Math.abs(n) < 10 ? Math.round(n * 10) / 10 : Math.round(n)}`) : v.text;
          const unit = num && !deg && !pct && u ? `<span class="gu">${esc(u)}</span>` : '';
          const label = shortName(d).replace(/ (temperature|temp)$/i, '');
          return `<div ${canChart(d) ? `data-hist="${esc(d.entity_id)}" class="tapable"` : ''}><div class="gv ${v.cls || ''}">${esc(big)}${unit}</div><div class="small muted">${esc(label)}</div></div>`; }).join('')}</div>` : ''}${wbtn}</section>`);
      } else if (s.key === 'cameras' && canCams()) {
        const list = p.cameras.map(id => S.devices.find(d => d.entity_id === id)).filter(d => d && d.enabled);
        if (list.length) parts.push(`<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Cameras</div><a class="small" href="/cameras">All cameras ›</a></div><div class="cams">${list.map(camTile).join('')}</div></section>`);
      } else if (s.key === 'shop') {
        if (shopNeeded().length) parts.push(`<a class="wbtn" href="/shopping"><span style="font-size:24px" aria-hidden="true">🛒</span><span class="grow"><b>Shopping list</b><br><span class="small">${shopSummary()}</span></span><span aria-hidden="true">›</span></a>`);
      } else if (s.key === 'tools') {
        const ls = openLoans();
        if (ls.length) parts.push(`<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Tools on loan</div><a class="small" href="/tools">All tools ›</a></div><div class="card" style="padding:4px 14px"><div class="list">${ls.slice(0, 4).map(l => toolRow(ix.tool.get(l.tool_id))).join('')}</div>${ls.length > 4 ? `<a class="small" style="padding-bottom:8px" href="/tools">+${ls.length - 4} more ›</a>` : ''}</div></section>`);
      } else if (s.key === 'boxes') {
        const bs = [...S.boxes].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 4);
        parts.push(`<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Recent boxes</div><a class="small" href="/organizer">Organizer ›</a></div><div class="card" style="padding:4px 14px"><div class="list">${bs.map(b => boxRow(b)).join('') || '<p class="muted small">No boxes yet.</p>'}</div></div></section>`);
      }
    }
    el.innerHTML = parts.join('');
    wireDevices(el, draw); wireScenes(el, draw);
  };
  draw();
  S.cleanup = pollDevices(draw);
  Promise.all([loadDevices(), loadPrefs()]).then(draw).catch(() => {});
}

// ---- Lights ----
function viewLights() {
  header('Lights'); tabs('lights');
  let q = '';
  view().innerHTML = `<input type="search" id="lq" placeholder="Search lights, plugs and scenes…" aria-label="Search lights" autocomplete="off" enterkeyhint="search">
    <div id="lv" style="display:flex;flex-direction:column;gap:16px"></div>`;
  $('#lq').oninput = e => { q = e.target.value; draw(); };
  const draw = () => {
    const el = $('#lv'); if (!el) return;
    const all = switchables(), onIds = all.filter(d => d.state === 'on').map(d => d.entity_id);
    header('Lights', { right: `<span class="hdr-note">${onIds.length} on</span>` });
    const sc = sortedScenes();
    // searching: just the matches (lights by name or room, and scenes), each with its own switch
    const t = norm(q.trim());
    if (t) {
      const words = t.split(/\s+/), hit = str => { const n = norm(str); return words.every(w => n.includes(w)); };
      const devs = all.filter(d => hit(`${devName(d)} ${placeName(d)} ${d.ha_area || ''}`)).sort((x, y) => devName(x).localeCompare(devName(y)));
      const scs = sc.filter(x => hit(x.name));
      el.innerHTML = `${scs.length ? `<section class="hsec"><div class="lab">Scenes</div><div class="card" style="padding:4px 14px">${scs.map(sceneRow).join('')}</div></section>` : ''}
        ${devs.length ? `<section class="hsec"><div class="lab">Lights &amp; switches <span class="count">${devs.length}</span></div><div class="card" style="padding:2px 14px"><div class="list">${devs.map(d => devRow(d, true)).join('')}</div></div></section>` : ''}
        ${!devs.length && !scs.length ? `<div class="card small muted">Nothing matches “${esc(q.trim())}”.</div>` : ''}`;
      wireDevices(el, draw); wireScenes(el, draw);
      return;
    }
    el.innerHTML = `<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">Scenes</div>${canControl() ? '<a class="small" href="/scene/new">＋ New scene</a>' : ''}</div>
        ${sc.length ? `<div class="card" style="padding:4px 14px">${sc.map(sceneRow).join('')}</div>` : '<div class="card small muted">No scenes yet.</div>'}
        </section>
      ${offTimers().length ? `<section class="hsec"><div class="lab">Off timers</div><div class="card" style="padding:4px 14px">${offTimers().map(t => `<div class="row" style="justify-content:space-between;padding:8px 0"><span>⏲ <b>${esc(t.label)}</b> ${esc(timerSays(t))}${t.on_at && !t.on_done ? '' : ` <span class="small muted">· at ${esc(hm(t.at))}</span>`}</span>${canControl() ? `<button class="btn sm" data-timer="${esc(t.label)}" data-ids="${esc(t.entity_ids.join(','))}">Change</button>` : ''}</div>`).join('')}</div></section>` : ''}
      ${onIds.length ? `<section class="hsec"><div class="lab">On now <span class="count">${onIds.length}</span></div>
        <div class="card" style="padding:2px 14px"><div class="list">${all.filter(d => d.state === 'on').sort((x, y) => devName(x).localeCompare(devName(y))).map(d => devRow(d, true)).join('')}</div></div>
        ${canControl() ? `<button class="btn" data-bulk="off" data-ids="${onIds.join(',')}">Turn off every light (${onIds.length})</button>` : ''}</section>`
        : '<div class="card small muted">All lights are off.</div>'}
      ${groupByPlace(all).map(([place, list]) => {
        const on = list.filter(d => d.state === 'on').map(d => d.entity_id), offl = list.filter(d => d.state === 'off').map(d => d.entity_id);
        const bulk = !canControl() ? '' : on.length ? `<button class="btn sm" data-bulk="off" data-ids="${on.join(',')}">All off</button>` : offl.length > 1 ? `<button class="btn sm" data-bulk="on" data-ids="${offl.join(',')}">All on</button>` : '';
        const tm = offTimers().find(t => t.label === place);
        const tbtn = !canControl() || !timersReady() ? '' : tm ? `<button class="btn sm" data-timer="${esc(place)}" data-ids="${list.map(d => d.entity_id).join(',')}" style="color:var(--accent,#0b74b8)">⏲ ${esc(tm.on_at && !tm.on_done ? `on ${hm(tm.on_at)}` : timerLeft(tm))}</button>`
          : `<button class="btn sm" data-timer="${esc(place)}" data-ids="${list.map(d => d.entity_id).join(',')}" title="Off timer">⏲ Timer</button>`;
        return `<section class="hsec"><div class="row" style="justify-content:space-between"><div class="lab">${esc(place)}</div><div class="row" style="gap:6px">${tbtn}${bulk}</div></div><div class="card" style="padding:2px 14px"><div class="list">${list.sort((a, b) => devName(a).localeCompare(devName(b))).map(d => devRow(d, false)).join('')}</div></div></section>`;
      }).join('') || '<div class="card muted">No lights or switches yet.</div>'}`;
    wireDevices(el, draw); wireScenes(el, draw);
  };
  draw();
  S.cleanup = pollDevices(draw);
  loadDevices().then(draw).catch(() => {});
}

// ---- Cameras ----
function viewCameras(params) {
  header('Cameras'); tabs('cams');
  if (!canCams()) { view().innerHTML = '<div class="card">Ask an admin to turn on <b>Can see cameras</b> for you.</div>'; return; }
  let f = params.get('show') || 'all';
  view().innerHTML = '<div class="chips" id="cf" style="flex-wrap:wrap"></div><div id="cv" style="display:flex;flex-direction:column;gap:16px"></div>';
  const draw = () => {
    const el = $('#cv'); if (!el) return;
    const cams = shownDevices().filter(d => d.kind === 'camera');
    header('Cameras', { right: `<span class="hdr-note">${plural(cams.length, 'camera')}</span>` });
    const groups = groupByPlace(cams).map(([k, v]) => [k.split(' › ')[0], v]).reduce((m, [k, v]) => (m.set(k, [...(m.get(k) || []), ...v]), m), new Map());
    const opts = [['all', 'All'], ['motion', 'Motion today'], ...[...groups.keys()].map(k => [k, k])];
    $('#cf').innerHTML = opts.map(([k, l]) => `<button class="chip" data-f="${esc(k)}" aria-pressed="${f === k}">${esc(l)}</button>`).join('');
    $$('#cf [data-f]').forEach(b => b.onclick = () => { f = b.dataset.f; history.replaceState(history.state, '', f === 'all' ? '/cameras' : `/cameras?show=${encodeURIComponent(f)}`); draw(); });
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const keep = d => f === 'all' || (f === 'motion' ? d.last_motion && Date.parse(d.last_motion) >= today : true);
    el.innerHTML = [...groups.entries()].filter(([k]) => f === 'all' || f === 'motion' || f === k).map(([k, list]) => {
      const l = list.filter(keep).sort((a, b) => devName(a).localeCompare(devName(b)));
      return l.length ? `<section class="hsec"><div class="lab">${esc(k)}</div><div class="cams">${l.map(camTile).join('')}</div></section>` : '';
    }).join('') || '<div class="card muted">No cameras match.</div>';
    wireDevices(el, draw);
  };
  draw();
  S.cleanup = pollDevices(draw, 20000);
  loadDevices().then(draw).catch(() => {});
}

// ---- Edit Home ----
function viewEditHome() {
  header('Edit Home', { backBtn: true, right: '<a class="hdr-link" href="/">Done</a>' }); tabs('home');
  view().innerHTML = '<div id="eh" style="display:flex;flex-direction:column;gap:18px"></div>';
  const move = (arr, i, d) => { const a = [...arr]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; };
  const upDown = (i, n, key) => `<button class="icb" data-mv="${key}:${i}:-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>▲</button><button class="icb" data-mv="${key}:${i}:1" aria-label="Move down" ${i === n - 1 ? 'disabled' : ''}>▼</button>`;
  let gq = '';   // At a glance search
  const draw = () => {
    const el = $('#eh'); if (!el) return;
    const p = prefs();
    const sens = (S.devices || []).filter(d => d.enabled && ['sensor', 'binary_sensor'].includes(d.kind) && (!isCamSensor(d) || p.glance.includes(d.entity_id)));
    const cams = shownDevices().filter(d => d.kind === 'camera');
    el.innerHTML = `<p class="small muted" style="margin:0">This is your own Home screen — other family members set up theirs.</p>
      <section class="hsec"><div class="lab">Sections</div><div class="card" style="padding:2px 14px"><div class="list">
        ${p.sections.map((s, i) => `<div class="erow">${upDown(i, p.sections.length, 'sections')}<span class="grow" style="font-weight:650">${esc(SECTIONS.find(([k]) => k === s.key)[1])}</span><button class="tgl" role="switch" aria-checked="${s.show}" data-sec="${s.key}" aria-label="Show ${esc(s.key)}"></button></div>`).join('')}
      </div></div><div class="small muted">Alerts (an unlocked door, water, an open garage) always show at the top.</div></section>

      <section class="hsec"><div class="lab">Scenes on my Home</div><div class="card" style="padding:2px 14px"><div class="list">
        ${p.scenes.map((id, i) => { const sc = sceneById(id); return `<div class="erow">${upDown(i, p.scenes.length, 'scenes')}<span class="grow" style="font-weight:650">${canControl() ? `<a href="/scene/${sc.id}" style="color:inherit">${esc(sc.name)}</a>` : esc(sc.name)}</span><button class="icb" data-rm="scenes:${i}" aria-label="Take ${esc(sc.name)} off my Home">✕</button></div>`; }).join('') || '<p class="small muted">None.</p>'}
      </div></div><div class="grid2"><button class="add" id="addScene">＋ Add a scene</button>${canControl() ? '<a class="add" href="/scene/new">＋ New scene</a>' : ''}</div></section>

      <section class="hsec"><div class="lab">At a glance — pick up to ${GLANCE_MAX} <span class="count" id="glN"></span></div>
        <div class="card" style="padding:2px 14px"><div class="list" id="glOn"></div></div>
        <div class="small muted">Drag ☰ or use the arrows to change the order. They fill your Home four across.</div>
        <input type="search" id="glQ" value="${esc(gq)}" placeholder="Search readings — name, room or type…" aria-label="Search readings" autocomplete="off" enterkeyhint="search">
        <div class="chips" id="glOff" style="flex-wrap:wrap"></div></section>

      ${canCams() ? `<section class="hsec"><div class="lab">Cameras — pick up to 2</div><div class="chips" style="flex-wrap:wrap">
        ${cams.map(d => `<button class="chip" data-cm="${esc(d.entity_id)}" aria-pressed="${p.cameras.includes(d.entity_id)}">${esc(devName(d))}</button>`).join('')}</div></section>` : ''}

      <section class="hsec"><div class="lab">More</div><div class="card" style="padding:4px 14px"><div class="list">
        ${S.me.is_admin ? '<a class="locrow" href="/devices"><span class="nm">Home devices &amp; areas</span><span>›</span></a>' : ''}
        <a class="locrow" href="/family"><span class="nm">Family members</span><span>›</span></a></div></div></section>`;
    $$('[data-mv]', el).forEach(b => b.onclick = async () => { const [k, i, d] = b.dataset.mv.split(':'); await savePrefs({ [k]: move(prefs()[k], +i, +d) }); draw(); });
    $$('[data-rm]', el).forEach(b => b.onclick = async () => { const [k, i] = b.dataset.rm.split(':'); const a = [...prefs()[k]]; a.splice(+i, 1); await savePrefs({ [k]: a }); draw(); });
    $$('[data-sec]', el).forEach(b => b.onclick = async () => { await savePrefs({ sections: prefs().sections.map(s => s.key === b.dataset.sec ? { ...s, show: !s.show } : s) }); draw(); });
    // At a glance: picked readings on top (in Home order), the rest below, narrowed by the search box
    const drawGlance = () => {
      const on = prefs().glance, words = norm(gq.trim()).split(/\s+/).filter(Boolean);
      const chip = d => `<button class="chip" data-gl="${esc(d.entity_id)}" aria-pressed="false">${esc(devName(d))}</button>`;
      const row = (d, i) => `<div class="erow" data-row="${esc(d.entity_id)}"><span class="grip" aria-hidden="true">☰</span>
        <button class="icb" data-gmv="${i}:-1" aria-label="Move ${esc(devName(d))} up" ${i ? '' : 'disabled'}>▲</button><button class="icb" data-gmv="${i}:1" aria-label="Move ${esc(devName(d))} down" ${i < on.length - 1 ? '' : 'disabled'}>▼</button>
        <span class="grow" style="font-weight:650;min-width:0">${esc(devName(d))}</span><button class="icb" data-gl="${esc(d.entity_id)}" aria-pressed="true" aria-label="Take ${esc(devName(d))} off my Home">✕</button></div>`;
      const hay = d => norm([devName(d), d.name, d.device_name, d.location_id ? placeName(d) : '', d.ha_area, d.device_class, d.device_class === 'moisture' ? 'water leak' : ''].join(' '));
      const left = sens.filter(d => !on.includes(d.entity_id)), hits = left.filter(d => { const h = hay(d); return words.every(w => h.includes(w)); })
        .sort((a, b) => devName(a).localeCompare(devName(b)));
      $('#glN', el).textContent = `${on.length} picked`;
      $('#glOn', el).innerHTML = on.map(id => S.devices.find(d => d.entity_id === id)).filter(Boolean).map(row).join('') || '<p class="small muted">None picked yet.</p>';
      $('#glOff', el).innerHTML = hits.map(chip).join('') || `<span class="small muted">${left.length ? `Nothing else matches “${esc(gq.trim())}”.` : 'No other sensors.'}</span>`;
      $$('[data-gl]', el).forEach(b => b.onclick = async () => { let g = [...prefs().glance]; const id = b.dataset.gl; g = g.includes(id) ? g.filter(x => x !== id) : g.length >= GLANCE_MAX ? (toast(`Up to ${GLANCE_MAX} — take one off first`), g) : [...g, id]; await savePrefs({ glance: g }); drawGlance(); });
      $$('[data-gmv]', el).forEach(b => b.onclick = async () => { const [i, d] = b.dataset.gmv.split(':').map(Number); await savePrefs({ glance: move(prefs().glance, i, d) }); drawGlance(); });
      // drag by the ☰ handle: the other rows step around the one being dragged
      $$('.grip', el).forEach(h => h.onpointerdown = e => {
        if (e.button) return;
        e.preventDefault(); h.setPointerCapture(e.pointerId);
        const r = h.parentElement, list = r.parentElement; r.classList.add('dragging');
        h.onpointermove = m => {
          if (m.clientY < 90) scrollBy(0, -10); else if (m.clientY > innerHeight - 110) scrollBy(0, 10);
          for (let p; (p = r.previousElementSibling) && m.clientY < p.getBoundingClientRect().top + p.offsetHeight / 2;) r.after(p);
          for (let n; (n = r.nextElementSibling) && m.clientY > n.getBoundingClientRect().top + n.offsetHeight / 2;) r.before(n);
        };
        h.onpointerup = h.onpointercancel = async () => {
          h.onpointermove = h.onpointerup = h.onpointercancel = null; r.classList.remove('dragging');
          await savePrefs({ glance: $$('[data-row]', list).map(x => x.dataset.row) }); drawGlance();
        };
      });
    };
    $('#glQ', el).oninput = e => { gq = e.target.value; drawGlance(); };
    drawGlance();
    $$('[data-cm]', el).forEach(b => b.onclick = async () => { let g = [...prefs().cameras]; const id = b.dataset.cm; g = g.includes(id) ? g.filter(x => x !== id) : g.length >= 2 ? (toast('Up to 2 — take one off first'), g) : [...g, id]; await savePrefs({ cameras: g }); draw(); });
    $('#addScene').onclick = () => {
      const left = sortedScenes().filter(s => !prefs().scenes.includes(s.id));
      const s = sheet(`<h3>Add a scene to my Home</h3><div class="list">${left.map(x => `<button class="btn" style="justify-content:flex-start;border:0" data-pick="${x.id}">${sicon(x.icon)} ${esc(x.name)}</button>`).join('') || '<p class="muted small">Every scene is already on your Home.</p>'}</div>${canControl() ? '<a class="btn" href="/scene/new">＋ New scene</a>' : ''}`);
      $$('[data-pick]', s).forEach(b => b.onclick = async () => { await savePrefs({ scenes: [...prefs().scenes, b.dataset.pick] }); closeSheet(); draw(); });
    };
  };
  draw();
  Promise.all([loadDevices(), loadPrefs()]).then(draw).catch(() => {});
}


// ---- Weather (everything from the Ambient station) ----
const W_GROUPS = [['Indoor', /indoor|inside|\bin\b/i], ['Temperature', /temp|feels|dew|chill|heat ?index/i], ['Wind', /wind|gust/i], ['Rain', /rain|precip/i],
  ['Humidity & pressure', /humid|press|baro/i], ['Sun', /solar|uv|lux|radiat|sun/i], ['Other', /./]];
function viewWeather(params) {
  header('Weather', { backBtn: true }); tabs(params?.get('from') === 'more' ? 'more' : 'home');
  view().innerHTML = '<div id="wv" style="display:flex;flex-direction:column;gap:16px"></div>';
  const draw = () => {
    const el = $('#wv'); if (!el) return;
    const all = weatherDevices();
    if (!all.length) { el.innerHTML = '<div class="card muted">No weather station yet. Add the Ambient Weather Station integration in Home Assistant and give the station an Area.</div>'; return; }
    const short = shortName;
    const find = re => all.find(d => re.test(short(d)));
    const ot = outdoorTemp(), feels = all.find(d => /feels/i.test(short(d)) && !INDOOR_RE.test(short(d)) && !INDOOR_RE.test(d.entity_id)), hum = all.find(d => d.device_class === 'humidity' && !/indoor|inside|\bin\b/i.test(short(d))), wind = find(/wind.*speed|^wind$/i), dir = find(/wind.*dir/i);
    const latest = all.reduce((m, d) => d.last_changed && d.last_changed > m ? d.last_changed : m, '');
    const val = d => d ? esc(devValue(d).text) : '';
    const groups = new Map();
    for (const d of all.sort((a, b) => short(a).localeCompare(short(b)))) { const g = W_GROUPS.find(([, re]) => re.test(short(d)))[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(d); }
    el.innerHTML = `<div class="card whero">
        <div class="wbig">${ot ? esc(devValue(ot).text.replace(/ ?°F$/, '°')) : '—'}</div>
        <div class="grow" style="display:flex;flex-direction:column;gap:2px">
          ${feels ? `<div>Feels like <b>${val(feels)}</b></div>` : ''}
          ${hum ? `<div>Humidity <b>${val(hum)}</b></div>` : ''}
          ${wind ? `<div>Wind <b>${val(wind)}</b>${dir && !isNaN(parseFloat(dir.state)) ? ` from the ${compass(+dir.state)}` : ''}</div>` : ''}
          <div class="small muted">${esc(all[0].device_name || 'Ambient Weather')} · updated ${esc(relTime(latest))}</div>
        </div></div>
      ${W_GROUPS.map(([g]) => g).filter(g => groups.has(g)).map(g => `<section class="hsec"><div class="lab">${esc(g)}</div><div class="card" style="padding:2px 14px"><div class="list">
        ${groups.get(g).map(d => { const v = devValue(d); return `<div class="devrow${canChart(d) ? ' tapable' : ''}" ${canChart(d) ? `data-hist="${esc(d.entity_id)}"` : ''} style="min-height:48px;padding:6px 0"><span class="grow" style="font-weight:600">${esc(short(d))}</span><span class="val ${v.cls || ''}">${esc(v.text)}</span></div>`; }).join('')}
      </div></div></section>`).join('')}`;
    wireHistory(el);
  };
  draw();
  S.cleanup = pollDevices(draw, 30000);
  loadDevices().then(draw).catch(() => {});
}

// ---- Scene editor ----
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
function viewSceneEditor(id) {
  const existing = id !== 'new' ? sceneById(id) : null;
  header(existing ? 'Edit scene' : 'New scene', { backBtn: true }); tabs('lights');
  if (!canControl()) { view().innerHTML = '<div class="card">Ask an admin to turn on <b>Can use switches and lights</b> for you.</div>'; return; }
  if (id !== 'new' && !existing) { view().innerHTML = '<div class="card">That scene was deleted.</div>'; return; }
  const sc = existing ? JSON.parse(JSON.stringify(existing)) : { name: '', icon: 'bulb', mode: 'pair', items: [], extras: [], extras_with: 'off', schedule: {} };
  let onHome = existing ? prefs().scenes.includes(existing.id) : true, q = '';
  view().innerHTML = `<label class="f">Name<input id="sName" value="${esc(sc.name)}" placeholder="e.g. Outside, Good night"></label>
    <div><div class="lab" style="margin-bottom:6px">Icon</div><div class="row" id="sIcons"></div></div>
    <section class="hsec"><div class="lab" id="sCount"></div><input type="search" id="sq" placeholder="Search lights and switches…"><div id="sItems"></div></section>
    <section class="hsec"><div class="lab">Buttons</div><div class="card" style="padding:2px 14px" id="sMode"></div></section>
    <section class="hsec" id="sExtrasWrap"></section>
    <section class="hsec"><div class="lab">Schedule</div><div id="sSched" style="display:flex;flex-direction:column;gap:10px"></div></section>
    <label class="chk"><input type="checkbox" id="sHome" ${onHome ? 'checked' : ''}> Show on my Home screen</label>
    <button class="btn primary" id="sSave">Save scene</button>
    ${existing ? '<button class="btn danger" id="sDel">Delete scene</button>' : ''}`;
  const icons = () => { $('#sIcons').innerHTML = Object.keys(SCENE_ICONS).map(k => `<button type="button" class="icpick" aria-pressed="${sc.icon === k}" data-ic="${k}" aria-label="${k}">${sicon(k, 20)}</button>`).join('');
    $$('#sIcons [data-ic]').forEach(b => b.onclick = () => { sc.icon = b.dataset.ic; icons(); }); };
  const items = () => {
    const t = norm(q), sel = new Map(sc.items.map(i => [i.entity_id, i]));
    $('#sCount').textContent = `What it controls · ${sc.items.length} selected`;
    const list = switchables().filter(d => sel.has(d.entity_id) || !t || norm(devName(d) + ' ' + placeName(d)).includes(t));
    $('#sItems').innerHTML = groupByPlace(list).map(([place, ds]) => `<div class="lab" style="margin:10px 0 4px">${esc(place)}</div><div class="card" style="padding:2px 14px"><div class="list">${ds.sort((a, b) => devName(a).localeCompare(devName(b))).map(d => {
      const it = sel.get(d.entity_id);
      return `<div class="erow"><label class="chk grow"><input type="checkbox" data-it="${esc(d.entity_id)}" ${it ? 'checked' : ''}> ${esc(devName(d))}</label>${it && sc.mode === 'single' ? `<select data-tg="${esc(d.entity_id)}" style="width:auto;min-height:36px"><option value="on" ${(it.target || 'on') === 'on' ? 'selected' : ''}>Turn on</option><option value="off" ${it.target === 'off' ? 'selected' : ''}>Turn off</option></select>` : ''}</div>`;
    }).join('')}</div></div>`).join('') || '<p class="muted small">No lights match.</p>';
    $$('[data-it]').forEach(c => c.onchange = () => { if (c.checked) sc.items.push({ entity_id: c.dataset.it, target: 'on' }); else sc.items = sc.items.filter(i => i.entity_id !== c.dataset.it); items(); });
    $$('[data-tg]').forEach(s => s.onchange = () => { sc.items.find(i => i.entity_id === s.dataset.tg).target = s.value; });
  };
  const mode = () => {
    $('#sMode').innerHTML = `<label class="erow"><input type="radio" name="sm" value="pair" ${sc.mode === 'pair' ? 'checked' : ''} style="width:22px;height:22px;min-height:0"><span class="grow"><b>On and Off</b><br><span class="small muted">Off turns the same things off</span></span></label>
      <label class="erow"><input type="radio" name="sm" value="single" ${sc.mode === 'single' ? 'checked' : ''} style="width:22px;height:22px;min-height:0"><span class="grow"><b>One button</b><br><span class="small muted">A mix — some things on, some off (like Good night)</span></span></label>`;
    $$('#sMode input').forEach(r => r.onchange = () => { sc.mode = r.value; const s = sc.schedule || {}; sc.schedule = sc.mode === 'single' ? { run: s.run || s.on || { kind: 'none' } } : { on: s.on || s.run || { kind: 'none' }, off: s.off || { kind: 'none' } }; items(); extras(); sched(); });
  };
  const extras = () => {
    const doors = shownDevices().filter(d => ['lock', 'cover'].includes(d.kind));
    if (!canUnlock() || !doors.length) { $('#sExtrasWrap').innerHTML = sc.extras.length ? '<div class="small muted">This scene also locks or closes doors — only people allowed to use doors can change that.</div>' : ''; return; }
    const has = (id, a) => sc.extras.some(x => x.entity_id === id && x.action === a);
    $('#sExtrasWrap').innerHTML = `<div class="lab">Also (optional)</div><div class="card" style="padding:2px 14px"><div class="list">${doors.map(d => {
      const a = d.kind === 'lock' ? 'lock' : 'close';
      return `<label class="erow"><input type="checkbox" data-ex="${esc(d.entity_id)}|${a}" ${has(d.entity_id, a) ? 'checked' : ''} style="width:22px;height:22px;min-height:0"><span class="grow" style="font-weight:650">${a === 'lock' ? 'Lock' : 'Close'} ${esc(devName(d))}</span></label>`;
    }).join('')}</div></div>${sc.mode === 'pair' ? `<label class="f">Do these with the<select id="sWith"><option value="off" ${sc.extras_with === 'off' ? 'selected' : ''}>Off button</option><option value="on" ${sc.extras_with === 'on' ? 'selected' : ''}>On button</option></select></label>` : ''}<div class="small muted">You'll get a phone alert whenever a scene locks a door or closes the garage.</div>`;
    $$('[data-ex]').forEach(c => c.onchange = () => { const [eid, a] = c.dataset.ex.split('|'); sc.extras = sc.extras.filter(x => !(x.entity_id === eid && x.action === a)); if (c.checked) sc.extras.push({ entity_id: eid, action: a }); });
    const w = $('#sWith'); if (w) w.onchange = () => (sc.extras_with = w.value);
  };
  const sched = () => {
    const btns = sc.mode === 'single' ? [['run', 'Run']] : [['on', 'Turn on'], ['off', 'Turn off']];
    sc.schedule = sc.schedule || {};
    $('#sSched').innerHTML = btns.map(([k, label]) => {
      const s = sc.schedule[k] || { kind: 'none' }; const days = s.days || [0, 1, 2, 3, 4, 5, 6];
      return `<div class="card" style="gap:8px"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>${label} automatically</b>
        <select data-sk="${k}" style="width:auto"><option value="none" ${s.kind === 'none' ? 'selected' : ''}>No schedule</option><option value="time" ${s.kind === 'time' ? 'selected' : ''}>At a time</option><option value="sunset" ${s.kind === 'sunset' ? 'selected' : ''}>At sunset</option><option value="sunrise" ${s.kind === 'sunrise' ? 'selected' : ''}>At sunrise</option></select></div>
        ${s.kind === 'time' ? `<input type="time" data-st="${k}" value="${esc(s.time || '22:00')}">` : ''}
        ${s.kind === 'sunset' || s.kind === 'sunrise' ? `<select data-so="${k}">${[-60, -30, -15, 0, 15, 30, 60].map(m => `<option value="${m}" ${(+s.offset || 0) === m ? 'selected' : ''}>${m === 0 ? `Right at ${s.kind}` : `${Math.abs(m)} min ${m < 0 ? 'before' : 'after'} ${s.kind}`}</option>`).join('')}</select>` : ''}
        ${s.kind !== 'none' ? `<div class="row" style="gap:6px">${DAY_LETTERS.map((L, i) => `<button type="button" class="chip day" data-sd="${k}:${i}" aria-pressed="${days.includes(i)}" aria-label="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}">${L}</button>`).join('')}</div>` : ''}</div>`;
    }).join('') + `<div class="small muted">${sc.mode === 'single' ? '' : 'Set an on time, an off time, or both (for example on at sunset, off at 11:30 PM). '}Schedules run on the Pi at home, even if the internet is down.</div>`;
    $$('[data-sk]').forEach(s => s.onchange = () => { const k = s.dataset.sk; sc.schedule[k] = { ...(sc.schedule[k] || {}), kind: s.value, days: (sc.schedule[k] || {}).days || [0, 1, 2, 3, 4, 5, 6], time: (sc.schedule[k] || {}).time || '22:00', offset: (sc.schedule[k] || {}).offset || 0 }; sched(); });
    $$('[data-st]').forEach(i => i.onchange = () => (sc.schedule[i.dataset.st].time = i.value));
    $$('[data-so]').forEach(i => i.onchange = () => (sc.schedule[i.dataset.so].offset = +i.value));
    $$('[data-sd]').forEach(b => b.onclick = () => { const [k, d] = b.dataset.sd.split(':'); const s = sc.schedule[k]; const days = new Set(s.days || [0, 1, 2, 3, 4, 5, 6]); days.has(+d) ? days.delete(+d) : days.add(+d); if (!days.size) return toast('Pick at least one day'); s.days = [...days].sort(); sched(); });
  };
  $('#sName').oninput = e => (sc.name = e.target.value);
  $('#sq').oninput = e => { q = e.target.value; items(); };
  $('#sHome').onchange = e => (onHome = e.target.checked);
  icons(); items(); mode(); extras(); sched();
  $('#sSave').onclick = async () => {
    sc.name = sc.name.trim();
    if (!sc.name) return toast('Give the scene a name');
    if (!sc.items.length && !sc.extras.length) return toast('Pick at least one light or switch');
    const row = { name: sc.name, icon: sc.icon, mode: sc.mode, items: sc.items.map(i => sc.mode === 'single' ? { entity_id: i.entity_id, target: i.target || 'on' } : { entity_id: i.entity_id }), extras: sc.extras, extras_with: sc.extras_with, schedule: sc.schedule };
    if (!existing) row.sort = (S.scenes || []).reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1;
    const saved = await run(existing ? sb.from('ha_scenes').update(row).eq('id', existing.id).select().single() : sb.from('ha_scenes').insert(row).select().single());
    S.scenes = [...(S.scenes || []).filter(x => x.id !== saved.id), saved];
    const list = prefs().scenes.filter(x => x !== saved.id);
    await savePrefs({ scenes: onHome ? (existing && prefs().scenes.includes(saved.id) ? prefs().scenes : [...list, saved.id]) : list });
    toast(`${saved.name} saved`); back('/lights');
  };
  const del = $('#sDel'); if (del) del.onclick = async () => {
    if (!confirm(`Delete the scene "${existing.name}" for everyone?`)) return;
    await run(sb.from('ha_scenes').delete().eq('id', existing.id));
    S.scenes = S.scenes.filter(x => x.id !== existing.id);
    toast('Scene deleted'); back('/lights');
  };
}

// ---------- AUTOMATIONS (More > Automations): "When → Only if → Do", run on the Pi by the bridge (1.1.0+) ----------
// Saved in ha_automations; the bridge writes each one into Home Assistant as "Automation: <name>".
// Safety: an automation can lock and close by itself, but unlocking / opening is only ever a question on your phone.
const canAutomate = () => !!(S.me?.is_admin || S.me?.can_automate);
const autoInfo = () => S.bridge?.auto_info || {};
const autoReady = () => verAtLeast(S.bridge?.version, '1.1.0');
const autoById = id => (S.automations || []).find(a => a.id === id);
const AUTO_GROUPS = [['arrive', 'Arriving & leaving'], ['safety', 'Safety & reminders'], ['animals', 'Animals'], ['weather', 'Weather & power'], ['other', 'Other']];
const allDevs = () => (S.devices || []).filter(d => d.enabled);
const devById = id => (S.devices || []).find(d => d.entity_id === id);
const devLabel = d => !d ? '' : isCar(d) ? `${carName()} — ${shortName(d)}` : devName(d);
const nameOfId = id => devLabel(devById(id)) || String(id || '').replace(/^[a-z_]+\./, '').replace(/_/g, ' ') || '?';
const minTxt = m => { m = +m || 0; return m >= 60 && m % 60 === 0 ? plural(m / 60, 'hour') : plural(m, 'minute'); };
const daysTxt = d => { d = d || [0, 1, 2, 3, 4, 5, 6]; return d.length === 7 ? '' : d.length === 5 && !d.includes(0) && !d.includes(6) ? ' (weekdays)' : d.length === 2 && d.includes(0) && d.includes(6) ? ' (weekends)' : ` (${d.map(i => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).join(', ')})`; };
const presName = id => id === 'anyone' ? 'Anyone' : (autoInfo().presence || []).find(p => p.entity_id === id)?.name || nameOfId(id);
const calName = id => (autoInfo().calendars || []).find(c => c.entity_id === id)?.name || nameOfId(id);
const spkName = id => (autoInfo().speakers || []).find(x => x.entity_id === id)?.name || nameOfId(id);
const phoneName = p => (autoInfo().phones || []).find(x => x.service === p)?.name || p.replace(/^mobile_app_/, '').replace(/_/g, ' ');
const unitOf = d => d?.kind === 'climate' ? '°' : /°/.test(d?.unit || '') ? '°' : d?.unit ? ` ${d.unit}` : '';
// what "on" / "off" means for each kind of device
function stateOpts(d) {
  if (!d) return [['on', 'On'], ['off', 'Off']];
  if (d.kind === 'cover') return [['open', 'Open'], ['closed', 'Closed']];
  if (d.kind === 'lock') return [['locked', 'Locked'], ['unlocked', 'Unlocked']];
  const dc = d.device_class || '';
  if (d.kind === 'binary_sensor') {
    if (dc === 'moisture') return [['on', 'Water detected'], ['off', 'Dry']];
    if (['door', 'window', 'opening', 'garage_door'].includes(dc)) return [['on', 'Open'], ['off', 'Closed']];
    if (dc === 'plug') return [['on', 'Plugged in'], ['off', 'Unplugged']];
    if (['motion', 'occupancy', 'presence'].includes(dc)) return [['on', 'Motion'], ['off', 'No motion']];
    if (['smoke', 'carbon_monoxide', 'gas', 'safety', 'problem'].includes(dc)) return [['on', 'Alarm / problem'], ['off', 'Clear']];
  }
  return [['on', 'On'], ['off', 'Off']];
}
const stateWord = (id, v) => (stateOpts(devById(id)).find(o => o[0] === v) || [v, v])[1];

// ---- plain-English descriptions ----
function trigText(t) {
  switch (t.type) {
    case 'time': return `At ${fmt12(t.at)}${daysTxt(t.days)}`;
    case 'sun': { const o = +t.offset || 0; return `${o ? `${Math.abs(o)} min ${o < 0 ? 'before' : 'after'} ${t.event}` : `At ${t.event}`}${daysTxt(t.days)}`; }
    case 'presence':
      if (t.who === 'first') return 'Someone gets home (nobody was home)';
      if (t.who === 'last') return `Everyone has left${t.for_min ? ` for ${minTxt(t.for_min)}` : ''}`;
      return `${presName(t.who)} ${t.to === 'away' ? 'leaves' : 'arrives'} home`;
    case 'state': return `${nameOfId(t.entity)} becomes ${stateWord(t.entity, t.to)}${t.for_min ? ` for ${minTxt(t.for_min)}` : ''}`;
    case 'reading': { const d = devById(t.entity); return `${nameOfId(t.entity)} goes ${t.op} ${t.value}${unitOf(d)}${t.for_min ? ` for ${minTxt(t.for_min)}` : ''}`; }
    case 'camera': return t.what === 'doorbell' ? `${nameOfId(t.camera)} doorbell is pressed` : t.what === 'still' ? `No motion on ${nameOfId(t.camera)} for ${minTxt(t.for_min || 30)}` : `Motion on ${nameOfId(t.camera)}`;
    case 'generator': return t.to === 'stopped' ? 'The generator stops (power is back)' : 'The generator starts (power is out)';
    case 'surplus': return `Solar makes ${t.op === 'below' ? 'less' : 'more'} than the house uses by ${t.watts} W${t.for_min ? ` for ${minTxt(t.for_min)}` : ''}`;
    case 'calendar': { const o = +t.offset || 0; return `${o ? `${minTxt(Math.abs(o))} before ` : ''}${t.contains ? `a “${t.contains}” event` : 'an event'} ${t.event === 'end' ? 'ends' : 'starts'} on ${calName(t.entity)}`; }
  }
  return t.type;
}
function condText(c) {
  if (!c) return '';
  switch (c.type) {
    case 'sun': return c.is === 'light' ? "It's daylight" : "It's dark (sunset to sunrise)";
    case 'time': return `${c.after && c.before ? `Between ${fmt12(c.after)} and ${fmt12(c.before)}` : c.after ? `After ${fmt12(c.after)}` : c.before ? `Before ${fmt12(c.before)}` : 'Only on certain days'}${daysTxt(c.days)}`;
    case 'state': return `${nameOfId(c.entity)} is ${stateWord(c.entity, c.is)}`;
    case 'reading': return `${nameOfId(c.entity)} is ${c.op} ${c.value}${unitOf(devById(c.entity))}`;
    case 'presence': return c.who === 'someone' ? 'Someone is home' : c.who === 'nobody' ? 'Nobody is home' : `${presName(c.who)} is ${c.is === 'away' ? 'away' : 'home'}`;
  }
  return c.type;
}
function actText(s) {
  const names = ids => { const n = (ids || []).map(nameOfId); return n.length > 3 ? `${n.slice(0, 3).join(', ')} +${n.length - 3} more` : n.join(', ') || 'nothing picked'; };
  const to = list => (list || []).length ? ` → ${list.map(phoneName).join(', ')}` : '';
  switch (s.type) {
    case 'switch': return `Turn ${s.to === 'off' ? 'off' : 'on'} ${names(s.entities)}`;
    case 'scene': { const sc = sceneById(s.scene_id); return sc ? `Scene: ${sc.name}${sc.mode === 'single' ? '' : s.btn === 'off' ? ' Off' : ' On'}` : 'Scene (deleted)'; }
    case 'flash': return `Flash ${names(s.entities)} ${plural(s.times || 3, 'time')}`;
    case 'thermostat': return `Set ${nameOfId(s.entity)}${s.temperature ? ` to ${s.temperature}°` : ''}${s.preset === 'eco' ? ' · Eco on' : s.preset === 'none' ? ' · Eco off' : ''}`;
    case 'lock': return `Lock ${nameOfId(s.entity)}`;
    case 'close': return `Close ${nameOfId(s.entity)}`;
    case 'ask': return `Ask: “${s.question || `${s.what === 'unlock' ? 'Unlock' : 'Open'} ${nameOfId(s.entity)}?`}”${to(s.to)}`;
    case 'alert': return `Alert: “${s.message || ''}”${s.button === 'close_garage' ? ' [Close garage]' : s.button === 'lock_doors' ? ' [Lock doors]' : ''}${to(s.to)}`;
    case 'speak': return `Say on ${(s.speakers || []).map(spkName).join(', ') || 'no speaker'}: “${s.message || ''}”`;
    case 'snapshot': return `Take a picture with ${nameOfId(s.camera)}`;
    case 'wait': return `Wait ${minTxt(s.min)}`;
    case 'check': return `Continue only if ${lowFirst(condText(s.cond))}`;
  }
  return s.type;
}
function autoSummary(a) {
  const tr = (a.triggers || []).map(trigText), co = (a.conditions || []).map(condText), ac = (a.actions || []).map(actText);
  return `When ${tr.map(lowFirst).join(', or ') || '…'}${co.length ? `, only if ${co.map(lowFirst).join(' and ')}` : ''}: ${ac.map(lowFirst).join(', then ') || '…'}.`;
}
// lower-case the first word when it's one of ours (not a device name like "Coop Temperature")
function lowFirst(s) { return String(s).replace(/^(At|Someone|Everyone|Nobody|Motion|No|The|Solar|An?|Between|After|Before|Only|Anyone|It's|Turn|Alert|Wait|Set|Lock|Close|Flash|Ask|Take|Continue|Scene)\b/, w => w.toLowerCase()); }
const hasAsk = a => (a.actions || []).some(s => s.type === 'ask');

// ---- loading ----
async function loadAutomations() {
  const [a, m, r] = await Promise.all([
    sb.from('ha_automations').select('*').order('created_at'),
    sb.from('ha_automation_master').select('*').eq('id', 1).maybeSingle(),
    sb.from('ha_automation_runs').select('automation_id, at, result, note').order('at', { ascending: false }).limit(400),
  ]);
  S.automations = a.error ? null : a.data;
  S.autoMaster = m.error ? null : m.data || { enabled: true };
  S.autoLast = new Map();
  for (const x of r.error ? [] : r.data) if (!S.autoLast.has(x.automation_id)) S.autoLast.set(x.automation_id, x);
}
const masterOn = () => !!S.autoMaster?.enabled && !(S.autoMaster?.paused_until && Date.parse(S.autoMaster.paused_until) > Date.now());
function autoProblem(a) { const l = S.autoLast?.get(a.id); return l && l.result === 'problem' && Date.parse(l.at) >= Date.parse(a.updated_at) - 5000 ? l.note : ''; }
function autoNote() {
  if (S.automations === null) return '<div class="card small">Automations aren\'t set up yet — run <b>supabase/017_automations.sql</b> in Supabase, then update the McDonald Home Bridge add-on to <b>1.1.0</b>.</div>';
  if (!autoReady()) return `<div class="card small">⚠️ Update the <b>McDonald Home Bridge</b> add-on to <b>1.1.0</b> (Home Assistant → Settings → Apps → McDonald Home Bridge → Update). Until then automations are saved here but don't run.</div>`;
  if (!bridgeOnline()) return '<div class="card small">⚠️ The house looks offline right now. Automations already saved keep running on the Pi; new changes reach it when it\'s back.</div>';
  return '';
}

// ---- the list ----
function viewAutomations() {
  header('Automations', { backBtn: true }); tabs('more');
  const draw = () => {
    header('Automations', { backBtn: true, right: canAutomate() && S.automations ? '<a class="hdr-link" href="/automation/new">＋ New</a>' : '' });
    const list = S.automations || [], m = S.autoMaster || {};
    const paused = m.enabled && m.paused_until && Date.parse(m.paused_until) > Date.now();
    const on = masterOn(), can = canAutomate();
    const row = a => {
      const last = S.autoLast?.get(a.id), prob = autoProblem(a);
      return `<div class="locrow" style="grid-template-columns:1fr auto"><a href="/automation/${a.id}" style="color:inherit;text-decoration:none;min-width:0">
        <div class="nm">${esc(a.name)}</div><div class="small muted">${esc(autoSummary(a))}</div>
        <div class="row" style="gap:6px;margin-top:4px">${hasAsk(a) ? '<span class="pill">Asks first</span>' : ''}${prob ? '<span class="pill" style="background:#fde8e4;color:#9a2b12">⚠️ Needs a look</span>' : ''}
        <span class="small muted">${!a.enabled ? 'Off' : last && last.result !== 'problem' ? `${last.result === 'test' ? 'Tested' : last.result === 'asked' ? 'Asked' : 'Ran'} ${esc(relTime(last.at))}` : "Hasn't run yet"}</span></div></a>
        <button class="tgl" role="switch" aria-checked="${a.enabled}" aria-label="${esc(a.name)} on or off" data-en="${a.id}" ${can ? '' : 'disabled'}></button></div>`;
    };
    const groups = AUTO_GROUPS.map(([k, label]) => [label, list.filter(a => (a.grp || 'other') === k)]).filter(g => g[1].length);
    view().innerHTML = `${autoNote()}
      ${S.automations ? `<div class="card">
        <div class="row" style="justify-content:space-between;flex-wrap:nowrap"><div><b>All automations</b><div class="small muted">${on ? `${list.filter(a => a.enabled).length} of ${list.length} on` : paused ? `Paused until ${esc(hm(m.paused_until))}${esc(dayWord(m.paused_until))}` : 'Off — nothing runs'}</div></div>
        <button class="tgl" role="switch" id="amaster" aria-checked="${!!m.enabled}" aria-label="All automations on or off" ${can ? '' : 'disabled'}></button></div>
        ${can && m.enabled ? `<div class="row" style="gap:8px">${paused ? '<button class="btn sm primary" id="aresume">Resume now</button>' : '<button class="btn sm" data-pause="60">Pause 1 hour</button><button class="btn sm" data-pause="morning">Pause until 6 am</button>'}</div>` : ''}
        <p class="small muted" style="margin:0">Off or paused takes every automation out of Home Assistant within a few seconds, so nothing runs. Scene schedules, ${esc((S.heat || [])[0]?.name || 'Chicken Heat')}, routines and alerts aren't affected.</p></div>` : ''}
      ${groups.map(([label, as]) => `<section class="hsec"><div class="lab">${esc(label)}</div><div class="card" style="padding:2px 14px"><div class="list">${as.map(row).join('')}</div></div></section>`).join('')}
      ${(S.heat || []).length ? `<section class="hsec"><div class="lab">Built in</div><div class="card" style="padding:2px 14px"><div class="list">${(S.heat || []).map(h => `<a class="locrow" href="/heat"><div><div class="nm">🐔 ${esc(h.name)}</div><div class="small muted">${h.enabled ? `On below ${tdeg(h.on_below)} · off above ${tdeg(h.off_above)}` : 'By hand only'} · settings stay in ${esc(h.name)}</div></div><span class="muted">›</span></a>`).join('')}</div></div></section>` : ''}
      ${S.automations && !list.length ? `<div class="card center"><p style="margin:0">No automations yet.</p>${can ? '<a class="btn primary" href="/automation/new">Start from an idea</a>' : ''}</div>` : ''}
      ${!can && S.automations ? '<p class="small muted">Ask an admin to turn on <b>Can make automations</b> for you to change these.</p>' : ''}`;
    $$('[data-en]').forEach(b => b.onclick = async () => {
      const a = autoById(b.dataset.en); b.classList.add('busy');
      try { const r = await run(sb.from('ha_automations').update({ enabled: !a.enabled }).eq('id', a.id).select().single()); Object.assign(a, r); toast(`${a.name} ${a.enabled ? 'on' : 'off'}`); } catch {}
      draw();
    });
    const setMaster = async patch => {
      try { S.autoMaster = await run(sb.from('ha_automation_master').update(patch).eq('id', 1).select().single()); } catch {}
      toast(masterOn() ? 'Automations on' : S.autoMaster?.enabled ? 'Automations paused' : 'All automations off', 3000); draw();
    };
    const mb = $('#amaster'); if (mb) mb.onclick = () => setMaster({ enabled: !S.autoMaster?.enabled, paused_until: null });
    const rs = $('#aresume'); if (rs) rs.onclick = () => setMaster({ paused_until: null });
    $$('[data-pause]').forEach(b => b.onclick = () => {
      const until = new Date();
      if (b.dataset.pause === 'morning') { if (until.getHours() >= 6) until.setDate(until.getDate() + 1); until.setHours(6, 0, 0, 0); } else until.setMinutes(until.getMinutes() + 60);
      setMaster({ paused_until: until.toISOString() });
    });
  };
  view().innerHTML = '<p class="muted center">Loading…</p>';
  Promise.all([loadAutomations(), loadDevices()]).then(draw).catch(() => draw());
}

// ---- ideas ----
function autoFinders() {
  const D = allDevs();
  const txt = d => `${devLabel(d)} ${d.entity_id} ${d.ha_area || ''}`.toLowerCase();
  const pick = (re, kinds, not) => D.filter(d => kinds.includes(d.kind) && re.test(txt(d)) && !(not && not.test(txt(d))));
  const ids = l => l.map(d => d.entity_id);
  const info = autoInfo();
  return {
    pick, ids, info,
    cover: D.find(d => d.kind === 'cover'), lock: D.find(d => d.kind === 'lock'), climate: D.find(d => d.kind === 'climate' && !isCar(d)),
    car: (info.presence || []).find(p => p.kind === 'car'),
    doorbell: (info.cameras || []).find(c => c.doorbell),
  };
}
const AUTO_IDEAS = [
  { key: 'welcome', icon: '🏡', title: 'Welcome home after dark', sub: 'Car arrives → outside lights on, ask about the garage', make(f) {
    const outside = f.ids(f.pick(/porch|yard|outside|string|cigar/, ['switch', 'light'], /camera/));
    return { name: 'Welcome home after dark', grp: 'arrive',
      triggers: [f.car ? { type: 'presence', who: f.car.entity_id, to: 'home' } : { type: 'presence', who: 'anyone', to: 'home' }],
      conditions: [{ type: 'sun', is: 'dark' }],
      actions: [{ type: 'switch', entities: outside, to: 'on' }, ...(f.cover && canUnlock() ? [{ type: 'ask', entity: f.cover.entity_id, what: 'open', wait_min: 10 }] : [])] }; } },
  { key: 'gone', icon: '🔒', title: "Everyone's gone", sub: 'Last person leaves → lock up, lights off, thermostat Eco', make(f) {
    return { name: "Everyone's gone", grp: 'arrive', triggers: [{ type: 'presence', who: 'last', to: 'away', for_min: 5 }], conditions: [],
      actions: [{ type: 'switch', entities: f.ids(f.pick(/lamp|light/, ['switch', 'light'], /camera|chicken|heat|coop/)), to: 'off' },
        ...(canUnlock() && f.lock ? [{ type: 'lock', entity: f.lock.entity_id }] : []), ...(canUnlock() && f.cover ? [{ type: 'close', entity: f.cover.entity_id }] : []),
        ...(f.climate ? [{ type: 'thermostat', entity: f.climate.entity_id, preset: 'eco' }] : [])] }; } },
  { key: 'bedtime', icon: '🌙', title: 'Bedtime door check', sub: '10:30 pm and the door is unlocked → alert with a Lock button', make(f) {
    return { name: 'Bedtime door check', grp: 'safety', triggers: [{ type: 'time', at: '22:30', days: [0, 1, 2, 3, 4, 5, 6] }],
      conditions: f.lock ? [{ type: 'state', entity: f.lock.entity_id, is: 'unlocked' }] : [],
      actions: [{ type: 'alert', title: 'Bedtime check', message: `${f.lock ? devLabel(f.lock) : 'The front door'} is still unlocked.`, button: 'lock_doors' }] }; } },
  { key: 'garage', icon: '🚗', title: 'Garage left open', sub: 'Open 20 minutes → alert with a Close button', make(f) {
    return { name: 'Garage left open', grp: 'safety', triggers: f.cover ? [{ type: 'state', entity: f.cover.entity_id, to: 'open', for_min: 20 }] : [], conditions: [],
      actions: [{ type: 'alert', title: 'Garage is still open', message: 'The garage has been open 20 minutes.', button: 'close_garage' }], cooldown_min: 60 }; } },
  { key: 'leak', icon: '💧', title: 'Water leak', sub: 'A leak sensor gets wet → alert right away', make(f) {
    return { name: 'Water leak', grp: 'safety', triggers: allDevs().filter(d => d.kind === 'binary_sensor' && d.device_class === 'moisture').map(d => ({ type: 'state', entity: d.entity_id, to: 'on' })), conditions: [],
      actions: [{ type: 'alert', title: '💧 Water leak', message: 'Water detected in the [where]. Check it now.' }], cooldown_min: 30 }; } },
  { key: 'coop', icon: '🐔', title: 'Cold coop', sub: 'Coop below 20° and the heat is off → heat on, alert', make(f) {
    const t = f.pick(/coop/, ['sensor'])[0], heat = f.pick(/chicken heat|heat lamp/, ['switch', 'light'])[0];
    return { name: 'Cold coop', grp: 'animals', triggers: t ? [{ type: 'reading', entity: t.entity_id, op: 'below', value: 20 }] : [],
      conditions: heat ? [{ type: 'state', entity: heat.entity_id, is: 'off' }] : [],
      actions: [...(heat ? [{ type: 'switch', entities: [heat.entity_id], to: 'on' }] : []), { type: 'alert', message: 'Coop is [value]° — heat lamp on' }, { type: 'wait', min: 120 },
        ...(t ? [{ type: 'check', cond: { type: 'reading', entity: t.entity_id, op: 'below', value: 20 } }] : []), { type: 'alert', message: 'Coop is still below 20° after 2 hours' }], cooldown_min: 30 }; } },
  { key: 'laying', icon: '🥚', title: 'Winter laying light', sub: 'Coop light on early for about 14 hours of light', make(f) {
    const l = f.pick(/coop/, ['switch', 'light'], /heat/)[0];
    return { name: 'Winter laying light', grp: 'animals', triggers: [{ type: 'time', at: '04:30', days: [0, 1, 2, 3, 4, 5, 6] }], conditions: [],
      actions: [{ type: 'switch', entities: l ? [l.entity_id] : [], to: 'on' }, { type: 'wait', min: 180 }, { type: 'switch', entities: l ? [l.entity_id] : [], to: 'off' }] }; } },
  { key: 'doorbell', icon: '🔔', title: 'Doorbell flashes the shop', sub: 'Shop lights blink when the doorbell rings', make(f) {
    return { name: 'Doorbell flashes the shop', grp: 'other', triggers: f.doorbell ? [{ type: 'camera', camera: f.doorbell.entity_id, what: 'doorbell' }] : [], conditions: [],
      actions: [{ type: 'flash', entities: f.ids(f.pick(/shop/, ['switch', 'light'], /camera/)), times: 3 }] }; } },
  { key: 'shopoff', icon: '🛠️', title: 'Shop lights off when empty', sub: 'No motion on the shop camera for 30 minutes', make(f) {
    const cam = allDevs().find(d => d.kind === 'camera' && /shop/i.test(devLabel(d)));
    return { name: 'Shop lights off when empty', grp: 'other', triggers: cam ? [{ type: 'camera', camera: cam.entity_id, what: 'still', for_min: 30 }] : [], conditions: [],
      actions: [{ type: 'switch', entities: f.ids(f.pick(/shop/, ['switch', 'light'], /camera/)), to: 'off' }] }; } },
  { key: 'solar', icon: '☀️', title: 'Charge the Tesla from solar', sub: 'Start charging when the panels make more than the house uses', make(f) {
    const ch = carDevices().find(d => d.kind === 'switch' && /charg/i.test(shortName(d)));
    return { name: 'Charge the Tesla from solar', grp: 'weather', triggers: [{ type: 'surplus', op: 'above', watts: 2000, for_min: 10 }], conditions: [{ type: 'sun', is: 'light' }],
      actions: [{ type: 'switch', entities: ch ? [ch.entity_id] : [], to: 'on' }, { type: 'alert', message: 'Extra solar — the car started charging' }], cooldown_min: 120 }; } },
  { key: 'generator', icon: '⚡', title: 'Running on generator', sub: 'Generator starts → extra plugs off to save fuel, alert', make() {
    return { name: 'Running on generator', grp: 'weather', triggers: [{ type: 'generator', to: 'running' }], conditions: [],
      actions: [{ type: 'switch', entities: [], to: 'off' }, { type: 'alert', message: 'On generator power — extra plugs turned off' }] }; } },
  { key: 'wind', icon: '🌬️', title: 'High wind', sub: 'Wind over 35 mph and the garage is open → alert', make(f) {
    const w = allDevs().filter(d => d.kind === 'sensor' && d.device_class === 'wind_speed'), g = w.find(d => /gust/i.test(d.entity_id)) || w[0];
    return { name: 'High wind', grp: 'weather', triggers: g ? [{ type: 'reading', entity: g.entity_id, op: 'above', value: 35 }] : [],
      conditions: f.cover ? [{ type: 'state', entity: f.cover.entity_id, is: 'open' }] : [],
      actions: [{ type: 'alert', title: '🌬️ High wind', message: 'Wind is [value] and the garage is open.', button: 'close_garage' }], cooldown_min: 60 }; } },
  { key: 'trip', icon: '🧳', title: 'Trip on the calendar', sub: 'A “trip” event starts → lock up, lights off, Eco', make(f) {
    const cal = (f.info.calendars || [])[0];
    return { name: 'Trip on the calendar', grp: 'arrive', triggers: cal ? [{ type: 'calendar', entity: cal.entity_id, event: 'start', contains: 'trip', offset: 0 }] : [], conditions: [],
      actions: [{ type: 'switch', entities: f.ids(f.pick(/lamp|light/, ['switch', 'light'], /camera|chicken|heat|coop/)), to: 'off' },
        ...(canUnlock() && f.lock ? [{ type: 'lock', entity: f.lock.entity_id }] : []), ...(f.climate ? [{ type: 'thermostat', entity: f.climate.entity_id, preset: 'eco' }] : [])] }; } },
];
function viewAutoIdeas() {
  header('New automation', { backBtn: true }); tabs('more');
  if (!canAutomate()) { view().innerHTML = '<div class="card">Ask an admin to turn on <b>Can make automations</b> for you.</div>'; return; }
  view().innerHTML = `<p class="small muted" style="margin:0">Pick an idea and adjust it, or build one yourself.</p>
    <a class="btn primary" href="/automation/new/edit">＋ Start from scratch</a>
    <section class="hsec"><div class="lab">Ideas for your house</div><div class="card" style="padding:2px 14px"><div class="list">${AUTO_IDEAS.map(i =>
      `<a class="locrow" href="/automation/new/edit?idea=${i.key}"><div><div class="nm">${i.icon} ${esc(i.title)}</div><div class="small muted">${esc(i.sub)}</div></div><span class="btn sm">Use</span></a>`).join('')}</div></div></section>`;
}

// ---- one automation: summary, history, run now ----
function viewAutomation(id) {
  header('Automation', { backBtn: true }); tabs('more');
  const draw = runs => {
    const a = autoById(id);
    if (!a) { view().innerHTML = '<div class="card">That automation was deleted. <a href="/automations">See all automations</a></div>'; return; }
    header(a.name, { backBtn: true, right: canAutomate() ? `<a class="hdr-link" href="/automation/${a.id}/edit">Edit</a>` : '' });
    const prob = autoProblem(a), doors = (a.actions || []).some(s => ['lock', 'close', 'ask'].includes(s.type) || (s.type === 'alert' && s.button));
    const R = { ran: ['Ran', '#0076B6'], test: ['Test run', '#0076B6'], asked: ['Asked', '#b7791f'], approved: ['You said yes', '#2f855a'], declined: ['You said no', '#5b6b78'], expired: ['No answer — expired', '#5b6b78'], problem: ['Problem', '#c2410c'] };
    view().innerHTML = `${autoNote()}
      <div class="card"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>${a.enabled ? (masterOn() ? 'On' : 'On, but all automations are paused') : 'Off'}</b>
        <button class="tgl" role="switch" id="aen" aria-checked="${a.enabled}" aria-label="On or off" ${canAutomate() ? '' : 'disabled'}></button></div>
        <div class="lab">In plain words</div><div>${esc(autoSummary(a))}</div>
        ${a.cooldown_min ? `<div class="small muted">Won't run again for ${esc(minTxt(a.cooldown_min))} after it runs.</div>` : ''}</div>
      ${prob ? `<div class="card small" style="border-color:#f0b9a8">⚠️ <b>Something isn't found:</b> ${esc(prob)}. Edit it and pick the device again.</div>` : ''}
      ${doors ? '<div class="card small">🔒 Automations can lock the door and close the garage on their own, but never unlock or open them — for that they only ask on your phone, and the button stops working after a few minutes.</div>' : ''}
      ${canAutomate() ? `<div class="row" style="gap:8px"><button class="btn primary grow" id="arun">Run now</button><button class="btn grow" id="adup">Duplicate</button><button class="btn danger" id="adel">Delete</button></div>
        <p class="small muted" style="margin:0">Run now does the steps right away, skipping “Only if”.</p>` : ''}
      <section class="hsec"><div class="lab">What it did</div><div class="card" style="padding:2px 14px"><div class="list">${(runs || []).map(r => `<div class="actrow" style="display:flex;gap:10px;padding:9px 0;border-bottom:1px solid var(--line)"><span style="width:10px;height:10px;border-radius:50%;margin-top:6px;flex:none;background:${(R[r.result] || R.ran)[1]}"></span><div class="grow" style="min-width:0"><b>${(R[r.result] || R.ran)[0]}</b> · <span class="small muted">${esc(dayName(r.at))} ${esc(hm(r.at))}</span>${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}</div></div>`).join('') || '<p class="small muted">Nothing yet.</p>'}</div></div></section>`;
    const en = $('#aen'); if (en) en.onclick = async () => { en.classList.add('busy'); try { Object.assign(a, await run(sb.from('ha_automations').update({ enabled: !a.enabled }).eq('id', a.id).select().single())); } catch {} draw(runs); };
    const rb = $('#arun'); if (rb) rb.onclick = async () => { rb.disabled = true; rb.textContent = 'Running…'; await autoRunNow(a); rb.disabled = false; rb.textContent = 'Run now'; load(); };
    const du = $('#adup'); if (du) du.onclick = async () => {
      const row = { name: `${a.name} (copy)`.slice(0, 60), grp: a.grp, icon: a.icon, enabled: false, triggers: a.triggers, conditions: a.conditions, actions: a.actions, cooldown_min: a.cooldown_min };
      try { const c = await run(sb.from('ha_automations').insert(row).select().single()); S.automations.push(c); toast('Copied — it starts off'); go(`/automation/${c.id}/edit`); } catch {}
    };
    const dl = $('#adel'); if (dl) dl.onclick = async () => {
      if (!confirm(`Delete “${a.name}”? It's taken out of Home Assistant within a few seconds.`)) return;
      await run(sb.from('ha_automations').delete().eq('id', a.id)); S.automations = S.automations.filter(x => x.id !== a.id); toast('Deleted'); go('/automations', true);
    };
  };
  const load = async () => {
    const [, r] = await Promise.all([loadAutomations(), sb.from('ha_automation_runs').select('*').eq('automation_id', id).order('at', { ascending: false }).limit(40)]);
    draw(r.error ? [] : r.data);
  };
  view().innerHTML = '<p class="muted center">Loading…</p>';
  (S.devices?.length ? Promise.resolve() : loadDevices()).then(load).catch(() => draw([]));
}
async function autoRunNow(a, skip = true) {
  if (!autoReady()) { toast('Update the bridge add-on to 1.1.0 first', 4000); return false; }
  if (!bridgeOnline()) toast('The house looks offline — trying anyway…', 3000);
  let since;
  try { const r = await run(sb.from('ha_automations').update({ run_request: { skip_conditions: skip } }).eq('id', a.id).select('run_request').single()); since = Date.parse(r.run_request.at); } catch { return false; }
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const { data } = await sb.from('ha_automations').select('run_result').eq('id', a.id).maybeSingle();
    const res = data?.run_result;
    if (res?.at && Date.parse(res.at) >= since - 2000) { toast(res.ok ? `${a.name}: ${res.text}` : `Didn't run: ${res.text}`, 4500); return res.ok; }
  }
  toast('No answer from the house yet — it may be offline', 4000); return false;
}

// ---- the builder: When → Only if → Do ----
const TRIG_TYPES = [
  ['Time & sun', [['time', 'At a set time', 'Pick days of the week'], ['sun', 'Sunrise or sunset', 'Plus or minus minutes']]],
  ['People & the car', [['presence', 'Someone arrives or leaves', 'A person, the car, the first one home or the last one out']]],
  ['Readings & devices', [['reading', 'A reading goes above or below', 'Coop, freezer, humidor, boiler, outside, wind, power…'], ['state', 'A device changes', 'Garage, door lock, lights, plugs, leak sensor, car plug…']]],
  ['Cameras', [['camera', 'Camera motion or doorbell', 'Motion, no motion for a while, or the doorbell']]],
  ['Power & calendar', [['generator', 'Generator starts or stops', ''], ['surplus', 'Solar makes more than the house uses', ''], ['calendar', 'A calendar event starts or ends', 'e.g. a trip']]],
];
const COND_TYPES = [['Only if', [['sun', "It's dark / it's daylight", ''], ['time', 'Between certain times / days', ''], ['state', 'A device is on, off, open, locked…', ''], ['reading', 'A reading is above or below', ''], ['presence', 'Someone / nobody is home', '']]]];
const ACT_TYPES = () => [
  ['Lights & switches', [['switch', 'Turn lights or plugs on or off', ''], ['scene', 'Run a scene', ''], ['flash', 'Flash lights', 'Good for the doorbell']]],
  ['House', [['thermostat', 'Set the thermostat', 'Temperature or Eco'], ...(canUnlock() ? [['lock', 'Lock a door', ''], ['close', 'Close the garage', ''], ['ask', 'Ask me to open or unlock', 'A phone alert with a button — never opens by itself']] : [])]],
  ['Tell me', [['alert', 'Send a phone alert', ''], ['speak', 'Say it on a speaker', 'Google speakers and displays'], ['snapshot', 'Take a camera picture', '']]],
  ['Timing', [['wait', 'Wait', ''], ['check', 'Continue only if…', 'Check again after waiting']]],
];
const AUTO_DEFAULT = { time: { at: '07:00', days: [0, 1, 2, 3, 4, 5, 6] }, sun: { event: 'sunset', offset: 0, days: [0, 1, 2, 3, 4, 5, 6] }, presence: { who: 'anyone', to: 'home' },
  reading: { op: 'below', value: 32 }, state: {}, camera: { what: 'motion' }, generator: { to: 'running' }, surplus: { op: 'above', watts: 1500, for_min: 10 }, calendar: { event: 'start', offset: 0 },
  switch: { entities: [], to: 'on' }, speak: { speakers: [], message: '', volume: 0 }, scene: { btn: 'on' }, flash: { entities: [], times: 3 }, thermostat: { preset: 'keep' }, alert: { message: '' }, ask: { wait_min: 10 }, wait: { min: 30 }, check: { cond: { type: 'sun', is: 'dark' } } };

// small form helpers for the item sheets
function devSelect(id, list, val, none = 'Pick one…') {
  const groups = new Map();
  for (const d of [...list].sort((a, b) => devLabel(a).localeCompare(devLabel(b)))) { const p = isCar(d) ? carName() : placeName(d); if (!groups.has(p)) groups.set(p, []); groups.get(p).push(d); }
  return `<select id="${id}"><option value="">${esc(none)}</option>${[...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([p, ds]) => `<optgroup label="${esc(p)}">${ds.map(d =>
    `<option value="${esc(d.entity_id)}" ${d.entity_id === val ? 'selected' : ''}>${esc(devLabel(d))}${d.kind === 'sensor' && d.state != null ? ` (${esc(devValue(d).text)})` : ''}</option>`).join('')}</optgroup>`).join('')}</select>`;
}
const optSel = (id, opts, val) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const dayChips = d => `<div class="row" style="gap:6px" id="fdays">${DAY_LETTERS.map((L, i) => `<button type="button" class="chip day" data-fd="${i}" aria-pressed="${(d || [0, 1, 2, 3, 4, 5, 6]).includes(i)}" aria-label="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}">${L}</button>`).join('')}</div>`;
const readDays = s => $$('[data-fd]', s).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => +b.dataset.fd);
const forSel = (val, label = 'For at least') => `<label class="f">${label}${optSel('ffor', [[0, 'Right away'], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [120, '2 hours']], val || 0)}</label>`;
const numVal = (s, id) => { const v = parseFloat($(`#${id}`, s)?.value); return Number.isFinite(v) ? v : null; };
const phoneChips = sel => { const ph = autoInfo().phones || []; return ph.length > 1 ? `<div class="lab">Send to</div><div class="chips" style="flex-wrap:wrap">${ph.map(p => `<button type="button" class="chip" data-ph="${esc(p.service)}" aria-pressed="${(sel || []).includes(p.service)}">${esc(p.name)}</button>`).join('')}</div><span class="small muted">None picked = the usual alert phones.</span>` : ''; };
const readPhones = s => $$('[data-ph]', s).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.ph);
// the short name a trigger goes by in messages ([where]); suggested from the device's room
const roomOf = d => !d ? '' : isCar(d) ? carName() : String(placeName(d) || '').split('›').pop().trim();
const callField = it => `<label class="f">Called in messages <span class="small muted">(fills in [where])</span><input id="fcall" maxlength="40" value="${esc(it.call ?? roomOf(devById(it.entity || it.camera)))}" placeholder="kitchen sink"></label>`;
const wireCall = s => { const d = $('#fdev', s), c = $('#fcall', s); if (!d || !c) return; let auto = !c.value || c.value === roomOf(devById(d.value));
  c.oninput = () => { auto = false; }; d.addEventListener('change', () => { if (auto || !c.value) c.value = roomOf(devById(d.value)); }); };
const readCall = s => { const c = ($('#fcall', s)?.value || '').trim().replace(/[{}%#'"\\]/g, ''); return c ? { call: c } : {}; };
const numericDevs = () => allDevs().filter(d => (d.kind === 'sensor' && d.device_class !== 'timestamp' && !isNaN(parseFloat(d.state))) || (d.kind === 'climate' && !isCar(d)));
const stateDevs = () => allDevs().filter(d => ['switch', 'light', 'cover', 'lock', 'binary_sensor'].includes(d.kind));
const switchDevs = () => allDevs().filter(d => ['switch', 'light'].includes(d.kind) && !isSetting(d) && !isSprinkler(d) && (!isCar(d) || /charg|climate|defrost|seat|steering/i.test(shortName(d))));

// the fields for one item; returns { html, after(sheet), read(sheet) → item | 'error text' }
function itemForm(kind, it) {
  const T = it.type, P = autoInfo().presence || [];
  const stateRow = (devId, val, label) => `<label class="f">${label}<span id="fstwrap">${optSel('fst', stateOpts(devById(devId)), val)}</span></label>`;
  const wireState = s => { const d = $('#fdev', s); if (d) d.onchange = () => { const w = $('#fstwrap', s); if (w) w.innerHTML = optSel('fst', stateOpts(devById(d.value)), ''); }; };
  const multi = (ids, q = '') => {
    const t = norm(q), sel = new Set(ids || []);
    const list = switchDevs().filter(d => sel.has(d.entity_id) || !t || norm(devLabel(d) + ' ' + placeName(d)).includes(t));
    return list.sort((a, b) => devLabel(a).localeCompare(devLabel(b))).map(d => `<label class="chk" style="min-height:40px"><input type="checkbox" data-ms="${esc(d.entity_id)}" ${sel.has(d.entity_id) ? 'checked' : ''}> ${esc(devLabel(d))} <span class="small muted">${esc(isCar(d) ? '' : placeName(d))}</span></label>`).join('') || '<p class="small muted">Nothing matches.</p>';
  };
  const multiBlock = ids => `<input type="search" id="fq" placeholder="Search lights and plugs…"><div id="fms" style="max-height:40vh;overflow:auto;display:flex;flex-direction:column">${multi(ids)}</div>`;
  const wireMulti = s => { let chosen = new Set(it.entities || []); const box = $('#fms', s);
    const wire = () => $$('[data-ms]', box).forEach(c => c.onchange = () => { c.checked ? chosen.add(c.dataset.ms) : chosen.delete(c.dataset.ms); });
    $('#fq', s).oninput = e => { box.innerHTML = multi([...chosen], e.target.value); wire(); }; wire(); s._chosen = () => [...chosen]; };
  const condForm = c => itemForm('cond', c);
  if (kind === 'cond' && T === 'sun') return { html: optSel('fis', [['dark', "It's dark (sunset to sunrise)"], ['light', "It's daylight"]], it.is), read: s => ({ type: T, is: $('#fis', s).value }) };
  if (kind === 'cond' && T === 'time') return condTimeForm(it);
  switch (T) {
    // --- When
    case 'time': return { html: `<label class="f">Time<input type="time" id="fat" value="${esc(it.at || '07:00')}"></label>${dayChips(it.days)}`,
      read: s => { const d = readDays(s); return !$('#fat', s).value ? 'Pick a time' : !d.length ? 'Pick at least one day' : { type: T, at: $('#fat', s).value, days: d }; } };
    case 'sun': return { html: `<label class="f">When${optSel('fev', [['sunset', 'Sunset'], ['sunrise', 'Sunrise']], it.event)}</label>
        <label class="f">Offset${optSel('foff', [-120, -90, -60, -45, -30, -15, 0, 15, 30, 45, 60, 90, 120].map(m => [m, m === 0 ? 'Right at that time' : `${Math.abs(m)} min ${m < 0 ? 'before' : 'after'}`]), it.offset || 0)}</label>${dayChips(it.days)}`,
      read: s => { const d = readDays(s); return !d.length ? 'Pick at least one day' : { type: T, event: $('#fev', s).value, offset: +$('#foff', s).value, days: d }; } };
    case 'presence': {
      if (kind === 'cond') return { html: `<label class="f">Who${optSel('fwho', [['someone', 'Someone'], ['nobody', 'Nobody'], ...P.map(p => [p.entity_id, p.name])], it.who)}</label>
          <label class="f">Is${optSel('fis', [['home', 'Home'], ['away', 'Away']], it.is)}</label><span class="small muted">“Is” only matters for one person or the car.</span>`,
        read: s => ({ type: T, who: $('#fwho', s).value, is: $('#fis', s).value }) };
      return { html: `${P.length ? '' : '<p class="small muted">No people or car found in Home Assistant yet. Install the Home Assistant Companion app on each phone (it adds a person), and Teslemetry adds the car.</p>'}
          <label class="f">Who${optSel('fwho', [...P.map(p => [p.entity_id, `${p.name}${p.kind === 'car' ? ' (car)' : ''}`]), ['anyone', 'Anyone'], ['first', 'The first one home (nobody was home)'], ['last', 'The last one out (everyone has left)']], it.who)}</label>
          <label class="f">Does what${optSel('fto', [['home', 'Arrives home'], ['away', 'Leaves home']], it.to)}</label>${forSel(it.for_min, 'And stays that way for')}`,
        read: s => { const who = $('#fwho', s).value; return { type: T, who, to: who === 'first' ? 'home' : who === 'last' ? 'away' : $('#fto', s).value, for_min: +$('#ffor', s).value || 0 }; } };
    }
    case 'state': {
      const v = kind === 'cond' ? it.is : it.to;
      return { html: `<label class="f">Device${devSelect('fdev', stateDevs(), it.entity)}</label>${stateRow(it.entity, v, kind === 'cond' ? 'Is' : 'Becomes')}${kind === 'cond' ? '' : forSel(it.for_min) + callField(it)}`,
        after: s => { wireState(s); wireCall(s); },
        read: s => { const e = $('#fdev', s).value; if (!e) return 'Pick a device'; const st = $('#fst', s).value; return kind === 'cond' ? { type: T, entity: e, is: st } : { type: T, entity: e, to: st, for_min: +$('#ffor', s).value || 0, ...readCall(s) }; } };
    }
    case 'reading': return { html: `<label class="f">Reading${devSelect('fdev', numericDevs(), it.entity)}</label>
        <div class="row" style="gap:8px;flex-wrap:nowrap">${optSel('fop', [['below', 'Below'], ['above', 'Above']], it.op)}<input type="number" id="fval" inputmode="decimal" step="any" value="${esc(it.value ?? '')}" style="max-width:130px"></div>${kind === 'cond' ? '' : forSel(it.for_min) + callField(it)}`,
      after: s => { if (kind !== 'cond') wireCall(s); },
      read: s => { const e = $('#fdev', s).value, v = numVal(s, 'fval'); if (!e) return 'Pick a reading'; if (v == null) return 'Enter a number';
        return { type: T, entity: e, op: $('#fop', s).value, value: v, ...(kind === 'cond' ? {} : { for_min: +$('#ffor', s).value || 0, ...readCall(s) }) }; } };
    case 'camera': {
      const cams = (autoInfo().cameras || []).filter(c => c.motion || c.doorbell).map(c => devById(c.entity_id)).filter(Boolean);
      return { html: `${cams.length ? '' : '<p class="small muted">No cameras with motion found yet (the bridge 1.1.0 reports them).</p>'}<label class="f">Camera${devSelect('fdev', cams, it.camera)}</label>
          <label class="f">When there's${optSel('fwhat', [['motion', 'Motion'], ['still', 'No motion for a while'], ['doorbell', 'A doorbell press']], it.what)}</label>
          <label class="f">No motion for${optSel('fmin', [[10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [120, '2 hours']], it.for_min || 30)}</label>`,
        read: s => { const c = $('#fdev', s).value; if (!c) return 'Pick a camera'; const w = $('#fwhat', s).value;
          if (w === 'doorbell' && !(autoInfo().cameras || []).find(x => x.entity_id === c)?.doorbell) return "That camera doesn't have a doorbell";
          return { type: T, camera: c, what: w, ...(w === 'still' ? { for_min: +$('#fmin', s).value } : {}) }; } };
    }
    case 'generator': return { html: optSel('fto', [['running', 'Starts running (power is out)'], ['stopped', 'Stops (back to Ready)']], it.to), read: s => ({ type: T, to: $('#fto', s).value }) };
    case 'surplus': return { html: `<label class="f">Solar makes${optSel('fop', [['above', 'More than the house uses, by at least'], ['below', 'Less than the house uses, by']], it.op)}</label>
        <label class="f">Watts<input type="number" id="fw" inputmode="numeric" value="${esc(it.watts ?? 1500)}"></label>${forSel(it.for_min ?? 10)}
        <span class="small muted">Uses the SolarEdge inverters and Sense. The shop subpanel isn't in Sense, so this is close, not exact.</span>`,
      read: s => { const w = numVal(s, 'fw'); return !w || w < 50 ? 'Enter at least 50 watts' : { type: T, op: $('#fop', s).value, watts: Math.round(w), for_min: +$('#ffor', s).value || 0 }; } };
    case 'calendar': {
      const C = autoInfo().calendars || [];
      return { html: `${C.length ? '' : '<p class="small muted">No calendars in Home Assistant yet. Add the Google Calendar integration there (Settings → Devices &amp; services), then they show up here.</p>'}
          <label class="f">Calendar${optSel('fcal', [['', 'Pick one…'], ...C.map(c => [c.entity_id, c.name])], it.entity)}</label>
          <label class="f">When an event${optSel('fev', [['start', 'Starts'], ['end', 'Ends']], it.event)}</label>
          <label class="f">How early${optSel('foff', [[0, 'Right then'], [-15, '15 minutes before'], [-60, '1 hour before'], [-180, '3 hours before'], [-1440, 'A day before']], it.offset || 0)}</label>
          <label class="f">Only events with this word (optional)<input id="fkw" value="${esc(it.contains || '')}" placeholder="trip" maxlength="40"></label>`,
        read: s => { const c = $('#fcal', s).value; return !c ? 'Pick a calendar' : { type: T, entity: c, event: $('#fev', s).value, offset: +$('#foff', s).value, contains: $('#fkw', s).value.trim().replace(/[^\w ]/g, '').slice(0, 40) }; } };
    }
    // --- Do
    case 'switch': return { html: `<label class="f">Turn${optSel('fto', [['on', 'On'], ['off', 'Off']], it.to)}</label>${multiBlock(it.entities)}`, after: wireMulti,
      read: s => { const e = s._chosen(); return !e.length ? 'Pick at least one light or plug' : { type: T, entities: e, to: $('#fto', s).value }; } };
    case 'flash': return { html: `<label class="f">How many times${optSel('ftimes', [[2, '2'], [3, '3'], [5, '5'], [8, '8']], it.times || 3)}</label>${multiBlock(it.entities)}`, after: wireMulti,
      read: s => { const e = s._chosen(); return !e.length ? 'Pick at least one light' : { type: T, entities: e, times: +$('#ftimes', s).value }; } };
    case 'scene': {
      const L = sortedScenes();
      return { html: `<label class="f">Scene${optSel('fsc', [['', 'Pick one…'], ...L.map(x => [x.id, x.name])], it.scene_id)}</label><label class="f">Button${optSel('fbtn', [['on', 'On (or Run)'], ['off', 'Off']], it.btn)}</label>`,
        read: s => { const id = $('#fsc', s).value; return !id ? 'Pick a scene' : { type: T, scene_id: id, btn: sceneById(id)?.mode === 'single' ? 'run' : $('#fbtn', s).value }; } };
    }
    case 'thermostat': return { html: `<label class="f">Thermostat${devSelect('fdev', allDevs().filter(d => d.kind === 'climate' && !isCar(d)), it.entity)}</label>
        <label class="f">Temperature (optional)<input type="number" id="ft" inputmode="numeric" min="40" max="90" value="${esc(it.temperature ?? '')}" placeholder="leave as is"></label>
        <label class="f">Eco${optSel('fpre', [['keep', 'Leave as is'], ['eco', 'Eco on'], ['none', 'Eco off']], it.preset || 'keep')}</label>`,
      read: s => { const e = $('#fdev', s).value, t = numVal(s, 'ft'), p = $('#fpre', s).value; if (!e) return 'Pick the thermostat'; if (t != null && (t < 40 || t > 90)) return 'Pick 40–90°';
        if (t == null && p === 'keep') return 'Set a temperature or Eco'; return { type: T, entity: e, ...(t != null ? { temperature: Math.round(t) } : {}), ...(p !== 'keep' ? { preset: p } : {}) }; } };
    case 'lock': case 'close': return { html: `<label class="f">${T === 'lock' ? 'Lock' : 'Close'}${devSelect('fdev', allDevs().filter(d => d.kind === (T === 'lock' ? 'lock' : 'cover')), it.entity)}</label>`,
      read: s => { const e = $('#fdev', s).value; return !e ? 'Pick one' : { type: T, entity: e }; } };
    case 'ask': return { html: `<p class="small muted" style="margin:0">Sends a phone alert with a button. Nothing opens unless someone taps it, and the button stops working after the time below.</p>
        <label class="f">Open or unlock${devSelect('fdev', allDevs().filter(d => ['lock', 'cover'].includes(d.kind)), it.entity)}</label>
        <label class="f">Question (optional)<input id="fq2" value="${esc(it.question || '')}" maxlength="120" placeholder="Open the garage?"></label>
        <label class="f">Button works for${optSel('fwait', [[2, '2 minutes'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes']], it.wait_min || 10)}</label>${phoneChips(it.to)}`,
      read: s => { const e = $('#fdev', s).value; if (!e) return 'Pick the door or garage';
        return { type: T, entity: e, what: devById(e)?.kind === 'lock' ? 'unlock' : 'open', question: $('#fq2', s).value.trim(), wait_min: +$('#fwait', s).value, to: readPhones(s) }; } };
    case 'alert': {
      const btns = [['', 'No button'], ...(allDevs().some(d => d.kind === 'cover') ? [['close_garage', 'Close garage']] : []), ...(allDevs().some(d => d.kind === 'lock') ? [['lock_doors', 'Lock doors']] : [])];
      return { html: `<label class="f">Title (optional)<input id="fti" value="${esc(it.title || '')}" maxlength="80" placeholder="${esc('the automation\'s name')}"></label>
          <label class="f">Message<textarea id="fmsg" rows="3" maxlength="300">${esc(it.message || '')}</textarea></label>
          <span class="small muted">Type <b>[where]</b> for which sensor started it (its “Called in messages” name), <b>[value]</b> for the reading (like 19°), <b>[time]</b> for the time.</span>
          <label class="f">Button on the alert${optSel('fbtn', btns, it.button || '')}</label>${phoneChips(it.to)}`,
        read: s => { const m = $('#fmsg', s).value.trim(); return !m ? 'Type a message' : { type: T, title: $('#fti', s).value.trim(), message: m, ...($('#fbtn', s).value ? { button: $('#fbtn', s).value } : {}), to: readPhones(s) }; } };
    }
    case 'speak': {
      const SP = autoInfo().speakers || [];
      return { html: `${SP.length ? '' : '<p class="small muted">No Google speakers found yet. In Home Assistant, add the <b>Google Cast</b> integration (Settings → Devices &amp; services — it\'s usually under Discovered), then update the bridge to 1.2.0.</p>'}
          ${autoInfo().tts && !autoInfo().tts.length && SP.length ? '<p class="small muted">⚠️ Home Assistant has no text-to-speech yet — add <b>Google Translate text-to-speech</b> under Settings → Devices &amp; services.</p>' : ''}
          <div class="lab">Speakers</div><div class="chips" style="flex-wrap:wrap">${SP.map(p => `<button type="button" class="chip" data-sp="${esc(p.entity_id)}" aria-pressed="${(it.speakers || []).includes(p.entity_id)}">${esc(p.name)}</button>`).join('')}</div>
          <label class="f">Say<textarea id="fmsg" rows="3" maxlength="300" placeholder="Water detected under the kitchen sink">${esc(it.message || '')}</textarea></label>
          <span class="small muted"><b>[where]</b> = which sensor started it, <b>[value]</b> = the reading, <b>[time]</b> = the time.</span>
          <label class="f">Volume${optSel('fvol', [[0, 'Leave as it is'], [30, '30%'], [50, '50%'], [70, '70%'], [100, '100% (loud)']], it.volume || 0)}</label>
          <span class="small muted">It interrupts whatever the speaker is playing.</span>`,
        after: s => $$('[data-sp]', s).forEach(b => b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'))),
        read: s => { const sp = $$('[data-sp]', s).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.sp), m = $('#fmsg', s).value.trim();
          return !sp.length ? 'Pick at least one speaker' : !m ? 'Type what to say' : { type: T, speakers: sp, message: m, volume: +$('#fvol', s).value || 0 }; } };
    }
    case 'snapshot': return { html: `<label class="f">Camera${devSelect('fdev', allDevs().filter(d => d.kind === 'camera'), it.camera)}</label><span class="small muted">The picture shows on that camera in the app.</span>`,
      read: s => { const c = $('#fdev', s).value; return !c ? 'Pick a camera' : { type: T, camera: c }; } };
    case 'wait': return { html: `<label class="f">Wait${optSel('fmin', [[1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours'], [360, '6 hours'], [480, '8 hours'], [720, '12 hours']], it.min || 30)}</label>`,
      read: s => ({ type: T, min: +$('#fmin', s).value }) };
    case 'check': {
      const c = it.cond || { type: 'sun', is: 'dark' }, inner = condForm(c);
      return { html: `<p class="small muted" style="margin:0">If this isn't true, the steps after it are skipped.</p><label class="f">Check${optSel('fct', COND_TYPES[0][1].map(([k, l]) => [k, l]), c.type)}</label><div id="fcin">${inner.html}</div>`,
        after: s => { inner.after?.(s); $('#fct', s).onchange = e => { const f2 = condForm({ type: e.target.value, ...AUTO_DEFAULT[e.target.value] }); $('#fcin', s).innerHTML = f2.html; f2.after?.(s); s._inner = f2; }; s._inner = inner; },
        read: s => { const r = s._inner.read(s); return typeof r === 'string' ? r : { type: T, cond: r }; } };
    }
  }
  return { html: '<p class="muted">Unknown item.</p>', read: () => 'Unknown item' };
}
function condTimeForm(it) {
  return { html: `<div class="row" style="gap:8px;flex-wrap:nowrap"><label class="f grow">After<input type="time" id="faf" value="${esc(it.after || '')}"></label><label class="f grow">Before<input type="time" id="fbf" value="${esc(it.before || '')}"></label></div>${dayChips(it.days)}<span class="small muted">Leave a time empty to only use the days. “After 9 pm, before 6 am” runs overnight.</span>`,
    read: s => { const d = readDays(s), af = $('#faf', s).value, bf = $('#fbf', s).value; if (!d.length) return 'Pick at least one day'; if (!af && !bf && d.length === 7) return 'Pick a time or some days';
      return { type: 'time', ...(af ? { after: af } : {}), ...(bf ? { before: bf } : {}), days: d }; } };
}
// sheet: pick a type, then fill it in
function openTypePicker(kind, onPick) {
  const groups = kind === 'trig' ? TRIG_TYPES : kind === 'cond' ? COND_TYPES : ACT_TYPES();
  const s = sheet(`<h3>${kind === 'trig' ? 'Start when…' : kind === 'cond' ? 'Only if…' : 'Then do…'}</h3>${groups.map(([g, list]) => `<div class="lab">${esc(g)}</div><div class="card" style="padding:2px 14px"><div class="list">${list.map(([k, l, sub]) =>
    `<button class="locrow" style="width:100%;border:0;background:none;text-align:left;cursor:pointer;font:inherit" data-ty="${k}"><div><div class="nm">${esc(l)}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div><span class="muted">›</span></button>`).join('')}</div></div>`).join('')}`);
  $$('[data-ty]', s).forEach(b => b.onclick = () => onPick({ type: b.dataset.ty, ...structuredClone(AUTO_DEFAULT[b.dataset.ty] || {}) }));
}
function openItemSheet(kind, item, onSave, onDelete) {
  const f = itemForm(kind, item);
  const title = kind === 'trig' ? 'When' : kind === 'cond' ? 'Only if' : 'Step';
  const s = sheet(`<h3>${title}</h3>${f.html}<div class="row" style="gap:8px"><button class="btn primary grow" id="fok">Done</button>${onDelete ? '<button class="btn danger" id="fdel">Remove</button>' : ''}</div>`);
  $$('[data-fd]', s).forEach(b => b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
  $$('[data-ph]', s).forEach(b => b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
  f.after?.(s);
  // the "check" step swaps its inner form, so its day / phone chips are wired after each swap
  s.addEventListener('click', e => { const b = e.target.closest('[data-fd]'); if (b && !b.onclick) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
  $('#fok', s).onclick = () => { const r = f.read(s); if (typeof r === 'string') return toast(r); closeSheet(); onSave(r); };
  const d = $('#fdel', s); if (d) d.onclick = () => { closeSheet(); onDelete(); };
}
function viewAutoEdit(id, params) {
  const isNew = id === 'new';
  header(isNew ? 'New automation' : 'Edit automation', { backBtn: true }); tabs('more');
  if (!canAutomate()) { view().innerHTML = '<div class="card">Ask an admin to turn on <b>Can make automations</b> for you.</div>'; return; }
  const start = () => {
    if (!S.automations) { view().innerHTML = autoNote(); return; }
    const ex = isNew ? null : autoById(id);
    if (!isNew && !ex) { view().innerHTML = '<div class="card">That automation was deleted.</div>'; return; }
    const idea = isNew && AUTO_IDEAS.find(i => i.key === params?.get('idea'));
    const a = ex ? structuredClone(ex) : { name: '', grp: 'other', enabled: true, triggers: [], conditions: [], actions: [], cooldown_min: 0, ...(idea ? idea.make(autoFinders()) : {}) };
    a.cooldown_min = a.cooldown_min || 0;
    let dirty = !!idea;
    const rowsOf = (list, kind, text) => list.map((x, i) => `<div class="erow" style="gap:6px"><button class="grow" data-edit="${kind}:${i}" style="border:0;background:var(--surface-2);border-radius:10px;padding:10px 12px;text-align:left;font:inherit;color:inherit;cursor:pointer;min-height:44px">${esc(text(x))} <span class="muted">›</span></button>
      ${kind === 'act' && list.length > 1 ? `<button class="btn sm" data-up="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn sm" data-down="${i}" aria-label="Move down" ${i === list.length - 1 ? 'disabled' : ''}>↓</button>` : ''}</div>`).join('');
    const draw = () => {
      view().innerHTML = `${autoNote()}
        <label class="f">Name<input id="aname" value="${esc(a.name)}" maxlength="60" placeholder="e.g. Cold coop"></label>
        <label class="f">Group${optSel('agrp', AUTO_GROUPS, a.grp)}</label>
        <section class="card"><div class="row" style="justify-content:space-between"><div><b>1 · When</b><div class="small muted">Any one of these starts it</div></div></div>
          ${rowsOf(a.triggers, 'trig', trigText)}<button class="btn sm" id="addtrig">＋ ${a.triggers.length ? 'Add another trigger' : 'Add a trigger'}</button></section>
        <section class="card"><div><b>2 · Only if</b><div class="small muted">All of these must be true · optional</div></div>
          ${rowsOf(a.conditions, 'cond', condText)}<button class="btn sm" id="addcond">＋ Add condition</button></section>
        <section class="card"><div><b>3 · Do</b><div class="small muted">In this order</div></div>
          ${rowsOf(a.actions, 'act', actText)}<button class="btn sm" id="addact">＋ Add step</button></section>
        <section class="card"><b>Options</b><label class="f">Don't run again for${optSel('acool', [[0, 'No wait'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [720, '12 hours'], [1440, '1 day']], a.cooldown_min)}</label>
          <label class="chk"><input type="checkbox" id="aon" ${a.enabled ? 'checked' : ''}> On</label></section>
        ${(a.triggers.length && a.actions.length) ? `<div class="card small"><b>In plain words:</b> ${esc(autoSummary(a))}</div>` : ''}
        <div class="row" style="gap:8px"><button class="btn grow" id="atest">Save &amp; test</button><button class="btn primary grow" id="asave">Save</button></div>
        <p class="small muted" style="margin:0">Saved into Home Assistant as “Automation: ${esc(a.name || '…')}”, so it runs on the Pi even if the internet is down. Change it here, not in Home Assistant.</p>`;
      $('#aname').oninput = e => { a.name = e.target.value; dirty = true; };
      $('#agrp').onchange = e => { a.grp = e.target.value; dirty = true; };
      $('#acool').onchange = e => { a.cooldown_min = +e.target.value; dirty = true; };
      $('#aon').onchange = e => { a.enabled = e.target.checked; dirty = true; };
      const listOf = k => k === 'trig' ? a.triggers : k === 'cond' ? a.conditions : a.actions;
      const add = k => openTypePicker(k, item => openItemSheet(k, item, r => { listOf(k).push(r); dirty = true; draw(); }));
      $('#addtrig').onclick = () => { if (a.triggers.length >= 10) return toast('Up to 10 triggers'); add('trig'); };
      $('#addcond').onclick = () => { if (a.conditions.length >= 10) return toast('Up to 10 conditions'); add('cond'); };
      $('#addact').onclick = () => { if (a.actions.length >= 20) return toast('Up to 20 steps'); add('act'); };
      $$('[data-edit]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.edit.split(':'), L = listOf(k);
        openItemSheet(k, structuredClone(L[+i]), r => { L[+i] = r; dirty = true; draw(); }, () => { L.splice(+i, 1); dirty = true; draw(); }); });
      $$('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; [a.actions[i - 1], a.actions[i]] = [a.actions[i], a.actions[i - 1]]; dirty = true; draw(); });
      $$('[data-down]').forEach(b => b.onclick = () => { const i = +b.dataset.down; [a.actions[i + 1], a.actions[i]] = [a.actions[i], a.actions[i + 1]]; dirty = true; draw(); });
      const save = async test => {
        a.name = a.name.trim();
        if (!a.name) return toast('Give it a name');
        if (!a.triggers.length) return toast('Add at least one “When”');
        if (!a.actions.some(s => !['wait', 'check'].includes(s.type))) return toast('Add at least one step that does something');
        const empty = a.actions.find(s => ['switch', 'flash'].includes(s.type) && !(s.entities || []).length);
        if (empty) return toast('A step has no lights picked — tap it to pick some');
        const row = { name: a.name, grp: a.grp, icon: a.icon || 'bolt', enabled: a.enabled, triggers: a.triggers, conditions: a.conditions, actions: a.actions, cooldown_min: a.cooldown_min };
        $('#asave').disabled = $('#atest').disabled = true;
        try {
          const saved = await run(ex ? sb.from('ha_automations').update(row).eq('id', ex.id).select().single() : sb.from('ha_automations').insert(row).select().single());
          S.automations = [...(S.automations || []).filter(x => x.id !== saved.id), saved]; dirty = false;
          toast(`${saved.name} saved — Home Assistant has it within a few seconds`, 3500);
          if (test) { if (!saved.enabled) toast('Turn it on to test it', 3500); else { toast('Saved — sending it to the house, then testing…', 15000); await sleep(16000); await autoRunNow(saved); } }
          go(`/automation/${saved.id}`, true);
        } catch { const sv = $('#asave'), tv = $('#atest'); if (sv) sv.disabled = false; if (tv) tv.disabled = false; }
      };
      $('#asave').onclick = () => save(false);
      $('#atest').onclick = () => save(true);
      const missing = idea && (!a.triggers.length || a.actions.some(s => ['switch', 'flash'].includes(s.type) && !(s.entities || []).length));
      if (missing && !draw.warned) { draw.warned = true; toast("Some parts weren't found automatically — tap them to pick", 4000); }
    };
    draw();
  };
  view().innerHTML = '<p class="muted center">Loading…</p>';
  Promise.all([S.automations ? null : loadAutomations(), S.devices?.length ? null : loadDevices()]).then(start).catch(start);
}

// ---------- ORGANIZER (search) ----------
function viewOrganizer() {
  header('Organizer'); tabs('org');
  view().innerHTML = `<div class="search"><input type="search" id="q" placeholder="Search boxes, items and tools…" value="${esc(S.q)}" autocomplete="off" enterkeyhint="search">
    <div class="chips" id="catRow"></div><div class="chips" id="subRow"></div></div>
    <div class="qa"><a class="qbtn primary" href="/scan">${ICON.scan}Scan label</a><a class="qbtn" href="/new">${ICON.add}New box</a><a class="qbtn" href="/labels"><svg viewBox="0 0 24 24"><path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z"/></svg>Labels</a></div>
    <a class="wbtn" id="shopLink" href="/shopping"><span style="font-size:24px" aria-hidden="true">🛒</span><span class="grow"><b>Shopping list</b><br><span class="small">${S.shopErr ? 'parts and supplies to buy' : shopSummary()}</span></span><span aria-hidden="true">›</span></a>
    <a class="wbtn" id="toolsLink" href="/tools"><span style="font-size:24px" aria-hidden="true">🔧</span><span class="grow"><b>Tools</b><br><span class="small">${S.toolsErr ? 'lend and track tools' : toolsSummary()}</span></span><span aria-hidden="true">›</span></a>
    <section class="hsec" id="blds"><div class="row" style="justify-content:space-between"><div class="lab">Buildings</div><a class="small" href="/places">All places ›</a></div>
      <div class="grid2">${buildings().map(l => { const sm = placeSummary(l); return `<a class="bld" href="/loc/${esc(l.code)}"><span class="nm">${esc(l.name)}</span><span class="small muted">${esc(sm.text || ' ')}</span><span class="count" style="align-self:flex-start">${plural(sm.boxes, 'box')}</span></a>`; }).join('')}</div></section>
    <div id="results"></div>`;
  const q = $('#q');
  q.oninput = () => { S.q = q.value; results(); };
  const drawChips = () => {
    if (S.cat && !ix.cat.get(S.cat)) S.cat = '';
    $('#catRow').innerHTML = `<button class="chip" data-cat="" aria-pressed="${!S.cat}">All</button>${topCats().map(c => catChip(c, S.cat === c.id)).join('')}`;
    const main = ix.cat.get(S.cat); const subs = main ? subCats(main) : [];
    if (!subs.some(c => c.id === S.sub)) S.sub = '';
    $('#subRow').hidden = !subs.length;
    $('#subRow').innerHTML = subs.length ? `<button class="chip" data-sub="" aria-pressed="${!S.sub}">All ${esc(main.name)}</button>${subs.map(c => catChip(c, S.sub === c.id, 'data-sub')).join('')}` : '';
    $$('#catRow [data-cat]').forEach(b => b.onclick = () => { S.cat = b.dataset.cat; S.sub = ''; drawChips(); results(); });
    $$('#subRow [data-sub]').forEach(b => b.onclick = () => { S.sub = b.dataset.sub; drawChips(); results(); });
  };
  drawChips();
  results();
}
function results() {
  const toks = norm(S.q).split(/\s+/).filter(Boolean);
  for (const id of ['#blds', '#toolsLink', '#shopLink']) { const bl = $(id); if (bl) bl.hidden = !!(toks.length || S.cat); }
  const tl = toks.length && !S.cat ? toolMatches(toks) : [];
  let boxes = S.boxes.filter(b => S.sub ? b.category_id === S.sub : !S.cat || inCat(b, S.cat));
  let out;
  if (!toks.length) {
    out = [...boxes].sort((a, b) => catRank(a) - catRank(b) || a.code.localeCompare(b.code, undefined, { numeric: true })).map(b => ({ b, hits: [] }));
  } else {
    out = [];
    for (const b of boxes) {
      const its = ix.itemsByBox.get(b.id) || [];
      const c = ix.cat.get(b.category_id);
      const head = norm([b.code, b.title, b.notes, catPath(c), locText(b.location_id)].join(' '));
      const hay = head + ' ' + norm(its.map(i => i.name + ' ' + i.notes).join(' '));
      if (!toks.every(t => hay.includes(t))) continue;
      const hits = its.filter(i => toks.some(t => norm(i.name + ' ' + i.notes).includes(t)));
      const score = (norm(b.code) === toks.join('-') || norm(b.code) === toks.join('') ? 1000 : 0) + toks.filter(t => head.includes(t)).length * 10 + hits.length;
      out.push({ b, hits, score });
    }
    out.sort((x, y) => y.score - x.score || x.b.code.localeCompare(y.b.code, undefined, { numeric: true }));
  }
  const total = S.items.reduce((s, i) => s + (i.qty || 0), 0);
  const el = $('#results');
  if (!S.boxes.length && !tl.length) {
    el.innerHTML = `<div class="card center"><h2 style="justify-content:center">Welcome!</h2><p class="muted" style="margin:0">Start by adding the places you store things (garage shelf, attic…), then add boxes.</p>
      <a class="btn primary" href="/new-place">Add a place</a><a class="btn" href="/new">Add a box</a></div>`;
    return;
  }
  const nDestroyed = S.allBoxes.length - S.boxes.length;
  const destroyedLink = nDestroyed && !toks.length ? `<a class="small" style="padding:0 2px" href="/destroyed">Destroyed boxes (${nDestroyed}) ›</a>` : '';
  if (toks.length) {
    el.innerHTML = `${tl.length ? `<div class="card" style="padding:10px 14px 4px;margin-bottom:12px"><h2>Tools <span class="count">${tl.length}</span></h2><div class="list">${tl.slice(0, 50).map(t => toolRow(t, toks)).join('')}</div></div>` : ''}<div class="small muted" style="padding:0 2px 6px">${plural(out.length, 'box')} found</div>
      <div class="card" style="padding:4px 14px"><div class="list">${out.slice(0, 300).map(r => boxRow(r.b, r.hits, toks)).join('') || '<p class="muted">Nothing matches that search.</p>'}</div></div>`;
  } else {
    const groups = []; for (const r of out) { const c = ix.cat.get(r.b.category_id); const g = groups[groups.length - 1]; if (g && g.c === c) g.rows.push(r); else groups.push({ c, rows: [r] }); }
    el.innerHTML = `<div class="small muted" style="padding:0 2px 6px">${plural(boxes.length, 'box')} · ${total.toLocaleString()} items · by type</div>
      ${groups.map(g => `<div class="card" style="padding:10px 14px 4px;margin-bottom:12px"><h2><span class="row" style="gap:8px"><span class="dot" style="background:${esc(g.c?.color || '#999')}"></span>${esc(g.c ? catPath(g.c) : 'No category')}</span><span class="count">${g.rows.length}</span></h2>
        <div class="list">${g.rows.map(r => boxRow(r.b)).join('')}</div></div>`).join('') || '<div class="card muted">No boxes in this category yet.</div>'}
      ${destroyedLink}`;
  }
  hydrate(el);
}

function viewDestroyed() {
  header('Destroyed boxes', { backBtn: true }); tabs('org');
  const dead = S.allBoxes.filter(b => b.destroyed_at).sort((a, b) => b.destroyed_at.localeCompare(a.destroyed_at));
  view().innerHTML = `<div class="small muted" style="padding:0 2px">${plural(dead.length, 'box')} marked destroyed, newest first. Open one to see what was in it, or to undo.</div>
    <div class="card" style="padding:4px 14px"><div class="list">${dead.map(b => `<div><div class="small" style="padding-top:8px;color:var(--bad);font-weight:700">Destroyed ${fmtDate(b.destroyed_at)}${b.destroyed_by ? ` · ${esc(memberName(b.destroyed_by))}` : ''}</div>${boxRow(b)}</div>`).join('') || '<p class="muted">No destroyed boxes.</p>'}</div></div>`;
  hydrate(view());
}

// ---------- BOX ----------
async function viewBox(code) {
  code = cleanCode(code);
  const b = ix.boxByCode.get(code);
  tabs('org');
  if (!b) {
    header(code, { backBtn: true });
    const known = ix.locByCode.get(code);
    if (known) return go(`/loc/${code}`, true);
    view().innerHTML = `<div class="card center"><h2 style="justify-content:center">No box ${esc(code)} yet</h2>
      <p class="muted" style="margin:0">This label hasn't been set up. Create the box now and add what's in it.</p>
      <a class="btn primary" href="/new?code=${encodeURIComponent(code)}">Create box ${esc(code)}</a></div>`;
    return;
  }
  header(b.code, { backBtn: true });
  const dead = !!b.destroyed_at;
  const c = ix.cat.get(b.category_id);
  const items = (ix.itemsByBox.get(b.id) || []).slice().sort((x, y) => x.name.localeCompare(y.name));
  const photos = ix.photosByBox.get(b.id) || [];
  const rerender = () => viewBox(b.code);
  view().innerHTML = `
    <div class="hero"><div class="row"><span class="bigcode">${esc(b.code)}</span><button class="chip" id="catBtn">${c ? `<span class="dot" style="background:${esc(c.color)}"></span>${esc(catPath(c))}` : 'Category'}</button></div>
      <input class="title" id="title" value="${esc(b.title)}" placeholder="Name this box (e.g. Tree lights)"></div>
    <div class="where"><div class="grow">${b.location_id ? `<div class="lab">Stored at</div><a href="/loc/${esc(ix.loc.get(b.location_id)?.code)}">📍 ${esc(whereText(b))}</a>` : '<div class="lab">Stored at</div><span class="muted">No location set</span>'}</div>
      <button class="btn sm primary" id="moveBtn">Move</button></div>
    <div class="card"><h2>Photos <span class="muted small">${photos.length || ''}</span></h2>${photoGrid(photos, 'boxPhotos')}</div>
    <div class="card"><h2>Contents <span class="row"><span class="muted small">${plural(items.reduce((s, i) => s + i.qty, 0), 'item')}</span><button class="btn sm" id="pasteBtn">Add a list</button></span></h2>
      <form class="additem" id="addItem"><input id="itemName" placeholder="Add an item…" autocomplete="off" enterkeyhint="done"><input id="itemQty" type="number" min="1" value="1" inputmode="numeric" aria-label="Quantity"><button class="btn primary">Add</button></form>
      <div class="list">${items.map(i => `<div class="item" data-item="${i.id}"><div><div>${esc(i.name)}</div>${i.notes ? `<div class="n">${esc(i.notes)}</div>` : ''}</div><span class="q">×${i.qty}</span></div>`).join('') || '<p class="muted small" style="margin:4px 0">Nothing listed yet.</p>'}</div></div>
    <div class="card"><h2>Notes</h2><textarea id="notes" placeholder="Anything else worth knowing about this box">${esc(b.notes)}</textarea></div>
    ${labelCard('box', b)}
    <details class="card" id="hist"><summary class="lab" style="cursor:pointer">Move history</summary><div class="log small muted">Loading…</div></details>
    <div class="small muted center">Added ${fmtDate(b.created_at)}${b.created_by ? ' by ' + esc(memberName(b.created_by)) : ''} · updated ${fmtDate(b.updated_at)}</div>
    ${dead || !S.me.is_admin ? '' : '<button class="btn" id="killBox">Mark as destroyed…</button>'}
    <button class="btn danger" id="delBox">Delete this box</button>`;
  if (dead) view().insertAdjacentHTML('afterbegin', `<div class="card" style="border-color:var(--bad);background:var(--bad-soft)"><h2 style="color:var(--bad)">Destroyed</h2>
    <div>Marked destroyed on <b>${fmtDate(b.destroyed_at)}</b>${b.destroyed_by ? ` by ${esc(memberName(b.destroyed_by))}` : ''}.${b.location_id ? ` It was stored at ${esc(whereText(b))}.` : ''}</div>
    <div class="small muted">It's kept here for the record but no longer shows on shelves, in search or in labels.</div>
    ${S.me.is_admin ? '<button class="btn sm" id="unkill" style="align-self:flex-start">Undo — not destroyed</button>' : ''}</div>`);

  const save = async patch => { const row = await run(sb.from('boxes').update(patch).eq('id', b.id).select().single()); putLocal('boxes', row); return row; };
  $('#title').onchange = async e => { await save({ title: e.target.value.trim() }); toast('Saved'); };
  $('#notes').onchange = async e => { await save({ notes: e.target.value }); toast('Saved'); };
  $('#toggleLabel').onclick = async () => { await save({ labeled: !b.labeled }); rerender(); };
  wireCopy(view());
  wirePhotos(view(), photos, { box_id: b.id }, rerender);
  $('#moveBtn').onclick = () => pickLocation(b);
  $('#catBtn').onclick = () => {
    const s = sheet(`<h3>Category for ${esc(b.code)}</h3><p class="small muted" style="margin:0">The box keeps its number and label.</p>${catPickerHtml(b.category_id)}`);
    $$('[data-cat]', s).forEach(btn => btn.onclick = async () => { await save({ category_id: btn.dataset.cat }); closeSheet(); rerender(); });
  };
  $('#addItem').onsubmit = async e => {
    e.preventDefault();
    const name = $('#itemName').value.trim(); const qty = Math.max(1, parseInt($('#itemQty').value) || 1);
    if (!name) return;
    const row = await run(sb.from('items').insert({ box_id: b.id, name, qty }).select().single());
    putLocal('items', row); b.updated_at = new Date().toISOString();
    await rerender(); $('#itemName').focus();
  };
  $('#pasteBtn').onclick = () => {
    const s = sheet(`<h3>Add a list of items</h3><p class="small muted" style="margin:0">One item per line. Put a number in front for quantity, like <b>3 extension cords</b> or <b>ornaments x 24</b>.</p>
      <textarea id="bulk" style="min-height:180px" placeholder="Tree skirt&#10;2 strands white lights&#10;Ornaments x 24"></textarea><button class="btn primary" id="bulkGo">Add items</button>`);
    $('#bulk', s).focus();
    $('#bulkGo', s).onclick = async () => {
      const rows = parseList($('#bulk', s).value).map(r => ({ ...r, box_id: b.id }));
      if (!rows.length) return closeSheet();
      const data = await run(sb.from('items').insert(rows).select());
      S.items.push(...data); reindex(); closeSheet(); toast(`${plural(data.length, 'item')} added`); rerender();
    };
  };
  $$('[data-item]').forEach(el => el.onclick = () => editItem(S.items.find(i => i.id === el.dataset.item), b, rerender));
  $('#hist').ontoggle = async e => {
    if (!e.target.open) return;
    const rows = await run(sb.from('moves').select('*').eq('box_id', b.id).order('moved_at', { ascending: false }).limit(30));
    $('#hist .log').innerHTML = rows.map(m => `<div>${fmtDate(m.moved_at)} — ${m.to_location ? esc(locText(m.to_location) || 'a deleted place') + (m.to_level ? ` · Level ${m.to_level}` : '') : 'location cleared'}${m.moved_by ? ` <span class="muted">(${esc(memberName(m.moved_by))})</span>` : ''}</div>`).join('') || '<div>No moves recorded.</div>';
  };
  const kb = $('#killBox'); if (kb) kb.onclick = () => {
    const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const s = sheet(`<h3>Mark ${esc(b.code)} as destroyed</h3>
      <p class="small muted" style="margin:0">The box stays on record with its photos and contents, and the date is kept. It no longer shows on its shelf, in search or in labels.</p>
      <label class="f">Date destroyed<input type="date" id="kDate" value="${ymd}" max="${ymd}"></label>
      <button class="btn danger" id="kGo">Mark as destroyed</button><button class="btn" id="kNo">Cancel</button>`);
    $('#kNo', s).onclick = closeSheet;
    $('#kGo', s).onclick = async () => {
      const d = $('#kDate', s).value; if (!d) return toast('Pick the date');
      await save({ destroyed_at: new Date(`${d}T12:00:00`).toISOString(), destroyed_by: S.email });
      closeSheet(); toast(`${b.code} marked destroyed`); rerender();
    };
  };
  const ub = $('#unkill'); if (ub) ub.onclick = async () => { if (!confirm(`Put ${b.code} back as a normal box?`)) return; await save({ destroyed_at: null, destroyed_by: null }); toast(`${b.code} restored`); rerender(); };
  $('#delBox').onclick = async () => {
    if (!confirm(`Delete box ${b.code} with its ${plural(items.length, 'item')} and ${plural(photos.length, 'photo')}? This can't be undone.`)) return;
    const paths = photos.flatMap(p => [p.path, p.thumb_path]);
    if (paths.length) await sb.storage.from('photos').remove(paths);
    await run(sb.from('boxes').delete().eq('id', b.id));
    await loadAll(); toast(`${b.code} deleted`); go('/', true);
  };
  hydrate(view());
}
function parseList(text) {
  return text.split(/\n+/).map(l => l.trim().replace(/^[-*•]\s*/, '')).filter(Boolean).map(l => {
    let m = l.match(/^(\d+)\s*[x×]?\s+(.+)$/i); if (m) return { qty: +m[1] || 1, name: m[2].trim() };
    m = l.match(/^(.+?)\s*[x×]\s*(\d+)$/i); if (m) return { qty: +m[2] || 1, name: m[1].trim() };
    m = l.match(/^(.+?)\s*\((\d+)\)$/); if (m) return { qty: +m[2] || 1, name: m[1].trim() };
    return { qty: 1, name: l };
  });
}
function memberName(email) { const m = S.members.find(x => x.email === email); return m?.name || email; }
function editItem(it, b, rerender) {
  const s = sheet(`<h3>Edit item</h3>
    <label class="f">Item<input id="eName" value="${esc(it.name)}"></label>
    <label class="f">Quantity<input id="eQty" type="number" min="0" inputmode="numeric" value="${it.qty}"></label>
    <label class="f">Notes<input id="eNotes" value="${esc(it.notes)}" placeholder="Size, color, condition…"></label>
    <label class="f">In box<select id="eBox">${[...S.boxes, ...(b.destroyed_at ? [b] : [])].sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true })).map(x => `<option value="${x.id}" ${x.id === b.id ? 'selected' : ''}>${esc(x.code)} — ${esc(x.title)}</option>`).join('')}</select></label>
    <div class="row"><button class="btn primary grow" id="eSave">Save</button><button class="btn danger" id="eDel">Remove</button></div>${S.shopErr ? '' : '<button class="btn" id="eShop">🛒 Add to shopping list</button>'}`);
  const es = $('#eShop', s); if (es) es.onclick = () => {
    const name = $('#eName', s).value.trim() || it.name, had = S.shop_items.find(x => norm(x.name) === norm(name));
    if (had) { setShop(had, addPatch()); closeSheet(); toast(`${had.name} is on the shopping list`); return; }
    shopSheet(null, { name, details: $('#eNotes', s).value.trim(), box_id: b.id, stay: true });
  };
  $('#eSave', s).onclick = async () => {
    const patch = { name: $('#eName', s).value.trim() || it.name, qty: Math.max(0, parseInt($('#eQty', s).value) || 0), notes: $('#eNotes', s).value.trim(), box_id: $('#eBox', s).value };
    const row = await run(sb.from('items').update(patch).eq('id', it.id).select().single());
    putLocal('items', row); closeSheet();
    if (row.box_id !== b.id) toast(`Moved to ${ix.box.get(row.box_id)?.code}`);
    rerender();
  };
  $('#eDel', s).onclick = async () => { await run(sb.from('items').delete().eq('id', it.id)); dropLocal('items', it.id); closeSheet(); rerender(); };
}
async function moveBox(b, locId, level = null) {
  const l = ix.loc.get(locId);
  const row = await run(sb.from('boxes').update({ location_id: locId, level: levelsOf(l) > 1 ? level : null }).eq('id', b.id).select().single());
  putLocal('boxes', row); return row;
}
function pickLocation(b) {
  const s = sheet(`<h3>Move ${esc(b.code)} to…</h3>
    <a class="btn primary" href="/scan?box=${encodeURIComponent(b.code)}">Scan the shelf's QR label</a>
    <input type="search" id="lq" placeholder="Or search shelves and rooms…" autocomplete="off">
    <div class="list" id="ll"></div>
    ${b.location_id ? '<button class="btn" id="clearLoc">Remove location</button>' : ''}
    <a class="btn" href="/new-place?kind=shelf&box=${encodeURIComponent(b.code)}">＋ New shelf</a>`);
  const draw = () => {
    const t = norm($('#lq', s).value);
    const locs = S.locations.filter(l => l.kind !== 'building' || !(ix.kids.get(l.id) || []).length).map(l => ({ l, txt: locText(l.id) }))
      .filter(x => !t || norm(x.txt + ' ' + x.l.code).includes(t)).sort((x, y) => x.txt.localeCompare(y.txt, undefined, { numeric: true }));
    $('#ll', s).innerHTML = locs.map(x => `<button class="btn" style="justify-content:space-between;border:0;text-align:left" data-l="${x.l.id}"><span>${esc(x.txt)}${levelsOf(x.l) > 1 ? ` <span class="muted small">· ${levelsOf(x.l)} levels</span>` : ''}</span><span class="code muted">${esc(x.l.code)}${x.l.id === b.location_id ? ' ✓' : ''}</span></button>`).join('') || '<p class="muted small">No shelves yet.</p>';
    $$('[data-l]', s).forEach(btn => btn.onclick = async () => {
      const l = ix.loc.get(btn.dataset.l); const lvl = await askLevel(l, l.id === b.location_id ? b.level : null);
      if (lvl === undefined) return;
      await moveBox(b, l.id, lvl); closeSheet(); toast(`${b.code} → ${whereText(ix.box.get(b.id))}`); render();
    });
  };
  $('#lq', s).oninput = draw; draw();
  const c = $('#clearLoc', s); if (c) c.onclick = async () => { await moveBox(b, null); closeSheet(); render(); };
}

// ---------- PLACES ----------
function placeSummary(l) {
  const all = descendants(l.id); const locs = [...all].filter(id => id !== l.id).map(id => ix.loc.get(id)).filter(Boolean);
  const rooms = locs.filter(x => x.kind === 'room').length, shelves = locs.filter(x => x.kind === 'shelf').length;
  const parts = []; if (rooms) parts.push(plural(rooms, 'room')); if (shelves) parts.push(plural(shelves, 'shelf').replace('shelfs', 'shelves'));
  return { text: parts.join(' · '), boxes: boxesIn(all).length };
}
function locRow(l) {
  const sm = placeSummary(l);
  return `<a class="locrow" href="/loc/${esc(l.code)}"><div style="min-width:0"><span class="nm">${esc(l.name)}</span> <span class="code muted small">${esc(l.code)}</span>
    ${l.kind === 'shelf' && levelsOf(l) > 1 ? `<div class="small muted">${levelsOf(l)} levels</div>` : sm.text ? `<div class="small muted">${esc(sm.text)}</div>` : ''}</div><span class="count">${plural(sm.boxes, 'box')}</span></a>`;
}
function viewPlaces() {
  header('Places'); tabs('org');
  const unassigned = S.boxes.filter(b => !b.location_id);
  const blds = buildings(); const others = (ix.kids.get('') || []).filter(l => l.kind !== 'building');
  view().innerHTML = `<div class="card" style="padding:10px 14px 4px"><h2>Buildings <span class="count">${blds.length}</span></h2>
      <div class="list">${blds.map(locRow).join('') || '<p class="muted small">No buildings yet. Run the database update (002) in Supabase.</p>'}</div></div>
    ${S.me.is_admin ? '<a class="btn" href="/new-place?kind=building">＋ Add a building</a>' : ''}
    ${others.length ? `<div class="card" style="padding:10px 14px 4px"><h2>Not in a building</h2><div class="list">${others.map(locRow).join('')}</div></div>` : ''}
    ${unassigned.length ? `<div class="card" style="padding:10px 14px 4px"><div class="lab">Boxes with no place (${unassigned.length})</div><div class="list">${unassigned.map(b => boxRow(b)).join('')}</div></div>` : ''}
    <p class="small muted">Open a building to add rooms (Garage, Loft…) and shelves. Each shelf gets a QR label — scan it to see every box on it, level by level.</p>`;
  hydrate(view());
}
async function viewLoc(code) {
  code = cleanCode(code);
  const l = ix.locByCode.get(code);
  tabs('org');
  if (!l) {
    header(code, { backBtn: true });
    if (ix.boxByCode.get(code)) return go(`/b/${code}`, true);
    view().innerHTML = `<div class="card center"><h2 style="justify-content:center">No shelf ${esc(code)} yet</h2>
      <p class="muted" style="margin:0">This label hasn't been set up yet.</p>
      <a class="btn primary" href="/new-place?kind=shelf&code=${encodeURIComponent(code)}">Create shelf ${esc(code)}</a></div>`;
    return;
  }
  header(l.name, { backBtn: true });
  const trail = locTrail(l.id);
  const kind = l.kind || 'shelf';
  const canEdit = kind !== 'building' || S.me.is_admin;
  const here = S.boxes.filter(b => b.location_id === l.id).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const kids = ix.kids.get(l.id) || [];
  const rooms = kids.filter(k => k.kind === 'room'), shelves = kids.filter(k => k.kind !== 'room' && k.kind !== 'building');
  const photos = ix.photosByLoc.get(l.id) || [];
  const total = levelsOf(l);
  const rerender = () => viewLoc(l.code);
  const boxesCard = () => {
    if (kind !== 'shelf') return here.length ? `<div class="card" style="padding:10px 14px 4px"><h2>Boxes not on a shelf <span class="count">${here.length}</span></h2><div class="list">${here.map(b => boxRow(b)).join('')}</div></div>` : '';
    if (total <= 1) return `<div class="card" style="padding:10px 14px 4px"><h2>Boxes on this shelf <span class="count">${here.length}</span></h2>
      <div class="list">${here.map(b => boxRow(b)).join('') || '<p class="muted small">No boxes on this shelf yet.</p>'}</div>
      <a class="btn sm" style="margin:6px 0 10px" href="/new?loc=${encodeURIComponent(l.code)}">＋ New box here</a></div>`;
    const groups = []; for (let n = total; n >= 1; n--) groups.push(n);
    const unset = here.filter(b => !b.level || b.level > total);
    return `<div class="card" style="padding:10px 14px 4px"><h2>Boxes on this shelf <span class="count">${here.length}</span></h2>
      ${groups.map(n => { const bs = here.filter(b => b.level === n); return `<div class="lvlgrp"><div class="lvlhead"><span>${levelLabel(n, total)}</span><a class="small" href="/new?loc=${encodeURIComponent(l.code)}&level=${n}">＋ box</a></div>
        <div class="list">${bs.map(b => boxRow(b)).join('') || '<p class="muted small" style="margin:2px 0 8px">Empty</p>'}</div></div>`; }).join('')}
      ${unset.length ? `<div class="lvlgrp"><div class="lvlhead"><span>Level not set</span></div><div class="list">${unset.map(b => boxRow(b)).join('')}</div></div>` : ''}</div>`;
  };
  const roomsCard = kind === 'building' ? `<div class="card" style="padding:10px 14px 4px"><h2>Rooms <span class="count">${rooms.length}</span></h2>
      <div class="list">${rooms.map(locRow).join('') || '<p class="muted small" style="margin:4px 0">No rooms. Small buildings can hold shelves directly.</p>'}</div>
      <a class="btn sm" style="margin:6px 0 10px" href="/new-place?kind=room&parent=${encodeURIComponent(l.code)}">＋ Add a room</a></div>` : '';
  const shelvesCard = kind !== 'shelf' ? `<div class="card" style="padding:10px 14px 4px"><h2>Shelves${kind === 'building' && rooms.length ? ' not in a room' : ''} <span class="count">${shelves.length}</span></h2>
      <div class="list">${shelves.map(locRow).join('') || '<p class="muted small" style="margin:4px 0">None yet.</p>'}</div>
      <a class="btn sm" style="margin:6px 0 10px" href="/new-place?kind=shelf&parent=${encodeURIComponent(l.code)}">＋ Add a shelf</a></div>` : '';
  const parentKinds = kind === 'shelf' ? ['building', 'room'] : ['building'];
  view().innerHTML = `
    ${trail.length > 1 ? `<div class="crumbs">${trail.slice(0, -1).map(t => `<a href="/loc/${esc(t.code)}">${esc(t.name)}</a>`).join(' › ')} ›</div>` : ''}
    <div class="hero"><div class="row"><span class="bigcode">${esc(l.code)}</span><span class="pill">${KIND_LABEL[kind]}${kind === 'shelf' && total > 1 ? ` · ${total} levels` : ''}</span></div>
      <input class="title" id="lname" value="${esc(l.name)}" ${canEdit ? '' : 'disabled'}></div>
    ${kind === 'shelf' ? `<div class="row"><a class="btn primary grow" href="/scan?to=${encodeURIComponent(l.code)}">Scan boxes onto this shelf</a><button class="btn" id="pickBoxes">Pick boxes</button></div>` : ''}
    <div id="ldevs"></div>
    ${roomsCard}${shelvesCard}${boxesCard()}
    <div class="card"><h2>Photos</h2>${photoGrid(photos, 'locPhotos')}</div>
    <div class="card"><h2>Details</h2>
      ${kind === 'shelf' ? `<label class="f">Levels on this shelf (1 = bottom)<input id="llevels" type="number" min="1" max="20" inputmode="numeric" value="${total}"></label>` : ''}
      ${kind !== 'building' ? `<label class="f">Inside of<select id="lparent">${kind === 'shelf' ? '' : ''}${locOptions(l.parent_id || '', l.id, parentKinds)}</select></label>` : ''}
      <label class="f">Notes<textarea id="lnotes" ${canEdit ? '' : 'disabled'}>${esc(l.notes)}</textarea></label></div>
    ${labelCard('loc', l)}
    ${canEdit ? `<button class="btn danger" id="delLoc">Delete this ${KIND_LABEL[kind].toLowerCase()}</button>` : ''}`;
  const save = async patch => { const row = await run(sb.from('locations').update(patch).eq('id', l.id).select().single()); putLocal('locations', row); };
  $('#lname').onchange = async e => { if (e.target.value.trim()) { await save({ name: e.target.value.trim() }); header(e.target.value.trim(), { backBtn: true }); toast('Saved'); } };
  $('#lnotes').onchange = async e => { await save({ notes: e.target.value }); toast('Saved'); };
  const lp = $('#lparent'); if (lp) lp.onchange = async e => { await save({ parent_id: e.target.value || null }); rerender(); };
  const ll = $('#llevels'); if (ll) ll.onchange = async e => {
    const n = Math.min(20, Math.max(1, parseInt(e.target.value) || 1)); await save({ levels: n }); toast(`${plural(n, 'level')}`); rerender();
  };
  $('#toggleLabel').onclick = async () => { await save({ labeled: !l.labeled }); rerender(); };
  wireCopy(view());
  wirePhotos(view(), photos, { location_id: l.id }, rerender);
  const pb = $('#pickBoxes'); if (pb) pb.onclick = () => {
    let lvl = null;
    const s = sheet(`<h3>Put boxes on ${esc(l.name)}</h3>
      ${total > 1 ? `<div class="lab">Level (1 = bottom)</div>${levelButtons(total, null)}` : ''}
      <input type="search" id="bq" placeholder="Search boxes…"><div class="list" id="bl"></div><button class="btn primary" id="bGo">Move selected</button>`);
    $$('[data-lvl]', s).forEach(b => b.onclick = () => { lvl = +b.dataset.lvl; $$('[data-lvl]', s).forEach(x => x.setAttribute('aria-pressed', x === b)); });
    const draw = () => {
      const t = norm($('#bq', s).value);
      $('#bl', s).innerHTML = S.boxes.filter(b => !t || norm(b.code + ' ' + b.title).includes(t))
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
        .map(b => `<label class="chk" style="padding:8px 0"><input type="checkbox" value="${b.id}"><span><b class="code">${esc(b.code)}</b> ${esc(b.title)} <span class="muted small">${b.location_id ? esc(whereText(b)) : ''}</span></span></label>`).join('') || '<p class="muted small">No boxes.</p>';
    };
    $('#bq', s).oninput = draw; draw();
    $('#bGo', s).onclick = async () => {
      const ids = $$('input:checked', s).map(i => i.value); if (!ids.length) return closeSheet();
      if (total > 1 && !lvl) return toast('Tap a level first');
      for (const id of ids) await moveBox(ix.box.get(id), l.id, lvl);
      closeSheet(); toast(`${plural(ids.length, 'box')} moved${lvl ? ` to level ${lvl}` : ' here'}`); rerender();
    };
  };
  const drawDevs = () => { const el = $('#ldevs'); if (!el) return; el.innerHTML = locDevicesCard(l); el.hidden = !el.innerHTML; wireDevices(el, drawDevs); };
  drawDevs();
  if (kind !== 'shelf' && shownDevices().some(d => descendants(l.id).has(d.location_id))) S.cleanup = pollDevices(drawDevs);
  const dl = $('#delLoc'); if (dl) dl.onclick = async () => {
    const n = boxesIn(descendants(l.id)).length;
    if (!confirm(`Delete ${l.name}?${n ? ` ${plural(n, 'box')} will be left with no place.` : ''}${kids.length ? ' What\'s inside it moves up a level.' : ''}`)) return;
    const paths = photos.flatMap(p => [p.path, p.thumb_path]); if (paths.length) await sb.storage.from('photos').remove(paths);
    await run(sb.from('locations').delete().eq('id', l.id));
    await loadAll(); toast('Deleted'); go(trail.length > 1 ? `/loc/${trail[trail.length - 2].code}` : '/places', true);
  };
  hydrate(view());
}

// ---------- TOOLS: checkout for borrowed tools (needs supabase/024_tool_loans.sql) ----------
const toolLink = code => `${base()}/t/${code}`;
const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = s => new Date(`${s}T12:00:00`);
const addDays = (s, n) => { const d = dayOf(s); d.setDate(d.getDate() + n); return ymd(d); };
const daysPast = s => Math.round((dayOf(ymd()) - dayOf(s)) / 864e5);
async function fetchToolPhotos() {   // in pages: several photos per tool can pass the 1,000-row limit
  const data = [];
  for (let from = 0; ; from += 1000) {
    const r = await sb.from('tool_photos').select('*').order('created_at').order('id').range(from, from + 999);
    if (r.error) return r; data.push(...r.data); if (r.data.length < 1000) return { data };
  }
}
const toolPhotos = t => ix.photosByTool.get(t.id) || [];
async function loadTools() {
  const [t, l, p] = await Promise.all([sb.from('tools').select('*').order('name').limit(1000), sb.from('tool_loans').select('*').order('created_at', { ascending: false }).limit(1000), fetchToolPhotos()]);
  const e = t.error || l.error || p.error;
  S.toolsErr = e ? (/schema cache|does not exist/i.test(e.message) ? 'setup' : e.message) : '';
  if (!e) { S.tools = t.data; S.tool_loans = l.data; S.tool_photos = p.data; }
}
const toolLoans = t => ix.loansByTool.get(t.id) || [];
const openLoan = t => toolLoans(t).find(l => !l.returned_at);
const openLoans = () => S.tool_loans.filter(l => !l.returned_at && ix.tool.has(l.tool_id))
  .sort((a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999') || a.lent_on.localeCompare(b.lent_on));
const isOverdue = l => !l.returned_at && !!l.due_on && daysPast(l.due_on) > 0;
function dueText(l) {
  if (!l.due_on) return 'no due date';
  const n = daysPast(l.due_on);
  return n > 0 ? `${plural(n, 'day')} overdue` : n === 0 ? 'due today' : n === -1 ? 'due tomorrow' : `due ${fmtDate(dayOf(l.due_on))}`;
}
function toolHome(t) {
  if (t.box_id && ix.box.get(t.box_id)) { const b = ix.box.get(t.box_id); return `Box ${b.code}${b.title ? ` (${b.title})` : ''}${b.location_id ? ` · ${whereText(b)}` : ''}`; }
  return whereText(t);
}
function toolsSummary() {
  const out = openLoans(), late = out.filter(isOverdue).length;
  return `${out.length ? `${out.length} on loan` : 'none on loan'}${late ? ` · <b style="color:var(--bad)">${late} overdue</b>` : ''}`;
}
function toolRow(t, toks = []) {
  const l = openLoan(t);
  return `<a class="boxrow" href="/t/${esc(t.code)}">${toolPhotos(t)[0] ? `<img class="thumb" data-path="${esc(toolPhotos(t)[0].thumb_path)}" alt="">` : '<div class="thumb">🔧</div>'}
    <div style="min-width:0"><div class="t">${highlight(t.name, toks)}</div>
    ${l ? `<div class="s" style="color:var(--fg)">👤 <b>${highlight(l.borrower, toks)}</b> · <span ${isOverdue(l) ? 'style="color:var(--bad);font-weight:700"' : ''}>${esc(dueText(l))}</span></div>` : ''}
    <div class="s"><span class="code" style="font-size:12px">${highlight(t.code, toks)}</span> · ${toolHome(t) ? '📍 ' + esc(toolHome(t)) : 'No place set'}</div></div></a>`;
}
function toolMatches(toks) {
  return S.tools.filter(t => { const l = openLoan(t); const hay = norm([t.code, t.name, t.notes, toolHome(t), l?.borrower].join(' ')); return toks.every(k => hay.includes(k)); });
}
function toolsNotReady() {
  if (!S.toolsErr) return false;
  view().innerHTML = S.toolsErr === 'setup'
    ? '<div class="card"><h2>One setup step left</h2><p class="small" style="margin:0">Run <b>supabase/024_tool_loans.sql</b> and then <b>025_tool_photos.sql</b> in the Supabase SQL Editor, then tap Check again.</p><button class="btn primary" id="tRetry">Check again</button></div>'
    : `<div class="card">Couldn't load your tools: ${esc(S.toolsErr)}<button class="btn" id="tRetry">Try again</button></div>`;
  $('#tRetry').onclick = async () => { await loadTools(); reindex(); render(); };
  return true;
}
// the condition photo for a loan (kept in the private photos bucket)
async function uploadLoanPhoto(file) {
  const [full, thumb] = await Promise.all([shrink(file, 1600, 0.82), shrink(file, 420, 0.72)]);
  const id = crypto.randomUUID(), photo_path = `tools/${id}.jpg`, thumb_path = `tools/${id}_t.jpg`;
  await run(sb.storage.from('photos').upload(photo_path, full, { contentType: 'image/jpeg' }));
  await run(sb.storage.from('photos').upload(thumb_path, thumb, { contentType: 'image/jpeg' }));
  return { photo_path, thumb_path };
}
const dropToolPhotos = rows => { const p = rows.flatMap(r => [r.photo_path, r.thumb_path]).filter(Boolean); return p.length ? sb.storage.from('photos').remove(p) : null; };
// Runs a button's work once, with the button off meanwhile (no double checkouts on a slow connection)
async function busyBtn(btn, fn) {
  if (btn.disabled) return; btn.disabled = true;
  try { await fn(); } catch (e) { console.error(e); toast(/tool_loans_one_open/.test(e.message) ? 'That tool is already checked out — tap Refresh data under More' : e.message || 'Something went wrong', 4500); }
  finally { btn.disabled = false; }
}
function wirePhotoPick(s) {
  const i = $('#tPhoto', s); i.onchange = () => { $('#tPhotoT', s).textContent = i.files[0] ? `✓ ${plural(i.files.length, 'photo')} ready — tap to change` : '📷 Add a photo (optional)'; };
}
const photoPick = (label, many = false) => `<label class="btn" style="cursor:pointer"><span id="tPhotoT">📷 ${label}</span><input type="file" id="tPhoto" accept="image/*" ${many ? 'multiple' : ''} hidden></label>`;

let toolQ = '';
function viewTools() {
  header('Tools', { backBtn: true }); tabs('org');
  if (toolsNotReady()) return;
  const out = openLoans();
  view().innerHTML = `<div class="qa"><a class="qbtn primary" href="/scan">${ICON.scan}Scan tool</a><button class="qbtn" id="tNew">${ICON.add}Add tool</button><button class="qbtn" id="tCsv"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>Download list</button></div>
    <div class="card" style="padding:10px 14px 4px"><h2>On loan <span class="count">${out.length}</span></h2><div class="list">${out.map(l => toolRow(ix.tool.get(l.tool_id))).join('') || '<p class="muted small">Nothing is out right now.</p>'}</div></div>
    ${S.tools.length ? `<input type="search" id="tq" placeholder="Search tools…" value="${esc(toolQ)}" autocomplete="off">` : ''}
    <div class="card" style="padding:10px 14px 4px"><h2>All tools <span class="count" id="tn"></span></h2><div class="list" id="tl"></div></div>`;
  const draw = () => {
    const toks = norm(toolQ).split(/\s+/).filter(Boolean), list = toolMatches(toks).sort((a, b) => a.name.localeCompare(b.name));
    $('#tn').textContent = list.length;
    $('#tl').innerHTML = list.map(t => toolRow(t, toks)).join('') || `<p class="muted small">${S.tools.length ? 'Nothing matches that search.' : 'No tools yet. Tap Add tool for the ones you lend out.'}</p>`;
    hydrate($('#tl'));
  };
  const q = $('#tq'); if (q) q.oninput = () => { toolQ = q.value; draw(); }; else toolQ = '';
  $('#tNew').onclick = () => toolSheet();
  $('#tCsv').onclick = toolsCsv;
  draw(); hydrate(view());
}
function toolsCsv() {
  const rows = [['Tool', 'Name', 'Belongs at', 'Tool notes', 'Borrower', 'Phone', 'Lent on', 'Due', 'Returned', 'Note going out', 'Note coming back']];
  for (const t of [...S.tools].sort((a, b) => a.name.localeCompare(b.name))) for (const l of toolLoans(t).length ? toolLoans(t) : [{}])
    rows.push([t.code, t.name, toolHome(t), t.notes, l.borrower, l.phone, l.lent_on, l.due_on, l.returned_at ? ymd(new Date(l.returned_at)) : l.id ? 'STILL OUT' : '', l.note, l.return_note]);
  downloadCsv(`tools-${ymd()}.csv`, rows);
}
function nextToolCode() {
  const n = Math.max(0, ...S.tools.map(t => +(t.code.match(/^TOOL-(\d+)$/)?.[1] || 0))) + 1;
  return `TOOL-${String(n).padStart(2, '0')}`;
}
// "where it belongs" picker (a place with its level, or a box), for tools and shopping items
function homeField(r, label) {
  return `<label class="f">${label}<select id="tHome"><option value="">Not set</option><optgroup label="Places">${locOptions(r?.location_id || '').replace(/value="/g, 'value="loc:')}</optgroup>
      <optgroup label="Boxes">${[...S.boxes].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map(b => `<option value="box:${b.id}" ${r?.box_id === b.id ? 'selected' : ''}>${esc(b.code)} — ${esc(b.title)}</option>`).join('')}</optgroup></select></label>
    <div id="tLvl"></div>`;
}
function wireHome(s, r) {
  let lvl = r?.level || null;
  const homeLoc = () => { const v = $('#tHome', s).value; return v.startsWith('loc:') ? ix.loc.get(v.slice(4)) : null; };
  const drawLvl = () => {
    const l = homeLoc(), n = levelsOf(l); if (n <= 1) lvl = null;
    $('#tLvl', s).innerHTML = n > 1 ? `<div class="lab" style="margin-bottom:6px">Level (1 = bottom)</div>${levelButtons(n, lvl)}` : '';
    $$('[data-lvl]', s).forEach(b => b.onclick = () => { lvl = +b.dataset.lvl; drawLvl(); });
  };
  $('#tHome', s).onchange = () => { lvl = null; drawLvl(); }; drawLvl();
  return () => { const v = $('#tHome', s).value; return { location_id: v.startsWith('loc:') ? v.slice(4) : null, box_id: v.startsWith('box:') ? v.slice(4) : null, level: lvl }; };
}
// add or edit a tool
function toolSheet(t = null, code = '') {
  const s = sheet(`<h3>${t ? 'Edit tool' : 'Add a tool'}</h3>
    <label class="f">Name<input id="tName" value="${esc(t?.name || '')}" placeholder="e.g. Stihl chainsaw" autocomplete="off"></label>
    ${homeField(t, 'Where it belongs')}
    <label class="f">Notes<input id="tNotes" value="${esc(t?.notes || '')}" placeholder="Serial number, what goes with it…"></label>
    ${t ? '<p class="small muted" style="margin:0">Add or change photos on the tool\'s page.</p>' : photoPick('Add photos (optional)', true)}
    <button class="btn primary" id="tSave">${t ? 'Save' : 'Add tool'}</button>`);
  const home = wireHome(s, t); if (!t) wirePhotoPick(s);
  $('#tSave', s).onclick = e => busyBtn(e.currentTarget, async () => {
    const name = $('#tName', s).value.trim(); if (!name) return toast('Give the tool a name');
    const files = t ? [] : [...$('#tPhoto', s).files];
    const row = { name, notes: $('#tNotes', s).value.trim(), ...home() };
    const saved = await run(t ? sb.from('tools').update(row).eq('id', t.id).select().single() : sb.from('tools').insert({ ...row, code: code || nextToolCode() }).select().single());
    putLocal('tools', saved);
    if (files.length) await uploadPhotos(files, { tool_id: saved.id });
    closeSheet(); toast(t ? 'Saved' : `${saved.name} added`);
    if (t) viewTool(saved.code); else go(`/t/${saved.code}`, !!code);
  });
}
// check a tool out, or change a loan that's already out
function loanSheet(t, l = null) {
  const people = new Map(); for (const x of S.tool_loans) { const k = norm(x.borrower); if (!people.has(k) || (!people.get(k).phone && x.phone)) people.set(k, x); }
  const names = [...people.values()].map(x => x.borrower).sort((a, b) => a.localeCompare(b));
  const s = sheet(`<h3>${l ? `Change loan — ${esc(t.name)}` : `Check out ${esc(t.name)}`}</h3>
    <label class="f">Who's borrowing it<input id="lWho" list="lPeople" value="${esc(l?.borrower || '')}" placeholder="Name" autocomplete="off"></label><datalist id="lPeople">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    ${'contacts' in navigator && 'ContactsManager' in window ? '<button class="btn sm" id="lPick" type="button">Pick from my contacts</button>' : ''}
    <label class="f">Mobile number (for reminder texts, optional)<input id="lTel" type="tel" inputmode="tel" value="${esc(l?.phone || '')}" autocomplete="off"></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><label class="f">Lent on<input id="lOn" type="date" value="${l?.lent_on || ymd()}" max="${ymd()}"></label><label class="f">Due back<input id="lDue" type="date" value="${l ? l.due_on || '' : addDays(ymd(), 7)}"></label></div>
    <div class="chips" style="flex-wrap:wrap">${[[3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '30 days'], ['', 'No due date']].map(([n, x]) => `<button type="button" class="chip" data-due="${n}">${x}</button>`).join('')}</div>
    <label class="f">Note<input id="lNote" value="${esc(l?.note || '')}" placeholder="Condition, what went with it…"></label>
    ${photoPick(l?.photo_path ? 'Change the condition photo' : 'Add a condition photo (optional)')}
    <button class="btn primary" id="lGo">${l ? 'Save' : 'Check out'}</button>`);
  wirePhotoPick(s);
  const who = $('#lWho', s), tel = $('#lTel', s);
  who.onchange = () => { const p = people.get(norm(who.value.trim())); if (p?.phone && !tel.value) tel.value = p.phone; };
  const pk = $('#lPick', s); if (pk) pk.onclick = async () => { try { const [c] = await navigator.contacts.select(['name', 'tel']); if (c) { who.value = c.name?.[0] || who.value; tel.value = c.tel?.[0] || ''; } } catch (e) { console.warn(e); } };
  $$('[data-due]', s).forEach(b => b.onclick = () => { $('#lDue', s).value = b.dataset.due ? addDays(ymd(), +b.dataset.due) : ''; });
  $('#lGo', s).onclick = e => busyBtn(e.currentTarget, async () => {
    const borrower = who.value.trim(), lent_on = $('#lOn', s).value, due_on = $('#lDue', s).value || null, f = $('#tPhoto', s).files[0];
    if (!borrower) return toast('Enter who is borrowing it');
    if (!lent_on) return toast('Pick the date it went out');
    if (due_on && due_on < lent_on) return toast('The due date is before the day it went out');
    const row = { borrower, phone: tel.value.trim(), lent_on, due_on, note: $('#lNote', s).value.trim(), ...(f ? await uploadLoanPhoto(f) : {}) };
    if (l && l.due_on !== due_on) row.overdue_notified_on = null;   // new due date → fresh overdue alert
    const saved = await run(l ? sb.from('tool_loans').update(row).eq('id', l.id).select().single() : sb.from('tool_loans').insert({ ...row, tool_id: t.id }).select().single());
    if (l && f) await dropToolPhotos([l]);
    putLocal('tool_loans', saved); closeSheet(); toast(l ? 'Saved' : `✓ ${t.name} → ${borrower}`); viewTool(t.code);
  });
}
function returnSheet(t, l) {
  const s = sheet(`<h3>${esc(t.name)} is back</h3><p class="small muted" style="margin:0">From ${esc(l.borrower)}, out since ${fmtDate(dayOf(l.lent_on))}.</p>
    ${l.photo_path ? `<div class="lab">Condition when it left</div><img data-path="${esc(l.photo_path)}" alt="Condition when it left" style="border-radius:10px;max-height:34vh;object-fit:contain">` : ''}
    ${toolHome(t) ? `<div class="where"><div class="grow"><div class="lab">Put it back at</div><b>📍 ${esc(toolHome(t))}</b></div></div>` : ''}
    <label class="f">Note (optional)<input id="rNote" placeholder="Anything broken or missing?"></label>
    <button class="btn primary" id="rGo">Returned</button><button class="btn" id="rNo">Cancel</button>`);
  hydrate(s); $('#rNo', s).onclick = closeSheet;
  $('#rGo', s).onclick = e => busyBtn(e.currentTarget, async () => {
    const row = await run(sb.from('tool_loans').update({ returned_at: new Date().toISOString(), returned_by: S.email, return_note: $('#rNote', s).value.trim() }).eq('id', l.id).select().single());
    putLocal('tool_loans', row); closeSheet(); toast(`✓ ${t.name} is back`); viewTool(t.code);
  });
}
function reminderText(t, l) {
  const me = (S.me.name || '').trim().split(/\s+/)[0], n = l.due_on ? daysPast(l.due_on) : null;
  const due = n == null ? '' : n > 0 ? ` It was due back ${fmtDate(dayOf(l.due_on))}.` : n === 0 ? " It's due back today." : ` It's due back ${fmtDate(dayOf(l.due_on))}.`;
  return `Hi ${l.borrower.split(/\s+/)[0]}, checking in on the ${t.name} you borrowed on ${fmtDate(dayOf(l.lent_on))}.${due} When could you bring it back? Thanks${me ? `, ${me}` : ''}`;
}
function viewTool(code) {
  code = cleanCode(code); tabs('org');
  const t = ix.toolByCode.get(code);
  header(t ? t.name : code, { backBtn: true });
  if (toolsNotReady()) return;
  if (!t) {
    view().innerHTML = `<div class="card center"><h2 style="justify-content:center">No tool ${esc(code)} yet</h2><p class="muted" style="margin:0">This label hasn't been set up.</p><button class="btn primary" id="tMk">Add tool ${esc(code)}</button></div>`;
    $('#tMk').onclick = () => toolSheet(null, code); return;
  }
  const l = openLoan(t), past = toolLoans(t).filter(x => x.returned_at);
  const pics = toolPhotos(t);
  const num = (l?.phone || '').replace(/[^\d+]/g, '');
  view().innerHTML = `${l ? `<div class="card" ${isOverdue(l) ? 'style="border-color:var(--bad);background:var(--bad-soft)"' : ''}><div class="lab">On loan to</div><div style="font-size:20px;font-weight:700">${esc(l.borrower)}</div>
      <div><b ${isOverdue(l) ? 'style="color:var(--bad)"' : ''}>${esc(dueText(l).replace(/^./, c => c.toUpperCase()))}</b> <span class="muted">· out since ${fmtDate(dayOf(l.lent_on))}</span></div>
      ${l.note ? `<div class="small">${esc(l.note)}</div>` : ''}
      <button class="btn primary" id="tBack">Returned</button>
      <div class="row">${num ? `<a class="btn sm" href="sms:${esc(num)}?&body=${encodeURIComponent(reminderText(t, l))}">💬 Text reminder</a><a class="btn sm" href="tel:${esc(num)}">📞 Call</a>` : ''}<button class="btn sm" id="tChg">${num ? 'Change' : 'Change or add a number'}</button>${l.photo_path ? '<button class="btn sm" id="tCond">Condition photo</button>' : ''}</div></div>`
    : '<button class="btn primary" id="tOut">Check out</button>'}
    ${pics[0] ? `<button data-photo="0" style="border:0;padding:0;background:none;cursor:pointer" aria-label="Open main photo"><img data-path="${esc(pics[0].path)}" alt="${esc(t.name)}" style="border-radius:var(--r);width:100%;max-height:44vh;object-fit:cover"></button>` : ''}
    <div class="photos">${pics.slice(1).map((p, n) => `<button data-photo="${n + 1}"><img data-path="${esc(p.thumb_path)}" alt="Photo ${n + 2}"></button>`).join('')}<label class="add" style="aspect-ratio:1;border-radius:10px;cursor:pointer;text-align:center">＋ Add photo<input type="file" id="toolPhotos" accept="image/*" multiple hidden></label></div>
    <div class="card"><h2>Details <button class="btn sm" id="tEdit">Edit</button></h2><div><span class="lab">Belongs at</span><br>${toolHome(t) ? '📍 ' + esc(toolHome(t)) : '<span class="muted">Not set</span>'}</div>${t.notes ? `<div><span class="lab">Notes</span><br>${esc(t.notes)}</div>` : ''}</div>
    <div class="card" style="padding:10px 14px 4px"><h2>Past loans <span class="count">${past.length}</span></h2><div class="list">${past.map(x => `<div class="locrow" data-loan="${x.id}" role="button" tabindex="0" style="cursor:pointer"><div><span class="nm">${esc(x.borrower)}</span><div class="small muted">${fmtDate(dayOf(x.lent_on))} – ${fmtDate(x.returned_at)}${x.return_note ? ` · ${esc(x.return_note)}` : ''}</div></div><span class="muted">›</span></div>`).join('') || '<p class="muted small">None yet.</p>'}</div></div>
    ${labelCard('tool', t)}
    <button class="btn danger" id="tDel">Delete this tool</button>`;
  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on('#tOut', () => loanSheet(t)); on('#tBack', () => returnSheet(t, l)); on('#tChg', () => loanSheet(t, l)); on('#tEdit', () => toolSheet(t));
  wirePhotos(view(), pics, { tool_id: t.id }, () => viewTool(code)); on('#tCond', () => openImage(l.photo_path, `Lent ${fmtDate(dayOf(l.lent_on))}`, 'photos'));
  on('#toggleLabel', async () => { putLocal('tools', await run(sb.from('tools').update({ labeled: !t.labeled }).eq('id', t.id).select().single())); viewTool(code); });
  wireCopy(view());
  $$('[data-loan]').forEach(el => el.onclick = () => {
    const x = S.tool_loans.find(r => r.id === el.dataset.loan);
    const s = sheet(`<h3>${esc(x.borrower)}</h3><div class="small">Out ${fmtDate(dayOf(x.lent_on))}${x.lent_by ? ` (${esc(memberName(x.lent_by))})` : ''}, ${x.due_on ? `due ${fmtDate(dayOf(x.due_on))}` : 'no due date'}, back ${fmtDate(x.returned_at)}${x.returned_by ? ` (${esc(memberName(x.returned_by))})` : ''}</div>
      ${x.note ? `<div><span class="lab">Going out</span><br>${esc(x.note)}</div>` : ''}${x.return_note ? `<div><span class="lab">Coming back</span><br>${esc(x.return_note)}</div>` : ''}
      ${x.photo_path ? `<img data-path="${esc(x.photo_path)}" alt="Condition when it left" style="border-radius:10px;max-height:40vh;object-fit:contain">` : ''}
      ${openLoan(t) ? '' : '<button class="btn" id="xUn">Not back after all — put it on loan again</button>'}<button class="btn danger" id="xDel">Delete this record</button>`);
    hydrate(s);
    const un = $('#xUn', s); if (un) un.onclick = e => busyBtn(e.currentTarget, async () => { putLocal('tool_loans', await run(sb.from('tool_loans').update({ returned_at: null, returned_by: null, return_note: '' }).eq('id', x.id).select().single())); closeSheet(); viewTool(code); });
    $('#xDel', s).onclick = e => busyBtn(e.currentTarget, async () => { if (!confirm('Delete this loan record?')) return; await run(sb.from('tool_loans').delete().eq('id', x.id)); await dropToolPhotos([x]); dropLocal('tool_loans', x.id); closeSheet(); viewTool(code); });
  });
  on('#tDel', e => busyBtn(e.currentTarget, async () => {
    if (!confirm(`Delete ${t.name}${toolLoans(t).length ? ' and its loan history' : ''}?${l ? ` It is still on loan to ${l.borrower}.` : ''} This can't be undone.`)) return;
    const gone = [t, ...toolLoans(t), ...pics.map(p => ({ photo_path: p.path, thumb_path: p.thumb_path }))];
    await run(sb.from('tools').delete().eq('id', t.id)); await dropToolPhotos(gone);
    S.tool_loans = S.tool_loans.filter(x => x.tool_id !== t.id); S.tool_photos = S.tool_photos.filter(x => x.tool_id !== t.id); dropLocal('tools', t.id); toast('Deleted'); go('/tools', true);
  }));
  hydrate(view());
}

// ---------- SHOPPING LIST (needs supabase/026_shopping.sql) ----------
// Works with no signal: the list and its photos are kept on the phone, and ticks made offline are sent later.
const shopLink = code => `${base()}/s/${code}`;
const SHOP_TYPES = ['Screws & fasteners', 'Electrical', 'Plumbing', 'Paint & glue', 'Oil & fluids', 'Filters', 'Lumber', 'Household'];
const shopPhotos = x => ix.photosByShop.get(x.id) || [];
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
const shopNeeded = () => S.shop_items.filter(x => x.need);
const shopSummary = () => { const n = shopNeeded().filter(x => !x.in_cart).length; return n ? `${plural(n, 'thing')} to buy` : 'nothing to buy'; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }, del(k) { try { localStorage.removeItem(k); } catch {} } };
const shopSnap = () => store.get('shopSnap', null);
const shopQueue = () => store.get('shopQueue', {});
function clearShopPhone() { store.del('shopSnap'); store.del('shopQueue'); try { caches.delete('shop-photos'); } catch {} }

async function fetchPaged(table) {
  const data = [];
  for (let from = 0; ; from += 1000) {
    const r = await sb.from(table).select('*').order('created_at').order('id').range(from, from + 999);
    if (r.error) return r; data.push(...r.data); if (r.data.length < 1000) return { data };
  }
}
async function loadShop() {
  if (shopSnap() && shopSnap().email !== S.email) clearShopPhone();   // someone else signed in on this phone
  await flushShop();
  const [i, p] = await Promise.all([fetchPaged('shop_items'), fetchPaged('shop_photos')]);
  const e = i.error || p.error;
  if (e && S.shopLoaded) return;   // a dropped connection: keep what's on screen
  S.shopErr = e ? (/schema cache|does not exist/i.test(e.message) ? 'setup' : e.message) : '';
  if (e) return;
  S.shopLoaded = true;
  const q = shopQueue();
  S.shop_items = i.data.map(x => q[x.id] ? { ...x, ...q[x.id] } : x); S.shop_photos = p.data;
}
// keep the current list and its photos on this phone
function keepShop() {
  if (S.shopErr || !S.email || S.offline && !S.me) return;
  const items = shopNeeded(), ids = new Set(items.map(x => x.id)), photos = S.shop_photos.filter(p => ids.has(p.shop_item_id));
  const old = shopSnap();
  store.set('shopSnap', { email: S.email, name: S.me?.name || '', at: S.offline ? old?.at : Date.now(), items, photos });
  if (!S.offline) keepShopPhotos(photos).catch(e => console.warn(e));
}
let keeping = null;
async function keepShopPhotos(photos) {
  if (!('caches' in window) || keeping) return; keeping = true;
  try {
    const c = await caches.open('shop-photos'), want = new Set(photos.flatMap(p => [p.thumb_path, p.path]));
    const have = new Set((await c.keys()).map(r => decodeURIComponent(new URL(r.url).pathname.slice('/_shop/'.length))));
    for (const h of have) if (!want.has(h)) await c.delete(`/_shop/${h}`);
    const need = [...want].filter(w => !have.has(w));
    for (let i = 0; i < need.length; i += 50) {
      const { data } = await sb.storage.from('photos').createSignedUrls(need.slice(i, i + 50), 3600);
      for (const d of data || []) if (d.signedUrl) { const r = await fetch(d.signedUrl); if (r.ok) await c.put(`/_shop/${d.path}`, r); }
    }
  } finally { keeping = null; }
}
async function hydrateOffline(imgs) {
  if (!('caches' in window)) return;
  const c = await caches.open('shop-photos');
  for (const i of imgs) { const r = await c.match(`/_shop/${i.dataset.path}`); if (r) { i.onload = () => URL.revokeObjectURL(i.src); i.src = URL.createObjectURL(await r.blob()); } }
}
// Change need / in_cart / qty right away on screen, then send it; if there's no signal it waits on the phone.
function setShop(x, patch) {
  if (!ix.shop.has(x.id)) return toast('That item was deleted');
  const q = shopQueue(); q[x.id] = { ...q[x.id], ...patch }; store.set('shopQueue', q);
  putLocal('shop_items', { ...ix.shop.get(x.id), ...patch }); keepShop();
  return flushShop();
}
let flushing = null;
function flushShop() { return flushing ||= doFlush().finally(() => { flushing = null; }); }
async function doFlush() {
  if (S.offline) return;
  const skip = new Set();
  for (;;) {
    const id = Object.keys(shopQueue()).find(k => !skip.has(k)); if (!id) return;
    const patch = shopQueue()[id], sent = JSON.stringify(patch);
    const { error, status } = await sb.from('shop_items').update(patch).eq('id', id);
    if (error && (!status || status >= 500 || [401, 408, 429].includes(status) || !navigator.onLine)) { skip.add(id); continue; }   // try again later
    if (error) toast(error.message, 4000);
    const q = shopQueue(); if (JSON.stringify(q[id]) === sent) { delete q[id]; store.set('shopQueue', q); }
  }
}
const addPatch = (qty) => ({ need: true, in_cart: false, added_by: S.email, added_at: new Date().toISOString(), ...(qty == null ? {} : { qty }) });

function startOffline() {
  const k = shopSnap(); if (!k || S.me && !S.offline) return;
  const q = shopQueue();
  Object.assign(S, { offline: true, email: k.email, me: { email: k.email, name: k.name }, shop_items: k.items.map(x => ({ ...x, ...q[x.id] })), shop_photos: k.photos, shopErr: '' });
  reindex(); $('#top').hidden = false; $('#tabs').hidden = true; render();
}
window.addEventListener('online', () => { if (S.offline) location.reload(); else if (S.me) flushShop(); });

const shopSub = x => [x.details, x.qty && `Qty: ${x.qty}`].filter(Boolean).join(' · ');
const shopThumb = x => { const p = shopPhotos(x)[0]; return p ? `<button class="shopimg" data-pic="${x.id}" aria-label="Photos of ${esc(x.name)}"><img class="thumb" data-path="${esc(p.thumb_path)}" alt=""></button>` : '<div class="thumb shopimg">🛒</div>'; };
function shopListRow(x) {
  return `<div class="shoprow${x.in_cart ? ' got' : ''}">${shopThumb(x)}
    <${S.offline ? 'div' : `a href="/s/${esc(x.code)}"`} class="grow shoptx"><b>${esc(x.name)}</b>${x.details ? `<span class="small">${esc(x.details)}</span>` : ''}${x.qty ? `<span class="small"><b>Get: ${esc(x.qty)}</b></span>` : ''}</${S.offline ? 'div' : 'a'}>
    <button class="tick" role="checkbox" aria-checked="${x.in_cart}" data-tick="${x.id}" aria-label="Got ${esc(x.name)}">✓</button></div>`;
}
function wireShopPics(root) { $$('[data-pic]', root).forEach(b => b.onclick = () => openViewer(shopPhotos(ix.shop.get(b.dataset.pic)), 0, null, true)); }
function shopMatches(toks) { return S.shop_items.filter(x => { const hay = norm([x.code, x.name, x.details, x.type, x.store].join(' ')); return toks.every(t => hay.includes(t)); }); }
function shopNotReady() {
  if (!S.shopErr) return false;
  view().innerHTML = S.shopErr === 'setup' ? '<div class="card"><h2>One setup step left</h2><p class="small" style="margin:0">Run <b>supabase/026_shopping.sql</b> in the Supabase SQL Editor, then tap Check again.</p><button class="btn primary" id="sRetry">Check again</button></div>'
    : `<div class="card">Couldn't load the shopping list: ${esc(S.shopErr)}<button class="btn" id="sRetry">Try again</button></div>`;
  $('#sRetry').onclick = async () => { await loadShop(); reindex(); render(); };
  return true;
}
let shopQ = '', shopType = '';
function viewShopping() {
  header('Shopping list', { backBtn: !S.offline }); if (!S.offline) tabs('org');
  if (shopNotReady()) return;
  view().innerHTML = `${S.offline ? `<div class="banner">No connection. This is the list saved on your phone ${esc(relTime(new Date(shopSnap()?.at || Date.now()).toISOString()))}. You can still tick things off.</div><button class="btn" id="sAgain">Try to reconnect</button>`
    : `<div class="qa"><a class="qbtn primary" href="/scan?shop=1">${ICON.scan}Scan to add</a><button class="qbtn" id="sNew">${ICON.add}New item</button><button class="qbtn" id="sSend"><svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4M5 12v8h14v-8"/></svg>Send list</button></div>`}
    <div id="sl" style="display:flex;flex-direction:column;gap:14px"></div>
    ${S.offline ? '' : `<section class="hsec" id="saved"><div class="lab">My saved items</div><input type="search" id="sq" placeholder="Search by name, size or type…" value="${esc(shopQ)}" autocomplete="off"><div class="chips" id="sty"></div><div class="card" style="padding:4px 14px"><div class="list" id="sv"></div></div></section>`}`;
  const drawList = () => {
    const el = $('#sl'); if (!el) return;
    const todo = shopNeeded().filter(x => !x.in_cart), got = shopNeeded().filter(x => x.in_cart).sort(byName);
    const stores = [...new Set(todo.map(x => x.store.trim()))].sort((a, b) => !a - !b || a.localeCompare(b));
    el.innerHTML = `${stores.map(st => { const xs = todo.filter(x => x.store.trim() === st).sort((a, b) => a.type.localeCompare(b.type) || byName(a, b)); return `<div class="card" style="padding:10px 14px 4px"><h2>${esc(st || (stores.length > 1 ? 'Any store' : 'To buy'))} <span class="count">${xs.length}</span></h2><div class="list">${xs.map(shopListRow).join('')}</div></div>`; }).join('')
      || `<div class="card center muted">${got.length ? "That's everything on the list." : 'Nothing to buy right now.'}</div>`}
      ${got.length ? `<div class="card" style="padding:10px 14px 12px"><h2>In the cart <span class="count">${got.length}</span></h2><div class="list">${got.map(shopListRow).join('')}</div>${S.offline ? '' : '<button class="btn primary" id="sDone">Done shopping — clear these</button>'}</div>` : ''}`;
    $$('[data-tick]', el).forEach(b => b.onclick = () => { const x = ix.shop.get(b.dataset.tick); navigator.vibrate?.(30); setShop(x, { in_cart: !x.in_cart }); drawList(); });
    const dn = $('#sDone', el); if (dn) dn.onclick = () => { got.forEach(x => setShop(x, { need: false, in_cart: false, qty: '', last_bought_on: ymd() })); toast(`${plural(got.length, 'item')} cleared — still saved below`); drawList(); drawSaved(); };
    wireShopPics(el); hydrate(el);
  };
  const drawSaved = () => {
    const el = $('#sv'); if (!el) return;
    $('#saved').hidden = !S.shop_items.length;
    const types = [...new Set(S.shop_items.map(x => x.type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (!types.includes(shopType)) shopType = '';
    $('#sty').innerHTML = types.length ? [['', 'All'], ...types.map(t => [t, t])].map(([v, l]) => `<button class="chip" data-ty="${esc(v)}" aria-pressed="${shopType === v}">${esc(l)}</button>`).join('') : '';
    $$('#sty [data-ty]').forEach(b => b.onclick = () => { shopType = b.dataset.ty; drawSaved(); });
    const list = shopMatches(norm(shopQ).split(/\s+/).filter(Boolean)).filter(x => !shopType || x.type === shopType).sort(byName);
    el.innerHTML = list.map(x => `<div class="shoprow">${shopThumb(x)}<a href="/s/${esc(x.code)}" class="grow shoptx"><b>${esc(x.name)}</b><span class="small muted">${esc([x.details, x.type].filter(Boolean).join(' · ') || x.code)}</span></a><button class="btn sm${x.need ? '' : ' primary'}" data-need="${x.id}">${x.need ? '✓ On list' : '＋ Add'}</button></div>`).join('') || '<p class="muted small">Nothing matches.</p>';
    $$('[data-need]', el).forEach(b => b.onclick = () => { const x = ix.shop.get(b.dataset.need); setShop(x, x.need ? { need: false, in_cart: false, qty: '' } : addPatch()); drawList(); drawSaved(); });
    wireShopPics(el); hydrate(el);
  };
  drawList(); drawSaved();
  if (S.offline) { $('#sAgain').onclick = () => location.reload(); return; }
  $('#sq').oninput = e => { shopQ = e.target.value; drawSaved(); };
  $('#sNew').onclick = () => shopSheet();
  $('#sSend').onclick = async () => {
    const xs = shopNeeded().filter(x => !x.in_cart).sort((a, b) => a.store.localeCompare(b.store) || byName(a, b)); if (!xs.length) return toast('Nothing on the list to send');
    const text = `Shopping list:\n${xs.map(x => `• ${x.name}${shopSub(x) ? ` (${shopSub(x)})` : ''}${x.store ? ` — ${x.store}` : ''}`).join('\n')}`;
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('List copied'); } } catch (e) { if (e.name !== 'AbortError') prompt('Copy the list:', text); }
  };
  // someone else may be adding or ticking: refresh every 20 s
  const seen = () => JSON.stringify([S.shop_items, S.shop_photos]);
  const t = setInterval(async () => { if (document.visibilityState !== 'visible' || $('#sheet') || $('#viewer')) return; const was = seen(); try { await loadShop(); } catch { return; } reindex(); if (seen() !== was && !$('#sheet') && !$('#viewer')) { drawList(); drawSaved(); } keepShop(); }, 20e3);
  S.cleanup = () => clearInterval(t);
}
function nextShopCode() {
  const n = Math.max(0, ...S.shop_items.map(x => +(x.code.match(/^SUP-(\d+)$/)?.[1] || 0))) + 1;
  return `SUP-${String(n).padStart(2, '0')}`;
}
// add or edit an item; pre fills a new one (from a box's contents, or a pre-printed label)
function shopSheet(x = null, pre = {}) {
  const r = x || pre, isNew = !x;
  const types = [...new Set([...SHOP_TYPES, ...S.shop_items.map(i => i.type).filter(Boolean)])], stores = [...new Set(S.shop_items.map(i => i.store).filter(Boolean))].sort();
  const s = sheet(`<h3>${x ? 'Edit item' : 'New shopping item'}</h3>
    ${isNew ? photoPick('Take or add photos', true) : ''}
    <label class="f">What is it<input id="sName" value="${esc(r.name || '')}" placeholder="e.g. Deck screws" autocomplete="off"></label>
    <label class="f">Size, brand or part number<input id="sDet" value="${esc(r.details || '')}" placeholder="e.g. #9 x 3 in, star drive" autocomplete="off"></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><label class="f">Get how many<input id="sQty" value="${esc(r.qty || '')}" placeholder="e.g. 2 boxes" autocomplete="off"></label>
    <label class="f">Store<input id="sStore" list="sStores" value="${esc(r.store || '')}" placeholder="Any" autocomplete="off"></label></div><datalist id="sStores">${stores.map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <label class="f">Type<input id="sType" value="${esc(r.type || '')}" placeholder="Pick one or type your own" autocomplete="off"></label>
    <div class="chips" id="sTypes" style="flex-wrap:wrap">${types.map(t => `<button type="button" class="chip" data-t="${esc(t)}" aria-pressed="${r.type === t}">${esc(t)}</button>`).join('')}</div>
    ${homeField(r, 'Where I keep it (optional)')}
    <label class="chk"><input type="checkbox" id="sNeed" ${isNew || x.need ? 'checked' : ''}> On the shopping list now</label>
    <label class="chk"><input type="checkbox" id="sLab" ${r.want_label ? 'checked' : ''}> I want a QR label for it</label>
    <button class="btn primary" id="sSave">${x ? 'Save' : 'Add item'}</button>`);
  const home = wireHome(s, r); if (isNew) wirePhotoPick(s);
  const ty = $('#sType', s), mark = () => $$('[data-t]', s).forEach(b => b.setAttribute('aria-pressed', b.dataset.t === ty.value.trim()));
  ty.oninput = mark; $$('[data-t]', s).forEach(b => b.onclick = () => { ty.value = ty.value === b.dataset.t ? '' : b.dataset.t; mark(); });
  $('#sSave', s).onclick = e => busyBtn(e.currentTarget, async () => {
    const v = id => $(id, s).value.trim(), name = v('#sName'), need = $('#sNeed', s).checked, files = isNew ? [...$('#tPhoto', s).files] : [];
    if (!name) return toast('Say what it is');
    const row = { name, details: v('#sDet'), qty: v('#sQty'), store: v('#sStore'), type: v('#sType'), want_label: $('#sLab', s).checked, ...home() };
    const same = isNew && !pre.code && S.shop_items.find(i => norm(i.name) === norm(name) && norm(i.details) === norm(row.details));
    if (same && confirm(`${same.name} is already saved. Put that one on the list instead?`)) { setShop(same, addPatch(row.qty || same.qty)); closeSheet(); toast(`${same.name} is on the list`); return go(`/s/${same.code}`); }
    if (need && !x?.need) Object.assign(row, addPatch()); else if (!need) Object.assign(row, { need: false, in_cart: false });
    await flushShop();
    const saved = await run(x ? sb.from('shop_items').update(row).eq('id', x.id).select().single() : sb.from('shop_items').insert({ ...row, code: pre.code || nextShopCode() }).select().single());
    putLocal('shop_items', saved);
    if (files.length) await uploadPhotos(files, { shop_item_id: saved.id });
    keepShop(); closeSheet(); toast(x ? 'Saved' : need ? `${saved.name} is on the list` : `${saved.name} saved`);
    if (x || pre.stay) render(); else if (pre.code) go(`/s/${saved.code}`, true); else if (location.pathname === '/shopping') render(); else go('/shopping');
  });
}
function viewShopItem(code) {
  code = cleanCode(code); tabs('org');
  const x = ix.shopByCode.get(code);
  header(x ? x.name : code, { backBtn: true });
  if (shopNotReady()) return;
  if (!x) {
    view().innerHTML = `<div class="card center"><h2 style="justify-content:center">No item ${esc(code)} yet</h2><p class="muted" style="margin:0">This label hasn't been set up.</p><button class="btn primary" id="sMk">Set up ${esc(code)}</button></div>`;
    $('#sMk').onclick = () => shopSheet(null, { code, want_label: true }); return;
  }
  const pics = shopPhotos(x), again = () => viewShopItem(code);
  view().innerHTML = `<div class="card">${x.need ? `<h2>✓ On the shopping list</h2>${x.in_cart ? '<div class="small">Ticked off, in the cart.</div>' : ''}` : ''}
      <label class="f">Get how many<input id="iQty" value="${esc(x.qty)}" placeholder="e.g. 2 boxes" autocomplete="off"></label>
      ${x.need ? '<button class="btn" id="iOff">Take off the list</button>' : '<button class="btn primary" id="iAdd">Add to shopping list</button>'}
      <a class="small" href="/shopping">Open the shopping list ›</a></div>
    ${pics[0] ? `<button data-photo="0" style="border:0;padding:0;background:none;cursor:pointer" aria-label="Open main photo"><img data-path="${esc(pics[0].path)}" alt="${esc(x.name)}" style="border-radius:var(--r);width:100%;max-height:44vh;object-fit:cover"></button>` : ''}
    <div class="photos">${pics.slice(1).map((p, n) => `<button data-photo="${n + 1}"><img data-path="${esc(p.thumb_path)}" alt="Photo ${n + 2}"></button>`).join('')}<label class="add" style="aspect-ratio:1;border-radius:10px;cursor:pointer;text-align:center">＋ Add photo<input type="file" id="shopPhotos" accept="image/*" multiple hidden></label></div>
    <div class="card"><h2>Details <button class="btn sm" id="iEdit">Edit</button></h2>${[['Size, brand or part number', x.details], ['Type', x.type], ['Store', x.store], ['Where I keep it', toolHome(x)], ['Last bought', x.last_bought_on && fmtDate(dayOf(x.last_bought_on))]].filter(r => r[1]).map(([l, v]) => `<div><span class="lab">${l}</span><br>${esc(v)}</div>`).join('') || '<span class="muted small">Tap Edit to add the size, type or store.</span>'}</div>
    ${labelCard('shop', x)}
    <button class="btn danger" id="iDel">Delete this item</button>`;
  $('#iQty').onchange = e => { setShop(x, { qty: e.target.value.trim() }); if (x.need) toast('Saved'); };
  const ad = $('#iAdd'); if (ad) ad.onclick = () => { setShop(x, addPatch($('#iQty').value.trim())); toast(`${x.name} is on the list`); again(); };
  const of = $('#iOff'); if (of) of.onclick = () => { setShop(x, { need: false, in_cart: false, qty: '' }); toast('Taken off the list'); again(); };
  $('#iEdit').onclick = () => shopSheet(ix.shop.get(x.id));
  $('#toggleLabel').onclick = async () => { putLocal('shop_items', { ...ix.shop.get(x.id), labeled: (await run(sb.from('shop_items').update({ labeled: !x.labeled }).eq('id', x.id).select().single())).labeled }); again(); };
  wireCopy(view()); wirePhotos(view(), pics, { shop_item_id: x.id }, () => { keepShop(); again(); });
  $('#iDel').onclick = e => busyBtn(e.currentTarget, async () => {
    if (!confirm(`Delete ${x.name} and its photos? This can't be undone.`)) return;
    await run(sb.from('shop_items').delete().eq('id', x.id));
    await dropToolPhotos(pics.map(p => ({ photo_path: p.path, thumb_path: p.thumb_path })));
    const q = shopQueue(); delete q[x.id]; store.set('shopQueue', q);
    S.shop_photos = S.shop_photos.filter(p => p.shop_item_id !== x.id); dropLocal('shop_items', x.id); keepShop(); toast('Deleted'); go('/shopping', true);
  });
  hydrate(view());
}
function shopCsv() {
  downloadCsv(`shopping-items-${ymd()}.csv`, [['Code', 'Item', 'Size / part number', 'Type', 'Store', 'On the list', 'Get', 'Kept at', 'Last bought'],
    ...[...S.shop_items].sort(byName).map(x => [x.code, x.name, x.details, x.type, x.store, x.need ? 'yes' : '', x.qty, toolHome(x), x.last_bought_on])]);
}

// ---------- NEW BOX / NEW PLACE ----------
async function nextCode(prefix) {
  const { data, error } = await sb.rpc('next_code', { p: prefix });
  if (!error && data) return data;
  const nums = [...S.allBoxes, ...S.locations].map(x => x.code.match(new RegExp(`^${prefix}-(\\d+)$`))).filter(Boolean).map(m => +m[1]);
  return `${prefix}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0')}`;
}
function viewNewBox(params) {
  header('New box', { backBtn: navIdx > 0 }); tabs('org');
  const presetCode = cleanCode(params.get('code') || '');
  const presetLoc = ix.locByCode.get(cleanCode(params.get('loc') || ''));
  let cat = presetCode ? S.categories.find(c => presetCode.startsWith(c.prefix + '-') && !subCats(c).length) : null;
  if (!S.categories.length) { view().innerHTML = '<div class="card">No categories yet — an admin needs to add one under More → Categories.</div>'; return; }
  view().innerHTML = `<div class="card">
    <div id="nCats">${catPickerHtml(cat?.id)}</div>
    <label class="f">Box number<input id="nCode" value="${esc(presetCode)}" placeholder="Pick a category first" autocapitalize="characters"></label>
    <label class="f">Name<input id="nTitle" placeholder="e.g. Tree lights, Drill bits, Camera batteries"></label>
    <label class="f">Where it's stored<select id="nLoc"><option value="">— Decide later —</option>${locOptions(presetLoc?.id || '')}</select></label>
    <div id="nLvlWrap" hidden><div class="lab" style="margin-bottom:6px">Level (1 = bottom)</div><div id="nLvl"></div></div>
    <button class="btn primary" id="nGo">Create box</button></div>
    <p class="small muted">The box number goes on its label. You can add photos and contents on the next screen.</p>`;
  let codeTouched = !!presetCode;
  let nLevel = parseInt(params.get('level')) || null;
  const drawLevels = () => {
    const l = ix.loc.get($('#nLoc').value); const total = levelsOf(l);
    $('#nLvlWrap').hidden = total <= 1; if (total <= 1) { nLevel = null; return; }
    if (nLevel > total) nLevel = null;
    $('#nLvl').innerHTML = levelButtons(total, nLevel);
    $$('#nLvl [data-lvl]').forEach(b => b.onclick = () => { nLevel = +b.dataset.lvl; drawLevels(); });
  };
  $('#nLoc').onchange = () => { nLevel = null; drawLevels(); }; drawLevels();
  $('#nCode').oninput = () => (codeTouched = true);
  $$('[data-cat]').forEach(b => b.onclick = async () => {
    cat = ix.cat.get(b.dataset.cat); $$('[data-cat]').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (!codeTouched) $('#nCode').value = await nextCode(cat.prefix);
  });
  $('#nGo').onclick = async () => {
    const code = cleanCode($('#nCode').value);
    if (!cat) return toast('Pick a category');
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) return toast('Box number: letters, numbers and dashes only');
    if (ix.boxByCode.has(code) || ix.locByCode.has(code)) return toast(`${code} is already used`);
    const locId = $('#nLoc').value || null;
    if (levelsOf(ix.loc.get(locId)) > 1 && !nLevel) return toast('Tap which level the box is on');
    const row = await run(sb.from('boxes').insert({ code, title: $('#nTitle').value.trim(), category_id: cat.id, location_id: locId, level: levelsOf(ix.loc.get(locId)) > 1 ? nLevel : null }).select().single());
    putLocal('boxes', row); toast(`${code} created — add photos and contents`);
    go(`/b/${code}`, true);
  };
}
const ROOM_NAMES = ['Garage', 'Basement', 'Office', 'Craft Room', 'Loft', 'Main Floor'];
function roomNames() {
  const extra = [...new Set(S.locations.filter(l => l.kind === 'room').map(l => l.name.trim()))].filter(n => n && !ROOM_NAMES.some(p => norm(p) === norm(n)))
    .sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  return [...ROOM_NAMES, ...extra];
}
function uniqueCode(c) {
  c = cleanCode(c).replace(/-+$/, '').slice(0, 17); if (!c) return '';
  let out = c, n = 2; while (ix.locByCode.has(out) || ix.boxByCode.has(out)) out = `${c}${n++}`;
  return out;
}
function suggestCode(name, parent, kind) {
  const words = cleanCode(name).split('-').filter(Boolean); if (!words.length) return '';
  let part;
  if (kind === 'building') part = words[0].slice(0, 4);
  else if (kind === 'room') part = words[0].slice(0, 3);
  else part = words.length > 1 && words[words.length - 1].length <= 2 ? words[words.length - 1] : words.map(w => w[0]).join('');
  return uniqueCode(parent ? `${parent.code}-${part}` : part);
}
function nextShelfName(parent) {
  const used = new Set((ix.kids.get(parent?.id || '') || []).map(k => norm(k.name)));
  for (let i = 0; i < 26; i++) { const n = `Shelf ${String.fromCharCode(65 + i)}`; if (!used.has(norm(n))) return n; }
  return '';
}
function viewNewLoc(params) {
  const parent = ix.locByCode.get(cleanCode(params.get('parent') || ''));
  const presetCode = cleanCode(params.get('code') || '');
  const forBox = ix.boxByCode.get(cleanCode(params.get('box') || ''));
  const kind = ['building', 'room', 'shelf'].includes(params.get('kind')) ? params.get('kind') : parent ? (parent.kind === 'building' ? 'room' : 'shelf') : 'building';
  header(`New ${KIND_LABEL[kind].toLowerCase()}`, { backBtn: true }); tabs('org');
  if (kind === 'building' && !S.me.is_admin) { view().innerHTML = '<div class="card">Only an admin can add buildings.</div>'; return; }
  const nameField = kind === 'room'
    ? `<label class="f">Room<select id="pPick"><option value="">— Choose a room —</option>${roomNames().map(n => `<option>${esc(n)}</option>`).join('')}<option value="__new">＋ Add a new name…</option></select></label>
       <label class="f" id="pNewWrap" hidden>New room name<input id="pName" placeholder="e.g. Pantry, Mud Room"></label>`
    : `<label class="f">${kind === 'building' ? 'Building name' : 'Shelf name'}<input id="pName" value="${kind === 'shelf' ? esc(nextShelfName(parent)) : ''}" placeholder="${kind === 'building' ? 'e.g. Well House' : 'e.g. Shelf A, Rack 2'}"></label>`;
  const parentField = kind === 'building' ? '' : `<label class="f">${kind === 'room' ? 'In building' : 'In'}<select id="pParent"><option value="">— Choose —</option>${locOptions(parent?.id || '', null, kind === 'room' ? ['building'] : ['building', 'room'])}</select></label>`;
  view().innerHTML = `<div class="card">
    ${parentField}${nameField}
    ${kind === 'shelf' ? `<div><div class="lab" style="margin-bottom:6px">Levels on this shelf</div><div class="lvlbtns" id="pLv">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" class="chip lvlbtn" data-n="${n}" aria-pressed="${n === 1}">${n}</button>`).join('')}</div>
      <div class="small muted" style="margin-top:6px">Level 1 is the bottom. Choose 1 for a single shelf or a spot on the floor.</div></div>` : ''}
    <label class="f">Label code<input id="pCode" value="${esc(presetCode)}" autocapitalize="characters"></label>
    <div class="small muted">Filled in for you — change it if you like.</div>
    <button class="btn primary" id="pGo">Create ${KIND_LABEL[kind].toLowerCase()}</button></div>`;
  let codeTouched = !!presetCode, levels = 1;
  const pick = $('#pPick');
  const nameVal = () => pick && pick.value !== '__new' ? pick.value : ($('#pName')?.value || '').trim();
  const parentLoc = () => ix.loc.get($('#pParent')?.value || '');
  const refresh = () => { if (!codeTouched) $('#pCode').value = suggestCode(nameVal(), parentLoc(), kind); };
  $('#pCode').oninput = () => (codeTouched = true);
  if (pick) pick.onchange = () => { const isNew = pick.value === '__new'; $('#pNewWrap').hidden = !isNew; if (isNew) $('#pName').focus(); refresh(); };
  const pn = $('#pName'); if (pn) pn.oninput = refresh;
  const pp = $('#pParent'); if (pp) pp.onchange = () => { if (kind === 'shelf' && pn && /^Shelf [A-Z]$/.test(pn.value)) pn.value = nextShelfName(parentLoc()); refresh(); };
  $$('#pLv [data-n]').forEach(b => b.onclick = () => { levels = +b.dataset.n; $$('#pLv [data-n]').forEach(x => x.setAttribute('aria-pressed', x === b)); });
  refresh();
  $('#pGo').onclick = async () => {
    const name = nameVal(); if (!name) return toast(kind === 'room' ? 'Choose a room' : 'Give it a name');
    const par = parentLoc(); if (kind !== 'building' && !par) return toast(kind === 'room' ? 'Choose the building' : 'Choose where the shelf is');
    const code = cleanCode($('#pCode').value) || suggestCode(name, par, kind);
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) return toast('Code: letters, numbers and dashes only');
    if (ix.boxByCode.has(code) || ix.locByCode.has(code)) return toast(`${code} is already used`);
    const row = await run(sb.from('locations').insert({ name, code, kind, levels: kind === 'shelf' ? levels : 1, parent_id: par?.id || null }).select().single());
    putLocal('locations', row);
    if (forBox && kind === 'shelf') {
      const lvl = await askLevel(row); await moveBox(forBox, row.id, lvl ?? null);
      toast(`${forBox.code} → ${whereText(ix.box.get(forBox.id))}`); return go(`/b/${forBox.code}`, true);
    }
    toast(`${name} created`); go(`/loc/${code}`, true);
  };
}

// ---------- SCAN ----------
function parseScan(text) {
  text = String(text || '').trim();
  let m;
  try { const u = new URL(text); m = u.pathname.match(/\/(b|loc|t|s)\/([A-Za-z0-9-]+)/); if (m) return { type: { b: 'box', loc: 'loc', t: 'tool', s: 'shop' }[m[1]], code: cleanCode(m[2]) }; } catch {}
  const code = cleanCode(text);
  if (ix.boxByCode.has(code)) return { type: 'box', code };
  if (ix.locByCode.has(code)) return { type: 'loc', code };
  if (ix.toolByCode.has(code)) return { type: 'tool', code };
  if (ix.shopByCode.has(code)) return { type: 'shop', code };
  return code ? { type: 'unknown', code } : null;
}
function viewScan(params) {
  tabs('org');
  let to = ix.locByCode.get(cleanCode(params.get('to') || ''));
  const forBox = ix.boxByCode.get(cleanCode(params.get('box') || ''));
  let lvl = parseInt(params.get('level')) || null;
  const shop = params.get('shop') === '1';
  header(shop ? 'Scan to shopping list' : to ? 'Scan boxes onto shelf' : forBox ? `Scan a shelf for ${forBox.code}` : 'Scan a label', { backBtn: !!(to || forBox || shop) });
  const banner = () => shop ? 'Scan the label of each thing you need. It goes on the list right away.' : to ? `Putting boxes on <b>${esc(locText(to.id))}</b>. ${levelsOf(to) > 1 ? 'Tap the level, then scan each box.' : 'Scan each box label; they move here one after another.'}`
    : forBox ? `Scan the shelf where <b>${esc(forBox.code)}</b> is going.` : 'Point at a box, shelf, tool or shopping label.';
  const drawLvls = () => {
    const w = $('#scanLvls'); if (!w) return;
    if (!to || levelsOf(to) <= 1) { w.innerHTML = ''; return; }
    w.innerHTML = `<div class="lab" style="margin-bottom:6px">Level (1 = bottom)</div>${levelButtons(levelsOf(to), lvl)}`;
    $$('[data-lvl]', w).forEach(b => b.onclick = () => { lvl = +b.dataset.lvl; drawLvls(); toast(`Level ${lvl} — scan boxes`); });
  };
  view().innerHTML = `<div class="banner" id="banner">${banner()}</div><div id="scanLvls"></div>
    <div class="scanner"><video id="vid" playsinline muted></video><div class="frame"></div></div>
    <div id="camErr" class="card" hidden></div>
    <form class="row" id="manual"><input class="grow" id="mCode" placeholder="Or type a code, e.g. XMAS-07" autocapitalize="characters"><button class="btn">Go</button></form>
    ${shop ? '<div class="card log" id="log"><div class="lab">Added to the list</div></div><a class="btn primary" href="/shopping">Done</a>' : ''}
    ${to ? '<div class="card log" id="log"><div class="lab">Moved here</div></div><a class="btn primary" id="done" href="/loc/' + esc(to.code) + '">Done</a>' : ''}
    <p class="small muted">Your phone's own camera app works too — scanning a label opens that box, shelf or tool right here.</p>`;
  let last = '', lastAt = 0, stream = null, timer = null, busy = false;
  const logLine = html => { const lg = $('#log'); if (lg) lg.insertAdjacentHTML('beforeend', `<div>${html}</div>`); };
  const handle = async text => {
    const r = parseScan(text); if (!r || busy) return;
    const key = r.type + r.code; if (key === last && Date.now() - lastAt < 3000) return;
    last = key; lastAt = Date.now(); busy = true;
    try {
      navigator.vibrate?.(60);
      if (shop) {
        const x = ix.shopByCode.get(r.code);
        if (r.type !== 'shop' && r.type !== 'unknown' || !x && r.type === 'unknown') { toast("That's not a shopping item label"); return; }
        if (!x) { go(`/s/${r.code}`); return; }
        if (x.need && !x.in_cart) { toast(`${x.name} is already on the list`); return; }
        setShop(x, addPatch()); toast(`✓ ${x.name} added`); logLine(`✓ <a href="/s/${esc(x.code)}">${esc(x.name)}</a>`); return;
      }
      if (r.type === 'shop') { if (to || forBox) toast("That's a shopping item label"); else go(`/s/${r.code}`); return; }
      if (r.type === 'tool') { if (to || forBox) toast("That's a tool label"); else go(`/t/${r.code}`); return; }
      if (to) {
        if (r.type === 'loc') { const nt = ix.locByCode.get(r.code); if (!nt) { toast(`No shelf ${r.code} yet`); return; } to = nt; lvl = null; history.replaceState(history.state, '', `/scan?to=${to.code}`); $('#banner').innerHTML = banner(); drawLvls(); const d = $('#done'); if (d) d.href = `/loc/${to.code}`; toast(`Now filling ${to.name}`); return; }
        const b = ix.boxByCode.get(r.code);
        if (!b) { toast(`No box ${r.code} yet`); logLine(`⚠️ ${esc(r.code)} isn't set up yet — <a href="/new?code=${esc(r.code)}&loc=${esc(to.code)}${lvl ? `&level=${lvl}` : ''}">create it</a>`); return; }
        if (levelsOf(to) > 1 && !lvl) { toast('Tap the level first, then scan the box'); last = ''; return; }
        const useLvl = levelsOf(to) > 1 ? lvl : null;
        if (b.location_id === to.id && (b.level ?? null) === useLvl) { toast(`${b.code} is already here`); return; }
        await moveBox(b, to.id, useLvl); toast(`✓ ${b.code} → ${useLvl ? `level ${useLvl}` : 'here'}`);
        logLine(`✓ <b class="code">${esc(b.code)}</b> ${esc(b.title)}${useLvl ? ` <span class="muted">· Level ${useLvl}</span>` : ''}`);
      } else if (forBox) {
        if (r.type !== 'loc') { toast('That\'s not a shelf label'); return; }
        const l = ix.locByCode.get(r.code); if (!l) { toast(`No shelf ${r.code} yet`); return; }
        S.cleanup?.(); const lv = await askLevel(l); if (lv === undefined) { go(`/scan?box=${forBox.code}`, true); return; }
        await moveBox(forBox, l.id, lv); toast(`${forBox.code} → ${whereText(ix.box.get(forBox.id))}`); go(`/b/${forBox.code}`, true);
      } else {
        go(r.type === 'loc' ? `/loc/${r.code}` : `/b/${r.code}`);
      }
    } finally { busy = false; }
  };
  drawLvls();
  $('#manual').onsubmit = e => { e.preventDefault(); last = ''; const box = $('#mCode'), v = box.value; box.value = ''; handle(v); };
  S.cleanup = () => { clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; };
  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      const v = $('#vid'); if (!v) return S.cleanup?.();
      v.srcObject = stream; await v.play();
      const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      const jsQR = detector ? null : (await import('https://esm.sh/jsqr@1.4.0')).default;
      const c = document.createElement('canvas'); const ctx = c.getContext('2d', { willReadFrequently: true });
      const tick = async () => {
        if (!stream || !v.videoWidth) { timer = setTimeout(tick, 200); return; }
        try {
          if (detector) { const codes = await detector.detect(v); if (codes[0]) await handle(codes[0].rawValue); }
          else {
            const w = 640, h = Math.round(640 * v.videoHeight / v.videoWidth); c.width = w; c.height = h;
            ctx.drawImage(v, 0, 0, w, h); const res = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
            if (res?.data) await handle(res.data);
          }
        } catch (e) { console.warn(e); }
        if (stream) timer = setTimeout(tick, 180);
      };
      tick();
    } catch (e) {
      const el = $('#camErr'); if (!el) return;
      el.hidden = false; $('.scanner').hidden = true;
      el.innerHTML = `<b>Camera isn't available.</b><span class="small muted">Allow camera access for this site in your browser settings, or type the code below.</span>`;
    }
  })();
}

// ---------- 360° HOUSE TOUR ----------
// The tour (rooms, doorway arrows, note pins) is made on the PC with Home Tour.html and loaded here under /tour-setup.
// Photos live in the private 'tour' bucket: scenes/pNN.jpg (8192 wide) and scenes/pNN-sm.jpg (4096, for phones).
const TOUR_GROUPS = ['Basement', 'Mudroom & garage', 'Main floor', 'Upstairs', 'Outside'];
const PIN_KIND = { shutoff: ['Shutoff', 'S'], exit: ['Exit', 'E'], hazard: ['Hazard', '!'], safety: ['Safety gear', '+'], pets: ['Pets', 'P'], note: ['Note', 'i'] };
let tourCache = null;
async function loadTour(force = false) {
  if (tourCache && !force && Date.now() - tourCache.at < 120e3) return tourCache;
  const { data, error } = await sb.from('house_tour').select('data, updated_at').eq('id', 1).maybeSingle();
  if (error) {
    if (/house_tour|does not exist|schema cache/i.test(error.message)) return (tourCache = { data: null, missingTable: true, at: Date.now() });
    throw error;
  }
  return (tourCache = { data: data?.data || null, updated: data?.updated_at, at: Date.now() });
}
const tourScenes = t => Object.values(t?.scenes || {}).filter(s => !s.removed).sort((a, b) => a.n - b.n);
const tourPhotoPath = (s, small) => `scenes/p${s.id}${small ? '-sm' : ''}.jpg`;
let pnlmLoad = null;
function loadPannellum() {
  if (window.pannellum) return Promise.resolve();
  return (pnlmLoad ||= new Promise((res, rej) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/pannellum.css'; document.head.appendChild(l);
    const s = document.createElement('script'); s.src = '/vendor/pannellum.js';
    s.onload = res; s.onerror = () => { pnlmLoad = null; rej(new Error('The 360° viewer didn\'t load. Check your connection.')); };
    document.head.appendChild(s);
  }));
}
let bigTex = null;
function useBigPhotos() {   // phones and small GPUs get the 4096-wide photo
  if (bigTex !== null) return bigTex;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const max = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0;
    bigTex = max >= 8192 && Math.min(screen.width, screen.height) >= 700 && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  } catch { bigTex = false; }
  return bigTex;
}
async function tourUrl(path) {
  const k = `tour|${path}`, c = S.urls.get(k);
  if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await sb.storage.from('tour').createSignedUrl(path, 6 * 3600);
  if (error) throw error;
  S.urls.set(k, { url: data.signedUrl, exp: Date.now() + 5.5 * 3600e3 });
  return data.signedUrl;
}
async function openTourPhoto(path, caption) {
  const v = document.createElement('div'); v.className = 'viewer'; v.id = 'viewer';
  v.innerHTML = `<div class="bar"><button class="btn sm" data-x>Close</button><span style="color:#fff;align-self:center;text-align:center;flex:1;padding:0 8px">${esc(caption || '')}</span><span></span></div><img alt="">`;
  $('[data-x]', v).onclick = () => v.remove();
  document.body.appendChild(v);
  try { $('img', v).src = await tourUrl(path); } catch { toast('Couldn\'t load that photo'); v.remove(); }
}

async function viewTour() {
  header('360° house tour', { backBtn: true }); tabs('more');
  view().innerHTML = '<p class="muted center pad">Loading…</p>';
  let t;
  try { t = await loadTour(true); } catch (e) { view().innerHTML = `<div class="card">Couldn't load the tour: ${esc(e.message)}</div>`; return; }
  const scenes = tourScenes(t.data);
  if (!scenes.length) {
    view().innerHTML = `<div class="card"><h2>No tour yet</h2>
      <p class="small" style="margin:0">${t.missingTable ? 'Run <code>supabase/019_house_tour.sql</code> in Supabase first, then load the tour.' : 'Load the tour you made on the PC (Home Tour.html) to see it here.'}</p>
      ${S.me.is_admin && !t.missingTable ? '<a class="btn primary" href="/tour-setup">Load the tour</a>' : ''}</div>`;
    return;
  }
  const pins = scenes.flatMap(s => (s.hotspots || []).filter(h => h.kind === 'pin').map(h => ({ ...h, scene: s })));
  const groups = [...new Set([...TOUR_GROUPS, ...scenes.map(s => s.group)])].filter(g => scenes.some(s => s.group === g));
  const pinList = kind => pins.filter(p => p.type === kind);
  const pinRows = kind => pinList(kind).map(p => `<a class="locrow" href="/tour/${esc(p.scene.id)}?pin=${esc(p.id)}"><span class="nm">${esc(p.text)}${p.photo ? ' 📷' : ''}</span><span class="muted small">${esc(p.scene.name)} ›</span></a>`).join('');
  const start = scenes.find(s => s.id === t.data.start) || scenes.find(s => /front driveway/i.test(s.name)) || scenes[0];
  view().innerHTML = `
    <a class="btn primary" href="/tour/${esc(start.id)}" style="width:100%">Start the walk-through</a>
    ${S.me.is_admin ? `<label class="small muted" style="display:flex;align-items:center;gap:8px;margin:-4px 2px 0">Starts at
      <select id="tStart" style="flex:1;min-height:36px;padding:6px 10px">${scenes.map(s => `<option value="${esc(s.id)}" ${s.id === start.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
    ${['shutoff', 'exit', 'hazard', 'safety', 'pets'].filter(k => pinList(k).length).map(k => `
      <details class="card" ${k === 'shutoff' ? 'open' : ''}><summary class="lab" style="cursor:pointer">${esc(PIN_KIND[k][0])}${k === 'safety' ? '' : 's'} <span class="count">${pinList(k).length}</span></summary>
        <div class="list">${pinRows(k)}</div></details>`).join('')}
    ${groups.map(g => `<div class="card" style="padding:10px 14px 4px"><h2>${esc(g)} <span class="count">${scenes.filter(s => s.group === g).length}</span></h2><div class="list">
      ${scenes.filter(s => s.group === g).map(s => `<a class="locrow" href="/tour/${esc(s.id)}"><span class="nm">${esc(s.name)}${s.familyOnly ? ' <span class="pill">Family only</span>' : ''}</span><span class="muted">›</span></a>`).join('')}
    </div></div>`).join('')}
    <p class="small muted center">${scenes.length} rooms · ${pins.length} pins${t.updated ? ' · updated ' + esc(fmtDate(t.updated)) : ''}</p>
    ${S.me.is_admin ? '<a class="btn" href="/tour-setup">Load an updated tour from the PC</a>' : ''}`;
  const sel = $('#tStart');
  if (sel) sel.onchange = async () => {
    const data = { ...t.data, start: sel.value };
    try { await run(sb.from('house_tour').upsert({ id: 1, data })); tourCache = null; toast('Walk-through now starts at ' + t.data.scenes[sel.value].name); viewTour(); } catch {}
  };
}

async function viewTourScene(id, params) {
  header('360° house tour', { backBtn: true }); tabs('more');
  const w = document.createElement('div'); w.className = 'tourwrap';
  w.innerHTML = `<div class="tbar"><button class="tbtn" data-x aria-label="Close">‹</button><div class="tt"><b></b><small></small></div><button class="tbtn" data-rooms>Rooms</button></div>
    <div class="tpano"><div class="tmsg">Loading…</div></div>
    <div class="tbar b"><button class="tbtn" data-p>‹ Prev</button><button class="tbtn" data-n>Next ›</button></div>`;
  document.body.appendChild(w);
  let viewer = null, cur = null, t;
  S.cleanup = () => { try { viewer?.destroy(); } catch {} w.remove(); };
  $('[data-x]', w).onclick = () => back('/tour');
  const msg = m => { const el = $('.tmsg', w); el.textContent = m || ''; el.hidden = !m; };
  try { t = (await loadTour()).data; await loadPannellum(); } catch (e) { msg(e.message); return; }
  const list = tourScenes(t);
  if (!list.length) return msg('No tour loaded yet.');
  const pinLabel = h => `${(PIN_KIND[h.type] || PIN_KIND.note)[0]}: ${h.text}`;
  const hs = h => ({
    id: h.id, pitch: h.pitch, yaw: h.yaw, cssClass: 'tour-hs',
    createTooltipFunc: div => {
      const lab = document.createElement('span'); lab.className = 'hs-label';
      if (h.kind === 'link') { div.classList.add('hs-link'); lab.textContent = t.scenes[h.target]?.name || ''; }
      else {
        div.classList.add('hs-pin', 't-' + (PIN_KIND[h.type] ? h.type : 'note')); div.textContent = (PIN_KIND[h.type] || PIN_KIND.note)[1];
        lab.textContent = pinLabel(h);
        if (h.photo) {
          div.classList.add('has-photo');
          const img = document.createElement('img'); img.className = 'hs-thumb'; lab.append(document.createElement('br'), img);
          const tip = document.createElement('small'); tip.textContent = 'Tap to see the photo'; lab.appendChild(tip);
          div.addEventListener('mouseenter', () => { if (!img.src) tourUrl(h.photo).then(u => (img.src = u)).catch(() => {}); }, { once: true });
        }
      }
      div.appendChild(lab);
    },
    clickHandlerFunc: ev => {
      ev?.stopPropagation?.();
      if (h.kind === 'link') return show(h.target, { yaw: viewer.getYaw(), pitch: 0, hfov: 100 });
      if (h.photo) return openTourPhoto(h.photo, pinLabel(h));
      const el = ev?.target?.closest?.('.hs-pin'); $$('.hs-pin.show', w).forEach(x => x !== el && x.classList.remove('show')); el?.classList.toggle('show');
    },
  });
  async function show(sid, view) {
    const s = t.scenes[sid] && !t.scenes[sid].removed ? t.scenes[sid] : list[0];
    cur = s.id; history.replaceState(history.state, '', `/tour/${s.id}`);
    $('.tt b', w).textContent = s.name;
    $('.tt small', w).textContent = `${s.group}${s.familyOnly ? ' · Family only' : ''}`;
    msg('Loading…');
    let url;
    try { url = await tourUrl(tourPhotoPath(s, !useBigPhotos())); } catch { return msg('This photo isn\'t uploaded yet.'); }
    if (cur !== s.id) return;
    const keep = view || (viewer ? { yaw: viewer.getYaw(), pitch: viewer.getPitch(), hfov: viewer.getHfov() } : { yaw: 0, pitch: 0, hfov: 100 });
    try { viewer?.destroy(); } catch {}
    const host = $('.tpano', w); $$('.pnl-host', host).forEach(n => n.remove());
    const el = document.createElement('div'); el.className = 'pnl-host'; host.appendChild(el);
    viewer = window.pannellum.viewer(el, { type: 'equirectangular', panorama: url, autoLoad: true, showControls: true, showFullscreenCtrl: false,
      yaw: keep.yaw, pitch: keep.pitch, hfov: keep.hfov, minHfov: 35, maxHfov: 120, hotSpots: (s.hotspots || []).filter(h => h.kind === 'pin' || (t.scenes[h.target] && !t.scenes[h.target].removed)).map(hs) });
    viewer.on('load', () => msg(''));
    viewer.on('error', e => msg('Couldn\'t show this photo: ' + e));
    const i = list.findIndex(x => x.id === s.id);
    [list[i + 1], list[i - 1]].forEach(x => x && tourUrl(tourPhotoPath(x, !useBigPhotos())).catch(() => {}));
  }
  const step = d => { const i = list.findIndex(x => x.id === cur); show(list[(i + d + list.length) % list.length].id, { yaw: 0, pitch: 0, hfov: 100 }); };
  $('[data-p]', w).onclick = () => step(-1);
  $('[data-n]', w).onclick = () => step(1);
  $('[data-rooms]', w).onclick = () => {
    const groups = [...new Set([...TOUR_GROUPS, ...list.map(s => s.group)])].filter(g => list.some(s => s.group === g));
    const sh = sheet(`<h2>Rooms</h2>${groups.map(g => `<div class="lab" style="margin-top:6px">${esc(g)}</div><div class="list">${list.filter(s => s.group === g).map(s =>
      `<button class="locrow" data-go="${esc(s.id)}" style="all:unset;display:flex;justify-content:space-between;padding:10px 2px;cursor:pointer;${s.id === cur ? 'font-weight:700;color:var(--brand)' : ''}"><span>${esc(s.name)}</span><span class="muted">›</span></button>`).join('')}</div>`).join('')}`);
    $('#sheet').style.zIndex = 30;
    $$('[data-go]', sh).forEach(b => b.onclick = () => { closeSheet(); show(b.dataset.go, { yaw: 0, pitch: 0, hfov: 100 }); });
  };
  // Opened from a pin in the list: face that pin.
  const pin = params?.get('pin') && (t.scenes[id]?.hotspots || []).find(h => h.id === params.get('pin'));
  show(id, pin ? { yaw: pin.yaw, pitch: pin.pitch, hfov: 80 } : null);
}

function viewTourSetup() {
  header('Load the house tour', { backBtn: true }); tabs('more');
  if (!S.me.is_admin) { view().innerHTML = '<div class="card">Only an admin can load the tour.</div>'; return; }
  let tour = null, files = new Map();
  view().innerHTML = `<div class="card"><h2>1. Tour file</h2>
      <p class="small" style="margin:0">Pick <b>home-tour-data.json</b> from the Home Tour folder on the PC (made with <i>Save tour file…</i>).</p>
      <input type="file" id="tFile" accept=".json,application/json"><div class="small" id="tInfo"></div></div>
    <div class="card"><h2>2. Photos</h2>
      <p class="small" style="margin:0">Open the <b>Tour upload</b> folder and select every photo in it (Ctrl+A). Skip this step if the photos are already uploaded and only the arrows or pins changed.</p>
      <input type="file" id="tPics" accept="image/jpeg" multiple><div class="small" id="pInfo"></div></div>
    <button class="btn primary" id="tGo" disabled>Upload and save the tour</button>
    <div class="card" id="tProg" hidden><div class="small" id="tProgText"></div><progress id="tBar" max="1" value="0" style="width:100%"></progress></div>`;
  const ready = () => { $('#tGo').disabled = !tour; };
  $('#tFile').onchange = async e => {
    tour = null; const f = e.target.files[0]; if (!f) return ready();
    try {
      const d = JSON.parse(await f.text()); if (!d.scenes || typeof d.scenes !== 'object') throw 0;
      tour = d; const sc = tourScenes(d);
      const arrows = sc.reduce((n, s) => n + (s.hotspots || []).filter(h => h.kind === 'link').length, 0);
      const pins = sc.reduce((n, s) => n + (s.hotspots || []).filter(h => h.kind === 'pin').length, 0);
      $('#tInfo').innerHTML = `✓ ${sc.length} rooms, ${arrows} doorway arrows, ${pins} pins${Object.keys(d.pinPhotos || {}).length ? `, ${Object.keys(d.pinPhotos).length} pin photos` : ''}.`;
    } catch { $('#tInfo').innerHTML = '<span style="color:var(--bad)">That isn\'t a tour file.</span>'; }
    showPics(); ready();
  };
  const showPics = () => {
    if (!files.size) { $('#pInfo').textContent = ''; return; }
    if (!tour) { $('#pInfo').textContent = `${files.size} photos picked.`; return; }
    const sc = tourScenes(tour), miss = sc.filter(s => !files.has(`p${s.id}.jpg`) || !files.has(`p${s.id}-sm.jpg`));
    $('#pInfo').innerHTML = miss.length ? `${files.size} photos picked. <span style="color:var(--bad)">Missing for: ${esc(miss.map(s => s.n + ' ' + s.name).join(', '))}</span>` : `✓ ${files.size} photos — every room has both sizes.`;
  };
  $('#tPics').onchange = e => { files = new Map([...e.target.files].filter(f => /^p\d+(-sm)?\.jpg$/i.test(f.name)).map(f => [f.name.toLowerCase(), f])); showPics(); };
  $('#tGo').onclick = async () => {
    const sc = tourScenes(tour);
    const want = sc.flatMap(s => [`p${s.id}.jpg`, `p${s.id}-sm.jpg`]).filter(n => files.has(n));
    const pinPhotos = Object.entries(tour.pinPhotos || {});
    const total = want.length + pinPhotos.length + 1; let done = 0, failed = [];
    $('#tGo').disabled = true; $('#tProg').hidden = false;
    const tick = txt => { $('#tProgText').textContent = `${txt} (${done} of ${total})`; $('#tBar').value = done / total; };
    const put = async (path, body) => {
      const { error } = await sb.storage.from('tour').upload(path, body, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
      if (error) throw error;
      for (const k of [...S.urls.keys()]) if (k === `tour|${path}`) S.urls.delete(k);
    };
    const queue = [...want]; tick('Uploading photos');
    await Promise.all([0, 1, 2].map(async () => {
      for (let n; (n = queue.shift());) {
        try { await put(`scenes/${n}`, files.get(n)); } catch (e) { failed.push(`${n}: ${e.message}`); }
        done++; tick('Uploading photos');
      }
    }));
    const data = JSON.parse(JSON.stringify(tour)); delete data.pinPhotos;
    const havePinPhoto = new Set();
    for (const [pid, url] of pinPhotos) {
      try { await put(`pins/${pid}.jpg`, await (await fetch(url)).blob()); havePinPhoto.add(pid); } catch (e) { failed.push(`pin photo: ${e.message}`); }
      done++; tick('Uploading pin photos');
    }
    const old = (await loadTour(true)).data;
    if (!data.start && old?.start && data.scenes[old.start]) data.start = old.start;
    const oldPin = new Map(Object.values(old?.scenes || {}).flatMap(s => (s.hotspots || []).filter(h => h.photo).map(h => [h.id, h.photo])));
    for (const s of Object.values(data.scenes)) for (const h of s.hotspots || []) {
      if (h.kind !== 'pin') continue;
      if (havePinPhoto.has(h.id)) h.photo = `pins/${h.id}.jpg`;
      else if (h.hasPhoto && oldPin.has(h.id)) h.photo = oldPin.get(h.id);
      delete h.hasPhoto;
    }
    try { await run(sb.from('house_tour').upsert({ id: 1, data })); } catch { $('#tGo').disabled = false; return; }
    done++; tick('Saved'); tourCache = null;
    $('#tProgText').innerHTML = failed.length ? `Saved, but ${failed.length} upload(s) failed — run it again to retry:<br>${failed.slice(0, 6).map(esc).join('<br>')}` : '✓ Tour saved. Everyone in the family can open it now.';
    if (!failed.length) setTimeout(() => go('/tour', true), 1200);
  };
}

// ---------- EMERGENCY PAGE (admin setup; the page itself is /e → emergency.html + Edge Function "emergency") ----------
const EMERG_EVENTS = { opened: 'Opened with the code', fire_open: 'Opened in fire mode', failed: 'Wrong code', locked_out: 'Locked out', fire_on: 'Fire mode turned on by' };
const fmtWhen = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
async function emergQr(text) {
  const { qrcode } = await import('/vendor/qrcode.mjs');
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
const PLAN_FLOORS = ['Main floor', 'Upper level', 'Basement'];
async function viewEmergency() {
  header('Emergency page', { backBtn: true }); tabs('more');
  if (!S.me.is_admin) { view().innerHTML = '<div class="card">Only an admin can set up the emergency page.</div>'; return; }
  view().innerHTML = '<p class="muted center pad">Loading…</p>';
  const { data: E, error } = await sb.from('emergency_info').select('*').eq('id', 1).maybeSingle();
  if (error || !E) { view().innerHTML = `<div class="card"><h2>Not set up yet</h2><p class="small" style="margin:0">Run <code>supabase/020_emergency.sql</code> in Supabase and deploy the <b>emergency</b> Edge Function (see the README), then come back here.</p></div>`; return; }
  const { data: views } = await sb.from('emergency_views').select('*').order('at', { ascending: false }).limit(15);
  const link = `${base()}/e`;
  const fireOn = E.fire_until && Date.parse(E.fire_until) > Date.now();
  const hrs = m => m % 60 ? `${m} min` : `${m / 60} hour${m === 60 ? '' : 's'}`;
  const contacts = [...(E.contacts || []), {}, {}, {}, {}].slice(0, 4);
  const hasPlans = 'floorplans' in E, plans = hasPlans ? (E.floorplans || []) : E.floorplan_path ? [{ label: 'Floor plan', path: E.floorplan_path }] : [];
  view().innerHTML = `
    <div class="card"><h2>Emergency page</h2>
      <p class="small" style="margin:0">Fire and EMS scan the QR sign at the entry and type the code you gave the fire district. They see the house tour (minus <i>Family only</i> photos), the shutoff, exit, hazard, safety and pet pins, and the info below — nothing else in the app. You get a phone alert every time it's opened.</p>
      <label class="row" style="gap:10px;align-items:center"><input type="checkbox" id="eOn" ${E.enabled ? 'checked' : ''} style="width:auto;min-height:0"> <b>Page is on</b></label>
      <div class="small muted" style="word-break:break-all">${esc(link)}</div>
      <div class="row"><a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener">Open it</a><button class="btn sm" data-copy="${esc(link)}">Copy link</button><button class="btn sm" id="ePrint">Print the QR sign</button></div></div>
    <div class="card"><h2>Code</h2>
      <p class="small" style="margin:0">${E.code_set_at ? `Set ${esc(fmtWhen(E.code_set_at))}. Nobody can read it back — set a new one if it's lost.` : '<b>No code yet.</b> Pick one (at least 6 letters or numbers) and give it to the fire district.'}</p>
      <div class="row" style="flex-wrap:nowrap"><input id="eCode" autocomplete="off" placeholder="New code" style="text-transform:uppercase"><button class="btn" id="eSetCode">Set</button></div></div>
    <div class="card"><h2>Fire mode ${fireOn ? '<span class="pill" style="background:var(--bad-soft);color:var(--bad)">ON</span>' : ''}</h2>
      <p class="small" style="margin:0">${fireOn ? `The page opens <b>without the code</b> until ${esc(fmtWhen(E.fire_until))}.` : 'When a smoke or CO alarm goes off, the page opens without the code for the time below. (The alarms must be in Home Assistant with an Area.)'}</p>
      <label class="small">Open for <select id="eMins" style="width:auto;min-height:36px;padding:4px 8px">${[120, 360, 720, 1440].map(m => `<option value="${m}" ${E.fire_minutes === m ? 'selected' : ''}>${hrs(m)}</option>`).join('')}</select></label>
      <div class="row">${fireOn ? '<button class="btn danger" id="eLock">Lock it now</button>' : '<button class="btn" id="eOpen">Open it now (no code)</button>'}</div></div>
    <div class="card"><h2>What responders see</h2>
      <label class="lab" for="ePeople">Who lives here</label><textarea id="ePeople" rows="3" placeholder="e.g. 2 adults (Kelly and …). Grandkids (7, 8, 12) often stay over.">${esc(E.people)}</textarea>
      <div class="lab">Phone numbers</div>
      ${contacts.map((c, i) => `<div class="row" style="flex-wrap:nowrap"><input data-cn="${i}" placeholder="Name" value="${esc(c.name || '')}"><input data-cp="${i}" placeholder="Phone" inputmode="tel" value="${esc(c.phone || '')}"></div>`).join('')}
      <label class="lab" for="eEntry">Getting in</label><textarea id="eEntry" rows="3" placeholder="Gate code, key box, which door to use…">${esc(E.entry)}</textarea>
      <label class="lab" for="eNotes">Other notes</label><textarea id="eNotes" rows="2" placeholder="Anything else a crew should know">${esc(E.notes)}</textarea>
      <button class="btn primary" id="eSave">Save</button></div>
    <div class="card"><h2>Floor plans</h2>
      <p class="small muted" style="margin:0">One picture per floor (PNG or JPG). Responders see them in this order; tap to zoom.</p>
      ${hasPlans ? '' : '<p class="small" style="margin:0"><b>Run <code>supabase/021_floor_plans.sql</code></b> in Supabase to add a plan for each floor.</p>'}
      ${PLAN_FLOORS.map((fl, i) => { const pl = plans.find(x => x.label === fl); return `<div class="lab" style="margin-top:6px">${esc(fl)}</div>
        ${pl ? `<img data-planimg="${i}" style="width:100%;border-radius:10px;background:var(--surface-2)" alt="${esc(fl)} floor plan">` : '<p class="small muted" style="margin:0">None yet.</p>'}
        <div class="row"><button class="btn sm" data-planpick="${i}" ${hasPlans ? '' : 'disabled'}>${pl ? 'Replace' : 'Add'}</button>${pl ? `<button class="btn sm danger" data-plandel="${i}">Remove</button>` : ''}</div>`; }).join('')}
      ${plans.filter(x => !PLAN_FLOORS.includes(x.label)).map(x => `<div class="small muted">Older plan “${esc(x.label)}” — <a href="#" data-planold="${esc(x.path)}">remove</a></div>`).join('')}
      <input type="file" id="ePlanFile" accept="image/*" hidden></div>
    <div class="card" style="padding:10px 14px 4px"><h2>Recent visits</h2><div class="list">
      ${(views || []).map(v => `<div class="locrow" style="grid-template-columns:1fr auto"><span class="nm">${esc(EMERG_EVENTS[v.event] || v.event)}${v.event === 'fire_on' ? ' ' + esc(v.agent) : ''}</span><span class="muted small">${esc(fmtWhen(v.at))}</span></div>`).join('') || '<p class="small muted">Nobody has opened it yet.</p>'}
    </div></div>`;
  wireCopy(view());
  const save = async (patch, msg) => { await run(sb.from('emergency_info').update(patch).eq('id', 1)); if (msg) toast(msg); };
  $('#eOn').onchange = async e => { try { await save({ enabled: e.target.checked }, e.target.checked ? 'Emergency page is on' : 'Emergency page is off'); } catch { e.target.checked = !e.target.checked; } };
  $('#eSetCode').onclick = async () => {
    const c = $('#eCode').value.trim(); if (!c) return $('#eCode').focus();
    try { await run(sb.rpc('set_emergency_code', { p_code: c })); toast('Code saved — give it to the fire district'); viewEmergency(); } catch {}
  };
  $('#eMins').onchange = e => save({ fire_minutes: +e.target.value }, 'Saved');
  $('#eOpen') && ($('#eOpen').onclick = async () => { if (!confirm(`Open the page without the code for ${hrs(+$('#eMins').value)}?`)) return;
    await save({ fire_until: new Date(Date.now() + +$('#eMins').value * 60e3).toISOString() }, 'Open without the code'); viewEmergency(); });
  $('#eLock') && ($('#eLock').onclick = async () => { await save({ fire_until: null }, 'Locked — the code is needed again'); viewEmergency(); });
  $('#eSave').onclick = async () => {
    const contacts = [0, 1, 2, 3].map(i => ({ name: $(`[data-cn="${i}"]`).value.trim(), phone: $(`[data-cp="${i}"]`).value.trim() })).filter(c => c.name || c.phone);
    await save({ people: $('#ePeople').value.trim(), contacts, entry: $('#eEntry').value.trim(), notes: $('#eNotes').value.trim() }, 'Saved');
  };
  PLAN_FLOORS.forEach((fl, i) => { const pl = plans.find(x => x.label === fl); if (pl) tourUrl(pl.path).then(u => { const im = $(`[data-planimg="${i}"]`); if (im) { im.src = u; im.onclick = () => openTourPhoto(pl.path, `${fl} floor plan`); } }).catch(() => {}); });
  const savePlans = async (list, msg) => { const order = l => PLAN_FLOORS.indexOf(l.label) < 0 ? 99 : PLAN_FLOORS.indexOf(l.label);
    await save({ floorplans: [...list].sort((a, b) => order(a) - order(b)), floorplan_path: null }, msg); viewEmergency(); };
  let pickFloor = null;
  view().querySelectorAll('[data-planpick]').forEach(b => b.onclick = () => { pickFloor = PLAN_FLOORS[+b.dataset.planpick]; $('#ePlanFile').click(); });
  $('#ePlanFile').onchange = async e => {
    const f = e.target.files[0]; if (!f || !pickFloor) return;
    toast('Uploading…', 8000);
    const blob = await shrink(f, 3200, 0.9), path = `emergency/plan-${pickFloor.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}.jpg`;
    const { error } = await sb.storage.from('tour').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) return toast(error.message, 4000);
    const old = plans.filter(x => x.label === pickFloor).map(x => x.path);
    if (old.length) sb.storage.from('tour').remove(old).catch(() => {});
    await savePlans([...plans.filter(x => x.label !== pickFloor), { label: pickFloor, path }], `${pickFloor} plan saved`);
  };
  view().querySelectorAll('[data-plandel]').forEach(b => b.onclick = async () => {
    const fl = PLAN_FLOORS[+b.dataset.plandel]; if (!confirm(`Remove the ${fl} plan?`)) return;
    sb.storage.from('tour').remove(plans.filter(x => x.label === fl).map(x => x.path)).catch(() => {});
    await savePlans(plans.filter(x => x.label !== fl), 'Removed');
  });
  view().querySelectorAll('[data-planold]').forEach(a => a.onclick = async e => { e.preventDefault();
    if (!confirm('Remove this older floor plan?')) return;
    sb.storage.from('tour').remove([a.dataset.planold]).catch(() => {});
    await savePlans(plans.filter(x => x.path !== a.dataset.planold), 'Removed');
  });
  $('#ePrint').onclick = async () => {
    const svg = await emergQr(link), w = window.open('', '_blank');
    if (!w) return toast('Allow pop-ups to print the sign');
    w.document.write(`<!doctype html><title>Emergency QR sign</title><style>body{font-family:system-ui,sans-serif;text-align:center;margin:30px}h1{color:#b42318;font-size:44px;margin:0}p{font-size:22px;margin:8px 0}.q{width:70vmin;max-width:440px;margin:18px auto}.q svg{width:100%;height:auto}@page{margin:12mm}</style>
      <h1>FIRE / EMS</h1><p><b>Scan for house layout, shutoffs and hazards</b></p><div class="q">${svg}</div>
      <p>Code is on file with the fire district.</p><p style="font-size:15px;color:#555">${esc(link)}</p><script>setTimeout(()=>print(),300)<\/script>`);
    w.document.close();
  };
}

// ---------- MORE / LABELS / CATEGORIES / FAMILY ----------
function viewMore() {
  header('More'); tabs('more');
  const unl = S.boxes.filter(b => !b.labeled).length + S.locations.filter(l => l.kind === 'shelf' && !l.labeled).length + S.tools.filter(t => !t.labeled).length + S.shop_items.filter(x => x.want_label && !x.labeled).length;
  view().innerHTML = `<div class="card"><div class="lab">Signed in</div><div><b>${esc(S.me.name || S.me.email)}</b> <span class="muted small">${esc(S.me.email)}</span></div></div>
    <div class="card" style="padding:4px 14px"><div class="list">
      <a class="locrow" href="/labels"><span class="nm">Labels to print</span><span class="count">${unl}</span></a>
      <a class="locrow" href="/shopping"><span class="nm">🛒 Shopping list</span><span class="muted">${S.shopErr ? 'set up' : shopSummary()} ›</span></a>
      <a class="locrow" href="/tools"><span class="nm">🔧 Tools &amp; loans</span><span class="muted">${S.toolsErr ? 'set up' : toolsSummary()} ›</span></a>
      <a class="locrow" href="/categories"><span class="nm">Categories</span><span class="count">${S.categories.length}</span></a>
      ${canUnlock() ? '<a class="locrow" href="#" id="myPin"><span class="nm">🔑 My unlock PIN</span><span class="muted" id="myPinSt">set or change ›</span></a>' : ''}
      <a class="locrow" href="/family"><span class="nm">Family members</span><span class="count">${S.members.length}</span></a>
      <a class="locrow" href="/edit-home"><span class="nm">Edit my Home screen</span><span class="muted">›</span></a>
      <a class="locrow" href="/tour"><span class="nm">🏠 360° house tour</span><span class="muted">walk-through, shutoffs, exits ›</span></a>
      ${S.me.is_admin ? '<a class="locrow" href="/emergency"><span class="nm">🚒 Emergency page</span><span class="muted">code, fire mode, QR sign ›</span></a>' : ''}
      <a class="locrow" href="/weather?from=more"><span class="nm">🌤️ Weather</span><span class="muted">${(() => { const ot = outdoorTemp(); return ot ? esc(devValue(ot).text) + ' outside' : 'not connected yet'; })()} ›</span></a>
      <a class="locrow" href="/energy"><span class="nm">⚡ Energy &amp; solar</span><span class="muted">${(() => { const e = energyState(); return e?.main ? esc(kw(watts(e.main))) + (e.solar ? ' · ☀️ ' + esc(kw(watts(e.solar))) : '') : 'not connected yet'; })()} ›</span></a>
      ${senseMain() && canControl() ? '<a class="locrow" href="/watt"><span class="nm">🔌 Watt Check</span><span class="muted">measure a device ›</span></a>' : ''}
      <a class="locrow" href="/activity"><span class="nm">Activity log</span><span class="muted">›</span></a>
      ${settingSwitches().length ? `<a class="locrow" href="/alerts"><span class="nm">🔔 Alert settings</span><span class="muted">${settingSwitches().filter(d => d.state === 'on').length} of ${settingSwitches().length} on ›</span></a>` : ''}
      ${shownDevices().some(isSprinkler) ? '<a class="locrow" href="/sprinklers"><span class="nm">💧 Sprinklers</span><span class="muted">›</span></a>' : ''}
      ${carDevices().length ? `<a class="locrow" href="/tesla"><span class="nm">⚡ Tesla — ${esc(carName())}</span><span class="muted">›</span></a>` : ''}
      ${(S.heat || []).map(h => `<a class="locrow" href="/heat"><span class="nm">🐔 ${esc(h.name)}</span><span class="muted">${h.enabled ? `on below ${tdeg(h.on_below)} · off above ${tdeg(h.off_above)}` : 'by hand only'} ›</span></a>`).join('')}
      <a class="locrow" href="/automations"><span class="nm">⚙️ Automations</span><span class="muted">${S.autoMaster && !masterOn() ? 'paused · ' : ''}${(S.automations || []).length ? (S.automations || []).length + ' ' : ''}›</span></a>
      <a class="locrow" href="/routines"><span class="nm">Routines (Tesla checklists)</span><span class="count">${(S.routines || []).length}</span></a>
      ${S.me.is_admin ? `<a class="locrow" href="/devices"><span class="nm">Home devices &amp; cameras</span><span class="count">${(S.devices || []).filter(d => d.enabled).length}</span></a>` : ''}
      <a class="locrow" href="#" id="exp"><span class="nm">Download everything (spreadsheet)</span><span class="muted">CSV</span></a>
    </div></div>
    <details class="card"><summary class="lab" style="cursor:pointer">Put this app on your phone's home screen</summary>
      <p class="small" style="margin:0"><b>iPhone:</b> open this page in Safari → Share button → <i>Add to Home Screen</i>.<br><b>Android:</b> open in Chrome → ⋮ menu → <i>Add to Home screen</i> (or <i>Install app</i>).</p></details>
    <button class="btn" id="refresh">Refresh data</button>
    <button class="btn danger" id="out">Sign out</button>
    <p class="small muted center">McDonald Home ${VERSION}</p>`;
  $('#exp').onclick = e => {
    e.preventDefault();
    const rows = [['Box', 'Box name', 'Category', 'Place', 'Item', 'Qty', 'Item notes', 'Box notes', 'Destroyed on', 'Link']];
    for (const b of [...S.allBoxes].sort((a, b) => catRank(a) - catRank(b) || a.code.localeCompare(b.code, undefined, { numeric: true }))) {
      const its = ix.itemsByBox.get(b.id) || [{ name: '', qty: '', notes: '' }];
      for (const i of its) rows.push([b.code, b.title, catPath(ix.cat.get(b.category_id)), whereText(b), i.name, i.qty, i.notes, b.notes, b.destroyed_at ? fmtDate(b.destroyed_at) : '', boxLink(b.code)]);
    }
    downloadCsv(`home-organizer-${new Date().toISOString().slice(0, 10)}.csv`, rows);
    if (S.tools.length) setTimeout(toolsCsv, 800);
    if (S.shop_items.length) setTimeout(shopCsv, 1600);
  };
  $('#refresh').onclick = async () => { await loadAll(); toast('Up to date'); viewMore(); };
  const mp = $('#myPin');
  if (mp) {
    let has = false;
    sb.rpc('pin_status').then(({ data }) => {
      if (!data) return;
      has = !!data.find(x => x.email === S.me.email)?.has_pin;
      const st = $('#myPinSt'); if (st) st.textContent = has ? 'change ›' : 'not set yet ›';
    });
    mp.onclick = async e => { e.preventDefault(); if (await setMyPin(has)) viewMore(); };
  }
  $('#out').onclick = async () => { clearShopPhone(); await sb.auth.signOut(); location.href = '/'; };
}
function downloadCsv(name, rows) {
  const csv = rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = name; a.setAttribute('download', name);
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function viewLabels(params) {
  header('Labels to print', { backBtn: true }); tabs('org');
  const all = params.get('all') === '1';
  const boxes = S.boxes.filter(b => all || !b.labeled).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const locs = S.locations.filter(l => l.kind === 'shelf' && (all || !l.labeled)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const tools = S.tools.filter(t => all || !t.labeled).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const shop = S.shop_items.filter(x => x.want_label && (all || !x.labeled)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const linkOf = (kind, r) => linkFor(kind)(r.code);
  const row = (kind, r) => `<div class="locrow" style="grid-template-columns:1fr auto"><div style="min-width:0"><span class="code">${esc(r.code)}</span> ${esc(kind === 'tool' || kind === 'shop' ? r.name : kind === 'box' ? r.title : locText(r.id))}${r.labeled ? ' <span class="pill">✓ printed</span>' : ''}<div class="small muted" style="word-break:break-all">${esc(linkOf(kind, r))}</div></div>
    <div class="row" style="flex-wrap:nowrap"><button class="btn sm" data-copy="${esc(linkOf(kind, r))}">Copy</button><button class="btn sm" data-done="${kind}:${r.id}">${r.labeled ? 'Undo' : 'Printed'}</button></div></div>`;
  view().innerHTML = `<div class="card"><h2>Printing on the P-touch</h2>
      <p class="small" style="margin:0"><b>One label:</b> Copy the link, then in P-touch Editor choose Insert → QR Code and paste it. Add the code (like XMAS-07) in big text next to it.<br>
      <b>A batch:</b> Download the file below, then in P-touch Editor use <i>File → Database → Connect</i>, pick the file, and link the QR code to the <i>Link</i> column and the text to the <i>Code</i> column. Print all records at once.</p>
      <button class="btn primary" id="csv">Download label file (${boxes.length + locs.length + tools.length + shop.length})</button>
      <a class="small" href="/labels${all ? '' : '?all=1'}">${all ? 'Show only labels not yet printed' : 'Show all labels, including printed'}</a></div>
    <div class="card" style="padding:10px 14px 4px"><h2>Boxes <span class="count">${boxes.length}</span></h2><div class="list">${boxes.map(b => row('box', b)).join('') || '<p class="muted small">All box labels printed.</p>'}</div></div>
    <div class="card" style="padding:10px 14px 4px"><h2>Shelves <span class="count">${locs.length}</span></h2><div class="list">${locs.map(l => row('loc', l)).join('') || '<p class="muted small">All shelf labels printed.</p>'}</div></div>
    ${S.tools.length ? `<div class="card" style="padding:10px 14px 4px"><h2>Tools <span class="count">${tools.length}</span></h2><div class="list">${tools.map(t => row('tool', t)).join('') || '<p class="muted small">All tool labels printed.</p>'}</div></div>` : ''}
    ${shop.length ? `<div class="card" style="padding:10px 14px 4px"><h2>Shopping items <span class="count">${shop.length}</span></h2><div class="list">${shop.map(x => row('shop', x)).join('')}</div></div>` : ''}
    ${boxes.length + locs.length + tools.length + shop.length && !all ? '<button class="btn" id="allDone">Mark all of these as printed</button>' : ''}`;
  wireCopy(view());
  $('#csv').onclick = () => downloadCsv('ptouch-labels.csv', [['Code', 'Name', 'Link'],
    ...boxes.map(b => [b.code, b.title, boxLink(b.code)]), ...locs.map(l => [l.code, locText(l.id), locLink(l.code)]), ...tools.map(t => [t.code, t.name, toolLink(t.code)]), ...shop.map(x => [x.code, x.name, shopLink(x.code)])]);
  const mark = async (kind, id, val) => {
    const t = kind === 'shop' ? 'shop_items' : kind === 'tool' ? 'tools' : kind === 'box' ? 'boxes' : 'locations';
    const r = await run(sb.from(t).update({ labeled: val }).eq('id', id).select().single()); putLocal(t, r);
  };
  $$('[data-done]').forEach(b => b.onclick = async () => {
    const [kind, id] = b.dataset.done.split(':'); const rec = (kind === 'shop' ? ix.shop : kind === 'tool' ? ix.tool : kind === 'box' ? ix.box : ix.loc).get(id);
    await mark(kind, id, !rec.labeled); viewLabels(params);
  });
  const ad = $('#allDone'); if (ad) ad.onclick = async () => {
    if (!confirm(`Mark ${boxes.length + locs.length + tools.length + shop.length} labels as printed?`)) return;
    for (const b of boxes) await mark('box', b.id, true); for (const l of locs) await mark('loc', l.id, true); for (const t of tools) await mark('tool', t.id, true); for (const x of shop) await mark('shop', x.id, true);
    toast('All marked printed'); viewLabels(params);
  };
}
function viewCats() {
  header('Categories', { backBtn: true }); tabs('more');
  const admin = S.me.is_admin;
  const count = c => S.boxes.filter(b => b.category_id === c.id).length;
  const row = (c, sub) => `<div class="locrow" ${admin ? `data-c="${c.id}"` : ''} style="${sub ? 'padding-left:22px;' : ''}${admin ? 'cursor:pointer' : ''}"><div class="row" style="gap:8px">${sub ? '<span class="muted">└</span>' : ''}<span class="dot" style="background:${esc(c.color)};width:14px;height:14px"></span><span class="nm">${esc(c.name)}</span><span class="code muted small">${esc(c.prefix)}</span>${c.is_private ? '<span class="pill">🔒 Private</span>' : ''}</div><span class="count">${subCats(c).length && !sub ? plural(subCats(c).length, 'sub') : plural(count(c), 'box')}</span></div>`;
  view().innerHTML = `<div class="card" style="padding:4px 14px"><div class="list">${topCats().map(c => row(c, false) + subCats(c).map(x => row(x, true)).join('')).join('')}</div></div>
    ${admin ? '<div class="row"><button class="btn primary grow" id="addCat">＋ Main category</button><button class="btn grow" id="addSub">＋ Sub-category</button></div>' : '<p class="small muted">Only an admin can change categories.</p>'}
    <p class="small muted">Boxes go in a sub-category (Decorations › Christmas) or in a main category that has no subs. Box numbers use the prefix: XMAS-01, HALL-03.<br>🔒 Private on a main category hides everything under it from family members you haven't allowed (Family members). Use a neutral prefix like STOR so labels don't say what's inside.</p>`;
  if (!admin) return;
  const edit = (c, asSub) => {
    const used = c && S.boxes.some(b => b.category_id === c.id);
    const hasKids = c && subCats(c).length;
    const isSub = c ? !!c.parent_id : asSub;
    const mains = topCats().filter(m => m.id !== c?.id);
    const s = sheet(`<h3>${c ? 'Edit category' : isSub ? 'New sub-category' : 'New main category'}</h3>
      ${!hasKids ? `<label class="f">Main category<select id="cPar">${isSub ? '' : '<option value="">— None (this is a main category) —</option>'}${mains.map(m => `<option value="${m.id}" ${c?.parent_id === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}
      <label class="f">Name<input id="cName" value="${esc(c?.name || '')}" placeholder="${isSub ? 'e.g. Valentine\'s Day' : 'e.g. Camping gear'}"></label>
      <label class="f">Box number prefix<input id="cPre" value="${esc(c?.prefix || '')}" placeholder="e.g. ${isSub ? 'VAL' : 'CAMP'}" autocapitalize="characters" ${used ? 'disabled' : ''}></label>
      ${used ? '<div class="small muted">The prefix is locked because boxes already use it.</div>' : '<div class="small muted">2–6 letters or numbers. Boxes will be numbered like CAMP-01, CAMP-02…</div>'}
      <label class="f">Color<input id="cCol" type="color" value="${esc(c?.color || '#0076B6')}" style="height:48px;padding:4px"></label>
      <label class="chk" id="cPrivWrap"><input type="checkbox" id="cPriv" ${c?.is_private ? 'checked' : ''}> Private — hide from family members who aren't allowed</label>
      <div class="row"><button class="btn primary grow" id="cSave">Save</button>${c && !used && !hasKids ? '<button class="btn danger" id="cDel">Delete</button>' : ''}</div>
      ${c && hasKids ? '<div class="small muted">To delete this, first delete or move its sub-categories.</div>' : ''}`);
    const par = $('#cPar', s);
    const syncPriv = () => { $('#cPrivWrap', s).hidden = !!(par && par.value); };
    if (par) par.onchange = syncPriv; syncPriv();
    $('#cSave', s).onclick = async () => {
      const parent_id = par ? (par.value || null) : (c?.parent_id || null);
      if (asSub && !parent_id) return toast('Choose the main category');
      const row = { name: $('#cName', s).value.trim(), color: $('#cCol', s).value, is_private: parent_id ? false : $('#cPriv', s).checked, parent_id };
      if (!used) row.prefix = cleanCode($('#cPre', s).value).replace(/-/g, '');
      if (!row.name) return toast('Give it a name');
      if (!used && !/^[A-Z0-9]{2,6}$/.test(row.prefix)) return toast('Prefix: 2–6 letters or numbers');
      if (!used && S.categories.some(x => x.prefix === row.prefix && x.id !== c?.id)) return toast(`${row.prefix} is already used`);
      if (!c) row.sort = (parent_id ? subCats(ix.cat.get(parent_id)).length : topCats().length) + 1;
      const saved = await run(c ? sb.from('categories').update(row).eq('id', c.id).select().single() : sb.from('categories').insert(row).select().single());
      putLocal('categories', saved); closeSheet(); viewCats();
    };
    const d = $('#cDel', s); if (d) d.onclick = async () => { if (!confirm(`Delete ${c.name}?`)) return; await run(sb.from('categories').delete().eq('id', c.id)); dropLocal('categories', c.id); closeSheet(); viewCats(); };
  };
  $('#addCat').onclick = () => edit(null, false);
  $('#addSub').onclick = () => edit(null, true);
  $$('[data-c]').forEach(el => el.onclick = () => edit(ix.cat.get(el.dataset.c)));
}
function viewFamily() {
  header('Family members', { backBtn: true }); tabs('more');
  const admin = S.me.is_admin;
  view().innerHTML = `<div class="card" style="padding:4px 14px"><div class="list">${S.members.map(m => `<div class="locrow" ${admin ? `data-m="${esc(m.email)}" style="cursor:pointer"` : ''}><div><div class="nm">${esc(m.name || m.email)}${m.email === S.me.email ? ' <span class="muted small">(you)</span>' : ''}</div><div class="small muted">${esc(m.email)}</div></div><div class="row" style="gap:4px">${m.is_admin ? '<span class="pill">Admin</span>' : ''}${m.see_private || m.is_admin ? '<span class="pill">🔒 Sees private</span>' : ''}${m.see_cameras || m.is_admin ? '<span class="pill">📷</span>' : ''}${m.can_control || m.is_admin ? '<span class="pill">🔌</span>' : ''}${m.can_unlock || m.is_admin ? '<span class="pill">🔑</span>' : ''}${m.can_automate || m.is_admin ? '<span class="pill">⚙️</span>' : ''}</div></div>`).join('')}</div></div>
    ${admin ? '<button class="btn primary" id="addM">＋ Add a family member</button>' : ''}
    <p class="small muted">Family members sign in with the email listed here — they get a code by email, no password. Send them the app link: <b>${esc(base())}</b></p>`;
  if (!admin) return;
  const pins = new Map();
  sb.rpc('pin_status').then(({ data }) => { for (const x of data || []) pins.set(x.email, x); });
  const edit = m => {
    const self = m?.email === S.me.email;
    const s = sheet(`<h3>${m ? 'Edit family member' : 'Add a family member'}</h3>
      <label class="f">Name<input id="mName" value="${esc(m?.name || '')}"></label>
      <label class="f">Email they sign in with<input id="mEmail" type="email" value="${esc(m?.email || '')}" ${m ? 'disabled' : ''} autocapitalize="none"></label>
      <label class="chk"><input type="checkbox" id="mPriv" ${m?.see_private ? 'checked' : ''}> Can see private categories</label>
      <label class="chk"><input type="checkbox" id="mCam" ${m?.see_cameras ? 'checked' : ''}> Can see cameras</label>
      <label class="chk"><input type="checkbox" id="mCtl" ${m?.can_control ? 'checked' : ''}> Can use switches and lights</label>
      <label class="chk"><input type="checkbox" id="mUnl" ${m?.can_unlock ? 'checked' : ''}> Can lock/unlock doors and open the garage</label>
      ${'can_automate' in (S.me || {}) ? `<label class="chk"><input type="checkbox" id="mAut" ${m?.can_automate ? 'checked' : ''}> Can make automations</label>` : ''}
      <label class="chk"><input type="checkbox" id="mAdm" ${m?.is_admin ? 'checked' : ''} ${self ? 'disabled' : ''}> Admin (can manage family and categories)</label>
      ${m && pins.has(m.email) ? `<div class="row small" style="align-items:center"><span class="grow">🔑 Unlock PIN: <b>${pins.get(m.email).has_pin ? (pins.get(m.email).locked_until ? 'blocked after wrong tries' : 'set') : 'not set yet'}</b></span>${pins.get(m.email).has_pin ? '<button class="btn sm" id="mPin">Reset PIN</button>' : ''}</div>` : ''}
      <div class="row"><button class="btn primary grow" id="mSave">Save</button>${m && !self ? '<button class="btn danger" id="mDel">Remove</button>' : ''}</div>`);
    $('#mSave', s).onclick = async () => {
      const row = { name: $('#mName', s).value.trim(), see_private: $('#mPriv', s).checked, see_cameras: $('#mCam', s).checked, can_control: $('#mCtl', s).checked };
      if ('can_unlock' in (S.me || {})) row.can_unlock = $('#mUnl', s).checked;
      if ('can_automate' in (S.me || {})) row.can_automate = $('#mAut', s).checked;
      if (!self) row.is_admin = $('#mAdm', s).checked;
      if (m) { const r = await run(sb.from('members').update(row).eq('email', m.email).select().single()); Object.assign(m, r); }
      else {
        row.email = $('#mEmail', s).value.trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(row.email)) return toast('Enter a valid email');
        S.members.push(await run(sb.from('members').insert(row).select().single()));
      }
      closeSheet(); toast('Saved'); viewFamily();
    };
    const rp = $('#mPin', s); if (rp) rp.onclick = async () => {
      if (!confirm(`Clear ${m.name || m.email}'s unlock PIN? They'll set a new one the next time they unlock.`)) return;
      const { error } = await sb.rpc('reset_member_pin', { p_email: m.email });
      if (error) return toast(error.message, 4000);
      pins.set(m.email, { has_pin: false }); closeSheet(); toast('PIN cleared');
    };
    const d = $('#mDel', s); if (d) d.onclick = async () => {
      if (!confirm(`Remove ${m.name || m.email}? They won't be able to open the app.`)) return;
      await run(sb.from('members').delete().eq('email', m.email)); S.members = S.members.filter(x => x !== m); closeSheet(); viewFamily();
    };
  };
  $('#addM').onclick = () => edit(null);
  $$('[data-m]').forEach(el => el.onclick = () => edit(S.members.find(m => m.email === el.dataset.m)));
}

// ---------- SIGN IN ----------
function viewSignIn(mode = 'in', msg = '') {
  clearTimeout(slowTimer);
  $('#tabs').hidden = true; $('#top').hidden = true;
  const titles = { in: 'Sign in', new: 'First time here? Create your password', reset: 'Reset your password' };
  view().innerHTML = `<div class="signin"><img class="logo" src="/icons/icon-192.png" alt=""><h2>McDonald Home</h2>
    <p class="muted" style="margin:0">${titles[mode]}</p>
    ${msg ? `<div class="card small"><div>${msg}</div></div>` : ''}
    <form id="auth" style="display:flex;flex-direction:column;gap:10px">
      <input id="email" type="email" placeholder="Email" autocomplete="email" autocapitalize="none" required value="${esc(sessionStorage.getItem('ho-email') || '')}">
      ${mode !== 'reset' ? `<input id="pw" type="password" placeholder="${mode === 'new' ? 'Choose a password (8+ characters)' : 'Password'}" autocomplete="${mode === 'new' ? 'new-password' : 'current-password'}" required minlength="${mode === 'new' ? 8 : 1}">` : ''}
      ${mode === 'new' ? '<input id="pw2" type="password" placeholder="Type it again" autocomplete="new-password" required>' : ''}
      <button class="btn primary">${mode === 'in' ? 'Sign in' : mode === 'new' ? 'Create my password' : 'Email me a reset link'}</button>
    </form>
    <div style="display:flex;flex-direction:column;gap:6px">
      ${mode !== 'in' ? '<button class="btn" data-mode="in">Back to sign in</button>' : ''}
      ${mode !== 'new' ? '<button class="btn" data-mode="new">First time here? Create your password</button>' : ''}
      ${mode === 'in' ? '<button class="btn" style="border:0" data-mode="reset">Forgot password?</button>' : ''}
    </div></div>`;
  $$('[data-mode]').forEach(b => b.onclick = () => { sessionStorage.setItem('ho-email', $('#email').value.trim()); viewSignIn(b.dataset.mode); });
  $('#auth').onsubmit = async e => {
    e.preventDefault();
    const email = $('#email').value.trim().toLowerCase(); sessionStorage.setItem('ho-email', email);
    const btn = $('#auth button'); const label = btn.textContent; btn.disabled = true; btn.textContent = 'One moment…';
    const done = () => { btn.disabled = false; btn.textContent = label; };
    if (mode === 'in') {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: $('#pw').value });
      done();
      if (error) {
        if (/confirm/i.test(error.message)) return viewSignIn('in', `Almost there — open the confirmation email sent to <b>${esc(email)}</b> and tap its link, then sign in here.`);
        return toast('Email or password is wrong. First time? Tap "Create your password".', 5000);
      }
      return start(data.session);
    }
    if (mode === 'new') {
      if ($('#pw').value !== $('#pw2').value) { done(); return toast("The two passwords don't match"); }
      const { data, error } = await sb.auth.signUp({ email, password: $('#pw').value, options: { emailRedirectTo: base() + '/' } });
      done();
      if (error) return toast(/registered|exists/i.test(error.message) ? 'That email already has a password. Sign in, or use "Forgot password?".' : error.message, 6000);
      if (data.session) return start(data.session);
      return viewSignIn('in', `Check your email (<b>${esc(email)}</b>) and tap the confirmation link. Then come back here and sign in with your new password. Look in spam if it's not there in a minute.`);
    }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: base() + '/' });
    done();
    if (error) return toast(error.message, 5000);
    viewSignIn('in', `If <b>${esc(email)}</b> has an account, a reset link is on its way. Tap it to choose a new password.`);
  };
}
function viewNewPassword() {
  S.recovering = true;
  $('#tabs').hidden = true; $('#top').hidden = true;
  view().innerHTML = `<div class="signin"><img class="logo" src="/icons/icon-192.png" alt=""><h2>Choose a new password</h2>
    <form id="np" style="display:flex;flex-direction:column;gap:10px"><input id="pw" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" minlength="8" required>
    <input id="pw2" type="password" placeholder="Type it again" autocomplete="new-password" required><button class="btn primary">Save password</button></form></div>`;
  $('#np').onsubmit = async e => {
    e.preventDefault();
    if ($('#pw').value !== $('#pw2').value) return toast("The two passwords don't match");
    const { error } = await sb.auth.updateUser({ password: $('#pw').value });
    if (error) return toast(error.message, 5000);
    S.recovering = false; toast('Password saved');
    const { data: { session } } = await sb.auth.getSession(); history.replaceState(null, '', '/'); start(session);
  };
}

// ---------- boot ----------
let slowTimer;
async function start(session) {
  if (S.recovering || !session || S.startedFor === session.user.email) return;
  S.startedFor = session.user.email;
  S.email = session.user.email.toLowerCase();
  $('#top').hidden = false;
  try { await loadAll(); } catch (e) { clearTimeout(slowTimer); S.startedFor = ''; if (S.offline) return; if (shopSnap()?.email === S.email) return startOffline(); view().innerHTML = `<div class="card">Couldn't load your data: ${esc(e.message)}<button class="btn" onclick="location.reload()">Try again</button></div>`; return; }
  clearTimeout(slowTimer);
  if (!S.me) {
    const { data: claimed } = await sb.rpc('claim_first_admin');
    if (claimed) { await loadAll(); toast('Welcome! You are the admin.'); return render(); }
  }
  if (!S.me) {
    header('McDonald Home'); $('#tabs').hidden = true;
    view().innerHTML = `<div class="card center"><h2 style="justify-content:center">Not on the family list</h2><p class="muted" style="margin:0">${esc(S.email)} hasn't been added yet. Ask whoever runs the app to add you under More → Family members.</p><button class="btn" id="out">Sign out</button></div>`;
    $('#out').onclick = async () => { clearShopPhone(); await sb.auth.signOut(); location.href = '/'; };
    return;
  }
  render();
  handleRingLink();
}
async function boot() {
  if (!configured) {
    $('#top').hidden = true;
    view().innerHTML = '<div class="card"><h2>Almost ready</h2><p>Open <code>js/config.js</code> and paste in your Supabase Project URL and publishable (anon) key.</p></div>';
    return;
  }
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'PASSWORD_RECOVERY') return viewNewPassword();
    if (ev === 'SIGNED_OUT') { clearShopPhone(); S.me = null; S.startedFor = ''; viewSignIn(); }
    else if (ev === 'SIGNED_IN' && session && !S.me && !S.recovering) setTimeout(() => start(session), 0);
  });
  if (recoveryLink) return viewNewPassword();
  const saved = shopSnap();
  if (saved && !navigator.onLine) return startOffline();
  // weak signal at the store: after a few seconds offer the list saved on this phone
  if (saved) slowTimer = setTimeout(() => {
    if (S.me) return;
    view().innerHTML = '<div class="card center"><h2 style="justify-content:center">Slow connection…</h2><p class="muted" style="margin:0">Still trying. You can use the shopping list saved on this phone.</p><button class="btn primary" id="useSaved">Open saved shopping list</button></div>';
    $('#useSaved').onclick = startOffline;
  }, 6000);
  const { data: { session }, error } = await sb.auth.getSession();
  if (session) start(session); else if (S.offline) return; else if (error && saved && /fetch|network|retry/i.test(`${error.name} ${error.message}`)) startOffline(); else viewSignIn();
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.me || S.offline || Date.now() - S.loadedAt < 30000) return;
  if (document.activeElement?.matches('input,textarea,select') || $('#sheet') || $('#viewer') || location.pathname === '/scan' || location.pathname.startsWith('/tour')) return;
  try { await loadAll(); render(); } catch {}
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
