import * as THREE from 'three';
import { CHUNK_SIZE } from '../../config/magdeburg';
import type { AssetManager } from '../AssetManager';
import {
  buildBuildingsForChunk,
  type BuildingChunkMaterials,
} from './BuildingSynthesizer';
import { createFacadeMaterial, type FacadeUniforms } from './FacadeShader';
import { ringCentroid } from './GeometryUtils';
import {
  buildRoadNetworkForChunk,
  createRoadChunkMaterials,
  prepareRoadsAndTrams,
  type PreparedRoad,
  type PreparedTram,
  type RoadChunkMaterials,
} from './RoadNetworkBuilder';
import {
  buildPropsForChunk,
  createPropMaterials,
  createSharedPropGeometries,
  type PropMaterials,
  type SharedPropGeometries,
} from './StreetPropsInstancer';
import { buildTerrainChunkGeometry, createTerrainMaterial } from './TerrainBuilder';
import type { TerrainSampler } from './TerrainSampler';
import type { MagdeburgWorldData, WorldBuilding } from './WorldTypes';

interface ChunkBucket {
  cx: number;
  cz: number;
  buildings: WorldBuilding[];
  roads: PreparedRoad[];
  trams: PreparedTram[];
  trees: Array<[number, number]>;
  signals: Array<[number, number]>;
}

interface BuiltChunk {
  key: string;
  cx: number;
  cz: number;
  buildingCount: number;
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  instancedMeshes: THREE.InstancedMesh[];
}

function cloneTex(tex: THREE.Texture, repeatMeters: number): THREE.Texture {
  const c = tex.clone();
  c.wrapS = THREE.RepeatWrapping;
  c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(1 / repeatMeters, 1 / repeatMeters);
  c.needsUpdate = true;
  return c;
}

export class ChunkManager {
  readonly root = new THREE.Group();
  readonly totalIndexedChunks: number;
  readonly totalWorldBuildings: number;

  private readonly buckets = new Map<string, ChunkBucket>();
  private readonly loaded = new Map<string, BuiltChunk>();

  private readonly buildingMats: BuildingChunkMaterials;
  private readonly roadMats: RoadChunkMaterials;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly propMats: PropMaterials;
  private readonly propGeos: SharedPropGeometries;

  private readonly facadeUniforms: FacadeUniforms = { uNightFactor: { value: 0.24 } };
  private readonly windTimeUniform = { value: 0 };

  private chunkRadius = 3;
  private propDensity = 0.75;
  private unloadMargin = 1;
  private loadedBuildingsCount = 0;

