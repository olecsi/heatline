// Портрети персонажів: процедурні SVG (без сторонніх картинок — ніяких проблем з ліцензіями).
// Кожен персонаж = набір рис: шкіра, волосся, головний убір, окуляри, вуса, одяг.

const LOOKS = {
  nina: { bg: '#2e7d32', skin: '#f1c7a5', hair: '#8d6e63', hairStyle: 'bun', hat: 'forester', shirt: '#558b2f', glasses: false },
  andriy: { bg: '#b71c1c', skin: '#e0ac8a', hair: '#3e2723', hairStyle: 'short', hat: 'helmet', shirt: '#263238', stubble: true },
  mayor: { bg: '#1565c0', skin: '#efc3a0', hair: '#bdbdbd', hairStyle: 'bald', glasses: true, shirt: '#37474f', tie: '#c62828', mustache: '#9e9e9e' },
  stepan: { bg: '#e65100', skin: '#d79b74', hair: '#5d4037', hairStyle: 'short', hat: 'straw', shirt: '#1e88e5', mustache: '#4e342e', plaid: true },
  lida: { bg: '#6a1b9a', skin: '#f3cfb3', hair: '#c62828', hairStyle: 'long', shirt: '#f8bbd0', earrings: true, sunglasses: true },
  halia: { bg: '#ad1457', skin: '#eec1a3', hair: '#e0e0e0', hairStyle: 'short', hat: 'scarf', shirt: '#795548', glasses: true, wrinkles: true },
};

