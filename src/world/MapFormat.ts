import type { PresetName } from '../core/Settings';

export const TILE_SIZE = 24;

export type TileChar = '-' | '|' | '+' | 'B' | 'b' | 'P' | 'T' | '.' | '~' | 'S';

export const TILE_DOCS: ReadonlyArray<{ char: TileChar; name: string; desc: string }> = [
  { char: '-', name: 'Road (E–W)', desc: 'East–west street. Traffic and lane markings appear here.' },
  { char: '|', name: 'Road (N–S)', desc: 'North–south street.' },
  { char: '+', name: 'Intersection', desc: 'Road junction. Gets traffic lights when 3+ roads meet.' },
  { char: 'B', name: 'Tall building', desc: 'Downtown tower block (solid).' },
  { char: 'b', name: 'Low building', desc: 'Shops / low-rise (solid).' },
  { char: 'P', name: 'Park', desc: 'Grass with trees.' },
  { char: 'T', name: 'Plaza', desc: 'Paved open square.' },
  { char: '.', name: 'Lot', desc: 'Empty grass lot.' },
  { char: '~', name: 'Water', desc: 'Impassable water.' },
  { char: 'S', name: 'Spawn', desc: 'Player start (must sit on the road network). Optional.' }
];

const VALID_CHARS = new Set(TILE_DOCS.map(t => t.char));
const ROAD_CHARS = new Set<TileChar>(['-', '|', '+', 'S']);

export interface MapData {
  name: string;
  preset?: PresetName;
  grid: string[];        // normalized rows
  cols: number;
  rows: number;
  spawn: { c: number; r: number };
  roadCells: Array<{ c: number; r: number }>;
}

export interface MapError {
  row: number;  // 1-based for humans; 0 = file-level
  col: number;
  code: string;
  message: string;
}

export function isRoadChar(ch: string): boolean {
  return ROAD_CHARS.has(ch as TileChar);
}

export const EXAMPLE_MAP_JSON = `{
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
}`;

/** Validate raw parsed JSON. Returns precise row/col errors. */
export function validateMap(json: unknown): { ok: boolean; errors: MapError[]; map?: MapData } {
  const errors: MapError[] = [];
  const fail = (code: string, message: string, row = 0, col = 0) =>
    errors.push({ row, col, code, message });

  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    fail('not-object', 'Map file must be a JSON object like { "name": ..., "grid": [...] }.');
    return { ok: false, errors };
  }
  const o = json as Record<string, unknown>;

  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 40) : 'Custom Map';

  let preset: PresetName | undefined;
  if (o.preset !== undefined) {
    if (['goldenHour', 'noon', 'dusk', 'night'].includes(o.preset as string)) {
      preset = o.preset as PresetName;
    } else {
      fail('bad-preset', `Unknown "preset" value "${String(o.preset)}" — use goldenHour | noon | dusk | night.`);
    }
  }

  if (!Array.isArray(o.grid) || o.grid.length === 0) {
    fail('no-grid', 'Missing "grid": must be a non-empty array of equal-length strings.');
    return { ok: false, errors };
  }
  const grid = o.grid as unknown[];
  if (grid.some(r => typeof r !== 'string')) {
    fail('grid-type', 'Every entry in "grid" must be a string.');
    return { ok: false, errors };
  }
  const rows = grid as string[];
  const cols = rows[0].length;

  if (rows.length < 4 || rows.length > 64 || cols < 4 || cols > 64) {
    fail('size', `Grid is ${cols}×${rows.length}; allowed range is 4×4 to 64×64.`);
  }
  rows.forEach((row, ri) => {
    if (row.length !== cols) {
      fail('ragged', `Row ${ri + 1} has length ${row.length}, expected ${cols} (all rows must match row 1).`, ri + 1);
    }
    for (let ci = 0; ci < row.length; ci++) {
      if (!VALID_CHARS.has(row[ci] as TileChar)) {
        fail('bad-char', `Unknown tile "${row[ci]}" at row ${ri + 1}, column ${ci + 1}. Valid tiles: ${[...VALID_CHARS].join(' ')}`, ri + 1, ci + 1);
      }
    }
  });
  if (errors.length) return { ok: false, errors };

  // Road network analysis
  const roadCells: Array<{ c: number; r: number }> = [];
  let spawn: { c: number; r: number } | null = null;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = rows[r][c];
      if (isRoadChar(ch)) roadCells.push({ c, r });
      if (ch === 'S' && !spawn) spawn = { c, r };
    }
  }
  if (roadCells.length === 0) {
    fail('no-road', 'Map has no road tiles ( - | + ). The player needs streets to drive on.');
    return { ok: false, errors };
  }

  // Connectivity: flood fill from the first road cell.
  const key = (c: number, r: number) => c + r * 1000;
  const roadSet = new Set(roadCells.map(p => key(p.c, p.r)));
  const seen = new Set<number>();
  const stack = [roadCells[0]];
  seen.add(key(roadCells[0].c, roadCells[0].r));
  while (stack.length) {
    const p = stack.pop()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const k = key(p.c + dc, p.r + dr);
      if (roadSet.has(k) && !seen.has(k)) {
        seen.add(k);
        stack.push({ c: p.c + dc, r: p.r + dr });
      }
    }
  }
  if (seen.size !== roadSet.size) {
    const orphan = roadCells.find(p => !seen.has(key(p.c, p.r)))!;
    fail('disconnected',
      `Road network is split: ${roadSet.size - seen.size} road tile(s) (e.g. row ${orphan.r + 1}, col ${orphan.c + 1}) ` +
      `aren't connected to the rest. Traffic can't reach them.`, orphan.r + 1, orphan.c + 1);
    return { ok: false, errors };
  }

  if (!spawn) spawn = roadCells[0];

  return {
    ok: true,
    errors,
    map: { name, preset, grid: rows, cols, rows: rows.length, spawn, roadCells }
  };
}

