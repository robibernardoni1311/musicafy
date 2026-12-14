// player.js — coda, riproduzione casuale, ripetizione, controlli dalla schermata di blocco
//
// Regole ricavate dai test su iPhone (non cambiarle senza riprovare in background):
// 1. UN SOLO elemento audio in tutta la pagina. Con un secondo elemento (anche muto o fermo)
//    iOS smette di far partire il brano successivo a schermo bloccato.
// 2. Cambio brano come a fine canzone: il lettore deve essere fermo, poi si legge il file
//    dall'archivio e si fa partire. Con ⏭/⏮ mentre suona: prima pausa, poi cambio.
//    Dallo stato "brano terminato" (evento ended) invece iOS in background NON riparte: perciò
//    poco prima della fine l'app passa da sola al brano successivo come se si premesse ⏭.
// 3. I comandi della schermata di blocco si registrano di nuovo a ogni play, con ±10 s disattivati:
//    così iOS mostra ⏮ ⏭.

import * as db from './db.js';
import { lib, recordPlay, coverDataURL, coverDataURLSync, saveTrack } from './lib.js';
import { log } from './log.js';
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

    a.addEventListener('ended', () => { log('ended', this.current?.title); this._ended(); });
    a.addEventListener('playing', () => log('playing', this.current?.title, Math.round(a.currentTime)));
    a.addEventListener('waiting', () => log('waiting'));
    a.addEventListener('stalled', () => log('stalled'));
    document.addEventListener('visibilitychange', () => log('visibility', document.visibilityState));
    a.addEventListener('timeupdate', () => this._time());
    a.addEventListener('play', () => { this._setupSession(); this._pos(); this.emit(); });
    a.addEventListener('pause', () => { this._pos(); this.emit(); this.save(true); });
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
    log('load', t.title, play ? 'play' : 'stop', document.visibilityState);
    this._switching = false;
    clearTimeout(this._endTimer); this._endTimer = null;
    this._lastOne = false;
    // regola 2: se sta ancora suonando (⏭/⏮), prima lo fermo
    if (!this.audio.paused) this.audio.pause();
    let blob = null;
    try { blob = await db.get('files', t.id); } catch (e) { console.warn(e); }
    if (tok !== this.token) return;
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
      try { await this.audio.play(); log('play ok', t.title); }
      catch (e) { log('play ERR', e.name, e.message); if (e.name !== 'AbortError') console.warn('play:', e); this.emit(); }
    }
    this.save(true);
    const nt = lib.tracks.get(this.queue[this.index + 1]);
    if (nt?.coverId) coverDataURL(nt.coverId);
  }

  play() {
    if (!this.current) return;
    const a = this.audio;
    const pos = this._silent ? 0 : a.currentTime || 0;
    // iOS può aver scaricato il file durante una pausa lunga: in quel caso lo ricarico
    const lost = a.error || a.networkState === a.NETWORK_NO_SOURCE;
    log('play()', document.visibilityState, lost ? 'source lost' : '');
    if (!this.url || this._silent || lost) { this.unlock(); this._load(true, pos); return; }
    this.unlocked = true;
    const p = a.play();
    if (p) p.then(() => log('resume ok'), e => {
      log('resume ERR', e.name, e.message);
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') this._load(true, pos);
    });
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
    this._switching = false;
    clearTimeout(this._endTimer); this._endTimer = null;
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
    if (this._silent || (this._switching && !this._lastOne)) return;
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

  /** Poco prima della fine: passa al successivo mentre il brano suona ancora (vedi regola 2). */
  _nearEnd() {
    if (this._switching) return;
    this._switching = true;
    log('fine brano anticipata', this.current?.title);
    if (this.sleepEnd) {
      this.sleepEnd = false;
      this.pause();
      if (this.index < this.queue.length - 1) { this.index++; this._load(false); }
      toast('Timer: riproduzione terminata');
      this.emit();
      return;
    }
    if (this.repeat === 'one') { this._switching = false; this.seek(0); return; }
    if (this.index < this.queue.length - 1 || this.repeat === 'all') { this.next(); return; }
    // ultimo brano senza "ripeti": lo lascio finire normalmente (ci pensa _ended)
    this._lastOne = true;
  }

  _time() {
    if (this._silent) return;
    const a = this.audio, t = this.current;
    const d = a.duration;
    if (!this._switching && !a.paused && isFinite(d) && d > 3) {
      const now = performance.now();
      if (this._lastTU) this._tuGap = Math.min(2, (now - this._lastTU) / 1000);
      this._lastTU = now;
      const remain = d - a.currentTime;
      // margine: almeno 0,35 s, di più se iOS manda gli aggiornamenti più di rado (in background)
      const lead = Math.max(0.35, Math.min(1.5, (this._tuGap || 0.25) * 1.6));
      if (remain <= lead) this._nearEnd();
      else if (remain < 5 && !this._endTimer) {
        this._endTimer = setTimeout(() => {
          this._endTimer = null;
          if (!this._switching && this.playing && this.audio.duration - this.audio.currentTime <= 1.5) this._nearEnd();
        }, Math.max(0, (remain - 0.5) * 1000));
      }
    }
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
    log('error', this.audio.error && this.audio.error.code);
    const t = this.current;
    toast(`Impossibile riprodurre: ${t ? t.title : 'brano'}`);
    this.emit();
  }

  /* ---------- schermata di blocco / cuffie ---------- */
  _setupSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const h = (action, fn) => { try { ms.setActionHandler(action, fn); } catch {} };
    h('play', () => { log('LOCK play'); this.play(); });
    h('pause', () => { log('LOCK pause'); this.pause(); });
    h('previoustrack', () => { log('LOCK prev'); this.prev(); });
    h('nexttrack', () => { log('LOCK next'); this.next(); });
    h('seekto', d => { if (d && isFinite(d.seekTime)) this.seek(d.seekTime); });
    h('stop', () => this.pause());
    // regola 3: niente ±10 secondi, così iOS mostra brano precedente/successivo
    h('seekbackward', null);
    h('seekforward', null);
  }

  async _session() {
    if (!('mediaSession' in navigator)) return;
    const t = this.current; if (!t) return;
    const base = { title: t.title, artist: t.artist || '', album: t.album || '' };
    const ready = coverDataURLSync(t.coverId);
    try { navigator.mediaSession.metadata = new MediaMetadata({ ...base, artwork: ready ? [{ src: ready, sizes: '320x320', type: 'image/jpeg' }] : [] }); } catch {}
    if (t.coverId && !ready) {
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
