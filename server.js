// Server voor SwipeMusic. Geen dependencies.
// - serveert de app uit ./public
// - /config.js geeft de (niet-geheime) Spotify Client ID door uit de env var SPOTIFY_CLIENT_ID
// - /api/meta geeft hoes + fragment van 30 seconden per Top 2000-nummer; de server zoekt die
//   op de achtergrond rustig op bij iTunes, zodat bezoekers dat niet zelf hoeven te doen
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const CLIENT_ID = /^[0-9a-f]{32}$/i.test(process.env.SPOTIFY_CLIENT_ID || '') ? process.env.SPOTIFY_CLIENT_ID : '';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8' };

function send(req, res, status, type, body) {
  const head = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
  const zip = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && /text|json|javascript/.test(type) && body.length > 1024;
  if (!zip) { res.writeHead(status, head); res.end(body); return; }
  zlib.gzip(body, (err, z) => {
    if (err) { res.writeHead(status, head); res.end(body); return; }
    res.writeHead(status, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }); res.end(z);
  });
}

/* ---------- hoezen en fragmenten ---------- */
const META = {};   // positie -> [hoes-url, fragment-url], of 0 als niets gevonden
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function pick(results, title, artist) {
  const A = norm(artist).split(' ').filter(w => w.length > 2 && w !== 'the' && w !== 'and');
  const T = norm(title.replace(/\(.*?\)/g, '')).split(' ').filter(Boolean);
  return results.find(r => r.previewUrl && (!A.length || A.some(w => norm(r.artistName || '').includes(w))) &&
    (!T.length || norm(r.trackName || '').includes(T[0]))) || null;
}
async function warm() {
  let songs;
  try { songs = JSON.parse(fs.readFileSync(path.join(ROOT, 'songs.json'), 'utf8')); } catch { return; }
  const sleep = ms => new Promise(ok => setTimeout(ok, ms));
  for (let i = 0; i < songs.length; i++) {
    const [title, artist] = songs[i];
    const url = 'https://itunes.apple.com/search?' + new URLSearchParams({
      term: artist + ' ' + title.replace(/\(.*?\)/g, ''), entity: 'song', limit: '8', country: 'NL' });
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('status ' + r.status);
      const m = pick((await r.json()).results || [], title, artist);
      META[i + 1] = m ? [(m.artworkUrl100 || '').replace('100x100bb', '400x400bb'), m.previewUrl] : 0;
      await sleep(3200);          // blijf ruim onder de limiet van iTunes
    } catch (e) {
      i--; await sleep(90000);    // geblokkeerd of even geen verbinding: wacht en probeer dit nummer opnieuw
    }
  }
  console.log('Fragmenten compleet: ' + Object.keys(META).length);
}

http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p === '/config.js') { send(req, res, 200, TYPES['.js'], 'window.T2K=' + JSON.stringify({ clientId: CLIENT_ID }) + ';'); return; }
  if (p === '/api/meta') { send(req, res, 200, TYPES['.json'], JSON.stringify(META)); return; }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Niet gevonden'); return; }
    send(req, res, 200, TYPES[path.extname(file)] || 'application/octet-stream', data);
  });
}).listen(PORT, () => {
  console.log('SwipeMusic draait op poort ' + PORT);
  if (!process.env.NO_WARM) warm();
});
