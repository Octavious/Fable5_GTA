import * as THREE from 'three';
import { Grid, TILE_SIZE } from './MapFormat';
import { makeCanvas, speckle, colorTexture } from './textures';
import { mulberry32, randRange, pick } from '../core/math';

/**
 * Buildings merged into one mesh per facade variant (3 variants = 3 draw
 * calls) + one merged roof mesh. Facade textures are canvas-generated window
 * grids with matching emissive maps (lit windows) whose intensity is driven
 * by the time-of-day preset.
 *
 * The facade canvas covers a 24m x 24m patch of wall (8x8 window cells of
 * 3m); building UVs repeat it at world scale so window pitch is constant.
 */

const PATCH_M = 24;       // meters covered by one facade canvas
const CELLS = 8;          // window cells per patch side

interface FacadeStyle {
  wall: string; wallShade: string;
  frame: string;
  glassDay: string[];
  lit: string;            // emissive window color
  litChance: number;
}

const STYLES: FacadeStyle[] = [
  { // glass office tower
    wall: '#3e4a55', wallShade: '#333d47', frame: '#222a31',
    glassDay: ['#6f8ba0', '#7d98ac', '#5d7689'], lit: '#ffd9a0', litChance: 0.42
  },
  { // warm brick
    wall: '#8a5a44', wallShade: '#7a4e3a', frame: '#4a3328',
    glassDay: ['#4a5a66', '#55616c'], lit: '#ffcf8c', litChance: 0.36
  },
  { // concrete panel
    wall: '#9b958c', wallShade: '#8a847b', frame: '#5d5952',
    glassDay: ['#5d707d', '#697a86'], lit: '#fff3c4', litChance: 0.3
  }
];

function drawFacade(style: FacadeStyle, seed: number): { color: HTMLCanvasElement; emissive: HTMLCanvasElement } {
  const S = 512, cell = S / CELLS;
  const { canvas, ctx } = makeCanvas(S, S);
  const { canvas: eCanvas, ctx: ectx } = makeCanvas(S, S);
  const rng = mulberry32(seed);

  ctx.fillStyle = style.wall;
  ctx.fillRect(0, 0, S, S);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, S, S);

  // horizontal floor bands
  ctx.fillStyle = style.wallShade;
  for (let r = 0; r < CELLS; r++) ctx.fillRect(0, r * cell, S, 4);

  const winW = cell * 0.62, winH = cell * 0.58;
  const inX = (cell - winW) / 2, inY = cell * 0.22;
  for (let r = 0; r < CELLS; r++) {
    for (let q = 0; q < CELLS; q++) {
      const x = q * cell + inX, y = r * cell + inY;
      ctx.fillStyle = style.frame;
      ctx.fillRect(x - 3, y - 3, winW + 6, winH + 6);
      const lit = rng() < style.litChance;
      ctx.fillStyle = pick(rng, style.glassDay);
      ctx.fillRect(x, y, winW, winH);
      // subtle sky gradient on glass
      const g = ctx.createLinearGradient(0, y, 0, y + winH);
      g.addColorStop(0, 'rgba(255,255,255,0.22)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.03)');
      g.addColorStop(1, 'rgba(0,0,0,0.12)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, winW, winH);
      if (lit) {
        ectx.fillStyle = style.lit;
        ectx.fillRect(x, y, winW, winH);
        if (rng() < 0.3) { // half-lit rooms
          ectx.fillStyle = 'rgba(0,0,0,0.55)';
          ectx.fillRect(x, y, winW * 0.5, winH);
        }
      }
    }
  }
  speckle(ctx, 0, 0, S, S, 6, seed);
  return { color: canvas, emissive: eCanvas };
}

export interface BuildingsBuild {
  meshes: THREE.Mesh[];
  facadeMaterials: THREE.MeshStandardMaterial[];
  /** Inset AABB colliders, one per building. */
  colliders: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }>;
  setWindowEmissive(intensity: number): void;
  dispose(): void;
}

/** Box with facade UVs in world meters (so the 24m patch repeats correctly). */
function buildingBox(w: number, h: number, d: number, x: number, z: number, uOff: number, vOff: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, h / 2, z);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const normal = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    if (Math.abs(ny) > 0.5) {
      // roof/bottom faces: squash into one wall-colored pixel area (roof mesh covers them)
      uv.setXY(i, 0.01, 0.99);
    } else {
      // horizontal coordinate along the wall, vertical = world height
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const u = Math.abs(nx) > 0.5 ? pz : px;
      uv.setXY(i, (u + uOff) / PATCH_M, (py + vOff) / PATCH_M);
    }
  }
  uv.needsUpdate = true;
  return g;
}

