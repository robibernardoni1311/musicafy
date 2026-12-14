// log.js — registro degli eventi di riproduzione (per capire cosa fa iOS in background).
// Si legge in Impostazioni → "Registro di riproduzione".
const KEY = 'playlog';
let buf = [];
try { buf = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { buf = []; }
let timer = null;

export function log(...parts) {
  const d = new Date();
  const ts = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  buf.push(ts + ' ' + parts.filter(p => p !== undefined && p !== '').join(' '));
  if (buf.length > 300) buf = buf.slice(-300);
  clearTimeout(timer);
  timer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(buf)); } catch {} }, 300);
}
export const getLog = () => buf.join('\n');
export function clearLog() { buf = []; try { localStorage.removeItem(KEY); } catch {} }
