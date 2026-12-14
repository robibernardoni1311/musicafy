// player.js — coda, riproduzione casuale, ripetizione, controlli dalla schermata di blocco

import * as db from './db.js';
import { lib, recordPlay, coverDataURL, saveTrack } from './lib.js';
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

export class Player extends EventTarget {
  constructor() {
    super();
    const a = (this.audio = document.createElement('audio'));
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.setAttribute('webkit-playsinline', '');
    document.body.appendChild(a);

    this.queue = [];      // ordine di riproduzione attuale
    this.orig = [];       // ordine originale (per quando si spegne la riproduzione casuale)
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'off';  // off | all | one
    this.label = '';      // "In riproduzione da ..."
    this.ctxKey = '';
    this.url = null;
    this.token = 0;
    this.counted = false;
    this.unlocked = false;
    this._silent = false;
    this._startAt = 0;
    this.sleepAt = 0;
    this.sleepEnd = false;
    this._sleepTimer = null;
    this._lastSave = 0;
    this.cache = new Map(); // id -> Blob (brano attuale, successivo, precedente)
    // Audio silenzioso in loop durante la pausa: impedisce a iOS di "addormentare" l'app,
    // così Play e gli skip dalla schermata di blocco continuano a funzionare.
    this.keep = document.getElementById('keepalive') || document.createElement('audio');
    this.keep.loop = true;
    this.keepUnlocked = false;
    this._keepTimer = null;
    this.addEventListener('queue', () => this._prefetch());

    a.addEventListener('ended', () => this._ended());
    a.addEventListener('timeupdate', () => this._time());
    a.addEventListener('play', () => { this._keepStop(); this._setupSession(); this._pos(); this.emit(); });
    a.addEventListener('pause', () => { if (!this._silent) this._keepStart(); this._pos(); this.emit(); this.save(true); });
    a.addEventListener('loadedmetadata', () => this._meta());
    a.addEventListener('seeked', () => this._pos());
    a.addEventListener('error', () => this._error());
    this._setupSession();
  }

  get current() { return this.index >= 0 ? lib.tracks.get(this.queue[this.index]) || null : null; }
  get playing() { return !this.audio.paused && !this.audio.ended && !this._silent; }
  emit(type = 'change') { this.dispatchEvent(new Event(type)); }

  /** iPhone: la prima riproduzione deve partire dal tocco dell'utente. Va chiamata subito nel tocco. */
  unlock() {
    this._unlockKeep();
    if (this.unlocked) return;
    this.unlocked = true;
    this._silent = true;
    this.audio.src = SILENT;
    const p = this.audio.play();
    if (p) p.catch(() => {});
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

  async _load(play = true, startAt = 0) {
    const tok = ++this.token;
    const t = this.current;
    this.emit();
    if (!t) return;
    // Se il file è già pronto in memoria lo uso subito, senza attese: su iPhone, con lo
    // schermo bloccato, il brano deve partire nello stesso istante del comando.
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
      catch (e) {
        if (e.name !== 'AbortError') console.warn('play:', e);
        if (e.name !== 'AbortError' && e.name !== 'NotAllowedError' && tok === this.token && !this._retried) {
          this._retried = true;
          setTimeout(() => { if (tok === this.token) this._load(true, startAt); }, 300);
          return;
        }
        this.emit();
      }
    }
    this._retried = false;
    this.save(true);
    this._prefetch();
  }

  /** Tiene pronti in memoria il brano successivo e il precedente. */
  async _prefetch() {
    const want = [this.queue[this.index], this.queue[this.index + 1], this.queue[this.index - 1]];
    if (this.repeat === 'all' && this.index === this.queue.length - 1) want.push(this.queue[0]);
    const keep = new Set(want.filter(Boolean));
    for (const id of [...this.cache.keys()]) if (!keep.has(id)) this.cache.delete(id);
    for (const id of keep) {
      if (this.cache.has(id)) continue;
      try { const b = await db.get('files', id); if (b && keep.has(id)) this.cache.set(id, b); } catch {}
    }
  }

