import * as THREE from 'three';
import { deterministicHash, ringAreaSigned, ringCentroid, safeMergeGeometries } from './GeometryUtils';
import type { TerrainSampler } from './TerrainSampler';
import type { WorldBuilding, XZPoint } from './WorldTypes';

export interface BuildingChunkMaterials {
  facadeGruenderzeit: THREE.MeshStandardMaterial;
  facadeAltstadt: THREE.MeshStandardMaterial;
  facadeBuckauBrick: THREE.MeshStandardMaterial;
  trimSandstone: THREE.MeshStandardMaterial;
  roofClay: THREE.MeshStandardMaterial;
  roofSlateFlat: THREE.MeshStandardMaterial;
}

interface BuildingMeshBuckets {
  gruenderzeit: THREE.BufferGeometry[];
  altstadt: THREE.BufferGeometry[];
  buckauBrick: THREE.BufferGeometry[];
  trim: THREE.BufferGeometry[];
  roofClay: THREE.BufferGeometry[];
  roofSlate: THREE.BufferGeometry[];
}

function ensureCWinXZ(ring: XZPoint[]): XZPoint[] {
  const area = ringAreaSigned(ring);
  return area >= 0 ? ring : ring.slice().reverse();
}

function hexToColor(hex: string | undefined, fallback: number): THREE.Color {
  const c = new THREE.Color();
  if (hex) {
    try {
      c.set(hex);
      return c;
    } catch {
      // fall through
    }
  }
  c.setHex(fallback);
  return c;
}

function pickBuildingPaletteColor(b: WorldBuilding, seed: number): THREE.Color {
  if (b.bc) {
    const col = hexToColor(b.bc, 0xd8cbb8);
    col.lerp(new THREE.Color(0xffffff), 0.12);
    return col;
  }
  if (b.s === 1) {
    // Gründerzeit (Hasselbachplatz / Stadtfeld): warm ochre, cream, pastel rose, sage, sandstone
    const palette = [0xdfd0b4, 0xe7dac2, 0xd4b68c, 0xcab99f, 0xdabcae, 0xd5d2c4, 0xc5c9bc];
    return new THREE.Color(palette[Math.floor(seed * palette.length) % palette.length]);
  }
  if (b.s === 2) {
    // Buckau brick / industrial
    const palette = [0xa85e49, 0x995341, 0xb87556, 0x8a4d3f, 0xc49c7b];
    return new THREE.Color(palette[Math.floor(seed * palette.length) % palette.length]);
  }
  if (b.s === 4) {
    // Modern / B71 corridor
    const palette = [0xc9cdd2, 0xb8bfc7, 0xd8d8d4, 0x9ea5ad];
    return new THREE.Color(palette[Math.floor(seed * palette.length) % palette.length]);
  }
  // Altstadt / Breiter Weg mix
  const palette = [0xe4dccb, 0xd6cab6, 0xcac6be, 0xded3be, 0xc2b8a8, 0xd8c3aa];
  return new THREE.Color(palette[Math.floor(seed * palette.length) % palette.length]);
}

function pickRoofColor(b: WorldBuilding, seed: number): THREE.Color {
  if (b.rc) return hexToColor(b.rc, 0x8e4838);
  if (b.r === 0 || b.r === 3) {
    const slate = [0x50555d, 0x5d6169, 0x454a52, 0x676b72];
    return new THREE.Color(slate[Math.floor(seed * slate.length) % slate.length]);
  }
  const clay = [0x9b4b38, 0x8c4132, 0xad5840, 0x763b30];
  return new THREE.Color(clay[Math.floor(seed * clay.length) % clay.length]);
}

function makeRawGeometry(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  meta?: [number, number, number, number]
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (meta) {
    const count = positions.length / 3;
    const mArr = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      mArr[o] = meta[0];
      mArr[o + 1] = meta[1];
      mArr[o + 2] = meta[2];
      mArr[o + 3] = meta[3];
    }
    geo.setAttribute('aBuildingMeta', new THREE.BufferAttribute(mArr, 4));
  }
  return geo;
}

function pushTri(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  ua: number,
  va: number,
  ub: number,
  vb: number,
  uc: number,
  vc: number,
  col: THREE.Color
): void {
  positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  uvs.push(ua, va, ub, vb, uc, vc);
  colors.push(col.r, col.g, col.b, col.r, col.g, col.b, col.r, col.g, col.b);
}

