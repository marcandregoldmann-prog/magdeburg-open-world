import * as THREE from 'three';
import { CHUNK_SIZE } from '../../config/magdeburg';
import type { LoadedPBRTextureSet } from '../AssetManager';
import type { TerrainSampler } from './TerrainSampler';

export function createTerrainMaterial(grassTex: LoadedPBRTextureSet): THREE.MeshStandardMaterial {
  const map = grassTex.diffuse.clone();
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1 / 14, 1 / 14);
  map.needsUpdate = true;

  const normalMap = grassTex.normal.clone();
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(1 / 14, 1 / 14);
  normalMap.needsUpdate = true;

  const roughnessMap = grassTex.roughness.clone();
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1 / 14, 1 / 14);
  roughnessMap.needsUpdate = true;

  return new THREE.MeshStandardMaterial({
    name: 'MagdeburgTerrainPBR',
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
    vertexColors: true,
    envMapIntensity: 0.85,
  });
}

export function buildTerrainChunkGeometry(
  cx: number,
  cz: number,
  sampler: TerrainSampler
): THREE.BufferGeometry {
  const segs = 24;
  const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const originX = (cx + 0.5) * CHUNK_SIZE;
  const originZ = (cz + 0.5) * CHUNK_SIZE;

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  const parkCol = new THREE.Color(0x52753b);
  const urbanCol = new THREE.Color(0x6e6a61);
  const bankCol = new THREE.Color(0x7d7466);
  const riverBedCol = new THREE.Color(0x2b2c27);
  const tmpCol = new THREE.Color();

  const eps = 2.0;

  for (let i = 0; i < count; i++) {
    const wx = pos.getX(i) + originX;
    const wz = pos.getZ(i) + originZ;
    const wy = sampler.getTerrainHeight(wx, wz);

    pos.setXYZ(i, wx, wy, wz);
    uv.setXY(i, wx, wz);

    // Smooth analytic gradient normal across chunk boundaries (zero seams)
    const hx0 = sampler.getTerrainHeight(wx - eps, wz);
    const hx1 = sampler.getTerrainHeight(wx + eps, wz);
    const hz0 = sampler.getTerrainHeight(wx, wz - eps);
    const hz1 = sampler.getTerrainHeight(wx, wz + eps);
    const nx = hx0 - hx1;
    const ny = 2.0 * eps;
    const nz = hz0 - hz1;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / nLen, ny / nLen, nz / nLen);

    const waterDist = sampler.getSignedWaterDistance(wx, wz);
    if (waterDist < 0) {
      tmpCol.copy(riverBedCol);
    } else if (waterDist < 7.5) {
      const t = waterDist / 7.5;
      const baseLand = sampler.isPointInPark(wx, wz) ? parkCol : bankCol;
      tmpCol.copy(riverBedCol).lerp(baseLand, t);
    } else if (sampler.isPointInPark(wx, wz)) {
      tmpCol.copy(parkCol);
    } else {
      tmpCol.copy(urbanCol);
    }

    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}
