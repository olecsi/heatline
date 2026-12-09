// Пожежні підрозділи: бригада, автоцистерна, гелікоптер.
import { W, H, T, S, TERRAIN } from '../core/constants.js';
import { idx, N8 } from '../core/grid.js';
import { astar, nearestPassable, bfsDistance } from './pathfinding.js';
import { extinguishArea } from './fire.js';
import { isNearWater } from '../map/mapgen.js';

// Базові характеристики. speed — клітинок за тік по дорозі; dig — частка клітинки мінсмуги за тік.
export const UNIT_TYPES = {
  crew: { name: 'Бригада', letter: 'Б', speed: 1.15, extR: 1, extP: 0.4, dig: 0.5, color: '#ff9800' },
  truck: { name: 'Автоцистерна', letter: 'Ц', speed: 1.5, extR: 2, extP: 0.5, tank: 60, color: '#e53935' },
  heli: { name: 'Гелікоптер', letter: 'Г', speed: 2.6, dropR: 2, reload: 15, color: '#2196f3' },
};

// Прокачка техніки (рівні зберігаються в кампанії: { crewTrain, pumps, bucket })
export function unitStats(type, up = {}) {
  const d = UNIT_TYPES[type];
  if (type === 'crew') {
    const l = up.crewTrain || 0;
    return { speed: d.speed * (1 + 0.25 * l), extR: d.extR, extP: d.extP + 0.05 * l, dig: d.dig * (1 + 0.45 * l) };
  }
  if (type === 'truck') {
    const l = up.pumps || 0;
    return { speed: d.speed, extR: l >= 2 ? 3 : d.extR, extP: d.extP + (l >= 1 ? 0.15 : 0), tank: d.tank + (l >= 1 ? 30 : 0) };
  }
  const l = up.bucket || 0;
  return { speed: d.speed, dropR: d.dropR + l, reload: l >= 1 ? 11 : d.reload };
}

let nextId = 1;

export function createUnit(type, x, y, name, up) {
  const def = UNIT_TYPES[type];
  const stat = unitStats(type, up);
  return {
    id: nextId++,
    type,
    name: name || def.name,
    stat,
    x,
    y,
    fx: x, // плаваюча позиція для плавного руху (гелікоптер)
    fy: y,
    path: [],
    target: null,
    progress: 0,
    digQueue: [],
    digProgress: 0,
    tank: stat.tank ?? 0,
    mode: 'idle', // idle | move | dig | refill | fly | return | reload | engage
    timer: 0,
    resume: null,
    put: 0, // скільки клітинок вогню погасив цей підрозділ за день
    dug: 0,
  };
}

// Вартість руху наземних юнітів: вогонь і поле з боєприпасами непрохідні, біля вогню — штраф
export function groundCost(g, type) {
  return (i) => {
    const t = g.terrain[i];
    if (g.state[i] === S.BURNING) return Infinity;
    if (g.uxo[i]) return Infinity;
    let c = TERRAIN[t].cost;
    if (!Number.isFinite(c)) return Infinity;
    if (type === 'truck' && t !== T.ROAD && t !== T.STATION && t !== T.BREAK) c *= 1.8;
    if (g.state[i] === S.BURNT) c *= 0.8;
    const x = i % W;
    const y = (i / W) | 0;
    for (const [dx, dy] of N8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && g.state[ny * W + nx] === S.BURNING) {
        c += 2;
        break;
      }
    }
    return c;
  };
}

export function orderMove(sim, u, tx, ty) {
  if (u.type === 'heli') return orderDrop(sim, u, tx, ty);
  const cost = groundCost(sim.grid, u.type);
  const dest = nearestPassable(tx, ty, cost, 4);
  if (!dest) return false;
  const res = astar(u.x, u.y, dest[0], dest[1], cost);
  if (!res) return false;
  u.path = res.path;
  u.target = dest;
  u.mode = 'move';
  u.digQueue = [];
  u.progress = 0;
  return true;
}

export function orderDig(sim, u, cells) {
  if (u.type !== 'crew') return false;
  const g = sim.grid;
  u.digQueue = cells.filter(([x, y]) => {
    const i = idx(x, y);
    return TERRAIN[g.terrain[i]].flammable && g.terrain[i] !== T.HOUSE && g.state[i] === S.UNBURNED && !g.uxo[i];
  });
  if (u.digQueue.length === 0) return false;
  u.mode = 'dig';
  u.path = [];
  return true;
}

