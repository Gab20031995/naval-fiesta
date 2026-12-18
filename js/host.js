// Pantalla principal (anfitrión): sala, conexión con los teléfonos y la batalla naval por turnos.
import { FLEETS, SHIP_NAMES, UNKNOWN, MISS, HIT, SUNK, coord, shipCells, occupancy, validFleet, randomFleet, botPick } from './naval.js';
import { PEER_PREFIX, COLORS, makeCode, peerOptions, LOCAL_PEER } from './net.js';

const $ = (s) => document.querySelector(s);
const SIZE_OPTIONS = [8, 10];
const TIME_OPTIONS = [20, 30, 45, 0]; // 0 = sin límite
const BOT_NAMES = ['Capitán Bot', 'Almirante Bot', 'Pirata Bot', 'Marinero Bot'];
const SHOT_DELAY = 1100; // suspenso entre el disparo y el resultado

// ---------- estado ----------
const options = { size: 1, extra: true, time: 1 };
const slots = [null, null, null, null];
let mode = 'lobby'; // lobby | place | battle | final
let game = null;

// ---------- sonido ----------
let actx = null;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function beep(freq, dur = 0.15, type = 'square', vol = 0.1, delay = 0, slide = 0) {
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  const t = a.currentTime + delay;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur);
}
function noise(dur = 0.6, vol = 0.3, freq = 800, delay = 0) {
  const a = audio(); if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = a.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination); src.start(a.currentTime + delay);
}
const sfx = {
  join: () => beep(880, 0.1, 'triangle'),
  fire: () => beep(1400, 0.9, 'sine', 0.06, 0, 200),
  splash: () => noise(0.5, 0.25, 1800),
  boom: () => { noise(0.9, 0.5, 500); beep(90, 0.5, 'sawtooth', 0.12, 0, 40); },
  sunk: () => { noise(1.4, 0.55, 350); [392, 330, 262].forEach((f, i) => beep(f, 0.3, 'triangle', 0.1, 0.4 + i * 0.18)); },
  tick: () => beep(1200, 0.04, 'square', 0.04),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => beep(f, 0.25, 'triangle', 0.13, i * 0.14)),
};
window.addEventListener('pointerdown', audio);
window.addEventListener('keydown', audio);

// ---------- red (PeerJS) ----------
let peer = null;
let roomCode = sessionStorage.getItem('nf-room') || makeCode();

function controllerUrl() {
  const u = new URL('control.html', location.href);
  u.search = '?sala=' + roomCode + (LOCAL_PEER ? '&nfpeer=' + LOCAL_PEER : '');
  u.hash = '';
  return u.toString();
}

function showJoinInfo() {
  $('#code').textContent = roomCode;
  const url = controllerUrl();
  $('#joinurl').textContent = url.replace(/^https?:\/\//, '');
  const qr = qrcode(0, 'M');
  qr.addData(url); qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

function startPeer() {
  const ns = $('#netstatus');
  ns.textContent = 'Conectando con el servidor…'; ns.classList.remove('err');
  peer = new Peer(PEER_PREFIX + roomCode, peerOptions());
  peer.on('open', () => {
    sessionStorage.setItem('nf-room', roomCode);
    showJoinInfo();
    ns.textContent = 'Listo. Esperando jugadores.';
  });
  peer.on('connection', onConnection);
  peer.on('disconnected', () => { ns.textContent = 'Reconectando…'; setTimeout(() => { if (peer && !peer.destroyed) peer.reconnect(); }, 1000); });
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') { peer.destroy(); roomCode = makeCode(); startPeer(); return; }
    if (e.type === 'peer-unavailable') return;
    console.warn('peer error', e.type, e);
    ns.textContent = 'Problema de conexión (' + e.type + '). Reintentando…'; ns.classList.add('err');
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
      setTimeout(() => { if (peer.destroyed || peer.disconnected) { peer.destroy(); startPeer(); } }, 3000);
    }
  });
}

function send(p, msg) { if (p && p.conn && p.conn.open) { try { p.conn.send(msg); } catch { /* ignorar */ } } }

