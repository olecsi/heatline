// Контролер гри: машина станів кампанії, введення, панелі.
// TITLE → DAY_INTRO → FORECAST → PREP → FIRE → EVENING → … → EPILOGUE → ENDING; окремо SANDBOX.
import { W, H, T, S, TERRAIN, CELL_HA, clamp, windName, formatTime } from '../core/constants.js';
import { idx, inb, lineCells4 } from '../core/grid.js';
import { makeRng } from '../core/rng.js';
import { generateMap } from '../map/mapgen.js';
import { createSim, simTick, finishDay, pendingIgnitions, addIncident, updateEnv } from '../engine/sim.js';
import { dewPoint, nesterovDaily, dangerClass, fuelMoisture } from '../engine/danger.js';
import { countState, waterBlast } from '../engine/fire.js';
import { createUnit, orderMove, orderDig, UNIT_TYPES } from '../engine/units.js';
import { BUILDINGS, BUILD_ORDER, UNIT_SHOP, UNIT_UPGRADES, PAY, levelOf, towersForSim } from './buildings.js';
import { orderEvacuation } from '../engine/evacuation.js';
import { heatVictims } from '../engine/heat.js';
import { Renderer, CELL } from '../render/renderer.js';
import { UI, $, esc } from '../render/ui.js';
import { DAYS, PRE_G } from './days.js';
import { STORY } from '../story/story.js';
import { CARDS, CARD_ORDER } from '../data/handbook.js';
import { analyzeDay, computeEnding, ENDINGS } from './report.js';
import { Sandbox } from '../sandbox/sandbox.js';

const TPS = 3; // тіків (ігрових хвилин) за секунду при швидкості ×1

const COST = { break: 1, clear: 6, warn: 10, cooling: 20 };
const MAX_LINE = 120; // найдовша мінсмуга за один наказ, клітинок

const MODE_TEXT = {
  idle: 'чекає наказу',
  move: 'рухається',
  dig: 'копає мінсмугу',
  engage: 'гасить вогонь',
  refill: 'набирає воду',
  fly: 'летить до вогню',
  return: 'летить по воду',
  reload: 'набирає воду',
};

