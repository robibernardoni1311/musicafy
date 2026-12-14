// app.js — interfaccia: Home, Cerca, Libreria, pagine artista/album/playlist, player

import * as db from './db.js';
import {
  lib, loadLibrary, buildIndex, coverURL, toggleLike, createPlaylist, savePlaylist, deletePlaylist,
  addToPlaylist, deleteTrack, sortTracks, SPECIALS, specialIds, playlistCovers, totalDuration, avgColor,
  sortedPlaylists,
} from './lib.js';
import { Player } from './player.js';
import { log, getLog, clearLog } from './log.js';
import { importFiles, importCSVFiles, exportBackup, restoreBackup, saveOrShare } from './importer.js';
import { ic, $, $$, esc, fmtTime, fmtTotal, norm, hue, plural, toast, modal, sheet, askText, confirmBox, chunked, makeSortable } from './ui.js';

const APP_VERSION = '1.1.0';

// Bug di iOS: nelle app aggiunte alla Home con la barra di stato trasparente, gli elementi
// "in basso" si fermano più in alto del fondo dello schermo, lasciando una fascia vuota.
// Misuro la fascia: la pagina la colora di nero (come la barra) e la barra si accorcia di conseguenza.
function fixBottomGap() {
  let gap = 0;
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (standalone && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    const portrait = innerHeight >= innerWidth;
    const full = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    gap = full - innerHeight;
    // Correggo solo il caso del bug: la pagina sta sotto la barra di stato (margine superiore > 0)
    // e manca esattamente quell'altezza in fondo. Altrimenti (es. tastiera aperta) non tocco nulla.
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;height:0;padding-top:env(safe-area-inset-top);visibility:hidden';
    document.body.appendChild(probe);
    const top = probe.offsetHeight;
    probe.remove();
    if (!(top > 0 && gap >= 20 && gap <= 80)) gap = 0;
  }
  document.documentElement.style.setProperty('--gap', gap + 'px');
}
fixBottomGap();
addEventListener('resize', fixBottomGap);
addEventListener('orientationchange', () => setTimeout(fixBottomGap, 300));
const main = $('#main');
const player = new Player();

const state = {
  tab: 'home',
  stacks: { home: [{ v: 'home' }], search: [{ v: 'search' }], library: [{ v: 'library' }] },
  q: '',
  libTab: localStorage.getItem('libTab') || 'playlists',
  libSort: localStorage.getItem('libSort') || 'az',
  editPl: null,
};

/* =============================== contesti delle liste =============================== */
// Ogni elenco di brani mostrato registra la propria lista di id, così il tocco su un brano
// fa partire proprio quella lista (album, playlist, risultati...).
const ctxs = new Map();
let ctxSeq = 0;
function regCtx(ids, label, key, extra = {}) {
  const id = 'x' + (++ctxSeq);
  ctxs.set(id, { ids, label, key, ...extra });
  if (ctxs.size > 300) ctxs.delete(ctxs.keys().next().value);
  return id;
}
let pendingLists = [];

/* =============================== pezzi di interfaccia =============================== */

function cover(coverId, name, cls = 'thumb') {
  const u = coverURL(coverId);
  if (u) return `<img class="${cls}" src="${u}" alt="" loading="lazy" decoding="async">`;
  const ch = (String(name || '?').trim()[0] || '?').toUpperCase();
  return `<div class="${cls} ph" style="--h:${hue(name)}"><span>${esc(ch)}</span></div>`;
}

function plCover(p, cls = 'thumb') {
  if (SPECIALS[p.id]) return `<div class="${cls} spc ${SPECIALS[p.id].cls}">${ic(SPECIALS[p.id].icon)}</div>`;
  const cs = playlistCovers(p.trackIds);
  if (cs.length >= 4) return `<div class="${cls} mosaic">${cs.map(c => `<img src="${coverURL(c)}" alt="">`).join('')}</div>`;
  if (cs.length) return `<img class="${cls}" src="${coverURL(cs[0])}" alt="">`;
  return `<div class="${cls} ph" style="--h:${hue(p.name)}">${ic('note')}</div>`;
}

function rowHTML(id, i, ctx, o) {
  const t = lib.tracks.get(id); if (!t) return '';
  const lead = o.num ? `<span class="num">${t.track || i + 1}</span>` : cover(t.coverId, t.album || t.title);
  const sub = o.num ? esc(t.artist || 'Artista sconosciuto') : `${esc(t.artist || 'Artista sconosciuto')}${o.noAlbum || !t.album ? '' : ' · ' + esc(t.album)}`;
  const tail = o.edit
    ? `<button class="ib rm" data-act="pl-remove" data-i="${i}" aria-label="Rimuovi">${ic('minus')}</button><span class="handle">${ic('drag')}</span>`
    : `<button class="ib more" data-act="track-menu" data-id="${esc(id)}" data-ctx="${ctx}" data-i="${i}" aria-label="Opzioni">${ic('more')}</button>`;
  return `<div class="row" ${o.edit ? '' : 'data-act="play-track"'} data-id="${esc(id)}" data-ctx="${ctx}" data-i="${i}">
    ${lead}<div class="meta"><div class="t">${esc(t.title)}</div><div class="s">${t.liked ? `<span class="lk">${ic('heartFill')}</span>` : ''}${sub}</div></div>${tail}</div>`;
}

/** Elenco di brani (caricato a blocchi). */
function trackList(ids, label, key, o = {}) {
  const ctx = regCtx(ids, label, key, { plId: o.plId });
  pendingLists.push({ ctx, ids, o });
  return `<div class="tl" data-tl="${ctx}"></div>`;
}
function flushLists() {
  const lists = pendingLists; pendingLists = [];
  for (const L of lists) {
    const el = main.querySelector(`[data-tl="${L.ctx}"]`); if (!el) continue;
    if (L.o.edit) { el.innerHTML = L.ids.map((id, i) => rowHTML(id, i, L.ctx, L.o)).join(''); makeSortable(el, (f, t) => movePlaylistTrack(L.o.plId, f, t)); }
    else chunked(el, L.ids, (id, i) => rowHTML(id, i, L.ctx, L.o));
  }
}

function playButtons(ids, label, key) {
  const ctx = regCtx(ids, label, key);
  const on = player.ctxKey === key && player.playing;
  return `<button class="ib big" data-act="shuffle-ctx" data-ctx="${ctx}" aria-label="Riproduzione casuale">${ic('shuffle')}</button>
          <button class="play-btn" data-act="play-ctx" data-ctx="${ctx}" data-key="${esc(key)}" aria-label="Riproduci">${ic(on ? 'pause' : 'play')}</button>`;
}

