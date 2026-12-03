(() => {
'use strict';
const $ = id => document.getElementById(id);
const CFG = window.T2K || {};
const REDIRECT = location.origin + location.pathname;
const SCOPES = 'user-library-read playlist-modify-private playlist-modify-public playlist-read-private playlist-read-collaborative streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state';
const API = 'https://api.spotify.com/v1';
const YEAR = new Date().getFullYear();
const TOP_NAME = 'Top 2000 van 2025';

/* ---------- opslag (mag ontbreken) ---------- */
const mem = {};
const store = {
  get(k, d) { try { const v = localStorage.getItem('t2k.' + k); return v == null ? (k in mem ? mem[k] : d) : JSON.parse(v); } catch { return k in mem ? mem[k] : d; } },
  set(k, v) { mem[k] = v; try { localStorage.setItem('t2k.' + k, JSON.stringify(v)); } catch {} },
  del(k) { delete mem[k]; try { localStorage.removeItem('t2k.' + k); } catch {} }
};
if (store.get('demo', false)) ['demo', 'tracks', 'yes', 'no'].forEach(k => store.del(k));   // oude demostand opruimen

const S = {
  clientId: CFG.clientId || store.get('cid', ''),
  tok: store.get('tok', null),
  guest: store.get('guest', false),
  tracks: store.get('tracks', []),   // {id,uri,n,a,y,img,pv,p}
  yes: store.get('yes', []),         // ids, in de volgorde van je lijst
  no: store.get('no', {}),           // id -> 1
  pl: store.get('pl', null),         // {id,name}
  // wie al gekoppeld was voordat de Top 2000-lijst erbij kwam, houdt zijn liked songs als bron
  src: store.get('src', store.get('tok', null) ? { top: false, liked: true, pls: [] } : { top: true, liked: false, pls: [] }),
  hist: [], view: 'setup', busy: false, sound: false
};
const byId = new Map(S.tracks.map(t => [t.id, t]));
const yesSet = new Set(S.yes);
const persist = () => { store.set('yes', S.yes); store.set('no', S.no); };
const persistTracks = () => store.set('tracks', S.tracks);
let saveT; const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(persistTracks, 3000); };
const wait = ms => new Promise(ok => setTimeout(ok, ms));

let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800); }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- Spotify auth (PKCE, geen server nodig) ---------- */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function login() {
  const cid = CFG.clientId || $('cid').value.trim();
  if (!/^[0-9a-f]{32}$/i.test(cid)) { $('setupMsg').textContent = 'Dat lijkt geen Client ID (32 tekens).'; return; }
  if (!window.crypto || !crypto.subtle) { $('setupMsg').textContent = 'Koppelen werkt alleen via https.'; return; }
  S.clientId = cid; store.set('cid', cid);
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  store.set('ver', verifier);
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: cid, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge
  });
}
async function tokenReq(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: S.clientId, ...params })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.error || 'Inloggen mislukt');
  S.tok = { a: j.access_token, r: j.refresh_token || (S.tok && S.tok.r), exp: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope || (S.tok && S.tok.scope) || '' };
  store.set('tok', S.tok);
}
async function api(path, opt = {}, retry = 0) {
  if (!S.tok) throw new Error('Niet gekoppeld');
  if (Date.now() > S.tok.exp && S.tok.r) await tokenReq({ grant_type: 'refresh_token', refresh_token: S.tok.r });
  const r = await fetch(path.startsWith('http') ? path : API + path, {
    method: opt.method || 'GET',
    headers: { Authorization: 'Bearer ' + S.tok.a, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined
  });
  if (r.status === 401 && retry < 1 && S.tok.r) { S.tok.exp = 0; return api(path, opt, retry + 1); }
  if (r.status === 429 && retry < 4) {
    await wait((Number(r.headers.get('Retry-After')) || 2) * 1000);
    return api(path, opt, retry + 1);
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    const m = (j.error && j.error.message) || r.statusText || 'Fout';
    throw new Error(r.status === 403 ? 'Spotify weigert (403). Staat je account bij User Management van de app, en heb je Premium?' : r.status + ' – ' + m);
  }
  return r.status === 204 ? null : r.json().catch(() => null);
}
const hasScope = sc => !!S.tok && (' ' + (S.tok.scope || '') + ' ').includes(' ' + sc + ' ');
const canStream = () => hasScope('streaming');
function relogin(msg) { toast(msg); setTimeout(() => login().catch(e => toast(e.message)), 1100); }

/* ---------- nummers ---------- */
function toTrack(t) {
  if (!t || !t.id || t.is_local) return null;
  const im = (t.album && t.album.images) || [];
  return { id: t.id, uri: t.uri, n: t.name, a: (t.artists || []).map(x => x.name).join(', '),
    y: ((t.album && t.album.release_date) || '').slice(0, 4), img: (im[1] || im[0] || {}).url || '' };
}
function addTrack(t) { if (!byId.has(t.id)) { byId.set(t.id, t); S.tracks.push(t); return true; } return false; }
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const cleanTitle = n => n.replace(/\(.*?\)/g, '').replace(/\s-\s.*$/, '').trim();
const firstArtist = a => a.split(',')[0];
const keyOf = t => norm(cleanTitle(t.n)) + '|' + norm(firstArtist(t.a));

/* ---------- hoes + fragment van 30 seconden (iTunes), voor wie geen Spotify-speler heeft ---------- */
let jp = 0;
function itunes(term, limit) {
  return new Promise((ok, no) => {
    const cb = '_it' + (++jp), s = document.createElement('script');
    const done = (f, v) => { window[cb] = () => {}; s.remove(); clearTimeout(tm); f(v); };
    const tm = setTimeout(() => done(no, new Error('timeout')), 8000);
    window[cb] = d => done(ok, (d && d.results) || []);
    s.onerror = () => done(no, new Error('itunes'));
    s.src = 'https://itunes.apple.com/search?' + new URLSearchParams({ term, entity: 'song', limit, country: 'NL', callback: cb });
    document.head.appendChild(s);
  });
}
const artOf = r => (r.artworkUrl100 || '').replace('100x100bb', '400x400bb');
function pickMatch(results, title, artist) {
  const A = norm(artist).split(' ').filter(w => w.length > 2 && w !== 'the' && w !== 'and');
  const T = norm(cleanTitle(title)).split(' ').filter(Boolean);
  return results.find(r => r.previewUrl && (!A.length || A.some(w => norm(r.artistName || '').includes(w))) &&
    (!T.length || norm(r.trackName || '').includes(T[0]))) || null;
}
const needsPv = t => !(t.uri && canStream());
const metaBusy = new Map();
function ensureMeta(t) {
  if (!t || t.pv !== undefined) return Promise.resolve();
  if (metaBusy.has(t.id)) return metaBusy.get(t.id);
  const p = itunes(firstArtist(t.a) + ' ' + cleanTitle(t.n), 8).then(rs => {
    const m = pickMatch(rs, t.n, firstArtist(t.a));
    t.pv = m ? m.previewUrl : null;
    if (m && !t.img) { t.img = artOf(m); refreshArt(t); }
    saveSoon();
  }, () => {}).then(() => { metaBusy.delete(t.id); });
  metaBusy.set(t.id, p);
  return p;
}
async function mergeServerMeta() {   // de server zoekt de Top 2000-fragmenten alvast op
  if (!S.tracks.some(t => t.p && t.pv === undefined)) return;
  try {
    const m = await (await fetch('api/meta')).json();
    let ch = false;
    for (const t of S.tracks) {
      if (!t.p || t.pv !== undefined || m[t.p] === undefined) continue;
      const v = m[t.p];
      if (v) { t.pv = v[1]; if (!t.img) { t.img = v[0]; refreshArt(t); } } else t.pv = null;
      ch = true;
    }
    if (ch) saveSoon();
  } catch {}
}
setInterval(mergeServerMeta, 180000);

async function loadSources() {
  if (S.busy) return;
  if (S.src.round) { show('deck'); toast('Je swipet nu door je eigen lijst. Kies lijsten in het menu voor een andere stapel.'); return; }
  S.busy = true;
  show('deck');
  $('actions').style.visibility = 'hidden';
  $('count').textContent = '';
  $('stack').innerHTML = '<div class="empty"><h2>Nummers ophalen</h2><div id="ldTxt">Even geduld…</div><div class="bar"><i id="ldBar"></i></div></div>';
  const srcs = [];
  if (S.tok) {
    if (S.src.liked) srcs.push({ name: 'Liked songs', url: '/me/tracks?limit=50', must: true });
    (S.src.pls || []).forEach(p => srcs.push({ name: p.name, url: '/playlists/' + p.id + '/items?limit=50' }));
  }
  const useTop = !!S.src.top;
  const got = new Map(), keys = new Set(), skipped = [];
  try {
    for (const src of srcs) {
      try {
        let url = src.url, seen = 0;
        while (url) {
          const p = await api(url);
          for (const it of p.items || []) { const t = toTrack(it.track || it.item); if (t && !got.has(t.id)) { got.set(t.id, t); keys.add(keyOf(t)); } }
          seen += (p.items || []).length;
          $('ldTxt').textContent = src.name + ' · ' + seen + ' van ' + p.total;
          $('ldBar').style.width = (p.total ? seen / p.total * 100 : 100) + '%';
          url = p.next;
        }
      } catch (e) { if (src.must || (srcs.length === 1 && !useTop)) throw e; skipped.push(src.name); }
    }
    if (useTop) {
      $('ldTxt').textContent = TOP_NAME;
      const r = await fetch('songs.json'); if (!r.ok) throw new Error('De Top 2000-lijst is niet te laden.');
      (await r.json()).forEach((row, i) => {
        const t = { id: 'p' + (i + 1), uri: '', n: row[0], a: row[1], y: String(row[2]), img: '', p: i + 1 };
        if (!keys.has(keyOf(t))) got.set(t.id, t);
      });
      $('ldBar').style.width = '100%';
    }
  } catch (e) {
    S.busy = false;
    $('stack').innerHTML = '<div class="empty"><h2>Dat ging mis</h2><div>' + esc(e.message) + '</div><button class="btn sec" id="retry">Opnieuw proberen</button></div>';
    $('retry').onclick = loadSources;
    return;
  }
  // stapel = gekozen bronnen; wat al in je lijst staat blijft altijd bewaard, net als gevonden hoezen en fragmenten
  got.forEach(t => { const o = byId.get(t.id); if (o) { if (o.pv !== undefined) t.pv = o.pv; t.img = t.img || o.img; t.uri = t.uri || o.uri; } });
  const keep = S.tracks.filter(t => yesSet.has(t.id) && !got.has(t.id));
  S.tracks = []; byId.clear(); S.hist = [];
  got.forEach(addTrack); keep.forEach(addTrack);
  persistTracks();
  S.busy = false;
  await mergeServerMeta();
  wantSound();
  renderDeck();
  if (skipped.length) toast('Overgeslagen: ' + skipped.join(', '));
}

/* ---------- bronnen kiezen ---------- */
let myPls = null;
const pick = (id, name, n, on) => '<label class="pick"><input type="checkbox" value="' + esc(id) + '"' + (on ? ' checked' : '') + '><span>' + esc(name) + '</span>' + (n != null ? '<small>' + esc(n) + '</small>' : '') + '</label>';
async function openSrc() {
  if (S.tok && !hasScope('playlist-read-private')) { relogin('Voor je playlists koppel je één keer opnieuw…'); return; }
  show('src');
  $('srcHint').hidden = !!S.tok;
  if (S.tok && !myPls) {
    $('srcRows').innerHTML = '<div class="note" style="padding:14px 0">Lijsten ophalen…</div>';
    try {
      const me = await api('/me'), all = [];
      let url = '/me/playlists?limit=50';
      while (url && all.length < 500) { const p = await api(url); all.push(...(p.items || []).filter(Boolean)); url = p.next; }
      myPls = all.filter(p => (p.owner && p.owner.id === me.id) || p.collaborative)
        .map(p => ({ id: p.id, name: p.name || 'Naamloos', n: (p.items || p.tracks || {}).total }));
    } catch (e) { $('srcRows').innerHTML = '<div class="note" style="padding:14px 0">' + esc(e.message) + '</div>'; return; }
  }
  const sel = new Set((S.src.pls || []).map(p => p.id));
  $('srcRows').innerHTML = pick('top', TOP_NAME, 2000, S.src.top) +
    (S.tok ? pick('liked', 'Liked songs', null, S.src.liked) + myPls.map(p => pick(p.id, p.name, p.n, sel.has(p.id))).join('') : '');
}
const noSource = () => !S.src.round && !S.src.top && !(S.tok && (S.src.liked || (S.src.pls || []).length));

/* ---------- stapel ---------- */
const queue = () => S.tracks.filter(t => !yesSet.has(t.id) && !S.no[t.id]);
function hue(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function artHtml(t) {
  return t.img ? '<img src="' + esc(t.img) + '" alt="" draggable="false">'
    : '<div style="width:100%;height:100%;background:linear-gradient(135deg,hsl(' + hue(t.n) + ' 55% 42%),hsl(' + (hue(t.n) + 70) + ' 60% 22%))"></div>';
}
function refreshArt(t) {
  document.querySelectorAll('.card').forEach(c => { if (c.dataset.id === t.id) c.querySelector('.art').innerHTML = artHtml(t); });
}
const SND = '<svg class="pl" width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.500z"/></svg>' +
  '<svg class="pa" width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="5" width="4.5" height="14" rx="1"/></svg>';
function cardEl(t, next) {
  const el = document.createElement('div');
  el.className = 'card' + (next ? ' next' : '');
  el.dataset.id = t.id;
  el.innerHTML = '<div class="cover"><div class="art">' + artHtml(t) + '</div><div class="stamp y">ERIN</div><div class="stamp n">NIET</div>' +
    '<button class="snd' + (S.sound ? ' on' : '') + '" aria-label="Afspelen of pauzeren">' + SND + '</button></div>' +
    '<div class="meta"><div class="title">' + esc(t.n) + '</div><div class="sub"><span>' + esc(t.a) + '</span>' +
    (t.p ? '<span class="year">#' + t.p + '</span>' : '') + (t.y ? '<span class="year">' + esc(t.y) + '</span>' : '') + '</div>' +
    (t.uri ? '<a class="listen" href="https://open.spotify.com/track/' + esc(t.uri.split(':').pop()) + '" target="_blank" rel="noopener">Luister in Spotify ↗</a>' : '') + '</div>';
  return el;
}
let top = null, topTrack = null, introDone = false;
// Introkaart: legt het swipen uit, en de eerste aanraking geeft het geluid vrij zodat nummer 1 meteen speelt.
function introEl(n) {
  const el = document.createElement('div');
  el.className = 'card intro';
  el.innerHTML = '<div class="cover"><div class="how"><div><b>→</b>erin</div><div><b>←</b>eruit</div></div>' +
    '<div class="stamp y">START</div><div class="stamp n">START</div></div>' +
    '<div class="meta"><div class="title">Swipe om te beginnen</div><div class="sub"><span>' + n + ' nummers' +
    (S.sound ? ' · geluid start vanzelf' : '') + '</span></div><button class="btn pri go">Start</button></div>';
  return el;
}
function renderDeck() {
  if (S.busy) return;
  const q = queue(), stack = $('stack'), done = S.tracks.length - q.length;
  stack.innerHTML = '';
  $('undo').disabled = !S.hist.length;
  updateCounts();
  if (!q.length) {
    top = topTrack = null;
    if (S.sound) setSound(false);
    $('actions').style.visibility = S.hist.length ? 'visible' : 'hidden';
    $('no').style.visibility = $('yes').style.visibility = 'hidden';
    $('count').textContent = '';
    stack.innerHTML = noSource()
      ? '<div class="empty"><h2>Geen stapel gekozen</h2><div>Zoek zelf nummers in ‘Mijn lijst’, of kies een lijst om doorheen te swipen.</div>' +
        '<button class="btn pri" id="toList">Nummers zoeken</button><button class="btn sec" id="toSrc">Lijsten kiezen</button></div>'
      : '<div class="empty"><h2>Alles gehad.</h2><div>' + S.yes.length + ' nummers in je lijst.</div>' +
        '<button class="btn pri" id="toList">Bekijk je lijst</button><button class="btn sec" id="toSrc">Andere lijsten kiezen</button></div>';
    $('toList').onclick = () => show('list');
    $('toSrc').onclick = openSrc;
    return;
  }
  q.slice(0, 3).forEach(t => { if (needsPv(t)) ensureMeta(t); });
  if (!introDone) {
    $('count').textContent = '';
    $('actions').style.visibility = $('no').style.visibility = $('yes').style.visibility = 'hidden';
    stack.appendChild(cardEl(q[0], true));
    topTrack = null; top = introEl(q.length); stack.appendChild(top);
    bindDrag(top);
    return;
  }
  $('actions').style.visibility = $('no').style.visibility = $('yes').style.visibility = 'visible';
  $('count').innerHTML = '<b>' + (done + 1) + '</b> / ' + S.tracks.length;
  if (q[1]) stack.appendChild(cardEl(q[1], true));
  topTrack = q[0]; top = cardEl(q[0]); stack.appendChild(top);
  bindDrag(top);
  if (S.sound) queuePlay();
}
function bindDrag(el) {
  let x0 = 0, y0 = 0, dx = 0, dy = 0, t0 = 0, on = false;
  const sy = el.querySelector('.stamp.y'), sn = el.querySelector('.stamp.n');
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('a,button') || el !== top) return;
    on = true; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; t0 = e.timeStamp;
    el.classList.remove('anim'); try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', e => {
    if (!on) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    el.style.transform = 'translate(' + dx + 'px,' + dy * .3 + 'px) rotate(' + dx / 18 + 'deg)';
    sy.style.opacity = Math.max(0, Math.min(1, dx / 80)); sn.style.opacity = Math.max(0, Math.min(1, -dx / 80));
  });
  const end = e => {
    if (!on) return; on = false;
    const v = dx / Math.max(1, e.timeStamp - t0);
    if (dx > 90 || (v > .5 && dx > 30)) decide(1);
    else if (dx < -90 || (v < -.5 && dx < -30)) decide(0);
    else { el.classList.add('anim'); el.style.transform = ''; sy.style.opacity = sn.style.opacity = 0; }
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
let flying = false;
function decide(d) {
  if (!top || flying || S.view !== 'deck') return;
  flying = true;
  const el = top, t = topTrack;
  el.classList.add('anim');
  el.querySelector(d ? '.stamp.y' : '.stamp.n').style.opacity = 1;
  el.style.transform = 'translate(' + (d ? 1 : -1) * (window.innerWidth + 100) + 'px,40px) rotate(' + (d ? 24 : -24) + 'deg)';
  if (!t) { introDone = true; setTimeout(() => { flying = false; renderDeck(); }, 190); return; }   // introkaart
  if (d) { S.yes.push(t.id); yesSet.add(t.id); } else S.no[t.id] = 1;
  S.hist.push(t.id); if (S.hist.length > 200) S.hist.shift();
  persist();
  setTimeout(() => { flying = false; renderDeck(); }, 190);
}
function undo() {
  const id = S.hist.pop(); if (!id) return;
  if (yesSet.delete(id)) S.yes = S.yes.filter(x => x !== id); else delete S.no[id];
  const i = S.tracks.findIndex(t => t.id === id), q = queue();   // zet het nummer weer bovenaan de stapel
  if (i > -1 && q.length > 1) { const [t] = S.tracks.splice(i, 1); S.tracks.splice(S.tracks.indexOf(q.find(x => x.id !== id)), 0, t); }
  persist(); renderDeck();
}

/* ---------- geluid: Spotify-speler als die er is, anders een fragment van 30 seconden ---------- */
const START_MS = 30000;   // bij hele nummers: sla het intro over
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const aud = new Audio(); aud.preload = 'auto';
let player = null, deviceId = null, sdkDead = false, spDead = false, playT, nowKey = null, via = null;
function loadSdk() {
  if (player || sdkDead || !canStream() || document.getElementById('sdk')) return;
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new Spotify.Player({ name: 'SwipeMusic', volume: 0.9,
      getOAuthToken: cb => {
        const fresh = S.tok && Date.now() > S.tok.exp && S.tok.r ? tokenReq({ grant_type: 'refresh_token', refresh_token: S.tok.r }) : Promise.resolve();
        fresh.then(() => S.tok && cb(S.tok.a), () => S.tok && cb(S.tok.a));
      } });
    player.addListener('ready', e => { deviceId = e.device_id; });
    player.addListener('not_ready', () => { deviceId = null; });
    player.addListener('player_state_changed', st => onPlayerState(st));
    ['initialization_error', 'authentication_error', 'account_error'].forEach(ev =>
      player.addListener(ev, () => { sdkDead = true; deviceId = null; }));
    player.connect();
  };
  const s = document.createElement('script');
  s.id = 'sdk'; s.src = 'https://sdk.scdn.co/spotify-player.js'; s.onerror = () => { sdkDead = true; };
  document.head.appendChild(s);
}
const pauseSpotify = () => {
  if (player && deviceId) player.pause().catch(() => {});
  else if (S.tok) api('/me/player/pause', { method: 'PUT' }).catch(() => {});
};
async function spotifyPlay(body) {   // eerst de speler in de browser, anders je actieve Spotify-apparaat
  for (let i = 0; i < 16 && player && !deviceId && !sdkDead; i++) await wait(250);
  try { await api('/me/player/play' + (deviceId ? '?device_id=' + deviceId : ''), { method: 'PUT', body }); }
  catch (e) { if (!deviceId) throw e; await api('/me/player/play', { method: 'PUT', body }); }
}
function queuePlay() { clearTimeout(playT); const t = topTrack; playT = setTimeout(() => playTrack(t), 300); }
async function playTrack(t) {
  if (!t || !S.sound) return;
  nowKey = t.id;
  if (t.uri && canStream() && !spDead) {
    aud.pause();
    try { await spotifyPlay({ uris: [t.uri], position_ms: START_MS }); via = 'sp'; if (!S.sound) pauseSpotify(); return; }
    catch (e) { spDead = true; toast('Spotify-speler niet bereikbaar. Je hoort nu fragmenten.'); }
  }
  if (via === 'sp') { pauseSpotify(); via = null; }
  await ensureMeta(t);
  if (nowKey !== t.id || !S.sound) return;
  if (!t.pv) { aud.pause(); return; }
  aud.loop = true; aud.src = t.pv; via = 'pv';
  aud.play().catch(() => {});
}
function setSound(on) {
  S.sound = on;
  document.querySelectorAll('.snd').forEach(b => b.classList.toggle('on', on));
  clearTimeout(playT);
  if (on) queuePlay();
  else { nowKey = null; aud.pause(); if (via === 'sp') pauseSpotify(); via = null; }
}
function toggleSound() {
  spDead = false;
  setSound(!S.sound);
  store.set('snd', S.sound);
}
// autoplay: geluid staat standaard aan, tenzij je het zelf uitzet
function wantSound() { if (store.get('snd', true)) S.sound = true; }
// browsers (vooral iOS) laten pas geluid toe na een eerste aanraking: die gebruiken we om de spelers vrij te geven
let unlockedA = false, unlockedP = false;
function unlock() {
  if (!unlockedA) { unlockedA = true; if (aud.paused && !aud.currentSrc) { aud.src = SILENT; aud.play().catch(() => {}); } }
  if (unlockedP || !player) return;
  unlockedP = true;
  try { player.activateElement(); } catch {}
  if (S.sound && S.view === 'deck' && topTrack && topTrack.uri) player.getCurrentState().then(st => { if ((!st || st.paused) && S.sound) queuePlay(); }, () => {});
}
['touchend', 'pointerup', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, true));
$('stack').addEventListener('click', e => { if (e.target.closest('.snd')) toggleSound(); else if (e.target.closest('.go')) decide(1); });

