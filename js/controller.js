// Control desde el teléfono: acomodar la flota en secreto y elegir rival y casilla para disparar.
import { PEER_PREFIX, peerOptions } from './net.js';
import { SHIP_NAMES, MISS, HIT, SUNK, COLS, shipCells, occupancy, canPlace, fits, randomFleet } from './naval.js';

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('nf-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('nf-' + k, JSON.stringify(v)); } catch { /* */ } },
};
// identificador de este teléfono para recuperar el lugar si se corta la conexión (por pestaña)
let token = sessionStorage.getItem('nf-token');
if (!token) { token = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('nf-token', token); }

let peer = null, conn = null, room = null, me = null, joined = false, wantConnected = false;
let state = null;

function show(id) { for (const s of ['join', 'wait', 'place', 'battle', 'end']) $('#' + s).classList.toggle('hidden', s !== id); }

const params = new URLSearchParams(location.search);
$('#room').value = (params.get('sala') || store.get('room', '') || '').toUpperCase();
$('#name').value = store.get('name', '');

$('#joinbtn').addEventListener('click', () => {
  const r = $('#room').value.trim().toUpperCase();
  if (r.length !== 4) { setJoinStatus('Escribe el código de 4 letras que aparece en la pantalla.', true); return; }
  store.set('name', $('#name').value.trim()); store.set('room', r);
  room = r;
  requestWakeLock();
  connect();
});
function setJoinStatus(t, err) { const s = $('#joinstatus'); s.textContent = t; s.classList.toggle('err', !!err); }

let wakeLock = null;
async function requestWakeLock() { try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* */ } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantConnected) {
    requestWakeLock();
    if (!conn || !conn.open) connect();
  }
});

// ---------- conexión ----------
function connect() {
  wantConnected = true;
  $('#joinbtn').disabled = true;
  if (!joined) setJoinStatus('Conectando…');
  if (!peer || peer.destroyed) {
    peer = new Peer(undefined, peerOptions());
    peer.on('open', () => openConn());
    peer.on('error', (e) => {
      if (!joined) {
        setJoinStatus(e.type === 'peer-unavailable' ? 'No encontré la sala ' + room + '. Revisa el código en la pantalla.' : 'Error de conexión (' + e.type + '). Intenta de nuevo.', true);
        $('#joinbtn').disabled = false; wantConnected = false;
      } else retrySoon();
    });
    peer.on('disconnected', () => { if (wantConnected) setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 1000); });
  } else if (peer.open) openConn();
  else if (peer.disconnected) peer.reconnect();
}
let retryT = null;
function retrySoon() { clearTimeout(retryT); retryT = setTimeout(() => { if (wantConnected && (!conn || !conn.open)) connect(); }, 2000); }

function openConn() {
  if (conn) { try { conn.close(); } catch { /* */ } }
  const c = peer.connect(PEER_PREFIX + room, { reliable: true, serialization: 'json' });
  conn = c;
  const timeout = setTimeout(() => {
    if (!c.open && conn === c) {
      if (!joined) { setJoinStatus('La pantalla no responde. ¿Está abierta la sala ' + room + '?', true); $('#joinbtn').disabled = false; wantConnected = false; }
      else retrySoon();
    }
  }, 12000);
  c.on('open', () => { clearTimeout(timeout); $('#conn').classList.add('hidden'); c.send({ t: 'join', name: $('#name').value.trim(), token }); });
  c.on('data', onData);
  c.on('close', () => { if (conn === c && wantConnected && joined) { $('#conn').classList.remove('hidden'); retrySoon(); } });
  c.on('error', () => { if (conn === c && joined) retrySoon(); });
}
function send(msg) { if (conn && conn.open) { try { conn.send(msg); } catch { /* */ } } }
function vibrate(p) { try { navigator.vibrate?.(p); } catch { /* */ } }

