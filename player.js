// player.js — coda, riproduzione casuale, ripetizione, controlli dalla schermata di blocco
//
// Come funziona il cambio brano (importante per iPhone):
// con lo schermo bloccato iOS NON carica nuovi file audio: il brano risulta "in riproduzione"
// ma resta fermo finché non si riapre l'app. Per questo ci sono DUE lettori audio, come i due
// piatti di un DJ: mentre uno suona, sull'altro è già caricato il brano successivo. A fine brano
// (o con ⏭) si preme play sul lettore già pronto e si scambiano i ruoli: nessun caricamento
// avviene mai a schermo spento. Suona sempre un solo lettore alla volta.

import * as db from './db.js';
import { lib, recordPlay, coverDataURL, coverDataURLSync, saveTrack } from './lib.js';
import { toast } from './ui.js';
import { SILENT } from './silent.js';

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeAudio() {
  const a = document.createElement('audio');
  a.preload = 'auto';
  a.setAttribute('playsinline', '');
  a.setAttribute('webkit-playsinline', '');
  document.body.appendChild(a);
  return a;
}

export class Player extends EventTarget {
  constructor() {
    super();
    this.els = [makeAudio(), makeAudio()];
    this.active = 0;          // indice del lettore che suona

    this.queue = [];          // ordine di riproduzione attuale
    this.orig = [];           // ordine originale (per quando si spegne la riproduzione casuale)
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'off';      // off | all | one
    this.label = '';          // "In riproduzione da ..."
    this.ctxKey = '';
    this.url = null;          // URL del file nel lettore attivo
    this.preId = null;        // brano caricato nel lettore di riserva
    this.preUrl = null;
    this.token = 0;
    this.counted = false;
    this.unlocked = false;
    this.spareUnlocked = false;
    this._silent = false;
    this._startAt = 0;
    this.sleepAt = 0;
    this.sleepEnd = false;
    this._sleepTimer = null;
    this._lastSave = 0;
    this.cache = new Map();   // id -> Blob (brano attuale, successivo, precedente)
    this.addEventListener('queue', () => this._prefetch());

    for (const el of this.els) {
      const mine = fn => e => { if (e.target === this.audio) fn(e); };
      el.addEventListener('ended', mine(() => this._ended()));
      el.addEventListener('timeupdate', mine(() => this._time()));
      el.addEventListener('play', mine(() => this.emit()));
      el.addEventListener('pause', mine(() => { this.emit(); this.save(true); }));
      el.addEventListener('loadedmetadata', mine(() => this._meta()));
      el.addEventListener('error', mine(() => this._error()));
      // se il brano di riserva non si carica, lo scarto (verrà caricato normalmente)
      el.addEventListener('error', e => { if (e.target === this.spare && this.preUrl && e.target.getAttribute('src') === this.preUrl) this._clearSpare(); });
    }
    this._setupSession();
  }

  get audio() { return this.els[this.active]; }
  get spare() { return this.els[1 - this.active]; }
  get current() { return this.index >= 0 ? lib.tracks.get(this.queue[this.index]) || null : null; }
  get playing() { const a = this.audio; return !a.paused && !a.ended && !this._silent; }
  emit(type = 'change') { this.dispatchEvent(new Event(type)); }

  /** iPhone: ogni lettore deve partire la prima volta da un tocco dell'utente. Va chiamata nel tocco. */
  unlock() {
    this._unlockSpare();
    if (this.unlocked) return;
    this.unlocked = true;
    this._silent = true;
    this.audio.src = SILENT;
    const p = this.audio.play();
    if (p) p.catch(() => {});
  }
  _unlockSpare() {
    if (this.spareUnlocked) return;
    this.spareUnlocked = true;
    this._spareBusy = true; // finché non ha finito, il lettore di riserva non si tocca
    const s = this.spare;
    this._clearSpare();
    s.src = SILENT;
    const p = s.play();
    const done = ok => {
      this._spareBusy = false;
      if (!ok) this.spareUnlocked = false;
      s.pause(); s.removeAttribute('src'); try { s.load(); } catch {}
      this._preload();
    };
    if (p) p.then(() => done(true), () => done(false)); else done(true);
  }

