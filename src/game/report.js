// Вечірній звіт «чому так сталося» і підрахунок кінцівки.
import { CELL_HA } from '../core/constants.js';

const ha = (cells) => Math.round(cells * CELL_HA * 10) / 10;

export function analyzeDay(sim, { day, burntCells, heat, cooling, warned, towers }) {
  const st = sim.stats;
  const spreadTotal = st.spreadBy.wind + st.spreadBy.slope + st.spreadBy.fuel + st.spreadBy.crown;
  const pct = (v) => (spreadTotal ? Math.round((v / spreadTotal) * 100) : 0);
  const settlements = {};
  let injured = 0;
  let housesLost = 0;
  const needlessEvac = [];
  for (const s of sim.map.settlements) {
    injured += s.injured;
    housesLost += s.housesLost;
    const evacuated = s.evacDone || s.evacuating;
    settlements[s.id] = { injured: s.injured, housesLost: s.housesLost, evacuated, minFireDist: s.minFireDist };
    if (evacuated && s.minFireDist > 15) needlessEvac.push(s.name);
  }
  const fires = sim.incidents.filter((i) => !i.silent);

  const why = [];
  if (spreadTotal > 0) {
    why.push(`Вітер підсилив ${pct(st.spreadBy.wind)}% переходів вогню з клітинки на клітинку; схили — ${pct(st.spreadBy.slope)}%; суха рослинність без додаткових факторів — ${pct(st.spreadBy.fuel)}%.`);
    if (st.spreadBy.crown > 0) why.push(`Верхова пожежа: ${st.spreadBy.crown} разів вогонь перейшов по кронах сосен.`);
  } else {
    why.push('Вогонь не встиг поширитися.');
  }
  if (st.spot > 0) why.push(`Іскри перелетіли через перешкоди ${st.spot} разів і створили нові осередки.`);
  const b = st.blocked;
  if (b.break + b.road + b.water > 0) why.push(`Перешкоди зупиняли фронт вогню: мінсмуги — ${b.break}, дороги — ${b.road}, вода — ${b.water} разів.`);
  if (st.extinguished > 0) why.push(`Підрозділи загасили ${ha(st.extinguished)} га вогню.`);
  if (st.dug > 0) why.push(`Бригади викопали ${st.dug} клітинок мінсмуги під час пожежі.`);
  for (const f of fires) {
    const delay = f.detectedAt - f.tick;
    why.push(`«${f.text}» — виявлено через ${delay} хв (${f.reason || 'одразу'}).`);
  }
  if (heat > 0) why.push(`Від спеки постраждали ${heat} людей${cooling ? '' : ' — пункту охолодження не було'}.`);

  let advice = '';
  const slowDetect = fires.some((f) => f.detectedAt - f.tick >= 25);
  if (slowDetect && towers === 0) advice = 'Пожежу помітили запізно. Пожежна вежа виявляє дим одразу — а перші хвилини вирішують усе.';
  else if (housesLost > 0 && b.break === 0) advice = 'Вогонь дійшов до будинків. Мінсмуга навколо поселення, проорана зранку, зупинила б низову пожежу.';
  else if (injured > 0) advice = 'Евакуацію краще оголошувати, коли вогонь ще далеко: людям потрібен час, а дорогу може перекрити.';
  else if (heat > 0 && !cooling) advice = 'Спека б\'є по найвразливіших. Пункт охолодження й оповіщення рятують літніх людей.';
  else if (pct(st.spreadBy.wind) > 50) advice = 'Найшвидше вогонь іде за вітром. Ставай підрозділами на флангах і перед фронтом заздалегідь, а не за ним.';
  else if (!warned) advice = 'Система оповіщення пришвидшує евакуацію та зменшує шкоду від спеки.';

  return {
    day,
    burntHa: ha(burntCells),
    overnightHa: ha(st.overnight || 0),
    injured: Math.round(injured),
    housesLost,
    heat,
    fires: fires.length,
    settlements,
    needlessEvac,
    why,
    advice,
  };
}

export const ENDINGS = {
  A: {
    title: 'Стійка громада',
    color: '#66bb6a',
    headline: 'Сосновий Яр став прикладом для всієї області',
    text: 'Смуги, вежі, оповіщення і новий ліс зробили свою справу. Коли спека повернулася, громада зустріла її підготовленою: люди знали, що робити, а вогонь щоразу впирався в перешкоди. До вас їдуть вчитися сусідні громади.',
  },
  B: {
    title: 'Вистояли дорогою ціною',
    color: '#ffb74d',
    headline: 'Громада вистояла, але шрами лишилися',
    text: 'Не все вдалося: десь забракло часу, десь — грошей або довіри. Та громада зробила висновки. Наступного літа частину помилок уже не повторять, а дещо доведеться вивчати знову.',
  },
  C: {
    title: 'Згарище',
    color: '#ef5350',
    headline: 'Вогонь виявився сильнішим',
    text: 'Пожежі забрали забагато: ліс, будинки, здоров\'я людей і віру в те, що можна щось змінити. Це гірка кінцівка — але й урок: профілактика коштує дешевше за гасіння, а люди важливіші за дерева. Спробуй ще раз.',
  },
};

export function computeEnding(c, epiShare) {
  const totalHa = Math.round(c.history.reduce((a, r) => a + r.burntHa, 0));
  const injured = c.history.reduce((a, r) => a + r.injured, 0);
  const heat = c.history.reduce((a, r) => a + r.heat, 0);
  const harm = injured + heat;
  let pts = 0;
  pts += harm <= 2 ? 2 : harm <= 8 ? 1 : 0;
  pts += c.trust >= 60 ? 2 : c.trust >= 40 ? 1 : 0;
  pts += totalHa < 250 ? 2 : totalHa < 500 ? 1 : 0;
  pts += c.flags.has('mixed') ? 1 : 0;
  pts += epiShare < 0.2 ? 1 : 0;
  const key = pts >= 6 ? 'A' : pts >= 4 ? 'B' : 'C';
  return { key, pts, totalHa, injured, heat };
}
