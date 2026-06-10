# FABLE CITY — Drive. Destroy. Dominate.

A GTA-style 3D open-city driving & mayhem game that runs entirely in the browser.
Everything is procedural — geometry, textures, and audio are generated in code; no assets are downloaded.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
```

Production build: `npm run build` → `dist/`, preview with `npm run preview`.

> **Note:** `three` is pinned to **0.184.0** because `postprocessing@6.39.1` requires `three < 0.185`. Don't bump it casually.

## Controls

| Key | Action |
|---|---|
| W / A / S / D | drive |
| Space | handbrake (drift) |
| Shift | nitro |
| F / Left mouse | machine gun |
| G / Right mouse | homing missile |
| C | cycle camera (chase / far / hood / top / cinematic) |
| R | respawn when wrecked |
| M | mute |
| Esc | pause |

## Features

- 3 built-in districts + **custom map loading** (`.json` grid files) with an in-app format guide and live validator
- **Import from OpenStreetMap**: type a real place name in the menu and play a stylized version of its actual street network (uses the free Nominatim + Overpass APIs; needs internet at import time; grid-aligned, so diagonal streets get stair-stepped)
- AI traffic that follows lanes, queues, and obeys working traffic lights
- Pedestrians that walk sidewalks, flee gunfire, and get (non-gorily) knocked over
- Machine gun with tracers + heat, homing missiles with lock-on, chain explosions, combo score
- Knock-downable lamps, signs and hydrants (hydrants spray water)
- 4 time-of-day presets: **Golden Hour**, Noon, Dusk (wet roads), **Night** (headlights, glowing windows, street lamps)
- ACES filmic tone mapping, bloom, N8AO ambient occlusion, SMAA, sky-derived reflections, texel-snapped soft shadows
- Procedural WebAudio: engine, gunfire, explosions, skids — no audio files
- Quality tiers (High / Medium / Low) persisted in localStorage

## Custom maps

A map is a JSON file with a character grid (one char = one 24 m tile):

```json
{
  "version": 1,
  "name": "My Town",
  "preset": "goldenHour",
  "grid": [
    "+----+--+",
    "|BBPP|bb|",
    "|BB..|bb|",
    "+----+--+",
    "|TT~~|S.|",
    "+----+--+"
  ]
}
```

| Tile | Meaning |
|---|---|
| `-` `\|` `+` | roads (E–W, N–S, intersection) |
| `B` / `b` | tall / low building |
| `P` | park with trees |
| `T` | plaza |
| `.` | grass lot |
| `~` | water (impassable) |
| `S` | player spawn (optional, must be on a road) |

Rules: rectangular grid (4×4 – 64×64), at least one road, all roads connected.
The **Map format guide** in the main menu has a live validator — paste your JSON to check it.

Tip: the OpenStreetMap importer's **Save .json** button gives you a real-world map file you can hand-edit with these same rules.

## Tech

Vite 8 + TypeScript, three.js 0.184, pmndrs `postprocessing` + `n8ao`. Custom arcade car physics (no physics engine). Plain DOM/CSS UI.
