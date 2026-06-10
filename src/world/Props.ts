import * as THREE from 'three';
import { Grid, TILE_SIZE, dirAxis } from './MapFormat';
import { ROAD_HALF_WIDTH } from './RoadMesh';
import { makeCanvas, colorTexture } from './textures';
import { mulberry32, randRange } from '../core/math';
import { CAR_SPECS, buildMergedCarGeometry, randomCarColor } from '../entities/CarFactory';

export interface Knockable {
  x: number; z: number; r: number;
  kind: 'lamp' | 'sign' | 'hydrant';
  /** every instanced slot that must vanish when knocked over */
  refs: Array<{ mesh: THREE.InstancedMesh; index: number }>;
  /** approximate visual for the falling prop */
  height: number;
  color: number;
  alive: boolean;
}

export interface CircleCollider { x: number; z: number; r: number }
export interface AABB { minX: number; minZ: number; maxX: number; maxZ: number }

export interface LensSlot { intersection: number; axis: number }

export interface PropsBuild {
  meshes: THREE.Object3D[];
  knockables: Knockable[];
  treeColliders: CircleCollider[];
  parkedCarColliders: AABB[];
  /** glow lens instanced meshes + per-instance slot info, driven by TrafficLights */
  lenses: { red: THREE.InstancedMesh; amber: THREE.InstancedMesh; green: THREE.InstancedMesh; slots: LensSlot[] } | null;
  intersections: Array<{ c: number; r: number; x: number; z: number }>;
  setLampsOn(on: boolean): void;
  dispose(): void;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

function setInstance(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, rotY = 0, scale = 1): void {
  _p.set(x, y, z);
  _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  _s.setScalar(scale);
  _m.compose(_p, _q, _s);
  mesh.setMatrixAt(i, _m);
}

export function hideInstance(mesh: THREE.InstancedMesh, i: number): void {
  _m.makeScale(0, 0, 0);
  mesh.setMatrixAt(i, _m);
  mesh.instanceMatrix.needsUpdate = true;
}

function mergeWithColors(parts: Array<{ geo: THREE.BufferGeometry; color: THREE.Color }>): THREE.BufferGeometry {
  const list = parts.map(p => ({ g: p.geo.toNonIndexed(), c: p.color }));
  let total = 0;
  for (const { g } of list) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const { g, c } of list) {
    const n = g.getAttribute('position').count;
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], (o + i) * 3);
    o += n;
    g.dispose();
  }
  for (const p of parts) p.geo.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function drawSignAtlas(): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(384, 128);
  // STOP octagon
  ctx.fillStyle = '#b32024';
  ctx.beginPath();
  const cx = 64, cy = 64, R = 56;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * R, cy + Math.sin(a) * R);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('STOP', cx, cy + 2);
  // YIELD triangle
  ctx.fillStyle = '#c8242a';
  ctx.beginPath(); ctx.moveTo(128 + 8, 16); ctx.lineTo(248, 16); ctx.lineTo(188, 116); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(128 + 28, 30); ctx.lineTo(228, 30); ctx.lineTo(188, 96); ctx.closePath(); ctx.fill();
  // SPEED 50
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(320, 64, 54, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#c8242a'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(320, 64, 48, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#111'; ctx.font = 'bold 40px sans-serif';
  ctx.fillText('50', 320, 66);
  return canvas;
}

