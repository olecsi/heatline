// Пожежні підрозділи: бригада, автоцистерна, гелікоптер.
import { W, H, T, S, TERRAIN } from '../core/constants.js';
import { idx, N8 } from '../core/grid.js';
import { astar, nearestPassable, bfsDistance } from './pathfinding.js';
import { extinguishArea } from './fire.js';
import { isNearWater } from '../map/mapgen.js';

export const UNIT_TYPES = {
  crew: { name: 'Бригада', letter: 'Б', speed: 0.55, extR: 1, extP: 0.3, color: '#ff9800' },
  truck: { name: 'Автоцистерна', letter: 'Ц', speed: 0.9, extR: 2, extP: 0.45, tank: 60, color: '#e53935' },
  heli: { name: 'Гелікоптер', letter: 'Г', speed: 2.4, dropR: 2, reload: 18, color: '#2196f3' },
};

let nextId = 1;

export function createUnit(type, x, y, name) {
  const def = UNIT_TYPES[type];
  return {
    id: nextId++,
    type,
    name: name || def.name,
    x,
    y,
    fx: x, // плаваюча позиція для плавного руху (гелікоптер)
    fy: y,
    path: [],
    target: null,
    progress: 0,
    digQueue: [],
    digProgress: 0,
    tank: def.tank ?? 0,
    mode: 'idle', // idle | move | dig | refill | fly | return | reload
    timer: 0,
    resume: null,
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
        c += 4;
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
  u.progress += UNIT_TYPES[u.type].speed / Math.max(1, c * (nx !== u.x && ny !== u.y ? 1.41 : 1));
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
  const sp = UNIT_TYPES.heli.speed;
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

export function updateUnit(sim, u, rng) {
  const g = sim.grid;
  const def = UNIT_TYPES[u.type];

  if (u.type === 'heli') {
    if (u.mode === 'fly' && u.target) {
      if (flyTowards(u, u.target[0], u.target[1])) {
        const n = extinguishArea(g, u.x, u.y, def.dropR, 1, rng, sim.stats, 8);
        sim.events.push({ type: 'info', text: `Гелікоптер скинув воду: погашено ${n} кл.` });
        // ціль — найближча вода або база
        const water = nearestWaterCell(g, u.x, u.y);
        u.target = water || [sim.map.station.x, sim.map.station.y];
        u.mode = 'return';
      }
    } else if (u.mode === 'return' && u.target) {
      if (flyTowards(u, u.target[0], u.target[1])) {
        u.mode = 'reload';
        u.timer = def.reload;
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
    const n = extinguishArea(g, u.x, u.y, def.extR, def.extP, rng, sim.stats);
    if (u.type === 'truck' && n > 0) {
      u.tank = Math.max(0, u.tank - n * 2);
      if (u.tank === 0) {
        const spot = findRefill(sim, u);
        if (spot) {
          const res = astar(u.x, u.y, spot[0], spot[1], cost);
          if (res) {
            u.resume = u.mode === 'move' && u.target ? u.target : [u.x, u.y];
            u.path = res.path;
            u.mode = 'refill';
            u.timer = 0;
            sim.events.push({ type: 'info', text: 'Автоцистерна порожня — їде по воду.' });
          }
        }
      }
    }
  }

  if (u.mode === 'move') {
    if (stepAlongPath(sim, u, cost)) u.mode = 'idle';
  } else if (u.mode === 'refill') {
    if (u.path.length > 0) {
      stepAlongPath(sim, u, cost);
    } else {
      u.timer++;
      if (u.timer >= 15) {
        u.tank = def.tank;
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
      u.digProgress += 0.34;
      if (u.digProgress >= 1) {
        u.digProgress = 0;
        const ci = idx(cx, cy);
        g.terrain[ci] = T.BREAK;
        g.version++;
        u.digQueue.shift();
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