function albumCard(al) {
  return `<div class="card" data-act="open-album" data-key="${esc(al.key)}">${cover(al.coverId, al.name, 'card-img')}<div class="card-t">${esc(al.name)}</div><div class="card-s">${esc(al.year ? al.year + ' · ' : '')}${esc(al.artist)}</div></div>`;
}
function artistCard(ar) {
  return `<div class="card round" data-act="open-artist" data-key="${esc(ar.key)}">${cover(artistCover(ar), ar.name, 'card-img')}<div class="card-t">${esc(ar.name)}</div><div class="card-s">Artista</div></div>`;
}
function plCard(p) {
  return `<div class="card" data-act="open-pl" data-id="${esc(p.id)}">${plCover(p, 'card-img')}<div class="card-t">${esc(p.name)}</div><div class="card-s">Playlist</div></div>`;
}
function artistCover(ar) {
  for (const k of ar.albumKeys) { const c = lib.albums.get(k)?.coverId; if (c) return c; }
  return null;
}
const section = (title, inner) => inner ? `<section class="sec"><h2>${esc(title)}</h2>${inner}</section>` : '';
const hs = items => items.length ? `<div class="hs">${items.join('')}</div>` : '';
const bar = (title, right = '') => `<header class="bar"><button class="ib" data-act="back" aria-label="Indietro">${ic('back')}</button><div class="bar-t">${esc(title)}</div><div class="bar-r">${right}</div></header>`;

function plObj(id) {
  if (SPECIALS[id]) return { id, name: SPECIALS[id].name, trackIds: specialIds(id), special: true };
  return lib.playlists.get(id) || null;
}

/* =============================== viste =============================== */

