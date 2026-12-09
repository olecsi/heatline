// Пожежна небезпека за погодними умовами: комплексний показник В. Г. Нестерова.
// Саме за ним в Україні визначають класи пожежної небезпеки в лісах.
//
//   G = Σ T13 · (T13 − Td13)  — сума за дні без дощу,
//   T13 — температура повітря о 13:00, Td13 — точка роси о 13:00.
//   Якщо за добу випало ≥ 3 мм опадів, сума обнуляється.

import { clamp } from '../core/constants.js';

// Точка роси за формулою Магнуса, °C
export function dewPoint(t, rh) {
  const a = 17.62;
  const b = 243.12;
  const gamma = Math.log(clamp(rh, 1, 100) / 100) + (a * t) / (b + t);
  return (b * gamma) / (a - gamma);
}

// Внесок одного дня
export function nesterovDaily(t13, td13) {
  if (t13 <= 0) return 0;
  return Math.max(0, t13 * (t13 - td13));
}

// days: [{ t13, rh13 | td13, precip }] → масив накопиченого G по днях
export function accumulateNesterov(days, g0 = 0) {
  let g = g0;
  const out = [];
  for (const d of days) {
    if ((d.precip ?? 0) >= 3) {
      g = 0;
    } else {
      const td = d.td13 ?? dewPoint(d.t13, d.rh13);
      g += nesterovDaily(d.t13, td);
    }
    out.push(g);
  }
  return out;
}

export const DANGER_CLASSES = [
  { cls: 1, roman: 'I', max: 300, name: 'відсутня', color: '#4caf50' },
  { cls: 2, roman: 'II', max: 1000, name: 'мала', color: '#9ccc65' },
  { cls: 3, roman: 'III', max: 4000, name: 'середня', color: '#fdd835' },
  { cls: 4, roman: 'IV', max: 10000, name: 'висока', color: '#fb8c00' },
  { cls: 5, roman: 'V', max: Infinity, name: 'надзвичайна', color: '#e53935' },
];

export function dangerClass(g) {
  for (const c of DANGER_CLASSES) if (g <= c.max) return c;
  return DANGER_CLASSES[4];
}

// Базова вологість дрібного палива (0..1) за індексом і поточною відносною вологістю.
// Чим довше немає дощу (більше G), тим сухіша трава й підстилка.
export function fuelMoisture(g, rh) {
  const m = 0.08 + 0.4 * Math.exp(-g / 3000) + (rh - 30) * 0.003;
  return clamp(m, 0.03, 0.9);
}
