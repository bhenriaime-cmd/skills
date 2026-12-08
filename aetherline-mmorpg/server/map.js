// Génération procédurale (déterministe) de la carte d'un étage.
//
// Tuiles :
//   '.' herbe   ',' chemin   '*' fleurs   '_' sol de ville   '=' sol d'arène
//   'T' arbre   '~' eau      'R' rocher   '#' mur            'G' portail vers l'étage suivant
//   'C' cristal de téléportation (ville)   'M' marchand (ville)

const { TILE } = require('./data');

const W = 96;
const H = 72;
const BLOCKING = new Set(['T', '~', 'R', '#', 'C', 'M']);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateFloorMap(floorNum, seed) {
  const rnd = mulberry32(seed);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const g = [];
  for (let y = 0; y < H; y++) g.push(new Array(W).fill('.'));
  const inB = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const set = (x, y, c) => { if (inB(x, y)) g[y][x] = c; };

  const blob = (cx, cy, r, c, density) => {
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= r && rnd() < density * (1 - d / (r + 1)) + 0.25) set(x, y, c);
      }
  };

  // Forêts, étangs, rochers, fleurs
  for (let i = 0; i < 46; i++) blob(ri(0, W - 1), ri(0, H - 1), ri(2, 5), 'T', 0.9);
  for (let i = 0; i < 7; i++) blob(ri(6, W - 7), ri(6, H - 7), ri(2, 4), '~', 1);
  for (let i = 0; i < 70; i++) set(ri(0, W - 1), ri(0, H - 1), 'R');
  for (let i = 0; i < 160; i++) { const x = ri(0, W - 1), y = ri(0, H - 1); if (g[y][x] === '.') g[y][x] = '*'; }

  // Bordure de la carte
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) g[y][x] = 'T';

  const cx = Math.floor(W / 2);

  // Ville (zone sûre) en bas
  const town = { x0: cx - 11, x1: cx + 11, y0: H - 17, y1: H - 4 };
  for (let y = town.y0 - 2; y <= town.y1 + 1; y++)
    for (let x = town.x0 - 2; x <= town.x1 + 2; x++) set(x, y, '.');
  for (let y = town.y0; y <= town.y1; y++)
    for (let x = town.x0; x <= town.x1; x++) {
      const edge = x === town.x0 || x === town.x1 || y === town.y0 || y === town.y1;
      set(x, y, edge ? '#' : '_');
    }
  const tmid = Math.floor((town.y0 + town.y1) / 2);
  for (let d = -1; d <= 1; d++) {
    set(cx + d, town.y0, '_');           // porte nord
    set(town.x0, tmid + d, '_');         // porte ouest
    set(town.x1, tmid + d, '_');         // porte est
  }
  set(cx, tmid, 'C');                    // cristal de téléportation
  set(cx - 6, tmid - 3, 'M');            // marchand

  // Arène du boss en haut
  const arena = { x0: cx - 12, x1: cx + 12, y0: 4, y1: 22 };
  for (let y = arena.y0 - 1; y <= arena.y1 + 2; y++)
    for (let x = arena.x0 - 2; x <= arena.x1 + 2; x++) set(x, y, '.');
  for (let y = arena.y0; y <= arena.y1; y++)
    for (let x = arena.x0; x <= arena.x1; x++) {
      const edge = x === arena.x0 || x === arena.x1 || y === arena.y0 || y === arena.y1;
      set(x, y, edge ? '#' : '=');
    }
  for (let d = -1; d <= 1; d++) {
    set(cx + d, arena.y1, '=');          // entrée de l'arène
    set(cx + d, arena.y0 + 1, 'G');      // portail
  }

  // Chemin sinueux : ville -> points de passage -> arène
  const carve = (x0, y0, x1, y1) => {
    let x = x0, y = y0;
    let guard = 0;
    while ((x !== x1 || y !== y1) && guard++ < 2000) {
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const tx = x + ox, ty = y + oy;
        if (tx > 1 && ty > 1 && tx < W - 2 && ty < H - 2 && !'#_=GCM'.includes(g[ty][tx])) g[ty][tx] = ',';
      }
      if (rnd() < 0.5) x += Math.sign(x1 - x); else y += Math.sign(y1 - y);
      if (rnd() < 0.15) x += rnd() < 0.5 ? -1 : 1;
      x = Math.max(3, Math.min(W - 4, x));
    }
  };
  const wps = [[cx, town.y0 - 1], [ri(14, W - 15), ri(40, 50)], [ri(14, W - 15), ri(28, 36)], [cx, arena.y1 + 1]];
  for (let i = 0; i < wps.length - 1; i++) carve(wps[i][0], wps[i][1], wps[i + 1][0], wps[i + 1][1]);
  carve(town.x0 - 1, tmid, ri(6, 14), ri(30, 50));
  carve(town.x1 + 1, tmid, ri(W - 15, W - 7), ri(30, 50));

  // Tout ce qui n'est pas atteignable depuis la ville devient forêt
  const seen = new Uint8Array(W * H);
  const stack = [[cx, tmid + 2]];
  while (stack.length) {
    const [x, y] = stack.pop();
    if (!inB(x, y) || seen[y * W + x] || BLOCKING.has(g[y][x])) continue;
    seen[y * W + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (!seen[y * W + x] && !BLOCKING.has(g[y][x])) g[y][x] = 'T';

  // Points d'apparition des monstres
  const spawns = [];
  const townC = { x: cx, y: tmid };
  let tries = 0;
  while (spawns.length < 30 && tries++ < 5000) {
    const x = ri(3, W - 4), y = ri(3, H - 4);
    if (!seen[y * W + x] || !'.*,'.includes(g[y][x])) continue;
    if (x >= arena.x0 - 3 && x <= arena.x1 + 3 && y <= arena.y1 + 3) continue;
    const dist = Math.hypot(x - townC.x, y - townC.y);
    if (dist < 15) continue;
    if (spawns.some((s) => Math.hypot(s.tx - x, s.ty - y) < 6)) continue;
    // Plus on s'éloigne de la ville, plus le monstre « fort » est probable.
    const far = Math.min(1, (dist - 15) / 45);
    spawns.push({ tx: x, ty: y, x: (x + 0.5) * TILE, y: (y + 0.5) * TILE, strong: rnd() < 0.2 + far * 0.6 });
  }

  return {
    floor: floorNum, w: W, h: H,
    tiles: g.map((r) => r.join('')),
    town: { x0: town.x0 * TILE, x1: (town.x1 + 1) * TILE, y0: town.y0 * TILE, y1: (town.y1 + 1) * TILE },
    arena: { x0: arena.x0 * TILE, x1: (arena.x1 + 1) * TILE, y0: arena.y0 * TILE, y1: (arena.y1 + 1) * TILE },
    townSpawn: { x: (cx + 0.5) * TILE, y: (tmid + 3.5) * TILE },
    bossSpawn: { x: (cx + 0.5) * TILE, y: ((arena.y0 + arena.y1) / 2) * TILE },
    spawns,
  };
}

function tileAt(map, px, py) {
  const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return '#';
  return map.tiles[ty][tx];
}

function isBlockedAt(map, px, py, r) {
  return (
    BLOCKING.has(tileAt(map, px - r, py - r)) || BLOCKING.has(tileAt(map, px + r, py - r)) ||
    BLOCKING.has(tileAt(map, px - r, py + r)) || BLOCKING.has(tileAt(map, px + r, py + r))
  );
}

// Déplacement avec collision, axe par axe (glisse le long des murs).
function moveWithCollision(map, ent, dx, dy, r) {
  if (dx && !isBlockedAt(map, ent.x + dx, ent.y, r)) ent.x += dx;
  if (dy && !isBlockedAt(map, ent.x, ent.y + dy, r)) ent.y += dy;
}

module.exports = { generateFloorMap, tileAt, isBlockedAt, moveWithCollision, BLOCKING, W, H };
