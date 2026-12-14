import * as THREE from 'three';
import type { LoadedPBRTextureSet } from '../AssetManager';
import { safeMergeGeometries } from './GeometryUtils';
import type { TerrainSampler } from './TerrainSampler';
import type { WorldRoad, WorldTram, XZPoint } from './WorldTypes';

export interface RoadChunkMaterials {
  asphalt: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  tramRail: THREE.MeshStandardMaterial;
  bridgeConcrete: THREE.MeshStandardMaterial;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface PreparedRoad {
  pts: Point3D[];
  c: number;
  w: number;
  br: number;
  ly: number;
}

export interface PreparedTram {
  pts: Point3D[];
  br: number;
  ly: number;
}

function cloneRepeatTex(tex: THREE.Texture, repeatMeters: number): THREE.Texture {
  const c = tex.clone();
  c.wrapS = THREE.RepeatWrapping;
  c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(1 / repeatMeters, 1 / repeatMeters);
  c.needsUpdate = true;
  return c;
}

export function createRoadChunkMaterials(
  asphaltTex: LoadedPBRTextureSet,
  pavementTex: LoadedPBRTextureSet,
  concreteTex: LoadedPBRTextureSet
): RoadChunkMaterials {
  // 1. PBR Asphalt with world-scale German road markings, tire wear & manhole covers
  const aMap = asphaltTex.diffuse.clone();
  aMap.wrapS = THREE.RepeatWrapping;
  aMap.wrapT = THREE.RepeatWrapping;
  aMap.needsUpdate = true;
  const aNor = asphaltTex.normal.clone();
  aNor.wrapS = THREE.RepeatWrapping;
  aNor.wrapT = THREE.RepeatWrapping;
  aNor.needsUpdate = true;
  const aRough = asphaltTex.roughness.clone();
  aRough.wrapS = THREE.RepeatWrapping;
  aRough.wrapT = THREE.RepeatWrapping;
  aRough.needsUpdate = true;

  const asphalt = new THREE.MeshStandardMaterial({
    name: 'MagdeburgAsphaltPBR',
    map: aMap,
    normalMap: aNor,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: aRough,
    roughness: 0.82,
    metalness: 0.05,
    vertexColors: true,
    envMapIntensity: 1.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });

  asphalt.customProgramCacheKey = () => 'magdeburg_road_asphalt_v1';
  asphalt.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec2 vRoadUv;
        varying vec3 vRoadWorldPos;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vRoadUv = uv;
        vRoadWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec2 vRoadUv;
        varying vec3 vRoadWorldPos;
        `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        #ifdef USE_MAP
          vec2 worldAsphaltUv = vRoadWorldPos.xz * 0.22;
          vec4 sampledDiffuseColor = texture2D( map, worldAsphaltUv );
          diffuseColor *= sampledDiffuseColor;
        #endif
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec4 texelRoughness = texture2D( roughnessMap, vRoadWorldPos.xz * 0.22 );
          roughnessFactor *= texelRoughness.g;
        #endif
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP_OBJECTSPACE
          normal = texture2D( normalMap, vRoadWorldPos.xz * 0.22 ).xyz * 2.0 - 1.0;
          #ifdef FLIP_SIDED
            normal = - normal;
          #endif
          #ifdef DOUBLE_SIDED
            normal = normal * faceDirection;
          #endif
          normal = normalize( normalMatrix * normal );
        #elif defined( USE_NORMALMAP_TANGENTSPACE )
          vec2 worldAsphaltUvN = vRoadWorldPos.xz * 0.22;
          mat3 tbnRoad = getTangentFrame( - vViewPosition, normal, worldAsphaltUvN );
          vec3 mapN = texture2D( normalMap, worldAsphaltUvN ).xyz * 2.0 - 1.0;
          mapN.xy *= normalScale;
          normal = normalize( tbnRoad * mapN );
        #endif
        `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        // vColor encodes: r = roadClass/7, g = widthMeters/30, b = crosswalkMask
        float roadClass = vColor.r * 7.0;
        float roadWidth = max(2.5, vColor.g * 30.0);
        float latU = vRoadUv.x;      // -1 .. +1 across road width
        float longM = vRoadUv.y;     // meters along road
        float absLat = abs(latU);
        float latMeters = absLat * (roadWidth * 0.5);

        // Subtle asphalt darkening along vehicle wheel tracks
        float trackDist = abs(latMeters - roadWidth * 0.22);
        float wheelWear = exp(-trackDist * trackDist * 2.5) * 0.14;
        diffuseColor.rgb *= (0.78 - wheelWear);

        float paintMask = 0.0;

        // Solid outer white edge markings on motorway/primary/secondary (c <= 2)
        if (roadClass <= 2.3) {
          float edgeLine = smoothstep(0.12, 0.04, abs(latMeters - (roadWidth * 0.5 - 0.28)));
          paintMask = max(paintMask, edgeLine * 0.85);
        }

        // Center dashed line on primary/secondary/tertiary (c = 1..3) or multi-lane B71 (c = 0)
        if (roadClass < 0.5) {
          // B71 dual carriageway / multi-lane dividers
          float centerSolid = smoothstep(0.14, 0.04, latMeters);
          float laneDiv = smoothstep(0.10, 0.03, abs(latMeters - 3.3));
          float dash = step(0.42, fract(longM / 9.0));
          paintMask = max(paintMask, max(centerSolid * 0.9, laneDiv * dash * 0.85));
        } else if (roadClass <= 3.3 && roadWidth >= 6.2) {
          float dash = step(0.38, fract(longM / 8.0));
          float centerDash = smoothstep(0.09, 0.02, latMeters) * dash;
          paintMask = max(paintMask, centerDash * 0.85);
        }

        // Zebra crosswalk stripes near marked urban segment endpoints
        if (vColor.b > 0.25 && roadClass >= 0.8 && roadClass <= 3.5) {
          float zebra = step(0.45, fract((latU * roadWidth * 0.5) * 1.1));
          paintMask = max(paintMask, zebra * vColor.b * 0.82);
        }

        // Occasional cast-iron manhole covers on urban roads
        float mhLong = abs(fract(longM / 38.0) - 0.5) * 38.0;
        float mhLat = abs(latMeters - roadWidth * 0.18);
        float manhole = 1.0 - smoothstep(0.32, 0.36, length(vec2(mhLong, mhLat)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.17, 0.18), manhole * 0.7);

        // Crisp off-white German traffic paint
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.87, 0.87, 0.84), paintMask);
        `
      );
  };

  // 2. Cobblestone / Paved Sidewalks & Pedestrian Plazas
  const sidewalk = new THREE.MeshStandardMaterial({
    name: 'MagdeburgSidewalkPBR',
    map: cloneRepeatTex(pavementTex.diffuse, pavementTex.repeatMeters),
    normalMap: cloneRepeatTex(pavementTex.normal, pavementTex.repeatMeters),
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: cloneRepeatTex(pavementTex.roughness, pavementTex.repeatMeters),
    roughness: 0.86,
    metalness: 0.04,
    vertexColors: true,
    envMapIntensity: 0.9,
  });

  // 3. High-metalness MVB steel tram rails
  const tramRail = new THREE.MeshStandardMaterial({
    name: 'MVBTramRailSteel',
    color: new THREE.Color(0x6c7278),
    roughness: 0.24,
    metalness: 0.88,
    vertexColors: true,
    envMapIntensity: 1.25,
  });

  // 4. Bridge concrete decks, parapets & piers
  const bridgeConcrete = new THREE.MeshStandardMaterial({
    name: 'MagdeburgBridgeConcretePBR',
    map: cloneRepeatTex(concreteTex.diffuse, concreteTex.repeatMeters),
    normalMap: cloneRepeatTex(concreteTex.normal, concreteTex.repeatMeters),
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: cloneRepeatTex(concreteTex.roughness, concreteTex.repeatMeters),
    roughness: 0.88,
    metalness: 0.06,
    vertexColors: true,
    envMapIntensity: 0.9,
  });

  return { asphalt, sidewalk, tramRail, bridgeConcrete };
}

function subdividePolylineXZ(pts: XZPoint[], maxSegLen = 8): XZPoint[] {
  const out: XZPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (dist > maxSegLen) {
      const steps = Math.ceil(dist / maxSegLen);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    out.push(b);
  }
  return out;
}

function elevatePolyline(pts: XZPoint[], isBridge: boolean, layer: number, sampler: TerrainSampler): Point3D[] {
  const dense = subdividePolylineXZ(pts, 8);
  const rawHeights = dense.map(([x, z]) => sampler.getSurfaceHeight(x, z));
  const inWater = dense.map(([x, z]) => sampler.isPointInWater(x, z));

  if (!isBridge && layer <= 0) {
    return dense.map(([x, z], idx) => ({ x, y: rawHeights[idx], z }));
  }

  // Bridge / B71 overpass: span smoothly between dry-bank heights above water/lower roads
  let startDryY = rawHeights[0];
  for (let i = 0; i < dense.length; i++) {
    if (!inWater[i]) {
      startDryY = rawHeights[i];
      break;
    }
  }
  let endDryY = rawHeights[dense.length - 1];
  for (let i = dense.length - 1; i >= 0; i--) {
    if (!inWater[i]) {
      endDryY = rawHeights[i];
      break;
    }
  }

  const startSurfaceY = rawHeights[0];
  const endSurfaceY = rawHeights[dense.length - 1];
  const minDeckClearance = Math.max(startDryY, endDryY, 6.2) + (layer > 0 ? 1.0 : 0.6);

  return dense.map(([x, z], i) => {
    const t = dense.length > 1 ? i / (dense.length - 1) : 0;
    const linearEnd = startSurfaceY + (endSurfaceY - startSurfaceY) * t;
    const smoothSpan = (t * t * (3 - 2 * t)) * ((1 - t) * (1 - t) * (3 - 2 * (1 - t))) * 16.0;
    const clampedSpan = Math.min(1, smoothSpan);
    const arch = Math.sin(t * Math.PI) * 1.2;
    const targetSpanY = Math.max(linearEnd, minDeckClearance) + arch;
    const deckY = Math.max(rawHeights[i] + 0.15, linearEnd + (targetSpanY - linearEnd) * clampedSpan);
    return { x, y: deckY, z };
  });
}

export function prepareRoadsAndTrams(
  roads: WorldRoad[],
  trams: WorldTram[],
  sampler: TerrainSampler
): { roads: PreparedRoad[]; trams: PreparedTram[] } {
  const prepRoads: PreparedRoad[] = roads.map((r) => ({
    pts: elevatePolyline(r.pts, r.br === 1, r.ly, sampler),
    c: r.c,
    w: r.w,
    br: r.br,
    ly: r.ly,
  }));
  const prepTrams: PreparedTram[] = trams.map((t) => ({
    pts: elevatePolyline(t.pts, t.br === 1, t.ly, sampler),
    br: t.br,
    ly: t.ly,
  }));
  return { roads: prepRoads, trams: prepTrams };
}

/**
 * Liang-Barsky 2D segment clipper preserving interpolated 3D y and cumulative distance.
 */
export function clipSegment3DToBox(
  a: Point3D,
  b: Point3D,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): [Point3D, Point3D, number, number] | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dz, dz];
  const q = [a.x - minX, maxX - a.x, a.z - minZ, maxZ - a.z];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-8) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t0 >= t1) return null;

  const dy = b.y - a.y;
  return [
    { x: a.x + dx * t0, y: a.y + dy * t0, z: a.z + dz * t0 },
    { x: a.x + dx * t1, y: a.y + dy * t1, z: a.z + dz * t1 },
    t0,
    t1,
  ];
}

function pushRibbonQuad(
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
  nx: number,
  nz: number,
  leftOff: number,
  rightOff: number,
  uLeft: number,
  uRight: number,
  v0: number,
  v1: number,
  colA: [number, number, number],
  colB: [number, number, number]
): void {
  const alx = ax + nx * leftOff;
  const alz = az + nz * leftOff;
  const arx = ax + nx * rightOff;
  const arz = az + nz * rightOff;
  const blx = bx + nx * leftOff;
  const blz = bz + nz * leftOff;
  const brx = bx + nx * rightOff;
  const brz = bz + nz * rightOff;

  // Guaranteed +Y upward triangle winding: (al, bl, br) and (al, br, ar)
  positions.push(
    alx, ay, alz, blx, by, blz, brx, by, brz,
    alx, ay, alz, brx, by, brz, arx, ay, arz
  );
  for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
  uvs.push(uLeft, v0, uLeft, v1, uRight, v1, uLeft, v0, uRight, v1, uRight, v0);
  colors.push(
    colA[0], colA[1], colA[2],
    colB[0], colB[1], colB[2],
    colB[0], colB[1], colB[2],
    colA[0], colA[1], colA[2],
    colB[0], colB[1], colB[2],
    colA[0], colA[1], colA[2]
  );
}

function pushBoxSegment(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  ax: number,
  ay0: number,
  ay1: number,
  az: number,
  bx: number,
  by0: number,
  by1: number,
  bz: number,
  nx: number,
  nz: number,
  off0: number,
  off1: number,
  col: [number, number, number]
): void {
  const a0x = ax + nx * off0;
  const a0z = az + nz * off0;
  const a1x = ax + nx * off1;
  const a1z = az + nz * off1;
  const b0x = bx + nx * off0;
  const b0z = bz + nz * off0;
  const b1x = bx + nx * off1;
  const b1z = bz + nz * off1;

  // Top face
  positions.push(
    a0x, ay1, a0z, b0x, by1, b0z, b1x, by1, b1z,
    a0x, ay1, a0z, b1x, by1, b1z, a1x, ay1, a1z
  );
  for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
  uvs.push(a0x, a0z, b0x, b0z, b1x, b1z, a0x, a0z, b1x, b1z, a1x, a1z);
  for (let k = 0; k < 6; k++) colors.push(col[0], col[1], col[2]);

  // Left vertical face (+nx, +nz)
  positions.push(
    a0x, ay0, a0z, a0x, ay1, a0z, b0x, by1, b0z,
    a0x, ay0, a0z, b0x, by1, b0z, b0x, by0, b0z
  );
  const snx = off0 >= off1 ? nx : -nx;
  const snz = off0 >= off1 ? nz : -nz;
  for (let k = 0; k < 6; k++) normals.push(snx, 0, snz);
  uvs.push(0, ay0, 0, ay1, 1, by1, 0, ay0, 1, by1, 1, by0);
  for (let k = 0; k < 6; k++) colors.push(col[0], col[1], col[2]);

  // Right vertical face
  positions.push(
    b1x, by0, b1z, b1x, by1, b1z, a1x, ay1, a1z,
    b1x, by0, b1z, a1x, ay1, a1z, a1x, ay0, a1z
  );
  for (let k = 0; k < 6; k++) normals.push(-snx, 0, -snz);
  uvs.push(0, by0, 0, by1, 1, ay1, 0, by0, 1, ay1, 1, ay0);
  for (let k = 0; k < 6; k++) colors.push(col[0], col[1], col[2]);
}

function makeGeo(p: number[], n: number[], u: number[], c: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

export function buildRoadNetworkForChunk(
  cx: number,
  cz: number,
  chunkSize: number,
  roads: PreparedRoad[],
  trams: PreparedTram[],
  sampler: TerrainSampler
): {
  asphalt: THREE.BufferGeometry | null;
  sidewalk: THREE.BufferGeometry | null;
  tramRail: THREE.BufferGeometry | null;
  bridgeConcrete: THREE.BufferGeometry | null;
} {
  const minX = cx * chunkSize;
  const maxX = minX + chunkSize;
  const minZ = cz * chunkSize;
  const maxZ = minZ + chunkSize;

  const aPos: number[] = [];
  const aNor: number[] = [];
  const aUv: number[] = [];
  const aCol: number[] = [];

  const sPos: number[] = [];
  const sNor: number[] = [];
  const sUv: number[] = [];
  const sCol: number[] = [];

  const tPos: number[] = [];
  const tNor: number[] = [];
  const tUv: number[] = [];
  const tCol: number[] = [];

  const bPos: number[] = [];
  const bNor: number[] = [];
  const bUv: number[] = [];
  const bCol: number[] = [];

  const bridgeGeos: THREE.BufferGeometry[] = [];

  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    const pts = road.pts;
    let accumM = 0;
    const hw = road.w * 0.5;
    const classNorm = road.c / 7.0;
    const widthNorm = Math.min(1, road.w / 30.0);
    // Subtle layer lift prevents Z-fighting at primary/residential intersections
    const yLift = 0.08 + (7 - road.c) * 0.008;

    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const fullSegLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      if (fullSegLen < 0.2) continue;

      const clipped = clipSegment3DToBox(p0, p1, minX, maxX, minZ, maxZ);
      if (!clipped) {
        accumM += fullSegLen;
        continue;
      }

      const [ca, cb, t0, t1] = clipped;
      const dx = cb.x - ca.x;
      const dz = cb.z - ca.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.1) {
        accumM += fullSegLen;
        continue;
      }

      const nx = -dz / segLen;
      const nz = dx / segLen;
      const v0 = accumM + fullSegLen * t0;
      const v1 = accumM + fullSegLen * t1;

      const ay = ca.y + yLift;
      const by = cb.y + yLift;

      if (road.c <= 5) {
        // Asphalt carriageway
        const isUrbanCrosswalkStart = i === 1 && road.c >= 1 && road.c <= 3 && fullSegLen > 12;
        const cwStart = isUrbanCrosswalkStart && t0 < 0.12 ? 1.0 : 0.0;
        pushRibbonQuad(
          aPos, aNor, aUv, aCol,
          ca.x, ay, ca.z,
          cb.x, by, cb.z,
          nx, nz,
          hw, -hw,
          1, -1,
          v0, v1,
          [classNorm, widthNorm, cwStart],
          [classNorm, widthNorm, 0]
        );

        // Raised sidewalks & granite curbs along urban streets (c = 1..4)
        if (road.c >= 1 && road.c <= 4 && road.br === 0) {
          const swWidth = road.c <= 2 ? 2.4 : 1.7;
          const curbCol: [number, number, number] = [0.82, 0.80, 0.76];
          pushBoxSegment(
            sPos, sNor, sUv, sCol,
            ca.x, ca.y - 0.1, ca.y + 0.16, ca.z,
            cb.x, cb.y - 0.1, cb.y + 0.16, cb.z,
            nx, nz,
            hw + swWidth, hw,
            curbCol
          );
          pushBoxSegment(
            sPos, sNor, sUv, sCol,
            ca.x, ca.y - 0.1, ca.y + 0.16, ca.z,
            cb.x, cb.y - 0.1, cb.y + 0.16, cb.z,
            nx, nz,
            -hw, -(hw + swWidth),
            curbCol
          );
        }
      } else {
        // Pedestrian plazas (Breiter Weg / Domplatz) & park footpaths
        const pCol: [number, number, number] = road.c === 6 ? [0.95, 0.92, 0.87] : [0.76, 0.72, 0.65];
        pushRibbonQuad(
          sPos, sNor, sUv, sCol,
          ca.x, ca.y + 0.06, ca.z,
          cb.x, cb.y + 0.06, cb.z,
          nx, nz,
          hw, -hw,
          ca.x, cb.x,
          ca.z, cb.z,
          pCol, pCol
        );
      }

      // Bridge concrete deck underside, barriers & support piers
      if (road.br === 1 && road.c <= 5) {
        const deckCol: [number, number, number] = [0.76, 0.77, 0.78];
        // Left & right parapet barriers
        pushBoxSegment(
          bPos, bNor, bUv, bCol,
          ca.x, ay - 0.9, ay + 0.85, ca.z,
          cb.x, by - 0.9, by + 0.85, cb.z,
          nx, nz,
          hw + 0.45, hw,
          deckCol
        );
        pushBoxSegment(
          bPos, bNor, bUv, bCol,
          ca.x, ay - 0.9, ay + 0.85, ca.z,
          cb.x, by - 0.9, by + 0.85, cb.z,
          nx, nz,
          -hw, -(hw + 0.45),
          deckCol
        );
        // Solid soffit slab underside
        pushBoxSegment(
          bPos, bNor, bUv, bCol,
          ca.x, ay - 0.95, ay - 0.03, ca.z,
          cb.x, by - 0.95, by - 0.03, cb.z,
          nx, nz,
          hw, -hw,
          [0.65, 0.66, 0.68]
        );

        // Bridge piers every ~34m where elevated > 2.2m above ground
        if (Math.floor(v0 / 34) !== Math.floor(v1 / 34)) {
          const midX = (ca.x + cb.x) * 0.5;
          const midY = (ay + by) * 0.5;
          const midZ = (ca.z + cb.z) * 0.5;
          const groundY = sampler.getTerrainHeight(midX, midZ);
          const pierH = midY - groundY + 1.5;
          if (pierH > 3.2) {
            const pier = new THREE.BoxGeometry(Math.min(4.2, road.w * 0.45), pierH, 1.8);
            pier.rotateY(Math.atan2(dx, dz));
            pier.translate(midX, groundY + pierH * 0.5 - 1.5, midZ);
            bridgeGeos.push(pier);
          }
        }
      }

      accumM += fullSegLen;
    }
  }

  // MVB Tram twin steel rails (1.435m standard gauge)
  for (let tIdx = 0; tIdx < trams.length; tIdx++) {
    const tram = trams[tIdx];
    const pts = tram.pts;
    for (let i = 1; i < pts.length; i++) {
      const clipped = clipSegment3DToBox(pts[i - 1], pts[i], minX, maxX, minZ, maxZ);
      if (!clipped) continue;
      const [ca, cb] = clipped;
      const dx = cb.x - ca.x;
      const dz = cb.z - ca.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.15) continue;
      const nx = -dz / len;
      const nz = dx / len;
      const railY0 = ca.y + 0.08;
      const railY1 = cb.y + 0.08;
      const gaugeHalf = 0.7175;
      const railCol: [number, number, number] = [0.85, 0.88, 0.92];

      pushBoxSegment(
        tPos, tNor, tUv, tCol,
        ca.x, railY0, railY0 + 0.075, ca.z,
        cb.x, railY1, railY1 + 0.075, cb.z,
        nx, nz,
        gaugeHalf + 0.045, gaugeHalf - 0.045,
        railCol
      );
      pushBoxSegment(
        tPos, tNor, tUv, tCol,
        ca.x, railY0, railY0 + 0.075, ca.z,
        cb.x, railY1, railY1 + 0.075, cb.z,
        nx, nz,
        -(gaugeHalf - 0.045), -(gaugeHalf + 0.045),
        railCol
      );
    }
  }

  if (bPos.length > 0) {
    bridgeGeos.unshift(makeGeo(bPos, bNor, bUv, bCol));
  }

  return {
    asphalt: aPos.length ? makeGeo(aPos, aNor, aUv, aCol) : null,
    sidewalk: sPos.length ? makeGeo(sPos, sNor, sUv, sCol) : null,
    tramRail: tPos.length ? makeGeo(tPos, tNor, tUv, tCol) : null,
    bridgeConcrete: bridgeGeos.length ? safeMergeGeometries(bridgeGeos) : null,
  };
}