// ---------- mensajes de la pantalla ----------
function onData(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.t) {
    case 'welcome':
      me = d; joined = true;
      document.documentElement.style.setProperty('--me', d.color);
      document.querySelectorAll('.me').forEach((el) => {
        el.style.background = d.color; el.textContent = d.name;
        if (!el.classList.contains('chip')) { const s = document.createElement('small'); s.textContent = 'Jugador ' + (d.slot + 1); el.append(s); }
      });
      show('wait');
      break;
    case 'full': setJoinStatus('La sala está llena (máximo 4 jugadores).', true); stop(); break;
    case 'busy': setJoinStatus('Ya hay una batalla en curso. Espera a que vuelvan a la sala.', true); stop(); break;
    case 'lobby': renderLobby(d); break;
    case 'game': renderGame(d); break;
    case 'bad-fleet': placeMsg('Esa posición no es válida. Revisa tus barcos.', 'bad'); $('#readybtn').disabled = false; break;
    case 'buzz': vibrate(d.p || [80, 60, 80]); break;
  }
}
function stop() { wantConnected = false; joined = false; $('#joinbtn').disabled = false; show('join'); }

function renderLobby(d) {
  state = null; myFleet = null; placingKey = null;
  show('wait');
  $('#plist').innerHTML = '';
  for (const p of d.players) {
    const el = document.createElement('div');
    const dot = document.createElement('i'); dot.style.background = p.color;
    el.append(dot, document.createTextNode(p.name + (p.bot ? ' 🤖' : '') + (p.wins ? '  🏆' + p.wins : ''))); $('#plist').append(el);
  }
  $('#o-size').textContent = d.size; $('#o-extra').textContent = 'Si aciertas: ' + d.extra; $('#o-time').textContent = '⏱ ' + d.time;
  $('#waitinfo').textContent = d.size + ' · ⏱ ' + d.time;
  $('#leaderbox').classList.toggle('hidden', !d.leader);
  $('#waitinfo').classList.toggle('hidden', d.leader);
  $('#waitmsg').classList.toggle('hidden', d.leader);
  $('#startbtn').disabled = d.players.length < 2;
  $('#startbtn').textContent = d.players.length < 2 ? 'Mínimo 2 jugadores' : '¡Zarpar! (' + d.players.length + ' jugadores)';
  $('#botbtn').disabled = d.players.length >= 4;
}
document.querySelectorAll('.pick button').forEach((b) => b.addEventListener('click', () => send({ t: 'opt', k: b.dataset.k, dir: +b.dataset.d })));
$('#startbtn').addEventListener('click', () => send({ t: 'start' }));
$('#botbtn').addEventListener('click', () => send({ t: 'addbot' }));
$('#againbtn').addEventListener('click', () => send({ t: 'again' }));
$('#lobbybtn').addEventListener('click', () => send({ t: 'lobby' }));

function renderGame(d) {
  const prev = state;
  state = d;
  if (d.mode === 'place') renderPlace(d);
  else if (d.mode === 'battle') renderBattle(d, prev);
  else renderEnd(d);
}

// ---------- tablero (común) ----------
// Dibuja una cuadrícula n×n. cellFn(x, y, el) decora cada casilla.
function drawGrid(box, n, cellFn) {
  box.innerHTML = '';
  box.style.setProperty('--n', n);
  box.append(document.createElement('span'));
  for (let x = 0; x < n; x++) { const c = document.createElement('span'); c.className = 'lab'; c.textContent = COLS[x]; box.append(c); }
  for (let y = 0; y < n; y++) {
    const l = document.createElement('span'); l.className = 'lab'; l.textContent = y + 1; box.append(l);
    for (let x = 0; x < n; x++) {
      const c = document.createElement('span'); c.className = 'c'; c.dataset.x = x; c.dataset.y = y;
      cellFn(x, y, c);
      box.append(c);
    }
  }
}
function shipClass(s, x, y) {
  const first = s.h ? x === s.x : y === s.y;
  const last = s.h ? x === s.x + s.len - 1 : y === s.y + s.len - 1;
  return ' ship' + (s.h ? ' sh' : ' sv') + (first ? ' s0' : last ? ' s1' : '');
}
function stateClass(v) { return v === MISS ? ' miss' : v === HIT ? ' hit' : v === SUNK ? ' sunk' : ''; }

