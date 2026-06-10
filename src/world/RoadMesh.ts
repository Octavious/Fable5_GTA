import * as THREE from 'three';
import { Grid, TILE_SIZE } from './MapFormat';
import { makeCanvas, speckle, colorTexture, dataTexture } from './textures';

/**
 * All roads merged into ONE mesh. Each road tile is a quad whose UVs index a
 * 16-slot atlas (one slot per road-neighbor bitmask: 1=N 2=E 4=S 8=W).
 * Ground (grass/plaza/lots) is a second merged mesh with its own small atlas.
 */

const ATLAS = 2048;          // 4x4 grid of 512px tiles
const SLOT = ATLAS / 4;
const PX = SLOT / TILE_SIZE; // pixels per meter
const ROAD_HALF = 8;         // roadway half-width (m): 2 lanes each way feel
const LANE = 4;              // lane center offset from road center (m)

function slotRect(mask: number): { x: number; y: number } {
  return { x: (mask % 4) * SLOT, y: Math.floor(mask / 4) * SLOT };
}

function drawRoadAtlas(): { color: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const { canvas, ctx } = makeCanvas(ATLAS, ATLAS);
  const { canvas: rCanvas, ctx: rctx } = makeCanvas(ATLAS, ATLAS);

  for (let mask = 0; mask < 16; mask++) {
    const { x: ox, y: oy } = slotRect(mask);
    drawRoadTile(ctx, rctx, ox, oy, mask);
  }
  speckle(ctx, 0, 0, ATLAS, ATLAS, 9, 31);
  return { color: canvas, rough: rCanvas };
}