/* ---------- mijn lijst ---------- */
function updateCounts() { $('pill').textContent = S.yes.length; $('n').textContent = S.yes.length; }
const thumb = t => t.img ? '<img src="' + esc(t.img) + '" alt="" loading="lazy" draggable="false">' : '<div class="ph" style="background:hsl(' + hue(t.n) + ' 45% 35%)"></div>';
const rowText = t => '<div><b>' + esc(t.n) + '</b><span>' + esc(t.a) + (t.y ? ' · ' + esc(t.y) : '') + '</span></div>';
function renderList() {
  updateCounts();
  const linked = !!S.tok;
  $('spSave').hidden = !linked; $('toSetup').hidden = linked;
  saveLabel();
  $('saveBtn').disabled = $('playAll').disabled = $('copyBtn').disabled = !S.yes.length;
  if (S.pl && linked && !$('saveNote').dataset.keep) $('saveNote').innerHTML = 'Gekoppeld aan <a href="https://open.spotify.com/playlist/' + esc(S.pl.id) + '" target="_blank" rel="noopener">je playlist ↗</a>';
  $('rows').innerHTML = S.yes.length
    ? S.yes.map(id => byId.get(id)).filter(Boolean).map((t, i) =>
        '<div class="row' + (t.id === np ? ' on' : '') + '" data-id="' + esc(t.id) + '"><button class="grip" aria-label="Versleep">≡</button>' +
        thumb(t) + '<div><b>' + esc(t.n) + '</b><span>' + (i + 1) + ' · ' + esc(t.a) + (t.y ? ' · ' + esc(t.y) : '') + '</span></div>' +
        '<span class="mv"><button data-mv="-1"' + (i ? '' : ' disabled') + ' aria-label="Omhoog">▲</button><button data-mv="1"' + (i < S.yes.length - 1 ? '' : ' disabled') + ' aria-label="Omlaag">▼</button></span>' +
        '<button data-rm="' + esc(t.id) + '" aria-label="Verwijder">×</button></div>').join('')
    : '<div class="note" style="padding:8px 0">Nog leeg. Swipe naar rechts om nummers toe te voegen.</div>';
}
$('rows').addEventListener('click', e => {
  if (e.target.closest('.grip')) return;
  const mv = e.target.closest('[data-mv]');
  if (mv) {
    const i = S.yes.indexOf(mv.closest('.row').dataset.id), j = i + Number(mv.dataset.mv);
    if (i > -1 && j >= 0 && j < S.yes.length) { [S.yes[i], S.yes[j]] = [S.yes[j], S.yes[i]]; persist(); renderList(); }
    return;
  }
  const b = e.target.closest('[data-rm]');
  if (b) {
    const id = b.dataset.rm; yesSet.delete(id); S.yes = S.yes.filter(x => x !== id); S.no[id] = 1;
    if (id === np) stopList();
    persist(); renderList(); return;
  }
  const row = e.target.closest('.row'); if (row) playFromList(row.dataset.id);
});