function onConnection(conn) {
  let player = null;
  conn.on('data', (d) => {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'join') {
      const token = String(d.token || '').slice(0, 40);
      const name = String(d.name || '').trim().slice(0, 12) || null;
      let p = slots.find((s) => s && s.kind === 'phone' && token && s.token === token);
      if (p) { // reconexión
        if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch { /* */ } }
        p.conn = conn; p.connected = true; if (name) p.name = name;
      } else {
        if (mode !== 'lobby') { conn.send({ t: 'busy' }); setTimeout(() => conn.close(), 500); return; }
        const free = slots.findIndex((s) => !s);
        if (free < 0) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 500); return; }
        p = newPlayer(free, 'phone', name || 'Jugador ' + (free + 1));
        Object.assign(p, { conn, token, connected: true });
        slots[free] = p;
        sfx.join();
      }
      player = p;
      send(p, { t: 'welcome', slot: p.slot, name: p.name, color: p.color });
      refreshAll();
      return;
    }
    if (!player || slots[player.slot] !== player) return;
    const lead = isLeader(player);
    switch (d.t) {
      case 'fleet': setFleet(player, d.ships); break;
      case 'unready': if (mode === 'place') { player.ready = false; refreshAll(); } break;
      case 'fire': fire(player.slot, d.to | 0, d.x | 0, d.y | 0); break;
      case 'start': if (lead && mode === 'lobby') startGame(); break;
      case 'addbot': if (lead && mode === 'lobby') addBot(); break;
      case 'again': if (lead && mode === 'final') startGame(); break;
      case 'lobby': if (lead && (mode === 'final' || mode === 'place')) toLobby(); break;
      case 'opt': if (lead && mode === 'lobby') cycleOption(d.k, d.dir === -1 ? -1 : 1); break;
      case 'ping': send(player, { t: 'pong', ts: d.ts }); break;
    }
  });
  conn.on('close', () => {
    if (!player || slots[player.slot] !== player || player.conn !== conn) return;
    player.connected = false;
    if (mode === 'lobby') slots[player.slot] = null;
    else if (mode === 'battle' && game.turn === player.slot) {
      // si se desconecta en su turno, esperamos un momento y pasamos el turno
      setTimeout(() => {
        if (mode === 'battle' && game.turn === player.slot && !player.connected && !game.pending) {
          say(player.name + ' se desconectó. Turno de ' + nextName() + '.'); passTurn();
        }
      }, 8000);
    }
    refreshAll();
  });
}

function newPlayer(slot, kind, name) {
  return { slot, kind, name, color: COLORS[slot].hex, connected: kind === 'bot', wins: 0 };
}
function present() { return slots.filter(Boolean); }
function active(p) { return p && (p.kind === 'bot' || p.connected); }
function leader() { return slots.find((s) => s && s.kind === 'phone' && s.connected) || null; }
function isLeader(p) { return leader() === p; }
function addBot() {
  const free = slots.findIndex((s) => !s);
  if (free < 0 || mode !== 'lobby') return;
  const used = present().map((p) => p.name);
  slots[free] = newPlayer(free, 'bot', BOT_NAMES.find((n) => !used.includes(n)) || 'Bot');
  sfx.join();
  refreshAll();
}

// ---------- opciones de la sala ----------
function sizeLabel() { const n = SIZE_OPTIONS[options.size]; return n + '×' + n + ' · ' + FLEETS[n].length + ' barcos'; }
function extraLabel() { return options.extra ? 'Disparas otra vez' : 'Pasa el turno'; }
function timeLabel() { const t = TIME_OPTIONS[options.time]; return t ? t + ' s' : 'Sin límite'; }
function cycleOption(k, dir) {
  if (k === 'size') options.size = (options.size + dir + SIZE_OPTIONS.length) % SIZE_OPTIONS.length;
  else if (k === 'extra') options.extra = !options.extra;
  else if (k === 'time') options.time = (options.time + dir + TIME_OPTIONS.length) % TIME_OPTIONS.length;
  else return;
  refreshAll();
}
$('#opt-size').addEventListener('click', () => cycleOption('size', 1));
$('#opt-extra').addEventListener('click', () => cycleOption('extra', 1));
$('#opt-time').addEventListener('click', () => cycleOption('time', 1));
$('#start').addEventListener('click', () => { if (mode === 'lobby') startGame(); });
$('#add-bot').addEventListener('click', addBot);
$('#force').addEventListener('click', () => { if (mode !== 'place') return; for (const p of present()) p.ready = true; startBattle(); });
$('#place-lobby').addEventListener('click', () => toLobby());
$('#again').addEventListener('click', () => { if (mode === 'final') startGame(); });
$('#tolobby').addEventListener('click', () => toLobby());

