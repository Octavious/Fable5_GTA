import * as THREE from 'three';
import { mulberry32, pick } from '../core/math';

/**
 * Procedural cars. Dynamic cars (player/AI) are small groups: clearcoat paint
 * body, merged dark parts (glass/tires/trim), emissive light strips, and 4
 * spinnable wheels. Parked cars are a single vertex-colored geometry suitable
 * for InstancedMesh tinting.
 *
 * A GLBVehicleFactory drop-in seam: anything that returns CarVisual with the
 * same wheel anchors can replace this.
 */

export type CarKind = 'sedan' | 'sports' | 'van' | 'taxi' | 'muscle';

export interface CarSpec {
  kind: CarKind;
  len: number; wid: number; hgt: number;
  maxSpeed: number;       // m/s
  accel: number;          // m/s^2
  grip: number;
  palette: number[];
}

export const CAR_SPECS: Record<CarKind, CarSpec> = {
  sedan:  { kind: 'sedan',  len: 4.6, wid: 1.85, hgt: 1.42, maxSpeed: 32, accel: 11, grip: 2.2,
            palette: [0x9aa3ad, 0x2e3b4a, 0x6b1f24, 0xd8d4cc, 0x32503a, 0x1d2126] },
  sports: { kind: 'sports', len: 4.4, wid: 1.92, hgt: 1.18, maxSpeed: 46, accel: 17, grip: 2.6,
            palette: [0xc4262e, 0xf2a900, 0x0f7fbf, 0xe8e6e0, 0x101316, 0x67c247] },
  van:    { kind: 'van',    len: 5.2, wid: 2.0,  hgt: 2.1,  maxSpeed: 27, accel: 8,  grip: 1.9,
            palette: [0xd8d4cc, 0x6b7280, 0x3a4f6b, 0x8c4a2f, 0x4a5d4a] },
  taxi:   { kind: 'taxi',   len: 4.6, wid: 1.85, hgt: 1.45, maxSpeed: 33, accel: 11, grip: 2.2,
            palette: [0xf2b705] },
  muscle: { kind: 'muscle', len: 4.9, wid: 1.95, hgt: 1.32, maxSpeed: 42, accel: 15, grip: 2.3,
            palette: [0x1d1f24, 0x4a1551, 0x12426b, 0x7a2020, 0xb8b0a0] }
};

export const AI_KINDS: CarKind[] = ['sedan', 'sedan', 'sedan', 'taxi', 'van', 'sports', 'muscle'];

export interface CarVisual {
  group: THREE.Group;
  paintMat: THREE.MeshPhysicalMaterial;
  wheels: THREE.Mesh[];          // [FL, FR, RL, RR] — front two steer
  headlightMat: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  wheelRadius: number;
  dispose(): void;
}

const WHEEL_R = 0.37;

interface BodyBoxes {
  paint: THREE.BufferGeometry[];
  dark: THREE.BufferGeometry[];
}

/** Compose the body silhouette per kind out of boxes (local +z = forward). */
function bodyBoxes(spec: CarSpec): BodyBoxes {
  const L = spec.len, W = spec.wid, H = spec.hgt;
  const paint: THREE.BufferGeometry[] = [];
  const dark: THREE.BufferGeometry[] = [];
  const box = (arr: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    arr.push(g);
  };

  const ride = WHEEL_R * 0.9; // hull base height
  switch (spec.kind) {
    case 'van': {
      box(paint, W, H * 0.78, L, 0, ride + H * 0.39, 0);
      box(dark, W * 0.92, H * 0.34, L * 0.62, 0, ride + H * 0.72, -L * 0.05); // window band
      break;
    }
    case 'sports': {
      box(paint, W, H * 0.5, L, 0, ride + H * 0.25, 0);                        // low hull
      box(paint, W * 0.86, H * 0.42, L * 0.42, 0, ride + H * 0.62, -L * 0.06); // cabin
      box(dark, W * 0.88, H * 0.3, L * 0.4, 0, ride + H * 0.66, -L * 0.05);    // glass
      box(paint, W * 0.95, H * 0.16, L * 0.1, 0, ride + H * 0.66, -L * 0.46);  // spoiler
      break;
    }
    default: { // sedan / taxi / muscle
      const cabL = spec.kind === 'muscle' ? 0.4 : 0.48;
      box(paint, W, H * 0.55, L, 0, ride + H * 0.275, 0);
      box(paint, W * 0.88, H * 0.45, L * cabL, 0, ride + H * 0.72, -L * 0.04);
      box(dark, W * 0.9, H * 0.32, L * (cabL - 0.03), 0, ride + H * 0.74, -L * 0.04);
      break;
    }
  }
  // bumpers
  box(dark, W * 0.98, H * 0.18, 0.18, 0, ride + H * 0.12, L / 2 - 0.02);
  box(dark, W * 0.98, H * 0.18, 0.18, 0, ride + H * 0.12, -L / 2 + 0.02);
  return { paint, dark };
}