export function orderDrop(sim, u, tx, ty) {
  if (u.type !== 'heli') return false;
  if (u.mode === 'idle' || u.mode === 'fly') {
    u.target = [tx, ty];
    u.mode = 'fly';
  } else {
    u.resume = [tx, ty]; // виконає, щойно набере воду
  }
  return true;
}

function stepAlongPath(sim, u, cost) {
  if (u.path.length === 0) return true;
  const [nx, ny] = u.path[0];
  const c = cost(idx(nx, ny));
  if (!Number.isFinite(c)) {
    // шлях перекрив вогонь — перераховуємо
    const goal = u.path[u.path.length - 1];
    const dest = nearestPassable(goal[0], goal[1], cost, 4);
    const res = dest && astar(u.x, u.y, dest[0], dest[1], cost);
    if (!res) {
      u.path = [];
      sim.events.push({ type: 'warn', text: `${u.name}: шлях перекрито вогнем, зупиняємося.` });
      return true;
    }
    u.path = res.path;
    return false;
  }
  u.progress += u.stat.speed / Math.max(1, c * (nx !== u.x && ny !== u.y ? 1.41 : 1));
  while (u.progress >= 1 && u.path.length > 0) {
    u.progress -= 1;
    const [px, py] = u.path.shift();
    u.x = px;
    u.y = py;
  }
  return u.path.length === 0;
}

function flyTowards(u, tx, ty) {
  const dx = tx - u.fx;
  const dy = ty - u.fy;
  const d = Math.hypot(dx, dy);
  const sp = u.stat.speed;
  if (d <= sp) {
    u.fx = tx;
    u.fy = ty;
  } else {
    u.fx += (dx / d) * sp;
    u.fy += (dy / d) * sp;
  }
  u.x = Math.round(u.fx);
  u.y = Math.round(u.fy);
  return d <= sp;
}

// Найближча точка набору води для наземного юніта
function findRefill(sim, u) {
  const g = sim.grid;
  const cost = groundCost(g, u.type);
  const dist = bfsDistance([[u.x, u.y]], (i) => Number.isFinite(cost(i)));
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] < 0 || dist[i] >= bestD) continue;
    const x = i % W;
    const y = (i / W) | 0;
    if (g.terrain[i] === T.STATION || isNearWater(g, x, y)) {
      bestD = dist[i];
      best = [x, y];
    }
  }
  return best;
}

