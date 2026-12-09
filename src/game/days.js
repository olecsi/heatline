// Конфігурація п'яти днів спеки. Координати подій — у клітинках карти (див. src/map/mapgen.js).
// tick — хвилина від 11:00.

export const PRE_G = 6000; // накопичений індекс Нестерова за попередні 6 тижнів без дощу

export const DAYS = [
  {
    n: 1,
    date: '14 липня',
    title: 'Дим над стернею',
    weather: { temp: 32, rh: 35, wind: 3, windDir: 270 },
    ignitions: [
      { tick: 25, x: 15, y: 55, cause: 'stubble', text: 'Дим над полем Степана: хтось палить стерню!' },
    ],
    windSchedule: [],
    units: ['crew', 'crew'],
    newUnits: [],
    cards: ['grass', 'firebreak', 'wind'],
    hint: 'Порада: на етапі підготовки проклади мінсмугу між полем Степана і селом — вогонь по голій землі не піде.',
  },
  {
    n: 2,
    date: '15 липня',
    title: 'Недопалок на трасі',
    weather: { temp: 35, rh: 28, wind: 5, windDir: 180 },
    ignitions: [
      { tick: 35, x: 33, y: 47, cause: 'cigarette', text: 'Загорілося узбіччя траси біля повороту на дачі' },
      { tick: 230, x: 67, y: 12, cause: 'campfire', text: 'Відпочивальники біля річки не загасили багаття' },
    ],
    windSchedule: [],
    units: ['crew', 'crew'],
    newUnits: [],
    cards: ['evacuation', 'report', 'bag'],
    hint: 'Порада: пожежна вежа біля дач і бору помітить дим одразу, а не через 40 хвилин.',
  },
  {
    n: 3,
    date: '16 липня',
    title: 'Іскра з ЛЕП',
    weather: { temp: 37, rh: 22, wind: 6, windDir: 90 },
    ignitions: [
      { tick: 50, x: 44, y: 30, cause: 'powerline', text: 'Провислий дріт ЛЕП дав іскру — горить трава біля лінії' },
    ],
    windSchedule: [
      { tick: 240, wind: 8, windDir: 45, text: 'Вітер змінився на північно-східний і посилився до 8 м/с!' },
    ],
    units: ['crew', 'crew', 'truck'],
    newUnits: ['truck'],
    cards: ['heatstroke', 'numbers', 'powerline'],
    hint: 'Порада: автоцистерна гасить швидше, але їй потрібна вода — тримай її ближче до річки чи ставка.',
  },
  {
    n: 4,
    date: '17 липня',
    title: 'Суха гроза',
    weather: { temp: 39, rh: 18, wind: 5, windDir: 225 },
    ignitions: [
      { tick: 40, x: 30, y: 14, cause: 'lightning', text: 'Блискавка влучила в сосну в бору' },
      { tick: 90, x: 86, y: 13, cause: 'lightning', text: 'Блискавка запалила поле з нерозірваними снарядами' },
      { tick: 150, x: 59, y: 21, cause: 'lightning', text: 'Блискавка влучила в Дубовий гай' },
    ],
    windSchedule: [],
    units: ['crew', 'crew', 'truck', 'heli'],
    newUnits: ['heli'],
    cards: ['uxo', 'crown'],
    hint: 'Порада: на поле з НВП наземні бригади не підуть. Тільки гелікоптер.',
  },
  {
    n: 5,
    date: '18 липня',
    title: 'Сорок один',
    weather: { temp: 41, rh: 14, wind: 10, windDir: 315, gust: 3 },
    ignitions: [
      { tick: 20, x: 11, y: 10, cause: 'unknown', text: 'Займання в північно-західній частині бору' },
      { tick: 140, x: 50, y: 9, cause: 'campfire', text: 'Знову багаття — цього разу біля північної дороги', skipIf: 'forestRules' },
    ],
    windSchedule: [],
    units: ['crew', 'crew', 'truck', 'heli'],
    newUnits: [],
    cards: ['mixed'],
    hint: 'Порада: при вітрі 10 м/с бір горить верхами, і іскри перелітають дороги. Захищай людей, а не дерева.',
  },
];
