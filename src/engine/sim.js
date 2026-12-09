// Оркестратор одного ігрового дня: вогонь → виявлення → підрозділи → евакуація.
// Тут немає DOM: лише стан і чисті кроки, тому день можна прогнати в тестах.
import { W, T, S, TERRAIN } from '../core/constants.js';
import { idx } from '../core/grid.js';
import { stepFire, ignite, newFireStats, windVector } from './fire.js';
import { fuelMoisture } from './danger.js';
import { updateUnit } from './units.js';
import { initSettlementDay, stepEvacuation, houseIgnited, updateThreat } from './evacuation.js';

export const DAY_START = 11 * 60; // 11:00
export const DAY_TICKS = 8 * 60; // до 19:00

export function houseOwnerMap(map) {
  const owner = new Int16Array(map.grid.terrain.length).fill(-1);
  map.settlements.forEach((s, k) => {
    for (const i of s.cells) owner[i] = k;
  });
  return owner;
}

export function createSim(opts) {
  const {
    map,
    weather,
    G = 0,
    ignitions = [],
    windSchedule = [],
    units = [],
    towers = [],
    warned = false,
    sandbox = false,
    duration = DAY_TICKS,
    startMinute = DAY_START,
  } = opts;
  const grid = map.grid;
  grid.fireId.fill(-1);
  for (let i = 0; i < grid.state.length; i++) if (grid.state[i] === S.BURNING) grid.state[i] = S.BURNT;
  for (const s of map.settlements) initSettlementDay(s);
  const sim = {
    map,
    grid,
    weather: { ...weather },
    G,
    moisture: fuelMoisture(G, weather.rh),
    env: null,
    tick: 0,
    minute: startMinute,
    duration,
    startMinute,
    ignitions: ignitions.map((e) => ({ ...e })).sort((a, b) => a.tick - b.tick),
    windSchedule: windSchedule.map((e) => ({ ...e })),
    incidents: [],
    units,
    towers,
    warned,
    sandbox,
    stats: newFireStats(),
    events: [],
    fx: [], // візуальні ефекти для рендера (струмені, скиди води)
    burning: [],
    owner: houseOwnerMap(map),
    done: false,
  };
  updateEnv(sim);
  return sim;
}

export function updateEnv(sim) {
  const w = sim.weather;
  const gust = w.gust ? w.gust * (0.5 + 0.5 * Math.sin(sim.tick / 13)) : 0;
  const wind = w.wind + gust;
  const [wx, wy] = windVector(w.windDir);
  sim.moisture = w.moistureOverride ?? fuelMoisture(sim.G, w.rh);
  sim.env = { wind, windDir: w.windDir, wx, wy, moisture: sim.moisture, fireMul: (id) => fireMul(sim, id) };
}

// Рання реакція: пожежу, яку помітили з вежі одразу, місцеві добровольці
// стримують ще до приїзду бригад — перші хвилини вона поширюється повільніше.
export const EARLY_SLOW = 0.6;
function fireMul(sim, id) {
  if (id < 0) return 1;
  const inc = sim.incidents[id];
  return inc && inc.slowUntil > sim.tick ? EARLY_SLOW : 1;
}

// Підпал у точці (або найближчій займистій клітинці поруч)
export function addIncident(sim, x, y, cause = 'unknown', text = 'Займання') {
  const g = sim.grid;
  let cell = -1;
  for (let r = 0; r <= 3 && cell < 0; r++) {
    for (let dy = -r; dy <= r && cell < 0; dy++) {
      for (let dx = -r; dx <= r && cell < 0; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= g.terrain.length / W) continue;
        const i = idx(nx, ny);
        if (TERRAIN[g.terrain[i]].flammable && g.terrain[i] !== T.HOUSE && g.state[i] === S.UNBURNED) cell = i;
      }
    }
  }
  if (cell < 0) return null;
  const id = sim.incidents.length;
  ignite(g, cell, id);
  const inc = { id, x: cell % W, y: (cell / W) | 0, tick: sim.tick, cause, text, detected: false, detectedAt: -1, reason: '' };
  sim.incidents.push(inc);
  if (sim.sandbox) detect(sim, inc, '');
  return inc;
}

function detect(sim, inc, reason) {
  inc.detected = true;
  inc.detectedAt = sim.tick;
  inc.reason = reason;
  if (!sim.sandbox) sim.events.push({ type: 'fire', text: inc.text + (reason ? ` (${reason})` : ''), x: inc.x, y: inc.y });
}

