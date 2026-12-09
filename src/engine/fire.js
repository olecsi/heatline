// Модель поширення вогню: імовірнісний клітинний автомат
// за Alexandridis et al. (2008), спрощений під гру.
//
// Імовірність того, що палаюча клітинка за 1 тік підпалить сусіда:
//   p = spread(паливо) · fuelMod · (1 − m)² · p_w · p_s · (діагональ? 0.75 : 1)
//   p_w = exp(c1·V) · exp(V·c2·(cosθ − 1))   — вітер (V, м/с; θ — кут між вітром і напрямком на сусіда)
//   p_s = exp(a·slope°)                        — нахил (вгору горить швидше)
// Детальніше — docs/MODEL.md.

import { W, H, T, S, TERRAIN, CELL_M, clamp } from '../core/constants.js';
import { N8 } from '../core/grid.js';

export const FIRE = {
  c1: 0.045,
  c2: 0.131,
  a: 0.078,
  diag: 0.75,
  crownWind: 7, // м/с: з цього вітру сосна горить верхами
  crownBoost: 1.6,
  spotWind: 9, // м/с: з цього вітру іскри перелітають
  spotChance: 0.0025,
  maxP: 0.95,
};

// Вектор, КУДИ дме вітер, якщо метеорологічний напрямок — ЗВІДКИ (0° = північ).
export function windVector(fromDeg) {
  const to = ((fromDeg + 180) * Math.PI) / 180;
  return [Math.sin(to), -Math.cos(to)];
}

export function windFactor(v, cosTheta) {
  return Math.exp(FIRE.c1 * v) * Math.exp(v * FIRE.c2 * (cosTheta - 1));
}

export function slopeFactor(dh, distCells) {
  const deg = (Math.atan(dh / (distCells * CELL_M)) * 180) / Math.PI;
  return Math.exp(FIRE.a * deg);
}

export function cellMoisture(g, i, baseM) {
  return clamp(baseM + (TERRAIN[g.terrain[i]].moistAdj || 0) + g.wet[i], 0, 1);
}

export function newFireStats() {
  return {
    spreadBy: { wind: 0, slope: 0, fuel: 0, crown: 0 },
    spot: 0,
    blocked: { break: 0, road: 0, water: 0 },
    extinguished: 0,
    housesHit: 0,
  };
}

export function ignite(g, i, fireId) {
  const t = g.terrain[i];
  if (!TERRAIN[t].flammable || g.state[i] !== S.UNBURNED) return false;
  g.state[i] = S.BURNING;
  g.burnLeft[i] = TERRAIN[t].burn;
  g.fireId[i] = fireId;
  return true;
}

// Імовірність переходу вогню з клітинки from на to (dx, dy — зсув)
export function spreadChance(g, from, to, dx, dy, env) {
  const tt = g.terrain[to];
  const info = TERRAIN[tt];
  if (!info.flammable || g.state[to] !== S.UNBURNED) return { p: 0, factor: null };
  const len = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
  const cos = (dx * env.wx + dy * env.wy) / len;
  const pw = windFactor(env.wind, cos);
  const ps = slopeFactor(g.elev[to] - g.elev[from], len);
  const m = cellMoisture(g, to, env.moisture);
  const dry = (1 - m) * (1 - m);
  let p = info.spread * g.fuelMod[to] * dry * pw * ps;
  if (len > 1) p *= FIRE.diag;
  let crown = false;
  if (env.wind >= FIRE.crownWind && TERRAIN[g.terrain[from]].crown && info.crown) {
    p *= FIRE.crownBoost;
    crown = true;
  }
  p = Math.min(p, FIRE.maxP);
  // Пояснення для звіту «чому так сталося»: що найбільше підсилило вогонь
  let factor = 'fuel';
  if (crown) factor = 'crown';
  else if (pw >= 1.3 && pw >= ps) factor = 'wind';
  else if (ps >= 1.25) factor = 'slope';
  return { p, factor };
}

