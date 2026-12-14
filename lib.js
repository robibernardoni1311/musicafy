// lib.js — libreria in memoria: brani, artisti, album, playlist e relative operazioni

import * as db from './db.js';
import { norm } from './ui.js';

export const UNKNOWN_ARTIST = 'Artista sconosciuto';
export const NO_ALBUM = 'Senza album';

export const lib = {
  tracks: new Map(),     // id -> brano
  playlists: new Map(),  // id -> playlist
  covers: new Map(),     // coverId -> URL immagine
  coverBlobs: new Map(), // coverId -> Blob
  artists: new Map(),    // chiave -> { key, name, trackIds, albumKeys, plays }
  albums: new Map(),     // chiave -> { key, name, artist, artistKey, year, coverId, trackIds, addedAt }
  genres: new Map(),     // nome -> [id]
  recent: [],            // ultimi brani ascoltati (id)
};

const VARIOUS = /^(various( artists)?|artisti vari|vari|va|v\.a\.|compilation)$/i;

export function splitArtist(a) {
  const s = String(a || '').split(/\s+\/\s+|;|\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();
  return s || UNKNOWN_ARTIST;
}

const sortByAlbumTrack = (a, b) =>
  (a.album || '').localeCompare(b.album || '', 'it') || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0) || a.title.localeCompare(b.title, 'it');

export function buildIndex() {
  lib.artists = new Map(); lib.albums = new Map(); lib.genres = new Map();
  for (const t of lib.tracks.values()) {
    const albArtistFull = t.albumArtist || t.artist || UNKNOWN_ARTIST;
    const various = VARIOUS.test(albArtistFull.trim());
    const arName = splitArtist(various ? t.artist : albArtistFull);
    const ak = norm(arName);
    let ar = lib.artists.get(ak);
    if (!ar) { ar = { key: ak, name: arName, trackIds: [], albumKeys: new Set(), plays: 0 }; lib.artists.set(ak, ar); }
    ar.trackIds.push(t.id);
    ar.plays += t.plays || 0;

    const albName = t.album || NO_ALBUM;
    const albArtistName = various ? albArtistFull : splitArtist(albArtistFull);
    const alk = norm(albArtistName) + '|' + norm(albName);
    let al = lib.albums.get(alk);
    if (!al) {
      al = { key: alk, name: albName, artist: albArtistName, artistKey: various ? null : norm(albArtistName), year: '', coverId: null, trackIds: [], addedAt: 0 };
      lib.albums.set(alk, al);
    }
    al.trackIds.push(t.id);
    if (!al.coverId && t.coverId) al.coverId = t.coverId;
    if (!al.year && t.year) al.year = t.year;
    al.addedAt = Math.max(al.addedAt, t.addedAt || 0);
    ar.albumKeys.add(alk);

    if (t.genre) {
      const g = t.genre;
      if (!lib.genres.has(g)) lib.genres.set(g, []);
      lib.genres.get(g).push(t.id);
    }
    t._h = norm(`${t.title} ${t.artist} ${t.album} ${t.albumArtist || ''}`);
    t._ak = ak;
    t._alk = alk;
  }
  const byId = id => lib.tracks.get(id);
  for (const al of lib.albums.values()) al.trackIds.sort((a, b) => sortByAlbumTrack(byId(a), byId(b)));
  for (const ar of lib.artists.values()) ar.trackIds.sort((a, b) => sortByAlbumTrack(byId(a), byId(b)));
  for (const ids of lib.genres.values()) ids.sort((a, b) => byId(a).title.localeCompare(byId(b).title, 'it'));
}

export async function loadLibrary() {
  const [tracks, pls, coverKeys, coverVals, recent] = await Promise.all([
    db.getAll('tracks'), db.getAll('playlists'), db.getAllKeys('covers'), db.getAll('covers'), db.get('meta', 'recent'),
  ]);
  lib.tracks = new Map(tracks.map(t => [t.id, t]));
  lib.playlists = new Map(pls.map(p => [p.id, p]));
  for (const u of lib.covers.values()) URL.revokeObjectURL(u);
  lib.covers = new Map(); lib.coverBlobs = new Map();
  coverKeys.forEach((k, i) => { lib.coverBlobs.set(k, coverVals[i]); lib.covers.set(k, URL.createObjectURL(coverVals[i])); });
  lib.recent = (recent || []).filter(id => lib.tracks.has(id));
  buildIndex();
}

export function addCover(id, blob) {
  if (lib.covers.has(id)) return;
  lib.coverBlobs.set(id, blob);
  lib.covers.set(id, URL.createObjectURL(blob));
}

export const coverURL = id => (id && lib.covers.get(id)) || '';

const dataURLs = new Map();
export const coverDataURLSync = id => (id && dataURLs.get(id)) || '';
export function coverDataURL(id) {
  if (!id || !lib.coverBlobs.has(id)) return Promise.resolve('');
  if (dataURLs.has(id)) return Promise.resolve(dataURLs.get(id));
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => { dataURLs.set(id, fr.result); res(fr.result); };
    fr.onerror = () => res('');
    fr.readAsDataURL(lib.coverBlobs.get(id));
  });
}