  async playList(ids, start = 0, opts = {}) {
    ids = ids.filter(id => lib.tracks.has(id));
    if (!ids.length) return;
    this.unlock();
    if (opts.shuffle != null) this.shuffle = opts.shuffle;
    this.orig = ids.slice();
    this.label = opts.label || '';
    this.ctxKey = opts.key || '';
    if (this.shuffle) {
      const first = opts.randomStart ? ids[Math.floor(Math.random() * ids.length)] : ids[start] ?? ids[0];
      const rest = ids.slice();
      rest.splice(rest.indexOf(first), 1);
      this.queue = [first, ...shuffled(rest)];
      this.index = 0;
    } else {
      this.queue = ids.slice();
      this.index = Math.min(Math.max(0, start), ids.length - 1);
    }
    this.emit('queue');
    await this._load(true);
  }

  /** Carica il brano attuale nel lettore attivo (usato con l'app aperta: tocchi, ⏮, salti nella coda). */
  async _load(play = true, startAt = 0) {
    const tok = ++this.token;
    const t = this.current;
    this.emit();
    if (!t) return;
    // se il brano è già pronto sul lettore di riserva, uso quello
    if (this.preId === t.id && this.spareUnlocked && this.preUrl) { this._swap(play, startAt); return; }
    let blob = this.cache.get(t.id) || null;
    if (!blob) {
      try { blob = await db.get('files', t.id); } catch (e) { console.warn(e); }
      if (tok !== this.token) return;
      if (blob) this.cache.set(t.id, blob);
    }
    if (!blob) {
      toast(`File mancante: ${t.title}`);
      if (play && this.index < this.queue.length - 1) { this.index++; return this._load(true); }
      return;
    }
    const old = this.url;
    this.url = URL.createObjectURL(blob);
    this._silent = false;
    this._startAt = startAt;
    this.counted = false;
    this.audio.src = this.url;
    if (old) URL.revokeObjectURL(old);
    this._session();
    this.emit();
    if (play) {
      try { await this.audio.play(); }
      catch (e) { if (e.name !== 'AbortError') console.warn('play:', e); this.emit(); }
    }
    this.save(true);
    this._prefetch();
  }

  /** Scambia i lettori: parte quello di riserva, già carico. Nessun caricamento: funziona a schermo spento. */
  _swap(play = true, startAt = 0) {
    this.token++;
    const oldEl = this.audio, oldUrl = this.url;
    this.active = 1 - this.active;
    const el = this.audio;
    this.url = this.preUrl;
    this.preUrl = null; this.preId = null;
    this._silent = false;
    this.counted = false;
    this._startAt = 0;
    try { el.currentTime = startAt || 0; } catch {}
    if (play) {
      const p = el.play();   // prima parte il nuovo...
      if (p) p.catch(e => { if (e.name !== 'AbortError') { console.warn('play:', e); this.emit(); } });
    }
    oldEl.pause();           // ...poi si ferma il vecchio (così l'audio di iOS resta sempre attivo)
    oldEl.removeAttribute('src');
    try { oldEl.load(); } catch {}
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    this._session();
    this.emit();
    this.save(true);
    this._prefetch();
  }

  /** Il brano che verrà dopo quello attuale (null se non ce n'è). */
  _nextId() {
    if (this.repeat === 'one' || this.index < 0) return null;
    if (this.index < this.queue.length - 1) return this.queue[this.index + 1];
    return this.repeat === 'all' ? this.queue[0] : null;
  }

  _clearSpare() {
    if (this._spareBusy) return;
    const s = this.spare;
    this.preId = null;
    if (this.preUrl) { URL.revokeObjectURL(this.preUrl); this.preUrl = null; }
    if (s.getAttribute('src')) { s.pause(); s.removeAttribute('src'); try { s.load(); } catch {} }
  }