function renderLobby() {
  const box = $('#slots'); box.innerHTML = '';
  slots.forEach((p, i) => {
    const el = document.createElement('div');
    el.className = 'slot' + (p ? '' : ' empty') + (p && !active(p) ? ' off' : '');
    el.style.setProperty('--c', COLORS[i].hex);
    const n = document.createElement('b'); n.textContent = p ? p.name : 'Libre';
    const s = document.createElement('small');
    s.textContent = p ? (p.kind === 'bot' ? '🤖 computadora' : (p.connected ? '📱 conectado' : 'desconectado')) + (isLeader(p) ? ' · líder' : '') + (p.wins ? ' · 🏆 ' + p.wins : '') : 'Esperando…';
    el.append(n, s);
    if (p && p.kind === 'bot') {
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.title = 'Quitar';
      x.onclick = () => { slots[i] = null; refreshAll(); };
      el.append(x);
    }
    box.append(el);
  });
  $('#opt-size').textContent = sizeLabel();
  $('#opt-extra').textContent = extraLabel();
  $('#opt-time').textContent = timeLabel();
  const n = present().length;
  $('#start').disabled = n < 2;
  $('#start').textContent = n >= 2 ? '¡Zarpar! (' + n + ' jugadores)' : n === 1 ? 'Falta 1 jugador más…' : 'Esperando jugadores…';
  $('#add-bot').disabled = n >= 4;
}

// ---------- partida ----------
function startGame() {
  if (present().length < 2) return;
  stopTimer();
  hideOverlays();
  const n = SIZE_OPTIONS[options.size];
  game = { n, lens: FLEETS[n], extra: options.extra, timeLimit: TIME_OPTIONS[options.time], turn: -1, pending: null, last: null, out: [], winner: null, msg: '', msgKind: '' };
  for (const p of present()) {
    p.fleet = randomFleet(n);
    p.ready = p.kind === 'bot';
    p.shots = new Array(n * n).fill(0); // disparos recibidos: 0 = no, 1 = sí
    p.shotBy = new Array(n * n).fill(-1);
    p.sunk = p.fleet.map(() => false);
    p.alive = true;
    p.stats = { shots: 0, hits: 0, sinks: 0 };
  }
  mode = 'place';
  showScreen('place');
  refreshAll();
}

function setFleet(p, ships) {
  if (mode !== 'place' || !game) return;
  const ok = validFleet(game.n, ships);
  if (!ok) { send(p, { t: 'bad-fleet' }); return; }
  p.fleet = ok;
  p.sunk = ok.map(() => false);
  p.ready = true;
  sfx.join();
  refreshAll();
  if (present().every((s) => s.ready)) setTimeout(() => { if (mode === 'place' && present().every((s) => s.ready)) startBattle(); }, 900);
}

function startBattle() {
  if (mode !== 'place') return;
  mode = 'battle';
  const alive = present();
  game.turn = alive[Math.floor(Math.random() * alive.length)].slot;
  say('¡Comienza la batalla! Abre fuego ' + slots[game.turn].name + '.');
  showScreen('game');
  resetTimer();
  refreshAll();
  buzz(game.turn);
  maybeBot();
}

function alivePlayers() { return present().filter((p) => p.alive); }
function nextSlot(from) {
  for (let k = 1; k <= 4; k++) { const s = (from + k) % 4; const p = slots[s]; if (p && p.alive) return s; }
  return from;
}
function nextName() { const s = slots[nextSlot(game.turn)]; return s ? s.name : ''; }