function runDetection(sim) {
  const pending = sim.incidents.filter((inc) => !inc.detected);
  if (pending.length === 0) return;
  const g = sim.grid;
  const counts = new Map();
  for (const i of sim.burning) {
    const id = g.fireId[i];
    if (id < 0) continue;
    const inc = sim.incidents[id];
    if (!inc || inc.detected) continue;
    counts.set(id, (counts.get(id) || 0) + 1);
    const x = i % W;
    const y = (i / W) | 0;
    for (const t of sim.towers) {
      if ((t.x - x) ** 2 + (t.y - y) ** 2 <= t.r * t.r) {
        const slow = t.slow || 0;
        detect(sim, inc, slow ? `вежа помітила дим одразу — ${slow} хв вогонь стримують добровольці` : 'помітили з пожежної вежі');
        inc.slowUntil = sim.tick + slow;
        inc.byTower = true;
        break;
      }
    }
    if (inc.detected) continue;
    for (const u of sim.units) {
      if (Math.max(Math.abs(u.x - x), Math.abs(u.y - y)) <= 5) { detect(sim, inc, `помітив підрозділ «${u.name}»`); break; }
    }
    if (inc.detected) continue;
    for (const s of sim.map.settlements) {
      if (Math.max(Math.abs(s.center[0] - x), Math.abs(s.center[1] - y)) <= 6) { detect(sim, inc, `подзвонили мешканці: ${s.name}`); break; }
    }
  }
  for (const inc of pending) {
    if (inc.detected) continue;
    const c = counts.get(inc.id) || 0;
    if (c === 0 && sim.tick - inc.tick > 2) {
      inc.detected = true; // згасло саме, ніхто не помітив
      inc.detectedAt = sim.tick;
      inc.reason = 'згасло саме';
      inc.silent = true;
    } else if (c >= 30) detect(sim, inc, 'видно стовп диму');
    else if (sim.tick - inc.tick >= 40) detect(sim, inc, 'повідомили на 101');
  }
}

export function isVisible(sim, fireId) {
  if (!sim || fireId < 0) return true;
  const inc = sim.incidents[fireId];
  return !inc || inc.detected;
}

export function simTick(sim, rng) {
  if (sim.done) return;
  sim.tick++;
  sim.minute = sim.startMinute + sim.tick;

  for (const ws of sim.windSchedule) {
    if (ws.tick === sim.tick) {
      if (ws.wind != null) sim.weather.wind = ws.wind;
      if (ws.windDir != null) sim.weather.windDir = ws.windDir;
      if (ws.gust != null) sim.weather.gust = ws.gust;
      if (ws.text) sim.events.push({ type: 'warn', text: ws.text });
    }
  }
  updateEnv(sim);

  while (sim.ignitions.length > 0 && sim.ignitions[0].tick <= sim.tick) {
    const e = sim.ignitions.shift();
    addIncident(sim, e.x, e.y, e.cause, e.text);
  }

  const { burning, ignited } = stepFire(sim.grid, sim.env, rng, sim.stats);
  sim.burning = burning;
  for (const j of ignited) {
    const k = sim.owner[j];
    if (k >= 0) houseIgnited(sim, sim.map.settlements[k]);
  }

  runDetection(sim);
  for (const u of sim.units) updateUnit(sim, u, rng);
  for (const s of sim.map.settlements) stepEvacuation(sim, s);

  if (sim.tick % 10 === 0) {
    for (const s of sim.map.settlements) updateThreat(s, sim.burning);
    const wet = sim.grid.wet;
    for (let i = 0; i < wet.length; i++) if (wet[i] > 0) wet[i] *= 0.96;
  }

  if (sim.tick >= sim.duration) sim.done = true;
}

// Вогонь, що не встигли загасити до вечора, догоряє вночі
export function finishDay(sim) {
  const g = sim.grid;
  let overnight = 0;
  for (let i = 0; i < g.state.length; i++) {
    if (g.state[i] === S.BURNING) {
      g.state[i] = S.BURNT;
      overnight++;
    }
  }
  sim.stats.overnight = overnight;
  sim.done = true;
  return overnight;
}

export function pendingIgnitions(sim) {
  return sim.ignitions.length;
}
