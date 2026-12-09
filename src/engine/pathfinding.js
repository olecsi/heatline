// Пошук шляху A* на сітці (8 напрямків) і BFS-відстані.
import { W, H } from '../core/constants.js';
import { N8 } from '../core/grid.js';

// Мінімальна бінарна купа за пріоритетом
class Heap {
  constructor() { this.items = []; this.pri = []; }
  get size() { return this.items.length; }
  push(item, p) {
    const a = this.items;
    const q = this.pri;
    a.push(item);
    q.push(p);
    let k = a.length - 1;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (q[parent] <= q[k]) break;
      [a[parent], a[k]] = [a[k], a[parent]];
      [q[parent], q[k]] = [q[k], q[parent]];
      k = parent;
    }
  }
  pop() {
    const a = this.items;
    const q = this.pri;
    const top = a[0];
    const lastI = a.pop();
    const lastP = q.pop();
    if (a.length > 0) {
      a[0] = lastI;
      q[0] = lastP;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < a.length && q[l] < q[m]) m = l;
        if (r < a.length && q[r] < q[m]) m = r;
        if (m === k) break;
        [a[m], a[k]] = [a[k], a[m]];
        [q[m], q[k]] = [q[k], q[m]];
        k = m;
      }
    }
    return top;
  }
}

// costFn(i) → вартість входу в клітинку i (Infinity = непрохідна).
// Повертає { path: [[x,y], ...] без стартової клітинки, cost } або null.
export function astar(sx, sy, tx, ty, costFn, maxNodes = 20000) {
  const start = sy * W + sx;
  const goal = ty * W + tx;
  if (start === goal) return { path: [], cost: 0 };
  if (!Number.isFinite(costFn(goal))) return null;
  const g = new Float32Array(W * H).fill(Infinity);
  const came = new Int32Array(W * H).fill(-1);
  const closed = new Uint8Array(W * H);
  const heap = new Heap();
  // Евристика: октильна відстань × мінімальна вартість (1) — допустима
  const hfn = (x, y) => {
    const dx = Math.abs(x - tx);
    const dy = Math.abs(y - ty);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  g[start] = 0;
  heap.push(start, hfn(sx, sy));
  let expanded = 0;
  while (heap.size > 0) {
    const cur = heap.pop();
    if (cur === goal) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (++expanded > maxNodes) return null;
    const cx = cur % W;
    const cy = (cur / W) | 0;
    for (const [dx, dy] of N8) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (closed[j]) continue;
      const c = costFn(j);
      if (!Number.isFinite(c)) continue;
      const diag = dx !== 0 && dy !== 0;
      // не «зрізаємо кути» між двома непрохідними клітинками
      if (diag && (!Number.isFinite(costFn(cy * W + nx)) || !Number.isFinite(costFn(ny * W + cx)))) continue;
      const ng = g[cur] + c * (diag ? Math.SQRT2 : 1);
      if (ng < g[j]) {
        g[j] = ng;
        came[j] = cur;
        heap.push(j, ng + hfn(nx, ny));
      }
    }
  }
  if (came[goal] === -1) return null;
  const path = [];
  for (let k = goal; k !== start; k = came[k]) path.push([k % W, (k / W) | 0]);
  path.reverse();
  return { path, cost: g[goal] };
}

// BFS від кількох джерел: відстань (у кроках) до кожної клітинки, -1 = недосяжна
export function bfsDistance(sources, passable) {
  const dist = new Int32Array(W * H).fill(-1);
  const queue = new Int32Array(W * H);
  let head = 0;
  let tail = 0;
  for (const [x, y] of sources) {
    const i = y * W + x;
    if (dist[i] === -1) { dist[i] = 0; queue[tail++] = i; }
  }
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % W;
    const cy = (cur / W) | 0;
    for (const [dx, dy] of N8) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (dist[j] !== -1 || !passable(j)) continue;
      dist[j] = dist[cur] + 1;
      queue[tail++] = j;
    }
  }
  return dist;
}

// Найближча прохідна клітинка до (x, y) у радіусі r
export function nearestPassable(x, y, costFn, r = 4) {
  let best = null;
  let bestD = Infinity;
  for (let yy = y - r; yy <= y + r; yy++) {
    for (let xx = x - r; xx <= x + r; xx++) {
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      if (!Number.isFinite(costFn(yy * W + xx))) continue;
      const d = (xx - x) ** 2 + (yy - y) ** 2;
      if (d < bestD) { bestD = d; best = [xx, yy]; }
    }
  }
  return best;
}
