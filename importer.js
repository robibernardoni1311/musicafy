// importer.js — importazione MP3, playlist da Spotify (CSV), backup

import * as db from './db.js';
import { readTags } from './tags.js';
import { lib, addCover, buildIndex, createPlaylist, saveTrack, songKey, splitArtist, savePlaylist } from './lib.js';
import { hashStr, norm } from './ui.js';

const EXT_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac' };

function hashBytes(data) {
  const step = Math.max(1, Math.floor(data.length / 4096));
  let s = String(data.length) + ':';
  for (let i = 0; i < data.length; i += step) s += String.fromCharCode(data[i]);
  return hashStr(s);
}

async function makeThumb(pic) {
  const blob = new Blob([pic.data], { type: pic.mime });
  let img;
  try {
    if (self.createImageBitmap) img = await createImageBitmap(blob);
    else {
      img = await new Promise((res, rej) => {
        const im = new Image(); const u = URL.createObjectURL(blob);
        im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u;
      });
    }
  } catch { return null; }
  const S = 320;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const w = img.width, h = img.height, s = Math.min(w, h);
  g.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, S, S);
  img.close?.();
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.85));
}

/**
 * Importa i file scelti. onProgress(i, total, name) ; isCancelled() -> bool
 * Restituisce { added, dup, skipped, failed, quota }
 */
export async function importFiles(files, { onProgress, isCancelled } = {}) {
  const list = [...files];
  const res = { added: 0, dup: 0, skipped: 0, failed: 0, quota: false };
  try { await navigator.storage?.persist?.(); } catch {}
  const t0 = Date.now();
  for (let i = 0; i < list.length; i++) {
    if (isCancelled?.()) break;
    const file = list[i];
    onProgress?.(i, list.length, file.name);
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!EXT_MIME[ext]) { res.skipped++; continue; }
    try {
      const tags = await readTags(file);
      const id = 't' + hashStr(`${norm(tags.artist)}|${norm(tags.title)}|${norm(tags.album)}|${file.size}`);
      if (lib.tracks.has(id)) { res.dup++; continue; }

      let coverId = null, cover = null;
      if (tags.picture) {
        coverId = 'c' + hashBytes(tags.picture.data);
        if (!lib.covers.has(coverId)) {
          const thumb = await makeThumb(tags.picture);
          if (thumb) cover = { id: coverId, blob: thumb }; else coverId = null;
        }
      }
      const buf = await file.arrayBuffer();
      const blob = new Blob([buf], { type: EXT_MIME[ext] });
      const track = {
        id, title: tags.title, artist: tags.artist, album: tags.album, albumArtist: tags.albumArtist,
        track: tags.track, disc: tags.disc, year: tags.year, genre: tags.genre, duration: tags.duration,
        coverId, size: file.size, fileName: file.name, mime: blob.type,
        addedAt: t0 + (list.length - i), plays: 0, liked: false, likedAt: 0, lastPlayed: 0,
      };
      await db.addTrack(track, blob, cover);
      lib.tracks.set(id, track);
      if (cover) addCover(cover.id, cover.blob);
      res.added++;
    } catch (e) {
      console.warn('Importazione fallita:', file.name, e);
      if (e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''))) { res.quota = true; break; }
      res.failed++;
    }
  }
  onProgress?.(list.length, list.length, '');
  buildIndex();
  return res;
}

/* ------------------------------ CSV (playlist di Spotify) ------------------------------ */

function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const delim = first.includes(',') || !first.includes(';') ? ',' : ';';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = [];
    } else f += c;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