function drawRoadTile(ctx: CanvasRenderingContext2D, rctx: CanvasRenderingContext2D, ox: number, oy: number, mask: number): void {
  const n = !!(mask & 1), e = !!(mask & 2), s = !!(mask & 4), w = !!(mask & 8);
  const degree = (+n) + (+e) + (+s) + (+w);
  const c = SLOT / 2;
  const hw = ROAD_HALF * PX;

  // --- sidewalk base ---
  ctx.fillStyle = '#9a958d';
  ctx.fillRect(ox, oy, SLOT, SLOT);
  rctx.fillStyle = '#e8e8e8'; // sidewalk: rough
  rctx.fillRect(ox, oy, SLOT, SLOT);
  // paver joints
  ctx.strokeStyle = 'rgba(0,0,0,0.13)';
  ctx.lineWidth = 2;
  const pav = 2 * PX;
  for (let i = pav; i < SLOT; i += pav) {
    ctx.beginPath(); ctx.moveTo(ox + i, oy); ctx.lineTo(ox + i, oy + SLOT); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ox, oy + i); ctx.lineTo(ox + SLOT, oy + i); ctx.stroke();
  }

  // --- asphalt: union of arms from center to each connected edge ---
  const asphalt = (x: number, y: number, wpx: number, hpx: number) => {
    ctx.fillStyle = '#3b3d40';
    ctx.fillRect(ox + x, oy + y, wpx, hpx);
    rctx.fillStyle = '#b9b9b9'; // asphalt slightly less rough than pavers
    rctx.fillRect(ox + x, oy + y, wpx, hpx);
  };
  if (degree > 0) asphalt(c - hw, c - hw, hw * 2, hw * 2);
  if (n) asphalt(c - hw, 0, hw * 2, c + hw);
  if (s) asphalt(c - hw, c - hw, hw * 2, SLOT - (c - hw));
  if (e) asphalt(c - hw, c - hw, SLOT - (c - hw), hw * 2);
  if (w) asphalt(0, c - hw, c + hw, hw * 2);

  // lane wear: darker smoother strips where wheels roll
  const wear = (x: number, y: number, wpx: number, hpx: number) => {
    ctx.fillStyle = 'rgba(20,20,22,0.22)';
    ctx.fillRect(ox + x, oy + y, wpx, hpx);
    rctx.fillStyle = 'rgba(120,120,120,0.6)';
    rctx.fillRect(ox + x, oy + y, wpx, hpx);
  };
  const wearW = 1.7 * PX;
  if (n || s) {
    for (const off of [-LANE * PX, LANE * PX]) {
      const y0 = n ? 0 : c - hw;
      const y1 = s ? SLOT : c + hw;
      wear(c + off - wearW, y0, wearW * 2, y1 - y0);
    }
  }
  if (e || w) {
    for (const off of [-LANE * PX, LANE * PX]) {
      const x0 = w ? 0 : c - hw;
      const x1 = e ? SLOT : c + hw;
      wear(x0, c + off - wearW, x1 - x0, wearW * 2);
    }
  }

  const isIntersection = degree >= 3;
  const straightNS = n && s && !e && !w;
  const straightEW = e && w && !n && !s;

  // --- markings ---
  ctx.lineCap = 'butt';
  if (straightNS || straightEW) {
    // center dashed yellow + white edge lines
    ctx.strokeStyle = '#c9a23a';
    ctx.lineWidth = 0.35 * PX;
    ctx.setLineDash([2.4 * PX, 2.4 * PX]);
    ctx.beginPath();
    if (straightNS) { ctx.moveTo(ox + c, oy); ctx.lineTo(ox + c, oy + SLOT); }
    else { ctx.moveTo(ox, oy + c); ctx.lineTo(ox + SLOT, oy + c); }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(230,230,230,0.75)';
    ctx.lineWidth = 0.3 * PX;
    for (const sgn of [-1, 1]) {
      const off = sgn * (hw - 0.6 * PX);
      ctx.beginPath();
      if (straightNS) { ctx.moveTo(ox + c + off, oy); ctx.lineTo(ox + c + off, oy + SLOT); }
      else { ctx.moveTo(ox, oy + c + off); ctx.lineTo(ox + SLOT, oy + c + off); }
      ctx.stroke();
    }
  }

  if (isIntersection) {
    // crosswalk zebras + stop lines on each connected approach
    ctx.fillStyle = 'rgba(235,235,235,0.85)';
    const zebraLen = 3.4 * PX, zebraW = 0.7 * PX, gap = 0.7 * PX;
    const edgeOff = hw + 0.8 * PX; // crosswalk just outside the intersection box
    const drawZebra = (dir: 'n' | 's' | 'e' | 'w') => {
      for (let off = -hw + zebraW; off < hw - zebraW; off += zebraW + gap) {
        if (dir === 'n') ctx.fillRect(ox + c + off, oy + c - edgeOff - zebraLen, zebraW, zebraLen);
        if (dir === 's') ctx.fillRect(ox + c + off, oy + c + edgeOff, zebraW, zebraLen);
        if (dir === 'e') ctx.fillRect(ox + c + edgeOff, oy + c + off, zebraLen, zebraW);
        if (dir === 'w') ctx.fillRect(ox + c - edgeOff - zebraLen, oy + c + off, zebraLen, zebraW);
      }
    };
    if (n) drawZebra('n');
    if (s) drawZebra('s');
    if (e) drawZebra('e');
    if (w) drawZebra('w');
    // stop lines (right-hand traffic: line on the incoming lane side)
    ctx.fillStyle = 'rgba(235,235,235,0.9)';
    const sl = 0.5 * PX;
    if (n) ctx.fillRect(ox + c, oy + c - edgeOff - zebraLen - sl * 2, hw, sl);          // southbound arrivals from N? (incoming on east half)
    if (s) ctx.fillRect(ox + c - hw, oy + c + edgeOff + zebraLen + sl, hw, sl);
    if (e) ctx.fillRect(ox + c + edgeOff + zebraLen + sl, oy + c, sl, hw);
    if (w) ctx.fillRect(ox + c - edgeOff - zebraLen - sl * 2, oy + c - hw, sl, hw);
  }
}