export function parseMapFile(text: string): { ok: boolean; errors: MapError[]; map?: MapData } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      errors: [{ row: 0, col: 0, code: 'json', message: `Not valid JSON: ${(e as Error).message}` }]
    };
  }
  return validateMap(json);
}

/** Grid helpers shared by city building / AI. */
export class Grid {
  constructor(readonly map: MapData) {}

  at(c: number, r: number): string {
    if (c < 0 || r < 0 || c >= this.map.cols || r >= this.map.rows) return ' ';
    return this.map.grid[r][c];
  }
  isRoad(c: number, r: number): boolean { return isRoadChar(this.at(c, r)); }
  isSolid(c: number, r: number): boolean {
    const ch = this.at(c, r);
    return ch === 'B' || ch === 'b' || ch === '~' || ch === ' ';
  }
  /** Bitmask of road neighbors: 1=N(-r) 2=E(+c) 4=S(+r) 8=W(-c). */
  roadMask(c: number, r: number): number {
    return (this.isRoad(c, r - 1) ? 1 : 0) | (this.isRoad(c + 1, r) ? 2 : 0) |
           (this.isRoad(c, r + 1) ? 4 : 0) | (this.isRoad(c - 1, r) ? 8 : 0);
  }
  roadDegree(c: number, r: number): number {
    const m = this.roadMask(c, r);
    return ((m & 1) ? 1 : 0) + ((m & 2) ? 1 : 0) + ((m & 4) ? 1 : 0) + ((m & 8) ? 1 : 0);
  }
  /** World position of tile center. Map is centered at origin. */
  center(c: number, r: number): { x: number; z: number } {
    return {
      x: (c - this.map.cols / 2 + 0.5) * TILE_SIZE,
      z: (r - this.map.rows / 2 + 0.5) * TILE_SIZE
    };
  }
  cellOf(x: number, z: number): { c: number; r: number } {
    return {
      c: Math.floor(x / TILE_SIZE + this.map.cols / 2),
      r: Math.floor(z / TILE_SIZE + this.map.rows / 2)
    };
  }
}

/** Direction helpers: 0=N(-z/-r) 1=E(+x/+c) 2=S(+z/+r) 3=W(-x/-c). */
export const DIR_DC = [0, 1, 0, -1] as const;
export const DIR_DR = [-1, 0, 1, 0] as const;
export const DIR_DX = [0, 1, 0, -1] as const;
export const DIR_DZ = [-1, 0, 1, 0] as const;
export function oppositeDir(d: number): number { return (d + 2) % 4; }
/** Axis of a direction: 0 = N/S, 1 = E/W. */
export function dirAxis(d: number): number { return d % 2 === 0 ? 0 : 1; }
