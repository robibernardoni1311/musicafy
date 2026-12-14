// tags.js — legge titolo, artista, album, copertina e durata da MP3 (ID3v1/ID3v2) e M4A/MP4

const GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock'];

const dec = {
  latin1: new TextDecoder('iso-8859-1'),
  utf8: new TextDecoder('utf-8'),
  le: new TextDecoder('utf-16le'),
  be: new TextDecoder('utf-16be'),
};

async function bytes(file, start, end) {
  start = Math.max(0, start); end = Math.min(file.size, end);
  if (end <= start) return new Uint8Array(0);
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}
const u32 = (b, p) => ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3];
const syncsafe = (b, p) => (b[p] & 0x7f) * 2097152 + (b[p + 1] & 0x7f) * 16384 + (b[p + 2] & 0x7f) * 128 + (b[p + 3] & 0x7f);
const ascii = (b, p, n) => { let s = ''; for (let i = p; i < p + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };

function unsync(b) {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function imageMime(data, hint = '') {
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (data[0] === 0x89 && data[1] === 0x50) return 'image/png';
  if (data[0] === 0x47 && data[1] === 0x49) return 'image/gif';
  if (ascii(data, 8, 4) === 'WEBP') return 'image/webp';
  hint = hint.toLowerCase();
  if (hint.includes('png')) return 'image/png';
  return 'image/jpeg';
}

function cleanText(s) {
  return s.replace(/\uFEFF/g, '').split('\u0000').map(x => x.trim()).filter(Boolean).join(' / ');
}

/* ------------------------------ ID3v2 ------------------------------ */

function decodeText(fd) {
  const enc = fd[0];
  let b = fd.subarray(1);
  let s;
  if (enc === 0) s = dec.latin1.decode(b);
  else if (enc === 3) s = dec.utf8.decode(b);
  else if (enc === 2) s = dec.be.decode(b);
  else {
    if (b[0] === 0xfe && b[1] === 0xff) s = dec.be.decode(b.subarray(2));
    else if (b[0] === 0xff && b[1] === 0xfe) s = dec.le.decode(b.subarray(2));
    else s = dec.le.decode(b);
  }
  return cleanText(s);
}

function parsePicture(id, fd) {
  const enc = fd[0];
  let p = 1, mime = '';
  if (id === 'PIC') { mime = ascii(fd, 1, 3); p = 4; }
  else { while (p < fd.length && fd[p] !== 0) mime += String.fromCharCode(fd[p++]); p++; }
  const type = fd[p++];
  if (enc === 1 || enc === 2) {
    while (p + 1 < fd.length && !(fd[p] === 0 && fd[p + 1] === 0)) p += 2;
    p += 2;
  } else {
    while (p < fd.length && fd[p] !== 0) p++;
    p++;
  }
  const data = fd.subarray(p);
  if (data.length < 100) return null;
  return { type, data, mime: imageMime(data, mime) };
}

const ID3MAP = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album',
  TPE2: 'albumArtist', TP2: 'albumArtist', TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc',
  TYER: 'year', TYE: 'year', TDRC: 'year', TCON: 'genre', TCO: 'genre',
};

function validFrameAt(d, p, idLen) {
  if (p === d.length) return true;
  if (p > d.length) return false;
  if (d[p] === 0) return true;
  return /^[A-Z0-9]+$/.test(ascii(d, p, idLen));
}

function parseID3v2(tag, ver, flags, out) {
  let d = tag;
  if ((flags & 0x80) && ver < 4) d = unsync(d);
  let pos = 0;
  if (flags & 0x40) pos = ver === 3 ? 4 + u32(d, 0) : ver === 4 ? syncsafe(d, 0) : 0;
  const idLen = ver === 2 ? 3 : 4, hl = ver === 2 ? 6 : 10;
  while (pos + hl <= d.length) {
    const id = ascii(d, pos, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let size;
    if (ver === 2) size = (d[pos + 3] << 16) | (d[pos + 4] << 8) | d[pos + 5];
    else if (ver === 4) {
      size = syncsafe(d, pos + 4);
      const alt = u32(d, pos + 4);
      if (alt !== size && !validFrameAt(d, pos + hl + size, idLen) && validFrameAt(d, pos + hl + alt, idLen)) size = alt;
    } else size = u32(d, pos + 4);
    const ff = ver === 2 ? 0 : (d[pos + 8] << 8) | d[pos + 9];
    const start = pos + hl, end = start + size;
    if (size <= 0 || end > d.length) break;
    let fd = d.subarray(start, end);
    let skip = false;
    if (ver === 3) { if (ff & 0x00c0) skip = true; if (ff & 0x0020) fd = fd.subarray(1); }
    if (ver === 4) {
      if (ff & 0x000c) skip = true;
      if (ff & 0x0040) fd = fd.subarray(1);
      if (ff & 0x0001) fd = fd.subarray(4);
      if (ff & 0x0002) fd = unsync(fd);
    }
    if (!skip && fd.length) {
      try {
        if (ID3MAP[id]) {
          const key = ID3MAP[id];
          if (!out[key]) out[key] = decodeText(fd);
        } else if (id === 'APIC' || id === 'PIC') {
          const pic = parsePicture(id, fd);
          if (pic && (!out.picture || (pic.type === 3 && out.picture.type !== 3))) out.picture = pic;
        }
      } catch (e) { /* frame illeggibile: si salta */ }
    }
    pos = end;
  }
}

/* ------------------------------ durata MP3 ------------------------------ */

const BR = {
  V1L1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  V1L2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  V1L3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  V2L1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  V2L23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

function frameHeader(b, i) {
  const b1 = b[i + 1], b2 = b[i + 2], b3 = b[i + 3];
  const vb = (b1 >> 3) & 3; if (vb === 1) return null;
  const lb = (b1 >> 1) & 3; if (lb === 0) return null;
  const bri = (b2 >> 4) & 15; if (bri === 0 || bri === 15) return null;
  const sri = (b2 >> 2) & 3; if (sri === 3) return null;
  const v1 = vb === 3, layer = 4 - lb, pad = (b2 >> 1) & 1, mono = ((b3 >> 6) & 3) === 3;
  let sr = [44100, 48000, 32000][sri];
  if (vb === 2) sr /= 2; else if (vb === 0) sr /= 4;
  const table = v1 ? (layer === 1 ? BR.V1L1 : layer === 2 ? BR.V1L2 : BR.V1L3) : (layer === 1 ? BR.V2L1 : BR.V2L23);
  const br = table[bri];
  const spf = layer === 1 ? 384 : layer === 2 ? 1152 : v1 ? 1152 : 576;
  const len = layer === 1 ? (Math.floor(12 * br * 1000 / sr) + pad) * 4 : Math.floor(spf / 8 * br * 1000 / sr) + pad;
  const side = layer !== 3 ? 0 : v1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  return { sr, br, spf, len, side };
}

function mp3Duration(scan, audioBytes) {
  for (let i = 0; i + 4 < scan.length; i++) {
    if (scan[i] !== 0xff || (scan[i + 1] & 0xe0) !== 0xe0) continue;
    const h = frameHeader(scan, i);
    if (!h || h.len < 20) continue;
    const n = i + h.len;
    if (n + 2 <= scan.length && !(scan[n] === 0xff && (scan[n + 1] & 0xe0) === 0xe0)) continue;
    const xo = i + 4 + h.side, tag = ascii(scan, xo, 4);
    if (tag === 'Xing' || tag === 'Info') {
      if (u32(scan, xo + 4) & 1) { const frames = u32(scan, xo + 8); if (frames > 0) return frames * h.spf / h.sr; }
    }
    if (ascii(scan, i + 36, 4) === 'VBRI') { const frames = u32(scan, i + 36 + 14); if (frames > 0) return frames * h.spf / h.sr; }
    return Math.max(0, (audioBytes - i) * 8 / (h.br * 1000));
  }
  return 0;
}

async function parseMP3(file) {
  const out = {};
  const size = file.size;
  let audioStart = 0;
  const h = await bytes(file, 0, 10);
  if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) {
    const ver = h[3], flags = h[5], tagSize = syncsafe(h, 6);
    audioStart = 10 + tagSize + (flags & 0x10 ? 10 : 0);
    if (ver >= 2 && ver <= 4) {
      const tag = await bytes(file, 10, 10 + tagSize);
      parseID3v2(tag, ver, flags, out);
    }
  }
  let v1 = false;
  if (size > 128) {
    const t = await bytes(file, size - 128, size);
    if (t[0] === 0x54 && t[1] === 0x41 && t[2] === 0x47) {
      v1 = true;
      const txt = (p, n) => dec.latin1.decode(t.subarray(p, p + n)).replace(/\u0000.*$/s, '').trim();
      out.title ||= txt(3, 30); out.artist ||= txt(33, 30); out.album ||= txt(63, 30); out.year ||= txt(93, 4);
      if (t[125] === 0 && t[126]) out.track ||= String(t[126]);
      if (!out.genre && GENRES[t[127]]) out.genre = GENRES[t[127]];
    }
  }
  const scan = await bytes(file, audioStart, audioStart + 65536);
  out.duration = mp3Duration(scan, size - audioStart - (v1 ? 128 : 0));
  return out;
}

/* ------------------------------ MP4 / M4A ------------------------------ */

const MP4MAP = { '\u00a9nam': 'title', '\u00a9ART': 'artist', '\u00a9alb': 'album', 'aART': 'albumArtist', '\u00a9day': 'year', '\u00a9gen': 'genre' };

function walkMP4(d, start, end, out) {
  let p = start;
  while (p + 8 <= end) {
    let len = u32(d, p);
    const type = ascii(d, p + 4, 4);
    let hl = 8;
    if (len === 1) { len = u32(d, p + 8) * 4294967296 + u32(d, p + 12); hl = 16; }
    else if (len === 0) len = end - p;
    if (len < 8 || p + len > end) break;
    const cs = p + hl, ce = p + len;
    if (type === 'mvhd') {
      const v = d[cs];
      const ts = v === 1 ? u32(d, cs + 20) : u32(d, cs + 12);
      const du = v === 1 ? u32(d, cs + 24) * 4294967296 + u32(d, cs + 28) : u32(d, cs + 16);
      if (ts) out.duration = du / ts;
    } else if (type === 'udta' || type === 'ilst') {
      walkMP4(d, cs, ce, out);
    } else if (type === 'meta') {
      walkMP4(d, ascii(d, cs + 4, 4) === 'hdlr' ? cs : cs + 4, ce, out);
    } else if (MP4MAP[type] || type === 'trkn' || type === 'disk' || type === 'covr' || type === 'gnre') {
      // dentro l'elemento c'è un atomo 'data'
      if (ascii(d, cs + 4, 4) === 'data') {
        const dl = u32(d, cs), wk = u32(d, cs + 8) & 0xffffff;
        const val = d.subarray(cs + 16, cs + dl);
        if (MP4MAP[type]) { if (!out[MP4MAP[type]]) out[MP4MAP[type]] = cleanText(dec.utf8.decode(val)); }
        else if (type === 'trkn' && val.length >= 4) out.track = String((val[2] << 8) | val[3]);
        else if (type === 'disk' && val.length >= 4) out.disc = String((val[2] << 8) | val[3]);
        else if (type === 'gnre' && val.length >= 2) { const g = GENRES[((val[0] << 8) | val[1]) - 1]; if (g && !out.genre) out.genre = g; }
        else if (type === 'covr' && !out.picture && val.length > 100) out.picture = { type: 3, data: val, mime: wk === 14 ? 'image/png' : imageMime(val) };
      }
    }
    p += len;
  }
}

async function parseMP4(file) {
  const size = file.size;
  let pos = 0, moov = null;
  while (pos + 8 <= size) {
    const h = await bytes(file, pos, pos + 16);
    let len = u32(h, 0), hl = 8;
    const type = ascii(h, 4, 4);
    if (len === 1) { len = u32(h, 8) * 4294967296 + u32(h, 12); hl = 16; }
    else if (len === 0) len = size - pos;
    if (len < 8) break;
    if (type === 'moov') { moov = await bytes(file, pos + hl, pos + len); break; }
    pos += len;
  }
  const out = {};
  if (moov) walkMP4(moov, 0, moov.length, out);
  return out;
}

/* ------------------------------ funzione principale ------------------------------ */

export async function readTags(file) {
  const name = file.name || 'brano';
  let info = {};
  try {
    const head = await bytes(file, 0, 12);
    info = ascii(head, 4, 4) === 'ftyp' ? await parseMP4(file) : await parseMP3(file);
  } catch (e) {
    console.warn('Tag non leggibili:', name, e);
  }
  // Dati mancanti: li ricavo dal nome del file ("Artista - Titolo.mp3", "01 - Titolo.mp3")
  let base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\d{1,3}\s*[-.)]\s+|^0\d\s+/, '');
  let fArtist = '', fTitle = base;
  const k = base.indexOf(' - ');
  if (k > 0) { fArtist = base.slice(0, k).trim(); fTitle = base.slice(k + 3).trim(); }

  const num = v => { const n = parseInt(String(v || ''), 10); return isFinite(n) && n > 0 ? n : 0; };
  let genre = String(info.genre || '').trim();
  const gm = genre.match(/^\((\d+)\)(.*)$/);
  if (gm) genre = gm[2].trim() || GENRES[+gm[1]] || '';
  else if (/^\d+$/.test(genre)) genre = GENRES[+genre] || '';

  return {
    title: (info.title || fTitle || name).trim(),
    artist: (info.artist || fArtist || '').trim(),
    album: (info.album || '').trim(),
    albumArtist: (info.albumArtist || '').trim(),
    track: num(info.track),
    disc: num(info.disc),
    year: (String(info.year || '').match(/\d{4}/) || [''])[0],
    genre,
    duration: info.duration && isFinite(info.duration) ? info.duration : 0,
    picture: info.picture || null,
  };
}
