// Пісочниця «Моє місто сьогодні»: реальна погода з Open-Meteo → індекс Нестерова → симуляція.
import { CELL_HA, S, windName } from '../core/constants.js';
import { makeRng } from '../core/rng.js';
import { generateMap } from '../map/mapgen.js';
import { createSim, updateEnv } from '../engine/sim.js';
import { countState } from '../engine/fire.js';
import { dangerClass, fuelMoisture } from '../engine/danger.js';
import { createUnit, UNIT_TYPES } from '../engine/units.js';
import { geocode, fetchDays, fallbackDays } from '../data/weather.js';
import { esc } from '../render/ui.js';

export class Sandbox {
  constructor(game) {
    this.game = game;
    this.days = null;
    this.place = null;
  }

  open() {
    const g = this.game;
    g.phase = 'SANDBOX_SETUP';
    g.campaign = null;
    g.cfg = null;
    g.sim = null;
    g.side.innerHTML = '';
    g.renderHud();
    g.ui.showOverlay(`<div class="sheet"><h1>🌍 Пісочниця: моє місто сьогодні</h1>
      <p>Гра завантажить реальну погоду для твого міста за останні 14 днів і прогноз на 7 днів (сервіс Open-Meteo),
      порахує індекс Нестерова і покаже, як поводилася б пожежа в такий день.</p>
      <div class="row"><input type="text" id="city" value="${esc(this.place?.name || 'Херсон')}" placeholder="Назва міста">
      <button class="btn primary" data-act="load" style="flex:0 0 auto">Завантажити</button></div>
      <div id="sbres" style="margin-top:14px"></div>
      <div class="actions"><button class="btn" data-act="offline">Офлайн-приклад</button><button class="btn" data-act="back">← Назад</button></div></div>`);
    const ov = g.ui.overlay;
    const handler = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'back') { ov.removeEventListener('click', handler); g.showTitle(); }
      if (act === 'offline') { this.place = { name: 'Офлайн-приклад (не реальні виміри)' }; this.days = fallbackDays(); this.showDays(); }
      if (act === 'load') await this.load(ov.querySelector('#city').value.trim());
      if (act === 'sim') { ov.removeEventListener('click', handler); this.start(this.days[Number(b.dataset.k)]); }
    };
    ov.addEventListener('click', handler);
    ov.querySelector('#city').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.load(e.target.value.trim()); });
  }

  async load(name) {
    const res = this.game.ui.overlay.querySelector('#sbres');
    if (!name) return;
    res.innerHTML = '<p class="muted">Завантажуємо погоду…</p>';
    try {
      this.place = await geocode(name);
      this.days = await fetchDays(this.place.lat, this.place.lon);
      this.showDays();
    } catch (err) {
      res.innerHTML = `<p style="color:#ef5350">Не вдалося завантажити: ${esc(err.message)}. Спробуй ще раз або обери «Офлайн-приклад».</p>`;
    }
  }

  showDays() {
    const res = this.game.ui.overlay.querySelector('#sbres');
    const days = this.days;
    const maxG = Math.max(...days.map((d) => d.G), 1);
    const today = Math.max(0, days.length - 7);
    const bars = days.map((d, k) => `<i title="${d.date}: G=${Math.round(d.G)}" style="height:${Math.max(2, (d.G / maxG) * 100)}%;background:${d.cls.color};${k === today ? 'outline:2px solid #fff' : ''}"></i>`).join('');
    const rows = days.slice(today).map((d, k) => `<tr><td>${d.date}</td><td>${d.t13.toFixed(0)} °C</td><td>${Math.round(d.rh13)}%</td><td>${d.wind.toFixed(1)} м/с</td><td>${d.precip.toFixed(1)} мм</td><td>${Math.round(d.G)}</td>
      <td><span class="badge" style="background:${d.cls.color}">${d.cls.roman}</span></td><td><button class="btn" data-act="sim" data-k="${today + k}">▶</button></td></tr>`).join('');
    res.innerHTML = `<h2>${esc(this.place.name)}${this.place.country ? ', ' + esc(this.place.country) : ''}</h2>
      <p class="small muted">Індекс Нестерова за 21 день (білим обведено сьогодні). Дощ ≥ 3 мм обнуляє суму.</p>
      <div class="gbars">${bars}</div>
      <table class="forecast-table"><tr><th>Дата</th><th>T 13:00</th><th>Волог.</th><th>Вітер</th><th>Опади</th><th>G</th><th>Клас</th><th></th></tr>${rows}</table>`;
  }

  start(day) {
    const g = this.game;
    g.ui.hideOverlay();
    g.map = generateMap(2027);
    const st = g.map.station;
    const units = [
      createUnit('crew', st.x, st.y, 'Бригада 1'),
      createUnit('crew', st.x + 1, st.y, 'Бригада 2'),
      createUnit('truck', st.x, st.y, 'Автоцистерна'),
      createUnit('heli', st.x + 1, st.y, 'Гелікоптер'),
    ];
    this.day = day;
    g.sim = createSim({
      map: g.map,
      weather: { temp: day.t13, rh: day.rh13, wind: day.wind, windDir: day.windDir },
      G: day.G,
      units,
      towers: [],
      sandbox: true,
      duration: 1e9,
    });
    g.rng = makeRng(77);
    g.phase = 'SANDBOX';
    g.tool = 'ignite';
    g.paused = false;
    g.speed = 2;
    g.selected = null;
    this.renderSide();
    g.renderHud();
    g.ui.toast('Клацни на карту, щоб підпалити траву, і подивися, як поводиться вогонь.', 'info', 8000);
  }

  renderSide() {
    const g = this.game;
    const w = g.sim.weather;
    const tb = (id, label) => `<button class="btn ${g.tool === id ? 'active' : ''}" data-act="tool" data-tool="${id}">${label}</button>`;
    g.side.innerHTML = `<h2>Пісочниця</h2>
      <p class="small muted">${esc(this.place?.name || '')} · ${this.day?.date || ''}</p>
      <div class="row" id="speedrow"></div>
      <h3>Інструмент</h3>
      <div class="tools">${tb('ignite', '🔥 Підпалити')}${tb('select', '🖱 Підрозділи')}</div>
      <p class="small muted">ЛКМ по підрозділу — вибрати (клік по порожньому — зняти вибір), ПКМ — їхати; затисни ЛКМ з бригадою — мінсмуга (Shift — кут). Підпалює ЛКМ, коли нічого не вибрано.</p>
      <h3>Погода (можна змінювати)</h3>
      <label class="small">Вітер: <b id="vw">${w.wind.toFixed(1)}</b> м/с</label>
      <input type="range" min="0" max="16" step="0.5" value="${w.wind}" data-in="wind">
      <label class="small">Напрямок (звідки): <b id="vd">${Math.round(w.windDir)}° · ${windName(w.windDir)}</b></label>
      <input type="range" min="0" max="345" step="15" value="${Math.round(w.windDir / 15) * 15}" data-in="dir">
      <label class="small">Вологість повітря: <b id="vr">${Math.round(w.rh)}</b>%</label>
      <input type="range" min="5" max="90" step="1" value="${Math.round(w.rh)}" data-in="rh">
      <label class="small">Індекс Нестерова G: <b id="vg">${Math.round(g.sim.G)}</b></label>
      <input type="range" min="0" max="15000" step="100" value="${Math.round(g.sim.G)}" data-in="g">
      <div id="live"></div>
      <div class="tools" style="margin-top:10px">
        <button class="btn" data-act="sbreset">↺ Скинути карту</button>
        <button class="btn" data-act="sbmenu">← До вибору дня</button>
      </div>`;
    g.renderLive();
  }

  onInput(e) {
    const g = this.game;
    if (g.phase !== 'SANDBOX' || !e.target.dataset.in) return;
    const v = Number(e.target.value);
    const w = g.sim.weather;
    const k = e.target.dataset.in;
    if (k === 'wind') { w.wind = v; document.getElementById('vw').textContent = v.toFixed(1); }
    if (k === 'dir') { w.windDir = v; document.getElementById('vd').textContent = `${v}° · ${windName(v)}`; }
    if (k === 'rh') { w.rh = v; document.getElementById('vr').textContent = v; }
    if (k === 'g') { g.sim.G = v; document.getElementById('vg').textContent = v; }
    updateEnv(g.sim);
  }

  renderLive(live) {
    const g = this.game;
    const sim = g.sim;
    const st = sim.stats;
    const total = st.spreadBy.wind + st.spreadBy.slope + st.spreadBy.fuel + st.spreadBy.crown;
    const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
    const cls = dangerClass(sim.G);
    const units = sim.units.map((u) => {
      const def = UNIT_TYPES[u.type];
      return `<div class="card unit ${g.selected === u ? 'sel' : ''}" data-act="sel" data-id="${u.id}"><span class="dot" style="background:${def.color}">${def.letter}</span><div><b>${esc(u.name)}</b>${u.put ? `<br><small class="good">погасив ${u.put} кл.</small>` : ''}</div></div>`;
    }).join('');
    live.innerHTML = `<h3>Підрозділи</h3>${units}<h3>Модель зараз</h3>
      <div class="card"><div class="kv">
        <span>Клас небезпеки</span><b><span class="badge" style="background:${cls.color}">${cls.roman}</span></b>
        <span>Вологість палива</span><b>${(fuelMoisture(sim.G, sim.weather.rh) * 100).toFixed(0)}%</b>
        <span>Горить</span><b>${(sim.burning.length * CELL_HA).toFixed(1)} га</b>
        <span>Згоріло</span><b>${(countState(sim.grid, S.BURNT) * CELL_HA).toFixed(1)} га</b>
        <span>Час від підпалу</span><b>${sim.incidents.length ? sim.tick - sim.incidents[0].tick : 0} хв</b>
      </div></div>
      <div class="card small"><b>Що рухає вогонь</b><br>вітер ${pct(st.spreadBy.wind)}% · схили ${pct(st.spreadBy.slope)}% · паливо ${pct(st.spreadBy.fuel)}% · крони ${pct(st.spreadBy.crown)}%<br>іскри: ${st.spot} · зупинено перешкодами: ${st.blocked.break + st.blocked.road + st.blocked.water}</div>`;
  }

  action(act) {
    if (act === 'sbreset') this.start(this.day);
    if (act === 'sbmenu') this.open();
  }
}