// Один крок вогню. env = { wind, windDir, wx, wy, moisture }.
// Мутує сітку, повертає { burning: [...індекси, що горять після кроку], ignited: [...] }.
export function stepFire(g, env, rng, stats) {
  const n = g.terrain.length;
  const burning = [];
  for (let i = 0; i < n; i++) if (g.state[i] === S.BURNING) burning.push(i);

  const newly = [];
  const newlyId = [];
  for (const i of burning) {
    const x = i % W;
    const y = (i / W) | 0;
    // fireMul: множник для окремої пожежі (напр., рання реакція завдяки вежі огляду)
    const mul = env.fireMul ? env.fireMul(g.fireId[i]) : 1;
    for (const [dx, dy] of N8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (g.state[j] !== S.UNBURNED) continue;
      const tj = g.terrain[j];
      if (!TERRAIN[tj].flammable) {
        // рахуємо, скільки разів перешкода «зупинила» вогонь (лише за вітром, щоб не роздувати цифри)
        if (stats && dx * env.wx + dy * env.wy > 0.5) {
          if (tj === T.BREAK) stats.blocked.break++;
          else if (tj === T.ROAD) stats.blocked.road++;
          else if (tj === T.WATER) stats.blocked.water++;
        }
        continue;
      }
      const { p, factor } = spreadChance(g, i, j, dx, dy, env);
      if (p > 0 && rng() < p * mul) {
        newly.push(j);
        newlyId.push(g.fireId[i]);
        if (stats) stats.spreadBy[factor]++;
      }
    }
    // Перекидання іскор (spotting): лише за сильного вітру
    if (env.wind >= FIRE.spotWind) {
      const boost = TERRAIN[g.terrain[i]].crown ? 2 : 1;
      if (rng() < FIRE.spotChance * (env.wind - FIRE.spotWind + 1) * boost) {
        const d = 3 + Math.floor(rng() * 5);
        const jx = Math.round(x + env.wx * d + (rng() - 0.5) * 3);
        const jy = Math.round(y + env.wy * d + (rng() - 0.5) * 3);
        if (jx >= 0 && jy >= 0 && jx < W && jy < H) {
          const j = jy * W + jx;
          const m = cellMoisture(g, j, env.moisture);
          if (TERRAIN[g.terrain[j]].flammable && g.state[j] === S.UNBURNED && rng() < 1 - m) {
            newly.push(j);
            newlyId.push(g.fireId[i]);
            if (stats) stats.spot++;
          }
        }
      }
    }
    g.burnLeft[i] -= 1;
    if (g.burnLeft[i] <= 0) g.state[i] = S.BURNT;
  }

  const ignited = [];
  for (let k = 0; k < newly.length; k++) {
    const j = newly[k];
    if (ignite(g, j, newlyId[k])) {
      ignited.push(j);
      if (stats && g.terrain[j] === T.HOUSE) stats.housesHit++;
    }
  }
  const still = [];
  for (const i of burning) if (g.state[i] === S.BURNING) still.push(i);
  for (const j of ignited) still.push(j);
  return { burning: still, ignited };
}

// Гасіння: клітинки, що горять у радіусі r, гаснуть з імовірністю p (ліс гасне важче)
// out (необов'язково) — сюди складаємо клітинки, на які лили воду (для анімації струменя)
export function extinguishArea(g, cx, cy, r, p, rng, stats, wetAdd = 0.35, out = null) {
  let count = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      const i = y * W + x;
      if (g.state[i] === S.BURNING) {
        if (out) out.push(i);
        const t = g.terrain[i];
        const hard = t === T.PINE || t === T.DECID || t === T.HOUSE ? 0.5 : 1;
        if (rng() < p * hard) {
          g.state[i] = S.BURNT;
          g.burnLeft[i] = 0;
          count++;
        }
      } else if (g.state[i] === S.UNBURNED && wetAdd > 0) {
        g.wet[i] = Math.min(0.9, g.wet[i] + wetAdd * 0.1);
      }
    }
  }
  if (stats) stats.extinguished += count;
  return count;
}

// Водонапірна башта: залп водою гасить УСЕ в радіусі й сильно зволожує ґрунт довкола
export function waterBlast(g, cx, cy, r, stats) {
  let count = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      const i = y * W + x;
      if (g.state[i] === S.BURNING) {
        g.state[i] = S.BURNT;
        g.burnLeft[i] = 0;
        count++;
      } else if (g.state[i] === S.UNBURNED) {
        g.wet[i] = Math.min(0.9, g.wet[i] + 0.5);
      }
    }
  }
  if (stats) stats.extinguished += count;
  return count;
}

export function countState(g, st) {
  let c = 0;
  for (let i = 0; i < g.state.length; i++) if (g.state[i] === st) c++;
  return c;
}