const VIEWS = {
  home() {
    if (!lib.tracks.size) {
      return `<header class="top"><h1>Musica</h1><div class="actions"><button class="ib" data-act="open-settings" aria-label="Impostazioni">${ic('settings')}</button></div></header>
        <div class="empty">
          <div class="empty-ic">${ic('note')}</div>
          <h2>La tua musica, sempre con te</h2>
          <p>Importa i tuoi MP3 dall'app File. Restano salvati qui dentro e funzionano anche offline.</p>
          <button class="btn primary big" data-act="import">${ic('import')} Importa musica</button>
          <p class="hint">Suggerimento: nell'app File apri la cartella con la musica, tocca <b>Seleziona</b> e poi <b>Seleziona tutto</b>.</p>
        </div>`;
    }
    const h = new Date().getHours();
    const greet = h < 5 ? 'Buonanotte' : h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera';
    const tiles = [plObj('liked'), plObj('recent')];
    if (specialIds('top').length) tiles.push(plObj('top'));
    for (const p of sortedPlaylists()) { if (tiles.length >= 6) break; tiles.push(p); }
    const recentAlbums = [];
    for (const id of lib.recent) {
      const k = lib.tracks.get(id)?._alk;
      if (k && !recentAlbums.includes(k)) recentAlbums.push(k);
      if (recentAlbums.length >= 12) break;
    }
    const artists = [...lib.artists.values()].sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, 'it')).slice(0, 12);
    const newAlbums = [...lib.albums.values()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
    const allIds = [...lib.tracks.keys()];
    const allCtx = regCtx(allIds, 'Tutti i brani', 'all');
    return `<header class="top"><h1>${greet}</h1><div class="actions"><button class="ib" data-act="open-settings" aria-label="Impostazioni">${ic('settings')}</button></div></header>
      <div class="tiles">${tiles.map(p => `<div class="tile" data-act="open-pl" data-id="${esc(p.id)}">${plCover(p, 'tile-img')}<span>${esc(p.name)}</span></div>`).join('')}</div>
      <button class="pill" data-act="shuffle-ctx" data-ctx="${allCtx}">${ic('shuffle')} Riproduzione casuale di tutto <small>${plural(allIds.length, 'brano', 'brani')}</small></button>
      ${section('Ascoltati di recente', hs(recentAlbums.map(k => lib.albums.get(k)).filter(Boolean).map(albumCard)))}
      ${section('I tuoi artisti', hs(artists.map(artistCard)))}
      ${section('Aggiunti di recente', hs(newAlbums.map(albumCard)))}
      ${lib.playlists.size ? section('Le tue playlist', hs(sortedPlaylists().map(plCard))) : ''}`;
  },

  search() {
    return `<header class="top"><h1>Cerca</h1></header>
      <div class="searchbox">${ic('search')}<input id="q" type="search" enterkeyhint="search" placeholder="Brani, artisti o album" value="${esc(state.q)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <button class="ib clear ${state.q ? '' : 'hide'}" data-act="clear-q" aria-label="Cancella">${ic('x')}</button></div>
      <div id="results">${searchResults()}</div>`;
  },

  library() {
    const tabs = [['playlists', 'Playlist'], ['artists', 'Artisti'], ['albums', 'Album'], ['tracks', 'Brani']];
    let body = '';
    if (state.libTab === 'playlists') {
      const list = [plObj('liked'), plObj('recent'), plObj('top'), ...sortedPlaylists()];
      body = `<div class="list">
        ${list.map(p => `<div class="lrow" data-act="open-pl" data-id="${esc(p.id)}">${plCover(p)}<div class="meta"><div class="t">${esc(p.name)}</div><div class="s">Playlist · ${plural(p.trackIds.length, 'brano', 'brani')}</div></div></div>`).join('')}
        <div class="lrow" data-act="new-pl"><div class="thumb ph add">${ic('plus')}</div><div class="meta"><div class="t">Crea playlist</div></div></div>
        <div class="lrow" data-act="csv-import"><div class="thumb ph add">${ic('file')}</div><div class="meta"><div class="t">Importa playlist da Spotify</div><div class="s">File CSV (es. da Exportify)</div></div></div>
      </div>`;
    } else if (state.libTab === 'artists') {
      const ars = [...lib.artists.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));
      body = `<div class="list">${ars.map(ar => `<div class="lrow" data-act="open-artist" data-key="${esc(ar.key)}">${cover(artistCover(ar), ar.name, 'thumb round')}<div class="meta"><div class="t">${esc(ar.name)}</div><div class="s">Artista · ${plural(ar.trackIds.length, 'brano', 'brani')}</div></div></div>`).join('')}</div>`;
    } else if (state.libTab === 'albums') {
      const als = [...lib.albums.values()].sort((a, b) => a.artist.localeCompare(b.artist, 'it') || (a.year || '').localeCompare(b.year || '') || a.name.localeCompare(b.name, 'it'));
      body = `<div class="grid">${als.map(albumCard).join('')}</div>`;
    } else {
      const ids = sortTracks([...lib.tracks.keys()], state.libSort);
      const sorts = [['az', 'Titolo'], ['artist', 'Artista'], ['recent', 'Aggiunti di recente'], ['plays', 'Più ascoltati']];
      body = `<div class="tools"><select id="libSort" aria-label="Ordina">${sorts.map(([k, l]) => `<option value="${k}" ${k === state.libSort ? 'selected' : ''}>Ordina: ${l}</option>`).join('')}</select>
        <div class="sp"></div>${playButtons(ids, 'Tutti i brani', 'all-' + state.libSort)}</div>
        ${trackList(ids, 'Tutti i brani', 'all-' + state.libSort)}`;
    }
    const empty = !lib.tracks.size ? `<div class="empty small"><p>La libreria è vuota.</p><button class="btn primary" data-act="import">${ic('import')} Importa musica</button></div>` : '';
    return `<header class="top"><h1>La tua libreria</h1><div class="actions">
        <button class="ib" data-act="import" aria-label="Importa musica">${ic('import')}</button>
        <button class="ib" data-act="new-pl" aria-label="Nuova playlist">${ic('plus')}</button>
        <button class="ib" data-act="open-settings" aria-label="Impostazioni">${ic('settings')}</button></div></header>
      <div class="chips">${tabs.map(([k, l]) => `<button class="chip ${state.libTab === k ? 'on' : ''}" data-act="lib-tab" data-t="${k}">${l}</button>`).join('')}</div>
      ${empty || body}`;
  },

  artist(st) {
    const ar = lib.artists.get(st.key);
    if (!ar) return bar('') + `<div class="empty small"><p>Artista non trovato.</p></div>`;
    const top = ar.trackIds.slice().sort((a, b) => (lib.tracks.get(b).plays || 0) - (lib.tracks.get(a).plays || 0)).slice(0, 5);
    const albums = [...ar.albumKeys].map(k => lib.albums.get(k)).filter(Boolean).sort((a, b) => (b.year || '').localeCompare(a.year || '') || a.name.localeCompare(b.name, 'it'));
    const key = 'artist:' + ar.key;
    return `<div class="hero" style="--h:${hue(ar.name)}">${cover(artistCover(ar), ar.name, 'hero-img')}<div class="hero-fade"></div>
        <header class="bar float"><button class="ib" data-act="back" aria-label="Indietro">${ic('back')}</button></header>
        <h1 class="hero-t">${esc(ar.name)}</h1></div>
      <div class="actrow"><div class="muted">${plural(ar.trackIds.length, 'brano', 'brani')} · ${plural(albums.length, 'album', 'album')}</div><div class="sp"></div>${playButtons(ar.trackIds, ar.name, key)}</div>
      ${section('Popolari', trackList(top, ar.name, key + ':top', { noAlbum: false }))}
      ${section('Album', `<div class="grid">${albums.map(albumCard).join('')}</div>`)}
      ${section('Tutti i brani', trackList(ar.trackIds, ar.name, key))}`;
  },

  album(st) {
    const al = lib.albums.get(st.key);
    if (!al) return bar('') + `<div class="empty small"><p>Album non trovato.</p></div>`;
    const key = 'album:' + al.key;
    const dur = totalDuration(al.trackIds);
    return `${bar('', `<button class="ib" data-act="album-menu" data-key="${esc(al.key)}" aria-label="Opzioni">${ic('more')}</button>`)}
      <div class="head" style="--h:${hue(al.name)}">
        ${cover(al.coverId, al.name, 'head-img')}
        <h1>${esc(al.name)}</h1>
        <div class="head-a">${al.artistKey ? `<a data-act="open-artist" data-key="${esc(al.artistKey)}">${esc(al.artist)}</a>` : esc(al.artist)}</div>
        <div class="muted">Album${al.year ? ' · ' + esc(al.year) : ''} · ${plural(al.trackIds.length, 'brano', 'brani')}${dur ? ', ' + fmtTotal(dur) : ''}</div>
      </div>
      <div class="actrow"><div class="sp"></div>${playButtons(al.trackIds, al.name, key)}</div>
      ${trackList(al.trackIds, al.name, key, { num: true })}`;
  },

  playlist(st) {
    const p = plObj(st.id);
    if (!p) return bar('') + `<div class="empty small"><p>Playlist non trovata.</p></div>`;
    const key = 'pl:' + p.id;
    const edit = state.editPl === p.id;
    const dur = totalDuration(p.trackIds);
    const right = p.special ? '' : edit
      ? `<button class="btn small primary" data-act="pl-edit-done">Fine</button>`
      : `<button class="ib" data-act="pl-menu" data-id="${esc(p.id)}" aria-label="Opzioni">${ic('more')}</button>`;
    return `${bar('', right)}
      <div class="head">
        ${plCover(p, 'head-img')}
        <h1>${esc(p.name)}</h1>
        <div class="muted">${plural(p.trackIds.length, 'brano', 'brani')}${dur ? ' · ' + fmtTotal(dur) : ''}</div>
      </div>
      ${p.trackIds.length ? `<div class="actrow">${!p.special && !edit ? `<button class="ib big" data-act="pl-add" data-id="${esc(p.id)}" aria-label="Aggiungi brani">${ic('plus')}</button>` : ''}<div class="sp"></div>${edit ? '' : playButtons(p.trackIds, p.name, key)}</div>
         ${trackList(p.trackIds, p.name, key, { plId: p.special ? null : p.id, edit })}`
        : `<div class="empty small"><p>${p.special ? 'Ancora niente qui.' : 'Questa playlist è vuota.'}</p>${p.special ? '' : `<button class="btn primary" data-act="pl-add" data-id="${esc(p.id)}">${ic('plus')} Aggiungi brani</button>`}</div>`}`;
  },

  genre(st) {
    const ids = lib.genres.get(st.g) || [];
    const key = 'genre:' + st.g;
    return `${bar(st.g)}<div class="head"><div class="head-img ph genre" style="--h:${hue(st.g)}"><span>${esc(st.g)}</span></div><div class="muted">${plural(ids.length, 'brano', 'brani')}</div></div>
      <div class="actrow"><div class="sp"></div>${playButtons(ids, st.g, key)}</div>${trackList(ids, st.g, key)}`;
  },

  settings() {
    setTimeout(fillStorage, 0);
    return `${bar('Impostazioni')}
      <div class="set">
        <h3>Libreria</h3>
        <div class="set-box">
          <div class="set-row"><span>Brani</span><b>${lib.tracks.size}</b></div>
          <div class="set-row"><span>Artisti</span><b>${lib.artists.size}</b></div>
          <div class="set-row"><span>Album</span><b>${lib.albums.size}</b></div>
          <div class="set-row"><span>Playlist</span><b>${lib.playlists.size}</b></div>
          <div class="set-row"><span>Spazio usato</span><b id="stUsed">…</b></div>
          <div class="set-row"><span>Memoria protetta</span><b id="stPersist">…</b></div>
        </div>
        <h3>Musica</h3>
        <div class="set-box">
          <button class="set-btn" data-act="import">${ic('import')}<span>Importa musica</span></button>
          <button class="set-btn" data-act="csv-import">${ic('file')}<span>Importa playlist da Spotify (CSV)</span></button>
        </div>
        <h3>Backup</h3>
        <div class="set-box">
          <button class="set-btn" data-act="backup-export">${ic('upload')}<span>Esporta backup<small>Playlist, preferiti e ascolti (non i file audio)</small></span></button>
          <button class="set-btn" data-act="backup-restore">${ic('import')}<span>Ripristina backup</span></button>
        </div>
        <h3>Diagnostica</h3>
        <div class="set-box">
          <button class="set-btn" data-act="show-log">${ic('info')}<span>Registro di riproduzione<small>Se qualcosa non va in background: copialo e incollalo nella chat</small></span></button>
        </div>
        <h3>Zona pericolosa</h3>
        <div class="set-box">
          <button class="set-btn danger" data-act="wipe">${ic('trash')}<span>Elimina tutta la libreria</span></button>
        </div>
        <p class="set-note">Musica ${APP_VERSION}. I brani sono salvati solo su questo telefono, dentro l'app. Se elimini l'icona dalla schermata Home o cancelli i dati dei siti web di Safari, la libreria viene cancellata: tieni una copia dei tuoi MP3 altrove ed esporta ogni tanto il backup.</p>
      </div>`;
  },
};