/** Small 2x2 atlas for non-road ground: grass, plaza pavers, lot dirt-grass, concrete. */
function drawGroundAtlas(): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(1024, 1024);
  const S = 512;
  // grass (park)
  ctx.fillStyle = '#5d7a3c'; ctx.fillRect(0, 0, S, S);
  // plaza pavers
  ctx.fillStyle = '#a8a299'; ctx.fillRect(S, 0, S, S);
  ctx.strokeStyle = 'rgba(0,0,0,0.16)'; ctx.lineWidth = 3;
  for (let i = 0; i <= S; i += 64) {
    ctx.beginPath(); ctx.moveTo(S + i, 0); ctx.lineTo(S + i, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(S, i); ctx.lineTo(S * 2, i); ctx.stroke();
  }
  // lot: scruffy grass
  ctx.fillStyle = '#6d7a4a'; ctx.fillRect(0, S, S, S);
  // concrete pad (under buildings)
  ctx.fillStyle = '#8d8a84'; ctx.fillRect(S, S, S, S);
  speckle(ctx, 0, 0, 1024, 1024, 14, 97);
  return canvas;
}

export interface RoadBuild {
  meshes: THREE.Mesh[];
  roadMaterial: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function buildRoadsAndGround(grid: Grid): RoadBuild {
  const map = grid.map;
  const atlases = drawRoadAtlas();
  const roadTex = colorTexture(atlases.color);
  const roadRough = dataTexture(atlases.rough);
  const groundTex = colorTexture(drawGroundAtlas());

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex, roughnessMap: roadRough, roughness: 1.0, metalness: 0.02
  });
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTex, roughness: 0.95, metalness: 0
  });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x16384a, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.6
  });

  // Build merged quads
  const roadPos: number[] = [], roadUv: number[] = [], roadIdx: number[] = [];
  const gndPos: number[] = [], gndUv: number[] = [], gndIdx: number[] = [];
  const watPos: number[] = [], watIdx: number[] = [];
  const inset = 3 / SLOT; // atlas bleed guard (px -> uv)

  const quad = (pos: number[], uv: number[] | null, idx: number[], x: number, z: number, y: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1) => {
    const i = pos.length / 3;
    const h = TILE_SIZE / 2;
    pos.push(x - h, y, z - h, x + h, y, z - h, x + h, y, z + h, x - h, y, z + h);
    // v flipped: canvas y-down = world +z
    if (uv) uv.push(u0, 1 - v0, u1, 1 - v0, u1, 1 - v1, u0, 1 - v1);
    idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  };

  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      const ch = grid.at(c, r);
      const { x, z } = grid.center(c, r);
      if (grid.isRoad(c, r)) {
        const mask = grid.roadMask(c, r);
        const { x: sx, y: sy } = slotRect(mask);
        quad(roadPos, roadUv, roadIdx, x, z, 0.02,
          sx / ATLAS + inset, sy / ATLAS + inset,
          (sx + SLOT) / ATLAS - inset, (sy + SLOT) / ATLAS - inset);
      } else if (ch === '~') {
        quad(watPos, null, watIdx, x, z, -0.4);
      } else {
        // ground slot: P->grass(0,0), T->plaza(1,0), .->lot(0,1), buildings->concrete(1,1)
        const slot = ch === 'P' ? [0, 0] : ch === 'T' ? [1, 0] : ch === '.' ? [0, 1] : [1, 1];
        quad(gndPos, gndUv, gndIdx, x, z, 0,
          slot[0] * 0.5 + 0.004, slot[1] * 0.5 + 0.004,
          slot[0] * 0.5 + 0.496, slot[1] * 0.5 + 0.496);
      }
    }
  }

  const makeMesh = (pos: number[], uv: number[] | null, idx: number[], mat: THREE.Material): THREE.Mesh => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const normals = new Float32Array(pos.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  };

  const meshes: THREE.Mesh[] = [];
  if (roadIdx.length) meshes.push(makeMesh(roadPos, roadUv, roadIdx, roadMat));
  if (gndIdx.length) meshes.push(makeMesh(gndPos, gndUv, gndIdx, groundMat));
  if (watIdx.length) meshes.push(makeMesh(watPos, null, watIdx, waterMat));

  // apron plane under the whole map so the horizon isn't void
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(3000, 3000),
    new THREE.MeshStandardMaterial({ color: 0x55663d, roughness: 1 })
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.12;
  apron.receiveShadow = true;
  meshes.push(apron);

  return {
    meshes,
    roadMaterial: roadMat,
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      roadTex.dispose(); roadRough.dispose(); groundTex.dispose();
    }
  };
}

export const ROAD_HALF_WIDTH = ROAD_HALF;
export const LANE_OFFSET = LANE;