function passTurn() {
  game.turn = nextSlot(game.turn);
  resetTimer();
  refreshAll();
  buzz(game.turn);
  maybeBot();
}

// Tablero de un jugador tal como lo ven los demás.
function publicBoard(p) {
  const n = game.n;
  const occ = occupancy(n, p.fleet);
  const b = new Array(n * n).fill(UNKNOWN);
  for (let i = 0; i < n * n; i++) {
    if (!p.shots[i]) continue;
    b[i] = occ[i] < 0 ? MISS : (p.sunk[occ[i]] ? SUNK : HIT);
  }
  return b;
}
function shipsLeft(p) { return p.fleet.filter((_, i) => !p.sunk[i]).map((s) => s.len); }

function fire(slot, to, x, y) {
  if (mode !== 'battle' || game.turn !== slot || game.pending) return;
  const a = slots[slot], b = slots[to];
  const n = game.n;
  if (!b || to === slot || !b.alive || x < 0 || y < 0 || x >= n || y >= n || b.shots[y * n + x]) return;
  stopTimer();
  game.pending = { from: slot, to, x, y };
  a.stats.shots++;
  sfx.fire();
  say(`${a.name} dispara a ${b.name} en ${coord(n, x, y)}…`);
  refreshAll();
  setTimeout(() => resolveShot(), SHOT_DELAY);
}

function resolveShot() {
  const { from, to, x, y } = game.pending;
  const a = slots[from], b = slots[to];
  const n = game.n, i = y * n + x;
  game.pending = null;
  b.shots[i] = 1; b.shotBy[i] = from;
  const ship = occupancy(n, b.fleet)[i];
  game.last = { to, x, y, hit: ship >= 0, sunk: false };
  if (ship < 0) {
    sfx.splash();
    say(`💦 ¡Agua! ${coord(n, x, y)} en el mar de ${b.name}. Turno de ${nextName()}.`, 'bad');
    passTurn();
    return;
  }
  a.stats.hits++;
  const s = b.fleet[ship];
  if (shipCells(s).every(([cx, cy]) => b.shots[cy * n + cx])) {
    b.sunk[ship] = true;
    a.stats.sinks++;
    game.last.sunk = true;
    sfx.sunk();
    if (b.sunk.every(Boolean)) {
      b.alive = false;
      game.out.push(to);
      buzz(to);
      if (alivePlayers().length <= 1) { endGame(from, `💥 ¡${a.name} hundió la última nave de ${b.name}!`); return; }
      say(`☠️ ¡${a.name} hundió el ${SHIP_NAMES[s.len].toLowerCase()} de ${b.name} y lo dejó fuera de la batalla!` + afterHit(), 'good');
    } else {
      say(`🔥 ¡Hundido! ${a.name} hundió el ${SHIP_NAMES[s.len].toLowerCase()} de ${b.name}.` + afterHit(), 'good');
    }
  } else {
    sfx.boom();
    buzz(to, [200]);
    say(`💥 ¡Impacto de ${a.name} en ${coord(n, x, y)}!` + afterHit(), 'good');
  }
  if (game.extra) { resetTimer(); refreshAll(); maybeBot(); } else passTurn();
}
function afterHit() { return game.extra ? ' Dispara otra vez.' : ' Turno de ' + nextName() + '.'; }

function endGame(winnerSlot, text) {
  stopTimer();
  game.winner = winnerSlot;
  slots[winnerSlot].wins++;
  mode = 'final';
  sfx.win();
  say(text + ` ¡${slots[winnerSlot].name} gana la batalla!`, 'good');
  refreshAll();
  clearTimeout(game.overlayT);
  game.overlayT = setTimeout(() => { if (mode === 'final') { renderFinal(); $('#final').classList.remove('hidden'); } }, 3000);
}

function toLobby() {
  stopTimer();
  mode = 'lobby';
  hideOverlays();
  game = null;
  for (let i = 0; i < 4; i++) if (slots[i] && slots[i].kind === 'phone' && !slots[i].connected) slots[i] = null;
  showScreen('lobby');
  refreshAll();
}
function hideOverlays() { $('#final').classList.add('hidden'); if (game) clearTimeout(game.overlayT); }