/**
 * Outsets (dist > 0) or insets (dist < 0) a CW-in-XZ polygon ring cleanly with miter clamping.
 */
function offsetRingXZ(ring: XZPoint[], dist: number): XZPoint[] {
  const n = ring.length;
  const out: XZPoint[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const curr = ring[i];
    const next = ring[(i + 1) % n];

    let e1x = curr[0] - prev[0];
    let e1z = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1z) || 1;
    e1x /= l1;
    e1z /= l1;

    let e2x = next[0] - curr[0];
    let e2z = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2z) || 1;
    e2x /= l2;
    e2z /= l2;

    // Outward normals for CW-in-XZ edges: (dz, -dx)
    const n1x = e1z;
    const n1z = -e1x;
    const n2x = e2z;
    const n2z = -e2x;

    let bx = n1x + n2x;
    let bz = n1z + n2z;
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-4) {
      out.push([curr[0] + n1x * dist, curr[1] + n1z * dist]);
    } else {
      bx /= bl;
      bz /= bl;
      const dot = bx * n1x + bz * n1z;
      const scale = Math.max(-2.2, Math.min(2.2, 1 / Math.max(0.35, dot)));
      out.push([curr[0] + bx * dist * scale, curr[1] + bz * dist * scale]);
    }
  }
  return out;
}

/**
 * Extrudes vertical walls around a ring between y0 and y1 with metric UVs.
 * outwardSign = +1 for outer CW ring, -1 for inner hole ring.
 */
function buildWallRing(
  ring: XZPoint[],
  y0: number,
  y1: number,
  col: THREE.Color,
  uvVOffset: number,
  outwardSign = 1,
  meta?: [number, number, number, number]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  let runDist = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.05) continue;

    const nx = (dz / segLen) * outwardSign;
    const nz = (-dx / segLen) * outwardSign;

    const u0 = runDist;
    const u1 = runDist + segLen;
    const v0 = uvVOffset;
    const v1 = uvVOffset + (y1 - y0);

    if (outwardSign > 0) {
      pushTri(
        positions, normals, uvs, colors,
        a[0], y0, a[1],
        a[0], y1, a[1],
        b[0], y1, b[1],
        nx, 0, nz,
        u0, v0, u0, v1, u1, v1,
        col
      );
      pushTri(
        positions, normals, uvs, colors,
        a[0], y0, a[1],
        b[0], y1, b[1],
        b[0], y0, b[1],
        nx, 0, nz,
        u0, v0, u1, v1, u1, v0,
        col
      );
    } else {
      pushTri(
        positions, normals, uvs, colors,
        a[0], y0, a[1],
        b[0], y1, b[1],
        a[0], y1, a[1],
        nx, 0, nz,
        u0, v0, u1, v1, u0, v1,
        col
      );
      pushTri(
        positions, normals, uvs, colors,
        a[0], y0, a[1],
        b[0], y0, b[1],
        b[0], y1, b[1],
        nx, 0, nz,
        u0, v0, u1, v0, u1, v1,
        col
      );
    }
    runDist += segLen;
  }

  return makeRawGeometry(positions, normals, uvs, colors, meta);
}

/**
 * Triangulates a horizontal polygon cap at height y with guaranteed +Y normal.
 */
function buildHorizontalCap(
  outerRing: XZPoint[],
  holes: XZPoint[][] | undefined,
  y: number,
  col: THREE.Color,
  upward = true
): THREE.BufferGeometry {
  const contour = outerRing.map((p) => new THREE.Vector2(p[0], p[1]));
  const holeVecs = (holes || []).map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
  const allPts = [...contour];
  for (const hv of holeVecs) allPts.push(...hv);

  const tris = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const ny = upward ? 1 : -1;

  for (let i = 0; i < tris.length; i++) {
    const [ia, ib, ic] = tris[i];
    const p0 = allPts[ia];
    let p1 = allPts[ib];
    let p2 = allPts[ic];

    // Cross in XZ: (p1.x-p0.x)*(p2.y-p0.y) - (p1.y-p0.y)*(p2.x-p0.x)
    // For +Y normal in Three.js, (p1-p0) x (p2-p0) has Y = -(dx1*dz2 - dz1*dx2) > 0 => cross2d < 0
    const cross2d = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if ((upward && cross2d > 0) || (!upward && cross2d < 0)) {
      const tmp = p1;
      p1 = p2;
      p2 = tmp;
    }

    pushTri(
      positions, normals, uvs, colors,
      p0.x, y, p0.y,
      p1.x, y, p1.y,
      p2.x, y, p2.y,
      0, ny, 0,
      p0.x, p0.y, p1.x, p1.y, p2.x, p2.y,
      col
    );
  }

  return makeRawGeometry(positions, normals, uvs, colors);
}

