// Reglas compartidas de Batalla Naval: tableros, flotas, validación y la computadora.

// Tamaño del tablero -> largos de los barcos de la flota.
export const FLEETS = {
  8: [4, 3, 3, 2],
  10: [5, 4, 3, 3, 2],
};
export const SHIP_NAMES = { 5: 'Portaaviones', 4: 'Acorazado', 3: 'Crucero', 2: 'Lancha' };
export const COLS = 'ABCDEFGHIJ';

// Estados de una casilla vista por los demás.
export const UNKNOWN = 0, MISS = 1, HIT = 2, SUNK = 3;

export function coord(n, x, y) { return COLS[x] + (y + 1); }

// Un barco es { x, y, len, h } con h = true si va en horizontal.
export function shipCells(s) {
  const out = [];
  for (let i = 0; i < s.len; i++) out.push(s.h ? [s.x + i, s.y] : [s.x, s.y + i]);
  return out;
}

export function fits(n, s) {
  return s.x >= 0 && s.y >= 0 && (s.h ? s.x + s.len <= n && s.y < n : s.y + s.len <= n && s.x < n);
}

// Cuadrícula n*n con el índice del barco en cada casilla (-1 = agua).
export function occupancy(n, ships, skip = -1) {
  const g = new Array(n * n).fill(-1);
  ships.forEach((s, i) => { if (i === skip) return; for (const [x, y] of shipCells(s)) g[y * n + x] = i; });
  return g;
}

export function canPlace(n, ships, idx, s) {
  if (!fits(n, s)) return false;
  const g = occupancy(n, ships, idx);
  return shipCells(s).every(([x, y]) => g[y * n + x] === -1);
}

// Valida una flota recibida desde un teléfono.
export function validFleet(n, ships) {
  const lens = FLEETS[n];
  if (!Array.isArray(ships) || ships.length !== lens.length) return false;
  const clean = [];
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s || typeof s !== 'object') return false;
    const c = { x: s.x | 0, y: s.y | 0, len: lens[i], h: !!s.h };
    if (s.len !== lens[i] || !fits(n, c)) return false;
    clean.push(c);
  }
  const g = new Array(n * n).fill(0);
  for (const s of clean) for (const [x, y] of shipCells(s)) { if (g[y * n + x]) return false; g[y * n + x] = 1; }
  return clean;
}

export function randomFleet(n) {
  for (;;) {
    const ships = [];
    let ok = true;
    for (const len of FLEETS[n]) {
      let placed = false;
      for (let t = 0; t < 200 && !placed; t++) {
        const s = { x: Math.floor(Math.random() * n), y: Math.floor(Math.random() * n), len, h: Math.random() < 0.5 };
        if (canPlace(n, [...ships, s], ships.length, s)) { ships.push(s); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return ships;
  }
}

// ---------- computadora ----------
// board: arreglo n*n con UNKNOWN / MISS / HIT / SUNK; left: largos de los barcos que aún flotan.
// Devuelve la casilla con más probabilidad de tener un barco.
export function botPick(n, board, left) {
  const heat = new Array(n * n).fill(0);
  const hasHits = board.some((v) => v === HIT);
  for (const len of left) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (const h of [true, false]) {
      const s = { x, y, len, h };
      if (!fits(n, s)) continue;
      const cells = shipCells(s);
      let blocked = false, hits = 0;
      for (const [cx, cy] of cells) {
        const v = board[cy * n + cx];
        if (v === MISS || v === SUNK) { blocked = true; break; }
        if (v === HIT) hits++;
      }
      if (blocked) continue;
      // si ya hay impactos sin hundir, favorecemos mucho las posiciones que pasan por ellos
      const w = hasHits ? (hits ? 1 + hits * 30 : 0.02) : 1;
      for (const [cx, cy] of cells) if (board[cy * n + cx] === UNKNOWN) heat[cy * n + cx] += w;
    }
  }
  let best = -1, bestV = -1;
  for (let i = 0; i < n * n; i++) {
    if (board[i] !== UNKNOWN) continue;
    const v = heat[i] + Math.random() * 0.5; // algo de azar para que no juegue siempre igual
    if (v > bestV) { bestV = v; best = i; }
  }
  return best < 0 ? null : { x: best % n, y: Math.floor(best / n) };
}
