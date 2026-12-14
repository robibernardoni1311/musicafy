// ui.js — icone, utilità e componenti (fogli, finestre, avvisi)

const ICONS = {
  home: ['M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z', 1],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35'],
  library: ['M4 3h2.5v18H4zM9.5 3H12v18H9.5zM14.6 3.9l2.3-.9 5.6 16.8-2.3.9z', 1],
  play: ['M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z', 1],
  pause: ['M6 4h4.2v16H6zM13.8 4H18v16h-4.2z', 1],
  next: ['M5 5.2v13.6a.8.8 0 0 0 1.2.7L16 12.7a.8.8 0 0 0 0-1.4L6.2 4.5A.8.8 0 0 0 5 5.2zM17.5 4H20v16h-2.5z', 1],
  prev: ['M19 5.2v13.6a.8.8 0 0 1-1.2.7L8 12.7a.8.8 0 0 1 0-1.4l9.8-6.8a.8.8 0 0 1 1.2.7zM4 4h2.5v16H4z', 1],
  shuffle: ['M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5'],
  repeat: ['M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3'],
  heart: ['M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z'],
  heartFill: ['M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z', 1],
  more: ['M5 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zm7 0a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zm7 0a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 1],
  back: ['M15 18l-6-6 6-6'],
  down: ['M6 9l6 6 6-6'],
  plus: ['M12 5v14M5 12h14'],
  minus: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 12h8'],
  import: ['M12 3v12M7 10l5 5 5-5M5 21h14'],
  settings: ['M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'],
  queue: ['M3 6h13M3 12h13M3 18h9M18 14v7M15 18l3 3 3-3'],
  moon: ['M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z'],
  x: ['M18 6 6 18M6 6l12 12'],
  drag: ['M4 8h16M4 12h16M4 16h16'],
  share: ['M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13'],
  trash: ['M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4h6v2'],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  disc: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  playNext: ['M3 6h13M3 12h9M3 18h9M15 13v8l6-4z'],
  addQueue: ['M3 6h13M3 12h13M3 18h7M17 15v6M14 18h6'],
  listPlus: ['M3 6h13M3 12h9M3 18h7M18 12v8M14 16h8'],
  note: ['M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  edit: ['M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  check: ['M20 6 9 17l-5-5'],
  upload: ['M12 21V9M7 14l5-5 5 5M5 3h14'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2'],
  trend: ['M23 6l-9.5 9.5-5-5L1 18M17 6h6v6'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01'],
};

export function ic(name, cls = '') {
  const [d, fill] = ICONS[name] || ICONS.note;
  const attrs = fill
    ? 'fill="currentColor"'
    : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" ${attrs} aria-hidden="true"><path d="${d}"/></svg>`;
}

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

export function fmtTotal(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (h) return `${h} h ${m} min`;
  return `${Math.max(m, s > 0 ? 1 : 0)} min`;
}

export function norm(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export function hashStr(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function hue(s) {
  let h = 0;
  for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

/* ---------- Avvisi (toast) ---------- */
let toastTimer = null;
export function toast(msg, opts = {}) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.innerHTML = `<span>${esc(msg)}</span>${opts.action ? `<button>${esc(opts.action)}</button>` : ''}`;
  if (opts.action) el.querySelector('button').onclick = () => { el.classList.remove('show'); opts.onAction?.(); };
  el.classList.toggle('top', !!document.querySelector('.modal.show, #player.open'));
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), opts.ms || (opts.action ? 7000 : 2600));
}

/* ---------- Finestre ---------- */
export function modal(html, { cls = '', onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = `modal ${cls}`;
  wrap.innerHTML = `<div class="modal-bg"></div><div class="modal-box">${html}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('show'));
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    wrap.classList.remove('show');
    setTimeout(() => wrap.remove(), 250);
    onClose?.();
  };
  wrap.querySelector('.modal-bg').addEventListener('click', close);
  return { el: wrap, box: wrap.querySelector('.modal-box'), close };
}

/** Foglio dal basso con elenco di azioni. items: [{icon,label,danger,fn}] */
export function sheet({ title = '', subtitle = '', head = '', items = [] }) {
  const html = `
    <div class="sheet-grip"></div>
    ${head || (title ? `<div class="sheet-head"><div class="sheet-t">${esc(title)}</div>${subtitle ? `<div class="sheet-s">${esc(subtitle)}</div>` : ''}</div>` : '')}
    <div class="sheet-items">
      ${items.map((it, i) => `<button class="sheet-item ${it.danger ? 'danger' : ''} ${it.active ? 'active' : ''}" data-i="${i}">${it.icon ? ic(it.icon) : ''}<span>${esc(it.label)}</span>${it.right ? `<small>${esc(it.right)}</small>` : ''}</button>`).join('')}
    </div>`;
  const m = modal(html, { cls: 'sheet' });
  m.box.addEventListener('click', e => {
    const b = e.target.closest('.sheet-item'); if (!b) return;
    const it = items[+b.dataset.i];
    m.close();
    it.fn?.();
  });
  return m;
}

export function askText(title, value = '', okLabel = 'Salva', placeholder = '') {
  return new Promise(resolve => {
    let done = false;
    const m = modal(`
      <div class="dlg">
        <div class="dlg-t">${esc(title)}</div>
        <input class="dlg-in" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="100" autocomplete="off">
        <div class="dlg-btns"><button class="btn ghost" data-r="0">Annulla</button><button class="btn primary" data-r="1">${esc(okLabel)}</button></div>
      </div>`, { cls: 'center', onClose: () => { if (!done) resolve(null); } });
    const inp = m.box.querySelector('input');
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
    const finish = ok => {
      done = true;
      const v = inp.value.trim();
      m.close();
      resolve(ok && v ? v : null);
    };
    m.box.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) finish(b.dataset.r === '1'); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); });
  });
}

export function confirmBox(title, text = '', okLabel = 'OK', danger = false) {
  return new Promise(resolve => {
    let done = false;
    const m = modal(`
      <div class="dlg">
        <div class="dlg-t">${esc(title)}</div>
        ${text ? `<div class="dlg-x">${esc(text)}</div>` : ''}
        <div class="dlg-btns"><button class="btn ghost" data-r="0">Annulla</button><button class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(okLabel)}</button></div>
      </div>`, { cls: 'center', onClose: () => { if (!done) resolve(false); } });
    m.box.addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      done = true; m.close(); resolve(b.dataset.r === '1');
    });
  });
}

/** Elenco lungo caricato a blocchi mentre si scorre. */
export function chunked(container, items, renderItem, size = 80) {
  let i = 0;
  const sentinel = document.createElement('div');
  sentinel.className = 'sentinel';
  container.appendChild(sentinel);
  const root = container.closest('.scroller');
  const more = () => {
    const end = Math.min(items.length, i + size);
    let html = '';
    for (; i < end; i++) html += renderItem(items[i], i);
    sentinel.insertAdjacentHTML('beforebegin', html);
    if (i >= items.length) { io.disconnect(); sentinel.remove(); return false; }
    return true;
  };
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting) && more()) { io.unobserve(sentinel); io.observe(sentinel); }
  }, { root, rootMargin: '1200px 0px' });
  if (more()) io.observe(sentinel);
}

/** Riordino trascinando la maniglia (.handle) delle righe (.row). */
export function makeSortable(container, onMove) {
  container.addEventListener('pointerdown', e => {
    const h = e.target.closest('.handle'); if (!h) return;
    const row = h.closest('.row'); if (!row) return;
    e.preventDefault();
    const rows = [...container.querySelectorAll('.row')];
    const from = rows.indexOf(row);
    const rh = row.getBoundingClientRect().height;
    const startY = e.clientY;
    let to = from;
    row.classList.add('dragging');
    try { h.setPointerCapture(e.pointerId); } catch {}
    const move = ev => {
      const dy = ev.clientY - startY;
      row.style.transform = `translateY(${dy}px)`;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / rh)));
      rows.forEach((r, i) => {
        if (r === row) return;
        let s = 0;
        if (from < to && i > from && i <= to) s = -rh;
        if (from > to && i < from && i >= to) s = rh;
        r.style.transform = s ? `translateY(${s}px)` : '';
      });
    };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      rows.forEach(r => (r.style.transform = ''));
      row.classList.remove('dragging');
      if (to !== from) onMove(from, to);
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
}