/**
 * Computes minimum-area oriented bounding box in XZ plane for roof ridge alignment.
 */
function computeOBB(ring: XZPoint[]) {
  let bestArea = Infinity;
  let bestAngle = 0;
  let bestMinU = 0;
  let bestMaxU = 0;
  let bestMinV = 0;
  let bestMaxV = 0;

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let k = 0; k < ring.length; k++) {
      const x = ring[k][0];
      const z = ring[k][1];
      const u = x * cos - z * sin;
      const v = x * sin + z * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      bestAngle = angle;
      bestMinU = minU;
      bestMaxU = maxU;
      bestMinV = minV;
      bestMaxV = maxV;
    }
  }

  let length = bestMaxU - bestMinU;
  let width = bestMaxV - bestMinV;
  let angle = bestAngle;
  let minU = bestMinU;
  let maxU = bestMaxU;
  let minV = bestMinV;
  let maxV = bestMaxV;

  // Align U axis with longest dimension (ridge direction)
  if (width > length) {
    angle += Math.PI * 0.5;
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    minU = Infinity;
    maxU = -Infinity;
    minV = Infinity;
    maxV = -Infinity;
    for (let k = 0; k < ring.length; k++) {
      const u = ring[k][0] * cos - ring[k][1] * sin;
      const v = ring[k][0] * sin + ring[k][1] * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    length = maxU - minU;
    width = maxV - minV;
  }

  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const toWorld = (u: number, v: number): [number, number] => [
    u * cosA - v * sinA,
    u * sinA + v * cosA,
  ];

  return {
    area: bestArea,
    length,
    width,
    minU,
    maxU,
    minV,
    maxV,
    toWorld,
  };
}

function pushOrientedQuad(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  col: THREE.Color
): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  if (ny < 0) {
    // Flip winding so normal faces skyward
    pushOrientedTri(positions, normals, uvs, colors, p0, p2, p1, col);
    pushOrientedTri(positions, normals, uvs, colors, p0, p3, p2, col);
    return;
  }
  const wLen = Math.hypot(ux, uy, uz);
  const hLen = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
  pushTri(
    positions, normals, uvs, colors,
    p0[0], p0[1], p0[2],
    p1[0], p1[1], p1[2],
    p2[0], p2[1], p2[2],
    nx, ny, nz,
    0, 0, wLen, 0, wLen, hLen,
    col
  );
  pushTri(
    positions, normals, uvs, colors,
    p0[0], p0[1], p0[2],
    p2[0], p2[1], p2[2],
    p3[0], p3[1], p3[2],
    nx, ny, nz,
    0, 0, wLen, hLen, 0, hLen,
    col
  );
}

function pushOrientedTri(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  col: THREE.Color,
  enforceUpward = false
): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  if (enforceUpward && ny < 0) {
    pushOrientedTri(positions, normals, uvs, colors, p0, p2, p1, col, false);
    return;
  }

  const w = Math.hypot(ux, uy, uz);
  const h = Math.hypot(vx, vy, vz);
  pushTri(
    positions, normals, uvs, colors,
    p0[0], p0[1], p0[2],
    p1[0], p1[1], p1[2],
    p2[0], p2[1], p2[2],
    nx, ny, nz,
    0, 0, w, 0, w * 0.5, h,
    col
  );
}

/**
 * Generates authentic sloped mansard skirt (for arbitrary footprints) or gabled/hipped OBB roofs.
 */