function mergeGeoms(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // local non-indexed merge (BufferGeometryUtils equivalent, kept dependency-free)
  const nonIndexed = geoms.map(g => g.toNonIndexed());
  let total = 0;
  for (const g of nonIndexed) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of nonIndexed) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const u = g.getAttribute('uv') as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, o * 3);
    nor.set(n.array as Float32Array, o * 3);
    uv.set(u.array as Float32Array, o * 2);
    o += p.count;
    g.dispose();
  }
  for (const g of geoms) g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

export function buildBuildings(grid: Grid): BuildingsBuild {
  const map = grid.map;
  const variantGeoms: THREE.BufferGeometry[][] = [[], [], []];
  const roofGeoms: THREE.BufferGeometry[] = [];
  const colliders: BuildingsBuild['colliders'] = [];

  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      const ch = grid.at(c, r);
      if (ch !== 'B' && ch !== 'b') continue;
      const rng = mulberry32(c * 7349 + r * 19891 + 11);
      const { x, z } = grid.center(c, r);
      const tall = ch === 'B';
      const w = randRange(rng, 0.72, 0.86) * TILE_SIZE;
      const d = randRange(rng, 0.72, 0.86) * TILE_SIZE;
      const h = tall ? randRange(rng, 30, 68) : randRange(rng, 8, 16);
      const variant = tall ? (rng() < 0.6 ? 0 : 2) : (rng() < 0.65 ? 1 : 2);
      // random UV phase (multiples of one window cell) varies the lit pattern
      const uOff = Math.floor(rng() * CELLS) * (PATCH_M / CELLS);
      const vOff = Math.floor(rng() * CELLS) * (PATCH_M / CELLS);

      variantGeoms[variant].push(buildingBox(w, h, d, x, z, uOff, vOff));

      // roof cap with a small parapet lip
      const cap = new THREE.BoxGeometry(w + 0.7, 0.9, d + 0.7);
      cap.translate(x, h + 0.15, z);
      roofGeoms.push(cap);
      if (tall && rng() < 0.7) { // rooftop box (AC/stairwell)
        const bw = randRange(rng, 2.5, 5);
        const box = new THREE.BoxGeometry(bw, randRange(rng, 1.5, 3), bw);
        box.translate(x + randRange(rng, -w / 4, w / 4), h + 1.5, z + randRange(rng, -d / 4, d / 4));
        roofGeoms.push(box);
      }

      colliders.push({ minX: x - w / 2, minZ: z - d / 2, maxX: x + w / 2, maxZ: z + d / 2 });
    }
  }

  const meshes: THREE.Mesh[] = [];
  const facadeMaterials: THREE.MeshStandardMaterial[] = [];
  const textures: THREE.Texture[] = [];

  variantGeoms.forEach((geoms, vi) => {
    if (!geoms.length) return;
    const { color, emissive } = drawFacade(STYLES[vi], 1000 + vi * 77);
    const colorTex = colorTexture(color, true);
    const emisTex = colorTexture(emissive, true);
    textures.push(colorTex, emisTex);
    const mat = new THREE.MeshStandardMaterial({
      map: colorTex,
      emissiveMap: emisTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.5,
      roughness: vi === 0 ? 0.35 : 0.8,
      metalness: vi === 0 ? 0.4 : 0.05,
      envMapIntensity: vi === 0 ? 1.0 : 0.4
    });
    facadeMaterials.push(mat);
    const mesh = new THREE.Mesh(mergeGeoms(geoms), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  });

  if (roofGeoms.length) {
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4c4a46, roughness: 0.95 });
    const roof = new THREE.Mesh(mergeGeoms(roofGeoms), roofMat);
    roof.castShadow = true;
    roof.receiveShadow = true;
    meshes.push(roof);
  }

  return {
    meshes,
    facadeMaterials,
    colliders,
    setWindowEmissive(intensity: number) {
      for (const m of facadeMaterials) m.emissiveIntensity = intensity;
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      for (const t of textures) t.dispose();
    }
  };
}
