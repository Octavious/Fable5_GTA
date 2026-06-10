import * as THREE from 'three';
import { Grid, MapData, TILE_SIZE } from './MapFormat';
import { buildRoadsAndGround, RoadBuild } from './RoadMesh';
import { buildBuildings, BuildingsBuild } from './Buildings';
import { buildProps, PropsBuild, AABB } from './Props';
import { TrafficLights } from './TrafficLights';
import type { EnvPreset } from '../render/presets';

export interface City {
  grid: Grid;
  roads: RoadBuild;
  buildings: BuildingsBuild;
  props: PropsBuild;
  trafficLights: TrafficLights;
  /** all solid static boxes: buildings, parked cars, water tiles, map border */
  staticAABBs: AABB[];
  minimapLayer: HTMLCanvasElement;
  applyPreset(preset: EnvPreset): void;
  dispose(scene: THREE.Scene): void;
}

export function buildCity(map: MapData, scene: THREE.Scene): City {
  const grid = new Grid(map);
  const roads = buildRoadsAndGround(grid);
  const buildings = buildBuildings(grid);
  const props = buildProps(grid);
  const trafficLights = new TrafficLights(props.intersections, props.lenses);

  for (const m of roads.meshes) scene.add(m);
  for (const m of buildings.meshes) scene.add(m);
  for (const m of props.meshes) scene.add(m);

  const staticAABBs: AABB[] = [...buildings.colliders, ...props.parkedCarColliders];

  // water tiles are solid
  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      if (grid.at(c, r) === '~') {
        const { x, z } = grid.center(c, r);
        const h = TILE_SIZE / 2;
        staticAABBs.push({ minX: x - h, minZ: z - h, maxX: x + h, maxZ: z + h });
      }
    }
  }
  // map border walls (invisible)
  const w = (map.cols / 2) * TILE_SIZE, d = (map.rows / 2) * TILE_SIZE, t = 4;
  staticAABBs.push(
    { minX: -w - t, minZ: -d - t, maxX: w + t, maxZ: -d },
    { minX: -w - t, minZ: d, maxX: w + t, maxZ: d + t },
    { minX: -w - t, minZ: -d - t, maxX: -w, maxZ: d + t },
    { minX: w, minZ: -d - t, maxX: w + t, maxZ: d + t }
  );

  return {
    grid, roads, buildings, props, trafficLights,
    staticAABBs,
    minimapLayer: renderMinimapLayer(grid),
    applyPreset(preset: EnvPreset) {
      buildings.setWindowEmissive(preset.windowEmissive);
      props.setLampsOn(preset.lampsOn);
      roads.roadMaterial.roughness = preset.wetRoads ? 0.45 : 1.0;
      roads.roadMaterial.envMapIntensity = preset.wetRoads ? 1.1 : 0.4;
      roads.roadMaterial.needsUpdate = false;
    },
    dispose(sc: THREE.Scene) {
      for (const m of roads.meshes) sc.remove(m);
      for (const m of buildings.meshes) sc.remove(m);
      for (const m of props.meshes) sc.remove(m);
      roads.dispose();
      buildings.dispose();
      props.dispose();
    }
  };
}

/** Static minimap base layer: roads / water / parks. */
function renderMinimapLayer(grid: Grid): HTMLCanvasElement {
  const map = grid.map;
  const scale = 8;
  const canvas = document.createElement('canvas');
  canvas.width = map.cols * scale;
  canvas.height = map.rows * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#15181d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      const ch = grid.at(c, r);
      if (grid.isRoad(c, r)) ctx.fillStyle = '#5b6470';
      else if (ch === '~') ctx.fillStyle = '#1d3a4d';
      else if (ch === 'P' || ch === '.') ctx.fillStyle = '#26331f';
      else if (ch === 'B' || ch === 'b') ctx.fillStyle = '#30343b';
      else ctx.fillStyle = '#23262b';
      ctx.fillRect(c * scale, r * scale, scale, scale);
    }
  }
  return canvas;
}