function buildRoofGeometry(
  outerRing: XZPoint[],
  holes: XZPoint[][] | undefined,
  eaveY: number,
  buildingHeight: number,
  roofType: number,
  roofCol: THREE.Color,
  gableWallCol: THREE.Color,
  seed: number,
  buckets: BuildingMeshBuckets
): void {
  const polyArea = Math.abs(ringAreaSigned(outerRing));
  const obb = computeOBB(outerRing);
  const rectangularity = polyArea / Math.max(1, obb.area);
  const [cx, cz] = ringCentroid(outerRing);

  // Small/flat structures or flat roofs: parapet + recessed deck + rooftop detail box
  if (roofType === 0 || buildingHeight < 4.5) {
    const deckY = eaveY - 0.35;
    buckets.roofSlate.push(buildHorizontalCap(outerRing, holes, deckY, roofCol, true));
    // Raised rooftop parapet rim
    const outerRim = offsetRingXZ(outerRing, 0.25);
    buckets.trim.push(buildWallRing(outerRim, eaveY - 0.15, eaveY + 0.45, new THREE.Color(0xcbc2b4), 0, 1));
    buckets.trim.push(buildHorizontalCap(outerRim, [outerRing.slice().reverse()], eaveY + 0.45, new THREE.Color(0xbdb4a6), true));

    // Mechanical penthouse / HVAC box on larger flat buildings
    if (polyArea > 260 && buildingHeight > 9) {
      const boxW = Math.min(5.5, obb.length * 0.24);
      const boxD = Math.min(4.2, obb.width * 0.24);
      const boxH = 1.6 + seed * 1.1;
      const box = new THREE.BoxGeometry(boxW, boxH, boxD);
      box.translate(cx, deckY + boxH * 0.5, cz);
      const colAttr = new Float32Array(box.attributes.position.count * 3);
      for (let i = 0; i < box.attributes.position.count; i++) {
        colAttr[i * 3] = 0.62;
        colAttr[i * 3 + 1] = 0.63;
        colAttr[i * 3 + 2] = 0.65;
      }
      box.setAttribute('color', new THREE.BufferAttribute(colAttr, 3));
      buckets.trim.push(box);
    }
    return;
  }

  // True OBB Gabled / Hipped / Pyramidal roofs for rectangular-ish buildings
  if (rectangularity > 0.74 && !holes && obb.width >= 3.5 && obb.width <= 28 && (roofType === 1 || roofType === 2 || roofType === 4)) {
    const pad = 0.38;
    const minU = obb.minU - pad;
    const maxU = obb.maxU + pad;
    const minV = obb.minV - pad;
    const maxV = obb.maxV + pad;
    const midV = (minV + maxV) * 0.5;
    const ridgeH = Math.min(5.2, Math.max(2.1, obb.width * 0.34));
    const ridgeY = eaveY + ridgeH;

    const c0 = obb.toWorld(minU, minV);
    const c1 = obb.toWorld(maxU, minV);
    const c2 = obb.toWorld(maxU, maxV);
    const c3 = obb.toWorld(minU, maxV);

    const p0: [number, number, number] = [c0[0], eaveY, c0[1]];
    const p1: [number, number, number] = [c1[0], eaveY, c1[1]];
    const p2: [number, number, number] = [c2[0], eaveY, c2[1]];
    const p3: [number, number, number] = [c3[0], eaveY, c3[1]];

    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];

    if (roofType === 4 || obb.length < obb.width * 1.2) {
      // Pyramidal roof
      const midU = (minU + maxU) * 0.5;
      const apexXZ = obb.toWorld(midU, midV);
      const apex: [number, number, number] = [apexXZ[0], ridgeY + 0.6, apexXZ[1]];
      pushOrientedTri(pos, nor, uv, col, p0, p1, apex, roofCol, true);
      pushOrientedTri(pos, nor, uv, col, p1, p2, apex, roofCol, true);
      pushOrientedTri(pos, nor, uv, col, p2, p3, apex, roofCol, true);
      pushOrientedTri(pos, nor, uv, col, p3, p0, apex, roofCol, true);
    } else if (roofType === 2) {
      // Hipped roof
      const hipInset = Math.min((maxU - minU) * 0.34, (maxV - minV) * 0.52);
      const rA = obb.toWorld(minU + hipInset, midV);
      const rB = obb.toWorld(maxU - hipInset, midV);
      const ra3: [number, number, number] = [rA[0], ridgeY, rA[1]];
      const rb3: [number, number, number] = [rB[0], ridgeY, rB[1]];
      pushOrientedQuad(pos, nor, uv, col, p0, p1, rb3, ra3, roofCol);
      pushOrientedQuad(pos, nor, uv, col, p2, p3, ra3, rb3, roofCol);
      pushOrientedTri(pos, nor, uv, col, p1, p2, rb3, roofCol, true);
      pushOrientedTri(pos, nor, uv, col, p3, p0, ra3, roofCol, true);
    } else {
      // Gabled roof + gable end walls
      const rA = obb.toWorld(minU, midV);
      const rB = obb.toWorld(maxU, midV);
      const ra3: [number, number, number] = [rA[0], ridgeY, rA[1]];
      const rb3: [number, number, number] = [rB[0], ridgeY, rB[1]];
      pushOrientedQuad(pos, nor, uv, col, p0, p1, rb3, ra3, roofCol);
      pushOrientedQuad(pos, nor, uv, col, p2, p3, ra3, rb3, roofCol);

      // Gable triangles facing outward
      const gPos: number[] = [];
      const gNor: number[] = [];
      const gUv: number[] = [];
      const gCol: number[] = [];
      const nA = obb.toWorld(minU - 1, midV);
      const nB = obb.toWorld(maxU + 1, midV);
      const dirAx = nA[0] - rA[0];
      const dirAz = nA[1] - rA[1];
      const dAL = Math.hypot(dirAx, dirAz) || 1;
      pushTri(
        gPos, gNor, gUv, gCol,
        p3[0], p3[1], p3[2],
        p0[0], p0[1], p0[2],
        ra3[0], ra3[1], ra3[2],
        dirAx / dAL, 0, dirAz / dAL,
        0, 0, obb.width, 0, obb.width * 0.5, ridgeH,
        gableWallCol
      );
      const dirBx = nB[0] - rB[0];
      const dirBz = nB[1] - rB[1];
      const dBL = Math.hypot(dirBx, dirBz) || 1;
      pushTri(
        gPos, gNor, gUv, gCol,
        p1[0], p1[1], p1[2],
        p2[0], p2[1], p2[2],
        rb3[0], rb3[1], rb3[2],
        dirBx / dBL, 0, dirBz / dBL,
        0, 0, obb.width, 0, obb.width * 0.5, ridgeH,
        gableWallCol
      );
      buckets.trim.push(makeRawGeometry(gPos, gNor, gUv, gCol));
    }

    // Small brick chimney accent
    if (seed > 0.35) {
      const chXZ = obb.toWorld(minU + (maxU - minU) * (0.28 + seed * 0.4), midV - obb.width * 0.14);
      const ch = new THREE.BoxGeometry(0.65, ridgeH * 0.85 + 1.1, 0.65);
      ch.translate(chXZ[0], eaveY + ridgeH * 0.55, chXZ[1]);
      const cArr = new Float32Array(ch.attributes.position.count * 3);
      for (let i = 0; i < ch.attributes.position.count; i++) {
        cArr[i * 3] = 0.58;
        cArr[i * 3 + 1] = 0.32;
        cArr[i * 3 + 2] = 0.26;
      }
      ch.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
      buckets.trim.push(ch);
    }

    buckets.roofClay.push(makeRawGeometry(pos, nor, uv, col));
    return;
  }

  // Authentic Mansard / Sloped Skirt Roof for Gründerzeit blocks, L-shapes, and courtyard rings
  const eaveRing = offsetRingXZ(outerRing, 0.34);
  const insetDist = Math.min(2.1, Math.max(1.0, obb.width * 0.16));
  const crownRing = offsetRingXZ(outerRing, -insetDist);
  const mansardH = Math.min(3.4, Math.max(2.1, buildingHeight * 0.19));
  const crownY = eaveY + mansardH;

  // Verify crown ring didn't invert on thin wings
  const crownArea = ringAreaSigned(crownRing);
  if (crownArea > 4) {
    const sPos: number[] = [];
    const sNor: number[] = [];
    const sUv: number[] = [];
    const sCol: number[] = [];
    const n = eaveRing.length;
    for (let i = 0; i < n; i++) {
      const a0 = eaveRing[i];
      const b0 = eaveRing[(i + 1) % n];
      const a1 = crownRing[i];
      const b1 = crownRing[(i + 1) % n];
      pushOrientedQuad(
        sPos, sNor, sUv, sCol,
        [a0[0], eaveY, a0[1]],
        [b0[0], eaveY, b0[1]],
        [b1[0], crownY, b1[1]],
        [a1[0], crownY, a1[1]],
        roofCol
      );
    }
    if (roofType === 3) {
      buckets.roofSlate.push(makeRawGeometry(sPos, sNor, sUv, sCol));
      buckets.roofSlate.push(buildHorizontalCap(crownRing, holes, crownY, roofCol, true));
    } else {
      buckets.roofClay.push(makeRawGeometry(sPos, sNor, sUv, sCol));
      buckets.roofClay.push(buildHorizontalCap(crownRing, holes, crownY, roofCol, true));
    }
  } else {
    buckets.roofSlate.push(buildHorizontalCap(eaveRing, holes, eaveY + 0.1, roofCol, true));
  }
}