// ---------- acomodar barcos ----------
let myFleet = null, placingKey = null, sel = 0;
function placeMsg(t, kind = '') { const m = $('#pl-msg'); m.textContent = t; m.className = 'pmsg ' + kind; }

function renderPlace(d) {
  show('place');
  // nueva partida: tomamos la flota al azar que propone la pantalla
  const key = d.n + ':' + d.lens.join(',');
  if (!myFleet || placingKey !== key || d.ready) { myFleet = d.fleet.map((s) => ({ ...s })); placingKey = key; }
  $('#pl-info').textContent = d.n + '×' + d.n;
  $('#readybtn').classList.toggle('hidden', d.ready);
  $('#readybtn').disabled = false;
  $('#readybox').classList.toggle('hidden', !d.ready);
  document.querySelector('#place .row').classList.toggle('hidden', d.ready);
  $('#place .help').classList.toggle('hidden', d.ready);
  $('#pl-board').classList.toggle('locked', d.ready);
  const others = $('#pl-others'); others.innerHTML = '';
  for (const p of d.players) {
    const el = document.createElement('div');
    const dot = document.createElement('i'); dot.style.background = p.color;
    el.append(dot, document.createTextNode(p.name + (p.ready ? '  ✅' : '  ⏳')));
    others.append(el);
  }
  if (!d.ready) placeMsg('Flota: ' + d.lens.map((l) => SHIP_NAMES[l]).join(', '));
  drawPlace();
}

function drawPlace() {
  const n = state.n;
  const occ = occupancy(n, myFleet);
  drawGrid($('#pl-board'), n, (x, y, c) => {
    const i = occ[y * n + x];
    if (i >= 0) { c.className += shipClass(myFleet[i], x, y) + (i === sel && !state.ready ? ' sel' : ''); c.dataset.ship = i; }
  });
}

function rotateShip(i) {
  const n = state.n, s = myFleet[i];
  const r = { ...s, h: !s.h };
  // si se sale del tablero, lo empujamos hacia adentro
  if (r.h) r.x = Math.min(r.x, n - r.len); else r.y = Math.min(r.y, n - r.len);
  if (canPlace(n, myFleet, i, r)) { myFleet[i] = r; vibrate(15); placeMsg(''); }
  else placeMsg('No hay espacio para girar ese barco ahí.', 'bad');
  drawPlace();
}

// arrastrar barcos con el dedo
let drag = null;
const plBoard = $('#pl-board');
function cellAt(ev) {
  const el = document.elementFromPoint(ev.clientX, ev.clientY);
  if (!el || !el.classList.contains('c') || !plBoard.contains(el)) return null;
  return { x: +el.dataset.x, y: +el.dataset.y };
}
plBoard.addEventListener('pointerdown', (ev) => {
  if (!state || state.mode !== 'place' || state.ready) return;
  const t = ev.target.closest('.c');
  if (!t || t.dataset.ship === undefined) return;
  const i = +t.dataset.ship, s = myFleet[i];
  sel = i;
  drag = { i, off: s.h ? +t.dataset.x - s.x : +t.dataset.y - s.y, moved: false, start: { x: +t.dataset.x, y: +t.dataset.y } };
  plBoard.setPointerCapture?.(ev.pointerId);
  drawPlace();
  ev.preventDefault();
});
plBoard.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const c = cellAt(ev);
  if (!c) return;
  if (c.x !== drag.start.x || c.y !== drag.start.y) drag.moved = true;
  const s = myFleet[drag.i];
  const cand = { ...s, x: s.h ? c.x - drag.off : c.x, y: s.h ? c.y : c.y - drag.off };
  if ((cand.x !== s.x || cand.y !== s.y) && fits(state.n, cand) && canPlace(state.n, myFleet, drag.i, cand)) {
    myFleet[drag.i] = cand; vibrate(5); drawPlace();
  }
});
function endDrag(ev) {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.moved && ev.type === 'pointerup') rotateShip(d.i);
  else drawPlace();
}
plBoard.addEventListener('pointerup', endDrag);
plBoard.addEventListener('pointercancel', endDrag);