  /** Carica in anticipo il brano successivo sul lettore di riserva. */
  _preload() {
    if (!this.spareUnlocked || this._spareBusy) return;
    const id = this._nextId();
    if (!id) { this._clearSpare(); return; }
    if (this.preId === id) return;
    const blob = this.cache.get(id);
    if (!blob) return; // ci riprova _prefetch appena il file è letto
    this._clearSpare();
    this.preId = id;
    this.preUrl = URL.createObjectURL(blob);
    const s = this.spare;
    s.preload = 'auto';
    s.src = this.preUrl;
    try { s.load(); } catch {}
  }

  /** Tiene pronti in memoria i brani vicini e carica il successivo sul lettore di riserva. */
  async _prefetch() {
    const nid = this._nextId();
    const want = [this.queue[this.index], nid, this.queue[this.index - 1]];
    const keep = new Set(want.filter(Boolean));
    for (const id of [...this.cache.keys()]) if (!keep.has(id)) this.cache.delete(id);
    if (nid && !this.cache.has(nid)) {
      try { const b = await db.get('files', nid); if (b) this.cache.set(nid, b); } catch {}
    }
    this._preload();
    for (const id of keep) {
      if (this.cache.has(id)) continue;
      try { const b = await db.get('files', id); if (b && keep.has(id)) this.cache.set(id, b); } catch {}
    }
    for (const id of keep) { const t = lib.tracks.get(id); if (t?.coverId) coverDataURL(t.coverId); }
  }