/* verslepen om de volgorde te wijzigen */
$('rows').addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip'); if (!grip) return;
  e.preventDefault();
  const box = $('list'), row = grip.closest('.row'), rows = [...$('rows').children];
  const from = rows.indexOf(row), h = row.offsetHeight, y0 = e.clientY, s0 = box.scrollTop;
  let to = from, y = y0, raf;
  row.classList.add('drag'); try { grip.setPointerCapture(e.pointerId); } catch {}
  const place = () => {
    const dy = y - y0 + box.scrollTop - s0;
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
    row.style.transform = 'translateY(' + dy + 'px)';
    rows.forEach((r, i) => { if (r !== row) r.style.transform = i > from && i <= to ? 'translateY(' + -h + 'px)' : i < from && i >= to ? 'translateY(' + h + 'px)' : ''; });
  };
  const tick = () => {   // scrol mee aan de randen
    const r = box.getBoundingClientRect();
    if (y < r.top + 70) box.scrollTop -= 10; else if (y > r.bottom - 70) box.scrollTop += 10;
    place(); raf = requestAnimationFrame(tick);
  };
  const move = ev => { y = ev.clientY; };
  const up = () => {
    cancelAnimationFrame(raf);
    grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
    if (to !== from) { const [id] = S.yes.splice(from, 1); S.yes.splice(to, 0, id); persist(); }
    renderList();
  };
  grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  raf = requestAnimationFrame(tick);
});