export function buildProps(grid: Grid): PropsBuild {
  const map = grid.map;
  const rngTop = mulberry32(map.cols * 31 + map.rows * 101);
  const meshes: THREE.Object3D[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  const knockables: Knockable[] = [];
  const treeColliders: CircleCollider[] = [];
  const parkedCarColliders: AABB[] = [];

  // ---------- collect placements ----------
  interface P { x: number; z: number; rot: number; scale: number }
  const trees: P[] = [];
  const lamps: P[] = [];
  const hydrants: P[] = [];
  const signs: P[][] = [[], [], []];
  const parked: Array<P & { color: number }> = [];
  const intersections: Array<{ c: number; r: number; x: number; z: number }> = [];

  const RH = ROAD_HALF_WIDTH;
  const sidewalkMid = RH + (TILE_SIZE / 2 - RH) / 2; // center of sidewalk band

  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      const ch = grid.at(c, r);
      const rng = mulberry32(c * 131 + r * 37 + 5);
      const { x, z } = grid.center(c, r);

      if (ch === 'P' || ch === '.') {
        const count = ch === 'P' ? 4 + Math.floor(rng() * 3) : Math.floor(rng() * 2);
        for (let i = 0; i < count; i++) {
          const tx = x + randRange(rng, -9, 9), tz = z + randRange(rng, -9, 9);
          const s = randRange(rng, 0.8, 1.45);
          trees.push({ x: tx, z: tz, rot: rng() * 6.28, scale: s });
          treeColliders.push({ x: tx, z: tz, r: 0.5 * s });
        }
        continue;
      }
      if (!grid.isRoad(c, r)) continue;

      const deg = grid.roadDegree(c, r);
      const mask = grid.roadMask(c, r);
      const straightNS = mask === 5, straightEW = mask === 10;

      if (deg >= 3) {
        intersections.push({ c, r, x, z });
        // hydrant on one corner sometimes
        if (rng() < 0.3) {
          hydrants.push({ x: x - sidewalkMid, z: z - sidewalkMid, rot: 0, scale: 1 });
        }
        continue;
      }

      if (straightNS || straightEW) {
        // street lamps, alternating sides
        if ((c + r) % 2 === 0) {
          const side = (c + r) % 4 === 0 ? 1 : -1;
          const off = sidewalkMid - 1.2;
          const lx = straightNS ? x + side * off : x;
          const lz = straightNS ? z : z + side * off;
          const rot = straightNS ? (side > 0 ? Math.PI / 2 : -Math.PI / 2) : (side > 0 ? Math.PI : 0);
          lamps.push({ x: lx, z: lz, rot, scale: 1 });
        }
        // occasional sign
        if (rng() < 0.13) {
          const side = rng() < 0.5 ? 1 : -1;
          const off = sidewalkMid + 1.5;
          const sx = straightNS ? x + side * off : x + randRange(rng, -6, 6);
          const sz = straightNS ? z + randRange(rng, -6, 6) : z + side * off;
          const type = rng() < 0.5 ? 2 : (rng() < 0.5 ? 0 : 1);
          const rot = straightNS ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : (side > 0 ? 0 : Math.PI);
          signs[type].push({ x: sx, z: sz, rot, scale: 1 });
        }
        // parked cars at the curb
        for (const side of [-1, 1]) {
          if (rng() < 0.16) {
            const off = RH - 1.3;
            const px = straightNS ? x + side * off : x + randRange(rng, -3, 3);
            const pz = straightNS ? z + randRange(rng, -3, 3) : z + side * off;
            const rot = straightNS ? (rng() < 0.5 ? 0 : Math.PI) : (rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
            parked.push({ x: px, z: pz, rot, scale: 1, color: randomCarColor(c * 977 + r * 13 + side, CAR_SPECS.sedan) });
            const spec = CAR_SPECS.sedan;
            const hw = (straightNS ? spec.wid : spec.len) / 2 + 0.1;
            const hd = (straightNS ? spec.len : spec.wid) / 2 + 0.1;
            parkedCarColliders.push({ minX: px - hw, minZ: pz - hd, maxX: px + hw, maxZ: pz + hd });
          }
        }
        // sidewalk trees on long straights
        if (rng() < 0.22) {
          const side = rng() < 0.5 ? 1 : -1;
          const tx = straightNS ? x + side * (sidewalkMid + 1) : x + randRange(rng, -7, 7);
          const tz = straightNS ? z + randRange(rng, -7, 7) : z + side * (sidewalkMid + 1);
          const s = randRange(rng, 0.7, 1.0);
          trees.push({ x: tx, z: tz, rot: rng() * 6.28, scale: s });
          treeColliders.push({ x: tx, z: tz, r: 0.45 * s });
        }
      }
    }
  }
  void rngTop;

  // ---------- instanced meshes ----------
  const vertexMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
  disposables.push(vertexMat);

  const addInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, items: P[], castShadow = true): THREE.InstancedMesh | null => {
    if (!items.length) { geo.dispose(); return null; }
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((p, i) => setInstance(mesh, i, p.x, 0, p.z, p.rot, p.scale));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    disposables.push(geo);
    return mesh;
  };

  // trees
  const treeGeo = mergeWithColors([
    { geo: new THREE.CylinderGeometry(0.16, 0.26, 2.6, 7).translate(0, 1.3, 0), color: new THREE.Color(0x5d4630) },
    { geo: new THREE.IcosahedronGeometry(2.1, 1).translate(0, 3.9, 0), color: new THREE.Color(0x4a6b2f) },
    { geo: new THREE.IcosahedronGeometry(1.4, 1).translate(0.9, 2.9, 0.4), color: new THREE.Color(0x55793a) }
  ]);
  const treeMesh = addInstanced(treeGeo, vertexMat, trees);
  if (treeMesh) {
    trees.forEach((t, i) => {
      const rng = mulberry32(i * 7 + 3);
      treeMesh.setColorAt(i, new THREE.Color().setHSL(0.26 + rng() * 0.08, 0.45, 0.32 + rng() * 0.12));
    });
    treeMesh.instanceColor!.needsUpdate = true;
  }

  // street lamps: pole+arm (metal) and emissive head
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.5, metalness: 0.7 });
  disposables.push(metalMat);
  const lampPoleGeo = mergeWithColors([
    { geo: new THREE.CylinderGeometry(0.08, 0.12, 7.2, 8).translate(0, 3.6, 0), color: new THREE.Color(0x2c2f33) },
    { geo: new THREE.BoxGeometry(0.1, 0.1, 2.4).translate(0, 7.1, 1.2), color: new THREE.Color(0x2c2f33) }
  ]);
  const lampPoleMesh = addInstanced(lampPoleGeo, vertexMat, lamps);

  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xfff2cf, emissive: 0xffdf9e, emissiveIntensity: 0.0, roughness: 0.4
  });
  disposables.push(lampHeadMat);
  const lampHeadGeo = new THREE.BoxGeometry(0.3, 0.14, 0.7).translate(0, 7.02, 2.1);
  const lampHeadMesh = addInstanced(lampHeadGeo, lampHeadMat, lamps, false);

  // light pool decals (additive gradient under each lamp, night only)
  let lampPoolMesh: THREE.InstancedMesh | null = null;
  if (lamps.length) {
    const { canvas, ctx } = makeCanvas(128, 128);
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,214,140,0.55)');
    grad.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = colorTexture(canvas);
    const poolMat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false
    });
    disposables.push(poolMat, tex);
    const poolGeo = new THREE.PlaneGeometry(11, 11).rotateX(-Math.PI / 2).translate(0, 0.06, 2.1);
    lampPoolMesh = new THREE.InstancedMesh(poolGeo, poolMat, lamps.length);
    lamps.forEach((p, i) => setInstance(lampPoolMesh!, i, p.x, 0, p.z, p.rot, p.scale));
    lampPoolMesh.instanceMatrix.needsUpdate = true;
    lampPoolMesh.frustumCulled = false;
    lampPoolMesh.renderOrder = 2;
    lampPoolMesh.visible = false;
    meshes.push(lampPoolMesh);
    disposables.push(poolGeo);
  }

  lamps.forEach((p, i) => {
    knockables.push({
      x: p.x, z: p.z, r: 0.3, kind: 'lamp', height: 7.2, color: 0x2c2f33, alive: true,
      refs: [
        ...(lampPoleMesh ? [{ mesh: lampPoleMesh, index: i }] : []),
        ...(lampHeadMesh ? [{ mesh: lampHeadMesh, index: i }] : []),
        ...(lampPoolMesh ? [{ mesh: lampPoolMesh, index: i }] : [])
      ]
    });
  });

  // signs
  const signTex = colorTexture(drawSignAtlas());
  disposables.push(signTex);
  for (let t = 0; t < 3; t++) {
    if (!signs[t].length) continue;
    const face = new THREE.PlaneGeometry(0.7, 0.7).translate(0, 2.45, 0);
    const uv = face.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + t) / 3);
    const pole = new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6).translate(0, 1.25, 0);
    const poleMesh = addInstanced(pole, metalMat, signs[t], false);
    const faceMat = new THREE.MeshStandardMaterial({ map: signTex, side: THREE.DoubleSide, roughness: 0.4, metalness: 0.3 });
    disposables.push(faceMat);
    const faceMesh = addInstanced(face, faceMat, signs[t], false);
    signs[t].forEach((p, i) => {
      knockables.push({
        x: p.x, z: p.z, r: 0.2, kind: 'sign', height: 2.8, color: 0x999999, alive: true,
        refs: [
          ...(poleMesh ? [{ mesh: poleMesh, index: i }] : []),
          ...(faceMesh ? [{ mesh: faceMesh, index: i }] : [])
        ]
      });
    });
  }

  // hydrants
  const hydrantGeo = mergeWithColors([
    { geo: new THREE.CylinderGeometry(0.16, 0.2, 0.62, 8).translate(0, 0.31, 0), color: new THREE.Color(0xb3242a) },
    { geo: new THREE.SphereGeometry(0.15, 8, 6).translate(0, 0.66, 0), color: new THREE.Color(0xb3242a) },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 0.42, 6).rotateZ(Math.PI / 2).translate(0, 0.42, 0), color: new THREE.Color(0x8d1c21) }
  ]);
  const hydrantMesh = addInstanced(hydrantGeo, vertexMat, hydrants, false);
  hydrants.forEach((p, i) => {
    knockables.push({
      x: p.x, z: p.z, r: 0.25, kind: 'hydrant', height: 0.8, color: 0xb3242a, alive: true,
      refs: hydrantMesh ? [{ mesh: hydrantMesh, index: i }] : []
    });
  });

  // parked cars
  if (parked.length) {
    const geo = buildMergedCarGeometry(CAR_SPECS.sedan);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.5, envMapIntensity: 1.0 });
    const mesh = new THREE.InstancedMesh(geo, mat, parked.length);
    parked.forEach((p, i) => {
      setInstance(mesh, i, p.x, 0, p.z, p.rot, 1);
      mesh.setColorAt(i, new THREE.Color(p.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    disposables.push(geo, mat);
  }

  // ---------- traffic lights ----------
  let lenses: PropsBuild['lenses'] = null;
  if (intersections.length) {
    const RHo = RH + 1.6;
    const poleItems: P[] = intersections.map(it => ({ x: it.x + RHo, z: it.z + RHo, rot: 0, scale: 1 }));
    const tlGeo = mergeWithColors([
      { geo: new THREE.CylinderGeometry(0.1, 0.13, 6.0, 8).translate(0, 3, 0), color: new THREE.Color(0x23262a) },
      // two arms toward intersection center (-x and -z)
      { geo: new THREE.BoxGeometry(0.12, 0.12, RHo).translate(0, 5.85, -RHo / 2), color: new THREE.Color(0x23262a) },
      { geo: new THREE.BoxGeometry(RHo, 0.12, 0.12).translate(-RHo / 2, 5.85, 0), color: new THREE.Color(0x23262a) },
      // head boxes at arm ends (NS head hangs over -z arm, EW head over -x arm)
      { geo: new THREE.BoxGeometry(0.34, 1.06, 0.26).translate(0, 5.3, -RHo + 0.4), color: new THREE.Color(0x17191c) },
      { geo: new THREE.BoxGeometry(0.26, 1.06, 0.34).translate(-RHo + 0.4, 5.3, 0), color: new THREE.Color(0x17191c) }
    ]);
    addInstanced(tlGeo, vertexMat, poleItems);

    const lensGeo = new THREE.SphereGeometry(0.13, 10, 8);
    disposables.push(lensGeo);
    const mkLens = (hex: number) => {
      const mat = new THREE.MeshStandardMaterial({
        color: hex, emissive: hex, emissiveIntensity: 5, roughness: 0.3, fog: false
      });
      disposables.push(mat);
      const m = new THREE.InstancedMesh(lensGeo, mat, intersections.length * 2);
      m.frustumCulled = false;
      meshes.push(m);
      return m;
    };
    const red = mkLens(0xff2d23);
    const amber = mkLens(0xffb023);
    const green = mkLens(0x2dff5e);
    const slots: LensSlot[] = [];

    intersections.forEach((it, k) => {
      const px = it.x + RHo, pz = it.z + RHo;
      // slot order matches lens stack: red top, amber mid, green bottom
      const heads: Array<{ axis: number; hx: number; hz: number }> = [
        { axis: 0, hx: px, hz: pz - RHo + 0.4 },        // NS-facing head
        { axis: 1, hx: px - RHo + 0.4, hz: pz }          // EW-facing head
      ];
      heads.forEach((h, hi) => {
        const i = k * 2 + hi;
        slots[i] = { intersection: k, axis: h.axis };
        setInstance(red, i, h.hx, 5.3 + 0.34, h.hz, 0, 1);
        setInstance(amber, i, h.hx, 5.3, h.hz, 0, 1);
        setInstance(green, i, h.hx, 5.3 - 0.34, h.hz, 0, 1);
      });
    });
    red.instanceMatrix.needsUpdate = true;
    amber.instanceMatrix.needsUpdate = true;
    green.instanceMatrix.needsUpdate = true;
    lenses = { red, amber, green, slots };
  }

  return {
    meshes,
    knockables,
    treeColliders,
    parkedCarColliders,
    lenses,
    intersections,
    setLampsOn(on: boolean) {
      lampHeadMat.emissiveIntensity = on ? 4 : 0;
      if (lampPoolMesh) lampPoolMesh.visible = on;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      for (const m of meshes) {
        const im = m as THREE.InstancedMesh;
        im.geometry?.dispose?.();
        im.dispose?.();
      }
    }
  };
}
