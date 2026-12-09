import { Game } from './game/game.js';

window.addEventListener('error', (e) => {
  document.title = 'ERROR ' + e.message;
});

const game = new Game();
window.game = game; // для налагодження в консолі

const params = new URLSearchParams(location.search);
if (params.has('day') || params.has('fast')) game.newCampaign();
else game.showTitle();
