// Евакуація населених пунктів і шкода від вогню.
import { W, T, S, TERRAIN } from '../core/constants.js';
import { astar } from './pathfinding.js';

// Люди їдуть дорогами, але за потреби — і полем; крізь вогонь і поле з НВП — ні.
export function evacCost(g) {
  return (i) => {
    if (g.state[i] === S.BURNING || g.uxo[i]) return Infinity;
    const t = g.terrain[i];
    if (t === T.WATER) return Infinity;
    if (t === T.ROAD || t === T.STATION) return 1;
    return TERRAIN[t].cost * 2;
  };
}

export function findEvacRoute(g, settlement, safe) {
  const [cx, cy] = settlement.center;
  return astar(cx, cy, safe.x, safe.y, evacCost(g), 40000);
}

export function initSettlementDay(s, carry) {
  s.remaining = carry?.remaining ?? s.residents;
  s.evacuating = false;
  s.evacDone = false;
  s.routeBlocked = false;
  s.evacTime = 0;
  s.injured = 0;
  s.housesLost = 0;
  s.minFireDist = Infinity;
  s._recheck = 0;
}

export function orderEvacuation(sim, s) {
  if (s.evacuating || s.evacDone) return { ok: false, reason: 'already' };
  const route = findEvacRoute(sim.grid, s, sim.map.safe);
  if (!route) {
    s.routeBlocked = true;
    return { ok: false, reason: 'blocked' };
  }
  s.evacuating = true;
  s.routeBlocked = false;
  s.evacTime = (25 + route.cost * 0.5) * (sim.warned ? 0.6 : 1);
  s.route = route.path;
  return { ok: true, time: s.evacTime };
}

// Крок евакуації; повертає кількість вивезених за тік
export function stepEvacuation(sim, s) {
  if (!s.evacuating || s.evacDone) return 0;
  if (++s._recheck >= 20) {
    s._recheck = 0;
    const route = findEvacRoute(sim.grid, s, sim.map.safe);
    if (!route) {
      if (!s.routeBlocked) sim.events.push({ type: 'warn', text: `${s.name}: дорогу евакуації перекрито вогнем!` });
      s.routeBlocked = true;
    } else {
      s.routeBlocked = false;
      s.route = route.path;
    }
  }
  if (s.routeBlocked) return 0;
  const rate = s.residents / s.evacTime;
  const moved = Math.min(s.remaining, rate);
  s.remaining -= moved;
  if (s.remaining <= 0.01) {
    s.remaining = 0;
    s.evacDone = true;
    s.evacuating = false;
    sim.events.push({ type: 'good', text: `${s.name}: усіх евакуйовано.` });
  }
  return moved;
}

// Вогонь дістався будинку: частина людей, що лишилися, травмуються
export function houseIgnited(sim, s) {
  const left = Math.max(1, s.cells.length - s.housesLost);
  s.housesLost++;
  const perHouse = s.remaining / left;
  const hurt = perHouse * 0.35;
  s.injured += hurt;
  s.remaining = Math.max(0, s.remaining - perHouse);
}

// Мінімальна відстань від вогню до поселення (у клітинках, Чебишев) — для оцінки загрози
export function updateThreat(s, burning) {
  if (burning.length === 0 || s.cells.length === 0) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of s.cells) {
    const x = i % W;
    const y = (i / W) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  for (const i of burning) {
    const x = i % W;
    const y = (i / W) | 0;
    const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
    const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
    const d = Math.max(dx, dy);
    if (d < s.minFireDist) s.minFireDist = d;
  }
}