  play() {
    if (!this.current) return;
    this._unlockKeep();
    const a = this.audio;
    const pos = this._silent ? 0 : a.currentTime || 0;
    if (!this.url || this._silent || a.error) { this.unlock(); this._load(true, pos); return; }
    this.unlocked = true;
    const p = a.play();
    // Se iOS ha "perso" il file durante la pausa, lo ricarico e riparto dallo stesso punto
    if (p) p.catch(e => { console.warn('play:', e); if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') this._load(true, pos); });
  }

  _unlockKeep() {
    if (this.keepUnlocked) return;
    this.keepUnlocked = true;
    const k = this.keep;
    const p = k.play();
    if (p) p.then(() => { if (this.playing) k.pause(); }).catch(() => { this.keepUnlocked = false; });
  }
  _keepStart() {
    if (!this.keepUnlocked) return;
    clearTimeout(this._keepTimer);
    const p = this.keep.play();
    if (p) p.catch(() => {});
    // dopo 20 minuti di pausa lascio dormire l'app (risparmio batteria)
    this._keepTimer = setTimeout(() => this.keep.pause(), 20 * 60000);
  }
  _keepStop() {
    clearTimeout(this._keepTimer);
    if (!this.keep.paused) this.keep.pause();
  }
  pause() { this.audio.pause(); }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  next() {
    if (!this.queue.length) return;
    if (this.index < this.queue.length - 1) { this.index++; this._load(true); }
    else {
      // fine della coda: si torna all'inizio (e si continua solo con "ripeti tutto")
      if (this.shuffle && this.repeat === 'all') {
        const cur = this.queue[this.index];
        const rest = shuffled(this.orig);
        if (rest.length > 1 && rest[0] === cur) rest.push(rest.shift());
        this.queue = rest;
        this.emit('queue');
      }
      this.index = 0;
      this._load(this.repeat === 'all');
    }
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
    this._pos();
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
      if (this.index < this.queue.length - 1) { this.index++; this._load(false); }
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
    this._pos();
    this.emit('time');
  }

  _error() {
    if (this._silent || !this.audio.src) return;
    const t = this.current;
    toast(`Impossibile riprodurre: ${t ? t.title : 'brano'}`);
    this.emit();
  }

  /* ---------- schermata di blocco / cuffie ---------- */
  _setupSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const h = (action, fn) => { try { ms.setActionHandler(action, fn); } catch {} };
    h('play', () => this.play());
    h('pause', () => this.pause());
    h('previoustrack', () => this.prev());
    h('nexttrack', () => this.next());
    h('seekto', d => this.seek(d.seekTime));
    h('stop', () => this.pause());
    // Niente pulsanti ±10 secondi: così la schermata di blocco mostra brano precedente/successivo
    h('seekbackward', null);
    h('seekforward', null);
  }

  async _session() {
    if (!('mediaSession' in navigator)) return;
    const t = this.current; if (!t) return;
    const base = { title: t.title, artist: t.artist || '', album: t.album || '' };
    try { navigator.mediaSession.metadata = new MediaMetadata({ ...base, artwork: [] }); } catch {}
    if (t.coverId) {
      const url = await coverDataURL(t.coverId);
      if (!url || this.current !== t) return;
      try { navigator.mediaSession.metadata = new MediaMetadata({ ...base, artwork: [{ src: url, sizes: '320x320', type: 'image/jpeg' }] }); } catch {}
    }
  }

  _pos() {
    if (!('mediaSession' in navigator) || this._silent) return;
    const a = this.audio;
    try { navigator.mediaSession.playbackState = a.paused ? 'paused' : 'playing'; } catch {}
    if (isFinite(a.duration) && a.duration > 0) {
      try { navigator.mediaSession.setPositionState({ duration: a.duration, playbackRate: a.playbackRate || 1, position: Math.min(a.currentTime, a.duration) }); } catch {}
    }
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