$('#rotbtn').addEventListener('click', () => { if (myFleet) rotateShip(sel); });
$('#randbtn').addEventListener('click', () => { if (!state) return; myFleet = randomFleet(state.n); vibrate(15); placeMsg(''); drawPlace(); });
$('#readybtn').addEventListener('click', () => {
  if (!myFleet) return;
  $('#readybtn').disabled = true;
  vibrate(30);
  send({ t: 'fleet', ships: myFleet });
});
$('#editbtn').addEventListener('click', () => send({ t: 'unready' }));

// ---------- batalla ----------
let tab = 'me'; // 'me' o el número de jugador rival
let aim = null; // { to, x, y }
let lastTarget = null;
let timerI = null, deadline = 0, limit = 0;

function renderBattle(d, prev) {
  show('battle');
  const mine = d.players.find((p) => p.slot === d.me);
  const rivals = d.players.filter((p) => p.slot !== d.me);
  const wasMyTurn = prev && prev.mode === 'battle' && prev.myTurn;
  // al empezar mi turno saltamos al tablero de un rival; al terminar, volvemos a mi flota
  if (d.myTurn && !wasMyTurn) {
    const alive = rivals.filter((p) => p.alive);
    const keep = alive.find((p) => p.slot === lastTarget) || alive[0];
    if (keep && (tab === 'me' || !alive.some((p) => p.slot === tab))) tab = keep.slot;
    vibrate([60, 40, 60]);
  }
  if (!d.myTurn && wasMyTurn && !d.pending) tab = 'me';
  if (d.pending && d.pending.to === d.me && !d.myTurn) tab = 'me';
  if (!d.myTurn) aim = null;
  if (aim && (aim.to !== tab)) aim = null;

  $('#b-left').textContent = mine ? '🚢 ' + mine.left.length + ' de ' + d.lens.length : '';
  const tb = $('#b-turn');
  tb.style.setProperty('--tc', d.turnColor);
  tb.classList.toggle('mine', d.turn === d.me);
  $('#b-turntext').textContent = d.turn === d.me ? (d.pending ? '🚀 ¡Disparo en camino!' : '🎯 ¡Tu turno! Elige rival y casilla') : 'Turno de ' + d.turnName;
  const m = $('#b-msg'); m.textContent = d.msg; m.className = 'pmsg ' + d.msgKind;

  // pestañas
  const tabs = $('#tabs'); tabs.innerHTML = '';
  const mk = (key, label, color, dead) => {
    const b = document.createElement('button');
    b.className = 'tab' + (tab === key ? ' on' : '') + (dead ? ' dead' : '');
    b.style.setProperty('--c', color);
    b.textContent = label;
    b.onclick = () => { tab = key; aim = null; vibrate(10); renderBattle(state, state); };
    tabs.append(b);
  };
  mk('me', '🛟 Mi flota', me.color, mine && !mine.alive);
  for (const p of rivals) mk(p.slot, (p.alive ? '' : '☠️ ') + p.name, p.color, !p.alive);

  // tablero
  const n = d.n;
  const box = $('#b-board');
  const fire = $('#firebtn');
  if (tab === 'me' || !rivals.some((p) => p.slot === tab)) {
    tab = 'me';
    const board = mine.board;
    const occ = occupancy(n, d.fleet);
    box.className = 'board';
    drawGrid(box, n, (x, y, c) => {
      const i = y * n + x;
      if (occ[i] >= 0) c.className += shipClass(d.fleet[occ[i]], x, y);
      c.className += stateClass(+board[i]);
      if (d.pending && d.pending.to === d.me && d.pending.x === x && d.pending.y === y) c.className += ' aim';
      if (d.last && d.last.to === d.me && d.last.x === x && d.last.y === y) c.className += d.last.hit ? ' boom' : ' splash';
    });
    $('#b-hint').textContent = !mine.alive ? '☠️ Hundieron toda tu flota. Sigue mirando la batalla.' : d.myTurn ? 'Elige un rival arriba para disparar.' : 'Así va tu flota. Los demás no la ven.';
    fire.classList.add('hidden');
  } else {
    const r = rivals.find((p) => p.slot === tab);
    const canShoot = d.myTurn && r.alive;
    box.className = 'board' + (canShoot ? ' shoot' : '');
    box.style.setProperty('--rc', r.color);
    drawGrid(box, n, (x, y, c) => {
      const i = y * n + x, v = +r.board[i];
      c.className += stateClass(v);
      if (v === SUNK) { const s = r.sunkShips.find((s) => shipCells(s).some(([sx, sy]) => sx === x && sy === y)); if (s) c.className += shipClass(s, x, y); }
      if (r.fleet) { const occ = occupancy(n, r.fleet); if (occ[i] >= 0 && v !== SUNK) c.className += ' reveal'; }
      if (aim && aim.x === x && aim.y === y) c.className += ' aim';
      if (d.pending && d.pending.to === r.slot && d.pending.x === x && d.pending.y === y) c.className += ' aim';
      if (d.last && d.last.to === r.slot && d.last.x === x && d.last.y === y) c.className += d.last.hit ? ' boom' : ' splash';
      if (canShoot && !v) c.onclick = () => { aim = { to: r.slot, x, y }; vibrate(12); renderBattle(state, state); };
    });
    $('#b-hint').textContent = !r.alive ? '☠️ La flota de ' + r.name + ' ya está hundida.' :
      canShoot ? (aim ? '' : 'Toca una casilla del mar de ' + r.name + ' para apuntar.') :
      'Mar de ' + r.name + ' · le quedan ' + r.left.length + ' barcos.';
    fire.classList.toggle('hidden', !canShoot || !aim);
    if (aim) fire.textContent = '🚀 ¡Fuego en ' + COLS[aim.x] + (aim.y + 1) + '!';
  }

  // tiempo
  clearInterval(timerI);
  limit = d.limit; deadline = performance.now() + d.left;
  const bar = $('#b-tbar');
  const tick = () => { bar.style.width = limit && d.left ? (100 * Math.max(0, deadline - performance.now()) / (limit * 1000)) + '%' : '0%'; };
  tick();
  if (limit && d.left) timerI = setInterval(tick, 200);
}

