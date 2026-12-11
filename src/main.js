import { Game } from './game/game.js';
import { fallbackDays } from './data/weather.js';

window.addEventListener('error', (e) => {
  document.title = 'ERROR ' + e.message;
});

const game = new Game();
window.game = game; // для налагодження в консолі

// Параметри для розробки й запису відео:
//   ?day=3          — почати кампанію з 3-го дня
//   ?prep=1         — пропустити діалоги і зупинитися на підготовці
//   ?prep=1&forecast=1 — те саме, але почати з прогнозу
//   ?auto=1&t=120   — одразу до пожежі й перемотати 120 хвилин
//   ?fast=1         — прогнати всю кампанію без гравця (автоперевірка)
//   ?day=4&demo=1    — режим показу: без діалогів, 500 бюджету, кнопка «До результатів»
//   ?final=1         — одразу до фінального вибору (дні прогнано без гравця)
//   ?sandbox=offline — пісочниця з офлайн-прикладом погоди
const params = new URLSearchParams(location.search);
if (params.get('sandbox') === 'offline') {
  game.sandbox.place = { name: 'Офлайн-приклад (не реальні виміри)' };
  game.sandbox.days = fallbackDays();
  game.sandbox.start(game.sandbox.days[game.sandbox.days.length - 7]);
} else if (params.has('day') || params.has('fast') || params.has('final') || params.has('demo') || params.has('prep') || params.has('auto')) {
  game.newCampaign();
} else {
  game.showTitle();
}