export function avatarSVG(who, size = 64) {
  const L = LOOKS[who];
  if (!L) return '';
  const p = [];
  p.push(`<circle cx="32" cy="32" r="32" fill="${L.bg}"/>`);
  p.push(`<circle cx="32" cy="32" r="30" fill="rgba(255,255,255,0.08)"/>`);
  // довге волосся позаду
  if (L.hairStyle === 'long') p.push(`<path d="M15 30 Q14 52 20 58 L44 58 Q50 52 49 30 Z" fill="${L.hair}"/>`);
  if (L.hairStyle === 'bun') p.push(`<circle cx="32" cy="12" r="6" fill="${L.hair}"/>`);
  // тулуб
  p.push(`<path d="M10 64 Q12 46 32 45 Q52 46 54 64 Z" fill="${L.shirt}"/>`);
  if (L.plaid) p.push(`<path d="M18 52 L46 52 M16 58 L48 58 M26 46 L24 64 M38 46 L40 64" stroke="rgba(0,0,0,0.25)" stroke-width="2"/>`);
  if (L.tie) p.push(`<path d="M29 46 L35 46 L33 50 L35 62 L32 64 L29 62 L31 50 Z" fill="${L.tie}"/><path d="M26 45 L32 50 L38 45" fill="none" stroke="#eceff1" stroke-width="2.5"/>`);
  if (who === 'andriy') p.push(`<path d="M14 56 L50 56" stroke="#ffeb3b" stroke-width="3"/>`);
  if (who === 'nina') p.push(`<circle cx="42" cy="54" r="3" fill="#ffd54f"/>`);
  // шия й обличчя
  p.push(`<rect x="27" y="38" width="10" height="9" rx="3" fill="${shade(L.skin, -18)}"/>`);
  p.push(`<ellipse cx="32" cy="28" rx="13" ry="15" fill="${L.skin}"/>`);
  p.push(`<ellipse cx="19" cy="29" rx="2.5" ry="4" fill="${shade(L.skin, -10)}"/><ellipse cx="45" cy="29" rx="2.5" ry="4" fill="${shade(L.skin, -10)}"/>`);
  if (L.earrings) p.push(`<circle cx="19" cy="35" r="1.8" fill="#ffd54f"/><circle cx="45" cy="35" r="1.8" fill="#ffd54f"/>`);
  // волосся спереду
  if (L.hairStyle === 'short') p.push(`<path d="M19 24 Q20 11 32 11 Q44 11 45 24 Q40 17 32 17 Q24 17 19 24 Z" fill="${L.hair}"/>`);
  if (L.hairStyle === 'long') p.push(`<path d="M18 28 Q17 10 32 10 Q47 10 46 28 Q42 16 30 18 Q24 20 18 28 Z" fill="${L.hair}"/>`);
  if (L.hairStyle === 'bun') p.push(`<path d="M19 25 Q19 13 32 13 Q45 13 45 25 Q41 18 32 18 Q23 18 19 25 Z" fill="${L.hair}"/>`);
  if (L.hairStyle === 'bald') p.push(`<path d="M19 27 Q18 20 21 18 L22 26 Z M45 27 Q46 20 43 18 L42 26 Z" fill="${L.hair}"/>`);
  // брови, очі, рот
  const browY = L.hat === 'helmet' ? 23 : 22;
  p.push(`<path d="M24 ${browY} L29 ${browY - 1} M35 ${browY - 1} L40 ${browY}" stroke="${shade(L.hair, -30)}" stroke-width="1.8" stroke-linecap="round"/>`);
  if (L.sunglasses) {
    p.push(`<rect x="22" y="24" width="9" height="6" rx="2.5" fill="#212121"/><rect x="33" y="24" width="9" height="6" rx="2.5" fill="#212121"/><path d="M31 26 L33 26" stroke="#212121" stroke-width="1.5"/>`);
  } else {
    p.push(`<ellipse cx="27" cy="27" rx="1.7" ry="2" fill="#263238"/><ellipse cx="37" cy="27" rx="1.7" ry="2" fill="#263238"/>`);
    p.push(`<circle cx="27.6" cy="26.4" r="0.6" fill="#fff"/><circle cx="37.6" cy="26.4" r="0.6" fill="#fff"/>`);
  }
  if (L.glasses) p.push(`<circle cx="27" cy="27" r="4.2" fill="rgba(255,255,255,0.12)" stroke="#424242" stroke-width="1.3"/><circle cx="37" cy="27" r="4.2" fill="rgba(255,255,255,0.12)" stroke="#424242" stroke-width="1.3"/><path d="M31.2 27 L32.8 27" stroke="#424242" stroke-width="1.3"/>`);
  p.push(`<path d="M32 29 Q30.5 33 32.5 33.5" fill="none" stroke="${shade(L.skin, -35)}" stroke-width="1.2" stroke-linecap="round"/>`);
  if (L.wrinkles) p.push(`<path d="M21 31 Q22 33 23 31 M41 31 Q42 33 43 31 M28 20 L36 20" stroke="${shade(L.skin, -30)}" stroke-width="0.8" fill="none"/>`);
  if (L.stubble) p.push(`<path d="M22 33 Q32 46 42 33 Q40 41 32 42 Q24 41 22 33 Z" fill="rgba(60,40,30,0.22)"/>`);
  if (L.mustache) p.push(`<path d="M26 35.5 Q32 32.5 38 35.5 Q32 34.8 26 35.5 Z" fill="${L.mustache}" stroke="${L.mustache}" stroke-width="1.5"/>`);
  p.push(`<path d="M28 37 Q32 39.5 36 37" fill="none" stroke="#8d3b3b" stroke-width="1.5" stroke-linecap="round"/>`);
  if (!L.mustache) p.push(`<ellipse cx="23.5" cy="33" rx="2.4" ry="1.4" fill="rgba(255,120,120,0.25)"/><ellipse cx="40.5" cy="33" rx="2.4" ry="1.4" fill="rgba(255,120,120,0.25)"/>`);
  // головні убори
  if (L.hat === 'helmet') p.push(`<path d="M16 22 Q17 7 32 7 Q47 7 48 22 Z" fill="#d32f2f"/><path d="M12 22 L52 22 L50 25 L14 25 Z" fill="#b71c1c"/><rect x="29" y="9" width="6" height="8" rx="1" fill="#ffd54f"/>`);
  if (L.hat === 'straw') p.push(`<ellipse cx="32" cy="17" rx="22" ry="5" fill="#e6c068"/><path d="M21 17 Q22 5 32 5 Q42 5 43 17 Z" fill="#f0cf7a"/><path d="M21.5 14 L42.5 14" stroke="#8d6e63" stroke-width="2.5"/>`);
  if (L.hat === 'forester') p.push(`<path d="M18 20 Q19 8 32 8 Q45 8 46 20 Z" fill="#33691e"/><path d="M17 20 L50 20 Q49 23 44 23 L17 22 Z" fill="#1b5e20"/><circle cx="32" cy="14" r="2.5" fill="#ffd54f"/>`);
  if (L.hat === 'scarf') p.push(`<path d="M17 30 Q15 8 32 8 Q49 8 47 30 Q44 18 32 17 Q20 18 17 30 Z" fill="#c2185b"/><path d="M17 30 Q20 42 27 44 L24 50 L20 44 Z" fill="#c2185b"/><circle cx="24" cy="13" r="1.4" fill="#fff59d"/><circle cx="32" cy="11" r="1.4" fill="#fff59d"/><circle cx="40" cy="13" r="1.4" fill="#fff59d"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">${p.join('')}</svg>`;
}

function shade(hex, d) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, v + d));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