function ranking() {
  if (!game) return [];
  const order = [];
  if (game.winner !== null) order.push(game.winner);
  for (const p of alivePlayers()) if (!order.includes(p.slot)) order.push(p.slot);
  for (const s of game.out.slice().reverse()) if (!order.includes(s)) order.push(s);
  return order.map((s) => slots[s]).filter(Boolean).map((p) => ({
    slot: p.slot, name: p.name, color: p.color, alive: p.alive, wins: p.wins,
    shots: p.stats.shots, hits: p.stats.hits, sinks: p.stats.sinks,
  }));
}

// ---------- computadora ----------
let botT = null;
function maybeBot() {
  clearTimeout(botT);
  if (mode !== 'battle' || game.pending) return;
  const p = slots[game.turn];
  if (!p || p.kind !== 'bot') return;
  const turnAt = game.turn;
  botT = setTimeout(() => {
    if (mode !== 'battle' || game.turn !== turnAt || game.pending) return;
    // prefiere rematar a quien ya tiene impactos sin hundir; si no, ataca a un rival al azar
    const rivals = alivePlayers().filter((r) => r.slot !== p.slot);
    const wounded = rivals.filter((r) => publicBoard(r).includes(HIT));
    const pool = wounded.length ? wounded : rivals;
    const target = pool[Math.floor(Math.random() * pool.length)];
    const pick = botPick(game.n, publicBoard(target), shipsLeft(target));
    if (pick) fire(p.slot, target.slot, pick.x, pick.y);
  }, 1300 + Math.random() * 700);
}

// ---------- temporizador de turno ----------
let timerI = null;
function resetTimer() {
  stopTimer();
  if (!game.timeLimit || slots[game.turn]?.kind === 'bot') { game.deadline = 0; return; }
  game.deadline = performance.now() + game.timeLimit * 1000;
  let lastSec = null;
  timerI = setInterval(() => {
    const left = game.deadline - performance.now();
    const sec = Math.ceil(left / 1000);
    if (sec !== lastSec && sec <= 5 && sec > 0) sfx.tick();
    lastSec = sec;
    renderTimer();
    if (left <= 0 && mode === 'battle' && !game.pending) {
      say(`⏰ Se acabó el tiempo de ${slots[game.turn].name}. Turno de ${nextName()}.`, 'bad');
      passTurn();
    }
  }, 200);
}
function stopTimer() { clearInterval(timerI); timerI = null; if (game) game.deadline = 0; }
function timeLeft() { return game && game.deadline ? Math.max(0, game.deadline - performance.now()) : 0; }
function renderTimer() {
  const bar = $('#tbar');
  bar.style.width = game && game.deadline ? (100 * timeLeft() / (game.timeLimit * 1000)) + '%' : '0%';
}

// ---------- pantalla ----------
function say(text, kind = '') { if (game) { game.msg = text; game.msgKind = kind; } }

function renderPlace() {
  const n = game.n;
  $('#fleetinfo').textContent = `Tablero ${n}×${n} · Flota: ` + game.lens.map((l) => SHIP_NAMES[l] + ' (' + l + ')').join(', ');
  const box = $('#place-list'); box.innerHTML = '';
  for (const p of present()) {
    const el = document.createElement('div');
    el.className = 'pl' + (p.ready ? ' ready' : '') + (active(p) ? '' : ' off');
    el.style.setProperty('--c', p.color);
    const b = document.createElement('b'); b.textContent = p.name;
    const s = document.createElement('span');
    s.textContent = p.ready ? '✅ ¡Listo!' : (active(p) ? '⏳ Acomodando barcos…' : '📵 desconectado');
    el.append(b, s);
    box.append(el);
  }
}