  play() {
    if (!this.current) return;
    this._unlockSpare();
    const a = this.audio;
    const pos = this._silent ? 0 : a.currentTime || 0;
    // iOS può aver scaricato il file durante una pausa lunga: in quel caso lo ricarico
    const lost = a.error || (a.networkState === a.NETWORK_NO_SOURCE);
    if (!this.url || this._silent || lost) { this.unlock(); this._load(true, pos); return; }
    this.unlocked = true;
    const p = a.play();
    if (p) p.catch(e => { console.warn('play:', e); if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') this._load(true, pos); });
  }

  pause() { this.audio.pause(); }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  /** Passa al brano successivo: se è già pronto sul lettore di riserva, scambio immediato. */
  _goTo(i, play) {
    this.index = i;
    if (this.preId === this.queue[i] && this.spareUnlocked && this.preUrl) this._swap(play);
    else this._load(play);
  }

  next() {
    if (!this.queue.length) return;
    if (this.index < this.queue.length - 1) { this._goTo(this.index + 1, true); return; }
    // fine della coda: si torna all'inizio (e si continua solo con "ripeti tutto")
    if (this.shuffle && this.repeat === 'all') {
      const cur = this.queue[this.index];
      const rest = shuffled(this.orig);
      if (rest.length > 1 && rest[0] === cur) rest.push(rest.shift());
      // il brano già pronto sul lettore di riserva resta il primo del nuovo giro
      const k = this.preId ? rest.indexOf(this.preId) : -1;
      if (k > 0) rest.unshift(...rest.splice(k, 1));
      this.queue = rest;
      this.emit('queue');
    }
    this._goTo(0, this.repeat === 'all');
  }

  prev() {
    if (!this.current) return;
    if (this.audio.currentTime > 3 || this.index === 0) { this.seek(0); if (!this.playing) this.play(); return; }
    this.index--;
    this._load(true);
  }

  seek(t) {
    if (!isFinite(t)) return;
    try { this.audio.currentTime = Math.max(0, t); } catch {}
    this.emit('time');
  }

  jumpTo(i) {
    if (i < 0 || i >= this.queue.length) return;
    this.unlock();
    this.index = i;
    this._load(true);
  }

  setShuffle(on) {
    this.shuffle = on;
    const cur = this.queue[this.index];
    if (cur == null) { this.emit(); return; }
    if (on) {
      const rest = this.orig.slice();
      const k = rest.indexOf(cur);
      if (k >= 0) rest.splice(k, 1);
      this.queue = [cur, ...shuffled(rest)];
      this.index = 0;
    } else {
      this.queue = this.orig.slice();
      this.index = Math.max(0, this.queue.indexOf(cur));
    }
    this.emit('queue'); this.emit(); this.save(true);
  }

  cycleRepeat() {
    this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
    this.emit(); this.save(true);
  }

  /** Inserisce dopo il brano attuale. */
  playNext(ids) {
    ids = [].concat(ids).filter(id => lib.tracks.has(id));
    if (!ids.length) return;
    if (!this.current) { this.playList(ids, 0); return; }
    this.queue.splice(this.index + 1, 0, ...ids);
    const k = this.orig.indexOf(this.queue[this.index]);
    this.orig.splice(k + 1, 0, ...ids);
    this.emit('queue'); this.save(true);
  }

  addToQueue(ids) {
    ids = [].concat(ids).filter(id => lib.tracks.has(id));
    if (!ids.length) return;
    if (!this.current) { this.playList(ids, 0); return; }
    this.queue.push(...ids);
    this.orig.push(...ids);
    this.emit('queue'); this.save(true);
  }

  removeAt(i) {
    if (i < 0 || i >= this.queue.length) return;
    const id = this.queue[i];
    if (i === this.index) return; // il brano in riproduzione non si toglie
    this.queue.splice(i, 1);
    if (i < this.index) this.index--;
    const k = this.orig.indexOf(id);
    if (k >= 0) this.orig.splice(k, 1);
    this.emit('queue'); this.save(true);
  }

  move(from, to) {
    if (from === to) return;
    const cur = this.queue[this.index];
    const [x] = this.queue.splice(from, 1);
    this.queue.splice(to, 0, x);
    this.index = this.queue.indexOf(cur);
    if (!this.shuffle) this.orig = this.queue.slice();
    this.emit('queue'); this.save(true);
  }

  /** Rimuove dalla coda i brani eliminati dalla libreria. */
  purge() {
    const cur = this.queue[this.index];
    this.queue = this.queue.filter(id => lib.tracks.has(id));
    this.orig = this.orig.filter(id => lib.tracks.has(id));
    if (cur && !lib.tracks.has(cur)) { this.pause(); this.index = Math.min(this.index, this.queue.length - 1); this._load(false); }
    else this.index = this.queue.indexOf(cur);
    this.emit('queue'); this.emit(); this.save(true);
  }

  /* ---------- timer di spegnimento ---------- */
  setSleep(v) {
    clearTimeout(this._sleepTimer);
    this.sleepAt = 0; this.sleepEnd = false;
    if (v === 'end') this.sleepEnd = true;
    else if (v > 0) {
      this.sleepAt = Date.now() + v * 60000;
      this._sleepTimer = setTimeout(() => this._sleepNow(), v * 60000);
    }
    this.emit();
  }
  _sleepNow() {
    this.sleepAt = 0; this.sleepEnd = false;
    clearTimeout(this._sleepTimer);
    this.pause();
    toast('Timer: riproduzione in pausa');
    this.emit();
  }

  /* ---------- eventi audio ---------- */
  _ended() {
    if (this._silent) return;
    if (this.sleepEnd) {
      this.sleepEnd = false;
      if (this.index < this.queue.length - 1) this._goTo(this.index + 1, false);
      toast('Timer: riproduzione terminata');
      this.emit();
      return;
    }
    if (this.repeat === 'one') { this.seek(0); this.play(); return; }
    this.next();
  }

  _time() {
    if (this._silent) return;
    const a = this.audio, t = this.current;
    if (t && !this.counted && (a.currentTime >= 30 || (a.duration > 0 && a.currentTime >= a.duration * 0.5))) {
      this.counted = true;
      recordPlay(t);
    }
    if (this.sleepAt && Date.now() >= this.sleepAt) this._sleepNow();
    if (Date.now() - this._lastSave > 5000) this.save(true);
    this.emit('time');
  }

  _meta() {
    if (this._silent) return;
    const a = this.audio, t = this.current;
    if (this._startAt) { try { a.currentTime = this._startAt; } catch {} this._startAt = 0; }
    if (t && isFinite(a.duration) && a.duration > 0 && Math.abs((t.duration || 0) - a.duration) > 1.5) {
      t.duration = a.duration;
      saveTrack(t);
    }
    this.emit('time');
  }

  _error() {
    if (this._silent || !this.audio.getAttribute('src')) return;
    const t = this.current;
    toast(`Impossibile riprodurre: ${t ? t.title : 'brano'}`);
    this.emit();
  }

  /* ---------- schermata di blocco / cuffie ----------
     Regole per avere controlli stabili su iPhone:
     - suona sempre un solo lettore alla volta: iOS mostra nella schermata di blocco l'audio che
       sta suonando, quindi due audio insieme confondono play/pausa e il tempo;
     - stato (play/pausa) e tempo li legge iOS direttamente dall'audio: non li impostiamo a mano
       (setPositionState con velocità 1 faceva avanzare il tempo anche in pausa);
     - i comandi si registrano una volta sola e il titolo si aggiorna una volta per brano. */
  _setupSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const h = (action, fn) => { try { ms.setActionHandler(action, fn); } catch {} };
    h('play', () => this.play());
    h('pause', () => this.pause());
    h('stop', () => this.pause());
    h('previoustrack', () => this.prev());
    h('nexttrack', () => this.next());
    h('seekto', d => { if (d && isFinite(d.seekTime)) this.seek(d.seekTime); });
    // niente ±10 secondi: così compaiono i tasti brano precedente/successivo
    h('seekbackward', null);
    h('seekforward', null);
  }

  _session() {
    if (!('mediaSession' in navigator)) return;
    const t = this.current; if (!t) return;
    const art = coverDataURLSync(t.coverId);
    const set = url => {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: t.title, artist: t.artist || '', album: t.album || '',
          artwork: url ? [{ src: url, sizes: '320x320', type: 'image/jpeg' }] : [],
        });
      } catch {}
    };
    set(art);
    // copertina non ancora pronta: la aggiungo appena c'è (succede solo al primo ascolto)
    if (!art && t.coverId) coverDataURL(t.coverId).then(u => { if (u && this.current === t) set(u); });
  }

  /* ---------- memoria dello stato ---------- */
  save(force = false) {
    if (!force && Date.now() - this._lastSave < 4000) return;
    this._lastSave = Date.now();
    try {
      localStorage.setItem('player', JSON.stringify({
        queue: this.queue, orig: this.orig, index: this.index, shuffle: this.shuffle, repeat: this.repeat,
        label: this.label, ctxKey: this.ctxKey, pos: this._silent ? 0 : this.audio.currentTime || 0,
      }));
    } catch {}
  }

  restore() {
    let s;
    try { s = JSON.parse(localStorage.getItem('player') || 'null'); } catch { s = null; }
    if (!s || !Array.isArray(s.queue)) return;
    const cur = s.queue[s.index];
    this.queue = s.queue.filter(id => lib.tracks.has(id));
    this.orig = (s.orig || s.queue).filter(id => lib.tracks.has(id));
    this.index = this.queue.indexOf(cur);
    this.shuffle = !!s.shuffle;
    this.repeat = ['off', 'all', 'one'].includes(s.repeat) ? s.repeat : 'off';
    this.label = s.label || '';
    this.ctxKey = s.ctxKey || '';
    if (this.index < 0) { this.index = this.queue.length ? 0 : -1; s.pos = 0; }
    if (this.index >= 0) this._load(false, s.pos || 0);
    this.emit('queue'); this.emit();
  }
}
