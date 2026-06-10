import { MapData, validateMap, TILE_SIZE } from './MapFormat';

/**
 * Imports a real-world neighborhood from OpenStreetMap and rasterizes it onto
 * the game's tile grid: highways -> roads, building footprints -> B/b,
 * water -> ~, parks/grass -> P. Streets get stair-stepped onto the Manhattan
 * grid, so the result is a stylized board-game version of the real layout.
 *
 * Uses two free public APIs (internet required at import time only):
 *  - Nominatim for geocoding the place name
 *  - Overpass for the actual map data
 */

export interface OsmImportResult {
  map: MapData;
  json: string;          // pretty map file for saving
}

interface OverpassElement {
  type: 'way' | 'relation' | 'node';
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{ type: string; role: string; geometry?: Array<{ lat: number; lon: number }> }>;
}

const HIGHWAYS = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)$/;

/** Public Overpass instances, tried in order; the whole list is retried once
 *  (the main instance often recovers from a transient 504 within seconds). */
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

async function fetchOverpass(ql: string, onStatus: (m: string) => void): Promise<{ elements: OverpassElement[] }> {
  let lastError = 'unknown';
  for (let round = 0; round < 2; round++) {
    for (const url of OVERPASS_MIRRORS) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 40000);
        const res = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(ql),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          onStatus('Map server busy — trying another…');
          continue;
        }
        return (await res.json()) as { elements: OverpassElement[] };
      } catch (e) {
        lastError = e instanceof Error && e.name === 'AbortError' ? 'timed out' : 'unreachable';
        onStatus('Map server busy — trying another…');
      }
    }
    if (round === 0) {
      onStatus('All map servers busy — retrying…');
      await new Promise(r => setTimeout(r, 4000));
    }
  }
  throw new Error(`OpenStreetMap data servers are overloaded right now (${lastError}). Try again in a minute.`);
}

export async function importFromOsm(
  query: string,
  gridSize: number,
  onStatus: (msg: string) => void
): Promise<OsmImportResult> {
  // ---- 1. geocode ----
  onStatus('Finding the place…');
  const geoRes = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
    { headers: { Accept: 'application/json' } }
  );
  if (!geoRes.ok) throw new Error(`Geocoding failed (HTTP ${geoRes.status}). Try again in a moment.`);
  const places = (await geoRes.json()) as Array<{ lat: string; lon: string; display_name: string }>;
  if (!places.length) throw new Error(`Couldn't find "${query}" — try a more specific name (add the city or country).`);
  const lat0 = Number(places[0].lat);
  const lon0 = Number(places[0].lon);
  const shortName = places[0].display_name.split(',')[0].slice(0, 32);

  // ---- 2. fetch map data ----
  const halfMeters = (gridSize * TILE_SIZE) / 2;
  const dLat = halfMeters / 111320;
  const dLon = halfMeters / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const bbox = `${lat0 - dLat},${lon0 - dLon},${lat0 + dLat},${lon0 + dLon}`;

  onStatus('Downloading streets & buildings…');
  const ql = `[out:json][timeout:30];
(
  way["highway"](${bbox});
  way["building"](${bbox});
  way["natural"="water"](${bbox});
  way["waterway"="riverbank"](${bbox});
  way["leisure"~"^(park|garden|pitch)$"](${bbox});
  way["landuse"~"^(grass|forest|recreation_ground|meadow)$"](${bbox});
  relation["natural"="water"](${bbox});
);
out geom;`;
  const data = await fetchOverpass(ql, onStatus);

  // ---- 3. rasterize ----
  onStatus('Building the city grid…');
  const W = gridSize, H = gridSize;
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  const toTile = (lat: number, lon: number): { c: number; r: number; x: number; z: number } => {
    const x = (lon - lon0) * 111320 * cosLat;
    const z = (lat0 - lat) * 111320; // north = up = smaller row
    return { c: Math.floor(x / TILE_SIZE + W / 2), r: Math.floor(z / TILE_SIZE + H / 2), x, z };
  };
  const inGrid = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H;

  // layers, later merged by priority: road > building > water > park
  const road = new Uint8Array(W * H);
  const bTall = new Uint8Array(W * H);
  const bLow = new Uint8Array(W * H);
  const water = new Uint8Array(W * H);
  const park = new Uint8Array(W * H);
  const idx = (c: number, r: number) => r * W + c;

  const fillPolygon = (pts: Array<{ lat: number; lon: number }>, layer: Uint8Array): void => {
    if (pts.length < 3) return;
    const tilePts = pts.map(p => toTile(p.lat, p.lon));
    let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
    for (const p of tilePts) {
      minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c);
      minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r);
    }
    minC = Math.max(0, minC); maxC = Math.min(W - 1, maxC);
    minR = Math.max(0, minR); maxR = Math.min(H - 1, maxR);
    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        // tile-center point-in-polygon (ray cast in tile space)
        const px = c + 0.5, pz = r + 0.5;
        let inside = false;
        for (let i = 0, j = tilePts.length - 1; i < tilePts.length; j = i++) {
          const a = tilePts[i], b = tilePts[j];
          const ax = a.x / TILE_SIZE + W / 2, az = a.z / TILE_SIZE + H / 2;
          const bx = b.x / TILE_SIZE + W / 2, bz = b.z / TILE_SIZE + H / 2;
          if ((az > pz) !== (bz > pz) && px < ((bx - ax) * (pz - az)) / (bz - az) + ax) inside = !inside;
        }
        if (inside) layer[idx(c, r)] = 1;
      }
    }
    // ensure tiny footprints still register
    const ctr = tilePts.reduce((s, p) => ({ c: s.c + p.c / tilePts.length, r: s.r + p.r / tilePts.length }), { c: 0, r: 0 });
    const cc = Math.floor(ctr.c), cr = Math.floor(ctr.r);
    if (inGrid(cc, cr)) layer[idx(cc, cr)] = 1;
  };

  let highwayCount = 0;
  for (const el of data.elements) {
    const tags = el.tags ?? {};
    if (el.type === 'way' && el.geometry) {
      if (tags.highway && HIGHWAYS.test(tags.highway)) {
        highwayCount++;
        // sample the polyline densely and mark road tiles
        for (let i = 0; i < el.geometry.length - 1; i++) {
          const a = toTile(el.geometry[i].lat, el.geometry[i].lon);
          const b = toTile(el.geometry[i + 1].lat, el.geometry[i + 1].lon);
          const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (TILE_SIZE * 0.35)));
          for (let s = 0; s <= steps; s++) {
            const x = a.x + ((b.x - a.x) * s) / steps;
            const z = a.z + ((b.z - a.z) * s) / steps;
            const c = Math.floor(x / TILE_SIZE + W / 2);
            const r = Math.floor(z / TILE_SIZE + H / 2);
            if (inGrid(c, r)) road[idx(c, r)] = 1;
          }
        }
      } else if (tags.building) {
        const levels = Number(tags['building:levels']) || 0;
        const height = Number((tags.height ?? '').replace(/[^\d.]/g, '')) || 0;
        const tall = levels >= 5 || height >= 16 || /^(tower|office|apartments|hotel)$/.test(tags.building);
        fillPolygon(el.geometry, tall ? bTall : bLow);
      } else if (tags.natural === 'water' || tags.waterway === 'riverbank') {
        fillPolygon(el.geometry, water);
      } else if (tags.leisure || tags.landuse) {
        fillPolygon(el.geometry, park);
      }
    } else if (el.type === 'relation' && tags.natural === 'water' && el.members) {
      for (const m of el.members) {
        if (m.role === 'outer' && m.geometry) fillPolygon(m.geometry, water);
      }
    }
  }
  if (!highwayCount) {
    throw new Error(`No streets found around "${shortName}" — try a denser urban area.`);
  }

  // ---- 4. compose grid by priority ----
  const grid: string[][] = [];
  for (let r = 0; r < H; r++) {
    const row: string[] = [];
    for (let c = 0; c < W; c++) {
      const i = idx(c, r);
      row.push(
        road[i] ? '-' :
        bTall[i] ? 'B' :
        bLow[i] ? 'b' :
        water[i] ? '~' :
        park[i] ? 'P' : '.'
      );
    }
    grid.push(row);
  }

  // keep only the largest connected road component (clipped fragments break traffic)
  keepLargestRoadComponent(grid, W, H);

  // orient road chars + spawn marker near center
  finalizeRoadChars(grid, W, H);
  placeSpawn(grid, W, H);

  const json = JSON.stringify(
    { version: 1, name: shortName, attribution: '© OpenStreetMap contributors', grid: grid.map(r => r.join('')) },
    null, 2
  );
  const result = validateMap(JSON.parse(json));
  if (!result.ok || !result.map) {
    throw new Error('Imported area produced an unplayable map: ' + (result.errors[0]?.message ?? 'unknown'));
  }
  onStatus('');
  return { map: result.map, json };
}

