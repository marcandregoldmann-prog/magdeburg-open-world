import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { XZPoint } from './WorldTypes';

/**
 * Ensures any BufferGeometry is non-indexed and contains identical attribute layouts
 * before passing into mergeGeometries(), preventing null merges or WebGL attribute mismatches.
 */
export function normalizeForMerge(
  geometry: THREE.BufferGeometry,
  buildingMeta?: [number, number, number, number]
): THREE.BufferGeometry {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = geo.getAttribute('position');
  const vertCount = posAttr.count;

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }

  if (!geo.getAttribute('uv')) {
    const uvs = new Float32Array(vertCount * 2);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }

  if (!geo.getAttribute('color')) {
    const cols = new Float32Array(vertCount * 3);
    cols.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }

  if (buildingMeta) {
    if (!geo.getAttribute('aBuildingMeta')) {
      const metaArr = new Float32Array(vertCount * 4);
      for (let i = 0; i < vertCount; i++) {
        const o = i * 4;
        metaArr[o] = buildingMeta[0];
        metaArr[o + 1] = buildingMeta[1];
        metaArr[o + 2] = buildingMeta[2];
        metaArr[o + 3] = buildingMeta[3];
      }
      geo.setAttribute('aBuildingMeta', new THREE.BufferAttribute(metaArr, 4));
    }
  } else if (geo.getAttribute('aBuildingMeta')) {
    geo.deleteAttribute('aBuildingMeta');
  }

  // Strip tangent or extra attributes so all buckets match strictly
  for (const key of Object.keys(geo.attributes)) {
    if (
      key !== 'position' &&
      key !== 'normal' &&
      key !== 'uv' &&
      key !== 'color' &&
      key !== 'aBuildingMeta'
    ) {
      geo.deleteAttribute(key);
    }
  }

  return geo;
}

export function safeMergeGeometries(
  geos: THREE.BufferGeometry[],
  buildingMetaDefault?: [number, number, number, number]
): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const prepared = geos.map((g) => normalizeForMerge(g, buildingMetaDefault));
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) {
    g.dispose();
  }
  return merged;
}

export function ringAreaSigned(ring: XZPoint[]): number {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % n];
    area += x1 * z2 - x2 * z1;
  }
  return area * 0.5;
}

export function ringCentroid(ring: XZPoint[]): [number, number] {
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < ring.length; i++) {
    sx += ring[i][0];
    sz += ring[i][1];
  }
  return [sx / ring.length, sz / ring.length];
}

export function deterministicHash(id: number): number {
  let x = (id ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