const colors = new Map();
export function avgColor(id) {
  if (!id || !lib.covers.has(id)) return Promise.resolve('rgb(64,64,64)');
  if (colors.has(id)) return Promise.resolve(colors.get(id));
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0, gg = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const w = 1 + (mx - mn) / 32; // privilegia i colori saturi
          r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        r /= n; gg /= n; b /= n;
        const k = Math.min(1, 150 / Math.max(r, gg, b, 1)); // non troppo chiaro
        const col = `rgb(${Math.round(r * k)},${Math.round(gg * k)},${Math.round(b * k)})`;
        colors.set(id, col); res(col);
      } catch { res('rgb(64,64,64)'); }
    };
    img.onerror = () => res('rgb(64,64,64)');
    img.src = lib.covers.get(id);
  });
}

export function stripTrack(t) {
  const o = {};
  for (const k in t) if (k[0] !== '_') o[k] = t[k];
  return o;
}
export const saveTrack = t => db.put('tracks', stripTrack(t)).catch(e => console.warn(e));

export async function toggleLike(id) {
  const t = lib.tracks.get(id); if (!t) return false;
  t.liked = !t.liked;
  t.likedAt = t.liked ? Date.now() : 0;
  await saveTrack(t);
  return t.liked;
}

export async function recordPlay(t) {
  t.plays = (t.plays || 0) + 1;
  t.lastPlayed = Date.now();
  const ar = lib.artists.get(t._ak); if (ar) ar.plays++;
  lib.recent = [t.id, ...lib.recent.filter(x => x !== t.id)].slice(0, 60);
  await saveTrack(t);
  db.put('meta', lib.recent, 'recent').catch(() => {});
}

/* ---------- playlist ---------- */

export async function createPlaylist(name, ids = []) {
  const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, trackIds: [...ids], createdAt: Date.now(), updatedAt: Date.now() };
  lib.playlists.set(p.id, p);
  await db.put('playlists', p);
  return p;
}
export async function savePlaylist(p) {
  p.updatedAt = Date.now();
  await db.put('playlists', p);
}
export async function deletePlaylist(id) {
  lib.playlists.delete(id);
  await db.del('playlists', id);
}
export async function addToPlaylist(pid, ids) {
  const p = lib.playlists.get(pid); if (!p) return { added: 0, skipped: 0 };
  const have = new Set(p.trackIds);
  let added = 0, skipped = 0;
  for (const id of ids) { if (have.has(id)) skipped++; else { p.trackIds.push(id); have.add(id); added++; } }
  await savePlaylist(p);
  return { added, skipped };
}

export function sortedPlaylists() {
  return [...lib.playlists.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/* ---------- eliminazione ---------- */

export async function deleteTrack(id) {
  const t = lib.tracks.get(id); if (!t) return;
  lib.tracks.delete(id);
  let coverDel = null;
  if (t.coverId && ![...lib.tracks.values()].some(x => x.coverId === t.coverId)) {
    coverDel = t.coverId;
    URL.revokeObjectURL(lib.covers.get(coverDel) || '');
    lib.covers.delete(coverDel); lib.coverBlobs.delete(coverDel);
  }
  await db.removeTrack(id, coverDel);
  for (const p of lib.playlists.values()) {
    if (p.trackIds.includes(id)) { p.trackIds = p.trackIds.filter(x => x !== id); await savePlaylist(p); }
  }
  lib.recent = lib.recent.filter(x => x !== id);
}

/* ---------- liste ---------- */

export function sortTracks(ids, mode) {
  const T = id => lib.tracks.get(id);
  const arr = ids.slice();
  const by = {
    az: (a, b) => T(a).title.localeCompare(T(b).title, 'it'),
    artist: (a, b) => T(a).artist.localeCompare(T(b).artist, 'it') || sortByAlbumTrack(T(a), T(b)),
    recent: (a, b) => (T(b).addedAt || 0) - (T(a).addedAt || 0),
    plays: (a, b) => (T(b).plays || 0) - (T(a).plays || 0) || T(a).title.localeCompare(T(b).title, 'it'),
  }[mode] || (() => 0);
  return arr.sort(by);
}

export const SPECIALS = {
  liked: { name: 'Brani che ti piacciono', icon: 'heartFill', cls: 'sp-liked' },
  recent: { name: 'Aggiunti di recente', icon: 'clock', cls: 'sp-recent' },
  top: { name: 'I più ascoltati', icon: 'trend', cls: 'sp-top' },
};

export function specialIds(id) {
  const all = [...lib.tracks.values()];
  if (id === 'liked') return all.filter(t => t.liked).sort((a, b) => (b.likedAt || 0) - (a.likedAt || 0)).map(t => t.id);
  if (id === 'recent') return all.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 200).map(t => t.id);
  if (id === 'top') return all.filter(t => t.plays > 0).sort((a, b) => b.plays - a.plays || (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 100).map(t => t.id);
  return [];
}

export function playlistCovers(ids, max = 4) {
  const out = [];
  for (const id of ids) {
    const c = lib.tracks.get(id)?.coverId;
    if (c && lib.covers.has(c) && !out.includes(c)) { out.push(c); if (out.length >= max) break; }
  }
  return out;
}

export const totalDuration = ids => ids.reduce((s, id) => s + (lib.tracks.get(id)?.duration || 0), 0);

/** Chiave per riconoscere lo stesso brano anche dopo una nuova importazione. */
export const songKey = (title, artist) => norm(title) + '|' + norm(splitArtist(artist));