/* ---------- je lijst afspelen ---------- */
let np = null, npPaused = false, npVia = null, npPoll;
function setNp(id, paused) {
  np = id; npPaused = !!paused;
  const t = id && byId.get(id), bar = $('np');
  bar.hidden = !(t && S.view === 'list');
  bar.classList.toggle('playing', !npPaused);
  if (t) {
    $('npArt').innerHTML = t.img ? '<img src="' + esc(t.img) + '" alt="">' : '<div class="ph"></div>';
    $('npT').textContent = t.n; $('npA').textContent = t.a;
  }
  document.querySelectorAll('#rows .row').forEach(r => r.classList.toggle('on', r.dataset.id === id));
}
function stopList() {
  if (!np) return;
  clearInterval(npPoll);
  if (npVia === 'sp') pauseSpotify(); else aud.pause();
  npVia = null; setNp(null);
}
async function playPvList(id, tries = 0) {   // fragmenten achter elkaar
  const t = byId.get(id); if (!t) return;
  npVia = 'pv'; setNp(id, false);
  aud.pause();
  await ensureMeta(t);
  if (np !== id) return;
  if (!t.pv) {
    const nx = S.yes[S.yes.indexOf(id) + 1];
    if (nx && tries < 5) return playPvList(nx, tries + 1);
    stopList(); toast('Van dit nummer is geen fragment gevonden.'); return;
  }
  aud.loop = false; aud.src = t.pv; aud.play().catch(() => {});
}
aud.addEventListener('ended', () => { if (np && npVia === 'pv') npStep(1); });
async function playFromList(id) {
  const i = Math.max(0, S.yes.indexOf(id)), first = byId.get(S.yes[i]);
  if (!first) return;
  if (!(first.uri && canStream())) { if (npVia === 'sp') pauseSpotify(); clearInterval(npPoll); return playPvList(first.id); }
  const uris = S.yes.slice(i, i + 100).map(x => byId.get(x)).filter(t => t && t.uri).map(t => t.uri);
  aud.pause(); npVia = 'sp'; setNp(first.id, false);
  try { await spotifyPlay({ uris }); }
  catch (e) { return playPvList(first.id); }   // Spotify-speler niet bereikbaar: dan fragmenten
  clearInterval(npPoll);   // speelt het via de Spotify-app, dan vragen we af en toe op welk nummer bezig is
  npPoll = setInterval(() => {
    if (!np || npVia !== 'sp' || (player && deviceId)) return;
    api('/me/player/currently-playing').then(st => { if (st && st.item && np && yesSet.has(st.item.id)) setNp(st.item.id, !st.is_playing); }, () => {});
  }, 5000);
}
function onPlayerState(st) {
  if (!st || !np || npVia !== 'sp' || S.view !== 'list') return;
  const cur = st.track_window && st.track_window.current_track;
  const id = cur && ((cur.linked_from && cur.linked_from.id) || cur.id);
  setNp(id && yesSet.has(id) ? id : np, st.paused);
}
function npStep(d) {
  if (!np) return;
  const nx = S.yes[S.yes.indexOf(np) + d];
  if (npVia === 'pv') { if (nx) playPvList(nx); else stopList(); return; }
  if (player && deviceId) (d > 0 ? player.nextTrack() : player.previousTrack()).catch(() => {});
  else { api('/me/player/' + (d > 0 ? 'next' : 'previous'), { method: 'POST' }).catch(() => {}); if (nx) setNp(nx, false); }
}
$('npNext').onclick = () => npStep(1);
$('npPrev').onclick = () => npStep(-1);
$('npPlay').onclick = () => {
  if (!np) return;
  if (npVia === 'pv') { if (aud.paused) aud.play().catch(() => {}); else aud.pause(); }
  else if (player && deviceId) player.togglePlay().catch(() => {});
  else api('/me/player/' + (npPaused ? 'play' : 'pause'), { method: 'PUT' }).catch(() => {});
  setNp(np, !npPaused);
};
$('playAll').onclick = () => { if (S.yes.length) playFromList(S.yes[0]); };