function mergeBoxes(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const list = geoms.map(g => g.toNonIndexed());
  let total = 0;
  for (const g of list) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
    g.dispose();
  }
  for (const g of geoms) g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

let wheelGeo: THREE.BufferGeometry | null = null;
function getWheelGeo(): THREE.BufferGeometry {
  if (!wheelGeo) {
    wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.32, 14);
    wheelGeo.rotateZ(Math.PI / 2);
  }
  return wheelGeo;
}

const darkMat = new THREE.MeshStandardMaterial({
  color: 0x14171c, roughness: 0.25, metalness: 0.4, envMapIntensity: 1.4
});
const tireMat = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.9 });

export function wheelOffsets(spec: CarSpec): Array<[number, number, number]> {
  const x = spec.wid / 2 - 0.12, zf = spec.len * 0.32, zr = -spec.len * 0.33;
  return [[-x, WHEEL_R, zf], [x, WHEEL_R, zf], [-x, WHEEL_R, zr], [x, WHEEL_R, zr]];
}

export function buildCar(spec: CarSpec, color: number): CarVisual {
  const group = new THREE.Group();
  const { paint, dark } = bodyBoxes(spec);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0.7, roughness: 0.32,
    clearcoat: 1.0, clearcoatRoughness: 0.06,
    envMapIntensity: 1.25
  });
  const bodyMesh = new THREE.Mesh(mergeBoxes(paint), paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  const darkMesh = new THREE.Mesh(mergeBoxes(dark), darkMat);
  darkMesh.castShadow = true;
  group.add(darkMesh);

  // light strips
  const ride = WHEEL_R * 0.9;
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff6df, emissive: 0xfff1c4, emissiveIntensity: 0.15, roughness: 0.3
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0x5e1014, emissive: 0xff2a22, emissiveIntensity: 0.25, roughness: 0.3
  });
  const lightGeo = new THREE.BoxGeometry(spec.wid * 0.22, 0.12, 0.06);
  for (const sgn of [-1, 1]) {
    const hl = new THREE.Mesh(lightGeo, headlightMat);
    hl.position.set(sgn * spec.wid * 0.32, ride + spec.hgt * 0.32, spec.len / 2 + 0.01);
    group.add(hl);
    const tl = new THREE.Mesh(lightGeo, taillightMat);
    tl.position.set(sgn * spec.wid * 0.32, ride + spec.hgt * 0.32, -spec.len / 2 - 0.01);
    group.add(tl);
  }

  const wheels: THREE.Mesh[] = [];
  for (const [x, y, z] of wheelOffsets(spec)) {
    const wm = new THREE.Mesh(getWheelGeo(), tireMat);
    wm.position.set(x, y, z);
    wm.castShadow = true;
    wheels.push(wm);
    group.add(wm);
  }

  return {
    group, paintMat, wheels, headlightMat, taillightMat, wheelRadius: WHEEL_R,
    dispose() {
      bodyMesh.geometry.dispose();
      darkMesh.geometry.dispose();
      lightGeo.dispose();
      paintMat.dispose();
      headlightMat.dispose();
      taillightMat.dispose();
    }
  };
}

/** Single vertex-colored geometry (paint = white, tintable via instanceColor). */
export function buildMergedCarGeometry(spec: CarSpec): THREE.BufferGeometry {
  const { paint, dark } = bodyBoxes(spec);
  const wheelG = getWheelGeo();
  const wheelGeoms = wheelOffsets(spec).map(([x, y, z]) => {
    const g = wheelG.clone();
    g.translate(x, y, z);
    return g;
  });

  const tag = (geoms: THREE.BufferGeometry[], r: number, gC: number, b: number) =>
    geoms.map(g => {
      const ni = g.toNonIndexed();
      g.dispose();
      const n = ni.getAttribute('position').count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([r, gC, b], i * 3);
      ni.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return ni;
    });

  const parts = [
    ...tag(paint, 1, 1, 1),
    ...tag(dark, 0.05, 0.06, 0.08),
    ...tag(wheelGeoms, 0.04, 0.04, 0.05)
  ];
  let total = 0;
  for (const g of parts) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    col.set(g.getAttribute('color').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

export function randomCarColor(seed: number, spec: CarSpec): number {
  return pick(mulberry32(seed), spec.palette);
}