async function fillStorage() {
  const u = $('#stUsed'), p = $('#stPersist'); if (!u) return;
  try {
    const e = await navigator.storage.estimate();
    const gb = x => x > 1e9 ? (x / 1e9).toFixed(2) + ' GB' : Math.round(x / 1e6) + ' MB';
    u.textContent = `${gb(e.usage || 0)} di ${gb(e.quota || 0)}`;
  } catch { u.textContent = 'n/d'; }
  try { p.textContent = (await navigator.storage.persisted()) ? 'Sì' : 'No'; } catch { p.textContent = 'n/d'; }
}

/* =============================== ricerca =============================== */

function searchResults() {
  const q = norm(state.q);
  if (!q) {
    const genres = [...lib.genres.entries()].sort((a, b) => b[1].length - a[1].length);
    if (!genres.length) return lib.tracks.size ? '<p class="muted pad">Cerca tra i tuoi brani, artisti e album.</p>' : '';
    return `<h2 class="pad2">Sfoglia per genere</h2><div class="genres">${genres.map(([g, ids]) => `<div class="genre-tile" style="--h:${hue(g)}" data-act="open-genre" data-g="${esc(g)}"><b>${esc(g)}</b><small>${ids.length}</small></div>`).join('')}</div>`;
  }
  const toks = q.split(/\s+/);
  const tracks = [];
  for (const t of lib.tracks.values()) if (toks.every(k => t._h.includes(k))) tracks.push(t);
  const score = t => (norm(t.title).startsWith(q) ? 0 : norm(t.title).includes(q) ? 1 : 2);
  tracks.sort((a, b) => score(a) - score(b) || (b.plays || 0) - (a.plays || 0) || a.title.localeCompare(b.title, 'it'));
  const ars = [...lib.artists.values()].filter(a => toks.every(k => norm(a.name).includes(k))).slice(0, 12);
  const als = [...lib.albums.values()].filter(a => toks.every(k => norm(a.name + ' ' + a.artist).includes(k))).slice(0, 12);
  const pls = sortedPlaylists().filter(p => toks.every(k => norm(p.name).includes(k)));
  if (!tracks.length && !ars.length && !als.length && !pls.length) return `<p class="muted pad">Nessun risultato per “${esc(state.q)}”.</p>`;
  const ids = tracks.slice(0, 100).map(t => t.id);
  return `${ars.length ? section('Artisti', hs(ars.map(artistCard))) : ''}
    ${als.length ? section('Album', hs(als.map(albumCard))) : ''}
    ${pls.length ? section('Playlist', hs(pls.map(plCard))) : ''}
    ${ids.length ? section('Brani', trackList(ids, 'Ricerca', 'search:' + q)) : ''}`;
}

/* =============================== navigazione =============================== */

const topOf = () => { const s = state.stacks[state.tab]; return s[s.length - 1]; };