/* ---------- zoeken en toevoegen ---------- */
let found = [];
async function search() {
  const q = $('q').value.trim(); if (!q) { $('results').innerHTML = ''; return; }
  $('results').innerHTML = '<div class="note" style="padding:8px 0">Zoeken…</div>';
  try {
    if (S.tok) {
      const r = await api('/search?type=track&limit=10&q=' + encodeURIComponent(q));
      found = ((r.tracks && r.tracks.items) || []).map(toTrack).filter(Boolean);
    } else {
      found = (await itunes(q, 10)).filter(r => r.trackId).map(r => ({ id: 'i' + r.trackId, uri: '', n: r.trackName, a: r.artistName,
        y: (r.releaseDate || '').slice(0, 4), img: artOf(r), pv: r.previewUrl || null }));
    }
    renderResults();
  } catch (e) { $('results').innerHTML = '<div class="note" style="padding:8px 0">Zoeken lukt nu even niet. Probeer het zo nog eens.</div>'; }
}
function renderResults() {
  $('results').innerHTML = found.length ? found.map(t => '<div class="row">' + thumb(t) + rowText(t) + (yesSet.has(t.id)
    ? '<button disabled aria-label="Staat erin">✓</button>' : '<button class="add" data-add="' + esc(t.id) + '" aria-label="Toevoegen">+</button>') + '</div>').join('')
    : '<div class="note" style="padding:8px 0">Niets gevonden.</div>';
}
$('results').addEventListener('click', e => {
  const b = e.target.closest('[data-add]'); if (!b) return;
  const t = found.find(x => x.id === b.dataset.add); if (!t) return;
  if (addTrack(t)) persistTracks();
  delete S.no[t.id]; if (!yesSet.has(t.id)) { yesSet.add(t.id); S.yes.push(t.id); }
  persist(); renderResults(); renderList();
});

