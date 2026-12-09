import { W, H } from './constants.js';

export const idx = (x, y) => y * W + x;
export const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const xOf = (i) => i % W;
export const yOf = (i) => (i / W) | 0;

// 8 сусідів: спершу ортогональні, потім діагональні
export const N8 = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

// Сітка зберігається як набір типізованих масивів (Structure of Arrays):
// це швидко і легко копіюється для тестів.
export function createGrid(w = W, h = H) {
  const n = w * h;
  return {
    w,
    h,
    terrain: new Uint8Array(n),
    orig: new Uint8Array(n), // місцевість до пожеж (для відновлення лісу)
    elev: new Float32Array(n), // висота, м
    state: new Uint8Array(n), // S.UNBURNED / BURNING / BURNT
    burnLeft: new Float32Array(n),
    fuelMod: new Float32Array(n).fill(1), // <1 після прибирання сухостою
    wet: new Float32Array(n), // додаткова вологість від скидання води
    fireId: new Int16Array(n).fill(-1), // до якої пожежі належить клітинка
    uxo: new Uint8Array(n), // 1 = поле з нерозірваними боєприпасами
    version: 0, // змінюється, коли змінюється місцевість (для перемальовування)
  };
}

export function setTerrain(g, i, t) {
  if (g.terrain[i] !== t) {
    g.terrain[i] = t;
    g.version++;
  }
}

// Відрізок між двома клітинками (алгоритм Брезенхема)
export function lineCells(x0, y0, x1, y1) {
  const out = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    out.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}

// Чотиризв'язний відрізок: без діагональних «дірок», через які проскочить вогонь
export function lineCells4(x0, y0, x1, y1) {
  const raw = lineCells(x0, y0, x1, y1);
  const out = [raw[0]];
  for (let k = 1; k < raw.length; k++) {
    const [px, py] = out[out.length - 1];
    const [x, y] = raw[k];
    if (x !== px && y !== py) out.push([x, py]);
    out.push([x, y]);
  }
  return out;
}
