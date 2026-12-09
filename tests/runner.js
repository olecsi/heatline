// Мінімальний тест-ранер без залежностей: працює просто в браузері.
const results = [];
let group = '';

export function describe(name, fn) {
  group = name;
  fn();
  group = '';
}

export function it(name, fn) {
  const full = group ? `${group} › ${name}` : name;
  const t0 = performance.now();
  try {
    fn();
    results.push({ name: full, ok: true, ms: performance.now() - t0 });
  } catch (e) {
    results.push({ name: full, ok: false, err: e.message, ms: performance.now() - t0 });
  }
}

export function expect(v) {
  const fail = (msg) => { throw new Error(msg); };
  return {
    toBe: (x) => v === x || fail(`очікували ${x}, отримали ${v}`),
    toEqual: (x) => JSON.stringify(v) === JSON.stringify(x) || fail(`очікували ${JSON.stringify(x)}, отримали ${JSON.stringify(v)}`),
    toBeCloseTo: (x, eps = 0.05) => Math.abs(v - x) <= eps || fail(`очікували ≈${x}, отримали ${v}`),
    toBeGreaterThan: (x) => v > x || fail(`очікували > ${x}, отримали ${v}`),
    toBeLessThan: (x) => v < x || fail(`очікували < ${x}, отримали ${v}`),
    toBeTruthy: () => !!v || fail(`очікували істину, отримали ${v}`),
    toBeNull: () => v === null || fail(`очікували null, отримали ${JSON.stringify(v)}`),
  };
}

export function report(root) {
  const pass = results.filter((r) => r.ok).length;
  const total = results.length;
  root.innerHTML = `<h1>${pass === total ? '✅' : '❌'} Тести: ${pass}/${total}</h1>` +
    results.map((r) => `<div class="${r.ok ? 'ok' : 'fail'}">${r.ok ? '✔' : '✘'} ${r.name} <small>${r.ms.toFixed(1)} мс</small>${r.ok ? '' : `<pre>${r.err}</pre>`}</div>`).join('');
  document.title = `${pass === total ? 'PASS' : 'FAIL'} ${pass}/${total}`;
  // Для запуску в headless-браузері
  const out = document.createElement('pre');
  out.id = 'summary';
  out.textContent = results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? '' : ' :: ' + r.err}`).join('\n');
  root.appendChild(out);
}
