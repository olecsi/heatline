# HEATLINE — Five Days of Heat

**A story-driven browser strategy game about extreme heat and wildfires.**
GENIUS Olympiad 2027 · Coding category · theme: *Extreme Heat & Wildfires*.

> 🇺🇦 **Коротко українською.** HEATLINE — сюжетна стратегія про п'ять днів аномальної спеки в громаді Сосновий Яр. Гравець прогнозує пожежну небезпеку за індексом Нестерова, прокладає мінсмуги, гасить пожежі, евакуює людей, захищає літніх людей від теплового удару, а потім вирішує, який ліс садити на згарищі. Вогонь поширюється за ймовірнісною моделлю клітинного автомата (вітер, вологість, рельєф, тип рослинності). У пісочниці можна завантажити реальну погоду свого міста.

---

## What it is

Six weeks without rain. The local forester is in hospital, and the player takes over the fire watch of a small Ukrainian community for five increasingly hot days (+32 °C → +41 °C). Every day follows the full disaster cycle:

1. **Forecast:** read the weather, the Nesterov fire-danger index and a fire-risk map.
2. **Prevention:** spend a limited budget on firebreaks, clearing dead fuel, three kinds of buildings (watchtower, water tower, solar station) with upgrades, new crews and trucks, an alert system and a cooling centre for elderly people.
3. **Response:** fires start (stubble burning, a cigarette, a power line, dry lightning, an unattended campfire). The player commands crews, a water tanker and a helicopter, digs firebreaks and orders evacuations.
4. **Consequences:** the evening report explains *why* the fire behaved as it did. The player talks to residents and makes choices that change the budget, the community's trust and later days. Each evening also unlocks new handbook cards with real safety advice.

After day 5 comes **recovery**: the player chooses what to replant on the burnt land (mixed forest or pine again). The game then replays the same extreme weather five years later and shows whether the community has become more resilient. There are three endings.

A **sandbox mode** loads real weather for any city (via the free Open-Meteo API), computes the real fire-danger index for the last 14 days and the next 7, and lets the player experiment with fire under those conditions.

## Run it

No build step and no dependencies: it is plain JavaScript modules and Canvas 2D.

```bash
# from the project folder
python -m http.server 8000
# open http://localhost:8000
```

Tests: open `http://localhost:8000/tests/`. 30 unit tests cover the fire model, the danger index, pathfinding, units, evacuation and the day simulation.
Model calibration: `http://localhost:8000/tests/balance.html` simulates every campaign day with no firefighting and reports the burnt area.

Controls: left-click a unit to select it, right-click the map to send it (the helicopter drops water there). Hold the left button with a crew selected to draw a firebreak; press `Shift` while drawing to fix a corner. A short click on empty ground clears the selection. Hover a building to see its stats and upgrade it. `Space` pauses, `1/2/3` set the speed, `Esc` cancels.

## How it works

| Module | Algorithm | File |
|---|---|---|
| Fire spread | Probabilistic cellular automaton after Alexandridis et al. (2008): fuel type, fuel moisture, wind vector, slope; crown fire and ember spotting at high wind | `src/engine/fire.js` |
| Fire danger | Nesterov complex index (the index used for forest fire-danger classes in Ukraine); dew point by the Magnus formula | `src/engine/danger.js` |
| Unit routing | A* on an 8-connected grid with a binary heap; burning cells and the unexploded-ordnance field are impassable; reroutes when fire cuts the path | `src/engine/pathfinding.js`, `src/engine/units.js` |
| Evacuation | A* route to the assembly point; progress stalls if fire blocks every road; harm when fire reaches houses with people still inside | `src/engine/evacuation.js` |
| Heat health | Heat-stroke risk for vulnerable residents as a function of max temperature, cooling centre and alerts | `src/engine/heat.js` |
| Day simulation | Pure, DOM-free orchestrator with a seeded RNG: identical seed → identical outcome | `src/engine/sim.js` |
| "Why it happened" | The engine records which factor drove every spread event (wind / slope / dry fuel / crown), what blocked the fire and how long detection took | `src/game/report.js` |

The model and its parameters are explained in [docs/MODEL.md](docs/MODEL.md). Design decisions and iterations are logged in [docs/DEVLOG.md](docs/DEVLOG.md).

```
src/
  core/      constants, seeded RNG + noise, grid helpers
  engine/    fire, danger, pathfinding, units, evacuation, heat, sim  ← no DOM, fully testable
  map/       procedural map of the Sosnovyi Yar community
  game/      campaign state machine, day configs, reports and endings
  story/     dialogue scripts and characters
  render/    Canvas renderer and DOM UI
  data/      handbook cards, Open-Meteo client
  sandbox/   "My city today" mode
tests/       browser test runner, unit tests, balance calibration
```

## Use of AI

The game was built with Claude (Anthropic) as an AI assistant ("vibe coding"). Claude researched the judging criteria and similar projects, proposed the concept, the story and the scientific model, and wrote most of the code. The author chose the direction, approved and changed the decisions, played and tested the game, and is responsible for the final result. The fire model's parameters were calibrated with the `tests/balance.html` page, and every engine module has unit tests. The game itself uses no AI at runtime.

## Data and references

- Alexandridis, A., Vakalis, D., Siettos, C. I., Bafas, G. V. (2008). *A cellular automata model for forest fire spread prediction: The case of the wildfire that swept through Spetses Island in 1990.* Applied Mathematics and Computation, 204(1), 191–201.
- Nesterov, V. G. (1949). Fire danger index (complex index of forest fire danger), used in Ukraine and other Eastern European countries.
- Weather data: [Open-Meteo](https://open-meteo.com) (free, no API key; CC BY 4.0).
- Safety advice in the handbook follows the public guidance of the State Emergency Service of Ukraine (emergency numbers 101, 102, 103, 104, 112).

The community, characters and events are fictional.
