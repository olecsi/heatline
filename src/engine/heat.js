// Екстремальна спека і люди: ризик теплового удару для вразливих мешканців.
import { clamp } from '../core/constants.js';

// Ризик 0..1 залежно від максимальної температури дня (з +30 °C ризик відчутний)
export function heatRisk(tmax) {
  return clamp((tmax - 30) / 12, 0, 1);
}

// Скільки людей постраждали від спеки за день (детерміновано, щоб гра була чесною й тестованою).
// cooling — працює пункт охолодження; warned — мешканців попередили (оповіщення).
export function heatVictims(settlements, tmax, { cooling = false, warned = false } = {}) {
  const risk = heatRisk(tmax);
  let total = 0;
  const bySettlement = {};
  for (const s of settlements) {
    let k = 0.22;
    if (cooling && (s.id === 'elderly' || s.id === 'village')) k *= 0.25;
    if (warned) k *= 0.6;
    const v = s.vulnerable * risk * k;
    bySettlement[s.id] = v;
    total += v;
  }
  return { total: Math.round(total), bySettlement };
}