function boardEl(p) {
  const n = game.n;
  const wrap = document.createElement('div');
  const isTarget = game.pending && game.pending.to === p.slot;
  wrap.className = 'bpanel' + (p.alive ? '' : ' dead') + (mode === 'battle' && game.turn === p.slot ? ' shooter' : '') + (isTarget ? ' target' : '') + (game.winner === p.slot ? ' won' : '');
  wrap.style.setProperty('--c', p.color);
  const head = document.createElement('div'); head.className = 'bhead';
  const nm = document.createElement('b'); nm.textContent = p.name + (p.kind === 'bot' ? ' 🤖' : '') + (active(p) ? '' : ' 📵');
  const fl = document.createElement('div'); fl.className = 'fleet';
  p.fleet.slice().map((s, i) => ({ len: s.len, sunk: p.sunk[i] })).sort((a, b) => b.len - a.len).forEach((s) => {
    const sh = document.createElement('i'); sh.className = 'mini-ship' + (s.sunk ? ' sunk' : ''); sh.style.setProperty('--l', s.len);
    sh.title = SHIP_NAMES[s.len]; fl.append(sh);
  });
  const tag = document.createElement('small');
  tag.textContent = !p.alive ? '☠️ HUNDIDO' : game.winner === p.slot ? '🏆 GANADOR' : mode === 'battle' && game.turn === p.slot ? '🎯 DISPARANDO' : '';
  head.append(nm, fl, tag);
  const g = document.createElement('div'); g.className = 'grid'; g.style.setProperty('--n', n);
  const pb = publicBoard(p);
  const occ = occupancy(n, p.fleet);
  const reveal = mode === 'final';
  g.append(document.createElement('span'));
  for (let x = 0; x < n; x++) { const c = document.createElement('span'); c.className = 'lab'; c.textContent = 'ABCDEFGHIJ'[x]; g.append(c); }
  for (let y = 0; y < n; y++) {
    const l = document.createElement('span'); l.className = 'lab'; l.textContent = y + 1; g.append(l);
    for (let x = 0; x < n; x++) {
      const i = y * n + x, v = pb[i];
      const c = document.createElement('span');
      let cls = 'c';
      if (v === MISS) cls += ' miss';
      else if (v === HIT) cls += ' hit';
      else if (v === SUNK) cls += ' sunk';
      if ((v === SUNK || reveal) && occ[i] >= 0) cls += ' ship' + shipEdges(p.fleet[occ[i]], x, y);
      if (isTarget && game.pending.x === x && game.pending.y === y) cls += ' aim';
      if (game.last && game.last.to === p.slot && game.last.x === x && game.last.y === y) cls += game.last.hit ? ' boom' : ' splash';
      if (p.shotBy[i] >= 0 && v !== MISS) c.style.setProperty('--by', slots[p.shotBy[i]]?.color || '#fff');
      c.className = cls;
      g.append(c);
    }
  }
  wrap.append(head, g);
  return wrap;
}
function shipEdges(s, x, y) {
  if (s.len === 1) return ' solo';
  const first = s.h ? x === s.x : y === s.y;
  const lastC = s.h ? x === s.x + s.len - 1 : y === s.y + s.len - 1;
  return (s.h ? ' sh' : ' sv') + (first ? ' s0' : lastC ? ' s1' : '');
}

function layoutBoards() {
  const box = $('#boards');
  if (!game || box.classList.contains('hidden')) return;
  const k = present().length;
  const W = box.clientWidth, H = box.clientHeight;
  const n = game.n;
  // probamos acomodar los tableros en una fila o en cuadrícula de 2 y usamos el que deje casillas más grandes
  const fit = (cols) => {
    const rows = Math.ceil(k / cols);
    const perW = (W - 40 - 36 * (cols - 1)) / cols - 34 - 2 * n;
    const perH = (H - 34 - 18 * (rows - 1)) / rows - 34 - 64 - 2 * n;
    return Math.floor(Math.min(perW, perH) / (n + 1));
  };
  const cols = k > 2 && fit(2) >= fit(k) * 0.9 ? 2 : k;
  const cell = fit(cols);
  box.style.setProperty('--cell', Math.max(14, cell) + 'px');
  box.style.gridTemplateColumns = `repeat(${cols}, auto)`;
}
window.addEventListener('resize', layoutBoards);