function render(keepScroll = false) {
  const st = topOf();
  const y = keepScroll ? main.scrollTop : st.scroll || 0;
  pendingLists = [];
  main.innerHTML = VIEWS[st.v](st);
  flushLists();
  main.scrollTop = y;
  $$('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
  if (st.v === 'search') bindSearch();
  const ls = $('#libSort');
  if (ls) ls.onchange = () => { state.libSort = ls.value; localStorage.setItem('libSort', ls.value); render(); };
  markPlaying();
}
function push(v, params = {}) {
  const s = state.stacks[state.tab];
  s[s.length - 1].scroll = main.scrollTop;
  s.push({ v, ...params });
  state.editPl = null;
  render();
}
function back() {
  const s = state.stacks[state.tab];
  if (s.length > 1) { s.pop(); state.editPl = null; render(); }
}

function bindSearch() {
  const inp = $('#q'); if (!inp) return;
  let tm;
  inp.addEventListener('input', () => {
    clearTimeout(tm);
    tm = setTimeout(() => {
      state.q = inp.value;
      $('.searchbox .clear')?.classList.toggle('hide', !inp.value);
      pendingLists = [];
      $('#results').innerHTML = searchResults();
      flushLists();
      markPlaying();
    }, 150);
  });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
}

/* =============================== azioni =============================== */

const ACT = {
  tab(el) {
    const t = el.dataset.tab;
    if (t === state.tab) {
      const s = state.stacks[t];
      if (s.length > 1) s.length = 1; s[0].scroll = 0;
      if (t === 'search') { render(); setTimeout(() => $('#q')?.focus(), 50); return; }
    } else {
      topOf().scroll = main.scrollTop;
      state.tab = t;
    }
    state.editPl = null;
    render();
  },
  back,
  'open-artist': el => push('artist', { key: el.dataset.key }),
  'open-album': el => push('album', { key: el.dataset.key }),
  'open-pl': el => push('playlist', { id: el.dataset.id }),
  'open-genre': el => push('genre', { g: el.dataset.g }),
  'open-settings': () => push('settings'),
  'lib-tab': el => { state.libTab = el.dataset.t; localStorage.setItem('libTab', state.libTab); topOf().scroll = 0; render(); },
  'clear-q': () => { state.q = ''; render(); setTimeout(() => $('#q')?.focus(), 30); },

  'play-track'(el) {
    const c = ctxs.get(el.dataset.ctx); if (!c) return;
    player.playList(c.ids, +el.dataset.i, { label: c.label, key: c.key });
  },
  'play-ctx'(el) {
    const c = ctxs.get(el.dataset.ctx); if (!c) return;
    if (player.ctxKey === c.key && player.current) { player.toggle(); return; }
    player.playList(c.ids, 0, { label: c.label, key: c.key, randomStart: player.shuffle });
  },
  'shuffle-ctx'(el) {
    const c = ctxs.get(el.dataset.ctx); if (!c) return;
    player.playList(c.ids, 0, { shuffle: true, randomStart: true, label: c.label, key: c.key });
    toast('Riproduzione casuale attiva');
  },
  'track-menu'(el) { trackMenu(el.dataset.id, ctxs.get(el.dataset.ctx), +el.dataset.i); },
  import: () => $('#fileIn').click(),
  'csv-import': () => $('#csvIn').click(),
  'backup-restore': () => $('#jsonIn').click(),
  async 'backup-export'() {
    const d = new Date();
    const name = `musica-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    const r = await saveOrShare(exportBackup(), name);
    if (r && r.retry) toast('Backup pronto', { action: 'Condividi', onAction: () => navigator.share({ files: [r.retry] }).catch(() => {}) });
  },
  async wipe() {
    if (!(await confirmBox('Eliminare tutta la libreria?', 'Verranno cancellati tutti i brani, le playlist e le statistiche salvati nell\'app. I file originali sul telefono non vengono toccati.', 'Elimina tutto', true))) return;
    if (!(await confirmBox('Sei sicuro?', 'L\'operazione non si può annullare.', 'Sì, elimina', true))) return;
    player.pause();
    await db.clearAll();
    localStorage.removeItem('player');
    location.reload();
  },
  'new-pl': () => newPlaylist(),
  'show-log'() {
    const m = modal(`<div class="dlg"><div class="dlg-t">Registro di riproduzione</div>
      <pre class="logbox">${esc(getLog() || '(vuoto)')}</pre>
      <div class="dlg-btns"><button class="btn ghost" data-x="clear">Svuota</button><button class="btn ghost" data-x="copy">Copia</button><button class="btn primary" data-x="ok">Chiudi</button></div></div>`, { cls: 'center' });
    const pre = m.box.querySelector('pre'); pre.scrollTop = pre.scrollHeight;
    m.box.addEventListener('click', async ev => {
      const x = ev.target.closest('[data-x]'); if (!x) return;
      if (x.dataset.x === 'copy') { try { await navigator.clipboard.writeText(`Musica ${APP_VERSION} · ${navigator.userAgent}\n` + getLog()); toast('Registro copiato'); } catch { toast('Copia non riuscita'); } return; }
      if (x.dataset.x === 'clear') { clearLog(); pre.textContent = '(vuoto)'; return; }
      m.close();
    });
  },
  'pl-menu': el => playlistMenu(el.dataset.id),
  'pl-edit-done': () => { state.editPl = null; render(true); },
  'pl-add': el => addSongsPicker(el.dataset.id),
  async 'pl-remove'(el) {
    const p = lib.playlists.get(state.editPl); if (!p) return;
    p.trackIds.splice(+el.dataset.i, 1);
    await savePlaylist(p);
    render(true);
  },
  'album-menu': el => albumMenu(el.dataset.key),

  /* player */
  'open-player': () => openPlayer(),
  'close-player': () => closePlayer(),
  'p-toggle': () => player.toggle(),
  'p-next': () => player.next(),
  'p-prev': () => player.prev(),
  'p-shuffle': () => { player.setShuffle(!player.shuffle); toast(player.shuffle ? 'Riproduzione casuale attiva' : 'Riproduzione casuale disattivata'); },
  'p-repeat': () => { player.cycleRepeat(); toast({ off: 'Ripetizione disattivata', all: 'Ripeti tutto', one: 'Ripeti il brano' }[player.repeat]); },
  'p-like': () => likeTrack(player.current?.id),
  'p-queue': () => openQueue(),
  'p-sleep': () => sleepMenu(),
  'p-more': () => { const t = player.current; if (t) trackMenu(t.id, null, -1, true); },
  'p-artist': () => { const t = player.current; if (t) { closePlayer(); goArtist(t); } },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !el.dataset.act) return;
  const fn = ACT[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});

function goArtist(t) {
  if (!t?._ak) return;
  if (topOf().v === 'artist' && topOf().key === t._ak) return;
  push('artist', { key: t._ak });
}
function goAlbum(t) {
  if (!t?._alk) return;
  if (topOf().v === 'album' && topOf().key === t._alk) return;
  push('album', { key: t._alk });
}

async function likeTrack(id) {
  if (!id) return;
  const on = await toggleLike(id);
  toast(on ? 'Aggiunto a Brani che ti piacciono' : 'Rimosso da Brani che ti piacciono');
  updateNowPlaying();
  render(true);
}

/* =============================== menu =============================== */

function trackMenu(id, ctx, i, fromPlayer = false) {
  const t = lib.tracks.get(id); if (!t) return;
  const items = [
    { icon: t.liked ? 'heartFill' : 'heart', label: t.liked ? 'Rimuovi da Brani che ti piacciono' : 'Mi piace', fn: () => likeTrack(id) },
    { icon: 'listPlus', label: 'Aggiungi a una playlist', fn: () => pickPlaylist([id]) },
  ];
  if (!fromPlayer) {
    items.push({ icon: 'playNext', label: 'Riproduci dopo', fn: () => { player.playNext(id); toast('Verrà riprodotto dopo'); } });
    items.push({ icon: 'addQueue', label: 'Aggiungi in coda', fn: () => { player.addToQueue(id); toast('Aggiunto in coda'); } });
  }
  items.push({ icon: 'user', label: 'Vai all\'artista', fn: () => { if (fromPlayer) closePlayer(); goArtist(t); } });
  items.push({ icon: 'disc', label: 'Vai all\'album', fn: () => { if (fromPlayer) closePlayer(); goAlbum(t); } });
  if (ctx?.plId && i >= 0) {
    items.push({ icon: 'minus', label: 'Rimuovi da questa playlist', fn: async () => {
      const p = lib.playlists.get(ctx.plId); if (!p) return;
      const k = p.trackIds[i] === id ? i : p.trackIds.indexOf(id);
      if (k >= 0) { p.trackIds.splice(k, 1); await savePlaylist(p); render(true); toast('Rimosso dalla playlist'); }
    } });
  }
  items.push({ icon: 'share', label: 'Esporta il file', fn: () => exportTrackFile(t) });
  items.push({ icon: 'trash', label: 'Elimina dalla libreria', danger: true, fn: async () => {
    if (!(await confirmBox('Eliminare il brano?', `“${t.title}” verrà tolto dall'app e da tutte le playlist.`, 'Elimina', true))) return;
    await deleteTrack(id); buildIndex(); player.purge(); render(true); toast('Brano eliminato');
  } });
  const head = `<div class="sheet-head row-head">${cover(t.coverId, t.album || t.title)}<div class="meta"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist || 'Artista sconosciuto')}${t.album ? ' · ' + esc(t.album) : ''}</div><div class="s">${fmtTime(t.duration)}${t.year ? ' · ' + esc(t.year) : ''}${t.plays ? ' · ' + plural(t.plays, 'ascolto', 'ascolti') : ''}</div></div></div>`;
  sheet({ head, items });
}