export class Game {
  constructor() {
    this.canvas = $('#map');
    this.renderer = new Renderer(this.canvas);
    this.ui = new UI();
    this.side = $('#side');
    this.hud = $('#hud');
    this.cellinfo = $('#cellinfo');
    this.map = generateMap(2027);
    this.phase = 'TITLE';
    this.campaign = null;
    this.sim = null;
    this.speed = 1;
    this.paused = false;
    this.acc = 0;
    this.tool = 'select';
    this.selected = null;
    this.drag = null;
    this.hover = null;
    this.preview = null;
    this.overlay = null;
    this.rng = makeRng(1);
    this.lastSide = 0;
    this.params = new URLSearchParams(location.search);
    this.fast = this.params.has('fast') || this.params.has('final');
    // ?demo=1 — режим показу: без діалогів, більше грошей, кнопка «До результатів»
    this.demo = this.params.has('demo');
    this.skipStory = this.fast || this.demo || this.params.has('auto') || this.params.has('prep');
    this.sandbox = new Sandbox(this);
    this.bindInput();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- цикл
  frame(t) {
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    try {
      this.update(dt);
      this.renderer.draw(this.view(), dt);
      if (t - this.lastSide > 400) {
        this.lastSide = t;
        this.renderHud();
        this.renderLive();
      }
    } catch (e) {
      console.error(e);
      document.title = 'ERROR ' + e.message;
      this.ui.toast('Помилка: ' + e.message, 'fire');
    }
    requestAnimationFrame((tt) => this.frame(tt));
  }

  update(dt) {
    const running = this.phase === 'FIRE' || this.phase === 'SANDBOX' || this.phase === 'EPILOGUE_SIM';
    if (!running || !this.sim || this.paused) return;
    const mult = this.phase === 'EPILOGUE_SIM' ? 16 : this.speed;
    this.acc += dt * TPS * mult;
    let steps = 0;
    while (this.acc >= 1 && steps < 80) {
      simTick(this.sim, this.rng);
      this.acc -= 1;
      steps++;
      if (this.sim.done) break;
    }
    this.drainEvents();
    if (this.phase === 'FIRE') this.checkBuildings();
    if (this.sim.done) {
      if (this.phase === 'FIRE') this.endDay();
      else if (this.phase === 'EPILOGUE_SIM') this.showEnding();
    }
  }

  // сонячна станція ламається, якщо поруч горить
  checkBuildings() {
    const g = this.map.grid;
    for (const b of this.campaign.buildings) {
      if (b.kind !== 'solar' || b.damaged) continue;
      for (let dy = -1; dy <= 1 && !b.damaged; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (inb(b.x + dx, b.y + dy) && g.state[idx(b.x + dx, b.y + dy)] === S.BURNING) {
          b.damaged = true;
          this.ui.toast('☀ Вогонь пошкодив сонячну станцію! Без ремонту доходу не буде.', 'fire', 5000);
          break;
        }
      }
    }
  }

  // режим показу: миттєво дораховує решту дня тією самою симуляцією
  skipDay() {
    if (!this.demo || this.phase !== 'FIRE' || !this.sim) return;
    this.paused = false;
    while (!this.sim.done) {
      simTick(this.sim, this.rng);
      this.checkBuildings();
    }
    this.sim.events.length = 0;
    this.endDay();
  }

  drainEvents() {
    for (const e of this.sim.events) this.ui.toast(e.text, e.type);
    this.sim.events.length = 0;
  }

  view() {
    return {
      map: this.map,
      sim: ['FIRE', 'EPILOGUE_SIM', 'SANDBOX'].includes(this.phase) ? this.sim : null,
      phase: this.phase,
      overlay: this.overlay,
      riskMoisture: this.campaign && this.cfg ? fuelMoisture(this.campaign.G, this.cfg.weather.rh) : null,
      buildings: this.campaign ? this.campaign.buildings : [],
      ghost: this.ghost,
      hoverB: this.hoverB,
      line: this.line,
      units: this.sim && this.phase !== 'EPILOGUE_SIM' ? this.sim.units : [],
      selected: this.selected,
      preview: this.preview,
      hover: this.hover,
      wind: this.cfg?.weather.wind,
      windDir: this.cfg?.weather.windDir,
    };
  }

  // ---------------------------------------------------------------- старт
  showTitle() {
    this.phase = 'TITLE';
    this.sim = null;
    this.campaign = null;
    this.cfg = null;
    this.map = generateMap(2027);
    this.side.innerHTML = '';
    this.renderHud();
    this.ui.showOverlay(`<div class="sheet">
      <p class="title-logo">HEATLINE</p>
      <p class="title-sub">П'ять днів спеки. Одна громада. Твої рішення.</p>
      <p>Шостий тиждень без дощу. Лісничиха Ніна Петрівна в лікарні, і пожежну варту громади Сосновий Яр тепер ведеш ти.
      Прогнозуй небезпеку, прокладай мінсмуги, гаси пожежі, евакуюй людей і бережи найвразливіших від спеки.
      Вогонь у грі поширюється за справжньою фізичною моделлю: вітер, вологість, рельєф і тип рослинності.</p>
      <div class="actions">
        <button class="btn primary" data-act="new">▶ Нова гра</button>
        <button class="btn" data-act="sandbox">🌍 Пісочниця: моє місто сьогодні</button>
        <button class="btn" data-act="handbook-all">📖 Довідник рятувальника</button>
        <button class="btn" data-act="help">❔ Як грати</button>
      </div>
      <p class="muted small" style="margin-top:18px">Проєкт для GENIUS Olympiad 2027 · категорія Coding · тема «Екстремальна спека та лісові пожежі»</p>
    </div>`);
    this.overlayActions({
      new: () => this.newCampaign(),
      sandbox: () => this.sandbox.open(),
      'handbook-all': () => this.showHandbook(true, () => this.showTitle()),
      help: () => this.showHelp(() => this.showTitle()),
    });
  }

  overlayActions(map) {
    const ov = this.ui.overlay;
    const handler = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !map[b.dataset.act]) return;
      ov.removeEventListener('click', handler);
      map[b.dataset.act](b.dataset);
    };
    ov.addEventListener('click', handler);
  }

  showHelp(back) {
    this.ui.showOverlay(`<div class="sheet"><h1>Як грати</h1>
      <h2>Цикл дня</h2>
      <ol>
        <li><b>Прогноз.</b> Подивись погоду, індекс Нестерова і карту ризику: червоне горить найлегше.</li>
        <li><b>Підготовка.</b> Мінсмуги (тягни мишею, <b>Shift</b> — закріпити кут), прибирання сухостою, будівлі, нова техніка й прокачка.</li>
        <li><b>Пожежа.</b> Підрозділи без наказу самі гасять вогонь поруч. Ти вирішуєш, куди їх послати, де копати смугу, кого евакуювати.</li>
        <li><b>Вечір.</b> Звіт, оплата за роботу варти, розмови з мешканцями.</li>
      </ol>
      <h2>Керування</h2>
      <p><b>ЛКМ</b> по підрозділу — вибрати · <b>ПКМ</b> по карті — їхати туди (гелікоптер — скинути воду) · <b>затиснути ЛКМ</b> з вибраною бригадою — намалювати мінсмугу, <b>Shift</b> під час малювання — кут · короткий клік у порожнє місце — зняти вибір.</p>
      <p><b>Пробіл</b> — пауза · <b>1/2/3</b> — швидкість ×1/×2/×4 · <b>Esc</b> — скасувати.</p>
      <h2>Будівлі</h2>
      <p>🗼 <b>Вежа огляду</b> — бачить дим одразу, перші хвилини вогонь стримують добровольці. 💧 <b>Водонапірна башта</b> — раз на день гасить усе в радіусі. ☀ <b>Сонячна станція</b> — гроші щоранку, але боїться вогню. Наведи мишку на будівлю — побачиш характеристики й кнопку прокачки.</p>
      <h2>Гроші</h2>
      <p>Щоранку громада дає бюджет (більше, якщо тобі довіряють). Ввечері платять за роботу: за кожну погашену клітинку, за кожну пожежу, зупинену малою, і бонус, якщо ніхто не постраждав.</p>
      <h2>Важливо</h2>
      <p>Вогонь швидко біжить за вітром, повільно — проти. Дороги, вода й мінсмуги зупиняють низову пожежу, але за вітру від 9 м/с іскри перелітають. На поле з нерозірваними боєприпасами наземні бригади не заходять.</p>
      <div class="actions"><button class="btn primary" data-act="back">Зрозуміло</button></div></div>`);
    this.overlayActions({ back });
  }

  showHandbook(all, back) {
    const have = all ? new Set(CARD_ORDER) : this.campaign?.cards || new Set();
    const html = CARD_ORDER.map((id) => {
      const c = CARDS[id];
      return have.has(id)
        ? `<div class="hcard"><h4>${esc(c.title)}</h4><p>${esc(c.text)}</p></div>`
        : `<div class="hcard locked"><h4>???</h4><p>Відкриється під час гри.</p></div>`;
    }).join('');
    this.ui.showOverlay(`<div class="sheet"><h1>📖 Довідник рятувальника</h1><div class="cards-grid">${html}</div>
      <div class="actions"><button class="btn primary" data-act="back">Закрити</button></div></div>`);
    this.overlayActions({ back });
  }

  newCampaign() {
    this.ui.hideOverlay();
    this.map = generateMap(2027);
    this.campaign = {
      day: 0,
      budget: this.demo ? 500 : 60,
      trust: 60,
      flags: new Set(),
      warned: false,
      cooling: false,
      buildings: [], // { id, kind, x, y, level, charge, damaged }
      fleet: [], // типи підрозділів, що є в громади
      up: { crewTrain: 0, pumps: 0, bucket: 0 },
      G: PRE_G,
      history: [],
      cards: new Set(['nesterov']),
      freeBreak: 0,
      nextB: 1,
    };
    const startDay = clamp(Number(this.params.get('day')) || 1, 1, 5);
    // для debug-старту з дня N: техніка попередніх днів уже є
    for (let d = 1; d < startDay; d++) this.campaign.fleet.push(...DAYS[d - 1].newUnits);
    this.goDay(startDay);
  }

  applyFx(fx) {
    if (!fx) return;
    const c = this.campaign;
    if (fx.budget) c.budget += fx.budget;
    if (fx.trust) c.trust = clamp(c.trust + fx.trust, 0, 100);
    if (fx.flag) {
      c.flags.add(fx.flag);
      if (fx.flag === 'warned') c.warned = true;
      if (fx.flag === 'cooling') c.cooling = true;
      if (fx.flag === 'extraCrew') c.fleet.push('crew');
    }
    const parts = [];
    if (fx.budget) parts.push(`${fx.budget > 0 ? '+' : ''}${fx.budget} бюджету`);
    if (fx.trust) parts.push(`${fx.trust > 0 ? '+' : ''}${fx.trust} довіри`);
    if (parts.length) this.ui.toast(parts.join(', '), fx.trust < 0 ? 'warn' : 'good', 3500);
    this.renderHud();
  }

  async runDialogue(nodes) {
    for (const n of nodes) {
      if (this.skipStory) {
        // режим швидкого проходу для автоперевірки: обираємо перший варіант
        if (n.if && n.then) { await this.runDialogue(n.if(this.campaign) ? n.then : n.else || []); continue; }
        if (n.if && !n.if(this.campaign)) continue;
        if (n.choices) { const ch = n.choices[0]; this.applyFx(ch.fx); if (ch.then) await this.runDialogue(ch.then); }
        continue;
      }
      if (n.if && n.then) {
        await this.runDialogue(n.if(this.campaign) ? n.then : n.else || []);
        continue;
      }
      if (n.if && !n.if(this.campaign)) continue;
      const text = typeof n.t === 'function' ? n.t(this.campaign) : n.t;
      if (n.choices) {
        const avail = n.choices.filter((c) => !c.if || c.if(this.campaign));
        const ch = await this.ui.choose(n.s, text, avail);
        this.applyFx(ch.fx);
        if (ch.then) await this.runDialogue(ch.then);
      } else {
        await this.ui.say(n.s, text);
      }
    }
  }

  // ---------------------------------------------------------------- день
  async goDay(n) {
    const c = this.campaign;
    const cfg = DAYS[n - 1];
    this.cfg = cfg;
    c.day = n;
    c.G += nesterovDaily(cfg.weather.temp, dewPoint(cfg.weather.temp, cfg.weather.rh));
    if (n > 1) {
      const base = PAY.morningBase + Math.round(c.trust / 10);
      let solar = 0;
      for (const b of c.buildings) if (b.kind === 'solar' && !b.damaged) solar += levelOf(b).income;
      c.budget += base + solar;
      this.ui.toast(`Ранковий бюджет: +${base} від громади${solar ? `, +${solar} від сонячних станцій` : ''}`, 'good', 5000);
    }
    for (const b of c.buildings) if (b.kind === 'water') b.charge = 1;
    for (const t of cfg.newUnits) c.fleet.push(t);
    c.freeBreak = c.flags.has('stepanHelps') ? 20 : 0;
    this.sim = null;
    this.selected = null;
    this.overlay = null;
    this.phase = 'DAY_INTRO';
    this.side.innerHTML = `<h2>День ${n} з 5</h2><p class="muted">${cfg.date}</p>`;
    this.renderHud();
    if (!this.skipStory) {
      await this.ui.sheet(`<div class="sheet" style="text-align:center"><p class="muted">День ${n} з 5 · ${cfg.date}</p>
        <h1 style="font-size:34px">${esc(cfg.title)}</h1>
        <p>+${cfg.weather.temp} °C · вологість ${cfg.weather.rh}% · вітер ${cfg.weather.wind} м/с, ${windName(cfg.weather.windDir)}</p>
        <div class="actions" style="justify-content:center"><button class="btn primary" data-go="1">Почати день ▸</button></div></div>`);
      this.ui.hideOverlay();
    }
    await this.runDialogue(STORY[n].intro);
    this.enterForecast();
  }

  enterForecast() {
    this.phase = 'FORECAST';
    this.overlay = 'risk';
    const c = this.campaign;
    const w = this.cfg.weather;
    const td = dewPoint(w.temp, w.rh);
    const add = nesterovDaily(w.temp, td);
    const cls = dangerClass(c.G);
    const m = fuelMoisture(c.G, w.rh);
    this.side.innerHTML = `<h2>Ранок: прогноз</h2>
      <div class="card"><div class="kv">
        <span>Температура о 13:00</span><b>+${w.temp} °C</b>
        <span>Відносна вологість</span><b>${w.rh}%</b>
        <span>Точка роси</span><b>${td.toFixed(1)} °C</b>
        <span>Вітер</span><b>${w.wind}${w.gust ? '–' + (w.wind + w.gust) : ''} м/с, ${windName(w.windDir)}</b>
      </div></div>
      <h3>Індекс Нестерова</h3>
      <div class="card">
        <p class="small">Сьогодні до суми додається<br><b>T·(T − Td) = ${w.temp}·(${w.temp} − ${td.toFixed(1)}) = ${Math.round(add)}</b></p>
        <p>G = <b>${Math.round(c.G)}</b> → клас <span class="badge" style="background:${cls.color}">${cls.roman}</span> ${cls.name} небезпека</p>
        <p class="small muted">Вологість дрібного палива ≈ ${(m * 100).toFixed(0)}%. Що сухіше, то легше займається трава.</p>
      </div>
      <p class="small">На карті підсвічено ризик займання: <span style="color:#ffd54f">жовте</span> — помірний, <span style="color:#ff5722">червоне</span> — високий.</p>
      <div class="tools" style="margin-top:14px">
        <button class="btn" data-act="card" data-id="nesterov">📖 Що таке індекс Нестерова</button>
        <button class="btn primary" data-act="toPrep">До підготовки ▸</button>
      </div>`;
    if (this.skipStory && !this.demo && !this.params.has('forecast')) this.enterPrep();
  }

  enterPrep() {
    this.phase = 'PREP';
    this.overlay = null;
    this.tool = 'none';
    this.renderPrep();
    if (this.fast || this.params.has('auto')) this.enterFire();
  }

  unitListForDay() {
    return [...this.campaign.fleet];
  }

  renderPrep() {
    const c = this.campaign;
    const tb = (id, label, cost, desc) =>
      `<button class="btn ${this.tool === id ? 'active' : ''}" data-act="tool" data-tool="${id}">${label} <small>· ${cost}</small><br><small>${desc}</small></button>`;
    const builds = BUILD_ORDER.map((k) => {
      const d = BUILDINGS[k];
      const have = c.buildings.filter((b) => b.kind === k).length;
      const full = have >= d.max;
      return `<button class="btn ${this.tool === 'b:' + k ? 'active' : ''}" data-act="tool" data-tool="b:${k}" ${full ? 'disabled' : ''}>
        ${d.icon} ${d.name} <small>· ${d.cost} · ${have}/${d.max}</small><br><small>${esc(d.desc)}</small><br><small class="stat">${d.stats(d.levels[0]).join(' · ')}</small></button>`;
    }).join('');
    const count = (t) => c.fleet.filter((x) => x === t).length;
    const shop = Object.entries(UNIT_SHOP).map(([t, d]) => {
      const n = count(t);
      const locked = t === 'truck' && n === 0 && c.day < 3;
      if (locked) return '';
      return `<button class="btn" data-act="buyUnit" data-t="${t}" ${n >= d.max ? 'disabled' : ''}>${d.label} · ${d.cost} <small>(${n}/${d.max})</small></button>`;
    }).join('');
    const ups = Object.entries(UNIT_UPGRADES).map(([k, d]) => {
      if (count(d.unit) === 0) return '';
      const l = c.up[k];
      if (l >= d.cost.length) return `<div class="card small">✔ ${d.icon} ${d.name}: максимум</div>`;
      return `<button class="btn" data-act="upUnit" data-k="${k}">${d.icon} ${d.name} → рів. ${l + 2} · ${d.cost[l]}<br><small>${esc(d.text[l])}</small></button>`;
    }).join('');
    const fleetText = Object.keys(UNIT_TYPES).map((t) => count(t) && `${UNIT_TYPES[t].name} ×${count(t)}`).filter(Boolean).join(', ');
    this.side.innerHTML = `<h2>Підготовка</h2>
      <div class="card"><div class="kv"><span>Бюджет</span><b>${c.budget}</b>${c.freeBreak > 0 ? `<span>Трактор Степана</span><b>${c.freeBreak} кл. безкоштовно</b>` : ''}</div></div>
      <p class="small muted">Наведи мишку на будівлю на карті, щоб побачити її характеристики і прокачати. Права кнопка скасовує інструмент.</p>
      <h3>На карті</h3>
      <div class="tools">
        ${tb('break', '⛏ Мінсмуга', `${COST.break} за клітинку`, 'Тягни мишею. Shift — закріпити кут і вести смугу далі.')}
        ${tb('clear', '🪓 Прибрати сухостій', COST.clear, 'Зона 5×5: ліс і трава горять удвічі гірше.')}
      </div>
      <h3>Будівлі</h3>
      <div class="tools">${builds}</div>
      <h3>Техніка · ${fleetText}</h3>
      <div class="tools">${shop}${ups}</div>
      <h3>Рішення для громади</h3>
      <div class="tools">
        ${c.warned ? '<div class="card small">✔ Система оповіщення працює</div>' : `<button class="btn" data-act="buy" data-what="warn">📢 Система оповіщення · ${COST.warn}<br><small>Швидша евакуація, люди знають про спеку.</small></button>`}
        ${c.cooling ? '<div class="card small">✔ Пункт охолодження відкрито</div>' : `<button class="btn" data-act="buy" data-what="cooling">❄ Пункт охолодження · ${COST.cooling}<br><small>Захищає літніх людей від теплового удару.</small></button>`}
      </div>
      <p class="hint">${esc(this.cfg.hint)}</p>
      <div class="tools" style="margin-top:12px"><button class="btn primary" data-act="startFire">Почати день · 11:00 ▸</button></div>`;
  }

  spend(cost) {
    const c = this.campaign;
    if (c.budget < cost) { this.ui.toast(`Не вистачає бюджету: треба ${cost}, є ${c.budget}`, 'warn'); return false; }
    c.budget -= cost;
    this.renderHud();
    return true;
  }

  buy(what) {
    const c = this.campaign;
    if (!this.spend(COST[what])) return;
    if (what === 'warn') c.warned = true;
    if (what === 'cooling') c.cooling = true;
    this.renderPrep();
  }

  buyUnit(t) {
    const c = this.campaign;
    if (c.fleet.filter((x) => x === t).length >= UNIT_SHOP[t].max) return;
    if (!this.spend(UNIT_SHOP[t].cost)) return;
    c.fleet.push(t);
    this.ui.toast(`${UNIT_TYPES[t].name}: у строю з сьогоднішнього дня`, 'good');
    this.renderPrep();
  }

  upUnit(k) {
    const c = this.campaign;
    const d = UNIT_UPGRADES[k];
    const l = c.up[k];
    if (l >= d.cost.length || !this.spend(d.cost[l])) return;
    c.up[k]++;
    this.ui.toast(`${d.name}: рівень ${l + 2}`, 'good');
    this.renderPrep();
  }

  // Чи можна поставити будівлю kind у клітинку (x, y); повертає текст причини або ''
  placeProblem(kind, x, y) {
    const c = this.campaign;
    const g = this.map.grid;
    const d = BUILDINGS[kind];
    const i = idx(x, y);
    const t = g.terrain[i];
    if (c.buildings.filter((b) => b.kind === kind).length >= d.max) return `Ліміт: ${d.max}`;
    if (t === T.WATER || t === T.HOUSE || t === T.STATION) return 'Тут не можна будувати';
    if (g.uxo[i]) return 'Поле з боєприпасами';
    if (g.state[i] === S.BURNT && kind === 'solar') return 'На згарищі не будують';
    if (c.buildings.some((b) => Math.max(Math.abs(b.x - x), Math.abs(b.y - y)) < 3)) return 'Занадто близько до іншої будівлі';
    if (c.budget < d.cost) return `Не вистачає бюджету (${d.cost})`;
    return '';
  }

  placeBuilding(kind, x, y) {
    const c = this.campaign;
    const why = this.placeProblem(kind, x, y);
    if (why) return this.ui.toast(why, 'warn');
    this.spend(BUILDINGS[kind].cost);
    c.buildings.push({ id: c.nextB++, kind, x, y, level: 1, charge: 1, damaged: false });
    this.ui.toast(`${BUILDINGS[kind].icon} ${BUILDINGS[kind].name} збудовано`, 'good');
    if (c.buildings.filter((b) => b.kind === kind).length >= BUILDINGS[kind].max) this.tool = 'none';
    this.renderPrep();
  }

  upgradeBuilding(b) {
    const d = BUILDINGS[b.kind];
    if (b.level > d.up.length) return;
    if (!this.spend(d.up[b.level - 1])) return;
    b.level++;
    this.ui.toast(`${d.icon} ${d.name}: рівень ${b.level}`, 'good');
    if (this.sim) this.sim.towers = towersForSim(this.campaign.buildings);
    this.refreshSide();
  }

  repairBuilding(b) {
    if (!b.damaged || !this.spend(BUILDINGS[b.kind].repair)) return;
    b.damaged = false;
    this.ui.toast('Станцію відремонтовано', 'good');
    this.refreshSide();
  }

  fireWaterTower(b) {
    if (!this.sim || this.phase !== 'FIRE' || b.charge <= 0) return;
    const r = levelOf(b).r;
    const n = waterBlast(this.map.grid, b.x, b.y, r, this.sim.stats);
    b.charge = 0;
    this.sim.fx.push({ kind: 'splash', x: b.x, y: b.y, r });
    this.sim.stats.towerPut = (this.sim.stats.towerPut || 0) + n;
    this.ui.toast(n ? `💧 Залп башти: погашено ${n} кл. вогню` : '💧 Залп башти: вогню не було, але земля змочена', n ? 'good' : 'info');
  }

  refreshSide() {
    if (this.phase === 'PREP') this.renderPrep();
    else this.renderLive();
    this.showBMenu(this.hoverB, true);
  }

  prepApply(kind, cells) {
    const c = this.campaign;
    const g = this.map.grid;
    if (kind === 'break') {
      let done = 0;
      for (const [x, y] of cells) {
        const i = idx(x, y);
        const t = g.terrain[i];
        if (!TERRAIN[t].flammable || t === T.HOUSE || g.state[i] !== S.UNBURNED || g.uxo[i]) continue;
        if (c.freeBreak > 0) c.freeBreak--;
        else if (c.budget >= COST.break) c.budget -= COST.break;
        else { this.ui.toast('Бюджет закінчився — смугу проклали частково', 'warn'); break; }
        g.terrain[i] = T.BREAK;
        done++;
      }
      if (done) g.version++;
    } else if (kind === 'clear') {
      if (c.budget < COST.clear) return this.ui.toast('Не вистачає бюджету', 'warn');
      const [cx, cy] = cells[0];
      let n = 0;
      for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) {
        if (!inb(x, y)) continue;
        const i = idx(x, y);
        if (TERRAIN[g.terrain[i]].flammable && g.fuelMod[i] > 0.5) { g.fuelMod[i] = 0.5; n++; }
      }
      if (n) { c.budget -= COST.clear; g.version++; } else this.ui.toast('Тут уже прибрано', 'info');
    }
    this.renderPrep();
    this.renderHud();
  }

  enterFire() {
    const c = this.campaign;
    const cfg = this.cfg;
    const st = this.map.station;
    const types = this.unitListForDay();
    const num = {};
    const units = types.map((t, k) => {
      num[t] = (num[t] || 0) + 1;
      const many = types.filter((x) => x === t).length > 1;
      const name = UNIT_TYPES[t].name + (many ? ` ${num[t]}` : '');
      return createUnit(t, st.x + (k % 3) - 1, st.y + ((k / 3) | 0), name, c.up);
    });
    const ignitions = cfg.ignitions.filter((e) => !e.skipIf || !c.flags.has(e.skipIf));
    this.burntBefore = countState(this.map.grid, S.BURNT);
    this.sim = createSim({
      map: this.map,
      weather: cfg.weather,
      G: c.G,
      ignitions,
      windSchedule: cfg.windSchedule,
      units,
      towers: towersForSim(c.buildings),
      warned: c.warned,
    });
    this.rng = makeRng(1000 + c.day);
    this.phase = 'FIRE';
    this.paused = false;
    this.speed = 1;
    this.tool = 'select';
    this.selected = null;
    this.line = null;
    this.acc = 0;
    this.renderFireSide();
    this.ui.toast('11:00. Варта почалася. Стеж за димом!', 'info');
    const skip = Number(this.params.get('t')) || 0;
    if (skip) for (let k = 0; k < skip && !this.sim.done; k++) simTick(this.sim, this.rng);
    if (this.fast) {
      while (!this.sim.done) simTick(this.sim, this.rng);
    }
  }

  renderFireSide() {
    this.side.innerHTML = `<h2>Пожежна варта</h2>
      <div class="row" id="speedrow"></div>
      ${this.demo ? '<button class="btn primary" data-act="skipDay" style="width:100%;margin:8px 0">⏩ До результатів</button>' : ''}
      <div class="card small controls">
        <b>ЛКМ</b> по підрозділу — вибрати · <b>ПКМ</b> — їхати / скинути воду<br>
        <b>Затисни ЛКМ</b> з бригадою — мінсмуга, <b>Shift</b> — кут · клік у порожнє — зняти вибір
      </div>
      <div id="live"></div>`;
    this.renderLive();
  }

  renderLive() {
    const live = $('#live');
    const sr = $('#speedrow');
    if (sr && this.sim) {
      const sp = (v, l) => `<button class="btn ${!this.paused && this.speed === v ? 'active' : ''}" data-act="speed" data-v="${v}">${l}</button>`;
      sr.innerHTML = `<button class="btn ${this.paused ? 'active' : ''}" data-act="pause">${this.paused ? '▶' : '⏸'}</button>${sp(1, '×1')}${sp(2, '×2')}${sp(4, '×4')}`;
    }
    if (!live || !this.sim) return;
    if (this.phase === 'SANDBOX') return this.sandbox.renderLive(live);
    if (this.phase !== 'FIRE') return;
    const sim = this.sim;
    const units = sim.units.map((u) => {
      const def = UNIT_TYPES[u.type];
      let extra = '';
      if (u.type === 'truck') extra = ` · вода ${Math.round((u.tank / u.stat.tank) * 100)}%`;
      if (u.type === 'crew' && u.digQueue.length) extra = ` · ще ${u.digQueue.length} кл.`;
      if (u.type === 'heli' && u.mode === 'reload') extra = ` · ${u.timer} хв`;
      const work = [u.put ? `погасив ${u.put}` : '', u.dug ? `викопав ${u.dug}` : ''].filter(Boolean).join(', ');
      return `<div class="card unit ${this.selected === u ? 'sel' : ''}" data-act="sel" data-id="${u.id}"><span class="dot" style="background:${def.color}">${def.letter}</span><div><b>${esc(u.name)}</b><br><small class="muted">${MODE_TEXT[u.mode] || u.mode}${extra}</small>${work ? `<br><small class="good">${work} кл.</small>` : ''}</div></div>`;
    }).join('');
    const sets = this.map.settlements.map((s) => {
      const left = Math.round(s.remaining);
      let st = `${left} з ${s.residents} людей на місці`;
      let btn = `<button class="btn" data-act="evac" data-id="${s.id}" style="margin-top:6px">🚌 Евакуювати</button>`;
      if (s.evacDone) { st = 'усіх евакуйовано'; btn = ''; }
      else if (s.evacuating) { st = s.routeBlocked ? '⚠ дорогу перекрито!' : `евакуація: вивезено ${s.residents - left}`; btn = ''; }
      const threat = s.minFireDist < 6 ? '<b style="color:#ef5350">вогонь поруч!</b>' : s.minFireDist < 15 ? '<span style="color:#ffb74d">дим близько</span>' : '';
      const frac = s.residents ? 1 - s.remaining / s.residents : 0;
      return `<div class="card"><b>${esc(s.name)}</b> ${threat}<br><small class="muted">${st}${s.housesLost ? ` · згоріло будинків: ${s.housesLost}` : ''}</small>
        ${s.evacuating || s.evacDone ? `<div class="bar"><i style="width:${frac * 100}%"></i></div>` : ''}${btn}</div>`;
    }).join('');
    const burntHa = ((countState(this.map.grid, S.BURNT) + sim.burning.length - this.burntBefore) * CELL_HA).toFixed(1);
    const fires = sim.incidents.filter((i) => i.detected && !i.silent).length;
    const canEnd = sim.burning.length === 0 && pendingIgnitions(sim) === 0 && sim.tick > 30;
    const wt = (this.campaign?.buildings || []).filter((b) => b.kind === 'water').map((b, k) =>
      `<button class="btn ${b.charge ? '' : ''}" data-act="blast" data-id="${b.id}" ${b.charge ? '' : 'disabled'}>💧 Залп башти ${k + 1} ${b.charge ? '' : '(використано)'}</button>`).join('');
    live.innerHTML = `<h3>Підрозділи</h3>${units}${wt ? `<h3>Водонапірні башти</h3><div class="tools">${wt}</div>` : ''}
      <h3>Населені пункти</h3>${sets}
      <h3>Обстановка</h3>
      <div class="card"><div class="kv"><span>Виявлено пожеж</span><b>${fires}</b><span>Зараз горить</span><b>${(sim.burning.length * CELL_HA).toFixed(1)} га</b><span>Згоріло сьогодні</span><b>${burntHa} га</b></div></div>
      <button class="btn ${canEnd ? 'primary' : ''}" data-act="endEarly" ${canEnd ? '' : 'disabled'} style="width:100%;margin-top:8px">Завершити день достроково</button>`;
  }

  async endDay() {
    if (this.phase !== 'FIRE') return;
    this.phase = 'EVENING';
    const sim = this.sim;
    const c = this.campaign;
    // скільки пожеж зупинили малими: рахуємо площу кожної до того, як решта догорить уночі
    const area = new Map();
    const alive = new Set();
    const g = this.map.grid;
    for (let i = 0; i < g.state.length; i++) {
      const id = g.fireId[i];
      if (id < 0) continue;
      area.set(id, (area.get(id) || 0) + 1);
      if (g.state[i] === S.BURNING) alive.add(id);
    }
    const contained = sim.incidents.filter((inc) => inc.detected && !inc.silent && !alive.has(inc.id) && (area.get(inc.id) || 0) < PAY.containedCells).length;
    const unitPut = sim.units.reduce((a, u) => a + u.put, 0) + (sim.stats.towerPut || 0);
    finishDay(sim);
    const burnt = countState(this.map.grid, S.BURNT) - this.burntBefore;
    const heat = heatVictims(this.map.settlements, this.cfg.weather.temp, { cooling: c.cooling, warned: c.warned });
    const report = analyzeDay(sim, {
      day: c.day,
      burntCells: burnt,
      heat: heat.total,
      cooling: c.cooling,
      warned: c.warned,
      towers: c.buildings.filter((b) => b.kind === 'tower').length,
    });
    // довіра громади реагує на результати дня
    let dTrust = 0;
    const notes = [];
    if (report.injured > 0) { const d = Math.min(20, Math.round(report.injured * 2)); dTrust -= d; notes.push(`постраждали люди: −${d}`); }
    if (report.housesLost > 0) { dTrust -= report.housesLost; notes.push(`згоріли будинки: −${report.housesLost}`); }
    if (report.heat > 0) { dTrust -= report.heat; notes.push(`жертви спеки: −${report.heat}`); }
    for (const s of report.needlessEvac) { dTrust -= 3; notes.push(`евакуація «${s}» виявилася зайвою: −3`); }
    if (report.injured === 0 && report.housesLost === 0) { dTrust += 3; notes.push('люди в безпеці: +3'); }
    c.trust = clamp(c.trust + dTrust, 0, 100);
    report.trustDelta = dTrust;
    report.trustNotes = notes;
    // оплата за роботу: погашене, зупинені пожежі, відсутність втрат
    const pay = [
      ['Погашено клітинок вогню', unitPut, Math.round(unitPut * PAY.perExtinguished)],
      ['Пожеж зупинено малими', contained, contained * PAY.perContained],
      ['Без втрат серед людей і будинків', report.injured === 0 && report.housesLost === 0 ? '✔' : '—', report.injured === 0 && report.housesLost === 0 ? PAY.noLosses : 0],
    ];
    report.pay = pay;
    report.payTotal = pay.reduce((a, p) => a + p[2], 0);
    c.budget += report.payTotal;
    c.history.push(report);
    this.sim = null;
    this.selected = null;
    this.side.innerHTML = `<h2>Вечір</h2><p class="muted">${this.cfg.date}</p>`;
    this.renderHud();
    if (!this.fast) await this.showReport(report);
    await this.runDialogue(STORY[c.day].evening);
    const newCards = this.cfg.cards.filter((id) => !c.cards.has(id));
    newCards.forEach((id) => c.cards.add(id));
    if (newCards.length && !this.fast) {
      await this.ui.sheet(`<div class="sheet"><h1>📖 Нові картки довідника</h1><div class="cards-grid">${newCards
        .map((id) => `<div class="hcard"><h4>${esc(CARDS[id].title)}</h4><p>${esc(CARDS[id].text)}</p></div>`).join('')}</div>
        <div class="actions"><button class="btn primary" data-go="1">Далі ▸</button></div></div>`);
      this.ui.hideOverlay();
    }
    if (c.day < 5) this.goDay(c.day + 1);
    else this.epilogue();
  }

  async showReport(r) {
    const rows = [
      ['Згоріло', `${r.burntHa} га`],
      ['Згоріло будинків', r.housesLost],
      ['Травмовано у вогні', r.injured],
      ['Постраждали від спеки', r.heat],
      ['Пожеж за день', r.fires],
      ['Догоріло вночі', `${r.overnightHa} га`],
      ['Довіра громади', `${r.trustDelta >= 0 ? '+' : ''}${r.trustDelta}`],
    ];
    const pay = r.pay.map(([k, v, m]) => `<tr><td>${k} <small class="muted">(${v})</small></td><td>+${m}</td></tr>`).join('');
    await this.ui.sheet(`<div class="sheet"><h1>Звіт за день ${r.day}</h1>
      <table class="stats">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
      ${r.trustNotes.length ? `<p class="small muted">Довіра: ${r.trustNotes.map(esc).join('; ')}</p>` : ''}
      <h2>Оплата за роботу варти: +${r.payTotal}</h2>
      <table class="stats">${pay}</table>
      <h2>Чому так сталося</h2>
      <ul class="why">${r.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
      ${r.advice ? `<p class="hint">💡 ${esc(r.advice)}</p>` : ''}
      <div class="actions"><button class="btn primary" data-go="1">Далі ▸</button></div></div>`);
    this.ui.hideOverlay();
  }

  // ---------------------------------------------------------------- фінал
  async epilogue() {
    const c = this.campaign;
    this.phase = 'EPILOGUE';
    // ?final=1: п'ять днів уже прогнано без гравця, далі — звичайний фінал із вибором
    if (this.params.has('final') || this.demo) { this.fast = false; this.skipStory = false; this.ui.toasts.innerHTML = ''; }
    await this.runDialogue(STORY.epilogue);
    const g = this.map.grid;
    const rng = makeRng(2032);
    const mixed = c.flags.has('mixed');
    let replanted = 0;
    for (let i = 0; i < g.state.length; i++) {
      if (g.state[i] !== S.BURNT) continue;
      const o = g.orig[i];
      if (g.terrain[i] === T.BREAK) {
        // смуга лишається
      } else if (o === T.PINE || o === T.DECID) {
        g.terrain[i] = mixed ? (rng() < 0.65 ? T.DECID : T.PINE) : T.PINE;
        replanted++;
      } else {
        g.terrain[i] = o;
      }
      g.state[i] = S.UNBURNED;
      g.burnLeft[i] = 0;
    }
    g.version++;
    this.replanted = replanted;
    // 2032: та сама погода, що в найважчий день, і ті самі займання
    const d5 = DAYS[4];
    let forest = 0;
    for (let i = 0; i < g.terrain.length; i++) if (g.terrain[i] === T.PINE || g.terrain[i] === T.DECID) forest++;
    this.forestBefore = forest;
    this.sim = createSim({
      map: this.map,
      weather: d5.weather,
      G: c.G,
      ignitions: d5.ignitions.filter((e) => !e.skipIf || !c.flags.has(e.skipIf)),
      units: [],
      towers: towersForSim(c.buildings),
      warned: c.warned,
      sandbox: true,
      duration: 360,
    });
    this.rng = makeRng(2032);
    this.phase = 'EPILOGUE_SIM';
    this.side.innerHTML = `<h2>Липень 2032</h2><p>Погода як 18 липня 2027: +41 °C, вітер 10 м/с. Громада зустрічає пожежу з тим, що ти збудував: смугами, вежами і новим лісом.</p>
      <p class="muted small">${mixed ? 'На згарищах росте мішаний ліс.' : 'На згарищах знову сосна.'} Відновлено ${(replanted * CELL_HA).toFixed(0)} га лісу.</p>`;
    if (this.fast) {
      while (!this.sim.done) simTick(this.sim, this.rng);
      this.showEnding();
    }
  }

  showEnding() {
    if (this.phase === 'ENDING') return;
    this.phase = 'ENDING';
    const c = this.campaign;
    const g = this.map.grid;
    let forestBurnt = 0;
    for (let i = 0; i < g.state.length; i++) {
      if (g.state[i] !== S.UNBURNED && (g.terrain[i] === T.PINE || g.terrain[i] === T.DECID)) forestBurnt++;
    }
    const epiShare = this.forestBefore ? forestBurnt / this.forestBefore : 0;
    const res = computeEnding(c, epiShare);
    const e = ENDINGS[res.key];
    document.title = `HEATLINE — ${e.title}`;
    this.ui.showOverlay(`<div class="sheet">
      <span class="ending-tag" style="background:${e.color}">Кінцівка: ${esc(e.title)}</span>
      <h1>${esc(e.headline)}</h1>
      <p>${esc(e.text)}</p>
      <table class="stats">
        <tr><td>Згоріло за п'ять днів 2027 року</td><td>${res.totalHa} га</td></tr>
        <tr><td>Постраждали у вогні</td><td>${res.injured}</td></tr>
        <tr><td>Постраждали від спеки</td><td>${res.heat}</td></tr>
        <tr><td>Довіра громади</td><td>${c.trust}/100</td></tr>
        <tr><td>2032: згоріло лісу за ту саму погоду</td><td>${(epiShare * 100).toFixed(0)}%</td></tr>
      </table>
      <h2>А що можна зробити в реальному житті?</h2>
      <ul class="why">
        <li>Ніколи не пали суху траву й листя, не лиши багаття в лісі — навіть «загашене».</li>
        <li>Побачив дим — телефонуй 101 або 112 і назви орієнтир.</li>
        <li>У спеку перевір літніх сусідів: чи є в них вода, вентилятор, прохолодне місце.</li>
        <li>Збери тривожну валізку й домовся з родиною, куди їхати в разі евакуації.</li>
      </ul>
      <div class="actions">
        <button class="btn primary" data-act="again">Грати знову</button>
        <button class="btn" data-act="sandbox">🌍 Пісочниця</button>
        <button class="btn" data-act="hb">📖 Довідник</button>
      </div></div>`);
    this.overlayActions({
      again: () => { this.ui.hideOverlay(); this.newCampaign(); },
      sandbox: () => this.sandbox.open(),
      hb: () => this.showHandbook(true, () => { this.phase = 'X'; this.showEnding(); }),
    });
  }

  // ---------------------------------------------------------------- HUD
  renderHud() {
    const c = this.campaign;
    let html = '<span class="brand">HEATLINE</span>';
    const w = this.phase === 'SANDBOX' && this.sim ? this.sim.weather : this.cfg?.weather;
    if (c && this.cfg) {
      html += `<div class="item"><small>День</small><b>${c.day}/5 · ${this.cfg.date}</b></div>`;
      if (this.sim && this.phase === 'FIRE') html += `<div class="item"><small>Час</small><b>${formatTime(this.sim.minute)}</b></div>`;
    }
    if (w) {
      const ws = this.sim ? this.sim.env.wind : w.wind;
      const wd = this.sim ? this.sim.env.windDir : w.windDir;
      const G = this.phase === 'SANDBOX' ? this.sim.G : c?.G;
      const cls = dangerClass(G ?? 0);
      html += `<div class="item"><small>Температура</small><b>+${Math.round(w.temp)} °C</b></div>
        <div class="item"><small>Вологість</small><b>${Math.round(w.rh)}%</b></div>
        <div class="item"><small>Вітер (${windName(wd)})</small><b><span class="wind-arrow" style="transform:rotate(${wd + 180}deg)">↑</span> ${ws.toFixed(1)} м/с</b></div>
        <div class="item"><small>Пожежна небезпека</small><b><span class="badge" style="background:${cls.color}">${cls.roman}</span></b></div>`;
    }
    if (c) {
      html += `<div class="item"><small>Бюджет</small><b>${c.budget}</b></div>
        <div class="item"><small>Довіра громади</small><b style="color:${c.trust >= 50 ? '#9ccc65' : c.trust >= 30 ? '#ffb74d' : '#ef5350'}">${c.trust}</b></div>`;
    }
    html += '<span class="spacer"></span>';
    if (this.paused && (this.phase === 'FIRE' || this.phase === 'SANDBOX')) html += '<b style="color:#ffb74d">ПАУЗА</b>';
    if (c) html += '<button class="btn" data-act="handbook">📖 Довідник</button>';
    html += '<button class="btn" data-act="menu">☰ Меню</button>';
    this.hud.innerHTML = html;
  }

  // ---------------------------------------------------------------- введення
  cellAt(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * W);
    const y = Math.floor(((e.clientY - r.top) / r.height) * H);
    return inb(x, y) ? [x, y] : null;
  }

  bindInput() {
    const onAct = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      this.action(b.dataset.act, b.dataset);
    };
    this.side.addEventListener('pointerdown', onAct);
    this.hud.addEventListener('pointerdown', onAct);
    this.side.addEventListener('input', (e) => this.sandbox.onInput(e));

    // меню будівлі (з'являється над будівлею при наведенні)
    this.bmenu = document.createElement('div');
    this.bmenu.id = 'bmenu';
    this.bmenu.className = 'hidden';
    $('#canvas-wrap').appendChild(this.bmenu);
    this.bmenu.addEventListener('pointerenter', () => clearTimeout(this.bmenuHide));
    this.bmenu.addEventListener('pointerleave', () => this.scheduleHideBMenu());
    this.bmenu.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('[data-bact]');
      if (!btn || btn.disabled) return;
      const bld = this.campaign?.buildings.find((x) => x.id === Number(btn.dataset.id));
      if (!bld) return;
      if (btn.dataset.bact === 'up') this.upgradeBuilding(bld);
      if (btn.dataset.bact === 'repair') this.repairBuilding(bld);
      if (btn.dataset.bact === 'blast') { this.fireWaterTower(bld); this.showBMenu(bld, true); }
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const cell = this.cellAt(e);
      if (cell) this.mapRight(cell);
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const cell = this.cellAt(e);
      if (cell) this.mapDown(cell);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const cell = this.cellAt(e);
      this.hover = cell;
      if (cell && this.line) {
        this.line.cur = cell;
        this.updateLinePreview();
      }
      this.updateGhost();
      this.updateHoverBuilding(cell);
      this.updateCellInfo(cell);
    });
    window.addEventListener('pointerup', (e) => { if (e.button === 0) this.mapUp(); });
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.ghost = null; this.scheduleHideBMenu(); });

    window.addEventListener('keydown', (e) => {
      if (!this.ui.dlg.classList.contains('hidden')) return;
      if (e.target.tagName === 'INPUT') return;
      const running = this.phase === 'FIRE' || this.phase === 'SANDBOX';
      if (e.key === 'Shift' && this.line) { this.anchorLine(); return; }
      if (e.key === ' ' && running) { e.preventDefault(); this.paused = !this.paused; this.renderHud(); }
      if (running && ['1', '2', '3'].includes(e.key)) { this.speed = [1, 2, 4][Number(e.key) - 1]; this.paused = false; }
      if (e.key === 'Escape') {
        this.selected = null; this.line = null; this.preview = null;
        if (this.phase === 'PREP') this.setTool('none');
      }
    });
  }

  // ---- мінсмуга-ламана: тягнеш ЛКМ, Shift фіксує кут (як стіни в RTS)
  startLine(cell) {
    this.line = { anchors: [cell], cur: cell, moved: false };
    this.updateLinePreview();
  }

  anchorLine() {
    const l = this.line;
    const last = l.anchors[l.anchors.length - 1];
    if (l.cur[0] === last[0] && l.cur[1] === last[1]) return;
    l.anchors.push(l.cur);
    l.moved = true;
  }

  lineCells() {
    const l = this.line;
    const pts = [...l.anchors, l.cur];
    const out = [];
    const seen = new Set();
    for (let k = 0; k < pts.length - 1; k++) {
      for (const c of lineCells4(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1])) {
        const key = c[0] * 1000 + c[1];
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(c);
      }
    }
    if (out.length === 0) out.push(l.anchors[0]);
    return out.slice(0, MAX_LINE);
  }

  updateLinePreview() {
    const l = this.line;
    const s0 = l.anchors[0];
    if (l.cur[0] !== s0[0] || l.cur[1] !== s0[1]) l.moved = true;
    const cells = this.lineCells();
    let cost = '';
    if (this.phase === 'PREP') {
      const g = this.map.grid;
      const n = cells.filter(([x, y]) => { const i = idx(x, y); return TERRAIN[g.terrain[i]].flammable && g.terrain[i] !== T.HOUSE && g.state[i] === S.UNBURNED && !g.uxo[i]; }).length;
      const pay = Math.max(0, n - this.campaign.freeBreak) * COST.break;
      cost = `${n} кл. · ${pay}`;
    } else cost = `${cells.length} кл.`;
    this.preview = { cells, color: this.phase === 'PREP' ? 'rgba(120,80,40,0.75)' : 'rgba(255,200,120,0.55)', anchors: [...l.anchors], label: cost };
  }

  // ---- привид будівлі під курсором з радіусом
  updateGhost() {
    this.ghost = null;
    if (this.phase !== 'PREP' || !this.hover || !this.tool.startsWith('b:')) return;
    const kind = this.tool.slice(2);
    const d = BUILDINGS[kind];
    const [x, y] = this.hover;
    const why = this.placeProblem(kind, x, y);
    this.ghost = { kind, x, y, r: d.radius(d.levels[0]), ok: !why, why };
  }

  buildingAt(cell) {
    if (!cell || !this.campaign) return null;
    return this.campaign.buildings.find((b) => Math.abs(b.x - cell[0]) <= 1 && Math.abs(b.y - cell[1]) <= 1) || null;
  }

  updateHoverBuilding(cell) {
    if (this.line || (this.tool && this.tool.startsWith('b:'))) return;
    const b = this.buildingAt(cell);
    if (b) { clearTimeout(this.bmenuHide); this.showBMenu(b); }
    else this.scheduleHideBMenu();
  }

  scheduleHideBMenu() {
    clearTimeout(this.bmenuHide);
    this.bmenuHide = setTimeout(() => { this.hoverB = null; this.bmenu.classList.add('hidden'); }, 300);
  }

  showBMenu(b, force) {
    if (!b) return;
    if (this.hoverB === b && !force && !this.bmenu.classList.contains('hidden')) return;
    this.hoverB = b;
    const d = BUILDINGS[b.kind];
    const cur = levelOf(b);
    const maxed = b.level > d.up.length;
    const next = maxed ? null : d.levels[b.level];
    let html = `<div class="bm-title">${d.icon} ${d.name} <span class="muted">· рівень ${b.level}/${d.levels.length}</span></div>
      <div class="bm-desc">${esc(d.desc)}</div>
      <ul class="bm-stats">${d.stats(cur).map((t) => `<li>${t}</li>`).join('')}</ul>`;
    if (b.kind === 'solar' && b.damaged) {
      html += `<div class="bm-warn">⚠ Пошкоджено вогнем — дохід не надходить</div>
        <button class="btn" data-bact="repair" data-id="${b.id}">🔧 Ремонт · ${d.repair}</button>`;
    }
    if (b.kind === 'water') {
      html += this.phase === 'FIRE'
        ? `<button class="btn primary" data-bact="blast" data-id="${b.id}" ${b.charge ? '' : 'disabled'}>💧 Залп! ${b.charge ? '(1 заряд)' : '(вже використано сьогодні)'}</button>`
        : `<div class="small muted">Заряд: ${b.charge ? '1 — готовий' : 'використано'}. Залп — під час пожежі.</div>`;
    }
    if (!maxed) {
      const cost = d.up[b.level - 1];
      const after = d.stats(next).map((t, k) => (t !== d.stats(cur)[k] ? `<b>${t}</b>` : t));
      html += `<div class="bm-next">Після прокачки (рівень ${b.level + 1}):<ul class="bm-stats">${after.map((t) => `<li>${t}</li>`).join('')}</ul></div>
        <button class="btn" data-bact="up" data-id="${b.id}" ${this.campaign.budget < cost ? 'disabled' : ''}>⬆ Прокачати · ${cost}</button>`;
    } else html += '<div class="small muted">Максимальний рівень</div>';
    this.bmenu.innerHTML = html;
    this.bmenu.classList.remove('hidden');
    // позиція: над будівлею, у межах карти
    const wrap = this.canvas.getBoundingClientRect();
    const px = ((b.x + 0.5) / W) * wrap.width;
    const py = (b.y / H) * wrap.height;
    const mw = this.bmenu.offsetWidth;
    const mh = this.bmenu.offsetHeight;
    let left = clamp(px - mw / 2, 4, wrap.width - mw - 4);
    let top = py - mh - 14;
    const below = top < 4;
    if (below) top = py + 24; // не влазить зверху — показуємо під будівлею
    this.bmenu.classList.toggle('below', below);
    this.bmenu.style.left = `${left}px`;
    this.bmenu.style.top = `${top}px`;
  }

  setTool(t) {
    this.tool = this.phase === 'PREP' && this.tool === t ? 'none' : t;
    this.updateGhost();
    if (this.phase === 'PREP') this.renderPrep();
    else if (this.phase === 'FIRE') this.renderFireSide();
    else if (this.phase === 'SANDBOX') this.sandbox.renderSide();
  }

  updateCellInfo(cell) {
    if (!cell) { this.cellinfo.textContent = ''; return; }
    const g = this.map.grid;
    const i = idx(cell[0], cell[1]);
    const parts = [`(${cell[0]}, ${cell[1]})`, TERRAIN[g.terrain[i]].name, `висота ${Math.round(g.elev[i])} м`];
    if (g.state[i] === S.BURNING) parts.push('🔥 горить');
    if (g.state[i] === S.BURNT) parts.push('згарище');
    if (g.fuelMod[i] < 1) parts.push('сухостій прибрано');
    if (g.uxo[i]) parts.push('⚠ нерозірвані боєприпаси');
    const s = this.map.settlements.find((st) => st.cells.includes(i));
    if (s) parts.push(s.name);
    this.cellinfo.textContent = parts.join(' · ');
  }

  mapDown([x, y]) {
    if (this.phase === 'PREP') {
      if (this.tool === 'break') this.startLine([x, y]);
      else if (this.tool === 'clear') this.prepApply('clear', [[x, y]]);
      else if (this.tool.startsWith('b:')) { this.placeBuilding(this.tool.slice(2), x, y); this.updateGhost(); }
      return;
    }
    if (this.phase !== 'FIRE' && this.phase !== 'SANDBOX') return;
    // клік по підрозділу завжди вибирає його, навіть з інструментом «Підпалити»
    const u = this.unitNear(x, y);
    if (u) { this.selected = u; this.renderLive(); return; }
    if (this.phase === 'SANDBOX' && this.tool === 'ignite' && !this.selected) {
      addIncident(this.sim, x, y, 'sandbox', 'Підпал');
      return;
    }
    // затиснута ЛКМ з вибраною бригадою — малюємо мінсмугу; короткий клік — зняти вибір
    this.startLine([x, y]);
  }

  mapUp() {
    const l = this.line;
    if (!l) return;
    this.line = null;
    const cells = this.preview ? this.preview.cells : [l.anchors[0]];
    this.preview = null;
    if (this.phase === 'PREP') { this.prepApply('break', cells); return; }
    if (this.phase !== 'FIRE' && this.phase !== 'SANDBOX') return;
    if (!l.moved) { this.selected = null; this.renderLive(); return; }
    const sel = this.selected;
    if (!sel) return this.ui.toast('Щоб копати мінсмугу, спершу клацни на бригаду «Б»', 'warn');
    if (sel.type !== 'crew') return this.ui.toast('Мінсмугу копають лише бригади', 'warn');
    if (!orderDig(this.sim, sel, cells)) this.ui.toast('Тут нічого копати', 'warn');
  }

  mapRight([x, y]) {
    if (this.line) { this.line = null; this.preview = null; return; }
    if (this.phase === 'PREP') { this.setTool('none'); this.ghost = null; return; }
    if ((this.phase === 'FIRE' || this.phase === 'SANDBOX') && this.selected) {
      const ok = orderMove(this.sim, this.selected, x, y);
      if (!ok) this.ui.toast(this.selected.type === 'heli' ? 'Гелікоптер зайнятий' : 'Туди не проїхати', 'warn');
      else this.sim.fx.push({ kind: 'order', x, y });
    }
  }

  // Підрозділ під курсором. Якщо там кілька (стоять купкою) — повторний клік перемикає на наступного.
  unitNear(x, y, type) {
    if (!this.sim) return null;
    const near = [];
    for (const u of this.sim.units) {
      if (type && u.type !== type) continue;
      const ux = u.type === 'heli' ? u.fx : u.x;
      const uy = u.type === 'heli' ? u.fy : u.y;
      const d = Math.hypot(ux - x, uy - y);
      if (d < 2.3) near.push([d, u]);
    }
    if (!near.length) return null;
    near.sort((p, q) => p[0] - q[0] || p[1].id - q[1].id);
    const k = near.findIndex(([, u]) => u === this.selected);
    return near[k >= 0 ? (k + 1) % near.length : 0][1];
  }

  action(act, data) {
    switch (act) {
      case 'menu':
        if (this.phase === 'TITLE') return;
        this.paused = true;
        this.ui.showOverlay(`<div class="sheet"><h1>Пауза</h1><div class="actions">
          <button class="btn primary" data-act="resume">Продовжити</button>
          <button class="btn" data-act="help">Як грати</button>
          <button class="btn" data-act="quit">Вийти в головне меню</button></div></div>`);
        this.overlayActions({
          resume: () => { this.ui.hideOverlay(); this.paused = false; },
          help: () => this.showHelp(() => { this.ui.hideOverlay(); this.paused = false; }),
          quit: () => location.assign(location.pathname),
        });
        break;
      case 'handbook':
        this.paused = true;
        this.showHandbook(false, () => { this.ui.hideOverlay(); this.paused = false; });
        break;
      case 'card': {
        const cd = CARDS[data.id];
        this.ui.showOverlay(`<div class="sheet"><h1>${esc(cd.title)}</h1><p>${esc(cd.text)}</p><div class="actions"><button class="btn primary" data-act="x">Зрозуміло</button></div></div>`);
        this.overlayActions({ x: () => this.ui.hideOverlay() });
        break;
      }
      case 'toPrep': this.enterPrep(); break;
      case 'tool': this.setTool(data.tool); break;
      case 'buy': this.buy(data.what); break;
      case 'buyUnit': this.buyUnit(data.t); break;
      case 'upUnit': this.upUnit(data.k); break;
      case 'blast': {
        const b = this.campaign?.buildings.find((x) => x.id === Number(data.id));
        if (b) this.fireWaterTower(b);
        break;
      }
      case 'startFire': this.enterFire(); break;
      case 'pause': this.paused = !this.paused; this.renderHud(); break;
      case 'speed': this.speed = Number(data.v); this.paused = false; break;
      case 'sel': this.selected = this.sim.units.find((u) => u.id === Number(data.id)) || null; break;
      case 'evac': {
        const s = this.map.settlements.find((st) => st.id === data.id);
        const r = orderEvacuation(this.sim, s);
        if (r.ok) this.ui.toast(`${s.name}: оголошено евакуацію (≈${Math.round(r.time)} хв)`, 'info');
        else if (r.reason === 'blocked') this.ui.toast(`${s.name}: усі дороги перекрито вогнем!`, 'fire');
        break;
      }
      case 'skipDay': this.skipDay(); return;
      case 'endEarly':
        if (this.sim) this.sim.done = true;
        break;
      default:
        this.sandbox.action(act, data);
    }
    this.renderLive();
  }
}
