import * as THREE from 'three';
import { CHUNK_SIZE } from '../../config/magdeburg';
import { deterministicHash, safeMergeGeometries } from './GeometryUtils';
import type { PreparedRoad } from './RoadNetworkBuilder';
import type { TerrainSampler } from './TerrainSampler';

export interface PropMaterials {
  trunk: THREE.MeshStandardMaterial;
  canopy: THREE.MeshStandardMaterial;
  lampPole: THREE.MeshStandardMaterial;
  lampBulb: THREE.MeshStandardMaterial;
  signalBody: THREE.MeshStandardMaterial;
}

export interface SharedPropGeometries {
  trunk: THREE.BufferGeometry;
  canopy: THREE.BufferGeometry;
  lampPole: THREE.BufferGeometry;
  lampBulb: THREE.BufferGeometry;
  signalBody: THREE.BufferGeometry;
}

export function createPropMaterials(sharedTimeUniform: { value: number }): PropMaterials {
  const trunk = new THREE.MeshStandardMaterial({
    name: 'MagdeburgTreeBark',
    color: new THREE.Color(0x4f3d2e),
    roughness: 0.94,
    metalness: 0.02,
  });

  const canopy = new THREE.MeshStandardMaterial({
    name: 'MagdeburgTreeCanopy',
    color: new THREE.Color(0xffffff),
    roughness: 0.85,
    metalness: 0.02,
    vertexColors: true,
    envMapIntensity: 0.85,
  });
  canopy.customProgramCacheKey = () => 'magdeburg_tree_wind_v1';
  canopy.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = sharedTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWindTime;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec4 instOffset = vec4(0.0);
        #ifdef USE_INSTANCING
          instOffset = instanceMatrix[3];
        #endif
        float swayWeight = smoothstep(2.0, 7.5, position.y);
        float phase = (instOffset.x * 0.13 + instOffset.z * 0.17) + uWindTime * 1.45;
        transformed.x += sin(phase) * 0.11 * swayWeight;
        transformed.z += cos(phase * 0.85) * 0.08 * swayWeight;
        `
      );
  };

  const lampPole = new THREE.MeshStandardMaterial({
    name: 'MagdeburgLampPole',
    color: new THREE.Color(0x2b3138),
    roughness: 0.42,
    metalness: 0.78,
  });

  const lampBulb = new THREE.MeshStandardMaterial({
    name: 'MagdeburgLampHead',
    color: new THREE.Color(0xfff1d6),
    emissive: new THREE.Color(0xffbe6b),
    emissiveIntensity: 1.55,
    roughness: 0.25,
    metalness: 0.1,
  });

  const signalBody = new THREE.MeshStandardMaterial({
    name: 'MagdeburgTrafficSignal',
    color: new THREE.Color(0x1f2328),
    roughness: 0.5,
    metalness: 0.65,
    vertexColors: true,
  });

  return { trunk, canopy, lampPole, lampBulb, signalBody };
}

export function createSharedPropGeometries(): SharedPropGeometries {
  // 1. Tapered Tree Trunk
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 3.0, 6);
  trunk.translate(0, 1.5, 0);

  // 2. Multi-lobe organic 3D Tree Canopy (no primitive single sphere/box)
  const lobeSpecs: Array<{ r: number; x: number; y: number; z: number; tint: number }> = [
    { r: 2.15, x: 0, y: 4.5, z: 0, tint: 0x4d7337 },
    { r: 1.65, x: 1.15, y: 3.9, z: 0.65, tint: 0x5c8442 },
    { r: 1.55, x: -1.1, y: 4.0, z: -0.6, tint: 0x436630 },
    { r: 1.45, x: 0.35, y: 5.4, z: -0.75, tint: 0x678f4a },
  ];
  const lobes: THREE.BufferGeometry[] = [];
  const tmpC = new THREE.Color();
  for (const spec of lobeSpecs) {
    const g = new THREE.IcosahedronGeometry(spec.r, 1);
    g.scale(1.0, 0.88, 1.0);
    g.translate(spec.x, spec.y, spec.z);
    tmpC.setHex(spec.tint);
    const cols = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      cols[i * 3] = tmpC.r;
      cols[i * 3 + 1] = tmpC.g;
      cols[i * 3 + 2] = tmpC.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    lobes.push(g);
  }
  const canopy = safeMergeGeometries(lobes) || new THREE.IcosahedronGeometry(2, 1);

  // 3. Streetlamp pole + arm
  const post = new THREE.CylinderGeometry(0.07, 0.11, 6.2, 6);
  post.translate(0, 3.1, 0);
  const arm = new THREE.BoxGeometry(1.15, 0.08, 0.08);
  arm.translate(0.55, 6.1, 0);
  const lampPole = safeMergeGeometries([post, arm]) || post;

  // 4. Streetlamp luminaire head
  const lampBulb = new THREE.BoxGeometry(0.46, 0.12, 0.24);
  lampBulb.translate(1.05, 6.02, 0);

  // 5. Traffic signal mast + signal head + subtle colored lenses
  const sPost = new THREE.CylinderGeometry(0.08, 0.10, 3.6, 6);
  sPost.translate(0, 1.8, 0);
  const sBox = new THREE.BoxGeometry(0.32, 0.92, 0.28);
  sBox.translate(0, 3.65, 0);
  const sCol = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  };
  sCol(sPost, 0x3b4046);
  sCol(sBox, 0x22262b);
  const signalBody = safeMergeGeometries([sPost, sBox]) || sPost;

  return { trunk, canopy, lampPole, lampBulb, signalBody };
}

export function buildPropsForChunk(
  cx: number,
  cz: number,
  treesXZ: Array<[number, number]>,
  signalsXZ: Array<[number, number]>,
  roads: PreparedRoad[],
  sampler: TerrainSampler,
  mats: PropMaterials,
  geos: SharedPropGeometries,
  propDensity: number
): THREE.Group {
  const group = new THREE.Group();
  const minX = cx * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE;
  const minZ = cz * CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  // 1. 3D Trees (real OSM nodes + sparse park fill on Rotehorn/Fürstenwall/Elbauenpark)
  const treePositions: Array<[number, number, number]> = [];
  for (let i = 0; i < treesXZ.length; i++) {
    const [tx, tz] = treesXZ[i];
    const h = deterministicHash(Math.round(tx * 10) * 73856093 ^ Math.round(tz * 10));
    if (h > propDensity) continue;
    if (!sampler.isPointInWater(tx, tz)) {
      treePositions.push([tx, tz, h]);
    }
  }

  // Add subtle deterministic park groves if OSM trees are sparse inside a park chunk
  if (treePositions.length < 18 && propDensity >= 0.5) {
    const step = 28;
    for (let gx = minX + 14; gx < maxX; gx += step) {
      for (let gz = minZ + 14; gz < maxZ; gz += step) {
        const h = deterministicHash(Math.round(gx) * 19349663 ^ Math.round(gz) * 83492791);
        const px = gx + (h - 0.5) * 16;
        const pz = gz + (((h * 13.7) % 1) - 0.5) * 16;
        if (sampler.isPointInPark(px, pz) && !sampler.isPointInWater(px, pz)) {
          treePositions.push([px, pz, h]);
        }
      }
    }
  }

  if (treePositions.length > 0) {
    const trunkMesh = new THREE.InstancedMesh(geos.trunk, mats.trunk, treePositions.length);
    const canopyMesh = new THREE.InstancedMesh(geos.canopy, mats.canopy, treePositions.length);
    trunkMesh.castShadow = true;
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;

    for (let i = 0; i < treePositions.length; i++) {
      const [tx, tz, h] = treePositions[i];
      const ty = sampler.getSurfaceHeight(tx, tz);
      const scale = 0.78 + h * 0.65;
      dummy.position.set(tx, ty, tz);
      dummy.rotation.set(0, h * Math.PI * 2, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      canopyMesh.setMatrixAt(i, dummy.matrix);

      // Slight foliage hue variation per tree
      tmpColor.setHSL(0.25 + (h - 0.5) * 0.05, 0.36 + h * 0.14, 0.85 + h * 0.25);
      canopyMesh.setColorAt(i, tmpColor);
    }
    trunkMesh.instanceMatrix.needsUpdate = true;
    canopyMesh.instanceMatrix.needsUpdate = true;
    if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
    group.add(trunkMesh, canopyMesh);
  }

  // 2. Streetlamps along primary/secondary/tertiary/residential roads
  const lampTransforms: THREE.Matrix4[] = [];
  const spacing = propDensity >= 0.8 ? 34 : 46;
  for (let r = 0; r < roads.length; r++) {
    const road = roads[r];
    if (road.c < 1 || road.c > 4 || road.br === 1) continue;
    const pts = road.pts;
    let distAcc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1) continue;
      const nx = -dz / segLen;
      const nz = dx / segLen;
      const side = (r + i) % 2 === 0 ? 1 : -1;
      const yaw = Math.atan2(dx, dz) + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);

      let d = spacing - (distAcc % spacing);
      while (d < segLen) {
        const t = d / segLen;
        const lx = a.x + dx * t + nx * side * (road.w * 0.5 + 0.55);
        const lz = a.z + dz * t + nz * side * (road.w * 0.5 + 0.55);
        if (lx >= minX && lx < maxX && lz >= minZ && lz < maxZ && !sampler.isPointInWater(lx, lz)) {
          const ly = sampler.getSurfaceHeight(lx, lz);
          dummy.position.set(lx, ly, lz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lampTransforms.push(dummy.matrix.clone());
        }
        d += spacing;
      }
      distAcc += segLen;
    }
  }

  if (lampTransforms.length > 0) {
    const poles = new THREE.InstancedMesh(geos.lampPole, mats.lampPole, lampTransforms.length);
    const bulbs = new THREE.InstancedMesh(geos.lampBulb, mats.lampBulb, lampTransforms.length);
    for (let i = 0; i < lampTransforms.length; i++) {
      poles.setMatrixAt(i, lampTransforms[i]);
      bulbs.setMatrixAt(i, lampTransforms[i]);
    }
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    group.add(poles, bulbs);
  }

  // 3. Real OSM Traffic Signals
  if (signalsXZ.length > 0) {
    const sigMesh = new THREE.InstancedMesh(geos.signalBody, mats.signalBody, signalsXZ.length);
    for (let i = 0; i < signalsXZ.length; i++) {
      const [sx, sz] = signalsXZ[i];
      const sy = sampler.getSurfaceHeight(sx, sz);
      dummy.position.set(sx, sy, sz);
      dummy.rotation.set(0, deterministicHash(i + cx * 31) * Math.PI * 2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      sigMesh.setMatrixAt(i, dummy.matrix);
    }
    sigMesh.instanceMatrix.needsUpdate = true;
    group.add(sigMesh);
  }

  return group;
}