/* ---------- bewaren ---------- */
// Bijwerken mag alleen als het dezelfde playlist blijft: zelfde naam, en niet de playlist waar je nu doorheen swipet.
const plNameNow = () => $('plName').value.trim() || 'Mijn Top 2000 – ' + YEAR;
const sameTarget = () => !!S.pl && plNameNow() === S.pl.name && !(S.src.pls || []).some(p => p.id === S.pl.id);
const saveLabel = () => { $('saveBtn').textContent = sameTarget() ? 'Playlist “' + S.pl.name + '” bijwerken' : 'Zet in Spotify als nieuwe playlist'; };
async function newPlaylist(name, description, uris, say) {
  const p = await api('/me/playlists', { method: 'POST', body: { name, public: false, description } });
  for (let i = 0; i < uris.length; i += 100) {
    say('Nummers toevoegen… ' + Math.min(i + 100, uris.length) + ' / ' + uris.length);
    await api('/playlists/' + p.id + '/items', { method: 'POST', body: { uris: uris.slice(i, i + 100) } });
  }
  myPls = null;
  return p.id;
}
const listTracks = () => S.yes.map(id => byId.get(id)).filter(Boolean);
function copyList() {
  const txt = listTracks().map((t, i) => (i + 1) + '. ' + firstArtist(t.a) + ' – ' + t.n).join('\n');
  navigator.clipboard.writeText(txt).then(() => toast('Lijst gekopieerd'), () => {
    $('saveNote').dataset.keep = 1;
    $('saveNote').innerHTML = '<textarea class="field" rows="8" readonly style="margin-top:6px">' + esc(txt) + '</textarea>';
    toast('Kopiëren lukt hier niet. Selecteer de tekst.');
  });
}
async function save() {
  const note = $('saveNote'), btn = $('saveBtn');
  if (!S.tok) return;
  const name = plNameNow();
  btn.disabled = true; note.dataset.keep = 1;
  try {
    // nummers uit de Top 2000-lijst hebben nog geen Spotify-adres: zoek ze eerst op
    const todo = listTracks().filter(t => !t.uri); let miss = 0;
    for (let i = 0; i < todo.length; i++) {
      const t = todo[i];
      note.textContent = 'Nummers opzoeken in Spotify… ' + (i + 1) + ' / ' + todo.length;
      const r = await api('/search?type=track&limit=5&q=' + encodeURIComponent(cleanTitle(t.n) + ' ' + firstArtist(t.a)));
      const hit = ((r.tracks && r.tracks.items) || []).find(x => pickMatch([{ previewUrl: 1, trackName: x.name, artistName: (x.artists || []).map(a => a.name).join(' ') }], t.n, firstArtist(t.a)));
      if (hit) { t.uri = hit.uri; if (!t.img) t.img = ((hit.album && hit.album.images) || [{}])[0].url || ''; } else miss++;
    }
    if (todo.length) persistTracks();
    const uris = listTracks().filter(t => t.uri).map(t => t.uri);
    let first = 0;
    if (S.pl && !sameTarget()) { S.pl = null; store.del('pl'); }   // andere naam, of die playlist is je stapel: maak een nieuwe
    if (S.pl) {
      note.textContent = 'Playlist bijwerken…';
      try { await api('/playlists/' + S.pl.id + '/items', { method: 'PUT', body: { uris: uris.slice(0, 100) } }); first = 100; }
      catch (e) { if (!/^404/.test(e.message)) throw e; S.pl = null; }   // playlist is in Spotify verwijderd
    }
    if (!S.pl) {
      note.textContent = 'Playlist aanmaken…';
      const p = await api('/me/playlists', { method: 'POST', body: { name, public: false, description: 'Bij elkaar geswipet met SwipeMusic.' } });
      S.pl = { id: p.id, name }; store.set('pl', S.pl); myPls = null;
    }
    for (let i = first; i < uris.length; i += 100) {
      note.textContent = 'Nummers toevoegen… ' + Math.min(i + 100, uris.length) + ' / ' + uris.length;
      await api('/playlists/' + S.pl.id + '/items', { method: 'POST', body: { uris: uris.slice(i, i + 100) } });
    }
    note.innerHTML = uris.length + ' nummers staan in Spotify.' + (miss ? ' ' + miss + ' niet gevonden.' : '') +
      ' <a href="https://open.spotify.com/playlist/' + esc(S.pl.id) + '" target="_blank" rel="noopener">Open playlist ↗</a>';
  } catch (e) { note.textContent = e.message; }
  btn.disabled = false; saveLabel();
}

