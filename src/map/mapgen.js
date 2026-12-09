// Карта громади Сосновий Яр: процедурний рельєф і рослинність + вручну розставлені орієнтири.
// Сід фіксований, тому координати подій сюжету завжди збігаються з картою.
import { W, H, T } from '../core/constants.js';
import { createGrid, idx, inb, lineCells4 } from '../core/grid.js';
import { fbm } from '../core/rng.js';

export const STATION = { x: 47, y: 50 };
export const SAFE_POINT = { x: 0, y: 48, name: 'Пункт збору в Дубках' };
export const UXO_RECT = { x0: 78, y0: 5, x1: 93, y1: 22 };
export const POWER_LINE = [[2, 26], [46, 30], [62, 4]];

const riverX = (y) => 72 + 3.5 * Math.sin(y / 8) + 1.5 * Math.sin(y / 3.1);

export function generateMap(seed = 2027) {
  const g = createGrid();

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      g.elev[i] = fbm(x / 18, y / 18, seed, 4) * 70 + (y < 30 ? (30 - y) * 0.4 : 0);
      let t = T.GRASS;

      // Сосновий бір на північному заході
      const fn = fbm(x / 9, y / 9, seed + 101, 3);
      const borBias = 0.62 - 0.0125 * Math.hypot(x - 24, (y - 19) * 1.25);
      if (fn + borBias > 0.95) t = T.PINE;
      // Березові латки всередині бору
      if (t === T.PINE && fbm(x / 5, y / 5, seed + 7, 2) > 0.7) t = T.DECID;

      // Листяний гай на північ від села
      const fn2 = fbm(x / 8, y / 8, seed + 202, 3);
      const decBias = 0.56 - 0.022 * Math.hypot(x - 58, (y - 16) * 1.1);
      if (fn2 + decBias > 0.95) t = T.DECID;

      // Прибережні зарості
      const rx = riverX(y);
      if (Math.abs(x - rx) < 5 && fbm(x / 4, y / 4, seed + 303, 2) > 0.52) t = T.DECID;

      // Поля зі стернею
      if (x >= 54 && x <= 69 && y >= 51 && y <= 62 && x % 6 !== 0) t = T.FIELD;
      if (x >= 6 && x <= 20 && y >= 52 && y <= 61 && y % 5 !== 0) t = T.FIELD;

      // Річка і ставок
      if (Math.abs(x - rx) <= 1.2) t = T.WATER;
      if (Math.hypot(x - 38, y - 56) <= 2.3) t = T.WATER;

      g.terrain[i] = t;
    }
  }

  const road = (x0, y0, x1, y1) => {
    for (const [x, y] of lineCells4(x0, y0, x1, y1)) if (inb(x, y)) g.terrain[idx(x, y)] = T.ROAD;
  };
  road(0, 48, 95, 48); // траса (міст через річку)
  road(48, 6, 48, 47); // дорога на північ
  road(8, 20, 47, 20); // лісова дорога через бір
  road(26, 34, 26, 47); // дорога до дач
  road(42, 44, 56, 44); // вулиці села
  road(42, 52, 56, 52);
  road(42, 44, 42, 52);
  road(56, 38, 56, 52); // до будинку для літніх
  road(61, 49, 61, 58); // до ферми

  const settlements = [];
  const addSettlement = (id, name, cells, residents, vulnerable) => {
    const list = [];
    for (const [x, y] of cells) {
      const i = idx(x, y);
      if (g.terrain[i] === T.ROAD || g.terrain[i] === T.WATER) continue;
      g.terrain[i] = T.HOUSE;
      list.push(i);
    }
    let sx = 0;
    let sy = 0;
    for (const i of list) { sx += i % W; sy += (i / W) | 0; }
    settlements.push({
      id,
      name,
      cells: list,
      center: [Math.round(sx / list.length), Math.round(sy / list.length)],
      residents,
      vulnerable,
    });
  };

  const village = [];
  for (let x = 43; x <= 55; x += 2) for (const y of [43, 45, 51, 53]) village.push([x, y]);
  for (let x = 44; x <= 54; x += 3) for (const y of [47, 49]) village.push([x, y]);
  addSettlement('village', 'Сосновий Яр', village, 180, 24);

  const elderly = [];
  for (let x = 57; x <= 59; x++) for (let y = 38; y <= 40; y++) elderly.push([x, y]);
  addSettlement('elderly', 'Будинок для літніх', elderly, 30, 30);

  const dacha = [];
  for (let y = 36; y <= 45; y += 3) for (const x of [23, 25, 27, 29]) dacha.push([x, y]);
  addSettlement('dacha', 'Дачі «Лісова»', dacha, 40, 6);

  const farm = [];
  for (let x = 62; x <= 64; x++) for (let y = 55; y <= 56; y++) farm.push([x, y]);
  addSettlement('farm', 'Ферма Степана', farm, 6, 0);

  g.terrain[idx(STATION.x, STATION.y)] = T.STATION;
  g.terrain[idx(STATION.x + 1, STATION.y)] = T.STATION;

  for (let y = UXO_RECT.y0; y <= UXO_RECT.y1; y++) {
    for (let x = UXO_RECT.x0; x <= UXO_RECT.x1; x++) {
      const i = idx(x, y);
      if (g.terrain[i] !== T.WATER) g.uxo[i] = 1;
    }
  }

  g.orig.set(g.terrain);
  g.version++;

  return {
    grid: g,
    settlements,
    station: { ...STATION },
    safe: { ...SAFE_POINT },
    uxo: { ...UXO_RECT },
    powerLine: POWER_LINE.map((p) => [...p]),
    labels: [
      { x: 20, y: 9, text: 'Сосновий бір' },
      { x: 58, y: 13, text: 'Дубовий гай' },
      { x: 85, y: 4, text: 'Поле з НВП' },
      { x: 14, y: 63, text: 'Поле Степана' },
      { x: 74, y: 63, text: 'р. Тиха' },
    ],
  };
}

// Клітинки, звідки можна набрати воду (поруч із водою)
export function isNearWater(g, x, y) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (inb(nx, ny) && g.terrain[idx(nx, ny)] === T.WATER) return true;
    }
  }
  return false;
}
