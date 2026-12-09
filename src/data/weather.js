// Реальна погода з Open-Meteo (безкоштовно, без ключа): https://open-meteo.com
// Беремо 14 днів минулого (щоб накопичити індекс Нестерова) і 7 днів прогнозу.
import { accumulateNesterov, dangerClass } from '../engine/danger.js';

export async function geocode(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=uk&format=json`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`геокодинг: HTTP ${r.status}`);
  const j = await r.json();
  if (!j.results || j.results.length === 0) throw new Error(`місто «${name}» не знайдено`);
  const p = j.results[0];
  return { name: p.name, lat: p.latitude, lon: p.longitude, country: p.country || '' };
}

export async function fetchDays(lat, lon) {
  const url = 'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}` +
    '&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m' +
    '&daily=precipitation_sum,temperature_2m_max' +
    '&past_days=14&forecast_days=7&timezone=auto&wind_speed_unit=ms';
  const r = await fetch(url);
  if (!r.ok) throw new Error(`погода: HTTP ${r.status}`);
  const j = await r.json();
  return parseOpenMeteo(j);
}

// Перетворення відповіді API на дні з погодою о 13:00 (саме її бере індекс Нестерова)
export function parseOpenMeteo(j) {
  const days = [];
  const n = j.daily.time.length;
  for (let d = 0; d < n; d++) {
    const h = d * 24 + 13;
    days.push({
      date: j.daily.time[d],
      t13: j.hourly.temperature_2m[h],
      rh13: j.hourly.relative_humidity_2m[h],
      td13: j.hourly.dew_point_2m[h],
      wind: j.hourly.wind_speed_10m[h],
      windDir: j.hourly.wind_direction_10m[h],
      precip: j.daily.precipitation_sum[d] ?? 0,
      tmax: j.daily.temperature_2m_max[d],
    });
  }
  return withDanger(days);
}

export function withDanger(days) {
  const g = accumulateNesterov(days);
  return days.map((d, k) => ({ ...d, G: g[k], cls: dangerClass(g[k]) }));
}

// Офлайн-приклад на випадок, якщо немає інтернету: типова спекотна посуха на півдні України.
// Це НЕ реальні виміри, а згенерований приклад — так і підписано в інтерфейсі.
export function fallbackDays() {
  const days = [];
  const start = new Date(Date.UTC(2026, 6, 1));
  for (let d = 0; d < 21; d++) {
    const date = new Date(start.getTime() + d * 864e5).toISOString().slice(0, 10);
    const t13 = 29 + 6 * Math.sin(d / 4) + d * 0.25;
    const rh13 = 38 - 10 * Math.sin(d / 4) - d * 0.4;
    days.push({
      date,
      t13: Math.round(t13 * 10) / 10,
      rh13: Math.round(rh13),
      td13: null,
      wind: Math.round((3 + 3 * Math.abs(Math.sin(d / 3))) * 10) / 10,
      windDir: (250 + d * 13) % 360,
      precip: d === 3 ? 6 : 0,
      tmax: Math.round((t13 + 2) * 10) / 10,
    });
  }
  return withDanger(days.map((d) => ({ ...d, td13: undefined })));
}