function renderGame() {
  const cur = slots[game.turn];
  const tb = $('#turnbox');
  tb.style.setProperty('--tc', cur ? cur.color : '#fff');
  $('#turntext').textContent = mode === 'final' ? '🏆 ' + slots[game.winner].name + ' gana' : cur ? '🎯 Turno de ' + cur.name : '';
  const m = $('#msg');
  if (m.textContent !== (game.msg || '')) { m.textContent = game.msg || ''; m.style.animation = 'none'; void m.offsetWidth; m.style.animation = ''; }
  m.className = 'msg ' + (game.msgKind || '');
  const box = $('#boards'); box.innerHTML = '';
  for (const p of present()) box.append(boardEl(p));
  layoutBoards();
  renderTimer();
}

function renderFinal() {
  const w = slots[game.winner];
  $('#f-title').textContent = '🏆 ¡' + w.name + ' domina los mares!';
  const ol = $('#f-list'); ol.innerHTML = '';
  ranking().forEach((r, i) => {
    const li = document.createElement('li'); li.style.setProperty('--c', r.color);
    li.append(document.createTextNode(['🥇', '🥈', '🥉', '4º'][i] + ' ' + r.name));
    const s = document.createElement('b');
    const acc = r.shots ? Math.round(100 * r.hits / r.shots) : 0;
    s.textContent = `${r.hits} impactos · ${r.sinks} hundidos · ${acc}% puntería`;
    li.append(s);
    ol.append(li);
  });
}

// ---------- sincronización con los teléfonos ----------
function lobbyInfo(p) {
  return {
    t: 'lobby', mode, leader: isLeader(p),
    players: present().map((s) => ({ name: s.name, color: s.color, on: active(s), bot: s.kind === 'bot', wins: s.wins })),
    size: sizeLabel(), extra: extraLabel(), time: timeLabel(),
  };
}
function gameInfo(p) {
  const cur = slots[game.turn];
  return {
    t: 'game', mode, leader: isLeader(p), me: p.slot, n: game.n, lens: game.lens,
    fleet: p.fleet, ready: p.ready, alive: p.alive,
    players: present().map((s) => ({
      slot: s.slot, name: s.name, color: s.color, alive: s.alive, ready: s.ready, on: active(s), bot: s.kind === 'bot',
      board: game.turn >= 0 ? publicBoard(s).join('') : '',
      sunkShips: s.fleet.filter((_, i) => s.sunk[i]),
      left: shipsLeft(s),
      fleet: mode === 'final' ? s.fleet : null,
    })),
    turn: game.turn, turnName: cur ? cur.name : '', turnColor: cur ? cur.color : '#fff',
    myTurn: mode === 'battle' && game.turn === p.slot && !game.pending,
    pending: game.pending, last: game.last,
    left: Math.round(timeLeft()), limit: game.timeLimit,
    msg: game.msg || '', msgKind: game.msgKind || '',
    winner: game.winner, ranking: mode === 'final' ? ranking() : null,
  };
}
function syncPhones() {
  for (const p of slots) {
    if (!p || p.kind !== 'phone') continue;
    send(p, mode === 'lobby' ? lobbyInfo(p) : gameInfo(p));
  }
}
function buzz(slot, pattern) { const p = slots[slot]; if (p && p.kind === 'phone') send(p, { t: 'buzz', p: pattern || [80, 60, 80] }); }

function refreshAll() {
  if (mode === 'lobby') renderLobby();
  else if (mode === 'place') renderPlace();
  else renderGame();
  if (mode === 'final' && !$('#final').classList.contains('hidden')) renderFinal();
  syncPhones();
}

function showScreen(id) {
  $('#lobby').classList.toggle('hidden', id !== 'lobby');
  $('#place').classList.toggle('hidden', id !== 'place');
  $('#game').classList.toggle('hidden', id !== 'game');
}

$('#fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
});

// para pruebas automáticas
window.__nf = { get mode() { return mode; }, get game() { return game; }, slots, addBot, startGame, startBattle, fire };

renderLobby();
startPeer();