  constructor(
    world: MagdeburgWorldData,
    private readonly sampler: TerrainSampler,
    assets: AssetManager,
    chunkRadius: number,
    propDensity: number,
    unloadMargin = 1
  ) {
    this.root.name = 'MagdeburgWorldChunks';
    this.totalWorldBuildings = world.buildings.length;
    this.chunkRadius = chunkRadius;
    this.propDensity = propDensity;
    this.unloadMargin = unloadMargin;

    const plasterTex = assets.getTextureSet('plaster');
    const brickTex = assets.getTextureSet('brick');
    const concreteTex = assets.getTextureSet('concrete');
    const roofTilesTex = assets.getTextureSet('roof_tiles');
    const roofSlateTex = assets.getTextureSet('roof_slate');
    const asphaltTex = assets.getTextureSet('asphalt');
    const pavementTex = assets.getTextureSet('pavement');
    const grassTex = assets.getTextureSet('grass');

    this.buildingMats = {
      facadeGruenderzeit: createFacadeMaterial('gruenderzeit', plasterTex, this.facadeUniforms),
      facadeAltstadt: createFacadeMaterial('altstadt', plasterTex, this.facadeUniforms),
      facadeBuckauBrick: createFacadeMaterial('buckau_brick', brickTex, this.facadeUniforms),
      trimSandstone: new THREE.MeshStandardMaterial({
        name: 'MagdeburgTrimSandstonePBR',
        map: cloneTex(concreteTex.diffuse, concreteTex.repeatMeters),
        normalMap: cloneTex(concreteTex.normal, concreteTex.repeatMeters),
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: cloneTex(concreteTex.roughness, concreteTex.repeatMeters),
        roughness: 0.85,
        metalness: 0.04,
        vertexColors: true,
        envMapIntensity: 0.9,
      }),
      roofClay: new THREE.MeshStandardMaterial({
        name: 'MagdeburgRoofClayPBR',
        map: cloneTex(roofTilesTex.diffuse, roofTilesTex.repeatMeters),
        normalMap: cloneTex(roofTilesTex.normal, roofTilesTex.repeatMeters),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: cloneTex(roofTilesTex.roughness, roofTilesTex.repeatMeters),
        roughness: 0.82,
        metalness: 0.04,
        vertexColors: true,
        envMapIntensity: 0.95,
      }),
      roofSlateFlat: new THREE.MeshStandardMaterial({
        name: 'MagdeburgRoofSlateBitumenPBR',
        map: cloneTex(roofSlateTex.diffuse, roofSlateTex.repeatMeters),
        normalMap: cloneTex(roofSlateTex.normal, roofSlateTex.repeatMeters),
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: cloneTex(roofSlateTex.roughness, roofSlateTex.repeatMeters),
        roughness: 0.76,
        metalness: 0.08,
        vertexColors: true,
        envMapIntensity: 1.0,
      }),
    };

    this.roadMats = createRoadChunkMaterials(asphaltTex, pavementTex, concreteTex);
    this.terrainMat = createTerrainMaterial(grassTex);
    this.propMats = createPropMaterials(this.windTimeUniform);
    this.propGeos = createSharedPropGeometries();

    this.indexWorld(world);
    this.totalIndexedChunks = this.buckets.size;
  }