// Найближча клітинка, що горить, у радіусі R (Чебишев)
function nearestFire(g, x, y, R) {
  let best = -1;
  let bd = Infinity;
  for (let yy = Math.max(0, y - R); yy <= Math.min(H - 1, y + R); yy++) {
    for (let xx = Math.max(0, x - R); xx <= Math.min(W - 1, x + R); xx++) {
      const i = yy * W + xx;
      if (g.state[i] !== S.BURNING) continue;
      const d = (xx - x) ** 2 + (yy - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

const ENGAGE_R = 6; // підрозділ без наказу сам іде гасити вогонь у цьому радіусі

function fxSpray(sim, u, cells) {
  if (!sim.fx || cells.length === 0) return;
  const i = cells[(Math.random() * cells.length) | 0];
  sim.fx.push({ kind: 'spray', x0: u.x, y0: u.y, x1: i % W, y1: (i / W) | 0, color: u.type === 'truck' ? '#81d4fa' : '#ffe0b2' });
}

export function updateUnit(sim, u, rng) {
  const g = sim.grid;
  const st = u.stat;

  if (u.type === 'heli') {
    if (u.mode === 'fly' && u.target) {
      if (flyTowards(u, u.target[0], u.target[1])) {
        const n = extinguishArea(g, u.x, u.y, st.dropR, 1, rng, sim.stats, 8);
        u.put += n;
        if (sim.fx) sim.fx.push({ kind: 'splash', x: u.x, y: u.y, r: st.dropR });
        sim.events.push({ type: n > 0 ? 'good' : 'info', text: n > 0 ? `${u.name}: скид води, погашено ${n} кл.` : `${u.name}: скид води (вогню тут не було — ґрунт змочено)` });
        // ціль — найближча вода або база
        const water = nearestWaterCell(g, u.x, u.y);
        u.target = water || [sim.map.station.x, sim.map.station.y];
        u.mode = 'return';
      }
    } else if (u.mode === 'return' && u.target) {
      if (flyTowards(u, u.target[0], u.target[1])) {
        u.mode = 'reload';
        u.timer = st.reload;
      }
    } else if (u.mode === 'reload') {
      if (--u.timer <= 0) {
        u.mode = 'idle';
        if (u.resume) {
          u.target = u.resume;
          u.resume = null;
          u.mode = 'fly';
        }
      }
    }
    return;
  }

  const cost = groundCost(g, u.type);
  // Наземні юніти гасять усе навколо себе на кожному тіку
  if (u.mode !== 'refill' && (u.type !== 'truck' || u.tank > 0)) {
    const tried = [];
    const n = extinguishArea(g, u.x, u.y, st.extR, st.extP, rng, sim.stats, 0.35, tried);
    u.put += n;
    if (tried.length && sim.tick % 2 === 0) fxSpray(sim, u, tried);
    if (u.type === 'truck' && tried.length > 0) {
      u.tank = Math.max(0, u.tank - tried.length * 0.5);
      if (u.tank === 0) {
        const spot = findRefill(sim, u);
        if (spot) {
          const res = astar(u.x, u.y, spot[0], spot[1], cost);
          if (res) {
            u.resume = u.mode === 'move' && u.target ? u.target : [u.x, u.y];
            u.path = res.path;
            u.mode = 'refill';
            u.timer = 0;
            sim.events.push({ type: 'info', text: `${u.name}: бак порожній — їде по воду.` });
          }
        }
      }
    }
  }

  // Без наказу: якщо поруч вогонь — підійти й гасити (як «агресивна стійка» в RTS)
  if ((u.mode === 'idle' || u.mode === 'engage') && sim.tick % 3 === 0 && (u.type !== 'truck' || u.tank > 0)) {
    const f = nearestFire(g, u.x, u.y, ENGAGE_R);
    if (f >= 0) {
      const fx = f % W;
      const fy = (f / W) | 0;
      if (Math.max(Math.abs(fx - u.x), Math.abs(fy - u.y)) > st.extR) {
        const dest = nearestPassable(fx, fy, cost, 2);
        const res = dest && astar(u.x, u.y, dest[0], dest[1], cost, 2000);
        if (res && res.path.length) {
          u.path = res.path.slice(0, 3);
          u.mode = 'engage';
        }
      }
    } else if (u.mode === 'engage' && u.path.length === 0) u.mode = 'idle';
  }

  if (u.mode === 'move' || u.mode === 'engage') {
    if (stepAlongPath(sim, u, cost) && u.mode === 'move') u.mode = 'idle';
  } else if (u.mode === 'refill') {
    if (u.path.length > 0) {
      stepAlongPath(sim, u, cost);
    } else {
      u.timer++;
      if (u.timer >= 12) {
        u.tank = st.tank;
        const back = u.resume;
        u.resume = null;
        u.mode = 'idle';
        if (back) orderMove(sim, u, back[0], back[1]);
      }
    }
  } else if (u.mode === 'dig') {
    while (u.digQueue.length > 0) {
      const [cx, cy] = u.digQueue[0];
      const ci = idx(cx, cy);
      if (!TERRAIN[g.terrain[ci]].flammable || g.state[ci] !== S.UNBURNED) {
        u.digQueue.shift();
        u.digProgress = 0;
        continue;
      }
      break;
    }
    if (u.digQueue.length === 0) {
      u.mode = 'idle';
      u.path = [];
      return;
    }
    const [cx, cy] = u.digQueue[0];
    if (Math.max(Math.abs(cx - u.x), Math.abs(cy - u.y)) <= 1) {
      u.path = [];
      u.digProgress += st.dig;
      if (u.digProgress >= 1) {
        u.digProgress = 0;
        const ci = idx(cx, cy);
        g.terrain[ci] = T.BREAK;
        g.version++;
        u.digQueue.shift();
        u.dug++;
        sim.stats.dug = (sim.stats.dug || 0) + 1;
      }
    } else if (u.path.length === 0) {
      const res = astar(u.x, u.y, cx, cy, cost);
      if (!res) {
        u.digQueue.shift();
      } else {
        u.path = res.path.slice(0, -1); // зупинитись поруч
        if (u.path.length === 0) u.path = res.path;
      }
    } else {
      stepAlongPath(sim, u, cost);
    }
  }
}

function nearestWaterCell(g, x, y) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < g.terrain.length; i++) {
    if (g.terrain[i] !== T.WATER) continue;
    const wx = i % W;
    const wy = (i / W) | 0;
    const d = (wx - x) ** 2 + (wy - y) ** 2;
    if (d < bestD) { bestD = d; best = [wx, wy]; }
  }
  return best;
}
