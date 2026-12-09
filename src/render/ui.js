// DOM-інтерфейс: діалоги, сповіщення, оверлеї.
import { CHARACTERS } from '../story/characters.js';
import { avatarSVG } from './avatars.js';

export const $ = (sel) => document.querySelector(sel);

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class UI {
  constructor() {
    this.dlg = $('#dialogue');
    this.toasts = $('#toasts');
    this.overlay = $('#overlay');
  }

  toast(text, type = 'info', ms = 5500) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 5) this.toasts.firstChild.remove();
    setTimeout(() => el.classList.add('fade'), ms);
    setTimeout(() => el.remove(), ms + 700);
  }

  portrait(who) {
    const c = CHARACTERS[who] || CHARACTERS.narrator;
    if (!c.initials) return '';
    const svg = avatarSVG(who, 72);
    return `<div class="portrait" style="border-color:${c.color}">${svg || esc(c.initials)}</div>`;
  }

  header(who) {
    const c = CHARACTERS[who] || CHARACTERS.narrator;
    if (!c.name) return '';
    return `<div class="dlg-name" style="color:${c.color}">${esc(c.name)}<span class="dlg-role">${esc(c.role)}</span></div>`;
  }

  // Показати репліку; Promise завершується, коли гравець натисне «Далі»
  say(who, text) {
    const token = (this.token = (this.token || 0) + 1);
    return new Promise((resolve) => {
      const narr = who === 'narrator';
      this.dlg.innerHTML = `${this.portrait(who)}<div class="dlg-body">${this.header(who)}
        <div class="dlg-text ${narr ? 'narr' : ''}">${esc(text)}</div>
        <div class="dlg-actions"><button class="btn primary" data-next>Далі ▸</button></div></div>`;
      this.dlg.classList.remove('hidden');
      const btn = this.dlg.querySelector('[data-next]');
      btn.focus();
      let closed = false;
      const done = () => {
        if (closed || this.token !== token) return;
        closed = true;
        document.removeEventListener('keydown', onKey);
        this.dlg.classList.add('hidden');
        resolve();
      };
      const onKey = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          done();
        }
      };
      btn.addEventListener('click', done);
      document.addEventListener('keydown', onKey);
    });
  }

  // Вибір: Promise повертає обраний варіант
  choose(who, text, choices) {
    const token = (this.token = (this.token || 0) + 1);
    return new Promise((resolve) => {
      this.dlg.innerHTML = `${this.portrait(who)}<div class="dlg-body">${this.header(who)}
        <div class="dlg-text">${esc(text)}</div>
        <div class="dlg-actions" style="flex-direction:column">${choices
          .map((c, k) => `<button class="btn choice" data-k="${k}">${k + 1}. ${esc(c.t)}${fxText(c.fx)}</button>`)
          .join('')}</div></div>`;
      this.dlg.classList.remove('hidden');
      let closed = false;
      const done = (k) => {
        if (closed || this.token !== token) return;
        closed = true;
        document.removeEventListener('keydown', onKey);
        this.dlg.classList.add('hidden');
        resolve(choices[k]);
      };
      const onKey = (e) => {
        const k = Number(e.key) - 1;
        if (k >= 0 && k < choices.length) { e.preventDefault(); done(k); }
      };
      this.dlg.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => done(Number(b.dataset.k))));
      document.addEventListener('keydown', onKey);
    });
  }

  showOverlay(html) {
    this.overlay.innerHTML = html;
    this.overlay.classList.remove('hidden');
    this.overlay.scrollTop = 0;
  }

  hideOverlay() {
    this.overlay.classList.add('hidden');
    this.overlay.innerHTML = '';
  }

  // Оверлей, що чекає натискання кнопки з data-go; повертає значення data-go
  async sheet(html) {
    this.showOverlay(html);
    return new Promise((resolve) => {
      const handler = (e) => {
        const b = e.target.closest('[data-go]');
        if (!b) return;
        this.overlay.removeEventListener('click', handler);
        resolve(b.dataset.go);
      };
      this.overlay.addEventListener('click', handler);
    });
  }
}

function fxText(fx) {
  if (!fx) return '';
  const parts = [];
  if (fx.trust) parts.push(`${fx.trust > 0 ? '+' : ''}${fx.trust} довіри`);
  if (fx.budget && fx.budget > 0) parts.push(`+${fx.budget} бюджету`);
  return parts.length ? ` <small>(${parts.join(', ')})</small>` : '';
}