export function buildBuildingsForChunk(
  buildings: WorldBuilding[],
  sampler: TerrainSampler
): Record<keyof BuildingMeshBuckets, THREE.BufferGeometry | null> {
  const buckets: BuildingMeshBuckets = {
    gruenderzeit: [],
    altstadt: [],
    buckauBrick: [],
    trim: [],
    roofClay: [],
    roofSlate: [],
  };

  const plinthColor = new THREE.Color(0x9a9184);
  const corniceColor = new THREE.Color(0xcfc5b4);

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const outer = ensureCWinXZ(b.p);
    const holes = b.ho?.map((h) => (ringAreaSigned(h) <= 0 ? h : h.slice().reverse()));

    // Ground contact anchored to lowest corner terrain minus deep 2.5m foundation skirt
    let minTerrainY = Infinity;
    let maxTerrainY = -Infinity;
    for (let k = 0; k < outer.length; k++) {
      const y = sampler.getSurfaceHeight(outer[k][0], outer[k][1]);
      if (y < minTerrainY) minTerrainY = y;
      if (y > maxTerrainY) maxTerrainY = y;
    }

    const baseFoundationY = minTerrainY - 2.6;
    const minHeightOffset = b.mh || 0;
    const plinthTopY = maxTerrainY + (b.h > 6 ? 1.15 : 0.45) + minHeightOffset;
    const topWallY = maxTerrainY + b.h;
    const shaftHeight = Math.max(2.2, topWallY - plinthTopY);

    const seed = deterministicHash(b.id);
    const floorH = b.s === 1 ? 3.55 : b.s === 2 ? 3.7 : 3.25;
    const meta: [number, number, number, number] = [seed, b.s, floorH, shaftHeight];

    const wallCol = pickBuildingPaletteColor(b, seed);
    const roofCol = pickRoofColor(b, seed);

    // 1. Stone foundation / ground plinth (slightly outset +0.10m)
    const plinthRing = offsetRingXZ(outer, 0.1);
    buckets.trim.push(buildWallRing(plinthRing, baseFoundationY, plinthTopY, plinthColor, 0, 1));
    if (b.h > 7) {
      // Top cap of plinth lip
      buckets.trim.push(buildHorizontalCap(plinthRing, [outer.slice().reverse()], plinthTopY, corniceColor, true));
    }

    // 2. Main PBR facade shaft with metric UVs and Parallax Interior Mapping windows
    const facadeBucket =
      b.s === 1 ? buckets.gruenderzeit : b.s === 2 ? buckets.buckauBrick : buckets.altstadt;
    facadeBucket.push(buildWallRing(outer, plinthTopY, topWallY, wallCol, 0, 1, meta));
    if (holes) {
      for (const hole of holes) {
        facadeBucket.push(buildWallRing(hole, plinthTopY, topWallY, wallCol, 0, -1, meta));
      }
    }

    // 3. Projecting sandstone belt course & overhanging roof cornice for multi-story buildings
    if (b.h >= 7.5) {
      const corniceRing = offsetRingXZ(outer, 0.30);
      buckets.trim.push(buildWallRing(corniceRing, topWallY - 0.38, topWallY + 0.08, corniceColor, 0, 1));
      buckets.trim.push(buildHorizontalCap(corniceRing, undefined, topWallY - 0.38, corniceColor, false));

      if (b.s === 1) {
        // Gründerzeit ground-floor belt course
        const beltY = plinthTopY + floorH + 0.42;
        if (beltY < topWallY - 1.5) {
          const beltRing = offsetRingXZ(outer, 0.18);
          buckets.trim.push(buildWallRing(beltRing, beltY - 0.14, beltY + 0.12, corniceColor, 0, 1));
        }
      }
    }

    // 4. Authentic 3D Roof (gabled / hipped / mansard / pyramidal / flat + parapet)
    buildRoofGeometry(outer, holes, topWallY + 0.06, b.h, b.r, roofCol, wallCol, seed, buckets);
  }

  return {
    gruenderzeit: safeMergeGeometries(buckets.gruenderzeit, [0, 1, 3.5, 14]),
    altstadt: safeMergeGeometries(buckets.altstadt, [0, 0, 3.25, 14]),
    buckauBrick: safeMergeGeometries(buckets.buckauBrick, [0, 2, 3.7, 11]),
    trim: safeMergeGeometries(buckets.trim),
    roofClay: safeMergeGeometries(buckets.roofClay),
    roofSlate: safeMergeGeometries(buckets.roofSlate),
  };
}