  private getOrCreateBucket(cx: number, cz: number): ChunkBucket {
    const key = `${cx},${cz}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { cx, cz, buildings: [], roads: [], trams: [], trees: [], signals: [] };
      this.buckets.set(key, b);
    }
    return b;
  }

  private indexWorld(world: MagdeburgWorldData): void {
    const minCx = Math.floor(world.meta.bounds.minX / CHUNK_SIZE);
    const maxCx = Math.floor(world.meta.bounds.maxX / CHUNK_SIZE);
    const minCz = Math.floor(world.meta.bounds.minZ / CHUNK_SIZE);
    const maxCz = Math.floor(world.meta.bounds.maxZ / CHUNK_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        this.getOrCreateBucket(cx, cz);
      }
    }

    // Buildings assigned by footprint centroid
    for (const b of world.buildings) {
      const [bx, bz] = ringCentroid(b.p);
      const cx = Math.floor(bx / CHUNK_SIZE);
      const cz = Math.floor(bz / CHUNK_SIZE);
      this.getOrCreateBucket(cx, cz).buildings.push(b);
    }

    // Roads & Trams pre-elevated and registered into every overlapped chunk AABB
    const { roads, trams } = prepareRoadsAndTrams(world.roads, world.trams, this.sampler);
    for (const r of roads) {
      let rMinX = Infinity;
      let rMaxX = -Infinity;
      let rMinZ = Infinity;
      let rMaxZ = -Infinity;
      for (const p of r.pts) {
        if (p.x < rMinX) rMinX = p.x;
        if (p.x > rMaxX) rMaxX = p.x;
        if (p.z < rMinZ) rMinZ = p.z;
        if (p.z > rMaxZ) rMaxZ = p.z;
      }
      const c0x = Math.floor((rMinX - 8) / CHUNK_SIZE);
      const c1x = Math.floor((rMaxX + 8) / CHUNK_SIZE);
      const c0z = Math.floor((rMinZ - 8) / CHUNK_SIZE);
      const c1z = Math.floor((rMaxZ + 8) / CHUNK_SIZE);
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let cz = c0z; cz <= c1z; cz++) {
          this.getOrCreateBucket(cx, cz).roads.push(r);
        }
      }
    }

    for (const t of trams) {
      let tMinX = Infinity;
      let tMaxX = -Infinity;
      let tMinZ = Infinity;
      let tMaxZ = -Infinity;
      for (const p of t.pts) {
        if (p.x < tMinX) tMinX = p.x;
        if (p.x > tMaxX) tMaxX = p.x;
        if (p.z < tMinZ) tMinZ = p.z;
        if (p.z > tMaxZ) tMaxZ = p.z;
      }
      const c0x = Math.floor((tMinX - 2) / CHUNK_SIZE);
      const c1x = Math.floor((tMaxX + 2) / CHUNK_SIZE);
      const c0z = Math.floor((tMinZ - 2) / CHUNK_SIZE);
      const c1z = Math.floor((tMaxZ + 2) / CHUNK_SIZE);
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let cz = c0z; cz <= c1z; cz++) {
          this.getOrCreateBucket(cx, cz).trams.push(t);
        }
      }
    }

    for (let i = 0; i < world.trees.length; i += 2) {
      const tx = world.trees[i];
      const tz = world.trees[i + 1];
      this.getOrCreateBucket(Math.floor(tx / CHUNK_SIZE), Math.floor(tz / CHUNK_SIZE)).trees.push([
        tx,
        tz,
      ]);
    }

    for (let i = 0; i < world.signals.length; i += 2) {
      const sx = world.signals[i];
      const sz = world.signals[i + 1];
      this.getOrCreateBucket(Math.floor(sx / CHUNK_SIZE), Math.floor(sz / CHUNK_SIZE)).signals.push([
        sx,
        sz,
      ]);
    }
  }

  setStreamingConfig(chunkRadius: number, propDensity: number): void {
    const densityChanged = Math.abs(this.propDensity - propDensity) > 0.05;
    this.chunkRadius = chunkRadius;
    this.propDensity = propDensity;
    if (densityChanged) {
      // Clear loaded chunks so next update rebuilds at new prop density smoothly
      for (const key of Array.from(this.loaded.keys())) {
        this.unloadChunk(key);
      }
    }
  }

  /**
   * Synchronously pre-builds the immediate chunks around a focus point during loading.
   */
  prewarmAround(x: number, z: number, radius = 1): void {
    const centerCx = Math.floor(x / CHUNK_SIZE);
    const centerCz = Math.floor(z / CHUNK_SIZE);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const key = `${centerCx + dx},${centerCz + dz}`;
        if (!this.loaded.has(key) && this.buckets.has(key)) {
          this.buildChunk(key);
        }
      }
    }
  }

  update(elapsedSec: number, focusX: number, focusZ: number, maxBuildsPerFrame = 2): void {
    this.windTimeUniform.value = elapsedSec;

    const centerCx = Math.floor(focusX / CHUNK_SIZE);
    const centerCz = Math.floor(focusZ / CHUNK_SIZE);

    // 1. Unload distant chunks beyond radius + margin
    const unloadLimit = this.chunkRadius + this.unloadMargin;
    for (const [key, chunk] of this.loaded.entries()) {
      if (Math.abs(chunk.cx - centerCx) > unloadLimit || Math.abs(chunk.cz - centerCz) > unloadLimit) {
        this.unloadChunk(key);
      }
    }

    // 2. Collect missing chunks within radius sorted nearest-first
    const pending: Array<{ key: string; distSq: number }> = [];
    for (let dx = -this.chunkRadius; dx <= this.chunkRadius; dx++) {
      for (let dz = -this.chunkRadius; dz <= this.chunkRadius; dz++) {
        if (dx * dx + dz * dz > (this.chunkRadius + 0.5) * (this.chunkRadius + 0.5)) continue;
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        if (!this.loaded.has(key) && this.buckets.has(key)) {
          pending.push({ key, distSq: dx * dx + dz * dz });
        }
      }
    }

    pending.sort((a, b) => a.distSq - b.distSq);

    const count = Math.min(maxBuildsPerFrame, pending.length);
    for (let i = 0; i < count; i++) {
      this.buildChunk(pending[i].key);
    }
  }

  get activeChunkCount(): number {
    return this.loaded.size;
  }

  get activeBuildingCount(): number {
    return this.loadedBuildingsCount;
  }

  private buildChunk(key: string): void {
    const bucket = this.buckets.get(key);
    if (!bucket) return;

    const group = new THREE.Group();
    group.name = `Chunk_${key}`;
    const geometries: THREE.BufferGeometry[] = [];
    const instancedMeshes: THREE.InstancedMesh[] = [];

    const addMesh = (
      geo: THREE.BufferGeometry | null,
      mat: THREE.Material,
      castShadow: boolean,
      receiveShadow: boolean
    ) => {
      if (!geo) return;
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.frustumCulled = true;
      group.add(mesh);
      geometries.push(geo);
    };

    // 1. Terrain mesh
    const terrainGeo = buildTerrainChunkGeometry(bucket.cx, bucket.cz, this.sampler);
    addMesh(terrainGeo, this.terrainMat, false, true);

    // 2. Road network, sidewalks, tram rails, bridge decks
    const roads = buildRoadNetworkForChunk(
      bucket.cx,
      bucket.cz,
      CHUNK_SIZE,
      bucket.roads,
      bucket.trams,
      this.sampler
    );
    addMesh(roads.asphalt, this.roadMats.asphalt, false, true);
    addMesh(roads.sidewalk, this.roadMats.sidewalk, false, true);
    addMesh(roads.tramRail, this.roadMats.tramRail, false, true);
    addMesh(roads.bridgeConcrete, this.roadMats.bridgeConcrete, true, true);

    // 3. Buildings (6 merged PBR buckets per chunk)
    if (bucket.buildings.length > 0) {
      const bGeos = buildBuildingsForChunk(bucket.buildings, this.sampler);
      addMesh(bGeos.gruenderzeit, this.buildingMats.facadeGruenderzeit, true, true);
      addMesh(bGeos.altstadt, this.buildingMats.facadeAltstadt, true, true);
      addMesh(bGeos.buckauBrick, this.buildingMats.facadeBuckauBrick, true, true);
      addMesh(bGeos.trim, this.buildingMats.trimSandstone, true, true);
      addMesh(bGeos.roofClay, this.buildingMats.roofClay, true, true);
      addMesh(bGeos.roofSlate, this.buildingMats.roofSlateFlat, true, true);
    }

    // 4. Instanced props (Trees, Streetlamps, Traffic signals)
    const propGroup = buildPropsForChunk(
      bucket.cx,
      bucket.cz,
      bucket.trees,
      bucket.signals,
      bucket.roads,
      this.sampler,
      this.propMats,
      this.propGeos,
      this.propDensity
    );
    propGroup.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        instancedMeshes.push(obj as THREE.InstancedMesh);
      }
    });
    group.add(propGroup);

    const buildingCount = bucket.buildings.length;
    this.loadedBuildingsCount += buildingCount;
    this.root.add(group);
    this.loaded.set(key, {
      key,
      cx: bucket.cx,
      cz: bucket.cz,
      buildingCount,
      group,
      geometries,
      instancedMeshes,
    });
  }

  private unloadChunk(key: string): void {
    const chunk = this.loaded.get(key);
    if (!chunk) return;
    this.loadedBuildingsCount = Math.max(0, this.loadedBuildingsCount - chunk.buildingCount);
    this.root.remove(chunk.group);
    for (const geo of chunk.geometries) {
      geo.dispose();
    }
    for (const im of chunk.instancedMeshes) {
      im.dispose();
    }
    this.loaded.delete(key);
  }

  dispose(): void {
    for (const key of Array.from(this.loaded.keys())) {
      this.unloadChunk(key);
    }
    Object.values(this.buildingMats).forEach((m) => m.dispose());
    Object.values(this.roadMats).forEach((m) => m.dispose());
    this.terrainMat.dispose();
    Object.values(this.propMats).forEach((m) => m.dispose());
    Object.values(this.propGeos).forEach((g) => g.dispose());
  }
}
