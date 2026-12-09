// Контролер гри: машина станів кампанії, введення, панелі.
// TITLE → DAY_INTRO → FORECAST → PREP → FIRE → EVENING → … → EPILOGUE → ENDING; окремо SANDBOX.
import { W, H, T, S, TERRAIN, CELL_HA, clamp, windName, formatTime } from '../core/constants.js';
import { idx, inb, lineCells4 } from '../core/grid.js';
import { makeRng } from '../core/rng.js';
import { generateMap } from '../map/mapgen.js';
import { createSim, simTick, finishDay, pendingIgnitions, addIncident, updateEnv } from '../engine/sim.js';
import { dewPoint, nesterovDaily, dangerClass, fuelMoisture } from '../engine/danger.js';
import { countState } from '../engine/fire.js';
import { createUnit, orderMove, orderDig, UNIT_TYPES } from '../engine/units.js';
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

const COST = { break: 1, clear: 6, tower: 25, warn: 10, cooling: 20, crew: 15 };
const TOWER_R = 16;

const MODE_TEXT = {
  idle: 'чекає наказу',
  move: 'рухається',
  dig: 'копає мінсмугу',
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
    this.fast = this.params.has('fast');
    this.skipStory = this.fast || this.params.has('auto') || this.params.has('prep');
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
    if (this.sim.done) {
      if (this.phase === 'FIRE') this.endDay();
      else if (this.phase === 'EPILOGUE_SIM') this.showEnding();
    }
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
      towers: this.campaign ? this.campaign.towers : this.sim?.towers || [],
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
        <li><b>Підготовка.</b> Витрать бюджет: мінсмуги (тягни мишею), прибирання сухостою, пожежні вежі, оповіщення, пункт охолодження.</li>
        <li><b>Пожежа.</b> Клацни на підрозділ, потім на карту — він поїде туди й гаситиме все поруч. Бригада вміє копати мінсмугу (інструмент «Копати», тягни лінію). Гелікоптер скидає воду, куди клацнеш. Евакуацію оголошуй кнопкою на панелі.</li>
        <li><b>Вечір.</b> Звіт, розмови з мешканцями, нові картки довідника.</li>
      </ol>
      <h2>Клавіші</h2>
      <p><b>Пробіл</b> — пауза · <b>1/2/3</b> — швидкість ×1/×2/×4 · <b>D</b> — копати · <b>Esc</b> — скасувати вибір.</p>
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
      budget: 80,
      trust: 60,
      flags: new Set(),
      warned: false,
      cooling: false,
      towers: [],
      G: PRE_G,
      history: [],
      cards: new Set(['nesterov']),
      freeBreak: 0,
      extraToday: false,
    };
    const startDay = clamp(Number(this.params.get('day')) || 1, 1, 5);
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
      const inc = 25 + Math.round(c.trust / 10);
      c.budget += inc;
      this.ui.toast(`Ранковий бюджет від громади: +${inc}`, 'good');
    }
    c.freeBreak = c.flags.has('stepanHelps') ? 20 : 0;
    c.extraToday = false;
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
    if (this.skipStory) this.enterPrep();
  }

  enterPrep() {
    this.phase = 'PREP';
    this.overlay = null;
    this.tool = 'break';
    this.renderPrep();
    if (this.fast || this.params.has('auto')) this.enterFire();
  }

  unitListForDay() {
    const c = this.campaign;
    const types = [...this.cfg.units];
    if (c.flags.has('extraCrew')) types.push('crew');
    if (c.extraToday) types.push('crew');
    return types;
  }

  renderPrep() {
    const c = this.campaign;
    const tb = (id, label, cost, desc) =>
      `<button class="btn ${this.tool === id ? 'active' : ''}" data-act="tool" data-tool="${id}">${label} <small>· ${cost}</small><br><small>${desc}</small></button>`;
    const types = this.unitListForDay();
    const unitsText = types.map((t) => UNIT_TYPES[t].name).join(', ');
    this.side.innerHTML = `<h2>Підготовка</h2>
      <div class="card"><div class="kv"><span>Бюджет</span><b>${c.budget}</b>${c.freeBreak > 0 ? `<span>Трактор Степана</span><b>${c.freeBreak} кл. безкоштовно</b>` : ''}</div></div>
      <h3>Інструменти на карті</h3>
      <div class="tools">
        ${tb('break', '⛏ Мінсмуга', `${COST.break} за клітинку`, 'Тягни мишею лінію. Вогонь по голій землі не йде.')}
        ${tb('clear', '🪓 Прибрати сухостій', COST.clear, 'Зона 5×5: ліс і трава горять удвічі гірше.')}
        ${tb('tower', '🗼 Пожежна вежа', COST.tower, `Дим у радіусі ${TOWER_R} кл. помічають одразу.`)}
      </div>
      <h3>Рішення для громади</h3>
      <div class="tools">
        ${c.warned ? '<div class="card small">✔ Система оповіщення працює</div>' : `<button class="btn" data-act="buy" data-what="warn">📢 Система оповіщення · ${COST.warn}<br><small>Швидша евакуація, люди знають про спеку.</small></button>`}
        ${c.cooling ? '<div class="card small">✔ Пункт охолодження відкрито</div>' : `<button class="btn" data-act="buy" data-what="cooling">❄ Пункт охолодження · ${COST.cooling}<br><small>Захищає літніх людей від теплового удару.</small></button>`}
        ${c.extraToday ? '<div class="card small">✔ Додаткова бригада на сьогодні</div>' : `<button class="btn" data-act="buy" data-what="crew">👷 Найняти бригаду на день · ${COST.crew}</button>`}
      </div>
      <p class="small muted" style="margin-top:10px">Сьогодні у строю: ${unitsText}.</p>
      <p class="hint">${esc(this.cfg.hint)}</p>
      <div class="tools" style="margin-top:12px"><button class="btn primary" data-act="startFire">Почати день · 11:00 ▸</button></div>`;
  }

  buy(what) {
    const c = this.campaign;
    const cost = COST[what];
    if (c.budget < cost) return this.ui.toast('Не вистачає бюджету', 'warn');
    c.budget -= cost;
    if (what === 'warn') c.warned = true;
    if (what === 'cooling') c.cooling = true;
    if (what === 'crew') c.extraToday = true;
    this.renderPrep();
    this.renderHud();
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
    } else if (kind === 'tower') {
      if (c.budget < COST.tower) return this.ui.toast('Не вистачає бюджету', 'warn');
      const [x, y] = cells[0];
      if (g.terrain[idx(x, y)] === T.WATER || g.uxo[idx(x, y)]) return this.ui.toast('Тут вежу не поставити', 'warn');
      c.budget -= COST.tower;
      c.towers.push({ x, y, r: TOWER_R });
    }
    this.renderPrep();
    this.renderHud();
  }

  enterFire() {
    const c = this.campaign;
    const cfg = this.cfg;
    const st = this.map.station;
    const types = this.unitListForDay();
    let crewN = 0;
    const units = types.map((t, k) => {
      const name = t === 'crew' ? (++crewN <= 2 ? `Бригада ${crewN}` : 'Добровольці') : UNIT_TYPES[t].name;
      return createUnit(t, st.x + (k % 2), st.y, name);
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
      towers: c.towers,
      warned: c.warned,
    });
    this.rng = makeRng(1000 + c.day);
    this.phase = 'FIRE';
    this.paused = false;
    this.speed = 1;
    this.tool = 'select';
    this.selected = null;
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
    const tb = (id, label) => `<button class="btn ${this.tool === id ? 'active' : ''}" data-act="tool" data-tool="${id}">${label}</button>`;
    this.side.innerHTML = `<h2>Пожежна варта</h2>
      <div class="row" id="speedrow"></div>
      <h3>Інструмент</h3>
      <div class="tools">
        ${tb('select', '🖱 Вибір і рух <small>(клацни підрозділ, потім ціль)</small>')}
        ${tb('dig', '⛏ Копати мінсмугу <small>(бригада, тягни лінію)</small>')}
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
      if (u.type === 'truck') extra = ` · вода ${Math.round((u.tank / def.tank) * 100)}%`;
      if (u.type === 'crew' && u.digQueue.length) extra = ` · ще ${u.digQueue.length} кл.`;
      return `<div class="card unit ${this.selected === u ? 'sel' : ''}" data-act="sel" data-id="${u.id}"><span class="dot" style="background:${def.color}"></span><div><b>${esc(u.name)}</b><br><small class="muted">${MODE_TEXT[u.mode] || u.mode}${extra}</small></div></div>`;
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
    live.innerHTML = `<h3>Підрозділи</h3>${units}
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
    finishDay(sim);
    const burnt = countState(this.map.grid, S.BURNT) - this.burntBefore;
    const heat = heatVictims(this.map.settlements, this.cfg.weather.temp, { cooling: c.cooling, warned: c.warned });
    const report = analyzeDay(sim, {
      day: c.day,
      burntCells: burnt,
      heat: heat.total,
      cooling: c.cooling,
      warned: c.warned,
      towers: c.towers.length,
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
    await this.ui.sheet(`<div class="sheet"><h1>Звіт за день ${r.day}</h1>
      <table class="stats">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
      ${r.trustNotes.length ? `<p class="small muted">Довіра: ${r.trustNotes.map(esc).join('; ')}</p>` : ''}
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
      towers: c.towers,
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

    this.canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.selected = null; });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const cell = this.cellAt(e);
      if (cell) this.mapDown(cell);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const cell = this.cellAt(e);
      this.hover = cell;
      if (cell && this.drag) {
        this.preview = { cells: lineCells4(this.drag[0], this.drag[1], cell[0], cell[1]).slice(0, 60), color: this.phase === 'PREP' ? 'rgba(120,80,40,0.75)' : 'rgba(255,200,120,0.5)' };
      }
      this.updateCellInfo(cell);
    });
    window.addEventListener('pointerup', () => this.mapUp());
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; });

    window.addEventListener('keydown', (e) => {
      if (!this.ui.dlg.classList.contains('hidden')) return;
      if (e.target.tagName === 'INPUT') return;
      const running = this.phase === 'FIRE' || this.phase === 'SANDBOX';
      if (e.key === ' ' && running) { e.preventDefault(); this.paused = !this.paused; this.renderHud(); }
      if (running && ['1', '2', '3'].includes(e.key)) { this.speed = [1, 2, 4][Number(e.key) - 1]; this.paused = false; }
      if (e.key === 'Escape') { this.selected = null; this.drag = null; this.preview = null; if (running) this.setTool('select'); }
      if ((e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') && running) this.setTool('dig');
    });
  }

  setTool(t) {
    this.tool = t;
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
      if (this.tool === 'break') { this.drag = [x, y]; this.preview = { cells: [[x, y]], color: 'rgba(120,80,40,0.75)' }; }
      else this.prepApply(this.tool, [[x, y]]);
      return;
    }
    if (this.phase === 'SANDBOX' && this.tool === 'ignite') {
      addIncident(this.sim, x, y, 'sandbox', 'Підпал');
      return;
    }
    if (this.phase !== 'FIRE' && this.phase !== 'SANDBOX') return;
    if (this.tool === 'dig') {
      if (!this.selected || this.selected.type !== 'crew') {
        const u = this.unitNear(x, y, 'crew');
        if (u) { this.selected = u; return; }
        this.ui.toast('Спершу обери бригаду (клацни на «Б»)', 'warn');
        return;
      }
      this.drag = [x, y];
      return;
    }
    const u = this.unitNear(x, y);
    if (u) { this.selected = u; this.renderLive(); return; }
    if (this.selected) {
      const ok = orderMove(this.sim, this.selected, x, y);
      if (!ok) this.ui.toast(this.selected.type === 'heli' ? 'Гелікоптер зайнятий' : 'Туди не проїхати', 'warn');
    }
  }

  mapUp() {
    if (!this.drag) return;
    const cells = this.preview ? this.preview.cells : [this.drag];
    this.drag = null;
    this.preview = null;
    if (this.phase === 'PREP') this.prepApply('break', cells);
    else if ((this.phase === 'FIRE' || this.phase === 'SANDBOX') && this.selected) {
      if (!orderDig(this.sim, this.selected, cells.slice(0, 40))) this.ui.toast('Тут нічого копати', 'warn');
    }
  }

  unitNear(x, y, type) {
    if (!this.sim) return null;
    let best = null;
    let bd = 2.3;
    for (const u of this.sim.units) {
      if (type && u.type !== type) continue;
      const ux = u.type === 'heli' ? u.fx : u.x;
      const uy = u.type === 'heli' ? u.fy : u.y;
      const d = Math.hypot(ux - x, uy - y);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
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
      case 'endEarly':
        if (this.sim) this.sim.done = true;
        break;
      default:
        this.sandbox.action(act, data);
    }
    this.renderLive();
  }
}
