import { describe, it, expect } from './runner.js';
import { W, H, T, S } from '../src/core/constants.js';
import { createGrid, idx, lineCells4 } from '../src/core/grid.js';
import { makeRng } from '../src/core/rng.js';
import { dewPoint, accumulateNesterov, dangerClass, fuelMoisture } from '../src/engine/danger.js';
import { stepFire, ignite, windFactor, slopeFactor, windVector, newFireStats, countState } from '../src/engine/fire.js';
import { astar, bfsDistance } from '../src/engine/pathfinding.js';
import { generateMap } from '../src/map/mapgen.js';
import { findEvacRoute } from '../src/engine/evacuation.js';
import { heatVictims } from '../src/engine/heat.js';
import { createSim, simTick } from '../src/engine/sim.js';
import { createUnit, orderDig, orderMove } from '../src/engine/units.js';

function grassGrid() {
  const g = createGrid();
  g.terrain.fill(T.GRASS);
  return g;
}

function runFire(g, env, ticks, seed = 1) {
  const rng = makeRng(seed);
  const stats = newFireStats();
  for (let k = 0; k < ticks; k++) stepFire(g, env, rng, stats);
  return stats;
}

const env = (wind, fromDeg, moisture = 0.15) => {
  const [wx, wy] = windVector(fromDeg);
  return { wind, windDir: fromDeg, wx, wy, moisture };
};

describe('Індекс Нестерова', () => {
  it('точка роси за Магнусом: 20 °C, 50 % → ≈9.3 °C', () => {
    expect(dewPoint(20, 50)).toBeCloseTo(9.26, 0.1);
  });
  it('за 100 % вологості точка роси = температурі', () => {
    expect(dewPoint(25, 100)).toBeCloseTo(25, 0.01);
  });
  it('накопичується за дні без дощу', () => {
    const g = accumulateNesterov([
      { t13: 30, td13: 10, precip: 0 },
      { t13: 30, td13: 10, precip: 0 },
    ]);
    expect(g[0]).toBe(600);
    expect(g[1]).toBe(1200);
  });
  it('дощ ≥ 3 мм обнуляє суму', () => {
    const g = accumulateNesterov([
      { t13: 30, td13: 10, precip: 0 },
      { t13: 25, td13: 20, precip: 5 },
      { t13: 30, td13: 10, precip: 0 },
    ], 5000);
    expect(g[1]).toBe(0);
    expect(g[2]).toBe(600);
  });
  it('межі класів I–V', () => {
    expect(dangerClass(300).cls).toBe(1);
    expect(dangerClass(301).cls).toBe(2);
    expect(dangerClass(1000).cls).toBe(2);
    expect(dangerClass(1001).cls).toBe(3);
    expect(dangerClass(4000).cls).toBe(3);
    expect(dangerClass(4001).cls).toBe(4);
    expect(dangerClass(10000).cls).toBe(4);
    expect(dangerClass(10001).cls).toBe(5);
  });
  it('що більше G, то сухіше паливо', () => {
    expect(fuelMoisture(8000, 30)).toBeLessThan(fuelMoisture(500, 30));
  });
});