async function exportTrackFile(t) {
  const blob = await db.get('files', t.id);
  if (!blob) { toast('File non trovato'); return; }
  const r = await saveOrShare(blob, t.fileName || `${t.artist} - ${t.title}.mp3`);
  if (r && r.retry) toast('File pronto', { action: 'Condividi', onAction: () => navigator.share({ files: [r.retry] }).catch(() => {}) });
}

function albumMenu(key) {
  const al = lib.albums.get(key); if (!al) return;
  sheet({
    title: al.name, subtitle: al.artist,
    items: [
      { icon: 'listPlus', label: 'Aggiungi a una playlist', fn: () => pickPlaylist(al.trackIds) },
      { icon: 'playNext', label: 'Riproduci dopo', fn: () => { player.playNext(al.trackIds); toast('Album in coda dopo il brano attuale'); } },
      { icon: 'addQueue', label: 'Aggiungi in coda', fn: () => { player.addToQueue(al.trackIds); toast('Album aggiunto in coda'); } },
      ...(al.artistKey ? [{ icon: 'user', label: 'Vai all\'artista', fn: () => push('artist', { key: al.artistKey }) }] : []),
      { icon: 'trash', label: 'Elimina l\'album dalla libreria', danger: true, fn: async () => {
        if (!(await confirmBox('Eliminare l\'album?', `${plural(al.trackIds.length, 'brano', 'brani')} verranno tolti dall'app.`, 'Elimina', true))) return;
        for (const id of al.trackIds.slice()) await deleteTrack(id);
        buildIndex(); player.purge(); back(); toast('Album eliminato');
      } },
    ],
  });
}

function playlistMenu(id) {
  const p = lib.playlists.get(id); if (!p) return;
  sheet({
    title: p.name, subtitle: plural(p.trackIds.length, 'brano', 'brani'),
    items: [
      { icon: 'plus', label: 'Aggiungi brani', fn: () => addSongsPicker(id) },
      { icon: 'drag', label: 'Modifica ordine e brani', fn: () => { state.editPl = id; render(true); } },
      { icon: 'edit', label: 'Rinomina', fn: async () => { const n = await askText('Rinomina playlist', p.name); if (n) { p.name = n; await savePlaylist(p); render(true); } } },
      { icon: 'addQueue', label: 'Aggiungi in coda', fn: () => { player.addToQueue(p.trackIds); toast('Playlist aggiunta in coda'); } },
      { icon: 'trash', label: 'Elimina playlist', danger: true, fn: async () => {
        if (!(await confirmBox(`Eliminare “${p.name}”?`, 'I brani restano nella libreria.', 'Elimina', true))) return;
        await deletePlaylist(id); back(); toast('Playlist eliminata');
      } },
    ],
  });
}

async function movePlaylistTrack(pid, from, to) {
  const p = lib.playlists.get(pid); if (!p) return;
  const [x] = p.trackIds.splice(from, 1);
  p.trackIds.splice(to, 0, x);
  await savePlaylist(p);
  render(true);
}

async function newPlaylist(ids = []) {
  const name = await askText('Dai un nome alla playlist', '', 'Crea', 'La mia playlist');
  if (!name) return null;
  const p = await createPlaylist(name, ids);
  toast(`Playlist “${name}” creata`);
  if (!ids.length) push('playlist', { id: p.id });
  else render(true);
  return p;
}

function pickPlaylist(ids) {
  const pls = sortedPlaylists();
  sheet({
    title: 'Aggiungi a una playlist',
    items: [
      { icon: 'plus', label: 'Nuova playlist', fn: () => newPlaylist(ids) },
      { icon: 'heartFill', label: 'Brani che ti piacciono', fn: async () => {
        for (const id of ids) { const t = lib.tracks.get(id); if (t && !t.liked) await toggleLike(id); }
        toast('Aggiunto a Brani che ti piacciono'); render(true); updateNowPlaying();
      } },
      ...pls.map(p => ({ icon: 'note', label: p.name, right: String(p.trackIds.length), fn: async () => {
        const r = await addToPlaylist(p.id, ids);
        toast(r.added ? `Aggiunto a “${p.name}”${r.skipped ? ` (${r.skipped} già presenti)` : ''}` : `Già presente in “${p.name}”`);
        render(true);
      } })),
    ],
  });
}

/** Finestra per scegliere più brani da aggiungere a una playlist. */
function addSongsPicker(pid) {
  const p = lib.playlists.get(pid); if (!p) return;
  const have = new Set(p.trackIds);
  const sel = [];
  const m = modal(`
    <div class="picker">
      <div class="picker-top"><button class="btn small ghost" data-x="cancel">Annulla</button><b>Aggiungi brani</b><button class="btn small primary" data-x="ok">Aggiungi</button></div>
      <div class="searchbox">${ic('search')}<input type="search" placeholder="Cerca" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></div>
      <div class="picker-list scroller"></div>
    </div>`, { cls: 'full' });
  const listEl = m.box.querySelector('.picker-list');
  const okBtn = m.box.querySelector('[data-x="ok"]');
  const all = sortTracks([...lib.tracks.keys()], 'artist');
  const draw = q => {
    const toks = norm(q).split(/\s+/).filter(Boolean);
    const ids = toks.length ? all.filter(id => toks.every(k => lib.tracks.get(id)._h.includes(k))) : all;
    listEl.innerHTML = '';
    chunked(listEl, ids, id => {
      const t = lib.tracks.get(id);
      const on = sel.includes(id), had = have.has(id);
      return `<div class="row pick ${on ? 'sel' : ''} ${had ? 'had' : ''}" data-pid="${esc(id)}">${cover(t.coverId, t.album || t.title)}<div class="meta"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}${had ? ' · già nella playlist' : ''}</div></div><span class="chk">${ic('check')}</span></div>`;
    });
  };
  draw('');
  let tm;
  m.box.querySelector('input').addEventListener('input', e => { clearTimeout(tm); tm = setTimeout(() => draw(e.target.value), 150); });
  m.box.addEventListener('click', async e => {
    const r = e.target.closest('[data-pid]');
    if (r) {
      const id = r.dataset.pid; const k = sel.indexOf(id);
      if (k >= 0) sel.splice(k, 1); else sel.push(id);
      r.classList.toggle('sel', k < 0);
      okBtn.textContent = sel.length ? `Aggiungi (${sel.length})` : 'Aggiungi';
      return;
    }
    const x = e.target.closest('[data-x]'); if (!x) return;
    if (x.dataset.x === 'ok' && sel.length) {
      const res = await addToPlaylist(pid, sel);
      toast(`${plural(res.added, 'brano aggiunto', 'brani aggiunti')}`);
    }
    m.close();
    render(true);
  });
}

