# HEATLINE — Five Days of Heat

**A story-driven browser strategy game about extreme heat and wildfires, built on a real fire-spread model.**

GENIUS Olympiad 2027 · Coding category · theme *Extreme Heat & Wildfires*

**▶ [Play in the browser](https://olecsi.github.io/heatline/)**. No install needed; works in any modern desktop browser.

![Fire phase: crews and a water tanker fight a forest fire, the helicopter has just dropped water, a crew is drawing a firebreak](docs/img/fire.png)

> 🇺🇦 **Коротко українською.** HEATLINE — сюжетна стратегія про п'ять днів аномальної спеки в громаді Сосновий Яр. Гравець прогнозує пожежну небезпеку за індексом Нестерова, будує вежі огляду й водонапірні башти, прокладає мінсмуги, керує бригадами, автоцистерною й гелікоптером, евакуює людей і захищає літніх людей від теплового удару. Наприкінці потрібно вирішити, який ліс садити на згарищі, і через «5 років» гра перевіряє це рішення на тій самій погоді. Вогонь поширюється за ймовірнісною моделлю клітинного автомата: вітер, вологість палива, рельєф, тип рослинності. У пісочниці можна завантажити реальну погоду свого міста. [Грати онлайн](https://olecsi.github.io/heatline/).

---

## Contents

- [The story](#the-story)
- [How a day works](#how-a-day-works)
  - [1. Morning forecast](#1-morning-forecast)
  - [2. Preparation: buildings, firebreaks, equipment](#2-preparation-buildings-firebreaks-equipment)
  - [3. The fire](#3-the-fire)
  - [4. Evening: report, money, people](#4-evening-report-money-people)
- [Five years later: the ending](#five-years-later-the-ending)
- [Sandbox: my city today](#sandbox-my-city-today)
- [Controls](#controls)
- [The science inside](#the-science-inside)
- [Run it locally](#run-it-locally)
- [Project structure](#project-structure)
- [Use of AI](#use-of-ai)
- [References](#references)

---

## The story

It is July 2027. Sosnovyi Yar, a small Ukrainian community between a pine forest and the steppe, has had six weeks without rain. The forester Nina Petrivna has broken her leg and is in hospital, so **you** take over the community's fire watch for five days. Each day is hotter than the last: **+32 °C → +35 → +37 → +39 → +41 °C**.

Every day brings a new kind of fire, and a new mechanic to learn:

| Day | Weather | What happens | New for the player |
|---|---|---|---|
| 1 | +32 °C, light wind | A farmer burns stubble in his field | crews, firebreaks |
| 2 | +35 °C, south wind | A cigarette by the highway; later, an unattended campfire | watchtowers, evacuation |
| 3 | +37 °C, dry | A sagging power line sparks; the wind turns and strengthens in the afternoon | water tanker, heat stroke |
| 4 | +39 °C, dry lightning | Three strikes at once, one of them in a field of unexploded ordnance | helicopter |
| 5 | +41 °C, 10 m/s gusts | Crown fire in the pine forest, embers jump across roads | everything at once |

Your choices in evening conversations carry over. For example, fine the farmer, or explain the danger to him and he ploughs free firebreaks for you every morning. Ban fires in the forest, and the campfire on day 5 never happens. Open a cooling centre, and fewer elderly people suffer from the heat.

![Evening conversation with a choice: fine the farmer or ask him to help](docs/img/dialogue.png)

## How a day works

Each day follows the real disaster-management cycle: **forecast → prevention → response → consequences**.

### 1. Morning forecast

The day starts with the weather at 13:00, the hour the Nesterov index is defined for. The game shows the calculation step by step: the dew point from the Magnus formula, today's addition `T·(T − Td)` to the accumulated sum, and the resulting **fire-danger class I–V**, which is how Ukrainian forestry services rate fire danger. A risk map highlights where grass and forest will ignite most easily today.

![Morning forecast: Nesterov index calculation and the fire-risk map](docs/img/forecast.png)

### 2. Preparation: buildings, firebreaks, equipment

With a limited budget, you prepare the community for the afternoon:

- **Firebreaks:** drag the mouse to plough a strip of bare soil (1 per cell). Fire cannot cross it unless the wind carries embers. Press `Shift` while drawing to fix a corner and continue the line in another direction.
- **Clearing dead wood:** a 5×5 area where fuel burns half as well.
- **Buildings:** three kinds, each with a cap and three upgrade levels (below).
- **Equipment:** buy more crews and water tankers, and upgrade their training, pumps and the helicopter's bucket.
- **Decisions for people:** an alert system (faster evacuation) and a cooling centre for elderly residents.

When you pick a building, a ghost of it follows the cursor with its **radius drawn on the map**: green where it can be built, red with the reason where it cannot.

![Preparation: placing a water tower, its radius is previewed on the map](docs/img/prep.png)

| Building | What it does | Cost | Cap | Levels |
|---|---|---|---|---|
| 🗼 **Watchtower** | Sees smoke in its radius **immediately** (without it a fire is reported only after ~40 min or once the smoke column is big). Volunteers then reach the fire before the crews, so for the first 30–60 minutes it spreads **40% slower**. | 25 | 3 | radius 12 → 16 → 20 cells, early reaction 30 → 45 → 60 min |
| 💧 **Water tower** | Once per day, a water salvo puts out **every** burning cell in its radius and soaks the ground around it. | 40 | 3 | radius 4 → 6 → 8 cells |
| ☀ **Solar station** | Brings money every morning, but a passing fire damages it, and then it earns nothing until repaired. | 35 | 2 | +12 → +18 → +25 per day |

Hovering over a building opens its card: what it does now, what changes after the next upgrade (in green), and the upgrade button with its price.

![Hovering a watchtower: current stats, stats after the upgrade, upgrade button](docs/img/menu.png)

The balance follows tower-defense and RTS conventions: few buildings, each with a clear role (*see*, *extinguish*, *earn*); a cap so the map cannot simply be covered; every level costs more than the last; and the income building pays for itself only after three days and can burn, so investing in it competes with being safe today. All balance numbers are in [`src/game/buildings.js`](src/game/buildings.js).

### 3. The fire

At 11:00 the watch begins. Fires start at scripted times and places, but how they spread is never scripted: it comes from the simulation, so the same fire behaves differently depending on what you built and where you sent your units.

| Unit | Strength | Limits |
|---|---|---|
| 👷 **Crew** | Puts out fire around itself; the only unit that can **dig firebreaks** during the fire | slow off-road |
| 🚒 **Water tanker** | Fast on roads, puts out a wider area | a 60-unit tank; drives to the river, pond or station to refill by itself |
| 🚁 **Helicopter** | Flies over anything, including the unexploded-ordnance field where ground crews cannot go | after each drop it must fly back for water |

Units with no orders **attack any fire within 6 cells on their own**. You decide where to send them, where to dig, and whom to evacuate. Water jets and helicopter drops are drawn on the map, and the side panel counts how many burning cells each unit has put out.

Each settlement has residents (some of them vulnerable) walking around on the map. Pressing **Evacuate** sends them along the road to the assembly point. The route is computed with A* and is re-checked when the fire cuts a road. When fire comes close, the little figures run with their hands up.

### 4. Evening: report, money, people

At 19:00 the fire watch ends, and whatever still burns smoulders overnight. The evening report shows:

- **what burned:** hectares, houses, injured people, heat-stroke victims;
- **why it happened:** the engine records which factor drove every spread event (wind, slope, dry fuel, crown fire), how many times firebreaks, roads and water stopped the front, and how many minutes each fire went unnoticed;
- **pay for the watch's work:** +0.4 per burning cell extinguished, +8 per fire stopped while still small, +10 if nobody was hurt and no house burned. Together with the morning budget (15 + community trust / 10 + solar income), this is the whole economy, so good firefighting literally pays for better prevention tomorrow.

![Evening report: damage, trust, pay for the work, and an explanation of why the fire behaved as it did](docs/img/report.png)

Then come conversations with the residents, and new **handbook cards** with real safety advice: what the Nesterov index is, how to make a firebreak, what to pack in an emergency bag, how to recognise heat stroke.

## Five years later: the ending

After day 5, you decide what to plant on the burnt land: **pine again** (grows fast, burns like a candle) or **mixed forest** (oak, birch and linden grow slower, but their leaves hold more water and less resin). The game then jumps to **July 2032** and replays the hottest day of 2027 with the same weather and ignitions on the regrown landscape, with your firebreaks and buildings still standing.

One of three endings follows. It depends on people harmed, community trust, burnt area, the forest you chose, and how the 2032 fire went. Doing nothing leads to the worst ending, *"Scorched Land"*.

![The worst ending, with statistics and real-life advice](docs/img/ending.png)

## Sandbox: my city today

Type in any city. The game downloads **real weather** from the free Open-Meteo API: 14 past days and a 7-day forecast. It accumulates the **real Nesterov index** for that place and shows today's danger class. You can then set fires on the map and change wind, direction, humidity and the index with sliders to see how each factor changes the fire. An offline example is built in for use without internet (clearly labelled as not real measurements).

![Sandbox: two fires under the same wind, sliders for weather, live model statistics](docs/img/sandbox.png)

## Controls

| Action | How |
|---|---|
| Select a unit | **left-click** on it (click again on a stack of units to cycle through them) |
| Send a unit / drop water | **right-click** on the map |
| Draw a firebreak | with a crew selected, **hold the left button** and drag; release to start digging |
| Fix a corner of the firebreak | press **Shift** while drawing |
| Clear selection | short **left-click** on empty ground |
| Building card and upgrade | **hover** over a building |
| Pause / speed ×1 ×2 ×4 | **Space** / **1 2 3** |
| Cancel | **Esc** or right-click while building |

## The science inside

| Module | Algorithm | File |
|---|---|---|
| Fire spread | Probabilistic cellular automaton after Alexandridis et al. (2008) | [`src/engine/fire.js`](src/engine/fire.js) |
| Fire danger | Nesterov complex index; dew point by the Magnus formula | [`src/engine/danger.js`](src/engine/danger.js) |
| Routing | A* on an 8-connected grid with a binary heap; burning cells and the ordnance field are impassable; reroutes when fire blocks the path | [`src/engine/pathfinding.js`](src/engine/pathfinding.js), [`src/engine/units.js`](src/engine/units.js) |
| Evacuation | A* route to the assembly point, stalls if fire blocks every road | [`src/engine/evacuation.js`](src/engine/evacuation.js) |
| Heat health | Heat-stroke risk for vulnerable residents from Tmax, cooling centre and alerts | [`src/engine/heat.js`](src/engine/heat.js) |
| Day simulation | Pure, DOM-free orchestrator with a seeded RNG: same seed → same outcome | [`src/engine/sim.js`](src/engine/sim.js) |

**Fire spread.** The map is a 96 × 64 grid of 50 m cells (0.25 ha each). Every minute, each burning cell may ignite each of its 8 neighbours with probability

```
p = spread(fuel) · fuelMod · (1 − m)² · p_w · p_s · (0.75 if diagonal)
p_w = exp(0.045·V) · exp(0.131·V·(cos θ − 1))     wind: V in m/s, θ = angle between wind and the neighbour
p_s = exp(0.078·slope°)                             slope: fire runs uphill faster
```

Here `m` is the fuel moisture, which comes from the Nesterov index and humidity. Above 7 m/s pine burns as a crown fire (×1.6), and above 9 m/s embers jump 3–7 cells downwind. A fire spotted by a watchtower gets an extra ×0.6 for its first minutes.

**Fire danger.** `G = Σ T·(T − Td)` over dry days at 13:00; ≥ 3 mm of rain resets it. Classes: I ≤ 300, II ≤ 1000, III ≤ 4000, IV ≤ 10 000, V > 10 000.

**A tipping point.** While calibrating, we found that between grass spread values 0.12 and 0.16 the model crosses a **percolation threshold**: below it fires die out on their own, above it they keep growing. This is why a small change in humidity makes such a big difference to real wildfires. The full model, parameters and calibration are in [docs/MODEL.md](docs/MODEL.md); design decisions and play-test iterations are in [docs/DEVLOG.md](docs/DEVLOG.md).

## Run it locally

Plain JavaScript modules and Canvas 2D, with no build step and no dependencies.

```bash
git clone https://github.com/olecsi/heatline.git
cd heatline
python -m http.server 8000
# open http://localhost:8000
```

- **Tests:** `http://localhost:8000/tests/`. 30 unit tests cover the fire model, the danger index, A*, units, evacuation and the day simulation.
- **Calibration:** `http://localhost:8000/tests/balance.html`. Every campaign day is simulated with no firefighting, and the page reports the burnt area.
- **Debug parameters** (handy for recording video):
  - `?day=3` starts the campaign at day 3;
  - `?prep=1` skips dialogue and stops at preparation;
  - `?auto=1&t=120` jumps into the fire 120 minutes in;
  - `?fast=1` plays the whole campaign with no input, as a smoke test;
  - `?sandbox=offline` opens the sandbox with the offline weather example.

## Project structure

```
src/
  core/      constants, seeded RNG + noise, grid helpers
  engine/    fire, danger, pathfinding, units, evacuation, heat, sim   ← no DOM, fully testable
  map/       procedural map of the Sosnovyi Yar community
  game/      campaign state machine, day configs, buildings & economy, reports, endings
  story/     dialogue scripts and characters
  render/    Canvas renderer, procedural SVG portraits, DOM UI
  data/      handbook cards, Open-Meteo client
  sandbox/   "My city today" mode
tests/       browser test runner, unit tests, balance calibration
docs/        model description, development log, screenshots
```

All graphics (terrain, fire, smoke, buildings, people, character portraits) are drawn by code, so no third-party art is used.

## Use of AI

The game was built with Claude (Anthropic) as an AI assistant ("vibe coding"). Claude researched the judging criteria and similar projects, proposed the concept, the story and the scientific model, and wrote most of the code. The author chose the direction, approved and changed the decisions, play-tested the game, reported the problems that shaped later versions (see the play-test section in [docs/DEVLOG.md](docs/DEVLOG.md)), and is responsible for the final result. The fire model's parameters were calibrated with `tests/balance.html`, and every engine module has unit tests. The game itself uses no AI at runtime.

## References

- Alexandridis, A., Vakalis, D., Siettos, C. I., Bafas, G. V. (2008). *A cellular automata model for forest fire spread prediction: The case of the wildfire that swept through Spetses Island in 1990.* Applied Mathematics and Computation, 204(1), 191–201.
- Nesterov, V. G. (1949). Complex index of forest fire danger, used for fire-danger classes in Ukraine and other Eastern European countries.
- Weather data: [Open-Meteo](https://open-meteo.com) (free, no API key; CC BY 4.0).
- Safety advice in the handbook follows the public guidance of the State Emergency Service of Ukraine (emergency numbers 101, 102, 103, 104, 112).

The community, characters and events are fictional.
