// Базові константи світу HEATLINE.
// Одна клітинка = 50 × 50 м = 0,25 га; один тік симуляції = 1 ігрова хвилина.

export const W = 96;
export const H = 64;
export const CELL_M = 50;
export const CELL_HA = 0.25;

// Типи місцевості
export const T = {
  GRASS: 0,
  PINE: 1,
  DECID: 2,
  FIELD: 3,
  WATER: 4,
  ROAD: 5,
  HOUSE: 6,
  BREAK: 7,
  STATION: 8,
};

// Стан горіння клітинки
export const S = { UNBURNED: 0, BURNING: 1, BURNT: 2 };

// spread  — базова ймовірність займання клітинки від сусіда за 1 тік (суха, без вітру)
// burn    — скільки тіків клітинка горить
// moistAdj — поправка вологості палива (ліс у затінку вологіший)
// cost    — вартість проходу для наземних юнітів (A*)
export const TERRAIN = [
  { key: 'grass', name: 'Степова трава', flammable: true, spread: 0.145, burn: 4, moistAdj: 0, cost: 2, color: [190, 174, 96] },
  { key: 'pine', name: 'Сосновий бір', flammable: true, spread: 0.08, burn: 22, moistAdj: 0.04, cost: 3, color: [44, 92, 56], crown: true },
  { key: 'decid', name: 'Листяний ліс', flammable: true, spread: 0.035, burn: 26, moistAdj: 0.12, cost: 3, color: [92, 134, 66] },
  { key: 'field', name: 'Стерня', flammable: true, spread: 0.145, burn: 3, moistAdj: -0.03, cost: 2, color: [214, 190, 120] },
  { key: 'water', name: 'Вода', flammable: false, cost: Infinity, color: [60, 118, 168] },
  { key: 'road', name: 'Дорога', flammable: false, cost: 1, color: [122, 114, 104] },
  { key: 'house', name: 'Будинок', flammable: true, spread: 0.04, burn: 30, moistAdj: 0.08, cost: 2, color: [168, 86, 66] },
  { key: 'break', name: 'Мінералізована смуга', flammable: false, cost: 1.5, color: [140, 112, 84] },
  { key: 'station', name: 'Пожежна частина', flammable: false, cost: 1, color: [196, 56, 48] },
];

export const isFlammable = (t) => TERRAIN[t].flammable === true;

// Компаси для підписів вітру (звідки дме)
const DIRS = ['північний', 'північно-східний', 'східний', 'південно-східний', 'південний', 'південно-західний', 'західний', 'північно-західний'];
export const windName = (fromDeg) => DIRS[Math.round((((fromDeg % 360) + 360) % 360) / 45) % 8];

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function formatTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.floor(minutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