function sleepMenu() {
  const active = player.sleepAt || player.sleepEnd;
  const opt = m => ({ icon: 'moon', label: `${m} minuti`, fn: () => { player.setSleep(m); toast(`Pausa tra ${m} minuti`); } });
  sheet({
    title: 'Timer di spegnimento',
    subtitle: active ? (player.sleepEnd ? 'Attivo: fine del brano' : `Attivo: ${Math.ceil((player.sleepAt - Date.now()) / 60000)} min rimanenti`) : '',
    items: [
      ...(active ? [{ icon: 'x', label: 'Disattiva timer', fn: () => { player.setSleep(0); toast('Timer disattivato'); } }] : []),
      opt(5), opt(15), opt(30), opt(45), opt(60),
      { icon: 'moon', label: 'Fine del brano', fn: () => { player.setSleep('end'); toast('Pausa alla fine del brano'); } },
    ],
  });
}

/* =============================== coda =============================== */

let queueModal = null;
function openQueue() {
  queueModal = modal(`<div class="queue"><div class="picker-top"><span></span><b>Coda</b><button class="btn small ghost" data-x="close">Chiudi</button></div><div class="queue-list scroller"></div></div>`, { cls: 'full', onClose: () => (queueModal = null) });
  queueModal.box.addEventListener('click', e => {
    if (e.target.closest('[data-x="close"]')) { queueModal.close(); return; }
    const rm = e.target.closest('[data-qrm]');
    if (rm) { player.removeAt(+rm.dataset.qrm); return; }
    const r = e.target.closest('[data-qi]');
    if (r && !e.target.closest('.handle')) player.jumpTo(+r.dataset.qi);
  });
  drawQueue();
}
function drawQueue() {
  if (!queueModal) return;
  const el = queueModal.box.querySelector('.queue-list');
  const q = player.queue, cur = player.index;
  const row = (i, sortable) => {
    const t = lib.tracks.get(q[i]); if (!t) return '';
    return `<div class="row ${i === cur ? 'on' : ''}" data-qi="${i}">${cover(t.coverId, t.album || t.title)}<div class="meta"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div></div>${sortable ? `<button class="ib rm" data-qrm="${i}" aria-label="Rimuovi">${ic('minus')}</button><span class="handle">${ic('drag')}</span>` : ''}</div>`;
  };
  const upcoming = [];
  for (let i = cur + 1; i < q.length && upcoming.length < 300; i++) upcoming.push(row(i, true));
  el.innerHTML = `${cur >= 0 ? `<h3 class="qh">In riproduzione</h3>${row(cur, false)}` : ''}
    <h3 class="qh">Prossimi${player.label ? ` da: ${esc(player.label)}` : ''}</h3>
    <div class="qup">${upcoming.join('') || '<p class="muted pad">La coda è vuota.</p>'}</div>
    ${q.length - cur - 1 > 300 ? `<p class="muted pad">…e altri ${q.length - cur - 301} brani</p>` : ''}`;
  makeSortable(el.querySelector('.qup'), (f, t) => player.move(cur + 1 + f, cur + 1 + t));
}

/* =============================== player =============================== */

const P = {
  root: $('#player'), art: $('#plArt'), title: $('#plTitle'), artist: $('#plArtist'), ctx: $('#plCtx'),
  like: $('#plLike'), seek: $('#plSeek'), cur: $('#plCur'), dur: $('#plDur'), play: $('#plPlay'),
  shuffle: $('#plShuffle'), repeat: $('#plRepeat'), sleep: $('#plSleep'),
  mini: $('#mini'), mArt: $('#miniArt'), mTitle: $('#miniTitle'), mArtist: $('#miniArtist'), mPlay: $('#miniPlay'), mBar: $('#miniBar'),
};
let seeking = false;

function openPlayer() {
  if (!player.current) return;
  P.root.classList.add('open');
  P.root.setAttribute('aria-hidden', 'false');
  updateNowPlaying(); updateTime();
}
function closePlayer() {
  P.root.classList.remove('open');
  P.root.setAttribute('aria-hidden', 'true');
  P.root.style.transform = '';
}

let lastCover = null;
function updateNowPlaying() {
  const t = player.current;
  document.body.classList.toggle('has-mini', !!t);
  if (!t) { closePlayer(); return; }
  const playing = player.playing;
  const artHTML = cover(t.coverId, t.album || t.title, 'art');
  if (lastCover !== (t.coverId || t.id)) {
    lastCover = t.coverId || t.id;
    P.art.innerHTML = artHTML;
    P.mArt.innerHTML = cover(t.coverId, t.album || t.title, 'mini-img');
    avgColor(t.coverId).then(c => { P.root.style.setProperty('--c', c); P.mini.style.setProperty('--c', c); });
    if (!t.coverId) { const c = `hsl(${hue(t.album || t.title)} 45% 32%)`; P.root.style.setProperty('--c', c); P.mini.style.setProperty('--c', c); }
  }
  P.title.textContent = t.title;
  P.artist.textContent = t.artist || 'Artista sconosciuto';
  P.ctx.textContent = player.label || 'La tua libreria';
  P.like.innerHTML = ic(t.liked ? 'heartFill' : 'heart');
  P.like.classList.toggle('on', !!t.liked);
  P.play.innerHTML = ic(playing ? 'pause' : 'play');
  P.mPlay.innerHTML = ic(playing ? 'pause' : 'play');
  P.mTitle.textContent = t.title;
  P.mArtist.textContent = t.artist || 'Artista sconosciuto';
  P.shuffle.classList.toggle('on', player.shuffle);
  P.repeat.classList.toggle('on', player.repeat !== 'off');
  P.repeat.classList.toggle('one', player.repeat === 'one');
  P.sleep.classList.toggle('on', !!(player.sleepAt || player.sleepEnd));
  markPlaying();
}

function updateTime() {
  const a = player.audio;
  const d = isFinite(a.duration) && a.duration > 0 ? a.duration : player.current?.duration || 0;
  const c = player._silent ? 0 : a.currentTime || 0;
  const pct = d ? Math.min(100, (c / d) * 100) : 0;
  P.mBar.style.width = pct + '%';
  if (!P.root.classList.contains('open')) return;
  if (!seeking) {
    P.seek.value = d ? Math.round((c / d) * 1000) : 0;
    P.seek.style.setProperty('--p', pct + '%');
    P.cur.textContent = fmtTime(c);
  }
  P.dur.textContent = fmtTime(d);
}