$('#firebtn').addEventListener('click', () => {
  if (!state || !state.myTurn || !aim) return;
  vibrate([30, 30, 120]);
  lastTarget = aim.to;
  send({ t: 'fire', to: aim.to, x: aim.x, y: aim.y });
  $('#firebtn').classList.add('hidden');
  aim = null;
});

function renderEnd(d) {
  show('end');
  myFleet = null;
  clearInterval(timerI);
  const won = d.winner === d.me;
  const w = d.ranking.find((r) => r.slot === d.winner);
  $('#e-title').textContent = won ? '🏆 ¡Ganaste la batalla!' : '⚓ ¡' + (w ? w.name : '') + ' gana la batalla!';
  const ol = $('#e-list'); ol.innerHTML = '';
  d.ranking.forEach((r, i) => {
    const li = document.createElement('li'); li.style.setProperty('--c', r.color);
    if (r.slot === d.me) li.classList.add('me');
    const nm = document.createElement('span'); nm.textContent = ['🥇', '🥈', '🥉', '4º'][i] + ' ' + r.name;
    const b = document.createElement('b');
    const acc = r.shots ? Math.round(100 * r.hits / r.shots) : 0;
    b.textContent = `${r.hits} 💥 · ${r.sinks} ☠️ · ${acc}%`;
    li.append(nm, b);
    ol.append(li);
  });
  $('#e-leader').classList.toggle('hidden', !d.leader);
  $('#e-wait').classList.toggle('hidden', d.leader);
}

// mantener viva la conexión
setInterval(() => send({ t: 'ping', ts: Date.now() }), 5000);