function keepLargestRoadComponent(grid: string[][], W: number, H: number): void {
  const isRoad = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H && grid[r][c] === '-';
  const seen = new Set<number>();
  let best: number[] = [];
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const start = r * W + c;
      if (!isRoad(c, r) || seen.has(start)) continue;
      const comp: number[] = [];
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        const k = stack.pop()!;
        comp.push(k);
        const kc = k % W, kr = Math.floor(k / W);
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nc = kc + dc, nr = kr + dr, nk = nr * W + nc;
          if (isRoad(nc, nr) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
        }
      }
      if (comp.length > best.length) best = comp;
    }
  }
  const keep = new Set(best);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (grid[r][c] === '-' && !keep.has(r * W + c)) grid[r][c] = '.';
    }
  }
}

function finalizeRoadChars(grid: string[][], W: number, H: number): void {
  const isRoad = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H && grid[r][c] === '-';
  const out: Array<[number, number, string]> = [];
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (!isRoad(c, r)) continue;
      const n = isRoad(c, r - 1), s = isRoad(c, r + 1), e = isRoad(c + 1, r), w = isRoad(c - 1, r);
      const deg = (+n) + (+s) + (+e) + (+w);
      if (deg >= 3 || (deg === 2 && ((n || s) && (e || w)))) out.push([c, r, '+']);
      else if (n || s) out.push([c, r, '|']);
      else out.push([c, r, '-']);
    }
  }
  for (const [c, r, ch] of out) grid[r][c] = ch;
}

function placeSpawn(grid: string[][], W: number, H: number): void {
  const isRoadCh = (ch: string) => ch === '-' || ch === '|' || ch === '+';
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (!isRoadCh(grid[r][c])) continue;
      const d = Math.hypot(c - W / 2, r - H / 2);
      if (d < bestD) { bestD = d; best = [c, r]; }
    }
  }
  if (best) grid[best[1]][best[0]] = 'S';
}