describe('Модель вогню', () => {
  it('без вітру множник вітру = 1', () => {
    expect(windFactor(0, -1)).toBeCloseTo(1, 1e-9);
  });
  it('за вітром ймовірність більша, ніж проти вітру', () => {
    expect(windFactor(8, 1)).toBeGreaterThan(1);
    expect(windFactor(8, -1)).toBeLessThan(0.2);
  });
  it('вгору схилом горить швидше, вниз — повільніше', () => {
    expect(slopeFactor(10, 1)).toBeGreaterThan(1);
    expect(slopeFactor(-10, 1)).toBeLessThan(1);
  });
  it('західний вітер дме на схід', () => {
    const [wx, wy] = windVector(270);
    expect(wx).toBeCloseTo(1, 1e-9);
    expect(wy).toBeCloseTo(0, 1e-9);
  });
  it('вогонь іде переважно за вітром', () => {
    const g = grassGrid();
    const cx = 48;
    const cy = 32;
    ignite(g, idx(cx, cy), 0);
    runFire(g, env(8, 270), 60);
    let east = 0;
    let west = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (g.state[idx(x, y)] === S.UNBURNED) continue;
        if (x > cx) east++;
        if (x < cx) west++;
      }
    }
    expect(east).toBeGreaterThan(west * 3);
  });
  it('вогонь не перетинає воду', () => {
    const g = grassGrid();
    for (let y = 0; y < H; y++) g.terrain[idx(50, y)] = T.WATER;
    ignite(g, idx(40, 32), 0);
    runFire(g, env(4, 270), 400);
    let right = 0;
    for (let y = 0; y < H; y++) for (let x = 51; x < W; x++) if (g.state[idx(x, y)] !== S.UNBURNED) right++;
    expect(right).toBe(0);
  });
  it('мінсмуга з 4-зв’язної лінії зупиняє низову пожежу', () => {
    const g = grassGrid();
    for (const [x, y] of lineCells4(30, 0, 60, H - 1)) g.terrain[idx(x, y)] = T.BREAK;
    ignite(g, idx(20, 32), 0);
    const stats = runFire(g, env(5, 270), 400);
    let beyond = 0;
    for (let y = 0; y < H; y++) for (let x = 62; x < W; x++) if (g.state[idx(x, y)] !== S.UNBURNED) beyond++;
    expect(beyond).toBe(0);
    expect(stats.blocked.break).toBeGreaterThan(0);
  });
  it('сильний вітер перекидає іскри через смугу', () => {
    const g = grassGrid();
    for (let y = 0; y < H; y++) g.terrain[idx(40, y)] = T.BREAK;
    ignite(g, idx(30, 32), 0);
    const stats = runFire(g, env(14, 270, 0.05), 200, 7);
    expect(stats.spot).toBeGreaterThan(0);
  });
  it('однаковий сід → однаковий результат', () => {
    const a = grassGrid();
    const b = grassGrid();
    ignite(a, idx(48, 32), 0);
    ignite(b, idx(48, 32), 0);
    runFire(a, env(6, 200), 80, 42);
    runFire(b, env(6, 200), 80, 42);
    expect(countState(a, S.BURNT)).toBe(countState(b, S.BURNT));
    expect(countState(a, S.BURNING)).toBe(countState(b, S.BURNING));
  });
  it('волога трава горить менше за суху', () => {
    const dry = grassGrid();
    const wet = grassGrid();
    ignite(dry, idx(48, 32), 0);
    ignite(wet, idx(48, 32), 0);
    runFire(dry, env(3, 270, 0.1), 100, 3);
    runFire(wet, env(3, 270, 0.6), 100, 3);
    const burnt = (g) => countState(g, S.BURNT) + countState(g, S.BURNING);
    expect(burnt(dry)).toBeGreaterThan(burnt(wet) * 2);
  });
});

describe('Пошук шляху', () => {
  const free = () => 1;
  it('A* знаходить прямий шлях', () => {
    const r = astar(0, 0, 10, 0, free);
    expect(r.path.length).toBe(10);
  });
  it('A* обходить стіну', () => {
    const wall = (i) => (i % W === 5 && ((i / W) | 0) < 20 ? Infinity : 1);
    const r = astar(0, 0, 10, 0, wall);
    expect(r.path.length).toBeGreaterThan(10);
    expect(r.path.some(([x, y]) => x === 5 && y < 20)).toBe(false);
  });
  it('A* повертає null, якщо ціль оточена', () => {
    const box = (i) => {
      const x = i % W;
      const y = (i / W) | 0;
      return Math.max(Math.abs(x - 50), Math.abs(y - 30)) === 2 ? Infinity : 1;
    };
    expect(astar(0, 0, 50, 30, box)).toBeNull();
  });
  it('A* надає перевагу дорозі', () => {
    // пряма лінія коштує 5 за клітинку, обхід дорогою — 1
    const cost = (i) => {
      const y = (i / W) | 0;
      return y === 3 ? 1 : 5;
    };
    const r = astar(0, 0, 30, 0, cost);
    expect(r.path.some(([, y]) => y === 3)).toBe(true);
  });
  it('BFS рахує відстані від джерела', () => {
    const d = bfsDistance([[0, 0]], () => true);
    expect(d[idx(5, 3)]).toBe(5);
  });
});