function markPlaying() {
  const id = player.current?.id;
  $$('.row.on', main).forEach(r => r.classList.remove('on'));
  if (id) $$(`.row[data-id="${CSS.escape(id)}"]`, main).forEach(r => r.classList.add('on'));
  $$('.play-btn[data-key]', main).forEach(b => { b.innerHTML = ic(b.dataset.key === player.ctxKey && player.playing ? 'pause' : 'play'); });
}

P.seek.addEventListener('input', () => {
  seeking = true;
  const d = player.audio.duration || player.current?.duration || 0;
  P.seek.style.setProperty('--p', P.seek.value / 10 + '%');
  P.cur.textContent = fmtTime((P.seek.value / 1000) * d);
});
P.seek.addEventListener('change', () => {
  const d = player.audio.duration || player.current?.duration || 0;
  player.seek((P.seek.value / 1000) * d);
  seeking = false;
});

// Chiudere il player trascinando verso il basso
(() => {
  let y0 = null, dy = 0;
  P.root.addEventListener('touchstart', e => {
    if (e.target.closest('input, .pl-ctrl, .pl-bottom')) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  P.root.addEventListener('touchmove', e => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    P.root.style.transition = 'none';
    P.root.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  P.root.addEventListener('touchend', () => {
    if (y0 == null) return;
    P.root.style.transition = '';
    if (dy > 120) closePlayer(); else P.root.style.transform = '';
    y0 = null;
  });
})();

player.addEventListener('change', updateNowPlaying);
player.addEventListener('time', updateTime);
player.addEventListener('queue', drawQueue);
player.addEventListener('change', () => { if (queueModal) drawQueue(); });

/* =============================== importazione =============================== */

async function runImport(files) {
  if (!files.length) return;
  let cancel = false;
  const m = modal(`<div class="dlg"><div class="dlg-t">Importazione in corso</div>
      <div class="prog"><div class="prog-bar"></div></div>
      <div class="dlg-x prog-txt">Preparazione…</div><div class="dlg-x prog-file"></div>
      <div class="dlg-x small">Tieni l'app aperta fino alla fine.</div>
      <div class="dlg-btns"><button class="btn ghost" data-x="stop">Interrompi</button></div></div>`, { cls: 'center locked' });
  const bar = m.box.querySelector('.prog-bar'), txt = m.box.querySelector('.prog-txt'), fileTxt = m.box.querySelector('.prog-file');
  m.box.querySelector('[data-x="stop"]').onclick = () => { cancel = true; txt.textContent = 'Interruzione…'; };
  const res = await importFiles(files, {
    isCancelled: () => cancel,
    onProgress: (i, n, name) => { bar.style.width = (n ? (i / n) * 100 : 0) + '%'; txt.textContent = `${i} di ${n}`; fileTxt.textContent = name; },
  });
  m.close();
  render(true);
  const parts = [res.added ? plural(res.added, 'brano importato', 'brani importati') : 'Nessun brano nuovo'];
  if (res.dup) parts.push(`${res.dup} già presenti`);
  if (res.skipped) parts.push(`${res.skipped} file non audio saltati`);
  if (res.failed) parts.push(`${res.failed} errori`);
  if (res.quota) {
    await confirmBox('Spazio esaurito', `Il telefono non ha più spazio per altra musica. ${parts.join(', ')}. Libera spazio e importa i brani rimanenti.`, 'OK');
  } else toast(parts.join(' · '), { ms: 4500 });
}

$('#fileIn').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; runImport(f); });

$('#csvIn').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  if (!lib.tracks.size) { toast('Importa prima la tua musica'); return; }
  const res = await importCSVFiles(files);
  render(true);
  const html = res.map(r => r.error
    ? `<div class="csv-r"><b>${esc(r.name)}</b><div class="muted">${esc(r.error)}</div></div>`
    : `<div class="csv-r"><b>${esc(r.name)}</b><div>${r.found} di ${r.total} brani trovati${r.playlist ? ' — playlist creata' : ''}</div>
       ${r.missing.length ? `<details><summary>Mancanti (${r.missing.length})</summary><pre>${esc(r.missing.join('\n'))}</pre></details>` : ''}</div>`).join('');
  const missingAll = res.flatMap(r => r.missing || []);
  const m = modal(`<div class="dlg"><div class="dlg-t">Importazione playlist</div><div class="csv-list">${html}</div>
    <div class="dlg-btns">${missingAll.length ? '<button class="btn ghost" data-x="copy">Copia mancanti</button>' : ''}<button class="btn primary" data-x="ok">OK</button></div></div>`, { cls: 'center' });
  m.box.addEventListener('click', async ev => {
    const x = ev.target.closest('[data-x]'); if (!x) return;
    if (x.dataset.x === 'copy') { try { await navigator.clipboard.writeText(missingAll.join('\n')); toast('Elenco copiato'); } catch { toast('Copia non riuscita'); } return; }
    m.close();
  });
});

$('#jsonIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const r = await restoreBackup(f);
    render(true);
    toast(`Ripristinate ${plural(r.pls, 'playlist', 'playlist')}, ${r.liked} preferiti${r.missing ? ` (${r.missing} brani non trovati)` : ''}`, { ms: 5000 });
  } catch (err) { toast('Backup non valido: ' + err.message); }
});

/* =============================== avvio =============================== */

async function start() {
  log('avvio', APP_VERSION, (navigator.standalone || matchMedia('(display-mode: standalone)').matches) ? 'app' : 'safari');
  try {
    await loadLibrary();
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="empty"><h2>Errore</h2><p>Impossibile aprire l'archivio: ${esc(e.message)}</p></div>`;
    return;
  }
  render();
  player.restore();
  updateNowPlaying();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      const reg = await navigator.serviceWorker.register('sw.js');
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'activated' && hadController) {
            toast('Nuova versione disponibile', { action: 'Aggiorna', onAction: () => location.reload() });
          }
        });
      });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    } catch (e) { console.warn('SW:', e); }
  }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!standalone && /iPhone|iPad/.test(navigator.userAgent) && !localStorage.getItem('installHint')) {
    localStorage.setItem('installHint', '1');
    setTimeout(() => confirmBox('Installa l\'app', 'Tocca Condividi (il quadrato con la freccia) e poi “Aggiungi a schermata Home”. Poi apri Musica dall\'icona e importa lì la tua musica: la libreria di Safari e quella dell\'app sono separate.', 'Ho capito'), 800);
  }
}

start();

// per i test
window.__app = { lib, player, state };