/* ---------- navigatie ---------- */
function show(v) {
  S.view = v;
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === v));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v !== 'deck' && S.sound) setSound(false);
  if (v !== 'list' && np) stopList();
  if (v === 'deck' && !S.busy) wantSound();
  if (v === 'list') renderList();
  if (v === 'deck') renderDeck();
}
function enter() {
  $('tabs').hidden = false; $('menuBtn').hidden = false; $('mLink').hidden = !!S.tok;
  show('deck'); loadSdk(); mergeServerMeta();
}
function wipe() {
  if (S.sound) setSound(false);
  if (np) stopList();
  ['tok', 'tracks', 'yes', 'no', 'pl', 'guest', 'ver', 'src'].forEach(k => store.del(k));
  S.tok = null; S.guest = false; S.tracks = []; S.yes = []; S.no = {}; S.pl = null; S.hist = [];
  S.src = { top: true, liked: false, pls: [] }; myPls = null; introDone = false;
  byId.clear(); yesSet.clear();
  $('tabs').hidden = true; $('menuBtn').hidden = true; $('saveNote').textContent = ''; delete $('saveNote').dataset.keep;
  show('setup');
}
function toSetup() { show('setup'); $('spBox').open = true; $('spBox').scrollIntoView({ block: 'start' }); }