const normTitle = s => norm(s)
  .replace(/\(.*?\)|\[.*?\]/g, ' ')
  .replace(/\s-\s.*$/, ' ')
  .replace(/\b(feat|ft)\..*$/, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const normArt = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();

export async function importCSVFiles(files) {
  const index = new Map();
  for (const t of lib.tracks.values()) {
    const k = normTitle(t.title);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(t);
  }
  const results = [];
  for (const file of files) {
    const rows = parseCSV(await file.text());
    if (rows.length < 2) { results.push({ name: file.name, error: 'File vuoto o non valido' }); continue; }
    const head = rows[0].map(h => h.trim().toLowerCase());
    const find = (re, not) => head.findIndex(h => re.test(h) && !(not && not.test(h)));
    const ti = find(/track name|^title$|^name$|^titolo$|^song/);
    const ai = find(/artist/, /uri|url|id$|genre/);
    const ali = find(/album name|^album$/, /uri|url|artist|id$/);
    if (ti < 0) { results.push({ name: file.name, error: 'Colonna del titolo non trovata' }); continue; }
    const found = [], missing = [];
    for (const r of rows.slice(1)) {
      const title = (r[ti] || '').trim(); if (!title) continue;
      const artist = ai >= 0 ? (r[ai] || '').split(/,|;/)[0].trim() : '';
      const album = ali >= 0 ? (r[ali] || '').trim() : '';
      const cands = index.get(normTitle(title)) || [];
      const na = normArt(artist), nal = normArt(album);
      let hit = cands.find(t => {
        const ta = normArt(t.artist) + ' ' + normArt(t.albumArtist || '');
        return na && (ta.includes(na) || na.includes(normArt(splitArtist(t.artist))));
      });
      if (!hit && nal) hit = cands.find(t => normArt(t.album) === nal);
      if (!hit && !na && cands.length === 1) hit = cands[0];
      if (hit) { if (!found.includes(hit.id)) found.push(hit.id); }
      else missing.push(artist ? `${artist} – ${title}` : title);
    }
    const name = file.name.replace(/\.csv$/i, '').replace(/_/g, ' ').trim() || 'Playlist importata';
    let playlist = null;
    if (found.length) playlist = await createPlaylist(name, found);
    results.push({ name, found: found.length, missing, total: found.length + missing.length, playlist });
  }
  return results;
}

/* ------------------------------ backup ------------------------------ */

export function exportBackup() {
  const key = id => { const t = lib.tracks.get(id); return t ? { title: t.title, artist: t.artist, album: t.album } : null; };
  const data = {
    app: 'musica', version: 1, exportedAt: new Date().toISOString(),
    playlists: [...lib.playlists.values()].map(p => ({ name: p.name, createdAt: p.createdAt, tracks: p.trackIds.map(key).filter(Boolean) })),
    tracks: [...lib.tracks.values()].filter(t => t.liked || t.plays).map(t => ({
      title: t.title, artist: t.artist, liked: !!t.liked, likedAt: t.likedAt || 0, plays: t.plays || 0, lastPlayed: t.lastPlayed || 0,
    })),
  };
  return new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
}

export async function restoreBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'musica') throw new Error('Questo non è un backup di Musica');
  const map = new Map();
  for (const t of lib.tracks.values()) map.set(songKey(t.title, t.artist), t);
  let pls = 0, liked = 0, missing = 0;
  for (const s of data.tracks || []) {
    const t = map.get(songKey(s.title, s.artist));
    if (!t) { missing++; continue; }
    let ch = false;
    if (s.liked && !t.liked) { t.liked = true; t.likedAt = s.likedAt || Date.now(); liked++; ch = true; }
    if ((s.plays || 0) > (t.plays || 0)) { t.plays = s.plays; t.lastPlayed = Math.max(t.lastPlayed || 0, s.lastPlayed || 0); ch = true; }
    if (ch) await saveTrack(t);
  }
  const names = new Map([...lib.playlists.values()].map(p => [norm(p.name), p]));
  for (const p of data.playlists || []) {
    const ids = (p.tracks || []).map(x => map.get(songKey(x.title, x.artist))?.id).filter(Boolean);
    const existing = names.get(norm(p.name));
    if (existing) {
      const have = new Set(existing.trackIds);
      const add = ids.filter(id => !have.has(id));
      if (add.length) { existing.trackIds.push(...add); await savePlaylist(existing); }
    } else {
      await createPlaylist(p.name, [...new Set(ids)]);
    }
    pls++;
  }
  buildIndex();
  return { pls, liked, missing };
}

/** Condivide/salva un file (su iPhone apre il menu Condividi → "Salva su File"). */
export async function saveOrShare(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancel'; if (e.name !== 'NotAllowedError') console.warn(e); else return { retry: file }; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000);
  return 'downloaded';
}
