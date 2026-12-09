// Малювання карти на Canvas 2D. Статичний шар (місцевість) кешується в окремому canvas
// і перемальовується лише коли змінюється місцевість (grid.version).
import { W, H, T, S, TERRAIN } from '../core/constants.js';
import { hash2 } from '../core/rng.js';
import { isVisible } from '../engine/sim.js';
import { windVector, cellMoisture } from '../engine/fire.js';
import { UNIT_TYPES } from '../engine/units.js';
import { BUILDINGS } from '../game/buildings.js';

export const CELL = 10;
const BASE_SCALE = 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    canvas.width = W * CELL;
    canvas.height = H * CELL;
    this.ctx = canvas.getContext('2d');
    this.scale = 1;
    // статичний шар малюємо вдвічі детальніше, щоб на великих екранах не було «мила»
    this.base = document.createElement('canvas');
    this.base.width = W * CELL * BASE_SCALE;
    this.base.height = H * CELL * BASE_SCALE;
    this.baseVersion = -1;
    this.baseGrid = null;
    this.particles = [];
    this.fx = [];
    this.time = 0;
  }

  drawBase(g) {
    const ctx = this.base.getContext('2d');
    ctx.setTransform(BASE_SCALE, 0, 0, BASE_SCALE, 0, 0);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const t = g.terrain[i];
        const [r, gg, b] = TERRAIN[t].color;
        const j = (hash2(x, y, 9) - 0.5) * 18;
        // затінення схилів: світло з північного заходу
        const e = g.elev[i];
        const eNW = x > 0 && y > 0 ? g.elev[i - W - 1] : e;
        const shade = t === T.WATER ? 0 : Math.max(-14, Math.min(14, (eNW - e) * -2.2));
        const k = j + shade;
        ctx.fillStyle = `rgb(${clampC(r + k)},${clampC(gg + k)},${clampC(b + k)})`;
        ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
        const px = x * CELL;
        const py = y * CELL;
        if (t === T.PINE) {
          ctx.fillStyle = 'rgba(18,48,26,0.75)';
          ctx.beginPath();
          ctx.arc(px + 3 + hash2(x, y, 1) * 4, py + 3 + hash2(x, y, 2) * 4, 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (t === T.DECID) {
          ctx.fillStyle = 'rgba(140,180,90,0.55)';
          ctx.beginPath();
          ctx.arc(px + 4 + hash2(x, y, 3) * 3, py + 4 + hash2(x, y, 4) * 3, 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (t === T.FIELD) {
          ctx.fillStyle = 'rgba(150,120,60,0.35)';
          ctx.fillRect(px, py + (x % 2) * 4 + 2, CELL, 1);
        } else if (t === T.WATER) {
          if (hash2(x, y, 5) > 0.7) {
            ctx.fillStyle = 'rgba(180,220,255,0.35)';
            ctx.fillRect(px + 2, py + 4, 5, 1);
          }
        } else if (t === T.HOUSE) {
          ctx.fillStyle = 'rgb(120,150,80)';
          ctx.fillRect(px, py, CELL, CELL);
          ctx.fillStyle = hash2(x, y, 6) > 0.5 ? '#b5523b' : '#8d6e63';
          ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(px + 1, py + 5, CELL - 2, 4);
        } else if (t === T.BREAK) {
          ctx.fillStyle = 'rgba(90,64,40,0.5)';
          for (let s = 0; s < CELL; s += 3) ctx.fillRect(px, py + s, CELL, 1);
        } else if (t === T.STATION) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(px + 4, py + 2, 2, 6);
          ctx.fillRect(px + 2, py + 4, 6, 2);
        }
      }
    }
    this.baseVersion = g.version;
    this.baseGrid = g;
  }

  drawPeople(ctx, map, sim, dt) {
    if (this.peopleMap !== map) {
      let seed = 7;
      const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      this.people = initPeople(map, rng);
      this.peopleMap = map;
    }
    const g = map.grid;
    for (const p of this.people) {
      const s = map.settlements[p.k];
      const res = s.residents || 1;
      const left = sim ? s.remaining ?? res : res;
      if (p.order >= left / res) continue; // ці вже евакуювалися
      const panic = sim && s.minFireDist != null && s.minFireDist < 6;
      const sp = p.speed * (panic ? 2.6 : 1);
      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const d = Math.hypot(dx, dy);
      let moving = false;
      if (d > 0.5) {
        const st = Math.min(d, sp * dt);
        p.x += (dx / d) * st;
        p.y += (dy / d) * st;
        moving = true;
        p.phase += dt * sp * 1.4;
      } else if ((p.wait -= dt) <= 0) {
        // нова ціль: випадкова клітинка поруч із домівками, але не у вогні
        for (let a = 0; a < 4; a++) {
          const c = p.walk[(Math.random() * p.walk.length) | 0];
          if (g.state[c] === S.BURNING) continue;
          p.tx = (c % W) * CELL + 2 + Math.random() * 6;
          p.ty = ((c / W) | 0) * CELL + 2 + Math.random() * 6;
          break;
        }
        p.wait = panic ? 0 : 1 + Math.random() * 4;
      }
      drawPerson(ctx, p, moving, panic, this.time);
    }
  }

  // Роздільна здатність canvas = реальний розмір на екрані × devicePixelRatio,
  // а малюємо в «логічних» координатах 960×640 через setTransform.
  fitToScreen() {
    const cssW = this.canvas.clientWidth || W * CELL;
    const dpr = window.devicePixelRatio || 1;
    const s = Math.max(1, Math.min(4, (cssW * dpr) / (W * CELL)));
    const pw = Math.round(W * CELL * s);
    const ph = Math.round(H * CELL * s);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.scale = pw / (W * CELL);
  }

  // view: { map, sim, phase, overlay, towers, units, selected, preview, hover, campaign }
  draw(view, dt) {
    const { map } = view;
    const g = map.grid;
    this.time += dt;
    if (this.baseVersion !== g.version || this.baseGrid !== g) this.drawBase(g);
    this.fitToScreen();
    const ctx = this.ctx;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base, 0, 0, W * CELL, H * CELL);

    // поле з боєприпасами
    const u = map.uxo;
    ctx.save();
    ctx.beginPath();
    ctx.rect(u.x0 * CELL, u.y0 * CELL, (u.x1 - u.x0 + 1) * CELL, (u.y1 - u.y0 + 1) * CELL);
    ctx.clip();
    ctx.strokeStyle = 'rgba(200,40,40,0.35)';
    ctx.lineWidth = 1.5;
    for (let k = -H * CELL; k < W * CELL; k += 12) {
      ctx.beginPath();
      ctx.moveTo(k, 0);
      ctx.lineTo(k + H * CELL, H * CELL);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(220,40,40,0.8)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(u.x0 * CELL, u.y0 * CELL, (u.x1 - u.x0 + 1) * CELL, (u.y1 - u.y0 + 1) * CELL);
    ctx.setLineDash([]);

    // ЛЕП
    ctx.strokeStyle = 'rgba(40,40,40,0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    map.powerLine.forEach(([x, y], k) => (k ? ctx.lineTo : ctx.moveTo).call(ctx, x * CELL + 5, y * CELL + 5));
    ctx.stroke();
    for (let k = 0; k < map.powerLine.length - 1; k++) {
      const [x0, y0] = map.powerLine[k];
      const [x1, y1] = map.powerLine[k + 1];
      const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 5);
      for (let s = 0; s <= n; s++) {
        ctx.fillStyle = '#333';
        ctx.fillRect((x0 + ((x1 - x0) * s) / n) * CELL + 3, (y0 + ((y1 - y0) * s) / n) * CELL + 3, 4, 4);
      }
    }

    // карта ризику (прогноз)
    if (view.overlay === 'risk' && view.riskMoisture != null) {
      for (let i = 0; i < g.terrain.length; i++) {
        const info = TERRAIN[g.terrain[i]];
        if (!info.flammable || g.state[i] !== S.UNBURNED) continue;
        const m = cellMoisture(g, i, view.riskMoisture);
        const r = Math.min(1, (info.spread * g.fuelMod[i] * (1 - m) * (1 - m)) / 0.14);
        if (r < 0.15) continue;
        ctx.fillStyle = `rgba(${200 + 55 * r | 0},${200 - 170 * r | 0},0,${0.15 + 0.4 * r})`;
        ctx.fillRect((i % W) * CELL, ((i / W) | 0) * CELL, CELL, CELL);
      }
    }

    // згарища і вогонь
    const sim = view.sim;
    const burningVisible = [];
    for (let i = 0; i < g.state.length; i++) {
      const st = g.state[i];
      if (st === S.UNBURNED) continue;
      if (sim && !isVisible(sim, g.fireId[i])) continue;
      const x = (i % W) * CELL;
      const y = ((i / W) | 0) * CELL;
      if (st === S.BURNT) {
        ctx.fillStyle = g.terrain[i] === T.HOUSE ? 'rgba(25,20,20,0.9)' : 'rgba(35,30,28,0.78)';
        ctx.fillRect(x, y, CELL, CELL);
      } else {
        burningVisible.push(i);
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const i of burningVisible) {
      const x = (i % W) * CELL;
      const y = ((i / W) | 0) * CELL;
      ctx.fillStyle = 'rgba(255,90,0,0.18)';
      ctx.fillRect(x - 5, y - 5, CELL + 10, CELL + 10);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const i of burningVisible) {
      const x = (i % W) * CELL;
      const y = ((i / W) | 0) * CELL;
      const f = (Math.sin(this.time * 14 + i * 1.7) + 1) / 2;
      ctx.fillStyle = `rgb(255,${(90 + f * 120) | 0},${(10 + f * 40) | 0})`;
      ctx.fillRect(x, y, CELL, CELL);
      ctx.fillStyle = `rgba(255,240,180,${0.3 + 0.4 * f})`;
      ctx.fillRect(x + 3, y + 3, 4, 4);
    }

    // дим, що летить за вітром
    const wind = sim ? sim.env.wind : view.wind ?? 0;
    const [wx, wy] = windVector(sim ? sim.env.windDir : view.windDir ?? 0);
    const spawn = Math.min(burningVisible.length, 25);
    for (let k = 0; k < spawn; k++) {
      if (this.particles.length > 500) break;
      const i = burningVisible[(Math.random() * burningVisible.length) | 0];
      this.particles.push({
        x: (i % W) * CELL + 5,
        y: ((i / W) | 0) * CELL + 5,
        vx: wx * (8 + wind * 4) + (Math.random() - 0.5) * 10,
        vy: wy * (8 + wind * 4) + (Math.random() - 0.5) * 10 - 4,
        life: 1,
        r: 3 + Math.random() * 3,
      });
    }
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt * 0.35;
      p.r += dt * 6;
      ctx.fillStyle = `rgba(70,70,75,${Math.max(0, p.life) * 0.35})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    // будівлі громади
    const prepLike = view.phase === 'PREP' || view.phase === 'FORECAST';
    for (const b of view.buildings || []) {
      const lv = BUILDINGS[b.kind].levels[b.level - 1];
      const r = BUILDINGS[b.kind].radius(lv);
      const cx = b.x * CELL + 5;
      const cy = b.y * CELL + 5;
      const hovered = view.hoverB === b;
      if (b.kind !== 'solar' && (prepLike || hovered || (b.kind === 'tower' && view.phase === 'FIRE') || (b.kind === 'water' && b.charge && view.phase === 'FIRE'))) {
        const col = b.kind === 'tower' ? '255,235,59' : '79,195,247';
        ctx.fillStyle = `rgba(${col},${hovered ? 0.12 : 0.05})`;
        ctx.strokeStyle = `rgba(${col},${hovered ? 0.9 : prepLike ? 0.5 : 0.25})`;
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = hovered ? 2 : 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r * CELL, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
      }
      drawBuilding(ctx, b.kind, cx, cy, b, this.time);
      // рівень
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(cx + 5, cy + 4, 10, 10);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(b.level), cx + 10, cy + 12);
    }

    // привид будівлі під курсором
    if (view.ghost) {
      const gh = view.ghost;
      const cx = gh.x * CELL + 5;
      const cy = gh.y * CELL + 5;
      const col = gh.ok ? '102,187,106' : '239,83,80';
      ctx.fillStyle = `rgba(${col},0.13)`;
      ctx.strokeStyle = `rgba(${col},0.9)`;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, gh.r) * CELL, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.7;
      drawBuilding(ctx, gh.kind, cx, cy, { charge: 1 }, this.time);
      ctx.globalAlpha = 1;
      if (gh.why) {
        ctx.font = 'bold 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.strokeText(gh.why, cx, cy - 16);
        ctx.fillStyle = '#ff8a80';
        ctx.fillText(gh.why, cx, cy - 16);
        ctx.lineWidth = 1;
      }
    }

    // мешканці
    this.drawPeople(ctx, map, sim, dt);

    // підписи місцевості
    ctx.font = 'italic 600 12px system-ui, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    for (const l of map.labels) {
      ctx.strokeText(l.text, l.x * CELL, l.y * CELL);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillText(l.text, l.x * CELL, l.y * CELL);
    }
    ctx.lineWidth = 1;

    // поселення: назва, люди, евакуація
    ctx.font = 'bold 11px system-ui, sans-serif';
    for (const s of map.settlements) {
      const [cx, cy] = s.center;
      let minY = cy;
      for (const i of s.cells) minY = Math.min(minY, (i / W) | 0);
      const lx = cx * CELL + 5;
      const ly = minY * CELL - 6;
      const label = s.name;
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(20,20,25,0.75)';
      ctx.fillRect(lx - w / 2, ly - 11, w, 15);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, lx, ly);
      if (s.evacuating || s.evacDone || s.routeBlocked) {
        const frac = s.residents > 0 ? 1 - s.remaining / s.residents : 1;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(lx - w / 2, ly + 5, w, 4);
        ctx.fillStyle = s.routeBlocked ? '#ff5252' : '#4fc3f7';
        ctx.fillRect(lx - w / 2, ly + 5, w * frac, 4);
      }
    }

    // пункт збору
    const sp = map.safe;
    ctx.fillStyle = '#4fc3f7';
    ctx.beginPath();
    ctx.arc(sp.x * CELL + 5, sp.y * CELL + 5, 6, 0, Math.PI * 2);
    ctx.fill();

    // попередній перегляд інструментів
    if (view.preview && view.preview.cells.length) {
      const pv = view.preview;
      ctx.fillStyle = pv.color;
      for (const [x, y] of pv.cells) ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      for (const [x, y] of pv.anchors || []) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x * CELL + 5, y * CELL + 5, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (pv.label) {
        const [lx, ly] = pv.cells[pv.cells.length - 1];
        ctx.font = 'bold 12px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.strokeText(pv.label, lx * CELL + 14, ly * CELL);
        ctx.fillStyle = '#fff';
        ctx.fillText(pv.label, lx * CELL + 14, ly * CELL);
        ctx.lineWidth = 1;
        ctx.textAlign = 'center';
      }
    }

    // ефекти води та наказів
    if (sim && sim.fx.length) {
      for (const f of sim.fx) this.fx.push({ ...f, life: f.kind === 'spray' ? 0.35 : f.kind === 'order' ? 0.6 : 1.2 });
      sim.fx.length = 0;
    }
    for (const f of this.fx) {
      f.life -= dt;
      if (f.kind === 'spray') {
        ctx.strokeStyle = f.color;
        ctx.globalAlpha = Math.max(0, f.life / 0.35);
        ctx.lineWidth = 2;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(f.x0 * CELL + 5, f.y0 * CELL + 5);
        const mx = (f.x0 + f.x1) / 2 * CELL + 5;
        const my = (f.y0 + f.y1) / 2 * CELL - 4;
        ctx.quadraticCurveTo(mx, my, f.x1 * CELL + 5, f.y1 * CELL + 5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        ctx.globalAlpha = 1;
      } else if (f.kind === 'splash') {
        const k = 1 - f.life / 1.2;
        ctx.fillStyle = `rgba(79,195,247,${0.45 * (1 - k)})`;
        ctx.strokeStyle = `rgba(200,240,255,${1 - k})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(f.x * CELL + 5, f.y * CELL + 5, (f.r + 0.5) * CELL * (0.6 + 0.4 * k), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 1;
      } else if (f.kind === 'order') {
        const k = 1 - f.life / 0.6;
        ctx.strokeStyle = `rgba(129,199,132,${1 - k})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(f.x * CELL + 5, f.y * CELL + 5, 4 + 8 * k, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }
    this.fx = this.fx.filter((f) => f.life > 0);

    // підрозділи
    for (const un of view.units || []) {
      const def = UNIT_TYPES[un.type];
      const ux = (un.type === 'heli' ? un.fx : un.x) * CELL + 5;
      const uy = (un.type === 'heli' ? un.fy : un.y) * CELL + 5;
      if (un.path && un.path.length && view.selected === un) {
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(ux, uy);
        for (const [px, py] of un.path) ctx.lineTo(px * CELL + 5, py * CELL + 5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (un.digQueue && un.digQueue.length) {
        ctx.fillStyle = 'rgba(140,100,60,0.55)';
        for (const [dx, dy] of un.digQueue) ctx.fillRect(dx * CELL + 2, dy * CELL + 2, CELL - 4, CELL - 4);
      }
      if (un.type === 'heli' && un.mode === 'fly' && un.target) {
        ctx.strokeStyle = '#4fc3f7';
        ctx.beginPath();
        ctx.arc(un.target[0] * CELL + 5, un.target[1] * CELL + 5, 22, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (view.selected === un) {
        const pulse = 12 + Math.sin(this.time * 6) * 1.5;
        ctx.fillStyle = 'rgba(255,235,59,0.25)';
        ctx.beginPath();
        ctx.arc(ux, uy, pulse + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffeb3b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(ux, uy, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        // радіус гасіння
        const er = un.type === 'heli' ? un.stat.dropR : un.stat.extR;
        ctx.strokeStyle = 'rgba(129,212,250,0.6)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(ux, uy, (er + 0.5) * CELL, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.arc(ux + 1, uy + 2, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = def.color;
      ctx.beginPath();
      ctx.arc(ux, uy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText(def.letter, ux, uy + 3.5);
      if (un.type === 'truck') {
        ctx.fillStyle = '#000';
        ctx.fillRect(ux - 8, uy + 10, 16, 3);
        ctx.fillStyle = '#4fc3f7';
        ctx.fillRect(ux - 8, uy + 10, 16 * (un.tank / un.stat.tank), 3);
      }
      if (un.type === 'heli' && (un.mode === 'reload' || un.mode === 'return')) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(ux - 8, uy + 10, 16, 3);
        if (un.mode === 'reload') {
          ctx.fillStyle = '#4fc3f7';
          ctx.fillRect(ux - 8, uy + 10, 16 * (1 - un.timer / un.stat.reload), 3);
        }
      }
    }

    // клітинка під курсором
    if (view.hover) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.strokeRect(view.hover[0] * CELL + 0.5, view.hover[1] * CELL + 0.5, CELL - 1, CELL - 1);
    }

    // нічне затемнення в кінці дня
    if (sim && sim.tick > sim.duration - 60) {
      const a = ((sim.tick - (sim.duration - 60)) / 60) * 0.35;
      ctx.fillStyle = `rgba(20,20,60,${a})`;
      ctx.fillRect(0, 0, W * CELL, H * CELL);
    }
  }
}

function drawPerson(ctx, p, moving, panic, time) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(PERSON_SCALE, PERSON_SCALE);
  const x = 0;
  const y = 0;
  const sw = moving ? Math.sin(p.phase) * 1.6 : 0;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x, y + 4.2, 2.4, 0.9, 0, 0, Math.PI * 2);
  ctx.fill();
  // ноги
  ctx.strokeStyle = '#37474f';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(x - 0.6, y + 1); ctx.lineTo(x - 0.6 + sw * 0.6, y + 4);
  ctx.moveTo(x + 0.6, y + 1); ctx.lineTo(x + 0.6 - sw * 0.6, y + 4);
  ctx.stroke();
  // тулуб і руки
  ctx.fillStyle = p.shirt;
  ctx.fillRect(x - 1.5, y - 2.2, 3, 3.6);
  ctx.strokeStyle = p.skin;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  if (panic) {
    // руки вгору
    ctx.moveTo(x - 1.5, y - 1.8); ctx.lineTo(x - 2.6, y - 4 + Math.sin(time * 20) * 0.5);
    ctx.moveTo(x + 1.5, y - 1.8); ctx.lineTo(x + 2.6, y - 4 - Math.sin(time * 20) * 0.5);
  } else {
    ctx.moveTo(x - 1.5, y - 1.8); ctx.lineTo(x - 2.1 - sw * 0.4, y + 0.6);
    ctx.moveTo(x + 1.5, y - 1.8); ctx.lineTo(x + 2.1 + sw * 0.4, y + 0.6);
  }
  ctx.stroke();
  ctx.lineWidth = 1;
  // голова
  ctx.fillStyle = p.skin;
  ctx.beginPath();
  ctx.arc(x, y - 3.6, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.hair;
  ctx.beginPath();
  ctx.arc(x, y - 4, 1.5, Math.PI, 0);
  ctx.fill();
  if (panic) {
    ctx.fillStyle = '#ff5252';
    ctx.font = 'bold 6px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', x, y - 6.5);
  }
  ctx.restore();
}

// Іконки будівель (процедурно, без картинок)
function drawBuilding(ctx, kind, cx, cy, b, time) {
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(cx + 1, cy + 8, 9, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  if (kind === 'tower') {
    ctx.strokeStyle = '#4e342e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 8); ctx.lineTo(cx - 2, cy - 8);
    ctx.moveTo(cx + 6, cy + 8); ctx.lineTo(cx + 2, cy - 8);
    ctx.moveTo(cx - 5, cy + 3); ctx.lineTo(cx + 5, cy + 3);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = '#6d4c41';
    ctx.fillRect(cx - 6, cy - 13, 12, 6);
    ctx.fillStyle = '#ffeb3b';
    ctx.fillRect(cx - 4, cy - 12, 8, 3);
    ctx.fillStyle = '#3e2723';
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy - 13); ctx.lineTo(cx, cy - 18); ctx.lineTo(cx + 8, cy - 13);
    ctx.fill();
  } else if (kind === 'water') {
    ctx.strokeStyle = '#90a4ae';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy + 8); ctx.lineTo(cx - 4, cy - 2);
    ctx.moveTo(cx + 5, cy + 8); ctx.lineTo(cx + 4, cy - 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = b.charge ? '#29b6f6' : '#546e7a';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 7, 8, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e1f5fe';
    ctx.stroke();
    if (b.charge) {
      ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.3 * Math.sin(time * 4)})`;
      ctx.fillRect(cx - 3, cy - 9, 2, 4);
    }
  } else if (kind === 'solar') {
    ctx.fillStyle = '#263238';
    ctx.fillRect(cx - 9, cy - 6, 18, 12);
    ctx.fillStyle = b.damaged ? '#5d4037' : '#1e88e5';
    for (let r = 0; r < 2; r++) for (let q = 0; q < 3; q++) ctx.fillRect(cx - 8 + q * 6, cy - 5 + r * 6, 5, 5);
    if (b.damaged) {
      ctx.strokeStyle = '#ff7043';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy - 5); ctx.lineTo(cx + 8, cy + 5);
      ctx.stroke();
      ctx.lineWidth = 1;
    } else {
      ctx.fillStyle = '#ffd54f';
      ctx.beginPath();
      ctx.arc(cx + 8, cy - 8, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

const SHIRTS = ['#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa', '#fb8c00', '#00acc1', '#f06292', '#eceff1'];
const SKINS = ['#f1c7a5', '#e0ac8a', '#d79b74', '#f3cfb3'];
const HAIRS = ['#3e2723', '#5d4037', '#212121', '#a1887f', '#ffcc80'];
const PERSON_SCALE = 1.7;
const WALKABLE = new Set([T.GRASS, T.ROAD, T.FIELD, T.BREAK, T.STATION]);

function initPeople(map, rng) {
  const g = map.grid;
  const people = [];
  map.settlements.forEach((s, k) => {
    const walk = [];
    const seen = new Set();
    for (const i of s.cells) {
      const hx = i % W;
      const hy = (i / W) | 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = hx + dx;
        const y = hy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const j = y * W + x;
        if (seen.has(j) || !WALKABLE.has(g.terrain[j])) continue;
        seen.add(j);
        walk.push(j);
      }
    }
    const n = Math.max(3, Math.min(14, Math.round(s.residents / 13)));
    const old = s.id === 'elderly' || /літніх/.test(s.name);
    for (let m = 0; m < n && walk.length; m++) {
      const c = walk[(rng() * walk.length) | 0];
      const x = (c % W) * CELL + 2 + rng() * 6;
      const y = ((c / W) | 0) * CELL + 2 + rng() * 6;
      people.push({
        k, walk, x, y, tx: x, ty: y,
        shirt: SHIRTS[(rng() * SHIRTS.length) | 0],
        skin: SKINS[(rng() * SKINS.length) | 0],
        hair: old ? '#e0e0e0' : HAIRS[(rng() * HAIRS.length) | 0],
        speed: (old ? 4 : 7) + rng() * 4,
        wait: rng() * 3,
        phase: rng() * 6,
        order: m / n,
      });
    }
  });
  return people;
}

function clampC(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