$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
$('start').onclick = () => {
  S.guest = true; store.set('guest', true);
  enter(); if (!S.tracks.length) loadSources();
};
$('connect').onclick = () => login().catch(e => $('setupMsg').textContent = e.message);
$('copyRedir').onclick = () => navigator.clipboard.writeText(REDIRECT).then(() => toast('Gekopieerd'), () => toast('Kopiëren lukt hier niet, selecteer de tekst'));
$('yes').onclick = () => decide(1); $('no').onclick = () => decide(0); $('undo').onclick = undo;
$('saveBtn').onclick = save; $('plName').addEventListener('input', saveLabel); $('copyBtn').onclick = copyList; $('toSetup').onclick = toSetup;
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); $('q').blur(); } });
$('q').addEventListener('search', search);
const CLEAR_TXT = 'Mijn lijst leegmaken en opnieuw beginnen';
let clearArmed = false;
const closeSheet = () => { $('sheet').classList.remove('on'); clearArmed = false; $('mClear').textContent = CLEAR_TXT; };
$('mRound').onclick = () => {   // nieuwe ronde: je huidige lijst wordt de stapel en je lijst begint leeg
  closeSheet();
  if (!S.yes.length) { toast('Je lijst is nog leeg.'); return; }
  if (np) stopList();
  const round = S.yes.map(id => byId.get(id)).filter(Boolean);
  S.tracks = []; byId.clear(); round.forEach(addTrack); persistTracks();
  S.yes = []; yesSet.clear(); S.no = {}; S.hist = []; persist();
  S.src = { round: true, top: false, liked: false, pls: [] }; store.set('src', S.src);
  S.pl = null; store.del('pl'); $('saveNote').textContent = ''; delete $('saveNote').dataset.keep;
  introDone = true;
  show('deck'); toast('Nieuwe ronde: ' + round.length + ' nummers om opnieuw te swipen');
};
$('mRescue').onclick = async () => {   // alles wat in de app staat (stapel + lijst) naar een nieuwe playlist; raakt niets anders aan
  closeSheet();
  if (!S.tok) { toast('Koppel eerst Spotify.'); return; }
  const uris = S.tracks.filter(t => t.uri).map(t => t.uri);
  if (!uris.length) { toast('Er staan geen Spotify-nummers in de stapel.'); return; }
  show('list');
  const note = $('saveNote'); note.dataset.keep = 1;
  try {
    note.textContent = 'Stapel opslaan…';
    const d = new Date(), id = await newPlaylist('SwipeMusic stapel ' + d.getDate() + '-' + (d.getMonth() + 1), 'Alle nummers uit de stapel van SwipeMusic.', uris, m => { note.textContent = m; });
    note.innerHTML = uris.length + ' nummers uit de stapel staan in een nieuwe playlist. <a href="https://open.spotify.com/playlist/' + esc(id) + '" target="_blank" rel="noopener">Open playlist ↗</a>';
  } catch (e) { note.textContent = e.message; }
};
$('mClear').onclick = () => {
  if (!clearArmed) { clearArmed = true; $('mClear').textContent = 'Zeker weten? Tik nog een keer'; return; }
  closeSheet();
  if (np) stopList();
  S.yes = []; yesSet.clear(); S.no = {}; S.hist = []; persist();
  S.pl = null; store.del('pl');   // een volgende keer opslaan maakt een nieuwe playlist; de oude in Spotify blijft staan
  $('saveNote').textContent = ''; delete $('saveNote').dataset.keep;
  $('plName').value = 'Mijn Top 2000 – ' + YEAR;
  show('deck'); toast('Je lijst is leeg. Alle nummers staan weer in de stapel.');
};
$('menuBtn').onclick = () => $('sheet').classList.add('on');
$('sheet').onclick = e => { if (e.target === $('sheet') || e.target.id === 'mClose') closeSheet(); };
$('mLink').onclick = () => { closeSheet(); toSetup(); };
$('mSrc').onclick = () => { closeSheet(); openSrc(); };
$('srcGo').onclick = () => {
  if (S.tok && !myPls) return;
  const ids = [...document.querySelectorAll('#srcRows input:checked')].map(i => i.value);
  S.src = { top: ids.includes('top'), liked: ids.includes('liked'), pls: (myPls || []).filter(p => ids.includes(p.id)).map(p => ({ id: p.id, name: p.name })) };
  store.set('src', S.src); loadSources();
};
$('mReload').onclick = () => { closeSheet(); loadSources(); };
$('mResetNo').onclick = () => { closeSheet(); S.no = {}; S.hist = []; persist(); show('deck'); toast('Afgewezen nummers staan weer in de stapel'); };
$('mLogout').onclick = () => { closeSheet(); wipe(); };
document.addEventListener('keydown', e => {
  if (S.view !== 'deck' || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') decide(1); else if (e.key === 'ArrowLeft') decide(0);
  else if (e.key === 'Backspace' || e.key === 'z') undo();
});

/* ---------- start ---------- */
(async function init() {
  $('redir').textContent = REDIRECT;
  $('cid').value = CFG.clientId ? '' : S.clientId;
  $('spOwn').hidden = !!CFG.clientId; $('spShared').hidden = !CFG.clientId;
  $('plName').value = (S.pl && S.pl.name) || 'Mijn Top 2000 – ' + YEAR;
  const qs = new URLSearchParams(location.search), code = qs.get('code'), err = qs.get('error');
  if (code || err) history.replaceState(null, '', location.pathname);
  if (err) { show('setup'); $('spBox').open = true; $('setupMsg').textContent = 'Spotify gaf terug: ' + err; return; }
  if (code) {
    try {
      const fresh = !S.tok;
      await tokenReq({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: store.get('ver', '') });
      store.del('ver');
      if (fresh && !S.src.liked && !(S.src.pls || []).length) { S.src.liked = true; store.set('src', S.src); }   // nieuw gekoppeld: neem je liked songs mee
      enter(); loadSources(); return;
    } catch (e) { show('setup'); $('spBox').open = true; $('setupMsg').textContent = e.message; return; }
  }
  if (S.tok || S.guest) { enter(); if (!S.tracks.length && !noSource()) loadSources(); return; }
  show('setup');
})();
})();