describe('Карта та евакуація', () => {
  it('карта детермінована', () => {
    const a = generateMap(2027);
    const b = generateMap(2027);
    expect(a.grid.terrain.join('') === b.grid.terrain.join('')).toBe(true);
  });
  it('усі поселення мають будинки', () => {
    const m = generateMap(2027);
    for (const s of m.settlements) expect(s.cells.length).toBeGreaterThan(3);
  });
  it('з кожного поселення є шлях до пункту збору', () => {
    const m = generateMap(2027);
    for (const s of m.settlements) expect(findEvacRoute(m.grid, s, m.safe)).toBeTruthy();
  });
  it('вогонь на трасі перекриває евакуацію з дач', () => {
    const m = generateMap(2027);
    const dacha = m.settlements.find((s) => s.id === 'dacha');
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x === 18 || x === 34 || y === 32) m.grid.state[idx(x, y)] = S.BURNING;
    }
    expect(findEvacRoute(m.grid, dacha, m.safe)).toBeNull();
  });
  it('пункт охолодження зменшує кількість постраждалих від спеки', () => {
    const m = generateMap(2027);
    const a = heatVictims(m.settlements, 40, {});
    const b = heatVictims(m.settlements, 40, { cooling: true, warned: true });
    expect(b.total).toBeLessThan(a.total);
  });
  it('бригада поруч із вогнем зменшує згарище', () => {
    const run = (withCrew) => {
      const g = grassGrid();
      const map = { grid: g, settlements: [], station: { x: 1, y: 1 }, safe: { x: 0, y: 0 } };
      const units = withCrew ? [createUnit('crew', 41, 32), createUnit('crew', 39, 32), createUnit('crew', 40, 33)] : [];
      const sim = createSim({ map, weather: { temp: 33, rh: 30, wind: 2, windDir: 270 }, G: 6000, units, ignitions: [{ tick: 1, x: 40, y: 32 }], sandbox: true, duration: 150 });
      const rng = makeRng(11);
      while (!sim.done) simTick(sim, rng);
      return countState(g, S.BURNT) + countState(g, S.BURNING);
    };
    expect(run(true)).toBeLessThan(run(false));
  });
  it('бригада копає мінсмугу', () => {
    const g = grassGrid();
    const map = { grid: g, settlements: [], station: { x: 1, y: 1 }, safe: { x: 0, y: 0 } };
    const crew = createUnit('crew', 10, 10);
    const sim = createSim({ map, weather: { temp: 30, rh: 40, wind: 2, windDir: 270 }, G: 2000, units: [crew], sandbox: true, duration: 200 });
    orderDig(sim, crew, lineCells4(12, 10, 12, 16));
    const rng = makeRng(1);
    while (!sim.done) simTick(sim, rng);
    let dug = 0;
    for (let y = 10; y <= 16; y++) if (g.terrain[idx(12, y)] === T.BREAK) dug++;
    expect(dug).toBe(7);
  });
  it('гелікоптер долітає й гасить вогонь', () => {
    const g = grassGrid();
    const map = { grid: g, settlements: [], station: { x: 1, y: 1 }, safe: { x: 0, y: 0 } };
    const heli = createUnit('heli', 1, 1);
    const sim = createSim({ map, weather: { temp: 30, rh: 40, wind: 0, windDir: 0 }, G: 2000, units: [heli], ignitions: [{ tick: 1, x: 40, y: 30 }], sandbox: true, duration: 40 });
    const rng = makeRng(2);
    simTick(sim, rng);
    orderMove(sim, heli, 40, 30);
    while (!sim.done) simTick(sim, rng);
    expect(sim.stats.extinguished).toBeGreaterThan(0);
  });
  it('симуляція дня запускається і завершується', () => {
    const m = generateMap(2027);
    const sim = createSim({ map: m, weather: { temp: 35, rh: 25, wind: 5, windDir: 270 }, G: 6000, ignitions: [{ tick: 1, x: 14, y: 56, cause: 'test', text: 'Тест' }], duration: 120 });
    const rng = makeRng(5);
    while (!sim.done) simTick(sim, rng);
    expect(sim.incidents.length).toBe(1);
    expect(sim.tick).toBe(120);
  });
});
